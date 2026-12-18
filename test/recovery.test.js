import test from 'node:test';
import assert from 'node:assert/strict';
import { startRecovery, appendRecovery, recoverySummary } from '../common/recovery.js';
const START = 1700000000000;
const add = (record, offset, bpm) => appendRecovery(record, START + offset, bpm);

test('seed preserves a real fresh baseline offset including both boundaries', () => {
  for (const offset of [-5000, -1, 0]) {
    assert.deepEqual(startRecovery(START, 150, START + offset), { startedAt: START, samples: [[offset, 150]] });
  }
  for (const [hr, at] of [[150, START - 5001], [150, START + 1], [0, START], [255, START],
    [150.5, START], ['150', START], [NaN, START], [150, null], [150, START + 0.5]]) {
    assert.deepEqual(startRecovery(START, hr, at).samples, []);
  }
  for (const start of [null, -1, 1.5, Infinity, NaN, '1', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => startRecovery(start), /start time/);
  }
});

test('append keeps the latest strictly newer reading in each ceil second bucket', () => {
  const record = startRecovery(START, 170, START - 2000);
  assert.equal(add(record, 0, 169), false);
  for (const [offset, bpm] of [[1, 168], [999, 165], [1000, 164], [1001, 163], [2000, 162]]) {
    assert.equal(add(record, offset, bpm), true);
  }
  assert.deepEqual(record.samples, [[-2000, 170], [1000, 164], [2000, 162]]);
  for (const offset of [-1, 1000, 1999, 2000, 120001]) assert.equal(add(record, offset, 160), false);
  assert.deepEqual(record.samples, [[-2000, 170], [1000, 164], [2000, 162]]);
});

test('unseeded baseline can be actual start or first reading within five seconds only', () => {
  for (const offset of [0, 1, 5000, 5001]) {
    const record = startRecovery(START);
    assert.equal(add(record, offset, 120), true);
    assert.equal(recoverySummary(record).baseline, offset <= 5000 ? 120 : null);
  }
  const record = startRecovery(START, 160, START - 5000);
  add(record, 5000, 150);
  assert.equal(recoverySummary(record).baseline, 160);
});

test('duration is fixed at two minutes and samples never exceed baseline plus 120 buckets', () => {
  const record = startRecovery(START, 170, START);
  for (let second = 1; second <= 120; second++) {
    assert.equal(add(record, second * 1000 - 1, 150), true);
    assert.equal(add(record, second * 1000, 140), true);
  }
  assert.equal(record.samples.length, 121);
  assert.equal(add(record, 120001, 130), false);
  assert.equal(recoverySummary(record, START + 119999).complete, false);
  for (const now of [START + 120000, START + 900000, Infinity]) {
    const summary = recoverySummary(record, now);
    assert.equal(summary.elapsedMs, 120000); assert.equal(summary.complete, true);
  }
});

test('summary hides future readings and returns independent arrays', () => {
  const record = startRecovery(START, 180, START - 5000);
  add(record, 5000, 170); add(record, 60000, 150); add(record, 120000, 140);
  assert.deepEqual(recoverySummary(record, START - 5001), {
    elapsedMs: 0, complete: false, baseline: null, latest: null,
    oneMinute: null, twoMinute: null, drop60: null, drop120: null, samples: []
  });
  const summary = recoverySummary(record, START + 59999);
  assert.deepEqual(summary.samples, [[-5000, 180], [5000, 170]]);
  assert.equal(summary.latest, 170); assert.equal(summary.oneMinute, null);
  summary.samples[0][1] = 1; summary.samples.push([70000, 1]);
  assert.equal(record.samples.length, 4); assert.equal(record.samples[0][1], 180);
  assert.equal(recoverySummary(record, START + 60000).oneMinute, 150);
});

test('nearest minute readings use inclusive five-second windows and earlier ties', () => {
  const record = startRecovery(START, 150, START);
  add(record, 55000, 130); add(record, 65000, 140); add(record, 115000, 120);
  assert.equal(recoverySummary(record, START + 59999).oneMinute, null);
  assert.equal(recoverySummary(record, START + 60000).oneMinute, 130);
  assert.equal(recoverySummary(record, START + 65000).oneMinute, 130);
  assert.equal(recoverySummary(record, START + 119999).twoMinute, null);
  assert.equal(recoverySummary(record, START + 120000).twoMinute, 120);
  add(record, 120000, 110);
  assert.equal(recoverySummary(record).twoMinute, 110);
  const late = startRecovery(START); add(late, 65000, 90);
  assert.equal(recoverySummary(late, START + 60000).oneMinute, null);
  assert.equal(recoverySummary(late, START + 65000).oneMinute, 90);
});

test('gaps stay unavailable without interpolation or fabricated baseline', () => {
  const empty = recoverySummary(startRecovery(START));
  assert.equal(empty.complete, true);
  for (const key of ['baseline', 'latest', 'oneMinute', 'twoMinute', 'drop60', 'drop120']) assert.equal(empty[key], null);
  const record = startRecovery(START); add(record, 5001, 150); add(record, 54999, 130); add(record, 65001, 120); add(record, 114999, 110);
  const summary = recoverySummary(record);
  assert.equal(summary.baseline, null); assert.equal(summary.oneMinute, null);
  assert.equal(summary.twoMinute, null); assert.equal(summary.latest, 110);
});

