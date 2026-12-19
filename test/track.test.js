import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLiveMap } from '../common/live-map.js';
import { trackModel, trackView, trackPhases, liveTrackView, effortProfile, effortAttempt } from '../setting/track.js';

for (const type of ['View', 'Text']) globalThis[type] = (props, children = []) => ({ type, props, children });
const base = {mode:'Outdoor',startedAt:1000,finishedAt:31000,traceInterval:10,
  trace:[[0,null,100,40,10],[10,null,120,40,10.0001],[20,null,110,40.0001,10.0001],[30,null,130,40.0001,10.0002]],
  tracePhases:['approach','prep','climb','descent'],
  gps:{start:{lat:40,lon:10},pins:[{lat:40,lon:10.00015}]},
  attempts:[{routeIndex:0,startedAt:6000,finishedAt:26000,point:{lat:40,lon:10.0001}}]};
function nodes(tree) { return !tree || typeof tree !== 'object' ? [] : [tree,...(tree.children || []).flatMap(nodes)]; }
function texts(tree) { return nodes(tree).filter(n => n.type==='Text').map(n => n.children.join('')); }
function panels(tree) { return nodes(tree).filter(n => n.props.style.position==='relative'); }

test('model and native tree show recorded phases, route dots, pins, start/end, north and elevation', () => {
  const original=JSON.parse(JSON.stringify(base));const m=trackModel(base),tree=trackView(base);
  assert.deepEqual(base,original);assert.equal(m.mapSegments.length,3);assert.equal(m.profileSegments.length,3);
  assert.equal(m.ascent,40);assert.equal(m.descent,10);assert.ok(m.metres>20);
  assert.deepEqual(m.phases,['approach','prep','climb','descent']);
  assert.equal(m.mapSegments[0].color,'#72dce8');assert.equal(m.mapSegments[1].color,'#c7a5ff');
  const labels=texts(tree);
  for(const label of ['S','E','T','N ↑','Full-session elevation']) assert.ok(labels.includes(label),label);
  assert.ok(labels.some(s => s.includes('↑40 ↓10')));
  assert.ok(nodes(tree).every(n => n.type==='View' || n.type==='Text'));
  const [map,profile]=panels(tree);assert.equal(map.props.style.height,'240px');assert.equal(map.props.style.width,'240px');assert.equal(profile.props.style.height,'180px');
  const plots=nodes(tree).filter(n => n.props.style.position==='absolute');
  for(const n of plots) {
    const style=n.props.style;assert.match(style.left,/%$/);assert.match(style.top,/%$/);
    assert.ok(Number.isFinite(parseFloat(style.left)));assert.ok(Number.isFinite(parseFloat(style.top)));
  }
  assert.ok(nodes(map).some(n => n.props.style.backgroundColor==='#c7a5ff'));
  assert.ok(nodes(map).some(n => n.props.style.backgroundColor==='#ff887a'));
});

test('square projection preserves north and equal metre scale, including antimeridian', () => {
  const session={mode:'Boulder',startedAt:0,finishedAt:10000,trace:[[0,null,null,0,179.999],[5,null,null,0,-179.999],[10,null,null,0.002,-179.999]]};
  const m=trackModel(session),points=m.mapPoints;
  assert.ok(points[1].x>points[0].x);assert.ok(points[2].y<points[1].y);
  assert.ok(Math.abs((points[1].x-points[0].x)-(points[1].y-points[2].y))<0.01);
  for(const p of points) assert.ok(p.x>=8 && p.x<=92.001 && p.y>=8 && p.y<=92.001);
  const high=trackModel({mode:'Outdoor',trace:[[0,null,null,60,10],[5,null,null,60,10.002],[10,null,null,60.001,10.002]]});
  assert.ok(Math.abs((high.mapPoints[1].x-high.mapPoints[0].x)-(high.mapPoints[1].y-high.mapPoints[2].y))<0.01);
});

test('invalid rows, missing GPS/heights, long gaps and pauses never connect', () => {
  const s={mode:'Outdoor',startedAt:0,finishedAt:100000,traceInterval:5,pauses:[[15000,25000]],trace:[
    [0,null,100,40,10],[5,null,null,null,null],[10,null,120,40,10.0001],
    [20,null,130,40,10.0002],[25,null,140,40,10.0003],[30,null,150,40,10.0004],
    [80,null,160,40,10.0005],null,[90,null,180,40,10.0006],[-1,null,0,40,10],[NaN,null,0,40,10]]};
  const m=trackModel(s);
  assert.equal(m.mapSegments.length,1);assert.equal(m.profileSegments.length,1);
  assert.equal(m.ascent,10);assert.equal(m.mapSegments[0].before.time,25);assert.equal(m.mapSegments[0].after.time,30);
  assert.ok(m.rows[3]===null);
  const across=trackModel({mode:'Boulder',startedAt:0,finishedAt:10000,traceInterval:10,trace:[[0,null,100,40,10],[10,null,120,40,10.0001]],pauses:[[2000,5000]]});
  assert.equal(across.mapSegments.length,0);assert.equal(across.profileSegments.length,0);assert.equal(across.ascent,0);
});

test('full-session elevation works independently of GPS and route markers use actual wall timestamps', () => {
  const s={mode:'Boulder',startedAt:100000,finishedAt:200000,traceInterval:10,trace:[[10,null,-10,null,null],[20,null,0,null,null],[30,null,null,null,null],[40,null,20,null,null]],
    attempts:[{routeIndex:0,startedAt:110000,finishedAt:120000},{routeIndex:0,startedAt:140000,finishedAt:150000},{routeIndex:1,startedAt:160000,finishedAt:180000}]};
  const m=trackModel(s);assert.equal(m.mapPoints.length,0);assert.equal(m.min,-10);assert.equal(m.max,20);assert.equal(m.profileSegments.length,1);
  assert.equal(m.routes.length,2);assert.deepEqual([m.routes[0].start,m.routes[0].finish],[10,50]);
  const tree=trackView(s);assert.ok(texts(tree).includes('No recorded GPS positions or pins.'));
  const graph=panels(tree)[0];const markers=nodes(graph).filter(n => n.props.style.opacity===0.65);
  assert.deepEqual(markers.map(n => Number.parseFloat(n.props.style.left)),[14.8,50,58.8,76.4]);
  assert.ok(texts(tree).includes('1m 40s')); // full session, not just first-to-last altitude sample
});

