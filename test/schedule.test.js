import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleView } from '../setting/schedule.js';
import { saveProgram, readActive, startProgram, activeProgramKey, programsKey } from '../common/programs.js';
import { calendarKey, schedulePlan, readHistory, saveClimb } from '../common/companion.js';
import { createSession, startAttempt, finishAttempt, finishSession } from '../common/session.js';
import { localDate } from '../common/workouts.js';
import { shiftDay } from '../common/program.js';

for (const type of ['View', 'Text', 'Button', 'TextInput']) globalThis[type] = (props, children = []) => ({ type, props, children });
const walk = node => !node || typeof node !== 'object' ? [] : [node, ...(node.children || []).flatMap(walk)];
const texts = tree => walk(tree).filter(node => node.type === 'Text').map(node => node.children.join(''));
const buttons = tree => walk(tree).filter(node => node.type === 'Button');
const labels = tree => buttons(tree).map(node => node.props.label);
const plan = (grade = 'V2', reps = 2) => ({ exercises: [{ discipline: 'boulder', system: 'V', grade, reps, restSeconds: 0 }], rounds: 1 });
const days = values => Array.from({ length: 7 }, (_, index) => values[index] || null);
const program = (name = 'Base plan') => ({ name, description: 'Four weeks', weeks: [
  { goal: 'Build consistency', days: days([{ name: 'Scheduled workout', plan: plan() }, { name: 'Rest' }]) },
  { goal: 'Increase volume', days: days([{ name: 'Build', plan: plan('V3', 3) }]) },
] });
function storage() {
  const data = new Map([['crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Schedule' })]]);
  return { data, getItem(key) { return data.get(key) ?? null; }, setItem(key, value) { data.set(key, String(value)); }, removeItem(key) { data.delete(key); } };
}
function harness(store, history) {
  let tree, refreshes = 0;
  const render = () => { tree = scheduleView(store, () => { refreshes++; render(); }, history); };
  const click = label => { const item = buttons(tree).find(node => node.props.label === label); assert.ok(item, label); item.props.onClick(); };
  render();
  return { render, click, get tree() { return tree; }, get refreshes() { return refreshes; } };
}
function savedSession(store, at, mode, workout) {
  const discipline = mode === 'Hangboard' ? 'hangboard' : 'boulder';
  const s = createSession(mode, at, { discipline, system: mode === 'Hangboard' ? null : 'V', grade: mode === 'Hangboard' ? null : 'V2' });
  s.plan = workout; s.planStartedAt = at;
  if (mode !== 'Hangboard') {
    startAttempt(s, at + 1000, { discipline, system: 'V', grade: workout.exercises[0].grade });
    finishAttempt(s, at + 2000);
  }
  finishSession(s, at + (mode === 'Hangboard' ? 6500 : 3000));
  saveClimb(store, s);
  return s;
}

test('program start has one explicit confirmation and writes the chosen local date', () => {
  const store = storage(); saveProgram(store, program());
  const h = harness(store);
  assert.equal(walk(h.tree).filter(node => node.type === 'TextInput').length, 1);
  assert.ok(texts(h.tree).includes('Preview · Base plan · week 1 of 2 · Build consistency'));
  h.click('Start program');
  assert.deepEqual(labels(h.tree).filter(label => label.startsWith('Confirm')), ['Confirm start']);
  assert.equal(labels(h.tree).filter(label => label === 'Cancel').length, 1);
  h.click('Confirm start');
  assert.equal(readActive(store).start, localDate());
  assert.equal(readActive(store).program.name, 'Base plan');
});

test('one-off calendar plan takes precedence and active weeks show goals, rest and open days', () => {
  const store = storage(), p = program();
  saveProgram(store, p); startProgram(store, p, localDate());
  schedulePlan(store, [localDate()], plan('V4', 1));
  const h = harness(store);
  assert.ok(texts(h.tree).includes(`Calendar · Base plan · week 1 of 2 · Build consistency`));
  assert.ok(texts(h.tree).includes(`${localDate()} · Override · Scheduled workout · No matching finished session`));
  assert.ok(texts(h.tree).includes(`${shiftDay(localDate(), 1)} · Program rest · Rest`), JSON.stringify(texts(h.tree)));
  assert.ok(texts(h.tree).includes(`${shiftDay(localDate(), 2)} · Open day`));
  h.click('Next calendar week');
  assert.ok(texts(h.tree).includes('Calendar · Base plan · week 2 of 2 · Increase volume'));
  assert.ok(texts(h.tree).includes(`${shiftDay(localDate(), 7)} · Program · Build · No matching finished session`));
});

