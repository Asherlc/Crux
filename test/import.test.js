import test from 'node:test';
import assert from 'node:assert/strict';
import { readImports } from '../common/import.js';
import { getTotals, recordedLaps, serializeSession, restoreSession } from '../common/session.js';
import { importActivities, readHistory } from '../common/companion.js';
import { bytes } from '../common/areas.js';
import { encodeSession, encodeGPX } from '../common/fit.js';
import { Decoder, Stream } from '@garmin/fitsdk';

const at = Date.UTC(2026, 11, 18, 12);
const epoch = 631065600000;
const climb = (from = 5000, to = 25000) => ({ startedAt: at + from, finishedAt: at + to,
  discipline: 'rock', system: 'YDS', grade: '5.11b/c', style: 'Flash' });
const row = () => ({ format: 'FIT', mode: 'Outdoor', startedAt: at, finishedAt: at + 60000,
  pausedMs: 0, trace: [], traceInterval: 5, sourceSamples: 0, attempts: [] });
const read = value => readImports({ activities: [value] })[0];
function measured() {
  return { ...row(), pausedMs: 10000, pauses: [[at + 10000, at + 20000]],
    distanceM: 123.5, gainM: 999, calories: 0, avgHeartRate: 155, maxHeartRate: 190,
    trace: [0, 10, 15, 20, 25, 30, 60].map((second, i) => [second, 100 + i * 10, i - 10, 40 + i / 10000, -120]),
    sourceSamples: 700, attempts: [
      { ...climb(), ascentM: 0, avgHeartRate: 120, maxHeartRate: 130, routeName: '  Crag & Corner  ' },
      { ...climb(25000, 45000), grade: null, style: 'Attempt', ascentM: 4 }
    ] };
}

test('strict transport produces independent canonical finished sessions with only explicit mapped climbs', () => {
  const input = { activities: [measured()] }, original = JSON.stringify(input);
  const [s] = readImports(input);
  assert.deepEqual(readImports(original), [s]);
  assert.equal(JSON.stringify(input), original);
  assert.equal(s.phase, 'finished'); assert.equal(s.current, null); assert.equal(s.pausedAt, null);
  assert.deepEqual(s.imported, { format: 'FIT', sourceSamples: 700, distanceM: 123.5, gainM: 999, avgHeartRate: 155, maxHeartRate: 190 });
  assert.equal(s.calorieDelta, 0); assert.equal(s.hrCount, 5); assert.equal(s.hrSum, 680); assert.equal(s.hrMax, 160);
  assert.deepEqual(s.attempts.map(a => [a.routeIndex, a.pitchCount, a.duration, a.pausedMs, a.send]),
    [[1, 1, 10000, 10000, true], [2, 1, 20000, 0, false]]);
  assert.equal(s.attempts[0].routeName, 'Crag & Corner');
  assert.equal('falls' in s.attempts[0], false); assert.equal('falls' in s.attempts[1], false);
  assert.equal(s.attempts[0].hrCount, 1); assert.equal(s.attempts[0].hrSum, 130);
  assert.equal(s.attempts[0].avgHeartRate, 120); assert.equal(s.attempts[0].maxHeartRate, 130);
  assert.equal(s.attempts[1].grade, null); assert.equal(s.attempts[1].avgHeartRate, 145);
  assert.deepEqual(s.tracePhases, [null, null, null, 'climb', 'climb', 'climb', null]);
  const totals = getTotals(s, s.finishedAt);
  assert.equal(totals.totalDuration, 50000); assert.equal(totals.climb, 30000); assert.equal(totals.rest, 20000);
  assert.equal(totals.ascentM, 4); assert.equal(totals.heartRateAvg, 155); assert.equal(totals.heartRateMax, 190);
  assert.equal(recordedLaps(s).length, 2);
  assert.deepEqual(restoreSession(serializeSession(s)), s);
  s.trace[0][1] = 1; s.pauses[0][0]++; s.attempts[0].routeName = 'Changed';
  assert.equal(JSON.stringify(input), original);
});

test('source summaries survive without trace or fake HR counts, zero and unknown stay distinct', () => {
  const s = read({ ...row(), format: 'TCX', distanceM: 0, gainM: 0, calories: 0, avgHeartRate: 101.5, maxHeartRate: 160,
    sourceSamples: 100, attempts: [{ ...climb(), avgHeartRate: 110, maxHeartRate: 120 }] });
  assert.equal(s.hrCount, 0); assert.equal(s.hrSum, 0); assert.equal(s.hrMax, null);
  assert.equal(s.attempts[0].hrCount, 0); assert.equal(s.attempts[0].hrMax, null);
  assert.equal(s.attempts[0].avgHeartRate, 110); assert.equal(s.attempts[0].ascentM, null);
  assert.equal(getTotals(s, s.finishedAt).heartRateAvg, 101.5);
  assert.equal(getTotals(s, s.finishedAt).heartRateMax, 160);
  assert.equal(s.imported.distanceM, 0); assert.equal(s.imported.gainM, 0); assert.equal(s.calorieDelta, 0);
  const empty = read(row());
  assert.deepEqual(empty.imported, { format: 'FIT', sourceSamples: 0 });
  assert.equal('calorieDelta' in empty, false); assert.equal(empty.attempts.length, 0);
  assert.equal(getTotals(empty, empty.finishedAt).heartRateAvg, null);
  assert.deepEqual(empty.tracePhases, []); assert.deepEqual(empty.phaseStats, {});
});