test('legacy phases are neutral, valid zero elevation retained, and no data returns null', () => {
  const legacy={mode:'Outdoor',trace:[[0,null,0,40,10],[5,null,0,40,10.0001]]};
  const m=trackModel(legacy);assert.deepEqual(m.phases,['recorded']);assert.equal(m.min,0);assert.equal(m.max,0);
  assert.equal(m.mapSegments[0].color,'#9aaaba');assert.ok(texts(trackView(legacy)).includes('● Recorded (phase unknown)'));
  for(const s of [null,{}, {mode:'Indoor',trace:base.trace},{mode:'Outdoor',trace:[[0,null,null,null,null]]},{mode:'Boulder',trace:[[null,null,0,40,10]]}]) assert.equal(trackView(s),null);
  const tree=trackView({mode:'Boulder',trace:[[0,null,null,40,10]]});assert.ok(texts(tree).includes('S/E'));assert.ok(texts(tree).includes('No recorded elevation samples.'));
});

test('malformed optional fields and duplicates do not fabricate data or remote widgets', () => {
  const s={mode:'Outdoor',startedAt:0,finishedAt:10000,pauses:{},gps:{pins:{}},attempts:{},trace:[
    [0,null,10,40,10],[0,null,20,40,11],[5,null,30,40,10.0001],[110,null,40,40,12]]};
  const m=trackModel(s);assert.equal(m.gps.length,2);assert.equal(m.mapSegments.length,0);assert.equal(m.heights.length,2);
  assert.doesNotMatch(JSON.stringify(trackView(s)),/https?:|data:|svg|canvas/i);
});

test('rendering is bounded to 240 trace rows and discloses marker limits', () => {
  const s={mode:'Outdoor',startedAt:0,finishedAt:2000000,traceInterval:5,
    trace:Array.from({length:300},(_,i) => [i*5,null,100+i%20,40+i/1e6,10+i/1e6]),
    tracePhases:Array.from({length:300},(_,i) => Object.keys({approach:1,prep:1,rest:1,climb:1,descent:1})[i%5]),
    attempts:Array.from({length:100},(_,i) => ({routeIndex:i,startedAt:i*1000,finishedAt:i*1000+500,point:{lat:40,lon:10}}))};
  const m=trackModel(s),tree=trackView(s);assert.equal(m.rows.length,240);assert.equal(m.routes.length,24);
  assert.ok(nodes(tree).length<650,nodes(tree).length);
  assert.ok(texts(tree).includes('First 24 of 100 route markers shown.'));
  assert.ok(texts(tree).includes('Overview uses the first 240 trace rows.'));
});

test('missing scheduled rows stay gaps while recorded compaction intervals remain continuous', () => {
  const s={mode:'Outdoor',traceInterval:5,trace:[[0,null,100,40,10],[10,null,120,40,10.0001]]};
  assert.equal(trackModel(s).mapSegments.length,0);assert.equal(trackModel(s).profileSegments.length,0);
  s.traceInterval=10;
  assert.equal(trackModel(s).mapSegments.length,1);assert.equal(trackModel(s).profileSegments.length,1);
});

test('live map is offline, shows isolated samples, trailhead, numbered pins and fresh fix', () => {
  const frame={at:30000,map:{fix:{lat:40,lon:10.0004},fixAt:28000,start:{lat:40,lon:10},pins:[{lat:40.0002,lon:10.0002}]}};
  const tree=liveTrackView(frame,[[0,40,10],null,[10000,40.0002,10.0002],null,[20000,40.0003,10.0003]],null);
  const labels=texts(tree), map=panels(tree)[0];
  assert.ok(labels.includes('CURRENT GPS FIX'));assert.ok(labels.includes('40.00000, 10.00040'));
  assert.ok(labels.includes('T'));assert.ok(labels.includes('1'));
  assert.ok(labels.some(value=>value.includes('gaps left open')));
  assert.equal(nodes(map).filter(node=>node.props.style.borderRadius==='50%').length,4);
  assert.doesNotMatch(JSON.stringify(tree),/https?:|data:|svg|canvas/i);
  assert.equal(liveTrackView(frame,[],null).type,'View');
  assert.equal(liveTrackView({at:30000},[],null),null);
});

test('live projection wraps the dateline and stale fixes are unavailable', () => {
  const frame={at:10000,map:{fix:{lat:0,lon:-179.999},fixAt:0,start:{lat:0,lon:179.999},pins:[]}};
  const tree=liveTrackView(frame,[[0,0,179.999],[5000,0,-179.999]],null);
  assert.ok(texts(tree).includes('CURRENT GPS FIX'));
  const markers=nodes(panels(tree)[0]).filter(node=>node.type==='Text'&&node.children.join('')==='T');
  assert.equal(markers.length,1);
  const fix=nodes(panels(tree)[0]).find(node=>node.props.style.border==='1px solid #ffffff');
  assert.ok(fix);
  markers.push(fix);
  for(const marker of markers) {
    assert.ok(parseFloat(marker.props.style.left)>=8);
    assert.ok(parseFloat(marker.props.style.left)<=92.001);
  }
  const stale=liveTrackView({at:20000,map:{fix:{lat:40,lon:10},fixAt:0}},[],null);
  assert.ok(texts(stale).includes('GPS UNAVAILABLE'));
});

