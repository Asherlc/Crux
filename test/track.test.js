import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validFix, rangeTo } from '../common/outdoor.js';

const source = readFileSync(new URL('../setting/track.js', import.meta.url), 'utf8');
const { trackModel, trackView } = new Function('View', 'Text', 'validFix', 'rangeTo',
  source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn {trackModel, trackView};')(
  (props, children) => ({type:'View',props,children}), (props, children) => ({type:'Text',props,children}), validFix, rangeTo);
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
