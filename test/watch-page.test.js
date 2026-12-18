import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validPlan, planProgress } from '../common/watch.js';
import { createSession, startAttempt, finishAttempt, pauseSession, resumeSession, getTotals } from '../common/session.js';
import { freshFix, rememberFix, addPin, usableRoute, countLabel, nextRoutePitch } from '../common/watch-gps.js';
import { validFix, nearbyRoutes } from '../common/outdoor.js';
import { autoSample } from '../common/watch.js';
import { applyPlan } from '../common/watch.js';
import { targets, validatePlan } from '../common/workouts.js';
import { detect } from '../common/detection.js';
import { recordTrace } from '../common/session.js';
import { motionSample, consumeMotion } from '../common/motion.js';

// Capture the stock Page definition without requiring device-only @zos modules.
const source = readFileSync(new URL('../page/index.js', import.meta.url), 'utf8');
function page(audio = {}) {
  let definition;
  const writes = [];
  const records = new Map();
  const checkpoints = [];
  new Function('Page', 'BasePage', 'saveHistory', 'saveCurrent', 'validPlan', 'planProgress',
    'freshFix', 'validFix', 'rememberFix', 'nearbyRoutes', 'usableRoute', 'countLabel',
    'startAttempt', 'finishAttempt', 'recordSample', 'loadSaved', 'getTotals', 'ui',
    'KEY_BACK', 'KEY_SELECT', 'KEY_EVENT_CLICK', 'hasNote', 'deleteNote', 'startNote', 'autoSample', 'detect', 'addPin',
    'recordTrace', 'motionSample', 'consumeMotion', 'Accelerometer', 'Gyroscope',
    'startBackground', 'resumeBackground', 'stopBackground', 'exit',
    'applyPlan', 'targets', 'validatePlan',
    'mapViews', 'nextRoutePitch', 'rangeTo',
    source.slice(source.indexOf('const C =')))(
    value => { definition = value; }, value => value,
    value => { const saved = JSON.parse(JSON.stringify(value)); writes.push(saved); records.set(String(value.startedAt), saved); },
    value => checkpoints.push(JSON.parse(JSON.stringify(value))), validPlan, planProgress,
    freshFix, validFix, rememberFix, nearbyRoutes, usableRoute, countLabel,
    startAttempt, finishAttempt, () => {}, id => records.has(id) ? JSON.parse(JSON.stringify(records.get(id))) : null,
    getTotals, { prop: { TEXT: 'text' }, widget: { TEXT: 'text' }, align: {}, createWidget: () => ({}) },
    'BACK', 'SELECT', 'CLICK', () => Boolean(audio.exists), () => { audio.exists = false; return true; },
    (...args) => audio.start(...args), autoSample, detect, addPin, recordTrace, motionSample, consumeMotion,
    audio.Accelerometer || class { constructor() { throw new Error('Unavailable'); } },
    audio.Gyroscope || class { constructor() { throw new Error('Unavailable'); } },
    (...args) => audio.background.start(...args), session => audio.background.resume(session),
    () => audio.background.stop(), () => audio.background.exit(), applyPlan, targets, validatePlan,
    { openMaps() { this.show('maps'); }, mapsView() {}, mapView() {}, areaRoutesView() {}, updateMap() {} },
    nextRoutePitch, () => null);
  const messages = [];
  return Object.assign(definition, {
    alive: true, view: 'summary', writes, messages, records, checkpoints, widgets: [], dynamic: {},
    syncStatus: (_, message) => messages.push(message),
    render() {}
  });
}

test('watch sync needs explicit ok acknowledgement and keeps local data on disconnect', async () => {
  const p = page();
  const session = { startedAt: 1, attempts: [{ grade: 'V2' }] };
  p.records.set('1', JSON.parse(JSON.stringify(session)));
  p.request = async (data, options) => {
    assert.equal(data.method, 'saveClimb');
    assert.equal(options.timeout, 8000);
    assert.deepEqual(data.session, session);
    return { ok: false };
  };
  await p.syncSaved(session);
  assert.equal(session.syncedAt, undefined);
  assert.equal(p.writes.length, 0);
  p.request = async () => { throw new Error('Disconnected'); };
  await p.syncSaved(session);
  assert.equal(session.attempts[0].grade, 'V2');
  assert.equal(p.syncing, false);
  p.request = async () => ({ ok: true });
  await p.syncSaved(session);
  assert.ok(session.syncedAt);
  assert.equal(p.writes.length, 1);
  assert.equal(p.messages.at(-1), 'Synced');
});