test('live area references are local, numbered and described as phone references', () => {
  const frame={at:10000,map:{fix:{lat:40,lon:10},fixAt:9000,start:null,pins:[]}};
  const nearby={name:'Selected crag',routes:[{name:'Warmup',point:{lat:40.0001,lon:10.0001}}],approach:[[10,40],[10.0002,40.0002]]};
  const tree=liveTrackView(frame,[[5000,40,10]],nearby),labels=texts(tree);
  assert.ok(labels.some(value=>value.includes('Phone reference · Selected crag')));
  assert.ok(labels.some(value=>value.includes('R1 Warmup')));
  assert.ok(labels.some(value=>value.includes('Approach line is a phone reference only')));
  const baseMarker=nodes(panels(liveTrackView(frame,[],null))[0]).find(node=>node.props.style.border==='1px solid #ffffff');
  const far=liveTrackView(frame,[],{name:'Selected crag',routes:[{name:'Far route',point:{lat:41,lon:10}}],approach:[[10,41],[10.0001,41]]});
  const farMarker=nodes(panels(far)[0]).find(node=>node.props.style.border==='1px solid #ffffff');
  assert.deepEqual(farMarker.props.style,baseMarker.props.style);
  assert.ok(texts(far).some(value=>value.includes('outside approximately 2 km')));
  assert.ok(!texts(far).some(value=>value.includes('Far route')));
});

test('coincident fix, saved pin and trailhead remain separately readable', () => {
  const point={lat:40,lon:10};
  const frame={at:10000,map:{fix:point,fixAt:9500,start:point,pins:[point]}};
  const map=panels(liveTrackView(frame,[],null))[0];
  const fix=nodes(map).find(node=>node.props.style.border==='1px solid #ffffff');
  const labels=nodes(map).filter(node=>node.type==='Text'&&['1','T'].includes(node.children.join('')));
  assert.ok(fix);
  assert.equal(labels.length,2);
  assert.notEqual(labels[0].props.style.left,labels[1].props.style.left);
  assert.ok(labels.every(node=>parseFloat(node.props.style.left)>=8&&parseFloat(node.props.style.left)<=92));
  assert.ok(labels.every(node=>parseFloat(node.props.style.top)>=8&&parseFloat(node.props.style.top)<=92));
  assert.equal(fix.props.style.transform,'translate(-50%, -50%)');
});

test('coincident pin at the east edge can move beyond the projected point', () => {
  const fix={lat:40,lon:10.001};
  const frame={at:10000,map:{fix,fixAt:9500,start:null,pins:[fix]}};
  const map=panels(liveTrackView(frame,[[0,40,10],[5000,40,10.001]],null))[0];
  const dot=nodes(map).find(node=>node.props.style.border==='1px solid #ffffff');
  const pin=nodes(map).find(node=>node.type==='Text'&&node.children.join('')==='1');
  assert.ok(parseFloat(dot.props.style.left)>=91);
  assert.ok(parseFloat(pin.props.style.left)>parseFloat(dot.props.style.left));
  assert.ok(parseFloat(pin.props.style.left)<=96.5);
});

test('live overlay and native node count stay bounded for long inputs', () => {
  const frame={at:100000,map:{fix:{lat:40,lon:10.001},fixAt:99900,start:{lat:40,lon:10},pins:Array.from({length:20},(_,i)=>({lat:40+i/100000,lon:10}))}};
  const path=Array.from({length:180},(_,i)=>[i*5000,40,10+i/100000]);
  const area={routes:Array.from({length:30},(_,i)=>({name:`R${i}`,point:i<15?{lat:40,lon:10+i/100000}:{lat:41,lon:10+i/100000}})),approach:Array.from({length:240},(_,i)=>[10+i/100000,40])};
  const tree=liveTrackView(frame,path,area);
  assert.ok(nodes(tree).length<300,nodes(tree).length);
  assert.ok(texts(tree).some(value=>value.includes('last sampled positions')));
  assert.ok(texts(tree).some(value=>value.includes('Showing 8 of')));
  assert.ok(texts(tree).some(value=>value.includes('omitted outside approximately 2 km')));
});


test('phase views retain original slots and times, reframe isolated points and omit contextual markers', () => {
  const session = { ...base, trace: [...base.trace, [40,null,200,41,11]], finishedAt: 51000,
    tracePhases: ['climb','climb','rest','climb','descent'] };
  const before = JSON.stringify(session), model = trackModel(session, 'climb');
  assert.equal(model.rows.length, 5); assert.equal(model.rows[2], null); assert.equal(model.rows[4], null);
  assert.deepEqual(model.gps.map(row => row.time), [0,10,30]);
  assert.equal(model.mapSegments.length, 1); assert.equal(model.profileSegments.length, 1);
  assert.equal(model.mapSegments[0].before, model.rows[0]); assert.equal(model.mapSegments[0].after, model.rows[1]);
  assert.deepEqual(model.pins, []); assert.deepEqual(model.routes, []); assert.equal(model.trailhead, null);
  const all = trackModel(session);
  assert.ok(Math.abs(all.mapPoints[0].x - all.mapPoints[1].x) < 0.1);
  assert.ok(Math.abs(model.mapPoints[0].x - model.mapPoints[1].x) > 30);
  const tree = trackView(session, 'climb'), labels = texts(tree);
  assert.ok(labels.includes('Climb terrain')); assert.ok(labels.includes('Climb elevation · full wall time'));
  assert.ok(labels.includes('0m 50s')); assert.equal(labels.includes('T'), false);
  assert.equal(labels.some(label => label.includes('coral route') || label.includes('purple pin')), false);
  assert.equal(nodes(tree).some(n => n.props.style.opacity === 0.65), false);
  assert.equal(JSON.stringify(session), before);
});

test('available phases are canonical and require actual measured observations without time guessing', () => {
  const s = { ...base, tracePhases: ['descent','rest','prep','approach'] };
  assert.deepEqual(trackPhases(s), ['approach','prep','rest','descent']);
  s.tracePhases = ['descent','rest','climb','prep'];
  assert.deepEqual(trackPhases(s), ['prep','climb','rest','descent']);
  for (const tracePhases of [undefined, [], ['recorded','unknown','toString','']]) {
    const legacy = { ...base, tracePhases }; assert.deepEqual(trackPhases(legacy), []);
    assert.equal(trackView(legacy, 'climb'), null); assert.ok(trackView(legacy));
  }
  assert.deepEqual(trackPhases({ ...base, trace: [[0,null,null,null,null]], tracePhases: ['climb'] }), []);
  assert.equal(trackView(base, 'unknown'), null); assert.equal(trackView(base, 'toString'), null);
  assert.equal(trackView({ ...base, mode:'Indoor' }, 'climb'), null); assert.deepEqual(trackPhases(null), []);
});

