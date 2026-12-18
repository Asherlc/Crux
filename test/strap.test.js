import test from 'node:test';
import assert from 'node:assert/strict';
import { createStrap } from '../common/strap.js';

const HRS = '0000180d-0000-1000-8000-00805f9b34fb';
const HR = '2a37';
const address = '01020a0b0cff';
function buffer(values) { return new Uint8Array(values).buffer; }
function mock(options = {}) {
  const api = { handlers: {}, callbacks: [], profiles: [], descriptors: [], reads: [], disconnects: [], destroys: [], stops: 0,
    mstOnPrepare(fn) { this.handlers.prepare = fn; this.callbacks.push('prepare'); return true; },
    mstOnDescWriteComplete(fn) { this.handlers.desc = fn; this.callbacks.push('desc'); return true; },
    mstOnCharaNotification(fn) { this.handlers.notification = fn; this.callbacks.push('notification'); return true; },
    mstOnCharaValueArrived(fn) { this.handlers.value = fn; this.callbacks.push('value'); return true; },
    mstOnCharaReadComplete(fn) { this.handlers.read = fn; this.callbacks.push('read'); return true; },
    mstOffAllCb() { this.offCount++; this.handlers = {}; },
    mstStartScan(fn, filter) { this.scan = fn; this.filter = filter; return options.scanResult !== false; },
    mstStopScan() { this.stops++; },
    mstConnect(bytes, fn) { this.connectAddress = bytes; this.connectCallbacks.push(fn); return options.connectResult !== false; },
    mstBuildProfile(profile) {
      this.profiles.push(profile);
      if (options.autoPrepare) this.handlers.prepare?.(options.profileId || 77, 0);
      return options.buildResult !== false;
    },
    mstGetProfileInstance() { return options.lookup === false ? undefined : (options.profileId || 77); },
    mstPrepare(profile) { this.prepares.push(profile); },
    mstWriteDescriptor(...args) { this.descriptors.push(args); return options.descriptorResult !== false; },
    mstReadCharacteristic(...args) { this.reads.push(args); },
    mstDisconnect(id) { this.disconnects.push(id); return true; },
    mstDestroyProfileInstance(id) { this.destroys.push(id); },
  };
  if (options.batteryCallbacks === false) {
    delete api.mstOnCharaValueArrived;
    delete api.mstOnCharaReadComplete;
  }
  if (options.streamCallbacks === false) {
    delete api.mstOnCharaNotification;
    delete api.mstOnDescWriteComplete;
  }
  if (options.autoOnly) { delete api.mstGetProfileInstance; delete api.mstPrepare; }
  api.offCount = 0; api.connectCallbacks = []; api.prepares = [];
  return api;
}
function connectReady(strap, api, id = 7, devAddr) {
  const callback = api.connectCallbacks[api.connectCallbacks.length - 1];
  callback({ connected: 0, connect_id: id, ...(devAddr === undefined ? {} : { dev_addr: devAddr }) });
}
function prepare(api, profile = 77, status = 0) { api.handlers.prepare?.(profile, status); }
function notify(api, values, length = values.length, char = HR, profile = 77) {
  api.handlers.notification?.(profile, char, buffer(values), length);
}
function scanResult(api, services = [HRS], changes = {}) {
  api.scan({ service_uuid_array: services, dev_addr: buffer([1, 2, 10, 11, 12, 255]), dev_name: '  Chest\x00 strap\n', ...changes });
}

test('scan reports only standard HRS advertisements with clean name and original address bytes', () => {
  let time = 1000; const api = mock(), strap = createStrap(api, () => time), found = [], ended = [];
  assert.equal(strap.scan(device => found.push(device), message => ended.push(message)), true);
  assert.deepEqual(api.filter, { service_uuid: '180d' });
  scanResult(api, ['180f']);
  scanResult(api, [HRS]);
  assert.deepEqual(found, [{ address, name: 'Chest strap' }]);
  time += 11999; strap.tick(time); assert.deepEqual(ended, []);
  time += 1; strap.tick(time); assert.deepEqual(ended, ['Scan done']);
  assert.equal(api.stops, 1);
  scanResult(api); assert.equal(found.length, 1);
});

