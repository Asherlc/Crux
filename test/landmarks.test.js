import test from 'node:test';
import assert from 'node:assert/strict';
import { PbfWriter, PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { downloadLandmarks, mergeLandmarks } from '../.tools/landmarks.js';
import { validateArea, bytes } from '../common/areas.js';
import { planTiles } from '../.tools/terrain.js';

const box = { west: -119.592, east: -119.58, south: 37.738, north: 37.75 };
const point = { lon: -119.586, lat: 37.744 };
const base = () => validateArea({ name: 'Practice', source: 'Original source', routes: [],
  approach: [[point.lon, point.lat, 100], [point.lon + 0.0002, point.lat, 110]], lines: [],
  waypoints: [{ index: 1, name: 'Original stop', alert: true }] });
const line = (name, offset = 0, kind = 'path', layer = 'street_labels') => ({ layer, properties: { kind, ...(name === undefined ? {} : { name }) },
  geometry: { type: 'LineString', coordinates: [[point.lon - 0.001, point.lat + offset], [point.lon + 0.001, point.lat + offset]] } });
const place = (name, offset = 0, properties = { amenity: 'parking' }) => ({ layer: 'pois', properties: { ...properties, ...(name === undefined ? {} : { name }) },
  geometry: { type: 'Point', coordinates: [point.lon, point.lat + offset] } });
const singlePlan = () => ({ z: 14, tiles: [{ x: 2749, y: 6334, z: 14, url: 'https://ignored.invalid/aws' }] });

// A small genuine MVT encoded with the installed stock PbfWriter, then decoded
// through the actual VectorTile/PbfReader path used for downloads.
function binaryTile() {
  const writer = new PbfWriter();
  writer.writeMessage(3, (_, layer) => {
    layer.writeVarintField(15, 2);
    layer.writeStringField(1, 'pois');
    layer.writeVarintField(5, 4096);
    layer.writeStringField(3, 'amenity');
    layer.writeMessage(4, (_, value) => value.writeStringField(1, 'parking'));
    layer.writeMessage(2, (_, feature) => {
      feature.writeVarintField(3, 1);
      feature.writePackedVarint(2, [0, 0]);
      feature.writePackedVarint(4, [9, 4096, 4096]);
    });
  });
  return writer.finish();
}
const response = (data = binaryTile()) => ({ ok: true, status: 200, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) });