test('late sync acknowledgement cannot mark new edits synced', async () => {
  const p = page();
  const session = { startedAt: 1, attempts: [{ grade: 'V2' }] };
  p.records.set('1', JSON.parse(JSON.stringify(session)));
  let reply;
  p.request = () => new Promise(resolve => { reply = resolve; });
  const pending = p.syncSaved(session);
  session.attempts[0].grade = 'V3';
  reply({ ok: true });
  await pending;
  assert.equal(session.syncedAt, undefined);
  assert.equal(p.writes.length, 0);
  assert.equal(p.messages.at(-1), 'Edited · sync again');
});

test('saved discard Back stays in the editor and live route Back returns live', () => {
  const p = page();
  p.saved = { attempts: [] };
  p.view = 'discard';
  p.back();
  assert.equal(p.view, 'edit');
  assert.ok(p.saved);
  p.saved = null;
  p.session = {};
  p.view = 'routes';
  p.back();
  assert.equal(p.view, 'live');
});

test('workout response applies only in the requesting setup and accepts matching mode', async () => {
  const p = page();
  p.view = 'workout';
  p.setup = { mode: 'Boulder', discipline: 'boulder', system: 'V', grade: 'V1' };
  const plan = { discipline: 'boulder', system: 'V', grade: 'V3', reps: 4, restSeconds: 30 };
  p.request = async () => ({ plan });
  await p.loadWorkout();
  assert.equal(p.setup.grade, 'V3');
  assert.equal(p.setup.plan.reps, 4);
  let reply;
  p.request = () => new Promise(resolve => { reply = resolve; });
  const pending = p.loadWorkout();
  p.show('live');
  p.setup.grade = 'V4';
  reply({ plan });
  await pending;
  assert.equal(p.setup.grade, 'V4');
});

test('rest vibration fires once across pause, resume and page recovery', () => {
  const p = page();
  const now = Date.now();
  const plan = { discipline: 'boulder', system: 'V', grade: 'V2', reps: 2, restSeconds: 10 };
  p.session = createSession('Boulder', now - 40000, plan);
  p.session.plan = plan;
  p.session.planStartedAt = now - 40000;
  startAttempt(p.session, now - 30000, plan);
  finishAttempt(p.session, now - 20000);
  let buzzes = 0;
  p.vibrator = { stop() {}, start() { buzzes++; } };
  p.tick();
  assert.equal(buzzes, 1);
  pauseSession(p.session, now);
  resumeSession(p.session, now + 1000);
  p.tick();
  assert.equal(buzzes, 1);
  p.session = JSON.parse(JSON.stringify(p.session));
  p.tick();
  assert.equal(buzzes, 1);
});

test('GPS accepts fresh DD fixes only, clears loss, and stops on pause and exit', () => {
  const p = page();
  p.session = createSession('Outdoor', 0);
  p.gpsEnabled = true;
  let status = 'V';
  let callback;
  const calls = [];
  p.geolocation = {
    onChange(fn) { callback = fn; calls.push('on'); },
    offChange(fn) { assert.equal(fn, callback); calls.push('off'); },
    start() { calls.push('start'); }, stop() { calls.push('stop'); },
    getStatus() { return status; },
    getLatitude(options) { assert.equal(options.format, 'DD'); return 37.7; },
    getLongitude(options) { assert.equal(options.format, 'DD'); return -122.4; }
  };
  p.syncGps();
  callback();
  assert.equal(p.position, null);
  assert.equal(p.session.gps, undefined);
  status = 'A'; callback();
  assert.deepEqual(p.session.gps.start, { lat: 37.7, lon: -122.4 });
  assert.ok(p.liveFix());
  p.fixAt -= 16000;
  assert.equal(p.liveFix(), null);
  callback();
  status = 'V';
  assert.equal(p.liveFix(), null);
  pauseSession(p.session, Date.now());
  p.syncGps();
  assert.equal(p.gpsRunning, false);
  assert.deepEqual(calls, ['on', 'start', 'off', 'stop']);
  resumeSession(p.session, Date.now());
  p.syncGps();
  p.onDestroy();
  assert.deepEqual(calls.slice(-2), ['off', 'stop']);
  assert.equal(p.position, null);
});

