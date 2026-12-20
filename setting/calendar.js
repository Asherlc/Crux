import { historyMode } from '../common/load.js';
import { calendarWeek } from '../common/calendar.js';
import { shiftDay } from '../common/program.js';
import { localDate, validDate } from '../common/workouts.js';
import { readCalendarNotes, calendarNotes } from './calendar-notes.js';
import { calendarActions } from './calendar-actions.js';

const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.5', overflowWrap: 'anywhere' } }, [String(value)]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const row = children => View({ style: { display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '6px 0' } }, children);
const duration = ms => `${Math.floor(ms / 60000)}m ${Math.floor(ms / 1000) % 60}s`;
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
let current = null;
function onCalendar(storage) {
  try {
    const view = JSON.parse(storage.getItem('crux.view') || '{}');
    return view.tab === 'Workout' && view.workoutSection === 'Calendar';
  } catch (_) { return false; }
}
function resetChildren(storage) {
  calendarNotes(storage, null);
  calendarActions(storage, null);
}
function shifted(date, days) {
  try { return shiftDay(date, days); } catch (_) { return null; }
}

export function calendarView(storage, context, refresh = () => {}) {
  if (!context || !onCalendar(storage)) {
    resetChildren(storage);
    if (current?.storage === storage) current = null;
    return null;
  }
  if (!current || current.storage !== storage) {
    const date = validDate(context.initialDate) ? context.initialDate : localDate();
    current = { storage, date, draft: date, error: '', page: 0, dated: false, datedPage: 0, revision: 0 };
  }
  const state = current, revision = ++state.revision;
  const active = () => current === state && state.revision === revision && onCalendar(storage);
  const redraw = () => { if (active()) { state.revision++; refresh(); } };
  const act = (action, shouldRedraw = true) => {
    if (!active()) return;
    try { action(); state.error = ''; } catch (error) { state.error = error.message || String(error); }
    if (shouldRedraw) redraw();
  };
  const select = date => {
    if (!validDate(date)) throw Error('Enter a local date as YYYY-MM-DD');
    resetChildren(storage);
    state.date = date; state.draft = date; state.page = 0;
  };
  let model;
  try { model = calendarWeek(state.date, context.active, context.calendar, context.history); }
  catch (error) { return View({}, [text('Calendar unavailable'), text(error.message || String(error))]); }
  const monday = model.start, today = localDate();
  let notes = null, noteError = '';
  try { notes = readCalendarNotes(storage); }
  catch (error) { noteError = error.message || String(error); calendarNotes(storage, null); }
  const weekNote = notes?.weeks[monday];
  const previous = shifted(state.date, -7), next = shifted(state.date, 7);
  const children = [text(`Week ${model.start} – ${model.days[model.days.length - 1].date}`),
    row([...(previous ? [button('Previous week', () => act(() => select(previous)))] : []),
      button('Today', () => act(() => select(localDate()))),
      ...(next ? [button('Next week', () => act(() => select(next)))] : [])]),
    TextInput({ label: 'Go to date (YYYY-MM-DD)', value: state.draft, onChange: value => { if (active()) state.draft = String(value); } }),
    button('Go to date', () => act(() => select(state.draft))),
    ...(state.error ? [text(state.error)] : []),
    text(`${count(model.sessions, 'session')} · active ${duration(model.activeMs)}`),
    text(model.planned ? `${model.completed}/${model.planned} workout ${model.planned === 1 ? 'day' : 'days'} complete · ${model.partial} partial` : 'No workouts planned'),
    ...(model.repGoal ? [text(`${model.reps}/${model.repGoal} matched reps`)] : []),
    ...(model.holdGoal ? [text(`${model.holds}/${model.holdGoal} timed holds`)] : []),
    ...(weekNote?.phase ? [text(`Week phase · ${weekNote.phase}`)] : []),
    ...(weekNote?.goal ? [text(`Week goal · ${weekNote.goal}`)] : []),
  ];
  for (const [index, day] of model.days.entries()) {
    const selected = day.date === state.date;
    const weekday = weekdays[index];
    const label = day.slot ? day.slot.plan ? `Planned · ${day.slot.name}` : day.slot.name.toLowerCase() === 'rest' ? 'Rest' : `Rest · ${day.slot.name}` : 'Open';
    const progress = day.progress ? `${day.progress.done}/${day.progress.goal} ${day.progress.unit}` : day.slot?.plan ? 'No recorded match' : '';
    children.push(View({ style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', padding: '6px 0', borderBottom: '1px solid #304253' } }, [
      button(`${selected ? '✓ ' : ''}${weekday} ${day.date.slice(5)}${day.date === today ? ' · Today' : ''}`, () => act(() => select(day.date))),
      View({ style: { flex: '1 1 140px', minWidth: 0 } }, [text([label, progress, count(day.entries.length, 'session'), notes?.events[day.date] ? 'Event' : ''].filter(Boolean).join(' · '))]),
    ]));
  }
  const day = model.days.find(day => day.date === state.date);
  children.push(text(`Selected · ${state.date}`));
  if (day.slot) {
    children.push(text(day.oneOff ? 'One-off workout' : `Program · ${context.active?.program.name || 'Unnamed'}${day.slot.week ? ` · week ${day.slot.week}` : ''}`), text(day.slot.name));
    if (day.slot.goal) children.push(text(`Program goal · ${day.slot.goal}`));
    if (day.slot.plan) children.push(text(day.date + ' · ' + context.summary(day.slot.plan)));
    else children.push(text('Rest or note day'));
  } else children.push(text('Open day · no scheduled workout'), text('On open days, Load workout can use the saved default.'));
  const entries = day.entries, pages = Math.max(1, Math.ceil(entries.length / 5));
  state.page = Math.min(state.page, pages - 1);
  children.push(text(`Recorded · ${count(entries.length, 'session')}`));
  for (const entry of entries.slice(state.page * 5, state.page * 5 + 5)) {
    const session = entry.session;
    const label = entry.title || session.title || new Date(session.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    children.push(button(`${historyMode(session.mode)} · ${label}`, () => act(() => context.openEntry(session.startedAt, state.date), false)));
  }
  if (pages > 1) children.push(row([
    ...(state.page > 0 ? [button('Previous sessions', () => act(() => { state.page--; }))] : []),
    text(`Sessions ${state.page + 1}/${pages}`),
    ...(state.page + 1 < pages ? [button('Next sessions', () => act(() => { state.page++; }))] : []),
  ]));
  if (notes) {
    const noteView = calendarNotes(storage, state.date, notes, redraw);
    if (noteView) children.push(noteView);
  }
  if (noteError) children.push(text(`Calendar notes unavailable · ${noteError}`));
  const actions = calendarActions(storage, day, context, redraw);
  if (actions) children.push(actions);
  children.push(button(state.dated ? 'Close dated workouts and events' : 'Dated workouts and events', () => act(() => { state.dated = !state.dated; })));
  if (state.dated) {
    const dates = [...new Set([...Object.keys(context.calendar), ...Object.keys(notes?.events || {})])].filter(validDate).sort();
    const pageCount = Math.max(1, Math.ceil(dates.length / 5));
    state.datedPage = Math.min(state.datedPage, pageCount - 1);
    if (!dates.length) children.push(text('No one-off workouts or saved events'));
    for (const date of dates.slice(state.datedPage * 5, state.datedPage * 5 + 5)) {
      const labels = [Object.prototype.hasOwnProperty.call(context.calendar, date) ? 'Workout' : '', notes?.events[date] ? 'Event' : ''].filter(Boolean).join(' · ');
      children.push(button(`${date} · ${labels}`, () => act(() => select(date))));
    }
    if (pageCount > 1) children.push(row([
      ...(state.datedPage > 0 ? [button('Previous dates', () => act(() => { state.datedPage--; }))] : []),
      text(`Dates ${state.datedPage + 1}/${pageCount}`),
      ...(state.datedPage + 1 < pageCount ? [button('Next dates', () => act(() => { state.datedPage++; }))] : []),
    ]));
  }
  return View({}, children);
}
