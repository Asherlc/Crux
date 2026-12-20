import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { dataViews } from '../common/data-view.js';
import { createSession, startAttempt, finishAttempt, recordSample, pauseSession, resumeSession, finishSession, getTotals, setPhase, markTravelLap, recordTrace } from '../common/session.js';
import { sampleMountain } from '../common/mountain.js';
import { validZoneRange, recordedZoneTimes, validZoneStats } from '../common/load.js';
import { loadDays, zoneLoad } from '../common/load.js';
import { localDay } from '../common/analytics.js';
import { activityFields, profileZoneRange } from '../common/activity.js';

test('Data ascent distinguishes missing, zero, partial and complete heights including the active climb', () => {
  for (const [heights, expected] of [
    [[], '0 m'], [[null], '—'], [[0], '0 m'], [[4.86, null], '≥4.8 m'], [[4.86], '4.9 m'], [[0, null], '≥0 m']
  ]) {
    const s = createSession('Indoor', 0);
    heights.forEach((height, index) => {
      startAttempt(s, index * 1000);
      finishAttempt(s, (index + 1) * 1000, height === null ? {} : { ascentM: height });
    });
    const p = page(s);
    p.dataPages(10000);
    assert.equal(p.dataValues.ascent, expected);
  }
  const s = createSession('Indoor', 0);
  startAttempt(s, 0);
  const p = page(s); p.session = s; p.dataPages(1000);
  assert.equal(p.dataValues.ascent, '—');
  assert.equal(p.dataValues.nowAscent, '—');
  recordSample(s, { altitude: 10 }); p.dataPages(1000);
  assert.equal(p.dataValues.ascent, '0 m');
  assert.equal(p.dataValues.nowAscent, '0 m');
  finishAttempt(s, 1000); startAttempt(s, 1000); finishAttempt(s, 2000); startAttempt(s, 2000);
  recordSample(s, { altitude: 0 }); recordSample(s, { altitude: 4.86 }); p.dataPages(3000);
  assert.equal(p.dataValues.ascent, '≥4.8 m');
  assert.equal(p.dataValues.nowAscent, '4.9 m');
});

