import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { anchorsFor, matchAnchor, memoItem } from '../.tools/journal-data.js';
import { readProject, readMedia, coverPayload } from '../.tools/journal-files.js';
import { drawTrack } from '../.tools/journal-map.js';
import { timelineHTML } from '../.tools/journal-share.js';
import { effortProfile } from '../setting/track.js';
import { mountEffort } from '../.tools/effort.js';
import { hangProgress } from '../common/hangboard.js';
import { validatePlan } from '../common/workouts.js';
import { transcribeMemo as realTranscribeMemo } from '../.tools/transcript.js';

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
function harness(effort = mountEffort, transcribeMemo = realTranscribeMemo, overrides = {}) {
  const doc = { createElement(tag) { return new Element(tag, this); }, createElementNS(_, tag) { return this.createElement(tag); } };
  doc.body = doc.createElement('body');
  for (const match of html.matchAll(/<([\w-]+)[^>]*\bid="([^"]+)"/g)) {
    const node = doc.createElement(match[1]); node.id = match[2]; doc.body.appendChild(node);
  }
  doc.getElementById = id => walk(doc.body).find(node => node.id === id) || null;
  const events = {};
  doc.defaultView = { confirm: () => true, setTimeout() {}, addEventListener(name, callback) { events[name] = callback; } };
  const mount = new Function('anchorsFor', 'matchAnchor', 'memoItem', 'readProject', 'readMedia', 'coverPayload', 'drawTrack', 'timelineHTML', 'mountPoster', 'mountFlight', 'mountEffort', 'hangProgress', 'transcribeMemo',
    source.replace(/^import .*;\n/gm, '').replace('export function mount', 'function mount') + '\nreturn mount;')(
      anchorsFor, matchAnchor, memoItem, readProject, readMedia, coverPayload, drawTrack, overrides.timelineHTML || timelineHTML, overrides.mountPoster || (() => {}), overrides.mountFlight || (() => {}), effort, hangProgress, transcribeMemo);
  return { doc, events, api: mount(doc), $: doc.getElementById,
    async click(id) { await Promise.all((doc.getElementById(id).listeners.click || []).map(callback => callback({ target: doc.getElementById(id) }))); } };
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

function hangboard() {
  const input = project();
  Object.assign(input.session, { mode: 'Hangboard', discipline: 'hangboard', finishedAt: 21000, pausedMs: 0,
    hrSum: 280, hrCount: 2, plan: validatePlan({ exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 5, restSeconds: 1, reps: 2 }] }) });
  return input;
}

test('genuine finished Hangboard supports a session anchor and timed hold header while malformed inputs still fail', async () => {
  const input = hangboard(), h = harness();
  await h.api.openJSON(() => JSON.stringify(input));
  assert.equal(h.$('status').dataset.error, 'false', h.$('status').textContent);
  assert.deepEqual(anchorsFor(input.session).map(anchor => anchor.key), ['session']);
  assert.equal(h.$('journal-map').hidden, true);
  const header = walk(h.$('highlights')).map(node => node.textContent).join(' ');
  assert.match(header, /2 Completed holds 2 planned holds/); assert.match(header, /0m 10s Hang time/); assert.match(header, /140 bpm/);
  assert.doesNotMatch(header, /Recorded climbs|Recorded gain/);
  for (const patch of [{ plan: null }, { discipline: 'rock' }, { attempts: [{}] }, { gps: { pins: [{ lat: 40, lon: 10 }] } }, { mode: 'Other' }]) {
    assert.throws(() => readProject({ ...input, session: { ...input.session, ...patch } }));
  }
});


const rawMemo = Buffer.from([0, 1, 254, 255]);
function memoProject(input = project()) {
  input.items = [{ ...memoItem(input.session, anchorsFor(input.session), { startedAt: input.session.startedAt, pin: 0, opus: rawMemo.toString('base64') }), note: 'Caption stays separate' }];
  input.cover = null; return input;
}
function downloads(t) {
  const blobs = [];
  t.mock.method(URL, 'createObjectURL', blob => { blobs.push(blob); return 'blob:test-' + blobs.length; });
  t.mock.method(URL, 'revokeObjectURL', () => {});
  return blobs;
}
async function exported(h, blobs) {
  await h.click('save-project'); return JSON.parse(await blobs.at(-1).text());
}
function deferredSpeech() {
  const calls = [];
  const run = (item, signal) => new Promise((resolve, reject) => { calls.push({ item, signal, resolve, reject }); });
  return { calls, run };
}

