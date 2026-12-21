import { matchesMode, historyMode } from '../common/load.js';
import { daylight } from '../common/daylight.js';
import { pitchLabels, pitchRanges, pitchResult } from '../common/pitch-grades.js';
import { readImports } from '../common/import.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as areaActions from '../setting/areas.js';
import * as areas from '../common/areas.js';
import * as companion from '../common/companion.js';
import * as workouts from '../common/workouts.js';
import * as analytics from '../common/analytics.js';
import { locatedPauses } from '../common/navigation.js';
import * as gradeData from '../common/grades.js';
import { routeCatalog, validFix, rangeTo, maxRoutePitches } from '../common/outdoor.js';
import { journalView, savedPinsView } from '../setting/journal.js';
import * as courseHelpers from '../setting/courses.js';
import { courseHills } from '../common/hills.js';
import * as sessionData from '../common/session.js';
import { sessionPerformance, trainingView } from '../setting/performance.js';
import { cropView } from '../setting/crop-view.js';
import { inProgressView, savePaused, clearPaused } from '../setting/in-progress.js';
import { compareView } from '../setting/compare.js';
import { lapsView } from '../setting/laps.js';
import { inspectorView } from '../setting/inspector.js';
import { hangProgress } from '../common/hangboard.js';
import { periodsView } from '../setting/periods.js';

const pack = { name: 'Test crag', source: 'Test pack, approximate', routes: [{ name: 'Corner', point: { lat: 37, lon: -122 }, pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.9' }] }] };
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
}
function source(path) { return readFileSync(new URL(path, import.meta.url), 'utf8').replace(/^import .*;\n/gm, ''); }
function side(store, download, timers = {}) {
  let definition;
  const dependencies = { ...companion, ...areaActions, ...areas, routeCatalog, validFix, savePaused, clearPaused, downloadAreas: download,
    fetch: timers.fetch || (() => { throw Error('Unexpected fetch'); }), setTimeout: timers.setTimeout || setTimeout, clearTimeout: timers.clearTimeout || clearTimeout,
    discoverNearbyAreas: timers.discoverNearbyAreas, downloadSelectedArea: timers.downloadSelectedArea,
    findProblems: timers.findProblems || (async () => []), BaseSideService: value => value, AppSideService: value => { definition = value; } };
  new Function(...Object.keys(dependencies), source('../app-side/index.js'))(...Object.values(dependencies));
  return Object.assign(definition, { settings: store });
}

test('climbProblems forwards only validated name or center and does not persist results', async () => {
  const store = storage(), calls = [];
  const service = side(store, undefined, { findProblems: async (...args) => { calls.push(args); return [pack]; } });
  store.setItem = () => { throw Error('Problem lookup must not write'); };
  const named = await new Promise(resolve => service.onRequest({ method: 'climbProblems', name: ' Slab ' }, (error, data) => resolve({ error, data })));
  assert.equal(named.error, null); assert.deepEqual(named.data, { problems: [pack] });
  assert.equal(calls[0].length, 2); assert.deepEqual(calls[0][0], { name: 'Slab', center: undefined }); assert.equal(typeof calls[0][1], 'function');
  const center = { lat: 37, lon: -122 };
  await new Promise(resolve => service.onRequest({ method: 'climbProblems', center }, resolve));
  assert.deepEqual(calls[1][0], { name: undefined, center });
  for (const fields of [{}, { name: 'Slab', center }, { name: '' }, { name: 'ab' }, { name: 'x'.repeat(61) },
    { center: { lat: 91, lon: 0 } }, { center: { lat: 37, lon: -181 } }, { center: { lat: 37, lon: -122, extra: true } }]) {
    const result = await new Promise(resolve => service.onRequest({ method: 'climbProblems', ...fields }, (error, data) => resolve({ error, data })));
    assert.ok(result.error); assert.equal(result.data, undefined);
  }
  assert.equal(calls.length, 2);
});

test('climbProblems reports catalogue failures', async () => {
  const service = side(storage(), undefined, { findProblems: async () => { throw Error('Catalogue unavailable'); } });
  const result = await new Promise(resolve => service.onRequest({ method: 'climbProblems', name: 'Slab' }, (error, data) => resolve({ error, data })));
  assert.equal(result.error.message, 'Catalogue unavailable'); assert.equal(result.data, undefined);
});
function request(service, method, fields = {}) {
  let response;
  service.onRequest({ method, ...fields }, (error, data) => { response = { error, data }; });
  return response;
}

test('watch reads validated selected area or null without starting downloads', () => {
  const store = storage();
  const service = side(store, () => { throw Error('Must not download'); });
  assert.deepEqual(request(service, 'climbArea'), { error: null, data: { area: null } });
  areaActions.selectArea(store, pack);
  assert.equal(request(service, 'climbArea').data.area.name, pack.name);
  assert.deepEqual(request(service, 'climbRoutes').data, { routes: [] });
  assert.equal(request(service, 'unknown'), undefined);
  store.setItem(areaActions.areaKey, '{bad');
  assert.ok(request(service, 'climbArea').error);
});

test('side paused request uses real snapshot helpers and successful final sync clears the unfinished copy', () => {
  const store = storage(); const service = side(store);
  const paused = sessionData.createSession('Outdoor', 1000); sessionData.pauseSession(paused, 2000);
  let result, failure;
  service.onRequest({ method: 'climbPaused', session: paused }, (error, data) => { failure = error; result = data; });
  assert.equal(failure, null); assert.deepEqual(result, { saved: true });
  assert.equal(JSON.parse(store.getItem('crux.paused')).session.startedAt, 1000);
  assert.deepEqual(companion.readHistory(store), []);
  const finished = JSON.parse(JSON.stringify(paused)); sessionData.resumeSession(finished, 3000); sessionData.finishSession(finished, 4000);
  service.onRequest({ method: 'saveClimb', session: finished }, (error, data) => { failure = error; result = data; });
  assert.equal(failure, null); assert.deepEqual(result, { ok: true });
  assert.equal(JSON.parse(store.getItem('crux.paused')).session, null);
  assert.equal(companion.readHistory(store).length, 1);
  service.onRequest({ method: 'climbPaused', session: paused }, error => { failure = error; });
  assert.match(failure.message, /finished/);
  assert.equal(JSON.parse(store.getItem('crux.paused')).session, null);
});

test('downloads require explicit request and pass input, fetch, center and radius', async () => {
  const store = storage();
  const calls = [];
  const service = side(store, async (...args) => { calls.push(args); return [pack]; });
  await service.onSettingsChange({ key: areaActions.inputKey, newValue: 'Aggro Gully' });
  await service.onSettingsChange({ key: areaActions.requestKey, newValue: 'null' });
  assert.equal(calls.length, 0);
  areaActions.requestArea(store, ' Aggro Gully ');
  await service.onSettingsChange({ key: areaActions.requestKey, newValue: store.getItem(areaActions.requestKey) });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].length, 4);
  assert.equal(calls[0][0], 'Aggro Gully');
  assert.equal(typeof calls[0][1], 'function');
  assert.equal(calls[0][2], undefined);
  assert.equal(calls[0][3], undefined);
  assert.equal(JSON.parse(store.getItem(areaActions.resultsKey))[0].name, pack.name);
  assert.equal(areaActions.readArea(store), null);
});

test('region requests relay their explicit center through the nonce and reject stale region results', async () => {
  const store = storage(), pending = [];
  const service = side(store, (...args) => { pending.push(args); return Promise.resolve([pack]); });
  areaActions.requestArea(store, 'Public crag', { lat: 37, lon: -122 });
  const raw = store.getItem(areaActions.requestKey);
  await service.onSettingsChange({ key: areaActions.requestKey, newValue: raw });
  assert.deepEqual(pending[0][2], { lat: 37, lon: -122 });
  assert.equal(JSON.parse(raw).nonce > 0, true);
  areaActions.requestArea(store, 'Private pack URL', { lat: 1, lon: 1 });
  const stale = store.getItem(areaActions.requestKey);
  await service.onSettingsChange({ key: areaActions.requestKey, newValue: raw });
  assert.notEqual(stale, raw);
  assert.equal(JSON.parse(stale).center.lat, 1);
  assert.throws(() => areaActions.requestArea(store, 'Bad', { lat: 91, lon: 0 }), /Invalid region center/);
});

test('settings region requests pass 1 km and 5 km through to the catalogue', async () => {
  const center = { lat: 38, lon: -120 };
  const requests = [];
  const service = side(storage(), async (input, fetch, point, radius) => {
    requests.push({ point, radius });
    return [];
  });
  for (const radius of [1000, 5000]) {
    areaActions.requestArea(service.settings, 'Chosen crag', center, radius);
    const raw = service.settings.getItem(areaActions.requestKey);
    await service.onSettingsChange({ key: areaActions.requestKey, newValue: raw });
  }
  assert.deepEqual(requests, [1000, 5000].map(radius => ({ point: center, radius })));
});

