import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lapsView } from '../setting/laps.js';
import { hangIntervals } from '../common/hangboard.js';
import { createSession, startAttempt, finishAttempt, finishSession, pauseSession, resumeSession, recordSample, getTotals, setPhase, markTravelLap, recordTrace } from '../common/session.js';

for (const type of ['View', 'Text', 'Button']) globalThis[type] = (props, children = []) => ({ type, props, children });
const walk = node => !node || typeof node !== 'object' ? [] : [node, ...node.children.flatMap(walk)];
const texts = node => walk(node).filter(n => n.type === 'Text').map(n => n.children.join(''));
const labels = node => walk(node).filter(n => n.type === 'Button').map(n => n.props.label);
const base = 1700000000000;
const fixture = () => ({ startedAt: base, finishedAt: base + 100000, mode: 'Outdoor', phase: 'finished', pausedMs: 10000,
  pauses: [[base + 30000, base + 40000]], attempts: [
    { startedAt: base + 10000, finishedAt: base + 50000, discipline: 'lead', grade: '5.10a', style: 'Redpoint', pitchCount: 2, ascentM: 15, hrCount: 2, hrSum: 300, hrMax: 160 },
    { startedAt: base + 60000, finishedAt: base + 90000, grade: '5.9', style: 'Attempt', manualEnd: true },
  ], trace: [[0, 100], [10, 140], [30, 250], [40, 160], [50, 110], [70, null], [100, 120]] });
function harness(s = fixture()) {
  lapsView(null, null);
  let entry = { session: s }, tree, refreshed = 0;
  const values = new Map([['crux.view', JSON.stringify({ tab: 'Logbook', selected: s.startedAt })]]);
  const storage = { getItem: key => values.get(key), setItem() { throw Error('No writes allowed'); } };
  const render = () => tree = lapsView(storage, entry, () => { refreshed++; render(); });
  const click = label => {
    const node = walk(tree).find(n => n.type === 'Button' && n.props.label === label);
    assert.ok(node, label); node.props.onClick();
  };
  render();
  return { storage, values, click, render, get tree() { return tree; }, get refreshed() { return refreshed; }, replace(s) { entry = { session: s }; render(); } };
}
const rows = tree => walk(tree).filter(n => n.type === 'View' && n.props.style?.borderBottom);

