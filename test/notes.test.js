import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromByteArray } from 'base64-js';

function device(options = {}) {
  const files = new Map();
  const timers = new Map();
  const controllers = [];
  let nextTimer = 0;
  const source = readFileSync(new URL('../common/notes.js', import.meta.url), 'utf8');
  const create = kind => {
    if (options.unavailable) throw new Error('No hardware');
    const listeners = {};
    const c = {
      event: { START: 'start', STOP: 'stop', PREPARE: 'prepare', COMPLETE: 'complete', PLAY: 'play' },
      source: { FILE: 'file' }, kind, stops: 0, releases: 0, starts: 0,
      addEventListener(event, callback) { listeners[event] = callback; },
      emit(event, result) { if (listeners[event]) listeners[event](result); },
      setFormat(codec, value) { assert.equal(codec, 'opus'); this.path = value.target_file; },
      setSource(type, value) { assert.equal(type, 'file'); this.path = value.file; },
      prepare() {},
      start() { this.starts++; },
      stop() { this.stops++; this.emit('stop'); },
      release() { this.releases++; },
    };
    controllers.push(c);
    return c;
  };
  const statSync = ({ path }) => {
    if (options.fsError) throw Error('Storage unavailable');
    const value = files.get(path);
    return files.has(path) ? { size: value instanceof ArrayBuffer ? value.byteLength : value } : undefined;
  };
  const rmSync = ({ path }) => {
    if (options.deleteError) return -1;
    files.delete(path);
    return 0;
  };
  const readAudio = ({ path }) => {
    if (options.readError) throw Error('Read unavailable');
    const result = Object.prototype.hasOwnProperty.call(options, 'readResult') ? options.readResult : files.get(path);
    if (options.onRead) options.onRead(files, path);
    return result;
  };
  const api = new Function('create' , 'codec', 'id', 'statSync', 'rmSync', 'readFileSync', 'fromByteArray', 'setTimeout', 'clearTimeout',
    source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn { hasNote, deleteNote, startNote, readMemo };')(
    create, { OPUS: 'opus' }, { RECORDER: 'recorder', PLAYER: 'player' }, statSync, rmSync, readAudio, fromByteArray,
    (callback, ms) => { const key = ++nextTimer; timers.set(key, { callback, ms }); return key; },
    key => timers.delete(key));
  return { ...api, files, timers, controllers };
}

test('records only numeric timestamp paths and stops, releases and completes exactly once', () => {
  const d = device();
  const messages = [];
  const stop = d.startNote(123, 'record', message => messages.push(message));
  const recorder = d.controllers[0];
  assert.equal(recorder.path, 'data://crux-123.opus');
  assert.equal(recorder.kind, 'recorder');
  assert.equal([...d.timers.values()][0].ms, 20000);
  assert.equal(d.deleteNote(123), false);
  recorder.emit('start', true);
  d.files.set('crux-123.opus', 100);
  [...d.timers.values()][0].callback();
  stop(); recorder.emit('stop');
  assert.deepEqual(messages, ['Memo saved on watch']);
  assert.equal(recorder.stops, 1);
  assert.equal(recorder.releases, 1);
  assert.equal(d.timers.size, 0);
  assert.equal(d.hasNote(123), true);
});

test('existing files are preserved until explicit deletion, including empty files', () => {
  const d = device();
  for (const size of [10, 0]) {
    d.files.set('crux-1.opus', size);
    assert.equal(d.hasNote(1), true);
    const messages = [];
    const stop = d.startNote(1, 'record', message => messages.push(message));
    stop();
    assert.equal(messages.length, 1);
    assert.match(messages[0], /Delete/);
    assert.equal(d.files.get('crux-1.opus'), size);
    assert.equal(d.controllers.length, 0);
    assert.equal(d.deleteNote('1'), true);
  }
  assert.equal(d.deleteNote(1), true);
  assert.equal(d.hasNote(1), false);
  assert.equal(d.deleteNote('../file'), false);
  assert.equal(device({ deleteError: true }).deleteNote(1), true);
});

test('playback waits for prepare and completion or demand stops only once', () => {
  const d = device();
  d.files.set('crux-1.opus', 100);
  const messages = [];
  const stop = d.startNote(1, 'play', message => messages.push(message));
  const player = d.controllers[0];
  assert.equal(player.path, 'data://crux-1.opus');
  assert.equal(player.starts, 0);
  assert.equal([...d.timers.values()][0].ms, 25000);
  player.emit('prepare', true);
  assert.equal(player.starts, 1);
  player.emit('complete'); stop(); player.emit('prepare', true);
  assert.deepEqual(messages, ['Playback complete']);
  assert.equal(player.starts, 1);
  assert.equal(player.stops, 1);
  assert.equal(player.releases, 1);
  assert.equal(d.files.get('crux-1.opus'), 100);
});

