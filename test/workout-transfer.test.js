import test from 'node:test';
import assert from 'node:assert/strict';
import { workoutTransferView } from '../setting/workout-transfer.js';
import { readLibrary, saveWorkout, parseLibrary, libraryKey } from '../common/training.js';

const legacy = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 3, restSeconds: 60 };
const hang = { exercises: [{ discipline: 'hangboard', name: 'Crimp', climbSeconds: 10, restSeconds: 5, reps: 2 }], rounds: 2, description: 'Hang safely' };
const summary = plan => 'Workout summary · ' + JSON.stringify(plan);
function native(run) {
  const saved = Object.fromEntries(['Text', 'View', 'Button', 'TextInput'].map(key => [key, globalThis[key]]));
  for (const type of Object.keys(saved)) globalThis[type] = (props, children = []) => ({ type, props, children });
  try { run(); } finally { Object.assign(globalThis, saved); }
}
function all(tree) { return tree ? [tree, ...(tree.children || []).flatMap(child => typeof child === 'object' ? all(child) : [])] : []; }
const words = tree => all(tree).filter(node => node.type === 'Text').flatMap(node => node.children).join(' ');
function harness(initial = []) {
  const values = new Map([['crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Library' })]]), writes = [], reads = [];
  const storage = { getItem(key) { reads.push(key); return values.get(key); }, setItem(key, value) { writes.push(key); values.set(key, value); } };
  for (const item of initial) saveWorkout(storage, item.name, item.plan);
  writes.length = 0;
  let tree, refreshes = 0;
  const refresh = () => {
    refreshes++;
    tree = workoutTransferView(storage, refresh, readLibrary(storage), summary);
  };
  const action = (label, old = tree) => {
    const node = all(old).find(node => node.type === 'Button' && node.props.label === label);
    assert.ok(node, 'Missing ' + label);
    return node.props.onClick;
  };
  const input = label => {
    const node = all(tree).find(node => node.type === 'TextInput' && node.props.label === label);
    assert.ok(node, 'Missing input ' + label);
    return node.props;
  };
  refresh();
  return { storage, values, writes, reads, refresh, action, input,
    get tree() { return tree; }, get refreshes() { return refreshes; },
    click: label => action(label)(), edit: (label, value) => input(label).onChange(value),
    review(items) {
      action('Import workouts')();
      input('Workout JSON to import').onChange(JSON.stringify(items));
      action('Review workouts')();
    }
  };
}

test('initial compact view keeps transfer collapsed and all drafts in memory, with an empty export library', () => native(() => {
  const h = harness();
  assert.deepEqual(all(h.tree).filter(node => node.type === 'Button').map(node => node.props.label), ['Import workouts', 'Export workout']);
  assert.equal(all(h.tree).filter(node => node.type === 'TextInput').length, 0);
  h.click('Export workout');
  assert.match(words(h.tree), /No saved workouts/);
  h.click('Import workouts');
  h.edit('Workout JSON to import', '[private typed text');
  h.click('Import workouts');
  assert.equal(h.input('Workout JSON to import').value, '[private typed text');
  assert.equal(h.writes.length, 0);
  assert.equal(h.values.size, 1);
  assert.ok(h.reads.every(key => key === 'crux.view' || key === libraryKey));
  workoutTransferView(h.storage, null);
}));

test('real parser rejects malformed, duplicate, oversized and invalid plans before any save', () => native(() => {
  const h = harness();
  h.click('Import workouts');
  for (const value of ['{bad', '{}', '[]', JSON.stringify([{ name: 'A', plan: legacy }, { name: ' A ', plan: legacy }]),
    JSON.stringify([{ name: 'Bad', plan: { ...legacy, grade: 'invalid' } }]),
    JSON.stringify(Array.from({ length: 101 }, (_, index) => ({ name: 'P' + index, plan: legacy }))),
    JSON.stringify([{ name: '雪'.repeat(180000), plan: legacy }])]) {
    h.edit('Workout JSON to import', value);
    h.click('Review workouts');
    assert.equal(all(h.tree).some(node => node.props.label === 'Save reviewed workout'), false);
    assert.equal(h.writes.length, 0);
  }
  h.edit('Workout JSON to import', 'x'.repeat(512 * 1024 + 1));
  assert.match(words(h.tree), /512 KiB/);
  assert.equal(h.input('Workout JSON to import').value, '');
}));

