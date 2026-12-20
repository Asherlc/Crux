import test from 'node:test';
import assert from 'node:assert/strict';
import { shiftDay, dayIndex } from '../common/dates.js';
test('calendar helpers handle leap years, signed day indices and bounded ISO years', () => {
  assert.equal(shiftDay('2028-02-28', 1), '2028-02-29'); assert.equal(shiftDay('2028-02-28', 2), '2028-03-01');
  assert.equal(shiftDay('2027-03-01', -1), '2027-02-28'); assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDay('0001-01-01', 0), '0001-01-01'); assert.equal(shiftDay('0099-12-31', 1), '0100-01-01');
  assert.equal(dayIndex('2028-02-28', '2028-03-01'), 2); assert.equal(dayIndex('2028-03-01', '2028-02-28'), -2);
  assert.equal(dayIndex('2028-02-29', '2028-02-29'), 0);
  for (const date of ['2027-02-29', '2028-02-30', '0000-01-01', '10000-01-01', '2028-1-01', null]) {
    assert.throws(() => shiftDay(date, 1)); assert.throws(() => dayIndex('2028-01-01', date));
  }
  for (const days of [1.5, NaN, Infinity, '1', Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => shiftDay('2028-01-01', days));
  assert.throws(() => shiftDay('0001-01-01', -1)); assert.throws(() => shiftDay('9999-12-31', 1));
});

test('day arithmetic stays calendar-based across spring and autumn DST changes', () => {
  const previous = process.env.TZ; process.env.TZ = 'America/New_York';
  try {
    assert.equal(new Date('2027-03-15T00:00:00').getTime() - new Date('2027-03-14T00:00:00').getTime(), 23 * 3600000);
    assert.equal(shiftDay('2027-03-14', 1), '2027-03-15'); assert.equal(dayIndex('2027-03-14', '2027-03-15'), 1);
    assert.equal(new Date('2027-11-08T00:00:00').getTime() - new Date('2027-11-07T00:00:00').getTime(), 25 * 3600000);
    assert.equal(shiftDay('2027-11-07', 1), '2027-11-08'); assert.equal(dayIndex('2027-11-07', '2027-11-08'), 1);
  } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});
