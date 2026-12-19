import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { programsKey, activeProgramKey, readPrograms, saveProgram, removeProgram, readActive, startProgram, leaveProgram, scheduledDay } from '../common/programs.js';
import { validateProgram, shiftDay } from '../common/program.js';
import { readPlan, readSchedule, readCalendar, schedulePlan, planKey, calendarKey } from '../common/companion.js';
import { localDate } from '../common/workouts.js';

const plan = () => ({ discipline: 'lead', system: 'YDS', grade: '5.9', reps: 3, restSeconds: 60 });
function program(name = 'Base') {
  return { name, description: ' Fourteen days ', weeks: [
    { goal: ' Build ', days: [{ name: 'Technique', plan: plan() }, { name: 'Rest' }, null, null, null, null, null] },
    { goal: 'Recover', days: [null, { name: 'Circuit', plan: { ...plan(), reps: 5 } }, null, null, null, null, { name: 'Review' }] }
  ] };
}
function storage() {
  const values = new Map(), writes = [];
  return { values, writes, getItem: key => values.get(key),
    setItem(key, value) { values.set(key, value); writes.push(key); },
    removeItem(key) { values.delete(key); writes.push(key); } };
}
const noon = iso => {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day, 12).getTime();
};

test('program templates canonicalize independently, require explicit replacement and cap at twelve', () => {
  const store = storage();
  assert.deepEqual(readPrograms(store), []);
  const value = program(' Base ');
  const before = JSON.stringify(value);
  saveProgram(store, JSON.stringify(value));
  assert.equal(JSON.stringify(value), before);
  assert.deepEqual(readPrograms(store), [validateProgram(value)]);
  const raw = store.getItem(programsKey);
  assert.throws(() => saveProgram(store, program()), /Confirm replacement/);
  assert.equal(store.getItem(programsKey), raw);
  assert.throws(() => saveProgram(store, program(), 'true'), /explicitly/);
  saveProgram(store, { ...program(), description: 'Replacement' }, true);
  assert.equal(readPrograms(store)[0].description, 'Replacement');
  const copy = readPrograms(store)[0];
  copy.weeks[0].days[0].plan.reps = 99;
  assert.equal(readPrograms(store)[0].weeks[0].days[0].plan.reps, 3);
  for (let index = 1; index < 12; index++) saveProgram(store, program('P' + index));
  assert.equal(readPrograms(store).length, 12);
  const full = store.getItem(programsKey);
  assert.throws(() => saveProgram(store, program('Extra')), /12/);
  assert.equal(store.getItem(programsKey), full);
  removeProgram(store, ' Base ');
  assert.equal(readPrograms(store).length, 11);
  assert.throws(() => removeProgram(store, 'Base'), /no longer/);
  saveProgram(store, program('Extra'));
});

test('invalid templates, duplicate names, bad flags and storage failures never overwrite data', () => {
  const store = storage();
  saveProgram(store, program());
  const raw = store.getItem(programsKey);
  for (const value of [null, {}, { ...program(), weeks: [] }, { ...program(), extra: true },
    { ...program(), weeks: [{ goal: '', days: Array(6).fill(null) }] }]) {
    assert.throws(() => saveProgram(store, value, true));
    assert.equal(store.getItem(programsKey), raw);
  }
  for (const name of [null, '', 'x'.repeat(41)]) assert.throws(() => removeProgram(store, name));
  assert.equal(store.getItem(programsKey), raw);
  for (const saved of ['{}', '[null]', JSON.stringify([program(), program()]), JSON.stringify(Array(13).fill(program()))]) {
    store.setItem(programsKey, saved);
    assert.throws(() => readPrograms(store));
    assert.throws(() => saveProgram(store, program(), true));
    assert.equal(store.getItem(programsKey), saved);
  }
  const failure = { getItem: () => undefined, setItem() { throw new Error('Storage full'); } };
  assert.throws(() => saveProgram(failure, program()), /Storage full/);
  assert.throws(() => startProgram(failure, program(), '2027-03-12'), /Storage full/);
});

test('active snapshot survives template replacement/removal and leaves calendar/default untouched', () => {
  const store = storage();
  const value = program();
  store.setItem(planKey, JSON.stringify(plan()));
  schedulePlan(store, ['2027-03-14'], plan());
  const originalDefault = store.getItem(planKey), originalCalendar = store.getItem(calendarKey);
  saveProgram(store, value);
  startProgram(store, value, '2027-03-12');
  const active = store.getItem(activeProgramKey);
  value.weeks[0].days[0].plan.reps = 99;
  assert.equal(readActive(store).program.weeks[0].days[0].plan.reps, 3);
  saveProgram(store, { ...program(), description: 'Other' }, true);
  removeProgram(store, 'Base');
  assert.equal(store.getItem(activeProgramKey), active);
  const next = program('Next');
  assert.throws(() => startProgram(store, next, '2027-03-15'), /already active/);
  assert.throws(() => startProgram(store, next, '2027-03-15', 1), /explicitly/);
  assert.equal(store.getItem(activeProgramKey), active);
  startProgram(store, next, '2027-03-15', true);
  assert.equal(readActive(store).program.name, 'Next');
  assert.equal(readActive(store).start, '2027-03-15');
  leaveProgram(store);
  assert.equal(readActive(store), null);
  assert.equal(store.getItem(planKey), originalDefault);
  assert.equal(store.getItem(calendarKey), originalCalendar);
});

