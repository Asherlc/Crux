import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createSession, startAttempt, recordSample, recordTrace } from '../common/session.js';
import { recordPressure } from '../common/pressure.js';

function setup(failSensor) {
  const state = { traceSamples: [], now: 1000, screen: 2, scene: 0, file: '', writes: 0, hrReads: 0, outsideHrReads: 0, vibrations: 0, stops: 0, exits: 0, calls: [], permission: [2], startCode: 0 };
  const sensors = [];
  class Sensor {
    constructor() { sensors.push(this); this.value = undefined; }
    getCurrent() {
      state.hrReads++;
      if (!this.inCallback) { state.outsideHrReads++; throw Error('HR read outside callback'); }
      if (this.readError) throw Error('HR unavailable');
      return this.value;
    }
    getAltitude() { return this.value; }
    getAirPressure() { return this.pressure; }
    onCurrentChange(fn) {
      this.hrCallback = fn;
      this.hr = () => { this.inCallback = true; try { fn(); } finally { this.inCallback = false; } };
    }
    offCurrentChange(fn) { if (this.hrCallback === fn) this.hr = null; }
    onChange(fn) { this.alt = fn; }
    offChange(fn) { if (this.alt === fn) this.alt = null; }
    onPerMinute(fn) { this.minute = fn; }
  }
  const context = vm.createContext({
    Date: { now: () => state.now }, Vibrator: class { start() { state.vibrations++; } stop() {} }, HeartRate: class extends Sensor { constructor() { if (failSensor === 'heart') throw Error(); super(); } },
    Barometer: class extends Sensor { constructor() { if (failSensor === 'altitude') throw Error(); super(); } }, Time: Sensor,
    getSettings: () => ({ screen: { status: state.screen } }), getScene: () => state.scene, SCENE_AOD: 3,
    writeFileSync: options => { if (state.unwritable) throw Error(); state.file = options.data; state.writes++; },
    readFileSync: () => { if (!state.file) throw Error(); return state.file; },
    exit: () => state.exits++, AppService: service => { state.service = service; },
    queryPermission: () => state.permission,
    requestPermission: options => { state.permissionCallback = options.callback; return state.permissionCode || 0; },
    start: options => { state.calls.push(options); return state.startCode; },
    stop: () => { state.stops++; }, recordSample,
    recordTrace: (session, at, sample) => { state.traceSamples.push({ ...sample }); return recordTrace(session, at, sample); }, recordPressure
  });
  const load = path => vm.runInContext(readFileSync(new URL(path, import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/export /g, ''), context);
  load('../common/background.js');
  load('../app-service/record.js');
  const session = createSession('Outdoor', 0);
  session.backgroundAt = 1000;
  return { state, sensors, context, session };
}
function checkpoint(state, samples, extra = {}) {
  state.file = JSON.stringify({ startedAt: 0, from: 1000, samples, ...extra });
}

test('authorized launch has official paths, completes once and transfers real sensor samples', () => {
  const { state, sensors, context, session } = setup();
  startAttempt(session, 500);
  const results = [];
  context.startBackground(session, (...args) => results.push(args));
  const options = state.calls[0];
  assert.equal(options.url, 'app-service/record');
  assert.equal(options.file, options.url);
  options.complete_func({ result: true });
  options.complete_func({ result: false });
  assert.equal(results.length, 1);
  assert.equal(results[0][0], true);
  state.service.onInit(options.param);
  state.now = 16000;
  sensors[0].value = 120;
  sensors[0].hr();
  state.now = 31000;
  sensors[1].value = 30;
  sensors[1].alt();
  assert.equal(context.resumeBackground(session), 2);
  assert.equal(session.hrCount, 1);
  assert.equal(session.current.startAltitude, 30);
  assert.equal(session.trace.length, 2);
  assert.equal(context.resumeBackground(session), 0);
  assert.equal(session.hrCount, 1);
  state.service.onDestroy();
  assert.equal(sensors[0].hr, null);
  assert.equal(sensors[1].alt, null);
});

test('permission denial, failed return and failed completion report once', () => {
  for (const kind of ['denied', 'return', 'completion']) {
    const { state, context, session } = setup();
    const results = [];
    if (kind === 'denied') state.permission = [0];
    if (kind === 'return') state.startCode = 3;
    context.startBackground(session, (...args) => results.push(args));
    if (kind === 'denied') state.permissionCallback([1]);
    else state.calls[0].complete_func({ result: false });
    assert.equal(results.length, 1);
    assert.equal(results[0][0], false);
  }
});

test('late permission and start callbacks cannot revive a cancelled request', () => {
  const { state, context, session } = setup();
  state.permission = [0];
  const results = [];
  context.startBackground(session, ok => results.push(ok));
  context.stopBackground();
  state.permissionCallback([2]);
  assert.equal(state.calls.length, 0);
  state.permission = [2];
  context.startBackground(session, ok => results.push(ok));
  context.stopBackground();
  const stops = state.stops;
  state.calls[0].complete_func({ result: true });
  assert.equal(state.stops, stops);
  assert.deepEqual(results, [false, false]);
});

test('missing, corrupt, stale, paused and finished checkpoints are ignored', () => {
  const { state, context, session } = setup();
  state.now = 60000;
  for (const file of ['', '{', 'null', JSON.stringify({ startedAt: 99, from: 1000, samples: [] })]) {
    state.file = file;
    assert.equal(context.resumeBackground(session), 0);
  }
  checkpoint(state, [[16000, 100, 2]], { from: 999 });
  assert.equal(context.resumeBackground(session), 0);
  checkpoint(state, [[16000, 100, 2]]);
  session.phase = 'paused';
  assert.equal(context.resumeBackground(session), 0);
  session.phase = 'finished';
  assert.equal(context.resumeBackground(session), 0);
  assert.equal(session.hrCount, 0);
});

test('replay excludes duplicates, foreground samples, pause intervals and invalid rows', () => {
  const { state, context, session } = setup();
  state.now = 90000;
  session.traceSeenAt = 16000;
  session.pauses = [[30000, 50000]];
  checkpoint(state, [[16000, 100, 2], [31000, 110, 3], null, [61000, 120, 4], [61000, 120, 4], [90001, 120, 4]]);
  assert.equal(context.resumeBackground(session), 1);
  assert.equal(session.hrCount, 1);
  assert.equal(context.resumeBackground(JSON.parse(JSON.stringify(session))), 0);
});

test('service only writes off-screen or AOD, ignores write failures, and expires', () => {
  const { state, sensors } = setup();
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000 }));
  state.screen = 1;
  state.now = 16000;
  sensors[0].value = 100;
  sensors[0].hr();
  assert.equal(state.file, '');
  state.unwritable = true;
  state.screen = 2;
  sensors[2].minute();
  assert.equal(state.file, '');
  state.unwritable = false;
  state.screen = 1;
  state.scene = 3;
  sensors[2].minute();
  assert.equal(JSON.parse(state.file).samples.length, 1);
  state.now = 86401000;
  sensors[2].minute();
  assert.equal(state.exits, 1);
  assert.equal(sensors[0].hr, null);
  assert.equal(sensors[1].alt, null);
  sensors[2].minute();
  assert.equal(state.exits, 1);
});

