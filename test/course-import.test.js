import test from 'node:test';
import assert from 'node:assert/strict';
import { validateArea } from '../common/areas.js';
import { navigation } from '../common/navigation.js';
import { courseHills, hillAt } from '../common/hills.js';
import { courseSegments, courseFromSegment } from '../setting/courses.js';

const ridge = {
  name: 'Synthetic ridge', source: 'Test fixture', routes: [],
  approach: [100, 150, 200, 125, 100].map((height, i) => [-119.4, 37.7 + i * 0.00204, height]),
  waypoints: [{ index: 0, name: 'Start' }, { index: 1, name: 'Mid' }, { index: 3, name: 'Camp' }]
};
const fix = point => ({ lon: point[0], lat: point[1] });
const near = (actual, expected, tolerance = 0.001) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
const midpoint = (a, b) => ({ lon: (a[0] + b[0]) / 2, lat: (a[1] + b[1]) / 2 });

function checkProfile(model) {
  near(model.ascent, 100); near(model.descent, 100);
  assert.equal(model.minElevation, 100); assert.equal(model.maxElevation, 200);
  assert.equal(model.profileSummary, 'Elevation 100–200 m');
  assert.ok(model.totalDistance > 890 && model.totalDistance < 920);
  const hills = courseHills(model.path, model.cumulative);
  near(hills.gain, 100); near(hills.loss, 100);
  assert.equal(hills.maxElevation, 200); assert.equal(hills.complete, true);
  assert.equal(hills.hills.length, 2);
  near(hills.hills[0].change, 100); near(hills.hills[1].change, -100);
  return hills;
}

test('the summit and named stops survive offline watch and phone round trips', () => {
  const area = validateArea(ridge), saved = JSON.stringify(area);
  assert.deepEqual(validateArea(saved), area);
  for (const reverseApproach of [false, true]) {
    const model = navigation({}, area, null, 'approach', 0, { reverseApproach });
    checkProfile(model);
    assert.equal(model.status, 'Waiting for GPS');
    assert.deepEqual(model.sections.map(stop => stop.name), reverseApproach ? ['Camp', 'Mid', 'Start'] : ['Start', 'Mid', 'Camp']);
    for (const stop of model.sections) {
      const at = navigation({}, area, fix(model.path[stop.index]), 'approach', stop.index, { reverseApproach });
      assert.equal(at.atWaypoint.name, stop.name);
      assert.equal(at.nextWaypoint.metres, 0);
    }
    const hills = courseHills(model.path, model.cumulative);
    for (const [index, hill] of hills.hills.entries()) {
      const leg = hill.from;
      const location = midpoint(model.path[leg], model.path[leg + 1]);
      const live = navigation({}, area, location, 'approach', leg + 1, { reverseApproach });
      const current = hillAt(live, hills.hills);
      assert.ok(current);
      assert.equal(current.index, index);
      assert.equal(Math.sign(current.change), Math.sign(hill.change));
      assert.ok(current.remaining > 0 && current.remaining <= hill.distance);
      assert.ok(current.percent >= 0 && current.percent <= 100);
    }
  }
  // Treat the prepared geometry as an explicitly recorded synthetic phone trace.
  const session = { mode: 'Outdoor', phase: 'finished', current: null, attempts: [], pausedMs: 0,
    startedAt: 1000000, finishedAt: 1000000 + (area.approach.length - 1) * 60000, traceInterval: 60,
    trace: area.approach.map((point, index) => [index * 60, null, point[2], point[1], point[0]]) };
  const sessionBefore = JSON.stringify(session), [section] = courseSegments(session);
  assert.ok(section);
  const phone = courseFromSegment(section, 'SYNTHETIC phone round trip');
  assert.deepEqual(phone.approach, area.approach);
  checkProfile(navigation({}, phone, null, 'approach'));
  assert.equal(JSON.stringify(session), sessionBefore);
  assert.equal(JSON.stringify(area), saved);
});

test('a course with missing heights invents no elevation or hills', () => {
  const area = validateArea({ ...ridge, approach: ridge.approach.map(([lon, lat]) => [lon, lat, null]) });
  assert.ok(area.approach.every(point => point[2] === null));
  for (const reverseApproach of [false, true]) {
    const model = navigation({}, area, fix(area.approach[0]), 'approach', 0, { reverseApproach });
    assert.equal(model.profileSummary, 'No elevation data available');
    assert.equal(model.minElevation, null); assert.equal(model.maxElevation, null);
    const hills = courseHills(model.path, model.cumulative);
    assert.deepEqual(hills.hills, []); assert.equal(hills.gain, null); assert.equal(hills.loss, null);
    assert.equal(hills.maxElevation, null); assert.equal(hills.complete, false);
    assert.equal(hillAt(model, hills.hills), null);
  }
  assert.deepEqual(validateArea(JSON.stringify(area)), area);
});
