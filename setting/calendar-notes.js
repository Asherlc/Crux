import { weekStart } from '../common/calendar.js';
import { validDate } from '../common/workouts.js';

const key = 'crux.calendarNotes';
const phases = ['Preparation', 'Base', 'Progress', 'Peak', 'Race', 'Transition'];
const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6', overflowWrap: 'anywhere' } }, [String(value)]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const card = children => View({ style: { padding: '14px', margin: '10px 0', borderRadius: '12px', backgroundColor: '#182330' } }, children);
let current = null;

function shape(value, allowed, label) {
  if (!value || typeof value !== 'object' ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
      (allowed && Object.keys(value).some(name => !allowed.includes(name)))) throw Error('Invalid ' + label);
}
function clean(value, max, label) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) throw Error(label + ' must contain printable text only');
  const result = value.trim();
  if (result.length > max) throw Error(label + ' must be at most ' + max + ' characters');
  return result;
}
function validateNotes(value) {
  shape(value, ['events', 'weeks'], 'calendar notes');
  const events = value.events === undefined ? {} : value.events;
  const weeks = value.weeks === undefined ? {} : value.weeks;
  shape(events, null, 'day events');
  shape(weeks, null, 'week notes');
  if (Object.keys(events).length > 100) throw Error('Keep at most 100 day events. Clear an old event before adding another.');
  if (Object.keys(weeks).length > 104) throw Error('Keep at most 104 weeks. Clear old week notes before adding another.');
  const result = { events: {}, weeks: {} };
  for (const date of Object.keys(events)) {
    if (!validDate(date)) throw Error('Day events need valid YYYY-MM-DD dates');
    const event = clean(events[date], 80, 'Day event');
    if (event) result.events[date] = event;
  }
  for (const monday of Object.keys(weeks)) {
    if (!validDate(monday) || weekStart(monday) !== monday) throw Error('Week notes must use a Monday date');
    const source = weeks[monday];
    shape(source, ['phase', 'goal'], 'week notes');
    const phase = source.phase === undefined ? '' : clean(source.phase, 20, 'Week phase');
    if (phase && !phases.includes(phase)) throw Error('Choose Preparation, Base, Progress, Peak, Race or Transition');
    const goal = source.goal === undefined ? '' : clean(source.goal, 120, 'Week goal');
    const row = {};
    if (phase) row.phase = phase;
    if (goal) row.goal = goal;
    if (phase || goal) result.weeks[monday] = row;
  }
  return result;
}

export function readCalendarNotes(storage) {
  const raw = storage.getItem(key);
  if (raw === null || raw === undefined) return { events: {}, weeks: {} };
  if (typeof raw !== 'string') throw Error('Calendar notes must be JSON text');
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch (_) { throw Error('Calendar notes contain invalid JSON'); }
  return validateNotes(parsed);
}
function onCalendar(storage) {
  try {
    const view = JSON.parse(storage.getItem('crux.view') || '{}');
    return view.tab === 'Workout' && view.workoutSection === 'Calendar';
  } catch (_) { return false; }
}

