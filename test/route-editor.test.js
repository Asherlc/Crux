import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { routeEditor } from '../setting/route-editor.js';
import { readArea, selectArea, clearAreas, areaKey } from '../setting/areas.js';
import { validateArea, bytes } from '../common/areas.js';
import { modes } from '../common/session.js';
import { maxRoutePitches } from '../common/outdoor.js';

for (const type of ['View', 'Text', 'Button', 'TextInput']) globalThis[type] = (props, children = []) => ({ type, props, children });
const walk = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...tree.children.flatMap(walk)];
const texts = tree => walk(tree).filter(n => n.type === 'Text').map(n => n.children.join(''));
const labels = tree => walk(tree).filter(n => n.type === 'Button').map(n => n.props.label);
const fixture = () => validateArea(JSON.parse(readFileSync(new URL('../examples/demo-area.json', import.meta.url), 'utf8')));
function harness(area = fixture()) {
  routeEditor(null, null);
  const values = new Map([['crux.view', JSON.stringify({ tab: 'Areas' })]]), writes = [];
  let tree, refreshed = 0, fail = false;
  const storage = { getItem: key => values.get(key), setItem(key, value) { if (fail) throw Error('Storage unavailable'); values.set(key, value); writes.push(key); } };
  if (area) selectArea(storage, area); writes.length = 0;
  const render = () => { tree = routeEditor(storage, () => { refreshed++; render(); }); };
  const field = label => { const node = walk(tree).find(n => n.type === 'TextInput' && n.props.label.startsWith(label)); assert.ok(node, label); return node; };
  const click = label => { const node = walk(tree).find(n => n.type === 'Button' && n.props.label === label); assert.ok(node, label); node.props.onClick(); };
  render();
  return { storage, values, writes, render, field, click, input(label, value) { field(label).props.onChange(value); }, get tree() { return tree; }, get refreshed() { return refreshed; }, fail() { fail = true; } };
}
function enter(h, grades = '5.7, 5.10a/b') {
  h.input('Route name', 'Personal ridge'); h.input('Latitude', '37.75'); h.input('Longitude', '-119.58'); h.input('Pitch grades', grades);
}
function save(h) { h.click('Review route'); assert.ok(labels(h.tree).includes('Confirm selected area'), texts(h.tree).join(' ')); h.click('Confirm selected area'); }

test('collapsed launcher opens selected area and typing remains ephemeral without forced redraw', () => {
  const h = harness(); assert.deepEqual(labels(h.tree), ['Edit selected routes', 'Create personal routes']);
  h.click('Edit selected routes'); const before = h.refreshed;
  h.input('Route name', 'Typed name'); h.input('Pitch grades', 'invalid draft');
  assert.equal(h.refreshed, before); assert.deepEqual(h.writes, []);
  h.click('Review route'); assert.ok(texts(h.tree).some(t => t.includes('Pitch 1')));
  assert.equal(h.field('Route name').props.value, 'Typed name'); assert.equal(h.field('Pitch grades').props.value, 'invalid draft');
});

test('real fixture add then edit then remove preserves all terrain and unedited routes', () => {
  const area = fixture(); area.contours = [{ elevation: 1200, points: [[-119.58, 37.75], [-119.581, 37.751]] }];
  const h = harness(area); h.click('Edit selected routes'); h.click('Add route'); enter(h); save(h);
  let stored = readArea(h.storage); assert.equal(stored.routes.length, 3);
  assert.deepEqual(stored.routes.slice(0, 2), area.routes);
  for (const key of ['name', 'source', 'approach', 'lines', 'waypoints', 'contours']) assert.deepEqual(stored[key], area[key]);
  h.click('Edit selected routes'); h.click('Edit route 3'); h.input('Route name', 'Updated ridge'); h.input('Pitch grades', '5.9'); save(h);
  stored = readArea(h.storage); assert.equal(stored.routes[2].name, 'Updated ridge'); assert.equal(stored.routes[2].pitches.length, 1);
  h.click('Edit selected routes'); h.click('Edit route 3'); h.click('Review removal');
  assert.equal(readArea(h.storage).routes.length, 3); h.click('Confirm selected area'); assert.deepEqual(readArea(h.storage), area);
  assert.ok(h.writes.every(key => [areaKey, 'crux.view'].includes(key)));
});

