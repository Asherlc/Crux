import test from 'node:test';
import assert from 'node:assert/strict';
import { pauseViews, pausedCopy } from '../common/pause-view.js';
import { createSession, startAttempt, finishAttempt, pauseSession, resumeSession, recordSample, recordTrace, getTotals } from '../common/session.js';
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
function paused() {
  const s = createSession('Outdoor', 1000);
  startAttempt(s, 2000, { system: 'YDS', grade: '5.9' });
  recordSample(s, { heartRate: 150, altitude: 100 }); recordSample(s, { heartRate: 140, altitude: 110, fallM: 2 });
  recordTrace(s, 5000, { heartRate: 140, altitude: 110, point: { lat: 40, lon: 10 } });
  recordTrace(s, 10000, { heartRate: 145, altitude: 110, point: { lat: 40.0005, lon: 10 } });
  finishAttempt(s, 15000, { style: 'Redpoint' }); s.attempts[0].routeName = 'Ridge';
  startAttempt(s, 20000, { system: 'YDS', grade: '5.10a', pitchCount: 2 });
  recordSample(s, { heartRate: 130, altitude: 200 }); recordSample(s, { heartRate: 125, altitude: 205 });
  s.current.routeName = 'Next pitch'; s.current.point = { lat: 40.001, lon: 10 };
  s.gps = { start: { lat: 40, lon: 10, at: 5000 }, pins: [{ lat: 40.001, lon: 10, at: 10000, name: 'Water', kind: 'Water' }] };
  s.traceInterval = 10; s.hrZones = { range: [90, 110, 130, 150, 170, 190], ms: [1000, 2000, 3000, 0, 0] };
  s.hrCoverageMs = 6000; s.calorieDelta = 12;
  pauseSession(s, 30000); return s;
}
function harness(session = paused()) {
  const calls = [], snapshots = [], text = [], buttons = [], errors = {};
  let respond = () => ({ saved: true });
  const p = Object.assign({}, pauseViews, { session, alive: true, view: 'breaks', isWorkout: false, gpsEnabled: false,
    livePhone: false, liveMap: false, persisted: 0, later: 0, renders: 0,
    foreground() { return !this.focusLost; },
    show(view) { this.view = view; this.render(); },
    render() { this.renders++; text.length = 0; buttons.length = 0; if (this.view === 'breaks') this.pauseView(); },
    text(value, y, size = 26) { text.push({ value, y, size }); },
    button(label, y, action, primary, x = 78, w = 324) {
      const vertical = Math.max(Math.abs(y - 240), Math.abs(y + 52 - 240));
      const half = Math.sqrt(Math.max(0, 240 * 240 - vertical * vertical)) - 3;
      x = Math.max(x, Math.ceil(240 - half)); w = Math.min(w, Math.floor(240 + half) - x);
      buttons.push({ label, y, action, primary, x, w });
    },
    persist() {
      this.persisted++; if (errors.persist) throw Error('Save failed');
      snapshots.push(JSON.parse(JSON.stringify(this.session)));
      this.sendPause(); // Page calls only after successful saveCurrent.
    },
    request(request, options) { calls.push({ request, options }); return respond(request); },
    takeBreak() { this.later++; }
  });
  const click = label => { const button = buttons.find(value => value.label === label); assert.ok(button, label); return button.action(); };
  p.render();
  return { p, session, calls, snapshots, text, buttons, errors, click, respond(fn) { respond = fn; } };
}

