import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
    return files.has(path) ? { size: files.get(path) } : undefined;
  };
  const rmSync = ({ path }) => {
    if (options.deleteError) return -1;
    files.delete(path);
    return 0;
  };
  const api = new Function('create', 'codec', 'id', 'statSync', 'rmSync', 'setTimeout', 'clearTimeout',
    source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn { hasNote, deleteNote, startNote };')(
    create, { OPUS: 'opus' }, { RECORDER: 'recorder', PLAYER: 'player' }, statSync, rmSync,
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

test('watch history retention removes the evicted memo only', () => {
  const source = readFileSync(new URL('../common/store.js', import.meta.url), 'utf8');
  const values = new Map();
  const removed = [];
  class LocalStorage {
    getItem(key) { return values.get(key); }
    setItem(key, value) { values.set(key, value); }
    removeItem(key) { values.delete(key); }
  }
  const { saveHistory } = new Function('LocalStorage', 'deleteNote',
    source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn { saveHistory };')(LocalStorage, id => removed.push(id));
  for (let i = 1; i <= 13; i++) saveHistory({ startedAt: i, mode: 'Outdoor', attempts: [] });
  assert.deepEqual(removed, ['1']);
  assert.equal(values.has('session-1'), false);
  assert.equal(JSON.parse(values.get('history')).length, 12);
});
