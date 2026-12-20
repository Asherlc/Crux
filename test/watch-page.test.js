import { daylight } from '../common/daylight.js';
import { mapPoint } from '../common/watch-gps.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validPlan, planProgress } from '../common/watch.js';
import { createSession, startAttempt, finishAttempt, finishSession, pauseSession, resumeSession, getTotals, modes, styles, markTravelLap, recordedLaps, setPhase, recordSample, updateAttempt, removeAttempt, detectedFalls } from '../common/session.js';
import { grades, boulderGrades, outdoorGrades, systemsByDiscipline, gradeIndex, gradeRank } from '../common/grades.js';
import * as watchBackend from '../common/watch.js';
import { freshFix, rememberFix, addPin, usableRoute, countLabel, nextRoutePitch } from '../common/watch-gps.js';
import { validFix, nearbyRoutes, rangeTo, maxRoutePitches } from '../common/outdoor.js';
import { autoSample, autoEnabled } from '../common/watch.js';
import { routeMatches, routeKey, routeSignature, mergedRouteMatches, preferCrag, bookGuide } from '../common/watch-gps.js';
import { applyPlan } from '../common/watch.js';
import { targets, validatePlan, localDate } from '../common/workouts.js';
import { detect } from '../common/detection.js';
import { recordPressure } from '../common/pressure.js';
import { activityFields, validateActivity, profileZoneRange, activityKey, readActivity, shortcutActions, backActions, controlDefaults } from '../common/activity.js';
import { createButtonFocus } from '../common/button-focus.js';
import { gradeBreakdown } from '../common/breakdown.js';
import { phaseSections, travelDistanceSummary } from '../common/analytics.js';
import { activityAlert, resetAlertContinuity } from '../common/alerts.js';
import { dataViews } from '../common/data-view.js';
import { formatDistance } from '../common/navigation.js';
import { navigation, returnPath, returnLimited, drawNavigation, bindMapPan } from '../common/navigation.js';
import { validateArea, placeKinds } from '../common/areas.js';
import { recordTrace } from '../common/session.js';
import { markDistanceLap } from '../common/session.js';
import { sampleMountain, mountainAlert, motionValues } from '../common/mountain.js';
import { motionSample, consumeMotion } from '../common/motion.js';
import { wallFix } from '../common/watch-gps.js';
import { hangProgress } from '../common/hangboard.js';
import { liveViews } from '../common/live.js';
import { pinKinds, validatePinDetails } from '../common/live-map.js';
import { courseTracking } from '../common/course-tracking.js';
import { courseHills } from '../common/hills.js';
import { pitchGradesViews } from '../common/pitch-grades-view.js';
import { startRecovery, appendRecovery, recoverySummary } from '../common/recovery.js';
import { zoneLoad, zonePercent, recordedZoneTimes, validZoneStats, loadDays, loadTrends, trainingSources } from '../common/load.js';
import { pauseViews } from '../common/pause-view.js';
import { createHeart as realHeart } from '../common/heart.js';
import { strapViews } from '../common/strap-view.js';
import { scheduleViews as realScheduleViews } from '../common/schedule-view.js';
import { validateSchedule, shiftDay } from '../common/program.js';
import { guideState, linkPitches } from '../common/guide.js';
import { guideViews as realGuideViews } from '../common/guide-view.js';

// Capture the stock Page definition without requiring device-only @zos modules.
const source = readFileSync(new URL('../common/climb-page.js', import.meta.url), 'utf8');
const librarySource = readFileSync(new URL('../common/library-view.js', import.meta.url), 'utf8');
const displaySource = readFileSync(new URL('../common/display-view.js', import.meta.url), 'utf8');
const compassSource = readFileSync(new URL('../common/compass-view.js', import.meta.url), 'utf8');
const readySource = readFileSync(new URL('../common/ready-view.js', import.meta.url), 'utf8');
const hangSource = readFileSync(new URL('../common/hang-view.js', import.meta.url), 'utf8');
const savedCoursesSource = readFileSync(new URL('../common/saved-courses.js', import.meta.url), 'utf8');
const recoverySource = readFileSync(new URL('../common/recovery-view.js', import.meta.url), 'utf8');
const recoveryWatchSource = readFileSync(new URL('../common/recovery-watch.js', import.meta.url), 'utf8');
const historySource = readFileSync(new URL('../common/history-view.js', import.meta.url), 'utf8');
const storeSource = readFileSync(new URL('../common/store.js', import.meta.url), 'utf8');
const mapSource = readFileSync(new URL('../common/map-view.js', import.meta.url), 'utf8');
const placesSource = readFileSync(new URL('../common/places-view.js', import.meta.url), 'utf8');
const bookSource = readFileSync(new URL('../common/book-view.js', import.meta.url), 'utf8');
const sectorSource = readFileSync(new URL('../common/sector-view.js', import.meta.url), 'utf8');
const voiceSource = readFileSync(new URL('../common/voice-view.js', import.meta.url), 'utf8');
const cuesSource = readFileSync(new URL('../common/cues.js', import.meta.url), 'utf8');

function hangPage(options = {}) {
  const p = page({ ...options, createWidget(type, spec) { return { type, spec, setProperty(_, value) { this.value = value; } }; } });
  p.request = options.request || (async () => ({ ok: true, watching: true }));
  p.render = p.renderPage;
  p.build();
  if (!p.session) p.openHangSetup();
  return p;
}
function click(p, label) {
  const button = p.widgets.find(w => w.type === 'button' && w.spec.text === label);
  assert.ok(button, label);
  button.spec.click_func();
}
function hangPlan(options = {}) {
  return validatePlan({ exercises: [{ discipline: 'hangboard', name: 'Hang', climbSeconds: 2, restSeconds: 1, reps: 2, ...options }], rounds: 1 });
}
function calendarPlan(mode) {
  return mode === 'Hangboard' ? hangPlan({ name: 'Calendar hang', climbSeconds: 7 }) :
    { discipline: mode === 'Boulder' ? 'boulder' : 'lead', system: mode === 'Boulder' ? 'V' : 'YDS', grade: mode === 'Boulder' ? 'V3' : '5.10a', reps: 3, restSeconds: 20 };
}
function guidedRoute(count = 5, name = 'Granite wall') {
  return { name, point: { lat: 37, lon: -122 }, pitches: Array.from({ length: count }, (_, index) =>
    ({ discipline: 'rock', system: 'YDS', grade: ['5.8', '5.10a', '5.9', '5.11a', '5.10b'][index % 5] })) };
}
function bookRow(name = 'Book route', grade = '5.10b/c', point = { lat: 37.7, lon: -122.4 }) {
  return { name, grade, point: { ...point }, location: 'Route book crag', metres: 0 };
}
function bookRoute(row = bookRow()) {
  return { name: row.name, point: { ...row.point }, pitches: [{ discipline: 'rock', system: 'YDS', grade: row.grade }] };
}

async function ratingDevice(mode = 'Indoor', extension = false) {
  const disk = new Map(), control = { fail: null }, listeners = new Set(), requests = [];
  let bpm = 150;
  const h = inputDevice({ extension, historyStorage: {
    getItem(key) { if (control.fail === 'read' && key.startsWith('session-')) throw Error('PRIVATE STORAGE ERROR'); return disk.get(key); },
    setItem(key, value) { if (control.fail === 'write') throw Error('PRIVATE STORAGE ERROR'); if (control.fail !== 'silent') disk.set(key, value); },
    removeItem(key) { disk.delete(key); }
  }, HeartRate: class {
    onCurrentChange(callback) { listeners.add(callback); }
    offCurrentChange(callback) { listeners.delete(callback); }
    getCurrent() { return bpm; }
  } });
  const { p } = h;
  p.syncStatus = p.renderSyncStatus;
  p.request = async data => { requests.push(data); return { ok: true }; };
  click(p, mode === 'Boulder' ? 'Bouldering' : mode); click(p, 'Begin session');
  for (const callback of [...listeners]) callback();
  p.show('finish'); click(p, 'Save & finish'); await flushPromises();
  return { ...h, disk, control, requests, id: String(p.saved.startedAt),
    emit(value) { bpm = value; for (const callback of [...listeners]) callback(); } };
}

test('saved rating and session voice actions work immediately and reopened with real storage in all modes and both apps', async () => {
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Boulder', 'Outdoor', 'Hangboard']) {
    const h = await ratingDevice(mode, extension), { p, id } = h;
    const store = p.historyStore;
    for (const label of ['Rate', 'Voice note', 'Sync', 'Recovery', 'Back']) assert.ok(p.widgets.some(w => w.spec.text === label), mode + label);
    assert.equal(p.widgets.find(w => w.spec.text === 'Rate').spec.y, 280);
    for (const key of ['sync', 'recoveryStatus']) assert.equal(p.dynamic[key].spec.text_size, 15);
    click(p, 'Rate'); click(p, 'Save rating');
    assert.equal(p.view, 'rating'); assert.equal(Object.hasOwn(store.loadSaved(id), 'rpe'), false);
    click(p, '−'); assert.equal(p.ratingDraft.value, 0);
    click(p, '−'); assert.equal(p.ratingDraft.value, 0);
    click(p, 'Save rating'); await flushPromises();
    assert.equal(store.loadSaved(id).rpe, 0); assert.ok(p.widgets.some(w => w.spec.text === 'RPE 0'));
    p.saved = store.loadSaved(id); p.show('summary'); click(p, 'RPE 0');
    for (let i = 0; i < 12; i++) click(p, '+');
    assert.equal(p.ratingDraft.value, 10);
    click(p, 'Back'); assert.equal(store.loadSaved(id).rpe, 0);
    click(p, 'RPE 0'); click(p, 'Clear');
    assert.ok(p.widgets.some(w => w.spec.text === 'Remove RPE 0 from this log'));
    click(p, 'Keep rating'); assert.equal(p.view, 'rating');
    click(p, 'Clear'); click(p, 'Clear rating'); await flushPromises();
    assert.equal(Object.hasOwn(store.loadSaved(id), 'rpe'), false);
    assert.ok(p.widgets.some(w => w.spec.text === 'Rate'));
    const count = h.requests.length;
    click(p, 'Voice note'); assert.equal(p.notePin, 0); assert.equal(p.noteBusy, false);
    assert.equal(p.noteReturn, 'summary'); assert.ok(p.widgets.some(w => w.spec.text === 'Record'));
    assert.equal(h.requests.length, count, 'opening the memo never uploads or records');
    click(p, 'Back');
    p.onDestroy();
  }
});

test('rating merges fresh unrelated fields and retries friendly storage failures without reviving stale records', async () => {
  for (const failure of ['read', 'write', 'silent', 'deleted', 'replaced', 'rating']) {
    const h = await ratingDevice(), { p, id } = h;
    click(p, 'Rate'); click(p, '+'); assert.equal(p.ratingDraft.value, 1);
    const latest = p.historyStore.loadSaved(id); latest.journal = { notes: 'Keep me' };
    latest.calorieDelta = 42; p.historyStore.saveHistory(latest);
    if (['read', 'write', 'silent'].includes(failure)) h.control.fail = failure;
    if (failure === 'deleted') h.disk.delete('session-' + id);
    if (failure === 'replaced') { latest.finishedAt++; p.historyStore.saveHistory(latest); }
    if (failure === 'rating') { latest.rpe = 8; p.historyStore.saveHistory(latest); }
    click(p, 'Save rating');
    assert.equal(p.view, 'rating'); assert.ok(p.ratingDraft.notice); assert.doesNotMatch(p.ratingDraft.notice, /PRIVATE/);
    if (['read', 'write', 'silent'].includes(failure)) {
      h.control.fail = null; click(p, 'Save rating'); await flushPromises();
      const stored = p.historyStore.loadSaved(id);
      assert.equal(stored.rpe, 1); assert.equal(stored.calorieDelta, 42); assert.equal(stored.journal.notes, 'Keep me');
    } else {
      assert.equal(failure === 'deleted' ? p.historyStore.loadSaved(id) : p.historyStore.loadSaved(id).rpe, failure === 'rating' ? 8 : failure === 'deleted' ? null : undefined);
      click(p, 'Back');
    }
    p.onDestroy();
  }
});

test('rating resync shares the existing deferred recovery path and retains its samples and acknowledgment', async t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const h = await ratingDevice('Outdoor', extension), { p, id } = h;
    const pending = [], payloads = [];
    p.request = data => { payloads.push(data.session); return new Promise(resolve => pending.push(resolve)); };
    click(p, 'Rate'); click(p, '+'); click(p, 'Save rating');
    assert.equal(p.syncing, true); assert.equal(payloads[0].rpe, 1);
    click(p, 'RPE 1'); click(p, '+'); click(p, 'Save rating');
    assert.equal(p.recoverySyncId, id); assert.equal(payloads.length, 1);
    now += 1000; h.emit(130); p.stopRecovery(now);
    const recovery = p.historyStore.loadSaved(id).recovery;
    assert.ok(recovery.samples.some(row => row[1] === 130));
    assert.equal(p.historyStore.loadSaved(id).rpe, 2);
    pending.shift()({ ok: true }); await flushPromises();
    assert.equal(payloads.length, 2); assert.equal(payloads[1].rpe, 2);
    assert.deepEqual(payloads[1].recovery, recovery);
    pending.shift()({ ok: true }); await flushPromises();
    assert.equal(p.saved.rpe, 2); assert.ok(p.saved.syncedAt);
    assert.equal(p.dynamic.sync.value, 'Synced');
    assert.ok(p.historyStore.loadSaved(id).syncedAt);
    p.onDestroy(); now += 10000;
  }
});

test('rating does not steal a different queued recovery sync and native Back cancels stale draft taps', async () => {
  const h = await ratingDevice(), { p, id } = h;
  p.syncing = true; p.recoverySyncId = String(Number(id) - 10);
  click(p, 'Rate'); click(p, '+');
  const stale = p.widgets.find(w => w.spec.text === 'Save rating').spec.click_func;
  h.key('BACK'); stale(); assert.equal(Object.hasOwn(p.historyStore.loadSaved(id), 'rpe'), false);
  click(p, 'Rate'); click(p, '+'); click(p, 'Save rating');
  assert.equal(p.historyStore.loadSaved(id).rpe, 1);
  assert.equal(p.recoverySyncId, String(Number(id) - 10));
  assert.equal(p.dynamic.sync.value, 'Saved · tap Sync to share');
  click(p, 'RPE 1'); p.onPause(); stale(); assert.equal(p.ratingDraft, null);
  p.onDestroy();
});

test('summary and rating controls stay inside the round screen with readable status rows in both apps', async () => {
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
    const { p } = await ratingDevice(mode, extension);
    const check = () => {
      const boxes = p.widgets.filter(w => w.type === 'text' || w.type === 'button').map(w => w.spec);
      for (let i = 0; i < boxes.length; i++) {
        const a = boxes[i];
        if (a.click_func) for (const x of [a.x, a.x + a.w]) for (const y of [a.y, a.y + a.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, a.text);
        boxes.slice(i + 1).forEach(b => assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, a.text + '/' + b.text));
      }
    };
    check(); click(p, 'Rate'); check(); click(p, '+'); check();
    click(p, 'Save rating'); await flushPromises(); check();
    click(p, 'RPE 1'); click(p, 'Clear'); check(); click(p, 'Back');
    assert.equal(p.view, 'summary'); p.onDestroy();
  }
});

test('Live course is a separate guarded map-only panel control with round-safe disclosure in both apps', () => {
  for (const extension of [false, true]) for (const mode of ['Outdoor', 'Mountain', 'Bouldering']) {
    const { p } = inputDevice({ extension, Geolocation: class {
      start() {} stop() {} onChange() {} offChange() {} getStatus() { return 'A'; }
    } });
    if (mode === 'Mountain') click(p, 'More');
    click(p, mode); click(p, 'Begin session');
    p.gpsEnabled = true; p.livePhone = true; p.show('phone');
    assert.equal(p.widgets.some(w => /^Live course:/.test(w.spec.text || '')), false);
    assert.ok(p.widgets.some(w => w.spec.text === 'Share current GPS, trailhead & pins'));
    click(p, 'Live map: Off');
    const course = p.widgets.find(w => w.spec.text === 'Live course: Off').spec;
    assert.deepEqual([course.x, course.y, course.w, course.text_size], [245, 153, 155, 18]);
    assert.ok(p.widgets.some(w => w.spec.text === 'Also share route + waypoint names'));
    const buttons = p.widgets.filter(w => w.type === 'button').map(w => w.spec);
    buttons.forEach((a, i) => {
      for (const x of [a.x, a.x + a.w]) for (const y of [a.y, a.y + a.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
      buttons.slice(i + 1).forEach(b => assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y));
    });
    let toggles = 0; p.toggleLiveCourse = () => { toggles++; };
    p.session = { ...p.session }; course.click_func(); assert.equal(toggles, 0);
    p.render();
    const stale = p.widgets.find(w => w.spec.text === 'Live course: Off').spec.click_func;
    click(p, 'Live map: On'); stale(); assert.equal(toggles, 0);
    assert.equal(p.widgets.some(w => /^Live course:/.test(w.spec.text || '')), false);
    p.onDestroy(); stale(); assert.equal(toggles, 0);
  }
});

test('standalone keys activate Live course through native focus and Back keeps navigation unchanged', () => {
  const h = inputDevice({ Geolocation: class {
    start() {} stop() {} onChange() {} offChange() {} getStatus() { return 'A'; }
  } }), { p } = h;
  click(p, 'Outdoor'); click(p, 'Begin session');
  p.gpsEnabled = true; p.togglePhone(); p.show('phone'); click(p, 'Live map: Off');
  const session = JSON.stringify(p.session), gps = p.gpsEnabled;
  focusLabel(h, 'Live course: Off'); h.key('SELECT');
  assert.equal(p.liveCourse, true);
  assert.ok(p.widgets.some(w => w.spec.text === 'Live course: On'));
  focusLabel(h, 'Back'); h.key('SELECT');
  assert.equal(p.view, 'controls'); assert.equal(p.liveCourse, true);
  assert.equal(JSON.stringify(p.session), session); assert.equal(p.gpsEnabled, gps);
  p.onDestroy(); assert.equal(p.liveCourse, false);
});

test('real Live course opt-in sends cached navigation only and removes it for stale GPS, pause and end', async t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) for (const mode of ['Outdoor', 'Mountain', 'Bouldering']) for (const reverse of [false, true]) {
    const { p } = inputDevice({ extension, realMaps: true, Geolocation: class {
      start() {} stop() {} onChange() {} offChange() {} getStatus() { return 'A'; }
    } });
    const area = validateArea(JSON.parse(readFileSync(new URL('../examples/hills.json', import.meta.url), 'utf8')));
    p.records.set('climb-area', JSON.stringify(area));
    if (mode === 'Mountain') click(p, 'More');
    click(p, mode); click(p, 'Controls'); click(p, 'Maps');
    if (reverse) { click(p, 'Settings'); click(p, 'Approach: Forward'); click(p, 'Back'); }
    click(p, 'Follow at start: Off'); click(p, 'Back'); click(p, 'Back'); click(p, 'Begin session');
    p.gpsEnabled = true;
    const path = reverse ? area.approach.slice().reverse() : area.approach;
    let point = { lon: path[1][0], lat: path[1][1] };
    p.liveFix = () => point; p.fixAt = now;
    const frames = [];
    p.request = async data => { if (data.method === 'climbLive') frames.push(data.frame); return { watching: true }; };
    p.togglePhone(); p.toggleLiveMap(); p.tick(); await flushPromises();
    assert.equal(frames.at(-1).map.course, undefined, 'Live map alone never sends guidance');
    p.show('phone'); click(p, 'Live course: Off');
    now += 1000; p.fixAt = now; p.tick(); await flushPromises();
    const course = frames.at(-1).map.course;
    assert.ok(course); assert.equal(course.direction, reverse ? 'reverse' : 'forward');
    assert.deepEqual(course.path[0], path[Math.max(0, p.mapCourseCache.model.cursor - 1)].slice(0, 2));
    assert.ok(course.path.every(row => row.length === 2));
    assert.equal(course.limited, false); assert.ok(course.remaining >= 0); assert.ok(course.progress >= 0 && course.progress <= 1);
    assert.equal(Object.hasOwn(course, 'name'), false);
    assert.equal(mode === 'Bouldering' ? course.hill === null : course.hill !== null, true);
    assert.equal(p.session.liveCourse, undefined);
    now += 1000; point = { lon: point.lon + 0.002, lat: point.lat }; p.fixAt = now;
    p.tick(); await flushPromises();
    const off = frames.at(-1).map.course;
    assert.ok(off.offTrackMetres > 20); assert.equal(off.remaining, null); assert.equal(off.progress, null);
    assert.equal(off.waypoint, null); assert.equal(off.hill, null); assert.equal(off.arrived, false);
    now += 6000; p.tick(); await flushPromises();
    assert.equal(frames.at(-1).map.course, undefined);
    p.pauseTracking(); p.persist();
    now += 1000; p.tick(); await flushPromises();
    assert.equal(p.liveCourse, false); assert.equal(frames.at(-1).map, undefined);
    p.onDestroy(); assert.equal(p.liveCourse, false);
  }
});

test('real Live limited return uses the cached travel window and closes sharing on finish in both apps', async t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension, realMaps: true, Geolocation: class {
      start() {} stop() {} onChange() {} offChange() {} getStatus() { return 'A'; }
    } });
    click(p, 'More'); click(p, 'Mountain'); click(p, 'Begin session');
    p.session.trace = [[0, null, 100, 37, -122], [5, null, null, null, null],
      [10, null, 104, 37.0002, -122], [15, null, 108, 37.0004, -122], [20, null, 112, 37.0006, -122]];
    now += 20000; setPhase(p.session, 'descent', now);
    p.gpsEnabled = true;
    p.liveFix = () => ({ lat: 37.0006, lon: -122 }); p.fixAt = now;
    p.openMaps(); click(p, 'Return');
    const frames = [];
    p.request = async data => { if (data.method === 'climbLive') frames.push(data.frame); return { watching: true, ok: true }; };
    p.togglePhone(); p.toggleLiveMap(); p.show('phone'); click(p, 'Live course: Off');
    now += 1000; p.fixAt = now; p.tick(); await flushPromises();
    const model = p.mapCourseCache.model;
    const course = frames.at(-1).map.course;
    assert.ok(course); assert.equal(course.direction, 'return'); assert.equal(course.limited, true);
    assert.equal(course.waypoint, null); assert.equal(course.path.length, 3);
    assert.deepEqual(course.path[0], [-122, 37.0006]);
    assert.ok(course.path.every(row => row.length === 2));
    assert.equal(p.liveCourse, true);
    const read = p.readCourseModel;
    p.readCourseModel = () => { assert.fail('sender must not recompute navigation'); };
    now += 1000; await p.updatePhone(now); await flushPromises();
    assert.equal(p.mapCourseCache.model, model); assert.deepEqual(frames.at(-1).map.course, course);
    p.readCourseModel = read;
    click(p, 'Live course: On'); assert.equal(p.liveCourse, false);
    now += 1000; p.fixAt = now; p.tick(); await flushPromises();
    assert.equal(frames.at(-1).map.course, undefined); assert.equal(p.mapFollowing, 'return');
    click(p, 'Live course: Off');
    p.show('finish'); click(p, 'Save & finish'); await flushPromises();
    assert.equal(p.liveCourse, false); assert.equal(p.liveMap, false);
    assert.equal(p.session, null); assert.equal(frames.at(-1).closed, true);
    assert.equal(Object.hasOwn(frames.at(-1), 'map'), false);
    p.onDestroy();
  }
});

test('local book guide lookup prioritizes map then personal and limits sector reads to small candidate sets', () => {
  const row = bookRow();
  const guide = { ...bookRoute(row), pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.8' }, { discipline: 'rock', system: 'YDS', grade: '5.11a' }] };
  for (const source of ['map', 'personal', 'sector', 'dense', 'failure', 'single', 'conflict']) {
    const reads = [];
    const { p } = inputDevice({ nearbySectorNames: () => source === 'dense' ? ['A', 'B', 'C'] : ['A', 'B'],
      nearbySectors(point, names) { reads.push(names); if (source === 'failure') throw Error('Read failed'); return source === 'sector' ? [guide] : []; } });
    click(p, 'Outdoor');
    const personal = { ...guide, pitches: guide.pitches.map(pitch => ({ ...pitch, grade: '5.9' })) };
    if (source === 'map' || source === 'conflict') p.mapArea = { routes: [guide] };
    if (source === 'map' || source === 'personal' || source === 'conflict') p.routeChoices = [personal];
    if (source === 'single') p.mapArea = { routes: [bookRoute(row)] };
    const result = p.localBookGuide(row);
    if (['map', 'personal', 'sector', 'conflict'].includes(source)) {
      assert.deepEqual(result, source === 'personal' ? personal : guide);
      assert.notEqual(result.pitches, guide.pitches);
      assert.notEqual(result.point, guide.point);
    } else assert.equal(result, null);
    assert.equal(reads.length, ['sector', 'failure', 'single'].includes(source) ? 1 : 0);
    if (reads.length) assert.deepEqual(reads[0], ['A', 'B']);
    assert.equal(p.session, null); p.onDestroy();
  }
});

test('real book guide confirmation seeds P1 and continues P2 in both apps before start, at rest and automatically', () => {
  for (const extension of [false, true]) for (const flow of ['prestart', 'rest', 'auto']) {
    const row = bookRow();
    const guide = { ...bookRoute(row), pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.8' }, { discipline: 'rock', system: 'YDS', grade: '5.11a' }] };
    let sectorReads = 0, lookups = 0;
    const { p } = inputDevice({ extension, realSectors: true, nearbyBook: () => [row],
      nearbySectorNames: () => ['A', 'B', 'C'], nearbySectors() { sectorReads++; return []; } });
    click(p, 'Outdoor');
    if (flow !== 'prestart') click(p, 'Begin session');
    if (flow === 'auto') {
      p.gpsEnabled = true; p.liveFix = () => row.point;
      // The local guide becomes available after the opening book snapshot.
      assert.equal(p.openBook({ rows: [row], switching: false, prompt: null }), true);
    } else {
      p.mapTarget = { name: 'Offline', point: row.point }; p.mapTargetMode = 'Outdoor';
      p.openSectors(); click(p, 'Route book'); click(p, 'Target · Offline');
    }
    p.mapArea = { name: 'Guide cache', routes: [guide], approach: [] };
    const local = p.localBookGuide;
    p.localBookGuide = function (selected) { lookups++; return local.call(this, selected); };
    assert.equal(lookups, 0); assert.equal(sectorReads, 0);
    click(p, 'Book route · 5.10b/c');
    assert.equal(lookups, 1); assert.ok(p.widgets.some(w => w.spec.text === 'LOCAL GUIDE'));
    const snapshot = JSON.stringify(p.session);
    p.render(); click(p, 'P1/2 · YDS 5.8 · Next');
    assert.ok(p.widgets.some(w => w.spec.text === 'P2/2 · YDS 5.11a · Next'));
    assert.equal(lookups, 1); assert.equal(JSON.stringify(p.session), snapshot);
    click(p, flow === 'prestart' ? 'Prepare route' : flow === 'rest' ? 'Use route' : 'Start route');
    assert.equal(lookups, 2); assert.equal(sectorReads, 0);
    if (flow === 'prestart') {
      assert.equal(p.setup.grade, '5.8'); assert.equal(p.session, null);
      p.setup.startPhase = 'approach'; click(p, 'Begin session');
      assert.equal(p.session.phase, 'approach'); assert.equal(p.session.current, null);
      assert.deepEqual(p.checkpoints[0].selectedRoute.route.pitches, guide.pitches);
    }
    if (flow !== 'auto') {
      assert.equal(p.gpsEnabled, false); assert.equal(p.session.current, null); p.toggleClimb();
    }
    assert.equal(p.session.current.grade, '5.8');
    assert.equal(p.session.current.linkedPitch, false);
    assert.deepEqual(p.session.selectedRoute.route.pitches, guide.pitches);
    p.continuePitch(); assert.equal(p.session.current.grade, '5.11a'); assert.equal(p.session.current.linkedPitch, true);
    p.onDestroy();
  }
});

test('book guide changes require review again and stale owner confirmation cannot arm a route', () => {
  for (const extension of [false, true]) {
    const row = bookRow(), guide = { ...bookRoute(row), pitches: [
      { discipline: 'rock', system: 'YDS', grade: '5.8' }, { discipline: 'rock', system: 'YDS', grade: '5.11a' }] };
    const { p } = inputDevice({ extension, realSectors: true, nearbyBook: () => [row] });
    click(p, 'Outdoor'); p.mapArea = { routes: [guide] };
    p.mapTarget = { name: 'Offline', point: row.point }; p.mapTargetMode = 'Outdoor';
    p.openSectors(); click(p, 'Route book'); click(p, 'Target · Offline'); click(p, 'Book route · 5.10b/c');
    guide.pitches[0].grade = '5.9';
    click(p, 'Prepare route'); assert.equal(p.view, 'book'); assert.equal(p.preparedRoute || null, null);
    assert.match(p.bookPicker.notice, /changed/);
    const old = p.widgets.find(w => w.spec.text === 'Prepare route').spec.click_func;
    p.setup = { ...p.setup }; old(); assert.equal(p.preparedRoute || null, null);
    p.onDestroy(); old(); assert.equal(p.preparedRoute || null, null);
  }
});

test('automatic duplicate match upgrades a single map summary with a loaded guide without reading book files again', () => {
  for (const extension of [false, true]) {
    const row = bookRow(), guide = { ...bookRoute(row), pitches: [
      { discipline: 'rock', system: 'YDS', grade: '5.8' }, { discipline: 'rock', system: 'YDS', grade: '5.11a' }] };
    let reads = 0;
    const { p } = inputDevice({ extension, nearbyBook() { reads++; return [row]; } });
    click(p, 'Outdoor'); click(p, 'Begin session');
    p.mapArea = { routes: [bookRoute(row)] }; p.routeChoices = [guide]; p.gpsEnabled = true; p.liveFix = () => row.point;
    p.requestRouteStart();
    assert.equal(p.view, 'routePrompt'); assert.equal(p.routePrompt.bookRows.length, 0);
    click(p, 'Book route · 5.8');
    assert.deepEqual(p.session.selectedRoute.route.pitches, guide.pitches);
    assert.equal(p.session.current.grade, '5.8'); assert.equal(reads, 1);
    p.onDestroy();
  }
});

function pitchEditor(extension, saved, known = false, count = 15, mode = 'Outdoor', audio = {}) {
  const { p } = inputDevice({ ...audio, extension });
  if (extension) p.onResume();
  const now = Date.now();
  const s = createSession(mode, now - 4000, { discipline: mode === 'Outdoor' ? 'rock' : mode === 'Boulder' ? 'boulder' : 'lead', system: mode === 'Boulder' ? 'V' : 'YDS', grade: mode === 'Boulder' ? 'V2' : '5.9' });
  startAttempt(s, now - 4000, { pitchCount: 16, grade: s.grade }); finishAttempt(s, now - 3000);
  startAttempt(s, now - 2000, { pitchCount: count, nextPitch: true, grade: s.grade }); finishAttempt(s, now - 1000);
  const a = s.attempts[1];
  if (known) a.guidePitches = Array.from({ length: count }, () => ({ discipline: a.discipline, system: a.system, grade: a.grade }));
  if (saved) {
    finishSession(s, now); p.saved = s; p.session = null;
    p.records.set(String(s.startedAt), JSON.parse(JSON.stringify(s)));
  } else p.session = s;
  p.openEdit(1, 'routes'); p.field = 3; p.show('fields');
  return { p, s, a };
}

test('manual grouped pitch grades require explicit values and Confirm for P17–31 in both apps and saved edits', () => {
  for (const extension of [false, true]) for (const saved of [false, true]) {
    const { p, s, a } = pitchEditor(extension, saved);
    const original = JSON.stringify(a), first = JSON.stringify(s.attempts[0]);
    click(p, 'Pitch grades');
    assert.equal(p.pitchDraft.range, 'P17–31'); assert.equal(p.pitchDraft.start, 17);
    assert.ok(p.widgets.some(w => w.spec.text === 'P17 · YDS'));
    click(p, 'Review'); assert.equal(p.pitchDraft.notice, 'Missing P17');
    click(p, 'Use 5.9'); click(p, '+'); click(p, 'Next');
    click(p, 'Review'); assert.equal(p.pitchDraft.notice, 'Missing P18');
    for (let i = 1; i < 15; i++) { click(p, 'Use 5.9'); if (i < 14) click(p, 'Next'); }
    assert.equal(JSON.stringify(a), original);
    click(p, 'Review'); assert.equal(p.view, 'pitchReview');
    let saves = 0; const persist = p.persist;
    p.persist = function (edit) { assert.equal(edit, true); saves++; return persist.call(this, edit); };
    click(p, 'Confirm'); assert.equal(saves, 1); assert.equal(p.view, 'fields');
    assert.equal(a.grade, '5.9+'); assert.equal(a.guidePitches.length, 15);
    assert.equal(a.guidePitches[0].grade, '5.9+');
    assert.equal(JSON.stringify(s.attempts[0]), first);
    assert.equal(a.pitchCount, 15); assert.equal(p.pitchDraft, null);
    p.persist = persist; p.show('edit'); click(p, 'Undo edits');
    assert.equal(JSON.stringify(s.attempts[1]), original);
    p.onDestroy();
  }
});

test('known pitch drafts cancel without writes and preserve circle geometry and old controls', () => {
  for (const extension of [false, true]) for (const saved of [false, true]) {
    const { p, a } = pitchEditor(extension, saved, true, 2);
    const original = JSON.stringify(a);
    click(p, 'Pitch grades'); click(p, '+');
    const buttons = p.widgets.filter(w => w.type === 'button').map(w => w.spec);
    buttons.forEach((b, i) => {
      for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
      buttons.slice(i + 1).forEach(c => assert.ok(b.x + b.w <= c.x || c.x + c.w <= b.x || b.y + b.h <= c.y || c.y + c.h <= b.y));
    });
    click(p, 'Review'); click(p, 'Cancel'); assert.equal(JSON.stringify(a), original);
    click(p, 'Pitch grades'); click(p, '+'); p.back();
    assert.equal(p.view, 'fields'); assert.equal(JSON.stringify(a), original);
    p.onDestroy();
  }
});

test('pitch grade Confirm rolls back on storage failure and rejects stale state and callbacks', () => {
  for (const change of ['failure', 'phase', 'owner', 'attempt', 'signature', 'focus', 'close']) {
    const { p, a, s } = pitchEditor(false, false, true, 2);
    click(p, 'Pitch grades'); click(p, '+'); click(p, 'Review');
    const confirm = p.widgets.find(w => w.spec.text === 'Confirm').spec.click_func;
    const original = JSON.stringify(a);
    let saves = 0;
    p.persist = () => { saves++; throw Error('Storage full'); };
    if (change === 'phase') setPhase(s, 'prep', Date.now());
    if (change === 'owner') p.session = { ...s };
    if (change === 'attempt') s.attempts[1] = { ...a };
    if (change === 'signature') a.pitchCount = 3;
    if (change === 'focus') p.onPause();
    if (change === 'close') p.back();
    const before = JSON.stringify(a); confirm();
    assert.equal(JSON.stringify(a), before, change);
    assert.equal(saves, change === 'failure' ? 1 : 0);
    if (change === 'failure') { assert.equal(JSON.stringify(a), original); assert.match(p.pitchDraft.notice, /Check saved log/); }
    p.onDestroy(); confirm(); assert.equal(p.pitchDraft, null);
  }
});

test('pitch grade entry is restricted to Outdoor counts 2 through 64', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) for (const count of [1, 2, maxRoutePitches, maxRoutePitches + 1]) {
    const { p } = pitchEditor(false, false, false, count, mode);
    assert.equal(p.widgets.some(w => w.spec.text === 'Pitch grades'), mode === 'Outdoor' && count >= 2 && count <= maxRoutePitches);
    p.onDestroy();
  }
});

test('pitch grades preserve a running Mountain attempt and standalone keys use guarded draft actions', () => {
  for (const extension of [false, true]) {
    const { p, s } = pitchEditor(extension, false, true, 2);
    s.mountain = true;
    startAttempt(s, Date.now(), { grade: '5.11a', nextPitch: true });
    const live = JSON.stringify(s.current), prefill = p.pitchPrefill;
    const h = { p, key: key => p.handleKey(key, 'CLICK') };
    if (extension) click(p, 'Pitch grades');
    else { focusLabel(h, 'Pitch grades'); h.key('SELECT'); }
    click(p, '+');
    const old = p.widgets.find(w => w.spec.text === '+').spec.click_func;
    if (extension) click(p, 'Review'); else { focusLabel(h, 'Review'); h.key('SELECT'); }
    old(); assert.equal(p.view, 'pitchReview');
    if (extension) click(p, 'Confirm'); else { focusLabel(h, 'Confirm'); h.key('SELECT'); }
    assert.equal(JSON.stringify(s.current), live);
    assert.equal(p.pitchPrefill, prefill);
    assert.equal(s.attempts[1].guidePitches[0].grade, '5.9+');
    p.onDestroy();
  }
});

test('pitch grade saves verify actual stored labels, roll back silent failure and allow retry', () => {
  for (const extension of [false, true]) for (const saved of [false, true]) {
    let silent = true;
    const { p, s, a } = pitchEditor(extension, saved, true, 2, 'Outdoor', { silentSave: () => silent });
    if (saved) { s.syncedAt = Date.now(); p.records.set(String(s.startedAt), JSON.parse(JSON.stringify(s))); }
    const original = JSON.stringify(a);
    click(p, 'Pitch grades'); click(p, '+'); click(p, 'Review');
    assert.ok(p.widgets.some(w => w.spec.text === 'One time and result'));
    click(p, 'Confirm');
    assert.equal(p.view, 'pitchReview'); assert.match(p.pitchDraft.notice, /Check saved log/);
    assert.equal(JSON.stringify(a), original);
    silent = false; click(p, 'Confirm');
    assert.equal(p.view, 'fields'); assert.equal(a.grade, '5.9+');
    const stored = p.readPitchGradesSession();
    assert.equal(stored.attempts[1].grade, '5.9+');
    assert.deepEqual(stored.attempts[1].guidePitches.map(pitch => pitch.grade), ['5.9+', '5.9']);
    assert.notEqual(stored.attempts[1].guidePitches, a.guidePitches);
    p.onDestroy();
  }
});

test('saved pitch Confirm never recreates a deleted record or replaces a changed stored session', () => {
  for (const extension of [false, true]) for (const change of ['deleted', 'replaced', 'edited']) {
    const { p, s, a } = pitchEditor(extension, true, true, 2);
    click(p, 'Pitch grades'); click(p, '+'); click(p, 'Review');
    const id = String(s.startedAt), original = JSON.stringify(a);
    if (change === 'deleted') p.records.delete(id);
    else {
      const replacement = JSON.parse(JSON.stringify(s));
      if (change === 'replaced') replacement.finishedAt++;
      else replacement.attempts[0].style = 'Flash';
      p.records.set(id, replacement);
    }
    const stored = JSON.stringify(p.records.get(id)), writes = p.writes.length;
    click(p, 'Confirm');
    assert.match(p.pitchDraft.notice, /Saved log changed/);
    assert.equal(p.writes.length, writes); assert.equal(JSON.stringify(p.records.get(id)), stored);
    assert.equal(JSON.stringify(a), original);
    click(p, 'Cancel'); assert.equal(p.view, 'fields'); assert.equal(p.pitchDraft, null);
    p.onDestroy();
  }
});

test('pitch Review identifies unchanged, single, multiple and newly assigned grades without extra state', () => {
  for (const extension of [false, true]) for (const kind of ['same', 'single', 'multiple', 'new']) {
    const { p } = pitchEditor(extension, false, kind !== 'new', 2);
    click(p, 'Pitch grades');
    if (kind === 'new') { click(p, 'Use 5.9'); click(p, 'Next'); click(p, 'Use 5.9'); }
    if (kind === 'single' || kind === 'multiple') click(p, '+');
    if (kind === 'multiple') { click(p, 'Next'); click(p, '+'); }
    click(p, 'Review');
    const expected = { same: 'No grade changes', single: 'P17 · 5.9 → 5.9+', multiple: '2 grades changed', new: '2 pitch grades set' }[kind];
    const line = p.widgets.find(w => w.spec.text === expected);
    assert.ok(line); assert.equal(line.spec.y, 228); assert.equal(line.spec.text_size, 21);
    assert.ok(line.spec.y + line.spec.h <= 284);
    assert.ok(p.widgets.some(w => /^Hardest · YDS /.test(w.spec.text || '')));
    assert.ok(p.widgets.some(w => w.spec.text === 'P17–18'));
    assert.ok(p.widgets.some(w => w.spec.text === 'One time and result'));
    click(p, 'Cancel'); p.onDestroy();
  }
});

test('standalone crown delegates flat-map zoom with throttle while focused and profile controls retain navigation', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  const h = inputDevice({ realMaps: true }), { p } = h;
  click(p, 'Outdoor'); click(p, 'Begin session'); p.openMaps(); click(p, 'Track');
  const zoom = [];
  p.zoomMap = delta => zoom.push(delta);
  assert.equal(h.crown(-1), true); assert.deepEqual(zoom, [1]);
  h.crown(1); assert.deepEqual(zoom, [1]);
  now += 100; h.crown(1); assert.deepEqual(zoom, [1, -1]);
  h.key('DOWN'); assert.equal(p.buttonFocus.active(), true);
  now += 100; h.crown(-1); assert.equal(zoom.length, 2);
  h.key('BACK'); assert.equal(p.buttonFocus.active(), false); assert.equal(p.view, 'map');
  click(p, 'Profile'); now += 100; h.crown(-1);
  assert.equal(zoom.length, 2); assert.equal(p.buttonFocus.active(), true);
  p.locked = true; now += 100; assert.equal(h.crown(-1), false);
  p.locked = false; const stale = h.crowns.at(-1); p.onPause();
  assert.equal(stale('HOME', -1), false); p.onDestroy(); assert.equal(stale('HOME', -1), false);
});

test('map shortcut Data round trips preserve viewport and profile without changing consent or session', () => {
  for (const mode of ['Outdoor', 'Mountain', 'Bouldering']) for (const profile of [false, true]) {
    const h = inputDevice({ realMaps: true }), { p } = h;
    if (mode === 'Mountain') click(p, 'More');
    click(p, mode); click(p, 'Begin session'); p.openMaps(); click(p, 'Track');
    if (profile) click(p, 'Profile');
    p.mapViewport = { zoom: 4, panX: 12, panY: -15 };
    const viewport = { ...p.mapViewport }, session = JSON.stringify(p.session), gps = p.gpsEnabled;
    for (const key of ['BACK', 'SHORTCUT']) {
      h.key('SHORTCUT'); assert.equal(p.view, 'data'); assert.equal(p.dataOrigin, 'map');
      h.key(key); assert.equal(p.view, 'map'); assert.equal(p.mapMode, 'track'); assert.equal(p.mapProfile, profile);
      assert.deepEqual(p.mapViewport, viewport); assert.equal(p.gpsEnabled, gps);
      assert.equal(JSON.stringify(p.session), session);
    }
    p.locked = true; h.key('SHORTCUT'); assert.equal(p.view, 'map'); p.locked = false;
    p.onDestroy();
  }
});

test('real map crown zoom clamps while touch Zoom wraps and panned Back resets before exit', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  const h = inputDevice({ realMaps: true }), { p } = h;
  click(p, 'Outdoor'); click(p, 'Begin session'); p.openMaps(); click(p, 'Track');
  for (let i = 0; i < 8; i++) { now += 100; h.crown(-1); }
  assert.equal(p.mapViewport.zoom, 32);
  now += 100; h.crown(1); assert.equal(p.mapViewport.zoom, 16);
  for (let i = 0; i < 8; i++) { now += 100; h.crown(1); }
  assert.equal(p.mapViewport.zoom, 1);
  for (let i = 0; i < 5; i++) click(p, 'Zoom');
  assert.equal(p.mapViewport.zoom, 32);
  click(p, 'Zoom'); assert.equal(p.mapViewport.zoom, 1);
  p.mapViewport = { zoom: 4, panX: 10, panY: -15 };
  h.key('BACK'); assert.equal(p.view, 'map');
  assert.deepEqual(p.mapViewport, { zoom: 4, panX: 0, panY: 0 });
  h.key('BACK'); assert.equal(p.view, 'maps');
  p.onDestroy();
});

test('real Appearance persists and touch Data preserves every active map and profile in both apps', () => {
  for (const extension of [false, true]) for (const mode of ['Outdoor', 'Mountain', 'Bouldering']) {
    const h = inputDevice({ extension, realMaps: true }), { p } = h;
    const area = validateArea({ name: 'Appearance test', source: 'Synthetic', osm: true, routes: [outdoorRoute('Guide')],
      approach: [[-122.4, 37.7, 100], [-122.399, 37.701, 120]], lines: [] });
    p.records.set('climb-area', JSON.stringify(area));
    if (mode === 'Mountain') click(p, 'More');
    click(p, mode); click(p, 'Begin session');
    p.openMaps(); click(p, 'Settings'); click(p, 'Appearance');
    const staleStyle = p.widgets.find(w => w.spec.text === 'Style: Hybrid').spec.click_func;
    click(p, 'Style: Hybrid'); assert.equal(p.mapAppearance.style, 'Landscape');
    staleStyle(); assert.equal(p.mapAppearance.style, 'Landscape');
    click(p, 'Style: Landscape'); click(p, 'Color: Dark');
    assert.deepEqual(p.mapAppearance, { style: 'Topo', light: true });
    const saved = p.records.get('climb-map-appearance');
    assert.deepEqual(JSON.parse(saved), p.mapAppearance);
    click(p, 'Back'); assert.equal(p.mapSettings, true); click(p, 'Back');
    const consent = p.gpsEnabled, session = JSON.stringify(p.session);
    const bounds = () => {
      const buttons = p.widgets.filter(w => w.type === 'button').map(w => w.spec);
      buttons.forEach((a, i) => {
        for (const x of [a.x, a.x + a.w]) for (const y of [a.y, a.y + a.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, a.text);
        buttons.slice(i + 1).forEach(b => assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, a.text + '/' + b.text));
      });
    };
    for (const mapMode of ['approach', 'track', 'return']) for (const profile of [false, true]) {
      p.openMap(mapMode, profile);
      bounds();
      assert.ok(p.dynamic.mapTopo.value.includes('© OpenStreetMap · ODbL'));
      p.mapViewport = { zoom: 4, panX: 14, panY: -9 };
      const viewport = { ...p.mapViewport };
      const data = p.widgets.find(w => w.spec.text === 'Data').spec.click_func;
      data(); assert.equal(p.view, 'data'); assert.equal(p.dataOrigin, 'map');
      data(); assert.equal(p.view, 'data', 'old map tap cannot run from Data');
      click(p, 'Back'); assert.equal(p.view, 'map');
      assert.equal(p.mapMode, mapMode); assert.equal(p.mapProfile, profile);
      assert.deepEqual(p.mapViewport, viewport); bounds();
      assert.equal(p.gpsEnabled, consent); assert.equal(JSON.stringify(p.session), session);
    }
    const oldData = p.widgets.find(w => w.spec.text === 'Data').spec.click_func;
    p.onPause(); oldData(); assert.equal(p.view, 'map');
    p.onDestroy(); oldData(); assert.equal(p.alive, false);
    const next = inputDevice({ extension, realMaps: true }).p;
    next.records.set('climb-map-appearance', saved);
    if (mode === 'Mountain') click(next, 'More');
    click(next, mode); click(next, 'Begin session'); next.openMaps();
    assert.deepEqual(next.mapAppearance, { style: 'Topo', light: true });
    assert.equal(next.gpsEnabled, false); next.onDestroy();
  }
});

test('map shortcut leaves previews and paused sessions alone and Workout registers no crown or keys', () => {
  const h = inputDevice({ realMaps: true }), { p } = h;
  click(p, 'Outdoor'); p.openMaps(); click(p, 'Approach');
  assert.equal(h.key('SHORTCUT'), false); assert.equal(p.view, 'map');
  p.show('setup'); click(p, 'Begin session'); p.pauseTracking(); p.openMaps(); click(p, 'Track');
  assert.equal(h.key('SHORTCUT'), false); assert.equal(p.view, 'map'); p.onDestroy();
  const workout = inputDevice({ extension: true, realMaps: true });
  assert.equal(workout.keys.length, 0); assert.equal(workout.crowns.length, 0);
  assert.equal(workout.p.handleKey('SHORTCUT', 'CLICK'), false);
  assert.equal(workout.p.handleCrown('HOME', -1), false); workout.p.onDestroy();
});

test('real map pan listeners detach before canvas deletion and cannot move replacements in either app', () => {
  const events = { CLICK_DOWN: 11, CLICK_UP: 12, MOVE: 13, MOVE_OUT: 14 };
  for (const extension of [false, true]) {
    const canvases = [];
    let deleted = 0;
    const workout = () => {}; workout.reset = () => {};
    const p = page({ realMaps: true, workout: extension ? workout : null, events,
      createWidget(type, spec) {
        const widget = { type, spec, listeners: new Map(), setProperty(_, value) { this.value = value; },
          clear() {}, setPaint() {}, drawLine() {}, drawText() {},
          addEventListener(event, callback) { this.listeners.set(event, callback); },
          removeEventListener(event, callback) { assert.equal(this.listeners.get(event), callback); this.listeners.delete(event); }
        };
        if (type === 'canvas') canvases.push(widget);
        return widget;
      },
      deleteWidget(widget) {
        assert.equal(widget.listeners.size, 0, 'listeners must detach before native widget deletion');
        if (widget.type === 'canvas') deleted++;
      }
    });
    p.render = p.renderPage; p.request = async () => ({ ok: true }); p.build();
    click(p, 'Outdoor'); click(p, 'Begin session'); p.openMaps(); click(p, 'Track');
    const drag = listeners => {
      listeners.get(events.CLICK_DOWN)({ x: 100, y: 100 });
      listeners.get(events.MOVE)({ x: 120, y: 110 });
      listeners.get(events.CLICK_UP)({ x: 120, y: 110 });
    };
    for (const action of ['data', 'profile', 'map']) {
      const old = p.dynamic.mapCanvas;
      assert.equal(old.listeners.size, 4);
      const stale = new Map(old.listeners);
      p.mapViewport = { zoom: 4, panX: 0, panY: 0 };
      drag(old.listeners); assert.equal(p.mapViewport.panX, p.mapProfile ? 0 : 20);
      if (action === 'data') {
        if (extension) click(p, 'Data'); else p.handleKey('SHORTCUT', 'CLICK');
        assert.equal(p.view, 'data'); assert.equal(old.listeners.size, 0);
        click(p, 'Back');
      } else click(p, action === 'profile' ? 'Profile' : 'Map');
      assert.equal(old.listeners.size, 0);
      const replacement = p.dynamic.mapCanvas;
      assert.notEqual(replacement, old); assert.equal(replacement.listeners.size, 4);
      const before = { ...p.mapViewport }; drag(stale); assert.deepEqual(p.mapViewport, before);
      if (!p.mapProfile) { drag(replacement.listeners); assert.equal(p.mapViewport.panX, before.panX + 20); }
    }
    assert.ok(deleted >= 3);
    const last = p.dynamic.mapCanvas, stale = new Map(last.listeners);
    p.onPause(); assert.equal(last.listeners.size, 4, 'focus loss keeps reusable widgets');
    const before = { ...p.mapViewport }; drag(stale); assert.deepEqual(p.mapViewport, before);
    p.onResume(); assert.equal(last.listeners.size, 0);
    const finalCanvas = p.dynamic.mapCanvas;
    assert.equal(finalCanvas.listeners.size, 4);
    p.onDestroy(); assert.equal(finalCanvas.listeners.size, 0);
    const after = { ...p.mapViewport }; drag(stale); assert.deepEqual(p.mapViewport, after);
    assert.ok(canvases.every(canvas => canvas.listeners.size === 0));
  }
});

test('Mountain 3D preference is verified, setup-only and never enables GPS in either app', () => {
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension });
    click(p, 'More'); click(p, 'Mountain');
    const button = p.widgets.find(w => w.spec.text === '3D dist: Off').spec;
    assert.deepEqual([button.x, button.y, button.w], [245, 144, 155]);
    click(p, '3D dist: Off');
    assert.ok(p.widgets.some(w => w.spec.text === 'Approach · Uses steps'));
    assert.equal(p.records.get('climb-mountain-3d'), 'true');
    assert.equal(p.setup.distance3D, true);
    assert.equal(Boolean(p.setup.gpsEnabled), false);
    click(p, 'Technical climbing'); p.back();
    assert.ok(p.widgets.some(w => w.spec.text === '3D dist: On'));
    const stale = p.widgets.find(w => w.spec.text === '3D dist: On').spec.click_func;
    click(p, 'Begin session');
    assert.equal(p.session.distance3D, true); stale(); assert.equal(p.session.distance3D, true);
    assert.equal(p.checkpoints[0].distance3D, true);
    p.updateLive(); assert.match(p.dynamic.stats.value, /GPS off$/); assert.doesNotMatch(p.dynamic.stats.value, /3D/);
    p.session = null; p.show('home'); click(p, 'Outdoor'); click(p, 'Begin session');
    assert.equal(Object.hasOwn(p.session, 'distance3D'), false);
    p.session = null; p.show('home'); click(p, 'More'); click(p, 'Mountain');
    assert.equal(p.setup.distance3D, true);
    p.onDestroy();
  }
});

test('Mountain 3D setup preserves its value on readback or write failure and ignores stale owners', () => {
  for (const failure of ['write', 'silent', 'readback', 'read']) {
    const { p } = inputDevice();
    const get = p.dataStorage.getItem;
    let wrote = false;
    p.dataStorage.getItem = key => {
      if (key === 'climb-mountain-3d' && (failure === 'read' || failure === 'readback' && wrote)) throw Error('Unavailable');
      return get(key);
    };
    p.dataStorage.setItem = () => { wrote = true; if (failure === 'write') throw Error('Unavailable'); };
    click(p, 'More'); click(p, 'Mountain');
    assert.equal(p.setup.distance3D, false);
    click(p, '3D dist: Off');
    assert.equal(p.setup.distance3D, false); assert.match(p.distance3DNotice, /not saved/);
    const stale = p.widgets.find(w => w.spec.text === '3D dist: Off').spec.click_func;
    p.setup = { ...p.setup }; stale(); assert.equal(p.setup.distance3D, false);
    p.onDestroy();
  }
});

test('Mountain live distance labels reflect measured height coverage instead of the preference alone', () => {
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension });
    click(p, 'More'); click(p, 'Mountain'); click(p, '3D dist: Off'); click(p, 'Begin session');
    p.gpsEnabled = true; p.updateLive();
    assert.match(p.dynamic.stats.value, /GPS —$/);
    assert.doesNotMatch(p.dynamic.stats.value, /3D/);
    const stats = p.session.phaseStats.approach = { gpsCount: 3, distanceM: 60, distance3DCount: 0 };
    for (const [paired, label] of [[0, 'GPS'], [1, 'Mixed'], [3, '3D']]) {
      stats.distance3DCount = paired; p.updateLive();
      assert.ok(p.dynamic.stats.value.endsWith(`${label} 60 m`));
    }
    p.gpsEnabled = false; p.updateLive();
    assert.match(p.dynamic.stats.value, /GPS off$/);
    assert.doesNotMatch(p.dynamic.stats.value, /3D|Mixed/);
    p.onDestroy();
  }
});

test('watch trace forwards physical altitude and GPS timestamps without refreshing stale samples', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const samples = [];
    const { p } = inputDevice({ extension, recordTrace(s, at, sample) { samples.push(sample); return false; } });
    click(p, 'More'); click(p, 'Mountain'); click(p, 'Begin session');
    p.fixAt = now - 1000; p.altAt = now - 2000; p.lastAltitude = 123;
    p.liveFix = () => ({ lat: 37, lon: -122 });
    p.tick();
    assert.equal(samples.at(-1).fixAt, now - 1000);
    assert.equal(samples.at(-1).altAt, now - 2000);
    now += 6000; p.tick();
    assert.equal(samples.at(-1).point, null); assert.equal(samples.at(-1).altitude, null);
    assert.equal(samples.at(-1).fixAt, now - 7000);
    assert.equal(samples.at(-1).altAt, now - 8000);
    p.onDestroy();
  }
});

test('Mountain 3D sensor legs cross the auto-lap threshold before horizontal legs in both apps', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) for (const enabled of [false, true]) {
    let latitude = 37, altitude = 100;
    const { p } = inputDevice({ extension,
      Barometer: class { onChange() {} offChange() {} getAltitude() { return altitude; } },
      Geolocation: class {
        onChange() {} offChange() {} start() {} stop() {}
        getStatus() { return 'A'; } getLatitude() { return latitude; } getLongitude() { return -122; }
      }
    });
    click(p, 'More'); click(p, 'Mountain');
    if (enabled) click(p, '3D dist: Off');
    click(p, 'GPS: Off'); click(p, 'Begin session');
    p.activityProfile = validateActivity({ alerts: { autoLapM: 100 } });
    for (let i = 0; i <= 5; i++) {
      if (i) { now += 5000; latitude += 0.000171; altitude += 8; }
      p.altListener(); p.gpsListener(); p.tick();
    }
    const stats = p.session.phaseStats.approach;
    assert.equal(stats.gpsCount, 5);
    if (enabled) {
      assert.ok(stats.horizontalM > 94 && stats.horizontalM < 96);
      assert.ok(stats.distanceM > 102 && stats.distanceM < 104);
      assert.equal(stats.distance3DCount, 5);
      assert.equal(p.session.travelLaps.length, 1);
      assert.equal(p.session.travelLaps[0].trigger, 'distance');
      assert.match(p.dynamic.stats.value, /3D/);
    } else {
      assert.ok(stats.distanceM > 94 && stats.distanceM < 96);
      assert.equal(stats.horizontalM, undefined);
      assert.equal(stats.distance3DCount, undefined);
      assert.equal(p.session.travelLaps || null, null);
      assert.doesNotMatch(p.dynamic.stats.value, /3D/);
    }
    p.onDestroy();
  }
});

test('real Hills settings persist and nested Back works before start in both apps', () => {
  for (const extension of [false, true]) for (const mode of ['Outdoor', 'Mountain']) {
    const h = inputDevice({ extension, realMaps: true }), { p } = h;
    p.records.set('climb-area', readFileSync(new URL('../examples/hills.json', import.meta.url), 'utf8'));
    if (mode === 'Mountain') click(p, 'More');
    click(p, mode); click(p, 'Controls'); click(p, 'Maps'); click(p, 'Settings'); click(p, 'Hills');
    assert.equal(p.mapHills, true);
    click(p, 'Hill alerts: On');
    assert.equal(p.records.get('climb-hill-alerts'), 'false');
    if (extension) click(p, 'Back'); else h.key('BACK');
    assert.equal(p.mapSettings, true); assert.equal(p.mapHills, false);
    click(p, 'Hills'); assert.ok(p.widgets.some(w => w.spec.text === 'Hill alerts: Off'));
    click(p, 'Back'); click(p, 'Back'); click(p, 'Back'); click(p, 'Back');
    click(p, 'Begin session');
    assert.equal(p.hillAlerts, false); assert.equal(p.session.current, null);
    p.onDestroy();
  }
});

test('real followed hills update before Data, coexist with waypoints and clear on stale GPS in both apps', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) for (const mode of ['Outdoor', 'Mountain']) for (const reverse of [false, true]) {
    const h = inputDevice({ extension, realMaps: true, Geolocation: class {
      start() {} stop() {} onChange() {} offChange() {}
      getStatus() { return 'A'; }
    } }), { p } = h;
    const area = validateArea(JSON.parse(readFileSync(new URL('../examples/hills.json', import.meta.url), 'utf8')));
    p.records.set('climb-area', JSON.stringify(area));
    if (mode === 'Mountain') click(p, 'More');
    click(p, mode); click(p, 'Controls'); click(p, 'Maps');
    if (reverse) { click(p, 'Settings'); click(p, 'Approach: Forward'); click(p, 'Back'); }
    click(p, 'Follow at start: Off');
    click(p, 'Back'); click(p, 'Back'); click(p, 'Begin session');
    assert.equal(p.mapFollowing, 'approach');
    assert.equal(p.mapHill || null, null, 'preview never produces live guidance');
    p.gpsEnabled = true;
    const path = reverse ? area.approach.slice().reverse() : area.approach;
    let point = { lon: path[0][0], lat: path[0][1] };
    p.liveFix = () => point;
    let buzzes = 0;
    p.vibrator = { stop() {}, start() { buzzes++; } };
    p.fixAt = now; p.tick();
    assert.ok(p.mapHill);
    const firstRemaining = p.mapHill.remaining;
    assert.equal(buzzes, 1);
    now += 1000; p.tick(); assert.equal(buzzes, 1, 'same sensor fix does not repeat cue');
    now += 4000; point = { lon: path[1][0], lat: path[1][1] }; p.fixAt = now; p.tick();
    assert.ok(p.mapHill.remaining < firstRemaining);
    assert.ok(p.mapHill.percent > 0);
    p.openData('live');
    p.position = point;
    p.dataState.page = p.phonePageCount() + p.nativePageCount() + p.standardPageCount() - 1;
    p.render();
    assert.ok(p.widgets.some(w => w.spec.text === 'DAYLIGHT'));
    assert.ok(p.widgets.some(w => w.spec.text === daylight(point, now).sunNext));
    p.moveData(-1);
    assert.ok(p.widgets.some(w => w.spec.text === 'HILL PROGRESS'));
    const custom = p.phonePageCount() + p.nativePageCount() + p.standardPageCount();
    p.dataState.page = custom; p.render();
    now += 6000; p.tick();
    assert.equal(p.mapHill, null);
    assert.equal(p.dataState.page, p.phonePageCount() + p.nativePageCount() + p.standardPageCount(), 'custom page remains selected');
    now += 1000; p.fixAt = now; p.tick();
    assert.ok(p.mapHill);
    assert.equal(buzzes, 1, 'fresh recovery retains cue history');
    for (let i = 2; i < path.length; i++) {
      now += 5000; point = { lon: path[i][0], lat: path[i][1] }; p.fixAt = now; p.tick();
    }
    assert.ok(buzzes >= 2 && buzzes <= 3, 'entry and apex/completion cues stay bounded');
    assert.ok(p.session.waypointVisits.some(visit => visit.name === 'Summit'));
    p.onPause(); assert.equal(p.mapHill, null); assert.equal(p.courseNotice, '');
    p.onDestroy();
  }
});

test('real return guidance keeps progress with alerts off and excludes Boulder and track previews', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension, realMaps: true, Geolocation: class {
      start() {} stop() {} onChange() {} offChange() {} getStatus() { return 'A'; }
    } });
    const area = validateArea(JSON.parse(readFileSync(new URL('../examples/hills.json', import.meta.url), 'utf8')));
    p.records.set('climb-area', JSON.stringify(area));
    p.records.set('climb-hill-alerts', 'false');
    click(p, 'More'); click(p, 'Mountain'); click(p, 'Begin session');
    const start = p.session.startedAt;
    p.session.trace = area.approach.map((row, i) => [i * 5, null, row[2], row[1], row[0]]);
    now = start + 40000;
    setPhase(p.session, 'descent', now);
    p.gpsEnabled = true;
    let point = { lon: area.approach[8][0], lat: area.approach[8][1] };
    p.liveFix = () => point; p.fixAt = now;
    let buzzes = 0; p.vibrator = { stop() {}, start() { buzzes++; } };
    p.openMaps(); click(p, 'Return'); p.tick();
    assert.equal(p.mapFollowing, 'return'); assert.ok(p.mapHill);
    const remaining = p.mapHill.remaining;
    now += 5000; point = { lon: area.approach[7][0], lat: area.approach[7][1] }; p.fixAt = now; p.tick();
    assert.ok(p.mapHill.remaining < remaining);
    assert.equal(buzzes, 0);
    p.endCourse(); p.openMap('track'); p.tick(); assert.equal(p.mapHill, null);
    p.session.mode = 'Boulder'; p.openMap('approach'); p.tick(); assert.equal(p.mapHill, null);
    p.onDestroy();
  }
});

test('Mountain setup is distinct, opt-in and isolated from ordinary Outdoor in both apps', () => {
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension });
    click(p, 'More'); assert.equal(p.view, 'homeTools');
    const mountain = p.widgets.find(w => w.spec.text === 'Mountain').spec;
    assert.ok(mountain.x >= 0 && mountain.y >= 0 && mountain.w > 0 && mountain.h > 0);
    assert.ok(mountain.x + mountain.w <= 480 && mountain.y + mountain.h <= 480);
    click(p, 'Mountain');
    assert.equal(p.setup.mode, 'Outdoor');
    assert.equal(p.setup.mountain, true);
    assert.equal(p.setup.startPhase, 'approach');
    assert.ok(p.widgets.some(w => w.spec.text === 'Approach · Uses steps'));
    assert.equal(p.widgets.some(w => w.spec.text === 'YDS'), false);
    assert.equal(p.setup.gpsEnabled || false, false);
    click(p, 'GPS: Off');
    assert.equal(p.setup.gpsEnabled, true);
    click(p, 'Technical climbing');
    assert.ok(p.widgets.some(w => w.spec.text === 'YDS'));
    click(p, 'Begin session');
    assert.equal(p.session.mountain, true);
    assert.equal(p.session.phase, 'approach');
    p.openData('live');
    assert.equal(p.dataState.page, p.nativePageCount() + 5);
    p.onDestroy();
    const next = inputDevice({ extension }).p;
    click(next, 'Outdoor');
    assert.equal(next.setup.mountain, undefined);
    assert.equal(next.setup.gpsEnabled, undefined);
    next.onDestroy();
  }
});

test('Mountain travel samples only in active travel and clears sensor ownership on interruption', () => {
  let constructions = 0, reads = 0, samples = 0;
  const { p } = inputDevice({ Step: class { constructor() { constructions++; } getCurrent() { reads++; return 1234; } },
    sampleMountain(s, state, now, sample) { samples++; assert.equal(sample.steps, 1234); },
    mountainAlert: () => null, markDistanceLap: () => null });
  click(p, 'More'); click(p, 'Mountain'); click(p, 'Begin session');
  p.tick(); p.tick();
  assert.equal(constructions, 1); assert.equal(reads, 2); assert.equal(samples, 2);
  p.onPause();
  assert.equal(p.mountainOwner, null); assert.equal(p.mountainStep, null);
  p.tick(); assert.equal(reads, 2);
  p.onResume(); p.tick(); assert.equal(constructions, 2);
  setPhase(p.session, 'rest', Date.now()); p.tick();
  assert.equal(p.mountainOwner, null); assert.equal(reads, 3);
  p.onDestroy();
});

test('distance laps persist while locked and Mountain alert notices respect priority', () => {
  const lap = { duration: 60000 };
  let previous;
  const { p } = inputDevice({ sampleMountain() {}, mountainAlert: () => 'Low cadence',
    markDistanceLap(s, now, limit, before) { previous = before; return lap; } });
  click(p, 'More'); click(p, 'Mountain'); click(p, 'Begin session');
  p.session.phaseStats.approach = { distanceM: 90 };
  p.locked = true;
  const count = p.checkpoints.length;
  p.tick();
  assert.equal(previous, 90);
  assert.ok(p.checkpoints.length > count);
  assert.equal(p.activityNotice, 'Low cadence');
  assert.equal(p.reminderText(), 'Low cadence');
  p.onDestroy();
});

test('Mountain cadence continues with GPS off and technical Back restores the travel panel', t => {
  let now = 1700000000000, steps = 10;
  t.mock.method(Date, 'now', () => now);
  const { p } = inputDevice({ Step: class { getCurrent() { return steps; } } });
  click(p, 'More'); click(p, 'Mountain');
  click(p, 'Technical climbing');
  p.back();
  assert.ok(p.widgets.some(w => w.spec.text === 'Technical climbing'));
  p.setup.startPhase = 'rest'; p.render();
  assert.ok(p.widgets.some(w => w.spec.text === 'Rest · Uses steps'));
  p.setup.startPhase = 'approach'; click(p, 'Begin session');
  p.tick();
  for (let i = 0; i < 3; i++) {
    p.stopGps(); now += 1000; steps += 2; p.tick();
  }
  assert.equal(p.session.motion.cadenceSteps, 6);
  assert.equal(p.session.motion.cadenceMs, 3000);
  const before = p.session.motion.cadenceSteps;
  p.onPause(); now += 60000; steps += 100; p.onResume(); p.tick();
  assert.equal(p.session.motion.cadenceSteps, before);
  p.onDestroy();
});

test('real distance lap closes after trace increment and reports Auto lap without another HR vibration', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  const { p } = inputDevice({ recordTrace(s, at) {
    s.phaseStats.approach = { distanceM: 120, gpsCount: 2 };
    s.phaseGpsAt = at;
    return true;
  } });
  click(p, 'More'); click(p, 'Mountain'); click(p, 'Begin session');
  p.activityProfile = { pages: [], alerts: { autoLapM: 100 } };
  let vibrations = 0;
  p.vibrator = { stop() {}, start() { vibrations++; } };
  p.activityNotice = 'High HR'; p.activityNoticeUntil = now + 5000;
  p.locked = true; now += 1000; p.tick();
  assert.equal(p.session.travelLaps.length, 1);
  assert.equal(p.session.travelLaps[0].trigger, 'distance');
  assert.match(p.lapNotice, /^Auto lap /);
  assert.equal(p.reminderText(), 'High HR');
  assert.equal(vibrations, 0);
  assert.equal(p.checkpoints.at(-1).travelLaps.length, 1);
  p.tick(); assert.equal(p.session.travelLaps.length, 1);
  p.onDestroy();
});

test('saved Mountain without technical climbs reuses measured trip totals', () => {
  const { p } = inputDevice();
  const s = createSession('Outdoor', 1000, { discipline: 'rock' });
  s.mountain = true;
  finishSession(s, 61000);
  s.phaseStats.approach = { distanceM: 123, gpsCount: 2, altCount: 2, gainM: 20, lossM: 3 };
  p.saved = s; p.show('summary');
  const text = p.widgets.map(w => w.spec.text);
  assert.ok(text.includes('MOUNTAIN'));
  assert.ok(text.includes('GPS 123 m'));
  assert.ok(text.includes('Gain 20 m · Loss 3 m'));
  assert.equal(text.includes('No sent grade yet'), false);
  p.onDestroy();
});

test('saved 3D Mountain summary names trip distance while legacy GPS labels remain in both apps', () => {
  for (const extension of [false, true]) for (const enabled of [false, true]) {
    const { p } = inputDevice({ extension });
    const s = createSession('Outdoor', 1000);
    s.mountain = true;
    if (enabled) s.distance3D = true;
    finishSession(s, 61000);
    s.phaseStats.approach = { distanceM: 110, horizontalM: 90, distance3DCount: 1, gpsCount: 2 };
    p.saved = s; p.show('summary');
    const text = p.widgets.map(w => w.spec.text);
    assert.ok(text.includes(enabled ? 'Trip distance 110 m' : 'GPS 110 m'));
    assert.ok(text.includes(enabled ? '3D travel in Stats' : 'Measured trip'));
    assert.equal(text.includes(enabled ? 'GPS 110 m' : 'Trip distance 110 m'), false);
    p.onDestroy();
  }
});

test('saved Mountain Stats appear once after Outdoor trip through keys and touch', () => {
  for (const extension of [false, true]) {
    const h = inputDevice({ extension }), { p } = h;
    click(p, 'More'); click(p, 'Mountain'); click(p, 'Begin session');
    p.session.motion = { distanceM: 100, speedMs: 60000, maxSpeed: 7, cadenceSteps: 120, cadenceMs: 60000, strideM: 100, strideSteps: 120 };
    p.show('finish'); click(p, 'Save & finish');
    if (extension) click(p, 'Stats'); else { focusLabel(h, 'Stats'); h.key('HOME'); }
    let previous = '', count = 0;
    do {
      const heading = p.widgets.find(w => w.type === 'text' && w.spec.y === 83).spec.text.replace(/ · \d+\/\d+$/, '');
      if (heading === 'Mountain') {
        count++;
        assert.equal(previous, 'Outdoor trip');
        const rows = p.widgets.filter(w => w.type === 'text' && w.spec.y >= 116 && w.spec.y < 330);
        assert.equal(rows.length, 5);
        assert.deepEqual(rows.map(w => w.spec.text), ['Avg speed: 6 km/h', 'Top speed: 7 km/h', 'Pace: 10:00 /km', 'Cadence: 120 steps/min', 'Step length: 0.83 m']);
        for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].spec.y + rows[i - 1].spec.h <= rows[i].spec.y);
      }
      previous = heading;
      if (extension) click(p, 'Next'); else { focusLabel(h, 'Next'); h.key('SELECT'); }
    } while (p.historyStatsPage !== 0);
    assert.equal(count, 1);
    p.onDestroy();
  }
});

test('real Mountain alert controls persist and return through the supplied display mixin', () => {
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension });
    click(p, 'More'); click(p, 'Mountain'); click(p, 'Display'); click(p, 'Alerts: 0'); click(p, 'Mountain');
    assert.equal(p.view, 'mountainAlerts');
    click(p, 'Auto lap: Off'); click(p, '+');
    assert.equal(p.activityProfile.alerts.autoLapM, 100);
    click(p, 'Back'); assert.equal(p.view, 'mountainAlerts');
    p.back(); assert.equal(p.view, 'displayAlerts');
    p.onDestroy();
  }
});

test('fresh GPS drives real trace distance laps and stale fixes never close another lap', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension });
    click(p, 'More'); click(p, 'Mountain'); click(p, 'Begin session');
    p.activityProfile = validateActivity({ alerts: { autoLapM: 100 } });
    let point = { lat: 37, lon: -122 };
    p.liveFix = () => point;
    p.fixAt = now;
    p.tick();
    for (let i = 1; i <= 6; i++) {
      now += 5000;
      point = { lat: 37 + i * 0.0002, lon: -122 };
      p.fixAt = now;
      p.tick();
    }
    assert.equal(p.session.travelLaps.length, 1);
    assert.equal(p.session.travelLaps[0].trigger, 'distance');
    assert.ok(p.session.motion.distanceM > 100);
    point = null;
    now += 20000; p.tick();
    assert.equal(p.session.travelLaps.length, 1);
    p.onDestroy();
  }
});

test('Mountain travel live rows show measured phase data and restore technical climb details', () => {
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension });
    click(p, 'More'); click(p, 'Mountain'); click(p, 'Begin session');
    p.updateLive();
    assert.match(p.dynamic.stats.value, /GPS off$/);
    assert.equal(p.dynamic.detail.value, 'Gain — · Loss —');
    p.gpsEnabled = true; p.updateLive();
    assert.match(p.dynamic.stats.value, /GPS —$/);
    p.session.phaseStats.approach = { distanceM: 320, gpsCount: 2, altCount: 2, gainM: 52, lossM: 4 };
    p.hr = 123; p.hrAt = Date.now(); p.updateLive();
    assert.match(p.dynamic.stats.value, /^123 bpm · 320 m$/);
    assert.equal(p.dynamic.detail.value, 'Gain 52 m · Loss 4 m');
    p.session.phaseStats.approach.distanceM = 2100; p.updateLive();
    assert.match(p.dynamic.stats.value, /2.1 km$/);
    setPhase(p.session, 'descent', Date.now()); p.updateLive();
    assert.match(p.dynamic.stats.value, /GPS —$/);
    assert.equal(p.dynamic.detail.value, 'Gain — · Loss —');
    p.session.phaseStats.descent = { distanceM: 0, gpsCount: 1, altCount: 1, gainM: 0, lossM: 0 };
    p.updateLive();
    assert.match(p.dynamic.stats.value, /0 m$/);
    assert.equal(p.dynamic.detail.value, 'Gain 0 m · Loss 0 m');
    setPhase(p.session, 'rest', Date.now()); p.updateLive();
    assert.match(p.dynamic.detail.value, /Rock/);
    p.toggleClimb(); p.updateLive();
    assert.equal(p.dynamic.liveGrade.spec.text, '5.9');
    assert.match(p.dynamic.clock.value, /^\d+:\d\d$/);
    assert.match(p.dynamic.detail.value, /Rock/);
    assert.match(p.dynamic.stats.value, /done$/);
    p.onDestroy();
  }
});

test('losing a Mountain GPS point preserves cadence and altitude state and alert continuity', t => {
  let now = 1700000000000, steps = 10;
  t.mock.method(Date, 'now', () => now);
  const { p } = inputDevice({ Step: class { getCurrent() { return steps; } } });
  click(p, 'More'); click(p, 'Mountain'); click(p, 'Begin session');
  p.lastAltitude = 100; p.altAt = now; p.fixAt = now;
  p.sampleMountainTravel(now, 0, { lat: 37, lon: -122 });
  const state = p.mountainState;
  state.alerts = { cadence: { since: now, last: now } };
  now += 1000; steps += 2; p.lastAltitude = 101; p.altAt = now;
  p.sampleMountainTravel(now, 0, null);
  assert.equal(p.mountainState, state);
  assert.ok(state.alerts.cadence);
  assert.equal(p.session.motion.cadenceSteps, 2);
  assert.equal(p.session.motion.verticalM, 1);
  p.onDestroy();
});

test('Mountain travel excludes navigation-cached fixes older than five seconds without bridging recovery', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) for (const phase of ['approach', 'descent']) {
    const { p } = inputDevice({ extension });
    click(p, 'More'); click(p, 'Mountain'); click(p, 'Begin session');
    if (phase === 'descent') setPhase(p.session, phase, now);
    const initial = { lat: 37, lon: -122 };
    let cached = initial;
    p.liveFix = () => cached;
    p.fixAt = now;
    p.tick();
    assert.deepEqual(p.session.phaseGpsPoint, initial);
    for (const elapsed of [6000, 11000]) {
      now = p.fixAt + elapsed;
      p.tick();
      assert.equal(p.session.phaseGpsPoint, null);
      assert.equal(p.session.phaseGpsAt, null);
      assert.equal(p.mountainState.gps, null);
      assert.equal(p.session.phaseStats[phase].distanceM, 0);
      assert.equal(p.session.motion && p.session.motion.distanceM || 0, 0);
      assert.equal(p.session.trace.some(row => row[0] === (now - p.session.startedAt) / 1000 && row[3] !== null), false);
    }
    cached = { lat: initial.lat + 0.00045, lon: initial.lon };
    now += 1000; p.fixAt = now; p.tick();
    assert.deepEqual(p.session.phaseGpsPoint, cached);
    assert.equal(p.session.phaseStats[phase].distanceM, 0);
    assert.equal(p.session.motion && p.session.motion.distanceM || 0, 0);
    for (let i = 0; i < 2; i++) {
      cached = { lat: cached.lat + 0.00018, lon: cached.lon };
      now += 5000; p.fixAt = now; p.tick();
    }
    assert.ok(p.session.phaseStats[phase].distanceM > 39 && p.session.phaseStats[phase].distanceM < 41);
    assert.ok(p.session.motion.distanceM > 39 && p.session.motion.distanceM < 41);
    p.onDestroy();
  }
});

test('Route book automatic start revalidates fresh GPS and commits only on explicit confirmation in both apps', () => {
  for (const extension of [false, true]) {
    let reads = 0, fix = { lat: 37.7, lon: -122.4 };
    const { p } = recoveryDevice('Outdoor', extension, { nearbyBook(point) { reads++; assert.deepEqual(point, fix); return [bookRow()]; } });
    p.gpsEnabled = true; p.liveFix = () => fix;
    p.requestRouteStart();
    assert.equal(reads, 1); assert.equal(p.view, 'book');
    assert.equal(p.session.current, null); assert.equal(p.routePrompt, null);
    p.render(); p.tick(); assert.equal(reads, 1);
    click(p, 'Book route · 5.10b/c');
    fix = null; click(p, 'Start route');
    assert.equal(p.session.current, null); assert.match(p.bookPicker.notice, /Fresh GPS/);
    fix = { lat: 38, lon: -122.4 }; click(p, 'Start route');
    assert.equal(p.session.current, null); assert.match(p.bookPicker.notice, /beyond 150/);
    fix = { lat: 37.7, lon: -122.4 }; click(p, 'Start route');
    assert.equal(p.view, 'live'); assert.equal(p.bookPicker, null);
    assert.equal(p.session.current.grade, '5.10b/c');
    assert.equal(p.session.current.routeName, 'Book route');
    assert.equal(p.session.current.linkedPitch, false);
    assert.deepEqual(p.session.selectedRoute.route, bookRoute());
    assert.equal(Object.hasOwn(p.session.selectedRoute.route, 'location'), false);
    assert.equal(reads, 1); p.onDestroy();
  }
});

test('regional route reaches both start screens with one sector read', () => {
  const js = readFileSync(new URL('../common/route-book.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace('export function', 'function');
  const real = new Function('validFix', 'rangeTo', 'gradeRank', 'routeMatches', js + '\nreturn nearbyBook;')(
    validFix, rangeTo, gradeRank, routeMatches);
  for (const extension of [true, false]) {
    let reads = 0;
    const row = bookRow('Downloaded');
    const route = { ...bookRoute(row), location: 'Wall' };
    const { p } = recoveryDevice('Outdoor', extension, {
      nearbyBook: real,
      nearbySectorNames: () => ['Wall'],
      nearbySectors() { reads++; return [route]; }
    });
    p.gpsEnabled = true; p.liveFix = () => row.point; p.requestRouteStart();
    assert.equal(p.view, 'book'); assert.equal(reads, 1);
    click(p, 'Downloaded · 5.10b/c'); click(p, 'Start route');
    assert.equal(p.session.current.routeName, row.name);
    assert.deepEqual(p.session.selectedRoute.route, bookRoute(row));
    p.onDestroy();
  }
});

test('Route book coexists with local guides and dense sector roots without extra reads or duplicate guides', () => {
  for (const dense of [false, true]) {
    let reads = 0, files = 0;
    const { p } = recoveryDevice('Outdoor', false, {
      nearbyBook() { reads++; return [bookRow('Local'), bookRow('Book')]; },
      nearbySectorNames: () => dense ? Array.from({ length: 24 }, (_, i) => 'Sector ' + i) : [],
      nearbySectors() { files++; return []; }
    });
    p.gpsEnabled = true; p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
    p.mapArea = { routes: [outdoorRoute('Local')] };
    p.requestRouteStart();
    const prompt = p.routePrompt;
    assert.equal(p.view, 'routePrompt');
    assert.deepEqual(prompt.bookRows.map(row => row.name), ['Book']);
    assert.equal(prompt.routes[0].name, 'Local');
    const fileReads = files;
    click(p, 'Route book'); assert.equal(p.bookPicker.prompt, prompt);
    click(p, 'Back'); assert.equal(p.routePrompt, prompt); assert.equal(p.view, 'routePrompt');
    assert.equal(reads, 1); assert.equal(files, fileReads);
    click(p, 'Cancel'); assert.equal(p.routePrompt, null); assert.equal(p.session.current, null);
    p.onDestroy();
  }
});

test('switching through the book preserves a live pitch until commit and creates a fresh route', t => {
  let now = 1000; t.mock.method(Date, 'now', () => now);
  const { p } = recoveryDevice('Outdoor', false, { nearbyBook: () => [bookRow()] });
  p.toggleClimb(); const first = p.session.current;
  p.gpsEnabled = true; p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
  now = 5000; p.requestRouteStart(true);
  assert.equal(p.session.current, first); assert.equal(p.session.attempts.length, 0);
  click(p, 'Back'); assert.equal(p.session.current, first);
  p.requestRouteStart(true); click(p, 'Book route · 5.10b/c'); click(p, 'Start route');
  assert.equal(p.session.attempts[0], first); assert.equal(first.finishedAt, now);
  assert.equal(p.session.current.startedAt, now); assert.equal(p.session.current.linkedPitch, false);
  assert.equal(first.unreviewed, true); p.onDestroy();
});

test('book lookup failures and ineligible starts preserve manual and selected-route flows', () => {
  for (const condition of ['no GPS', 'invalid GPS', 'selected', 'active', 'failure']) {
    let reads = 0;
    const { p } = recoveryDevice('Outdoor', false, { nearbyBook() { reads++; throw Error('Missing asset'); } });
    p.liveFix = () => condition === 'no GPS' ? null : condition === 'invalid GPS' ? { lat: NaN, lon: 0 } : { lat: 37.7, lon: -122.4 };
    if (condition === 'selected') p.session.selectedRoute = { route: bookRoute(), routeIndex: null };
    if (condition === 'active') startAttempt(p.session, Date.now());
    const current = p.session.current;
    p.requestRouteStart();
    assert.equal(reads, condition === 'failure' ? 1 : 0);
    assert.equal(p.bookPicker || null, null);
    assert.ok(p.session.current);
    if (condition === 'active') assert.equal(p.session.current, current);
    if (condition === 'selected') assert.equal(p.session.current.routeName, 'Book route');
    p.onDestroy();
  }
});

test('manual book preparation is explicit, GPS-free and survives approach before the first checkpoint in both apps', () => {
  for (const extension of [false, true]) {
    let reads = 0;
    const { p } = inputDevice({ extension, realSectors: true, nearbyBook() { reads++; return [bookRow()]; } });
    click(p, 'Outdoor'); click(p, 'Routes'); click(p, 'Route book');
    assert.equal(p.view, 'book'); assert.equal(reads, 0); assert.equal(p.session, null);
    assert.equal(p.gpsEnabled, false);
    p.mapTarget = { name: 'Offline crag', point: bookRow().point }; p.mapTargetMode = 'Outdoor';
    p.back(); click(p, 'Route book');
    click(p, 'Target · Offline crag'); click(p, 'Book route · 5.10b/c'); click(p, 'Prepare route');
    assert.equal(p.view, 'setup'); assert.equal(p.session, null); assert.equal(p.checkpoints.length, 0);
    assert.equal(p.setup.grade, '5.10b/c'); assert.equal(p.gpsEnabled, false);
    assert.ok(p.widgets.some(w => w.spec.text === 'Book route · Clear'));
    p.setup.startPhase = 'approach';
    click(p, 'Begin session');
    assert.equal(p.session.phase, 'approach'); assert.equal(p.session.current, null);
    assert.deepEqual(p.checkpoints[0].selectedRoute, { route: bookRoute(), routeIndex: null });
    assert.equal(p.checkpoints[0].gpsEnabled, undefined);
    p.toggleClimb(); assert.equal(p.session.current.routeName, 'Book route'); assert.equal(reads, 1);
    p.onDestroy();
  }
});

test('prepared book route clears on manual setup changes, clear, Home and replacement', () => {
  for (const change of ['grade', 'system', 'discipline', 'clear', 'home', 'replacement']) {
    const { p } = inputDevice(); click(p, 'Outdoor'); assert.equal(p.prepareRoute(bookRoute()), true);
    if (change === 'grade') click(p, '+');
    else if (change === 'system') click(p, 'YDS');
    else if (change === 'discipline') click(p, 'Rock');
    else if (change === 'clear') click(p, 'Book route · Clear');
    else if (change === 'home') p.show('home');
    else { p.setup = { ...p.setup }; p.render(); }
    assert.equal(p.preparedRoute, null); p.onDestroy();
  }
});

test('route preparation accepts complete homogeneous French/UIAA multipitch routes only', () => {
  for (const system of ['French', 'UIAA']) {
    const { p } = inputDevice(); click(p, 'Outdoor');
    const route = { ...bookRoute(), pitches: Array.from({ length: 2 }, (_, index) =>
      ({ discipline: 'rock', system, grade: system === 'French' ? ['6a', '6b'][index] : ['VI-', 'VI'][index] })) };
    assert.equal(p.prepareRoute(route), true);
    assert.equal(p.setup.system, system);
    assert.deepEqual(p.preparedRoute.route.pitches, route.pitches);
    p.onDestroy();
  }
  for (const pitches of [
    [{ discipline: 'rock', system: 'French', grade: '6a' }],
    [null, { discipline: 'rock', system: 'French', grade: '6b' }],
    [{ discipline: 'rock', system: 'French', grade: '6a' }, { discipline: 'rock', system: 'UIAA', grade: 'VI' }],
    [{ discipline: 'rock', system: 'French', grade: '6a' }, { discipline: 'boulder', system: 'French', grade: '6b' }]
  ]) {
    const { p } = inputDevice(); click(p, 'Outdoor');
    assert.equal(p.prepareRoute({ ...bookRoute(), pitches }), false);
    assert.equal(p.preparedRoute, null);
    p.onDestroy();
  }
});

test('manual book previews do not mutate Boulder or active pitches, and Outdoor rest selects without starting', () => {
  for (const mode of ['Outdoor', 'Boulder']) for (const climbing of [false, true]) {
    const { p } = recoveryDevice(mode, false, { realSectors: true, nearbyBook: () => [bookRow()] });
    if (climbing) p.toggleClimb();
    const before = JSON.stringify(p.session);
    p.mapTarget = { name: 'Offline', point: bookRow().point }; p.mapTargetMode = mode;
    p.openSectors(); click(p, 'Route book'); click(p, 'Target · Offline'); click(p, 'Book route · 5.10b/c');
    if (mode === 'Outdoor' && !climbing) {
      click(p, 'Use route'); assert.equal(p.session.current, null); assert.equal(p.session.selectedRoute.route.name, 'Book route');
    } else {
      assert.equal(p.widgets.some(w => w.spec.text === 'Use route'), false);
      assert.equal(JSON.stringify(p.session), before);
    }
    assert.equal(p.gpsEnabled, false); p.onDestroy();
  }
});

test('book lifecycle discards stale actions and returns to a usable owner on focus recovery', () => {
  for (const extension of [false, true]) for (const active of [false, true]) {
    const { p } = inputDevice({ extension, realSectors: true, nearbyBook: () => [bookRow()] });
    click(p, 'Outdoor'); if (active) click(p, 'Begin session');
    p.mapTarget = { name: 'Offline', point: bookRow().point }; p.mapTargetMode = 'Outdoor';
    p.openSectors(); click(p, 'Route book'); click(p, 'Target · Offline'); click(p, 'Book route · 5.10b/c');
    const stale = p.widgets.find(w => ['Prepare route', 'Use route'].includes(w.spec.text)).spec.click_func;
    p.onPause(); assert.equal(p.bookPicker, null); assert.equal(p.routePrompt, null);
    stale(); assert.equal(p.preparedRoute || null, null);
    p.onResume(); assert.equal(p.view, active ? 'live' : 'setup'); assert.ok(p.widgets.some(w => w.type === 'button'));
    p.onDestroy(); stale(); assert.equal(p.bookPicker, null);
  }
});

test('book confirmation rejects changed owners, phase, attempt and rendered revision', () => {
  for (const change of ['setup', 'session', 'phase', 'attempt', 'redraw']) {
    const { p } = recoveryDevice('Outdoor', false, { nearbyBook: () => [bookRow()] });
    p.gpsEnabled = true; p.liveFix = () => bookRow().point; p.requestRouteStart();
    click(p, 'Book route · 5.10b/c');
    const stale = p.widgets.find(w => w.spec.text === 'Start route').spec.click_func;
    if (change === 'setup') p.setup = { ...p.setup };
    if (change === 'session') p.session = { ...p.session };
    if (change === 'phase') setPhase(p.session, 'prep', Date.now());
    if (change === 'attempt') startAttempt(p.session, Date.now());
    if (change === 'redraw') p.render();
    const before = JSON.stringify(p.session); stale();
    assert.equal(JSON.stringify(p.session), before, change); p.onDestroy();
  }
});

test('manual book labels map and approach origins, handles asset failure, and keeps Boulder preview-only', () => {
  for (const origin of ['Map', 'Approach']) {
    let point;
    const { p } = inputDevice({ realSectors: true, nearbyBook(fix) { point = fix; throw Error('Asset unavailable'); } });
    click(p, 'Outdoor');
    p.mapArea = { name: 'Saved crag', routes: origin === 'Map' ? [bookRoute()] : [], approach: [[-122.4, 37.7]] };
    click(p, 'Routes'); click(p, 'Route book'); click(p, origin + ' · Saved crag');
    assert.deepEqual(point, bookRow().point); assert.match(p.bookPicker.notice, /unavailable/);
    assert.equal(p.session, null); assert.equal(p.gpsEnabled, false);
    click(p, 'Back'); click(p, 'Back'); assert.equal(p.view, 'sectors'); p.onDestroy();
  }
  const { p } = inputDevice({ realSectors: true, nearbyBook: () => [bookRow()] });
  click(p, 'Bouldering');
  p.mapTarget = { name: 'Offline', point: bookRow().point }; p.mapTargetMode = 'Boulder';
  p.openSectors(); click(p, 'Route book'); click(p, 'Target · Offline'); click(p, 'Book route · 5.10b/c');
  assert.equal(p.widgets.some(w => w.spec.text === 'Prepare route'), false);
  assert.equal(p.prepareRoute(bookRoute()), false); assert.equal(p.setup.discipline, 'boulder'); p.onDestroy();
});

test('Route book root controls and armed setup buttons fit the circle without overlap', () => {
  const { p } = recoveryDevice('Outdoor', false, { nearbyBook: () => [bookRow()] });
  p.gpsEnabled = true; p.liveFix = () => bookRow().point;
  p.mapArea = { routes: [outdoorRoute('Local')] }; p.requestRouteStart();
  const footer = p.widgets.filter(w => w.type === 'button' && w.spec.y === 392).map(w => w.spec);
  assert.deepEqual(footer.map(b => [b.text, b.x, b.w]), [['Route book', 125, 110], ['Cancel', 245, 110]]);
  click(p, 'Route book'); click(p, 'Unlisted');
  assert.equal(p.session.current.routeName || null, null); assert.equal(p.routePrompt, null); assert.equal(p.bookPicker, null);
  p.onDestroy();
  const h = inputDevice(); click(h.p, 'Outdoor'); h.p.prepareRoute(bookRoute(bookRow('A very long route name')));
  const buttons = h.p.widgets.filter(w => w.type === 'button').map(w => w.spec);
  buttons.forEach((b, index) => {
    for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h])
      assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, b.text);
    buttons.slice(index + 1).forEach(c => assert.ok(b.x + b.w <= c.x || c.x + c.w <= b.x || b.y + b.h <= c.y || c.y + c.h <= b.y));
  });
  h.p.onDestroy();
});

test('prepared route label uses its name and truncates without splitting emoji', () => {
  const { p } = inputDevice();
  click(p, 'Outdoor');
  for (const [name, label] of [['Snake Dike', 'Snake Dike · Clear'], ['1234567890🧗long', '1234567890🧗… · Clear']]) {
    p.prepareRoute(bookRoute(bookRow(name)));
    assert.ok(p.widgets.some(w => w.spec.text === label));
    click(p, label);
    assert.equal(p.preparedRoute, null);
  }
  p.onDestroy();
});

test('rapid repeated book confirmation starts exactly one pitch and stale sector buttons do nothing', () => {
  for (const extension of [false, true]) {
    const { p } = recoveryDevice('Outdoor', extension, { realSectors: true, nearbyBook: () => [bookRow()] });
    p.gpsEnabled = true;
    p.liveFix = () => bookRow().point;
    p.openSectors();
    const oldEntry = p.widgets.find(w => w.spec.text === 'Route book').spec.click_func;
    p.render();
    oldEntry();
    assert.equal(p.bookPicker, null);
    click(p, 'Route book');
    click(p, 'Live GPS');
    click(p, 'Book route · 5.10b/c');
    const use = p.widgets.find(w => w.spec.text === 'Use route').spec.click_func;
    use();
    const selected = p.session.selectedRoute;
    use();
    assert.equal(p.session.selectedRoute, selected);
    p.toggleClimb();
    const current = p.session.current;
    oldEntry();
    assert.equal(p.session.current, current);
    assert.equal(p.session.attempts.length, 0);
    assert.equal(current.routeName, 'Book route');
    p.requestRouteStart(true);
    click(p, 'Book route · 5.10b/c');
    const start = p.widgets.find(w => w.spec.text === 'Start route').spec.click_func;
    start();
    const next = p.session.current;
    start();
    assert.equal(p.session.current, next);
    assert.equal(p.session.attempts.length, 1);
    assert.equal(p.session.attempts[0], current);
    p.onDestroy();
  }
});

test('book dedupe keeps same-name references at different points and preserves the selected local guide', () => {
  const local = outdoorRoute('Local');
  const otherPoint = { lat: 37.7002, lon: -122.4 };
  const { p } = recoveryDevice('Outdoor', false, {
    nearbyBook: () => [bookRow('Local'), bookRow('Local', '5.12a', otherPoint)]
  });
  p.gpsEnabled = true;
  p.liveFix = () => bookRow().point;
  p.mapArea = { routes: [local] };
  p.requestRouteStart();
  assert.deepEqual(p.routePrompt.bookRows.map(row => row.point), [otherPoint]);
  click(p, 'Local · 5.9');
  assert.deepEqual(p.session.selectedRoute.route, local);
  assert.equal(p.bookPicker, null);
  assert.equal(p.routePrompt, null);
  p.onDestroy();
});
function inputDevice(options = {}) {
  const keys = [], crowns = [];
  const calls = { offKey: 0, offCrown: 0 };
  const workout = () => {}; workout.reset = () => {};
  const p = page({ ...options, workout: options.extension ? workout : null,
    onKey(value) { keys.push(value.callback); if (options.failKey) throw Error('Keys unavailable'); },
    onDigitalCrown(value) { crowns.push(value.callback); if (options.failCrown) throw Error('Crown unavailable'); },
    offKey() { calls.offKey++; if (options.failOff) throw Error('Detach failed'); },
    offDigitalCrown() { calls.offCrown++; if (options.failOff) throw Error('Detach failed'); },
    createWidget(type, spec) { return { type, spec,
      setProperty(prop, value) {
        if (prop === 'more') { if (this.failPaint) return false; this.painted = value; }
        else this.value = value;
      }, setPaint() {}, drawLine() {}, clear() {}, drawText() {}
    }; }
  });
  p.render = p.renderPage; p.request = async () => ({ ok: true }); p.build();
  return { p, keys, crowns, calls, key: (key, event = 'CLICK') => keys.at(-1)(key, event), crown: degree => crowns.at(-1)('HOME', degree) };
}
function focusedButton(p) { return p.widgets.find(w => w.type === 'button' && w.painted && (w.painted.normal_color === 0x72dce8 || (p.view === 'home' && w.painted.color === 0x74f896))); }
function focusLabel(h, label) {
  for (let i = 0; i <= h.p.widgets.length; i++) {
    if (focusedButton(h.p)?.spec.text === label) return;
    h.key('DOWN');
  }
  assert.fail('Cannot focus ' + label);
}
function calendarCache(mode) {
  const days = Array(14).fill(null);
  days[2] = { name: 'Today training', plan: calendarPlan(mode), week: 2, goal: 'Controlled movement' };
  return validateSchedule({ start: shiftDay(localDate(), -2), days });
}
function calendarDevice(mode, extension, schedule, options = {}) {
  const workout = () => {}; workout.reset = () => {};
  const requests = [];
  const p = page({ ...options, schedule, workout: extension ? workout : null,
    createWidget(type, spec) { return { type, spec, setProperty(_, value) { this.value = value; } }; }
  });
  p.render = p.renderPage;
  p.request = data => { requests.push(data); return options.request ? options.request(data) : Promise.resolve({}); };
  p.build(); click(p, mode === 'Boulder' ? 'Bouldering' : mode);
  return { p, requests };
}

function recoveryDevice(mode = 'Indoor', extension = false, options = {}) {
  const workout = () => {}; workout.reset = () => {};
  const listeners = new Set();
  let hr = 150, inCallback = false, maxListeners = 0, subscriptions = 0;
  const p = page({ ...options, workout: extension ? workout : null,
    HeartRate: class {
      onCurrentChange(fn) { listeners.add(fn); subscriptions++; maxListeners = Math.max(maxListeners, listeners.size); }
      offCurrentChange(fn) { if (options.failOff) throw Error('Detach failed'); listeners.delete(fn); }
      getCurrent() { assert.equal(inCallback, true); return hr; }
    },
    Barometer: class { onChange() {} offChange() {} },
    createWidget(type, spec) { return { type, spec, setProperty(_, value) { this.value = value; }, setPaint() {}, drawLine() {} }; }
  });
  p.render = p.renderPage; p.request = async () => ({ ok: true }); p.build();
  click(p, mode === 'Boulder' ? 'Bouldering' : mode);
  click(p, 'Begin session');
  return { p, listeners, maxListeners: () => maxListeners, subscriptions: () => subscriptions,
    emit(bpm) { hr = bpm; inCallback = true; try { for (const fn of Array.from(listeners)) fn(); } finally { inCallback = false; } }
  };
}
async function flushPromises() { for (let i = 0; i < 12; i++) await Promise.resolve(); }

function strapDevice(options = {}) {
  const events = [], connections = [], wristListeners = new Set();
  let inCallback = false, wristBpm = 89;
  const controller = {
    tick() { events.push('strap tick'); }, stop() { events.push('strap stop'); },
    scan(onDevice, onEnd) { controller.onDevice = onDevice; controller.onEnd = onEnd; events.push('scan'); },
    battery(address, onEnd) { controller.onEnd = onEnd; events.push('battery'); },
    connect(address, onBpm, onEnd) { connections.push({ address, onBpm, onEnd }); }
  };
  const workout = () => {}; workout.reset = () => {};
  const p = page({ ...options,
    selection: options.selection === undefined ? { address: '123456abcdef', name: 'Private strap', only: true } : options.selection,
    workout: options.extension ? workout : null,
    HeartRate: class {
      constructor() { if (options.noWrist) throw Error('No wrist sensor'); }
      onCurrentChange(fn) { wristListeners.add(fn); }
      offCurrentChange(fn) { wristListeners.delete(fn); }
      getCurrent() { assert.equal(inCallback, true); return wristBpm; }
    },
    Barometer: class { onChange() {} offChange() {} getAltitude() { return 0; } },
    createStrap() { return controller; },
    createHeart(wrist, strap, readSelection) {
      assert.equal(strap, controller);
      const facade = realHeart(wrist, strap, readSelection);
      const tick = facade.tick;
      facade.tick = now => { events.push('heart tick'); tick(now); };
      const stop = facade.stop;
      facade.stop = () => { events.push('heart stop'); stop(); };
      return facade;
    },
    createWidget(type, spec) { return { type, spec, setProperty(_, value) { this.value = value; }, setPaint() {}, drawLine() {} }; }
  });
  p.render = p.renderPage; p.request = async () => ({ ok: true }); p.build();
  return { p, events, connections, wristListeners, controller,
    emit(value) { connections.at(-1).onBpm(value); },
    wrist(value) { wristBpm = value; inCallback = true; try { for (const fn of Array.from(wristListeners)) fn(); } finally { inCallback = false; } }
  };
}

function pinPage(mode = 'Outdoor', options = {}) {
  const fixture = signalsPage({ ...options, setup: { mode, discipline: mode === 'Outdoor' ? 'rock' : 'boulder',
    system: mode === 'Outdoor' ? 'YDS' : 'V', grade: mode === 'Outdoor' ? '5.9' : 'V2', gpsEnabled: true } });
  if (options.workout) fixture.p.onResume();
  fixture.p.saveSetup(); fixture.gps(); fixture.p.show('gps');
  return fixture;
}

function signalsPage(options = {}) {
  let hrCallback, altCallback, gpsCallback;
  const calls = { hrReads: 0, hrOn: 0, hrOff: 0, altReads: 0, altOff: 0, gpsStarts: 0, gpsStops: 0 };
  const sensors = { hr: 72, altitude: 0, status: 'A' };
  const p = page({ ...options,
    HeartRate: class {
      onCurrentChange(callback) { calls.hrOn++; hrCallback = callback; }
      offCurrentChange() { calls.hrOff++; }
      getCurrent() { calls.hrReads++; if (sensors.hr instanceof Error) throw sensors.hr; return sensors.hr; }
    },
    Barometer: class {
      onChange(callback) { altCallback = callback; }
      offChange() { calls.altOff++; }
      getAltitude() { calls.altReads++; if (sensors.altitude instanceof Error) throw sensors.altitude; return sensors.altitude; }
    },
    Geolocation: class {
      onChange(callback) { gpsCallback = callback; }
      offChange() {}
      start() { calls.gpsStarts++; if (sensors.gpsFails) throw Error('Denied'); }
      stop() { calls.gpsStops++; }
      getStatus() { return sensors.status; }
      getLatitude() { return 37.7; }
      getLongitude() { return -122.4; }
    },
    createWidget(type, spec) { return { type, spec, setProperty(_, value) { this.value = value; } }; }
  });
  p.render = p.renderPage;
  p.build();
  p.setup = { mode: 'Boulder', discipline: 'boulder', system: 'V', grade: 'V2', ...options.setup };
  p.show('setup');
  return { p, calls, sensors, hr: () => hrCallback(), alt: () => altCallback(), gps: () => gpsCallback(),
    callbacks: () => [hrCallback, altCallback, gpsCallback] };
}

function page(audio = {}) {
  let definition;
  const cues = new Function('create', 'id', cuesSource.replace(/^import .*;\n/gm, '').replace(/^export /gm, '') +
    '\nreturn {voiceLanguages,playVoice,playCue,stopCue};')(audio.mediaCreate || (() => null), { PLAYER: 1 });
  const writes = [];
  const records = new Map();
  if (audio.schedule !== undefined) records.set('climb-schedule', typeof audio.schedule === 'string' ? audio.schedule : JSON.stringify(audio.schedule));
  if (audio.selection) records.set('climb-straps', JSON.stringify({ devices: [audio.selection], selected: audio.selection.address }));
  const deleted = new Set();
  const checkpoints = [];
  const createStrap = audio.createStrap || (() => ({ tick() {}, stop() {} }));
  const createHeart = audio.createHeart || realHeart;
  const scheduleViews = audio.scheduleViews || realScheduleViews;
  const guideViews = audio.guideViews || realGuideViews;
  const nearbyBook = audio.nearbyBook || (() => []);
  const bookViews = new Function('nearbyBook', 'validFix', 'rangeTo', 'gradeRank', 'preferCrag', 'routeSignature', 'mapPoint',
    bookSource.replace(/^import .*;\n/gm, '').replace('export const bookViews', 'const bookViews') + '\nreturn bookViews;')(
      nearbyBook, validFix, rangeTo, gradeRank, preferCrag, routeSignature, mapPoint);
  const actualSectors = new Function('listSectors', 'saveSector', 'readSector', 'deleteSector', 'clearSectors',
    sectorSource.replace(/^import .*;\n/gm, '').replace('export const sectorViews', 'const sectorViews') + '\nreturn sectorViews;')(
      audio.listSectors || (() => []), audio.saveSector || (() => {}), audio.readSector || (() => null), audio.deleteSector || (() => {}), audio.clearSectors || (() => {}));
  let current = audio.current || null;
  const nativeStore = audio.historyStorage ? new Function('LocalStorage', 'deleteNote',
    storeSource.replace(/^import .*;\n/gm, '').replace(/^export /gm, '') + '\nreturn {storage,saveHistory,loadSaved,loadIndex,saveCurrent,loadCurrent,deleteSaved};')(
      class { constructor() { return audio.historyStorage; } }, () => true) : null;
  const saveHistory = value => { if (nativeStore) return nativeStore.saveHistory(value); const saved = JSON.parse(JSON.stringify(value)); writes.push(saved); if (!audio.silentSave || !audio.silentSave()) records.set(String(value.startedAt), saved); };
  const saveCurrent = value => {
    if (audio.failSave === true || (typeof audio.failSave === 'function' && audio.failSave())) throw Error('Save failed');
    if (audio.silentSave && audio.silentSave()) return;
    current = JSON.parse(JSON.stringify(value)); checkpoints.push(current);
    if (nativeStore) nativeStore.saveCurrent(value);
  };
  const historyReads = { index: 0, saved: 0 };
  const loadSaved = id => {
    if (nativeStore) return nativeStore.loadSaved(id);
    historyReads.saved++;
    return !deleted.has(String(id)) && records.has(id) ? JSON.parse(JSON.stringify(records.get(id))) : null;
  };
  const loadIndex = (onError = []) => {
    if (nativeStore) return nativeStore.loadIndex(onError);
    historyReads.index++;
    const index = audio.loadIndex ? audio.loadIndex(onError) : audio.index || Array.from(records.values())
      .filter(s => s && typeof s === 'object' && s.phase === 'finished')
      .map(s => ({ id: String(s.startedAt), mode: s.mode, count: s.attempts.length }));
    return Array.isArray(index) ? index.filter(s => !s || !deleted.has(String(s.id))) : index;
  };
  const deleteSaved = (id, expected) => {
    if (nativeStore) return nativeStore.deleteSaved(id, expected);
    if (audio.deleteSaved) return audio.deleteSaved(id, expected);
    const s = records.get(id);
    if (current && String(current.startedAt) === id) throw Error('Current session');
    if (s && (s.mode !== expected.mode || s.finishedAt !== expected.finishedAt)) throw Error('Changed');
    deleted.add(id); records.delete(id);
    let complete = true;
    for (let pin = 0; pin <= 12; pin++) if (audio.delete && !audio.delete(id, pin)) complete = false;
    return { removed: true, complete };
  };
  const recoveryViews = new Function('pauseSession', 'resumeSession', 'loadSaved', 'zoneLoad',
    recoverySource.replace(/^import .*;\n/gm, '').replace('export const recoveryViews', 'const recoveryViews') + '\nreturn recoveryViews;')(
      pauseSession, resumeSession, loadSaved, zoneLoad);
  const recoveryWatch = new Function('startRecovery', 'appendRecovery', 'recoverySummary', 'loadSaved', 'saveHistory',
    recoveryWatchSource.replace(/^import .*;\n/gm, '').replace('export const recoveryWatch', 'const recoveryWatch') + '\nreturn recoveryWatch;')(
      startRecovery, appendRecovery, recoverySummary, loadSaved, saveHistory);
  const ui = { prop: { TEXT: 'text', MORE: 'more' }, widget: { TEXT: 'text', BUTTON: 'button', CANVAS: 'canvas' }, event: audio.events || {}, align: {}, deleteWidget: audio.deleteWidget || (() => {}),
    createWidget: audio.createWidget || (() => ({ setProperty() {}, clear() {}, setPaint() {}, drawLine() {}, drawText() {} })) };
  const historyViews = new Function('ui', 'getTotals', 'hangProgress', 'loadIndex', 'loadSaved', 'deleteSaved', 'recordedZoneTimes', 'validZoneStats', 'styles', 'gradeBreakdown', 'phaseSections', 'recordedLaps', 'zoneLoad', 'loadDays', 'loadTrends', 'trainingSources',
    'motionValues', 'travelDistanceSummary', 'zonePercent', 'detectedFalls', historySource.replace(/^import .*;\n/gm, '').replace(/^export /gm, '') + '\nreturn historyViews;')(
      ui, getTotals, hangProgress, loadIndex, loadSaved, deleteSaved, recordedZoneTimes, validZoneStats, styles, gradeBreakdown, phaseSections, recordedLaps, zoneLoad, loadDays, loadTrends, trainingSources, motionValues, travelDistanceSummary, zonePercent, detectedFalls);
  const compassViews = new Function('Compass', 'ui', 'validFix', 'rangeTo', 'formatDistance', compassSource.replace(/^import .*;\n/gm, '').replace('export const compassViews', 'const compassViews') + '\nreturn compassViews;')(
    audio.Compass || class { start() {} stop() {} getStatus() { return true; } getDirectionAngle() { return 45; } }, ui, validFix, rangeTo, formatDistance);
  const storage = nativeStore ? nativeStore.storage : { getItem: key => records.get(key), setItem: (key, value) => records.set(key, value), removeItem: key => records.delete(key) };
  const voiceViews = new Function('storage', 'voiceLanguages', 'playVoice', 'stopCue',
    voiceSource.replace(/^import .*;\n/gm, '').replace('export const voiceViews', 'const voiceViews') + '\nreturn voiceViews;')(
      storage, cues.voiceLanguages, audio.playVoice || cues.playVoice, audio.stopCue || cues.stopCue);
  const placesViews = new Function('listSectors', 'readSector', 'placeKinds', 'validFix', 'rangeTo', 'formatDistance',
    placesSource.replace(/^import .*;\n/gm, '').replace('export const placesViews', 'const placesViews') + '\nreturn placesViews;')(
      audio.listSectors || (() => []), audio.readSector || (() => null), placeKinds, validFix, rangeTo, formatDistance);
  const actualMaps = new Function('ui', 'storage', 'validateArea', 'validFix', 'navigation', 'returnPath', 'returnLimited', 'drawNavigation', 'bindMapPan', 'formatDistance', 'rangeTo', 'courseHills', 'mapPoint', 'daylight',
    mapSource.replace(/^import .*;\n/gm, '').replace('export const mapViews', 'const mapViews') + '\nreturn mapViews;')(
      ui, storage, validateArea, validFix, navigation, returnPath, returnLimited, drawNavigation, bindMapPan, formatDistance, rangeTo, courseHills, mapPoint, daylight);
  const readyViews = new Function('Geolocation', 'freshFix', 'validFix',
    readySource.replace(/^import .*;\n/gm, '').replace('export const readyViews', 'const readyViews') + '\nreturn readyViews;')(
      audio.Geolocation || class { constructor() { throw Error('Unavailable'); } }, freshFix, validFix);
  const displayViews = new Function('storage', 'activityFields', 'validateActivity', 'activityKey', 'readActivity', 'shortcutActions', 'controlDefaults',
    displaySource.replace(/^import .*;\n/gm, '').replace('export const displayViews', 'const displayViews') + '\nreturn displayViews;')(
      storage, activityFields, validateActivity, activityKey, readActivity, shortcutActions, controlDefaults);
  const libraryViews = new Function('storage', 'validatePlan', 'validPlan', 'systemsByDiscipline', 'gradeIndex',
    librarySource.replace(/^import .*;\n/gm, '').replace('export const libraryViews', 'const libraryViews') + '\nreturn libraryViews;')(
      storage, validatePlan, validPlan, systemsByDiscipline, gradeIndex);
  const hangViews = new Function('hangProgress', 'targets', 'validatePlan', 'createSession', 'pauseSession', 'resumeSession', 'finishSession', 'saveHistory', 'saveCurrent', 'playCue', 'stopCue',
    hangSource.replace(/^import .*;\n/gm, '').replace('export const hangViews', 'const hangViews') + '\nreturn hangViews;')(
      hangProgress, targets, validatePlan, createSession, pauseSession, resumeSession, finishSession, saveHistory, saveCurrent,
      audio.playCue || cues.playCue, audio.stopCue || cues.stopCue);
  const savedCourseViews = new Function('listCourses', 'readCourse', 'saveCourse', 'deleteCourse', 'clearCourses',
    savedCoursesSource.replace(/^import .*;\n/gm, '').replace('export const savedCourseViews', 'const savedCourseViews') + '\nreturn savedCourseViews;')(
      () => [], () => null, () => {}, () => {}, () => {});
  new Function('Page', 'BasePage', 'saveHistory', 'saveCurrent', 'validPlan', 'planProgress',
    'freshFix', 'validFix', 'rememberFix', 'nearbyRoutes', 'usableRoute', 'countLabel',
    'startAttempt', 'finishAttempt', 'recordSample', 'loadSaved', 'getTotals', 'ui',
    'KEY_BACK', 'KEY_SELECT', 'KEY_EVENT_CLICK', 'hasNote', 'deleteNote', 'startNote', 'autoSample', 'detect', 'addPin',
    'recordTrace', 'motionSample', 'consumeMotion', 'Accelerometer', 'Gyroscope',
    'startBackground', 'resumeBackground', 'stopBackground', 'exit',
    'applyPlan', 'targets', 'validatePlan',
    'mapViews', 'nextRoutePitch', 'rangeTo', 'autoEnabled', 'routeMatches', 'modes', 'systemsByDiscipline', 'grades', 'createSession', 'setPhase',
    'injectedWorkout', 'recordPressure', 'setInterval', 'clearInterval',
    'loadCurrent', 'HeartRate', 'Barometer', 'Vibrator', 'onKey', 'display',
    'libraryViews', 'dataViews', 'Battery', 'BodyTemperature', 'Calorie', 'Workout',
    'KEY_EVENT_LONG_PRESS', 'readMemo', 'storage', 'removeAttempt',
    'sectorViews', 'nearbySectors', 'routeKey', 'routeSignature', 'mergedRouteMatches', 'nearbySectorNames',
    'movePlan', 'outdoorGrades', 'pauseSession', 'resumeSession',
    'displayViews', 'compassViews', 'activityAlert', 'resetAlertContinuity', 'KEY_UP', 'KEY_DOWN', 'KEY_SHORTCUT', 'launchApp', 'SYSTEM_APP_MUSIC',
    'readyViews', 'Geolocation', 'hangViews', 'hangProgress', 'liveViews', 'wallFix', 'finishSession', 'historyLimit', 'loadIndex', 'pinKinds', 'validatePinDetails', 'courseTracking', 'savedCourseViews', 'recoveryWatch', 'recoveryViews', 'pauseViews', 'historyViews', 'ble', 'createStrap', 'createHeart', 'strapViews', 'scheduleViews', 'guideViews', 'guideState', 'offKey', 'onDigitalCrown', 'offDigitalCrown', 'KEY_HOME', 'createButtonFocus', 'backActions', 'styles', 'updateAttempt', 'placesViews', 'placeKinds', 'bookViews', 'nearbyBook', 'markTravelLap', 'preferCrag', 'boulderGrades', 'Step', 'sampleMountain', 'mountainAlert', 'markDistanceLap', 'phaseSections',
    'formatDistance', 'pitchGradesViews', 'maxRoutePitches', 'bookGuide', 'voiceViews', source.slice(source.indexOf('const C =')).replace('export function climbPage', 'function climbPage') + '\nPage(climbPage(injectedWorkout));')(
    value => { definition = value; }, value => value,
    saveHistory, saveCurrent, validPlan, audio.planProgress || planProgress,
    freshFix, validFix, rememberFix, nearbyRoutes, usableRoute, countLabel,
    startAttempt, finishAttempt, recordSample, loadSaved,
    getTotals, ui,
    'BACK', 'SELECT', 'CLICK', (id, pin) => audio.has ? audio.has(id, pin) : Boolean(audio.exists), (id, pin) => { if (audio.delete) return audio.delete(id, pin); audio.exists = false; return true; },
    (...args) => audio.start(...args), autoSample, detect, addPin, audio.recordTrace || recordTrace, motionSample, consumeMotion,
    audio.Accelerometer || class { constructor() { throw new Error('Unavailable'); } },
    audio.Gyroscope || class { constructor() { throw new Error('Unavailable'); } },
    (...args) => audio.background.start(...args), session => audio.background.resume(session),
    () => audio.background.stop(), () => audio.exit ? audio.exit() : audio.background.exit(), audio.applyPlan || applyPlan, targets, validatePlan,
    audio.realMaps ? actualMaps : { readAreaCache() {}, openMaps() { this.show('maps'); }, mapsView() {}, mapView() {}, areaRoutesView() {}, updateMap() {},
      cancelAreaLoad() { this.areaRequest = null; },
      backMaps() { this.show(this.view === 'maps' ? this.session ? 'gps' : 'setupControls' : 'maps'); },
      endCourse() { this.mapFollowing = null; this.mapNextWaypoint = null; this.resetCourseReading(); },
      startPreparedCourse() { audio.courseStarts = (audio.courseStarts || 0) + 1; this.mapFollowing = 'approach'; },
      tickCourse(now) { if (audio.tickCourse) audio.tickCourse.call(this, now); else if (this.view === 'map') this.updateMap(); }
    },
    nextRoutePitch, rangeTo, autoEnabled, routeMatches, modes, systemsByDiscipline, grades, createSession, setPhase,
    audio.workout || null, recordPressure, audio.setInterval || (() => 1), audio.clearInterval || (() => {}),
    () => audio.loadCurrent ? audio.loadCurrent(current) : nativeStore ? nativeStore.loadCurrent() : current, audio.HeartRate || class {}, audio.Barometer || class {}, audio.Vibrator || class {},
    audio.onKey || (() => {}), audio.display || {}, libraryViews, dataViews,
    audio.Battery || class {}, audio.BodyTemperature || class {}, audio.Calorie || class {}, audio.Workout || class {},
    'LONG', (id, pin) => audio.read ? audio.read(id, pin) : 'T1BVUw==', storage, removeAttempt,
    audio.realSectors ? actualSectors : { openSectors() { this.sectorsReturn = this.view; this.show('sectors'); },
      backSectors() { this.show(this.sectorsReturn); }, sectorsView() {},
      cancelSectors() { audio.sectorCancels = (audio.sectorCancels || 0) + 1; } },
    (point, names) => audio.nearbySectors ? audio.nearbySectors(point, names) : [], routeKey, routeSignature, mergedRouteMatches,
    point => audio.nearbySectorNames ? audio.nearbySectorNames(point) : audio.nearbySectors ? ['Mock sector'] : [],
    audio.movePlan || watchBackend.movePlan || (() => false), outdoorGrades, pauseSession, resumeSession,
    displayViews, compassViews,
    activityAlert, resetAlertContinuity, 'UP', 'DOWN', 'SHORTCUT', audio.launchApp || (() => {}), 'MUSIC', readyViews,
    audio.Geolocation || class { constructor() { throw Error('Unavailable'); } }, hangViews, hangProgress, liveViews,
    audio.wallFix || wallFix, finishSession, 12, loadIndex, pinKinds, validatePinDetails, courseTracking, savedCourseViews, recoveryWatch, recoveryViews, pauseViews, historyViews, {}, createStrap, createHeart, strapViews, scheduleViews, guideViews, audio.guideState || guideState,
    audio.offKey || (() => {}), audio.onDigitalCrown || (() => {}), audio.offDigitalCrown || (() => {}), 'HOME', createButtonFocus, backActions, styles, updateAttempt, placesViews, placeKinds, bookViews, nearbyBook, markTravelLap, preferCrag, boulderGrades,
    audio.Step || class { constructor() { throw Error('Unavailable'); } }, audio.sampleMountain || sampleMountain, audio.mountainAlert || mountainAlert, audio.markDistanceLap || markDistanceLap, phaseSections, formatDistance, pitchGradesViews, maxRoutePitches, bookGuide, voiceViews);
  const messages = [];
  return Object.assign(definition, {
    alive: true, view: 'summary', writes, messages, records, checkpoints, historyReads, historyStore: nativeStore, widgets: [], dynamic: {},
    request: audio.request,
    syncStatus: (_, message) => messages.push(message),
    renderSyncStatus: definition.syncStatus,
    renderPage: definition.render,
    storedCurrent: () => current,
    render() {}
  });
}

test('watch sync needs explicit ok acknowledgement and keeps local data on disconnect', async () => {
  const p = page();
  const session = { startedAt: 1, attempts: [{ grade: 'V2' }] };
  p.records.set('1', JSON.parse(JSON.stringify(session)));
  p.request = async (data, options) => {
    assert.equal(data.method, 'saveClimb');
    assert.equal(options.timeout, 8000);
    assert.deepEqual(data.session, session);
    return { ok: false };
  };
  await p.syncSaved(session);
  assert.equal(session.syncedAt, undefined);
  assert.equal(p.writes.length, 0);
  p.request = async () => { throw new Error('Disconnected'); };
  await p.syncSaved(session);
  assert.equal(session.attempts[0].grade, 'V2');
  assert.equal(p.syncing, false);
  p.request = async () => ({ ok: true });
  await p.syncSaved(session);
  assert.ok(session.syncedAt);
  assert.equal(p.writes.length, 1);
  assert.equal(p.messages.at(-1), 'Synced');
});

test('late sync acknowledgement cannot mark new edits synced', async () => {
  const p = page();
  const session = { startedAt: 1, attempts: [{ grade: 'V2' }] };
  p.records.set('1', JSON.parse(JSON.stringify(session)));
  let reply;
  p.request = () => new Promise(resolve => { reply = resolve; });
  const pending = p.syncSaved(session);
  session.attempts[0].grade = 'V3';
  reply({ ok: true });
  await pending;
  assert.equal(session.syncedAt, undefined);
  assert.equal(p.writes.length, 0);
  assert.equal(p.messages.at(-1), 'Edited · sync again');
});

test('saved discard Back stays in the editor and live route Back returns live', () => {
  const p = page();
  p.saved = { attempts: [] };
  p.view = 'discard';
  p.back();
  assert.equal(p.view, 'edit');
  assert.ok(p.saved);
  p.saved = null;
  p.session = {};
  p.view = 'routes';
  p.back();
  assert.equal(p.view, 'live');
});

test('workout response applies only in the requesting setup and accepts matching mode', async () => {
  const p = page();
  p.view = 'workout';
  p.setup = { mode: 'Boulder', discipline: 'boulder', system: 'V', grade: 'V1' };
  const plan = { discipline: 'boulder', system: 'V', grade: 'V3', reps: 4, restSeconds: 30 };
  p.request = async () => ({ plan });
  await p.loadWorkout();
  assert.equal(p.setup.grade, 'V3');
  assert.equal(p.setup.plan.reps, 4);
  let reply;
  p.request = () => new Promise(resolve => { reply = resolve; });
  const pending = p.loadWorkout();
  p.show('live');
  p.setup.grade = 'V4';
  reply({ plan });
  await pending;
  assert.equal(p.setup.grade, 'V4');
});

test('rest vibration fires once across pause, resume and page recovery', () => {
  const p = page();
  const now = Date.now();
  const plan = { discipline: 'boulder', system: 'V', grade: 'V2', reps: 2, restSeconds: 10 };
  p.session = createSession('Boulder', now - 40000, plan);
  p.session.plan = plan;
  p.session.planStartedAt = now - 40000;
  startAttempt(p.session, now - 30000, plan);
  finishAttempt(p.session, now - 20000);
  let buzzes = 0;
  p.vibrator = { stop() {}, start() { buzzes++; } };
  p.tick();
  assert.equal(buzzes, 1);
  pauseSession(p.session, now);
  resumeSession(p.session, now + 1000);
  p.tick();
  assert.equal(buzzes, 1);
  p.session = JSON.parse(JSON.stringify(p.session));
  p.tick();
  assert.equal(buzzes, 1);
});

test('GPS accepts fresh DD fixes only, clears loss, and stops on pause and exit', () => {
  const p = page();
  p.session = createSession('Outdoor', 0);
  p.gpsEnabled = true;
  let status = 'V';
  let callback;
  const calls = [];
  p.geolocation = {
    onChange(fn) { callback = fn; calls.push('on'); },
    offChange(fn) { assert.equal(fn, callback); calls.push('off'); },
    start() { calls.push('start'); }, stop() { calls.push('stop'); },
    getStatus() { return status; },
    getLatitude(options) { assert.equal(options.format, 'DD'); return 37.7; },
    getLongitude(options) { assert.equal(options.format, 'DD'); return -122.4; }
  };
  p.syncGps();
  callback();
  assert.equal(p.position, null);
  assert.equal(p.session.gps, undefined);
  status = 'A'; callback();
  assert.deepEqual(p.session.gps.start, { lat: 37.7, lon: -122.4 });
  assert.ok(p.liveFix());
  p.fixAt -= 16000;
  assert.equal(p.liveFix(), null);
  callback();
  status = 'V';
  assert.equal(p.liveFix(), null);
  pauseSession(p.session, Date.now());
  p.syncGps();
  assert.equal(p.gpsRunning, false);
  assert.deepEqual(calls, ['on', 'start', 'off', 'stop']);
  resumeSession(p.session, Date.now());
  p.syncGps();
  p.onDestroy();
  assert.deepEqual(calls.slice(-2), ['off', 'stop']);
  assert.equal(p.position, null);
});

test('session reset clears opt-ins, live measurements, targets and route caches', () => {
  const p = page();
  Object.assign(p, { gpsEnabled: true, targetPin: 3, hr: 140, lastAltitude: 900,
    routeChoices: [{ name: 'Old route' }], routeNotice: 'Offline', planNotice: 'Old',
    nextPitch: true, position: { lat: 37.7, lon: -122.4 }, locked: true });
  p.resetSessionState();
  assert.equal(p.gpsEnabled, false);
  assert.equal(p.nextPitch, false);
  assert.equal(p.targetPin, -1);
  assert.equal(p.position, null);
  assert.equal(p.hr, null);
  assert.equal(p.lastAltitude, null);
  assert.deepEqual(p.routeChoices, []);
  assert.equal(p.routeNotice, '');
  assert.equal(p.locked, false);
});

test('pending next pitch is persisted, consumed once, and never links a first attempt', () => {
  const p = page();
  p.session = createSession('Outdoor', Date.now());
  p.detector = {};
  p.nextPitch = true;
  p.toggleClimb();
  assert.equal(p.session.current.linkedPitch, false);
  assert.equal(p.session.nextPitch, false);
  finishAttempt(p.session, Date.now());
  p.nextPitch = true;
  p.persist();
  const recovered = JSON.parse(JSON.stringify(p.session));
  assert.equal(recovered.nextPitch, true);
  p.session = recovered;
  p.nextPitch = Boolean(recovered.nextPitch && recovered.attempts.length);
  p.toggleClimb();
  assert.equal(p.session.current.linkedPitch, true);
  assert.equal(p.session.nextPitch, false);
  assert.equal(p.session.current.routeIndex, p.session.attempts[0].routeIndex);
});

test('live rest exposes review count and leaves start and options accessible', () => {
  const p = page();
  p.session = createSession('Boulder', 0);
  p.session.attempts = [{ unreviewed: true }, { unreviewed: false }];
  const actions = new Map();
  p.text = () => {};
  p.button = (label, _, action) => actions.set(label, action);
  p.updateLive = () => {};
  p.live();
  assert.ok(actions.has('Start climb'));
  assert.ok(actions.has('Options'));
  assert.ok(actions.has('Review 1'));
  actions.get('Review 1')();
  assert.equal(p.view, 'routes');
});

test('late sync cannot overwrite a reopened edited copy or recreate a removed session', async () => {
  for (const missing of [false, true]) {
    const p = page();
    const original = { startedAt: 1, attempts: [{ grade: 'V2' }] };
    p.records.set('1', JSON.parse(JSON.stringify(original)));
    let reply;
    p.request = () => new Promise(resolve => { reply = resolve; });
    const pending = p.syncSaved(original);
    p.saved = JSON.parse(JSON.stringify(p.records.get('1')));
    if (missing) p.records.delete('1');
    else {
      p.saved.attempts[0].grade = 'V4';
      p.persist(true);
    }
    const writesBefore = p.writes.length;
    reply({ ok: true });
    await pending;
    assert.equal(p.writes.length, writesBefore);
    assert.equal(original.syncedAt, undefined);
    if (missing) assert.equal(p.records.has('1'), false);
    else assert.equal(p.records.get('1').attempts[0].grade, 'V4');
  }
});

test('new setup can load a workout while an old request is pending', async () => {
  const p = page();
  p.view = 'workout';
  p.setup = { mode: 'Boulder' };
  const replies = [];
  p.request = () => new Promise(resolve => replies.push(resolve));
  const old = p.loadWorkout();
  p.setup = { mode: 'Boulder' };
  const current = p.loadWorkout();
  assert.equal(replies.length, 2);
  const plan = { discipline: 'boulder', system: 'V', grade: 'V3', reps: 4, restSeconds: 30 };
  replies[0]({ plan: { ...plan, grade: 'V1' } });
  await old;
  assert.equal(p.setup.plan, undefined);
  assert.equal(p.loadingPlan, true);
  replies[1]({ plan });
  await current;
  assert.equal(p.setup.grade, 'V3');
  assert.equal(p.loadingPlan, false);
  assert.equal(p.planRequest, null);
});

test('leaving workout invalidates slow phone requests before Calendar selection on the same setup', async () => {
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Boulder', 'Hangboard']) for (const fail of [false, true]) {
    const workout = () => {}; workout.reset = () => {};
    const p = page({ workout: extension ? workout : null });
    p.view = 'workout'; p.setup = { mode };
    const selected = mode === 'Hangboard' ? hangPlan({ name: 'Calendar hang', climbSeconds: 7 }) :
      { discipline: mode === 'Boulder' ? 'boulder' : 'lead', system: mode === 'Boulder' ? 'V' : 'YDS', grade: mode === 'Boulder' ? 'V3' : '5.10a', reps: 3, restSeconds: 20 };
    const stale = mode === 'Hangboard' ? hangPlan({ name: 'Phone hang', climbSeconds: 30 }) : { ...selected, reps: 9 };
    const replies = [];
    p.request = () => new Promise((resolve, reject) => replies.push({ resolve, reject }));
    const setup = p.setup, old = p.loadWorkout();
    p.show('schedule'); assert.equal(p.planRequest, null); assert.equal(p.loadingPlan, false);
    assert.equal(p.acceptPlan(selected), true); p.show('workout');
    assert.equal(p.setup, setup);
    const current = p.loadWorkout(), token = p.planRequest;
    if (fail) replies[0].reject(Error('Disconnected')); else replies[0].resolve({ plan: stale });
    await old;
    assert.deepEqual(p.setup.plan, validatePlan(selected));
    assert.equal(p.planRequest, token); assert.equal(p.loadingPlan, true); assert.equal(p.planNotice, '');
    replies[1].resolve({ plan: selected }); await current;
    assert.deepEqual(p.setup.plan, validatePlan(selected)); assert.equal(p.planRequest, null); assert.equal(p.loadingPlan, false);
  }
  for (const destination of ['library', 'setup']) {
    const p = page(); p.view = 'workout'; p.setup = { mode: 'Boulder' };
    let reply; p.request = () => new Promise(resolve => { reply = resolve; });
    const pending = p.loadWorkout(); p.show(destination);
    assert.equal(p.planRequest, null); assert.equal(p.loadingPlan, false);
    p.show('workout'); reply({ plan: { discipline: 'boulder', system: 'V', grade: 'V1', reps: 1, restSeconds: 0 } }); await pending;
    assert.equal(p.setup.plan, undefined);
  }
});

test('live current ascent starts unknown, preserves current grade, and shows falls', () => {
  const p = page();
  const now = Date.now();
  p.session = createSession('Outdoor', now - 5000, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  startAttempt(p.session, now - 4000);
  finishAttempt(p.session, now - 3000, { ascentM: 9 });
  p.session.attempts[0].falls = 2;
  p.session.attempts[0].maxFallM = 5.4;
  startAttempt(p.session, now - 1000, { discipline: 'rock', grade: '5.10a' });
  p.session.grade = 'WI3';
  p.session.discipline = 'ice';
  const values = {};
  ['stats', 'detail', 'falls'].forEach(key => { p.dynamic[key] = { setProperty: (_, text) => { values[key] = text; } }; });
  p.updateLive();
  assert.match(values.stats, /— m/);
  assert.match(values.detail, /5.10a  Rock/);
  p.session.current.startAltitude = 100;
  p.session.current.highestAltitude = 102.4;
  p.session.current.falls = 1;
  p.session.current.maxFallM = 2.2;
  p.updateLive();
  assert.match(values.stats, /2 m/);
  assert.equal(values.falls, 'Falls 1/3 · Max 2/5 m');
  finishAttempt(p.session, now);
  p.session.discipline = 'rock';
  p.updateLive();
  assert.match(values.stats, /11 m/);
  assert.equal(values.falls, 'Falls 3 · Max 5 m');
});

test('live rest and summary show unknown, zero and partial ascent while live climb keeps its own height', () => {
  for (const [heights, expected] of [
    [[], '0'], [[null], '—'], [[0], '0'], [[4.8, null], '≥4'], [[4.8], '5'], [[0, null], '≥0']
  ]) {
    const p = page();
    const s = createSession('Indoor', 0);
    heights.forEach((height, index) => {
      startAttempt(s, index * 1000);
      finishAttempt(s, (index + 1) * 1000, height === null ? {} : { ascentM: height });
    });
    p.session = s;
    let stats;
    p.dynamic.stats = { setProperty(_, value) { stats = value; } };
    p.updateLive();
    assert.ok(stats.includes(`·   ${expected} m   ·`), stats);
    p.saved = s; s.finishedAt = heights.length * 1000;
    const labels = [];
    p.text = (text, y) => { if (y === 156) labels.push(text); };
    p.button = () => {};
    p.summary();
    assert.equal(labels[0], `0 sends · ${expected} m`);
    s.finishedAt = null;
    startAttempt(s, 10000);
    p.updateLive(); assert.match(stats, /·   — m   ·/);
    recordSample(s, { altitude: 10 });
    p.updateLive(); assert.match(stats, /·   0 m   ·/);
  }
});

test('editor rounds fractional height for display and stepping', () => {
  const p = page();
  p.saved = { attempts: [{ discipline: 'rock', ascentM: 9.1234567 }] };
  p.editIndex = 0;
  p.field = 0;
  const labels = [];
  const actions = new Map();
  p.text = label => labels.push(label);
  p.button = (label, _, action) => actions.set(label, action);
  p.fieldsView();
  assert.ok(labels.includes('9'));
  actions.get('+')();
  assert.equal(p.saved.attempts[0].ascentM, 10);
});

test('route list clamps after its last page becomes empty', () => {
  const p = page();
  p.saved = { mode: 'Boulder', attempts: Array.from({ length: 3 }, (_, i) => ({ routeIndex: i + 1, grade: 'V2', style: 'Flash' })) };
  p.routePage = 1;
  const labels = [];
  p.text = () => {};
  p.button = label => labels.push(label);
  p.routes();
  assert.equal(p.routePage, 0);
  assert.equal(labels.filter(label => label.startsWith('R')).length, 3);
});

test('failing sensor cleanup still checkpoints and attempts all remaining teardown', () => {
  const p = page();
  p.session = createSession('Indoor', 0);
  const calls = [];
  p.trackingToken = {};
  p.heart = { offCurrentChange() { calls.push('hr'); throw new Error('off failed'); } };
  p.barometer = { offChange() { calls.push('alt'); throw new Error('off failed'); } };
  p.vibrator = { stop() { calls.push('vibration'); throw new Error('stop failed'); } };
  assert.doesNotThrow(() => p.onDestroy());
  assert.deepEqual(calls, ['hr', 'alt', 'vibration']);
  assert.equal(p.checkpoints.length, 1);
  assert.equal(p.checkpoints[0].startedAt, 0);
});

test('Outdoor BACK shortcuts act only on unlocked live; subview Back and SELECT stay available', () => {
  const p = page();
  p.session = createSession('Outdoor', 0);
  p.view = 'live';
  let climbs = 0;
  p.toggleClimb = () => climbs++;
  assert.equal(p.handleKey('BACK', 'CLICK'), false);
  p.session.backShortcut = 'Climb';
  p.handleKey('BACK', 'CLICK');
  assert.equal(climbs, 1);
  p.view = 'outdoorControls';
  p.handleKey('BACK', 'CLICK');
  assert.equal(p.view, 'outdoor');
  assert.equal(climbs, 1);
  p.view = 'live';
  p.session.backShortcut = 'Phase menu';
  p.handleKey('BACK', 'CLICK');
  assert.equal(p.view, 'outdoorPhases');
  p.view = 'live';
  p.handleKey('SELECT', 'CLICK');
  assert.equal(climbs, 2);
  p.session.backShortcut = 'GPS pin';
  p.gpsEnabled = true;
  p.liveFix = () => null;
  p.handleKey('BACK', 'CLICK');
  assert.equal(p.session.gps, undefined);
  p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
  for (let i = 0; i < 13; i++) p.handleKey('BACK', 'CLICK');
  assert.equal(p.session.gps.pins.length, 12);
});

test('auto lock requires inactivity, supports timed hardware and touch exits, and consumes session keys', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Boulder', 0);
  p.session.autoLock = true;
  p.view = 'live';
  p.lastInteraction = now;
  p.checkSessionControls(10999);
  assert.equal(p.locked, undefined);
  now = 11000;
  p.checkSessionControls(now);
  assert.equal(p.locked, true);
  let climbs = 0;
  p.toggleClimb = () => climbs++;
  p.handleKey('SELECT', 'CLICK');
  assert.equal(climbs, 0);
  p.handleKey('BACK', 'CLICK');
  now += 3001;
  p.handleKey('SELECT', 'CLICK');
  assert.equal(p.locked, true);
  p.handleKey('BACK', 'CLICK');
  p.handleKey('SELECT', 'CLICK');
  assert.equal(p.locked, false);
  assert.equal(climbs, 0);
  p.lockWrist('auto');
  p.touchUnlock(true);
  assert.equal(p.locked, true);
  p.touchUnlock(false);
  now += 3001;
  p.touchUnlock(true);
  assert.equal(p.locked, true);
  p.touchUnlock(false);
  p.touchUnlock(true);
  assert.equal(p.locked, false);
  p.lockWrist('manual');
  p.handleKey('BACK', 'CLICK');
  assert.equal(p.locked, false);
});

test('nutrition uses active time once per interval and skips catch-up reminders after recovery', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Outdoor', 0);
  p.session.nutritionMinutes = 30;
  p.initializeNutrition();
  let buzzes = 0;
  p.vibrator = { stop() {}, start() { buzzes++; } };
  now = 30 * 60000;
  p.checkSessionControls(now);
  p.checkSessionControls(now);
  assert.equal(buzzes, 1);
  assert.equal(p.reminderText(), 'Time for food / water');
  pauseSession(p.session, now);
  now += 50 * 60000;
  p.checkSessionControls(now);
  assert.equal(buzzes, 1);
  resumeSession(p.session, now);
  now += 30 * 60000;
  p.checkSessionControls(now);
  assert.equal(buzzes, 2);
  p.session = JSON.parse(JSON.stringify(p.session));
  now += 40 * 60000;
  p.initializeNutrition();
  p.checkSessionControls(now);
  assert.equal(buzzes, 2);
});

test('voice note handles synchronous failure, explicit record, stop-on-exit and stale completion', () => {
  const audio = { start: (_, __, done) => { done('Unavailable'); return () => {}; } };
  const p = page(audio);
  p.openNote({ startedAt: 1 }, 'summary');
  assert.equal(p.noteBusy, false);
  p.noteAction('record');
  assert.equal(p.noteBusy, false);
  assert.equal(p.stopNote, null);
  let stopped = 0;
  let done;
  audio.start = (_, action, callback) => { assert.equal(action, 'record'); done = callback; return () => { stopped++; }; };
  p.noteAction('record');
  assert.equal(p.noteBusy, true);
  p.show('summary');
  assert.equal(stopped, 1);
  p.openNote({ startedAt: 2 }, 'outdoorControls');
  done('Old recording finished');
  assert.equal(p.noteMessage, '');
  audio.exists = true;
  p.noteAction('record');
  assert.equal(p.noteBusy, false);
  assert.equal(stopped, 1);
  audio.exists = false;
  p.noteAction('record');
  p.onDestroy();
  assert.equal(stopped, 2);
});

test('Boulder auto start captures only a fresh live GPS point', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Boulder', 0, { discipline: 'boulder', system: 'V', grade: 'V2' });
  p.session.auto = true;
  p.detector = {};
  const point = { lat: 37.7, lon: -122.4 };
  p.liveFix = () => point;
  [100, 100, 102, 103, 104].forEach(altitude => { p.altitudeChanged(altitude); now += 1000; });
  assert.deepEqual(p.session.current.point, point);
  assert.notEqual(p.session.current.point, point);
});

test('motion hardware is Auto-only, partial sensors fall back and teardown rejects late callbacks', () => {
  let starts = 0;
  let stops = 0;
  const callbacks = [];
  class Accel {
    onChange(fn) { callbacks.push(fn); }
    start() { starts++; }
    getCurrent() { return { x: 0, y: 0, z: 980.665 * 3 }; }
    offChange() { throw new Error('off failure'); }
    stop() { stops++; }
  }
  const p = page({ Accelerometer: Accel });
  p.session = createSession('Indoor', 0);
  p.syncMotion();
  assert.equal(starts, 0);
  p.session.auto = true;
  p.syncMotion();
  callbacks[0]();
  assert.equal(consumeMotion(p.motionWindow, Date.now()), undefined);
  p.session.phase = 'paused';
  p.syncMotion();
  assert.equal(stops, 1);
  assert.deepEqual(p.motionWindow, {});
  p.session.phase = 'rest';
  p.syncMotion();
  callbacks[0]();
  assert.deepEqual(p.motionWindow, {});
  callbacks[1]();
  assert.ok(p.motionWindow.accel);
  p.onDestroy();
  assert.equal(stops, 2);
  assert.deepEqual(p.motionWindow, {});
});

test('watch trace excludes stale channels and uses only live GPS', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Indoor', 0);
  p.sample({ heartRate: 120 });
  p.altitudeChanged(100);
  p.tick();
  assert.deepEqual(p.session.trace[0], [0, 120, 100, null, null]);
  now = 10000;
  p.sample({ heartRate: 130 });
  p.tick();
  assert.deepEqual(p.session.trace[1], [10, 130, null, null, null]);
  now = 20000;
  p.tick();
  assert.equal(p.session.trace.length, 2);
  p.session.phase = 'paused';
  p.sample({ heartRate: 160 });
  assert.equal(p.hrAt, 10000);
});

test('motion permissions and release version are declared', () => {
  const manifest = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  assert.ok(manifest.permissions.includes('device:os.accelerometer'));
  assert.ok(manifest.permissions.includes('device:os.gyroscope'));
});

test('background waits for acknowledgement, prevents double starts and preserves marker on exit', () => {
  let reply;
  let starts = 0;
  let exits = 0;
  const p = page({ background: {
    start(session, callback) { starts++; assert.ok(Number.isFinite(session.backgroundAt)); reply = callback; },
    stop() {}, exit() { exits++; }
  } });
  p.session = createSession('Boulder', 0);
  p.view = 'background';
  p.confirmBackground();
  p.confirmBackground();
  assert.equal(starts, 1);
  assert.equal(exits, 0);
  assert.ok(Number.isFinite(p.checkpoints[0].backgroundAt));
  reply(true, 'Started');
  reply(true, 'Duplicate');
  assert.equal(exits, 1);
  p.onDestroy();
  assert.ok(Number.isFinite(p.checkpoints.at(-1).backgroundAt));
});

test('background failure and cancelled late success keep the session visible', () => {
  for (const cancel of [false, true]) {
    let reply;
    let stopped = 0;
    let exits = 0;
    const p = page({ background: { start(_, callback) { reply = callback; }, stop() { stopped++; }, exit() { exits++; } } });
    p.session = createSession('Outdoor', 0);
    p.view = 'background';
    p.confirmBackground();
    if (cancel) p.back();
    reply(cancel, 'Permission denied');
    assert.equal(exits, 0);
    assert.ok(stopped > 0);
    assert.equal(p.session.backgroundAt, undefined);
    assert.equal(p.backgroundRequest, null);
    assert.equal(p.backgroundLeaving, undefined);
  }
});

test('background recovery merges synchronously then clears marker and checkpoints', () => {
  let count = 1;
  const p = page({ background: { resume(session) { session.trace = [[10, 120, 100, null, null]]; return count; } } });
  p.session = createSession('Indoor', 0);
  p.session.backgroundAt = 1;
  p.recoverBackground();
  assert.equal(p.session.backgroundAt, undefined);
  assert.equal(p.checkpoints[0].trace.length, 1);
  assert.equal(p.backgroundNotice, 'Background samples restored');
  count = 0;
  p.session.backgroundAt = 2;
  p.recoverBackground();
  assert.equal(p.backgroundNotice, 'No background samples');
});

test('background recovery notice expires after five seconds', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page({ background: { resume() { return 0; } } });
  p.session = createSession('Indoor', 0, { discipline: 'lead' });
  p.session.backgroundAt = 1;
  p.recoverBackground();
  let text;
  p.dynamic.session = { setProperty(_, value) { text = value; } };
  p.updateLive();
  assert.equal(text, 'No background samples');
  now += 5000;
  p.updateLive();
  assert.match(text, /^Session /);
});

test('exit failure from an asynchronous background acknowledgement cancels cleanly', () => {
  let reply;
  let stopped = 0;
  const p = page({ background: {
    start(_, callback) { reply = callback; }, stop() { stopped++; }, exit() { throw new Error('Exit failed'); }
  } });
  p.session = createSession('Boulder', 0);
  p.view = 'background';
  p.confirmBackground();
  assert.doesNotThrow(() => reply(true, 'Started'));
  assert.equal(stopped, 1);
  assert.equal(p.backgroundLeaving, false);
  assert.equal(p.session.backgroundAt, undefined);
  assert.equal(p.backgroundRequest, null);
  assert.equal(p.view, 'background');
});

test('tracking controls expose Background in active modes and fit within round display', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const p = page();
    p.session = createSession(mode, 0);
    const buttons = [];
    p.text = () => {};
    p.button = (label, y, action, primary, x = 78, w = 324) => buttons.push({ label, y, action, x, w });
    p.controls();
    assert.ok(buttons.some(b => b.label === 'Background'));
    buttons.forEach(b => {
      for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + 52]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
    });
    p.session.phase = 'paused';
    buttons.length = 0;
    p.controls();
    assert.equal(buttons.some(b => b.label === 'Background'), false);
  }
  const manifest = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  assert.ok(manifest.permissions.includes('device:os.bg_service'));
  assert.deepEqual(manifest.targets.round480.module['app-service'].services, ['app-service/record']);
});

test('structured workout preview cycles resolved steps without changing the original plan', async () => {
  const p = page();
  p.view = 'workout';
  p.setup = { mode: 'Indoor' };
  const plan = { rounds: 2, exercises: [
    { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 2, restSeconds: 10, climbSeconds: 20 },
    { discipline: 'boulder', system: 'V', grade: 'V2', offset: 1, reps: 3, restSeconds: 30 }
  ] };
  p.request = async () => ({ plan });
  await p.loadWorkout();
  const labels = [];
  const actions = new Map();
  p.text = label => labels.push(label);
  p.button = (label, _, action) => actions.set(label, action);
  p.workoutView();
  assert.ok(labels.includes('2 × 5.9 YDS'));
  assert.ok(labels.includes('Min 20s · Rest 10s'));
  actions.get('Step 1/2 · 2 rounds')();
  labels.length = 0;
  p.workoutView();
  assert.ok(labels.includes('3 × V3'));
  assert.equal(p.setup.plan.exercises[1].grade, 'V2');
});

test('timed target and rest alerts fire once, freeze while paused, and survive restore', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.view = 'live';
  p.session = createSession('Boulder', 0, { discipline: 'boulder', system: 'V', grade: 'V2' });
  p.session.plan = { rounds: 1, exercises: [{ discipline: 'boulder', system: 'V', grade: 'V2', offset: 1,
    reps: 2, restSeconds: 2, climbSeconds: 3 }] };
  p.session.planStartedAt = 0;
  p.setup = { mode: 'Boulder' };
  let buzzes = 0;
  p.vibrator = { stop() {}, start() { buzzes++; } };
  p.toggleClimb();
  assert.equal(p.session.current.grade, 'V3');
  now = 2000;
  pauseSession(p.session, now);
  now = 7000;
  p.tick();
  assert.equal(buzzes, 0);
  resumeSession(p.session, now);
  now = 9000;
  p.tick(); p.tick();
  assert.equal(buzzes, 1);
  assert.equal(p.session.phase, 'climb');
  p.session = JSON.parse(JSON.stringify(p.session));
  p.tick();
  assert.equal(buzzes, 1);
  p.toggleClimb();
  assert.equal(p.session.attempts[0].style, 'Attempt');
  assert.equal(p.setup.grade, 'V3');
  now = 11000;
  p.tick(); p.tick();
  assert.equal(buzzes, 2);
});

test('Maps opens without GPS from both GPS screens and Back preserves map navigation', () => {
  for (const mode of ['Outdoor', 'Boulder']) {
    const p = page();
    p.session = createSession(mode, 0);
    p.gpsEnabled = false;
    p.view = 'gps';
    const actions = new Map();
    p.text = () => {};
    p.updateGps = () => {};
    p.button = (label, _, action) => actions.set(label, action);
    p.gpsView();
    assert.equal(actions.has('Nearby'), mode === 'Outdoor');
    actions.get('Maps')();
    assert.equal(p.view, 'maps');
    p.show('map'); p.back();
    assert.equal(p.view, 'maps');
    p.show('areaRoutes'); p.back();
    assert.equal(p.view, 'maps');
    p.back();
    assert.equal(p.view, 'gps');
    let updates = 0;
    p.updateMap = () => updates++;
    p.view = 'map'; p.tick();
    assert.equal(updates, 1);
  }
});

test('downloaded route selection needs no live fix, preserves name and prefills linked pitches', () => {
  const p = page();
  p.session = createSession('Outdoor', 0);
  const route = { name: 'The Long Granite Ridge Above The Lake', point: { lat: 37.7, lon: -122.4 }, pitches: [
    { discipline: 'rock', system: 'YDS', grade: '5.9' },
    { discipline: 'rock', system: 'YDS', grade: '5.10a' }
  ] };
  p.chooseRoute(route);
  assert.equal(p.session.selectedRoute, undefined);
  assert.equal(p.routeNotice, 'Route needs a live nearby fix');
  p.chooseRoute(route, true);
  assert.equal(p.session.grade, '5.9');
  assert.equal(p.session.selectedRoute.route.name, route.name);
  p.toggleClimb();
  assert.equal(p.session.current.routeName, route.name);
  finishAttempt(p.session, Date.now());
  const actions = new Map();
  p.text = () => {};
  p.button = (label, _, action) => actions.set(label, action);
  p.outdoor();
  actions.get('Next pitch')();
  assert.equal(p.session.grade, '5.10a');
  p.toggleClimb();
  assert.equal(p.session.current.grade, '5.10a');
  assert.equal(p.session.current.routeIndex, p.session.attempts[0].routeIndex);
  p.chooseRoute(route, true);
  assert.equal(p.routeNotice, 'Rest before choosing a route');
});

test('manual area selection still rejects invalid routes and Boulder sessions', () => {
  const p = page();
  p.session = createSession('Outdoor', 0);
  p.chooseRoute({ name: 'Broken', point: { lat: 0, lon: 0 }, pitches: [] }, true);
  assert.equal(p.routeNotice, 'Invalid route');
  assert.equal(p.session.selectedRoute, undefined);
  p.session = createSession('Boulder', 0);
  p.chooseRoute({}, true);
  assert.equal(p.session.selectedRoute, undefined);
});

test('completed workouts do not schedule alerts for additional climbs and preview uses open/singular labels', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Boulder', 0, { discipline: 'boulder', system: 'V', grade: 'V2' });
  p.session.plan = { rounds: 1, exercises: [{ discipline: 'boulder', system: 'V', grade: 'V2', reps: 1, restSeconds: 1 }] };
  p.session.planStartedAt = 0;
  p.setup = { mode: 'Boulder', plan: p.session.plan };
  let buzzes = 0;
  p.vibrator = { stop() {}, start() { buzzes++; } };
  p.toggleClimb();
  now = 2000; finishAttempt(p.session, now);
  now = 3000; p.tick();
  assert.equal(buzzes, 1);
  p.toggleClimb();
  now = 4000; finishAttempt(p.session, now);
  now = 5000; p.tick(); p.tick();
  assert.equal(buzzes, 1);
  const labels = [];
  p.text = label => labels.push(label);
  p.button = label => labels.push(label);
  p.workoutView();
  assert.ok(labels.includes('Step 1/1 · 1 round'));
  assert.ok(labels.includes('No time minimum · Rest 1s'));
});

const outdoorRoute = (name, grade = '5.9') => ({ name, point: { lat: 37.7, lon: -122.4 }, pitches: [
  { discipline: 'rock', system: 'YDS', grade }, { discipline: 'rock', system: 'YDS', grade: '5.11a' }
] });

test('pre-start controls apply opt-ins, approach and shortcuts without losing grade', () => {
  const p = page();
  p.setup = { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.9', autoPitchFinish: true,
    leadFalls: false, gpsEnabled: true, startPhase: 'approach', autoLock: true, backClimb: 'Record pitch', backOther: 'Transition' };
  const actions = new Map();
  p.text = () => {};
  p.add = () => ({});
  p.button = (label, _, action) => actions.set(label, action);
  p.setupView();
  assert.ok(actions.has('Controls'));
  actions.get('Begin session')();
  assert.equal(p.session.phase, 'approach');
  assert.equal(p.gpsEnabled, true);
  assert.equal(p.session.autoPitchFinish, true);
  assert.equal(p.session.leadFalls, false);
  assert.equal(p.session.backClimb, 'Record pitch');
  assert.equal(p.session.grade, '5.9');
  for (const mode of ['Indoor', 'Boulder']) {
    p.setup = { mode, auto: false };
    p.setupControls();
    actions.get('Auto: Off')();
    assert.equal(p.setup.auto, true);
  }
});

test('Transition ends climb for review while Record pitch continues with same timestamp and fresh altitude', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  p.chooseRoute(outdoorRoute('Ridge'), true);
  p.lastAltitude = 100; p.altAt = now;
  p.transitionPhase();
  assert.equal(p.session.current.startAltitude, 100);
  const original = p.session.current;
  now = 2000;
  p.continuePitch();
  assert.equal(p.session.attempts[0], original);
  assert.equal(original.finishedAt, p.session.current.startedAt);
  assert.equal(p.session.current.grade, '5.11a');
  assert.equal(p.session.current.linkedPitch, true);
  assert.equal(original.unreviewed, true);
  now = 3000;
  p.transitionPhase();
  assert.equal(p.session.phase, 'rest');
  assert.equal(p.view, 'edit');
  const count = p.session.attempts.length;
  pauseSession(p.session, now);
  p.continuePitch(); p.requestRouteStart(true); p.transitionPhase();
  assert.equal(p.session.phase, 'paused');
  assert.equal(p.session.attempts.length, count);
});

test('new-route prompt pages all matches, cancels without phase changes and guards displayed targets', () => {
  const p = page();
  p.session = createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  p.session.phase = 'approach';
  p.mapArea = { routes: Array.from({ length: 8 }, (_, i) => outdoorRoute('Route ' + i)) };
  p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
  p.requestRouteStart();
  assert.equal(p.view, 'routePrompt');
  assert.equal(p.routePrompt.routes.length, 8);
  assert.equal(p.session.phase, 'approach');
  assert.equal(p.routePrompt.routes[0].key, routeKey(p.mapArea.routes[0]));
  assert.equal(p.routePrompt.routes[0].pitches, undefined);
  const actions = new Map();
  p.text = () => {};
  p.button = (label, _, action) => actions.set(label, action);
  p.routePromptView();
  actions.get('More')(); p.routePromptView();
  assert.equal(p.routePrompt.page, 1);
  actions.get('More')(); p.routePromptView();
  assert.equal(p.routePrompt.page, 2);
  const tap = actions.get('Route 6 · 5.9');
  p.mapArea.routes[6].pitches[0].grade = '5.10a';
  tap();
  assert.equal(p.session.current, null);
  assert.match(p.routeNotice, /changed/);
  actions.get('Cancel')();
  assert.equal(p.session.phase, 'approach');
  p.requestRouteStart(); p.routePromptView();
  actions.get('Unlisted')();
  assert.equal(p.session.phase, 'climb');
});

test('prompts skip stale fixes, continuation and pending selections but return for used selections', () => {
  const p = page();
  p.session = createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  p.mapArea = { routes: [outdoorRoute('Cached')] };
  p.liveFix = () => null;
  p.toggleClimb();
  assert.equal(p.session.phase, 'climb');
  p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
  p.continuePitch();
  assert.notEqual(p.view, 'routePrompt');
  const current = p.session.current;
  p.requestRouteStart(true);
  assert.equal(p.session.current, current);
  p.back();
  assert.equal(p.session.current, current);
  finishAttempt(p.session, Date.now());
  p.chooseRoute(outdoorRoute('Chosen'), true);
  p.toggleClimb();
  assert.equal(p.session.current.routeName, 'Chosen');
  finishAttempt(p.session, Date.now());
  p.toggleClimb();
  assert.equal(p.view, 'routePrompt');
});

test('removed selected route cannot prefill or link a stale next pitch and phase shortcuts override legacy', () => {
  const p = page();
  p.session = createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  startAttempt(p.session, 1); finishAttempt(p.session, 2);
  p.session.selectedRoute = { route: outdoorRoute('Removed'), routeIndex: 2 };
  p.nextPitch = true;
  p.toggleClimb();
  assert.equal(p.session.current.linkedPitch, false);
  assert.equal(p.session.selectedRoute, null);
  assert.equal(p.session.current.routeIndex, 2);
  p.session.backShortcut = 'Climb';
  p.session.backClimb = 'Record pitch';
  let records = 0;
  p.continuePitch = () => records++;
  p.view = 'live'; p.handleKey('BACK', 'CLICK');
  assert.equal(records, 1);
});

test('personal nearby tap retains displayed route when the live nearest order changes', () => {
  const p = page();
  p.session = createSession('Outdoor', 0, { discipline: 'rock' });
  const a = outdoorRoute('Displayed');
  const b = { ...outdoorRoute('Moved closer'), point: { lat: 37.7005, lon: -122.4 } };
  p.routeChoices = [a, b];
  let point = a.point;
  p.liveFix = () => point;
  const actions = [];
  p.text = () => {};
  p.button = (_, __, action) => actions.push(action);
  p.nearbyView();
  point = b.point;
  actions[0]();
  assert.equal(p.session.selectedRoute.route.name, a.name);
});

test('thin normal entry uses shared factory and workout builds without keys or display calls', () => {
  const entry = readFileSync(new URL('../page/index.js', import.meta.url), 'utf8');
  assert.match(entry, /import '@zos\/ui'/);
  assert.match(entry, /Page\(climbPage\(\)\)/);
  let keys = 0;
  let displayCalls = 0;
  let timers = 0;
  let polls = 0;
  let resets = 0;
  const workout = p => { polls++; p.session.nativeWorkout = { duration: '12:34', calories: '45 kcal', altitude: '100 m', total_up_altitude: '25 m' }; };
  workout.reset = () => resets++;
  const p = page({ workout, current: createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS', grade: '5.9' }),
    onKey() { keys++; }, setInterval() { timers++; return timers; },
    display: new Proxy({}, { get() { return () => displayCalls++; } }) });
  p.build();
  assert.equal(p.workoutForeground, false);
  assert.equal(timers, 0);
  p.tick();
  assert.equal(polls, 0);
  p.onResume(); p.onResume();
  assert.equal(timers, 1);
  p.tick();
  assert.equal(polls, 1);
  assert.equal(keys, 0);
  assert.equal(displayCalls, 0);
  const labels = [];
  p.text = label => labels.push(label);
  p.button = label => labels.push(label);
  p.controls(); p.outdoorMore(); p.setup = { mode: 'Outdoor' }; p.setupExtra();
  assert.equal(labels.some(label => /Background|BACK shortcuts|Auto lock|Lock wrist/.test(label)), false);
  p.dataView();
  assert.ok(labels.some(label => label.includes('45 kcal')));
  assert.ok(labels.some(label => label.includes('25 m')));
  assert.ok(labels.includes('Finish both logs separately'));
  p.confirmBackground();
  assert.equal(p.backgroundRequest, undefined);
  p.onDestroy();
  assert.ok(resets > 0);
  assert.equal(displayCalls, 0);
});

test('focus pause checkpoints without user pause, stops listeners/audio and resumes once with fresh windows', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  let starts = 0;
  let offs = 0;
  let stoppedAudio = 0;
  let timers = 0;
  let resets = 0;
  const workout = () => {};
  workout.reset = () => resets++;
  const p = page({ workout, setInterval() { return ++timers; } });
  p.session = createSession('Indoor', 0);
  p.workoutForeground = true;
  p.hrListener = () => {};
  p.altListener = () => {};
  p.heart = { onCurrentChange() { starts++; }, offCurrentChange() { offs++; } };
  p.barometer = { onChange() { starts++; }, offChange() { offs++; } };
  p.stopNote = () => stoppedAudio++;
  p.sensorsActive = true;
  p.trackingToken = { session: p.session };
  p.hrAt = 1000; p.altAt = 1000;
  p.onPause();
  assert.equal(p.session.phase, 'rest');
  assert.equal(p.session.pausedMs, 0);
  assert.equal(p.checkpoints.length, 1);
  assert.equal(offs, 2);
  assert.equal(stoppedAudio, 1);
  assert.equal(p.workoutForeground, false);
  p.sample({ heartRate: 200 });
  assert.equal(p.hrAt, null);
  now = 11000;
  p.onResume(); p.onResume();
  assert.equal(starts, 2);
  assert.equal(timers, 1);
  assert.deepEqual(p.detector, {});
  assert.equal(getTotals(p.session, now).totalDuration, 11000);
  pauseSession(p.session, now);
  p.persist();
  const count = resets;
  p.tick();
  assert.ok(resets > count);
  assert.equal(p.session.phase, 'paused');
  p.onDestroy();
});

test('pressure polling is minute-throttled, emits once per new drop and respects pause/background', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Outdoor', 0);
  p.session.pressureAlert = true;
  let hPa = 1000;
  let reads = 0;
  let buzzes = 0;
  p.barometer = { getAirPressure() { reads++; return hPa; } };
  p.vibrator = { stop() {}, start() { buzzes++; } };
  p.pollPressure(); p.pollPressure();
  assert.equal(reads, 1);
  now = 60000; hPa = 995; p.pollPressure();
  assert.equal(buzzes, 1);
  assert.match(p.reminderText(), /Pressure drop/);
  assert.equal(p.session.pressure.lastAlertAt, now);
  assert.equal(p.session.pressure.lastAlertDrop, 5);
  now += 60000; p.pollPressure();
  assert.equal(buzzes, 1);
  now += 60000; hPa = 1000; p.pollPressure();
  now += 60000; hPa = 994; p.pollPressure();
  assert.equal(buzzes, 2);
  pauseSession(p.session, now);
  const before = reads;
  now += 60000; p.pollPressure();
  assert.equal(reads, before);
  resumeSession(p.session, now);
  p.backgroundRequest = {}; p.pollPressure();
  assert.equal(reads, before);
  p.backgroundRequest = null;
  p.pressureTarget = p.session;
  const labels = [];
  const actions = new Map();
  p.text = label => labels.push(label);
  p.button = (label, _, action) => actions.set(label, action);
  p.pressureView();
  assert.ok(labels.includes('Not a storm forecast'));
  assert.ok(labels.includes('Pressure also drops during ascent'));
  actions.get('Alert: On')();
  assert.equal(p.session.pressureAlert, false);
  assert.equal(p.session.pressure, undefined);
});

test('normal entry still registers keys and reserves a touch Data path', () => {
  let keys = 0;
  const p = page({ onKey() { keys++; } });
  p.build();
  assert.equal(keys, 1);
  p.onResume();
  assert.equal(p.workoutForeground, false);
  p.session = createSession('Boulder', 0);
  const actions = new Map();
  p.text = () => {};
  p.button = (label, _, action) => actions.set(label, action);
  p.menu();
  actions.get('Data')();
  assert.equal(p.view, 'data');
  p.onDestroy();
});

test('real library mixin accepts offline plans and cached grades without overriding manual edits or targets', async () => {
  const p = page();
  const preferred = { lead: { system: 'French', grade: '6a' }, boulder: { system: 'Font', grade: '6A' } };
  p.records.set('climb-grade-preferences', JSON.stringify(preferred));
  p.setup = { mode: 'Indoor', discipline: 'lead', system: 'YDS' };
  p.defaultGrade(true);
  assert.equal(p.setup.grade, '6a');
  p.setup.system = 'YDS'; p.defaultGrade();
  assert.equal(p.setup.system, 'YDS');
  const plan = { discipline: 'lead', system: 'YDS', grade: '5.10a', reps: 2, restSeconds: 30 };
  p.records.set('climb-workouts', JSON.stringify([{ name: 'Ropes', plan }]));
  p.openLibrary(); p.useLibraryWorkout('Ropes');
  assert.equal(p.view, 'workout');
  assert.equal(p.setup.plan.grade, '5.10a');
  p.request = async () => ({ preferences: preferred });
  await p.loadGrades();
  assert.equal(p.setup.grade, '5.10a');
  p.setup.plan = null;
  let reply;
  p.request = () => new Promise(resolve => { reply = resolve; });
  const pending = p.loadGrades();
  p.view = 'setup'; p.shiftGrade(p.setup, 1);
  const manual = p.setup.grade;
  reply({ preferences: preferred }); await pending;
  assert.equal(p.setup.grade, manual);
});

test('data sensors poll active ticks, update Data and clear calorie baselines on pause/reset', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  let reads = 0;
  class Sensor { getCurrent() { reads++; return 100; } getStatus() { reads++; return {}; } }
  const p = page({ current: createSession('Indoor', now), Battery: Sensor, BodyTemperature: Sensor, Calorie: Sensor, Workout: Sensor });
  p.build();
  assert.equal(p.dataTextProperty, 'text');
  p.view = 'data';
  let text;
  p.dynamic.data0 = { setProperty(_, value) { text = value; } };
  p.tick();
  assert.ok(reads >= 4);
  assert.equal(typeof text, 'string');
  const count = reads;
  pauseSession(p.session, now); p.persist();
  assert.equal(p.dataState.calorie, null);
  now += 60000; p.tick();
  assert.equal(reads, count);
  p.onPause();
  assert.equal(p.dataState.calorieAt, null);
  p.resetSessionState();
  assert.equal(p.dataState.calorie, null);
  p.onDestroy();
});

test('HR straps Home entry and real manager dispatch work in both variants without inert-build BLE', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const h = strapDevice({ extension }); const p = h.p;
    assert.equal(h.connections.length, 0); assert.equal(h.events.length, 0);
    click(p, 'More');
    const entry = p.widgets.find(w => w.spec.text === 'HR straps').spec;
    for (const x of [entry.x, entry.x + entry.w]) for (const y of [entry.y, entry.y + entry.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
    click(p, 'HR straps'); assert.equal(p.view, 'straps'); assert.equal(p.session, null);
    click(p, 'Scan'); assert.equal(h.events.at(-1), 'scan');
    h.events.length = 0; now++; p.tick();
    assert.deepEqual(h.events.slice(0, 2), ['strap tick', 'heart tick']);
    const lateDevice = h.controller.onDevice;
    const staleButton = p.widgets.find(w => w.spec.text === 'Stop scan').spec.click_func;
    p.onPause();
    assert.equal(p.strapRequest, null); assert.equal(p.strapManagerActive, false);
    const stops = h.events.filter(e => e === 'strap stop').length;
    assert.ok(stops > 0);
    lateDevice({ address: 'abcdef123456', name: 'Late strap' }); staleButton();
    assert.equal(p.strapResults.length, 0); assert.equal(p.strapRequest, null);
    const ticks = h.events.length; p.tick(); assert.equal(h.events.length, ticks);
    p.onResume(); assert.equal(p.view, 'home'); click(p, 'More'); click(p, 'HR straps');
    p.back(); assert.equal(p.view, 'home'); assert.equal(p.strapManagerActive, false);
    p.session = createSession('Indoor', now); p.openStraps(); assert.equal(p.view, 'home');
    p.onDestroy();
  }
});

test('Signals to tracking transfers the same strap without cached HR, traces only source and never device identities', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const h = strapDevice({ extension, noWrist: true }); const p = h.p;
    click(p, 'Bouldering'); click(p, 'Signals');
    assert.equal(h.connections.length, 1); assert.equal(p.sensorNotice, '');
    assert.equal(p.dynamic.readyHR.value, 'HR · Connecting');
    h.emit(145); assert.equal(p.dynamic.readyHR.value, 'HR · Strap 145');
    const oldReady = p.readyToken.hrListener;
    h.events.length = 0; click(p, 'Start now');
    assert.equal(h.connections.length, 1); assert.equal(h.events.includes('strap stop'), false);
    assert.equal(p.session.hrCount, 0); assert.equal(p.hr, null);
    oldReady(); assert.equal(p.session.hrCount, 0);
    now++; h.emit(146); assert.equal(p.hrSource, 'strap'); assert.equal(p.session.hrCount, 1);
    p.tick(); assert.equal(p.dynamic.stats.value.startsWith('Strap 146'), true);
    assert.deepEqual(p.session.traceHrSources, ['strap']);
    assert.equal(p.session.trace[0][1], 146);
    const saved = JSON.stringify(p.session);
    assert.equal(saved.includes('123456abcdef'), false); assert.equal(saved.includes('Private strap'), false);
    now += 5001; p.tick();
    assert.equal(p.hrSource, null); assert.equal(p.dynamic.stats.value.includes('146'), false);
    assert.ok(p.dynamic.stats.value.includes('0 climbs'));
    p.onDestroy(); now += 1000;
  }
});

test('configured source labels distinguish fresh readings from stale statuses, with watch-only labels preserved', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const h = strapDevice({ selection: { address: '123456abcdef', name: 'Private strap', only: false } }); const p = h.p;
  click(p, 'Indoor'); click(p, 'Signals'); h.wrist(89);
  assert.equal(p.dynamic.readyHR.value, 'HR · Watch 89');
  for (const status of ['Watch', 'Strap', 'Stopped']) {
    p.heart.status = status; now += 5001; p.updateReady();
    assert.equal(p.dynamic.readyHR.value, 'HR · Waiting');
  }
  p.heart.status = 'No contact'; p.updateReady(); assert.equal(p.dynamic.readyHR.value, 'HR · No contact');
  p.back(); assert.equal(p.readyToken, null); assert.ok(h.events.includes('heart stop'));
  const count = h.events.length; now++; p.tick();
  assert.equal(h.connections.length, 1); assert.equal(h.events.length, count + 2);
  p.onDestroy();
  const watch = strapDevice({ selection: null }); click(watch.p, 'Indoor'); click(watch.p, 'Begin session'); watch.wrist(89); watch.p.tick();
  assert.equal(watch.connections.length, 0); assert.equal(watch.p.hrSource, 'watch');
  assert.ok(watch.p.dynamic.stats.value.startsWith('89 bpm'));
  assert.deepEqual(watch.p.session.traceHrSources, ['watch']); watch.p.onDestroy();
});

test('tracking/recovery/resume handoffs keep one strap connection in every mode and variant', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['Indoor', 'Outdoor', 'Bouldering', 'Hangboard']) for (const extension of [false, true]) {
    const h = strapDevice({ extension }); const p = h.p;
    click(p, mode); click(p, 'Begin session'); h.emit(150);
    const count = p.session.hrCount; const active = p.hrListener;
    now++; p.pauseTracking(); p.persist(); p.show('live');
    assert.equal(p.hrSource, null); assert.equal(h.connections.length, 1);
    if (mode !== 'Hangboard') assert.ok(p.dynamic.stats.value.startsWith('— bpm'));
    else assert.equal(p.dynamic.hangHR.value.includes('Waiting'), false);
    p.openRecovery(p.session, 'live');
    assert.doesNotMatch(p.dynamic.recoveryState.value, /Strap|Watch/);
    active(); assert.equal(p.session.hrCount, count);
    now += 1000; h.emit(130); p.openRecovery(p.session, 'live');
    assert.match(p.dynamic.recoveryState.value, /Strap/);
    assert.equal(p.dynamic.recoveryStart.value, 'Start 150 bpm');
    assert.equal(p.dynamic.recoveryNow.value, 'Now 130 bpm');
    assert.equal(p.session.hrCount, count);
    now += 5001; p.updateRecoveryView(now);
    assert.doesNotMatch(p.dynamic.recoveryState.value, /Strap|Watch/);
    assert.equal(p.dynamic.recoveryNow.value, 'Now — bpm');
    const oldRecovery = p.recoveryState.listener;
    p.resumeTracking(); p.show('live'); oldRecovery();
    assert.equal(h.connections.length, 1); assert.equal(p.hr, null);
    h.emit(140); assert.equal(p.hrSource, 'strap'); assert.equal(p.session.hrCount, count + 1);
    p.onPause(); assert.ok(h.events.includes('strap stop')); assert.equal(p.hrSource, null);
    const hrCount = p.session.hrCount; h.emit(160); p.tick(); assert.equal(p.session.hrCount, hrCount);
    p.onResume();
    if (mode === 'Hangboard') {
      assert.equal(p.session.phase, 'paused'); assert.equal(h.connections.length, 1);
      p.resumeTracking(); p.show('live');
    }
    assert.equal(h.connections.length, 2); assert.equal(p.hr, null);
    h.emit(125); p.tick();
    assert.match(mode === 'Hangboard' ? p.dynamic.hangHR.value : p.dynamic.stats.value, /Strap 125/);
    p.onDestroy(); const after = p.session.hrCount; h.emit(170); assert.equal(p.session.hrCount, after);
    now += 1000;
  }
});

test('background forces HR cleanup and passes strict selection without sending identities', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const only of [false, true]) {
    let strict, callback;
    const h = strapDevice({ selection: { address: '123456abcdef', name: 'Private strap', only },
      background: { start(session, done, noHr) { strict = noHr; callback = done; assert.equal(JSON.stringify(session).includes('123456abcdef'), false); }, stop() {}, exit() {} }
    });
    const p = h.p; click(p, 'Outdoor'); click(p, 'Begin session'); h.emit(145);
    p.show('background');
    assert.ok(p.widgets.some(w => w.spec.text === (only ? 'Altitude only · no strap HR' : 'Watch HR + altitude only')));
    click(p, 'Start background'); assert.equal(strict, only);
    assert.equal(p.trackingToken, null); assert.equal(p.hrSource, null); assert.ok(h.events.includes('strap stop'));
    const connections = h.connections.length; now++; p.tick(); assert.equal(h.connections.length, connections);
    callback(false, 'Denied'); assert.equal(p.backgroundRequest, null); assert.equal(h.connections.length, connections + 1);
    p.onDestroy();
  }
});

test('strap battery and paused standalone exit release ownership and ignore late manager results', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) for (const leave of ['blur', 'destroy']) {
    const h = strapDevice({ extension }); const p = h.p;
    click(p, 'More'); click(p, 'HR straps');
    const row = p.widgets.find(w => w.type === 'button' && w.spec.text.endsWith(' · cdef'));
    assert.ok(row); row.spec.click_func(); click(p, 'Battery');
    assert.equal(h.events.at(-1), 'battery'); const late = h.controller.onEnd;
    if (leave === 'blur') p.onPause(); else p.onDestroy();
    assert.equal(p.strapRequest, null); assert.equal(p.strapManagerActive, false);
    assert.ok(h.events.includes('strap stop'));
    const notice = p.strapNotice; late('Battery 75%'); assert.equal(p.strapNotice, notice);
    assert.equal(p.session, null);
  }
  let exits = 0;
  const h = strapDevice({ exit() { exits++; return false; } }); const p = h.p;
  click(p, 'Outdoor'); click(p, 'Begin session'); h.emit(145);
  now++; p.pauseTracking(); p.persist(); p.show('breaks'); p.takeBreak();
  p.confirmBreakExit(); assert.equal(exits, 1);
  assert.equal(p.session.phase, 'paused'); assert.ok(h.events.includes('strap stop'));
  assert.equal(p.recoveryState, null); assert.equal(p.hrSource, null);
  p.onDestroy();
});

test('real cached calendar offers today in both variants and all three modes, with explicit Use and Back', t => {
  t.mock.method(Date, 'now', () => 1000);
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    const cache = calendarCache(mode), { p, requests } = calendarDevice(mode, extension, cache);
    assert.equal(p.setup.mode, mode); assert.equal(p.session, null); assert.equal(p.foreground(), true);
    assert.equal(p.view, 'schedule'); assert.equal(p.scheduleIndex, 2); assert.equal(p.scheduleContext.prompt, true);
    assert.ok(p.widgets.some(w => w.spec.text === 'Today training'));
    assert.equal(requests.length, 0); assert.equal(p.checkpoints.length, 0); assert.equal(p.writes.length, 0);
    if (mode === 'Hangboard') assert.equal(p.setup.plan.exercises[0].climbSeconds, 10);
    else assert.equal(p.setup.plan, undefined);
    const staleUse = p.widgets.find(w => w.spec.text === 'Use').spec.click_func;
    p.back(); assert.equal(p.view, mode === 'Hangboard' ? 'hangSetup' : 'setup'); assert.equal(p.scheduleContext, null);
    staleUse(); assert.equal(p.view, mode === 'Hangboard' ? 'hangSetup' : 'setup');
    click(p, mode === 'Hangboard' ? 'Preview' : 'Workout'); click(p, 'Calendar');
    assert.equal(p.scheduleContext.origin, 'workout'); assert.equal(p.scheduleContext.prompt, false);
    click(p, 'Use'); assert.equal(p.view, 'workout'); assert.equal(p.session, null);
    assert.deepEqual(p.setup.plan, validatePlan(calendarPlan(mode))); assert.equal(p.scheduleContext, null);
    assert.equal(requests.length, 0); assert.equal(p.checkpoints.length, 0); assert.equal(p.writes.length, 0);
    assert.deepEqual(JSON.parse(p.records.get('climb-schedule')), cache);
    p.onDestroy();
  }
});

test('real calendar does not offer open/rest/incompatible/expired days or Outdoor/active sessions', t => {
  t.mock.method(Date, 'now', () => 1000);
  for (const extension of [false, true]) {
    for (const day of [null, { name: 'Rest day' }, { name: 'Hang only', plan: hangPlan() }]) {
      const cache = calendarCache('Boulder'); cache.days[2] = day;
      const { p, requests } = calendarDevice('Boulder', extension, cache);
      assert.equal(p.view, 'setup'); assert.equal(p.scheduleContext, undefined); assert.equal(requests.length, 0);
      p.onDestroy();
    }
    const cache = calendarCache('Boulder'); cache.start = shiftDay(localDate(), -14);
    const expired = calendarDevice('Boulder', extension, cache).p;
    assert.equal(expired.view, 'setup'); expired.onDestroy();
    const outdoor = calendarDevice('Outdoor', extension, calendarCache('Indoor')).p;
    assert.equal(outdoor.view, 'setup'); assert.equal(outdoor.offerSchedule(), false); outdoor.onDestroy();
    const active = recoveryDevice('Indoor', extension).p;
    active.records.set('climb-schedule', JSON.stringify(calendarCache('Indoor')));
    assert.equal(active.offerSchedule(), false); active.openSchedule(); assert.equal(active.view, 'live'); active.onDestroy();
  }
});

test('real calendar focus round trips restore the origin and invalidate prompt actions and pending sync', async t => {
  t.mock.method(Date, 'now', () => 1000);
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Boulder', 'Hangboard']) for (const preview of [false, true]) for (const syncing of [false, true]) {
    let reply;
    const cache = calendarCache(mode), original = JSON.stringify(cache);
    const { p, requests } = calendarDevice(mode, extension, cache, { request(data) {
      assert.equal(data.method, 'climbSchedule'); return new Promise(resolve => { reply = resolve; });
    } });
    if (preview) {
      p.back(); click(p, mode === 'Hangboard' ? 'Preview' : 'Workout'); click(p, 'Calendar');
    }
    const origin = preview ? 'workout' : mode === 'Hangboard' ? 'hangSetup' : 'setup';
    const staleUse = p.widgets.find(w => w.spec.text === 'Use').spec.click_func;
    if (syncing) { click(p, 'More'); click(p, 'Sync phone'); assert.ok(p.scheduleRequest); }
    p.onPause(); assert.equal(p.scheduleContext, null); assert.equal(p.scheduleRequest, null);
    staleUse(); assert.equal(p.session, null);
    p.onResume(); assert.equal(p.view, origin); assert.equal(p.scheduleResumeView, null);
    assert.ok(p.widgets.some(w => w.type === 'button' && w.spec.text === (preview ? 'Calendar' : 'Begin session')));
    staleUse(); assert.equal(p.view, origin);
    if (!preview) click(p, mode === 'Hangboard' ? 'Preview' : 'Workout');
    click(p, 'Calendar');
    const context = p.scheduleContext;
    if (syncing) {
      const replacement = validateSchedule({ start: localDate(), days: Array(14).fill(null) });
      reply({ schedule: replacement }); await flushPromises();
    }
    assert.equal(p.scheduleContext, context); assert.equal(p.records.get('climb-schedule'), original);
    staleUse(); assert.equal(p.view, 'schedule');
    click(p, 'Use'); assert.equal(p.view, 'workout'); assert.deepEqual(p.setup.plan, validatePlan(calendarPlan(mode)));
    assert.equal(requests.length, syncing ? 1 : 0); assert.equal(p.session, null);
    assert.equal(p.writes.length, 0); assert.equal(p.checkpoints.length, 0);
    p.onDestroy();
  }
  const { p } = calendarDevice('Indoor', false, calendarCache('Indoor'));
  p.scheduleContext = null; p.onPause(); p.onResume();
  assert.equal(p.view, 'home'); assert.ok(p.widgets.some(w => w.spec.text === 'Indoor')); p.onDestroy();
});

test('real Calendar Use wins over a pending phone workout after returning to the same preview', async t => {
  t.mock.method(Date, 'now', () => 1000);
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    let reply;
    const { p, requests } = calendarDevice(mode, extension, calendarCache(mode), { request(data) {
      assert.equal(data.method, 'climbPlan'); return new Promise(resolve => { reply = resolve; });
    } });
    p.back(); click(p, mode === 'Hangboard' ? 'Preview' : 'Workout');
    const setup = p.setup;
    click(p, mode === 'Hangboard' ? 'Phone today' : 'Load workout'); assert.equal(p.loadingPlan, true);
    click(p, 'Calendar'); assert.equal(p.planRequest, null); assert.equal(p.loadingPlan, false);
    click(p, 'Use'); assert.equal(p.view, 'workout'); assert.equal(p.setup, setup);
    const selected = JSON.stringify(p.setup.plan);
    const stale = mode === 'Hangboard' ? hangPlan({ name: 'Slow phone result', climbSeconds: 30 }) : { ...calendarPlan(mode), reps: 9 };
    reply({ plan: stale }); await flushPromises();
    assert.equal(JSON.stringify(p.setup.plan), selected); assert.equal(p.planNotice, 'Workout loaded');
    assert.equal(p.planRequest, null); assert.equal(p.loadingPlan, false); assert.equal(requests.length, 1);
    assert.equal(p.session, null); p.onDestroy();
  }
});

test('Calendar preserves load/library/template controls and fits all pre-start previews without appearing during tracking', t => {
  t.mock.method(Date, 'now', () => 1000);
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    let opens = 0, cancels = 0;
    const workout = () => {}; workout.reset = () => {};
    const p = page({ workout: extension ? workout : null,
      createWidget(type, spec) { return { type, spec, setProperty(_, value) { this.value = value; } }; }, scheduleViews: {
      offerSchedule() { return false; },
      openSchedule() { opens++; this.show('schedule'); }, scheduleView() {}, backSchedule() {}, cancelSchedule() { cancels++; }
    } });
    p.render = p.renderPage; p.build(); click(p, mode === 'Boulder' ? 'Bouldering' : mode);
    assert.equal(p.view, mode === 'Hangboard' ? 'hangSetup' : 'setup');
    click(p, mode === 'Hangboard' ? 'Preview' : 'Workout');
    const labels = p.widgets.filter(w => w.type === 'button').map(w => w.spec.text);
    for (const label of mode === 'Hangboard' ? ['Phone today', 'Library', 'Template', 'Calendar', 'Begin session'] : ['Load workout', 'Library', 'Clear', 'Calendar', 'Back']) assert.ok(labels.includes(label), label);
    const buttons = p.widgets.filter(w => w.type === 'button').map(w => w.spec);
    const calendar = buttons.find(b => b.text === 'Calendar');
    assert.equal(calendar.y, mode === 'Hangboard' ? 393 : 294);
    if (mode !== 'Hangboard') {
      const load = buttons.find(b => b.text === 'Load workout');
      assert.equal(load.w, 150); assert.equal(load.text_size, 22); assert.equal(load.h, 52);
    }
    for (const b of buttons) for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, b.text);
    for (let i = 0; i < buttons.length; i++) for (let j = i + 1; j < buttons.length; j++) {
      const a = buttons[i], b = buttons[j];
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.text}/${b.text}`);
    }
    click(p, 'Calendar'); assert.equal(opens, 1); assert.equal(p.view, 'schedule');
    p.onPause(); assert.equal(cancels, 1);
    p.onDestroy(); assert.equal(cancels, 2);
    const active = recoveryDevice(mode, extension).p;
    active.setup = { mode, discipline: active.session.discipline, plan: active.session.plan };
    active.workoutView();
    assert.equal(active.widgets.some(w => w.spec.text === 'Calendar'), false);
    active.onDestroy();
  }
});

test('Outdoor guide entry points and compact progress preserve live controls in both variants without tick scans', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const opened = []; let scans = 0;
    const { p } = recoveryDevice('Outdoor', extension, {
      guideState(...args) { scans++; return guideState(...args); },
      guideViews: { openGuide(origin, attempt = this.session.current) { opened.push([origin, attempt]); }, guideView() {}, closeGuide() {}, backGuide() {} }
    });
    p.chooseRoute(guidedRoute(31, 'abcdefghijklm🧗 route'), true);
    assert.equal(p.dynamic.plan.value, 'abcdefghijklm🧗… · P1/31');
    assert.equal(p.dynamic.plan.value.includes('\ud83e ·'), false);
    const before = JSON.stringify(p.session); click(p, 'Guide');
    assert.deepEqual(opened.at(-1), ['live', null]); assert.equal(JSON.stringify(p.session), before);
    p.show('pitchControls'); click(p, 'Guide'); assert.deepEqual(opened.at(-1), ['pitchControls', null]);
    p.show('live'); click(p, 'Start climb');
    assert.equal(p.session.current.routeIndex, 1);
    assert.equal(linkPitches(p.session, p.session.current, 2), true); p.persist(true); p.render();
    assert.match(p.dynamic.plan.value, /P1–2\/31$/);
    click(p, 'Guide'); assert.deepEqual(opened.at(-1), ['live', p.session.current]);
    const buttons = p.widgets.filter(w => w.type === 'button' && w.spec.y === 318).map(w => w.spec);
    assert.deepEqual(buttons.map(b => b.text), ['Switch route', 'Guide', 'Options']);
    for (const b of buttons) for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, b.text);
    assert.equal(buttons[0].text_size, 20); assert.equal(buttons[0].w, 125);
    for (let i = 1; i < buttons.length; i++) assert.ok(buttons[i - 1].x + buttons[i - 1].w <= buttons[i].x);
    const calls = scans; now++; p.tick(); now++; p.tick(); assert.equal(scans, calls);
    click(p, 'End climb'); click(p, 'Guide'); assert.deepEqual(opened.at(-1), ['edit', p.attempt()]);
    p.onDestroy();
  }
});

test('live Guide preserves fifteen-character names and truncates longer Unicode names within that limit', t => {
  t.mock.method(Date, 'now', () => 1000);
  for (const extension of [false, true]) {
    const { p } = recoveryDevice('Outdoor', extension);
    for (const [name, label] of [
      ['Granite Lantern', 'Granite Lantern'],
      ['abcdefghijklm🧗x', 'abcdefghijklm🧗x'],
      ['abcdefghijklm🧗xyz', 'abcdefghijklm🧗…'],
      ['abcdefghijklmn🧗tail', 'abcdefghijklmn…']
    ]) {
      p.chooseRoute(guidedRoute(31, name), true);
      assert.equal(p.dynamic.plan.value, `${label} · P1/31`);
      assert.equal(Array.from(label).length, 15);
    }
    p.chooseRoute(guidedRoute(31, 'Granite Lantern'), true); p.startPitch(1000, false);
    assert.equal(linkPitches(p.session, p.session.current, 16), true); p.persist(true); p.render();
    assert.equal(p.dynamic.plan.value, 'Granite Lantern · P1–16/31');
    p.onDestroy();
  }
});

test('grouped direct and rested next pitches use the right grade and preserve explicit setup overrides and recovery', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const { p } = recoveryDevice('Outdoor', extension); const route = guidedRoute();
    p.chooseRoute(route, true); click(p, 'Start climb');
    assert.equal(linkPitches(p.session, p.session.current, 2), true); p.persist(true); p.render();
    const current = p.session.current; now += 1000; click(p, 'Next pitch');
    assert.equal(p.session.attempts[0], current); assert.equal(current.pitchCount, 2);
    assert.equal(p.session.current.startedAt, current.finishedAt); assert.equal(current.unreviewed, true);
    assert.equal(p.session.current.grade, route.pitches[2].grade); assert.equal(p.session.current.routeIndex, 1);
    assert.equal(guideState(p.session).first, 3);
    now++; click(p, 'End climb'); p.show('outdoor');
    assert.ok(p.widgets.some(w => w.spec.text === 'New route'));
    assert.equal(p.session.grade, route.pitches[3].grade);
    p.openEdit(1, 'live');
    assert.equal(linkPitches(p.session, p.attempt(), 4), true); p.persist(true);
    assert.equal(p.session.grade, route.pitches[4].grade);
    p.setup = { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.12a' }; p.saveSetup();
    const recovered = JSON.parse(JSON.stringify(p.storedCurrent())); p.onDestroy();
    const resumed = page({ current: recovered, workout: extension ? Object.assign(() => {}, { reset() {} }) : null,
      createWidget(type, spec) { return { type, spec, setProperty(_, value) { this.value = value; } }; }
    });
    resumed.render = resumed.renderPage; resumed.build(); if (extension) resumed.onResume();
    assert.equal(resumed.nextPitch, true); now++; click(resumed, 'Start climb');
    assert.equal(resumed.session.current.grade, '5.12a'); assert.equal(guideState(resumed.session).first, 5);
    assert.equal(resumed.session.current.routeName, route.name); resumed.onDestroy();
  }
});

test('new selected routes never link to the previous route and completed guides keep their name for manual continuation', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) for (const rested of [false, true]) {
    const { p } = recoveryDevice('Outdoor', extension);
    p.startPitch(now, false); now++; finishAttempt(p.session, now);
    const route = guidedRoute(2); p.chooseRoute(route, true);
    if (rested) { p.show('outdoor'); click(p, 'Next pitch'); click(p, 'Start climb'); }
    else p.continuePitch();
    assert.equal(p.session.current.routeIndex, 2); assert.equal(p.session.current.linkedPitch, false);
    assert.equal(p.session.current.grade, route.pitches[0].grade);
    assert.equal(linkPitches(p.session, p.session.current, 2), true);
    now++; p.continuePitch();
    assert.equal(p.session.current.routeIndex, 2); assert.equal(p.session.current.routeName, route.name);
    assert.equal(p.session.attempts.at(-1).routeName, route.name);
    assert.equal(p.session.current.guidePitches, undefined); assert.equal(guideState(p.session).canLink, false);
    assert.match(p.dynamic.plan.value, /Complete$/);
    p.requestRouteStart(true); assert.equal(p.session.current.routeIndex, 3); assert.equal(p.session.selectedRoute, null);
    p.onDestroy();
  }
});

test('manual pitch edits clear grouped metadata only on changed count; undo restores it and older results have no Guide', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = recoveryDevice('Outdoor'); p.chooseRoute(guidedRoute(), true); p.startPitch(now, false);
  assert.equal(linkPitches(p.session, p.session.current, 2), true); now++; finishAttempt(p.session, now);
  p.openEdit(0, 'live'); const grouped = JSON.parse(JSON.stringify(p.attempt().guidePitches));
  p.field = 3; p.show('fields'); click(p, '+'); assert.equal(p.attempt().pitchCount, 3); assert.equal(p.attempt().guidePitches, undefined);
  p.show('edit'); click(p, 'Undo edits'); assert.equal(p.attempt().pitchCount, 2); assert.deepEqual(p.attempt().guidePitches, grouped);
  p.attempt().pitchCount = 1; p.field = 3; p.show('fields'); click(p, '−'); assert.deepEqual(p.attempt().guidePitches, grouped);
  p.attempt().pitchCount = 2; p.continuePitch(); now++; finishAttempt(p.session, now);
  p.openEdit(0, 'live'); assert.equal(p.widgets.some(w => w.spec.text === 'Guide'), false);
  p.openEdit(1, 'live'); assert.equal(p.widgets.some(w => w.spec.text === 'Guide'), true);
  removeAttempt(p.session, 1); p.continuePitch(); assert.equal(p.session.current.routeIndex, 1);
  p.onDestroy();
});

test('single grade selections retain their name and controls, and guide invalidation returns safe views after focus loss', t => {
  t.mock.method(Date, 'now', () => 1000);
  for (const extension of [false, true]) {
    let closed = 0, backed = 0, rendered = 0;
    const { p } = recoveryDevice('Outdoor', extension, { guideViews: {
      openGuide() {}, closeGuide() { closed++; }, backGuide() { backed++; this.show('live'); }, guideView() { rendered++; }
    } });
    const route = guidedRoute(1, 'A single long route name'); p.chooseRoute(route, true);
    assert.equal(p.dynamic.plan.value, route.name); assert.equal(p.widgets.some(w => w.spec.text === 'Guide'), false);
    p.startPitch(1000, false); assert.equal(p.widgets.some(w => w.spec.text === 'Guide'), false);
    p.show('guide'); assert.equal(rendered, 1); p.back(); assert.equal(backed, 1); assert.equal(p.view, 'live');
    const count = closed; p.show('guide'); p.lockWrist('manual'); assert.ok(closed > count); p.unlock();
    p.show('guide'); p.onPause(); p.onResume(); assert.equal(p.view, 'live');
    p.session = null; p.setup = { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.8' }; p.show('guide'); p.onPause(); p.onResume(); assert.equal(p.view, 'setup');
    p.setup = null; p.show('guide'); p.onPause(); p.onResume(); assert.equal(p.view, 'home');
    p.onDestroy();
  }
});

test('real Guide confirms grouping/reset, keeps rest previews read-only and returns safely in both variants', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const { p } = recoveryDevice('Outdoor', extension); p.chooseRoute(guidedRoute(), true);
    const before = JSON.stringify(p.session);
    click(p, 'Guide'); assert.equal(p.view, 'guide'); assert.equal(p.guideContext.attempt, null);
    const endPitch = () => p.widgets.find(w => w.type === 'button' && w.spec.text.startsWith('P2 ·')).spec.click_func;
    assert.ok(p.widgets.some(w => w.type === 'text' && w.spec.text.startsWith('P2 ·')));
    assert.equal(p.widgets.some(w => w.type === 'button' && w.spec.text.startsWith('P2 ·')), false);
    click(p, 'Next'); click(p, 'Previous');
    assert.equal(p.guideChoice, null); assert.equal(JSON.stringify(p.session), before);
    if (extension) click(p, 'Back'); else p.handleKey('BACK', 'CLICK');
    assert.equal(p.view, 'live'); assert.equal(p.guideContext, null);
    click(p, 'Start climb'); click(p, 'Guide'); endPitch()();
    assert.equal(p.guideChoice.through, 2); assert.equal(p.session.current.pitchCount, 1);
    const staleConfirm = p.widgets.find(w => w.spec.text === 'Confirm').spec.click_func;
    click(p, 'Cancel'); staleConfirm(); assert.equal(p.session.current.pitchCount, 1);
    endPitch()(); click(p, 'Confirm');
    assert.equal(p.view, 'live'); assert.equal(p.guideContext, null);
    assert.equal(p.session.current.pitchCount, 2); assert.equal(p.session.current.grade, '5.10a');
    assert.deepEqual(p.session.current.guidePitches, guidedRoute().pitches.slice(0, 2));
    assert.match(p.dynamic.plan.value, /P1–2\/5$/);
    now += 1000; click(p, 'End climb'); click(p, 'Guide');
    assert.equal(p.guideContext.attempt, p.attempt());
    p.widgets.find(w => w.type === 'button' && w.spec.text.startsWith('P1 ·')).spec.click_func();
    click(p, 'Confirm'); assert.equal(p.view, 'edit'); assert.equal(p.attempt().pitchCount, 1);
    assert.equal(p.attempt().grade, '5.8'); assert.equal(p.attempt().guidePitches, undefined);
    click(p, 'Undo edits'); assert.equal(p.attempt().pitchCount, 2); assert.equal(p.attempt().guidePitches.length, 2);
    click(p, 'Guide'); p.onPause(); assert.equal(p.guideContext, null);
    p.onResume(); assert.equal(p.view, 'live'); assert.equal(p.session.phase, 'rest');
    p.onDestroy(); now += 1000;
  }
});

test('real Guide rejects stale confirm after route replacement and reset drops all guide ownership', t => {
  t.mock.method(Date, 'now', () => 1000);
  const { p } = recoveryDevice('Outdoor'); p.chooseRoute(guidedRoute(), true); p.startPitch(1000, false);
  click(p, 'Guide'); p.widgets.find(w => w.type === 'button' && w.spec.text.startsWith('P2 ·')).spec.click_func();
  const confirm = p.widgets.find(w => w.spec.text === 'Confirm').spec.click_func;
  p.session.selectedRoute = JSON.parse(JSON.stringify(p.session.selectedRoute));
  confirm(); assert.equal(p.session.current.pitchCount, 1);
  p.render(); assert.ok(p.widgets.some(w => w.spec.text === 'Guide no longer available'));
  p.back(); assert.equal(p.view, 'live'); assert.equal(p.guideContext, null);
  click(p, 'Guide'); p.resetSessionState(); assert.equal(p.guideContext, null); assert.equal(p.guideChoice, null);
  confirm(); assert.equal(p.session.current.pitchCount, 1); p.onDestroy();
});

test('End climb Done defaults to the next guided pitch without GPS, including hardware Start and paused recovery', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const { p } = recoveryDevice('Outdoor', extension); const route = guidedRoute(31);
    p.chooseRoute(route, true); click(p, 'Start climb');
    assert.equal(linkPitches(p.session, p.session.current, 16), true); p.persist(true);
    now += 1000; p.show('live'); click(p, 'End climb'); click(p, 'Done');
    assert.equal(p.view, 'live'); assert.equal(p.nextPitch, true); assert.equal(p.session.nextPitch, true);
    assert.equal(p.session.grade, route.pitches[16].grade);
    assert.match(p.dynamic.plan.value, /P17\/31$/);
    assert.ok(p.dynamic.detail.value.includes(route.pitches[16].grade)); assert.match(p.dynamic.detail.value, /next pitch/);
    p.show('outdoor'); assert.ok(p.widgets.some(w => w.spec.text === 'New route')); click(p, 'Back');
    now++; p.pauseTracking(); p.persist();
    const checkpoint = JSON.parse(JSON.stringify(p.storedCurrent())); p.onDestroy();
    const resumed = page({ current: checkpoint, workout: extension ? Object.assign(() => {}, { reset() {} }) : null,
      createWidget(type, spec) { return { type, spec, setProperty(_, value) { this.value = value; } }; }
    });
    resumed.render = resumed.renderPage; resumed.build(); if (extension) resumed.onResume();
    assert.equal(resumed.session.phase, 'paused'); click(resumed, 'Resume');
    assert.match(resumed.dynamic.plan.value, /P17\/31$/); assert.equal(resumed.session.grade, route.pitches[16].grade);
    now += 1000;
    if (extension) click(resumed, 'Start climb'); else assert.equal(resumed.handleKey('SELECT', 'CLICK'), true);
    assert.equal(resumed.session.current.routeIndex, 1); assert.equal(resumed.session.current.linkedPitch, true);
    assert.equal(resumed.session.current.grade, route.pitches[16].grade); assert.equal(guideState(resumed.session).first, 17);
    assert.equal(resumed.session.current.routeName, route.name); resumed.onDestroy(); now += 1000;
  }
});

test('rest grouping/count changes and Undo refresh the suggested pitch, complete removes it, and New route escapes', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const { p } = recoveryDevice('Outdoor', extension); const route = guidedRoute();
    p.chooseRoute(route, true); p.startPitch(now, false); now++; click(p, 'End climb');
    assert.equal(p.session.grade, route.pitches[1].grade);
    p.field = 3; p.show('fields'); click(p, '+');
    assert.equal(p.session.grade, route.pitches[2].grade); assert.equal(p.nextPitch, true);
    p.show('edit'); click(p, 'Undo edits'); assert.equal(p.session.grade, route.pitches[1].grade);
    assert.equal(linkPitches(p.session, p.attempt(), 5), true); p.persist(true); p.show('live');
    assert.equal(p.nextPitch, false); assert.equal(p.session.nextPitch, false);
    assert.match(p.dynamic.plan.value, /Complete$/); assert.equal(p.dynamic.detail.value, 'Guide complete · New route');
    p.openEdit(0, 'live');
    assert.equal(linkPitches(p.session, p.attempt(), 1), true); p.persist(true); p.show('live');
    assert.equal(p.nextPitch, true); assert.equal(p.session.grade, route.pitches[1].grade);
    p.show('outdoor'); click(p, 'New route');
    assert.equal(p.nextPitch, false); assert.equal(p.session.selectedRoute, null);
    now++; click(p, 'Start climb'); assert.equal(p.session.current.routeIndex, 2); assert.equal(p.session.current.linkedPitch, false);
    assert.equal(p.session.attempts[0].routeName, route.name); p.onDestroy();
  }
});

test('next-pitch defaults preserve explicit setup changes made during climbing or rest, while single/unguided end stays manual', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const changeDuring of ['climb', 'rest', 'direct']) {
    const { p } = recoveryDevice('Outdoor'); p.chooseRoute(guidedRoute(), true); p.startPitch(now, false);
    if (changeDuring === 'rest') { now++; click(p, 'End climb'); }
    p.setup = { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.12a' }; p.saveSetup();
    if (changeDuring === 'climb') { now++; click(p, 'End climb'); }
    if (changeDuring === 'direct') {
      p.continuePitch(); assert.equal(p.session.current.grade, '5.12a'); assert.equal(p.session.current.routeIndex, 1);
      p.onDestroy(); continue;
    }
    p.show('live'); assert.equal(p.session.grade, '5.12a'); assert.equal(p.nextPitch, true);
    click(p, 'Start climb'); assert.equal(p.session.current.grade, '5.12a'); assert.equal(p.session.current.routeIndex, 1);
    p.onDestroy();
  }
  for (const single of [false, true]) {
    const { p } = recoveryDevice('Outdoor'); if (single) p.chooseRoute(guidedRoute(1), true);
    p.startPitch(now, false); now++; click(p, 'End climb'); click(p, 'Done');
    assert.equal(p.nextPitch, false); assert.equal(p.widgets.some(w => w.spec.text === 'Guide'), false);
    assert.equal(p.session.attempts.length, 1); p.onDestroy();
  }
});

test('past-guide Outdoor Next pitch explicitly arms manual continuation without inventing a suggested grade', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = recoveryDevice('Outdoor'); const route = guidedRoute(2);
  p.chooseRoute(route, true); p.startPitch(now, false);
  assert.equal(linkPitches(p.session, p.session.current, 2), true); now++; click(p, 'End climb'); click(p, 'Done');
  const grade = p.session.grade;
  assert.equal(p.nextPitch, false); p.show('outdoor'); click(p, 'Next pitch');
  assert.equal(p.nextPitch, true); assert.equal(p.session.grade, grade);
  assert.equal(p.dynamic.detail.value, `Manual next · ${grade}`);
  click(p, 'Start climb'); assert.equal(p.session.current.routeIndex, 1);
  assert.equal(p.session.current.routeName, route.name); assert.equal(p.session.current.grade, grade);
  assert.equal(guideState(p.session).canLink, false); p.onDestroy();
});

test('standalone keys navigate Home setup live Options and result through real guarded buttons', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const h = inputDevice(); const p = h.p;
  assert.equal(h.key('HOME'), false); assert.equal(p.view, 'home');
  h.key('DOWN'); assert.equal(focusedButton(p).spec.text, 'Indoor');
  h.key('HOME'); assert.equal(p.view, 'setup'); assert.equal(p.buttonFocus.active(), false);
  focusLabel(h, '+'); const before = gradeIndex(p.setup.system, p.setup.grade);
  h.key('SELECT'); assert.equal(focusedButton(p).spec.text, '+');
  h.key('SELECT'); assert.equal(gradeIndex(p.setup.system, p.setup.grade), before + 2);
  focusLabel(h, 'Begin session'); h.key('SELECT'); assert.equal(p.view, 'live'); assert.equal(p.session.phase, 'rest');
  h.key('SELECT'); assert.equal(p.session.phase, 'climb');
  assert.equal(h.key('HOME'), false); assert.equal(p.session.phase, 'climb');
  focusLabel(h, 'Options'); h.key('HOME'); assert.equal(p.view, 'menu');
  focusLabel(h, 'Back'); h.key('SELECT'); assert.equal(p.view, 'live');
  now += 1000; focusLabel(h, 'End climb'); h.key('SELECT'); assert.equal(p.view, 'edit');
  focusLabel(h, '−'); const grade = p.attempt().grade;
  h.key('SELECT'); assert.notEqual(p.attempt().grade, grade); assert.equal(focusedButton(p).spec.text, '−');
  focusLabel(h, 'Attempt'); h.key('SELECT'); assert.equal(p.view, 'style');
  focusLabel(h, 'Flash'); h.key('HOME'); assert.equal(p.view, 'edit'); assert.equal(p.attempt().style, 'Flash');
  focusLabel(h, 'Done'); h.key('SELECT'); assert.equal(p.view, 'live');
  assert.equal(getTotals(p.session, now).sends, 1); assert.equal(p.buttonFocus.active(), false);
  p.onDestroy();
});

test('focus cancels on touch and BACK/SHORTCUT before session shortcuts, with lock and failed-paint priority', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const h = inputDevice(); const p = h.p; click(p, 'Outdoor'); click(p, 'Begin session');
  p.session.backOther = 'Climb'; p.activityProfile = { shortcut: 'Off' };
  h.key('DOWN'); assert.equal(p.buttonFocus.active(), true);
  h.key('BACK'); assert.equal(p.buttonFocus.active(), false); assert.equal(p.session.phase, 'rest');
  h.key('BACK'); assert.equal(p.session.phase, 'climb');
  focusLabel(h, 'Options'); h.key('SHORTCUT'); assert.equal(p.buttonFocus.active(), false); assert.equal(p.view, 'live');
  focusLabel(h, 'Options'); click(p, 'Options'); assert.equal(p.view, 'menu'); assert.equal(p.buttonFocus.active(), false);
  p.show('live'); focusLabel(h, 'Options');
  const failed = focusedButton(p); failed.failPaint = true;
  assert.equal(h.key('SELECT'), true); assert.equal(p.view, 'live'); assert.equal(p.session.phase, 'climb');
  assert.equal(p.buttonFocus.active(), false);
  failed.failPaint = false; focusLabel(h, 'Options'); p.lockWrist('manual');
  assert.equal(p.buttonFocus.active(), false); h.key('DOWN'); assert.equal(p.locked, true);
  assert.equal(h.crown(-1), false); h.key('BACK'); assert.equal(p.locked, false);
  h.key('DOWN'); assert.equal(p.buttonFocus.active(), true);
  const stale = focusedButton(p).spec.click_func;
  p.onPause(); assert.equal(p.buttonFocus.active(), false);
  const view = p.view; stale(); assert.equal(h.key('SELECT'), false); assert.equal(h.crown(-1), false); assert.equal(p.view, view);
  p.onResume(); assert.equal(p.buttonFocus.active(), false); p.onDestroy();
});

test('crown signs and 90ms debounce move focus, Data cycles, and stale registrations cannot survive rebuild or destruction', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const h = inputDevice({ failOff: true }); const p = h.p;
  h.crown(1); assert.equal(focusedButton(p).spec.text, 'More');
  now += 20; h.crown(-1); assert.equal(focusedButton(p).spec.text, 'More');
  now += 71; h.crown(-1); assert.equal(focusedButton(p).spec.text, 'Indoor');
  h.key('SELECT'); assert.equal(p.view, 'setup');
  const oldKey = h.keys[0], oldCrown = h.crowns[0]; p.build();
  assert.equal(h.calls.offKey, 1); assert.equal(h.calls.offCrown, 1);
  oldKey('DOWN', 'CLICK'); oldCrown('HOME', -1); assert.equal(p.buttonFocus.active(), false);
  click(p, 'Indoor'); click(p, 'Begin session'); h.key('UP'); assert.equal(p.view, 'data');
  const moves = []; p.moveData = delta => moves.push(delta);
  now += 91; h.crown(5); now += 91; h.crown(-5); h.key('UP'); h.key('DOWN');
  assert.deepEqual(moves, [-1, 1, -1, 1]); assert.equal(p.buttonFocus.active(), false);
  const currentKey = h.keys.at(-1), currentCrown = h.crowns.at(-1);
  p.onDestroy(); assert.equal(h.calls.offKey, 2); assert.equal(h.calls.offCrown, 2);
  assert.equal(currentKey('DOWN', 'CLICK'), false); assert.equal(currentCrown('HOME', -1), false);
  p.onDestroy(); assert.equal(h.calls.offKey, 2); assert.equal(h.calls.offCrown, 2);
});

test('SHORTCUT leaves Data through the same origin-aware return as BACK on crown devices', () => {
  const h = inputDevice(); const p = h.p; click(p, 'Indoor'); click(p, 'Begin session');
  p.activityProfile = validateActivity({ shortcut: 'Music' });
  for (const origin of ['live', 'menu']) {
    p.show(origin); p.openData(origin); assert.equal(p.view, 'data');
    assert.equal(h.key('SHORTCUT', 'RELEASE'), false); assert.equal(p.view, 'data');
    assert.equal(h.key('SHORTCUT'), true); assert.equal(p.view, origin);
    assert.equal(p.session.phase, 'rest');
  }
  p.onDestroy();
});

test('focused press surfaces actual action errors and raw lock buttons reject stale or lost-focus taps', () => {
  const h = inputDevice(); const p = h.p;
  p.buttonFocus.reset(); p.widgets = [];
  p.button('Fail action', 200, () => { throw Error('Actual action failure'); });
  h.key('DOWN'); assert.throws(() => h.key('SELECT'), /Actual action failure/);
  assert.equal(p.buttonFocus.active(), false);
  assert.throws(() => click(p, 'Fail action'), /Actual action failure/);
  p.show('home'); click(p, 'Indoor'); click(p, 'Begin session'); p.lockWrist('auto');
  assert.equal(p.buttonFocus.move(1), false);
  const staleUnlock = p.widgets.find(w => w.spec.text === 'Unlock').spec.click_func;
  const staleConfirm = p.widgets.find(w => w.spec.text === 'Confirm').spec.click_func;
  p.render(); staleUnlock(); staleConfirm();
  assert.equal(p.touchUnlockAt, null); assert.equal(p.locked, true);
  const currentUnlock = p.widgets.find(w => w.spec.text === 'Unlock').spec.click_func;
  const currentConfirm = p.widgets.find(w => w.spec.text === 'Confirm').spec.click_func;
  p.onPause(); currentUnlock(); currentConfirm();
  assert.equal(p.touchUnlockAt, null); assert.equal(p.locked, true);
  p.onResume(); currentUnlock(); currentConfirm(); assert.equal(p.locked, true);
  click(p, 'Unlock'); click(p, 'Confirm'); assert.equal(p.locked, false);
  p.onDestroy();
});

test('Workout is touch-only and unavailable input registration leaves standalone touch usable', () => {
  const h = inputDevice({ extension: true }); const p = h.p;
  assert.equal(p.buttonFocus, null); assert.equal(h.keys.length, 0); assert.equal(h.crowns.length, 0);
  assert.equal(p.handleKey('DOWN', 'CLICK'), false); assert.equal(p.handleCrown('HOME', -1), false);
  click(p, 'Indoor'); click(p, 'Begin session'); assert.equal(p.session.mode, 'Indoor');
  p.onDestroy(); assert.equal(h.calls.offKey, 0); assert.equal(h.calls.offCrown, 0);
  const plain = inputDevice({ failKey: true, failCrown: true });
  click(plain.p, 'Indoor'); assert.equal(plain.p.view, 'setup'); plain.p.onDestroy();
});

test('shared BACK actions keep Record pitch and add Edit last, Pin tools and Off without changing current', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const phase of ['rest', 'climb']) {
    const h = inputDevice(); const p = h.p; click(p, 'Outdoor'); click(p, 'Begin session');
    p.session.backOther = 'Edit last'; h.key('BACK'); assert.equal(p.view, 'live'); assert.equal(p.session.attempts.length, 0);
    p.startPitch(now, false); now++; finishAttempt(p.session, now); const last = p.session.attempts[0];
    if (phase === 'climb') p.startPitch(now, true);
    const current = p.session.current;
    Object.assign(p.session, { backClimb: 'Edit last', backOther: 'Edit last' }); p.show('live');
    h.key('BACK'); assert.equal(p.view, 'edit'); assert.equal(p.attempt(), last);
    assert.equal(p.session.current, current); assert.equal(p.session.phase, phase); assert.equal(p.session.attempts.length, 1);
    p.back(); assert.equal(p.view, 'live');
    Object.assign(p.session, { backClimb: 'Pin tools', backOther: 'Pin tools' }); h.key('BACK');
    assert.equal(p.view, 'pinTools'); assert.equal(p.gpsEnabled, false); assert.equal(p.session.current, current);
    p.show('live'); Object.assign(p.session, { backClimb: 'Off', backOther: 'Off' }); assert.equal(h.key('BACK'), true); assert.equal(p.view, 'live');
    Object.assign(p.session, { backClimb: 'Normal', backOther: 'Normal' }); assert.equal(h.key('BACK'), false);
    p.shortcutTarget = p.session; p.shortcutReturn = 'controls'; p.show('shortcuts');
    const initial = p.session.backClimb; click(p, 'Climb: ' + initial);
    assert.equal(p.session.backClimb, backActions[(backActions.indexOf(initial) + 1) % backActions.length]);
    p.onDestroy();
  }
});

test('real control profiles seed only relevant future-session settings in standalone and Workout', () => {
  const controls = { auto: false, autoLock: true, autoPitchFinish: false, leadFalls: true,
    startPhase: 'approach', backClimb: 'Edit last', backOther: 'Off' };
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const h = inputDevice({ extension }); const p = h.p;
    const profile = validateActivity({ controls });
    p.records.set(activityKey(mode), JSON.stringify(profile));
    click(p, mode === 'Boulder' ? 'Bouldering' : mode);
    const expected = mode === 'Outdoor' ? { autoPitchFinish: false, leadFalls: true, startPhase: 'approach',
      ...(extension ? {} : { autoLock: true, backClimb: 'Edit last', backOther: 'Off' }) } :
      { auto: false, ...(mode === 'Indoor' ? { leadFalls: true } : {}), ...(extension ? {} : { autoLock: true }) };
    assert.deepEqual(controlDefaults(mode, p.setup, extension), expected);
    for (const key of Object.keys(controls)) if (!(key in expected)) assert.equal(p.setup[key], undefined, `${mode} ${key}`);
    assert.equal(p.gpsEnabled, false); assert.equal(p.livePhone, false);
    click(p, 'Begin session');
    for (const [key, value] of Object.entries(expected)) assert.equal(p.session[key], value);
    if (extension) for (const key of ['autoLock', 'backClimb', 'backOther']) assert.equal(p.session[key], undefined);
    assert.equal(p.gpsEnabled, false); assert.equal(p.livePhone, false);
    assert.deepEqual(JSON.parse(p.records.get(activityKey(mode))), profile);
    p.onDestroy();
  }
});

test('Defaults navigation and real save/clear affect future starts while active control choices remain unchanged', () => {
  const h = inputDevice(); const p = h.p;
  click(p, 'Outdoor'); p.setup.autoLock = true; p.setup.leadFalls = false; p.setup.backOther = 'Edit last';
  click(p, 'Display'); focusLabel(h, 'Defaults'); h.key('SELECT'); assert.equal(p.view, 'defaults');
  focusLabel(h, 'Save defaults'); h.key('SELECT');
  const saved = JSON.parse(p.records.get(activityKey('Outdoor')));
  assert.deepEqual(saved.controls, { autoLock: true, leadFalls: false, backOther: 'Edit last' });
  h.key('BACK'); assert.equal(p.view, 'display'); click(p, 'Back'); assert.equal(p.view, 'setup');
  click(p, 'Begin session');
  const active = controlDefaults('Outdoor', p.session);
  p.setup = { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.9', autoLock: false };
  p.seedControls(); assert.equal(p.setup.autoLock, false);
  p.openDisplay(); click(p, 'Defaults'); click(p, 'Clear defaults');
  assert.deepEqual(controlDefaults('Outdoor', p.session), active);
  assert.equal(JSON.parse(p.records.get(activityKey('Outdoor'))).controls, undefined);
  h.key('BACK'); assert.equal(p.view, 'display');
  p.onDestroy();
});

test('Next and Previous keep focus only for same-view repeats; raw buttons without an action are skipped', () => {
  const h = inputDevice(); const p = h.p; click(p, 'Outdoor'); click(p, 'Begin session');
  p.chooseRoute(guidedRoute(8), true); click(p, 'Guide'); focusLabel(h, 'Next');
  h.key('SELECT'); assert.equal(p.guidePage, 1); assert.equal(focusedButton(p).spec.text, 'Next');
  h.key('SELECT'); assert.equal(p.guidePage, 2); assert.equal(focusedButton(p).spec.text, 'Next');
  focusLabel(h, 'Previous'); h.key('HOME'); assert.equal(p.guidePage, 1); assert.equal(focusedButton(p).spec.text, 'Previous');
  p.show('live'); assert.equal(p.buttonFocus.active(), false);
  p.buttonFocus.reset(); p.widgets = [];
  p.add('button', { x: 80, y: 100, w: 150, h: 52, text: 'Unavailable' });
  p.button('Only action', 200, () => {});
  h.key('DOWN'); assert.equal(focusedButton(p).spec.text, 'Only action');
  h.key('UP'); assert.equal(focusedButton(p).spec.text, 'Only action'); assert.equal(p.view, 'live');
  p.onDestroy();
});

test('Hangboard retains unfocused SELECT pause/resume and focused control actions in standalone', () => {
  const h = inputDevice(); const p = h.p; click(p, 'Hangboard'); click(p, 'Begin session');
  h.key('SELECT'); assert.equal(p.session.phase, 'paused');
  h.key('SELECT'); assert.equal(p.session.phase, 'rest');
  focusLabel(h, 'Options'); h.key('HOME'); assert.equal(p.view, 'hangControls');
  focusLabel(h, 'Back'); h.key('SELECT'); assert.equal(p.view, 'live');
  assert.equal(p.buttonFocus.active(), false); p.onDestroy();
});

test('saved grade/style/trip pages paginate through real standalone keys and Workout touch within round bounds', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const h = inputDevice({ extension }), p = h.p;
    click(p, mode === 'Boulder' ? 'Bouldering' : mode); click(p, 'Begin session');
    const boulder = mode === 'Boulder', system = boulder ? 'V' : 'YDS';
    const discipline = boulder ? 'boulder' : mode === 'Outdoor' ? 'rock' : 'lead';
    const grades = boulder ? ['V3', 'V3', 'V0', 'V1', 'V2', 'V5', null] : ['5.10a/b', '5.10a/b', '5.8', '5.9', '5.10a', '5.11a', null];
    const results = ['Attempt', 'Flash', 'Onsight', 'Redpoint', 'Repeat', 'Attempt', 'Attempt'];
    grades.forEach((grade, index) => {
      now += 1000; startAttempt(p.session, now, { discipline, system, grade, pitchCount: index === 1 ? 4 : 1 });
      if (index === 1) p.session.current.guidePitches = Array.from({ length: 4 }, () => ({ discipline, system, grade }));
      now += 1000; finishAttempt(p.session, now, { style: results[index] });
    });
    if (mode === 'Outdoor') p.session.phaseStats = { rest: { altCount: 2, gainM: 3, lossM: 1, gpsCount: 2, distanceM: 30 } };
    p.show('finish'); click(p, 'Save & finish');
    if (extension) click(p, 'Stats'); else { focusLabel(h, 'Stats'); h.key('HOME'); }
    assert.equal(p.view, 'historyStats'); assert.equal(p.historyStatsPage, 0);
    const seen = new Set(), gradeRows = [], styleRows = [], tripRows = [];
    for (let limit = 0; limit < 40; limit++) {
      const heading = p.widgets.find(w => w.type === 'text' && w.spec.y === 83).spec.text;
      assert.equal(seen.has(heading), false); seen.add(heading);
      const body = p.widgets.filter(w => w.type === 'text' && w.spec.y >= 116 && w.spec.y < 330).map(w => w.spec.text);
      if (heading.startsWith('Sends by grade')) gradeRows.push(...body);
      assert.doesNotMatch(heading, /^(Sent grades|Grade attempts\/sends)/);
      if (heading.startsWith('Style counts')) styleRows.push(...body);
      if (heading.startsWith('Outdoor trip')) tripRows.push(...body);
      const boxes = p.widgets.filter(w => ['text', 'button'].includes(w.type)).map(w => w.spec);
      for (const b of boxes.filter(b => b.click_func)) for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, b.text);
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.text}/${b.text}`);
      }
      if (extension) click(p, 'Next'); else { focusLabel(h, 'Next'); h.key('SELECT'); }
      if (p.historyStatsPage === 0) break;
      assert.ok(limit < 39, 'Stats paging wraps');
    }
    assert.equal(gradeRows.length, 6); assert.ok(gradeRows.includes(`${grades[0]}${boulder ? '' : ' ' + system} · 1 of 2 sent`));
    assert.ok(gradeRows.includes(`Ungraded ${system} · 0 of 1 sent`));
    assert.deepEqual(styleRows, ['Onsight: 1', 'Flash: 1', 'Redpoint: 1', 'Repeat: 1', 'Attempt: 3']);
    assert.deepEqual(tripRows, mode === 'Outdoor' ? ['GPS distance: 30 m', 'Total gain: 3 m', 'Total loss: 1 m', 'All phases · measured only'] : []);
    p.onDestroy(); now += 1000;
  }
});

test('real places/Track/Compass work from setup through a session in both apps without sharing the target', t => {
  let now=1000;
  t.mock.method(Date,'now',()=>now);
  for(const extension of [false,true])for(const mode of ['Outdoor','Boulder']) {
    const h=inputDevice({extension,realMaps:true}),p=h.p,requests=[];
    const checkButtons=()=>{
      const buttons=p.widgets.filter(w=>w.type==='button').map(w=>w.spec);
      for(const b of buttons)for(const x of [b.x,b.x+b.w])for(const y of [b.y,b.y+b.h])assert.ok((x-240)**2+(y-240)**2<=240**2,b.text);
      for(let i=0;i<buttons.length;i++)for(let j=i+1;j<buttons.length;j++){
        const a=buttons[i],b=buttons[j];assert.ok(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y,`${a.text}/${b.text}`);
      }
    };
    p.request=async data=>{requests.push(data);return {ok:true};};
    const area=validateArea({name:'Saved area',source:'Test pack',routes:[outdoorRoute('Climbing route')],approach:[[-122.4,37.7],[-122.399,37.701]],lines:[],osm:true,
      places:[{kind:'Crag',name:'Granite crag',point:{lat:37.701,lon:-122.4}}, {kind:'Water',name:'Creek spring',point:{lat:37.702,lon:-122.4}}]});
    p.records.set('climb-area',JSON.stringify(area));click(p,mode==='Boulder'?'Bouldering':mode);click(p,'Controls');click(p,'Maps');
    checkButtons();
    if(extension)click(p,'Search crags');else{focusLabel(h,'Search crags');h.key('SELECT');}
    assert.equal(p.view,'places');checkButtons();click(p,'Crags');checkButtons();click(p,'Granite crag');checkButtons();click(p,'Set target');checkButtons();
    const target=p.mapTarget;
    assert.equal(p.view,'map');assert.equal(p.mapMode,'track');assert.equal(p.session,null);assert.equal(p.placesPicker,null);
    assert.deepEqual(target,area.places[0]);assert.notEqual(target.point,p.mapArea.places[0].point);
    assert.equal(p.dynamic.mapCue.value,'Direct · GPS off');assert.match(p.dynamic.mapTopo.value,/© OpenStreetMap · ODbL$/);
    assert.equal(p.dynamic.mapCredit,undefined);
    assert.equal(p.checkpoints.length,0);assert.equal(requests.length,0);
    p.backMaps();assert.ok(p.widgets.some(w=>w.spec.text==='Track'));p.backMaps();click(p,'Back');click(p,'Begin session');
    assert.deepEqual(p.mapTarget,target);assert.equal(p.mapTargetMode,mode);assert.equal(p.session.mode,mode);
    if(mode==='Outdoor')p.chooseRoute(outdoorRoute('Actual guide'),true);
    p.openMaps();p.openMap('approach');p.backMaps();
    p.mapDeviateAlert=true;
    const following=p.mapFollowing,selected=p.session.selectedRoute,saved=JSON.stringify(p.session),stored=JSON.stringify(p.storedCurrent());
    click(p,'Search crags');click(p,'Other places');click(p,'Creek spring');click(p,'Set target');
    assert.equal(p.mapTarget.name,'Creek spring');assert.equal(p.mapFollowing,following);assert.equal(p.mapDeviateAlert,true);
    assert.equal(p.session.selectedRoute,selected);assert.equal(JSON.stringify(p.session),saved);assert.equal(JSON.stringify(p.storedCurrent()),stored);
    assert.equal(p.gpsEnabled,false);assert.equal(p.livePhone,false);assert.equal(requests.length,0);
    p.openCompass();assert.match(p.dynamic.compassRange.value,/Creek spring · GPS off/);p.closeCompass();
    now++;p.pauseTracking();p.persist();assert.equal(p.mapTarget.name,'Creek spring');p.show('menu');p.resumeTracking();
    p.openMaps();click(p,'Search crags');click(p,'Other places');click(p,'Creek spring');
    const stale=p.widgets.find(w=>w.spec.text==='Set target').spec.click_func;
    p.onPause();assert.equal(p.placesPicker,null);p.onResume();assert.equal(p.view,'maps');
    const kept=p.mapTarget;stale();assert.equal(p.mapTarget,kept);
    click(p,'Search crags');click(p,'Clear target');click(p,'Back');assert.equal(p.mapTarget,kept);
    click(p,'Clear target');click(p,'Clear target');assert.equal(p.mapTarget,null);assert.equal(p.view,'maps');
    assert.equal(p.session.selectedRoute,selected);assert.equal(p.gpsEnabled,false);assert.equal(requests.length,0);
    p.chooseMapTarget(target);assert.equal(p.mapTarget.name,'Granite crag');
    p.show('finish');click(p,'Save & finish');assert.equal(p.mapTarget,null);assert.equal(p.mapTargetMode,null);
    assert.equal(JSON.stringify(p.saved).includes('Granite crag'),false);p.onDestroy();now+=1000;
  }
});

test('Search crags browses saved sectors before start without an active area or a network request', () => {
  for(const extension of [false,true]) {
    let reads=0;
    const sector=validateArea({name:'Sector 1',source:'Test pack',routes:[outdoorRoute('Stored crag')],approach:[],lines:[]});
    const h=inputDevice({extension,realMaps:true,listSectors:()=>[{name:'Sector 1',count:1}],readSector:name=>{assert.equal(name,'Sector 1');reads++;return sector;}}),p=h.p;
    p.request=()=>assert.fail('No network request');click(p,'Outdoor');click(p,'Controls');click(p,'Maps');click(p,'Search crags');
    assert.equal(p.mapArea,null);assert.equal(reads,0);click(p,'Saved sectors');assert.equal(reads,0);
    click(p,'Sector 1');assert.equal(reads,1);click(p,'≈ Stored crag');click(p,'Set target');
    assert.equal(p.mapTarget.name,'Stored crag');assert.equal(p.mapTarget.kind,'Crag');assert.equal(p.mapArea,null);
    assert.equal(p.records.has('climb-area'),false);assert.equal(p.session,null);assert.equal(p.gpsEnabled,false);
    p.onDestroy();
  }
});

test('temporary target validation copies only known fields and leaving a mode or destroying clears it', () => {
  const h=inputDevice({realMaps:true}),p=h.p;click(p,'Outdoor');p.openMaps();
  const value={kind:'Water',name:'  Spring  ',point:{lat:37.7,lon:-122.4,altitude:100},unknown:true};
  assert.equal(p.chooseMapTarget(value),true);assert.deepEqual(p.mapTarget,{kind:'Water',name:'Spring',point:{lat:37.7,lon:-122.4}});
  value.point.lat=1;assert.equal(p.mapTarget.point.lat,37.7);const target=p.mapTarget;
  for(const invalid of [undefined,{}, {...value,kind:'Unknown'}, {...value,name:'bad\nname'}, {...value,name:'x'.repeat(41)}, {...value,point:{lat:0,lon:0}}]) {
    assert.equal(p.chooseMapTarget(invalid),false);assert.equal(p.mapTarget,target);
  }
  p.show('home');assert.equal(p.mapTarget,null);click(p,'Bouldering');p.openMaps();
  assert.equal(p.chooseMapTarget({kind:'View',name:'View',point:{lat:37.7,lon:-122.4}}),true);
  p.openHangSetup();assert.equal(p.mapTarget,null);
  p.show('home');click(p,'Outdoor');p.openMaps();p.chooseMapTarget({kind:'Crag',name:'Crag',point:{lat:37.7,lon:-122.4}});
  p.onDestroy();assert.equal(p.mapTarget,null);assert.equal(p.placesPicker,null);
});

test('real saved-sector picker accepts complete 41–120 character route names in both apps', () => {
  for(const extension of [false,true])for(const name of ['R'.repeat(41),'R'.repeat(118)+'🧗']) {
    const sector=validateArea({name:'Saved sector '+ 'S'.repeat(80),source:'Test pack',routes:[outdoorRoute(name)],approach:[],lines:[]});
    const h=inputDevice({extension,realMaps:true,listSectors:()=>[{name:sector.name,count:1}],readSector:()=>sector}),p=h.p;
    click(p,'Outdoor');click(p,'Controls');click(p,'Maps');click(p,'Search crags');click(p,'Saved sectors');
    p.widgets.find(w=>w.type==='button'&&w.spec.y===173).spec.click_func();
    p.widgets.find(w=>w.type==='button'&&w.spec.y===173).spec.click_func();click(p,'Set target');
    assert.equal(p.view,'map');assert.equal(p.mapTarget.name,name);assert.equal(p.mapTarget.kind,'Crag');
    assert.equal(p.mapTarget.name.length,name.length);assert.equal(p.mapArea,null);assert.equal(p.session,null);
    const chosen=p.mapTarget;
    assert.equal(p.chooseMapTarget({...chosen,name:'R'.repeat(121)}),false);assert.equal(p.mapTarget,chosen);
    p.onDestroy();
  }
});

test('phone HR profiles record frozen thresholds and saved zone shares through real Stats in both variants', async t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  const profiles = [
    [{ maxHr: 180 }, 'manual'],
    [{ maxHr: 180, restHr: 60 }, 'reserve'],
    [{ zoneStarts: [91, 113, 137, 159, 181] }, 'custom'],
  ];
  function rowsAt(p, title) {
    for (let i = 0; i < 30; i++) {
      if (p.widgets.some(w => w.spec.text && w.spec.text.startsWith(title + ' · ')))
        return p.widgets.filter(w => w.type === 'text' && w.spec.y >= 116 && w.spec.y <= 276).map(w => w.spec.text);
      click(p, 'Next');
    }
    assert.fail('Missing Stats page ' + title);
  }
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Outdoor', 'Boulder']) for (const [profile, source] of profiles) {
    now += 100000;
    const disk = new Map(), listeners = new Set();
    let hr = null, inCallback = false, phoneProfile = profile;
    const options = { extension,
      historyStorage: { getItem: key => disk.get(key), setItem: (key, value) => disk.set(key, value), removeItem: key => disk.delete(key) },
      HeartRate: class {
        onCurrentChange(callback) { listeners.add(callback); }
        offCurrentChange(callback) { listeners.delete(callback); }
        getCurrent() { assert.equal(inCallback, true); return hr; }
      },
      Workout: class { getUserHrZoneSettings() { return { range: [80, 100, 120, 140, 160, 180] }; } },
    };
    const { p } = inputDevice(options);
    p.request = async data => data.method === 'climbActivity' ? { profile: phoneProfile } : { ok: true };
    click(p, mode === 'Boulder' ? 'Bouldering' : mode);
    click(p, 'Display'); click(p, 'Load phone'); await flushPromises();
    assert.equal(p.displayNotice, 'Phone display saved');
    const range = profileZoneRange(profile);
    click(p, 'Back'); click(p, 'Begin session'); p.tick();
    const s = p.session;
    assert.deepEqual(s.hrZones.range, range);
    assert.equal(s.hrZoneSource, source);
    assert.deepEqual(s.hrZones.ms, [0, 0, 0, 0, 0]);
    const emit = bpm => {
      hr = bpm; inCallback = true;
      try { for (const callback of Array.from(listeners)) callback(); }
      finally { inCallback = false; }
      p.tick();
    };
    for (const bpm of [range[0] - 1, ...range.slice(0, 5), 254]) {
      now += 6000; emit(bpm);
      now += 1000; emit(bpm);
    }
    assert.deepEqual(s.hrZones.ms, [1000, 1000, 1000, 1000, 2000]);
    assert.equal(s.hrCoverageMs, 7000);
    phoneProfile = { zoneStarts: [40, 50, 60, 70, 80] };
    p.openDisplay(); click(p, 'Load phone'); await flushPromises();
    assert.deepEqual(p.activityProfile.zoneStarts, phoneProfile.zoneStarts);
    click(p, 'Back'); p.tick();
    assert.deepEqual(s.hrZones.range, range, 'a new phone profile cannot change recorded thresholds');
    assert.equal(s.hrZoneSource, source);
    p.show('finish'); click(p, 'Save & finish'); await flushPromises();
    const stored = p.historyStore.loadSaved(String(s.startedAt));
    assert.deepEqual(stored.hrZones, s.hrZones);
    assert.equal(stored.hrCoverageMs, 7000);
    assert.equal(stored.hrZoneSource, source);
    const expected = range.slice(0, 5).map((lower, index) => `Z${index + 1} ≥${lower} bpm · 0:0${index === 4 ? 2 : 1} · ${index === 4 ? 29 : 14}%`);
    click(p, 'Stats');
    assert.deepEqual(rowsAt(p, 'Heart rate zones'), expected);
    assert.ok(rowsAt(p, 'Zone load').includes('Below Z1 · 0:01 · 14%'));
    p.onDestroy();
    const q = inputDevice(options).p;
    click(q, 'Logbook');
    q.openSavedHistory(q.historyStore.loadIndex()[0]); click(q, 'Stats');
    assert.deepEqual(rowsAt(q, 'Heart rate zones'), expected);
    assert.ok(rowsAt(q, 'Zone load').includes('Below Z1 · 0:01 · 14%'));
    assert.deepEqual(q.saved.hrZones.range, range);
    q.onDestroy();
  }
});

test('Indoor lead-fall controls preserve Auto absence, defaults, cancellation and round bounds in both variants', () => {
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension });
    click(p, 'Indoor'); click(p, 'Controls');
    assert.ok(p.widgets.some(w => w.spec.text === 'Lead falls: Auto' && w.spec.y === 229));
    click(p, 'Lead falls: Auto'); click(p, 'Lead falls: On'); click(p, 'Lead falls: Off');
    click(p, 'Back'); click(p, 'Begin session');
    assert.equal(Object.prototype.hasOwnProperty.call(p.session, 'leadFalls'), false);
    p.show('controls');
    const stale = p.widgets.find(w => w.spec.text === 'Lead falls: Auto').spec.click_func;
    click(p, 'Lead falls: Auto');
    assert.equal(p.session.leadFalls, true);
    assert.equal(p.storedCurrent().leadFalls, true);
    stale(); assert.equal(p.session.leadFalls, true);
    for (const w of p.widgets.filter(w => w.type === 'button')) {
      const b = w.spec;
      for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h])
        assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, b.text);
    }
    const falls = p.widgets.find(w => w.spec.text === 'Lead falls: On').spec;
    const phone = p.widgets.find(w => w.spec.text === 'Live phone').spec;
    assert.equal(falls.y, 253); assert.equal(phone.y, 253);
    assert.ok(falls.x + falls.w <= phone.x);
    assert.ok(p.widgets.some(w => w.spec.text === 'Auto: Off'));
    p.show('menu'); click(p, 'Climb setup'); click(p, 'Controls');
    click(p, 'Lead falls: On');
    assert.equal(p.session.leadFalls, true, 'setup edits wait for Save setup');
    click(p, 'Back'); p.back();
    assert.equal(p.session.leadFalls, true);
    p.show('menu'); click(p, 'Climb setup'); click(p, 'Controls');
    click(p, 'Lead falls: On'); click(p, 'Lead falls: Off');
    click(p, 'Back'); click(p, 'Controls');
    assert.ok(p.widgets.some(w => w.spec.text === 'Lead falls: Auto'));
    click(p, 'Back'); click(p, 'Save setup');
    assert.equal(Object.prototype.hasOwnProperty.call(p.session, 'leadFalls'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(p.storedCurrent(), 'leadFalls'), false);
    p.onDestroy();
    for (const mode of ['Boulder', 'Outdoor']) {
      const q = inputDevice({ extension }).p;
      click(q, mode === 'Boulder' ? 'Bouldering' : mode); click(q, 'Controls');
      assert.equal(q.widgets.some(w => w.spec.text === 'Lead falls: Auto'), false);
      q.onDestroy();
    }
  }
});

test('manual Indoor lead records only twelve real fall confirmations while totals remain independent in both variants', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    let altitude = 100, reads = 0, starts = 0, stops = 0;
    const motionCallbacks = [], altitudeCallbacks = [];
    class Motion {
      onChange(callback) { motionCallbacks.push(callback); }
      getCurrent() { return { x: 0, y: 0, z: 0 }; }
      start() { starts++; } offChange() {} stop() { stops++; }
    }
    const p = inputDevice({ extension, Accelerometer: Motion, Gyroscope: Motion,
      Barometer: class {
        onChange(callback) { altitudeCallbacks.push(callback); } offChange() {}
        getAltitude() { reads++; return altitude; }
      }, background: { start() {}, stop() {} } }).p;
    click(p, 'Indoor'); click(p, 'Controls'); click(p, 'Lead falls: Auto');
    click(p, 'Back'); click(p, 'Begin session');
    p.tick(); assert.equal(starts, 0); assert.equal(reads, 0);
    for (const value of [100, 104, 107, 103, 105, 100]) { now += 1000; p.altitudeChanged(value); }
    assert.equal(p.session.phase, 'rest'); assert.equal(p.session.current, null);
    assert.deepEqual(p.detector, {});
    click(p, 'Start climb');
    const attempt = p.session.current;
    assert.equal(starts, 2);
    const sample = value => {
      now += 1000; altitude = value;
      const before = reads;
      altitudeCallbacks.at(-1)(); p.tick();
      assert.equal(reads, before + 1, 'event and poll share one altitude read');
    };
    sample(100);
    for (let i = 0; i < 13; i++) { sample(107); sample(103); sample(105); }
    assert.equal(attempt.falls, 13);
    assert.equal(attempt.maxFallM, 4);
    assert.equal(attempt.fallEvents.length, 12);
    assert.ok(attempt.fallEvents.every(row => row.length === 2 && Number.isSafeInteger(row[0]) && row[1] === 4));
    assert.equal(detectedFalls(p.session, attempt).length, 0, 'only completed attempts are exposed');
    assert.equal(p.session.auto, undefined);
    assert.equal(p.session.current, attempt);
    assert.match(p.dynamic.detail.value, /Falls/); assert.doesNotMatch(p.dynamic.detail.value, /Auto/);
    sample(100); sample(100);
    assert.equal(p.session.current, attempt, 'falls-only never auto-finishes');
    const oldAltitude = altitudeCallbacks.at(-1), oldMotion = motionCallbacks.at(-1);
    click(p, 'End climb');
    assert.equal(p.session.phase, 'rest'); assert.equal(stops, 2);
    const events = detectedFalls(p.session, attempt);
    assert.equal(events.length, 12);
    assert.deepEqual(events[0], { at: attempt.startedAt + 4000, metres: 4 });
    events[0].metres = 999;
    assert.equal(attempt.fallEvents[0][1], 4);
    updateAttempt(p.session, 0, { falls: 2, maxFallM: 1 });
    assert.equal(detectedFalls(p.session, p.session.attempts[0]).length, 12);
    assert.equal(p.session.attempts[0].falls, 2);
    const before = reads;
    now += 1000; p.tick(); oldMotion();
    assert.equal(reads, before); assert.deepEqual(p.motionWindow, {});
    p.show('finish'); click(p, 'Save & finish'); click(p, 'Stats');
    for (let i = 0; i < 20 && !p.widgets.some(w => /^Fall estimates ·/.test(w.spec.text)); i++) click(p, 'Next');
    assert.ok(p.widgets.some(w => /^Fall estimates ·/.test(w.spec.text)));
    assert.ok(p.widgets.some(w => w.spec.text === 'Climb 1 · 0:04 · 4 m'));
    assert.equal(detectedFalls(p.saved, p.saved.attempts[0]).length, 12);
    assert.equal(p.saved.attempts[0].falls, 2);
    p.onDestroy(); now += 1000; oldAltitude(); oldMotion();
    assert.equal(reads, before); assert.deepEqual(p.motionWindow, {});
  }
});

test('falls-only detection resets across toggles, pause, blur and background without reviving stale motion', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    let starts = 0, stops = 0;
    const callbacks = [];
    class Motion {
      start() { starts++; } stop() { stops++; }
      onChange(callback) { callbacks.push(callback); } offChange() {}
      getCurrent() { return { x: 0, y: 0, z: 980.665 }; }
    }
    const { p } = inputDevice({ extension, Accelerometer: Motion, Gyroscope: Motion, background: { start() {}, stop() {} } });
    click(p, 'Indoor'); click(p, 'Begin session'); p.show('controls'); click(p, 'Lead falls: Auto');
    p.show('live'); click(p, 'Start climb');
    const sample = altitude => { now += 1000; p.altitudeChanged(altitude); };
    sample(100); sample(107); sample(103);
    p.show('controls'); click(p, 'Lead falls: On');
    assert.equal(stops, 2); assert.equal(p.motionActive, false); assert.equal(p.detector.fall, null);
    const oldMotion = callbacks.at(-1);
    click(p, 'Lead falls: Off'); assert.equal(p.session.leadFalls, undefined);
    assert.equal(p.motionActive, false);
    click(p, 'Lead falls: Auto');
    assert.equal(p.motionActive, true); oldMotion(); assert.deepEqual(p.motionWindow, {});
    p.show('live'); sample(105); assert.equal(p.session.current.falls, 0);
    p.pauseTracking(); p.persist();
    assert.equal(p.motionActive, false);
    const checkpoint = JSON.stringify(p.session.current);
    now += 10000; p.altitudeChanged(100);
    assert.equal(JSON.stringify(p.session.current), checkpoint);
    p.toggleClimb(); sample(103); sample(107); sample(103); sample(105);
    assert.equal(p.session.current.falls, 1);
    const confirmation = p.session.current.fallEvents[0][0];
    p.onPause(); assert.equal(p.motionActive, false);
    now += 10000; oldMotion(); assert.deepEqual(p.motionWindow, {});
    p.onResume();
    assert.equal(p.session.current.falls, 1);
    assert.equal(p.session.current.fallEvents[0][0], confirmation);
    if (!extension) {
      sample(107); sample(103);
      const falls = p.session.current.falls;
      p.show('background'); p.confirmBackground();
      assert.equal(p.motionActive, false);
      assert.deepEqual(p.detector, {});
      p.tick(); assert.equal(p.motionActive, false);
      p.cancelBackground(); p.show('live'); assert.equal(p.motionActive, true);
      sample(105); assert.equal(p.session.current.falls, falls);
    }
    p.onDestroy();
    assert.equal(starts, stops);
  }
});

test('Indoor lead-fall policy follows Auto only when absent and never records rope or boulder events', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) for (const auto of [false, true]) for (const policy of [undefined, true, false])
    for (const discipline of ['lead', 'top-rope', 'boulder']) {
      const p = inputDevice({ extension }).p;
      click(p, 'Indoor'); p.setup.discipline = discipline;
      p.setup.system = discipline === 'boulder' ? 'V' : 'YDS'; p.defaultGrade();
      p.setup.auto = auto;
      if (policy !== undefined) p.setup.leadFalls = policy;
      click(p, 'Begin session'); p.toggleClimb();
      const attempt = p.session.current;
      for (const altitude of [100, 104, 107, 103, 105, 100, 100]) { now += 1000; p.altitudeChanged(altitude); }
      const expected = discipline === 'lead' && (policy === undefined ? auto : policy) ? 1 : 0;
      assert.equal(attempt.falls, expected);
      assert.equal(attempt.fallEvents ? attempt.fallEvents.length : 0, expected);
      assert.equal(p.session.phase, auto ? 'rest' : 'climb');
      if (!auto) p.toggleClimb();
      assert.equal(detectedFalls(p.session, attempt).length, expected);
      p.onDestroy();
    }
});

test('Indoor falls-off hides detector fall activity and stale tracking controls cannot change replacement sessions', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const p = inputDevice({ extension }).p;
    click(p, 'Indoor'); p.setup.auto = true; p.setup.leadFalls = false;
    click(p, 'Begin session');
    for (const altitude of [100, 100, 103.2, 103.5, 106, 103, 104.6]) { now += 1000; p.altitudeChanged(altitude); }
    assert.equal(p.session.current.auto, true);
    assert.equal(p.detector.activity, 'fall');
    p.updateLive();
    assert.match(p.dynamic.detail.value, /Auto/);
    assert.doesNotMatch(p.dynamic.detail.value, /fall/i);
    assert.equal(p.session.current.falls, 0);
    assert.equal(p.session.current.fallEvents, undefined);
    p.show('controls');
    const old = p.session;
    const stale = p.widgets.find(w => w.spec.text === 'Lead falls: Off').spec.click_func;
    p.session = createSession('Indoor', now);
    const checkpoints = p.checkpoints.length;
    stale();
    assert.equal(old.leadFalls, false);
    assert.equal(Object.prototype.hasOwnProperty.call(p.session, 'leadFalls'), false);
    assert.equal(p.checkpoints.length, checkpoints);
    p.onDestroy();
  }
});

test('0.45.0 live phase counts, grade controls and result review fit both variants', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const h = inputDevice({ extension });
    const p = h.p;
    p.session = createSession('Outdoor', now);
    p.view = 'live'; p.render();
    assert.ok(p.widgets.some(w => w.type === 'text' && w.spec.text === 'REST'));
    startAttempt(p.session, now, { discipline: 'rock', system: 'YDS', grade: '5.9' });
    now += 1000; finishAttempt(p.session, now);
    p.render();
    assert.ok(p.widgets.some(w => w.type === 'text' && /REST · P1/.test(w.spec.text)));
    startAttempt(p.session, now, { discipline: 'rock', system: 'YDS', grade: '5.10a' });
    now += 1000; finishAttempt(p.session, now);
    p.openEdit(1, 'live');
    const minus = p.widgets.find(w => w.type === 'button' && w.spec.text === '−');
    const plus = p.widgets.find(w => w.type === 'button' && w.spec.text === '+');
    assert.ok(minus.spec.w >= 82 && plus.spec.w >= 82);
    assert.ok(p.widgets.every(w => !w.spec || (w.spec.x >= 0 && w.spec.x + (w.spec.w || 0) <= 480 && w.spec.y >= 0 && w.spec.y + (w.spec.h || 0) <= 480)));
    assert.ok(p.widgets.some(w => w.type === 'text' && w.spec.text === '5.10a' && w.spec.text_size >= 36));
    assert.ok(p.widgets.find(w => w.type === 'button' && w.spec.text === 'Done').spec);
    assert.equal(p.handleCrown('HOME', 1), !extension);
    p.onDestroy();
  }
});

test('Outdoor active pitch labels add one to completed pitches, including linked pitches in both variants', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const p = inputDevice({ extension }).p;
    p.session = createSession('Outdoor', now);
    p.view = 'live';
    startAttempt(p.session, now, { discipline: 'rock', system: 'YDS', grade: '5.9', pitchCount: 1 });
    p.render();
    assert.ok(p.widgets.some(w => w.spec.text === 'CLIMB · P1'));
    now++; finishAttempt(p.session, now); p.render();
    assert.ok(p.widgets.some(w => w.spec.text === 'REST · P1'));
    startAttempt(p.session, now, { discipline: 'rock', system: 'YDS', grade: '5.10a', pitchCount: 2 });
    now++; finishAttempt(p.session, now);
    startAttempt(p.session, now, { discipline: 'rock', system: 'YDS', grade: '5.10b', pitchCount: 1 });
    p.render();
    assert.ok(p.widgets.some(w => w.spec.text === 'CLIMB · P4'));
    p.onDestroy();
  }
});

test('active Indoor stats distinguish completed climbs and review labels the climb index in both variants', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const p = inputDevice({ extension }).p;
    p.session = createSession('Indoor', now);
    p.view = 'live';
    startAttempt(p.session, now, { discipline: 'lead', system: 'YDS', grade: '5.9' });
    p.render();
    assert.match(p.dynamic.stats.value, /0 done$/);
    now++; finishAttempt(p.session, now);
    p.openEdit(0, 'live');
    assert.ok(p.widgets.some(w => typeof w.spec.text === 'string' && w.spec.text.startsWith('CLIMB 1 ·')));
    const style = p.widgets.find(w => w.type === 'button' && w.spec.text === 'Attempt').spec;
    const done = p.widgets.find(w => w.type === 'button' && w.spec.text === 'Done').spec;
    assert.notEqual(style.normal_color, 0x74f896);
    assert.equal(done.normal_color, 0x74f896);
    p.onDestroy();
  }
});

test('0.45.0 release manifests match the package version and declare unique data and compass permissions', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.version, '0.45.0');
  for (const path of ['../app.json', '../.workout/app.json']) {
    const manifest = JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
    assert.deepEqual(manifest.app.version, { code: 45, name: pkg.version });
    assert.equal(new Set(manifest.permissions).size, manifest.permissions.length);
    for (const permission of ['data:user.hd.calorie', 'data:user.hd.body_temp', 'data:user.hd.workout', 'device:os.compass', 'data:user.hd.step']) assert.ok(manifest.permissions.includes(permission));
  }
});

test('Outdoor auto lock requires long BACK, while manual and touch exits still work', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Outdoor', 0);
  p.lockWrist('auto');
  p.handleKey('BACK', 'CLICK'); p.handleKey('SELECT', 'CLICK');
  assert.equal(p.locked, true);
  p.handleKey('BACK', 'LONG');
  now += 3001; p.handleKey('SELECT', 'CLICK');
  assert.equal(p.locked, true);
  p.handleKey('BACK', 'LONG'); p.handleKey('SELECT', 'CLICK');
  assert.equal(p.locked, false);
  p.lockWrist('manual'); p.handleKey('BACK', 'CLICK');
  assert.equal(p.locked, false);
  p.lockWrist('auto'); p.touchUnlock(false); p.touchUnlock(true);
  assert.equal(p.locked, false);
});

test('memo targets cycle actual pins, stop old audio and delete only the confirmed pin', () => {
  const notes = new Map([['1/1', 'one'], ['1/2', 'two']]);
  const started = [];
  let stopped = 0;
  const p = page({ has: (id, pin = 0) => notes.has(`${id}/${pin}`), delete: (id, pin) => notes.delete(`${id}/${pin}`),
    start(id, action, done, pin) { started.push([id, action, pin]); return () => stopped++; } });
  p.openNote({ mode: 'Outdoor', startedAt: 1, gps: { pins: [{}, {}] } }, 'summary');
  const actions = new Map();
  p.text = () => {};
  p.button = (label, _, action) => actions.set(label, action);
  p.noteAction('record');
  p.noteView(); actions.get('Session')();
  assert.equal(stopped, 1);
  assert.equal(p.notePin, 1);
  p.noteAction('play');
  assert.deepEqual(started[1], [1, 'play', 1]);
  p.endNote(); p.noteView(); actions.get('Delete')();
  assert.equal(notes.has('1/1'), true);
  p.noteDeleteView(); actions.get('Delete memo')();
  assert.equal(notes.has('1/1'), false);
  assert.equal(notes.has('1/2'), true);
  p.noteView(); actions.get('Pin 1')();
  assert.equal(p.notePin, 2);
  p.noteView(); actions.get('Pin 2')();
  assert.equal(p.notePin, 0);
  p.notePin = 12; p.noteView();
  assert.equal(p.notePin, 0);
});

test('memo send is explicit, confirmed, pin-specific, saved-acknowledged and stale-safe', async () => {
  const p = page({ exists: true, read: (_, pin) => pin === 1 ? 'T1BVUw==' : '' });
  p.openNote({ startedAt: 1, gps: { pins: [{}] } }, 'summary');
  p.prepareMemoSend();
  assert.equal(p.view, 'note');
  assert.match(p.noteMessage, /empty/);
  p.notePin = 1;
  let requests = 0;
  p.request = async (message, options) => {
    requests++;
    assert.deepEqual(message, { method: 'climbMemo', startedAt: 1, pin: 1, opus: 'T1BVUw==' });
    assert.equal(options.timeout, 45000);
    return { saved: true };
  };
  p.prepareMemoSend();
  assert.equal(requests, 0);
  p.back(); assert.equal(requests, 0);
  p.prepareMemoSend(); await p.sendMemo();
  assert.equal(p.noteMessage, 'Memo sent to phone');
  p.request = async () => ({ ok: true });
  p.prepareMemoSend(); await p.sendMemo();
  assert.equal(p.noteMessage, 'Phone did not save memo');
  let reply;
  p.request = () => new Promise(resolve => { reply = resolve; });
  p.prepareMemoSend(); const pending = p.sendMemo();
  p.back(); p.notePin = 0; p.noteMessage = 'Session memo';
  reply({ saved: true }); await pending;
  assert.equal(p.noteMessage, 'Session memo');
});

test('imported library and Data buttons remain inside the circle through the shared button helper', () => {
  const specs = [];
  const p = page({ createWidget: (type, spec) => { if (type === 'button') specs.push(spec); return {}; } });
  p.setup = { mode: 'Indoor' };
  p.openLibrary(); p.libraryView();
  p.session = createSession('Indoor', 0); p.initDataSensors({}); p.dataView();
  for (const b of specs) for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) {
    assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
  }
});

test('data storage is injected before sensor initialization and setup pressure-off Save clears prior alert', () => {
  const p = page({ current: createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS', grade: '5.9' }) });
  const init = p.initDataSensors;
  p.initDataSensors = function(api) { assert.equal(typeof this.dataStorage.getItem, 'function'); init.call(this, api); };
  p.build();
  Object.assign(p.session, { pressureAlert: true, pressure: { lastAlertAt: 1, lastAlertDrop: 5 } });
  p.pressurePollAt = 10;
  p.pressureNoticeUntil = Date.now() + 10000;
  p.setup = { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.9', pressureAlert: false };
  const actions = new Map();
  p.text = () => {};
  p.gradeControls = () => {};
  p.button = (label, _, action) => actions.set(label, action);
  p.setupView(); actions.get('Save setup')();
  assert.equal(p.session.pressure, undefined);
  assert.equal(p.pressurePollAt, null);
  assert.equal(p.pressureNoticeUntil, 0);
  p.onDestroy();
});

test('live HR expires after five seconds, hides during pause, and recovers from new samples', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Indoor', 0, { discipline: 'lead', system: 'YDS', grade: '5.9' });
  let stats;
  p.dynamic.stats = { setProperty(_, text) { stats = text; } };
  p.sample({ heartRate: 123 }); p.updateLive();
  assert.match(stats, /123 bpm/);
  now = 6001; p.updateLive(); assert.match(stats, /— bpm/);
  p.sample({ heartRate: 130 }); p.updateLive(); assert.match(stats, /130 bpm/);
  pauseSession(p.session, now); p.updateLive(); assert.match(stats, /— bpm/);
  resumeSession(p.session, now + 1000); now += 1000;
  p.sample({ heartRate: 140 }); p.updateLive(); assert.match(stats, /140 bpm/);
  assert.equal(p.session.hrCount, 3);
});

test('live Auto BACK ends Indoor/Boulder attempts and Not a climb uses confirmation', () => {
  for (const mode of ['Indoor', 'Boulder']) {
    const p = page();
    p.session = createSession(mode, 0);
    p.session.auto = true;
    startAttempt(p.session, 1); p.session.current.auto = true;
    p.view = 'setup';
    p.handleKey('BACK', 'CLICK');
    assert.equal(p.session.phase, 'climb');
    p.view = 'live';
    assert.equal(p.handleKey('BACK', 'CLICK'), true);
    assert.equal(p.session.phase, 'rest');
    assert.equal(p.view, 'edit');
    const actions = new Map();
    p.text = () => {}; p.gradeControls = () => {};
    p.button = (label, _, action) => actions.set(label, action);
    p.editView(); actions.get('Not a climb')();
    assert.equal(p.session.attempts.length, 1);
    assert.equal(p.view, 'discard');
    p.discardView(); actions.get('Discard')();
    assert.equal(p.session.attempts.length, 0);
  }
});

test('manual open step suppresses Auto transitions, labels manual and SELECT counts by discipline', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Boulder', 0, { discipline: 'boulder', system: 'V', grade: 'V2' });
  p.session.auto = true;
  p.session.planStartedAt = 0;
  p.session.plan = { exercises: [{ discipline: 'boulder', system: 'V', grade: 'V2', open: true, restSeconds: 0 }] };
  p.view = 'live'; p.detector = {};
  autoSample(p.session, p.detector, now, 100, () => ({ start: true, startedAt: now, base: 100 }));
  assert.equal(p.session.current, null);
  let text;
  p.dynamic.plan = { setProperty(_, value) { text = value; } };
  p.updateLive(); assert.match(text, /Manual/);
  p.handleKey('SELECT', 'CLICK');
  p.session.current.system = 'Font'; p.session.current.grade = '6A';
  now += 1000;
  autoSample(p.session, p.detector, now, 100, () => ({ finish: true }));
  assert.equal(p.session.phase, 'climb');
  p.handleKey('SELECT', 'CLICK');
  assert.equal(planProgress(p.session, now).complete, true);
  assert.equal(p.session.attempts[0].manualEnd, true);
});

test('Outdoor independent Auto switches update labels and live detail without legacy auto', () => {
  const p = page();
  p.session = createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  p.session.auto = false;
  const actions = new Map();
  p.text = () => {};
  p.button = (label, _, action) => actions.set(label, action);
  p.pitchControls(); actions.get('Pitch finish: Off')();
  p.pitchControls(); assert.ok(actions.has('Pitch finish: On'));
  let detail;
  p.dynamic.detail = { setProperty(_, value) { detail = value; } };
  p.updateLive(); assert.match(detail, /Auto/);
  actions.get('Pitch finish: On')(); p.updateLive(); assert.doesNotMatch(detail, /Auto/);
  p.pitchControls(); actions.get('Lead falls: Off')(); p.updateLive(); assert.match(detail, /Auto/);
});

test('first actual extension click establishes initial focus for recovered and new sessions only', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const recovered of [false, true]) {
    let timers = 0;
    let subscriptions = 0;
    let polls = 0;
    let tick;
    const workout = p => { polls++; p.session.nativeWorkout = { duration: '2:00', calories: '10 kcal' }; };
    workout.reset = () => {};
    class Heart {
      onCurrentChange() { subscriptions++; }
      offCurrentChange() {}
    }
    class Barometer {
      onChange() { subscriptions++; }
      offChange() {}
    }
    const p = page({ workout, current: recovered ? createSession('Boulder', 0, { discipline: 'boulder', system: 'V', grade: 'V2' }) : null,
      HeartRate: Heart, Barometer,
      setInterval(callback) { timers++; tick = callback; return timers; },
      createWidget(type, spec) { return { type, spec, setProperty(_, value) { this.value = value; } }; }
    });
    p.records.set('crux-data-Indoor', JSON.stringify([0, 1, 2, 3]));
    p.records.set('crux-data-Boulder', JSON.stringify([4, 5, 6, 7]));
    p.render = p.renderPage;
    p.build();
    assert.equal(p.workoutForeground, false);
    assert.equal(timers, 0);
    assert.equal(subscriptions, 0);
    assert.equal(polls, 0);
    const click = label => {
      const widget = p.widgets.find(w => w.type === 'button' && w.spec.text === label);
      assert.ok(widget, label);
      widget.spec.click_func();
    };
    if (recovered) click('Options');
    else {
      const stale = p.widgets.find(w => w.spec.text === 'Indoor');
      click('Bouldering');
      assert.equal(timers, 1);
      assert.equal(subscriptions, 0);
      click('Begin session');
      stale.spec.click_func();
      assert.equal(p.view, 'live');
      assert.equal(p.session.mode, 'Boulder');
    }
    assert.equal(p.workoutForeground, true);
    assert.equal(timers, 1);
    assert.equal(subscriptions, 2);
    assert.deepEqual(p.customDataFields, [4, 5, 6, 7]);
    p.onResume();
    assert.equal(timers, 1);
    assert.equal(subscriptions, 2);
    now += 2000;
    tick();
    assert.equal(polls, 1);
    if (!recovered) click('Options');
    click('Data');
    assert.ok(p.displayedDataFields(now).some(line => line.includes('2:00')));
    click('Back');
    click('Back');
    tick();
    assert.ok(p.dynamic.clock.value !== '0:00');
    const late = p.widgets.find(w => w.type === 'button' && w.spec.text === 'Start climb');
    assert.ok(late);
    p.onPause();
    const phase = p.session.phase;
    const count = polls;
    late.spec.click_func(); tick();
    assert.equal(p.workoutForeground, false);
    assert.equal(p.session.phase, phase);
    assert.equal(polls, count);
    assert.equal(timers, 1);
    p.onDestroy();
    late.spec.click_func();
    assert.equal(p.session.phase, phase);
  }
});

test('sector Routes is accessible before a session and from GPS, preserving return and cancellation', () => {
  const audio = {};
  const p = page(audio);
  p.setup = { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.9' };
  p.view = 'setup';
  const actions = new Map();
  p.text = () => {}; p.gradeControls = () => {}; p.updateGps = () => {};
  p.button = (label, _, action) => actions.set(label, action);
  p.setupView(); actions.get('Routes')();
  assert.equal(p.view, 'sectors');
  assert.equal(p.session, undefined);
  p.back(); assert.equal(p.view, 'setup');
  assert.ok(audio.sectorCancels > 0);
  p.session = createSession('Outdoor', 0);
  p.view = 'gps'; p.gpsView(); actions.get('Routes')();
  assert.equal(p.view, 'sectors');
  p.back(); assert.equal(p.view, 'gps');
  p.openSectors();
  const before = audio.sectorCancels;
  p.onPause();
  assert.ok(audio.sectorCancels > before);
  p.onDestroy();
  assert.ok(audio.sectorCancels > before + 1);
});

test('sector prompt reads only on fresh start and selection, rejects removed/replaced downloads', () => {
  for (const change of ['remove', 'replace', 'stale']) {
    let reads = 0;
    let routes = [outdoorRoute('Downloaded')];
    const p = page({ nearbySectors() { reads++; return routes; } });
    p.session = createSession('Outdoor', 0, { discipline: 'rock' });
    let fix = { lat: 37.7, lon: -122.4 };
    p.liveFix = () => fix;
    p.requestRouteStart();
    assert.equal(reads, 1);
    assert.equal(p.view, 'routePrompt');
    p.tick(); assert.equal(reads, 1);
    const actions = new Map();
    p.text = () => {};
    p.button = (label, _, action) => actions.set(label, action);
    p.routePromptView();
    if (change === 'remove') routes = [];
    else if (change === 'replace') routes = [outdoorRoute('Downloaded', '5.12a')];
    else fix = null;
    actions.get('Downloaded · 5.9')();
    assert.equal(p.session.current, null);
    assert.match(p.routeNotice, /changed/);
    assert.equal(reads, change === 'stale' ? 1 : 2);
  }
});

test('sector prompt keeps compact entries, all pages, prev and long-name linked pitch grade', () => {
  const name = 'The Very Long Downloaded Granite Ridge Above The Northern Lake';
  const routes = [outdoorRoute(name), ...Array.from({ length: 302 }, (_, i) => outdoorRoute('Sector route ' + i))];
  const p = page({ nearbySectors: () => routes });
  p.session = createSession('Outdoor', 0, { discipline: 'rock' });
  p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
  p.requestRouteStart();
  assert.equal(p.routePrompt.routes.length, 303);
  assert.ok(p.routePrompt.routes.every(r => !('pitches' in r)));
  const actions = new Map();
  const labels = [];
  p.text = text => labels.push(text);
  p.button = (label, _, action) => actions.set(label, action);
  p.routePromptView();
  assert.ok(labels.includes('1 / 101 · 303 routes'));
  actions.get('Prev')();
  assert.equal(p.routePrompt.page, 100);
  actions.get('More')();
  assert.equal(p.routePrompt.page, 0);
  actions.get(name.slice(0, 17) + '… · 5.9')();
  assert.equal(p.session.current, null);
  p.routePromptView();
  assert.ok(labels.includes('SHARED GPS'));
  actions.get('Start route')();
  assert.equal(p.session.current.routeName, name);
  assert.equal(p.session.current.grade, '5.9');
  const previous = p.session.current;
  p.continuePitch();
  assert.equal(p.session.current.startedAt, previous.finishedAt);
  assert.equal(p.session.current.grade, '5.11a');
  assert.equal(p.session.current.linkedPitch, true);
});

test('combined source duplicate favors area route, and cancelled prompt never changes current pitch', () => {
  const area = outdoorRoute('Shared');
  const sector = outdoorRoute('Shared', '5.15a');
  const p = page({ nearbySectors: () => [sector, sector] });
  p.session = createSession('Outdoor', 0, { discipline: 'rock' });
  p.mapArea = { routes: [area] };
  p.routeChoices = [sector, outdoorRoute('Personal')];
  p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
  p.requestRouteStart();
  assert.equal(p.routePrompt.routes.length, 2);
  assert.equal(p.routePrompt.routes.find(r => r.name === 'Shared').grade, '5.9');
  p.back();
  assert.equal(p.session.phase, 'rest');
  p.startPitch(Date.now(), false);
  const current = p.session.current;
  p.requestRouteStart(true);
  assert.equal(p.session.current, current);
  p.back();
  assert.equal(p.session.current, current);
  assert.equal(p.session.phase, 'climb');
});

const manualCircuit = { rounds: 1, exercises: [
  { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 1, restSeconds: 10 },
  { discipline: 'boulder', system: 'V', grade: 'V2', reps: 1, restSeconds: 10 }
] };

test('real workout controls advance, skip, replay and undo without fake attempts; paused primary resumes', t => {
  let now = 100;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Indoor', 0);
  p.session.plan = manualCircuit; p.session.planStartedAt = 0;
  p.setup = { mode: 'Indoor' }; p.view = 'live';
  p.planMove('toggle');
  assert.equal(p.session.planManual, true);
  now = 1000; p.toggleClimb();
  now = 2000; p.toggleClimb();
  assert.equal(p.view, 'edit');
  p.back();
  assert.equal(planProgress(p.session, now).awaiting, true);
  const actions = new Map();
  p.text = () => {}; p.button = (label, _, action) => actions.set(label, action);
  p.updateLive = () => {};
  p.live(); assert.ok(actions.has('Advance rep'));
  p.handleKey('BACK', 'CLICK');
  assert.equal(planProgress(p.session, now).done, 1);
  assert.equal(p.session.discipline, 'boulder');
  assert.equal(p.session.current, null);
  p.handleKey('BACK', 'CLICK');
  assert.equal(planProgress(p.session, now).done, 1);
  now += 400; p.handleKey('BACK', 'CLICK');
  assert.equal(planProgress(p.session, now).awaiting, true);
  p.handleKey('BACK', 'CLICK');
  assert.equal(planProgress(p.session, now).awaiting, true);
  now += 400; actions.get('Advance rep')();
  assert.equal(planProgress(p.session, now).done, 1);
  now += 6000;
  p.view = 'planControls'; actions.clear(); p.planControls();
  assert.ok(actions.has('Previous'));
  assert.ok(actions.has('Skip rep'));
  assert.equal(actions.has('Undo'), false);
  assert.equal(actions.has('Undo expired'), false);
  actions.get('Finish pause: Off')();
  actions.get('Skip rep')();
  assert.equal(p.session.phase, 'paused');
  assert.equal(p.session.pausedPhase, 'rest');
  assert.equal(p.session.attempts.length, 1);
  actions.clear(); p.live();
  assert.ok(actions.has('Resume'));
  assert.equal(actions.has('Advance rep'), false);
  actions.get('Resume')();
  assert.equal(p.session.phase, 'rest');
  assert.equal(p.session.current, null);
  now += 1000; p.planMove('back');
  assert.equal(planProgress(p.session, now).step, 2);
  now += 1000; p.toggleClimb();
  now += 1000; p.toggleClimb();
  assert.equal(planProgress(p.session, now).awaiting, true);
  now += 1000; p.planMove('next');
  assert.equal(p.session.phase, 'rest');
  assert.equal(p.session.attempts.length, 2);
});

test('workout options are reachable from live Options and waiting countdown survives a pause', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Indoor', 0);
  p.session.plan = manualCircuit; p.session.planStartedAt = 0;
  p.setup = { mode: 'Indoor' }; p.view = 'live'; p.planMove('toggle');
  now = 2000; p.toggleClimb(); now = 3000; p.toggleClimb(); p.back();
  let row;
  p.dynamic.plan = { setProperty(_, value) { row = value; } };
  p.updateLive(); assert.match(row, /Rest 0:10/);
  pauseSession(p.session, now);
  now += 5000; p.updateLive(); assert.match(row, /Rest 0:10/);
  const actions = new Map();
  p.text = () => {}; p.button = (label, _, action) => actions.set(label, action);
  p.menu(); actions.get('Auto / wrist lock')();
  p.controls(); actions.get('Workout')();
  assert.equal(p.view, 'planControls');
  p.planControls(); assert.ok(actions.has('Advance'));
  actions.get('Advance')();
  assert.equal(p.session.phase, 'paused');
  assert.equal(p.session.grade, 'V2');
  assert.equal(p.session.current, null);
});

test('finish pause fires on automatic final target once and Undo disappears at expiry', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Boulder', 0, { discipline: 'boulder', system: 'V', grade: 'V2' });
  p.session.plan = { discipline: 'boulder', system: 'V', grade: 'V2', reps: 1, restSeconds: 0 };
  p.session.planStartedAt = 0; p.session.planFinishPause = true; p.session.auto = true;
  p.setup = { mode: 'Boulder' }; p.view = 'live';
  autoSample(p.session, {}, now, 100, (_, at) => ({ start: true, startedAt: at, base: 100 }));
  now += 1000; autoSample(p.session, {}, now, 100, () => ({ finish: true }));
  p.persist();
  assert.equal(p.session.phase, 'paused');
  assert.equal(p.session.attempts[0].unreviewed, true);
  p.toggleClimb();
  p.advanceWorkout();
  assert.equal(p.session.phase, 'rest');
  now += 1000; p.planMove('back');
  const actions = new Map();
  p.text = () => {}; p.button = (label, _, action) => actions.set(label, action); p.updateLive = () => {};
  p.live(); assert.ok(actions.has('Undo'));
  let renders = 0;
  p.render = () => { renders++; actions.clear(); p.live(); };
  now += 5001; p.tick();
  assert.ok(renders > 0);
  assert.equal(actions.has('Undo'), false);
  assert.doesNotThrow(() => { p.session = null; p.tick(); });
});

test('changed plan clears progression flags and Outdoor rock recovery uses expanded grades only', () => {
  const s = createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS', grade: '5.10a/b' });
  const p = page({ current: s });
  p.build();
  assert.equal(p.setup.grade, '5.10a/b');
  p.view = 'setup'; p.shiftGrade(p.setup, 1);
  assert.equal(p.setup.grade, '5.10b');
  p.setup = { mode: 'Indoor', discipline: 'lead', system: 'YDS', grade: '5.10a' };
  p.session = createSession('Indoor', 0);
  p.shiftGrade(p.setup, 1); assert.equal(p.setup.grade, '5.10b');
  p.session.plan = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 1, restSeconds: 0 };
  Object.assign(p.session, { planCursor: { done: 1, at: 1 }, planUndo: {}, planManual: true, planFinishPause: true, planFinishPaused: true });
  p.setup.plan = manualCircuit;
  const actions = new Map(); p.text = () => {}; p.gradeControls = () => {};
  p.button = (label, _, action) => actions.set(label, action);
  p.setupView(); actions.get('Save setup')();
  for (const key of ['planCursor', 'planUndo', 'planManual', 'planFinishPause', 'planFinishPaused']) assert.equal(p.session[key], undefined);
  p.onDestroy();
});

test('24 indexed sectors read no files until one is selected and preserve split suffixes and back paging', () => {
  const names = Array.from({ length: 24 }, (_, i) => `Very long granite sector name [${i + 1}/24]`);
  const reads = [];
  const p = page({ nearbySectorNames: () => names, nearbySectors(_, subset) {
    reads.push(subset.slice());
    return [outdoorRoute('Easy', '5.8'), outdoorRoute('Hard', '5.12a')];
  } });
  p.session = createSession('Outdoor', 0, { discipline: 'rock' });
  p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
  p.requestRouteStart();
  assert.equal(p.routePrompt.level, 'sectors');
  assert.deepEqual(reads, []);
  const actions = new Map();
  const labels = [];
  p.text = text => labels.push(text);
  p.button = (label, _, action) => actions.set(label, action);
  p.routePromptView();
  assert.ok(labels.includes('1 / 8 · 24 choices'));
  const first = [...actions.keys()].find(label => label.endsWith('[1/24]'));
  assert.ok(first);
  actions.get('More')(); p.routePromptView();
  assert.ok([...actions.keys()].some(label => label.endsWith('[4/24]')));
  actions.get('Prev')(); p.routePromptView();
  actions.get(first)();
  assert.deepEqual(reads, [[names[0]]]);
  assert.equal(p.routePrompt.routes[0].name, 'Hard');
  p.back(); assert.equal(p.routePrompt.level, 'sectors');
  p.routePromptView(); actions.get(first)(); p.routePromptView();
  actions.get('Hard · 5.12a')();
  p.routePromptView(); actions.get('Start route')();
  assert.ok(reads.every(subset => subset.length === 1 && subset[0] === names[0]));
  assert.equal(p.session.current.grade, '5.12a');
  p.continuePitch();
  assert.equal(p.session.current.grade, '5.11a');
  assert.equal(p.session.current.linkedPitch, true);
});

test('small sector candidate sets load and revalidate only those names', () => {
  for (const names of [['One'], ['One', 'Two']]) {
    const reads = [];
    const p = page({ nearbySectorNames: () => names, nearbySectors(_, subset) { reads.push(subset); return [outdoorRoute('Found')]; } });
    p.session = createSession('Outdoor', 0, { discipline: 'rock' });
    p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
    p.requestRouteStart();
    assert.equal(p.routePrompt.level, 'routes');
    const actions = new Map(); p.text = () => {}; p.button = (label, _, action) => actions.set(label, action);
    p.routePromptView(); actions.get('Found · 5.9')();
    assert.deepEqual(reads, [names, names]);
  }
});

test('dense picker local map/history choice requires zero sector files and keeps Unlisted and Cancel', () => {
  let reads = 0;
  const p = page({ nearbySectorNames: () => Array.from({ length: 24 }, (_, i) => String(i)), nearbySectors() { reads++; return []; } });
  p.session = createSession('Outdoor', 0, { discipline: 'rock' });
  p.mapArea = { routes: [outdoorRoute('Map route')] };
  p.routeChoices = [outdoorRoute('Personal')];
  p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
  p.requestRouteStart();
  const actions = new Map(); p.text = () => {}; p.button = (label, _, action) => actions.set(label, action);
  p.routePromptView(); actions.get('Map / history')();
  assert.equal(reads, 0);
  assert.equal(p.routePrompt.routes.length, 2);
  p.routePromptView(); actions.get('Map route · 5.9')();
  p.routePromptView(); actions.get('Start route')();
  assert.equal(reads, 0);
  const current = p.session.current;
  p.requestRouteStart(true); p.routePromptView(); actions.get('Cancel')();
  assert.equal(p.session.current, current);
  p.requestRouteStart(true); p.routePromptView(); actions.get('Unlisted')();
  assert.equal(p.session.attempts[0], current);
  assert.equal(p.session.current.linkedPitch, false);
  assert.equal(reads, 0);
});

test('dense selection rejects stale GPS and changed route, with a back path after empty/failed reads', () => {
  const names = ['A', 'B', 'C'];
  for (const outcome of ['empty', 'error', 'changed', 'stale', 'phase']) {
    let reads = 0;
    let fix = { lat: 37.7, lon: -122.4 };
    let route = outdoorRoute('Picked');
    const p = page({ nearbySectorNames: () => names, nearbySectors(_, subset) {
      assert.deepEqual(subset, ['A']); reads++;
      if (outcome === 'empty') return [];
      if (outcome === 'error') throw Error('Read failed');
      return [route];
    } });
    p.session = createSession('Outdoor', 0, { discipline: 'rock' });
    p.liveFix = () => fix;
    p.requestRouteStart();
    const actions = new Map(); p.text = () => {}; p.button = (label, _, action) => actions.set(label, action);
    p.routePromptView();
    if (outcome === 'stale') {
      fix = null; actions.get('A')();
      assert.equal(reads, 0);
      assert.equal(p.routePrompt.level, 'sectors');
      continue;
    }
    actions.get('A')(); p.routePromptView();
    if (outcome === 'empty' || outcome === 'error') {
      assert.equal(p.routePrompt.routes.length, 0);
      actions.get('Sectors')();
      assert.equal(p.routePrompt.level, 'sectors');
      p.back(); assert.equal(p.routePrompt, null);
      continue;
    }
    if (outcome === 'changed') route = outdoorRoute('Picked', '5.12a');
    else p.session.phase = 'paused';
    actions.get('Picked · 5.9')();
    assert.equal(p.session.current, null);
    assert.equal(reads, outcome === 'phase' ? 1 : 2);
  }
});

test('dense second-level bottom buttons do not overlap and show singular route counts', () => {
  const specs = [];
  const p = page({ nearbySectorNames: () => ['A', 'B', 'C'], nearbySectors: () => [outdoorRoute('Only')],
    createWidget(type, spec) { if (type === 'button') specs.push(spec); return {}; } });
  p.session = createSession('Outdoor', 0, { discipline: 'rock' });
  p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
  p.requestRouteStart(); p.choosePromptSector(p.routePrompt, 'A');
  const labels = []; p.text = value => labels.push(value);
  p.routePromptView();
  assert.ok(labels.includes('1 route'));
  const sectors = specs.find(b => b.text === 'Sectors');
  const cancel = specs.find(b => b.text === 'Cancel');
  assert.ok(sectors.x + sectors.w < cancel.x);
  assert.equal(specs.some(b => b.text === 'More' || b.text === 'Prev'), false);
  assert.ok(specs.some(b => b.text === 'Unlisted' && b.w === 200));
});

test('Display profiles stay outside session JSON, load by mode and invalidate requests on internal navigation', async () => {
  const p = page();
  p.setup = { mode: 'Indoor' }; p.view = 'setup';
  p.records.set(activityKey('Indoor'), JSON.stringify({ pages: [['hr', 'grade']], alerts: { timeMinutes: 1 } }));
  p.openDisplay();
  assert.deepEqual(p.activityProfile.pages, [['hr', 'grade']]);
  let reply;
  p.request = () => new Promise(resolve => { reply = resolve; });
  const pending = p.loadPhoneActivity();
  p.show('displayAlerts'); p.show('display');
  reply({ profile: { pages: [['time']] } }); await pending;
  assert.deepEqual(p.activityProfile.pages, [['hr', 'grade']]);
  p.session = createSession('Boulder', 0);
  p.records.set(activityKey('Boulder'), JSON.stringify({ pages: [['falls']] }));
  p.loadActivityProfile('Boulder');
  assert.deepEqual(p.activityProfile.pages, [['falls']]);
  assert.equal('activityProfile' in p.session, false);
  p.view = 'controls'; p.openDisplay();
  const late = p.loadPhoneActivity();
  p.onPause(); reply({ profile: null }); await late;
  assert.deepEqual(p.activityProfile.pages, [['falls']]);
});

test('activity interval alert buzzes once, expires on live/lock and preserves high water on profile edits', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Indoor', 0, { discipline: 'lead', system: 'YDS', grade: '5.9' });
  p.view = 'live'; p.setActivityProfile(validateActivity({ alerts: { timeMinutes: 1 } }), 'Indoor');
  let buzzes = 0;
  p.vibrator = { stop() {}, start() { buzzes++; } };
  p.tick(); now = 60000; p.tick(); p.tick();
  assert.equal(buzzes, 1);
  assert.equal(p.activityNotice, 'Active 1 min');
  assert.equal(p.activityNoticeUntil, 65000);
  let live, locked;
  p.dynamic.session = { setProperty(_, value) { live = value; } };
  p.dynamic.lockNotice = { setProperty(_, value) { locked = value; } };
  p.updateLive(); p.updateLocked();
  assert.equal(live, 'Active 1 min'); assert.equal(locked, 'Active 1 min');
  now = 65000; p.updateLive(); p.updateLocked();
  assert.match(live, /^Session/); assert.equal(locked, '');
  const index = p.session.activityAlerts.intervals.timeMinutes.index;
  p.displayMode = 'Indoor'; p.saveActivity({ alerts: { timeMinutes: 1 }, autoScroll: 3 });
  assert.equal(p.session.activityAlerts.intervals.timeMinutes.index, index);
  p.tick(); assert.equal(buzzes, 1);
  pauseSession(p.session, now); p.persist();
  assert.equal(p.activityNotice, '');
});

test('Data origin, navigation keys, drawEffect and compass lifecycle use supported paths', () => {
  let effect = 0;
  const workout = () => {}; workout.reset = () => {};
  workout.drawEffect = (page, ui) => { assert.ok(page.alive); assert.equal(ui.prop.TEXT, 'text'); effect++; };
  const extension = page({ workout }); extension.build(); extension.drawEffect();
  assert.equal(effect, 1);
  assert.equal(extension.handleKey('UP', 'CLICK'), false);
  extension.onDestroy();
  let stops = 0;
  class Compass { start() {} stop() { stops++; } getStatus() { return true; } getDirectionAngle() { return 90; } }
  const p = page({ Compass });
  p.session = createSession('Indoor', 0); p.initDataSensors({}); p.view = 'live';
  p.handleKey('UP', 'CLICK'); assert.equal(p.view, 'data'); assert.equal(p.dataOrigin, 'live');
  const deltas = []; p.moveData = delta => deltas.push(delta);
  p.handleKey('UP', 'CLICK'); p.handleKey('DOWN', 'CLICK');
  assert.deepEqual(deltas, [-1, 1]);
  p.show('menu'); assert.equal(p.view, 'live');
  p.openData('menu'); p.back(); assert.equal(p.view, 'menu');
  p.openCompass(); p.compassView(); p.tick();
  assert.equal(p.compassHeading, 90);
  p.back(); assert.equal(p.view, 'menu'); assert.equal(stops, 1);
  pauseSession(p.session, Date.now()); p.openCompass(); assert.equal(p.view, 'menu');
  p.onDestroy();
});

test('KEY_SHORTCUT is isolated to normal unlocked live, preserves Default, Off and cached Map without GPS', () => {
  const p = page(); p.session = createSession('Boulder', 0); p.view = 'live';
  assert.equal(p.handleKey('SHORTCUT', 'CLICK'), false);
  p.activityProfile = validateActivity({ shortcut: 'Off' });
  assert.equal(p.handleKey('SHORTCUT', 'CLICK'), true); assert.equal(p.view, 'live');
  p.activityProfile = validateActivity({ shortcut: 'Map' }); p.gpsEnabled = false;
  p.handleKey('SHORTCUT', 'CLICK'); assert.equal(p.view, 'maps'); assert.equal(p.gpsEnabled, false);
  p.view = 'setup'; assert.equal(p.handleKey('SHORTCUT', 'CLICK'), false);
  p.view = 'live'; p.focusLost = true; assert.equal(p.handleKey('SHORTCUT', 'CLICK'), false);
  p.focusLost = false; p.locked = true; p.handleKey('SHORTCUT', 'CLICK'); assert.equal(p.view, 'live');
  p.locked = false; p.activityProfile = validateActivity({ shortcut: 'Data' });
  p.handleKey('SHORTCUT', 'CLICK'); assert.equal(p.view, 'data');
  p.show('menu'); assert.equal(p.view, 'live');
  p.activityProfile = validateActivity({ shortcut: 'Compass' });
  p.handleKey('SHORTCUT', 'CLICK'); assert.equal(p.view, 'compass');
});

test('Music requires confirmation/checkpoint, returns paused live and reverts only its own failed pause', () => {
  for (const outcome of ['success', 'launchFail', 'saveFail', 'alreadyPaused']) {
    let launches = 0;
    const audio = { launchApp(options) { launches++; assert.deepEqual(options, { appId: 'MUSIC', native: true }); if (outcome !== 'success') throw Error('Unavailable'); } };
    const p = page(audio);
    p.session = createSession('Indoor', 0); p.view = 'live';
    p.activityProfile = validateActivity({ shortcut: 'Music' });
    if (outcome === 'alreadyPaused') pauseSession(p.session, 1);
    p.handleKey('SHORTCUT', 'CLICK');
    assert.equal(launches, 0); assert.equal(p.view, 'music');
    if (outcome === 'saveFail') audio.failSave = true;
    p.confirmMusic();
    assert.equal(launches, outcome === 'saveFail' ? 0 : 1);
    if (outcome === 'success') {
      assert.equal(p.session.phase, 'paused'); assert.equal(p.view, 'live');
      assert.equal(p.musicSession, null); assert.equal(p.musicLaunching, false);
      assert.equal(p.checkpoints.at(-1).phase, 'paused');
    } else {
      assert.equal(p.session.phase, outcome === 'alreadyPaused' ? 'paused' : 'rest');
      assert.match(p.musicMessage, /failed|unavailable/);
      p.show('live'); assert.equal(p.musicSession, null);
    }
  }
});

test('Display, controls, compass and live Data buttons stay inside the circle with nonoverlapping rows', () => {
  const specs = [];
  const p = page({ createWidget(type, spec) { if (type === 'button') specs.push(spec); return { setProperty() {} }; } });
  p.session = createSession('Outdoor', 0); p.setup = { mode: 'Outdoor' }; p.view = 'live';
  p.initDataSensors({}); p.dataTextProperty = 'text';
  p.live(); p.controls(); p.openDisplay(); p.displayView(); p.displayAlertsView();
  for (const b of specs) for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
});

test('real Data key navigation calls moveData and resets selected page on each entry', () => {
  const p = page(); p.session = createSession('Indoor', 0); p.view = 'live';
  p.initDataSensors({}); p.dataTextProperty = 'text';
  p.dataState.page = 3;
  p.handleKey('UP', 'CLICK'); assert.equal(p.dataState.page, 0);
  p.handleKey('DOWN', 'CLICK'); assert.equal(p.dataState.page, 1);
  p.handleKey('UP', 'CLICK'); assert.equal(p.dataState.page, 0);
  p.back(); assert.equal(p.view, 'live');
  p.dataState.page = 2; p.openData('menu'); assert.equal(p.dataState.page, 0);
  p.back(); assert.equal(p.view, 'menu');
});

test('compass exclusion while paused and Music return after native focus loss leave safe state', () => {
  let p;
  p = page({ launchApp() { p.onPause(); } });
  p.session = createSession('Outdoor', 0); p.view = 'live';
  p.activityProfile = validateActivity({ shortcut: 'Music' });
  p.handleKey('SHORTCUT', 'CLICK'); p.confirmMusic();
  assert.equal(p.session.phase, 'paused'); assert.equal(p.view, 'live');
  assert.equal(p.musicSession, null); assert.equal(p.musicLaunching, false);
  p.onResume(); assert.equal(p.view, 'live');
  const actions = new Map(); p.text = () => {}; p.button = (label, _, action) => actions.set(label, action);
  p.controls(); assert.equal(actions.has('Compass'), false);
  p.openCompass(); assert.equal(p.view, 'live');
  p.onDestroy();
});

test('Signals subscribes HR once, reads only callbacks, expires HR and preserves altitude labels and bounds', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p, calls, sensors, hr } = signalsPage();
  p.openReady();
  assert.equal(p.session, null);
  assert.equal(p.checkpoints.length, 0);
  assert.equal(p.writes.length, 0);
  assert.equal(calls.hrOn, 1);
  assert.equal(calls.hrReads, 0);
  assert.equal(calls.gpsStarts, 0);
  assert.equal(p.dynamic.readyHR.value, 'HR · Waiting');
  assert.equal(p.dynamic.readyAltitude.value, 'Altitude · 0 m');
  hr(); assert.equal(p.dynamic.readyHR.value, 'HR · 72 bpm');
  now += 5001; p.tick();
  assert.equal(calls.hrReads, 1);
  assert.equal(p.dynamic.readyHR.value, 'HR · Waiting');
  for (const altitude of [-500, -10, 9000]) {
    sensors.altitude = altitude; p.tick();
    assert.equal(p.dynamic.readyAltitude.value, `Altitude · ${altitude} m`);
  }
  for (const altitude of [-501, 9001, NaN, Infinity, Error('Unavailable')]) {
    sensors.altitude = altitude; p.tick();
    assert.equal(p.dynamic.readyAltitude.value, 'Altitude · Waiting');
  }
  sensors.hr = Error('Unavailable'); hr();
  sensors.altitude = -2; p.tick();
  assert.equal(p.dynamic.readyHR.value, 'HR · Waiting');
  assert.equal(p.dynamic.readyAltitude.value, 'Altitude · -2 m');
  p.startFromReady();
  assert.equal(p.session.startedAt, now);
  assert.equal(p.session.attempts.length, 0);
  assert.equal(p.hr, null);
  assert.equal(p.detector.base, -2);
  assert.equal(calls.hrOff > 0, true);
});

test('Signals GPS opt-in seeds only fresh still-active fixes with original timestamp and shows unavailable', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['Outdoor', 'Boulder']) {
    const { p, calls, gps } = signalsPage({ setup: { mode, gpsEnabled: true } });
    p.openReady(); assert.equal(calls.gpsStarts, 1);
    assert.equal(p.dynamic.readyGPS.value, 'GPS finding');
    gps(); assert.equal(p.dynamic.readyGPS.value, 'GPS ready');
    now += 1000; p.startFromReady();
    assert.deepEqual(p.session.gps.start, { lat: 37.7, lon: -122.4 });
    assert.equal(p.fixAt, now - 1000);
    assert.equal(calls.gpsStops, 1);
  }
  for (const lost of [true, false]) {
    const { p, sensors, gps } = signalsPage({ setup: { gpsEnabled: true } });
    p.openReady(); gps();
    if (lost) sensors.status = 'V';
    else now += 16000;
    p.startFromReady();
    assert.equal(p.session.gps && p.session.gps.start, undefined);
  }
  const { p, sensors } = signalsPage({ setup: { gpsEnabled: true } });
  sensors.gpsFails = true; p.openReady();
  assert.equal(p.dynamic.readyGPS.value, 'GPS unavailable');
  p.startFromReady(); assert.ok(p.session);
});

test('Signals stops on every exit and late sensor callbacks cannot mutate a later screen', () => {
  for (const leave of [p => p.back(), p => p.startFromReady(), p => p.onPause(), p => p.onDestroy()]) {
    const { p, calls, callbacks } = signalsPage({ setup: { gpsEnabled: true } });
    p.openReady();
    const lateCallbacks = callbacks();
    leave(p);
    const reads = [calls.hrReads, calls.altReads];
    lateCallbacks.forEach(callback => callback());
    assert.deepEqual([calls.hrReads, calls.altReads], reads);
    assert.equal(p.readyToken, null);
    assert.ok(calls.hrOff > 0 && calls.altOff > 0 && calls.gpsStops > 0);
  }
});

test('Signals and one-tap start fit setup and remain inert in unfocused workout build', () => {
  const workout = () => {}; workout.reset = () => {};
  const { p, calls } = signalsPage({ workout });
  p.view = 'ready'; p.readyView(); p.tick();
  assert.equal(p.readyToken, undefined);
  assert.equal(calls.hrOn, 0); assert.equal(calls.altReads, 0);
  p.view = 'setup'; p.render();
  const buttons = p.widgets.filter(w => w.type === 'button');
  const begin = buttons.find(w => w.spec.text === 'Begin session');
  const signals = buttons.find(w => w.spec.text === 'Signals');
  assert.ok(begin && signals);
  assert.ok(begin.spec.x + begin.spec.w <= signals.spec.x);
  begin.spec.click_func();
  assert.ok(p.session); assert.equal(p.view, 'live');
  assert.equal(calls.hrReads, 0);
  p.onPause();
  const subscriptions = calls.hrOn;
  begin.spec.click_func();
  assert.equal(calls.hrOn, subscriptions);
});

test('live sensors reject invalid readings, stale detector seeds and callbacks from previous subscriptions', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p, sensors, hr, alt } = signalsPage();
  p.saveSetup();
  hr(); assert.equal(p.hr, 72);
  for (const value of [NaN, Infinity, -1, 255, Error('Denied')]) {
    sensors.hr = value; hr(); assert.equal(p.hr, null);
  }
  for (const value of [-501, 9001, NaN, Infinity, Error('Denied')]) {
    now += 1000; sensors.altitude = value; alt();
    assert.equal(p.lastAltitude, null); p.resetDetector(); assert.deepEqual(p.detector, {});
  }
  now += 1000; sensors.altitude = -500; alt();
  p.resetDetector(); assert.equal(p.detector.base, -500);
  now += 4000; p.resetDetector(); assert.equal(p.detector.lastAt, now - 4000);
  now += 5001; p.resetDetector(); assert.deepEqual(p.detector, {});
  const oldHR = p.hrListener, oldAlt = p.altListener;
  p.onPause(); p.onResume();
  const hrAt = p.hrAt, altAt = p.altAt;
  oldHR(); oldAlt();
  assert.equal(p.hrAt, hrAt); assert.equal(p.altAt, altAt);
  p.altitudeChanged = () => { throw Error('App failure'); };
  assert.throws(() => p.readTrackingAltitude(p.trackingToken), /App failure/);
});

test('Auto tick polls unchanged altitude to confirm finish once and deduplicates sensor events', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const { p, sensors, calls, alt } = signalsPage({ setup: { auto: true } });
  p.saveSetup();
  for (const value of [100, 100, 102, 103, 104]) {
    sensors.altitude = value; alt(); now += 1000;
  }
  assert.equal(p.session.phase, 'climb');
  sensors.altitude = 100; alt();
  const reads = calls.altReads;
  p.tick(); alt();
  assert.equal(calls.altReads, reads);
  assert.equal(p.session.phase, 'climb');
  now += 1000; p.tick();
  assert.equal(p.session.phase, 'rest');
  assert.equal(p.session.attempts.length, 1);
  now += 1000; p.tick();
  assert.equal(p.session.attempts.length, 1);
  pauseSession(p.session, now); p.screenPower();
  const pausedReads = calls.altReads;
  now += 1000; p.tick(); alt();
  assert.equal(calls.altReads, pausedReads);
});

test('Signals supports every setup mode and workouts, keeps round bounds and never appears for active setup', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const { p } = signalsPage({ setup: { mode, discipline: mode === 'Boulder' ? 'boulder' : 'lead' } });
    const plan = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 3, restSeconds: 30 };
    if (mode === 'Indoor') p.setup.plan = plan;
    p.openReady();
    const buttons = p.widgets.filter(w => w.type === 'button');
    assert.deepEqual(buttons.map(w => w.spec.text), ['Start now', 'Back']);
    for (const { spec } of buttons) {
      for (const x of [spec.x, spec.x + spec.w]) for (const y of [spec.y, spec.y + spec.h]) {
        assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
      }
    }
    p.startFromReady();
    if (mode === 'Indoor') assert.equal(p.session.plan, plan);
    p.show('setup');
    assert.ok(p.widgets.some(w => w.spec.text === 'Save setup'));
    assert.equal(p.widgets.some(w => w.spec.text === 'Signals'), false);
  }
});

test('Hangboard Home/setup, offline edits, phone/library preview and template return preserve the chosen plan', async () => {
  const p = hangPage();
  p.show('home');
  assert.deepEqual(p.widgets.filter(w => w.type === 'button').map(w => w.spec.text), ['Indoor', 'Bouldering', 'Outdoor', 'Hangboard', 'Logbook', 'More']);
  click(p, 'Hangboard');
  assert.equal(p.session, null);
  assert.equal(p.checkpoints.length, 0);
  click(p, 'Hang: 10s'); click(p, '+'); click(p, 'Done');
  assert.equal(p.setup.plan.exercises[0].climbSeconds, 15);
  click(p, 'Preview');
  const remote = hangPlan({ name: 'Phone holds', reps: 1 });
  p.request = async () => ({ plan: remote });
  await p.loadWorkout();
  assert.equal(p.setup.plan.exercises[0].name, 'Phone holds');
  p.render();
  assert.ok(p.widgets.some(w => w.spec.text === 'Step 1/1 · 1 round'));
  p.records.set('climb-workouts', JSON.stringify([{ name: 'Saved holds', plan: remote }]));
  click(p, 'Library');
  p.useLibraryWorkout('Saved holds');
  assert.equal(p.view, 'workout');
  assert.equal(p.setup.plan.exercises[0].name, 'Phone holds');
  click(p, 'Template');
  assert.equal(p.setup.plan.exercises[0].name, 'Hang');
  assert.equal(p.setup.plan.exercises[0].climbSeconds, 15);
  assert.equal(p.acceptPlan({ discipline: 'boulder', system: 'V', grade: 'V1', reps: 1, restSeconds: 0 }), false);
});

test('Hangboard countdown, cues, HR freshness, trace and exact completion never manufacture climbs', t => {
  let now = 0, vibrations = 0;
  const sounds = [];
  t.mock.method(Date, 'now', () => now);
  const p = hangPage({ playCue: stage => sounds.push(stage), Vibrator: class { start() { vibrations++; } stop() {} } });
  p.acceptPlan(hangPlan()); p.hangSound = true; p.beginHang();
  assert.equal(p.dynamic.hangStage.value, 'Ready');
  p.sample({ heartRate: 95 });
  for (now = 1000; now <= 10000; now += 1000) p.tick();
  assert.equal(p.session.phase, 'paused');
  assert.equal(p.session.pausedAt, 10000);
  assert.equal(hangProgress(p.session, now).elapsedMs, 10000);
  assert.deepEqual(sounds, ['Hang', 'Rest', 'Hang', 'Complete']);
  assert.equal(vibrations, 4);
  assert.equal(p.dynamic.hangStage.value, 'Complete');
  assert.match(p.dynamic.hangHR.value, /^Rep 2\/2 · — bpm$/);
  assert.equal(p.session.hrCount, 1);
  assert.ok(p.session.trace.length > 0);
  assert.equal(p.session.attempts.length, 0);
  assert.equal(p.session.current, null);
  assert.equal(p.session.grade, null);
  assert.equal(p.session.gps, undefined);
  now = 60000; p.tick();
  assert.equal(hangProgress(p.session, now).elapsedMs, 10000);
  assert.equal(vibrations, 4);
  click(p, 'Save & finish'); click(p, 'Save & finish');
  assert.equal(p.saved.finishedAt, 10000);
  assert.equal(p.saved.pauses, undefined);
  assert.equal(getTotals(p.saved, now).totalDuration, 10000);
  assert.equal(p.saved.attempts.length, 0);
  assert.equal(p.view, 'summary');
});

test('Hangboard complete/save at same tick adds no zero-length FIT pause and early paused finish stays frozen', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const p = hangPage(); p.acceptPlan(hangPlan({ reps: 1 })); p.beginHang();
  now = 7000; p.tick();
  click(p, 'Save & finish'); click(p, 'Save & finish');
  assert.equal(p.saved.finishedAt, 7000);
  assert.equal(p.saved.pauses, undefined);
  const early = hangPage(); early.acceptPlan(hangPlan()); early.beginHang();
  now += 6000; early.toggleHangPause();
  const at = now; now += 30000;
  early.show('finish'); click(early, 'Keep tracking');
  assert.equal(early.session.phase, 'paused');
  early.show('finish'); click(early, 'Save & finish');
  assert.equal(early.saved.finishedAt, at);
  assert.equal(hangProgress(early.saved, now).hangMs, 1000);
  assert.equal(early.saved.pauses, undefined);
});

test('Hangboard focus loss, destruction and recovery freeze at the last durable checkpoint until explicit resume', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const p = hangPage(); p.acceptPlan(hangPlan()); p.beginHang();
  now = 6000; p.tick(); p.persist();
  const checkpoint = JSON.parse(JSON.stringify(p.checkpoints.at(-1)));
  now = 60000;
  const recovered = hangPage({ current: checkpoint });
  assert.equal(recovered.session.phase, 'paused');
  assert.equal(recovered.session.pausedAt, 6000);
  recovered.onResume(); recovered.tick();
  assert.equal(hangProgress(recovered.session, now).elapsedMs, 6000);
  click(recovered, 'Resume');
  now += 500; recovered.onPause();
  assert.equal(hangProgress(recovered.session, now).elapsedMs, 6500);
  const stale = recovered.widgets.find(w => w.spec.text === 'Pause');
  now += 10000; if (stale) stale.spec.click_func();
  assert.equal(recovered.session.phase, 'paused');
  recovered.onResume(); click(recovered, 'Resume');
  now += 100; recovered.onDestroy();
  assert.equal(recovered.checkpoints.at(-1).phase, 'paused');
  assert.equal(hangProgress(recovered.checkpoints.at(-1), now).elapsedMs, 6600);
});

test('Hangboard keys block climb, route, Data and background controls; countdown rounds across minutes', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const p = hangPage(); p.acceptPlan(hangPlan({ climbSeconds: 60 })); p.beginHang();
  now = 5600; p.tick();
  assert.equal(p.dynamic.hangClock.value, '1:00');
  p.handleKey('SELECT', 'CLICK'); assert.equal(p.session.phase, 'paused');
  p.handleKey('BACK', 'CLICK'); assert.equal(p.view, 'hangControls');
  p.handleKey('BACK', 'CLICK'); assert.equal(p.view, 'live');
  p.handleKey('UP', 'CLICK'); assert.equal(p.view, 'live');
  p.show('gps'); p.show('setup'); p.toggleClimb(); p.confirmBackground();
  assert.equal(p.view, 'live'); assert.equal(p.session.current, null);
  assert.equal(p.session.attempts.length, 0);
});

test('Hangboard pre-start phone/sound opt-ins survive reset only by explicit choice and cues stop safely', t => {
  let now = 0, stopped = 0;
  const played = [];
  t.mock.method(Date, 'now', () => now);
  const p = hangPage({ stopCue() { stopped++; }, playCue(stage) { played.push(stage); } });
  click(p, 'Options'); click(p, 'Sound: Off'); click(p, 'Live phone: Off');
  click(p, 'Live phone: Off');
  assert.equal(p.hangPhone, true); assert.equal(p.livePhone, false);
  assert.equal(p.dynamic.phoneStatus.value, 'Connects after Begin session');
  click(p, 'Back'); click(p, 'Back');
  p.acceptPlan(hangPlan()); click(p, 'Begin session');
  assert.equal(p.livePhone, true); assert.equal(p.session.livePhone, undefined);
  assert.equal(p.session.hangSound, true);
  now = 4000; p.tick(); now = 5000; p.tick();
  assert.deepEqual(played, ['Hang']);
  const before = stopped;
  p.toggleHangPause(); assert.ok(stopped > before);
  now += 10000; p.toggleHangPause();
  now += 1000; p.tick(); now += 1000; p.tick();
  assert.equal(played.at(-1), 'Rest');
  p.show('hangControls'); click(p, 'Sound: On');
  assert.equal(p.session.hangSound, false);
  p.onDestroy(); assert.ok(stopped > before);
});

test('Live phone sends fresh and paused frozen frames in all modes, closes on focus loss and ignores late acknowledgement', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['Indoor', 'Boulder', 'Outdoor', 'Hangboard']) {
    const p = mode === 'Hangboard' ? hangPage() : page();
    if (mode === 'Hangboard') { p.acceptPlan(hangPlan()); p.beginHang(); }
    else p.session = createSession(mode, now);
    const requests = [];
    p.request = async (data, options) => { requests.push(data); assert.equal(options.timeout, 3000); return { watching: true }; };
    p.sample({ heartRate: 100, altitude: 0 }); p.togglePhone(); p.tick(); await Promise.resolve();
    const frame = requests[0].frame;
    assert.equal(frame.mode, mode); assert.equal(frame.heartRate, 100); assert.equal(frame.altitude, 0);
    assert.equal(frame.phase, 'rest');
    assert.equal('point' in frame || 'gps' in frame || 'routeName' in frame || 'attemptList' in frame, false);
    now += 1000; pauseSession(p.session, now); p.persist();
    now += 1000; p.tick(); await Promise.resolve();
    const frozen = requests.at(-1).frame;
    assert.equal(frozen.phase, 'paused'); assert.equal(frozen.heartRate, null); assert.equal(frozen.altitude, null);
    const duration = frozen.elapsedMs;
    now += 1000; p.tick(); await Promise.resolve();
    assert.equal(requests.at(-1).frame.elapsedMs, duration);
    p.onPause(); await Promise.resolve();
    assert.equal(p.livePhone, false);
    assert.deepEqual(Object.keys(requests.at(-1).frame).sort(), ['at', 'closed', 'startedAt']);
  }
  const p = page(); p.session = createSession('Indoor', now);
  let ack; const frames = [];
  p.request = data => { frames.push(data.frame); return frames.length === 1 ? new Promise(resolve => { ack = resolve; }) : Promise.resolve({ watching: true }); };
  p.togglePhone(); p.tick(); p.onPause();
  ack({ watching: true }); await Promise.resolve(); await Promise.resolve();
  assert.equal(p.phoneStatus, 'Phone live off');
  assert.equal(frames.at(-1).closed, true);
});

test('GPS wall rejection clears live position before maps/pins and reset discards previous wall state', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const { p, gps } = signalsPage({ setup: { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.9', gpsEnabled: true } });
  p.saveSetup(); gps();
  assert.ok(p.position);
  startAttempt(p.session, now);
  p.session.current.point = { ...p.position };
  p.geolocation.getLatitude = () => 38.7;
  now += 1000; gps();
  assert.equal(p.position, null); assert.equal(p.liveFix(), null);
  const count = (p.session.gps.pins || []).length;
  p.saveGpsPin(); assert.equal((p.session.gps.pins || []).length, count);
  p.stopGps(); assert.deepEqual(p.wallState, {});
});

test('Hangboard views keep round button bounds, short names, one live update per tick and useful history rows', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const p = hangPage({ index: [{ id: '1', mode: 'Hangboard', count: 0 }, { id: '2', mode: 'Indoor', count: 3 }] });
  const check = () => {
    const buttons = p.widgets.filter(w => w.type === 'button').map(w => w.spec);
    buttons.forEach(b => {
      for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, b.text);
    });
    buttons.forEach((a, i) => buttons.slice(i + 1).forEach(b => {
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, a.text + '/' + b.text);
    }));
  };
  check(); p.show('home'); check(); p.openHangSetup();
  p.show('hangControls'); check(); p.show('phone'); check(); p.back();
  p.acceptPlan(hangPlan({ name: 'WWWWWWWWWWWWWWWWWWWWWWWW' }));
  p.show('workout'); check(); p.beginHang(); check();
  assert.ok(p.dynamic.hangName.value.length <= 13);
  const update = p.updateHang;
  let updates = 0;
  p.updateHang = function(at) { updates++; return update.call(this, at); };
  now = 1000; p.tick(); assert.equal(updates, 1);
  p.show('hangControls'); updates = 0;
  now = 2000; p.tick(); assert.equal(updates, 0);
  p.onDestroy(); p.session = null; p.show('history');
  const labels = p.widgets.filter(w => w.type === 'button').map(w => w.spec.text);
  assert.ok(labels.some(label => label.endsWith('· Hangboard')));
  assert.ok(labels.some(label => label.endsWith('· Indoor · 3')));
});

test('Live phone status updates dynamically and closing covers replacement, finish, background and destruction', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = hangPage(); p.beginHang(); p.show('phone');
  p.phoneStatus = 'Phone unavailable'; now += 1000; p.tick();
  assert.equal(p.dynamic.phoneStatus.value, 'Phone unavailable');
  p.onPause(); p.phoneStatus = 'Late'; p.tick();
  assert.equal(p.dynamic.phoneStatus.value, 'Phone unavailable');
  for (const leave of [p => p.resetSessionState(), p => p.onDestroy(), p => {
    p.view = 'background'; p.confirmBackground();
  }, p => {
    p.view = 'finish'; p.finishView(); p.saveAction();
  }]) {
    const frames = [];
    const q = page({ background: { start() {}, stop() {} } });
    q.session = createSession('Indoor', now);
    q.request = async data => { if (data.method === 'climbLive') frames.push(data.frame); return { watching: true, ok: true }; };
    q.togglePhone(); q.tick(); await Promise.resolve();
    q.text = () => {};
    q.button = (label, _, action) => { if (label === 'Save & finish') q.saveAction = action; };
    leave(q); await Promise.resolve();
    assert.equal(q.livePhone, false);
    assert.equal(frames.at(-1).closed, true);
  }
});

test('voice settings use real native views, persist per app and cancel stale controls in every mode', () => {
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Boulder', 'Outdoor', 'Hangboard']) {
    const disk = new Map(), spoken = [];
    let fail = false;
    const storage = { getItem: key => disk.get(key), removeItem: key => disk.delete(key),
      setItem(key, value) { if (fail && key === 'climb-voice') throw Error('Private storage details'); disk.set(key, value); } };
    const options = { extension, historyStorage: storage, playVoice: (...args) => spoken.push(args) };
    const h = inputDevice(options), p = h.p;
    assert.equal(p.voiceLanguage, '');
    click(p, mode === 'Boulder' ? 'Bouldering' : mode);
    if (mode === 'Hangboard') click(p, 'Options');
    else { click(p, 'Display'); click(p, 'Alerts: 0'); }
    const origin = p.view;
    click(p, 'Voice');
    assert.equal(p.view, 'voice');
    assert.equal(p.session, null);
    const buttons = p.widgets.filter(w => w.type === 'button');
    for (const { spec: b } of buttons) {
      for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h])
        assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, b.text);
      for (const { spec: other } of buttons) if (b !== other)
        assert.ok(b.x + b.w <= other.x || other.x + other.w <= b.x || b.y + b.h <= other.y || other.y + other.h <= b.y, b.text);
    }
    click(p, 'English');
    assert.equal(disk.get('climb-voice'), 'en');
    assert.deepEqual(spoken, []);
    click(p, 'Try voice');
    assert.deepEqual(spoken, [['en', 'preview']]);
    const stale = p.widgets.find(w => w.spec.text === 'Español').spec.click_func;
    if (extension) click(p, 'Back');
    else h.key('BACK');
    assert.equal(p.view, origin);
    stale(); assert.equal(p.voiceLanguage, 'en');
    p.onDestroy();
    const q = inputDevice(options).p;
    assert.equal(q.voiceLanguage, 'en');
    click(q, mode === 'Boulder' ? 'Bouldering' : mode);
    click(q, 'Begin session');
    q.show(mode === 'Hangboard' ? 'hangControls' : 'displayAlerts'); click(q, 'Voice');
    fail = true; click(q, 'Español');
    assert.equal(q.voiceLanguage, '');
    assert.ok(q.widgets.some(w => w.spec.text === 'Check setting · muted now'));
    assert.equal(q.widgets.some(w => /Private storage/.test(w.spec.text)), false);
    fail = false; click(q, 'English'); click(q, 'Off');
    assert.equal(disk.get('climb-voice'), '');
    assert.equal(q.speakAlert('time'), false);
    assert.equal('voiceLanguage' in q.session, false);
    assert.equal('voice' in q.session, false);
    q.onPause(); stale(); q.onDestroy();
  }
});

test('natural Hangboard completion keeps real pending final speech and tones audible through auto freeze in both apps', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) for (const language of ['', 'en']) {
    now = 0;
    const players = [];
    const { p } = inputDevice({ extension, mediaCreate() {
      const listeners = new Map();
      const player = { event: { STOP: 'stop', COMPLETE: 'complete', PREPARE: 'prepare', PLAY: 'play' }, source: { FILE: 'file' },
        starts: 0, stops: 0, prepares: 0,
        addEventListener(event, callback) { listeners.set(event, callback); },
        setSource(_, value) { this.file = value.file; },
        prepare() { this.prepares++; }, start() { this.starts++; }, stop() { this.stops++; },
        ready() { listeners.get('prepare')(true); } };
      players.push(player); return player;
    } });
    click(p, 'Hangboard');
    p.acceptPlan(hangPlan());
    p.voiceLanguage = language;
    p.hangSound = true;
    click(p, 'Begin session');
    for (now = 4000; now <= 10000; now += 1000) p.tick();
    const final = players.at(-1);
    assert.equal(final.file, language ? 'raw/en-complete.mp3' : 'raw/rest.mp3');
    assert.equal(final.prepares, 1);
    assert.equal(final.starts, 0);
    assert.equal(final.stops, 0);
    assert.equal(p.session.phase, 'paused');
    assert.equal(p.session.pausedAt, 10000);
    now = 11000; p.tick();
    assert.equal(players.at(-1), final);
    assert.equal(final.stops, 0);
    final.ready(); final.ready();
    assert.equal(final.starts, 1);
    p.onPause();
    assert.equal(final.stops, 1);
    assert.equal(p.session.pausedAt, 10000);
    p.onDestroy();
  }
});

test('real activity, pressure, nutrition and workout boundaries speak exact cue ids once in both apps', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    now = 1000;
    const cues = [];
    const { p } = inputDevice({ extension, playVoice: (language, cue) => cues.push([language, cue]) });
    click(p, 'Outdoor'); click(p, 'Begin session'); p.voiceLanguage = 'en';
    p.activityProfile = validateActivity({ alerts: { timeMinutes: 1, lowHr: 100 } });
    p.tick(); now += 60000; p.tick(); p.tick();
    assert.deepEqual(cues, [['en', 'time']]);
    now += 6000;
    for (let i = 0; i <= 5; i++) { p.hr = 80; p.hrAt = now; p.tick(); now += 1000; }
    assert.deepEqual(cues.at(-1), ['en', 'hr-low']);
    const count = cues.length;
    now += 6000; p.tick(); assert.equal(cues.length, count, 'stale HR is not replayed');
    p.session.pressureAlert = true;
    let hPa = 1000;
    p.barometer = { getAirPressure: () => hPa };
    p.pollPressure(); now += 60000; hPa = 995; p.pollPressure(); p.pollPressure();
    assert.deepEqual(cues.at(-1), ['en', 'pressure']);
    p.session.nutritionMinutes = 1; p.initializeNutrition();
    now += 60000; p.checkSessionControls(now); p.checkSessionControls(now);
    assert.deepEqual(cues.at(-1), ['en', 'nutrition']);
    p.pauseTracking(now);
    assert.equal(p.speakAlert('time'), false);
    p.onDestroy();

    now += 10000;
    const q = inputDevice({ extension, playVoice: (language, cue) => cues.push([language, cue]),
      Vibrator: class { stop() {} start() {} } }).p;
    click(q, 'Bouldering'); click(q, 'Begin session'); q.voiceLanguage = 'en';
    q.session.plan = { rounds: 1, exercises: [{ discipline: 'boulder', system: 'V', grade: q.session.grade, reps: 2, restSeconds: 3, climbSeconds: 3 }] };
    q.session.planStartedAt = now;
    q.toggleClimb(); now += 3000; q.tick(); q.tick();
    assert.deepEqual(cues.at(-1), ['en', 'target']);
    q.toggleClimb(); now += 3000; q.tick(); q.tick();
    assert.deepEqual(cues.at(-1), ['en', 'ready']);
    assert.equal(cues.filter(([, cue]) => cue === 'target').length, 1);
    assert.equal(cues.filter(([, cue]) => cue === 'ready').length, 1);
    cues.length = 0; q.onDestroy();
  }
});

test('voice pacing and cleanup block stale, paused, hidden and recording playback without changing legacy tones', t => {
  let now = 1000, stopped = 0;
  const cues = [];
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension, stopCue() { stopped++; }, playVoice: (_, cue) => cues.push(cue),
      start: () => () => {} });
    click(p, 'Indoor'); click(p, 'Begin session');
    assert.equal(p.speakAlert('time'), false);
    p.voiceLanguage = 'fr';
    assert.equal(p.speakAlert('time'), true);
    assert.equal(p.speakAlert('distance'), false);
    assert.equal(p.speakAlert('lap'), true);
    const before = stopped;
    p.show('displayAlerts'); click(p, 'Voice');
    assert.ok(stopped > before);
    assert.equal(p.speakAlert('lap'), false);
    click(p, 'Back');
    p.pauseTracking(); assert.ok(stopped > before + 1);
    assert.equal(p.speakAlert('lap'), false);
    p.resumeTracking(); p.show('live'); now += 3000;
    p.openNote(p.session, 'live'); click(p, 'Record');
    const recordingStops = stopped;
    assert.equal(p.speakAlert('lap'), false);
    p.onPause(); assert.ok(stopped > recordingStops);
    assert.equal(p.speakAlert('lap'), false);
    p.onDestroy(); assert.equal(p.speakAlert('lap'), false);
  }
});

test('real Mountain cadence and travel laps speak through the existing alert priority without extra samples or replay', t => {
  let now = 1000, steps = 0;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) for (const priority of [false, true]) {
    const cues = [];
    const { p } = inputDevice({ extension, Step: class { getCurrent() { return steps; } },
      playVoice: (_, cue) => cues.push(cue) });
    click(p, 'More'); click(p, 'Mountain'); click(p, 'Begin session');
    p.voiceLanguage = 'en';
    p.activityProfile = validateActivity({ alerts: { lowCadence: 100 } });
    if (priority) { p.activityNotice = 'High HR'; p.activityNoticeUntil = now + 20000; }
    for (let i = 0; i < 13; i++) { steps++; p.tick(); now += 1000; }
    assert.deepEqual(cues, priority ? [] : ['cadence-low']);
    p.activityNoticeUntil = 0;
    for (let i = 0; i < 3; i++) { steps++; p.tick(); now += 1000; }
    assert.deepEqual(cues, priority ? [] : ['cadence-low'], 'suppressed alerts do not replay');
    p.travelLap();
    assert.equal(cues.at(-1), 'lap');
    assert.equal(p.session.travelLaps.length, 1);
    p.onDestroy();

    const automatic = [];
    const q = inputDevice({ extension, playVoice: (_, cue) => automatic.push(cue),
      recordTrace(s, at) { s.phaseStats.approach = { distanceM: 120, gpsCount: 2 }; s.phaseGpsAt = at; return true; } }).p;
    click(q, 'More'); click(q, 'Mountain'); click(q, 'Begin session');
    q.voiceLanguage = 'en'; q.activityProfile = validateActivity({ alerts: { autoLapM: 100 } });
    if (priority) { q.activityNotice = 'High HR'; q.activityNoticeUntil = now + 5000; }
    q.locked = true; now += 1000; q.tick(); q.tick();
    assert.deepEqual(automatic, priority ? [] : ['auto-lap']);
    assert.equal(q.session.travelLaps.length, 1);
    q.onDestroy();
  }
});

test('voice stops on preview exit, Music, background, finish and teardown without starting audio from stale controls', () => {
  for (const extension of [false, true]) {
    let stops = 0;
    const h = inputDevice({ extension, stopCue() { stops++; }, playVoice() {},
      background: { start() {}, stop() {} }, launchApp() {} });
    const p = h.p;
    click(p, 'Indoor'); click(p, 'Begin session'); p.voiceLanguage = 'en';
    p.show('displayAlerts'); click(p, 'Voice'); click(p, 'Try voice');
    const stale = p.widgets.find(w => w.spec.text === 'Try voice').spec.click_func;
    const previewStops = stops;
    click(p, 'Back');
    assert.equal(stops, previewStops + 1);
    stale(); assert.equal(stops, previewStops + 1);
    if (!extension) {
      p.musicSession = p.session; p.show('music');
      p.confirmMusic();
      assert.ok(stops > previewStops + 1);
      p.resumeTracking();
      p.show('background');
      const before = stops; p.confirmBackground();
      assert.ok(stops > before);
      p.cancelBackground();
    }
    p.show('finish');
    const beforeFinish = stops;
    click(p, 'Save & finish');
    assert.ok(stops > beforeFinish);
    const beforeDestroy = stops;
    p.onDestroy();
    assert.ok(stops > beforeDestroy);
  }
});

test('Hangboard cues default off, skip stale boundaries and do not cancel the final sound on completion', t => {
  let now = 0, stopped = 0;
  const sounds = [];
  t.mock.method(Date, 'now', () => now);
  const p = hangPage({ playCue: stage => sounds.push(stage), stopCue() { stopped++; } });
  p.acceptPlan(hangPlan()); p.beginHang();
  assert.equal(p.session.hangSound, false);
  now = 4000; p.tick(); now = 5000; p.tick(); assert.deepEqual(sounds, []);
  p.session.hangSound = true;
  now = 9000; p.tick(); assert.deepEqual(sounds, []);
  const before = stopped;
  now = 10000; p.tick(); assert.deepEqual(sounds, ['Complete']);
  assert.equal(stopped, before);
  now = 11000; p.tick(); assert.deepEqual(sounds, ['Complete']);
});

test('Live map is a separate opt-in only on active GPS Outdoor/Boulder phone screens in both app variants', () => {
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
    const workout = () => {}; workout.reset = () => {};
    const p = page({ workout: extension ? workout : null,
      createWidget(type, spec) { return { type, spec, setProperty() {} }; } });
    p.render = p.renderPage;
    p.session = createSession(mode, 0);
    p.setup = { mode };
    p.workoutForeground = extension;
    p.gpsEnabled = true;
    p.syncGps = () => {};
    p.livePhone = true;
    p.show('phone');
    const eligible = ['Outdoor', 'Boulder'].includes(mode);
    assert.equal(p.widgets.some(w => w.spec.text === 'Live map: Off'), eligible);
    if (eligible) {
      click(p, 'Live map: Off');
      assert.equal(p.liveMap, true);
      assert.equal(p.livePhone, true); assert.equal(p.gpsEnabled, true);
      assert.equal(p.session.liveMap, undefined);
      click(p, 'Live map: On'); assert.equal(p.liveMap, false);
      p.livePhone = false; p.render();
      assert.equal(p.widgets.some(w => /^Live map:/.test(w.spec.text)), false);
      p.livePhone = true; p.gpsEnabled = false; p.render();
      assert.equal(p.widgets.some(w => /^Live map:/.test(w.spec.text)), false);
    }
  }
});

test('Live map pause/GPS-off and recovery clear only map sharing, while paused scalar metrics continue', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const frames = [];
  const p = page(); p.session = createSession('Outdoor', now);
  p.gpsEnabled = true; p.livePhone = true; p.liveMap = true;
  p.request = async data => { frames.push(data.frame); return { watching: true }; };
  p.tick(); await Promise.resolve();
  now += 1000; pauseSession(p.session, now); p.persist();
  assert.equal(p.liveMap, false); assert.equal(p.livePhone, true);
  now += 1000; p.tick(); await Promise.resolve();
  assert.equal(frames.at(-1).phase, 'paused'); assert.equal(frames.at(-1).map, undefined);
  resumeSession(p.session, now); p.liveMap = true; p.gpsEnabled = false; p.syncGps();
  assert.equal(p.liveMap, false); assert.equal(p.livePhone, true);
  const q = page({ current: p.session }); q.liveMap = true; q.build();
  assert.equal(q.liveMap, false); assert.equal(q.livePhone, false);
  for (const leave of [q => q.onPause(), q => q.onDestroy(), q => q.resetSessionState(), q => q.closePhone(), q => {
    q.view = 'background'; q.confirmBackground();
  }]) {
    const q = page({ background: { start() {}, stop() {} } });
    q.session = createSession('Outdoor', now);
    q.livePhone = true; q.liveMap = true;
    leave(q); assert.equal(q.liveMap, false);
  }
});

test('Live map phone disclosure fits circle, refreshes eligibility, and stale map taps cannot re-enable it', () => {
  const p = page({ createWidget(type, spec) { return { type, spec, setProperty() {} }; } });
  p.render = p.renderPage; p.session = createSession('Outdoor', 0); p.setup = { mode: 'Outdoor' };
  p.gpsEnabled = true; p.livePhone = true; p.syncGps = () => {};
  p.show('phone');
  const labels = p.widgets.map(w => w.spec.text);
  assert.ok(labels.includes('Share current GPS, trailhead & pins'));
  assert.ok(labels.includes('Phone can save pins'));
  const buttons = p.widgets.filter(w => w.type === 'button').map(w => w.spec);
  for (const b of buttons) for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) {
    assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
  }
  const sorted = p.widgets.filter(w => ['text', 'button'].includes(w.type)).map(w => w.spec).sort((a, b) => a.y - b.y);
  sorted.slice(1).forEach((w, i) => assert.ok(sorted[i].y + sorted[i].h <= w.y, `${sorted[i].text}/${w.text}`));
  const stale = buttons.find(b => b.text === 'Live map: Off');
  p.gpsEnabled = false; stale.click_func(); assert.equal(p.liveMap, undefined);
  p.updatePhoneView(); assert.equal(p.widgets.some(w => /^Live map:/.test(w.spec.text)), false);
  p.gpsEnabled = true; p.updatePhoneView();
  assert.ok(p.widgets.some(w => w.spec.text === 'Live map: Off'));
  pauseSession(p.session, Date.now()); p.persist(); p.updatePhoneView();
  assert.equal(p.widgets.some(w => /^Live map:/.test(w.spec.text)), false);
  assert.equal(p.livePhone, true);
});

test('saved pin names stay compact in GPS and per-pin memo views without changing Pin N identity', () => {
  for (const extension of [false, true]) {
    const workout = () => {}; workout.reset = () => {};
    const p = page({ workout: extension ? workout : null });
    p.workoutForeground = extension;
    p.session = createSession('Outdoor', 0);
    p.session.gps = { start: { lat: 1, lon: 1 }, pins: [
      { lat: 1, lon: 1, name: 'Water' }, { lat: 1, lon: 1, name: 'WWWWWWWWWWWWWWWWWWWWWWWW' }, { lat: 1, lon: 1 }
    ] };
    p.targetPin = 0;
    const values = {};
    p.text = (text, y, size, _, key) => { if (key) p.dynamic[key] = { setProperty(_, value) { values[key] = value; } }; };
    const actions = new Map(); p.button = (label, _, action) => actions.set(label, action);
    p.gpsView();
    assert.match(values.gpsRange, /^Pin 1 ·/); assert.equal(values.gpsPinName, 'Water · straight line');
    actions.get('Next target')(); assert.match(values.gpsRange, /^Pin 2 ·/);
    assert.equal(values.gpsPinName, 'WWWWWWWWWW… · straight line');
    actions.get('Next target')(); assert.equal(values.gpsPinName, 'Straight line · not a trail route');
    p.openNote(p.session, 'gps'); p.notePin = 1;
    const text = []; p.text = (label, y) => text.push([label, y]); p.noteView();
    assert.ok(actions.has('Pin 1')); assert.ok(text.some(([label, y]) => label === 'Water' && y === 158));
    actions.get('Pin 1')(); p.noteView(); assert.ok(actions.has('Pin 2'));
    assert.ok(text.some(([label]) => label === 'WWWWWWWWWWWW…'));
    p.notePin = 0; p.noteView(); assert.ok(actions.has('Session'));
  }
});

test('real Live sender shares a map only with both opt-ins and erases it on pause in both app variants', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) for (const mode of ['Outdoor', 'Boulder']) {
    const workout = () => {}; workout.reset = () => {};
    const p = page({ workout: extension ? workout : null });
    p.workoutForeground = extension;
    p.session = createSession(mode, now);
    p.session.gps = { start: { lat: 37, lon: -122 }, pins: [{ lat: 37.001, lon: -122 }] };
    p.gpsEnabled = true;
    p.liveFix = () => ({ lat: 37.002, lon: -122 }); p.fixAt = now;
    const frames = [];
    p.request = async data => { frames.push(data.frame); return { watching: true }; };
    p.toggleLiveMap(); assert.equal(p.liveMap, false); assert.equal(p.livePhone, undefined);
    p.togglePhone(); p.tick(); await Promise.resolve();
    assert.equal(frames.at(-1).map, undefined);
    p.toggleLiveMap(); assert.equal(p.liveMap, true);
    now += 1000; p.tick(); await Promise.resolve();
    assert.deepEqual(frames.at(-1).map, {
      fix: { lat: 37.002, lon: -122 }, fixAt: now - 1000,
      start: { lat: 37, lon: -122 }, pins: [{ lat: 37.001, lon: -122 }]
    });
    pauseSession(p.session, now); p.persist();
    now += 1000; p.tick(); await Promise.resolve();
    assert.equal(p.liveMap, false); assert.equal(p.livePhone, true);
    assert.equal(frames.at(-1).phase, 'paused'); assert.equal(frames.at(-1).map, undefined);
    assert.equal(frames.at(-1).heartRate, null); assert.equal(frames.at(-1).altitude, null);
  }
});

test('Pin tools cycles shared kinds and saves local categorized or instant pins with journal time and no request ID', t => {
  const now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = pinPage();
  click(p, 'Add pin');
  assert.deepEqual(p.session.gps.pins[0], { lat: 37.7, lon: -122.4, at: now });
  click(p, 'Pin tools');
  for (const kind of pinKinds) {
    assert.ok(p.widgets.some(w => w.spec.text === `Kind: ${kind}`));
    click(p, `Kind: ${kind}`);
  }
  click(p, 'Kind: Pin'); click(p, 'Add categorized pin');
  assert.deepEqual(p.session.gps.pins[1], { lat: 37.7, lon: -122.4, kind: 'Water', name: 'Water', note: '', at: now });
  assert.equal(p.targetPin, 1);
  assert.match(p.gpsStatus, /Pin 2 saved/);
  assert.deepEqual(p.checkpoints.at(-1).gps.pins[1], p.session.gps.pins[1]);
  click(p, 'Back');
  assert.equal(p.view, 'gps');
  p.view = 'live'; p.session.backOther = 'GPS pin';
  p.handleKey('BACK', 'CLICK');
  assert.equal(p.session.gps.pins[2].at, now);
  assert.equal(p.session.gps.pins[2].id, undefined);
});

test('explicit Voice pin records directly in exactly the new slot and hardware Back stops recording to GPS', t => {
  t.mock.method(Date, 'now', () => 1000);
  for (const mode of ['Outdoor', 'Boulder']) for (const extension of [false, true]) {
    const workout = () => {}; workout.reset = () => {};
    const starts = [];
    let stopped = 0;
    const { p } = pinPage(mode, { workout: extension ? workout : null,
      start(id, action, done, pin) { starts.push([id, action, pin]); return () => { stopped++; done('Stopped'); }; } });
    click(p, 'Add pin');
    click(p, 'Pin tools');
    assert.equal(starts.length, 0);
    click(p, 'Kind: Pin'); click(p, 'Voice pin');
    assert.deepEqual(starts, [[p.session.startedAt, 'record', 2]]);
    assert.equal(p.notePin, 2); assert.equal(p.noteReturn, 'gps'); assert.equal(p.noteBusy, true);
    assert.ok(p.widgets.some(w => w.spec.text === 'Pin 2'));
    assert.ok(p.widgets.some(w => w.spec.text === 'Water'));
    assert.equal(p.session.gps.pins[1].id, undefined);
    if (extension) click(p, 'Back');
    else p.handleKey('BACK', 'CLICK');
    assert.equal(p.view, 'gps'); assert.equal(stopped, 1); assert.equal(p.noteBusy, false);
  }
});

test('pin persistence failure rolls back exact GPS slots and target without starting audio or losing remote IDs', () => {
  const starts = [];
  const { p } = pinPage('Outdoor', { start(...args) { starts.push(args); } });
  p.session.gps.pins.push({ lat: 1, lon: 2, id: 123, kind: 'Camp', name: 'Camp', note: '' });
  p.targetPin = 0;
  const original = p.session.gps;
  const persist = p.persist;
  p.persist = () => { throw Error('Storage full'); };
  click(p, 'Pin tools'); click(p, 'Voice pin');
  assert.equal(p.session.gps, original); assert.equal(p.session.gps.pins.length, 1);
  assert.equal(p.session.gps.pins[0].id, 123); assert.equal(p.targetPin, 0);
  assert.equal(p.view, 'pinTools'); assert.equal(starts.length, 0);
  assert.equal(p.dynamic.pinStatus.value, 'Pin not saved · retry');
  delete p.session.gps; p.targetPin = -1;
  click(p, 'Add categorized pin');
  assert.equal(p.session.gps, undefined); assert.equal(p.targetPin, -1);
  p.persist = persist;
  click(p, 'Add categorized pin');
  assert.equal(p.session.gps.pins.length, 1);
});

test('unavailable voice hardware retains the durable pin and reports failure without an active recording', () => {
  for (const throws of [false, true]) {
    const { p } = pinPage('Boulder', { start(_, action, done, pin) {
      assert.equal(action, 'record'); assert.equal(pin, 1);
      if (throws) throw Error('Unsupported');
      done('Audio unavailable on this watch'); return () => {};
    } });
    click(p, 'Pin tools'); click(p, 'Voice pin');
    assert.equal(p.session.gps.pins.length, 1);
    assert.equal(p.checkpoints.at(-1).gps.pins.length, 1);
    assert.equal(p.view, 'note'); assert.equal(p.notePin, 1);
    assert.equal(p.noteBusy, false); assert.match(p.noteMessage, /Audio unavailable/);
    click(p, 'Back'); assert.equal(p.view, 'gps');
  }
});

test('Voice pin rejects stale fixes, paused/GPS-off/full sessions and stale or replaced-session clicks', t => {
  let now = 1000, recordings = 0;
  t.mock.method(Date, 'now', () => now);
  for (const change of [
    p => { now += 16000; }, p => pauseSession(p.session, now), p => { p.gpsEnabled = false; },
    p => { p.session.gps.pins = Array.from({ length: 12 }, () => ({ lat: 1, lon: 2 })); },
    p => { p.focusLost = true; }, p => { p.alive = false; }
  ]) {
    const { p } = pinPage('Outdoor', { start() { recordings++; return () => {}; } });
    click(p, 'Pin tools'); const previous = p.session.gps.pins.length;
    change(p);
    const after = p.session.gps.pins.length;
    click(p, 'Voice pin');
    assert.equal(p.session.gps.pins.length, Math.max(previous, after));
    assert.equal(recordings, 0);
    if (p.alive && !p.focusLost) assert.match(p.gpsStatus, /required|limit/);
  }
  const { p } = pinPage('Outdoor', { start() { recordings++; } });
  click(p, 'Pin tools');
  const stale = p.widgets.find(w => w.spec.text === 'Voice pin');
  click(p, 'Back'); stale.spec.click_func(); assert.equal(p.session.gps.pins.length, 0);
  click(p, 'Pin tools');
  const previousSession = p.session;
  p.session = createSession('Outdoor', now);
  click(p, 'Voice pin'); click(p, 'Add categorized pin');
  assert.equal(p.session.gps, undefined); assert.equal(previousSession.gps.pins.length, 0);
  assert.equal(recordings, 0);
});

test('Pin tools manages existing memos and Boulder saved summary exposes voice notes while Indoor is unchanged', () => {
  const { p } = pinPage('Boulder');
  click(p, 'Add pin'); click(p, 'Pin tools'); click(p, 'Manage memos');
  assert.equal(p.notePin, 0); assert.equal(p.noteReturn, 'pinTools');
  click(p, 'Session'); assert.equal(p.notePin, 1);
  click(p, 'Back'); assert.equal(p.view, 'pinTools');
  p.saved = p.session; p.saved.finishedAt = Date.now(); p.session = null;
  p.show('summary'); click(p, 'Voice note');
  assert.equal(p.noteReturn, 'summary'); click(p, 'Back'); assert.equal(p.view, 'summary');
  p.saved = createSession('Indoor', 0); p.saved.finishedAt = 1000; p.render();
  assert.equal(p.widgets.some(w => w.spec.text === 'Voice note'), true);
  assert.ok(p.widgets.some(w => w.spec.text === 'Climbs & edits'));
});

test('GPS Pin tools and tool screen controls fit the circle with no row overlap in both app variants', () => {
  const check = p => {
    const controls = p.widgets.filter(w => w.type === 'button').map(w => w.spec);
    controls.forEach((a, i) => {
      for (const x of [a.x, a.x + a.w]) for (const y of [a.y, a.y + a.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, a.text);
      controls.slice(i + 1).forEach(b => assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.text}/${b.text}`));
    });
  };
  for (const mode of ['Outdoor', 'Boulder']) for (const extension of [false, true]) {
    const workout = () => {}; workout.reset = () => {};
    const { p } = pinPage(mode, { workout: extension ? workout : null });
    check(p); click(p, 'Pin tools'); check(p);
    const rows = p.widgets.filter(w => ['button', 'text'].includes(w.type)).map(w => w.spec).sort((a, b) => a.y - b.y);
    rows.slice(1).forEach((row, i) => assert.ok(rows[i].y + rows[i].h <= row.y));
  }
});

test('Voice pin focus loss stops its exact memo slot and rejects late audio completion without auto recording on return', () => {
  let completed, recordings = 0, stopped = 0;
  const { p } = pinPage('Boulder', { start(_, action, done, pin) {
    assert.equal(action, 'record'); assert.equal(pin, 1);
    recordings++; completed = done; return () => { stopped++; };
  } });
  click(p, 'Pin tools'); click(p, 'Voice pin');
  p.onPause();
  assert.equal(stopped, 1); assert.equal(p.noteBusy, false);
  assert.equal(p.session.gps.pins.length, 1);
  const message = p.noteMessage;
  completed('Late audio complete'); assert.equal(p.noteMessage, message);
  p.onResume(); assert.equal(recordings, 1); assert.equal(p.notePin, 1);
  click(p, 'Back'); assert.equal(p.view, 'gps');
  p.onDestroy(); assert.equal(stopped, 1);
});

test('watch journal pins share categories only inside Live map without promoting at to request ID', async t => {
  t.mock.method(Date, 'now', () => 1000);
  const { p } = pinPage();
  click(p, 'Pin tools'); click(p, 'Kind: Pin'); click(p, 'Add categorized pin');
  const frames = [];
  p.request = async data => { frames.push(data.frame); return { watching: true }; };
  p.togglePhone(); p.toggleLiveMap(); p.tick(); await Promise.resolve();
  assert.deepEqual(frames.at(-1).map.pins, [{ lat: 37.7, lon: -122.4, at: 1000, kind: 'Water', name: 'Water', note: '' }]);
  assert.equal(p.session.gps.pins[0].at, 1000);
  assert.equal(p.session.gps.pins[0].id, undefined);
  assert.equal(p.pinSession, undefined);
});

test('prelaunch Maps shares GPS row only in Outdoor/Boulder, preserves GPS choice and starts the chosen course once', () => {
  for (const extension of [false, true]) for (const mode of ['Outdoor', 'Boulder', 'Indoor']) {
    const workout = () => {}; workout.reset = () => {};
    const audio = { workout: extension ? workout : null,
      createWidget(type, spec) { return { type, spec, setProperty() {} }; } };
    const p = page(audio); p.render = p.renderPage;
    p.setup = { mode, discipline: mode === 'Outdoor' ? 'rock' : mode === 'Boulder' ? 'boulder' : 'lead', system: 'YDS', grade: '5.9', gpsEnabled: false };
    p.workoutForeground = extension;
    p.show('setupControls');
    assert.equal(p.widgets.some(w => w.spec.text === 'Maps'), mode !== 'Indoor');
    if (mode !== 'Indoor') {
      const gps = p.widgets.find(w => w.spec.text === 'GPS: Off').spec;
      const maps = p.widgets.find(w => w.spec.text === 'Maps').spec;
      assert.ok(gps.x + gps.w <= maps.x);
      click(p, 'Maps'); assert.equal(p.view, 'maps');
      p.setup.followCourse = true; p.back(); assert.equal(p.view, 'setupControls');
      assert.equal(p.setup.gpsEnabled, false);
      p.saveSetup();
      assert.equal(audio.courseStarts, 1); assert.equal(p.session.followCourse, undefined);
      assert.equal(p.session.gpsEnabled, false);
      p.saveSetup(); assert.equal(audio.courseStarts, 1);
    }
    const q = page(); q.setup = { mode, followCourse: true }; q.view = 'setup';
    q.show('home'); assert.equal(q.setup.followCourse, undefined);
  }
});

test('course tick precedes Data outside map and active notices respect pressure/activity priority and expire on live/lock', t => {
  let now = 0, buzzes = 0;
  t.mock.method(Date, 'now', () => now);
  const p = page({ tickCourse(at) {
    this.courseReading({ fix: { lat: 40, lon: 10 }, offTrack: true, nextWaypoint: { name: 'Water', metres: 5, ascent: 1 } }, at);
  } });
  p.session = createSession('Outdoor', 0); p.gpsEnabled = true; p.fixAt = 0;
  p.mapArea = { name: 'Crag', waypoints: [{ index: 1, name: 'Water' }] }; p.mapFollowing = 'approach'; p.mapDeviateAlert = true;
  p.liveFix = () => ({ lat: 40, lon: 10 });
  p.vibrator = { start() { buzzes++; }, stop() {} };
  p.view = 'live'; p.sampleData = () => {}; p.updateData = () => { assert.ok(p.courseReadingAt === now); };
  for (now = 0; now <= 11000; now += 1000) { p.fixAt = now; p.tick(); }
  assert.equal(buzzes, 1); assert.equal(p.reminderText(), 'Off course · check map');
  p.pressureNoticeUntil = now + 5000; assert.match(p.reminderText(), /Pressure/);
  p.pressureNoticeUntil = 0; p.activityNotice = 'HR'; p.activityNoticeUntil = now + 5000;
  assert.equal(p.reminderText(), 'HR'); p.activityNoticeUntil = 0;
  p.locked = true; p.dynamic.lockNotice = { setProperty(_, value) { assert.equal(value, 'Off course · check map'); } }; p.updateLocked();
  p.dynamic.lockNotice = null;
  now = 17000; assert.equal(p.reminderText(), '');
  p.view = 'data'; p.fixAt = now; p.tick();
});

test('course lifecycle clears pending readings and details, cancels loaders and delegates all map Back navigation', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const workout = () => {}; workout.reset = () => {};
    const p = page({ workout: extension ? workout : null });
    p.session = createSession('Outdoor', 0); p.workoutForeground = extension;
    p.gpsEnabled = true; p.fixAt = now; p.mapFollowing = 'approach'; p.mapArea = { name: 'Crag' };
    p.courseReading({ fix: { lat: 40, lon: 10 }, nextWaypoint: { name: 'Next' }, atWaypoint: { index: 0, name: 'Start', alert: true } }, now);
    p.areaRequest = {}; p.onPause();
    assert.equal(p.courseReadingAt, null); assert.equal(p.mapNextWaypoint, null); assert.equal(p.courseNotice, ''); assert.equal(p.areaRequest, null);
    assert.equal(p.mapFollowing, 'approach');
    p.onResume(); assert.equal(p.mapNextWaypoint, null);
    p.areaRequest = {}; p.view = 'maps'; p.show('live'); assert.equal(p.areaRequest, null);
    for (const view of ['maps', 'map', 'areaRoutes']) {
      p.view = view; p.back(); assert.equal(p.view, view === 'maps' ? 'gps' : 'maps');
    }
    p.view = 'gps'; p.text = () => {}; p.updateGps = () => {};
    let off;
    p.button = (label, _, action) => { if (label === 'GPS: On') off = action; };
    p.gpsView(); off(); assert.equal(p.mapFollowing, null);
    p.mapFollowing = 'return'; p.onDestroy(); assert.equal(p.mapFollowing, null);
  }
});

test('saved-course page cancels on navigation/blur/destroy and hardware Back follows selector levels in both variants', () => {
  for (const extension of [false, true]) {
    const workout = () => {}; workout.reset = () => {};
    const p = page({ workout: extension ? workout : null,
      createWidget(type, spec) { return { type, spec, setProperty() {} }; } });
    p.render = p.renderPage; p.setup = { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.9' }; p.workoutForeground = extension;
    p.openSavedCourses(); assert.equal(p.view, 'savedCourses');
    const controls = p.widgets.filter(w => w.type === 'button').map(w => w.spec);
    for (const control of controls) for (const x of [control.x, control.x + control.w]) for (const y of [control.y, control.y + control.h]) {
      assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
    }
    p.savedCourseName = 'Selected'; p.savedCourseConfirm = 'delete';
    p.back(); assert.equal(p.savedCourseConfirm, null); assert.equal(p.savedCourseName, 'Selected');
    p.back(); assert.equal(p.savedCourseName, null);
    p.back(); assert.equal(p.view, 'maps'); assert.equal(p.savedCourseContext, null);
    p.openSavedCourses(); p.show('setup'); assert.equal(p.savedCourseContext, null);
    p.openSavedCourses(); p.onPause(); assert.equal(p.savedCourseContext, null);
    p.onResume(); assert.equal(p.view, 'maps');
    p.openSavedCourses(); p.onDestroy(); assert.equal(p.savedCourseContext, null);
  }
});

test('explicit recovery hands off a single HR listener in every mode and variant without changing workout HR stats', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['Indoor', 'Boulder', 'Outdoor', 'Hangboard']) for (const extension of [false, true]) {
    const h = recoveryDevice(mode, extension); const p = h.p; const s = p.session;
    h.emit(150); now += 1000;
    if (mode === 'Hangboard') p.toggleHangPause();
    else { p.show('menu'); click(p, 'Pause'); }
    assert.equal(s.phase, 'paused'); assert.equal(h.listeners.size, 1); assert.equal(h.maxListeners(), 1);
    assert.deepEqual(p.recoveryState.record.samples, [[-1000, 150]]);
    assert.equal(s.recovery, undefined); assert.equal(p.writes.length, 0);
    const count = s.hrCount;
    now += 1000; h.emit(135); p.persist(); p.render(); p.screenPower();
    assert.equal(h.listeners.size, 1); assert.equal(s.hrCount, count); assert.equal(p.hr, null);
    click(p, 'Recovery'); assert.equal(p.view, 'recovery');
    assert.equal(p.dynamic.recoveryNow.value, 'Now 135 bpm');
    click(p, 'Stop'); assert.equal(s.phase, 'paused'); assert.equal(h.listeners.size, 0);
    const subscriptions = h.subscriptions();
    p.beginTrackingRecovery(s, s.pausedAt); assert.equal(h.subscriptions(), subscriptions);
    click(p, 'Back'); click(p, 'Resume');
    assert.equal(p.recoveryState, null); assert.equal(h.listeners.size, 1); assert.equal(s.phase, 'rest');
    assert.equal(h.maxListeners(), 1); p.onDestroy();
    assert.equal(h.listeners.size, 0); now += 1000;
  }
});

test('HR Recovery shows actual fresh readings, signed drops, AU load and Stop without stale HR or interpolation', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const h = recoveryDevice(); const p = h.p; h.emit(150);
  now = 2000; p.pauseTracking(); p.persist(); p.show('live'); click(p, 'Recovery');
  p.session.hrZones = { range: [80, 100, 120, 140, 160, 180], ms: [0, 60000, 0, 0, 0] };
  p.session.hrCoverageMs = 60000; p.render();
  assert.ok(p.widgets.some(w => w.spec.text === 'HR RECOVERY'));
  assert.ok(p.widgets.some(w => w.spec.text === 'Zone load 2 AU'));
  assert.equal(p.dynamic.recoveryStart.value, 'Start 150 bpm');
  now = 8001; p.tick(); assert.equal(p.dynamic.recoveryNow.value, 'Now — bpm');
  now = 62000; h.emit(160); p.tick();
  assert.equal(p.dynamic.recovery60.value, '1 min drop -10 bpm');
  assert.equal(p.dynamic.recovery120.value, '2 min drop — bpm');
  now = 122000; h.emit(130); p.tick();
  assert.equal(p.dynamic.recovery120.value, '2 min drop +20 bpm');
  assert.equal(p.dynamic.recoveryState.value, 'Complete');
  assert.equal(p.widgets.some(w => w.spec.text === 'Stop'), false);
  now += 5001; p.tick(); assert.equal(p.dynamic.recoveryNow.value, 'Now — bpm');
  assert.equal(p.session.hrCount, 1); assert.equal(h.maxListeners(), 1);
});

test('active finish saves/syncs immediately, then keeps recovery running without a session or initial baseline', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['Indoor', 'Boulder', 'Outdoor', 'Hangboard']) for (const extension of [false, true]) {
    const h = recoveryDevice(mode, extension); const p = h.p; const sent = [];
    p.request = data => { sent.push(data); return new Promise(() => {}); };
    now += 1000; p.show('finish'); click(p, 'Save & finish');
    assert.equal(p.session, null); assert.equal(p.view, 'summary');
    assert.equal(p.writes.length, 1); assert.equal(sent.length, 1);
    assert.equal(sent[0].method, 'saveClimb'); assert.equal(p.saved.recovery, undefined);
    assert.equal(h.listeners.size, 1); assert.equal(p.recoveryState.saved, true);
    const at = now; now += 3000; h.emit(120);
    click(p, 'Recovery'); p.tick();
    assert.equal(p.dynamic.recoveryNow.value, 'Now 120 bpm');
    assert.equal(p.dynamic.recoveryStart.value, 'Start 120 bpm');
    assert.equal(p.recoveryFor(p.saved).startedAt, at);
    p.onDestroy(); assert.equal(h.listeners.size, 0);
    await flushPromises(); now += 1000;
  }
});

test('automatic workout and Hangboard completion start recovery once, while restore and focus freezes do not', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const h = recoveryDevice('Boulder'); const p = h.p;
  Object.assign(p.session, { plan: { discipline: 'boulder', system: 'V', grade: 'V2', reps: 1, restSeconds: 0 },
    planStartedAt: now, planFinishPause: true, auto: true });
  for (const altitude of [100, 100, 102, 103, 104, 100, 100]) {
    h.emit(145); p.altitudeChanged(altitude); now += 1000;
  }
  assert.equal(p.session.phase, 'paused'); assert.equal(p.session.attempts.length, 1);
  assert.equal(p.session.attempts[0].unreviewed, true);
  const state = p.recoveryState; p.persist(); p.tick(); assert.equal(p.recoveryState, state);
  assert.equal(h.maxListeners(), 1);
  const hang = recoveryDevice('Hangboard'); const start = now;
  hang.p.acceptPlan(hangPlan()); hang.p.session.plan = hangPlan({ reps: 1 });
  now = start + 6999; hang.emit(150); now++; hang.p.tick();
  assert.equal(hang.p.session.pausedAt, start + 7000);
  assert.equal(hang.p.recoveryState.record.startedAt, start + 7000);
  const checkpoint = JSON.parse(JSON.stringify(hang.p.session));
  const restored = page({ current: checkpoint }); restored.build();
  assert.equal(restored.recoveryState, undefined); restored.persist(); assert.equal(restored.recoveryState, undefined);
  const focus = recoveryDevice('Hangboard'); focus.emit(150); now++; focus.p.onPause();
  assert.equal(focus.p.session.phase, 'paused'); assert.equal(focus.p.recoveryState, null);
  focus.p.onResume(); assert.equal(focus.listeners.size, 0);
});

test('Music, focus loss and failed ordinary HR detach never leave dual recovery subscriptions', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const h = recoveryDevice(); const p = h.p; h.emit(145);
  p.musicSession = p.session; p.view = 'music'; p.confirmMusic();
  assert.equal(p.session.phase, 'paused'); assert.equal(p.recoveryState, null); assert.equal(h.listeners.size, 0);
  const focus = recoveryDevice(); focus.emit(145); now++; focus.p.pauseTracking();
  const late = focus.p.recoveryState.listener;
  focus.p.onPause(); late();
  assert.equal(focus.p.recoveryState, null); assert.equal(focus.listeners.size, 0);
  focus.p.onResume(); assert.equal(focus.listeners.size, 0);
  const fail = recoveryDevice('Indoor', false, { failOff: true }); fail.emit(150); now++;
  fail.p.pauseTracking(); assert.equal(fail.p.recoveryState, null);
  assert.equal(fail.maxListeners(), 1);
  fail.p.openRecovery(fail.p.session, 'live');
  assert.equal(fail.p.dynamic.recoveryState.value, 'No measurements');
  assert.equal(fail.p.dynamic.recoveryStart.value, 'Start — bpm');
});

test('recovery queue reloads fresh edits after pending first sync, and foreground quick exit preserves the queued final update', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const quickExit of [false, true]) {
    const h = recoveryDevice(); const p = h.p; h.emit(150);
    const sent = []; let acknowledge;
    p.request = data => { sent.push(data); return sent.length === 1 ? new Promise(resolve => { acknowledge = resolve; }) : Promise.resolve({ ok: true }); };
    now += 1000; p.show('finish'); click(p, 'Save & finish');
    const id = String(p.saved.startedAt);
    const edited = JSON.parse(JSON.stringify(p.records.get(id))); edited.journalNote = 'Edited during recovery';
    p.records.set(id, edited); p.saved = JSON.parse(JSON.stringify(edited));
    now += 3000; h.emit(135);
    if (quickExit) click(p, 'Back');
    else p.stopRecovery();
    assert.equal(p.recoverySyncId, id); assert.equal(sent.length, 1);
    acknowledge({ ok: true }); await flushPromises();
    assert.equal(sent.length, 2); assert.equal(sent[1].session.journalNote, 'Edited during recovery');
    assert.deepEqual(sent[1].session.recovery.samples.at(-1), [3000, 135]);
    assert.equal(p.records.get(id).journalNote, 'Edited during recovery');
    assert.ok(p.records.get(id).syncedAt); assert.equal(p.recoverySyncId, null);
    p.stopRecovery(); await flushPromises(); assert.equal(sent.length, 2);
    now += 1000;
  }
});

test('recovery queued sync never revives deletion, survives only foreground and leaves failure feedback visible', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const leave of ['delete', 'blur', 'destroy']) {
    const h = recoveryDevice(); const p = h.p; h.emit(150);
    let acknowledge; const sent = [];
    p.request = data => { sent.push(data); return new Promise(resolve => { acknowledge = resolve; }); };
    now++; p.show('finish'); click(p, 'Save & finish');
    const id = String(p.saved.startedAt); now += 1000; h.emit(130); p.stopRecovery();
    if (leave === 'delete') p.records.delete(id);
    if (leave === 'blur') p.onPause();
    if (leave === 'destroy') p.onDestroy();
    acknowledge({ ok: true }); await flushPromises();
    assert.equal(sent.length, 1); assert.equal(p.recoverySyncId, null);
    if (leave === 'delete') assert.equal(p.records.has(id), false);
    now += 1000;
  }
  const h = recoveryDevice(); const p = h.p; h.emit(150);
  p.syncStatus = p.renderSyncStatus;
  p.request = async () => { throw Error('Disconnected'); };
  now++; p.show('finish'); click(p, 'Save & finish'); await flushPromises();
  const status = p.dynamic.sync.value; assert.match(status, /Offline/);
  now++; p.tick(); assert.equal(p.dynamic.sync.value, status);
  assert.match(p.dynamic.recoveryStatus.value, /^Recovery /);
});

test('Recovery/summary controls stay inside the circle and body rows never overlap in all modes', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['Indoor', 'Boulder', 'Outdoor', 'Hangboard']) {
    const h = recoveryDevice(mode); const p = h.p; h.emit(150); now++;
    p.show('finish'); click(p, 'Save & finish');
    const check = () => {
      const buttons = p.widgets.filter(w => w.type === 'button').map(w => w.spec);
      for (const b of buttons) for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, b.text);
      const rows = p.widgets.filter(w => ['text', 'button'].includes(w.type)).map(w => w.spec).sort((a, b) => a.y - b.y || a.x - b.x);
      for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
        const a = rows[i], b = rows[j];
        assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.text}/${b.text}`);
      }
    };
    check(); click(p, 'Recovery'); check(); click(p, 'Stop'); check();
    click(p, 'Back'); assert.equal(p.view, 'summary');
    p.onDestroy(); now += 1000;
  }
});

test('saved recovery timeout finalizes once and syncs the eventual capped record without delaying initial sync', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const h = recoveryDevice(); const p = h.p; h.emit(150);
  const sent = [];
  p.request = async data => { sent.push(data); return { ok: true }; };
  now = 2000; p.show('finish'); click(p, 'Save & finish'); await flushPromises();
  assert.equal(sent.length, 1); assert.equal(h.listeners.size, 1);
  now = 61000; h.emit(130);
  now = 122000; p.tick(); await flushPromises();
  assert.equal(sent.length, 2); assert.equal(h.listeners.size, 0);
  const record = sent[1].session.recovery;
  assert.equal(record.elapsedMs, 120000);
  assert.equal(recoverySummary(record).drop60, 20);
  assert.equal(recoverySummary(record).drop120, null);
  now += 1000; p.tick(); p.stopRecovery(); await flushPromises();
  assert.equal(sent.length, 2);
});

test('saved Stats and delete confirmation preserve recovery and fit the circle in both variants and every mode', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['Indoor', 'Boulder', 'Outdoor', 'Hangboard']) for (const extension of [false, true]) {
    const h = recoveryDevice(mode, extension); const p = h.p;
    h.emit(150); now += 1000;
    p.show('finish'); click(p, 'Save & finish');
    const stats = p.widgets.find(w => w.spec.text === 'Stats').spec;
    assert.equal(stats.y, 67);
    assert.equal(stats.x, 300);
    click(p, 'Stats'); assert.equal(p.view, 'historyStats');
    assert.equal(h.listeners.size, 1);
    const check = () => {
      const rows = p.widgets.filter(w => ['text', 'button'].includes(w.type)).map(w => w.spec);
      for (const b of rows.filter(row => row.click_func)) for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) {
        assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, b.text);
      }
      for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
        const a = rows[i], b = rows[j];
        assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.text}/${b.text}`);
      }
    };
    check(); click(p, 'Next'); check(); click(p, 'Previous'); check();
    click(p, 'Delete'); check();
    assert.ok(p.widgets.some(w => w.spec.text === 'Its HR recovery will end'));
    assert.equal(h.listeners.size, 1);
    click(p, 'Keep activity'); assert.equal(p.view, 'historyStats');
    p.back(); assert.equal(p.view, 'summary'); assert.equal(h.listeners.size, 1);
    p.onDestroy(); now += 1000;
  }
});

test('confirmed watch deletion stops only matching recovery and late pending sync cannot recreate it', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const removed = [];
  const h = recoveryDevice('Outdoor', false, { delete(id, pin) { removed.push([id, pin]); return true; } });
  const p = h.p; h.emit(150);
  let acknowledge; const sent = [];
  p.request = data => { sent.push(data); return new Promise(resolve => { acknowledge = resolve; }); };
  now = 2000; p.show('finish'); click(p, 'Save & finish');
  const id = String(p.saved.startedAt);
  const other = createSession('Boulder', 100); finishSession(other, 200); p.records.set('100', other);
  now = 4000; h.emit(130);
  click(p, 'Stats'); click(p, 'Delete');
  assert.equal(p.records.has(id), true); assert.equal(removed.length, 0);
  click(p, 'Delete from watch');
  assert.equal(p.view, 'history'); assert.equal(p.saved, null);
  assert.equal(p.records.has(id), false); assert.deepEqual(p.records.get('100'), other);
  assert.equal(h.listeners.size, 0); assert.equal(p.recoveryState, null);
  assert.deepEqual(removed, Array.from({ length: 13 }, (_, pin) => [id, pin]));
  now = 5000; h.emit(125); p.tick();
  acknowledge({ ok: true }); await flushPromises();
  assert.equal(p.records.has(id), false); assert.equal(sent.length, 1);
  assert.equal(p.recoverySyncId, null);
  p.onDestroy();
});

test('Outdoor Breaks is independent from Live and requires fresh consent that hardware Back cancels', () => {
  for (const extension of [false, true]) {
    const h = recoveryDevice('Outdoor', extension); const p = h.p;
    assert.equal(p.session.pauseSync, false); p.livePhone = true;
    p.show('menu');
    for (const label of ['Climb setup', 'Previous climbs', 'Outdoor phases', 'Data', 'Back', 'Breaks']) assert.ok(p.widgets.some(w => w.spec.text === label));
    click(p, 'Breaks'); click(p, 'Share pauses: Off');
    const consent = p.widgets.find(w => w.spec.text === 'Enable sharing');
    const text = p.widgets.map(w => w.spec.text).filter(Boolean).join(' ');
    for (const phrase of ['Stats + GPS, including pins', 'paired phone', 'Last pause stays after resume', 'finished sync', 'Logbook Clear', 'Separate from Live phone']) assert.ok(text.includes(phrase));
    if (extension) click(p, 'Cancel'); else p.handleKey('BACK', 'CLICK');
    assert.equal(p.pauseConsent, null); consent.spec.click_func(); assert.equal(p.session.pauseSync, false);
    p.show('breaks'); click(p, 'Share pauses: Off'); click(p, 'Enable sharing');
    assert.equal(p.session.pauseSync, true); assert.equal(p.livePhone, true); assert.equal(p.gpsEnabled, false);
    click(p, 'Share pauses: On'); assert.equal(p.session.pauseSync, false); assert.equal(p.livePhone, true);
    assert.ok(p.widgets.some(w => w.spec.text === 'Clear old copies in Logbook'));
    p.show('menu'); p.takeBreak(); assert.equal(p.view, 'menu');
  }
  for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    const { p } = recoveryDevice(mode); p.show('menu');
    assert.equal(p.widgets.some(w => w.spec.text === 'Breaks'), false);
    p.takeBreak(); assert.notEqual(p.view, 'breakExit');
  }
});

test('pause sharing sends only after a durable checkpoint, whitelists statistics/GPS and retries once per pause', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = recoveryDevice('Outdoor'); const s = p.session;
  const sent = []; let saved = false;
  p.request = async (data, options) => {
    if (data.method === 'climbPaused') {
      assert.equal(p.storedCurrent().phase, 'paused'); assert.equal(p.storedCurrent().pausedAt, s.pausedAt);
      sent.push(data); assert.equal(options.timeout, 8000); return { saved };
    }
    return { watching: true };
  };
  Object.assign(s, { pauseSync: true, notes: 'secret', pressure: { secret: true }, recovery: { secret: true },
    trace: [[0, 120, 0, 1, 2]], tracePhases: ['climb'], pauses: [[0, 0]],
    hrSum: 120, hrCount: 1, hrMax: 120, hrZones: { range: [80, 100, 120, 140, 160, 180], ms: [0, 1000, 0, 0, 0] }, hrCoverageMs: 1000, calorieDelta: 2,
    gps: { start: { lat: 1, lon: 2 }, pins: [{ lat: 1, lon: 2, name: 'Water', note: 'secret' }] } });
  startAttempt(s, now); s.current.beta = 'secret'; s.descentCuts = ['secret'];
  now++; p.pauseTracking(); p.persist(); await flushPromises();
  assert.equal(sent.length, 1); assert.equal(p.pauseNotice, 'Offline · tap Retry');
  const packet = sent[0].session;
  for (const key of ['current', 'attempts', 'phaseStats', 'durations', 'gps', 'trace', 'tracePhases', 'pauses', 'hrSum', 'hrCount', 'hrMax', 'hrZones', 'hrCoverageMs', 'calorieDelta']) assert.ok(key in packet, key);
  assert.equal(JSON.stringify(packet).includes('secret'), false); assert.equal(packet.finishedAt, null);
  p.persist(); p.persist(); await flushPromises(); assert.equal(sent.length, 1);
  p.show('breaks'); saved = true; click(p, 'Retry phone sync'); await flushPromises();
  assert.equal(sent.length, 2); assert.equal(p.pauseNotice, 'Pause saved on phone');
  p.resumeTracking(); p.persist(); await flushPromises(); assert.equal(sent.length, 2);
  now++; p.pauseTracking(); p.persist(); await flushPromises(); assert.equal(sent.length, 3);
  p.session.pauseSync = false; p.persist(); now++; p.resumeTracking(); p.persist(); p.pauseTracking(); p.persist();
  await flushPromises(); assert.equal(sent.length, 3);
});

test('Resume later is confirmed and verifies durable paused identity before exit without history or running sensors', t => {
  let now = 1000, exits = 0;
  t.mock.method(Date, 'now', () => now);
  let p;
  const h = recoveryDevice('Outdoor', false, { exit() {
    exits++; assert.equal(p.storedCurrent().startedAt, p.session.startedAt); assert.equal(p.storedCurrent().phase, 'paused');
    assert.equal(p.recoveryState, null); assert.equal(h.listeners.size, 0); assert.equal(p.livePhone, false);
  } }); p = h.p;
  h.emit(150); now++; p.pauseTracking(); p.persist(); p.livePhone = true;
  p.show('menu'); click(p, 'Breaks'); click(p, 'Resume later');
  assert.equal(exits, 0); assert.equal(p.view, 'breakExit');
  click(p, 'Keep open'); assert.equal(p.view, 'breaks'); assert.equal(h.listeners.size, 1);
  click(p, 'Resume later'); click(p, 'Save & exit');
  assert.equal(exits, 1); assert.equal(p.session.phase, 'paused'); assert.equal(p.writes.length, 0);
  p.confirmBreakExit(); p.back(); assert.equal(exits, 1); assert.equal(p.view, 'breakExit');
  p.onPause(); assert.equal(p.breakExitId, null); assert.equal(p.pauseTransfer, null);
});

test('failed checkpoint/readback/exit leaves paused data visible, handles false and async rejection, never finishes history', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const failure of ['save', 'read', 'identity', 'phase', 'pausedAt', 'exit', 'false', 'async']) {
    let fail = false, exits = 0;
    const h = recoveryDevice('Outdoor', false, {
      failSave: () => fail && failure === 'save',
      loadCurrent(stored) {
        if (!fail) return stored;
        if (failure === 'read') throw Error('Storage read failed');
        if (failure === 'identity') return { ...stored, startedAt: stored.startedAt + 1 };
        if (failure === 'phase') return { ...stored, phase: 'rest' };
        if (failure === 'pausedAt') return { ...stored, pausedAt: stored.pausedAt + 1 };
        return stored;
      },
      exit() { exits++; if (failure === 'exit') throw Error('Exit unavailable'); if (failure === 'false') return false; if (failure === 'async') return Promise.reject(Error('Exit failed')); }
    });
    const p = h.p; h.emit(150); now++; p.pauseTracking(); p.persist();
    p.takeBreak(); fail = true; click(p, 'Save & exit'); await flushPromises();
    assert.equal(exits, ['exit', 'false', 'async'].includes(failure) ? 1 : 0);
    assert.equal(p.session.phase, 'paused'); assert.equal(p.writes.length, 0); assert.equal(p.breakExiting, false);
    assert.match(p.breakExitMessage, /failed|not verified/);
    assert.equal(p.view, 'breakExit'); now += 1000;
  }
});

test('next-day paused reopen sends as-of-pause snapshot on focus, never resumes or restarts HR recovery', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const h = recoveryDevice('Outdoor'); const source = h.p;
    now += 1000; source.pauseTracking(); source.session.pauseSync = true; source.persist(); await flushPromises();
    const checkpoint = JSON.parse(JSON.stringify(source.storedCurrent()));
    const pausedAt = checkpoint.pausedAt;
    const duration = getTotals(checkpoint, now).totalDuration;
    source.onPause(); now += 86400000;
    const sent = []; let listeners = 0;
    const workout = () => {}; workout.reset = () => {};
    const p = page({ current: checkpoint, workout: extension ? workout : null,
      HeartRate: class { onCurrentChange() { listeners++; } offCurrentChange() {} },
      request: async data => { if (data.method === 'climbPaused') sent.push(data); return { saved: true }; },
      createWidget(type, spec) { return { type, spec, setProperty() {} }; }
    }); p.render = p.renderPage; p.build(); await flushPromises();
    if (extension) { assert.equal(sent.length, 0); click(p, 'Options'); await flushPromises(); }
    assert.equal(sent.length, 1); assert.equal(sent[0].session.pausedAt, checkpoint.pausedAt);
    assert.equal(p.session.phase, 'paused'); assert.equal(p.session.finishedAt, null);
    assert.equal(getTotals(p.session, now).totalDuration, duration);
    assert.equal(listeners, 0); assert.ok(!p.recoveryState); assert.equal(p.writes.length, 0);
    assert.equal(p.session.pauses, undefined);
    p.show('menu'); click(p, 'Resume');
    assert.equal(p.session.phase, 'rest'); assert.deepEqual(p.session.pauses, [[pausedAt, now]]);
    assert.equal(getTotals(p.session, now).totalDuration, duration);
  }
});

test('Breaks cleanup invalidates stale acknowledgements and extension has no independent exit', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const close of [p => p.onPause(), p => p.onDestroy(), p => p.resetSessionState()]) {
    const { p } = recoveryDevice('Outdoor'); let acknowledge;
    p.request = () => new Promise(resolve => { acknowledge = resolve; });
    now++; p.pauseTracking(); p.session.pauseSync = true; p.persist();
    close(p); acknowledge({ saved: true }); await flushPromises();
    assert.equal(p.pauseTransfer, null); assert.equal(p.pauseNotice, '');
  }
  const { p } = recoveryDevice('Outdoor', true); now++; p.pauseTracking(); p.persist();
  p.show('menu'); click(p, 'Breaks');
  assert.equal(p.widgets.some(w => w.spec.text === 'Resume later'), false);
  p.takeBreak(); p.confirmBreakExit(); assert.equal(p.view, 'breaks');
});

test('finish delegates approach/prep/descent closure to finishSession and preserves final descent cuts after paused resume', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const phase of ['approach', 'prep', 'descent']) for (const paused of [false, true]) {
    const { p } = recoveryDevice('Outdoor'); setPhase(p.session, phase, now);
    const firstCut = p.session.descentCuts && p.session.descentCuts[0];
    now += 1000;
    if (paused) { p.pauseTracking(); p.persist(); now += 86400000; }
    p.show('finish'); click(p, 'Save & finish');
    assert.equal(p.saved.phase, 'finished'); assert.equal(p.saved.durations[phase], 1000);
    if (phase === 'descent') assert.deepEqual(p.saved.descentCuts[0], firstCut);
    assert.equal(p.writes[0].durations[phase], 1000); now += 1000;
  }
});

test('first Outdoor descent GPS stores trailhead acquisition time beside start before persistence, never overwrites it', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p, gps, sensors } = signalsPage({ setup: { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.9', gpsEnabled: true } });
  p.saveSetup(); setPhase(p.session, 'descent', now); sensors.status = 'V'; gps();
  assert.equal(p.session.gps, undefined);
  now++; sensors.status = 'A'; gps();
  assert.equal(p.session.gps.startAt, now); assert.equal(p.checkpoints.at(-1).gps.startAt, now);
  assert.deepEqual(p.session.gps.start, { lat: 37.7, lon: -122.4 });
  const at = now; now++; gps(); assert.equal(p.session.gps.startAt, at);
  const boulder = signalsPage({ setup: { gpsEnabled: true } }); boulder.p.saveSetup(); boulder.gps();
  assert.equal(boulder.p.session.gps.startAt, undefined);
});

function notesPlan(mode, description) {
  const exercise = mode === 'Hangboard' ?
    { discipline: 'hangboard', name: 'A long exercise name now', climbSeconds: 7, restSeconds: 3, reps: 2 } :
    { discipline: mode === 'Boulder' ? 'boulder' : 'lead', system: mode === 'Boulder' ? 'V' : 'YDS', grade: mode === 'Boulder' ? 'V3' : '5.9', reps: 2, restSeconds: 10 };
  return validatePlan({ exercises: [exercise, { ...exercise }], rounds: 10, ...(description ? { description } : {}) });
}

test('workout Notes pages preserve previews, focus-first Back, bounds and both app variants', () => {
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    const h = inputDevice({ extension });
    const { p } = h;
    p.setup = { mode, plan: notesPlan(mode, 'W'.repeat(240)) };
    const before = JSON.stringify(p.setup);
    p.show('workout');
    const step = p.widgets.find(w => w.spec.text === '1/2 · 10 rnd');
    const notes = p.widgets.find(w => w.spec.text === 'Notes');
    assert.equal(step.spec.w, 190); assert.equal(step.spec.text_size, 22);
    assert.equal(notes.spec.x, 280); assert.equal(notes.spec.h, 52);
    assert.ok(step.spec.x + step.spec.w <= notes.spec.x);
    click(p, '1/2 · 10 rnd'); assert.equal(p.previewStep, 1);
    click(p, 'Notes'); assert.equal(p.view, 'description');
    const lines = p.descriptionLines.slice();
    assert.equal(lines.join(''), 'W'.repeat(240));
    assert.ok(lines.length > 6);
    assert.equal(p.widgets.filter(w => w.type === 'text' && w.spec.y >= 109 && w.spec.y <= 269).length, 6);
    const textRows = p.widgets.filter(w => w.type === 'text').map(w => w.spec).sort((a, b) => a.y - b.y);
    for (let i = 1; i < textRows.length; i++) assert.ok(textRows[i - 1].y + textRows[i - 1].h <= textRows[i].y);
    const buttons = p.widgets.filter(w => w.type === 'button').map(w => w.spec);
    for (const b of buttons) { assert.ok(b.h >= 52); assert.ok(b.x >= 0 && b.x + b.w <= 480); }
    click(p, 'Next'); assert.equal(p.descriptionPage, 1);
    click(p, 'Previous'); assert.equal(p.descriptionPage, 0);
    while (p.widgets.some(w => w.spec.text === 'Next')) click(p, 'Next');
    assert.equal(p.descriptionPage, Math.ceil(lines.length / 6) - 1);
    click(p, 'Back'); assert.equal(p.view, 'workout'); assert.equal(p.previewStep, 1);
    assert.equal(p.descriptionLines, null);
    click(p, 'Notes');
    if (extension) p.back();
    else {
      h.key('DOWN'); assert.equal(p.buttonFocus.active(), true);
      h.key('BACK'); assert.equal(p.view, 'description'); assert.equal(p.buttonFocus.active(), false);
      h.key('BACK');
    }
    assert.equal(p.view, 'workout'); assert.equal(p.previewStep, 1);
    assert.equal(JSON.stringify(p.setup), before);
    assert.equal(p.session, null); assert.equal(p.writes.length, 0); assert.equal(p.checkpoints.length, 0);
    p.onDestroy();
  }
});

test('description wrapping preserves newlines, Unicode and long words with wide-character breaks', () => {
  const p = page();
  const text = 'First line\r\n\rSecond line\n' + '界'.repeat(40) + '😀'.repeat(40) + 'W'.repeat(40);
  const lines = p.wrapDescription(text);
  assert.deepEqual(lines.slice(0, 3), ['First line', '', 'Second line']);
  assert.equal(lines.slice(3).join(''), '界'.repeat(40) + '😀'.repeat(40) + 'W'.repeat(40));
  for (const line of lines.slice(3)) {
    assert.ok(Array.from(line).length <= 20);
    assert.ok(!/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/.test(line));
  }
});

test('legacy previews retain full-width Step and stale plan loads cannot replace open Notes', async () => {
  for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    const { p } = inputDevice();
    p.setup = { mode, plan: notesPlan(mode) }; p.show('workout');
    const step = p.widgets.find(w => w.spec.text === 'Step 1/2 · 10 rounds');
    assert.equal(step.spec.w, 324); assert.equal(step.spec.x, 78);
    assert.ok(!p.widgets.some(w => w.spec.text === 'Notes'));
    p.setup.plan = notesPlan(mode, 'Original instructions'); p.render();
    let resolve;
    p.request = () => new Promise(done => { resolve = done; });
    const pending = p.loadWorkout();
    click(p, 'Notes');
    resolve({ plan: notesPlan(mode, 'Late replacement') }); await pending;
    assert.equal(p.view, 'description'); assert.equal(p.descriptionPlan, p.setup.plan);
    assert.deepEqual(p.descriptionLines, ['Original instructions']);
    p.setup.plan = notesPlan(mode, 'New plan'); p.render();
    assert.equal(p.view, 'workout'); assert.equal(p.descriptionLines, null);
    click(p, 'Notes'); assert.deepEqual(p.descriptionLines, ['New plan']);
    p.onDestroy();
  }
});


test('workout preview distinguishes required grades, any grade, manual entry and time minimums', () => {
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension });
    const exercises = [
      { discipline: 'boulder', system: 'V', grade: 'V0', reps: 2, restSeconds: 0 },
      { discipline: 'boulder', system: 'V', grade: 'V3', reps: 2, restSeconds: 10, anyGrade: true, climbSeconds: 30 },
      { discipline: 'boulder', system: 'V', grade: 'V3', reps: 2, restSeconds: 15, open: true },
      { discipline: 'lead', system: 'YDS', grade: '5.10a', reps: 2, restSeconds: 900, climbSeconds: 3600 }
    ];
    p.setup = { mode: 'Boulder', plan: validatePlan({ exercises, rounds: 1, description: 'Coach instructions' }) };
    const expected = [
      ['2 × V0', 'No time minimum · Rest 0s'],
      ['2 × Any grade', 'Min 30s · Rest 10s'],
      ['1 × Any grade', 'Manual entry · Rest 15s'],
      ['2 × 5.10a YDS', 'Min 3600s · Rest 900s']
    ];
    p.show('workout');
    expected.forEach(([grade, timing], i) => {
      assert.ok(p.widgets.some(w => w.spec.text === grade));
      const row = p.widgets.find(w => w.spec.text === timing);
      assert.equal(row.spec.w, 328); assert.equal(row.spec.text_size, 19);
      click(p, `${i + 1}/4 · 1 rnd`);
    });
    assert.ok(p.widgets.some(w => w.spec.text === expected[0][0]));
    p.onDestroy();
  }
});


test('Live travel Lap records active splits in both variants without resetting phase route or detector and remains visible under lock', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    for (const phase of ['approach', 'descent']) {
      now = 1000;
      const { p } = inputDevice({ extension });
      p.workoutForeground = extension;
      p.session = createSession('Outdoor', now);
      setPhase(p.session, phase, now);
      p.session.autoLock = true;
      p.session.selectedRoute = { route: guidedRoute(2), routeIndex: null };
      p.detector = { sentinel: true };
      p.show('live');
      const phaseAt = p.session.phaseStartedAt;
      const detector = p.detector;
      const route = p.session.selectedRoute;
      const row = p.widgets.filter(w => w.type === 'button' && w.spec.y === 254).map(w => w.spec);
      assert.deepEqual(row.map(button => button.text), ['Start climb', 'Lap']);
      for (const button of row) {
        assert.ok(button.w >= 150);
        for (const x of [button.x, button.x + button.w]) {
          for (const y of [button.y, button.y + button.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
        }
      }
      assert.ok(row[0].x + row[0].w <= row[1].x);
      now += 12000;
      click(p, 'Lap');
      assert.equal(p.session.travelLaps.length, 1);
      assert.equal(p.session.travelLaps[0].duration, 12000);
      assert.equal(p.session.travelLaps[0].manual, true);
      assert.equal(p.storedCurrent().travelLaps[0].duration, 12000);
      assert.equal(p.session.phase, phase);
      assert.equal(p.session.phaseStartedAt, phaseAt);
      assert.equal(p.session.selectedRoute, route);
      assert.equal(p.detector, detector);
      assert.equal(p.dynamic.session.value, 'Lap 0:12');
      p.travelLap();
      assert.equal(p.session.travelLaps.length, 1, 'the same timestamp cannot add a second split');
      p.lastInteraction = now - 11000;
      if (extension) p.lockWrist('auto');
      else p.checkSessionControls(now);
      assert.equal(p.locked, true);
      assert.equal(p.dynamic.lockNotice.value, 'Lap 0:12');
      p.travelLap();
      assert.equal(p.session.travelLaps.length, 1);
      now += 5001;
      p.updateLocked();
      assert.equal(p.dynamic.lockNotice.value, '');
      p.unlock();
      now += 1000;
      pauseSession(p.session, now);
      now += 60000;
      resumeSession(p.session, now);
      now += 6000;
      click(p, 'Lap');
      assert.equal(p.session.travelLaps[1].duration, 12001);
      p.onDestroy();
    }
  }
});

test('Lap guards paused other phases focus replacement and unavailable storage without claiming durable success', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  let failing = false;
  const { p } = inputDevice({ failSave: () => failing });
  p.session = createSession('Outdoor', now);
  setPhase(p.session, 'approach', now);
  p.show('live');
  const stale = p.widgets.find(w => w.type === 'button' && w.spec.text === 'Lap');
  const original = p.session;
  now += 1000;
  p.session = createSession('Outdoor', now);
  setPhase(p.session, 'approach', now);
  stale.spec.click_func();
  assert.equal(original.travelLaps, undefined);
  assert.equal(p.session.travelLaps, undefined);
  p.show('live');
  p.focusLost = true;
  now += 1000;
  p.travelLap();
  assert.equal(p.session.travelLaps, undefined);
  p.focusLost = false;
  failing = true;
  click(p, 'Lap');
  assert.match(p.dynamic.session.value, /Lap 0:01.*Save failed/);
  assert.equal(p.storedCurrent(), null);
  assert.equal(p.dirty, true);
  for (const phase of ['rest', 'prep', 'climb', 'paused', 'finished']) {
    p.session.phase = phase;
    p.show('live');
    assert.equal(p.widgets.some(w => w.type === 'button' && w.spec.text === 'Lap'), false);
    p.travelLap();
    assert.equal(p.session.travelLaps.length, 1);
  }
  p.session = createSession('Boulder', now);
  p.session.phase = 'approach';
  p.show('live');
  p.travelLap();
  assert.equal(p.session.travelLaps, undefined);
});

test('BACK Lap is other-phase standalone only and climbing picker never offers it', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const h = inputDevice({ extension });
    const p = h.p;
    p.session = createSession('Outdoor', now);
    setPhase(p.session, 'approach', now);
    p.session.backOther = 'Lap';
    p.show('live');
    now += 1000;
    assert.equal(p.handleKey('BACK', 'CLICK'), !extension);
    assert.equal((p.session.travelLaps || []).length, extension ? 0 : 1);
    if (extension) { p.onDestroy(); continue; }
    for (const phase of ['rest', 'prep', 'paused']) {
      p.session.phase = phase;
      p.show('live');
      p.handleKey('BACK', 'CLICK');
      assert.equal(p.session.travelLaps.length, 1);
    }
    p.session.phase = 'approach';
    p.shortcutTarget = p.session;
    p.shortcutReturn = 'live';
    p.session.backClimb = 'Phase menu';
    p.session.backOther = 'Phase menu';
    p.show('shortcuts');
    click(p, 'Climb: Phase menu');
    assert.equal(p.session.backClimb, 'Normal');
    click(p, 'Other: Phase menu');
    assert.equal(p.session.backOther, 'Lap');
    p.onDestroy();
  }
});

test('Outdoor nutrition seeds only new sessions and its shared editor returns through button or physical Back', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension });
    p.records.set(activityKey('Outdoor'), JSON.stringify({ alerts: { nutritionMinutes: 6 } }));
    p.setup = { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.9', startPhase: 'approach' };
    p.saveSetup();
    assert.equal(p.session.nutritionMinutes, 6);
    const s = p.session;
    p.show('outdoorControls');
    click(p, 'Nutrition: 6 min');
    assert.equal(p.view, 'displayEdit');
    click(p, '+');
    assert.equal(s.nutritionMinutes, 7);
    click(p, 'Back');
    assert.equal(p.view, 'outdoorControls');
    click(p, 'Nutrition: 7 min');
    p.back();
    assert.equal(p.view, 'outdoorControls');
    p.reminderUntil = now + 8000;
    click(p, 'Nutrition: 7 min');
    click(p, 'Off');
    assert.equal(s.nutritionMinutes, 0);
    assert.equal(p.reminderText(), '');
    p.back();
    s.nutritionMinutes = 45;
    p.records.set(activityKey('Outdoor'), JSON.stringify({ alerts: { nutritionMinutes: 10 } }));
    p.saveSetup();
    assert.equal(s.nutritionMinutes, 45, 'editing an existing setup does not seed again');
    p.openDisplay();
    p.displaySetting = ['timeMinutes', 'Time', [0, 1, 5]];
    p.adjustActivity(1);
    assert.equal(s.nutritionMinutes, 45);
    p.request = async () => ({ profile: { alerts: { nutritionMinutes: 90 } } });
    await p.loadPhoneActivity();
    assert.equal(s.nutritionMinutes, 90);
    p.show('live');
    p.reminderUntil = now + 8000;
    p.lockWrist('auto');
    assert.equal(p.dynamic.lockNotice.value, 'Time for food / water');
    p.onPause();
    assert.equal(p.reminderText(), '');
    p.onDestroy();
  }
  for (const mode of ['Indoor', 'Boulder']) {
    const { p } = inputDevice();
    p.records.set(activityKey(mode), JSON.stringify({ alerts: { nutritionMinutes: 20 } }));
    p.setup = { mode, discipline: mode === 'Boulder' ? 'boulder' : 'lead', system: mode === 'Boulder' ? 'V' : 'YDS', grade: mode === 'Boulder' ? 'V2' : '5.9' };
    p.saveSetup();
    assert.equal(p.session.nutritionMinutes, undefined);
    p.onDestroy();
  }
});

test('Transition BACK completes a two-pitch guided handoff and then starts a new route in both variants', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension });
    p.workoutForeground = extension;
    p.session = createSession('Outdoor', now, { discipline: 'rock', system: 'YDS', grade: '5.9' });
    p.session.backClimb = 'Transition';
    p.session.backOther = 'Transition';
    const route = guidedRoute(2);
    p.chooseRoute(route, true);
    const transition = () => extension ? p.transitionPhase() : p.handleKey('BACK', 'CLICK');
    now++;
    transition();
    assert.equal(p.session.current.grade, route.pitches[0].grade);
    now += 1000;
    transition();
    assert.equal(p.view, 'edit');
    click(p, 'Done');
    assert.equal(p.view, 'live');
    assert.equal(p.nextPitch, true);
    now++;
    transition();
    assert.equal(p.session.current.routeIndex, 1);
    assert.equal(p.session.current.routeName, route.name);
    assert.equal(p.session.current.grade, route.pitches[1].grade);
    assert.equal(p.session.current.linkedPitch, true);
    now += 1000;
    transition();
    click(p, 'Done');
    assert.equal(p.nextPitch, false);
    assert.equal(p.session.nextPitch, false);
    assert.match(p.dynamic.detail.value, /Guide complete/);
    p.nextPitch = true;
    p.session.nextPitch = true;
    now++;
    transition();
    assert.equal(p.session.current.routeIndex, 2);
    assert.equal(p.session.current.linkedPitch, false);
    assert.equal(p.session.current.routeName, undefined);
    p.onDestroy();
  }
});

test('single and unguided Transition starts a new route while explicit manual Next pitch remains linked', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const route of [null, guidedRoute(1), guidedRoute(2)]) {
    const { p } = inputDevice();
    p.session = createSession('Outdoor', now, { discipline: 'rock', system: 'YDS', grade: '5.9' });
    if (route) p.chooseRoute(route, true);
    p.transitionPhase();
    now += 1000;
    p.transitionPhase();
    click(p, 'Done');
    if (route && route.pitches.length === 2) {
      p.show('outdoor');
      click(p, 'New route');
      assert.equal(p.session.selectedRoute, null);
    }
    now++;
    p.transitionPhase();
    assert.equal(p.session.current.routeIndex, 2);
    now += 1000;
    p.transitionPhase();
    click(p, 'Done');
    p.show('outdoor');
    click(p, 'Next pitch');
    now++;
    p.transitionPhase();
    assert.equal(p.session.current.routeIndex, 2);
    assert.equal(p.session.current.linkedPitch, true);
    p.onDestroy();
  }
});


test('crag target selected on map prioritizes local matches at start while retaining explicit choice and hard neighbors', t => {
  const now = 10000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension });
    p.workoutForeground = extension;
    p.setup = { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.9', startPhase: 'approach' };
    const point = { lat: 37.7, lon: -122.4 };
    const target = { kind: 'Crag', name: 'Chosen wall', point };
    const exact = { ...outdoorRoute('Chosen wall', '5.8'), point: { ...point } };
    const near = { ...outdoorRoute('Near target', '5.9'), point: { lat: 37.7001, lon: -122.4 } };
    const harder = { ...outdoorRoute('Hard neighbor', '5.14a'), point: { lat: 37.7008, lon: -122.4 } };
    const distant = { ...outdoorRoute('Far away', '5.15a'), point: { lat: 38, lon: -122.4 } };
    p.mapArea = { name: 'Map', routes: [harder, near, exact, distant] };
    p.routeChoices = [near];
    p.openMap = function () { this.show('map'); };
    assert.equal(p.chooseMapTarget(target), true);
    assert.equal(p.session, null);
    p.saveSetup();
    assert.equal(p.mapTarget.name, 'Chosen wall');
    assert.equal(p.session.selectedRoute, undefined);
    p.gpsEnabled = true;
    p.gpsRunning = true;
    p.geolocation = { getStatus: () => 'A' };
    p.position = { ...point };
    p.fixAt = now;
    p.show('live');
    click(p, 'Start climb');
    assert.equal(p.session.current, null);
    assert.equal(p.view, 'routePrompt');
    assert.deepEqual(p.routePrompt.routes.map(route => route.name), ['Chosen wall', 'Near target', 'Hard neighbor']);
    click(p, 'Chosen wall · 5.8');
    assert.equal(p.session.current, null);
    click(p, 'Start route');
    assert.equal(p.session.current.routeName, 'Chosen wall');
    assert.equal(p.session.current.grade, '5.8');
    assert.equal(p.mapTarget.name, 'Chosen wall');
    p.onDestroy();
  }
});

test('crag ordering leaves other POIs unchanged and stale or distant GPS cannot start a target route', t => {
  const now = 20000;
  t.mock.method(Date, 'now', () => now);
  const point = { lat: 37.7, lon: -122.4 };
  for (const kind of ['Water', 'Parking', 'Other']) {
    const { p } = inputDevice();
    p.session = createSession('Outdoor', 1000, { discipline: 'rock', system: 'YDS', grade: '5.9' });
    p.mapTarget = { kind, name: 'Easy', point: { ...point } };
    p.mapArea = { routes: [outdoorRoute('Easy', '5.8'), outdoorRoute('Hard', '5.12a')] };
    assert.deepEqual(p.startRouteMatches(point).map(route => route.name), ['Hard', 'Easy']);
    p.onDestroy();
  }
  for (const fix of ['stale', 'distant', 'off']) {
    const { p } = inputDevice();
    p.session = createSession('Outdoor', 1000, { discipline: 'rock', system: 'YDS', grade: '5.9' });
    p.mapArea = { routes: [outdoorRoute('Target', '5.8')] };
    p.mapTarget = { kind: 'Crag', name: 'Target', point: { ...point } };
    p.mapTargetMode = 'Outdoor';
    p.gpsEnabled = fix !== 'off';
    p.gpsRunning = true;
    p.geolocation = { getStatus: () => 'A' };
    p.position = fix === 'distant' ? { lat: 38, lon: -122.4 } : { ...point };
    p.fixAt = fix === 'stale' ? now - 15001 : now;
    p.show('live');
    click(p, 'Start climb');
    assert.equal(p.session.current.routeName, undefined);
    assert.equal(p.session.selectedRoute, undefined);
    p.onDestroy();
  }
});

test('dense sector picker prefers case-insensitive exact crag name with split suffix without reading files', () => {
  const names = ['Other', 'Chosen wall neighbor', 'CHOSEN WALL [1/2]', 'Chosen wall [2/2]', 'Chosen wall'];
  for (const kind of ['Crag', 'Water']) {
    let reads = 0;
    const { p } = inputDevice({ nearbySectorNames: () => names, nearbySectors() { reads++; return []; } });
    p.session = createSession('Outdoor', 1000, { discipline: 'rock' });
    p.mapTarget = { kind, name: 'Chosen wall', point: { lat: 37.7, lon: -122.4 } };
    p.mapTargetMode = 'Outdoor';
    p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
    p.requestRouteStart();
    assert.equal(reads, 0);
    assert.deepEqual(p.routePrompt.names.map(row => row.name), kind === 'Crag'
      ? [names[2], names[3], names[4], names[0], names[1]] : names);
    assert.equal(p.session.selectedRoute, undefined);
    assert.equal(p.session.current, null);
    p.onDestroy();
  }
});

test('boulder ladders use the new scale independently of mode and Australian defaults to 16', () => {
  const { p } = inputDevice();
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    for (const system of systemsByDiscipline.boulder) {
      const target = { mode, discipline: 'boulder', system };
      assert.deepEqual(p.gradeLadder(target), boulderGrades[system]);
    }
    p.setup = { mode, discipline: 'boulder', system: 'Australian', grade: '' };
    p.defaultGrade();
    assert.equal(p.setup.grade, '16');
    p.view = 'setup';
    p.shiftGrade(p.setup, -1);
    assert.equal(p.setup.grade, '12/14');
  }
  assert.ok(p.gradeLadder({ mode: 'Indoor', discipline: 'boulder', system: 'UIAA' }).includes('IV/V'));
  assert.ok(p.gradeLadder({ mode: 'Boulder', discipline: 'boulder', system: 'UIAA' }).includes('XII-'));
  assert.ok(p.gradeLadder({ mode: 'Indoor', discipline: 'boulder', system: 'Ewbank' }).includes('12/14'));
  assert.equal(p.gradeLadder({ mode: 'Indoor', discipline: 'lead', system: 'UIAA' }).includes('IV/V'), false);
  assert.deepEqual(p.gradeLadder({ mode: 'Outdoor', discipline: 'rock', system: 'YDS' }), outdoorGrades.YDS);
  p.onDestroy();
});


test('reopened Outdoor nutrition keeps the session override instead of reseeding from the latest profile', () => {
  const saved = createSession('Outdoor', 1000);
  saved.nutritionMinutes = 45;
  const { p } = inputDevice({ current: saved });
  p.records.set(activityKey('Outdoor'), JSON.stringify({ alerts: { nutritionMinutes: 10 } }));
  p.build();
  assert.equal(p.activityProfile.alerts.nutritionMinutes, 10);
  assert.equal(p.session.nutritionMinutes, 45);
  p.onDestroy();
});

test('crag priority is shared across map phone and selected sector routes without expanding file reads', () => {
  const point = { lat: 37.7, lon: -122.4 };
  const exact = outdoorRoute('Chosen', '5.8');
  const phone = { ...outdoorRoute('Phone near', '5.9'), point: { lat: 37.7001, lon: -122.4 } };
  const hard = { ...outdoorRoute('Hard neighbor', '5.14a'), point: { lat: 37.7008, lon: -122.4 } };
  const reads = [];
  const { p } = inputDevice({ nearbySectors(fix, names) { reads.push(names); return [exact]; } });
  p.session = createSession('Outdoor', 1000);
  p.mapArea = { routes: [hard] };
  p.routeChoices = [phone];
  p.mapTarget = { kind: 'Crag', name: 'Chosen', point };
  assert.deepEqual(p.startRouteMatches(point, ['Chosen']).map(route => route.name), ['Chosen', 'Phone near', 'Hard neighbor']);
  assert.deepEqual(reads, [['Chosen']]);
  assert.deepEqual(p.startRouteMatches(point, ['Chosen'], false).map(route => route.name), ['Chosen']);
  assert.deepEqual(reads, [['Chosen'], ['Chosen']]);
  p.onDestroy();
});


test('watch Logbook Load is explicit in both variants, fits beside More sessions and returns to the same list without tick reads', t => {
  const now = new Date(2026, 11, 18, 12).getTime();
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    for (const count of [0, 1, 7]) {
      const h = inputDevice({ extension });
      const p = h.p;
      p.workoutForeground = extension;
      for (let i = 0; i < count; i++) {
        const s = createSession('Indoor', now - (i + 1) * 3600000);
        finishSession(s, s.startedAt + 120000);
        s.hrCoverageMs = 60000;
        s.hrZones = { range: [80, 100, 120, 140, 160, 180], ms: [60000, 0, 0, 0, 0] };
        p.records.set(String(s.startedAt), s);
      }
      p.historyPage = count > 3 ? 1 : 0;
      p.show('history');
      assert.equal(p.historyReads.saved, 0);
      const load = p.widgets.find(widget => widget.type === 'button' && widget.spec.text === 'Load');
      assert.ok(load);
      const row = p.widgets.filter(widget => widget.type === 'button' && widget.spec.y === 318).map(widget => widget.spec);
      assert.deepEqual(row.map(button => button.text), count > 3 ? ['More sessions', 'Load'] : ['Load']);
      if (count <= 3) assert.equal(load.spec.x + load.spec.w / 2, 240);
      for (const button of row) {
        for (const x of [button.x, button.x + button.w]) {
          for (const y of [button.y, button.y + button.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
        }
      }
      const listPage = p.historyPage;
      const writes = p.writes.length;
      if (extension) click(p, 'Load');
      else { focusLabel(h, 'Load'); h.key('SELECT'); }
      assert.equal(p.view, 'historyLoad');
      assert.equal(p.historyReads.saved, count);
      assert.equal(p.writes.length, writes);
      const reads = { ...p.historyReads };
      p.tick(); p.tick();
      assert.deepEqual(p.historyReads, reads);
      if (count) click(p, 'Next');
      for (const widget of p.widgets.filter(widget => widget.type === 'button')) {
        for (const x of [widget.spec.x, widget.spec.x + widget.spec.w]) {
          for (const y of [widget.spec.y, widget.spec.y + widget.spec.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
        }
      }
      if (extension) p.back();
      else {
        focusLabel(h, count ? 'Next' : 'Back');
        h.key('BACK');
        assert.equal(p.view, 'historyLoad', 'first BACK clears button focus');
        h.key('BACK');
      }
      assert.equal(p.view, 'history');
      assert.equal(p.historyPage, listPage);
      assert.equal(p.historyLoad, null);
      click(p, 'Load');
      const late = p.widgets.find(widget => widget.type === 'button' && widget.spec.text === (count ? 'Next' : 'Back'));
      p.onPause();
      assert.equal(p.historyLoad, null);
      late.spec.click_func();
      p.onResume();
      assert.equal(p.view, 'history');
      assert.equal(p.historyPage, listPage);
      click(p, 'Load');
      p.onDestroy();
      assert.equal(p.historyLoad, null);
    }
  }
});


test('Logbook and Load distinguish first-run from malformed indexes and keep Back usable with null entries in both variants', () => {
  const storeSource = readFileSync(new URL('../common/store.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  for (const extension of [false, true]) {
    for (const raw of [undefined, '{broken', '{}', 'null', '[null]', 'read failure']) {
      const store = new Function('LocalStorage', 'deleteNote', storeSource + '\nreturn { loadIndex };')(
        class {
          getItem(key) {
            assert.equal(key, 'history');
            if (raw === 'read failure') throw Error('Storage read failed');
            return raw;
          }
        }, () => assert.fail('Read-only view deleted audio'),
      );
      const { p } = inputDevice({ extension, loadIndex: value => store.loadIndex(value) });
      p.workoutForeground = extension;
      assert.doesNotThrow(() => p.show('history'));
      const text = () => p.widgets.filter(widget => widget.type === 'text').map(widget => widget.spec.text).join(' ');
      if (raw === undefined) assert.ok(text().includes('Your climbs start here'));
      else {
        assert.equal(text().includes('Your climbs start here'), false);
        assert.match(text(), /unavailable|unreadable/);
      }
      assert.ok(p.widgets.some(widget => widget.type === 'button' && widget.spec.text === 'Load'));
      assert.ok(p.widgets.some(widget => widget.type === 'button' && widget.spec.text === 'Back'));
      const writes = p.writes.length;
      assert.doesNotThrow(() => click(p, 'Load'));
      assert.equal(p.view, 'historyLoad');
      if (raw === undefined) assert.ok(text().includes('No retained watch logs'));
      else if (raw !== '[null]') assert.ok(text().includes('Load unavailable'));
      assert.doesNotThrow(() => click(p, 'Back'));
      assert.equal(p.view, 'history');
      click(p, 'Back');
      assert.equal(p.view, 'home');
      assert.equal(p.writes.length, writes);
      p.onDestroy();
    }
  }
});

test('full or unreadable history blocks a new start in both variants, including Hangboard', () => {
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Hangboard']) {
    for (const index of [Array.from({ length: 12 }, (_, id) => ({ id })), null, [null]]) {
      const { p } = inputDevice({ extension, loadIndex: () => index });
      click(p, mode); click(p, 'Begin session');
      assert.equal(p.view, 'capacity');
      assert.ok(!p.session);
      click(p, 'Back');
      assert.equal(p.view, 'home');
    }
  }
});

test('failed watch history writes preserve the frozen endpoint until verified retry, then relay phone refusal', async () => {
  for (const extension of [false, true]) for (const mode of ['Indoor', 'Hangboard']) {
    const disk = new Map();
    let fail = true, requests = 0;
    const { p } = inputDevice({ extension, historyStorage: {
      getItem: key => disk.get(key), removeItem: key => disk.delete(key),
      setItem(key, value) { if (!fail || key !== 'history') disk.set(key, value); },
    } });
    p.syncStatus = p.renderSyncStatus;
    p.request = async () => { requests++; return { ok: false, reason: requests === 1 ? 'full' : 'verify' }; };
    click(p, mode); click(p, 'Begin session');
    p.show('finish'); click(p, 'Save & finish');
    assert.equal(p.view, 'saveRetry'); assert.equal(requests, 0);
    const frozen = JSON.parse(disk.get('current'));
    assert.equal(frozen.phase, 'finished');
    p.back(); p.tick(); assert.equal(p.view, 'saveRetry');
    fail = false; click(p, 'Retry save'); await flushPromises();
    assert.equal(p.view, 'summary'); assert.equal(p.saved.finishedAt, frozen.finishedAt);
    assert.equal(disk.has('current'), false); assert.equal(requests, 1);
    assert.match(p.dynamic.sync.value, /Phone full/); assert.ok(!p.saved.syncedAt);
    await p.syncSaved(p.saved);
    assert.match(p.dynamic.sync.value, /Check phone/); assert.ok(!p.saved.syncedAt);
  }
});

test('first crown step chooses a route, with explicit shared GPS warning and filters still reachable', () => {
  for (const extension of [false, true]) for (const delta of [1, -1]) {
    const rows = ['First', 'Second', 'Third'].map(name => ({ ...bookRow(), name }));
    const { p, crown } = inputDevice({ extension, realSectors: true, nearbyBook: () => rows });
    click(p, 'Outdoor');
    p.mapTarget = { name: 'Offline', point: rows[0].point }; p.mapTargetMode = 'Outdoor';
    p.openSectors(); click(p, 'Route book'); click(p, 'Target · Offline');
    if (extension) click(p, p.widgets.find(w => w.type === 'button' && w.spec.text.startsWith('First')).spec.text);
    else {
      crown(-delta);
      assert.ok(focusedButton(p).spec.text.startsWith(delta === 1 ? 'First' : 'Third'));
      if (delta === 1) {
        p.buttonFocus.move(-1); assert.equal(focusedButton(p).spec.text, 'Grade');
        p.buttonFocus.move(1);
      }
      p.buttonFocus.press();
    }
    assert.ok(p.widgets.some(w => /Shared GPS/.test(w.spec.text)));
    assert.ok(!p.session);
  }
});

test('low moves is a rest-only boulder Auto choice in either app', () => {
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension });
    click(p, 'Bouldering'); click(p, 'Begin session'); p.show('controls');
    if (!p.session.auto) click(p, 'Auto: Off');
    click(p, 'Low moves: Off'); assert.equal(p.session.lowTraverse, true);
    click(p, 'Auto: On');
    assert.ok(!p.widgets.some(w => /Low moves/.test(w.spec.text)));
  }
});

test('GPS page reports host mode only when active and supported without changing settings', () => {
  for (const extension of [false, true]) {
    let reads = 0, mode = 0;
    const { p } = inputDevice({ extension, Geolocation: class {
      start() {} stop() {} onChange() {} offChange() {} getStatus() { return 'A'; }
      getSetting() { reads++; if (mode === null) throw Error(); return { mode }; }
    } });
    click(p, 'Outdoor'); click(p, 'Begin session');
    const title = () => p.widgets.find(w => w.spec.y === 47)?.spec.text;
    p.show('gps');
    assert.equal(reads, 0);
    click(p, 'Enable GPS');
    for (const [value, expected] of [[0, 'Watch GPS · Accuracy'], [1, 'Watch GPS · Auto'], [4, 'Watch GPS · Super saving'],
      [null, 'OUTDOOR GPS'], [9, 'OUTDOOR GPS']]) {
      mode = value;
      p.render();
      assert.equal(title(), expected);
    }
    p.onDestroy();
  }
});

test('home picker layout keeps six entries with black background, centered Indoor larger than siblings and no overlap', () => {
  for (const extension of [false, true]) {
    const { p } = inputDevice({ extension });
    p.show('home');
    const entries = p.widgets.filter(w => w.type === 'button');
    assert.deepEqual(entries.map(w => w.spec.text), ['Indoor', 'Bouldering', 'Outdoor', 'Hangboard', 'Logbook', 'More']);
    entries.forEach(entry => assert.equal(entry.spec.normal_color, 0x000000));
    const indoor = entries.find(w => w.spec.text === 'Indoor');
    assert.equal(indoor.spec.y, 214); assert.equal(indoor.spec.h, 52);
    entries.filter(w => w !== indoor).forEach(sibling => assert.ok(indoor.spec.text_size > sibling.spec.text_size));
    entries.sort((a, b) => a.spec.y - b.spec.y);
    for (let i = 1; i < entries.length; i++) {
      const a = entries[i - 1].spec, b = entries[i].spec;
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y, `${a.text} overlaps ${b.text}`);
    }
    click(p, 'Indoor'); assert.equal(p.setup.mode, 'Indoor'); assert.equal(p.view, 'setup');
    p.onDestroy();
  }
});

test('More tools return home on touch, ignore stale actions, and preserve crown selection order', t => {
  let now = 1000; t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const h = inputDevice({ extension }), { p } = h;
    p.show('home'); click(p, 'More'); assert.equal(p.view, 'homeTools');
    assert.deepEqual(p.widgets.filter(w => w.type === 'button').map(w => w.spec.text), ['Mountain', 'HR straps', 'Back']);
    click(p, 'Back'); assert.equal(p.view, 'home');
    click(p, 'More');
    const stale = p.widgets.find(w => w.spec.text === 'Back').spec.click_func;
    click(p, 'Mountain'); assert.equal(p.view, 'setup'); stale(); assert.equal(p.view, 'setup');
    if (!extension) {
      const crown = inputDevice();
      assert.equal(crown.crown(1), true); assert.equal(focusedButton(crown.p).spec.text, 'More');
      now += 100;
      assert.equal(crown.crown(-1), true); assert.equal(focusedButton(crown.p).spec.text, 'Indoor');
      crown.p.onDestroy();
    }
    p.onDestroy(); stale();
  }
});

function belayReplay(extension, tick, heights, options = {}) {
  const { p } = inputDevice({ extension });
  p.workoutForeground = extension;
  p.session = createSession('Outdoor', Date.now(), { discipline: 'rock', system: 'YDS', grade: '5.9' });
  p.session.autoPitchFinish = options.auto !== false;
  if (options.route) p.chooseRoute(options.route, true);
  if (!options.missingBase) p.altitudeChanged(100);
  p.transitionPhase();
  for (const h of heights) { tick(1000); p.altitudeChanged(h); }
  if (p.session.current) {
    p.transitionPhase();
    click(p, 'Done');
  }
  return p;
}

test('a stable high belay advances an unlisted or overall-grade route without changing recorded rests', t => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) for (const route of [null, guidedRoute(1)]) {
    const p = belayReplay(extension, ms => now += ms, [101, 103, 105, 107, 110, 110.2, 110, 110.5], { route });
    assert.equal(p.session.phase, 'rest');
    assert.match(p.dynamic.detail.value, /Belay estimate/);
    assert.equal(p.session.nextPitch, false);
    assert.ok(!JSON.stringify(p.session).includes('belay'));
    const end = p.session.attempts[0].finishedAt;
    for (let i = 0; i < 10; i++) { now += 1000; p.altitudeChanged(110); }
    if (extension) click(p, 'Next pitch');
    else p.transitionPhase();
    assert.equal(p.session.current.routeIndex, 1);
    assert.equal(p.session.current.linkedPitch, true);
    assert.equal(p.session.current.routeName, route?.name);
    assert.equal(p.session.current.startedAt - end, 10000);
    assert.equal(p.session.attempts.length, 1);
    p.onDestroy();
  }
});

test('height alone cannot link a new route across lowering, weak readings, a pause or manual override', t => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) for (const reason of ['short', 'spike', 'missing base', 'late', 'lost', 'lower', 'pause', 'manual', 'new']) {
    const heights = reason === 'short' ? [102, 104, 104, 104, 104] : reason === 'spike' ? [102, 103, 112] :
      [102, 104, 106, 108, 110, 110, 110, 110];
    const p = belayReplay(extension, ms => now += ms, heights, { missingBase: reason === 'missing base', auto: reason !== 'manual' });
    if (reason === 'late') now += 5001;
    if (reason === 'pause') { p.pauseTracking(); p.persist(); now += 1000; p.resumeTracking(); }
    if (reason === 'lost' || reason === 'lower') {
      now += 1000; p.altitudeChanged(reason === 'lost' ? null : 103);
      now += 1000; p.altitudeChanged(110);
    }
    p.updateLive();
    click(p, reason === 'new' ? 'New route' : 'Start climb');
    assert.equal(p.session.current.routeIndex, 2, reason);
    assert.equal(p.session.current.linkedPitch, false, reason);
    p.onDestroy();
  }
});

test('nearby grade filter preserves shared GPS warnings, Back and exact guide revalidation in both apps', () => {
  for (const extension of [false, true]) {
    const { p } = recoveryDevice('Outdoor', extension);
    const routes = ['5.8', '5.9', '5.10a', '5.9', '5.7'].map((grade, i) => outdoorRoute('Wall ' + i, grade));
    p.mapArea = { routes };
    p.session.grade = '5.9';
    p.session.system = 'YDS';
    p.liveFix = () => ({ lat: 37.6998, lon: -122.4 });
    p.requestRouteStart();
    click(p, 'Only 5.9');
    const texts = () => p.widgets.map(w => w.spec.text);
    assert.ok(texts().includes('Wall 3 · 5.9'));
    assert.ok(!texts().includes('Wall 0 · 5.8'));
    click(p, 'Wall 1 · 5.9');
    assert.ok(texts().includes('SHARED GPS'));
    assert.ok(texts().includes('≈22 m · 0° true'));
    assert.equal(p.session.current, null);
    const old = p.widgets.find(w => w.spec.text === 'Start route').spec.click_func;
    click(p, 'Back');
    assert.ok(texts().includes('All grades'));
    click(p, 'All grades');
    old();
    assert.equal(p.session.current, null);
    click(p, 'Wall 1 · 5.9');
    routes[1].pitches[1].grade = '5.10a';
    click(p, 'Start route');
    assert.equal(p.session.current, null);
    assert.match(p.routeNotice, /changed/);
    click(p, 'Unlisted');
    assert.equal(p.session.current.routeName, undefined);
    p.onDestroy();
  }
});

test('lost fix at confirmation leaves the active route and attempt untouched', () => {
  const { p } = recoveryDevice('Outdoor');
  p.startPitch(Date.now(), false);
  const active = p.session.current;
  p.mapArea = { routes: [outdoorRoute('South'), outdoorRoute('North')] };
  p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
  p.requestRouteStart(true);
  click(p, 'South · 5.9');
  p.liveFix = () => null;
  click(p, 'Start route');
  assert.equal(p.session.current, active);
  assert.equal(p.session.attempts.length, 0);
  click(p, 'Back'); click(p, 'Cancel');
  assert.equal(p.view, 'live');
  p.onDestroy();
});

test('a return to base auto-finishes a single pitch and the next start gets a new route', t => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  for (const extension of [false, true]) {
    const p = belayReplay(extension, ms => now += ms, [102, 104, 106, 108, 108, 108, 108, 106, 104, 102, 100, 100]);
    assert.equal(p.session.attempts[0].singlePitch, true);
    assert.equal(p.session.phase, 'rest');
    p.transitionPhase();
    assert.equal(p.session.current.routeIndex, 2);
    assert.equal(p.session.current.linkedPitch, false);
    p.onDestroy();
  }
});

test('a stale belay tap cannot silently start another route and a high sensor step cannot create a belay', t => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  const p = belayReplay(false, ms => now += ms, [102,104,106,108,108,108,108]);
  now += 5001;
  click(p, 'Next pitch');
  assert.equal(p.session.current, null);
  click(p, 'Start climb');
  assert.equal(p.session.current.routeIndex, 2);
  p.onDestroy();
  const jump = belayReplay(false, ms => now += ms, [101,140,140,140,140,140]);
  jump.transitionPhase();
  assert.equal(jump.session.current.routeIndex, 2);
  jump.onDestroy();
});
