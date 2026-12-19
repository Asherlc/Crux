import test from 'node:test';
import assert from 'node:assert/strict';
import { navigation, drawNavigation, bindMapPan } from '../common/navigation.js';
const path = [[10, 40, 100], [10.001, 40, 120], [10.002, 40, 110]];
const color = { path: 0xc4ed76, trail: 0x55dce0, trailContext: 0x668fe0, crag: 0xff806f, section: 0x89b8ff, saved: 0xd5a7ff, white: 0xffffff, road: 0xe0b35e, place: 0x89b8ff, temp: 0xff9b54 };
function canvas() {
  return { lines: [], texts: [], setPaint(paint) { this.paint = paint; }, drawText(text) { this.texts.push(text); }, drawLine(line) {
    for (const value of Object.values(line)) assert.ok(Number.isFinite(value));
    assert.ok(line.x1 >= 2 && line.x1 <= 325 && line.x2 >= 2 && line.x2 <= 325);
    assert.ok(line.y1 >= 2 && line.y1 <= 203 && line.y2 >= 2 && line.y2 <= 203);
    this.lines.push({ ...line, ...this.paint });
  } };
}
function model() { return navigation({}, { approach: path }, null, 'approach', 1); }
const lines = (c, value) => c.lines.filter(line => line.color === value);
function center(c, value) {
  const marks = lines(c, value);
  return [marks.reduce((sum, line) => sum + line.x1 + line.x2, 0) / (marks.length * 2),
    marks.reduce((sum, line) => sum + line.y1 + line.y2, 0) / (marks.length * 2)];
}

test('overview remains default; invalid zoom/pan fall back and every allowed zoom clips safely', () => {
  const m = model(), a = canvas(), b = canvas(), invalid = canvas();
  const result = drawNavigation(a, m);
  assert.equal(drawNavigation(b, m, false, { zoom: 1, panX: 0, panY: 0 }), result);
  assert.deepEqual(a.lines, b.lines);
  drawNavigation(invalid, m, false, { zoom: 3, panX: NaN, panY: Infinity }); assert.deepEqual(invalid.lines, a.lines);
  for (const zoom of [1, 2, 4, 8, 16, 32]) {
    assert.ok(drawNavigation(canvas(), m, false, { zoom, panX: 170, panY: -90 }) > 0);
  }
  drawNavigation(canvas(), m, false, { zoom: 32, panX: 100000, panY: -100000 });
  assert.equal(drawNavigation(canvas(), navigation()), null);
});

test('zoom anchors an inside live fix before target and adds pan in final screen pixels', () => {
  const m = model(); m.fix = { lat: 40, lon: 10.001 }; m.target = path[0];
  m.sections = [{ index: 1, name: 'Middle', alert: true }]; m.savedPins = [[10.0011, 40]];
  const overview = canvas(), zoomed = canvas(), panned = canvas();
  drawNavigation(overview, m); drawNavigation(zoomed, m, false, { zoom: 2 });
  assert.deepEqual(center(zoomed, color.section), center(overview, color.section));
  const anchor = center(overview, color.section)[0];
  const small = center(overview, color.saved)[0] - anchor, large = center(zoomed, color.saved)[0] - anchor;
  assert.ok(Math.abs(large - 2 * small) <= 1);
  drawNavigation(panned, m, false, { zoom: 2, panX: 7, panY: -9 });
  assert.deepEqual(center(panned, color.saved), center(zoomed, color.saved).map((value, i) => value + (i ? -9 : 7)));
});

test('without an inside live fix zoom anchors target, then map center', () => {
  const m = model(); m.fix = { lat: 41, lon: 11 }; m.outsideMap = true;
  m.sections = [{ index: 1, name: 'Target', alert: false }];
  const a = canvas(), b = canvas(); drawNavigation(a, m); drawNavigation(b, m, false, { zoom: 4 });
  assert.deepEqual(center(a, color.section), center(b, color.section));
  m.fix = null; m.target = null;
  const c = canvas(); drawNavigation(c, m, false, { zoom: 4 }); assert.deepEqual(center(c, color.section), [164, 103]);
});

test('named sections and session pins are distinct from crags and profile has named distance ticks', () => {
  const m = model(); m.pins = [[10.001, 40]];
  m.sections = [{ index: 0, name: 'Start', alert: false }, { index: 2, name: 'Finish', alert: true }];
  m.savedPins = Array.from({ length: 14 }, () => [10.001, 40]);
  const map = canvas(); drawNavigation(map, m);
  assert.equal(lines(map, color.crag).length, 4); assert.equal(lines(map, color.section).length, 8);
  assert.equal(lines(map, color.saved).length, 48);
  const profile = canvas(); assert.equal(drawNavigation(profile, m, true, { zoom: 32, panX: 500 }), null);
  assert.deepEqual(lines(profile, color.section).map(line => [line.x1, line.y1, line.x2, line.y2]), [[14, 184, 14, 198], [314, 184, 314, 198]]);
  assert.equal(lines(profile, color.crag).length, 0);
});