test('review one legacy or Hangboard workout at a time and save trimmed edited names without an input redraw', () => native(() => {
  const h = harness();
  const raw = [{ name: 'Legacy', plan: legacy }, { name: 'Hangboard', plan: hang }];
  h.review(raw);
  assert.match(words(h.tree), /Workout 1 of 2 · Hangboard/);
  assert.match(words(h.tree), /Hang safely/);
  const before = h.refreshes;
  h.edit('Save as workout name', ' '.repeat(50) + ' New hanger ' + ' '.repeat(50));
  assert.equal(h.refreshes, before, 'typing does not redraw the field');
  h.click('Save reviewed workout');
  assert.deepEqual(readLibrary(h.storage), parseLibrary([{ name: 'New hanger', plan: hang }]));
  h.click('Next workout');
  assert.match(words(h.tree), /Workout 2 of 2 · Legacy/);
  h.click('Save reviewed workout');
  assert.equal(readLibrary(h.storage).length, 2);
  h.click('Previous workout');
  assert.match(words(h.tree), /Workout 1 of 2/);
  assert.equal(h.input('Save as workout name').value, 'Hangboard');
  assert.ok(h.writes.every(key => key === libraryKey));
}));

test('overlong destination text remains recoverable and validates only on explicit Save', () => native(() => {
  const h = harness();
  h.review([{ name: 'A', plan: legacy }]);
  const text = 'x'.repeat(41), before = h.refreshes;
  h.edit('Save as workout name', text);
  assert.equal(h.refreshes, before);
  h.click('Import workouts');
  assert.equal(h.input('Save as workout name').value, text, 'reopening active Import keeps the reviewed draft');
  h.click('Save reviewed workout');
  assert.equal(h.input('Save as workout name').value, text);
  assert.match(words(h.tree), /1–40/);
  assert.equal(h.writes.length, 0);
  h.edit('Save as workout name', '  Fixed  ');
  h.click('Save reviewed workout');
  assert.equal(readLibrary(h.storage)[0].name, 'Fixed');
}));

test('overwrite requires a separate confirmation and uses the current saved target fingerprint', () => native(() => {
  const original = { ...legacy, grade: '5.8' }, imported = { ...legacy, grade: '5.11a' };
  const h = harness([{ name: 'Existing', plan: original }, { name: 'Other', plan: legacy }]);
  h.review([{ name: 'Existing', plan: imported }]);
  h.click('Save reviewed workout');
  assert.equal(h.writes.length, 0);
  assert.match(words(h.tree), /5.8/); assert.match(words(h.tree), /5.11a/);
  const oldConfirm = h.action('Confirm workout overwrite');
  h.click('Cancel overwrite'); oldConfirm();
  assert.equal(h.writes.length, 0);
  h.click('Save reviewed workout');
  saveWorkout(h.storage, 'Existing', { ...legacy, grade: '5.12a' }, true);
  const before = h.values.get(libraryKey), count = h.writes.length;
  h.click('Confirm workout overwrite');
  assert.match(words(h.tree), /Saved workout changed/);
  assert.equal(h.values.get(libraryKey), before); assert.equal(h.writes.length, count);
  h.click('Save reviewed workout'); h.click('Confirm workout overwrite');
  assert.deepEqual(readLibrary(h.storage), [{ name: 'Existing', plan: imported }, { name: 'Other', plan: legacy }]);
}));

test('draft edits invalidate Confirm without redraw and deleted targets cannot turn confirmation into a new save', () => native(() => {
  const h = harness([{ name: 'Existing', plan: legacy }]);
  h.review([{ name: 'Existing', plan: hang }]); h.click('Save reviewed workout');
  const old = h.action('Confirm workout overwrite'), count = h.refreshes;
  h.edit('Save as workout name', 'Renamed');
  assert.equal(h.refreshes, count);
  old();
  assert.match(words(h.tree), /Draft changed/); assert.equal(h.writes.length, 0);
  h.edit('Save as workout name', 'Existing'); h.click('Save reviewed workout');
  h.values.set(libraryKey, '[]');
  h.click('Confirm workout overwrite');
  assert.match(words(h.tree), /Saved workout changed/);
  assert.equal(h.values.get(libraryKey), '[]');
}));

test('old review navigation after replacing pasted JSON reports a clean review-again message', () => native(() => {
  for (const label of ['Next workout', 'Previous workout', 'Save reviewed workout']) {
    const h = harness();
    h.review([{ name: 'A', plan: legacy }, { name: 'B', plan: legacy }, { name: 'C', plan: legacy }]);
    if (label === 'Previous workout') h.click('Next workout');
    const old = h.action(label);
    h.edit('Workout JSON to import', JSON.stringify([{ name: 'Replacement', plan: hang }]));
    old();
    assert.match(words(h.tree), /Review the JSON again/);
    assert.doesNotMatch(words(h.tree), /Cannot read|null|undefined/);
    assert.equal(h.writes.length, 0);
    h.click('Review workouts');
    assert.match(words(h.tree), /Replacement/);
  }
}));

