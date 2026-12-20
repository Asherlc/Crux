import test from 'node:test';
import assert from 'node:assert/strict';
import { detect } from '../common/detection.js';

function trace(kind, samples) {
  const state = {};
  return samples.map(([time, altitude]) => detect(state, time * 1000, altitude, kind));
}

test('noise and an isolated spike do not start an attempt', () => {
  const events = trace('rope', [[0, 10], [1, 10.1], [2, 9.9], [3, 13.5], [4, 10.1], [5, 10]]);
  assert.equal(events.some(event => event.start), false);
});

test('rope attempts start once, finish, and can repeat', () => {
  const events = trace('rope', [[0, 0], [1, 0.1], [2, 1], [3, 3.2], [4, 3.5], [5, 4], [6, 3], [7, 0.2], [8, 0.1], [9, 0], [10, 1], [11, 3.2], [12, 3.4]]);
  assert.equal(events.filter(event => event.start).length, 2);
  assert.equal(events.filter(event => event.finish).length, 1);
  assert.equal(events[4].startedAt, 2000);
});

test('boulder attempts start and finish repeatedly at the lower threshold', () => {
  const events = trace('boulder', [[0, 2], [1, 2.1], [2, 2.8], [3, 3.7], [4, 4], [5, 2.2], [6, 2.1], [7, 2], [8, 2.8], [9, 3.7], [10, 4]]);
  assert.equal(events.filter(event => event.start).length, 2);
  assert.equal(events.filter(event => event.finish).length, 1);
});

test('lead reports a rapid drop only after regaining height', () => {
  const events = trace('lead', [[0, 0], [1, 1], [2, 3.2], [3, 3.5], [4, 6], [5, 3], [6, 4.6]]);
  assert.equal(events.filter(event => event.start).length, 1);
  assert.deepEqual(events[6], { fallM: 3 });
});

test('lead tracks a short peak for a two-step fall and ignores later lowering', () => {
  const samples = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 8, 6, 7, 8, 9, 10, 7, 5, 2, 1, 0, 0];
  const events = trace('lead', samples.map((altitude, time) => [time, altitude]));
  const falls = events.filter(event => event.fallM);
  assert.equal(falls.length, 1);
  assert.equal(falls[0].fallM, 4);
  assert.equal(events.filter(event => event.finish).length, 1);
});

test('normal lowering and non-lead modes never report falls', () => {
  const lead = trace('lead', [[0, 0], [1, 1], [2, 3.2], [3, 3.5], [4, 4.5], [5, 3.5], [6, 2.5], [7, 1.5]]);
  const rope = trace('rope', [[0, 0], [1, 1], [2, 3.2], [3, 3.5], [4, 6], [5, 3]]);
  const boulder = trace('boulder', [[0, 0], [1, 0.5], [2, 1.8], [3, 2], [4, 4], [5, 1]]);
  for (const events of [lead, rope, boulder]) assert.equal(events.some(event => event.fallM), false);
});

test('slow baseline drift is followed without starting a climb', () => {
  const events = trace('rope', [[0, 10], [1, 10.2], [2, 10.4], [3, 10.6], [4, 10.8], [5, 11], [6, 11.2], [7, 11.4]]);
  assert.equal(events.some(event => event.start), false);
});

test('missing samples and large gaps reset the baseline', () => {
  const state = {};
  assert.deepEqual(detect(state, 0, 5, 'rope'), {});
  assert.deepEqual(detect(state, 1000, NaN, 'rope'), {});
  assert.deepEqual(detect(state, 10000, 20, 'rope'), {});
  assert.equal(state.base, 20);
  assert.deepEqual(detect(state, 11000, 23.5, 'rope'), {});
});

test('two moving samples support an early boulder start below the altitude-only threshold', () => {
  const state = {};
  const move = { accel: 0.2, gyro: 20 };
  detect(state, 0, 0, 'boulder', move);
  detect(state, 1000, 0.4, 'boulder', move);
  const event = detect(state, 2000, 0.9, 'boulder', move);
  assert.equal(event.start, true);
  assert.equal(state.activity, 'climbing');
});

test('two moving samples support an early roped start below the altitude-only threshold', () => {
  const state = {};
  const move = { accel: 0.2, gyro: 20 };
  detect(state, 0, 0, 'rope', move);
  detect(state, 1000, 0.8, 'rope', move);
  const event = detect(state, 2000, 1.9, 'rope', move);
  assert.equal(event.start, true);
  assert.equal(state.activity, 'climbing');
});

test('stationary sensor readings reject pressure-only movement', () => {
  const state = {};
  const still = { accel: 0.01, gyro: 1 };
  detect(state, 0, 0, 'rope', still);
  detect(state, 1000, 1.4, 'rope', still);
  detect(state, 2000, 3.1, 'rope', still);
  detect(state, 3000, 3.4, 'rope', still);
  assert.notEqual(state.phase, 'active');
  assert.notEqual(state.activity, 'climbing');
});

test('impact on a lead drop confirms immediately once and marks fall activity', () => {
  const state = {};
  const events = [];
  const samples = [[0, 0], [1, 1], [2, 3.2], [3, 3.5], [4, 6], [5, 3]];
  for (const [time, altitude] of samples) {
    events.push(detect(state, time * 1000, altitude, 'lead', { accel: 0.1, gyro: 15, impact: time === 5 }));
  }
  assert.deepEqual(events[5], { fallM: 3 });
  assert.equal(state.activity, 'fall');
  assert.equal(events.filter(event => event.fallM).length, 1);
});

