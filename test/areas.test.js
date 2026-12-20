import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gradeRank } from '../common/grades.js';
import { navigation } from '../common/navigation.js';
import { validateArea, placeKinds } from '../common/areas.js';
import { cataloguePacks, downloadAreas } from '../.tools/area-download.js';

const pitch = grade => ({ discipline: 'rock', system: 'YDS', grade });
const route = (name = 'Ridge', lat = 38, lon = -120, pitches = [pitch('5.7'), pitch('5.9')]) => ({ name, point: { lat, lon }, pitches });
const area = () => ({ name: 'Test Crag', source: 'Test fixture', routes: [route()], approach: [], lines: [] });
const climb = (overrides = {}) => ({ kind: 'route', name: 'Ridge', grade: '5.9', pitches: [], locations: [loc(38.1, -120.1)], tags: [{ scope: 'direct', kind: 'climb_type', label: 'Trad' }], ...overrides });
const loc = (latitude, longitude) => ({ scope: 'climb', coordinates: { latitude, longitude } });
const result = (candidates, overrides = {}) => ({ status: 'ok', providerId: 'openbeta', complete: true,
  searchArea: { name: 'Gully', ancestors: ['USA', 'Oregon', 'Test Region'], coordinates: { latitude: 38, longitude: -120 } }, candidates, ...overrides });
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
    { ...area(), routes: [{ ...route(), pitches: Array(65).fill(pitch('5.7')) }] },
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

test('normalized catalogue results convert grades, preserve pitches, and suffix the provider name', () => {
  const climbs = [
    climb({ name: 'Linked', pitches: [{ pitchNumber: 2, grades: { yds: '5.10a' } }, { pitchNumber: 1, grades: { yds: '5.8-' } }] }),
    climb({ name: 'Overall grade', grade: '5.10b', pitches: [] }),
    climb({ name: 'V problem', kind: 'boulder', grade: 'v6', pitches: [], tags: [] }),
    climb({ name: 'Font problem', kind: 'boulder', grade: '7A', pitches: [], tags: [] }),
    climb({ name: 'Bad type', tags: [{ scope: 'direct', kind: 'climb_type', label: 'Aid' }] })
  ];
  const [pack] = cataloguePacks([result(climbs)]);
  assert.equal(pack.name, 'Gully (Oregon, Test Region) [openbeta]');
  assert.deepEqual(pack.routes.map(r => r.name), ['Linked', 'Overall grade', 'V problem', 'Font problem']);
  assert.deepEqual(pack.routes[0].pitches, [pitch('5.8-'), pitch('5.10a')]);
  assert.deepEqual(pack.routes[1].pitches, [pitch('5.10b')]);
  assert.match(pack.source, /1 climb uses overall route grades with unknown pitch count/);
  assert.deepEqual(pack.routes[2].pitches, [{ discipline: 'boulder', system: 'V', grade: 'V6' }]);
  assert.deepEqual(pack.routes[3].pitches, [{ discipline: 'boulder', system: 'Font', grade: '7A' }]);
  assert.match(pack.source, /1 unsupported climb omitted/);
  assert.deepEqual(validateArea(pack), pack);
});

test('catalogue conversion bounds oversized pitches, route counts and byte size', () => {
  const accepted = [31, 64].map(count => climb({ name: 'Long ' + count,
    pitches: Array.from({ length: count }, (_, i) => ({ pitchNumber: i + 1, grades: { yds: i % 2 ? '5.11b/c' : '5.8-' } })) }));
  const oversized = climb({ name: 'Too long', pitches: Array(65).fill({ grades: { yds: '5.8' } }) });
  const packs = cataloguePacks([result([...accepted, oversized])]);
  const routes = packs.flatMap(p => p.routes);
  assert.deepEqual(routes.map(r => r.name), ['Long 31', 'Long 64']);
  assert.deepEqual(routes.map(r => r.pitches.length), [31, 64]);
  assert.ok(packs.every(p => /1 climb over 64 pitches omitted/.test(p.source)));
  assert.ok(packs.every(p => Buffer.byteLength(JSON.stringify(p)) <= 22 * 1024));
  assert.throws(() => cataloguePacks([result(Array.from({ length: 721 }, (_, i) => climb({ name: 'R' + i })))]), /24 sectors/);
});

