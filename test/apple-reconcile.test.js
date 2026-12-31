import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, startAttempt, finishAttempt, pauseSession, resumeSession, finishSession, getTotals } from '../common/session.js';
import { markRecording, reconcileRecordings } from '../Apple/reconcile.js';

function recording(device, start, end, climbs = [], mode = 'Boulder') {
  const r = createSession(mode, start);
  for (const [at, grade, style] of climbs) {
    startAttempt(r, at, { grade });
    finishAttempt(r, at + 1000, { style });
  }
  if (end) finishSession(r, end);
  return JSON.parse(markRecording(JSON.stringify(r), device, end || r.phaseStartedAt));
}
function merge(watch, phone, now = 500000) {
  const raw = reconcileRecordings(JSON.stringify(watch), JSON.stringify(phone), String(now));
  return raw ? JSON.parse(raw) : null;
}

test('overlapping independent recordings converge with both sets of climbs and one copy of the sensor data', () => {
  const watch = recording('watch', 2000, 300000, [[5000, 'V2', 'Attempt'], [9000, 'V4', 'Flash']]);
  const phone = recording('phone', 1000, 350000, [[7000, 'V3', 'Flash']]);
  Object.assign(watch, { hrSum: 140, hrCount: 1, hrMax: 140 });
  Object.assign(phone, { hrSum: 120, hrCount: 1, hrMax: 120 });
  const result = merge(watch, phone);
  assert.deepEqual(result.appleIDs, [1000, 2000]);
  assert.equal(result.finishedAt, 350000);
  assert.deepEqual(result.attempts.map(a => [a.grade, a.routeIndex]), [['V2', 1], ['V3', 2], ['V4', 3]]);
  assert.equal(getTotals(result, 400000).heartRateAvg, 140);
  assert.equal(getTotals(result, 400000).sends, 2);
  assert.deepEqual(merge(watch, result), result);
  assert.deepEqual(merge(result, phone), result);
});

test('independent matches require the same activity, positive substantial overlap and a unique pair', () => {
  const watch = recording('watch', 1000, 301000);
  for (const other of [
    recording('phone', 301000, 400000), recording('phone', 290000, 600000),
    recording('phone', 100, 300000, [], 'Outdoor'), recording('watch', 2000, 200000),
    { ...recording('phone', 100, 300000), imported: true }
  ]) assert.equal(merge(watch, other), null);
  const paired = merge(watch, recording('phone', 500, 290000));
  assert.equal(merge(paired, recording('phone', 2000, 250000)), null);
});

test('live copies share earlier attempts, later actions and pauses without double counting', () => {
  const watch = recording('watch', 100, null, [[5000, 'V4', 'Flash']]);
  pauseSession(watch, 7000);
  resumeSession(watch, 9000);
  const phone = structuredClone(watch);
  pauseSession(phone, 14000);
  phone.appleActionAt = 14000;
  const merged = merge(watch, phone);
  assert.equal(merged.phase, 'paused');
  assert.equal(merged.attempts.length, 1);
  assert.equal(merged.pausedMs, 2000);
  assert.deepEqual(merge(watch, merged), merged);
  resumeSession(phone, 15000);
  finishSession(phone, 18000);
  phone.appleActionAt = 18000;
  assert.equal(merge(watch, phone).phase, 'finished');
  watch.appleActionAt = 19000;
  assert.equal(merge(watch, phone), null);
});

test('conflicting pitches are preserved for review, never silently combined', () => {
  const a = recording('watch', 100, 50000, [[1000, 'V2', 'Flash']]);
  const b = recording('phone', 200, 50000, [[1400, 'V4', 'Attempt']]);
  assert.equal(merge(a, b), null);
});

test('a close automatic detection enriches a manual climb without duplicating its send', () => {
  const a = recording('watch', 100, 50000, [[1000, 'V2', 'Attempt']]);
  Object.assign(a.attempts[0], { auto: true, ascentM: 3.8 });
  const b = recording('phone', 200, 50000, [[1100, 'V2', 'Flash']]);
  const merged = merge(a, b);
  assert.equal(merged.attempts.length, 1);
  assert.equal(merged.attempts[0].style, 'Flash');
  assert.equal(merged.attempts[0].ascentM, 3.8);
  assert.deepEqual(merge(a, merged), merged);
  b.attempts[0].grade = 'V5';
  assert.equal(merge(a, b), null);
});

test('one active session follows the latest action and retains a linked pitch group', () => {
  const a = recording('watch', 1000, null, [[2000, 'V2', 'Attempt'], [4000, 'V2', 'Flash']]);
  a.attempts[1].routeIndex = 1;
  const b = recording('phone', 200, null, [[500, 'V3', 'Flash']]);
  const joined = merge(a, b);
  assert.equal(joined.startedAt, 200);
  assert.deepEqual(joined.attempts.map(x => x.routeIndex), [1, 2, 2]);
});
