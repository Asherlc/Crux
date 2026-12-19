import test from 'node:test';
import assert from 'node:assert/strict';
import { mountEffort } from '../.tools/effort.js';
import { effortProfile } from '../setting/track.js';

class Element {
  constructor(tag, doc) {
    this.tagName = tag; this.ownerDocument = doc; this.children = []; this.attributes = {};
    this.events = {}; this.textContent = ''; this.value = ''; this.hidden = false; this.disabled = false;
  }
  get firstChild() { return this.children[0] || null; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key]; }
  addEventListener(type, handler) { (this.events[type] ||= []).push(handler); }
  emit(type, fields = {}) {
    if (type === 'click' && this.disabled) return;
    for (const handler of this.events[type] || []) handler({ target: this, ...fields });
  }
  getBoundingClientRect() { return { left: 10, width: 300, top: 0, height: 310 }; }
  set innerHTML(value) { assert.fail('Unsafe markup ' + value); }
}
const nodes = element => [element, ...element.children.flatMap(nodes)];
const byId = (container, id) => nodes(container).find(node => node.id === id);
const kind = (container, value) => nodes(container).filter(node => node.getAttribute('data-kind') === value);
const text = container => nodes(container).map(node => node.textContent).filter(Boolean).join('\n');
function dom() {
  const doc = {
    createElement: tag => new Element(tag, doc), createElementNS: (_, tag) => new Element(tag, doc),
    addEventListener() { assert.fail('Listener outside child'); },
    defaultView: { addEventListener() { assert.fail('Window listener'); }, fetch() { assert.fail('Network'); } },
  };
  const container = doc.createElement('div'), sibling = doc.createElement('aside');
  sibling.textContent = 'Existing Journal media and map';
  const parent = doc.createElement('main'); parent.append(container, sibling);
  return { container, sibling, parent };
}
const startedAt = Date.UTC(2026, 11, 18, 12);
function session(changes = {}) {
  return { mode: 'Outdoor', startedAt, finishedAt: startedAt + 120000, phase: 'finished', pausedMs: 0,
    trace: [
      [0, 100, -10, 40, 10], [0.5, 150, null, 40, 10.0001], null,
      [10, 140, 0, 40, 10.0002], [20, null, 20, null, null],
      [30, 180, 10, 40, 10.0003], [40, 180, 20, 40, 10.0004], [50, null, null, 40, 10.0005],
    ],
    tracePhases: ['approach', 'climb', 'rest', 'climb', 'rest', 'descent', 'climb', 'prep'],
    traceHrSources: ['watch', 'strap', null, 'watch', null, 'strap', 'watch', null],
    attempts: [
      { routeIndex: 1, startedAt: startedAt + 500, finishedAt: startedAt + 15000, routeName: 'Watch ridge', system: 'YDS', grade: '5.10a/b', style: 'Attempt', pitchCount: 31 },
      { routeIndex: 1, startedAt: startedAt + 35000, finishedAt: startedAt + 45000, system: 'YDS', grade: '5.9', style: 'Flash' },
    ],
    journal: { routes: { 1: { name: 'Phone <ridge & wall>' } } }, ...changes };
}

test('mount uses the real peak offset, draws aligned measured dots only and preserves full wall-time scope', () => {
  const { container, sibling } = dom(), s = session(), before = JSON.stringify(s), selected = [];
  const sync = mountEffort(container, s, sample => selected.push(sample));
  const profile = effortProfile(s);
  assert.equal(container.hidden, false); assert.equal(typeof sync, 'function');
  assert.equal(selected.length, 1); assert.deepEqual(selected[0], profile.samples[profile.peak]);
  assert.equal(selected[0].index, 5);
  assert.equal(byId(container, 'effort-cursor').value, '4');
  assert.equal(kind(container, 'bpm').length, 5); assert.equal(kind(container, 'altitude').length, 5);
  assert.equal(nodes(container).filter(node => ['polyline', 'path'].includes(node.tagName)).length, 0, 'no interpolation paths');
  assert.match(text(container), /6 measured samples.*retained trace, up to 240 rows/);
  assert.match(text(container), /Peak HR and High point cover these samples/);
  assert.match(text(container), /Sample 5 of 6.*0m 30s.*Descent.*180 bpm · strap.*10 m/);
  assert.doesNotMatch(byId(container, 'effort-detail').textContent, /Trace row|timed climb|40\.000/);
  assert.equal(kind(container, 'bpm').at(-1).getAttribute('cx'), String(6 + 40 / 120 * 88) + '%');
  assert.match(text(container), /2m 0s/);
  assert.equal(byId(container, 'effort-chart').getAttribute('width'), '100%');
  assert.equal(byId(container, 'effort-chart').getAttribute('height'), '310');
  assert.equal(kind(container, 'climb-start').length, 2); assert.equal(kind(container, 'climb-finish').length, 2);
  assert.equal(JSON.stringify(s), before); assert.equal(sibling.textContent, 'Existing Journal media and map');
});

