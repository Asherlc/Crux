import test from 'node:test';
import assert from 'node:assert/strict';
import { Encoder, Profile } from '@garmin/fitsdk';
import { readFit } from '../.tools/read-fit.js';
import { encodeSession } from '../.tools/fit.js';

const start = Date.UTC(2026, 11, 18, 12);
const date = offset => new Date(start + offset);
function device({ sessions, events = [], records = [], laps = [], fileType = 'activity', activity = true, activityType = 'stop', end = 60000 } = {}) {
  const encoder = new Encoder();
  const write = (type, data) => encoder.writeMesg({ mesgNum: Profile.MesgNum[type], ...data });
  write('FILE_ID', { type: fileType, manufacturer: 'development', product: 1, timeCreated: date(0) });
  for (const event of events) write('EVENT', { event: 'timer', ...event });
  for (const record of records) write('RECORD', record);
  for (const lap of laps) write('LAP', lap);
  for (const session of sessions || [{ startTime: date(0), timestamp: date(end), totalElapsedTime: end / 1000,
    totalTimerTime: end / 1000, sport: 'running' }]) write('SESSION', session);
  if (activity) write('ACTIVITY', { timestamp: date(end), numSessions: sessions?.length || 1, event: 'activity', eventType: activityType });
  return encoder.close();
}
const own = () => ({ mode: 'Outdoor', phase: 'finished', startedAt: start, finishedAt: start + 60000,
  pausedMs: 10000, pauses: [[start + 20000, start + 30000]], attempts: [
    { startedAt: start + 5000, finishedAt: start + 15000, ascentM: 12.4, avgHeartRate: 120, maxHeartRate: 140 },
    { startedAt: start + 35000, finishedAt: start + 50000, ascentM: 17.8 }],
  trace: [[0, 100, -20, 45, -120], [15, null, null, null, null], [35, 140, 20, 45.0001, -120.0001], [60, 110, 0, 45, -120]],
  hrSum: 250, hrCount: 2, hrMax: 140, calorieDelta: 12 });

test('real Crux FIT decodes rock climbing, pauses, records and actual active/recovery laps', () => {
  const bytes = encodeSession(own()), before = bytes.slice();
  const [r] = readFit(bytes);
  assert.deepEqual(bytes, before);
  assert.equal(r.format, 'FIT'); assert.equal(r.sport, 'rockClimbing');
  assert.equal(r.startedAt, start); assert.equal(r.finishedAt, start + 60000);
  assert.equal(r.pausedMs, 10000); assert.deepEqual(r.pauses, [[start + 20000, start + 30000]]);
  assert.equal(r.gainM, 30); assert.equal(r.calories, 12); assert.equal(r.avgHeartRate, 125); assert.equal(r.maxHeartRate, 140);
  assert.equal(r.distanceM, undefined);
  assert.deepEqual(r.laps.map(l => l.category), ['recovery', 'active', 'recovery', 'active', 'recovery']);
  assert.equal(r.laps[1].ascentM, 12); assert.equal(r.laps[1].avgHeartRate, 120);
  assert.deepEqual(r.trace[0], [0, 100, -20, 45, -119.99999997206032]);
  assert.ok(r.trace.some(t => t[0] > 15 && t[0] < 35 && t.slice(1).every(v => v === null)));
  assert.ok(r.trace.some(t => t[0] === 15 && t.slice(1).every(v => v === null)));
  assert.deepEqual(r.warnings, []);
  assert.ok(r.trace.every((t, i) => !i || t[0] > r.trace[i - 1][0]));
  assert.deepEqual(Object.keys(r).sort(), ['format', 'sport', 'startedAt', 'finishedAt', 'pausedMs', 'pauses', 'trace', 'laps', 'warnings',
    'gainM', 'calories', 'avgHeartRate', 'maxHeartRate'].sort());
});