test('nearby catalogue conversion filters by search area coordinates and orders nearest first', () => {
  const farther = result([climb({ name: 'Far' })], { searchArea: { name: 'Far crag', ancestors: [], coordinates: { latitude: 38.004, longitude: -120 } } });
  const nearer = result([climb({ name: 'Near' })], { providerId: 'mountain-project', searchArea: { name: 'Near crag', ancestors: [], coordinates: { latitude: 38.001, longitude: -120 } } });
  const outside = result([climb({ name: 'Outside' })], { searchArea: { name: 'Outside', ancestors: [], coordinates: { latitude: 38.01, longitude: -120 } } });
  const packs = cataloguePacks([farther, outside, nearer], { lat: 38, lon: -120 }, 250);
  assert.deepEqual(packs.map(p => p.routes[0].name), ['Near']);
  assert.match(packs[0].name, /\[mountain-project\]$/);
  assert.match(packs[0].source, /within 250 m/);
  const both = cataloguePacks([farther, nearer], { lat: 38, lon: -120 }, 1000);
  assert.deepEqual(both.map(p => p.routes[0].name), ['Near', 'Far']);
  assert.throws(() => cataloguePacks([{ ...nearer, status: 'error' }]), /No supported areas/);
});

test('download errors and Zepp status variants', async () => {
  for (const response of [{ status: 401, body: area() }, { statusCode: 503, body: area() }, { status: '200', body: area() }]) {
    await assert.rejects(downloadAreas('https://example.org/pack', async () => response));
  }
  assert.equal((await downloadAreas('https://example.org/pack', async () => ({ statusCode: 201, body: area() }))).length, 1);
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


import { routeMatches, usableRoute, nextRoutePitch } from '../common/watch-gps.js';
import { createSession, startAttempt, finishAttempt, serializeSession, restoreSession } from '../common/session.js';

test('fresh JSON string validation rejects unsafe nested keys and overflowing numbers', () => {
  const json = JSON.stringify(area());
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const unsafe = json.slice(0, -1) + ',"unused":{"nested":[{"' + key + '":{}}]}}';
    assert.throws(() => validateArea(unsafe), /Unsafe/);
  }
  for (const number of ['1e400', '-1e400']) {
    assert.throws(() => validateArea(json.slice(0, -1) + ',"unused":{"number":' + number + '}}'), /Unsafe/);
  }
  for (const malformed of ['null', '[]', '{', '{"name":NaN}', '{"source":Infinity}']) assert.throws(() => validateArea(malformed));
  const first = validateArea(json); const second = validateArea(json);
  first.routes[0].pitches[0].grade = '5.8';
  assert.equal(second.routes[0].pitches[0].grade, '5.7');
});

test('ASCII and multibyte string input enforce the exact UTF8 byte boundary', () => {
  for (const character of ['x', 'é', '界', '😀']) {
    const input = { ...area(), padding: '' };
    const overhead = Buffer.byteLength(JSON.stringify(input));
    const charBytes = Buffer.byteLength(character);
    const count = Math.floor((22 * 1024 - overhead) / charBytes);
    input.padding = character.repeat(count) + 'x'.repeat((22 * 1024 - overhead) % charBytes);
    const json = JSON.stringify(input);
    assert.equal(Buffer.byteLength(json), 22 * 1024);
    assert.deepEqual(validateArea(json), area());
    assert.deepEqual(validateArea(input), area());
    assert.throws(() => validateArea(json + ' '), /22 KB/);
    assert.throws(() => validateArea({ ...input, padding: input.padding + 'x' }), /22 KB/);
  }
});


test('approach waypoints sort canonically, trim labels, default alerts and preserve legacy omission', () => {
  const input = { ...area(), approach: [[-120, 38, -20], [-120.001, 38.001, null], [-120.002, 38.002, 10]],
    waypoints: [{ index: 2, name: '  Finish  ', alert: true }, { index: 0, name: 'Start' }, { index: 1, name: 'Rest', alert: false }] };
  const expected = [{ index: 0, name: 'Start', alert: false }, { index: 1, name: 'Rest', alert: false }, { index: 2, name: 'Finish', alert: true }];
  const result = validateArea(input);
  assert.deepEqual(result.waypoints, expected);
  assert.deepEqual(validateArea(JSON.stringify(result)), result);
  result.waypoints[0].name = 'Changed'; assert.equal(input.waypoints[1].name, 'Start');
  assert.equal('waypoints' in validateArea(area()), false);
  assert.equal('waypoints' in validateArea({ ...area(), waypoints: [] }), false);
  assert.doesNotThrow(() => validateArea({ ...input, waypoints: [{ index: 0, name: '😀'.repeat(20) }] }));
  const full = { ...area(), approach: Array(24).fill([-120, 38]), waypoints: Array.from({ length: 24 }, (_, index) => ({ index, name: 'W' + index })) };
  assert.equal(validateArea(full).waypoints.length, 24);
});

test('waypoint shapes indices names alerts and unknown keys are validated strictly', () => {
  const input = { ...area(), approach: [[-120, 38], [-120.001, 38.001]] };
  const waypoint = { index: 0, name: 'Start' };
  for (const waypoints of [null, {}, 'Start', [null], [[]], [{}], [{ name: 'Start' }], [{ index: 0 }],
    [{ ...waypoint, index: -1 }], [{ ...waypoint, index: 2 }], [{ ...waypoint, index: 0.5 }], [{ ...waypoint, index: '0' }],
    [{ ...waypoint, name: '' }], [{ ...waypoint, name: '  ' }], [{ ...waypoint, name: null }], [{ ...waypoint, name: 'a'.repeat(41) }],
    [{ ...waypoint, name: '😀'.repeat(21) }], [{ ...waypoint, alert: 1 }], [{ ...waypoint, alert: null }],
    [{ ...waypoint, note: 'Unknown' }], [waypoint, { index: 0, name: 'Duplicate' }], Array(25).fill(waypoint),
    [JSON.parse('{"index":0,"name":"Start","__proto__":{}}')]]) assert.throws(() => validateArea({ ...input, waypoints }));
  assert.throws(() => validateArea({ ...area(), waypoints: [waypoint] }));
  for (const code of [...Array.from({ length: 32 }, (_, index) => index), 127]) {
    assert.throws(() => validateArea({ ...input, waypoints: [{ index: 0, name: String.fromCharCode(code) + 'Start' }] }));
  }
});

test('waypoints keep UTF8 limits before and after adding canonical defaults', () => {
  const point = [-120.12345678901234, 38.12345678901234];
  const input = { name: 'a'.repeat(120), source: 's'.repeat(500), routes: [], approach: Array(160).fill(point), lines: [[]],
    waypoints: Array.from({ length: 24 }, (_, index) => ({ index, name: '界'.repeat(40) })) };
  const available = 22 * 1024 - Buffer.byteLength(JSON.stringify(input));
  const count = Math.floor((available + 1) / (Buffer.byteLength(JSON.stringify(point)) + 1));
  assert.ok(count >= 2 && count <= 320);
  input.lines[0] = Array(count).fill(point);
  assert.ok(Buffer.byteLength(JSON.stringify(input)) <= 22 * 1024);
  const canonical = { ...input, approach: input.approach.map(p => [...p, null]), waypoints: input.waypoints.map(w => ({ ...w, alert: false })) };
  assert.ok(Buffer.byteLength(JSON.stringify(canonical)) > 22 * 1024);
  assert.throws(() => validateArea(input), /22 KB/);
  assert.throws(() => validateArea(JSON.stringify(input)), /22 KB/);
  input.padding = '界'.repeat(1000);
  assert.throws(() => validateArea(input), /22 KB/);
});


test('explicit packs and GeoJSON retain all 31 or 64 known pitches in order and reject 65', () => {
  for (const count of [31, 64]) {
    const pitches = Array.from({ length: count }, (_, index) => pitch(index % 2 ? '5.11b/c' : '5.8-'));
    const input = { ...area(), routes: [{ ...route(), pitches }] };
    const clean = validateArea(JSON.stringify(input));
    assert.deepEqual(clean.routes[0].pitches, pitches);
    assert.notEqual(clean.routes[0].pitches, pitches);
    const geo = { type: 'FeatureCollection', name: 'Long routes', source: 'Test', features: [
      { type: 'Feature', geometry: { type: 'Point', coordinates: [-120, 38] }, properties: { name: 'Long climb', pitches } }
    ] };
    assert.deepEqual(validateArea(geo).routes[0].pitches, pitches);
    if (count === 64) {
      geo.features[0].properties.pitches = pitches.concat(pitch('5.9'));
      assert.throws(() => validateArea(geo));
    }
  }
});

test('fictional Long Wall Practice pack retains the ordered 31-pitch Granite Lantern line', () => {
  const raw = readFileSync(new URL('../examples/long-wall.json', import.meta.url), 'utf8');
  const pack = validateArea(raw);
  assert.equal(pack.name, 'Long Wall Practice'); assert.equal(pack.routes.length, 1);
  assert.match(pack.source, /fictional/i); assert.match(pack.source, /never for navigation/i); assert.match(pack.source, /no real routes/i);
  const line = pack.routes[0]; assert.equal(line.name, 'Granite Lantern');
  assert.deepEqual(line.point, { lat: 37.749, lon: -119.583 });
  assert.equal(line.pitches.length, 31); assert.equal(line.pitches[0].grade, '5.7'); assert.equal(line.pitches[16].grade, '5.8');
  assert.ok(line.pitches.every(p => p.discipline === 'rock' && p.system === 'YDS'));
  const rank = grade => gradeRank('YDS', grade);
  assert.equal(Math.max(...line.pitches.slice(0, 16).map(p => rank(p.grade))), rank('5.10b'));
  assert.equal(Math.max(...line.pitches.slice(16).map(p => rank(p.grade))), rank('5.11a'));
  assert.ok(line.pitches.some(p => p.grade.includes('/')));
  assert.ok(Buffer.byteLength(raw) < 22 * 1024);
});


const contextLine = index => [[-120 + index / 1000, 38], [-120 + index / 1000, 38.1]];
const lineArea = (count = 3) => ({ ...area(), lines: Array.from({ length: count }, (_, index) => contextLine(index)) });
const place = (name, kind, lat = 38.2, lon = -120.2) => ({ name, kind, point: { lat, lon } });
const geoPoint = (properties, coordinates = [-120, 38]) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates } });
const geoLine = (properties, coordinates) => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } });

