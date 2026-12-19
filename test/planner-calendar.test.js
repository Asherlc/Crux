import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mount, readLibrary, transferDay, workoutSummary } from '../.tools/planner-calendar.js';
import { validateProgram, shiftDay } from '../common/program.js';
import { readLibrary as phoneLibrary } from '../common/training.js';
import { bytes } from '../common/areas.js';

const plan = () => ({ discipline: 'lead', system: 'YDS', grade: '5.10a', reps: 3, restSeconds: 60 });
const program = () => ({ name: 'Build strength', description: 'My own training', weeks: [
  { goal: 'Movement', days: [{ name: 'Routes', plan: plan() }, { name: 'Easy walk' }, null, null, null, null, null] },
  { goal: 'Recover', days: [null, null, null, null, null, null, null] },
] });
const html = readFileSync(new URL('../.tools/planner-calendar.html', import.meta.url), 'utf8');
class Element {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.handlers = {}; this.attributes = {}; this.value = ''; this.hidden = false; this.dataset = {}; this.files = []; }
  append(...items) { this.children.push(...items); }
  appendChild(item) { this.children.push(item); return item; }
  replaceChildren(...items) { this.children = items; }
  addEventListener(type, callback) { (this.handlers[type] ||= []).push(callback); }
  async emit(type, props = {}) { if (type === 'click' && this.disabled) return; for (const callback of this.handlers[type] || []) await callback({ target: this, preventDefault() {}, ...props }); }
  setAttribute(key, value) { this.attributes[key] = value; }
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
  const root = { defaultView: win, body: new Element('body'), getElementById(id) { assert.ok(elements.has(id), id); return elements.get(id); }, createElement: tag => new Element(tag) };
  const api = mount(root), $ = id => elements.get(id);
  return { $, win, root, calls, api, async open(type, value) { await api.importText(type, () => typeof value === 'string' ? value : JSON.stringify(value)); },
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
