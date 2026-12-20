import { historyMode } from '../common/load.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as calendar from '../common/calendar.js';
import * as program from '../common/program.js';
import * as workouts from '../common/workouts.js';
import * as sessions from '../common/session.js';
import { calendarView as realCalendarView } from '../setting/calendar.js';

const source = readFileSync(new URL('../setting/calendar.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const all = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children || []).flatMap(all)];
const texts = tree => all(tree).filter(node => node.type === 'Text').flatMap(node => node.children);
const labels = tree => all(tree).filter(node => node.type === 'Button').map(node => node.props.label);
const plan = workouts.validatePlan({ discipline: 'lead', system: 'YDS', grade: '5.9', reps: 2, restSeconds: 0 });
const hangPlan = workouts.validatePlan({ exercises: [{ discipline: 'hangboard', name: 'Edge', reps: 1, climbSeconds: 5, restSeconds: 0 }], rounds: 1 });
function recorded(date, count = 0, mode = 'Indoor', offset = 0) {
  const startedAt = new Date(date + 'T12:00:00').getTime() + offset;
  const s = sessions.createSession(mode, startedAt);
  s.plan = mode === 'Hangboard' ? hangPlan : plan;
  s.planStartedAt = startedAt;
  if (mode !== 'Hangboard') for (let i = 0; i < count; i++) {
    sessions.startAttempt(s, startedAt + 1000 + i * 10000, { grade: '5.9', system: 'YDS' });
    sessions.finishAttempt(s, startedAt + 5000 + i * 10000, { style: 'Redpoint' });
  }
  sessions.finishSession(s, startedAt + (mode === 'Hangboard' ? 10000 : 60000));
  return { session: s };
}
function harness(changes = {}) {
  const data = new Map([['crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Calendar' })]]), reads = [], calls = [];
  const storage = { getItem(key) { reads.push(key); return data.get(key); }, setItem() { throw Error('Parent must not write'); } };
  const node = type => (props, children = []) => ({ type, props, children });
  const native = { historyMode, View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput') };
  let notes = { events: {}, weeks: {} }, noteError = '', refreshes = 0;
  const dependencies = { ...native, ...calendar, ...program, ...workouts,
    readCalendarNotes() { calls.push(['readNotes']); if (noteError) throw Error(noteError); return notes; },
    calendarNotes(storage, date, value, refresh) { calls.push(['notes', date]); return date === null ? null : native.View({}, [native.Text({}, [value.events[date] || 'Notes launcher']), native.Button({ label: 'Child note refresh', onClick: refresh })]); },
    calendarActions(storage, day, context, refresh) { calls.push(['actions', day?.date || null]); return day ? native.View({}, [native.Text({}, ['Actions']), native.Button({ label: 'Child action refresh', onClick: refresh })]) : null; },
  };
  const calendarView = new Function(...Object.keys(dependencies), source + '\nreturn calendarView;')(...Object.values(dependencies));
  const context = { history: [], active: null, calendar: {}, saved: plan, summary: value => workouts.targets(value).map(target => target.grade || target.name).join(', '),
    scheduleName: null, initialDate: '2026-12-16', chooseLibrary: date => calls.push(['library', date]), useDefault: () => calls.push(['default']),
    openEntry(id, date) { calls.push(['open', id, date]); data.set('crux.view', JSON.stringify({ tab: 'Logbook', selected: id })); }, ...changes };
  const render = () => calendarView(storage, context, () => { refreshes++; });
  const find = (tree, label) => { const node = all(tree).find(node => node.type === 'Button' && node.props.label === label); assert.ok(node, label); return node.props.onClick; };
  const click = label => find(render(), label)();
  const dateButton = (tree, date) => { const node = all(tree).find(node => node.type === 'Button' && /^(?:✓ )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) /.test(node.props.label) && node.props.label.includes(date.slice(5))); assert.ok(node, date); return node.props.onClick; };
  return { context, data, reads, calls, render, click, find, dateButton, calendarView, storage,
    input(tree, value) { const node = all(tree).find(node => node.type === 'TextInput'); assert.ok(node); node.props.onChange(value); },
    notes(value) { notes = value; }, noteError(value) { noteError = value; }, refreshes: () => refreshes,
  };
}

