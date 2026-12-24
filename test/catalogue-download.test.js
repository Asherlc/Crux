import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogueRequest, cataloguePacks, downloadAreas, nearbyAreaRoutes, adapterTraversalKey } from '../.tools/area-download.js';
import { normalizeCatalogueCredentials } from '../common/catalogue-access.js';

test('Both mode requires a key and isolates API key and website cookie per request', async () => {
  assert.throws(() => normalizeCatalogueCredentials({ theCragMode: 'both' }), /application key/);
  const sent = [];
  const fetchFn = Object.assign(async options => { sent.push(options); return { status: 200, body: {} }; }, {
    catalogueCredentials: { theCragMode: 'both', theCragKey: 'app-key', theCragCookie: 'session=secret' }
  });
  const request = catalogueRequest(fetchFn);
  const url = 'https://www.thecrag.com/api/areas/42';
  await request.forTheCragMode('api')(url, { headers: { Cookie: 'stale', 'X-CData-Key': 'stale' } });
  await request.forTheCragMode('web')(url, { headers: { Cookie: 'stale', 'X-CData-Key': 'stale' } });
  assert.equal(sent[0].headers['X-CData-Key'], 'key=app-key');
  assert.equal(sent[0].headers.Cookie, undefined);
  assert.equal(sent[1].headers.Cookie, 'session=secret');
  assert.equal(sent[1].headers['X-CData-Key'], undefined);
  assert.equal(sent[0].redirect, 'error');
  assert.equal(sent[1].redirect, 'error');
});

test('nearby problem route reads preserve the provider adapter ID', async () => {
  const calls = [];
  const matcher = { getAreaRoutes: async (...args) => { calls.push(args); return args; } };
  const areas = [{ adapterId: 'thecrag-api', source: 'thecrag', area: { externalId: '42' } }];
  assert.deepEqual(await nearbyAreaRoutes(matcher, areas), [['thecrag-api', '42']]);
  assert.deepEqual(calls, [['thecrag-api', '42']]);
  const source = { adapterId: 'thecrag-api', attribution: { providerId: 'thecrag', externalId: '42' } };
  const otherAdapter = { ...source, adapterId: 'thecrag-web' };
  assert.notEqual(adapterTraversalKey(source), adapterTraversalKey(otherAdapter));
});

test('8a.nu sport routes without tags retain French grades in canonical sport areas', () => {
  const packs = cataloguePacks([{
    status: 'ok', providerId: 'eight-a', complete: true,
    searchArea: { name: 'Biographie', externalId: 'crag:3062:0:france:biographie', ancestors: ['France'], coordinates: { latitude: 46, longitude: 6 } },
    candidates: [{ providerId: 'eight-a', url: 'https://www.8a.nu/crags/sportclimbing/france/biographie/sectors/biographie/routes/saint-georges-picos', kind: 'route', name: 'Saint Georges Picos', grade: '7a', pitches: [], tags: [],
      links: [{ providerId: 'eight-a', externalId: '5681', url: 'https://www.8a.nu/crags/sportclimbing/france/biographie/sectors/biographie/routes/saint-georges-picos' }] }]
  }]);
  const area = packs[0];
  assert.deepEqual(area.path, ['France', 'Biographie']);
  assert.equal(area.routes[0].name, 'Saint Georges Picos');
  assert.deepEqual(area.routes[0].pitches[0], { discipline: 'rock', system: 'French', grade: '7a' });
});

