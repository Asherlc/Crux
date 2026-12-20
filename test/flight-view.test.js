import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { flightModel as realModel, drawFlight as realDraw } from '../.tools/flight.js';

const source = readFileSync(new URL('../.tools/flight-view.js', import.meta.url), 'utf8')
  .replace(/^import[^\n]*\n/, '').replace('export function mountFlight', 'function mountFlight') + '\nmountFlight;';
const startedAt = Date.UTC(2026, 11, 18);
const project = () => ({ session: { mode: 'Outdoor', startedAt, finishedAt: startedAt + 100000 }, items: [] });
const anchors = [{ key: 'pin:1', at: startedAt + 50000 }, { key: 'pin:2', at: null }];

function harness(options = {}) {
  const nodes = [], frames = new Map(), revoked = [], blobs = new Map(), draws = [], pixels = [], tracks = [], recorders = [], contexts = [];
  let sequence = 0;
  const track = () => {
    const value = { stops: 0, stop() { this.stops++; } };
    tracks.push(value);
    return value;
  };
  const stream = () => {
    const values = [track()];
    return { getTracks: () => values, getAudioTracks: () => values, addTrack: value => values.push(value) };
  };
  const ctx = { fillRect: (...args) => pixels.push(['fillRect', ...args]), drawImage: (...args) => pixels.push(['drawImage', ...args]) };
  for (const key of ['save', 'restore', 'setTransform', 'setLineDash', 'beginPath', 'rect', 'clip', 'moveTo', 'lineTo', 'stroke', 'closePath', 'fill', 'arc']) ctx[key] = () => {};
  ctx.fillText = (...args) => pixels.push(['fillText', ...args]);
  const doc = { createElement(tag) {
    const node = { tag, children: [], style: {}, textContent: '', handlers: {}, checked: false, disabled: false, hidden: false,
      append(child) { child.parentNode = this; this.children.push(child); },
      setAttribute(key, value) { this[key] = value; },
      removeAttribute(key) { delete this[key]; },
      addEventListener(key, fn) { (this.handlers[key] ||= []).push(fn); },
      removeEventListener(key, fn) { this.handlers[key] = (this.handlers[key] || []).filter(value => value !== fn); },
      emit(key) { let result; for (const fn of this.handlers[key] || []) result = fn({ target: this }); return result; }
    };
    if (tag === 'canvas') {
      node.getContext = () => { ctx.canvas = node; return options.noCanvas ? null : ctx; };
      if (!options.noCapture) node.captureStream = fps => { assert.equal(fps, 30); return stream(); };
    }
    if (tag === 'video' || tag === 'img') {
      Object.assign(node, { naturalWidth: 600, naturalHeight: 400, videoWidth: 640, videoHeight: 360, duration: 12,
        readyState: 2, currentTime: 0, paused: true, plays: 0, loads: 0,
        pause() { this.paused = true; },
        play() { this.plays++; this.paused = false; return Promise.resolve(); },
        load() { this.loads++; }
      });
    }
    nodes.push(node);
    return node;
  } };
  class Recorder {
    static isTypeSupported(type) { return type === (options.mime || 'video/webm'); }
    constructor(stream, config) {
      this.stream = stream;
      this.mimeType = config.mimeType || options.mime || 'video/webm';
      this.state = 'inactive';
      recorders.push(this);
    }
    start() { if (options.startError) throw new Error('Start failed'); this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob(['canvas pixels'], { type: this.mimeType }) });
      this.onstop?.();
    }
  }
  class AudioContext {
    constructor() { this.currentTime = 0; this.destination = {}; this.closed = false; this.oscillators = []; contexts.push(this); }
    createMediaStreamDestination() { return { stream: stream() }; }
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} }; }
    createOscillator() {
      const oscillator = { stops: 0, frequency: { setValueAtTime() {} }, connect() {}, start() {}, stop() { this.stops++; } };
      this.oscillators.push(oscillator);
      return oscillator;
    }
    resume() { return options.resume ? options.resume() : Promise.resolve(); }
    close() { this.closed = true; return Promise.resolve(); }
  }
  const win = { Blob, URL: { createObjectURL(blob) { const key = 'blob:' + blobs.size; blobs.set(key, blob); return key; }, revokeObjectURL: value => revoked.push(value) },
    requestAnimationFrame(fn) { frames.set(++sequence, fn); return sequence; }, cancelAnimationFrame(id) { frames.delete(id); },
    MediaRecorder: options.noRecorder ? undefined : Recorder, AudioContext: options.noAudio ? undefined : AudioContext };
  doc.defaultView = win;
  const container = doc.createElement('div');
  container.ownerDocument = doc;
  const model = { duration: 100, points: [{ time: 0 }, { time: 100 }], segments: [], elevated: true };
  const mount = vm.runInNewContext(source, { flightModel: session => options.noModel ? null : options.real ? realModel(session) : model,
    drawFlight: (context, scene, seconds, style, ...camera) => { if (options.drawError) throw new Error('No draw'); if (options.real) realDraw(context, scene, seconds, style, ...camera); draws.push({ context, scene, seconds, style, camera }); } });
  const p = options.project || project();
  const cleanup = mount(container, p, anchors);
  const text = () => nodes.map(node => node.textContent).join('\n');
  const button = text => nodes.find(node => node.tag === 'button' && node.textContent === text);
  const inputFor = text => nodes.find(node => node.tag === 'label' && node.textContent === text)?.children[0];
  const mediaBoxes = () => nodes.filter(node => node.tag === 'input' && node.type === 'checkbox' && node.parentNode.children.some(child => child.tag === 'span' && !child.textContent.includes('I reviewed')));
  const privacy = () => nodes.find(node => node.type === 'checkbox' && node.parentNode.children.some(child => child.textContent.includes('I reviewed')));
  return { nodes, draws, pixels, frames, tracks, recorders, contexts, blobs, revoked, cleanup, text, button, inputFor, mediaBoxes, privacy,
    click: text => button(text).emit('click'),
    frame(now) { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(fn => fn(now)); },
    download: () => nodes.find(node => node.tag === 'a'),
    canvas: () => nodes.find(node => node.tag === 'canvas') };
}

