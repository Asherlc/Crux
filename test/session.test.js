import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, startAttempt, finishAttempt, finishSession, setPhase, pauseSession, resumeSession, recoverOutdoorPhase, recordSample, detectedFalls, recordTrace, getTotals, updateAttempt, removeAttempt, serializeSession, restoreSession, modes, recordingDisciplines } from '../common/session.js';

test('new Outdoor sessions record lead and top-rope while retaining legacy rock compatibility', () => {
  assert.deepEqual(recordingDisciplines.Outdoor, ['lead', 'top-rope']);
  assert.ok(modes.Outdoor.includes('rock'));
  const session = createSession('Outdoor', 0);
  assert.equal(session.discipline, 'lead');
  startAttempt(session, 1, { discipline: 'top-rope' });
  finishAttempt(session, 2);
  startAttempt(session, 3, { discipline: 'rock' });
  finishAttempt(session, 4);
  assert.deepEqual(session.attempts.map(attempt => attempt.discipline), ['top-rope', 'rock']);
});

test('Outdoor fall eligibility includes lead and legacy rock but excludes top-rope', () => {
  for (const discipline of ['lead', 'rock', 'top-rope']) {
    const session = createSession('Outdoor', 0, { discipline });
    const attempt = startAttempt(session, 1);
    recordSample(session, { fallM: 2, at: 2 });
    finishAttempt(session, 3);
    assert.equal(detectedFalls(session, attempt).length, discipline === 'top-rope' ? 0 : 1);
  }
});

test('legacy active and paused outdoor travel recover through transitions and retain elapsed duration', () => {
  const active = createSession('Outdoor', 0);
  setPhase(active, 'approach', 1000);
  active.startPhase = 'approach';
  assert.equal(recoverOutdoorPhase(active, 6000), true);
  assert.equal(active.phase, 'rest'); assert.equal(active.durations.approach, 5000);
  assert.equal(active.travelLap, undefined);
  assert.equal(active.startPhase, undefined);

  const paused = createSession('Outdoor', 0);
  setPhase(paused, 'descent', 1000); pauseSession(paused, 5000);
  assert.equal(recoverOutdoorPhase(paused, 9000), true);
  assert.equal(paused.phase, 'paused'); assert.equal(paused.pausedPhase, 'rest');
  assert.equal(paused.durations.descent, 4000); assert.equal(paused.pausedAt, 5000);
  assert.equal(paused.travelLap, undefined);
});

test('legacy outdoor recovery safely ignores time reversal and non travel phases', () => {
  const s = createSession('Outdoor', 0); setPhase(s, 'prep', 1000);
  const before = serializeSession(s);
  assert.equal(recoverOutdoorPhase(s, 500), false);
  assert.equal(serializeSession(s), before);
  setPhase(s, 'rest', 1000);
  assert.equal(recoverOutdoorPhase(s, 2000), false);
});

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


test('Outdoor descent begins with a compact true-entry checkpoint and no repeated reset', () => {
  const s = createSession('Outdoor', 100000);
  setPhase(s, 'descent', 101000);
  const initial = [101000, 0, 0, null, 0, 0, 0, 0, 0, null, 0, 0, null, null, null, 0];
  assert.deepEqual(s.descentCuts, [initial]);
  recordSample(s, { heartRate: 120, altitude: 100 });
  recordTrace(s, 102000, { heartRate: 120, altitude: 100 });
  const cuts = s.descentCuts;
  setPhase(s, 'descent', 103000);
  assert.equal(s.descentCuts, cuts); assert.equal(s.phaseStartedAt, 101000);
  pauseSession(s, 104000); resumeSession(s, 114000);
  assert.equal(s.phaseStartedAt, 111000);
  assert.deepEqual(s.descentCuts[0], initial);
  recordTrace(s, 115000, { heartRate: 130 });
  assert.deepEqual(s.descentCuts.map(row => row[0]), [101000, 102000, 115000]);
  assert.deepEqual(restoreSession(serializeSession(s)).descentCuts, s.descentCuts);
});

test('deliberate exit removes eligibility and each new descent snapshots cumulative prior visits', () => {
  const s = createSession('Outdoor', 0);
  setPhase(s, 'descent', 1000);
  recordSample(s, { heartRate: 120, altitude: 100 });
  recordSample(s, { heartRate: 140, altitude: 90 });
  setPhase(s, 'prep', 5000);
  assert.equal('descentCuts' in s, false);
  setPhase(s, 'descent', 10000);
  assert.deepEqual(s.descentCuts[0], [10000, 260, 2, 140, 0, 10, 0, 260, 2, 140, 2, 0, null, null, null, 0]);
  setPhase(s, 'rest', 11000);
  assert.equal('descentCuts' in s, false);
});

test('descent checkpoints include exact cumulative stats and independent zone snapshots', () => {
  const s = createSession('Outdoor', 0);
  s.hrZones = { range: [80, 100, 120, 140, 160, 180], ms: [10, 20, 30, 40, 50] };
  s.hrCoverageMs = 150; s.calorieDelta = 0; s.gps = { pins: [{ lat: 40, lon: 10 }] };
  setPhase(s, 'descent', 1000);
  recordSample(s, { heartRate: 120, altitude: 100 });
  recordTrace(s, 2000, { point: { lat: 40, lon: 10 } });
  recordSample(s, { heartRate: 140, altitude: 90 });
  s.hrZones.ms[0] += 5000; s.hrCoverageMs += 5000; s.calorieDelta = 2.5;
  s.gps.pins.push({ lat: 40, lon: 10.001 });
  recordTrace(s, 7000, { point: { lat: 40, lon: 10.0005 } });
  const row = s.descentCuts[2], stats = s.phaseStats.descent;
  assert.deepEqual(row, [7000, 260, 2, 140, 0, 10, stats.distanceM, 260, 2, 140, 2, 1,
    [5010, 20, 30, 40, 50], 5150, 2.5, 2]);
  assert.ok(row[6] > 30 && row[6] < 50); assert.equal(row.length, 16);
  assert.deepEqual(s.descentCuts[0][12], [10, 20, 30, 40, 50]);
  assert.equal(s.descentCuts[0][14], 0);
  row[12][1] = 999;
  assert.equal(s.hrZones.ms[1], 20); assert.equal(s.descentCuts[1][12][1], 20);
});

test('only retained descent trace rows add checkpoints, with entry preserved at identical timestamp', () => {
  const s = createSession('Outdoor', 0); setPhase(s, 'descent', 1000);
  recordSample(s, { heartRate: 120 });
  assert.equal(recordTrace(s, 1000, { heartRate: 120 }), true);
  assert.equal(s.descentCuts.length, 1); assert.equal(s.descentCuts[0][2], 0);
  assert.equal(recordTrace(s, 2000, { heartRate: 130 }), false);
  assert.equal(recordTrace(s, 7000, {}), false);
  assert.equal(recordTrace(s, 6000, { heartRate: 130 }), false);
  assert.equal(s.descentCuts.length, 1);
  recordTrace(s, 8000, { heartRate: 130 });
  assert.deepEqual(s.descentCuts.map(row => row[0]), [1000, 8000]);
  pauseSession(s, 9000);
  assert.equal(recordTrace(s, 15000, { heartRate: 140 }), false);
  assert.equal(s.descentCuts.length, 2);
});

test('entry survives repeated trace thinning and all other checkpoints follow retained rows', () => {
  const s = createSession('Outdoor', 100000); setPhase(s, 'descent', 101001);
  for (let i = 0; i < 3000; i++) {
    const now = 102001 + i * 5000;
    recordTrace(s, now, { heartRate: 120 });
    assert.ok(s.trace.length <= 240); assert.ok(s.descentCuts.length <= 241);
    assert.equal(s.descentCuts[0][0], 101001);
  }
  assert.ok(s.traceInterval > 5);
  assert.deepEqual(s.descentCuts.slice(1).map(row => row[0]),
    s.trace.map(row => Math.round(s.startedAt + row[0] * 1000)));
});

test('thinning a mixed-phase trace prunes descent cuts by shared timestamp', () => {
  const s = createSession('Outdoor', 0);
  for (let i = 0; i < 239; i++) recordTrace(s, i * 5000, { heartRate: 100 });
  setPhase(s, 'descent', 1190001);
  recordTrace(s, 1195000, { heartRate: 120 });
  recordTrace(s, 1200000, { heartRate: 130 });
  assert.equal(s.trace.length, 121);
  assert.deepEqual(s.descentCuts.map(row => row[0]), [1190001, 1200000]);
  assert.equal(s.tracePhases.at(-1), 'descent');
});