test('weekly calendar has seven compact native rows, Monday alignment and no scheduled default', () => {
  const h = harness(), tree = h.render();
  assert.ok(texts(tree).includes('Week 2026-12-14 – 2026-12-20'));
  const days = labels(tree).filter(label => /^(?:✓ )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) /.test(label));
  assert.deepEqual(days.map(label => label.replace(' · Today', '')), ['Mon 12-14', 'Tue 12-15', '✓ Wed 12-16', 'Thu 12-17', 'Fri 12-18', 'Sat 12-19', 'Sun 12-20']);
  assert.ok(texts(tree).includes('No workouts planned'));
  assert.ok(texts(tree).includes('On open days, Load workout can use the saved default.'));
  assert.equal(labels(tree).includes('Choose library workout'), false);
  assert.equal(labels(tree).includes('Use saved default'), false);
  assert.ok(all(tree).some(node => node.props.style?.minWidth === 0));
  assert.ok(all(tree).every(node => (node.children || []).every(child => child !== null && child !== undefined)));
  assert.ok(h.reads.every(key => key === 'crux.view'));
});

test('actual week metrics include best plan completion, partial climbing, Hangboard and excluded volume', () => {
  const complete = recorded('2026-12-14', 2), partial = recorded('2026-12-15', 1), hang = recorded('2026-12-16', 0, 'Hangboard');
  const extra = recorded('2026-12-17'); extra.trainingExcluded = true;
  const h = harness({ history: [complete, partial, hang, extra], calendar: { '2026-12-14': plan, '2026-12-15': plan, '2026-12-16': hangPlan } });
  const tree = h.render(), output = texts(tree);
  assert.ok(output.includes('4 sessions · active 3m 10s'));
  assert.ok(output.includes('2/3 workout days complete · 1 partial'));
  assert.ok(output.includes('3/4 matched reps')); assert.ok(output.includes('1/1 timed holds'));
  assert.ok(output.some(value => value.includes('2/2 reps recorded')));
  assert.ok(output.some(value => value.includes('1/2 reps recorded')));
  const before = JSON.stringify(h.context.history);
  h.context.history = [extra];
  assert.ok(texts(h.render()).includes('1 session · active 1m 0s'));
  assert.equal(JSON.stringify([complete, partial, hang, extra]), before);
});

test('rest rows do not repeat Rest and child sections render once after actual session choices', () => {
  const entry = recorded('2026-12-16');
  const h = harness({ history: [entry], active: { start: '2026-12-14', program: { name: 'Base', weeks: [{ goal: 'Consistency', days: [{ name: 'Rest' }, null, { name: 'Circuit', plan }, null, null, null, null] }] } } });
  h.notes({ events: { '2026-12-16': 'Trip to the crag with the whole club' }, weeks: { '2026-12-14': { phase: 'Base', goal: 'Easy volume' } } });
  const tree = h.render(), output = texts(tree);
  assert.ok(output.includes('Rest · 0 sessions'));
  assert.equal(output.some(value => value.includes('Rest · Rest')), false);
  assert.equal(output.filter(value => value === 'Week phase · Base').length, 1);
  assert.equal(output.filter(value => value === 'Week goal · Easy volume').length, 1);
  assert.ok(output.includes('Trip to the crag with the whole club'));
  assert.equal(h.calls.filter(call => call[0] === 'notes' && call[1] !== null).length, 1);
  assert.equal(h.calls.filter(call => call[0] === 'actions' && call[1] !== null).length, 1);
  const sessionIndex = all(tree).findIndex(node => node.type === 'Button' && node.props.label.startsWith('Climbing ·'));
  assert.ok(sessionIndex < all(tree).findIndex(node => node.children?.includes('Trip to the crag with the whole club')));
  assert.ok(sessionIndex < all(tree).findIndex(node => node.children?.includes('Actions')));
});

test('date typing does not rerender or compute history and same-tree Apply validates exact local dates', () => {
  const h = harness(), tree = h.render(), reads = h.calls.length, refreshes = h.refreshes();
  const field = all(tree).find(node => node.type === 'TextInput');
  for (const value of ['2', '2026-', '2026-02-30']) h.input(tree, value);
  assert.equal(h.refreshes(), refreshes); assert.equal(h.calls.length, reads);
  assert.equal(all(tree).find(node => node.type === 'TextInput'), field);
  h.find(tree, 'Go to date')();
  assert.ok(texts(h.render()).includes('Enter a local date as YYYY-MM-DD'));
  const retry = h.render(); h.input(retry, '2026-03-08'); h.find(retry, 'Go to date')();
  assert.ok(texts(h.render()).includes('Selected · 2026-03-08'));
  h.click('Next week'); assert.ok(texts(h.render()).includes('Selected · 2026-03-15'));
  h.click('Previous week'); assert.ok(texts(h.render()).includes('Selected · 2026-03-08'));
});

