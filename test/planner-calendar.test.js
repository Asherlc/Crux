import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mount, readLibrary, transferDay, workoutSummary, readTrainingHistory } from '../.tools/planner-calendar.js';
import { validateProgram, shiftDay } from '../common/program.js';
import { readLibrary as phoneLibrary } from '../common/training.js';
import { readImports } from '../common/import.js';
import { trainingWeek } from '../common/calendar.js';
import { createSession, startAttempt, finishAttempt, finishSession, recordSample, pauseSession, resumeSession } from '../common/session.js';
import { hangIntervals } from '../common/hangboard.js';
import { bulkSessions, MAX_JSON } from '../.tools/bulk-sessions.js';
import { bytes } from '../common/areas.js';

const plan = () => ({ discipline: 'lead', system: 'YDS', grade: '5.10a', reps: 3, restSeconds: 60 });
const program = () => ({ name: 'Build strength', description: 'My own training', weeks: [
  { goal: 'Movement', days: [{ name: 'Routes', plan: plan() }, { name: 'Easy walk' }, null, null, null, null, null] },
  { goal: 'Recover', days: [null, null, null, null, null, null, null] },
] });
const html = readFileSync(new URL('../.tools/planner-calendar.html', import.meta.url), 'utf8');
class Element {
  constructor(tag = 'div', doc = null) { this.ownerDocument = doc; this.style = {}; this.tagName = tag; this.children = []; this.handlers = {}; this.attributes = {}; this.value = ''; this.hidden = false; this.dataset = {}; this.files = []; }
  append(...items) { this.children.push(...items); }
  appendChild(item) { this.children.push(item); return item; }
  replaceChildren(...items) { this.children = items; }
  addEventListener(type, callback) { (this.handlers[type] ||= []).push(callback); }
  async emit(type, props = {}) { if (type === 'click' && this.disabled) return; for (const callback of this.handlers[type] || []) await callback({ target: this, preventDefault() {}, ...props }); }
  setAttribute(key, value) { this.attributes[key] = value; }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector) {
    const all = this.children.flatMap(child => [child, ...(typeof child.querySelectorAll === 'function' ? child.querySelectorAll('*') : [])]);
    return selector === '*' ? all : all.filter(child => selector.startsWith('#') ? child.id === selector.slice(1) || child.attributes.id === selector.slice(1) : child.tagName === selector);
  }
  contains(element) { return element === this || this.querySelectorAll('*').includes(element); }
  scrollIntoView(options) { this.scrolled = options; }
  showModal() { this.open = true; this.shown = (this.shown || 0) + 1; }
  close() { this.open = false; this.closed = (this.closed || 0) + 1; }
  focus() { this.focused = true; }
  select() { this.selected = true; }
  click() { return this.emit('click'); }
  remove() { this.removed = true; }
}
function harness() {
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m => [m[1], new Element()]));
  const calls = { confirms: [], timers: [], events: {}, answer: true };
  const win = { confirm(message) { calls.confirms.push(message); return calls.answer; },
    addEventListener(type, fn) { calls.events[type] = fn; }, setTimeout(fn) { calls.timers.push(fn); }, navigator: {} };
  const root = { defaultView: win, body: new Element('body'), getElementById(id) { const element = elements.get(id) || [...elements.values()].flatMap(el => el.querySelectorAll('*')).find(el => el.id === id || el.attributes.id === id); assert.ok(element, id); return element; }, createElement: tag => new Element(tag, root) };
  for (const element of elements.values()) element.ownerDocument = root;
  const api = mount(root), $ = id => root.getElementById(id);
  return { $, win, root, calls, api, async saveWorkout() { await $('workout-editor').querySelector('form').emit('submit'); }, async editorButton(label) { const el = $('workout-editor').querySelectorAll('button').find(el => el.textContent === label); assert.ok(el, label); await el.emit('click'); }, async open(type, value) { await api.importText(type, () => typeof value === 'string' ? value : JSON.stringify(value)); },
    async click(id) { await $(id).emit('click'); }, async input(id, value) { $(id).value = value; await $(id).emit('input'); },
    async output() { await $('copy-program').emit('click'); return JSON.parse($('output-json').value); } };
}

test('library uses phone canonical validation, bounded bytes and interoperable printable names', () => {
  const raw = JSON.stringify([{ name: ' Z ', plan: plan() }, { name: 'A', plan: plan() }]);
  assert.deepEqual(readLibrary(raw), phoneLibrary({ getItem: () => raw }));
  for (const bad of ['', '  \n ', '{}', '[null]', JSON.stringify([{ name: 'Bad\u0000name', plan: plan() }]),
    JSON.stringify([{ name: 'A', plan: plan() }, { name: 'A', plan: plan() }]), JSON.stringify([{ name: 'A', plan: { ...plan(), grade: 'unknown' } }]),
    ' '.repeat(512 * 1024) + '[]']) assert.throws(() => readLibrary(bad));
  const unicode = JSON.stringify([{ name: 'é'.repeat(40), plan: plan() }]) + ' '.repeat(512 * 1024 - 150);
  assert.ok(bytes(unicode) > 512 * 1024); assert.throws(() => readLibrary(unicode), /512/);
});

test('move and copy canonical snapshots across weeks without aliasing or invented workouts', () => {
  const source = program(), original = JSON.stringify(source);
  const moved = transferDay(source, 0, 10); assert.equal(moved.weeks[0].days[0], null); assert.equal(moved.weeks[1].days[3].name, 'Routes');
  const copied = transferDay(source, 0, 7, true); copied.weeks[1].days[0].plan.grade = '5.9';
  assert.equal(copied.weeks[0].days[0].plan.grade, '5.10a'); assert.equal(JSON.stringify(source), original);
  assert.deepEqual(transferDay(source, 1, 8).weeks[1].days[1], { name: 'Easy walk' });
  for (const args of [[-1, 0], [0, 14], [0.5, 1], [5, 1]]) assert.throws(() => transferDay(source, ...args));
});

