import { validateProgram } from '../common/program.js';
import { readPrograms, saveProgram, removeProgram } from '../common/programs.js';
import { readLibrary } from '../common/training.js';

const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6' } }, [String(value)]);
const heading = value => Text({ style: { color: '#b9f36b', fontSize: '20px', margin: '10px 0' } }, [String(value)]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const row = children => View({ style: { display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '8px 0' } }, children);
const copy = value => JSON.parse(JSON.stringify(value));
const newWeek = () => ({ goal: '', days: Array(7).fill(null) });
const newProgram = () => ({ name: 'New program', description: '', weeks: [newWeek()] });
const summary = day => {
  if (!day) return 'Open day';
  if (!day.plan) return `${day.name} · rest or note`;
  const exercises = (day.plan.exercises || [day.plan]).length, rounds = day.plan.rounds || 1;
  return `${day.name} · ${exercises} ${exercises === 1 ? 'exercise' : 'exercises'} · ${rounds} ${rounds === 1 ? 'round' : 'rounds'}`;
};
let current = null;

export function programView(storage, refresh = () => {}) {
  if (refresh === null) {
    if (current?.storage === storage) { current.revision++; current.confirm = null; current.clip = null; current.exportType = null; current.importRaw = ''; current.preview = null; }
    return null;
  }
  if (!current || current.storage !== storage) current = { storage, revision: 0, pane: 'Program editor', draft: newProgram(), dirty: false, week: 0, day: 0, dayName: '', programPage: 0, libraryPage: 0, importRaw: '', previewWeek: 0 };
  const state = current, revision = ++state.revision;
  const act = (action, redraw = true) => {
    try {
      const view = JSON.parse(storage.getItem('crux.view') || '{}');
      if (current !== state || state.revision !== revision || view.tab !== 'Workout' || view.workoutSection !== 'Programs') return;
      state.message = ''; action(); state.error = '';
    } catch (error) { state.error = error.message; redraw = true; }
    if (redraw) { state.revision++; refresh(); }
  };
  const edit = action => act(action, false);
  const load = (program, dirty) => {
    state.draft = copy(program); state.dirty = dirty; state.week = 0; state.day = 0; state.dayName = program.weeks[0].days[0]?.name || '';
    state.clip = null; state.confirm = null; state.picker = false; state.exportType = null; state.pane = 'Program editor';
  };
  const requestDraft = (program, dirty, check = () => {}) => {
    if (state.dirty) state.confirm = { type: 'draft', program, dirty, check };
    else { check(); load(program, dirty); }
  };
  const changed = () => { state.dirty = true; state.confirm = null; state.exportType = null; };
  const select = (week, day) => {
    state.week = week; state.day = day; state.dayName = state.draft.weeks[week].days[day]?.name || '';
    state.picker = false; state.confirm = null; state.libraryPage = 0;
  };
  const putDay = value => { state.draft.weeks[state.week].days[state.day] = copy(value); state.dayName = value?.name || ''; state.picker = false; changed(); };
  const checkSaved = (name, expected) => {
    const latest = readPrograms(storage).find(program => program.name === name);
    if (!latest || JSON.stringify(latest) !== expected) throw Error('Saved program changed. Choose it again.');
    return latest;
  };
  const paste = clip => {
    if (state.clip !== clip) throw Error('Copy selection changed. Choose it again.');
    if (clip.move) {
      if (clip.week === state.week && clip.day === state.day) throw Error('Choose a different destination day.');
      if (JSON.stringify(state.draft.weeks[clip.week]?.days[clip.day]) !== clip.expected) throw Error('Source day changed. Move it again.');
      state.draft.weeks[clip.week].days[clip.day] = null;
    }
    putDay(clip.value); state.clip = null;
  };
  const page = (items, field, label, render) => {
    state[field] = Math.max(0, Math.min(state[field], Math.ceil(items.length / 5) - 1));
    return [...items.slice(state[field] * 5, state[field] * 5 + 5).map(render),
      text(`${label} page ${state[field] + 1} of ${Math.max(1, Math.ceil(items.length / 5))}`),
      row([...(state[field] ? [button('Previous ' + label, () => act(() => { state[field]--; state.confirm = null; }))] : []),
        ...((state[field] + 1) * 5 < items.length ? [button('Next ' + label, () => act(() => { state[field]++; state.confirm = null; }))] : [])])];
  };
  const children = [heading('Programs'), text('Day 1 is relative to the program start date. Open days use the normal fallback. Rest or note days have no workout target. Workouts are saved copies.'),
    row(['Program editor', 'Saved programs', 'Import and export'].map(pane => button(pane, () => act(() => { state.pane = pane; state.confirm = null; state.exportType = null; }))))];
  if (state.pane === 'Program editor') {
    const draft = state.draft, week = draft.weeks[state.week], day = week.days[state.day];
    children.push(button('New program', () => act(() => requestDraft(newProgram(), false))),
      TextInput({ label: 'Program name (1–40 characters)', value: draft.name, onChange: value => edit(() => { draft.name = String(value); changed(); }) }),
      TextInput({ label: 'Program description (up to 240 characters)', multiline: true, value: draft.description, onChange: value => edit(() => { draft.description = String(value); changed(); }) }),
      text(state.dirty ? 'Program draft has unsaved changes.' : 'Program draft is ready.'),
      text(`Week ${state.week + 1} of ${draft.weeks.length}`),
      row([...(state.week ? [button('Previous week', () => act(() => select(state.week - 1, 0)))] : []),
        ...(state.week + 1 < draft.weeks.length ? [button('Next week', () => act(() => select(state.week + 1, 0)))] : [])]),
      TextInput({ label: 'Week goal (up to 80 characters)', value: week.goal, onChange: value => edit(() => { week.goal = String(value); changed(); }) }),
      row([...(draft.weeks.length < 16 ? [button('Add week', () => act(() => { draft.weeks.push(newWeek()); state.clip = null; changed(); select(draft.weeks.length - 1, 0); })),
        button('Duplicate week', () => act(() => { draft.weeks.push(copy(week)); state.clip = null; changed(); select(draft.weeks.length - 1, 0); }))] : []),
        ...(draft.weeks.length > 1 ? [button('Remove week', () => act(() => { state.confirm = { type: 'week', index: state.week, expected: JSON.stringify(week) }; }))] : [])]),
      ...week.days.map((slot, index) => text(`Day ${index + 1} · ${summary(slot)}`)),
      row(week.days.map((_, index) => button(`${state.day === index ? '✓ ' : ''}Day ${index + 1}`, () => act(() => select(state.week, index))))),
      heading(`Week ${state.week + 1} · day ${state.day + 1}`), text(summary(day)),
      TextInput({ label: 'Day label (1–40 characters)', value: state.dayName, onChange: value => edit(() => { state.dayName = String(value); state.confirm = null; }) }),
      row([button('Set rest or note', () => act(() => { if (!state.dayName.trim()) throw Error('Enter a rest or note label.'); putDay({ name: state.dayName.trim() }); })),
        button('Make day open', () => act(() => putDay(null))),
        ...(day ? [button('Rename day', () => act(() => { if (!state.dayName.trim()) throw Error('Enter a day label.'); putDay({ ...day, name: state.dayName.trim() }); }))] : [])]),
      button('Assign named workout', () => act(() => { state.picker = !state.picker; state.libraryPage = 0; state.confirm = null; })));
    if (state.picker) {
      try {
        const library = readLibrary(storage);
        const climbing = library.filter(item => (item.plan.exercises || [item.plan]).every(exercise => exercise.discipline !== 'hangboard'));
        children.push(...page(climbing, 'libraryPage', 'workouts', item => View({}, [text(item.name), text(summary(item)),
          button('Use workout ' + item.name, () => act(() => {
            const latest = readLibrary(storage).find(value => value.name === item.name);
            if (!latest || JSON.stringify(latest.plan) !== JSON.stringify(item.plan)) throw Error('Workout changed. Choose it again.');
            putDay({ name: latest.name, plan: latest.plan });
          }))])));
        if (!climbing.length) children.push(text(library.length ? 'No climbing workouts available. Legacy Hangboard workouts cannot be assigned to programs.' : 'Save a named workout in the Workout editor first.'));
      } catch (error) { children.push(text(error.message)); }
    }
    if (day?.plan) children.push(row(['Copy workout', 'Move workout'].map(label => button(label, () => act(() => {
      state.clip = { week: state.week, day: state.day, value: copy(day), expected: JSON.stringify(day), move: label === 'Move workout' }; state.confirm = null;
    })))));
    if (state.clip) {
      const clip = state.clip;
      children.push(text(`${clip.move ? 'Moving' : 'Copying'} ${clip.value.name} from week ${clip.week + 1}, day ${clip.day + 1}. Choose a destination day.`),
        button(clip.move ? 'Move workout here' : 'Paste workout here', () => act(() => {
          if (day) state.confirm = { type: 'paste', clip, week: state.week, day: state.day, expected: JSON.stringify(day) };
          else paste(clip);
        })), button('Cancel day transfer', () => act(() => { state.clip = null; state.confirm = null; })));
    }
    children.push(button('Save program', () => act(() => {
      const program = validateProgram(draft), saved = readPrograms(storage).find(value => value.name === program.name);
      if (saved) state.confirm = { type: 'save', program, expected: JSON.stringify(saved) };
      else { saveProgram(storage, program); state.draft = program; state.dirty = false; state.clip = null; state.message = 'Program saved. Choose its start date in Schedule.'; }
    })));
  } else if (state.pane === 'Saved programs') {
    try {
      const programs = readPrograms(storage);
      children.push(text(`${programs.length}/12 saved programs`), ...page(programs, 'programPage', 'programs', program => View({}, [
        text(program.name), text(`${program.weeks.length} ${program.weeks.length === 1 ? 'week' : 'weeks'} · ${program.description || 'No description'}`),
        row([button('Load program ' + program.name, () => act(() => {
          const expected = JSON.stringify(program), check = () => checkSaved(program.name, expected);
          requestDraft(check(), false, check);
        })), button('Export program ' + program.name, () => act(() => { state.exportName = program.name; state.exportType = 'saved'; state.pane = 'Import and export'; state.confirm = null; })),
        button('Remove program ' + program.name, () => act(() => { state.confirm = { type: 'remove', name: program.name, expected: JSON.stringify(program) }; }))]),
      ])));
      if (!programs.length) children.push(text('No saved programs. Build a draft or import a program JSON.'));
    } catch (error) { children.push(text('Program library unavailable. ' + error.message)); }
  } else {
    children.push(text('Paste a compatible program JSON file. Validate and review it before replacing the program draft.'),
      TextInput({ label: 'Paste program JSON', multiline: true, value: state.importRaw, onChange: value => edit(() => { state.importRaw = String(value); state.preview = null; state.confirm = null; }) }),
      button('Validate program JSON', () => act(() => { state.preview = validateProgram(state.importRaw); state.previewWeek = 0; state.confirm = null; })));
    if (state.preview) {
      const program = state.preview, week = program.weeks[state.previewWeek], previewInput = state.importRaw;
      children.push(heading('Validated program preview'), text(program.name), text(program.description || 'No description'),
        text(`Week ${state.previewWeek + 1} of ${program.weeks.length} · ${week.goal || 'No week goal'}`),
        ...week.days.map((day, index) => text(`Day ${index + 1} · ${summary(day)}`)),
        row([...(state.previewWeek ? [button('Previous preview week', () => act(() => { state.previewWeek--; }))] : []),
          ...(state.previewWeek + 1 < program.weeks.length ? [button('Next preview week', () => act(() => { state.previewWeek++; }))] : [])]),
        button('Use imported program', () => act(() => {
          if (state.preview !== program || state.importRaw !== previewInput) throw Error('Validate the edited JSON before using it.');
          requestDraft(validateProgram(state.importRaw), true);
        })));
    }
    children.push(button('Export current program', () => act(() => { validateProgram(state.draft); state.exportType = 'draft'; })),
      button('Export named workouts', () => act(() => { state.exportType = 'workouts'; })),
      text('Export program JSON for backup or compatible Crux imports. Named workout export contains only saved workout names and plan copies.'));
    if (state.exportType) {
      try {
        const value = state.exportType === 'workouts' ? readLibrary(storage) : state.exportType === 'draft' ? validateProgram(state.draft) : readPrograms(storage).find(program => program.name === state.exportName);
        if (!value) throw Error('Saved program changed. Choose it again.');
        children.push(TextInput({ label: state.exportType === 'workouts' ? 'Named workouts JSON' : 'Program JSON', multiline: true, value: JSON.stringify(value), onChange: () => {} }));
      } catch (error) { children.push(text(error.message)); }
    }
  }
  const confirm = state.confirm;
  if (confirm) {
    const labels = { draft: 'Replace program draft', save: 'Confirm program overwrite', remove: 'Confirm remove program', week: 'Confirm remove week', paste: 'Confirm replace day' };
    children.push(text(confirm.type === 'draft' ? 'Replace the unsaved program draft? Existing saved programs and workout drafts are kept.' : confirm.type === 'save' ? `Overwrite saved program ${confirm.program.name}? Active and scheduled copies are kept.` : confirm.type === 'remove' ? `Remove saved program ${confirm.name}? Any active copy stays scheduled.` : confirm.type === 'week' ? 'Remove this week and its seven day slots from the draft?' : 'Replace the selected destination day in the draft?'),
      button(labels[confirm.type], () => act(() => {
        if (state.confirm !== confirm) return;
        if (confirm.type === 'draft') { confirm.check(); load(confirm.program, confirm.dirty); }
        if (confirm.type === 'save') { checkSaved(confirm.program.name, confirm.expected); saveProgram(storage, confirm.program, true); state.draft = copy(confirm.program); state.dirty = false; state.clip = null; state.message = 'Program saved. Active and scheduled copies are kept.'; }
        if (confirm.type === 'remove') { checkSaved(confirm.name, confirm.expected); removeProgram(storage, confirm.name); }
        if (confirm.type === 'week') {
          if (state.draft.weeks.length <= 1 || JSON.stringify(state.draft.weeks[confirm.index]) !== confirm.expected) throw Error('Week changed. Choose it again.');
          state.draft.weeks.splice(confirm.index, 1); state.clip = null; state.week = Math.min(confirm.index, state.draft.weeks.length - 1); select(state.week, 0); changed();
        }
        if (confirm.type === 'paste') {
          if (state.week !== confirm.week || state.day !== confirm.day || JSON.stringify(state.draft.weeks[state.week].days[state.day]) !== confirm.expected) throw Error('Destination day changed. Choose it again.');
          paste(confirm.clip);
        }
        state.confirm = null;
      })), button('Cancel program action', () => act(() => { state.confirm = null; })));
  }
  if (state.message) children.push(text(state.message));
  if (state.error) children.push(text(state.error));
  return View({}, children);
}
