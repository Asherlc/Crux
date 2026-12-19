import test from 'node:test';
import assert from 'node:assert/strict';
import { freshFix, wallFix, rememberFix, addPin, usableRoute, nextRoutePitch, countLabel, routeMatches, mergedRouteMatches, preferCrag } from '../common/watch-gps.js';
import { createSession, startAttempt, finishAttempt } from '../common/session.js';

const point = { lat: 37.7, lon: -122.4 };
const route = { name: 'Granite', point, pitches: [
  { discipline: 'rock', system: 'YDS', grade: '5.9' },
  { discipline: 'rock', system: 'YDS', grade: '5.10a' }
] };

test('live fixes expire, reject malformed points, and store only the first trailhead', () => {
  assert.equal(freshFix(point, 1000, 16000), true);
  assert.equal(freshFix(point, 1000, 16001), false);
  assert.equal(freshFix(point, 1000, 999), false);
  assert.equal(freshFix({ lat: 0, lon: 0 }, 1000, 1000), false);
  const s = createSession('Outdoor', 0);
  assert.equal(rememberFix(s, { lat: NaN, lon: 10 }), false);
  assert.equal(s.gps, undefined);
  rememberFix(s, point);
  rememberFix(s, { lat: 37.8, lon: -122.4 });
  assert.deepEqual(s.gps.start, point);
  assert.equal(rememberFix(createSession('Indoor', 0), point), false);
  const boulder = createSession('Boulder', 0);
  assert.equal(rememberFix(boulder, point), true);
  assert.equal(addPin(boulder, point), true);
  assert.deepEqual(boulder.gps.start, point);
});

test('pins copy real coordinates and stop at twelve', () => {
  const s = createSession('Outdoor', 0);
  for (let i = 0; i < 12; i++) assert.equal(addPin(s, point), true);
  assert.equal(addPin(s, point), false);
  assert.equal(s.gps.pins.length, 12);
  assert.notEqual(s.gps.pins[0], point);
});

test('route prefills validate pitches and follow linked pitch counts after recovery', () => {
  assert.equal(usableRoute(route), true);
  assert.equal(usableRoute({ ...route, pitches: [{ discipline: 'rock', system: 'V', grade: 'V2' }] }), false);
  assert.equal(usableRoute({ ...route, pitches: [] }), false);
  const s = createSession('Outdoor', 0);
  s.selectedRoute = { route, routeIndex: null };
  assert.deepEqual(nextRoutePitch(s), route.pitches[0]);
  const a = startAttempt(s, 1000, route.pitches[0]);
  s.selectedRoute.routeIndex = a.routeIndex;
  finishAttempt(s, 2000);
  assert.deepEqual(nextRoutePitch(JSON.parse(JSON.stringify(s))), route.pitches[1]);
  startAttempt(s, 3000, { ...route.pitches[1], nextPitch: true });
  finishAttempt(s, 4000);
  assert.equal(nextRoutePitch(s), null);
  assert.equal(countLabel(1, 'climb'), '1 climb');
  assert.equal(countLabel(1, 'send'), '1 send');
  assert.equal(countLabel(2, 'pitch', 'pitches'), '2 pitches');
});