test('device running recording keeps sport, summary zeroes, enhanced altitude and signed positions without mode mapping', () => {
  const bytes = device({ sessions: [{ startTime: date(0), timestamp: date(60000), totalElapsedTime: 60, totalTimerTime: 60,
    sport: 'running', totalDistance: 0, totalAscent: 0, totalCalories: 0, avgHeartRate: 0, maxHeartRate: 255 }], records: [
    { timestamp: date(0), positionLat: -536870912, positionLong: -1073741824, enhancedAltitude: -42.4, altitude: 20, heartRate: 100 },
    { timestamp: date(1000), positionLat: 0, positionLong: 0, heartRate: 0 },
    { timestamp: date(2000), positionLat: 1500000000, positionLong: 0, heartRate: 254 },
    { timestamp: date(3000), enhancedAltitude: 13000, heartRate: 130 },
    { timestamp: date(4000), positionLat: 1, heartRate: 120 }
  ], laps: [{ startTime: date(0), timestamp: date(60000), lapTrigger: 'manual' }] });
  const [r] = readFit(bytes);
  assert.equal(r.sport, 'running'); assert.equal(r.distanceM, 0); assert.equal(r.gainM, 0); assert.equal(r.calories, 0);
  assert.equal(r.avgHeartRate, undefined); assert.equal(r.maxHeartRate, undefined);
  assert.deepEqual([r.trace[0][0], r.trace[0][1], ...r.trace[0].slice(3)], [0, 100, -45, -90]);
  assert.ok(Math.abs(r.trace[0][2] + 42.4) < 0.000001);
  assert.deepEqual(r.trace[1], [1, null, null, null, null]);
  assert.deepEqual(r.trace[2], [2, 254, null, null, null]);
  assert.equal(r.trace[3][2], null); assert.equal(r.trace[4][3], null);
  assert.equal(r.laps[0].category, 'unknown');
});

test('unknown pause locations preserve totals, remove laps and warn without invented boundaries', () => {
  const base = { sessions: [{ startTime: date(0), timestamp: date(60000), totalElapsedTime: 60, totalTimerTime: 50, sport: 'cycling' }],
    laps: [{ startTime: date(0), timestamp: date(60000), intensity: 'active' }] };
  for (const events of [[], [{ timestamp: date(20000), eventType: 'stopAll' }, { timestamp: date(40000), eventType: 'start' }],
    [{ timestamp: date(20000), eventType: 'stop' }, { timestamp: date(19000), eventType: 'start' }]]) {
    const [r] = readFit(device({ ...base, events }));
    assert.equal(r.pausedMs, 10000); assert.equal(Object.hasOwn(r, 'pauses'), false);
    assert.deepEqual(r.laps, []); assert.ok(r.warnings.some(t => /could not be located/.test(t)));
  }
});

test('second precision timestamps accept exact millisecond elapsed and timer summaries conservatively', () => {
  const s = own(); s.finishedAt += 456; s.pausedMs = 10000; s.trace = [];
  const [r] = readFit(encodeSession(s));
  assert.equal(r.finishedAt - r.startedAt, 60456);
  assert.equal(r.pausedMs, 10000);
  assert.deepEqual(r.pauses, [[start + 20000, start + 30000]]);
  assert.equal(r.laps.at(-1).finishedAt, r.finishedAt);
  assert.ok(r.warnings.length);
  const [plain] = readFit(device({ end: 60456 }));
  assert.equal(plain.finishedAt, start + 60456); assert.equal(plain.pausedMs, 0);
});

test('record timestamps are sorted, deduplicated and filtered to session with no synthetic sensor data', () => {
  const [r] = readFit(device({ records: [
    { timestamp: date(-1000), heartRate: 90 }, { timestamp: date(2000), heartRate: 100 },
    { timestamp: date(1000), heartRate: 110 }, { timestamp: date(2000), heartRate: 120 },
    { timestamp: date(61000), heartRate: 130 }, { heartRate: 150 }
  ] }));
  assert.deepEqual(r.trace, [[1, 110, null, null, null], [2, 120, null, null, null]]);
  assert.equal(r.avgHeartRate, undefined);
  assert.ok(r.warnings.some(t => /duplicate/.test(t))); assert.ok(r.warnings.some(t => /without valid timestamps/.test(t)));
});

