import { gradeRank } from '../common/grades.js';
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
  assert.match(result.source, /1 climb uses overall route grades with unknown pitch count/);
  assert.doesNotMatch(result.source, /[;:]/);
});

test('OpenBeta retains supported overflow and discloses whole oversized and unsupported climbs', async () => {
  const climbs = [ { ...climb(), type: { boulder: true } }, { ...climb(), grades: { yds: '5.16a' } },
    { ...climb(), pitches: Array(65).fill({ grades: { yds: '5.8' } }) },
    { ...climb(), pitches: Array(31).fill({ grades: { yds: '5.8' } }) }, ...Array.from({ length: 35 }, climb) ];
  const results = await downloadAreas('Gully', fetchBody(beta(climbs)));
  assert.deepEqual(results.map(a => a.routes.length), [30, 6]);
  assert.equal(results[0].routes[0].pitches.length, 31);
  assert.ok(results.every(a => /2 unsupported climbs omitted/.test(a.source)));
  assert.ok(results.every(a => /1 climb over 64 pitches omitted/.test(a.source)));
  assert.ok(results.every(a => !/truncated/.test(a.source)));
});

test('31 and 61 climbs become consecutive canonical sectors without dropping duplicate route names', async () => {
  for (const count of [31, 61]) {
    const climbs = Array.from({ length: count }, (_, index) => ({ ...climb(), name: 'Same name', metadata: { lat: 38 + index / 10000, lng: -120 } }));
    const results = await downloadAreas('Gully', fetchBody(beta(climbs)));
    assert.deepEqual(results.map(a => a.routes.length), count === 31 ? [30, 1] : [30, 30, 1]);
    assert.deepEqual(results.flatMap(a => a.routes.map(r => r.point.lat)), climbs.map(c => c.metadata.lat));
    assert.equal(new Set(results.map(a => a.name)).size, results.length);
    results.forEach((a, i) => {
      assert.ok(a.name.endsWith(' [' + (i + 1) + '/' + results.length + ']'));
      assert.deepEqual(validateArea(a), a);
      assert.match(a.source, /0 unsupported climbs omitted/);
    });
  }
});

test('UTF8 byte overflow creates extra consecutive sectors and retains all long multipitch routes', async () => {
  const climbs = Array.from({ length: 61 }, (_, i) => ({ ...climb(), name: String(i).padStart(2, '0') + '界'.repeat(118), pitches: Array(64).fill({ grades: { yds: '5.10a' } }) }));
  const results = await downloadAreas('Gully', fetchBody(beta(climbs)));
  assert.ok(results.length > 3);
  assert.deepEqual(results.flatMap(a => a.routes.map(r => r.name)), climbs.map(c => c.name));
  for (const result of results) {
    assert.ok(result.routes.length <= 30);
    assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 22 * 1024);
    assert.deepEqual(validateArea(result), result);
    assert.match(result.source, /0 unsupported climbs omitted/);
  }
});

test('single sector names stay unchanged and long multisector names leave room for distinct suffixes', async () => {
  const body = beta([climb()]); body.data.areas[0].area_name = '界'.repeat(120); body.data.areas[0].pathTokens = [];
  const [single] = await downloadAreas('Gully', fetchBody(body));
  assert.equal(single.name, '界'.repeat(120));
  body.data.areas[0].climbs = Array.from({ length: 61 }, climb);
  const results = await downloadAreas('Gully', fetchBody(body));
  assert.equal(results.length, 3);
  assert.equal(new Set(results.map(a => a.name)).size, 3);
  assert.ok(results.every(a => a.name.length <= 120 && Buffer.byteLength(JSON.stringify(a)) <= 22 * 1024));
});

test('fallback coordinates and overall grade disclosures count only routes in each sector', async () => {
  const climbs = [...Array.from({ length: 30 }, climb), { ...climb(), metadata: {}, pitches: [{ grades: { yds: '5.6' } }, { grades: { yds: '5.8' } }] }];
  const results = await downloadAreas('Gully', fetchBody(beta(climbs)));
  assert.match(results[0].source, /0 climbs using area coordinates/);
  assert.match(results[0].source, /30 climbs use overall route grades/);
  assert.match(results[1].source, /1 climb using area coordinates/);
  assert.match(results[1].source, /0 climbs use overall route grades/);
  assert.deepEqual(results[1].routes[0].pitches, [pitch('5.6'), pitch('5.8')]);
});

