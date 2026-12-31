import { matchesMode, historyMode } from '../common/load.js';
import { daylight } from '../common/daylight.js';
import { pitchLabels, pitchRanges, pitchResult } from '../common/pitch-grades.js';
import { readImports } from '../common/import.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as areaActions from '../setting/areas.js';
import { catalogueFetch, validKayaToken, validTheCragKey } from '../common/catalogue-access.js';
import * as areas from '../common/areas.js';
import * as companion from '../common/companion.js';
import * as workouts from '../common/workouts.js';
import * as analytics from '../common/analytics.js';
import { locatedPauses } from '../common/navigation.js';
import * as gradeData from '../common/grades.js';
import { routeCatalog, validFix, rangeTo } from '../common/outdoor.js';
import { journalView } from '../setting/journal.js';
import * as sessionData from '../common/session.js';
import { sessionPerformance, trainingView } from '../setting/performance.js';
import { cropView } from '../setting/crop-view.js';
import { inProgressView, savePaused, clearPaused } from '../setting/in-progress.js';
import { compareView } from '../setting/compare.js';
import { lapsView } from '../setting/laps.js';
import { inspectorView } from '../setting/inspector.js';
import { hangProgress } from '../common/hangboard.js';

const pack = { name: 'Test crag', source: 'Test pack, approximate', routes: [{ name: 'Corner', point: { lat: 37, lon: -122 }, pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.9' }] }] };
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
}
function source(path) { return readFileSync(new URL(path, import.meta.url), 'utf8').replace(/^import .*;\n/gm, ''); }
function side(store, download, timers = {}) {
  let definition;
  const dependencies = { ...companion, ...areaActions, ...areas, routeCatalog, validFix, savePaused, clearPaused, downloadAreas: download,
    fetch: timers.fetch || (() => { throw Error('Unexpected fetch'); }), catalogueFetch, setTimeout: timers.setTimeout || setTimeout, clearTimeout: timers.clearTimeout || clearTimeout,
    discoverNearbyAreas: timers.discoverNearbyAreas, downloadSelectedArea: timers.downloadSelectedArea,
    findRoutes: timers.findRoutes, findProblems: timers.findProblems || (async () => []), BaseSideService: value => value, AppSideService: value => { definition = value; } };
  new Function(...Object.keys(dependencies), source('../app-side/index.js'))(...Object.values(dependencies));
  return Object.assign(definition, { settings: store });
}

test('climbProblems forwards only validated name or center and does not persist results', async () => {
  const store = storage(), calls = [];
  const service = side(store, undefined, { findProblems: async (...args) => { calls.push(args); return [pack]; } });
  store.setItem = () => { throw Error('Problem lookup must not write'); };
  const named = await new Promise(resolve => service.onRequest({ method: 'climbProblems', name: ' Slab ' }, (error, data) => resolve({ error, data })));
  assert.equal(named.error, null); assert.deepEqual(named.data, { problems: [pack] });
  assert.equal(calls[0].length, 2); assert.deepEqual(calls[0][0], { name: 'Slab' }); assert.equal(typeof calls[0][1], 'function');
  const center = { lat: 37, lon: -122 };
  await new Promise(resolve => service.onRequest({ method: 'climbProblems', center }, resolve));
  assert.deepEqual(calls[1][0], { center });
  for (const fields of [{}, { name: 'Slab', center }, { name: '' }, { name: 'ab' }, { name: 'x'.repeat(61) },
    { center: { lat: 91, lon: 0 } }, { center: { lat: 37, lon: -181 } }, { center: { lat: 37, lon: -122, extra: true } }]) {
    const result = await new Promise(resolve => service.onRequest({ method: 'climbProblems', ...fields }, (error, data) => resolve({ error, data })));
    assert.ok(result.error); assert.equal(result.data, undefined);
  }
  assert.equal(calls.length, 2);
});

test('Zepp route search forwards a validated name or center', async () => {
  const calls = [];
  const service = side(storage(), undefined, { findRoutes: async query => { calls.push(query); return pack.routes; } });
  const lookup = fields => new Promise(resolve => service.onRequest({ method: 'findRoutes', ...fields },
    (error, data) => resolve({ error, data })));
  assert.deepEqual((await lookup({ name: ' Slab ' })).data, { routes: pack.routes });
  assert.ok((await lookup({ center: { lat: 37, lon: -122 } })).data);
  assert.ok((await lookup({ name: 'ab' })).error);
  assert.ok((await lookup({ name: ' Slab', center: { lat: 37, lon: -122 } })).error);
  assert.ok((await lookup({})).error);
  assert.ok((await lookup({ center: { lat: 91, lon: 0 } })).error);
  assert.deepEqual(calls, [{ name: 'Slab' }, { center: { lat: 37, lon: -122 } }]);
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
  assert.equal(calls[0].length, 5);
  assert.equal(calls[0][0], 'Aggro Gully');
  assert.equal(typeof calls[0][1], 'function');
  assert.equal(calls[0][2], undefined);
  assert.equal(calls[0][3], undefined);
  assert.equal(JSON.parse(store.getItem(areaActions.resultsKey))[0].name, pack.name);
  assert.equal(areaActions.readArea(store), null);
});

test('wrapped catalogue links preserve the legacy phone result shape and separate sidecar', async () => {
  const store = storage();
  const sourceLink = { providerId: 'openbeta', externalId: 'abc', url: 'https://openbeta.io/climb/abc' };
  const details = ['OpenBeta · Wall · Description: Approach from the north.'];
  const service = side(store, async () => [{ raw: JSON.stringify(pack), links: [[sourceLink]], areaDetails: details }]);
  areaActions.requestArea(store, pack.name);
  await service.onSettingsChange({ key: areaActions.requestKey, newValue: store.getItem(areaActions.requestKey) });
  const resultJson = store.getItem(areaActions.resultsKey);
  assert.deepEqual(JSON.parse(resultJson), [{ ...pack, approach: [], lines: [] }]);
  assert.deepEqual(areaActions.readRouteLinks(store, JSON.parse(store.getItem(areaActions.requestKey)).nonce, [pack]), [[[sourceLink]]]);
  assert.deepEqual(areaActions.readAreaDetails(store, JSON.parse(store.getItem(areaActions.requestKey)).nonce, [pack]), [details]);
  assert.deepEqual(areaActions.readAreaDetails(store, -1, [pack]), []);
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
  const bookDependencies = { matchesMode, pitchLabels, pitchRanges, pitchResult, ...companion, ...analytics, validFix, hangProgress, bytes: areas.bytes, View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput') };
  const pitchGradesView = new Function(...Object.keys(bookDependencies), source('../setting/pitch-grades.js').replace(/^export /gm, '') + '\nreturn pitchGradesView;')(...Object.values(bookDependencies));
  const logbook = new Function(...Object.keys(bookDependencies), source('../setting/logbook.js').replace(/^export /gm, '') + '\nreturn {logbookView, activityDetails};')(...Object.values(bookDependencies));
  const catalogueAccess = new Function('View', 'Text', 'Button', 'TextInput', ...Object.keys(areaActions), source('../setting/catalogue-access.js').replace(/^export /gm, '') + '\nreturn { catalogueAccessView, resetCatalogueAccessDraft };')(node('View'), node('Text'), node('Button'), node('TextInput'), ...Object.values(areaActions));
  const dependencies = { ...catalogueAccess, pitchLabels, pitchRanges, pitchGradesView, ...companion, ...workouts, ...analytics, locatedPauses, pitchProfile: () => null, ...gradeData, ...areas, ...areaActions, ...logbook, compareView, lapsView, inspectorView, journalView, sessionPerformance, trainingView, cropView, inProgressView,
    AppSettingsPage: value => { definition = value; }, Section: node('Section'), View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput'), Link: node('Link') };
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

test('phone result review drills into validated nested paths and renders only verified route links', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const root = { ...pack, path: ['USA', 'Crag'] };
  const child = { ...pack, name: 'Wall', path: ['USA', 'Crag', 'Wall'] };
  const childTwo = { ...pack, name: 'Wall annex', path: ['USA', 'Crag', 'Wall'] };
  const sibling = { ...pack, name: 'Tower', path: ['USA', 'Crag', 'Tower'] };
  const results = JSON.stringify([root, child, childTwo, sibling]);
  store.setItem(areaActions.resultsKey, results);
  const cleanAreas = JSON.parse(results);
  const nonce = 123;
  store.setItem(areaActions.requestKey, JSON.stringify({ nonce, input: 'Crag' }));
  areaActions.saveRouteLinks(store, nonce, cleanAreas, [[], [[
    { providerId: 'openbeta', externalId: 'abc', url: 'https://openbeta.io/climb/abc' },
    { providerId: 'openbeta', externalId: 'spoof', url: 'https://evil.example/climb/spoof' },
  ]], [[{ providerId: 'thecrag', externalId: '42', url: 'https://www.thecrag.com/route/42/sample' }]], []]);
  const render = nativePage(store);
  const click = label => { const nodes = render(); const node = nodes.find(item => item.props.label === label); assert.ok(node, `${label}: ${nodes.map(item => item.props.label || item.children?.join(' ')).filter(Boolean).join(', ')}`); node.props.onClick(); };
  click('Areas');
  assert.equal(JSON.parse(store.getItem('crux.view')).tab, 'Areas');
  click('Details');
  assert.ok(render().some(node => node.props.label === 'Open Wall'));
  click('Open Wall');
  const links = render().filter(node => node.type === 'Link');
  assert.equal(links.length, 2);
  assert.equal(links[0].props.source, 'https://openbeta.io/climb/abc');
  assert.equal(links[1].props.source, 'https://www.thecrag.com/route/42/sample');
  click('Crag');
  assert.ok(render().some(node => node.props.label === 'Open Wall'));
  assert.ok(render().some(node => node.props.label === 'Open Tower'));
  assert.equal(areaActions.readRouteLinks(store, nonce + 1, cleanAreas).length, 0);
  assert.equal(areaActions.readRouteLinks(store, nonce, [{ ...root, source: 'changed' }, child]).length, 0);
});

test('leaf details can go up through a parent with no result and open a sibling', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const wall = { ...pack, name: 'Wall', path: ['USA', 'Crag', 'Wall'] };
  const tower = { ...pack, name: 'Tower', path: ['USA', 'Crag', 'Tower'] };
  store.setItem(areaActions.resultsKey, JSON.stringify([wall, tower]));
  const render = nativePage(store);
  const click = label => { const node = render().find(item => item.props.label === label); assert.ok(node, label); node.props.onClick(); };
  click('Areas'); click('Details');
  assert.ok(render().some(node => node.type === 'Text' && node.children.includes('Wall')));
  click('Crag');
  const parent = render();
  assert.ok(parent.some(node => node.type === 'Text' && node.children.includes('Crag')));
  assert.ok(parent.some(node => node.props.label === 'Open Tower'));
  click('Open Tower');
  assert.ok(render().some(node => node.type === 'Text' && node.children.includes('Tower')));
});

test('verified phone route links enforce Apple provider, host, path, HTTPS and external ID rules', () => {
  const good = { providerId: 'mountain-project', externalId: '42', url: 'https://www.mountainproject.com/route/42/example' };
  assert.equal(areaActions.verifiedRouteLink(good).title, 'Mountain Project');
  for (const source of [
    { ...good, url: 'http://www.mountainproject.com/route/42/example' },
    { ...good, url: 'https://evil.example/route/42/example' },
    { ...good, url: 'https://www.mountainproject.com/climb/42' },
    { ...good, url: 'https://user@www.mountainproject.com/route/42/example' },
    { ...good, url: 'https://www.mountainproject.com/route//example' },
    { ...good, url: 'https://www.mountainproject.com/route/../42' },
    { ...good, url: 'https://www.mountainproject.com/route/%2e%2e/42' },
    { ...good, externalId: '' },
    { ...good, providerId: 'unknown' },
    { providerId: 'eight-a', externalId: '21', url: 'https://www.8a.nu/crags/bouldering/usa/garden' },
    { providerId: 'eight-a', externalId: '21', url: 'https://evil.example/crags/bouldering/usa/garden/sectors/wall/routes/pebble' },
  ]) assert.equal(areaActions.verifiedRouteLink(source), null);
  assert.equal(areaActions.verifiedRouteLink({
    providerId: 'eight-a', externalId: '21',
    url: 'https://www.8a.nu/crags/bouldering/usa/garden/sectors/pebble-wall/routes/pebble'
  }).title, '8a.nu');
});

test('catalogue access settings save replace and clear secrets without echoing them', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const ui = courseUI(store);
  assert.equal(ui.render().some(node => node.props.label === 'KAYA token'), false);
  ui.click('Catalogue access');
  ui.input('KAYA token', 'kaya.token_1');
  ui.click('Save KAYA token');
  assert.equal(JSON.parse(store.getItem(areaActions.catalogueAccessKey)).kayaToken, 'kaya.token_1');
  assert.equal(ui.text().some(value => String(value).includes('kaya.token_1')), false);
  ui.click('Replace KAYA token');
  assert.equal(JSON.parse(store.getItem(areaActions.catalogueAccessKey)).kayaToken, 'kaya.token_1');
  assert.match(store.getItem(areaActions.catalogueAccessStatusKey), /Enter a KAYA token/);
  ui.input('Replacement KAYA token', 'kaya.token_2');
  ui.click('Replace KAYA token');
  assert.equal(JSON.parse(store.getItem(areaActions.catalogueAccessKey)).kayaToken, 'kaya.token_2');
  ui.input('Replacement KAYA token', 'draft.should.reset');
  ui.click('Hide Catalogue access');
  ui.click('Catalogue access');
  ui.click('Replace KAYA token');
  assert.equal(JSON.parse(store.getItem(areaActions.catalogueAccessKey)).kayaToken, 'kaya.token_2');
  ui.click('Clear KAYA token');
  assert.equal(JSON.parse(store.getItem(areaActions.catalogueAccessKey) || '{}').kayaToken, undefined);
  ui.click('Select theCrag Application API');
  ui.click('Save theCrag mode');
  assert.match(store.getItem(areaActions.catalogueAccessStatusKey), /application key/);
  ui.input('theCrag application key', 'app-key-1');
  ui.click('Save theCrag application key');
  ui.click('Select theCrag Application API');
  ui.click('Save theCrag mode');
  assert.equal(JSON.parse(store.getItem(areaActions.catalogueAccessKey)).theCragMode, 'api');
  ui.input('KAYA token', 'kaya.token_3');
  ui.click('Save KAYA token');
  assert.equal(JSON.parse(store.getItem(areaActions.catalogueAccessKey)).theCragMode, 'api');
  assert.equal(JSON.parse(store.getItem(areaActions.catalogueAccessKey)).kayaToken, 'kaya.token_3');
  ui.input('theCrag session cookie', 'session=abc');
  ui.click('Save theCrag session cookie');
  assert.equal(JSON.parse(store.getItem(areaActions.catalogueAccessKey)).theCragMode, 'api');
  ui.click('Select Both');
  ui.click('Save theCrag mode');
  assert.equal(JSON.parse(store.getItem(areaActions.catalogueAccessKey)).theCragMode, 'both');
  ui.click('Clear theCrag application key');
  assert.equal(JSON.parse(store.getItem(areaActions.catalogueAccessKey)).theCragMode, 'web');
  assert.equal(JSON.parse(store.getItem(areaActions.catalogueAccessKey)).theCragCookie, 'session=abc');
  ui.click('Clear catalogue access');
  assert.equal(store.getItem(areaActions.catalogueAccessKey), '');
});

test('catalogue secrets accept header-safe values without an arbitrary minimum length', () => {
  assert.equal(validKayaToken('a'), true);
  assert.equal(validKayaToken('bad token'), false);
  assert.equal(validTheCragKey('k'), true);
  assert.equal(validTheCragKey('logbook key'), false);
});

function courseUI(store) {
  const render = nativePage(store);
  const field = label => { const found = render().find(node => node.props.label === label); assert.ok(found, label); return found; };
  return { render, click: label => field(label).props.onClick(), input: (label, value) => field(label).props.onChange(value),
    callback: label => field(label).props.onClick, text: () => render().filter(node => node.type === 'Text').flatMap(node => node.children) };
}

const coursePack = name => ({ ...pack, name, approach: [[-122, 37, 100], [-122, 37.001, 110]],
  contours: [{ elevation: 100, points: [[-122, 37], [-122, 37.001]] }], waypoints: [{ index: 1, name: 'Summit', alert: true }] });

test('area data reset clears search and selection while retaining unrelated data and phone sectors', () => {
  const store = storage();
  store.setItem('crux.history', '[]');
  store.setItem('crux.plan', JSON.stringify({ discipline: 'lead', system: 'YDS', grade: '5.9', reps: 5, restSeconds: 10 }));
  const plan = store.getItem('crux.plan');
  store.setItem(areaActions.inputKey, 'https://private.example/secret-pack');
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas', logPage: 3, areaName: 'Private', areaSource: 'Private URL', areaResultsPage: 1, areaRoutePage: 4, areaPitchPage: 3 }));
  areaActions.selectArea(store, pack);
  store.setItem(areaActions.routeLinksKey, '{"nonce":1,"identities":[],"links":[]}');
  areaActions.clearAreas(store);
  assert.equal(store.getItem(areaActions.routeLinksKey), '');
  assert.equal(store.getItem(areaActions.inputKey), '');
  assert.equal(store.getItem(areaActions.requestKey), 'null');
  assert.equal(store.getItem('crux.history'), '[]');
  assert.equal(store.getItem('crux.plan'), plan);
  const view = JSON.parse(store.getItem('crux.view'));
  assert.equal(view.areaName, null);
  assert.equal(view.areaSource, null);
  assert.equal(view.logPage, 3);
  for (const key of ['areaResultsPage', 'areaRoutePage', 'areaPitchPage']) assert.equal(view[key], 0);
});

test('malformed Areas data reports read errors without any recovery deletion controls', () => {
  for (const [key, value] of [[areaActions.areaKey, '{bad'], [areaActions.resultsKey, '{bad'], [areaActions.sectorsKey, '[{}]']]) {
    const store = storage();
    store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
    store.setItem(key, value);
    const nodes = nativePage(store)();
    assert.ok(nodes.some(node => node.type === 'Text' && node.children.some(child => String(child).includes('could not be read'))));
    assert.ok(!nodes.some(node => /Clear|Remove|Delete/.test(String(node.props.label || ''))));
    assert.ok(!nodes.some(node => node.props.label === 'More tools'));
  }
});

test('search, import and selection start area pages at the beginning', () => {
  const store = storage();
  const dirtyView = () => store.setItem('crux.view', JSON.stringify({ tab: 'Areas', areaName: 'Old', areaSource: 'Old', areaResultsPage: 1, areaRoutePage: 2, areaPitchPage: 3 }));
  for (const action of [() => areaActions.requestArea(store, 'Aggro Gully'), () => areaActions.importArea(store, JSON.stringify(pack)), () => areaActions.selectArea(store, pack)]) {
    dirtyView(); action();
    const view = JSON.parse(store.getItem('crux.view'));
    for (const key of ['areaResultsPage', 'areaRoutePage', 'areaPitchPage']) assert.equal(view[key], 0);
    assert.notEqual(view.areaName, 'Old');
  }
});

test('Areas is search first, rejects legacy URL drafts and ignores stale More tools state', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas', moreAreaTools: true }));
  store.setItem(areaActions.inputKey, 'https://private.example/secret-pack');
  const render = nativePage(store);
  let nodes = render();
  const labels = nodes.map(node => node.props.label).filter(Boolean);
  const texts = nodes.filter(node => node.type === 'Text').flatMap(node => node.children);
  assert.ok(texts.includes('Areas'));
  assert.ok(texts.includes('Find a climbing area'));
  assert.ok(labels.indexOf('Area name') < labels.indexOf('Search'));
  assert.ok(labels.indexOf('Search') < labels.indexOf('Current Location'));
  assert.equal(labels.indexOf('Current Location'), labels.indexOf('Search') + 1);
  assert.ok(labels.includes('Catalogue access'));
  assert.ok(!labels.includes('KAYA token'));
  assert.ok(!labels.includes('Save KAYA token'));
  const indexOfText = value => nodes.findIndex(node => node.type === 'Text' && node.children.includes(value));
  assert.ok(nodes.findIndex(node => node.props.label === 'Current Location') < indexOfText('Search shares the area name with climbing catalogues.'));
  assert.ok(indexOfText('Areas') < indexOfText('Find a climbing area'));
  assert.ok(indexOfText('Find a climbing area') < indexOfText('Downloaded to phone'));
  assert.ok(indexOfText('Downloaded to phone') < indexOfText('Download to watch'));
  assert.equal(nodes.find(node => node.props.label === 'Area name').props.value, '');
  assert.equal(nodes.find(node => node.props.label === 'Search').props.color, 'primary');
  assert.ok(!labels.includes('More tools'));
  assert.ok(!labels.includes('Area pack HTTPS URL'));
  assert.ok(!labels.includes('Paste area pack JSON (offline)'));
  assert.ok(!labels.includes('Edit selected routes'));
  assert.ok(!labels.includes('Create personal routes'));
  assert.ok(!labels.includes('Clear stored areas'));
  assert.ok(!labels.includes('Clear saved sectors'));
  assert.ok(!labels.includes('Remove destination'));
  assert.ok(!nodes.some(node => node.type === 'Text' && node.children.some(value => String(value).includes('Page 1 of 1'))));
  assert.ok(!nodes.some(node => node.props.label === 'Results'));
  nodes.find(node => node.props.label === 'Search').props.onClick();
  assert.equal(store.getItem(areaActions.requestKey), undefined);
  assert.match(store.getItem(areaActions.statusKey), /area name, not a URL/);
  assert.ok(nodes.some(node => node.type === 'Text' && node.children.includes('Search shares the area name with climbing catalogues.')));
  assert.ok(nodes.some(node => node.type === 'Text' && node.children.includes('With watch GPS on, tap Current Location to share a rounded location with nearby search. No trail is recorded.')));
});

test('result Details reviews the clicked result instead of a different selected area', () => {
  const store = storage();
  areaActions.selectArea(store, { ...pack, name: 'Selected area' });
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  store.setItem(areaActions.resultsKey, JSON.stringify([{ ...pack, name: 'Result area' }]));
  const render = nativePage(store);
  render().find(node => node.props.label === 'Details').props.onClick();
  const texts = render().filter(node => node.type === 'Text').flatMap(node => node.children);
  assert.ok(texts.some(value => String(value).includes('Reviewing Result area ·')));
  assert.ok(!texts.some(value => String(value).includes('Reviewing Selected area ·')));
  assert.equal(areaActions.readArea(store).name, 'Selected area');
});

test('result downloads add sectors to the phone and confirm replacements against current results', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  store.setItem(areaActions.resultsKey, JSON.stringify([pack]));
  const render = nativePage(store);
  const click = label => {
    const node = render().find(item => item.props.label === label);
    assert.ok(node, label);
    node.props.onClick();
  };
  const staleInitialDownload = render().find(node => node.props.label === 'Download to phone').props.onClick;
  store.setItem(areaActions.resultsKey, JSON.stringify([{ ...pack, name: 'Changed before tap' }]));
  const beforeStaleTap = store.getItem('crux.view');
  staleInitialDownload();
  assert.deepEqual(areaActions.readSectors(store), []);
  assert.equal(store.getItem('crux.view'), beforeStaleTap);
  store.setItem(areaActions.resultsKey, JSON.stringify([pack]));
  click('Download to phone');
  assert.equal(areaActions.readSectors(store)[0].name, pack.name);
  const replacement = { ...pack, source: 'Updated source', routes: [{ ...pack.routes[0], name: 'Updated route' }] };
  store.setItem(areaActions.resultsKey, JSON.stringify([replacement]));
  click('Download to phone');
  assert.ok(render().some(node => node.type === 'Text' && node.children.includes(`Replace the downloaded phone sector ${pack.name}?`)));
  const confirmationView = JSON.stringify(JSON.parse(store.getItem('crux.view')));
  assert.ok(!confirmationView.includes('Corner'));
  assert.ok(!confirmationView.includes('"lat"') && !confirmationView.includes('"lon"'));
  click('Cancel');
  assert.equal(areaActions.readSector(store, pack.name).routes[0].name, pack.routes[0].name);
  click('Download to phone');
  const staleConfirm = render().find(node => node.props.label === 'Confirm replacement').props.onClick;
  store.setItem(areaActions.resultsKey, JSON.stringify([{ ...replacement, name: 'Changed result' }]));
  const staleView = store.getItem('crux.view');
  const staleStatus = store.getItem(areaActions.statusKey);
  staleConfirm();
  assert.equal(areaActions.readSector(store, pack.name).routes[0].name, pack.routes[0].name);
  assert.equal(store.getItem('crux.view'), staleView);
  assert.equal(store.getItem(areaActions.statusKey), staleStatus);
});

test('Add all results saves the batch and both result and phone sector pages remain reachable', async () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const packs = Array.from({ length: 24 }, (_, index) => ({ ...pack, name: `Sector ${index}` }));
  const service = side(store, async () => packs);
  areaActions.requestArea(store, 'Aggro Gully');
  await service.onSettingsChange({ key: areaActions.requestKey, newValue: store.getItem(areaActions.requestKey) });
  const render = nativePage(store);
  assert.deepEqual(areaActions.readSectors(store), []);
  const staleAddAll = render().find(node => node.props.label === 'Add all results').props.onClick;
  const originalResults = store.getItem(areaActions.resultsKey);
  store.setItem(areaActions.resultsKey, JSON.stringify([{ ...packs[0], name: 'Changed results' }]));
  const beforeStaleAdd = store.getItem('crux.view');
  staleAddAll();
  assert.deepEqual(areaActions.readSectors(store), []);
  assert.equal(store.getItem('crux.view'), beforeStaleAdd);
  store.setItem(areaActions.resultsKey, originalResults);
  render().find(node => node.props.label === 'Add all results').props.onClick();
  assert.equal(areaActions.readSectors(store).length, 24);
  let next = render().filter(node => node.props.label === 'Next');
  assert.equal(next.length, 2);
  next[0].props.onClick();
  assert.ok(render().some(node => node.type === 'Text' && node.children.includes('Sector 5')));
  next = render().filter(node => node.props.label === 'Next');
  assert.equal(next.length, 2);
  next[1].props.onClick();
  assert.ok(render().some(node => node.type === 'Text' && node.children.includes('Sector 5 · 1 route')));
});