test('actual lap times retain manual unknown and recovery categories while malformed overlaps are omitted', () => {
  const laps = [{ startTime: date(0), timestamp: date(10000), intensity: 'active', totalAscent: 0 },
    { startTime: date(10000), timestamp: date(20000), intensity: 'recovery' },
    { startTime: date(20000), timestamp: date(60000), lapTrigger: 'manual', avgHeartRate: 120, maxHeartRate: 140 }];
  const [r] = readFit(device({ laps }));
  assert.deepEqual(r.laps.map(l => l.category), ['active', 'recovery', 'unknown']);
  assert.equal(r.laps[0].ascentM, 0); assert.equal(r.laps[1].ascentM, undefined);
  assert.equal(r.laps[2].avgHeartRate, 120);
  const [bad] = readFit(device({ laps: [...laps, { startTime: date(5000), timestamp: date(15000) }] }));
  assert.deepEqual(bad.laps, []); assert.ok(bad.warnings.some(t => /Overlapping/.test(t)));
  const [missing] = readFit(device({ laps: [{ timestamp: date(10000) }] }));
  assert.deepEqual(missing.laps, []); assert.ok(missing.warnings.length);
});

test('multiple and overlapping multisport sessions reject with an explicit unsupported error', () => {
  const sessions = [{ startTime: date(0), timestamp: date(20000), totalElapsedTime: 20, totalTimerTime: 20, sport: 'running' },
    { startTime: date(30000), timestamp: date(60000), totalElapsedTime: 30, totalTimerTime: 30, sport: 'cycling' }];
  assert.throws(() => readFit(device({ sessions })), /multisport.*unsupported/);
  sessions[1].startTime = date(19000); sessions[1].totalElapsedTime = 41; sessions[1].totalTimerTime = 41;
  assert.throws(() => readFit(device({ sessions })), /multisport.*unsupported/);
});

test('corrupt, truncated, oversized and non-activity FIT files reject cleanly', () => {
  const bytes = device();
  const corrupt = bytes.slice(); corrupt[corrupt.length - 1] ^= 1;
  const header = bytes.slice(); header[8] = 0;
  const unsafe = bytes.slice(); unsafe.fill(255, 4, 8);
  for (const value of [null, [], new Uint8Array(), new Uint8Array(16 * 1024 * 1024 + 1),
    bytes.slice(0, -1), corrupt, header, unsafe, new Uint8Array([...bytes, 0])]) assert.throws(() => readFit(value));
  assert.throws(() => readFit(device({ fileType: 'workout' })), /completed activity/);
  assert.throws(() => readFit(device({ activity: false })), /completed activity/);
  assert.throws(() => readFit(device({ sessions: [] })), /sessions/);
  for (const patch of [{ totalElapsedTime: 0 }, { totalTimerTime: 0 }, { totalTimerTime: 61 },
    { totalElapsedTime: 100 }, { startTime: undefined }, { timestamp: undefined }]) {
    assert.throws(() => readFit(device({ sessions: [{ startTime: date(0), timestamp: date(60000), totalElapsedTime: 60, totalTimerTime: 60, ...patch }] })));
  }
});

test('lap count bound rejects rather than silently discarding valid lap rows', () => {
  const laps = Array.from({ length: 501 }, (_, i) => ({ startTime: date(i * 1000), timestamp: date((i + 1) * 1000) }));
  assert.throws(() => readFit(device({ laps, end: 501000 })), /500 laps/);
});