test('active start and last date must be representable, while damaged copies can be explicitly replaced or left', () => {
  const store = storage();
  for (const start of ['2027-02-29', '9999-12-31', '', null]) {
    assert.throws(() => startProgram(store, program(), start));
    assert.equal(store.getItem(activeProgramKey), undefined);
  }
  startProgram(store, program(), '9999-12-18');
  assert.equal(readActive(store).start, '9999-12-18');
  for (const raw of ['{bad', '[]', '{}', JSON.stringify({ start: '9999-12-31', program: program() })]) {
    store.setItem(activeProgramKey, raw);
    assert.throws(() => readActive(store));
    assert.throws(() => startProgram(store, program(), '2027-03-12'));
    assert.equal(store.getItem(activeProgramKey), raw);
    leaveProgram(store);
    assert.equal(readActive(store), null);
    store.setItem(activeProgramKey, raw);
    startProgram(store, program(), '2027-03-12', true);
    assert.equal(readActive(store).start, '2027-03-12');
  }
});

test('scheduled days give one-offs precedence, include week goals on rest, and respect relative seven-day weeks', () => {
  const store = storage();
  startProgram(store, program(), '2027-03-12');
  const active = readActive(store), calendar = {};
  assert.equal(scheduledDay(active, calendar, '2027-03-11'), null);
  assert.equal(scheduledDay(active, calendar, '2027-03-26'), null);
  assert.deepEqual(scheduledDay(active, calendar, '2027-03-12'), { name: 'Technique', plan: plan(), week: 1, goal: 'Build' });
  assert.deepEqual(scheduledDay(active, calendar, '2027-03-13'), { name: 'Rest', week: 1, goal: 'Build' });
  assert.equal(scheduledDay(active, calendar, '2027-03-14'), null);
  assert.deepEqual(scheduledDay(active, calendar, '2027-03-20'), { name: 'Circuit', plan: { ...plan(), reps: 5 }, week: 2, goal: 'Recover' });
  assert.deepEqual(scheduledDay(active, calendar, '2027-03-25'), { name: 'Review', week: 2, goal: 'Recover' });
  calendar['2027-03-13'] = { ...plan(), reps: 7 };
  assert.deepEqual(scheduledDay(active, calendar, '2027-03-13'), { name: 'Scheduled workout', plan: { ...plan(), reps: 7 } });
  assert.throws(() => scheduledDay(active, calendar, 'not a date'));
});

test('readPlan chooses one-off, active workout/rest, then default only for open days; schedule never contains default', () => {
  const store = storage();
  const fallback = { ...plan(), reps: 8 };
  store.setItem(planKey, JSON.stringify(fallback));
  startProgram(store, program(), '2027-03-12');
  assert.deepEqual(readPlan(store, noon('2027-03-12')), plan());
  assert.equal(readPlan(store, noon('2027-03-13')), null);
  assert.deepEqual(readPlan(store, noon('2027-03-14')), fallback);
  schedulePlan(store, ['2027-03-13'], { ...plan(), reps: 9 });
  assert.equal(readPlan(store, noon('2027-03-13')).reps, 9);
  const schedule = readSchedule(store, noon('2027-03-12'));
  assert.equal(schedule.start, '2027-03-12');
  assert.equal(schedule.days.length, 14);
  assert.equal(schedule.days[1].name, 'Scheduled workout');
  assert.equal(schedule.days[1].week, undefined);
  assert.equal(schedule.days[2], null, 'default is not sent as a scheduled workout');
  const before = new Map(store.values), writes = store.writes.length;
  schedule.days[0].plan.reps = 99;
  readPlan(store, noon('2027-03-12')).reps = 99;
  assert.equal(readPlan(store, noon('2027-03-12')).reps, 3);
  assert.deepEqual(store.values, before);
  assert.equal(store.writes.length, writes);
});

test('corrupt active data preserves plan fallback but fails schedule reads', () => {
  const store = storage();
  store.setItem(planKey, JSON.stringify(plan()));
  schedulePlan(store, ['2027-03-13'], { ...plan(), reps: 7 });
  for (const raw of ['{bad', '{}', JSON.stringify({ start: '9999-12-31', program: program() })]) {
    store.setItem(activeProgramKey, raw);
    assert.equal(readPlan(store, noon('2027-03-13')).reps, 7);
    assert.deepEqual(readPlan(store, noon('2027-03-12')), plan());
    assert.throws(() => readSchedule(store, noon('2027-03-12')));
    assert.equal(store.getItem(activeProgramKey), raw, 'reads never erase the damaged copy');
  }
});

