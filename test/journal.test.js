import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { anchorsFor, matchAnchor, memoItem } from '../.tools/journal-data.js';
import { readProject, readMedia, coverPayload } from '../.tools/journal-files.js';
import { drawTrack } from '../.tools/journal-map.js';
import { timelineHTML } from '../.tools/journal-share.js';
import { effortProfile } from '../setting/track.js';
import { mountEffort } from '../.tools/effort.js';

const source = readFileSync(new URL('../.tools/journal.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../.tools/journal.html', import.meta.url), 'utf8');
const walk = node => [node, ...node.children.flatMap(walk)];
class Element {
  constructor(tag, doc) {
    this.tagName = tag; this.ownerDocument = doc; this.children = []; this.listeners = {};
    this.attributes = {}; this.dataset = {}; this.style = {}; this.value = ''; this.textContent = '';
  }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key]; }
  removeAttribute(key) { delete this.attributes[key]; }
  appendChild(node) { node.parentNode = this; this.children.push(node); return node; }
  append(...nodes) { nodes.forEach(node => this.appendChild(node)); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  removeChild(node) { this.children.splice(this.children.indexOf(node), 1); }
  remove() { this.parentNode?.removeChild(this); }
  get firstChild() { return this.children[0] || null; }
  get childNodes() { return this.children; }
  addEventListener(event, callback) { (this.listeners[event] ||= []).push(callback); }
  removeEventListener(event, callback) { this.listeners[event] = (this.listeners[event] || []).filter(value => value !== callback); }
  fire(event, detail = {}) { (this.listeners[event] || []).forEach(callback => callback({ target: this, preventDefault() {}, ...detail })); }
  click() { if (!this.disabled) this.fire('click'); }
  focus() {} scrollIntoView() {} pause() {} load() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: this.ownerDocument.chartWidth || 640, height: 310 }; }
  querySelectorAll(selector) {
    const attributes = [...selector.matchAll(/\[([^=]+)="([^"]+)"\]/g)];
    return walk(this).slice(1).filter(node => selector === 'audio,video' ? ['audio', 'video'].includes(node.tagName) :
      attributes.length ? attributes.every(([, key, value]) => node.getAttribute(key) === value) :
        selector.startsWith('#') ? node.id === selector.slice(1) : node.tagName === selector);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
function harness(mountEffort) {
  const doc = { createElement(tag) { return new Element(tag, this); }, createElementNS(_, tag) { return this.createElement(tag); } };
  doc.body = doc.createElement('body');
  for (const match of html.matchAll(/<([\w-]+)[^>]*\bid="([^"]+)"/g)) {
    const node = doc.createElement(match[1]); node.id = match[2]; doc.body.appendChild(node);
  }
  doc.getElementById = id => walk(doc.body).find(node => node.id === id) || null;
  const events = {};
  doc.defaultView = { confirm: () => true, setTimeout() {}, addEventListener(name, callback) { events[name] = callback; } };
  const mount = new Function('anchorsFor', 'matchAnchor', 'memoItem', 'readProject', 'readMedia', 'coverPayload', 'drawTrack', 'timelineHTML', 'mountPoster', 'mountFlight', 'mountEffort',
    source.replace(/^import .*;\n/gm, '').replace('export function mount', 'function mount') + '\nreturn mount;')(
      anchorsFor, matchAnchor, memoItem, readProject, readMedia, coverPayload, drawTrack, timelineHTML, () => {}, () => {}, mountEffort);
  return { doc, events, api: mount(doc), $: doc.getElementById };
}
const project = () => ({ session: { mode: 'Outdoor', phase: 'finished', startedAt: 1000, finishedAt: 11000, attempts: [],
  traceInterval: 5, trace: [[0, 120, 100, 40, 10], [5, null, 102, null, null], [10, 160, 110, 40.0002, 10.0002]] },
  items: [{ data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lL8AAAAASUVORK5CYII=',
    name: 'Photo.png', at: null, source: 'manual', key: 'session', note: 'Private caption' }], cover: null });
const markers = h => h.$('journal-map').querySelectorAll('[data-kind="trace-point"]');
const highlighted = h => markers(h).filter(marker => marker.getAttribute('data-effort-current') === 'true').map(marker => marker.getAttribute('data-key'));

test('chart selection highlights original trace slots only and never places or changes media or dirty state', async () => {
  const mounts = [], syncs = [];
  const h = harness((container, session, onSample) => {
    const profile = effortProfile(session);
    mounts.push(onSample); container.hidden = !profile;
    onSample(profile.samples[0]);
    return index => { syncs.push(index); const sample = profile.samples.find(sample => sample.index === index); if (sample) onSample(sample); };
  });
  await h.api.openJSON(() => JSON.stringify(project()));
  assert.deepEqual(highlighted(h), ['track:0']);
  const saved = h.$('save-state').textContent, selection = h.$('map-selection').textContent;
  mounts[0]({ index: 2, geo: { lat: 40.0002, lon: 10.0002 } });
  assert.deepEqual(highlighted(h), ['track:2']);
  assert.equal(h.$('anchor-select').value, 'session'); assert.equal(h.$('media-caption').value, 'Private caption');
  assert.equal(h.$('map-selection').textContent, selection); assert.equal(h.$('save-state').textContent, saved);
  h.$('media-strip').children[0].click();
  assert.deepEqual(highlighted(h), ['track:2']); assert.equal(mounts.length, 1);
  markers(h).find(marker => marker.getAttribute('data-key') === 'track:2').click();
  assert.deepEqual(syncs, [2]); assert.equal(h.$('anchor-select').value, 'track:2');
  assert.match(h.$('save-state').textContent, /Unsaved changes/);
  mounts[0]({ index: 1, geo: null }); assert.deepEqual(highlighted(h), []);
});

test('failed imports keep effort usable and project switch, close and pagehide reject late effort events', async () => {
  const callbacks = [];
  const h = harness((container, session, callback) => { callbacks.push(callback); container.hidden = false; return () => {}; });
  await h.api.openJSON(() => JSON.stringify(project()));
  const old = callbacks[0]; old({ index: 2, geo: { lat: 40, lon: 10 } });
  await h.api.openJSON(() => '{bad');
  assert.equal(callbacks.length, 1); assert.deepEqual(highlighted(h), ['track:2']);
  await h.api.openJSON(() => JSON.stringify(project()));
  old({ index: 2, geo: { lat: 40, lon: 10 } }); assert.deepEqual(highlighted(h), []);
  callbacks[1]({ index: 0, geo: { lat: 40, lon: 10 } }); assert.deepEqual(highlighted(h), ['track:0']);
  h.$('new-journal').click(); callbacks[1]({ index: 2, geo: { lat: 40, lon: 10 } });
  assert.deepEqual(highlighted(h), []); assert.equal(h.$('journal-effort').hidden, true);
  await h.api.openJSON(() => JSON.stringify(project()));
  callbacks[2]({ index: 0, geo: { lat: 40, lon: 10 } });
  h.events.pagehide({ persisted: true }); assert.deepEqual(highlighted(h), ['track:0']);
  assert.equal(h.$('journal-effort').hidden, false);
  h.events.pagehide({ persisted: false }); callbacks[2]({ index: 0, geo: { lat: 40, lon: 10 } });
  assert.deepEqual(highlighted(h), []); assert.equal(h.$('journal-effort').hidden, true);
});

test('real effort child synchronizes exact trace slots at narrow and wide chart widths without placing media', async () => {
  let mounts = 0;
  const h = harness((...args) => { mounts++; return mountEffort(...args); });
  await h.api.openJSON(() => JSON.stringify(project()));
  assert.equal(h.$('journal-effort').hidden, false);
  const initial = h.$('save-state').textContent;
  h.$('effort-peak').click();
  assert.deepEqual(highlighted(h), ['track:2']);
  assert.match(h.$('effort-detail').textContent, /160 bpm/);
  assert.equal(h.$('anchor-select').value, 'session');
  assert.equal(h.$('save-state').textContent, initial);
  for (const width of [320, 900]) {
    h.doc.chartWidth = width;
    h.$('effort-chart').fire('click', { clientX: width * 0.06 });
    assert.deepEqual(highlighted(h), ['track:0']);
    h.$('effort-chart').fire('click', { clientX: width * 0.94 });
    assert.deepEqual(highlighted(h), ['track:2']);
  }
  h.$('effort-cursor').value = '1'; h.$('effort-cursor').fire('input');
  assert.deepEqual(highlighted(h), [], 'altitude-only sample has no GPS marker');
  h.$('media-strip').children[0].click();
  assert.equal(mounts, 1);
  markers(h).find(marker => marker.getAttribute('data-key') === 'track:2').click();
  assert.equal(h.$('effort-cursor').value, '2');
  assert.deepEqual(highlighted(h), ['track:2']);
  assert.equal(h.$('anchor-select').value, 'track:2', 'map still explicitly places selected media');
  const oldPeak = h.$('effort-peak');
  const empty = project(); empty.session.trace = [];
  await h.api.openJSON(() => JSON.stringify(empty));
  assert.equal(h.$('journal-effort').hidden, true); assert.equal(h.$('journal-effort').children.length, 0);
  oldPeak.click(); assert.deepEqual(highlighted(h), []);
});

test('private effort chart uses full fixed SVG height and intrinsic wrapped legend marks only in editor', () => {
  assert.match(html, /#journal-effort #effort-chart\s*\{[^}]*height: 310px/);
  assert.doesNotMatch(html, /#journal-effort svg\s*\{/);
  assert.match(html, /#journal-effort \.effort-legend\s*\{[^}]*flex-wrap: wrap/);
  assert.match(html, /#journal-effort \.effort-legend svg\s*\{[^}]*width: 12px;[^}]*height: 12px/);
  const input = project(), shared = timelineHTML(readProject(input), anchorsFor(input.session), false);
  assert.doesNotMatch(shared, /effort-chart|journal-effort|effort-cursor|effort-detail/);
});

test('real effort remains available for supported Journal modes while map highlight requires recorded GPS', async () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder']) {
    const h = harness(mountEffort), input = project(); input.session.mode = mode;
    await h.api.openJSON(() => JSON.stringify(input));
    assert.equal(h.$('journal-effort').hidden, false, mode + ' ' + h.$('status').textContent);
    h.$('effort-high').click();
    assert.match(h.$('effort-detail').textContent, /110 m/);
    assert.deepEqual(highlighted(h), ['Outdoor', 'Boulder'].includes(mode) ? ['track:2'] : []);
    assert.equal(h.$('anchor-select').value, 'session');
  }
});

test('Hangboard import reports the existing Journal boundary without mounting an effort panel', async () => {
  let mounts = 0;
  const h = harness((...args) => { mounts++; return mountEffort(...args); });
  const input = project(); input.session.mode = 'Hangboard';
  await h.api.openJSON(() => JSON.stringify(input));
  assert.match(h.$('status').textContent, /Unsupported journal session mode/);
  assert.equal(h.$('status').dataset.error, 'true');
  assert.equal(mounts, 0);
  assert.equal(h.$('journal-effort').children.length, 0);
  assert.equal(h.$('effort-chart'), null);
});