test('motion presentation carries pace seconds, bounds precision and distinguishes measured zero from missing', () => {
  const source = readFileSync(new URL('../setting/laps.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  const render = new Function('motionValues', source + '\nreturn motionSummary;')(value => value);
  const labels = value => render(value).map(node => node.children[0]);
  assert.deepEqual(labels({ speed: 4.5678, pace: 359.6, cadence: 98.7, stride: 0.6789, vertical: -123.6, maxSpeed: 7.876 }), [
    'Speed 4.6 km/h · Pace 6:00 /km', 'Cadence 99 steps/min · Step length 0.68 m/step', 'Vertical -124 m/h · Max speed 7.9 km/h',
  ]);
  assert.deepEqual(labels({ speed: 0, pace: 0, cadence: 0, stride: 0, vertical: 0, maxSpeed: 0 }), [
    'Speed 0.0 km/h · Pace 0:00 /km', 'Cadence 0 steps/min · Step length 0.00 m/step', 'Vertical 0 m/h · Max speed 0.0 km/h',
  ]);
  assert.deepEqual(labels({ speed: 0.001, pace: null, cadence: 0.1, stride: 0.0001, vertical: null, maxSpeed: NaN }), [
    'Speed <0.1 km/h', 'Cadence <1 steps/min · Step length <0.01 m/step',
  ]);
  assert.deepEqual(labels({ speed: null, pace: null, cadence: null, stride: null, vertical: null, maxSpeed: null }), []);
  assert.deepEqual(labels(null), []);
  assert.deepEqual(labels({ vertical: -0.1 }), ['Vertical >−1 m/h']);
  assert.deepEqual(labels({ vertical: 0.1 }), ['Vertical <1 m/h']);
  assert.deepEqual(labels({ vertical: 0 }), ['Vertical 0 m/h']);
  assert.deepEqual(labels({ vertical: null }), []);
});

test('finished lap details stay collapsed until selected and never mutate history', () => {
  const s = fixture(), original = JSON.stringify(s), h = harness(s);
  assert.deepEqual(labels(h.tree), ['Lap details']); assert.deepEqual(texts(h.tree), []);
  h.click('Lap details');
  assert.ok(texts(h.tree).includes('Active 1m 30s · elapsed 1m 40s'));
  const detail = rows(h.tree); assert.equal(detail.length, 5);
  assert.deepEqual(detail.map(r => texts(r)[0]), ['Recovery or other time', 'Climb 1 · 2 pitches', 'Recovery or other time', 'Climb 2', 'Recovery or other time']);
  assert.ok(texts(detail[1]).includes('Active 0m 30s · elapsed 0m 40s'));
  assert.ok(texts(detail[1]).includes('lead · 5.10a · Redpoint'));
  assert.ok(texts(detail[1]).includes('HR avg 150 bpm · max 160 bpm'));
  assert.ok(texts(detail[1]).includes('Gain 15 m'));
  assert.ok(texts(detail[4]).includes('HR avg 120 bpm · max 120 bpm'));
  assert.ok(texts(detail[1]).some(t => t.includes(new Date(s.attempts[0].startedAt).toLocaleTimeString())));
  h.click('Active only'); assert.equal(rows(h.tree).length, 2);
  assert.ok(texts(h.tree).includes('Active 1m 30s · elapsed 1m 40s'));
  assert.equal(JSON.stringify(s), original);
});

test('trace HR excludes pause samples and respects interval boundaries without inventing gain', () => {
  const s = fixture(); delete s.attempts[0].hrCount; delete s.attempts[0].hrSum; delete s.attempts[0].hrMax;
  const h = harness(s); h.click('Lap details');
  assert.ok(texts(rows(h.tree)[1]).includes('HR avg 150 bpm · max 160 bpm'));
  assert.ok(texts(rows(h.tree)[2]).includes('HR avg 110 bpm · max 110 bpm'));
  assert.ok(texts(rows(h.tree)[3]).includes('HR unavailable'));
  assert.ok(texts(rows(h.tree)[3]).includes('Gain unavailable'));
});

test('legacy missing or overlapping boundaries and unlocated pauses use honest session fallback', () => {
  for (const change of [s => delete s.attempts[0].startedAt, s => s.attempts[1].startedAt = base + 20000,
    s => delete s.pauses, s => s.pauses = [[base + 30000, base + 50000]], s => s.pausedMs = 0,
    s => s.pausedMs = -1, s => s.pausedMs = Infinity, s => s.pausedMs = 200000]) {
    const s = fixture(); change(s); const h = harness(s); h.click('Lap details');
    assert.equal(rows(h.tree).length, 1); assert.equal(texts(rows(h.tree)[0])[0], 'Session');
    assert.ok(texts(rows(h.tree)[0]).includes('Gain 15 m'));
    assert.ok(texts(h.tree).includes('Lap timing unavailable for this session. Session totals shown.'));
    h.click('Active only'); assert.equal(rows(h.tree).length, 0);
    assert.ok(texts(h.tree).includes('No timed active intervals recorded.'));
  }
});

test('a climbing plan adds no invented climbs and unfinished sessions return null', () => {
  const s = fixture(); s.attempts = []; s.plan = { exercises: [{ grade: '5.12', reps: 20 }] };
  const h = harness(s); h.click('Lap details'); assert.equal(rows(h.tree).length, 1);
  h.click('Active only'); assert.equal(rows(h.tree).length, 0);
  assert.equal(lapsView(h.storage, { session: { ...s, finishedAt: null } }), null);
  assert.equal(lapsView(h.storage, null), null);
});

test('pagination is bounded and active filtering resets the page', () => {
  const s = fixture(); s.pausedMs = 0; s.pauses = [];
  s.attempts = Array.from({ length: 12 }, (_, i) => ({ startedAt: base + i * 6000 + 1000, finishedAt: base + i * 6000 + 4000 }));
  const h = harness(s); h.click('Lap details'); assert.equal(rows(h.tree).length, 5);
  assert.ok(texts(h.tree).includes('Page 1 of 5'));
  h.click('Next laps'); assert.ok(texts(h.tree).includes('Page 2 of 5'));
  h.click('Active only'); assert.ok(texts(h.tree).includes('Page 1 of 3'));
  h.click('Next laps'); h.click('Next laps'); assert.equal(rows(h.tree).length, 2);
  assert.equal(labels(h.tree).includes('Next laps'), false);
  h.click('Previous laps'); assert.equal(rows(h.tree).length, 5);
});

test('events are scoped to storage selection and rendering revision and reset on exit or end change', () => {
  const h = harness(); const old = walk(h.tree).find(n => n.type === 'Button').props.onClick;
  h.render(); old(); assert.equal(h.refreshed, 0);
  for (const view of [{ tab: 'Live', selected: base }, { tab: 'Logbook', selected: base + 1 }, {}, null]) {
    h.values.set('crux.view', JSON.stringify(view)); h.click('Lap details'); assert.equal(h.refreshed, 0);
  }
  h.values.set('crux.view', JSON.stringify({ tab: 'Logbook', selected: base })); h.click('Lap details');
  const stale = walk(h.tree).find(n => n.type === 'Button').props.onClick;
  h.replace({ ...fixture(), finishedAt: base + 110000 }); assert.deepEqual(labels(h.tree), ['Lap details']);
  stale(); assert.equal(h.refreshed, 1);
  h.click('Lap details'); lapsView(h.storage, null); const before = h.refreshed;
  walk(h.tree).find(n => n.type === 'Button').props.onClick(); assert.equal(h.refreshed, before);
  h.render(); assert.deepEqual(labels(h.tree), ['Lap details']);
});

function hang(endMs, pauses = [], plan) {
  return { startedAt: base, finishedAt: base + endMs, mode: 'Hangboard', discipline: 'hangboard', phase: 'finished',
    attempts: [], pausedMs: pauses.reduce((sum, p) => sum + p[1] - p[0], 0), pauses,
    plan: plan || { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 2, reps: 2 }], rounds: 1 } };
}
test('Hangboard maps real ready holds rest and partial stop through pauses', () => {
  const h = harness(hang(25000, [[base + 8000, base + 13000]])); h.click('Lap details');
  const detail = rows(h.tree); assert.equal(detail.length, 4);
  assert.deepEqual(detail.map(r => texts(r)[0]), ['Ready', 'Hang 1 · Edge · round 1 · step 1 · rep 1', 'Rest', 'Hang 2 · Edge · round 1 · step 1 · rep 2 · partial']);
  assert.ok(texts(detail[1]).includes('Active 0m 10s · elapsed 0m 15s'));
  assert.ok(texts(detail[3]).includes('Active 0m 3s · elapsed 0m 3s'));
  assert.ok(texts(h.tree).includes('Active 0m 20s · elapsed 0m 25s'));
  h.click('Active only'); assert.equal(rows(h.tree).length, 2);
  assert.ok(rows(h.tree).every(r => texts(r).includes('Gain unavailable')));
});

