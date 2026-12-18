import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPoint, simplifyApproach, parseGPX, areaBounds, planTiles, decodeTerrarium, deriveContours, addTerrain, downloadTerrain, cropTerrain, prioritizeContours, mount } from '../.tools/terrain.js';
import { validateArea } from '../common/areas.js';

const area = () => ({ name: 'Trail', source: 'User GPX', routes: [{ name: 'Ridge', point: { lat: 38, lon: -120 }, pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.7' }] }],
  approach: [[-120.01, 37.99, 1200.123], [-120, 38, null]], lines: [] });

test('approach simplification retains endpoints, coordinates and original elevations', () => {
  const points = Array.from({ length: 3000 }, (_, i) => [-120 + i / 100000, 38 + Math.sin(i / 10) / 1000, i / 10]);
  const result = simplifyApproach(points);
  assert.ok(result.length >= 2 && result.length <= 160);
  assert.deepEqual(result[0], points[0]); assert.deepEqual(result.at(-1), points.at(-1));
  assert.ok(result.every(p => points.some(original => original.every((v, i) => v === p[i]))));
  assert.deepEqual(simplifyApproach([[-120, 38], [-120.1, 38.1]]), [[-120, 38, null], [-120.1, 38.1, null]]);
  assert.throws(() => simplifyApproach(points, 1)); assert.throws(() => simplifyApproach([]));
});

test('terrain coordinates and GPX preflight reject invalid input', () => {
  for (const point of [[NaN, 38], [-120, Infinity], [-181, 38], [-120, 86], [0, 0], [-120, 38, 9001], [-120, 38, -501], ['', 38]]) assert.throws(() => checkPoint(point));
  assert.throws(() => parseGPX('<!DOCTYPE gpx><gpx/>'), /Invalid/);
  assert.throws(() => parseGPX('<!ENTITY test "x">'), /Invalid/);
  assert.throws(() => parseGPX('x'.repeat(10 * 1024 * 1024 + 1)), /oversized/);
  assert.throws(() => parseGPX('<gpx/>', null), /DOMParser/);
});

test('padded bounds cover the area and tile plans are at most nine fixed AWS URLs', () => {
  const bounds = areaBounds(area());
  assert.ok(bounds.west < -120.01 && bounds.east > -120 && bounds.south < 37.99 && bounds.north > 38);
  for (const input of [bounds, { west: -180, east: 180, south: -85, north: 85 }, { west: 179.99, east: 180, south: 84.9, north: 85 }]) {
    const plan = planTiles(input); assert.ok(plan.tiles.length >= 1 && plan.tiles.length <= 9);
    for (const tile of plan.tiles) {
      assert.ok(tile.x >= 0 && tile.y >= 0 && tile.x < 2 ** tile.z && tile.y < 2 ** tile.z);
      assert.equal(tile.url, `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${tile.z}/${tile.x}/${tile.y}.png`);
    }
  }
  for (const bounds of [{ west: NaN, east: 1, south: 0, north: 1 }, { west: 2, east: 1, south: 0, north: 1 }, { west: -181, east: 1, south: 0, north: 1 }]) assert.throws(() => planTiles(bounds));
  assert.throws(() => areaBounds({ ...area(), approach: [[179, 38], [-179, 38]] }), /date line/);
});

test('Terrarium decoding gives real metres including fractions and negative elevation', () => {
  assert.deepEqual(Array.from(decodeTerrarium(new Uint8ClampedArray([128, 0, 0, 255, 128, 100, 128, 255, 127, 255, 0, 255]))), [0, 100.5, -1]);
  assert.throws(() => decodeTerrarium([128, 0]));
  assert.throws(() => decodeTerrarium([128, 0, 0, 0]));
});

test('contours are georeferenced from a synthetic slope with no rectangle closures', () => {
  const width = 24; const height = 24;
  const values = Array.from({ length: width * height }, (_, i) => (i % width) * 10);
  const result = deriveContours(values, width, height, (x, y) => [-120 + x / 1000, 38 + y / 1000], 50);
  assert.ok(result.contours.length > 0);
  for (const c of result.contours) {
    assert.equal(c.elevation % 50, 0); assert.ok(c.points.length >= 2);
    for (const p of c.points) {
      assert.ok(p[0] > -120.000001 && p[0] < -119.976);
      assert.ok(p[1] > 38 && p[1] < 38.024);
      assert.ok(Math.abs(p[0] - (-120 + (c.elevation / 10 + 0.5) / 1000)) < 0.000002);
    }
  }
  assert.deepEqual(deriveContours(Array(24 * 24).fill(100), 24, 24, (x, y) => [x, y], 20).contours, []);
  assert.throws(() => deriveContours([NaN, 0, 0, 1], 2, 2, (x, y) => [x, y]));
  assert.throws(() => deriveContours([0, 0, 0, 1], 2, 2, (x, y) => [x, y], 0));
});

test('terrain fills only missing elevations, retains routes, discloses budgets and credits', () => {
  const contours = Array.from({ length: 80 }, (_, i) => ({ elevation: 1000 + i * 10, points: Array.from({ length: 20 }, (_, j) => [-120 + j / 1000, 38 + i / 10000]) }));
  let sampled = 0;
  const result = addTerrain(area(), { contours, interval: 20 }, () => { sampled += 1; return 1400.25; });
  assert.equal(sampled, 1); assert.equal(result.area.approach[0][2], 1200.123); assert.equal(result.area.approach[1][2], 1400.3);
  assert.deepEqual(result.area.routes, area().routes);
  assert.ok(result.area.contours.length <= 40);
  assert.ok(result.area.contours.reduce((n, c) => n + c.points.length, 0) <= 560);
  assert.equal(result.omitted, 80 - result.area.contours.length);
  assert.match(result.area.source, /Mapzen terrain via AWS/); assert.match(result.area.source, /52 contour lines omitted/);
  assert.ok(Buffer.byteLength(JSON.stringify(result.area)) <= 22 * 1024);
  assert.deepEqual(validateArea(result.area), result.area);
  assert.equal(addTerrain(area(), { contours: [], interval: 20 }, () => -10000).area.approach[1][2], null);
});

test('byte fitting removes only contours and keeps every original route', () => {
  const input = area();
  input.routes = Array.from({ length: 10 }, (_, i) => ({ ...input.routes[0], name: 'Route ' + i, pitches: Array(24).fill(input.routes[0].pitches[0]) }));
  const contours = Array.from({ length: 40 }, (_, i) => ({ elevation: i * 20, points: Array.from({ length: 14 }, (_, j) => [-120.123456 + j / 100000, 38.123456 + i / 100000]) }));
  const result = addTerrain(input, { contours, interval: 20 }, () => 1200);
  assert.deepEqual(result.area.routes, input.routes); assert.ok(result.omitted > 0);
  assert.ok(Buffer.byteLength(JSON.stringify(result.area)) <= 22 * 1024);
});

test('terrain download uses bounded provider GET and stops on explicit HTTP error', async () => {
  const calls = [];
  await assert.rejects(downloadTerrain(area(), 20, async (url, options) => { calls.push({ url, options }); return { ok: false, status: 503 }; }), /503/);
  assert.equal(calls.length, 1); assert.match(calls[0].url, /^https:\/\/s3.amazonaws.com\/elevation-tiles-prod\/terrarium\//);
  assert.deepEqual(calls[0].options, { method: 'GET', mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
});


test('a short high approach uses only cropped upper-corner relief rather than the full tile', () => {
  const z = 14; const tileX = 2730; const tileY = 6500;
  const ll = (x, y) => [(tileX + x / 256) / 2 ** z * 360 - 180,
    Math.atan(Math.sinh(Math.PI * (1 - 2 * (tileY + y / 256) / 2 ** z))) * 180 / Math.PI];
  const start = ll(220, 20); const end = ll(225, 24);
  const input = { name: 'High corner', source: 'GPX with important source conditions', routes: [],
    approach: [[...start, 7800.125], [...end, null]], lines: [] };
  const bounds = areaBounds(input); const plan = planTiles(bounds);
  assert.equal(plan.tiles.length, 1); assert.equal(plan.z, z);
  assert.equal(plan.x0, tileX); assert.equal(plan.y0, tileY);
  const values = Float32Array.from({ length: 256 * 256 }, (_, i) => 1000 + (i % 256) * 20 + (255 - Math.floor(i / 256)) * 10);
  const crop = cropTerrain(values, 256, 256, plan, bounds);
  assert.ok(crop.width < 100 && crop.height < 100);
  const generated = deriveContours(crop.values, crop.width, crop.height, crop.project, 20);
  assert.ok(generated.contours.length > 0);
  const result = addTerrain(input, generated, () => 7800);
  assert.ok(result.area.contours.length > 0);
  assert.ok(result.area.contours.every(c => c.elevation > 6500));
  assert.ok(Math.max(...result.area.contours.map(c => c.elevation)) - Math.min(...result.area.contours.map(c => c.elevation)) >= 300);
  // Only the requested box plus one pixel of border and raster rounding are used.
  const pixelLon = ll(1, 0)[0] - ll(0, 0)[0];
  const pixelLat = Math.abs(ll(0, 1)[1] - ll(0, 0)[1]);
  for (const c of result.area.contours) for (const [lon, lat] of c.points) {
    assert.ok(lon >= bounds.west - 2 * pixelLon && lon <= bounds.east + 3 * pixelLon);
    assert.ok(lat >= bounds.south - 3 * pixelLat && lat <= bounds.north + 2 * pixelLat);
  }
  assert.equal(result.area.approach[0][2], 7800.125);
  assert.ok(result.area.source.startsWith(input.source));
});

test('tiny crops retain a usable grid and correct native pixel georeferencing', () => {
  const plan = { z: 0, x0: 0, y0: 0 };
  const bounds = { west: 0.001, east: 0.002, south: 0.001, north: 0.002 };
  const values = Float32Array.from({ length: 256 * 256 }, (_, i) => i % 256);
  const crop = cropTerrain(values, 256, 256, plan, bounds);
  assert.ok(crop.width >= 3 && crop.height >= 3);
  const point = crop.project(0.5, 0.5);
  assert.ok(Number.isFinite(point[0]) && Number.isFinite(point[1]));
  assert.equal(crop.values[0], 127);
  assert.throws(() => cropTerrain([], 256, 256, plan, bounds), /mosaic/);
});

test('contour selection prefers nearby lines across the entire elevation range', () => {
  const input = area();
  const contours = [];
  for (let elevation = 1000; elevation <= 2400; elevation += 200) {
    for (let i = 0; i < 12; i += 1) contours.push({ elevation, points: [[-122 + i / 1000, 36], [-122 + i / 1000, 36.01]] });
    contours.push({ elevation, points: [[-120.005, 37.98], [-120.005, 38.01]] });
  }
  const ranked = prioritizeContours(contours, input);
  assert.equal(new Set(ranked.slice(0, 8).map(c => c.elevation)).size, 8);
  assert.ok(ranked.slice(0, 8).every(c => c.points[0][0] === -120.005));
  const result = addTerrain(input, { contours, interval: 200 }, () => 1200);
  assert.equal(result.area.contours.length, 40);
  assert.equal(new Set(result.area.contours.map(c => c.elevation)).size, 8);
  assert.equal(result.omitted, contours.length - 40);
});

test('terrain preserves full existing source conditions or explicitly reports insufficient credit space', () => {
  const input = area(); input.source = 'Original licensing and safety conditions. '.repeat(7);
  const result = addTerrain(input, { contours: [], interval: 20 }, () => 1200);
  assert.ok(result.area.source.startsWith(input.source.trim()));
  assert.match(result.area.source, /Mapzen terrain via AWS/);
  const long = { ...input, source: 'X'.repeat(500) };
  assert.throws(() => addTerrain(long, { contours: [], interval: 20 }, () => 1200), /Shorten the source explicitly/);
});


test('terrain source uses singular contour line when one line is omitted', () => {
  const contour = { elevation: 1000, points: [[-120, 38], [-120.01, 38.01]] };
  const result = addTerrain(area(), { contours: Array(41).fill(contour), interval: 20 }, () => 1200);
  assert.match(result.area.source, /1 contour line omitted/);
  assert.doesNotMatch(result.area.source, /1 contour lines/);
});

test('a newer GPX selection wins over slow reads and stale failures, and clears old output links', async () => {
  const previousDocument = globalThis.document; const previousWindow = globalThis.window; const previousParser = globalThis.DOMParser;
  const nodes = {};
  const context = Object.fromEntries(['clearRect', 'beginPath', 'lineTo', 'moveTo', 'stroke', 'arc', 'fill', 'fillText'].map(name => [name, () => {}]));
  for (const name of ['gpx', 'segment', 'existing', 'name', 'interval', 'status', 'output', 'copy', 'save', 'size', 'prepare', 'terrain', 'canvas']) {
    nodes[name] = { value: '', hidden: false, disabled: false, files: [], children: [], handlers: {}, width: 900, height: 720,
      addEventListener(event, callback) { this.handlers[event] = callback; },
      removeAttribute(name) { delete this[name]; }, replaceChildren() { this.children = []; this.value = ''; },
      append(option) { this.children.push(option); if (this.children.length === 1) this.value = option.value; },
      getContext() { return context; } };
  }
  const parsed = [];
  globalThis.document = { querySelector: selector => nodes[selector.replace('#', '')], createElement: () => ({}) };
  globalThis.window = { addEventListener() {} };
  globalThis.DOMParser = class {
    parseFromString(text) {
      parsed.push(text);
      const point = lat => ({ getAttribute: name => name === 'lat' ? String(lat) : '-120', getElementsByTagNameNS: () => [] });
      const segment = { localName: 'trkseg', getElementsByTagNameNS: () => [point(38), point(38.01)] };
      return { documentElement: { localName: 'gpx' }, getElementsByTagName: () => [], getElementsByTagNameNS: (_, name) => name === 'trkseg' ? [segment] : [] };
    }
  };
  try {
    mount(); nodes.existing.value = JSON.stringify(area()); nodes.prepare.handlers.click();
    assert.equal(nodes.save.hidden, false); assert.ok(nodes.save.href);
    let resolveOld;
    nodes.gpx.files = [{ size: 100, text: () => new Promise(resolve => { resolveOld = resolve; }) }];
    const oldRead = nodes.gpx.handlers.change();
    assert.equal(nodes.save.hidden, true); assert.equal(nodes.save.href, undefined); assert.equal(nodes.output.value, '');
    nodes.prepare.handlers.click(); assert.match(nodes.status.textContent, /finish reading/); assert.equal(nodes.save.hidden, true);
    nodes.gpx.files = [{ size: 100, text: async () => 'new file' }];
    await nodes.gpx.handlers.change();
    resolveOld('old file'); await oldRead;
    assert.deepEqual(parsed, ['new file']); assert.equal(nodes.segment.children.length, 1);
    nodes.prepare.handlers.click(); assert.equal(nodes.save.hidden, false);
    assert.deepEqual(JSON.parse(nodes.output.value).approach, [[-120, 38, null], [-120, 38.01, null]]);
    nodes.name.handlers.input(); assert.equal(nodes.save.hidden, true); assert.equal(nodes.save.href, undefined);
    let rejectOld;
    nodes.gpx.files = [{ size: 100, text: () => new Promise((_, reject) => { rejectOld = reject; }) }];
    const failedRead = nodes.gpx.handlers.change();
    nodes.gpx.files = []; await nodes.gpx.handlers.change();
    const status = nodes.status.textContent; rejectOld(new Error('stale failure')); await failedRead;
    assert.equal(nodes.status.textContent, status); assert.equal(nodes.segment.children.length, 0);
    nodes.prepare.handlers.click(); assert.deepEqual(JSON.parse(nodes.output.value).approach, area().approach);
    nodes.name.handlers.input();
  } finally {
    globalThis.document = previousDocument; globalThis.window = previousWindow; globalThis.DOMParser = previousParser;
  }
});
