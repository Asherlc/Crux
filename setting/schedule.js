import { shiftDay, dayIndex } from '../common/program.js';
import { readPrograms, readActive, startProgram, leaveProgram, scheduledDay, activeProgramKey } from '../common/programs.js';
import { readHistory, readCalendar } from '../common/companion.js';
import { planProgress, validPlan } from '../common/watch.js';
import { hangProgress } from '../common/hangboard.js';
import { validatePlan, validDate, localDate } from '../common/workouts.js';

const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6', overflowWrap: 'anywhere' } }, [String(value)]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const card = children => View({ style: { padding: '14px', margin: '10px 0', borderRadius: '12px', backgroundColor: '#182330' } }, children);
let current = null;

function planShape(plan) {
  const { description, ...shape } = validatePlan(plan);
  return JSON.stringify(shape);
}

function completion(history, date, plan) {
  let key;
  try { key = planShape(plan); } catch (_) { return 'No measured completion'; }
  let best = null;
  for (const entry of history) {
    const session = entry.session;
    if (session.phase !== 'finished' || !Number.isFinite(session.finishedAt) || localDate(session.startedAt) !== date) continue;
    try { if (planShape(session.plan) !== key) continue; } catch (_) { continue; }
    if (session.mode === 'Hangboard') {
      const result = hangProgress(session, session.finishedAt);
      if (result && (!best || result.done > best.done)) best = { done: result.done, goal: result.goal, hangMs: result.hangMs, unit: 'timed holds' };
    } else if (validPlan(session.plan, session.mode)) {
      const result = planProgress({ ...session, planCursor: null, planManual: false }, session.finishedAt);
      if (result && (!best || result.done > best.done)) best = { done: result.done, goal: result.goal, unit: 'reps recorded' };
    }
  }
  if (!best) return 'No matching finished session';
  return best.hangMs === undefined ? `${best.done}/${best.goal} ${best.unit}` :
    `${best.done}/${best.goal} ${best.unit} · ${Math.floor(best.hangMs / 1000)}s timed`;
}