test('private perceived effort includes zero and fractional effective ratings for all Journal modes', async () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
    for (const effort of [0, 7.5, 10]) {
      const input = mode === 'Hangboard' ? hangboard() : project(); input.session.mode = mode;
      input.session.journal = { notes: '', routes: {}, effort };
      const h = harness(); await h.api.openJSON(() => JSON.stringify(input));
      assert.equal(h.$('session-perceived-effort').hidden, false);
      assert.equal(h.$('session-perceived-effort').textContent, `Perceived effort ${effort}/10 · private session rating`);
      assert.deepEqual(readProject(input).session.journal.effort, effort);
    }
  }
  for (const effort of [-1, 11, '7.5', null, {}]) {
    const input = project(); input.session.journal = { effort };
    const h = harness(); await h.api.openJSON(() => JSON.stringify(input));
    assert.equal(h.$('session-perceived-effort').hidden, true); assert.equal(h.$('session-perceived-effort').textContent, '');
  }
});

test('manual private transcripts round trip through a portable project without captions changing or speech activation', async t => {
  const blobs = downloads(t); let calls = 0;
  const h = harness(mountEffort, async () => { calls++; return 'Unexpected'; });
  const input = memoProject(hangboard()); input.session.journal = { effort: 7.5 };
  await h.api.openJSON(() => JSON.stringify(input));
  assert.equal(h.$('memo-transcript').hidden, false); assert.equal(calls, 0);
  h.$('memo-transcript-text').value = ' Private transcript\nsecond line ';
  h.$('memo-transcript-text').fire('input');
  assert.match(h.$('save-state').textContent, /Unsaved changes/);
  const saved = await exported(h, blobs);
  assert.equal(saved.items[0].transcript, 'Private transcript\nsecond line');
  assert.equal(saved.items[0].note, 'Caption stays separate'); assert.equal(calls, 0);
  const restored = harness(); await restored.api.openJSON(() => JSON.stringify(saved));
  assert.equal(restored.$('memo-transcript-text').value, saved.items[0].transcript);
  assert.equal(restored.$('media-caption').value, 'Caption stays separate');
  assert.equal(restored.$('session-perceived-effort').textContent, 'Perceived effort 7.5/10 · private session rating');
  h.$('memo-transcript-text').value = '  \n '; h.$('memo-transcript-text').fire('input');
  assert.ok(!Object.hasOwn((await exported(h, blobs)).items[0], 'transcript'));
  restored.$('new-journal').click();
  assert.equal(restored.$('memo-transcript-text').value, ''); assert.equal(restored.$('memo-transcript').hidden, true);
});

test('transcript validation is memo-only, bounded and blank-omitting with actual audio validation', () => {
  const value = memoProject(); value.items[0].transcript = '😀'.repeat(1000);
  const fresh = readProject(value); assert.equal(fresh.items[0].transcript.length, 2000);
  fresh.items[0].transcript = 'Changed'; assert.notEqual(value.items[0].transcript, fresh.items[0].transcript);
  for (const transcript of [null, 1, {}, 'x'.repeat(2001)]) assert.throws(() => readProject({ ...value, items: [{ ...value.items[0], transcript }] }), /transcript/i);
  value.items[0].transcript = ' \n '; assert.ok(!Object.hasOwn(readProject(value).items[0], 'transcript'));
  const photo = project(); photo.items[0].transcript = 'Private'; assert.throws(() => readProject(photo), /transcript/i);
  photo.items[0].source = 'watch memo'; delete photo.items[0].transcript;
  assert.throws(() => readProject(photo), /Opus or Ogg audio/);
});

test('only an explicit local click activates speech and a successful transcript stays separate from the caption', async t => {
  const blobs = downloads(t), speech = deferredSpeech(), h = harness(mountEffort, speech.run);
  await h.api.openJSON(() => JSON.stringify(memoProject()));
  assert.equal(speech.calls.length, 0);
  const pending = h.click('transcribe-local');
  assert.equal(speech.calls.length, 1); assert.equal(speech.calls[0].item.source, 'watch memo');
  assert.ok(speech.calls[0].signal instanceof AbortSignal);
  assert.equal(h.$('transcribe-local').disabled, true); assert.equal(h.$('transcribe-cancel').hidden, false);
  speech.calls[0].resolve(' Recognized words '); await pending;
  assert.equal(h.$('memo-transcript-text').value, 'Recognized words');
  assert.equal(h.$('media-caption').value, 'Caption stays separate');
  assert.equal(h.$('transcribe-local').disabled, false); assert.equal(h.$('transcribe-cancel').hidden, true);
  const saved = await exported(h, blobs); assert.equal(saved.items[0].transcript, 'Recognized words'); assert.equal(saved.items[0].note, 'Caption stays separate');
});