test('newer requests, edits and clear defeat stale successes and failures', async () => {
  const store = storage();
  areaActions.selectArea(store, pack);
  const pending = [];
  const service = side(store, () => new Promise((resolve, reject) => pending.push({ resolve, reject })));
  const start = input => {
    areaActions.requestArea(store, input);
    return service.onSettingsChange({ key: areaActions.requestKey, newValue: store.getItem(areaActions.requestKey) });
  };
  const old = start('Old search');
  const recent = start('New search');
  pending[1].resolve([{ ...pack, name: 'New crag' }]); await recent;
  pending[0].resolve([{ ...pack, name: 'Old crag' }]); await old;
  assert.equal(JSON.parse(store.getItem(areaActions.resultsKey))[0].name, 'New crag');
  assert.equal(areaActions.readArea(store).name, pack.name);
  const fail = start('Failing search');
  pending[2].reject(Error('Offline')); await fail;
  assert.match(store.getItem(areaActions.statusKey), /Offline/);
  assert.equal(areaActions.readArea(store).name, pack.name);
  const edit = start('Edited search');
  areaActions.cancelDownload(store);
  pending[3].reject(Error('Stale error')); await edit;
  assert.equal(store.getItem(areaActions.statusKey), '');
  const clear = start('Cleared search');
  areaActions.clearAreas(store);
  pending[4].resolve([pack]); await clear;
  assert.equal(areaActions.readArea(store), null);
  assert.deepEqual(JSON.parse(store.getItem(areaActions.resultsKey)), []);
});

test('offline import validates before replacement and selection survives invalid input', () => {
  const store = storage();
  areaActions.selectArea(store, pack);
  assert.throws(() => areaActions.importArea(store, '{}'));
  assert.equal(areaActions.readArea(store).name, pack.name);
  areaActions.importArea(store, JSON.stringify({ ...pack, name: 'Pasted crag' }));
  assert.equal(areaActions.readArea(store).name, pack.name);
  areaActions.selectArea(store, JSON.parse(store.getItem(areaActions.resultsKey))[0]);
  assert.equal(areaActions.readArea(store).name, 'Pasted crag');
});

