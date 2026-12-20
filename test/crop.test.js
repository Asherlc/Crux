import test from 'node:test';
import assert from 'node:assert/strict';
import { Decoder, Stream } from '@garmin/fitsdk';
import { encodeSession, encodeGPX } from '../common/fit.js';
import { createSession, setPhase, recordSample, recordTrace, markTravelLap, pauseSession, resumeSession, finishSession } from '../common/session.js';
import { loadDays } from '../common/load.js';
import { cropBounds, cropSession } from '../common/crop.js';

const start = Date.UTC(2026, 2, 1, 12);
const ranges = [100, 120, 140, 160, 180, 200];

function outdoor({ pause = false, zones = true, finishOffset = 40000 } = {}) {
  const session = createSession('Outdoor', start, { discipline: 'rock' });
  session.gps = { start: { lat: 40, lon: -120 }, startAt: start + 23000, pins: [] };
  if (zones) { session.hrZones = { range: ranges.slice(), ms: [0, 0, 0, 0, 0] }; session.hrZoneSource = 'device'; session.hrCoverageMs = 0; }
  setPhase(session, 'descent', start + 10000);
  const sample = (offset, point, zoneMs, coverage, calories) => {
    recordSample(session, { heartRate: 100 + offset / 1000, altitude: offset / 1000 });
    if (zones) {
      session.hrZones.ms = zoneMs;
      session.hrCoverageMs = coverage;
    }
    if (calories !== null) session.calorieDelta = calories;
    recordTrace(session, start + offset, { heartRate: 100 + offset / 1000, altitude: offset / 1000, point });
  };
  session.gps.pins = [{ lat: 40.0001, lon: -120, at: start + 14000, name: 'Early' }];
  sample(15000, { lat: 40.0001, lon: -120 }, [1000, 0, 0, 0, 0], 1000, 5);
  sample(20000, { lat: 40.0002, lon: -120 }, [2000, 1000, 0, 0, 0], 3000, 10);
  // This pin arrives between retained trace checkpoints and is timestamped.
  session.gps.pins.push({ lat: 40.0003, lon: -120, at: start + 24000, id: start + 90000, name: 'Middle' });
  session.gps.pins.push({ lat: 40.00035, lon: -120, id: start + 22000, name: 'Untimed slot' });
  session.gps.pins.push({ lat: 40.0004, lon: -120, at: start + 22000, name: 'Timed later slot' });
  session.waypointVisits = [{ course: 'Ridge', name: 'Water', at: start + 18000, durationMs: 10000 },
    { course: 'Ridge', name: 'Later', at: start + 25000, durationMs: 1000 }];
  sample(25000, { lat: 40.0003, lon: -120 }, [3000, 2000, 0, 0, 0], 6000, 12);
  session.gps.pins.push({ lat: 40.0004, lon: -120, id: start + 29000, name: 'Untimed later' });
  if (pause) {
    pauseSession(session, start + 27000);
    resumeSession(session, start + 32000);
  } else {
    sample(30000, { lat: 40.0004, lon: -120 }, [6000, 4000, 0, 0, 0], 10000, 20);
  }
  if (finishOffset > 32000) sample(finishOffset, { lat: 40.0005, lon: -120 }, [8000, 5000, 0, 0, 0], 13000, 25);
  finishSession(session, start + finishOffset);
  // The session owner records active phase duration, excluding pauses.
  session.durations.descent = finishOffset - 10000 - session.pausedMs;
  session.recovery = { startedAt: start, samples: [[start + finishOffset, 80]] };
  session.nativeWorkout = { duration: 'later' };
  session.pressure = { hPa: 900, lastAt: start + finishOffset };
  session.pressureAlert = true;
  session.activityAlerts = { intervals: { distanceM: { index: 7 } } };
  return session;
}

