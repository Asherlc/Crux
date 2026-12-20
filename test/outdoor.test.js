import test from 'node:test';
import assert from 'node:assert/strict';
import { nearbyRoutes, rangeTo, routeCatalog, validFix, maxRoutePitches, outdoorDisciplines, validOutdoorPitch } from '../common/outdoor.js';
import { usableRoute } from '../common/watch-gps.js';
import { modes, createSession } from '../common/session.js';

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

const pitch = (grade = '5.9') => ({ discipline: 'rock', system: 'YDS', grade });
const attempt = changes => ({ routeIndex: 0, routeName: 'Ridge', point: { lat: 37, lon: -122 }, ...pitch(), ...changes });
const entry = (attempts, routes = {}) => ({ session: { mode: 'Outdoor', attempts }, routes });

test('routeCatalog keeps long names and all single pitches, filters sessions, and deduplicates', () => {
  const name = 'Long route name that should remain complete past the old limit';
  const attempts = Array.from({ length: 26 }, (_, index) => attempt({ grade: index % 2 ? '5.10a' : '5.8' }));
  const history = [
    { session: { mode: 'Indoor', attempts } },
    entry([...attempts, attempt({ point: undefined }),
      attempt({ routeIndex: 1, point: { lat: 38, lon: -121 }, routeName: 'Fallback', grade: '5.8' }),
      attempt({ routeIndex: 2, routeName: undefined })], { 0: { name: '  ' + name + '  ', notes: 'PRIVATE' } }),
    entry([attempt({ routeName: name, grade: '5.7' })])
  ];
  const original = structuredClone(history);
  const catalog = routeCatalog(history);
  assert.equal(catalog.length, 2);
  assert.equal(catalog[0].name, name);
  assert.equal(catalog[0].pitches.length, 27);
  assert.deepEqual(catalog[0].pitches[0], pitch('5.8'));
  assert.equal(catalog[1].name, 'Fallback');
  assert.equal(catalog[1].pitches.length, 1);
  assert.deepEqual(history, original);
  assert.ok(!JSON.stringify(catalog).includes('PRIVATE'));
});

test('routeCatalog returns newest routes first and caps at 30', () => {
  const history = Array.from({ length: 35 }, (_, index) => entry([
    attempt({ point: { lat: 30, lon: -100 + index / 1000 }, routeName: 'Route ' + index })
  ]));
  const catalog = routeCatalog(history);
  assert.equal(catalog.length, 30);
  assert.equal(catalog[0].name, 'Route 0');
  assert.equal(catalog[29].name, 'Route 29');
});

test('31 guide pitches in two linked groups retain exact grades, followed by later pitches without a fix', () => {
  const guide = Array.from({ length: 31 }, (_, index) => pitch(['5.8', '5.10a', '5.12b/c'][index % 3]));
  const first = attempt({ pitchCount: 16, grade: '5.15d', guidePitches: guide.slice(0, 16) });
  const second = attempt({ pitchCount: 15, grade: '5.15d', point: undefined, guidePitches: guide.slice(16) });
  const history = [entry([first, second])];
  const original = JSON.stringify(history);
  let route = routeCatalog(history)[0];
  assert.equal(route.pitches.length, 31);
  assert.deepEqual(route.pitches, guide);
  assert.equal(JSON.stringify(history), original);
  route.pitches[0].grade = '5.0';
  route.point.lat = 1;
  assert.equal(guide[0].grade, '5.8');
  assert.equal(first.point.lat, 37);
  history[0].session.attempts.push(attempt({ point: undefined, grade: '5.11+' }));
  route = routeCatalog(history)[0];
  assert.equal(route.pitches.length, 32);
  assert.deepEqual(route.pitches.slice(0, 31), guide);
  assert.equal(route.pitches[31].grade, '5.11+');
});

test('unknown, edited, malformed or mismatched grouped counts omit the whole route without touching history', () => {
  const malformed = [
    { pitchCount: 2 }, { pitchCount: 2, guidePitches: [pitch()] },
    { pitchCount: 2, guidePitches: [pitch(), pitch(), pitch()] },
    { pitchCount: 2, guidePitches: Array(2) },
    { pitchCount: 2, guidePitches: [pitch(), pitch('not a grade')] },
    { pitchCount: 2, guidePitches: [pitch(), { ...pitch(), system: 'V', grade: 'V1' }] },
    { pitchCount: 2, guidePitches: [pitch(), { ...pitch(), notes: 'PRIVATE' }] },
    { pitchCount: 2, guidePitches: [pitch(), Object.create(pitch())] },
    { pitchCount: 2, guidePitches: [pitch(), Object.assign(Object.create({ notes: 'PRIVATE' }), pitch())] },
    { pitchCount: 1, guidePitches: [pitch(), pitch()] },
    { pitchCount: 1, guidePitches: null },
    { pitchCount: 3, guidePitches: [pitch(), pitch()] },
    { pitchCount: 0 }, { pitchCount: -1 }, { pitchCount: 1.5 }, { pitchCount: '2' }, { pitchCount: null }
  ];
  for (const changes of malformed) {
    const history = [entry([attempt(), attempt({ point: undefined, ...changes }), attempt()])];
    const original = JSON.stringify(history);
    assert.deepEqual(routeCatalog(history), [], JSON.stringify(changes));
    assert.equal(JSON.stringify(history), original);
  }
  const single = routeCatalog([entry([attempt({ grade: '5.10a', pitchCount: 1, guidePitches: [pitch('5.9')] })])]);
  assert.equal(single[0].pitches[0].grade, '5.10a');
});

