import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validatePlan } from '../common/workouts.js';
import { validPlan } from '../common/watch.js';
import { systemsByDiscipline, gradeIndex } from '../common/grades.js';

const source = readFileSync(new URL('../common/library-view.js', import.meta.url), 'utf8');
const plan = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 3, restSeconds: 60 };
function harness(records = new Map()) {
  const storage = { getItem: key => records.get(key), setItem: (key, value) => records.set(key, value) };
  const views = new Function('storage', 'validatePlan', 'validPlan', 'systemsByDiscipline', 'gradeIndex',
    source.replace(/^import .*;\n/gm, '').replace('export const libraryViews', 'const libraryViews') + '\nreturn libraryViews;')(
      storage, validatePlan, validPlan, systemsByDiscipline, gradeIndex);
  const calls = [];
  const p = Object.assign({}, views, {
    alive: true, view: 'workout', setup: { mode: 'Indoor', discipline: 'lead', system: 'YDS', grade: '5.0' },
    session: { phase: 'climb', hrCount: 5 }, buttons: [], texts: [], accepted: [],
    show(view) { this.view = view; this.render(); },
    render() { this.buttons = []; this.texts = []; if (this.view === 'library') this.libraryView(); },
    text(value) { this.texts.push(value); }, button(label, y, action) { this.buttons.push({ label, y, action }); },
    acceptPlan(value) { this.accepted.push(value); this.setup.plan = value; },
    request: async request => { calls.push(request); return request.method === 'climbLibrary' ? { names: ['Warmup'] } : { plan }; }
  });
  return { p, storage, records, calls, click(label) {
    const button = p.buttons.find(value => value.label === label); assert.ok(button, label); return button.action();
  } };
}
async function download(h, name = 'Warmup') {
  h.p.openLibrary(); await h.click('Phone list'); h.click(name); await h.click('Download');
}

test('remote names download only the chosen plan, cache offline and require explicit use', async () => {
  const h = harness(); const before = JSON.stringify(h.p.session);
  await download(h);
  assert.deepEqual(h.calls, [{ method: 'climbLibrary' }, { method: 'climbWorkout', name: 'Warmup' }]);
  assert.equal(h.p.accepted.length, 0);
  assert.equal(h.p.setup.plan, undefined);
  h.click('Use workout'); assert.deepEqual(h.p.accepted, [plan]); assert.equal(h.p.view, 'workout');
  assert.equal(JSON.stringify(h.p.session), before);
  const reopened = harness(h.records); reopened.p.request = () => { throw Error('offline'); };
  reopened.p.openLibrary(); reopened.click('Warmup'); reopened.click('Use workout');
  assert.deepEqual(reopened.p.accepted, [plan]);
  assert.equal(h.records.size, 1);
});

test('offline paging reaches 100 plans and deleting last page clamps it', () => {
  const h = harness(new Map([['climb-workouts', JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ name: 'Plan ' + i, plan })))]]));
  h.p.openLibrary();
  for (let i = 0; i < 33; i++) { assert.ok(h.p.buttons.some(b => b.label === 'Plan ' + i * 3)); h.click('More'); }
  h.click('Plan 99'); h.click('Remove download');
  assert.equal(h.p.libraryPage, 32);
  assert.equal(JSON.parse(h.records.get('climb-workouts')).length, 99);
  h.click('Back'); assert.equal(h.p.view, 'workout');
});

test('downloads replace by name, never duplicate or evict a full library', async () => {
  const records = new Map([['climb-workouts', JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ name: 'P' + i, plan })))]]);
  const h = harness(records); h.p.openLibrary();
  await h.p.downloadWorkout('Extra'); assert.match(h.p.libraryNotice, /100 saved/);
  assert.equal(JSON.parse(records.get('climb-workouts')).length, 100);
  await h.p.downloadWorkout('P0'); assert.equal(JSON.parse(records.get('climb-workouts')).length, 100);
});

