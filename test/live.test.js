import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getTotals, createSession, startAttempt, recordSample, finishAttempt, pauseSession, resumeSession, setPhase } from '../common/session.js';
import { planProgress } from '../common/watch.js';
import { navigation } from '../common/navigation.js';
import { courseTracking } from '../common/course-tracking.js';
import { addPin, freshFix } from '../common/watch-gps.js';
import { validFix } from '../common/outdoor.js';
import { validateLiveMap, validatePinRequest, validatePinDetails } from '../common/live-map.js';
import { validateLiveFrame } from '../setting/live.js';
const source = readFileSync(new URL('../common/live.js', import.meta.url), 'utf8');
const keys = 'startedAt at mode phase elapsedMs phaseMs heartRate altitude grade discipline attempts pitches sends falls ascentM partial exercise stage remainingMs round rounds step steps rep reps done goal'.split(' ').sort();
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
function harness(mode = 'Outdoor', progress = () => null, mapValidator = validateLiveMap) {
  const clock = { now: 0 }; const calls = [];
  const mixin = new Function('getTotals', 'planProgress', 'hangProgress', 'Date', 'addPin', 'freshFix', 'validFix', 'validateLiveMap', 'validatePinRequest', 'validatePinDetails',
    source.replace(/^import .*;\n/gm, '').replace('export const liveViews', 'const liveViews') + '\nreturn liveViews;')(
      getTotals, planProgress, progress, { now: () => clock.now }, addPin, freshFix, validFix, mapValidator, validatePinRequest, validatePinDetails);
  const session = createSession(mode === 'Hangboard' ? 'Outdoor' : mode, 0);
  if (mode === 'Hangboard') { session.mode = mode; session.discipline = 'hangboard'; }
  let transport = () => ({ watching: true }); let active = 0; let maximum = 0;
  const page = Object.assign({}, mixin, {
    alive: true, session, hr: 120, hrAt: 0, lastAltitude: 100, altAt: 0, renders: 0,
    gpsEnabled: false, point: { lat: 40, lon: 10 }, fixAt: 0, persisted: 0,
    liveFix() { return this.point; },
    persist() { this.persisted++; if (this.persistError) throw Error('Storage failed'); },
    render() { this.renders++; }, foreground() { return !this.focusLost; },
    request(request, options) {
      calls.push({ request: JSON.parse(JSON.stringify(request)), options }); active++; maximum = Math.max(maximum, active);
      let result;
      try { result = transport(request); } catch (error) { active--; throw error; }
      return Promise.resolve(result).finally(() => { active--; });
    }
  });
  return { page, clock, calls, setTransport(fn) { transport = fn; }, maximum: () => maximum,
    async tick(now) { clock.now = now; await page.updatePhone(now); }, frame() { return calls[calls.length - 1].request.frame; } };
}

test('opt-in sends whitelisted snapshot fields at most once per second, with no persistence or private content', async () => {
  const h = harness(); const p = h.page;
  p.session.gps = { lat: 40, lon: 10 }; p.session.routeName = 'Secret crag'; p.session.annotations = 'Secret note';
  await h.tick(0); assert.equal(h.calls.length, 0); assert.equal(p.phoneLiveState, undefined);
  p.togglePhone(); assert.equal(p.livePhone, true); assert.equal(p.renders, 1);
  await h.tick(0); assert.equal(h.calls.length, 1);
  const f = h.frame(); assert.deepEqual(Object.keys(f).sort(), keys);
  for (const [key, value] of Object.entries(f)) {
    if (key === 'partial') assert.equal(typeof value, 'boolean');
    else assert.ok(value === null || typeof value === 'string' || Number.isFinite(value), key);
  }
  assert.equal(f.heartRate, 120); assert.equal(f.altitude, 100); assert.equal(p.phoneStatus, 'Phone live');
  assert.equal(h.calls[0].request.method, 'climbLive'); assert.deepEqual(h.calls[0].options, { timeout: 3000 });
  assert.equal(JSON.stringify(f).includes('Secret'), false); assert.equal(JSON.stringify(f).includes('lat'), false);
  await h.tick(999); assert.equal(h.calls.length, 1); await h.tick(1000); assert.equal(h.calls.length, 2);
  assert.equal(p.session.livePhone, undefined); assert.equal(h.maximum(), 1);
});

test('fresh sensor bounds expire after five seconds and future or invalid readings stay null', async () => {
  const h = harness(); h.page.togglePhone();
  await h.tick(5000); assert.equal(h.frame().heartRate, 120); assert.equal(h.frame().altitude, 100);
  await h.tick(6000); assert.equal(h.frame().heartRate, null); assert.equal(h.frame().altitude, null);
  h.page.hrAt = 9000; h.page.altAt = 9000;
  await h.tick(7000); assert.equal(h.frame().heartRate, null); assert.equal(h.frame().altitude, null);
  h.page.hrAt = 8000; h.page.altAt = 8000; h.page.hr = 255; h.page.lastAltitude = 9001;
  await h.tick(8000); assert.equal(h.frame().heartRate, null); assert.equal(h.frame().altitude, null);
});

