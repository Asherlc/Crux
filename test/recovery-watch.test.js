import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startRecovery, appendRecovery, recoverySummary } from '../common/recovery.js';
import { createSession, pauseSession, resumeSession, finishSession } from '../common/session.js';
const source = readFileSync(new URL('../common/recovery-watch.js', import.meta.url), 'utf8');
const copy = value => JSON.parse(JSON.stringify(value));
function harness() {
  const clock = { now: 10000 }, records = new Map(), writes = [], syncs = [];
  const failures = {};
  function heart() {
    return { listeners: new Set(), registrations: [], offs: [], reads: 0, inCallback: false,
      onCurrentChange(fn) { this.registrations.push(fn); this.listeners.add(fn); if (failures.on) throw Error('Register failed'); },
      offCurrentChange(fn) { this.offs.push(fn); this.listeners.delete(fn); if (failures.off) throw Error('Stop failed'); },
      getCurrent() { assert.equal(this.inCallback, true); this.reads++; if (failures.read) throw Error('HR failed'); return this.value; },
      emit(value, at, fn = this.registrations[this.registrations.length - 1]) {
        clock.now = at; this.value = value; this.inCallback = true; try { fn?.(); } finally { this.inCallback = false; }
      }
    };
  }
  const methods = new Function('startRecovery', 'appendRecovery', 'recoverySummary', 'loadSaved', 'saveHistory', 'Date',
    source.replace(/^import .*;\n/gm, '').replace('export const recoveryWatch', 'const recoveryWatch') + '\nreturn recoveryWatch;')(
      startRecovery, appendRecovery, recoverySummary,
      id => { if (failures.load) throw Error('Read failed'); return records.has(id) ? JSON.parse(records.get(id)) : null; },
      value => { if (failures.save) throw Error('Write failed'); writes.push(copy(value)); records.set(String(value.startedAt), JSON.stringify(value)); },
      { now: () => clock.now });
  const s = createSession('Indoor', 0);
  const p = Object.assign({}, methods, { alive: true, session: s, heart: heart(),
    foreground() { return !this.focusLost; },
    syncRecovery(value) { syncs.push(copy(value)); if (failures.sync) throw Error('Offline'); }
  });
  return { p, s, heart, clock, records, writes, syncs, failures,
    begin({ at = 10000, hr = 150, hrAt = at - 1000, paused = true } = {}) {
      clock.now = at; if (paused) pauseSession(s, at); p.beginRecovery(s, at, hr, hrAt);
    },
    finish(at = clock.now) {
      clock.now = at; if (s.phase === 'paused') resumeSession(s, at);
      finishSession(s, at); p.saveRecovery(s, at); records.set(String(s.startedAt), JSON.stringify(s));
      p.saved = s; p.session = null;
    },
    tick(at) { clock.now = at; p.tickRecovery(at); },
    stored() { return JSON.parse(records.get(String(s.startedAt))); }
  };
}

test('explicit pause seeds only actual recent baseline, is idempotent and never touches tracking stats', () => {
  const h = harness(); h.begin(); const { p, s } = h;
  assert.equal(p.heart.registrations.length, 1); assert.equal(p.heart.reads, 0);
  p.beginRecovery(s, 10000, 180, 9999); assert.equal(p.heart.registrations.length, 1);
  p.heart.emit(140, 12000); p.heart.emit(139, 12500);
  const result = p.recoveryFor(s, 12500);
  assert.equal(result.startedAt, 10000); assert.equal(result.running, true); assert.equal(result.baseline, 150);
  assert.deepEqual(result.samples, [[-1000, 150], [2000, 140], [2500, 139]]);
  assert.equal(s.hrCount, 0); assert.equal(s.recovery, undefined);
  h.clock.now = 13000; p.stopRecovery(); p.stopRecovery();
  assert.equal(p.heart.offs.length, 1); assert.equal(p.recoveryFor(s, 100000).elapsedMs, 3000);
  assert.equal(p.recoveryFor(s, 100000).running, false);
  p.beginRecovery(s, 10000, 180, 9999); assert.equal(p.heart.registrations.length, 1);
  p.closeRecovery(); assert.equal(p.recoveryFor(s), null);
  p.beginRecovery(s, 10000, 180, 9999); assert.equal(p.heart.registrations.length, 1);
});

