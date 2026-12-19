import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as companion from '../common/companion.js';
import * as programs from '../common/programs.js';
import * as training from '../common/training.js';
import { validatePlan, validDate } from '../common/workouts.js';
import { dayIndex, shiftDay } from '../common/program.js';

const date = '2026-12-18';
const datesLabel = 'Dates (YYYY-MM-DD, comma separated)';
const destinationLabel = 'Destination date (YYYY-MM-DD)';
const plan = validatePlan({ discipline: 'lead', system: 'YDS', grade: '5.9', reps: 2, restSeconds: 30 });
const other = validatePlan({ ...plan, grade: '5.10a' });
const template = () => ({ name: 'Base program', description: 'Original template', weeks: [
  { goal: 'First goal', days: [{ name: 'Work', plan }, { name: 'Rest and travel' }, null, { name: 'Hard day', plan: other }, null, null, null] },
  { goal: 'Second goal', days: Array(7).fill(null) },
] });

function setup(selected = date) {
  const values = new Map([['crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Calendar' })]]);
  const reads = [], writes = [], calls = [];
  const storage = {
    values, reads, writes,
    getItem(key) { reads.push(key); return values.get(key) ?? null; },
    setItem(key, value) { writes.push({ key, value }); values.set(key, value); },
    removeItem(key) { writes.push({ key, value: null }); values.delete(key); },
  };
  const node = type => (props, children = []) => ({ type, props, children });
  const deps = { ...companion, ...programs, ...training, validDate, dayIndex,
    Text: node('Text'), Button: node('Button'), TextInput: node('TextInput'), View: node('View') };
  const source = readFileSync(new URL('../setting/calendar-actions.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  const calendarActions = new Function(...Object.keys(deps), source + '\nreturn calendarActions;')(...Object.values(deps));
  let refreshes = 0;
  const render = () => {
    const view = JSON.parse(storage.getItem('crux.view'));
    const active = programs.readActive(storage), calendar = companion.readCalendar(storage);
    const context = {
      history: [], active, calendar, saved: companion.readDefaultPlan(storage), scheduleName: view.scheduleName || null,
      summary() { assert.fail('Parent owns the plan summary'); },
      chooseLibrary(value) { calls.push(['library', value]); }, useDefault() { calls.push(['default']); },
      openEntry() { assert.fail('Parent owns entry controls'); },
    };
    const day = { date: selected, slot: programs.scheduledDay(active, calendar, selected),
      oneOff: Object.hasOwn(calendar, selected), entries: [], progress: null };
    const tree = calendarActions(storage, day, context, () => { refreshes++; });
    const walk = value => value && typeof value === 'object' ? [value, ...(value.children || []).flatMap(walk)] : [];
    return walk(tree);
  };
  const control = (nodes, type, label) => {
    const found = nodes.find(node => node.type === type && node.props.label === label);
    assert.ok(found, 'Missing ' + label);
    return found;
  };
  return { storage, render, control, calls,
    select(value) { selected = value; return render(); },
    source(name) {
      values.set('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Calendar', ...(name ? { scheduleName: name } : {}) }));
      return render();
    },
    reset() { calendarActions(storage, null); },
    click(label) { control(render(), 'Button', label).props.onClick(); },
    input(label, value) { control(render(), 'TextInput', label).props.onChange(value); },
    text() { return render().filter(node => node.type === 'Text').flatMap(node => node.children).join('\n'); },
    refreshes: () => refreshes,
    calendarWrites: () => writes.filter(write => write.key === companion.calendarKey),
  };
}
function defaults(ui) { ui.storage.setItem(companion.planKey, JSON.stringify(plan)); }
function program(ui) {
  programs.saveProgram(ui.storage, template());
  programs.startProgram(ui.storage, template(), '2026-12-14');
}
function noSaved(ui) { assert.doesNotMatch(ui.text(), /Saved on this phone/); }

