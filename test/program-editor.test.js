import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as programData from '../common/program.js';
import * as programs from '../common/programs.js';
import * as training from '../common/training.js';

const plan = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 2, restSeconds: 60 };
const program = name => ({ name, description: '', weeks: [{ goal: '', days: Array(7).fill(null) }] });
function storage() {
  const values = new Map([['crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Programs' })]]);
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
function page(store) {
  const node = type => (props, children = []) => ({ type, props, children });
  const dependencies = { ...programData, ...programs, ...training, View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput') };
  const source = readFileSync(new URL('../setting/programs.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  const programView = new Function(...Object.keys(dependencies), source + '\nreturn programView;')(...Object.values(dependencies));
  let tree, redraws = 0;
  const render = () => { tree = programView(store, (...args) => { assert.equal(args.length, 0); redraws++; render(); }); };
  const nodes = () => {
    const result = [];
    const walk = value => { if (value && typeof value === 'object') { result.push(value); value.children.forEach(walk); } };
    walk(tree); return result;
  };
  const button = label => { const found = nodes().find(node => node.type === 'Button' && node.props.label.replace(/^✓ /, '') === label); assert.ok(found, 'Missing ' + label); return found.props.onClick; };
  const field = label => { const found = nodes().find(node => node.type === 'TextInput' && node.props.label === label); assert.ok(found, 'Missing ' + label); return found.props; };
  render();
  return { render, nodes, button, field, click: label => button(label)(), input: (label, value) => field(label).onChange(value),
    texts: () => nodes().filter(node => node.type === 'Text').flatMap(node => node.children).join('\n'),
    redraws: () => redraws, reset: () => programView(store, null) };
}
const nameLabel = 'Program name (1–40 characters)';
const dayLabel = 'Day label (1–40 characters)';

test('typing keeps callbacks and focus stable, validates full text on save and recovers invalid day drafts', () => {
  const store = storage(), ui = page(store);
  const type = ui.field(nameLabel).onChange, save = ui.button('Save program');
  for (const value of ['P', 'Pr', 'Program']) type(value);
  ui.input('Program description (up to 240 characters)', 'First line\nSecond line');
  ui.input('Week goal (up to 80 characters)', 'Practice');
  assert.equal(ui.redraws(), 0);
  save();
  assert.equal(programs.readPrograms(store)[0].name, 'Program');
  assert.equal(programs.readPrograms(store)[0].description, 'First line\nSecond line');
  assert.equal(programs.readPrograms(store)[0].weeks[0].goal, 'Practice');
  ui.input(nameLabel, 'x'.repeat(41)); ui.click('Save program');
  assert.equal(ui.field(nameLabel).value.length, 41);
  assert.equal(programs.readPrograms(store).length, 1);
  ui.input(nameLabel, 'Recovered'); ui.input(dayLabel, 'y'.repeat(41)); ui.click('Set rest or note'); ui.click('Save program');
  assert.equal(ui.field(dayLabel).value.length, 41);
  assert.equal(programs.readPrograms(store).length, 1);
  ui.input(dayLabel, 'Rest'); ui.click('Rename day'); ui.click('Save program');
  assert.deepEqual(programs.readPrograms(store).find(item => item.name === 'Recovered').weeks[0].days[0], { name: 'Rest' });
});

test('workout snapshots, week operations, copy/move and destination confirmation retain compact source summaries', () => {
  const store = storage();
  training.saveWorkout(store, 'Circuit', { exercises: [plan, plan], rounds: 10, sets: [{ start: 1, end: 2, repeats: 10 }] });
  const ui = page(store);
  ui.input(nameLabel, 'Block'); ui.click('Assign named workout'); ui.click('Use workout Circuit');
  assert.ok(ui.texts().includes('Circuit · 2 exercises · 10 rounds'));
  assert.ok(!ui.texts().includes('20 exercises'));
  ui.click('Copy workout'); ui.click('Day 2'); ui.click('Paste workout here');
  ui.click('Move workout'); ui.click('Day 1'); ui.click('Move workout here');
  ui.click('Cancel program action'); ui.click('Move workout here'); ui.click('Confirm replace day');
  ui.click('Duplicate week'); ui.click('Remove week'); ui.click('Cancel program action');
  ui.click('Add week'); ui.click('Remove week'); ui.click('Confirm remove week');
  ui.click('Save program');
  training.saveWorkout(store, 'Circuit', plan, true);
  const saved = programs.readPrograms(store)[0];
  assert.equal(saved.weeks.length, 2);
  assert.equal(saved.weeks[0].days[1], null);
  assert.equal(saved.weeks[0].days[0].plan.sets[0].repeats, 10);
  assert.deepEqual(saved.weeks[0], saved.weeks[1]);
  ui.click('Day 1'); ui.click('Make day open'); ui.click('Save program'); ui.click('Confirm program overwrite');
  assert.equal(programs.readPrograms(store)[0].weeks[1].days[0], null);
});

test('week and library lists stay bounded and stale selections cannot assign changed workouts', () => {
  const store = storage();
  for (let index = 0; index < 7; index++) training.saveWorkout(store, 'Workout ' + index, plan);
  const ui = page(store);
  for (let index = 1; index < 16; index++) ui.click('Add week');
  assert.ok(!ui.nodes().some(node => node.props.label === 'Add week'));
  ui.click('Assign named workout');
  assert.equal(ui.nodes().filter(node => node.props.label?.startsWith('Use workout ')).length, 5);
  const stale = ui.button('Use workout Workout 0');
  training.saveWorkout(store, 'Workout 0', { ...plan, reps: 9 }, true); stale();
  assert.match(ui.texts(), /Workout changed/);
  ui.click('Next workouts'); assert.equal(ui.nodes().filter(node => node.props.label?.startsWith('Use workout ')).length, 2);
  ui.click('Use workout Workout 5'); ui.click('Save program');
  const saved = programs.readPrograms(store)[0];
  assert.equal(saved.weeks.length, 16); assert.equal(saved.weeks[15].days[0].name, 'Workout 5');
});

test('program picker explains that legacy Hangboard workouts cannot be assigned', () => {
  const store = storage();
  training.saveWorkout(store, 'Holds', { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 5, reps: 2 }], rounds: 1 });
  const ui = page(store);
  ui.click('Assign named workout');
  assert.match(ui.texts(), /Legacy Hangboard workouts cannot be assigned to programs/);
});

test('save/remove confirmations reject stale data and stale actions after cancel or navigation', () => {
  const store = storage(); programs.saveProgram(store, program('Block'));
  const ui = page(store);
  ui.input(nameLabel, 'Block'); ui.click('Save program');
  const overwrite = ui.button('Confirm program overwrite');
  ui.click('Cancel program action'); overwrite();
  assert.equal(programs.readPrograms(store)[0].description, '');
  ui.click('Save program'); const changed = ui.button('Confirm program overwrite');
  programs.saveProgram(store, { ...program('Block'), description: 'Elsewhere' }, true); changed();
  assert.match(ui.texts(), /Saved program changed/);
  ui.click('Saved programs'); ui.click('Remove program Block');
  const remove = ui.button('Confirm remove program');
  store.setItem('crux.view', JSON.stringify({ tab: 'Live' })); ui.reset(); remove();
  assert.equal(programs.readPrograms(store).length, 1);
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Programs' })); ui.render();
  assert.ok(!ui.nodes().some(node => node.props.label === 'Confirm remove program'));
  ui.click('Remove program Block'); ui.click('Confirm remove program'); assert.deepEqual(programs.readPrograms(store), []);
});

test('draft switching is explicit, preserves edits on cancel and ignores queued typing/buttons after switch', () => {
  const store = storage(); programs.saveProgram(store, program('Saved'));
  const ui = page(store), oldType = ui.field(nameLabel).onChange, oldSave = ui.button('Save program');
  oldType('Unsaved'); ui.click('New program'); ui.click('Cancel program action');
  assert.equal(ui.field(nameLabel).value, 'Unsaved');
  ui.click('Saved programs'); ui.click('Load program Saved'); ui.click('Replace program draft');
  oldType('Wrong'); oldSave(); assert.equal(ui.field(nameLabel).value, 'Saved');
  ui.input(nameLabel, 'Kept'); ui.reset(); ui.render(); assert.equal(ui.field(nameLabel).value, 'Kept');
  assert.equal(programs.readPrograms(store)[0].name, 'Saved');
});

test('import requires a fresh validated preview and exports plain programs or exact named workout arrays on demand', () => {
  const store = storage(); training.saveWorkout(store, 'Routes', plan); store.setItem('private', 'location');
  const imported = { ...program('Imported'), description: 'Desktop copy' };
  imported.weeks[0].days[0] = { name: 'Routes', plan };
  const ui = page(store);
  ui.click('Import and export'); ui.input('Paste program JSON', '{'); ui.click('Validate program JSON');
  assert.equal(programs.readPrograms(store).length, 0);
  const type = ui.field('Paste program JSON').onChange;
  type('{"name":'); type(JSON.stringify(imported)); ui.click('Validate program JSON');
  const use = ui.button('Use imported program'); ui.input('Paste program JSON', JSON.stringify(program('Changed'))); use();
  assert.match(ui.texts(), /Validate the edited JSON/);
  ui.click('Validate program JSON'); ui.click('Use imported program');
  assert.equal(ui.field(nameLabel).value, 'Changed');
  ui.click('Import and export'); ui.input('Paste program JSON', JSON.stringify(imported)); ui.click('Validate program JSON');
  ui.click('Use imported program'); ui.click('Replace program draft'); ui.click('Save program');
  ui.click('Import and export');
  assert.ok(!ui.nodes().some(node => node.props.label === 'Program JSON'));
  ui.click('Export current program'); assert.deepEqual(JSON.parse(ui.field('Program JSON').value), programData.validateProgram(imported));
  ui.click('Export named workouts'); assert.equal(ui.field('Named workouts JSON').value, JSON.stringify(training.readLibrary(store)));
  assert.ok(!ui.field('Named workouts JSON').value.includes('location'));
});

test('saved program paging, corrupt storage, and active/default/calendar copies remain independent', () => {
  const store = storage();
  for (let index = 0; index < 12; index++) programs.saveProgram(store, program('Plan ' + String(index).padStart(2, '0')));
  programs.startProgram(store, program('Active'), '2026-12-18');
  store.setItem('crux.plan', JSON.stringify(plan)); store.setItem('crux.calendar', '{"2026-12-19":true}');
  const before = ['crux.activeProgram', 'crux.plan', 'crux.calendar'].map(key => store.getItem(key));
  const ui = page(store); ui.click('Saved programs');
  assert.equal(ui.nodes().filter(node => node.props.label?.startsWith('Load program ')).length, 5);
  ui.click('Next programs'); ui.click('Next programs');
  assert.equal(ui.nodes().filter(node => node.props.label?.startsWith('Load program ')).length, 2);
  ui.click('Load program Plan 10'); ui.input(nameLabel, 'Extra'); ui.click('Save program'); assert.equal(programs.readPrograms(store).length, 12);
  assert.deepEqual(['crux.activeProgram', 'crux.plan', 'crux.calendar'].map(key => store.getItem(key)), before);
  store.setItem(programs.programsKey, '{'); ui.click('Saved programs'); assert.match(ui.texts(), /Program library unavailable/);
  assert.equal(store.getItem(programs.programsKey), '{');
});