test('missing/stale/invalid seed never becomes invented baseline and UI always gets recovery start time', () => {
  for (const [hr, hrAt] of [[150, 4999], [0, 9000], [255, 9000], [NaN, 9000], [150, 10001]]) {
    const h = harness(); h.begin({ hr, hrAt });
    let result = h.p.recoveryFor(h.s, 10000);
    assert.equal(result.startedAt, 10000); assert.equal(result.baseline, null); assert.equal(result.latest, null);
    h.p.heart.emit(140, 16000); result = h.p.recoveryFor(h.s, 16000);
    assert.equal(result.baseline, null); assert.equal(result.latest, 140);
  }
  const fresh = harness(); fresh.begin({ hr: 150, hrAt: 5000 }); assert.equal(fresh.p.recoveryFor(fresh.s, 10000).baseline, 150);
  const absent = harness(); absent.begin({ hr: null, hrAt: null }); absent.p.heart.emit(140, 12000);
  assert.equal(absent.p.recoveryFor(absent.s, 12000).baseline, 140);
});

test('late callbacks are ignored after resume, session replacement, focus loss or destruction before reading', () => {
  for (const reason of ['resume', 'replace', 'focus', 'destroy']) {
    const h = harness(); h.begin(); const old = h.p.heart.registrations[0];
    if (reason === 'resume') resumeSession(h.s, 11000);
    if (reason === 'replace') h.p.session = createSession('Outdoor', 11000);
    if (reason === 'focus') h.p.focusLost = true;
    if (reason === 'destroy') h.p.alive = false;
    h.p.heart.emit(120, 12000, old);
    assert.equal(h.p.heart.reads, 0, reason); assert.equal(h.p.heart.offs.length, 1, reason);
    assert.equal(h.p.recoveryState, null); assert.equal(h.writes.length, 0); assert.equal(h.syncs.length, 0);
    h.p.heart.emit(110, 13000, old); assert.equal(h.p.heart.reads, 0);
  }
});

test('replacement stops the captured sensor and safely discards an unsaved record', () => {
  const h = harness(); h.begin(); const oldHeart = h.p.heart, old = oldHeart.registrations[0];
  h.p.heart = h.heart(); const next = createSession('Boulder', 20000); pauseSession(next, 25000); h.p.session = next; h.clock.now = 25000;
  h.p.beginRecovery(next, 25000, 160, 24000);
  assert.equal(oldHeart.offs[0], old); assert.equal(h.p.heart.registrations.length, 1);
  oldHeart.emit(100, 26000, old); assert.equal(oldHeart.reads, 0);
  h.p.heart.emit(145, 27000); assert.equal(h.p.recoveryFor(next, 27000).latest, 145);
  assert.equal(h.p.recoveryFor(h.s, 27000), null); assert.equal(h.writes.length, 0);
});

test('deadline tick detaches without reading; callback exactly at deadline captures final actual reading', () => {
  const tick = harness(); tick.begin(); tick.tick(130000);
  assert.equal(tick.p.heart.reads, 0); assert.equal(tick.p.heart.offs.length, 1);
  assert.equal(tick.p.recoveryFor(tick.s, 140000).complete, true);
  const callback = harness(); callback.begin(); callback.p.heart.emit(120, 70000); callback.p.heart.emit(110, 130000);
  const result = callback.p.recoveryFor(callback.s, 150000);
  assert.equal(result.running, false); assert.equal(result.drop60, 30); assert.equal(result.drop120, 40);
  assert.equal(callback.p.heart.offs.length, 1);
  callback.p.heart.emit(90, 131000); assert.equal(callback.p.heart.reads, 2);
  const late = harness(); late.begin(); late.p.heart.emit(110, 130001); assert.equal(late.p.heart.reads, 0);
});

