import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getTotals, createSession, startAttempt, recordSample, finishAttempt, pauseSession, resumeSession } from '../common/session.js';
import { planProgress } from '../common/watch.js';
const source = readFileSync(new URL('../common/live.js', import.meta.url), 'utf8');
const keys = 'startedAt at mode phase elapsedMs phaseMs heartRate altitude grade discipline attempts pitches sends falls ascentM partial exercise stage remainingMs round rounds step steps rep reps done goal'.split(' ').sort();
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
function harness(mode = 'Outdoor', progress = () => null) {
  const clock = { now: 0 }; const calls = [];
  const mixin = new Function('getTotals', 'planProgress', 'hangProgress', 'Date',
    source.replace(/^import .*;\n/gm, '').replace('export const liveViews', 'const liveViews') + '\nreturn liveViews;')(
      getTotals, planProgress, progress, { now: () => clock.now });
  const session = createSession(mode === 'Hangboard' ? 'Outdoor' : mode, 0);
  if (mode === 'Hangboard') { session.mode = mode; session.discipline = 'hangboard'; }
  let transport = () => ({ watching: true }); let active = 0; let maximum = 0;
  const page = Object.assign({}, mixin, {
    alive: true, session, hr: 120, hrAt: 0, lastAltitude: 100, altAt: 0, renders: 0,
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