test('other modes and legacy active descent never fabricate verified entry cuts', () => {
  for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    const s = createSession(mode, 0); setPhase(s, 'descent', 1000);
    recordTrace(s, 2000, { heartRate: 120 }); assert.equal('descentCuts' in s, false);
  }
  const legacy = createSession('Outdoor', 0);
  legacy.phase = 'descent'; legacy.phaseStartedAt = 1000;
  recordTrace(legacy, 2000, { heartRate: 120 }); setPhase(legacy, 'descent', 3000);
  assert.equal('descentCuts' in legacy, false);
});


test('finishSession accounts terminal nonclimb phases and preserves final descent cuts', () => {
  for (const phase of ['rest', 'approach', 'prep', 'descent']) {
    const s = createSession('Outdoor', 0);
    setPhase(s, phase, 1000);
    recordTrace(s, 2000, { heartRate: 120 });
    const cuts = s.descentCuts;
    assert.equal(finishSession(s, 10000), s);
    assert.equal(s.phase, 'finished'); assert.equal(s.finishedAt, 10000);
    assert.equal(s.descentCuts, cuts);
    if (phase !== 'rest') {
      assert.equal(s.durations[phase], 9000);
      assert.equal(s.phaseStartedAt, 10000);
      assert.equal(s.phaseGpsPoint, null);
    }
    assert.equal(getTotals(s, 90000).totalDuration, 10000);
    assert.equal(getTotals(s, 90000)[phase], phase === 'rest' ? 10000 : 9000);
  }
});

test('resumed final descent finishes with correct active duration and true entry checkpoint', () => {
  const s = createSession('Outdoor', 0); setPhase(s, 'descent', 1000);
  recordTrace(s, 2000, { heartRate: 120 });
  pauseSession(s, 4000); resumeSession(s, 14000);
  recordTrace(s, 15000, { heartRate: 130 });
  const cuts = s.descentCuts;
  finishSession(s, 20000);
  assert.equal(s.descentCuts, cuts); assert.equal(cuts[0][0], 1000);
  assert.equal(s.durations.descent, 9000); assert.equal(s.pausedMs, 10000);
  assert.equal(getTotals(s, 99999).descent, 9000);
  assert.equal(getTotals(s, 99999).totalDuration, 10000);
});

test('nonfinal descent cuts stay cleared on explicit exit and subsequent finish', () => {
  for (const phase of ['rest', 'approach', 'prep']) {
    const s = createSession('Outdoor', 0); setPhase(s, 'descent', 1000);
    recordTrace(s, 2000, { heartRate: 120 });
    setPhase(s, phase, 5000);
    assert.equal('descentCuts' in s, false);
    finishSession(s, 10000);
    assert.equal('descentCuts' in s, false); assert.equal(s.durations.descent, 4000);
  }
});

test('finishSession rejects climbing, paused, finished and reversed terminal transitions', () => {
  const climb = createSession('Outdoor', 0); startAttempt(climb, 1000);
  const paused = createSession('Outdoor', 0); pauseSession(paused, 1000);
  const finished = createSession('Outdoor', 0); finishSession(finished, 1000);
  for (const s of [climb, paused, finished]) {
    const before = serializeSession(s);
    assert.throws(() => finishSession(s, 2000), /Invalid transition/);
    assert.equal(serializeSession(s), before);
  }
  const descent = createSession('Outdoor', 0); setPhase(descent, 'descent', 1000);
  const before = serializeSession(descent);
  assert.throws(() => finishSession(descent, 999), /monotonic/);
  assert.equal(serializeSession(descent), before);
});

test('finishSession preserves unreviewed climbs and finishes session', () => {
  const s = createSession('Boulder', 1000);
  startAttempt(s, 2000, { system: 'V', grade: 'V2' });
  finishAttempt(s, 3000).unreviewed = true;
  finishSession(s, 4000);
  assert.equal(s.phase, 'finished');
  assert.equal(s.finishedAt, 4000);
  assert.equal(s.attempts[0].unreviewed, true);
  assert.equal(s.attempts[0].grade, 'V2');
});

test('discarding a pitch only cancels continuation of its selected route and preserves history', () => {
  for (const [count, index, selected] of [[3, 0, 1], [3, 1, 1], [3, 2, 1], [1, 0, 1], [3, 1, 2]]) {
    const s = createSession('Outdoor', 1000);
    const guide = ['5.7', '5.8', '5.9'].map(grade => ({ discipline: 'lead', system: 'YDS', grade }));
    for (let i = 0; i < count; i++) {
      const attempt = startAttempt(s, 2000 + i * 1000, { ...guide[i], nextPitch: i > 0 });
      Object.assign(attempt, { routeName: 'Guide', guidePitches: guide });
      finishAttempt(s, 2500 + i * 1000, { style: 'Flash' });
    }
    s.selectedRoute = { routeIndex: selected };
    s.nextPitch = true;
    s.grade = '5.9';
    const expected = structuredClone(s.attempts);
    const [removed] = expected.splice(index, 1);
    assert.deepEqual(removeAttempt(s, index), removed);
    assert.deepEqual(s.attempts, expected);
    assert.deepEqual(s.selectedRoute, selected === 1 ? undefined : { routeIndex: selected });
    assert.equal(s.nextPitch, selected === 1 ? undefined : true);
    assert.equal(s.grade, selected === 1 ? null : '5.9');
  }
});

test('empty descent cuts never fabricate entry or crash trace recording and thinning', () => {
  const s = createSession('Outdoor', 0); setPhase(s, 'descent', 1000); s.descentCuts = [];
  for (let i = 0; i < 241; i++) recordTrace(s, 2000 + i * 5000, { heartRate: 120 });
  assert.equal(s.trace.length, 121); assert.deepEqual(s.descentCuts, []);
});


test('trace HR source labels are optional, private, and aligned with only valid measured HR', () => {
  const s = createSession('Outdoor', 0);
  recordTrace(s, 0, { heartRate: 100 });
  assert.equal(s.traceHrSources, undefined);
  recordTrace(s, 1000, { heartRate: 110, hrSource: 'strap' });
  assert.equal(s.traceHrSources, undefined, 'a throttled sample cannot create labels');
  recordTrace(s, 5000, { heartRate: 110, hrSource: 'strap', deviceName: 'PRIVATE', address: 'PRIVATE' });
  assert.deepEqual(s.traceHrSources, [null, 'strap']);
  recordTrace(s, 10000, { heartRate: 120, hrSource: 'watch' });
  recordTrace(s, 15000, { altitude: 100, hrSource: 'strap' });
  recordTrace(s, 20000, { heartRate: 130, hrSource: { name: 'PRIVATE', source: 'strap' } });
  recordTrace(s, 25000, { heartRate: 140, hrSource: 'PRIVATE' });
  assert.deepEqual(s.traceHrSources, [null, 'strap', 'watch', null, null, null]);
  assert.ok(s.trace.every(row => row.length === 5));
  assert.equal(s.tracePhases.length, s.traceHrSources.length);
  assert.ok(!serializeSession(s).includes('PRIVATE'));
  assert.deepEqual(restoreSession(serializeSession(s)).traceHrSources, s.traceHrSources);
  for (const heartRate of [undefined, null, NaN, Infinity, -1, 0, 0.5, 255, '120']) {
    const missing = createSession('Indoor', 0);
    recordTrace(missing, 0, { heartRate, hrSource: 'strap', altitude: 0 });
    assert.equal(missing.traceHrSources, undefined);
  }
  for (const hrSource of ['Strap', '', null, 1, ['watch']]) {
    const unknown = createSession('Indoor', 0);
    recordTrace(unknown, 0, { heartRate: 100, hrSource });
    assert.equal(unknown.traceHrSources, undefined);
  }
});

