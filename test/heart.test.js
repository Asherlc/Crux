import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeart } from '../common/heart.js';
function harness(selection = null, options = {}) {
  const state = { now: 1000, selection, reads: 0, nativeReads: 0, stops: 0, connects: [], events: [], wristCallbacks: [], subscriptions: new Set(), maxSubscriptions: 0, active: null };
  let wristFn = null, inCallback = false;
  const wrist = {
    onCurrentChange(fn) { state.wristCallbacks.push(fn); state.subscriptions.add(fn); state.maxSubscriptions = Math.max(state.maxSubscriptions, state.subscriptions.size); wristFn = fn; if (options.registerError) throw Error('Register failed'); },
    offCurrentChange(fn) { if (state.failOff) throw Error('Detach failed'); state.subscriptions.delete(fn); if (wristFn === fn) wristFn = null; },
    getCurrent() { state.nativeReads++; assert.equal(inCallback, true); if (state.readError) throw Error('Sensor failed'); return state.bpm; },
  };
  const strap = {
    connect(address, bpm, end) {
      const link = { address, bpm, end }; state.connects.push(link); state.active = 'heart';
      if (state.connectError) throw Error('Unavailable');
    },
    stop() { state.stops++; state.active = null; },
  };
  const heart = createHeart(options.absent ? null : wrist, options.absentStrap ? null : strap, () => { state.reads++; return state.selection; }, () => state.now);
  const listener = () => state.events.push([heart.getCurrent(), heart.source]);
  const emitWrist = value => { state.bpm = value; inCallback = true; try { wristFn?.(); } finally { inCallback = false; } };
  const tick = at => { state.now = at; heart.tick(at); };
  return { state, heart, listener, emitWrist, tick, get wristFn() { return wristFn; } };
}
const selected = only => ({ address: '012345abcdef', name: 'Private strap', only });

test('watch-only never touches radio, only reads wrist inside native callback, and idle ticks do not read selection', () => {
  const h = harness(); h.tick(1000); h.tick(2000); assert.equal(h.state.reads, 0);
  h.heart.onCurrentChange(h.listener); assert.equal(h.state.connects.length, 0);
  const reads = h.state.reads; h.emitWrist(130); h.emitWrist(0);
  assert.equal(h.state.reads, reads); assert.deepEqual(h.state.events, [[130, 'watch'], [null, null]]);
  assert.equal(h.heart.getCurrent(), null); assert.equal(h.state.nativeReads, 2);
  const late = h.wristFn; h.heart.offCurrentChange(h.listener);
  assert.equal(h.wristFn, null); late(); h.tick(3000); h.tick(4000);
  assert.equal(h.state.reads, reads); assert.equal(h.state.events.length, 2); assert.equal(h.state.stops, 0);
});

test('starts wrist immediately, prefers new strap samples, restores fallback after five seconds without replay', () => {
  const h = harness(selected(false)); h.heart.onCurrentChange(h.listener); assert.ok(h.wristFn);
  h.emitWrist(90); const old = h.wristFn;
  h.state.connects[0].bpm(150); assert.equal(h.wristFn, null); old();
  assert.deepEqual(h.state.events, [[90, 'watch'], [150, 'strap']]);
  h.tick(6000); assert.equal(h.wristFn, null);
  h.tick(6001); assert.ok(h.wristFn); assert.deepEqual(h.state.events.at(-1), [null, null]);
  h.tick(7000); assert.equal(h.state.events.length, 3);
  h.emitWrist(100); h.state.connects[0].bpm(155); assert.equal(h.wristFn, null);
  assert.deepEqual(h.state.events.slice(-2), [[100, 'watch'], [155, 'strap']]);
});

test('contact loss clears prior strap once but repeated loss and retry failure preserve good wrist fallback', () => {
  const h = harness(selected(false)); h.heart.onCurrentChange(h.listener);
  const link = h.state.connects[0]; link.bpm(160); link.bpm(null); assert.equal(h.heart.status, 'No contact');
  assert.deepEqual(h.state.events, [[160, 'strap'], [null, null]]);
  h.emitWrist(95); link.bpm(null); link.bpm(null); link.end('No signal');
  assert.deepEqual(h.state.events.at(-1), [95, 'watch']); assert.equal(h.heart.source, 'watch');
  const count = h.state.events.length; h.state.connectError = true;
  h.tick(10999); assert.equal(h.state.connects.length, 1);
  h.tick(11000); assert.equal(h.state.connects.length, 2); assert.equal(h.state.stops, 1);
  assert.equal(h.state.events.length, count); assert.equal(h.heart.source, 'watch'); assert.equal(h.heart.status, 'Watch');
  h.tick(20999); assert.equal(h.state.connects.length, 2);
  h.state.connectError = false; h.tick(21000); assert.equal(h.state.connects.length, 3);
  h.state.connects.at(-1).bpm(170); assert.deepEqual(h.state.events.at(-1), [170, 'strap']);
});