test('8a.nu missing-tag exception is limited to exact sportclimbing URLs', () => {
  for (const url of [
    'https://www.8a.nu/crags/bouldering/france/biographie/sectors/biographie/routes/route',
    'https://www.8a.nu.evil.example/crags/sportclimbing/france/biographie/sectors/biographie/routes/route'
  ]) {
    assert.throws(() => cataloguePacks([{
      status: 'ok', providerId: 'eight-a', complete: true,
      searchArea: { name: 'Biographie', externalId: '3062', ancestors: [], coordinates: { latitude: 46, longitude: 6 } },
      candidates: [{ providerId: 'eight-a', url, kind: 'route', name: 'Route', grade: '7a', pitches: [], tags: [],
        links: [{ providerId: 'eight-a', externalId: '1', url }] }]
    }]), /No supported areas/);
  }
  assert.throws(() => cataloguePacks([{
    status: 'ok', providerId: 'eight-a', complete: true,
    searchArea: { name: 'Biographie', externalId: '3062', ancestors: [], coordinates: { latitude: 46, longitude: 6 } },
    candidates: [{ providerId: 'eight-a', url: 'https://www.8a.nu/crags/sportclimbing/france/biographie/sectors/biographie/routes/route', kind: 'route', name: 'Route', grade: '7a', pitches: [], tags: [{ kind: 'other', label: 'Featured' }],
      links: [{ providerId: 'eight-a', externalId: '1', url: 'https://www.8a.nu/crags/sportclimbing/france/biographie/sectors/biographie/routes/route' }] }]
  }]), /No supported areas/);
});

test('downloadAreas projects matching 8a.nu area context into phone metadata only', async () => {
  const calls = [];
  const fetchFn = async ({ url }) => {
    calls.push(url);
    if (!url.startsWith('https://vlcapi.vertical-life.info/')) return { status: 503, body: {} };
    if (url.includes('/collection/v1/web/search?query=Biographie') && !url.includes('entityTypes%5B%5D=3')) return { status: 200, body: {
      items: [{ type: 1, cragId: 3062, cragName: 'Biographie', cragSlug: 'biographie', countrySlug: 'france', countryName: 'France', category: 0, areaName: 'Biographie', areaSlug: 'biographie', coordinates: { latitude: 46, longitude: 6 } }],
      totalAreas: 0, totalCrags: 1
    } };
    if (url.includes('/outdoor/v1/web/crags/sportclimbing/france/biographie')) return { status: 200, body: { crag: {
      unifiedId: 3062, cragSlug: 'biographie', cragName: 'Biographie', countrySlug: 'france', areaSlug: 'biographie', areaName: 'Biographie',
      category: 0, location: { latitude: 46, longitude: 6 }, description: 'Sunny south face', access: 'Use the lower car park',
      averageRating: 4, totalZlaggables: 1, totalAscents: 11, totalSectors: 1, topFlags: []
    } } };
    if (url.includes('/collection/v1/web/search?query=Biographie') && url.includes('entityTypes%5B%5D=3')) return { status: 200, body: { items: [{
      zlaggableId: 9901, type: 3, zlaggableName: 'Saint Georges Picos', zlaggableSlug: 'saint-georges-picos', countrySlug: 'france', countryName: 'France',
      areaName: 'Biographie', areaSlug: 'biographie', cragName: 'Biographie', cragSlug: 'biographie', cragId: 3062,
      sectorName: 'Biographie', sectorSlug: 'biographie-sector', sectorId: 5681, category: 0, difficulty: '7a'
    }] } };
    return { status: 503, body: {} };
  };
  fetchFn.catalogueCredentials = { theCragMode: 'web' };
  let packs;
  packs = await downloadAreas('Biographie', fetchFn, undefined, 250, true);
  assert.deepEqual(packs[0].areaDetails, [
    '8a.nu · Biographie · Description: Sunny south face',
    '8a.nu · Biographie · Access: Use the lower car park',
    '8a.nu · Biographie · Climbs: 1',
    '8a.nu · Biographie · Ascents: 11',
    '8a.nu · Biographie · Average rating: 4',
    '8a.nu · Biographie · Sectors: 1'
  ]);
  assert.equal(JSON.parse(packs[0].raw).areaDetails, undefined);
  assert.equal(calls.some(url => url.includes('/outdoor/v1/web/crags/sportclimbing/france/biographie')), true);
});