function nativePage(store) {
  let definition;
  const node = type => (props, children = []) => ({ type, props, children });
  const courseDependencies = { ...companion, ...areas, ...areaActions, ...courseHelpers, daylight, validFix, rangeTo, courseHills, View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput') };
  const courseView = new Function(...Object.keys(courseDependencies), source('../setting/course-view.js').replace(/^export /gm, '') + '\nreturn courseView;')(...Object.values(courseDependencies));
  const routeDependencies = { ...areaActions, ...areas, ...gradeData, ...sessionData, maxRoutePitches, View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput') };
  const routeEditor = new Function(...Object.keys(routeDependencies), source('../setting/route-editor.js').replace(/^export /gm, '') + '\nreturn routeEditor;')(...Object.values(routeDependencies));
  const bookDependencies = { matchesMode, pitchLabels, pitchRanges, pitchResult, ...companion, ...analytics, validFix, hangProgress, bytes: areas.bytes, View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput') };
  const pitchGradesView = new Function(...Object.keys(bookDependencies), source('../setting/pitch-grades.js').replace(/^export /gm, '') + '\nreturn pitchGradesView;')(...Object.values(bookDependencies));
  const logbook = new Function(...Object.keys(bookDependencies), source('../setting/logbook.js').replace(/^export /gm, '') + '\nreturn {logbookView, activityDetails};')(...Object.values(bookDependencies));
  const importDependencies = { historyMode, ...companion, readImports, View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput') };
  const importView = new Function(...Object.keys(importDependencies), source('../setting/import.js').replace(/^export /gm, '') + '\nreturn importView;')(...Object.values(importDependencies));
  const dependencies = { pitchLabels, pitchRanges, pitchGradesView, importView, ...companion, ...workouts, ...analytics, locatedPauses, pitchProfile: () => null, ...gradeData, ...areas, ...areaActions, ...logbook, compareView, lapsView, inspectorView, journalView, savedPinsView, courseView, routeEditor, periodsView, sessionPerformance, trainingView, cropView, inProgressView,
    AppSettingsPage: value => { definition = value; }, Section: node('Section'), View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput') };
  new Function(...Object.keys(dependencies), source('../setting/index.js'))(...Object.values(dependencies));
  const render = () => {
    const tree = definition.build({ settingsStorage: store });
    const nodes = [];
    const walk = value => { if (value && typeof value === 'object') { nodes.push(value); (value.children || []).forEach(walk); } };
    walk(tree);
    return nodes;
  };
  return render;
}

function courseUI(store) {
  const render = nativePage(store);
  const field = label => { const found = render().find(node => node.props.label === label); assert.ok(found, label); return found; };
  return { render, click: label => field(label).props.onClick(), input: (label, value) => field(label).props.onChange(value),
    callback: label => field(label).props.onClick, text: () => render().filter(node => node.type === 'Text').flatMap(node => node.children) };
}

const coursePack = name => ({ ...pack, name, approach: [[-122, 37, 100], [-122, 37.001, 110]],
  contours: [{ elevation: 100, points: [[-122, 37], [-122, 37.001]] }], waypoints: [{ index: 1, name: 'Summit', alert: true }] });

function hillsUI(path) {
  const store = storage(); areaActions.selectArea(store, { ...pack, approach: path });
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  let tree, calls = 0, refreshes = 0;
  const node = type => (props, children = []) => ({ type, props, children });
  const deps = { ...companion, ...areas, ...areaActions, ...courseHelpers, daylight, validFix, rangeTo,
    courseHills: (...args) => { calls++; return courseHills(...args); }, View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput') };
  const courseView = new Function(...Object.keys(deps), source('../setting/course-view.js').replace(/^export /gm, '') + '\nreturn courseView;')(...Object.values(deps));
  const render = () => { tree = courseView(store, { history: [] }, () => { refreshes++; render(); }); };
  const nodes = () => { const result = []; const walk = value => {
    assert.notEqual(value, undefined); assert.notEqual(value, null);
    if (typeof value === 'object') { result.push(value); value.children.forEach(walk); }
  }; walk(tree); return result; };
  const callback = label => { const button = nodes().find(node => node.props.label === label); assert.ok(button, label); return button.props.onClick; };
  render();
  return { store, render, nodes, callback, click: label => callback(label)(), reset: () => courseView(store, null),
    text: () => nodes().filter(node => node.type === 'Text').flatMap(node => node.children),
    get calls() { return calls; }, get refreshes() { return refreshes; } };
}

test('real hill preview is collapsed with one shared measurement, bounded ordered pages and reversible inspection without writes', () => {
  const path = Array.from({ length: 10 }, (_, i) => [-122, 37 + i * 0.002, i % 2 ? 30 : 0]);
  const expected = courseHills(path), h = hillsUI(path);
  assert.ok(expected.hills.length > 5); assert.equal(h.calls, 1);
  assert.ok(!h.nodes().some(node => node.props.label?.startsWith('Inspect hill')));
  const original = h.store.getItem(areaActions.areaKey);
  h.store.setItem = () => { throw Error('Preview must never write'); };
  h.click('Hill segments'); assert.equal(h.calls, 2);
  assert.equal(h.nodes().filter(node => node.props.label?.startsWith('Inspect hill')).length, 5);
  assert.ok(h.text().includes('Hills page 1 of 2'));
  assert.ok(h.text().some(value => value.startsWith('Hill 1 · Up · Steep ·')));
  assert.ok(!h.text().some(value => value.includes('%') || value.startsWith('Cumulative ')));
  assert.equal(h.text().filter(value => value.startsWith('Distance ')).length, 1);
  h.click('Next hills'); h.click('Inspect hill 6');
  assert.ok(h.text().some(value => value.startsWith('Hill 6 · Down')));
  const hill = expected.hills[5];
  assert.ok(h.text().includes(`Cumulative ${Math.round(hill.start)}–${Math.round(hill.end)} m · length ${Math.round(hill.distance)} m`));
  assert.ok(h.text().includes(`Net elevation −30 m · average grade ${hill.grade.toFixed(1)}%`));
  assert.ok(h.nodes().some(node => node.props.style?.backgroundColor === '#' + hill.color.toString(16).padStart(6, '0')));
  assert.ok(h.nodes().filter(node => node.type === 'Text').every(node => node.props.style.color === '#dce5ef'));
  h.click('Reverse preview');
  assert.ok(h.text().includes('Hills page 1 of 2'));
  h.click('Inspect hill 1'); assert.ok(h.text().some(value => value.startsWith('Hill 1 · Down')));
  assert.equal(h.store.getItem(areaActions.areaKey), original);
  assert.deepEqual(JSON.parse(original).approach, path);
});

test('hill preview distinguishes unavailable, partial and flat elevation without empty pagination', () => {
  const cases = [
    { path: [[-122, 37], [-122, 37.002]], label: 'Elevation unavailable. No usable elevation pairs.' },
    { path: [[-122, 37, 0], [-122, 37.002, 0]], label: 'No qualifying hill segments.' },
    { path: [[-122, 37, 0], [-122, 37.002, 30], [-122, 37.004]], partial: true },
  ];
  for (const item of cases) {
    const h = hillsUI(item.path); h.click('Hill segments');
    if (item.label) { assert.ok(h.text().includes(item.label)); assert.ok(!h.text().some(value => value.startsWith('Hills page'))); }
    if (item.partial) {
      assert.ok(h.text().some(value => value.includes('ascent 30 m (partial)') && value.includes('descent 0 m (partial)')));
      assert.ok(!h.text().some(value => value.startsWith('Hills page')));
    }
  }
});

test('hill callbacks are invalid after direction, page, reviewed selection, raw map and navigation changes', () => {
  const path = Array.from({ length: 11 }, (_, i) => [-122, 37 + i * 0.002, i % 2 ? 30 : 0]);
  const h = hillsUI(path); h.click('Hill segments');
  const oldPage = h.callback('Next hills'); h.click('Reverse preview');
  let before = h.refreshes; oldPage(); assert.equal(h.refreshes, before);
  const oldInspect = h.callback('Inspect hill 1'); h.click('Next hills');
  before = h.refreshes; oldInspect(); assert.equal(h.refreshes, before);
  const reviewed = h.callback('Inspect hill 6');
  h.store.setItem('crux.view', JSON.stringify({ tab: 'Areas', areaReviewResult: true, areaName: 'Other' }));
  reviewed(); assert.equal(h.refreshes, before);
  h.render(); const replaced = h.callback('Inspect hill 6');
  areaActions.selectArea(h.store, { ...pack, source: 'Same-name replacement', approach: path });
  replaced(); assert.equal(h.refreshes, before);
  h.render(); assert.ok(h.nodes().some(node => node.props.label === 'Hill segments'));
  h.click('Hill segments'); const exited = h.callback('Inspect hill 1');
  h.store.setItem('crux.view', JSON.stringify({ tab: 'Logbook' })); h.reset(); before = h.refreshes;
  exited(); assert.equal(h.refreshes, before);
  h.store.setItem('crux.view', JSON.stringify({ tab: 'Areas' })); h.render();
  assert.ok(h.nodes().some(node => node.props.label === 'Hill segments'));
});

test('hill action handles a storage read failure without changing the preview or escaping the callback', () => {
  const h = hillsUI([[-122, 37, 0], [-122, 37.002, 30]]);
  const open = h.callback('Hill segments'), get = h.store.getItem;
  let failed = false;
  h.store.getItem = key => {
    if (key === 'crux.view' && !failed) { failed = true; throw Error('Storage temporarily unavailable'); }
    return get(key);
  };
  assert.doesNotThrow(open);
  assert.ok(h.text().includes('Storage temporarily unavailable'));
  assert.ok(h.nodes().some(node => node.props.label === 'Hill segments'));
  h.click('Hill segments');
  assert.ok(h.nodes().some(node => node.props.label === 'Inspect hill 1'));
});

test('selected map shows paged places and named lines with OSM credit and confirmed removal while another pack is reviewed', () => {
  const store = storage();
  const selected = areas.validateArea({ ...coursePack('Active map'), osm: true,
    lines: Array.from({ length: 6 }, (_, i) => [[-122, 37 + i / 100], [-122, 37.001 + i / 100]]),
    lineLabels: Array.from({ length: 6 }, (_, i) => ({ index: i, kind: i % 2 ? 'Road' : 'Trail', name: 'Line name ' + i })),
    places: Array.from({ length: 6 }, (_, i) => ({ name: 'Place name ' + i, kind: i ? 'Parking' : 'Water', point: { lat: 37 + i / 100, lon: -122 } })),
  });
  areaActions.selectArea(store, selected); areaActions.importArea(store, JSON.stringify({ ...pack, name: 'Other review' }));
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas', areaName: 'Other review', areaSource: pack.source, areaReviewResult: true }));
  const ui = courseUI(store);
  assert.ok(ui.text().includes('© OpenStreetMap contributors · ODbL · openstreetmap.org/copyright'));
  assert.ok(!ui.text().includes('Selected map · 6 places · 6 named lines'));
  ui.click('Maps and courses');
  assert.ok(ui.text().includes('Selected map · 6 places · 6 named lines'));
  assert.ok(ui.text().includes('© OpenStreetMap contributors · ODbL · openstreetmap.org/copyright'));
  assert.ok(ui.text().includes('Place name 0 · Water · 37.00000, -122.00000'));
  assert.ok(ui.text().includes('Line 1 · Line name 0 · Trail'));
  assert.equal(ui.render().filter(node => node.props.label?.startsWith('Remove place ')).length, 5);
  const rawResults = store.getItem(areaActions.resultsKey);
  ui.click('Remove place 1'); ui.click('Cancel remove place');
  assert.deepEqual(areaActions.readArea(store), selected);
  ui.click('Remove place 1'); ui.click('Confirm remove place');
  const expected = areas.validateArea({ ...selected, places: selected.places.slice(1) });
  assert.deepEqual(areaActions.readArea(store), expected);
  assert.equal(store.getItem(areaActions.resultsKey), rawResults);
  assert.equal(JSON.parse(store.getItem('crux.view')).areaReviewResult, false);
  assert.ok(!store.getItem('crux.view').includes('37.00000'));
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas', mapsOpen: true, areaPlacePage: 0, areaLinePage: 1 }));
  assert.ok(ui.text().includes('Line 6 · Line name 5 · Road'));
  areaActions.selectArea(store, { ...selected, places: selected.places.slice(0, 1), lineLabels: selected.lineLabels.slice(0, 1) });
  assert.ok(ui.text().includes('Selected map · 1 place · 1 named line'));
});

test('map-place removal rejects canceled, replaced-map and other-tab confirmations while legacy maps stay unchanged', () => {
  for (const change of ['cancel', 'replace', 'tab', 'collapse']) {
    const store = storage(), selected = areas.validateArea({ ...pack, places: [{ name: 'Spring', kind: 'Water', point: { lat: 37, lon: -122 } }] });
    areaActions.selectArea(store, selected); store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
    const ui = courseUI(store); ui.click('Maps and courses'); ui.click('Remove place 1'); const confirm = ui.callback('Confirm remove place');
    if (change === 'cancel') ui.click('Cancel remove place');
    if (change === 'collapse') ui.click('Hide maps and courses');
    if (change === 'replace') areaActions.selectArea(store, { ...selected, source: 'Same-name replacement' });
    if (change === 'tab') { ui.click('Logbook'); ui.render(); }
    confirm(); assert.equal(areaActions.readArea(store).places.length, 1, change);
  }
  const store = storage(); areaActions.selectArea(store, pack); store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const before = store.getItem(areaActions.areaKey), ui = courseUI(store);
  ui.click('Maps and courses');
  assert.ok(!ui.render().some(node => node.props.label?.startsWith('Remove place ')));
  assert.ok(!ui.text().includes('© OpenStreetMap contributors · ODbL · openstreetmap.org/copyright'));
  assert.equal(store.getItem(areaActions.areaKey), before);
});

test('selected route editor saves edited imported grades to reviewed sectors while preserving the original result and map context', () => {
  const store = storage(); store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const imported = areas.validateArea(coursePack('Imported'));
  areaActions.importArea(store, JSON.stringify(imported));
  const ui = courseUI(store);
  ui.click('Select for watch'); ui.click('Details');
  assert.ok(ui.render().some(node => node.props.label === 'Review selected map'));
  const resultsBefore = store.getItem(areaActions.resultsKey);
  ui.click('Edit selected routes');
  ui.input('Pitch grades · one per line or comma separated', '5.10a/b, rock UK Trad HVS');
  ui.click('Review route');
  assert.deepEqual(areaActions.readArea(store), imported);
  ui.click('Confirm selected map');
  const edited = areaActions.readArea(store);
  assert.equal(edited.name, imported.name); assert.equal(edited.source, imported.source);
  assert.deepEqual(edited.routes[0].pitches, [
    { discipline: 'rock', system: 'YDS', grade: '5.10a/b' }, { discipline: 'rock', system: 'UK Trad', grade: 'HVS' },
  ]);
  for (const key of ['approach', 'contours', 'waypoints', 'lines']) assert.deepEqual(edited[key], imported[key]);
  assert.equal(store.getItem(areaActions.resultsKey), resultsBefore);
  assert.ok(ui.text().some(label => label.includes('Corner · pitch 1 · rock · YDS 5.10a/b')));
  ui.click('Save reviewed routes');
  assert.deepEqual(areaActions.readSector(store, imported.name).routes, edited.routes);
  ui.click('Details');
  assert.ok(ui.text().some(label => label.includes('Corner · pitch 1 · rock · YDS 5.9')));
  ui.click('Save reviewed routes');
  const originalConfirm = ui.callback('Confirm sector replacement');
  ui.click('Review selected map');
  originalConfirm();
  assert.ok(!ui.render().some(node => node.props.label === 'Confirm sector replacement'));
  assert.deepEqual(areaActions.readSector(store, imported.name).routes, edited.routes);
  assert.ok(ui.text().some(label => label.includes('Corner · pitch 1 · rock · YDS 5.10a/b')));
  ui.click('Save reviewed routes');
  const selectedConfirm = ui.callback('Confirm sector replacement');
  ui.click('Details'); selectedConfirm();
  assert.ok(!ui.render().some(node => node.props.label === 'Confirm sector replacement'));
  assert.deepEqual(areaActions.readSector(store, imported.name).routes, edited.routes);
  assert.equal(store.getItem(areaActions.resultsKey), resultsBefore);
});

test('route editor creates explicit personal packs with 64 grades and resets ephemeral drafts on tab exit', () => {
  const store = storage(); store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const ui = courseUI(store);
  ui.click('Create personal routes'); ui.input('Area name', 'Local wall'); ui.input('Route name', 'Long route');
  ui.input('Latitude · −90 to 90', '37'); ui.input('Longitude · −180 to 180', '-122');
  ui.input('Pitch grades · one per line or comma separated', Array(64).fill('5.9').join(','));
  ui.click('Review route');
  assert.equal(areaActions.readArea(store), null);
  ui.click('Confirm selected map');
  const selected = areaActions.readArea(store);
  assert.equal(selected.source, 'Personal routes'); assert.equal(selected.routes[0].pitches.length, 64);
  assert.deepEqual(areaActions.readSectors(store), []);
  assert.ok(ui.text().some(label => label.includes('64 pitch entries per route')));
  ui.click('Edit selected routes'); ui.input('Route name', 'Unsaved'); ui.click('Review route');
  const confirm = ui.callback('Confirm selected map');
  ui.click('Logbook'); ui.render(); confirm();
  assert.equal(areaActions.readArea(store).routes[0].name, 'Long route');
  ui.click('Areas');
  assert.ok(!ui.render().some(node => node.props.label === 'Route name'));
  assert.ok(!store.getItem('crux.view').includes('Unsaved'));
});

test('route editor stale review cannot replace a different selected map and invalid removal leaves selection intact', () => {
  const store = storage(); areaActions.selectArea(store, pack);
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const ui = courseUI(store);
  ui.click('Edit selected routes'); ui.input('Route name', 'Changed'); ui.click('Review route');
  const confirm = ui.callback('Confirm selected map');
  const replacement = { ...pack, name: 'Replacement' }; areaActions.selectArea(store, replacement);
  confirm(); assert.equal(areaActions.readArea(store).name, 'Replacement');
  assert.equal(areaActions.readArea(store).routes[0].name, 'Corner');
  ui.click('Edit selected routes'); ui.click('Review removal');
  assert.ok(!ui.render().some(node => node.props.label === 'Confirm selected map'));
  assert.equal(areaActions.readArea(store).routes.length, 1);
});

test('course library keeps complete canonical packs with case-sensitive names, atomic bounds and independent clear', () => {
  const store = storage(); const original = coursePack('Course'); areaActions.selectArea(store, original);
  areaActions.saveCourse(store, original);
  assert.deepEqual(areaActions.readCourses(store)[0], areas.validateArea(original));
  assert.throws(() => areaActions.saveCourse(store, original));
  areaActions.saveCourse(store, { ...original, source: 'Replacement' }, true);
  assert.equal(areaActions.readCourses(store)[0].source, 'Replacement');
  areaActions.saveCourse(store, coursePack('course'));
  for (let i = 2; i < 12; i++) areaActions.saveCourse(store, coursePack('Course ' + i));
  const before = store.getItem(areaActions.coursesKey);
  assert.throws(() => areaActions.saveCourse(store, coursePack('Overflow')));
  assert.equal(store.getItem(areaActions.coursesKey), before);
  assert.throws(() => areaActions.saveCourse(store, { ...original, approach: [] }, true));
  assert.equal(store.getItem(areaActions.coursesKey), before);
  areaActions.clearAreas(store); assert.equal(store.getItem(areaActions.coursesKey), before);
  store.setItem(areaActions.coursesKey, '[{bad'); assert.throws(() => areaActions.readCourses(store));
  areaActions.clearCourses(store); assert.deepEqual(areaActions.readCourses(store), []);
});

test('native courses explicitly save, confirm replacement/removal/clear, paginate and select for existing watch area', () => {
  const store = storage(); areaActions.selectArea(store, coursePack('Trail'));
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' })); const ui = courseUI(store);
  ui.click('Maps and courses');
  assert.ok(ui.text().some(value => typeof value === 'string' && value.includes('111 m · ascent 10 m')));
  ui.input('Course name', ''); ui.click('Save selected map as course'); assert.deepEqual(areaActions.readCourses(store), []);
  ui.input('Course name', 'Trail copy'); const selected = store.getItem(areaActions.areaKey); ui.click('Save selected map as course');
  assert.equal(areaActions.readCourses(store)[0].name, 'Trail copy'); assert.equal(store.getItem(areaActions.areaKey), selected);
  assert.ok(!store.getItem('crux.view').includes('Trail copy'));
  const library = store.getItem(areaActions.coursesKey); ui.click('Save selected map as course');
  assert.equal(store.getItem(areaActions.coursesKey), library); ui.click('Cancel course action');
  ui.click('Save selected map as course'); ui.click('Confirm course replacement');
  ui.click('Remove course Trail copy'); assert.equal(areaActions.readCourses(store).length, 1); ui.click('Cancel course action');
  ui.click('Remove course Trail copy'); ui.click('Confirm remove course'); assert.equal(areaActions.readCourses(store).length, 0);
  for (let i = 0; i < 6; i++) areaActions.saveCourse(store, coursePack('Saved ' + i));
  ui.click('Next courses'); assert.ok(ui.text().includes('courses page 2 of 2'));
  ui.click('Select course Saved 5'); assert.equal(areaActions.readArea(store).name, 'Saved 5');
  let reply;
  side(store).onRequest({ method: 'climbArea' }, (error, value) => { assert.equal(error, null); reply = value; });
  assert.deepEqual(reply, { area: areaActions.readArea(store) });
  ui.click('Clear stored areas'); assert.equal(areaActions.readCourses(store).length, 6);
  ui.click('Clear saved courses'); ui.click('Cancel course action'); assert.equal(areaActions.readCourses(store).length, 6);
  ui.click('Clear saved courses'); ui.click('Confirm clear courses'); assert.equal(areaActions.readCourses(store).length, 0);
});

test('waypoint native editor uses one-based points and explicit nearby-pin conversion within thirty metres', () => {
  const store = storage(); areaActions.selectArea(store, coursePack('Trail')); store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const recorded = sessionData.createSession('Outdoor', 1000); sessionData.finishSession(recorded, 2000);
  recorded.gps = { pins: [{ lat: 37.0001, lon: -122, at: 1500, kind: 'Water', name: 'Spring', note: '' }, { lat: 38, lon: -122, at: 1600 }] };
  companion.saveClimb(store, recorded); const ui = courseUI(store);
  ui.click('Maps and courses');
  ui.click('Add waypoint'); ui.click('Choose nearby saved pin');
  assert.ok(ui.text().some(value => typeof value === 'string' && value.includes('11 m from point 1')));
  assert.ok(!ui.render().some(node => node.props.label === 'Use saved pin 2'));
  ui.click('Use saved pin 1'); assert.equal(areaActions.readArea(store).waypoints.length, 1);
  assert.equal(ui.render().find(node => node.props.label === 'Waypoint name (1–40 characters)').props.value, 'Spring');
  ui.click('Waypoint alert off'); ui.click('Save waypoint');
  assert.deepEqual(areaActions.readArea(store).waypoints, [{ index: 0, name: 'Spring', alert: true }, { index: 1, name: 'Summit', alert: true }]);
  assert.ok(!store.getItem('crux.view').includes('Spring')); assert.ok(!store.getItem('crux.view').includes('37.0001'));
  ui.click('Edit waypoint 1'); ui.input('Approach point number (1–2)', '2'); ui.click('Save waypoint');
  assert.equal(areaActions.readArea(store).waypoints.length, 2); // Duplicate destination is rejected.
  ui.input('Approach point number (1–2)', '1e0'); ui.click('Save waypoint'); assert.equal(areaActions.readArea(store).waypoints.length, 2);
  ui.input('Approach point number (1–2)', '1'); ui.input('Waypoint name (1–40 characters)', '  Fountain  '); ui.click('Save waypoint');
  assert.equal(areaActions.readArea(store).waypoints[0].name, 'Fountain');
  ui.click('Edit waypoint 1'); ui.click('Remove waypoint'); ui.click('Cancel course action'); assert.equal(areaActions.readArea(store).waypoints.length, 2);
  ui.click('Remove waypoint'); ui.click('Confirm remove waypoint'); assert.equal(areaActions.readArea(store).waypoints.length, 1);
});

test('course and waypoint stale handlers preserve selected map and library, malformed courses remain clearable', () => {
  const store = storage(); areaActions.selectArea(store, coursePack('Trail')); areaActions.saveCourse(store, coursePack('Saved'));
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' })); const ui = courseUI(store);
  ui.click('Maps and courses');
  const select = ui.callback('Select course Saved'); areaActions.saveCourse(store, coursePack('New')); const selected = store.getItem(areaActions.areaKey); select();
  assert.equal(store.getItem(areaActions.areaKey), selected);
  ui.click('Remove course Saved'); const remove = ui.callback('Confirm remove course');
  areaActions.saveCourse(store, coursePack('Another')); const library = store.getItem(areaActions.coursesKey); remove(); assert.equal(store.getItem(areaActions.coursesKey), library);
  ui.click('Add waypoint'); ui.input('Waypoint name (1–40 characters)', 'Stale'); const save = ui.callback('Save waypoint');
  areaActions.selectArea(store, coursePack('Other')); const other = store.getItem(areaActions.areaKey); save(); assert.equal(store.getItem(areaActions.areaKey), other);
  ui.click('Add waypoint'); const crossTab = ui.callback('Save waypoint'); store.setItem('crux.view', JSON.stringify({ tab: 'Trends' })); crossTab(); assert.equal(store.getItem(areaActions.areaKey), other);
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas', mapsOpen: true })); store.setItem(areaActions.coursesKey, '[{bad');
  assert.ok(ui.text().some(value => typeof value === 'string' && value.startsWith('Course library unavailable')));
  ui.click('Clear saved courses'); ui.click('Confirm clear courses'); assert.deepEqual(areaActions.readCourses(store), []);
});

test('native Areas controls keep typing and validation offline and expose explicit selection', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const render = nativePage(store);
  let nodes = render();
  nodes.find(n => n.props.label === 'Area name or HTTPS pack URL').props.onChange('Aggro Gully');
  assert.equal(store.getItem(areaActions.requestKey), 'null');
  nodes = render();
  nodes.find(n => n.props.label === 'Download').props.onClick();
  assert.equal(JSON.parse(store.getItem(areaActions.requestKey)).input, 'Aggro Gully');
  nodes.find(n => n.props.label === 'Paste area pack JSON (offline)').props.onChange(JSON.stringify(pack));
  nodes = render();
  nodes.find(n => n.props.label === 'Validate pasted pack').props.onClick();
  assert.equal(store.getItem(areaActions.requestKey), 'null');
  nodes = render();
  nodes.find(n => n.props.label === 'Select for watch').props.onClick();
  assert.equal(areaActions.readArea(store).name, pack.name);
  nodes = render();
  assert.ok(nodes.some(n => n.type === 'Text' && n.children.some(value => typeof value === 'string' && value.includes('YDS 5.9'))));
  nodes.find(n => n.props.label === 'Clear stored areas').props.onClick();
  assert.equal(areaActions.readArea(store), null);
});

test('Clear erases private inputs and area navigation while retaining unrelated data', () => {
  const store = storage();
  store.setItem('crux.history', '[]');
  store.setItem('crux.plan', JSON.stringify({ discipline: 'lead', system: 'YDS', grade: '5.9', reps: 5, restSeconds: 10 }));
  const plan = store.getItem('crux.plan');
  store.setItem(areaActions.inputKey, 'https://private.example/secret-pack');
  store.setItem(areaActions.pasteKey, JSON.stringify(pack));
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas', logPage: 3, areaName: 'Private', areaSource: 'Private URL', areaResultsPage: 1, areaRoutePage: 4, areaPitchPage: 3 }));
  areaActions.selectArea(store, pack);
  areaActions.clearAreas(store);
  assert.equal(store.getItem(areaActions.inputKey), '');
  assert.equal(store.getItem(areaActions.pasteKey), '');
  assert.equal(store.getItem(areaActions.requestKey), 'null');
  assert.equal(store.getItem('crux.history'), '[]');
  assert.equal(store.getItem('crux.plan'), plan);
  const view = JSON.parse(store.getItem('crux.view'));
  assert.equal(view.areaName, null);
  assert.equal(view.areaSource, null);
  assert.equal(view.logPage, 3);
  for (const key of ['areaResultsPage', 'areaRoutePage', 'areaPitchPage']) assert.equal(view[key], 0);
});

test('download, paste and selection start area pages at the beginning', () => {
  const store = storage();
  const dirtyView = () => store.setItem('crux.view', JSON.stringify({ tab: 'Areas', areaName: 'Old', areaSource: 'Old', areaResultsPage: 1, areaRoutePage: 2, areaPitchPage: 3 }));
  for (const action of [() => areaActions.requestArea(store, 'Aggro Gully'), () => areaActions.importArea(store, JSON.stringify(pack)), () => areaActions.selectArea(store, pack)]) {
    dirtyView(); action();
    const view = JSON.parse(store.getItem('crux.view'));
    for (const key of ['areaResultsPage', 'areaRoutePage', 'areaPitchPage']) assert.equal(view[key], 0);
    assert.notEqual(view.areaName, 'Old');
  }
});

test('malformed area caches retain inline Clear and other tabs without stale save message', () => {
  for (const [key, value] of [[areaActions.areaKey, '{bad'], [areaActions.areaKey, '{}'], [areaActions.resultsKey, '{bad'], [areaActions.resultsKey, 'null'], [areaActions.resultsKey, '[{}]']]) {
    const store = storage();
    store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
    store.setItem('crux.message', 'Saved on this phone.');
    store.setItem(key, value);
    store.setItem(areaActions.inputKey, 'Private input');
    store.setItem(areaActions.pasteKey, 'Private paste');
    const render = nativePage(store);
    let nodes = render();
    assert.ok(nodes.some(n => n.props.label === 'Clear stored areas'));
    assert.ok(nodes.some(n => n.props.label === 'Logbook'));
    assert.ok(!nodes.some(n => n.children.includes('Saved on this phone.')));
    nodes.find(n => n.props.label === 'Logbook').props.onClick();
    nodes = render();
    assert.ok(nodes.some(n => n.type === 'Text' && n.children.includes('Logbook')));
    nodes.find(n => n.props.label === 'Areas').props.onClick();
    nodes = render();
    nodes.find(n => n.props.label === 'Clear stored areas').props.onClick();
    nodes = render();
    assert.ok(nodes.some(n => n.props.label === 'Download'));
    assert.equal(store.getItem(areaActions.inputKey), '');
    assert.equal(store.getItem(areaActions.pasteKey), '');
    assert.equal(areaActions.readArea(store), null);
  }
});

test('saved sectors are canonical route-only records independent of selected navigation and inputs', () => {
  const store = storage();
  const navigation = { ...pack, name: 'Navigation', approach: [[-122, 37], [-122.1, 37.1]], contours: [{ elevation: 100, points: [[-122, 37], [-122.1, 37.1]] }], lines: [[[-122, 37], [-122.1, 37.1]]] };
  areaActions.selectArea(store, navigation);
  const map = store.getItem(areaActions.areaKey);
  areaActions.saveSectors(store, [{ ...navigation, name: 'Sector' }]);
  const saved = JSON.parse(store.getItem(areaActions.sectorsKey));
  assert.deepEqual(Object.keys(saved[0]).sort(), ['approach', 'lines', 'name', 'routes', 'source']);
  assert.deepEqual(saved[0].approach, []); assert.deepEqual(saved[0].lines, []);
  assert.equal(saved[0].source, pack.source);
  assert.equal(saved[0].routes[0].pitches[0].grade, '5.9');
  assert.equal(store.getItem(areaActions.areaKey), map);
  areaActions.clearAreas(store);
  assert.equal(areaActions.readSectors(store).length, 1);
  areaActions.selectArea(store, navigation);
  areaActions.clearSectors(store);
  assert.equal(store.getItem(areaActions.areaKey), map);
});

test('sector batches validate atomically, cap at 24 and require individual replacement approval', () => {
  const store = storage();
  areaActions.saveSectors(store, [pack]);
  const initial = store.getItem(areaActions.sectorsKey);
  for (const batch of [[], [pack], [{ ...pack, name: 'New' }, { ...pack, routes: [] }], [{ ...pack, name: 'Same' }, { ...pack, name: ' Same ' }], Array.from({ length: 25 }, (_, i) => ({ ...pack, name: 'Sector ' + i }))]) {
    assert.throws(() => areaActions.saveSectors(store, batch));
    assert.equal(store.getItem(areaActions.sectorsKey), initial);
  }
  areaActions.saveSectors(store, [{ ...pack, source: 'Reviewed new source' }], true);
  assert.equal(areaActions.readSector(store, pack.name).source, 'Reviewed new source');
  assert.throws(() => areaActions.saveSectors(store, [pack, { ...pack, name: 'New' }], true));
  areaActions.clearSectors(store);
  areaActions.saveSectors(store, Array.from({ length: 24 }, (_, i) => ({ ...pack, name: 'Sector ' + i })));
  const full = store.getItem(areaActions.sectorsKey);
  assert.throws(() => areaActions.saveSectors(store, [{ ...pack, name: 'Overflow' }]));
  assert.equal(store.getItem(areaActions.sectorsKey), full);
  areaActions.removeSector(store, 'Sector 0');
  areaActions.saveSectors(store, [{ ...pack, name: 'sector 1' }]);
  assert.equal(areaActions.readSectors(store).length, 24);
  assert.equal(areaActions.readSector(store, 'Missing'), null);
});

test('watch sector methods return only summary metadata or one canonical area without downloads', () => {
  const store = storage();
  const service = side(store, () => { throw Error('Unexpected download'); });
  assert.deepEqual(request(service, 'climbSectors').data, { sectors: [] });
  assert.deepEqual(request(service, 'climbSector', { name: 'Missing' }).data, { area: null });
  areaActions.saveSectors(store, [pack]);
  assert.deepEqual(request(service, 'climbSectors').data, { sectors: [{ name: pack.name, count: 1 }] });
  assert.equal(request(service, 'climbSector', { name: pack.name }).data.area.routes[0].name, 'Corner');
  assert.ok(request(service, 'climbSector').error);
  assert.deepEqual(request(service, 'climbArea').data, { area: null });
  store.setItem(areaActions.sectorsKey, '{bad');
  assert.ok(request(service, 'climbSectors').error);
});

test('destination watch requests use a revisioned separate record and reject stale sector reads', async t => {
  const store = storage();
  const now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const calls = [];
  const service = side(store, async (...args) => { calls.push(args); return [{ ...pack, name: 'Fresh' }]; });
  const second = { ...pack, name: 'Separate sector' };
  const initial = areaActions.saveDestination(store, 'Region label', { lat: 37, lon: -122 }, 1000, [pack, second], now, null);
  let response;
  await new Promise(resolve => service.onRequest({ method: 'climbSectors', destination: true }, (error, data) => { response = { error, data }; resolve(); }));
  assert.deepEqual(response, { error: null, data: { sectors: [{ name: pack.name, count: 1 }, { name: second.name, count: 1 }], name: 'Region label', revision: initial.revision, cached: false } });
  const raw = JSON.parse(store.getItem(areaActions.destinationKey));
  raw.autoRefresh = true; raw.downloadedAt = now - 24 * 60 * 60 * 1000 - 1;
  store.setItem(areaActions.destinationKey, JSON.stringify(raw));
  await new Promise(resolve => service.onRequest({ method: 'climbSectors', destination: true }, (error, data) => { response = { error, data }; resolve(); }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][3], 1000);
  const refreshed = areaActions.readDestination(store);
  assert.deepEqual(response.data, { sectors: [{ name: 'Fresh', count: 1 }], name: 'Region label', revision: refreshed.revision, cached: false });
  assert.deepEqual(request(service, 'climbSector', { name: 'Fresh', revision: refreshed.revision }).data.area.name, 'Fresh');
  assert.ok(request(service, 'climbSector', { name: 'Fresh', revision: initial.revision }).error);
  assert.ok(request(service, 'climbSector', { name: 'Fresh', revision: '2' }).error);
  assert.ok(request(service, 'climbSector', { name: 'Fresh', revision: refreshed.revision, destination: false }).data);
  const timestamp = refreshed.downloadedAt;
  areaActions.setDestinationAutoRefresh(store, true, refreshed.revision, store.getItem(areaActions.destinationKey));
  assert.equal(areaActions.readDestination(store).downloadedAt, timestamp);
  assert.equal(areaActions.readDestination(store).autoRefresh, true);
  const consented = areaActions.readDestination(store);
  areaActions.removeDestination(store, consented.revision);
  const readded = areaActions.saveDestination(store, 'Replacement', { lat: 38, lon: -121 }, 250, [pack], now, null);
  assert.ok(readded.revision > refreshed.revision);
  assert.equal(readded.autoRefresh, false);
  areaActions.removeDestination(store, readded.revision);
  assert.deepEqual(await new Promise(resolve => service.onRequest({ method: 'climbSectors', destination: true }, (_error, data) => resolve(data))), { sectors: [] });
  assert.deepEqual(request(service, 'climbSectors').data, { sectors: [] });
});

test('destination refresh failure serves the saved snapshot as cached', async t => {
  const now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const store = storage();
  const service = side(store, async () => { throw Error('offline'); });
  areaActions.saveDestination(store, 'Home crag', { lat: 37, lon: -122 }, 5000, [pack], now, null);
  const record = JSON.parse(store.getItem(areaActions.destinationKey));
  record.autoRefresh = true; record.downloadedAt = now - 25 * 60 * 60 * 1000;
  store.setItem(areaActions.destinationKey, JSON.stringify(record));
  const response = await new Promise(resolve => service.onRequest({ method: 'climbSectors', destination: true }, (_error, data) => resolve(data)));
  assert.deepEqual(response, { sectors: [{ name: pack.name, count: 1 }], name: 'Home crag', revision: record.revision, cached: true });
});

test('destination refresh timeout preserves cache and late downloads cannot write', async t => {
  const now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const store = storage();
  let finishDownload, cleared = false;
  const service = side(store, () => new Promise(resolve => { finishDownload = resolve; }), {
    setTimeout: callback => { callback(); return 123; }, clearTimeout: id => { cleared = id === 123; },
  });
  const saved = areaActions.saveDestination(store, 'Region', { lat: 37, lon: -122 }, 1000, [pack], now, null);
  areaActions.setDestinationAutoRefresh(store, true, saved.revision, store.getItem(areaActions.destinationKey));
  const record = areaActions.readDestination(store);
  const expired = { ...record, downloadedAt: now - 25 * 60 * 60 * 1000 };
  areaActions.writeDestination(store, expired);
  const raw = store.getItem(areaActions.destinationKey);
  const response = await new Promise(resolve => service.onRequest({ method: 'climbSectors', destination: true }, (_error, data) => resolve(data)));
  assert.deepEqual(response, { sectors: [{ name: pack.name, count: 1 }], name: 'Region', revision: record.revision, cached: true });
  assert.equal(cleared, true);
  finishDownload([{ ...pack, name: 'Too late' }]);
  await Promise.resolve();
  assert.equal(store.getItem(areaActions.destinationKey), raw);
});

test('destination refresh rejects a switched destination instead of returning it for the old request', async t => {
  const now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const store = storage();
  let finishDownload;
  const service = side(store, () => new Promise(resolve => { finishDownload = resolve; }));
  const saved = areaActions.saveDestination(store, 'Old', { lat: 37, lon: -122 }, 250, [pack], now, null);
  areaActions.setDestinationAutoRefresh(store, true, saved.revision, store.getItem(areaActions.destinationKey));
  const old = areaActions.readDestination(store);
  areaActions.writeDestination(store, { ...old, downloadedAt: now - 25 * 60 * 60 * 1000 });
  const pending = new Promise(resolve => service.onRequest({ method: 'climbSectors', destination: true }, (error, data) => resolve({ error, data })));
  areaActions.saveDestination(store, 'New', { lat: 38, lon: -121 }, 5000, [{ ...pack, name: 'New sector' }], now, old.revision);
  finishDownload([{ ...pack, name: 'Late old sector' }]);
  const response = await pending;
  assert.match(response.error.message, /changed during refresh/);
  assert.equal(areaActions.readDestination(store).name, 'New');
});

test('destination replacement confirmation is one stage, ephemeral and stale result bound', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const old = areaActions.saveDestination(store, 'Old region', { lat: 37, lon: -122 }, 250, [pack], Date.now(), null);
  const result = { ...pack, name: 'Near sector' };
  store.setItem(areaActions.resultsKey, JSON.stringify([result]));
  store.setItem(areaActions.requestKey, JSON.stringify({ input: 'Chosen region', nonce: 72, center: { lat: 37, lon: -122 }, radiusM: 1000 }));
  store.setItem('crux.areaRegionNonce', '72');
  store.setItem(areaActions.regionDownloadedAtKey, String(Date.now()));
  const render = nativePage(store);
  const click = label => { const node = render().find(n => n.props.label === label); assert.ok(node, label); node.props.onClick(); };
  click('Replace destination');
  assert.equal(render().some(n => n.props.label === 'Replace destination'), false);
  assert.equal(render().filter(n => n.props.label === 'Confirm destination replacement').length, 1);
  assert.equal(JSON.stringify(JSON.parse(store.getItem('crux.view'))).includes('resultsSnapshot'), false);
  const staleConfirm = render().find(n => n.props.label === 'Confirm destination replacement').props.onClick;
  store.setItem(areaActions.resultsKey, JSON.stringify([{ ...result, name: 'Changed' }]));
  staleConfirm();
  assert.equal(areaActions.readDestination(store).revision, old.revision);
  assert.match(store.getItem(areaActions.statusKey), /changed/i);
});

test('stale Auto refresh callbacks cannot change consent after the saved record changes', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const saved = areaActions.saveDestination(store, 'Region', { lat: 37, lon: -122 }, 1000, [pack], Date.now(), null);
  const render = nativePage(store);
  const optIn = render().find(node => node.props.label === 'Opt in to Auto refresh').props.onClick;
  optIn();
  assert.equal(areaActions.readDestination(store).autoRefresh, true);
  const turnOff = render().find(node => node.props.label === 'Turn off Auto refresh').props.onClick;
  turnOff();
  assert.equal(areaActions.readDestination(store).autoRefresh, false);
  optIn();
  assert.equal(areaActions.readDestination(store).autoRefresh, false);
  turnOff();
  assert.equal(areaActions.readDestination(store).autoRefresh, false);
  assert.ok(areaActions.readDestination(store).revision > saved.revision);
});

test('native reviewed save confirms replacements and rejects stale result callbacks', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  areaActions.importArea(store, JSON.stringify(pack));
  const render = nativePage(store);
  const click = label => { const node = render().find(n => n.props.label === label); assert.ok(node, label); node.props.onClick(); };
  click('Save reviewed routes');
  assert.equal(areaActions.readSectors(store).length, 1);
  areaActions.importArea(store, JSON.stringify({ ...pack, source: 'New source' }));
  click('Save reviewed routes');
  assert.equal(areaActions.readSector(store, pack.name).source, pack.source);
  click('Keep saved sector');
  click('Save reviewed routes'); click('Confirm sector replacement');
  assert.equal(areaActions.readSector(store, pack.name).source, 'New source');
  const stale = render().find(n => n.props.label === 'Save reviewed routes').props.onClick;
  areaActions.importArea(store, JSON.stringify({ ...pack, name: 'Changed' }));
  stale();
  assert.match(store.getItem(areaActions.statusKey), /changed/);
  assert.equal(areaActions.readSectors(store).length, 1);
  click('Clear stored areas');
  assert.equal(areaActions.readSectors(store).length, 1);
  click('Remove sector ' + pack.name);
  assert.deepEqual(areaActions.readSectors(store), []);
});

test('24 downloaded results save only through explicit Add all and paginate the sector list', async () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const packs = Array.from({ length: 24 }, (_, i) => ({ ...pack, name: 'Sector ' + i }));
  const service = side(store, async () => packs);
  areaActions.requestArea(store, 'Aggro Gully');
  await service.onSettingsChange({ key: areaActions.requestKey, newValue: store.getItem(areaActions.requestKey) });
  assert.equal(JSON.parse(store.getItem(areaActions.resultsKey)).length, 24);
  assert.deepEqual(areaActions.readSectors(store), []);
  const render = nativePage(store);
  render().find(n => n.props.label === 'Add all results').props.onClick();
  assert.equal(areaActions.readSectors(store).length, 24);
  assert.equal(render().filter(n => String(n.props.label || '').startsWith('Remove sector ')).length, 5);
  const original = store.getItem(areaActions.sectorsKey);
  render().find(n => n.props.label === 'Add all results').props.onClick();
  assert.equal(store.getItem(areaActions.sectorsKey), original);
  assert.match(store.getItem(areaActions.statusKey), /already exists/);
  const badService = side(store, async () => [...packs, pack]);
  areaActions.requestArea(store, 'Too many');
  await badService.onSettingsChange({ key: areaActions.requestKey, newValue: store.getItem(areaActions.requestKey) });
  assert.equal(JSON.parse(store.getItem(areaActions.resultsKey)).length, 24);
  assert.equal(store.getItem(areaActions.sectorsKey), original);
});

test('catalogue result offers explicit region download and rejects stale result callbacks', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const result = { ...pack, source: 'OpenBeta approximate. Review required.' };
  store.setItem(areaActions.resultsKey, JSON.stringify([result]));
  store.setItem(areaActions.requestKey, JSON.stringify({ input: 'OpenBeta search', nonce: 42 }));
  store.setItem('crux.areaRegionNonce', '42');
  const render = nativePage(store), action = render().find(node => node.props.label === 'Download region');
  assert.ok(action);
  action.props.onClick();
  assert.equal(render().filter(node => ['250 m', '1 km', '5 km'].includes(node.props.label)).length, 3);
  const regionAction = render().find(node => node.props.label === '1 km');
  const before = store.getItem(areaActions.requestKey);
  store.setItem(areaActions.resultsKey, JSON.stringify([{ ...result, name: 'Changed' }]));
  regionAction.props.onClick();
  assert.equal(store.getItem(areaActions.requestKey), before);
  assert.match(store.getItem(areaActions.statusKey), /results changed/i);
  render().find(node => node.props.label === 'Details').props.onClick();
  const texts = render().filter(node => node.type === 'Text').flatMap(node => node.children);
  assert.ok(texts.includes('Choose a public crag point and radius to discover nearby areas. Catalogue coverage may be incomplete.'));
  assert.ok(texts.includes('Name searches send the name to Mountain Project and OpenBeta. HTTPS pack downloads contact the URL you provide.'));
  assert.ok(texts.includes('Approximate coordinates and grades require review. Catalogue results may use area coordinates and overall route grades. Omitted or truncated climbs are described in the source. Bouldering problems support V and Font grades. No complete route database or navigation guarantee.'));
});

test('pasted and HTTPS results cannot spoof OpenBeta provenance', () => {
  const store = storage(); store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const fake = { ...pack, source: 'OpenBeta approximate. Spoofed.' };
  areaActions.importArea(store, JSON.stringify(fake));
  assert.ok(!nativePage(store)().some(node => node.props.label === 'Download region'));
  store.setItem(areaActions.requestKey, JSON.stringify({ input: 'https://example.org/pack.json', nonce: 51 }));
  store.setItem('crux.areaRegionNonce', '51');
  store.setItem(areaActions.resultsKey, JSON.stringify([fake]));
  assert.ok(!nativePage(store)().some(node => node.props.label === 'Download region'));
});

test('malformed sector library has a scoped Clear even with malformed selected map and results', () => {
  for (const saved of ['{bad', '{}', '[{}]', JSON.stringify([pack, pack])]) {
    const store = storage();
    store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
    store.setItem(areaActions.sectorsKey, saved);
    store.setItem(areaActions.areaKey, '{bad');
    store.setItem(areaActions.resultsKey, '{bad');
    assert.throws(() => areaActions.readSectors(store));
    assert.throws(() => areaActions.saveSectors(store, [pack]));
    assert.equal(store.getItem(areaActions.sectorsKey), saved);
    const render = nativePage(store);
    render().find(n => n.props.label === 'Clear saved sectors').props.onClick();
    assert.equal(store.getItem(areaActions.sectorsKey), saved);
    render().find(n => n.props.label === 'Cancel clear saved sectors').props.onClick();
    assert.equal(store.getItem(areaActions.sectorsKey), saved);
    render().find(n => n.props.label === 'Clear saved sectors').props.onClick();
    render().find(n => n.props.label === 'Confirm clear saved sectors').props.onClick();
    assert.deepEqual(areaActions.readSectors(store), []);
    assert.equal(store.getItem(areaActions.areaKey), '{bad');
    assert.equal(store.getItem(areaActions.resultsKey), '{bad');
  }
});

test('saved sectors use singular route labels, short removal labels, and confirmed Clear', () => {
  const store = storage();
  const name = 'A long sector name with much more than twenty four characters';
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  areaActions.saveSectors(store, [{ ...pack, name }]);
  areaActions.selectArea(store, pack);
  const selected = store.getItem(areaActions.areaKey);
  const render = nativePage(store);
  const click = label => render().find(n => n.props.label === label).props.onClick();
  assert.ok(render().some(n => n.children.includes(`${name} · 1 route`)));
  const remove = render().find(n => String(n.props.label || '').startsWith('Remove sector '));
  assert.equal(remove.props.label, 'Remove sector ' + name.slice(0, 23) + '…');
  click('Clear saved sectors');
  assert.equal(areaActions.readSectors(store).length, 1);
  click('Cancel clear saved sectors');
  assert.equal(areaActions.readSectors(store).length, 1);
  click('Clear saved sectors'); click('Confirm clear saved sectors');
  assert.deepEqual(areaActions.readSectors(store), []);
  assert.equal(store.getItem(areaActions.areaKey), selected);
});


test('phone Hill segments totals include one shared maximum in either direction without per-hill maxima', () => {
  for (const [path, maximum, partial] of [
    [[[-122, 37, 0], [-122, 37.002, 30], [-122, 37.004, 10]], 30, false],
    [[[-122, 37, -40], [-122, 37.002, -20]], -20, false],
    [[[-122, 37, 0], [-122, 37.002, 0]], 0, false],
    [[[-122, 37, -12], [-122, 37.002]], -12, true],
  ]) {
    const h = hillsUI(path); h.click('Hill segments');
    const label = `Maximum elevation ${maximum} m${partial ? ' (partial)' : ''}`;
    assert.equal(h.text().filter(value => value === label).length, 1);
    if (partial) assert.ok(h.text().includes('No usable elevation pairs.'));
    h.click('Reverse preview'); assert.equal(h.text().filter(value => value === label).length, 1);
  }
  const unknown = hillsUI([[-122, 37], [-122, 37.002]]); unknown.click('Hill segments');
  assert.ok(unknown.text().includes('Maximum elevation unavailable'));
  assert.ok(unknown.text().includes('Elevation unavailable. No usable elevation pairs.'));
  const empty = hillsUI([]);
  assert.equal(empty.nodes().some(node => node.props.label === 'Hill segments'), false);
});

test('course daylight stays private and uses the final approach point', t => {
  t.mock.method(Date, 'now', () => Date.UTC(2026, 5, 21, 10));
  const h = hillsUI([[10,40,10], [-105,40,20]]);
  h.store.setItem = () => assert.fail('preview cannot write');
  const stale = h.callback('Daylight');
  assert.ok(!h.text().some(s => s.includes('Approach end')));
  h.click('Daylight');
  assert.ok(h.text().includes('Sunrise in 1h 32m'));
  h.click('Hide daylight'); stale();
  assert.ok(!h.text().some(s => s.includes('Approach end')));
});

test('Areas keeps climbing routes visible while map tools close and invalidate pending saves', () => {
  const store = storage();
  areaActions.selectArea(store, coursePack('Trail'));
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const ui = courseUI(store);
  const labels = () => ui.render().map(node => node.props.label);
  assert.ok(labels().includes('Edit selected routes'));
  assert.ok(!labels().includes('Save selected map as course'));
  ui.click('Maps and courses');
  ui.input('Course name', 'Draft');
  const save = ui.callback('Save selected map as course');
  ui.click('Hide maps and courses');
  assert.ok(!labels().includes('Course name'));
  assert.ok(labels().includes('Edit selected routes'));
  save();
  assert.deepEqual(areaActions.readCourses(store), []);
});

test('Areas remembers GPS opt-in, previews once and selects the exact map pin for offline sync', async () => {
  const store = storage(), ui = courseUI(store), point = { lat: 38.1234567, lon: -120.1234567 };
  const choices = [{ name: 'Slab', metres: 5, bearing: 0, externalId: 'a' },
    { name: 'Slab', metres: 50, bearing: 90, externalId: 'b' }];
  const searches = [], downloads = [], fixes = [];
  const service = side(store, undefined, {
    discoverNearbyAreas: async query => { searches.push(query); return choices; },
    downloadSelectedArea: async area => { downloads.push(area); return [pack]; }
  });
  const transfers = [];
  service.request = async req => {
    if (req.method === 'climbSaveNearby') { transfers.push(req.area); return { saved: true }; }
    fixes.push(req);
    return { point };
  };
  const change = (key = areaActions.nearbyQueryKey) => service.onSettingsChange({ key, newValue: store.getItem(key) });
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  ui.render();
  assert.equal(store.getItem(areaActions.nearbyQueryKey), undefined);
  ui.click('Use watch GPS');
  const savedView = store.getItem('crux.view');
  store.setItem('crux.view', '');
  await change();
  store.setItem('crux.view', savedView);
  assert.deepEqual(fixes, [{ method: 'climbAreaFix' }]);
  assert.deepEqual(searches, [{ center: point, radiusM: 1000 }]);
  assert.ok(!store.getItem(areaActions.nearbyResultKey).includes('38.123'));
  assert.deepEqual(downloads, []);
  const stale = ui.callback('1. Slab · 5 m');
  ui.click('250 m');
  await change();
  assert.equal(searches[1].radiusM, 250);
  assert.equal(fixes.length, 1);
  stale();
  assert.equal(store.getItem(areaActions.requestKey), undefined);
  ui.click('Show map');
  const pins = ui.render().filter(n => n.type === 'View' && n.props.onClick && n.props.style?.position === 'absolute');
  assert.equal(pins.length, 2);
  pins[1].props.onClick();
  assert.ok(ui.text().includes('2. Slab · 50 m'));
  assert.deepEqual(downloads, []);
  ui.click('Download selected area');
  await change(areaActions.requestKey);
  assert.deepEqual(downloads, [choices[1]]);
  assert.deepEqual(transfers, [pack]);
  assert.ok(ui.text().includes('Saved on phone and watch.'));
  ui.click('Download selected area');
  await change(areaActions.requestKey);
  assert.match(store.getItem(areaActions.statusKey), /already exists/);
  assert.equal(transfers.length, 1);
  assert.equal(areaActions.readSectors(store)[0].name, pack.name);
  ui.click('Show list');
  ui.click('Logbook');
  ui.render();
  assert.equal(store.getItem(areaActions.nearbyQueryKey), '');
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  ui.render();
  await change();
  assert.equal(fixes.length, 2);
  ui.click('Turn off watch GPS lookup');
  assert.equal(store.getItem(areaActions.nearbyResultKey), '');
});

test('nearby handles disconnected watches, typed coordinates and late GPS responses', async () => {
  const store = storage(), ui = courseUI(store), calls = [];
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const service = side(store, undefined, { discoverNearbyAreas: async query => { calls.push(query); return []; } });
  const change = () => service.onSettingsChange({ key: areaActions.nearbyQueryKey, newValue: store.getItem(areaActions.nearbyQueryKey) });
  ui.click('Use watch GPS');
  await change();
  assert.match(ui.text().join(' '), /Open Crux on your watch and retry/);
  let finish;
  const cancelled = [];
  service.call = req => cancelled.push(req.method);
  service.request = () => new Promise(resolve => { finish = resolve; });
  ui.click('Refresh GPS');
  const pending = change();
  ui.click('Coordinates');
  ui.input('Latitude, longitude', '37.2, -122.03');
  ui.click('Search coordinates');
  await change();
  assert.deepEqual(cancelled, ['climbCancelAreaFix']);
  finish({ point: { lat: 1, lon: 2 } });
  await pending;
  assert.deepEqual(calls, [{ center: { lat: 37.2, lon: -122.03 }, radiusM: 1000 }]);
  assert.match(ui.text().join(' '), /No nearby crags/);
  assert.ok(ui.callback('Download'));
});