test('session reset clears opt-ins, live measurements, targets and route caches', () => {
  const p = page();
  Object.assign(p, { gpsEnabled: true, targetPin: 3, hr: 140, lastAltitude: 900,
    routeChoices: [{ name: 'Old route' }], routeNotice: 'Offline', planNotice: 'Old',
    nextPitch: true, position: { lat: 37.7, lon: -122.4 }, locked: true });
  p.resetSessionState();
  assert.equal(p.gpsEnabled, false);
  assert.equal(p.nextPitch, false);
  assert.equal(p.targetPin, -1);
  assert.equal(p.position, null);
  assert.equal(p.hr, null);
  assert.equal(p.lastAltitude, null);
  assert.deepEqual(p.routeChoices, []);
  assert.equal(p.routeNotice, '');
  assert.equal(p.locked, false);
});

test('pending next pitch is persisted, consumed once, and never links a first attempt', () => {
  const p = page();
  p.session = createSession('Outdoor', Date.now());
  p.detector = {};
  p.nextPitch = true;
  p.toggleClimb();
  assert.equal(p.session.current.linkedPitch, false);
  assert.equal(p.session.nextPitch, false);
  finishAttempt(p.session, Date.now());
  p.nextPitch = true;
  p.persist();
  const recovered = JSON.parse(JSON.stringify(p.session));
  assert.equal(recovered.nextPitch, true);
  p.session = recovered;
  p.nextPitch = Boolean(recovered.nextPitch && recovered.attempts.length);
  p.toggleClimb();
  assert.equal(p.session.current.linkedPitch, true);
  assert.equal(p.session.nextPitch, false);
  assert.equal(p.session.current.routeIndex, p.session.attempts[0].routeIndex);
});

test('live rest exposes review count and leaves start and options accessible', () => {
  const p = page();
  p.session = createSession('Boulder', 0);
  p.session.attempts = [{ unreviewed: true }, { unreviewed: false }];
  const actions = new Map();
  p.text = () => {};
  p.button = (label, _, action) => actions.set(label, action);
  p.updateLive = () => {};
  p.live();
  assert.ok(actions.has('Start climb'));
  assert.ok(actions.has('Options'));
  assert.ok(actions.has('Review 1'));
  actions.get('Review 1')();
  assert.equal(p.view, 'routes');
});

test('late sync cannot overwrite a reopened edited copy or recreate a removed session', async () => {
  for (const missing of [false, true]) {
    const p = page();
    const original = { startedAt: 1, attempts: [{ grade: 'V2' }] };
    p.records.set('1', JSON.parse(JSON.stringify(original)));
    let reply;
    p.request = () => new Promise(resolve => { reply = resolve; });
    const pending = p.syncSaved(original);
    p.saved = JSON.parse(JSON.stringify(p.records.get('1')));
    if (missing) p.records.delete('1');
    else {
      p.saved.attempts[0].grade = 'V4';
      p.persist(true);
    }
    const writesBefore = p.writes.length;
    reply({ ok: true });
    await pending;
    assert.equal(p.writes.length, writesBefore);
    assert.equal(original.syncedAt, undefined);
    if (missing) assert.equal(p.records.has('1'), false);
    else assert.equal(p.records.get('1').attempts[0].grade, 'V4');
  }
});

test('new setup can load a workout while an old request is pending', async () => {
  const p = page();
  p.view = 'workout';
  p.setup = { mode: 'Boulder' };
  const replies = [];
  p.request = () => new Promise(resolve => replies.push(resolve));
  const old = p.loadWorkout();
  p.setup = { mode: 'Boulder' };
  const current = p.loadWorkout();
  assert.equal(replies.length, 2);
  const plan = { discipline: 'boulder', system: 'V', grade: 'V3', reps: 4, restSeconds: 30 };
  replies[0]({ plan: { ...plan, grade: 'V1' } });
  await old;
  assert.equal(p.setup.plan, undefined);
  assert.equal(p.loadingPlan, true);
  replies[1]({ plan });
  await current;
  assert.equal(p.setup.grade, 'V3');
  assert.equal(p.loadingPlan, false);
  assert.equal(p.planRequest, null);
});

