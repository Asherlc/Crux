import test from 'node:test';
import assert from 'node:assert/strict';
import { weekStart, calendarWeek, trainingWeek, completion } from '../common/calendar.js';
import { shiftDay, validateProgram } from '../common/program.js';
import { validatePlan, targets } from '../common/workouts.js';
import { createSession, startAttempt, finishAttempt, finishSession, pauseSession, resumeSession, setPhase, recordSample, recordTrace } from '../common/session.js';
import { hangIntervals } from '../common/hangboard.js';
import { saveClimb, readHistory, editAttempt, attemptKey, cropEntry } from '../common/companion.js';

const monday = '2026-12-14';
const at = date => new Date(date + 'T12:00:00').getTime();
const step = (grade = 'V2', reps = 1) => ({ discipline: 'boulder', system: 'V', grade, reps, restSeconds: 0 });
const plan = (reps = 1) => ({ exercises: [step('V2', reps)], rounds: 1 });
function active(days, start = monday) {
  return { start, program: validateProgram({ name: 'Week', weeks: [{ goal: 'Practice',
    days: Array.from({ length: 7 }, (_, i) => days[i] || null) }] }) };
}
function climbed(date, workout, count, mode = 'Boulder') {
  const checked = validatePlan(workout), steps = targets(checked), first = steps[0], start = at(date);
  const s = createSession(mode, start, first);
  s.plan = checked; s.planStartedAt = start;
  let now = start, done = 0;
  for (let round = 0; round < (checked.rounds || 1); round++) for (const target of steps) {
    for (let rep = 0; rep < target.reps; rep++) {
      if (done++ >= count) break;
      startAttempt(s, now += 1000, target);
      finishAttempt(s, now += Math.max(1000, target.climbSeconds * 1000 || 0));
    }
  }
  finishSession(s, now + 1000);
  return { session: s };
}
function held(date, workout, count, extra = 0) {
  const start = at(date), s = createSession('Hangboard', start, { discipline: 'hangboard' });
  s.plan = validatePlan(workout);
  const intervals = hangIntervals(s.plan);
  finishSession(s, start + (count ? intervals[count - 1].endMs : 4000) + extra);
  return { session: s };
}
function volume(date, mode, wall = 10000, paused = 0) {
  const start = at(date), s = createSession(mode, start);
  if (paused) { pauseSession(s, start + 1000); resumeSession(s, start + 1000 + paused); }
  finishSession(s, start + wall);
  return { session: s };
}

test('week starts use Monday ISO dates, leap days and supported year boundaries', () => {
  assert.equal(weekStart(monday), monday);
  assert.equal(weekStart('2026-12-20'), monday);
  assert.equal(weekStart('2026-12-21'), '2026-12-21');
  assert.equal(weekStart('2028-02-29'), '2028-02-28');
  assert.equal(weekStart('0001-01-01'), '0001-01-01');
  assert.equal(weekStart('0001-01-07'), '0001-01-01');
  const end = calendarWeek('9999-12-31', null, {}, []);
  assert.equal(end.start, '9999-12-27'); assert.equal(end.days.length, 5);
  assert.equal(end.days.at(-1).date, '9999-12-31');
  assert.equal(trainingWeek('9999-12-31', null, {}, []).days.length, 1);
  assert.throws(() => shiftDay(end.start, 7)); assert.throws(() => shiftDay('0001-01-01', -7));
  for (const date of ['2026-02-30', '0000-01-01', '10000-01-01', '', null]) {
    assert.throws(() => weekStart(date)); assert.throws(() => trainingWeek(date, null, {}, []));
  }
});

test('arbitrary training starts cross Sunday while calendar weeks retain Monday boundaries', () => {
  const sunday = '2026-12-20', nextMonday = '2026-12-21';
  const entries = [volume(sunday, 'Outdoor'), volume(nextMonday, 'Indoor')];
  const result = trainingWeek(sunday, null, {}, entries);
  assert.equal(result.start, sunday); assert.equal(result.days[1].date, nextMonday);
  assert.equal(result.days.at(-1).date, '2026-12-26'); assert.equal(result.sessions, 2);
  assert.equal(result.days[0].entries[0], entries[0]); assert.equal(result.days[1].entries[0], entries[1]);
  assert.equal(calendarWeek(sunday, null, {}, entries).sessions, 1);
  assert.deepEqual(calendarWeek('2026-12-17', null, {}, entries), trainingWeek(monday, null, {}, entries));
});

