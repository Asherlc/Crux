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
function request(service, method) {
  let response;
  service.onRequest({ method }, (error, data) => { response = { error, data }; });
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
  const dependencies = { ...companion, ...workouts, ...analytics, ...gradeData, ...areas, ...areaActions,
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