test('strict mode never subscribes wrist, clears fallback on switch, and emits null when strap loses contact', () => {
  const h = harness(selected(false)); h.heart.onCurrentChange(h.listener); h.emitWrist(100);
  h.state.selection = selected(true); h.tick(2000);
  assert.equal(h.wristFn, null); assert.deepEqual(h.state.events.at(-1), [null, null]);
  assert.equal(h.state.connects.length, 1);
  h.state.connects[0].bpm(180); h.state.connects[0].bpm(null); assert.equal(h.wristFn, null);
  const strict = harness(selected(true)); strict.heart.onCurrentChange(strict.listener);
  assert.equal(strict.state.wristCallbacks.length, 0); strict.state.connects[0].bpm(180);
  strict.tick(6001); assert.equal(strict.state.wristCallbacks.length, 0); assert.deepEqual(strict.state.events.at(-1), [null, null]);
});

test('same-tick listener handoffs reuse the owned link and never replay cached or unsubscribed measurements', () => {
  const h = harness(selected(false)); h.heart.onCurrentChange(h.listener); const link = h.state.connects[0];
  link.bpm(130); h.heart.offCurrentChange(h.listener); link.bpm(140);
  const next = () => h.state.events.push(['next', h.heart.getCurrent(), h.heart.source]);
  h.heart.onCurrentChange(next); assert.equal(h.state.connects.length, 1); assert.equal(h.state.stops, 0);
  assert.equal(h.state.events.length, 1); link.bpm(150); assert.deepEqual(h.state.events.at(-1), ['next', 150, 'strap']);
  h.heart.offCurrentChange(next); h.tick(2000); assert.equal(h.state.stops, 1);
  link.bpm(160); link.end('Disconnected'); assert.equal(h.state.events.length, 2);
  h.heart.onCurrentChange(next); assert.equal(h.state.connects.length, 2);
});

test('stop immediately releases ownership and guards all late callbacks without stopping independent work', () => {
  const h = harness(selected(false)); h.heart.onCurrentChange(h.listener); const oldWrist = h.wristFn, link = h.state.connects[0];
  h.heart.stop(); assert.equal(h.state.stops, 1); assert.equal(h.wristFn, null);
  oldWrist(); link.bpm(100); link.end('Disconnected'); assert.equal(h.state.events.length, 0);
  h.state.active = 'scan'; h.heart.stop(); h.tick(2000); assert.equal(h.state.active, 'scan'); assert.equal(h.state.stops, 1);
  h.heart.onCurrentChange(h.listener); const current = h.state.connects.at(-1); current.end('Disconnected');
  h.state.active = 'battery'; h.heart.offCurrentChange(h.listener); h.tick(3000);
  assert.equal(h.state.active, 'battery'); assert.equal(h.state.stops, 1);
});

test('device replacement and watch-only selection invalidate old callbacks with no device identity exposed', () => {
  const h = harness(selected(false)); h.heart.onCurrentChange(h.listener); const old = h.state.connects[0]; old.bpm(150);
  h.state.selection = { ...selected(false), address: 'abcdef012345' }; h.tick(2000);
  old.bpm(200); old.end('Disconnected'); assert.equal(h.state.connects.length, 2);
  h.state.connects[1].bpm(130); assert.deepEqual(h.state.events.at(-1), [130, 'strap']);
  h.state.selection = null; h.tick(3000); assert.equal(h.state.stops, 2); assert.ok(h.wristFn);
  assert.equal(JSON.stringify(h.state.events).includes('abcdef'), false);
});

test('native callback read failures are contained and invalidate HR, registration errors still throw watch-only', () => {
  const h = harness(); h.heart.onCurrentChange(h.listener); h.emitWrist(100); h.state.readError = true;
  assert.doesNotThrow(() => h.emitWrist(110)); assert.deepEqual(h.state.events.at(-1), [null, null]);
  assert.equal(h.heart.getCurrent(), null);
  const broken = harness(null, { registerError: true }); assert.throws(() => broken.heart.onCurrentChange(broken.listener), /Register failed/);
  assert.equal(broken.wristFn, null); const reads = broken.state.reads; broken.tick(3000); assert.equal(broken.state.reads, reads);
  const absent = harness(selected(false), { absent: true }); assert.doesNotThrow(() => absent.heart.onCurrentChange(absent.listener));
  absent.state.connects[0].bpm(160); assert.deepEqual(absent.state.events, [[160, 'strap']]);
});