test('crop bounds and session use the latest checkpoint, trim GPS and visits, and do not mutate source', () => {
  const session = outdoor();
  assert.deepEqual(cropBounds(session), { start: start + 10000, end: start + 40000 });
  assert.equal(session.descentCuts.at(-1)[0], session.finishedAt, 'a watch checkpoint exactly at finish is valid');
  const before = JSON.stringify(session);
  const cropped = cropSession(session, start + 24000);
  assert.equal(JSON.stringify(session), before);
  assert.equal(cropped.finishedAt, start + 24000);
  assert.equal(cropped.phaseStartedAt, start + 24000);
  assert.equal(cropped.durations.descent, 14000);
  assert.deepEqual(cropped.hrZones.ms, [2000, 1000, 0, 0, 0]);
  assert.equal(cropped.hrCoverageMs, 3000);
  assert.equal(cropped.calorieDelta, 10);
  assert.equal(cropped.hrCount, 2);
  assert.equal(cropped.hrSum, 235);
  assert.equal(cropped.trace.length, 2);
  assert.deepEqual(cropped.tracePhases, ['descent', 'descent']);
  assert.equal(cropped.gps.pins.length, 4, 'timestamped pins after the checkpoint retain their original slots');
  assert.equal(cropped.gps.pins[1].name, 'Middle');
  assert.equal(cropped.gps.pins[2], null);
  assert.equal(cropped.gps.pins[3].name, 'Timed later slot');
  assert.equal(cropped.gps.startAt, start + 23000);
  assert.equal(cropped.waypointVisits[0].durationMs, 6000);
  assert.equal(cropped.waypointVisits.length, 1);
  for (const key of ['descentCuts', 'recovery', 'nativeWorkout', 'pressure', 'pressureAlert', 'activityAlerts']) assert.equal(key in cropped, false);

  const removedStart = cropSession(session, start + 20000);
  assert.equal(removedStart.gps.start, undefined);
  assert.equal(removedStart.gps.startAt, undefined);
  assert.equal(removedStart.gps.pins.length, 1);
  assert.equal(removedStart.gps.pins[0].name, 'Early');
  const priorTrailhead = outdoor(); delete priorTrailhead.gps.startAt;
  assert.deepEqual(cropSession(priorTrailhead, start + 20000).gps.start, priorTrailhead.gps.start);
});

test('cropped session remains valid for real FIT and GPX export', () => {
  const cropped = cropSession(outdoor(), start + 24000);
  const decoder = new Decoder(Stream.fromByteArray(encodeSession(cropped)));
  assert.equal(decoder.isFIT(), true);
  assert.equal(decoder.checkIntegrity(), true);
  const decoded = decoder.read();
  assert.deepEqual(decoded.errors, []);
  assert.equal(decoded.messages.sessionMesgs[0].timestamp.getTime(), start + 24000);
  assert.ok(decoded.messages.recordMesgs.every(row => row.timestamp.getTime() <= start + 24000));
  const gpx = encodeGPX(cropped);
  assert.equal((gpx.match(/<trkpt /g) || []).length, 2);
  assert.equal((gpx.match(/<wpt /g) || []).length, 4);
  assert.ok(!gpx.includes(new Date(start + 25000).toISOString()));
});

test('cut inside a pause clips the interval and removes only later active descent', () => {
  const session = outdoor({ pause: true, finishOffset: 40000 });
  session.pauses = [[start + 27000, start + 32000]];
  session.pausedMs = 5000;
  session.durations.descent = 25000;
  const cropped = cropSession(session, start + 29000);
  assert.deepEqual(cropped.pauses, [[start + 27000, start + 29000]]);
  assert.equal(cropped.pausedMs, 2000);
  assert.equal(cropped.durations.descent, 17000);
  assert.equal(cropped.finishedAt, start + 29000);
});

test('unknown checkpoint zones stay missing and zero measurements stay distinct', () => {
  const noZones = outdoor({ zones: false });
  // First checkpoint has no zone data; later samples must not leak it backward.
  noZones.hrZones = { range: ranges.slice(), ms: [500, 0, 0, 0, 0] };
  noZones.hrZoneSource = 'device'; noZones.hrCoverageMs = 500;
  const missing = cropSession(noZones, start + 10000);
  assert.equal(missing.hrZones, undefined);
  assert.equal(missing.hrZoneSource, undefined);
  assert.equal(missing.hrCoverageMs, undefined);

  const zero = outdoor();
  zero.descentCuts[0][12] = [0, 0, 0, 0, 0]; zero.descentCuts[0][13] = 1000;
  const measured = cropSession(zero, start + 10000);
  assert.deepEqual(measured.hrZones.ms, [0, 0, 0, 0, 0]);
  assert.equal(measured.hrCoverageMs, 1000);
});

