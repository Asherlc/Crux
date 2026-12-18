import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, startAttempt, finishAttempt, setPhase, pauseSession, resumeSession, recordSample, recordTrace, getTotals, updateAttempt, removeAttempt, serializeSession, restoreSession } from '../common/session.js';

test('ascent totals count completed known heights including zero without counting linked pitches or live climbs', () => {
  const s = createSession('Outdoor', 0);
  assert.equal(getTotals(s, 0).ascentCount, 0);
  startAttempt(s, 0); finishAttempt(s, 1000);
  startAttempt(s, 1000, { pitchCount: 3 }); finishAttempt(s, 2000, { ascentM: 0 });
  startAttempt(s, 2000); recordSample(s, { altitude: 10 }); recordSample(s, { altitude: 14.8 }); finishAttempt(s, 3000);
  startAttempt(s, 3000); recordSample(s, { altitude: 20 });
  const before = serializeSession(s);
  const totals = getTotals(s, 4000);
  assert.equal(totals.ascentCount, 2);
  assert.ok(Math.abs(totals.ascentM - 4.8) < 0.000001);
  assert.equal(serializeSession(s), before);
  assert.equal(getTotals(restoreSession(before), 4000).ascentCount, 2);
  updateAttempt(s, 0, { ascentM: 0 });
  assert.equal(getTotals(s, 4000).ascentCount, 3);
  removeAttempt(s, 1);
  assert.equal(getTotals(s, 4000).ascentCount, 2);
  s.attempts[0].ascentM = Infinity;
  assert.equal(getTotals(s, 4000).ascentCount, 1);
  assert.ok(Number.isFinite(getTotals(s, 4000).ascentM));
});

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

test('phase stats aggregate repeated visits and keep sensor channels independent', () => {
  const s = createSession('Outdoor', 0);
  recordSample(s, { altitude: 100, heartRate: 100 });
  recordSample(s, { altitude: 101, heartRate: 110 });
  setPhase(s, 'approach', 1000);
  recordSample(s, { altitude: 50, heartRate: 120 });
  recordSample(s, { altitude: 52, heartRate: 130 });
  setPhase(s, 'rest', 2000);
  recordSample(s, { altitude: 48 });
  setPhase(s, 'approach', 3000);
  recordSample(s, { altitude: 40, heartRate: 140 });
  recordSample(s, { altitude: 42 });
  assert.equal(s.phaseStats.approach.gainM, 4);
  assert.equal(s.phaseStats.approach.lossM, 0);
  assert.equal(s.phaseStats.approach.hrSum, 390);
  assert.equal(s.phaseStats.approach.hrCount, 3);
  assert.equal(s.phaseStats.approach.hrMax, 140);
  assert.equal(s.phaseStats.approach.altCount, 4);
  assert.equal(s.phaseStats.rest.lossM, 0);
});

test('climb phase records attempt loss while retaining existing ascent calculation', () => {
  const s = createSession('Outdoor', 0);
  const attempt = startAttempt(s, 100);
  recordSample(s, { altitude: -5 });
  recordSample(s, { altitude: -2 });
  recordSample(s, { altitude: -3 });
  const done = finishAttempt(s, 1000);
  assert.equal(done.ascentM, 3);
  assert.equal(done.lossM, 1);
  assert.equal(s.phaseStats.climb.gainM, 3);
  assert.equal(s.phaseStats.climb.lossM, 1);
});

test('phase GPS distance filters jitter and jumps, and never bridges phase or pause gaps', () => {
  const s = createSession('Outdoor', 0);
  const point = lon => ({ lat: 40, lon });
  recordTrace(s, 0, { point: point(-120) });
  recordTrace(s, 5000, { point: point(-119.99999) });
  recordTrace(s, 10000, { point: point(-119.9995) });
  const approach = s.phaseStats.rest.distanceM;
  assert.ok(approach > 30 && approach < 50);
  setPhase(s, 'approach', 11000);
  recordTrace(s, 11000, { point: point(-119.99) });
  assert.equal(s.phaseStats.approach.distanceM, 0);
  recordTrace(s, 16000, { point: point(-119.9895) });
  assert.ok(s.phaseStats.approach.distanceM > 30);
  pauseSession(s, 17000);
  resumeSession(s, 30000);
  recordTrace(s, 30000, { point: point(-119.98) });
  assert.equal(s.phaseStats.approach.distanceM < 100, true);
  recordTrace(s, 35000, {});
  recordTrace(s, 40000, { point: point(-119.9795) });
  assert.ok(s.phaseStats.approach.distanceM < 100);
});

test('legacy session restores safely and trace does not bridge stale points', () => {
  const s = restoreSession(JSON.stringify({ mode: 'Outdoor', startedAt: 0, finishedAt: null, phase: 'rest', phaseStartedAt: 0, pausedAt: null, pausedMs: 0, durations: { approach: 0, prep: 0, descent: 0 }, attempts: [], current: null, hrSum: 0, hrCount: 0, hrMax: null }));
  recordTrace(s, 0, { point: { lat: 40, lon: -120 } });
  recordTrace(s, 20000, { point: { lat: 40, lon: -119.999 } });
  assert.equal(s.phaseStats.rest.distanceM, 0);
  recordSample(s, { altitude: -10, heartRate: 130 });
  assert.equal(s.phaseStats.rest.altCount, 1);
});

test('trace phase labels stay parallel through transitions, pause, and serialization', () => {
  const s = createSession('Outdoor', 0);
  recordTrace(s, 0, { heartRate: 100 });
  setPhase(s, 'approach', 5000);
  recordTrace(s, 5000, { heartRate: 110 });
  pauseSession(s, 10000);
  resumeSession(s, 20000);
  recordTrace(s, 20000, { heartRate: 120 });
  setPhase(s, 'prep', 25000);
  recordTrace(s, 25000, { heartRate: 130 });
  const restored = restoreSession(serializeSession(s));
  assert.deepEqual(restored.tracePhases, ['rest', 'approach', 'approach', 'prep']);
  assert.equal(restored.trace.every(row => row.length === 5), true);
  assert.equal(restored.trace.length, restored.tracePhases.length);
});

test('trace phases pad legacy rows and thin in lockstep', () => {
  const s = createSession('Outdoor', 0);
  s.trace = Array.from({ length: 240 }, (_, i) => [i * 5, null, null, null, null]);
  recordTrace(s, 1200000, { heartRate: 100 });
  assert.equal(s.trace.length, 121);
  assert.equal(s.tracePhases.length, 121);
  assert.equal(s.tracePhases[0], null);
  assert.equal(s.tracePhases[120], 'rest');
});

test('altitude counts valid flat samples and measurable gain initializes zero loss', () => {
  const s = createSession('Outdoor', 0);
  startAttempt(s, 100);
  recordSample(s, { altitude: -10 });
  recordSample(s, { altitude: -9.8 });
  const attempt = finishAttempt(s, 1000);
  assert.equal(s.phaseStats.climb.altCount, 2);
  assert.equal(s.phaseStats.climb.gainM, 0);
  assert.equal(attempt.lossM, 0);
});
