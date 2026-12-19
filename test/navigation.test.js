import test from 'node:test';
import assert from 'node:assert/strict';
import { navigation, returnPath, returnLimited, drawNavigation, formatDistance } from '../common/navigation.js';
import { courseHills } from '../common/hills.js';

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

test('approach duplicate coordinates break elevation profiles and waypoint gain without changing travel geometry', () => {
  const approach = [[-119, 37, 10], [-119, 37.0009, 20], [-119, 37.0009, 120], [-119, 37.0018, 130]];
  for (const mode of ['Outdoor', 'Boulder']) for (const reverseApproach of [false, true]) {
    const waypoints = [{ index: reverseApproach ? 0 : 3, name: 'Last stop', alert: true }];
    const fix = { lon: -119, lat: reverseApproach ? 37.00135 : 37.00045 };
    const model = navigation({ mode }, { approach, waypoints }, fix, 'approach', 0, { reverseApproach, join: true });
    const hills = courseHills(model.path, model.cumulative);
    assert.deepEqual(model.path, reverseApproach ? approach.slice().reverse() : approach);
    assert.deepEqual(model.trailGaps, []);
    assert.deepEqual(model.profileGaps, [2]);
    assert.equal(model.ascent, hills.gain); assert.equal(model.descent, hills.loss);
    assert.equal(hills.complete, false);
    assert.equal(model.ascent + model.descent, 20);
    assert.equal(model.sections[0].ascent, null); assert.equal(model.nextWaypoint.ascent, null);
    assert.equal(model.sections[0].alert, true);
    assert.ok(model.projection && model.projection.metres < 1);
    assert.equal(model.totalDistance, hills.distance);
    const after = navigation({ mode }, { approach, waypoints }, { lon: -119, lat: reverseApproach ? 37.00045 : 37.00135 }, 'approach', 0, { reverseApproach, join: true });
    assert.equal(after.projection.index, 2);
    assert.ok(reverseApproach ? after.nextWaypoint.ascent === 0 : Math.abs(after.nextWaypoint.ascent - 5) < 0.001);
    const drawing = canvas(); drawNavigation(drawing, model, true);
    assert.equal(drawing.lines.some(line => line.color === 0xc4ed76 && line.x1 === line.x2 && Math.abs(line.y2 - line.y1) > 1), false);
  }
});

test('approach missing heights and known flat zero use the same measured-pair policy as courseHills', () => {
  for (const approach of [
    [[-119, 37, 10], [-119, 37.0005, 20], [-119, 37.001, null], [-119, 37.0015, 40], [-119, 37.002, 50]],
    [[-119, 37, 10], [-119, 37.0005, 10]],
  ]) for (const reverseApproach of [false, true]) {
    const model = navigation({}, { approach }, null, 'approach', 0, { reverseApproach });
    const measured = courseHills(model.path, model.cumulative);
    assert.equal(model.ascent, measured.gain); assert.equal(model.descent, measured.loss);
    assert.deepEqual(model.profileGaps, approach.length === 2 ? [] : [2, 3]);
    assert.equal(model.totalDistance, measured.distance);
    if (approach.length === 5) {
      const a = model.path[3], b = model.path[4];
      const after = navigation({}, { approach, waypoints: [{ index: reverseApproach ? 0 : 4, name: 'Finish', alert: false }] },
        { lon: (a[0] + b[0]) / 2, lat: (a[1] + b[1]) / 2 }, 'approach', 0, { reverseApproach, join: true });
      assert.equal(after.sections[0].ascent, null);
      assert.ok(reverseApproach ? after.nextWaypoint.ascent === 0 : Math.abs(after.nextWaypoint.ascent - 5) < 0.001);
    }
  }
});

test('duplicate vertical changes retain existing track and return profile accounting', () => {
  const approach = [[-119, 37, 10], [-119, 37.0009, 20], [-119, 37.0009, 120], [-119, 37.0018, 130]];
  const s = { startedAt: 0, traceInterval: 10, trace: approach.map((p, i) => [i * 10, null, p[2], p[1], p[0]]), returnPath: approach };
  for (const mode of ['track', 'return']) {
    const model = navigation(s, {}, null, mode);
    assert.equal(model.ascent, 120); assert.equal(model.descent, 0); assert.deepEqual(model.profileGaps, []);
  }
});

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
  const places = [{ name: 'Start', kind: 'Trailhead', point: { lat: 40, lon: 10 } }];
  const lineLabels = [{ index: 0, kind: 'Trail', name: 'Ridge' }];
  const context = navigation({}, { places, lineLabels }, null, 'track');
  assert.equal(context.status, 'Area overview');
  assert.deepEqual(context.places, places);
  assert.deepEqual(context.lineLabels, lineLabels);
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
  assert.match(recorded.summary,/^0 m · 2 locations$/);
  assert.equal(recorded.totalDistance,0);assert.equal(recorded.ascent,0);
  assert.deepEqual(recorded.trailGaps,[1]);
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

