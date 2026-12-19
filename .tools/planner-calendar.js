import { validateProgram, shiftDay } from '../common/program.js';
import { readLibrary as storedLibrary } from '../common/training.js';
import { bytes } from '../common/areas.js';
import { validatePlan, targets, validDate } from '../common/workouts.js';

const LIMIT = 512 * 1024;
export function readLibrary(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (typeof text !== 'string' || bytes(text) > LIMIT) throw Error('Choose library JSON up to 512 KiB.');
  if (!text.trim()) throw Error('Paste a workout library JSON array. Use [] for an empty library.');
  const rows = storedLibrary({ getItem: () => text });
  if (rows.some(row => /[\x00-\x1f\x7f]/.test(row.name))) throw Error('Workout names must use printable characters.');
  return rows;
}
export function workoutSummary(plan) {
  const steps = targets(plan);
  const summary = steps.slice(0, 3).map(step => step.discipline === 'hangboard'
    ? `${step.name} · ${step.climbSeconds}s × ${step.reps} · rest ${step.restSeconds}s`
    : `${step.discipline} · ${step.open ? 'Open climb' : step.anyGrade ? 'Any grade' : step.system === 'V' ? step.grade : `${step.system} ${step.grade}`} × ${step.reps} · rest ${step.restSeconds}s`);
  if (steps.length > 3) summary.push(`+${steps.length - 3} steps`);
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

export function mount(root = document) {
  const win = root.defaultView || window, $ = id => root.getElementById(id);
  const node = (tag, text = '', className = '') => {
    const el = root.createElement(tag); el.textContent = String(text); if (className) el.className = className; return el;
  };
  const button = (label, callback) => { const el = node('button', label); el.type = 'button'; el.addEventListener('click', callback); return el; };
  const emptyWeek = () => ({ goal: '', days: Array(7).fill(null) });
  let program = validateProgram({ name: 'My program', description: '', weeks: [emptyWeek()] });
  let library = [], week = 0, selected = 0, pending = null, dragging = null, revision = 0, dirty = false, operation = 0, workoutName = '';
  const status = (message, error = false) => { $('status').textContent = message; $('status').dataset.error = String(error); };
  const touch = () => {
    dirty = true; revision++; operation++; pending = null; dragging = null;
    $('save-state').textContent = 'Unsaved changes'; $('output').hidden = true; $('output-json').value = '';
  };
  const act = action => { try { action(); } catch (error) { status(error.message || 'Could not make that change.', true); } };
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
    $('day-summary').textContent = day?.plan ? workoutSummary(day.plan) : day ? 'Rest or note day' : 'Open day';
    $('workout-select').replaceChildren(...library.map((row, index) => { const option = node('option', row.name); option.value = String(index); return option; }));
    const selectedWorkout = library.findIndex(row => row.name === workoutName);
    $('workout-select').value = library.length ? String(Math.max(0, selectedWorkout)) : '';
    if (library.length) workoutName = library[Math.max(0, selectedWorkout)].name;
    $('assign-workout').disabled = !library.length;
    $('library-empty').hidden = library.length > 0;
    $('move-day').disabled = $('copy-day').disabled = !day;
    $('open-day').disabled = !day;
    $('placement').textContent = pending ? `Choose a destination for ${pending.copy ? 'copying' : 'moving'} ${label(pending.from)}. Change weeks if needed.` : 'Select a day to edit. Move and copy work across weeks.';
    $('cancel-transfer').hidden = !pending;
  }
  function setWeek(index) {
    week = index; selected = week * 7 + selected % 7; dragging = null; render();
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
      card.draggable = Boolean(day);
      card.addEventListener('dragstart', event => {
        if (!day) return;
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
    const token = ++operation;
    try {
      const text = await read(); if (token !== operation) return;
      if (typeof text !== 'string' || bytes(text) > LIMIT) throw Error('Choose JSON up to 512 KiB.');
      const next = type === 'program' ? validateProgram(text) : readLibrary(text);
      if (token !== operation) return;
      const empty = !dirty && program.name === 'My program' && !program.description && program.weeks.length === 1 && !program.weeks[0].goal && program.weeks[0].days.every(day => day === null);
      if ((type === 'program' ? !empty : library.length > 0) && !win.confirm(type === 'program' ? 'Replace the current program? Download it first to keep your work.' : 'Replace the workout library? Assigned workouts stay in the program.')) return;
      if (type === 'program') {
        program = next; week = 0; selected = 0;
        $('program-name').value = program.name; $('description').value = program.description;
        touch(); dirty = false; $('save-state').textContent = 'Opened program · no autosave';
      } else { library = next; dragging = null; revision++; operation++; }
      render(); status(type === 'program' ? 'Program opened. Preview dates are separate from the portable program.' : `${library.length} workouts loaded. Assigned workouts remain independent snapshots.`);
    } catch (error) { if (token === operation) status(error.message || 'Could not read JSON. Current work is kept.', true); }
  }
  for (const type of ['program', 'library']) {
    $(`open-${type}`).addEventListener('click', () => importText(type, () => $(`${type}-json`).value));
    $(`${type}-file`).addEventListener('change', event => {
      const file = event.target.files[0]; event.target.value = '';
      if (file) importText(type, () => { if (file.size > LIMIT) throw Error('Choose JSON up to 512 KiB.'); return file.text(); });
    });
  }
  $('program-name').value = program.name; $('description').value = program.description;
  $('program-name').addEventListener('input', event => { program.name = event.target.value; touch(); });
  $('description').addEventListener('input', event => { program.description = event.target.value; touch(); });
  $('week-goal').addEventListener('input', event => { program.weeks[week].goal = event.target.value; touch(); });
  $('preview-date').addEventListener('change', () => { dragging = null; operation++; revision++; render(); });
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
  $('workout-select').addEventListener('change', () => { workoutName = library[Number($('workout-select').value)]?.name || ''; });
  $('assign-workout').addEventListener('click', () => act(() => {
    const value = $('workout-select').value;
    const chosen = /^(0|[1-9]\d*)$/.test(value) && library[Number(value)];
    if (!chosen) throw Error('Load a workout library and choose a workout.');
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
    if (!currentDay()) return; pending = { from: selected, copy }; renderSelection();
  });
  $('cancel-transfer').addEventListener('click', () => { pending = null; renderSelection(); });
  const output = () => {
    const text = JSON.stringify(validateProgram(program));
    if (bytes(text) > LIMIT) throw Error('Program exceeds the phone limit of 512 KiB.');
    $('output-json').value = text; $('output').hidden = false; return text;
  };
  $('copy-program').addEventListener('click', () => act(() => {
    const text = output(), version = revision, token = operation;
    const current = () => revision === version && operation === token;
    if (!win.navigator?.clipboard?.writeText) { $('output-json').focus(); $('output-json').select(); status('Select and copy the program JSON below.'); return; }
    win.navigator.clipboard.writeText(text).then(() => { if (current()) status('Program JSON copied for phone Programs.'); }, () => { if (!current()) return; $('output-json').focus(); $('output-json').select(); status('Clipboard unavailable. Copy the selected JSON below.'); });
  }));
  $('download-program').addEventListener('click', () => act(() => {
    const text = output(), url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = node('a'); link.href = url; link.download = 'Crux-Program.json'; root.body.appendChild(link); link.click(); link.remove();
    win.setTimeout(() => URL.revokeObjectURL(url), 30000);
    dirty = false; $('save-state').textContent = 'Download requested · no autosave'; status('Program download requested. Keep the JSON to reopen or import in phone Programs.');
  }));
  win.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
  render(); return { importText };
}