test('Live sends only generic watch or strap HR source with fresh HR in every mode', async () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
    for (const hrSource of ['watch', 'strap']) {
      const h = harness(mode); const p = h.page;
      p.hrSource = hrSource; p.hrDeviceName = 'Private device'; p.hrAddress = 'AA:BB:CC:DD';
      p.togglePhone(); await h.tick(0);
      assert.deepEqual(Object.keys(h.frame()).sort(), keys.concat('hrSource').sort());
      assert.equal(h.frame().hrSource, hrSource); assert.equal(h.frame().heartRate, 120);
      assert.ok(!JSON.stringify(h.frame()).includes('Private device')); assert.ok(!JSON.stringify(h.frame()).includes('AA:BB:CC:DD'));
      assert.equal(p.session.hrSource, undefined); assert.equal(p.persisted, 0);
      await h.tick(5000); assert.equal(h.frame().hrSource, hrSource);
      await h.tick(6000); assert.equal(h.frame().heartRate, null); assert.equal(Object.hasOwn(h.frame(), 'hrSource'), false);
      p.hrAt = 8000; await h.tick(7000); assert.equal(Object.hasOwn(h.frame(), 'hrSource'), false);
      p.hrAt = 8000; p.hr = 255; await h.tick(8000); assert.equal(Object.hasOwn(h.frame(), 'hrSource'), false);
      p.hrAt = 9000; p.hr = 120; pauseSession(p.session, 9000); await h.tick(9000);
      assert.equal(h.frame().phase, 'paused'); assert.equal(Object.hasOwn(h.frame(), 'hrSource'), false);
      await p.closePhone(); assert.deepEqual(Object.keys(h.frame()).sort(), ['at', 'closed', 'startedAt']);
    }
  }
});

test('missing and unsupported HR source values retain legacy frame shape without leaking device information', async () => {
  for (const hrSource of [undefined, null, '', 'Watch', 'Strap', 'sensor', 1, true, ['strap'], { source: 'strap', name: 'Private device', address: 'AA:BB:CC:DD' }]) {
    const h = harness(); h.page.hrSource = hrSource; h.page.togglePhone(); await h.tick(0);
    assert.deepEqual(Object.keys(h.frame()).sort(), keys); assert.equal(h.frame().heartRate, 120);
    assert.ok(!JSON.stringify(h.frame()).includes('Private device'));
  }
});

test('fall scalars roundtrip measured and edited previous/current maxima without private events', async () => {
  for (const mode of ['Indoor', 'Outdoor']) {
    const h = harness(mode), s = h.page.session;
    startAttempt(s, 0, { discipline: mode === 'Indoor' ? 'lead' : 'rock' });
    recordSample(s, { fallM: 4.25, at: 500 });
    finishAttempt(s, 1000);
    // Saved/manual values, rather than raw event magnitudes, are authoritative.
    s.attempts[0].maxFallM = 3.5;
    s.attempts[0].falls = 2;
    startAttempt(s, 2000);
    s.current.routeName = 'Private route';
    recordSample(s, { fallM: 2.25, at: 2500 });
    s.current.notes = 'Private note';
    const original = JSON.stringify(s);
    h.page.togglePhone(); await h.tick(3000);
    const f = h.frame();
    assert.deepEqual(validateLiveFrame(f), f);
    assert.equal(f.falls, 3); assert.equal(f.nowFalls, 1);
    assert.equal(f.nowMaxFallM, 2.25); assert.equal(f.maxFallM, 3.5);
    assert.deepEqual(Object.keys(f).sort(), keys.concat('nowFalls', 'nowMaxFallM', 'maxFallM').sort());
    assert.ok(!JSON.stringify(f).includes('Private')); assert.equal('fallEvents' in f, false);
    assert.equal(JSON.stringify(s), original); assert.equal(h.page.persisted, 0);
    pauseSession(s, 4000); await h.tick(5000);
    assert.equal(h.frame().nowFalls, 1); assert.equal(h.frame().nowMaxFallM, 2.25);
    assert.deepEqual(validateLiveFrame(h.frame()), h.frame());
    resumeSession(s, 6000); s.current.maxFallM = 5;
    await h.tick(7000); assert.equal(h.frame().maxFallM, 5);
    finishAttempt(s, 8000); await h.tick(9000);
    assert.equal(h.frame().nowFalls, null); assert.equal(h.frame().nowMaxFallM, null);
    assert.equal(h.frame().maxFallM, 5); assert.deepEqual(validateLiveFrame(h.frame()), h.frame());
  }
});

test('fall scalars preserve zero and unknown values and leave unsupported or unmeasured inactive frames legacy', async () => {
  for (const mode of ['Indoor', 'Outdoor']) {
    const h = harness(mode), s = h.page.session;
    h.page.togglePhone(); await h.tick(0);
    assert.deepEqual(Object.keys(h.frame()).sort(), keys);
    startAttempt(s, 1000, { discipline: mode === 'Indoor' ? 'lead' : 'rock' });
    await h.tick(1000);
    assert.equal(h.frame().nowFalls, 0); assert.equal(h.frame().nowMaxFallM, null); assert.equal(h.frame().maxFallM, null);
    s.current.maxFallM = 0; await h.tick(2000);
    assert.equal(h.frame().nowMaxFallM, 0); assert.equal(h.frame().maxFallM, 0);
    assert.deepEqual(validateLiveFrame(h.frame()), h.frame());
    finishAttempt(s, 3000); await h.tick(4000);
    assert.equal(h.frame().nowFalls, null); assert.equal(h.frame().maxFallM, 0);
    if (mode === 'Indoor') {
      startAttempt(s, 5000, { discipline: 'top-rope' }); s.current.falls = 1; s.current.maxFallM = 2;
      await h.tick(6000); assert.equal(h.frame().nowFalls, null); assert.equal(h.frame().nowMaxFallM, null);
      assert.equal(h.frame().maxFallM, 2); assert.deepEqual(validateLiveFrame(h.frame()), h.frame());
    }
  }
  const top = harness('Indoor'); startAttempt(top.page.session, 0, { discipline: 'top-rope' });
  top.page.togglePhone(); await top.tick(0); assert.deepEqual(Object.keys(top.frame()).sort(), keys);
  for (const mode of ['Boulder', 'Hangboard']) {
    const h = harness(mode); h.page.session.attempts = [{ pitchCount: 1, falls: 1, maxFallM: 2 }];
    h.page.togglePhone(); await h.tick(0);
    assert.equal(Object.hasOwn(h.frame(), 'maxFallM'), false);
  }
});

