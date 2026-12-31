import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, startAttempt, finishAttempt, pauseSession, resumeSession, finishSession, getTotals } from '../common/session.js';
import { markRecording, reconcileRecordings } from '../Apple/reconcile.js';
import { review } from '../Apple/core.js';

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

test('discarding a detection survives replay while a new offline climb is retained', () => {
  const watch = recording('watch', 1000, null, [[2000, 'V2', 'Attempt']]);
  Object.assign(watch.attempts[0], { auto: true, unreviewed: true });
  const phone = JSON.parse(markRecording(review(JSON.stringify(watch), '0', 'discard'), 'phone', 6000));
  startAttempt(watch, 7000, { grade: 'V4' });
  finishAttempt(watch, 8000, { style: 'Flash' });
  const merged = merge(watch, phone);
  assert.deepEqual(merged.attempts.map(a => a.startedAt), [7000]);
  assert.deepEqual(merge(watch, merged).attempts.map(a => a.startedAt), [7000]);
});

test('a control-only finish retains the longer sensor stream and its phase and source rows', () => {
  const watch = recording('watch', 1000, null);
  const phone = recording('phone', 1000, 40000);
  Object.assign(watch, { trace: [[1, 121], [6, 130]], tracePhases: ['rest', 'rest'],
    traceHrSources: ['watch', 'watch'], sensorLog: [[1, 1], [6, 2]], hrCount: 2 });
  phone.trace = [[1, 121]];
  const result = merge(watch, phone);
  assert.equal(result.phase, 'finished');
  for (const key of ['trace', 'tracePhases', 'traceHrSources', 'sensorLog']) {
    assert.deepEqual(result[key], watch[key]);
  }
});

test('the selected guide follows a route renumbered after an earlier peer climb', () => {
  const phone = recording('phone', 2000, 50000, [[5000, '5.8', 'Flash']], 'Outdoor');
  phone.selectedRoute = { routeIndex: 1 };
  const watch = recording('watch', 1000, 40000, [[1250, '5.9', 'Flash']], 'Outdoor');
  const merged = merge(watch, phone);
  assert.equal(merged.selectedRoute.routeIndex, 2);
  assert.equal(merged.attempts[1].routeIndex, 2);
});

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

test('markRecording initializes Apple Health owner and workout ID only when enabled', () => {
  const enabled = JSON.parse(markRecording(JSON.stringify(createSession('Boulder', 100)), 'watch', 100));
  assert.equal(enabled.appleHealthOwner, undefined);
  assert.equal(enabled.appleWorkoutID, undefined);

  const health = createSession('Boulder', 100);
  health.appleHealth = true;
  const marked = JSON.parse(markRecording(JSON.stringify(health), 'watch', 200));
  assert.equal(marked.appleHealthOwner, 'watch');
  assert.equal(marked.appleWorkoutID, 100);

  const existing = createSession('Boulder', 100);
  existing.appleHealth = true;
  existing.appleHealthOwner = 'phone';
  existing.appleWorkoutID = 77;
  const kept = JSON.parse(markRecording(JSON.stringify(existing), 'watch', 200));
  assert.equal(kept.appleHealthOwner, 'phone');
  assert.equal(kept.appleWorkoutID, 77);

  // Watch edit on a legacy phone copy must not claim ownership.
  const legacyPhone = createSession('Boulder', 100);
  legacyPhone.appleHealth = true;
  legacyPhone.appleSource = 'phone';
  const legacyMarked = JSON.parse(markRecording(JSON.stringify(legacyPhone), 'watch', 200));
  assert.equal(legacyMarked.appleHealthOwner, 'phone');
  assert.equal(legacyMarked.appleWorkoutID, 100);
});

