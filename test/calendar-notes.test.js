import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readCalendarNotes } from '../setting/calendar-notes.js';
import { weekStart } from '../common/calendar.js';
import { shiftDay } from '../common/program.js';
import { validDate } from '../common/workouts.js';

const key = 'crux.calendarNotes';
const view = { tab: 'Workout', workoutSection: 'Calendar' };
const date = '2026-12-18';
const monday = '2026-12-14';
function storage(notes) {
  const values = new Map([['crux.view', JSON.stringify(view)]]);
  if (notes !== undefined) values.set(key, JSON.stringify(notes));
  const reads = [], writes = [];
  return {
    values, reads, writes,
    getItem(name) {
      assert.ok([key, 'crux.view'].includes(name), 'Unrelated storage read ' + name);
      reads.push(name);
      return values.get(name);
    },
    setItem(name, value) {
      assert.equal(name, key);
      writes.push(value);
      values.set(name, value);
    },
  };
}
function page(store = storage(), selected = date) {
  const node = type => (props, children = []) => ({ type, props, children });
  const native = { View: node('View'), Text: node('Text'), TextInput: node('TextInput'), Button: node('Button') };
  const dependencies = { weekStart, validDate, ...native };
  const source = readFileSync(new URL('../setting/calendar-notes.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  const { calendarNotes } = new Function(...Object.keys(dependencies), source + '\nreturn { calendarNotes };')(...Object.values(dependencies));
  let refreshes = 0;
  const render = () => {
    const root = calendarNotes(store, selected, readCalendarNotes(store), () => { refreshes++; });
    const walk = value => value && typeof value === 'object' ? [value, ...(value.children || []).flatMap(walk)] : [];
    return walk(root);
  };
  const control = (nodes, type, label) => {
    const found = nodes.find(value => value.type === type && value.props.label === label);
    assert.ok(found, 'Missing ' + label);
    return found;
  };
  return { store, render, control, refreshes: () => refreshes,
    select(next) { selected = next; return render(); },
    reset() { return calendarNotes(store, null); },
    click(label) { control(render(), 'Button', label).props.onClick(); },
    input(label, value) { control(render(), 'TextInput', label).props.onChange(value); },
    text() { return render().filter(node => node.type === 'Text').flatMap(node => node.children).join('\n'); },
  };
}
const authored = () => ({ events: { [date]: 'Trip to the crag', '2026-12-19': 'Other day' },
  weeks: { [monday]: { phase: 'Base', goal: 'Steady mileage' } } });

test('readCalendarNotes defaults fresh maps, trims printable text and uses real Monday boundaries', () => {
  const store = storage();
  const first = readCalendarNotes(store);
  first.events[date] = 'Changed';
  assert.deepEqual(readCalendarNotes(store), { events: {}, weeks: {} });
  store.values.set(key, JSON.stringify({ events: { [date]: '  Trip 🧗  ', '2026-12-19': '  ' },
    weeks: { [monday]: { phase: ' Base ', goal: '  Steady  ' }, '2026-12-21': {} } }));
  assert.equal(weekStart(date), monday);
  assert.deepEqual(readCalendarNotes(store), { events: { [date]: 'Trip 🧗' }, weeks: { [monday]: { phase: 'Base', goal: 'Steady' } } });
  assert.equal(weekStart('2027-01-03'), '2026-12-28');
  assert.equal(weekStart('0001-01-01'), '0001-01-01');
  const fresh = readCalendarNotes(store);
  fresh.weeks[monday].goal = 'Changed';
  assert.equal(readCalendarNotes(store).weeks[monday].goal, 'Steady');
});

test('malformed JSON, invalid maps dates phases controls and oversized UTF16 strings throw without writes', () => {
  const store = storage();
  const invalid = [null, [], 1, { extra: true }, { events: [] }, { weeks: null },
    { events: { '2026-02-30': 'Trip' } }, { events: { '2026-2-01': 'Trip' } },
    { weeks: { [date]: { goal: 'Friday key' } } }, { weeks: { [monday]: { phase: 'Build' } } },
    { weeks: { [monday]: { phase: null } } }, { weeks: { [monday]: { extra: true } } },
    { events: { [date]: '🧗'.repeat(41) } }, { weeks: { [monday]: { goal: '🧗'.repeat(61) } } },
    { events: { [date]: 123 } }, { weeks: { [monday]: { goal: false } } }];
  for (const value of invalid) {
    const raw = JSON.stringify(value);
    store.values.set(key, raw);
    assert.throws(() => readCalendarNotes(store));
    assert.equal(store.values.get(key), raw);
  }
  for (const control of ['\u0000', '\t', '\n', '\r', '\u007f']) {
    for (const value of [{ events: { [date]: 'Trip' + control } }, { weeks: { [monday]: { goal: 'Goal' + control } } }]) {
      store.values.set(key, JSON.stringify(value));
      assert.throws(() => readCalendarNotes(store), /printable/);
    }
  }
  store.values.set(key, '{broken');
  assert.throws(() => readCalendarNotes(store), /invalid JSON/);
  store.values.set(key, {});
  assert.throws(() => readCalendarNotes(store), /JSON text/);
  assert.equal(store.writes.length, 0);
});

test('collapsed section shows the complete day event without repeating week header details or rendering inputs', () => {
  const p = page(storage(authored()));
  assert.ok(p.text().includes('Trip to the crag'));
  assert.equal(p.text().includes('Steady mileage'), false);
  assert.equal(p.text().includes('Base'), false);
  assert.equal(p.render().some(node => node.type === 'TextInput'), false);
  p.click('Edit week notes');
  assert.equal(p.control(p.render(), 'TextInput', 'Week goal').props.value, 'Steady mileage');
  assert.ok(p.text().includes(monday));
  p.click('Cancel notes edit');
  assert.equal(p.store.writes.length, 0);
});

test('typing is local without notes reads refresh or writes and same-tree Save uses the latest text', () => {
  const p = page();
  p.click('Add day event');
  const nodes = p.render();
  const input = p.control(nodes, 'TextInput', 'Day event').props.onChange;
  const save = p.control(nodes, 'Button', 'Save day event').props.onClick;
  const beforeReads = p.store.reads.filter(name => name === key).length;
  const beforeRefresh = p.refreshes();
  input('First');
  input('  Final event 🧗  ');
  assert.equal(p.store.reads.filter(name => name === key).length, beforeReads);
  assert.equal(p.refreshes(), beforeRefresh);
  assert.equal(p.store.writes.length, 0);
  save();
  assert.equal(readCalendarNotes(p.store).events[date], 'Final event 🧗');
  assert.equal(p.store.writes.length, 1);
});

test('new week phase and goal preserve day events and event-only replacement preserves all week notes', () => {
  const p = page(storage({ events: authored().events, weeks: {} }));
  p.click('Add week notes');
  p.click('Progress');
  p.input('Week goal', '  Practice movement  ');
  p.click('Save week notes');
  let saved = readCalendarNotes(p.store);
  assert.deepEqual(saved.events, authored().events);
  assert.deepEqual(saved.weeks[monday], { phase: 'Progress', goal: 'Practice movement' });
  p.click('Edit day event');
  p.input('Day event', 'New trip');
  p.click('Save day event');
  assert.equal(p.store.writes.length, 1);
  assert.ok(p.text().includes(date));
  assert.ok(p.text().includes('New trip'));
  assert.equal(p.render().some(node => node.type === 'TextInput'), false);
  p.click('Confirm event replacement');
  saved = readCalendarNotes(p.store);
  assert.equal(saved.events[date], 'New trip');
  assert.equal(saved.events['2026-12-19'], 'Other day');
  assert.deepEqual(saved.weeks[monday], { phase: 'Progress', goal: 'Practice movement' });
});

test('event and week clears require distinct confirmation, omit empty rows and preserve unrelated rows', () => {
  const p = page(storage(authored()));
  p.click('Edit day event');
  p.input('Day event', '  ');
  p.click('Save day event');
  const oldClear = p.control(p.render(), 'Button', 'Confirm event clear').props.onClick;
  p.click('Cancel notes change');
  p.input('Day event', 'Corrected');
  oldClear();
  assert.equal(readCalendarNotes(p.store).events[date], 'Trip to the crag');
  p.click('Save day event');
  p.click('Confirm event replacement');
  p.click('Edit day event');
  p.input('Day event', '');
  p.click('Save day event');
  p.click('Confirm event clear');
  assert.deepEqual(readCalendarNotes(p.store).events, { '2026-12-19': 'Other day' });
  p.click('Edit week notes');
  p.click('No phase');
  p.input('Week goal', '');
  p.click('Save week notes');
  p.click('Confirm week clear');
  assert.deepEqual(readCalendarNotes(p.store), { events: { '2026-12-19': 'Other day' }, weeks: {} });
});

test('week replacement previews proposed phase and full goal with Monday date and supports Cancel', () => {
  const p = page(storage(authored()));
  p.click('Edit week notes');
  p.click('Peak');
  p.input('Week goal', 'Prepare for the complete itinerary');
  p.click('Save week notes');
  const copy = p.text();
  assert.ok(copy.includes(monday));
  assert.ok(copy.includes('Phase · Peak'));
  assert.ok(copy.includes('Goal · Prepare for the complete itinerary'));
  p.click('Cancel notes change');
  assert.equal(p.control(p.render(), 'TextInput', 'Week goal').props.value, 'Prepare for the complete itinerary');
  assert.equal(p.store.writes.length, 0);
  p.click('Save week notes');
  p.click('Confirm week replacement');
  assert.equal(readCalendarNotes(p.store).weeks[monday].phase, 'Peak');
  assert.deepEqual(readCalendarNotes(p.store).events, authored().events);
});

test('invalid text stays editable, UTF16 limits are exact and no-op saves write nothing', () => {
  const p = page();
  p.click('Add day event');
  for (const value of ['x'.repeat(81), 'Bad\ntext', 'Bad\u007ftext']) {
    p.input('Day event', value);
    p.click('Save day event');
    assert.equal(p.control(p.render(), 'TextInput', 'Day event').props.value, value);
    assert.equal(p.store.writes.length, 0);
  }
  p.input('Day event', '🧗'.repeat(40));
  p.click('Save day event');
  assert.equal(readCalendarNotes(p.store).events[date].length, 80);
  p.click('Edit day event');
  p.click('Save day event');
  assert.equal(p.store.writes.length, 1);
  p.click('Add week notes');
  p.input('Week goal', '🧗'.repeat(61));
  p.click('Save week notes');
  assert.match(p.text(), /120/);
  p.input('Week goal', '🧗'.repeat(60));
  p.click('Save week notes');
  assert.equal(readCalendarNotes(p.store).weeks[monday].goal.length, 120);
});

test('100 day events and 104 weeks are bounded with actionable errors while edits at capacity work', () => {
  const events = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [shiftDay('2026-01-01', i), 'Trip ' + i]));
  const weeks = Object.fromEntries(Array.from({ length: 104 }, (_, i) => [shiftDay('2024-01-01', i * 7), { goal: 'Week ' + i }]));
  const p = page(storage({ events, weeks }));
  assert.equal(Object.keys(readCalendarNotes(p.store).events).length, 100);
  assert.equal(Object.keys(readCalendarNotes(p.store).weeks).length, 104);
  p.click('Add day event');
  p.input('Day event', 'At capacity');
  p.click('Save day event');
  assert.match(p.text(), /100 day events.*Clear an old event/);
  assert.equal(p.store.writes.length, 0);
  p.click('Cancel notes edit');
  p.click('Add week notes');
  p.input('Week goal', 'At capacity');
  p.click('Save week notes');
  assert.match(p.text(), /104 weeks.*Clear old week notes/);
  p.select('2026-01-01');
  p.click('Edit day event');
  p.input('Day event', 'Updated existing');
  p.click('Save day event');
  p.click('Confirm event replacement');
  assert.equal(Object.keys(readCalendarNotes(p.store).events).length, 100);
  p.store.values.set(key, JSON.stringify({ events: { ...events, [date]: 'Overflow' }, weeks }));
  assert.throws(() => readCalendarNotes(p.store), /100/);
});

