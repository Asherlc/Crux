import test from 'node:test';
import assert from 'node:assert/strict';
import { motionValues } from '../common/mountain.js';

test('motionValues returns independent nullable metrics, valid signed vertical and no Infinity from bad aggregates', () => {
  assert.deepEqual(motionValues(null), { speed: null, pace: null, cadence: null, stride: null, vertical: null, maxSpeed: null });
  const motion = { distanceM: 10, speedMs: 5000, cadenceSteps: 12, cadenceMs: 6000, strideM: 10,
    strideSteps: 12, verticalM: -2, verticalMs: 5000, maxSpeed: 8 };
  assert.deepEqual(motionValues(motion), { speed: 7.2, pace: 500, cadence: 120, stride: 10 / 12, vertical: -1440, maxSpeed: 8 });
  for (const bad of [-1, NaN, Infinity, '5']) {
    const values = motionValues({ distanceM: bad, speedMs: 10, cadenceSteps: bad, cadenceMs: 1,
      strideM: bad, strideSteps: 1, verticalM: NaN, verticalMs: 1, maxSpeed: bad });
    assert.ok(Object.values(values).every(value => value === null));
  }
  assert.equal(motionValues({ distanceM: 1e308, speedMs: Number.MIN_VALUE }).speed, null);
  assert.equal(motionValues({ distanceM: 0, speedMs: 1000 }).speed, 0);
});