test('line labels and places canonicalize strictly, sort by index and roundtrip', () => {
  const input = { ...lineArea(),
    lineLabels: [{ index: 2, kind: 'Road', name: '  Ridge road  ' }, { index: 0, kind: 'Trail', name: 'North trail' }],
    places: [{ name: '  Base camp  ', kind: 'Camp', point: { lat: 38.3, lon: -120.3 } },
      { name: 'Spring', kind: 'Water', point: { lat: 38.4, lon: -120.4 } }],
    osm: true, ignored: 'dropped' };
  const result = validateArea(input);
  assert.deepEqual(result.lineLabels, [
    { index: 0, kind: 'Trail', name: 'North trail' },
    { index: 2, kind: 'Road', name: 'Ridge road' }
  ]);
  assert.deepEqual(result.places, [
    { name: 'Base camp', kind: 'Camp', point: { lat: 38.3, lon: -120.3 } },
    { name: 'Spring', kind: 'Water', point: { lat: 38.4, lon: -120.4 } }
  ]);
  assert.equal(result.osm, true);
  assert.equal('ignored' in result, false);
  assert.deepEqual(validateArea(JSON.stringify(result)), result);
  result.lineLabels[0].name = 'Changed'; result.places[0].name = 'Changed';
  assert.equal(input.lineLabels[1].name, 'North trail');
  assert.equal(input.places[0].name, '  Base camp  ');
  assert.deepEqual(placeKinds, ['Crag', 'Trailhead', 'Parking', 'Water', 'Toilets', 'Camp', 'Hut', 'View', 'Peak', 'Other']);
});

