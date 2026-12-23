import test from 'node:test';
import assert from 'node:assert/strict';
import { area, nearby, start, selectRoute, startAttempt, finishAttempt, configure, review, guideRange, linkGuide, sample, totals, filteredFix, routeNextGrade } from '../Apple/core.js';

test('Apple detection and review preserve an ungraded climb unless the user enters a grade', () => {
  for (const mode of ['Outdoor', 'Boulder']) {
    let json = start(mode, 0, 'true', 'false', '{"pitchAutoFinish":true}');
    for (const [i, altitude] of [100, 100, 102, 104, 106, 108, 108, 108, 108, 106, 104, 102, 100, 100].entries()) {
      json = sample(json, (i + 1) * 1000, '', JSON.stringify({ altitude }));
    }
    const attempt = JSON.parse(json).attempts[0];
    assert.equal(attempt.unreviewed, true);
    assert.equal(attempt.grade, null);
    const saved = review(json, 0, 'Flash');
    assert.equal(JSON.parse(saved).attempts[0].grade, null);
    assert.deepEqual(JSON.parse(totals(saved, 15000)).hardest, {});
    const grade = mode === 'Outdoor' ? '5.0-' : 'V0';
    assert.equal(JSON.parse(review(json, 0, 'Flash', grade)).attempts[0].grade, grade);
  }
});

test('An explicit grade belongs to the chosen climb only', () => {
  const initial = start('Outdoor', 0, 'false', 'false');
  const ready = configure(initial, 1, JSON.stringify({ system: 'YDS', grade: '5.0-', discipline: 'lead' }));
  const rest = finishAttempt(startAttempt(ready, 2, '5.0-'), 3, 'Onsight');
  assert.equal(JSON.parse(rest).attempts[0].grade, '5.0-');
  assert.equal(JSON.parse(rest).grade, null);
  assert.equal(JSON.parse(startAttempt(rest, 4, '')).current.grade, null);
  assert.throws(() => startAttempt(rest, 4, '5.99'), /Invalid grade/);
});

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

test('Apple sensor samples retain HR without recording coordinates without duplicating pulse counts', () => {
  let json = start('Outdoor', 1000, 'false', 'false');
  const point = { lat: 37, lon: -120 };
  json = sample(json, 2000, '5.9', JSON.stringify({ point, heartRate: 148, hrSource: 'strap' }));
  json = sample(json, 7000, '5.9', JSON.stringify({ point, altitude: 2 }));
  json = sample(json, 12000, '5.9', JSON.stringify({ altitude: 3 }));
  const session = JSON.parse(json);
  assert.equal(session.hrCount, 1);
  assert.deepEqual(session.traceHrSources, ['strap', 'strap', null]);
  assert.deepEqual(session.trace[1], [6, 148, 2, null, null]);
  assert.deepEqual(session.trace[2], [11, null, 3, null, null]);
});