export function calendarNotes(storage, date, notes, refresh = () => {}) {
  if (date === null || !onCalendar(storage)) { current = null; return null; }
  if (!validDate(date)) throw Error('Select a valid calendar date');
  const monday = weekStart(date);
  const raw = storage.getItem(key);
  if (!current || current.storage !== storage || current.date !== date || current.raw !== raw) {
    current = { storage, date, raw, editor: null, draft: {}, pending: null, error: '', message: '', revision: 0 };
  }
  const state = current, revision = ++state.revision;
  const active = (checkNotes = true) => {
    try {
      return current === state && state.revision === revision && onCalendar(storage) &&
        (!checkNotes || storage.getItem(key) === raw);
    } catch (_) { return false; }
  };
  const act = action => {
    if (!active()) return;
    try { state.error = ''; action(); }
    catch (error) { state.error = error.message || String(error); }
    state.revision++;
    refresh();
  };
  const write = next => {
    const json = JSON.stringify(next);
    storage.setItem(key, json);
    if (storage.getItem(key) !== json) throw Error('Calendar notes save could not be verified');
    state.raw = json;
    state.editor = null;
    state.pending = null;
    state.message = 'Calendar notes saved.';
  };
  const review = () => {
    const next = { events: { ...notes.events }, weeks: { ...notes.weeks } };
    let exists, cleared;
    if (state.editor === 'event') {
      const event = clean(state.draft.event, 80, 'Day event');
      exists = Object.prototype.hasOwnProperty.call(notes.events, date);
      cleared = !event;
      if (event) next.events[date] = event;
      else delete next.events[date];
    } else {
      const phase = state.draft.phase;
      const goal = clean(state.draft.goal, 120, 'Week goal');
      exists = Object.prototype.hasOwnProperty.call(notes.weeks, monday);
      cleared = !phase && !goal;
      const row = {};
      if (phase) row.phase = phase;
      if (goal) row.goal = goal;
      if (cleared) delete next.weeks[monday];
      else next.weeks[monday] = row;
    }
    const checked = validateNotes(next);
    if (JSON.stringify(checked) === JSON.stringify(notes)) {
      state.editor = null; state.message = 'No changes to save.'; return;
    }
    if (exists) state.pending = { next: checked, action: cleared ? 'clear' : 'replace' };
    else write(checked);
  };
  const children = [];
  if (notes.events[date]) children.push(text(notes.events[date]));
  if (state.error) children.push(text(state.error));
  if (state.message) children.push(text(state.message));
  if (state.pending) {
    const pending = state.pending;
    const subject = state.editor === 'event' ? 'day event' : 'week notes';
    children.push(text(`${pending.action === 'clear' ? 'Clear' : 'Replace'} ${subject} for ${state.editor === 'event' ? date : monday}?`));
    if (pending.action === 'replace') {
      if (state.editor === 'event') children.push(text(pending.next.events[date]));
      else {
        const proposed = pending.next.weeks[monday];
        children.push(text('Phase · ' + (proposed.phase || 'No phase')));
        children.push(text('Goal · ' + (proposed.goal || 'No goal')));
      }
    }
    const confirmLabel = state.editor === 'event'
      ? pending.action === 'clear' ? 'Confirm event clear' : 'Confirm event replacement'
      : pending.action === 'clear' ? 'Confirm week clear' : 'Confirm week replacement';
    children.push(button(confirmLabel, () => act(() => {
      if (state.pending === pending) write(pending.next);
    })));
    children.push(button('Cancel notes change', () => act(() => { state.pending = null; })));
  } else if (state.editor) {
    const edit = (field, value) => {
      if (!active(false)) return;
      state.draft[field] = value;
      state.pending = null;
    };
    if (state.editor === 'event') {
      children.push(TextInput({ label: 'Day event', value: state.draft.event, onChange: value => edit('event', value) }));
      children.push(text('Optional trip or event. Up to 80 characters. Clear the field and Save to remove it.'));
    } else {
      children.push(text('Week of ' + monday));
      children.push(View({ style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' } },
        ['', ...phases].map(phase => button((state.draft.phase === phase ? '✓ ' : '') + (phase || 'No phase'), () => act(() => {
          state.draft.phase = phase;
        })))));
      children.push(TextInput({ label: 'Week goal', value: state.draft.goal, onChange: value => edit('goal', value) }));
      children.push(text('Optional goal up to 120 characters. Clear the goal and choose No phase to remove these week notes.'));
    }
    children.push(button(state.editor === 'event' ? 'Save day event' : 'Save week notes', () => act(review)));
    children.push(button('Cancel notes edit', () => act(() => { state.editor = null; state.pending = null; state.error = ''; })));
  } else {
    children.push(button(notes.events[date] ? 'Edit day event' : 'Add day event', () => act(() => {
      state.editor = 'event'; state.draft = { event: notes.events[date] || '' }; state.message = '';
    })));
    children.push(button(notes.weeks[monday] ? 'Edit week notes' : 'Add week notes', () => act(() => {
      state.editor = 'week'; state.draft = { phase: notes.weeks[monday]?.phase || '', goal: notes.weeks[monday]?.goal || '' }; state.message = '';
    })));
  }
  return card(children);
}