test('counts active falls and measured ascent; unknown climbs mark partial without fabricating gain', async () => {
  const h = harness(); const s = h.page.session;
  startAttempt(s, 0); finishAttempt(s, 1000);
  startAttempt(s, 2000); recordSample(s, { altitude: 100, fallM: 2 }); recordSample(s, { altitude: 110 });
  h.page.togglePhone(); await h.tick(3000);
  const f = h.frame(); assert.equal(f.attempts, 1); assert.equal(f.falls, 1); assert.equal(f.ascentM, 10); assert.equal(f.partial, true);
  assert.equal(f.pitches, 1); assert.equal(f.sends, 0);
  const missing = harness(); startAttempt(missing.page.session, 0); missing.page.togglePhone(); await missing.tick(0);
  assert.equal(missing.frame().ascentM, null); assert.equal(missing.frame().partial, true);
});

test('all climbing modes transfer paused frozen values without current sensor readings', async () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder']) {
    const h = harness(mode); const s = h.page.session;
    startAttempt(s, 0); pauseSession(s, 2000);
    h.page.togglePhone(); await h.tick(3000);
    const first = h.frame(); assert.equal(first.phase, 'paused'); assert.equal(first.mode, mode);
    assert.equal(first.elapsedMs, 2000); assert.equal(first.phaseMs, 2000);
    assert.equal(first.heartRate, null); assert.equal(first.altitude, null);
    await h.tick(5000); assert.equal(h.frame().elapsedMs, first.elapsedMs); assert.equal(h.frame().phaseMs, first.phaseMs);
    resumeSession(s, 6000); await h.tick(7000); assert.equal(h.frame().elapsedMs, 3000);
  }
});

test('climbing timed plan uses existing progress for category, repetitions and remaining time', async () => {
  const h = harness('Indoor'); const s = h.page.session;
  s.plan = { exercises: [{ discipline: 'lead', system: 'YDS', grade: '5.9', reps: 2, restSeconds: 30, climbSeconds: 10, category: 'Warm up' }], rounds: 2 };
  s.planStartedAt = 0; startAttempt(s, 0, { system: 'YDS', grade: '5.9' });
  h.page.togglePhone(); await h.tick(3000); const f = h.frame();
  assert.equal(f.exercise, 'Warm up'); assert.equal(f.stage, 'Climb'); assert.equal(f.remainingMs, 7000);
  assert.equal(f.rep, 1); assert.equal(f.reps, 2); assert.equal(f.round, 1); assert.equal(f.rounds, 2); assert.equal(f.goal, 4);
  finishAttempt(s, 10000); await h.tick(11000); assert.equal(h.frame().stage, 'Rest'); assert.equal(h.frame().remainingMs, 29000);
  s.planManual = true; await h.tick(12000); assert.equal(h.frame().stage, 'Awaiting');
});

test('Hangboard forwards the agreed progress API including stages and paused timeline', async () => {
  let result = { stage: 'Ready', target: { name: 'Half crimp', reps: 3 }, round: 1, rounds: 2, step: 1, steps: 2, rep: 1, done: 0, goal: 12, remainingMs: 5000, elapsedMs: 0 };
  const inputs = []; const h = harness('Hangboard', (s, now) => { inputs.push(now); return result; });
  h.page.togglePhone(); await h.tick(0);
  assert.equal(h.frame().exercise, 'Half crimp'); assert.equal(h.frame().stage, 'Ready');
  assert.equal(h.frame().grade, null); assert.equal(h.frame().attempts, 0); assert.equal(h.frame().discipline, 'hangboard');
  for (const stage of ['Hang', 'Rest', 'Complete']) {
    result = { ...result, stage, elapsedMs: 1000, remainingMs: stage === 'Complete' ? 0 : 2000 };
    await h.tick(h.clock.now + 1000); assert.equal(h.frame().stage, stage); assert.equal(h.frame().remainingMs, result.remainingMs);
  }
  pauseSession(h.page.session, 4000); await h.tick(5000); assert.equal(h.frame().phase, 'paused'); assert.equal(inputs[inputs.length - 1], 4000);
});

test('closed tab and rejected or synchronous requests back off at least three seconds and recover', async () => {
  for (const kind of ['closed', 'reject', 'throw']) {
    const h = harness(); h.page.togglePhone();
    h.setTransport(() => { if (kind === 'throw') throw Error(); if (kind === 'reject') return Promise.reject(Error()); return { watching: false }; });
    await h.tick(0); assert.equal(h.calls.length, 1); assert.equal(h.page.livePhone, true);
    await h.tick(2999); assert.equal(h.calls.length, 1);
    h.setTransport(() => ({ watching: true })); await h.tick(3000); assert.equal(h.calls.length, 2);
    assert.equal(h.page.phoneStatus, 'Phone live'); assert.equal(h.maximum(), 1);
  }
});

test('one in-flight request, serialized close and late replies cannot affect the next toggle or session', async () => {
  const h = harness(); h.page.togglePhone(); let resolve;
  h.setTransport(() => new Promise(r => { resolve = r; }));
  h.clock.now = 0; const pending = h.page.updatePhone(0);
  h.clock.now = 1000; h.page.updatePhone(1000); assert.equal(h.calls.length, 1);
  h.clock.now = 2000; h.page.closePhone(); assert.equal(h.calls.length, 1);
  h.page.session = createSession('Boulder', 2000); h.page.togglePhone();
  const status = h.page.phoneStatus;
  resolve({ watching: false }); await pending; await flush();
  assert.equal(h.calls.length, 2); assert.deepEqual(Object.keys(h.frame()).sort(), ['at', 'closed', 'startedAt']);
  assert.equal(h.frame().startedAt, 0); assert.equal(h.frame().closed, true); assert.equal(h.page.phoneStatus, status);
  h.page.updatePhone(3000); assert.equal(h.calls.length, 2);
  resolve({ watching: true }); await flush();
  h.setTransport(() => ({ watching: true })); await h.tick(3000);
  assert.equal(h.frame().startedAt, 2000); assert.equal(h.page.phoneStatus, 'Phone live'); assert.equal(h.maximum(), 1);
});

