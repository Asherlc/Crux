import test from 'node:test';
import assert from 'node:assert/strict';
import { courseHills, hillAt } from '../common/hills.js';
import { navigation } from '../common/navigation.js';
import { rangeTo } from '../common/outdoor.js';

// One 100 m leg at the equator, using the same spherical distance as navigation.
const metresPerDegree = rangeTo({ lat: 0, lon: 10 }, { lat: 0, lon: 11 }).metres;
const pathOf = (heights, step = 100) => heights.map((height, i) => [10 + i * step / metresPerDegree, 0, height]);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);
const indices = result => result.hills.map(hill => [hill.from, hill.to]);
function modelAt(path, index, fraction = 0) {
  const lon = path[index][0] + (path[index + 1][0] - path[index][0]) * fraction;
  return navigation({}, { approach: path }, { lon, lat: 0 }, 'approach');
}

test('planned totals and signed hills preserve input and cached cumulative geometry', () => {
  const path = pathOf([0, 11, 22, 11, 0]);
  const before = JSON.stringify(path), model = modelAt(path, 0);
  const result = courseHills(path, model.cumulative);
  assert.deepEqual(indices(result), [[0, 2], [2, 4]]);
  assert.equal(result.gain, 22); assert.equal(result.loss, 22); assert.equal(result.complete, true);
  near(result.distance, 400);
  for (const [i, sign] of [[0, 1], [1, -1]]) {
    const hill = result.hills[i];
    near(hill.distance, 200); near(hill.change, sign * 22); near(hill.grade, sign * 11);
    near(hill.start, i * 200); near(hill.end, (i + 1) * 200);
    assert.equal(hill.difficulty, 'Steep'); assert.ok(Number.isInteger(hill.color));
  }
  assert.equal(JSON.stringify(path), before);
  assert.deepEqual(courseHills(path), result);
  const reversed = courseHills(path.slice().reverse());
  assert.deepEqual(indices(reversed), [[0, 2], [2, 4]]);
  const ascent = pathOf([0, 10, 20]);
  near(courseHills(ascent.slice().reverse()).hills[0].change, -20);
});

test('five metre reversals split runs and smaller dips merge without duplicate rises', () => {
  assert.deepEqual(indices(courseHills(pathOf([0, 12, 8, 20, 15, 0]))), [[0, 3], [3, 5]]);
  const exact = courseHills(pathOf([0, 15, 10, 25]));
  assert.deepEqual(indices(exact), [[0, 1], [2, 3]]);
  assert.equal(exact.gain, 30); assert.equal(exact.loss, 5);
  assert.deepEqual(indices(courseHills(pathOf([0, 0, 0, 10, 20, 20, 20, 10, 0, 0]))), [[2, 4], [6, 8]]);
  assert.equal(courseHills(pathOf([0, 4, 0, 4, 0])).hills.length, 0);
});

test('missing heights, invalid points and repeated legs are hard breaks without inferred bridges', () => {
  const path = pathOf([0, 10, null, 50, 60]);
  const result = courseHills(path);
  assert.deepEqual(indices(result), [[0, 1], [3, 4]]);
  assert.equal(result.gain, 20); assert.equal(result.loss, 0); assert.equal(result.complete, false);
  near(result.distance, 400);
  const duplicate = pathOf([0, 10, 20, 30]); duplicate[2] = [...duplicate[1]];
  assert.deepEqual(indices(courseHills(duplicate)), [[0, 1], [2, 3]]);
  assert.equal(courseHills(duplicate).complete, false);
  for (const bad of [null, [181, 0, 100], [0, 91, 100], [NaN, 0, 100]]) {
    const broken = pathOf([0, 10, 100, 200, 210]); broken[2] = bad;
    assert.deepEqual(indices(courseHills(broken)), [[0, 1], [3, 4]]);
    assert.equal(courseHills(broken).gain, 20);
  }
  assert.equal(courseHills(pathOf([null, NaN, Infinity])).gain, null);
  assert.equal(courseHills(pathOf([null, NaN, Infinity])).loss, null);
  assert.deepEqual(courseHills(null), { hills: [], gain: null, loss: null, complete: false, distance: 0, maxElevation: null });
  assert.equal(courseHills([[0, 0, 20]]).complete, false);
  assert.equal(courseHills(pathOf([5, 5])).gain, 0);
});

test('distance, net change and grade thresholds filter hills and assign four signed ratings', () => {
  const ratings = [[3, 'Gentle'], [6, 'Moderate'], [10, 'Steep'], [15, 'Very steep']];
  const colors = new Set();
  for (const [grade, difficulty] of ratings) {
    const path = pathOf([0, grade * 10], 1000);
    for (const points of [path, path.slice().reverse()]) {
      const hill = courseHills(points, [0, 1000]).hills[0];
      assert.equal(hill.difficulty, difficulty); near(Math.abs(hill.grade), grade); colors.add(hill.color);
    }
  }
  assert.equal(colors.size, 4);
  assert.equal(courseHills(pathOf([0, 20], 99)).hills.length, 0);
  assert.equal(courseHills(pathOf([0, 9], 100)).hills.length, 0);
  assert.equal(courseHills(pathOf([0, 29], 1000)).hills.length, 0);
  assert.equal(courseHills(pathOf([0, 10]), [0, 100]).hills.length, 1);
});

