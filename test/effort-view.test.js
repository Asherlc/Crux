import test from 'node:test';
import assert from 'node:assert/strict';
import { effortView } from '../setting/effort.js';
import { effortProfile } from '../setting/track.js';
import { createSession, setPhase, startAttempt, finishAttempt, finishSession, pauseSession, resumeSession, recordSample, recordTrace } from '../common/session.js';

for (const type of ['View', 'Text', 'Button']) globalThis[type] = (props, children = []) => ({ type, props, children });
const walk = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...tree.children.flatMap(walk)];
const texts = tree => walk(tree).filter(node => node.type === 'Text').map(node => node.children.join(''));
const buttons = tree => walk(tree).filter(node => node.type === 'Button');
const graphs = tree => walk(tree).filter(node => node.props.style?.height === '110px');
const dots = tree => walk(tree).filter(node => node.props.style?.borderRadius === '50%');
const cursors = tree => walk(tree).filter(node => node.props.style?.width === '1px');
const near = (actual, expected) => assert.ok(Math.abs(parseFloat(actual) - expected) < 1e-8);
const base = Date.UTC(2026, 11, 18, 12);

function fixture() {
  const s = createSession('Outdoor', base, { discipline: 'rock', system: 'YDS' });
  s.traceInterval = 0.125;
  const sample = (seconds, heartRate, altitude, hrSource = 'watch') => {
    recordSample(s, { heartRate, altitude });
    recordTrace(s, base + seconds * 1000, { heartRate, altitude, hrSource, point: { lat: 40, lon: 10 + seconds / 100000 } });
  };
  setPhase(s, 'approach', base);
  sample(0, 80, -5);
  setPhase(s, 'rest', base + 9000);
  startAttempt(s, base + 10000, { discipline: 'rock', system: 'YDS', grade: '5.10a' });
  s.current.routeName = 'Original corner';
  sample(10, 120, 0);
  sample(10.125, 150, 5, 'strap');
  sample(15, 150, null, 'Private device');
  pauseSession(s, base + 20000);
  resumeSession(s, base + 30000);
  sample(30, 100, 10);
  finishAttempt(s, base + 35000, { style: 'Redpoint' });
  sample(40, 0, 0, 'strap');
  startAttempt(s, base + 45000, { discipline: 'rock', system: 'YDS', grade: '5.8' });
  s.current.routeName = 'Original ridge';
  sample(45, 110, 20);
  sample(50, null, 20);
  finishAttempt(s, base + 55000, { style: 'Attempt' });
  finishSession(s, base + 60000);
  return s;
}

test('real recorded effort shows exact fractional time, measured source, phase and unique climb without mutation', () => {
  const s = fixture(), profile = effortProfile(s), before = JSON.stringify({ s, profile });
  const changed = [], reviewed = [];
  const tree = effortView(s, profile, profile.peak, offset => changed.push(offset), index => reviewed.push(index));
  assert.equal(profile.samples[profile.peak].time, 10.125, 'earliest tied peak');
  assert.equal(profile.samples[profile.high].time, 45, 'earliest tied high point');
  assert.ok(texts(tree).includes('Sample 3 of 8 · Elapsed 0:00:10.125 (h:m:s)'));
  assert.ok(texts(tree).includes('Climb'));
  assert.ok(texts(tree).includes('HR 150 bpm · Strap'));
  assert.ok(texts(tree).includes('Altitude 5 m'));
  assert.ok(texts(tree).includes('Climb 1 · Original corner'));
  assert.ok(texts(tree).includes('YDS 5.10a · Redpoint'));
  assert.equal(graphs(tree).length, 2);
  assert.deepEqual(graphs(tree).map(graph => dots(graph).length), [6, 7], 'only actual readings become dots');
  assert.equal(cursors(tree).length, 2);
  cursors(tree).forEach(cursor => near(cursor.props.style.left, 6 + 10.125 / 60 * 88));
  assert.equal(texts(tree).filter(value => value === '0:00:00 (h:m:s)').length, 2);
  assert.equal(texts(tree).filter(value => value === '0:01:00 (h:m:s)').length, 2);
  for (const button of buttons(tree)) button.props.onClick();
  assert.deepEqual(reviewed, [0]);
  assert.deepEqual(changed, [profile.peak - 1, profile.peak + 1, profile.peak, profile.high]);
  assert.equal(JSON.stringify({ s, profile }), before);
  assert.ok(walk(tree).every(node => ['View', 'Text', 'Button'].includes(node.type)));
});