test('service checkpoint stays bounded and rejects invalid startup', () => {
  const { state, sensors } = setup();
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000 }));
  for (let i = 1; i <= 1450; i++) {
    state.now = 1000 + i * 15000;
    sensors[0].value = 120;
    sensors[0].hr();
  }
  assert.equal(JSON.parse(state.file).samples.length, 1440);
  state.service.onDestroy();
  state.service.onInit('bad');
  assert.equal(state.exits, 1);
});


test('start accepts callback-based implementations without stopping an existing service', () => {
  for (const code of [0, true, undefined]) {
    const { state, context, session } = setup();
    state.startCode = code;
    const results = [];
    context.startBackground(session, ok => results.push(ok));
    assert.equal(state.stops, 0);
    assert.equal(results.length, 0);
    state.calls[0].complete_func({ result: true });
    assert.deepEqual(results, [true]);
    context.stopBackground();
  }
});

test('replacing a permission request ignores its stale grant', () => {
  const { state, context, session } = setup();
  state.permission = [0];
  context.startBackground(session, () => {});
  const oldGrant = state.permissionCallback;
  context.startBackground(session, () => {});
  oldGrant([2]);
  assert.equal(state.calls.length, 0);
  state.permissionCallback([2]);
  assert.equal(state.calls.length, 1);
  assert.equal(state.stops, 0);
});

