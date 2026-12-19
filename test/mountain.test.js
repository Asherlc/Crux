import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleMountain, mountainValues, motionValues, mountainAlert } from '../common/mountain.js';
import { createSession, setPhase, recordSample, recordTrace, markTravelLap, markDistanceLap,
  travelLapStats, pauseSession, resumeSession, finishSession } from '../common/session.js';
import { rangeTo } from '../common/outdoor.js';

const start = new Date(2026, 11, 18, 12).getTime();
const at = seconds => start + seconds * 1000;
const point = steps => ({ lat: 45 + steps * 0.00001, lon: 7 });
const metres = rangeTo(point(0), point(1)).metres;
const close = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
function session(now = start) {
  const s = createSession('Outdoor', now);
  s.mountain = true;
  setPhase(s, 'approach', now);
  return s;
}
function reading(seconds, changes = {}) {
  return { steps: 100 + seconds * 2, altitude: 100 + seconds / 10, altAt: at(seconds), point: point(seconds), fixAt: at(seconds), ...changes };
}
function tick(s, state, seconds, changes = {}) {
  const sample = reading(seconds, changes);
  const previous = s.phaseStats[s.phase]?.distanceM || 0;
  recordSample(s, { heartRate: 120, altitude: sample.altitude });
  recordTrace(s, at(seconds), { altitude: sample.altitude, altAt: sample.altAt, point: sample.point, fixAt: sample.fixAt });
  const changed = sampleMountain(s, state, at(seconds), sample);
  return { changed, previous };
}
function walk(s, state, from = 0, to = 6, changes = () => ({})) {
  for (let i = from; i <= to; i++) tick(s, state, i, changes(i));
}
const allFields = [
  'travelSpeed', 'travelPace', 'cadence', 'stride', 'slope', 'travelVertical',
  'meanSpeed', 'meanPace', 'meanCadence', 'meanStride', 'meanVertical', 'maxSpeed',
  'lapCount', 'lapTime', 'lapDistance', 'lapHR', 'lapGain', 'lapLoss',
  'lapSpeed', 'lapPace', 'lapCadence', 'lapStride', 'lapVertical',
  'prevTime', 'prevSpeed', 'prevPace', 'prevHR', 'prevGain', 'prevLoss',
];

test('fresh paired Mountain observations expose all field IDs and correctly scaled speed cadence stride slope and vertical', () => {
  const s = session(), state = {};
  walk(s, state);
  const values = mountainValues(s, state, at(6));
  assert.deepEqual(Object.keys(values), allFields);
  close(values.travelSpeed, metres * 3.6);
  close(values.travelPace, 1000 / metres);
  close(values.cadence, 120);
  close(values.stride, metres / 2);
  close(values.slope, 10 / metres);
  close(values.travelVertical, 360);
  close(values.meanSpeed, values.travelSpeed);
  close(values.meanPace, values.travelPace);
  close(values.meanCadence, 120);
  close(values.meanStride, values.stride);
  close(values.meanVertical, 360);
  close(values.maxSpeed, values.travelSpeed);
  assert.equal(values.lapTime, 6000);
  assert.equal(values.lapHR, 120);
  assert.ok(values.lapDistance > 6);
  assert.equal(values.lapCount, 0);
  assert.equal(values.prevTime, null);
  assert.ok(Object.values(values).every(value => value === null || Number.isFinite(value)));
  assert.equal(s.motion.speedMs, 6000);
  assert.equal(s.motion.cadenceMs, 6000);
  assert.equal(s.motion.verticalMs, 6000);
  assert.notEqual(s.motion, s.travelLap.motion);
  assert.ok(Object.values(s.motion).every(Number.isFinite));
  for (const key of ['steps', 'point', 'altitude', 'gpsWindow', 'owner']) assert.equal(Object.hasOwn(s.motion, key), false);
});

test('stationary observed zero differs from no signal and stationary pace or stride stays unavailable', () => {
  const s = session(), state = {};
  walk(s, state, 0, 6, () => ({ steps: 100, altitude: 0, point: point(0) }));
  const values = mountainValues(s, state, at(6));
  for (const key of ['travelSpeed', 'cadence', 'travelVertical', 'meanSpeed', 'meanCadence', 'meanVertical', 'maxSpeed']) assert.equal(values[key], 0, key);
  for (const key of ['travelPace', 'stride', 'slope', 'meanPace', 'meanStride']) assert.equal(values[key], null, key);
  const empty = mountainValues(session(), {}, at(0));
  for (const key of ['travelSpeed', 'cadence', 'stride', 'slope', 'travelVertical', 'meanSpeed']) assert.equal(empty[key], null);
});

