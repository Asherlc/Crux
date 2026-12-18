import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, startAttempt, finishAttempt, finishSession, setPhase, pauseSession, resumeSession, recordSample, recordTrace, getTotals, updateAttempt, removeAttempt, serializeSession, restoreSession } from '../common/session.js';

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
