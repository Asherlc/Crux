import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as areaActions from '../setting/areas.js';
import * as areas from '../common/areas.js';
import * as companion from '../common/companion.js';
import * as workouts from '../common/workouts.js';
import * as analytics from '../common/analytics.js';
import * as gradeData from '../common/grades.js';
import { routeCatalog } from '../common/outdoor.js';
import { journalView, savedPinsView } from '../setting/journal.js';

const pack = { name: 'Test crag', source: 'Test pack, approximate', routes: [{ name: 'Corner', point: { lat: 37, lon: -122 }, pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.9' }] }] };
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
}
function source(path) { return readFileSync(new URL(path, import.meta.url), 'utf8').replace(/^import .*;\n/gm, ''); }
function side(store, download) {
  let definition;
  const dependencies = { ...companion, ...areaActions, ...areas, routeCatalog, downloadAreas: download,
    fetch: () => { throw Error('Unexpected fetch'); }, BaseSideService: value => value, AppSideService: value => { definition = value; } };
  new Function(...Object.keys(dependencies), source('../app-side/index.js'))(...Object.values(dependencies));
  return Object.assign(definition, { settings: store });
}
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
  assert.deepEqual(request(service, 'climbPlan').data, { plan: null });
  assert.deepEqual(request(service, 'climbRoutes').data, { routes: [] });
  assert.equal(request(service, 'unknown'), undefined);
  store.setItem(areaActions.areaKey, '{bad');
  assert.ok(request(service, 'climbArea').error);
});

test('downloads require explicit request and pass only input plus fetch', async () => {
  const store = storage();
  const calls = [];
  const service = side(store, async (...args) => { calls.push(args); return [pack]; });
  await service.onSettingsChange({ key: areaActions.inputKey, newValue: 'Aggro Gully' });
  await service.onSettingsChange({ key: areaActions.requestKey, newValue: 'null' });
  assert.equal(calls.length, 0);
  areaActions.requestArea(store, ' Aggro Gully ');
  await service.onSettingsChange({ key: areaActions.requestKey, newValue: store.getItem(areaActions.requestKey) });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].length, 2);
  assert.equal(calls[0][0], 'Aggro Gully');
  assert.equal(typeof calls[0][1], 'function');
  assert.equal(JSON.parse(store.getItem(areaActions.resultsKey))[0].name, pack.name);
  assert.equal(areaActions.readArea(store), null);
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
  const dependencies = { ...companion, ...workouts, ...analytics, ...gradeData, ...areas, ...areaActions, journalView, savedPinsView,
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