test('legacy, invalid, out-of-bounds and mismatched pause records cannot be cropped', () => {
  const session = outdoor();
  assert.equal(cropBounds({ ...session, descentCuts: undefined }), null);
  assert.equal(cropBounds({ ...session, mode: 'Boulder' }), null);
  assert.equal(cropBounds({ ...session, descentCuts: [[...session.descentCuts[0].slice(0, 4)]] }), null);
  assert.equal(cropBounds({ ...session, durations: { ...session.durations, descent: 1 } }), null);
  assert.equal(cropBounds({ ...session, current: {} }), null);
  const zeroRange = { ...session, descentCuts: [session.descentCuts[0].map((value, index) => index ? value : session.finishedAt)] };
  assert.equal(cropBounds(zeroRange), null, 'descent start must precede the original finish');
  assert.throws(() => cropSession(session, start + 9000));
  assert.throws(() => cropSession(session, start + 40000));
  assert.throws(() => cropSession(session, start + 24000.5));
  assert.equal(cropBounds({ ...session, pausedMs: 1000, pauses: [] }), null);
  assert.equal(cropBounds({ ...session, pausedMs: 0, pauses: [[start + 20000, start + 21000]] }), null);
});


test('crop keeps HR source slots aligned, sanitized and detached without creating legacy labels', () => {
  const s = outdoor();
  s.traceHrSources = s.trace.map((_, index) => index % 2 ? 'watch' : 'strap');
  const original = JSON.stringify(s);
  const cropped = cropSession(s, start + 24000);
  assert.deepEqual(cropped.traceHrSources, ['strap', 'watch']);
  assert.equal(cropped.traceHrSources.length, cropped.trace.length);
  assert.equal(cropped.traceHrSources.length, cropped.tracePhases.length);
  assert.equal(JSON.stringify(s), original);
  assert.deepEqual(encodeSession(cropped), encodeSession({ ...cropped, traceHrSources: undefined }));
  assert.equal(encodeGPX(cropped), encodeGPX({ ...cropped, traceHrSources: undefined }));
  cropped.traceHrSources[0] = null;
  assert.equal(s.traceHrSources[0], 'strap');
  s.trace[1][1] = null;
  assert.deepEqual(cropSession(s, start + 24000).traceHrSources, ['strap', null]);
  s.traceHrSources = s.trace.map((_, index) => index ? 'watch' : { address: 'PRIVATE' });
  assert.deepEqual(cropSession(s, start + 24000).traceHrSources, [null, null]);
  s.traceHrSources = [{ address: 'PRIVATE' }];
  assert.deepEqual(cropSession(s, start + 24000).traceHrSources, [null, null]);
  for (const source of [undefined, null, 'PRIVATE', { name: 'PRIVATE' }]) {
    s.traceHrSources = source;
    assert.equal(cropSession(s, start + 24000).traceHrSources, undefined);
  }
  const legacy = outdoor();
  assert.equal(cropSession(legacy, start + 24000).traceHrSources, undefined);
});

test('crop discards malformed rows and their source labels without shifting later labels', () => {
  const s = outdoor();
  s.trace.unshift(null);
  s.tracePhases.unshift(null);
  s.traceHrSources = ['strap', 'watch', 'strap', 'watch', 'strap', 'watch'];
  const cropped = cropSession(s, start + 24000);
  assert.deepEqual(cropped.traceHrSources, ['watch', 'strap']);
  assert.deepEqual(cropped.trace.map(row => row[0]), [15, 20]);
});

function descentLap(from, to, patch = {}) {
  return { phase: 'descent', startedAt: start + from, finishedAt: start + to, duration: to - from,
    manual: true, distanceM: 120, gainM: 12, lossM: 30, avgHeartRate: 125, maxHeartRate: 140, ...patch };
}