test('legacy packs omit new fields and osm keeps only true', () => {
  const demo = validateArea(readFileSync(new URL('../examples/demo-area.json', import.meta.url), 'utf8'));
  for (const input of [area(), { ...area(), lineLabels: [], places: [] }, { ...area(), osm: false }, demo]) {
    const result = validateArea(input);
    assert.equal('lineLabels' in result, false);
    assert.equal('places' in result, false);
    assert.equal('osm' in result, false);
  }
  assert.deepEqual(validateArea({ ...area(), places: [] }), area());
  assert.deepEqual(validateArea({ ...area(), lineLabels: [] }), area());
  assert.equal(validateArea({ ...lineArea(1), lineLabels: [{ index: 0, kind: 'Trail', name: 'T' }], osm: true }).osm, true);
  for (const osm of [null, 0, 1, 'true', [], {}]) assert.throws(() => validateArea({ ...area(), osm }), /osm/);
});

test('previously stored mixed rock and nonrock packs remain readable', () => {
  const legacy = { ...area(), routes: [{ name: 'Mixed legacy', point: { lat: 37.7, lon: -122.4 }, pitches: [
    { discipline: 'rock', system: 'YDS', grade: '5.9' }, { discipline: 'ice', system: 'Ice', grade: 'WI3' }
  ] }] };
  assert.deepEqual(validateArea(legacy).routes[0].pitches, legacy.routes[0].pitches);
});