test('finished retained volume uses local start dates and preserves real entry order and references', () => {
  const sun = volume('2026-12-20', 'Outdoor', 10000, 2000);
  const first = volume(monday, 'Indoor'), second = volume(monday, 'Boulder');
  second.trainingExcluded = true;
  const hold = volume('2026-12-20', 'Hangboard');
  const paused = volume(monday, 'Outdoor'); paused.session.phase = 'paused';
  const history = [sun, first, volume('2026-12-21', 'Indoor'), second, hold, paused];
  const original = JSON.stringify(history), result = calendarWeek('2026-12-17', null, {}, history);
  assert.equal(result.sessions, 4); assert.equal(result.activeMs, 38000);
  assert.deepEqual(result.days[0].entries, [first, second]);
  assert.equal(result.days[0].entries[0], first); assert.equal(result.days[0].entries[1], second);
  assert.deepEqual(result.days[6].entries, [sun, hold]);
  assert.ok(result.days.every(day => day.slot === null && !day.oneOff && day.progress === null));
  assert.equal(result.planned, 0); assert.equal(JSON.stringify(history), original);
});

test('one-offs override program workout rest and open days without filling an unscheduled default', () => {
  const program = active([{ name: 'Rest' }, { name: 'Planned', plan: plan(2) }, null]);
  const calendar = { [monday]: plan(1), [shiftDay(monday, 1)]: plan(3) };
  const original = JSON.stringify({ program, calendar });
  const result = calendarWeek(monday, program, calendar, []);
  assert.equal(result.planned, 2); assert.equal(result.repGoal, 4);
  assert.equal(result.days[0].oneOff, true); assert.equal(result.days[0].slot.name, 'Scheduled workout');
  assert.equal(result.days[0].slot.plan, calendar[monday]);
  assert.equal(result.days[1].slot.plan, calendar[shiftDay(monday, 1)]);
  assert.equal(result.days[2].slot, null); assert.equal(result.days[2].progress, null);
  assert.equal(result.sessions, 0); assert.equal(result.completed, 0); assert.equal(result.partial, 0);
  assert.equal(JSON.stringify({ program, calendar }), original);
  const rest = calendarWeek(monday, active([{ name: 'Rest' }]), {}, []);
  assert.equal(rest.days[0].slot.name, 'Rest'); assert.equal(rest.planned, 0); assert.equal(rest.repGoal, 0);
});

test('sets rounds and open steps contribute full goals even with unmatched plans', () => {
  const block = { exercises: [step('V1'), step('V2')], rounds: 2, sets: [{ start: 1, end: 2, repeats: 3 }] };
  const open = { exercises: [{ ...step('V2', 99), open: true }], rounds: 3 };
  const program = active([{ name: 'Blocks', plan: block }, { name: 'Open', plan: open }, { name: 'Unmatched', plan: plan(2) }]);
  const history = [climbed(monday, block, 12), climbed(shiftDay(monday, 1), open, 3)];
  const result = calendarWeek(monday, program, {}, history);
  assert.equal(result.planned, 3); assert.equal(result.completed, 2); assert.equal(result.partial, 0);
  assert.equal(result.reps, 15); assert.equal(result.repGoal, 17);
  assert.equal(result.holds, 0); assert.equal(result.holdGoal, 0);
  assert.deepEqual(result.days[1].progress, { done: 3, goal: 3, unit: 'reps recorded' });
  assert.equal(result.days[2].progress, null);
});

test('same-day matching chooses the best recording, ignores description and preserves zero versus no match', () => {
  const workout = plan(3), program = active([{ name: 'Climb', plan: workout }]);
  const partial = climbed(monday, { ...workout, description: 'Changed note' }, 1);
  const zero = climbed(monday, workout, 0), other = climbed(monday, plan(4), 4);
  const result = calendarWeek(monday, program, {}, [zero, other, partial]);
  assert.equal(result.partial, 1); assert.equal(result.reps, 1); assert.equal(result.repGoal, 3);
  assert.equal(completion([zero, other, partial], monday, workout), '1/3 reps recorded');
  const empty = calendarWeek(monday, program, {}, [zero]);
  assert.deepEqual(empty.days[0].progress, { done: 0, goal: 3, unit: 'reps recorded' });
  assert.equal(empty.partial, 0); assert.equal(empty.completed, 0);
  const full = climbed(monday, workout, 3);
  assert.equal(calendarWeek(monday, program, {}, [full, partial]).completed, 1);
  assert.equal(completion([], monday, workout), 'No matching finished session');
  assert.equal(completion([], monday, {}), 'No measured completion');
});