function mediaProject(count = 1, video = false) {
  const p = project();
  p.items = Array.from({ length: count }, (_, index) => ({ data: video ? 'data:video/mp4;base64,AAAA' : 'data:image/jpeg;base64,AAAA',
    name: '<private file ' + index + '>', key: 'pin:1', at: startedAt, note: 'private note' }));
  return p;
}

test('unsupported or missing routes and canvas give helpful local fallback', () => {
  for (const options of [{ noModel: true }, { noCanvas: true }, { project: { session: { mode: 'Indoor' } } }]) {
    const ui = harness(options);
    assert.match(ui.text(), /GPS|Canvas/);
    assert.equal(ui.button('Record download'), undefined);
    ui.cleanup();
  }
  const ui = harness({ noRecorder: true });
  assert.match(ui.text(), /Recording is unavailable/);
  assert.equal(ui.button('Record download').disabled, true);
  ui.cleanup();
});

test('wall-clock playback, pause, scrub, reset, durations and three scene styles', async () => {
  const ui = harness();
  assert.equal(ui.canvas().width, 1280);
  assert.equal(ui.canvas().height, 720);
  assert.equal(ui.canvas().style.width, '100%');
  assert.equal(ui.contexts.length, 0, 'music is Off by default');
  assert.equal(ui.nodes.filter(node => node.tag === 'video' || node.tag === 'img').length, 0);
  await ui.click('Play');
  ui.frame(0); ui.frame(5000);
  assert.equal(ui.draws.at(-1).seconds, 50);
  ui.click('Pause');
  assert.equal(ui.frames.size, 0);
  const scrub = ui.inputFor('Session elapsed seconds');
  scrub.value = '75'; scrub.emit('input');
  assert.equal(ui.draws.at(-1).seconds, 75);
  for (const style of ['paper', 'forest', 'night']) {
    const control = ui.inputFor('Appearance'); control.value = style; control.emit('change');
    assert.equal(ui.draws.at(-1).style, style);
  }
  const duration = ui.inputFor('Playback and export length');
  duration.value = '20'; duration.emit('change');
  ui.click('Reset');
  await ui.click('Play');
  ui.frame(0); ui.frame(10000);
  assert.equal(ui.draws.at(-1).seconds, 50);
  ui.frame(20000);
  assert.equal(ui.draws.at(-1).seconds, 100);
  assert.equal(ui.frames.size, 0);
  ui.cleanup();
});