test('range keyboard stepping, peak/high buttons and map sync select only existing original trace slots', () => {
  const { container } = dom(), selected = [], s = session();
  const sync = mountEffort(container, s, sample => selected.push(sample.index));
  const cursor = byId(container, 'effort-cursor');
  assert.equal(cursor.step, '1'); assert.equal(cursor.min, '0'); assert.equal(cursor.max, '5');
  cursor.value = '1'; cursor.emit('input');
  assert.equal(selected.at(-1), 1);
  assert.match(byId(container, 'effort-detail').textContent, /Sample 2 of 6.*0m 0.5s.*Climb.*150 bpm · strap.*Elevation unavailable.*Climb 1.*Phone <ridge & wall>.*YDS 5.10a\/b.*Attempt/);
  assert.equal(kind(container, 'selected-altitude')[0].getAttribute('visibility'), 'hidden');
  assert.equal(cursor.getAttribute('aria-valuetext'), byId(container, 'effort-detail').textContent);
  byId(container, 'effort-high').emit('click'); assert.equal(selected.at(-1), 4);
  assert.match(byId(container, 'effort-detail').textContent, /HR unavailable.*20 m/);
  assert.equal(kind(container, 'selected-bpm')[0].getAttribute('visibility'), 'hidden');
  byId(container, 'effort-peak').emit('click'); assert.equal(selected.at(-1), 5, 'earliest equal HR peak');
  sync(6); assert.equal(selected.at(-1), 6); assert.match(text(container), /Climb 2/);
  const before = selected.length;
  for (const absent of [2, 7, -1, 1.5, '3', 999]) sync(absent);
  assert.equal(selected.length, before); assert.equal(cursor.value, '5');
});

test('chart clicks choose the closest actual sample and retain the earlier sample on a tie', () => {
  const { container } = dom(), selected = [];
  mountEffort(container, session(), sample => selected.push(sample.index));
  const chart = byId(container, 'effort-chart');
  const clickTime = seconds => chart.emit('click', { clientX: 10 + (0.06 + seconds / 120 * 0.88) * 300 });
  clickTime(15); assert.equal(selected.at(-1), 3);
  clickTime(19); assert.equal(selected.at(-1), 4);
  chart.emit('click', { clientX: -100 }); assert.equal(selected.at(-1), 0);
  chart.emit('click', { clientX: 999 }); assert.equal(selected.at(-1), 6);
  const before = selected.length; chart.emit('click', { clientX: NaN });
  assert.equal(selected.length, before);
});

test('all modes including imported and Hangboard work with missing lanes and signed zero elevations', () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
    const { container } = dom(), emitted = [];
    const s = session({ mode, imported: true, trace: [[1, null, -10, 40, 10], [5, null, 0, 40, 10]], tracePhases: ['rest', 'rest'], attempts: [] });
    mountEffort(container, s, sample => emitted.push(sample));
    assert.equal(emitted[0].index, 1, 'high point is the default when HR is missing');
    assert.equal(emitted[0].altitude, 0);
    assert.equal(emitted[0].geo === null, !['Outdoor', 'Boulder'].includes(mode));
    assert.equal(byId(container, 'effort-peak').disabled, true); assert.equal(byId(container, 'effort-high').disabled, false);
    assert.match(text(container), /Elevation/); assert.match(text(container), /-10–0 m/);
    assert.match(byId(container, 'effort-detail').textContent, /HR unavailable.*0 m/);
    assert.doesNotMatch(byId(container, 'effort-detail').textContent, /Climb|ambiguous/);
    assert.equal(kind(container, 'climb-start').length, 0);
    assert.equal(kind(container, 'bpm').length, 0);
  }
  const { container } = dom();
  mountEffort(container, session({ trace: [[0, 1, null, null, null]], tracePhases: ['recorded'], attempts: [] }));
  assert.equal(byId(container, 'effort-high').disabled, true);
  assert.equal(kind(container, 'altitude').length, 0);
  assert.match(text(container), /1 measured sample/);
});