const saved = {};
function page(session = {}) {
  const target = { session: { ...createSession('Indoor', 0), ...session }, dataStorage: { getItem(key) { return saved[key] || null; }, setItem(key, value) { saved[key] = value; } }, view: 'data', fields: [], buttons: [], widgets: [], dynamic: {}, dataTextProperty: 'text', render() { this.renderCount = (this.renderCount || 0) + 1; }, show(view) { this.view = view; } };
  target.text = (text, y, size, color, key) => { target.fields.push({ text, y, key, size }); if (key) target.dynamic[key] = { setProperty: (_, value) => { target.dynamic[key].value = value; } }; };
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
  assert.deepEqual(p.fields.filter(f => /^data\d+$/.test(f.key || '')).map(f => f.text), ['Native duration: 12:34', 'Native calories: 45 kcal', 'Native altitude: 100 m', 'Native ascent: 25 m', 'Finish both logs separately']);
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
  p.dataState.page = 2; assert.match(p.dataPageFields(7000).join(' '), /Ascent total: ≥3 m/);
  recordSample(s, { altitude: 8 });
  assert.match(p.dataPageFields(7000).join(' '), /Ascent total: 3 m/);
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

test('manual max HR thresholds lock before device thresholds and Hangboard keeps device zones', () => {
  const p = page(); let reads = 0;
  p.activityProfile = { pages: [], maxHr: 183 };
  p.initDataSensors({ Workout: class { getUserHrZoneSettings() { reads += 1; return { range: [100, 120, 140, 160, 180, 200] }; } } });
  p.sampleData(1000);
  assert.deepEqual(p.session.hrZones.range, [92, 110, 128, 146, 165, 183]);
  assert.equal(p.session.hrZoneSource, 'manual');
  p.activityProfile.maxHr = 200; p.sampleData(2000);
  assert.deepEqual(p.session.hrZones.range, [92, 110, 128, 146, 165, 183]);
  assert.equal(reads, 0);
  const odd = page(); odd.activityProfile = { pages: [], maxHr: 165 }; odd.initDataSensors({}); odd.sampleData(1000);
  assert.deepEqual(odd.session.hrZones.range, [83, 99, 116, 132, 149, 165]);

  const hang = page({ ...createSession('Hangboard', 0), mode: 'Hangboard' });
  hang.activityProfile = { pages: [], maxHr: 200 };
  hang.initDataSensors({ Workout: class { getUserHrZoneSettings() { return { range: [100, 120, 140, 160, 180, 200] }; } } });
  hang.sampleData(1000);
  assert.deepEqual(hang.session.hrZones.range, [100, 120, 140, 160, 180, 200]);
  assert.equal(hang.session.hrZoneSource, 'device');
});

test('HR interval coverage includes below-zone time and uses distinct sample timestamps only', () => {
  const p = page();
  p.initDataSensors({ Workout: class { getUserHrZoneSettings() { return { range: [100, 120, 140, 160, 180, 200] }; } } });
  p.hr = 90; p.hrAt = 1000; p.sampleData(1000);
  p.hr = 99; p.hrAt = 2000; p.sampleData(2000);
  assert.equal(p.session.hrCoverageMs, 1000);
  assert.deepEqual(p.session.hrZones.ms, [0, 0, 0, 0, 0]);
  assert.equal(p.dataPages(2000) && p.dataValues.zoneLoad, '0 AU');
  p.hr = 101; p.hrAt = 3000; p.sampleData(3000);
  assert.equal(p.session.hrCoverageMs, 2000);
  assert.deepEqual(p.session.hrZones.ms, [1000, 0, 0, 0, 0]);
  p.hr = 110; p.sampleData(4000); // a held sensor timestamp contributes no second interval
  assert.equal(p.session.hrCoverageMs, 2000);
  p.hr = 110; p.hrAt = 9000; p.sampleData(9000); // stale gap starts a new pair
  assert.equal(p.session.hrCoverageMs, 2000);
  p.hrAt = 10000; p.sampleData(16001); // stale current sample is discarded
  assert.equal(p.session.hrCoverageMs, 2000);
});

test('HR sample pair can span five seconds when the current reading is fresh', () => {
  const p = page();
  p.initDataSensors({ Workout: class { getUserHrZoneSettings() { return { range: [100, 120, 140, 160, 180, 200] }; } } });
  p.hr = 120; p.hrAt = 1000; p.sampleData(1000);
  p.hrAt = 6000; p.sampleData(6100);
  assert.equal(p.session.hrCoverageMs, 5000);
});

test('legacy zone totals without coverage retain their old meaning', () => {
  const p = page(); p.initDataSensors({});
  p.session.hrZones = { range: [100, 120, 140, 160, 180, 200], ms: [60000, 0, 0, 0, 0] };
  p.hr = 90; p.hrAt = 1000; p.sampleData(1000);
  p.hrAt = 2000; p.sampleData(2000);
  assert.equal(Object.prototype.hasOwnProperty.call(p.session, 'hrCoverageMs'), false);
  assert.deepEqual(p.session.hrZones.ms, [60000, 0, 0, 0, 0]);
  assert.equal(p.dataPages(2000) && p.dataValues.zoneLoad, '1 AU');
});

test('malformed cached zone records render as unavailable without throwing', () => {
  const p = page(); p.initDataSensors({});
  for (const hrZones of [{}, { range: [100, 120, 140, 160, 180, 200] }, { ms: [0, 0, 0, 0, 0] },
    { range: [100, 120, 140, 160, 180, 200], ms: [0, -1, 0, 0, 0] }]) {
    p.session.hrZones = hrZones;
    assert.doesNotThrow(() => p.dataPages(1000));
    assert.equal(p.dataValues.zone, '—');
    assert.equal(p.dataValues.zoneLoad, '—');
    assert.equal(p.dataPages(1000).length, 5);
  }
});

test('focus loss, invalid samples and closeData break HR coverage intervals', () => {
  const p = page();
  p.initDataSensors({ Workout: class { getUserHrZoneSettings() { return { range: [100, 120, 140, 160, 180, 200] }; } } });
  p.hr = 120; p.hrAt = 1000; p.sampleData(1000);
  p.hrAt = 2000; p.sampleData(2000);
  assert.equal(p.session.hrCoverageMs, 1000);
  p.focusLost = true; p.hrAt = 3000; p.sampleData(3000);
  p.focusLost = false; p.hrAt = 4000; p.sampleData(4000);
  assert.equal(p.session.hrCoverageMs, 1000);
  p.hr = 0; p.hrAt = 5000; p.sampleData(5000);
  p.hr = 120; p.hrAt = 6000; p.sampleData(6000);
  assert.equal(p.session.hrCoverageMs, 1000);
  p.closeData(); p.hrAt = 7000; p.sampleData(7000);
  assert.equal(p.session.hrCoverageMs, 1000);
  p.hrAt = 8000; p.sampleData(8000);
  assert.equal(p.session.hrCoverageMs, 2000);
  p.session.pausedMs = 500; p.hrAt = 9000; p.sampleData(9000);
  assert.equal(p.session.hrCoverageMs, 2000);
  p.hrAt = 10000; p.sampleData(10000);
  assert.equal(p.session.hrCoverageMs, 3000);
});

test('zone load is available in data values, custom selection pool and built-in zone page', () => {
  const p = page(); p.initDataSensors({});
  p.session.hrZones = { range: [100, 120, 140, 160, 180, 200], ms: [60000, 0, 0, 0, 0] };
  p.session.hrCoverageMs = 60000;
  p.dataState.page = 5;
  const rows = p.dataPageFields(1000);
  assert.equal(rows.length, 6);
  assert.equal(rows[5], 'Zone load: 1 AU');
  assert.equal(p.dataValues.zoneLoad, '1 AU');
  assert.equal(p.customFieldPool(1000).length, 28);
  assert.equal(p.customFieldPool(1000)[27], 'Zone load: 1 AU');
  p.dataState.page = p.phonePageCount() + p.nativePageCount() + p.standardPageCount();
  p.customDataFields = [27, 0, 1, 2]; p.fields = []; p.widgets = []; p.dynamic = {}; p.buttons = [];
  p.dataView();
  assert.match(p.buttons[0].text, /Zone load: 1 AU/);
  p.buttons[0].fn();
  assert.equal(p.customDataFields[0], 0);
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

test('profile pages render first, use activity labels, and keep all 27 legacy labels aligned', () => {
  const p = page(); let reads = [];
  p.dataStorage.getItem = key => { reads.push(key); return null; };
  p.activityProfile = { pages: [['grade'], ['time', 'day'], ['grade', 'hr', 'maxHR']], autoScroll: 0 };
  p.session.grade = '5.9'; p.initDataSensors({}); p.dataView();
  assert.equal(p.fields.find(f => f.key === 'dataHeading').text, 'PAGE 1 / 3');
  assert.ok(p.fields.some(f => f.text === 'Grade'));
  assert.ok(p.fields.some(f => f.text === '5.9'));
  assert.equal(reads.some(key => key.startsWith('crux-activity-')), false);
  const expected = ['time', 'day', 'active', 'climb', 'rest', 'routes', 'currentRoute', 'lastRoute', 'currentHR', 'lastHR', 'sessionHR', 'ascent', 'nowAscent', 'falls', 'altitude', 'distance', 'phaseGain', 'phaseLoss', 'phase', 'gpsFixes', 'battery', 'skin', 'skinRange', 'calories', 'load', 'hr', 'grade'];
  assert.deepEqual(activityFields.slice(0, 27).map(item => item.id), expected);
  assert.deepEqual(p.customFieldPool(Date.now()).slice(0, 27).map(item => item.split(':')[0]), activityFields.slice(0, 27).map(item => item.label));
  p.moveData(1); assert.equal(p.dataState.page, 1);
  p.moveData(-1); assert.equal(p.dataState.page, 0);
});

test('profile rows keep labels across ticks, auto-scroll only configured pages, and standard pages stay put', () => {
  const p = page(); p.activityProfile = { pages: [['grade', 'hr', 'maxHR'], ['time', 'day', 'elapsed']], autoScroll: 3 };
  p.session.grade = '5.9'; p.hr = 120; p.hrAt = Date.now(); p.session.hrMax = 150;
  p.initDataSensors({}); p.dataView();
  const before = p.fields.find(f => f.key === 'data0').text;
  p.updateData(Date.now() + 1000);
  assert.equal(p.dynamic.data0.value, before);
  assert.match(p.dynamic.data0.value, /^Grade: /);
  p.dataState.lastScroll = 1000; p.updateData(5000);
  assert.equal(p.dataState.page, 1);
  p.dataState.page = 2; p.updateData(10000);
  assert.equal(p.dataState.page, 2);
});

test('phone pages precede native pages, effect heading updates, and moveData wraps', () => {
  const p = page({ nativeWorkout: { distance: '1 km' } }); p.activityProfile = { pages: [['grade']], autoScroll: 0 };
  p.workoutForeground = true; let draws = 0; p.drawEffect = () => { draws += 1; };
  p.initDataSensors({}); p.dataView();
  assert.equal(p.fields.find(f => f.key === 'dataHeading').text, 'PAGE 1 / 1');
  p.moveData(1); assert.equal(p.dataState.page, 1);
  assert.match(p.displayedDataFields(Date.now())[0], /Native duration/);
  p.dataState.page = 4; p.fields = []; p.dynamic = {}; p.dataView(); assert.equal(draws, 1);
  assert.equal(p.fields.find(f => f.key === 'dataHeading').text, 'ZEPP EFFECT');
  p.moveData(1); assert.equal(p.dataState.page, 5);
  p.dataState.page = 10; p.moveData(1); assert.equal(p.dataState.page, 0);
});

test('native navigation page is identified and keeps three placeholder rows until data arrives', () => {
  const p = page(); p.workoutForeground = true; p.initDataSensors({}); p.dataState.page = 2; p.dataView();
  assert.equal(p.fields.find(f => f.key === 'dataHeading').text, 'NATIVE NAV');
  assert.deepEqual(p.displayedDataFields(Date.now()), ['No native navigation', '—', '—']);
  p.nativeNavigation = { turn: 'Left', remaining: '2 km remaining', course: 'NW 100°' };
  assert.deepEqual(p.displayedDataFields(Date.now()), ['Left', '2 km remaining', 'NW 100°']);
  p.activityNotice = 'ALERT'; p.activityNoticeUntil = Date.now() + 10000;
  assert.equal(p.dataHeading(Date.now()), 'ALERT');
});

test('elapsed remains wall time, paused phase time freezes, live ascent and fall totals are included', () => {
  const s = createSession('Boulder', 0); startAttempt(s, 1000);
  recordSample(s, { altitude: 10, heartRate: 90 }); recordSample(s, { altitude: 14, heartRate: 100, fallM: 3 });
  pauseSession(s, 5000);
  const p = page(s); p.initDataSensors({}); p.dataState.page = 2;
  const text = p.dataPageFields(20000).join(' ');
  assert.match(text, /Ascent total: 4 m/);
  assert.equal(p.dataValues.maxFall, '3 m');
  p.dataState.page = 0;
  const profile = { pages: [['elapsed', 'phaseTime']], autoScroll: 0 }; p.activityProfile = profile;
  assert.match(p.displayedDataFields(20000)[0], /Elapsed: 0:20/);
  assert.match(p.displayedDataFields(20000)[1], /Phase time: 0:04/);
});

test('activity notice replaces the heading on custom pages and missing loss and falls remain blank', () => {
  const p = page(); p.initDataSensors({}); p.dataState.page = 5;
  p.activityNotice = 'LOW HR'; p.activityNoticeUntil = Date.now() + 10000; p.dataView();
  assert.equal(p.fields.find(f => f.key === 'dataHeading').text, 'LOW HR');
  p.activityProfile = { pages: [['totalLoss', 'maxFall']], autoScroll: 0 };
  p.dataState.page = 0;
  const fields = p.displayedDataFields(Date.now());
  assert.equal(fields[0], 'Loss total: —');
  assert.equal(fields[1], 'Longest fall: —');
});

test('six configured rows update every tick without losing their labels', () => {
  const p = page(); p.activityProfile = { pages: [['time', 'day', 'active', 'climb', 'rest', 'grade']], autoScroll: 0 };
  p.session.grade = 'V2'; p.initDataSensors({}); p.dataView();
  assert.equal(p.fields.filter(f => /^data\d+$/.test(f.key || '')).length, 6);
  assert.ok(p.fields.some(f => f.text === 'Grade: V2'));
  p.session.grade = 'V3'; p.updateData(Date.now() + 1000);
  assert.equal(p.dynamic.data5.value, 'Grade: V3');
});

test('HR-zone metric shows threshold zone number and stale heart rate or altitude as missing', () => {
  const p = page(); p.initDataSensors({});
  p.session.hrZones = { range: [100, 120, 140, 160, 180, 200], ms: [0, 0, 0, 0, 0] };
  p.hr = 155; p.hrAt = 10000; p.lastAltitude = 50; p.altAt = 10000;
  p.activityProfile = { pages: [['zone', 'hr', 'altitude']], autoScroll: 0 };
  assert.match(p.displayedDataFields(11000)[0], /Zone 3/);
  assert.match(p.displayedDataFields(16001)[1], /HR now: —/);
  assert.match(p.displayedDataFields(16001)[2], /Altitude: —/);
});

test('auto-scroll remains on configured pages and pauses with the session', () => {
  const p = page(); p.activityProfile = { pages: [['time'], ['grade']], autoScroll: 3 };
  p.initDataSensors({}); p.dataState.lastScroll = 1000; p.updateData(5000);
  assert.equal(p.dataState.page, 1);
  p.dataState.page = 0; p.session.phase = 'paused'; p.dataState.lastScroll = 1000; p.updateData(10000);
  assert.equal(p.dataState.page, 0);
});

test('named course Data page follows ordinary/HR pages, precedes custom fields and shows fresh distance/gain', () => {
  const p = page(createSession('Outdoor', 0)); p.initDataSensors({});
  p.mapFollowing = 'approach'; p.mapArea = { name: 'Crag approach', waypoints: [{ index: 0, name: 'Water' }] };
  p.gpsEnabled = true; p.courseReadingAt = 1000; p.fixAt = 1000;
  p.mapNextWaypoint = { name: 'Water', metres: 123.4, ascent: 45.6 };
  p.activityProfile = { pages: [['hr']], autoScroll: 0 };
  p.workoutForeground = true;
  p.session.hrZones = { range: [100, 120, 140, 160, 180, 200], ms: [0, 0, 0, 0, 0] };
  assert.equal(p.standardPageCount(), 8);
  p.dataState.page = p.phonePageCount() + p.nativePageCount() + 6;
  assert.equal(p.dataHeading(1000), 'WAYPOINT');
  assert.deepEqual(p.displayedDataFields(1000), ['Crag approach', 'Water', 'Remaining: 123.4 m', 'Gain: 45.6 m']);
  const pool = p.customFieldPool(1000);
  assert.equal(pool.length, 28); assert.equal(pool.some(row => row.includes('Water')), false);
  p.dataState.page += 1;
  assert.equal(p.dataHeading(1000), 'DAYLIGHT');
  p.dataState.page += 1;
  assert.equal(p.displayedDataFields(1000).length, 4);
  assert.equal(p.dataHeading(1000), 'TAP TO CHANGE');
  p.mapNextWaypoint.ascent = null; p.dataState.page -= 2;
  assert.equal(p.displayedDataFields(1000)[3], 'Gain: —');
});

test('course Data never retains distances through pause, blur, stale fix, missing model or stopped following', () => {
  const p = page(createSession('Boulder', 0)); p.initDataSensors({});
  p.mapFollowing = 'approach'; p.mapArea = { name: 'W'.repeat(40), waypoints: [{ index: 0, name: 'Next' }] };
  p.mapNextWaypoint = { name: 'W'.repeat(40), metres: 30, ascent: 0 };
  p.courseReadingAt = 1000; p.fixAt = 1000; p.gpsEnabled = true; p.dataState.page = 5;
  assert.ok(p.dataPageFields(1000)[0].length <= 17);
  assert.equal(p.dataPageFields(1000)[3], 'Gain: 0 m');
  for (const change of [() => { p.session.phase = 'paused'; p.session.pausedAt = 1000; },
    () => { p.focusLost = true; }, () => { p.courseReadingAt = null; }, () => { p.fixAt = -15000; },
    () => { p.gpsEnabled = false; }, () => { p.session.backgroundAt = 1000; }]) {
    p.session.phase = 'rest'; delete p.session.backgroundAt;
    p.focusLost = false; p.courseReadingAt = 1000; p.fixAt = 1000; p.gpsEnabled = true;
    change(); assert.equal(p.dataPageFields(1000)[2], 'Remaining: —'); assert.equal(p.dataPageFields(1000)[3], 'Gain: —');
  }
  p.session.phase = 'rest'; delete p.session.backgroundAt; p.gpsEnabled = true;
  p.courseReadingAt = 1000; p.fixAt = 1000; p.mapNextWaypoint = null;
  assert.equal(p.dataPageFields(1000)[1], 'No next waypoint');
  p.dataView(); p.mapFollowing = null; p.updateData(1001);
  assert.equal(p.dataState.page, 0); assert.equal(p.renderCount, 1);
  assert.equal(p.hasCoursePage(), false);
});

test('course page changes keep custom last and HR-zone insertion keeps the waypoint page selected', () => {
  const p = page(createSession('Outdoor', 0)); p.initDataSensors({});
  p.mapArea = { name: 'Crag', waypoints: [{ index: 0, name: 'Next' }] };
  p.dataState.page = 5; p.dataView();
  p.mapFollowing = 'approach'; p.updateData(1000);
  assert.equal(p.dataState.page, 6);
  p.dataView(); p.mapFollowing = null; p.updateData(2000);
  assert.equal(p.dataState.page, 5);
  p.mapFollowing = 'approach'; p.updateData(2500); p.dataState.page = 5;
  p.dataSensors.Workout = { getUserHrZoneSettings() { return { range: [100, 120, 140, 160, 180, 200] }; } };
  p.sampleData(3000); assert.equal(p.dataState.page, 6);
  assert.equal(p.dataHeading(3000), 'WAYPOINT');
});


const dayRange = [100, 120, 140, 160, 180, 200];
function dayPage(mode, at) {
  const p = page(createSession(mode, at));
  p.initDataSensors({ Workout: class { getUserHrZoneSettings() { return { range: dayRange.slice() }; } } });
  p.dataStorage = { getItem() { throw Error('No extra storage reads'); }, setItem() { throw Error('No extra storage writes'); } };
  return p;
}
function daySample(p, at, hr = 110, now = at) {
  p.hr = hr; p.hrAt = at; p.sampleHrZones(now);
}
function inZone(zone, run) {
  const old = process.env.TZ;
  process.env.TZ = zone;
  try { run(); } finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
}

test('all modes record only accepted HR intervals and split cumulative checkpoints at local midnight including below zone 1', () => {
  inZone('UTC', () => {
    const midnight = Date.UTC(2026, 2, 8);
    for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
      const p = dayPage(mode, midnight - 1000);
      daySample(p, midnight - 1000, 90);
      assert.equal(p.session.hrDays, undefined);
      daySample(p, midnight + 1000, 90);
      assert.deepEqual(p.session.hrDays, [[midnight - 1000, 0, 0, 0, 0, 0, 0], [midnight, 1000, 0, 0, 0, 0, 0]]);
      assert.equal(p.session.hrCoverageMs, 2000); assert.deepEqual(p.session.hrZones.ms, [0, 0, 0, 0, 0]);
      daySample(p, midnight + 2000, 130);
      assert.equal(p.session.hrCoverageMs, 3000); assert.deepEqual(p.session.hrZones.ms, [1000, 0, 0, 0, 0]);
      finishSession(p.session, midnight + 3000);
      const days = loadDays(p.session);
      assert.deepEqual(days.map(day => day.date), ['2026-03-07', '2026-03-08']);
      assert.deepEqual(days.map(day => day.coverageMs), [1000, 2000]);
      assert.deepEqual(days.map(day => day.ms), [[0, 0, 0, 0, 0], [1000, 0, 0, 0, 0]]);
      assert.equal(days.reduce((sum, day) => sum + day.load, 0), zoneLoad(p.session));
    }
  });
});

test('an interval ending exactly at midnight creates no zero-duration day and the next interval starts that day', () => {
  inZone('UTC', () => {
    const midnight = Date.UTC(2026, 2, 8), p = dayPage('Indoor', midnight - 1000);
    daySample(p, midnight - 1000); daySample(p, midnight);
    assert.deepEqual(p.session.hrDays, [[midnight - 1000, 0, 0, 0, 0, 0, 0]]);
    daySample(p, midnight + 1000);
    assert.deepEqual(p.session.hrDays[1], [midnight, 1000, 1000, 0, 0, 0, 0]);
    assert.equal(p.session.hrCoverageMs, 2000);
  });
});

test('day checkpoints use DST-safe local midnights across spring and fall with no time added over gaps', () => {
  inZone('America/Los_Angeles', () => {
    for (const [month, date, hours] of [[2, 8, 23], [10, 1, 25]]) {
      const midnight = new Date(2026, month, date).getTime();
      const next = new Date(2026, month, date + 1).getTime();
      assert.equal(next - midnight, hours * 3600000);
      const p = dayPage('Outdoor', midnight - 1000);
      daySample(p, midnight - 1000); daySample(p, midnight + 1000);
      daySample(p, next - 1000); daySample(p, next + 1000);
      assert.deepEqual(p.session.hrDays.map(row => row[0]), [midnight - 1000, midnight, next]);
      assert.deepEqual(p.session.hrDays.map(row => row[1]), [0, 1000, 3000]);
      finishSession(p.session, next + 2000);
      assert.deepEqual(loadDays(p.session).map(day => day.coverageMs), [1000, 2000, 1000]);
    }
  });
});

test('pauses, background loss, stale and invalid samples add no checkpoints for unobserved days', () => {
  inZone('UTC', () => {
    const start = Date.UTC(2026, 2, 1, 12), p = dayPage('Boulder', start);
    daySample(p, start); daySample(p, start + 1000);
    pauseSession(p.session, start + 2000); daySample(p, start + 3000);
    resumeSession(p.session, start + 4000); daySample(p, start + 4000); daySample(p, start + 5000);
    p.foreground = () => false;
    daySample(p, start + 86400000);
    p.foreground = () => true;
    const later = start + 3 * 86400000;
    daySample(p, later, 0); daySample(p, later + 1000, 110, later + 7000);
    daySample(p, later + 10000); daySample(p, later + 11000);
    assert.deepEqual(p.session.hrDays.map(row => localDay(row[0])), ['2026-03-01', '2026-03-04']);
    assert.deepEqual(p.session.hrDays[1].slice(1), [2000, 2000, 0, 0, 0, 0]);
    assert.equal(p.session.hrCoverageMs, 3000);
    const before = structuredClone(p.session.hrDays);
    daySample(p, later + 11000); daySample(p, later + 10000);
    assert.deepEqual(p.session.hrDays, before); assert.equal(p.session.hrCoverageMs, 3000);
  });
});

test('restored checkpoints continue from the valid tail and legacy or incomplete recordings never start halfway', () => {
  inZone('UTC', () => {
    const start = Date.UTC(2026, 2, 1, 12), p = dayPage('Indoor', start);
    daySample(p, start); daySample(p, start + 1000);
    const saved = JSON.parse(JSON.stringify(p.session));
    const restored = page(structuredClone(saved)); restored.initDataSensors({});
    const later = start + 86400000;
    daySample(restored, later); daySample(restored, later + 1000);
    assert.deepEqual(restored.session.hrDays, [[start, 0, 0, 0, 0, 0, 0], [later, 1000, 1000, 0, 0, 0, 0]]);
    const legacy = page(structuredClone(saved)); delete legacy.session.hrDays; legacy.initDataSensors({});
    daySample(legacy, later); daySample(legacy, later + 1000);
    assert.equal(legacy.session.hrDays, undefined); assert.equal(legacy.session.hrCoverageMs, 2000);
    const missing = dayPage('Indoor', start); delete missing.session.startedAt;
    daySample(missing, start); daySample(missing, start + 1000);
    assert.equal(missing.session.hrDays, undefined); assert.equal(missing.session.hrCoverageMs, 1000);
    assert.deepEqual(missing.session.hrZones.ms, [1000, 0, 0, 0, 0]);
    const uncovered = page(structuredClone(saved)); delete uncovered.session.hrCoverageMs; uncovered.initDataSensors({});
    daySample(uncovered, later); daySample(uncovered, later + 1000);
    assert.equal(uncovered.session.hrDays, undefined); assert.equal(uncovered.session.hrCoverageMs, undefined);
    assert.equal(uncovered.session.hrZones.ms[0], 2000);
  });
});

test('invalid restored checkpoint tails are omitted without changing accepted cumulative HR accounting', () => {
  const start = Date.UTC(2026, 2, 1, 12);
  for (const rows of [null, [], [[start, 1, 0, 0, 0, 0, 0]], [[start - 1, 0, 0, 0, 0, 0, 0]],
    [[start + 3000, 0, 0, 0, 0, 0, 0]], [[start, 0, NaN, 0, 0, 0, 0]], [[start, 0, 0]],
    [[start, 0, ...Array(5)]], Array(367).fill([start, 0, 0, 0, 0, 0, 0])]) {
    const p = dayPage('Indoor', start);
    p.session.hrZones = { range: dayRange.slice(), ms: [1000, 0, 0, 0, 0] }; p.session.hrCoverageMs = 1000; p.session.hrDays = rows;
    daySample(p, start + 1000); daySample(p, start + 2000);
    assert.equal(p.session.hrDays, undefined); assert.equal(p.session.hrCoverageMs, 2000);
    assert.deepEqual(p.session.hrZones.ms, [2000, 0, 0, 0, 0]);
  }
});

test('day checkpoint cap omits the whole incomplete array and never restarts later', () => {
  inZone('UTC', () => {
    const start = Date.UTC(2024, 0, 1, 12), p = dayPage('Hangboard', start);
    for (let day = 0; day < 366; day++) {
      daySample(p, start + day * 86400000); daySample(p, start + day * 86400000 + 1000);
    }
    assert.equal(p.session.hrDays.length, 366);
    daySample(p, start + 366 * 86400000); daySample(p, start + 366 * 86400000 + 1000);
    assert.equal(p.session.hrDays, undefined); assert.equal(p.session.hrCoverageMs, 367000);
    daySample(p, start + 366 * 86400000 + 2000);
    assert.equal(p.session.hrDays, undefined); assert.equal(p.session.hrCoverageMs, 368000);
  });
});


const mountainPages = [
  ['travelSpeed', 'travelPace', 'cadence', 'stride', 'slope', 'travelVertical'],
  ['meanSpeed', 'meanPace', 'meanCadence', 'meanStride', 'meanVertical', 'maxSpeed'],
  ['lapCount', 'lapTime', 'lapDistance', 'lapHR', 'lapGain', 'lapLoss'],
  ['lapSpeed', 'lapPace', 'lapCadence', 'lapStride', 'lapVertical'],
  ['prevTime', 'prevSpeed', 'prevPace', 'prevHR', 'prevGain', 'prevLoss'],
];
function mountainPage(values = {}) {
  const source = readFileSync(new URL('../common/data-view.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  let calls = 0;
  const p = page({ ...createSession('Outdoor', 0), mountain: true });
  const views = new Function('getTotals', 'activityFields', 'profileZoneRange', 'zoneLoad', 'validZoneRange', 'recordedZoneTimes', 'validZoneStats', 'mountainValues', source + '\nreturn dataViews;')(
    getTotals, activityFields, profileZoneRange, zoneLoad, validZoneRange, recordedZoneTimes, validZoneStats, (session, state, now) => {
      calls++; assert.equal(session, p.session); assert.equal(state, p.mountainState); assert.ok(Number.isFinite(now)); return values;
    });
  Object.assign(p, views); p.mountainState = {}; p.initDataSensors({});
  return { p, calls: () => calls };
}

test('Mountain default pages append in agreed order without changing old pages, custom indices or native values', () => {
  const values = Object.fromEntries(mountainPages.flat().map(id => [id, 1]));
  const h = mountainPage(values), p = h.p;
  const pages = p.dataPages(1000);
  assert.equal(h.calls(), 1); assert.equal(p.standardPageCount(), 10); assert.equal(p.mountainPageCount(), 5);
  assert.deepEqual(activityFields.filter(field => field.group === 'Mountain').map(field => field.id), mountainPages.flat());
  for (let i = 0; i < mountainPages.length; i++) {
    assert.deepEqual(pages[5 + i], mountainPages[i].map(id => p.row(id, p.dataValues[id])));
  }
  const oldPool = p.customFieldPool(1000, pages);
  assert.equal(oldPool.length, 28); assert.equal(oldPool[27], p.row('zoneLoad', '—'));
  p.session.mountain = false;
  assert.deepEqual(p.dataPages(1000), pages.slice(0, 5));
  assert.equal(p.standardPageCount(), 5);
  assert.equal(h.calls(), 1);
  assert.equal(p.dataValues.travelSpeed, undefined);
  p.activityProfile = { pages: [['travelSpeed']] }; p.dataState.page = 0;
  assert.deepEqual(p.displayedDataFields(1000), ['Trail speed: —']);
});

test('Mountain formatting keeps units, tiny nonzero measurements, true zero and missing values distinct', () => {
  const values = { travelSpeed: 0.04, travelPace: 1000, cadence: 120, stride: 0.004, slope: -0.04, travelVertical: 300,
    meanSpeed: 3.6, meanPace: null, meanCadence: 80, meanStride: 0.5, meanVertical: -100, maxSpeed: 8.88,
    lapCount: 2, lapTime: 65000, lapDistance: 0, lapHR: 100, lapGain: 0, lapLoss: null,
    lapSpeed: null, lapPace: 0.25, prevTime: 5000, prevGain: null, prevLoss: 4 };
  const h = mountainPage(values), before = JSON.stringify(values); h.p.dataPages(1000);
  for (const [id, expected] of Object.entries({ travelSpeed: '<0.1 km/h', travelPace: '16:40 /km', cadence: '120 steps/min', stride: '<0.01 m', slope: '>−0.1%',
    travelVertical: '300 m/h', meanSpeed: '3.6 km/h', meanPace: '—', meanStride: '0.5 m', meanVertical: '-100 m/h', maxSpeed: '8.9 km/h',
    lapCount: '2', lapTime: '1:05', lapDistance: '0 m', lapHR: '100 bpm', lapGain: '0 m', lapLoss: '—', lapPace: '<1 s/km', prevTime: '0:05', prevLoss: '4 m' })) {
    assert.equal(h.p.dataValues[id], expected, id);
  }
  assert.equal(JSON.stringify(values), before);
});

test('Mountain pages precede zones/course and keep custom and course positions when optional pages change', () => {
  const { p } = mountainPage();
  p.mapArea = { name: 'Ridge', waypoints: [{ index: 0, name: 'Summit' }] };
  p.dataState.page = 10; p.dataView(); assert.equal(p.dataHeading(1000), 'TAP TO CHANGE');
  p.mapFollowing = 'approach'; p.updateData(1000);
  assert.equal(p.dataState.page, 11);
  p.dataView(); p.mapFollowing = null; p.updateData(2000);
  assert.equal(p.dataState.page, 10);
  p.mapFollowing = 'approach'; p.updateData(2500); p.dataState.page = 10;
  p.dataSensors.Workout = { getUserHrZoneSettings() { return { range: [100, 120, 140, 160, 180, 200] }; } };
  p.sampleData(3000); assert.equal(p.dataState.page, 11); assert.equal(p.dataHeading(3000), 'WAYPOINT');
  const pages = p.dataPages(3000);
  assert.equal(pages.length, 12); assert.match(pages[10][0], /^Light:/); assert.equal(pages[11][0], 'Ridge');
});

test('Mountain fields support configured pages and native offsets, bounded six-row rendering and ordinary modes stay unchanged', () => {
  const { p } = mountainPage({ travelSpeed: 3, lapCount: 1 });
  p.activityProfile = { pages: [['travelSpeed', 'lapCount']] }; p.workoutForeground = true;
  p.dataState.page = 0; p.dataPages(1000);
  assert.deepEqual(p.displayedDataFields(1000), ['Trail speed: 3 km/h', 'Laps: 1']);
  p.dataState.page = p.phonePageCount();
  assert.match(p.displayedDataFields(1000)[0], /^Native duration:/);
  p.dataState.page = p.phonePageCount() + p.nativePageCount() + 5;
  assert.equal(p.dataHeading(1000), 'MOUNTAIN DATA');
  p.fields = []; p.buttons = []; p.dataView();
  const rows = p.fields.filter(field => /^data\d+$/.test(field.key || ''));
  assert.equal(rows.length, 6); assert.ok(rows.every(row => row.y >= 84 && row.y + 32 < 362));
  for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    const q = page({ ...createSession(mode, 0), mountain: true }); q.initDataSensors({});
    assert.equal(q.dataPages(1000).length, 5); assert.equal(q.dataValues.travelSpeed, undefined);
  }
});


test('real Mountain aligned samples render observed travel, overall, lap and last values without sampling during display', () => {
  const p = page({ ...createSession('Outdoor', 1000), mountain: true }); p.initDataSensors({});
  const s = p.session; setPhase(s, 'approach', 1000); p.mountainState = {};
  for (const [at, steps, altitude, lat, hr] of [[1000, 100, 10, 45, 100], [6000, 110, 11, 45.00005, 110]]) {
    const point = { lat, lon: -120 };
    recordSample(s, { altitude, heartRate: hr }); recordTrace(s, at, { altitude, point, heartRate: hr });
    sampleMountain(s, p.mountainState, at, { steps, altitude, altAt: at, point, fixAt: at });
  }
  const before = JSON.stringify(s); p.dataPages(6000);
  assert.equal(p.dataValues.travelSpeed, '4 km/h');
  assert.equal(p.dataValues.cadence, '120 steps/min');
  assert.equal(p.dataValues.stride, '0.56 m');
  assert.equal(p.dataValues.travelVertical, '720 m/h');
  assert.equal(p.dataValues.lapTime, '0:05'); assert.equal(p.dataValues.lapHR, '105 bpm');
  assert.equal(JSON.stringify(s), before);
  markTravelLap(s, 6000); p.dataPages(6000);
  assert.equal(p.dataValues.lapCount, '1'); assert.equal(p.dataValues.prevHR, '105 bpm');
  assert.equal(p.dataValues.prevGain, '1 m'); assert.equal(p.dataValues.prevLoss, '0 m');
  assert.equal(p.dataValues.prevSpeed, '4 km/h');
  p.mountainState = {}; p.dataPages(7000);
  assert.equal(p.dataValues.travelSpeed, '—'); assert.equal(p.dataValues.cadence, '—');
  assert.equal(p.dataValues.meanSpeed, '4 km/h');
  pauseSession(s, 7000); p.dataPages(8000);
  assert.equal(p.dataValues.travelSpeed, '—'); assert.equal(p.dataValues.meanSpeed, '4 km/h');
});


test('Mountain lap notice uses the live session and expiry guard and occupies only the heading', () => {
  const { p } = mountainPage(); p.dataState.page = 5;
  p.lapNotice = 'Lap 1:00'; p.lapNoticeSession = p.session; p.lapNoticeUntil = 2000;
  assert.equal(p.dataHeading(1000), 'Lap 1:00');
  p.lapNoticeSession = {}; assert.equal(p.dataHeading(1000), 'MOUNTAIN DATA');
  p.lapNoticeSession = p.session; assert.equal(p.dataHeading(2000), 'MOUNTAIN DATA');
  p.lapNoticeUntil = 3000; p.session.mountain = false;
  assert.equal(p.dataHeading(1000), 'TAP TO CHANGE');
});


function hillPage() {
  const p = page(createSession('Outdoor', 0)); p.initDataSensors({});
  p.alive = true; p.gpsEnabled = true; p.foreground = () => !p.background;
  p.mapFollowing = 'approach'; p.courseReadingAt = 1000; p.fixAt = 1000;
  p.mapHill = { index: 1, remaining: 123.4, change: 25, grade: 12.4, percent: 37.5,
    hill: { from: 1, to: 3, start: 100, end: 300, distance: 200, change: 40, grade: 20, difficulty: 'Steep', color: 0xff887a } };
  return p;
}

test('fresh Outdoor hill progress precedes daylight, six planned rows with signed grades, gain or loss and no mutations', t => {
  t.mock.method(Date, 'now', () => 1000);
  const p = hillPage(), before = JSON.stringify([p.session, p.mapHill]);
  assert.equal(p.hasHillPage(1000), true); assert.equal(p.standardPageCount(1000), 7);
  const expected = ['Up hill 2 · Steep', 'Progress: 37.5%', 'Distance left: 123.4 m', 'Planned gain left: 25 m', 'Course grade: +12.4%', 'Avg grade: +20%'];
  assert.deepEqual(p.dataPages(1000)[5], expected);
  p.dataState.page = 5; assert.equal(p.dataHeading(1000), 'HILL PROGRESS');
  p.dataView();
  assert.deepEqual(p.fields.filter(field => /^data\d+$/.test(field.key || '')).map(field => field.text), expected);
  assert.ok(p.fields.every(field => field.y >= 42 && field.y <= 310));
  assert.equal(JSON.stringify([p.session, p.mapHill]), before);
  p.mapFollowing = 'return'; p.mapHill.hill.change = -40; p.mapHill.hill.grade = -20;
  p.mapHill.change = -10; p.mapHill.grade = -4;
  assert.deepEqual(p.dataPages(1000)[5], ['Down hill 2 · Steep', 'Progress: 37.5%', 'Distance left: 123.4 m', 'Planned loss left: 10 m', 'Course grade: -4%', 'Avg grade: -20%']);
  p.hillAlerts = false; assert.equal(p.hasHillPage(1000), true);
  p.mapHill.remaining = 0; p.mapHill.change = 0; p.mapHill.percent = 100;
  assert.ok(p.dataPages(1000)[5].includes('Planned loss left: 0 m'));
});

test('hill freshness requires foreground Outdoor following, 2.5s course reading and 5s GPS with complete finite progress', () => {
  for (const mutate of [
    p => { p.session.mode = 'Boulder'; }, p => { p.mapFollowing = 'track'; }, p => { p.mapFollowing = null; },
    p => { p.session.phase = 'paused'; }, p => { p.session.phase = 'finished'; }, p => { p.gpsEnabled = false; },
    p => { p.alive = false; }, p => { p.focusLost = true; }, p => { p.background = true; },
    p => { p.session.backgroundAt = 900; }, p => { p.backgroundRequest = {}; }, p => { p.backgroundLeaving = true; },
    p => { p.courseReadingAt = null; }, p => { p.courseReadingAt = -1501; }, p => { p.courseReadingAt = 1001; },
    p => { p.fixAt = null; }, p => { p.fixAt = -4001; }, p => { p.fixAt = 1001; },
    p => { p.mapHill = null; }, p => { p.mapHill.hill = null; }, p => { p.mapHill.percent = 101; },
    p => { p.mapHill.grade = NaN; }, p => { p.mapHill.remaining = -1; }, p => { p.mapHill.change = null; },
  ]) {
    const p = hillPage(); mutate(p);
    assert.equal(p.hasHillPage(1000), false);
    assert.equal(p.dataPages(1000).length, p.gpsEnabled ? 6 : 5);
  }
  const p = hillPage(); p.courseReadingAt = -1500; p.fixAt = -4000;
  assert.equal(p.hasHillPage(1000), true);
});

test('hill and waypoint transitions preserve real custom editor and never turn a removed guidance page into custom', t => {
  t.mock.method(Date, 'now', () => 1000);
  const p = hillPage(); p.mapHill = null;
  p.dataState.page = 6; p.dataView(); assert.equal(p.dataHeading(1000), 'TAP TO CHANGE');
  const hill = hillPage().mapHill;
  p.mapHill = hill; p.updateData(1000);
  assert.equal(p.dataState.page, 7); assert.equal(p.dataHeading(1000), 'TAP TO CHANGE');
  p.fields = []; p.buttons = []; p.dataView();
  assert.equal(p.buttons.filter(button => button.text.endsWith(' ›')).length, 4);
  p.mapArea = { name: 'Ridge', waypoints: [{ name: 'Top' }] }; p.updateData(1000);
  assert.equal(p.dataState.page, 8); assert.equal(p.dataHeading(1000), 'TAP TO CHANGE');
  p.dataState.page = 5; p.dataView(); assert.equal(p.dataHeading(1000), 'WAYPOINT');
  p.mapHill = null; p.updateData(1000);
  assert.equal(p.dataState.page, 5); assert.equal(p.dataHeading(1000), 'WAYPOINT');
  p.mapHill = hill; p.updateData(1000);
  assert.equal(p.dataState.page, 5); assert.equal(p.dataHeading(1000), 'WAYPOINT');
  p.dataState.page = 6; p.dataView(); assert.equal(p.dataHeading(1000), 'HILL PROGRESS');
  p.mapHill = null; p.updateData(1000);
  assert.equal(p.dataState.page, 5); assert.equal(p.dataHeading(1000), 'WAYPOINT');
  p.mapHill = hill; p.updateData(1000); p.dataState.page = 6; p.dataView();
  p.mapFollowing = null; p.updateData(1000);
  assert.equal(p.dataState.page, 0); assert.equal(p.dataHeading(1000), 'LIVE DATA');
  p.fields = []; p.buttons = []; p.dataView();
  assert.equal(p.buttons.filter(button => button.text.endsWith(' ›')).length, 0);
});

test('Mountain, configured and native page offsets stay intact and HR insertion preserves hill or waypoint selection', t => {
  t.mock.method(Date, 'now', () => 1000);
  for (const selected of ['hill', 'waypoint', 'custom']) {
    const p = hillPage(); p.session.mountain = true;
    p.mapArea = { name: 'Ridge', waypoints: [{ name: 'Top' }] };
    p.activityProfile = { pages: [['time'], ['hr']], autoScroll: 3 }; p.workoutForeground = true;
    const base = p.phonePageCount() + p.nativePageCount() + 10;
    p.dataState.page = base + (selected === 'hill' ? 1 : selected === 'custom' ? 3 : 0); p.dataView();
    p.dataSensors.Workout = { getUserHrZoneSettings() { return { range: [100, 120, 140, 160, 180, 200] }; } };
    const old = p.dataState.page; p.sampleData(1000);
    assert.equal(p.dataState.page, old + 1);
    assert.equal(p.dataHeading(1000), selected === 'hill' ? 'HILL PROGRESS' : selected === 'waypoint' ? 'WAYPOINT' : 'TAP TO CHANGE');
    const pages = p.dataPages(1000); assert.match(pages[10][0], /^Light:/);
    assert.equal(pages[11][0], 'Ridge'); assert.match(pages[12][0], /^Up hill/);
    p.mapHill = null; p.updateData(1000);
    if (selected === 'waypoint') assert.equal(p.dataHeading(1000), 'WAYPOINT');
  }
  const p = hillPage(); p.activityProfile = { pages: [['time'], ['hr']], autoScroll: 3 };
  p.dataState.page = 0; p.dataView(); p.dataState.lastScroll = 1000;
  p.courseReadingAt = 4000; p.fixAt = 4000; p.updateData(4000);
  assert.equal(p.dataState.page, 1);
});


test('expired hill-only progress redraws during sampling and cannot become the custom editing page', t => {
  t.mock.method(Date, 'now', () => 1000);
  const p = hillPage(); p.dataState.page = 5; p.dataView();
  const before = p.renderCount || 0;
  p.sampleData(3501);
  assert.equal(p.dataState.page, 0); assert.equal(p.renderCount, before + 1);
  assert.equal(p.dataHeading(3501), 'LIVE DATA');
  p.fields = []; p.buttons = []; t.mock.method(Date, 'now', () => 3501); p.dataView();
  assert.deepEqual(p.buttons.map(button => button.text), ['Next', 'Back']);
  assert.equal(p.fields.filter(field => /^data\d+$/.test(field.key || '')).length, 5);
});


test('hill direction determines planned gain or loss even at zero and grades retain formatter bounds without extra signs', () => {
  const p = hillPage();
  for (const [hillChange, remainingChange, label] of [[40, -3, 'gain'], [40, 0, 'gain'], [-40, 3, 'loss'], [-40, 0, 'loss']]) {
    p.mapHill.hill.change = hillChange; p.mapHill.change = remainingChange;
    const rows = p.dataPages(1000)[5];
    assert.ok(rows.includes(`Planned ${label} left: ${Math.abs(remainingChange)} m`));
    assert.ok(rows[0].startsWith(hillChange < 0 ? 'Down hill' : 'Up hill'));
  }
  for (const [grade, shown] of [[0.04, '<0.1%'], [-0.04, '>−0.1%'], [1.25, '+1.3%'], [-1.25, '-1.2%'], [0, '0%']]) {
    p.mapHill.grade = grade; p.mapHill.hill.grade = grade;
    const rows = p.dataPages(1000)[5];
    assert.ok(rows.includes('Course grade: ' + shown));
    assert.ok(rows.includes('Avg grade: ' + shown));
    assert.equal(rows.some(row => /\+<|\+>|\+−|\+\+/.test(row)), false);
  }
});

test('flat heading guards retain lap then activity then course notice precedence before hill and waypoint titles', () => {
  const p = hillPage(); p.session.mountain = true; p.mapArea = { name: 'Ridge', waypoints: [{ name: 'Top' }] };
  p.dataState.page = 11;
  assert.equal(p.dataHeading(1000), 'HILL PROGRESS');
  p.courseNotice = 'Next stop'; p.courseNoticeUntil = 2000;
  assert.equal(p.dataHeading(1000), 'Next stop');
  p.activityNotice = 'Low HR'; p.activityNoticeUntil = 2000;
  assert.equal(p.dataHeading(1000), 'Low HR');
  p.lapNotice = 'Lap 1:00'; p.lapNoticeSession = p.session; p.lapNoticeUntil = 2000;
  assert.equal(p.dataHeading(1000), 'Lap 1:00');
  p.lapNoticeUntil = 1000; p.activityNoticeUntil = 1000; p.courseNoticeUntil = 1000;
  assert.equal(p.dataHeading(1000), 'HILL PROGRESS');
  p.dataState.page = 10; assert.equal(p.dataHeading(1000), 'WAYPOINT');
});


test('reserve and custom overrides freeze in supported modes and malformed overrides fall back safely', () => {
  const device = [100, 120, 140, 160, 180, 200];
  for (const mode of ['Indoor', 'Boulder', 'Outdoor', 'Hangboard']) {
    for (const profile of [{ maxHr: 200, restHr: 60 }, { zoneStarts: [30, 60, 120, 180, 240] }]) {
      const p = page(createSession(mode, 0));
      if (mode === 'Outdoor') p.session.mountain = true;
      p.activityProfile = profile;
      let polls = 0;
      p.initDataSensors({ Workout: class { getUserHrZoneSettings() { polls += 1; return { range: device }; } } });
      p.sampleHrZones(1000);
      const expected = mode === 'Hangboard' ? device : profileZoneRange(profile);
      assert.deepEqual(p.session.hrZones.range, expected);
      assert.equal(p.session.hrZoneSource, mode === 'Hangboard' ? 'device' : profile.zoneStarts ? 'custom' : 'reserve');
      assert.equal(polls, mode === 'Hangboard' ? 1 : 0);
      p.activityProfile = { maxHr: 240 };
      p.sampleHrZones(2000);
      assert.deepEqual(p.session.hrZones.range, expected);
      if (profile.zoneStarts) assert.notEqual(p.session.hrZones.range, profile.zoneStarts);
    }
  }
  for (const profile of [{ maxHr: 200, restHr: null }, { zoneStarts: [30, 60, , 180, 240] }, { zoneStarts: null }, 'bad']) {
    const p = page(); p.activityProfile = profile;
    p.initDataSensors({ Workout: class { getUserHrZoneSettings() { return { range: device }; } } });
    assert.doesNotThrow(() => p.sampleHrZones(1000));
    assert.equal(p.session.hrZoneSource, 'device');
    assert.deepEqual(p.session.hrZones.range, device);
  }
});

test('custom inclusive zone starts classify real intervals and midnight without filling missing data', () => {
  const midnight = new Date(2026, 5, 2).getTime();
  for (const [bpm, index] of [[29, -1], [30, 0], [60, 1], [120, 2], [180, 3], [240, 4], [254, 4]]) {
    for (const crossing of [false, true]) {
      const start = midnight - (crossing ? 1000 : 10000);
      const p = page(createSession('Outdoor', start - 1000));
      p.activityProfile = { zoneStarts: [30, 60, 120, 180, 240] };
      p.initDataSensors({});
      p.hr = bpm; p.hrAt = start; p.sampleHrZones(start);
      p.hrAt = start + 2000; p.sampleHrZones(start + 2000);
      assert.deepEqual(p.session.hrZones.ms, [0, 1, 2, 3, 4].map(zone => zone === index ? 2000 : 0));
      assert.equal(p.session.hrCoverageMs, 2000);
      assert.equal(p.session.hrDays.length, crossing ? 2 : 1);
      if (crossing) assert.deepEqual(p.session.hrDays[1].slice(1), [1000, ...[0, 1, 2, 3, 4].map(zone => zone === index ? 1000 : 0)]);
      p.hr = null; p.hrAt += 1000; p.sampleHrZones(p.hrAt);
      p.hr = bpm; p.hrAt += 1000; p.sampleHrZones(p.hrAt);
      assert.equal(p.session.hrCoverageMs, 2000);
    }
  }
});


test('custom and reserve time-in-zones rows use saved thresholds with neutral labels only', () => {
  for (const source of ['custom', 'reserve', 'manual', 'device', undefined]) {
    const p = page(); p.initDataSensors({});
    p.session.hrZones = { range: [95, 115, 135, 155, 175, 254], ms: [335000, 0, 0, 0, 0] };
    if (source !== undefined) p.session.hrZoneSource = source;
    p.activityProfile = { zoneStarts: [30, 60, 120, 180, 240] };
    const before = JSON.stringify(p.session);
    const rows = p.dataPages(1000)[5];
    assert.deepEqual(rows.slice(0, 5), source === 'custom' || source === 'reserve'
      ? ['Z1 ≥95 bpm · 5:35', 'Z2 ≥115 bpm · 0:00', 'Z3 ≥135 bpm · 0:00', 'Z4 ≥155 bpm · 0:00', 'Z5 ≥175 bpm · 0:00']
      : ['Light: 5:35', 'Intensive: 0:00', 'Aerobic: 0:00', 'Anaerobic: 0:00', 'VO₂ max: 0:00']);
    assert.equal(rows[5], 'Zone load: 5.6 AU');
    assert.equal(JSON.stringify(p.session), before);
  }
});

test('Daylight uses only foreground fresh GPS and shares values with configured pages', () => {
  const now = Date.UTC(2026, 5, 21, 10);
  for (const mode of ['Outdoor', 'Boulder', 'Indoor', 'Hangboard']) {
    const p = page({ mode }); p.initDataSensors({});
    p.gpsEnabled = true; p.position = {lat: 40, lon: -105}; p.fixAt = now;
    p.activityProfile = { pages: [['sunNext', 'sunrise']] };
    const before = JSON.stringify(p.session);
    if (mode === 'Indoor' || mode === 'Hangboard') {
      assert.equal(p.standardPageCount(now), 5);
      assert.equal(p.displayedDataFields(now)[0], 'Daylight: —');
      continue;
    }
    assert.equal(p.displayedDataFields(now)[0], 'Daylight: Sunrise in 1h 32m');
    p.dataState.page = 6;
    assert.equal(p.dataHeading(now), 'DAYLIGHT');
    assert.match(p.displayedDataFields(now + 15000)[1], /^Sunrise: \d/);
    for (const time of [now - 1, now + 15001]) assert.equal(p.displayedDataFields(time)[1], 'Sunrise: —');
    for (const key of ['focusLost', 'backgroundLeaving', 'backgroundRequest']) {
      p[key] = true; assert.equal(p.displayedDataFields(now)[0], 'Daylight: —'); p[key] = false;
    }
    assert.equal(JSON.stringify(p.session), before);
    p.session.phase = 'paused'; assert.equal(p.displayedDataFields(now)[0], 'Daylight: —');
    p.syncDataPages(now); p.gpsEnabled = false; p.syncDataPages(now);
    assert.equal(p.dataState.page, 0);
  }
});

test('a custom sixth zone splits measured time exactly while the five load weights stay frozen', () => {
  const p = page(createSession('Indoor', 1000));
  p.initDataSensors({});
  p.activityProfile = { zoneStarts: [90,110,130,150,170], zone6Start: 185 };
  for (const [at, bpm] of [[2000,180],[3000,180],[4000,190],[5000,190]]) {
    p.hr = bpm; p.hrAt = at; p.sampleHrZones(at);
    p.activityProfile.zone6Start = 205;
  }
  assert.deepEqual(p.session.hrZones.ms, [0,0,0,0,3000]);
  assert.deepEqual(recordedZoneTimes(p.session), [0,0,0,0,1000,2000]);
  assert.deepEqual(p.dataPages(5000)[5].slice(4), ['Z5 ≥170 bpm · 0:01','Z6 ≥185 bpm · 0:02']);
  assert.equal(p.dataValues.zone, 'Zone 6');
  p.hrAt = 14000; p.sampleHrZones(p.hrAt);
  assert.equal(p.session.zone6Ms, 2000);
  for (const bad of [undefined, -1, 5000, null]) {
    p.session.zone6Ms = bad;
    assert.equal(recordedZoneTimes(p.session), p.session.hrZones.ms);
  }
});

test('one- and two-field watch pages put large numbers above their labels', () => {
  for (const ids of [['grade'], ['nowMaxFall', 'nowFalls']]) {
    const p = page();
    p.activityProfile = { pages: [ids], autoScroll: 0 };
    p.initDataSensors({}); p.dataView();
    ids.forEach((id, index) => {
      const value = p.fields.find(f => f.key === 'data' + index);
      const label = p.fields.find(f => f.text === activityFields.find(item => item.id === id).label);
      assert.ok(value.size >= 50 && value.y + value.size + 14 <= label.y);
      assert.ok(label.y + label.size + 14 <= (ids.length === 2 && !index ? 215 : 362));
    });
  }
});