test('overlays require explicit selection and valid anchor time, maximum fifteen, and no private text is painted', () => {
  const p = mediaProject(17);
  p.items[16].key = 'pin:2';
  const original = JSON.stringify(p);
  const ui = harness({ project: p });
  const boxes = ui.mediaBoxes();
  assert.equal(boxes.length, 17);
  assert.ok(boxes.every(box => !box.checked));
  assert.equal(boxes[16].disabled, true);
  assert.match(ui.text(), /anchor has no recorded session time/);
  assert.equal(ui.nodes.filter(node => node.tag === 'img').length, 0);
  for (const box of boxes.slice(0, 15)) {
    box.checked = true; box.emit('change');
    ui.nodes.filter(node => node.tag === 'img').at(-1).onload();
  }
  boxes[15].checked = true; boxes[15].emit('change');
  assert.equal(boxes[15].checked, false);
  assert.match(ui.text(), /at most 15/);
  assert.equal(ui.pixels.filter(call => call[0] === 'drawImage').length, 0, 'anchor is at 50 seconds, not source item time');
  const scrub = ui.inputFor('Session elapsed seconds');
  scrub.value = '50'; scrub.emit('input');
  const images = ui.pixels.filter(call => call[0] === 'drawImage');
  assert.equal(images.length, 15);
  assert.ok(images.every(call => call[3] >= 0 && call[3] + call[5] <= 720), 'overlay rows fit the canvas');
  assert.equal(JSON.stringify(p), original, 'project is never modified');
  const image = ui.nodes.find(node => node.tag === 'img');
  const late = image.onload;
  ui.cleanup();
  const draws = ui.draws.length;
  late();
  assert.equal(ui.draws.length, draws);
  assert.equal(image.src, undefined);
});

test('short video offset, muted playback, decode errors and long clips are handled locally', async () => {
  const ui = harness({ project: mediaProject(2, true) });
  const boxes = ui.mediaBoxes();
  boxes[0].checked = true; boxes[0].emit('change');
  const video = ui.nodes.filter(node => node.tag === 'video').at(-1);
  assert.equal(video.muted, true);
  assert.equal(video.playsInline, true);
  assert.equal(video.plays, 0);
  video.onloadedmetadata();
  const offset = ui.nodes.find(node => node.type === 'number');
  assert.equal(offset.max, '7');
  offset.value = '99'; offset.emit('change');
  assert.equal(offset.value, '7');
  const scrub = ui.inputFor('Session elapsed seconds');
  scrub.value = '50'; scrub.emit('input');
  assert.equal(video.currentTime, 7);
  await ui.click('Play');
  ui.frame(0);
  assert.ok(video.plays > 0);
  boxes[1].checked = true; boxes[1].emit('change');
  const long = ui.nodes.filter(node => node.tag === 'video').at(-1);
  long.duration = 61; long.onloadedmetadata();
  assert.equal(boxes[1].checked, false);
  assert.match(ui.text(), /at most 60 seconds/);
  assert.equal(long.src, undefined);
  boxes[1].checked = true; boxes[1].emit('change');
  ui.nodes.filter(node => node.tag === 'video').at(-1).onerror();
  assert.equal(boxes[1].checked, false);
  assert.match(ui.text(), /cannot be decoded/);
  ui.cleanup();
  assert.equal(video.src, undefined);
  assert.equal(video.paused, true);
});