test('invalid or mismatched plans never enter setup and corrupt cache recovers', async () => {
  const h = harness(); h.p.openLibrary();
  h.p.request = async () => ({ plan: { ...plan, grade: 'bogus' } });
  await h.p.downloadWorkout('Bad'); assert.equal(h.records.size, 0); assert.equal(h.p.accepted.length, 0);
  h.records.set('climb-workouts', JSON.stringify([{ name: 'Lead', plan }]));
  h.p.refreshDownloads(); h.p.setup.mode = 'Boulder'; h.click('Lead'); h.click('Use workout');
  assert.equal(h.p.accepted.length, 0); assert.match(h.p.libraryNotice, /match mode/);
  h.p.setup.mode = 'Outdoor'; h.click('Use workout'); assert.equal(h.p.accepted.length, 0);
  h.records.set('climb-workouts', 'broken'); h.p.openLibrary(); assert.deepEqual(h.p.libraryOffline, []);
});

test('phone list validates names, bounds and unique entries and survives disconnection', async () => {
  const h = harness(); h.p.openLibrary(); h.p.librarySource = 'remote';
  h.p.request = async () => ({ names: ['One', 'One', 'Two'] }); await h.p.loadLibrary();
  assert.deepEqual(h.p.libraryNames, ['One', 'Two']);
  for (const response of [{}, { names: [''] }, { names: ['x'.repeat(41)] }, { names: Array(101).fill('X') }]) {
    h.p.request = async () => response; await h.p.loadLibrary();
    assert.deepEqual(h.p.libraryNames, ['One', 'Two']); assert.match(h.p.libraryNotice, /unavailable/);
  }
  h.p.request = () => { throw Error('disconnected'); }; await h.p.loadLibrary();
  assert.equal(h.p.libraryRequest, null);
});

test('late library replies cannot modify replaced setup, closed view, destroyed page or newer request', async () => {
  for (const action of ['setup', 'close', 'destroy', 'newer', 'list']) {
    const h = harness(); h.p.openLibrary(); let resolve;
    h.p.request = () => new Promise(r => { resolve = r; });
    const pending = h.p.downloadWorkout('Late');
    if (action === 'setup') h.p.setup = { ...h.p.setup };
    if (action === 'close') h.p.closeLibrary();
    if (action === 'destroy') h.p.alive = false;
    if (action === 'newer') h.p.openLibrary();
    if (action === 'list') { h.p.libraryRequest = null; h.p.librarySelected = null; }
    resolve({ plan }); await pending;
    assert.equal(h.records.size, 0); assert.equal(h.p.accepted.length, 0);
  }
});

test('storage failures retain downloads and report failure without setup mutation', async () => {
  const h = harness(new Map([['climb-workouts', JSON.stringify([{ name: 'Keep', plan }])]]));
  h.p.openLibrary(); h.storage.setItem = () => { throw Error('full'); };
  await h.p.downloadWorkout('New'); assert.match(h.p.libraryNotice, /failed/);
  h.p.removeLibraryWorkout('Keep'); assert.match(h.p.libraryNotice, /Could not remove/);
  assert.equal(h.p.libraryOffline[0].name, 'Keep'); assert.equal(h.p.accepted.length, 0);
});

test('grade sync validates disciplines, survives reopen, prefills all modes and can clear', async () => {
  for (const [mode, discipline, system, grade] of [['Indoor', 'lead', 'YDS', '5.9'], ['Boulder', 'boulder', 'V', 'V3'], ['Outdoor', 'rock', 'French', '6a']]) {
    const h = harness(); Object.assign(h.p.setup, { mode, discipline });
    h.p.request = async () => ({ preferences: { [discipline]: { system, grade }, ice: { system: 'YDS', grade: '5.9' }, unknown: { system, grade } } });
    await h.p.loadGrades(); assert.equal(h.p.setup.grade, grade); assert.equal(h.p.setup.system, system);
    const reopened = harness(h.records); assert.deepEqual(reopened.p.preferredGrade(discipline), { system, grade });
    assert.equal(reopened.p.preferredGrade('ice'), null); assert.equal(reopened.p.preferredGrade('__proto__'), null);
    h.p.request = async () => ({ preferences: {} }); await h.p.loadGrades();
    assert.equal(h.p.preferredGrade(discipline), null); assert.match(h.p.gradeNotice, /cleared/);
  }
});