test('first render preserves scheduling launchers, selected-date draft and source without duplicating parent controls', () => {
  const ui = setup();
  defaults(ui);
  const nodes = ui.render();
  for (const label of ['Use saved default', 'Choose from library', 'Schedule selected plan']) {
    assert.ok(nodes.some(node => node.props.label === label));
  }
  assert.equal(ui.control(nodes, 'TextInput', datesLabel).props.value, date);
  assert.match(ui.text(), /Scheduling source · Saved default/);
  assert.equal(nodes.some(node => node.props.label === 'Confirm calendar action'), false);
  ui.storage.writes.length = 0;
  ui.click('Use saved default');
  assert.deepEqual(ui.calls, [['default']]);
  assert.equal(ui.refreshes(), 0);
  ui.click('Choose from library');
  assert.deepEqual(ui.calls.at(-1), ['library', date]);
  assert.equal(ui.refreshes(), 0);
  assert.equal(ui.storage.writes.length, 0);
  noSaved(ui);
});

test('same-tree scheduling uses latest date text, permits open dates directly and reports success once', () => {
  const ui = setup();
  defaults(ui);
  const nodes = ui.render();
  ui.control(nodes, 'TextInput', datesLabel).props.onChange('2026-12-19, 2026-12-20');
  ui.control(nodes, 'Button', 'Schedule selected plan').props.onClick();
  assert.deepEqual(Object.keys(companion.readCalendar(ui.storage)), ['2026-12-19', '2026-12-20']);
  assert.equal(ui.calendarWrites().length, 1);
  assert.equal(ui.refreshes(), 1);
  assert.match(ui.text(), /Saved on this phone/);
});

test('strict date parsing retains invalid input and rejects blanks, trailing commas and impossible days', () => {
  const ui = setup();
  defaults(ui);
  for (const value of ['', ',', '2026-12-19,', '2026-12-19,,2026-12-20', '2026-02-30', '2026-2-02']) {
    ui.input(datesLabel, value);
    ui.click('Schedule selected plan');
    assert.equal(ui.control(ui.render(), 'TextInput', datesLabel).props.value, value);
    assert.equal(ui.calendarWrites().length, 0);
    noSaved(ui);
  }
});

test('schedule overwrite confirms actual one-off and program rest impacts with a real dates array', () => {
  const ui = setup();
  defaults(ui); program(ui);
  companion.schedulePlan(ui.storage, ['2026-12-18'], other);
  ui.storage.writes.length = 0;
  ui.input(datesLabel, '2026-12-18,2026-12-15,2026-12-20');
  ui.click('Schedule selected plan');
  assert.equal(ui.calendarWrites().length, 0);
  noSaved(ui);
  const impact = ui.text();
  assert.match(impact, /2026-12-18 replaces a dated one-off/);
  assert.match(impact, /2026-12-15 masks program rest or note Rest and travel/);
  assert.match(impact, /2026-12-20 fills an open date/);
  ui.click('Confirm calendar action');
  const calendar = companion.readCalendar(ui.storage);
  for (const day of ['2026-12-18', '2026-12-15', '2026-12-20']) assert.deepEqual(calendar[day], plan);
  assert.equal(ui.calendarWrites().length, 1);
  assert.match(ui.text(), /Saved on this phone/);
});

test('library selection supplies its own plan while irrelevant default and library changes do not block other sources', () => {
  const ui = setup();
  defaults(ui);
  training.saveWorkout(ui.storage, 'Named', other);
  ui.source('Named');
  assert.match(ui.text(), /Library workout Named/);
  const nodes = ui.render();
  ui.storage.setItem(companion.planKey, JSON.stringify({ ...plan, grade: '5.12a' }));
  ui.control(nodes, 'Button', 'Schedule selected plan').props.onClick();
  assert.deepEqual(companion.readCalendar(ui.storage)[date], other);
  ui.source(null);
  ui.select('2026-12-19');
  const defaultNodes = ui.render();
  training.saveWorkout(ui.storage, 'Unrelated', plan);
  ui.control(defaultNodes, 'Button', 'Schedule selected plan').props.onClick();
  assert.equal(companion.readCalendar(ui.storage)['2026-12-19'].grade, '5.12a');
});

test('Clear always confirms and describes the program rest that returns after removing its one-off', () => {
  const ui = setup('2026-12-15');
  defaults(ui); program(ui);
  companion.schedulePlan(ui.storage, ['2026-12-15'], other);
  ui.storage.writes.length = 0;
  ui.click('Clear dated workout');
  assert.match(ui.text(), /Program rest or note Rest and travel will be visible again/);
  assert.equal(ui.calendarWrites().length, 0);
  noSaved(ui);
  ui.click('Confirm calendar action');
  assert.deepEqual(companion.readCalendar(ui.storage), {});
  assert.equal(programs.scheduledDay(programs.readActive(ui.storage), {}, '2026-12-15').name, 'Rest and travel');
  assert.equal(ui.calendarWrites().length, 1);
});