test('finish, replacement, background, exit/focus loss and destruction close and turn off', async () => {
  for (const reason of ['finish', 'replace', 'background', 'focus', 'destroy', 'explicit']) {
    const h = harness(); h.page.togglePhone(); await h.tick(0);
    if (reason === 'finish') { h.page.session.phase = 'finished'; h.page.session.finishedAt = 1000; }
    if (reason === 'replace') h.page.session = createSession('Indoor', 1000);
    if (reason === 'background') h.page.session.backgroundAt = 1000;
    if (reason === 'focus') h.page.focusLost = true;
    if (reason === 'destroy') h.page.alive = false;
    if (reason === 'explicit') { h.clock.now = 1000; await h.page.closePhone(); } else await h.tick(1000);
    assert.equal(h.page.livePhone, false); assert.equal(h.frame().closed, true);
    await h.tick(5000); assert.equal(h.calls.length, 2);
  }
});

test('best-effort clear handles sync failures and opt-out without a sent snapshot sends nothing', async () => {
  const h = harness(); h.page.togglePhone(); h.page.togglePhone(); assert.equal(h.calls.length, 0);
  h.page.togglePhone(); await h.tick(0);
  h.setTransport(() => { throw Error('offline'); }); await h.page.closePhone();
  assert.equal(h.page.livePhone, false); assert.equal(h.page.phoneLiveState.request, null);
  assert.equal(h.calls.length, 2);
});


test('tab-closed backoff starts at reply arrival, not the earlier send time', async () => {
  const h = harness(); h.page.togglePhone(); let resolve;
  h.setTransport(() => new Promise(r => { resolve = r; }));
  const pending = h.page.updatePhone(0);
  h.clock.now = 2000; resolve({ watching: false }); await pending;
  await h.tick(4999); assert.equal(h.calls.length, 1);
  h.setTransport(() => ({ watching: true })); await h.tick(5000); assert.equal(h.calls.length, 2);
});

test('fast re-toggle preserves regular-frame throttle and sends close before the next snapshot', async () => {
  const h = harness(); h.page.togglePhone(); await h.tick(0);
  h.clock.now = 1; await h.page.closePhone(); h.page.togglePhone();
  await h.tick(999); assert.equal(h.calls.length, 2);
  await h.tick(1000); assert.equal(h.calls.length, 3); assert.equal(h.frame().closed, undefined);
  assert.equal(h.maximum(), 1);
});

test('bad progress input fails cleanly with backoff and does not send an incomplete frame', async () => {
  const h = harness('Hangboard', () => { throw Error('Invalid plan'); }); h.page.togglePhone();
  await h.tick(0); assert.equal(h.calls.length, 0); assert.equal(h.page.phoneStatus, 'Live data unavailable');
  await h.tick(2999); assert.equal(h.calls.length, 0);
  assert.equal(h.page.phoneLiveState.request, null);
});

test('completed climbing workout reports Complete with zero remaining time', async () => {
  const h = harness('Indoor'); const s = h.page.session;
  s.plan = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 1, restSeconds: 30 };
  s.planStartedAt = 0; startAttempt(s, 0, { system: 'YDS', grade: '5.9' }); finishAttempt(s, 1000);
  h.page.togglePhone(); await h.tick(2000);
  assert.equal(h.frame().stage, 'Complete'); assert.equal(h.frame().remainingMs, 0);
  assert.equal(h.frame().done, 1); assert.equal(h.frame().goal, 1);
});


function enableMap(h) {
  h.page.gpsEnabled = true;
  h.page.togglePhone(); h.page.toggleLiveMap();
}
function requestPin(frame, changes = {}) {
  return { startedAt: frame.startedAt, id: frame.at, kind: 'Water', name: ' Spring ', note: ' Drink here ', ...changes };
}

test('map sharing needs both explicit opt-ins, active supported mode and GPS, and never enables or persists sensors', async () => {
  for (const mode of ['Indoor', 'Hangboard']) {
    const h = harness(mode); h.page.gpsEnabled = true; h.page.togglePhone(); h.page.toggleLiveMap();
    assert.equal(h.page.liveMap, false); await h.tick(1000); assert.equal(h.frame().map, undefined);
  }
  for (const block of ['phone', 'gps', 'pause', 'finish', 'focus', 'background']) {
    const h = harness(); const p = h.page;
    if (block !== 'phone') p.togglePhone();
    p.gpsEnabled = block !== 'gps';
    if (block === 'pause') pauseSession(p.session, 0);
    if (block === 'finish') { p.session.phase = 'finished'; p.session.finishedAt = 0; }
    if (block === 'focus') p.focusLost = true;
    if (block === 'background') p.session.backgroundAt = 0;
    p.toggleLiveMap(); assert.equal(p.liveMap, false); assert.equal(p.persisted, 0);
    assert.equal(p.gpsEnabled, block !== 'gps');
  }
  for (const mode of ['Outdoor', 'Boulder']) {
    const h = harness(mode); enableMap(h); await h.tick(1000);
    assert.equal(h.page.liveMap, true); assert.deepEqual(h.frame().map.fix, { lat: 40, lon: 10 });
    assert.equal(h.frame().map.fixAt, 0); assert.equal(h.page.persisted, 0);
    assert.equal(h.page.session.liveMap, undefined); assert.equal(h.page.session.gpsEnabled, undefined);
  }
});