test('sharing is off by default and confirmation explains retained stats/GPS before enabling', async () => {
  const h = harness(); await h.p.sendPause(); assert.equal(h.calls.length, 0); assert.equal(h.p.pauseTransfer, undefined);
  h.click('Share pauses: Off'); assert.equal(h.session.pauseSync, undefined); assert.equal(h.p.persisted, 0);
  const explanation = h.text.map(line => line.value).join(' ');
  for (const phrase of ['Stats + GPS', 'including pins', 'paired phone', 'after resume', 'finished sync', 'replacement', 'Logbook Clear', 'Separate from Live phone']) assert.ok(explanation.includes(phrase), phrase);
  h.respond(() => { assert.equal(h.snapshots.at(-1).pauseSync, true); return { saved: true }; });
  h.click('Enable sharing'); await flush();
  assert.equal(h.session.pauseSync, true); assert.equal(h.calls.length, 1); assert.equal(h.p.pauseNotice, 'Pause saved on phone');
  assert.equal(h.p.gpsEnabled, false); assert.equal(h.p.livePhone, false); assert.equal(h.p.liveMap, false);
});

test('pure compact copy preserves all pause statistics and thinned trace spacing while excluding private notes/media', () => {
  const s = paused(); s.notes = 'PRIVATE'; s.audio = 'PRIVATE'; s.pressure = { notes: 'PRIVATE' };
  s.recovery = { samples: 'PRIVATE' }; s.descentCuts = ['PRIVATE']; s.selectedRoute = { note: 'PRIVATE' };
  s.attempts[0].beta = 'PRIVATE'; s.attempts[0].audio = 'PRIVATE'; s.current.note = 'PRIVATE';
  s.current.point.note = 'PRIVATE'; s.phaseStats.climb.note = 'PRIVATE'; s.durations.note = 'PRIVATE';
  s.gps.start.note = 'PRIVATE'; s.gps.pins[0].note = 'PRIVATE'; s.gps.note = 'PRIVATE';
  s.trace[0].push('PRIVATE'); s.hrZones.note = 'PRIVATE'; s.pauseSync = true;
  const result = pausedCopy(s);
  assert.equal(JSON.stringify(result).includes('PRIVATE'), false);
  for (const key of ['pauseSync', 'notes', 'audio', 'pressure', 'recovery', 'descentCuts', 'gpsEnabled']) assert.equal(result[key], undefined);
  assert.equal(result.traceInterval, 10); assert.equal(result.attempts[0].routeName, 'Ridge'); assert.equal(result.current.routeName, 'Next pitch');
  assert.deepEqual(result.hrZones, { range: s.hrZones.range, ms: s.hrZones.ms });
  assert.equal(result.hrCoverageMs, 6000); assert.equal(result.calorieDelta, 12);
  assert.deepEqual(result.gps.pins[0], { lat: 40.001, lon: 10, at: 10000, name: 'Water', kind: 'Water' });
  assert.equal(result.trace[0].length, 5); assert.deepEqual(getTotals(result, 30000), getTotals(s, 30000));
  result.current.falls = 99; result.gps.pins[0].lat = 1; result.hrZones.range[0] = 1; result.trace[0][0] = 999;
  assert.equal(s.current.falls, 0); assert.equal(s.gps.pins[0].lat, 40.001); assert.equal(s.hrZones.range[0], 90); assert.notEqual(s.trace[0][0], 999);
});

test('in-flight payload is detached and each pause gets one automatic attempt with manual retry only', async () => {
  const h = harness(); h.session.pauseSync = true; let resolve;
  h.respond(() => new Promise(r => { resolve = r; }));
  const pending = h.p.sendPause(); await h.p.sendPause(); await h.p.sendPause(true);
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].request.method, 'climbPaused'); assert.deepEqual(h.calls[0].options, { timeout: 8000 });
  const payload = h.calls[0].request.session; h.session.current.falls = 9; h.session.gps.pins[0].lat = 1;
  assert.equal(payload.current.falls, 0); assert.equal(payload.gps.pins[0].lat, 40.001);
  resolve({ saved: false }); await pending; assert.equal(h.p.pauseNotice, 'Offline · tap Retry');
  await h.p.sendPause(); assert.equal(h.calls.length, 1);
  h.respond(() => ({ saved: true })); await h.click('Retry phone sync');
  assert.equal(h.calls.length, 2); assert.equal(h.p.pauseNotice, 'Pause saved on phone');
  await h.p.sendPause(); assert.equal(h.calls.length, 2);
});

