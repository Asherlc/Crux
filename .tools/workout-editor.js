import { validatePlan, targets } from '../common/workouts.js';
import { parseLibrary } from '../common/training.js';
import { grades, boulderGrades, systemsByDiscipline } from '../common/grades.js';
import { validPlan } from '../common/watch.js';

const modes = { Indoor: 'Indoor', Bouldering: 'Boulder', Hangboard: 'Hangboard' };
const disciplines = { lead: 'Lead', 'top-rope': 'Top rope', boulder: 'Bouldering' };
const categories = ['', 'Warm up', 'Training', 'Cool down'];
const count = (value, noun) => `${value} ${noun}${Number(value) === 1 ? '' : 's'}`;
const numeric = value => String(value).trim() === '' ? NaN : Number(value);
function preset(mode) {
  return mode === 'Hangboard'
    ? { discipline: 'hangboard', name: 'Edge', climbSeconds: '10', reps: '3', restSeconds: '60', category: '' }
    : { discipline: mode === 'Bouldering' ? 'boulder' : 'lead', system: mode === 'Bouldering' ? 'V' : 'YDS',
      grade: mode === 'Bouldering' ? 'V2' : '5.9', reps: '3', restSeconds: '60', climbSeconds: '0', offset: '0', anyGrade: false, open: false, category: '' };
}
function draftExercise(value) {
  const copy = { ...value, category: value.category || '' };
  for (const key of ['reps', 'restSeconds', 'climbSeconds']) copy[key] = String(value[key] ?? 0);
  if (value.discipline !== 'hangboard') copy.offset = String(value.offset ?? 0);
  return copy;
}

function exerciseValue(step) {
  const common = { discipline: step.discipline, reps: numeric(step.reps), restSeconds: numeric(step.restSeconds), climbSeconds: numeric(step.climbSeconds),
    ...(step.category ? { category: step.category } : {}) };
  return step.discipline === 'hangboard' ? { ...common, name: step.name } : { ...common, system: step.system, grade: step.grade, offset: numeric(step.offset),
    ...(step.anyGrade !== undefined ? { anyGrade: step.anyGrade } : {}), ...(step.open !== undefined ? { open: step.open } : {}) };
}

