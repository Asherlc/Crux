import test from 'node:test';
import assert from 'node:assert/strict';
import { smoothElevations } from '../.tools/course-elevation.js';
import { courseHills } from '../common/hills.js';

const path = heights => heights.map((height, i) => [-120 + i / 10000, 37, height]);
const heights = points => points.map(point => point[2]);
const smooth = values => heights(smoothElevations(path(values)));
const reversed = points => smoothElevations(points.slice().reverse()).reverse();

test('small up/down backsteps use symmetric midpoints and retain measured endpoints', () => {
  assert.deepEqual(smooth([0, 10, 7, 20]), [0, 8.5, 8.5, 20]);
  assert.deepEqual(smooth([20, 7, 10, 0]), [20, 8.5, 8.5, 0]);
  assert.deepEqual(smooth([0, 4, 1, 4, 0]), [0, 0, 0, 0, 0]);
  for (const values of [[0, 10, 7, 20], [20, 7, 10, 0], [-20, -10, -13, 0], [0, 4, 0]]) {
    const points = path(values);
    assert.deepEqual(smoothElevations(points), reversed(points));
  }
});

test('significant first/last crests and valleys including lone spikes remain measured', () => {
  for (const values of [[0, 10, 0], [10, 0, 10], [0, 20, 0, 20], [20, 0, 20, 0],
    [0, 50, 0], [-20, -5, -20], [0, 5, 0], [5, 0, 5]]) {
    assert.deepEqual(smooth(values), values);
    assert.deepEqual(smoothElevations(path(values)), reversed(path(values)));
  }
  assert.deepEqual(smooth([0, 10, 5.001, 20]), [0, 7.5, 7.5, 20]);
  assert.deepEqual(smooth([0, 10, 5, 20]), [0, 10, 5, 20]);
});

test('flat turning plateaus retain both edges with symmetric smoothing on either side', () => {
  const values = [0, 10, 7, 20, 20, 20, 7, 10, 0];
  const expected = [0, 8.5, 8.5, 20, 20, 20, 8.5, 8.5, 0];
  assert.deepEqual(smooth(values), expected);
  assert.deepEqual(smoothElevations(path(values)), reversed(path(values)));
  const valley = values.map(value => -value);
  assert.deepEqual(smooth(valley), expected.map(value => -value));
  assert.deepEqual(smoothElevations(path(valley)), reversed(path(valley)));
  assert.deepEqual(smooth([0, 10, 9, 10, 0]), [0, 10, 10, 10, 0]);
});

test('monotone decimal readings, zeros and signed heights are preserved exactly', () => {
  for (const values of [[], [0], [10, 0], [-2.003, -1.999, 0, 0.0001, 0.25, 1.102],
    [1.102, 0.25, 0.0001, 0, -1.999, -2.003], [1.03, 1.03, 1.03]]) {
    assert.deepEqual(smooth(values), values);
  }
  const points = path([0, 1.02, 1.04, 1.02, 2]), result = smoothElevations(points);
  assert.deepEqual(heights(result), [0, 1.02, 1.02, 1.02, 2]);
  assert.deepEqual(result, reversed(points));
  const rounded = smooth([0, 1.123, 0.997, 2]);
  assert.deepEqual(rounded, [0, 1.1, 1.1, 2]);
  assert.ok(rounded.every((value, i) => i === 0 || value >= rounded[i - 1]));
});

test('missing/nonfinite heights and duplicate horizontal coordinates split independent runs', () => {
  const points = path([0, 10, 7, 20, null, 100, 110, 107, 120, undefined, NaN, Infinity, -Infinity]);
  const before = points.map(point => point.slice());
  const result = smoothElevations(points);
  assert.deepEqual(heights(result), [0, 8.5, 8.5, 20, null, 100, 108.5, 108.5, 120, null, null, null, null]);
  assert.deepEqual(points, before);
  const duplicate = path([0, 10, 7, 20, 40, 50, 47, 60]);
  duplicate[4][0] = duplicate[3][0]; duplicate[4][1] = duplicate[3][1];
  assert.deepEqual(heights(smoothElevations(duplicate)), [0, 8.5, 8.5, 20, 40, 48.5, 48.5, 60]);
  assert.deepEqual(smoothElevations(duplicate), reversed(duplicate));
  assert.deepEqual(smooth([null, 0, null, 1, 2, null]), [null, 0, null, 1, 2, null]);
});

test('results are fresh tuples with unchanged coordinates, order and no extra source fields', () => {
  const points = path([0, 10, 7, 20]); points[0].push('private');
  const before = points.map(point => point.slice());
  const result = smoothElevations(points);
  assert.notEqual(result, points);
  for (let i = 0; i < result.length; i++) {
    assert.notEqual(result[i], points[i]); assert.equal(result[i].length, 3);
    assert.deepEqual(result[i].slice(0, 2), points[i].slice(0, 2));
  }
  result[0][0] = 1; result[1][2] = 1;
  assert.deepEqual(points, before);
});

test('selected full course keeps real courseHills boundaries while removing only subthreshold reversals', () => {
  const points = path([100, 110, 107, 120, 130, 130, 120, 123, 110, 100]);
  points.forEach((point, i) => { point[0] = -120 + i / 1000; });
  const before = courseHills(points), result = smoothElevations(points), after = courseHills(result);
  assert.deepEqual(after.hills.map(hill => [hill.from, hill.to, hill.change]), before.hills.map(hill => [hill.from, hill.to, hill.change]));
  assert.equal(after.hills.length, 2); assert.equal(after.gain, 30); assert.equal(after.loss, 30);
  assert.equal(after.complete, true); assert.equal(after.distance, before.distance);
  assert.equal(after.maxElevation, 130);
  assert.deepEqual(result, reversed(points));
});

test('reverse symmetry and no overshoot hold across deterministic mixed runs', () => {
  let seed = 17;
  for (let run = 0; run < 200; run++) {
    const values = [];
    for (let i = 0; i < 40; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      values.push((seed % 301 - 150) / 10);
    }
    const points = path(values), result = smoothElevations(points);
    assert.deepEqual(result, reversed(points));
    assert.equal(result[0][2], values[0]); assert.equal(result.at(-1)[2], values.at(-1));
    assert.ok(result.every(point => point[2] >= Math.min(...values) && point[2] <= Math.max(...values)));
  }
});

test('100000 entries remain bounded and retain monotone decimal readings without mutation', () => {
  const points = path(Array.from({ length: 100000 }, (_, i) => -100 + i / 100));
  const result = smoothElevations(points);
  assert.equal(result.length, 100000);
  assert.deepEqual(result, points); assert.notEqual(result[99999], points[99999]);
  assert.throws(() => smoothElevations([...points, points[0]]), /100000/);
});
