import { bulkSessions, MAX_JSON } from './bulk-sessions.js';
import { trainingWeek } from '../common/calendar.js';
import { modes } from '../common/session.js';
import { locatedPauses } from '../common/navigation.js';
import { validateProgram, shiftDay } from '../common/program.js';
import { parseLibrary } from '../common/training.js';
import { editWorkout } from './workout-editor.js';
import { bytes } from '../common/areas.js';
import { validatePlan, targets, validDate, localDate } from '../common/workouts.js';

const LIMIT = 512 * 1024;
export function readLibrary(value) { return parseLibrary(value); }
const isHangPlan = plan => (plan.exercises || [plan]).some(step => step.discipline === 'hangboard');
export function workoutSummary(plan) {
  const steps = targets(plan);
  const summary = steps.slice(0, 3).map(step => step.discipline === 'hangboard'
    ? `${step.name} · ${step.climbSeconds}s × ${step.reps} · rest ${step.restSeconds}s`
    : `${step.discipline} · ${step.open ? 'Open climb' : step.anyGrade ? 'Any grade' : step.system === 'V' ? step.grade : `${step.system} ${step.grade}`} × ${step.reps} · rest ${step.restSeconds}s`);
  if (steps.length > 3) summary.push(`+${steps.length - 3} ${steps.length - 3 === 1 ? 'step' : 'steps'}`);
  return `${summary.join(' / ')} · ${plan.rounds || 1} ${(plan.rounds || 1) === 1 ? 'round' : 'rounds'}`;
}
export function transferDay(program, from, to, copy = false) {
  const next = validateProgram(program), size = next.weeks.length * 7;
  if (![from, to].every(index => Number.isInteger(index) && index >= 0 && index < size)) throw Error('Choose a day in this program.');
  if (from === to) return next;
  const day = next.weeks[Math.floor(from / 7)].days[from % 7];
  if (!day) throw Error('Choose a workout or rest day to move or copy.');
  next.weeks[Math.floor(to / 7)].days[to % 7] = day;
  if (!copy) next.weeks[Math.floor(from / 7)].days[from % 7] = null;
  return validateProgram(next);
}

