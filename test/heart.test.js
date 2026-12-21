import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeart } from '../common/heart.js';

function harness(options = {}) {
  const state = { events: [], callbacks: [], subscriptions: new Set(), bpm: 90, reads: 0, failOff: false, readError: false };
  let active = null, inCallback = false;
  const wrist = {
    onCurrentChange(fn) {
      state.callbacks.push(fn);
      state.subscriptions.add(fn);
      active = fn;
      if (options.registerError) throw Error('Register failed');
    },
    offCurrentChange(fn) {
      if (state.failOff) throw Error('Detach failed');
      state.subscriptions.delete(fn);
      if (active === fn) active = null;
    },
    getCurrent() { assert.equal(inCallback, true); state.reads++; if (state.readError) throw Error('Sensor failed'); return state.bpm; },
  };
  const heart = createHeart(options.absent ? null : wrist);
  const listener = () => state.events.push([heart.getCurrent(), heart.source]);
  const emit = bpm => { state.bpm = bpm; inCallback = true; try { active?.(); } finally { inCallback = false; } };
  return { state, heart, listener, emit, get active() { return active; } };
}

test('wrist-only readings are read inside the callback, validated, and cleared without stale values', () => {
  const h = harness();
  h.heart.onCurrentChange(h.listener);
  assert.ok(h.active);
  h.emit(130); h.emit(0); h.emit(12.5); h.emit(254); h.emit(255);
  assert.deepEqual(h.state.events, [[130, 'watch'], [null, null], [254, 'watch'], [null, null]]);
  assert.equal(h.heart.getCurrent(), null);
  assert.equal(h.state.reads, 5);
  h.heart.offCurrentChange(h.listener);
  assert.equal(h.active, null);
  assert.equal(h.state.events.length, 4);
});

test('late wrist callbacks are inert after unsubscribe and stop', () => {
  const h = harness(); h.heart.onCurrentChange(h.listener);
  const late = h.active;
  h.heart.offCurrentChange(h.listener);
  late();
  assert.deepEqual(h.state.events, []);
  h.heart.onCurrentChange(h.listener);
  const second = h.active;
  h.heart.stop();
  second();
  assert.deepEqual(h.state.events, []);
  assert.equal(h.heart.status, 'Stopped');
});

test('sensor read failures are contained and invalidate the current reading', () => {
  const h = harness(); h.heart.onCurrentChange(h.listener); h.emit(110);
  h.state.readError = true;
  assert.doesNotThrow(() => h.emit(115));
  assert.deepEqual(h.state.events, [[110, 'watch'], [null, null]]);
  assert.equal(h.heart.source, null);
  assert.ok(h.active);
  h.heart.stop(); assert.equal(h.state.subscriptions.size, 0);
});

test('failed detach keeps the native callback inert, then safely retries before reuse', () => {
  const h = harness(); h.heart.onCurrentChange(h.listener); h.emit(120);
  const stale = h.active;
  h.state.failOff = true;
  assert.throws(() => h.heart.offCurrentChange(h.listener), /Detach failed/);
  stale();
  assert.deepEqual(h.state.events, [[120, 'watch']]);
  assert.throws(() => h.heart.onCurrentChange(h.listener), /Detach failed/);
  assert.equal(h.state.subscriptions.size, 1);
  h.state.failOff = false;
  h.heart.onCurrentChange(h.listener); h.emit(125);
  assert.deepEqual(h.state.events.at(-1), [125, 'watch']);
  assert.equal(h.state.subscriptions.size, 1);
});

test('stop contains detach failure and leaves native callback inert', () => {
  const h = harness(); h.heart.onCurrentChange(h.listener); h.emit(120);
  const stale = h.active;
  h.state.failOff = true;
  assert.doesNotThrow(() => h.heart.stop());
  const reads = h.state.reads;
  stale();
  assert.deepEqual(h.state.events, [[120, 'watch']]);
  assert.equal(h.state.reads, reads);
  assert.equal(h.heart.status, 'Stopped');
});

test('registration errors roll back the listener and unavailable wrist reports to caller', () => {
  const broken = harness({ registerError: true });
  assert.throws(() => broken.heart.onCurrentChange(broken.listener), /Register failed/);
  assert.equal(broken.state.subscriptions.size, 0);
  const absent = harness({ absent: true });
  assert.throws(() => absent.heart.onCurrentChange(absent.listener), /unavailable/);
});