test('all eligible modes and explicit styles use correct systems including boulder additions and ungraded entries', () => {
  for (const [mode, discipline, system, grade] of [['Outdoor', 'rock', 'YDS', '5.9+'], ['Outdoor', 'ice', 'Ice', 'WI3'],
    ['Indoor', 'lead', 'YDS', '5.9'], ['Indoor', 'top-rope', 'UIAA', 'VI'], ['Indoor', 'boulder', 'UIAA', 'IV/V'],
    ['Boulder', 'boulder', 'Australian', '16'], ['Boulder', 'boulder', 'Ewbank', '12/14']]) {
    for (const style of ['Onsight', 'Flash', 'Redpoint', 'Repeat', 'Attempt']) {
      const s = read({ ...row(), mode, attempts: [{ ...climb(), discipline, system, grade, style }] });
      assert.equal(s.attempts[0].send, style !== 'Attempt'); assert.equal(s.attempts[0].grade, grade);
    }
    assert.equal(read({ ...row(), mode, attempts: [{ ...climb(), discipline, system, grade: null }] }).attempts[0].system, system);
  }
  for (const changes of [{ mode: 'Hangboard' }, { format: 'GPX' }, { mode: 'constructor' }]) assert.throws(() => read({ ...row(), ...changes }));
  for (const changes of [{ discipline: 'boulder' }, { system: 'V' }, { system: 'Australian', grade: '16' },
    { system: 'UIAA', grade: 'IV/V' }, { grade: 'bad' }, { system: null, grade: null }, { style: 'Legacy' }]) {
    assert.throws(() => read({ ...row(), attempts: [{ ...climb(), ...changes }] }));
  }
  assert.throws(() => read({ ...row(), mode: 'Indoor', attempts: [{ ...climb(), discipline: 'lead' }] }));
});

test('located pauses require exact totals and disjoint intervals, unlocated pauses permit no mapped climbs', () => {
  const s = read({ ...row(), pausedMs: 10000, trace: [[10, 120, null, null, null]], sourceSamples: 1 });
  assert.equal(s.pausedMs, 10000); assert.equal('pauses' in s, false); assert.deepEqual(s.tracePhases, [null]);
  assert.throws(() => read({ ...row(), pausedMs: 1, attempts: [climb()] }), /located pauses/);
  for (const pauses of [[], [[at + 1000, at + 1000]], [[at - 1, at + 9999]], [[at, at + 70000]],
    [[at, at + 5000], [at + 4000, at + 9000]], [[at + 6000, at + 10000], [at, at + 6000]],
    [[at, at + 9000]], [[at + 0.5, at + 10000.5]], Array(1)]) {
    assert.throws(() => read({ ...row(), pausedMs: 10000, pauses }));
  }
  assert.throws(() => read({ ...row(), pausedMs: 10000, pauses: [[at, at + 10000]], attempts: [climb(1000, 9000)] }), /active duration/);
  const pauses = Array.from({ length: 1000 }, (_, i) => [at + i * 2, at + i * 2 + 1]);
  assert.equal(read({ ...row(), pausedMs: 1000, pauses }).pauses.length, 1000);
  assert.throws(() => read({ ...row(), pausedMs: 1001, pauses: [...pauses, [at + 2000, at + 2001]] }));
});

test('strict shapes discard nothing silently and reject reserved fields sparse arrays and prototype inputs', () => {
  const input = { activities: [row()] };
  const bad = [null, [], {}, '', '  ', '[]', { ...input, history: [] }, { activities: [] }, { activities: Array(1) },
    { activities: [{ ...row(), imported: {} }] }, { activities: [{ ...row(), gps: {} }] },
    { activities: [{ ...row(), trace: Array(1), sourceSamples: 1 }] },
    { activities: [{ ...row(), trace: [Array(5)], sourceSamples: 1 }] },
    { activities: [{ ...row(), attempts: Array(1) }] },
    { activities: [{ ...row(), attempts: [{ ...climb(), send: true }] }] },
    Object.create(input), { activities: [Object.create(row())] },
    JSON.stringify(input).replace('"format":"FIT"', '"format":"FIT","__proto__":{}')];
  for (const value of bad) assert.throws(() => readImports(value));
  for (const key of ['format', 'mode', 'startedAt', 'finishedAt', 'pausedMs', 'trace', 'traceInterval', 'sourceSamples', 'attempts']) {
    const value = row(); delete value[key]; assert.throws(() => read(value));
  }
  for (const key of ['startedAt', 'finishedAt', 'discipline', 'system', 'grade', 'style']) {
    const value = climb(); delete value[key]; assert.throws(() => read({ ...row(), attempts: [value] }));
  }
});

