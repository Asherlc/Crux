import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePlan, targets } from '../common/workouts.js';
import { hangProgress, hangIntervals } from '../common/hangboard.js';
import { validPlan, planProgress } from '../common/watch.js';
import { createSession, startAttempt, pauseSession, resumeSession, finishSession, serializeSession, restoreSession } from '../common/session.js';
import { saveWorkout, readWorkout } from '../common/training.js';
import { readDefaultPlan, readPlan, schedulePlan, planKey } from '../common/companion.js';

const first = { discipline: 'hangboard', name: ' Half crimp ', climbSeconds: 10, restSeconds: 5, reps: 2, category: 'Training' };
const second = { discipline: 'hangboard', name: 'Open hand', climbSeconds: 6, restSeconds: 0, reps: 1 };
const plan = { exercises: [first, second], rounds: 2 };

function sessionFor(value = plan) {
  return { ...createSession('Hangboard', 0, { discipline: 'hangboard' }), plan: value };
}

test('Hangboard plans validate names, timing, categories, rounds, and the 500-hold limit', () => {
  const checked = validatePlan(plan);
  assert.deepEqual(checked.exercises[0], { discipline: 'hangboard', name: 'Half crimp', climbSeconds: 10, restSeconds: 5, reps: 2, category: 'Training' });
  assert.equal(targets(plan).length, 2);
  assert.equal(validPlan(plan, 'Hangboard'), true);
  assert.equal(validPlan(plan, 'Indoor'), false);
  assert.equal(validPlan({ exercises: [{ ...first, discipline: 'lead', system: 'YDS', grade: '5.9' }] }, 'Hangboard'), false);
  assert.equal(validPlan({ exercises: [{ ...first, discipline: 'hangboard' }] }, 'Boulder'), false);
  assert.equal(planProgress(sessionFor(), 1000), null);
  assert.equal(hangProgress(sessionFor({ discipline: 'lead', system: 'YDS', grade: '5.9', reps: 1, restSeconds: 0 }), 0), null);
  assert.equal(hangProgress({ ...sessionFor(), plan: { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 1, restSeconds: 0 } }, 0), null);
  assert.throws(() => hangIntervals({ discipline: 'lead', system: 'YDS', grade: '5.9', reps: 1, restSeconds: 0 }));
  assert.throws(() => hangIntervals({ exercises: [{ ...first, discipline: 'lead', system: 'YDS', grade: '5.9' }] }));

  for (const invalid of [
    { ...first, name: '' }, { ...first, name: '   ' }, { ...first, name: 'x'.repeat(25) },
    { ...first, climbSeconds: 0 }, { ...first, climbSeconds: 3601 }, { ...first, restSeconds: -1 },
    { ...first, restSeconds: 901 }, { ...first, reps: 0 }, { ...first, reps: 100 },
    { ...first, climbSeconds: 1.5 }, { ...first, category: 'Other' },
    { ...first, system: 'YDS' }, { ...first, grade: '5.9' }, { ...first, offset: 1 },
    { ...first, name: 'Half\u0000crimp' }, { ...first, name: 'Half\ncrimp' }, { ...first, name: 'Half\u007fcrimp' },
  ]) assert.throws(() => validatePlan({ exercises: [invalid] }));
  assert.throws(() => validatePlan({ exercises: [{ ...first }, { discipline: 'boulder', system: 'V', grade: 'V2', reps: 1, restSeconds: 0 }] }));
  assert.throws(() => validatePlan({ exercises: [first], rounds: 11 }));
  assert.throws(() => validatePlan({ exercises: [{ ...first, reps: 51 }], rounds: 10 }));
  assert.doesNotThrow(() => validatePlan({ exercises: [{ ...first, reps: 50 }], rounds: 10 }));
});

test('zero-length resume clears pause state without recording an invalid interval', () => {
  const session = createSession('Boulder', 0);
  startAttempt(session, 100);
  pauseSession(session, 200);
  resumeSession(session, 200);
  assert.equal(session.phase, 'climb');
  assert.equal(session.phaseStartedAt, 100);
  assert.equal(session.pausedAt, null);
  assert.equal(Object.hasOwn(session, 'pausedPhase'), false);
  assert.equal(session.pausedMs, 0);
  assert.equal(session.current.pausedMs, 0);
  assert.equal(Object.hasOwn(session, 'pauses'), false);

  pauseSession(session, 300);
  resumeSession(session, 500);
  assert.deepEqual(session.pauses, [[300, 500]]);
  assert.equal(session.pausedMs, 200);
  assert.equal(session.current.pausedMs, 200);
  assert.equal(session.phaseStartedAt, 300);
});

test('sparse plans and sets reject while set repeats stay compact and within the hold cap', () => {
  const sparse = [first, , second];
  assert.throws(() => validatePlan({ exercises: sparse }));
  assert.throws(() => validatePlan({ exercises: Array(2) }));
  assert.throws(() => validatePlan({ exercises: [first, second], sets: [ , ] }));
  const repeated = { exercises: [first, second], sets: [{ start: 1, end: 2, repeats: 2 }], rounds: 1 };
  assert.equal(targets(repeated).length, 4);
  assert.deepEqual(targets(repeated).map(value => value.name), ['Half crimp', 'Open hand', 'Half crimp', 'Open hand']);
  assert.throws(() => validatePlan({ exercises: [{ ...first, reps: 50 }, second], sets: [{ start: 1, end: 2, repeats: 2 }], rounds: 5 }));
});