test('connect builds just HRS, subscribes with CCCD, validates addresses and streams 8/16-bit rates', () => {
  let time = 1000; const api = mock({ batteryCallbacks: false }), strap = createStrap(api, () => time), bpm = [], ended = [];
  assert.equal(strap.connect(address, value => bpm.push(value), value => ended.push(value)), true);
  prepare(api, 77, 0);
  api.handlers.notification?.(77, HR, buffer([0, 74]), 2);
  assert.deepEqual(bpm, []);
  assert.ok(api.connectAddress instanceof ArrayBuffer);
  assert.deepEqual(Array.from(new Uint8Array(api.connectAddress)), [1, 2, 10, 11, 12, 255]);
  connectReady(strap, api, 7, buffer([1, 2, 10, 11, 12, 255]));
  const profile = api.profiles[0];
  assert.equal(profile.id, 7); assert.ok(profile.dev instanceof ArrayBuffer);
  assert.equal(profile.list[0].list[0].uuid, '180d'); assert.equal(profile.list[0].list[0].list[0].uuid, HR);
  assert.deepEqual(api.prepares, [77]);
  api.handlers.desc(77, HR, '2902', 0);
  notify(api, [0, 74]);
  assert.deepEqual(bpm, []);
  prepare(api, 99, 0); assert.equal(api.descriptors.length, 0);
  prepare(api, 77, 0);
  assert.deepEqual(api.descriptors[0].slice(1), [HR, '2902', buffer([1, 0]), 2]);
  api.handlers.desc(77, HR, '2902', 0);
  notify(api, [0, 75]); notify(api, [2, 76]); notify(api, [4, 0]); notify(api, [6, 77]);
  notify(api, [1, 99, 0]);
  notify(api, [25, 88, 0, 10, 0, 5, 0]);
  assert.deepEqual(bpm, [75, 76, null, 77, 99, 88]);
  assert.deepEqual(ended, []);
  strap.stop(); assert.deepEqual(ended, []); assert.equal(api.offCount, 1); assert.deepEqual(api.disconnects, [7]);
});

test('heart-rate parser rejects invalid lengths, values, truncated energy, and malformed RR fields', () => {
  let time = 0; const api = mock(), strap = createStrap(api, () => time), bpm = [], ended = [];
  strap.connect(address, value => bpm.push(value), value => ended.push(value)); connectReady(strap, api); prepare(api);
  api.handlers.desc(77, HR, '2902', 0);
  notify(api, [0, 80], 1);
  notify(api, [0, 80], 3);
  notify(api, [0, 0]);
  notify(api, [0, 255]);
  notify(api, [8, 80]);
  notify(api, [16, 80]);
  notify(api, [16, 80, 1]);
  notify(api, [0, 80, 0]);
  notify(api, [1, 80]);
  assert.deepEqual(bpm, []); assert.deepEqual(ended, []);
  notify(api, [16, 80, 1, 0]);
  assert.deepEqual(bpm, [80]);
});

test('automatic asynchronous prepare works with neither lookup nor manual prepare API', () => {
  const api = mock({ autoOnly: true }), strap = createStrap(api, () => 2000), bpm = [], ended = [];
  assert.equal(strap.connect(address, value => bpm.push(value), value => ended.push(value)), true);
  connectReady(strap, api);
  assert.equal(api.prepares.length, 0);
  api.handlers.desc(77, HR, '2902', 0);
  notify(api, [0, 89]);
  assert.deepEqual(bpm, []);
  prepare(api, 77, 0);
  assert.equal(api.descriptors.length, 1);
  prepare(api, 77, 0);
  assert.equal(api.descriptors.length, 1);
  api.handlers.desc(77, HR, '2902', 0); notify(api, [0, 90]);
  assert.deepEqual(bpm, [90]); assert.deepEqual(ended, []);
});

test('synchronous prepare skips a throwing profile lookup and keeps its profile', () => {
  const api = mock({ autoPrepare: true }), strap = createStrap(api, () => 2000), bpm = [], ended = [];
  api.mstGetProfileInstance = () => { throw new Error('lookup unavailable'); };
  assert.equal(strap.connect(address, value => bpm.push(value), value => ended.push(value)), true);
  connectReady(strap, api);
  assert.equal(api.prepares.length, 0);
  assert.equal(api.descriptors.length, 1);
  api.handlers.desc(77, HR, '2902', 0);
  notify(api, [0, 92]);
  assert.deepEqual(bpm, [92]);
  assert.deepEqual(ended, []);
  assert.equal(api.descriptors.length, 1);
  strap.stop();
});

test('initial timeout starts at request and stream timeout is strictly after 12 seconds', () => {
  let time = 1000; const api = mock(), strap = createStrap(api, () => time), ended = [], bpm = [];
  strap.connect(address, value => bpm.push(value), value => ended.push(value));
  time = 5000; connectReady(strap, api); prepare(api); api.handlers.desc(77, HR, '2902', 0);
  strap.tick(12999); assert.deepEqual(ended, []);
  strap.tick(13000); assert.deepEqual(ended, ['No signal']);
  assert.equal(api.offCount, 1);

  time = 20000;
  const next = createStrap(api, () => time); next.connect(address, value => bpm.push(value), value => ended.push(value)); connectReady(next, api); prepare(api); api.handlers.desc(77, HR, '2902', 0);
  time = 30000; notify(api, [0, 100]);
  next.tick(42000); assert.deepEqual(ended, ['No signal']);
  next.tick(42001); assert.deepEqual(ended, ['No signal', 'No signal']);
});