test('failed starts, missing hardware, invalid input and late events remain safe', () => {
  for (const options of [{ unavailable: true }, { fsError: true }, {}]) {
    const d = device(options);
    const messages = [];
    const stop = d.startNote(options.unavailable || options.fsError ? 1 : '../bad', 'record', message => messages.push(message));
    assert.equal(typeof stop, 'function');
    stop();
    assert.equal(messages.length, 1);
    assert.equal(d.timers.size, 0);
  }
  const d = device();
  const messages = [];
  d.startNote(2, 'record', message => messages.push(message));
  const recorder = d.controllers[0];
  d.files.set('crux-2.opus', 1);
  recorder.emit('start', false);
  recorder.emit('start', true); recorder.emit('stop');
  assert.equal(messages.length, 1);
  assert.equal(d.hasNote(2), false);
  assert.equal(recorder.releases, 1);
  d.files.set('crux-3.opus', 10);
  d.startNote(3, 'play', message => messages.push(message));
  d.controllers[1].emit('prepare', false);
  assert.equal(messages.length, 2);
  assert.equal(d.timers.size, 0);
});

test('exit during preparation and playback timeout prevent later starts', () => {
  const d = device();
  d.files.set('crux-1.opus', 10);
  const messages = [];
  const stop = d.startNote(1, 'play', message => messages.push(message));
  stop();
  d.controllers[0].emit('prepare', true);
  assert.equal(d.controllers[0].starts, 0);
  d.startNote(1, 'play', message => messages.push(message));
  [...d.timers.values()][0].callback();
  assert.equal(messages.length, 2);
  assert.equal(d.timers.size, 0);
});

test('empty recording after a successful start never reports a saved memo', () => {
  const d = device();
  const messages = [];
  const stop = d.startNote(1, 'record', message => messages.push(message));
  d.controllers[0].emit('start', true);
  d.files.set('crux-1.opus', 0);
  stop();
  assert.deepEqual(messages, ['Recording unavailable or empty']);
  assert.equal(d.hasNote(1), false);
});