test('motionValues returns independent nullable metrics, valid signed vertical and no Infinity from bad aggregates', () => {
  assert.deepEqual(motionValues(null), { speed: null, pace: null, cadence: null, stride: null, vertical: null, maxSpeed: null });
  const m = { distanceM: 10, speedMs: 5000, cadenceSteps: 12, cadenceMs: 6000, strideM: 10,
    strideSteps: 12, verticalM: -2, verticalMs: 5000, maxSpeed: 8 };
  assert.deepEqual(motionValues(m), { speed: 7.2, pace: 500, cadence: 120, stride: 10 / 12, vertical: -1440, maxSpeed: 8 });
  for (const bad of [-1, NaN, Infinity, '5']) {
    const values = motionValues({ distanceM: bad, speedMs: 10, cadenceSteps: bad, cadenceMs: 1,
      strideM: bad, strideSteps: 1, verticalM: NaN, verticalMs: 1, maxSpeed: bad });
    assert.ok(Object.values(values).every(value => value === null));
  }
  assert.equal(motionValues({ distanceM: 1e308, speedMs: Number.MIN_VALUE }).speed, null);
  assert.equal(motionValues({ distanceM: 0, speedMs: 1000 }).speed, 0);
});

test('vertical observations work without GPS or steps and descent remains signed', () => {
  const s = session(), state = {};
  walk(s, state, 0, 6, i => ({ point: null, fixAt: null, steps: null, altitude: 100 - i }));
  const values = mountainValues(s, state, at(6));
  assert.equal(values.travelSpeed, null);
  assert.equal(values.cadence, null);
  assert.equal(values.stride, null);
  assert.equal(values.slope, null);
  close(values.travelVertical, -3600);
  close(values.meanVertical, -3600);
  assert.equal(Object.hasOwn(s.motion, 'distanceM'), false);
});

test('current windows expire and stay bounded while cumulative paired averages and in-place objects survive', () => {
  const s = session(), state = {};
  walk(s, state, 0, 2);
  const motion = s.motion, lapMotion = s.travelLap.motion;
  walk(s, state, 3, 100);
  assert.equal(s.motion, motion);
  assert.equal(s.travelLap.motion, lapMotion);
  for (const key of ['gpsWindow', 'stepWindow', 'strideWindow', 'altWindow', 'slopeWindow']) {
    assert.ok(state[key].length <= 20);
    assert.ok(state[key].every(row => row.from >= at(90)));
  }
  const values = mountainValues(s, state, at(106));
  for (const key of ['travelSpeed', 'travelPace', 'cadence', 'stride', 'slope', 'travelVertical']) assert.equal(values[key], null);
  close(values.meanSpeed, metres * 3.6);
  const before = JSON.stringify(s.motion);
  assert.equal(sampleMountain(s, state, at(100), reading(100)), false);
  assert.equal(JSON.stringify(s.motion), before);
});

test('jumps invalid coordinates stale timestamps and counter spikes do not add false paired coverage', () => {
  for (const invalid of [{ lat: 91, lon: 7 }, { lat: 45, lon: Infinity }, { lat: 0, lon: 0 }, { lat: 46, lon: 7 }]) {
    const s = session(), state = {};
    walk(s, state, 0, 2);
    const speedMs = s.motion.speedMs;
    tick(s, state, 3, { point: invalid });
    assert.equal(s.motion.speedMs, speedMs);
    assert.equal(mountainValues(s, state, at(3)).travelSpeed, null);
  }
  const s = session(), state = {};
  walk(s, state, 0, 2);
  const before = { ...s.motion };
  tick(s, state, 10, { fixAt: at(3), altAt: at(3), steps: 100000 });
  assert.equal(s.motion.speedMs, before.speedMs);
  assert.equal(s.motion.verticalMs, before.verticalMs);
  assert.equal(s.motion.cadenceMs, before.cadenceMs);
  const values = mountainValues(s, state, at(10));
  assert.equal(values.travelSpeed, null);
  assert.equal(values.travelVertical, null);
  assert.equal(values.cadence, null);
});

test('invalid step or altitude channels invalidate old GPS pair values even while fixAt repeats', () => {
  for (const changes of [{ steps: null }, { steps: 1 }, { altitude: null, altAt: null }, { altitude: 500 }]) {
    const s = session(), state = {};
    walk(s, state, 0, 2);
    const before = { ...s.motion };
    tick(s, state, 3, { ...changes, point: point(2), fixAt: at(2) });
    tick(s, state, 4);
    if (Object.hasOwn(changes, 'steps')) {
      assert.equal(s.motion.strideM, before.strideM);
      assert.equal(mountainValues(s, state, at(4)).stride, null);
    } else assert.equal(mountainValues(s, state, at(4)).slope, null);
    assert.ok(s.motion.speedMs > before.speedMs, 'independent GPS still records');
  }
});

