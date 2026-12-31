import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { downloadAreas, findProblems, findRoutes, discoverNearbyAreas, downloadSelectedArea } from '../.tools/area-download.js';
import { routeLinks } from '../.tools/apple-catalogue.js';

const center = { lat: 38, lon: -120 };
const countryId = '36a4e59a-2992-45a8-9eab-2edaf723ca47';
const valleyId = '46a4e59a-2992-45a8-9eab-2edaf723ca47';
const area = { uuid: '06a4e59a-2992-45a8-9eab-2edaf723ca47', area_name: 'Garden', pathTokens: ['Country', 'Valley', 'Garden'],
  ancestors: [countryId, valleyId, '06a4e59a-2992-45a8-9eab-2edaf723ca47'], metadata: { leaf: true, lat: 38, lng: -120, mp_id: '42' }, totalClimbs: 1 };
const climb = { uuid: '16a4e59a-2992-45a8-9eab-2edaf723ca47', name: 'Ramp',
  type: { trad: true }, grades: { yds: '5.9' }, metadata: area.metadata,
  parent: { uuid: area.uuid, area_name: area.area_name, metadata: area.metadata } };

function extraCatalogue(url) {
  return /kayaclimb\.com|thecrag\.com|vertical-life\.info|8a\.nu/.test(url);
}

