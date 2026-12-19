import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hangProgress } from '../common/hangboard.js';
import { targets, validatePlan } from '../common/workouts.js';
import { createSession, pauseSession, finishSession } from '../common/session.js';

const source = file => readFileSync(new URL(file, import.meta.url), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const voiceLanguages = new Function('create', 'id', source('../common/cues.js') + '\nreturn voiceLanguages;')(() => null, {});

function harness() {
  const records = new Map(), calls = { voices: [], tones: [], stops: 0, writes: [], backs: 0, persists: 0, vibrations: 0 };
  const storage = { getItem: key => records.get(key), setItem(key, value) { calls.writes.push([key, value]); records.set(key, value); } };
  let voiceFailure = false, stopFailure = false, voiceResult;
  const stopCue = () => { calls.stops++; if (stopFailure) throw Error('Unavailable'); };
  const voices = new Function('storage', 'voiceLanguages', 'playVoice', 'stopCue', source('../common/voice-view.js') + '\nreturn voiceViews;')(
    storage, voiceLanguages, (language, cue) => { if (voiceFailure) throw Error('Unavailable'); calls.voices.push([language, cue]); return voiceResult; }, stopCue);
  const deps = { hangProgress, targets, validatePlan, createSession, pauseSession, finishSession,
    saveHistory: () => {}, saveCurrent: () => {}, playCue: stage => calls.tones.push(stage), stopCue };
  const hangs = new Function(...Object.keys(deps), source('../common/hang-view.js') + '\nreturn hangViews;')(...Object.values(deps));
  const p = Object.assign({}, hangs, voices, {
    alive: true, view: 'voice', session: null, setup: { mode: 'Indoor' }, buttons: [], texts: [],
    foreground() { return !this.focusLost; },
    render() { this.buttons = []; this.texts = []; if (this.view === 'voice') this.voiceView(); if (this.view === 'hangControls') this.hangControls(); },
    show(view) { this.view = view; this.render(); },
    back() { calls.backs++; this.show('origin'); },
    persist() { calls.persists++; }, pauseTracking(at) { pauseSession(this.session, at); },
    vibrator: { stop() {}, start() { calls.vibrations++; } },
    text(value, y, size = 24) { this.texts.push({ value, y, h: size + 14 }); },
    button(label, y, action, primary = false, x = 78, w = 324, size = 24) {
      const view = this.view;
      const half = Math.sqrt(Math.max(0, 240 ** 2 - Math.max(Math.abs(y - 240), Math.abs(y + 52 - 240)) ** 2)) - 3;
      x = Math.max(x, Math.ceil(240 - half)); w = Math.min(w, Math.floor(240 + half) - x);
      const widget = { label, y, x, w, size, primary, action: () => {
        if (!this.alive || this.focusLost || this.locked || this.view !== view || !this.buttons.includes(widget)) return;
        action();
      } };
      this.buttons.push(widget);
    },
  });
  return { p, calls, storage, records,
    click(label) { const b = p.buttons.find(value => value.label === label); assert.ok(b, label); b.action(); },
    returnVoice(value) { voiceResult = value; },
    failVoice(value = true) { voiceFailure = value; }, failStop(value = true) { stopFailure = value; } };
}

function layout(p) {
  for (const a of p.buttons) {
    assert.ok(a.w >= a.label.length * 9, a.label);
    for (const x of [a.x, a.x + a.w]) for (const y of [a.y, a.y + 52]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
    for (const b of p.texts) assert.ok(b.y + b.h <= a.y || a.y + 52 <= b.y, `${a.label} overlaps ${b.value}`);
  }
  for (let i = 0; i < p.buttons.length; i++) for (const b of p.buttons.slice(i + 1)) {
    const a = p.buttons[i];
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + 52 <= b.y || b.y + 52 <= a.y);
  }
}

test('language load uses only shared codes and app-local storage without writing or previewing', () => {
  const h = harness();
  for (const value of [undefined, '', ...Object.keys(voiceLanguages), 'EN', '"en"', 'toString', 1, {}, null]) {
    h.records.clear(); if (value !== undefined) h.records.set('climb-voice', value);
    h.p.loadVoice(); h.p.render();
    assert.equal(h.p.voiceLanguage, Object.keys(voiceLanguages).includes(value) ? value : '');
    assert.equal(h.calls.writes.length, 0); assert.equal(h.calls.voices.length, 0);
    assert.ok(h.p.texts.some(t => t.value === 'Uses system media volume'));
    layout(h.p);
  }
  h.storage.getItem = () => { throw Error('Read failed'); };
  h.p.loadVoice(); assert.equal(h.p.voiceLanguage, '');
  assert.equal(h.p.voiceNotice, 'Voice setting unavailable');
});

test('language choices save exact code without automatic sound and preview only requests playback', () => {
  const h = harness(); h.p.loadVoice(); h.p.render();
  for (const [code, label] of Object.entries(voiceLanguages)) {
    h.click(label);
    assert.equal(h.records.get('climb-voice'), code); assert.equal(h.p.voiceLanguage, code);
    assert.equal(h.calls.voices.length, 0);
    assert.ok(h.p.buttons.some(b => b.label === '✓ ' + label)); layout(h.p);
  }
  h.click('Try voice');
  assert.deepEqual(h.calls.voices, [['ja', 'preview']]);
  assert.equal(h.p.voiceNotice, 'Preview requested · check volume');
  h.click('Off'); assert.equal(h.records.get('climb-voice'), '');
  assert.ok(!h.p.buttons.some(b => b.label === 'Try voice'));
  assert.ok(h.calls.writes.every(([key]) => key === 'climb-voice'));
  h.click('Back'); assert.equal(h.calls.backs, 1);
});

test('failed writes or readback mute now, preserve honest status and allow explicit retry', () => {
  for (const failure of ['throw', 'silent', 'readback']) {
    const h = harness(); h.records.set('climb-voice', 'en'); h.p.loadVoice(); h.p.render();
    const read = h.storage.getItem, write = h.storage.setItem;
    if (failure === 'throw') h.storage.setItem = () => { throw Error('Full'); };
    if (failure === 'silent') h.storage.setItem = () => {};
    if (failure === 'readback') h.storage.getItem = () => { throw Error('Read failed'); };
    h.click(voiceLanguages.es);
    assert.equal(h.p.voiceLanguage, ''); assert.equal(h.p.voiceNotice, 'Check setting · muted now');
    assert.ok(!h.p.buttons.some(b => b.label === 'Try voice'));
    h.p.session = { mode: 'Indoor', phase: 'climb' }; h.p.view = 'live';
    assert.equal(h.p.speakAlert('time'), false);
    h.storage.getItem = read; h.storage.setItem = write;
    h.p.show('voice'); h.click(voiceLanguages.en);
    assert.equal(h.p.voiceLanguage, 'en'); assert.equal(h.p.voiceNotice, '');
  }
});

test('native stale widgets and changed owners cannot save preview or Back for another screen', () => {
  for (const change of ['session', 'setup', 'mode', 'view', 'foreground', 'destroy', 'render']) {
    const h = harness(); h.p.voiceLanguage = 'en'; h.p.render();
    const save = h.p.buttons.find(b => b.label === voiceLanguages.es).action;
    const preview = h.p.buttons.find(b => b.label === 'Try voice').action;
    const back = h.p.buttons.find(b => b.label === 'Back').action;
    if (change === 'session') h.p.session = { mode: 'Indoor', phase: 'climb' };
    if (change === 'setup') h.p.setup = { mode: 'Indoor' };
    if (change === 'mode') h.p.setup.mode = 'Boulder';
    if (change === 'view') h.p.view = 'home';
    if (change === 'foreground') h.p.focusLost = true;
    if (change === 'destroy') h.p.alive = false;
    if (change === 'render') h.p.render();
    save(); preview(); back();
    assert.equal(h.calls.writes.length, 0, change); assert.equal(h.calls.voices.length, 0, change); assert.equal(h.calls.backs, 0, change);
  }
});

test('an in-place session phase change while voice is open still permits Back and settings', () => {
  const h = harness(); h.p.session = { mode: 'Hangboard', phase: 'rest' }; h.p.render();
  const save = h.p.buttons.find(b => b.label === voiceLanguages.fr).action;
  h.p.session.phase = 'paused'; save();
  assert.equal(h.p.voiceLanguage, 'fr');
  const back = h.p.buttons.find(b => b.label === 'Back').action;
  h.p.session.phase = 'finished'; back(); assert.equal(h.calls.backs, 1);
});

test('speech is silent without an active foreground opt-in and during voice or memo screens', () => {
  for (const block of ['off', 'invalid', 'no session', 'paused', 'finished', 'backgroundAt', 'request', 'leaving', 'note', 'noteDelete', 'noteSend', 'voice', 'dead', 'foreground']) {
    const h = harness(); h.p.voiceLanguage = 'en'; h.p.session = { mode: 'Outdoor', phase: 'approach' }; h.p.view = 'live';
    if (block === 'off') h.p.voiceLanguage = '';
    if (block === 'invalid') h.p.voiceLanguage = 'toString';
    if (block === 'no session') h.p.session = null;
    if (['paused', 'finished'].includes(block)) h.p.session.phase = block;
    if (block === 'backgroundAt') h.p.session.backgroundAt = 0;
    if (block === 'request') h.p.backgroundRequest = {};
    if (block === 'leaving') h.p.backgroundLeaving = true;
    if (block.startsWith('note') || block === 'voice') h.p.view = block;
    if (block === 'dead') h.p.alive = false;
    if (block === 'foreground') h.p.focusLost = true;
    assert.equal(h.p.speakAlert('off-course'), false, block); assert.equal(h.calls.voices.length, 0, block);
  }
});

test('two-second speech pacing has no timers or replay, priority cues bypass and clock rollback is accepted', t => {
  let now = 1000; t.mock.method(Date, 'now', () => now);
  const h = harness(); h.p.session = { mode: 'Outdoor', phase: 'climb' }; h.p.view = 'live'; h.p.voiceLanguage = 'de';
  assert.equal(h.p.speakAlert('hr-high'), true);
  now = 2999; assert.equal(h.p.speakAlert('nutrition'), false);
  now = 3000; assert.equal(h.p.speakAlert('nutrition'), true);
  for (const cue of ['off-course', 'hang', 'rest', 'complete', 'lap']) assert.equal(h.p.speakAlert(cue), true);
  assert.equal(h.p.speakAlert('auto-lap'), false);
  assert.equal(h.p.speakAlert('ready'), false);
  now = 500; assert.equal(h.p.speakAlert('time'), true);
  h.p.stopVoice(); assert.equal(h.p.voiceAt, null);
  assert.equal(h.p.speakAlert('time'), true);
  assert.deepEqual(h.calls.voices.map(call => call[1]), ['hr-high', 'nutrition', 'off-course', 'hang', 'rest', 'complete', 'lap', 'time', 'time']);
  now = 10000; assert.equal(h.calls.voices.length, 9);
});

test('speech and media stop failures never escape, and preview does not claim successful audio', () => {
  const h = harness(); h.p.voiceLanguage = 'en'; h.p.session = { mode: 'Indoor', phase: 'rest' }; h.p.view = 'live';
  h.failVoice(); assert.equal(h.p.speakAlert('lap'), false);
  h.failStop(); assert.doesNotThrow(() => h.p.stopVoice()); assert.equal(h.p.voiceAt, null);
  h.p.show('voice'); h.click('Try voice'); assert.equal(h.p.voiceNotice, 'Voice unavailable · try again');
});

test('Hangboard Options splits Sound and Voice before and during sessions without changing opt-ins', () => {
  for (const active of [false, true]) {
    const h = harness(); h.p.setup = { mode: 'Hangboard' }; h.p.hangSound = false;
    if (active) h.p.session = { mode: 'Hangboard', phase: 'rest', hangSound: false };
    h.p.show('hangControls'); layout(h.p);
    const sound = h.p.buttons.find(b => b.label === 'Sound: Off'), voice = h.p.buttons.find(b => b.label === 'Voice');
    assert.deepEqual([sound.x, sound.w, sound.y], [80, 155, 195]);
    assert.deepEqual([voice.x, voice.w, voice.y], [245, 155, 195]);
    h.click('Voice'); assert.equal(h.p.view, 'voice'); layout(h.p);
    assert.equal(h.calls.writes.length, 0); assert.equal(h.calls.persists, 0);
    assert.equal(active ? h.p.session.hangSound : h.p.hangSound, false);
  }
});

test('Hangboard speech replaces tones even with Sound off and preserves all stage vibrations', t => {
  let now = 0; t.mock.method(Date, 'now', () => now);
  for (const voice of ['', 'es']) for (const sound of [false, true]) {
    const h = harness(); h.p.session = createSession('Hangboard', 0, { discipline: 'hangboard' });
    h.p.session.plan = validatePlan({ exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 1, restSeconds: 1, reps: 2 }], rounds: 1 });
    h.p.session.hangSound = sound; h.p.voiceLanguage = voice; h.p.view = 'live'; h.p.hangCue = null;
    for (now of [4900, 5000, 6000, 7000, 8000]) h.p.tickHang(now);
    assert.equal(h.calls.vibrations, 4);
    assert.equal(h.p.session.phase, 'paused');
    assert.deepEqual(h.calls.voices.map(call => call[1]), voice ? ['hang', 'rest', 'hang', 'complete'] : []);
    assert.deepEqual(h.calls.tones, !voice && sound ? ['Hang', 'Rest', 'Hang', 'Complete'] : []);
  }
});