test('initial calendar is open, first clean import needs no confirmation and output is compact canonical JSON', async () => {
  const h = harness(); assert.equal(h.$('calendar').children.length, 7);
  assert.ok(h.$('calendar').children.every(card => card.children[1].textContent === 'Open day'));
  await h.open('program', program()); assert.equal(h.calls.confirms.length, 0);
  const output = await h.output(); assert.deepEqual(output, validateProgram(program()));
  assert.equal(h.$('output-json').value, JSON.stringify(output)); assert.deepEqual(Object.keys(output), ['name', 'description', 'weeks']);
  await h.open('library', [{ name: 'Routes', plan: plan() }]); assert.equal(h.calls.confirms.length, 0);
});

test('legacy Hangboard library items stay removable and downloadable but cannot be edited, duplicated or scheduled', async () => {
  const h = harness();
  const hang = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 5, reps: 2 }], rounds: 1 };
  await h.open('library', [{ name: 'Holds', plan: hang }]);
  assert.equal(h.$('assign-workout').disabled, true);
  await h.click('edit-workout');
  assert.match(h.$('status').textContent, /cannot be edited/);
  await h.click('duplicate-workout');
  assert.match(h.$('status').textContent, /cannot be edited/);
  await h.click('download-workout');
  assert.deepEqual(JSON.parse(h.$('output-json').value), [{ name: 'Holds', plan: hang }]);
  h.calls.answer = false;
  await h.click('remove-workout');
  assert.equal(h.$('edit-workout').disabled, false);
  h.calls.answer = true;
  await h.click('remove-workout');
  assert.equal(h.$('edit-workout').disabled, true);
});

test('malformed, oversized and declined replacements retain program text and day selection', async () => {
  const h = harness(); await h.open('program', program()); await h.$('calendar').children[1].emit('click');
  await h.input('description', 'Still typing'); const before = await h.output();
  await h.open('program', '{'); assert.equal(h.$('description').value, 'Still typing'); assert.ok(h.$('selected-title').textContent.includes('Day 2'));
  await h.open('program', ' '.repeat(512 * 1024) + '{}'); assert.equal(h.$('status').dataset.error, 'true');
  h.calls.answer = false; await h.open('program', { ...program(), name: 'Replacement' }); assert.deepEqual(await h.output(), before);
  assert.equal(h.$('program-name').value, 'Build strength'); assert.equal(h.calls.confirms.length, 1);
});

test('week navigation selects visible days and pending moves keep their source across weeks', async () => {
  const h = harness(); await h.open('program', program()); await h.click('move-day');
  await h.click('next-week'); assert.ok(h.$('selected-title').textContent.includes('Week 2'));
  await h.$('calendar').children[2].emit('click');
  const moved = await h.output(); assert.equal(moved.weeks[0].days[0], null); assert.equal(moved.weeks[1].days[2].name, 'Routes');
  await h.click('previous-week'); assert.ok(h.$('selected-title').textContent.includes('Week 1'));
  await h.$('week-list').children[1].emit('click'); assert.ok(h.$('selected-title').textContent.includes('Week 2'));
  await h.input('day-name', 'Visible note'); await h.click('save-day-name');
  assert.equal((await h.output()).weeks[1].days[2].name, 'Visible note');
});

test('imported legacy Hangboard library entries cannot be assigned to a program day', async () => {
  const h = harness();
  const hang = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 5, reps: 2 }], rounds: 1 };
  await h.open('library', [{ name: 'Holds', plan: hang }, { name: 'Routes', plan: plan() }]);
  h.$('workout-select').value = '0'; await h.$('workout-select').emit('change');
  assert.equal(h.$('assign-workout').disabled, true);
  await h.click('assign-workout');
  assert.equal((await h.output()).weeks[0].days[0], null);
  h.$('workout-select').value = '1'; await h.$('workout-select').emit('change');
  assert.equal(h.$('assign-workout').disabled, false);
  await h.click('assign-workout');
  assert.equal((await h.output()).weeks[0].days[0].plan.discipline, 'lead');
});

test('workout choice survives day changes and bad select values never assign a default', async () => {
  const h = harness(); await h.open('library', [{ name: 'A', plan: plan() }, { name: 'B', plan: { ...plan(), grade: '5.9' } }]);
  h.$('workout-select').value = '1'; await h.$('workout-select').emit('change');
  await h.$('calendar').children[1].emit('click'); assert.equal(h.$('workout-select').value, '1');
  await h.click('assign-workout'); assert.equal((await h.output()).weeks[0].days[1].name, 'B');
  for (const bad of ['', '-1', '0.5', '999', ' 0']) { h.$('workout-select').value = bad; await h.click('assign-workout'); assert.equal(h.$('status').dataset.error, 'true'); }
  await h.input('day-name', 'Rest today'); await h.click('rest-day');
  assert.deepEqual((await h.output()).weeks[0].days[1], { name: 'Rest today' });
  await h.click('open-day'); assert.equal((await h.output()).weeks[0].days[1], null);
});