test('Details paginates route and pitch lists and closes review explicitly', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const details = {
    ...pack,
    routes: Array.from({ length: 6 }, (_, routeIndex) => ({
      name: `Route ${routeIndex}`,
      point: { lat: 37 + routeIndex / 100, lon: -122 },
      pitches: Array.from({ length: 6 }, (_, pitchIndex) => ({ discipline: 'rock', system: 'YDS', grade: `5.${pitchIndex + 1}` })),
    })),
  };
  store.setItem(areaActions.resultsKey, JSON.stringify([details]));
  const render = nativePage(store);
  render().find(node => node.props.label === 'Details').props.onClick();
  assert.ok(render().some(node => node.type === 'Text' && node.children.includes('Route 0 · approximately 37.00000, -122.00000 · 6 pitch entries')));
  assert.ok(render().some(node => node.type === 'Text' && node.children.includes('Route 0 · pitch 1 · rock · YDS 5.1')));
  const next = render().filter(node => node.props.label === 'Next');
  assert.ok(next.length >= 2);
  next[0].props.onClick();
  assert.ok(render().some(node => node.type === 'Text' && node.children.includes('Route 5 · approximately 37.05000, -122.00000 · 6 pitch entries')));
  render().find(node => node.props.label === 'Close details').props.onClick();
  assert.equal(JSON.parse(store.getItem('crux.view')).areaReviewResult, false);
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
  render().find(n => n.props.label === 'Details').props.onClick();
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

test('phone sector deletion confirms exact area, preserves other data, and Cancel keeps it', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  store.setItem('crux.history', '[]');
  areaActions.selectArea(store, pack);
  const selected = store.getItem(areaActions.areaKey);
  const history = store.getItem('crux.history');
  const watch = JSON.stringify([{ name: pack.name, routes: ['watch copy'] }]);
  store.setItem('crux.watchSectors', watch);
  areaActions.saveSectors(store, [pack]);
  const render = nativePage(store);
  const click = label => {
    const node = render().find(item => item.props.label === label);
    assert.ok(node, `${label}: ${render().map(item => item.props.label || item.children?.join(' ')).filter(Boolean).join(' | ')}`);
    node.props.onClick();
  };
  click('Delete from phone');
  assert.ok(render().some(node => node.type === 'Text' && node.children.includes(`Delete ${pack.name} from phone? The downloaded watch copy stays.`)));
  const savedView = JSON.stringify(JSON.parse(store.getItem('crux.view')));
  assert.ok(!savedView.includes('Corner'));
  assert.ok(!savedView.includes('"lat"') && !savedView.includes('"lon"'));
  assert.ok(!savedView.includes('37'));
  const cancelledConfirm = render().find(node => node.props.label === 'Confirm delete').props.onClick;
  click('Cancel');
  assert.equal(areaActions.readSectors(store).length, 1);
  click('Delete from phone');
  cancelledConfirm();
  assert.equal(areaActions.readSectors(store).length, 1);
  click('Cancel');
  click('Delete from phone'); click('Confirm delete');
  assert.deepEqual(areaActions.readSectors(store), []);
  assert.equal(store.getItem(areaActions.areaKey), selected);
  assert.equal(store.getItem('crux.history'), history);
  assert.equal(store.getItem('crux.watchSectors'), watch);
  assert.match(store.getItem(areaActions.statusKey), /deleted from phone.*watch copy stays/i);
});

