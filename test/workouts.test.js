import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePlan, targets, validDate, localDate } from '../common/workouts.js';
import { validateProgram, validateSchedule } from '../common/program.js';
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


import { saveWorkout, readWorkout, readLibrary, libraryKey } from '../common/training.js';
import { planProgress, applyPlan, movePlan, autoSample, validPlan } from '../common/watch.js';
import { createSession, startAttempt, finishAttempt } from '../common/session.js';

function blockPlan() {
  return { exercises: ['5.7', '5.8', '5.9', '5.10a'].map((grade, index) => ({ ...legacy, grade, reps: 1, restSeconds: index + 1, offset: 0, climbSeconds: 0 })),
    rounds: 2, sets: [{ start: 2, end: 3, repeats: 3 }] };
}
const blockGrades = ['5.7', '5.8', '5.9', '5.8', '5.9', '5.8', '5.9', '5.10a'];

test('sets validate compactly, empty sets disappear and one-round targets repeat source blocks in order', () => {
  const input = blockPlan(); const before = JSON.stringify(input);
  const checked = validatePlan(input);
  assert.equal(checked.exercises.length, 4); assert.equal(checked.rounds, 2);
  assert.deepEqual(checked.sets, [{ start: 2, end: 3, repeats: 3 }]);
  assert.notEqual(checked.sets, input.sets); assert.notEqual(checked.sets[0], input.sets[0]);
  const resolved = targets(input);
  assert.deepEqual(resolved.map(step => step.grade), blockGrades);
  assert.equal(resolved[1], resolved[3]); assert.equal(resolved[1], resolved[5]);
  assert.equal(resolved[2], resolved[4]); assert.notEqual(resolved[1], input.exercises[1]);
  assert.equal(JSON.stringify(input), before);
  const { sets, ...plain } = input;
  assert.deepEqual(validatePlan({ ...plain, sets: [] }), validatePlan(plain));
  assert.deepEqual(validatePlan({ ...legacy, sets: [] }), legacy);
  assert.deepEqual(targets({ ...plain, sets: [] }), targets(plain));
  const offset = { ...input, exercises: input.exercises.map(step => ({ ...step, grade: '5.9', offset: 2 })) };
  assert.ok(targets(offset).every(step => step.grade === '5.10b'));
});

test('multiple disjoint sets and maximum expansion retain at most 8 sources and 80 one-round targets', () => {
  const input = { exercises: Array.from({ length: 8 }, (_, i) => ({ ...legacy, grade: '5.' + i, reps: 1 })), rounds: 10,
    sets: [{ start: 1, end: 2, repeats: 2 }, { start: 3, end: 4, repeats: 3 }, { start: 5, end: 6, repeats: 2 }, { start: 7, end: 8, repeats: 2 }] };
  assert.deepEqual(targets(input).map(s => s.grade), ['5.0', '5.1', '5.0', '5.1', '5.2', '5.3', '5.2', '5.3', '5.2', '5.3', '5.4', '5.5', '5.4', '5.5', '5.6', '5.7', '5.6', '5.7']);
  input.sets = [{ start: 1, end: 8, repeats: 10 }];
  assert.equal(validatePlan(input).exercises.length, 8); assert.equal(targets(input).length, 80);
  const s = createSession('Indoor', 0); s.plan = input; s.planStartedAt = 0;
  assert.equal(planProgress(s, 0).goal, 800);
});

test('sets reject malformed ambiguous overlapping unsorted and out-of-bounds definitions', () => {
  const set = { start: 2, end: 3, repeats: 3 };
  for (const sets of [null, {}, 2, '2–3', [null], [[]], Array(1), [new Date()], [Object.create(set)],
    [{ ...set, extra: true }], [{ end: 3, repeats: 3 }], [{ start: 2, repeats: 3 }], [{ start: 2, end: 3 }],
    ...[0, -1, 4, 5, 1.5, '2', null].map(start => [{ ...set, start }]),
    ...[1, 2, 5, 3.5, '3', null].map(end => [{ ...set, end }]),
    ...[0, 1, 11, 2.5, '3', null, Infinity].map(repeats => [{ ...set, repeats }]),
    [set, set], [{ start: 1, end: 3, repeats: 2 }, { start: 3, end: 4, repeats: 2 }],
    [{ start: 3, end: 4, repeats: 2 }, { start: 1, end: 2, repeats: 2 }],
    [{ start: 1, end: 4, repeats: 2 }, set], Array(5).fill(set)]) {
    assert.throws(() => validatePlan({ ...blockPlan(), sets }));
  }
  assert.throws(() => validatePlan({ ...legacy, sets: [set] }), /Sets require/);
  assert.throws(() => validatePlan({ exercises: [legacy], sets: [{ start: 1, end: 2, repeats: 2 }] }));
});