test('old render, changed tab, date selection and child refresh callbacks are stale-safe and reset on exit', () => {
  const h = harness(), tree = h.render(), old = h.find(tree, 'Next week'), child = h.find(tree, 'Child action refresh');
  h.render(); old(); child(); assert.equal(h.refreshes(), 0);
  const next = h.render(), oldInput = all(next).find(node => node.type === 'TextInput').props.onChange;
  h.dateButton(next, '2026-12-18')(); oldInput('2020-01-01');
  assert.ok(texts(h.render()).includes('Selected · 2026-12-18'));
  const fresh = h.find(h.render(), 'Next week');
  h.data.set('crux.view', JSON.stringify({ tab: 'Trends' })); fresh();
  assert.equal(h.calendarView(h.storage, h.context, () => {}), null);
  assert.ok(h.calls.some(call => call[0] === 'notes' && call[1] === null));
  assert.ok(h.calls.some(call => call[0] === 'actions' && call[1] === null));
  h.data.set('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Calendar' }));
  assert.ok(texts(h.render()).includes('Selected · 2026-12-16'));
});

test('actual entries are bounded to five, preserve order and open exact entry without Calendar redraw', () => {
  const entries = Array.from({ length: 8 }, (_, i) => ({ ...recorded('2026-12-16', 0, 'Indoor', i * 100000), title: 'Visit ' + i }));
  const h = harness({ history: entries }), tree = h.render();
  assert.equal(labels(tree).filter(value => value.startsWith('Climbing ·')).length, 5);
  h.click('Next sessions'); const next = h.render();
  assert.deepEqual(labels(next).filter(value => value.startsWith('Climbing ·')), ['Climbing · Visit 5', 'Climbing · Visit 6', 'Climbing · Visit 7']);
  const before = h.refreshes(); h.find(next, 'Climbing · Visit 6')();
  assert.equal(h.refreshes(), before);
  assert.ok(h.calls.some(call => call[0] === 'open' && call[1] === entries[6].session.startedAt && call[2] === '2026-12-16'));
});

test('dated workout and event finder pages five unique dates and jumps without repeated summaries', () => {
  const dates = Array.from({ length: 16 }, (_, i) => program.shiftDay('2026-12-01', i));
  const h = harness({ calendar: Object.fromEntries(dates.map(date => [date, plan])) });
  h.notes({ events: { '2026-12-01': 'Trip', '2027-01-01': 'Meet' }, weeks: {} });
  h.click('Dated workouts and events');
  assert.equal(labels(h.render()).filter(label => /^\d{4}-\d{2}-\d{2} ·/.test(label)).length, 5);
  assert.ok(labels(h.render()).includes('2026-12-01 · Workout · Event'));
  h.click('Next dates'); h.click('Next dates'); h.click('Next dates');
  assert.ok(labels(h.render()).includes('2027-01-01 · Event'));
  h.click('2027-01-01 · Event');
  assert.ok(texts(h.render()).includes('Selected · 2027-01-01'));
  assert.ok(texts(h.render()).includes('Meet'));
});

test('notes read errors omit only notes and keep actions, week navigation and entries usable', () => {
  const h = harness({ history: [recorded('2026-12-16')] }); h.noteError('Damaged notes');
  const tree = h.render();
  assert.ok(texts(tree).includes('Calendar notes unavailable · Damaged notes'));
  assert.ok(texts(tree).includes('Actions'));
  assert.ok(labels(tree).some(label => label.startsWith('Climbing ·')));
  h.find(tree, 'Next week')(); assert.ok(texts(h.render()).includes('Selected · 2026-12-23'));
});

test('supported-year boundaries omit unsafe navigation and overflow days while Today remains reachable', () => {
  const first = harness({ initialDate: '0001-01-01' });
  assert.equal(labels(first.render()).includes('Previous week'), false);
  assert.ok(labels(first.render()).includes('Next week'));
  const last = harness({ initialDate: '9999-12-31' });
  assert.equal(labels(last.render()).includes('Next week'), false);
  assert.equal(labels(last.render()).filter(label => /^(?:✓ )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) /.test(label)).length, 5);
  last.click('Today');
  assert.ok(texts(last.render()).includes('Selected · ' + workouts.localDate()));
  const invalid = harness({ initialDate: '2026-02-30' });
  assert.ok(texts(invalid.render()).includes('Selected · ' + workouts.localDate()));
});