test('stale phone deletion cannot remove a replaced same-name sector or survive navigation', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  areaActions.saveSectors(store, [pack]);
  const render = nativePage(store);
  const click = label => {
    const node = render().find(item => item.props.label === label);
    assert.ok(node, label);
    node.props.onClick();
  };
  click('Delete from phone');
  const staleReplacement = render().find(node => node.props.label === 'Confirm delete').props.onClick;
  areaActions.removeSector(store, pack.name);
  areaActions.saveSectors(store, [{ ...pack, routes: [{ ...pack.routes[0], name: 'Replacement route' }] }]);
  const staleStatus = store.getItem(areaActions.statusKey);
  const staleView = store.getItem('crux.view');
  staleReplacement();
  assert.equal(areaActions.readSectors(store)[0].routes[0].name, 'Replacement route');
  assert.equal(store.getItem(areaActions.statusKey), staleStatus);
  assert.equal(store.getItem('crux.view'), staleView);
  click('Delete from phone');
  const staleNavigation = render().find(node => node.props.label === 'Confirm delete').props.onClick;
  click('Logbook');
  click('Areas');
  const afterNavigationView = store.getItem('crux.view');
  const afterNavigationStatus = store.getItem(areaActions.statusKey);
  staleNavigation();
  assert.equal(areaActions.readSectors(store)[0].routes[0].name, 'Replacement route');
  assert.equal(store.getItem('crux.view'), afterNavigationView);
  assert.equal(store.getItem(areaActions.statusKey), afterNavigationStatus);
});