test('measured matching sessions count reps and timed holds, while other plans do not count', () => {
  const store = storage(), p = program(); saveProgram(store, p); startProgram(store, p, localDate());
  const at = new Date(`${localDate()}T12:00:00`).getTime();
  savedSession(store, at, 'Boulder', plan('V2', 2));
  savedSession(store, at + 10000, 'Boulder', plan('V3', 2));
  const skipped = savedSession(store, at + 15000, 'Boulder', plan('V2', 2));
  skipped.attempts[0].grade = 'V3'; saveClimb(store, skipped);
  const hang = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 1, restSeconds: 0, reps: 1 }], rounds: 1 };
  // A retired one-off must not hide the climbing program or its completion count.
  store.setItem(calendarKey, JSON.stringify({ [localDate()]: hang }));
  const active = readActive(store);
  active.program.weeks[0].days[2] = { name: 'Timed holds', plan: hang };
  store.setItem(activeProgramKey, JSON.stringify(active));
  savedSession(store, new Date(`${shiftDay(localDate(), 2)}T12:00:00`).getTime(), 'Hangboard', hang);
  const h = harness(store, readHistory(store));
  assert.ok(texts(h.tree).includes(`${localDate()} · Program · Scheduled workout · 1/2 reps recorded`), JSON.stringify(texts(h.tree)));
  assert.ok(texts(h.tree).includes(`${shiftDay(localDate(), 2)} · Program · Timed holds · 1/1 timed holds · 1s timed`), JSON.stringify(texts(h.tree)));
});

test('confirmation rejects changed program or date and reports the error', () => {
  const store = storage(); saveProgram(store, program()); const h = harness(store);
  h.click('Start program');
  const changed = program(); changed.description = 'Edited after preview';
  saveProgram(store, changed, true);
  h.click('Confirm start');
  assert.equal(readActive(store), null);
  assert.ok(texts(h.tree).some(value => value.includes('Program, date or active schedule changed')));
  assert.deepEqual(labels(h.tree).filter(label => label.startsWith('Confirm')), ['Confirm start']);
});

test('confirmation rejects a changed start date and changed active copy', () => {
  const store = storage(), p = program(); saveProgram(store, p);
  let h = harness(store); h.click('Start program');
  walk(h.tree).find(node => node.type === 'TextInput').props.onChange('2030-01-01');
  h.click('Confirm start');
  assert.equal(readActive(store), null);
  assert.ok(texts(h.tree).some(value => value.includes('Program, date or active schedule changed')));

  const activeStore = storage(); saveProgram(activeStore, p); startProgram(activeStore, p, localDate());
  h = harness(activeStore); h.click('Replace or restart program');
  const replacement = { start: localDate(), program: { ...p, description: 'Changed active copy' } };
  activeStore.setItem(activeProgramKey, JSON.stringify(replacement));
  h.click('Confirm replace');
  assert.ok(texts(h.tree).some(value => value.includes('Program, date or active schedule changed')));
  assert.equal(readActive(activeStore).program.description, 'Changed active copy');
});

test('leave confirmation is distinct and stale date input callbacks are inert', () => {
  const store = storage(), p = program(); saveProgram(store, p); startProgram(store, p, localDate());
  const h = harness(store);
  const input = walk(h.tree).find(node => node.type === 'TextInput');
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Editor' }));
  input.props.onChange('2030-01-01');
  h.render(); assert.equal(h.tree, null);
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Schedule' }));
  h.render(); h.click('Leave program');
  assert.deepEqual(labels(h.tree).filter(label => label.startsWith('Confirm')), ['Confirm leave']);
  assert.equal(labels(h.tree).filter(label => label === 'Cancel').length, 1);
  h.click('Confirm leave'); assert.equal(readActive(store), null);
});