test('repeated phases never bridge another phase, invalid row, missing channel, pause, or implausible GPS jump', () => {
  const session = { mode:'Outdoor', startedAt:0, finishedAt:40000, traceInterval:5,
    pauses:[[26000,29000]], pausedMs:3000,
    trace:[[0,null,0,40,10],[5,null,1,40,10.0001],[10,null,2,40,10.0002],
      [15,null,3,40,10.0003],null,[25,null,4,40,10.0004],[30,null,5,40,10.0005],[35,null,6,45,11]],
    tracePhases:['climb','climb','rest','climb','climb','climb','climb','climb'] };
  const m = trackModel(session, 'climb');
  assert.deepEqual(m.mapSegments.map(edge => [edge.before.time, edge.after.time]), [[0,5]]);
  // A GPS jump blocks the map edge while independent measured altitude is retained.
  assert.deepEqual(m.profileSegments.map(edge => [edge.before.time, edge.after.time]), [[0,5],[30,35]]);
  const missing = { ...session, pauses:[], pausedMs:0, trace:[[0,null,0,40,10],[5,null,null,null,null],[10,null,10,40,10.0002]], tracePhases:['climb','climb','climb'] };
  assert.equal(trackModel(missing, 'climb').mapSegments.length, 0); assert.equal(trackModel(missing, 'climb').profileSegments.length, 0);
});

test('phase altitude can stand alone with zero and signed values on the full wall axis', () => {
  const s = { mode:'Outdoor', startedAt:0, finishedAt:100000, traceInterval:10,
    trace:[[10,null,-10,null,null],[20,null,0,null,null],[30,null,100,null,null]], tracePhases:['prep','prep','rest'] };
  const m = trackModel(s, 'prep'); assert.equal(m.project, null); assert.equal(m.min,-10); assert.equal(m.max,0);
  assert.equal(m.profileSegments.length,1); assert.deepEqual(m.heights.map(point => m.profilePoint(point).x), [14.8,23.6]);
  const labels = texts(trackView(s,'prep')); assert.ok(labels.includes('1m 40s')); assert.ok(labels.includes('No recorded GPS positions in this phase.'));
  assert.ok(labels.includes('-10–0 m · ↑10 ↓0 m measured')); assert.deepEqual(trackPhases(s), ['prep','rest']);
});

test('unknown pause locations leave isolated phase readings without any connected edges', () => {
  const s = { ...base, pausedMs:5000, tracePhases:['climb','climb','climb','climb'] };
  const m = trackModel(s,'climb'); assert.equal(m.gps.length,4); assert.equal(m.heights.length,4);
  assert.equal(m.mapSegments.length,0); assert.equal(m.profileSegments.length,0);
  assert.ok(texts(trackView(s,'climb')).some(label => label.includes('Pause timing unavailable')));
});

test('phase filtering respects the original 240-row window and recorded thinning interval', () => {
  const s = { mode:'Outdoor', startedAt:0, finishedAt:3000000, traceInterval:10,
    trace:Array.from({length:260},(_,i)=>[i*10,null,i,40+i/100000,10]),
    tracePhases:Array.from({length:260},(_,i)=>i===240?'descent':i===2?'rest':'climb') };
  const m = trackModel(s,'climb'); assert.equal(m.rows.length,240); assert.equal(m.rows[2],null);
  assert.equal(m.gps.length,239); assert.equal(m.mapSegments.length,237);
  assert.deepEqual(trackPhases(s),['climb','rest']); assert.equal(trackView(s,'descent'),null);
  assert.ok(texts(trackView(s,'climb')).includes('Phase view uses the first 240 trace rows.'));
  const short = { ...s, trace:s.trace.slice(0,2), tracePhases:['climb','climb'], traceInterval:5 };
  assert.equal(trackModel(short,'climb').mapSegments.length,0); short.traceInterval=10;
  assert.equal(trackModel(short,'climb').mapSegments.length,1);
});

test('phase map bounds and north-up dateline projection use only selected real locations', () => {
  const s = { mode:'Outdoor',startedAt:0,finishedAt:20000,traceInterval:5,
    trace:[[0,null,null,0,179.9999],[5,null,null,0,-179.9999],[10,null,null,40,10]],tracePhases:['approach','approach','climb'],
    gps:{start:{lat:20,lon:10},pins:[{lat:20,lon:10}]} };
  const m=trackModel(s,'approach'); assert.ok(m.mapPoints[1].x>m.mapPoints[0].x);
  for(const p of m.mapPoints) assert.ok(p.x>=8&&p.x<=92.001&&p.y>=8&&p.y<=92.001);
  assert.ok(texts(trackView(s,'approach')).includes('No recorded elevation samples.'));
});


test('Overall also leaves unlocated paused time disconnected without losing recorded points', () => {
  const s = { ...base, pausedMs: 5000 };
  const model = trackModel(s);
  assert.equal(model.pauseLocationsKnown, false);
  assert.equal(model.gps.length, 4); assert.equal(model.heights.length, 4);
  assert.equal(model.mapSegments.length, 0); assert.equal(model.profileSegments.length, 0);
  assert.equal(model.metres, 0); assert.equal(model.ascent, 0); assert.equal(model.descent, 0);
  assert.ok(texts(trackView(s)).some(label => label.includes('Pause timing unavailable')));
});

test('phase discovery only extracts validated rows without reading projection context or attempts', () => {
  const s = { ...base, tracePhases: ['rest', 'climb', 'prep', 'approach'] };
  Object.defineProperty(s, 'gps', { get() { throw Error('Discovery must not project'); } });
  Object.defineProperty(s, 'attempts', { get() { throw Error('Discovery must not process attempts'); } });
  assert.deepEqual(trackPhases(s), ['approach', 'prep', 'climb', 'rest']);
});

test('one recorded location uses singular wording in Overall and selected phase', () => {
  const s = { mode: 'Outdoor', trace: [[0, null, null, 40, 10]], tracePhases: ['approach'] };
  for (const phase of [null, 'approach']) assert.ok(texts(trackView(s, phase)).includes('1 recorded location · 0 m connected track'));
});


