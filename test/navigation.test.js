import test from 'node:test';
import assert from 'node:assert/strict';
import { navigation, returnPath, drawNavigation, formatDistance } from '../common/navigation.js';

const path = [[10, 40, 100], [10.001, 40, 120], [10.002, 40, null], [10.003, 40, 110]];
const trace = path.map((p, i) => [i * 10, null, p[2], p[1], p[0]]);
const session = { trace, gps: { start: { lat: 40, lon: 10 } } };
function canvas() {
  return { lines: [], paint: null, setPaint(p) { this.paint = p; }, drawLine(l) {
    assert.ok(this.paint && Number.isFinite(this.paint.color));
    Object.values(l).forEach(n => assert.ok(Number.isFinite(n)));
    assert.ok(l.x1 >= 0 && l.x1 <= 327 && l.x2 >= 0 && l.x2 <= 327);
    assert.ok(l.y1 >= 0 && l.y1 <= 205 && l.y2 >= 0 && l.y2 <= 205);
    this.lines.push({ ...l, ...this.paint });
  } };
}

test('approach follows order, advances only nearby next waypoint, supports manual cursor', () => {
  const area = { approach: path };
  const first = navigation(session, area, { lat: 40, lon: 10 }, 'approach');
  assert.equal(first.cursor, 1);
  assert.deepEqual(first.target, path[1]);
  assert.ok(Math.abs(first.bearing - 90) < 0.01);
  assert.ok(first.remaining > first.distance * 2.9);
  const nearLast = navigation(session, area, { lat: 40, lon: 10.003 }, 'approach');
  assert.equal(nearLast.cursor, 0); // no skipping ahead to the nearest point
  assert.equal(nearLast.arrived, false);
  assert.equal(navigation(session, area, { lat: 40, lon: 10.003 }, 'approach', 3).arrived, true);
  assert.equal(navigation(session, area, null, 'approach', 200).cursor, 3);
});

test('return snapshot is reverse order, includes trailhead, filters jitter and stays detached', () => {
  const s = { trace: [[0,null,100,40,10.001], [1,null,101,40,10.001001], [2,null,110,40,10.002]], gps: session.gps };
  const frozen = returnPath(s);
  assert.deepEqual(frozen, [[10.002,40,110], [10.001,40,100], [10,40,null]]);
  s.returnPath = frozen;
  s.trace.push([3,null,140,41,11]);
  const model = navigation(s, null, { lat: 40, lon: 10.002 }, 'return');
  assert.equal(model.cursor, 1);
  assert.deepEqual(model.path, frozen);
  assert.ok(model.bearing > 269 && model.bearing < 271);
  model.path[0][0] = 99;
  assert.equal(frozen[0][0], 10.002);
  assert.deepEqual(returnPath({ trace: [[0,null,null,null,null]] }), []);
  assert.deepEqual(returnPath(session).slice(-1), [[10,40,null]]);
});

test('missing fix never reuses session coordinates and empty paths have explicit labels', () => {
  const m = navigation(session, { approach: path }, null, 'approach');
  assert.equal(m.fix, null);
  assert.equal(m.distance, null);
  assert.equal(m.remaining, null);
  assert.match(m.status, /Waiting for GPS/);
  assert.match(navigation({}, null, null, 'track').status, /No recorded track/);
  assert.match(navigation(session, null, null, 'return').status, /No return track/);
  assert.match(navigation({}, {}, null, 'approach').status, /No approach/);
  assert.equal(navigation(session, {}, { lat: NaN, lon: 1 }, 'track').fix, null);
  assert.equal(navigation(session, {}, null, 'track').cursor, 0);
});

test('off-track distance uses nearest segment rather than distant vertices', () => {
  const area = { approach: [path[0], path[3]] };
  const on = navigation({}, area, { lat: 40, lon: 10.0015 }, 'approach');
  assert.ok(on.distance > 100);
  assert.ok(on.offTrackMetres < 0.1);
  assert.equal(on.offTrack, false);
  const off = navigation({}, area, { lat: 40.001, lon: 10.0015 }, 'approach');
  assert.ok(off.offTrackMetres > 100);
  assert.equal(off.offTrack, true);
});

