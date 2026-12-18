import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../common/saved-courses.js', import.meta.url), 'utf8');
const area = (name, count = 2) => ({ name, approach: Array.from({ length: count }, (_, i) => ({ lat: 40 + i / 1000, lon: 10 })), routes: [] });
function harness(items = []) {
  const courses = new Map(items.map(value => [value.name, value]));
  const calls = [];
  let failure = null;
  const run = (name, fn) => (...args) => { calls.push([name, ...args]); if (failure === name) throw Error('Storage unavailable'); return fn(...args); };
  const mixin = new Function('listCourses', 'readCourse', 'saveCourse', 'deleteCourse', 'clearCourses',
    source.replace(/^import .*;\n/gm, '').replace('export const savedCourseViews', 'const savedCourseViews') + '\nreturn savedCourseViews;')(
      run('list', () => Array.from(courses.values()).map(value => ({ name: value.name, count: value.approach.length }))),
      run('read', name => courses.get(name) || null), run('save', value => courses.set(value.name, value)),
      run('delete', name => courses.delete(name)), run('clear', () => courses.clear()));
  const p = Object.assign({ alive: true, view: 'maps', setup: { mode: 'Outdoor' }, mapArea: area('Current'), fields: [], buttons: [],
    foreground() { return !this.focusLost; },
    text(text, y, size) { this.fields.push({ text, y, size }); },
    button(label, y, action, primary, x = 78, w = 324) { this.buttons.push({ label, y, action, x, w }); },
    show(view) { if (this.view === 'savedCourses' && view !== 'savedCourses') this.cancelSavedCourses(); this.view = view; if (view === 'savedCourses') this.render(); },
    render() { this.fields = []; this.buttons = []; this.savedCoursesView(); },
    useMapArea(value) { if (failure === 'use') throw Error('Map save failed'); this.mapArea = value; this.mapFollowing = null; }
  }, mixin);
  return { p, calls, courses, fail(value) { failure = value; }, click(label) {
    const button = p.buttons.find(value => value.label === label); assert.ok(button, label); button.action();
  } };
}

test('offline course selector pages all courses and shows full names and point count in details', () => {
  const long = 'W'.repeat(40);
  const h = harness([area(long, 5), area('Two'), area('Three'), area('Four'), area('Five')]);
  h.p.openSavedCourses(); assert.equal(h.p.view, 'savedCourses');
  const label = h.p.buttons.find(b => b.label.endsWith(' · 5 pts')).label;
  assert.match(label, /^W+…W+ · 5 pts$/);
  h.click(label);
  assert.equal(h.p.fields.filter(f => /^W+$/.test(f.text)).map(f => f.text).join(''), long);
  assert.ok(h.p.fields.some(f => f.text === '5 points'));
  h.p.backSavedCourses(); h.click('1/2 Next');
  assert.ok(h.p.buttons.some(b => b.label === 'Four · 2 pts'));
  h.click('Previous'); assert.equal(h.p.savedCoursePage, 0);
  h.click('Back'); assert.equal(h.p.view, 'maps'); assert.equal(h.p.savedCourseContext, null);
});

test('using a course requires active-guidance replacement confirmation and re-reads before atomic commit', () => {
  const h = harness([area('Saved')]); const previous = h.p.mapArea;
  h.p.mapFollowing = 'return'; h.p.openSavedCourses(); h.click('Saved · 2 pts'); h.click('Use course');
  assert.equal(h.p.savedCourseConfirm, 'use'); assert.equal(h.p.mapArea, previous);
  h.click('Cancel'); assert.equal(h.p.mapFollowing, 'return');
  h.click('Use course'); h.click('Confirm');
  assert.equal(h.p.mapArea.name, 'Saved'); assert.equal(h.p.mapFollowing, null); assert.equal(h.p.view, 'maps');
  assert.equal(h.calls.filter(c => c[0] === 'read').length, 1);
  assert.equal(h.p.session, undefined);
});

test('save overwrite, delete and clear are explicit and cancel never writes', () => {
  const h = harness([area('Current'), area('Other')]);
  h.p.openSavedCourses(); h.click('Save map'); assert.equal(h.p.savedCourseConfirm, 'save');
  h.click('Cancel'); assert.equal(h.calls.some(c => c[0] === 'save'), false);
  h.click('Save map'); h.click('Confirm'); assert.equal(h.p.savedCourseNotice, 'Course saved');
  h.click('Other · 2 pts'); h.click('Delete'); h.click('Cancel'); assert.equal(h.courses.has('Other'), true);
  h.click('Delete'); h.click('Confirm'); assert.equal(h.courses.has('Other'), false);
  h.click('Clear all'); h.p.backSavedCourses(); assert.equal(h.courses.size, 1);
  h.click('Clear all'); h.click('Confirm'); assert.equal(h.courses.size, 0);
});

test('failed operations and missing or changed courses preserve the good active course with actionable errors', () => {
  for (const operation of ['use', 'read', 'save', 'delete', 'clear', 'list']) {
    const h = harness([area('Saved')]); const previous = h.p.mapArea;
    h.p.openSavedCourses();
    if (operation === 'use' || operation === 'read' || operation === 'delete') h.click('Saved · 2 pts');
    h.fail(operation);
    if (operation === 'use' || operation === 'read') h.click('Use course');
    else if (operation === 'save') h.click('Save map');
    else if (operation === 'delete') { h.click('Delete'); h.click('Confirm'); }
    else if (operation === 'clear') { h.click('Clear all'); h.click('Confirm'); }
    else { h.p.refreshSavedCourses(); h.p.render(); }
    assert.equal(h.p.mapArea, previous); assert.equal(h.p.view, 'savedCourses');
    assert.match(h.p.savedCourseNotice, /retry|reload/);
    assert.equal(h.courses.has('Saved'), true);
  }
  const h = harness([area('Saved')]); h.p.openSavedCourses(); h.click('Saved · 2 pts');
  h.courses.delete('Saved'); h.click('Use course'); assert.match(h.p.savedCourseNotice, /missing/);
});