test('duplicate week copies snapshots, add and guarded remove obey 1 through 16 weeks', async () => {
  const h = harness(); await h.open('program', program()); await h.click('previous-week'); await h.click('duplicate-week');
  const copy = await h.output(); assert.equal(copy.weeks.length, 3); assert.deepEqual(copy.weeks[0], copy.weeks[1]);
  await h.input('week-goal', 'Different goal'); assert.equal((await h.output()).weeks[0].goal, 'Movement');
  h.calls.answer = false; await h.click('remove-week'); assert.equal((await h.output()).weeks.length, 3);
  h.calls.answer = true; await h.click('remove-week');
  while (!(h.$('add-week').disabled)) await h.click('add-week');
  assert.equal((await h.output()).weeks.length, 16); assert.equal(h.$('duplicate-week').disabled, true);
  while (!(h.$('remove-week').disabled)) await h.click('remove-week');
  assert.equal((await h.output()).weeks.length, 1);
});

test('preview uses shared DST-safe relative dates and handles year overflow gracefully without changing exports', async () => {
  const h = harness(); await h.open('program', program()); const before = await h.output();
  h.$('preview-date').value = '2026-03-07'; await h.$('preview-date').emit('change');
  assert.equal(shiftDay('2026-03-07', 2), '2026-03-09'); assert.ok(h.$('calendar').children[2].children[0].textContent.includes('Day 3'));
  h.$('preview-date').value = '9999-12-31'; await h.$('preview-date').emit('change');
  assert.equal(h.$('calendar').children[1].children[0].textContent, 'Day 2');
  assert.ok(h.$('preview-hint').textContent.includes('outside')); assert.deepEqual(await h.output(), before);
});

test('delayed file reads and superseded imports cannot overwrite newer work', async () => {
  const h = harness(); let resolve;
  const delayed = h.api.importText('program', () => new Promise(r => resolve = r));
  await h.input('program-name', 'Newer edits'); resolve(JSON.stringify(program())); await delayed;
  assert.equal(h.$('program-name').value, 'Newer edits'); assert.equal(h.calls.confirms.length, 0);
  let resolveOld; const old = h.api.importText('program', () => new Promise(r => resolveOld = r));
  await h.open('program', { ...program(), name: 'Newest import' }); resolveOld(JSON.stringify(program())); await old;
  assert.equal(h.$('program-name').value, 'Newest import');
});

test('clipboard completion or failure after edits never replaces newer status or output', async () => {
  for (const fail of [false, true]) {
    const h = harness(); let resolve, reject;
    h.win.navigator.clipboard = { writeText: () => new Promise((a, b) => { resolve = a; reject = b; }) };
    await h.click('copy-program'); await h.input('description', 'Edited later');
    const message = h.$('status').textContent;
    if (fail) reject(Error('Clipboard failed')); else resolve(); await Promise.resolve();
    assert.equal(h.$('status').textContent, message); assert.equal(h.$('output').hidden, true); assert.equal(h.$('output-json').value, '');
  }
});

test('desktop drag copy uses selected program revision and occupied targets require confirmation', async () => {
  const h = harness(); await h.open('program', program());
  const transfer = { setData() {}, effectAllowed: '' };
  await h.$('calendar').children[0].emit('dragstart', { dataTransfer: transfer });
  await h.$('calendar').children[2].emit('drop', { ctrlKey: true });
  let result = await h.output(); assert.equal(result.weeks[0].days[0].name, result.weeks[0].days[2].name);
  await h.$('calendar').children[0].emit('dragstart', { dataTransfer: transfer });
  await h.input('week-goal', 'New goal'); await h.$('calendar').children[3].emit('drop');
  assert.equal((await h.output()).weeks[0].days[3], null);
  await h.$('calendar').children[0].emit('click'); await h.click('copy-day'); h.calls.answer = false;
  await h.$('calendar').children[1].emit('click'); result = await h.output(); assert.equal(result.weeks[0].days[1].name, 'Easy walk');
});

test('summaries resolve actual grade offsets, repeats and Hangboard timing without creating plans', () => {
  assert.ok(workoutSummary(plan()).includes('YDS 5.10a × 3'));
  const boulder = workoutSummary({ discipline: 'boulder', system: 'V', grade: 'V1', reps: 2, restSeconds: 60 });
  assert.ok(boulder.includes('boulder · V1 × 2')); assert.equal(boulder.includes('V V1'), false);
  const timed = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 5, reps: 2 }], rounds: 3 };
  assert.ok(workoutSummary(timed).includes('Edge · 10s × 2')); assert.ok(workoutSummary(timed).includes('3 rounds'));
  assert.equal(html.includes("connect-src 'none'"), true); assert.equal(html.includes('<!--SCRIPT-->'), true);
});

test('file guards reject oversized files before reading and download contains only compact canonical program', async t => {
  const h = harness(); let read = false;
  h.$('library-file').files = [{ size: 512 * 1024 + 1, text() { read = true; return '[]'; } }];
  await h.$('library-file').emit('change'); await Promise.resolve();
  assert.equal(read, false); assert.equal(h.$('status').dataset.error, 'true');
  let exported;
  t.mock.method(URL, 'createObjectURL', blob => { exported = blob; return 'blob:planner-test'; });
  t.mock.method(URL, 'revokeObjectURL', () => {});
  await h.open('program', program()); await h.click('download-program');
  assert.equal(await exported.text(), JSON.stringify(validateProgram(program())));
  assert.equal(h.root.body.children.at(-1).download, 'Crux-Program.json');
  assert.equal(h.root.body.children.at(-1).removed, true);
});

test('compact top controls precede the calendar and imports have reachable top links', () => {
  assert.ok(html.indexOf('id="calendar"') < html.indexOf('id="library-import"'));
  assert.ok(html.includes('href="#library-import"') && html.includes('href="#program-import"'));
  assert.ok(html.includes('<summary>Description · optional</summary>'));
  assert.ok(html.includes('grid-template-columns: repeat(7, minmax(0, 1fr))'));
  assert.ok(html.split('\n').every(line => line.length < 300));
});

