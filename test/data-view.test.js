import test from 'node:test';
import assert from 'node:assert/strict';
import { dataViews } from '../common/data-view.js';
import { createSession, startAttempt, finishAttempt, recordSample, pauseSession, resumeSession } from '../common/session.js';

const saved = {};
function page(session = {}) {
  const target = { session: { ...createSession('Indoor', 0), ...session }, dataStorage: { getItem(key) { return saved[key] || null; }, setItem(key, value) { saved[key] = value; } }, view: 'data', fields: [], buttons: [], widgets: [], dynamic: {}, dataTextProperty: 'text', render() { this.renderCount = (this.renderCount || 0) + 1; }, show(view) { this.view = view; } };
  target.text = (text, y, size, color, key) => { target.fields.push({ text, y, key }); if (key) target.dynamic[key] = { setProperty: (_, value) => { target.dynamic[key].value = value; } }; };
  target.button = (text, y, fn, primary, x, w) => { const widget = { label: text, setProperty(_, value) { this.label = value; } }; target.widgets.push(widget); target.buttons.push({ text, y, x, w, fn, widget }); };
  return Object.assign(target, dataViews);
}

test('ordinary page has stable dates, compact metrics, and next/back controls', () => {
  const p = page(); p.initDataSensors({}); p.dataView();
  const all = p.fields.map(f => f.text).join(' ');
  assert.match(all, /Time: \d\d:\d\d:\d\d/); assert.match(all, /Day: \d{4}-\d\d-\d\d/);
  assert.ok(p.fields.every(f => f.y >= 42 && f.y <= 310));
  assert.deepEqual(p.buttons.map(b => b.text), ['Next', 'Back']);
  assert.equal(p.buttons[0].y, 362); assert.equal(p.buttons[0].x, 95); assert.equal(p.buttons[0].w, 140);
  p.buttons[1].fn(); assert.equal(p.view, 'menu');
});

test('native workout page retains formatted strings and cycles with ordinary pages', () => {
  const p = page({ nativeWorkout: { duration: '12:34', calories: '45 kcal', altitude: '100 m', total_up_altitude: '25 m' } });
  p.workoutForeground = true; p.initDataSensors({}); p.dataView();
  assert.deepEqual(p.fields.filter(f => f.key).map(f => f.text), ['Native duration: 12:34', 'Native calories: 45 kcal', 'Native altitude: 100 m', 'Native ascent: 25 m', 'Finish both logs separately']);
  p.buttons[0].fn(); assert.equal(p.dataState.page, 1);
  p.dataState.page = 5; assert.equal(p.dataPageFields(Date.now()).length, 5);
  p.dataState.page = 0; p.dataView(); assert.match(p.fields[p.fields.length - 5].text, /Native duration/);
});

test('custom final page cycles four selected fields and persists indexes per mode', () => {
  const p = page(); p.initDataSensors({}); p.dataState.page = 5; p.dataView();
  assert.equal(p.fields.length, 1);
  assert.equal(p.fields[0].text, 'TAP TO CHANGE');
  assert.equal(p.buttons.length, 6);
  p.buttons[0].fn();
  assert.notEqual(p.dataStorage.getItem('crux-data-Indoor'), null);
  assert.equal(p.customDataFields[0], 1);
  const again = page(); again.initDataSensors({});
  assert.equal(again.customDataFields[0], 1);
  const otherMode = page({ ...createSession('Outdoor', 0) }); otherMode.initDataSensors({});
  assert.equal(otherMode.customDataFields[0], 0);
});

test('custom page updates live time and stays in place when HR zones first appear', () => {
  const p = page();
  p.initDataSensors({ Workout: class { getUserHrZoneSettings() { return { range: [100, 120, 140, 160, 180, 200] }; } } });
  p.customDataFields[0] = 0;
  p.dataState.page = 5;
  p.dataView();
  const before = p.dynamic.data0.label;
  p.updateData(Date.now() + 2000);
  assert.notEqual(p.dynamic.data0.label, before);
  p.hr = 120; p.hrAt = Date.now();
  p.sampleData(Date.now());
  assert.equal(p.session.hrZones.range.length, 6);
  assert.equal(p.dataState.page, 6);
  assert.equal(p.renderCount, 1);
  assert.match(p.displayedDataFields(Date.now())[0], /Time:/);
});