test('Copy confirms and creates an independent one-off from a real program workout', () => {
  const ui = setup('2026-12-14');
  defaults(ui); program(ui);
  const active = ui.storage.getItem(programs.activeProgramKey);
  ui.input(destinationLabel, '2026-12-15');
  ui.click('Review copy workout');
  assert.match(ui.text(), /masks program rest or note Rest and travel/);
  noSaved(ui);
  ui.click('Confirm calendar action');
  assert.deepEqual(companion.readCalendar(ui.storage)['2026-12-15'], plan);
  assert.equal(ui.storage.getItem(programs.activeProgramKey), active);
  assert.equal(ui.render().some(node => node.props.label === 'Clear dated workout'), false);
  const changed = template();
  changed.weeks[0].days[0].plan = other;
  programs.startProgram(ui.storage, changed, '2026-12-14', true);
  assert.deepEqual(companion.readCalendar(ui.storage)['2026-12-15'], plan);
});

test('Copy and Move report destination one-off replacement and Move keeps sixteen-date capacity with one write', () => {
  const ui = setup('2026-11-01');
  const days = Array.from({ length: 16 }, (_, i) => shiftDay('2026-11-01', i));
  companion.schedulePlan(ui.storage, days, plan);
  ui.storage.writes.length = 0;
  ui.input(destinationLabel, '2026-11-02');
  ui.click('Review copy workout');
  assert.match(ui.text(), /replaces a dated one-off/);
  ui.click('Cancel calendar action');
  noSaved(ui);
  ui.input(destinationLabel, '2026-12-18');
  ui.click('Review move one-off');
  assert.match(ui.text(), /fills an open date/);
  assert.equal(ui.calendarWrites().length, 0);
  ui.click('Confirm calendar action');
  const moved = companion.readCalendar(ui.storage);
  assert.equal(Object.keys(moved).length, 16);
  assert.equal(Object.hasOwn(moved, '2026-11-01'), false);
  assert.deepEqual(moved['2026-12-18'], plan);
  assert.equal(ui.calendarWrites().length, 1);
});

test('program rest can swap with an open or occupied program day while preserving goals template and default', () => {
  for (const destination of ['2026-12-16', '2026-12-14']) {
    const ui = setup('2026-12-15');
    defaults(ui); program(ui);
    const library = ui.storage.getItem(programs.programsKey);
    const savedDefault = ui.storage.getItem(companion.planKey);
    const before = programs.readActive(ui.storage);
    assert.equal(ui.render().some(node => node.props.label === 'Review copy workout'), false);
    ui.input(destinationLabel, destination);
    ui.click('Review program day swap');
    noSaved(ui);
    if (destination === '2026-12-16') assert.match(ui.text(), /open program day.*source day becomes open/);
    else assert.match(ui.text(), /with workout Work/);
    ui.click('Confirm calendar action');
    const active = programs.readActive(ui.storage);
    assert.equal(active.program.weeks[0].days[dayIndex(active.start, destination)].name, 'Rest and travel');
    assert.deepEqual(active.program.weeks.map(week => week.goal), before.program.weeks.map(week => week.goal));
    assert.equal(active.program.name, before.program.name);
    assert.equal(active.program.description, before.program.description);
    assert.equal(ui.storage.getItem(programs.programsKey), library);
    assert.equal(ui.storage.getItem(companion.planKey), savedDefault);
    assert.deepEqual(companion.readCalendar(ui.storage), {});
  }
});

test('single destination is strict and Swap rejects dates outside active range or covered by one-offs', () => {
  const ui = setup('2026-12-14');
  defaults(ui); program(ui);
  for (const destination of ['', '2026-12-14', '2026-02-30', '2026-12-15,', '2026-12-15,2026-12-16', '2027-01-01']) {
    ui.input(destinationLabel, destination);
    ui.click('Review program day swap');
    assert.equal(ui.render().some(node => node.props.label === 'Confirm calendar action'), false);
    noSaved(ui);
  }
  companion.schedulePlan(ui.storage, ['2026-12-15'], plan);
  const activeRaw = ui.storage.getItem(programs.activeProgramKey);
  ui.input(destinationLabel, '2026-12-15');
  ui.click('Review program day swap');
  assert.match(ui.text(), /Clear dated one-off workouts/);
  assert.equal(ui.storage.getItem(programs.activeProgramKey), activeRaw);
});

