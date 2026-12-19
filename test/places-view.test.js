import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateArea, placeKinds } from '../common/areas.js';
import { validFix, rangeTo } from '../common/outdoor.js';
import { formatDistance } from '../common/navigation.js';

const source = readFileSync(new URL('../common/places-view.js', import.meta.url), 'utf8');
const route = (name, lon = 10) => ({ name, point: { lat: 40, lon }, pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.9' }] });
const area = (name = 'Local map', routes = [route('Alpine route')], places = []) => validateArea({ name, source: 'Offline test', routes, approach: [], lines: [], places, osm: true });
const point = (name, kind = 'Crag', lon = 10) => ({ name, kind, point: { lat: 40, lon } });
function harness(options = {}) {
  const records = new Map((options.sectors || []).map(pack => [pack.name, pack]));
  const calls = { list: 0, reads: [], cancelled: 0, chosen: [], fixes: 0 };
  const api = {
    listSectors() { calls.list++; return [...records.values()].map(pack => ({ name: pack.name, count: pack.routes.length })); },
    readSector(name) { calls.reads.push(name); return records.get(name) || null; }
  };
  const views = new Function('listSectors', 'readSector', 'placeKinds', 'validFix', 'rangeTo', 'formatDistance',
    source.replace(/^import .*;\n/gm, '').replace('export const placesViews', 'const placesViews') + '\nreturn placesViews;')(
      (...args) => api.listSectors(...args), (...args) => api.readSector(...args), placeKinds, validFix, rangeTo, formatDistance);
  const p = Object.assign({}, views, {
    alive: true, view: 'maps', session: null, setup: { mode: 'Outdoor', gpsEnabled: false }, gpsEnabled: false,
    mapArea: options.area === undefined ? area() : options.area, mapTarget: options.target || null,
    texts: [], buttons: [], renders: 0, fix: null,
    cancelAreaLoad() { calls.cancelled++; },
    liveFix() { calls.fixes++; return this.fix; },
    chooseMapTarget(value) {
      calls.chosen.push(value);
      this.mapTarget = value ? { ...value, point: { ...value.point } } : null;
      this.show(value ? 'map' : 'maps');
    },
    show(view) { if (this.view === 'places' && view !== 'places') this.closePlaces(); this.view = view; this.render(); },
    render() { this.renders++; this.texts = []; this.buttons = []; if (this.view === 'places') this.placesView(); },
    text(value, y, size = 24) { this.texts.push({ value, y, h: size + 14 }); },
    button(label, y, action, primary = false, x = 78, w = 324) {
      const half = Math.sqrt(240 * 240 - Math.max(Math.abs(y - 240), Math.abs(y + 52 - 240)) ** 2) - 3;
      x = Math.max(x, Math.ceil(240 - half)); w = Math.min(w, Math.floor(240 + half) - x);
      this.buttons.push({ label, y, action, primary, x, w });
    }
  });
  return { p, calls, api, records,
    click(label) { const node = p.buttons.find(button => button.label === label); assert.ok(node, label); return node.action(); },
    choose(index = 0) { const node = p.buttons.filter(button => [173, 231, 289].includes(button.y))[index]; assert.ok(node); return node.action(); },
    text() { return p.texts.map(text => text.value).join('\n'); }
  };
}
function layout(p) {
  for (const button of p.buttons) {
    assert.ok(button.y >= 0 && button.y + 52 <= 480);
    assert.ok(button.w >= button.label.length * 10, button.label + ' too narrow');
    for (const x of [button.x, button.x + button.w]) for (const y of [button.y, button.y + 52]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
    for (const text of p.texts) assert.ok(text.y + text.h <= button.y || button.y + 52 <= text.y, text.value + ' overlaps ' + button.label);
  }
  for (let i = 0; i < p.buttons.length; i++) {
    const a = p.buttons[i];
    for (const b of p.buttons.slice(i + 1)) assert.ok(a.y + 52 <= b.y || b.y + 52 <= a.y || a.x + a.w <= b.x || b.x + b.w <= a.x);
  }
  for (let i = 0; i < p.texts.length; i++) {
    const a = p.texts[i];
    for (const b of p.texts.slice(i + 1)) assert.ok(a.y + a.h <= b.y || b.y + b.h <= a.y, a.value + ' overlaps ' + b.value);
  }
}

test('opening uses real Maps flow, cancels load and preserves the temporary target and all session data', () => {
  const selected = point('Water cache', 'Water');
  const h = harness({ target: selected });
  const before = JSON.stringify(h.p.setup);
  assert.equal(h.p.openPlaces(), true);
  assert.equal(h.calls.cancelled, 1);
  assert.equal(h.p.view, 'places');
  assert.equal(h.p.mapTarget, selected);
  assert.match(h.text(), /Target · Water cache/);
  assert.deepEqual(h.calls.chosen, []);
  assert.equal(h.calls.fixes, 0);
  layout(h.p);
  h.click('Back');
  assert.equal(h.p.view, 'maps');
  assert.equal(h.p.placesPicker, null);
  assert.equal(JSON.stringify(h.p.setup), before);
});

test('map crags include named places and approximate route points and confirm a fresh target only', () => {
  const pack = area('Map', [route('Alpine route')], [point('Actual crag'), point('Parking', 'Parking')]);
  const h = harness({ area: pack });
  const before = JSON.stringify(pack);
  h.p.openPlaces(); h.click('Crags');
  assert.equal(h.p.buttons.filter(button => [173, 231, 289].includes(button.y)).length, 2);
  h.choose();
  assert.match(h.text(), /Actual crag/);
  assert.match(h.text(), /Temporary · approximate map point/);
  assert.match(h.text(), /© OpenStreetMap/);
  layout(h.p);
  h.click('Back'); h.choose(1);
  assert.match(h.text(), /Approximate route reference/);
  assert.equal(h.calls.chosen.length, 0);
  h.click('Set target');
  assert.equal(h.p.view, 'map');
  assert.deepEqual(h.calls.chosen, [point('Alpine route')]);
  assert.notEqual(h.calls.chosen[0].point, pack.routes[0].point);
  assert.equal(JSON.stringify(pack), before);
});

test('other places retain canonical kind and full name and do not mix crags or routes', () => {
  const places = placeKinds.map((kind, index) => point(kind + ' location', kind, 10 + index / 1000));
  const h = harness({ area: area('Map', [route('Route')], places) });
  h.p.openPlaces(); h.click('Other places');
  assert.equal(h.p.placesPicker.rows.length, 9);
  assert.ok(h.p.placesPicker.rows.every(row => row.kind !== 'Crag'));
  h.choose(); h.click('Set target');
  assert.deepEqual(h.calls.chosen, [point('Trailhead location', 'Trailhead', 10.001)]);
});

test('saved sectors are sorted by name and read files only after explicit sector or route action', () => {
  const h = harness({ sectors: [area('Zulu'), area('Alpha', [route('First route'), route('Second route')])] });
  h.p.openPlaces(); h.click('Saved sectors');
  assert.equal(h.calls.reads.length, 0);
  assert.deepEqual(h.p.placesPicker.rows.map(row => row.name), ['Alpha', 'Zulu']);
  h.choose();
  assert.deepEqual(h.calls.reads, ['Alpha']);
  h.choose(1);
  assert.deepEqual(h.calls.reads, ['Alpha', 'Alpha']);
  assert.match(h.text(), /Crag · Alpha/);
  assert.match(h.text(), /Approximate route reference/);
  h.click('Set target');
  assert.deepEqual(h.calls.reads, ['Alpha', 'Alpha', 'Alpha']);
  assert.deepEqual(h.calls.chosen, [point('Second route')]);
});

test('prefix entry supports multiple letters, delete/reset, spaces and list browsing without a keyboard', () => {
  const h = harness({ area: area('Map', [route('Alpine route'), route('Bee ridge'), route('Other')]) });
  h.p.openPlaces(); h.click('Crags'); h.click('Filter');
  layout(h.p);
  h.click('ABCDEF'); layout(h.p); h.click('A');
  h.click('GHIJKL'); h.click('L');
  h.click('Done');
  assert.match(h.text(), /Prefix · AL/);
  assert.equal(h.p.buttons.filter(button => button.y === 173).length, 1);
  h.choose(); assert.match(h.text(), /Alpine route/); h.click('Back');
  h.click('Filter · AL'); h.click('Delete'); h.click('Done');
  assert.equal(h.p.placesPicker.filter, 'A');
  h.click('Filter · A'); h.click('Other'); h.click('Space');
  assert.equal(h.p.placesPicker.filter, 'A ');
  h.click('Reset'); h.click('Done');
  assert.equal(h.p.placesPicker.filter, '');
  assert.equal(h.p.buttons.filter(button => [173, 231, 289].includes(button.y)).length, 3);
});

test('paging covers all 54 map crags and retains numbered sector suffixes', () => {
  const routes = Array.from({ length: 30 }, (_, i) => route('Route ' + i));
  const places = Array.from({ length: 24 }, (_, i) => point('Crag ' + i));
  const h = harness({ area: area('Full map', routes, places), sectors: [area('(d) Aggro Gully (Central Oregon, Smith Rock) [1/2]'), area('(d) Aggro Gully (Central Oregon, Smith Rock) [2/2]')] });
  h.p.openPlaces(); h.click('Crags');
  const names = new Set();
  for (let i = 0; i < 18; i++) {
    h.p.buttons.filter(button => [173, 231, 289].includes(button.y)).forEach(button => names.add(button.label));
    layout(h.p); h.click('Next');
  }
  assert.equal(names.size, 54);
  h.click('Back'); h.click('Saved sectors');
  const labels = h.p.buttons.filter(button => [173, 231, 289].includes(button.y)).map(button => button.label);
  assert.ok(labels.some(label => label.endsWith('[1/2]')));
  assert.ok(labels.some(label => label.endsWith('[2/2]')));
  assert.notEqual(labels[0], labels[1]);
});

test('fresh active GPS orders by distance once while paging remains stable and never activates GPS', () => {
  const h = harness({ area: area('Map', [route('Far', 10.1), route('Near', 10.0001), route('Middle', 10.01)]) });
  h.p.session = { mode: 'Boulder', phase: 'rest', gps: { pins: [] }, selectedRoute: { untouched: true } };
  h.p.gpsEnabled = true; h.p.fix = { lat: 40, lon: 10 };
  const before = JSON.stringify(h.p.session);
  h.p.openPlaces(); h.click('Crags');
  assert.deepEqual(h.p.placesPicker.rows.map(row => row.name), ['Near', 'Middle', 'Far']);
  assert.equal(h.calls.fixes, 1);
  assert.ok(h.p.buttons.find(button => button.y === 173).label.includes('m'));
  h.p.fix = { lat: 40, lon: 10.1 }; h.p.render();
  assert.deepEqual(h.p.placesPicker.rows.map(row => row.name), ['Near', 'Middle', 'Far']);
  assert.equal(h.calls.fixes, 1);
  layout(h.p);
  h.choose(); h.click('Set target');
  assert.equal(JSON.stringify(h.p.session), before);
});

test('GPS off paused missing and invalid fixes browse offline without invented distances', () => {
  for (const mode of ['Outdoor', 'Boulder']) for (const state of ['off', 'paused', 'missing', 'invalid']) {
    const h = harness();
    h.p.session = { mode, phase: state === 'paused' ? 'paused' : 'rest' };
    h.p.gpsEnabled = state !== 'off'; h.p.fix = state === 'invalid' ? { lat: 95, lon: 10 } : state === 'missing' ? null : { lat: 40, lon: 10 };
    h.p.openPlaces(); h.click('Crags');
    assert.equal(h.p.placesPicker.fix, null);
    assert.equal(h.p.placesPicker.rows[0].metres, null);
    assert.equal(h.calls.fixes, ['off', 'paused'].includes(state) ? 0 : 1);
  }
});

test('no map or sectors and empty search provide useful bounded guidance', () => {
  const h = harness({ area: null });
  h.p.openPlaces(); h.click('Crags');
  assert.match(h.text(), /No map points · load an area/); layout(h.p);
  h.click('Filter'); h.click('STUVWX'); h.click('X'); h.click('Done');
  assert.match(h.text(), /No prefix matches/); layout(h.p);
  h.click('Back'); h.click('Saved sectors');
  assert.match(h.text(), /No saved sectors/); layout(h.p);
});

test('clear target is deliberate and rejects a replaced temporary selection', () => {
  const h = harness({ target: point('Existing') });
  h.p.openPlaces(); h.click('Clear target');
  assert.equal(h.calls.chosen.length, 0); layout(h.p);
  h.click('Back'); assert.equal(h.p.mapTarget.name, 'Existing');
  h.click('Clear target'); h.click('Clear target');
  assert.deepEqual(h.calls.chosen, [null]);
  assert.equal(h.p.view, 'maps');
  const other = harness({ target: point('Original') });
  other.p.openPlaces(); other.click('Clear target'); other.p.mapTarget = point('New target'); other.click('Clear target');
  assert.equal(other.calls.chosen.length, 0);
  assert.match(other.text(), /Saved data changed/);
});

test('membership is checked again before detail and confirm for changed map entries', () => {
  for (const moment of ['detail', 'confirm']) {
    const h = harness(); h.p.openPlaces(); h.click('Crags');
    if (moment === 'confirm') h.choose();
    h.p.mapArea.routes[0].point.lon += 0.1;
    if (moment === 'confirm') h.click('Set target'); else h.choose();
    assert.match(h.text(), /Saved data changed/);
    assert.deepEqual(h.calls.chosen, []); layout(h.p);
  }
});

test('externally replaced removed or unreadable sectors cannot produce stale targets', () => {
  for (const change of ['remove', 'replace', 'count', 'read']) {
    const pack = area('Crag');
    const h = harness({ sectors: [pack] });
    h.p.openPlaces(); h.click('Saved sectors'); h.choose(); h.choose();
    if (change === 'remove') h.records.delete('Crag');
    if (change === 'replace') h.records.set('Crag', area('Crag', [route('Moved route', 11)]));
    if (change === 'count') h.records.set('Crag', area('Crag', [route('One'), route('Two')]));
    if (change === 'read') h.api.readSector = () => { throw Error('Read failed'); };
    h.click('Set target');
    assert.deepEqual(h.calls.chosen, [], change);
    assert.match(h.text(), /Saved data changed/); layout(h.p);
  }
});

test('close only drops picker state and all stale callbacks reject lifecycle owner and screen changes', () => {
  for (const change of ['close', 'session', 'setup', 'mode', 'area', 'focus', 'destroy', 'leave', 'rerender']) {
    const h = harness(); h.p.openPlaces(); h.click('Crags'); h.choose();
    const old = h.p.buttons.find(button => button.label === 'Set target').action;
    if (change === 'close') h.p.closePlaces();
    if (change === 'session') h.p.session = { mode: 'Outdoor', phase: 'rest' };
    if (change === 'setup') h.p.setup = { ...h.p.setup };
    if (change === 'mode') h.p.setup.mode = 'Indoor';
    if (change === 'area') h.p.mapArea = area('Replaced');
    if (change === 'focus') h.p.focusLost = true;
    if (change === 'destroy') h.p.alive = false;
    if (change === 'leave') h.p.show('maps');
    if (change === 'rerender') h.p.render();
    const renders = h.p.renders;
    old(); assert.equal(h.p.renders, renders, change); assert.deepEqual(h.calls.chosen, [], change);
  }
});

test('Back traverses picker levels and preserves sector list paging and prefix', () => {
  const packs = Array.from({ length: 6 }, (_, i) => area('Sector ' + i));
  const h = harness({ sectors: packs });
  h.p.openPlaces(); h.click('Saved sectors'); h.click('Next'); h.choose();
  assert.equal(h.p.placesPicker.source, 'sectorRoutes');
  h.p.backPlaces(); assert.equal(h.p.placesPicker.source, 'sectors');
  assert.equal(h.p.placesPicker.page, 1);
  h.click('Filter'); h.click('ABCDEF'); h.p.backPlaces();
  assert.equal(h.p.placesPicker.level, 'groups');
  h.p.backPlaces(); assert.equal(h.p.placesPicker.level, 'list');
  h.p.backPlaces(); assert.equal(h.p.placesPicker.level, 'menu');
  h.p.backPlaces(); assert.equal(h.p.view, 'maps');
});

test('long original names and OSM detail credit fit without truncating the selected payload', () => {
  const name = 'North face route '.repeat(8).slice(0, 119) + 'Z';
  const h = harness({ area: area('Map', [route(name)]) });
  h.p.openPlaces(); h.click('Crags'); h.choose(); layout(h.p);
  assert.ok(h.p.texts.some(text => text.value === '© OpenStreetMap'));
  const chunks = h.p.texts.filter(text => text.y >= 80 && text.y <= 208).map(text => text.value).join('');
  assert.equal(chunks, name);
  h.click('Set target'); assert.equal(h.calls.chosen[0].name, name);
});

test('reopening invalidates old callbacks and wrong origins/modes do not open or cancel work', () => {
  const h = harness(); h.p.openPlaces();
  const old = h.p.buttons.find(button => button.label === 'Crags').action;
  h.p.backPlaces(); h.p.openPlaces();
  const renders = h.p.renders; old(); assert.equal(h.p.renders, renders);
  h.p.backPlaces(); h.p.setup.mode = 'Indoor'; assert.equal(h.p.openPlaces(), false);
  h.p.setup.mode = 'Outdoor'; h.p.view = 'home'; assert.equal(h.p.openPlaces(), false);
  assert.equal(h.calls.cancelled, 2);
});


test('failed source loads discard previous choices and do not read unrelated sector files', () => {
  const h = harness({ sectors: [area('Sector')] });
  h.p.openPlaces(); h.click('Crags');
  assert.ok(h.p.buttons.some(button => button.label.startsWith('≈ ')));
  h.click('Back');
  h.api.listSectors = () => { throw Error('Manifest unavailable'); };
  h.click('Saved sectors');
  assert.match(h.text(), /Saved data changed/);
  assert.equal(h.p.buttons.some(button => [173, 231, 289].includes(button.y)), false);
  assert.equal(h.calls.reads.length, 0);
  assert.deepEqual(h.calls.chosen, []);
  layout(h.p);
});


test('Crags deduplicates exact names and coordinates preferring places and keeps moved or differently named points', () => {
  const pack = area('Map', [route('Sun Wall'), route('Sun Wall'), route('Sun Wall', 10.01), route('Other name')],
    [point('Sun Wall'), point('Sun Wall')]);
  const h = harness({ area: pack });
  h.p.openPlaces(); h.click('Crags');
  const rows = h.p.placesPicker.rows;
  assert.equal(rows.length, 3);
  assert.equal(rows.filter(row => row.name === 'Sun Wall' && row.point.lon === 10).length, 1);
  assert.equal(rows[0].type, 'place');
  assert.ok(rows.some(row => row.name === 'Sun Wall' && row.point.lon === 10.01));
  assert.ok(rows.some(row => row.name === 'Other name' && row.point.lon === 10));
  h.choose();
  assert.doesNotMatch(h.text(), /Approximate route reference/);
  h.click('Set target');
  assert.deepEqual(h.calls.chosen, [point('Sun Wall')]);
});

test('alphabetical sector list never advertises nearest ordering or samples live GPS', () => {
  const h = harness({ sectors: [area('Zulu'), area('Alpha')] });
  h.p.session = { mode: 'Outdoor', phase: 'rest' };
  h.p.gpsEnabled = true; h.p.fix = { lat: 40, lon: 10 };
  h.p.openPlaces(); h.click('Saved sectors');
  assert.match(h.text(), /Alphabetical sectors/);
  assert.doesNotMatch(h.text(), /Nearest/);
  assert.equal(h.calls.fixes, 0);
  assert.deepEqual(h.p.placesPicker.rows.map(row => row.name), ['Alpha', 'Zulu']);
  h.choose();
  assert.match(h.text(), /Nearest/);
  h.click('Back');
  assert.match(h.text(), /Alphabetical sectors/);
  assert.doesNotMatch(h.text(), /Nearest/);
  assert.equal(h.p.placesPicker.fix, null);
});

test('optional workout foreground guard applies on open confirm and Back without requiring the method', () => {
  const h = harness();
  h.p.foreground = () => false;
  assert.equal(h.p.openPlaces(), false);
  assert.equal(h.calls.cancelled, 0);
  h.p.foreground = () => true;
  assert.equal(h.p.openPlaces(), true);
  h.click('Crags'); h.choose();
  const confirm = h.p.buttons.find(button => button.label === 'Set target').action;
  const back = h.p.buttons.find(button => button.label === 'Back').action;
  h.p.foreground = () => false;
  const renders = h.p.renders;
  confirm(); back();
  assert.equal(h.p.renders, renders);
  assert.deepEqual(h.calls.chosen, []);
  h.p.backPlaces();
  assert.equal(h.p.placesPicker, null);
  assert.equal(h.p.view, 'places');
  delete h.p.foreground; h.p.view = 'maps';
  assert.equal(h.p.openPlaces(), true);
});

test('Back from an old owner neither renders nor navigates a replacement owner', () => {
  for (const owner of ['setup', 'session']) {
    const h = harness();
    if (owner === 'session') h.p.session = { mode: 'Outdoor', phase: 'rest' };
    h.p.openPlaces(); h.click('Crags');
    const oldBack = h.p.buttons.find(button => button.label === 'Back').action;
    if (owner === 'setup') h.p.setup = { ...h.p.setup };
    else h.p.session = { mode: 'Outdoor', phase: 'rest' };
    const renders = h.p.renders;
    oldBack();
    assert.equal(h.p.renders, renders);
    h.p.backPlaces();
    assert.equal(h.p.renders, renders);
    assert.equal(h.p.view, 'places');
    assert.equal(h.p.placesPicker, null);
    assert.deepEqual(h.calls.chosen, []);
  }
  const h = harness();
  h.p.openPlaces();
  const staleBack = h.p.buttons.find(button => button.label === 'Back').action;
  h.p.backPlaces(); h.p.openPlaces();
  const picker = h.p.placesPicker;
  staleBack();
  assert.equal(h.p.placesPicker, picker);
  assert.equal(h.p.view, 'places');
});

test('all route name lengths stay complete without overlapping detail notices and OSM attribution', () => {
  const names = [18, 19, 36, 54, 72, 73, 119, 120].map(length => 'W'.repeat(length)).concat('🧗'.repeat(60));
  for (const name of names) {
    const h = harness({ area: area('Map', [route(name)]) });
    h.p.openPlaces(); h.click('Crags'); h.choose();
    layout(h.p);
    const chunks = h.p.texts.filter(text => text.y >= 80 && text.y < 224);
    assert.equal(chunks.map(text => text.value).join(''), name);
    assert.ok(chunks.every(text => Array.from(text.value).length * (text.h - 14) <= 328));
    h.p.mapArea.routes[0].point.lon = 11;
    h.click('Set target');
    assert.match(h.text(), /Saved data changed/);
    const notice = h.p.texts.find(text => text.value.includes('Saved data changed'));
    const credit = h.p.texts.find(text => text.value === '© OpenStreetMap');
    assert.ok(notice.y + notice.h <= credit.y);
    layout(h.p);
    assert.deepEqual(h.calls.chosen, []);
  }
});