test('trail gaps break track map/profile segments but do not break an independent approach path', () => {
  const trace = [[0, null, 100, 40, 10], [10, null, 110, 40, 10.001], [20, null, 120, 40, 10.002], [30, null, 130, 40, 10.003]];
  const m = navigation({ trace }); m.trailGaps = [2];
  const map = canvas(); drawNavigation(map, m);
  assert.equal(lines(map, color.trail).length, 2); assert.equal(lines(map, color.path).length, 2);
  const profile = canvas(); drawNavigation(profile, m, true);
  assert.equal(lines(profile, color.path).filter(line => Math.abs(line.x2 - line.x1) > 1).length, 2);
  const approach = navigation({ trace }, { approach: trace.map(row => [row[4], row[3], row[2]]) }, null, 'approach');
  approach.trailGaps = [2]; const independent = canvas(); drawNavigation(independent, approach);
  assert.equal(lines(independent, color.trail).length, 2); assert.equal(lines(independent, color.path).length, 3);
});

test('north-up, heading rotation, dateline and path-owned bounds survive saved overlays', () => {
  const square = [[179.999, 0, 10], [-179.999, 0, 20], [-179.999, 0.002, 30]];
  const m = navigation({}, { approach: square }, null, 'approach');
  const a = canvas(); drawNavigation(a, m);
  const segments = lines(a, color.path);
  assert.ok(segments[0].x2 > segments[0].x1); assert.ok(segments[1].y2 < segments[1].y1);
  m.savedPins = [[10, 40]]; const overlay = canvas(); drawNavigation(overlay, m);
  assert.deepEqual(lines(overlay, color.path), segments);
  m.heading = 90; const rotated = canvas(); drawNavigation(rotated, m);
  assert.ok(Math.abs(lines(rotated, color.path)[0].x2 - lines(rotated, color.path)[0].x1) <= 1);
  assert.ok(lines(rotated, color.path)[0].y2 < lines(rotated, color.path)[0].y1);
  const onlyPins = navigation(); onlyPins.savedPins = [[10, 40]]; const pins = canvas();
  assert.ok(drawNavigation(pins, onlyPins) > 0); assert.equal(lines(pins, color.saved).length, 4);
});

test('temporary track target gets local framing without replacing path or drawing guidance', () => {
  const emptyTrack = navigation({}, {}, null, 'track');
  emptyTrack.mapTarget = { kind: 'Water', name: 'Spring', point: { lat: 40, lon: 10 } };
  const focused = canvas(); drawNavigation(focused, emptyTrack);
  assert.ok(lines(focused, color.temp).length > 0);
  assert.deepEqual(center(focused, color.temp), [164, 103]);
  assert.equal(lines(focused, color.path).length, 0);
  assert.equal(lines(focused, 0xffd166).length, 0);

  const track = navigation({ trace: [[0, null, 10, 40, 10], [5, null, 12, 40, 10.001], [10, null, 15, 40, 10.002]] },
    {}, { lat: 40, lon: 10.001 }, 'track');
  const original = track.path.map(p => p.slice());
  track.mapTarget = { kind: 'Crag', name: 'North Wall', point: { lat: 40, lon: 10.003 } };
  const withTarget = canvas(); drawNavigation(withTarget, track);
  assert.deepEqual(track.path, original);
  assert.ok(lines(withTarget, color.trail).length > 0);
  assert.ok(lines(withTarget, color.temp).length > 0);
  assert.equal(lines(withTarget, 0xffd166).length, 0);

  const approach = navigation({}, { approach: path }, null, 'approach');
  approach.mapTarget = { kind: 'Parking', name: 'Far lot', point: { lat: 50, lon: 20 } };
  assert.equal(lines((() => { const c = canvas(); drawNavigation(c, approach); return c; })(), color.temp).length, 0);
});