test('Hangboard Voice launch rejects replaced setup session mode and foreground', () => {
  for (const change of ['session', 'setup', 'mode', 'view', 'foreground']) {
    const h = harness(); h.p.setup = { mode: 'Hangboard' }; h.p.show('hangControls');
    const old = h.p.buttons.find(b => b.label === 'Voice').action;
    if (change === 'session') h.p.session = { mode: 'Hangboard', phase: 'rest' };
    if (change === 'setup') h.p.setup = { mode: 'Hangboard' };
    if (change === 'mode') h.p.setup.mode = 'Indoor';
    if (change === 'view') h.p.view = 'live';
    if (change === 'foreground') h.p.focusLost = true;
    const before = h.p.view; old(); assert.equal(h.p.view, before, change);
  }
});

test('muted speech on note or voice screens never falls back to Hangboard tones', t => {
  let now = 0; t.mock.method(Date, 'now', () => now);
  for (const view of ['note', 'voice']) {
    const h = harness(); h.p.session = createSession('Hangboard', 0, { discipline: 'hangboard' });
    h.p.session.plan = validatePlan({ exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 1, restSeconds: 1, reps: 2 }], rounds: 1 });
    h.p.session.hangSound = true; h.p.voiceLanguage = 'en'; h.p.view = view; h.p.hangCue = null;
    for (now of [4900, 5000, 6000, 7000, 8000]) h.p.tickHang(now);
    assert.deepEqual(h.calls.voices, []); assert.deepEqual(h.calls.tones, []);
    assert.equal(h.calls.vibrations, 4);
  }
});

test('explicit false playback reports unavailable without retry and undefined remains accepted', t => {
  let now = 1000; t.mock.method(Date, 'now', () => now);
  const h = harness(); h.p.voiceLanguage = 'en'; h.p.session = { mode: 'Indoor', phase: 'rest' }; h.p.view = 'live';
  h.returnVoice(false);
  assert.equal(h.p.speakAlert('time'), false);
  assert.equal(h.calls.voices.length, 1);
  now = 1500; assert.equal(h.p.speakAlert('distance'), false);
  assert.equal(h.calls.voices.length, 1);
  h.p.show('voice'); h.click('Try voice');
  assert.equal(h.p.voiceNotice, 'Audio busy or unavailable');
  assert.equal(h.calls.voices.length, 2);
  now = 10000; assert.equal(h.calls.voices.length, 2);
  h.returnVoice(undefined); h.click('Try voice');
  assert.equal(h.p.voiceNotice, 'Preview requested · check volume');
  h.p.show('live'); assert.equal(h.p.speakAlert('time'), true);
  h.returnVoice(true); assert.equal(h.p.speakAlert('lap'), true);
});
