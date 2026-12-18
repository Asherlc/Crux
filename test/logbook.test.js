import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as companion from '../common/companion.js';
import * as analytics from '../common/analytics.js';
import * as workouts from '../common/workouts.js';
import * as grades from '../common/grades.js';
import * as session from '../common/session.js';
import * as areas from '../common/areas.js';
import * as areaSettings from '../setting/areas.js';

function storage() {
  const values = new Map();
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}

function page(storage, trackView = () => null) {
  let definition;
  const node = type => (props, children = []) => ({ type, props, children });
  const dependencies = { ...companion, ...analytics, ...workouts, ...grades, ...session, ...areas, ...areaSettings, trackView,
    AppSettingsPage: value => { definition = value; }, Section: node('Section'), View: node('View'), Text: node('Text'), TextInput: node('TextInput'), Button: node('Button') };
  const source = readFileSync(new URL('../setting/index.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '');
  new Function(...Object.keys(dependencies), source)(...Object.values(dependencies));
  const render = () => {
    const nodes = [];
    const walk = value => { if (value && typeof value === 'object') { nodes.push(value); (value.children || []).forEach(walk); } };
    walk(definition.build({ settingsStorage: storage }));
    return nodes;
  };
  const click = label => {
    const button = render().find(value => value.type === 'Button' && value.props.label === label);
    assert.ok(button, `Missing ${label}`); button.props.onClick();
  };
  return { render, click };
}

test('native paginated phone editors change effective data and exported JSON, then reset to watch', () => {
  const store = storage();
  const climb = session.createSession('Outdoor', 1000, { system: 'YDS' });
  for (let i = 0; i < 7; i++) {
    session.startAttempt(climb, 2000 + i * 2000, { system: 'YDS', grade: '5.9' });
    session.finishAttempt(climb, 3000 + i * 2000);
  }
  session.finishSession(climb, 20000);
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const { render, click } = page(store);
  assert.equal(render().filter(value => value.props.label === 'Lead falls').length, 0);
  click('Edit');
  assert.equal(render().filter(value => value.props.label === 'Lead falls').length, 1);
  click('Grade +'); click('Flash');
  render().find(value => value.props.label === 'Lead falls').props.onChange('2');
  render().find(value => value.props.label === 'Longest fall (m, blank if unknown)').props.onChange('4.5');
  render().find(value => value.props.label === 'Linked outdoor pitches').props.onChange('3');
  click('Export FIT');
  const exported = JSON.parse(render().find(value => value.props.label === 'Session JSON').props.value);
  assert.equal(exported.attempts[0].grade, grades.outdoorGrades.YDS[grades.outdoorGrades.YDS.indexOf('5.9') + 1]);
  assert.equal(exported.attempts[0].style, 'Flash');
  assert.equal(exported.attempts[0].falls, 2);
  assert.equal(exported.attempts[0].maxFallM, 4.5);
  assert.equal(exported.attempts[0].pitchCount, 3);
  assert.equal(JSON.parse(store.getItem(companion.historyKey))[0].session.attempts[0].grade, '5.9');
  click('Reset to watch version');
  assert.equal(companion.readHistory(store)[0].session.attempts[0].grade, '5.9');
  click('Done');
  assert.equal(render().filter(value => value.props.label === 'Lead falls').length, 0);
  click('Next');
  assert.equal(render().filter(value => value.props.label === 'Edit').length, 2);
  assert.equal(render().filter(value => value.props.label === 'Lead falls').length, 0);
  climb.mode = 'Indoor';
  companion.saveClimb(store, climb);
  const labels = render().filter(value => value.type === 'Text').flatMap(value => value.children);
  assert.ok(!labels.includes('Session sections'));
  assert.ok(labels.some(value => typeof value === 'string' && value.startsWith('Hardest sent:')));
});

test('Outdoor rock editor selects actual split grades while Indoor keeps its regular ladder', () => {
  const store = storage();
  const climb = session.createSession('Outdoor', 1000, { system: 'YDS' });
  session.startAttempt(climb, 2000, { system: 'YDS', grade: '5.11b' });
  session.finishAttempt(climb, 3000); session.finishSession(climb, 4000);
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store);
  ui.click('Edit');
  const ladder = grades.outdoorGrades.YDS;
  const steps = ladder.indexOf('5.11b/c') - ladder.indexOf('5.11b');
  assert.ok(steps > 0);
  for (let i = 0; i < steps; i++) ui.click('Grade +');
  assert.equal(companion.readHistory(store)[0].session.attempts[0].grade, '5.11b/c');
  ui.click('Export FIT');
  assert.equal(JSON.parse(ui.render().find(node => node.props.label === 'Session JSON').props.value).attempts[0].grade, '5.11b/c');
  ui.click('Reset to watch version');
  climb.mode = 'Indoor'; climb.attempts[0].discipline = 'lead';
  companion.saveClimb(store, climb);
  ui.click('Grade +');
  assert.equal(companion.readHistory(store)[0].session.attempts[0].grade, '5.11c');
});

test('detail renders supplied track when available and keeps session notes out of exported watch data', () => {
  const store = storage();
  const climb = session.createSession('Outdoor', 1000, { system: 'YDS' });
  session.finishSession(climb, 2000);
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  let called;
  const ui = page(store, value => { called = value; return { type: 'Text', props: {}, children: ['Native track view'] }; });
  assert.ok(ui.render().some(node => node.children.includes('Native track view')));
  assert.equal(called.startedAt, 1000);
  ui.render().find(node => node.props.label === 'Session notes (phone only)').props.onChange('Meet at the ledge');
  assert.equal(companion.readHistory(store)[0].notes, 'Meet at the ledge');
  ui.click('Export FIT');
  const json = ui.render().find(node => node.props.label === 'Session JSON').props.value;
  assert.equal(json.includes('Meet at the ledge'), false);
  assert.ok(!page(store).render().some(node => node.children.includes('Native track view')));
});

test('Trends applies inclusive local range only after validation and clears it', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Trends' }));
  const ui = page(store);
  const input = (label, value) => ui.render().find(node => node.props.label === label).props.onChange(value);
  input('From local date (YYYY-MM-DD, optional)', '2026-12-18');
  input('To local date (YYYY-MM-DD, optional)', '2026-12-19');
  ui.click('Apply date range');
  assert.deepEqual(JSON.parse(store.getItem('crux.view')).dateRange, { from: '2026-12-18', to: '2026-12-19' });
  input('To local date (YYYY-MM-DD, optional)', '2026-02-30');
  ui.click('Apply date range');
  assert.equal(JSON.parse(store.getItem('crux.view')).dateRange.to, '2026-12-19');
  assert.match(store.getItem('crux.message'), /valid local/);
  ui.click('Clear date range');
  assert.equal(JSON.parse(store.getItem('crux.view')).dateRange, null);
});