test('either sensor can fail independently and heart rates above 254 are discarded', () => {
  for (const failure of ['heart', 'altitude']) {
    const { state, sensors, context, session } = setup(failure);
    state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000 }));
    state.now = 16000;
    sensors[0].value = failure === 'heart' ? 50 : 120;
    if (failure === 'heart') sensors[0].alt();
    else sensors[0].hr();
    assert.equal(context.resumeBackground(session), 1);
    assert.equal(session.hrCount, failure === 'heart' ? 0 : 1);
    state.service.onDestroy();
  }
  const { state, sensors, context, session } = setup();
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000 }));
  state.now = 16000;
  sensors[0].value = 255;
  sensors[0].hr();
  assert.equal(state.file, '');
  checkpoint(state, [[16000, 255, null]]);
  assert.equal(context.resumeBackground(session), 0);
});

test('system restart retains matching checkpoints and rejects other service generations', () => {
  const { state, sensors } = setup();
  checkpoint(state, [[16000, 120, null]]);
  state.now = 31000;
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000 }));
  sensors[1].value = 40;
  sensors[1].alt();
  assert.deepEqual(JSON.parse(state.file).samples, [[16000, 120, null], [31000, null, 40]]);
  state.service.onDestroy();
  state.now = 61000;
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 46000 }));
  sensors[3].value = 100;
  sensors[3].hr();
  assert.deepEqual(JSON.parse(state.file).samples, [[61000, 100, null]]);
});


test('permission request return 1 fails once without waiting for a grant', () => {
  const { state, context, session } = setup();
  state.permission = [0];
  state.permissionCode = 1;
  const results = [];
  context.startBackground(session, ok => results.push(ok));
  state.permissionCallback([2]);
  assert.deepEqual(results, [false]);
  assert.equal(state.calls.length, 0);
});


test('minute polling checkpoints altitude without reading HR or inventing missing callbacks', () => {
  const { state, sensors, context, session } = setup();
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000 }));
  sensors[0].value = 125;
  sensors[1].value = 42;
  state.now = 61000;
  sensors[2].minute();
  assert.deepEqual(JSON.parse(state.file).samples, [[61000, null, 42]]);
  assert.equal(state.writes, 1);
  state.now = 121000;
  sensors[2].minute();
  assert.equal(state.writes, 2);
  assert.equal(context.resumeBackground(session), 2);
  assert.equal(session.hrCount, 0);
  assert.equal(state.hrReads, 0);
  assert.equal(state.outsideHrReads, 0);
});

test('minute polling keeps altitude independent of failed HR callbacks', () => {
  const { state, sensors } = setup();
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000 }));
  sensors[0].value = 120;
  sensors[0].readError = true;
  state.now = 60000;
  sensors[0].hr();
  sensors[1].value = 50;
  state.now = 61000;
  sensors[2].minute();
  assert.deepEqual(JSON.parse(state.file).samples, [[61000, null, 50]]);
  assert.equal(state.hrReads, 1);
  assert.equal(state.outsideHrReads, 0);
});

test('minute polling validates altitude bounds and discards stale pending HR', () => {
  const { state, sensors } = setup();
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000 }));
  state.now = 2000;
  sensors[0].value = 120;
  sensors[0].hr();
  sensors[1].value = 9001;
  state.now = 61000;
  sensors[2].minute();
  assert.deepEqual(JSON.parse(state.file).samples, []);
  sensors[1].value = -501;
  state.now = 121000;
  sensors[2].minute();
  assert.deepEqual(JSON.parse(state.file).samples, []);
  sensors[1].value = -500;
  state.now = 181000;
  sensors[2].minute();
  assert.deepEqual(JSON.parse(state.file).samples, [[181000, null, -500]]);
  assert.equal(state.hrReads, 1);
  assert.equal(state.outsideHrReads, 0);
});

test('event buffers expire independently before later sensor updates', () => {
  const { state, sensors } = setup();
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000 }));
  state.now = 2000;
  sensors[0].value = 120;
  sensors[0].hr();
  state.now = 61000;
  sensors[1].value = 0;
  sensors[1].alt();
  assert.deepEqual(JSON.parse(state.file).samples, [[61000, null, 0]]);
});