test('real navigation projection interpolates planned rise and local grade without mutating models', () => {
  const path = pathOf([0, 10, 20]), model = modelAt(path, 0, 0.5);
  assert.equal(model.projection.index, 0); near(model.projection.fraction, 0.5);
  const hills = courseHills(model.path, model.cumulative).hills;
  const before = JSON.stringify({ model, hills }), current = hillAt(model, hills);
  assert.equal(current.index, 0); assert.equal(current.hill, hills[0]);
  near(current.remaining, 150); near(current.change, 15); near(current.grade, 10); near(current.percent, 25);
  assert.equal(JSON.stringify({ model, hills }), before);
  const returning = navigation({ returnPath: path.slice().reverse() }, {}, { lat: 0, lon: path[1][0] }, 'return');
  const down = hillAt(returning, courseHills(returning.path, returning.cumulative).hills);
  assert.ok(down.change < 0); assert.ok(down.grade < 0); near(down.percent, 50);
});

test('half-open apex boundaries use the next hill even on preceding fraction one', () => {
  const path = pathOf([0, 10, 20, 10, 0]), model = modelAt(path, 1, 1);
  assert.equal(model.projection.index, 1); near(model.projection.fraction, 1);
  const hills = courseHills(model.path, model.cumulative).hills;
  const atApex = hillAt(model, hills);
  assert.equal(atApex.index, 1); near(atApex.percent, 0); near(atApex.change, -20); near(atApex.grade, -10);
  assert.equal(hillAt(modelAt(path, 3, 1), hills), null);
  assert.equal(hillAt(modelAt(path, 0, 0), hills).percent, 0);
});

test('off-course, absent fixes, track mode and missing current legs have no hill progress', () => {
  const path = pathOf([0, 10, null, 30, 40]), model = modelAt(path, 0, 0.5);
  const hills = courseHills(model.path, model.cumulative).hills;
  for (const changed of [{ fix: null }, { mode: 'track' }, { offTrack: true }, { outsideMap: true }, { projection: null },
    { projection: { ...model.projection, metres: 21 } }, { projection: { ...model.projection, fraction: NaN } },
    { projection: { ...model.projection, along: 999 } }]) assert.equal(hillAt({ ...model, ...changed }, hills), null);
  assert.equal(hillAt(navigation({}, { approach: path }, null, 'approach'), hills), null);
  assert.equal(hillAt(navigation({}, { approach: path }, { lat: 0.001, lon: path[0][0] }, 'approach'), hills), null);
  assert.equal(hillAt(modelAt(path, 1, 0.5), hills), null);
  assert.equal(hillAt(modelAt(path, 2, 0.5), hills), null);
  assert.equal(hillAt(modelAt(path, 3, 0.5), hills).index, 1);
});

test('tiny merged dips keep signed local grade within the overall hill direction', () => {
  const up = pathOf([0, 20, 17, 30]);
  const model = modelAt(up, 1, 0.5), current = hillAt(model, courseHills(up).hills);
  near(current.grade, -3); near(current.change, 11.5);
  const down = up.slice().reverse(), returning = modelAt(down, 1, 0.5);
  assert.ok(hillAt(returning, courseHills(down).hills).grade > 0);
});


test('hard breaks cannot reuse an old extreme and plateaus remain outside retained hills', () => {
  const path = pathOf([0, 20, null, 100, 110, 110, 110]);
  assert.deepEqual(indices(courseHills(path)), [[0, 1], [3, 4]]);
  const flat = courseHills(pathOf([0, 0, 0]));
  assert.deepEqual(flat.hills, []); assert.equal(flat.complete, true);
  assert.equal(flat.gain, 0); assert.equal(flat.loss, 0);
  const tooShort = pathOf([0, 5, 0, -5, 0], 10);
  assert.deepEqual(courseHills(tooShort).hills, []);
  const cumulative = [0, 100, 200];
  const supplied = courseHills(pathOf([0, 10, 20]), cumulative);
  assert.deepEqual(cumulative, [0, 100, 200]);
  assert.equal(supplied.hills[0].grade, 10);
  for (const bad of [[0, NaN, 200], [0, 200, 100], [0, 100], [0, , 200]]) {
    assert.deepEqual(courseHills(pathOf([0, 10, 20]), bad), courseHills(pathOf([0, 10, 20])));
  }
});


test('one shared maximum uses every finite height at valid points including isolated, negative and zero values', () => {
  for (const [heights, maximum] of [
    [[0, 20, 5], 20], [[-100, -20, -50], -20], [[0, 0], 0], [[null, -12, null], -12],
    [[null, NaN, Infinity, -Infinity], null], [[-Number.MAX_VALUE, Number.MAX_VALUE], Number.MAX_VALUE],
    [[Number.MIN_VALUE], Number.MIN_VALUE],
  ]) {
    const path = pathOf(heights), before = path.map(row => row.slice());
    for (const points of [path, path.slice().reverse()]) {
      const result = courseHills(points);
      assert.equal(result.maxElevation, maximum);
      assert.notEqual(result.maxElevation, -Infinity);
      assert.ok(result.hills.every(hill => !Object.hasOwn(hill, 'maxElevation')));
    }
    assert.deepEqual(path, before);
  }
  for (const invalid of [[181, 0, 9000], [10, 91, 9000], [0, 0, 9000], null, [NaN, 0, 9000]]) {
    const path = pathOf([-30, -20, -10]); path[1] = invalid;
    assert.equal(courseHills(path).maxElevation, -10);
  }
  const lone = courseHills([[10, 40, -7]]);
  assert.equal(lone.maxElevation, -7); assert.equal(lone.gain, null); assert.equal(lone.loss, null); assert.equal(lone.complete, false);
});