test('synchronous errors, rejected requests and invalid acknowledgements settle without automatic retry', async () => {
  for (const response of [() => { throw Error('Offline'); }, () => Promise.reject(Error('Offline')), () => undefined, () => ({ saved: 1 })]) {
    const h = harness(); h.session.pauseSync = true; h.respond(response);
    await h.p.sendPause(); assert.equal(h.p.pauseTransfer.busy, false); assert.equal(h.p.pauseNotice, 'Offline · tap Retry');
    await h.p.sendPause(); assert.equal(h.calls.length, 1);
    h.respond(() => ({ saved: true })); await h.p.sendPause(true); assert.equal(h.calls.length, 2);
  }
});

test('resuming via persist clears stale notices and the next pause rejects an old completion', async () => {
  const h = harness(); h.session.pauseSync = true; const replies = [];
  h.respond(() => new Promise(resolve => replies.push(resolve)));
  const first = h.p.sendPause(); resumeSession(h.session, 31000); h.p.persist();
  assert.equal(h.p.pauseNotice, ''); assert.equal(h.p.pauseTransfer.cancelled, true); assert.equal(h.calls.length, 1);
  pauseSession(h.session, 32000); const second = h.p.sendPause(); assert.equal(h.calls.length, 2);
  replies[0]({ saved: true }); await first;
  assert.equal(h.p.pauseNotice, 'Sending pause…'); assert.equal(h.p.pauseTransfer.busy, true);
  replies[1]({ saved: true }); await second; assert.equal(h.p.pauseNotice, 'Pause saved on phone');
});

test('replacement, finish, close, opt-out, focus and destruction guard all late replies and errors', async () => {
  for (const change of ['replace', 'finish', 'close', 'off', 'focus', 'destroy']) {
    for (const reject of [false, true]) {
      const h = harness(); h.session.pauseSync = true; let resolve, fail;
      h.respond(() => new Promise((r, e) => { resolve = r; fail = e; }));
      const pending = h.p.sendPause();
      if (change === 'replace') h.p.session = paused();
      if (change === 'finish') { h.session.phase = 'finished'; h.session.finishedAt = 33000; }
      if (change === 'close') h.p.closePause();
      if (change === 'off') h.session.pauseSync = false;
      if (change === 'focus') h.p.focusLost = true;
      if (change === 'destroy') h.p.alive = false;
      const before = h.p.pauseNotice;
      if (reject) fail(Error('Late')); else resolve({ saved: true }); await pending;
      assert.equal(h.p.pauseNotice, before, change); assert.equal(h.calls.length, 1);
    }
  }
});

test('close/focus reopen permits a fresh attempt for the retained pause and stops stale state updates', async () => {
  const h = harness(); h.session.pauseSync = true; await h.p.sendPause();
  h.p.focusLost = true; h.p.closePause(); await h.p.sendPause(); assert.equal(h.calls.length, 1);
  h.p.focusLost = false; await h.p.sendPause(); assert.equal(h.calls.length, 2);
  assert.equal(h.session.pauseSync, true);
});

test('opt-out persists future sharing off without clearing the phone snapshot, and preference failures roll back', async () => {
  const h = harness(); h.session.pauseSync = true; h.p.render(); await h.p.sendPause();
  h.click('Share pauses: On'); await flush(); assert.equal(h.session.pauseSync, false); assert.equal(h.snapshots.at(-1).pauseSync, false);
  assert.equal(h.calls.length, 1); assert.ok(h.text.some(line => line.value === 'Clear old copies in Logbook'));
  const failed = harness(); failed.errors.persist = true; failed.click('Share pauses: Off'); failed.click('Enable sharing'); await flush();
  assert.equal(failed.session.pauseSync, undefined); assert.equal(failed.calls.length, 0); assert.equal(failed.p.pauseNotice, 'Could not save preference');
  failed.session.pauseSync = true; failed.p.render(); failed.click('Share pauses: On'); assert.equal(failed.session.pauseSync, true);
});