test('session totals render actual current and completed attempt data', () => {
  const s = createSession('Boulder', 0); startAttempt(s, 1000);
  recordSample(s, { heartRate: 100, altitude: 5 }); recordSample(s, { heartRate: 120, altitude: 8 }); finishAttempt(s, 5000); startAttempt(s, 6000);
  const p = page(s); p.initDataSensors({}); p.dataState.page = 1;
  assert.match(p.dataPageFields(7000).join(' '), /Now route: #2 0:01/);
  assert.match(p.dataPageFields(7000).join(' '), /Last route: #1 0:04/);
  p.dataState.page = 2; assert.match(p.dataPageFields(7000).join(' '), /Ascent total: 3 m/);
});

test('sensor failures are independent and training load and VO2 are validated separately', () => {
  const p = page(); p.initDataSensors({
    Battery: class { getCurrent() { throw Error(); } },
    BodyTemperature: class { getCurrent() { return { current: 34.6, time: 1700000000000 }; } },
    Workout: class { getStatus() { return { trainingLoad: 25, vo2Max: NaN }; } },
  }); p.sampleData(1700000000000);
  assert.equal(p.dataBattery, null); assert.deepEqual(p.dataState.workout, { trainingLoad: 25, vo2Max: null });
  p.dataState.page = 4;
  assert.match(p.dataPageFields(1700000000000).join(' '), /Skin °C now\/avg: 34.6 °C \/ 34.6 °C/);
  assert.match(p.dataPageFields(1700000000000).join(' '), /Session kcal: —/);
});

test('session calorie deltas accumulate but skip paused, stale, and day-rollover gaps', () => {
  let value = 100; const p = page(); p.initDataSensors({ Calorie: class { getCurrent() { return value; } } });
  p.sampleData(1700000000000); assert.equal(p.session.calorieDelta, undefined);
  value = 110; p.dataState.lastPoll = 0; p.sampleData(1700000060000); assert.equal(p.session.calorieDelta, 10);
  value = 120; p.dataState.lastPoll = 0; p.sampleData(1700000120000); assert.equal(p.session.calorieDelta, 20);
  p.session.phase = 'paused'; value = 900; p.dataState.lastPoll = 0; p.sampleData(1700000180000);
  p.session.phase = 'rest'; value = 910; p.dataState.lastPoll = 0; p.sampleData(1700000240000); assert.equal(p.session.calorieDelta, 20);
  value = 920; p.dataState.lastPoll = 0; p.sampleData(1700000400000); assert.equal(p.session.calorieDelta, 20);
  p.dataState.lastPoll = 0; p.sampleData(new Date('2024-01-02T00:01:00Z').getTime());
  value = 2; p.dataState.lastPoll = 0; p.sampleData(new Date('2024-01-02T00:02:00Z').getTime()); assert.equal(p.session.calorieDelta, 20);
  p.closeData(); assert.equal(p.dataState.lastPoll, 0);
});

test('HR zone settings require valid ordered ranges and time only counts consecutive fresh active samples', () => {
  const p = page(); let reads = 0;
  p.initDataSensors({ Workout: class { getUserHrZoneSettings() { reads += 1; return { range: [100, 120, 140, 160, 180, 200] }; } } });
  p.hr = 105; p.hrAt = 1000; p.sampleData(1000);
  p.hr = 110; p.hrAt = 2000; p.sampleData(2000);
  assert.deepEqual(p.session.hrZones.ms, [1000, 0, 0, 0, 0]);
  p.hr = 150; p.hrAt = 3000; p.sampleData(3000);
  assert.deepEqual(p.session.hrZones.ms, [1000, 1000, 0, 0, 0]);
  p.hr = 170; p.hrAt = 10000; p.sampleData(10000);
  assert.deepEqual(p.session.hrZones.ms, [1000, 1000, 0, 0, 0]);
  p.hr = 180; p.hrAt = 11000; p.sampleData(11000);
  assert.equal(p.session.hrZones.ms[3], 1000);
  assert.equal(reads, 1);
  p.closeData(); p.hr = 110; p.hrAt = 12000; p.sampleData(12000);
  assert.equal(p.session.hrZones.ms.reduce((sum, value) => sum + value, 0), 3000);
});

test('paused data duration freezes and unsupported or invalid zones stay absent', () => {
  const s = createSession('Boulder', 0); startAttempt(s, 1000); pauseSession(s, 3000);
  const p = page(s); p.initDataSensors({ Workout: class { getUserHrZoneSettings() { return { range: [100, 90, 120, 130, 140, 150] }; } } });
  const fields = p.dataPageFields(9000).join(' ');
  assert.match(fields, /Active: 0:03/);
  p.sampleData(100000); assert.equal(p.session.hrZones, undefined);
  p.sampleData(160000); assert.equal(p.dataState.workout, null);
  resumeSession(s, 10000);
});

test('native workout strings remain literal, stale altitude is hidden, and outdoor distance sums phases', () => {
  const s = createSession('Outdoor', 0); s.nativeWorkout = { duration: '12:34', calories: '45 kcal', altitude: '100 m', total_up_altitude: '25 m' };
  startAttempt(s, 1000); recordSample(s, { altitude: 10, heartRate: 90 }); recordSample(s, { altitude: 15, heartRate: 110, fallM: 2 });
  const p = page(s); p.workoutForeground = false; p.lastAltitude = 500; p.altAt = 0;
  p.initDataSensors({ Workout: class { getStatus() { return { trainingLoad: -1, vo2Max: 42 }; } } }); p.sampleData(100000);
  assert.deepEqual(p.dataState.workout, { trainingLoad: null, vo2Max: 42 });
  p.dataState.page = 2; const view = p.dataPageFields(100000).join(' ');
  assert.match(view, /Now ascent: 5 m/); assert.match(view, /Falls: 1/); assert.match(view, /Altitude: —/);
  p.session.phaseStats = { approach: { distanceM: 20, gpsCount: 1 }, climb: { distanceM: 30, gpsCount: 1, gainM: 5, lossM: 1, altCount: 2 } };
  p.dataState.page = 3; assert.match(p.dataPageFields(100000).join(' '), /Outdoor dist: 50 m/);
});

test('phase distance, gain, loss, and GPS count are blank without measurements', () => {
  const p = page({ ...createSession('Outdoor', 0), phaseStats: { rest: { distanceM: 0, gainM: 0, lossM: 0, gpsCount: 0, altCount: 0 } } });
  p.initDataSensors({}); p.dataState.page = 3;
  const fields = p.dataPageFields(1000).join(' ');
  assert.match(fields, /Outdoor dist: —/);
  assert.match(fields, /Phase gain: —/);
  assert.match(fields, /Phase loss: —/);
  assert.match(fields, /GPS fixes: —/);
});