test('map uses accepted liveFix only, sensor timestamp and bounded valid pins; invalid map cannot block metrics', async () => {
  const h = harness(); enableMap(h); const p = h.page;
  p.position = { lat: 1, lon: 1 }; p.point = null;
  p.session.gps = { start: { lat: 41, lon: 11, secret: 'hidden' }, pins: Array.from({ length: 13 }, (_, i) => ({ lat: 40 + i / 100, lon: 10, secret: 'hidden' })) };
  await h.tick(1000); let map = h.frame().map;
  assert.equal(map.fix, null); assert.equal(map.fixAt, null); assert.equal(map.pins.length, 12);
  assert.deepEqual(map.start, { lat: 41, lon: 11 }); assert.equal(JSON.stringify(map).includes('secret'), false);
  p.point = { lat: 40, lon: 10 }; p.fixAt = 0;
  await h.tick(15000); assert.equal(h.frame().map.fixAt, 0);
  await h.tick(16000); assert.equal(h.frame().map.fix, null);
  p.session.gps = { get start() { throw Error('Broken GPS data'); } };
  await h.tick(17000); assert.equal(h.frame().mode, 'Outdoor');
  assert.deepEqual(h.frame().map, { fix: null, fixAt: null, start: null, pins: [] });
});

test('opt-in map preserves watch pin categories with at, strips unknown fields and keeps scalar privacy', async () => {
  const h = harness(); const p = h.page; enableMap(h);
  p.session.gps = { pins: [
    { lat: 40, lon: 10, at: 1000, kind: 'Water', name: ' Water ', note: '', secret: 'hidden' },
    { lat: 40, lon: 10, at: 500 },
    { lat: 40, lon: 10, at: 2001, kind: 'Water', name: 'Future', note: '' },
    { lat: 40, lon: 10, id: 1000, kind: 'Crag', name: 'Crag', note: 'Old request' }
  ] };
  await h.tick(2000);
  assert.deepEqual(h.frame().map.pins, [
    { lat: 40, lon: 10, at: 1000, kind: 'Water', name: 'Water', note: '' },
    { lat: 40, lon: 10 }, { lat: 40, lon: 10 },
    { lat: 40, lon: 10, id: 1000, kind: 'Crag', name: 'Crag', note: 'Old request' }
  ]);
  const scalar = { ...h.frame() }; delete scalar.map;
  assert.equal(JSON.stringify(scalar).includes('Water'), false);
  p.toggleLiveMap(); await h.tick(3000);
  assert.equal(h.frame().map, undefined); assert.equal(p.livePhone, true);
  assert.equal(p.persisted, 0);
});

test('watch at never deduplicates or acknowledges a phone pin request with the same timestamp', async () => {
  const h = harness(); enableMap(h);
  h.page.session.gps = { pins: [{ lat: 40, lon: 10, at: 1000, kind: 'Camp', name: 'Camp', note: '' }] };
  h.setTransport(({ frame }) => ({ watching: true, pin: requestPin(frame, { id: 1000 }) }));
  await h.tick(1000); await h.tick(2000);
  assert.equal(h.page.persisted, 1);
  assert.equal(h.page.session.gps.pins.length, 2);
  assert.equal(h.page.session.gps.pins[0].id, undefined);
  assert.equal(h.frame().map.pins[0].at, 1000);
  assert.equal(h.frame().map.pins[1].id, 1000);
});

test('pin acceptance uses the response frame point, validates trimmed details and echoes metadata through real validator', async () => {
  const h = harness(); enableMap(h); const p = h.page; p.targetPin = -1;
  let resolve; let sent;
  h.setTransport(({ frame }) => { sent = frame; return new Promise(r => { resolve = r; }); });
  h.clock.now = 1000; const pending = p.updatePhone(1000);
  p.point = { lat: 42, lon: 12 }; p.fixAt = 1100; h.clock.now = 1100;
  resolve({ watching: true, pin: requestPin(sent) }); await pending;
  assert.deepEqual(p.session.gps.pins, [{ lat: 40, lon: 10, id: 1000, kind: 'Water', name: 'Spring', note: 'Drink here' }]);
  assert.equal(p.persisted, 1); assert.equal(p.targetPin, -1);
  h.setTransport(() => ({ watching: true })); await h.tick(2000);
  const echoed = validateLiveMap(h.frame().map, 0, 2000);
  assert.deepEqual(echoed.pins, p.session.gps.pins);
  assert.equal(echoed.pins[0].id, 1000); assert.equal(echoed.pins[0].name, 'Spring');
  const scalar = { ...h.frame() }; delete scalar.map;
  assert.equal(JSON.stringify(scalar).includes('Spring'), false);
  assert.equal(Object.keys(scalar).some(key => ['pins', 'point', 'path', 'fix', 'name', 'note'].includes(key)), false);
});

test('invalid replies, future/stale ids, unknown fields and non-watching responses cannot save a pin', async () => {
  for (const change of [{ startedAt: 10 }, { id: 1001 }, { id: -1 }, { name: '' }, { name: 'bad\nname' }, { kind: 'Unknown' }, { lat: 1, lon: 2 }, { note: 'x'.repeat(101) }]) {
    const h = harness(); enableMap(h);
    h.setTransport(({ frame }) => ({ watching: true, pin: requestPin(frame, change) }));
    await h.tick(1000); assert.equal(h.page.persisted, 0); assert.equal(h.page.session.gps, undefined);
  }
  for (const watching of [false, undefined, 1, 'true']) {
    const h = harness(); enableMap(h);
    h.setTransport(({ frame }) => ({ watching, pin: requestPin(frame) }));
    await h.tick(1000); assert.equal(h.page.persisted, 0);
  }
});

test('pin id age is checked at receipt while sensor fixes retain their separate 15-second allowance', async () => {
  for (const [id, receipt, fixAt, accepted] of [[1000, 7000, 0, true], [1000, 7001, 0, false], [0, 6001, 0, false], [10000, 15000, 0, true], [10000, 15001, 0, false]]) {
    const h = harness(); enableMap(h); h.page.fixAt = fixAt;
    let resolve; let sent;
    h.setTransport(({ frame }) => { sent = frame; return new Promise(r => { resolve = r; }); });
    const at = Math.max(1000, id); h.clock.now = at; const pending = h.page.updatePhone(at);
    h.clock.now = receipt; resolve({ watching: true, pin: requestPin(sent, { id }) }); await pending;
    assert.equal(h.page.persisted, accepted ? 1 : 0, JSON.stringify({ id, receipt, fixAt }));
  }
});

