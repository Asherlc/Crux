import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as companion from '../common/companion.js';
import * as analytics from '../common/analytics.js';
import * as grades from '../common/grades.js';
import * as session from '../common/session.js';
import * as hangboard from '../common/hangboard.js';
import * as load from '../common/load.js';

const source = readFileSync(new URL('../setting/compare.js', import.meta.url), 'utf8');
const native = { historyMode: load.historyMode, View: (props, children = []) => ({ type: 'View', props, children }),
  Text: (props, children = []) => ({ type: 'Text', props, children }),
  Button: props => ({ type: 'Button', props, children: [] }) };
const { compareView } = new Function(...Object.keys(native), 'readHistory', 'sessionLoad', 'analyze', 'localDay', 'gradeRank', 'getTotals', 'hangProgress', 'zoneLoad',
  source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn { compareView };')(
  ...Object.values(native), companion.readHistory, companion.sessionLoad, analytics.analyze, analytics.localDay, grades.gradeRank,
  session.getTotals, hangboard.hangProgress, load.zoneLoad);
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
function activity(store, mode, startedAt, grade = '5.9', durationMs = 60000, ascentM = 7) {
  const options = mode === 'Boulder' ? { discipline: 'boulder', system: 'V' } : mode === 'Hangboard' ? { discipline: 'hangboard' } : { discipline: mode === 'Indoor' ? 'lead' : 'rock', system: 'YDS' };
  const s = session.createSession(mode, startedAt, options);
  if (mode === 'Hangboard') {
    s.plan = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 0, reps: 2 }] };
  } else {
    session.startAttempt(s, startedAt + 1000, { system: options.system, grade: mode === 'Boulder' ? 'V2' : grade, style: 'Redpoint' });
    session.finishAttempt(s, startedAt + 21000, { style: 'Redpoint', ascentM });
  }
  s.hrSum = 15000; s.hrCount = 100; s.hrMax = 180;
  s.hrZones = { range: [90, 110, 130, 150, 170, 190], ms: [60000, 120000, 0, 60000, 0] };
  s.hrCoverageMs = 240000; s.calorieDelta = 120;
  session.finishSession(s, startedAt + durationMs);
  companion.saveClimb(store, s, startedAt + 70000);
  return companion.readHistory(store, startedAt + 70000).find(value => value.session.startedAt === startedAt);
}
const all = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children || []).flatMap(all)];
const texts = tree => all(tree).filter(node => node.type === 'Text').flatMap(node => node.children).map(String);
const pickLabel = entry => `${analytics.localDay(entry.session.startedAt)} ${new Date(entry.session.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${entry.title || load.historyMode(entry.session.mode)} · ${load.historyMode(entry.session.mode)}`;
function harness(store, current, history) {
  store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: current.session.startedAt }));
  let refreshes = 0;
  const render = () => compareView(store, current, history, () => { refreshes++; });
  const click = (tree, label) => {
    const node = all(tree).find(value => value.type === 'Button' && value.props.label === label);
    assert.ok(node, `Missing button ${label}`); node.props.onClick();
  };
  return { render, click, refreshes: () => refreshes };
}

test('comparison starts collapsed, defaults to same mode and shows named metrics and ordered grades', () => {
  const day = new Date(2026, 0, 1).getTime();
  const store = storage(); activity(store, 'Outdoor', day, '5.9', 60000, 9);
  const same = activity(store, 'Outdoor', day + 100000, '5.9', 60000, 10), cross = activity(store, 'Boulder', day + 200000);
  companion.setActivity(store, same.session.startedAt, { title: 'Granite day' }, day + 300000);
  companion.setEffort(store, day, 5, day + 300000); companion.setEffort(store, same.session.startedAt, 7, day + 300000);
  const history = companion.readHistory(store, day + 300000), current = history.find(value => value.session.startedAt === day), ui = harness(store, current, history);
  let tree = ui.render();
  assert.deepEqual(texts(tree), []);
  assert.ok(all(tree).some(node => node.type === 'Button' && node.props.label === 'Compare activities'));
  ui.click(tree, 'Compare activities'); tree = ui.render();
  assert.ok(texts(tree).includes('1 retained activity · page 1 of 1'));
  assert.equal(all(tree).some(node => node.type === 'Button' && node.props.label.includes('Boulder')), false);
  ui.click(tree, pickLabel({ ...same, title: 'Granite day' })); tree = ui.render();
  const output = texts(tree);
  assert.ok(output.includes(`First · Climbing · ${analytics.localDay(day)} · Climbing`));
  assert.ok(output.includes('Ascent · 9 m / 10 m · Δ -1 m'), JSON.stringify(output));
  assert.ok(output.some(value => value.startsWith('Hardest sent · YDS · 5.9')));
  assert.ok(output.some(value => value.startsWith('YDS 5.9 sends · 1 / 1')));
  assert.ok(output.includes('Attempts · 1 / 1 · Δ 0'));
  assert.ok(output.includes('Pitches · 1 / 1 · Δ 0'));
  assert.ok(output.includes('Effort load · 5.0 AU / 7.0 AU · Δ -2 AU'));
  assert.ok(output.includes('Changes are first minus second.'));
  assert.ok(!JSON.stringify(tree).includes('37.'));
  assert.ok(cross);
});