test('trace source labels remain unchanged while paused and finished and follow current phases', () => {
  const s = createSession('Outdoor', 0);
  recordTrace(s, 0, { heartRate: 100, hrSource: 'watch' });
  startAttempt(s, 5000);
  recordTrace(s, 5000, { heartRate: 120, hrSource: 'strap' });
  pauseSession(s, 10000);
  const before = serializeSession(s);
  assert.equal(recordTrace(s, 15000, { heartRate: 150, hrSource: 'watch' }), false);
  assert.equal(serializeSession(s), before);
  resumeSession(s, 20000);
  recordTrace(s, 20000, { heartRate: 130, hrSource: 'watch' });
  assert.deepEqual(s.tracePhases, ['rest', 'climb', 'climb']);
  assert.deepEqual(s.traceHrSources, ['watch', 'strap', 'watch']);
  finishAttempt(s, 25000);
  finishSession(s, 25000);
  const finished = serializeSession(s);
  assert.equal(recordTrace(s, 30000, { heartRate: 150, hrSource: 'strap' }), false);
  assert.equal(serializeSession(s), finished);
});

test('legacy trace labels pad and thin in lockstep over repeated bounded compaction', () => {
  const s = createSession('Outdoor', 0);
  s.trace = Array.from({ length: 240 }, (_, i) => [i * 5, 100, null, null, null]);
  recordTrace(s, 1200000, { heartRate: 110, hrSource: 'strap' });
  assert.equal(s.trace.length, 121);
  assert.equal(s.traceHrSources.length, 121);
  assert.ok(s.traceHrSources.slice(0, 120).every(source => source === null));
  assert.equal(s.traceHrSources[120], 'strap');
  const labels = new Map([[1200, 'strap']]);
  for (let at = 1205000; at <= 10000000; at += 5000) {
    const hrSource = at % 10000 ? 'watch' : 'strap';
    if (recordTrace(s, at, { heartRate: 120, hrSource })) labels.set(at / 1000, hrSource);
    assert.ok(s.trace.length <= 240);
    assert.equal(s.trace.length, s.tracePhases.length);
    assert.equal(s.trace.length, s.traceHrSources.length);
  }
  assert.ok(s.traceInterval > 10);
  s.trace.forEach((row, index) => assert.equal(s.traceHrSources[index], labels.get(row[0]) || null));
});

test('legacy restore stays unchanged while malformed source structures and misalignment normalize on append', () => {
  const s = createSession('Outdoor', 0);
  s.trace = [[0, 100, null, null, null], [5, null, 0, null, null], [10, 255, 1, null, null], [15, 120, null, null, null]];
  for (const sources of [undefined, null, {}, 'PRIVATE']) {
    const restored = restoreSession(JSON.stringify({ ...s, traceHrSources: sources }));
    assert.deepEqual(restored.traceHrSources, sources);
    recordTrace(restored, 20000, { heartRate: 110 });
    assert.equal(restored.traceHrSources, undefined);
  }
  for (const sources of [['strap'], ['watch', 'strap', 'watch', { name: 'PRIVATE' }, 'PRIVATE']]) {
    const restored = restoreSession(JSON.stringify({ ...s, traceHrSources: sources }));
    assert.deepEqual(restored.traceHrSources, sources);
    recordTrace(restored, 20000, { heartRate: 110, hrSource: 'watch' });
    assert.deepEqual(restored.traceHrSources, [sources[0], null, null, null, 'watch']);
    assert.ok(!serializeSession(restored).includes('PRIVATE'));
  }
  s.traceHrSources = ['strap', 'watch'];
  recordTrace(s, 20000, { heartRate: 110, hrSource: 'watch' });
  assert.deepEqual(s.traceHrSources, ['strap', null, null, null, 'watch']);
});


test('normal source append does not re-read prior row HR and preserves measured range endpoints', () => {
  const s = createSession('Outdoor', 0);
  recordTrace(s, 0, { heartRate: 1, hrSource: 'watch' });
  const row = s.trace[0];
  Object.defineProperty(row, 1, { get() { throw new Error('Prior HR was scanned on append'); }, configurable: true });
  assert.equal(recordTrace(s, 5000, { heartRate: 254, hrSource: 'strap' }), true);
  assert.deepEqual(s.traceHrSources, ['watch', 'strap']);
});


import { markTravelLap, recordedLaps, travelLapStats, markDistanceLap, travelRise } from '../common/session.js';
import { rangeTo } from '../common/outdoor.js';

const travelPoint = lon => ({ lat: 40, lon });
test('manual travel splits use phase deltas and lap HR maxima without resetting sensor continuity', () => {
  const s = createSession('Outdoor', 0); setPhase(s, 'approach', 1000);
  const first = s.travelLap;
  setPhase(s, 'approach', 1500);
  assert.equal(s.travelLap, first); assert.equal(s.phaseStartedAt, 1000);
  recordSample(s, { altitude: 100, heartRate: 180 });
  recordTrace(s, 1000, { point: travelPoint(-120) });
  recordTrace(s, 2000, { point: travelPoint(-119.9999) });
  const gps = s.phaseGpsPoint, trace = s.trace;
  const duration = JSON.stringify(s.durations);
  const lap = markTravelLap(s, 3000);
  assert.equal(lap, s.travelLaps[0]); assert.equal(lap.manual, true);
  assert.equal(lap.duration, 2000); assert.equal(lap.avgHeartRate, 180); assert.equal(lap.maxHeartRate, 180);
  assert.equal(lap.gainM, 0); assert.equal(lap.lossM, 0);
  assert.equal(lap.distanceM, rangeTo(travelPoint(-120), travelPoint(-119.9999)).metres);
  assert.equal(s.phaseGpsPoint, gps); assert.equal(s.trace, trace); assert.equal(s.phaseAltitude, 100);
  assert.equal(s.phaseStartedAt, 1000); assert.equal(JSON.stringify(s.durations), duration);
  recordSample(s, { altitude: 102, heartRate: 110 });
  recordTrace(s, 4000, { point: travelPoint(-119.9998) });
  const second = markTravelLap(s, 5000);
  assert.equal(second.gainM, 2); assert.equal(second.lossM, 0);
  assert.equal(second.avgHeartRate, 110); assert.equal(second.maxHeartRate, 110);
  assert.equal(second.distanceM, rangeTo(travelPoint(-119.9999), travelPoint(-119.9998)).metres);
  finishSession(s, 5000);
  assert.equal(s.travelLaps.length, 2); assert.equal('travelLap' in s, false);
  assert.equal(s.durations.approach, 4000); assert.equal(getTotals(s, 5000).ascentM, 0);
});

test('travel phase exits append positive tails across repeated legs with climbs kept separate', () => {
  const s = createSession('Outdoor', 0);
  setPhase(s, 'approach', 1000); setPhase(s, 'rest', 2000);
  startAttempt(s, 3000); finishAttempt(s, 4000, { ascentM: 7 });
  setPhase(s, 'approach', 5000); markTravelLap(s, 6000); setPhase(s, 'rest', 7000);
  setPhase(s, 'descent', 8000);
  recordSample(s, { altitude: 110, heartRate: 120 }); recordTrace(s, 8000, { altitude: 110 });
  recordSample(s, { altitude: 105, heartRate: 100 }); recordTrace(s, 9000, { altitude: 105 });
  const cuts = s.descentCuts; markTravelLap(s, 9000);
  assert.equal(s.descentCuts, cuts); assert.equal(s.phaseStartedAt, 8000);
  finishSession(s, 10000);
  assert.equal(s.descentCuts, cuts); assert.equal(s.travelLaps.length, 5);
  assert.deepEqual(s.travelLaps.map(lap => lap.manual), [false, true, false, true, false]);
  assert.equal(s.travelLaps[3].lossM, 5); assert.equal(s.travelLaps[4].lossM, null);
  assert.equal(getTotals(s, 10000).ascentM, 7);
  const rows = recordedLaps(s);
  assert.deepEqual(rows.map(row => [row.from, row.to, row.index, row.travel ? 'travel' : 'attempt']),
    [[1000, 2000, 0, 'travel'], [3000, 4000, 0, 'attempt'], [5000, 6000, 1, 'travel'],
      [6000, 7000, 2, 'travel'], [8000, 9000, 3, 'travel'], [9000, 10000, 4, 'travel']]);
  assert.equal(rows[1].attempt, s.attempts[0]); assert.equal(rows[0].travel, s.travelLaps[0]);
});

