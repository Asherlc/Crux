import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { get } from 'node:http';
import { catalogueServer, lookup } from '../.tools/catalogue.js';
import { routeArea } from '../.tools/routes.js';

const id = '06a4e59a-2992-45a8-9eab-2edaf723ca47';
const area = { uuid: id, area_name: 'Wall', ancestors: [id], pathTokens: ['Wall'],
  metadata: { leaf: true, lat: 37, lng: -119 }, totalClimbs: 1 };
const climb = { uuid: '16a4e59a-2992-45a8-9eab-2edaf723ca47', name: 'Ridge', type: { trad: true },
  grades: { yds: '5.9' }, metadata: area.metadata };
const response = data => Response.json({ data });

test('area search preserves successful source when another fails, and only OpenBeta sees coordinates', async () => {
  const requests = [];
  const get = async (url, options) => {
    requests.push(url);
    assert.equal(new Headers(options.headers).has('X-CData-Key'), false);
    if (url.includes('mountainproject')) return new Response('', { status: 503 });
    const { variables } = JSON.parse(options.body);
    return variables.bbox ? response({ cragsWithin: [area, { ...area, metadata: { lat: 38, lng: -119 } }] })
      : response({ areas: [area] });
  };
  const result = await lookup({ action: 'areas', name: 'Wall' }, get);
  assert.match(result.notice, /Mountain Project unavailable/);
  assert.deepEqual(result.areas, [{ id, provider: 'openbeta', name: 'Wall', point: { lat: 37, lon: -119 }, location: '' }]);
  assert.equal(requests.length, 2);
  requests.length = 0;
  const nearby = await lookup({ action: 'nearby', lat: 37, lon: -119, radius: 1000 }, get);
  assert.deepEqual(nearby.areas, result.areas);
  assert.match(nearby.notice, /partial/);
  assert.deepEqual(requests, ['https://api.openbeta.io']);
  await assert.rejects(lookup({ action: 'nearby', lat: 91, lon: 0, radius: 1 }, get));
  await assert.rejects(lookup({ action: 'routes', provider: 'thecrag', id }, get));
  assert.equal(requests.length, 1);
});

test('Mountain Project area point and summary remain distinct from route coordinates and pitches', async () => {
  const result = await lookup({ action: 'routes', provider: 'mountain-project', id: '42' }, async url => {
    assert.equal(url, 'https://www.mountainproject.com/api/v2/areas/42');
    return Response.json({ id: 42, title: 'Wall', coordinates: [-119, 37], sections: [], access_notes: [],
      route_type_counts: { total: 2 }, is_leaf: true, children: [
        { type: 'Route', id: 1, title: 'Edge', difficulty: '5.9', pitches: 4, route_types: ['Sport'] },
        { type: 'Route', id: 2, title: 'Other', difficulty: 'V4', route_types: ['Boulder'] }
      ] });
  });
  assert.equal(result.routes.length, 1);
  const route = result.routes[0];
  assert.deepEqual(route.point, { lat: 37, lon: -119 });
  assert.equal(route.areaPoint, true);
  assert.equal(route.guide, undefined);
  const map = routeArea(result.routes, [0], 'My wall');
  assert.match(map.source, /Mountain Project/);
  assert.equal(map.routes[0].pitches.length, 1);
});

test('public YDS routes require explicit rock types without conflicting disciplines', async () => {
  const conflicts = ['Alpine', 'Ice', 'Snow', 'Mixed', 'Aid'];
  const types = [['Sport'], ['Trad', 'TR'], ['TR'], ['Top Rope'], [], ['Scramble'], ['Ice'],
    ['Sport', 'Boulder'], ...conflicts.map(label => ['Trad', label])];
  const children = types.map((route_types, index) => ({
    type: 'Route', id: index + 1, title: route_types.join('/') || 'Unknown', difficulty: '5.9', route_types
  }));
  const mp = await lookup({ action: 'routes', provider: 'mountain-project', id: '42' }, async () =>
    Response.json({ id: 42, title: 'Wall', is_leaf: true, sections: [], access_notes: [],
      route_type_counts: { total: children.length }, children }));
  assert.deepEqual(mp.routes.map(r => r.name), ['Sport', 'Trad/TR', 'TR', 'Top Rope']);

  const disciplines = [{ sport: true }, { trad: true, tr: true }, { tr: true }, {}, { deepwatersolo: true },
    { ice: true }, { sport: true, bouldering: true }, ...conflicts.map(label => ({ trad: true, [label.toLowerCase()]: true }))];
  const climbs = disciplines.map((type, index) => ({
    ...climb, uuid: index.toString(16) + climb.uuid.slice(1), name: Object.keys(type).join('/') || 'Unknown', type
  }));
  const ob = await lookup({ action: 'routes', provider: 'openbeta', id }, async () =>
    response({ area: { ...area, totalClimbs: climbs.length, climbs } }));
  assert.deepEqual(ob.routes.map(r => r.name), ['sport', 'trad/tr', 'tr']);
});

