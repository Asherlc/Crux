import test from 'node:test';
import assert from 'node:assert/strict';
import { area, nearby, start, selectRoute, startAttempt, finishAttempt, configure, review, guideRange, linkGuide, sample, totals, filteredFix, routeNextGrade, finish, settings, pause, resume, nextPitch } from '../Apple/core.js';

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

test('pending continuous pitches do not block finish and discarding a guided pitch unlinks the next start', () => {
  const route = { name: 'Wall', point: { lat: 37, lon: -122 },
    pitches: ['5.7', '5.8', '5.9', '5.10a', '5.10b'].map(grade => ({ discipline: 'rock', system: 'YDS', grade })) };
  for (const grouped of [false, true]) {
    let json = selectRoute(start('Outdoor', 0, 'false', 'false'), JSON.stringify(route));
    json = startAttempt(json, 1000, '');
    if (grouped) json = linkGuide(json, 2);
    json = nextPitch(json, 2000, '');
    json = nextPitch(json, 3000, '');
    const paused = pause(json, 4000);
    const finishedPaused = JSON.parse(finish(paused, 5000));
    assert.equal(finishedPaused.phase, 'finished');
    assert.equal(finishedPaused.attempts.length, 3);
    assert.equal(finishedPaused.attempts.filter(a => a.unreviewed === true).length, 2);
    assert.equal(finishedPaused.attempts[2].style, 'Attempt');
    assert.equal(finishedPaused.attempts[2].unreviewed, undefined);
    json = finishAttempt(resume(paused, 6000), 7000, 'Flash');
    for (const index of [0, 1]) {
      let rest = review(json, index, 'discard');
      assert.deepEqual(JSON.parse(rest).attempts, JSON.parse(json).attempts.filter((_, i) => i !== index));
      const finishedWithPending = JSON.parse(finish(rest, 8000));
      assert.equal(finishedWithPending.phase, 'finished');
      assert.equal(finishedWithPending.attempts.some(a => a.unreviewed === true), true);
      rest = review(rest, 0, 'Flash');
      assert.equal(JSON.parse(finish(rest, 8000)).phase, 'finished');
      assert.equal(JSON.parse(rest).grade, null);
      assert.equal(JSON.parse(routeNextGrade(rest)), null);
      const current = JSON.parse(startAttempt(rest, 9000, '')).current;
      assert.equal(current.grade, null);
      assert.equal(current.routeIndex, 2);
    }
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

test('Apple finish saves paused sessions with unreviewed detections and settings update Boulder auto', () => {
  let json = start('Boulder', 1000, 'false', 'false');
  json = startAttempt(json, 2000, 'V2');
  json = finishAttempt(json, 3000, 'Attempt');
  let row = JSON.parse(json);
  row.attempts[0].unreviewed = true;
  json = pause(JSON.stringify(row), 4000);
  const finished = JSON.parse(finish(json, 5000));
  assert.equal(finished.phase, 'finished');
  assert.equal(finished.finishedAt, 5000);
  assert.equal(finished.attempts[0].unreviewed, true);
  assert.equal(finished.attempts[0].grade, 'V2');

  row = JSON.parse(settings(json, 5000, JSON.stringify({ auto: true, lowMoves: false })));
  assert.equal(row.auto, true);
  assert.equal(row.appleDetector, undefined, 'runtime detector state is reset and not serialized');
  row.attempts[0].grade = 'V3';
  assert.equal(JSON.parse(review(JSON.stringify(row), 0, 'Flash', '')).attempts[0].grade, 'V3', 'an empty temporary review grade leaves the saved grade intact');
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
