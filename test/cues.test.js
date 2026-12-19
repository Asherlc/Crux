import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../common/cues.js', import.meta.url), 'utf8');
function device(options = {}) {
  let owner = null;
  const players = []; const fail = {}; const calls = [];
  const create = kind => {
    assert.equal(kind, 'player');
    if (options.singleton && owner) throw Error('js player instance already created');
    if (fail.create) throw Error('Unavailable');
    if (fail.absent) return null;
    const listeners = {};
    const player = {
      event: { PREPARE: 'prepare', PLAY: 'play', STOP: 'stop', COMPLETE: 'complete' }, source: { FILE: 'file' }, starts: 0, stops: 0, releases: 0,
      addEventListener(event, fn) { if (fail.listener) throw Error(); listeners[event] = fn; },
      emit(event, value) {
        if (options.status) this.status = event === 'prepare' ? 4 : event === 'play' && value !== false ? 5 : 6;
        if (listeners[event]) listeners[event](value);
      },
      setSource(type, value) { assert.equal(type, 'file'); if (fail.source) throw Error(); this.file = value.file; calls.push(['source', this.file]); },
      prepare() { if (options.status) this.status = 2; if (fail.prepare) throw Error(); calls.push(['prepare', this.file]); },
      start() { this.starts++; if (options.status) this.status = 3; if (fail.start) throw Error(); calls.push(['start', this.file]); },
      stop() {
        this.stops++; calls.push(['stop', this.file]);
        if (options.status && [2, 3].includes(this.status)) throw Error('stop not supported in transient state');
        this.emit('stop'); if (fail.stop) throw Error();
      },
      setVolume() { assert.fail('System volume must not change'); }
    };
    if (options.status) {
      player.state = { PREPARING: 2, STARTING: 3 };
      player.getStatus = () => player.status;
    }
    if (options.release) player.release = function () {
      this.releases++; calls.push(['release', this.file]);
      if (fail.release || (options.status && [2, 3].includes(this.status))) throw Error('Release unavailable');
      if (owner === this) owner = null;
      this.emit('stop');
    };
    owner = player;
    players.push(player); return player;
  };
  const api = new Function('create', 'id', source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn {playCue,playVoice,voiceLanguages,voiceCues,stopCue};')(create, { PLAYER: 'player' });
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

test('voice language labels and every fixed cue use only allowlisted asset-relative MP3 names', () => {
  const d = device();
  assert.deepEqual(d.voiceLanguages, { en: 'English', es: 'Español', fr: 'Français', de: 'Deutsch', zh: 'Mandarin', ja: 'Japanese' });
  const cues = ['preview', 'lap', 'auto-lap', 'hr-low', 'hr-high', 'time', 'distance', 'ascent', 'nutrition', 'pressure',
    'speed-low', 'speed-high', 'cadence-low', 'cadence-high', 'target', 'ready', 'hang', 'rest', 'complete',
    'off-course', 'waypoint', 'uphill', 'downhill', 'hill-done', 'turn-right', 'turn-left', 'turn-around'];
  for (const language of Object.keys(d.voiceLanguages)) for (const cue of cues) {
    d.playVoice(language, cue);
    const p = d.players.at(-1);
    assert.equal(p.file, `raw/${language}-${cue}.mp3`);
    assert.equal(p.starts, 0);
    p.emit('prepare', true); p.emit('prepare', true);
    assert.equal(p.starts, 1);
    p.emit('complete'); p.emit('complete');
    assert.equal(p.stops, 1);
  }
  assert.equal(d.players.length, 162);
});

test('voice and legacy cues mutually replace before preparation and stale callbacks never affect the latest player', () => {
  const d = device();
  d.playCue('Hang'); const legacy = d.players[0];
  d.playVoice('fr', 'uphill'); const voice = d.players[1];
  assert.equal(legacy.stops, 1);
  assert.ok(d.calls.findIndex(call => call[0] === 'stop') < d.calls.findIndex(call => call[0] === 'source' && call[1] === 'raw/fr-uphill.mp3'));
  legacy.emit('prepare', true); legacy.emit('complete'); legacy.emit('play', false); legacy.emit('stop');
  assert.equal(legacy.starts, 0); assert.equal(voice.stops, 0);
  voice.emit('prepare', true); assert.equal(voice.starts, 1);
  d.playCue('Rest'); const rest = d.players[2];
  assert.equal(voice.stops, 1);
  voice.emit('prepare', true); voice.emit('complete'); voice.emit('play', false); voice.emit('stop');
  assert.equal(rest.stops, 0);
  rest.emit('prepare', true); assert.equal(rest.starts, 1);
  d.playVoice('ja', 'ready'); const next = d.players[3];
  d.playVoice('de', 'hill-done'); const last = d.players[4];
  assert.equal(next.stops, 1);
  next.emit('prepare', true); next.emit('complete'); next.emit('play', false);
  assert.equal(next.starts, 0); assert.equal(last.stops, 0);
  last.emit('prepare', true); assert.equal(last.starts, 1);
  d.stopCue(); assert.equal(last.stops, 1);
});

test('invalid voice languages and cue ids are ignored without stopping active audio or coercing unsafe values', () => {
  const d = device(); d.playVoice('en', 'preview'); const active = d.players[0];
  const unsafe = { toString() { assert.fail('Do not coerce voice input'); } };
  for (const language of [null, undefined, '', 'Off', 'EN', 'en-US', '../en', 'en/../../private', '__proto__', 'constructor', 'toString', 'hasOwnProperty', ['en'], new String('en'), unsafe]) d.playVoice(language, 'preview');
  for (const cue of [null, undefined, '', 'Hang', 'Preview', 'paused', '../lap', 'lap.mp3', 'lap/../../private', '__proto__', 'constructor', 'toString', ['lap'], new String('lap'), unsafe]) d.playVoice('en', cue);
  assert.equal(d.players.length, 1);
  assert.equal(active.stops, 0);
  assert.ok(Object.isFrozen(d.voiceLanguages));
  assert.throws(() => { d.voiceLanguages.xx = 'Injected'; }, TypeError);
  d.playVoice('xx', 'preview'); assert.equal(d.players.length, 1);
  active.emit('prepare', true); assert.equal(active.starts, 1);
  d.playCue('Ready'); assert.equal(active.stops, 1, 'legacy off stage still stops shared audio');
});

test('stop during voice preparation invalidates old callbacks and fresh voice remains playable', () => {
  const d = device(); d.playVoice('es', 'distance'); const old = d.players[0];
  d.stopCue(); old.emit('prepare', true); old.emit('complete'); old.emit('play', false);
  assert.equal(old.starts, 0); assert.equal(old.stops, 1);
  d.playVoice('zh', 'target'); const next = d.players[1];
  old.emit('stop'); old.emit('prepare', true); assert.equal(next.stops, 0);
  next.emit('prepare', true); next.emit('play', true); assert.equal(next.starts, 1);
  next.emit('play', false); next.emit('complete'); d.stopCue(); assert.equal(next.stops, 1);
});

test('unsupported media and every voice prepare or start failure stay nonthrowing and release exclusive ownership', () => {
  for (const failure of ['create', 'absent', 'listener', 'source', 'prepare', 'stop', 'prepareEvent', 'playEvent', 'start']) {
    const d = device();
    if (!['prepareEvent', 'playEvent', 'start'].includes(failure)) d.fail[failure] = true;
    assert.doesNotThrow(() => d.playVoice('en', 'nutrition'));
    const failed = d.players[0];
    if (failure === 'prepareEvent') failed.emit('prepare', false);
    if (failure === 'playEvent') { failed.emit('prepare', true); failed.emit('play', false); }
    if (failure === 'start') { d.fail.start = true; failed.emit('prepare', true); }
    assert.doesNotThrow(() => d.stopCue());
    if (failed) {
      assert.equal(failed.stops, 1);
      failed.emit('prepare', true); assert.ok(failed.starts <= 1);
    }
    d.fail[failure] = false;
    d.playCue('Hang'); const fresh = d.players.at(-1);
    fresh.emit('prepare', true); assert.equal(fresh.starts, 1);
    d.stopCue(); assert.equal(fresh.stops, 1);
  }
});

test('voice assets retain watch parity with extension-only navigation prompts in workout', () => {
  const { voiceLanguages, voiceCues } = device();
  for (const language of Object.keys(voiceLanguages)) for (const cue of voiceCues) {
    const file = `${language}-${cue}.mp3`;
    const workout = readFileSync(new URL(`../.workout/assets/round480/raw/${file}`, import.meta.url));
    assert.ok(workout.length > 0, file);
    if (['turn-right', 'turn-left', 'turn-around'].includes(cue)) continue;
    const watch = readFileSync(new URL(`../assets/round480/raw/${file}`, import.meta.url));
    assert.ok(watch.equals(workout), file);
  }
});

test('native singleton releases after Off and before another voice or legacy player can be created', () => {
  const d = device({ singleton: true, release: true });
  d.playVoice('en', 'preview'); const english = d.players[0];
  english.emit('prepare', true); assert.equal(english.starts, 1);
  d.stopCue(); d.stopCue();
  assert.equal(english.stops, 1); assert.equal(english.releases, 1);
  d.playVoice('es', 'preview'); const spanish = d.players[1];
  assert.equal(spanish.file, 'raw/es-preview.mp3');
  for (const event of ['prepare', 'play', 'stop', 'complete']) english.emit(event, event === 'prepare');
  assert.equal(spanish.stops, 0); assert.equal(spanish.releases, 0);
  spanish.emit('prepare', true); assert.equal(spanish.starts, 1);
  d.playCue('Hang'); const hang = d.players[2];
  assert.equal(spanish.stops, 1); assert.equal(spanish.releases, 1);
  assert.ok(d.calls.findIndex(call => call[0] === 'release' && call[1] === spanish.file) <
    d.calls.findIndex(call => call[0] === 'source' && call[1] === 'raw/hang.mp3'));
  hang.emit('prepare', true); hang.emit('complete'); hang.emit('complete');
  assert.equal(hang.releases, 1);
  d.playVoice('fr', 'ready'); const ready = d.players[3];
  d.stopCue(); ready.emit('prepare', true);
  assert.equal(ready.starts, 0); assert.equal(ready.releases, 1);
});

test('release still runs when stop throws and stale release callbacks cannot stop the new owner', () => {
  const d = device({ singleton: true, release: true });
  d.playVoice('en', 'preview'); const old = d.players[0];
  d.fail.stop = true;
  assert.doesNotThrow(() => d.stopCue());
  assert.equal(old.stops, 1); assert.equal(old.releases, 1);
  d.fail.stop = false;
  d.playVoice('es', 'preview'); const next = d.players[1];
  old.emit('prepare', true); old.emit('complete'); old.emit('stop');
  assert.equal(old.starts, 0); assert.equal(old.releases, 1);
  assert.equal(next.stops, 0); assert.equal(next.releases, 0);
  next.emit('prepare', true); assert.equal(next.starts, 1);
  d.stopCue(); assert.equal(next.releases, 1);
});

test('throwing or unimplemented release is optional, nonthrowing and cannot retain active JavaScript identity', () => {
  for (const release of [false, true]) {
    const d = device({ release });
    d.playVoice('en', 'preview'); const old = d.players[0];
    d.fail.release = true; d.fail.stop = true;
    assert.doesNotThrow(() => d.stopCue());
    assert.equal(old.stops, 1); assert.equal(old.releases, release ? 1 : 0);
    old.emit('prepare', true); old.emit('stop'); old.emit('complete');
    assert.equal(old.starts, 0); assert.equal(old.stops, 1);
    d.fail.release = false; d.fail.stop = false;
    d.playVoice('es', 'preview'); const next = d.players[1];
    next.emit('prepare', true); assert.equal(next.starts, 1);
    old.emit('play', false); assert.equal(next.stops, 0);
    d.stopCue(); assert.equal(next.releases, release ? 1 : 0);
  }
});

test('cancelled sticky PREPARING blocks every new native player until its callback without automatic retry', () => {
  const d = device({ singleton: true, release: true, status: true });
  assert.equal(d.playVoice('en', 'preview'), true);
  const old = d.players[0];
  d.stopCue(); d.stopCue();
  assert.equal(old.stops, 0); assert.equal(old.releases, 0);
  assert.equal(d.playVoice('es', 'preview'), false);
  assert.equal(d.playVoice('fr', 'lap'), false);
  assert.equal(d.playCue('Rest'), undefined);
  assert.equal(d.players.length, 1);
  assert.equal(old.stops, 0); assert.equal(old.releases, 0);
  old.emit('prepare', true);
  assert.equal(old.starts, 0, 'cancelled PREPARE must never start');
  assert.equal(old.stops, 1); assert.equal(old.releases, 1);
  assert.equal(d.players.length, 1, 'callback does not queue a replacement');
  assert.equal(d.playVoice('es', 'preview'), true);
  const next = d.players[1];
  old.emit('prepare', true); old.emit('play', false); old.emit('stop'); old.emit('complete');
  assert.equal(next.stops, 0); assert.equal(next.releases, 0);
  next.emit('prepare', true); next.emit('play', true);
  d.stopCue();
  assert.equal(next.starts, 1); assert.equal(next.stops, 1); assert.equal(next.releases, 1);
});

test('each native callback drains a cancelled preparing owner once before synchronous STOP or release callbacks', () => {
  for (const [event, value] of [['prepare', true], ['prepare', false], ['play', true], ['play', false], ['stop'], ['complete']]) {
    const d = device({ singleton: true, release: true, status: true });
    assert.equal(d.playVoice('en', 'preview'), true);
    const old = d.players[0]; d.stopCue();
    assert.equal(d.playVoice('ja', 'ready'), false);
    old.emit(event, value);
    assert.equal(old.starts, 0);
    assert.equal(old.stops, 1); assert.equal(old.releases, 1);
    old.emit(event, value);
    assert.equal(old.stops, 1); assert.equal(old.releases, 1);
    assert.equal(d.players.length, 1);
    assert.equal(d.playVoice('ja', 'ready'), true);
    d.stopCue(); d.players[1].emit('prepare', true);
    assert.equal(d.players[1].starts, 0);
  }
});

test('STARTING cancellation waits for PLAY and never starts or cleans a later explicit request from an old callback', () => {
  const d = device({ singleton: true, release: true, status: true });
  assert.equal(d.playVoice('de', 'uphill'), true);
  const old = d.players[0]; old.emit('prepare', true);
  assert.equal(old.starts, 1); assert.equal(old.getStatus(), old.state.STARTING);
  d.stopCue();
  assert.equal(old.stops, 0); assert.equal(old.releases, 0);
  assert.equal(d.playVoice('es', 'preview'), false);
  old.emit('play', true);
  assert.equal(old.stops, 1); assert.equal(old.releases, 1);
  assert.equal(d.players.length, 1);
  d.playCue('Hang'); const fresh = d.players[1];
  fresh.emit('prepare', true);
  old.emit('prepare', true); old.emit('play', false); old.emit('complete');
  assert.equal(old.starts, 1); assert.equal(fresh.stops, 0);
  fresh.emit('play', true); d.stopCue(); assert.equal(fresh.releases, 1);
});

test('missing, throwing or undefined status enums retain immediate legacy cleanup, while defined zero remains transient', () => {
  for (const status of ['missing', 'throwing', 'no-state', 'undefined-enums', 'ordinary']) {
    const d = device({ release: true }); d.playVoice('en', 'preview'); const p = d.players[0];
    if (status !== 'missing') {
      p.state = status === 'no-state' ? undefined : status === 'undefined-enums' ? {} : { PREPARING: 2, STARTING: 3 };
      p.getStatus = () => { if (status === 'throwing') throw Error('Unsupported status'); return status === 'undefined-enums' ? undefined : 5; };
    }
    d.stopCue();
    assert.equal(p.stops, 1, status); assert.equal(p.releases, 1, status);
    assert.equal(d.playVoice('es', 'preview'), true);
    d.stopCue();
  }
  const d = device({ singleton: true, release: true }); d.playVoice('en', 'preview'); const p = d.players[0];
  p.state = { PREPARING: 0, STARTING: 1 }; p.getStatus = () => 0;
  d.stopCue(); assert.equal(p.stops, 0);
  assert.equal(d.playVoice('es', 'preview'), false);
  p.emit('prepare', true); assert.equal(p.starts, 0); assert.equal(p.releases, 1);
  assert.equal(d.playVoice('es', 'preview'), true);
  d.stopCue();
});

test('voice returns false on invalid inputs and immediate failures, true only on a submitted player, and legacy stays void', () => {
  const d = device();
  assert.equal(d.playVoice('Off', 'preview'), false);
  assert.equal(d.playVoice('en', 'unsafe.mp3'), false);
  for (const failure of ['create', 'absent', 'listener', 'source', 'prepare']) {
    const failed = device(); failed.fail[failure] = true;
    assert.equal(failed.playVoice('en', 'preview'), false, failure);
  }
  assert.equal(d.playVoice('en', 'preview'), true);
  d.players[0].emit('prepare', true);
  assert.equal(d.playCue('Rest'), undefined);
  assert.equal(d.playCue('Ready'), undefined);
});