function courseFrame(changes = {}, mapChanges = {}) {
  const frame = { mode: 'Outdoor', startedAt: 0, at: 100000 };
  frame.map = validateLiveMap({
    fix: { lat: 40, lon: 10 }, fixAt: 99000, start: null, pins: [],
    course: { direction: 'forward', limited: false, path: [[9.9998, 40], [10.0002, 40], [10.0004, 40.0002]],
      target: 1, more: false, offTrackMetres: 0, remaining: 120, progress: 0.4, arrived: false,
      waypoint: { name: '<Creek>', metres: 20, ascent: 0, at: false },
      hill: { number: 2, grade: -3, average: -6, remaining: 50, change: -2, percent: 35 }, ...changes },
    ...mapChanges,
  }, frame.startedAt, frame.at);
  return frame;
}
const layer = (map, color) => map.children.filter(node => node.props.style.backgroundColor === color || node.props.style.backgroundImage?.includes(color));
const fixMarker = map => map.children.find(node => node.props.style.border === '1px solid #ffffff');
const targetMarker = map => map.children.find(node => node.type === 'Text' && node.children[0] === 'NEXT');

function boundedLiveMap(tree) {
  const map = panels(tree)[0];
  for (const node of map.children) {
    const style = node.props.style;
    for (const value of [style.left, style.top]) {
      assert.match(value, /%$/);
      assert.ok(Number.isFinite(parseFloat(value)) && parseFloat(value) >= 0 && parseFloat(value) <= 100, value);
    }
  }
  assert.ok(nodes(tree).every(node => node.type === 'View' || node.type === 'Text'));
  return map;
}

test('validated watch course overlays only supplied adjacent points with a real target and planned guidance', () => {
  const frame = courseFrame(), path = [[90000, 40, 9.9998], [95000, 40, 10.0002]];
  const before = JSON.stringify({ frame, path });
  const area = { get routes() { assert.fail('Watch course must suppress phone reference geometry'); } };
  const tree = liveTrackView(frame, path, area), labels = texts(tree), map = boundedLiveMap(tree);
  assert.ok(labels.includes('Watch course · Forward'));
  assert.ok(labels.includes('120 m remaining · 40% progress'));
  assert.ok(labels.includes('Next <Creek> · 20 m · 0 m planned ascent'));
  assert.ok(labels.includes('Hill 2 · 50 m planned remaining · −2 m change'));
  assert.ok(labels.includes('35% hill progress · −3% current grade · −6% average grade'));
  assert.equal(layer(map, '#ffb86b').length, 2);
  assert.equal(layer(map, '#72dce8').length, 1);
  assert.ok(map.children.indexOf(layer(map, '#ffb86b')[0]) < map.children.indexOf(layer(map, '#72dce8')[0]));
  assert.ok(parseFloat(layer(map, '#ffb86b')[0].props.style.height) > parseFloat(layer(map, '#72dce8')[0].props.style.height), 'broader course remains visible beneath overlapping trail');
  assert.ok(targetMarker(map));
  assert.ok(map.children.indexOf(fixMarker(map)) > map.children.indexOf(targetMarker(map)));
  assert.ok(!labels.some(label => label.includes('Phone reference') || label.includes('Nearest area route')));
  assert.equal(JSON.stringify({ frame, path }), before);
});

test('course focus fits course and fix, omits outside context and never reconnects filtered trail rows', () => {
  const frame = courseFrame({}, {
    start: { lat: 41, lon: 11 }, pins: [{ lat: 41, lon: 11 }, { lat: 40, lon: 10.0001 }],
  });
  const path = [[60000, 40, 10], [65000, 41, 11], [70000, 40, 10.0002], null,
    [80000, 40.0001, 10.0002], [100000, 40, 10.0001]];
  const overview = liveTrackView(frame, path, null), focused = liveTrackView(frame, path, null, true);
  const map = boundedLiveMap(focused), labels = texts(focused);
  assert.equal(layer(map, '#ffb86b').length, 2);
  assert.equal(layer(map, '#72dce8').length, 4, 'only isolated inside trail observations remain');
  assert.ok(layer(map, '#72dce8').every(node => node.props.style.borderRadius === '50%'), 'no filtered shortcut edge');
  assert.ok(labels.includes('4 of 5 last sampled positions · gaps left open'));
  assert.ok(labels.includes('Course focus · 3 points outside view'));
  assert.ok(!labels.includes('T')); assert.ok(!labels.includes('1')); assert.ok(labels.includes('2'));
  assert.ok(labels.includes('1 saved pin · original pin numbers'));
  assert.ok(!labels.some(label => label.includes('numbered by display order')));
  assert.ok(texts(overview).includes('T')); assert.ok(texts(overview).includes('1'));
  assert.notEqual(targetMarker(map).props.style.left, targetMarker(panels(overview)[0]).props.style.left);
  assert.ok(Math.abs(parseFloat(targetMarker(map).props.style.left) - parseFloat(fixMarker(map).props.style.left)) > 10);
});

test('forward reverse and return targets follow watch order with more and limited disclosures', () => {
  for (const direction of ['forward', 'reverse', 'return']) {
    const path = direction === 'forward' ? [[10, 40], [10.001, 40]] : [[10.001, 40], [10, 40]];
    const frame = courseFrame({ direction, limited: direction === 'return', path, target: 1, more: true,
      waypoint: direction === 'return' ? null : { name: 'Stop', metres: 5, ascent: null, at: false }, hill: null },
    { fix: { lat: 40, lon: 10.0005 } });
    const tree = liveTrackView(frame, [], null, true), map = boundedLiveMap(tree), labels = texts(tree);
    assert.ok(labels.includes('Watch course · ' + direction[0].toUpperCase() + direction.slice(1)));
    assert.ok(labels.includes('Course window · more points ahead'));
    assert.equal(labels.includes('Limited return course'), direction === 'return');
    assert.equal(parseFloat(targetMarker(map).props.style.left) > parseFloat(fixMarker(map).props.style.left), direction === 'forward');
    if (direction !== 'return') assert.ok(labels.includes('Next Stop · 5 m · ascent unavailable'));
  }
});

