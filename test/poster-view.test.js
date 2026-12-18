import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountPoster } from '../.tools/poster-view.js';

class Element {
  constructor(tag, doc) {
    this.tagName = tag; this.ownerDocument = doc; this.children = []; this.listeners = new Map();
    this.style = {}; this.dataset = {}; this.attributes = {}; this.value = ''; this.textContent = ''; this.hidden = false;
    if (tag === 'canvas') {
      this.width = 300; this.height = 150;
      this.context = { canvas: this, words: [], images: [], imageBounds: [], save() {}, restore() {}, setTransform() {}, clearRect() {}, fillRect() {},
        createLinearGradient() { return { addColorStop() {} }; }, beginPath() {}, rect() {}, clip() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {}, fill() {},
        fillText(value) { this.words.push(value); }, drawImage(image, ...bounds) { this.images.push(image); this.imageBounds.push(bounds); } };
      if (!doc.noBlob) this.toBlob = (callback, type) => doc.blobs.push({ callback, type, canvas: this });
      this.toDataURL = type => `data:${type};base64,PNG`;
      doc.canvases.push(this);
    }
    if (tag === 'img') doc.images.push(this);
  }
  set innerHTML(value) { throw Error('Unsafe HTML rendering'); }
  append(...nodes) { nodes.forEach(node => this.appendChild(node)); }
  appendChild(node) {
    node.parentNode = this; this.children.push(node);
    if (this.tagName === 'select' && this.children.length === 1) this.value = node.value;
    return node;
  }
  replaceChildren(...nodes) { this.children = []; if (this.tagName === 'select') this.value = ''; this.append(...nodes); }
  remove() { if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key]; }
  removeAttribute(key) { delete this.attributes[key]; delete this[key]; }
  addEventListener(name, handler) {
    if (!this.listeners.has(name)) this.listeners.set(name, []);
    this.listeners.get(name).push(handler);
  }
  removeEventListener(name, handler) {
    const list = this.listeners.get(name) || []; const index = list.indexOf(handler); if (index >= 0) list.splice(index, 1);
  }
  fire(name, data = {}) {
    const event = { target: this, preventDefault() {}, ...data };
    [...(this.listeners.get(name) || [])].forEach(handler => handler(event));
    this.ownerDocument.flush();
  }
  click() { if (!this.disabled) this.fire('click'); }
  getContext() { return this.ownerDocument.unsupported ? null : this.context; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 270, height: this.height / this.width * 270 }; }
  setPointerCapture(id) { this.capture = id; }
  releasePointerCapture(id) { this.fire('lostpointercapture', { pointerId: id }); }
}
function document(options = {}) {
  let next = 0;
  const frames = new Map();
  const doc = { canvases: [], images: [], blobs: [], urls: [], revoked: [], unsupported: options.unsupported, noBlob: options.noBlob,
    createElement(tag) { return new Element(tag, this); },
    flush() { for (const [id, callback] of Array.from(frames)) { frames.delete(id); callback(); } },
  };
  doc.defaultView = { ...(options.noPointer ? {} : { PointerEvent: function PointerEvent() {} }),
    requestAnimationFrame(callback) { const id = ++next; frames.set(id, callback); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    URL: { createObjectURL(blob) { const url = `blob:poster-${doc.urls.length}`; doc.urls.push({ url, blob }); return url; }, revokeObjectURL(url) { doc.revoked.push(url); } },
  };
  return doc;
}
const session = () => ({ mode: 'Outdoor', phase: 'finished', startedAt: 1000000, finishedAt: 1060000, pausedMs: 0,
  durations: { approach: 0, prep: 0, descent: 0 }, phaseStats: {}, current: null, hrCount: 2, hrSum: 280,
  hrZones: { range: [90, 110, 130, 150, 170, 190], ms: [60000, 0, 0, 0, 0] },
  attempts: [{ routeIndex: 1, pitchCount: 1, startedAt: 1010000, finishedAt: 1030000, duration: 20000, send: true, system: 'YDS', grade: '5.10a', ascentM: 12 }],
  trace: [[0, 130, 100, 40, 10], [5, 150, 110, 40, 10.0001]], traceInterval: 5,
  journal: { notes: 'PRIVATE SESSION NOTE', routes: { 1: { name: 'PRIVATE ROUTE NAME' } } },
  gps: { pins: [{ lat: 40, lon: 10, name: 'PRIVATE PIN' }] },
});
const project = () => ({ session: session(), cover: 0, items: [
  { data: 'data:image/png;base64,LOCAL', name: '<img onerror=bad>.png' },
  { data: 'data:image/jpeg;base64,SECOND', name: 'Second photo.jpg' },
  { data: 'data:audio/opus;base64,AUDIO', name: 'Secret memo.opus' },
] });
const walk = element => [element, ...element.children.flatMap(walk)];
function harness(mode = 'photo', options = {}) {
  const doc = document(options), container = doc.createElement('div'), input = project();
  container.dataset.mode = mode;
  const before = JSON.stringify(input), cleanup = mountPoster(container, input, [{ label: 'PRIVATE ANCHOR' }]);
  const find = predicate => walk(container).find(predicate);
  return { doc, container, input, before, cleanup,
    get canvas() { return doc.canvases[0]; },
    field(label) { const element = find(node => node.getAttribute('aria-label') === label); assert.ok(element, label); return element; },
    button(label) { const element = find(node => node.tagName === 'button' && node.textContent === label); assert.ok(element, label); return element; },
    choose(label, value, event = 'change') { const element = this.field(label); element.value = value; element.fire(event); },
    get download() { return find(node => node.tagName === 'a'); },
    get status() { return find(node => node.getAttribute('role') === 'status'); },
    outline() { return find(node => node.style.border === '2px solid #c7f06b'); },
  };
}

test('photo and summary defaults use real renderer layouts, distinct ratios and no automatic media or private data', () => {
  for (const mode of ['photo', 'summary']) {
    const h = harness(mode);
    assert.equal(h.canvas.width, 1080); assert.equal(h.canvas.height, mode === 'summary' ? 1920 : 1350);
    assert.equal(h.doc.images.length, 0); assert.equal(h.canvas.context.images.length, 0);
    const words = h.canvas.context.words.join(' ');
    assert.match(words, /CRUX/); assert.match(words, /OUTDOOR CLIMBING/); assert.match(words, /GRADE ATTEMPTS/);
    assert.doesNotMatch(words, /PRIVATE|AVERAGE HR|ZONE LOAD|RECORDED TRACK|RECORDED DISTANCE|RECORDED ELEVATION/);
    assert.equal(JSON.stringify(h.input), h.before); h.cleanup();
  }
});

test('templates, all aspect ratios and transparent/paper backgrounds are adjustable without modifying project', () => {
  const h = harness();
  for (const [ratio, dimensions] of [['1:1', [1080, 1080]], ['4:5', [1080, 1350]], ['9:16', [1080, 1920]], ['16:9', [1920, 1080]]]) {
    h.choose('Image ratio', ratio); assert.deepEqual([h.canvas.width, h.canvas.height], dimensions);
  }
  h.choose('Template', 'blank'); h.button('Apply template').click();
  assert.equal(h.field('Selected layer').children.length, 1); assert.equal(h.outline().hidden, true);
  h.choose('Background', 'transparent'); assert.equal(h.field('Background').value, 'transparent');
  h.choose('Background', 'photo'); assert.equal(h.field('Background').value, 'transparent'); assert.match(h.status.textContent, /Choose an attached photo/);
  h.choose('Background', 'paper'); h.choose('Template', 'summary'); h.button('Apply template').click();
  assert.equal(h.canvas.height, 1920); assert.equal(h.field('Background').value, 'paper');
  assert.equal(JSON.stringify(h.input), h.before); h.cleanup();
});

test('multiple layers can be added, changed, selected, reordered and deleted with explicit private-layer choices', () => {
  const h = harness(); const initial = h.field('Selected layer').children.length;
  h.choose('Add content', 'heart'); h.button('Add layer').click();
  assert.equal(h.field('Selected layer').children.length, initial + 1);
  assert.match(h.canvas.context.words.join(' '), /AVERAGE HR/);
  h.choose('Add content', 'chart:track'); h.button('Add layer').click();
  assert.match(h.canvas.context.words.join(' '), /RECORDED TRACK/);
  h.choose('Change selected content', 'chart:hr');
  assert.equal(h.field('Change selected content').value, 'chart:hr');
  const selected = Number(h.field('Selected layer').value); h.button('Send backward').click();
  assert.equal(Number(h.field('Selected layer').value), selected - 1); h.button('Bring forward').click();
  assert.equal(Number(h.field('Selected layer').value), selected); h.button('Delete layer').click();
  assert.equal(h.field('Selected layer').children.length, initial + 1);
  h.choose('Horizontal position', '.2', 'input'); h.choose('Vertical position', '.7', 'input'); h.choose('Size', '1.5', 'input');
  assert.equal(h.field('Horizontal position').value, '0.2'); assert.equal(h.field('Vertical position').value, '0.7'); assert.equal(h.field('Size').value, '1.5');
  assert.equal(JSON.stringify(h.input), h.before); h.cleanup();
});

test('pointer hit selection, drag and pinch use renderer bounds while keyboard alternatives move and resize', () => {
  const h = harness(), canvas = h.canvas;
  const pointer = (name, id, x, y) => canvas.fire(name, { pointerId: id, clientX: x * 270, clientY: y * canvas.height / canvas.width * 270 });
  pointer('pointerdown', 1, .5, .12); pointer('pointermove', 1, .6, .12);
  assert.ok(Math.abs(Number(h.field('Horizontal position').value) - .6) < .0001);
  pointer('pointerdown', 2, .7, .12); pointer('pointermove', 2, .8, .12);
  assert.ok(Number(h.field('Size').value) > 1.9); pointer('pointerup', 2, .8, .12); pointer('pointerup', 1, .6, .12);
  const x = Number(h.field('Horizontal position').value); canvas.fire('keydown', { key: 'ArrowRight' });
  assert.ok(Number(h.field('Horizontal position').value) > x); const scale = Number(h.field('Size').value);
  canvas.fire('keydown', { key: '+' }); assert.ok(Number(h.field('Size').value) > scale);
  h.button('Center selection').click(); assert.equal(h.field('Horizontal position').value, '0.5');
  canvas.fire('keydown', { key: 'Delete' }); assert.ok(h.field('Selected layer').children.length > 1);
  h.cleanup();
});

test('explicit local photo selection handles stale/failed decoding and photo crop has position and size controls', () => {
  const h = harness();
  h.choose('Attached local photo', '0'); const first = h.doc.images[0], oldLoad = first.onload;
  h.choose('Attached local photo', '1'); const second = h.doc.images[1];
  first.naturalWidth = 2000; first.naturalHeight = 1000; oldLoad();
  assert.equal(h.field('Background').value, 'dark');
  second.naturalWidth = 3000; second.naturalHeight = 2000; second.onload(); h.doc.flush();
  assert.equal(h.field('Background').value, 'photo'); assert.equal(h.field('Selected layer').value, '-1');
  assert.equal(h.field('Size').min, '1'); h.choose('Size', '2', 'input');
  assert.equal(h.canvas.context.images[h.canvas.context.images.length - 1], second);
  h.choose('Attached local photo', '0'); h.doc.images[2].onerror();
  assert.equal(h.field('Attached local photo').value, '1'); assert.equal(h.field('Background').value, 'photo');
  h.choose('Attached local photo', '0'); const stale = h.doc.images[3].onload;
  h.choose('Background', 'paper'); h.doc.images[3].naturalWidth = 100; h.doc.images[3].naturalHeight = 100; stale(); h.doc.flush();
  assert.equal(h.field('Background').value, 'paper');
  h.choose('Attached local photo', ''); assert.equal(h.field('Selected layer').value, '-1'); assert.equal(h.field('Size').disabled, true);
  assert.equal(JSON.stringify(h.input), h.before); h.cleanup();
});

test('PNG export repaints a fresh canvas, rejects stale callbacks and revokes URLs on edit and cleanup', () => {
  const h = harness(); h.button('Create PNG').click();
  const output = h.doc.blobs[0]; assert.equal(output.type, 'image/png'); assert.notEqual(output.canvas, h.canvas);
  assert.deepEqual([output.canvas.width, output.canvas.height], [h.canvas.width, h.canvas.height]);
  h.choose('Size', '1.2', 'input'); output.callback({ type: 'image/png' });
  assert.equal(h.doc.urls.length, 0); assert.equal(h.download.hidden, true);
  h.button('Create PNG').click(); h.doc.blobs[1].callback({ type: 'image/png' });
  assert.equal(h.download.hidden, false); assert.equal(h.download.download, 'Crux-poster.png');
  assert.equal(h.download.href, 'blob:poster-0'); h.choose('Background', 'paper'); assert.deepEqual(h.doc.revoked, ['blob:poster-0']);
  h.button('Create PNG').click(); h.doc.blobs[2].callback({ type: 'image/png' });
  const late = h.doc.blobs[2].callback; h.cleanup(); late({ type: 'image/png' });
  assert.deepEqual(h.doc.revoked, ['blob:poster-0', 'blob:poster-1']); assert.equal(h.doc.urls.length, 2); assert.equal(h.container.children.length, 0);
});

test('cleanup removes native listeners, pending frames and images and makes retained callbacks inert', () => {
  const h = harness(); const canvas = h.canvas;
  h.choose('Attached local photo', '0'); const image = h.doc.images[0], stale = image.onload;
  const handler = h.field('Horizontal position').listeners.get('input')[0];
  h.cleanup(); h.cleanup();
  assert.equal(image.onload, null); assert.equal(image.src, undefined); assert.equal(h.container.children.length, 0);
  image.naturalWidth = 100; image.naturalHeight = 100; stale(); handler({ target: {} }); h.doc.flush();
  assert.equal(h.doc.urls.length, 0); assert.equal(canvas.listeners.get('pointerdown').length, 0);
});

test('unsupported canvas or gestures fail softly and markup remains local, safe and phone bounded', () => {
  const unsupported = harness('summary', { unsupported: true });
  assert.ok(walk(unsupported.container).some(node => node.textContent.includes('Canvas is unavailable'))); unsupported.cleanup();
  const h = harness('photo', { noPointer: true });
  assert.ok(walk(h.container).some(node => node.textContent.includes('Use the position and size sliders')));
  h.canvas.fire('click', { clientX: 135, clientY: 40.5 }); assert.equal(h.field('Selected layer').value, '0');
  assert.equal(h.canvas.style.maxWidth, '100%'); assert.equal(h.field('Attached local photo').style.minWidth, '0');
  assert.equal(walk(h.container).some(node => ['script', 'iframe', 'video', 'audio'].includes(node.tagName)), false);
  assert.equal(h.field('Attached local photo').children.some(option => option.textContent.includes('Secret memo')), false);
  const source = readFileSync(new URL('../.tools/poster-view.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /innerHTML|fetch\(|XMLHttpRequest|localStorage/); h.cleanup();
});


test('photo dragging pans pixels in gesture direction and editing controls cancel stale drags', () => {
  const h = harness(); h.choose('Attached local photo', '0');
  const image = h.doc.images[0]; image.naturalWidth = 3000; image.naturalHeight = 2000; image.onload(); h.doc.flush();
  h.choose('Size', '2', 'input');
  const canvas = h.canvas;
  const pointer = (name, x, y) => canvas.fire(name, { pointerId: 1, clientX: x * 270, clientY: y * canvas.height / canvas.width * 270 });
  const left = canvas.context.imageBounds[canvas.context.imageBounds.length - 1][0];
  pointer('pointerdown', .98, .5); pointer('pointermove', 1.08, .5);
  assert.ok(Number(h.field('Horizontal position').value) > .5);
  assert.ok(canvas.context.imageBounds[canvas.context.imageBounds.length - 1][0] > left);
  h.choose('Horizontal position', '.2', 'input'); pointer('pointermove', 1.2, .5);
  assert.equal(h.field('Horizontal position').value, '0.2');
  h.choose('Background', 'paper'); assert.equal(h.field('Size').disabled, true); h.cleanup();
});

test('native data-URL PNG fallback stays local and failed blob creation remains actionable', () => {
  const fallback = harness('summary', { noBlob: true });
  fallback.button('Create PNG').click(); assert.match(fallback.download.href, /^data:image\/png/);
  assert.equal(fallback.download.hidden, false); fallback.choose('Background', 'paper');
  assert.equal(fallback.download.hidden, true); assert.equal(fallback.download.href, undefined); fallback.cleanup();
  const h = harness(); h.button('Create PNG').click(); h.doc.blobs[0].callback(null);
  assert.match(h.status.textContent, /PNG export failed/); assert.equal(h.button('Create PNG').disabled, false);
  h.button('Create PNG').click(); h.doc.defaultView.URL.createObjectURL = () => { throw Error('Unavailable'); };
  assert.doesNotThrow(() => h.doc.blobs[1].callback({ type: 'image/png' }));
  assert.match(h.status.textContent, /could not prepare a download/); h.cleanup();
});