test('JSON records round trip and preserve signed and zero HR differences', () => {
  const record = startRecovery(START, 150, START - 100);
  add(record, 60000, 160); add(record, 120000, 150);
  const restored = JSON.parse(JSON.stringify(record));
  const original = JSON.stringify(restored);
  const summary = recoverySummary(restored);
  assert.equal(summary.drop60, -10); assert.equal(summary.drop120, 0);
  assert.deepEqual(summary, recoverySummary(record)); assert.equal(JSON.stringify(restored), original);
});

test('invalid readings and times do not mutate a valid record', () => {
  const record = startRecovery(START); const before = JSON.stringify(record);
  for (const bpm of [0, 255, -1, 1.5, NaN, Infinity, '150', null, undefined]) assert.equal(add(record, 1000, bpm), false);
  for (const now of [null, undefined, NaN, Infinity, -1, START + 0.5, '1700000001000']) {
    assert.equal(appendRecovery(record, now, 120), false);
    if (now !== undefined && now !== Infinity) assert.equal(recoverySummary(record, now), null);
  }
  assert.equal(JSON.stringify(record), before);
  assert.equal(add(record, 1, 1), true); assert.equal(add(record, 1001, 254), true);
});

test('malformed records are rejected by append and summary', () => {
  const invalid = [null, undefined, [], {}, { startedAt: START },
    { startedAt: START, samples: [], extra: true }, Object.create({ startedAt: START, samples: [] }),
    ...[null, {}, [null], new Array(1), [[0, 120, 1]], [[-5001, 120]], [[120001, 120]],
      [[0.5, 120]], [[1, '120']], [[1, 255]], [[1, 120], [2, 110]],
      [[-1, 120], [0, 110]], [[2000, 120], [1000, 110]], Array.from({ length: 122 }, (_, i) => [i * 1000, 120])]
      .map(samples => ({ startedAt: START, samples })),
    { startedAt: 1, samples: [[-2, 120]] }, { startedAt: Number.MAX_SAFE_INTEGER, samples: [[1, 120]] }];
  for (const record of invalid) {
    assert.equal(recoverySummary(record), null);
    assert.equal(appendRecovery(record, START + 1000, 120), false);
  }
});


test('saved 59s and 119s snapshots never acquire later minute results or completion', () => {
  for (const elapsedMs of [59000, 119000]) {
    const record = startRecovery(START, 160, START - 1000);
    add(record, 55000, 140);
    if (elapsedMs > 60000) { add(record, 60000, 130); add(record, 115000, 120); }
    record.elapsedMs = elapsedMs;
    const restored = JSON.parse(JSON.stringify(record));
    const before = JSON.stringify(restored);
    for (const now of [Infinity, START + 900000]) {
      const summary = recoverySummary(restored, now);
      assert.equal(summary.elapsedMs, elapsedMs); assert.equal(summary.complete, false);
      assert.equal(summary.oneMinute, elapsedMs < 60000 ? null : 130);
      assert.equal(summary.twoMinute, null); assert.equal(summary.drop120, null);
    }
    assert.equal(recoverySummary(restored, START + 30000).elapsedMs, 30000);
    assert.equal(appendRecovery(restored, START + elapsedMs, 100), false);
    assert.equal(JSON.stringify(restored), before);
  }
});

test('completed and zero-length snapshots remain valid immutable measurements', () => {
  const record = startRecovery(START, 150, START);
  add(record, 60000, 150); add(record, 120000, 160);
  record.elapsedMs = 120000;
  const summary = recoverySummary(record);
  assert.equal(summary.complete, true); assert.equal(summary.elapsedMs, 120000);
  assert.equal(summary.drop60, 0); assert.equal(summary.drop120, -10);
  assert.equal(recoverySummary(record, START + 119000).complete, false);
  assert.equal(appendRecovery(record, START + 120000, 140), false);
  const zero = { ...startRecovery(START, 150, START - 5000), elapsedMs: 0 };
  assert.equal(recoverySummary(zero).elapsedMs, 0);
  assert.equal(recoverySummary(zero).baseline, 150);
  assert.equal(recoverySummary(zero).complete, false);
  assert.equal(add(zero, 1, 140), false);
});

test('malformed snapshots and points beyond saved duration are rejected', () => {
  for (const elapsedMs of [-1, 120001, 59000.5, null, undefined, NaN, Infinity, '59000']) {
    const record = { ...startRecovery(START), elapsedMs };
    assert.equal(recoverySummary(record), null); assert.equal(add(record, 1000, 140), false);
  }
  for (const [elapsedMs, offset] of [[0, 1], [59000, 59001], [119000, 120000]]) {
    const record = startRecovery(START); add(record, offset, 140); record.elapsedMs = elapsedMs;
    assert.equal(recoverySummary(record), null); assert.equal(add(record, offset + 1, 130), false);
  }
});
