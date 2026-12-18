import test from 'node:test';
import assert from 'node:assert/strict';
import { nearbyRoutes, rangeTo, routeCatalog, validFix } from '../common/outdoor.js';

test('validFix rejects missing, malformed, out-of-range and null-island fixes', () => {
  for (const point of [null, undefined, {}, { lat: NaN, lon: 1 }, { lat: 91, lon: 1 }, { lat: 1, lon: -181 }, { lat: 0, lon: 0 }]) {
    assert.equal(validFix(point), false);
  }
  assert.equal(validFix({ lat: -90, lon: 180 }), true);
});

test('rangeTo handles invalid fixes, distance and cardinal bearings', () => {
  assert.equal(rangeTo({ lat: 0, lon: 0 }, { lat: 1, lon: 1 }), null);
  const origin = { lat: 0, lon: 10 };
  assert.ok(Math.abs(rangeTo(origin, { lat: 0, lon: 11 }).bearing - 90) < 0.01);
  assert.ok(Math.abs(rangeTo(origin, { lat: 1, lon: 10 }).bearing) < 0.01);
  assert.ok(Math.abs(rangeTo(origin, { lat: 0, lon: 9 }).bearing - 270) < 0.01);
  assert.ok(Math.abs(rangeTo(origin, { lat: -1, lon: 10 }).bearing - 180) < 0.01);
  assert.ok(Math.abs(rangeTo({ lat: 10, lon: 10 }, { lat: 10, lon: 11 }).metres - 109505) < 300);
  assert.ok(Math.abs(rangeTo({ lat: 0, lon: 10 }, { lat: 0, lon: 11 }).metres - 111195) < 10);
});

test('nearbyRoutes filters, ranks, caps results and does not mutate input', () => {
  const routes = [
    { name: 'far', point: { lat: 0, lon: 0.01 } },
    ...[6, 5, 4, 3, 2, 1].map((metres, i) => ({ name: `near${i}`, point: { lat: 37, lon: -122 + metres / 111000 } })),
    { name: 'invalid', point: { lat: 0, lon: 0 } },
    { point: { lat: 37, lon: -122 } },
  ];
  const copy = structuredClone(routes);
  const found = nearbyRoutes(routes, { lat: 37, lon: -122 });
  assert.equal(found.length, 5);
  assert.deepEqual(found.map(route => route.name), ['near5', 'near4', 'near3', 'near2', 'near1']);
  assert.ok(found.every(route => Number.isInteger(route.metres) && route.metres <= 150));
  assert.deepEqual(routes, copy);
});

test('routeCatalog groups pitches, filters sessions and attempts, deduplicates, and caps output', () => {
  const attempts = Array.from({ length: 26 }, (_, i) => ({
    routeIndex: 0, point: { lat: 37, lon: -122 }, discipline: 'sport', system: 'YDS', grade: `${i}`,
  }));
  const history = [
    { session: { mode: 'Indoor', attempts } },
    { session: { mode: 'Outdoor', attempts: [
      ...attempts,
      { routeIndex: 0, discipline: 'sport', system: 'YDS', grade: 'later-no-fix' },
      { routeIndex: 1, point: { lat: 38, lon: -121 }, routeName: 'Fallback', discipline: 'trad', system: 'YDS', grade: '5.8' },
      { routeIndex: 2, point: { lat: 37, lon: -122 }, discipline: 'sport', system: 'YDS', grade: 'missing-name' },
    ] }, routes: [{ name: '  Long route name that should be trimmed past limit  ' }] },
    { session: { mode: 'Outdoor', attempts: [{ routeIndex: 0, point: { lat: 37, lon: -122 }, routeName: 'duplicate' }] }, routes: [{ name: 'Long route name that should be trimmed past limit' }] },
  ];
  const catalog = routeCatalog(history);
  assert.equal(catalog.length, 2);
  assert.equal(catalog[0].name.length, 24);
  assert.equal(catalog[0].pitches.length, 24);
  assert.deepEqual(catalog[0].pitches[0], { discipline: 'sport', system: 'YDS', grade: '0' });
  assert.equal(catalog[1].name, 'Fallback');
  assert.equal(catalog[1].pitches.length, 1);
});

test('routeCatalog returns newest routes first and caps at 30', () => {
  const history = Array.from({ length: 35 }, (_, i) => ({
    session: { mode: 'Outdoor', attempts: [{ routeIndex: 0, point: { lat: 30, lon: -100 + i / 1000 }, routeName: `Route ${i}` }] },
  }));
  const catalog = routeCatalog(history);
  assert.equal(catalog.length, 30);
  assert.equal(catalog[0].name, 'Route 0');
  assert.equal(catalog[29].name, 'Route 29');
});