test('native Crux fractional starts and finishes preserve final laps and located pauses without spurious tails', () => {
  for (const [from, to] of [[250, 60850], [850, 60250]]) {
    const s = own(); s.startedAt = start + from; s.finishedAt = start + to;
    s.pauses = [[start + 20125, start + 30125]]; s.pausedMs = 10000;
    s.attempts = [{ startedAt: start + 35000, finishedAt: s.finishedAt, ascentM: 0 }]; s.trace = [];
    const [r] = readFit(encodeSession(s));
    assert.equal(r.finishedAt - r.startedAt, to - from);
    assert.equal(r.pausedMs, 10000);
    assert.deepEqual(r.pauses, [[start + 20000, start + 30000]]);
    assert.equal(r.laps.at(-1).category, 'active');
    assert.equal(r.laps.at(-1).finishedAt, r.finishedAt);
    assert.equal(r.laps.at(-1).ascentM, 0);
    assert.ok(!r.warnings.some(t => /could not be located/.test(t)));
  }
  const s = own(); s.pauses = [[start + 20250, start + 30750]]; s.pausedMs = 10500; s.trace = [];
  const [ambiguous] = readFit(encodeSession(s));
  assert.equal(ambiguous.pauses, undefined); assert.deepEqual(ambiguous.laps, []);
  assert.equal(ambiguous.pausedMs, 10500);
});

test('completed ACTIVITY accepts stopAll and omitted event type, rejecting an active event', () => {
  for (const activityType of ['stop', 'stopAll', undefined]) {
    const bytes = activityType === undefined ? device({ activityType: null }) : device({ activityType });
    assert.equal(readFit(bytes).length, 1);
  }
  assert.throws(() => readFit(device({ activityType: 'start' })), /completed activity/);
});


test('final second-precision observation aligns with elapsed finish and is never dropped', () => {
  const s = own(); s.startedAt = start + 850; s.finishedAt = start + 60250;
  s.trace = [[0, 100, 0, 40, -120], [59.4, 150, 10, 40.001, -120]];
  s.attempts = [{ startedAt: start + 35000, finishedAt: s.finishedAt, ascentM: 10 }];
  const [r] = readFit(encodeSession(s));
  assert.equal(r.finishedAt, start + 59400);
  assert.equal(r.trace.at(-1)[0], 59.4);
  assert.equal(r.trace.at(-1)[1], 150); assert.equal(r.trace.at(-1)[2], 10);
  assert.equal(r.laps.at(-1).finishedAt, r.finishedAt);
  assert.ok(r.trace.every((row, i) => !i || row[0] > r.trace[i - 1][0]));
});

test('more than 1000 timer pauses stay unlocated instead of exceeding import transport bounds', () => {
  const events = [];
  for (let i = 0; i < 1001; i++) {
    events.push({ timestamp: date(i * 3000 + 1000), eventType: 'stop' }, { timestamp: date(i * 3000 + 2000), eventType: 'start' });
  }
  const [r] = readFit(device({ end: 3003000, events, sessions: [{ startTime: date(0), timestamp: date(3003000),
    totalElapsedTime: 3003, totalTimerTime: 2002, sport: 'running' }] }));
  assert.equal(r.pausedMs, 1001000); assert.equal(r.pauses, undefined); assert.deepEqual(r.laps, []);
  assert.ok(r.warnings.some(t => /could not be located/.test(t)));
});

test('invalid average exceeding maximum is omitted and disclosed before downstream batch validation', () => {
  const [r] = readFit(device({ sessions: [{ startTime: date(0), timestamp: date(60000), sport: 'running',
    totalElapsedTime: 60, totalTimerTime: 60, avgHeartRate: 180, maxHeartRate: 120 }] }));
  assert.equal(r.avgHeartRate, undefined); assert.equal(r.maxHeartRate, undefined);
  assert.ok(r.warnings.some(t => /Inconsistent summary heart rates/.test(t)));
});
