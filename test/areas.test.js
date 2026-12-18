import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateArea, downloadAreas } from '../common/areas.js';

const pitch = grade => ({ discipline: 'rock', system: 'YDS', grade });
const route = () => ({ name: 'Ridge', point: { lat: 38, lon: -120 }, pitches: [pitch('5.7'), pitch('5.9')] });
const area = () => ({ name: 'Test Crag', source: 'Test fixture', routes: [route()], approach: [], lines: [] });
const climb = () => ({ name: 'Ridge', type: { trad: true }, grades: { yds: '5.9' }, metadata: { lat: 38.1, lng: -120.1 } });
const beta = climbs => ({ data: { areas: [{ area_name: 'Gully', pathTokens: ['USA', 'Oregon', 'Test Region', 'Gully'], metadata: { lat: 38, lng: -120 }, climbs }] } });
const fetchBody = body => async () => ({ body });

test('canonical area sanitizes copies and parses JSON', () => {
  const input = area(); input.extra = 'ignored'; input.routes[0].extra = 3;
  const result = validateArea(input);
  assert.deepEqual(result, area());
  result.routes[0].pitches[0].grade = '5.8';
  assert.equal(input.routes[0].pitches[0].grade, '5.7');
  assert.deepEqual(validateArea(JSON.stringify(area())), area());
});

test('rejects malformed, prototype and unsafe inputs', () => {
  for (const input of [null, [], {}, Object.create(area()), { ...area(), routes: null },
    { ...area(), routes: [Object.assign(Object.create({ pitches: route().pitches }), { name: 'R', point: route().point })] },
    JSON.parse('{"name":"Test","source":"X","routes":[],"__proto__":{}}')]) assert.throws(() => validateArea(input));
  const polluted = area(); polluted.routes[0].point = Object.create({ lat: 38, lon: -120 });
  assert.throws(() => validateArea(polluted));
  const unsafe = area(); unsafe.routes[0].constructor = 'unsafe'; assert.throws(() => validateArea(unsafe));
});

test('coordinate and elevation bounds and approach length', () => {
  for (const point of [{ lat: 91, lon: 1 }, { lat: 1, lon: -181 }, { lat: 0, lon: 0 }, { lat: '38', lon: -120 }]) {
    const input = area(); input.routes[0].point = point; assert.throws(() => validateArea(input));
  }
  for (const height of [NaN, Infinity, -501, 9001, '100']) {
    assert.throws(() => validateArea({ ...area(), approach: [[-120, 38, height], [-120, 38.1, null]] }));
  }
  assert.throws(() => validateArea({ ...area(), approach: [[-120, 38]] }));
  assert.deepEqual(validateArea({ ...area(), routes: [], approach: [[-120, 38], [-120, 38.1, 1200]] }).approach,
    [[-120, 38, null], [-120, 38.1, 1200]]);
  assert.throws(() => validateArea({ ...area(), routes: [] }));
});

test('route, pitch, line, point and byte limits', () => {
  const point = [-120, 38];
  for (const input of [
    { ...area(), routes: Array.from({ length: 31 }, route) },
    { ...area(), routes: [{ ...route(), pitches: Array(25).fill(pitch('5.7')) }] },
    { ...area(), approach: Array(161).fill(point) },
    { ...area(), lines: Array(13).fill([point, point]) },
    { ...area(), lines: [Array(321).fill(point)] },
    { ...area(), padding: '😀'.repeat(6000) }
  ]) assert.throws(() => validateArea(input));
  assert.equal(validateArea({ ...area(), lines: [Array(320).fill(point)] }).lines[0].length, 320);
  assert.throws(() => validateArea({ ...area(), routes: [{ ...route(), pitches: [pitch('V2')] }] }));
});

test('GeoJSON routes, approach and context preserve only real elevations', () => {
  const input = { type: 'FeatureCollection', name: 'Geo Test', features: [
    { type: 'Feature', properties: { name: 'Route', pitches: route().pitches }, geometry: { type: 'Point', coordinates: [-120, 38] } },
    { type: 'Feature', properties: { kind: 'approach' }, geometry: { type: 'LineString', coordinates: [[-120, 38], [-120, 38.1, 1000]] } },
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[-120, 38, 100], [-120, 38.1, 110]] } }
  ] };
  const result = validateArea(input);
  assert.equal(result.routes.length, 1);
  assert.deepEqual(result.approach, [[-120, 38, null], [-120, 38.1, 1000]]);
  assert.deepEqual(result.lines, [[[-120, 38], [-120, 38.1]]]);
  assert.throws(() => validateArea({ ...input, features: [...input.features, input.features[1]] }));
});

test('fictitious demo is a valid multi-pitch area', () => {
  const demo = validateArea(readFileSync(new URL('../examples/demo-area.json', import.meta.url), 'utf8'));
  assert.match(demo.name, /fictitious/i);
  assert.ok(demo.routes[0].pitches.length > 1);
  assert.ok(demo.approach.every(p => Number.isFinite(p[2])));
  assert.ok(demo.lines.length);
});

test('explicit HTTPS pack fetches only that URL using GET with no credentials', async () => {
  const calls = [];
  const result = await downloadAreas('https://example.org/pack.json', async request => { calls.push(request); return { status: 200, body: JSON.stringify([area()]) }; });
  assert.deepEqual(calls, [{ url: 'https://example.org/pack.json', method: 'GET' }]);
  assert.deepEqual(result, [area()]);
  assert.deepEqual(await downloadAreas('https://example.org/pack.json', fetchBody(area())), [area()]);
  await assert.rejects(downloadAreas('https://user:pass@example.org/pack', fetchBody(area())));
  await assert.rejects(downloadAreas('http://example.org/pack', fetchBody(area())));
  await assert.rejects(downloadAreas('https://example.org/pack', fetchBody(Array(7).fill(area()))));
});