test('only contiguous supported YDS grades become a Crux guide', async () => {
  const pitch = (pitchNumber, yds) => ({ pitchNumber, grades: { yds } });
  for (const [pitches, expected] of [
    [[pitch(2, '5.9'), pitch(1, '5.6')], ['5.6', '5.9']],
    [[pitch(3, '5.9'), pitch(1, '5.6')], undefined],
    [[pitch(2, 'unknown'), pitch(1, '5.6')], undefined]
  ]) {
    const result = await lookup({ action: 'routes', provider: 'openbeta', id },
      async () => response({ area: { ...area, climbs: [{ ...climb, pitches }] } }));
    assert.deepEqual(result.routes[0].guide, expected);
    assert.equal(result.routes[0].areaPoint, true);
  }
});

test('private page never sends a public request, returns private notes or guesses a point', async () => {
  const input = { action: 'logbook', page: 2, key: 'private-test-key' };
  const ascent = { epoch: 12, id: 12033, markdown: 'private note', route: { id: 31, name: 'Ridge', grade: 'YDS:5.8' } };
  let count = 0;
  const result = await lookup(input, async (url, init) => {
    count++;
    assert.equal(url, 'https://www.thecrag.com/api/logbook/ascents?page=2');
    assert.equal(init.headers['X-CData-Key'], 'key=' + input.key);
    assert.equal(init.redirect, 'manual');
    return response({ account: { id: 12034 }, ascents: [ascent, ascent], numberAscents: 4, page: 2, perPage: 2 });
  });
  assert.equal(count, 1);
  assert.equal(result.routes.length, 1);
  assert.equal(result.routes[0].point, null);
  assert.equal(result.routes[0].grade, '5.8');
  assert.doesNotMatch(JSON.stringify(result), /private note|private-test-key|12033|12034|epoch|account/i);
});

test('KAYA name search uses its public adapter, keeps coordinates and literal non-YDS climbs read only', async () => {
  let payload;
  const result = await lookup({ action: 'kaya', name: ' Supercrack ' }, async (url, options) => {
    assert.equal(url, 'https://kaya-beta.kayaclimb.com/graphql');
    assert.equal(new Headers(options.headers).has('authorization'), false);
    payload = JSON.parse(options.body);
    return response({ webSearchForClimb: [
      { id: '31', slug: 'supercrack', name: 'Supercrack', climb_type: { name: 'Routes' }, grade: { name: '5.10a' },
        gym: null, board: null, destination: { id: 'd1', name: 'Indian Creek', latitude: 38.0, longitude: -109.5 },
        area: { id: 'a1', name: 'Way Rambo', latitude: 38.1, longitude: -109.6 }, subarea: null, angle: null },
      { id: '32', slug: 'boulder', name: 'Supercrack Boulder', climb_type: { name: 'Bouldering' }, grade: { name: 'V4' },
        gym: null, board: null, destination: { id: 'd1', name: 'Indian Creek', latitude: 38.0, longitude: -109.5 },
        area: null, subarea: null, angle: null }
    ] });
  });
  assert.equal(payload.variables.name, 'Supercrack');
  assert.deepEqual(result.routes.map(item => [item.name, item.grade, item.readOnly, item.kind, item.point]), [
    ['Supercrack', '5.10a', undefined, undefined, { lat: 38.1, lon: -109.6 }],
    ['Supercrack Boulder', 'V4', true, 'boulder', { lat: 38, lon: -109.5 }]
  ]);
  assert.equal(result.routes[0].provider, 'kaya');
  assert.match(routeArea(result.routes, [0], 'Indian Creek').source, /KAYA/);
  assert.match(result.notice, /KAYA results/);
  await assert.rejects(lookup({ action: 'kaya', name: '  ' }, async () => assert.fail('no request')));
  await assert.rejects(lookup({ action: 'kaya', name: 'x'.repeat(121) }, async () => assert.fail('no request')));
});

test('local server enforces origin, host, type and body size and sanitizes failures', async t => {
  let calls = 0;
  const server = catalogueServer('library', async () => { calls++; throw Error('secret'); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const headers = { origin, 'content-type': 'application/json' };
  const body = JSON.stringify({ action: 'logbook', key: 'secret', page: 1 });
  const post = (opts = {}) => fetch(origin + '/catalogue', { method: 'POST', headers, body, ...opts });
  assert.equal(await (await fetch(origin)).text(), 'library');
  const [wrongHost] = await once(get(origin, { headers: { Host: 'localhost:' + server.address().port } }), 'response');
  wrongHost.resume();
  assert.equal(wrongHost.statusCode, 403);
  assert.equal((await fetch(origin + '/.git/config')).status, 403);
  assert.equal((await post({ headers: { ...headers, origin: 'https://example.com' } })).status, 403);
  assert.equal((await post({ headers: { origin } })).status, 403);
  assert.equal((await post({ body: 'x'.repeat(4097) })).status, 413);
  assert.equal(calls, 0);
  const result = await post();
  assert.equal(result.status, 400);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(await result.text(), /secret/);
  assert.equal(calls, 1);
});