test('only a usable approach can be saved, capacity is bounded and overwrite checks the current map again', () => {
  const h = harness(Array.from({ length: 12 }, (_, i) => area('C' + i)));
  h.p.openSavedCourses(); h.click('Save map'); assert.equal(h.p.savedCourseNotice, '12 saved · delete one first');
  assert.equal(h.calls.some(c => c[0] === 'save'), false);
  h.p.mapArea = area('C0'); h.p.render(); h.click('Save map');
  h.p.mapArea = area('Changed'); h.click('Confirm'); assert.match(h.p.savedCourseNotice, /Save failed/);
  h.p.mapArea = area('Too short', 1); h.p.render();
  assert.equal(h.p.buttons.some(b => b.label === 'Save map'), false);
  h.p.savedCourseAction('save'); assert.match(h.p.savedCourseNotice, /Save failed/);
});

test('selector guards setup/session changes, blur, cancellation and stale confirms without retaining a session', () => {
  for (const mode of ['Outdoor', 'Boulder', 'Indoor', 'Hangboard']) {
    const h = harness(); h.p.setup.mode = mode; h.p.openSavedCourses();
    assert.equal(h.p.view === 'savedCourses', ['Outdoor', 'Boulder'].includes(mode));
  }
  for (const invalidate of [p => p.show('maps'), p => p.cancelSavedCourses(), p => { p.focusLost = true; },
    p => { p.alive = false; }, p => { p.session = { startedAt: 99, mode: 'Outdoor' }; }, p => { p.setup.mode = 'Indoor'; }]) {
    const h = harness([area('Saved')]); h.p.openSavedCourses(); h.click('Saved · 2 pts');
    const use = h.p.buttons.find(b => b.label === 'Use course').action;
    invalidate(h.p); use(); assert.equal(h.p.mapArea.name, 'Current');
  }
  const h = harness([area('Current')]); h.p.openSavedCourses(); h.click('Save map');
  const confirm = h.p.buttons.find(b => b.label === 'Confirm').action;
  h.click('Cancel'); confirm(); assert.equal(h.calls.some(c => c[0] === 'save'), false);
});

test('normal course phrases wrap between words and use the available list width', () => {
  const h = harness([area('Switchback practice', 16)]);
  h.p.openSavedCourses();
  h.click('Switchback practice · 16 pts');
  const rows = h.p.fields.filter(f => f.y >= 106 && f.y < 212);
  assert.deepEqual(rows.map(f => f.text), ['Switchback', 'practice']);
  assert.ok(rows.every(f => f.size === 18 && f.y + f.size + 14 <= 212));
});

test('120-character course names stay within three title rows and preserve distinguishable suffixes', () => {
  const names = ['[1/3]', '[2/3]'].map(suffix => 'Switchback practice ' + 'x'.repeat(95) + suffix);
  assert.ok(names.every(name => name.length === 120));
  const h = harness(names.map(name => area(name, 16)));
  h.p.openSavedCourses();
  const labels = h.p.buttons.filter(b => b.label.endsWith(' · 16 pts')).map(b => b.label);
  assert.equal(labels.length, 2); assert.notEqual(labels[0], labels[1]);
  assert.ok(labels[0].includes('[1/3]') && labels[1].includes('[2/3]'));
  h.click(labels[0]);
  const check = () => {
    const rows = h.p.fields.filter(f => f.y >= 106 && f.y < 212);
    assert.ok(rows.length <= 3);
    assert.deepEqual(rows.map(f => f.y), [106, 139, 172]);
    assert.ok(rows.every(f => Array.from(f.text).length <= 16 && f.y + f.size + 14 <= 212));
    assert.ok(rows.at(-1).text.endsWith('[1/3]'));
    assert.ok(rows.map(f => f.text).join(' ').includes('…'));
  };
  check();
  h.click('Delete'); check(); h.click('Cancel');
  h.p.mapFollowing = 'approach'; h.click('Use course'); check();
  h.click('Confirm'); assert.equal(h.p.mapArea.name, names[0]);
});

test('course name compaction and wrapping never split surrogate pairs in list or title', () => {
  const name = '🧗'.repeat(58) + ' [7]';
  assert.equal(name.length, 120);
  const h = harness([area(name)]); h.p.openSavedCourses();
  const label = h.p.buttons.find(b => b.label.endsWith(' · 2 pts')).label;
  const intact = text => Array.from(text).every(char => char.length === 2 || char.charCodeAt(0) < 0xd800 || char.charCodeAt(0) > 0xdfff);
  assert.ok(intact(label)); assert.ok(label.includes('[7]'));
  h.click(label);
  const rows = h.p.fields.filter(f => f.y >= 106 && f.y < 212);
  assert.equal(rows.length, 3);
  assert.ok(rows.every(row => intact(row.text) && Array.from(row.text).length <= 16));
  assert.ok(rows.at(-1).text.endsWith('[7]'));
});