test('live current ascent starts unknown, preserves current grade, and shows falls', () => {
  const p = page();
  const now = Date.now();
  p.session = createSession('Outdoor', now - 5000, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  startAttempt(p.session, now - 4000);
  finishAttempt(p.session, now - 3000, { ascentM: 9 });
  p.session.attempts[0].falls = 2;
  p.session.attempts[0].maxFallM = 5.4;
  startAttempt(p.session, now - 1000, { discipline: 'rock', grade: '5.10a' });
  p.session.grade = 'WI3';
  p.session.discipline = 'ice';
  const values = {};
  ['stats', 'detail', 'falls'].forEach(key => { p.dynamic[key] = { setProperty: (_, text) => { values[key] = text; } }; });
  p.updateLive();
  assert.match(values.stats, /— m/);
  assert.match(values.detail, /5.10a  Rock/);
  p.session.current.startAltitude = 100;
  p.session.current.highestAltitude = 102.4;
  p.session.current.falls = 1;
  p.session.current.maxFallM = 2.2;
  p.updateLive();
  assert.match(values.stats, /2 m/);
  assert.equal(values.falls, 'Falls 1/3 · Max 2/5 m');
  finishAttempt(p.session, now);
  p.session.discipline = 'rock';
  p.updateLive();
  assert.match(values.stats, /11 m/);
  assert.equal(values.falls, 'Falls 3 · Max 5 m');
});

test('editor rounds fractional height for display and stepping', () => {
  const p = page();
  p.saved = { attempts: [{ discipline: 'rock', ascentM: 9.1234567 }] };
  p.editIndex = 0;
  p.field = 0;
  const labels = [];
  const actions = new Map();
  p.text = label => labels.push(label);
  p.button = (label, _, action) => actions.set(label, action);
  p.fieldsView();
  assert.ok(labels.includes('9'));
  actions.get('+')();
  assert.equal(p.saved.attempts[0].ascentM, 10);
});

test('route list clamps after its last page becomes empty', () => {
  const p = page();
  p.saved = { mode: 'Boulder', attempts: Array.from({ length: 3 }, (_, i) => ({ routeIndex: i + 1, grade: 'V2', style: 'Flash' })) };
  p.routePage = 1;
  const labels = [];
  p.text = () => {};
  p.button = label => labels.push(label);
  p.routes();
  assert.equal(p.routePage, 0);
  assert.equal(labels.filter(label => label.startsWith('R')).length, 3);
});

test('failing sensor cleanup still checkpoints and attempts all remaining teardown', () => {
  const p = page();
  p.session = createSession('Indoor', 0);
  const calls = [];
  p.heart = { offCurrentChange() { calls.push('hr'); throw new Error('off failed'); } };
  p.barometer = { offChange() { calls.push('alt'); throw new Error('off failed'); } };
  p.vibrator = { stop() { calls.push('vibration'); throw new Error('stop failed'); } };
  assert.doesNotThrow(() => p.onDestroy());
  assert.deepEqual(calls, ['hr', 'alt', 'vibration']);
  assert.equal(p.checkpoints.length, 1);
  assert.equal(p.checkpoints[0].startedAt, 0);
});

test('Outdoor BACK shortcuts act only on unlocked live; subview Back and SELECT stay available', () => {
  const p = page();
  p.session = createSession('Outdoor', 0);
  p.view = 'live';
  let climbs = 0;
  p.toggleClimb = () => climbs++;
  assert.equal(p.handleKey('BACK', 'CLICK'), false);
  p.session.backShortcut = 'Climb';
  p.handleKey('BACK', 'CLICK');
  assert.equal(climbs, 1);
  p.view = 'outdoorControls';
  p.handleKey('BACK', 'CLICK');
  assert.equal(p.view, 'outdoor');
  assert.equal(climbs, 1);
  p.view = 'live';
  p.session.backShortcut = 'Phase menu';
  p.handleKey('BACK', 'CLICK');
  assert.equal(p.view, 'outdoorPhases');
  p.view = 'live';
  p.handleKey('SELECT', 'CLICK');
  assert.equal(climbs, 2);
  p.session.backShortcut = 'GPS pin';
  p.liveFix = () => null;
  p.handleKey('BACK', 'CLICK');
  assert.equal(p.session.gps, undefined);
  p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
  for (let i = 0; i < 13; i++) p.handleKey('BACK', 'CLICK');
  assert.equal(p.session.gps.pins.length, 12);
});

test('auto lock requires inactivity, supports timed hardware and touch exits, and consumes session keys', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Boulder', 0);
  p.session.autoLock = true;
  p.view = 'live';
  p.lastInteraction = now;
  p.checkSessionControls(10999);
  assert.equal(p.locked, undefined);
  now = 11000;
  p.checkSessionControls(now);
  assert.equal(p.locked, true);
  let climbs = 0;
  p.toggleClimb = () => climbs++;
  p.handleKey('SELECT', 'CLICK');
  assert.equal(climbs, 0);
  p.handleKey('BACK', 'CLICK');
  now += 3001;
  p.handleKey('SELECT', 'CLICK');
  assert.equal(p.locked, true);
  p.handleKey('BACK', 'CLICK');
  p.handleKey('SELECT', 'CLICK');
  assert.equal(p.locked, false);
  assert.equal(climbs, 0);
  p.lockWrist('auto');
  p.touchUnlock(true);
  assert.equal(p.locked, true);
  p.touchUnlock(false);
  now += 3001;
  p.touchUnlock(true);
  assert.equal(p.locked, true);
  p.touchUnlock(false);
  p.touchUnlock(true);
  assert.equal(p.locked, false);
  p.lockWrist('manual');
  p.handleKey('BACK', 'CLICK');
  assert.equal(p.locked, false);
});

