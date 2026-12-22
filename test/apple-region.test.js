import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadAreas, findProblems, discoverNearbyAreas, downloadSelectedArea } from '../.tools/area-download.js';

const center = { lat: 38, lon: -120 };
const countryId = '36a4e59a-2992-45a8-9eab-2edaf723ca47';
const valleyId = '46a4e59a-2992-45a8-9eab-2edaf723ca47';
const area = { uuid: '06a4e59a-2992-45a8-9eab-2edaf723ca47', area_name: 'Garden', pathTokens: ['Country', 'Valley', 'Garden'],
  ancestors: [countryId, valleyId, '06a4e59a-2992-45a8-9eab-2edaf723ca47'], metadata: { leaf: true, lat: 38, lng: -120, mp_id: '42' }, totalClimbs: 1 };
const climb = { uuid: '16a4e59a-2992-45a8-9eab-2edaf723ca47', name: 'Ramp',
  type: { trad: true }, grades: { yds: '5.9' }, metadata: area.metadata,
  parent: { uuid: area.uuid, area_name: area.area_name, metadata: area.metadata } };

function fixture({ url, body }) {
  if (url.includes('mountainproject.com/api/v2/search')) {
    return { body: { total: { value: 1, relation: 'eq' }, hits: [{ _source: {
      id: 'areas.42', title: 'Garden', type: 'Area', location: [-120, 38], breadcrumbs: 'Country > Valley', url: 'https://www.mountainproject.com/area/42/garden'
    } }] } };
  }
  if (url.endsWith('/areas/42')) return { body: { id: 42, title: 'Garden', breadcrumbs: 'Country > Valley', coordinates: [-120, 38], sections: [], access_notes: [],
    route_type_counts: { total: 1 }, child_areas_count: 0, is_leaf: true, children: [{ type: 'Route', id: 2, title: 'Pebble', difficulty: 'V4', route_types: ['Boulder'] }] } };
  const { query } = JSON.parse(body);
  const data = query.includes('cragsWithin') ? { cragsWithin: [area] } : query.includes('areas(') ? { areas: [area] }
    : { area: { ...area, children: [], climbs: [climb] } };
  return { body: JSON.stringify({ data }) };
}

test('phone download merges matching provider areas and retains combined attribution', async () => {
  const packs = await downloadAreas('Garden', fixture);
  assert.equal(packs.length, 1);
  assert.match(packs[0].name, /\[Mountain Project \+ OpenBeta\]/);
  assert.deepEqual(packs[0].routes.find(route => route.name === 'Pebble').pitches,
    [{ discipline: 'boulder', system: 'V', grade: 'V4' }]);
  assert.deepEqual(packs[0].routes.find(route => route.name === 'Ramp').pitches,
    [{ discipline: 'rock', system: 'YDS', grade: '5.9' }]);
  const [partial] = await downloadAreas('Garden', req => req.url.includes('mountainproject') ? fixture(req) : { status: 503 });
  assert.equal(partial.routes[0].name, 'Pebble');
});

test('named downloads keep the parent climbs, follow empty branches and visit each provider ID once', async () => {
  const visits = [];
  const westId = '26a4e59a-2992-45a8-9eab-2edaf723ca47';
  const wallId = '56a4e59a-2992-45a8-9eab-2edaf723ca47';
  const node = (uuid, name, pathTokens, ancestors, leaf, children = [], climbs = []) => ({
    uuid, area_name: name, pathTokens, ancestors, totalClimbs: climbs.length,
    metadata: { lat: 38, lng: -120, leaf }, children, climbs
  });
  const packs = await downloadAreas('Garden', req => {
    if (req.url.includes('mountainproject')) return { status: 503 };
    const { query, variables } = JSON.parse(req.body);
    if (query.includes('areas(')) return fixture(req);
    const root = node(area.uuid, 'Garden', area.pathTokens, area.ancestors, false,
      [node(westId, 'West', [...area.pathTokens, 'West'], [...area.ancestors, westId], false)]);
    const west = node(westId, 'West', [...area.pathTokens, 'West'], [...area.ancestors, westId], false,
      [node(area.uuid, 'Garden', area.pathTokens, area.ancestors, false), node(wallId, 'Wall', [...area.pathTokens, 'West', 'Wall'], [...area.ancestors, westId, wallId], true,
        [], [{ ...climb, uuid: '66a4e59a-2992-45a8-9eab-2edaf723ca47', name: 'Face', type: { sport: true }, grades: { yds: '5.9' }, parent: { uuid: wallId, area_name: 'Wall', metadata: area.metadata } }])]);
    const current = variables.uuid === area.uuid ? root : variables.uuid === westId ? west
      : node(wallId, 'Wall', [...area.pathTokens, 'West', 'Wall'], [...area.ancestors, westId, wallId], true,
        [], [{ ...climb, uuid: '66a4e59a-2992-45a8-9eab-2edaf723ca47', name: 'Face', type: { sport: true }, grades: { yds: '5.9' }, parent: { uuid: wallId, area_name: 'Wall', metadata: area.metadata } }]);
    if (query.includes('CatalogueParentContext')) visits.push(variables.uuid);
    return { body: { data: { area: current } } };
  });
  assert.deepEqual(visits, [area.uuid, westId, wallId]);
  assert.deepEqual(packs.map(pack => pack.path), [['Country', 'Valley', 'Garden', 'West', 'Wall']]);
  assert.equal(packs[0].name, 'Wall (Garden, West) [openbeta]');
  assert.deepEqual(packs[0].routes.map(route => route.name), ['Face']);
});