test('opt-in pressure alone checkpoints periodically and recovers advisory once', () => {
  const { state, sensors, context, session } = setup();
  session.pressureAlert = true;
  context.startBackground(session, () => {});
  assert.equal(JSON.parse(state.calls[0].param).pressureAlert, true);
  state.service.onInit(state.calls[0].param);
  state.now = 61000;
  sensors[1].pressure = 1000;
  sensors[2].minute();
  state.now = 121000;
  sensors[1].pressure = 996;
  sensors[2].minute();
  assert.deepEqual(JSON.parse(state.file).samples, [[61000, null, null, 1000], [121000, null, null, 996]]);
  assert.equal(state.writes, 2);
  assert.equal(state.vibrations, 1);
  assert.equal(context.resumeBackground(session), 2);
  assert.equal(session.hrCount, 0);
  assert.equal(session.trace, undefined);
  assert.equal(session.pressure.lastAlertAt, 121000);
  assert.equal(session.pressure.lastAlertDrop, 4);
  assert.equal(context.resumeBackground(session), 0);
  assert.equal(session.pressure.peaks.length, 2);
});

test('pressure capture stays opt-in and handles throwing or invalid pressure getters', () => {
  const { state, sensors } = setup();
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000 }));
  sensors[1].pressure = 1000;
  state.now = 61000;
  sensors[2].minute();
  assert.deepEqual(JSON.parse(state.file).samples, []);
  state.service.onDestroy();
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000, pressureAlert: true }));
  sensors[4].getAirPressure = () => { throw Error(); };
  sensors[3].value = 120;
  state.now = 121000;
  sensors[3].hr();
  sensors[5].minute();
  assert.deepEqual(JSON.parse(state.file).samples, [[121000, 120, null]]);
});

test('pressure replay rejects stale highs and works independently of trace watermark', () => {
  const { state, context, session } = setup();
  session.pressureAlert = true;
  state.now = 11000000;
  session.traceSeenAt = state.now;
  checkpoint(state, [[61000, null, null, 1000], [10900000, null, null, 996]]);
  context.resumeBackground(session);
  assert.equal(session.pressure.drop, 0);
  assert.equal(session.pressure.lastAlertAt, undefined);
  checkpoint(state, [[10900000, null, null, 996], [11000000, null, null, 992]]);
  context.resumeBackground(session);
  assert.equal(session.pressure.lastAlertAt, 11000000);
});


test('background advisory uses foreground peaks and restart replay does not repeat vibration', () => {
  const { state, context, sensors, session } = setup();
  session.pressureAlert = true;
  recordPressure(session, 0, 1000);
  context.startBackground(session, () => {});
  const param = state.calls[0].param;
  state.service.onInit(param);
  sensors[1].pressure = 996;
  state.now = 61000;
  sensors[2].minute();
  assert.equal(state.vibrations, 1);
  state.service.onDestroy();
  state.service.onInit(param);
  sensors[4].pressure = 995;
  state.now = 121000;
  sensors[5].minute();
  assert.equal(state.vibrations, 1);
  sensors[4].pressure = 999;
  state.now = 181000;
  sensors[5].minute();
  sensors[4].pressure = 996;
  state.now = 241000;
  sensors[5].minute();
  assert.equal(state.vibrations, 2);
});


test('recent HR events cannot starve minute pressure checkpoints or duplicate HR', () => {
  const { state, sensors } = setup();
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000, pressureAlert: true }));
  sensors[0].value = 120;
  sensors[1].pressure = 1000;
  state.now = 60000;
  sensors[0].hr();
  state.now = 61000;
  sensors[2].minute();
  assert.deepEqual(JSON.parse(state.file).samples, [[60000, 120, null], [61000, null, null, 1000]]);
});


test('minute tick coalesces latest unconsumed callback HR once without rereading it', () => {
  const { state, sensors, context, session } = setup();
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000 }));
  state.now = 2000; sensors[0].value = 120; sensors[0].hr();
  state.now = 3000; sensors[0].value = 125; sensors[0].hr();
  assert.equal(state.writes, 0);
  sensors[1].value = 42;
  state.now = 16000; sensors[2].minute();
  assert.deepEqual(JSON.parse(state.file).samples, [[16000, 125, 42]]);
  assert.equal(state.writes, 1);
  state.now = 76000; sensors[2].minute();
  assert.deepEqual(JSON.parse(state.file).samples, [[16000, 125, 42], [76000, null, 42]]);
  assert.equal(state.writes, 2);
  assert.equal(state.hrReads, 2); assert.equal(state.outsideHrReads, 0);
  context.resumeBackground(session); assert.equal(session.hrCount, 1);
});