test('crop preserves completed travel, removes later laps and clears straddling measurements without mutation', () => {
  const s = outdoor();
  s.travelLaps = [descentLap(10000, 15000), descentLap(15000, 30000), descentLap(30000, 40000)];
  s.travelLap = { phase: 'descent' };
  const before = JSON.stringify(s);
  const cut = cropSession(s, start + 24000);
  assert.equal(JSON.stringify(s), before);
  assert.equal(cut.travelLap, undefined);
  assert.equal(cut.travelLaps.length, 2);
  assert.deepEqual(cut.travelLaps[0], s.travelLaps[0]);
  assert.notEqual(cut.travelLaps[0], s.travelLaps[0]);
  assert.deepEqual(cut.travelLaps[1], descentLap(15000, 24000, { manual: false, distanceM: null, gainM: null,
    lossM: null, avgHeartRate: null, maxHeartRate: null }));
  const decoder = new Decoder(Stream.fromByteArray(encodeSession(cut)));
  assert.equal(decoder.checkIntegrity(), true);
  const result = decoder.read(); assert.deepEqual(result.errors, []);
  assert.equal(result.messages.lapMesgs.at(-1).totalTimerTime, 9);
  assert.equal(result.messages.lapMesgs.at(-1).totalDistance, undefined);
  assert.equal(result.messages.lapMesgs.at(-1).avgHeartRate, undefined);
  assert.equal(result.messages.lapMesgs.at(-1).lapTrigger, 'sessionEnd');
  assert.equal(result.messages.sessionMesgs[0].totalAscent, 0);
});

test('crop shortens travel across pauses and drops zero-active tails and later laps', () => {
  const s = outdoor({ pause: true });
  s.travelLaps = [descentLap(10000, 20000), descentLap(20000, 40000, { duration: 15000 })];
  const cut = cropSession(s, start + 29000);
  assert.equal(cut.travelLaps[1].duration, 7000);
  assert.equal(cut.travelLaps[1].finishedAt, start + 29000);
  assert.equal(cut.travelLaps[1].manual, false);
  const decoder = new Decoder(Stream.fromByteArray(encodeSession(cut)));
  assert.equal(decoder.checkIntegrity(), true);
  const decoded = decoder.read();
  assert.deepEqual(decoded.errors, []);
  assert.equal(decoded.messages.lapMesgs.at(-1).totalElapsedTime, 9);
  assert.equal(decoded.messages.lapMesgs.at(-1).totalTimerTime, 7);
  s.travelLaps = [descentLap(10000, 27000), descentLap(27000, 40000, { duration: 8000 })];
  assert.equal(cropSession(s, start + 29000).travelLaps.length, 1);
  assert.equal(cropSession(s, start + 27000).travelLaps.length, 1);
});


test('crop rejects malformed recorded travel without a null dereference or mutation', () => {
  for (const laps of [null, [null], [descentLap(10000, 20000), descentLap(19000, 40000)]]) {
    const s = outdoor(); s.travelLaps = laps;
    const before = JSON.stringify(s);
    assert.throws(() => cropSession(s, start + 24000), /Invalid recorded travel laps/);
    assert.equal(JSON.stringify(s), before);
  }
});


function dayOutdoor() {
  const midnight = new Date(2026, 2, 2).getTime();
  const offset = midnight - 20000 - start;
  const s = JSON.parse(JSON.stringify(outdoor()), (_, value) =>
    typeof value === 'number' && value >= start && value <= start + 40000 ? value + offset : value);
  s.hrDays = [[s.startedAt + 11000, 0, 0, 0, 0, 0, 0], [midnight, 3000, 2000, 1000, 0, 0, 0]];
  return s;
}