test('line label indices must be unique, in range and strictly shaped', () => {
  const input = lineArea(2);
  for (const lineLabels of [
    [{ index: 0, kind: 'Trail', name: 'A' }, { index: 0, kind: 'Road', name: 'B' }],
    [{ index: 2, kind: 'Trail', name: 'A' }], [{ index: -1, kind: 'Trail', name: 'A' }],
    [{ index: 0.5, kind: 'Trail', name: 'A' }], [{ index: '0', kind: 'Trail', name: 'A' }],
    [{ index: 0, kind: 'Path', name: 'A' }], [{ index: 0, kind: 'Trail' }], [{ index: 0, name: 'A' }],
    [{ index: 0, kind: 'Trail', name: '' }], [{ index: 0, kind: 'Trail', name: '   ' }],
    [{ index: 0, kind: 'Trail', name: 'a'.repeat(41) }], [{ index: 0, kind: 'Trail', name: '😀'.repeat(21) }],
    [{ index: 0, kind: 'Trail', name: 5 }], [{ index: 0, kind: 'Trail', name: 'A', note: 'extra' }],
    null, {}, 'A', [null], [[]],
    [JSON.parse('{"index":0,"kind":"Trail","name":"A","constructor":{}}')]
  ]) assert.throws(() => validateArea({ ...input, lineLabels }));
  assert.throws(() => validateArea({ ...area(), lineLabels: [{ index: 0, kind: 'Trail', name: 'A' }] }));
  assert.deepEqual(validateArea({ ...input, lineLabels: [{ index: 0, kind: 'Trail', name: '😀'.repeat(20) }] }).lineLabels,
    [{ index: 0, kind: 'Trail', name: '😀'.repeat(20) }]);
});

test('new names reject ASCII controls even where trimming would hide them', () => {
  const input = lineArea(1);
  for (const code of [...Array.from({ length: 32 }, (_, index) => index), 127]) {
    const hidden = '  ' + String.fromCharCode(code) + '  ';
    assert.throws(() => validateArea({ ...input, lineLabels: [{ index: 0, kind: 'Trail', name: hidden }] }));
    assert.throws(() => validateArea({ ...area(), places: [place(hidden, 'Crag')] }));
  }
  const json = JSON.stringify({ ...input, lineLabels: [{ index: 0, kind: 'Trail', name: '\u0001A' }] });
  assert.throws(() => validateArea(json));
});

