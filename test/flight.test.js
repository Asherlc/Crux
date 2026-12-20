import test from 'node:test';
import assert from 'node:assert/strict';
import { flightModel, drawFlight } from '../.tools/flight.js';
import { trackModel } from '../setting/track.js';
const base = 1700000000000;
const fixture = (trace = [[0, 100, -10, 40, 10], [5, 120, 0, 40.0001, 10], [10, 140, 15, 40.0002, 10]]) => ({
  mode: 'Outdoor', startedAt: base, finishedAt: base + 10000, pausedMs: 0, trace, tracePhases: ['approach', 'climb', 'descent'],
});
function canvas(width = 1280, height = 720) {
  const calls = [], ctx = { canvas: { width, height }, calls };
  for (const method of ['save', 'restore', 'setTransform', 'fillRect', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'rect', 'clip', 'closePath', 'fill', 'setLineDash', 'arc', 'fillText']) {
    ctx[method] = (...args) => {
      for (const arg of args) if (typeof arg === 'number') assert.ok(Number.isFinite(arg), method);
      calls.push({ method, args, fill: ctx.fillStyle, stroke: ctx.strokeStyle, alpha: ctx.globalAlpha, lineWidth: ctx.lineWidth, font: ctx.font });
    };
  }
  return ctx;
}
const words = ctx => ctx.calls.filter(c => c.method === 'fillText').map(c => c.args[0]);
const marker = ctx => ctx.calls.filter(c => c.method === 'arc' && c.args[2] === Math.max(10, ctx.canvas.width / 65));

test('model uses actual wall clock and track continuity with signed measured elevations including zero', () => {
  const s = fixture(), before = JSON.stringify(s), m = flightModel(s), track = trackModel(s);
  assert.equal(m.duration, 10); assert.equal(m.points.length, 3);
  assert.deepEqual(m.points.map(p => p.time), [0, 5, 10]);
  assert.deepEqual(m.points.map(p => p.altitude), [-10, 0, 15]);
  assert.equal(m.elevated, true); assert.equal(m.partialHeight, false);
  assert.equal(m.min, -10); assert.equal(m.max, 15);
  assert.equal(m.segments.length, track.mapSegments.length); assert.equal(m.distance, track.metres);
  assert.deepEqual(m.segments.map(e => e.color), track.mapSegments.map(e => e.color));
  assert.equal(JSON.stringify(s), before);
});

test('dateline projection stays local and private off-track context has no influence', () => {
  const s = fixture([[0, null, 0, 20, 179.99995], [5, null, 2, 20, -179.99995], [10, null, 4, 20, -179.99985]]);
  const m = flightModel(s); assert.equal(m.segments.length, 2);
  assert.ok(m.horizontal < 100); assert.ok(m.distance < 100);
  s.gps = { start: { lat: -40, lon: -100 }, pins: [{ lat: 0, lon: 0, name: 'PRIVATE' }] };
  s.attempts = [{ startedAt: base, finishedAt: base + 5000, point: { lat: 0, lon: 0 }, routeName: 'PRIVATE' }];
  assert.deepEqual(flightModel(s), m);
  const ctx = canvas(); drawFlight(ctx, m, 5);
  assert.equal(words(ctx).some(word => word.includes('PRIVATE') || word.includes('179.99')), false);
});

test('no GPS returns null and single or missing-height fixes remain honestly planar', () => {
  for (const s of [null, {}, { ...fixture(), mode: 'Indoor' }, fixture([]), fixture([[0, null, 20, null, null]])]) assert.equal(flightModel(s), null);
  const m = flightModel(fixture([[0, null, null, 40, 10]]));
  assert.equal(m.elevated, false); assert.equal(m.points[0].altitude, null); assert.equal(m.segments.length, 0);
  const ctx = canvas(); drawFlight(ctx, m, 4);
  assert.ok(words(ctx).includes('Planar · height unavailable'));
  assert.ok(words(ctx).includes('GPS gap · position unavailable')); assert.equal(marker(ctx).length, 0);
  const exact = canvas(); drawFlight(exact, m, 0); assert.equal(marker(exact).length, 1);
});

test('GPS holes, sparse frames and implausible jumps never connect or receive interpolated marker', () => {
  for (const trace of [
    [[0, null, 0, 40, 10], [5, null, 2, null, null], [10, null, 4, 40.0002, 10]],
    [[0, null, 0, 40, 10], [10, null, 4, 40.0002, 10]],
    [[0, null, 0, 40, 10], [5, null, 4, 45, 10]],
  ]) {
    const m = flightModel(fixture(trace)); assert.equal(m.segments.length, 0);
    const ctx = canvas(); drawFlight(ctx, m, 2.5); assert.equal(marker(ctx).length, 0);
    assert.ok(words(ctx).includes('GPS gap · position unavailable'));
  }
  const s = fixture([[0, null, 0, 40, 10], [10, null, 4, 40.0002, 10]]); s.traceInterval = 10;
  const m = flightModel(s); assert.equal(m.segments.length, 1);
  const ctx = canvas(); drawFlight(ctx, m, 2.5); assert.equal(marker(ctx).length, 1);
});