test('time and count bounds include exact FIT limits and reject nonfinite, coerced or out-of-window values', () => {
  assert.equal(read({ ...row(), startedAt: epoch, finishedAt: epoch + 4294967000 }).finishedAt, epoch + 4294967000);
  const last = epoch + 4294967294 * 1000;
  assert.equal(read({ ...row(), startedAt: last - 1000, finishedAt: last }).finishedAt, last);
  for (const changes of [{ startedAt: epoch - 1 }, { startedAt: at + 0.5 }, { finishedAt: at }, { finishedAt: last + 1 },
    { finishedAt: at + 4294967001 }, { finishedAt: Infinity }, { pausedMs: -1 }, { pausedMs: 60000 },
    { pausedMs: 1.5 }, { pausedMs: '0' }, { traceInterval: 0 }, { traceInterval: NaN },
    { sourceSamples: -1 }, { sourceSamples: 100001 }, { sourceSamples: 0.5 }]) assert.throws(() => read({ ...row(), ...changes }));
  for (const attempts of [[climb(-1, 1000)], [climb(1000, 61000)], [climb(1000, 1000)],
    [climb(), climb(20000, 30000)], [climb(30000, 40000), climb()]]) assert.throws(() => read({ ...row(), attempts }));
  const attempts = Array.from({ length: 500 }, (_, i) => climb(i * 100, i * 100 + 50));
  assert.equal(read({ ...row(), attempts }).attempts.length, 500);
  assert.throws(() => read({ ...row(), attempts: [...attempts, climb(51000, 52000)] }));
  assert.equal(readImports({ activities: Array.from({ length: 100 }, (_, i) => ({ ...row(), startedAt: at + i, finishedAt: at + 60000 + i })) }).length, 100);
  assert.throws(() => readImports({ activities: Array(101).fill(row()) }));
});

test('trace validates order, nullable channels physical bounds and Indoor GPS removal without inventing phases', () => {
  const samples = Array.from({ length: 240 }, (_, i) => [i / 4, null, null, null, null]);
  assert.equal(read({ ...row(), trace: samples, sourceSamples: 100000 }).trace.length, 240);
  assert.throws(() => read({ ...row(), trace: [...samples, [60, null, null, null, null]], sourceSamples: 100000 }));
  const valid = [0, 1, -500, 0, 1];
  assert.deepEqual(read({ ...row(), trace: [valid], sourceSamples: 1 }).trace[0], valid);
  for (const sample of [[-1, null, null, null, null], [61, null, null, null, null], [0, 0, null, null, null],
    [0, 255, null, null, null], [0, null, -501, null, null], [0, null, 12607, null, null],
    [0, null, null, 0, 0], [0, null, null, 91, 0], [0, null, null, null, 1], [0, null, null, 40, null],
    [0, Infinity, null, null, null], [0, null, null, 40, -181]]) assert.throws(() => read({ ...row(), trace: [sample], sourceSamples: 1 }));
  for (const trace of [[valid, valid], [[1, null, null, null, null], valid]]) assert.throws(() => read({ ...row(), trace, sourceSamples: 2 }));
  assert.throws(() => read({ ...row(), trace: [valid], sourceSamples: 0 }));
  assert.throws(() => read({ ...row(), mode: 'Indoor', trace: [valid], sourceSamples: 1 }));
  assert.deepEqual(read({ ...row(), mode: 'Indoor', trace: [[0, 254, 12606.8, null, null]], sourceSamples: 1 }).tracePhases, [null]);
});

test('optional metrics and inline names reject controls bad numbers and inconsistent HR, preserving measured zero', () => {
  for (const key of ['distanceM', 'gainM', 'calories', 'avgHeartRate', 'maxHeartRate']) for (const value of [null, -1, Infinity, NaN, '1']) {
    assert.throws(() => read({ ...row(), [key]: value }));
  }
  for (const key of ['avgHeartRate', 'maxHeartRate']) for (const value of [0, 255]) assert.throws(() => read({ ...row(), [key]: value }));
  assert.throws(() => read({ ...row(), avgHeartRate: 150, maxHeartRate: 149 }));
  for (const changes of [{ ascentM: null }, { ascentM: -1 }, { avgHeartRate: 0 }, { maxHeartRate: 255 },
    { avgHeartRate: 150, maxHeartRate: 100 }, { routeName: '' }, { routeName: 'x'.repeat(121) }, { routeName: '\tHidden' },
    { routeName: 'Line\nBreak' }, { routeName: 'DEL' + String.fromCharCode(127) }]) assert.throws(() => read({ ...row(), attempts: [{ ...climb(), ...changes }] }));
  const huge = [{ ...climb(0, 1000), ascentM: Number.MAX_VALUE }, { ...climb(1000, 2000), ascentM: Number.MAX_VALUE }];
  assert.throws(() => read({ ...row(), attempts: huge }), /ascent total/);
});