test('crop retains complete measured day references strictly before its chosen totals checkpoint without mutation', () => {
  const s = dayOutdoor(), before = structuredClone(s);
  assert.equal(loadDays(s).length, 2); assert.ok(!loadDays(s)[0].fallback);
  const cutAtMidnight = cropSession(s, s.startedAt + 24000);
  assert.deepEqual(cutAtMidnight.hrDays, [s.hrDays[0]]);
  assert.equal(cutAtMidnight.hrCoverageMs, 3000);
  assert.equal(loadDays(cutAtMidnight).length, 1); assert.ok(!loadDays(cutAtMidnight)[0].fallback);
  const after = cropSession(s, s.startedAt + 29000);
  assert.deepEqual(after.hrDays, s.hrDays);
  assert.equal(after.hrCoverageMs, 6000);
  assert.deepEqual(loadDays(after).map(day => day.coverageMs), [3000, 3000]);
  assert.notEqual(after.hrDays, s.hrDays); assert.notEqual(after.hrDays[0], s.hrDays[0]);
  after.hrDays[0][0]++;
  assert.deepEqual(s, before);
  assert.equal(cropSession(s, s.startedAt + 10000).hrDays, undefined);
});

test('crop omits all damaged day references including invalid earlier rows and future tails instead of partial salvage', () => {
  for (const damage of [s => s.hrDays[0][1] = 1, s => s.hrDays[0][2] = NaN,
    s => s.hrDays[0] = null, s => s.hrDays[0].pop(), s => delete s.hrDays[0][3],
    s => s.hrDays[1][0] = s.finishedAt, s => s.hrDays[1][1] = 14000,
    s => s.hrDays.push([s.finishedAt + 1000, 13000, 8000, 5000, 0, 0, 0]),
    s => s.hrDays.push([s.startedAt + 30000, 6000, 3000, NaN, 0, 0, 0]),
    s => s.hrDays.push(null), s => s.hrDays = Array(367).fill(s.hrDays[0]), s => s.hrDays = []]) {
    const s = dayOutdoor(); damage(s); const before = structuredClone(s);
    const cropped = cropSession(s, s.startedAt + 24000);
    assert.equal(Object.hasOwn(cropped, 'hrDays'), false);
    assert.equal(loadDays(cropped)[0].fallback, true);
    assert.deepEqual(s, before);
  }
});

test('crop omits day references with missing checkpoint coverage or zones and keeps legacy omission unchanged', () => {
  const s = dayOutdoor(); s.descentCuts.forEach(row => { row[13] = null; });
  const cropped = cropSession(s, s.startedAt + 16000);
  assert.equal(cropped.hrCoverageMs, undefined); assert.equal(cropped.hrDays, undefined);
  const noZones = outdoor({ zones: false }); noZones.hrDays = [[noZones.startedAt, 0, 0, 0, 0, 0, 0]];
  assert.equal(cropSession(noZones, noZones.startedAt + 24000).hrDays, undefined);
  const legacy = outdoor();
  assert.equal(Object.hasOwn(cropSession(legacy, legacy.startedAt + 24000), 'hrDays'), false);
});


test('cropping removes aggregate and partial motion and distance triggers while preserving complete laps independently', () => {
  const s = outdoor(); s.motion = { movingMs: 30000, samples: 30 };
  s.travelLaps = [descentLap(10000, 15000, { motion: { movingMs: 4000, samples: 4 }, manual: false, trigger: 'distance' }),
    descentLap(15000, 40000, { motion: { movingMs: 20000, samples: 20 }, manual: false, trigger: 'distance' })];
  const before = structuredClone(s), result = cropSession(s, start + 24000);
  assert.equal(result.motion, undefined); assert.equal(result.travelLap, undefined);
  assert.deepEqual(result.travelLaps[0], s.travelLaps[0]);
  assert.notEqual(result.travelLaps[0].motion, s.travelLaps[0].motion);
  assert.equal(result.travelLaps[0].trigger, 'distance');
  assert.equal(result.travelLaps[1].motion, undefined); assert.equal(result.travelLaps[1].trigger, undefined);
  assert.equal(result.travelLaps[1].manual, false); assert.equal(result.travelLaps[1].distanceM, null);
  result.travelLaps[0].motion.samples = 99;
  assert.deepEqual(s, before);
  const decoded = new Decoder(Stream.fromByteArray(encodeSession(result))).read();
  assert.deepEqual(decoded.errors, []);
  assert.equal(decoded.messages.lapMesgs.find(lap => lap.totalDistance === 120).lapTrigger, 'distance');
  assert.equal(decoded.messages.lapMesgs.at(-1).lapTrigger, 'sessionEnd');
});