test('Areas exposes read-only selected pack JSON and source for terrain copying', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  areaSettings.selectArea(store, { name: 'Crag', source: 'Example attribution', routes: [], approach: [[-122, 37], [-122.001, 37.001]] });
  const nodes = page(store).render();
  const copy = nodes.find(node => node.props.label === 'Copy selected JSON');
  assert.equal(copy.props.multiline, true);
  assert.equal(JSON.parse(copy.props.value).source, 'Example attribution');
  assert.ok(nodes.some(node => node.children.includes('0 selected contour lines · Example attribution')));
});

test('Logbook lists independent memo JSON with session/pin labels and removes the slot on Clear', () => {
  const store = storage();
  companion.saveMemo(store, { startedAt: 1000, pin: 3, opus: 'TQ==' });
  const ui = page(store);
  assert.ok(ui.render().some(node => node.children.some(value => typeof value === 'string' && value.includes('Pin 3'))));
  assert.ok(!ui.render().some(node => node.props.label === 'Voice memo JSON'));
  ui.click('Voice memo');
  const copy = ui.render().find(node => node.props.label === 'Voice memo JSON');
  assert.equal(copy.props.multiline, true);
  assert.deepEqual(JSON.parse(copy.props.value), { startedAt: 1000, pin: 3, opus: 'TQ==' });
  companion.saveMemo(store, { startedAt: 2000, pin: 0, opus: 'TWFu' });
  assert.ok(ui.render().some(node => node.children.some(value => typeof value === 'string' && value.endsWith('· Session'))));
  ui.click('Clear memo');
  assert.equal(store.getItem(companion.memoKey), undefined);
  assert.ok(!ui.render().some(node => node.props.label === 'Voice memo JSON'));
  store.setItem(companion.memoKey, '{bad');
  ui.click('Clear memo');
  assert.equal(store.getItem(companion.memoKey), undefined);
});

