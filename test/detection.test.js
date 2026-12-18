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