test('direct finish keeps sampling with no page session and saves detached capped records', () => {
  const h = harness(); h.begin({ paused: false, hr: null, hrAt: null }); h.finish(10000);
  assert.equal(h.s.recovery, undefined); assert.equal(h.p.recoveryFor(h.s, 10000).startedAt, 10000);
  h.p.heart.emit(140, 12000); h.p.heart.emit(120, 70000); h.tick(130000);
  const saved = h.stored(); assert.equal(saved.recovery.elapsedMs, 120000);
  assert.equal(recoverySummary(saved.recovery).baseline, 140); assert.equal(recoverySummary(saved.recovery).drop60, 20);
  assert.equal(h.writes.length, 1); assert.equal(h.syncs.length, 1);
  h.p.stopRecovery(); h.p.closeRecovery(); assert.equal(h.syncs.length, 1);
  assert.equal(h.p.recoveryFor(h.s).running, false);
  assert.equal(h.p.recoveryFor(h.s).startedAt, 10000);
});

test('history finalization merges only recovery into fresh storage and invalidates matching local sync flags', () => {
  const h = harness(); h.begin({ paused: false }); h.s.syncedAt = 9000; h.finish(10000);
  const initial = copy(h.s.recovery);
  h.p.heart.emit(125, 20000); assert.deepEqual(h.s.recovery, initial);
  const stored = h.stored(); stored.notes = 'Edited while recording'; stored.effort = 8; stored.syncedAt = 19000;
  h.records.set(String(h.s.startedAt), JSON.stringify(stored));
  h.p.saved = copy(h.s); h.p.saved.notes = 'Unsaved UI note'; h.clock.now = 21000; h.p.stopRecovery();
  assert.equal(h.writes.length, 1); assert.equal(h.syncs.length, 1);
  assert.equal(h.stored().notes, 'Edited while recording'); assert.equal(h.stored().effort, 8);
  assert.equal(h.p.saved.notes, 'Unsaved UI note'); assert.equal(h.p.saved.syncedAt, undefined); assert.equal(h.s.syncedAt, undefined);
  assert.equal(h.stored().syncedAt, undefined); assert.equal(h.stored().recovery.elapsedMs, 11000);
});

test('elapsed-only updates do not write or transfer, while minute eligibility does', () => {
  const elapsed = harness(); elapsed.begin({ paused: false }); elapsed.finish(11000);
  elapsed.clock.now = 20000; elapsed.p.stopRecovery(); assert.equal(elapsed.writes.length, 0); assert.equal(elapsed.syncs.length, 0);
  const minute = harness(); minute.begin({ paused: false }); minute.p.heart.emit(120, 65000); minute.finish(65000);
  assert.equal(recoverySummary(minute.s.recovery).oneMinute, null);
  minute.clock.now = 70000; minute.p.stopRecovery();
  assert.equal(minute.writes.length, 1); assert.equal(minute.syncs.length, 1);
  assert.equal(recoverySummary(minute.stored().recovery).oneMinute, 120);
});

test('early stop then later finish/save never extends the interval or admits later callbacks', () => {
  const h = harness(); h.begin({ paused: false }); h.p.heart.emit(140, 11500); h.clock.now = 12000; h.p.stopRecovery();
  h.finish(20000); assert.equal(h.s.recovery.elapsedMs, 2000);
  h.p.heart.emit(120, 70000); h.p.stopRecovery(90000);
  assert.equal(h.p.heart.reads, 1); assert.equal(h.s.recovery.elapsedMs, 2000);
  assert.equal(h.p.recoveryFor(h.s, 999999).elapsedMs, 2000); assert.equal(h.p.recoveryFor(h.s, 999999).complete, false);
  assert.equal(h.writes.length, 0); assert.equal(h.syncs.length, 0);
});

test('newer/longer stored recovery cannot be overwritten by a stale shorter local snapshot', () => {
  for (const [elapsedMs, samples] of [[80000, [[-1000, 150], [80000, 110]]], [60000, [[-1000, 150], [60000, 115]]]]) {
    const h = harness(); h.begin({ paused: false }); h.finish(10000); h.p.heart.emit(120, 65000);
    const stored = h.stored(); stored.recovery = { startedAt: 10000, samples, elapsedMs }; stored.syncedAt = 90000;
    h.records.set(String(h.s.startedAt), JSON.stringify(stored));
    h.clock.now = 70000; h.p.stopRecovery();
    assert.equal(h.writes.length, 0); assert.equal(h.syncs.length, 0); assert.deepEqual(h.stored(), stored);
  }
});