test('duplicates and out-of-order pin ids consult saved slots without extra writes', async () => {
  const h = harness(); enableMap(h);
  h.setTransport(({ frame }) => ({ watching: true, pin: requestPin(frame, { id: 1000 }) }));
  await h.tick(1000); await h.tick(2000);
  assert.equal(h.page.persisted, 1); assert.equal(h.page.session.gps.pins.length, 1);
  h.setTransport(({ frame }) => ({ watching: true, pin: requestPin(frame, { id: 500 }) }));
  await h.tick(3000); assert.equal(h.page.persisted, 1);
  h.setTransport(({ frame }) => ({ watching: true, pin: requestPin(frame) }));
  await h.tick(4000); assert.equal(h.page.persisted, 2); assert.equal(h.page.session.gps.pins.length, 2);
});

test('full pin slots and failed persistence do not acknowledge an unsaved pin', async () => {
  const h = harness(); enableMap(h);
  h.page.session.gps = { start: { lat: 40, lon: 10 }, pins: Array.from({ length: 12 }, () => ({ lat: 40, lon: 10 })) };
  h.setTransport(({ frame }) => ({ watching: true, pin: requestPin(frame) })); await h.tick(1000);
  assert.equal(h.page.persisted, 0); assert.equal(h.page.phoneStatus, '12 pins saved');
  for (const existing of [false, true]) {
    const failed = harness(); enableMap(failed);
    if (existing) failed.page.session.gps = { pins: [] };
    const before = JSON.stringify(failed.page.session.gps);
    failed.page.persistError = true;
    failed.setTransport(({ frame }) => ({ watching: true, pin: requestPin(frame, { id: 1000 }) }));
    await failed.tick(1000); assert.equal(JSON.stringify(failed.page.session.gps), before);
    failed.page.persistError = false; await failed.tick(2000);
    assert.equal(failed.page.session.gps.pins[0].id, 1000); assert.equal(failed.page.persisted, 2);
  }
});

test('disabling live map invalidates a pending reply and serializes close while retaining scalar sharing', async () => {
  const h = harness(); enableMap(h); let resolve; let sent;
  h.setTransport(({ frame }) => { sent = frame; return new Promise(r => { resolve = r; }); });
  h.clock.now = 1000; const pending = h.page.updatePhone(1000); const original = sent;
  h.page.toggleLiveMap(); assert.equal(h.page.liveMap, false); assert.equal(h.page.livePhone, true);
  resolve({ watching: true, pin: requestPin(original) }); await pending; await flush();
  assert.equal(h.page.persisted, 0); assert.equal(h.frame().closed, true);
  resolve({ watching: true }); await flush();
  h.setTransport(() => ({ watching: true })); await h.tick(2000);
  assert.equal(h.frame().map, undefined); assert.equal(h.frame().closed, undefined); assert.equal(h.maximum(), 1);
});

test('actual opt-outs, pause, session replacement, background and focus loss reject pending pin replies', async () => {
  for (const reason of ['map', 'gps', 'phone', 'paused', 'resumed', 'session', 'background', 'focus', 'destroy', 'fix']) {
    const h = harness(); enableMap(h); let resolve; let frame;
    h.setTransport(request => { frame = request.frame; return new Promise(r => { resolve = r; }); });
    h.clock.now = 1000; const pending = h.page.updatePhone(1000);
    if (reason === 'map') h.page.liveMap = false;
    if (reason === 'gps') h.page.gpsEnabled = false;
    if (reason === 'phone') h.page.livePhone = false;
    if (reason === 'paused') pauseSession(h.page.session, 1100);
    if (reason === 'resumed') { pauseSession(h.page.session, 1100); resumeSession(h.page.session, 1200); }
    if (reason === 'session') h.page.session = createSession('Outdoor', 1000);
    if (reason === 'background') h.page.session.backgroundAt = 1100;
    if (reason === 'focus') h.page.focusLost = true;
    if (reason === 'destroy') h.page.alive = false;
    if (reason === 'fix') h.page.point = null;
    h.clock.now = 1300; resolve({ watching: true, pin: requestPin(frame) }); await pending;
    assert.equal(h.page.persisted, 0, reason);
  }
});

test('map opt-in retains pacing/backoff, clears on close and automatically drops on GPS off or pause', async () => {
  const h = harness(); h.page.togglePhone();
  h.setTransport(() => ({ watching: false })); await h.tick(0);
  h.page.gpsEnabled = true; h.page.toggleLiveMap();
  await h.tick(2999); assert.equal(h.calls.length, 1);
  h.setTransport(() => ({ watching: true })); await h.tick(3000); assert.ok(h.frame().map);
  h.page.gpsEnabled = false; await h.tick(4000);
  assert.equal(h.page.livePhone, true); assert.equal(h.page.liveMap, false); assert.equal(h.frame().closed, true);
  await flush(); await h.tick(5000); assert.equal(h.frame().map, undefined);
  h.page.gpsEnabled = true; h.page.toggleLiveMap(); pauseSession(h.page.session, 5100);
  await h.tick(6000); assert.equal(h.page.liveMap, false); assert.equal(h.page.livePhone, true);
  await flush(); await h.tick(7000); assert.equal(h.frame().phase, 'paused'); assert.equal(h.frame().map, undefined);
  await h.page.closePhone(); assert.equal(h.page.liveMap, false); assert.equal(h.page.livePhone, false);
});