test('existing text requires replacement confirmation and typing cancels a pending overwrite', async t => {
  const blobs = downloads(t), speech = deferredSpeech(), h = harness(mountEffort, speech.run), input = memoProject();
  input.items[0].transcript = 'Existing private text'; await h.api.openJSON(() => JSON.stringify(input));
  h.doc.defaultView.confirm = () => false; await h.click('transcribe-local'); assert.equal(speech.calls.length, 0);
  h.doc.defaultView.confirm = () => true;
  const pending = h.click('transcribe-local');
  h.$('memo-transcript-text').value = 'My corrected text'; h.$('memo-transcript-text').fire('input');
  assert.equal(speech.calls[0].signal.aborted, true);
  speech.calls[0].resolve('Late replacement'); await pending;
  assert.equal(h.$('memo-transcript-text').value, 'My corrected text');
  assert.equal((await exported(h, blobs)).items[0].transcript, 'My corrected text');
});

test('safe failures empty or excessive results preserve private text and real unsupported browsers stay actionable', async () => {
  for (const result of [new Error('Installed browser language unavailable. No download was attempted.'), '', 'x'.repeat(2001)]) {
    const h = harness(mountEffort, async () => { if (result instanceof Error) throw result; return result; });
    const input = memoProject(); input.items[0].transcript = 'Kept'; await h.api.openJSON(() => JSON.stringify(input));
    await h.click('transcribe-local');
    assert.equal(h.$('memo-transcript-text').value, 'Kept'); assert.equal(h.$('transcribe-local').disabled, false);
    assert.equal(h.$('transcribe-cancel').hidden, true);
    assert.ok(h.$('transcript-status').textContent);
    assert.doesNotMatch(h.$('save-state').textContent, /Unsaved changes/);
  }
  const h = harness(); await h.api.openJSON(() => JSON.stringify(memoProject())); await h.click('transcribe-local');
  assert.match(h.$('transcript-status').textContent, /on-device transcription/);
  assert.doesNotMatch(h.$('transcript-status').textContent, /data:audio|AAH/);
});

test('selection changes edits open close removal cancel and pagehide abort stale local operations', async () => {
  for (const action of ['selection', 'caption', 'notes', 'open', 'close', 'remove', 'cancel', 'pagehide']) {
    const speech = deferredSpeech(), h = harness(mountEffort, speech.run), input = memoProject();
    input.items.push({ ...input.items[0], name: 'Second memo.opus' });
    await h.api.openJSON(() => JSON.stringify(input)); const pending = h.click('transcribe-local');
    if (action === 'selection') h.$('media-strip').children[1].click();
    if (action === 'caption') { h.$('media-caption').value = 'New caption'; h.$('media-caption').fire('input'); }
    if (action === 'notes') { h.$('journal-notes').value = 'New notes'; h.$('journal-notes').fire('input'); }
    if (action === 'open') await h.api.openJSON(() => JSON.stringify(memoProject()));
    if (action === 'close') h.$('new-journal').click();
    if (action === 'remove') h.$('remove-media').click();
    if (action === 'cancel') h.$('transcribe-cancel').click();
    if (action === 'pagehide') h.events.pagehide({ persisted: true });
    assert.equal(speech.calls[0].signal.aborted, true, action);
    speech.calls[0].resolve('STALE_PRIVATE_RESULT'); await pending;
    assert.ok(!walk(h.doc.body).some(node => node.textContent.includes('STALE_PRIVATE_RESULT') || node.value.includes('STALE_PRIVATE_RESULT')), action);
    assert.equal(h.$('transcribe-local').disabled, false, action);
  }
});

test('a cancelled operation settling cannot release a newer transcription control slot', async () => {
  const speech = deferredSpeech(), h = harness(mountEffort, speech.run);
  await h.api.openJSON(() => JSON.stringify(memoProject()));
  const first = h.click('transcribe-local'); h.$('transcribe-cancel').click();
  const second = h.click('transcribe-local'); speech.calls[0].resolve('Old'); await first;
  assert.equal(h.$('transcribe-local').disabled, true); assert.equal(h.$('transcribe-cancel').hidden, false);
  speech.calls[1].resolve('Current'); await second; assert.equal(h.$('memo-transcript-text').value, 'Current');
});