test('sensor gaps rebaseline delayed readings and never bridge a period of lost GPS or altitude', () => {
  const s = session(), state = {};
  walk(s, state, 0, 2);
  const before = { ...s.motion };
  tick(s, state, 3, { point: null, altitude: null, altAt: null });
  tick(s, state, 4, { point: point(2), fixAt: at(2), altitude: 100.2, altAt: at(2) });
  assert.equal(s.motion.speedMs, before.speedMs);
  assert.equal(s.motion.verticalMs, before.verticalMs);
  tick(s, state, 5);
  assert.equal(s.motion.speedMs, before.speedMs);
  tick(s, state, 6);
  assert.equal(s.motion.speedMs, before.speedMs + 1000);
  assert.equal(s.motion.verticalMs, before.verticalMs + 1000);
});

test('pause and new lap boundaries reject pre-resume and pre-lap timestamps without resetting cumulative totals', () => {
  const s = session(), state = {};
  walk(s, state, 0, 2);
  const motion = { ...s.motion };
  pauseSession(s, at(3));
  sampleMountain(s, state, at(3), reading(3));
  assert.equal(mountainValues(s, state, at(3)).travelSpeed, null);
  resumeSession(s, at(5));
  tick(s, state, 5, { fixAt: at(2), altAt: at(2) });
  assert.equal(s.motion.speedMs, motion.speedMs);
  assert.equal(s.motion.verticalMs, motion.verticalMs);
  tick(s, state, 6);
  tick(s, state, 7);
  assert.equal(s.motion.speedMs, motion.speedMs + 1000);
  const closed = markTravelLap(s, at(7));
  assert.equal(closed.manual, true);
  assert.deepEqual(closed.motion, s.motion);
  const closedMotion = { ...closed.motion };
  tick(s, state, 8, { fixAt: at(6), altAt: at(6) });
  assert.equal(s.travelLap.motion?.speedMs, undefined);
  tick(s, state, 9);
  tick(s, state, 10);
  assert.equal(s.travelLap.motion.speedMs, 1000);
  assert.deepEqual(closed.motion, closedMotion);
  close(mountainValues(s, state, at(10)).prevSpeed, motionValues(closed.motion).speed);
});

test('phase switch clock rollback and replacement session cannot replay previous observations', () => {
  const s = session(), state = {};
  walk(s, state, 0, 3);
  const before = s.motion.speedMs;
  sampleMountain(s, state, at(2), reading(2));
  assert.equal(mountainValues(s, state, at(2)).travelSpeed, null);
  sampleMountain(s, state, at(4), reading(4, { fixAt: at(2), altAt: at(2) }));
  sampleMountain(s, state, at(5), reading(5));
  assert.equal(s.motion.speedMs, before);
  sampleMountain(s, state, at(6), reading(6));
  assert.equal(s.motion.speedMs, before + 1000);
  setPhase(s, 'descent', at(7));
  sampleMountain(s, state, at(8), reading(8, { fixAt: at(6), altAt: at(6) }));
  assert.equal(s.travelLap.motion, undefined);
  const replacement = session(at(9));
  sampleMountain(replacement, state, at(9), reading(9));
  assert.equal(replacement.motion, undefined);
  sampleMountain(replacement, state, at(10), reading(10));
  assert.equal(replacement.motion.speedMs, 1000);
});

test('midnight and daily step resets do not create cadence or step-length deltas', () => {
  const s = session(new Date(2026, 11, 18, 23, 59, 58).getTime()), state = {};
  const stamp = offset => s.startedAt + offset * 1000;
  for (let i = 0; i < 4; i++) sampleMountain(s, state, stamp(i), {
    steps: 1000 + i, altitude: 100, altAt: stamp(i), point: point(i), fixAt: stamp(i),
  });
  assert.equal(s.motion.cadenceSteps, 2, 'one step before midnight and one after');
  assert.equal(s.motion.cadenceMs, 2000);
  const steps = s.motion.strideSteps;
  sampleMountain(s, state, stamp(4), { steps: 0, point: point(4), fixAt: stamp(4) });
  assert.equal(s.motion.strideSteps, steps);
  assert.equal(mountainValues(s, state, stamp(4)).cadence, null);
});