test('pauses retain elapsed seconds and break both path and marker across and during pause', () => {
  const s = fixture([[0, null, 0, 40, 10], [5, null, 1, 40.0001, 10], [10, null, 2, 40.0002, 10], [15, null, 3, 40.0003, 10], [20, null, 4, 40.0004, 10]]);
  s.finishedAt = base + 20000; s.pausedMs = 5000; s.pauses = [[base + 7000, base + 12000]];
  const m = flightModel(s); assert.equal(m.duration, 20);
  assert.deepEqual(m.points.map(p => p.time), [0, 5, 15, 20]);
  assert.deepEqual(m.segments.map(e => [e.a.time, e.b.time]), [[0, 5], [15, 20]]);
  for (const t of [6, 8, 10, 12, 14]) { const ctx = canvas(); drawFlight(ctx, m, t); assert.equal(marker(ctx).length, 0); }
  const ctx = canvas(); drawFlight(ctx, m, 17.5); assert.equal(marker(ctx).length, 1);
  assert.ok(words(ctx).includes('0m 17s'));
  const final = canvas(); drawFlight(final, m, 20); assert.ok(words(final).includes('0m 20s'));
});

test('unknown or inconsistent pause totals prevent unsafe edges', () => {
  for (const update of [{ pausedMs: 1000 }, { pausedMs: -1 }, { pausedMs: Infinity }, { pausedMs: 0, pauses: [[base + 1000, base + 2000]] },
    { pausedMs: 1000, pauses: [[base + 2000, base + 1000]] }]) {
    const m = flightModel({ ...fixture(), ...update }); assert.equal(m.segments.length, 0); assert.equal(m.distance, null);
  }
});

test('partial heights stay missing and ribbons only use measured endpoint pairs', () => {
  const m = flightModel(fixture([[0, null, -5, 40, 10], [5, null, null, 40.0001, 10], [10, null, 0, 40.0002, 10]]));
  assert.equal(m.elevated, true); assert.equal(m.partialHeight, true); assert.equal(m.points[1].altitude, null);
  const ctx = canvas(); drawFlight(ctx, m, 2.5);
  assert.ok(words(ctx).includes('Measured height · partial'));
  assert.ok(words(ctx).includes('Unavailable'));
  assert.equal(ctx.calls.filter(c => c.method === 'closePath').length, 0);
  assert.ok(ctx.calls.some(c => c.method === 'setLineDash' && c.args[0].length));
});

test('canvas paints opaque full dimensions, projected grid, height ribbons, telemetry and selected progress in all styles', () => {
  const m = flightModel(fixture());
  for (const [style, background] of [['night', '#09131e'], ['paper', '#f3f0e7'], ['forest', '#0b211e']]) {
    const ctx = canvas(960, 540); drawFlight(ctx, m, 5, style);
    const first = ctx.calls.find(c => c.method === 'fillRect');
    assert.deepEqual(first.args, [0, 0, 960, 540]); assert.equal(first.fill, background); assert.equal(first.alpha, 1);
    assert.equal(ctx.calls.filter(c => c.method === 'closePath').length, 2);
    assert.equal(marker(ctx).length, 1); assert.ok(ctx.calls.filter(c => c.method === 'stroke').length > 26);
    assert.ok(words(ctx).includes('0 m')); assert.ok(words(ctx).includes('CLIMB'));
    const progress = ctx.calls.filter(c => c.method === 'fillRect').at(-1);
    assert.equal(progress.args[2], 960 * 0.90 * 0.5);
    assert.equal(ctx.calls.filter(c => c.method === 'save').length, ctx.calls.filter(c => c.method === 'restore').length);
    assert.equal(words(ctx).some(t => /bpm|latitude|longitude/i.test(t)), false);
  }
});

test('rendering is deterministic, bounded for sparse and constant tracks, clears null scene and clamps playback', () => {
  const m = flightModel(fixture([[0, null, 0, 0, 0], [5, null, 0, 0, 0]]));
  for (const at of [-100, 500, NaN, 2.5]) {
    const a = canvas(), b = canvas(); drawFlight(a, m, at); drawFlight(b, m, at);
    assert.deepEqual(a.calls, b.calls);
  }
  const ctx = canvas(1920, 1080); drawFlight(ctx, null, 1);
  assert.deepEqual(ctx.calls.find(c => c.method === 'fillRect').args, [0, 0, 1920, 1080]);
});