test('sets survive default named-library and dated-copy validation without expanding storage', () => {
  const store = storage(); const plan = blockPlan(); const checked = validatePlan(plan);
  store.setItem(planKey, JSON.stringify(plan));
  assert.deepEqual(readDefaultPlan(store), checked);
  saveWorkout(store, 'Circuit', plan);
  schedulePlan(store, ['2026-12-18'], plan);
  plan.sets[0].repeats = 2; plan.exercises[1].grade = '5.15d';
  assert.deepEqual(readWorkout(store, 'Circuit'), checked);
  assert.deepEqual(readLibrary(store)[0].plan, checked);
  assert.deepEqual(readCalendar(store)['2026-12-18'], checked);
  assert.deepEqual(readPlan(store, new Date(2026, 11, 18, 12).getTime()), checked);
  assert.equal(JSON.parse(store.getItem(libraryKey))[0].plan.exercises.length, 4);
  const library = store.getItem(libraryKey); const calendar = store.getItem(calendarKey);
  const invalid = { ...checked, sets: [{ start: 2, end: 2, repeats: 2 }] };
  assert.throws(() => saveWorkout(store, 'Invalid', invalid));
  assert.throws(() => schedulePlan(store, ['2026-12-19'], invalid));
  assert.equal(store.getItem(libraryKey), library); assert.equal(store.getItem(calendarKey), calendar);
});

test('real attempts advance repeated blocks and whole rounds with unchanged grades rest and recovery', () => {
  let s = createSession('Indoor', 0); s.plan = blockPlan(); s.planStartedAt = 0;
  let now = 1000;
  assert.equal(validPlan(s.plan, 'Indoor'), true);
  for (let i = 0; i < 16; i += 1) {
    const progress = applyPlan(s, now);
    assert.equal(progress.done, i); assert.equal(progress.goal, 16);
    assert.equal(progress.round, Math.floor(i / 8) + 1); assert.equal(progress.step, i % 8 + 1);
    assert.equal(progress.target.grade, blockGrades[i % 8]);
    startAttempt(s, now, { discipline: progress.target.discipline, system: s.system, grade: s.grade });
    finishAttempt(s, now + 1000, { style: 'Attempt' });
    const after = planProgress(s, now + 1000);
    assert.equal(after.done, i + 1);
    assert.equal(after.remaining, progress.target.restSeconds * 1000);
    now += 1000 + progress.target.restSeconds * 1000;
    assert.equal(planProgress(s, now).remaining, 0);
    if (i === 4 || i === 7) s = JSON.parse(JSON.stringify(s));
  }
  assert.equal(planProgress(s, now).complete, true);
  assert.deepEqual(s.attempts.map(a => a.grade), [...blockGrades, ...blockGrades]);
  assert.equal(s.plan.exercises.length, 4); assert.equal(s.plan.sets[0].repeats, 3);
});

test('auto and manual skip traverse repeated-block and round boundaries without fabricating attempts', () => {
  const s = createSession('Indoor', 0); s.plan = blockPlan(); s.planStartedAt = 0;
  assert.equal(movePlan(s, 100, 'next'), true);
  assert.equal(planProgress(s, 101).target.grade, '5.8');
  assert.equal(s.attempts.length, 0);
  startAttempt(s, 200, { discipline: 'lead', system: 'YDS', grade: '5.8' }); finishAttempt(s, 1200);
  assert.equal(planProgress(s, 1200).target.grade, '5.9');
  assert.equal(movePlan(s, 1300, 'next'), true);
  assert.equal(planProgress(s, 1300).target.grade, '5.8');
  assert.equal(movePlan(s, 1400, 'toggle'), true);
  startAttempt(s, 1500, { discipline: 'lead', system: 'YDS', grade: '5.8' }); finishAttempt(s, 2500);
  assert.equal(planProgress(s, 2500).awaiting, true);
  assert.equal(planProgress(s, 2500).done, 3);
  assert.equal(movePlan(s, 2600, 'next'), true);
  assert.equal(planProgress(s, 2600).target.grade, '5.9');
  assert.equal(planProgress(s, 2600).remaining, 1900);
  for (let at = 2700; planProgress(s, at).done < 8; at += 100) assert.equal(movePlan(s, at, 'next'), true);
  assert.equal(planProgress(s, 3200).round, 2); assert.equal(planProgress(s, 3200).target.grade, '5.7');
  assert.equal(s.attempts.length, 2);
  assert.equal(movePlan(s, 3300, 'back'), true); assert.equal(planProgress(s, 3300).target.grade, '5.10a');
  assert.equal(movePlan(s, 3400, 'undo'), true); assert.equal(planProgress(s, 3400).round, 2);
});