test('travel spans pauses and serialization, rejects rewinds before resume and finishes after resuming', () => {
  let s = createSession('Outdoor', 0); setPhase(s, 'descent', 1000);
  recordSample(s, { heartRate: 150 }); markTravelLap(s, 2000);
  pauseSession(s, 3000);
  const paused = serializeSession(s);
  assert.equal(markTravelLap(s, 4000), null); assert.equal(serializeSession(s), paused);
  assert.throws(() => finishSession(s, 4000), /Invalid transition/);
  s = restoreSession(paused); resumeSession(s, 10000);
  const resumed = serializeSession(s);
  assert.equal(markTravelLap(s, 9500), null); assert.equal(serializeSession(s), resumed);
  recordSample(s, { heartRate: 100 });
  const lap = markTravelLap(s, 11000);
  assert.equal(lap.startedAt, 2000); assert.equal(lap.finishedAt, 11000); assert.equal(lap.duration, 2000);
  assert.equal(lap.avgHeartRate, 100); assert.equal(lap.maxHeartRate, 100);
  pauseSession(s, 12000); resumeSession(s, 15000); finishSession(s, 16000);
  assert.equal(s.travelLaps[2].duration, 2000); assert.equal(s.durations.descent, 5000);
  assert.equal(s.descentCuts[0][0], 1000); assert.equal(s.travelLaps.reduce((sum, lap) => sum + lap.duration, 0), 5000);
});

test('unknown travel measurements stay null and measured zero is preserved', () => {
  const s = createSession('Outdoor', 0); setPhase(s, 'approach', 1000);
  const empty = markTravelLap(s, 2000);
  for (const key of ['gainM', 'lossM', 'distanceM', 'avgHeartRate', 'maxHeartRate']) assert.equal(empty[key], null);
  recordSample(s, { altitude: 0 }); recordSample(s, { altitude: 0 });
  recordTrace(s, 3000, { point: travelPoint(-120) });
  s.phaseStats.approach.gpsCount++; // A measured zero distance remains distinct from no segment.
  const zero = markTravelLap(s, 4000);
  assert.equal(zero.gainM, 0); assert.equal(zero.lossM, 0); assert.equal(zero.distanceM, 0);
  assert.equal(zero.avgHeartRate, null); assert.equal(zero.maxHeartRate, null);
});

test('inactive legacy malformed and repeated travel marks never mutate session state', () => {
  assert.equal(markTravelLap(null, 1000), null);
  for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    const s = createSession(mode, 0); setPhase(s, 'approach', 1000);
    const before = serializeSession(s); assert.equal(markTravelLap(s, 2000), null);
    assert.equal(serializeSession(s), before); finishSession(s, 3000);
    assert.equal('travelLap' in s, false); assert.equal('travelLaps' in s, false);
  }
  const legacy = createSession('Outdoor', 0); legacy.phase = 'approach'; legacy.phaseStartedAt = 1000;
  const before = serializeSession(legacy); assert.equal(markTravelLap(legacy, 2000), null);
  assert.equal(serializeSession(legacy), before); setPhase(legacy, 'rest', 3000);
  assert.equal('travelLaps' in legacy, false);
  const s = createSession('Outdoor', 0); setPhase(s, 'approach', 1000);
  for (const now of [NaN, Infinity, 500, 1000, 1500.5]) {
    const original = serializeSession(s); assert.equal(markTravelLap(s, now), null); assert.equal(serializeSession(s), original);
  }
  markTravelLap(s, 2000);
  const original = serializeSession(s); assert.equal(markTravelLap(s, 2000), null); assert.equal(serializeSession(s), original);
  s.travelLap.stats[0] = 10;
  const malformed = serializeSession(s); assert.equal(markTravelLap(s, 3000), null); assert.equal(serializeSession(s), malformed);
});

test('recorded laps accept fractional legacy attempt timing without any duration field', () => {
  const s = { mode: 'Indoor', phase: 'finished', startedAt: 0, finishedAt: 100,
    attempts: [{ startedAt: 1.25, finishedAt: 2.75 }, { startedAt: 3, finishedAt: 5, duration: 'unused legacy value' }] };
  const original = JSON.stringify(s), rows = recordedLaps(s);
  assert.deepEqual(rows.map(row => [row.from, row.to, row.index]), [[1.25, 2.75, 0], [3, 5, 1]]);
  assert.equal(rows[0].attempt, s.attempts[0]); assert.equal(JSON.stringify(s), original);
  assert.deepEqual(recordedLaps({ ...s, attempts: [] }), []);
  assert.equal(recordedLaps({ ...s, mode: 'Hangboard' }), null);
  assert.equal(recordedLaps({ ...s, phase: 'paused' }), null);
});

test('recorded laps reject malformed timing ordering overlaps and invalid travel values immutably', () => {
  const s = createSession('Outdoor', 0); setPhase(s, 'approach', 1000); setPhase(s, 'rest', 2000);
  startAttempt(s, 3000); finishAttempt(s, 4000); finishSession(s, 5000);
  assert.equal(recordedLaps(s).length, 2);
  const changes = [
    s => { s.startedAt = -1; }, s => { s.finishedAt = Infinity; }, s => { s.attempts[0].finishedAt = 6000; },
    s => { s.attempts[0].startedAt = 1500; }, s => { s.attempts[0].finishedAt = 3000; },
    s => { s.attempts.push({ startedAt: 2500, finishedAt: 2900 }); },
    s => { s.travelLaps.push({ ...s.travelLaps[0], startedAt: 500, finishedAt: 900 }); },
    ...[0, -1, NaN, 1001, '1000'].map(duration => s => { s.travelLaps[0].duration = duration; }),
    ...['rest', 'climb', null].map(phase => s => { s.travelLaps[0].phase = phase; }),
    s => { s.travelLaps[0].manual = 1; }, s => { s.travelLaps[0].startedAt = 1000.5; },
    ...['distanceM', 'gainM', 'lossM', 'avgHeartRate', 'maxHeartRate'].flatMap(key =>
      [-1, Infinity, '0', undefined].map(value => s => { s.travelLaps[0][key] = value; })),
    ...['avgHeartRate', 'maxHeartRate'].flatMap(key => [0, 255].map(value => s => { s.travelLaps[0][key] = value; }))
  ];
  for (const change of changes) {
    const bad = restoreSession(serializeSession(s)); change(bad); const original = serializeSession(bad);
    assert.equal(recordedLaps(bad), null); assert.equal(serializeSession(bad), original);
  }
});


test('malformed travel baselines and clocks fail without changing the running record', () => {
  for (const change of [s => { s.travelLap.stats[0] = -1; }, s => { s.travelLap.stats[1] = NaN; },
    s => { s.travelLap.stats = []; }, s => { s.travelLaps = null; },
    s => { s.phaseStartedAt = NaN; }, s => { s.startedAt = -1; }]) {
    const s = createSession('Outdoor', 0); setPhase(s, 'approach', 1000); change(s);
    const lap = s.travelLap, original = serializeSession(s);
    assert.equal(markTravelLap(s, 2000), null); assert.equal(s.travelLap, lap); assert.equal(serializeSession(s), original);
  }
});


test('legacy missing or unknown modes retain attempts and ignore unrelated travel fields', () => {
  const attempt = { startedAt: 1.25, finishedAt: 2.75 };
  for (const mode of [undefined, 'Legacy', 'Indoor', 'Boulder']) {
    const s = { mode, phase: 'finished', startedAt: 0, finishedAt: 100, attempts: [attempt], travelLaps: 'ignored legacy metadata' };
    const original = JSON.stringify(s);
    assert.deepEqual(recordedLaps(s), [{ from: 1.25, to: 2.75, index: 0, attempt }]);
    assert.equal(JSON.stringify(s), original);
  }
  assert.equal(recordedLaps({ mode: 'Outdoor', phase: 'finished', startedAt: 0, finishedAt: 100,
    attempts: [attempt], travelLaps: 'invalid' }), null);
});


