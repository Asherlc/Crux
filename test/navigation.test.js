import test from 'node:test';
import assert from 'node:assert/strict';
import { navigation, returnPath, drawNavigation } from '../common/navigation.js';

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