test('manual and distance laps preserve independent motion snapshots and running and last values use real lap summaries', () => {
  const s = session(), state = {};
  let automatic = null;
  for (let i = 0; i <= 100; i++) {
    const { previous } = tick(s, state, i);
    const result = markDistanceLap(s, at(i), 100, previous);
    if (result) { assert.equal(automatic, null); automatic = result; }
  }
  assert.ok(automatic);
  assert.equal(automatic.manual, false);
  assert.equal(automatic.trigger, 'distance');
  assert.ok(automatic.motion.speedMs > 0);
  assert.notEqual(automatic.motion, s.motion);
  assert.notEqual(automatic.motion, s.travelLap.motion);
  const snapshot = JSON.stringify(automatic.motion);
  const stats = travelLapStats(s, at(100));
  const values = mountainValues(s, state, at(100));
  assert.equal(values.lapCount, 1);
  assert.equal(values.lapTime, stats.duration);
  assert.equal(values.prevTime, automatic.duration);
  assert.equal(values.prevGain, automatic.gainM);
  close(values.lapSpeed, motionValues(stats.motion).speed);
  tick(s, state, 101);
  assert.equal(JSON.stringify(automatic.motion), snapshot);
  finishSession(s, at(102));
  const ended = mountainValues(s, state, at(102));
  assert.equal(ended.travelSpeed, null);
  assert.ok(ended.meanSpeed > 0);
  assert.equal(ended.prevTime, s.travelLaps.at(-1).duration);
});

test('Mountain-only active phases mutate aggregates, while inactive Mountain retains recorded summaries', () => {
  for (const changes of [{ mountain: false }, { mode: 'Indoor' }, { phase: 'rest' }, { phase: 'prep' },
    { phase: 'climb' }, { phase: 'paused' }, { finishedAt: at(1) }, { backgroundAt: at(1) }]) {
    const s = Object.assign(session(), changes), state = {};
    const before = JSON.stringify(s);
    assert.equal(sampleMountain(s, state, at(2), reading(2)), false);
    assert.equal(JSON.stringify(s), before);
    assert.equal(mountainAlert(s, state, at(2), { lowSpeed: 5 }), null);
  }
  const s = session(), state = {};
  walk(s, state);
  setPhase(s, 'rest', at(7));
  const values = mountainValues(s, state, at(7));
  assert.equal(values.travelSpeed, null);
  assert.ok(values.meanSpeed > 0);
  assert.equal(values.prevTime, 7000);
});

test('values read only lap length and the last entry, and alerts never compute lap fields or disabled windows', () => {
  const s = session(), state = {};
  walk(s, state);
  const list = [];
  list.length = 10000;
  list[9999] = { phase: 'approach', duration: 5000, motion: { distanceM: 10, speedMs: 5000 }, avgHeartRate: 120, gainM: 0, lossM: 1 };
  Object.defineProperty(list, 0, { get() { assert.fail('Per-tick lap traversal'); } });
  s.travelLaps = list;
  assert.equal(mountainValues(s, state, at(6)).lapCount, 10000);
  Object.defineProperty(s, 'travelLaps', { configurable: true, get() { assert.fail('Alert computed lap values'); } });
  Object.defineProperty(state, 'stepWindow', { configurable: true, get() { assert.fail('Disabled cadence window read'); } });
  assert.doesNotThrow(() => mountainAlert(s, state, at(6), { lowSpeed: 5 }));
});

test('fresh sustained notices prioritize speed and latch until in range with no cached repeats', () => {
  const s = session(), state = {}, messages = [];
  for (let i = 0; i <= 15; i++) {
    tick(s, state, i);
    const message = mountainAlert(s, state, at(i), { lowSpeed: 5, lowCadence: 150 });
    if (message) messages.push(message);
  }
  assert.deepEqual(messages, ['Low speed 4 km/h']);
  assert.equal(mountainAlert(s, state, at(15), { lowSpeed: 5, lowCadence: 150 }), null);
  assert.equal(mountainAlert(s, state, at(21), { lowSpeed: 5, lowCadence: 150 }), null);
  for (let i = 22; i <= 30; i++) {
    tick(s, state, i);
    assert.equal(mountainAlert(s, state, at(i), { lowSpeed: 5, lowCadence: 150 }), null, 'no rearm from a stale gap');
  }
});

test('alerts reset sustained time after missing or invalid windows, rearm on in-range and support cadence without GPS', () => {
  const s = session(), state = {};
  for (let i = 0; i <= 4; i++) { tick(s, state, i); assert.equal(mountainAlert(s, state, at(i), { highCadence: 100 }), null); }
  tick(s, state, 5, { steps: null });
  tick(s, state, 6);
  for (let i = 7; i <= 11; i++) { tick(s, state, i); assert.equal(mountainAlert(s, state, at(i), { highCadence: 100 }), null); }
  tick(s, state, 12, { point: null });
  assert.equal(mountainAlert(s, state, at(12), { highCadence: 100 }), 'High cadence 120 steps/min');
  for (let i = 13; i <= 25; i++) { tick(s, state, i, { steps: 124, point: null }); mountainAlert(s, state, at(i), { highCadence: 100 }); }
  const messages = [];
  for (let i = 26; i <= 45; i++) {
    tick(s, state, i, { steps: 124 + (i - 25) * 2, point: null });
    const message = mountainAlert(s, state, at(i), { highCadence: 100 });
    if (message) messages.push(message);
  }
  assert.equal(messages.length, 1);
  assert.match(messages[0], /High cadence/);
});