test('off-course threshold suppresses guidance, while arrival and at-waypoint preserve meaningful zeros', () => {
  const off = liveTrackView(courseFrame({ offTrackMetres: 20.1, remaining: null, progress: null,
    arrived: false, waypoint: null, hill: null }), [], null);
  const labels = texts(off);
  assert.ok(labels.includes('Off course · 20.1 m deviation'));
  assert.ok(!labels.some(label => label.includes('remaining') || label.includes('progress') || label.includes('Hill ') || label.includes('<Creek>')));
  const edge = liveTrackView(courseFrame({ offTrackMetres: 20 }), [], null);
  assert.ok(texts(edge).includes('120 m remaining · 40% progress'));
  const arrived = liveTrackView(courseFrame({ remaining: 0, progress: 1, arrived: true,
    waypoint: { name: 'Summit', metres: 0, ascent: 0, at: true },
    hill: { number: 1, grade: 0, average: 6, remaining: 0, change: 0, percent: 100 } }), [], null);
  assert.ok(texts(arrived).includes('0 m remaining · 100% progress · Arrived'));
  assert.ok(texts(arrived).includes('At Summit · 0 m · 0 m planned ascent'));
  assert.ok(texts(arrived).includes('Hill 1 · 0 m planned remaining · 0 m change'));
  assert.ok(texts(arrived).includes('100% hill progress · 0% current grade · +6% average grade'));
});

test('single-point course has only its actual target and coincident fix stays above all markers', () => {
  const point = { lat: 40, lon: 10 };
  const frame = courseFrame({ path: [[10, 40]], target: 0, hill: null, waypoint: null }, { start: point, pins: [point] });
  const tree = liveTrackView(frame, [null, [90000, 40, 10]], null, true), map = boundedLiveMap(tree);
  assert.equal(layer(map, '#ffb86b').length, 0, 'one course vertex cannot form an edge');
  const target = targetMarker(map), fix = fixMarker(map);
  assert.ok(target); assert.ok(fix);
  assert.notEqual(target.props.style.left, fix.props.style.left);
  assert.ok(map.children.indexOf(fix) > map.children.indexOf(target));
  assert.ok(map.children.indexOf(fix) > map.children.findIndex(node => node.children[0] === '1'));
  assert.ok(map.children.indexOf(target) > map.children.findIndex(node => node.children[0] === 'T'));
});

test('course focus preserves antimeridian scale and never expands into a world-spanning line', () => {
  const frame = courseFrame({ path: [[179.999, 0], [-179.999, 0], [-179.999, 0.002]],
    target: 1, hill: null, waypoint: null }, { fix: { lat: 0, lon: 179.999 } });
  const map = boundedLiveMap(liveTrackView(frame, [], null, true));
  const edges = layer(map, '#ffb86b');
  assert.equal(edges.length, 2);
  assert.ok(Math.abs(parseFloat(edges[0].props.style.width) - parseFloat(edges[1].props.style.height)) < 0.01);
  assert.ok(parseFloat(targetMarker(map).props.style.left) > parseFloat(fixMarker(map).props.style.left));
});

test('course guidance uses only a five-second fix, retains native legacy fallback and bounds maximum course windows', () => {
  const frame = courseFrame({}, { fixAt: 95000 });
  assert.ok(texts(liveTrackView(frame, [], null)).includes('Watch course · Forward'));
  const expired = { ...frame, at: frame.at + 1 };
  const stale = liveTrackView(expired, [], null, true);
  assert.ok(texts(stale).includes('CURRENT GPS FIX'));
  assert.ok(!texts(stale).some(label => label.includes('Watch course') || label.includes('Hill ') || label === 'NEXT'));
  const legacy = { at: 100000, map: validateLiveMap({ fix: { lat: 40, lon: 10 }, fixAt: 99000, start: null, pins: [] }, 0, 100000) };
  const area = { name: 'Reference', routes: [], approach: [[10, 40], [10.001, 40]] };
  assert.deepEqual(liveTrackView(legacy, [], area, true), liveTrackView(legacy, [], area));
  const maximum = courseFrame({ path: Array.from({ length: 40 }, (_, i) => [10 + i / 10000, 40]), target: 1, hill: null, waypoint: null, more: true },
    { pins: Array.from({ length: 12 }, (_, i) => ({ lat: 40, lon: 10 + i / 10000 })) });
  const path = Array.from({ length: 120 }, (_, i) => [i * 5000, 40, 10 + i / 10000]);
  const tree = liveTrackView(maximum, path, area);
  assert.equal(layer(panels(tree)[0], '#ffb86b').length, 39);
  assert.equal(layer(panels(tree)[0], '#72dce8').length, 119);
  assert.ok(nodes(tree).length < 240, nodes(tree).length);
});


test('NEXT labels stay inset at either edge while the actual target remains at the supplied point', () => {
  for (const target of [0, 1]) {
    const frame = courseFrame({ path: [[10, 40], [10.001, 40]], target, hill: null, waypoint: null },
      { fix: { lat: 40, lon: 10.0005 } });
    const map = boundedLiveMap(liveTrackView(frame, [], null, true));
    const label = targetMarker(map);
    const diamond = map.children.find(node => node.type === 'Text' && node.children[0] === '◆');
    assert.equal(Number.parseFloat(label.props.style.left), target ? 88 : 12);
    assert.equal(Number.parseFloat(diamond.props.style.left), target ? 92 : 8);
    assert.equal(label.props.style.transform, 'translate(-50%, -50%)');
    assert.ok(map.children.indexOf(fixMarker(map)) > map.children.indexOf(label));
  }
});