test('workout takes precedence over preferences and syncing never touches active session', async () => {
  const h = harness(); h.p.setup.plan = plan;
  const before = JSON.stringify(h.p.session); const grade = h.p.setup.grade;
  h.p.request = async () => ({ preferences: { lead: { system: 'YDS', grade: '5.9' } } });
  await h.p.loadGrades(); assert.equal(h.p.setup.grade, grade); assert.equal(JSON.stringify(h.p.session), before);
  assert.deepEqual(h.p.preferredGrade('lead'), { system: 'YDS', grade: '5.9' });
});

test('grade failures preserve good cache, corrupt cache is ignored, stale replies cannot prefill', async () => {
  const h = harness(); h.p.request = async () => ({ preferences: { lead: { system: 'YDS', grade: '5.9' } } }); await h.p.loadGrades();
  const saved = h.records.get('climb-grade-preferences');
  for (const response of [{}, { preferences: null }, { preferences: [] }]) {
    h.p.request = async () => response; await h.p.loadGrades();
    assert.equal(h.records.get('climb-grade-preferences'), saved); assert.match(h.p.gradeNotice, /failed/);
  }
  h.p.request = () => { throw Error('offline'); }; await h.p.loadGrades(); assert.equal(h.p.gradeRequest, null);
  let resolve; h.p.request = () => new Promise(r => { resolve = r; }); const pending = h.p.loadGrades();
  h.p.setup = { mode: 'Boulder', discipline: 'boulder' }; resolve({ preferences: {} }); await pending;
  assert.equal(h.records.get('climb-grade-preferences'), saved); assert.equal(h.p.setup.grade, undefined);
  h.records.set('climb-grade-preferences', 'invalid'); assert.equal(h.p.preferredGrade('lead'), null);
});


test('late grade callbacks after destruction or a newer setup request are ignored', async () => {
  const h = harness(); const replies = [];
  h.p.request = () => new Promise(resolve => replies.push(resolve));
  const first = h.p.loadGrades();
  h.p.setup = { mode: 'Boulder', discipline: 'boulder' };
  const second = h.p.loadGrades();
  replies[0]({ preferences: { lead: { system: 'YDS', grade: '5.9' } } }); await first;
  assert.equal(h.records.size, 0); assert.ok(h.p.gradeRequest);
  replies[1]({ preferences: { boulder: { system: 'V', grade: 'V4' } } }); await second;
  assert.equal(h.p.setup.grade, 'V4');
  const before = h.records.get('climb-grade-preferences');
  const third = h.p.loadGrades(); h.p.alive = false;
  replies[2]({ preferences: {} }); await third;
  assert.equal(h.records.get('climb-grade-preferences'), before);
});

test('library buttons fit the watch and grade cache read/write failures remain recoverable', async () => {
  const h = harness(); h.p.openLibrary();
  h.p.libraryOffline = Array.from({ length: 4 }, (_, i) => ({ name: 'P' + i, plan }));
  h.p.render();
  assert.ok(h.p.buttons.every(b => b.y >= 0 && b.y + 52 <= 480));
  const saved = JSON.stringify({ lead: { system: 'YDS', grade: '5.9' } });
  h.records.set('climb-grade-preferences', saved);
  h.storage.setItem = () => { throw Error('full'); };
  h.p.request = async () => ({ preferences: {} }); await h.p.loadGrades();
  assert.equal(h.records.get('climb-grade-preferences'), saved);
  assert.match(h.p.gradeNotice, /failed/);
  h.storage.getItem = () => { throw Error('unavailable'); };
  assert.equal(h.p.preferredGrade('lead'), null);
  h.p.openLibrary(); assert.deepEqual(h.p.libraryOffline, []);
});