test('invalid or disabled settings have no notices and do not create alert tracking when all off', () => {
  const s = session(), state = {};
  walk(s, state);
  assert.equal(mountainAlert(s, state, at(6), {}), null);
  assert.equal(state.alerts, undefined);
  for (const alerts of [{ lowSpeed: 5, highSpeed: 5 }, { lowCadence: 200, highCadence: 100 },
    { lowSpeed: '5' }, { highSpeed: 61 }, { lowCadence: 0.5 }, { highCadence: 301 }]) {
    assert.equal(mountainAlert(s, state, at(6), alerts), null);
  }
});


test('high speed uses fresh measured km/h and a gap restarts its sustained interval', () => {
  const s = session(), state = {};
  for (let i = 0; i <= 4; i++) {
    tick(s, state, i);
    assert.equal(mountainAlert(s, state, at(i), { highSpeed: 3 }), null);
  }
  tick(s, state, 5, { point: null });
  tick(s, state, 6);
  for (let i = 7; i <= 11; i++) {
    tick(s, state, i);
    assert.equal(mountainAlert(s, state, at(i), { highSpeed: 3 }), null);
  }
  tick(s, state, 12);
  assert.equal(mountainAlert(s, state, at(12), { highSpeed: 3 }), 'High speed 4 km/h');
});


test('invalid clock values cannot poison later fresh sampling or create motion observations', () => {
  const s = session(), state = {};
  walk(s, state, 0, 2);
  const before = { ...s.motion };
  for (const now of [NaN, Infinity, undefined]) {
    assert.equal(sampleMountain(s, state, now, reading(3)), false);
    assert.deepEqual(s.motion, before);
  }
  tick(s, state, 4);
  assert.deepEqual(s.motion, before);
  tick(s, state, 5);
  assert.equal(s.motion.speedMs, before.speedMs + 1000);
  const snapshot = JSON.stringify(s.motion);
  s.pausedMs = -1;
  sampleMountain(s, state, at(6), reading(6));
  assert.equal(JSON.stringify(s.motion), snapshot);
});


test('distance lap shares exact sampled endpoints and the next interval contributes once without changing its frozen snapshot', () => {
  const s = session(), state = {};
  let split, second;
  for (let i = 0; i <= 100; i++) {
    const { previous } = tick(s, state, i);
    split = markDistanceLap(s, at(i), 100, previous);
    if (split) { second = i; break; }
  }
  assert.ok(split);
  const frozen = { ...split.motion };
  Object.freeze(split.motion);
  const overall = { ...s.motion };
  assert.equal(sampleMountain(s, state, at(second), reading(second)), false);
  assert.deepEqual(s.motion, overall);
  tick(s, state, second + 1);
  assert.equal(s.travelLap.motion.speedMs, 1000);
  assert.equal(s.travelLap.motion.cadenceMs, 1000);
  assert.equal(s.travelLap.motion.cadenceSteps, 2);
  assert.equal(s.travelLap.motion.verticalMs, 1000);
  assert.equal(s.travelLap.motion.strideSteps, 2);
  close(s.travelLap.motion.distanceM, metres);
  close(s.travelLap.motion.strideM, metres);
  close(s.travelLap.motion.verticalM, 0.1);
  for (const key of ['speedMs', 'cadenceMs', 'verticalMs']) assert.equal(s.motion[key], overall[key] + 1000);
  assert.deepEqual(split.motion, frozen);
  const after = { ...s.motion }, lapAfter = { ...s.travelLap.motion };
  sampleMountain(s, state, at(second + 1), reading(second + 1));
  assert.deepEqual(s.motion, after);
  assert.deepEqual(s.travelLap.motion, lapAfter);
  assert.equal(state.gpsWindow.length, 1);
  assert.equal(state.stepWindow.length, 1);
  assert.equal(state.altWindow.length, 1);
});

