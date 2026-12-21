import test from 'node:test';
import assert from 'node:assert/strict';
import { belayMoved, highStop, stableStop, stoppedHigh, trackBelay, possibleBelayAt } from '../common/belay.js';
import { createSession, startAttempt, pauseSession, endPitch, serializeSession, restoreSession, recordSample, recordTrace } from '../common/session.js';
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

test('live belay requires three contiguous minutes and cancels stale or invalid observations', () => {
  const s = createSession('Outdoor', 0); startAttempt(s, 1000);
  s.current.startAltitude = 100; s.current.highestAltitude = 108;
  trackBelay(s, 2000, 108);
  for (let at = 7000; at <= 177000; at += 5000) trackBelay(s, at, 108);
  assert.equal(possibleBelayAt(s, 181999), null);
  trackBelay(s, 182000, 108);
  assert.equal(possibleBelayAt(s, 182001), 2000);
  trackBelay(s, 187002, 108);
  assert.equal(possibleBelayAt(s, 187002), null);
  trackBelay(s, 188000, NaN);
  assert.equal(possibleBelayAt(s, 188000), null);
});

test('slow ascent never becomes a stop and belay heart rate is excluded from the pitch', () => {
  const rising = createSession('Outdoor', 0); startAttempt(rising, 1000);
  rising.current.startAltitude = 100; rising.current.highestAltitude = 108;
  for (let at = 2000; at <= 182000; at += 5000) {
    const height = 108 + (at - 2000) / 5000 * 0.1;
    rising.current.highestAltitude = height;
    trackBelay(rising, at, height);
  }
  assert.equal(possibleBelayAt(rising, 182000), null);

  const s = createSession('Outdoor', 0); startAttempt(s, 1000);
  s.current.startAltitude = 100; s.current.highestAltitude = 108;
  s.traceInterval = 1;
  recordSample(s, { heartRate: 120, altitude: 108 }); trackBelay(s, 2000, 108);
  recordTrace(s, 2000, { heartRate: 120, altitude: 108 });
  for (let at = 7000; at <= 182000; at += 5000) {
    recordSample(s, { heartRate: 150, altitude: 108 }); trackBelay(s, at, 108);
    recordTrace(s, at, { heartRate: 150, altitude: 108 });
  }
  pauseSession(s, 184000);
  const attempt = endPitch(s, 185000);
  assert.equal(attempt.hrCount, 1);
  assert.equal(attempt.avgHeartRate, 120);
  assert.equal(s.phaseStats.climb.hrCount, 1);
  assert.ok(s.phaseStats.rest.hrCount > 0);
  const backdatedRows = s.trace.map((row, index) => ({ at: s.startedAt + row[0] * 1000, phase: s.tracePhases[index] }))
    .filter(row => row.at >= attempt.finishedAt && row.at <= 184000);
  assert.ok(backdatedRows.length > 0);
  assert.ok(backdatedRows.every(row => row.phase === 'rest'));
});

test('a recorded fall clears a confirmed belay and later observations can re-arm it', () => {
  const s = createSession('Outdoor', 0); startAttempt(s, 1000);
  s.current.startAltitude = 100; s.current.highestAltitude = 108;
  trackBelay(s, 2000, 108);
  for (let at = 7000; at <= 182000; at += 5000) trackBelay(s, at, 108);
  assert.equal(possibleBelayAt(s, 182000), 2000);
  recordSample(s, { fallM: 2 });
  assert.equal(s.belayStop, undefined);
  trackBelay(s, 183000, 108);
  assert.equal(possibleBelayAt(s, 183000), null);
  for (let at = 188000; at <= 363000; at += 5000) trackBelay(s, at, 108);
  assert.equal(possibleBelayAt(s, 363000), 183000);
});

test('paused belay end backdates the pitch and preserves the pause interval', () => {
  const s = createSession('Outdoor', 0); startAttempt(s, 1000);
  s.current.startAltitude = 100; s.current.highestAltitude = 108;
  trackBelay(s, 2000, 108);
  for (let at = 7000; at <= 182000; at += 5000) trackBelay(s, at, 108);
  trackBelay(s, 182001, 108);
  pauseSession(s, 184000);
  assert.equal(possibleBelayAt(s, 184000), 2000);
  const restored = restoreSession(serializeSession(s));
  const attempt = endPitch(restored, 250000);
  assert.equal(attempt.finishedAt, 2000);
  assert.equal(attempt.duration, 1000);
  assert.equal(restored.phase, 'rest');
  assert.equal(restored.pausedAt, null);
  assert.equal(restored.nextPitch, true);
  assert.deepEqual(restored.pauses, [[184000, 250000]]);
});

test('confirmed belay excludes small post-stop altitude drift from pitch ascent and loss', () => {
  const s = createSession('Outdoor', 0); startAttempt(s, 1000);
  s.current.startAltitude = 100; s.current.highestAltitude = 108;
  recordSample(s, { altitude: 108 }); trackBelay(s, 2000, 108);
  recordSample(s, { altitude: 109 }); trackBelay(s, 7000, 109);
  recordSample(s, { altitude: 108 }); trackBelay(s, 12000, 108);
  for (let at = 17000; at <= 182000; at += 5000) trackBelay(s, at, 108);
  pauseSession(s, 184000);
  const attempt = endPitch(s, 185000);
  assert.equal(attempt.ascentM, 8);
  assert.equal(attempt.lossM, 0);
  assert.equal(s.phaseStats.rest.gainM, 1);
  assert.equal(s.phaseStats.rest.lossM, 1);
});

test('paused belay end falls back to the manual pause time and rejects wrong contexts', () => {
  const s = createSession('Outdoor', 0); startAttempt(s, 1000); pauseSession(s, 5000);
  const attempt = endPitch(s, 7000);
  assert.equal(attempt.finishedAt, 5000);
  assert.equal(attempt.duration, 4000);
  assert.throws(() => endPitch(s, 8000));
  const indoor = createSession('Indoor', 0); startAttempt(indoor, 1000); pauseSession(indoor, 2000);
  assert.throws(() => endPitch(indoor, 3000));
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