test('privacy review gates recording, actual MIME controls extension, and only canvas pixels are downloaded', async () => {
  for (const mime of ['video/webm', 'video/mp4']) {
    const ui = harness({ mime });
    await ui.click('Record download');
    assert.match(ui.text(), /privacy check/);
    assert.equal(ui.recorders.length, 0);
    ui.privacy().checked = true;
    await ui.click('Record download');
    assert.equal(ui.recorders.length, 1);
    ui.frame(0); ui.frame(10000);
    const link = ui.download();
    assert.equal(link.hidden, false);
    assert.equal(link.download, 'Crux-flyover.' + mime.split('/')[1]);
    const blob = ui.blobs.get(link.href);
    assert.equal(blob.type, mime);
    assert.equal(await blob.text(), 'canvas pixels');
    const url = link.href;
    ui.click('Reset');
    assert.equal(link.hidden, true);
    assert.ok(ui.revoked.includes(url));
    assert.ok(ui.tracks.every(track => track.stops > 0));
    ui.cleanup();
  }
});

test('cancel, recorder errors, startup failures and disposal stop streams and reject late downloads', async () => {
  for (const mode of ['cancel', 'error', 'dispose', 'uncheck', 'change']) {
    const ui = harness();
    ui.privacy().checked = true;
    await ui.click('Record download');
    const recorder = ui.recorders[0];
    const lateStop = recorder.onstop;
    const lateData = recorder.ondataavailable;
    if (mode === 'cancel') ui.click('Cancel recording');
    if (mode === 'error') recorder.onerror();
    if (mode === 'dispose') ui.cleanup();
    if (mode === 'uncheck') { ui.privacy().checked = false; ui.privacy().emit('change'); }
    if (mode === 'change') ui.inputFor('Appearance').emit('change');
    lateData({ data: new Blob(['late'], { type: 'video/webm' }) });
    lateStop();
    assert.equal(ui.blobs.size, 0);
    assert.equal(ui.frames.size, 0);
    assert.ok(ui.tracks.every(track => track.stops > 0));
    ui.cleanup();
  }
  const ui = harness({ startError: true });
  ui.privacy().checked = true;
  await ui.click('Record download');
  assert.match(ui.text(), /could not start/);
  assert.ok(ui.tracks.every(track => track.stops > 0));
  ui.cleanup();
});

test('original synthesized music is opt-in and audio/async startup is fully disposed', async () => {
  const ui = harness();
  const music = ui.inputFor('Original synthesized music');
  music.value = 'bright'; music.emit('change');
  ui.privacy().checked = true;
  await ui.click('Record download');
  assert.equal(ui.contexts.length, 1);
  assert.equal(ui.recorders[0].stream.getTracks().length, 2);
  ui.click('Cancel recording');
  assert.ok(ui.contexts[0].closed);
  assert.ok(ui.contexts[0].oscillators.every(oscillator => oscillator.stops > 0));
  ui.cleanup();
  let resolve;
  const pending = harness({ resume: () => new Promise(done => { resolve = done; }) });
  pending.inputFor('Original synthesized music').value = 'calm';
  pending.privacy().checked = true;
  const recording = pending.click('Record download');
  pending.cleanup();
  resolve();
  await recording;
  assert.equal(pending.recorders.length, 0);
  assert.equal(pending.frames.size, 0);
  assert.ok(pending.contexts[0].closed);
  const unavailable = harness({ noAudio: true });
  unavailable.inputFor('Original synthesized music').value = 'calm';
  await unavailable.click('Play');
  assert.match(unavailable.text(), /Music is unavailable/);
  unavailable.cleanup();
});