test('damaged active program can be left only while its raw value remains unchanged', () => {
  const store = storage(); saveProgram(store, program());
  store.setItem(activeProgramKey, JSON.stringify({ start: 'bad-date', program: null }));
  const h = harness(store);
  h.click('Leave damaged program');
  assert.deepEqual(labels(h.tree).filter(label => label.startsWith('Confirm')), ['Confirm leave damaged program']);
  store.setItem(activeProgramKey, JSON.stringify({ start: '2030-01-01', program: null }));
  h.click('Confirm leave damaged program');
  assert.ok(texts(h.tree).some(value => value.includes('Active program changed')));
  store.setItem(activeProgramKey, JSON.stringify({ start: 'bad-date', program: null }));
  h.click('Confirm leave damaged program');
  assert.equal(store.getItem(activeProgramKey), null);
});

test('fresh history replaces old completion data without the view caching sessions', () => {
  const store = storage(), p = program(); saveProgram(store, p); startProgram(store, p, localDate());
  let tree = scheduleView(store, () => {}, []);
  const dateRow = () => texts(tree).find(value => value.startsWith(`${localDate()} · Program ·`));
  assert.match(dateRow(), /No matching finished session/);
  savedSession(store, new Date(`${localDate()}T12:00:00`).getTime(), 'Boulder', plan('V2', 2));
  tree = scheduleView(store, () => {}, readHistory(store));
  assert.match(dateRow(), /1\/2 reps recorded/);
});

test('start date bounds do not throw while previewing and history can be supplied fresh', () => {
  const store = storage(), originalGet = store.getItem.bind(store); saveProgram(store, program());
  let historyReads = 0;
  store.getItem = key => { if (key === 'crux.history') historyReads++; return originalGet(key); };
  const h = harness(store, []);
  assert.equal(historyReads, 0);
  const input = walk(h.tree).find(node => node.type === 'TextInput');
  input.props.onChange('9999-12-31'); h.render();
  assert.ok(texts(h.tree).some(value => value.startsWith('Date out of range')), JSON.stringify(texts(h.tree)));
  assert.equal(historyReads, 0);
  const oldInput = walk(h.tree).find(node => node.type === 'TextInput');
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Editor' }));
  oldInput.props.onChange('2030-01-01');
  assert.ok(h.refreshes >= 0);
});


import { validatePlan, targets } from '../common/workouts.js';

function completedWorkout(workout, mode, at) {
  const steps = targets(workout), first = steps[0];
  const s = createSession(mode, at, { discipline: first.discipline, system: first.system, grade: first.grade });
  s.plan = workout; s.planStartedAt = at;
  let now = at;
  if (mode === 'Hangboard') now += 6500;
  else for (let round = 0; round < (workout.rounds || 1); round++) {
    for (const step of steps) for (let rep = 0; rep < step.reps; rep++) {
      startAttempt(s, now += 1000, { discipline: step.discipline, system: step.system, grade: step.grade });
      finishAttempt(s, now += Math.max(1000, step.climbSeconds * 1000 || 0));
    }
  }
  finishSession(s, now + 1);
  return s;
}
function workoutSchedule(workout, history = []) {
  const store = storage(), p = { name: 'Description week', weeks: [{ goal: 'Keep this goal',
    days: days([{ name: 'Practice', plan: workout }, { name: 'Rest' }]) }] };
  saveProgram(store, p); startProgram(store, p, localDate());
  return { store, h: harness(store, history) };
}