test('unknown pause locations suppress markers and attribution while known pauses keep removed slots unmappable', () => {
  const { container } = dom();
  const sync = mountEffort(container, session({ pausedMs: 1000 }));
  assert.equal(kind(container, 'climb-start').length, 0);
  assert.match(text(container), /Pause timing unavailable · climb markers omitted/);
  sync(1); assert.match(byId(container, 'effort-detail').textContent, /Climb timing unavailable or ambiguous/);
  assert.doesNotMatch(byId(container, 'effort-detail').textContent, /Phone <ridge/);
  const emitted = [];
  const known = mountEffort(container, session({ pausedMs: 1000, pauses: [[startedAt, startedAt + 1000]] }), sample => emitted.push(sample.index));
  const before = emitted.length; known(0); known(1); assert.equal(emitted.length, before);
  assert.equal(kind(container, 'bpm').length, 3);
});

test('overlapping and invalid attempt clocks never imply a unique climb or synthetic pitch timing', () => {
  const { container } = dom(), s = session();
  s.attempts.push({ ...s.attempts[0], grade: '5.8' }, { startedAt: startedAt - 1, finishedAt: startedAt + 10000 }, { startedAt: NaN, finishedAt: startedAt + 10000 });
  const sync = mountEffort(container, s);
  sync(1);
  assert.match(byId(container, 'effort-detail').textContent, /Climb timing unavailable or ambiguous/);
  assert.doesNotMatch(byId(container, 'effort-detail').textContent, /Phone <ridge|Climb 1|P31/);
  assert.equal(kind(container, 'climb-start').length, 3, 'only actual valid clock pairs are drawn');
});

test('malformed display fields use primitive text only without markup or object conversion', () => {
  const bad = { toString() { assert.fail('Malformed field was coerced'); } };
  const { container } = dom(), s = session();
  Object.assign(s.attempts[0], { routeName: bad, grade: bad, system: bad, style: bad });
  s.journal.routes[1].name = bad;
  const sync = mountEffort(container, s); sync(1);
  assert.match(byId(container, 'effort-detail').textContent, /Climb 1.*Grade unavailable.*Style unavailable/);
  s.attempts[0].routeName = '<script>alert(1)</script>';
  sync(1);
  assert.match(byId(container, 'effort-detail').textContent, /<script>alert\(1\)<\/script>/);
  assert.equal(nodes(container).filter(node => node.tagName === 'script').length, 0);
});

test('truncated traces and climb marker limits are disclosed and long-session labels stay at opposite edges', () => {
  const { container } = dom();
  const trace = Array.from({ length: 300 }, (_, i) => [i * 5, 100 + i % 40, -i, null, null]);
  const s = session({ finishedAt: startedAt + 10 * 86400000, trace, tracePhases: trace.map(() => 'climb'),
    attempts: Array.from({ length: 30 }, (_, i) => ({ startedAt: startedAt + i * 10000, finishedAt: startedAt + i * 10000 + 5000 })) });
  mountEffort(container, s);
  assert.match(text(container), /240 measured samples.*first 240 trace rows, later rows omitted/);
  assert.match(text(container), /24 of 30 timed climbs shown/);
  assert.equal(kind(container, 'climb-start').length, 24); assert.equal(kind(container, 'climb-finish').length, 24);
  const ticks = nodes(byId(container, 'effort-chart')).filter(node => node.tagName === 'text' && node.getAttribute('y') === '300');
  assert.deepEqual(ticks.map(node => [node.getAttribute('x'), node.getAttribute('text-anchor')]), [['6%', 'start'], ['94%', 'end']]);
  assert.equal(ticks[1].textContent, '240h 0m 0s');
  assert.ok(nodes(container).length < 650, nodes(container).length);
  for (const node of nodes(byId(container, 'effort-chart'))) {
    for (const key of ['cx', 'cy', 'x1', 'x2', 'y1', 'y2', 'x', 'y']) {
      const value = node.getAttribute(key);
      if (value !== undefined) assert.ok(Number.isFinite(parseFloat(value)), key + '=' + value);
    }
  }
});