test('travelLapStats is a pure current-lap summary with exact measured values and an independent motion snapshot', () => {
  const s = createSession('Outdoor', 0); setPhase(s, 'approach', 1000);
  s.motion = { movingMs: 9000, samples: 8 };
  s.travelLap.motion = { movingMs: 2000, samples: 2 };
  recordSample(s, { altitude: 100, heartRate: 120 }); recordTrace(s, 1000, { point: travelPoint(-120) });
  recordSample(s, { altitude: 102, heartRate: 140 }); recordTrace(s, 2000, { point: travelPoint(-119.9999) });
  const before = serializeSession(s), stats = travelLapStats(s, 3000);
  assert.equal(serializeSession(s), before);
  assert.equal(stats.manual, false); assert.equal(stats.duration, 2000); assert.equal(stats.gainM, 2); assert.equal(stats.lossM, 0);
  assert.equal(stats.avgHeartRate, 130); assert.equal(stats.maxHeartRate, 140);
  assert.deepEqual(stats.motion, { movingMs: 2000, samples: 2 }); assert.notEqual(stats.motion, s.travelLap.motion);
  stats.motion.samples = 100; assert.equal(s.travelLap.motion.samples, 2);
  const marked = markTravelLap(s, 3000);
  assert.deepEqual(marked.motion, { movingMs: 2000, samples: 2 }); assert.equal(marked.manual, true);
  assert.deepEqual(s.motion, { movingMs: 9000, samples: 8 }); assert.equal(s.travelLap.motion, undefined);
  assert.equal(travelLapStats(s, 3000), null);
  assert.equal(travelLapStats(s, 4000).distanceM, null);
  pauseSession(s, 5000); const paused = serializeSession(s);
  assert.equal(travelLapStats(s, 6000), null); assert.equal(serializeSession(s), paused);
  resumeSession(s, 10000);
  assert.equal(travelLapStats(s, 11000).duration, 3000);
  finishSession(s, 12000); assert.equal(travelLapStats(s, 13000), null);
});


function distanceSession(phase = 'approach') {
  const s = createSession('Outdoor', 0); s.mountain = true; setPhase(s, phase, 5000);
  return s;
}
function distanceTick(s, now, lon, limit = 100) {
  const previous = s.phaseStats[s.phase]?.distanceM || 0;
  recordTrace(s, now, { point: travelPoint(lon) });
  return markDistanceLap(s, now, limit, previous);
}

test('distance marks follow actual recordTrace threshold crossings, reset baselines and never replay unchanged readings', () => {
  const s = distanceSession();
  s.motion = { samples: 10 }; s.travelLap.motion = { samples: 3 };
  recordSample(s, { altitude: 100, heartRate: 120 });
  assert.equal(distanceTick(s, 5000, -120), null);
  assert.equal(distanceTick(s, 10000, -119.9994), null);
  const previous = s.phaseStats.approach.distanceM;
  const gpsBefore = s.phaseGpsPoint;
  const result = distanceTick(s, 15000, -119.9988);
  assert.equal(result, s.travelLaps[0]); assert.equal(result.manual, false); assert.equal(result.trigger, 'distance');
  assert.ok(result.distanceM >= 100); assert.ok(result.distanceM < 110);
  assert.equal(result.duration, 10000); assert.equal(result.avgHeartRate, 120);
  assert.deepEqual(result.motion, { samples: 3 }); assert.notEqual(result.motion, s.travelLap.motion);
  assert.equal(s.travelLap.startedAt, 15000); assert.equal(s.travelLap.stats[2], s.phaseStats.approach.distanceM);
  assert.equal(s.travelLap.motion, undefined); assert.deepEqual(s.motion, { samples: 10 });
  assert.notEqual(s.phaseGpsPoint, gpsBefore);
  const before = serializeSession(s);
  assert.equal(markDistanceLap(s, 15000, 100, previous), null);
  assert.equal(markDistanceLap(s, 15000, 200, previous), null);
  assert.equal(markDistanceLap(s, 20000, 100, 0), null);
  assert.equal(serializeSession(s), before);
  assert.equal(distanceTick(s, 20000, -119.9988), null);
  assert.equal(distanceTick(s, 25000, -119.9982), null);
  assert.ok(distanceTick(s, 30000, -119.9976));
  assert.equal(s.travelLaps.length, 2);
});

test('distance marking validates threshold and previous-distance arguments without consuming a valid crossing', () => {
  const s = distanceSession();
  distanceTick(s, 5000, -120, 5000); distanceTick(s, 10000, -119.9994, 5000);
  const previous = s.phaseStats.approach.distanceM;
  recordTrace(s, 15000, { point: travelPoint(-119.9988) });
  const before = serializeSession(s);
  assert.equal(markDistanceLap(s, 20000, 100, previous), null);
  assert.equal(serializeSession(s), before);
  for (const limit of [99, 0, -1, 100001, 100.5, '100', null, undefined, NaN, Infinity]) {
    assert.equal(markDistanceLap(s, 15000, limit, previous), null); assert.equal(serializeSession(s), before);
  }
  for (const value of [-1, NaN, Infinity, '0', undefined, s.phaseStats.approach.distanceM]) {
    assert.equal(markDistanceLap(s, 15000, 100, value), null); assert.equal(serializeSession(s), before);
  }
  assert.equal(markDistanceLap(s, 15000, 100000, previous), null);
  assert.ok(markDistanceLap(s, 15000, 100, previous)); assert.equal(s.travelLaps.length, 1);
});

test('configuration changes never close an already-passed threshold and phase changes reset distance baselines', () => {
  const s = distanceSession();
  distanceTick(s, 5000, -120, 5000); distanceTick(s, 10000, -119.9994, 5000); distanceTick(s, 15000, -119.9988, 5000);
  assert.equal(markDistanceLap(s, 15000, 100, s.phaseStats.approach.distanceM), null);
  assert.equal(distanceTick(s, 20000, -119.9982, 100), null);
  assert.equal(s.travelLaps, undefined);
  setPhase(s, 'descent', 25000);
  assert.equal(s.travelLaps.length, 1); assert.equal(s.travelLap.stats[2], 0);
  assert.equal(distanceTick(s, 25000, -120), null); assert.equal(distanceTick(s, 30000, -119.9994), null);
  const lap = distanceTick(s, 35000, -119.9988);
  assert.equal(lap.phase, 'descent'); assert.equal(lap.startedAt, 25000); assert.equal(lap.trigger, 'distance');
});

test('distance marks require fresh recorded GPS increments and exclude pauses and non-Outdoor modes', () => {
  const s = distanceSession();
  distanceTick(s, 5000, -120); distanceTick(s, 10000, -119.9994);
  pauseSession(s, 12500); const paused = serializeSession(s);
  assert.equal(markDistanceLap(s, 15000, 100, 0), null); assert.equal(serializeSession(s), paused);
  resumeSession(s, 50000);
  assert.equal(distanceTick(s, 50000, -119.9994), null);
  const result = distanceTick(s, 55000, -119.9988);
  assert.ok(result); assert.equal(result.duration, 12500); assert.equal(result.finishedAt - result.startedAt, 50000);
  assert.equal(result.manual, false); assert.equal(result.trigger, 'distance');
  for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    const other = createSession(mode, 0); setPhase(other, 'approach', 5000);
    recordTrace(other, 5000, { point: travelPoint(-120) }); recordTrace(other, 10000, { point: travelPoint(-119.9994) });
    const previous = other.phaseStats.approach.distanceM;
    recordTrace(other, 15000, { point: travelPoint(-119.9988) }); const before = serializeSession(other);
    assert.equal(markDistanceLap(other, 15000, 100, previous), null); assert.equal(serializeSession(other), before);
  }
});


test('ordinary Outdoor cannot auto-mark from stored settings when Mountain flag is missing or false', () => {
  for (const mountain of [undefined, false]) {
    const s = distanceSession();
    if (mountain === undefined) delete s.mountain;
    else s.mountain = mountain;
    s.autoLapM = 100;
    distanceTick(s, 5000, -120); distanceTick(s, 10000, -119.9994);
    const previous = s.phaseStats.approach.distanceM;
    recordTrace(s, 15000, { point: travelPoint(-119.9988) });
    const before = serializeSession(s);
    assert.ok(s.phaseStats.approach.distanceM >= 100);
    assert.equal(markDistanceLap(s, 15000, 100, previous), null); assert.equal(serializeSession(s), before);
    const manual = markTravelLap(s, 15000);
    assert.ok(manual); assert.equal(manual.manual, true); assert.equal(manual.trigger, undefined);
    setPhase(s, 'rest', 20000);
    assert.equal(s.travelLaps.length, 2); assert.equal(s.travelLaps[1].manual, false);
    assert.equal(s.travelLaps[1].trigger, undefined);
  }
});