test('day tab reset and same-day rerenders invalidate old editor callbacks and pending confirmations', () => {
  const p = page(storage(authored()));
  p.click('Edit day event');
  const nodes = p.render();
  const oldInput = p.control(nodes, 'TextInput', 'Day event').props.onChange;
  const oldSave = p.control(nodes, 'Button', 'Save day event').props.onClick;
  p.select('2026-12-19');
  p.click('Edit day event');
  oldInput('Stale day'); oldSave();
  assert.equal(p.control(p.render(), 'TextInput', 'Day event').props.value, 'Other day');
  p.input('Day event', 'New second day');
  p.click('Save day event');
  const confirm = p.control(p.render(), 'Button', 'Confirm event replacement').props.onClick;
  p.store.values.set('crux.view', JSON.stringify({ tab: 'Logbook' }));
  confirm();
  assert.equal(p.store.writes.length, 0);
  p.reset();
  p.store.values.set('crux.view', JSON.stringify(view));
  p.select(date);
  confirm();
  assert.equal(p.store.writes.length, 0);
  p.click('Edit day event');
  const firstTree = p.render();
  const stale = p.control(firstTree, 'TextInput', 'Day event').props.onChange;
  p.render();
  stale('Older rendered input');
  assert.equal(p.control(p.render(), 'TextInput', 'Day event').props.value, 'Trip to the crag');
});