test('nutrition uses active time once per interval and skips catch-up reminders after recovery', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Outdoor', 0);
  p.session.nutritionMinutes = 30;
  p.initializeNutrition();
  let buzzes = 0;
  p.vibrator = { stop() {}, start() { buzzes++; } };
  now = 30 * 60000;
  p.checkSessionControls(now);
  p.checkSessionControls(now);
  assert.equal(buzzes, 1);
  assert.equal(p.reminderText(), 'Time for food / water');
  pauseSession(p.session, now);
  now += 50 * 60000;
  p.checkSessionControls(now);
  assert.equal(buzzes, 1);
  resumeSession(p.session, now);
  now += 30 * 60000;
  p.checkSessionControls(now);
  assert.equal(buzzes, 2);
  p.session = JSON.parse(JSON.stringify(p.session));
  now += 40 * 60000;
  p.initializeNutrition();
  p.checkSessionControls(now);
  assert.equal(buzzes, 2);
});

test('voice note handles synchronous failure, explicit record, stop-on-exit and stale completion', () => {
  const audio = { start: (_, __, done) => { done('Unavailable'); return () => {}; } };
  const p = page(audio);
  p.openNote({ startedAt: 1 }, 'summary');
  assert.equal(p.noteBusy, false);
  p.noteAction('record');
  assert.equal(p.noteBusy, false);
  assert.equal(p.stopNote, null);
  let stopped = 0;
  let done;
  audio.start = (_, action, callback) => { assert.equal(action, 'record'); done = callback; return () => { stopped++; }; };
  p.noteAction('record');
  assert.equal(p.noteBusy, true);
  p.show('summary');
  assert.equal(stopped, 1);
  p.openNote({ startedAt: 2 }, 'outdoorControls');
  done('Old recording finished');
  assert.equal(p.noteMessage, '');
  audio.exists = true;
  p.noteAction('record');
  assert.equal(p.noteBusy, false);
  assert.equal(stopped, 1);
  audio.exists = false;
  p.noteAction('record');
  p.onDestroy();
  assert.equal(stopped, 2);
});

test('Boulder auto start captures only a fresh live GPS point', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Boulder', 0, { discipline: 'boulder', system: 'V', grade: 'V2' });
  p.session.auto = true;
  p.detector = {};
  const point = { lat: 37.7, lon: -122.4 };
  p.liveFix = () => point;
  [100, 100, 102, 103, 104].forEach(altitude => { p.altitudeChanged(altitude); now += 1000; });
  assert.deepEqual(p.session.current.point, point);
  assert.notEqual(p.session.current.point, point);
});

