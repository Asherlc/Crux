import test from 'node:test';
import assert from 'node:assert/strict';
import { regionRequest, parseRegionResponse, areaSearchRequest, parseAreaSearchResponse } from '../common/areas.js';

const center = { lat: 38, lon: -120 };
const openBeta = { data: { areas: [{
  area_name: 'Fixture Crag', pathTokens: ['USA', 'Test', 'Fixture Crag'],
  metadata: { lat: 38, lng: -120 },
  climbs: [{ name: 'Fixture Route', type: { trad: true }, grades: { yds: '5.9' }, metadata: { lat: 38, lng: -120 } }]
}] } };

test('regional request is explicitly bounded and response parser validates offline fixtures', () => {
  const request = regionRequest(center, 1000);
  assert.equal(request.url, 'https://api.openbeta.io');
  assert.equal(request.method, 'POST');
  const body = JSON.parse(request.body);
  assert.match(body.query, /cragsWithin/);
  assert.ok(body.variables.bbox.every(Number.isFinite));
  const [pack] = parseRegionResponse(JSON.stringify(openBeta), center, 1000);
  assert.match(pack.name, /Fixture Crag/);
  assert.equal(pack.routes[0].name, 'Fixture Route');
  assert.equal(pack.routes[0].pitches[0].grade, '5.9');
});

test('regional response validation rejects oversized and invalid fixtures before storage', () => {
  assert.throws(() => parseRegionResponse(' '.repeat(1_048_577), center, 1000), /too large/i);
  assert.throws(() => regionRequest({ lat: 91, lon: -120 }, 1000), /Invalid region center/);
  assert.throws(() => regionRequest(center, 2000), /radius must be/);
});

test('name search reuses the area query and parser with an offline OpenBeta fixture', () => {
  const request = areaSearchRequest('Fixture Crag');
  assert.equal(request.url, 'https://api.openbeta.io');
  assert.deepEqual(JSON.parse(request.body).variables, { name: 'Fixture Crag', limit: 6 });
  const [pack] = parseAreaSearchResponse(JSON.stringify(openBeta));
  assert.equal(pack.routes[0].name, 'Fixture Route');
  assert.throws(() => areaSearchRequest('x'), /3–60/);
  assert.throws(() => parseAreaSearchResponse('x'.repeat(1_048_577)), /too large/i);
});
