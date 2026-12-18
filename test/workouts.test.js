import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePlan, targets, validDate, localDate } from '../common/workouts.js';
import { validatePlan as companionValidate, readPlan, readDefaultPlan, schedulePlan, readCalendar, clearScheduledPlan, planKey, calendarKey } from '../common/companion.js';

const legacy = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 5, restSeconds: 120 };
const exercise = { ...legacy, offset: 2, climbSeconds: 30 };

test('expanded categories and any-grade/open flags normalize and survive target resolution', () => {
  const plan = { exercises: [
    { ...exercise, category: 'Warm up', anyGrade: true },
    { ...exercise, category: 'Training', open: true, anyGrade: false, reps: 9, climbSeconds: 100 },
    { ...exercise, category: 'Cool down', open: false, anyGrade: false },
  ], rounds: 2 };
  const checked = validatePlan(plan);
  assert.equal(checked.exercises[1].reps, 1);
  assert.equal(checked.exercises[1].climbSeconds, 0);
  assert.equal(checked.exercises[1].anyGrade, true);
  assert.equal(checked.exercises[1].grade, '5.9');
  assert.deepEqual(targets(plan)[1], { ...checked.exercises[1], grade: '5.10b' });
  assert.equal(targets(plan)[0].category, 'Warm up');
  assert.equal(targets(plan)[2].open, false);
  assert.equal(Object.hasOwn(validatePlan({ exercises: [exercise], rounds: 1 }).exercises[0], 'open'), false);
  for (const changes of [{ category: 'Other' }, { category: null }, { anyGrade: 1 }, { open: 'yes' }]) assert.throws(() => validatePlan({ exercises: [{ ...exercise, ...changes }], rounds: 1 }));
  assert.deepEqual(validatePlan({ ...legacy, open: true, anyGrade: true, category: 'Warm up' }), legacy);
});
function storage() {
  const map = new Map();
  return { getItem: key => map.get(key), setItem: (key, value) => map.set(key, value) };
}

test('legacy validation and default reads preserve exact representation', () => {
  assert.equal(companionValidate, validatePlan);
  assert.deepEqual(validatePlan({ ...legacy, extra: true }), legacy);
  const store = storage();
  assert.equal(readPlan(store), null);
  store.setItem(planKey, JSON.stringify(legacy));
  assert.deepEqual(readPlan(store), legacy);
  assert.deepEqual(targets(legacy), [{ ...legacy, offset: 0, climbSeconds: 0 }]);
});

test('new plans normalize fields without shifting reference grades or expanding repetitions', () => {
  const input = { exercises: [exercise, { ...legacy, discipline: 'boulder', system: 'V', grade: 'V2' }], rounds: 10 };
  const validated = validatePlan(input);
  assert.equal(validated.exercises[0].grade, '5.9');
  assert.deepEqual(validated.exercises[1], { discipline: 'boulder', system: 'V', grade: 'V2', reps: 5, restSeconds: 120, climbSeconds: 0, offset: 0 });
  assert.equal(validated.rounds, 10);
  assert.equal(targets(input).length, 2);
  assert.equal(targets(input)[0].grade, '5.10b');
  assert.equal(targets(input)[0].offset, 2);
  assert.equal(input.exercises[0].grade, '5.9');
  assert.equal(validatePlan({ exercises: [legacy] }).rounds, 1);
  assert.equal(targets({ exercises: [{ ...exercise, grade: '5.0', offset: -10 }], rounds: 1 })[0].grade, '5.0');
  assert.equal(targets({ exercises: [{ ...exercise, grade: '5.15d', offset: 10 }], rounds: 1 })[0].grade, '5.15d');
});

test('exercise, round, grade, offset and timing bounds reject invalid plans', () => {
  for (const exercises of [[], null, Array.from({ length: 9 }, () => exercise)]) assert.throws(() => validatePlan({ exercises, rounds: 1 }));
  for (const rounds of [0, 11, 1.5, '2', null]) assert.throws(() => validatePlan({ exercises: [exercise], rounds }));
  for (const changes of [{ offset: -11 }, { offset: 11 }, { offset: 0.5 }, { offset: null }, { climbSeconds: -1 }, { climbSeconds: 3601 }, { climbSeconds: 1.5 }, { reps: 0 }, { restSeconds: 901 }, { grade: 'wrong' }, { system: 'V' }, { discipline: 'rock' }]) assert.throws(() => validatePlan({ exercises: [{ ...exercise, ...changes }], rounds: 1 }));
  assert.doesNotThrow(() => validatePlan({ exercises: Array.from({ length: 8 }, () => ({ ...exercise, offset: -10, climbSeconds: 3600 })), rounds: 10 }));
});

test('calendar validates actual ISO local dates including leap years', () => {
  for (const value of ['2024-02-29', '2026-12-18', '2026-03-08', '2026-11-01']) assert.equal(validDate(value), true);
  for (const value of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-00-01', '2026-01-00', '2026-1-1', '2026-12-18T00:00:00Z', '', null, '0000-01-01']) assert.equal(validDate(value), false);
  assert.equal(localDate(new Date(2026, 11, 18, 23, 59).getTime()), '2026-12-18');
});

test('scheduled copies override only their local date, switch at midnight and clear to default', () => {
  const store = storage();
  store.setItem(planKey, JSON.stringify(legacy));
  const scheduled = { exercises: [exercise], rounds: 2 };
  schedulePlan(store, ['2026-12-18', '2026-12-20'], scheduled);
  scheduled.exercises[0].grade = '5.15d';
  const late = new Date(2026, 11, 18, 23, 59).getTime();
  assert.equal(readPlan(store, late).exercises[0].grade, '5.9');
  assert.deepEqual(readPlan(store, new Date(2026, 11, 19, 0, 0).getTime()), legacy);
  store.setItem(planKey, JSON.stringify({ ...legacy, grade: '5.8' }));
  assert.equal(readPlan(store, late).exercises[0].grade, '5.9');
  assert.equal(readDefaultPlan(store).grade, '5.8');
  clearScheduledPlan(store, '2026-12-18');
  assert.equal(readPlan(store, late).grade, '5.8');
  clearScheduledPlan(store, '2026-12-18');
  store.setItem(planKey, 'null');
  assert.equal(readPlan(store, late), null);
  assert.equal(readPlan(store, new Date(2026, 11, 20, 12).getTime()).rounds, 2);
});

test('calendar caps unique dates atomically and rejects malformed saved dates', () => {
  const store = storage();
  const dates = Array.from({ length: 16 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
  schedulePlan(store, dates, legacy);
  assert.equal(Object.keys(readCalendar(store)).length, 16);
  schedulePlan(store, [dates[0], dates[0]], legacy);
  assert.throws(() => schedulePlan(store, ['2026-12-17'], legacy), /16/);
  assert.throws(() => schedulePlan(store, ['2026-02-30'], legacy));
  assert.throws(() => clearScheduledPlan(store, 'bad'));
  assert.equal(Object.keys(readCalendar(store)).length, 16);
  clearScheduledPlan(store, dates[0]);
  schedulePlan(store, ['2026-12-17'], legacy);
  assert.equal(Object.keys(readCalendar(store)).length, 16);
  store.setItem(calendarKey, JSON.stringify({ '2026-02-30': legacy }));
  assert.throws(() => readCalendar(store));
});