test('lead fall candidate confirms on regain without impact', () => {
  const state = {};
  const events = [];
  for (const [time, altitude] of [[0, 0], [1, 1], [2, 3.2], [3, 3.5], [4, 6], [5, 3], [6, 4.6]]) {
    events.push(detect(state, time * 1000, altitude, 'lead'));
  }
  assert.deepEqual(events[6], { fallM: 3 });
  assert.equal(state.activity, 'fall');
});

test('long gaps clear motion evidence and candidates', () => {
  const state = {};
  const move = { accel: 0.2, gyro: 20 };
  detect(state, 0, 0, 'boulder', move);
  detect(state, 1000, 0.5, 'boulder', move);
  detect(state, 7000, 0.9, 'boulder', move);
  assert.equal(state.phase, 'idle');
  assert.equal(state.riseCount, 0);
  assert.equal(state.previousMoving, false);
  assert.equal(state.activity, 'rest');
});

test('active attempt activity distinguishes lowering and rest', () => {
  const state = {};
  detect(state, 0, 0, 'rope');
  detect(state, 1000, 1, 'rope');
  detect(state, 2000, 3.2, 'rope');
  detect(state, 3000, 3.5, 'rope');
  detect(state, 4000, 3.5, 'rope');
  assert.equal(state.activity, 'rest');
  detect(state, 5000, 3, 'rope');
  assert.equal(state.activity, 'lowering');
});

test('next-sample impact confirms rapid lowering and idle hand motion stays at rest', () => {
  const state = {};
  for (const [time, altitude] of [[0, 0], [1, 1], [2, 3.2], [3, 3.5], [4, 6]]) detect(state, time * 1000, altitude, 'lead');
  assert.deepEqual(detect(state, 5000, 3, 'lead'), {});
  assert.equal(state.activity, 'lowering');
  assert.deepEqual(detect(state, 6000, 3.1, 'lead', { accel: 2.2, gyro: 25, impact: true }), { fallM: 3 });
  assert.equal(state.activity, 'fall');
  const idle = {};
  const hands = { accel: 0.3, gyro: 30 };
  detect(idle, 0, 5, 'boulder', hands);
  detect(idle, 1000, 5.1, 'boulder', hands);
  assert.equal(idle.activity, 'rest');
});

test('motion-confirmed early starts finish at baseline without a second height threshold', () => {
  for (const [kind, height] of [['boulder', 0.9], ['rope', 1.9]]) {
    const state = {};
    const motion = { accel: 0.2, gyro: 20 };
    detect(state, 0, 0, kind, motion);
    detect(state, 1000, height * 0.45, kind, motion);
    assert.equal(detect(state, 2000, height, kind, motion).start, true);
    assert.deepEqual(detect(state, 3000, 0.2, kind), {});
    assert.deepEqual(detect(state, 4000, 0.1, kind), { finish: true });
  }
});

test('duplicate and older timestamps leave active detector state intact', () => {
  const state = {};
  const motion = { accel: 0.2, gyro: 20 };
  detect(state, 0, 0, 'boulder', motion);
  detect(state, 1000, 0.4, 'boulder', motion);
  detect(state, 2000, 0.9, 'boulder', motion);
  const snapshot = { ...state };
  assert.deepEqual(detect(state, 2000, 20, 'boulder'), {});
  assert.deepEqual(state, snapshot);
  assert.deepEqual(detect(state, 1500, 20, 'boulder'), {});
  assert.deepEqual(state, snapshot);
});

test('noisy motion without a sustained altitude rise does not start an attempt', () => {
  const state = {};
  const motion = { accel: 0.3, gyro: 25 };
  const events = [[0, 10], [1, 10.2], [2, 10.1], [3, 10.3], [4, 10.15], [5, 10.25]]
    .map(([seconds, altitude]) => detect(state, seconds * 1000, altitude, 'boulder', motion));
  assert.equal(events.some(event => event.start || event.finish || event.fallM), false);
});

test('low traverses require opt-in, sustained movement, rise and two low readings', () => {
  const heights = [0, .3, .5, .5, .4, .1, 0];
  const run = (enabled, kind, motion, sequence = heights) => {
    const state = {};
    return sequence.map((h, i) => detect(state, i * 1000, h, kind, motion, null, enabled)).filter(e => e.start || e.finish);
  };
  const moving = { accel: .13, gyro: 14 };
  const events = run(true, 'boulder', moving);
  assert.equal(events.length, 2); assert.equal(events[0].start, true); assert.equal(events[1].finish, true);
  assert.deepEqual(run(false, 'boulder', moving), []);
  assert.deepEqual(run(true, 'rope', moving), []);
  assert.deepEqual(run(true, 'boulder', null), []);
  assert.deepEqual(run(true, 'boulder', moving, [0, .3, .5, 0, 0]), []);
  assert.deepEqual(run(true, 'boulder', moving, [0, .1, .25, .3, .1, 0]), []);
});

test('impact supports a two metre lead drop but a single lowering bounce is not a recovery', () => {
  const run = (altitudes, impact) => {
    const state = {};
    return altitudes.map((h, i) => detect(state, i * 1000, h, 'lead',
      { accel: .13, gyro: 14, impact: impact && i === 5 })).filter(e => e.fallM).map(e => e.fallM);
  };
  assert.deepEqual(run([0,1,3,5,8,6,6,4,2,0,0], true), [2]);
  assert.deepEqual(run([0,1,3,5,8,5,6.6,4,2,0,0], false), []);
  assert.deepEqual(run([0,1,3,5,8,5,6.6,6.8], false), [3]);
});