function cachedCourse(h, now = 1000, { mode = 'approach', reverse = false, limited = false } = {}) {
  const p = h.page;
  const path = Array.from({ length: 60 }, (_, i) => [10 + i * 0.0002, 40, 100 + i * 2]);
  Object.assign(p, courseTracking);
  p.mapArea = { name: 'Private course name', approach: path,
    waypoints: [{ index: 6, name: ' Water stop ', alert: false }],
    places: [{ name: 'Private place' }], lines: [[[9, 39], [10, 40]]] };
  p.mapFollowing = mode;
  p.mapReverse = reverse;
  setPhase(p.session, 'approach', 0);
  if (mode === 'return') p.mapReturnPath = path.slice().reverse();
  const travel = mode === 'return' ? p.mapReturnPath : reverse ? path.slice().reverse() : path;
  p.point = { lon: (travel[2][0] + travel[3][0]) / 2, lat: 40 };
  p.fixAt = now;
  const source = mode === 'return' ? { ...p.session, returnPath: p.mapReturnPath, returnLimited: limited } : p.session;
  const model = navigation(source, p.mapArea, p.point, mode, 0, { reverseApproach: reverse, join: true });
  p.mapCourseCache = { model };
  p.courseReading(model, now);
  p.readCourseModel = () => assert.fail('sender must not navigate or project again');
  return model;
}

test('course sharing is a separate ephemeral opt-in and projects only bounded cached navigation fields', async () => {
  const h = harness(); enableMap(h);
  const p = h.page, model = cachedCourse(h);
  await h.tick(1000);
  assert.equal(h.frame().map.course, undefined);
  p.toggleLiveCourse();
  assert.equal(p.liveCourse, true);
  p.courseReadingAt = 2000;
  const original = JSON.stringify(model), session = JSON.stringify(p.session);
  await h.tick(2000);
  const course = h.frame().map.course;
  assert.ok(course);
  assert.deepEqual(Object.keys(course).sort(), 'direction limited path target more offTrackMetres remaining progress arrived waypoint hill'.split(' ').sort());
  assert.equal(course.direction, 'forward');
  assert.equal(course.limited, false);
  assert.equal(course.path.length, 40);
  assert.deepEqual(course.path, model.path.slice(model.cursor - 1, model.cursor - 1 + 40).map(point => point.slice(0, 2)));
  assert.equal(course.target, 1);
  assert.equal(course.more, true);
  assert.equal(course.remaining, model.remaining);
  assert.equal(course.progress, model.climbProgress);
  assert.deepEqual(course.waypoint, { name: 'Water stop', metres: model.nextWaypoint.metres, ascent: model.nextWaypoint.ascent, at: false });
  assert.ok(p.mapHill);
  assert.deepEqual(course.hill, { number: p.mapHill.index + 1, grade: p.mapHill.grade, average: p.mapHill.hill.grade,
    remaining: p.mapHill.remaining, change: p.mapHill.change, percent: p.mapHill.percent });
  assert.equal(JSON.stringify(model), original);
  assert.equal(JSON.stringify(p.session), session);
  assert.equal(JSON.stringify(course).includes('Private'), false);
  assert.equal(course.path.every(point => point.length === 2), true);
  assert.equal(p.persisted, 0);
  assert.equal(p.session.liveCourse, undefined);
});

test('course gates reject stale readings, stale GPS, manual previews and mismatched ownership while preserving base map', async () => {
  const bad = [p => { p.courseReadingAt = -1501; }, p => { p.courseReadingAt = 1001; },
    p => { p.mapManualFix = 'selected'; }, p => { p.mapFollowing = 'track'; },
    p => { p.courseState.sessionId = 1; }, p => { p.courseState.direction = 'return'; },
    p => { p.courseState.hillOwner = p.mapArea.approach.slice(); }, p => { p.courseState.hillReverse = true; },
    p => { p.mapCourseCache.model.fix = { lat: 41, lon: 10 }; }, p => { p.mapCourseCache.model.mode = 'return'; },
    p => { p.mapCourseCache = null; }, p => { p.courseState = null; }, p => { p.backgroundRequest = true; }];
  for (const change of bad) {
    const h = harness(); enableMap(h); cachedCourse(h); h.page.toggleLiveCourse(); change(h.page);
    await h.tick(1000);
    assert.equal(h.frame().map.course, undefined);
    assert.ok(h.frame().map.fix);
    assert.equal(h.frame().mode, 'Outdoor');
  }
  const stale = harness(); enableMap(stale); cachedCourse(stale); stale.page.toggleLiveCourse();
  stale.page.courseReadingAt = 6001;
  await stale.tick(6001);
  assert.ok(stale.frame().map.fix, 'legacy map still allows a valid 5001ms-old fix');
  assert.equal(stale.frame().map.course, undefined);
  const h = harness(); enableMap(h); cachedCourse(h, 0); h.page.toggleLiveCourse();
  h.page.courseReadingAt = 2500;
  await h.tick(5000);
  assert.ok(h.frame().map.course, 'exact 2500ms reading and 5000ms GPS ages are allowed');
});

test('reverse approach and limited continuous return retain actual travel order without waypoint or hill fabrication', async () => {
  for (const options of [{ reverse: true }, { mode: 'return', limited: true }]) {
    const h = harness(); enableMap(h);
    const model = cachedCourse(h, 1000, options);
    h.page.toggleLiveCourse(); await h.tick(1000);
    const course = h.frame().map.course;
    assert.equal(course.direction, options.mode || 'reverse');
    assert.equal(course.limited, options.limited === true);
    assert.deepEqual(course.path[0], model.path[model.cursor - 1].slice(0, 2));
    assert.ok(course.path[0][0] > course.path[1][0]);
    assert.ok(course.hill.average < 0);
    assert.ok(course.hill.change <= 0);
    if (options.mode === 'return') assert.equal(course.waypoint, null);
  }
  const boulder = harness('Boulder'); enableMap(boulder); cachedCourse(boulder); boulder.page.toggleLiveCourse();
  boulder.page.mapHill = { index: 0, hill: { grade: 12 }, grade: 12, remaining: 50, change: 6, percent: 10 };
  await boulder.tick(1000);
  assert.ok(boulder.frame().map.course);
  assert.equal(boulder.frame().map.course.hill, null);
});

