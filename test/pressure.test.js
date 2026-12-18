import test from 'node:test';
import assert from 'node:assert/strict';
import { recordPressure } from '../common/pressure.js';
const hour = 3600000;
const session = () => ({ mode: 'Outdoor', pressureAlert: true, phase: 'rest', startedAt: 0, finishedAt: null });

test('requires explicit Outdoor opt-in and live unpaused session', () => {
  for (const changes of [{ pressureAlert: false }, { pressureAlert: undefined }, { pressureAlert: 1 }, { mode: 'Indoor' }, { phase: 'paused' }, { phase: 'finished' }, { finishedAt: 1 }]) {
    const s = { ...session(), ...changes };
    assert.equal(recordPressure(s, 0, 1000), false);
    assert.equal(s.pressure, undefined);
  }
});

test('exact 4 hPa crossing alerts once, recovery rearms, metadata persists', () => {
  const s = session();
  assert.equal(recordPressure(s, 0, 1000), false);
  assert.equal(recordPressure(s, 60000, 996.1), false);
  assert.equal(recordPressure(s, 120000, 996), true);
  assert.equal(s.pressure.lastAlertAt, 120000);
  assert.equal(s.pressure.lastAlertDrop, 4);
  assert.equal(recordPressure(s, 180000, 995), false);
  assert.equal(recordPressure(s, 240000, 999), false);
  assert.equal(recordPressure(s, 300000, 995), true);
  assert.equal(s.pressure.lastAlertDrop, 5);
  assert.equal(recordPressure(s, 300000, 994), false);
});

test('three-hour boundary is inclusive and expired peaks never trigger', () => {
  const s = session();
  recordPressure(s, 0, 1000);
  assert.equal(recordPressure(s, 3 * hour, 996), true);
  const expired = session();
  recordPressure(expired, 0, 1000);
  recordPressure(expired, hour, 998);
  assert.equal(recordPressure(expired, 3 * hour + 1, 996), false);
  assert.equal(expired.pressure.drop, 2);
});

test('minute peaks retain actual timestamps and bound high frequency history', () => {
  const s = session();
  recordPressure(s, 0, 1000);
  recordPressure(s, 59000, 999);
  recordPressure(s, hour, 998);
  assert.equal(recordPressure(s, 3 * hour + 1, 996), false);
  const dense = session();
  for (let i = 0; i < 12000; i++) recordPressure(dense, i * 1000, 1000);
  assert.ok(dense.pressure.peaks.length <= 181);
  assert.equal(dense.pressure.lastAlertAt, undefined);
});

test('invalid, silent, stale and rewound sensors cannot synthesize a drop', () => {
  const s = session();
  recordPressure(s, 0, 1000);
  for (const value of [undefined, NaN, Infinity, 0, 99, 1201, '996']) assert.equal(recordPressure(s, 60000, value), false);
  assert.equal(s.pressure.invalidCount, 7);
  assert.equal(s.pressure.lastInvalidAt, 60000);
  assert.equal(recordPressure(s, 3 * hour + 1, 990), false);
  assert.equal(recordPressure(s, 100, 980), false);
  assert.equal(s.pressure.drop, 0);
  assert.equal(recordPressure(s, NaN, 970), false);
});