test('blank library import preserves existing choices while explicit empty array clears them', async () => {
  const h = harness(); await h.open('library', [{ name: 'Routes', plan: plan() }]);
  for (const text of ['', '   \n ']) {
    await h.open('library', text);
    assert.equal(h.$('status').dataset.error, 'true'); assert.equal(h.$('assign-workout').disabled, false);
    assert.equal(h.$('workout-select').children[0].textContent, 'Routes');
  }
  assert.equal(h.calls.confirms.length, 0);
  await h.open('library', '[]'); assert.equal(h.calls.confirms.length, 1);
  assert.equal(h.$('assign-workout').disabled, true); assert.equal(h.$('workout-select').children.length, 0);
});

test('Assign confirms occupied workout or rest destination and declined replacement preserves it', async () => {
  const h = harness(); await h.open('program', program());
  await h.open('library', [{ name: 'New routes', plan: { ...plan(), grade: '5.9' } }]);
  h.calls.answer = false; await h.click('assign-workout');
  assert.equal(h.calls.confirms.length, 1); assert.ok(h.calls.confirms[0].includes('Routes'));
  assert.equal((await h.output()).weeks[0].days[0].name, 'Routes');
  h.calls.answer = true; await h.click('assign-workout');
  assert.equal((await h.output()).weeks[0].days[0].name, 'New routes');
  await h.$('calendar').children[1].emit('click'); h.calls.answer = false; await h.click('assign-workout');
  assert.equal((await h.output()).weeks[0].days[1].name, 'Easy walk');
  const count = h.calls.confirms.length;
  await h.$('calendar').children[2].emit('click'); await h.click('assign-workout');
  assert.equal(h.calls.confirms.length, count); assert.equal((await h.output()).weeks[0].days[2].name, 'New routes');
});

test('library and single-workout copy and download use the shared array format with descriptions', async t => {
  const h = harness(); const extended = { exercises: [{ ...plan(), climbSeconds: 0, offset: 0 }], rounds: 2, description: 'Footwork focus\nRest fully' };
  await h.open('library', [{name:'A',plan:extended},{name:'B',plan:plan()}]);
  await h.click('copy-library'); const library = JSON.parse(h.$('output-json').value); assert.equal(library.length,2); assert.equal(library[0].plan.description,extended.description);
  await h.click('copy-workout'); assert.deepEqual(JSON.parse(h.$('output-json').value),[library[0]]);
  await h.click('assign-workout'); assert.equal(h.$('day-description').textContent,extended.description);
  let blob; t.mock.method(URL,'createObjectURL',value=>{blob=value;return'blob:library';});t.mock.method(URL,'revokeObjectURL',()=>{});
  await h.click('download-library'); assert.deepEqual(JSON.parse(await blob.text()),library); assert.equal(h.root.body.children.at(-1).download,'Crux-Library.json');
  await h.click('download-workout'); assert.deepEqual(JSON.parse(await blob.text()),[library[0]]); assert.equal(h.root.body.children.at(-1).download,'Crux-Workout.json');
});

test('native editor modal is visible from initial top and day controls and cancel restores focus', async () => {
  const h=harness();await h.click('new-workout');
  assert.equal(h.$('workout-dialog').open,true);assert.equal(h.$('workout-dialog').shown,1);
  assert.equal(h.$('workout-name').focused,true);
  await h.click('new-day-workout');assert.equal(h.$('workout-dialog').shown,1);
  await h.click('cancel-workout');assert.equal(h.$('workout-dialog').open,false);
  assert.equal(h.$('workout-editor').children.length,0);assert.equal(h.$('new-workout').focused,true);
  await h.click('new-day-workout');await h.click('cancel-workout');assert.equal(h.$('new-day-workout').focused,true);
});

test('opening editor invalidates pending imports and blocks calendar operations until editor closes',async()=>{
  const h=harness();let resolve;const delayed=h.api.importText('program',()=>new Promise(r=>resolve=r));
  await h.click('new-workout');const before=h.$('program-name').value;
  await h.input('program-name','Blocked edit');await h.click('add-week');
  resolve(JSON.stringify(program()));await delayed;assert.equal(h.$('week-title').textContent,'Week 1 of 1');
  await h.open('library',[{name:'Ignored import',plan:plan()}]);
  await h.click('cancel-workout');await h.click('copy-library');assert.deepEqual(JSON.parse(h.$('output-json').value),[]);
  // Native modality prevents the actual input event. The handler also kept the underlying program unchanged.
  assert.equal((await h.output()).name,before);
});

test('workout dialog layout is scoped, readable and responsive without a second editor implementation',()=>{
  assert.ok(html.includes('<dialog id="workout-dialog"'));
  assert.ok(html.includes('<div id="workout-editor"></div>'));
  assert.ok(html.includes('max-width: 850px'));assert.ok(html.includes('minmax(min(100%, 145px), 1fr)'));
  assert.equal(html.includes('id="workout-name"'),false);
});

test('Escape uses the editor discard button and honors its dirty confirmation',async()=>{
  const h=harness();await h.click('new-workout');await h.input('workout-name','Unsaved name');
  let prevented=0;
  await h.$('workout-dialog').emit('cancel',{preventDefault(){prevented++;}});await Promise.resolve();
  assert.equal(prevented,1);assert.equal(h.$('workout-dialog').open,true);await h.editorButton('Keep editing');
  await h.$('workout-dialog').emit('cancel',{preventDefault(){prevented++;}});await Promise.resolve();
  await h.editorButton('Discard changes');
  assert.equal(h.$('workout-dialog').open,false);assert.equal(h.$('new-workout').focused,true);
});