test('map renders layers in bounds, preserves north-up aspect and crosses dateline locally', () => {
  const m = navigation(session, { approach: path, routes: [{ point: { lat:40, lon:10.002 } }], lines: [path] }, { lat:40, lon:10 }, 'approach');
  const c = canvas();
  drawNavigation(c, m);
  for (const color of [0x536479, 0xff806f, 0x55dce0, 0xc4ed76, 0xffd166, 0xffffff]) assert.ok(c.lines.some(l => l.color === color));
  const square = [[179.999,0,null],[-179.999,0,null],[-179.999,0.002,null]];
  const d = canvas();
  drawNavigation(d, navigation({}, { approach:square }, null, 'approach'));
  const segments = d.lines.filter(l => l.color === 0xc4ed76);
  assert.ok(segments[0].x2 > segments[0].x1);
  assert.ok(segments[1].y2 < segments[1].y1);
  assert.ok(Math.abs((segments[0].x2 - segments[0].x1) - (segments[1].y1 - segments[1].y2)) <= 1);
  const singleton = canvas();
  drawNavigation(singleton, navigation({}, { approach: [path[0]] }, { lat:40,lon:10 }, 'approach'));
  assert.ok(singleton.lines.length);
  drawNavigation(canvas(), navigation());
});

test('profile uses cumulative distance, preserves missing elevation gaps and handles flat data', () => {
  const m = navigation(session);
  assert.equal(m.minElevation, 100);
  assert.equal(m.maxElevation, 120);
  assert.match(m.profileSummary, /100–120/);
  assert.ok(m.cumulative[3] > m.cumulative[2]);
  const c = canvas();
  drawNavigation(c, m, true);
  assert.equal(c.lines.filter(l => l.color === 0xc4ed76 && Math.abs(l.x2-l.x1) > 1).length, 1);
  const empty = navigation({}, { approach: [[10,40,null], [11,40,null]] }, null, 'approach');
  assert.match(empty.profileSummary, /No elevation/);
  const e = canvas(); drawNavigation(e, empty, true); assert.equal(e.lines.length, 0);
  const flat = navigation({}, { approach: [[10,40,2], [10.001,40,2]] }, null, 'approach');
  drawNavigation(canvas(), flat, true);
});

test('track reports distance and locations without navigation or target markers', () => {
  const m = navigation(session, {}, {lat:41,lon:11}, 'track');
  assert.equal(m.target, null);
  assert.equal(m.distance, null);
  assert.equal(m.bearing, null);
  assert.equal(m.remaining, null);
  assert.equal(m.offTrack, false);
  assert.equal(m.arrived, false);
  assert.equal(m.locationCount, 4);
  assert.ok(m.totalDistance > 250);
  assert.match(m.summary, /4 locations/);
  assert.equal(m.status, 'Recorded track');
  const c = canvas(); drawNavigation(c, m);
  assert.equal(c.lines.some(l => l.color === 0xffd166), false);
  assert.equal(navigation({}, {lines:[path]}, null, 'track').status, 'Area overview');
  assert.equal(navigation({}, {routes:[{point:{lat:40,lon:10}}]}, null, 'track').status, 'Area overview');
});

test('selected paths remain readable with remote area or recorded trail', () => {
  const remote = [[20,50,0], [20.01,50.01,0]];
  for (const mode of ['track', 'return', 'approach']) {
    const s = mode === 'approach' ? { trace:remote.map(p => [0,null,p[2],p[1],p[0]]) } : {...session, returnPath:returnPath(session)};
    const area = {approach:path, lines:[remote], routes:[{point:{lat:50,lon:20}}]};
    const m = navigation(s, area, {lat:50,lon:20}, mode);
    const c = canvas(); drawNavigation(c, m);
    const route = c.lines.filter(l => l.color === 0xc4ed76);
    assert.ok(route.length >= 3);
    const xs = route.flatMap(l => [l.x1,l.x2]);
    assert.ok(Math.max(...xs) - Math.min(...xs) >= 290);
    if (mode !== 'track') assert.equal(m.status, 'Outside map');
    assert.equal(c.lines.some(l => l.color === 0xff806f), false);
  }
});

