import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { checkPoint, simplifyApproach, parseGPX, prepareGPX, editWaypoint, areaBounds, planTiles, decodeTerrarium, deriveContours, addTerrain, downloadTerrain, cropTerrain, prioritizeContours, mount } from '../.tools/terrain.js';
import { validateArea } from '../common/areas.js';
import { courseHills } from '../common/hills.js';
import { smoothElevations } from '../.tools/course-elevation.js';

const area = () => ({ name: 'Trail', source: 'User GPX', routes: [{ name: 'Ridge', point: { lat: 38, lon: -120 }, pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.7' }] }],
  approach: [[-120.01, 37.99, 1200.123], [-120, 38, null]], lines: [] });

test('approach simplification retains endpoints, coordinates and original elevations', () => {
  const points = Array.from({ length: 3000 }, (_, i) => [-120 + i / 100000, 38 + Math.sin(i / 10) / 1000, i / 10]);
  const result = simplifyApproach(points);
  assert.ok(result.length >= 2 && result.length <= 160);
  assert.deepEqual(result[0], points[0]); assert.deepEqual(result.at(-1), points.at(-1));
  assert.ok(result.every(p => points.some(original => original.every((v, i) => v === p[i]))));
  assert.deepEqual(simplifyApproach([[-120, 38], [-120.1, 38.1]]), [[-120, 38, null], [-120.1, 38.1, null]]);
  assert.throws(() => simplifyApproach(points, 1)); assert.throws(() => simplifyApproach([]));
});

test('terrain coordinates and GPX preflight reject invalid input', () => {
  for (const point of [[NaN, 38], [-120, Infinity], [-181, 38], [-120, 86], [0, 0], [-120, 38, 9001], [-120, 38, -501], ['', 38]]) assert.throws(() => checkPoint(point));
  assert.throws(() => parseGPX('<!DOCTYPE gpx><gpx/>'), /Invalid/);
  assert.throws(() => parseGPX('<!ENTITY test "x">'), /Invalid/);
  assert.throws(() => parseGPX('x'.repeat(10 * 1024 * 1024 + 1)), /oversized/);
  assert.throws(() => parseGPX('<gpx/>', null), /DOMParser/);
});

test('padded bounds cover the area and tile plans are at most nine fixed AWS URLs', () => {
  const bounds = areaBounds(area());
  assert.ok(bounds.west < -120.01 && bounds.east > -120 && bounds.south < 37.99 && bounds.north > 38);
  for (const input of [bounds, { west: -180, east: 180, south: -85, north: 85 }, { west: 179.99, east: 180, south: 84.9, north: 85 }]) {
    const plan = planTiles(input); assert.ok(plan.tiles.length >= 1 && plan.tiles.length <= 9);
    for (const tile of plan.tiles) {
      assert.ok(tile.x >= 0 && tile.y >= 0 && tile.x < 2 ** tile.z && tile.y < 2 ** tile.z);
      assert.equal(tile.url, `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${tile.z}/${tile.x}/${tile.y}.png`);
    }
  }
  for (const bounds of [{ west: NaN, east: 1, south: 0, north: 1 }, { west: 2, east: 1, south: 0, north: 1 }, { west: -181, east: 1, south: 0, north: 1 }]) assert.throws(() => planTiles(bounds));
  assert.throws(() => areaBounds({ ...area(), approach: [[179, 38], [-179, 38]] }), /date line/);
});

test('Terrarium decoding gives real metres including fractions and negative elevation', () => {
  assert.deepEqual(Array.from(decodeTerrarium(new Uint8ClampedArray([128, 0, 0, 255, 128, 100, 128, 255, 127, 255, 0, 255]))), [0, 100.5, -1]);
  assert.throws(() => decodeTerrarium([128, 0]));
  assert.throws(() => decodeTerrarium([128, 0, 0, 0]));
});

test('contours are georeferenced from a synthetic slope with no rectangle closures', () => {
  const width = 24; const height = 24;
  const values = Array.from({ length: width * height }, (_, i) => (i % width) * 10);
  const result = deriveContours(values, width, height, (x, y) => [-120 + x / 1000, 38 + y / 1000], 50);
  assert.ok(result.contours.length > 0);
  for (const c of result.contours) {
    assert.equal(c.elevation % 50, 0); assert.ok(c.points.length >= 2);
    for (const p of c.points) {
      assert.ok(p[0] > -120.000001 && p[0] < -119.976);
      assert.ok(p[1] > 38 && p[1] < 38.024);
      assert.ok(Math.abs(p[0] - (-120 + (c.elevation / 10 + 0.5) / 1000)) < 0.000002);
    }
  }
  assert.deepEqual(deriveContours(Array(24 * 24).fill(100), 24, 24, (x, y) => [x, y], 20).contours, []);
  assert.throws(() => deriveContours([NaN, 0, 0, 1], 2, 2, (x, y) => [x, y]));
  assert.throws(() => deriveContours([0, 0, 0, 1], 2, 2, (x, y) => [x, y], 0));
});

test('terrain fills only missing elevations, retains routes, discloses budgets and credits', () => {
  const contours = Array.from({ length: 80 }, (_, i) => ({ elevation: 1000 + i * 10, points: Array.from({ length: 20 }, (_, j) => [-120 + j / 1000, 38 + i / 10000]) }));
  let sampled = 0;
  const result = addTerrain(area(), { contours, interval: 20 }, () => { sampled += 1; return 1400.25; });
  assert.equal(sampled, 1); assert.equal(result.area.approach[0][2], 1200.123); assert.equal(result.area.approach[1][2], 1400.3);
  assert.deepEqual(result.area.routes, area().routes);
  assert.ok(result.area.contours.length <= 40);
  assert.ok(result.area.contours.reduce((n, c) => n + c.points.length, 0) <= 560);
  assert.equal(result.omitted, 80 - result.area.contours.length);
  assert.match(result.area.source, /Mapzen terrain via AWS/); assert.match(result.area.source, /52 contour lines omitted/);
  assert.ok(Buffer.byteLength(JSON.stringify(result.area)) <= 22 * 1024);
  assert.deepEqual(validateArea(result.area), result.area);
  assert.equal(addTerrain(area(), { contours: [], interval: 20 }, () => -10000).area.approach[1][2], null);
});

test('byte fitting removes only contours and keeps every original route', () => {
  const input = area();
  input.routes = Array.from({ length: 10 }, (_, i) => ({ ...input.routes[0], name: 'Route ' + i, pitches: Array(24).fill(input.routes[0].pitches[0]) }));
  const contours = Array.from({ length: 40 }, (_, i) => ({ elevation: i * 20, points: Array.from({ length: 14 }, (_, j) => [-120.123456 + j / 100000, 38.123456 + i / 100000]) }));
  const result = addTerrain(input, { contours, interval: 20 }, () => 1200);
  assert.deepEqual(result.area.routes, input.routes); assert.ok(result.omitted > 0);
  assert.ok(Buffer.byteLength(JSON.stringify(result.area)) <= 22 * 1024);
});

test('terrain download uses bounded provider GET and stops on explicit HTTP error', async () => {
  const calls = [];
  await assert.rejects(downloadTerrain(area(), 20, async (url, options) => { calls.push({ url, options }); return { ok: false, status: 503 }; }), /503/);
  assert.equal(calls.length, 1); assert.match(calls[0].url, /^https:\/\/s3.amazonaws.com\/elevation-tiles-prod\/terrarium\//);
  assert.deepEqual(calls[0].options, { method: 'GET', mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
});


test('a short high approach uses only cropped upper-corner relief rather than the full tile', () => {
  const z = 14; const tileX = 2730; const tileY = 6500;
  const ll = (x, y) => [(tileX + x / 256) / 2 ** z * 360 - 180,
    Math.atan(Math.sinh(Math.PI * (1 - 2 * (tileY + y / 256) / 2 ** z))) * 180 / Math.PI];
  const start = ll(220, 20); const end = ll(225, 24);
  const input = { name: 'High corner', source: 'GPX with important source conditions', routes: [],
    approach: [[...start, 7800.125], [...end, null]], lines: [] };
  const bounds = areaBounds(input); const plan = planTiles(bounds);
  assert.equal(plan.tiles.length, 1); assert.equal(plan.z, z);
  assert.equal(plan.x0, tileX); assert.equal(plan.y0, tileY);
  const values = Float32Array.from({ length: 256 * 256 }, (_, i) => 1000 + (i % 256) * 20 + (255 - Math.floor(i / 256)) * 10);
  const crop = cropTerrain(values, 256, 256, plan, bounds);
  assert.ok(crop.width < 100 && crop.height < 100);
  const generated = deriveContours(crop.values, crop.width, crop.height, crop.project, 20);
  assert.ok(generated.contours.length > 0);
  const result = addTerrain(input, generated, () => 7800);
  assert.ok(result.area.contours.length > 0);
  assert.ok(result.area.contours.every(c => c.elevation > 6500));
  assert.ok(Math.max(...result.area.contours.map(c => c.elevation)) - Math.min(...result.area.contours.map(c => c.elevation)) >= 300);
  // Only the requested box plus one pixel of border and raster rounding are used.
  const pixelLon = ll(1, 0)[0] - ll(0, 0)[0];
  const pixelLat = Math.abs(ll(0, 1)[1] - ll(0, 0)[1]);
  for (const c of result.area.contours) for (const [lon, lat] of c.points) {
    assert.ok(lon >= bounds.west - 2 * pixelLon && lon <= bounds.east + 3 * pixelLon);
    assert.ok(lat >= bounds.south - 3 * pixelLat && lat <= bounds.north + 2 * pixelLat);
  }
  assert.equal(result.area.approach[0][2], 7800.125);
  assert.ok(result.area.source.startsWith(input.source));
});

test('tiny crops retain a usable grid and correct native pixel georeferencing', () => {
  const plan = { z: 0, x0: 0, y0: 0 };
  const bounds = { west: 0.001, east: 0.002, south: 0.001, north: 0.002 };
  const values = Float32Array.from({ length: 256 * 256 }, (_, i) => i % 256);
  const crop = cropTerrain(values, 256, 256, plan, bounds);
  assert.ok(crop.width >= 3 && crop.height >= 3);
  const point = crop.project(0.5, 0.5);
  assert.ok(Number.isFinite(point[0]) && Number.isFinite(point[1]));
  assert.equal(crop.values[0], 127);
  assert.throws(() => cropTerrain([], 256, 256, plan, bounds), /mosaic/);
});

test('contour selection prefers nearby lines across the entire elevation range', () => {
  const input = area();
  const contours = [];
  for (let elevation = 1000; elevation <= 2400; elevation += 200) {
    for (let i = 0; i < 12; i += 1) contours.push({ elevation, points: [[-122 + i / 1000, 36], [-122 + i / 1000, 36.01]] });
    contours.push({ elevation, points: [[-120.005, 37.98], [-120.005, 38.01]] });
  }
  const ranked = prioritizeContours(contours, input);
  assert.equal(new Set(ranked.slice(0, 8).map(c => c.elevation)).size, 8);
  assert.ok(ranked.slice(0, 8).every(c => c.points[0][0] === -120.005));
  const result = addTerrain(input, { contours, interval: 200 }, () => 1200);
  assert.equal(result.area.contours.length, 40);
  assert.equal(new Set(result.area.contours.map(c => c.elevation)).size, 8);
  assert.equal(result.omitted, contours.length - 40);
});

test('terrain preserves full existing source conditions or explicitly reports insufficient credit space', () => {
  const input = area(); input.source = 'Original licensing and safety conditions. '.repeat(7);
  const result = addTerrain(input, { contours: [], interval: 20 }, () => 1200);
  assert.ok(result.area.source.startsWith(input.source.trim()));
  assert.match(result.area.source, /Mapzen terrain via AWS/);
  const long = { ...input, source: 'X'.repeat(500) };
  assert.throws(() => addTerrain(long, { contours: [], interval: 20 }, () => 1200), /Shorten the source explicitly/);
});


test('terrain source uses singular contour line when one line is omitted', () => {
  const contour = { elevation: 1000, points: [[-120, 38], [-120.01, 38.01]] };
  const result = addTerrain(area(), { contours: Array(41).fill(contour), interval: 20 }, () => 1200);
  assert.match(result.area.source, /1 contour line omitted/);
  assert.doesNotMatch(result.area.source, /1 contour lines/);
});

test('a newer GPX selection wins over slow reads and stale failures, and clears old output links', async () => {
  const previousDocument = globalThis.document; const previousWindow = globalThis.window; const previousParser = globalThis.DOMParser;
  const nodes = {};
  const context = Object.fromEntries(['clearRect', 'beginPath', 'lineTo', 'moveTo', 'stroke', 'arc', 'fill', 'fillText', 'fillRect'].map(name => [name, () => {}]));
  for (const name of ['gpx', 'segment', 'course-elevation', 'existing', 'name', 'interval', 'status', 'output', 'copy', 'save', 'size', 'prepare', 'terrain', 'canvas', 'waypoint-editor', 'point', 'stops', 'waypoint-name', 'waypoint-alert', 'waypoint-save', 'waypoint-remove', 'waypoint-reset', 'restore', 'draw-course', 'planner', 'planner-cancel','landmarks','osm-credit','landmark-key','hill-segments','hill-list','hill-summary','hill-detail','hill-profile']) {
    nodes[name] = { value: '', hidden: false, disabled: false, style: {}, files: [], children: [], handlers: {}, width: 900, height: 720,
      addEventListener(event, callback) { this.handlers[event] = callback; },
      setAttribute(name, value) { this[name] = value; },
      getBoundingClientRect() { return { width: 900 }; },
      removeAttribute(name) { delete this[name]; }, replaceChildren() { this.children = []; this.value = ''; },
      append(option) { this.children.push(option); if (this.children.length === 1) this.value = option.value; },
      getContext() { return context; } };
  }
  context.measureText = text => ({width:text.length*9});
  nodes.canvas.getBoundingClientRect = () => ({width:900});
  const parsed = [];
  globalThis.document = { querySelector: selector => nodes[selector === '#preview' ? 'canvas' : selector.replace('#', '')], createElement: () => ({}) };
  globalThis.window = { addEventListener() {} };
  globalThis.DOMParser = class {
    parseFromString(text) {
      parsed.push(text);
      const point = lat => ({ getAttribute: name => name === 'lat' ? String(lat) : '-120', getElementsByTagNameNS: () => [] });
      const segment = { localName: 'trkseg', getElementsByTagNameNS: () => [point(38), point(38.01)] };
      return { documentElement: { localName: 'gpx' }, getElementsByTagName: () => [], getElementsByTagNameNS: (_, name) => name === 'trkseg' ? [segment] : [] };
    }
  };
  try {
    mount(); nodes.existing.value = JSON.stringify(area()); nodes.prepare.handlers.click();
    assert.equal(nodes.save.hidden, false); assert.ok(nodes.save.href);
    let resolveOld;
    nodes.gpx.files = [{ size: 100, text: () => new Promise(resolve => { resolveOld = resolve; }) }];
    const oldRead = nodes.gpx.handlers.change();
    assert.equal(nodes.save.hidden, true); assert.equal(nodes.save.href, undefined); assert.equal(nodes.output.value, '');
    nodes.prepare.handlers.click(); assert.match(nodes.status.textContent, /finish reading/); assert.equal(nodes.save.hidden, true);
    nodes.gpx.files = [{ size: 100, text: async () => 'new file' }];
    await nodes.gpx.handlers.change();
    resolveOld('old file'); await oldRead;
    assert.deepEqual(parsed, ['new file']); assert.equal(nodes.segment.children.length, 1);
    nodes.prepare.handlers.click(); assert.equal(nodes.save.hidden, false);
    assert.deepEqual(JSON.parse(nodes.output.value).approach, [[-120, 38, null], [-120, 38.01, null]]);
    nodes.name.handlers.input(); assert.equal(nodes.save.hidden, true); assert.equal(nodes.save.href, undefined);
    let rejectOld;
    nodes.gpx.files = [{ size: 100, text: () => new Promise((_, reject) => { rejectOld = reject; }) }];
    const failedRead = nodes.gpx.handlers.change();
    nodes.gpx.files = []; await nodes.gpx.handlers.change();
    const status = nodes.status.textContent; rejectOld(new Error('stale failure')); await failedRead;
    assert.equal(nodes.status.textContent, status); assert.equal(nodes.segment.children.length, 0);
    nodes.prepare.handlers.click(); assert.deepEqual(JSON.parse(nodes.output.value).approach, area().approach);
    nodes.name.handlers.input();
  } finally {
    globalThis.document = previousDocument; globalThis.window = previousWindow; globalThis.DOMParser = previousParser;
  }
});


// Small DOM-shaped fixtures exercise the real parser traversal without a new parser dependency.
function xmlNode(localName, attributes = {}, children = [], textContent = '') {
  const node = { localName, children, textContent, getAttribute: key => attributes[key] ?? null,
    getElementsByTagNameNS(_namespace, name) {
      return this.children.flatMap(child => (child.localName === name ? [child] : []).concat(child.getElementsByTagNameNS('*', name)));
    } };
  children.forEach(child => { child.parentNode = node; });
  return node;
}
const namedPoint = (kind, lon, lat, name, elevation) => xmlNode(kind, { lon: String(lon), lat: String(lat) }, [
  ...(name === undefined ? [] : [xmlNode('name', {}, [], name)]), ...(elevation === undefined ? [] : [xmlNode('ele', {}, [], String(elevation))])
]);
function parserFor(root) {
  return class { parseFromString() { return { documentElement: root, getElementsByTagName: () => [], getElementsByTagNameNS: (_, name) => root.getElementsByTagNameNS('*', name) }; } };
}

test('GPX named vertices and nearby waypoints survive simplification with omission reasons', () => {
  const points = Array.from({ length: 3000 }, (_, i) => namedPoint('trkpt', -120+i/100000, 38,
    i === 333 ? '  Water & shade  ' : i === 1500 ? 'Summit' : undefined, i/10));
  const root = xmlNode('gpx', {}, [xmlNode('trk', {}, [xmlNode('trkseg', {}, points)]),
    namedPoint('wpt', -120+1000/100000, 38.00001, 'Camp'),
    namedPoint('wpt', -120+333/100000, 38, 'Duplicate'),
    namedPoint('wpt', -121, 38, 'Far'), namedPoint('wpt', -120, 38, 'x'.repeat(41)),
    namedPoint('wpt', -120, 38, 'bad\u007fname'), namedPoint('wpt', -120, 38, undefined),
    namedPoint('wpt', 'bad', 38, 'Malformed fix')]);
  const [segment] = parseGPX('<gpx/>', parserFor(root));
  const prepared = prepareGPX(segment);
  assert.ok(prepared.approach.length <= 160);
  assert.deepEqual(prepared.approach[0], [-120,38,0]); assert.deepEqual(prepared.approach.at(-1), [-119.97001,38,299.9]);
  assert.deepEqual(prepared.waypoints.map(w => w.name), ['Water & shade','Camp','Summit']);
  for (const stop of prepared.waypoints) assert.equal(stop.alert, false);
  assert.deepEqual(prepared.approach[prepared.waypoints[0].index], [-119.99667,38,33.3]);
  assert.deepEqual(prepared.approach[prepared.waypoints[1].index], [-119.99,38,100]);
  assert.deepEqual(prepared.approach[prepared.waypoints[2].index], [-119.985,38,150]);
  assert.equal(prepared.omitted.far,1); assert.equal(prepared.omitted.duplicate,1); assert.equal(prepared.omitted.malformed,4);
  assert.deepEqual(validateArea({name:'Test',source:'GPX',routes:[],lines:[],approach:prepared.approach,waypoints:prepared.waypoints}).waypoints, prepared.waypoints);
});

test('GPX names are segment-specific, capped and preserve original repeated-vertex indices', () => {
  const first = xmlNode('rte',{}, Array.from({length:200},(_,i) => namedPoint('rtept',-120+i/100000,38,'Stop '+i)));
  const second = xmlNode('trkseg',{},[namedPoint('trkpt',-120,38,'Second'),namedPoint('trkpt',-119.9,38)]);
  const segments = parseGPX('<gpx/>', parserFor(xmlNode('gpx',{},[second,first])));
  const route = prepareGPX(segments[1]);
  assert.equal(route.waypoints.length,24); assert.equal(route.omitted.excess,176); assert.equal(route.omitted.other,1);
  assert.ok(route.waypoints.every((s,i) => s.name === 'Stop '+i));
  const two = prepareGPX(segments[0]); assert.deepEqual(two.waypoints,[{index:0,name:'Second',alert:false}]); assert.equal(two.omitted.other,200);
  const loop = { points:[[-120,38],[-119.9,38],[-120,38]], names:[{index:2,name:'Return'}], saved:[],omitted:{malformed:0,excess:0,far:0,duplicate:0,other:0} };
  assert.deepEqual(prepareGPX(loop).waypoints,[{index:2,name:'Return',alert:false}]);
  const large = xmlNode('trkseg',{},Array(100001).fill(namedPoint('trkpt',-120,38)));
  assert.throws(() => parseGPX('<gpx/>',parserFor(xmlNode('gpx',{},[large]))), /100000/);
});

test('waypoint edits validate atomically and terrain retains every saved name and alert', () => {
  const original = area(); const before = JSON.stringify(original);
  const edited = editWaypoint(original,0,'  Water  ',true);
  assert.deepEqual(edited.waypoints,[{index:0,name:'Water',alert:true}]); assert.equal(JSON.stringify(original),before);
  const renamed = editWaypoint(edited,0,'Camp',false);
  assert.deepEqual(renamed.waypoints,[{index:0,name:'Camp',alert:false}]);
  for (const name of ['', 'x'.repeat(41), 'bad\nname']) assert.throws(() => editWaypoint(renamed,0,name,true));
  assert.throws(() => editWaypoint(renamed,2,'No vertex',false));
  assert.throws(() => editWaypoint(renamed,0,'Bad alert',1));
  const terrain = addTerrain(renamed,{contours:[],interval:20},()=>1300).area;
  assert.deepEqual(terrain.waypoints,renamed.waypoints); assert.equal(terrain.approach[0][2],1200.123);
  assert.equal(terrain.approach[1][2],1300);
  assert.equal(editWaypoint(terrain,0,null).waypoints,undefined);
  const full = { ...area(), approach: Array.from({length:25},(_,i)=>[-120+i/10000,38,null]),waypoints:Array.from({length:24},(_,index)=>({index,name:'Stop '+index,alert:false})) };
  assert.throws(() => editWaypoint(full,24,'Extra',true),/24/);
});


async function withTerrainUI(run, planner, landmarks) {
  const previous = Object.fromEntries(['document','window','DOMParser','fetch','createImageBitmap'].map(key => [key,globalThis[key]]));
  const handlers = {};
  const context = Object.fromEntries(['clearRect','beginPath','lineTo','moveTo','stroke','arc','fill','fillText','fillRect','drawImage'].map(name => [name,()=>{}]));
  context.measureText = text => ({width:text.length*9});
  const pixels = new Uint8ClampedArray(256*256*4); for(let i=0;i<pixels.length;i+=4) pixels.set([131,232,0,255],i);
  context.getImageData = () => ({ data: pixels });
  const node = () => ({ value:'',hidden:false,disabled:false,checked:false,files:[],children:[],handlers:{},style:{},className:'studio-control',width:900,height:720,
    addEventListener(event,callback){this.handlers[event]=callback;}, removeAttribute(name){delete this[name];}, setAttribute(name,value){this[name]=value;},
    replaceChildren(){this.children=[];this.value='';}, append(child){this.children.push(child);if(this.children.length===1)this.value=child.value;},
    getContext(){return context;}, getBoundingClientRect(){return {left:0,top:0,width:900,height:720};} });
  const ids=['gpx','segment','course-elevation','existing','name','interval','status','output','copy','save','size','prepare','terrain','preview','waypoint-editor','point','stops','waypoint-name','waypoint-alert','waypoint-save','waypoint-remove','waypoint-reset','restore','draw-course','planner','planner-cancel','landmarks','osm-credit','landmark-key','hill-segments','hill-list','hill-summary','hill-detail','hill-profile'];
  const nodes=Object.fromEntries(ids.map(id=>[id,node()])); nodes.interval.value='20'; nodes.name.value='My area';
  const controls=ids.filter(id=>!['status','size','preview','waypoint-editor','stops','planner','save'].includes(id)).map(id=>nodes[id]);
  globalThis.document={querySelector:selector=>nodes[selector.slice(1)],querySelectorAll:()=>controls,createElement:()=>node()};
  globalThis.window={addEventListener:(event,fn)=>{handlers[event]=fn;}};
  globalThis.DOMParser=parserFor(xmlNode('gpx',{},[xmlNode('trkseg',{},[namedPoint('trkpt',-121,39),namedPoint('trkpt',-120.99,39.01)])]));
  const response={ok:true,blob:async()=>new Blob()};
  globalThis.fetch=async()=>response;
  globalThis.createImageBitmap=async()=>({width:256,height:256,close(){}});
  try {
    mount(planner, landmarks);
    await run({nodes,click:id=>nodes[id].handlers.click(),response,context,hide:()=>handlers.pagehide?.()});
  } finally {handlers.pagehide?.(); Object.entries(previous).forEach(([key,value])=>{globalThis[key]=value;});}
}

const editableArea = () => ({name:'Local',source:'Recorded GPX',routes:[],lines:[],approach:[[-120,38,null],[-119.99995,38.00005,null],[-119.9999,38.0001,null]]});
function saveStop(nodes,name='Water',index=1) {
  nodes.point.value=index;nodes.point.handlers.change();nodes['waypoint-name'].value=name;nodes['waypoint-alert'].checked=true;
  nodes['waypoint-name'].handlers.input();nodes['waypoint-save'].handlers.click();
}

test('offline stop editor saves, renames, removes, restores and rejects invalid edits without locks', async()=>{
  await withTerrainUI(async({nodes:n,click})=>{
    n.existing.value=JSON.stringify(editableArea());await click('prepare');
    saveStop(n,'<Water & shade>');
    const saved=JSON.parse(n.output.value);assert.deepEqual(saved.waypoints,[{index:1,name:'<Water & shade>',alert:true}]);
    assert.match(n.stops.children[0].children[0].textContent, /<Water & shade>.*Point 2.*m from start.*height unavailable/);
    n['waypoint-name'].value='x'.repeat(41);n['waypoint-name'].handlers.input();await click('waypoint-save');
    assert.deepEqual(JSON.parse(n.output.value),saved);
    n.point.value=2;n.point.handlers.change();assert.equal(Number(n.point.value),1);
    await click('waypoint-reset');n.point.value=2;n.point.handlers.change();assert.equal(Number(n.point.value),2);
    n.preview.handlers.click({clientX:1,clientY:719});assert.equal(Number(n.point.value),0);
    n.existing.handlers.input();assert.equal(n.output.value,'');assert.equal(n.restore.hidden,false);
    await click('restore');assert.deepEqual(JSON.parse(n.output.value),saved);
    n.point.value=1;n.point.handlers.change();n['waypoint-name'].value='Camp';n['waypoint-alert'].checked=false;await click('waypoint-save');
    assert.deepEqual(JSON.parse(n.output.value).waypoints,[{index:1,name:'Camp',alert:false}]);
    await click('waypoint-remove');assert.equal(JSON.parse(n.output.value).waypoints,undefined);
    saveStop(n);n.gpx.files=[{size:20,text:async()=>'<gpx/>'}];await n.gpx.handlers.change();await click('prepare');
    assert.equal(JSON.parse(n.output.value).waypoints,undefined,'a new GPX path must not inherit saved stops');
  });
});

test('terrain download retains edited stops and stale results cannot overwrite newer edits',async()=>{
  await withTerrainUI(async({nodes:n,click,response})=>{
    n.existing.value=JSON.stringify(editableArea());await click('prepare');saveStop(n);
    await click('terrain');const terrain=JSON.parse(n.output.value);
    assert.deepEqual(terrain.waypoints,[{index:1,name:'Water',alert:true}]);assert.equal(terrain.approach[1][2],1000);
    let release;let first=true;
    globalThis.fetch=()=>{if(first){first=false;return new Promise(resolve=>{release=resolve;});}return Promise.resolve(response);};
    const pending=click('terrain');n['waypoint-name'].value='New name';n['waypoint-save'].handlers.click();
    release(response);await pending;
    assert.equal(JSON.parse(n.output.value).waypoints[0].name,'New name');
    const before=n.output.value;globalThis.fetch=async()=>{throw new Error('Offline');};await click('terrain');
    assert.equal(n.output.value,before);assert.match(n.status.textContent,/Offline/);assert.equal(n['waypoint-save'].disabled,false);
  });
});

test('planner optional hook mounts once, cancel preserves edited pack and late applies are ignored',async()=>{
  let calls=0,cleanup=0,apply;
  await withTerrainUI(async({nodes:n,click})=>{
    n.existing.value=JSON.stringify(editableArea());await click('prepare');saveStop(n);const before=n.output.value;
    await click('draw-course');await click('draw-course');assert.equal(calls,1);
    assert.equal(n.planner.hidden,false);assert.equal(n['waypoint-editor'].hidden,true);assert.equal(n['waypoint-save'].disabled,true);
    await click('planner-cancel');assert.equal(cleanup,1);assert.equal(n.output.value,before);
    assert.equal(n.planner.hidden,true);assert.equal(n['waypoint-editor'].hidden,false);assert.equal(n['waypoint-save'].disabled,false);
    apply({...editableArea(),name:'Late'});assert.equal(n.output.value,before);
  },(container,base,callback)=>{calls+=1;assert.equal(container.hidden,false);assert.equal(container.children.length,0);assert.equal(base.waypoints[0].name,'Water');base.waypoints[0].name='Do not mutate host';apply=callback;return()=>{cleanup+=1;};});
  await withTerrainUI(async({nodes:n,click})=>{assert.equal(n['draw-course'].disabled,true);await click('draw-course');assert.match(n.status.textContent,/unavailable/);});
});

test('planner explicit apply detaches prior GPX, retains chosen pack and rejects invalid apply safely',async()=>{
  let apply,cleanup=0;
  await withTerrainUI(async({nodes:n,click})=>{
    n.gpx.files=[{size:20,text:async()=>'<gpx/>'}];await n.gpx.handlers.change();await click('prepare');
    await click('draw-course');const before=n.output.value;
    apply({});assert.equal(n.output.value,before);assert.equal(n.planner.hidden,false);
    const next=editWaypoint(editableArea(),2,'Finish',true);next.contours=[{elevation:100,points:[[-120,38],[-119.9999,38.0001]]}];
    apply(next);assert.equal(cleanup,1);assert.deepEqual(JSON.parse(n.output.value),validateArea(next));
    assert.equal(n.planner.hidden,true);assert.equal(n.segment.children.length,0);assert.equal(n.gpx.value,'');assert.equal(n.copy.disabled,false);
    await click('prepare');assert.deepEqual(JSON.parse(n.output.value),validateArea(next),'Prepare cannot reintroduce the old GPX path');
    await click('draw-course');await click('planner-cancel');assert.equal(cleanup,2);
  },(_container,_base,callback)=>{apply=callback;return()=>{cleanup+=1;};});
});

test('planner guards pending GPX and unsaved edits and safely closes throwing or synchronous factories',async()=>{
  let calls=0,cleanup=0;
  await withTerrainUI(async({nodes:n,click})=>{
    let resolve;n.gpx.files=[{size:20,text:()=>new Promise(done=>{resolve=done;})}];const read=n.gpx.handlers.change();
    await click('draw-course');assert.equal(calls,0);assert.match(n.status.textContent,/finish/);
    resolve('<gpx/>');await read;await click('prepare');
    n['waypoint-name'].value='Unsaved';n['waypoint-name'].handlers.input();await click('draw-course');assert.equal(calls,0);
    await click('waypoint-reset');await click('draw-course');assert.equal(calls,1);await click('planner-cancel');assert.equal(cleanup,1);
  },()=>{calls+=1;return()=>{cleanup+=1;};});
  await withTerrainUI(async({nodes:n,click})=>{await click('draw-course');assert.equal(n.planner.hidden,true);assert.equal(n.prepare.disabled,false);assert.match(n.status.textContent,/Factory failed/);},()=>{throw new Error('Factory failed');});
  cleanup=0;
  await withTerrainUI(async({nodes:n,click})=>{await click('draw-course');assert.equal(n.planner.hidden,true);assert.equal(n.copy.disabled,false);assert.equal(cleanup,1);},(_container,base,apply)=>{assert.equal(base,null);apply(editableArea());return()=>{cleanup+=1;};});
});

test('terrain controls and preview styles do not globally restyle Leaflet widgets',()=>{
  const html=readFileSync(new URL('../.tools/terrain.html',import.meta.url),'utf8');
  const css=html.match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.doesNotMatch(css,/(?:^|[},])\s*(?:canvas|button|input|textarea|select|a)\s*[{,:]/);
  for(const control of html.matchAll(/<(?:input|textarea|select|button)([^>]*)>/g))assert.match(control[1],/class="[^"]*studio-control/);
  assert.match(html,/<section id="planner"[^>]*><\/section>/);
});


test('planner scrolls after mounting and restores prior control states on cancel and reopen',async()=>{
  let apply,mounted=false,cleanup=0;
  await withTerrainUI(async({nodes:n,click})=>{
    const scrolled=[];let focus=0;let network=0;
    globalThis.fetch=async()=>{network+=1;throw new Error('Unexpected network');};
    n.planner.scrollIntoView=options=>{assert.equal(mounted,true);assert.equal(n.planner.hidden,false);assert.equal(options.block,'start');scrolled.push('planner');};
    n.preview.scrollIntoView=()=>scrolled.push('preview');
    n['draw-course'].scrollIntoView=()=>scrolled.push('draw-course');
    n['draw-course'].focus=options=>{assert.equal(options.preventScroll,true);focus+=1;};
    n['planner-cancel'].focus=options=>assert.equal(options.preventScroll,true);
    n.existing.value=JSON.stringify(editableArea());await click('prepare');saveStop(n);
    const before=Object.fromEntries(Object.entries(n).map(([id,node])=>[id,node.disabled]));
    const json=n.output.value;
    for(let i=0;i<2;i+=1){
      mounted=false;await click('draw-course');assert.equal(n['planner-cancel'].hidden,false);assert.equal(n['planner-cancel'].disabled,false);
      await click('planner-cancel');assert.equal(n['planner-cancel'].hidden,true);
      assert.deepEqual(Object.fromEntries(Object.entries(n).map(([id,node])=>[id,node.disabled])),before);
      assert.equal(n.output.value,json);
    }
    assert.equal(focus,2);assert.equal(cleanup,2);
    await click('draw-course');apply(editableArea());
    assert.deepEqual(scrolled,['planner','draw-course','planner','draw-course','planner','preview']);
    assert.equal(cleanup,3);assert.equal(network,0);
  },(_container,_base,callback)=>{mounted=true;apply=callback;return()=>{cleanup+=1;};});
});

test('GPX name status reports successful inclusion and only nonzero omission reasons',async()=>{
  await withTerrainUI(async({nodes:n,click})=>{
    const path=()=>xmlNode('trkseg',{},Array.from({length:4},(_,i)=>namedPoint('trkpt',-120+i/1000,38,'Stop '+i)));
    globalThis.DOMParser=parserFor(xmlNode('gpx',{},[path()]));
    n.gpx.files=[{size:20,text:async()=>'<gpx/>'}];await n.gpx.handlers.change();await click('prepare');
    assert.match(n.status.textContent,/All 4 named stops included\./);assert.doesNotMatch(n.status.textContent,/omitted/);
    globalThis.DOMParser=parserFor(xmlNode('gpx',{},[path(),namedPoint('wpt',-121,38,'Far'),namedPoint('wpt',-120,38,'Duplicate'),namedPoint('wpt',-120,38,'x'.repeat(41))]));
    await n.gpx.handlers.change();await click('prepare');
    assert.match(n.status.textContent,/4 named stops included/);assert.match(n.status.textContent,/1 malformed or unnamed/);
    assert.match(n.status.textContent,/1 farther than 30 m/);assert.match(n.status.textContent,/1 duplicate vertex/);
    assert.doesNotMatch(n.status.textContent,/0 (?:malformed|over|farther|duplicate|on other)/);
    globalThis.DOMParser=parserFor(xmlNode('gpx',{},[xmlNode('trkseg',{},[namedPoint('trkpt',-120,38),namedPoint('trkpt',-119.99,38)])]));
    await n.gpx.handlers.change();await click('prepare');assert.match(n.status.textContent,/No named GPX stops found/);
  });
});

test('planner cancel stays near the map and terrain controls fit narrow layouts',()=>{
  const html=readFileSync(new URL('../.tools/terrain.html',import.meta.url),'utf8');
  assert.equal((html.match(/id="planner-cancel"/g)||[]).length,1);assert.doesNotMatch(html,/Cancel planner/);
  assert.match(html,/#planner-cancel\{[^}]*position:sticky/);assert.match(html,/#planner\{[^}]*scroll-margin-top:80px/);
  assert.match(html,/grid-template-columns:380px minmax\(0,1fr\)/);assert.match(html,/.legend\{[^}]*flex-wrap:wrap/);
  assert.match(html,/@media\(max-width:850px\)\{.layout\{grid-template-columns:1fr/);
});


const landmarkArea = () => ({ ...editableArea(),
  lines: [[[-120,38],[-119.9998,38.0001]], [[-120,38],[-120,38.0002]]],
  lineLabels: [{index:0,kind:'Trail',name:'<Trail & shade>'},{index:1,kind:'Road',name:'Access road'}],
  places:[{name:'<Water>',kind:'Water',point:{lat:38.00015,lon:-119.9997}}], osm:true });

test('landmarks require an explicit click and prepared pack, keep terrain separate and pass tile planner function',async()=>{
  const calls=[];
  await withTerrainUI(async({nodes:n,click})=>{
    assert.equal(calls.length,0); await click('landmarks'); assert.equal(calls.length,0); assert.match(n.status.textContent,/Prepare/);
    n.existing.value=JSON.stringify(editableArea()); await click('prepare'); saveStop(n,'Water stop');
    const before=JSON.parse(n.output.value); await click('landmarks');
    assert.equal(calls.length,1); assert.deepEqual(calls[0][0],before); assert.deepEqual(calls[0][1],areaBounds(before));
    assert.equal(calls[0][2],globalThis.fetch); assert.equal(calls[0][3],planTiles);
    const result=JSON.parse(n.output.value); assert.deepEqual(result.waypoints,before.waypoints); assert.equal(result.source,before.source);
    assert.deepEqual(result.approach,before.approach); assert.equal(n['osm-credit'].hidden,false);
    assert.deepEqual(n['landmark-key'].children.map(item=>item.textContent),['L1 · Trail · <Trail & shade>','L2 · Road · Access road','P1 · Water · <Water>']);
    assert.match(n.status.textContent,/2 lines.*1 place.*3 items omitted/);
    assert.equal(n.copy.disabled,false);
  },undefined,async(...args)=>{calls.push(args);return{area:{...args[0],...landmarkArea(),waypoints:args[0].waypoints},linesAdded:2,placesAdded:1,omitted:3};});
});

test('landmark transfer locks controls, protects stop edits, rejects stale replies and preserves pack on failure',async()=>{
  let resolve, fail=false, calls=0;
  await withTerrainUI(async({nodes:n,click})=>{
    n.existing.value=JSON.stringify(editableArea()); await click('prepare'); const original=n.output.value;
    n['waypoint-name'].value='Draft stop'; n['waypoint-name'].handlers.input(); await click('landmarks'); assert.equal(calls,0);
    await click('waypoint-reset');
    const pending=click('landmarks'); assert.equal(n.prepare.disabled,true); assert.equal(n.landmarks.disabled,true);
    await click('landmarks'); assert.equal(calls,1);
    saveStop(n,'New stop'); const edited=n.output.value;
    resolve({area:landmarkArea(),linesAdded:2,placesAdded:1,omitted:0}); await pending;
    assert.equal(n.output.value,edited); assert.notEqual(edited,original); assert.equal(n.prepare.disabled,false);
    fail=true; await click('landmarks'); assert.equal(n.output.value,edited); assert.match(n.status.textContent,/Offline landmarks/);
  },undefined,async()=>{calls++;if(fail)throw Error('Offline landmarks');return new Promise(r=>resolve=r);});
});

test('landmark fields survive stop edits, missing-height terrain fills, and bounds include place locations',async()=>{
  const area=validateArea(landmarkArea());
  const bounds=areaBounds({...area,places:[{name:'Far hut',kind:'Hut',point:{lon:-119.98,lat:38.02}}]});
  assert.ok(bounds.east>-119.98&&bounds.north>38.02);
  const filled=addTerrain(area,{contours:[],interval:20},()=>1500).area;
  for(const key of ['lineLabels','places','osm']) assert.deepEqual(filled[key],area[key]);
  await withTerrainUI(async({nodes:n,click})=>{
    n.existing.value=JSON.stringify(area);await click('prepare');saveStop(n,'Stop');
    const edited=JSON.parse(n.output.value);for(const key of ['lineLabels','places','osm'])assert.deepEqual(edited[key],area[key]);
    n.existing.value='';n.existing.handlers.input();assert.equal(n['osm-credit'].hidden,true);assert.equal(n['landmark-key'].children.length,0);
  });
});

test('trails action explains separate opt-in provider, limits and visible OSM credit',()=>{
  const html=readFileSync(new URL('../.tools/terrain.html',import.meta.url),'utf8');
  assert.match(html,/Download trails and places sends map tile locations to VersaTiles/);
  assert.match(html,/small prepared areas only/);assert.match(html,/Paths may be incomplete and are reference only/);
  assert.match(html,/id="osm-credit"[^>]*hidden/);assert.match(html,/https:\/\/www.openstreetmap.org\/copyright/);
  assert.match(html,/ODbL · via VersaTiles/);
});


test('pagehide invalidates pending landmarks without applying late data or replacing feedback',async()=>{
  let resolve;
  await withTerrainUI(async({nodes:n,click,hide})=>{
    n.existing.value=JSON.stringify(editableArea());await click('prepare');const before=n.output.value;
    const pending=click('landmarks');const message=n.status.textContent;hide();
    resolve({area:landmarkArea(),linesAdded:2,placesAdded:1,omitted:0});await pending;
    assert.equal(n.output.value,before);assert.equal(n.status.textContent,message);
  },undefined,()=>new Promise(r=>resolve=r));
});


test('real Yosemite preview omits colliding mobile labels but keeps every dot and colored full key',async()=>{
  // Keep the real QA label anchors inline so this regression stays portable.
  const fixture={"name":"Yosemite label anchors","source":"Local QA regression geometry","routes":[],"approach":[[-119.59,37.743,1200],[-119.581,37.748,1220]],"lines":[[[-119.5898562669754,37.74316395837255],[-119.58844006061554,37.74263795083266],[-119.58401890789676,37.741906755300036]],[[-119.59135,37.742339277982964],[-119.58791434764862,37.742565836604356],[-119.58368975859541,37.741906755300036]],[[-119.59135,37.74244098199249],[-119.59039270877838,37.74319789421452],[-119.58960950374603,37.743159716391204]],[[-119.58978652954102,37.74312153854822],[-119.58940029144287,37.7442371718396],[-119.5862889289856,37.74504313219603]],[[-119.58639085292816,37.744754684234806],[-119.5892608165741,37.7442583814351],[-119.58960950374603,37.74310881259619]],[[-119.58960950374603,37.743159716391204],[-119.58696484565735,37.742553110556784],[-119.58348190437825,37.741906755300036]],[[-119.57964999999999,37.748368677946345],[-119.58150386810303,37.74842382817312],[-119.58358526229858,37.747473685809695]],[[-119.58010911941528,37.74860197850819],[-119.58150386810303,37.74862318685285],[-119.58297908306122,37.747723947704884]],[[-119.58207266200033,37.749093244699964],[-119.581857919693,37.74876316177513],[-119.58150386810303,37.74862318685285]],[[-119.58355844020844,37.74711313752363],[-119.58186864852905,37.746761071031585],[-119.58268404006958,37.74516190455918]],[[-119.58010911941528,37.74860197850819],[-119.57990527153015,37.7486147035157],[-119.57964999999999,37.74858615986362]],[[-119.57964999999999,37.74839852292174],[-119.5796799659729,37.748343236214026],[-119.5796799659729,37.748343236214026]]],"lineLabels":[{"index":0,"kind":"Trail","name":"Bike Path"},{"index":1,"kind":"Road","name":"Southside Drive"},{"index":2,"kind":"Trail","name":"Bike Path"},{"index":3,"kind":"Road","name":"Sentinel Drive"},{"index":4,"kind":"Road","name":"Sentinel Drive"},{"index":5,"kind":"Trail","name":"Valley Loop Trail"},{"index":6,"kind":"Road","name":"Ahwahnee Drive"},{"index":7,"kind":"Trail","name":"Bike Path"},{"index":8,"kind":"Trail","name":"Valley Loop Trail"},{"index":9,"kind":"Road","name":"Tecoya Road"},{"index":10,"kind":"Trail","name":"Valley Loop Trail"},{"index":11,"kind":"Trail","name":"Bike Path"}],"places":[{"name":"Viewpoint","kind":"View","point":{"lat":37.74341423484117,"lon":-119.589604139328}},{"name":"Water","kind":"Water","point":{"lat":37.74872074515996,"lon":-119.58092987537384}},{"name":"Toilets","kind":"Toilets","point":{"lat":37.74871650349712,"lon":-119.5808333158493}},{"name":"Viewpoint","kind":"View","point":{"lat":37.744746200454216,"lon":-119.58866536617279}},{"name":"Toilets","kind":"Toilets","point":{"lat":37.74732522496346,"lon":-119.58449184894562}},{"name":"Water","kind":"Water","point":{"lat":37.746727136823395,"lon":-119.58422362804413}},{"name":"Toilets","kind":"Toilets","point":{"lat":37.74621812183308,"lon":-119.58407878875732}},{"name":"Toilets","kind":"Toilets","point":{"lat":37.74662957588812,"lon":-119.5845240354538}},{"name":"Water","kind":"Water","point":{"lat":37.746867115331966,"lon":-119.58480834960938}},{"name":"Toilets","kind":"Toilets","point":{"lat":37.7479784504592,"lon":-119.58533942699432}},{"name":"Water","kind":"Water","point":{"lat":37.74461045983264,"lon":-119.58401441574097}},{"name":"Toilets","kind":"Toilets","point":{"lat":37.74455955703536,"lon":-119.58399832248688}},{"name":"Shelter","kind":"Other","point":{"lat":37.74441957416232,"lon":-119.58374083042145}},{"name":"Water","kind":"Water","point":{"lat":37.74288398708278,"lon":-119.58119809627533}},{"name":"Water","kind":"Water","point":{"lat":37.748466244958465,"lon":-119.58750128746033}},{"name":"Water","kind":"Water","point":{"lat":37.74282035709648,"lon":-119.58145022392273}},{"name":"Water","kind":"Water","point":{"lat":37.74284580909756,"lon":-119.57990527153015}},{"name":"Toilets","kind":"Toilets","point":{"lat":37.748631670189,"lon":-119.5875871181488}},{"name":"Toilets","kind":"Toilets","point":{"lat":37.74878012841437,"lon":-119.58761394023895}},{"name":"Water","kind":"Water","point":{"lat":37.742485238266084,"lon":-119.581498503685}},{"name":"Water","kind":"Water","point":{"lat":37.742485238266084,"lon":-119.58042562007904}},{"name":"Toilets","kind":"Toilets","point":{"lat":37.742408881864634,"lon":-119.58085477352142}},{"name":"Water","kind":"Water","point":{"lat":37.742196780336215,"lon":-119.5810478925705}},{"name":"Water","kind":"Water","point":{"lat":37.742188296262455,"lon":-119.58126783370972}}]};
  await withTerrainUI(async({nodes:n,click,context:ctx})=>{
    const boxes=[],labels=[],places=[];
    n.preview.getBoundingClientRect=()=>({width:303,height:242,left:0,top:0});
    ctx.measureText=text=>({width:text.length*Number(/([\d.]+)px/.exec(ctx.font)[1])*.62});
    ctx.fillRect=(x,y,w,h)=>boxes.push({x,y,w,h});
    ctx.fillText=(value,x,y)=>{if(/^[LP]\d+$/.test(value))labels.push({value,x,y,font:ctx.font});};
    ctx.arc=(x,y,r)=>{if(ctx.fillStyle==='#d8a6ed'&&Math.abs(r-3*900/303)<1e-8)places.push([x,y,r]);};
    n.existing.value=JSON.stringify(fixture);await click('prepare');
    assert.equal(places.length,fixture.places.length);
    assert.ok(labels.length>0&&labels.length<fixture.lineLabels.length+fixture.places.length);
    assert.equal(labels.length,boxes.length);
    for(let i=0;i<boxes.length;i++){
      const a=boxes[i];assert.ok(a.x>=0&&a.y>=0&&a.x+a.w<=900&&a.y+a.h<=720);
      for(const b of boxes.slice(i+1))assert.ok(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y);
    }
    assert.ok(labels.length<=8);
    assert.ok(labels.some(label=>label.value.startsWith('L'))&&labels.some(label=>label.value.startsWith('P')));
    assert.ok(labels.every(label=>Math.abs(Number(/([\d.]+)px/.exec(label.font)[1])*303/900-11.5)<0.01));
    assert.equal(n['landmark-key'].children.length,fixture.lineLabels.length+fixture.places.length);
    assert.ok(n['landmark-key'].children.some(row=>row.className==='landmark-road'));
    assert.ok(n['landmark-key'].children.some(row=>row.className==='landmark-trail'));
    assert.ok(n['landmark-key'].children.some(row=>row.className==='landmark-place'));
  });
});


test('narrow preview gives route names priority, uses translucent collision-safe plates and keeps full names in key',async()=>{
  await withTerrainUI(async({nodes:n,click,context:ctx})=>{
    const area=landmarkArea(); area.routes=[{name:'Long climbing route '.repeat(5).trim(),point:{lat:38.00005,lon:-119.99995},pitches:[{discipline:'rock',system:'YDS',grade:'5.9'}]}];
    const labels=[],plates=[];
    n.preview.getBoundingClientRect=()=>({width:303,height:242,left:0,top:0});
    ctx.measureText=text=>({width:text.length*Number(/([\d.]+)px/.exec(ctx.font)[1])*.62});
    ctx.fillText=(value,x,y)=>{if(value.startsWith('R1 ')||/^[LP]\d+$/.test(value))labels.push({value,x,y,font:ctx.font});};
    ctx.fillRect=(x,y,w,h)=>plates.push({x,y,w,h,fill:ctx.fillStyle});
    n.existing.value=JSON.stringify(area);await click('prepare');
    assert.ok(labels[0].value.startsWith('R1 Long climbing'));assert.ok(labels[0].value.endsWith('…'));
    assert.ok(labels.length<=8);assert.ok(plates.every(plate=>plate.fill==='rgba(16,27,32,0.72)'));
    assert.ok(n['landmark-key'].children.some(row=>row.textContent.endsWith(area.routes[0].name)&&row.className==='landmark-route'));
    assert.equal(JSON.parse(n.output.value).routes[0].name,area.routes[0].name);
    for(let i=0;i<plates.length;i++)for(const b of plates.slice(i+1)){const a=plates[i];assert.ok(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y);}
  });
});


const hillFixture = () => JSON.parse(readFileSync(new URL('../examples/hills.json', import.meta.url), 'utf8'));

test('real hill fixture selects every segment on map and profile without changing exported course', async () => {
  await withTerrainUI(async ({ nodes: n, click, context }) => {
    const fixture = hillFixture();
    const original = JSON.stringify(fixture);
    const expected = courseHills(fixture.approach);
    assert.equal(expected.hills.length, 2);
    n.existing.value = original;
    const mapStrokes = [];
    let mapPath = [];
    context.beginPath = () => { mapPath = []; };
    context.moveTo = (x, y) => { mapPath.push([x, y]); };
    context.lineTo = (x, y) => { mapPath.push([x, y]); };
    context.stroke = () => mapStrokes.push({ color: context.strokeStyle, width: context.lineWidth, path: mapPath.slice() });
    await click('prepare');
    const output = n.output.value;
    assert.deepEqual(JSON.parse(output), validateArea(fixture));
    assert.equal(n['hill-segments'].hidden, false);
    assert.match(n['hill-summary'].textContent, /Planned ascent 16 m.*Descent 16 m.*Complete/);
    const buttons = n['hill-list'].children;
    assert.equal(buttons.length, expected.hills.length);
    assert.equal(buttons[0].type, 'button', 'native buttons retain keyboard activation');
    assert.equal(buttons[0]['aria-pressed'], 'true');
    assert.match(n['hill-detail'].textContent, /Segment 1.*Moderate.*0 m to 222 m.*222 m long.*\+16.0 m net ascent.*\+7.2%/);
    const firstHighlight = mapStrokes.find(stroke => stroke.width === 10);
    assert.equal(firstHighlight.path.length, 5);
    assert.ok(mapStrokes.some(stroke => stroke.width === 6 && stroke.color === '#3979b7'));
    buttons[1].handlers.click();
    const lastHighlight = mapStrokes.filter(stroke => stroke.width === 10).at(-1);
    assert.deepEqual(firstHighlight.path.at(-1), lastHighlight.path[0], 'selected map paths share only the summit');
    assert.notDeepEqual(firstHighlight.path[0], lastHighlight.path[0]);
    assert.equal(n['hill-list'].children[1], buttons[1], 'selection retains the focused button');
    assert.equal(buttons[0]['aria-pressed'], 'false');
    assert.equal(buttons[1]['aria-pressed'], 'true');
    assert.match(n['hill-detail'].textContent, /Segment 2.*222 m to 445 m.*−16.0 m net descent.*−7.2%/);
    assert.match(n['hill-profile']['aria-label'], /100.0 to 116.0 metres over 445 m.*course direction/);
    assert.equal(n.output.value, output);
    assert.equal(JSON.stringify(fixture), original);
    n.point.value = 3;
    n.point.handlers.change();
    assert.equal(buttons[1]['aria-pressed'], 'true', 'stop selection is independent');
    n.existing.handlers.input();
    assert.equal(n['hill-segments'].hidden, true);
    assert.equal(n['hill-detail'].textContent, '');
    assert.equal(n['hill-list'].children.length, 0);
    buttons[1].handlers.click();
    assert.equal(n['hill-detail'].textContent, '', 'detached segment cannot restore cleared data');
    await click('restore');
    assert.equal(n['hill-list'].children[0]['aria-pressed'], 'true');
    buttons[1].handlers.click();
    assert.equal(n['hill-list'].children[0]['aria-pressed'], 'true', 'old project callback is inert');
  });
});

test('hill profile draws only adjacent supplied heights, preserves course direction and handles unavailable data', async () => {
  await withTerrainUI(async ({ nodes: n, click }) => {
    const fixture = hillFixture();
    fixture.approach[4][2] = null;
    let edges = [], dots = [], path = [];
    const graph = {
      clearRect() { edges = []; dots = []; },
      beginPath() { path = []; },
      moveTo(x, y) { path.push([x, y]); },
      lineTo(x, y) { path.push([x, y]); },
      stroke() { edges.push({ path: path.slice(), color: this.strokeStyle }); },
      arc(x, y) { dots.push([x, y]); },
      fill() {}, fillText() {},
    };
    n['hill-profile'].getContext = () => graph;
    n['hill-profile'].getBoundingClientRect = () => ({ width: 303 });
    n.existing.value = JSON.stringify(fixture);
    await click('prepare');
    assert.match(n['hill-summary'].textContent, /Partial elevation/);
    assert.equal(n['hill-profile'].width, 606, 'profile text uses the actual narrow preview width');
    assert.equal(dots.length, 8);
    assert.equal(edges.length, 7, 'six real height edges plus the distance axis');
    const beforeGap = dots[3][0], afterGap = dots[4][0];
    assert.ok(edges.slice(1).every(edge => !(edge.path[0][0] === beforeGap && edge.path[1][0] === afterGap)));
    assert.ok(dots[0][0] < dots.at(-1)[0], 'start is left and finish is right');
    assert.ok(dots[0][1] > dots[3][1], 'higher measured heights are above lower ones');
    n['hill-list'].children[1].handlers.click();
    assert.ok(edges.filter(edge => edge.color === '#3979b7').every(edge => edge.path[0][0] >= afterGap),
      'profile selection highlights only the chosen downhill run');
    fixture.approach = fixture.approach.map(point => [point[0], point[1], null]);
    n.existing.value = JSON.stringify(fixture);
    await click('prepare');
    assert.match(n['hill-summary'].textContent, /elevation unavailable/);
    assert.match(n['hill-detail'].textContent, /No elevation pairs/);
    assert.equal(n['hill-list'].children.length, 0);
    assert.equal(dots.length, 0);
    assert.equal(edges.length, 0);
    const routeOnly = area();
    routeOnly.approach = [];
    n.existing.value = JSON.stringify(routeOnly);
    await click('prepare');
    assert.equal(n['hill-segments'].hidden, true);
    assert.equal(n['hill-summary'].textContent, '');
    assert.equal(n['hill-list'].children.length, 0);
  });
});

test('hill profile supports signed and zero heights without inventing hill segments', async () => {
  await withTerrainUI(async ({ nodes: n, click }) => {
    const fixture = editableArea();
    fixture.approach.forEach((point, i) => { point[2] = i - 1; });
    n.existing.value = JSON.stringify(fixture);
    await click('prepare');
    assert.match(n['hill-profile']['aria-label'], /-1.0 to 1.0 metres/);
    assert.match(n['hill-summary'].textContent, /ascent 2 m.*Descent 0 m.*Complete/);
    assert.match(n['hill-detail'].textContent, /No qualifying hill segments/);
    assert.equal(n['hill-list'].children.length, 0);
  });
});

test('hill controls have scoped responsive layout and live textual selection details', () => {
  const html = readFileSync(new URL('../.tools/terrain.html', import.meta.url), 'utf8');
  assert.match(html, /id="hill-segments" hidden aria-labelledby="hill-heading"/);
  assert.match(html, /id="hill-list" role="group" aria-label="Select a hill segment"/);
  assert.match(html, /id="hill-detail" role="status" aria-live="polite"/);
  assert.match(html, /#hill-list.*minmax\(min\(100%, 170px\), 1fr\)/);
  assert.match(html, /#hill-list.*max-height: 210px; overflow: auto/);
  assert.match(html, /#hill-list \.hill-choice\[aria-pressed="true"\]/);
});


test('profile labels describe elevation range and flats above the distance axis on narrow previews', async () => {
  await withTerrainUI(async ({ nodes: n, click, context }) => {
    const labels = [];
    context.fillText = (text, x, y, maxWidth) => {
      if (text.startsWith('Elevation ')) labels.push({ text, x, y, maxWidth });
    };
    n['hill-profile'].getBoundingClientRect = () => ({ width: 240 });
    const fixture = hillFixture();
    n.existing.value = JSON.stringify(fixture);
    await click('prepare');
    assert.deepEqual(labels.at(-1), { text: 'Elevation 100–116 m', x: 30, y: 10, maxWidth: 420 });
    n['hill-list'].children[1].handlers.click();
    assert.equal(labels.at(-1).text, 'Elevation 100–116 m', 'selection retains the full course range');
    assert.match(n['hill-detail'].textContent, /−16.0 m.*−7.2%/);
    assert.match(n['hill-profile']['aria-label'], /100.0 to 116.0 metres.*Missing heights leave gaps/);
    fixture.approach.forEach(point => { point[2] = 100; });
    n.existing.value = JSON.stringify(fixture);
    await click('prepare');
    assert.equal(labels.at(-1).text, 'Elevation 100 m');
    assert.match(n['hill-profile']['aria-label'], /100.0 to 100.0 metres/);
    fixture.approach.forEach((point, i) => { point[2] = i ? 9000 : -500; });
    n.existing.value = JSON.stringify(fixture);
    await click('prepare');
    assert.equal(labels.at(-1).text, 'Elevation −500–9000 m');
    assert.equal(labels.at(-1).maxWidth, n['hill-profile'].width - 60, 'label stays within canvas bounds');
  });
});

test('replacing a hill course with a route-only area clears hills and redraws the current map', async () => {
  await withTerrainUI(async ({ nodes: n, click, context }) => {
    let markers = [], widths = [];
    context.clearRect = () => { markers = []; widths = []; };
    context.arc = (x, y, radius) => { markers.push(radius); };
    context.stroke = () => { widths.push(context.lineWidth); };
    const graph = Object.fromEntries(['clearRect', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'arc', 'fill', 'fillText'].map(key => [key, () => {}]));
    n['hill-profile'].getContext = () => graph;
    n.existing.value = JSON.stringify(hillFixture());
    await click('prepare');
    const oldButton = n['hill-list'].children[1];
    oldButton.handlers.click();
    assert.ok(widths.includes(10), 'selected hill is drawn before replacement');
    const routeOnly = area();
    routeOnly.approach = [];
    n.existing.value = JSON.stringify(routeOnly);
    await click('prepare');
    assert.equal(n['hill-segments'].hidden, true);
    assert.equal(n['hill-summary'].textContent, '');
    assert.equal(n['hill-detail'].textContent, '');
    assert.equal(n['hill-list'].children.length, 0);
    assert.deepEqual(markers, [5], 'map now shows the actual route marker without the former approach selection');
    assert.ok(!widths.includes(10), 'no selected hill remains on the map');
    oldButton.handlers.click();
    assert.deepEqual(markers, [5], 'old selection cannot redraw the previous course');
    assert.deepEqual(JSON.parse(n.output.value), validateArea(routeOnly));
  });
});


function elevationSegment(points, names = []) {
  return { points, names, saved: [], omitted: { malformed: 0, excess: 0, far: 0, duplicate: 0, other: 0 } };
}
const ridgePoints = () => Array.from({ length: 401 }, (_, i) => [-120, 38 + i / 100000, (i <= 200 ? i : 400 - i) / 2]);
function gpxParser(points, names = []) {
  return parserFor(xmlNode('gpx', {}, [xmlNode('trkseg', {}, points.map((point, i) =>
    namedPoint('trkpt', point[0], point[1], names.find(name => name.index === i)?.name, point[2] ?? undefined)))]));
}
async function readGPX(nodes, points, names = []) {
  globalThis.DOMParser = gpxParser(points, names);
  nodes.gpx.files = [{ size: 100, text: async () => '<gpx/>' }];
  await nodes.gpx.handlers.change();
}

test('GPX height reduction retains an unnamed summit, original tuples and named original indices', () => {
  const source = ridgePoints(), before = JSON.stringify(source);
  for (const elevation of ['smooth', 'original']) {
    const result = prepareGPX(elevationSegment(source, [{ index: 123, name: 'Water' }]), elevation);
    assert.ok(result.approach.length <= 160 && result.approach.length >= 3);
    assert.ok(result.approach.some(point => point[2] === 100), 'unnamed summit is retained');
    assert.deepEqual(result.approach[0], source[0]); assert.deepEqual(result.approach.at(-1), source.at(-1));
    assert.deepEqual(result.approach[result.waypoints[0].index].slice(0, 2), source[123].slice(0, 2));
    assert.equal(result.waypoints[0].name, 'Water');
    if (elevation === 'original') assert.ok(result.approach.every(point => source.some(original => original.every((value, i) => value === point[i]))));
    const totals = courseHills(result.approach); assert.equal(totals.gain, 100); assert.equal(totals.loss, 100);
    assert.match(result.notice, /GPX · 401 → \d+ points · Source ↑100 m ↓100 m · Prepared ↑100 m ↓100 m/);
  }
  assert.equal(JSON.stringify(source), before);
  assert.throws(() => prepareGPX(elevationSegment(source), 'auto'), /elevation option/);
});

test('default smoothing filters rough flat GPX before reduction, keeps valid zero and does not bridge missing heights', () => {
  const points = Array.from({ length: 401 }, (_, i) => [-120 + i / 100000, 38, i === 400 ? 0 : i % 2]);
  const filtered = smoothElevations(points), prepared = prepareGPX(elevationSegment(points));
  assert.ok(prepared.approach.every(point => filtered.some(original => original.every((value, i) => value === point[i]))));
  assert.equal(courseHills(prepared.approach).gain, 0); assert.equal(courseHills(prepared.approach).loss, 0);
  assert.match(prepared.notice, /Prepared ↑0 m ↓0 m.*Smooth small reversals applied/);
  assert.ok(prepared.approach.every(point => point[2] === 0));
  const missing = [[-120, 38, 0], [-120, 38.001, 10], [-120, 38.002, null], [-120, 38.003, 50], [-120, 38.004, 60]];
  const gap = prepareGPX(elevationSegment(missing), 'original');
  assert.ok(gap.approach.some(point => point[2] === null));
  assert.equal(courseHills(gap.approach).gain, 20); assert.match(gap.notice, /Source ↑20 m ↓0 m \(partial\).*Prepared ↑20 m ↓0 m \(partial\)/);
  const none = prepareGPX(elevationSegment(missing), 'none');
  assert.ok(none.approach.every(point => point[2] === null));
  assert.match(none.notice, /Source ↑20 m ↓0 m \(partial\).*Prepared unavailable.*Ignore heights/);
});

test('overly fragmented heights fail safely while Ignore heights retains the XY fallback and size validations', () => {
  const fragmented = Array.from({ length: 401 }, (_, i) => [-120, 38 + i / 100000, i % 2 ? null : i]);
  assert.throws(() => prepareGPX(elevationSegment(fragmented), 'original'));
  const ignored = prepareGPX(elevationSegment(fragmented), 'none');
  assert.ok(ignored.approach.length <= 160 && ignored.approach.every(point => point[2] === null));
  assert.deepEqual(ignored.approach[0].slice(0, 2), fragmented[0].slice(0, 2));
  assert.deepEqual(ignored.approach.at(-1).slice(0, 2), fragmented.at(-1).slice(0, 2));
  assert.throws(() => prepareGPX(elevationSegment([[0, 0, 2], [-120, 38, 3]]), 'none'), /Invalid coordinate/);
  assert.throws(() => prepareGPX(elevationSegment([[-120, 38, Infinity], [-120, 38.1, 3]]), 'none'), /Invalid coordinate/);
  assert.throws(() => prepareGPX(elevationSegment(Array(100001).fill([-120, 38, 0]))), /size/);
});

test('native pasted course defaults to Original and explicit filtering preserves every vertex stop route layer and source', async () => {
  await withTerrainUI(async ({ nodes: n, click }) => {
    const pack = { ...area(), source: 'Original survey attribution', approach: [[-120, 38, 0], [-120, 38.001, 1], [-120, 38.002, 0]],
      waypoints: [{ index: 1, name: 'Water', alert: true }], lines: [[[-120, 38], [-120, 38.01]]],
      lineLabels: [{ index: 0, kind: 'Trail', name: 'Trail' }], places: [{ name: 'Camp', kind: 'Camp', point: { lat: 38, lon: -120 } }] };
    const original = validateArea(pack); n.existing.value = JSON.stringify(pack);
    assert.equal(n['course-elevation'].value, 'original'); await click('prepare');
    assert.deepEqual(JSON.parse(n.output.value), original);
    assert.match(n.status.textContent, /Original heights applied/);
    n['course-elevation'].value = 'smooth'; n['course-elevation'].handlers.change();
    assert.equal(n.output.value, ''); assert.equal(n.save.hidden, true);
    await click('prepare'); const smoothed = JSON.parse(n.output.value);
    assert.deepEqual(smoothed, { ...original, approach: smoothElevations(original.approach) });
    assert.equal(smoothed.approach.length, original.approach.length);
    n['course-elevation'].value = 'none'; n['course-elevation'].handlers.change(); await click('restore');
    assert.equal(n['course-elevation'].value, 'smooth'); assert.deepEqual(JSON.parse(n.output.value), smoothed);
    n['course-elevation'].value = 'none'; n['course-elevation'].handlers.change(); await click('prepare');
    assert.deepEqual(JSON.parse(n.output.value), { ...original, approach: original.approach.map(point => [point[0], point[1], null]) });
    n['course-elevation'].value = 'invalid'; n['course-elevation'].handlers.change(); await click('prepare');
    assert.match(n.status.textContent, /elevation option/); assert.equal(n.output.value, '');
  });
});

test('native GPX defaults to Smooth, replacing pasted approach with the applied choice and comparison', async () => {
  await withTerrainUI(async ({ nodes: n, click }) => {
    const pack = area(); n.existing.value = JSON.stringify(pack);
    await readGPX(n, ridgePoints(), [{ index: 123, name: 'Summit approach' }]);
    assert.equal(n['course-elevation'].value, 'smooth'); await click('prepare');
    const result = JSON.parse(n.output.value);
    assert.deepEqual(result.routes, validateArea(pack).routes); assert.equal(result.source, pack.source);
    assert.ok(result.approach.some(point => point[2] === 100)); assert.equal(result.waypoints[0].name, 'Summit approach');
    assert.match(n.status.textContent, /Area ready\. GPX · 401 → \d+ points · Source ↑100 m ↓100 m.*Prepared ↑100 m ↓100 m.*Smooth small reversals applied/);
    assert.ok(!n.status.textContent.includes('approach points. GPX'), 'prepared point count is not repeated');
    n['course-elevation'].value = 'none'; n['course-elevation'].handlers.change(); await click('prepare');
    assert.ok(JSON.parse(n.output.value).approach.every(point => point[2] === null));
    await readGPX(n, ridgePoints()); assert.equal(n['course-elevation'].value, 'smooth');
    n.gpx.files = []; await n.gpx.handlers.change(); assert.equal(n['course-elevation'].value, 'original');
    await click('prepare'); assert.deepEqual(JSON.parse(n.output.value).approach, validateArea(pack).approach);
  });
});

test('a changed course option defeats stale terrain replies and unsaved stop guards remain active', async () => {
  await withTerrainUI(async ({ nodes: n, click, response }) => {
    n.existing.value = JSON.stringify(area()); await click('prepare');
    let release, first = true;
    globalThis.fetch = () => {
      if (first) { first = false; return new Promise(resolve => { release = resolve; }); }
      return Promise.resolve(response);
    };
    const pending = click('terrain');
    assert.equal(typeof release, 'function', 'fetch gate is installed before the option changes');
    n['course-elevation'].value = 'none'; n['course-elevation'].handlers.change();
    const message = n.status.textContent; release(response); await pending;
    assert.equal(n.output.value, ''); assert.equal(n.status.textContent, message);
    await click('prepare');
    n['waypoint-name'].value = 'Unsaved'; n['waypoint-name'].handlers.input();
    n['course-elevation'].value = 'smooth'; n['course-elevation'].handlers.change(); await click('prepare');
    assert.match(n.status.textContent, /Save or discard the stop edit/);
    assert.ok(JSON.parse(n.output.value).approach.every(point => point[2] === null));
  });
});

test('course elevation controls explain planned filtering original retained heights and gap budgets without new fetches', () => {
  const html = readFileSync(new URL('../.tools/terrain.html', import.meta.url), 'utf8');
  assert.match(html, /id="course-elevation"/); assert.match(html, /value="smooth">Smooth small reversals/);
  assert.match(html, /value="original" selected>Original heights/); assert.match(html, /value="none">Ignore heights/);
  assert.match(html, /Planned elevations only/); assert.match(html, /sub-5 m reversals/);
  assert.match(html, /160-point cap.*elevation gaps/); assert.match(html, /supplied heights at retained vertices/);
});


test('35k missing-height zigzags and Ignore heights use the bounded course reducer without recursive simplification', () => {
  const points = Array.from({ length: 35000 }, (_, i) => [-119 + 0.0001 * (i % 2), 37 + i * 0.00001, null]);
  for (const option of ['original', 'none']) {
    const result = prepareGPX(elevationSegment(points), option);
    assert.equal(result.approach.length, 160);
    assert.deepEqual(result.approach[0], points[0]); assert.deepEqual(result.approach.at(-1), points.at(-1));
    assert.ok(result.approach.every(point => point[2] === null));
  }
  assert.equal(simplifyApproach(points).length, 160);
});

test('repeated XY vertices leave no vertical elevation stroke across their unknown travel distance', async () => {
  await withTerrainUI(async ({ nodes: n, click }) => {
    const pack = { ...editableArea(), approach: [[-120, 38, 0], [-120, 38.001, 10], [-120, 38.001, 100], [-120, 38.002, 110]] };
    let lines = [], current = [];
    const ctx = { clearRect() { lines = []; }, beginPath() { current = []; }, moveTo(x, y) { current.push([x, y]); },
      lineTo(x, y) { current.push([x, y]); }, stroke() { lines.push(current.slice()); }, arc() {}, fill() {}, fillText() {} };
    n['hill-profile'].getContext = () => ctx;
    n.existing.value = JSON.stringify(pack); await click('prepare');
    assert.equal(lines.length, 3, 'distance axis and two distinct adjacent elevation legs only');
    assert.ok(lines.slice(1).every(line => line[0][0] < line[1][0]));
    assert.match(n.status.textContent, /Source ↑20 m ↓0 m \(partial\).*Prepared ↑20 m ↓0 m \(partial\)/);
  });
});

test('Ignore heights is local and a separate explicit terrain download still fills missing heights', async () => {
  await withTerrainUI(async ({ nodes: n, click, response }) => {
    let fetches = 0; globalThis.fetch = async () => { fetches++; return response; };
    n.existing.value = JSON.stringify(area());
    n['course-elevation'].value = 'none'; n['course-elevation'].handlers.change(); await click('prepare');
    assert.equal(fetches, 0); assert.ok(JSON.parse(n.output.value).approach.every(point => point[2] === null));
    await click('terrain');
    assert.ok(fetches > 0); assert.ok(JSON.parse(n.output.value).approach.every(point => point[2] === 1000));
  });
});

test('failed or removed GPX resets to Original for pasted paths and route-only notices omit empty comparisons', async () => {
  await withTerrainUI(async ({ nodes: n, click }) => {
    n.existing.value = JSON.stringify(area());
    await readGPX(n, ridgePoints()); n['course-elevation'].value = 'none';
    n.gpx.files = [{ size: 100, text: async () => { throw Error('File unavailable'); } }];
    await n.gpx.handlers.change(); assert.equal(n['course-elevation'].value, 'original');
    assert.match(n.status.textContent, /File unavailable/); await click('prepare');
    assert.deepEqual(JSON.parse(n.output.value).approach, validateArea(area()).approach);
    n.existing.value = JSON.stringify({ ...area(), approach: [] }); n.existing.handlers.input(); await click('prepare');
    assert.equal(JSON.parse(n.output.value).approach.length, 0);
    assert.equal(n.status.textContent, 'Area ready.'); assert.ok(!n.status.textContent.includes('0 → 0'));
  });
});