test('missing/mismatched history, throwing storage/sync and sensor errors remain safe and unsubscribe once', () => {
  for (const failure of ['missing', 'identity', 'recovery', 'load', 'save', 'sync']) {
    const h = harness(); h.begin({ paused: false }); h.finish(10000); h.p.heart.emit(120, 20000);
    if (failure === 'missing') h.records.clear();
    if (failure === 'identity') { const stored = h.stored(); stored.startedAt = 42; h.records.set('0', JSON.stringify(stored)); }
    if (failure === 'recovery') { const stored = h.stored(); stored.recovery = { startedAt: 9999, samples: [] }; h.records.set('0', JSON.stringify(stored)); }
    if (['load', 'save', 'sync'].includes(failure)) h.failures[failure] = true;
    h.clock.now = 21000; assert.doesNotThrow(() => h.p.stopRecovery()); h.p.stopRecovery(); h.p.closeRecovery();
    assert.equal(h.p.heart.offs.length, 1); assert.equal(h.syncs.length, failure === 'sync' ? 1 : 0);
  }
  for (const failure of ['on', 'read', 'off']) {
    const h = harness(); h.failures[failure] = true; assert.doesNotThrow(() => h.begin());
    if (failure !== 'on') h.p.heart.emit(120, 20000);
    h.clock.now = 21000; assert.doesNotThrow(() => h.p.stopRecovery()); h.p.closeRecovery();
    assert.equal(h.p.heart.offs.length, 1);
  }
});

test('focus-loss finalizes saved recovery locally without syncing and no-measurement records stay absent', () => {
  const h = harness(); h.begin({ paused: false }); h.finish(10000); h.p.heart.emit(120, 20000);
  h.p.focusLost = true; h.tick(21000); assert.equal(h.writes.length, 1); assert.equal(h.syncs.length, 0);
  assert.equal(h.stored().recovery.samples.length, 2);
  const empty = harness(); empty.begin({ hr: null, hrAt: null, paused: false }); empty.finish(10000); empty.tick(130000);
  assert.equal(empty.s.recovery, undefined); assert.equal(empty.writes.length, 0); assert.equal(empty.syncs.length, 0);
});


test('begin during an interruption never registers a recovery listener or reads the sensor', () => {
  for (const reason of ['focus', 'destroy']) {
    const h = harness();
    if (reason === 'focus') h.p.focusLost = true; else h.p.alive = false;
    h.begin(); assert.equal(h.p.heart.registrations.length, 0); assert.equal(h.p.heart.reads, 0);
    assert.equal(h.p.recoveryFor(h.s), null); assert.equal(h.syncs.length, 0);
  }
});

test('replacing saved capture finalizes once and old callbacks cannot interfere with the new owner', () => {
  const h = harness(); h.begin({ paused: false }); h.finish(10000); h.p.heart.emit(125, 20000);
  const old = h.p.heart.registrations[0];
  const next = createSession('Boulder', 21000); pauseSession(next, 22000);
  h.p.session = next; h.clock.now = 22000; h.p.beginRecovery(next, 22000, 160, 21000);
  assert.equal(h.writes.length, 1); assert.equal(h.syncs.length, 1); assert.equal(h.p.heart.listeners.size, 1);
  const reads = h.p.heart.reads; h.p.heart.emit(100, 23000, old); assert.equal(h.p.heart.reads, reads);
  h.p.heart.emit(150, 24000); assert.equal(h.p.recoveryFor(next, 24000).latest, 150);
  const summary = h.p.recoveryFor(next, 24000); summary.samples[0][1] = 1;
  assert.equal(h.p.recoveryFor(next, 24000).baseline, 160);
  assert.equal(h.p.recoveryFor(h.s, 24000).startedAt, 10000);
});