test('confirmed removal leaves independently assigned plans and descriptions intact',async()=>{
  const h=harness();const extended={exercises:[{...plan(),climbSeconds:0,offset:0}],rounds:1,description:'Keep this description'};
  await h.open('library',[{name:'A',plan:extended}]);await h.click('assign-workout');
  h.calls.answer=false;await h.click('remove-workout');assert.equal(h.$('edit-workout').disabled,false);
  h.calls.answer=true;await h.click('remove-workout');assert.equal(h.$('edit-workout').disabled,true);
  await h.click('copy-library');assert.deepEqual(JSON.parse(h.$('output-json').value),[]);
  const saved=await h.output();assert.equal(saved.weeks[0].days[0].plan.description,extended.description);
});

test('real editor creates, edits and duplicates with conflict errors while assigned days stay independent',async()=>{
  const h=harness();await h.click('new-workout');await h.input('workout-name','Alpha');await h.input('workout-description','Original notes');await h.saveWorkout();
  assert.equal(h.$('workout-dialog').open,false);assert.equal(h.$('assign-workout').focused,true);assert.equal(h.$('assign-workout').scrolled.block,'center');
  assert.equal(h.$('library-state').textContent,'Library has unsaved changes · download it to keep your workouts');
  await h.click('assign-workout');assert.equal(h.$('day-description').textContent,'Original notes');
  await h.click('edit-workout');await h.input('workout-description','Edited notes');h.calls.answer=false;await h.saveWorkout();
  assert.equal(h.$('workout-dialog').open,true);assert.ok(h.$('workout-editor').querySelectorAll('p').some(el=>el.textContent.includes('Workout kept')));
  h.calls.answer=true;await h.saveWorkout();assert.equal(h.$('day-description').textContent,'Original notes');
  await h.click('copy-library');assert.equal(JSON.parse(h.$('output-json').value)[0].plan.description,'Edited notes');
  await h.click('duplicate-workout');await h.saveWorkout();
  assert.equal(h.$('workout-dialog').open,true);assert.ok(h.$('workout-editor').querySelectorAll('p').some(el=>el.textContent.includes('new name')));
  await h.input('workout-name','Beta');await h.saveWorkout();await h.click('copy-library');assert.equal(JSON.parse(h.$('output-json').value).length,2);
  await h.click('new-workout');await h.input('workout-name','Beta');await h.saveWorkout();
  assert.ok(h.$('workout-editor').querySelectorAll('p').some(el=>el.textContent.includes('already exists')));
  await h.click('cancel-workout');await h.editorButton('Discard changes');await h.click('copy-library');assert.equal(JSON.parse(h.$('output-json').value).length,2);
});

test('library import and chosen workout changes clear generated JSON and supersede delayed clipboard fallback',async()=>{
  for(const change of ['import','selection','export']){
    const h=harness();await h.open('library',[{name:'A',plan:plan()},{name:'B',plan:plan()}]);let reject;
    h.win.navigator.clipboard={writeText:()=>new Promise((_,r)=>reject=r)};await h.click('copy-workout');assert.ok(h.$('output-json').value);
    if(change==='import')await h.open('library',[{name:'C',plan:plan()}]);
    if(change==='selection'){h.$('workout-select').value='1';await h.$('workout-select').emit('change');}
    if(change==='export'){delete h.win.navigator.clipboard;await h.click('copy-program');}
    const value=h.$('output-json').value,message=h.$('status').textContent;h.$('output-json').selected=false;
    reject(Error('Old denied copy'));await Promise.resolve();await Promise.resolve();
    assert.equal(h.$('output-json').value,value);assert.equal(h.$('status').textContent,message);assert.equal(h.$('output-json').selected,false);
    if(change!=='export'){assert.equal(value,'');assert.equal(h.$('output').hidden,true);}
  }
});

test('export destinations and output labels distinguish workouts from programs with manual fallback',async()=>{
  const h=harness();await h.open('library',[{name:'One',plan:plan()}]);
  assert.equal(h.$('library-state').textContent,'1 workout · no autosave');
  for(const kind of ['workout','library']){
    await h.click('copy-'+kind);assert.ok(h.$('status').textContent.includes('Workout → Library → Import workouts'));
    assert.equal(h.$('output-title').textContent,'Workouts for Workout → Library → Import workouts');
    assert.equal(h.$('output-label').textContent,kind==='workout'?'Selected workout JSON array':'Workout library JSON array');
  }
  await h.click('copy-program');assert.ok(h.$('status').textContent.includes('phone Programs'));assert.equal(h.$('output-label').textContent,'Portable program JSON');
});

function recordedTraining(day = 0, count = 3, grade = '5.10a') {
  const at = new Date(2026, 2, 7 + day, 9).getTime();
  const s = createSession('Indoor', at, { discipline: 'lead', system: 'YDS', grade });
  s.plan = { ...plan(), grade }; s.planStartedAt = at;
  for (let i = 0; i < count; i++) {
    startAttempt(s, at + i * 10000 + 1000, { grade });
    recordSample(s, { heartRate: 231, altitude: 1234.5 });
    finishAttempt(s, at + i * 10000 + 5000);
  }
  finishSession(s, at + count * 10000 + 10000);
  s.notes = 'PRIVATE_HISTORY_NOTE'; s.gps = { pins: [{ lat: 47.123456, lon: -123.654321 }] };
  return s;
}
const overlay = h => h.$('calendar').children.map(card => card.children.find(el => el.className === 'day-history')?.textContent || '');
async function showHistory(h, sessions) {
  await h.input('history-json', JSON.stringify({ sessions }));
  await h.click('show-history');
}