test('UTF8 byte limits apply before parsing and object normalization with exact 2 MiB boundary', () => {
  const raw = JSON.stringify({ activities: [row()] });
  assert.equal(readImports(' '.repeat(2 * 1024 * 1024 - bytes(raw)) + raw).length, 1);
  assert.throws(() => readImports(' '.repeat(2 * 1024 * 1024 - bytes(raw) + 1) + raw), /2 MiB/);
  const oversized = { activities: [row()], ignored: 'é'.repeat(1048576) };
  assert.throws(() => readImports(oversized), /2 MiB/);
  assert.throws(() => readImports(JSON.stringify(oversized)), /2 MiB/);
});

test('imported sessions retain metadata through phone history and real FIT and GPX outputs remain usable', () => {
  const s = read(measured()), data = new Map();
  const store = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
  assert.deepEqual(importActivities(store, { activities: [measured()] }), { added: 1, skipped: 0 });
  assert.deepEqual(readHistory(store)[0].session, s);
  const decoder = new Decoder(Stream.fromByteArray(encodeSession(s)));
  assert.equal(decoder.checkIntegrity(), true);
  const fit = decoder.read(); assert.deepEqual(fit.errors, []);
  assert.equal(fit.messages.sessionMesgs[0].totalTimerTime, 50);
  assert.equal(fit.messages.sessionMesgs[0].totalAscent, 999);
  assert.deepEqual(fit.messages.lapMesgs.filter(lap => lap.intensity === 'active').map(lap => lap.totalAscent), [0, 4]);
  const unclassified = fit.messages.lapMesgs.filter(lap => lap.intensity !== 'active');
  assert.equal(unclassified.length, 2);
  assert.ok(unclassified.every(lap => lap.totalAscent == null));
  assert.equal(getTotals(s, s.finishedAt).ascentM, 4);
  assert.match(encodeGPX(s), /lat="40/);
  assert.equal('travelLaps' in s, false); assert.equal('hrZones' in s, false); assert.equal('gps' in s, false);
});

test('all-null separators do not consume sourceSamples while real retained observations do', () => {
  const trace = [[0, null, null, null, null], [10, 100, null, null, null], [20, null, null, null, null]];
  const s = read({ ...row(), trace, sourceSamples: 1 });
  assert.deepEqual(s.trace, trace); assert.equal(s.hrCount, 1); assert.equal(s.hrSum, 100);
  assert.deepEqual(s.phaseStats, {}); assert.deepEqual(s.tracePhases, [null, null, null]);
  assert.throws(() => read({ ...row(), trace, sourceSamples: 0 }));
  assert.equal(read({ ...row(), trace: [[0, null, null, null, null]], sourceSamples: 0 }).hrCount, 0);
});

test('non-string and inherited grade input cannot bypass mapped climb validation', () => {
  for (const grade of [undefined, 5, {}, [], new String('5.9'), true]) {
    assert.throws(() => read({ ...row(), attempts: [{ ...climb(), grade }] }));
  }
  for (const system of ['constructor', '__proto__', {}, 1, null]) {
    assert.throws(() => read({ ...row(), attempts: [{ ...climb(), system }] }));
  }
  assert.throws(() => read({ ...row(), attempts: [Object.create(climb())] }));
});


test('partial source HR summaries suppress contradictory fallback values while preserving real trace counts', () => {
  for (const [summary, bpm, expected] of [[{ avgHeartRate: 125 }, 110, [125, null]], [{ maxHeartRate: 110 }, 125, [null, 110]]]) {
    const s = read({ ...row(), ...summary, trace: [[10, bpm, null, null, null]], sourceSamples: 1,
      attempts: [{ ...climb(), ...summary }] });
    const totals = getTotals(s, s.finishedAt);
    assert.deepEqual([totals.heartRateAvg, totals.heartRateMax], expected);
    assert.deepEqual([s.attempts[0].avgHeartRate, s.attempts[0].maxHeartRate], expected);
    assert.equal(s.hrCount, 1); assert.equal(s.hrSum, bpm); assert.equal(s.hrMax, bpm);
    assert.equal(s.attempts[0].hrCount, 1); assert.equal(s.attempts[0].hrSum, bpm);
  }
});