export function readTrainingHistory(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > MAX_JSON) throw Error('History JSON must be up to 16 MiB.');
  const starts = new Set();
  const timestamp = value => Number.isSafeInteger(value) && value >= 0 && Number.isFinite(new Date(value).getTime()) && validDate(localDate(value));
  let payload;
  try { payload = JSON.parse(text); }
  catch (_) { throw Error('History JSON could not be parsed. Check the pasted JSON.'); }
  return bulkSessions(payload).map(s => {
    if (!s || typeof s.mode !== 'string' || !Object.hasOwn(modes, s.mode) || s.phase !== 'finished' || s.current != null || s.pausedAt != null ||
        !timestamp(s.startedAt) || !timestamp(s.finishedAt) || s.finishedAt <= s.startedAt || starts.has(s.startedAt) || !Array.isArray(s.attempts)) {
      throw Error('History needs unique finished Indoor, Boulder, Outdoor or Hangboard sessions with usable attempts.');
    }
    starts.add(s.startedAt);
    const pausedMs = s.pausedMs === undefined ? 0 : s.pausedMs;
    if (!Number.isSafeInteger(pausedMs) || pausedMs < 0 || pausedMs >= s.finishedAt - s.startedAt) throw Error('Invalid history pause duration.');
    const located = locatedPauses(s);
    if (s.pauses !== undefined && (!Array.isArray(s.pauses) ||
        (s.pauses.length && (pausedMs === 0 || !located)))) throw Error('Invalid history pause intervals.');
    const pauses = located && Array.isArray(s.pauses) ? s.pauses : [];
    const next = { mode: s.mode, phase: 'finished', startedAt: s.startedAt, finishedAt: s.finishedAt, pausedMs, attempts: [] };
    if (s.mode === 'Hangboard') {
      if (s.discipline !== 'hangboard') throw Error('Invalid Hangboard history discipline.');
      next.discipline = 'hangboard';
    }
    let previous = s.startedAt, pauseIndex = 0, climbMs = 0;
    for (const a of s.attempts) {
      if (!a || s.mode === 'Hangboard' || !modes[s.mode].includes(a.discipline) ||
          (a.system !== null && typeof a.system !== 'string') || (a.grade !== null && typeof a.grade !== 'string') ||
          !Number.isSafeInteger(a.startedAt) || !Number.isSafeInteger(a.finishedAt) || a.startedAt < previous || a.finishedAt < a.startedAt || a.finishedAt > s.finishedAt ||
          !Number.isFinite(a.duration) || a.duration < 0 || a.duration > a.finishedAt - a.startedAt ||
          ['auto', 'manualEnd'].some(key => a[key] !== undefined && typeof a[key] !== 'boolean')) throw Error('History contains an unusable climb attempt.');
      if (located) {
        while (pauseIndex < pauses.length && pauses[pauseIndex][1] <= a.startedAt) pauseIndex++;
        let available = a.finishedAt - a.startedAt;
        for (let i = pauseIndex; i < pauses.length && pauses[i][0] < a.finishedAt; i++) {
          available -= Math.max(0, Math.min(a.finishedAt, pauses[i][1]) - Math.max(a.startedAt, pauses[i][0]));
        }
        if (a.duration !== available) throw Error('Climb duration does not match recorded pauses.');
      }
      climbMs += a.duration;
      if (climbMs > s.finishedAt - s.startedAt - pausedMs) throw Error('Climb durations exceed active session time.');
      previous = a.finishedAt;
      next.attempts.push({ startedAt: a.startedAt, finishedAt: a.finishedAt, duration: a.duration, discipline: a.discipline, system: a.system, grade: a.grade,
        ...(a.auto === undefined ? {} : { auto: a.auto }), ...(a.manualEnd === undefined ? {} : { manualEnd: a.manualEnd }) });
    }
    if (s.plan != null) {
      const { description, ...plan } = validatePlan(s.plan);
      next.plan = plan;
      if (!targets(next.plan).every(step => modes[s.mode].includes(step.discipline))) throw Error('History workout does not match its session mode.');
    }
    if (next.plan && s.planStartedAt !== undefined) {
      if (!Number.isSafeInteger(s.planStartedAt) || s.planStartedAt < s.startedAt || s.planStartedAt > s.finishedAt) throw Error('Invalid history workout start.');
      next.planStartedAt = s.planStartedAt;
    }
    return next;
  });
}