test('history parser retains only matching fields, accepts real legacy and Hangboard sessions and rejects malformed sources atomically', () => {
  const s = recordedTraining(), raw = JSON.stringify({ sessions: [s] });
  const [safe] = readTrainingHistory(raw);
  assert.equal(safe.attempts.length, 3); assert.equal(safe.planStartedAt, s.startedAt);
  assert.equal(JSON.stringify({ sessions: [s] }), raw);
  assert.ok(!JSON.stringify(safe).includes('PRIVATE_HISTORY_NOTE')); assert.equal(safe.gps, undefined);
  assert.equal(safe.hrMax, undefined); assert.equal(safe.attempts[0].ascentM, undefined);
  const legacy = { ...s, plan: null }; delete legacy.planStartedAt; delete legacy.pausedMs;
  assert.equal(readTrainingHistory(JSON.stringify({ sessions: [legacy] }))[0].pausedMs, 0);
  const badChanges = [s => s.phase = 'rest', s => s.mode = 'Run', s => s.mode = 'toString', s => s.mode = ['Indoor'], s => s.current = {},
    s => s.startedAt = Infinity, s => s.finishedAt = s.startedAt, s => s.pausedMs = -1, s => s.pausedMs = 1.5,
    s => s.pausedMs = s.finishedAt - s.startedAt, s => s.attempts = null, s => s.attempts = [null],
    s => s.attempts[0].duration = -1, s => s.attempts[0].finishedAt = s.finishedAt + 1,
    s => s.attempts[0].grade = {}, s => s.attempts[0].system = {}, s => s.attempts[0].auto = 'true',
    s => s.attempts[1].startedAt = s.startedAt, s => s.plan = {}, s => s.planStartedAt = s.startedAt - 1,
    s => s.pauses = [[s.startedAt + 1, s.finishedAt]],
    s => { s.pausedMs = 2; s.pauses = [[s.startedAt + 100, s.startedAt + 101], [s.startedAt + 100, s.startedAt + 101]]; }];
  for (const change of badChanges) {
    const value = JSON.parse(raw).sessions[0]; change(value);
    assert.throws(() => readTrainingHistory(JSON.stringify({ sessions: [value] })));
  }
  for (const value of ['{', '{}', '{"sessions":[]}', JSON.stringify({ sessions: [s, s] }), JSON.stringify({ sessions: [s], extra: true })]) assert.throws(() => readTrainingHistory(value));
  assert.throws(() => readTrainingHistory('é'.repeat(MAX_JSON / 2 + 1)), /16 MiB/);
  assert.equal(bulkSessions({ sessions: [s] })[0], s);
});

test('history remains opt-in, requests a valid preview and clear removes all overlay and pasted data without changing exports', async () => {
  const h = harness(); await h.open('program', program()); const before = await h.output();
  assert.equal(h.$('history-json').value, ''); assert.equal(h.$('history-summary').hidden, true);
  await h.input('history-json', JSON.stringify({ sessions: [recordedTraining()] }));
  assert.ok(overlay(h).every(value => !value));
  await h.click('show-history'); assert.match(h.$('history-status').textContent, /1 session loaded.*2026-03-07/);
  assert.match(h.$('history-status').textContent, /Start date preview/); assert.ok(overlay(h).every(value => !value));
  h.$('preview-date').value = '2026-03-07'; await h.$('preview-date').emit('change');
  assert.equal(h.$('history-summary').hidden, false); assert.match(overlay(h)[0], /1 session.*Indoor.*3\/3 reps recorded/);
  assert.match(h.$('history-summary').textContent, /1 actual session.*1 full/);
  assert.deepEqual(await h.output(), before);
  assert.ok(!h.$('output-json').value.includes('PRIVATE_HISTORY_NOTE'));
  const text = h.$('calendar').querySelectorAll('*').map(el => el.textContent).join(' ');
  assert.ok(!text.includes('PRIVATE_HISTORY_NOTE')); assert.ok(!text.includes('47.123456')); assert.ok(!text.includes('231'));
  h.$('preview-date').value = '9999-12-31'; await h.$('preview-date').emit('change');
  assert.equal(h.$('history-summary').hidden, true); assert.match(h.$('history-status').textContent, /1 session loaded/);
  await h.click('clear-history'); assert.equal(h.$('history-json').value, ''); assert.equal(h.$('history-status').textContent, '');
  assert.equal(h.$('history-summary').hidden, true); assert.ok(overlay(h).every(value => !value));
  assert.deepEqual(await h.output(), before);
});

test('history weekly and per-day summaries use real trainingWeek for arbitrary weekday starts, partial reps and timed holds', async () => {
  const h = harness(); const p = program();
  const timed = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 5, reps: 2 }], rounds: 1 };
  p.weeks[0].days[1] = { name: 'Routes again', plan: plan() };
  p.weeks[0].days[2] = { name: 'Holds', plan: timed };
  p.weeks[0].days[4] = { name: 'Unmatched workout', plan: plan() };
  const sessions = [recordedTraining(), recordedTraining(1, 1), recordedTraining(4, 1, '5.9')];
  const at = new Date(2026, 2, 9, 9).getTime();
  const hang = createSession('Hangboard', at, { discipline: 'hangboard' }); hang.plan = timed;
  pauseSession(hang, at + 10000); resumeSession(hang, at + 12000); finishSession(hang, at + 24000);
  sessions.push(hang);
  await h.open('program', p); h.$('preview-date').value = '2026-03-07'; await h.$('preview-date').emit('change');
  await showHistory(h, sessions);
  const expected = trainingWeek('2026-03-07', { program: validateProgram(p), start: '2026-03-07' }, {}, sessions.map(session => ({ session })));
  assert.equal(expected.start, '2026-03-07'); assert.equal(expected.completed, 1); assert.equal(expected.partial, 2);
  assert.match(h.$('history-summary').textContent, /4 actual sessions.*1 full.*2 partial of 4 planned workouts.*4\/9 reps.*1\/2 timed holds/);
  assert.match(overlay(h)[1], /2026-03-08.*1\/3 reps recorded/);
  assert.match(overlay(h)[2], /Hangboard.*1\/2 timed holds/);
  assert.match(overlay(h)[4], /No matching finished session/);
  assert.equal(hangIntervals(timed).length, 2);
});