test('OpenBeta uses variables, region labels, known pitch grades and route-grade fallback', async () => {
  const known = { ...climb(), pitches: [{ grades: { yds: '5.6' } }, { grades: { yds: '5.10a' } }] };
  const fallback = { ...climb(), metadata: {}, pitches: [{}, {}] };
  let call;
  const [result] = await downloadAreas('Aggro Gully', async request => { call = request; return { body: JSON.stringify(beta([known, fallback])) }; });
  assert.equal(call.url, 'https://api.openbeta.io'); assert.equal(call.method, 'POST');
  const body = JSON.parse(call.body);
  assert.deepEqual(body.variables, { name: 'Aggro Gully', limit: 6 });
  assert.match(body.query, /\$name/);
  assert.equal(result.name, 'Gully (Oregon, Test Region)');
  assert.deepEqual(result.routes[0].pitches, [pitch('5.6'), pitch('5.10a')]);
  assert.deepEqual(result.routes[1].pitches, [pitch('5.9')]);
  assert.deepEqual(result.routes[1].point, { lat: 38, lon: -120 });
  assert.match(result.source, /1 climbs use overall route grades with unknown pitch count/);
  assert.doesNotMatch(result.source, /[;:]/);
});

test('OpenBeta filters unsupported climbs, caps pitches and routes with disclosures', async () => {
  const climbs = [ { ...climb(), type: { boulder: true } }, { ...climb(), grades: { yds: '5.10+' } },
    { ...climb(), pitches: Array(26).fill({ grades: { yds: '5.8' } }) }, ...Array.from({ length: 35 }, climb) ];
  const [result] = await downloadAreas('Gully', fetchBody(beta(climbs)));
  assert.equal(result.routes.length, 30); assert.equal(result.routes[0].pitches.length, 24);
  assert.match(result.source, /8 climbs omitted/); assert.match(result.source, /2 pitches truncated/);
});

test('OpenBeta removes routes one at a time to fit bytes with accurate counts', async () => {
  const climbs = Array.from({ length: 30 }, () => ({ ...climb(), name: '界'.repeat(120), pitches: Array(24).fill({ grades: { yds: '5.10a' } }) }));
  const [result] = await downloadAreas('Gully', fetchBody(beta(climbs)));
  assert.ok(result.routes.length > 1 && result.routes.length < 30);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 22 * 1024);
  assert.match(result.source, new RegExp((30 - result.routes.length) + ' climbs omitted'));
  const next = { ...result, routes: [...result.routes, result.routes[0]] };
  assert.ok(Buffer.byteLength(JSON.stringify(next)) > 22 * 1024);
});

test('download errors and Zepp status variants', async () => {
  for (const response of [{ status: 401, body: area() }, { statusCode: 503, body: area() }, { status: '200', body: area() }]) {
    await assert.rejects(downloadAreas('https://example.org/pack', async () => response));
  }
  assert.equal((await downloadAreas('https://example.org/pack', async () => ({ statusCode: 201, body: area() }))).length, 1);
  for (const body of [{ errors: [{ message: 'Bad query' }] }, beta([]), { data: {} }, beta([{ ...climb(), type: {} }])]) {
    await assert.rejects(downloadAreas('Gully', fetchBody(body)));
  }
  for (const input of ['ab', 'a'.repeat(61), 'ftp://example.org']) await assert.rejects(downloadAreas(input, fetchBody(beta([]))));
  await assert.rejects(downloadAreas('Gully', async () => { throw new Error('offline'); }), /offline/);
});


test('optional elevation contours project safely and preserve absent schema', () => {
  assert.equal('contours' in validateArea(area()), false);
  const input = { ...area(), contours: [{ elevation: 1200, points: [[-120, 38], [-120.1, 38.1]], extra: 'ignored' }] };
  const result = validateArea(input);
  assert.deepEqual(result.contours, [{ elevation: 1200, points: [[-120, 38], [-120.1, 38.1]] }]);
  result.contours[0].points[0][0] = -121;
  assert.equal(input.contours[0].points[0][0], -120);
});

test('contour elevations coordinates counts and bytes are bounded', () => {
  const contour = { elevation: 1000, points: [[-120, 38], [-120.1, 38.1]] };
  for (const contours of [null, Array(41).fill(contour), [{ ...contour, points: Array(561).fill([-120, 38]) }],
    [{ ...contour, points: [[-120, 38]] }], [{ ...contour, points: [[-120, 91], [-120, 38]] }],
    [{ ...contour, points: [[-120, 38, 10], [-120, 38]] }],
    ...[NaN, Infinity, -501, 9001, null, '100'].map(elevation => [{ ...contour, elevation }])]) {
    assert.throws(() => validateArea({ ...area(), contours }));
  }
  assert.equal(validateArea({ ...area(), contours: [{ ...contour, points: Array(560).fill([-120, 38]) }] }).contours[0].points.length, 560);
  const huge = { ...area(), contours: [{ ...contour, points: Array(560).fill([-120.12345678901234, 38.12345678901234]) }] };
  assert.throws(() => validateArea(huge), /22 KB/);
});