test('pending HR freshness includes exactly 15 seconds and rejects older measurements', () => {
  for (const age of [15000, 15001]) {
    const { state, sensors } = setup();
    state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000 }));
    state.now = 2000; sensors[0].value = 120; sensors[0].hr();
    sensors[1].value = 42;
    state.now = 2000 + age; sensors[2].minute();
    assert.deepEqual(JSON.parse(state.file).samples, [[state.now, age === 15000 ? 120 : null, 42]]);
    assert.equal(state.writes, 1);
    assert.equal(state.hrReads, 1); assert.equal(state.outsideHrReads, 0);
  }
});

test('callback HR respects valid bounds while minute handlers never invoke its getter', () => {
  for (const value of [0, -1, 255, NaN, Infinity, undefined, 1, 254]) {
    const { state, sensors } = setup();
    state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000 }));
    state.now = 2000; sensors[0].value = value; sensors[0].hr();
    state.now = 16000; sensors[2].minute();
    assert.deepEqual(JSON.parse(state.file).samples, value === 1 || value === 254 ? [[16000, value, null]] : []);
    assert.equal(state.hrReads, 1); assert.equal(state.outsideHrReads, 0);
  }
});

test('minute pressure flush preserves fresh pending HR even after a recent altitude event', () => {
  const { state, sensors, context, session } = setup();
  state.service.onInit(JSON.stringify({ startedAt: 0, from: 1000, pressureAlert: true }));
  sensors[1].value = 42;
  state.now = 59000; sensors[1].alt();
  state.now = 60000; sensors[0].value = 120; sensors[0].hr();
  sensors[1].getAltitude = () => { throw Error('Unavailable'); };
  sensors[1].pressure = 1000;
  const before = state.writes;
  state.now = 61000; sensors[2].minute();
  assert.equal(state.writes, before + 1);
  assert.deepEqual(JSON.parse(state.file).samples, [[59000, null, 42], [61000, 120, null, 1000]]);
  state.now = 121000; sensors[2].minute();
  assert.deepEqual(JSON.parse(state.file).samples[2], [121000, null, null, 1000]);
  assert.equal(state.hrReads, 1); assert.equal(state.outsideHrReads, 0);
  context.resumeBackground(session); assert.equal(session.hrCount, 1);
});


test('strict strap background omits wrist entirely while altitude and pressure remain independent', () => {
  const { state, sensors, context, session } = setup();
  session.pressureAlert = true;
  context.startBackground(session, () => {}, true);
  const param = JSON.parse(state.calls[0].param); assert.equal(param.strapOnly, true);
  state.service.onInit(JSON.stringify(param));
  assert.equal(sensors.length, 2); assert.equal(sensors.some(sensor => sensor.hr), false);
  state.now = 61000; sensors[0].value = 50; sensors[0].pressure = 1000; sensors[1].minute();
  assert.equal(state.hrReads, 0); assert.equal(state.writes, 1);
  assert.deepEqual(JSON.parse(state.file).samples[0], [61000, null, 50, 1000]);
  assert.equal(context.resumeBackground(session), 1); assert.equal(session.hrCount, 0);
  assert.equal(state.traceSamples[0].hrSource, undefined); assert.equal(session.pressure.lastAt, 61000);
  state.service.onDestroy(); assert.equal(sensors[0].alt, null);
});

test('default wrist replay tags only actual valid HR as watch without identities or repeated imports', () => {
  const { state, context, session } = setup(); state.now = 90000;
  checkpoint(state, [[16000, 150, null], [31000, null, 20], [46000, 255, 30], [61000, 100.5, 40]]);
  assert.equal(context.resumeBackground(session), 4);
  assert.deepEqual(state.traceSamples.map(sample => sample.hrSource), ['watch', undefined, undefined, undefined]);
  assert.equal(session.hrCount, 1); assert.equal(context.resumeBackground(session), 0);
  assert.equal(JSON.stringify(state.traceSamples).includes('address'), false);
});