test('place kinds coordinates keys and unsafe nested data are validated strictly', () => {
  const good = place('Hut', 'Hut');
  for (const places of [null, {}, 'Hut', [null], [[]], [{}],
    [{ ...good, kind: 'Unknown' }], [{ ...good, kind: 'trailhead' }],
    [{ ...good, name: '' }], [{ ...good, name: 'a'.repeat(41) }], [{ ...good, name: 3 }],
    [{ ...good, point: null }], [{ ...good, point: {} }], [{ ...good, point: [38.2, -120.2] }],
    [{ ...good, point: { lat: 38.2 } }], [{ ...good, point: { lat: 91, lon: -120.2 } }],
    [{ ...good, point: { lat: 38.2, lon: -181 } }], [{ ...good, point: { lat: 0, lon: 0 } }],
    [{ ...good, point: { lat: '38.2', lon: -120.2 } }], [{ ...good, point: { lat: 38.2, lon: Infinity } }],
    [{ ...good, point: { lat: 38.2, lon: -120.2, alt: 10 } }], [{ ...good, note: 'extra' }],
    [JSON.parse('{"name":"Hut","kind":"Hut","point":{"lat":38.2,"lon":-120.2,"__proto__":{}}}')]
  ]) assert.throws(() => validateArea({ ...area(), places }));
  for (const kind of placeKinds) assert.equal(validateArea({ ...area(), places: [{ ...good, kind }] }).places[0].kind, kind);
  const raw = JSON.stringify({ ...area(), lineLabels: [{ index: 0, kind: 'Trail', name: 'A' }] });
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const unsafe = raw.slice(0, -1) + ',"places":[{"name":"A","kind":"Crag","point":{"lat":38.2,"lon":-120.2,"' + key + '":{}}}]}';
    assert.throws(() => validateArea(unsafe), /Unsafe/);
  }
  assert.throws(() => validateArea(raw.slice(0, -1) + ',"places":[{"name":"A","kind":"Crag","point":{"lat":1e400,"lon":-120.2}}]}'), /Unsafe/);
});

test('twelve line labels and twenty four places are allowed at the cap', () => {
  const input = { ...lineArea(12),
    lineLabels: Array.from({ length: 12 }, (_, index) => ({ index: 11 - index, kind: index % 2 ? 'Road' : 'Trail', name: 'L' + index })),
    places: Array.from({ length: 24 }, (_, index) => place('P' + index, placeKinds[index % placeKinds.length], 38 + index / 1000)) };
  const result = validateArea(input);
  assert.deepEqual(result.lineLabels.map(entry => entry.index), Array.from({ length: 12 }, (_, index) => index));
  assert.equal(result.places.length, 24);
  assert.deepEqual(validateArea(JSON.stringify(result)), result);
  assert.throws(() => validateArea({ ...input, lineLabels: [...input.lineLabels, { index: 0, kind: 'Trail', name: 'X' }] }));
  assert.throws(() => validateArea({ ...input, places: [...input.places, place('X', 'Crag')] }));
});

test('line labels places features and bytes are bounded by the unchanged caps', () => {
  const point = [-120.12345678901234, 38.12345678901234];
  const huge = { name: 'a'.repeat(120), source: 's'.repeat(500), routes: [], approach: Array(160).fill(point),
    lines: [Array(320).fill(point)], places: Array.from({ length: 24 }, (_, index) => place('界'.repeat(40), 'Crag', 38 + index / 1000)) };
  assert.throws(() => validateArea(huge), /22 KB/);
  assert.throws(() => validateArea(JSON.stringify(huge)), /22 KB/);
  const maxGeo = () => ({ type: 'FeatureCollection', name: 'Max', source: 'Test', osm: true, features: [
    ...Array.from({ length: 30 }, (_, index) => geoPoint({ name: 'R' + index, pitches: [pitch('5.7')] }, [-120 - index / 10000, 38])),
    geoLine({ kind: 'approach' }, [[-120, 38], [-120.1, 38.1]]),
    ...Array.from({ length: 12 }, (_, index) => geoLine({}, [[-121 - index / 10000, 39], [-121.1 - index / 10000, 39.1]])),
    ...Array.from({ length: 24 }, (_, index) => geoPoint({ name: 'P' + index, kind: 'Crag' }, [-122 - index / 10000, 40]))
  ] });
  const result = validateArea(maxGeo());
  assert.equal(result.routes.length, 30);
  assert.deepEqual(result.approach, [[-120, 38, null], [-120.1, 38.1, null]]);
  assert.equal(result.lines.length, 12);
  assert.equal(result.places.length, 24);
  assert.equal(result.osm, true);
  assert.deepEqual(validateArea(JSON.stringify(result)), result);
  const over = maxGeo(); over.features.push(over.features[over.features.length - 1]);
  assert.throws(() => validateArea(over));
  assert.throws(() => validateArea({ type: 'FeatureCollection', name: 'Max', features: Array.from({ length: 31 },
    (_, index) => geoPoint({ name: 'R' + index, pitches: [pitch('5.7')] }, [-120 - index / 10000, 38])) }));
  assert.throws(() => validateArea({ type: 'FeatureCollection', name: 'Max', features: Array.from({ length: 13 },
    (_, index) => geoLine({}, [[-121 - index / 10000, 39], [-121.1 - index / 10000, 39.1]])) }));
});