function mountain3D() {
  const session = createSession('Outdoor', start, { discipline: 'rock' });
  session.mountain = true;
  session.distance3D = true;
  const sample = (seconds, altitude, longitude) => {
    const at = start + seconds * 1000;
    recordSample(session, { heartRate: 120, altitude });
    recordTrace(session, at, { heartRate: 120, altitude, altAt: at, fixAt: at, point: { lat: 40, lon: longitude } });
  };
  setPhase(session, 'approach', start + 1000);
  sample(1, 100, -120);
  sample(6, 104, -119.9999);
  sample(11, 104, -119.9998);
  markTravelLap(session, start + 12000);
  setPhase(session, 'rest', start + 13000);
  setPhase(session, 'descent', start + 15000);
  sample(16, 110, -119.9998);
  sample(21, 106, -119.9997);
  sample(26, null, -119.9996);
  sample(31, 104, -119.9995);
  sample(36, 104, -119.9994);
  session.motion = { movingMs: 20000 };
  session.travelLap.motion = { movingMs: 15000 };
  finishSession(session, start + 40000);
  return session;
}

test('real Mountain 3D crop restores measured checkpoint totals and exports without trace inference', () => {
  const session = mountain3D();
  assert.ok(session.descentCuts.every(row => row.length === 18));
  assert.equal(session.phaseStats.descent.gpsCount, 4);
  assert.equal(session.phaseStats.descent.distance3DCount, 2, 'zero rise is a measured pair');
  assert.ok(session.phaseStats.descent.distanceM > session.phaseStats.descent.horizontalM);
  const before = JSON.stringify(session);
  const checkpoint = session.descentCuts.find(row => row[0] === start + 26000);
  const cropped = cropSession(session, start + 28000);
  assert.equal(JSON.stringify(session), before);
  assert.equal(cropped.phaseStats.descent.distanceM, checkpoint[6]);
  assert.equal(cropped.phaseStats.descent.horizontalM, checkpoint[16]);
  assert.equal(cropped.phaseStats.descent.distance3DCount, 1);
  assert.equal(cropped.phaseStats.descent.gpsCount, 2);
  assert.deepEqual(cropped.phaseStats.approach, session.phaseStats.approach);
  assert.deepEqual(cropped.travelLaps[0], session.travelLaps[0]);
  assert.equal(cropped.motion, undefined);
  assert.equal(cropped.travelLaps.at(-1).motion, undefined);
  assert.equal(cropped.travelLaps.at(-1).distanceM, null);
  const withoutTrace = { ...cropped, trace: [], tracePhases: [] };
  const decoder = new Decoder(Stream.fromByteArray(encodeSession(withoutTrace)));
  assert.equal(decoder.checkIntegrity(), true);
  const { messages, errors } = decoder.read();
  assert.deepEqual(errors, []);
  const distance = cropped.phaseStats.approach.distanceM + cropped.phaseStats.descent.distanceM;
  assert.ok(Math.abs(messages.sessionMesgs[0].totalDistance - distance) < 0.01);
  const marked = messages.lapMesgs.find(lap => lap.timestamp.getTime() === start + 12000);
  assert.ok(Math.abs(marked.totalDistance - cropped.travelLaps[0].distanceM) < 0.01);
  assert.equal(marked.lapTrigger, 'manual');
  assert.equal(messages.lapMesgs.at(-1).totalDistance, undefined);
  assert.equal(encodeGPX(cropped), encodeGPX({ ...cropped, distance3D: false }));
});