test('route prompts include all nearby matches and rank hardest pitch within scale', () => {
  const easy = { ...route, name: 'Easy', pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.8' }] };
  const hard = { ...route, name: 'Hard' };
  const routes = [easy, hard, ...Array.from({ length: 7 }, (_, i) => ({ ...easy, name: String(i) }))];
  assert.equal(routeMatches(routes, point).length, 9);
  assert.equal(routeMatches(routes, point)[0].name, 'Hard');
  assert.deepEqual(routeMatches(routes, null), []);
});

test('merged route prompts prefer active area duplicates and retain grade sorting and all sources', () => {
  const area = { ...route, name: 'Duplicate' };
  const download = { ...area, pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.15a' }] };
  const harder = { ...route, name: 'Harder', pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.12a' }] };
  const phone = { ...route, name: 'Personal' };
  const result = mergedRouteMatches([[area], [phone], [download, download, harder]], point);
  assert.equal(result.length, 3);
  assert.equal(result[0], harder);
  assert.equal(result.find(r => r.name === 'Duplicate'), area);
  assert.ok(result.includes(phone));
});

test('route rank is stable for same-system ties and orders mixed scales without replacing objects', () => {
  const a = { ...route, name: 'A', pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.9' }, { discipline: 'rock', system: 'YDS', grade: '5.12a' }] };
  const b = { ...route, name: 'B', pitches: a.pitches.slice().reverse() };
  const frenchEasy = { ...route, name: 'French easy', pitches: [{ discipline: 'rock', system: 'French', grade: '5a' }] };
  const frenchHard = { ...route, name: 'French hard', pitches: [{ discipline: 'rock', system: 'French', grade: '7a' }] };
  const input = [a, frenchEasy, b, frenchHard];
  assert.deepEqual(routeMatches(input, point), [frenchHard, frenchEasy, a, b]);
  assert.equal(routeMatches(input, point)[2], a);
  assert.deepEqual(input, [a, frenchEasy, b, frenchHard]);
});


const north = metres => ({ lat: point.lat + metres / 111195, lon: point.lon });
function wallSession(startedAt = 0, seed) {
  const session = createSession('Outdoor', startedAt);
  startAttempt(session, startedAt, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  if (seed) session.current.point = seed;
  return session;
}

test('wall filter accepts first physical fix and jitter without mutating session or coordinates', () => {
  const state = {}; const session = wallSession(); const original = JSON.stringify(session);
  const first = { ...point, altitude: 100 };
  assert.equal(wallFix(state, session, first, 1000), true);
  assert.deepEqual(first, { ...point, altitude: 100 });
  first.lat = 80;
  assert.equal(wallFix(state, session, north(10), 2000), true);
  assert.equal(wallFix(state, session, north(-10), 3000), true);
  assert.equal(JSON.stringify(session), original);
});

test('isolated large jumps are suppressed and returning to the accepted wall clears pending jumps', () => {
  const state = {}; const session = wallSession();
  assert.equal(wallFix(state, session, point, 1000), true);
  assert.equal(wallFix(state, session, north(300), 2000), false);
  assert.equal(wallFix(state, session, north(5), 3000), true);
  assert.equal(wallFix(state, session, north(300), 4000), false);
  assert.equal(wallFix(state, session, north(310), 7000), false);
  assert.equal(wallFix(state, session, north(320), 9000), true);
  assert.equal(wallFix(state, session, north(325), 10000), true);
});

test('persistent coherent relocation needs three readings and at least five seconds', () => {
  const state = {}; const session = wallSession();
  assert.equal(wallFix(state, session, point, 0), true);
  assert.equal(wallFix(state, session, north(300), 1000), false);
  assert.equal(wallFix(state, session, north(305), 2000), false);
  assert.equal(wallFix(state, session, north(310), 3000), false);
  assert.equal(wallFix(state, session, north(315), 6000), true);
  const second = {};
  assert.equal(wallFix(second, session, point, 0), true);
  assert.equal(wallFix(second, session, north(300), 1000), false);
  assert.equal(wallFix(second, session, north(600), 4000), false);
  assert.equal(wallFix(second, session, north(605), 6000), false);
  assert.equal(wallFix(second, session, north(610), 9000), true);
});

test('traverses follow the latest accepted fix instead of being pinned to the pitch base', () => {
  const state = {}; const session = wallSession(0, point);
  for (let i = 0; i <= 20; i += 1) assert.equal(wallFix(state, session, north(i * 20), i * 1000), true);
  assert.deepEqual(session.current.point, point);
  const slower = {}; const other = wallSession();
  assert.equal(wallFix(slower, other, point, 0), true);
  assert.equal(wallFix(slower, other, north(65), 10000), true);
});

test('fresh pitch point seeds the gate but old pitch points never pin recovery to the base', () => {
  const session = wallSession(0, point);
  assert.equal(wallFix({}, session, north(300), 1000), false);
  assert.equal(wallFix({}, session, north(300), 15000), false);
  assert.equal(wallFix({}, session, north(300), 15001), true);
  const state = {};
  assert.equal(wallFix(state, session, point, 1000), true);
  const next = { ...session.current, startedAt: 2000, point: north(200) };
  session.current = next;
  assert.equal(wallFix(state, session, north(500), 3000), false);
  assert.equal(wallFix(state, session, north(205), 4000), true);
  assert.equal(wallFix({}, wallSession(), north(500), 1000), true);
});

test('gaps expire continuity while duplicate and rewound times cannot advance candidates', () => {
  const state = {}; const session = wallSession();
  assert.equal(wallFix(state, session, point, 0), true);
  assert.equal(wallFix(state, session, north(300), 15000), false);
  assert.equal(wallFix(state, session, north(305), 15000), false);
  assert.equal(wallFix(state, session, north(310), 15000), false);
  assert.equal(wallFix(state, session, north(600), 30001), true);
  assert.equal(wallFix(state, session, north(610), 29000), false);
  assert.equal(wallFix(state, session, north(900), 29001), true);
});

test('continued incoherent multipath cannot widen the movement gate beyond fifteen seconds', () => {
  const state = {}; const session = wallSession();
  assert.equal(wallFix(state, session, point, 0), true);
  for (let i = 1; i <= 50; i += 1) assert.equal(wallFix(state, session, north(i % 2 ? 300 : 600), i * 1000), false);
  assert.equal(wallFix(state, session, north(100), 51000), false);
  assert.equal(wallFix(state, session, north(5), 52000), true);
});

test('wall gating never applies to other modes or outdoor phases and transitions discard pending state', () => {
  const state = {}; const session = wallSession();
  wallFix(state, session, point, 0);
  assert.equal(wallFix(state, session, north(300), 1000), false);
  for (const phase of ['rest', 'approach', 'prep', 'descent', 'paused', 'finished']) {
    session.phase = phase;
    assert.equal(wallFix(state, session, north(600), 2000), true);
    assert.deepEqual(state, {});
  }
  for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    assert.equal(wallFix(state, { mode, phase: 'climb', current: { startedAt: 0, point } }, north(600), 3000), true);
  }
  assert.equal(wallFix(state, null, north(600), 4000), true);
  session.phase = 'climb'; session.current = null;
  assert.equal(wallFix(state, session, north(900), 5000), true);
});

test('dateline crossings use physical distance and large jumps still require coherent reacquisition', () => {
  const state = {}; const session = wallSession();
  assert.equal(wallFix(state, session, { lat: 37, lon: 179.9999 }, 0), true);
  assert.equal(wallFix(state, session, { lat: 37, lon: -179.9999 }, 1000), true);
  assert.equal(wallFix(state, session, { lat: 37, lon: -179.99 }, 2000), false);
  assert.equal(wallFix(state, session, { lat: 37, lon: 179.99995 }, 3000), true);
});

test('invalid coordinates and invalid clocks are rejected without fabricating a fix or erasing a real one', () => {
  const state = {}; const session = wallSession();
  assert.equal(wallFix(state, session, point, 0), true);
  for (const reading of [null, {}, { lat: 91, lon: 0 }, { lat: 1, lon: 181 }, { lat: 0, lon: 0 }, { lat: NaN, lon: 5 }, { lat: 1, lon: Infinity }, { lat: '37', lon: -122 }]) {
    assert.equal(wallFix(state, session, reading, 1000), false);
  }
  for (const now of [null, undefined, NaN, Infinity, -1, '1000']) assert.equal(wallFix(state, session, point, now), false);
  assert.equal(wallFix(null, session, point, 1000), false);
  assert.equal(wallFix(state, session, north(300), 1000), false);
  assert.equal(wallFix(state, session, north(5), 2000), true);
});


test('guidebook route eligibility accepts 31 and 64 pitches without changing linked pitch indexing', () => {
  for (const count of [31, 64]) {
    const pitches = Array.from({ length: count }, (_, index) => ({ discipline: 'rock', system: 'YDS', grade: index % 2 ? '5.11b/c' : '5.9+' }));
    const long = { ...route, pitches };
    assert.equal(usableRoute(long), true);
    const s = createSession('Outdoor', 0);
    s.selectedRoute = { route: long, routeIndex: null };
    assert.deepEqual(nextRoutePitch(s), pitches[0]);
    s.selectedRoute.routeIndex = 1;
    s.attempts = [{ routeIndex: 1, pitchCount: count - 1 }];
    assert.deepEqual(nextRoutePitch(JSON.parse(JSON.stringify(s))), pitches[count - 1]);
    s.attempts[0].pitchCount = count;
    assert.equal(nextRoutePitch(s), null);
  }
  assert.equal(usableRoute({ ...route, pitches: Array(65).fill(route.pitches[0]) }), false);
});


test('preferCrag puts exact route before harder crag references while preserving tier order and identities', () => {
  const target = { kind: 'Crag', name: 'Granite', point };
  const hard = { ...route, name: 'Harder elsewhere', point: north(120), pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.15d' }] };
  const cluster = { ...route, name: 'Neighbour', point: north(20) };
  const named = { ...route, name: 'Book route', point: north(100), location: ' granite , Region' };
  const exact = { ...route };
  const tail = { ...route, name: 'Other', point: north(80) };
  const rows = [hard, cluster, named, exact, tail];
  const result = preferCrag(rows, target);
  assert.deepEqual(result, [exact, cluster, named, hard, tail]);
  assert.equal(result[0], exact); assert.equal(result[1], cluster); assert.equal(result[2], named);
  assert.deepEqual(rows, [hard, cluster, named, exact, tail]);
});

test('preferCrag requires exact first book location component and proximity rather than partial or route-name matches', () => {
  const target = { kind: 'Crag', name: '  Sun Wall  ', point };
  const partial = { name: 'Partial', location: 'Sun Wall East, Region', point: north(90) };
  const second = { name: 'Second component', location: 'Region, Sun Wall', point: north(90) };
  const nameOnly = { name: 'Sun Wall', point: north(90) };
  const far = { name: 'Distant name', location: 'Sun Wall, Region', point: north(151) };
  const same = { name: 'Different route name', location: 'SUN WALL, Region', point: north(149) };
  const cluster = { name: 'Offset coordinates', point: north(29) };
  const justOutside = { name: 'Outside cluster', point: north(31) };
  const rows = [partial, second, nameOnly, far, same, cluster, justOutside];
  assert.deepEqual(preferCrag(rows, target), [same, cluster, partial, second, nameOnly, far, justOutside]);
});

test('preferCrag ignores invalid non-crag and distant targets without changing membership', () => {
  const rows = [{ ...route, name: 'First' }, route];
  for (const target of [null, {}, { kind: 'Water', name: route.name, point }, { kind: 'Crag', name: '', point },
    { kind: 'Crag', name: '   ', point }, { kind: 'Crag', name: 'Bad' + String.fromCharCode(0), point },
    { kind: 'Crag', name: route.name, point: { lat: 91, lon: 0 } }, { kind: 'Crag', name: route.name, point: { lat: 0, lon: 0 } },
    { kind: 'Crag', name: route.name, point: north(1000) }]) {
    assert.deepEqual(preferCrag(rows, target), rows);
  }
  assert.deepEqual(preferCrag([], { kind: 'Crag', name: 'Granite', point }), []);
});

test('preferCrag preserves duplicate rows and frozen input without serializing or writing targets', () => {
  const target = Object.freeze({ kind: 'Crag', name: 'Granite', point: Object.freeze({ ...point }), toJSON() { throw Error('Never serialize'); } });
  const exact = Object.freeze({ ...route });
  const nearby = Object.freeze({ name: 'Crag sibling', point: north(10) });
  const far = Object.freeze({ name: 'Other', point: north(100) });
  const rows = Object.freeze([far, nearby, exact, far, exact, nearby]);
  const result = preferCrag(rows, target);
  assert.deepEqual(result, [exact, exact, nearby, nearby, far, far]);
  for (const row of new Set(rows)) assert.equal(result.filter(item => item === row).length, rows.filter(item => item === row).length);
});

test('preferCrag uses physical distances across the dateline and leaves nearby discovery sorting unchanged', () => {
  const target = { kind: 'Crag', name: 'Date wall', point: { lat: 40, lon: 179.9999 } };
  const elsewhere = { name: 'Other', point: { lat: 40, lon: 179.998 } };
  const across = { name: 'Across', point: { lat: 40, lon: -179.9999 } };
  const sameLocation = { name: 'Across farther', location: 'Date wall, Region', point: { lat: 40, lon: -179.999 } };
  assert.deepEqual(preferCrag([elsewhere, across, sameLocation], target), [across, sameLocation, elsewhere]);
  const easy = { ...route, name: 'Easy', pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.8' }] };
  const harder = { ...route, name: 'Hard', pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.12a' }] };
  assert.deepEqual(routeMatches([easy, harder], point), [harder, easy]);
  assert.deepEqual(mergedRouteMatches([[easy], [harder, easy]], point), [harder, easy]);
  assert.deepEqual(preferCrag(mergedRouteMatches([[easy], [harder, easy]], point), { kind: 'Crag', name: 'Easy', point }), [easy, harder]);
});
