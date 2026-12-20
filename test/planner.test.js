import test from 'node:test';
import assert from 'node:assert/strict';
import { editCourse, mountPlanner } from '../.tools/planner.js';
import { validateArea } from '../common/areas.js';
const path = [[10, 40, 100], [10.001, 40, null], [10.002, 40, 120]];
const route = { name: '<img src=bad>', point: { lat: 40, lon: 10 }, pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.9' }] };
const base = () => validateArea({ name: 'Original', source: 'Original source', approach: path, routes: [route], lines: [[[10, 40], [10.001, 40]]],
  waypoints: [{ index: 0, name: 'Start', alert: true }, { index: 1, name: 'Middle', alert: false }, { index: 2, name: 'End', alert: true }] });

test('draft edits are detached and preserve routes, source, heights and stop indices', () => {
  const original = base(); const snapshot = JSON.stringify(original);
  const added = editCourse(original, 'add', [10.003, 40, null]);
  assert.equal(added.approach.length, 4); assert.deepEqual(added.approach.slice(0, 3), original.approach);
  assert.equal(added.source, original.source); assert.deepEqual(added.routes, original.routes);
  const reverse = editCourse(original, 'reverse');
  assert.deepEqual(reverse.approach, original.approach.slice().reverse());
  assert.deepEqual(reverse.waypoints.map(w => [w.index, w.name, w.alert]), [[0, 'End', true], [1, 'Middle', false], [2, 'Start', true]]);
  const back = editCourse(original, 'outBack');
  assert.deepEqual(back.approach, [path[0], path[1], path[2], path[1], path[0]]);
  assert.deepEqual(back.waypoints.map(w => [w.index, w.name]), [[0, 'Start'], [1, 'Middle'], [2, 'End'], [3, 'Middle'], [4, 'Start']]);
  assert.deepEqual(validateArea(back), back);
  const undone = editCourse(back, 'undo'); assert.equal(undone.approach.length, 4); assert.equal(undone.waypoints.length, 4);
  assert.equal(JSON.stringify(original), snapshot);
});

test('point and stop limits reject atomically; undo/clear remain safe for incomplete drafts', () => {
  const original = base();
  for (const point of [[0, 0], [10, 86], [181, 40], [NaN, 40], [10, 40, 9001], [10, 40, 10, 20]]) assert.throws(() => editCourse(original, 'add', point));
  const full = { ...original, approach: Array.from({ length: 160 }, (_, i) => [10 + i / 10000, 40, i]) };
  assert.throws(() => editCourse(full, 'add', [10, 40]), /160/);
  assert.equal(editCourse(full, 'undo').approach.length, 159);
  const eighty = { ...original, approach: full.approach.slice(0, 80), waypoints: [{ index: 79, name: 'Turnaround', alert: true }] };
  assert.equal(editCourse(eighty, 'outBack').approach.length, 159);
  assert.deepEqual(editCourse(eighty, 'outBack').waypoints, eighty.waypoints);
  assert.throws(() => editCourse({ ...eighty, approach: full.approach.slice(0, 81) }, 'outBack'), /160/);
  const named = { ...full, approach: full.approach.slice(0, 24), waypoints: Array.from({ length: 24 }, (_, index) => ({ index, name: 'Section ' + index, alert: false })) };
  assert.throws(() => editCourse(named, 'outBack'), /24 named/);
  const clear = editCourse(original, 'clear'); assert.deepEqual(clear.approach, []); assert.equal(clear.waypoints, undefined);
  assert.deepEqual(clear.routes, original.routes); assert.equal(clear.source, original.source);
  assert.deepEqual(editCourse(clear, 'undo').approach, []);
  assert.throws(() => editCourse(clear, 'outBack'), /two points/);
});

class Element {
  constructor(tag, doc) { this.tagName = tag; this.ownerDocument = doc; this.children = []; this.textContent = ''; this.value = ''; this.hidden = false; this.checked = false; this.events = new Map(); this.attributes = {}; }
  append(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(event, handler) { this.events.set(event, handler); }
  emit(event) { return this.events.get(event)?.({ target: this }); }
  set innerHTML(value) { assert.fail('Do not interpolate HTML: ' + value); }
}
const coord = (lat, lng) => ({ lat, lng, wrap() { return this; } });
function harness(area = null, failApply = false) {
  const doc = { createElement(tag) { return new Element(tag, doc); } };
  const container = new Element('section', doc);
  const calls = { maps: [], tiles: [], shapes: [], applied: [] };
  const layer = (kind, points, options = {}) => ({ kind, points, options, events: new Map(), layers: [],
    addTo(target) { target.layers.push(this); return this; },
    on(event, handler) { this.events.set(event, handler); return this; },
    bindTooltip(content) { this.tooltip = content; return this; },
    clearLayers() { this.layers = []; }
  });
  const L = {
    map(el, options) {
      const map = { el, options, layers: [], events: new Map(), center: coord(39, -98), removed: 0,
        attributionControl: { setPrefix(value) { assert.equal(value, false); } },
        getCenter() { return this.center; },
        setView(point, zoom) { this.center = coord(...point); this.zoom = zoom; return this; },
        fitBounds(points) { this.bounds = points; this.center = coord(...points[0]); return this; },
        on(event, handler) { this.events.set(event, handler); return this; },
        off(event, handler) { if (this.events.get(event) === handler) this.events.delete(event); return this; },
        removeLayer(value) { this.layers = this.layers.filter(layer => layer !== value); },
        remove() { this.removed++; this.layers = []; },
        emit(event, value) { return this.events.get(event)?.(value); }
      }; calls.maps.push(map); return map;
    },
    layerGroup() { return layer('group'); },
    polyline(points, options) { const value = layer('line', points, options); calls.shapes.push(value); return value; },
    circleMarker(point, options) { const value = layer('circle', point, options); calls.shapes.push(value); return value; },
    tileLayer(url, options) { const value = layer('tile', url, options); calls.tiles.push(value); return value; },
    marker() { assert.fail('Image markers are forbidden'); }
  };
  const cleanup = mountPlanner(container, area, value => { if (failApply) throw Error('Apply failed'); calls.applied.push(value); }, L);
  const all = (parent = container) => parent.children.flatMap(child => [child, ...all(child)]);
  const button = label => { const element = all().find(el => el.tagName === 'button' && el.textContent === label); assert.ok(element, label); return element; };
  const input = label => { const element = all().find(el => el.tagName === 'label' && el.textContent === label); assert.ok(element, label); return element.children[0]; };
  return { container, calls, cleanup, map: calls.maps[0], all, input, click: label => button(label).emit('click'),
    tap(lat, lng) { calls.maps[0].emit('click', { latlng: coord(lat, lng) }); } };
}

test('browser factory needs no global DOM/Leaflet, creates one map and applies only explicit valid drafts', () => {
  const h = harness(); assert.equal(h.calls.maps.length, 1); assert.equal(h.calls.applied.length, 0); assert.equal(h.calls.tiles.length, 0);
  h.click('Apply course'); assert.equal(h.calls.applied.length, 0);
  h.tap(40, 10); h.tap(40, 10.001);
  assert.equal(h.calls.maps.length, 1); assert.equal(h.calls.applied.length, 0);
  h.input('Course name').value = 'My course'; h.click('Apply course');
  assert.equal(h.calls.applied.length, 1); assert.equal(h.calls.applied[0].name, 'My course');
  assert.deepEqual(h.calls.applied[0].approach, [[10, 40, null], [10.001, 40, null]]);
  assert.ok(h.all().some(el => /2 \/ 160 points/.test(el.textContent)));
  assert.equal(h.map.removed, 0, 'Application owns cleanup after successful apply');
  h.cleanup(); h.cleanup(); assert.equal(h.map.removed, 1); assert.equal(h.container.children.length, 0);
});

test('existing routes, heights, named stops and source survive real validated apply and failed apply', () => {
  const original = base(), before = JSON.stringify(original), h = harness(original);
  h.click('Reverse'); h.click('Apply course');
  const result = h.calls.applied[0]; assert.equal(result.source, original.source); assert.deepEqual(result.routes, original.routes);
  assert.deepEqual(result.approach, original.approach.slice().reverse()); assert.equal(result.waypoints[0].name, 'End');
  assert.equal(JSON.stringify(original), before);
  const failed = harness(original, true); failed.click('Apply course');
  assert.equal(failed.map.removed, 0); assert.ok(failed.all().some(el => el.textContent === 'Apply failed'));
  assert.equal(JSON.stringify(original), before);
});

test('signed coordinates center independently from adding, reject invalid input and display position/distance', () => {
  const h = harness(); const lat = h.input('Latitude · signed degrees'), lon = h.input('Longitude · signed degrees');
  lat.value = '-12.5'; lon.value = '+130.25'; h.click('Center map'); assert.equal(h.map.center.lat, -12.5); assert.equal(h.map.center.lng, 130.25);
  assert.ok(h.all().some(el => el.textContent.includes('0 / 160 points')));
  h.click('Add coordinate'); assert.ok(h.all().some(el => el.textContent.includes('1 / 160 points')));
  assert.ok(h.all().some(el => el.textContent.includes('-12.500000, 130.250000')));
  lat.value = '1e2'; h.click('Add coordinate'); assert.ok(h.all().some(el => el.textContent === 'Enter signed decimal coordinates.'));
  assert.ok(h.all().some(el => el.textContent.includes('1 / 160 points')));
  h.cleanup();
});

test('clear uses inline confirmation and keeps context/routes without changing prepared pack', () => {
  const original = base(), before = JSON.stringify(original), h = harness(original);
  h.click('Clear draft'); assert.equal(h.calls.applied.length, 0); h.click('Keep draft'); h.click('Apply course'); assert.equal(h.calls.applied[0].approach.length, 3);
  h.click('Clear draft'); h.click('Confirm clear approach'); h.click('Apply course');
  assert.deepEqual(h.calls.applied[1].approach, []); assert.deepEqual(h.calls.applied[1].routes, original.routes);
  assert.equal(h.calls.applied[1].waypoints, undefined); assert.equal(JSON.stringify(original), before);
  h.cleanup(); assert.equal(h.map.removed, 1); assert.equal(h.calls.applied.length, 2);
});

test('USGS requests require explicit opt-in, use only official URL/plain attribution and stop on opt-out', () => {
  const h = harness(base());
  assert.equal(h.calls.tiles.length, 0);
  assert.ok(h.all().some(el => el.textContent.includes('precise viewed tile locations and your IP address to USGS')));
  const toggle = h.all().find(el => el.tagName === 'input' && el.type === 'checkbox');
  toggle.checked = true; toggle.emit('change');
  assert.equal(h.calls.tiles.length, 1); const tiles = h.calls.tiles[0];
  assert.equal(tiles.points, 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}');
  assert.equal(tiles.options.maxNativeZoom, 16); assert.equal(tiles.options.noWrap, true);
  assert.equal(tiles.options.attribution, 'USGS The National Map'); assert.deepEqual(tiles.options.bounds, [[18, -180], [72, -66]]);
  assert.ok(h.map.layers.includes(tiles)); toggle.checked = false; toggle.emit('change'); assert.equal(h.map.layers.includes(tiles), false);
  tiles.events.get('tileerror')();
  assert.ok(h.all().some(el => el.textContent === 'USGS tiles off. Offline drawing remains available.'));
  h.cleanup(); toggle.checked = true; toggle.emit('change'); assert.equal(h.calls.tiles.length, 1);
});


test('external cleanup removes the map and ignores late actions while visibility stays with Terrain', () => {
  const h = harness(base());
  const click = h.map.events.get('click');
  const apply = h.all().find(el => el.tagName === 'button' && el.textContent === 'Apply course');
  const toggle = h.all().find(el => el.tagName === 'input' && el.type === 'checkbox');
  toggle.checked = true; toggle.emit('change');
  h.cleanup(); h.cleanup();
  click({ latlng: coord(40, 10) }); apply.emit('click'); toggle.emit('change');
  assert.equal(h.calls.applied.length, 0); assert.equal(h.calls.tiles.length, 1);
  assert.equal(h.map.removed, 1); assert.equal(h.map.events.size, 0); assert.equal(h.map.layers.length, 0);
  assert.equal(h.container.children.length, 0); assert.equal(h.container.hidden, false);
});

test('draft summary uses singular and plural named stops', () => {
  const area = base(); area.waypoints = [area.waypoints[0]];
  const one = harness(area);
  assert.ok(one.all().some(el => el.textContent.endsWith('1 named stop')));
  one.click('Out & back');
  assert.ok(one.all().some(el => el.textContent.endsWith('2 named stops')));
  one.cleanup();
});


test('planner uses studio text controls and keeps layout overrides scoped away from Leaflet', () => {
  const h = harness(base());
  const controls = h.all().filter(el => el.tagName === 'button' || (el.tagName === 'input' && el.type !== 'checkbox'));
  assert.ok(controls.every(el => el.className.split(' ').includes('studio-control')));
  for (const label of ['Course name', 'Latitude · signed degrees', 'Longitude · signed degrees']) {
    const el = h.all().find(el => el.tagName === 'label' && el.textContent === label);
    assert.equal(el.className, 'studio-label');
  }
  const apply = h.all().find(el => el.tagName === 'button' && el.textContent === 'Apply course');
  assert.equal(apply.className, 'studio-control');
  assert.ok(h.all().filter(el => el.tagName === 'button' && el !== apply).every(el => el.className.includes('secondary')));
  assert.equal(h.all().find(el => el.tagName === 'h2').className, 'studio-heading');
  assert.ok(h.all().filter(el => el.tagName === 'p').every(el => el.className.includes('studio-copy')));
  const css = h.all().find(el => el.tagName === 'style').textContent;
  assert.ok(css.split('}').filter(Boolean).every(rule => rule.startsWith('#planner ')));
  assert.ok(css.includes('flex:1 1 140px;min-width:0;max-width:100%;box-sizing:border-box'));
  assert.ok(css.includes('overflow-wrap:anywhere'));
  assert.ok(css.includes('.planner-tile-label input{width:auto}'));
  h.cleanup();
});


test('OSM context has safe inspection, distinct styles, place bounds and credit without requests or data loss',()=>{
  const area={...base(),osm:true,lineLabels:[{index:0,kind:'Road',name:'<Road & track>'}],
    places:[{kind:'Hut',name:'<Hut>',point:{lat:40.01,lon:10.02}}]};
  const h=harness(area);assert.equal(h.calls.tiles.length,0);
  const credit=h.all().find(el=>el.tagName==='a');assert.equal(credit.textContent,'© OpenStreetMap contributors');
  assert.equal(credit.href,'https://www.openstreetmap.org/copyright');assert.ok(h.all().some(el=>el.textContent===' · ODbL · via VersaTiles'));
  const road=h.calls.shapes.find(shape=>shape.tooltip?.textContent==='Road · <Road & track>');assert.equal(road.options.color,'#e1b87e');
  const hut=h.calls.shapes.find(shape=>shape.tooltip?.textContent==='Hut · <Hut>');assert.equal(hut.kind,'circle');assert.equal(hut.options.bubblingMouseEvents,false);
  assert.ok(h.map.bounds.some(p=>p[0]===40.01&&p[1]===10.02));
  h.click('Reverse');h.click('Apply course');for(const key of ['lineLabels','places','osm','source'])assert.deepEqual(h.calls.applied[0][key],area[key]);
  h.cleanup();
  const legacy=harness(base());assert.equal(legacy.all().some(el=>el.tagName==='a'),false);legacy.cleanup();
});

test('tap to edit the nearest stop without appending geometry, then reverse or remove it', () => {
  const h = harness(base());
  h.click('Name stop'); h.tap(40, 10.0019);
  assert.equal(h.input('Stop name').value, 'End');
  h.input('Stop name').value = 'Summit'; h.input('Alert at this stop').checked = false;
  h.click('Save stop'); h.click('Reverse'); h.click('Apply course');
  assert.deepEqual(h.calls.applied[0].waypoints[0], { name: 'Summit', index: 0, alert: false });
  assert.equal(h.calls.applied[0].approach.length, 3);
  const next = harness(h.calls.applied[0]);
  next.click('Name stop'); next.tap(40, 10.002); next.click('Remove stop');
  next.click('Name stop'); next.tap(40, 10.001); next.click('Undo last');
  next.click('Save stop'); next.click('Apply course');
  assert.deepEqual(next.calls.applied[0].waypoints, [{ name: 'Middle', index: 1, alert: false }]);
});