test('progress honors ready, exact hang/rest boundaries, partial hold time and completion identity', () => {
  const session = sessionFor();
  assert.equal(session.mode, 'Hangboard');
  assert.equal(session.discipline, 'hangboard');
  assert.equal(session.grade, null);
  assert.equal(session.attempts.length, 0);
  const at = ms => hangProgress(session, ms);
  assert.deepEqual([at(0).stage, at(4999).stage, at(4999).remainingMs], ['Ready', 'Ready', 1]);
  assert.deepEqual([at(5000).stage, at(5000).round, at(5000).step, at(5000).rep, at(5000).remainingMs], ['Hang', 1, 1, 1, 10000]);
  assert.equal(at(7000).hangMs, 2000);
  assert.deepEqual([at(14999).stage, at(14999).done, at(14999).hangMs], ['Hang', 0, 9999]);
  assert.deepEqual([at(15000).stage, at(15000).target.name, at(15000).done, at(15000).remainingMs], ['Rest', 'Half crimp', 1, 5000]);
  assert.deepEqual([at(20000).stage, at(20000).rep, at(20000).done], ['Hang', 2, 1]);
  assert.deepEqual([at(30000).stage, at(30000).target.name, at(30000).step, at(30000).done], ['Rest', 'Open hand', 2, 2]);
  assert.deepEqual([at(35000).stage, at(35000).target.name, at(35000).round], ['Hang', 'Open hand', 1]);
  const done = at(77000);
  assert.deepEqual([done.stage, done.target.name, done.round, done.step, done.rep, done.done, done.goal, done.hangMs, done.totalMs],
    ['Complete', 'Open hand', 2, 2, 1, 6, 6, 52000, 77000]);
  assert.equal(session.attempts.length, 0);
});

test('zero rests move directly to the next hold and final hold has no trailing rest', () => {
  const one = { exercises: [{ discipline: 'hangboard', name: 'Pinch', climbSeconds: 3, restSeconds: 0, reps: 2 }] };
  const session = sessionFor(one);
  assert.equal(hangProgress(session, 8000).stage, 'Hang');
  assert.deepEqual([hangProgress(session, 8000).rep, hangProgress(session, 8000).remainingMs], [2, 3000]);
  const complete = hangProgress(session, 11000);
  assert.deepEqual([complete.stage, complete.totalMs, complete.remainingMs, complete.rep], ['Complete', 11000, 0, 2]);
});

test('interval export shares timing, expands sets and rounds, and leaves ready/rest as gaps', () => {
  const repeated = { exercises: [
    { discipline: 'hangboard', name: 'A', climbSeconds: 2, restSeconds: 3, reps: 1 },
    { discipline: 'hangboard', name: 'B', climbSeconds: 4, restSeconds: 5, reps: 1 },
    { discipline: 'hangboard', name: 'C', climbSeconds: 1, restSeconds: 0, reps: 1 },
  ], sets: [{ start: 1, end: 2, repeats: 2 }], rounds: 2 };
  const intervals = hangIntervals(repeated);
  assert.equal(intervals.length, 10);
  assert.deepEqual(intervals.slice(0, 5).map(row => [row.startMs, row.endMs, row.target.name, row.round, row.step, row.rep]), [
    [5000, 7000, 'A', 1, 1, 1], [10000, 14000, 'B', 1, 2, 1], [19000, 21000, 'A', 1, 3, 1],
    [24000, 28000, 'B', 1, 4, 1], [33000, 34000, 'C', 1, 5, 1],
  ]);
  assert.deepEqual([intervals[5].startMs, intervals[5].target.name, intervals[5].round], [34000, 'A', 2]);
  const progress = hangProgress(sessionFor(repeated), 25000);
  assert.deepEqual([progress.stage, progress.target.name, progress.round, progress.step, progress.done], ['Hang', 'B', 1, 4, 3]);
});

test('paused and recovered Hangboard sessions freeze elapsed time and finish at finishedAt', () => {
  const session = sessionFor({ exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 5, reps: 2 }] });
  pauseSession(session, 8000);
  const paused = hangProgress(session, 50000);
  assert.deepEqual([paused.stage, paused.elapsedMs, paused.hangMs, paused.remainingMs], ['Hang', 8000, 3000, 7000]);
  const recovered = restoreSession(serializeSession(session));
  assert.equal(hangProgress(recovered, 90000).elapsedMs, 8000);
  resumeSession(recovered, 100000);
  assert.equal(hangProgress(recovered, 101000).hangMs, 4000);
  finishSession(recovered, 103000);
  assert.equal(hangProgress(recovered, 200000).elapsedMs, 11000);
  assert.equal(hangProgress({ ...recovered, pausedMs: NaN }, 200000), null);
  assert.equal(hangProgress(recovered, NaN), null);
});

test('validated Hangboard plans remain readable as named/default but cannot become scheduled targets', () => {
  const map = new Map();
  const storage = { getItem: key => map.get(key) || null, setItem: (key, value) => map.set(key, value) };
  saveWorkout(storage, 'Hang strength', plan);
  assert.deepEqual(readWorkout(storage, 'Hang strength'), validatePlan(plan));
  storage.setItem(planKey, JSON.stringify(plan));
  assert.deepEqual(readDefaultPlan(storage), validatePlan(plan));
  assert.throws(() => schedulePlan(storage, ['2026-12-18'], plan), /Hangboard/);
  assert.equal(readPlan(storage, new Date(2026, 11, 18, 12).getTime()), null);
});