test('enabling an interval mid-lap waits for the next bucket crossing without replay or backfill', () => {
  const s = distanceSession();
  const metresPerDegree = rangeTo(travelPoint(-120), travelPoint(-119.999)).metres / 0.001;
  const pointAt = metres => -120 + metres / metresPerDegree;
  distanceTick(s, 5000, pointAt(0), 5000);
  distanceTick(s, 10000, pointAt(55), 5000);
  distanceTick(s, 15000, pointAt(110), 5000);
  assert.ok(s.phaseStats.approach.distanceM > 109 && s.phaseStats.approach.distanceM < 111);
  assert.equal(markDistanceLap(s, 15000, 100, s.phaseStats.approach.distanceM), null);
  assert.equal(distanceTick(s, 20000, pointAt(150)), null);
  const marked = distanceTick(s, 25000, pointAt(201));
  assert.ok(marked); assert.equal(marked.trigger, 'distance'); assert.equal(marked.manual, false);
  assert.ok(marked.distanceM > 200); assert.equal(s.travelLaps.length, 1);
  const baseline = s.travelLap.stats[2]; assert.equal(baseline, s.phaseStats.approach.distanceM);
  assert.equal(markDistanceLap(s, 25000, 100, 150), null);
  assert.equal(distanceTick(s, 30000, pointAt(250)), null);
  assert.ok(distanceTick(s, 35000, pointAt(302)));
  assert.equal(s.travelLaps.length, 2);
});


function longitudeAtMetres(metres) {
  return -120 + metres / (rangeTo(travelPoint(-120), travelPoint(-119.999)).metres / 0.001);
}

test('Mountain rejects a real 60m-per-second out-and-back jump without creating a distance lap and recovers on plausible fixes', () => {
  for (const phase of ['approach', 'descent']) {
    const s = distanceSession(phase); s.traceInterval = 1;
    assert.equal(distanceTick(s, 5000, longitudeAtMetres(0)), null);
    assert.equal(distanceTick(s, 6000, longitudeAtMetres(60)), null);
    assert.equal(s.phaseGpsPoint, null); assert.equal(s.phaseGpsAt, null);
    assert.equal(distanceTick(s, 7000, longitudeAtMetres(0)), null);
    assert.equal(distanceTick(s, 8000, longitudeAtMetres(60)), null);
    assert.equal(s.phaseGpsPoint, null); assert.equal(s.phaseGpsAt, null);
    assert.equal(s.phaseStats[phase].distanceM, 0); assert.equal(s.phaseStats[phase].gpsCount, 0);
    assert.equal(s.travelLaps, undefined);
    assert.equal(s.trace.length, 4); assert.equal(s.trace[1][3], 40); assert.equal(s.trace[1].length, 5);
    assert.equal(distanceTick(s, 9000, longitudeAtMetres(0)), null);
    assert.equal(distanceTick(s, 14000, longitudeAtMetres(60)), null);
    assert.ok(distanceTick(s, 19000, longitudeAtMetres(120)));
    assert.equal(s.travelLaps.length, 1); assert.equal(s.travelLaps[0].trigger, 'distance');
  }
});

test('Mountain distance freshness is ten seconds while ordinary Outdoor keeps fifteen and small movements still accumulate', () => {
  for (const mountain of [true, false]) {
    const s = distanceSession(); s.mountain = mountain;
    distanceTick(s, 5000, longitudeAtMetres(0));
    distanceTick(s, 16000, longitudeAtMetres(50));
    assert.ok(Math.abs(s.phaseStats.approach.distanceM - (mountain ? 0 : 50)) < 0.001);
    assert.equal(s.phaseGpsAt, 16000);
    distanceTick(s, 26000, longitudeAtMetres(100));
    assert.ok(Math.abs(s.phaseStats.approach.distanceM - (mountain ? 50 : 100)) < 0.001);
  }
  const ordinary = distanceSession(); ordinary.mountain = false;
  distanceTick(ordinary, 5000, longitudeAtMetres(0)); distanceTick(ordinary, 6000, longitudeAtMetres(60));
  distanceTick(ordinary, 7000, longitudeAtMetres(0));
  assert.ok(Math.abs(ordinary.phaseStats.approach.distanceM - 120) < 0.001);
  assert.equal(ordinary.phaseStats.approach.gpsCount, 2);
  const small = distanceSession(); distanceTick(small, 5000, longitudeAtMetres(0));
  const anchor = small.phaseGpsPoint;
  distanceTick(small, 6000, longitudeAtMetres(1)); distanceTick(small, 7000, longitudeAtMetres(2));
  assert.equal(small.phaseGpsPoint, anchor); assert.equal(small.phaseGpsAt, 5000); assert.equal(small.phaseStats.approach.distanceM, 0);
  distanceTick(small, 8000, longitudeAtMetres(3.2));
  assert.ok(Math.abs(small.phaseStats.approach.distanceM - 3.2) < 0.001);
  assert.equal(small.phaseStats.approach.gpsCount, 1); assert.equal(small.phaseGpsAt, 8000);
});


function threeDSession(phase = 'approach') {
  const s = createSession('Outdoor', 0);
  s.mountain = true; s.distance3D = true; s.traceInterval = 1;
  setPhase(s, phase, 5000);
  return s;
}
function threeDTick(s, now, metres, altitude = 100, extra = {}) {
  recordTrace(s, now, { point: travelPoint(longitudeAtMetres(metres)), altitude, fixAt: now, altAt: now, ...extra });
}
const nearDistance = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.001, `${actual} != ${expected}`);

test('travelRise validates signed real height pairs, alignment, time, physical range and rate', () => {
  const a = { at: 10000, altAt: 10000, altitude: 100 };
  const b = { at: 11000, altAt: 11000, altitude: 104 };
  assert.equal(travelRise(a, b), 4); assert.equal(travelRise({ ...a, altitude: 108 }, b), -4);
  assert.equal(travelRise(a, { ...b, altitude: 100 }), 0);
  assert.equal(travelRise({ at: 0, altAt: 0, altitude: -500 }, { at: 10000, altAt: 10000, altitude: -450 }), 50);
  assert.equal(travelRise({ at: 0, altAt: 2000, altitude: 9000 }, { at: 10000, altAt: 12000, altitude: 8950 }), -50);
  for (const endpoint of [null, {}, { ...b, at: NaN }, { ...b, at: 10000 }, { ...b, at: 9999 },
    { ...b, at: 20001, altAt: 20001 }, { ...b, altAt: 10000 }, { ...b, altAt: 20001 },
    { ...b, altAt: 13001 }, { ...b, altitude: null }, { ...b, altitude: Infinity },
    { ...b, altitude: -501 }, { ...b, altitude: 9001 }, { ...b, altitude: 106 }]) {
    assert.equal(travelRise(a, endpoint), null);
  }
  assert.equal(travelRise(a, { at: 20000, altAt: 20000, altitude: 151 }), null);
});

test('enabled Mountain records real 3-4-5 travel up and down and extends descent cuts only', () => {
  for (const phase of ['approach', 'descent']) {
    const s = threeDSession(phase);
    if (phase === 'descent') assert.deepEqual(s.descentCuts[0].slice(16), [0, 0]);
    threeDTick(s, 5000, 0); assert.equal(s.phaseStats[phase].horizontalM, undefined);
    threeDTick(s, 6000, 3.000001, phase === 'approach' ? 104 : 96);
    const stats = s.phaseStats[phase];
    nearDistance(stats.distanceM, 5); nearDistance(stats.horizontalM, 3);
    assert.equal(stats.distance3DCount, 1); assert.equal(stats.gpsCount, 1);
    assert.equal(s.phaseGpsPoint.at, 6000); assert.equal(s.phaseGpsPoint.altAt, 6000);
    if (phase === 'descent') {
      assert.equal(s.descentCuts[1].length, 18);
      nearDistance(s.descentCuts[1][6], 5); nearDistance(s.descentCuts[1][16], 3);
      assert.equal(s.descentCuts[1][17], 1);
    }
  }
});

test('repeated one-second polls preserve six real 4m and 3m legs without refreshing the anchor', () => {
  const s = threeDSession();
  threeDTick(s, 5000, 0);
  for (let leg = 0; leg < 6; leg++) {
    const fixAt = 5000 + leg * 2000;
    const before = { ...s.phaseGpsPoint };
    threeDTick(s, fixAt + 1000, leg * 4, 100 + leg * 3 + 1, { fixAt, altAt: fixAt + 1000 });
    assert.deepEqual(s.phaseGpsPoint, before);
    threeDTick(s, fixAt + 2000, (leg + 1) * 4, 100 + (leg + 1) * 3);
  }
  nearDistance(s.phaseStats.approach.distanceM, 30);
  nearDistance(s.phaseStats.approach.horizontalM, 24);
  assert.equal(s.phaseStats.approach.distance3DCount, 6); assert.equal(s.phaseStats.approach.gpsCount, 6);
});

