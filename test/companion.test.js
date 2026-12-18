import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, startAttempt, finishAttempt, finishSession } from '../common/session.js';
import { saveClimb, readHistory, nameRoute, setEffort, sessionLoad, routeHardest, aggregate, validatePlan, readPlan, planKey, historyLimit } from '../common/companion.js';

function storage() {
  const data = new Map();
  return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
}
function session(startedAt, mode = 'Indoor', grade = '5.9', style = 'Flash') {
  const value = createSession(mode, startedAt, { system: 'YDS' });
  startAttempt(value, startedAt + 100);
  value.current.grade = grade;
  finishAttempt(value, startedAt + 1000, { style });
  return finishSession(value, startedAt + 2000);
}

test('retry and watch edit replace by timestamp and preserve latest phone annotations', () => {
  const store = storage();
  const climb = session(1000);
  assert.deepEqual(saveClimb(store, climb), { ok: true });
  nameRoute(store, 1000, 1, { name: 'Corner', notes: 'Small feet' });
  nameRoute(store, 1000, 1, { name: 'Great corner' });
  saveClimb(store, climb);
  climb.attempts[0].grade = '5.10a';
  climb.attempts[0].style = 'Attempt';
  climb.attempts[0].falls = 2;
  saveClimb(store, climb);
  const history = readHistory(store);
  assert.equal(history.length, 1);
  assert.equal(history[0].session.attempts[0].falls, 2);
  assert.equal(history[0].session.attempts[0].grade, '5.10a');
  assert.deepEqual(history[0].routes[1], { name: 'Great corner', notes: 'Small feet' });
});

test('storage failures and sessions outside retention cannot acknowledge a successful save', () => {
  assert.throws(() => saveClimb({ getItem: () => null, setItem: () => { throw Error('full'); } }, session(1)), /full/);
  const store = storage();
  for (let i = 1; i <= historyLimit + 1; i++) saveClimb(store, session(i));
  assert.equal(readHistory(store).length, historyLimit);
  assert.throws(() => saveClimb(store, session(1)), /retention/);
  assert.equal(readHistory(store)[0].session.startedAt, historyLimit + 1);
  assert.throws(() => saveClimb(store, { startedAt: 1 }), /finished/);
});

test('calendar and mode filters, distributions and hardest sent respect watch styles', () => {
  const now = new Date(2026, 11, 18, 23, 45).getTime();
  const today = session(new Date(2026, 11, 18, 22).getTime(), 'Indoor', '5.10a');
  const attempt = session(new Date(2026, 11, 17).getTime(), 'Indoor', '5.15d', 'Attempt');
  const old = session(new Date(2025, 10, 1).getTime());
  const other = session(new Date(2026, 11, 15).getTime(), 'Outdoor');
  const history = [today, attempt, old, other].map(value => ({ session: value, routes: {} }));
  const stats = aggregate(history, 'week', 'Indoor', now);
  assert.equal(stats.entries.length, 2);
  assert.equal(stats.sends, 1);
  assert.equal(stats.hardest.YDS, '5.10a');
  assert.equal(stats.styles.Attempt, 1);
  assert.equal(stats.grades['YDS 5.15d'], 1);
  assert.equal(stats.indoorAttempts, 2);
  assert.equal(stats.outdoorPitches, 0);
  assert.equal(stats.climbMs, 1800);
  assert.equal(stats.trend['2026-12-18'].attempts, 1);
  assert.equal(aggregate(history, 'month', 'all', now).entries.length, 3);
  assert.equal(aggregate(history, 'year', 'all', now).entries.length, 3);
  assert.equal(aggregate(history, 'all', 'all', now).entries.length, 4);
  other.attempts[0].pitchCount = 3;
  other.attempts[0].ascentM = 80;
  const combined = aggregate(history, 'month', 'all', now);
  assert.equal(combined.indoorAttempts, 2);
  assert.equal(combined.outdoorPitches, 3);
  assert.equal(combined.climbMs, 2700);
  assert.equal(combined.ascentM, 80);
  assert.equal(combined.trend['2026-12-15'].outdoorPitches, 3);
});