test('first pitch must have its own real fix, later missing fixes never shift numbering', () => {
  for (const point of [undefined, null, { lat: 0, lon: 0 }, { lat: 91, lon: 10 }, Object.create({ lat: 37, lon: -122 })]) {
    assert.deepEqual(routeCatalog([entry([attempt({ point }), attempt()])]), []);
  }
  const history = [entry([attempt(), attempt({ point: null, grade: '5.10a' }), attempt({ point: { lat: 38, lon: -121 }, grade: '5.11b' })])];
  const route = routeCatalog(history)[0];
  assert.deepEqual(route.point, { lat: 37, lon: -122 });
  assert.deepEqual(route.pitches.map(pitch => pitch.grade), ['5.9', '5.10a', '5.11b']);
});

test('64 is accepted and oversized routes are rejected whole, including several valid groups', () => {
  assert.equal(maxRoutePitches, 64);
  const guide = Array.from({ length: 32 }, () => pitch());
  const linked = [attempt({ pitchCount: 32, guidePitches: guide }), attempt({ point: null, pitchCount: 32, guidePitches: guide })];
  assert.equal(routeCatalog([entry(linked)])[0].pitches.length, 64);
  const history = [entry([...linked, attempt({ point: null }), attempt({ routeIndex: 1, routeName: 'Keep' })])];
  assert.deepEqual(routeCatalog(history).map(route => route.name), ['Keep']);
  assert.deepEqual(routeCatalog([entry(Array.from({ length: 65 }, () => attempt()))]), []);
  assert.deepEqual(routeCatalog([entry([attempt({ pitchCount: 65, guidePitches: Array.from({ length: 65 }, () => pitch()) })])]), []);
});

test('full name dedupe preserves duplicate 24-character prefixes and truncates safely at 120 UTF16 units', () => {
  const prefix = 'A'.repeat(24);
  const history = [entry([attempt({ routeName: prefix + ' North' })]), entry([attempt({ routeName: prefix + ' South' })]),
    entry([attempt({ routeName: prefix + ' North', grade: '5.7' })])];
  const routes = routeCatalog(history);
  assert.deepEqual(routes.map(route => route.name), [prefix + ' North', prefix + ' South']);
  assert.equal(routes[0].pitches[0].grade, '5.9');
  for (const [name, expected] of [[' ' + 'A'.repeat(119) + '🧗 end ', 'A'.repeat(119)],
    ['A'.repeat(118) + '🧗 end', 'A'.repeat(118) + '🧗'], [' A\ud800B\udc00C ', 'ABC']]) {
    const route = routeCatalog([entry([attempt({ routeName: name })])])[0];
    assert.equal(route.name, expected);
    assert.ok(route.name.length <= 120);
  }
});

test('catalog transfer budget is at most 720 pitch rows and skips entire routes while retaining order', () => {
  const history = Array.from({ length: 13 }, (_, index) => entry([
    attempt({ routeName: 'Long ' + index, pitchCount: 64, guidePitches: Array.from({ length: 64 }, () => pitch()) })
  ]));
  history.push(entry([attempt({ routeName: 'Fit remaining', pitchCount: 16, guidePitches: Array.from({ length: 16 }, () => pitch()) })]));
  history.push(entry([attempt({ routeName: 'Cannot fit' })]));
  const catalog = routeCatalog(history);
  assert.equal(catalog.reduce((count, route) => count + route.pitches.length, 0), 720);
  assert.deepEqual(catalog.map(route => route.name), [...Array.from({ length: 11 }, (_, index) => 'Long ' + index), 'Fit remaining']);
  assert.equal(catalog[10].pitches.length, 64);
  assert.equal(catalog[11].pitches.length, 16);
});

test('catalog reads only own fields and emits no inherited values or notes', () => {
  const inheritedAttempt = Object.create(attempt());
  const inheritedSession = { session: Object.create({ mode: 'Outdoor', attempts: [attempt()] }) };
  const inheritedName = entry([attempt({ routeName: undefined })], { 0: Object.create({ name: 'PRIVATE' }) });
  const inheritedRoute = entry([attempt({ routeName: undefined })], Object.create({ 0: { name: 'PRIVATE' } }));
  const inheritedGrade = attempt(); delete inheritedGrade.grade;
  Object.setPrototypeOf(inheritedGrade, { grade: '5.9', notes: 'PRIVATE' });
  assert.deepEqual(routeCatalog([entry([inheritedAttempt]), inheritedSession, inheritedName, inheritedRoute, entry([inheritedGrade])]), []);
  const source = entry([attempt({ notes: 'PRIVATE', point: { lat: 37, lon: -122, notes: 'PRIVATE' } })], { 0: { name: 'Named', notes: 'PRIVATE' } });
  assert.deepEqual(routeCatalog([source]), [{ name: 'Named', point: { lat: 37, lon: -122 }, pitches: [pitch()] }]);
});