test('contours draw minor and major brown lines behind overlays, clipping crossings at viewport edges', () => {
  const area = { approach:path, lines:[path], contours:[
    {elevation:120,points:[[9.99,40.0001],[10.01,40.0001]]},
    {elevation:200,points:[[9.99,40.0002],[10.01,40.0002]]},
    {elevation:300,points:[[9.99,41],[10.01,41]]}
  ] };
  const m=navigation(session,area,null,'approach');assert.equal(m.contourSummary,'Topo 120–300 m');
  const c=canvas();drawNavigation(c,m);
  const minor=c.lines.find(l => l.color===0x645442),major=c.lines.find(l => l.color===0x927553);
  assert.ok(minor);assert.ok(major);assert.equal(minor.line_width,1);assert.equal(major.line_width,2);
  assert.equal(minor.x1,2);assert.equal(minor.x2,325);
  assert.ok(c.lines.indexOf(major)<c.lines.findIndex(l => l.color===0x536479));
  assert.equal(c.lines.filter(l => l.color===0x927553).length,1); // remote parallel contour is rejected
  const only=navigation({}, {contours:area.contours}, null, 'track');
  assert.equal(only.status,'Area overview');drawNavigation(canvas(),only);
  assert.equal(navigation().contourSummary,'');
});

test('contour input is bounded and invalid optional contours do not break map rendering', () => {
  const many=Array.from({length:45},(_,i) => ({elevation:i*20,points:Array.from({length:30},(_,j) => [10+j/1000,40])}));
  const m=navigation({}, {approach:path,contours:many},null,'approach');
  assert.ok(m.contours.length<=40);assert.ok(m.contours.reduce((n,c) => n+c.points.length,0)<=560);
  const malformed=navigation({}, {contours:[null,{}, {elevation:NaN,points:[]}, {elevation:100,points:[[null,null]]}]});
  assert.equal(malformed.contourSummary,'');drawNavigation(canvas(),malformed);
});

test('reverse approach preserves downloaded order and reverses target and remaining traversal', () => {
  const area={approach:path};
  const m=navigation({},area,{lat:40,lon:10.003},'approach',0,{reverseApproach:true});
  assert.equal(m.cursor,1);assert.deepEqual(m.target,path[2]);assert.deepEqual(area.approach,path);
  assert.ok(m.bearing>269 && m.bearing<271);
  assert.deepEqual(m.path,path.slice().reverse());
});

test('heading-up uses recent movement and rotates eastbound travel upward with north-up fallback', () => {
  const options={headingUp:true,elapsedSeconds:30};
  const m=navigation(session,{}, {lat:40,lon:10.003},'track',0,options);
  assert.ok(Math.abs(m.heading-90)<0.01);assert.match(m.orientationLabel,/Heading-up/);
  const c=canvas();drawNavigation(c,m);const route=c.lines.find(l => l.color===0xc4ed76);
  assert.ok(route.y2<route.y1);assert.ok(Math.abs(route.x2-route.x1)<=1);
  for(const elapsedSeconds of [51,29,NaN]) {
    const fallback=navigation(session,{}, {lat:40,lon:10.003},'track',0,{headingUp:true,elapsedSeconds});
    assert.equal(fallback.heading,null);assert.match(fallback.orientationLabel,/North-up/);
  }
  for(const s of [
    {trace:[[0,null,0,40,10],[10,null,0,40,10.000001]]},
    {trace:[[0,null,0,40,10],[1,null,0,41,11]]},
    {trace:[[0,null,0,null,null],[10,null,0,40,10]]}
  ]) assert.equal(navigation(s,{}, {lat:s.trace[1][3],lon:s.trace[1][4]},'track',0,{headingUp:true,elapsedSeconds:s.trace[1][0]}).heading,null);
  assert.equal(navigation(session,{},null,'track',0,options).heading,null);
});

test('profiles total ascent/descent only across known heights and show route progress', () => {
  const points=[[10,40,100],[10.001,40,120],[10.002,40,null],[10.003,40,110],[10.004,40,105],[10.005,40,130]];
  const m=navigation({}, {approach:points}, {lat:40,lon:10.003},'approach',3);
  assert.equal(m.ascent,45);assert.equal(m.descent,5);assert.ok(m.totalDistance>400);
  assert.ok(Math.abs(m.climbProgress-0.6)<0.01);
  const c=canvas();drawNavigation(c,m,true);assert.ok(c.lines.some(l => l.color===0xffd166 && l.x1===l.x2));
  const reverse=navigation({}, {approach:points},null,'approach',0,{reverseApproach:true});
  assert.equal(reverse.ascent,5);assert.equal(reverse.descent,45);assert.equal(reverse.climbProgress,null);
  const arrived=navigation({}, {approach:points},{lat:40,lon:10.005},'approach',5);assert.equal(arrived.climbProgress,1);
  assert.equal(navigation(session).climbProgress,null);
});