test('active opt-in waits for the actual pause and consent callbacks cannot enable a replacement session', async () => {
  const h = harness(); resumeSession(h.session, 31000); h.p.render();
  h.click('Share pauses: Off'); h.click('Enable sharing'); await flush();
  assert.equal(h.session.phase, 'climb'); assert.equal(h.calls.length, 0);
  pauseSession(h.session, 32000); h.p.persist(); await flush(); assert.equal(h.calls.length, 1);
  const stale = harness(); stale.click('Share pauses: Off'); const enable = stale.buttons.find(button => button.label === 'Enable sharing').action;
  stale.p.session = paused(); enable(); assert.equal(stale.p.session.pauseSync, undefined); assert.equal(stale.p.persisted, 0);
});

test('Resume later is offered only for standalone paused Outdoor, invokes the page hook and explains recovery', () => {
  const h = harness(); assert.ok(h.text.some(line => line.value.includes('Ends HR recovery')));
  h.click('Resume later'); assert.equal(h.p.later, 1); assert.equal(h.session.phase, 'paused');
  h.click('Back'); assert.equal(h.p.view, 'menu');
  const extension = harness(); extension.p.isWorkout = true; extension.p.render();
  assert.equal(extension.buttons.some(button => button.label === 'Resume later'), false);
  assert.ok(extension.text.some(line => line.value === 'Native log runs separately'));
  const active = harness(); resumeSession(active.session, 31000); active.p.render();
  assert.equal(active.buttons.some(button => button.label === 'Resume later'), false);
});

test('non-Outdoor, active, opted-out and nonforeground sessions never send', async () => {
  for (const change of ['Indoor', 'Boulder', 'Hangboard', 'active', 'off', 'focus', 'dead', 'finished']) {
    const h = harness(); h.session.pauseSync = true;
    if (['Indoor', 'Boulder', 'Hangboard'].includes(change)) h.session.mode = change;
    if (change === 'active') resumeSession(h.session, 31000);
    if (change === 'off') h.session.pauseSync = false;
    if (change === 'focus') h.p.focusLost = true;
    if (change === 'dead') h.p.alive = false;
    if (change === 'finished') { h.session.phase = 'finished'; h.session.finishedAt = 31000; }
    await h.p.sendPause(true); assert.equal(h.calls.length, 0, change);
  }
});

test('round 480 layouts keep Back comfortably wide, fit buttons and do not overlap adjacent copy', () => {
  for (const workout of [false, true]) {
    const h = harness(); h.session.pauseSync = true; h.p.isWorkout = workout; h.p.render();
    const back = h.buttons.find(button => button.label === 'Back'); assert.ok(back.y <= 388); assert.ok(back.w >= 200);
    assert.ok(h.buttons.every(button => button.y + 52 <= 448 && button.w >= 200));
    for (const line of h.text) for (const button of h.buttons) assert.ok(line.y + line.size + 14 <= button.y || line.y >= button.y + 52);
  }
  const h = harness(); h.click('Share pauses: Off');
  assert.ok(h.buttons.every(button => button.y + 52 <= 448 && button.w >= 200));
});