test('bad or absent grades are omitted rather than invented and remain disclosed across sectors', async () => {
  const climbs = [...Array.from({ length: 31 }, climb),
    { ...climb(), grades: {} }, { ...climb(), grades: { yds: '5.16a' } },
    { ...climb(), pitches: [{ grades: { yds: '5.6' } }, { grades: {} }] }];
  const results = await downloadAreas('Gully', fetchBody(beta(climbs)));
  assert.equal(results.flatMap(a => a.routes).length, 31);
  assert.ok(results.every(a => /3 unsupported climbs omitted/.test(a.source)));
  assert.ok(results.flatMap(a => a.routes).every(r => r.pitches[0].grade === '5.9'));
});

test('24-sector limit applies across matched areas and rejects excess without returning a partial library', async () => {
  const body = beta(Array.from({ length: 720 }, climb));
  assert.equal((await downloadAreas('Gully', fetchBody(body))).length, 24);
  body.data.areas[0].climbs.push(climb());
  await assert.rejects(downloadAreas('Gully', fetchBody(body)), /exceeds 24 sectors/);
  const matches = Array.from({ length: 6 }, (_, i) => ({ ...beta(Array.from({ length: 120 }, climb)).data.areas[0], pathTokens: ['Region ' + i, 'Gully'] }));
  const results = await downloadAreas('Gully', fetchBody({ data: { areas: matches } }));
  assert.equal(results.length, 24);
  assert.equal(results.flatMap(a => a.routes).length, 720);
  assert.equal(new Set(results.map(a => a.name)).size, 24);
  matches[5].climbs.push(climb());
  await assert.rejects(downloadAreas('Gully', fetchBody({ data: { areas: matches } })), /exceeds 24 sectors/);
  await assert.rejects(downloadAreas('Gully', fetchBody({ data: { areas: Array(7).fill(matches[0]) } })), /more than 6/);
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


import { routeMatches, usableRoute, nextRoutePitch } from '../common/watch-gps.js';
import { createSession, startAttempt, finishAttempt, serializeSession, restoreSession } from '../common/session.js';

test('OpenBeta preserves real Aggro Gully and Gallery labels including mixed pitch grades', async () => {
  const labels = ['5.11b/c', '5.12b/c', '5.9+', '5.8-', '5.10+', '5.12'];
  const climbs = labels.map(grade => ({ ...climb(), name: grade, grades: { yds: grade } }));
  climbs.push({ ...climb(), name: 'Linked', pitches: labels.map(grade => ({ grades: { yds: grade } })) });
  const [result] = await downloadAreas('Aggro Gully', fetchBody(beta(climbs)));
  assert.deepEqual(result.routes.slice(0, 6).map(r => r.pitches[0].grade), labels);
  assert.deepEqual(result.routes[6].pitches.map(p => p.grade), labels);
  assert.match(result.source, /0 unsupported climbs omitted/);
  assert.deepEqual(validateArea(JSON.stringify(result)), result);
  assert.ok(result.routes.every(usableRoute));
  const ordered = routeMatches(result.routes, result.routes[0].point);
  assert.equal(ordered[0].name, '5.12b/c');
  const s = createSession('Outdoor', 0);
  s.selectedRoute = { route: result.routes[6], routeIndex: null };
  for (let i = 0; i < labels.length; i += 1) {
    const pitch = nextRoutePitch(s);
    assert.equal(pitch.grade, labels[i]);
    const attempt = startAttempt(s, i * 2000 + 1000, { ...pitch, nextPitch: i > 0 });
    s.selectedRoute.routeIndex = attempt.routeIndex;
    finishAttempt(s, i * 2000 + 2000, { style: 'Redpoint' });
    Object.assign(s, restoreSession(serializeSession(s)));
  }
  assert.equal(nextRoutePitch(s), null);
  assert.deepEqual(s.attempts.map(a => a.grade), labels);
});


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

test('OpenBeta retains long known grades and omits 65 before considering overall fallback', async () => {
  const accepted = [31, 64].map(count => ({ ...climb(), name: 'Long' + count,
    pitches: Array.from({ length: count }, (_, i) => ({ grades: { yds: i % 2 ? '5.12b/c' : '5.9+' } })) }));
  const oversized = [
    { ...climb(), name: 'Too long', pitches: Array(65).fill({ grades: { yds: '5.8' } }) },
    { ...climb(), name: 'Missing grades too long', pitches: Array(65).fill({}) }
  ];
  const fallback = { ...climb(), name: 'Unknown accepted', pitches: Array(64).fill({}) };
  const results = await downloadAreas('Gully', fetchBody(beta([...accepted, ...oversized, fallback])));
  const routes = results.flatMap(a => a.routes);
  assert.deepEqual(routes.map(r => r.name), ['Long31', 'Long64', 'Unknown accepted']);
  assert.deepEqual(routes.slice(0, 2).map(r => r.pitches.map(p => p.grade)), accepted.map(c => c.pitches.map(p => p.grades.yds)));
  assert.deepEqual(routes[2].pitches, [pitch('5.9')]);
  assert.ok(results.every(a => /2 climbs over 64 pitches omitted/.test(a.source)));
  assert.match(results[0].source, /1 climb uses overall route grades with unknown pitch count/);
  for (const route of oversized) {
    await assert.rejects(downloadAreas('Gully', fetchBody(beta([route]))), /1 climb over 64 pitches/);
  }
});

test('64-pitch sectors retain every route and pitch within the unchanged route/byte caps', async () => {
  const climbs = Array.from({ length: 31 }, (_, index) => ({ ...climb(), name: 'Long' + index,
    pitches: Array.from({ length: 64 }, (_, i) => ({ grades: { yds: i % 2 ? '5.11b/c' : '5.9' } })) }));
  const results = await downloadAreas('Gully', fetchBody(beta(climbs)));
  assert.ok(results.length > 2);
  assert.deepEqual(results.flatMap(a => a.routes.map(r => r.name)), climbs.map(c => c.name));
  for (const area of results) {
    assert.ok(area.routes.length <= 30); assert.ok(Buffer.byteLength(JSON.stringify(area)) <= 22 * 1024);
    assert.deepEqual(validateArea(area), area); assert.match(area.source, /0 climbs over 64 pitches omitted/);
    for (const route of area.routes) assert.deepEqual(route.pitches.map(p => p.grade), climbs[0].pitches.map(p => p.grades.yds));
  }
});


test('search-wide oversized counts include discarded areas in either match order', async () => {
  const oversized = { ...beta([]).data.areas[0], area_name: 'Oversized only', climbs: [
    { ...climb(), pitches: Array(65).fill({ grades: { yds: '5.8' } }) }
  ] };
  const usable = { ...beta([]).data.areas[0], area_name: 'Usable', climbs: Array.from({ length: 31 }, (_, index) => ({ ...climb(), name: 'R' + index })) };
  for (const areas of [[oversized, usable], [usable, oversized]]) {
    const results = await downloadAreas('Gully', fetchBody({ data: { areas } }));
    assert.deepEqual(results.flatMap(a => a.routes.map(r => r.name)), usable.climbs.map(c => c.name));
    assert.deepEqual(results.map(a => a.routes.length), [30, 1]);
    for (const result of results) {
      assert.match(result.source, /Search total 1 climb over 64 pitches omitted/);
      assert.doesNotMatch(result.source, /1 climbs/);
      assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 22 * 1024);
      assert.deepEqual(validateArea(result), result);
    }
  }
  await assert.rejects(downloadAreas('Gully', fetchBody({ data: { areas: [oversized, oversized] } })), /2 climbs over 64 pitches omitted/);
});

test('oversized totals include retained areas and geography uses whole valid coordinate pairs', async () => {
  const over = { ...climb(), pitches: Array(65).fill({}) };
  const matches = [
    { ...beta([]).data.areas[0], climbs: [over] },
    { ...beta([]).data.areas[0], climbs: [over, { ...climb(), metadata: { lat: 45 } }] }
  ];
  const [result] = await downloadAreas('Gully', fetchBody({ data: { areas: matches } }));
  assert.match(result.source, /Search total 2 climbs over 64 pitches omitted/);
  assert.match(result.source, /1 climb using area coordinates/);
  assert.deepEqual(result.routes[0].point, { lat: 38, lon: -120 });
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