export function scheduleView(storage, refresh = () => {}, history) {
  let view;
  try { view = JSON.parse(storage.getItem('crux.view') || '{}'); } catch (_) { view = {}; }
  if (view.tab !== 'Workout' || view.workoutSection !== 'Schedule') { current = null; return null; }
  if (!current || current.storage !== storage) current = { storage, programName: '', start: localDate(), previewWeek: 0,
    calendarWeek: null, page: 0, pending: null, error: '', revision: 0 };
  const state = current, revision = ++state.revision;
  const onPage = () => {
    if (current !== state || state.revision !== revision) return false;
    try {
      const latest = JSON.parse(storage.getItem('crux.view') || '{}');
      return latest.tab === 'Workout' && latest.workoutSection === 'Schedule';
    } catch (_) { return false; }
  };
  const act = action => {
    if (!onPage()) return;
    try { action(); state.error = ''; }
    catch (error) { state.error = error.message || String(error); }
    state.revision++;
    refresh();
  };
  let programs, active, activeRaw = null, calendar;
  try {
    programs = readPrograms(storage);
    try { active = readActive(storage); }
    catch (error) {
      activeRaw = storage.getItem(activeProgramKey);
      if (!activeRaw) throw error;
    }
    calendar = readCalendar(storage);
  } catch (error) {
    return card([text(`Schedule unavailable: ${error.message || String(error)}`)]);
  }
  const selected = programs.find(program => program.name === state.programName) || programs[0] || null;
  if (selected && state.programName !== selected.name) state.programName = selected.name;
  const children = [text('Saved programs')];
  const pageCount = Math.max(1, Math.ceil(programs.length / 5));
  state.page = Math.max(0, Math.min(state.page, pageCount - 1));
  programs.slice(state.page * 5, state.page * 5 + 5).forEach(program => children.push(button(
    `${program.name === selected?.name ? '✓ ' : ''}${program.name}`,
    () => act(() => { state.programName = program.name; state.previewWeek = 0; state.pending = null; }),
  )));
  if (!programs.length) children.push(text('No saved programs yet.'));
  if (pageCount > 1) children.push(View({}, [
    ...(state.page > 0 ? [button('Previous programs', () => act(() => { state.page--; }))] : []),
    text(`Page ${state.page + 1} of ${pageCount}`),
    ...(state.page + 1 < pageCount ? [button('Next programs', () => act(() => { state.page++; }))] : []),
  ]));

  if (selected) {
    children.push(text(selected.description || 'No description.'));
    children.push(TextInput({ label: 'Start date (YYYY-MM-DD)', value: state.start,
      onChange: value => { if (onPage()) state.start = value; } }));
    const previewWeek = Math.max(0, Math.min(selected.weeks.length - 1, state.previewWeek));
    state.previewWeek = previewWeek;
    const preview = selected.weeks[previewWeek];
    children.push(text(`Preview · ${selected.name} · week ${previewWeek + 1} of ${selected.weeks.length}${preview.goal ? ` · ${preview.goal}` : ''}`));
    children.push(View({}, [
      ...(previewWeek > 0 ? [button('Previous preview week', () => act(() => { state.previewWeek--; }))] : []),
      ...(previewWeek + 1 < selected.weeks.length ? [button('Next preview week', () => act(() => { state.previewWeek++; }))] : []),
    ]));
    if (validDate(state.start)) {
      preview.days.forEach((day, index) => {
        let date = null;
        try { date = shiftDay(state.start, previewWeek * 7 + index); } catch (_) {}
        children.push(text(`${date || 'Date out of range'} · ${day ? day.name : 'Open day'}`));
        if (day?.plan?.description) children.push(text(day.plan.description));
      });
    } else children.push(text('Enter a valid local date to preview this week.'));
    if (activeRaw) children.push(text('The active program is damaged and cannot be loaded.'));
    else if (!state.pending) children.push(button(active ? 'Replace or restart program' : 'Start program', () => act(() => {
      if (!validDate(state.start)) throw new Error('Use a valid YYYY-MM-DD start date');
      state.pending = { action: active ? 'replace' : 'start', program: JSON.stringify(selected), start: state.start,
        active: active ? JSON.stringify(active) : null };
    })));
  }

  if (activeRaw && !state.pending) children.push(button('Leave damaged program', () => act(() => {
    state.pending = { action: 'leaveDamaged', active: activeRaw };
  })));

  if (active) {
    const program = active.program;
    const today = localDate();
    const actualWeek = Math.max(0, Math.min(program.weeks.length - 1, Math.floor(Math.max(0, dayIndex(active.start, today)) / 7)));
    if (state.activeStart !== active.start || state.activeName !== program.name) {
      state.activeStart = active.start; state.activeName = program.name; state.calendarWeek = actualWeek;
    }
    if (state.calendarWeek === null) state.calendarWeek = actualWeek;
    const weekIndex = Math.max(0, Math.min(program.weeks.length - 1, state.calendarWeek));
    state.calendarWeek = weekIndex;
    children.push(text(`Calendar · ${program.name} · week ${weekIndex + 1} of ${program.weeks.length}${program.weeks[weekIndex].goal ? ` · ${program.weeks[weekIndex].goal}` : ''}`));
    children.push(View({}, [
      ...(weekIndex > 0 ? [button('Previous calendar week', () => act(() => { state.calendarWeek = weekIndex - 1; }))] : []),
      ...(weekIndex + 1 < program.weeks.length ? [button('Next calendar week', () => act(() => { state.calendarWeek = weekIndex + 1; }))] : []),
    ]));
    const sessions = history || readHistory(storage);
    for (let index = 0; index < 7; index++) {
      let date = null;
      try { date = shiftDay(active.start, weekIndex * 7 + index); } catch (_) {}
      if (!date) { children.push(text('Date out of range')); continue; }
      const slot = scheduledDay(active, calendar, date);
      let label = 'Open day';
      let detail = '';
      if (Object.prototype.hasOwnProperty.call(calendar, date)) label = 'Override · Scheduled workout';
      else if (slot) label = slot.plan ? `Program · ${slot.name}` : `Program rest · ${slot.name}`;
      if (slot?.plan) detail = completion(sessions, date, slot.plan);
      children.push(text(`${date} · ${label}${detail ? ` · ${detail}` : ''}`));
      if (slot?.plan?.description) children.push(text(slot.plan.description));
    }
    if (!state.pending) children.push(button('Leave program', () => act(() => {
      state.pending = { action: 'leave', active: JSON.stringify(active) };
    })));
  }

  if (state.pending) {
    const leaving = state.pending.action === 'leave' || state.pending.action === 'leaveDamaged';
    children.push(text(leaving ? 'Leave this program? Existing one-off workouts remain.' :
      `${state.pending.action === 'replace' ? 'Replace and restart' : 'Start'} ${selected?.name || 'program'} on ${state.pending.start}?`));
    children.push(button(state.pending.action === 'leaveDamaged' ? 'Confirm leave damaged program' : leaving ? 'Confirm leave' : state.pending.action === 'replace' ? 'Confirm replace' : 'Confirm start', () => act(() => {
      const pending = state.pending;
      if (pending.action === 'leaveDamaged') {
        if (storage.getItem(activeProgramKey) !== pending.active) throw new Error('Active program changed. Review the current schedule.');
        leaveProgram(storage);
        state.pending = null;
        return;
      }
      const latestPrograms = readPrograms(storage);
      const latestActive = readActive(storage);
      if (pending.action === 'leave') {
        if (!latestActive || JSON.stringify(latestActive) !== pending.active) throw new Error('Active program changed. Review the current schedule.');
        leaveProgram(storage);
      } else {
        const latestProgram = latestPrograms.find(program => program.name === selected?.name);
        if (!latestProgram || JSON.stringify(latestProgram) !== pending.program || state.start !== pending.start ||
            !validDate(pending.start) || (latestActive ? JSON.stringify(latestActive) : null) !== pending.active) {
          throw new Error('Program, date or active schedule changed. Review before confirming.');
        }
        startProgram(storage, latestProgram, pending.start, pending.action === 'replace');
      }
      state.pending = null;
    })));
    children.push(button('Cancel', () => act(() => { state.pending = null; })));
  }
  if (state.error) children.push(text(`Could not update schedule: ${state.error}`));
  return card(children);
}