function recordedLabels(fields) {
  const store = storage();
  const climb = session.createSession('Indoor', 1000, { system: 'YDS' });
  session.finishSession(climb, 601000);
  Object.assign(climb, fields);
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  return page(store).render().filter(node => node.type === 'Text').flatMap(node => node.children);
}

test('detail shows recorded kcal including zero and exact measured zone times with lower boundaries', () => {
  const labels = recordedLabels({ calorieDelta: 12.5, hrZones: { range: [90, 110, 130, 150, 170, 190], ms: [60500, 1000, 0, 250, 120000] } });
  assert.ok(labels.includes('Estimated recorded energy: 12.5 kcal'));
  assert.ok(labels.includes('Light · ≥90 bpm · 1m 0.5s'));
  assert.ok(labels.includes('Aerobic · ≥130 bpm · 0m 0s'));
  assert.ok(labels.includes('Anaerobic · ≥150 bpm · 0m 0.25s'));
  assert.ok(labels.includes('VO₂ max · ≥170 bpm · 2m 0s'));
  assert.ok(!labels.some(value => typeof value === 'string' && value.includes('≥190')));
  assert.ok(labels.some(value => typeof value === 'string' && value.includes('compatible Zepp watch profile') && value.includes('Gaps excluded')));
  assert.ok(recordedLabels({ calorieDelta: 0 }).includes('Estimated recorded energy: 0 kcal'));
});

test('legacy, missing and invalid zone values do not create a chart or fabricated readings', () => {
  const range = [90, 110, 130, 150, 170, 190];
  const ms = [1000, 0, 0, 0, 0];
  const holeRange = range.slice(); delete holeRange[2];
  const holeTimes = ms.slice(); delete holeTimes[1];
  for (const hrZones of [undefined, null, {}, { range, ms: [0, 0, 0, 0, 0] }, { range: holeRange, ms }, { range, ms: holeTimes },
    { range: [90, 110, 110, 150, 170, 190], ms }, { range: [0, 110, 130, 150, 170, 190], ms },
    { range: [90, 110, 130, 150, 170, 255], ms }, { range: [90, 110.5, 130, 150, 170, 190], ms },
    { range, ms: [1000, -1, 0, 0, 0] }, { range, ms: [1000, NaN, 0, 0, 0] }, { range, ms: [1000, Infinity, 0, 0, 0] },
    { range, ms: ['1000', 0, 0, 0, 0] }, { range: range.slice(1), ms }, { range, ms: ms.slice(1) }]) {
    const labels = recordedLabels({ hrZones });
    assert.ok(!labels.includes('Time in heart-rate zones'));
    assert.ok(labels.includes('No measured zone times available.'));
  }
  for (const calorieDelta of [undefined, null, -1, NaN, Infinity, '12']) {
    assert.ok(!recordedLabels({ calorieDelta }).some(value => typeof value === 'string' && value.startsWith('Estimated recorded energy:')));
  }
});
