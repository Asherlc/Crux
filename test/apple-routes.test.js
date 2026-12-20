import test from 'node:test';
import assert from 'node:assert/strict';
import { area, nearby, start, selectRoute, startAttempt, finishAttempt, guideRange, linkGuide, sample, totals, filteredFix, routeNextGrade } from '../Apple/core.js';

test('Apple route bridge validates packs, matches nearby routes, and starts at the matched grade', () => {
  const pack = area(JSON.stringify({ name: 'Granite Wall', source: 'fixture', routes: [
    { name: 'North Arete', point: { lat: 37.7, lon: -119.6 }, pitches: [
      { discipline: 'rock', system: 'YDS', grade: '5.8' },
      { discipline: 'rock', system: 'YDS', grade: '5.9' }
    ] }
  ], approach: [], lines: [] }));
  const routes = JSON.parse(nearby(JSON.stringify([JSON.parse(pack)]), 37.7, -119.6));
  assert.equal(routes[0].name, 'North Arete');
  let session = start('Outdoor', 1000, false, false);
  session = selectRoute(session, JSON.stringify(routes[0]));
  assert.equal(JSON.parse(routeNextGrade(session)).grade, '5.8');
  session = startAttempt(session, 2000, '5.6');
  let record = JSON.parse(session);
  assert.equal(record.current.grade, '5.8');
  assert.equal(record.current.routeName, 'North Arete');
  assert.deepEqual(JSON.parse(guideRange(session)), { first: 1, last: 1, total: 2 });
  let linked = linkGuide(session, 2);
  assert.equal(JSON.parse(linked).current.grade, '5.9');
  assert.equal(JSON.parse(linked).current.pitchCount, 2);
  assert.throws(() => linkGuide(session, 3));
  linked = finishAttempt(linked, 3000, 'Flash');
  assert.equal(JSON.parse(totals(linked, 4000)).pitches, 2);
  assert.equal(JSON.parse(totals(linked, 4000)).sends, 1);
  assert.equal(JSON.parse(linked).selectedRoute, undefined);
  session = finishAttempt(session, 3000, 'Attempt');
  assert.equal(JSON.parse(routeNextGrade(session)).grade, '5.9');
  session = startAttempt(session, 4000, '5.6');
  record = JSON.parse(session);
  assert.equal(record.current.grade, '5.9');
  assert.equal(record.current.routeIndex, 1);
});

test('Apple wall filtering keeps its pitch identity across QuickJS calls', () => {
  const session = startAttempt(start('Outdoor', 1000, 'false', 'false'), 2000, '5.9');
  const here = JSON.stringify({ lat: 37, lon: -120 });
  const jump = JSON.stringify({ lat: 38, lon: -120 });
  const first = JSON.parse(filteredFix('{}', session, here, 3000));
  assert.equal(first.accepted, true);
  const second = JSON.parse(filteredFix(first.state, session, jump, 4000));
  assert.equal(second.accepted, false);
  assert.equal(JSON.parse(filteredFix(second.state, session, here, 5000)).accepted, true);
});

test('Apple sensor samples use the latest position and strap source without duplicating pulse counts', () => {
  let json = start('Outdoor', 1000, 'false', 'false');
  const point = { lat: 37, lon: -120 };
  json = sample(json, 2000, '5.9', JSON.stringify({ point, heartRate: 148, hrSource: 'strap' }));
  json = sample(json, 7000, '5.9', JSON.stringify({ point, altitude: 2 }));
  json = sample(json, 12000, '5.9', JSON.stringify({ altitude: 3 }));
  const session = JSON.parse(json);
  assert.equal(session.hrCount, 1);
  assert.deepEqual(session.traceHrSources, ['strap', 'strap', null]);
  assert.deepEqual(session.trace[1], [6, 148, 2, point.lat, point.lon]);
  assert.deepEqual(session.trace[2], [11, null, 3, null, null]);
});