test('stop invalidates pending callbacks, late links are disconnected, and reused IDs stay connected', () => {
  const api = mock(), strap = createStrap(api, () => 0), bpm = [], ended = [];
  strap.connect(address, value => bpm.push(value), value => ended.push(value));
  const oldConnect = api.connectCallbacks[0], oldPrepare = api.handlers.prepare;
  strap.stop(); assert.deepEqual(ended, []); assert.equal(api.offCount, 1);
  oldConnect({ connected: 0, connect_id: 8 });
  assert.deepEqual(api.disconnects, [8]); assert.equal(api.profiles.length, 0);
  strap.connect(address, value => bpm.push(value), value => ended.push(value));
  connectReady(strap, api, 8);
  oldConnect({ connected: 0, connect_id: 8 });
  oldPrepare(77, 0);
  assert.deepEqual(api.disconnects, [8]); assert.equal(api.profiles.length, 1);
  strap.stop(); assert.deepEqual(ended, []);
});

test('unsupported service, disconnected link, wrong device, and failed operations end once and clean up', () => {
  let api = mock(), strap = createStrap(api, () => 0), ended = [];
  strap.connect(address, () => {}, value => ended.push(value)); connectReady(strap, api); prepare(api, 77, 1);
  assert.deepEqual(ended, ['Unavailable']); assert.equal(api.offCount, 1); assert.deepEqual(api.disconnects, [7]);

  api = mock(); strap = createStrap(api, () => 0); ended = [];
  strap.connect(address, () => {}, value => ended.push(value)); api.connectCallbacks[0]({ connected: 2 });
  assert.deepEqual(ended, ['Disconnected']);

  api = mock(); strap = createStrap(api, () => 0); ended = [];
  strap.connect(address, () => {}, value => ended.push(value)); connectReady(strap, api, 7, buffer([9, 9, 9, 9, 9, 9]));
  assert.deepEqual(ended, ['Unavailable']); assert.equal(api.profiles.length, 0); assert.deepEqual(api.disconnects, [7]);

  api = mock({ buildResult: false }); strap = createStrap(api, () => 0); ended = [];
  strap.connect(address, () => {}, value => ended.push(value)); connectReady(strap, api);
  assert.deepEqual(ended, ['Unavailable']);
});

test('battery reads only 180f/2a19 and completes in either callback order', () => {
  const api = mock(), strap = createStrap(api, () => 0), ended = [];
  assert.equal(strap.battery(address, value => ended.push(value)), true); connectReady(strap, api);
  const service = api.profiles[0].list[0].list[0];
  assert.equal(service.uuid, '180f'); assert.equal(service.list[0].uuid, '2a19'); assert.equal(service.list[0].len, 0);
  api.handlers.value(77, '2a19', buffer([75]), 0);
  api.handlers.read(77, '2a19', 0);
  assert.deepEqual(api.reads, []);
  prepare(api); assert.deepEqual(api.reads, [[77, '2a19']]);
  api.handlers.value(77, '2a19', buffer([75]), 0);
  api.handlers.read(77, '2a19', 0);
  assert.deepEqual(ended, ['Battery 75%']);

  const bad = mock(), other = createStrap(bad, () => 0), errors = [];
  other.battery(address, value => errors.push(value)); connectReady(other, bad); prepare(bad);
  bad.handlers.value(77, '2a19', buffer([101]), 0);
  assert.deepEqual(errors, ['Unavailable']);
});

test('scan and link reject busy operations and malformed addresses without bleeding callbacks', () => {
  const api = mock(), strap = createStrap(api, () => 0), ended = [], rejected = [];
  assert.equal(strap.scan(() => {}, value => ended.push(value)), true);
  assert.equal(strap.connect(address, () => {}, value => rejected.push(value)), false);
  assert.deepEqual(rejected, ['Unavailable']);
  strap.stop(); assert.deepEqual(ended, []);
  for (const invalid of ['01020A0b0cff', '01:02:0a:0b:0c:ff', '01020a0b0cf', 'zz020a0b0cff']) {
    const messages = [];
    assert.equal(strap.connect(invalid, () => {}, value => messages.push(value)), false);
    assert.deepEqual(messages, ['Unavailable']);
  }
  assert.equal(api.connectCallbacks.length, 0);
});