test('mixed GeoJSON labels trails and roads while keeping points and other lines unchanged', () => {
  const input = { type: 'FeatureCollection', name: 'Mixed', source: 'Test', osm: true, features: [
    geoPoint({ name: 'Route', pitches: [pitch('5.7')] }),
    geoPoint({ name: '  Parking  ', kind: 'Parking' }, [-120.5, 38.5]),
    geoPoint({ name: 'Crag with grades', kind: 'Crag', pitches: [pitch('5.8')] }, [-120.6, 38.6]),
    geoLine({ name: 'North', kind: 'Trail' }, [[-120.2, 38], [-120.2, 38.1]]),
    geoLine({ name: 'Drive', kind: 'Road' }, [[-120.3, 38], [-120.3, 38.1]]),
    geoLine({ name: 'Unlabeled', kind: 'Other' }, [[-120.4, 38], [-120.4, 38.1]]),
    geoLine({ kind: 'approach' }, [[-120, 38], [-120, 38.1, 500]])
  ] };
  const result = validateArea(input);
  assert.deepEqual(result.routes.map(route => route.name), ['Route', 'Crag with grades']);
  assert.deepEqual(result.approach, [[-120, 38, null], [-120, 38.1, 500]]);
  assert.equal(result.lines.length, 3);
  assert.deepEqual(result.lines[0], [[-120.2, 38], [-120.2, 38.1]]);
  assert.deepEqual(result.lineLabels, [
    { index: 0, kind: 'Trail', name: 'North' },
    { index: 1, kind: 'Road', name: 'Drive' }
  ]);
  assert.deepEqual(result.places, [{ name: 'Parking', kind: 'Parking', point: { lat: 38.5, lon: -120.5 } }]);
  assert.equal(result.osm, true);
  assert.deepEqual(validateArea(JSON.stringify(result)), result);
  assert.equal('osm' in validateArea({ ...input, osm: false }), false);
  assert.throws(() => validateArea({ ...input, osm: 1 }), /osm/);
  const unnamed = { ...input, features: [...input.features, geoLine({ kind: 'Trail' }, [[-120.7, 38], [-120.7, 38.1]])] };
  assert.equal(validateArea(unnamed).lineLabels.length, 2);
  assert.throws(() => validateArea({ ...input, features: [...input.features, geoLine({ name: 'Bad', kind: 'Trail' }, [[-120, 38]])] }));
});

test('fictional crag-search example preserves named lines places and route grades through JSON roundtrip', () => {
  const input = JSON.parse(readFileSync(new URL('../examples/crag-search.json', import.meta.url), 'utf8'));
  const result = validateArea(input);
  assert.deepEqual(result, input);
  assert.deepEqual(validateArea(JSON.stringify(result)), result);
  assert.equal(result.lineLabels[0].name, 'North Trail');
  assert.equal(result.places[0].kind, 'Crag');
  assert.deepEqual(result.routes[0].pitches.map(pitch => pitch.grade), ['5.8', '5.9']);
  assert.deepEqual(result.contours.map(contour => contour.elevation), [1900, 1940, 1980, 2000, 2020, 2040]);
  const model = navigation({}, result, null, 'approach');
  assert.deepEqual(model.contours, result.contours.map(contour => ({
    ...contour, points: contour.points.map(point => [...point, null])
  })));
  assert.equal(model.contourSummary, 'Topo 1900–2040 m');
  assert.deepEqual(model.lineLabels, result.lineLabels);
  assert.deepEqual(model.places, result.places);
  assert.equal(model.lines.length, result.lines.length);
});
