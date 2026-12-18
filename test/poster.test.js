import test from 'node:test';
import assert from 'node:assert/strict';
import { posterData, posterLayout, drawPoster } from '../.tools/poster.js';
import { createSession, startAttempt, finishAttempt, finishSession } from '../common/session.js';

function session() {
  const s = createSession('Outdoor', 1700000000000, { discipline: 'rock', system: 'YDS' });
  for (const [i, grade] of ['5.9+', '5.11b/c', '5.11b/c'].entries()) {
    startAttempt(s, s.startedAt + 1000 + i * 5000, { grade });
    finishAttempt(s, s.startedAt + 5000 + i * 5000, { style: i === 2 ? 'Attempt' : 'Flash', ...(i === 0 ? { ascentM: 20 } : {}) });
  }
  finishSession(s, s.startedAt + 60000);
  s.hrSum = 390; s.hrCount = 3; s.hrMax = 140;
  s.hrZones = { range: [80, 100, 120, 140, 160, 180], ms: [6000, 0, 12000, 0, 0] };
  s.hrCoverageMs = 18000; s.calorieDelta = 42;
  s.phaseStats.descent = { gainM: 0, lossM: 5, distanceM: 100, gpsCount: 2, altCount: 2 };
  s.trace = [[0, 120, 100, 40, 10], [5, 130, 105, 40.0001, 10], [10, null, null, null, null],
    [15, 140, 110, 40.0002, 10], [20, 135, 108, 40.0003, 10]];
  s.tracePhases = ['rest', 'climb', 'climb', 'descent', 'descent'];
  s.title = 'Secret title'; s.notes = 'Secret notes';
  s.gps = { start: { lat: -40, lon: 120 }, pins: [{ lat: 10, lon: 150, name: 'Secret pin' }] };
  s.attempts[0].routeName = 'Secret route'; s.attempts[0].point = { lat: -20, lon: 110 };
  return s;
}
const metric = (model, id) => model.metrics.find(m => m.id === id).value;
function canvas(width = 1000, height = 1250) {
  const calls = [];
  const ctx = { canvas: { width, height }, calls, texts: [] };
  for (const name of ['save', 'restore', 'setTransform', 'clearRect', 'fillRect', 'drawImage', 'fillText',
    'beginPath', 'rect', 'clip', 'moveTo', 'lineTo', 'stroke', 'arc', 'fill']) {
    ctx[name] = (...args) => { calls.push([name, ...args]); if (name === 'fillText') ctx.texts.push({ text: args[0], x: args[1], y: args[2], size: Number(ctx.font.split(' ')[1].replace('px', '')), width: args[3] }); };
  }
  ctx.createLinearGradient = (...args) => {
    calls.push(['gradient', ...args]); return { addColorStop: (...values) => calls.push(['stop', ...values]) };
  };
  return ctx;
}

test('poster metrics reuse recorded totals, preserve expanded grades and label partial ascent', () => {
  const s = session(), before = JSON.stringify(s), model = posterData(s);
  assert.equal(metric(model, 'active'), '0:01:00'); assert.equal(metric(model, 'climb'), '0:00:12');
  assert.equal(metric(model, 'attempts'), '3'); assert.equal(metric(model, 'sends'), '2');
  assert.equal(metric(model, 'routes'), '3'); assert.equal(metric(model, 'pitches'), '3');
  assert.equal(metric(model, 'ascent'), '≥20 m'); assert.equal(metric(model, 'distance'), '100 m');
  assert.equal(metric(model, 'pace'), '10:00 /km'); assert.equal(metric(model, 'speed'), '6 km/h');
  assert.equal(metric(model, 'heart'), '130 bpm'); assert.equal(metric(model, 'calories'), '42 kcal');
  assert.equal(metric(model, 'load'), '0.7 AU'); assert.equal(metric(model, 'grade'), 'YDS 5.11b/c');
  assert.deepEqual(model.bars, [{ label: 'YDS 5.9+', count: 1 }, { label: 'YDS 5.11b/c', count: 2 }]);
  assert.deepEqual(model.charts.map(c => c.id), ['grade', 'hr', 'altitude', 'track']);
  assert.equal(JSON.stringify(s), before);
  for (const m of model.metrics) for (const key of ['id', 'label', 'value']) assert.equal(typeof m[key], 'string');
});