test('motion hardware is Auto-only, partial sensors fall back and teardown rejects late callbacks', () => {
  let starts = 0;
  let stops = 0;
  const callbacks = [];
  class Accel {
    onChange(fn) { callbacks.push(fn); }
    start() { starts++; }
    getCurrent() { return { x: 0, y: 0, z: 980.665 * 3 }; }
    offChange() { throw new Error('off failure'); }
    stop() { stops++; }
  }
  const p = page({ Accelerometer: Accel });
  p.session = createSession('Indoor', 0);
  p.syncMotion();
  assert.equal(starts, 0);
  p.session.auto = true;
  p.syncMotion();
  callbacks[0]();
  assert.equal(consumeMotion(p.motionWindow, Date.now()), undefined);
  p.session.phase = 'paused';
  p.syncMotion();
  assert.equal(stops, 1);
  assert.deepEqual(p.motionWindow, {});
  p.session.phase = 'rest';
  p.syncMotion();
  callbacks[0]();
  assert.deepEqual(p.motionWindow, {});
  callbacks[1]();
  assert.ok(p.motionWindow.accel);
  p.onDestroy();
  assert.equal(stops, 2);
  assert.deepEqual(p.motionWindow, {});
});

test('watch trace excludes stale channels and uses only live GPS', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Indoor', 0);
  p.sample({ heartRate: 120 });
  p.altitudeChanged(100);
  p.tick();
  assert.deepEqual(p.session.trace[0], [0, 120, 100, null, null]);
  now = 10000;
  p.sample({ heartRate: 130 });
  p.tick();
  assert.deepEqual(p.session.trace[1], [10, 130, null, null, null]);
  now = 20000;
  p.tick();
  assert.equal(p.session.trace.length, 2);
  p.session.phase = 'paused';
  p.sample({ heartRate: 160 });
  assert.equal(p.hrAt, 10000);
});

test('motion permissions and release version are declared', () => {
  const manifest = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  assert.ok(manifest.permissions.includes('device:os.accelerometer'));
  assert.ok(manifest.permissions.includes('device:os.gyroscope'));
  assert.deepEqual(manifest.app.version, { code: 2, name: '0.2.0' });
});

test('background waits for acknowledgement, prevents double starts and preserves marker on exit', () => {
  let reply;
  let starts = 0;
  let exits = 0;
  const p = page({ background: {
    start(session, callback) { starts++; assert.ok(Number.isFinite(session.backgroundAt)); reply = callback; },
    stop() {}, exit() { exits++; }
  } });
  p.session = createSession('Boulder', 0);
  p.view = 'background';
  p.confirmBackground();
  p.confirmBackground();
  assert.equal(starts, 1);
  assert.equal(exits, 0);
  assert.ok(Number.isFinite(p.checkpoints[0].backgroundAt));
  reply(true, 'Started');
  reply(true, 'Duplicate');
  assert.equal(exits, 1);
  p.onDestroy();
  assert.ok(Number.isFinite(p.checkpoints.at(-1).backgroundAt));
});

test('background failure and cancelled late success keep the session visible', () => {
  for (const cancel of [false, true]) {
    let reply;
    let stopped = 0;
    let exits = 0;
    const p = page({ background: { start(_, callback) { reply = callback; }, stop() { stopped++; }, exit() { exits++; } } });
    p.session = createSession('Outdoor', 0);
    p.view = 'background';
    p.confirmBackground();
    if (cancel) p.back();
    reply(cancel, 'Permission denied');
    assert.equal(exits, 0);
    assert.ok(stopped > 0);
    assert.equal(p.session.backgroundAt, undefined);
    assert.equal(p.backgroundRequest, null);
    assert.equal(p.backgroundLeaving, undefined);
  }
});

test('background recovery merges synchronously then clears marker and checkpoints', () => {
  let count = 1;
  const p = page({ background: { resume(session) { session.trace = [[10, 120, 100, null, null]]; return count; } } });
  p.session = createSession('Indoor', 0);
  p.session.backgroundAt = 1;
  p.recoverBackground();
  assert.equal(p.session.backgroundAt, undefined);
  assert.equal(p.checkpoints[0].trace.length, 1);
  assert.equal(p.backgroundNotice, 'Background samples restored');
  count = 0;
  p.session.backgroundAt = 2;
  p.recoverBackground();
  assert.equal(p.backgroundNotice, 'No background samples');
});