test('phase-filtered offsets keep full wall scale and review the absolute effective climb index', () => {
  const s = fixture(), profile = effortProfile(s, 'climb'), reviewed = [];
  const offset = profile.samples.findIndex(sample => sample.time === 45);
  assert.equal(profile.samples[offset].index, 6);
  const tree = effortView(s, profile, offset, () => {}, index => reviewed.push(index));
  assert.ok(texts(tree).includes('Climb 2 · Original ridge'));
  assert.ok(texts(tree).includes('YDS 5.8 · Attempt'));
  assert.equal(buttons(tree).filter(button => button.props.label.startsWith('Review climb')).length, 1);
  buttons(tree).find(button => button.props.label === 'Review climb 2').props.onClick();
  assert.deepEqual(reviewed, [1]);
  cursors(tree).forEach(cursor => near(cursor.props.style.left, 72));
  assert.ok(texts(tree).includes('0:01:00 (h:m:s)'));
});

test('phone-edited route name is preferred only on an own integer route key with printable text', () => {
  const s = fixture(), profile = effortProfile(s), offset = profile.high, routeIndex = s.attempts[1].routeIndex;
  const routes = { [routeIndex]: { name: '  Phone ridge 🧗  ', notes: 'Private beta' } };
  const before = JSON.stringify(routes);
  const tree = effortView(s, profile, offset, () => {}, () => {}, routes);
  assert.ok(texts(tree).includes('Climb 2 · Phone ridge 🧗'));
  assert.equal(texts(tree).some(text => text.includes('Private beta')), false);
  assert.equal(JSON.stringify(routes), before);
  for (const invalid of [Object.create(routes), { [routeIndex]: { name: 'Bad\nname' } }, { [routeIndex]: { name: '' } },
    { [routeIndex]: { name: 5 } }, { [routeIndex]: Object.create({ name: 'Inherited name' }) }]) {
    assert.ok(texts(effortView(s, profile, offset, null, null, invalid)).includes('Climb 2 · Original ridge'));
  }
  s.attempts[1].routeIndex = '2';
  assert.ok(texts(effortView(s, profile, offset, null, null, { 2: { name: 'Wrong key type' } })).includes('Climb 2 · Original ridge'));
});

test('all modes and imports support HR-only or altitude-only samples with unavailable controls omitted', () => {
  for (const mode of ['Outdoor', 'Indoor', 'Boulder', 'Hangboard']) {
    const s = { ...fixture(), mode, attempts: [], pauses: [], pausedMs: 0,
      trace: [[0, 120, null, null, null], [5, 130, null, null, null]], tracePhases: [], traceHrSources: ['watch', 'strap'],
      imported: { format: 'FIT', sourceSamples: 100 } };
    let profile = effortProfile(s), tree = effortView(s, profile, profile.peak, () => {}, () => {});
    assert.equal(graphs(tree).length, 2);
    assert.ok(texts(tree).includes('Altitude unavailable'));
    assert.ok(texts(tree).includes('Recorded (phase unknown)'));
    assert.ok(buttons(tree).some(button => button.props.label === 'Peak HR'));
    assert.equal(buttons(tree).some(button => button.props.label === 'High point' || button.props.label.startsWith('Review climb')), false);
    s.trace = [[0, 0, -0.25, null, null], [5, 255, 0, null, null]];
    profile = effortProfile(s); tree = effortView(s, profile, 1, () => {}, () => {});
    assert.equal(profile.peak, -1);
    assert.ok(texts(tree).includes('HR unavailable'));
    assert.ok(texts(tree).includes('Altitude 0 m'));
    assert.ok(texts(tree).includes('Altitude · -0.25–0 m'));
    assert.equal(buttons(tree).some(button => button.props.label === 'Peak HR'), false);
    assert.ok(buttons(tree).some(button => button.props.label === 'High point'));
    assert.equal(dots(graphs(tree)[0]).length, 0);
  }
});

test('unavailable or invalid selections have no callbacks and navigation controls never leave the filtered sample range', () => {
  const s = fixture(), profile = effortProfile(s);
  for (const position of [-1, profile.samples.length, 0.5, NaN]) {
    const tree = effortView(s, profile, position, () => assert.fail('No selection'), () => assert.fail('No selection'));
    assert.deepEqual(texts(tree), ['No measured effort sample selected.']);
    assert.equal(buttons(tree).length, 0);
  }
  for (const session of [{ ...s, finishedAt: null }, { ...s, trace: [] }, { ...s, trace: [[0, 0, null, null, null]] }]) {
    assert.equal(effortProfile(session), null);
    assert.equal(buttons(effortView(session, effortProfile(session), 0, () => {}, () => {})).length, 0);
  }
  for (let position = 0; position < profile.samples.length; position++) {
    const offsets = [];
    const tree = effortView(s, profile, position, offset => offsets.push(offset));
    for (const button of buttons(tree)) button.props.onClick();
    assert.ok(offsets.every(offset => Number.isInteger(offset) && offset >= 0 && offset < profile.samples.length));
    assert.equal(buttons(tree).some(button => button.props.label === 'Previous sample'), position > 0);
    assert.equal(buttons(tree).some(button => button.props.label === 'Next sample'), position < profile.samples.length - 1);
  }
});

