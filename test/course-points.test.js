import test from 'node:test';
import assert from 'node:assert/strict';
import { coursePoints } from '../.tools/course-points.js';
import { courseHills } from '../common/hills.js';

const straight = heights => heights.map((height, index) => [-120 + index * 0.0001, 40, height]);
function checked(points, limit, keep = []) {
  const before = JSON.stringify(points), result = coursePoints(points, limit, keep);
  assert.ok(result.length <= limit);
  assert.equal(result[0], 0);
  assert.equal(result.at(-1), points.length - 1);
  assert.deepEqual(result, Array.from(new Set(result)).sort((a, b) => a - b));
  assert.ok(result.every(index => Number.isInteger(index) && index >= 0 && index < points.length));
  for (const index of keep) assert.ok(result.includes(index));
  for (let index = 1; index < result.length; index++) {
    const from = result[index - 1], to = result[index];
    if (!Number.isFinite(points[from][2]) || !Number.isFinite(points[to][2])) continue;
    let duplicate = false, constant = true;
    for (let slot = from + 1; slot <= to; slot++) {
      assert.ok(Number.isFinite(points[slot][2]), 'never bridge unknown heights');
      if (points[slot][0] !== points[from][0] || points[slot][1] !== points[from][1]) constant = false;
      if (points[slot][0] === points[slot - 1][0] && points[slot][1] === points[slot - 1][1]) duplicate = true;
    }
    if (duplicate) assert.ok(constant, 'omitted duplicate interiors may not hide a real horizontal leg');
  }
  assert.equal(JSON.stringify(points), before);
  return result;
}

test('short inputs return every original slot unchanged and named vertices remain exact without mutation', () => {
  const points = straight([0, null, 3, 8, null, 5]);
  Object.freeze(points); points.forEach(Object.freeze);
  assert.deepEqual(checked(points, 6, [2, 4]), [0, 1, 2, 3, 4, 5]);
  const long = straight(Array.from({ length: 40 }, (_, index) => index));
  const keep = Object.freeze([7, 18, 25, 7]);
  assert.deepEqual(checked(long, 5, keep), [0, 7, 18, 25, 39]);
  assert.deepEqual(keep, [7, 18, 25, 7]);
  assert.deepEqual(checked(straight([10, 10, 10]), 2), [0, 2]);
});

test('straight GPS preserves an actual summit and valley instead of flattening their elevations', () => {
  for (const heights of [[100, 120, 180, 250, 170, 120, 100], [200, 180, 130, 50, 120, 180, 200]]) {
    const points = straight(heights), result = checked(points, 3);
    assert.deepEqual(result, [0, 3, 6]);
    assert.equal(points[result[1]][2], heights[3]);
  }
  const points = straight([100, 140, 80, 300, 200, 50, 120, 180, 100]);
  const result = checked(points, 4);
  assert.ok(result.includes(3), 'global maximum has priority');
  assert.ok(result.includes(5), 'global minimum has priority');
});

test('missing-height runs use one internal separator and prioritize first and last measured run heights', () => {
  const points = straight([null, null, 100, 110, 120, null, null, null, 80, 90, 100, undefined, null]);
  const result = checked(points, 8);
  assert.ok(result.includes(5));
  assert.equal(result.filter(index => [5, 6, 7].includes(index)).length, 1);
  assert.deepEqual(checked(straight([100, null, null, null, 200]), 3, [2]), [0, 2, 4], 'named missing vertex already separates the gap');
  for (const index of [2, 4, 8, 10]) assert.ok(result.includes(index));
  const noExtraEnds = checked(straight([null, null, 100, 110, 120, null, null]), 2);
  assert.deepEqual(noExtraEnds, [0, 6]);
  assert.throws(() => coursePoints(straight([100, null, 200, null, 150]), 3), /elevation gap.*Split.*ignore heights/);
  assert.throws(() => coursePoints(straight([100, null, 200, null, 150, 160]), 4, [2]), /Split/);
});

test('finite duplicate-location breaks keep both sides and gaps remain separate in forward and reverse travel', () => {
  const points = [[-120, 40, 100], [-119.9999, 40, 110], [-119.9999, 40, 150], [-119.9998, 40, 160],
    [-119.9997, 40, null], [-119.9996, 40, null], [-119.9995, 40, 180], [-119.9994, 40, 200]];
  for (const source of [points, points.slice().reverse()]) {
    const result = checked(source, 7);
    const breakIndex = source.findIndex((point, index) => index && point[0] === source[index - 1][0]);
    assert.ok(result.includes(breakIndex - 1));
    assert.ok(result.includes(breakIndex));
  }
  assert.throws(() => coursePoints(points, 4), /Split/);
  const missing = [[-120, 40, 100], ...Array.from({ length: 50 }, () => [-119.9999, 40, null]), [-119.9998, 40, 120]];
  assert.deepEqual(checked(missing, 3), [0, 1, 51]);
});