test('focus omission copy uses singular and hill signs retain tiny nonzero measurements and true zero', () => {
  const frame = courseFrame({ hill: { number: 1, grade: -0.001, average: -0.02, remaining: 1, change: -0.004, percent: 0 } },
    { pins: [{ lat: 41, lon: 11 }] });
  const labels = texts(liveTrackView(frame, [], null, true));
  assert.ok(labels.includes('Course focus · 1 point outside view'));
  assert.ok(labels.includes('Hill 1 · 1 m planned remaining · −0.004 m change'));
  assert.ok(labels.includes('0% hill progress · −0.001% current grade · −0.02% average grade'));
  const positive = courseFrame({ hill: { number: 1, grade: 0.001, average: 0.02, remaining: 0, change: 0.004, percent: 100 } });
  assert.ok(texts(liveTrackView(positive, [], null)).includes('100% hill progress · +0.001% current grade · +0.02% average grade'));
  const zero = courseFrame({ hill: { number: 1, grade: 0, average: -1, remaining: 0, change: 0, percent: 0 } });
  const zeroLabels = texts(liveTrackView(zero, [], null));
  assert.ok(zeroLabels.includes('Hill 1 · 0 m planned remaining · 0 m change'));
  assert.ok(zeroLabels.includes('0% hill progress · 0% current grade · −1% average grade'));
  assert.ok(!zeroLabels.some(label => /[+−]0(?:%| m)/.test(label)));
});


const effortSession = extra => ({ mode: 'Outdoor', startedAt: 1000, finishedAt: 41000, pausedMs: 0,
  trace: [[0, 100, -10, 40, 10], [5, 150, 0, 40, 10.0001], [10, 150, 20, 40, 10.0002],
    [15, null, 20, null, null], [20, 0, null, 40, 10.0004], [30, 120, null, 40, 10.0005]],
  tracePhases: ['approach', 'climb', 'climb', 'rest', 'climb', 'unknown'],
  traceHrSources: ['watch', 'strap', 'strap', 'watch', 'strap', 'watch'], ...extra });
const rings = tree => nodes(tree).filter(node => node.props.style.border === '2px solid #ffffff');
const cursors = tree => nodes(tree).filter(node => node.props.style.backgroundColor === '#ffffff' && node.props.style.width === '1px');

test('effort samples use actual slots, earliest extrema and full wall time with private source labels', () => {
  const s = effortSession(), before = JSON.stringify(s);
  const result = effortProfile(s);
  assert.equal(result.seconds, 40); assert.equal(result.peak, 1); assert.equal(result.high, 2);
  assert.equal(result.pauseLocationsKnown, true); assert.equal(result.truncated, false);
  assert.deepEqual(result.samples.map(sample => sample.index), [0, 1, 2, 3, 5]);
  assert.deepEqual(result.samples[1], { index: 1, time: 5, bpm: 150, altitude: 0, phase: 'climb',
    geo: { lat: 40, lon: 10.0001 }, source: 'strap' });
  assert.equal(result.samples[3].source, null); assert.equal(result.samples[4].phase, 'recorded');
  assert.deepEqual(effortProfile(s, 'climb').samples.map(sample => sample.index), [1, 2]);
  assert.deepEqual(effortProfile(s, 'recorded').samples.map(sample => sample.index), [5]);
  assert.equal(effortProfile(s, 'descent'), null); assert.equal(effortProfile(s, 'bad'), null);
  result.samples[0].geo.lat = 0; result.samples[1].bpm = 1;
  assert.equal(JSON.stringify(s), before);
});

test('effort accepts HR and height independently in all modes without leaking indoor or Hangboard GPS', () => {
  for (const mode of ['Outdoor', 'Boulder', 'Indoor', 'Hangboard']) {
    const s = effortSession({ mode }), result = effortProfile(s);
    assert.equal(result.samples.length, 5);
    assert.equal(result.samples[0].geo !== null, ['Outdoor', 'Boulder'].includes(mode));
    if (!['Outdoor', 'Boulder'].includes(mode)) {
      assert.equal(trackModel(s), null); assert.deepEqual(trackPhases(s), []);
      assert.ok(result.samples.every(sample => sample.geo === null));
    }
  }
  const hr = effortProfile(effortSession({ trace: [[5, 254, null, null, null]] }));
  assert.equal(hr.high, -1); assert.equal(hr.peak, 0);
  const altitude = effortProfile(effortSession({ trace: [[5, 255, 0, null, null]] }));
  assert.equal(altitude.peak, -1); assert.equal(altitude.high, 0); assert.equal(altitude.samples[0].bpm, null);
  for (const s of [null, {}, effortSession({ startedAt: null }), effortSession({ finishedAt: Infinity }),
    effortSession({ finishedAt: 0 }), effortSession({ trace: [[5, 0, null, 40, 10]] })]) assert.equal(effortProfile(s), null);
});

test('source alignment requires the full exact trace length and valid HR at its own slot', () => {
  const trace = [[0, 100, 0, null, null], [5, null, 1, null, null], [10, 255, 2, null, null]];
  for (const traceHrSources of [undefined, {}, ['watch'], ['watch', 'strap', 'watch', 'strap']]) {
    assert.ok(effortProfile(effortSession({ trace, traceHrSources })).samples.every(sample => sample.source === null));
  }
  for (const source of ['PRIVATE', { name: 'PRIVATE' }, null]) {
    assert.equal(effortProfile(effortSession({ trace, traceHrSources: [source, 'strap', 'watch'] })).samples[0].source, null);
  }
  const sparse = Array(3); sparse[1] = 'strap';
  assert.equal(effortProfile(effortSession({ trace, traceHrSources: sparse })).samples[0].source, null);
  const valid = effortProfile(effortSession({ trace, traceHrSources: ['watch', 'strap', 'watch'] }));
  assert.deepEqual(valid.samples.map(sample => sample.source), ['watch', null, null]);
  assert.doesNotMatch(JSON.stringify(valid), /PRIVATE|address|deviceName/);
});

test('effort excludes located pauses and malformed times while retaining unknown-pause observations', () => {
  const s = effortSession({ pauses: [[6000, 16000]], pausedMs: 10000 });
  const result = effortProfile(s);
  assert.deepEqual(result.samples.map(sample => sample.index), [0, 3, 5]);
  assert.equal(result.seconds, 40); assert.equal(s.pausedMs, 10000);
  const unknown = effortProfile(effortSession({ pausedMs: 10000 }));
  assert.equal(unknown.pauseLocationsKnown, false); assert.equal(unknown.samples.length, 5);
  const malformed = effortSession({ trace: [[0, 100, 0], [0, 200, 10], [10, 110, 5], [5, 220, 90],
    [NaN, 250, 100], [-1, 250, 100], [50, 250, 100], null, [20, 120, 10]] });
  assert.deepEqual(effortProfile(malformed).samples.map(sample => sample.index), [0, 2, 8]);
  assert.deepEqual(effortProfile(malformed).samples.map(sample => sample.time), [0, 10, 20]);
});