test('legacy or absent channels degrade to honest unknowns including zero measurements', () => {
  for (const value of [null, undefined, {}, { mode: 'Indoor', attempts: [] }]) {
    const model = posterData(value);
    assert.equal(metric(model, 'active'), '—'); assert.equal(metric(model, 'ascent'), '—');
    assert.equal(metric(model, 'distance'), '—'); assert.equal(metric(model, 'pace'), '—');
    assert.equal(metric(model, 'heart'), '—'); assert.equal(metric(model, 'load'), '—');
    assert.deepEqual(model.charts, []);
  }
  const s = session(); s.attempts.forEach(a => { a.ascentM = 0; });
  s.hrZones.ms.fill(0); s.calorieDelta = 0;
  const model = posterData(s);
  assert.equal(metric(model, 'ascent'), '0 m'); assert.equal(metric(model, 'calories'), '0 kcal');
  assert.equal(metric(model, 'load'), '0 AU');
  delete s.phaseStats; delete s.trace; delete s.hrZones;
  assert.equal(metric(posterData(s), 'distance'), '—');
});

test('public rendering model omits original identity, names, pins, dates and coordinates', () => {
  const model = posterData(session()), raw = JSON.stringify(model);
  for (const secret of ['Secret', '1700000000000', 'startedAt', 'finishedAt', 'routeName', 'notes', 'pins', 'lat', 'lon']) {
    assert.equal(raw.includes(secret), false, secret);
  }
  const changed = session(); changed.gps.pins.push({ lat: 80, lon: -80 }); changed.attempts[0].point = { lat: -80, lon: 90 };
  assert.deepEqual(posterData(changed).geometry.track, model.geometry.track);
  assert.equal(posterData({ mode: 'Private mode', title: 'Secret title' }).mode, 'Climbing');
});

test('layouts are independent, distinct and default to no health or location fields/charts', () => {
  const model = posterData(session());
  assert.deepEqual(posterLayout(model, 'blank'), []);
  const photo = posterLayout(model, 'photo'), summary = posterLayout(model, 'summary');
  assert.notDeepEqual(photo, summary);
  for (const layers of [photo, summary]) {
    assert.ok(layers.some(layer => layer.id === 'chart:grade'));
    for (const layer of layers) assert.equal(['heart', 'load', 'calories', 'distance', 'pace', 'speed', 'chart:hr', 'chart:altitude', 'chart:track'].includes(layer.id), false);
  }
  photo[0].x = 0; assert.equal(posterLayout(model, 'photo')[0].x, 0.5);
  assert.equal(posterLayout(posterData({}), 'summary').some(l => l.id === 'chart:grade'), false);
  assert.throws(() => posterLayout(model, 'unknown'));
});

test('trace charts leave missing readings, pauses, reversals, jumps and stale gaps disconnected', () => {
  const s = session(), model = posterData(s);
  assert.equal(model.geometry.hr.points.length, 4); assert.equal(model.geometry.hr.segments.length, 2);
  assert.equal(model.geometry.altitude.segments.length, 2); assert.equal(model.geometry.track.segments.length, 2);
  s.pauses = [[s.startedAt + 4000, s.startedAt + 16000]];
  const paused = posterData(s);
  assert.equal(paused.geometry.hr.segments.length, 0); assert.equal(paused.geometry.track.segments.length, 0);
  s.pauses = []; s.trace = [[0, 100, 10, 40, 10], [5, 110, 11, -40, 100], [4, 120, 12, 40, 10],
    [30, 130, 13, 40.0001, 10], [35, 140, 14, 40.0002, 10]];
  const gaps = posterData(s);
  assert.equal(gaps.geometry.hr.segments.length, 2); // HR is independent of GPS jump.
  assert.equal(gaps.geometry.track.segments.length, 1);
  assert.equal(gaps.geometry.track.points.length, 4);
});