test('all-missing courses and repeated null coordinates do not exhaust gap budgets', () => {
  const points = Array.from({ length: 1000 }, (_, index) => [-120 + Math.floor(index / 10) * 0.0001, 40, index % 2 ? null : undefined]);
  assert.deepEqual(checked(points, 2), [0, 999]);
  const omitted = Array.from({ length: 20 }, (_, index) => [-120 + index * 0.0001, 40]);
  assert.deepEqual(checked(omitted, 2), [0, 19]);
});

test('relative corners, returning loops and substantial heights outrank small horizontal wiggles', () => {
  const loop = [[-120, 40, 0], [-119.9995, 40, 0], [-119.999, 40, 0], [-119.999, 40.0005, 0],
    [-119.999, 40.001, 0], [-119.9995, 40.001, 0], [-120, 40.001, 0], [-120, 40.0005, 0], [-120, 40, 0]];
  assert.deepEqual(checked(loop, 5), [0, 2, 4, 6, 8]);
  const points = Array.from({ length: 101 }, (_, index) => [-120 + index * 0.0001, 40 + (index % 2) * 0.000001,
    index <= 50 ? index * 2 : (100 - index) * 2]);
  const result = checked(points, 3);
  assert.deepEqual(result, [0, 50, 100]);
  const returning = [[-120, 40, 100], [-119.9999, 40, 101], [-119.9998, 40, 102], [-119.9999, 40, 101], [-120, 40, 100]];
  assert.deepEqual(checked(returning, 3), [0, 2, 4]);
});

test('gradual changing grades keep measured intermediate heights and real hill direction in either order', () => {
  const points = Array.from({ length: 121 }, (_, index) => [-120 + index * 0.0001, 40, 100 + index * index / 100]);
  for (const source of [points, points.slice().reverse()]) {
    const result = checked(source, 160);
    assert.equal(result.length, source.length, 'within budget every measured height is retained');
    const reduced = checked(source, 40).map(index => source[index]);
    assert.ok(reduced.length > 3);
    const hills = courseHills(reduced);
    assert.ok(hills.complete);
    assert.ok(hills.hills.length);
    assert.equal(Math.sign(hills.hills[0].change), source === points ? 1 : -1);
    assert.equal(hills.maxElevation, 244);
  }
});

test('100000-point elevated input remains iterative, bounded, deterministic and keeps explicit required vertices', () => {
  const points = Array.from({ length: 100000 }, (_, index) => [-120 + index * 0.0000001,
    40 + Math.sin(index / 400) * 0.0001, 200 + Math.sin(index / 1000) * 80 + index / 100000]);
  const keep = [123, 50000, 87654];
  const result = checked(points, 160, keep);
  assert.equal(result.length, 160);
  assert.deepEqual(coursePoints(points, 160, keep), result);
});


test('zero and negative measured extrema stay distinct from omitted heights and negligible error stops refinement', () => {
  const points = straight([null, 0, 10, 30, 0, -20, -10, null, null]);
  const result = checked(points, 7);
  assert.ok(result.includes(3));
  assert.ok(result.includes(5));
  assert.ok(result.includes(1));
  const flat = Array.from({ length: 100 }, (_, index) => [-120 + index * 0.0001, 40, 0]);
  assert.deepEqual(checked(flat, 160), Array.from({ length: 100 }, (_, index) => index));
  assert.deepEqual(checked(flat, 20), [0, 99]);
});


test('long finite idle blocks keep both boundaries, named interiors and height extrema in either travel order', () => {
  const points = straight([100, 101, 102, 103]);
  for (let i = 0; i < 240; i++) points.push([-119.9997, 40, i < 120 ? 103 : 203]);
  for (let i = 1; i <= 10; i++) points.push([-119.9997 + i * 0.0001, 40, 153 + i]);
  for (const reversed of [false, true]) {
    const source = reversed ? points.slice().reverse() : points;
    const index = value => reversed ? points.length - 1 - value : value;
    const result = checked(source, 8, [index(100)]);
    assert.ok(result.includes(index(3)), 'stationary block starts explicitly');
    assert.ok(result.includes(index(243)), 'stationary block ends explicitly');
    assert.ok(result.includes(index(100)), 'named interior remains exact');
    assert.ok(result.some(i => source[i][2] === 203), 'measured high point remains visible');
    assert.ok(result.length < 8);
  }
  const small = points.slice(0, 12);
  assert.deepEqual(checked(small, 160), Array.from({ length: 12 }, (_, index) => index));
  const separate = Array.from({ length: 100 }, (_, index) => [[-120 + index * 0.0001, 40, 100], [-120 + index * 0.0001, 40, 105]]).flat();
  assert.throws(() => coursePoints(separate, 160), /elevation gap.*Split.*ignore heights/);
});

test('adversarial 35000-point XY-only geometry stays bounded without recursive simplification', () => {
  const points = Array.from({ length: 35000 }, (_, index) => [-120 + index * 0.0000001, 40 + (index % 2) * 0.0001]);
  const result = checked(points, 160, [17500]);
  assert.equal(result.length, 160);
  assert.ok(result.includes(17500));
});
