import test from 'node:test';
import assert from 'node:assert/strict';
import { motionSample, consumeMotion } from '../common/motion.js';
import { autoSample } from '../common/watch.js';
import { createSession, recordTrace, pauseSession, resumeSession, restoreSession, serializeSession } from '../common/session.js';

test('motion converts g, retains short peaks and drops consumed, malformed and stale samples', () => {
  const window = {};
  motionSample(window, 'accel', 1000, { x: 0, y: 0, z: 980.665 * 3 });
  motionSample(window, 'accel', 1100, { x: 0, y: 0, z: 980.665 });
  motionSample(window, 'gyro', 1100, { x: 3, y: 4, z: 0 });
  assert.deepEqual(consumeMotion(window, 1200), { accel: 2, impact: true, gyro: 5 });
  assert.equal(consumeMotion(window, 1201), undefined);
  motionSample(window, 'accel', 2000, { x: NaN, y: 0, z: 0 });
  assert.equal(consumeMotion(window, 2001), undefined);
  motionSample(window, 'gyro', 3000, { x: 3, y: 4, z: 0 });
  assert.equal(consumeMotion(window, 5001), undefined);
});

test('autoSample forwards optional motion unchanged and altitude-only remains valid', () => {
  const s = createSession('Boulder', 0, { discipline: 'boulder' });
  s.auto = true;
  const motion = { accel: 0.5, gyro: 60, impact: false };
  let received;
  const detector = (...args) => { received = args; return {}; };
  autoSample(s, {}, 1000, 100, detector, motion);
  assert.equal(received[4], motion);
  autoSample(s, {}, 2000, 100, detector);
  assert.equal(received[4], undefined);
});

test('partial motion never reports impact and previous windows cannot leak into a fresh pair', () => {
  const window = {};
  motionSample(window, 'accel', 1000, { x: 0, y: 0, z: 980.665 * 3 });
  assert.equal(consumeMotion(window, 1100), undefined);
  motionSample(window, 'accel', 1050, { x: 0, y: 0, z: 980.665 * 3 });
  motionSample(window, 'accel', 1200, { x: 0, y: 0, z: 980.665 });
  motionSample(window, 'gyro', 1200, { x: 0, y: 0, z: 1 });
  assert.deepEqual(consumeMotion(window, 1300), { accel: 0, gyro: 1, impact: false });
  motionSample(window, 'accel', 2000, { x: 0, y: 0, z: 980.665 * 3 });
  motionSample(window, 'accel', 5000, { x: 0, y: 0, z: 980.665 });
  motionSample(window, 'gyro', 5000, { x: 0, y: 0, z: 1 });
  assert.deepEqual(consumeMotion(window, 5100), { accel: 0, gyro: 1, impact: false });
});

test('trace keeps a uniform cadence plus the first measured low and separates missing channels', () => {
  let s = createSession('Outdoor', 1000);
  assert.equal(recordTrace(s, 1000, { heartRate: 120, point: { lat: 37.12345678, lon: -122.12345678 } }), true);
  assert.deepEqual(s.trace[0], [0, 120, null, 37.123457, -122.123457]);
  assert.equal(recordTrace(s, 2000, { altitude: 10 }), false);
  assert.equal(recordTrace(s, 1500, { altitude: 10 }), false);
  for (let seconds = 5; seconds <= 20000; seconds += 5) recordTrace(s, 1000 + seconds * 1000, { altitude: seconds });
  assert.ok(s.trace.length <= 240);
  assert.deepEqual(s.trace[0], [0, 120, null, 37.123457, -122.123457]);
  assert.ok(s.traceInterval > 5);
  assert.deepEqual(s.trace[1], [5, null, 5, null, null]);
  for (let i = 2; i < s.trace.length; i++) assert.equal(s.trace[i][0], (i - 1) * s.traceInterval);
  assert.equal(s.trace.at(-1)[1], null);
  s = restoreSession(serializeSession(s));
  const now = 1000 + 21000 * 1000;
  pauseSession(s, now);
  assert.equal(recordTrace(s, now + 5000, { heartRate: 150 }), false);
  resumeSession(s, now + 10000);
  assert.deepEqual(s.pauses, [[now, now + 10000]]);
  assert.equal(recordTrace(s, now + 10000, { heartRate: 130 }), true);
});