test('history reacts to assignments, open days, preview changes and week navigation and malformed reload keeps the prior overlay', async () => {
  const h = harness(); await h.open('program', program());
  h.$('preview-date').value = '2026-03-07'; await h.$('preview-date').emit('change');
  await showHistory(h, [recordedTraining()]); const prior = overlay(h);
  await h.input('history-json', '{'); await h.click('show-history');
  assert.deepEqual(overlay(h), prior); assert.match(h.$('history-status').textContent, /Previously loaded history/);
  await h.click('next-week'); assert.match(h.$('history-summary').textContent, /0 actual sessions/);
  await h.click('previous-week'); assert.match(overlay(h)[0], /3\/3 reps recorded/);
  await h.open('library', [{ name: 'Different workout', plan: { ...plan(), grade: '5.9' } }]);
  await h.click('assign-workout'); assert.match(overlay(h)[0], /No matching finished session/);
  await h.click('open-day'); assert.match(overlay(h)[0], /No planned workout/);
  h.$('preview-date').value = '2026-03-08'; await h.$('preview-date').emit('change');
  assert.match(h.$('history-summary').textContent, /0 actual sessions/);
  await showHistory(h, [recordedTraining(1, 2)]); assert.match(overlay(h)[0], /2026-03-08.*1 session/);
});

test('planner history UI is local, collapsible, accessible and imports no FIT or ZIP dependency graph', () => {
  assert.ok(html.includes('<summary>Training history · optional</summary>'));
  for (const id of ['history-json', 'show-history', 'clear-history', 'history-status', 'history-summary']) assert.ok(html.includes(`id="${id}"`));
  assert.ok(html.includes('private health and location')); assert.ok(html.includes('Phone one-offs and events are excluded'));
  assert.ok(html.includes('aria-live="polite"')); assert.ok(html.includes('overflow-wrap: anywhere'));
  const seen = new Set();
  const inspect = url => {
    if (seen.has(url.href)) return; seen.add(url.href);
    assert.ok(!/fitsdk|jszip|\/fit\.js|\/bulk\.js/i.test(url.href), url.href);
    const source = readFileSync(url, 'utf8');
    for (const match of source.matchAll(/(?:import|export).*?from ['"]([^'"]+)['"]/g)) {
      assert.ok(match[1].startsWith('.'), match[1]); inspect(new URL(match[1], url));
    }
  };
  inspect(new URL('../.tools/planner-calendar.js', import.meta.url));
});

test('history validates pause-adjusted real climb durations before they can match timed targets', () => {
  const at = new Date(2026, 2, 7, 9).getTime();
  const s = createSession('Indoor', at, { discipline: 'lead', system: 'YDS', grade: '5.10a' });
  s.plan = plan(); s.planStartedAt = at;
  startAttempt(s, at + 1000, { grade: '5.10a' });
  pauseSession(s, at + 3000); resumeSession(s, at + 5000);
  finishAttempt(s, at + 8000); finishSession(s, at + 10000);
  assert.equal(readTrainingHistory(JSON.stringify({ sessions: [s] }))[0].attempts[0].duration, 5000);
  s.attempts[0].duration = 6000;
  assert.throws(() => readTrainingHistory(JSON.stringify({ sessions: [s] })), /does not match recorded pauses/);
});

test('real unplanned watch and imported unknown-grade sessions count without fabricating plan matches', async () => {
  const at = new Date(2026, 2, 7, 9).getTime();
  const watch = createSession('Indoor', at);
  watch.plan = null; watch.planStartedAt = at;
  startAttempt(watch, at + 1000); finishAttempt(watch, at + 5000); finishSession(watch, at + 10000);
  assert.equal(watch.attempts[0].grade, null); assert.equal(watch.attempts[0].system, null);
  const [imported] = readImports({ activities: [{ format: 'FIT', mode: 'Outdoor', startedAt: at + 60000, finishedAt: at + 120000,
    pausedMs: 0, pauses: [], trace: [], traceInterval: 5, sourceSamples: 0, attempts: [
      { startedAt: at + 60000, finishedAt: at + 120000, discipline: 'rock', system: 'YDS', grade: null, style: 'Attempt' }
    ] }] });
  const safe = readTrainingHistory(JSON.stringify({ sessions: [watch, imported] }));
  assert.equal(safe.length, 2); assert.equal(safe[0].plan, undefined); assert.equal(safe[0].planStartedAt, undefined);
  assert.equal(safe[1].attempts[0].grade, null); assert.equal(safe[1].imported, undefined);
  const h = harness(); h.win.localStorage = new Proxy({}, { get() { throw Error('No storage'); } });
  h.$('preview-date').value = '2026-03-07'; await h.$('preview-date').emit('change');
  await showHistory(h, [watch, imported]);
  assert.match(overlay(h)[0], /2 sessions.*Indoor, Outdoor.*No planned workout/);
  assert.match(h.$('history-summary').textContent, /2 actual sessions/);
  assert.ok(!h.$('history-summary').textContent.includes('0/0'));
  assert.ok(!h.$('history-summary').textContent.includes(' reps'));
  assert.ok(!h.$('history-summary').textContent.includes('timed holds'));
  await h.open('program', program()); assert.match(overlay(h)[0], /No matching finished session/);
  assert.match(h.$('history-summary').textContent, /0\/3 reps/);
  assert.ok(!h.$('history-summary').textContent.includes('0/0'));
  const unknown = JSON.parse(JSON.stringify(watch)); unknown.attempts[0].system = 'Unknown'; unknown.attempts[0].grade = 'Unknown';
  assert.equal(readTrainingHistory(JSON.stringify({ sessions: [unknown] }))[0].attempts[0].grade, 'Unknown');
});