test('phone sector deletion clamps pagination after the last row is removed', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  areaActions.saveSectors(store, Array.from({ length: 6 }, (_, index) => ({ ...pack, name: `Sector ${index}` })));
  const render = nativePage(store);
  let nodes = render();
  nodes.filter(node => node.props.label === 'Next')[0].props.onClick();
  nodes = render();
  assert.ok(nodes.some(node => node.type === 'Text' && node.children.includes('Sector 5 · 1 route')));
  const deleteLast = nodes.find(node => node.props.label === 'Delete from phone');
  deleteLast.props.onClick();
  render().find(node => node.props.label === 'Confirm delete').props.onClick();
  nodes = render();
  assert.equal(areaActions.readSectors(store).length, 5);
  assert.equal(JSON.parse(store.getItem('crux.view')).sectorPage, 0);
  assert.ok(!nodes.some(node => node.children?.some(child => String(child).includes('Page 1 of 1'))));
});

test('changing the phone sector page clears a pending deletion without stale view writes', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  areaActions.saveSectors(store, Array.from({ length: 6 }, (_, index) => ({ ...pack, name: `Sector ${index}` })));
  const render = nativePage(store);
  render().find(node => node.props.label === 'Delete from phone').props.onClick();
  const staleConfirm = render().find(node => node.props.label === 'Confirm delete').props.onClick;
  render().find(node => node.props.label === 'Next').props.onClick();
  const currentView = store.getItem('crux.view');
  const currentStatus = store.getItem(areaActions.statusKey);
  staleConfirm();
  assert.equal(areaActions.readSectors(store).length, 6);
  assert.equal(store.getItem('crux.view'), currentView);
  assert.equal(store.getItem(areaActions.statusKey), currentStatus);
  assert.ok(render().some(node => node.props.label === 'Delete from phone'));
});