test('shared boundary retains only exact GPS altitude and step endpoints independently', () => {
  for (const channel of ['gps', 'altitude', 'steps']) {
    const s = session(), state = {};
    walk(s, state, 0, 2);
    const changes = channel === 'gps' ? { fixAt: at(2), point: point(2) }
      : channel === 'altitude' ? { altAt: at(2), altitude: 100.2 } : { steps: null };
    tick(s, state, 3, changes);
    const closed = markTravelLap(s, at(3));
    const snapshot = { ...closed.motion };
    const overall = { ...s.motion };
    tick(s, state, 4);
    if (channel === 'gps') {
      assert.equal(s.travelLap.motion.speedMs, undefined);
      assert.equal(s.motion.speedMs, overall.speedMs);
      assert.equal(s.travelLap.motion.verticalMs, 1000);
      assert.equal(s.travelLap.motion.cadenceMs, 1000);
    } else if (channel === 'altitude') {
      assert.equal(s.travelLap.motion.verticalMs, undefined);
      assert.equal(s.motion.verticalMs, overall.verticalMs);
      assert.equal(s.travelLap.motion.speedMs, 1000);
      assert.equal(state.slopeWindow.length, 0);
    } else {
      assert.equal(s.travelLap.motion.cadenceMs, undefined);
      assert.equal(s.travelLap.motion.strideSteps, undefined);
      assert.equal(s.travelLap.motion.speedMs, 1000);
    }
    assert.deepEqual(closed.motion, snapshot);
  }
});

test('mid-interval manual splits stale boundaries and intervening pause or phase changes never share endpoints', () => {
  for (const interruption of ['manual', 'stale', 'pause', 'phase', 'phaseStart', 'replacement']) {
    let s = session();
    const state = {};
    walk(s, state, 0, 3);
    const overall = { ...s.motion };
    let next = 4;
    if (interruption === 'manual') markTravelLap(s, at(3.5));
    else {
      markTravelLap(s, at(3));
      if (interruption === 'stale') next = 9;
      if (interruption === 'pause') { pauseSession(s, at(3.2)); resumeSession(s, at(3.5)); }
      if (interruption === 'phase') setPhase(s, 'descent', at(3));
      if (interruption === 'phaseStart') s.phaseStartedAt = at(3.5);
      if (interruption === 'replacement') s = JSON.parse(JSON.stringify(s));
    }
    tick(s, state, next);
    assert.deepEqual(s.motion, overall, interruption);
    assert.equal(s.travelLap.motion, undefined, interruption);
    tick(s, state, next + 1);
    assert.equal(s.travelLap.motion.speedMs, 1000, interruption);
  }
});


test('explicit 3D Mountain motion uses measured rising and falling legs while slope stays horizontal', () => {
  for (const phase of ['approach', 'descent']) {
    const s = session(), state = {};
    s.distance3D = true;
    if (phase === 'descent') setPhase(s, phase, start);
    const sign = phase === 'approach' ? 1 : -1;
    walk(s, state, 0, 6, i => ({ point: point(i * 4), altitude: 100 + sign * i * 2 }));
    const horizontal = rangeTo(point(0), point(4)).metres;
    const distance = Math.hypot(horizontal, 2);
    const values = mountainValues(s, state, at(6));
    close(values.travelSpeed, distance * 3.6);
    close(values.meanSpeed, distance * 3.6);
    close(values.maxSpeed, distance * 3.6);
    close(values.travelPace, 1000 / distance);
    close(values.meanPace, 1000 / distance);
    close(values.stride, distance / 2);
    close(values.meanStride, distance / 2);
    close(values.slope, sign * 2 / horizontal * 100);
    close(values.travelVertical, sign * 7200);
    close(values.cadence, 120);
    close(values.lapSpeed, values.meanSpeed);
    close(values.lapStride, values.meanStride);
    const stats = s.phaseStats[phase];
    close(stats.distanceM, s.motion.distanceM);
    close(stats.horizontalM, horizontal * 6);
    assert.equal(stats.distance3DCount, 6);
    assert.equal(stats.gpsCount, 6);
    close(values.lapDistance, stats.distanceM);
  }
});

test('3D opt-in leaves legacy and disabled Mountain observations horizontal and optional stats absent', () => {
  for (const enabled of [undefined, false, 'true']) {
    const s = session(), state = {};
    if (enabled !== undefined) s.distance3D = enabled;
    walk(s, state, 0, 6, i => ({ point: point(i * 4), altitude: 100 + i * 2 }));
    const horizontal = rangeTo(point(0), point(4)).metres;
    close(mountainValues(s, state, at(6)).travelSpeed, horizontal * 3.6);
    close(s.motion.distanceM, horizontal * 6);
    assert.equal(s.phaseStats.approach.horizontalM, undefined);
    assert.equal(s.phaseStats.approach.distance3DCount, undefined);
  }
});