test('reconcile prefers enabled watch owner and retains its original workout ID', () => {
  const watch = recording('watch', 2000, 300000, [[5000, 'V2', 'Attempt']]);
  watch.appleHealth = true;
  watch.appleHealthOwner = 'watch';
  watch.appleWorkoutID = 2000;
  const phone = recording('phone', 1000, 350000, [[7000, 'V3', 'Flash']]);
  phone.appleHealth = true;
  phone.appleHealthOwner = 'phone';
  phone.appleWorkoutID = 1000;
  phone.appleActionAt = 999999; // newer phone edit must not steal watch ownership

  const merged = merge(watch, phone);
  assert.equal(merged.appleHealth, true);
  assert.equal(merged.appleHealthOwner, 'watch');
  assert.equal(merged.appleWorkoutID, 2000);
  assert.equal(merged.appleSource, 'watch');

  const replay = merge(watch, merged);
  assert.equal(replay.appleHealthOwner, 'watch');
  assert.equal(replay.appleWorkoutID, 2000);
});

test('reconcile keeps phone-only enabled health identity', () => {
  const watch = recording('watch', 2000, 300000, [[5000, 'V2', 'Attempt']]);
  const phone = recording('phone', 1000, 350000, [[7000, 'V3', 'Flash']]);
  phone.appleHealth = true;
  phone.appleHealthOwner = 'phone';
  phone.appleWorkoutID = 1000;

  const merged = merge(watch, phone);
  assert.equal(merged.appleHealth, true);
  assert.equal(merged.appleHealthOwner, 'phone');
  assert.equal(merged.appleWorkoutID, 1000);
  assert.equal(merged.appleSource, 'phone');
});

test('reconcile keeps watch owner on shared ID when phone has newer edit', () => {
  const watch = recording('watch', 100, null, [[5000, 'V4', 'Flash']]);
  watch.appleHealth = true;
  watch.appleHealthOwner = 'watch';
  watch.appleWorkoutID = 100;
  watch.appleSource = 'phone'; // handoff: started on phone, owned by watch
  const phone = structuredClone(watch);
  phone.appleSource = 'phone';
  // phone copy has no appleHealthOwner field (older/phone-side copy of same handoff)
  delete phone.appleHealthOwner;
  finishSession(phone, 18000);
  phone.appleActionAt = 18000; // newer phone edit selects phone record

  const merged = merge(watch, phone);
  assert.equal(merged.phase, 'finished');
  assert.equal(merged.appleSource, 'phone'); // both inputs have same appleSource
  assert.equal(merged.appleHealth, true);
  assert.equal(merged.appleHealthOwner, 'watch'); // watch handoff owner retained
  assert.equal(merged.appleWorkoutID, 100);
});

test('reconcile leaves health identity unset when neither record is enabled', () => {
  const watch = recording('watch', 2000, 300000, [[5000, 'V2', 'Attempt']]);
  const phone = recording('phone', 1000, 350000, [[7000, 'V3', 'Flash']]);
  const merged = merge(watch, phone);
  assert.equal(merged.appleHealth, false);
  assert.equal(merged.appleHealthOwner, undefined);
  assert.equal(merged.appleWorkoutID, undefined);
});

test('reconcile is deterministic for same enabled owner and prefers merged stored ID', () => {
  const watch = recording('watch', 2000, 300000, [[5000, 'V2', 'Attempt']]);
  watch.appleHealth = true;
  watch.appleHealthOwner = 'watch';
  watch.appleWorkoutID = 2222;
  const phone = recording('phone', 1000, 300000, [[7000, 'V3', 'Flash']]);
  phone.appleHealth = true;
  phone.appleHealthOwner = 'watch';
  phone.appleWorkoutID = 1111;

  const merged = merge(watch, phone);
  assert.equal(merged.appleHealthOwner, 'watch');
  assert.equal(merged.appleWorkoutID, 2222); // prefers stored ID from selected/merged record
  assert.deepEqual(merge(watch, merged).appleWorkoutID, 2222);
  assert.deepEqual(merge(phone, merged).appleWorkoutID, 2222);
});

test('renumbers the in-progress climb after an earlier independent climb', () => {
  const watch = recording('watch', 2000, null);
  startAttempt(watch, 5000, { grade: 'V3' });
  watch.appleActionAt = 5000;
  const phone = recording('phone', 1000, null, [[1500, 'V1', 'Flash']]);
  const merged = merge(watch, phone);
  assert.equal(merged.current.startedAt, 5000);
  assert.equal(merged.current.routeIndex, 2);
});
