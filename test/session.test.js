import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, startAttempt, finishAttempt, setPhase, pauseSession, resumeSession, recordSample, getTotals, updateAttempt, removeAttempt, serializeSession, restoreSession } from '../common/session.js';

test('session phases account for mid-session rest, pauses, and linked pitches', () => {
  const s = createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS' });
  setPhase(s, 'approach', 1000); setPhase(s, 'rest', 3000);
  let a = startAttempt(s, 4000, { grade: '5.10d' });
  recordSample(s, { heartRate: 120 }); pauseSession(s, 5000);
  recordSample(s, { heartRate: 200 }); resumeSession(s, 7000);
  recordSample(s, { heartRate: 140 });
  a = finishAttempt(s, 8000, { style: 'Flash', ascentM: 12 });
  assert.equal(a.duration, 2000);
  assert.equal(a.avgHeartRate, 130);
  startAttempt(s, 9000, { nextPitch: true, grade: '5.11a' });
  finishAttempt(s, 10000, { style: 'Redpoint' });
  startAttempt(s, 11000, { grade: '5.9' });
  finishAttempt(s, 12000, { style: 'Attempt' });
  const totals = getTotals(s, 13000);
  assert.equal(totals.routes, 2);
  assert.equal(totals.pitches, 3);
  assert.equal(totals.sends, 2);
  assert.equal(totals.hardest.YDS, '5.11a');
  assert.equal(totals.heartRateMax, 140);
  assert.equal(totals.approach, 2000);
  assert.equal(totals.rest, 5000);
  assert.equal(restoreSession(serializeSession(s)).attempts.length, 3);
});

test('style edits derive sends and invalid transitions fail', () => {
  const s = createSession('Boulder', 0);
  startAttempt(s, 0);
  finishAttempt(s, 1000, { style: 'Flash' });
  updateAttempt(s, 0, { style: 'Attempt' });
  assert.equal(s.attempts[0].send, false);
  assert.throws(() => startAttempt(s, 2000, { discipline: 'ice' }));
  assert.throws(() => finishAttempt(s, 2000));
});

test('ongoing nonclimb phases freeze while paused and sum exactly', () => {
  for (const phase of ['approach', 'prep', 'descent']) {
    const s = createSession('Outdoor', 0);
    setPhase(s, phase, 1000);
    pauseSession(s, 4000);
    const frozen = getTotals(s, 9000);
    assert.equal(frozen[phase], 3000);
    assert.equal(frozen.rest, 1000);
    assert.equal(frozen.totalDuration, frozen.rest + frozen.climb + frozen.approach + frozen.prep + frozen.descent);
    resumeSession(s, 10000);
    setPhase(s, 'rest', 11000);
    assert.equal(getTotals(s, 12000)[phase], 4000);
  }
});

test('samples finalize ascent, linked pitch counts, edits and discard', () => {
  const s = createSession('Outdoor', 0);
  startAttempt(s, 0, { pitchCount: 3 });
  recordSample(s, { altitude: 100, heartRate: 120 });
  recordSample(s, { altitude: 115, fallM: 3, heartRate: 150 });
  recordSample(s, { altitude: NaN, fallM: -1, heartRate: 0 });
  const a = finishAttempt(s, 1000);
  assert.equal(a.ascentM, 15);
  assert.equal(a.falls, 1);
  assert.equal(a.maxFallM, 3);
  assert.equal(a.avgHeartRate, 135);
  const before = serializeSession(s);
  assert.equal(getTotals(s, 2000).pitches, 3);
  assert.equal(serializeSession(s), before);
  startAttempt(s, 2000, { nextPitch: true });
  recordSample(s, { altitude: 115 });
  recordSample(s, { altitude: 125 });
  finishAttempt(s, 3000, { ascentM: 7 });
  assert.equal(getTotals(s, 3000).routes, 1);
  assert.equal(getTotals(s, 3000).ascentM, 22);
  updateAttempt(s, 0, { style: 'Flash', ascentM: 20 });
  assert.equal(getTotals(s, 3000).sends, 1);
  removeAttempt(s, 0);
  assert.equal(getTotals(s, 3000).pitches, 1);
});

test('rest and climb clocks freeze and session grade survives recovery', () => {
  const s = createSession('Boulder', 0, { discipline: 'boulder', system: 'V', grade: 'V2' });
  pauseSession(s, 1000);
  assert.equal(getTotals(s, 9000).rest, 1000);
  resumeSession(s, 10000);
  startAttempt(s, 11000, { grade: s.grade });
  pauseSession(s, 12000);
  assert.equal(getTotals(s, 20000).climb, 1000);
  assert.equal(getTotals(s, 20000).rest, 2000);
  assert.equal(restoreSession(serializeSession(s)).grade, 'V2');
  resumeSession(s, 22000);
  finishAttempt(s, 23000);
  assert.equal(getTotals(s, 24000).climb, 2000);
});
