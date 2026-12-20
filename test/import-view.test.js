import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountImport } from '../.tools/import-view.js';
import { readImports } from '../common/import.js';
import { modes, styles } from '../common/session.js';
import { grades, boulderGrades, outdoorGrades, systemsByDiscipline } from '../common/grades.js';
import { encodeSession } from '../common/fit.js';

const start = Date.UTC(2026, 11, 18);
function recording(changes = {}) {
  return {
    format: 'FIT', sport: 'rockClimbing', startedAt: start, finishedAt: start + 60000,
    pausedMs: 0, pauses: [], distanceM: 12, gainM: 4, avgHeartRate: 125, maxHeartRate: 140,
    trace: [[0, 120, 100, 37, -122], [30, 130, 104, 37.00001, -122]], traceInterval: 30, sourceSamples: 2,
    laps: [
      { startedAt: start, finishedAt: start + 10000, category: 'active', ascentM: 2 },
      { startedAt: start + 10000, finishedAt: start + 20000, category: 'recovery' },
    ], warnings: [], ...changes,
  };
}
const result = (count = 1, record = recording()) => ({
  records: Array.from({ length: count }, (_, i) => ({ name: `Activity ${i + 1}.fit`, record: { ...record, startedAt: record.startedAt, finishedAt: record.finishedAt } })),
  errors: [],
});
function injected(readFiles) {
  const source = readFileSync(new URL('../.tools/import-view.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  const dependencies = { readFiles, readImports, modes, styles, grades, boulderGrades, outdoorGrades, systemsByDiscipline };
  return new Function(...Object.keys(dependencies), source + '\nreturn mountImport;')(...Object.values(dependencies));
}
function dom() {
  const elements = new Map();
  const document = { activeElement: null };
  function node(tag) {
    const events = new Map();
    let value = '';
    const element = {
      tag, children: [], text: '', dataset: {}, hidden: false, disabled: false, checked: false,
      selections: 0, scrolls: 0,
      set textContent(text) { this.text = String(text); this.children = []; },
      get textContent() { return this.text + this.children.map(child => child.textContent).join(''); },
      set value(next) { value = next; if (this.type === 'file' && next === '') this.files = []; },
      get value() { return value; },
      set innerHTML(_) { assert.fail('Unsafe HTML interpolation'); },
      appendChild(child) { this.children.push(child); child.parent = this; return child; },
      replaceChildren(...children) { this.children = children; },
      addEventListener(type, fn) { if (!events.has(type)) events.set(type, new Set()); events.get(type).add(fn); },
      removeEventListener(type, fn) { events.get(type)?.delete(fn); },
      async emit(type) { for (const fn of Array.from(events.get(type) || [])) await fn({ target: this }); },
      focus() { document.activeElement = this; },
      select() { this.selections++; },
      scrollIntoView() { this.scrolls++; },
      querySelectorAll(selector) {
        return walk(this).slice(1).filter(child => selector === '[data-import-focus]' ? child.dataset.importFocus : child.tag === selector);
      },
    };
    return element;
  }
  const walk = value => [value, ...value.children.flatMap(walk)];
  const ids = ['files', 'body', 'status', 'feedback', 'errors', 'output', 'output-label', 'copy', 'select', 'read', 'prepare', 'clear'];
  ids.forEach(id => elements.set('#import-' + id, node(id === 'output' ? 'textarea' : id === 'files' ? 'input' : 'div')));
  const original = node('textarea');
  elements.set('textarea', original);
  document.querySelector = selector => elements.get(selector) || null;
  document.createElement = node;
  document.defaultView = node('window');
  document.defaultView.navigator = {};
  const get = id => elements.get('#import-' + id);
  get('files').type = 'file';
  get('files').files = [];
  const nodes = () => walk(get('body'));
  const button = label => {
    const found = nodes().find(value => value.tag === 'button' && value.textContent === label);
    assert.ok(found, 'Missing button ' + label);
    return found;
  };
  const field = (label, slot = 0) => {
    const wrappers = nodes().filter(value => value.tag === 'label' && (value.text === label || value.textContent === label));
    assert.ok(wrappers[slot], 'Missing field ' + label);
    return wrappers[slot].children.find(value => ['input', 'select'].includes(value.tag));
  };
  return { document, original, get, nodes, button, field,
    async click(label) { const target = button(label); target.focus(); await target.emit('click'); },
    async choose(label, value, slot = 0) { const target = field(label, slot); target.value = value; target.focus(); await target.emit('change'); },
    async check(label, checked) { const target = field(label); target.checked = checked; target.focus(); await target.emit('change'); },
    async type(label, value) { const target = field(label); target.value = value; target.focus(); await target.emit('input'); },
    async load(files = [{ name: 'record.fit' }]) { get('files').files = files; await get('files').emit('change'); await get('read').emit('click'); },
    text: () => get('body').textContent,
  };
}
function page(decoded = result(), readFiles = async () => decoded) {
  const ui = dom();
  ui.close = injected(readFiles)(ui.document);
  return ui;
}
async function prepare(ui) {
  await ui.get('prepare').emit('click');
  assert.equal(ui.get('output').hidden, false, ui.get('status').textContent);
  return JSON.parse(ui.get('output').value);
}

test('old packaged documents without import controls remain supported', () => {
  const close = mountImport({ querySelector: () => null });
  assert.equal(typeof close, 'function');
  close();
});

test('single activity needs an explicit mode and includes no GPS or climbs by default while export textarea remains first', async () => {
  const ui = page();
  await ui.load();
  assert.equal(ui.document.querySelector('textarea'), ui.original);
  assert.equal(ui.nodes().some(node => node.tag === 'button' && /activity|Select all|Select none|Apply mode/.test(node.text)), false);
  await ui.get('prepare').emit('click');
  assert.match(ui.get('feedback').textContent, /Choose a mode/);
  assert.equal(ui.document.activeElement, ui.get('feedback'));
  assert.ok(ui.get('feedback').scrolls > 0);
  assert.equal(ui.get('output').hidden, true);
  await ui.choose('Activity mode required', 'Outdoor');
  assert.equal(ui.document.activeElement, ui.field('Activity mode required'));
  const payload = await prepare(ui);
  const activity = payload.activities[0];
  assert.equal(activity.mode, 'Outdoor');
  assert.deepEqual(activity.attempts, []);
  assert.ok(activity.trace.every(row => row[3] === null && row[4] === null));
  for (const key of ['sport', 'laps', 'warnings']) assert.equal(Object.hasOwn(activity, key), false);
  assert.equal(readImports(payload)[0].attempts.length, 0);
  assert.match(ui.get('feedback').textContent, /Logbook → Import activities/);
});

test('GPS requires explicit opt-in, focus follows redraw and Indoor always removes positions', async () => {
  const ui = page();
  await ui.load();
  await ui.choose('Activity mode required', 'Outdoor');
  await ui.check('Include recorded GPS in the phone import', true);
  assert.equal(ui.document.activeElement, ui.field('Include recorded GPS in the phone import'));
  const payload = await prepare(ui);
  assert.equal(payload.activities[0].trace[0][3], 37);
  await ui.choose('Activity mode required', 'Indoor');
  assert.equal(ui.get('prepare').disabled, true);
  assert.equal(ui.document.activeElement.textContent, 'Keep current modes');
  await ui.click('Confirm mode change');
  assert.equal(ui.document.activeElement, ui.field('Activity mode required'));
  assert.equal(ui.nodes().some(node => node.text === 'Include recorded GPS in the phone import'), false);
  assert.ok((await prepare(ui)).activities[0].trace.every(row => row[3] === null && row[4] === null));
});

test('Outdoor lap mapping is rock only, ungraded by default, and preserves source ascent separately', async () => {
  const ui = page();
  await ui.load();
  await ui.choose('Activity mode required', 'Outdoor');
  assert.equal(ui.nodes().some(node => node.tag === 'button' && /laps/.test(node.text)), false);
  await ui.check('Log lap 1 as an attempt', true);
  assert.equal(ui.document.activeElement, ui.field('Log lap 1 as an attempt'));
  let payload = await prepare(ui);
  assert.equal(payload.activities[0].gainM, 4);
  assert.deepEqual(payload.activities[0].attempts, [{ startedAt: start, finishedAt: start + 10000,
    discipline: 'rock', system: 'YDS', grade: null, style: 'Attempt', ascentM: 2 }]);
  assert.equal(ui.nodes().some(node => node.text === 'Discipline'), false);
  assert.equal(ui.field('Grade system').value, 'YDS');
  await ui.choose('Grade', '5.9');
  await ui.choose('Style', 'Redpoint');
  await ui.type('Route name optional', 'Personal reference');
  payload = await prepare(ui);
  assert.equal(payload.activities[0].attempts[0].grade, '5.9');
  assert.equal(payload.activities[0].attempts[0].routeName, 'Personal reference');
  assert.equal(readImports(payload)[0].attempts[0].style, 'Redpoint');
  await ui.choose('Activity mode required', 'Boulder');
  await ui.click('Confirm mode change');
  assert.equal(ui.field('Log lap 1 as an attempt').checked, false);
  await ui.check('Log lap 1 as an attempt', true);
  await ui.choose('Grade system', 'Australian');
  assert.ok(ui.field('Grade').children.some(option => option.value === '16'));
  await ui.choose('Grade', '16');
  assert.equal(readImports(await prepare(ui))[0].attempts[0].grade, '16');
});

test('destructive mode confirmation stands alone, blocks Prepare and rejects old editor and Confirm callbacks', async () => {
  const ui = page();
  await ui.load();
  await ui.choose('Activity mode required', 'Outdoor');
  await ui.check('Log lap 1 as an attempt', true);
  await ui.type('Route name optional', 'Keep this');
  const oldName = ui.field('Route name optional');
  await ui.choose('Activity mode required', 'Indoor');
  const oldConfirm = ui.button('Confirm mode change');
  assert.equal(ui.get('prepare').disabled, true);
  assert.equal(ui.nodes().filter(node => node.tag === 'button').length, 2);
  assert.equal(ui.nodes().some(node => node.tag === 'input' || node.tag === 'select'), false);
  assert.equal(ui.document.activeElement, ui.button('Keep current modes'));
  assert.ok(ui.button('Keep current modes').scrolls > 0);
  oldName.value = 'Stale route edit';
  await oldName.emit('input');
  await ui.get('prepare').emit('click');
  assert.equal(ui.get('output').hidden, true);
  await ui.click('Keep current modes');
  assert.equal(ui.field('Route name optional').value, 'Keep this');
  assert.equal(ui.document.activeElement, ui.field('Activity mode required'));
  await ui.type('Route name optional', 'Edited after review');
  await oldConfirm.emit('click');
  assert.equal(ui.field('Activity mode required').value, 'Outdoor');
  assert.equal(ui.field('Route name optional').value, 'Edited after review');
});

test('same bulk mode preserves mappings and GPS, a new mode confirms clearing only affected selected activities', async () => {
  const ui = page(result(2));
  await ui.load();
  await ui.choose('Mode for selected activities', 'Outdoor');
  await ui.click('Apply mode to selected');
  await ui.check('Include recorded GPS in the phone import', true);
  await ui.check('Log lap 1 as an attempt', true);
  await ui.type('Route name optional', 'Keep name');
  await ui.choose('Mode for selected activities', 'Outdoor');
  await ui.click('Apply mode to selected');
  assert.equal(ui.field('Route name optional').value, 'Keep name');
  assert.equal(ui.field('Include recorded GPS in the phone import').checked, true);
  await ui.check('Include this activity', false);
  await ui.choose('Mode for selected activities', 'Indoor');
  await ui.click('Apply mode to selected');
  assert.equal(ui.field('Activity mode required').value, 'Outdoor');
  const payload = await prepare(ui);
  assert.equal(payload.activities.length, 1);
  assert.equal(payload.activities[0].mode, 'Indoor');
  await ui.click('Select all activities');
  await ui.choose('Mode for selected activities', 'Boulder');
  await ui.click('Apply mode to selected');
  assert.ok(ui.text().includes('This clears lap mappings and included GPS'));
  await ui.click('Confirm mode change');
  assert.equal(ui.field('Activity mode required').value, 'Boulder');
  assert.equal(ui.field('Log lap 1 as an attempt').checked, false);
});

test('500 laps stay paged and fully paused laps cannot map, with elapsed and net active labels', async () => {
  const laps = Array.from({ length: 500 }, (_, i) => ({ startedAt: start + i * 1000, finishedAt: start + (i + 1) * 1000, category: 'unknown' }));
  const ui = page(result(1, recording({ finishedAt: start + 500000, pausedMs: 1000, pauses: [[start, start + 1000]], laps })));
  await ui.load();
  await ui.choose('Activity mode required', 'Outdoor');
  assert.equal(ui.nodes().filter(node => node.className === 'import-lap').length, 5);
  assert.match(ui.text(), /1s elapsed · 0h 0m 0s active/);
  assert.match(ui.text(), /Entire lap paused/);
  const first = ui.field('Log lap 1 as an attempt');
  assert.equal(first.disabled, true);
  first.checked = true;
  await first.emit('change');
  assert.equal((await prepare(ui)).activities[0].attempts.length, 0);
  await ui.click('Next laps');
  assert.equal(ui.field('Log lap 6 as an attempt').checked, false);
  assert.equal(ui.document.activeElement, ui.button('Next laps'));
  await ui.check('Log lap 6 as an attempt', true);
  assert.equal((await prepare(ui)).activities[0].attempts[0].startedAt, start + 5000);
});

test('warnings and skips use safe text, singular report, no inferred attempts and nonempty retained count', async () => {
  const decoded = result(1, recording({ trace: [[0, 100, 0, null, null], [1, null, null, null, null]],
    sourceSamples: 1, warnings: ['Aggressive thinning', '<img src=x onerror=alert(1)>'], laps: [] }));
  decoded.errors = ['Skipped unsupported file'];
  const ui = page(decoded);
  await ui.load();
  assert.match(ui.get('status').textContent, /1 report\./);
  assert.match(ui.text(), /1 source observations · 1 retained/);
  assert.ok(ui.text().includes('<img src=x onerror=alert(1)>'));
  assert.equal(ui.nodes().some(node => node.tag === 'img'), false);
  await ui.choose('Activity mode required', 'Indoor');
  assert.equal((await prepare(ui)).activities[0].attempts.length, 0);
  assert.match(ui.get('errors').textContent, /Skipped/);
});

test('cancelled reads and disposed views cannot populate records, and stale input handlers cannot edit new imports', async () => {
  let resolve, isCurrent;
  const ui = page(undefined, (_, guard) => { isCurrent = guard; return new Promise(done => { resolve = done; }); });
  ui.get('files').files = [{}];
  const pending = ui.get('read').emit('click');
  assert.equal(isCurrent(), true);
  await ui.get('clear').emit('click');
  assert.equal(isCurrent(), false);
  resolve(result());
  await pending;
  assert.equal(ui.text(), '');
  assert.match(ui.get('status').textContent, /cleared/);
  const view = page();
  await view.load();
  await view.choose('Activity mode required', 'Outdoor');
  const oldMode = view.field('Activity mode required');
  await view.load();
  oldMode.value = 'Indoor';
  await oldMode.emit('change');
  assert.equal(view.field('Activity mode required').value, '');
  view.close();
  assert.equal(view.text(), '');
});

test('every change invalidates JSON and delayed clipboard replies cannot select or announce a later output', async () => {
  const ui = page();
  await ui.load();
  await ui.choose('Activity mode required', 'Indoor');
  await prepare(ui);
  let reject;
  ui.document.defaultView.navigator.clipboard = { writeText: () => new Promise((_, fail) => { reject = fail; }) };
  const copying = ui.get('copy').emit('click');
  await ui.check('Log lap 1 as an attempt', true);
  assert.equal(ui.get('output').value, '');
  await prepare(ui);
  const status = ui.get('status').textContent;
  reject(Error('Denied'));
  await copying;
  assert.equal(ui.get('status').textContent, status);
  assert.equal(ui.get('output').selections, 0);
  delete ui.document.defaultView.navigator.clipboard;
  await ui.get('copy').emit('click');
  assert.equal(ui.get('output').selections, 1);
  assert.match(ui.get('feedback').textContent, /Select and copy/);
  assert.equal(ui.document.activeElement, ui.get('output'));
  await ui.type('Route name optional', 'bad\u0000name');
  await ui.get('prepare').emit('click');
  assert.equal(ui.get('output').hidden, true);
  assert.match(ui.get('feedback').textContent, /printable/);
  assert.equal(ui.document.activeElement, ui.get('feedback'));
});

test('real local FIT decoding reaches validated desktop import without network or initial climb mapping', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Network is forbidden'));
  const ui = dom();
  const close = mountImport(ui.document);
  const bytes = encodeSession({ mode: 'Outdoor', phase: 'finished', startedAt: start, finishedAt: start + 60000,
    pausedMs: 0, pauses: [], attempts: [], hrSum: 250, hrCount: 2, hrMax: 130,
    trace: [[0, 120, 100, 37, -122], [60, 130, 110, 37.00001, -122]], traceInterval: 60 });
  await ui.load([{ name: 'actual.fit', size: bytes.byteLength, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }]);
  assert.match(ui.get('status').textContent, /1 activity decoded/);
  await ui.choose('Activity mode required', 'Outdoor');
  const payload = await prepare(ui);
  assert.equal(readImports(payload)[0].trace[0][1], 120);
  assert.deepEqual(payload.activities[0].attempts, []);
  await ui.document.defaultView.emit('pagehide');
  assert.equal(ui.get('output').value, '');
  close();
});

test('HTML and entry preserve existing export selectors and offline policy with import mounting', () => {
  const html = readFileSync(new URL('../.tools/fit.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('id="session"') < html.indexOf('id="import-output"'));
  for (const id of ['create-fit', 'create-gpx', 'create-tcx', 'download', 'create-zip', 'memo-audio', 'import-files', 'import-feedback']) {
    assert.ok(html.includes(`id="${id}"`));
  }
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(html, /<script[^>]+src=/);
  assert.match(html, /accept=".fit,.tcx,.zip"/);
  const entry = readFileSync(new URL('../.tools/build-fit.js', import.meta.url), 'utf8');
  assert.match(entry, /mountImport\(document\)/);
  assert.match(entry, /document.querySelector\("textarea"\)/);
});