function sceneBounds(ctx) {
  const xy = ctx.calls.filter(c => c.method === 'arc').map(c => c.args.slice(0, 2));
  ctx.calls.forEach((c, i) => {
    if (c.method === 'closePath') xy.push(...ctx.calls.slice(i - 4, i).map(vertex => vertex.args.slice(0, 2)));
  });
  const xs = xy.map(p => p[0]), ys = xy.map(p => p[1]);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

test('rotated route and measured ground ribbons fill their region and stay centered including tall ascents', () => {
  const traces = [
    Array.from({ length: 43 }, (_, i) => [i * 5, null, 100 + i * 5, 40 + i * 0.00003, 10 + Math.sin(i / 8) * 0.0003]),
    [[0, null, -100, 40, 10], [5, null, 0, 40.000001, 10], [10, null, 1500, 40.000002, 10]],
    [[0, null, null, 40, 10], [5, null, null, 40.0003, 10], [10, null, null, 40.0003, 10.0005]],
  ];
  for (const trace of traces) {
    const s = fixture(trace); s.finishedAt = base + trace.at(-1)[0] * 1000;
    const m = flightModel(s);
    for (const progress of [0, 0.25, 136 / 210, 0.9, 1]) {
      const ctx = canvas(665, 374); drawFlight(ctx, m, m.duration * progress);
      const b = sceneBounds(ctx), w = b.right - b.left, h = b.bottom - b.top;
      assert.ok(b.left >= 665 * 0.10 - 0.01 && b.right <= 665 * 0.90 + 0.01);
      assert.ok(b.top >= 374 * 0.23 - 0.01 && b.bottom <= 374 * 0.77 + 0.01);
      assert.ok(Math.abs((b.left + b.right) / 2 - 665 * 0.5) < 0.01);
      assert.ok(Math.abs((b.top + b.bottom) / 2 - 374 * 0.5) < 0.01);
      assert.ok(w >= 665 * 0.799 || h >= 374 * 0.539);
    }
    const a = canvas(665, 374), b = canvas(665, 374);
    drawFlight(a, m, m.duration * 0.647); drawFlight(b, m, m.duration * 0.647 + 0.001);
    const dotsA = a.calls.filter(c => c.method === 'arc'), dotsB = b.calls.filter(c => c.method === 'arc');
    dotsA.forEach((dot, i) => assert.ok(Math.hypot(dot.args[0] - dotsB[i].args[0], dot.args[1] - dotsB[i].args[1]) < 0.2));
  }
});

test('initial and traveled paths have strong contrast and current pointer at mobile playback size', () => {
  const m = flightModel(fixture());
  for (const at of [0, 2.5]) {
    const ctx = canvas(500, 281); drawFlight(ctx, m, at);
    const route = ctx.calls.filter(c => c.method === 'stroke' && c.stroke === '#91a7b8');
    assert.ok(route.length >= 2); assert.ok(route.every(c => c.alpha >= 0.85 && c.lineWidth >= 2.6));
    if (at > 0) assert.ok(ctx.calls.some(c => c.method === 'stroke' && c.alpha === 1 && c.lineWidth >= 3.4));
    const halo = marker(ctx); assert.equal(halo.length, 1); assert.ok(halo[0].alpha >= 0.25 && halo[0].args[2] >= 10);
    const labels = ctx.calls.filter(c => c.method === 'fillText');
    assert.ok(labels.every(c => parseFloat(c.font.split(' ')[1]) >= 9));
    assert.ok(labels.find(c => c.args[0] === '0 m' || c.args[0] === '-10 m' || c.args[0] === '-5 m').font.startsWith('650 '));
  }
});

test('height telemetry distinguishes exact samples from interpolated playback and missing height', () => {
  const m = flightModel(fixture());
  const exact = canvas(500, 281); drawFlight(exact, m, 5);
  assert.ok(words(exact).includes('MEASURED HEIGHT')); assert.ok(words(exact).includes('0 m'));
  const between = canvas(500, 281); drawFlight(between, m, 2.5);
  assert.ok(words(between).includes('PLAYBACK HEIGHT')); assert.ok(words(between).includes('-5 m'));
  assert.equal(words(between).includes('MEASURED HEIGHT'), false);
  const missing = canvas(500, 281); drawFlight(missing, flightModel(fixture([[0, null, null, 40, 10], [5, null, 0, 40.0001, 10]])), 2.5);
  assert.ok(words(missing).includes('HEIGHT UNAVAILABLE')); assert.ok(words(missing).includes('Unavailable'));
});

test('each camera axis changes projected geometry without changing telemetry', () => {
  const scene = flightModel(fixture());
  const original = canvas();
  drawFlight(original, scene, 3);
  for (const camera of [[1, 0, 1], [0, 0.4, 1], [0, 0, 1.5]]) {
    const ctx = canvas();
    drawFlight(ctx, scene, 3, 'night', ...camera);
    assert.notDeepEqual(marker(ctx), marker(original));
    assert.deepEqual(words(ctx), words(original));
  }
});