test('actual binary parser downloads only projected tile coordinates and preserves original area/source', async () => {
  const original = base(), calls = [];
  const result = await downloadLandmarks(original, box, async (url, options) => { calls.push({ url, options }); return response(); }, singlePlan);
  assert.equal(result.placesAdded, 1);
  assert.equal(result.linesAdded, 0);
  assert.equal(result.area.osm, true);
  assert.equal(result.area.source, original.source);
  assert.deepEqual(result.area.approach, original.approach);
  assert.deepEqual(result.area.waypoints, original.waypoints);
  assert.equal(original.osm, undefined);
  assert.equal(calls[0].url, 'https://tiles.versatiles.org/tiles/osm-vector/14/2749/6334');
  assert.deepEqual(calls[0].options, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  const tile = new VectorTile(new PbfReader(binaryTile()));
  const geo = tile.layers.pois.feature(0).toGeoJSON(2749, 6334, 14).geometry;
  assert.deepEqual(result.area.places[0], { name: 'Parking', kind: 'Parking', point: { lon: geo.coordinates[0], lat: geo.coordinates[1] } });
});

test('tiny bounds extend 400 metres each side with correct longitude scale and require exact z14 plans', async () => {
  let captured;
  await downloadLandmarks(base(), { west: point.lon - 0.00001, east: point.lon + 0.00001, south: point.lat - 0.00001, north: point.lat + 0.00001 },
    async () => response(), bounds => { captured = bounds; return singlePlan(); });
  assert.ok(Math.abs(captured.north - point.lat - 400 / 111320) < 1e-10);
  assert.ok(Math.abs(captured.east - point.lon - 400 / (111320 * Math.cos(point.lat * Math.PI / 180))) < 1e-10);
  for (const plan of [{ z: 13, tiles: [{ x: 1, y: 1, z: 13 }] }, { z: 15, tiles: [{ x: 1, y: 1, z: 15 }] },
    { z: 14, tiles: [] }, { z: 14, tiles: Array(10).fill({ x: 1, y: 1, z: 14 }) },
    { z: 14, tiles: [{ x: -1, y: 1, z: 14 }] }, { z: 14, tiles: [{ x: 1, y: 1, z: 15 }] }]) {
    let fetched = false;
    await assert.rejects(downloadLandmarks(base(), box, async () => { fetched = true; }, () => plan));
    assert.equal(fetched, false);
  }
  for (const bounds of [{ west: 179.999, east: 179.9999, south: 1, north: 1.0001 },
    { west: 179, east: -179, south: 1, north: 2 }, { west: -130, east: -119, south: 37, north: 38 }]) {
    await assert.rejects(downloadLandmarks(base(), bounds, async () => response(), planTiles));
  }
});

test('sequential requests never retry and stop at HTTP, parse, blank or bounded binary failures', async () => {
  const plan = () => ({ z: 14, tiles: Array.from({ length: 3 }, (_, index) => ({ x: 2749 + index, y: 6334, z: 14 })) });
  const original = base(), before = JSON.stringify(original);
  for (const bad of [{ ok: false, status: 429 }, response(new Uint8Array()), response(Uint8Array.of(255)),
    response(new Uint8Array(1024 * 1024 + 1)), { ...response(), headers: { get: key => key === 'content-type' ? 'text/html' : null } }]) {
    let active = 0, maximum = 0, calls = 0;
    await assert.rejects(downloadLandmarks(original, box, async () => {
      calls++; active++; maximum = Math.max(maximum, active);
      await Promise.resolve(); active--;
      return calls === 1 ? response() : bad;
    }, plan));
    assert.equal(calls, 2);
    assert.equal(maximum, 1);
    assert.equal(JSON.stringify(original), before);
  }
  let cancelled = false, released = false;
  const large = { ok: true, body: { getReader: () => ({ read: async () => ({ value: new Uint8Array(1024 * 1024 + 1), done: false }),
    cancel: async () => { cancelled = true; }, releaseLock: () => { released = true; } }) } };
  await assert.rejects(downloadLandmarks(base(), box, async () => large, singlePlan), /1 MiB/);
  assert.ok(cancelled && released);
});

test('all tiles are collected before ranking named lines then distance, with only three unnamed trails', () => {
  const features = Array.from({ length: 13 }, (_, index) => line('Far ' + index, 0.002 + index * 0.0001));
  features.push(line('Nearest in last tile', 0));
  features.unshift(line(undefined, 0, 'path', 'streets'));
  const result = mergeLandmarks(base(), box, features);
  assert.equal(result.linesAdded, 12);
  assert.equal(result.area.lineLabels[0].name, 'Nearest in last tile');
  assert.ok(!result.area.lineLabels.some(label => label.name === 'Far 12'));
  const unnamed = mergeLandmarks(base(), box, Array.from({ length: 8 }, (_, index) => line(undefined, index * 0.0001, 'track', 'streets')));
  assert.equal(unnamed.linesAdded, 3);
  assert.equal(unnamed.area.lineLabels, undefined);
  assert.equal(unnamed.omitted, 5);
  const repeated = mergeLandmarks(unnamed.area, box, Array.from({ length: 8 }, (_, index) => line(undefined, index * 0.0001, 'track', 'streets')));
  assert.equal(repeated.linesAdded, 0);
  assert.equal(repeated.area, unnamed.area);
});

test('POIs use actual tags and peaks schema, never label generic rock or cliff as climbing crags', () => {
  const features = [place('Parking one'), place('Camp', 0.0001, { tourism: 'camp_site' }), place(undefined, 0.0002, { amenity: 'toilets' }),
    place('Fountain', 0.0003, { amenity: 'drinking_water' }), place('Hut', 0.0004, { tourism: 'wilderness_hut' }),
    place('Lookout', 0.0005, { tourism: 'viewpoint' }), place('Trailhead', 0.0006, { highway: 'trailhead' }),
    place('Climbing crag', 0.0007, { natural: 'cliff', sport: 'climbing' }),
    place('Rock', 0.0008, { natural: 'rock' }), place('Cliff', 0.0009, { natural: 'cliff' }),
    { ...place('Peak', 0.001, { kind: 'peak' }), layer: 'mountain_peaks' }];
  const result = mergeLandmarks(base(), box, features);
  assert.equal(result.placesAdded, 9);
  assert.equal(result.area.places.filter(place => place.kind === 'Crag').length, 1);
  assert.ok(result.area.places.some(place => place.name === 'Toilets' && place.kind === 'Toilets'));
  assert.ok(result.area.places.some(place => place.kind === 'Peak'));
  assert.ok(!result.area.places.some(place => place.name === 'Rock' || place.name === 'Cliff'));
});

test('clipped MultiLineString and disjoint clip runs never acquire false connections; dense lines simplify before caps', () => {
  const feature = line('Split');
  feature.geometry = { type: 'MultiLineString', coordinates: [
    [[-119.591, 37.739], [-119.591, 37.751], [-119.581, 37.751], [-119.581, 37.739]],
    [[-119.59, 37.74], [-119.588, 37.74]]
  ] };
  const result = mergeLandmarks(base(), box, [feature]);
  assert.equal(result.linesAdded, 3);
  assert.ok(result.area.lines.every(line => line.length >= 2 && line.every(point => point[0] >= box.west && point[0] <= box.east && point[1] >= box.south && point[1] <= box.north)));
  const dense = line('Dense');
  dense.geometry.coordinates = Array.from({ length: 1000 }, (_, index) => [point.lon - 0.001 + index * 0.000002, point.lat]);
  const simplified = mergeLandmarks(base(), box, [dense]);
  assert.equal(simplified.linesAdded, 1);
  assert.equal(simplified.area.lines[0].length, 2);
});

test('duplicate buffered lines and POIs are skipped without collapsing unrelated nearby places or mutating originals', () => {
  const original = base(), first = line('Named');
  const reverse = structuredClone(first); reverse.geometry.coordinates.reverse();
  const parking = place('Same parking');
  const nearby = place('Same parking', 0.00001);
  const result = mergeLandmarks(original, box, [line(undefined, 0, 'path', 'streets'), first, reverse, parking, parking, nearby]);
  assert.equal(result.linesAdded, 1); assert.equal(result.placesAdded, 2);
  assert.equal(result.area.lineLabels[0].name, 'Named');
  const repeated = mergeLandmarks(result.area, box, [first, reverse, parking, nearby]);
  assert.equal(repeated.area, result.area);
  assert.equal(repeated.linesAdded, 0); assert.equal(repeated.placesAdded, 0);
  assert.equal(repeated.omitted, 0);
  assert.equal(original.lines.length, 0); assert.equal(original.places, undefined);
  assert.equal(result.area.source, original.source);
});

test('alternating additions preserve original labels/places/contours/waypoints and all caps with omission counts', () => {
  const original = base();
  original.lines = [[[point.lon, point.lat], [point.lon, point.lat + 0.0001]]];
  original.lineLabels = [{ index: 0, kind: 'Trail', name: 'Original' }];
  original.places = [{ name: 'Original water', kind: 'Water', point }];
  original.contours = [{ elevation: 100, points: [[point.lon, point.lat], [point.lon + 0.001, point.lat]] }];
  const before = JSON.stringify(original);
  const features = [];
  for (let index = 0; index < 30; index++) features.push(line('Line ' + index, 0.0001 + index * 0.0001), place('Place ' + index, 0.0001 + index * 0.0001));
  const result = mergeLandmarks(original, box, features);
  assert.equal(result.linesAdded, 11); assert.equal(result.placesAdded, 23);
  assert.equal(result.omitted, 26);
  assert.deepEqual(result.area.lines[0], original.lines[0]);
  assert.deepEqual(result.area.lineLabels[0], original.lineLabels[0]);
  assert.deepEqual(result.area.places[0], original.places[0]);
  for (const key of ['source', 'routes', 'contours', 'waypoints', 'approach']) assert.deepEqual(result.area[key], original[key]);
  assert.equal(JSON.stringify(original), before);
  assert.deepEqual(result.area, validateArea(result.area));
});

test('near-cap areas keep every original byte of content and add only what validateArea accepts', () => {
  const original = base();
  original.source = 'S'.repeat(500);
  original.contours = [{ elevation: 100, points: [] }];
  const points = original.contours[0].points;
  while (points.length < 560) {
    points.push([-119.12345678901234, 37.12345678901234]);
    if (points.length < 2) continue;
    try { validateArea(original); } catch (_) { points.pop(); break; }
  }
  assert.ok(bytes(JSON.stringify(original)) > 22000);
  const before = JSON.stringify(original);
  const full = mergeLandmarks(original, box, [line('Trail'), place('Water', 0, { amenity: 'drinking_water' })]);
  assert.equal(full.linesAdded, 0); assert.equal(full.placesAdded, 0);
  assert.equal(full.area, original); assert.equal(full.area.osm, undefined);
  assert.equal(JSON.stringify(original), before);
  const room = structuredClone(original); room.contours[0].points.splice(-12);
  const added = mergeLandmarks(room, box, [line('Trail'), place('Water', 0, { amenity: 'drinking_water' })]);
  assert.equal(added.linesAdded, 1); assert.equal(added.placesAdded, 1);
  assert.deepEqual(added.area.contours, room.contours);
  assert.ok(bytes(JSON.stringify(added.area)) <= 22528);
});

test('safe names, road kinds and empty extracts preserve source and optional legacy fields', () => {
  const result = mergeLandmarks(base(), box, [line(' Road ', 0, 'living_street'), line('Other road', 0.0001, 'unclassified'),
    place('A & B 雪'), place('x'.repeat(41), 0.001), place('Bad\nname', 0.002)]);
  assert.deepEqual(result.area.lineLabels.map(label => label.kind), ['Road', 'Road']);
  assert.ok(result.area.lineLabels.some(label => label.name === 'Road'));
  assert.equal(result.area.places[0].name, 'A & B 雪');
  assert.equal(result.omitted, 2);
  const original = base();
  const empty = mergeLandmarks(original, box, []);
  assert.equal(empty.area, original); assert.equal(empty.area.osm, undefined);
});