test('deleting a phone sector releases a library slot without a stale confirmation reaching its replacement', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  areaActions.saveSectors(store, Array.from({ length: 24 }, (_, index) => ({ ...pack, name: `Sector ${index}` })));
  const render = nativePage(store);
  const firstDelete = render().find(node => node.props.label === 'Delete from phone');
  firstDelete.props.onClick();
  const oldConfirm = render().find(node => node.props.label === 'Confirm delete').props.onClick;
  render().find(node => node.props.label === 'Confirm delete').props.onClick();
  areaActions.saveSectors(store, [{ ...pack, name: 'Fresh sector' }]);
  oldConfirm();
  assert.equal(areaActions.readSectors(store).length, 24);
  assert.ok(areaActions.readSectors(store).some(area => area.name === 'Fresh sector'));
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
  assert.ok(texts.includes('Search shares the area name with climbing catalogues.'));
  assert.ok(texts.some(value => String(value).includes('Reviewing ')));
});

test('unverified imports and URL-tagged results cannot spoof catalogue provenance', () => {
  const store = storage(); store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const fake = { ...pack, source: 'OpenBeta approximate. Spoofed.' };
  areaActions.importArea(store, JSON.stringify(fake));
  assert.ok(!nativePage(store)().some(node => node.props.label === 'Download region'));
  store.setItem(areaActions.requestKey, JSON.stringify({ input: 'https://example.org/pack.json', nonce: 51 }));
  store.setItem('crux.areaRegionNonce', '51');
  store.setItem(areaActions.resultsKey, JSON.stringify([fake]));
  assert.ok(!nativePage(store)().some(node => node.props.label === 'Download region'));
});

