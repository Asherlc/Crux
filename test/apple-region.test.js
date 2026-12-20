import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadAreas } from '../.tools/area-download.js';

const center = { lat: 38, lon: -120 };
const area = { uuid: '06a4e59a-2992-45a8-9eab-2edaf723ca47', area_name: 'Garden', pathTokens: ['Garden'],
  ancestors: ['06a4e59a-2992-45a8-9eab-2edaf723ca47'], metadata: { leaf: true, lat: 38, lng: -120 }, totalClimbs: 1 };
const climb = { uuid: '16a4e59a-2992-45a8-9eab-2edaf723ca47', name: 'Ramp',
  type: { trad: true }, grades: { yds: '5.9' }, metadata: area.metadata };

function fixture({ url, body }) {
  if (url.includes('mountainproject.com/api/v2/search')) {
    return { body: { total: { value: 1, relation: 'eq' }, hits: [{ _source: {
      id: 'areas.42', title: 'Garden', type: 'Area', location: [-120, 38], url: 'https://www.mountainproject.com/area/42/garden'
    } }] } };
  }
  if (url.endsWith('/areas/42')) return { body: { id: 42, title: 'Garden', coordinates: [-120, 38], sections: [], access_notes: [],
    route_type_counts: { total: 1 }, is_leaf: true, children: [{ type: 'Route', id: 2, title: 'Pebble', difficulty: 'V4', route_types: ['Boulder'] }] } };
  const { query } = JSON.parse(body);
  const data = query.includes('cragsWithin') ? { cragsWithin: [area] } : query.includes('areas(') ? { areas: [area] } : { area: { ...area, climbs: [climb] } };
  return { body: JSON.stringify({ data }) };
}

test('phone download uses both catalogue adapters and retains distinct attributed packs', async () => {
  const packs = await downloadAreas('Garden', fixture);
  assert.equal(packs.length, 2);
  assert.deepEqual(packs.find(p => p.name.includes('[mountain-project]')).routes[0].pitches,
    [{ discipline: 'boulder', system: 'V', grade: 'V4' }]);
  assert.deepEqual(packs.find(p => p.name.includes('[openbeta]')).routes[0].pitches,
    [{ discipline: 'rock', system: 'YDS', grade: '5.9' }]);
  const [partial] = await downloadAreas('Garden', req => req.url.includes('mountainproject') ? fixture(req) : { status: 503 });
  assert.equal(partial.routes[0].name, 'Pebble');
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
