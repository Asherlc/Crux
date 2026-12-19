import test from 'node:test';
import assert from 'node:assert/strict';
import { readTcx } from '../.tools/read-tcx.js';

const NS = 'http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2';
const start = Date.UTC(2026, 11, 18, 10);
const iso = seconds => new Date(start + seconds * 1000).toISOString();
// The browser owns XML parsing. Fixtures exercise the real decoder against a
// namespace-aware DOM boundary without installing another XML implementation.
function node(localName, children = [], value = '', attributes = {}, namespaceURI = NS) {
  return { localName, namespaceURI, children, textContent: value,
    getAttribute: key => attributes[key] ?? null,
    getElementsByTagNameNS(ns, name) {
      return children.flatMap(child => ((ns === '*' || child.namespaceURI === ns) && child.localName === name ? [child] : [])
        .concat(child.getElementsByTagNameNS(ns, name)));
    },
  };
}
const scalar = (name, value) => node(name, [], String(value));
const heart = (name, value) => node(name, [scalar('Value', value)]);
const position = (lat = 45, lon = -120) => node('Position', [scalar('LatitudeDegrees', lat), scalar('LongitudeDegrees', lon)]);
function point(seconds, extras = []) {
  return node('Trackpoint', [...(seconds === null ? [] : [scalar('Time', iso(seconds))]), ...extras]);
}
function lap(seconds = 0, timer = 60, tracks = [], extras = []) {
  return node('Lap', [scalar('TotalTimeSeconds', timer), ...tracks.map(points => node('Track', points)), ...extras], '', { StartTime: iso(seconds) });
}
const activity = laps => node('Activity', [scalar('Id', iso(0)), ...laps], '', { Sport: 'Other' });
const root = activities => node('TrainingCenterDatabase', [node('Activities', activities)]);
function decode(tree, xml = '<TrainingCenterDatabase/>', documentExtras = {}) {
  const previous = globalThis.DOMParser;
  globalThis.DOMParser = class {
    parseFromString(text, type) {
      assert.equal(text, xml); assert.equal(type, 'application/xml');
      return { documentElement: tree, getElementsByTagNameNS: (ns, name) => tree.getElementsByTagNameNS(ns, name), ...documentExtras };
    }
  };
  try { return readTcx(xml); }
  finally { globalThis.DOMParser = previous; }
}
const recording = laps => decode(root([activity(laps)]))[0];

test('single lap decodes exact intermediate keys and independent measured channels', () => {
  const result = recording([lap(0, 60, [[
    point(0, [heart('HeartRateBpm', 1), scalar('AltitudeMeters', -500), position(45, 180)]),
    point(0.25, [heart('HeartRateBpm', 254)]),
    point(60, [scalar('AltitudeMeters', 12606.8), position(45, -180)]),
  ]], [scalar('DistanceMeters', 0), scalar('Calories', 0), heart('AverageHeartRateBpm', 120), heart('MaximumHeartRateBpm', 150), scalar('Intensity', 'Active')])]);
  assert.deepEqual(result, {
    format: 'TCX', sport: 'Other', startedAt: start, finishedAt: start + 60000, pausedMs: 0,
    trace: [[0, 1, -500, 45, 180], [0.25, 254, null, null, null], [60, null, 12606.8, 45, -180]],
    laps: [{ startedAt: start, finishedAt: start + 60000, category: 'active', avgHeartRate: 120, maxHeartRate: 150 }],
    warnings: ['TCX lap ends are estimated from timers, observations and subsequent lap starts'],
    distanceM: 0, calories: 0, avgHeartRate: 120, maxHeartRate: 150,
  });
  assert.equal(Object.hasOwn(result, 'gainM'), false);
  assert.equal(Object.hasOwn(result, 'pauses'), false);
});

test('summary-only recordings preserve actual timer data without invented trace or readings', () => {
  const result = recording([lap()]);
  assert.equal(result.finishedAt - result.startedAt, 60000);
  assert.deepEqual(result.trace, []);
  assert.deepEqual(result.laps, [{ startedAt: start, finishedAt: start + 60000, category: 'unknown' }]);
  for (const key of ['distanceM', 'calories', 'avgHeartRate', 'maxHeartRate', 'gainM', 'pauses']) assert.equal(Object.hasOwn(result, key), false);
  assert.match(result.warnings.join(' '), /estimated/);
});