test('pending edits and Cancel cannot produce false saved feedback or execute an old confirmation', () => {
  const ui = setup();
  defaults(ui);
  companion.schedulePlan(ui.storage, [date], other);
  ui.input(destinationLabel, '2026-12-19');
  ui.click('Review move one-off');
  const nodes = ui.render();
  const confirm = ui.control(nodes, 'Button', 'Confirm calendar action').props.onClick;
  ui.control(nodes, 'TextInput', destinationLabel).props.onChange('2026-12-20');
  confirm();
  assert.equal(Object.hasOwn(companion.readCalendar(ui.storage), date), true);
  assert.equal(Object.hasOwn(companion.readCalendar(ui.storage), '2026-12-19'), false);
  noSaved(ui);
  ui.click('Review move one-off');
  ui.click('Cancel calendar action');
  noSaved(ui);
  assert.equal(ui.control(ui.render(), 'TextInput', datesLabel).props.value, date);
  assert.equal(ui.control(ui.render(), 'TextInput', destinationLabel).props.value, '2026-12-20');
});

test('raw calendar and active changes invalidate requests and confirmations while unrelated plan changes do not affect Copy', () => {
  for (const when of ['request', 'confirm']) {
    for (const kind of ['calendar', 'active']) {
      const ui = setup();
      defaults(ui); program(ui);
      companion.schedulePlan(ui.storage, [date], plan);
      ui.input(destinationLabel, '2026-12-19');
      if (when === 'confirm') ui.click('Review copy workout');
      const label = when === 'confirm' ? 'Confirm calendar action' : 'Review copy workout';
      const callback = ui.control(ui.render(), 'Button', label).props.onClick;
      if (kind === 'calendar') companion.schedulePlan(ui.storage, ['2026-12-21'], other);
      else programs.startProgram(ui.storage, { ...template(), description: 'Changed' }, '2026-12-14', true);
      const writes = ui.storage.writes.length;
      callback();
      assert.equal(ui.storage.writes.length, writes);
      assert.equal(Object.hasOwn(companion.readCalendar(ui.storage), '2026-12-19'), false);
      noSaved(ui);
    }
  }
  const ui = setup();
  defaults(ui);
  companion.schedulePlan(ui.storage, [date], plan);
  ui.input(destinationLabel, '2026-12-19');
  ui.click('Review copy workout');
  const confirm = ui.control(ui.render(), 'Button', 'Confirm calendar action').props.onClick;
  ui.storage.setItem(companion.planKey, JSON.stringify(other));
  training.saveWorkout(ui.storage, 'Unrelated', other);
  confirm();
  assert.deepEqual(companion.readCalendar(ui.storage)['2026-12-19'], plan);
});

test('relevant source changes guard schedule request and confirmation', () => {
  for (const named of [false, true]) {
    for (const when of ['request', 'confirm']) {
      const ui = setup();
      defaults(ui);
      training.saveWorkout(ui.storage, 'Named', plan);
      if (named) ui.source('Named');
      companion.schedulePlan(ui.storage, [date], other);
      if (when === 'confirm') ui.click('Schedule selected plan');
      const label = when === 'request' ? 'Schedule selected plan' : 'Confirm calendar action';
      const callback = ui.control(ui.render(), 'Button', label).props.onClick;
      if (named) training.saveWorkout(ui.storage, 'Named', other, true);
      else ui.storage.setItem(companion.planKey, JSON.stringify(other));
      const writes = ui.calendarWrites().length;
      callback();
      assert.equal(ui.calendarWrites().length, writes);
      noSaved(ui);
    }
  }
});