export function editWorkout(container, item, save, cancel) {
  const doc = container.ownerDocument;
  const form = doc.createElement('form');
  form.className = 'workout-form'; form.noValidate = true;
  container.replaceChildren(form);
  let finished = false, pending = null, selected = 0;
  const live = element => !finished && container.contains(form) && (!element || form.contains(element));
  const node = (tag, parent, text = '', className = '') => {
    const element = doc.createElement(tag);
    element.textContent = text;
    element.className = className;
    parent.append(element);
    return element;
  };
  const on = (element, event, callback) => element.addEventListener(event, e => { if (live(element)) callback(e); });
  const button = (parent, text, callback, className = '') => {
    const element = node('button', parent, text, className);
    element.type = 'button'; on(element, 'click', callback); return element;
  };
  const grid = parent => node('div', parent, '', 'field-grid');
  const field = (parent, label, id, options, change) => {
    const wrapper = node('label', parent);
    wrapper.htmlFor = id;
    node('span', wrapper, label);
    const element = node(options.choices ? 'select' : options.type === 'textarea' ? 'textarea' : 'input', wrapper);
    element.id = id;
    if (options.choices) for (const entry of options.choices) {
      const [value, label] = Array.isArray(entry) ? entry : [entry, entry || 'No category'];
      const option = node('option', element, label); option.value = value;
    }
    else if (options.type !== 'textarea') element.type = options.type || 'text';
    if (options.type === 'checkbox') element.checked = Boolean(options.value);
    else element.value = String(options.value ?? '');
    for (const key of ['min', 'max', 'step', 'rows']) if (options[key] !== undefined) element[key] = options[key];
    on(element, options.choices || options.type === 'checkbox' ? 'change' : 'input', () => change(options.type === 'checkbox' ? element.checked : element.value));
    return element;
  };
  const error = node('p', form, '', 'danger'); error.setAttribute('role', 'alert'); error.tabIndex = -1;
  let canonical;
  try { canonical = item ? validatePlan(item.plan) : { exercises: [preset('Indoor')], rounds: 1 }; }
  catch (failure) {
    error.textContent = failure.message; error.focus();
    const close = button(form, 'Cancel', () => { finished = true; cancel(); }); close.id = 'cancel-workout';
    return;
  }
  const state = { name: item ? item.name : '', description: canonical.description || '', rounds: String(canonical.rounds || 1),
    exercises: (canonical.exercises || [canonical]).map(draftExercise),
    sets: (canonical.sets || []).map(set => ({ start: String(set.start), end: String(set.end), repeats: String(set.repeats) })) };
  let mode = validPlan(canonical, 'Hangboard') ? 'Hangboard' : validPlan(canonical, 'Boulder') ? 'Bouldering' : 'Indoor';
  const baseline = JSON.stringify(state);
  let pristineExercises = JSON.stringify(state.exercises);
  const changed = () => JSON.stringify(state) !== baseline;
  const candidate = () => ({ rounds: numeric(state.rounds), description: state.description,
    exercises: state.exercises.map(exerciseValue),
    ...(state.sets.length ? { sets: state.sets.map(set => ({ start: numeric(set.start), end: numeric(set.end), repeats: numeric(set.repeats) })) } : {}) });
  const metadata = grid(form);
  field(metadata, 'Workout name · 1–40 characters', 'workout-name', { value: state.name }, value => { state.name = value; edited(); });
  field(metadata, 'Rounds · 1–10', 'workout-rounds', { type: 'number', value: state.rounds, min: 1, max: 10, step: 1 }, value => { state.rounds = value; edited(); });
  field(form, 'Description · optional, up to 240 characters', 'workout-description', { type: 'textarea', value: state.description, rows: 3 }, value => { state.description = value; edited(); });
  const type = field(form, 'Workout type', 'workout-type', { value: mode, choices: Object.keys(modes) }, next => {
    type.value = mode;
    const apply = () => {
      mode = next; type.value = mode; state.exercises = [preset(mode)]; pristineExercises = JSON.stringify(state.exercises); state.sets = []; selected = 0; redraw();
    };
    if (validPlan(candidate(), modes[next])) { mode = next; type.value = mode; redraw(); }
    else if (!item && JSON.stringify(state.exercises) === pristineExercises && !state.sets.length) apply();
    else confirm('Replace exercises and repeated sets with a ' + next + ' preset?', 'Replace exercises', apply);
  });
  const summary = node('p', form, '', 'muted'); summary.setAttribute('role', 'status'); summary.setAttribute('aria-live', 'polite');
  const confirmation = node('div', form, '', 'workout-step'); confirmation.hidden = true;
  const list = node('ol', form);
  const actions = node('div', form, '', 'actions');
  const add = button(actions, 'Add exercise', () => { state.exercises.push(preset(mode)); selected = state.exercises.length - 1; redraw(); });
  const duplicate = button(actions, 'Duplicate exercise', () => { state.exercises.splice(selected + 1, 0, { ...state.exercises[selected] }); selected++; redraw(); });
  const up = button(actions, 'Move up', () => { [state.exercises[selected - 1], state.exercises[selected]] = [state.exercises[selected], state.exercises[selected - 1]]; selected--; redraw(); });
  const down = button(actions, 'Move down', () => { [state.exercises[selected + 1], state.exercises[selected]] = [state.exercises[selected], state.exercises[selected + 1]]; selected++; redraw(); });
  const remove = button(actions, 'Remove exercise', () => confirm('Remove exercise ' + (selected + 1) + '? Set positions stay fixed.', 'Confirm remove', () => {
    state.exercises.splice(selected, 1); selected = Math.min(selected, state.exercises.length - 1); redraw();
  }), 'danger');
  const editor = node('fieldset', form, '', 'workout-step');
  const sets = node('section', form);
  node('h3', sets, 'Repeated sets');
  node('p', sets, 'Sets repeat fixed exercise positions within every round. Moving or removing exercises changes what those positions contain.', 'muted');
  const setRows = node('div', sets);
  const addSet = button(sets, 'Add set', () => {
    const last = state.sets[state.sets.length - 1];
    const next = last ? numeric(last.end) + 1 : 1;
    const start = Number.isInteger(next) && next < state.exercises.length ? next : 1;
    state.sets.push({ start: String(start), end: String(start + 1), repeats: '2' }); renderSets(); edited();
  });
  const footer = node('div', form, '', 'actions');
  const submit = node('button', footer, 'Save workout', 'primary'); submit.type = 'submit'; submit.id = 'save-workout';
  const close = button(footer, 'Cancel', () => {
    if (changed()) confirm('Discard unsaved workout changes?', 'Discard changes', () => { finished = true; cancel(); });
    else { finished = true; cancel(); }
  }); close.id = 'cancel-workout';
  on(form, 'submit', event => {
    event.preventDefault();
    try {
      const [value] = parseLibrary([{ name: state.name, plan: candidate() }]);
      save(value); finished = true;
    } catch (failure) { error.textContent = failure.message || 'Workout could not be saved'; error.focus(); }
  });
  let listButtons = [], resolved = null;
  function clearConfirm() { pending = null; confirmation.replaceChildren(); confirmation.hidden = true; }
  function confirm(message, label, action) {
    clearConfirm();
    const token = pending = {}, previous = doc.activeElement;
    confirmation.hidden = false; confirmation.setAttribute('role', 'group'); confirmation.setAttribute('aria-label', 'Confirm workout change');
    node('p', confirmation, message);
    const row = node('div', confirmation, '', 'actions');
    button(row, label, () => { if (pending === token) { clearConfirm(); action(); } }, 'danger');
    const keep = button(row, 'Keep editing', () => { clearConfirm(); if (previous && live(previous)) previous.focus(); });
    keep.focus();
  }
  function edited() { clearConfirm(); error.textContent = ''; updateSummary(); }
  function stepLabel(step) {
    try {
      const target = targets({ exercises: [exerciseValue(step)], rounds: 1 })[0];
      const title = target.discipline === 'hangboard' ? target.name :
        (target.open ? 'Open attempt' : target.anyGrade ? 'Any grade' : target.grade) + ' · ' + disciplines[target.discipline];
      return title + ' · ' + count(target.reps, 'rep');
    } catch (_) { return 'Incomplete exercise'; }
  }
  function updateSummary() {
    listButtons.forEach((element, index) => { element.textContent = stepLabel(state.exercises[index]); element.setAttribute('aria-label', 'Exercise ' + (index + 1) + ' · ' + element.textContent); });
    try {
      const plan = validatePlan(candidate()), steps = targets(plan);
      const reps = steps.reduce((sum, step) => sum + step.reps, 0) * plan.rounds;
      const compatible = Object.entries(modes).filter(([, value]) => validPlan(plan, value)).map(([label]) => label).join(' / ');
      summary.textContent = `${count(plan.exercises.length, 'exercise')} · ${count(plan.rounds, 'round')} · ${count(steps.length, 'step')} per round · ${count(reps, mode === 'Hangboard' ? 'hold' : 'attempt')} · ${compatible}`;
      if (resolved) {
        const step = targets({ exercises: [plan.exercises[selected]], rounds: 1 })[0];
        resolved.textContent = step.discipline === 'hangboard' ? `${step.climbSeconds}s hang · ${step.restSeconds}s rest` :
          step.open ? 'Open manual attempt' : step.anyGrade ? 'Any grade' :
          `Resolved grade · ${step.system === 'V' ? step.grade : step.system + ' ' + step.grade}`;
      }
    } catch (failure) { summary.textContent = failure.message; if (resolved) resolved.textContent = 'Correct this draft to resolve the exercise'; }
  }
  function renderSelected(focusId) {
    editor.replaceChildren();
    const step = state.exercises[selected];
    node('legend', editor, 'Exercise ' + (selected + 1));
    const fields = grid(editor);
    const update = key => value => { step[key] = value; edited(); };
    if (mode === 'Hangboard') field(fields, 'Hold name · 1–24 characters', 'hold-name', { value: step.name }, update('name'));
    else {
      const allowed = mode === 'Bouldering' ? ['boulder'] : Object.keys(disciplines);
      field(fields, 'Discipline', 'step-discipline', { value: step.discipline, choices: allowed.map(key => [key, disciplines[key]]) }, value => {
        step.discipline = value;
        if (!systemsByDiscipline[value].includes(step.system)) step.system = systemsByDiscipline[value][0];
        const ladder = (value === 'boulder' ? boulderGrades : grades)[step.system];
        if (!ladder.includes(step.grade)) step.grade = ladder[0];
        renderSelected('step-discipline'); edited();
      });
      const ladders = step.discipline === 'boulder' ? boulderGrades : grades;
      field(fields, 'Scale', 'step-system', { value: step.system, choices: systemsByDiscipline[step.discipline] }, value => {
        step.system = value; step.grade = ladders[value][0]; renderSelected('step-system'); edited();
      });
      field(fields, 'Reference grade', 'step-grade', { value: step.grade, choices: ladders[step.system] }, update('grade'));
      field(fields, 'Reference offset · −10 to +10', 'step-offset', { type: 'number', value: step.offset, min: -10, max: 10, step: 1 }, update('offset'));
    }
    field(fields, 'Category', 'step-category', { value: step.category, choices: categories }, update('category'));
    const reps = field(fields, 'Repetitions · 1–99', 'step-reps', { type: 'number', value: step.open ? '1' : step.reps, min: 1, max: 99, step: 1 }, update('reps'));
    field(fields, 'Rest seconds · 0–900', 'step-rest', { type: 'number', value: step.restSeconds, min: 0, max: 900, step: 1 }, update('restSeconds'));
    const seconds = field(fields, mode === 'Hangboard' ? 'Hang seconds · 1–3600' : 'Minimum climb seconds · 0–3600', 'step-seconds',
      { type: 'number', value: step.open ? '0' : step.climbSeconds, min: mode === 'Hangboard' ? 1 : 0, max: 3600, step: 1 }, update('climbSeconds'));
    reps.disabled = seconds.disabled = step.open === true;
    if (mode !== 'Hangboard') {
      const any = field(fields, 'Any grade in this discipline', 'step-any-grade', { type: 'checkbox', value: step.anyGrade || step.open }, update('anyGrade'));
      any.disabled = step.open === true;
      field(fields, 'Open attempt · one manual entry', 'step-open', { type: 'checkbox', value: step.open }, value => {
        step.open = value; renderSelected('step-open'); edited();
      });
    }
    resolved = node('p', editor, '', 'muted');
    if (focusId) doc.getElementById(focusId).focus();
  }
  function renderSets() {
    setRows.replaceChildren();
    state.sets.forEach((set, index) => {
      const card = node('div', setRows, '', 'workout-step');
      node('h4', card, 'Set ' + (index + 1));
      const fields = grid(card);
      for (const [key, title, min, max] of [['start', 'From position', 1, state.exercises.length - 1], ['end', 'Through position', 2, state.exercises.length], ['repeats', 'Runs', 2, 10]]) {
        field(fields, title, 'set-' + index + '-' + key, { type: 'number', value: set[key], min, max, step: 1 }, value => { set[key] = value; edited(); });
      }
      button(card, 'Remove set ' + (index + 1), () => { state.sets.splice(index, 1); renderSets(); edited(); }, 'danger');
    });
    addSet.disabled = state.sets.length >= 4 || state.exercises.length < 2;
  }
  function redraw() {
    clearConfirm(); list.replaceChildren(); listButtons = [];
    state.exercises.forEach((step, index) => {
      const entry = node('li', list, '', 'workout-step');
      const select = button(entry, stepLabel(step), () => { selected = index; redraw(); listButtons[index].focus(); }, selected === index ? 'selected' : '');
      select.setAttribute('aria-pressed', String(selected === index)); listButtons.push(select);
    });
    add.disabled = duplicate.disabled = state.exercises.length >= 8;
    up.disabled = selected === 0; down.disabled = selected === state.exercises.length - 1; remove.disabled = state.exercises.length === 1;
    renderSelected(); renderSets(); updateSummary();
  }
  redraw();
}