test('effort stays dense within original 240 slots and exact full-array source alignment', () => {
  const trace = Array.from({ length: 260 }, (_, i) => [i, i === 239 ? 200 : 100, i, 40, 10]);
  delete trace[1];
  const s = effortSession({ finishedAt: 301000, trace, traceHrSources: Array(260).fill('strap') });
  const result = effortProfile(s);
  assert.equal(result.truncated, true); assert.equal(result.samples.length, 239);
  assert.equal(result.samples.at(-1).index, 239); assert.equal(result.peak, 238); assert.equal(result.high, 238);
  assert.equal(result.samples.at(-1).source, 'strap');
  assert.ok(result.samples.every((sample, i) => Object.hasOwn(result.samples, i)));
  assert.equal(effortProfile({ ...s, traceHrSources: Array(240).fill('strap') }).samples[0].source, null);
});

test('attempt matching keeps absolute indices, inclusive unique endpoints and grouped timing only', () => {
  const s = effortSession({ attempts: [null, { startedAt: 6000, finishedAt: 11000, pitchCount: 3 },
    { startedAt: 16000, finishedAt: 21000 }, { startedAt: 500, finishedAt: 1000 }, { startedAt: 30000, finishedAt: null }] });
  const sample = { time: 5, phase: 'climb' }, before = JSON.stringify(s);
  assert.equal(effortAttempt(s, sample), 1); assert.equal(effortAttempt(s, { ...sample, time: 10 }), 1);
  assert.equal(effortAttempt(s, { ...sample, time: 15, phase: 'recorded' }), 2);
  assert.equal(effortAttempt(s, { ...sample, time: 12 }), -1);
  assert.equal(effortAttempt({ ...s, attempts: [{ startedAt: 6000, finishedAt: 11000 }, { startedAt: 11000, finishedAt: 16000 }] }, { ...sample, time: 10 }), -1);
  assert.equal(effortAttempt({ ...s, attempts: [{ startedAt: 6000, finishedAt: 16000 }, { startedAt: 10000, finishedAt: 20000 }] }, { ...sample, time: 10 }), -1);
  for (const phase of ['rest', 'approach', 'prep', 'descent', 'unknown', null]) assert.equal(effortAttempt(s, { ...sample, phase }), -1);
  assert.equal(effortAttempt({ ...s, pausedMs: 1000 }, sample), -1);
  assert.equal(effortAttempt({ ...s, pausedMs: 1000, pauses: [[6000, 7000]] }, sample), -1);
  for (const time of [NaN, Infinity, -1, 41, '5']) assert.equal(effortAttempt(s, { ...sample, time }), -1);
  assert.equal(JSON.stringify(s), before);
  const bad = { ...s, startedAt: NaN };
  Object.defineProperty(bad, 'pauses', { get() { assert.fail('Invalid sessions must not scan pauses'); } });
  assert.equal(effortAttempt(bad, sample), -1);
});

test('selected original slot adds only existing map/profile highlights and preserves full-time axes', () => {
  const s = effortSession(), before = JSON.stringify(s), model = trackModel(s), tree = trackView(s, null, 1);
  const [map, profile] = panels(tree), selected = model.mapPoints.find(point => point.row === model.rows[1]);
  assert.equal(rings(map).length, 1); assert.equal(rings(profile).length, 1); assert.equal(cursors(profile).length, 1);
  assert.equal(rings(map)[0].props.style.left, `${selected.x}%`);
  assert.equal(cursors(profile)[0].props.style.left, '17%');
  for (const slot of [null, -1, 0.5, '1', 4, 99, 240]) {
    const unselected = trackView(s, null, slot);
    assert.equal(rings(unselected).length, 0); assert.equal(cursors(unselected).length, 0);
  }
  assert.equal(rings(trackView(s, 'rest', 1)).length, 0);
  const hrOnly = trackView(s, null, 5);
  assert.equal(rings(panels(hrOnly)[0]).length, 1); assert.equal(rings(panels(hrOnly)[1]).length, 0);
  assert.equal(cursors(panels(hrOnly)[1]).length, 1);
  const paused = { ...s, pausedMs: 10000, pauses: [[6000, 16000]] };
  assert.equal(rings(trackView(paused, null, 1)).length, 0);
  const missing = { ...s, trace: s.trace.slice() }; delete missing.trace[1];
  assert.equal(rings(trackView(missing, null, 1)).length, 0);
  assert.equal(JSON.stringify(s), before);
});


test('imported and summary-only recordings use only retained measured observations', () => {
  const imported = effortSession({ imported: { format: 'FIT', sourceSamples: 999, avgHeartRate: 200, maxHeartRate: 220 },
    hrSum: 900, hrCount: 3, hrMax: 250, durations: { approach: 1000, descent: 0 } });
  const before = JSON.stringify(imported), profile = effortProfile(imported);
  assert.equal(profile.samples[profile.peak].bpm, 150);
  assert.equal(profile.seconds, 40);
  assert.equal(effortProfile({ ...imported, trace: [] }), null);
  for (const trace of [undefined, null, {}]) assert.equal(effortProfile({ ...imported, trace, traceHrSources: [] }), null);
  assert.doesNotMatch(JSON.stringify(profile), /imported|sourceSamples|avgHeartRate|hrSum|durations/);
  assert.equal(JSON.stringify(imported), before);
  const legacyKeys = ['seconds', 'rows', 'gps', 'pins', 'routes', 'routeCount', 'trailhead', 'project', 'mapPoints', 'mapSegments',
    'heights', 'min', 'max', 'profilePoint', 'profileSegments', 'metres', 'ascent', 'descent', 'pauseLocationsKnown', 'phases'];
  assert.deepEqual(Object.keys(trackModel(imported)), legacyKeys);
  assert.deepEqual(Object.keys(trackModel(imported).rows[0]), ['time', 'geo', 'altitude', 'phase']);
});