test('background recovery notice expires after five seconds', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page({ background: { resume() { return 0; } } });
  p.session = createSession('Indoor', 0, { discipline: 'lead' });
  p.session.backgroundAt = 1;
  p.recoverBackground();
  let text;
  p.dynamic.session = { setProperty(_, value) { text = value; } };
  p.updateLive();
  assert.equal(text, 'No background samples');
  now += 5000;
  p.updateLive();
  assert.match(text, /^Session /);
});

test('exit failure from an asynchronous background acknowledgement cancels cleanly', () => {
  let reply;
  let stopped = 0;
  const p = page({ background: {
    start(_, callback) { reply = callback; }, stop() { stopped++; }, exit() { throw new Error('Exit failed'); }
  } });
  p.session = createSession('Boulder', 0);
  p.view = 'background';
  p.confirmBackground();
  assert.doesNotThrow(() => reply(true, 'Started'));
  assert.equal(stopped, 1);
  assert.equal(p.backgroundLeaving, false);
  assert.equal(p.session.backgroundAt, undefined);
  assert.equal(p.backgroundRequest, null);
  assert.equal(p.view, 'background');
});

test('tracking controls expose Background in active modes and fit within round display', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const p = page();
    p.session = createSession(mode, 0);
    const buttons = [];
    p.text = () => {};
    p.button = (label, y, action, primary, x = 78, w = 324) => buttons.push({ label, y, action, x, w });
    p.controls();
    assert.ok(buttons.some(b => b.label === 'Background'));
    buttons.forEach(b => {
      for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + 52]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
    });
    p.session.phase = 'paused';
    buttons.length = 0;
    p.controls();
    assert.equal(buttons.some(b => b.label === 'Background'), false);
  }
  const manifest = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  assert.ok(manifest.permissions.includes('device:os.bg_service'));
  assert.deepEqual(manifest.targets.round480.module['app-service'].services, ['app-service/record']);
});

test('structured workout preview cycles resolved steps without changing the original plan', async () => {
  const p = page();
  p.view = 'workout';
  p.setup = { mode: 'Indoor' };
  const plan = { rounds: 2, exercises: [
    { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 2, restSeconds: 10, climbSeconds: 20 },
    { discipline: 'boulder', system: 'V', grade: 'V2', offset: 1, reps: 3, restSeconds: 30 }
  ] };
  p.request = async () => ({ plan });
  await p.loadWorkout();
  const labels = [];
  const actions = new Map();
  p.text = label => labels.push(label);
  p.button = (label, _, action) => actions.set(label, action);
  p.workoutView();
  assert.ok(labels.includes('Climb 20s · Rest 10s'));
  actions.get('Step 1/2 · 2 rounds')();
  labels.length = 0;
  p.workoutView();
  assert.ok(labels.includes('3 × V3 V'));
  assert.equal(p.setup.plan.exercises[1].grade, 'V2');
});

test('timed target and rest alerts fire once, freeze while paused, and survive restore', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.view = 'live';
  p.session = createSession('Boulder', 0, { discipline: 'boulder', system: 'V', grade: 'V2' });
  p.session.plan = { rounds: 1, exercises: [{ discipline: 'boulder', system: 'V', grade: 'V2', offset: 1,
    reps: 2, restSeconds: 2, climbSeconds: 3 }] };
  p.session.planStartedAt = 0;
  p.setup = { mode: 'Boulder' };
  let buzzes = 0;
  p.vibrator = { stop() {}, start() { buzzes++; } };
  p.toggleClimb();
  assert.equal(p.session.current.grade, 'V3');
  now = 2000;
  pauseSession(p.session, now);
  now = 7000;
  p.tick();
  assert.equal(buzzes, 0);
  resumeSession(p.session, now);
  now = 9000;
  p.tick(); p.tick();
  assert.equal(buzzes, 1);
  assert.equal(p.session.phase, 'climb');
  p.session = JSON.parse(JSON.stringify(p.session));
  p.tick();
  assert.equal(buzzes, 1);
  p.toggleClimb();
  assert.equal(p.session.attempts[0].style, 'Attempt');
  assert.equal(p.setup.grade, 'V3');
  now = 11000;
  p.tick(); p.tick();
  assert.equal(buzzes, 2);
});