test('canonical guides support real Outdoor scales without carrying notes or source objects', () => {
  const guide = [pitch('5.10-'), { discipline: 'ice', system: 'Ice', grade: 'WI3' },
    { discipline: 'mixed', system: 'Mixed', grade: 'M5' }, { discipline: 'alpine', system: 'Alpine', grade: 'AD' },
    { discipline: 'aid', system: 'Aid', grade: 'A2' }];
  const catalog = routeCatalog([entry([attempt({ pitchCount: guide.length, guidePitches: guide })])]);
  assert.deepEqual(catalog[0].pitches, guide);
  assert.ok(catalog[0].pitches.every((pitch, index) => pitch !== guide[index]));
});

test('new lead and top-rope records normalize to rock in the saved route catalog', () => {
  const attempts = [
    { ...attempt(), routeIndex: 1, discipline: 'lead', grade: '5.10a' },
    { ...attempt(), routeIndex: 2, routeName: 'Ridge Two', discipline: 'top-rope', pitchCount: 2,
      guidePitches: [{ discipline: 'top-rope', system: 'YDS', grade: '5.9' }, { discipline: 'top-rope', system: 'YDS', grade: '5.10b' }] }
  ];
  const catalog = routeCatalog([entry(attempts)]);
  assert.deepEqual(catalog.map(route => route.pitches), [[pitch('5.10a')], [pitch('5.9'), pitch('5.10b')]]);
});


test('Outdoor session modes reuse the shared disciplines without changing other modes', () => {
  assert.deepEqual(modes.Outdoor.slice(2), outdoorDisciplines);
  assert.deepEqual(outdoorDisciplines, ['rock', 'ice', 'mixed', 'alpine', 'aid']);
  assert.deepEqual(modes.Indoor, ['lead', 'top-rope', 'boulder']);
  assert.deepEqual(modes.Boulder, ['boulder']);
  assert.deepEqual(modes.Hangboard, ['hangboard']);
  assert.equal(createSession('Outdoor', 0).discipline, 'lead');
  for (const discipline of outdoorDisciplines) assert.equal(createSession('Outdoor', 0, { discipline }).discipline, discipline);
});

test('shared Outdoor pitch predicate preserves actual route eligibility across all five disciplines', () => {
  const valid = [pitch('5.12b/c'), { discipline: 'ice', system: 'Ice', grade: 'WI3' },
    { discipline: 'mixed', system: 'Mixed', grade: 'M3' }, { discipline: 'alpine', system: 'Alpine', grade: 'AD' },
    { discipline: 'aid', system: 'Aid', grade: 'A2' }];
  for (const value of valid) {
    assert.equal(validOutdoorPitch(value), true);
    const route = { name: 'Route', point: { lat: 37, lon: -122 }, pitches: [value] };
    assert.equal(usableRoute(route), value.discipline === 'rock');
    assert.equal(usableRoute(route, true), true);
    assert.deepEqual(routeCatalog([entry([attempt(value)])])[0].pitches, [value]);
  }
  const ice = { name: 'Ice', point: { lat: 37, lon: -122 }, pitches: [valid[1], valid[1]] };
  assert.deepEqual([ice, ice].filter(usableRoute), []);
  for (const value of [null, undefined, {}, { ...pitch(), discipline: 'lead' },
    { ...pitch(), system: 'V', grade: 'V1' }, pitch('not a grade')]) {
    assert.equal(validOutdoorPitch(value), false);
    assert.equal(usableRoute({ name: 'Route', point: { lat: 37, lon: -122 }, pitches: [value] }), false);
  }
});

test('real usableRoute rejects sparse or inherited pitch slots and retains the 64 pitch bound', () => {
  const route = { name: 'Route', point: { lat: 37, lon: -122 }, pitches: Array.from({ length: 64 }, () => pitch()) };
  assert.equal(usableRoute(route), true);
  assert.equal(usableRoute({ ...route, pitches: [...route.pitches, pitch()] }), false);
  assert.equal(usableRoute({ ...route, pitches: [] }), false);
  assert.equal(usableRoute({ ...route, pitches: Array(2) }), false);
  const sparse = [pitch(), pitch()];
  delete sparse[1];
  assert.equal(usableRoute({ ...route, pitches: sparse }), false);
  Object.setPrototypeOf(sparse, { 1: pitch() });
  assert.equal(usableRoute({ ...route, pitches: sparse }), false);
});