test('Hangboard early Ready and exact pause boundaries remain gaps and completion is bounded', () => {
  for (const [end, pauses, expected] of [[3000, [], ['Ready']], [10000, [[base + 5000, base + 10000]], ['Ready']],
    [40000, [], ['Ready', 'Hang 1 · Edge · round 1 · step 1 · rep 1', 'Rest', 'Hang 2 · Edge · round 1 · step 1 · rep 2', 'Complete']]]) {
    const h = harness(hang(end, pauses)); h.click('Lap details');
    assert.deepEqual(rows(h.tree).map(r => texts(r)[0]), expected);
  }
});

test('Hangboard repeated sets and rounds use expanded real intervals only', () => {
  const plan = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 1, restSeconds: 1, reps: 2 },
    { discipline: 'hangboard', name: 'Sloper', climbSeconds: 1, restSeconds: 1, reps: 1 }],
    sets: [{ start: 1, end: 2, repeats: 2 }], rounds: 2 };
  const holds = hangIntervals(plan), h = harness(hang(holds.at(-1).endMs, [], plan));
  h.click('Lap details'); h.click('Active only');
  let count = rows(h.tree).length;
  while (labels(h.tree).includes('Next laps')) { h.click('Next laps'); assert.ok(rows(h.tree).length <= 5); count += rows(h.tree).length; }
  assert.equal(count, holds.length);
  assert.ok(texts(h.tree).some(t => t.includes('round 2')));
  assert.ok(texts(h.tree).includes(`Active ${Math.floor(holds.at(-1).endMs / 60000)}m ${Math.floor(holds.at(-1).endMs / 1000) % 60}s · elapsed ${Math.floor(holds.at(-1).endMs / 60000)}m ${Math.floor(holds.at(-1).endMs / 1000) % 60}s`));
});