test('explicit Track and Lap breaks keep null separators without treating missing observations as pauses', () => {
  const result = recording([
    lap(0, 20, [[point(0, [position()]), point(5, [position()])], [point(15, [position()])]]),
    lap(20, 10, [[point(20, [position()]), point(30, [position()])]], [scalar('Intensity', 'Resting')]),
  ]);
  assert.deepEqual(result.trace.map(row => row[0]), [0, 5, 10, 15, 17.5, 20, 30]);
  assert.deepEqual(result.trace.filter(row => row[1] === null && row[3] === null), [
    [10, null, null, null, null], [17.5, null, null, null, null],
  ]);
  assert.equal(result.pausedMs, 0);
  assert.deepEqual(result.laps.map(row => row.category), ['unknown', 'recovery']);
  const adjacent = recording([lap(0, 1, [[point(0)], [point(0.001)]])]);
  assert.deepEqual(adjacent.trace, [[0, null, null, null, null], [0.0005, null, null, null, null], [0.001, null, null, null, null]]);
  const late = recording([lap(0, 4294967, [[point(4294966.999, [position()])], [point(4294967, [position()])]])]);
  assert.equal(late.trace.length, 3);
  assert.ok(late.trace[1][0] > late.trace[0][0] && late.trace[1][0] < late.trace[2][0]);
  assert.deepEqual(late.trace[1].slice(1), [null, null, null, null]);
});

test('untimed samples are not assigned invented times and interrupt continuity', () => {
  const result = recording([lap(0, 10, [[point(0, [heart('HeartRateBpm', 100)]), point(null, [heart('HeartRateBpm', 150)]), point(10, [heart('HeartRateBpm', 120)])]])]);
  assert.deepEqual(result.trace, [[0, 100, null, null, null], [5, null, null, null, null], [10, 120, null, null, null]]);
  assert.match(result.warnings.join(' '), /Untimed/);
  const onlyUntimed = recording([lap(0, 10, [[point(null, [position()])]])]);
  assert.deepEqual(onlyUntimed.trace, []);
  assert.equal(onlyUntimed.finishedAt - start, 10000);
});

test('timer shortfall uses observation and next lap lower bounds with unknown pauses and no lap intervals', () => {
  const result = recording([lap(0, 10, [[point(0), point(20)]]), lap(30, 10, [[point(45)]])]);
  assert.equal(result.finishedAt, start + 45000);
  assert.equal(result.pausedMs, 25000);
  assert.deepEqual(result.laps, []);
  assert.equal(Object.hasOwn(result, 'pauses'), false);
  assert.match(result.warnings.join(' '), /pause locations are unknown/);
  assert.throws(() => recording([lap(0, 40), lap(30, 10)]), /overlap/);
  assert.throws(() => recording([lap(0, 10, [[point(31)]]), lap(30, 10)]), /overlap/);
});

test('lap distance and calories sum only complete measured summaries, including true zero', () => {
  const result = recording([
    lap(0, 10, [], [scalar('DistanceMeters', 0), scalar('Calories', 0), heart('AverageHeartRateBpm', 100), heart('MaximumHeartRateBpm', 110)]),
    lap(10, 20, [], [scalar('DistanceMeters', 12.5), scalar('Calories', 20), heart('AverageHeartRateBpm', 120), heart('MaximumHeartRateBpm', 130)]),
  ]);
  assert.equal(result.distanceM, 12.5); assert.equal(result.calories, 20); assert.equal(result.maxHeartRate, 130);
  assert.equal(Object.hasOwn(result, 'avgHeartRate'), false);
  assert.match(result.warnings.join(' '), /Multi-lap average/);
  const missing = recording([lap(0, 10, [], [scalar('DistanceMeters', 12), scalar('Calories', 2)]), lap(10, 10)]);
  for (const key of ['distanceM', 'calories']) assert.equal(Object.hasOwn(missing, key), false);
});

test('Crux required-zero notes preserve unknown measurements instead of converting them to zero', () => {
  const result = recording([lap(0, 10, [], [scalar('DistanceMeters', 0), scalar('Calories', 0),
    scalar('Notes', 'Crux recorded activity. Sport Other.\nDistance is unmeasured. TCX requires DistanceMeters 0.\nCalories are unmeasured. TCX requires Calories 0.')])]);
  assert.equal(Object.hasOwn(result, 'distanceM'), false);
  assert.equal(Object.hasOwn(result, 'calories'), false);
});

test('only direct TCX v2 structure is traversed and foreign descendant measurements cannot inject data', () => {
  const foreign = node('Track', [point(5, [heart('HeartRateBpm', 250)])], '', {}, 'https://foreign.invalid');
  const nested = node('Extensions', [node('Track', [point(6, [heart('HeartRateBpm', 250)])])]);
  const tree = root([activity([lap(0, 10, [[point(0)]], [foreign, nested,
    node('DistanceMeters', [], '999', {}, 'https://foreign.invalid')])])]);
  assert.equal(decode(tree)[0].trace.length, 1);
  assert.equal(Object.hasOwn(decode(tree)[0], 'distanceM'), false);
  tree.children.push(node('Extensions', [node('Activities', [activity([lap()])])]));
  assert.equal(decode(tree).length, 1);
  const wrongRoot = root([activity([lap()])]); wrongRoot.namespaceURI = 'https://foreign.invalid';
  assert.throws(() => decode(wrongRoot), /TCX v2/);
  assert.throws(() => decode(node('TrainingCenterDatabase', [node('Extensions', [node('Activities', [activity([lap()])])])])), /Activities/);
});

