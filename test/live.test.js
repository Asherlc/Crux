import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getTotals, createSession, startAttempt, recordSample, finishAttempt, pauseSession, resumeSession } from '../common/session.js';
import { planProgress } from '../common/watch.js';
import { addPin, freshFix } from '../common/watch-gps.js';
import { validFix } from '../common/outdoor.js';
import { validateLiveMap, validatePinRequest, validatePinDetails } from '../common/live-map.js';
const source = readFileSync(new URL('../common/live.js', import.meta.url), 'utf8');
const keys = 'startedAt at mode phase elapsedMs phaseMs heartRate altitude grade discipline attempts pitches sends falls ascentM partial exercise stage remainingMs round rounds step steps rep reps done goal'.split(' ').sort();
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
function harness(mode = 'Outdoor', progress = () => null) {
  const clock = { now: 0 }; const calls = [];
  const mixin = new Function('getTotals', 'planProgress', 'hangProgress', 'Date', 'addPin', 'freshFix', 'validFix', 'validateLiveMap', 'validatePinRequest', 'validatePinDetails',
    source.replace(/^import .*;\n/gm, '').replace('export const liveViews', 'const liveViews') + '\nreturn liveViews;')(
      getTotals, planProgress, progress, { now: () => clock.now }, addPin, freshFix, validFix, validateLiveMap, validatePinRequest, validatePinDetails);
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
