import test from 'node:test';
import assert from 'node:assert/strict';
import { trackModel, trackView, trackPhases, liveTrackView } from '../setting/track.js';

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
