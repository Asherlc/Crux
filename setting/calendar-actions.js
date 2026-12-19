import { readDefaultPlan, schedulePlan, clearScheduledPlan, reschedulePlan, calendarKey, planKey } from '../common/companion.js';
import { activeProgramKey, scheduledDay } from '../common/programs.js';
import { libraryKey, readWorkout } from '../common/training.js';
import { dayIndex } from '../common/program.js';
import { validDate } from '../common/workouts.js';

const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6', overflowWrap: 'anywhere' } }, [String(value)]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
let current = null;

export function calendarActions(storage, day, context, refresh = () => {}) {
  if (!day) { current = null; return null; }
  const selection = context.scheduleName || null;
  if (!current || current.storage !== storage || current.date !== day.date) {
    current = { storage, date: day.date, selection, revision: 0, dates: day.date, destination: '', pending: null, message: '' };
  }
  const state = current, revision = ++state.revision;
  const onPage = () => {
    if (current !== state || state.revision !== revision || (context.scheduleName || null) !== selection) return false;
    try {
      const view = JSON.parse(storage.getItem('crux.view') || '{}');
      return view.tab === 'Workout' && view.workoutSection === 'Calendar' && (view.scheduleName || null) === selection;
    } catch (_) { return false; }
  };
  if (!onPage()) { current = null; return null; }
  const sourceKey = selection ? libraryKey : planKey;
  let calendarRaw, activeRaw, sourceRaw;
  try {
    calendarRaw = storage.getItem(calendarKey);
    activeRaw = storage.getItem(activeProgramKey);
    sourceRaw = storage.getItem(sourceKey);
  } catch (_) { return View({}, [text('Calendar actions unavailable. Reload and try again.')]); }
  if (state.selection !== selection || (state.pending && (state.pending.calendarRaw !== calendarRaw ||
      state.pending.activeRaw !== activeRaw || (state.pending.action === 'schedule' && state.pending.sourceRaw !== sourceRaw)))) {
    state.pending = null;
    state.message = 'Calendar or selection changed. Review the action again.';
  }
  state.selection = selection;
  const act = action => {
    if (!onPage()) return;
    try { state.message = ''; action(); }
    catch (error) { state.message = error.message || String(error); state.pending = null; }
    state.revision++;
    refresh();
  };
  const unchanged = (snapshot, scheduling = false) => {
    if (storage.getItem(calendarKey) !== snapshot.calendarRaw || storage.getItem(activeProgramKey) !== snapshot.activeRaw ||
        (scheduling && storage.getItem(sourceKey) !== snapshot.sourceRaw)) {
      throw Error('Calendar or selected plan changed. Review the action again.');
    }
  };
  const snapshot = { calendarRaw, activeRaw, sourceRaw };
  const edit = (field, value) => {
    if (!onPage()) return;
    state[field] = String(value);
    state.pending = null;
    state.message = '';
  };
  const delegate = action => {
    if (!onPage()) return;
    state.pending = null; state.message = ''; state.revision++;
    action();
  };
  const calendar = context.calendar, active = context.active;
  const oneOff = own(calendar, day.date);
  const source = scheduledDay(active, calendar, day.date);
  const destinationImpact = date => {
    if (own(calendar, date)) return `${date} replaces a dated one-off workout.`;
    const slot = scheduledDay(active, calendar, date);
    return slot ? `${date} masks program ${slot.plan ? 'workout' : 'rest or note'} ${slot.name}.` : `${date} fills an open date.`;
  };
  const saved = () => { state.pending = null; state.message = 'Saved on this phone. Watch resync may be needed.'; };
  const review = action => act(() => {
    unchanged(snapshot, action === 'schedule');
    const pending = { ...snapshot, action };
    if (action === 'schedule') {
      const dates = state.dates.split(',').map(value => value.trim());
      if (!dates.length || dates.some(date => !validDate(date))) throw Error('Enter valid YYYY-MM-DD dates without blanks or trailing commas.');
      pending.dates = [...new Set(dates)];
      pending.plan = selection ? readWorkout(storage, selection) : readDefaultPlan(storage);
      if (!pending.plan) throw Error('No saved default plan is available. Choose a library workout.');
      const affected = pending.dates.some(date => own(calendar, date) || scheduledDay(active, calendar, date));
      if (!affected) { schedulePlan(storage, pending.dates, pending.plan); saved(); return; }
      pending.impact = `Schedule ${selection || 'saved default'} on ${pending.dates.join(', ')}. ` + pending.dates.map(destinationImpact).join(' ');
    } else if (action === 'clear') {
      if (!oneOff) throw Error('The dated workout no longer exists.');
      const revealed = scheduledDay(active, {}, day.date);
      pending.impact = `Clear the dated workout on ${day.date}. ` + (revealed
        ? `Program ${revealed.plan ? 'workout' : 'rest or note'} ${revealed.name} will be visible again.` : 'This leaves an open date.');
    } else {
      pending.destination = state.destination.trim();
      if (!validDate(pending.destination) || pending.destination === day.date) throw Error('Choose a distinct valid YYYY-MM-DD destination date.');
      if (action === 'swap') {
        if (oneOff || own(calendar, pending.destination)) throw Error('Clear dated one-off workouts before swapping program days.');
        if (!active || !source) throw Error('Source program day no longer exists.');
        const index = dayIndex(active.start, pending.destination);
        if (index < 0 || index >= active.program.weeks.length * 7) throw Error('Destination must be within the active program.');
        const destination = scheduledDay(active, calendar, pending.destination);
        pending.impact = `Swap program ${source.plan ? 'workout' : 'rest or note'} ${source.name} on ${day.date} with ` +
          (destination ? `${destination.plan ? 'workout' : 'rest or note'} ${destination.name} on ${pending.destination}.`
            : `the open program day on ${pending.destination}. The source day becomes open.`);
      } else {
        if (!source?.plan || (action === 'move' && !oneOff)) throw Error('Source workout no longer exists.');
        pending.impact = `${action === 'copy' ? 'Copy workout' : 'Move dated one-off'} from ${day.date} to ${pending.destination}. ` + destinationImpact(pending.destination);
      }
    }
    state.pending = pending;
  });
  const children = [
    text(selection ? `Scheduling source · Library workout ${selection}` : context.saved ? 'Scheduling source · Saved default' : 'No saved default. Choose a library workout.'),
    button('Use saved default', () => delegate(() => context.useDefault())),
    button('Choose from library', () => delegate(() => context.chooseLibrary(day.date))),
    TextInput({ label: 'Dates (YYYY-MM-DD, comma separated)', value: state.dates, onChange: value => edit('dates', value) }),
    button('Schedule selected plan', () => review('schedule')),
  ];
  if (oneOff) children.push(button('Clear dated workout', () => review('clear')));
  if (source?.plan || (!oneOff && source && active)) {
    children.push(TextInput({ label: 'Destination date (YYYY-MM-DD)', value: state.destination, onChange: value => edit('destination', value) }));
    if (source.plan) children.push(button('Review copy workout', () => review('copy')));
    if (oneOff) children.push(button('Review move one-off', () => review('move')));
    else children.push(button('Review program day swap', () => review('swap')));
  }
  if (state.pending) {
    const pending = state.pending;
    children.push(text(pending.impact));
    children.push(button('Confirm calendar action', () => act(() => {
      if (state.pending !== pending) throw Error('Action changed. Review it again.');
      unchanged(pending, pending.action === 'schedule');
      if (pending.action === 'schedule') schedulePlan(storage, pending.dates, pending.plan);
      else if (pending.action === 'clear') clearScheduledPlan(storage, day.date);
      else reschedulePlan(storage, day.date, pending.destination, pending.action);
      saved();
    })));
    children.push(button('Cancel calendar action', () => act(() => { state.pending = null; })));
  }
  if (state.message) children.push(text(state.message));
  return View({ style: { padding: '8px' } }, children);
}