test('3D motion retains horizontal fallback for missing stale misaligned repeated and implausible heights', () => {
  for (const [label, seconds, changes] of [
    ['missing', 1, { altitude: null, altAt: null }],
    ['out of range', 1, { altitude: 9001 }],
    ['repeated altitude timestamp', 1, { altitude: 102, altAt: at(0) }],
    ['rewound altitude timestamp', 1, { altitude: 102, altAt: at(-1) }],
    ['too fast', 1, { altitude: 106 }],
    ['too much rise', 10, { altitude: 151 }],
    ['stale', 7, { altitude: 102, altAt: at(1) }],
    ['misaligned', 4, { altitude: 102, altAt: at(1) }],
  ]) {
    const s = session(), state = {};
    s.distance3D = true;
    sampleMountain(s, state, at(0), reading(0));
    sampleMountain(s, state, at(seconds), reading(seconds, { point: point(4), ...changes }));
    const horizontal = rangeTo(point(0), point(4)).metres;
    close(s.motion.distanceM, horizontal);
    close(mountainValues(s, state, at(seconds)).travelSpeed, horizontal / seconds * 3.6);
    assert.equal(mountainValues(s, state, at(seconds)).slope, null, label);
    assert.equal(s.motion.speedMs, seconds * 1000, label);
  }
});

test('valid zero rise counts as measured 3D but stationary GPS never creates vertical travel distance', () => {
  const s = session(), state = {};
  s.distance3D = true;
  walk(s, state, 0, 3, i => ({ altitude: 0, point: point(i * 4) }));
  const horizontal = rangeTo(point(0), point(4)).metres;
  close(s.motion.distanceM, horizontal * 3);
  assert.equal(s.phaseStats.approach.distance3DCount, 3);
  const fixed = session(), fixedState = {};
  fixed.distance3D = true;
  walk(fixed, fixedState, 0, 6, i => ({ altitude: i, point: point(0) }));
  assert.equal(fixed.motion.distanceM, 0);
  assert.equal(mountainValues(fixed, fixedState, at(6)).travelSpeed, 0);
  assert.equal(mountainValues(fixed, fixedState, at(6)).travelPace, null);
  assert.equal(mountainValues(fixed, fixedState, at(6)).travelVertical, 3600);
  assert.equal(fixed.phaseStats.approach.horizontalM, undefined, 'no accepted distance leg');
});

test('3D motion never bridges GPS jumps invalid fixes gaps pauses or manual splits', () => {
  for (const interruption of ['jump', 'invalid', 'gap', 'pause', 'manual']) {
    const s = session(), state = {};
    s.distance3D = true;
    walk(s, state, 0, 2, i => ({ point: point(i * 4), altitude: 100 + i * 2 }));
    const snapshot = { ...s.motion };
    let next = 3;
    let changes = { point: point(12), altitude: 106 };
    if (interruption === 'jump') changes.point = point(1000);
    if (interruption === 'invalid') changes.point = { lat: 91, lon: 7 };
    if (interruption === 'gap') next = 13;
    if (interruption === 'pause') { pauseSession(s, at(2.2)); resumeSession(s, at(2.5)); }
    if (interruption === 'manual') markTravelLap(s, at(2.5));
    sampleMountain(s, state, at(next), reading(next, changes));
    close(s.motion.distanceM, snapshot.distanceM);
    assert.equal(s.motion.speedMs, snapshot.speedMs, interruption);
    if (['jump', 'invalid', 'gap'].includes(interruption)) {
      assert.equal(mountainValues(s, state, at(next)).travelSpeed, null, interruption);
    }
  }
});

test('3D automatic and manual laps snapshot real motion without double counting shared endpoints', () => {
  const s = session(), state = {};
  s.distance3D = true;
  let closed, splitAt;
  for (let i = 0; i <= 40; i++) {
    const { previous } = tick(s, state, i, { point: point(i * 4), altitude: 100 + i * 2 });
    closed = markDistanceLap(s, at(i), 100, previous);
    if (closed) { splitAt = i; break; }
  }
  assert.ok(closed);
  const frozen = JSON.stringify(closed);
  const distance = Math.hypot(rangeTo(point(0), point(4)).metres, 2);
  const prior = s.motion.distanceM;
  tick(s, state, splitAt + 1, { point: point((splitAt + 1) * 4), altitude: 100 + (splitAt + 1) * 2 });
  close(s.travelLap.motion.distanceM, distance);
  close(s.motion.distanceM, prior + distance);
  close(mountainValues(s, state, at(splitAt + 1)).prevSpeed, motionValues(closed.motion).speed);
  assert.equal(JSON.stringify(closed), frozen);
  const manual = markTravelLap(s, at(splitAt + 1));
  close(manual.motion.distanceM, distance);
  assert.equal(manual.manual, true);
  const saved = JSON.stringify(manual);
  tick(s, state, splitAt + 2, { point: point((splitAt + 2) * 4), altitude: 100 + (splitAt + 2) * 2 });
  assert.equal(JSON.stringify(manual), saved);
  close(s.travelLap.motion.distanceM, distance);
});

