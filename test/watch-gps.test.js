import test from 'node:test';
import assert from 'node:assert/strict';
import { freshFix, rememberFix, addPin, usableRoute, nextRoutePitch, countLabel, routeMatches, mergedRouteMatches } from '../common/watch-gps.js';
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