test('fourteen local calendar slots stay aligned across DST, leap days and midnight', () => {
  const previous = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  try {
    const store = storage();
    startProgram(store, program(), '2027-03-12');
    const now = new Date(2027, 2, 12, 23, 59).getTime();
    const schedule = readSchedule(store, now);
    assert.equal(schedule.start, '2027-03-12');
    assert.equal(schedule.days[8].name, 'Circuit');
    assert.equal(schedule.days[13].name, 'Review');
    assert.equal(readSchedule(store, new Date(2027, 2, 13, 0, 1).getTime()).days[0].name, 'Rest');
    assert.equal(readSchedule(store, new Date(2027, 2, 14, 0, 1).getTime()).days[0], null);
    const leap = storage();
    startProgram(leap, program(), '2028-02-28');
    assert.equal(readSchedule(leap, noon('2028-02-29')).days[0].name, 'Rest');
    const autumn = storage();
    startProgram(autumn, program(), '2027-11-05');
    assert.equal(readSchedule(autumn, noon('2027-11-05')).days[8].name, 'Circuit');
    assert.equal(shiftDay('2028-02-28', 1), '2028-02-29');
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

// Execute the real service and its real imported functions; only the Zepp
// registration globals and BaseSideService platform wrapper are replaced.
async function service(store) {
  let registered;
  const source = readFileSync(new URL('../app-side/index.js', import.meta.url), 'utf8');
  const dependencies = { AppSideService: value => { registered = value; }, BaseSideService: value => value };
  for (const match of source.matchAll(/^import \{([^}]+)\} from ['"]([^'"]+)['"];$/gm)) {
    if (!match[2].startsWith('.')) continue;
    const module = await import(new URL('../app-side/' + match[2], import.meta.url));
    for (const name of match[1].split(',').map(value => value.trim())) dependencies[name] = module[name];
  }
  new Function(...Object.keys(dependencies), source.replace(/^import .*;\n/gm, ''))(...Object.values(dependencies));
  registered.settings = store;
  return registered;
}
function request(side, value) {
  const replies = [];
  side.onRequest(value, (error, data) => replies.push({ error, data }));
  assert.equal(replies.length, 1);
  return replies[0];
}

test('real app-side climbSchedule dispatch returns the real horizon and preserves plan/save replies', async () => {
  const store = storage();
  const side = await service(store);
  const now = Date.now;
  const date = '2027-03-12';
  Date.now = () => noon(date);
  try {
    startProgram(store, program(), date);
    schedulePlan(store, [shiftDay(date, 1)], { ...plan(), reps: 9 });
    const result = request(side, { method: 'climbSchedule' });
    assert.deepEqual(result, { error: null, data: { schedule: readSchedule(store) } });
    assert.equal(result.data.schedule.start, localDate());
    assert.equal(result.data.schedule.days[1].name, 'Scheduled workout');
    assert.deepEqual(request(side, { method: 'climbPlan' }), { error: null, data: { plan: readPlan(store) } });
    const session = { mode: 'Outdoor', startedAt: noon(date), finishedAt: noon(date) + 60000, phase: 'finished', attempts: [] };
    assert.deepEqual(request(side, { method: 'saveClimb', session }), { error: null, data: { ok: true } });
    store.setItem(activeProgramKey, '{bad');
    const damaged = request(side, { method: 'climbSchedule' });
    assert.equal(damaged.data, undefined);
    assert.equal(typeof damaged.error.message, 'string');
    assert.equal(store.getItem(activeProgramKey), '{bad');
    leaveProgram(store);
    const missing = request(side, { method: 'climbSchedule' });
    assert.equal(missing.error, null);
    assert.equal(missing.data.schedule.days.length, 14);
    assert.equal(missing.data.schedule.days[0], null);
    assert.equal(missing.data.schedule.days[1].name, 'Scheduled workout');
    assert.ok(missing.data.schedule.days.slice(2).every(day => day === null));
    const unreadable = await service({
      getItem(key) {
        if (key === activeProgramKey) throw new Error('Active read failed');
        return store.getItem(key);
      }
    });
    assert.deepEqual(request(unreadable, { method: 'climbSchedule' }), {
      error: { message: 'Active read failed' }, data: undefined
    });
    store.setItem(calendarKey, '{bad');
    const failed = request(side, { method: 'climbSchedule' });
    assert.equal(failed.data, undefined);
    assert.equal(typeof failed.error.message, 'string');
    let calls = 0;
    side.onRequest({ method: 'unknown' }, () => calls++);
    assert.equal(calls, 0);
  } finally { Date.now = now; }
});