test('Mountain Project keeps parent climbs and carried ancestry through deep subareas', async () => {
  const visits = [];
  const packs = await downloadAreas('Garden', req => {
    if (!req.url.includes('mountainproject')) return { status: 503 };
    if (req.url.includes('/search')) {
      const response = fixture(req);
      response.body.hits[0]._source.breadcrumbs = 'Country > Valley > Garden';
      return response;
    }
    const id = Number(req.url.split('/').pop());
    visits.push(id);
    const areaResponse = (areaId, title, breadcrumbs, children) => ({ body: {
      id: areaId, title, breadcrumbs, coordinates: [-120, 38], sections: [], access_notes: [],
      route_type_counts: { total: 1 }, child_areas_count: children.filter(child => child.type === 'Area').length,
      is_leaf: !children.some(child => child.type === 'Area'), children
    } });
    const child = (childId, title) => ({ type: 'Area', id: childId, title });
    if (id === 42) return areaResponse(42, 'Garden', 'Country > Valley > Garden', [
      { type: 'Route', id: 2, title: 'Pebble', difficulty: 'V4', route_types: ['Boulder'] }, child(43, 'West')
    ]);
    if (id === 43) return areaResponse(43, 'West', 'Garden > West', [child(44, 'Wall')]);
    return areaResponse(44, 'Wall', 'West > Wall', [
      { type: 'Route', id: 3, title: 'Face', difficulty: '5.9', route_types: ['Sport'] }
    ]);
  });
  assert.deepEqual(visits, [42, 43, 44]);
  assert.deepEqual(packs.map(pack => pack.path), [
    ['Country', 'Valley', 'Garden'], ['Country', 'Valley', 'Garden', 'West', 'Wall']
  ]);
  assert.deepEqual(packs.map(pack => pack.routes[0].name), ['Pebble', 'Face']);
});

test('malformed child lists leave the other catalogue available', async () => {
  for (const children of [null, {}, [null]]) {
    const packs = await downloadAreas('Garden', req => {
      const response = fixture(req);
      if (req.url.endsWith('/areas/42')) response.body.children = children;
      return response;
    });
    assert.deepEqual(packs.map(pack => pack.name), ['Garden (Country, Valley) [Mountain Project + OpenBeta]']);
  }
});

test('a non-leaf catalogue area downloads supported descendants even without direct climbs', async () => {
  const child = '26a4e59a-2992-45a8-9eab-2edaf723ca47';
  const packs = await downloadAreas('Garden', req => {
    if (req.url.includes('mountainproject')) return { status: 503 };
    const { query, variables } = JSON.parse(req.body);
    if (query.includes('areas(')) return fixture(req);
    if (variables.uuid === area.uuid) {
      if (!query.includes('children')) return { status: 400 };
      const arch = { ...area, uuid: child, area_name: 'Arch', pathTokens: ['Garden', 'Arch'], ancestors: [area.uuid, child], metadata: { ...area.metadata, leaf: true } };
      return { body: { data: { area: { ...area, metadata: { ...area.metadata, leaf: false }, children: [arch], climbs: [] } } } };
    }
    return { body: { data: { area: { ...area, uuid: child, area_name: 'Arch', pathTokens: ['Garden', 'Arch'], ancestors: [area.uuid, child],
      metadata: { ...area.metadata, leaf: true }, climbs: [{ ...climb, parent: { uuid: child, area_name: 'Arch', metadata: area.metadata } }], children: [] } } } };
  });
  assert.deepEqual(packs.map(pack => pack.path), [['Country', 'Valley', 'Garden', 'Arch']]);
  assert.equal(packs[0].routes[0].name, 'Ramp');
});