test('known namespace prefixes are accepted by namespace URI, multiple activities remain independent', () => {
  const tree = root([activity([lap()]), activity([lap(120, 10)])]);
  tree.prefix = 'tcx'; tree.children[0].prefix = 'tcx';
  const result = decode(tree);
  assert.equal(result.length, 2);
  assert.equal(result[1].startedAt, start + 120000);
  result[0].trace.push([0, null, null, null, null]);
  assert.equal(result[1].trace.length, 0);
});

test('malformed XML, DTD, custom entities, parser absence and oversized UTF8 input fail explicitly', () => {
  const tree = root([activity([lap()])]);
  for (const xml of ['<!DOCTYPE tcx><tcx/>', '<!ENTITY x "hi">', '<tcx>&custom;</tcx>', 'x'.repeat(16 * 1024 * 1024 + 1), 'é'.repeat(9 * 1024 * 1024)]) {
    assert.throws(() => decode(tree, xml), /DTD|entities|16 MiB/);
  }
  assert.throws(() => decode(tree, '<bad>', { getElementsByTagNameNS: () => [node('parsererror')] }), /Malformed/);
  assert.throws(() => decode(tree, '<tcx/>', { doctype: {} }), /Malformed/);
  const previous = globalThis.DOMParser; delete globalThis.DOMParser;
  try { assert.throws(() => readTcx('<tcx/>'), /DOMParser/); } finally { globalThis.DOMParser = previous; }
  assert.equal(decode(tree, '<tcx>safe &amp; &lt; &#65; &#x41;</tcx>').length, 1);
  assert.throws(() => readTcx(null), /text/);
});

test('invalid calendar dates, absent zones, precision, reversals and duplicate times are rejected', () => {
  for (const value of ['2026-02-30T00:00:00Z', '2026-13-01T00:00:00Z', '2026-01-01T24:00:00Z',
    '2026-01-01T00:00:60Z', '2026-01-01T00:00:00', '2026-01-01T00:00:00.0001Z',
    '2026-01-01T00:00:00+15:00', '2026-01-01T00:00:00+14:01', '1969-12-31T00:00:00Z', 'NaN']) {
    const bad = lap(); bad.getAttribute = () => value;
    assert.throws(() => recording([bad]), /TCX/);
  }
  const valid = lap(); valid.getAttribute = () => '2026-12-18T11:00:00+01:00';
  assert.equal(recording([valid]).startedAt, start);
  for (const points of [[point(-1)], [point(5), point(4)], [point(0), point(0)]]) assert.throws(() => recording([lap(0, 10, [points])]), /unique increasing/);
  assert.throws(() => recording([lap(10, 10), lap(0, 10)]), /ordered/);
});

test('invalid numbers, partial positions and duplicate scalar fields never become missing or plausible values', () => {
  for (const extra of [heart('HeartRateBpm', 0), heart('HeartRateBpm', 255), heart('HeartRateBpm', 100.5),
    scalar('AltitudeMeters', -501), scalar('AltitudeMeters', 12606.9), scalar('AltitudeMeters', '1e3'),
    scalar('AltitudeMeters', 'NaN'), scalar('AltitudeMeters', ''), position(0, 0), position(91, 1),
    position(1, 181), node('Position', [scalar('LatitudeDegrees', 45)]),
    node('AltitudeMeters', [scalar('Injected', 1)], '10')]) {
    assert.throws(() => recording([lap(0, 10, [[point(0, [extra])]])]), /TCX/);
  }
  assert.throws(() => recording([lap(0, 10, [[point(0, [scalar('AltitudeMeters', 1), scalar('AltitudeMeters', 2)])]])]), /AltitudeMeters/);
  for (const extras of [[scalar('DistanceMeters', -1)], [scalar('Calories', 1.1)], [heart('AverageHeartRateBpm', 150), heart('MaximumHeartRateBpm', 100)]]) {
    assert.throws(() => recording([lap(0, 10, [], extras)]), /TCX/);
  }
  for (const timer of ['Infinity', '0x10', -1, 0.0001, 4294968, 0]) assert.throws(() => recording([lap(0, timer)]), /TCX/);
});

test('structural and numeric budgets are bounded without silently reducing source data', () => {
  assert.throws(() => decode(root([])), /1–100/);
  assert.throws(() => decode(root(Array.from({ length: 101 }, () => activity([lap()])))), /1–100/);
  assert.throws(() => recording([]), /1–500/);
  assert.throws(() => recording(Array.from({ length: 501 }, (_, i) => lap(i, 1))), /1–500/);
  const untimed = point(null);
  assert.equal(recording([lap(0, 1, [Array(100000).fill(untimed)])]).trace.length, 0);
  assert.throws(() => recording([lap(0, 1, [Array(100001).fill(untimed)])]), /100000/);
  assert.equal(recording([lap(0, 4294967)]).finishedAt - start, 4294967000);
  assert.throws(() => recording([lap(0, 4294967), lap(4294967, 1)]), /duration/);
});