test('waypoint sections report cumulative distance and ascent and retain first-point arrival', () => {
  const route=[[10,40,100],[10.00235,40,120],[10.0047,40,110],[10.00705,40,140]];
  const area={approach:route,waypoints:[{index:0,name:'Start',alert:true},{index:2,name:'Mid',alert:false},{index:3,name:'Top',alert:true}]};
  const first=navigation({},area,{lat:40,lon:10},'approach');
  assert.equal(first.atWaypoint.name,'Start');
  assert.equal(first.nextWaypoint.index,0);
  assert.equal(first.nextWaypoint.metres,0);
  assert.equal(first.nextWaypoint.ascent,0);
  assert.deepEqual(first.sections.map(section=>section.index),[0,2,3]);
  assert.ok(first.sections[2].metres>first.sections[1].metres);
  assert.equal(first.sections[1].ascent,20);
  assert.equal(first.sections[2].ascent,50);
  const missing=navigation({}, {approach:[[10,40,100],[10.00235,40,null],[10.0047,40,120]],waypoints:[{index:2,name:'End',alert:false}]},
    {lat:40,lon:10.001},'approach',0,{join:true});
  assert.equal(missing.sections[0].ascent,null);
  assert.equal(missing.nextWaypoint.ascent,null);
});

test('join projects fractional progress toward the next endpoint and reverse adjusts waypoint indexes', () => {
  const route=[[10,40,100],[10.00235,40,120],[10.0047,40,110],[10.00705,40,140]];
  const area={approach:route,waypoints:[{index:0,name:'Start',alert:false},{index:2,name:'Mid',alert:true},{index:3,name:'End',alert:false}]};
  const quarterLon=10+0.00235*0.25;
  const joined=navigation({},area,{lat:40,lon:quarterLon},'approach',0,{join:true});
  assert.equal(joined.cursor,1);
  assert.deepEqual(joined.target,route[1]);
  assert.equal(joined.nextWaypoint.index,2);
  assert.ok(joined.nextWaypoint.metres>100);
  const reverse=navigation({},area,{lat:40,lon:10.00705},'approach',0,{reverseApproach:true,join:true});
  assert.equal(reverse.atWaypoint.name,'End');
  assert.deepEqual(reverse.sections.map(section=>section.index),[0,1,3]);
  assert.equal(reverse.sections[0].name,'End');
  const across=navigation({}, {approach:[[179.999,0,10],[-179.999,0,20]],waypoints:[{index:1,name:'Dateline',alert:false}]},
    {lat:0,lon:180},'approach',0,{join:true});
  assert.equal(across.nextWaypoint.name,'Dateline');
  assert.ok(across.nextWaypoint.metres>100);
});

test('join and follow at the route start target one forward point without double-skipping', () => {
  const short=[[10,40,1],[10.00001,40,2],[10.001,40,3]];
  const area={approach:short};
  for (const options of [{join:true},{follow:true}]) {
    const start=navigation({},area,{lat:40,lon:10},'approach',0,options);
    assert.equal(start.cursor,1);
    assert.deepEqual(start.target,short[1]);
    assert.ok(start.bearing>89&&start.bearing<91);
  }
  const reverse=navigation({},area,{lat:40,lon:10.001},'approach',0,{join:true,reverseApproach:true});
  assert.equal(reverse.cursor,1);
  assert.deepEqual(reverse.target,short[1]);
  assert.ok(reverse.bearing>269&&reverse.bearing<271);
  const afterPrev=navigation({},area,{lat:40,lon:10},'approach',0,{follow:true});
  assert.equal(afterPrev.cursor,1);
});

test('follow is local on out-and-back and parallel legs while tracking a long segment', () => {
  const outBack=[[10,40,0],[10.001,40,0],[10.002,40,0],[10.001,40,0],[10,40,0]];
  const atTurn=navigation({}, {approach:outBack},{lat:40,lon:10.001},'approach',0,{follow:true});
  assert.equal(atTurn.target[0],10.002);
  assert.equal(atTurn.cursor,2);
  const parallel=[[10,40,0],[10.001,40,0],[10.001,40.000018,0],[10,40.000018,0]];
  const nearReturn=navigation({}, {approach:parallel},{lat:40.000018,lon:10.0005},'approach',0,{follow:true});
  assert.equal(nearReturn.cursor,1);
  assert.deepEqual(nearReturn.target,parallel[1]);
  const long=[[10,40,0],[10.012,40,0]];
  const fix={lat:40,lon:10.003};
  const first=navigation({}, {approach:long},fix,'approach',0,{follow:true});
  const next=navigation({}, {approach:long},fix,'approach',first.cursor,{follow:true});
  assert.equal(first.cursor,1);
  assert.equal(next.cursor,1);
  assert.deepEqual(next.target,long[1]);
  const outside=navigation({}, {approach:long},{lat:40.001,lon:10.003},'approach',0,{join:true});
  assert.equal(outside.cursor,0);
  assert.equal(outside.offTrack,true);
  const tight=[[10,40,100],[10.001,40,125],[10.002,40,135],[10.002,40.00007,140],[10.001,40.00007,155],[10,40.00007,160]];
  const jitter={lat:40.00006,lon:10.00145};
  const held=navigation({}, {approach:tight,waypoints:[{index:3,name:'Turn',alert:false}]},jitter,'approach',2,{follow:true});
  assert.equal(held.cursor,2);
  assert.deepEqual(held.target,tight[2]);
  assert.equal(held.atWaypoint,null);
  assert.equal(held.nextWaypoint.index,3);
  const turn=navigation({}, {approach:outBack},{lat:40,lon:10.002},'approach',1,{follow:true});
  assert.equal(turn.cursor,3);
  const leaving={lat:40.00001,lon:10.0015};
  const returned=navigation({}, {approach:outBack},leaving,'approach',turn.cursor,{follow:true});
  assert.equal(returned.cursor,3);
  assert.deepEqual(returned.target,outBack[3]);
});