test('explicit new pack requires area name and valid route and only writes after confirmation', () => {
  const h = harness(null); h.click('Create personal routes'); enter(h); h.click('Review route');
  assert.ok(!labels(h.tree).includes('Confirm selected area')); h.input('Area name', 'My area'); h.click('Review route');
  assert.deepEqual(h.writes, []); h.click('Confirm selected area');
  assert.deepEqual(readArea(h.storage), { name: 'My area', source: 'Personal routes', routes: [{ name: 'Personal ridge', point: { lat: 37.75, lon: -119.58 },
    pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.7' }, { discipline: 'rock', system: 'YDS', grade: '5.10a/b' }] }], approach: [], lines: [] });
});

test('rock-only editor supports mixed rock scales and explicit rock prefixes', () => {
  const h = harness(); h.click('Edit selected routes');
  assert.equal(labels(h.tree).includes('Choose discipline'), false);
  h.click('Choose grade scale');
  assert.ok(labels(h.tree).includes('Ewbank'));
  h.click('UK Trad');
  h.input('Pitch grades', ' hvs , Rock   YDS 5.10A/B '); save(h);
  const result = readArea(h.storage).routes[0].pitches;
  assert.deepEqual(result, [{ discipline: 'rock', system: 'UK Trad', grade: 'HVS' }, { discipline: 'rock', system: 'YDS', grade: '5.10a/b' }]);
  h.click('Edit selected routes'); assert.equal(h.field('Pitch grades').props.value, 'rock UK Trad HVS, rock YDS 5.10a/b');
  for (const bad of ['lead YDS 5.9', 'top-rope YDS 5.9', 'boulder V V1', 'alpine UIAA 5.9']) {
    h.input('Pitch grades', bad); h.click('Review route'); assert.ok(texts(h.tree).some(t => t.includes('Pitch 1')));
  }
});

test('editing a stored nonrock route blocks grade conversion and leaves the pack intact', () => {
  const area = fixture();
  area.routes[0].pitches = [{ discipline: 'ice', system: 'Ice', grade: 'WI3' }];
  const h = harness(area);
  h.click('Edit selected routes'); h.click('Review route');
  assert.ok(texts(h.tree).some(t => t.includes('nonrock pitches')));
  assert.deepEqual(h.writes, []);
  assert.deepEqual(readArea(h.storage).routes[0].pitches, area.routes[0].pitches);
});

test('31 and 64 pitches save through actual validator while 65 and empty middle entries preserve drafts', () => {
  assert.equal(maxRoutePitches, 64);
  for (const count of [31, 64]) {
    const h = harness(); h.click('Edit selected routes'); h.input('Pitch grades', Array(count).fill('5.7').join(', ')); save(h);
    assert.equal(readArea(h.storage).routes[0].pitches.length, count);
  }
  for (const grades of [Array(65).fill('5.7').join(','), '5.7,,5.9', '5.7\n\n5.9', '5.7,   ,5.9', ',5.7', '5.7,']) {
    const h = harness(); h.click('Edit selected routes'); h.input('Pitch grades', grades); h.click('Review route');
    assert.equal(labels(h.tree).includes('Confirm selected area'), false); assert.equal(h.field('Pitch grades').props.value, grades); assert.deepEqual(h.writes, []);
    assert.ok(texts(h.tree).some(t => t.includes('missing') || t.includes('1–64')));
  }
  const h = harness(); h.click('Edit selected routes'); h.input('Pitch grades', ' \n 5.7 \n5.9 \n '); save(h);
  assert.equal(readArea(h.storage).routes[0].pitches.length, 2);
});

test('paging gives access to routes beyond five without altering other routes', () => {
  const area = fixture(); area.routes = Array.from({ length: 12 }, (_, i) => ({ ...area.routes[0], name: `Route ${i + 1}` }));
  const h = harness(area); h.click('Edit selected routes'); assert.equal(labels(h.tree).includes('Edit route 6'), false);
  h.click('Next routes'); h.click('Next routes'); assert.ok(labels(h.tree).includes('Edit route 12'));
  h.click('Edit route 12'); h.input('Route name', 'Last edited'); save(h);
  assert.equal(readArea(h.storage).routes[11].name, 'Last edited'); assert.deepEqual(readArea(h.storage).routes.slice(0, 11), area.routes.slice(0, 11));
});

test('removal never leaves an invalid route-only pack and cancel never writes', () => {
  const area = fixture(); area.approach = []; area.lines = []; delete area.waypoints; area.routes = area.routes.slice(0, 1);
  const h = harness(area); h.click('Edit selected routes'); h.click('Review removal');
  assert.ok(texts(h.tree).some(t => t.includes('needs routes or an approach'))); assert.deepEqual(h.writes, []);
  h.input('Route name', 'Pending'); h.click('Review route'); h.click('Cancel route change'); assert.deepEqual(h.writes, []);
  assert.equal(h.field('Route name').props.value, 'Pending');
});

test('stale callbacks after tab, selection, raw map change, clear, rerender or reset cannot change drafts or write', () => {
  for (const change of ['tab', 'selection', 'raw', 'clear', 'render', 'reset']) {
    const h = harness(); h.click('Edit selected routes');
    const type = h.field('Route name').props.onChange; h.click('Review route');
    const confirm = walk(h.tree).find(n => n.type === 'Button' && n.props.label === 'Confirm selected area').props.onClick;
    if (change === 'tab') h.values.set('crux.view', JSON.stringify({ tab: 'Live' }));
    if (change === 'selection') h.values.set('crux.view', JSON.stringify({ tab: 'Areas', areaName: 'Other' }));
    if (change === 'raw') h.values.set(areaKey, JSON.stringify({ ...fixture(), source: 'Other source' }));
    if (change === 'clear') clearAreas(h.storage);
    if (change === 'render') h.render();
    if (change === 'reset') assert.equal(routeEditor(h.storage, null), null);
    const writes = h.writes.length, refreshed = h.refreshed;
    type('Stale input'); confirm(); assert.equal(h.writes.length, writes, change); assert.equal(h.refreshed, refreshed, change);
  }
});

test('typing after review invalidates confirmation without rerendering or losing corrections', () => {
  const h = harness(); h.click('Edit selected routes'); h.click('Review route');
  const confirm = walk(h.tree).find(n => n.type === 'Button' && n.props.label === 'Confirm selected area').props.onClick;
  const before = h.refreshed; h.input('Route name', 'Changed after review'); assert.equal(h.refreshed, before);
  confirm(); assert.deepEqual(h.writes, []); assert.equal(h.field('Route name').props.value, 'Changed after review');
  save(h); assert.equal(readArea(h.storage).routes[0].name, 'Changed after review');
});

test('bad coordinates, names, corrupt selection and storage failure give correction path without saving', () => {
  for (const [field, value] of [['Latitude', ''], ['Longitude', 'Infinity'], ['Latitude', '91'], ['Route name', ''], ['Route name', 'bad\u0000name']]) {
    const h = harness(); h.click('Edit selected routes'); h.input(field, value); h.click('Review route');
    assert.equal(labels(h.tree).includes('Confirm selected area'), false); assert.deepEqual(h.writes, []); assert.equal(h.field(field).props.value, value);
  }
  const corrupt = harness(); corrupt.values.set(areaKey, '{'); corrupt.render(); corrupt.click('Edit selected routes'); assert.ok(texts(corrupt.tree).length > 0); assert.deepEqual(corrupt.writes, []);
  const h = harness(); h.click('Edit selected routes'); h.input('Route name', 'Keep this draft'); h.click('Review route'); h.fail(); h.click('Confirm selected area');
  assert.equal(h.field('Route name').props.value, 'Keep this draft'); assert.ok(texts(h.tree).includes('Storage unavailable')); assert.deepEqual(h.writes, []);
});

test('selected area size and route count limits are enforced with terrain left intact', () => {
  const area = fixture(); area.routes = Array.from({ length: 30 }, (_, i) => ({ ...area.routes[0], name: `${i}` + 'x'.repeat(115) }));
  const h = harness(area); h.click('Edit selected routes'); h.click('Add route'); enter(h); h.click('Review route');
  assert.ok(texts(h.tree).some(t => t.includes('limits exceeded'))); assert.deepEqual(h.writes, []);
  let full = area;
  for (let count = 300; count <= 560; count += 10) {
    const candidate = { ...area, contours: [{ elevation: 100, points: Array.from({ length: count }, (_, i) => [10.123456789 + i / 10000000, 40.123456789]) }] };
    try { full = validateArea(candidate); } catch (_) { break; }
  }
  assert.ok(bytes(JSON.stringify(full)) > 18000);
  const packed = harness(full); packed.click('Edit selected routes'); packed.input('Pitch grades', Array(64).fill('5.10a/b').join(',')); packed.click('Review route');
  assert.ok(texts(packed.tree).some(t => t.includes('22 KB'))); assert.deepEqual(packed.writes, []); assert.deepEqual(readArea(packed.storage), full);
});


test('malformed view state gives a safe unavailable tree and cannot invoke an old save', () => {
  const h = harness(); h.click('Edit selected routes'); h.click('Review route');
  const old = walk(h.tree).find(n => n.type === 'Button' && n.props.label === 'Confirm selected area').props.onClick;
  h.values.set('crux.view', 'null'); assert.doesNotThrow(h.render); old();
  assert.deepEqual(h.writes, []); assert.ok(texts(h.tree).some(t => t.includes('unavailable')));
});


test('confirmation shows parsed route coordinates and numbered shared grades four per line', () => {
  const h = harness(null); h.click('Create personal routes'); h.input('Area name', '  Personal pack  ');
  enter(h, ' 5.7, 5.8, 5.9, 5.10A/B, 5.11+, 5.6 '); h.click('Review route');
  const lines = texts(h.tree);
  assert.ok(lines.includes('Select new personal pack · Personal pack · 1 route'));
  assert.ok(lines.includes('Route · Personal ridge'));
  assert.ok(lines.includes('Latitude 37.75 · longitude -119.58'));
  assert.ok(lines.includes('6 pitches')); assert.ok(lines.includes('rock / YDS'));
  assert.ok(lines.includes('1 · 5.7   /   2 · 5.8   /   3 · 5.9   /   4 · 5.10a/b'));
  assert.ok(lines.includes('5 · 5.11+   /   6 · 5.6'));
  h.click('Confirm selected area'); assert.equal(readArea(h.storage).name, 'Personal pack');
});

test('mixed confirmation includes scales for each pitch and single pitch uses singular copy', () => {
  const h = harness(); h.click('Edit selected routes');
  h.input('Pitch grades', 'rock UK Trad hvs, rock YDS 5.10A/B'); h.click('Review route');
  assert.ok(texts(h.tree).includes('1 · rock UK Trad HVS   /   2 · rock YDS 5.10a/b'));
  h.input('Pitch grades', '5.7'); h.click('Review route'); assert.ok(texts(h.tree).includes('1 pitch'));
});

test('supported grade list is optional and tab changes guard its stale toggle', () => {
  const h = harness(); h.click('Edit selected routes');
  assert.equal(texts(h.tree).some(t => t.startsWith('Supported YDS grades')), false);
  h.click('Show grades'); assert.ok(texts(h.tree).some(t => t.startsWith('Supported YDS grades')));
  const hide = walk(h.tree).find(n => n.type === 'Button' && n.props.label === 'Hide grades').props.onClick;
  h.values.set('crux.view', JSON.stringify({ tab: 'Live' })); const count = h.refreshed; hide(); assert.equal(h.refreshed, count);
});

test('new area name rejects blank or controlled drafts without writing', () => {
  for (const name of ['   ', 'Bad\u0000name', '\nHidden', 'Bad\u007fname']) {
    const h = harness(null); h.click('Create personal routes'); enter(h); h.input('Area name', name); h.click('Review route');
    assert.ok(texts(h.tree).includes('Area name needs 1–120 printable characters.')); assert.deepEqual(h.writes, []);
    assert.equal(h.field('Area name').props.value, name);
  }
});

test('post-review edits keep focus without redraw and stale confirmation requests review again', () => {
  const h = harness(null); h.click('Create personal routes'); h.input('Area name', 'Initial'); enter(h); h.click('Review route');
  const confirm = walk(h.tree).find(n => n.type === 'Button' && n.props.label === 'Confirm selected area').props.onClick;
  const before = h.refreshed;
  h.input('Area name', 'Changed'); h.input('Route name', 'Revised'); assert.equal(h.refreshed, before);
  confirm(); assert.ok(texts(h.tree).includes('Draft changed. Review again before saving.')); assert.deepEqual(h.writes, []);
  assert.equal(labels(h.tree).includes('Confirm selected area'), false); assert.equal(h.field('Route name').props.value, 'Revised');
  h.click('Review route'); assert.ok(texts(h.tree).includes('Route · Revised'));
  h.values.set('crux.view', JSON.stringify({ tab: 'Logbook' })); const writes = h.writes.length; h.click('Confirm selected area'); assert.equal(h.writes.length, writes);
});