test('newer raw notes or storage read failure prevent stale commits without throwing from native callbacks', () => {
  const p = page(storage(authored()));
  p.click('Edit day event');
  p.input('Day event', 'Draft');
  p.click('Save day event');
  const confirm = p.control(p.render(), 'Button', 'Confirm event replacement').props.onClick;
  const external = authored();
  external.weeks[monday].goal = 'External edit';
  p.store.values.set(key, JSON.stringify(external));
  confirm();
  assert.equal(p.store.writes.length, 0);
  assert.equal(readCalendarNotes(p.store).weeks[monday].goal, 'External edit');
  p.render();
  p.click('Edit day event');
  const save = p.control(p.render(), 'Button', 'Save day event').props.onClick;
  const get = p.store.getItem;
  p.store.getItem = name => { if (name === key) throw Error('Read failed'); return get(name); };
  assert.doesNotThrow(save);
  assert.equal(p.store.writes.length, 0);
  p.store.getItem = get;
  p.store.values.set(key, '{broken');
  assert.throws(() => readCalendarNotes(p.store), /invalid JSON/);
  assert.doesNotThrow(save);
  assert.equal(p.store.values.get(key), '{broken');
});

test('failed and unverified writes retain the editor draft, with successful retry writing only authored notes', () => {
  const p = page();
  p.click('Add day event');
  p.input('Day event', 'Recoverable');
  const set = p.store.setItem;
  p.store.setItem = () => { throw Error('Storage full'); };
  p.click('Save day event');
  assert.match(p.text(), /Storage full/);
  assert.equal(p.control(p.render(), 'TextInput', 'Day event').props.value, 'Recoverable');
  p.store.setItem = () => {};
  p.click('Save day event');
  assert.match(p.text(), /could not be verified/);
  p.store.setItem = set;
  p.click('Save day event');
  assert.deepEqual(readCalendarNotes(p.store), { events: { [date]: 'Recoverable' }, weeks: {} });
  assert.equal(p.store.writes.length, 1);
});