test('real finished session agrees with active totals and cumulative FIT metre rounding', () => {
  const s = createSession('Outdoor', base);
  startAttempt(s, base + 1000);
  recordSample(s, { heartRate: 100, altitude: 10 });
  recordSample(s, { heartRate: 140, altitude: 10.4 });
  pauseSession(s, base + 3000); resumeSession(s, base + 5000);
  finishAttempt(s, base + 6000, { style: 'Redpoint' });
  startAttempt(s, base + 7000);
  recordSample(s, { heartRate: 120, altitude: 20 });
  recordSample(s, { heartRate: 140, altitude: 20.4 });
  finishAttempt(s, base + 10000, { style: 'Attempt' }); finishSession(s, base + 12000);
  const h = harness(s); h.click('Lap details');
  const total = getTotals(s, s.finishedAt);
  assert.equal(total.totalDuration, 10000);
  assert.ok(texts(h.tree).includes('Active 0m 10s · elapsed 0m 12s'));
  h.click('Active only');
  assert.deepEqual(rows(h.tree).map(r => texts(r).find(t => t.startsWith('Gain '))), ['Gain 0 m', 'Gain 1 m']);
  assert.equal(Math.round(total.ascentM), 1);
});


test('selected-only view is implicit Logbook and manual finishes are complete climbs', () => {
  const h = harness(); h.values.set('crux.view', JSON.stringify({ selected: base }));
  h.click('Lap details'); assert.equal(h.refreshed, 1);
  assert.ok(texts(h.tree).includes('Climb 2'));
  assert.equal(texts(h.tree).some(t => t.startsWith('Climb') && t.includes('partial')), false);
});