test('Maps opens without GPS from both GPS screens and Back preserves map navigation', () => {
  for (const mode of ['Outdoor', 'Boulder']) {
    const p = page();
    p.session = createSession(mode, 0);
    p.gpsEnabled = false;
    p.view = 'gps';
    const actions = new Map();
    p.text = () => {};
    p.updateGps = () => {};
    p.button = (label, _, action) => actions.set(label, action);
    p.gpsView();
    assert.equal(actions.has('Nearby'), mode === 'Outdoor');
    actions.get('Maps')();
    assert.equal(p.view, 'maps');
    p.show('map'); p.back();
    assert.equal(p.view, 'maps');
    p.show('areaRoutes'); p.back();
    assert.equal(p.view, 'maps');
    p.back();
    assert.equal(p.view, 'gps');
    let updates = 0;
    p.updateMap = () => updates++;
    p.view = 'map'; p.tick();
    assert.equal(updates, 1);
  }
});

test('downloaded route selection needs no live fix, preserves name and prefills linked pitches', () => {
  const p = page();
  p.session = createSession('Outdoor', 0);
  const route = { name: 'The Long Granite Ridge Above The Lake', point: { lat: 37.7, lon: -122.4 }, pitches: [
    { discipline: 'rock', system: 'YDS', grade: '5.9' },
    { discipline: 'rock', system: 'YDS', grade: '5.10a' }
  ] };
  p.chooseRoute(route);
  assert.equal(p.session.selectedRoute, undefined);
  assert.equal(p.routeNotice, 'Route needs a live nearby fix');
  p.chooseRoute(route, true);
  assert.equal(p.session.grade, '5.9');
  assert.equal(p.session.selectedRoute.route.name, route.name);
  p.toggleClimb();
  assert.equal(p.session.current.routeName, route.name);
  finishAttempt(p.session, Date.now());
  const actions = new Map();
  p.text = () => {};
  p.button = (label, _, action) => actions.set(label, action);
  p.outdoor();
  actions.get('Next pitch')();
  assert.equal(p.session.grade, '5.10a');
  p.toggleClimb();
  assert.equal(p.session.current.grade, '5.10a');
  assert.equal(p.session.current.routeIndex, p.session.attempts[0].routeIndex);
  p.chooseRoute(route, true);
  assert.equal(p.routeNotice, 'Rest before choosing a route');
});

test('manual area selection still rejects invalid routes and Boulder sessions', () => {
  const p = page();
  p.session = createSession('Outdoor', 0);
  p.chooseRoute({ name: 'Broken', point: { lat: 0, lon: 0 }, pitches: [] }, true);
  assert.equal(p.routeNotice, 'Invalid route');
  assert.equal(p.session.selectedRoute, undefined);
  p.session = createSession('Boulder', 0);
  p.chooseRoute({}, true);
  assert.equal(p.session.selectedRoute, undefined);
});

test('completed workouts do not schedule alerts for additional climbs and preview uses open/singular labels', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Boulder', 0, { discipline: 'boulder', system: 'V', grade: 'V2' });
  p.session.plan = { rounds: 1, exercises: [{ discipline: 'boulder', system: 'V', grade: 'V2', reps: 1, restSeconds: 1 }] };
  p.session.planStartedAt = 0;
  p.setup = { mode: 'Boulder', plan: p.session.plan };
  let buzzes = 0;
  p.vibrator = { stop() {}, start() { buzzes++; } };
  p.toggleClimb();
  now = 2000; finishAttempt(p.session, now);
  now = 3000; p.tick();
  assert.equal(buzzes, 1);
  p.toggleClimb();
  now = 4000; finishAttempt(p.session, now);
  now = 5000; p.tick(); p.tick();
  assert.equal(buzzes, 1);
  const labels = [];
  p.text = label => labels.push(label);
  p.button = label => labels.push(label);
  p.workoutView();
  assert.ok(labels.includes('Step 1/1 · 1 round'));
  assert.ok(labels.includes('Open climb · Rest 1s'));
});