test('repeated open and any-grade steps retain matching rules and canonical offsets', () => {
  const plan = { exercises: [
    { ...legacy, reps: 1, grade: '5.9', offset: 2, climbSeconds: 2 },
    { ...legacy, open: true, grade: '5.9', offset: 2, restSeconds: 0 }
  ], rounds: 1, sets: [{ start: 1, end: 2, repeats: 2 }] };
  const s = createSession('Indoor', 0); s.plan = plan; s.planStartedAt = 0; s.auto = true;
  assert.deepEqual(targets(plan).map(t => t.grade), ['5.10b', '5.10b', '5.10b', '5.10b']);
  startAttempt(s, 100, { discipline: 'lead', system: 'YDS', grade: '5.10a' }); finishAttempt(s, 3100);
  assert.equal(planProgress(s, 3100).done, 0);
  startAttempt(s, 3200, { discipline: 'lead', system: 'YDS', grade: '5.10b' }); finishAttempt(s, 4200);
  assert.equal(planProgress(s, 4200).done, 0);
  startAttempt(s, 4300, { discipline: 'lead', system: 'YDS', grade: '5.10b' }); finishAttempt(s, 6300);
  assert.equal(planProgress(s, 6300).done, 1); assert.equal(planProgress(s, 6300).target.open, true);
  let called = false;
  autoSample(s, {}, 6400, 100, () => { called = true; return {}; }); assert.equal(called, false);
  startAttempt(s, 6500, { discipline: 'lead', system: 'YDS', grade: '5.5' }); s.current.auto = true; finishAttempt(s, 6600);
  assert.equal(planProgress(s, 6600).done, 1);
  startAttempt(s, 6700, { discipline: 'lead', system: 'French', grade: '6a' }); finishAttempt(s, 6800);
  assert.equal(planProgress(s, 6800).done, 2);
  assert.equal(planProgress(s, 6800).target.climbSeconds, 2);
  startAttempt(s, 6900, { discipline: 'lead', system: 'YDS', grade: '5.10b' }); finishAttempt(s, 8900);
  assert.equal(planProgress(s, 8900).done, 3);
  startAttempt(s, 9000, { discipline: 'lead', system: 'YDS', grade: '5.5' }); finishAttempt(s, 9100);
  assert.equal(planProgress(s, 9100).complete, true);
});

test('descriptions survive climbing and Hangboard plans while Hangboard scheduling is rejected', () => {
  const hang = { discipline: 'hangboard', name: 'Edge', climbSeconds: 7, restSeconds: 3, reps: 2 };
  for (const base of [blockPlan(), { exercises: [hang, { ...hang, name: 'Jug' }], rounds: 2,
    sets: [{ start: 1, end: 2, repeats: 2 }] }]) {
    const plan = { ...base, description: '  Warm up slowly\r\nKeep it controlled  ' };
    const original = JSON.stringify(plan), checked = validatePlan(plan);
    assert.equal(checked.description, 'Warm up slowly\r\nKeep it controlled');
    assert.deepEqual(validatePlan(JSON.parse(JSON.stringify(checked))), checked);
    assert.deepEqual(targets(plan), targets(base));
    const store = storage(); store.setItem(planKey, JSON.stringify(plan));
    assert.deepEqual(readDefaultPlan(store), checked);
    saveWorkout(store, 'Described', plan);
    assert.deepEqual(readWorkout(store, 'Described'), checked);
    if (base.exercises?.[0]?.discipline === 'hangboard') {
      assert.throws(() => schedulePlan(store, ['2026-12-18'], plan), /Hangboard/);
      assert.deepEqual(readCalendar(store), {});
    } else {
      schedulePlan(store, ['2026-12-18'], plan);
      assert.deepEqual(readCalendar(store)['2026-12-18'], checked);
    }
    const days = [{ name: 'Practice', plan }, ...Array(6).fill(null)];
    const program = validateProgram({ name: 'Week', weeks: [{ days }] });
    assert.deepEqual(program.weeks[0].days[0].plan, checked);
    const schedule = validateSchedule({ start: '2026-12-18', days: [...days, ...Array(7).fill(null)] });
    assert.deepEqual(schedule.days[0].plan, checked);
    checked.exercises[0].reps = 99;
    assert.equal(JSON.stringify(plan), original);
  }
});

test('description limits use trimmed UTF16 and reject raw controls while legacy plans stay unchanged', () => {
  const plan = { exercises: [exercise], rounds: 1 };
  for (const description of ['', ' \r\n ', undefined]) assert.deepEqual(validatePlan({ ...plan, description }), validatePlan(plan));
  for (const description of ['x'.repeat(240), '🪨'.repeat(120)]) {
    assert.equal(validatePlan({ ...plan, description: ' ' + description + ' ' }).description, description);
  }
  const invalid = [null, 1, {}, [], false, 'x'.repeat(241), '🪨'.repeat(121)];
  for (let code = 0; code <= 32; code++) if (code !== 10 && code !== 13 && code !== 32) invalid.push(String.fromCharCode(code) + 'Text');
  invalid.push('Text' + String.fromCharCode(127));
  for (const description of invalid) assert.throws(() => validatePlan({ ...plan, description }), /Description/);
  assert.deepEqual(validatePlan({ ...legacy, description: 'ignored legacy extension' }), legacy);
  assert.equal('description' in validatePlan(plan), false);
});