test('unusable heights or timestamps keep horizontal measurements with no fabricated pairs', () => {
  const bad = [{ altitude: undefined }, { altitude: NaN }, { altitude: -501 }, { altitude: 9001 },
    { altitude: 106 }, { altAt: undefined }, { altAt: 999 }, { altAt: 6001 }, { altAt: 5000 },
    { altAt: 3000 }, { fixAt: undefined }, { fixAt: 6001 }];
  for (const extra of bad) {
    const s = threeDSession(); threeDTick(s, 5000, 0);
    threeDTick(s, 6000, 3.000001, 104, extra);
    nearDistance(s.phaseStats.approach.distanceM, 3); nearDistance(s.phaseStats.approach.horizontalM, 3);
    assert.equal(s.phaseStats.approach.distance3DCount, 0);
  }
  const stale = threeDSession(); threeDTick(stale, 5000, 0, 100, { fixAt: 0, altAt: 0 });
  threeDTick(stale, 11000, 3.000001, 104, { fixAt: 5000, altAt: 5000 });
  nearDistance(stale.phaseStats.approach.distanceM, 3); assert.equal(stale.phaseGpsPoint.altitude, null);
  const zero = threeDSession(); threeDTick(zero, 5000, 0); threeDTick(zero, 6000, 3.000001);
  assert.equal(zero.phaseStats.approach.distance3DCount, 1);
});

test('missing heights, stationary polls and repeated invalid heights never bridge to later travel', () => {
  for (const middle of [{ metres: 0, altitude: 104 }, { metres: 1, altitude: undefined },
    { metres: 0, altitude: undefined, fixAt: 5000 }]) {
    const s = threeDSession(); threeDTick(s, 5000, 0);
    threeDTick(s, 6000, middle.metres, middle.altitude, { altitude: middle.altitude, ...(middle.fixAt ? { fixAt: middle.fixAt } : {}) });
    threeDTick(s, 7000, 3.2, 108);
    nearDistance(s.phaseStats.approach.distanceM, 3.2); assert.equal(s.phaseStats.approach.distance3DCount, 0);
  }
  const small = threeDSession(); threeDTick(small, 5000, 0);
  const anchor = small.phaseGpsPoint;
  threeDTick(small, 6000, 1, 101); threeDTick(small, 7000, 2, 102);
  assert.equal(small.phaseGpsPoint, anchor); assert.equal(small.phaseStats.approach.horizontalM, undefined);
  threeDTick(small, 8000, 3.000001, 104);
  nearDistance(small.phaseStats.approach.distanceM, 5); assert.equal(small.phaseStats.approach.distance3DCount, 1);
});

test('actual GPS intervals, wall gaps, jumps and rewinds prevent invalid 3D bridges', () => {
  const fast = threeDSession(); threeDTick(fast, 5000, 0);
  threeDTick(fast, 10000, 60, 104, { fixAt: 6000, altAt: 6000 });
  assert.equal(fast.phaseGpsPoint, null); assert.equal(fast.phaseStats.approach.gpsCount, 0);
  threeDTick(fast, 11000, 60); threeDTick(fast, 12000, 63.000001, 104);
  nearDistance(fast.phaseStats.approach.distanceM, 5);
  for (const extra of [{ fixAt: 4000, altAt: 4000 }, { fixAt: 5000, altAt: 6000 }]) {
    const s = threeDSession(); threeDTick(s, 5000, 0); threeDTick(s, 6000, 3.2, 104, extra);
    assert.equal(s.phaseGpsPoint, null); assert.equal(s.phaseStats.approach.gpsCount, 0);
  }
  const gap = threeDSession(); threeDTick(gap, 5000, 0);
  threeDTick(gap, 16000, 3.2, 104, { fixAt: 15000, altAt: 15000 });
  assert.equal(gap.phaseStats.approach.gpsCount, 0);
  threeDTick(gap, 17000, 6.400001, 108);
  nearDistance(gap.phaseStats.approach.distanceM, Math.hypot(3.200001, 4));
});

test('pause, restore, phase and manual lap boundaries preserve only valid distance continuity', () => {
  let s = threeDSession(); threeDTick(s, 5000, 0); threeDTick(s, 6000, 4, 103);
  const first = markTravelLap(s, 6500); nearDistance(first.distanceM, 5);
  assert.equal(first.horizontalM, undefined); assert.equal(s.travelLap.stats.length, 7);
  s = restoreSession(serializeSession(s));
  threeDTick(s, 7000, 8, 106); nearDistance(s.phaseStats.approach.distanceM, 10);
  pauseSession(s, 8000); resumeSession(s, 12000);
  threeDTick(s, 13000, 12, 110); nearDistance(s.phaseStats.approach.distanceM, 10);
  threeDTick(s, 14000, 16, 113); nearDistance(s.phaseStats.approach.distanceM, 15);
  setPhase(s, 'descent', 15000); assert.deepEqual(s.descentCuts[0].slice(16), [0, 0]);
  threeDTick(s, 16000, 20, 113); threeDTick(s, 17000, 24, 110);
  nearDistance(s.phaseStats.descent.distanceM, 5);
  finishSession(s, 18000);
  nearDistance(s.travelLaps.reduce((total, lap) => total + lap.distanceM, 0), 20);
  assert.deepEqual(restoreSession(serializeSession(s)).descentCuts, s.descentCuts);
});

test('distance-triggered laps use corrected authoritative totals with the same compact lap layout', () => {
  const s = threeDSession(); threeDTick(s, 5000, 0);
  threeDTick(s, 15000, 80, 140);
  const previous = s.phaseStats.approach.distanceM;
  threeDTick(s, 20000, 95, 140);
  const lap = markDistanceLap(s, 20000, 100, previous);
  assert.ok(lap); assert.equal(lap.trigger, 'distance'); assert.equal(lap.manual, false);
  nearDistance(lap.distanceM, Math.hypot(80, 40) + 15);
  nearDistance(s.phaseStats.approach.horizontalM, 95);
  assert.equal(s.travelLap.stats.length, 7); assert.equal(lap.distance3DCount, undefined);
});

test('Off, non-Mountain and non-travel phases retain legacy distances and metadata shapes', () => {
  for (const options of [{ mountain: false, distance3D: true }, { mountain: true }, { mountain: true, distance3D: false }]) {
    const s = threeDSession('descent'); Object.assign(s, options);
    if (!Object.hasOwn(options, 'distance3D')) delete s.distance3D;
    setPhase(s, 'rest', 5500); setPhase(s, 'descent', 6000);
    threeDTick(s, 6000, 0); threeDTick(s, 7000, 4, 103);
    nearDistance(s.phaseStats.descent.distanceM, 4);
    assert.equal(s.phaseStats.descent.horizontalM, undefined); assert.equal(s.phaseStats.descent.distance3DCount, undefined);
    assert.equal(s.phaseGpsPoint.at, undefined); assert.equal(s.descentCuts[0].length, 16);
  }
  for (const mode of ['Indoor', 'Boulder']) {
    const s = createSession(mode, 0); s.mountain = true; s.distance3D = true;
    threeDTick(s, 5000, 0); threeDTick(s, 6000, 4, 103);
    nearDistance(s.phaseStats.rest.distanceM, 4); assert.equal(s.phaseStats.rest.horizontalM, undefined);
  }
  const s = threeDSession(); setPhase(s, 'rest', 6000);
  threeDTick(s, 7000, 0); threeDTick(s, 8000, 4, 103);
  nearDistance(s.phaseStats.rest.distanceM, 4); assert.equal(s.phaseGpsPoint.at, undefined);
});


test('stale, future and rewound sensor anchors cannot seed a later corrected leg', () => {
  for (const extra of [{ fixAt: 6001 }, { altAt: 6001 }, { altAt: 4999 }]) {
    const s = threeDSession(); threeDTick(s, 5000, 0);
    threeDTick(s, 6000, 4, 103, extra);
    assert.equal(s.phaseGpsPoint.altitude, null);
    const before = s.phaseStats.approach.distanceM;
    threeDTick(s, 7000, 8, 106);
    nearDistance(s.phaseStats.approach.distanceM - before, 4);
    assert.equal(s.phaseStats.approach.distance3DCount, 0);
  }
  const stale = threeDSession();
  threeDTick(stale, 10000, 0, 100, { fixAt: 4000, altAt: 10000 });
  assert.equal(stale.phaseGpsPoint.at, null); assert.equal(stale.phaseGpsPoint.altitude, null);
  threeDTick(stale, 11000, 4, 103);
  nearDistance(stale.phaseStats.approach.distanceM, 4);
  assert.equal(stale.phaseStats.approach.distance3DCount, 0);
});