test('overlarge trees stop with an actionable error before requesting every child', async () => {
  let calls = 0;
  await assert.rejects(downloadAreas('Garden', req => {
    if (req.url.includes('mountainproject')) return { status: 503 };
    const { query } = JSON.parse(req.body);
    if (query.includes('areas(')) return fixture(req);
    calls++;
    return { body: { data: { area: { ...area, metadata: { ...area.metadata, leaf: false }, children: Array.from({ length: 70 }, (_, i) => ({
      uuid: (i + 100).toString(16).padStart(8, '0') + '-2992-45a8-9eab-2edaf723ca47', area_name: 'Subarea ' + i,
      pathTokens: [...area.pathTokens, 'Subarea ' + i], ancestors: [...area.ancestors, (i + 100).toString(16).padStart(8, '0') + '-2992-45a8-9eab-2edaf723ca47'],
      metadata: { leaf: true, lat: 38, lng: -120 }
    })), climbs: [] } } } };
  }), /smaller area/);
  assert.equal(calls, 1);
});

test('regional downloads use catalogue radius discovery and check inputs before sending', async () => {
  const [pack] = await downloadAreas('', fixture, center, 1000);
  assert.equal(pack.routes[0].name, 'Ramp');
  const unused = () => assert.fail('Invalid request must not reach the network');
  await assert.rejects(downloadAreas('', unused, { lat: 91, lon: -120 }), /Invalid region center/);
  await assert.rejects(downloadAreas('', unused, center, 2000), /radius must be/);
  await assert.rejects(downloadAreas('x', unused), /3–60/);
  await assert.rejects(downloadAreas('Garden', () => ({ body: ' '.repeat(1048577) })), /unavailable/);
});

test('regional lookup rounds coordinates to three decimals and filters against the full precision center', async () => {
  const calls = [];
  // The crag is within 250 m of this fix but outside 250 m of the rounded center.
  const preciseCenter = { lat: 38.00151, lon: -120.00151 };
  const [pack] = await downloadAreas('', async request => {
    calls.push(request);
    return fixture(request);
  }, preciseCenter, 250);
  const lookup = calls.find(call => call.url === 'https://api.openbeta.io');
  assert.ok(lookup);
  const request = JSON.parse(lookup.body);
  assert.ok(request.query.includes('cragsWithin'));
  assert.ok(Math.abs((request.variables.bbox[1] + request.variables.bbox[3]) / 2 - 38.002) < 1e-9);
  assert.ok(Math.abs((request.variables.bbox[0] + request.variables.bbox[2]) / 2 + 120.002) < 1e-9);
  assert.equal(pack.routes[0].name, 'Ramp');
});

function problemFixture({ url, body }) {
  if (url.includes('mountainproject.com/api/v2/search')) {
    if (JSON.parse(body).types[0] !== 'Route') return { status: 503, body: '' };
    return { body: { total: { value: 1, relation: 'eq' }, hits: [{ _source: {
      id: 'routes.42', type: 'Route', title: 'Pebble', url: 'https://www.mountainproject.com/route/42/pebble',
      breadcrumbs: 'Garden', difficulty: { string: 'V3' }, location: [-120, 38], tags: ['Boulder']
    } }] } };
  }
  const { query, variables } = JSON.parse(body);
  if (query.includes('cragsWithin')) {
    assert.ok(Math.abs((variables.bbox[1] + variables.bbox[3]) / 2 - 38) < 1e-9);
    assert.ok(Math.abs((variables.bbox[0] + variables.bbox[2]) / 2 - -120) < 1e-9);
    const near = { ...area, area_name: 'Near Crag', metadata: { leaf: true, lat: 38.00004, lng: -120.00004 } };
    return { body: JSON.stringify({ data: { cragsWithin: [near] } }) };
  }
  if (query.includes('areas(')) return { status: 503, body: '' };
  const local = { ...area, area_name: 'Near Crag', metadata: { leaf: true, lat: 38.00004, lng: -120.00004 } };
  const climbs = [
    { uuid: '16a4e59a-2992-45a8-9eab-2edaf723ca41', name: 'Pebble', type: { bouldering: true }, grades: { vscale: 'V3' }, metadata: { lat: 38.00004, lng: -120.00004 } },
    { uuid: '16a4e59a-2992-45a8-9eab-2edaf723ca42', name: 'Edge', type: { bouldering: true }, grades: { font: '6A' }, metadata: { lat: 38.00134, lng: -120.00004 } },
    { uuid: '16a4e59a-2992-45a8-9eab-2edaf723ca43', name: 'Outside', type: { bouldering: true }, grades: { vscale: 'V4' }, metadata: { lat: 38.0015, lng: -120.00004 } },
    { uuid: '16a4e59a-2992-45a8-9eab-2edaf723ca44', name: 'Roped', type: { sport: true }, grades: { yds: '5.9' }, metadata: { lat: 38.00004, lng: -120.00004 } }
  ];
  return { body: JSON.stringify({ data: { area: { ...local, climbs } } }) };
}