test('chart eligibility uses real valid readings and grade systems with overflow counts retained', () => {
  const s = session(); s.trace = [[0, 255, 10000, null, null]];
  s.attempts = [{ system: 'YDS', grade: 'Secret', pitchCount: 1 }];
  assert.deepEqual(posterData(s).charts, []);
  s.attempts = ['5.0', '5.1', '5.2', '5.3', '5.4', '5.5', '5.6', '5.7', '5.8', '5.9', '5.10a', '5.10b', '5.10c']
    .map(grade => ({ system: 'YDS', grade, pitchCount: 1 }));
  const model = posterData(s);
  assert.equal(model.bars.length, 12); assert.equal(model.bars[0].label, 'Other');
  assert.equal(model.bars.reduce((sum, bar) => sum + bar.count, 0), 13);
});

test('all canvas sizes repaint and return finite full hit bounds in layer order', () => {
  const model = posterData(session());
  for (const [w, h] of [[1000, 1250], [900, 1600], [1600, 900], [400, 400]]) {
    for (const template of ['photo', 'summary']) {
      const ctx = canvas(w, h), layers = posterLayout(model, template);
      const bounds = drawPoster(ctx, model, { background: 'dark', layers });
      assert.equal(bounds.length, layers.length);
      assert.deepEqual(ctx.calls.find(call => call[0] === 'clearRect'), ['clearRect', 0, 0, w, h]);
      for (const b of bounds) {
        assert.ok(Object.values(b).every(Number.isFinite));
        assert.ok(b.x >= 0 && b.y >= 0 && b.width > 0 && b.height > 0);
        assert.ok(b.x + b.width <= w && b.y + b.height <= h);
      }
      assert.equal(ctx.calls.filter(c => c[0] === 'save').length, ctx.calls.filter(c => c[0] === 'restore').length);
    }
  }
});

test('canvas privacy defaults, transparent clearing and explicit chart selections', () => {
  const model = posterData(session()), ctx = canvas();
  drawPoster(ctx, model, { background: 'transparent', layers: posterLayout(model, 'summary') });
  const text = ctx.calls.filter(call => call[0] === 'fillText').map(call => call[1]).join(' ');
  for (const privateText of ['Secret', 'HEART', 'ZONE LOAD', 'RECORDED TRACK', 'ELEVATION', '1700000000000']) assert.equal(text.includes(privateText), false);
  const blank = canvas(); assert.deepEqual(drawPoster(blank, model, { background: 'transparent', layers: [] }), []);
  assert.equal(blank.calls.some(call => ['fillRect', 'drawImage', 'gradient'].includes(call[0])), false);
  for (const id of ['hr', 'altitude', 'track']) {
    const selected = canvas(); drawPoster(selected, model, { background: 'paper', layers: [{ id: 'chart:' + id, x: 0.5, y: 0.5, scale: 1 }] });
    assert.equal(selected.calls.filter(call => call[0] === 'lineTo').length, model.geometry[id].segments.length);
    assert.equal(selected.calls.filter(call => call[0] === 'arc').length, model.geometry[id].points.length);
  }
});

test('photo cover crop uses actual canvas/image dimensions, pan and scale', () => {
  const model = posterData({}), image = { naturalWidth: 2000, naturalHeight: 1000 };
  const ctx = canvas(1000, 1250);
  drawPoster(ctx, model, { image, background: 'photo', photo: { x: 0.5, y: 0.5, scale: 1 }, layers: [] });
  assert.deepEqual(ctx.calls.find(c => c[0] === 'drawImage'), ['drawImage', image, -750, 0, 2500, 1250]);
  const panned = canvas(1000, 1250);
  drawPoster(panned, model, { image, background: 'photo', photo: { x: 1, y: 0, scale: 2 }, layers: [] });
  const panCall = panned.calls.find(c => c[0] === 'drawImage');
  assert.deepEqual([panCall[2], Math.abs(panCall[3]), panCall[4], panCall[5]], [-1500, 1250, 5000, 2500]);
  const noPhoto = canvas(); drawPoster(noPhoto, model, { image, background: 'paper', layers: [] });
  assert.equal(noPhoto.calls.some(c => c[0] === 'drawImage'), false);
});