export function mount(root = document) {
  const win = root.defaultView || window, $ = id => root.getElementById(id);
  const node = (tag, text = '', className = '') => {
    const el = root.createElement(tag); el.textContent = String(text); if (className) el.className = className; return el;
  };
  const button = (label, callback) => { const el = node('button', label); el.type = 'button'; el.addEventListener('click', callback); return el; };
  const emptyWeek = () => ({ goal: '', days: Array(7).fill(null) });
  let program = validateProgram({ name: 'My program', description: '', weeks: [emptyWeek()] });
  let history = null;
  let library = [], week = 0, selected = 0, pending = null, dragging = null, revision = 0, dirty = false, operation = 0, workoutName = '', editor = null, libraryDirty = false;
  const status = (message, error = false) => { $('status').textContent = message; $('status').dataset.error = String(error); };
  const invalidateOutput = () => {
    revision++; operation++; $('output').hidden = true; $('output-json').value = '';
  };
  const touch = () => {
    dirty = true; invalidateOutput(); pending = null; dragging = null;
    $('save-state').textContent = 'Unsaved changes';
  };
  const act = action => { if (editor) return; try { action(); } catch (error) { status(error.message || 'Could not make that change.', true); } };
  const currentDay = () => program.weeks[Math.floor(selected / 7)].days[selected % 7];
  const label = index => {
    const relative = `Day ${index + 1}`;
    const start = $('preview-date').value;
    if (!start) return relative;
    if (!validDate(start)) return relative;
    try {
      const iso = shiftDay(start, index);
      return `${new Date(`${iso}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} · ${relative}`;
    } catch (_) { return relative; }
  };
  const update = change => {
    const next = validateProgram(program); change(next); program = validateProgram(next); touch(); render();
  };
  function drop(from, to, copy) {
    if (from === to) { pending = null; render(); return; }
    const target = program.weeks[Math.floor(to / 7)].days[to % 7];
    if (target && !win.confirm(`Replace ${target.name} on ${label(to)}?`)) return;
    program = transferDay(program, from, to, copy); selected = to; touch(); render();
    status(copy ? 'Day copied. Each workout is an independent snapshot.' : 'Day moved. The original day is open.');
  }
  function renderSelection() {
    const day = currentDay();
    $('selected-title').textContent = `Week ${Math.floor(selected / 7) + 1} · ${label(selected)}`;
    $('day-name').value = day?.name || '';
    $('day-description').textContent = day?.plan?.description || '';
    $('day-description').hidden = !day?.plan?.description;
    $('library-state').textContent = libraryDirty ? 'Library has unsaved changes · download it to keep your workouts' : `${library.length} ${library.length === 1 ? 'workout' : 'workouts'} · no autosave`;
    for (const id of ['edit-workout', 'duplicate-workout', 'remove-workout', 'download-workout', 'copy-workout']) $(id).disabled = !library.length;
    $('day-summary').textContent = day?.plan ? workoutSummary(day.plan) : day ? 'Rest or note day' : 'Open day';
    $('workout-select').replaceChildren(...library.map((row, index) => { const option = node('option', row.name); option.value = String(index); return option; }));
    const selectedWorkout = library.findIndex(row => row.name === workoutName);
    $('workout-select').value = library.length ? String(Math.max(0, selectedWorkout)) : '';
    if (library.length) workoutName = library[Math.max(0, selectedWorkout)].name;
    const chosen = library.find(row => row.name === workoutName);
    $('assign-workout').disabled = !chosen || isHangPlan(chosen.plan);
    $('library-empty').hidden = library.length > 0;
    $('move-day').disabled = $('copy-day').disabled = !day;
    $('open-day').disabled = !day;
    $('placement').textContent = pending ? `Choose a destination for ${pending.copy ? 'copying' : 'moving'} ${label(pending.from)}. Change weeks if needed.` : 'Select a day to edit. Move and copy work across weeks.';
    $('cancel-transfer').hidden = !pending;
  }
  function setWeek(index) {
    if (editor) return;
    week = index; selected = week * 7 + selected % 7; dragging = null; render();
  }
  function historyWeek() {
    $('history-summary').hidden = true;
    $('history-summary').textContent = '';
    if (!history) return null;
    const dates = history.map(s => localDate(s.startedAt)).sort();
    const loaded = `${history.length} ${history.length === 1 ? 'session' : 'sessions'} loaded · local dates ${dates[0]} – ${dates[dates.length - 1]}.`;
    try {
      const start = $('preview-date').value;
      if (!validDate(start)) throw Error('preview');
      const visible = shiftDay(start, week * 7);
      shiftDay(visible, 6);
      const result = trainingWeek(visible, { program, start }, {}, history.map(session => ({ session })));
      $('history-status').textContent = loaded + ' Comparing the current program preview only.';
      $('history-status').dataset.error = 'false';
      const seconds = Math.floor(result.activeMs / 1000);
      const summary = [`${result.sessions} actual ${result.sessions === 1 ? 'session' : 'sessions'} · ${Math.floor(seconds / 60)}m ${seconds % 60}s active`,
        result.planned ? `${result.completed} full · ${result.partial} partial of ${result.planned} planned ${result.planned === 1 ? 'workout' : 'workouts'}` : 'No workouts planned'];
      if (result.repGoal) summary.push(`${result.reps}/${result.repGoal} reps`);
      if (result.holdGoal) summary.push(`${result.holds}/${result.holdGoal} timed holds`);
      $('history-summary').textContent = summary.join(' · ');
      $('history-summary').hidden = false;
      return result;
    } catch (_) {
      $('history-status').textContent = loaded + ' Choose a supported Start date preview to compare.';
      return null;
    }
  }
  function render() {
    const preview = $('preview-date').value;
    $('preview-hint').textContent = '';
    if (preview) {
      try { shiftDay(preview, program.weeks.length * 7 - 1); }
      catch (_) { $('preview-hint').textContent = 'Some dates are outside supported years. Those days show relative numbers.'; }
    }
    $('week-title').textContent = `Week ${week + 1} of ${program.weeks.length}`;
    $('week-goal').value = program.weeks[week].goal;
    $('previous-week').disabled = week === 0; $('next-week').disabled = week + 1 === program.weeks.length;
    $('add-week').disabled = $('duplicate-week').disabled = program.weeks.length >= 16;
    $('remove-week').disabled = program.weeks.length <= 1;
    $('week-list').replaceChildren(...program.weeks.map((_, index) => {
      const el = button(`Week ${index + 1}`, () => setWeek(index));
      el.setAttribute('aria-pressed', String(index === week)); return el;
    }));
    const matched = historyWeek();
    $('calendar').replaceChildren(...program.weeks[week].days.map((day, index) => {
      const absolute = week * 7 + index;
      const card = button('', () => act(() => {
        if (pending) drop(pending.from, absolute, pending.copy);
        else { selected = absolute; render(); }
      }));
      card.className = `day${day?.plan ? ' workout' : day ? ' rest' : ''}`;
      card.setAttribute('aria-pressed', String(selected === absolute));
      card.append(node('span', label(absolute), 'day-date'), node('strong', day?.name || 'Open day'),
        node('span', day?.plan ? workoutSummary(day.plan) : day ? 'Rest or note' : 'Choose your training or leave open', 'day-detail'));
      if (matched) {
        const actual = matched.days[index];
        const count = actual.entries.length;
        const modeNames = [...new Set(actual.entries.map(entry => entry.session.mode))].join(', ');
        const progress = actual.progress;
        const result = progress ? `${progress.done}/${progress.goal} ${progress.unit}` : actual.slot?.plan ? 'No matching finished session' : 'No planned workout';
        card.append(node('span', `${actual.date} · ${count} ${count === 1 ? 'session' : 'sessions'}${modeNames ? ' · ' + modeNames : ''} · ${result}`, 'day-history'));
      }
      card.draggable = Boolean(day);
      card.addEventListener('dragstart', event => {
        if (!day || editor) return;
        dragging = { from: absolute, revision };
        event.dataTransfer.effectAllowed = 'copyMove'; event.dataTransfer.setData('text/plain', String(absolute));
      });
      card.addEventListener('dragover', event => { if (dragging) event.preventDefault(); });
      card.addEventListener('drop', event => {
        if (!dragging || dragging.revision !== revision) return;
        event.preventDefault(); const from = dragging.from; dragging = null;
        act(() => drop(from, absolute, event.ctrlKey || event.altKey));
      });
      card.addEventListener('dragend', () => { dragging = null; });
      return card;
    }));
    renderSelection();
  }
  async function importText(type, read) {
    if (editor) return;
    const token = ++operation;
    try {
      const text = await read(); if (token !== operation || editor) return;
      if (typeof text !== 'string' || bytes(text) > LIMIT) throw Error('Choose JSON up to 512 KiB.');
      const next = type === 'program' ? validateProgram(text) : readLibrary(text);
      if (token !== operation || editor) return;
      const empty = !dirty && program.name === 'My program' && !program.description && program.weeks.length === 1 && !program.weeks[0].goal && program.weeks[0].days.every(day => day === null);
      if ((type === 'program' ? !empty : library.length > 0) && !win.confirm(type === 'program' ? 'Replace the current program? Download it first to keep your work.' : 'Replace the workout library? Assigned workouts stay in the program.')) return;
      if (type === 'program') {
        program = next; week = 0; selected = 0;
        $('program-name').value = program.name; $('description').value = program.description;
        touch(); dirty = false; $('save-state').textContent = 'Opened program · no autosave';
      } else { library = next; libraryDirty = false; dragging = null; invalidateOutput(); }
      render(); status(type === 'program' ? 'Program opened. Preview dates are separate from the portable program.' : `${library.length} ${library.length === 1 ? 'workout' : 'workouts'} loaded. Assigned workouts remain independent snapshots.`);
    } catch (error) { if (token === operation) status(error.message || 'Could not read JSON. Current work is kept.', true); }
  }
  for (const type of ['program', 'library']) {
    $(`open-${type}`).addEventListener('click', () => importText(type, () => $(`${type}-json`).value));
    $(`${type}-file`).addEventListener('change', event => {
      const file = event.target.files[0]; event.target.value = '';
      if (file) importText(type, () => { if (file.size > LIMIT) throw Error('Choose JSON up to 512 KiB.'); return file.text(); });
    });
  }
  $('show-history').addEventListener('click', () => {
    if (editor) return;
    try {
      const next = readTrainingHistory($('history-json').value);
      history = next;
      $('history-json').value = '';
      render();
    } catch (error) {
      $('history-status').textContent = (error.message || 'Could not read history.') + (history ? ' Previously loaded history is still shown.' : ' No history loaded.');
      $('history-status').dataset.error = 'true';
    }
  });
  $('clear-history').addEventListener('click', () => {
    if (editor) return;
    history = null;
    $('history-json').value = '';
    $('history-status').textContent = '';
    $('history-status').dataset.error = 'false';
    render();
  });
  $('program-name').value = program.name; $('description').value = program.description;
  $('program-name').addEventListener('input', event => { if (editor) return; program.name = event.target.value; touch(); });
  $('description').addEventListener('input', event => { if (editor) return; program.description = event.target.value; touch(); });
  $('week-goal').addEventListener('input', event => { if (editor) return; program.weeks[week].goal = event.target.value; touch(); });
  $('preview-date').addEventListener('change', () => { if (editor) return; dragging = null; operation++; revision++; render(); });
  $('previous-week').addEventListener('click', () => { if (week) setWeek(week - 1); });
  $('next-week').addEventListener('click', () => { if (week + 1 < program.weeks.length) setWeek(week + 1); });
  $('add-week').addEventListener('click', () => act(() => update(next => {
    if (next.weeks.length >= 16) throw Error('A program can have up to 16 weeks.');
    next.weeks.push(emptyWeek()); week = next.weeks.length - 1; selected = week * 7;
  })));
  $('duplicate-week').addEventListener('click', () => act(() => update(next => {
    if (next.weeks.length >= 16) throw Error('A program can have up to 16 weeks.');
    next.weeks.splice(week + 1, 0, { ...next.weeks[week], days: next.weeks[week].days.slice() }); week++; selected = week * 7;
  })));
  $('remove-week').addEventListener('click', () => act(() => {
    if (program.weeks.length <= 1) throw Error('Keep at least one week.');
    if (!win.confirm(`Remove week ${week + 1} and its assigned days?`)) return;
    update(next => { next.weeks.splice(week, 1); week = Math.min(week, next.weeks.length - 1); selected = week * 7; });
  }));
  $('workout-select').addEventListener('change', () => { if (editor) return; invalidateOutput(); workoutName = library[Number($('workout-select').value)]?.name || ''; renderSelection(); });
  const chosenWorkout = () => {
    const value = $('workout-select').value;
    const item = /^(0|[1-9]\d*)$/.test(value) && library[Number(value)];
    if (!item) throw Error('Choose a workout from the library.');
    return item;
  };
  function libraryChanged() {
    libraryDirty = true; dragging = null; invalidateOutput(); render();
  }
  function closeEditor(token, focus = true) {
    if (editor !== token) return;
    editor = null; operation++; revision++;
    $('workout-editor').replaceChildren(); $('workout-dialog').close();
    if (focus) $(token.opener).focus();
  }
  function openEditor(mode, opener) {
    if (editor) return;
    if (typeof $('workout-dialog').showModal !== 'function') throw Error('Workout editing needs a browser with native dialog support.');
    const original = mode === 'new' ? null : chosenWorkout();
    if (original && isHangPlan(original.plan)) throw Error('Hangboard workouts cannot be edited in the desktop planner.');
    const token = { mode, original, base: library, opener };
    const initial = original ? { name: original.name, plan: validatePlan(original.plan) } : null;
    operation++; revision++; dragging = null; editor = token;
    $('workout-editor').replaceChildren();
    $('workout-dialog-title').textContent = mode === 'new' ? 'New workout' : mode === 'duplicate' ? 'Duplicate workout · choose a new name' : 'Edit workout';
    try {
      $('workout-dialog').showModal();
      editWorkout($('workout-editor'), initial, item => {
        if (editor !== token || library !== token.base) throw Error('Editor is no longer current. Reopen the workout.');
        const saved = readLibrary([item])[0];
        if (mode === 'duplicate' && saved.name === original.name) throw Error('Choose a new name for the duplicate.');
        const conflict = library.find(row => row.name === saved.name);
        if (conflict && (mode !== 'edit' || conflict !== original)) throw Error('That workout name already exists. Choose a different name.');
        const next = readLibrary(library.filter(row => mode !== 'edit' || row !== original).concat(saved));
        if (mode === 'edit' && !win.confirm(`Replace ${original.name} in the library? Assigned days keep their snapshots.`)) throw Error('Workout kept. Continue editing or discard.');
        library = next; workoutName = saved.name;
        closeEditor(token, false); libraryChanged();
        $('assign-workout').scrollIntoView({ block: 'center', behavior: 'auto' }); $('assign-workout').focus({ preventScroll: true });
        status('Workout saved locally. Assign it to the selected day or download the library to keep it.');
      }, () => closeEditor(token));
      $('workout-editor').querySelector('#workout-name')?.focus();
    } catch (error) { closeEditor(token); throw error; }
  }
  for (const [id, mode] of [['new-workout', 'new'], ['new-day-workout', 'new'], ['edit-workout', 'edit'], ['duplicate-workout', 'duplicate']]) {
    $(id).addEventListener('click', () => act(() => openEditor(mode, id)));
  }
  $('workout-dialog').addEventListener('cancel', event => {
    event.preventDefault(); if (editor) $('workout-editor').querySelector('#cancel-workout')?.click();
  });
  $('remove-workout').addEventListener('click', () => act(() => {
    const item = chosenWorkout();
    if (!win.confirm(`Remove ${item.name} from the library? Assigned days keep their snapshots.`)) return;
    library = library.filter(row => row !== item); libraryChanged(); status('Workout removed locally. Assigned days are unchanged.');
  }));
  $('assign-workout').addEventListener('click', () => act(() => {
    const value = $('workout-select').value;
    const chosen = /^(0|[1-9]\d*)$/.test(value) && library[Number(value)];
    if (!chosen) throw Error('Load a workout library and choose a workout.');
    if (isHangPlan(chosen.plan)) throw Error('Hangboard workouts cannot be scheduled from the desktop planner.');
    const destination = currentDay();
    if (destination && !win.confirm(`Replace ${destination.name} on ${label(selected)} with ${chosen.name}?`)) return;
    update(next => { next.weeks[Math.floor(selected / 7)].days[selected % 7] = { name: chosen.name, plan: validatePlan(chosen.plan) }; });
    status('Workout assigned as a snapshot. Library changes will not change this day.');
  }));
  $('save-day-name').addEventListener('click', () => act(() => update(next => {
    const name = $('day-name').value;
    const day = next.weeks[Math.floor(selected / 7)].days[selected % 7];
    next.weeks[Math.floor(selected / 7)].days[selected % 7] = day?.plan ? { name, plan: day.plan } : { name };
  })));
  $('rest-day').addEventListener('click', () => act(() => {
    if (currentDay()?.plan && !win.confirm('Replace this workout with a rest or note day?')) return;
    update(next => { next.weeks[Math.floor(selected / 7)].days[selected % 7] = { name: $('day-name').value.trim() || 'Rest' }; });
  }));
  $('open-day').addEventListener('click', () => act(() => {
    if (currentDay() && !win.confirm('Clear this day and leave it open?')) return;
    update(next => { next.weeks[Math.floor(selected / 7)].days[selected % 7] = null; });
  }));
  for (const [id, copy] of [['move-day', false], ['copy-day', true]]) $(id).addEventListener('click', () => {
    if (editor || !currentDay()) return; pending = { from: selected, copy }; renderSelection();
  });
  $('cancel-transfer').addEventListener('click', () => { if (editor) return; pending = null; renderSelection(); });
  const output = (kind = 'program') => {
    invalidateOutput();
    const value = kind === 'program' ? validateProgram(program) : kind === 'workout' ? readLibrary([chosenWorkout()]) : readLibrary(library);
    const text = JSON.stringify(value);
    if (bytes(text) > LIMIT) throw Error('JSON exceeds the phone limit of 512 KiB.');
    $('output-title').textContent = kind === 'program' ? 'Program for phone Programs' : 'Workouts for Workout → Library → Import workouts';
    $('output-label').textContent = kind === 'program' ? 'Portable program JSON' : kind === 'workout' ? 'Selected workout JSON array' : 'Workout library JSON array';
    $('output-json').value = text; $('output').hidden = false; return text;
  };
  const copy = kind => act(() => {
    const text = output(kind), version = revision, token = operation;
    const destination = kind === 'program' ? 'phone Programs' : 'Workout → Library → Import workouts';
    const current = () => revision === version && operation === token;
    const fallback = () => {
      if (!current()) return;
      $('output-json').focus(); $('output-json').select(); status('Select and copy the JSON below into ' + destination + '.');
    };
    try {
      if (!win.navigator?.clipboard?.writeText) throw Error('Clipboard unavailable');
      Promise.resolve(win.navigator.clipboard.writeText(text)).then(() => { if (current()) status('JSON copied for ' + destination + '.'); }, fallback);
    } catch (_) { fallback(); }
  });
  const download = kind => act(() => {
    const text = output(kind), url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = node('a'); link.href = url; link.download = { program: 'Crux-Program.json', library: 'Crux-Library.json', workout: 'Crux-Workout.json' }[kind];
    root.body.appendChild(link); link.click(); link.remove();
    win.setTimeout(() => URL.revokeObjectURL(url), 30000);
    if (kind === 'program') { dirty = false; $('save-state').textContent = 'Download requested · no autosave'; }
    if (kind === 'library') { libraryDirty = false; renderSelection(); }
    status(kind === 'program' ? 'JSON download requested. Import it in phone Programs.' : 'JSON download requested. Use Workout → Library → Import workouts.');
  });
  for (const kind of ['program', 'library', 'workout']) {
    $(`copy-${kind}`).addEventListener('click', () => copy(kind));
    $(`download-${kind}`).addEventListener('click', () => download(kind));
  }
  win.addEventListener('pagehide', () => { if (editor) closeEditor(editor, false); operation++; revision++; });
  win.addEventListener('beforeunload', event => { if (dirty || libraryDirty || editor) { event.preventDefault(); event.returnValue = ''; } });
  render(); return { importText };
}