test('problem suggestions round nearby discovery, keep boulders inside 150 m, and tolerate provider failure', async () => {
  const calls = [];
  const problems = await findProblems({ center: { lat: 38.00004, lon: -120.00004 } }, async request => {
    calls.push(request);
    return problemFixture(request);
  });
  assert.deepEqual(problems.map(p => p.name), ['Pebble', 'Edge']);
  assert.deepEqual(problems.map(p => p.pitches), [
    [{ discipline: 'boulder', system: 'V', grade: 'V3' }],
    [{ discipline: 'boulder', system: 'Font', grade: '6A' }]
  ]);
  assert.ok(problems.every(p => p.area === 'Near Crag' && p.source === 'openbeta'));
  assert.ok(calls.some(call => {
    if (call.url !== 'https://api.openbeta.io') return false;
    const request = JSON.parse(call.body);
    return request.query.includes('cragsWithin') && Math.abs((request.variables.bbox[1] + request.variables.bbox[3]) / 2 - 38) < 1e-9;
  }));
});

test('problem name search works without a location and invalid or conflicting queries never fetch', async () => {
  const problems = await findProblems({ name: 'Pebble' }, problemFixture);
  assert.equal(problems[0].name, 'Pebble');
  const unused = () => assert.fail('Invalid request must not reach the network');
  for (const name of ['ab', 'x'.repeat(61), 'https://example.org/problem']) {
    await assert.rejects(findProblems({ name }, unused));
  }
  await assert.rejects(findProblems({ name: 'Pebble', center }, unused));
  await assert.rejects(findProblems({ center: { lat: 91, lon: -120 } }, unused));
});

test('nearby preview rounds the lookup, filters locally and sorts without fetching routes', async () => {
  const near = { ...area, pathTokens: ['Valley', 'Garden'], ancestors: [climb.uuid, area.uuid] };
  const other = (uuid, name, lat) => ({ ...area, uuid, area_name: name, pathTokens: [name],
    ancestors: [uuid], metadata: { ...area.metadata, lat } });
  const calls = [];
  const matches = await discoverNearbyAreas({ center: { lat: 38.0004, lon: -120 }, radiusM: 250 }, req => {
    calls.push(JSON.parse(req.body));
    return { body: { data: { cragsWithin: [
      other('26a4e59a-2992-45a8-9eab-2edaf723ca47', 'West', 38.0025),
      other('36a4e59a-2992-45a8-9eab-2edaf723ca47', 'Outside', 37.9980), near
    ] } } };
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].query, /cragsWithin/);
  const { bbox } = calls[0].variables;
  assert.ok(Math.abs((bbox[1] + bbox[3]) / 2 - 38) < 1e-9);
  assert.deepEqual(matches.map(a => [a.name, Math.round(a.metres)]), [['Garden', 44], ['West', 234]]);
  const requests = [];
  const [pack] = await downloadSelectedArea(matches[0], req => {
    requests.push(JSON.parse(req.body).variables.uuid);
    return fixture(req);
  });
  assert.deepEqual([...new Set(requests)], [area.uuid]);
  assert.deepEqual(pack.path, ['Valley', 'Garden']);
  assert.equal(pack.routes[0].name, 'Ramp');
});

test('nearby preview distinguishes empty results, unavailable catalogue and invalid input', async () => {
  assert.deepEqual(await discoverNearbyAreas({ center }, () => ({ body: { data: { cragsWithin: [] } } })), []);
  await assert.rejects(discoverNearbyAreas({ center }, () => ({ status: 503 })), /unavailable/);
  const unused = () => assert.fail('Invalid request must not reach the network');
  await assert.rejects(discoverNearbyAreas({ center, radiusM: 100 }, unused), /radius must be/);
  await assert.rejects(discoverNearbyAreas({ center: { lat: 100, lon: 0 } }, unused), /Invalid region center/);
});