test('centres and scaling are clamped to canvas and unknown layers keep ordered empty bounds', () => {
  const ctx = canvas(1000, 1250), model = posterData(session());
  const layers = [{ id: 'sends', x: 0.5, y: 0.5, scale: 1 }, { id: 'active', x: 2, y: -1, scale: 100 },
    { id: 'heart', x: NaN, y: Infinity, scale: NaN }, { id: 'not-known', x: 0.5, y: 0.5 }];
  const bounds = drawPoster(ctx, model, { background: 'dark', layers });
  assert.deepEqual(bounds[0], { x: 300, y: 555.25, width: 400, height: 139.5 });
  assert.deepEqual(bounds[1], { x: 0, y: 0, width: 1000, height: 1116 });
  assert.ok(Object.values(bounds[2]).every(Number.isFinite));
  assert.deepEqual(bounds[3], { x: 0, y: 0, width: 0, height: 0 });
});


test('partial ascent is a floored observed lower bound', () => {
  const s = session(); s.attempts[0].ascentM = 20.99;
  assert.equal(metric(posterData(s), 'ascent'), '≥20 m');
  s.attempts[1].ascentM = 0; s.attempts[2].ascentM = 0;
  assert.equal(metric(posterData(s), 'ascent'), '21 m');
});

test('default templates stay separate and unclipped at all four supported image ratios', () => {
  const model = posterData(session());
  for (const [width, height] of [[1600, 900], [1000, 1000], [1000, 1250], [900, 1600], [335, 596]]) {
    for (const template of ['photo', 'summary']) {
      const bounds = drawPoster(canvas(width, height), model, { layers: posterLayout(model, template) });
      for (const [i, a] of bounds.entries()) {
        assert.ok(a.x > 0 && a.y > 0 && a.x + a.width < width && a.y + a.height < height);
        for (const b of bounds.slice(i + 1)) {
          const overlap = Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x)
            && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
          assert.equal(overlap, false, `${template} ${width}x${height}`);
        }
      }
    }
  }
});

test('summary typography aligns to a common left margin and second column', () => {
  const model = posterData(session()), ctx = canvas(335, 596);
  drawPoster(ctx, model, { layers: posterLayout(model, 'summary') });
  for (const label of ['CRUX', 'ACTIVE TIME', 'SENDS', 'CLIMBING TIME', 'GRADE ATTEMPTS']) {
    const text = ctx.texts.find(item => item.text === label);
    assert.ok(Math.abs(text.x / 335 - 0.085) < 0.00001, label);
  }
  for (const label of ['ATTEMPTS', 'RECORDED ASCENT']) {
    assert.ok(Math.abs(ctx.texts.find(item => item.text === label).x / 335 - 0.54) < 0.00001, label);
  }
});

test('grade labels and counts have reserved rows beneath heading with legible tile sizes', () => {
  const model = posterData(session());
  model.bars = Array.from({ length: 12 }, (_, i) => ({ label: `YDS 5.10${i % 2 ? 'a/b' : 'b/c'}`, count: i + 1 }));
  const ctx = canvas(335, 596);
  const bounds = drawPoster(ctx, model, { layers: [{ id: 'chart:grade', x: 0.49, y: 0.78, scale: 1 }] })[0];
  const heading = ctx.texts[0];
  for (const item of ctx.texts.slice(1)) {
    assert.ok(item.y > heading.y + heading.size);
    assert.ok(item.y + item.size < bounds.y + bounds.height);
    assert.ok(item.size >= 9);
    assert.ok(item.width > 0);
  }
  assert.equal(ctx.texts.length, 25);
});
