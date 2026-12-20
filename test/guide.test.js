import test from 'node:test';
import assert from 'node:assert/strict';
import { guideState, guideHardest, linkPitches } from '../common/guide.js';
import { createSession, startAttempt, finishAttempt } from '../common/session.js';
import { pitchLabels } from '../common/pitch-grades.js';

const pitch = (grade, discipline = 'rock', system = 'YDS') => ({ discipline, system, grade });
const route = (name = 'Long wall', pitches = [pitch('5.9'), pitch('5.10a'), pitch('5.8')]) => ({ name, point: { lat: 37.7, lon: -122.4 }, pitches });
function selectedSession(chosen = route(), routeIndex = null) {
  const session = createSession('Outdoor', 0, chosen.pitches[0]);
  session.selectedRoute = { route: chosen, routeIndex };
  return session;
}
function startPitch(session, at, chosen, linked = false) {
  const attempt = startAttempt(session, at, { ...chosen.pitches[0], nextPitch: linked });
  if (session.selectedRoute.routeIndex === null) session.selectedRoute.routeIndex = attempt.routeIndex;
  attempt.routeName = chosen.name;
  return attempt;
}

test('rest preview is read-only and a true first selected pitch is linkable immediately', () => {
  const chosen = route(), session = selectedSession(chosen), before = JSON.stringify(session);
  assert.deepEqual(guideState(session), { route: chosen, first: 1, last: 0, total: 3, canLink: false });
  assert.equal(JSON.stringify(session), before);
  const attempt = startPitch(session, 1000, chosen);
  const state = guideState(session);
  assert.deepEqual({ first: state.first, last: state.last, total: state.total, canLink: state.canLink },
    { first: 1, last: 1, total: 3, canLink: true });
  assert.equal(guideHardest(state, 2), chosen.pitches[1]);
  assert.equal(guideHardest(state, 0), null);
  assert.equal(linkPitches(session, attempt, 2), true);
  assert.equal(attempt.grade, '5.10a');
  assert.deepEqual(attempt.guidePitches, [pitch('5.9'), pitch('5.10a')]);
  assert.equal(session.attempts.length, 0);
});

test('rest editing is limited to latest selected-route attempt and preview advances by manual counts', () => {
  const chosen = route(), session = selectedSession(chosen), first = startPitch(session, 1000, chosen);
  assert.equal(linkPitches(session, first, 2), true); finishAttempt(session, 2000);
  assert.equal(guideState(session).first, 3);
  assert.deepEqual({ first: guideState(session, session.attempts[0]).first,
    last: guideState(session, session.attempts[0]).last, canLink: guideState(session, session.attempts[0]).canLink },
  { first: 1, last: 2, canLink: true });
  const second = startPitch(session, 3000, chosen, true);
  assert.equal(guideState(session).first, 3);
  assert.equal(linkPitches(session, first, 1), false);
  assert.equal(linkPitches(session, second, 4), false);
  assert.equal(second.pitchCount, 1);
});

test('linked guide pitches preserve the attempt lead or top-rope style for phone labels', () => {
  for (const discipline of ['lead', 'top-rope']) {
    const chosen = route(), session = selectedSession(chosen);
    const attempt = startPitch(session, 1000, chosen);
    session.discipline = 'top-rope';
    attempt.discipline = discipline;
    assert.equal(linkPitches(session, attempt, 2), true);
    assert.equal(attempt.discipline, discipline);
    assert.deepEqual(attempt.guidePitches.map(pitch => pitch.discipline), [discipline, discipline]);
    assert.deepEqual(pitchLabels(attempt), ['5.9', '5.10a']);
  }
});

test('overlarge current count can be corrected, and resetting a group removes guide pitches', () => {
  const chosen = route(), session = selectedSession(chosen), attempt = startPitch(session, 1000, chosen);
  attempt.pitchCount = 8;
  assert.equal(guideState(session).canLink, true);
  assert.equal(linkPitches(session, attempt, 3), true);
  assert.equal(attempt.pitchCount, 3);
  assert.equal(attempt.grade, '5.10a');
  assert.equal(linkPitches(session, attempt, 1), true);
  assert.equal(attempt.pitchCount, 1);
  assert.equal(attempt.grade, '5.9');
  assert.equal(Object.hasOwn(attempt, 'guidePitches'), false);
});