test('Areas remembers GPS opt-in, previews once and selects the exact map pin for offline sync', async () => {
  const store = storage(), ui = courseUI(store), point = { lat: 38.1234567, lon: -120.1234567 };
  const choices = [{ name: 'Slab', metres: 5, bearing: 0, externalId: 'a' },
    { name: 'Slab', metres: 50, bearing: 90, externalId: 'b' }];
  const searches = [], downloads = [], fixes = [];
  const service = side(store, undefined, {
    discoverNearbyAreas: async query => { searches.push(query); return choices; },
    downloadSelectedArea: async area => { downloads.push(area); return [{ raw: JSON.stringify(pack), links: [[{ providerId: 'openbeta', externalId: 'abc', url: 'https://openbeta.io/climb/abc' }]] }]; }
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
  ui.click('Current Location');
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
  assert.deepEqual(transfers, [{ ...pack, approach: [], lines: [] }]);
  assert.equal(Object.hasOwn(transfers[0], 'raw'), false);
  assert.equal(Object.hasOwn(transfers[0], 'links'), false);
  const savedResults = JSON.parse(store.getItem(areaActions.resultsKey));
  assert.deepEqual(areaActions.readRouteLinks(store, JSON.parse(store.getItem(areaActions.requestKey)).nonce, savedResults),
    [[[{ providerId: 'openbeta', externalId: 'abc', url: 'https://openbeta.io/climb/abc' }]]]);
  assert.ok(ui.text().some(value => String(value).includes('Downloaded to phone. On watch, open Settings → Offline areas → From phone')));
  ui.click('Download selected area');
  await change(areaActions.requestKey);
  assert.match(store.getItem(areaActions.statusKey), /already exists/);
  assert.equal(transfers.length, 1);
  assert.equal(areaActions.readSectors(store)[0].name, pack.name);
  ui.click('Show list');
  ui.click('Logbook');
  ui.render();
  assert.equal(store.getItem(areaActions.nearbyQueryKey), '');
  assert.equal(store.getItem('crux.nearbyGPS'), 'false');
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  ui.render();
  await change();
  assert.equal(fixes.length, 1);
  ui.click('Current Location');
  await change();
  assert.ok(store.getItem(areaActions.nearbyResultKey));
  ui.click('Hide current location');
  assert.equal(store.getItem(areaActions.nearbyResultKey), '');
});

test('nearby handles disconnected watches and ignores a superseded GPS fix', async () => {
  const store = storage(), ui = courseUI(store), calls = [];
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  const service = side(store, undefined, { discoverNearbyAreas: async query => { calls.push(query); return []; } });
  const change = () => service.onSettingsChange({ key: areaActions.nearbyQueryKey, newValue: store.getItem(areaActions.nearbyQueryKey) });
  ui.click('Current Location');
  await change();
  assert.match(ui.text().join(' '), /Open Crux on your watch and retry/);
  const finishes = [];
  const cancelled = [];
  service.call = req => cancelled.push(req.method);
  service.request = () => new Promise(resolve => finishes.push(resolve));
  ui.click('Refresh GPS');
  const staleFix = change();
  ui.click('Refresh GPS');
  const currentFix = change();
  assert.deepEqual(cancelled, ['climbCancelAreaFix']);
  finishes[0]({ point: { lat: 1, lon: 2 } });
  finishes[1]({ point: { lat: 37.2, lon: -122.03 } });
  await Promise.all([staleFix, currentFix]);
  assert.deepEqual(calls, [{ center: { lat: 37.2, lon: -122.03 }, radiusM: 1000 }]);
  assert.match(ui.text().join(' '), /No nearby crags/);
  assert.ok(!ui.render().some(node => node.props.label === 'Download'));
});