test('enabled Mountain descent with no recorded GPS legs still crops without optional measured fields', () => {
  const session = mountain3D();
  const cropped = cropSession(session, start + 17000);
  assert.equal(cropped.phaseStats.descent.gpsCount, 0);
  assert.equal(cropped.phaseStats.descent.horizontalM, undefined);
  assert.equal(cropped.phaseStats.descent.distance3DCount, undefined);
  const noGPS = createSession('Outdoor', start, { discipline: 'rock' });
  noGPS.mountain = true;
  noGPS.distance3D = true;
  setPhase(noGPS, 'descent', start + 10000);
  recordSample(noGPS, { heartRate: 120, altitude: 100 });
  recordTrace(noGPS, start + 15000, { heartRate: 120, altitude: 100 });
  finishSession(noGPS, start + 20000);
  assert.ok(cropBounds(noGPS));
  assert.equal(cropSession(noGPS, start + 16000).phaseStats.descent.horizontalM, undefined);
});

test('3D crop rejects malformed lengths, impossible counts and recorded upper bounds without mutation', () => {
  const mutations = [
    s => { s.distance3D = false; },
    s => { s.mountain = false; },
    s => { s.descentCuts[1].pop(); },
    s => { s.descentCuts[1] = s.descentCuts[1].slice(0, 16); },
    s => { s.descentCuts[1][16] = null; },
    s => { s.descentCuts[1][16] = Infinity; },
    s => { s.descentCuts[2][16] = s.descentCuts[2][6] + 1; },
    s => { s.descentCuts[2][17] = s.descentCuts[2][11] + 1; },
    s => { s.descentCuts[2][17] = 0.5; },
    s => { s.descentCuts[3][16] = 0; },
    s => { s.descentCuts[3][17] = 0; },
    s => { s.descentCuts[4][17] = s.descentCuts[4][11]; },
    s => { s.phaseStats.descent.horizontalM = 0; },
    s => { s.phaseStats.descent.distance3DCount = 0; },
    s => { s.phaseStats.descent.distance3DCount = s.phaseStats.descent.gpsCount; },
    s => { s.phaseStats.descent.distanceM = null; },
    s => { s.phaseStats.descent.horizontalM = null; },
    s => { s.phaseStats.descent.distance3DCount = null; }
  ];
  for (const mutate of mutations) {
    const session = mountain3D();
    mutate(session);
    const before = JSON.stringify(session);
    assert.equal(cropBounds(session), null);
    assert.throws(() => cropSession(session, start + 28000));
    assert.equal(JSON.stringify(session), before);
  }
  const legacy = outdoor();
  legacy.descentCuts[1].push(0, 0);
  assert.equal(cropBounds(legacy), null, 'legacy rows remain exactly 16 columns');
});

test('a trim cannot carry the original sixth-zone split beyond its checkpoint', () => {
  const session = outdoor();
  session.hrZoneSource = 'custom'; session.zone6Ms = 0;
  const edited = cropSession(session, start + 24000);
  assert.equal(edited.zone6Ms, undefined);
  assert.equal(session.zone6Ms, 0);
  assert.equal(edited.hrZones.ms.length, 5);
});

test('new descent cuts restore the measured sixth-zone subset and reject impossible splits', () => {
  const s = createSession('Outdoor', start, { discipline: 'rock' });
  s.hrZones = { range: ranges, ms: [0, 0, 0, 0, 0] };
  s.hrZoneSource = 'custom';
  s.hrCoverageMs = s.zone6Ms = 0;
  setPhase(s, 'descent', start + 10000);
  for (let i = 1; i <= 4; i++) {
    s.hrZones.ms[4] = s.hrCoverageMs = i * 5000;
    s.zone6Ms = i * 3000;
    recordSample(s, { heartRate: 200, altitude: 25 });
    recordTrace(s, start + 10000 + i * 5000, { heartRate: 200, altitude: 25 });
  }
  finishSession(s, start + 30000);
  s.durations.descent = 20000;
  const cut = cropSession(s, start + 20000);
  assert.equal(cut.zone6Ms, 6000);
  assert.deepEqual(cut.hrZones.ms, [0, 0, 0, 0, 10000]);
  s.descentCuts[2][12][5] = 9000;
  assert.equal(cropBounds(s), null);
});