test('unknown pause timing, incompatible phases, ambiguous and untimed climbs never expose a review action', () => {
  for (const change of [s => { s.pausedMs = 10000; delete s.pauses; },
    s => { s.attempts.push({ ...s.attempts[0] }); }, s => { delete s.attempts[0].startedAt; },
    s => { s.tracePhases[2] = 'rest'; }]) {
    const s = fixture(); change(s);
    const profile = effortProfile(s), tree = effortView(s, profile, profile.peak, () => {}, () => assert.fail('No unique climb'));
    assert.equal(buttons(tree).some(button => button.props.label.startsWith('Review climb')), false);
    if (!profile.pauseLocationsKnown) assert.ok(texts(tree).some(text => text.includes('Pause timing unavailable')));
    assert.ok(walk(tree).every(node => !node.props.style?.backgroundImage));
  }
  const s = fixture(), profile = effortProfile(s, 'rest');
  const tree = effortView(s, profile, 0, () => {}, () => {});
  assert.ok(texts(tree).includes('HR unavailable'));
  assert.equal(buttons(tree).some(button => button.props.label.startsWith('Review climb')), false);
});

test('sampled dot strips retain cursor and actual extrema with bounded dots and honest first-240 disclosure', () => {
  const s = { ...fixture(), attempts: [], pauses: [], pausedMs: 0, finishedAt: base + 3600000,
    trace: Array.from({ length: 301 }, (_, i) => [i + 0.001, i === 113 ? 254 : 100 + i % 100,
      i === 77 ? 300.123456789 : 200.333333333 + (i % 3) * 0.01, null, null]), tracePhases: [] };
  const profile = effortProfile(s), offsets = [], before = JSON.stringify({ s, profile });
  assert.equal(profile.samples.length, 240);
  const position = 238, tree = effortView(s, profile, position, offset => offsets.push(offset));
  for (const graph of graphs(tree)) {
    assert.ok(dots(graph).length <= 60);
    for (const offset of [position, profile.peak, profile.high]) {
      assert.ok(dots(graph).some(dot => Math.abs(parseFloat(dot.props.style.left) - (6 + profile.samples[offset].time / 3600 * 88)) < 1e-8));
    }
    for (const dot of dots(graph)) {
      assert.ok(parseFloat(dot.props.style.left) >= 6 && parseFloat(dot.props.style.left) <= 94);
      assert.ok(parseFloat(dot.props.style.top) >= 12 && parseFloat(dot.props.style.top) <= 88);
    }
  }
  assert.ok(texts(tree).some(text => /^Plot uses \d+ of 240 sample positions/.test(text)));
  assert.ok(texts(tree).includes('Inspection uses the first 240 trace rows.'));
  assert.ok(texts(tree).includes('1:00:00 (h:m:s)'));
  assert.ok(texts(tree).some(text => text.includes('Retained-sample peak HR')));
  assert.ok(texts(tree).some(text => text.includes('300.12 m')));
  assert.equal(texts(tree).some(text => /\d+\.\d{4,}/.test(text)), false);
  assert.ok(buttons(tree).some(button => button.props.label === 'Back 20 samples'));
  for (const button of buttons(tree)) button.props.onClick();
  assert.ok(offsets.every(offset => offset >= 0 && offset < 240));
  assert.equal(JSON.stringify({ s, profile }), before);
});


test('clock labels round to milliseconds across minute and hour boundaries without float artifacts', () => {
  const s = { ...fixture(), finishedAt: base + 3600000, attempts: [], pauses: [], pausedMs: 0,
    trace: [[59.999999999, 120, 200.123456789, null, null], [3600, 121, 200.5, null, null]], tracePhases: [] };
  const profile = effortProfile(s);
  const tree = effortView(s, profile, 0, () => {}, () => {});
  assert.ok(texts(tree).includes('Sample 1 of 2 · Elapsed 0:01:00 (h:m:s)'));
  assert.ok(texts(tree).includes('Altitude 200.12 m'));
  assert.equal(texts(tree).filter(text => text === '1:00:00 (h:m:s)').length, 2);
  assert.ok(texts(tree).includes('Altitude · 200.12–200.5 m'));
});
