import test from 'node:test';
import assert from 'node:assert/strict';
import { belayMoved, highStop, stableStop, stoppedHigh } from '../common/belay.js';
import * as apple from '../Apple/core.js';

const sample = (record, at, altitude) => apple.sample(record, at, '5.8', JSON.stringify({ altitude, motion: [] }));

test('shared high-stop replay respects drift, elevation and stable timing boundaries', () => {
  assert.equal(belayMoved(100, 102, 5000), false);
  assert.equal(belayMoved(100, 127.1, 5000), true);
  assert.equal(highStop(100, 107, 106), true);
  assert.equal(highStop(100, 105.9, 105.9), false);
  assert.equal(stableStop(106, 107.5), true);
  assert.equal(stableStop(106, 107.6), false);
  assert.equal(stoppedHigh(2000, 4999, 7000), false);
  assert.equal(stoppedHigh(2000, 5000, 7000), true);
  assert.equal(stoppedHigh(2000, 5000, 10001), false);
});

test('Apple offers an expiring belay estimate without advancing until explicit Next Pitch', () => {
  let record = apple.start('Outdoor', 0, 'false', 'false');
  record = sample(record, 1000, 100);
  record = apple.startAttempt(record, 1100, '5.8');
  record = sample(record, 2000, 106);
  record = sample(record, 5000, 106);
  record = sample(record, 6000, 106);
  record = apple.finishAttempt(record, 6100, 'Flash');
  let state = JSON.parse(record);
  assert.equal(state.phase, 'rest');
  assert.equal(state.appleBelay.ready, true);
  assert.equal(state.attempts.length, 1);
  record = apple.nextPitch(record, 6200, '5.8');
  state = JSON.parse(record);
  assert.equal(state.phase, 'climb');
  assert.equal(state.appleBelay?.ready, undefined);
});

test('Apple clears the estimate baseline on an altitude gap, pause and route change', () => {
  let record = sample(apple.start('Outdoor', 0, 'false', 'false'), 1000, 100);
  record = apple.startAttempt(record, 1100, '5.8');
  record = sample(record, 7001, 106);
  assert.equal(JSON.parse(record).appleBelay, undefined);

  record = sample(apple.start('Outdoor', 0, 'false', 'false'), 1000, 100);
  record = apple.startAttempt(record, 1100, '5.8');
  record = apple.pause(record, 1200);
  assert.equal(JSON.parse(record).appleBelay, undefined);

  let routeRecord = sample(apple.start('Outdoor', 0, 'false', 'false'), 1000, 100);
  routeRecord = apple.startAttempt(routeRecord, 1100, '5.8');
  routeRecord = sample(routeRecord, 2000, 106);
  routeRecord = sample(routeRecord, 5000, 106);
  routeRecord = apple.finishAttempt(routeRecord, 5100, 'Flash');
  assert.equal(JSON.parse(routeRecord).appleBelay.ready, true);
  const selectRoute = apple.selectRoute(routeRecord, JSON.stringify({ name: 'Route', point: { lat: 40, lon: -120 }, pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.8' }] }));
  assert.equal(JSON.parse(selectRoute).appleBelay, undefined);
  const moved = sample(routeRecord, 6000, 102);
  assert.equal(JSON.parse(moved).appleBelay, undefined);
});