test('repeated Hangboard holds have separate matched and unmatched goals with real partial hold time', () => {
  const hold = { discipline: 'hangboard', name: 'Edge', climbSeconds: 1, restSeconds: 1, reps: 1 };
  const workout = { exercises: [hold, { ...hold, name: 'Jug', climbSeconds: 2 }], rounds: 2,
    sets: [{ start: 1, end: 2, repeats: 2 }] };
  const program = active([{ name: 'Holds', plan: workout }, { name: 'No recording', plan: workout }]);
  const partial = held(monday, workout, 2, 1500), result = calendarWeek(monday, program, {}, [partial]);
  assert.equal(result.planned, 2); assert.equal(result.holdGoal, 16); assert.equal(result.holds, 2);
  assert.equal(result.reps, 0); assert.equal(result.repGoal, 0); assert.equal(result.partial, 1);
  assert.equal(result.days[0].progress.hangMs, 3500);
  const full = held(monday, workout, 8);
  const best = calendarWeek(monday, program, {}, [partial, full]);
  assert.equal(best.holds, 8); assert.equal(best.completed, 1); assert.equal(best.partial, 0);
  const ready = calendarWeek(monday, program, {}, [held(monday, workout, 0)]);
  assert.equal(ready.days[0].progress.done, 0); assert.equal(ready.partial, 0);
  assert.match(completion([full], monday, workout), /^8\/8 timed holds/);
});

test('malformed matching candidates cannot crash a week or discard another valid best', () => {
  const workout = plan(1), valid = climbed(monday, workout, 1);
  const bad = { session: { ...valid.session, attempts: [null] } };
  const missing = { session: { ...valid.session, attempts: undefined } };
  for (const history of [[bad, valid, missing], [valid, bad, missing]]) {
    assert.equal(completion(history, monday, workout), '1/1 reps recorded');
    assert.equal(calendarWeek(monday, active([{ name: 'Practice', plan: workout }]), {}, history).completed, 1);
  }
  const hang = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 1, restSeconds: 0, reps: 1 }], rounds: 1 };
  const good = held(monday, hang, 1), malformed = { session: { ...good.session, discipline: 'boulder' } };
  assert.match(completion([malformed, good], monday, hang), /^1\/1 timed holds/);
});

test('edited attempts and a real cropped Outdoor session use effective recorded work and duration', () => {
  const data = new Map(), store = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
  const workout = plan(2), climbing = climbed(monday, workout, 2).session;
  saveClimb(store, climbing);
  editAttempt(store, climbing.startedAt, attemptKey(climbing, 0), { grade: 'V3' });
  const start = at(monday) + 3600000, outdoor = createSession('Outdoor', start);
  setPhase(outdoor, 'descent', start + 1000);
  recordSample(outdoor, { altitude: 100 }); recordTrace(outdoor, start + 2000, { altitude: 100 });
  recordSample(outdoor, { altitude: 90 }); recordTrace(outdoor, start + 7000, { altitude: 90 });
  finishSession(outdoor, start + 10000); saveClimb(store, outdoor);
  cropEntry(store, start, outdoor.finishedAt, start + 5000);
  const history = readHistory(store), original = JSON.stringify(history);
  const result = calendarWeek(monday, active([{ name: 'Practice', plan: workout }]), {}, history);
  assert.equal(result.sessions, 2); assert.equal(result.partial, 1); assert.equal(result.reps, 1);
  assert.equal(result.activeMs, climbing.finishedAt - climbing.startedAt + 5000);
  assert.equal(result.days[0].entries[0], history[0]); assert.equal(JSON.stringify(history), original);
});

test('DST weeks keep seven local dates and active elapsed uses real clocks and recorded pauses', () => {
  const previous = process.env.TZ; process.env.TZ = 'America/Los_Angeles';
  try {
    const start = new Date(2026, 2, 8, 1).getTime(), finish = new Date(2026, 2, 8, 4).getTime();
    const session = createSession('Outdoor', start);
    pauseSession(session, start + 1000); resumeSession(session, start + 1801000); finishSession(session, finish);
    const result = calendarWeek('2026-03-08', null, {}, [{ session }]);
    assert.equal(result.start, '2026-03-02'); assert.equal(result.days.length, 7);
    assert.equal(result.days[6].date, '2026-03-08'); assert.equal(result.sessions, 1);
    assert.equal(finish - start, 7200000); assert.equal(result.activeMs, 5400000);
    assert.equal(calendarWeek('2026-03-09', null, {}, [{ session }]).sessions, 0);
  } finally {
    if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
  }
});
