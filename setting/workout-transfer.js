import { parseLibrary, readLibrary, saveWorkout } from '../common/training.js';

const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6' } }, [String(value)]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const row = children => View({ style: { display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '8px 0' } }, children);
let current = null;
function libraryTab(storage) {
  try {
    const view = JSON.parse(storage.getItem('crux.view') || 'null');
    return view && !Array.isArray(view) && view.tab === 'Workout' && view.workoutSection === 'Library';
  } catch (_) { return false; }
}
function clear(state) {
  state.raw = '';
  state.items = null;
  state.index = 0;
  state.destination = '';
  state.confirm = null;
  state.exported = null;
  state.page = 0;
}

export function workoutTransferView(storage, refresh, library = [], summary = () => '') {
  if (refresh === null || !libraryTab(storage)) {
    if (current?.storage === storage) { clear(current); current = null; }
    return null;
  }
  if (!current || current.storage !== storage) current = { storage, revision: 0, pane: '', message: '', error: '' };
  const state = current;
  if (state.raw === undefined) clear(state);
  const revision = ++state.revision;
  const act = (action, redraw = true) => {
    if (current !== state || state.revision !== revision) return;
    if (!libraryTab(storage)) { clear(state); current = null; return; }
    try { state.message = ''; action(); state.error = ''; }
    catch (error) { state.confirm = null; state.error = error.message || String(error); redraw = true; }
    if (redraw) { state.revision++; refresh(); }
  };
  const select = index => {
    if (!state.items || !state.items[index]) throw Error('Review the JSON again.');
    state.index = index;
    state.destination = state.items[index].name;
    state.confirm = null;
  };
  const children = [row([button('Import workouts', () => act(() => { if (state.pane !== 'import') { clear(state); state.pane = 'import'; } })),
    button('Export workout', () => act(() => { clear(state); state.pane = 'export'; }))])];
  if (state.pane === 'import') {
    children.push(text('Paste a workout JSON array from the desktop tool. Review and save one named workout at a time.'),
      TextInput({ label: 'Workout JSON to import', multiline: true, value: state.raw, onChange: value => act(() => {
        state.items = null; state.confirm = null; state.destination = ''; state.exported = null;
        const raw = String(value);
        state.raw = '';
        if (raw.length > 512 * 1024) throw Error('Workout library exceeds 512 KiB');
        state.raw = raw;
      }, false) }),
      button('Review workouts', () => act(() => {
        state.items = null; state.confirm = null;
        const items = parseLibrary(state.raw);
        if (!items.length) throw Error('The JSON array contains no workouts.');
        state.items = items;
        select(0);
      })));
    if (state.items) {
      const items = state.items, index = state.index, item = items[index];
      const draft = () => {
        if (state.items !== items || state.index !== index) throw Error('Import changed. Review the JSON again.');
        return parseLibrary([{ name: state.destination, plan: item.plan }])[0];
      };
      children.push(text(`Workout ${index + 1} of ${items.length} · ${item.name}`), text(summary(item.plan)),
        TextInput({ label: 'Save as workout name', value: state.destination, onChange: value => act(() => {
          state.confirm = null;
          state.destination = String(value);
        }, false) }),
        row([...(index > 0 ? [button('Previous workout', () => act(() => select(index - 1)))] : []),
          ...(index + 1 < items.length ? [button('Next workout', () => act(() => select(index + 1)))] : [])]),
        button('Save reviewed workout', () => act(() => {
          const value = draft();
          const target = readLibrary(storage).find(saved => saved.name === value.name);
          if (target) state.confirm = { value, expected: JSON.stringify(target) };
          else { saveWorkout(storage, value.name, value.plan); state.message = 'Saved ' + value.name; }
        })));
      const confirm = state.confirm;
      if (confirm) {
        children.push(text(`Replace saved workout ${confirm.value.name}?`), text('Current saved workout · ' + summary(JSON.parse(confirm.expected).plan)),
          text('Imported workout · ' + summary(confirm.value.plan)),
          button('Confirm workout overwrite', () => act(() => {
            if (state.confirm !== confirm) throw Error('Draft changed. Review and save again.');
            const target = readLibrary(storage).find(saved => saved.name === confirm.value.name);
            if (!target || JSON.stringify(target) !== confirm.expected) throw Error('Saved workout changed. Review and save again.');
            saveWorkout(storage, confirm.value.name, confirm.value.plan, true);
            state.confirm = null;
            state.message = 'Saved ' + confirm.value.name;
          })), button('Cancel overwrite', () => act(() => { if (state.confirm === confirm) state.confirm = null; })));
      }
    }
    children.push(button('Cancel import', () => act(() => { clear(state); state.pane = ''; })));
  }
  if (state.pane === 'export') {
    children.push(text('Choose one saved workout, then select and copy its JSON for the desktop tool.'));
    if (!library.length) children.push(text('No saved workouts to export.'));
    state.page = Math.max(0, Math.min(state.page, Math.ceil(library.length / 5) - 1));
    for (const item of library.slice(state.page * 5, state.page * 5 + 5)) {
      const name = item.name, expected = JSON.stringify(item);
      children.push(text(name), text(summary(item.plan)), button('Export ' + name, () => act(() => {
        state.exported = null;
        const saved = readLibrary(storage).find(value => value.name === name);
        if (!saved || JSON.stringify(saved) !== expected) throw Error('Saved workout changed. Choose it again.');
        state.exported = { name, json: JSON.stringify(parseLibrary([saved])) };
      })));
    }
    children.push(row([...(state.page > 0 ? [button('Previous exports', () => act(() => { state.page--; state.exported = null; }))] : []),
      ...((state.page + 1) * 5 < library.length ? [button('Next exports', () => act(() => { state.page++; state.exported = null; }))] : [])]));
    if (state.exported) {
      const saved = library.find(item => item.name === state.exported.name);
      if (!saved || JSON.stringify([saved]) !== state.exported.json) {
        state.exported = null;
        state.error = 'Saved workout changed. Choose it again.';
      } else children.push(TextInput({ label: 'Workout JSON to copy', multiline: true, value: state.exported.json, onChange: () => {} }));
    }
    children.push(button('Close export', () => act(() => { clear(state); state.pane = ''; })));
  }
  if (state.message) children.push(text(state.message));
  if (state.error) children.push(text(state.error));
  return View({}, children);
}
