import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProgram, validateSchedule, shiftDay, dayIndex } from '../common/program.js';
import { validatePlan, targets } from '../common/workouts.js';
const step = grade => ({ discipline: 'lead', system: 'YDS', grade, reps: 2, restSeconds: 60 });
const plan = () => ({ exercises: [step('5.9'), step('5.10a')], rounds: 2, sets: [{ start: 1, end: 2, repeats: 3 }] });
const program = () => ({ name: '  Spring block  ', description: '  Train\nRest\r\nRepeat  ',
  weeks: [{ goal: '  Build consistency  ', days: [null, { name: '  Endurance  ', plan: plan() }, { name: 'Rest' }, null, null, null, null] }] });
const schedule = () => ({ start: '2028-02-28', days: Array(14).fill(null) });

test('program object and bare JSON canonicalize plans and strings into independent snapshots', () => {
  const input = program(), before = JSON.stringify(input);
  const clean = validateProgram(input);
  assert.deepEqual(Object.keys(clean), ['name', 'description', 'weeks']);
  assert.equal(clean.name, 'Spring block'); assert.equal(clean.description, 'Train\nRest\r\nRepeat');
  assert.equal(clean.weeks[0].goal, 'Build consistency'); assert.equal(clean.weeks[0].days[1].name, 'Endurance');
  assert.deepEqual(clean.weeks[0].days[1].plan, validatePlan(plan()));
  assert.equal(targets(clean.weeks[0].days[1].plan).length, 6);
  assert.deepEqual(validateProgram(JSON.stringify(clean)), clean);
  clean.weeks[0].days[1].plan.exercises[0].grade = '5.12a'; clean.weeks[0].days[1].plan.sets[0].repeats = 4;
  clean.weeks[0].days[2].name = 'Changed'; assert.equal(JSON.stringify(input), before);
});

test('draft weeks, omitted optional text and maximum 16 weeks remain usable', () => {
  const clean = validateProgram({ name: 'Draft', weeks: Array.from({ length: 16 }, () => ({ days: Array(7).fill(null) })) });
  assert.equal(clean.description, ''); assert.equal(clean.weeks.length, 16);
  assert.ok(clean.weeks.every(week => week.goal === '' && week.days.length === 7 && week.days.every(day => day === null)));
  const input = program(); input.name = 'x'.repeat(40); input.description = 'x'.repeat(240); input.weeks[0].goal = 'x'.repeat(80);
  input.weeks[0].days[2].name = 'x'.repeat(40); assert.ok(validateProgram(input));
});

test('all workout types use existing validation and no extra private metadata is retained', () => {
  const input = program(); input.weeks[0].days[1].plan.privateNotes = 'Private';
  input.weeks[0].days[1].plan.exercises[0].privatePoint = { lat: 40, lon: 10 };
  input.weeks[0].days[3] = { name: 'Simple', plan: step('5.8') };
  input.weeks[0].days[4] = { name: 'Open', plan: { exercises: [{ ...step('5.9'), open: true, reps: 99 }], rounds: 1 } };
  input.weeks[0].days[5] = { name: 'Hangboard', plan: { exercises: [{ discipline: 'hangboard', name: '  Edge  ', climbSeconds: 7, restSeconds: 20, reps: 3 }], rounds: 2 } };
  const clean = validateProgram(input);
  assert.equal(JSON.stringify(clean).includes('Private'), false); assert.equal(JSON.stringify(clean).includes('privatePoint'), false);
  assert.equal(clean.weeks[0].days[4].plan.exercises[0].reps, 1);
  assert.equal(clean.weeks[0].days[5].plan.exercises[0].name, 'Edge');
});

test('program rejects malformed, unknown, inherited, sparse and controlled fields', () => {
  for (const value of [null, [], {}, 'bad JSON', '{"program":{}}', { ...program(), extra: true },
    Object.create(program()), { ...program(), name: '' }, { ...program(), name: 'x'.repeat(41) },
    { ...program(), description: 'x'.repeat(241) }, { ...program(), name: 'bad\nname' },
    { ...program(), description: 'bad\ttext' }, { ...program(), weeks: [] },
    { ...program(), weeks: Array(17).fill(program().weeks[0]) }, { ...program(), weeks: new Array(1) },
    { ...program(), weeks: [{ ...program().weeks[0], private: true }] },
    { ...program(), weeks: [{ goal: 'bad\x7f', days: Array(7).fill(null) }] },
    { ...program(), weeks: [{ days: Array(6).fill(null) }] }, { ...program(), weeks: [{ days: new Array(7) }] }]) assert.throws(() => validateProgram(value));
  for (const invalid of [undefined, false, [], {}, { name: 'Rest', plan: null }, { name: 'Rest', goal: '' },
    { name: 'Rest', note: 'private' }, { name: 'bad\x00' }, Object.create({ name: 'Inherited' })]) {
    const input = program(); input.weeks[0].days[0] = invalid;
    assert.throws(() => validateProgram(input));
  }
});

test('bad grades, sets, mixed workout types and sparse exercises are rejected by validatePlan', () => {
  for (const invalid of [
    { exercises: [step('5.16a')] }, { exercises: [step('5.9')], sets: [{ start: 1, end: 2, repeats: 2 }] },
    { ...plan(), sets: [{ start: 1, end: 2, repeats: 1 }] },
    { ...plan(), sets: [{ start: 1, end: 2, repeats: 2 }, { start: 1, end: 2, repeats: 2 }] },
    { exercises: new Array(1) }, { exercises: [step('5.9'), { discipline: 'hangboard', name: 'Edge', climbSeconds: 7, restSeconds: 20, reps: 3 }] }
  ]) { const input = program(); input.weeks[0].days[1].plan = invalid; assert.throws(() => validateProgram(input)); }
});