test('plan validates disciplines, scales, grades and integer bounds', () => {
  const plan = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 1, restSeconds: 0 };
  assert.deepEqual(validatePlan(plan), plan);
  assert.doesNotThrow(() => validatePlan({ ...plan, reps: 99, restSeconds: 900 }));
  for (const changes of [{ discipline: 'ice' }, { system: 'V' }, { grade: 'fake' }, { reps: 0 }, { reps: 100 }, { reps: 1.5 }, { restSeconds: -1 }, { restSeconds: 901 }, { restSeconds: 0.5 }]) assert.throws(() => validatePlan({ ...plan, ...changes }));
  assert.doesNotThrow(() => validatePlan({ ...plan, discipline: 'boulder', system: 'Font', grade: '6A' }));
  const store = storage();
  assert.equal(readPlan(store), null);
  store.setItem(planKey, JSON.stringify(plan));
  assert.deepEqual(readPlan(store), plan);
  store.setItem(planKey, 'null');
  assert.equal(readPlan(store), null);
});

test('effort is bounded, clearable, independent of annotations and preserved through resync', () => {
  const store = storage();
  const climb = session(1000);
  saveClimb(store, climb);
  setEffort(store, 1000, '7.5');
  nameRoute(store, 1000, 1, { name: 'Corner' });
  nameRoute(store, 1000, 1, { notes: 'Feet first' });
  climb.attempts[0].grade = '5.10b';
  saveClimb(store, climb);
  let entry = readHistory(store)[0];
  assert.equal(entry.effort, 7.5);
  assert.deepEqual(entry.routes[1], { name: 'Corner', notes: 'Feet first' });
  for (const value of [-1, 11, Infinity, NaN, 'invalid']) assert.throws(() => setEffort(store, 1000, value), /between 0 and 10/);
  assert.equal(readHistory(store)[0].effort, 7.5);
  for (const value of [0, 10]) {
    setEffort(store, 1000, value);
    assert.equal(readHistory(store)[0].effort, value);
  }
  for (const value of ['', '  ', null]) {
    setEffort(store, 1000, 6);
    setEffort(store, 1000, value);
    entry = readHistory(store)[0];
    assert.equal(entry.effort, undefined);
    assert.equal(sessionLoad(entry), null);
    assert.deepEqual(entry.routes[1], { name: 'Corner', notes: 'Feet first' });
  }
  saveClimb(store, climb);
  assert.equal(readHistory(store)[0].effort, undefined);
});

test('session load excludes pauses, distinguishes missing from zero and uses current filters', () => {
  const now = new Date(2026, 11, 18, 23).getTime();
  const rated = session(new Date(2026, 11, 18, 12).getTime());
  rated.finishedAt = rated.startedAt + 90 * 60000;
  rated.pausedMs = 30 * 60000;
  const entries = [
    { session: rated, effort: 5 },
    { session: session(new Date(2026, 11, 17).getTime()), effort: 0 },
    { session: session(new Date(2026, 11, 16).getTime()) },
    { session: session(new Date(2026, 11, 15).getTime(), 'Outdoor'), effort: 3 },
    { session: session(new Date(2025, 1, 1).getTime()), effort: 10 },
  ];
  assert.equal(sessionLoad(entries[0]), 300);
  assert.equal(sessionLoad(entries[1]), 0);
  assert.equal(sessionLoad(entries[2]), null);
  assert.equal(sessionLoad({ session: rated, effort: null }), null);
  const filtered = aggregate(entries, 'week', 'Indoor', now);
  assert.equal(filtered.sessionLoad, 300);
  assert.equal(filtered.ratedSessions, 2);
  assert.equal(aggregate(entries, 'month', 'all', now).ratedSessions, 3);
  assert.equal(aggregate(entries, 'all', 'all', now).ratedSessions, 4);
  assert.equal(aggregate([entries[2]], 'all', 'all', now).ratedSessions, 0);
  assert.equal(aggregate([entries[1]], 'all', 'all', now).ratedSessions, 1);
  assert.equal(aggregate(entries, 'all', 'Outdoor', now).sessionLoad, 0.1);
});

test('hardest recorded route grades compare within each scale and route', () => {
  const climb = session(1000, 'Outdoor', '5.9');
  climb.attempts.push({ ...climb.attempts[0], grade: '5.10a', style: 'Attempt' });
  climb.attempts.push({ ...climb.attempts[0], system: 'French', grade: '6b' });
  climb.attempts.push({ ...climb.attempts[0], routeIndex: 2, grade: '5.15d' });
  assert.deepEqual(routeHardest(climb, 1), { YDS: '5.10a', French: '6b' });
  assert.deepEqual(routeHardest(climb, 2), { YDS: '5.15d' });
});