test('all-mode picker compares cross-mode data, swaps and clears the reference', () => {
  const day = new Date(2026, 0, 1).getTime();
  const store = storage(), current = activity(store, 'Boulder', day), hang = activity(store, 'Hangboard', day + 100000);
  assert.equal(hangboard.hangProgress(hang.session, hang.session.finishedAt)?.stage, 'Complete');
  const ui = harness(store, current, companion.readHistory(store, day + 300000));
  let tree = ui.render(); ui.click(tree, 'Compare activities'); tree = ui.render();
  ui.click(tree, 'All modes'); tree = ui.render();
  assert.ok(all(tree).some(value => value.type === 'Button' && value.props.label === pickLabel(hang)));
  ui.click(tree, pickLabel(hang)); tree = ui.render();
  assert.ok(texts(tree).some(value => value.startsWith('Climb / hold ·')));
  assert.ok(texts(tree).some(value => value.includes('holds')), JSON.stringify(texts(tree)));
  assert.ok(!texts(tree).some(value => value.startsWith('Hardest sent')));
  ui.click(tree, 'Swap reference'); tree = ui.render(); assert.ok(texts(tree).some(value => value.startsWith('First · Hangboard')));
  ui.click(tree, 'Clear reference'); tree = ui.render(); assert.ok(texts(tree).includes('Choose a retained activity to compare.'));
});

test('comparison callbacks are inert after a render, tab switch, selection change or replacement', () => {
  const day = new Date(2026, 0, 1).getTime();
  const store = storage(), current = activity(store, 'Outdoor', day), ref = activity(store, 'Outdoor', day + 100000);
  const history = companion.readHistory(store, day + 300000), ui = harness(store, current, history);
  let tree = ui.render();
  const staleRenderButton = all(tree).find(node => node.type === 'Button' && node.props.label === 'Compare activities');
  ui.render(); staleRenderButton.props.onClick();
  assert.equal(ui.refreshes(), 0);
  tree = ui.render(); ui.click(tree, 'Compare activities'); tree = ui.render();
  const choose = all(tree).find(node => node.type === 'Button' && node.props.label.includes('Climbing'));
  store.setItem('crux.view', JSON.stringify({ tab: 'Trends', selected: current.session.startedAt })); choose.props.onClick();
  assert.equal(ui.refreshes(), 1);
  store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: current.session.startedAt + 1 }));
  choose.props.onClick(); assert.equal(ui.refreshes(), 1);
  store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: current.session.startedAt }));
  const replacement = { ...ref.session, finishedAt: ref.session.finishedAt + 1,
    attempts: ref.session.attempts.map(attempt => ({ ...attempt, grade: '5.10a' })) };
  companion.saveClimb(store, replacement, day + 300000);
  choose.props.onClick(); assert.equal(ui.refreshes(), 1);
});

test('empty history, pagination, excluded entries and absent measures stay bounded and explicit', () => {
  const day = new Date(2026, 0, 1).getTime();
  const store = storage(), current = activity(store, 'Indoor', day);
  let ui = harness(store, current, []), tree = ui.render(); ui.click(tree, 'Compare activities'); tree = ui.render();
  assert.ok(texts(tree).includes('0 retained activities · page 1 of 1'));
  compareView(store, null, []);
  const refs = Array.from({ length: 7 }, (_, index) => activity(store, 'Indoor', day + 100000 + index * 100000));
  const excluded = companion.readHistory(store, day + 1000000).find(value => value.session.startedAt === refs[0].session.startedAt);
  excluded.trainingExcluded = true;
  ui = harness(store, current, companion.readHistory(store, day + 1000000).map(value => value.session.startedAt === excluded.session.startedAt ? excluded : value));
  tree = ui.render(); ui.click(tree, 'Compare activities'); tree = ui.render();
  assert.ok(texts(tree).includes('7 retained activities · page 1 of 2'));
  assert.ok(all(tree).some(node => node.type === 'Button' && node.props.label === 'Next activities'));
  ui.click(tree, 'Next activities'); tree = ui.render(); assert.ok(texts(tree).includes('7 retained activities · page 2 of 2'));
  assert.equal(excluded.trainingExcluded, true);
});