test('size guard counts UTF8 JSON before parsing or projecting unused plan metadata', () => {
  assert.throws(() => validateProgram(' '.repeat(512 * 1024 + 1)), /512 KiB/);
  const input = program(); input.weeks[0].days[1].plan.extra = '界'.repeat(180000);
  assert.throws(() => validateProgram(input), /512 KiB/);
  assert.throws(() => validateProgram(JSON.stringify(input)), /512 KiB/);
  const small = program(); small.weeks[0].days[1].plan.extra = 'x'.repeat(500000);
  assert.ok(validateProgram(small));
  const hugeSchedule = schedule(); hugeSchedule.days[0] = { name: 'Workout', plan: { ...plan(), extra: 'x'.repeat(512 * 1024) } };
  assert.throws(() => validateSchedule(hugeSchedule), /512 KiB/);
});

test('14-day schedules distinguish open, one-off, program workout and program rest', () => {
  const input = schedule();
  input.days[0] = { name: '  One-off  ', plan: plan() };
  input.days[1] = { name: ' Rest ' };
  input.days[2] = { name: 'Block rest', week: 16, goal: '  Recover  ' };
  input.days[3] = { name: 'Block training', plan: plan(), week: 1, goal: '' };
  const before = JSON.stringify(input), clean = validateSchedule(input);
  assert.equal(clean.start, '2028-02-28'); assert.equal(clean.days.length, 14);
  assert.equal(clean.days[0].name, 'One-off'); assert.equal('week' in clean.days[0], false);
  assert.equal('plan' in clean.days[1], false); assert.equal(clean.days[2].goal, 'Recover');
  assert.deepEqual(clean.days[3].plan, validatePlan(plan()));
  clean.days[0].plan.sets[0].repeats = 4; clean.days[2].name = 'Other';
  assert.equal(JSON.stringify(input), before);
  assert.equal(Object.keys(validateSchedule(schedule())).join(','), 'start,days');
  assert.equal(validateSchedule({ ...schedule(), start: '9999-12-18' }).start, '9999-12-18');
});

test('schedules reject wrappers, wrong lengths, dates, sparse slots and incomplete program annotations', () => {
  for (const input of [JSON.stringify(schedule()), null, [], {}, { ...schedule(), default: plan() },
    { ...schedule(), start: '2027-02-29' }, { ...schedule(), start: '2028-2-28' }, { ...schedule(), start: '9999-12-31' },
    { ...schedule(), start: '9999-12-19' },
    { ...schedule(), days: Array(13).fill(null) }, { ...schedule(), days: Array(15).fill(null) },
    { ...schedule(), days: new Array(14) }]) assert.throws(() => validateSchedule(input));
  for (const invalid of [{ name: 'Day', week: 1 }, { name: 'Day', goal: '' }, { name: 'Day', week: 0, goal: '' },
    { name: 'Day', week: 17, goal: '' }, { name: 'Day', week: '1', goal: '' },
    { name: 'Day', week: 1, goal: 'x'.repeat(81) }, { name: 'Day', date: '2028-02-28' },
    { name: 'Day', plan: { ...step('5.9'), grade: 'bad' } }]) {
    const input = schedule(); input.days[0] = invalid; assert.throws(() => validateSchedule(input));
  }
});

test('calendar helpers handle leap years, signed day indices and bounded ISO years', () => {
  assert.equal(shiftDay('2028-02-28', 1), '2028-02-29'); assert.equal(shiftDay('2028-02-28', 2), '2028-03-01');
  assert.equal(shiftDay('2027-03-01', -1), '2027-02-28'); assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDay('0001-01-01', 0), '0001-01-01'); assert.equal(shiftDay('0099-12-31', 1), '0100-01-01');
  assert.equal(dayIndex('2028-02-28', '2028-03-01'), 2); assert.equal(dayIndex('2028-03-01', '2028-02-28'), -2);
  assert.equal(dayIndex('2028-02-29', '2028-02-29'), 0);
  for (const date of ['2027-02-29', '2028-02-30', '0000-01-01', '10000-01-01', '2028-1-01', null]) {
    assert.throws(() => shiftDay(date, 1)); assert.throws(() => dayIndex('2028-01-01', date));
  }
  for (const days of [1.5, NaN, Infinity, '1', Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => shiftDay('2028-01-01', days));
  assert.throws(() => shiftDay('0001-01-01', -1)); assert.throws(() => shiftDay('9999-12-31', 1));
});

test('day arithmetic stays calendar-based across spring and autumn DST changes', () => {
  const previous = process.env.TZ; process.env.TZ = 'America/New_York';
  try {
    assert.equal(new Date('2027-03-15T00:00:00').getTime() - new Date('2027-03-14T00:00:00').getTime(), 23 * 3600000);
    assert.equal(shiftDay('2027-03-14', 1), '2027-03-15'); assert.equal(dayIndex('2027-03-14', '2027-03-15'), 1);
    assert.equal(new Date('2027-11-08T00:00:00').getTime() - new Date('2027-11-07T00:00:00').getTime(), 25 * 3600000);
    assert.equal(shiftDay('2027-11-07', 1), '2027-11-08'); assert.equal(dayIndex('2027-11-07', '2027-11-08'), 1);
  } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});