test('new day selection tab reset and later revisions reject old callbacks while preserving independent drafts', () => {
  const ui = setup();
  defaults(ui);
  companion.schedulePlan(ui.storage, [date], plan);
  ui.input(datesLabel, '2026-12-20,2026-12-21');
  ui.input(destinationLabel, '2026-12-19');
  ui.click('Review copy workout');
  const old = ui.control(ui.render(), 'Button', 'Confirm calendar action').props.onClick;
  ui.select('2026-12-22');
  old();
  assert.equal(Object.hasOwn(companion.readCalendar(ui.storage), '2026-12-19'), false);
  assert.equal(ui.control(ui.render(), 'TextInput', datesLabel).props.value, '2026-12-22');
  const request = ui.control(ui.render(), 'Button', 'Schedule selected plan').props.onClick;
  ui.storage.values.set('crux.view', JSON.stringify({ tab: 'Logbook' }));
  request();
  assert.equal(Object.hasOwn(companion.readCalendar(ui.storage), '2026-12-22'), false);
  ui.reset();
  ui.source(null);
  request();
  assert.equal(Object.hasOwn(companion.readCalendar(ui.storage), '2026-12-22'), false);
});

test('selection changes cancel review and delegated launchers never claim a calendar save', () => {
  const ui = setup();
  defaults(ui);
  training.saveWorkout(ui.storage, 'Named', other);
  companion.schedulePlan(ui.storage, [date], other);
  ui.click('Schedule selected plan');
  const old = ui.control(ui.render(), 'Button', 'Confirm calendar action').props.onClick;
  ui.source('Named');
  old();
  assert.equal(ui.render().some(node => node.props.label === 'Confirm calendar action'), false);
  noSaved(ui);
  const before = ui.calendarWrites().length;
  ui.click('Choose from library');
  assert.equal(ui.calendarWrites().length, before);
  noSaved(ui);
});

test('storage guard and verified write failures are reported without false success or lost date drafts', () => {
  const ui = setup();
  defaults(ui);
  const save = ui.control(ui.render(), 'Button', 'Schedule selected plan').props.onClick;
  const get = ui.storage.getItem;
  ui.storage.getItem = key => { if (key === companion.calendarKey) throw Error('Read failure'); return get(key); };
  assert.doesNotThrow(save);
  ui.storage.getItem = get;
  assert.match(ui.text(), /Read failure/);
  ui.input(datesLabel, '2026-12-19');
  const set = ui.storage.setItem;
  ui.storage.setItem = () => {};
  ui.click('Schedule selected plan');
  ui.storage.setItem = set;
  assert.match(ui.text(), /could not be verified/);
  assert.equal(ui.control(ui.render(), 'TextInput', datesLabel).props.value, '2026-12-19');
  noSaved(ui);
});


test('Move replacing another one-off confirms and commits exactly one calendar write', () => {
  const ui = setup();
  companion.schedulePlan(ui.storage, [date], plan);
  companion.schedulePlan(ui.storage, ['2026-12-19'], other);
  ui.storage.writes.length = 0;
  ui.input(destinationLabel, '2026-12-19');
  ui.click('Review move one-off');
  assert.match(ui.text(), /2026-12-19 replaces a dated one-off/);
  assert.equal(ui.calendarWrites().length, 0);
  ui.click('Confirm calendar action');
  assert.deepEqual(companion.readCalendar(ui.storage), { '2026-12-19': plan });
  assert.equal(ui.calendarWrites().length, 1);
});


test('editing schedule dates on the pending native tree invalidates Confirm without changing destination draft', () => {
  const ui = setup();
  defaults(ui);
  companion.schedulePlan(ui.storage, [date], other);
  ui.input(destinationLabel, '2026-12-21');
  ui.click('Schedule selected plan');
  const nodes = ui.render();
  const confirm = ui.control(nodes, 'Button', 'Confirm calendar action').props.onClick;
  ui.control(nodes, 'TextInput', datesLabel).props.onChange('2026-12-20');
  const writes = ui.calendarWrites().length;
  confirm();
  assert.equal(ui.calendarWrites().length, writes);
  assert.equal(ui.control(ui.render(), 'TextInput', destinationLabel).props.value, '2026-12-21');
  assert.equal(ui.control(ui.render(), 'TextInput', datesLabel).props.value, '2026-12-20');
  noSaved(ui);
  ui.click('Schedule selected plan');
  assert.deepEqual(companion.readCalendar(ui.storage)['2026-12-20'], plan);
});