test('places, road and trail colors and bounded text labels render with collision avoidance', () => {
  const approach = [[10, 40, 1], [10.001, 40, 2], [10.002, 40, 3]];
  const area = { lines: [approach, [[10, 40.001], [10.002, 40.001]]],
    lineLabels: [{ index: 0, kind: 'Trail', name: 'Ridge Walk' }, { index: 1, kind: 'Road', name: 'Access Road' }],
    places: [{ name: 'Base Camp', kind: 'Camp', point: { lat: 40.0001, lon: 10.001 } },
      { name: 'Water', kind: 'Water', point: { lat: 40.0002, lon: 10.0015 } }] };
  const m = navigation({}, area, null, 'track');
  m.mapTarget = { kind: 'Crag', name: '北壁 Wall', point: { lat: 40.0003, lon: 10.001 } };
  const c = canvas(); drawNavigation(c, m);
  assert.ok(lines(c, color.trailContext).length > 0);
  assert.ok(lines(c, color.road).length > 0);
  assert.ok(lines(c, color.place).length > 0);
  assert.ok(c.texts.length > 0 && c.texts.length <= 5);
  assert.ok(c.texts.some(value => value.text.includes('Crag')));
  for (const text of c.texts) {
    assert.ok(Number.isFinite(text.x) && text.x >= 3 && text.x <= 324);
    assert.ok(Number.isFinite(text.y) && text.y >= 8 && text.y <= 184);
  }
  const unsupported = canvas(); unsupported.drawText = () => { throw Error('unsupported'); };
  assert.ok(drawNavigation(unsupported, m) > 0);
  const noText = { setPaint() {}, drawLine() {} };
  assert.ok(drawNavigation(noText, m) > 0);
});

test('dense place labels deduplicate and visible named lines outrank POIs', () => {
  const offset = 300 / (111195 * Math.cos(40 * Math.PI / 180));
  const crossing = [[10 - offset, 40], [10 + offset, 40], [10 - offset, 40]];
  const places = Array.from({ length: 18 }, (_, index) => ({
    name: index % 2 ? 'Water' : 'Toilets', kind: index % 2 ? 'Water' : 'Toilets',
    point: { lat: 40 + index * 0.000001, lon: 10 },
  })).concat([
    { name: 'Crag Sun Wall', kind: 'Crag', point: { lat: 40, lon: 10 } },
    { name: 'North Trail', kind: 'Trail', point: { lat: 40, lon: 10 } },
    { name: 'Spring Water', kind: 'Water', point: { lat: 40, lon: 10 } },
  ]);
  const area = { lines: [crossing, crossing],
    lineLabels: [{ index: 0, kind: 'Trail', name: 'North Trail' }, { index: 1, kind: 'Road', name: 'Access Road' }], places };
  const m = navigation({}, area, null, 'track');
  m.mapTarget = { kind: 'Crag', name: 'Crag Sun Wall', point: { lat: 40, lon: 10 } };
  const c = canvas(); drawNavigation(c, m);
  const labels = c.texts.map(value => value.text);
  assert.ok(labels.includes('Crag Sun Wall'));
  assert.ok(labels.includes('North Trail'));
  assert.ok(labels.includes('Access Road'));
  assert.equal(labels.filter(value => value === 'Crag Sun Wall').length, 1);
  assert.equal(labels.filter(value => value === 'North Trail').length, 1);
  assert.equal(labels.some(value => /^(?:Crag Crag|Trail North|Water Spring|Water Water|Toilets Toilets)/.test(value)), false);
  assert.ok(labels.length <= 5);
  for (let i = 0; i < c.texts.length; i++) for (let j = i + 1; j < c.texts.length; j++) {
    const a = c.texts[i], b = c.texts[j];
    const aw = Array.from(a.text).length * 7, bw = Array.from(b.text).length * 7;
    assert.ok(a.x >= b.x + bw + 3 || b.x >= a.x + aw + 3 || a.y >= b.y + 17 || b.y >= a.y + 17);
  }
  for (const markColor of [color.temp, color.place]) {
    const marks = lines(c, markColor);
    for (let i = 0; i < marks.length; i += 4) {
      const group = marks.slice(i, i + 4);
      const x = group.reduce((sum, line) => sum + line.x1 + line.x2, 0) / (group.length * 2);
      const y = group.reduce((sum, line) => sum + line.y1 + line.y2, 0) / (group.length * 2);
      for (const label of c.texts) {
        const dx = Math.max(label.x - x, 0, x - (label.x + Array.from(label.text).length * 7));
        const dy = Math.max(label.y - y, 0, y - (label.y + 14));
        assert.ok(Math.hypot(dx, dy) > 6);
      }
    }
  }
  const noText = { setPaint() {}, drawLine() {} };
  assert.ok(drawNavigation(noText, m) > 0);
  const water = navigation({}, { places: [{ name: 'Spring Water', kind: 'Water', point: { lat: 40, lon: 10 } }] }, null, 'track');
  water.mapTarget = { kind: 'Water', name: 'Spring Water', point: { lat: 40, lon: 10 } };
  const waterMap = canvas(); drawNavigation(waterMap, water);
  assert.equal(waterMap.texts.filter(value => value.text === 'Spring Water').length, 1);
});

