import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../common/cues.js', import.meta.url), 'utf8');
function device() {
  const players = []; const fail = {}; const calls = [];
  const create = kind => {
    assert.equal(kind, 'player');
    if (fail.create) throw Error('Unavailable');
    if (fail.absent) return null;
    const listeners = {};
    const player = {
      event: { PREPARE: 'prepare', PLAY: 'play', STOP: 'stop', COMPLETE: 'complete' }, source: { FILE: 'file' }, starts: 0, stops: 0,
      addEventListener(event, fn) { if (fail.listener) throw Error(); listeners[event] = fn; },
      emit(event, value) { if (listeners[event]) listeners[event](value); },
      setSource(type, value) { assert.equal(type, 'file'); if (fail.source) throw Error(); this.file = value.file; calls.push(['source', this.file]); },
      prepare() { if (fail.prepare) throw Error(); calls.push(['prepare', this.file]); },
      start() { this.starts++; if (fail.start) throw Error(); calls.push(['start', this.file]); },
      stop() { this.stops++; calls.push(['stop', this.file]); this.emit('stop'); if (fail.stop) throw Error(); },
      setVolume() { assert.fail('System volume must not change'); }
    };
    players.push(player); return player;
  };
  const api = new Function('create', 'id', source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn {playCue,stopCue};')(create, { PLAYER: 'player' });
  return { ...api, players, calls, fail };
}

test('cues use asset-relative files, wait for prepare, and stop exactly once on completion', () => {
  for (const [stage, file] of [['Hang', 'raw/hang.mp3'], ['Rest', 'raw/rest.mp3'], ['Complete', 'raw/rest.mp3']]) {
    const d = device(); d.playCue(stage); const p = d.players[0];
    assert.equal(p.file, file); assert.equal(p.starts, 0);
    p.emit('prepare', true); p.emit('prepare', true); assert.equal(p.starts, 1);
    p.emit('complete'); p.emit('complete'); d.stopCue(); assert.equal(p.stops, 1);
  }
});

test('replacement stops old player first and late callbacks cannot start or stop a newer cue', () => {
  const d = device(); d.playCue('Hang'); const old = d.players[0]; d.playCue('Rest'); const next = d.players[1];
  assert.equal(old.stops, 1);
  assert.ok(d.calls.findIndex(c => c[0] === 'stop') < d.calls.findIndex(c => c[0] === 'source' && c[1] === 'raw/rest.mp3'));
  old.emit('prepare', true); old.emit('play', false); old.emit('complete'); old.emit('stop');
  assert.equal(old.starts, 0); assert.equal(next.stops, 0);
  next.emit('prepare', true); assert.equal(next.starts, 1);
  d.stopCue(); assert.equal(next.stops, 1); next.emit('prepare', true); assert.equal(next.starts, 1);
});

test('explicit stop during preparation or playback invalidates later callbacks and instances stay independent', () => {
  const first = device(); const second = device(); first.playCue('Hang'); second.playCue('Rest');
  first.stopCue(); first.players[0].emit('prepare', true); assert.equal(first.players[0].starts, 0);
  second.players[0].emit('prepare', true); assert.equal(second.players[0].starts, 1);
  second.stopCue(); assert.equal(second.players[0].stops, 1);
  assert.equal(first.players[0].stops, 1);
});

test('prepare/play failures and throwing start clean up without preventing a later cue', () => {
  for (const failure of ['prepareEvent', 'playEvent', 'start']) {
    const d = device(); d.playCue('Hang'); const p = d.players[0];
    if (failure === 'prepareEvent') p.emit('prepare', false);
    if (failure === 'playEvent') { p.emit('prepare', true); p.emit('play', false); }
    if (failure === 'start') { d.fail.start = true; p.emit('prepare', true); d.fail.start = false; }
    assert.equal(p.stops, 1); p.emit('prepare', true); d.stopCue(); assert.equal(p.stops, 1);
    d.playCue('Rest'); d.players[1].emit('prepare', true); assert.equal(d.players[1].starts, 1);
  }
});

test('missing hardware and synchronous API failures never escape and stop remains idempotent', () => {
  for (const name of ['create', 'absent', 'listener', 'source', 'prepare', 'stop']) {
    const d = device(); d.fail[name] = true;
    assert.doesNotThrow(() => d.playCue('Hang')); assert.doesNotThrow(() => d.stopCue());
    d.fail[name] = false; d.playCue('Rest'); const p = d.players[d.players.length - 1];
    p.emit('prepare', true); assert.equal(p.starts, 1); d.stopCue(); assert.equal(p.stops, 1);
  }
});

test('Ready and unknown stages stop an old cue and do not create audio', () => {
  const d = device(); d.playCue('Hang');
  for (const stage of ['Ready', 'paused', 'Finished', null, undefined]) d.playCue(stage);
  assert.equal(d.players.length, 1); assert.equal(d.players[0].stops, 1);
});

test('watch and workout cue assets are byte-identical, distinct MP3 files', () => {
  const hang = readFileSync(new URL('../assets/round480/raw/hang.mp3', import.meta.url));
  const rest = readFileSync(new URL('../assets/round480/raw/rest.mp3', import.meta.url));
  assert.ok(hang.length > 0 && rest.length > 0); assert.notDeepEqual(hang, rest);
  for (const stage of ['hang', 'rest']) {
    const watch = readFileSync(new URL(`../assets/round480/raw/${stage}.mp3`, import.meta.url));
    const workout = readFileSync(new URL(`../.workout/assets/round480/raw/${stage}.mp3`, import.meta.url));
    assert.deepEqual(watch, workout);
  }
});