test('replacing or hiding the child makes old listeners and map sync inert without touching sibling content', () => {
  const { container, sibling, parent } = dom(), oldEvents = [], newEvents = [];
  const oldSync = mountEffort(container, session(), sample => oldEvents.push(sample.index));
  const oldCursor = byId(container, 'effort-cursor'), oldPeak = byId(container, 'effort-peak'), oldChart = byId(container, 'effort-chart');
  mountEffort(container, session({ trace: [[0, 80, 0, null, null]], attempts: [] }), sample => newEvents.push(sample.index));
  const count = oldEvents.length;
  oldSync(1); oldCursor.value = '0'; oldCursor.emit('input'); oldPeak.emit('click'); oldChart.emit('click', { clientX: 50 });
  assert.equal(oldEvents.length, count); assert.deepEqual(newEvents, [0]);
  assert.equal(parent.children[1], sibling);
  assert.equal(sibling.textContent, 'Existing Journal media and map');
  for (const invalid of [null, {}, session({ startedAt: NaN }), session({ trace: [[0, null, null, 40, 10]] })]) {
    const sync = mountEffort(container, invalid, () => assert.fail('No profile callback'));
    assert.equal(container.hidden, true); assert.equal(container.children.length, 0); sync(0);
  }
});


test('timing lines and the single live cursor paint below the inter-lane header mask and measured lanes', () => {
  const { container } = dom(), emitted = [];
  const s = session({ trace: [[0, 120, 1310, null, null], [10, 150, 1409.5, null, null]], tracePhases: ['climb', 'climb'] });
  const sync = mountEffort(container, s, sample => emitted.push(sample.index));
  const chart = byId(container, 'effort-chart');
  const cursors = kind(chart, 'cursor');
  assert.equal(cursors.length, 1);
  const cursor = cursors[0];
  assert.equal(cursor.getAttribute('y1'), '35'); assert.equal(cursor.getAttribute('y2'), '270');
  assert.equal(cursor.getAttribute('stroke'), '#ffffff'); assert.equal(cursor.getAttribute('opacity'), '0.65');
  const mask = chart.children.find(node => node.tagName === 'rect' && node.getAttribute('y') === '142');
  assert.ok(mask);
  assert.deepEqual(mask.attributes, { x: '0', y: '142', width: '100%', height: '42', fill: '#101a25', 'pointer-events': 'none' });
  for (const line of [...kind(chart, 'time-tick'), ...kind(chart, 'climb-start'), ...kind(chart, 'climb-finish')]) {
    assert.ok(chart.children.indexOf(line) < chart.children.indexOf(cursor));
  }
  assert.ok(chart.children.indexOf(cursor) < chart.children.indexOf(mask));
  for (const lane of ['bpm', 'altitude', 'selected-bpm', 'selected-altitude']) {
    for (const dot of kind(chart, lane)) assert.ok(chart.children.indexOf(mask) < chart.children.indexOf(dot));
  }
  for (const label of chart.children.filter(node => node.tagName === 'text' && ['30', '175'].includes(node.getAttribute('y')))) {
    assert.ok(chart.children.indexOf(mask) < chart.children.indexOf(label));
  }
  assert.ok(text(chart).includes('1310–1409.5 m'));
  assert.equal(kind(chart, 'bpm').length, 2); assert.equal(kind(chart, 'altitude').length, 2);
  sync(0); assert.equal(cursor.getAttribute('x1'), '6%');
  byId(container, 'effort-high').emit('click');
  assert.equal(cursor.getAttribute('x1'), String(6 + 10 / 120 * 88) + '%');
  assert.equal(kind(chart, 'cursor')[0], cursor, 'selection updates the same line without changing paint order');
  const count = emitted.length;
  mountEffort(container, null);
  sync(1); chart.emit('click', { clientX: 10 });
  assert.equal(emitted.length, count); assert.equal(container.children.length, 0);
});