test('sustained speed alerts use enabled 3D leg lengths while cadence and legacy speed remain unchanged', () => {
  for (const enabled of [false, true]) {
    const s = session(), state = {}, messages = [];
    s.distance3D = enabled;
    for (let i = 0; i <= 6; i++) {
      tick(s, state, i, { point: point(i * 4), altitude: 100 + i * 2 });
      const notice = mountainAlert(s, state, at(i), { highSpeed: 17 });
      if (notice) messages.push(notice);
    }
    assert.deepEqual(messages, enabled ? ['High speed 17.6 km/h'] : []);
    close(mountainValues(s, state, at(6)).cadence, 120);
  }
});


test('3D pairing accepts aligned delayed heights and loses invalid height continuity across repeated GPS fixes', () => {
  const aligned = session(), alignedState = {};
  aligned.distance3D = true;
  sampleMountain(aligned, alignedState, at(0), reading(0));
  sampleMountain(aligned, alignedState, at(4), reading(4, { point: point(4), altitude: 104, altAt: at(2) }));
  const horizontal = rangeTo(point(0), point(4)).metres;
  close(aligned.motion.distanceM, Math.hypot(horizontal, 4));
  for (const invalid of [{ altitude: null, altAt: null }, { altitude: 500 }, { altitude: 102, altAt: at(0) }]) {
    const s = session(), state = {};
    s.distance3D = true;
    walk(s, state, 0, 2, i => ({ point: point(i * 4), altitude: 100 + i * 2 }));
    const before = s.motion.distanceM;
    sampleMountain(s, state, at(3), reading(3, { point: point(8), fixAt: at(2), ...invalid }));
    assert.equal(s.motion.distanceM, before);
    sampleMountain(s, state, at(4), reading(4, { point: point(16), altitude: 108 }));
    close(s.motion.distanceM - before, rangeTo(point(8), point(16)).metres);
  }
});


test('Mountain cues use semantic speed and cadence sides only when a real sustained alert wins', () => {
  for (const [alerts, id] of [[{ lowSpeed: 5 }, 'speed-low'], [{ highSpeed: 3 }, 'speed-high'],
    [{ lowCadence: 150 }, 'cadence-low'], [{ highCadence: 100 }, 'cadence-high']]) {
    const s = session(), state = {}, cues = [], notices = [];
    for (let i = 0; i <= 10; i++) {
      tick(s, state, i);
      const notice = mountainAlert(s, state, at(i), alerts, cue => cues.push(cue));
      if (notice) notices.push(notice);
    }
    assert.equal(notices.length, 1); assert.deepEqual(cues, [id]);
    assert.equal(mountainAlert(s, state, at(10), alerts, cue => cues.push(cue)), null);
    assert.equal(mountainAlert(s, state, at(20), alerts, cue => cues.push(cue)), null);
    assert.deepEqual(cues, [id]);
  }
});

test('simultaneous Mountain cues keep speed priority and identical measured state without queued cadence', () => {
  const plain = session(), spoken = session(), plainState = {}, spokenState = {}, cues = [];
  for (let i = 0; i <= 10; i++) {
    tick(plain, plainState, i); tick(spoken, spokenState, i);
    const alerts = { lowSpeed: 5, lowCadence: 150 };
    assert.equal(mountainAlert(spoken, spokenState, at(i), alerts, cue => cues.push(cue)),
      mountainAlert(plain, plainState, at(i), alerts));
  }
  assert.deepEqual(cues, ['speed-low']); assert.deepEqual(spokenState, plainState); assert.deepEqual(spoken, plain);
  pauseSession(spoken, at(11));
  assert.equal(mountainAlert(spoken, spokenState, at(12), { lowSpeed: 5 }, cue => cues.push(cue)), null);
  assert.deepEqual(cues, ['speed-low']);
});


test('Mountain callback failures cannot suppress text or replay an already fired event', () => {
  const s = session(), state = {}; let calls = 0;
  const unavailable = () => { calls++; throw Error('Audio unavailable'); };
  for (let i = 0; i <= 7; i++) {
    tick(s, state, i);
    assert.equal(mountainAlert(s, state, at(i), { highCadence: 100 }, unavailable), i === 6 ? 'High cadence 120 steps/min' : null);
  }
  assert.equal(calls, 1);
});