function travelSession() {
  const s = createSession('Outdoor', base, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  const sample = (at, altitude, heartRate, lat) => {
    recordSample(s, { altitude, heartRate });
    recordTrace(s, base + at, { altitude, heartRate, ...(lat ? { point: { lat, lon: -120 } } : {}) });
  };
  setPhase(s, 'approach', base);
  sample(1000, 10, 100, 40); sample(6000, 10.4, 140, 40.0001);
  markTravelLap(s, base + 10000);
  sample(11000, 10.8, 120, 40.0002);
  pauseSession(s, base + 12000); resumeSession(s, base + 14000);
  sample(15000, 11.2, 160, 40.0003);
  setPhase(s, 'rest', base + 20000);
  startAttempt(s, base + 22000); sample(23000, 20, 140); sample(24000, 20.4, 150);
  finishAttempt(s, base + 25000);
  setPhase(s, 'descent', base + 27000);
  sample(28000, 30, 130, 40.0004); sample(33000, 29, 150, 40.0005);
  markTravelLap(s, base + 35000);
  recordTrace(s, base + 38000, { heartRate: 220 });
  setPhase(s, 'rest', base + 40000);
  startAttempt(s, base + 42000); sample(43000, 40, 140); sample(44000, 40.4, 150);
  finishAttempt(s, base + 45000);
  setPhase(s, 'descent', base + 47000); finishSession(s, base + 50000);
  return s;
}
function allRows(h) {
  const result = [...rows(h.tree)];
  while (labels(h.tree).includes('Next laps')) { h.click('Next laps'); assert.ok(rows(h.tree).length <= 5); result.push(...rows(h.tree)); }
  return result;
}

test('real measured travel laps interleave climbs and recovery with per-phase numbering, pause timing and distinct metrics', () => {
  const s = travelSession(), before = JSON.stringify(s), h = harness(s);
  h.click('Lap details');
  const detail = allRows(h);
  assert.deepEqual(detail.map(r => texts(r)[0]), ['Approach 1', 'Approach 2', 'Recovery or other time', 'Climb 1',
    'Recovery or other time', 'Descent 1', 'Descent 2', 'Recovery or other time', 'Climb 2', 'Recovery or other time', 'Descent 3']);
  assert.ok(texts(detail[0]).includes('Manual mark'));
  assert.ok(texts(detail[1]).includes('Interval end'));
  assert.ok(texts(detail[1]).includes('Active 0m 8s · elapsed 0m 10s'));
  assert.ok(texts(detail[0]).includes('HR avg 120 bpm · max 140 bpm'));
  assert.ok(texts(detail[1]).includes('HR avg 140 bpm · max 160 bpm'));
  assert.ok(texts(detail[0]).includes(`Distance ${Math.round(s.travelLaps[0].distanceM)} m`));
  assert.ok(texts(detail[0]).includes('Loss 0 m'));
  assert.ok(texts(detail[5]).includes('Loss 1 m'));
  assert.ok(texts(detail[5]).includes('Gain 0 m'));
  assert.ok(texts(detail[6]).includes('HR avg unavailable · max unavailable'));
  assert.ok(texts(detail[6]).includes('Distance unavailable'));
  assert.ok(texts(detail[6]).includes('Gain unavailable'));
  assert.ok(texts(detail[6]).includes('Loss unavailable'));
  assert.ok(!texts(detail[6]).some(t => t.includes('220')));
  assert.ok(texts(detail[3]).includes('Gain 0 m'));
  assert.ok(texts(detail[8]).includes('Gain 1 m'));
  assert.ok(texts(h.tree).includes('Active 0m 48s · elapsed 0m 50s'));
  h.click('Active only');
  assert.ok(texts(h.tree).includes('Page 1 of 2'));
  assert.deepEqual(allRows(h).map(r => texts(r)[0]), ['Approach 1', 'Approach 2', 'Climb 1', 'Descent 1', 'Descent 2', 'Climb 2', 'Descent 3']);
  assert.equal(JSON.stringify(s), before);
});

function travel(from, to, patch = {}) {
  return { phase: 'approach', startedAt: base + from, finishedAt: base + to, duration: to - from, manual: false,
    distanceM: null, gainM: null, lossM: null, avgHeartRate: null, maxHeartRate: null, ...patch };
}

test('Mountain travel trigger labels distinguish automatic distance, manual and interval without inventing motion', () => {
  for (const [patch, label] of [[{ trigger: 'distance' }, 'Auto distance'], [{ manual: true }, 'Manual mark'], [{}, 'Interval end']]) {
    const s = { ...fixture(), mountain: true, attempts: [], pausedMs: 0, pauses: [], travelLaps: [travel(0, 100000, patch)] };
    const before = JSON.stringify(s), h = harness(s); h.click('Lap details');
    const detail = texts(rows(h.tree)[0]);
    assert.ok(detail.includes(label));
    assert.ok(!detail.some(value => /^(Speed|Pace|Cadence|Step length|Vertical|Max speed) /.test(value)));
    assert.equal(JSON.stringify(s), before);
  }
});

test('real Mountain lap motion renders compact measured units, zeroes and gaps without duplicating travel metrics', () => {
  const motion = { distanceM: 250, speedMs: 90000, cadenceSteps: 120, cadenceMs: 90000, strideM: 250, strideSteps: 400,
    verticalM: 10, verticalMs: 90000, maxSpeed: 12.345 };
  const s = { ...fixture(), mountain: true, attempts: [], pausedMs: 0, pauses: [], travelLaps: [travel(0, 100000, {
    trigger: 'distance', distanceM: 250, gainM: 10, lossM: 0, avgHeartRate: 120, maxHeartRate: 150, motion,
  })] };
  const original = JSON.stringify(s), h = harness(s); h.click('Lap details');
  const values = texts(rows(h.tree)[0]);
  for (const value of ['Auto distance', 'Speed 10.0 km/h · Pace 6:00 /km', 'Cadence 80 steps/min · Step length 0.63 m/step',
    'Vertical 400 m/h · Max speed 12.3 km/h', 'Distance 250 m', 'HR avg 120 bpm · max 150 bpm']) assert.equal(values.filter(v => v === value).length, 1, value);
  assert.equal(JSON.stringify(s), original);
  s.travelLaps[0].motion = { distanceM: 0, speedMs: 90000, cadenceSteps: 0, cadenceMs: 90000, strideM: 0, strideSteps: 1,
    verticalM: 0, verticalMs: 90000, maxSpeed: 0 };
  h.render();
  const zeroes = texts(rows(h.tree)[0]);
  assert.ok(zeroes.includes('Speed 0.0 km/h'));
  assert.ok(zeroes.includes('Cadence 0 steps/min · Step length 0.00 m/step'));
  assert.ok(zeroes.includes('Vertical 0 m/h · Max speed 0.0 km/h'));
  assert.ok(!zeroes.some(value => value.includes('Pace')));
  s.travelLaps[0].motion = { distanceM: 250, cadenceSteps: 120 };
  h.render(); assert.ok(!texts(rows(h.tree)[0]).some(value => /^(Speed|Pace|Cadence|Step length|Vertical|Max speed) /.test(value)));
  s.mountain = false; s.travelLaps[0].motion = motion;
  h.render(); assert.ok(!texts(rows(h.tree)[0]).some(value => /^Speed /.test(value)));
});

test('travel-only rows preserve zeroes and independent nullable HR without trace substitution', () => {
  const s = { ...fixture(), attempts: [], pausedMs: 0, pauses: [], travelLaps: [travel(0, 100000, {
    distanceM: 0, gainM: 0, lossM: 0, avgHeartRate: 120.6 })] };
  const h = harness(s); h.click('Lap details');
  const detail = texts(rows(h.tree)[0]);
  for (const value of ['Approach 1', 'Interval end', 'Distance 0 m', 'Gain 0 m', 'Loss 0 m', 'HR avg 121 bpm · max unavailable']) assert.ok(detail.includes(value), value);
  h.click('Active only'); assert.equal(rows(h.tree).length, 1);
  s.travelLaps[0].avgHeartRate = null; s.travelLaps[0].maxHeartRate = 151.2;
  h.render(); assert.ok(texts(rows(h.tree)[0]).includes('HR avg unavailable · max 151 bpm'));
});

test('invalid travel, overlapping timelines and unlocated pauses retain session fallback without mutation', () => {
  const changes = [s => s.travelLaps = null, s => s.travelLaps = [null],
    s => s.travelLaps[0].phase = 'rest', s => s.travelLaps[0].manual = 'yes',
    s => s.travelLaps[0].distanceM = -1, s => s.travelLaps[0].startedAt = base - 1,
    s => s.travelLaps[0].duration--, s => s.travelLaps[0].finishedAt = base + 110000,
    s => s.attempts = [{ startedAt: base + 1000, finishedAt: base + 2000, ascentM: 2 }],
    s => { s.pausedMs = 10000; delete s.pauses; },
    s => { s.pausedMs = 10000; s.pauses = [[base + 10000, base + 20000]]; },
    s => s.attempts = [null]];
  for (const change of changes) {
    const s = { ...fixture(), attempts: [], pausedMs: 0, pauses: [], travelLaps: [travel(0, 100000)] };
    change(s); const before = JSON.stringify(s), h = harness(s); h.click('Lap details');
    assert.equal(rows(h.tree).length, 1); assert.equal(texts(rows(h.tree)[0])[0], 'Session');
    assert.ok(texts(h.tree).includes('Lap timing unavailable for this session. Session totals shown.'));
    h.click('Active only'); assert.equal(rows(h.tree).length, 0);
    assert.equal(JSON.stringify(s), before);
  }
  for (const mode of [undefined, 'Indoor', 'Boulder']) {
    const s = fixture(); s.mode = mode; s.travelLaps = [null];
    const h = harness(s); h.click('Lap details');
    assert.ok(texts(h.tree).includes('Climb 1 · 2 pitches'));
  }
});

test('travel page callbacks retain existing revision and selected Logbook guards', () => {
  const h = harness(travelSession()); h.click('Lap details');
  const next = walk(h.tree).find(n => n.props.label === 'Next laps').props.onClick;
  h.render(); const count = h.refreshed; next(); assert.equal(h.refreshed, count);
  const active = walk(h.tree).find(n => n.props.label === 'Active only').props.onClick;
  h.values.set('crux.view', JSON.stringify({ tab: 'Workout', selected: base }));
  active(); assert.equal(h.refreshed, count);
  h.values.set('crux.view', JSON.stringify({ tab: 'Logbook', selected: base }));
  h.click('Next laps'); assert.ok(texts(h.tree).includes('Page 2 of 3'));
});


test('imported residual intervals are unclassified while mapped climb labels and native recovery stay unchanged', () => {
  const s = fixture(); s.imported = { format: 'TCX', sourceSamples: 7 };
  const h = harness(s); h.click('Lap details');
  assert.deepEqual(rows(h.tree).map(row => texts(row)[0]),
    ['Unclassified time', 'Climb 1 · 2 pitches', 'Unclassified time', 'Climb 2', 'Unclassified time']);
  assert.equal(texts(h.tree).some(value => value.includes('Recovery or other time')), false);
});