test('recorded profile does not invent ascent or slopes across GPS gaps', () => {
  const m=navigation({trace:[[0,null,100,40,10],[10,null,150,null,null],[20,null,200,40,10.001],[30,null,210,40,10.002]]});
  assert.equal(m.ascent,10);assert.equal(m.descent,0);assert.deepEqual(m.profileGaps,[1]);
  const c=canvas();drawNavigation(c,m,true);
  assert.equal(c.lines.filter(l => l.color===0xc4ed76 && Math.abs(l.x2-l.x1)>1).length,1);
});

test('heading never spans a pause or missing GPS and needs two real positions after resume', () => {
  const s={startedAt:1000,phase:'paused',trace:[[0,null,0,40,10],[10,null,0,40,10.0001]]};
  const fix={lat:40,lon:10.0001};const opts={headingUp:true,elapsedSeconds:10};
  assert.equal(navigation(s,{},fix,'track',0,opts).heading,null);
  s.phase='rest';s.pauses=[[11000,12000]];
  assert.equal(navigation(s,{},fix,'track',0,{...opts,elapsedSeconds:12}).heading,null);
  s.trace.push([15,null,0,40,10.0002]);
  assert.equal(navigation(s,{}, {lat:40,lon:10.0002},'track',0,{...opts,elapsedSeconds:15}).heading,null);
  s.trace.push([25,null,0,40,10.0003]);
  assert.ok(navigation(s,{}, {lat:40,lon:10.0003},'track',0,{...opts,elapsedSeconds:25}).heading>89);
  s.trace.push([26,null,0,null,null],[30,null,0,40,10.0004]);
  assert.equal(navigation(s,{}, {lat:40,lon:10.0004},'track',0,{...opts,elapsedSeconds:30}).heading,null);
  s.trace.push([40,null,0,40,10.0005]);
  assert.ok(navigation(s,{}, {lat:40,lon:10.0005},'track',0,{...opts,elapsedSeconds:40}).heading>89);
  s.phase='finished';assert.equal(navigation(s,{},fix,'track',0,opts).heading,null);
});

test('map distance labels switch to decimal and whole kilometres without changing metre values', () => {
  for (const [metres,label] of [[0,'0 m'],[999,'999 m'],[1000,'1.0 km'],[1234,'1.2 km'],[99900,'99.9 km'],[100000,'100 km'],[10045470,'10045 km']]) {
    assert.equal(formatDistance(metres),label);
  }
  for(const missing of [null,NaN,Infinity,-1]) assert.equal(formatDistance(missing),'—');
  const remote=navigation({}, {approach:path}, {lat:37,lon:-122},'approach');
  assert.ok(remote.distance>1000000);assert.ok(remote.remaining>=remote.distance);
  assert.match(remote.summary,/^\d+ km · \d+° true$/);assert.equal(remote.climbProgress,null);
  const recorded=navigation({trace:[[0,null,100,40,10],[10,null,1600,40,10.02]]});
  assert.match(recorded.summary,/^1\.7 km · 2 locations$/);
  assert.ok(recorded.totalDistance>1700 && recorded.totalDistance<1710);assert.equal(recorded.ascent,1500);
});

test('progress is missing off the map, without a fix, or without a path and never draws a false marker', () => {
  const far=navigation({}, {approach:path}, {lat:41,lon:11}, 'approach',1);
  assert.equal(far.outsideMap,true);assert.equal(far.climbProgress,null);
  const c=canvas();drawNavigation(c,far,true);assert.equal(c.lines.some(l => l.color===0xffd166),false);
  assert.equal(navigation({}, {approach:path},null,'approach').climbProgress,null);
  assert.equal(navigation({}, {},{lat:40,lon:10},'approach').climbProgress,null);
  const near=navigation({}, {approach:path},{lat:40,lon:10.001},'approach',1);
  assert.equal(near.outsideMap,false);assert.ok(near.climbProgress>0);
});