test('completion ignores only normalized top-level descriptions for every workout kind', () => {
  const rope = { discipline: 'lead', system: 'YDS', grade: '5.8', reps: 1, restSeconds: 0 };
  const cases = [
    ['Indoor', rope],
    ['Indoor', { exercises: [rope, { ...rope, discipline: 'top-rope', grade: '5.9' }], rounds: 2,
      sets: [{ start: 1, end: 2, repeats: 2 }] }],
    ['Boulder', plan('V2', 1)],
    ['Boulder', { exercises: [{ ...plan().exercises[0], open: true, category: 'Warm up' }], rounds: 1 }],
    ['Boulder', { exercises: [{ ...plan().exercises[0], anyGrade: true, category: 'Training' }], rounds: 1 }],
    ['Hangboard', { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 1, restSeconds: 0, reps: 1 }], rounds: 1 }]
  ];
  const at = new Date(`${localDate()}T12:00:00`).getTime();
  for (const [mode, base] of cases) {
    const workout = { ...base, description: 'Scheduled instructions' };
    for (const description of ['Different recorded instructions', undefined]) {
      const recorded = validatePlan({ ...base, description });
      const original = JSON.stringify(recorded);
      const session = completedWorkout(recorded, mode, at);
      const { h } = workoutSchedule(workout, [{ session }]);
      const row = texts(h.tree).find(value => value.startsWith(`${localDate()} · Program · Practice`));
      assert.match(row, mode === 'Hangboard' ? /1\/1 timed holds/ : /reps recorded/);
      assert.equal(JSON.stringify(recorded), original);
    }
  }
});

test('description matching still rejects changed exercises grades categories sets rounds dates and modes', () => {
  const base = { exercises: [{ ...plan('V2', 1).exercises[0], category: 'Training' }, plan('V3', 1).exercises[0]],
    rounds: 1, sets: [{ start: 1, end: 2, repeats: 2 }], description: 'Scheduled' };
  const at = new Date(`${localDate()}T12:00:00`).getTime();
  const changes = [p => { p.exercises[0].grade = 'V4'; }, p => { p.exercises[0].category = 'Warm up'; },
    p => { p.exercises[0].restSeconds = 5; }, p => { p.exercises[0].reps = 2; },
    p => { p.sets[0].repeats = 3; }, p => { p.rounds = 2; }];
  for (const change of changes) {
    const altered = JSON.parse(JSON.stringify(base)); altered.description = 'Recorded'; change(altered);
    const { h } = workoutSchedule(base, [{ session: completedWorkout(altered, 'Boulder', at) }]);
    assert.ok(texts(h.tree).includes(`${localDate()} · Program · Practice · No matching finished session`));
  }
  const wrongDate = completedWorkout(base, 'Boulder', new Date(`${shiftDay(localDate(), -1)}T12:00:00`).getTime());
  const wrongMode = completedWorkout(base, 'Boulder', at); wrongMode.mode = 'Outdoor';
  const { h } = workoutSchedule(base, [{ session: wrongDate }, { session: wrongMode }]);
  assert.ok(texts(h.tree).includes(`${localDate()} · Program · Practice · No matching finished session`));
});

test('preview and active entries show their own descriptions and calendar override instructions', () => {
  const workout = { ...plan('V2', 1), description: 'First line\nSecond line' };
  const { store, h } = workoutSchedule(workout);
  assert.equal(texts(h.tree).filter(value => value === workout.description).length, 2);
  assert.ok(texts(h.tree).includes('Calendar · Description week · week 1 of 1 · Keep this goal'));
  assert.ok(texts(h.tree).includes(`${shiftDay(localDate(), 1)} · Program rest · Rest`));
  schedulePlan(store, [localDate()], { ...workout, description: 'One-off instructions' }); h.render();
  assert.equal(texts(h.tree).filter(value => value === workout.description).length, 1);
  assert.equal(texts(h.tree).filter(value => value === 'One-off instructions').length, 1);
});

test('description differences keep best matching finished session selection', () => {
  const at = new Date(`${localDate()}T12:00:00`).getTime();
  const scheduled = { ...plan('V2', 2), description: 'Scheduled' };
  const full = completedWorkout({ ...scheduled, description: 'Completed' }, 'Boulder', at);
  const partial = completedWorkout({ ...scheduled, description: 'Partial' }, 'Boulder', at + 10000);
  partial.attempts.pop();
  const { h } = workoutSchedule(scheduled, [{ session: partial }, { session: full }]);
  assert.ok(texts(h.tree).includes(`${localDate()} · Program · Practice · 2/2 reps recorded`));
});