test('track gaps include pauses, missing and implausible samples and limit return to latest segment', () => {
  const s={startedAt:1000,traceInterval:5,trace:[[0,null,100,40,10],[5,null,110,40,10.001],
    [10,null,120,null,null],[15,null,130,40,10.003],[20,null,140,40,10.004]],
    gps:{start:{lat:40,lon:10}}};
  const model=navigation(s,{},null,'track');
  assert.deepEqual(model.trailGaps,[2]);
  assert.deepEqual(model.profileGaps,[2]);
  assert.ok(model.totalDistance<200);
  assert.equal(model.ascent,20);
  assert.equal(returnLimited(s),true);
  assert.deepEqual(returnPath(s),[[10.004,40,140],[10.003,40,130]]);
  assert.deepEqual(navigation(s,{approach:path},null,'approach').profileGaps,[2,3]);
  const paused={...s,traceInterval:10,trace:[[0,null,100,40,10],[5,null,110,40,10.001],[15,null,120,40,10.002]],pauses:[[6000,12000]]};
  assert.deepEqual(navigation(paused,{},null,'track').trailGaps,[2]);
  const trailing={trace:[[0,null,100,40,10],[5,null,110,40,10.001],[10,null,null,null,null]],gps:s.gps};
  assert.deepEqual(returnPath(trailing),[]);
  assert.equal(returnLimited(trailing),true);
  assert.deepEqual(returnPath({trace:[[0,null,null,null,null]],gps:s.gps}),[]);
  const missingTime={trace:[[0,null,100,40,10],[null,null,110,40,10.001],[10,null,120,40,10.002]]};
  assert.deepEqual(navigation(missingTime,{},null,'track').trailGaps,[1]);
  const initialGap={trace:[[0,null,null,null,null],[5,null,100,40,10]],gps:s.gps};
  assert.deepEqual(returnPath(initialGap),[[10,40,100]]);
  assert.equal(returnLimited(initialGap),true);
  const realDefault={startedAt:1000,trace:[[0,null,0,40,10],[10,null,0,40,10.00001]]};
  assert.deepEqual(navigation(realDefault,{},null,'track').trailGaps,[1]);
});

test('frozen return snapshots and explicit return limitation survive later trace changes', () => {
  const s={trace:[[0,null,100,40,10],[5,null,110,null,null],[10,null,120,40,10.002]],returnPath:[[10.002,40,120],[10.001,40,110]],returnLimited:false};
  const before=JSON.stringify(s.returnPath);
  const model=navigation(s,null,{lat:40,lon:10.002},'return');
  assert.equal(model.returnLimited,false);
  assert.equal(JSON.stringify(s.returnPath),before);
  assert.deepEqual(model.path,s.returnPath);
});

test('unlocated legacy pause time breaks every trace edge and blocks return construction', () => {
  const base={mode:'Outdoor',phase:'finished',startedAt:1000,finishedAt:21000,pausedMs:6000,traceInterval:10,
    trace:[[0,null,100,40,10],[5,null,110,40,10.001],[15,null,120,40,10.002],[20,null,130,40,10.003]],
    gps:{start:{lat:40,lon:10}}};
  const incomplete=[{...base},{...base,pauses:[[6000,12000]],pausedMs:5000},
    {...base,pauses:[[6000,10000],[9000,11000]]},{...base,pauses:[[6000,12000],null]}];
  for (const session of incomplete) {
    const model=navigation(session,{},null,'track');
    assert.equal(model.trail.length,4);
    assert.deepEqual(model.trailGaps,[1,2,3]);
    assert.equal(model.totalDistance,0);
    assert.deepEqual(returnPath(session),[]);
    assert.equal(returnLimited(session),true);
  }
  const located={...base,traceInterval:10,pauses:[[6000,12000]]};
  const model=navigation(located,{},null,'track');
  assert.deepEqual(model.trailGaps,[2]);
  assert.ok(model.totalDistance>150);
  assert.deepEqual(returnPath(located),[[10.003,40,130],[10.002,40,120]]);
  assert.equal(returnLimited({...located,returnLimited:false}),false);
});