test('duration rounding, partial ascent, missing grades and full grade distribution paging', () => {
  const day = new Date(2026, 0, 1).getTime(), store = storage();
  const current = activity(store, 'Outdoor', day, '5.9', 59600, 9), reference = activity(store, 'Outdoor', day + 100000, '5.10a', 65000, 10);
  const partialSession = { ...current.session, attempts: [...current.session.attempts,
    { ...current.session.attempts[0], routeIndex: 2, ascentM: null, grade: null }] };
  companion.saveClimb(store, partialSession, day + 300000);
  const history = companion.readHistory(store, day + 300000), partial = history.find(value => value.session.startedAt === day);
  const ui = harness(store, partial, history); let tree = ui.render();
  ui.click(tree, 'Compare activities'); tree = ui.render();
  ui.click(tree, pickLabel(reference)); tree = ui.render();
  let output = texts(tree);
  assert.ok(output.some(value => value.startsWith('Active · 1m 00s / 1m 05s · Δ -5.4 s')), JSON.stringify(output));
  assert.ok(output.some(value => value.startsWith('Ascent · ≥ 9 m / 10 m · Δ Unavailable')));
  assert.ok(output.some(value => value.startsWith('Hardest sent · YDS · 5.9 / 5.10a')));

  compareView(store, null, []);
  const noGradeSession = { ...partial.session, attempts: partial.session.attempts.map(attempt => ({ ...attempt, grade: null, style: 'Attempt', send: false })) };
  companion.saveClimb(store, noGradeSession, day + 300000);
  const noGrade = companion.readHistory(store, day + 300000).find(value => value.session.startedAt === day);
  const missingUi = harness(store, noGrade, [noGrade, reference]); tree = missingUi.render(); missingUi.click(tree, 'Compare activities'); tree = missingUi.render();
  missingUi.click(tree, pickLabel(reference)); tree = missingUi.render();
  assert.ok(texts(tree).some(value => value.startsWith('Hardest sent · YDS · Unavailable / 5.10a')));

  compareView(store, null, []);
  const many = { ...reference, session: { ...reference.session, attempts: Array.from({ length: 10 }, (_, index) => ({
    ...reference.session.attempts[0], routeIndex: index + 1, grade: `5.${index + 1}`, style: 'Redpoint', send: true,
  })) } };
  companion.saveClimb(store, many.session, day + 300000);
  const grSession = { ...partial.session, attempts: [...partial.session.attempts, ...many.session.attempts] };
  companion.saveClimb(store, grSession, day + 300000);
  const gr = companion.readHistory(store, day + 300000).find(value => value.session.startedAt === day);
  const gradeHistory = companion.readHistory(store, day + 300000);
  const gradeUi = harness(store, gr, gradeHistory); tree = gradeUi.render(); gradeUi.click(tree, 'Compare activities'); tree = gradeUi.render();
  gradeUi.click(tree, pickLabel(gradeHistory.find(value => value.session.startedAt === reference.session.startedAt))); tree = gradeUi.render();
  assert.ok(texts(tree).includes('Grade page 1 of 2'));
  gradeUi.click(tree, 'More grades'); tree = gradeUi.render();
  assert.ok(texts(tree).includes('Grade page 2 of 2'));
  assert.ok(texts(tree).some(value => value.startsWith('YDS 5.10 sends')));
});


test('Rest comparison is omitted whenever either side is imported, including swapped reference', () => {
  const day = Date.now() - 300000, store = storage();
  const first = activity(store, 'Outdoor', day), second = activity(store, 'Outdoor', day + 100000);
  second.session.imported = { format: 'TCX', sourceSamples: 0 };
  companion.saveClimb(store, second.session);
  const history = companion.readHistory(store), ui = harness(store, first, history);
  let tree = ui.render(); ui.click(tree, 'Compare activities'); tree = ui.render();
  ui.click(tree, pickLabel(second)); tree = ui.render();
  assert.equal(texts(tree).some(value => value.startsWith('Rest ·')), false);
  assert.ok(texts(tree).some(value => value.startsWith('Active ·')));
  ui.click(tree, 'Swap reference'); tree = ui.render();
  assert.equal(texts(tree).some(value => value.startsWith('Rest ·')), false);
});