test('only integer BPM 1 through 254 is delivered and no-contact stream does not repeat stale HR', () => {
  const h = harness(selected(true)); h.heart.onCurrentChange(h.listener); const link = h.state.connects[0];
  link.bpm(1); link.bpm(254); link.bpm(255); link.bpm(0); link.bpm(80.5); link.bpm(NaN);
  assert.deepEqual(h.state.events, [[1, 'strap'], [254, 'strap'], [null, null]]);
  const watch = harness(); watch.heart.onCurrentChange(watch.listener); watch.emitWrist(254); watch.emitWrist(255); watch.emitWrist(12.5);
  assert.deepEqual(watch.state.events, [[254, 'watch'], [null, null]]);
});


test('wrist fallback handoff detaches immediately and reuses connecting strap without cached delivery', () => {
  const h = harness(selected(false)); h.heart.onCurrentChange(h.listener); h.emitWrist(100);
  const old = h.wristFn; h.heart.offCurrentChange(h.listener); assert.equal(h.wristFn, null);
  h.heart.onCurrentChange(h.listener); assert.equal(h.state.connects.length, 1); assert.equal(h.state.events.length, 1);
  old(); assert.equal(h.state.events.length, 1); h.emitWrist(105);
  assert.deepEqual(h.state.events.at(-1), [105, 'watch']);
  h.heart.offCurrentChange(h.listener); h.tick(2000); assert.equal(h.state.stops, 1);
});


test('ordinary failed detach surfaces to tracking and blocks a recovery subscription while native callback stays inert', () => {
  const h = harness(); h.heart.onCurrentChange(h.listener); h.emitWrist(150);
  const late = h.wristFn; h.state.failOff = true;
  assert.throws(() => h.heart.offCurrentChange(h.listener), /Detach failed/);
  assert.equal(h.heart.source, null); h.emitWrist(140); late(); assert.equal(h.state.events.length, 1);
  const recovery = () => h.state.events.push(['recovery', h.heart.getCurrent()]);
  assert.throws(() => h.heart.onCurrentChange(recovery), /Detach failed/);
  assert.equal(h.state.subscriptions.size, 1); assert.equal(h.state.maxSubscriptions, 1);
  h.emitWrist(135); assert.equal(h.state.events.length, 1);
  h.state.failOff = false; h.heart.onCurrentChange(recovery); h.emitWrist(130);
  assert.deepEqual(h.state.events.at(-1), ['recovery', 130]);
  late(); assert.equal(h.state.events.length, 2); assert.equal(h.state.maxSubscriptions, 1);
});

test('strap takeover leaves a failed wrist detach inert and retries before restoring fallback without double subscriptions', () => {
  const h = harness(selected(false)); h.heart.onCurrentChange(h.listener); h.emitWrist(110);
  const stale = h.wristFn; h.state.failOff = true;
  assert.doesNotThrow(() => h.state.connects[0].bpm(155));
  assert.deepEqual(h.state.events.at(-1), [155, 'strap']); h.emitWrist(90); stale();
  assert.deepEqual(h.state.events.at(-1), [155, 'strap']);
  h.state.connects[0].bpm(null); h.tick(2000); h.tick(3000);
  assert.equal(h.state.wristCallbacks.length, 1); assert.equal(h.state.subscriptions.size, 1);
  h.state.failOff = false; h.tick(4000); assert.equal(h.state.wristCallbacks.length, 2);
  h.emitWrist(105); assert.deepEqual(h.state.events.at(-1), [105, 'watch']); assert.equal(h.state.maxSubscriptions, 1);
});

test('stop never throws on detach failure, silences retained callbacks and retries native removal before reuse', () => {
  const h = harness(selected(false)); h.heart.onCurrentChange(h.listener); const link = h.state.connects[0];
  h.state.failOff = true; assert.doesNotThrow(() => h.heart.stop()); assert.equal(h.state.stops, 1);
  h.emitWrist(120); link.bpm(150); assert.equal(h.state.events.length, 0);
  assert.doesNotThrow(() => h.heart.stop()); assert.equal(h.state.stops, 1);
  h.state.failOff = false; h.heart.onCurrentChange(h.listener); h.emitWrist(125);
  assert.deepEqual(h.state.events, [[125, 'watch']]); assert.equal(h.state.maxSubscriptions, 1);
  h.heart.stop(); assert.equal(h.state.subscriptions.size, 0);
});

test('no wrist and no strap fails subscription so caller can show unavailable', () => {
  for (const selection of [null, selected(false), selected(true)]) {
    const h = harness(selection, { absent: true, absentStrap: true });
    assert.throws(() => h.heart.onCurrentChange(h.listener), /unavailable/);
    assert.doesNotThrow(() => h.heart.stop()); assert.equal(h.state.connects.length, 0);
  }
});