test('off-course and arrival course frames follow actual navigation progress and waypoint measurements', async () => {
  const h = harness(); enableMap(h); cachedCourse(h); const p = h.page;
  p.point = { lon: 10.0005, lat: 40.001 };
  p.mapCourseCache.model = navigation(p.session, p.mapArea, p.point, 'approach', 0, { join: true });
  p.courseReading(p.mapCourseCache.model, 1001); p.fixAt = 1001;
  p.toggleLiveCourse(); await h.tick(1001);
  let course = h.frame().map.course;
  assert.ok(course.offTrackMetres > 20);
  assert.deepEqual([course.remaining, course.progress, course.waypoint, course.hill, course.arrived], [null, null, null, null, false]);
  p.point = { lon: p.mapArea.approach[6][0], lat: 40 }; p.fixAt = 2001;
  p.mapCourseCache.model = navigation(p.session, p.mapArea, p.point, 'approach', 0, { join: true });
  p.courseReading(p.mapCourseCache.model, 2001); await h.tick(2001);
  course = h.frame().map.course;
  assert.equal(course.waypoint.at, true);
  assert.equal(course.waypoint.metres, 0);
  p.point = { lon: p.mapArea.approach.at(-1)[0], lat: 40 }; p.fixAt = 3001;
  p.mapCourseCache.model = navigation(p.session, p.mapArea, p.point, 'approach', 59, { join: true });
  p.courseReading(p.mapCourseCache.model, 3001); await h.tick(3001);
  course = h.frame().map.course;
  assert.equal(course.arrived, true);
  assert.equal(course.progress, 1);
  assert.equal(course.path.length, 2);
  assert.equal(course.more, false);
});

test('invalid optional course preserves valid base map metrics and pin acknowledgments', async () => {
  for (const corrupt of [p => { p.mapHill.hill.grade = 0; }, p => { p.mapCourseCache.model.remaining = NaN; },
    p => { p.mapCourseCache.model.path[p.mapCourseCache.model.cursor][0] = 181; },
    p => { Object.defineProperty(p.mapCourseCache.model, 'remaining', { get() { throw Error('Invalid cache'); } }); }]) {
    const h = harness(); enableMap(h); cachedCourse(h); h.page.toggleLiveCourse(); corrupt(h.page);
    h.setTransport(({ frame }) => ({ watching: true, pin: requestPin(frame) }));
    await h.tick(1000);
    assert.equal(h.frame().map.course, undefined);
    assert.deepEqual(h.frame().map.fix, h.page.point);
    assert.equal(h.frame().heartRate, 120);
    assert.equal(h.page.persisted, 1);
    await h.tick(2000);
    assert.equal(h.frame().map.pins[0].id, 1000);
  }
});

test('course opt-out schedules a prompt map-only update without breaking 1Hz or single request rules', async () => {
  const h = harness(); enableMap(h); cachedCourse(h); h.page.toggleLiveCourse();
  h.setTransport(() => ({ watching: false })); await h.tick(1000);
  assert.ok(h.frame().map.course);
  h.clock.now = 1001; h.page.toggleLiveCourse();
  assert.equal(h.page.liveCourse, false);
  await h.tick(1999); assert.equal(h.calls.length, 1);
  h.setTransport(() => ({ watching: true })); await h.tick(2000);
  assert.equal(h.calls.length, 2);
  assert.equal(h.frame().map.course, undefined);
  assert.ok(h.frame().map.fix);
  assert.equal(h.maximum(), 1);
});

test('pending responses cannot restore disabled course and still preserve valid pin acknowledgments', async () => {
  const h = harness(); enableMap(h); cachedCourse(h); h.page.toggleLiveCourse();
  let resolve, sent;
  h.setTransport(({ frame }) => { sent = frame; return new Promise(r => { resolve = r; }); });
  h.clock.now = 1000; const pending = h.page.updatePhone(1000);
  assert.ok(sent.map.course);
  h.page.toggleLiveCourse();
  resolve({ watching: true, pin: requestPin(sent), course: sent.map.course }); await pending;
  assert.equal(h.page.liveCourse, false);
  assert.equal(h.page.persisted, 1);
  h.setTransport(() => ({ watching: true })); await h.tick(2000);
  assert.equal(h.frame().map.course, undefined);
  assert.equal(h.maximum(), 1);
});

test('course consent stops with Live map, pause, GPS, focus, background, session change and close', async () => {
  const none = harness(); none.page.toggleLiveCourse(); assert.equal(none.page.liveCourse, false);
  for (const stop of [p => p.toggleLiveMap(), p => p.closePhone(), p => { p.liveMap = false; },
    p => pauseSession(p.session, 1500), p => { p.gpsEnabled = false; }, p => { p.focusLost = true; },
    p => { p.session.backgroundAt = 1500; }, p => { p.session = createSession('Outdoor', 1500); }]) {
    const h = harness(); enableMap(h); cachedCourse(h); h.page.toggleLiveCourse(); await h.tick(1000);
    stop(h.page); await h.tick(2000);
    assert.equal(h.page.liveCourse, false);
    assert.equal(h.page.persisted, 0);
  }
  const h = harness(); enableMap(h); cachedCourse(h); h.page.toggleLiveCourse(); h.page.toggleLiveMap(); h.page.toggleLiveMap();
  assert.equal(h.page.liveCourse, false, 'reopening Live map never restores course consent');
});


test('normal course and base frames validate once, with base validation retried only after optional course rejection', async () => {
  for (const option of ['course', 'base', 'stale', 'invalid']) {
    let validations = 0;
    const h = harness('Outdoor', () => null, (...args) => { validations++; return validateLiveMap(...args); });
    enableMap(h); cachedCourse(h);
    if (option !== 'base') h.page.toggleLiveCourse();
    if (option === 'stale') h.page.courseReadingAt = -2000;
    if (option === 'invalid') h.page.mapHill.hill.grade = 0;
    await h.tick(1000);
    assert.equal(validations, option === 'invalid' ? 2 : 1, option);
    assert.equal(Boolean(h.frame().map.course), option === 'course');
    assert.deepEqual(h.frame().map.fix, h.page.point);
  }
});