test('real child modules show full event and weekly notes once, reset on date changes and navigate library safely', () => {
  const previous = Object.fromEntries(['View', 'Text', 'Button', 'TextInput'].map(name => [name, globalThis[name]]));
  for (const type of Object.keys(previous)) globalThis[type] = (props, children = []) => ({ type, props, children });
  const values = new Map([
    ['crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Calendar' })],
    ['crux.calendarNotes', JSON.stringify({ events: { '2026-12-16': 'A full local event with the climbing club' }, weeks: { '2026-12-14': { phase: 'Base', goal: 'Enjoy the rock' } } })],
  ]);
  const store = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  let refreshed = 0, chosen = null;
  const context = { history: [], active: { start: '2026-12-14', program: { name: 'Winter base', weeks: [{ goal: 'Steady climbing', days: [null, null, { name: 'Lead circuit', plan }, { name: 'Rest' }, null, null, null] }] } }, calendar: {}, saved: plan, summary: () => 'Two lead climbs',
    initialDate: '2026-12-16', scheduleName: null, useDefault() {}, openEntry() {},
    chooseLibrary(date) { chosen = date; values.set('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Library' })); } };
  const render = () => realCalendarView(store, context, () => { refreshed++; });
  const button = (tree, label) => { const value = all(tree).find(node => node.type === 'Button' && node.props.label === label); assert.ok(value, label); return value.props.onClick; };
  try {
    let tree = render();
    assert.ok(texts(tree).includes('A full local event with the climbing club'));
    assert.equal(texts(tree).filter(value => value === 'Week phase · Base').length, 1);
    assert.equal(texts(tree).filter(value => value === 'Week goal · Enjoy the rock').length, 1);
    assert.equal(labels(tree).filter(label => label === 'Choose from library').length, 1);
    assert.equal(labels(tree).filter(label => label === 'Use saved default').length, 1);
    assert.equal(texts(tree).filter(value => value === '2026-12-16 · Two lead climbs').length, 1);
    assert.equal(texts(tree).filter(value => value === 'Program goal · Steady climbing').length, 1);
    assert.ok(texts(tree).includes('Lead circuit'));
    assert.ok(texts(tree).includes('Program · Winter base · week 1'));
    assert.ok(texts(tree).includes('0/1 workout day complete · 0 partial'));
    assert.ok(texts(tree).indexOf('2026-12-16 · Two lead climbs') < texts(tree).indexOf('Recorded · 0 sessions'));
    assert.equal(texts(tree).includes('On open days, Load workout can use the saved default.'), false);
    context.calendar = { '2026-12-16': plan }; tree = render();
    assert.ok(texts(tree).includes('One-off workout'));
    assert.equal(texts(tree).filter(value => value === '2026-12-16 · Two lead climbs').length, 1);
    assert.equal(texts(tree).some(value => value.startsWith('Program goal ·')), false);
    context.calendar = {}; tree = render();
    button(tree, 'Edit day event')(); tree = render();
    assert.ok(all(tree).some(node => node.type === 'TextInput' && node.props.label === 'Day event'));
    button(tree, 'Thu 12-17')(); tree = render();
    assert.ok(texts(tree).includes('Rest or note day'));
    assert.ok(texts(tree).includes('Program · Winter base · week 1'));
    assert.equal(texts(tree).includes('2026-12-16 · Two lead climbs'), false);
    assert.equal(texts(tree).includes('On open days, Load workout can use the saved default.'), false);
    assert.equal(all(tree).some(node => node.type === 'TextInput' && node.props.label === 'Day event'), false);
    const before = refreshed;
    button(tree, 'Choose from library')();
    assert.equal(chosen, '2026-12-17'); assert.equal(refreshed, before);
    assert.equal(render(), null);
  } finally {
    realCalendarView(store, null);
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name]; else globalThis[name] = value;
    }
  }
});


test('single completed workout uses singular day and open selection alone explains saved default', () => {
  const h = harness({ calendar: { '2026-12-16': plan }, history: [recorded('2026-12-16', 2)] });
  let tree = h.render();
  assert.ok(texts(tree).includes('1/1 workout day complete · 0 partial'));
  assert.equal(texts(tree).includes('On open days, Load workout can use the saved default.'), false);
  h.dateButton(tree, '2026-12-17')(); tree = h.render();
  assert.ok(texts(tree).includes('Open day · no scheduled workout'));
  assert.ok(texts(tree).includes('On open days, Load workout can use the saved default.'));
});