test('compact scale is a nice 1/2/5 metre value, follows zoom and stays fixed through pan', () => {
  const m = model(); m.target = null;
  const overview = canvas(), zoomed = canvas(), pan = canvas();
  const first = drawNavigation(overview, m), second = drawNavigation(zoomed, m, false, { zoom: 4 });
  assert.equal(drawNavigation(pan, m, false, { zoom: 4, panX: 50, panY: 20 }), second);
  assert.deepEqual(lines(pan, color.white), lines(zoomed, color.white));
  for (const value of [first, second]) {
    assert.ok(value > 0); const power = 10 ** Math.floor(Math.log10(value));
    assert.ok([1, 2, 5].includes(Number((value / power).toFixed(8))));
  }
  const widths = [overview, zoomed].map(c => { const bar = lines(c, color.white)[0]; return bar.x2 - bar.x1; });
  assert.ok(widths.every(width => width >= 28 && width <= 72));
  assert.ok(Math.abs((first / widths[0]) / (second / widths[1]) - 4) < 0.1);
});

function widget(unsupported = []) {
  const listeners = new Map(); const removed = [];
  return { listeners, removed, addEventListener(id, fn) { if (unsupported.includes(id)) throw Error('Unsupported'); listeners.set(id, fn); },
    removeEventListener(id, fn) { removed.push(id); if (listeners.get(id) === fn) listeners.delete(id); },
    emit(id, info) { listeners.get(id)?.(info); } };
}
const events = { CLICK_DOWN: 0, MOVE: 1, CLICK_UP: 2, MOVE_OUT: 3 };

test('widget-local pan reports one bounded drag only on release, not tap/move, and disposes listeners', () => {
  const c = widget(), pans = []; const dispose = bindMapPan(c, events, (...args) => pans.push(args));
  c.emit(0, { x: 10, y: 20 }); c.emit(1, { x: 30, y: 45 }); assert.equal(pans.length, 0);
  c.emit(2, { x: 35, y: 50 }); c.emit(2, { x: 40, y: 60 }); assert.deepEqual(pans, [[25, 30]]);
  c.emit(0, { x: 10, y: 20 }); c.emit(2, { x: 11, y: 21 }); assert.equal(pans.length, 1);
  c.emit(0, { x: 0, y: 0 }); c.emit(0, { x: 100, y: 100 }); c.emit(2, { x: 10000, y: -10000 });
  assert.deepEqual(pans[1], [328, -206]);
  dispose(); c.emit(0, { x: 0, y: 0 }); c.emit(2, { x: 30, y: 30 }); assert.equal(pans.length, 2);
  assert.equal(c.listeners.size, 0); assert.equal(c.removed.length, 4);
});

test('move-out cancels, missing release position uses last move and invalid coordinates do not poison drags', () => {
  const c = widget(), pans = []; bindMapPan(c, events, (...args) => pans.push(args));
  c.emit(0, { x: NaN, y: 0 }); c.emit(2, { x: 30, y: 0 }); assert.equal(pans.length, 0);
  c.emit(0, { x: 0, y: 0 }); c.emit(1, { x: 20, y: 30 }); c.emit(3); c.emit(2, { x: 40, y: 40 });
  assert.equal(pans.length, 0);
  c.emit(0, { x: 0, y: 0 }); c.emit(1, { x: 20, y: 30 }); c.emit(1, { x: Infinity, y: 0 }); c.emit(2);
  assert.deepEqual(pans, [[20, 30]]);
});

test('unsupported canvas/events safely no-op; optional move support may be absent without hijacking globals', () => {
  for (const c of [null, {}, widget([0]), widget([2])]) {
    const pans = []; const dispose = bindMapPan(c, events, (...args) => pans.push(args));
    c?.emit?.(0, { x: 0, y: 0 }); c?.emit?.(2, { x: 30, y: 30 }); dispose(); assert.equal(pans.length, 0);
  }
  const c = widget([1, 3]), pans = []; bindMapPan(c, events, (...args) => pans.push(args));
  const info = { x: 0, y: 0, preventDefault() { assert.fail('No gesture interception'); } };
  c.emit(0, info); c.emit(2, { ...info, x: 20, y: 10 }); assert.deepEqual(pans, [[20, 10]]);
  bindMapPan({}, null, null)();
});