function fixture({ url, body }) {
  if (extraCatalogue(url)) return { status: 503 };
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

test('the phone catalogue loads without Node or browser globals', async () => {
  const bundle = await build({ entryPoints: ['.tools/apple-catalogue.js'], bundle: true, write: false,
    platform: 'browser', target: 'es2020', format: 'iife', globalName: 'Catalogue' });
  const catalogue = runInNewContext(bundle.outputFiles[0].text + '\nCatalogue');
  assert.equal(typeof catalogue.downloadAreas, 'function');
  assert.equal(typeof catalogue.routeLinks, 'function');
});

test('iOS route links follow route order without changing saved or transferred bytes', async () => {
  const original = await downloadAreas('Garden', fixture);
  const phone = await downloadAreas('Garden', fixture, undefined, 250, true);
  assert.deepEqual(phone.map(pack => pack.raw), original.map(pack => JSON.stringify(pack)));
  const [pack] = phone;
  assert.deepEqual(original[0].routes.map(({ name }, index) => [name, pack.links[index][0].url]).sort(), [
    ['Pebble', 'https://www.mountainproject.com/route/2'],
    ['Ramp', 'https://openbeta.io/climb/' + climb.uuid]
  ]);
});

test('route lookup anchors by provider and native ID even when other providers fail', async () => {
  const request = req => req.url.includes('mountainproject.com') ? problemFixture(req) : { status: 503 };
  const lookup = (providerId, externalId) => routeLinks({ name: 'Pebble', sources: [{ providerId, externalId }] }, request);
  assert.deepEqual((await lookup('mountain-project', '42')).map(source => source.url),
    ['https://www.mountainproject.com/route/42/pebble']);
  assert.deepEqual(await lookup('mountain-project', '99'), []);
  assert.deepEqual(await lookup('openbeta', '42'), []);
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
    if (req.url.includes('mountainproject') || extraCatalogue(req.url)) return { status: 503 };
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

test('overlapping queued native sources merge without dropping the unseen provider', async () => {
  const stateId = '76a4e59a-2992-45a8-9eab-2edaf723ca47';
  const rootId = '86a4e59a-2992-45a8-9eab-2edaf723ca47';
  const childId = '96a4e59a-2992-45a8-9eab-2edaf723ca47';
  const requests = [];
  const leaf = { uuid: childId, area_name: 'Shared', pathTokens: ['State', 'Garden West', 'Shared'],
    ancestors: [stateId, rootId, childId], totalClimbs: 1, metadata: { lat: 38, lng: -121, leaf: true } };
  const leafClimb = { uuid: 'a6a4e59a-2992-45a8-9eab-2edaf723ca47', name: 'Face OpenBeta', type: { sport: true },
    grades: { yds: '5.9' }, metadata: leaf.metadata, parent: { uuid: childId, area_name: 'Shared', metadata: leaf.metadata } };
  const packs = await downloadAreas('Garden', async req => {
    requests.push(req);
    if (extraCatalogue(req.url)) return { status: 503 };
    if (req.url.includes('mountainproject.com/api/v2/search')) return { body: { total: { value: 2, relation: 'eq' }, hits: [
      { _source: { id: 'areas.42', title: 'Garden East', type: 'Area', location: [-120, 38], breadcrumbs: 'State', url: 'https://www.mountainproject.com/area/42/garden-east' } },
      { _source: { id: 'areas.45', title: 'Garden West', type: 'Area', location: [-121, 38], breadcrumbs: 'State', url: 'https://www.mountainproject.com/area/45/garden-west' } }
    ] } };
    if (req.url.includes('mountainproject.com/api/v2/areas/')) {
      const id = Number(req.url.split('/').pop());
      const title = id === 42 ? 'Garden East' : id === 45 ? 'Garden West' : 'Shared';
      const coords = id === 42 ? [-120, 38] : [-121, 38];
      const children = id === 50 ? [{ type: 'Route', id: 500, title: 'Face Mountain Project', difficulty: '5.9', route_types: ['Sport'] }]
        : [{ type: 'Area', id: 50, title: 'Shared', coordinates: [-121, 38], breadcrumbs: 'State > Garden West' }];
      return { body: { id, title, breadcrumbs: id === 50 ? 'State > Garden West' : 'State', coordinates: coords,
        sections: [], access_notes: [], route_type_counts: { total: id === 50 ? 1 : 0 }, child_areas_count: id === 50 ? 0 : 1,
        is_leaf: id === 50, children } };
    }
    const { query, variables } = JSON.parse(req.body);
    if (query.includes('areas(')) return { body: { data: { areas: [{ uuid: rootId, area_name: 'Garden West',
      pathTokens: ['State', 'Garden West'], ancestors: [stateId, rootId], metadata: { lat: 38, lng: -121, mp_id: '45', leaf: false }, totalClimbs: 0 }] } } };
    const openRoot = { uuid: rootId, area_name: 'Garden West', pathTokens: ['State', 'Garden West'], ancestors: [stateId, rootId],
      metadata: { lat: 38, lng: -121, mp_id: '45', leaf: false }, totalClimbs: 0 };
    const current = variables.uuid === rootId ? { ...openRoot, children: [leaf], climbs: [] }
      : { ...leaf, children: [], climbs: [leafClimb] };
    return { body: { data: { area: current } } };
  });
  const routeNames = packs.flatMap(pack => pack.routes.map(route => route.name));
  assert.ok(routeNames.includes('Face Mountain Project'));
  assert.ok(routeNames.includes('Face OpenBeta'));
  assert.equal(requests.filter(req => req.url.endsWith('/areas/50')).length, 1);
  assert.equal(requests.filter(req => req.url === 'https://api.openbeta.io' && JSON.parse(req.body).variables.uuid === childId && JSON.parse(req.body).query.includes('CatalogueParentContext')).length, 1);
});

test('named downloads keep exact and partial name matches without promoting unrelated descendants', async () => {
  const exactId = '06a4e59a-2992-45a8-9eab-2edaf723ca47';
  const parkId = '16a4e59a-2992-45a8-9eab-2edaf723ca47';
  const wallId = '26a4e59a-2992-45a8-9eab-2edaf723ca47';
  const usaId = '76a4e59a-2992-45a8-9eab-2edaf723ca47';
  const utahId = '86a4e59a-2992-45a8-9eab-2edaf723ca47';
  const californiaId = '96a4e59a-2992-45a8-9eab-2edaf723ca47';
  const node = (uuid, name, pathTokens, ancestors, climbs = []) => ({
    uuid, area_name: name, pathTokens, ancestors, totalClimbs: climbs.length,
    metadata: { lat: 38, lng: -120, leaf: true }, climbs, children: []
  });
  const route = (uuid, name, parentId, parentName) => ({
    ...climb, uuid, name, parent: { uuid: parentId, area_name: parentName, metadata: area.metadata }
  });
  const exact = node(exactId, 'Cragmont', ['USA', 'Utah', 'Cragmont'], [usaId, utahId, exactId],
    [route('36a4e59a-2992-45a8-9eab-2edaf723ca47', 'Utah Route', exactId, 'Cragmont')]);
  const park = node(parkId, 'Berkeley Cragmont Park', ['USA', 'California', 'Berkeley Cragmont Park'],
    [usaId, californiaId, parkId],
    [route('46a4e59a-2992-45a8-9eab-2edaf723ca47', 'Park Route', parkId, 'Berkeley Cragmont Park')]);
  const hidden = node(wallId, 'Hidden Wall', ['USA', 'California', 'Berkeley Cragmont Park', 'Hidden Wall'],
    [usaId, californiaId, parkId, wallId],
    [route('56a4e59a-2992-45a8-9eab-2edaf723ca47', 'Hidden Route', wallId, 'Hidden Wall')]);
  const request = areas => req => {
    if (req.url.includes('mountainproject') || extraCatalogue(req.url)) return { status: 503 };
    const { query, variables } = JSON.parse(req.body);
    if (query.includes('areas(')) return { body: { data: { areas } } };
    const current = areas.find(item => item.uuid === variables.uuid);
    assert.ok(current, `Unexpected area visit: ${variables.uuid}`);
    return { body: { data: { area: current } } };
  };
  const visits = [];
  const packs = await downloadAreas('cragmont', req => {
    if (!req.url.includes('mountainproject') && !extraCatalogue(req.url) && !JSON.parse(req.body).query.includes('areas(')) {
      visits.push(JSON.parse(req.body).variables.uuid);
    }
    return request([park, hidden, exact])(req);
  });
  assert.deepEqual([...new Set(visits)], [exactId, parkId]);
  assert.deepEqual(packs.flatMap(pack => pack.routes.map(r => r.name)).sort(), ['Park Route', 'Utah Route']);

  const exactMatches = Array.from({ length: 6 }, (_, i) => {
    const id = (10 + i) + 'a4e59a-2992-45a8-9eab-2edaf723ca47';
    return node(id, 'Cragmont', ['USA', 'State ' + i, 'Cragmont'], [usaId, utahId, id],
      [route((20 + i) + 'a4e59a-2992-45a8-9eab-2edaf723ca47', 'Route ' + i, id, 'Cragmont')]);
  });
  const capped = await downloadAreas('cragmont', request([...exactMatches, park]));
  assert.deepEqual(capped.flatMap(pack => pack.routes.map(r => r.name)).sort(),
    ['Park Route', 'Route 0', 'Route 1', 'Route 2', 'Route 3', 'Route 4']);
});

test('named downloads fall back to broad discovery when no area name contains the query', async () => {
  const firstId = '56a4e59a-2992-45a8-9eab-2edaf723ca47';
  const secondId = '66a4e59a-2992-45a8-9eab-2edaf723ca47';
  const node = (uuid, name, climbName) => ({ ...area, uuid, area_name: name,
    pathTokens: ['Country', 'Valley', name], ancestors: [countryId, valleyId, uuid],
    metadata: { ...area.metadata, leaf: true },
    climbs: [{ ...climb, uuid, name: climbName,
      parent: { uuid, area_name: name, metadata: area.metadata } }] });
  const first = node(firstId, 'Alpha', 'Alpha Route');
  const second = node(secondId, 'Beta', 'Beta Route');
  const packs = await downloadAreas('Gamma', req => {
    if (req.url.includes('mountainproject') || extraCatalogue(req.url)) return { status: 503 };
    const { query, variables } = JSON.parse(req.body);
    if (query.includes('areas(')) return { body: { data: { areas: [first, second] } } };
    return { body: { data: { area: variables.uuid === firstId ? first : second } } };
  });
  assert.deepEqual(packs.flatMap(pack => pack.routes.map(route => route.name)).sort(), ['Alpha Route', 'Beta Route']);
});

test('malformed child lists leave the other catalogue available', async () => {
  for (const children of [null, {}, [null]]) {
    const packs = await downloadAreas('Garden', req => {
      if (extraCatalogue(req.url)) return { status: 503 };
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
    if (req.url.includes('mountainproject') || extraCatalogue(req.url)) return { status: 503 };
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
    if (req.url.includes('mountainproject') || extraCatalogue(req.url)) return { status: 503 };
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
  if (extraCatalogue(url)) return { status: 503 };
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

test('nearby route lookup filters out boulders and rejects ambiguous searches before discovery', async () => {
  const rows = await findRoutes({ center }, problemFixture);
  assert.deepEqual(rows.map(row => [row.name, row.pitches[0].grade]), [['Roped', '5.9']]);
  await assert.rejects(findRoutes({ center, name: 'Roped' }, () => assert.fail('Unexpected lookup')), /only a valid center/);
});

test('nearby route lookup rejects when discovered area reads all fail, not on valid empty reads', async () => {
  const discoveryOnly = req => req.url === 'https://api.openbeta.io' &&
    JSON.parse(req.body).query.includes('cragsWithin') ? problemFixture(req) : { status: 503 };
  await assert.rejects(findRoutes({ center }, discoveryOnly), /Catalogue unavailable/);
  const emptyRead = req => {
    if (req.url !== 'https://api.openbeta.io') return { status: 503 };
    const { query } = JSON.parse(req.body);
    if (query.includes('cragsWithin')) return problemFixture(req);
    return { body: JSON.stringify({ data: { area: { ...area, area_name: 'Near Crag',
      metadata: { leaf: true, lat: 38.00004, lng: -120.00004 }, climbs: [] } } }) };
  };
  assert.deepEqual(await findRoutes({ center }, emptyRead), []);
});

test('route name search keeps outdoor roped climbs when other providers fail', async () => {
  const route = { ...kayaClimb, id: '9002', slug: 'Pebble-59', climb_type: { name: 'Routes' }, grade: { name: '5.9' } };
  const french = { ...route, id: '9005', slug: 'Pebble-6a', grade: { name: '6a' },
    subarea: { ...kayaClimb.subarea, latitude: 38.001, longitude: -120 } };
  const invalid = { ...route, id: '9003', grade: { name: 'V5' },
    subarea: { ...kayaClimb.subarea, latitude: 38.002, longitude: -120 } };
  const routes = await findRoutes({ name: ' Pebble ' }, req => {
    if (!req.url.includes('kayaclimb.com')) return { status: 503 };
    return { body: { data: { webSearchForClimb: [kayaClimb, route, french, invalid,
      { ...route, id: '9004', name: 'Pebble gym', gym: { id: '1', name: 'Gym' } }] } } };
  });
  assert.deepEqual(routes.map(r => [r.name, r.source, r.pitches]), [
    ['Pebble', 'kaya', [{ discipline: 'rock', system: 'YDS', grade: '5.9' }]],
    ['Pebble', 'kaya', [{ discipline: 'rock', system: 'French', grade: '6a' }]]
  ]);
  assert.deepEqual(routes[0].point, { lat: 38, lon: -120 });
  await assert.rejects(findRoutes({ name: 'ab' }, () => assert.fail('Unexpected network request')), /3–60/);
});

test('published pitches win over inferred fallback for the same name and point', async () => {
  const routes = await findRoutes({ name: 'Pebble' }, req => {
    if (req.url.includes('mountainproject.com/api/v2/search')) {
      return { body: { total: { value: 1, relation: 'eq' }, hits: [{ _source: {
        id: 'routes.42', type: 'Route', title: 'Pebble', url: 'https://www.mountainproject.com/route/42/pebble',
        breadcrumbs: 'Garden', difficulty: { string: '5.10a' }, location: [-120, 38], tags: ['Sport']
      } }] } };
    }
    if (req.url.includes('typesense-01.openbeta.io')) {
      return { body: { found: 1, page: 1, search_cutoff: false,
        hits: [{ document: { climbUUID: climb.uuid, climbName: 'Pebble' } }] } };
    }
    if (req.url === 'https://api.openbeta.io') {
      const { query } = JSON.parse(req.body);
      if (query.includes('CatalogueClimb')) return { body: { data: { climb: {
        uuid: climb.uuid, name: 'Pebble', type: { sport: true }, grades: { yds: '5.10c' },
        pitches: [{ pitchNumber: 1, grades: { yds: '5.10c' } }], metadata: { lat: 38, lng: -120 },
        parent: { uuid: area.uuid, area_name: 'Garden', metadata: area.metadata },
        pathTokens: area.pathTokens, ancestors: area.ancestors
      } } } };
      if (query.includes('CatalogueParentContext')) {
        const { uuid: id } = JSON.parse(req.body).variables;
        return { body: { data: { area: { ...area, uuid: id, ancestors: [], pathTokens: ['Garden'], children: [] } } } };
      }
    }
    return { status: 503 };
  });
  assert.deepEqual(routes.map(r => [r.name, r.source, r.pitches]), [
    ['Pebble', 'openbeta', [{ discipline: 'rock', system: 'YDS', grade: '5.10c' }]]
  ]);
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
    if (extraCatalogue(req.url)) return { status: 503 };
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
    if (req.url === 'https://api.openbeta.io') requests.push(JSON.parse(req.body).variables.uuid);
    return fixture(req);
  });
  assert.deepEqual([...new Set(requests)], [area.uuid]);
  assert.deepEqual(pack.path, ['Valley', 'Garden']);
  assert.equal(pack.routes[0].name, 'Ramp');
  const [linked] = await downloadSelectedArea(matches[0], fixture, true);
  assert.deepEqual(JSON.parse(linked.raw), pack);
  assert.equal(linked.links[0][0].providerId, 'openbeta');
});

test('nearby preview distinguishes empty results, unavailable catalogue and invalid input', async () => {
  assert.deepEqual(await discoverNearbyAreas({ center }, () => ({ body: { data: { cragsWithin: [] } } })), []);
  await assert.rejects(discoverNearbyAreas({ center }, () => ({ status: 503 })), /unavailable/);
  const unused = () => assert.fail('Invalid request must not reach the network');
  await assert.rejects(discoverNearbyAreas({ center, radiusM: 100 }, unused), /radius must be/);
  await assert.rejects(discoverNearbyAreas({ center: { lat: 100, lon: 0 } }, unused), /Invalid region center/);
});

test('selected and regional downloads report provider failure without rejecting valid empty or partial searches', async () => {
  const failedRouteRead = req => {
    if (req.url.includes('mountainproject') || extraCatalogue(req.url)) return { status: 503 };
    const { query } = JSON.parse(req.body);
    if (query.includes('cragsWithin') || query.includes('areas(')) return fixture(req);
    return { status: 503 };
  };
  const [selected] = await discoverNearbyAreas({ center, radiusM: 1000 }, failedRouteRead);
  await assert.rejects(downloadSelectedArea(selected, failedRouteRead), /Catalogue unavailable\. Try again later\./);
  await assert.rejects(downloadAreas('', failedRouteRead, center, 1000), /Catalogue unavailable\. Try again later\./);
  assert.deepEqual(await discoverNearbyAreas({ center }, () => ({ body: { data: { cragsWithin: [] } } })), []);
  const [partial] = await downloadAreas('Garden', req => req.url.includes('mountainproject') ? fixture(req) : { status: 503 });
  assert.equal(partial.routes[0].name, 'Pebble');
});

test('regional downloads keep successful areas when another area route read fails', async () => {
  const otherId = 'b6a4e59a-2992-45a8-9eab-2edaf723ca47';
  const otherClimb = { ...climb, uuid: 'c6a4e59a-2992-45a8-9eab-2edaf723ca47',
    parent: { uuid: otherId, area_name: 'Wall', metadata: { lat: 38, lng: -120 } } };
  const other = { ...area, uuid: otherId, area_name: 'Wall', pathTokens: ['Country', 'Valley', 'Wall'],
    ancestors: [countryId, valleyId, otherId], metadata: { leaf: true, lat: 38, lng: -120 }, totalClimbs: 1 };
  const packs = await downloadAreas('', req => {
    if (req.url.includes('mountainproject') || extraCatalogue(req.url)) return { status: 503 };
    const { query, variables } = JSON.parse(req.body);
    if (query.includes('cragsWithin')) return { body: JSON.stringify({ data: { cragsWithin: [area, other] } }) };
    if (variables.uuid === area.uuid) return { status: 503 };
    return { body: JSON.stringify({ data: { area: { ...other, children: [], climbs: [otherClimb] } } }) };
  }, center, 1000);
  assert.equal(packs.length, 1);
  assert.equal(packs[0].path.at(-1), 'Wall');
  assert.equal(packs[0].routes[0].name, 'Ramp');
});

const kayaClimb = {
  id: '9001', slug: 'Pebble-V4', name: 'Pebble', climb_type: { name: 'Bouldering' }, grade: { name: 'v4' },
  gym: null, board: null, angle: null,
  destination: { id: '10', name: 'Valley', latitude: 38, longitude: -120 },
  area: { id: '11', name: 'Garden', latitude: 38, longitude: -120 },
  subarea: { id: '12', name: 'Pebble Wall', latitude: 38, longitude: -120 }
};
function kayaOnly(req) {
  if (!req.url.includes('kayaclimb.com')) return { status: 503 };
  assert.equal(req.method, 'POST');
  assert.equal(new Headers(req.headers).has('authorization'), false);
  const { query } = JSON.parse(req.body);
  if (query.includes('webSearchForLocation')) {
    return { body: { data: { webSearchForLocation: [{
      id: '12', name: 'Pebble Wall', slug: 'Pebble-Wall', latitude: 38, longitude: -120,
      location_type: { id: '4', name: 'Subarea' },
      parent_location: { id: '11', name: 'Garden', slug: 'Garden',
        parent_location: { id: '10', name: 'Valley', slug: 'Valley' } }
    }], webSearchForGym: [] } } };
  }
  if (query.includes('webSearchForClimb')) return { body: { data: { webSearchForClimb: [kayaClimb] } } };
  if (query.includes('webClimbsForLocation')) {
    return { body: { data: { webClimbsForLocation: [kayaClimb], webLocationsForLocation: [] } } };
  }
  return { status: 503 };
}

const gym = {
  id: '413', name: 'Touchstone Pacific Pipe', slug: 'touchstonepacificpipe',
  city: 'Oakland', region: 'California', country: 'United States',
  latitude: '37.815355', longitude: '-122.2892576'
};
const gymClimb = {
  ...kayaClimb, gym, name: null, destination: null, area: null, subarea: null,
  color: { name: 'Black' }, lead: false
};
function gymOnly(req) {
  if (!req.url.includes('kayaclimb.com')) return { status: 503 };
  const { query } = JSON.parse(req.body);
  if (query.includes('webSearchForGym') || query.includes('webSearchForLocation')) {
    return { body: { data: { webSearchForLocation: [], webSearchForGym: [gym] } } };
  }
  if (query.includes('webClimbsForGym')) return { body: { data: { webClimbsForGym: [gymClimb] } } };
  return { status: 503 };
}

test('phone name search registers anonymous KAYA for areas and boulder problems', async () => {
  const packs = await downloadAreas('Pebble Wall', kayaOnly);
  assert.equal(packs.length, 1);
  assert.match(packs[0].name, /\[kaya\]/);
  assert.equal(packs[0].routes[0].name, 'Pebble');
  assert.deepEqual(packs[0].routes[0].pitches, [{ discipline: 'boulder', system: 'V', grade: 'V4' }]);
  const problems = await findProblems({ name: 'Pebble' }, kayaOnly);
  assert.equal(problems[0].name, 'Pebble');
  assert.equal(problems[0].source, 'kaya');
  assert.deepEqual(problems[0].pitches, [{ discipline: 'boulder', system: 'V', grade: 'V4' }]);
});

test('KAYA gym name search downloads unnamed color-graded problems', async () => {
  const [linked] = await downloadAreas('Pacific Pipe', gymOnly, undefined, 250, true);
  const pack = JSON.parse(linked.raw);
  assert.deepEqual(pack.path.slice(-2), ['Oakland', 'Touchstone Pacific Pipe']);
  assert.match(pack.name, /\[kaya\]/);
  assert.equal(pack.routes[0].name, 'Black v4 #9001');
  assert.deepEqual(pack.routes[0].pitches, [{ discipline: 'boulder', system: 'V', grade: 'V4' }]);
  assert.equal(linked.links[0][0].providerId, 'kaya');
  assert.equal(linked.links[0][0].externalId, '9001');
});

test('KAYA gym with no climbs reports no supported areas', async () => {
  const requests = [];
  const emptyGymOnly = req => {
    requests.push(req);
    if (!req.url.includes('kayaclimb.com')) return gymOnly(req);
    const { query } = JSON.parse(req.body);
    if (query.includes('webClimbsForGym')) return { body: { data: { webClimbsForGym: [] } } };
    return gymOnly(req);
  };
  await assert.rejects(downloadAreas('Pacific Pipe', emptyGymOnly, undefined, 250, true), /No supported areas found/);
  assert.ok(requests.some(req => req.url.includes('kayaclimb.com') && JSON.parse(req.body).query.includes('webClimbsForGym')));
});

test('nearby phone discovery keeps OpenBeta rounding when KAYA has no nearby adapter', async () => {
  const calls = [];
  const matches = await discoverNearbyAreas({ center, radiusM: 250 }, req => {
    calls.push(req.url);
    return fixture(req);
  });
  assert.ok(calls.includes('https://api.openbeta.io'));
  assert.equal(calls.some(url => url.includes('kayaclimb.com')), false);
  assert.equal(matches[0].name, 'Garden');
});

test('iPhone route links keep a single KAYA registration beside theCrag', async () => {
  const urls = [];
  const links = await routeLinks({ name: 'Pebble', sources: [{ providerId: 'kaya', externalId: '9001' }] }, req => {
    urls.push(req.url);
    return kayaOnly(req);
  });
  assert.equal(urls.filter(url => url.includes('kayaclimb.com')).length, 1);
  assert.deepEqual(links.map(source => source.url),
    ['https://kaya-app.kayaclimb.com/climb/Pebble-V4']);
});

test('KAYA area reads paginate CatalogueLocationClimbs within provider limits', async () => {
  const pages = [];
  const climbs = Array.from({ length: 26 }, (_, index) => ({
    ...kayaClimb,
    id: String(index + 1),
    name: `Pebble ${index + 1}`
  }));
  const packs = await downloadAreas('Pebble Wall', req => {
    if (req.url.includes('kayaclimb.com')) {
      const payload = JSON.parse(req.body);
      if (payload.query.includes('CatalogueLocationClimbs')) {
        pages.push(payload.variables);
        const { offset, count } = payload.variables;
        return { body: { data: {
          webClimbsForLocation: climbs.slice(offset, offset + count),
          webLocationsForLocation: []
        } } };
      }
    }
    return kayaOnly(req);
  });
  assert.deepEqual(pages.map(({ offset, count }) => [offset, count]), [[0, 25], [25, 25]]);
  assert.equal(packs[0].routes.length, 26);
  assert.ok(packs[0].routes.some(route => route.name === 'Pebble 26'));
});

function withCredentials(handler, credentials) {
  const send = req => handler(req);
  send.catalogueCredentials = credentials;
  return send;
}

test('catalogue credentials stay on the matching provider and reject invalid secrets', async () => {
  const seen = [];
  const credentials = {
    kayaToken: 'kaya.token_1',
    theCragMode: 'web',
    theCragCookie: 'session=abc',
    theCragKey: 'app-key-1'
  };
  await downloadAreas('Pebble Wall', withCredentials(req => {
    seen.push(req);
    if (!req.url.includes('kayaclimb.com')) return { status: 503 };
    return kayaOnly({ ...req, headers: { 'content-type': 'application/json' } });
  }, credentials));
  const kaya = seen.find(req => req.url.includes('kayaclimb.com'));
  assert.equal(new Headers(kaya.headers).get('authorization'), 'Bearer kaya.token_1');
  assert.equal(seen.filter(req => !req.url.includes('kayaclimb.com') && !req.url.includes('thecrag.com')).every(req =>
    !new Headers(req.headers || {}).has('authorization') &&
    !new Headers(req.headers || {}).has('cookie') &&
    !new Headers(req.headers || {}).has('x-cdata-key')), true);
  assert.equal(seen.filter(req => req.url.includes('thecrag.com')).every(req =>
    new Headers(req.headers).get('cookie') === 'session=abc' &&
    !new Headers(req.headers).has('authorization') &&
    !new Headers(req.headers).has('x-cdata-key')), true);

  const web = [];
  await downloadAreas('Garden', withCredentials(req => {
    web.push(req);
    if (req.url.includes('thecrag.com')) return { body: { data: [] } };
    return { status: 503 };
  }, credentials)).catch(() => {});
  const thecrag = web.filter(req => req.url.includes('thecrag.com'));
  assert.ok(thecrag.length);
  assert.equal(thecrag.every(req => new Headers(req.headers).get('cookie') === 'session=abc'), true);
  assert.equal(thecrag.every(req => !new Headers(req.headers).has('x-cdata-key')), true);

  const apiCalls = [];
  await downloadAreas('Garden', withCredentials(req => {
    apiCalls.push(req);
    if (req.url.includes('/api/facet/')) return { body: { data: [] } };
    if (req.url.includes('thecrag.com')) return { body: { data: [] } };
    return { status: 503 };
  }, { theCragMode: 'api', theCragKey: 'app-key-1', theCragCookie: 'session=abc' })).catch(() => {});
  const api = apiCalls.filter(req => req.url.includes('thecrag.com'));
  assert.ok(api.some(req => req.url.includes('/api/facet/')));
  assert.equal(api.every(req => new Headers(req.headers).get('x-cdata-key') === 'key=app-key-1'), true);
  assert.equal(api.every(req => !new Headers(req.headers).has('cookie')), true);

  const omitted = [];
  await downloadAreas('Garden', withCredentials(req => {
    omitted.push(req.url);
    return fixture(req);
  }, { theCragMode: 'api' }));
  assert.equal(omitted.some(url => url.includes('thecrag.com')), false);

  await assert.rejects(downloadAreas('Garden', withCredentials(fixture, { kayaToken: 'bad token' })), /KAYA token|credentials/);
});

test('eight-a named boulder search uses the nearest area coordinates and keeps the last area label', async () => {
  const problems = await findProblems({ name: 'Pebble' }, req => {
    if (!req.url.includes('vertical-life.info')) return { status: 503 };
    if (req.url.includes('/search?')) {
      return { body: { items: [{
        zlaggableName: 'Pebble', zlaggableSlug: 'pebble', countrySlug: 'usa', countryName: 'USA',
        areaName: 'Valley', areaSlug: 'valley', cragName: 'Garden', cragSlug: 'garden', cragId: 11,
        sectorName: 'Pebble Wall', sectorSlug: 'pebble-wall', sectorId: 12, category: 1, difficulty: 'V4',
        zlaggableId: 21, type: 3
      }] } };
    }
    if (req.url.includes('/crags/bouldering/usa/garden')) {
      return { body: { crag: { unifiedId: 11, cragSlug: 'garden', cragName: 'Garden', countrySlug: 'usa',
        areaSlug: 'valley', areaName: 'Valley', category: 1, location: { latitude: 38, longitude: -120 }, topFlags: [] } } };
    }
    if (req.url.includes('/areas/usa/valley')) {
      return { body: { area: { unifiedId: 10, areaSlug: 'valley', areaName: 'Valley', countrySlug: 'usa' } } };
    }
    return { status: 503 };
  });
  assert.equal(problems[0].name, 'Pebble');
  assert.equal(problems[0].source, 'eight-a');
  assert.equal(problems[0].area, 'Pebble Wall');
  assert.deepEqual(problems[0].point, { lat: 38, lon: -120 });
});