test('watch rejects overflow and still updates an existing session at capacity', () => {
  const source = readFileSync(new URL('../common/store.js', import.meta.url), 'utf8');
  const values = new Map();
  const removed = [];
  class LocalStorage {
    getItem(key) { return values.get(key); }
    setItem(key, value) { values.set(key, value); }
    removeItem(key) { values.delete(key); }
  }
  const { saveHistory } = new Function('LocalStorage', 'deleteNote',
    source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn { saveHistory };')(LocalStorage, (id, pin) => removed.push([id, pin]));
  for (let i = 1; i <= 12; i++) saveHistory({ startedAt: i, mode: 'Outdoor', attempts: [] });
  const full = new Map(values);
  assert.throws(() => saveHistory({ startedAt: 13, attempts: [] }), /full/);
  assert.deepEqual(values, full);
  saveHistory({ startedAt: 1, mode: 'Outdoor', attempts: [{}] });
  assert.deepEqual(removed, []);
  assert.equal(JSON.parse(values.get('session-1')).attempts.length, 1);
  assert.equal(JSON.parse(values.get('history')).length, 12);
});


test('session and all twelve pin memos use isolated safe paths and preserve session filename', () => {
  const d = device();
  for (let pin = 0; pin <= 12; pin++) {
    const path = pin === 0 ? 'crux-123.opus' : `crux-123-pin-${pin}.opus`;
    const messages = [];
    const stop = d.startNote('123', 'record', message => messages.push(message), pin);
    const recorder = d.controllers[pin];
    assert.equal(recorder.path, `data://${path}`);
    recorder.emit('start', true); d.files.set(path, 10 + pin); stop();
    assert.deepEqual(messages, ['Memo saved on watch']);
    assert.equal(d.hasNote(123, pin), true);
  }
  assert.equal(d.files.size, 13);
  d.deleteNote(123, 6);
  assert.equal(d.hasNote(123, 6), false);
  assert.equal(d.hasNote(123, 0), true);
  assert.equal(d.hasNote(123, 5), true);
  d.startNote(123, 'play', () => {}, 5);
  const player = d.controllers[13];
  assert.equal(player.path, 'data://crux-123-pin-5.opus');
  player.emit('complete');
  for (const pin of [-1, 13, 1.5, '1', NaN, Infinity, null]) {
    assert.equal(d.hasNote(123, pin), false);
    assert.equal(d.deleteNote(123, pin), false);
    assert.throws(() => d.readMemo(123, pin), /Invalid memo pin/);
    const count = d.controllers.length;
    d.startNote(123, 'record', () => {}, pin);
    assert.equal(d.controllers.length, count);
  }
});

test('readMemo returns exact complete binary audio as direct base64 including the 128 KiB limit', () => {
  const d = device();
  for (const size of [1, 2, 3, 257, 128 * 1024]) {
    const bytes = Uint8Array.from({ length: size }, (_, i) => i % 256);
    d.files.set('crux-42-pin-12.opus', bytes.buffer);
    const encoded = d.readMemo(42, 12);
    assert.equal(typeof encoded, 'string');
    assert.deepEqual(new Uint8Array(Buffer.from(encoded, 'base64')), bytes);
  }
  d.files.set('crux-42.opus', new Uint8Array([9, 8, 7]).buffer);
  assert.equal(d.readMemo(42), 'CQgH');
});

test('readMemo rejects missing, empty, oversized, unsupported and partial reads', () => {
  const missing = device(); assert.throws(() => missing.readMemo(1), /No memo/);
  missing.files.set('crux-1.opus', 0); assert.throws(() => missing.readMemo(1), /No memo/);
  missing.files.set('crux-1.opus', 128 * 1024 + 1); assert.throws(() => missing.readMemo(1), /128 KiB/);
  for (const readResult of [undefined, 'abc', new Uint8Array([1, 2, 3]), new ArrayBuffer(2), new ArrayBuffer(4)]) {
    const d = device({ readResult }); d.files.set('crux-1.opus', 3);
    assert.throws(() => d.readMemo(1), /incomplete/);
  }
  for (const options of [{ readError: true }, { fsError: true }, { onRead: (files, path) => files.set(path, 9) }]) {
    const d = device(options); d.files.set('crux-1.opus', new ArrayBuffer(3));
    assert.throws(() => d.readMemo(1));
  }
});

test('readMemo refuses any active recording or playback and recovers after stop', () => {
  const d = device();
  d.files.set('crux-1.opus', new Uint8Array([1]).buffer);
  const stop = d.startNote(2, 'record', () => {}, 3);
  assert.throws(() => d.readMemo(1), /active/);
  stop(); assert.equal(d.readMemo(1), 'AQ==');
  const stopPlayback = d.startNote(1, 'play', () => {});
  assert.throws(() => d.readMemo(1), /active/);
  stopPlayback(); assert.equal(d.readMemo(1), 'AQ==');
});

test('empty pin recordings clean up only their own file', () => {
  const d = device();
  d.files.set('crux-1.opus', 100); d.files.set('crux-1-pin-2.opus', 100);
  const messages = [];
  const stop = d.startNote(1, 'record', message => messages.push(message), 1);
  d.controllers[0].emit('start', true); d.files.set('crux-1-pin-1.opus', 0); stop();
  assert.deepEqual(messages, ['Recording unavailable or empty']);
  assert.equal(d.hasNote(1, 1), false); assert.equal(d.hasNote(1), true); assert.equal(d.hasNote(1, 2), true);
});

test('history capacity preserves complete audio sets even with no recorded pin metadata', () => {
  const d = device();
  for (const id of [1, 2]) {
    d.files.set(`crux-${id}.opus`, 0);
    for (let pin = 1; pin <= 12; pin++) d.files.set(`crux-${id}-pin-${pin}.opus`, pin === 12 ? 0 : 10);
  }
  const values = new Map();
  class LocalStorage {
    getItem(key) { return values.get(key); }
    setItem(key, value) { values.set(key, value); }
    removeItem(key) { values.delete(key); }
  }
  const source = readFileSync(new URL('../common/store.js', import.meta.url), 'utf8');
  const save = new Function('LocalStorage', 'deleteNote', source.replace(/^import .*;\n/gm, '').replace(/export /g, '') +
    '\nreturn saveHistory;')(LocalStorage, d.deleteNote);
  for (let id = 1; id <= 12; id++) save({ startedAt: id, mode: 'Outdoor', attempts: [] });
  assert.throws(() => save({ startedAt: 13, mode: 'Outdoor', attempts: [] }), /full/);
  assert.equal(d.hasNote(1), true);
  for (let pin = 1; pin <= 12; pin++) assert.equal(d.hasNote(1, pin), true);
  assert.equal(d.hasNote(2), true);
  for (let pin = 1; pin <= 12; pin++) assert.equal(d.hasNote(2, pin), true);
  assert.equal(d.files.size, 26);
});