test('cleanup removes handlers and stale native callbacks cannot mutate the view', async () => {
  const ui = harness();
  const oldPlay = ui.button('Play').handlers.click[0];
  const oldRecord = ui.button('Record download').handlers.click[0];
  ui.cleanup();
  const draws = ui.draws.length;
  oldPlay(); oldRecord();
  assert.equal(ui.draws.length, draws);
  assert.equal(ui.recorders.length, 0);
  assert.equal(ui.frames.size, 0);
  assert.equal(ui.button('Play').handlers.click.length, 0);
});

test('supplied real scene integrates without exporting labels, notes, HR or raw coordinates and shows gaps', async () => {
  const p = project();
  Object.assign(p.session, { phase: 'finished', attempts: [], pausedMs: 10000,
    pauses: [[startedAt + 20000, startedAt + 30000]], traceInterval: 10,
    trace: [[0, 123, -5, 45, -120], [10, 124, 0, 45.0001, -120], [30, 125, 5, 45.0002, -120], [100, 126, 6, 45.0003, -120]],
    gps: { pins: [{ lat: 45, lon: -120, name: 'Private pin' }] }, journal: { notes: 'Private notes' } });
  const ui = harness({ real: true, project: p });
  assert.equal(ui.draws[0].scene.duration, 100);
  assert.equal(ui.draws[0].scene.elevated, true);
  assert.ok(ui.pixels.some(call => call[0] === 'fillRect' && call[1] === 0 && call[2] === 0 && call[3] === 1280 && call[4] === 720));
  const scrub = ui.inputFor('Session elapsed seconds');
  scrub.value = '25'; scrub.emit('input');
  assert.ok(ui.pixels.some(call => call[0] === 'fillText' && call[1].includes('GPS gap')));
  const text = ui.pixels.filter(call => call[0] === 'fillText').map(call => call[1]).join(' ');
  assert.doesNotMatch(text, /Private pin|Private notes|123|124|125|126|-120|45\.000/);
  for (const style of ['paper', 'forest', 'night']) {
    ui.inputFor('Appearance').value = style;
    ui.inputFor('Appearance').emit('change');
    assert.equal(ui.draws.at(-1).style, style);
  }
  ui.cleanup();
});

test('video seeking does not paint a stale frame and media playback errors cancel recording safely', async () => {
  const ui = harness({ project: mediaProject(1, true) });
  const box = ui.mediaBoxes()[0];
  box.checked = true; box.emit('change');
  const video = ui.nodes.find(node => node.tag === 'video');
  video.onloadedmetadata();
  video.seeking = true;
  const scrub = ui.inputFor('Session elapsed seconds');
  scrub.value = '50'; scrub.emit('input');
  assert.equal(ui.pixels.filter(call => call[0] === 'drawImage').length, 0);
  video.seeking = false;
  video.onseeked();
  assert.equal(ui.pixels.filter(call => call[0] === 'drawImage').length, 1);
  video.play = () => Promise.reject(new Error('Codec refused'));
  ui.privacy().checked = true;
  await ui.click('Record download');
  ui.frame(0); ui.frame(5000);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(ui.text(), /cannot play/);
  assert.equal(ui.blobs.size, 0);
  assert.ok(ui.tracks.every(track => track.stops > 0));
  assert.equal(box.checked, false);
  ui.cleanup();
  assert.equal(video.onseeked, null);
});

test('camera controls redraw at the selected time and Reset restores the default view', () => {
  const ui = harness();
  for (const [label, value] of [['Session elapsed seconds', 41], ['Rotate', 1], ['Tilt', -0.2], ['Zoom', 1.3]]) {
    const node = ui.inputFor(label);
    node.value = String(value);
    node.emit('input');
  }
  assert.equal(ui.draws.at(-1).seconds, 41);
  assert.deepEqual(ui.draws.at(-1).camera, [1, -0.2, 1.3]);
  ui.click('Reset');
  assert.deepEqual(ui.draws.at(-1).camera, [0, 0, 1]);
});