test('focus reopen cannot overlap a cancelled same-pause flight, and permits retry after it settles', async () => {
  const h = harness(); h.session.pauseSync = true; let resolve;
  h.respond(() => new Promise(r => { resolve = r; }));
  const pending = h.p.sendPause();
  h.p.focusLost = true; h.p.closePause();
  h.p.focusLost = false; h.p.render();
  await h.p.sendPause(); await h.p.sendPause(true); assert.equal(h.calls.length, 1);
  assert.ok(h.buttons.some(button => button.label === 'Sending…'));
  const renders = h.p.renders;
  resolve({ saved: true }); await pending;
  assert.equal(h.p.pauseTransfer, null); assert.equal(h.p.pauseNotice, '');
  assert.equal(h.p.renders, renders + 1);
  assert.ok(h.buttons.some(button => button.label === 'Retry phone sync'));
  assert.equal(h.buttons.some(button => button.label === 'Sending…' || button.label === 'Send again'), false);
  await flush(); assert.equal(h.calls.length, 1);
  h.respond(() => ({ saved: true })); await h.p.sendPause(); assert.equal(h.calls.length, 2);
});


test('Off copy never claims a retained pause and successful acknowledgements alone offer Send again', async () => {
  const h = harness();
  assert.ok(h.text.some(line => line.value === 'No new pauses will be sent'));
  assert.ok(h.text.some(line => line.value === 'Clear old copies in Logbook'));
  assert.equal(h.text.some(line => line.value.includes('Phone keeps')), false);
  h.session.pauseSync = true; h.p.render();
  assert.ok(h.text.some(line => line.value === 'Sends stats and recorded GPS'));
  assert.ok(h.text.some(line => line.value === 'Clear in phone Logbook'));
  assert.ok(h.buttons.some(button => button.label === 'Retry phone sync'));
  h.respond(() => ({ saved: false })); await h.p.sendPause();
  assert.equal(h.p.pauseNotice, 'Offline · tap Retry'); assert.ok(h.buttons.some(button => button.label === 'Retry phone sync'));
  assert.equal(h.buttons.some(button => button.label === 'Send again'), false);
  h.respond(() => ({ saved: true })); await h.p.sendPause(true);
  assert.ok(h.buttons.some(button => button.label === 'Send again'));
  assert.equal(h.p.pauseNotice, 'Pause saved on phone');
  assert.equal(h.calls.length, 2); h.p.render(); assert.equal(h.calls.length, 2);
  h.click('Share pauses: On');
  assert.ok(h.text.some(line => line.value === 'No new pauses will be sent'));
  assert.equal(h.text.some(line => line.value === 'Pause saved on phone'), false);
  assert.equal(h.buttons.some(button => button.label === 'Send again'), false);
});


test('paused trace source projection preserves aligned labels and drops identities without mutation', () => {
  const s = paused();
  s.traceHrSources = ['strap', 'watch', 'PRIVATE'];
  const original = JSON.stringify(s);
  const result = pausedCopy(s);
  assert.deepEqual(result.traceHrSources, ['strap', 'watch']);
  assert.equal(result.traceHrSources.length, result.trace.length);
  assert.equal(result.traceHrSources.length, result.tracePhases.length);
  assert.equal(JSON.stringify(s), original);
  result.traceHrSources[0] = null;
  assert.equal(s.traceHrSources[0], 'strap');
  s.trace[0][1] = null;
  assert.deepEqual(pausedCopy(s).traceHrSources, [null, 'watch']);
  s.traceHrSources = [{ address: 'PRIVATE', name: 'PRIVATE' }, 'watch'];
  assert.deepEqual(pausedCopy(s).traceHrSources, [null, 'watch']);
  s.traceHrSources = [{ address: 'PRIVATE', name: 'PRIVATE' }];
  assert.deepEqual(pausedCopy(s).traceHrSources, [null, null]);
  assert.ok(!JSON.stringify(pausedCopy(s)).includes('PRIVATE'));
  for (const sources of [undefined, null, 'PRIVATE', { address: 'PRIVATE' }]) {
    s.traceHrSources = sources;
    assert.equal(pausedCopy(s).traceHrSources, undefined);
  }
  s.traceHrSources = ['watch'];
  s.trace = [null, [0, 0, null, null, null]];
  assert.deepEqual(pausedCopy(s).traceHrSources, [null, null]);
  delete s.trace;
  assert.equal(pausedCopy(s).traceHrSources, undefined);
});