test('capacity does not evict other workouts, while a confirmed existing replacement remains possible at 100', () => native(() => {
  const h = harness(Array.from({ length: 100 }, (_, index) => ({ name: 'P' + String(index).padStart(3, '0'), plan: legacy })));
  h.review([{ name: 'New', plan: hang }]);
  h.click('Save reviewed workout');
  assert.match(words(h.tree), /100/); assert.equal(h.writes.length, 0);
  const other = readLibrary(h.storage).slice(1);
  h.edit('Save as workout name', 'P000');
  h.click('Save reviewed workout'); h.click('Confirm workout overwrite');
  assert.equal(readLibrary(h.storage).length, 100);
  assert.deepEqual(readLibrary(h.storage).slice(1), other);
  assert.deepEqual(readLibrary(h.storage)[0].plan, parseLibrary([{ name: 'P000', plan: hang }])[0].plan);
}));

test('single export reads fresh saved plans, uses a portable array and invalidates stale selection/output', () => native(() => {
  const h = harness([{ name: 'Hangboard', plan: hang }, { name: 'Legacy', plan: legacy }]);
  h.click('Export workout');
  const stale = h.action('Export Legacy');
  saveWorkout(h.storage, 'Legacy', { ...legacy, reps: 8 }, true);
  stale();
  assert.match(words(h.tree), /Saved workout changed/);
  assert.equal(all(h.tree).some(node => node.props.label === 'Workout JSON to copy'), false);
  h.click('Export Hangboard');
  const copy = h.input('Workout JSON to copy');
  assert.deepEqual(JSON.parse(copy.value), [readLibrary(h.storage).find(item => item.name === 'Hangboard')]);
  assert.deepEqual(parseLibrary(copy.value), JSON.parse(copy.value));
  const before = h.values.get(libraryKey);
  copy.onChange('anything');
  assert.equal(h.values.get(libraryKey), before);
  saveWorkout(h.storage, 'Hangboard', legacy, true); h.refresh();
  assert.equal(all(h.tree).some(node => node.props.label === 'Workout JSON to copy'), false);
  assert.match(words(h.tree), /Saved workout changed/);
}));

test('export pagination selects only one fresh workout and reads no history/default/calendar/program state', () => native(() => {
  const h = harness(Array.from({ length: 7 }, (_, index) => ({ name: 'P' + index, plan: legacy })));
  h.click('Export workout');
  assert.equal(all(h.tree).filter(node => node.type === 'Button' && /^Export P/.test(node.props.label)).length, 5);
  h.click('Next exports');
  assert.equal(all(h.tree).filter(node => node.type === 'Button' && /^Export P/.test(node.props.label)).length, 2);
  h.click('Export P6');
  assert.equal(JSON.parse(h.input('Workout JSON to copy').value).length, 1);
  h.click('Previous exports');
  assert.equal(all(h.tree).some(node => node.props.label === 'Workout JSON to copy'), false);
  assert.ok(h.reads.every(key => key === 'crux.view' || key === libraryKey));
  assert.equal(h.writes.length, 0);
}));

test('exit, bad view, cancel and replaced source invalidate stale callbacks and clear transient JSON', () => native(() => {
  for (const raw of ['{bad', '[]', 'null', '{}', '{"tab":"Logbook"}', '{"tab":"Workout","workoutSection":"Programs"}']) {
    const h = harness(); h.review([{ name: 'A', plan: legacy }]);
    const save = h.action('Save reviewed workout');
    h.values.set('crux.view', raw); save();
    assert.equal(h.writes.length, 0);
    h.values.set('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Library' })); h.refresh();
    assert.equal(all(h.tree).some(node => node.type === 'TextInput'), false);
    save(); assert.equal(h.writes.length, 0);
  }
  const h = harness(); h.review([{ name: 'A', plan: legacy }]);
  const save = h.action('Save reviewed workout');
  h.click('Cancel import'); save();
  assert.equal(h.writes.length, 0);
  h.click('Import workouts');
  assert.equal(h.input('Workout JSON to import').value, '');
  h.review([{ name: 'A', plan: legacy }]);
  const again = h.action('Save reviewed workout');
  workoutTransferView(h.storage, null); again(); h.refresh();
  assert.equal(h.writes.length, 0);
  assert.equal(all(h.tree).some(node => node.type === 'TextInput'), false);
}));


test('replacing the source cancels pending overwrite and failed persistence does not change saved workouts', () => native(() => {
  const h = harness([{ name: 'Existing', plan: legacy }]);
  h.review([{ name: 'Existing', plan: hang }]); h.click('Save reviewed workout');
  const confirm = h.action('Confirm workout overwrite');
  h.edit('Workout JSON to import', JSON.stringify([{ name: 'Replacement', plan: legacy }]));
  confirm();
  assert.match(words(h.tree), /Draft changed/);
  assert.equal(h.writes.length, 0);
  h.click('Review workouts');
  const previous = h.values.get(libraryKey);
  h.storage.setItem = () => { throw new Error('Storage full'); };
  h.click('Save reviewed workout');
  assert.match(words(h.tree), /Storage full/);
  assert.equal(h.values.get(libraryKey), previous);
}));