test('Boulder UIAA IV/V plans and real attempts match by their recorded values without rope-grade gating', async () => {
  const at = new Date(2026, 2, 7, 9).getTime();
  const boulderPlan = { discipline: 'boulder', system: 'UIAA', grade: 'IV/V', reps: 1, restSeconds: 0 };
  const s = createSession('Boulder', at, boulderPlan); s.plan = boulderPlan; s.planStartedAt = at;
  startAttempt(s, at + 1000, boulderPlan); finishAttempt(s, at + 4000); finishSession(s, at + 5000);
  const p = program(); p.weeks[0].days[0] = { name: 'UIAA boulder', plan: boulderPlan };
  const h = harness(); await h.open('program', p);
  h.$('preview-date').value = '2026-03-07'; await h.$('preview-date').emit('change');
  await showHistory(h, [s]);
  assert.match(overlay(h)[0], /Boulder.*1\/1 reps recorded/);
  assert.match(h.$('history-summary').textContent, /1 actual session.*1 full.*1\/1 reps/);
  assert.ok(!h.$('history-summary').textContent.includes('timed holds'));
  const unlocated = { ...s, pausedMs: 1000, attempts: [{ ...s.attempts[0], duration: 2000 }] };
  delete unlocated.pauses;
  assert.equal(readTrainingHistory(JSON.stringify({ sessions: [unlocated] }))[0].pausedMs, 1000);
  unlocated.pauses = [];
  assert.equal(readTrainingHistory(JSON.stringify({ sessions: [unlocated] }))[0].pausedMs, 1000);
});

test('Hangboard-only overlay omits rep goals, handles clear and malformed status, and never serializes history into downloads', async t => {
  const at = new Date(2026, 2, 7, 9).getTime();
  const timed = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 5, reps: 2 }], rounds: 1 };
  const s = createSession('Hangboard', at, { discipline: 'hangboard' }); s.plan = timed;
  finishSession(s, at + 30000); s.notes = 'NEVER_EXPORT_HISTORY';
  const p = program(); p.weeks[0].days[0] = { name: 'Holds', plan: timed };
  const h = harness(); await h.open('program', p);
  h.$('preview-date').value = '2026-03-07'; await h.$('preview-date').emit('change');
  await showHistory(h, [s]);
  assert.match(h.$('history-summary').textContent, /1 actual session.*1 full.*2\/2 timed holds/);
  assert.ok(!h.$('history-summary').textContent.includes(' reps'));
  let blob;
  t.mock.method(URL, 'createObjectURL', value => { blob = value; return 'blob:private-history-test'; });
  t.mock.method(URL, 'revokeObjectURL', () => {});
  await h.click('download-program');
  assert.deepEqual(JSON.parse(await blob.text()), validateProgram(p));
  assert.ok(!h.$('output-json').value.includes('NEVER_EXPORT_HISTORY'));
  await h.click('copy-library'); assert.deepEqual(JSON.parse(h.$('output-json').value), []);
  await h.input('history-json', '{'); await h.click('show-history');
  assert.equal(h.$('history-status').dataset.error, 'true'); assert.match(h.$('history-status').textContent, /Previously loaded history/);
  assert.match(overlay(h)[0], /2\/2 timed holds/);
  await h.click('clear-history');
  assert.equal(h.$('history-status').textContent, ''); assert.equal(h.$('history-status').dataset.error, 'false');
  assert.equal(h.$('history-json').value, ''); assert.equal(h.$('history-summary').hidden, true);
  assert.ok(overlay(h).every(value => !value));
});

test('history paste clears only on success and private malformed JSON never echoes while comparison stays active', async () => {
  const h = harness(); await h.open('program', program());
  h.$('preview-date').value = '2026-03-07'; await h.$('preview-date').emit('change');
  await showHistory(h, [recordedTraining()]);
  assert.equal(h.$('history-json').value, '');
  const before = overlay(h), summary = h.$('history-summary').textContent;
  const invalid = '{"PRIVATE_INVALID_HEALTH_LOCATION"';
  await h.input('history-json', invalid); await h.click('show-history');
  assert.equal(h.$('history-json').value, invalid);
  assert.match(h.$('history-status').textContent, /History JSON could not be parsed/);
  assert.ok(!h.$('history-status').textContent.includes('PRIVATE_INVALID_HEALTH_LOCATION'));
  assert.equal(h.$('history-status').dataset.error, 'true');
  assert.deepEqual(overlay(h), before);
  assert.equal(h.$('history-summary').textContent, summary); assert.equal(h.$('history-summary').hidden, false);
  await h.click('clear-history');
  assert.equal(h.$('history-json').value, ''); assert.equal(h.$('history-status').textContent, '');
  assert.equal(h.$('history-summary').textContent, ''); assert.equal(h.$('history-summary').hidden, true);
  assert.ok(html.includes('id="history-json" rows="3" spellcheck="false" autocomplete="off"'));
  const empty = harness(); empty.$('preview-date').value = '2026-03-07'; await empty.$('preview-date').emit('change');
  await showHistory(empty, [recordedTraining()]);
  assert.match(empty.$('history-summary').textContent, /No workouts planned/);
  assert.ok(!empty.$('history-summary').textContent.includes('0/0'));
});