test('sharing boundaries exclude private transcript and perceived effort while captions and original audio remain', async t => {
  const blobs = downloads(t), previews = [], shares = [];
  const h = harness(mountEffort, realTranscribeMemo, {
    mountPoster: (_, value) => { previews.push(value); return () => {}; },
    mountFlight: (_, value) => { previews.push(value); return () => {}; },
    timelineHTML: (...args) => { shares.push(args[0]); return timelineHTML(...args); },
  });
  const input = memoProject(); input.session.journal = { effort: 7.5 }; input.session.rpe = 8;
  input.items[0].transcript = 'TRANSCRIPT_PRIVATE_SECRET';
  await h.api.openJSON(() => JSON.stringify(input));
  for (const id of ['custom-photo', 'data-summary', 'flight-open']) h.$(id).click();
  await h.click('share-timeline');
  for (const value of [...previews, ...shares]) {
    assert.ok(!Object.hasOwn(value.items[0], 'transcript'));
    assert.ok(!Object.hasOwn(value.session.journal, 'effort'));
    assert.ok(!Object.hasOwn(value.session, 'rpe'));
    assert.equal(value.items[0].note, 'Caption stays separate'); assert.equal(value.items[0].data, input.items[0].data);
  }
  const shared = await blobs.at(-1).text();
  assert.ok(!shared.includes('TRANSCRIPT_PRIVATE_SECRET')); assert.ok(!shared.includes('Perceived effort'));
  assert.ok(shared.includes('Caption stays separate')); assert.ok(shared.includes(input.items[0].data));
  const privateCopy = await exported(h, blobs); assert.equal(privateCopy.items[0].transcript, 'TRANSCRIPT_PRIVATE_SECRET');
  assert.equal(privateCopy.session.journal.effort, 7.5);
  assert.match(html, /original audio may be included when you share attached media/);
});

test('watch Ogg Opus is normalized by its real signature on add restore and share without changing bytes', async t => {
  const blobs = downloads(t), ogg = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(23), Buffer.from('OpusHead'), Buffer.alloc(12)]);
  const payload = { startedAt: 1000, pin: 0, opus: ogg.toString('base64') };
  const h = harness(); await h.api.openJSON(() => JSON.stringify({ ...project(), items: [], cover: null }));
  h.$('memo-json').value = JSON.stringify(payload); await h.click('add-memo');
  const expected = 'data:audio/ogg;base64,' + payload.opus;
  assert.equal(h.$('media-preview').children[0].src, expected);
  const saved = await exported(h, blobs); assert.equal(saved.items[0].data, expected);
  assert.deepEqual(Buffer.from(saved.items[0].data.split(',')[1], 'base64'), ogg);
  const legacy = { ...saved, items: [{ ...saved.items[0], data: 'data:audio/opus;base64,' + payload.opus }] };
  assert.equal(readProject(legacy).items[0].data, expected);
  const restored = harness(); await restored.api.openJSON(() => JSON.stringify(legacy));
  assert.equal(restored.$('media-preview').children[0].src, expected);
  await restored.click('share-timeline'); assert.ok((await blobs.at(-1).text()).includes(expected));
  const raw = memoProject(); assert.equal(readProject(raw).items[0].data, raw.items[0].data);
  for (const mime of ['audio/opus', 'audio/ogg']) {
    const maximum = Buffer.concat([ogg, Buffer.alloc(128 * 1024 - ogg.length)]);
    const value = { ...saved, items: [{ ...saved.items[0], data: `data:${mime};base64,${maximum.toString('base64')}` }] };
    assert.equal(readProject(value).items[0].data.startsWith('data:audio/ogg;'), true);
    value.items[0].data = `data:${mime};base64,${Buffer.concat([maximum, Buffer.from([0])]).toString('base64')}`;
    assert.throws(() => readProject(value), /128 KiB/);
  }
});

test('private climb comparison pages measured values, missing data and zeros and clears on close', async () => {
  const h = harness(), input = project();
  input.session.attempts = Array.from({ length: 21 }, (_, i) => ({ startedAt: 1000 + i * 100,
    finishedAt: 1100 + i * 100, duration: 100, system: 'YDS', grade: '5.10a', style: 'Flash',
    ascentM: i ? null : 0, falls: i ? null : 0, hrSum: 280, hrCount: 2 }));
  await h.api.openJSON(() => JSON.stringify(input));
  const rows = h.$('climb-rows').children;
  assert.equal(rows.length, 20);
  assert.deepEqual(rows[0].children.map(c => c.textContent), ['1','YDS 5.10a','Flash','0m 0s','0 m','0','140 bpm']);
  assert.equal(rows[1].children[4].textContent, '—');
  assert.equal(rows[1].children[5].textContent, '—');
  await h.click('more-climbs');
  assert.equal(rows.length, 21);
  assert.equal(h.$('more-climbs').hidden, true);
  assert.doesNotMatch(timelineHTML(readProject(input), anchorsFor(input.session), false), /Compare climbs|140 bpm/);
  await h.click('new-journal');
  assert.equal(h.$('climb-rows').children.length, 0);
});