test('18-column descent checkpoints remain bounded and thin with trace without changing lap schemas', () => {
  const s = threeDSession('descent');
  for (let i = 0; i < 500; i++) {
    threeDTick(s, 5000 + i * 5000, i * 4, 100);
    assert.ok(s.trace.length <= 240); assert.ok(s.descentCuts.length <= 241);
  }
  assert.deepEqual(s.descentCuts[0].slice(16), [0, 0]);
  assert.ok(s.descentCuts.every(row => row.length === 18));
  assert.deepEqual(s.descentCuts.slice(1).map(row => row[0]),
    s.trace.filter(row => row[0] > 5).map(row => s.startedAt + row[0] * 1000));
  nearDistance(s.phaseStats.descent.horizontalM, 499 * 4);
  assert.equal(s.phaseStats.descent.distance3DCount, 499);
});


test('3D capture rejects fresh pre-start, previous-phase and pre-resume sensors independently', () => {
  for (const context of ['start', 'phase', 'resume']) {
    for (const sensor of ['fixAt', 'altAt', 'both']) {
      let s, boundary;
      if (context === 'start') {
        s = createSession('Outdoor', 5000); s.mountain = true; s.distance3D = true;
        setPhase(s, 'approach', 5000); boundary = 5000;
      } else {
        s = threeDSession();
        if (context === 'phase') { setPhase(s, 'descent', 10000); boundary = 10000; }
        else { pauseSession(s, 7000); resumeSession(s, 12000); boundary = 12000; }
      }
      const fixAt = sensor === 'altAt' ? boundary : boundary - 1000;
      const altAt = sensor === 'fixAt' ? boundary : boundary - 1000;
      const lap = s.travelLap, lapCount = (s.travelLaps || []).length;
      threeDTick(s, boundary, 0, 100, { fixAt, altAt });
      assert.equal(s.phaseGpsPoint.at, fixAt); assert.equal(s.phaseGpsPoint.altAt, altAt);
      assert.equal(s.phaseGpsPoint.altitude, null);
      threeDTick(s, boundary + 1000, 4, 103);
      nearDistance(s.phaseStats[s.phase].distanceM, 4);
      nearDistance(s.phaseStats[s.phase].horizontalM, 4);
      assert.equal(s.phaseStats[s.phase].distance3DCount, 0);
      threeDTick(s, boundary + 2000, 8, 106);
      nearDistance(s.phaseStats[s.phase].distanceM, 9);
      assert.equal(s.phaseStats[s.phase].distance3DCount, 1);
      assert.equal(s.travelLap, lap); assert.equal((s.travelLaps || []).length, lapCount);
    }
  }
});


test('detected fall confirmations are capped independently from editable totals and survive recovery', () => {
  for (const [mode, discipline] of [['Indoor', 'lead'], ['Outdoor', 'rock']]) {
    let s = createSession(mode, 0, { discipline }); startAttempt(s, 1000);
    recordSample(s, { fallM: 7 }); // Legacy untimed summaries remain independent.
    for (let index = 0; index < 14; index++) recordSample(s, { at: 2000 + index * 1000, fallM: index + 1 });
    assert.equal(s.current.falls, 15); assert.equal(s.current.maxFallM, 14);
    assert.equal(s.current.fallEvents.length, 12);
    assert.deepEqual(detectedFalls(s, s.current), []);
    finishAttempt(s, 17000); finishSession(s, 18000);
    s = restoreSession(serializeSession(s));
    const before = serializeSession(s), events = detectedFalls(s, s.attempts[0]);
    assert.equal(events.length, 12);
    assert.deepEqual(events[0], { at: 2000, metres: 1 });
    assert.deepEqual(events[11], { at: 13000, metres: 12 });
    events[0].metres = 99; events.push({ at: 0, metres: 0 });
    assert.equal(serializeSession(s), before);
    updateAttempt(s, 0, { falls: 0, maxFallM: null });
    assert.equal(detectedFalls(s, s.attempts[0]).length, 12);
    delete s.attempts[0].fallEvents;
    assert.deepEqual(detectedFalls(s, s.attempts[0]), []);
  }
});

test('timed fall recording is limited to lead Indoor and rock Outdoor and active new samples', () => {
  for (const [mode, discipline] of [['Indoor', 'top-rope'], ['Indoor', 'boulder'], ['Boulder', 'boulder'], ['Outdoor', 'ice']]) {
    const s = createSession(mode, 0, { discipline }); startAttempt(s, 1000);
    recordSample(s, { fallM: 3, at: 2000 }); finishAttempt(s, 3000);
    assert.equal(s.attempts[0].falls, 1);
    assert.equal(s.attempts[0].fallEvents, undefined);
    assert.deepEqual(detectedFalls(s, s.attempts[0]), []);
  }
  let s = createSession('Indoor', 0, { discipline: 'lead' }); startAttempt(s, 1000);
  for (const at of [undefined, null, NaN, Infinity, '2000', 2000.5, 999]) recordSample(s, { at, fallM: 3 });
  assert.equal(s.current.fallEvents, undefined);
  recordSample(s, { at: 2000, fallM: 3 });
  recordSample(s, { at: 2000, fallM: 4 });
  recordSample(s, { at: 1500, fallM: 4 });
  pauseSession(s, 3000); recordSample(s, { at: 3500, fallM: 9 });
  s = restoreSession(serializeSession(s)); resumeSession(s, 6000);
  for (const at of [4000, 3000]) recordSample(s, { at, fallM: 9 });
  recordSample(s, { at: 7000, fallM: 5 }); finishAttempt(s, 8000);
  assert.deepEqual(detectedFalls(s, s.attempts[0]), [{ at: 2000, metres: 3 }, { at: 7000, metres: 5 }]);
  assert.equal(detectedFalls(s, s.attempts[0])[1].at - s.attempts[0].startedAt, 6000);
});

test('damaged optional fall events and pause rows never break recording or produce a partial list', () => {
  const s = createSession('Outdoor', 0, { discipline: 'rock' }); startAttempt(s, 1000);
  for (const rows of [null, {}, 'bad', [null], [[2000]], [[2000, 3, 4]], [[2000, 0]], [[2000, Infinity]],
    [[NaN, 3]], [[2000.5, 3]], [[999, 3]], [[9000, 3]], [[2000, 3], [2000, 4]],
    [[3000, 3], [2000, 4]], new Array(1), [[2000, ,]], Array.from({ length: 13 }, (_, i) => [2000 + i, 3])]) {
    s.current.fallEvents = rows;
    const attempt = { ...s.current, finishedAt: 8000 };
    assert.deepEqual(detectedFalls(s, attempt), []);
    assert.doesNotThrow(() => recordSample(s, { at: 10000, fallM: 3 }));
  }
  s.pauses = [null, {}, [], [NaN, 5000], [3000, 6000]];
  s.current.fallEvents = [[2000, 3], [4000, 4]];
  assert.deepEqual(detectedFalls(s, { ...s.current, finishedAt: 8000 }), []);
  s.current.fallEvents = [[2000, 3], [6000, 4]];
  assert.deepEqual(detectedFalls(s, { ...s.current, finishedAt: 8000 }), [{ at: 2000, metres: 3 }, { at: 6000, metres: 4 }]);
  assert.deepEqual(detectedFalls(null, null), []);
  assert.deepEqual(detectedFalls(s, {}), []);
});

test('long traces retain brief peaks with original times, source, phases and height extrema', () => {
  const s = createSession('Outdoor', 0);
  for (let second = 0; second <= 28800; second++) {
    const peak = second === 3021;
    const sample = { heartRate: peak ? 185 : 120, hrSource: peak ? 'strap' : 'watch',
      altitude: second === 5 ? 420 : second === 15 ? -10 : 12 };
    recordSample(s, sample);
    recordTrace(s, second * 1000, sample);
  }
  assert.ok(s.trace.length <= 240);
  const i = s.trace.findIndex(row => row[1] === 185);
  assert.deepEqual(s.trace[i], [3021, 185, 12, null, null]);
  assert.equal(s.traceHrSources[i], 'strap');
  assert.equal(s.tracePhases[i], 'rest');
  assert.deepEqual(s.trace.filter(row => row[2] !== 12).map(row => row[0]), [5, 15]);
});