test('pitch counts validate strictly with legacy missing counts treated as one', () => {
  const chosen = route(), session = selectedSession(chosen, 1);
  const previous = { routeIndex: 1, routeName: chosen.name };
  session.attempts.push(previous);
  assert.equal(guideState(session).first, 2);
  const next = startPitch(session, 1000, chosen, true);
  for (const bad of [0, -1, 1.5, NaN, '2', null]) {
    previous.pitchCount = bad;
    assert.equal(guideState(session), null);
    assert.equal(linkPitches(session, next, 2), false);
  }
});

test('route switches and stale route names or indices do not attach across gaps', () => {
  const one = route('First'), two = route('Second', [pitch('5.10b'), pitch('5.8')]);
  const session = selectedSession(one), old = startPitch(session, 1000, one);
  finishAttempt(session, 2000);
  session.selectedRoute = { route: two, routeIndex: 2 };
  const fresh = startPitch(session, 3000, two);
  assert.equal(fresh.routeIndex, 2);
  assert.equal(guideState(session).first, 1);
  assert.equal(linkPitches(session, fresh, 2), true);
  assert.equal(old.pitchCount, 1);
  session.selectedRoute.routeIndex = 1;
  assert.equal(guideState(session), null);
  session.selectedRoute = { route: { ...two, name: 'Renamed' }, routeIndex: 2 };
  assert.equal(guideState(session), null);
});

test('31 route pitches link in two groups of 16 and 15 and survive serialization', () => {
  const grades = ['5.9', '5.10a', '5.10b', '5.10c'];
  const chosen = route('Long route', Array.from({ length: 31 }, (_, index) => pitch(grades[index % grades.length])));
  const session = selectedSession(chosen), first = startPitch(session, 1000, chosen);
  assert.equal(guideState(session).total, 31);
  assert.equal(linkPitches(session, first, 16), true);
  assert.equal(first.pitchCount, 16);
  assert.equal(first.grade, '5.10c');
  assert.equal(first.guidePitches.length, 16);
  finishAttempt(session, 2000);
  assert.equal(guideState(session).first, 17);
  const second = startPitch(session, 3000, chosen, true);
  assert.equal(guideState(session).first, 17);
  assert.equal(linkPitches(session, second, 31), true);
  assert.equal(second.pitchCount, 15);
  assert.equal(second.guidePitches.length, 15);
  const recovered = JSON.parse(JSON.stringify(session));
  assert.equal(guideState(recovered).first, 17);
  assert.deepEqual(recovered.current.guidePitches, second.guidePitches);
});

test('mixed rock scales reject grouping atomically while single pitches may change grade', () => {
  const chosen = route('Mixed', [pitch('5.9'), pitch('6a', 'rock', 'French')]);
  const session = selectedSession(chosen), attempt = startPitch(session, 1000, chosen);
  const before = JSON.stringify(attempt);
  assert.equal(linkPitches(session, attempt, 2), false);
  assert.equal(JSON.stringify(attempt), before);
  assert.equal(guideHardest(guideState(session), 2), null);
  assert.equal(linkPitches(session, attempt, 1), true);
  assert.equal(attempt.discipline, 'rock');
  assert.equal(attempt.system, 'YDS');
});

test('default rest preview handles missing current; paused, finished and stale ended sessions are rejected', () => {
  const chosen = route(), session = selectedSession(chosen);
  delete session.current;
  assert.equal(guideState(session).first, 1);
  session.finishedAt = 1000;
  assert.equal(guideState(session), null);
  delete session.finishedAt;
  session.phase = 'paused';
  assert.equal(guideState(session), null);
  session.phase = 'rest'; session.finishedAt = 0;
  assert.equal(linkPitches(session, null, 1), false);
});

test('undefined targets never fall through to the default current attempt', () => {
  const chosen = route(), session = selectedSession(chosen), attempt = startPitch(session, 1000, chosen);
  const before = JSON.stringify(session);
  assert.doesNotThrow(() => assert.equal(linkPitches(session, undefined, 2), false));
  assert.equal(JSON.stringify(session), before);
  session.attempts = Array(1);
  assert.equal(guideState(session, null), null);
});
