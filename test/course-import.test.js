import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareGPX } from '../.tools/terrain.js';
import { validateArea } from '../common/areas.js';
import { navigation } from '../common/navigation.js';
import { courseHills, hillAt } from '../common/hills.js';
import { courseSegments, courseFromSegment } from '../setting/courses.js';

// This is deliberately only an extractor for ridge.gpx's fixed, simple rows.
// Browser QA exercises the real DOMParser rather than a second XML parser here.
function fixture() {
  const xml = readFileSync(new URL('../examples/ridge.gpx', import.meta.url), 'utf8');
  assert.match(xml, /<gpx version="1\.1" creator="Crux synthetic test fixture" xmlns="http:\/\/www\.topografix\.com\/GPX\/1\/1">/);
  assert.match(xml, /SYNTHETIC ridge demo - fictitious/);
  assert.match(xml, /Not a real route\. Do not navigate\./);
  assert.equal((xml.match(/<trkseg>/g) || []).length, 1);
  const points = [], names = [];
  const rows = /^    <trkpt lat="(-?[\d.]+)" lon="(-?[\d.]+)"><ele>(\d+)<\/ele>(?:<name>(Start|Mid|Camp)<\/name>)?<\/trkpt>$/gm;
  for (const match of xml.matchAll(rows)) {
    if (match[4]) names.push({ index: points.length, name: match[4] });
    points.push([Number(match[2]), Number(match[1]), Number(match[3])]);
  }
  assert.equal(points.length, (xml.match(/<trkpt /g) || []).length);
  return { name: 'SYNTHETIC ridge demo - fictitious', points, names, saved: [], named: names.length,
    omitted: { malformed: 0, excess: 0, far: 0, duplicate: 0, other: 0 } };
}
const pack = prepared => validateArea({ name: 'SYNTHETIC ridge demo - fictitious', source: 'Fictitious GPX test only',
  routes: [], approach: prepared.approach, waypoints: prepared.waypoints });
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

test('the tiny GPX is a straight fictitious northbound run with an unnamed apex and small raw reversals', () => {
  const segment = fixture(), { points, names } = segment;
  assert.equal(points.length, 241);
  assert.deepEqual(points[0], [-119.4, 37.7, 100]);
  assert.deepEqual(points[240], [-119.4, 37.70816, 100]);
  assert.ok(points.every((point, index) => point[0] === -119.4 && (!index || point[1] > points[index - 1][1])));
  assert.equal(Math.min(...points.map(point => point[2])), 100);
  assert.equal(Math.max(...points.map(point => point[2])), 200);
  assert.deepEqual(points.flatMap((point, index) => point[2] === 200 ? [index] : []), [120]);
  assert.deepEqual(names, [{ index: 0, name: 'Start' }, { index: 64, name: 'Mid' }, { index: 208, name: 'Camp' }]);
  assert.ok(!names.some(stop => stop.index === 120));
  const raw = courseHills(points);
  assert.equal(raw.gain, 117); assert.equal(raw.loss, 117);
});

test('default smoothing retains the unnamed summit and named stops through offline watch and phone round trips', () => {
  const segment = fixture(), before = JSON.stringify(segment);
  const prepared = prepareGPX(segment);
  assert.deepEqual(prepared, prepareGPX(segment, 'smooth'));
  assert.equal(JSON.stringify(segment), before);
  assert.ok(prepared.approach.length <= 160 && prepared.approach.length < segment.points.length);
  assert.ok(prepared.approach.some(point => point[1] === segment.points[120][1] && point[2] === 200));
  assert.deepEqual(prepared.omitted, segment.omitted);
  assert.deepEqual(prepared.waypoints.map(stop => stop.name), ['Start', 'Mid', 'Camp']);
  const area = pack(prepared), saved = JSON.stringify(area);
  assert.deepEqual(validateArea(saved), area);
  for (const stop of prepared.waypoints) {
    const original = segment.names.find(name => name.name === stop.name);
    assert.deepEqual(area.approach[stop.index].slice(0, 2), segment.points[original.index].slice(0, 2));
  }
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
  assert.equal(JSON.stringify(segment), before);
});

test('original mode keeps every retained source height and ignore mode invents no elevation or hills', () => {
  const segment = fixture(), before = JSON.stringify(segment);
  const original = prepareGPX(segment, 'original');
  assert.ok(original.approach.length <= 160);
  const originalArea = pack(original);
  assert.deepEqual(validateArea(JSON.stringify(originalArea)), originalArea);
  for (const point of original.approach) {
    const source = segment.points.find(row => row[0] === point[0] && row[1] === point[1]);
    assert.ok(source); assert.equal(point[2], source[2]);
  }
  assert.ok(original.approach.some(point => point[2] === 200));
  assert.deepEqual(original.waypoints.map(stop => stop.name), ['Start', 'Mid', 'Camp']);
  const ignored = prepareGPX(segment, 'none'), area = pack(ignored);
  assert.ok(area.approach.every(point => point[2] === null));
  assert.deepEqual(ignored.waypoints.map(stop => stop.name), ['Start', 'Mid', 'Camp']);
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
  assert.equal(JSON.stringify(segment), before);
});
