import { observeStop, stoppedHigh, trackBelay, possibleBelayAt } from '../common/belay.js';
import { daylight } from '../common/daylight.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validPlan, planProgress } from '../common/watch.js';
import { createSession, startAttempt, finishAttempt, finishSession, endPitch, pauseSession, resumeSession, recoverOutdoorPhase, getTotals, recordingDisciplines, styles, markTravelLap, recordedLaps, setPhase, recordSample, recordSensorLog, updateAttempt, removeAttempt, detectedFalls } from '../common/session.js';
import { grades, boulderGrades, outdoorGrades, systemsByDiscipline, gradeIndex, gradeRank } from '../common/grades.js';
import * as watchBackend from '../common/watch.js';
import { freshFix, usableRoute, usableProblem, countLabel, nextRoutePitch } from '../common/watch-gps.js';
import { validFix, nearbyRoutes, rangeTo, maxRoutePitches } from '../common/outdoor.js';
import { autoSample, autoEnabled } from '../common/watch.js';
import { routeMatches, routeKey, routeSignature, mergedRouteMatches, bookGuide } from '../common/watch-gps.js';
import { applyPlan } from '../common/watch.js';
import { targets, validatePlan } from '../common/workouts.js';
import { detect } from '../common/detection.js';
import { recordPressure } from '../common/pressure.js';
import { activityFields, validateActivity, profileZoneRange, activityKey, readActivity, controlDefaults } from '../common/activity.js';
import { createButtonFocus } from '../common/button-focus.js';
import { gradeBreakdown } from '../common/breakdown.js';
import { phaseSections, travelDistanceSummary } from '../common/analytics.js';
import { activityAlert, resetAlertContinuity } from '../common/alerts.js';
import { dataViews } from '../common/data-view.js';
import { formatDistance } from '../common/navigation.js';
import { validateArea, placeKinds } from '../common/areas.js';
import { recordTrace } from '../common/session.js';
import { motionValues } from '../common/mountain.js';
import { motionSample, consumeMotion } from '../common/motion.js';
import { wallFix } from '../common/watch-gps.js';
import { hangProgress } from '../common/hangboard.js';
import { liveViews } from '../common/live.js';
import { pitchGradesViews } from '../common/pitch-grades-view.js';
import { zoneLoad, zonePercent, recordedZoneTimes, validZoneStats, loadDays, loadTrends, trainingSources } from '../common/load.js';
import { pauseViews } from '../common/pause-view.js';
import { createHeart as realHeart } from '../common/heart.js';
import { guideState, linkPitches } from '../common/guide.js';
import { guideViews as realGuideViews } from '../common/guide-view.js';

// Capture the stock Page definition without requiring device-only @zos modules.
const source = readFileSync(new URL('../common/climb-page.js', import.meta.url), 'utf8');
const displaySource = readFileSync(new URL('../common/display-view.js', import.meta.url), 'utf8');
const hangSource = readFileSync(new URL('../common/hang-view.js', import.meta.url), 'utf8');
const historySource = readFileSync(new URL('../common/history-view.js', import.meta.url), 'utf8');
const storeSource = readFileSync(new URL('../common/store.js', import.meta.url), 'utf8');
const placesSource = readFileSync(new URL('../common/places-view.js', import.meta.url), 'utf8');
const bookSource = readFileSync(new URL('../common/book-view.js', import.meta.url), 'utf8');
const sectorSource = readFileSync(new URL('../common/sector-view.js', import.meta.url), 'utf8');
const voiceSource = readFileSync(new URL('../common/voice-view.js', import.meta.url), 'utf8');
const cuesSource = readFileSync(new URL('../common/cues.js', import.meta.url), 'utf8');

function click(p, label) {
  const button = p.widgets.find(w => w.type === 'button' && w.spec.text === label);
  assert.ok(button, label);
  button.spec.click_func();
}
function openSetup(p, mode) {
  // Exercise legacy session settings without a menu entry for the retired mode.
  if (mode === 'Indoor') p.selectMode(mode);
  else {
    click(p, 'Settings');
    click(p, mode === 'Outdoor' ? 'Climbing' : 'Bouldering');
    click(p, 'Custom start');
  }
}
function hangPlan(options = {}) {
  return validatePlan({ exercises: [{ discipline: 'hangboard', name: 'Hang', climbSeconds: 2, restSeconds: 1, reps: 2, ...options }], rounds: 1 });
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

async function ratingDevice(mode = 'Indoor') {
  const disk = new Map(), control = { fail: null }, listeners = new Set(), requests = [];
  let bpm = 150;
  const h = inputDevice({ historyStorage: {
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
  openSetup(p, mode); click(p, 'Begin session');
  for (const callback of [...listeners]) callback();
  p.show('finish'); click(p, 'Save & finish'); await flushPromises();
  return { ...h, disk, control, requests, id: String(p.saved.startedAt),
    emit(value) { bpm = value; for (const callback of [...listeners]) callback(); } };
}

test('saved ratings work immediately and reopened with real storage in all modes', async () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const h = await ratingDevice(mode), { p, id } = h;
    const store = p.historyStore;
    for (const label of ['Rate', 'Sync', 'Back']) assert.ok(p.widgets.some(w => w.spec.text === label), mode + label);
    assert.equal(p.widgets.find(w => w.spec.text === 'Rate').spec.y, 280);
    assert.equal(p.dynamic.sync.spec.text_size, 15);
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

test('summary and rating controls stay inside the round screen with readable status rows', async () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder']) {
    const { p } = await ratingDevice(mode);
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

test('local book guide lookup checks personal routes and limits sector reads to small candidate sets', () => {
  const row = bookRow();
  const guide = { ...bookRoute(row), pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.8' }, { discipline: 'rock', system: 'YDS', grade: '5.11a' }] };
  for (const source of ['personal', 'sector', 'dense', 'failure', 'single']) {
    const reads = [];
    const { p } = inputDevice({ nearbySectorNames: () => source === 'dense' ? ['A', 'B', 'C'] : ['A', 'B'],
      nearbySectors(point, names) { reads.push(names); if (source === 'failure') throw Error('Read failed'); return source === 'sector' ? [guide] : []; } });
    openSetup(p, 'Outdoor');
    const personal = { ...guide, pitches: guide.pitches.map(pitch => ({ ...pitch, grade: '5.9' })) };
    if (source === 'personal') p.routeChoices = [personal];
    if (source === 'single') p.routeChoices = [bookRoute(row)];
    const result = p.localBookGuide(row);
    if (['personal', 'sector'].includes(source)) {
      assert.deepEqual(result, source === 'personal' ? personal : guide);
      assert.notEqual(result.pitches, guide.pitches);
      assert.notEqual(result.point, guide.point);
    } else assert.equal(result, null);
    assert.equal(reads.length, ['sector', 'failure', 'single'].includes(source) ? 1 : 0);
    if (reads.length) assert.deepEqual(reads[0], ['A', 'B']);
    assert.equal(p.session, null); p.onDestroy();
  }
});

test('real book guide confirmation seeds P1 and continues P2 before start, at rest and automatically', () => {
  for (const flow of ['prestart', 'rest', 'auto']) {
    const row = bookRow();
    const guide = { ...bookRoute(row), pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.8' }, { discipline: 'rock', system: 'YDS', grade: '5.11a' }] };
    let sectorReads = 0, lookups = 0;
    const { p } = inputDevice({ realSectors: true, nearbyBook: () => [row],
      nearbySectorNames: () => ['A', 'B', 'C'], nearbySectors() { sectorReads++; return []; } });
    openSetup(p, 'Outdoor');
    if (flow !== 'prestart') click(p, 'Begin session');
    if (flow === 'auto') {
      p.gpsEnabled = true; p.liveFix = () => row.point;
      // The local guide becomes available after the opening book snapshot.
      assert.equal(p.openBook({ rows: [row], switching: false, prompt: null }), true);
    } else {
      if (p.session) { p.liveFix = () => row.point; p.show('gps'); }
      if (p.session) { click(p, 'Routes'); click(p, 'Nearby climbs'); }
      else click(p, 'Choose route');
    }
    p.routeChoices = [guide];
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
      assert.equal(p.session.phase, 'rest'); assert.equal(p.session.current, null);
      assert.deepEqual(p.checkpoints[0].selectedRoute.route.pitches, guide.pitches);
    }
    if (flow !== 'auto') {
      assert.equal(p.gpsEnabled, flow !== 'prestart'); assert.equal(p.session.current, null); p.toggleClimb();
    }
    assert.equal(p.session.current.grade, '5.8');
    assert.equal(p.session.current.linkedPitch, false);
    assert.deepEqual(p.session.selectedRoute.route.pitches, guide.pitches);
    p.continuePitch(); assert.equal(p.session.current.grade, '5.11a'); assert.equal(p.session.current.linkedPitch, true);
    p.onDestroy();
  }
});

test('book guide changes require review again and stale owner confirmation cannot arm a route', () => {
  const row = bookRow(), guide = { ...bookRoute(row), pitches: [
    { discipline: 'rock', system: 'YDS', grade: '5.8' }, { discipline: 'rock', system: 'YDS', grade: '5.11a' }] };
  const { p } = inputDevice({ realSectors: true, nearbyBook: () => [row] });
  openSetup(p, 'Outdoor'); p.routeChoices = [guide];
  click(p, 'Choose route'); click(p, 'Book route · 5.10b/c');
  guide.pitches[0].grade = '5.9';
  click(p, 'Prepare route'); assert.equal(p.view, 'book'); assert.equal(p.preparedRoute || null, null);
  assert.match(p.bookPicker.notice, /changed/);
  const old = p.widgets.find(w => w.spec.text === 'Prepare route').spec.click_func;
  p.setup = { ...p.setup }; old(); assert.equal(p.preparedRoute || null, null);
  p.onDestroy(); old(); assert.equal(p.preparedRoute || null, null);
});

test('automatic duplicate match upgrades a single route summary with a loaded guide without reading book files again', () => {
  const row = bookRow(), guide = { ...bookRoute(row), pitches: [
    { discipline: 'rock', system: 'YDS', grade: '5.8' }, { discipline: 'rock', system: 'YDS', grade: '5.11a' }] };
  let reads = 0;
  const { p } = inputDevice({ nearbyBook() { reads++; return [row]; } });
  click(p, 'Climbing');
  p.routeChoices = [guide]; p.gpsEnabled = true; p.liveFix = () => row.point;
  p.requestRouteStart();
  assert.equal(p.view, 'routePrompt'); assert.equal(p.routePrompt.bookRows.length, 0);
  click(p, 'Book route · 5.8');
  assert.deepEqual(p.session.selectedRoute.route.pitches, guide.pitches);
  assert.equal(p.session.current.grade, '5.8'); assert.equal(reads, 1);
  p.onDestroy();
});

function pitchEditor(saved, known = false, count = 15, mode = 'Outdoor', audio = {}) {
  const { p } = inputDevice(audio);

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

test('manual grouped pitch grades require explicit values and Confirm for P17–31 and saved edits', () => {
  for (const saved of [false, true]) {
    const { p, s, a } = pitchEditor(saved);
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
  for (const saved of [false, true]) {
    const { p, a } = pitchEditor(saved, true, 2);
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
    const { p, a, s } = pitchEditor(false, true, 2);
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
    const { p } = pitchEditor(false, false, count, mode);
    assert.equal(p.widgets.some(w => w.spec.text === 'Pitch grades'), mode === 'Outdoor' && count >= 2 && count <= maxRoutePitches);
    p.onDestroy();
  }
});

test('pitch grades preserve a running Outdoor attempt and standalone keys use guarded draft actions', () => {
  const { p, s } = pitchEditor(false, true, 2);
  s.mountain = true;
  startAttempt(s, Date.now(), { grade: '5.11a', nextPitch: true });
  const live = JSON.stringify(s.current), prefill = p.pitchPrefill;
  const h = { p, key: key => p.handleKey(key, 'CLICK') };
  focusLabel(h, 'Pitch grades'); h.key('SELECT');
  click(p, '+');
  const old = p.widgets.find(w => w.spec.text === '+').spec.click_func;
  focusLabel(h, 'Review'); h.key('SELECT');
  old(); assert.equal(p.view, 'pitchReview');
  focusLabel(h, 'Confirm'); h.key('SELECT');
  assert.equal(JSON.stringify(s.current), live);
  assert.equal(p.pitchPrefill, prefill);
  assert.equal(s.attempts[1].guidePitches[0].grade, '5.9+');
  p.onDestroy();
});

test('pitch grade saves verify actual stored labels, roll back silent failure and allow retry', () => {
  for (const saved of [false, true]) {
    let silent = true;
    const { p, s, a } = pitchEditor(saved, true, 2, 'Outdoor', { silentSave: () => silent });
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
  for (const change of ['deleted', 'replaced', 'edited']) {
    const { p, s, a } = pitchEditor(true, true, 2);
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
  for (const kind of ['same', 'single', 'multiple', 'new']) {
    const { p } = pitchEditor(false, kind !== 'new', 2);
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

test('watch measures distance without saving coordinates or empty trace rows', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  const { p } = inputDevice();
  click(p, 'Climbing');
  p.session.autoPitchStart = false;
  p.gpsEnabled = true;
  p.activityProfile = validateActivity({ alerts: { distanceM: 10 } });
  p.altAt = now - 2000; p.lastAltitude = 123;
  let point = { lat: 37.1234, lon: -122.4567 };
  p.liveFix = () => point;
  p.fixAt = now; p.tick();
  assert.deepEqual(p.session.trace.at(-1).slice(2), [123, null, null]);
  const rows = p.session.trace.length;
  now += 6000; point.lat += 0.0001; p.fixAt = now; p.tick();
  const stats = p.session.phaseStats[p.session.phase];
  assert.ok(stats.distanceM > 10 && stats.distanceM < 12);
  now += 1000; p.tick();
  assert.equal(p.activityNotice, 'Distance 10 m');
  assert.equal(p.session.trace.length, rows);
  assert.doesNotMatch(JSON.stringify(p.session), /-122\.4567/);
  p.stopGps();
  now += 6000; point.lat += 0.0001; p.fixAt = now; p.tick();
  assert.equal(stats.gpsCount, 1);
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

test('saved 3D Mountain summary names trip distance while legacy GPS labels remain', () => {
  for (const enabled of [false, true]) {
    const { p } = inputDevice();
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
  const h = inputDevice(), { p } = h;
  click(p, 'Climbing');
  p.session.mountain = true;
  p.session.motion = { distanceM: 100, speedMs: 60000, maxSpeed: 7, cadenceSteps: 120, cadenceMs: 60000, strideM: 100, strideSteps: 120 };
  p.show('finish'); click(p, 'Save & finish');
  focusLabel(h, 'Stats'); h.key('HOME');
  let previous = '', count = 0;
  do {
    const heading = p.widgets.find(w => w.type === 'text' && w.spec.y === 83).spec.text.replace(/ · \d+\/\d+$/, '');
    if (heading === 'Mountain') {
      count++;
      assert.equal(previous, 'Climbing trip');
      const rows = p.widgets.filter(w => w.type === 'text' && w.spec.y >= 116 && w.spec.y < 330);
      assert.equal(rows.length, 5);
      assert.deepEqual(rows.map(w => w.spec.text), ['Avg speed: 6 km/h', 'Top speed: 7 km/h', 'Pace: 10:00 /km', 'Cadence: 120 steps/min', 'Step length: 0.83 m']);
      for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].spec.y + rows[i - 1].spec.h <= rows[i].spec.y);
    }
    previous = heading;
    focusLabel(h, 'Next'); h.key('SELECT');
  } while (p.historyStatsPage !== 0);
  assert.equal(count, 1);
  p.onDestroy();
});

test('Route book automatic start revalidates fresh GPS and commits only on explicit confirmation', () => {
  let reads = 0, fix = { lat: 37.7, lon: -122.4 };
  const { p } = sessionDevice('Outdoor', { nearbyBook(point) { reads++; assert.deepEqual(point, fix); return [bookRow()]; } });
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
});

test('regional route reaches both start screens with one sector read', () => {
  const js = readFileSync(new URL('../common/route-book.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace('export function', 'function');
  const real = new Function('validFix', 'rangeTo', 'gradeRank', 'routeMatches', js + '\nreturn nearbyBook;')(
    validFix, rangeTo, gradeRank, routeMatches);
  let reads = 0;
  const row = bookRow('Downloaded');
  const route = { ...bookRoute(row), location: 'Wall' };
  const { p } = sessionDevice('Outdoor', {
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
});

test('Route book coexists with local guides and dense sector roots without extra reads or duplicate guides', () => {
  for (const dense of [false, true]) {
    let reads = 0, files = 0;
    const { p } = sessionDevice('Outdoor', {
      nearbyBook() { reads++; return [bookRow('Local'), bookRow('Book')]; },
      nearbySectorNames: () => dense ? Array.from({ length: 24 }, (_, i) => 'Sector ' + i) : [],
      nearbySectors() { files++; return []; }
    });
    p.gpsEnabled = true; p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
    p.routeChoices = [outdoorRoute('Local')];
    p.requestRouteStart();
    const prompt = p.routePrompt;
    assert.equal(p.view, 'routePrompt');
    assert.deepEqual(prompt.bookRows.map(row => row.name), ['Book']);
    assert.equal(prompt.routes[0].name, 'Local');
    const fileReads = files;
    click(p, 'Nearby'); assert.equal(p.bookPicker.prompt, prompt);
    click(p, 'Back'); assert.equal(p.routePrompt, prompt); assert.equal(p.view, 'routePrompt');
    assert.equal(reads, 1); assert.equal(files, fileReads);
    click(p, 'Cancel'); assert.equal(p.routePrompt, null); assert.equal(p.session.current, null);
    p.onDestroy();
  }
});

test('switching through the book preserves a live pitch until commit and creates a fresh route', t => {
  let now = 1000; t.mock.method(Date, 'now', () => now);
  const { p } = sessionDevice('Outdoor', { nearbyBook: () => [bookRow()] });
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
    const { p } = sessionDevice('Outdoor', { nearbyBook() { reads++; throw Error('Missing asset'); } });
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

test('setup Choose route starts lookup directly and preparation survives approach', () => {
  let reads = 0;
  const { p } = inputDevice({ realSectors: true, nearbyBook() { reads++; return [bookRow()]; } });
  openSetup(p, 'Outdoor'); click(p, 'Choose route');
  assert.equal(p.view, 'book'); assert.equal(reads, 1); assert.equal(p.session, null);
  assert.equal(p.gpsEnabled, false);
  assert.ok(p.widgets.some(w => w.spec.text === 'Browse areas'));
  assert.ok(p.widgets.some(w => w.spec.text === 'Search by name'));
  assert.ok(p.widgets.some(w => w.spec.text === 'Book route · 5.10b/c'));
  click(p, 'Book route · 5.10b/c'); click(p, 'Prepare route');
  assert.equal(p.view, 'setup'); assert.equal(p.session, null); assert.equal(p.checkpoints.length, 0);
  assert.equal(p.setup.grade, '5.10b/c'); assert.equal(p.gpsEnabled, false);
  assert.ok(p.widgets.some(w => w.spec.text === 'Book route · Clear'));
  p.setup.startPhase = 'approach';
  click(p, 'Begin session');
  assert.equal(p.session.phase, 'rest'); assert.equal(p.session.current, null);
  assert.deepEqual(p.checkpoints[0].selectedRoute, { route: bookRoute(), routeIndex: null });
  assert.equal(p.checkpoints[0].gpsEnabled, undefined);
  p.toggleClimb(); assert.equal(p.session.current.routeName, 'Book route'); assert.equal(reads, 1);
  p.onDestroy();
});

test('prepared book route clears on manual setup changes, clear, Home and replacement', () => {
  for (const change of ['grade', 'system', 'clear', 'home', 'replacement']) {
    const { p } = inputDevice(); openSetup(p, 'Outdoor'); assert.equal(p.prepareRoute(bookRoute()), true);
    if (change === 'grade') click(p, '+');
    else if (change === 'system') click(p, 'YDS');
    else if (change === 'clear') click(p, 'Book route · Clear');
    else if (change === 'home') p.show('home');
    else { p.setup = { ...p.setup }; p.render(); }
    assert.equal(p.preparedRoute, null); p.onDestroy();
  }
});

test('route preparation accepts complete homogeneous French/UIAA multipitch routes only', () => {
  for (const system of ['French', 'UIAA']) {
    const { p } = inputDevice(); openSetup(p, 'Outdoor');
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
    const { p } = inputDevice(); openSetup(p, 'Outdoor');
    assert.equal(p.prepareRoute({ ...bookRoute(), pitches }), false);
    assert.equal(p.preparedRoute, null);
    p.onDestroy();
  }
});

test('manual route previews do not mutate active pitches, and rest selects without starting', () => {
  for (const climbing of [false, true]) {
    const { p } = sessionDevice('Outdoor', { realSectors: true, nearbyBook: () => [bookRow()] });
    if (climbing) p.toggleClimb();
    p.liveFix = () => bookRow().point;
    const before = JSON.stringify(p.session);
    p.show('gps');
    click(p, 'Routes'); click(p, 'Nearby climbs');
    click(p, 'Book route · 5.10b/c');
    if (!climbing) {
      click(p, 'Use route'); assert.equal(p.session.current, null); assert.equal(p.session.selectedRoute.route.name, 'Book route');
    } else {
      assert.equal(p.widgets.some(w => w.spec.text === 'Use route'), false);
      assert.equal(JSON.stringify(p.session), before);
    }
    assert.equal(p.gpsEnabled, true); p.onDestroy();
  }
});

test('book lifecycle discards stale actions and returns to a usable owner on focus recovery', () => {
  for (const active of [false, true]) {
    const { p } = inputDevice({ realSectors: true, nearbyBook: () => [bookRow()] });
    openSetup(p, 'Outdoor');
    if (active) { click(p, 'Begin session'); p.liveFix = () => bookRow().point; p.show('gps'); }
    if (active) { click(p, 'Routes'); click(p, 'Nearby climbs'); }
    else click(p, 'Choose route');
    click(p, 'Book route · 5.10b/c');
    const stale = p.widgets.find(w => ['Prepare route', 'Use route'].includes(w.spec.text)).spec.click_func;
    p.onPause(); assert.equal(p.bookPicker, null); assert.equal(p.routePrompt, null);
    stale(); assert.equal(p.preparedRoute || null, null);
    p.onResume(); assert.equal(p.view, active ? 'live' : 'setup'); assert.ok(p.widgets.some(w => w.type === 'button'));
    p.onDestroy(); stale(); assert.equal(p.bookPicker, null);
  }
});

test('book confirmation rejects changed owners, phase, attempt and rendered revision', () => {
  for (const change of ['setup', 'session', 'phase', 'attempt', 'redraw']) {
    const { p } = sessionDevice('Outdoor', { nearbyBook: () => [bookRow()] });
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

test('Route book root controls and armed setup buttons fit the circle without overlap', () => {
  const { p } = sessionDevice('Outdoor', { nearbyBook: () => [bookRow()] });
  p.gpsEnabled = true; p.liveFix = () => bookRow().point;
  p.routeChoices = [outdoorRoute('Local')]; p.requestRouteStart();
  const footer = p.widgets.filter(w => w.type === 'button' && w.spec.y === 392).map(w => w.spec);
  assert.deepEqual(footer.map(b => [b.text, b.x, b.w]), [['Nearby', 125, 110], ['Cancel', 245, 110]]);
  click(p, 'Nearby'); click(p, 'Unlisted');
  assert.equal(p.session.current.routeName || null, null); assert.equal(p.routePrompt, null); assert.equal(p.bookPicker, null);
  p.onDestroy();
  const h = inputDevice(); openSetup(h.p, 'Outdoor'); h.p.prepareRoute(bookRoute(bookRow('A very long route name')));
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
  openSetup(p, 'Outdoor');
  for (const [name, label] of [['Snake Dike', 'Snake Dike · Clear'], ['1234567890🧗long', '1234567890🧗… · Clear']]) {
    p.prepareRoute(bookRoute(bookRow(name)));
    assert.ok(p.widgets.some(w => w.spec.text === label));
    click(p, label);
    assert.equal(p.preparedRoute, null);
  }
  p.onDestroy();
});

test('Climbing keeps lead or top-rope when starting a prepared rock guide', () => {
  for (const discipline of ['lead', 'top-rope']) {
    const { p } = inputDevice();
    openSetup(p, 'Outdoor');
    if (discipline === 'top-rope') click(p, 'Lead');
    assert.equal(p.setup.discipline, discipline);
    const route = bookRoute(bookRow('Guided wall'));
    assert.equal(p.prepareRoute(route), true);
    assert.equal(p.setup.discipline, discipline);
    assert.equal(p.preparedRoute.route.pitches[0].discipline, 'rock');
    p.saveSetup();
    assert.equal(p.session.discipline, discipline);
    assert.equal(p.session.selectedRoute.route.pitches[0].discipline, 'rock');
    p.toggleClimb();
    assert.equal(p.session.phase, 'climb');
    assert.equal(p.session.current.discipline, discipline);
    assert.equal(p.gradeLadder({ mode: 'Outdoor', discipline, system: 'YDS' }).includes('5.15d'), true);
    p.onDestroy();
  }
});

test('rapid repeated book confirmation starts exactly one pitch and stale lookup buttons do nothing', () => {
  const { p } = sessionDevice('Outdoor', { realSectors: true, nearbyBook: () => [bookRow()] });
  p.gpsEnabled = true;
  p.liveFix = () => bookRow().point;
  p.show('gps'); click(p, 'Routes');
  const oldEntry = p.widgets.find(w => w.spec.text === 'Nearby climbs').spec.click_func;
  p.render();
  oldEntry();
  assert.equal(p.bookPicker.level, 'origin');
  click(p, 'Nearby climbs');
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
});

test('book dedupe keeps same-name references at different points and preserves the selected local guide', () => {
  const local = outdoorRoute('Local');
  const otherPoint = { lat: 37.7002, lon: -122.4 };
  const { p } = sessionDevice('Outdoor', {
    nearbyBook: () => [bookRow('Local'), bookRow('Local', '5.12a', otherPoint)]
  });
  p.gpsEnabled = true;
  p.liveFix = () => bookRow().point;
  p.routeChoices = [local];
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

  const p = page({ ...options,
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
function sessionDevice(mode = 'Indoor', options = {}) {

  const listeners = new Set();
  let hr = 150, inCallback = false, maxListeners = 0, subscriptions = 0;
  const p = page({ ...options,
    HeartRate: class {
      onCurrentChange(fn) { listeners.add(fn); subscriptions++; maxListeners = Math.max(maxListeners, listeners.size); }
      offCurrentChange(fn) { if (options.failOff) throw Error('Detach failed'); listeners.delete(fn); }
      getCurrent() { assert.equal(inCallback, true); return hr; }
    },
    Barometer: class { onChange() {} offChange() {} },
    createWidget(type, spec) { return { type, spec, setProperty(_, value) { this.value = value; }, setPaint() {}, drawLine() {} }; }
  });
  p.render = p.renderPage; p.request = async () => ({ ok: true }); p.build();
  openSetup(p, mode);
  click(p, 'Begin session');
  return { p, listeners, maxListeners: () => maxListeners, subscriptions: () => subscriptions,
    emit(bpm) { hr = bpm; inCallback = true; try { for (const fn of Array.from(listeners)) fn(); } finally { inCallback = false; } }
  };
}
async function flushPromises() { for (let i = 0; i < 12; i++) await Promise.resolve(); }

function sensorPage(options = {}) {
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
  return { p, calls, sensors, hr: () => hrCallback(), alt: () => altCallback(), gps: () => gpsCallback() };
}

function page(audio = {}) {
  let definition;
  const cues = new Function('create', 'id', cuesSource.replace(/^import .*;\n/gm, '').replace(/^export /gm, '') +
    '\nreturn {voiceLanguages,playVoice,playCue,stopCue};')(audio.mediaCreate || (() => null), { PLAYER: 1 });
  const writes = [];
  const records = new Map();
  if (audio.selection) records.set('climb-straps', JSON.stringify({ devices: [audio.selection], selected: audio.selection.address }));
  const deleted = new Set();
  const checkpoints = [];
  const createHeart = audio.createHeart || realHeart;
  const guideViews = audio.guideViews || realGuideViews;
  const nearbyBook = audio.nearbyBook || (() => []);
  const bookViews = new Function('Geolocation', 'nearbyBook', 'validFix', 'rangeTo', 'gradeRank', 'routeSignature', 'readSector', 'usableProblem', 'routeKey',
    bookSource.replace(/^import .*;\n/gm, '').replace('export const bookViews', 'const bookViews') + '\nreturn bookViews;')(
      audio.Geolocation || class { onChange(fn) { this.read = fn; } start() { this.read(); } getStatus() { return 'A'; } getLatitude() { return 37.7; } getLongitude() { return -122.4; } offChange() {} stop() {} }, nearbyBook, validFix, rangeTo, gradeRank, routeSignature, audio.readSector, usableProblem, routeKey);
  const actualSectors = new Function('listSectors', 'saveSector', 'readSector', 'deleteSector', 'clearSectors', 'usableProblem',
    sectorSource.replace(/^import .*;\n/gm, '').replace('export const sectorViews', 'const sectorViews') + '\nreturn sectorViews;')(
      audio.listSectors || (() => audio.nearbyBook ? [{ name: 'Offline', count: 1 }] : []), audio.saveSector || (() => {}), audio.readSector || (() => null), audio.deleteSector || (() => {}), audio.clearSectors || (() => {}), usableProblem);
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
  const ui = { prop: { TEXT: 'text', MORE: 'more' }, widget: { TEXT: 'text', BUTTON: 'button', CANVAS: 'canvas' }, event: audio.events || {}, align: {}, deleteWidget: audio.deleteWidget || (() => {}),
    createWidget: audio.createWidget || (() => ({ setProperty() {}, clear() {}, setPaint() {}, drawLine() {}, drawText() {} })) };
  const historyViews = new Function('ui', 'getTotals', 'hangProgress', 'loadIndex', 'loadSaved', 'deleteSaved', 'recordedZoneTimes', 'validZoneStats', 'styles', 'gradeBreakdown', 'phaseSections', 'recordedLaps', 'zoneLoad', 'loadDays', 'loadTrends', 'trainingSources',
    'motionValues', 'travelDistanceSummary', 'zonePercent', 'detectedFalls', historySource.replace(/^import .*;\n/gm, '').replace(/^export /gm, '') + '\nreturn historyViews;')(
      ui, getTotals, hangProgress, loadIndex, loadSaved, deleteSaved, recordedZoneTimes, validZoneStats, styles, gradeBreakdown, phaseSections, recordedLaps, zoneLoad, loadDays, loadTrends, trainingSources, motionValues, travelDistanceSummary, zonePercent, detectedFalls);
  const storage = nativeStore ? nativeStore.storage : { getItem: key => records.get(key), setItem: (key, value) => records.set(key, value), removeItem: key => records.delete(key) };
  const voiceViews = new Function('storage', 'voiceLanguages', 'playVoice', 'stopCue',
    voiceSource.replace(/^import .*;\n/gm, '').replace('export const voiceViews', 'const voiceViews') + '\nreturn voiceViews;')(
      storage, cues.voiceLanguages, audio.playVoice || cues.playVoice, audio.stopCue || cues.stopCue);
  const placesViews = new Function('listSectors', 'readSector', 'placeKinds', 'validFix', 'rangeTo', 'formatDistance',
    placesSource.replace(/^import .*;\n/gm, '').replace('export const placesViews', 'const placesViews') + '\nreturn placesViews;')(
      audio.listSectors || (() => []), audio.readSector || (() => null), placeKinds, validFix, rangeTo, formatDistance);
  const displayViews = new Function('storage', 'activityFields', 'validateActivity', 'activityKey', 'readActivity', 'controlDefaults',
    displaySource.replace(/^import .*;\n/gm, '').replace('export const displayViews', 'const displayViews') + '\nreturn displayViews;')(
      storage, activityFields, validateActivity, activityKey, readActivity, controlDefaults);
  const hangViews = new Function('hangProgress', 'targets', 'validatePlan', 'createSession', 'pauseSession', 'resumeSession', 'finishSession', 'saveHistory', 'saveCurrent', 'playCue', 'stopCue',
    hangSource.replace(/^import .*;\n/gm, '').replace('export const hangViews', 'const hangViews') + '\nreturn hangViews;')(
      hangProgress, targets, validatePlan, createSession, pauseSession, resumeSession, finishSession, saveHistory, saveCurrent,
      audio.playCue || cues.playCue, audio.stopCue || cues.stopCue);
  new Function('Page', 'BasePage', 'saveHistory', 'saveCurrent', 'validPlan', 'planProgress',
    'freshFix', 'validFix', 'nearbyRoutes', 'usableRoute', 'usableProblem', 'countLabel',
    'startAttempt', 'finishAttempt', 'recordSample', 'recordSensorLog', 'loadSaved', 'getTotals', 'ui',
    'KEY_BACK', 'KEY_SELECT', 'KEY_EVENT_CLICK', 'autoSample', 'detect',
    'recordTrace', 'motionSample', 'consumeMotion', 'Accelerometer', 'Gyroscope',
    'startBackground', 'resumeBackground', 'stopBackground', 'exit',
    'applyPlan', 'targets', 'validatePlan',
    'nextRoutePitch', 'rangeTo', 'autoEnabled', 'routeMatches', 'observeStop', 'stoppedHigh', 'trackBelay', 'possibleBelayAt', 'endPitch', 'recordingDisciplines', 'systemsByDiscipline', 'grades', 'createSession', 'setPhase',
    'recordPressure', 'setInterval', 'clearInterval',
    'loadCurrent', 'HeartRate', 'Barometer', 'Vibrator', 'onKey', 'display',
    'dataViews', 'Battery', 'BodyTemperature', 'Calorie', 'Workout',
    'KEY_EVENT_LONG_PRESS', 'storage', 'removeAttempt',
    'sectorViews', 'nearbySectors', 'routeKey', 'routeSignature', 'mergedRouteMatches', 'nearbySectorNames',
    'movePlan', 'outdoorGrades', 'pauseSession', 'resumeSession', 'recoverOutdoorPhase',
    'displayViews', 'activityAlert', 'resetAlertContinuity', 'KEY_UP', 'KEY_DOWN', 'KEY_SHORTCUT',
    'Geolocation', 'hangViews', 'hangProgress', 'liveViews', 'wallFix', 'finishSession', 'historyLimit', 'loadIndex', 'pauseViews', 'historyViews', 'createHeart', 'guideViews', 'guideState', 'offKey', 'onDigitalCrown', 'offDigitalCrown', 'KEY_HOME', 'createButtonFocus', 'styles', 'updateAttempt', 'placesViews', 'placeKinds', 'bookViews', 'nearbyBook', 'markTravelLap', 'boulderGrades', 'phaseSections',
    'formatDistance', 'pitchGradesViews', 'maxRoutePitches', 'bookGuide', 'voiceViews', source.slice(source.indexOf('const C =')).replace('export function climbPage', 'function climbPage') + '\nPage(climbPage());')(
    value => { definition = value; }, value => value,
    saveHistory, saveCurrent, validPlan, audio.planProgress || planProgress,
    freshFix, validFix, nearbyRoutes, usableRoute, usableProblem, countLabel,
    startAttempt, finishAttempt, recordSample, recordSensorLog, loadSaved,
    getTotals, ui,
    'BACK', 'SELECT', 'CLICK',
    autoSample, detect, audio.recordTrace || recordTrace, motionSample, consumeMotion,
    audio.Accelerometer || class { constructor() { throw new Error('Unavailable'); } },
    audio.Gyroscope || class { constructor() { throw new Error('Unavailable'); } },
    (...args) => audio.background.start(...args), session => audio.background.resume(session),
    () => audio.background.stop(), () => audio.exit ? audio.exit() : audio.background.exit(), audio.applyPlan || applyPlan, targets, validatePlan,
    nextRoutePitch, rangeTo, autoEnabled, routeMatches, observeStop, stoppedHigh, trackBelay, possibleBelayAt, endPitch, recordingDisciplines, systemsByDiscipline, grades, createSession, setPhase,
    recordPressure, audio.setInterval || (() => 1), audio.clearInterval || (() => {}),
    recover => audio.loadCurrent ? audio.loadCurrent(current) : nativeStore ? nativeStore.loadCurrent(recover) : current, audio.HeartRate || class {}, audio.Barometer || class {}, audio.Vibrator || class {},
    audio.onKey || (() => {}), audio.display || {}, dataViews,
    audio.Battery || class {}, audio.BodyTemperature || class {}, audio.Calorie || class {}, audio.Workout || class {},
    'LONG', storage, removeAttempt,
    audio.realSectors ? actualSectors : { openSectors() { this.sectorsReturn = this.view; this.show('sectors'); },
      backSectors() { this.show(this.sectorsReturn); }, sectorsView() {},
      cancelSectors() { audio.sectorCancels = (audio.sectorCancels || 0) + 1; } },
    (point, names) => audio.nearbySectors ? audio.nearbySectors(point, names) : [], routeKey, routeSignature, mergedRouteMatches,
    point => audio.nearbySectorNames ? audio.nearbySectorNames(point) : audio.nearbySectors ? ['Mock sector'] : [],
    audio.movePlan || watchBackend.movePlan || (() => false), outdoorGrades, pauseSession, resumeSession, recoverOutdoorPhase,
    displayViews,
    activityAlert, resetAlertContinuity, 'UP', 'DOWN', 'SHORTCUT',
    audio.Geolocation || class { constructor() { throw Error('Unavailable'); } }, hangViews, hangProgress, liveViews,
    audio.wallFix || wallFix, finishSession, 12, loadIndex, pauseViews, historyViews, createHeart, guideViews, audio.guideState || guideState,
    audio.offKey || (() => {}), audio.onDigitalCrown || (() => {}), audio.offDigitalCrown || (() => {}), 'HOME', createButtonFocus, styles, updateAttempt, placesViews, placeKinds, bookViews, nearbyBook, markTravelLap, boulderGrades,
    phaseSections, formatDistance, pitchGradesViews, maxRoutePitches, bookGuide, voiceViews);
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

test('discard session requires confirmation and clears only the current Crux recording', () => {
  for (const mode of ['Outdoor', 'Boulder']) {
    const removed = [];
    const { p } = inputDevice({ delete(id, pin) { removed.push([id, pin]); return true; } });
    const existing = { startedAt: 123, mode: 'Boulder', attempts: [], phase: 'finished' };
    p.records.set('123', existing);
    openSetup(p, mode); click(p, 'Begin session');
    p.toggleClimb();
    const session = p.session;
    p.show('finish'); click(p, 'Discard session');
    assert.equal(p.view, 'discardSession');
    const stale = p.widgets.find(w => w.spec.text === 'Discard session').spec.click_func;
    p.back(); assert.equal(p.view, 'finish');
    click(p, 'Discard session'); click(p, 'Keep tracking');
    assert.equal(p.view, 'live'); assert.equal(p.session, session);
    assert.deepEqual(removed, []);
    p.syncSaved = p.beginTrackingRecovery = () => assert.fail('Discard must not start recovery or sync');
    p.show('finish'); click(p, 'Discard session');
    stale(); assert.equal(p.session, session);
    click(p, 'Discard session');
    assert.equal(p.view, 'home'); assert.equal(p.session, null);
    assert.equal(p.checkpoints.at(-1), null);
    assert.equal(p.writes.length, 0); assert.equal(p.records.get('123'), existing);
    assert.deepEqual(removed, []);
    assert.equal(p.gpsEnabled, false); assert.equal(p.gpsToken, null);
    p.onDestroy();
  }
});

test('failed discard keeps the recording and allows a retry', () => {
  for (const silent of [false, true]) {
    let fail = false, deleted = false;
    const { p } = inputDevice({ failSave: () => fail && !silent, silentSave: () => fail && silent,
      delete() { deleted = true; return true; } });
    click(p, 'Climbing');
    const session = p.session;
    fail = true;
    p.show('finish'); click(p, 'Discard session'); click(p, 'Discard session');
    assert.equal(p.session, session); assert.equal(deleted, false);
    assert.ok(p.widgets.some(w => /Could not discard/.test(w.spec.text)));
    fail = false;
    click(p, 'Discard session');
    assert.equal(p.session, null); assert.equal(deleted, false);
    p.onDestroy();
  }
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
  assert.deepEqual(p.session.gps, undefined);
  assert.ok(p.liveFix());
  p.fixAt -= 16000;
  assert.equal(p.liveFix(), null);
  callback();
  status = 'V';
  assert.equal(p.liveFix(), null);
  p.pauseTracking();
  assert.equal(p.gpsRunning, false);
  assert.deepEqual(calls, ['on', 'start', 'off', 'stop']);
  p.resumeTracking();
  p.syncGps();
  assert.equal(p.gpsRunning, false, 'resume does not restart a paused GPS request');
  p.gpsEnabled = true; p.syncGps();
  assert.equal(p.gpsRunning, true);
  p.onDestroy();
  assert.deepEqual(calls.slice(-2), ['off', 'stop']);
  assert.equal(p.position, null);
});

test('session reset clears opt-ins, live measurements, targets and route caches', () => {
  const p = page();
  Object.assign(p, { gpsEnabled: true, hr: 140, lastAltitude: 900,
    routeChoices: [{ name: 'Old route' }], routeNotice: 'Offline', planNotice: 'Old',
    nextPitch: true, position: { lat: 37.7, lon: -122.4 }, locked: true });
  p.resetSessionState();
  assert.equal(p.gpsEnabled, false);
  assert.equal(p.nextPitch, false);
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

test('watch trace excludes stale channels and coordinates', t => {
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

test('completed legacy workouts do not schedule alerts for additional climbs', t => {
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
});

const outdoorRoute = (name, grade = '5.9') => ({ name, point: { lat: 37.7, lon: -122.4 }, pitches: [
  { discipline: 'rock', system: 'YDS', grade }, { discipline: 'rock', system: 'YDS', grade: '5.11a' }
] });

test('pre-start controls apply opt-ins and ignore old key settings without losing grade', () => {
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
  assert.equal(p.session.phase, 'rest');
  assert.equal(p.gpsEnabled, false);
  assert.equal(p.session.autoPitchFinish, true);
  assert.equal(p.session.leadFalls, false);
  assert.equal(p.session.backClimb, undefined);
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
  p.routeChoices = Array.from({ length: 8 }, (_, i) => outdoorRoute('Route ' + i));
  p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
  p.requestRouteStart();
  assert.equal(p.view, 'routePrompt');
  assert.equal(p.routePrompt.routes.length, 8);
  assert.equal(p.session.phase, 'approach');
  assert.equal(p.routePrompt.routes[0].key, routeKey(p.routeChoices[0]));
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
  p.routeChoices[6].pitches[0].grade = '5.10a';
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
  p.routeChoices = [outdoorRoute('Cached')];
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
  assert.equal(records, 0);
});

test('Nearby queries once on a fresh fix and merges only matching climbs, even without downloads', async () => {
  for (const mode of ['Outdoor', 'Boulder']) {
    const boulder = mode === 'Boulder';
    const route = outdoorRoute('Ramp');
    const problem = { name: 'Block', point: route.point, pitches: [{ discipline: 'boulder', system: 'V', grade: 'V4' }] };
    const target = boulder ? problem : route;
    const { p } = sessionDevice(mode);
    let point;
    p.liveFix = () => point;
    const requests = [];
    p.request = async query => {
      requests.push(query);
      return { [boulder ? 'problems' : 'routes']: [route, problem, target, { ...target, point: { lat: 38, lon: -120 } }] };
    };
    p.show('nearby');
    assert.equal(requests.length, 0);
    point = target.point;
    p.updateNearby();
    p.updateNearby();
    await flushPromises();
    assert.deepEqual(requests, [{ method: boulder ? 'climbProblems' : 'findRoutes', center: point }]);
    assert.deepEqual(p.nearbyDisplayed.map(row => row.name), [target.name]);
    p.chooseRoute(p.nearbyDisplayed[0]);
    if (boulder) assert.equal(p.session.selectedProblem.grade, 'V4');
    else assert.deepEqual(p.session.selectedRoute.route.pitches, target.pitches);
    p.onDestroy();
  }
});

test('Nearby re-queries after a rounded centre move and ignores late replies from the old centre', async () => {
  const { p } = sessionDevice('Outdoor');
  let point;
  p.liveFix = () => point;
  const requests = [], replies = [];
  p.request = query => {
    requests.push(query);
    return new Promise(resolve => replies.push(resolve));
  };
  p.show('nearby');
  assert.equal(requests.length, 0);
  point = { lat: 37.7001, lon: -122.4001 };
  p.updateNearby();
  assert.equal(requests.length, 1);
  point = { lat: 37.7004, lon: -122.4004 };
  p.updateNearby();
  assert.equal(requests.length, 1);
  await flushPromises();
  point = { lat: 37.7034, lon: -122.4004 };
  p.updateNearby();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], { method: 'findRoutes', center: { lat: 37.7001, lon: -122.4001 } });
  assert.deepEqual(requests[1], { method: 'findRoutes', center: point });
  const stale = { ...outdoorRoute('Stale'), point: { lat: 37.7035, lon: -122.4004 } };
  const fresh = { ...outdoorRoute('Fresh'), point: { lat: 37.7036, lon: -122.4004 } };
  replies[0]({ routes: [stale] });
  await flushPromises();
  assert.deepEqual(p.nearbyLookup.online, []);
  assert.equal(p.nearbyLookup.notice, 'Checking catalogue…');
  assert.deepEqual(p.nearbyDisplayed.map(row => row.name), []);
  replies[1]({ routes: [fresh, { ...outdoorRoute('Far'), point: { lat: 38, lon: -120 } }] });
  await flushPromises();
  assert.deepEqual(p.nearbyDisplayed.map(row => row.name), ['Fresh']);
  p.onDestroy();
});

test('Nearby keeps saved sectors while offline, ignores late replies and retries on reopen', async () => {
  const saved = outdoorRoute('Saved');
  const { p } = sessionDevice('Outdoor', { nearbySectors: () => [saved] });
  p.liveFix = () => saved.point;
  let reply;
  p.request = () => new Promise(resolve => { reply = resolve; });
  p.show('nearby');
  const names = () => p.nearbyDisplayed.map(row => row.name);
  assert.deepEqual(names(), ['Saved']);
  p.show('gps');
  p.request = async () => { throw Error('offline'); };
  p.show('nearby');
  reply({ routes: [outdoorRoute('Late')] });
  await flushPromises();
  assert.deepEqual(names(), ['Saved']);
  p.show('gps');
  p.request = async () => ({ routes: [saved, ...Array.from({ length: 6 }, (_, i) => outdoorRoute('New ' + i))] });
  p.show('nearby');
  await flushPromises();
  assert.deepEqual(names(), ['Saved', 'New 0', 'New 1']);
  click(p, 'More');
  click(p, 'More');
  assert.deepEqual(names(), ['New 5']);
  click(p, 'More');
  assert.equal(names()[0], 'Saved');
  p.onDestroy();
});

test('Nearby keeps online results and status after a phone refresh with no saved routes', async () => {
  const route = outdoorRoute('Online');
  const { p } = sessionDevice('Outdoor');
  p.liveFix = () => route.point;
  let resolveOnline;
  p.request = query => query.method === 'findRoutes'
    ? new Promise(resolve => { resolveOnline = resolve; })
    : Promise.resolve({ routes: [] });
  p.show('nearby');
  await p.loadRoutes();
  resolveOnline({ routes: [route] });
  await flushPromises();
  assert.deepEqual(p.nearbyDisplayed.map(row => row.name), ['Online']);
  assert.equal(p.routeNotice, '');
  assert.equal(p.dynamic.nearbyStatus.value, 'Within 150 m · nearest first');
  p.onDestroy();
});

test('custom start prepares an online pitch guide on a watch with no saved areas', async () => {
  const { p } = inputDevice({ realSectors: true });
  openSetup(p, 'Outdoor');
  const route = outdoorRoute('Ramp');
  const requests = [];
  p.request = async query => { requests.push(query); return { routes: [route] }; };
  click(p, 'Choose route');
  await flushPromises();
  assert.deepEqual(requests, [{ method: 'findRoutes', center: route.point }]);
  click(p, 'Ramp · 5.11a');
  click(p, 'Prepare route');
  assert.deepEqual(p.preparedRoute.route, route);
  p.onDestroy();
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

test('watch entry loads Zepp UI and registers the climbing page', () => {
  const entry = readFileSync(new URL('../page/index.js', import.meta.url), 'utf8');
  assert.match(entry, /import '@zos\/ui'/);
  assert.match(entry, /Page\(climbPage\(\)\)/);
});

test('focus pause checkpoints without user pause, stops listeners and resumes once with fresh windows', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  let starts = 0;
  let offs = 0;
  let timers = 0;
  const p = page({ setInterval() { return ++timers; } });
  p.session = createSession('Indoor', 0);
  p.hrListener = () => {};
  p.altListener = () => {};
  p.heart = { onCurrentChange() { starts++; }, offCurrentChange() { offs++; } };
  p.barometer = { onChange() { starts++; }, offChange() { offs++; } };
  p.sensorsActive = true;
  p.trackingToken = { session: p.session };
  p.hrAt = 1000; p.altAt = 1000;
  p.onPause();
  assert.equal(p.session.phase, 'rest');
  assert.equal(p.session.pausedMs, 0);
  assert.equal(p.checkpoints.length, 1);
  assert.equal(offs, 2);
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
  p.tick();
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
  p.session = createSession('Boulder', 0);
  const actions = new Map();
  p.text = () => {};
  p.button = (label, _, action) => actions.set(label, action);
  p.menu();
  actions.get('Live stats')();
  assert.equal(p.view, 'data');
  p.onDestroy();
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

test('Outdoor guide entry points and compact progress preserve live controls without tick scans', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const opened = []; let scans = 0;
  const { p } = sessionDevice('Outdoor', {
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
  assert.deepEqual(buttons.map(b => b.text), ['Switch route', 'Pause', 'Options']);
  for (const b of buttons) for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, b.text);
  assert.equal(buttons[0].text_size, 19); assert.equal(buttons[0].w, 120);
  for (let i = 1; i < buttons.length; i++) assert.ok(buttons[i - 1].x + buttons[i - 1].w <= buttons[i].x);
  const calls = scans; now++; p.tick(); now++; p.tick(); assert.equal(scans, calls);
  click(p, 'End climb'); click(p, 'More'); click(p, 'Guide'); assert.deepEqual(opened.at(-1), ['edit', p.attempt()]);
  p.onDestroy();
});

test('Outdoor and Bouldering live controls expose pause, paused finish, stats and options by clicks', t => {
  for (const mode of ['Outdoor', 'Boulder']) {
    const { p } = sessionDevice(mode);
    p.show('live');
    assert.ok(!p.widgets.some(w => w.type === 'button' && /^(Finish|Finish session)$/.test(w.spec.text)));
    click(p, 'Options');
    assert.ok(!p.widgets.some(w => w.type === 'button' && /^(Finish|Finish session)$/.test(w.spec.text)));
    assert.equal(p.widgets.some(w => w.type === 'button' && w.spec.text === 'Climbing phases'), mode === 'Outdoor');
    if (mode === 'Outdoor') {
      click(p, 'Climbing phases');
      assert.ok(!p.widgets.some(w => w.type === 'button' && /^(Finish|Finish session)$/.test(w.spec.text)));
      assert.ok(p.widgets.some(w => w.type === 'button' && w.spec.text === 'Back' && w.spec.y === 309));
    }
    p.show('live');
    click(p, 'Pause');
    assert.equal(p.session.phase, 'paused');
    assert.ok(p.widgets.some(w => w.type === 'button' && w.spec.text === 'Live stats'));
    const liveStats = p.widgets.find(w => w.type === 'button' && w.spec.text === 'Live stats').spec;
    const options = p.widgets.find(w => w.type === 'button' && w.spec.text === 'Options').spec;
    assert.deepEqual([liveStats.x, liveStats.w, options.x, options.w], [80, 150, 245, 155]);
    assert.ok(p.widgets.some(w => w.type === 'button' && w.spec.text === 'Finish' && w.spec.y === 254));
    click(p, 'Finish');
    click(p, 'Keep tracking');
    assert.equal(p.session.phase, 'paused');
    click(p, 'Resume');
    assert.notEqual(p.session.phase, 'paused');
    p.onDestroy();

    const saved = sessionDevice(mode).p;
    click(saved, 'Pause'); click(saved, 'Finish'); click(saved, 'Save & finish');
    assert.equal(saved.session, null);
    assert.equal(saved.saved.phase, 'finished');
    saved.onDestroy();

    const discarded = sessionDevice(mode).p;
    click(discarded, 'Pause'); click(discarded, 'Finish');
    click(discarded, 'Discard session'); click(discarded, 'Discard session');
    assert.equal(discarded.session, null);
    assert.equal(discarded.view, 'home');
    discarded.onDestroy();
  }
  const { p } = sessionDevice('Outdoor');
  p.chooseRoute(guidedRoute(3, 'Guide plus belay'), true);
  p.atBelay = () => true;
  p.show('live');
  const row = p.widgets.filter(w => w.type === 'button' && w.spec.y === 254).map(w => w.spec);
  assert.deepEqual(row.map(button => button.text), ['Next pitch', 'New route', 'Guide']);
  for (let i = 1; i < row.length; i++) assert.ok(row[i - 1].x + row[i - 1].w <= row[i].x);
  p.onDestroy();
});

test('live Guide preserves fifteen-character names and truncates longer Unicode names within that limit', t => {
  t.mock.method(Date, 'now', () => 1000);
  const { p } = sessionDevice('Outdoor');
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
});

test('grouped direct and rested next pitches use the right grade and preserve explicit setup overrides and recovery', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = sessionDevice('Outdoor'); const route = guidedRoute();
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
  const resumed = page({ current: recovered,
    createWidget(type, spec) { return { type, spec, setProperty(_, value) { this.value = value; } }; }
  });
  resumed.render = resumed.renderPage; resumed.build();
  assert.equal(resumed.nextPitch, true); now++; click(resumed, 'Start climb');
  assert.equal(resumed.session.current.grade, '5.12a'); assert.equal(guideState(resumed.session).first, 5);
  assert.equal(resumed.session.current.routeName, route.name); resumed.onDestroy();
});

test('new selected routes never link to the previous route and completed guides keep their name for manual continuation', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const rested of [false, true]) {
    const { p } = sessionDevice('Outdoor');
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
  const { p } = sessionDevice('Outdoor'); p.chooseRoute(guidedRoute(), true); p.startPitch(now, false);
  assert.equal(linkPitches(p.session, p.session.current, 2), true); now++; finishAttempt(p.session, now);
  p.openEdit(0, 'live'); const grouped = JSON.parse(JSON.stringify(p.attempt().guidePitches));
  p.field = 3; p.show('fields'); click(p, '+'); assert.equal(p.attempt().pitchCount, 3); assert.equal(p.attempt().guidePitches, undefined);
  p.show('edit'); click(p, 'More'); click(p, 'Undo edits'); assert.equal(p.attempt().pitchCount, 2); assert.deepEqual(p.attempt().guidePitches, grouped);
  p.attempt().pitchCount = 1; p.field = 3; p.show('fields'); click(p, '−'); assert.deepEqual(p.attempt().guidePitches, grouped);
  p.attempt().pitchCount = 2; p.continuePitch(); now++; finishAttempt(p.session, now);
  p.openEdit(0, 'live'); click(p, 'More'); assert.equal(p.widgets.some(w => w.spec.text === 'Guide'), false);
  p.openEdit(1, 'live'); click(p, 'More'); assert.equal(p.widgets.some(w => w.spec.text === 'Guide'), true);
  removeAttempt(p.session, 1); p.continuePitch(); assert.equal(p.session.current.routeIndex, 1);
  p.onDestroy();
});

test('single grade selections retain their name and controls, and guide invalidation returns safe views after focus loss', t => {
  t.mock.method(Date, 'now', () => 1000);
  let closed = 0, backed = 0, rendered = 0;
  const { p } = sessionDevice('Outdoor', { guideViews: {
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
});

test('real Guide confirms grouping/reset, keeps rest previews read-only and returns safely', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = sessionDevice('Outdoor'); p.chooseRoute(guidedRoute(), true);
  const before = JSON.stringify(p.session);
  click(p, 'Guide'); assert.equal(p.view, 'guide'); assert.equal(p.guideContext.attempt, null);
  const endPitch = () => p.widgets.find(w => w.type === 'button' && w.spec.text.startsWith('P2 ·')).spec.click_func;
  assert.ok(p.widgets.some(w => w.type === 'text' && w.spec.text.startsWith('P2 ·')));
  assert.equal(p.widgets.some(w => w.type === 'button' && w.spec.text.startsWith('P2 ·')), false);
  click(p, 'Next'); click(p, 'Previous');
  assert.equal(p.guideChoice, null); assert.equal(JSON.stringify(p.session), before);
  p.handleKey('BACK', 'CLICK');
  assert.equal(p.view, 'live'); assert.equal(p.guideContext, null);
  click(p, 'Start climb'); click(p, 'Guide'); endPitch()();
  assert.equal(p.guideChoice.through, 2); assert.equal(p.session.current.pitchCount, 1);
  const staleConfirm = p.widgets.find(w => w.spec.text === 'Confirm').spec.click_func;
  click(p, 'Cancel'); staleConfirm(); assert.equal(p.session.current.pitchCount, 1);
  endPitch()(); click(p, 'Confirm');
  assert.equal(p.view, 'live'); assert.equal(p.guideContext, null);
  assert.equal(p.session.current.pitchCount, 2); assert.equal(p.session.current.grade, '5.10a');
  assert.deepEqual(p.session.current.guidePitches, guidedRoute().pitches.slice(0, 2).map(pitch => ({ ...pitch, discipline: 'lead' })));
  assert.match(p.dynamic.plan.value, /P1–2\/5$/);
  now += 1000; click(p, 'End climb'); click(p, 'More'); click(p, 'Guide');
  assert.equal(p.guideContext.attempt, p.attempt());
  p.widgets.find(w => w.type === 'button' && w.spec.text.startsWith('P1 ·')).spec.click_func();
  click(p, 'Confirm'); assert.equal(p.view, 'edit'); assert.equal(p.attempt().pitchCount, 1);
  assert.equal(p.attempt().grade, '5.8'); assert.equal(p.attempt().guidePitches, undefined);
  click(p, 'More'); click(p, 'Undo edits'); assert.equal(p.attempt().pitchCount, 2); assert.equal(p.attempt().guidePitches.length, 2);
  click(p, 'More'); click(p, 'Guide'); p.onPause(); assert.equal(p.guideContext, null);
  p.onResume(); assert.equal(p.view, 'live'); assert.equal(p.session.phase, 'rest');
  p.onDestroy(); now += 1000;
});

test('real Guide rejects stale confirm after route replacement and reset drops all guide ownership', t => {
  t.mock.method(Date, 'now', () => 1000);
  const { p } = sessionDevice('Outdoor'); p.chooseRoute(guidedRoute(), true); p.startPitch(1000, false);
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
  const { p } = sessionDevice('Outdoor'); const route = guidedRoute(31);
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
  const resumed = page({ current: checkpoint,
    createWidget(type, spec) { return { type, spec, setProperty(_, value) { this.value = value; } }; }
  });
  resumed.render = resumed.renderPage; resumed.build();
  assert.equal(resumed.session.phase, 'paused'); click(resumed, 'Resume');
  assert.match(resumed.dynamic.plan.value, /P17\/31$/); assert.equal(resumed.session.grade, route.pitches[16].grade);
  now += 1000;
  assert.equal(resumed.handleKey('SELECT', 'CLICK'), true);
  assert.equal(resumed.session.current.routeIndex, 1); assert.equal(resumed.session.current.linkedPitch, true);
  assert.equal(resumed.session.current.grade, route.pitches[16].grade); assert.equal(guideState(resumed.session).first, 17);
  assert.equal(resumed.session.current.routeName, route.name); resumed.onDestroy(); now += 1000;
});

test('rest grouping/count changes and Undo refresh the suggested pitch, complete removes it, and New route escapes', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = sessionDevice('Outdoor'); const route = guidedRoute();
  p.chooseRoute(route, true); p.startPitch(now, false); now++; click(p, 'End climb');
  assert.equal(p.session.grade, route.pitches[1].grade);
  p.field = 3; p.show('fields'); click(p, '+');
  assert.equal(p.session.grade, route.pitches[2].grade); assert.equal(p.nextPitch, true);
  p.show('edit'); click(p, 'More'); click(p, 'Undo edits'); assert.equal(p.session.grade, route.pitches[1].grade);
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
});

test('next-pitch defaults preserve explicit setup changes made during climbing or rest, while single/unguided end stays manual', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const changeDuring of ['climb', 'rest', 'direct']) {
    const { p } = sessionDevice('Outdoor'); p.chooseRoute(guidedRoute(), true); p.startPitch(now, false);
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
    const { p } = sessionDevice('Outdoor'); if (single) p.chooseRoute(guidedRoute(1), true);
    p.startPitch(now, false); now++; click(p, 'End climb'); click(p, 'Done');
    assert.equal(p.nextPitch, false); assert.equal(p.widgets.some(w => w.spec.text === 'Guide'), false);
    assert.equal(p.session.attempts.length, 1); p.onDestroy();
  }
});

test('past-guide Outdoor Next pitch explicitly arms manual continuation without inventing a suggested grade', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = sessionDevice('Outdoor'); const route = guidedRoute(2);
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

test('standalone keys navigate Home live Options grade and result through real guarded buttons', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const h = inputDevice(); const p = h.p;
  assert.equal(h.key('HOME'), false); assert.equal(p.view, 'home');
  h.key('DOWN'); assert.equal(focusedButton(p).spec.text, 'Climbing');
  h.key('HOME'); assert.equal(p.view, 'live'); assert.equal(p.buttonFocus.active(), false);
  assert.equal(p.session.phase, 'rest'); assert.equal(p.session.grade, null);
  h.key('SELECT'); assert.equal(p.session.phase, 'climb');
  assert.equal(h.key('HOME'), false); assert.equal(p.session.phase, 'climb');
  focusLabel(h, 'Options'); h.key('HOME'); assert.equal(p.view, 'menu');
  focusLabel(h, 'Back'); h.key('SELECT'); assert.equal(p.view, 'live');
  now += 1000; focusLabel(h, 'End climb'); h.key('SELECT'); assert.equal(p.view, 'edit');
  focusLabel(h, 'Choose route'); h.key('SELECT');
  focusLabel(h, 'Enter grade'); h.key('SELECT');
  focusLabel(h, '−'); const grade = p.gradeDraft.grade;
  h.key('SELECT'); assert.notEqual(p.gradeDraft.grade, grade); assert.equal(focusedButton(p).spec.text, '−');
  focusLabel(h, 'Use grade'); h.key('SELECT');
  focusLabel(h, 'Result'); h.key('SELECT'); assert.equal(p.view, 'style');
  focusLabel(h, 'Flash'); h.key('HOME'); assert.equal(p.view, 'edit'); assert.equal(p.attempt().style, 'Flash');
  focusLabel(h, 'Done'); h.key('SELECT'); assert.equal(p.view, 'live');
  assert.equal(getTotals(p.session, now).sends, 1); assert.equal(p.buttonFocus.active(), false);
  p.onDestroy();
});

test('focus cancels on touch and BACK/SHORTCUT before session shortcuts, with lock and failed-paint priority', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const h = inputDevice(); const p = h.p; click(p, 'Climbing');
  p.session.backOther = 'Climb'; p.activityProfile = { shortcut: 'Off' };
  h.key('DOWN'); assert.equal(p.buttonFocus.active(), true);
  h.key('BACK'); assert.equal(p.buttonFocus.active(), false); assert.equal(p.session.phase, 'rest');
  h.key('SELECT'); assert.equal(p.session.phase, 'climb');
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
  h.crown(1); assert.equal(focusedButton(p).spec.text, 'Settings');
  now += 20; h.crown(-1); assert.equal(focusedButton(p).spec.text, 'Settings');
  now += 71; h.crown(-1); assert.equal(focusedButton(p).spec.text, 'Climbing');
  h.key('SELECT'); assert.equal(p.view, 'live');
  const oldKey = h.keys[0], oldCrown = h.crowns[0]; p.build();
  assert.equal(h.calls.offKey, 1); assert.equal(h.calls.offCrown, 1);
  oldKey('DOWN', 'CLICK'); oldCrown('HOME', -1); assert.equal(p.buttonFocus.active(), false);
  assert.equal(p.session.mode, 'Outdoor'); h.key('UP'); assert.equal(p.view, 'data');
  const moves = []; p.moveData = delta => moves.push(delta);
  now += 91; h.crown(5); now += 91; h.crown(-5); h.key('UP'); h.key('DOWN');
  assert.deepEqual(moves, [-1, 1, -1, 1]); assert.equal(p.buttonFocus.active(), false);
  const currentKey = h.keys.at(-1), currentCrown = h.crowns.at(-1);
  p.onDestroy(); assert.equal(h.calls.offKey, 2); assert.equal(h.calls.offCrown, 2);
  assert.equal(currentKey('DOWN', 'CLICK'), false); assert.equal(currentCrown('HOME', -1), false);
  p.onDestroy(); assert.equal(h.calls.offKey, 2); assert.equal(h.calls.offCrown, 2);
});

test('SHORTCUT leaves Data through the same origin-aware return as BACK on crown devices', () => {
  const h = inputDevice(); const p = h.p; openSetup(p, 'Indoor'); click(p, 'Begin session');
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
  p.show('home'); openSetup(p, 'Indoor'); click(p, 'Begin session'); p.lockWrist('auto');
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

test('unavailable input registration leaves standalone touch usable', () => {
  const plain = inputDevice({ failKey: true, failCrown: true });
  openSetup(plain.p, 'Indoor'); assert.equal(plain.p.view, 'setup'); plain.p.onDestroy();
});

test('real control profiles seed only relevant future-session settings', () => {
  const controls = { auto: false, autoLock: true, autoPitchFinish: false, leadFalls: true,
    startPhase: 'approach' };
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const h = inputDevice(); const p = h.p;
    const profile = validateActivity({ controls });
    p.records.set(activityKey(mode), JSON.stringify(profile));
    openSetup(p, mode);
    const expected = mode === 'Outdoor' ? { autoPitchStart: true, autoPitchFinish: false, leadFalls: true,
      autoLock: true } :
      { auto: false, ...(mode === 'Indoor' ? { leadFalls: true } : {}), autoLock: true };
    assert.deepEqual(controlDefaults(mode, p.setup), expected);
    for (const key of Object.keys(controls)) if (!(key in expected)) assert.equal(p.setup[key], undefined, `${mode} ${key}`);
    assert.equal(p.gpsEnabled, false); assert.equal(p.livePhone, false);
    click(p, 'Begin session');
    for (const [key, value] of Object.entries(expected)) assert.equal(p.session[key], value);

    assert.equal(p.gpsEnabled, false, 'starting an outdoor session does not opt into GPS'); assert.equal(p.livePhone, false);
    if (mode === 'Outdoor' || mode === 'Boulder') {
      p.show(mode === 'Outdoor' ? 'outdoor' : 'controls');
      click(p, mode === 'Outdoor' ? 'GPS / nearby routes' : 'Nearby');
      assert.equal(p.gpsEnabled, true, 'the explicit GPS action opts in');
      p.onPause(); p.onResume();
      assert.equal(p.gpsEnabled, false);
    }
    assert.deepEqual(JSON.parse(p.records.get(activityKey(mode))), profile);
    p.onDestroy();
  }
});

test('Defaults navigation and real save/clear affect future starts while active control choices remain unchanged', () => {
  const h = inputDevice(); const p = h.p;
  openSetup(p, 'Outdoor'); p.setup.autoLock = true; p.setup.leadFalls = false; p.setup.backOther = 'Edit last';
  click(p, 'Display'); focusLabel(h, 'Defaults'); h.key('SELECT'); assert.equal(p.view, 'defaults');
  focusLabel(h, 'Save defaults'); h.key('SELECT');
  const saved = JSON.parse(p.records.get(activityKey('Outdoor')));
  assert.deepEqual(saved.controls, { autoLock: true, autoPitchStart: true, leadFalls: false });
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
  const h = inputDevice(); const p = h.p; click(p, 'Climbing');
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

test('saved grade/style/trip pages paginate through real standalone keys and touch within round bounds', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const h = inputDevice(), p = h.p;
    openSetup(p, mode); click(p, 'Begin session');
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
    focusLabel(h, 'Stats'); h.key('HOME');
    assert.equal(p.view, 'historyStats'); assert.equal(p.historyStatsPage, 0);
    const seen = new Set(), gradeRows = [], styleRows = [], tripRows = [];
    for (let limit = 0; limit < 40; limit++) {
      const heading = p.widgets.find(w => w.type === 'text' && w.spec.y === 83).spec.text;
      assert.equal(seen.has(heading), false); seen.add(heading);
      const body = p.widgets.filter(w => w.type === 'text' && w.spec.y >= 116 && w.spec.y < 330).map(w => w.spec.text);
      if (heading.startsWith('Sends by grade')) gradeRows.push(...body);
      assert.doesNotMatch(heading, /^(Sent grades|Grade attempts\/sends)/);
      if (heading.startsWith('Style counts')) styleRows.push(...body);
      if (heading.startsWith('Climbing trip')) tripRows.push(...body);
      const boxes = p.widgets.filter(w => ['text', 'button'].includes(w.type)).map(w => w.spec);
      for (const b of boxes.filter(b => b.click_func)) for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, b.text);
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.text}/${b.text}`);
      }
      focusLabel(h, 'Next'); h.key('SELECT');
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

test('phone HR profiles record frozen thresholds and saved zone shares through real Stats', async t => {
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
  for (const mode of ['Indoor', 'Outdoor', 'Boulder']) for (const [profile, source] of profiles) {
    now += 100000;
    const disk = new Map(), listeners = new Set();
    let hr = null, inCallback = false, phoneProfile = profile;
    const options = {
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
    openSetup(p, mode);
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

test('Indoor lead-fall controls preserve Auto absence, defaults, cancellation and round bounds', () => {
  const { p } = inputDevice();
  openSetup(p, 'Indoor'); click(p, 'Controls');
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
    const q = inputDevice().p;
    openSetup(q, mode); click(q, 'Controls');
    assert.equal(q.widgets.some(w => w.spec.text === 'Lead falls: Auto'), false);
    q.onDestroy();
  }
});

test('manual Indoor lead records only twelve real fall confirmations while totals remain independent', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  let altitude = 100, reads = 0, starts = 0, stops = 0;
  const motionCallbacks = [], altitudeCallbacks = [];
  class Motion {
    onChange(callback) { motionCallbacks.push(callback); }
    getCurrent() { return { x: 0, y: 0, z: 0 }; }
    start() { starts++; } offChange() {} stop() { stops++; }
  }
  const p = inputDevice({ Accelerometer: Motion, Gyroscope: Motion,
    Barometer: class {
      onChange(callback) { altitudeCallbacks.push(callback); } offChange() {}
      getAltitude() { reads++; return altitude; }
    }, background: { start() {}, stop() {} } }).p;
  openSetup(p, 'Indoor'); click(p, 'Controls'); click(p, 'Lead falls: Auto');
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
  for (let i = 0; i < 20 && !p.widgets.some(w => /^Detected falls ·/.test(w.spec.text)); i++) click(p, 'Next');
  assert.ok(p.widgets.some(w => /^Detected falls ·/.test(w.spec.text)));
  assert.ok(p.widgets.some(w => w.spec.text === 'Climb 1 · 0:04 · 4 m'));
  assert.equal(detectedFalls(p.saved, p.saved.attempts[0]).length, 12);
  assert.equal(p.saved.attempts[0].falls, 2);
  p.onDestroy(); now += 1000; oldAltitude(); oldMotion();
  assert.equal(reads, before); assert.deepEqual(p.motionWindow, {});
});

test('falls-only detection resets across toggles, pause, blur and background without reviving stale motion', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  let starts = 0, stops = 0;
  const callbacks = [];
  class Motion {
    start() { starts++; } stop() { stops++; }
    onChange(callback) { callbacks.push(callback); } offChange() {}
    getCurrent() { return { x: 0, y: 0, z: 980.665 }; }
  }
  const { p } = inputDevice({ Accelerometer: Motion, Gyroscope: Motion, background: { start() {}, stop() {} } });
  openSetup(p, 'Indoor'); click(p, 'Begin session'); p.show('controls'); click(p, 'Lead falls: Auto');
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
  sample(107); sample(103);
  const falls = p.session.current.falls;
  p.show('background'); p.confirmBackground();
  assert.equal(p.motionActive, false);
  assert.deepEqual(p.detector, {});
  p.tick(); assert.equal(p.motionActive, false);
  p.cancelBackground(); p.show('live'); assert.equal(p.motionActive, true);
  sample(105); assert.equal(p.session.current.falls, falls);
  p.onDestroy();
  assert.equal(starts, stops);
});

test('Indoor lead-fall policy follows Auto only when absent and never records rope or boulder events', t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  for (const auto of [false, true]) for (const policy of [undefined, true, false])
    for (const discipline of ['lead', 'top-rope', 'boulder']) {
      const p = inputDevice().p;
      openSetup(p, 'Indoor'); p.setup.discipline = discipline;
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
  const p = inputDevice().p;
  openSetup(p, 'Indoor'); p.setup.auto = true; p.setup.leadFalls = false;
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
});

test('0.45.0 live phase counts, grade controls and result review fit the watch display', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const h = inputDevice();
  const p = h.p;
  p.session = createSession('Outdoor', now);
  p.view = 'live'; p.render();
  assert.ok(p.widgets.some(w => w.type === 'text' && w.spec.text === 'Rest / belay'));
  startAttempt(p.session, now, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  now += 1000; finishAttempt(p.session, now);
  p.render();
  assert.ok(p.widgets.some(w => w.type === 'text' && w.spec.text === '1 route · 1 pitch'));
  startAttempt(p.session, now, { discipline: 'rock', system: 'YDS', grade: '5.10a' });
  now += 1000; finishAttempt(p.session, now);
  p.openEdit(1, 'live');
  const minus = p.widgets.find(w => w.type === 'button' && w.spec.text === '−');
  const plus = p.widgets.find(w => w.type === 'button' && w.spec.text === '+');
  assert.ok(minus.spec.w >= 82 && plus.spec.w >= 82);
  assert.ok(p.widgets.every(w => !w.spec || (w.spec.x >= 0 && w.spec.x + (w.spec.w || 0) <= 480 && w.spec.y >= 0 && w.spec.y + (w.spec.h || 0) <= 480)));
  assert.ok(p.widgets.some(w => w.type === 'text' && w.spec.text === '5.10a' && w.spec.text_size >= 36));
  assert.ok(p.widgets.find(w => w.type === 'button' && w.spec.text === 'Done').spec);
  assert.equal(p.handleCrown('HOME', 1), true);
  p.onDestroy();
});

test('Outdoor active pitch labels add one to completed pitches, including linked pitches', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = inputDevice().p;
  p.session = createSession('Outdoor', now);
  p.view = 'live';
  startAttempt(p.session, now, { discipline: 'rock', system: 'YDS', grade: '5.9', pitchCount: 1 });
  p.render();
  assert.ok(p.widgets.some(w => w.spec.text === 'CLIMB · P1'));
  now++; finishAttempt(p.session, now); p.render();
  assert.ok(p.widgets.some(w => w.spec.text === '1 route · 1 pitch'));
  startAttempt(p.session, now, { discipline: 'rock', system: 'YDS', grade: '5.10a', pitchCount: 2 });
  now++; finishAttempt(p.session, now);
  startAttempt(p.session, now, { discipline: 'rock', system: 'YDS', grade: '5.10b', pitchCount: 1 });
  p.render();
  assert.ok(p.widgets.some(w => w.spec.text === 'CLIMB · P4'));
  p.onDestroy();
});

test('active Indoor stats distinguish completed climbs and review labels the climb index', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = inputDevice().p;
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
});

test('Zepp manifest matches package version and declares unique permissions', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const manifest = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  assert.match(pkg.version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(manifest.app.version.name, pkg.version);
  assert.ok(Number.isInteger(manifest.app.version.code) && manifest.app.version.code > 0);
  assert.equal(new Set(manifest.permissions).size, manifest.permissions.length);
  for (const permission of ['data:user.hd.calorie', 'data:user.hd.body_temp', 'data:user.hd.workout']) assert.ok(manifest.permissions.includes(permission));
  assert.equal(manifest.permissions.includes('data:user.hd.step'), false);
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

test('Data buttons remain inside the circle through the shared button helper', () => {
  const specs = [];
  const p = page({ createWidget: (type, spec) => { if (type === 'button') specs.push(spec); return {}; } });
  p.setup = { mode: 'Indoor' };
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
    p.editView();
    if (mode === 'Boulder') { actions.get('More')(); p.detailsView(); }
    actions.get('Not a climb')();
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
  p.setup = { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.9', autoPitchStart: true };
  const actions = new Map();
  p.text = () => {};
  p.button = (label, _, action) => actions.set(label, action);
  p.setupExtra(); actions.get('Pitch start: On')();
  assert.equal(p.setup.autoPitchStart, false);
  p.saveSetup();
  p.pitchControls(); actions.get('Pitch finish: Off')();
  p.pitchControls(); assert.ok(actions.has('Pitch finish: On'));
  let detail;
  p.dynamic.detail = { setProperty(_, value) { detail = value; } };
  p.updateLive(); assert.match(detail, /Auto/);
  actions.get('Pitch finish: On')(); p.updateLive(); assert.doesNotMatch(detail, /Auto/);
  p.pitchControls(); actions.get('Lead falls: Off')(); p.updateLive(); assert.match(detail, /Auto/);
});

test('live Outdoor setup can turn pitch start off while pitch finish stays enabled', () => {
  const p = page();
  p.session = createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  p.session.autoPitchFinish = true;
  p.setup = { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.9', autoPitchStart: true, autoPitchFinish: true };
  const actions = new Map();
  p.text = () => {}; p.button = (label, _, action) => actions.set(label, action);
  p.setupExtra();
  assert.ok(actions.has('Pitch start: On'));
  actions.get('Pitch start: On')();
  assert.equal(p.setup.autoPitchStart, false);
  p.saveSetup();
  assert.equal(p.session.autoPitchStart, false);
  assert.equal(p.session.autoPitchFinish, true);
});

test('Outdoor pitch auto-start is independent, starts detected pitches, and respects opt-out and legacy sessions', () => {
  const fresh = createSession('Outdoor', 1000, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  assert.equal(fresh.autoPitchStart, true);
  assert.equal(fresh.autoPitchFinish, undefined);
  let startedAt = null;
  const heights = [0, 0.1, 1, 3.2, 3.5];
  const detectState = {};
  heights.forEach((height, i) => autoSample(fresh, detectState, 1000 + i * 1000, height, detect, {}, at => {
    startedAt = at; startAttempt(fresh, at, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  }));
  assert.equal(startedAt, 3000);
  assert.equal(fresh.phase, 'climb');
  assert.equal(fresh.current.auto, true);

  const off = createSession('Outdoor', 1000, { discipline: 'rock', autoPitchStart: false });
  const offState = {};
  heights.forEach((height, i) => autoSample(off, offState, 1000 + i * 1000, height, detect));
  assert.equal(off.phase, 'rest');

  const legacy = createSession('Outdoor', 1000, { discipline: 'rock' });
  delete legacy.autoPitchStart;
  legacy.auto = false; legacy.autoPitchFinish = true; legacy.leadFalls = true;
  const legacyState = {};
  heights.forEach((height, i) => autoSample(legacy, legacyState, 1000 + i * 1000, height, detect));
  assert.equal(legacy.phase, 'rest');
});

test('watch sample auto-start uses selected guide grade and continues its linked pitch', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const p = page();
  p.session = createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  const route = { name: 'Two pitch line', point: { lat: 37.7, lon: -122.4 }, pitches: [
    { discipline: 'rock', system: 'YDS', grade: '5.8' },
    { discipline: 'rock', system: 'YDS', grade: '5.11a' }
  ] };
  p.session.grade = route.pitches[0].grade;
  p.session.selectedRoute = { route, routeIndex: null };
  p.liveFix = () => ({ lat: 37.71, lon: -122.41 });
  p.detector = {};
  let fixReads = 0;
  const liveFix = p.liveFix;
  p.liveFix = () => { fixReads++; return liveFix(); };
  [100, 100, 103.2, 103.5, 106].forEach(altitude => { p.altitudeChanged(altitude); now += 1000; });
  assert.equal(p.session.current.grade, '5.8');
  assert.equal(p.session.current.linkedPitch, false);
  assert.equal(p.session.current.routeName, route.name);
  assert.equal(fixReads, 1);
  finishAttempt(p.session, now);
  p.refreshPitchPrefill();
  p.resetDetector();
  [106, 106, 107, 110, 111].forEach(altitude => {
    p.altitudeChanged(altitude);
    now += 1000;
  });
  assert.equal(p.session.current.auto, true);
  assert.equal(p.session.current.grade, '5.11a');
  assert.equal(p.session.current.linkedPitch, true);
});

test('Choose route opens the finder with offline areas available and Back returning to the owner', () => {
  const { p } = inputDevice({ realSectors: true });
  openSetup(p, 'Outdoor');
  for (const owner of ['setup', 'gps']) {
    if (owner === 'gps') { click(p, 'Begin session'); p.show('gps'); }
    click(p, owner === 'setup' ? 'Choose route' : 'Routes');
    assert.equal(p.view, 'book');
    assert.equal(p.widgets.some(w => w.spec.text === 'Clear all'), false);
    if (owner === 'setup') assert.equal(p.bookPicker.level, 'list');
    else {
      assert.ok(p.widgets.some(w => w.spec.text === 'Settings → Offline areas'));
      assert.ok(p.widgets.some(w => w.spec.text === 'Nearby climbs'));
    }
    assert.equal(p.widgets.some(w => w.spec.text === 'Manage offline areas' || w.spec.text === 'Get areas from phone'), false);
    p.back(); assert.equal(p.view, owner);
  }
  p.onDestroy();
});

test('empty bouldering area picker points to Settings and only offers Back', () => {
  const { p } = inputDevice({ realSectors: true });
  p.session = createSession('Boulder', 1000, { system: 'V', grade: 'V2' });
  p.show('gps');
  assert.equal(p.openPlaces('sectors'), true);
  const texts = p.widgets.map(w => w.spec.text);
  assert.ok(texts.includes('No areas on watch'));
  assert.ok(texts.includes('Settings → Offline areas'));
  assert.equal(p.widgets.some(w => w.spec.text === 'Filter'), false);
  assert.equal(p.widgets.some(w => /found/.test(w.spec.text)), false);
  click(p, 'Back');
  assert.equal(p.view, 'gps');
  p.onDestroy();
});

test('leaving the page cancels pending sector work', () => {
  const audio = {};
  const p = page(audio);
  p.setup = { mode: 'Outdoor' };
  p.openSectors();
  const before = audio.sectorCancels || 0;
  p.onPause();
  assert.ok(audio.sectorCancels > before);
  p.onDestroy();
  assert.ok(audio.sectorCancels > before + 1);
});

test('choose a downloaded crag from the route finder and prepare a top-rope climb without GPS', () => {
  const route = bookRoute();
  const { p } = inputDevice({ realSectors: true, realMaps: true,
    listSectors: () => [{ name: 'Granite', count: 1 }],
    readSector: () => ({ name: 'Granite', routes: [route] }),
    nearbyBook(point) { assert.deepEqual(point, route.point); return [bookRow()]; }
  });
  p.request = () => assert.fail('Offline search should not contact the phone');
  openSetup(p, 'Outdoor'); click(p, 'Lead'); click(p, 'Choose route');
  click(p, 'Browse areas'); click(p, 'Granite');
  assert.equal(p.view, 'book'); assert.equal(p.bookPicker.level, 'list');
  p.back(); assert.equal(p.view, 'places');
  click(p, 'Granite');
  click(p, 'Book route · 5.10b/c'); click(p, 'Prepare route');
  assert.equal(p.view, 'setup'); assert.equal(p.setup.discipline, 'top-rope');
  assert.equal(p.session, null); assert.equal(p.gpsEnabled, false);
  assert.equal(p.preparedRoute.route.name, route.name);
  p.onDestroy();
});

test('nested browsing searches direct and descendant climbs and returns to the same parent', () => {
  const packs = [
    ['Valley'], ['Valley', 'West', 'Wall'], ['Valley', 'East', 'Wall'], ['Elsewhere', 'Wall']
  ].map((path, i) => {
    const name = ['Base', 'Arch', 'Ramp', 'Other'][i];
    const route = bookRoute(bookRow(name));
    return validateArea({ name, path, source: 'Catalogue', routes: [route, {
      name: name + ' block', point: route.point, pitches: [{ discipline: 'boulder', system: 'V', grade: 'V' + (i + 2) }]
    }] });
  });
  {
    const { p } = inputDevice({ realSectors: true, realMaps: true,
      listSectors: () => packs.map(({ name, path }) => ({ name, path, count: 2 })),
      readSector: name => packs.find(pack => pack.name === name) });
    openSetup(p, 'Outdoor'); click(p, 'Choose route'); click(p, 'Browse areas'); click(p, 'Valley ›');
    click(p, 'West ›'); click(p, 'West ⓘ');
    assert.ok(p.widgets.some(w => w.spec.text === '2. West'));
    p.back(); click(p, 'Wall');
    click(p, 'Wall ⓘ');
    assert.ok(p.widgets.some(w => w.spec.text === '3. Wall'));
    click(p, 'Back');
    assert.deepEqual(p.bookPicker.rows.map(r => r.name), ['Arch']);
    p.back(); p.back(); click(p, 'All routes');
    assert.deepEqual(p.bookPicker.rows.map(r => r.name).sort(), ['Arch', 'Base', 'Ramp']);
    click(p, 'Name'); click(p, 'ABCDEF'); click(p, 'A'); click(p, 'Done');
    assert.ok(!p.widgets.some(w => w.spec.text?.startsWith('Base ·')));
    click(p, 'Arch · 5.10b/c'); click(p, 'Prepare route');
    assert.equal(p.preparedRoute.route.name, 'Arch');
    p.onDestroy();
  }
  const { p } = inputDevice({ realSectors: true, realMaps: true,
    listSectors: () => packs.map(({ name, path }) => ({ name, path, count: 2 })),
    readSector: name => packs.find(pack => pack.name === name) });
  p.session = createSession('Boulder', 1000, { system: 'V', grade: 'V2' });
  p.show('gps');
  function browse() {
    if (p.view === 'edit') {
      click(p, 'Choose problem');
      click(p, 'Find problem'); click(p, 'Saved');
    } else click(p, 'Problems');
    assert.equal(p.view, 'places');
    click(p, 'Valley ›'); click(p, 'All problems');
    click(p, 'Valley ⓘ');
    assert.ok(p.widgets.some(w => w.spec.text === '1. Valley'));
    assert.ok(!p.widgets.some(w => w.spec.text === '2. Valley'));
    p.back();
    assert.deepEqual(p.bookPicker.rows.map(r => r.name).sort(), ['Arch block', 'Base block', 'Ramp block']);
  }
  browse(); click(p, 'Arch block · V3'); click(p, 'Use problem');
  assert.equal(p.session.selectedProblem.name, 'Arch block');
  startAttempt(p.session, 2000, { grade: p.session.grade });
  finishAttempt(p.session, 5000).unreviewed = true;
  p.openEdit(0, 'routes');
  browse(); click(p, 'Ramp block · V4'); click(p, 'Use problem');
  assert.equal(p.view, 'edit');
  assert.equal(p.session.attempts[0].routeName, 'Ramp block');
  assert.equal(p.session.selectedProblem.name, 'Arch block');
  p.onDestroy();
});

test('Search by name cancels a pending nearby fix and searches a nested downloaded pack', () => {
  let read, stopped = 0;
  const { p } = inputDevice({ realSectors: true, realMaps: true,
    listSectors: () => [{ name: 'Granite', path: ['Valley', 'Wall'], count: 1 }],
    readSector: () => ({ name: 'Granite', path: ['Valley', 'Wall'], routes: [bookRoute(bookRow('Arch'))] }),
    Geolocation: class {
      onChange(fn) { read = fn; }
      start() {}
      offChange() {}
      stop() { stopped++; }
      getStatus() { return 'A'; }
      getLatitude() { return 40; }
      getLongitude() { return -119; }
    }
  });
  openSetup(p, 'Outdoor'); click(p, 'Choose route');
  assert.equal(typeof read, 'function');
  click(p, 'Search by name');
  assert.equal(p.bookPicker.level, 'groups');
  read();
  assert.equal(stopped, 1);
  click(p, 'ABCDEF'); click(p, 'A'); click(p, 'Done');
  click(p, 'Arch · 5.10b/c'); click(p, 'Prepare route');
  assert.equal(p.preparedRoute.route.name, 'Arch');
  assert.equal(p.session, null);
  p.onDestroy();
});

function sessionSearch(options) {
  const { p } = inputDevice({ realSectors: true, realMaps: true, ...options });
  click(p, 'Climbing'); p.show('gps');
  click(p, 'Routes'); click(p, 'Search by name');
  for (const key of ['ABCDEF', 'A', 'MNOPQR', 'R', 'ABCDEF', 'C']) click(p, key);
  return p;
}

test('setup name search replaces a pending online location query without downloading an area', async () => {
  const { p } = inputDevice({ realSectors: true });
  openSetup(p, 'Outdoor');
  let stale;
  p.request = () => new Promise(resolve => { stale = resolve; });
  click(p, 'Choose route');
  click(p, 'Search by name');
  const requests = [];
  p.request = async query => { requests.push(query); return { routes: [outdoorRoute('Arch')] }; };
  for (const key of ['ABCDEF', 'A', 'MNOPQR', 'R', 'ABCDEF', 'C', 'Done']) click(p, key);
  stale({ routes: [outdoorRoute('Arc stale')] });
  await flushPromises();
  assert.deepEqual(requests, [{ method: 'findRoutes', name: 'ARC' }]);
  assert.ok(!p.widgets.some(w => w.spec.text?.includes('Arc stale')));
  click(p, 'Arch · 5.11a');
  click(p, 'Prepare route');
  assert.equal(p.preparedRoute.route.name, 'Arch');
  p.onDestroy();
});

test('in-session route search works without downloads or GPS and preserves online pitches', async () => {
  const p = sessionSearch();
  const queries = [];
  const route = guidedRoute(2, 'The Arch');
  p.request = async query => { queries.push(query); return { routes: [{ ...route, source: 'openbeta' }] }; };
  click(p, 'Done');
  await flushPromises();
  assert.deepEqual(queries, [{ method: 'findRoutes', name: 'ARC' }]);
  click(p, 'The Arch · 5.10a');
  click(p, 'Use route');
  assert.deepEqual(p.session.selectedRoute.route, route);
  assert.equal(p.session.grade, '5.8');
  p.onDestroy();
});

test('saved routes stay usable during search, after failure and alongside distinct online matches', async () => {
  const saved = bookRoute(bookRow('Arch'));
  const p = sessionSearch({
    listSectors: () => [{ name: 'Granite', count: 1 }],
    readSector: () => ({ name: 'Granite', routes: [saved] })
  });
  let resolve;
  p.request = () => new Promise(done => { resolve = done; });
  const labels = () => p.widgets.map(w => w.spec.text);
  click(p, 'Done');
  assert.ok(labels().includes('Arch · 5.10b/c'));
  click(p, 'Name · ARC');
  p.request = async () => ({ routes: [saved, bookRoute(bookRow('Arc Wall'))] });
  click(p, 'Done');
  await flushPromises();
  resolve({ routes: [bookRoute(bookRow('Arc stale'))] });
  await flushPromises();
  assert.equal(labels().filter(l => l === 'Arch · 5.10b/c').length, 1);
  assert.ok(labels().includes('Arc Wall · 5.10b/c'));
  assert.ok(!labels().includes('Arc stale · 5.10b/c'));
  click(p, 'Name · ARC');
  p.request = async () => { throw Error('Disconnected'); };
  click(p, 'Done');
  await flushPromises();
  assert.ok(labels().includes('Catalogue offline'));
  assert.ok(!labels().includes('Arc Wall · 5.10b/c'));
  click(p, 'Arch · 5.10b/c'); click(p, 'Use route');
  assert.deepEqual(p.session.selectedRoute.route, saved);
  p.onDestroy();
});

test('Home starts at rest in one tap and each climb can be saved without picking anything', () => {
  for (const [mode, choice] of [['Climbing', 'Choose route'], ['Bouldering', 'Choose problem']]) {
    const { p } = inputDevice();
    const buttons = () => p.widgets.filter(w => w.type === 'button').map(w => w.spec.text);
    click(p, mode);
    assert.equal(p.view, 'live');
    assert.equal(p.session.phase, 'rest');
    assert.equal(p.session.grade, null);
    assert.deepEqual(buttons(), ['Start climb', 'Pause', 'Options']);
    p.liveFix = () => bookRow().point;
    p.routeChoices = [bookRoute()];
    click(p, 'Start climb');
    assert.equal(p.session.phase, 'climb');
    assert.ok(!p.dynamic.detail.value.includes('null'));
    click(p, 'End climb');
    assert.equal(p.view, 'edit');
    assert.equal(buttons().includes('Lead'), mode === 'Climbing');
    assert.equal(buttons().includes('Add grade'), false);
    click(p, choice);
    assert.ok(buttons().includes(mode === 'Climbing' ? 'Find route' : 'Find problem'));
    click(p, 'Enter grade'); click(p, '+'); click(p, 'Back'); click(p, 'Back');
    click(p, 'Done');
    assert.equal(p.session.attempts[0].grade, null);
    assert.equal(p.session.attempts[0].routeName, undefined);
    click(p, 'Start climb'); click(p, 'End climb');
    click(p, choice); click(p, 'Enter grade'); click(p, '+');
    const grade = p.gradeDraft.grade;
    click(p, 'Use grade'); click(p, 'Result'); click(p, 'Flash'); click(p, 'Done');
    assert.deepEqual(p.session.attempts.map(a => [a.grade, a.send]), [[null, false], [grade, true]]);
    click(p, 'Start climb');
    assert.equal(p.session.current.grade, null);
    assert.equal(p.session.current.routeName, undefined);
    p.onDestroy();
  }
});

test('a session can alternate rope styles and retain lead estimates only on Lead', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = inputDevice();
  click(p, 'Settings'); click(p, 'Climbing'); click(p, 'Controls'); click(p, 'Lead falls: Off');
  click(p, 'Back'); click(p, 'Save defaults'); click(p, 'Back'); click(p, 'Back');
  click(p, 'Climbing');
  assert.equal(p.session.leadFalls, true);
  for (const [previous, choice] of [['lead', 'Lead'], ['lead', 'Top rope'], ['top-rope', 'Lead']]) {
    click(p, 'Start climb');
    assert.equal(p.session.current.discipline, previous);
    for (const value of [100, 104, 107, 103, 105, 100]) { now += 1000; p.altitudeChanged(value); }
    now += 1000;
    click(p, 'End climb'); click(p, choice); click(p, 'Done');
  }
  assert.deepEqual(p.session.attempts.map(a => [a.discipline, a.falls, a.maxFallM]),
    [['lead', 1, 4], ['top-rope', 0, null], ['lead', 1, 4]]);
  assert.equal(p.session.attempts[1].fallEvents, undefined);
  assert.equal(p.session.attempts[1].leadEstimates, undefined);
  p.openEdit(0, 'routes'); click(p, 'Top rope'); click(p, 'Done');
  assert.equal(p.session.discipline, 'lead');
  p.onDestroy();
});

test('route lookup from review attaches a saved or online route only to the completed climb', async () => {
  const { p } = inputDevice({ realSectors: true, realMaps: true,
    listSectors: () => [{ name: 'Granite', count: 1 }],
    readSector: () => ({ name: 'Granite', routes: [bookRoute(bookRow('Arch'))] }) });
  click(p, 'Climbing');
  for (const online of [false, true]) {
    click(p, 'Start climb'); click(p, 'End climb'); click(p, 'Top rope');
    click(p, 'Choose route'); click(p, 'Find route');
    p.back(); assert.equal(p.view, 'edit');
    click(p, 'Choose route'); click(p, 'Find route');
    if (online) {
      p.request = async () => ({ routes: [guidedRoute(2, 'Arc Wall')] });
      click(p, 'Search by name');
      for (const key of ['ABCDEF', 'A', 'MNOPQR', 'R', 'ABCDEF', 'C', 'Done']) click(p, key);
      await flushPromises();
      click(p, 'Arc Wall · 5.10a');
    } else {
      click(p, 'Browse areas'); click(p, 'Granite'); click(p, 'Arch · 5.10b/c');
    }
    click(p, 'Use route'); assert.equal(p.view, 'edit'); click(p, 'Done');
    assert.equal(p.session.grade, null);
    assert.ok(!p.session.selectedRoute);
  }
  assert.deepEqual(p.session.attempts.map(a => [a.routeName, a.grade, a.discipline]),
    [['Arch', '5.10b/c', 'top-rope'], ['Arc Wall', '5.10a', 'top-rope']]);
  p.onDestroy();
});

test('finding a route preserves a completed group’s individual pitch grades', () => {
  const { p } = inputDevice({ realSectors: true, realMaps: true,
    listSectors: () => [{ name: 'Granite', count: 1 }],
    readSector: () => ({ name: 'Granite', routes: [bookRoute(bookRow('Arch'))] }) });
  click(p, 'Climbing'); click(p, 'Start climb'); click(p, 'End climb');
  const a = p.attempt();
  a.pitchCount = 2;
  a.grade = '5.11a';
  a.guidePitches = ['5.9', '5.11a'].map(grade => ({ discipline: 'lead', system: 'YDS', grade }));
  click(p, 'Top rope'); click(p, 'Choose route'); click(p, 'Find route');
  click(p, 'Browse areas'); click(p, 'Granite'); click(p, 'Arch · 5.10b/c'); click(p, 'Use route');
  assert.equal(a.routeName, 'Arch');
  assert.equal(a.grade, '5.11a');
  assert.deepEqual(a.guidePitches.map(p => [p.grade, p.discipline]), [['5.9', 'top-rope'], ['5.11a', 'top-rope']]);
  p.onDestroy();
});

test('automatic tracking continues while reviewing and ignores catalogue replies for a closed picker', async t => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['Climbing', 'Bouldering']) {
    const { p } = inputDevice({ realSectors: true, realMaps: true });
    click(p, mode);
    const boulder = mode === 'Bouldering';
    const sample = values => { for (const altitude of values) { now += 1000; p.altitudeChanged(altitude); } };
    if (!boulder) p.session.autoPitchFinish = true;
    sample([100, 100, 103.5, 104, 105, 105, 100, 100]);
    click(p, 'Review 1'); click(p, (boulder ? '#' : 'R') + '1 · — · Review');
    click(p, boulder ? 'Choose problem' : 'Choose route');
    click(p, boulder ? 'Find problem' : 'Find route');
    let finish;
    p.request = () => new Promise(resolve => { finish = resolve; });
    click(p, boulder ? 'Search name' : 'Search by name');
    for (const key of ['ABCDEF', 'A', 'MNOPQR', 'R', 'ABCDEF', 'C', 'Done']) click(p, key);
    sample([100, 100, 103.5, 104, 105, 105]);
    assert.equal(p.session.phase, 'climb');
    finish({ problems: [], routes: [bookRoute()] });
    await flushPromises();
    assert.equal(p.view, 'edit');
    assert.equal(p.attempt().grade, null);
    click(p, boulder ? 'Choose problem' : 'Choose route'); click(p, 'Enter grade'); click(p, 'Use grade');
    click(p, 'Done'); click(p, 'Back');
    sample([100, 100]);
    assert.equal(p.session.attempts.length, 2);
    assert.equal(p.session.attempts[0].grade, boulder ? 'V2' : '5.9');
    assert.equal(p.session.attempts[1].grade, null);
    assert.equal(p.session.attempts[1].unreviewed, true);
    p.onDestroy();
  }
});

function detectedBoulder(options = {}) {
  const { p } = inputDevice(options);
  p.session = createSession('Boulder', 1000, { system: 'V', grade: 'V2' });
  startAttempt(p.session, 2000, { grade: 'V2' });
  const attempt = finishAttempt(p.session, 5000);
  attempt.unreviewed = true;
  return { p, attempt };
}

test('detected problem search needs no GPS or pack and applies only the chosen boulder', async () => {
  const { p, attempt } = detectedBoulder();
  const queries = [];
  p.request = async query => {
    queries.push(query);
    return { problems: [outdoorRoute('Rope'), { name: 'Slab', area: 'Garden', point: { lat: 40, lon: 10 },
      pitches: [{ discipline: 'boulder', system: 'Font', grade: '6A' }] }] };
  };
  p.openEdit(0, 'routes');
  click(p, 'Choose problem'); click(p, 'Find problem'); click(p, 'Search name');
  for (const key of ['STUVWX', 'S', 'GHIJKL', 'L', 'ABCDEF', 'A', 'ABCDEF', 'B', 'Done']) click(p, key);
  await flushPromises();
  assert.deepEqual(queries, [{ method: 'climbProblems', name: 'SLAB' }]);
  assert.ok(!p.widgets.some(w => w.spec.text === 'Rope'));
  assert.ok(p.widgets.some(w => w.spec.text === '6A · Garden'));
  assert.equal(attempt.grade, 'V2');
  click(p, 'Slab');
  assert.equal(p.view, 'edit');
  assert.deepEqual([attempt.routeName, attempt.system, attempt.grade], ['Slab', 'Font', '6A']);
  assert.equal(p.session.grade, 'V2');
  assert.equal(attempt.unreviewed, true);
});

test('nearby review uses recorded point and opt-in, ignores late replies and works offline', async () => {
  const point = { lat: 40, lon: 10 };
  const row = { name: 'Edge', point, pitches: [{ discipline: 'boulder', system: 'V', grade: 'V4' }] };
  const { p, attempt } = detectedBoulder({ nearbySectors: () => [row] });
  p.gpsEnabled = true;
  attempt.point = point;
  p.liveFix = () => ({ lat: 34, lon: -118 });
  const queries = [];
  let finish;
  p.request = query => { queries.push(query); return new Promise(resolve => { finish = resolve; }); };
  p.openEdit(0, 'routes');
  assert.equal(p.view, 'edit'); click(p, 'Choose problem'); click(p, 'Find problem');
  assert.equal(p.view, 'problems');
  assert.ok(p.widgets.some(w => w.spec.text === 'Edge'));
  assert.deepEqual(queries, []);
  click(p, 'Online: Off');
  assert.deepEqual(queries, [{ method: 'climbProblems', center: point }]);
  click(p, 'Grade / result');
  finish({ problems: [{ ...row, name: 'Late' }] });
  await flushPromises();
  assert.equal(p.view, 'edit');
  assert.equal(attempt.grade, 'V2');
  p.request = async query => { queries.push(query); throw Error('Offline'); };
  p.openEdit(0, 'routes'); click(p, 'Choose problem'); click(p, 'Find problem');
  await flushPromises();
  assert.equal(queries.length, 2);
  assert.ok(p.widgets.some(w => w.spec.text?.includes('Catalogue offline')));
  click(p, 'Edge');
  assert.equal(attempt.grade, 'V4');
  assert.equal(p.view, 'edit');
});

test('Boulder lookup names subsequent attempts and editing a detection leaves the next problem alone', () => {
  const problems = ['Slab', 'Edge'].map((name, i) => ({ name, point: { lat: 40, lon: 10 },
    pitches: [{ discipline: 'boulder', system: 'V', grade: 'V' + (3 + i) }] }));
  const sector = validateArea({ name: 'Garden', source: 'Test', routes: [...problems, outdoorRoute('Rope')] });
  const { p } = inputDevice({ realSectors: true, listSectors: () => [{ name: sector.name, count: 3 }], readSector: () => sector });
  p.session = createSession('Boulder', 1000, { system: 'V', grade: 'V2' });
  p.show('gps');
  function select(name, reviewBack = false) {
    if (p.view === 'edit') {
      click(p, 'Choose problem');
      click(p, 'Find problem'); click(p, 'Saved');
    } else click(p, 'Problems');
    click(p, 'Garden');
    if (reviewBack) {
      p.back(); p.back();
      assert.ok(p.widgets.some(w => w.spec.text === 'Saved'));
      click(p, 'Saved'); click(p, 'Garden');
    }
    assert.equal(p.view, 'book');
    assert.ok(!p.widgets.some(w => w.spec.text === 'Rope'));
    click(p, name + ' · ' + (name === 'Slab' ? 'V3' : 'V4'));
    click(p, 'Use problem');
  }
  select('Slab');
  assert.equal(p.view, 'live');
  assert.equal(p.session.selectedProblem.name, 'Slab');
  startAttempt(p.session, 2000, { grade: p.session.grade });
  finishAttempt(p.session, 5000).unreviewed = true;
  assert.equal(p.session.attempts[0].routeName, 'Slab');
  p.openEdit(0, 'routes');
  select('Edge', true);
  assert.equal(p.view, 'edit');
  assert.equal(p.session.attempts[0].routeName, 'Edge');
  assert.equal(p.session.attempts[0].grade, 'V4');
  assert.equal(p.session.selectedProblem.name, 'Slab');
  assert.equal(p.session.grade, 'V3');
  p.show('gps'); click(p, 'Clear problem');
  assert.equal(p.session.selectedProblem, undefined);
  assert.equal(p.session.grade, null);
  assert.equal(p.setup.grade, null);
  p.startPitch(6000, false);
  assert.equal(p.session.current.grade, null, 'the next unnamed boulder stays ungraded');
  p.onDestroy();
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

test('combined source duplicate favors personal route, and cancelled prompt never changes current pitch', () => {
  const area = outdoorRoute('Shared');
  const sector = outdoorRoute('Shared', '5.15a');
  const p = page({ nearbySectors: () => [sector, sector] });
  p.session = createSession('Outdoor', 0, { discipline: 'rock' });
  p.routeChoices = [area, outdoorRoute('Personal')];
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

test('dense picker local history choice requires zero sector files and keeps Unlisted and Cancel', () => {
  let reads = 0;
  const p = page({ nearbySectorNames: () => Array.from({ length: 24 }, (_, i) => String(i)), nearbySectors() { reads++; return []; } });
  p.session = createSession('Outdoor', 0, { discipline: 'rock' });
  p.routeChoices = [outdoorRoute('Personal')];
  p.liveFix = () => ({ lat: 37.7, lon: -122.4 });
  p.requestRouteStart();
  const actions = new Map(); p.text = () => {}; p.button = (label, _, action) => actions.set(label, action);
  p.routePromptView(); actions.get('History')();
  assert.equal(reads, 0);
  assert.equal(p.routePrompt.routes.length, 1);
  p.routePromptView(); actions.get('Personal · 5.9')();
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

test('Data origin, navigation keys and compass lifecycle use supported paths', () => {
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
  p.onDestroy();
});

test('Display, controls, compass and live Data buttons stay inside the circle with nonoverlapping rows', () => {
  const specs = [];
  const p = page({ createWidget(type, spec) { if (type === 'button') specs.push(spec); return { setProperty() {} }; } });
  p.session = createSession('Outdoor', 0); p.setup = { mode: 'Outdoor' }; p.view = 'live';
  p.initDataSensors({}); p.dataTextProperty = 'text';
  p.live(); p.controls(); p.openDisplay(); p.displayView(); p.displayAlertsView();
  for (const b of specs) for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
});

test('Live stats opens through Options at rest and directly during a climb', () => {
  for (const auto of [false, true]) {
    const { p } = inputDevice();
    p.session = createSession('Boulder', 0); p.session.auto = auto; p.view = 'live'; p.render();
    assert.ok(!p.widgets.some(w => w.spec.text === 'Live stats'));
    const start = p.widgets.find(w => w.type === 'button' && w.spec.text === 'Start climb');
    const options = p.widgets.find(w => w.type === 'button' && w.spec.text === 'Options');
    assert.equal(options.spec.normal_color, 0x545f69);
    assert.equal(start.spec.normal_color, 0x74f896);
    options.spec.click_func();
    const menuStats = p.widgets.find(w => w.type === 'button' && w.spec.text === 'Live stats');
    assert.ok(menuStats); assert.equal(menuStats.spec.normal_color, 0x545f69);
    menuStats.spec.click_func(); assert.equal(p.view, 'data'); p.back(); assert.equal(p.view, 'menu');
    click(p, 'Back'); click(p, 'Start climb'); click(p, 'Live stats');
    assert.equal(p.view, 'data'); p.back(); assert.equal(p.view, 'live');
    p.onDestroy();
  }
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

test('one-tap start opens a live session only once', () => {
  const { p, calls } = sensorPage();
  p.view = 'setup'; p.render();
  const buttons = p.widgets.filter(w => w.type === 'button');
  const begin = buttons.find(w => w.spec.text === 'Begin session');
  assert.ok(begin);
  assert.ok(begin.spec.x === 78 && begin.spec.w === 324);
  begin.spec.click_func();
  assert.ok(p.session); assert.equal(p.view, 'live');
  assert.equal(calls.hrReads, 0);
  p.onPause();
  const subscriptions = calls.hrOn;
  begin.spec.click_func();
  assert.equal(calls.hrOn, subscriptions);
});

test('new setup sessions store their UTC offset and setup resume preserves it', t => {
  let now = 1_700_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const fresh = sensorPage().p;
  fresh.saveSetup();
  assert.equal(fresh.session.utcOffsetMinutes, -new Date(now).getTimezoneOffset());

  const resumed = sensorPage().p;
  resumed.session = createSession('Boulder', now);
  resumed.session.utcOffsetMinutes = 123;
  resumed.saveSetup();
  assert.equal(resumed.session.utcOffsetMinutes, 123);
});

test('setup layout keeps full-width start and controls in every mode', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const { p } = sensorPage({ setup: { mode, discipline: mode === 'Boulder' ? 'boulder' : 'lead' } });
    p.view = 'setup'; p.render();
    const get = label => p.widgets.find(w => w.type === 'button' && w.spec.text === label)?.spec;
    const begin = get('Begin session'), controls = get('Controls');
    assert.deepEqual([begin.x, begin.w], [78, 324], `${mode} start width and alignment`);
    assert.equal(get('Signals'), undefined);
    assert.deepEqual([controls.x, controls.w], [78, 324]);
    if (mode === 'Boulder') assert.ok(!get('Boulder'), `${mode} no interactive discipline button`);
    else assert.equal(get('Lead')?.x, 78, `${mode} discipline button aligned`);
    p.session = createSession(mode, Date.now()); p.gpsEnabled = mode === 'Outdoor' || mode === 'Boulder';
    p.view = 'setup'; p.render();
    assert.deepEqual([get('Controls').x, get('Controls').w], [78, 324], `${mode} editing controls width and alignment`);
  }
});

test('live sensors reject invalid readings, stale detector seeds and callbacks from previous subscriptions', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p, sensors, hr, alt } = sensorPage();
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
  const { p, sensors, calls, alt } = sensorPage({ setup: { auto: true } });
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

test('direct start preserves the plan and supports editing setup in all modes', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const { p } = sensorPage({ setup: { mode, discipline: mode === 'Boulder' ? 'boulder' : 'lead' } });
    const plan = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 3, restSeconds: 30 };
    if (mode === 'Indoor') p.setup.plan = plan;
    click(p, 'Begin session');
    if (mode === 'Indoor') assert.equal(p.session.plan, plan);
    p.show('setup');
    assert.ok(p.widgets.some(w => w.spec.text === 'Save setup'));
    assert.equal(p.widgets.some(w => w.spec.text === 'Signals'), false);
  }
});

test('Live phone sends fresh and paused frozen frames in all modes, closes on focus loss and ignores late acknowledgement', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const p = page(); p.session = createSession(mode, now);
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

test('GPS wall rejection clears live position before matching and reset discards previous wall state', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const { p, gps } = sensorPage({ setup: { mode: 'Outdoor', discipline: 'rock', system: 'YDS', grade: '5.9', gpsEnabled: true } });
  p.saveSetup(); p.gpsEnabled = true; p.syncGps(); gps();
  assert.ok(p.position);
  startAttempt(p.session, now);
  p.session.current.point = { ...p.position };
  p.geolocation.getLatitude = () => 38.7;
  now += 1000; gps();
  assert.equal(p.position, null); assert.equal(p.liveFix(), null);
  p.stopGps(); assert.deepEqual(p.wallState, {});
});

test('Live phone status updates dynamically and closing covers replacement, finish, background and destruction', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = inputDevice(); openSetup(p, 'Indoor'); click(p, 'Begin session'); p.show('phone');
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
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const disk = new Map(), spoken = [];
    let fail = false;
    const storage = { getItem: key => disk.get(key), removeItem: key => disk.delete(key),
      setItem(key, value) { if (fail && key === 'climb-voice') throw Error('Private storage details'); disk.set(key, value); } };
    const options = { historyStorage: storage, playVoice: (...args) => spoken.push(args) };
    const h = inputDevice(options), p = h.p;
    assert.equal(p.voiceLanguage, '');
    openSetup(p, mode);
    click(p, 'Display'); click(p, 'Alerts: 0');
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
    h.key('BACK');
    assert.equal(p.view, origin);
    stale(); assert.equal(p.voiceLanguage, 'en');
    p.onDestroy();
    const q = inputDevice(options).p;
    assert.equal(q.voiceLanguage, 'en');
    openSetup(q, mode);
    click(q, 'Begin session');
    q.show('displayAlerts'); click(q, 'Voice');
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

test('real activity, pressure, nutrition and workout boundaries speak exact cue ids once', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  now = 1000;
  const cues = [];
  const { p } = inputDevice({ playVoice: (language, cue) => cues.push([language, cue]) });
  click(p, 'Climbing'); p.voiceLanguage = 'en';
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
  const q = inputDevice({ playVoice: (language, cue) => cues.push([language, cue]),
    Vibrator: class { stop() {} start() {} } }).p;
  openSetup(q, 'Boulder'); click(q, 'Begin session'); q.voiceLanguage = 'en';
  q.session.plan = { rounds: 1, exercises: [{ discipline: 'boulder', system: 'V', grade: q.session.grade, reps: 2, restSeconds: 3, climbSeconds: 3 }] };
  q.session.planStartedAt = now;
  q.toggleClimb(); now += 3000; q.tick(); q.tick();
  assert.deepEqual(cues.at(-1), ['en', 'target']);
  q.toggleClimb(); now += 3000; q.tick(); q.tick();
  assert.deepEqual(cues.at(-1), ['en', 'ready']);
  assert.equal(cues.filter(([, cue]) => cue === 'target').length, 1);
  assert.equal(cues.filter(([, cue]) => cue === 'ready').length, 1);
  cues.length = 0; q.onDestroy();
});

test('voice pacing and cleanup block stale, paused, hidden and recording playback without changing legacy tones', t => {
  let now = 1000, stopped = 0;
  const cues = [];
  t.mock.method(Date, 'now', () => now);
  const { p } = inputDevice({ stopCue() { stopped++; }, playVoice: (_, cue) => cues.push(cue),
    start: () => () => {} });
  openSetup(p, 'Indoor'); click(p, 'Begin session');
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
  const recordingStops = stopped;
  p.onPause(); assert.ok(stopped > recordingStops);
  assert.equal(p.speakAlert('lap'), false);
  p.onDestroy(); assert.equal(p.speakAlert('lap'), false);
});

test('voice stops on preview exit, background, finish and teardown without starting audio from stale controls', () => {
  let stops = 0;
  const h = inputDevice({ stopCue() { stops++; }, playVoice() {},
    background: { start() {}, stop() {} }, launchApp() {} });
  const p = h.p;
  openSetup(p, 'Indoor'); click(p, 'Begin session'); p.voiceLanguage = 'en';
  p.show('displayAlerts'); click(p, 'Voice'); click(p, 'Try voice');
  const stale = p.widgets.find(w => w.spec.text === 'Try voice').spec.click_func;
  const previewStops = stops;
  click(p, 'Back');
  assert.equal(stops, previewStops + 1);
  stale(); assert.equal(stops, previewStops + 1);
  p.show('background');
  const before = stops; p.confirmBackground();
  assert.ok(stops > before);
  p.cancelBackground();
  p.show('finish');
  const beforeFinish = stops;
  click(p, 'Save & finish');
  assert.ok(stops > beforeFinish);
  const beforeDestroy = stops;
  p.onDestroy();
  assert.ok(stops > beforeDestroy);
});

test('saved Stats and delete confirmation release heart rate and fit the circle and every mode', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const h = sessionDevice(mode); const p = h.p;
    h.emit(150); now += 1000;
    p.show('finish'); click(p, 'Save & finish');
    const stats = p.widgets.find(w => w.spec.text === 'Stats').spec;
    assert.equal(stats.y, 67);
    assert.equal(stats.x, 300);
    click(p, 'Stats'); assert.equal(p.view, 'historyStats');
    assert.equal(h.listeners.size, 0);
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
    assert.equal(h.listeners.size, 0);
    click(p, 'Keep activity'); assert.equal(p.view, 'historyStats');
    p.back(); assert.equal(p.view, 'summary'); assert.equal(h.listeners.size, 0);
    p.onDestroy(); now += 1000;
  }
});

test('confirmed watch deletion stops recording and late pending sync cannot recreate it', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const removed = [];
  const h = sessionDevice('Outdoor', { delete(id, pin) { removed.push([id, pin]); return true; } });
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
  assert.equal(h.listeners.size, 0);
  assert.deepEqual(removed, Array.from({ length: 13 }, (_, pin) => [id, pin]));
  now = 5000; h.emit(125); p.tick();
  acknowledge({ ok: true }); await flushPromises();
  assert.equal(p.records.has(id), false); assert.equal(sent.length, 1);
  p.onDestroy();
});

test('Outdoor Breaks is independent from Live and requires fresh consent that hardware Back cancels', () => {
  const h = sessionDevice('Outdoor'); const p = h.p;
  assert.equal(p.session.pauseSync, false); p.livePhone = true;
  p.show('menu');
  for (const label of ['Climb setup', 'Previous climbs', 'Climbing phases', 'Live stats', 'Back', 'Breaks']) assert.ok(p.widgets.some(w => w.spec.text === label));
  click(p, 'Breaks'); click(p, 'Share pauses: Off');
  const consent = p.widgets.find(w => w.spec.text === 'Enable sharing');
  const text = p.widgets.map(w => w.spec.text).filter(Boolean).join(' ');
  for (const phrase of ['Session stats', 'paired phone', 'Last pause stays after resume', 'finished sync', 'Logbook Clear', 'Separate from Live phone']) assert.ok(text.includes(phrase));
  p.handleKey('BACK', 'CLICK');
  assert.equal(p.pauseConsent, null); consent.spec.click_func(); assert.equal(p.session.pauseSync, false);
  p.show('breaks'); click(p, 'Share pauses: Off'); click(p, 'Enable sharing');
  assert.equal(p.session.pauseSync, true); assert.equal(p.livePhone, true); assert.equal(p.gpsEnabled, false);
  click(p, 'Share pauses: On'); assert.equal(p.session.pauseSync, false); assert.equal(p.livePhone, true);
  assert.ok(p.widgets.some(w => w.spec.text === 'Clear old copies in Logbook'));
  p.show('menu'); p.takeBreak(); assert.equal(p.view, 'menu');
  for (const mode of ['Indoor', 'Boulder']) {
    const { p } = sessionDevice(mode); p.show('menu');
    assert.equal(p.widgets.some(w => w.spec.text === 'Breaks'), false);
    p.takeBreak(); assert.notEqual(p.view, 'breakExit');
  }
});

test('pause sharing sends only after a durable checkpoint, whitelists statistics/GPS and retries once per pause', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = sessionDevice('Outdoor'); const s = p.session;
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
  for (const key of ['current', 'attempts', 'phaseStats', 'durations', 'trace', 'tracePhases', 'pauses', 'hrSum', 'hrCount', 'hrMax', 'hrZones', 'hrCoverageMs', 'calorieDelta']) assert.ok(key in packet, key);
  assert.equal(packet.gps, undefined);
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
  const h = sessionDevice('Outdoor', { exit() {
    exits++; assert.equal(p.storedCurrent().startedAt, p.session.startedAt); assert.equal(p.storedCurrent().phase, 'paused');
    assert.equal(h.listeners.size, 0); assert.equal(p.livePhone, false);
  } }); p = h.p;
  h.emit(150); now++; p.pauseTracking(); p.persist(); p.livePhone = true;
  p.show('menu'); click(p, 'Breaks'); click(p, 'Resume later');
  assert.equal(exits, 0); assert.equal(p.view, 'breakExit');
  click(p, 'Keep open'); assert.equal(p.view, 'breaks'); assert.equal(h.listeners.size, 0);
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
    const h = sessionDevice('Outdoor', {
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
  const h = sessionDevice('Outdoor'); const source = h.p;
  now += 1000; source.pauseTracking(); source.session.pauseSync = true; source.persist(); await flushPromises();
  const checkpoint = JSON.parse(JSON.stringify(source.storedCurrent()));
  const pausedAt = checkpoint.pausedAt;
  const duration = getTotals(checkpoint, now).totalDuration;
  source.onPause(); now += 86400000;
  const sent = []; let listeners = 0;

  const p = page({ current: checkpoint,
    HeartRate: class { onCurrentChange() { listeners++; } offCurrentChange() {} },
    request: async data => { if (data.method === 'climbPaused') sent.push(data); return { saved: true }; },
    createWidget(type, spec) { return { type, spec, setProperty() {} }; }
  }); p.render = p.renderPage; p.build(); await flushPromises();

  assert.equal(sent.length, 1); assert.equal(sent[0].session.pausedAt, checkpoint.pausedAt);
  assert.equal(p.session.phase, 'paused'); assert.equal(p.session.finishedAt, null);
  assert.equal(getTotals(p.session, now).totalDuration, duration);
  assert.equal(listeners, 0); assert.ok(!p.recoveryState); assert.equal(p.writes.length, 0);
  assert.equal(p.session.pauses, undefined);
  p.show('live'); click(p, 'Resume');
  assert.equal(p.session.phase, 'rest'); assert.deepEqual(p.session.pauses, [[pausedAt, now]]);
  assert.equal(getTotals(p.session, now).totalDuration, duration);
});

test('Breaks cleanup invalidates stale acknowledgements', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const close of [p => p.onPause(), p => p.onDestroy(), p => p.resetSessionState()]) {
    const { p } = sessionDevice('Outdoor'); let acknowledge;
    p.request = () => new Promise(resolve => { acknowledge = resolve; });
    now++; p.pauseTracking(); p.session.pauseSync = true; p.persist();
    close(p); acknowledge({ saved: true }); await flushPromises();
    assert.equal(p.pauseTransfer, null); assert.equal(p.pauseNotice, '');
  }
});

test('finish delegates approach/prep/descent closure to finishSession and preserves final descent cuts after paused resume', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const phase of ['approach', 'prep', 'descent']) for (const paused of [false, true]) {
    const { p } = sessionDevice('Outdoor'); setPhase(p.session, phase, now);
    const firstCut = p.session.descentCuts && p.session.descentCuts[0];
    now += 1000;
    if (paused) { p.pauseTracking(); p.persist(); now += 86400000; }
    p.show('finish'); click(p, 'Save & finish');
    assert.equal(p.saved.phase, 'finished'); assert.equal(p.saved.durations[phase], 1000);
    if (phase === 'descent') assert.deepEqual(p.saved.descentCuts[0], firstCut);
    assert.equal(p.writes[0].durations[phase], 1000); now += 1000;
  }
});

test('Outdoor live controls expose no travel Lap and legacy BACK values do nothing', () => {
  const p = page(); p.session = createSession('Outdoor', 1000); setPhase(p.session, 'approach', 1000); p.show('live');
  assert.equal(p.widgets.some(w => w.type === 'button' && w.spec.text === 'Lap'), false);
  p.session.backOther = 'Lap'; assert.equal(p.handleKey('BACK', 'CLICK'), false); assert.equal(p.session.travelLaps, undefined);
  assert.equal(p.view, 'live');
  p.session.backOther = 'Phase menu'; assert.equal(p.handleKey('BACK', 'CLICK'), false);
  assert.equal(p.view, 'live'); assert.equal(p.session.phase, 'approach');
});

test('Outdoor nutrition seeds only new sessions and its shared editor returns through button or physical Back', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = inputDevice();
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
  for (const mode of ['Indoor', 'Boulder']) {
    const { p } = inputDevice();
    p.records.set(activityKey(mode), JSON.stringify({ alerts: { nutritionMinutes: 20 } }));
    p.setup = { mode, discipline: mode === 'Boulder' ? 'boulder' : 'lead', system: mode === 'Boulder' ? 'V' : 'YDS', grade: mode === 'Boulder' ? 'V2' : '5.9' };
    p.saveSetup();
    assert.equal(p.session.nutritionMinutes, undefined);
    p.onDestroy();
  }
});

test('Transition completes a two-pitch guided handoff and then starts a new route', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = inputDevice();
  p.session = createSession('Outdoor', now, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  const route = guidedRoute(2);
  p.chooseRoute(route, true);
  const transition = () => p.transitionPhase();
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

test('watch Logbook Load is explicit, fits beside More sessions and returns to the same list without tick reads', t => {
  const now = new Date(2026, 11, 18, 12).getTime();
  t.mock.method(Date, 'now', () => now);
  for (const count of [0, 1, 7]) {
    const h = inputDevice();
    const p = h.p;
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
    focusLabel(h, 'Load'); h.key('SELECT');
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
    focusLabel(h, count ? 'Next' : 'Back');
    h.key('BACK');
    assert.equal(p.view, 'historyLoad', 'first BACK clears button focus');
    h.key('BACK');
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
});

test('Logbook and Load distinguish first-run from malformed indexes and keep Back usable with null entries', () => {
  const storeSource = readFileSync(new URL('../common/store.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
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
    const { p } = inputDevice({ loadIndex: value => store.loadIndex(value) });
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
});

test('full or unreadable history blocks a new start', () => {
  for (const index of [Array.from({ length: 12 }, (_, id) => ({ id })), null, [null]]) {
    const { p } = inputDevice({ loadIndex: () => index });
    openSetup(p, 'Indoor'); click(p, 'Begin session');
    assert.equal(p.view, 'capacity');
    assert.ok(!p.session);
    click(p, 'Back');
    assert.equal(p.view, 'home');
  }
});

test('discarding a guided pitch clears the persisted and displayed continuation', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { p } = sessionDevice('Outdoor');
  p.chooseRoute(guidedRoute(), true);
  p.startPitch(++now, false);
  p.continuePitch();
  finishAttempt(p.session, ++now, { style: 'Flash' });
  p.persist();
  const surviving = structuredClone(p.session.attempts.slice(1));
  p.openEdit(0, 'live');
  click(p, 'More'); click(p, 'Discard'); click(p, 'Discard');
  assert.deepEqual(p.session.attempts, surviving);
  assert.equal(p.pitchPrefill, null);
  assert.equal(p.setup.grade, null);
  assert.equal(p.nextPitch, false);
  const { p: reopened } = inputDevice({ current: p.storedCurrent() });
  reopened.toggleClimb();
  assert.equal(reopened.session.current.grade, null);
  assert.equal(reopened.session.current.routeIndex, 2);
  p.onDestroy(); reopened.onDestroy();
});

test('Saving keeps unreviewed climbs and the active attempt', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['Outdoor', 'Boulder']) {
    const { p } = sessionDevice(mode);
    for (let i = 0; i < 2; i++) {
      startAttempt(p.session, ++now);
      finishAttempt(p.session, ++now).unreviewed = true;
    }
    startAttempt(p.session, ++now);
    p.pauseTracking(++now); p.persist();
    p.show('finish');
    assert.ok(p.widgets.some(w => w.spec.text === 'Save & finish'));
    assert.ok(p.widgets.some(w => w.spec.text === 'Keep tracking'));
    assert.equal(p.widgets.some(w => w.spec.text === 'Resume to review climbs before saving'), false);
    click(p, 'Keep tracking');
    assert.equal(p.session.phase, 'paused');
    p.show('finish');
    click(p, 'Save & finish');
    assert.equal(p.session, null);
    assert.equal(p.saved.phase, 'finished');
    assert.equal(p.saved.attempts.length, 3);
    assert.equal(p.saved.attempts[0].unreviewed, true);
    assert.equal(p.saved.attempts[0].grade, null);
    assert.equal(p.saved.attempts[1].unreviewed, true);
    assert.equal(p.saved.attempts[1].grade, null);
    assert.equal(p.saved.attempts[2].unreviewed, undefined);
    assert.equal(p.saved.attempts[2].style, 'Attempt');
    assert.equal(p.saved.attempts[2].grade, null);
    p.onDestroy();
  }
});

test('recovery requires a verified history pair and never reopens a committed checkpoint', () => {
  const disk = new Map();
  let fail = false;
  const historyStorage = { getItem: k => disk.get(k), setItem: (k, v) => disk.set(k, v),
    removeItem(k) { if (!fail) disk.delete(k); } };
  const checkpoint = createSession('Boulder', 1000);
  pauseSession(checkpoint, 2000);
  const finished = createSession('Boulder', 1000);
  finishSession(finished, 3000);
  const open = () => inputDevice({ historyStorage }).p;
  disk.set('current', JSON.stringify(checkpoint));
  disk.set('session-1000', JSON.stringify(finished));
  const partial = open();
  assert.equal(partial.session.phase, 'paused');
  partial.onDestroy();
  disk.set('history', JSON.stringify([{ id: '1000', mode: 'Boulder', count: 0 }]));
  disk.set('session-1000', 'invalid');
  assert.equal(open().view, 'recoveryFailed');
  assert.equal(JSON.parse(disk.get('current')).phase, 'paused');
  disk.set('session-1000', JSON.stringify(finished));
  fail = true;
  assert.equal(open().view, 'recoveryFailed');
  fail = false;
  assert.equal(open().view, 'home');
  assert.equal(disk.has('current'), false);
  assert.equal(open().session, null);
  assert.equal(JSON.parse(disk.get('session-1000')).finishedAt, 3000);
  disk.set('current', 'invalid');
  const blocked = open();
  assert.equal(blocked.view, 'recoveryFailed');
  blocked.saveSetup();
  assert.equal(disk.get('current'), 'invalid');
});

test('failed watch history writes preserve the frozen endpoint until verified retry, then relay phone refusal', async () => {
  const disk = new Map();
  let fail = true, requests = 0;
  const { p } = inputDevice({ historyStorage: {
    getItem: key => disk.get(key), removeItem: key => disk.delete(key),
    setItem(key, value) { if (!fail || key !== 'history') disk.set(key, value); },
  } });
  p.syncStatus = p.renderSyncStatus;
  p.request = async () => { requests++; return { ok: false, reason: requests === 1 ? 'full' : 'verify' }; };
  openSetup(p, 'Indoor'); click(p, 'Begin session');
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
});

test('first crown step chooses a route, with explicit shared GPS warning and filters still reachable', () => {
  for (const delta of [1, -1]) {
    const rows = ['First', 'Second', 'Third'].map(name => ({ ...bookRow(), name }));
    const { p, crown } = inputDevice({ realSectors: true, nearbyBook: () => rows });
    openSetup(p, 'Outdoor');
    click(p, 'Choose route');
    crown(-delta);
    assert.ok(focusedButton(p).spec.text.startsWith(delta === 1 ? 'First' : 'Third'));
    if (delta === 1) {
      p.buttonFocus.move(-1); assert.equal(focusedButton(p).spec.text, 'Browse areas');
      p.buttonFocus.move(1);
    }
    p.buttonFocus.press();
    assert.ok(p.widgets.some(w => /Shared GPS/.test(w.spec.text)));
    assert.ok(!p.session);
  }
});

test('low moves is a rest-only boulder Auto choice in either app', () => {
  const { p } = inputDevice();
  click(p, 'Bouldering'); p.show('controls');
  if (!p.session.auto) click(p, 'Auto: Off');
  click(p, 'Low moves: Off'); assert.equal(p.session.lowTraverse, true);
  click(p, 'Auto: On');
  assert.ok(!p.widgets.some(w => /Low moves/.test(w.spec.text)));
});

test('GPS page reports host mode after an explicit location request', () => {
  let reads = 0, mode = 0;
  const { p } = inputDevice({ Geolocation: class {
    start() {} stop() {} onChange() {} offChange() {} getStatus() { return 'A'; }
    getSetting() { reads++; if (mode === null) throw Error(); return { mode }; }
  } });
  click(p, 'Climbing');
  const title = () => p.widgets.find(w => w.spec.y === 47)?.spec.text;
  p.show('gps');
  assert.equal(reads, 1);
  for (const [value, expected] of [[0, 'Watch GPS · Accuracy'], [1, 'Watch GPS · Auto'], [4, 'Watch GPS · Super saving'],
    [null, 'CLIMBING GPS'], [9, 'CLIMBING GPS']]) {
    mode = value;
    p.render();
    assert.equal(title(), expected);
  }
  p.onDestroy();
});

test('home picker offers Climbing, Bouldering, Logbook and Settings without workout setup', () => {
  const { p } = inputDevice();
  p.show('home');
  const entries = p.widgets.filter(w => w.type === 'button');
  assert.deepEqual(entries.map(w => w.spec.text), ['Climbing', 'Bouldering', 'Logbook', 'Settings']);
  entries.forEach(entry => assert.equal(entry.spec.normal_color, 0x000000));
  const climbing = entries.find(w => w.spec.text === 'Climbing');
  assert.equal(climbing.spec.y, 214); assert.equal(climbing.spec.h, 52);
  entries.filter(w => w !== climbing).forEach(sibling => assert.ok(climbing.spec.text_size > sibling.spec.text_size));
  entries.sort((a, b) => a.spec.y - b.spec.y);
  for (let i = 1; i < entries.length; i++) {
    const a = entries[i - 1].spec, b = entries[i].spec;
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y, `${a.text} overlaps ${b.text}`);
  }
  click(p, 'Settings'); assert.equal(p.view, 'settings');
  click(p, 'Offline areas'); assert.equal(p.view, 'sectors');
  p.back(); assert.equal(p.view, 'settings');
  p.back(); assert.equal(p.view, 'home');
  p.show('home'); click(p, 'Logbook'); assert.equal(p.view, 'history');
  p.show('home'); openSetup(p, 'Outdoor'); assert.equal(p.setup.mode, 'Outdoor');
  assert.equal(p.setup.discipline, 'lead');
  assert.equal(p.widgets.some(w => w.spec.text === 'Lead' && w.type === 'button'), true);
  click(p, 'Lead'); assert.equal(p.setup.discipline, 'top-rope');
  assert.equal(p.widgets.some(w => w.spec.text === 'Top rope' && w.type === 'button'), true);
  click(p, p.setup.system);
  assert.equal(p.setup.system, 'French');
  click(p, 'Top rope');
  assert.equal(p.setup.discipline, 'lead');
  assert.equal(p.setup.system, 'French');
  const beforeGrade = p.setup.grade;
  click(p, '+');
  assert.notEqual(p.setup.grade, beforeGrade);
  assert.equal(p.widgets.some(w => /Mountain|3D dist|Technical climbing/.test(w.spec.text || '')), false);
  p.onDestroy();
});

test('new watch sessions apply only a saved grade system supported by the selected discipline', () => {
  const p = page();
  p.render = p.renderPage;
  p.build(); p.show('home');
  p.loadActivityProfile = mode => { p.activityProfile = { gradeSystem: mode === 'Boulder' ? 'Font' : 'French' }; };
  p.selectMode('Outdoor'); p.setupView();
  assert.equal(p.setup.system, 'French');
  p.selectMode('Boulder'); p.setupView();
  assert.equal(p.setup.system, 'Font');
  p.loadActivityProfile = () => { p.activityProfile = { gradeSystem: 'V' }; };
  p.selectMode('Outdoor'); p.setupView();
  assert.equal(p.setup.system, 'YDS');
  p.onDestroy();
});

function belayReplay(tick, heights, options = {}) {
  const { p } = inputDevice();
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
  for (const route of [null, guidedRoute(1)]) {
    const p = belayReplay(ms => now += ms, [101, 103, 105, 107, 110, 110.2, 110, 110.5], { route });
    assert.equal(p.session.phase, 'rest');
    assert.match(p.dynamic.detail.value, /Belay estimate/);
    assert.equal(p.session.nextPitch, false);
    assert.ok(!JSON.stringify(p.session).includes('belay'));
    const end = p.session.attempts[0].finishedAt;
    for (let i = 0; i < 10; i++) { now += 1000; p.altitudeChanged(110); }
    p.transitionPhase();
    assert.equal(p.session.current.routeIndex, 1);
    assert.equal(p.session.current.linkedPitch, true);
    assert.equal(p.session.current.routeName, route?.name);
    assert.equal(p.session.current.startedAt - end, 10000);
    assert.equal(p.session.attempts.length, 1);
    p.onDestroy();
  }
});

test('an auto-started Outdoor pitch keeps the detector base for a stable high belay estimate', t => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  const { p } = inputDevice();
  p.session = createSession('Outdoor', now, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  p.session.autoPitchStart = true;
  p.session.autoPitchFinish = false;
  for (const height of [100, 100, 103.2, 103.5, 106]) {
    now += 1000;
    p.altitudeChanged(height);
  }
  assert.equal(p.session.current.auto, true);
  assert.equal(p.session.current.startAltitude, 100);
  assert.equal(p.session.current.highestAltitude, 106);
  assert.equal(p.belay.attempt, p.session.current);
  assert.equal(p.belay.last, 106);
  for (const height of [106, 106, 106, 106, 106, 106]) {
    now += 1000;
    p.altitudeChanged(height);
  }
  p.transitionPhase();
  assert.equal(p.session.phase, 'rest');
  assert.equal(p.session.attempts.length, 1);
  assert.equal(p.session.attempts[0].startAltitude, 100);
  assert.equal(p.belay.ready, true);
  p.onDestroy();
});

test('altitude sampling uses one timestamp and keeps auto-start baseline and latest height', t => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now++);
  const { p } = inputDevice();
  p.session = createSession('Outdoor', 10000, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  p.session.autoPitchStart = true;
  p.session.autoPitchFinish = false;
  for (const height of [100, 100, 103.2, 103.5, 106]) {
    now += 1000;
    p.altitudeChanged(height);
    assert.equal(p.altAt, p.altSampleAt);
  }
  assert.equal(p.session.current.auto, true);
  assert.equal(p.session.current.startAltitude, 100);
  assert.equal(p.session.current.highestAltitude, 106);
  p.onDestroy();
});

test('height alone cannot link a new route across lowering, weak readings, a pause or manual override', t => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  for (const reason of ['short', 'spike', 'missing base', 'late', 'lost', 'lower', 'pause', 'manual', 'new']) {
    const heights = reason === 'short' ? [102, 104, 104, 104, 104] : reason === 'spike' ? [102, 103, 112] :
      [102, 104, 106, 108, 110, 110, 110, 110];
    const p = belayReplay(ms => now += ms, heights, { missingBase: reason === 'missing base', auto: reason !== 'manual' });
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

test('nearby routes preserve grades, shared GPS warnings, Back and exact guide revalidation', () => {
  const { p } = sessionDevice('Outdoor');
  const routes = ['5.8', '5.9', '5.10a', '5.9', '5.7'].map((grade, i) => outdoorRoute('Wall ' + i, grade));
  p.routeChoices = routes;
  p.session.grade = '5.9';
  p.session.system = 'YDS';
  p.liveFix = () => ({ lat: 37.6998, lon: -122.4 });
  p.requestRouteStart();
  const texts = () => p.widgets.map(w => w.spec.text);
  assert.ok(texts().includes('Wall 0 · 5.8'));
  assert.ok(!texts().some(text => /Only 5\.9|All grades/.test(text)));
  click(p, 'More');
  assert.ok(texts().includes('Wall 3 · 5.9'));
  click(p, 'Prev');
  assert.ok(texts().includes('Wall 0 · 5.8'));
  click(p, 'More');
  assert.ok(texts().includes('Wall 3 · 5.9'));
  click(p, 'Wall 3 · 5.9');
  assert.ok(texts().includes('SHARED GPS'));
  assert.ok(texts().includes('≈22 m · 0° true'));
  assert.equal(p.session.current, null);
  const old = p.widgets.find(w => w.spec.text === 'Start route').spec.click_func;
  click(p, 'Back');
  assert.ok(texts().includes('Wall 3 · 5.9'));
  old();
  assert.equal(p.session.current, null);
  click(p, 'Wall 3 · 5.9');
  routes[3].pitches[1].grade = '5.10a';
  click(p, 'Start route');
  assert.equal(p.session.current, null);
  assert.match(p.routeNotice, /changed/);
  click(p, 'Unlisted');
  assert.equal(p.session.current.routeName, undefined);
  p.onDestroy();
});

test('lost fix at confirmation leaves the active route and attempt untouched', () => {
  const { p } = sessionDevice('Outdoor');
  p.startPitch(Date.now(), false);
  const active = p.session.current;
  p.routeChoices = [outdoorRoute('South'), outdoorRoute('North')];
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
  const p = belayReplay(ms => now += ms, [102, 104, 106, 108, 108, 108, 108, 106, 104, 102, 100, 100]);
  assert.equal(p.session.attempts[0].singlePitch, true);
  assert.equal(p.session.phase, 'rest');
  p.transitionPhase();
  assert.equal(p.session.current.routeIndex, 2);
  assert.equal(p.session.current.linkedPitch, false);
  p.onDestroy();
});

test('a stale belay tap cannot silently start another route and a high sensor step cannot create a belay', t => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  const p = belayReplay(ms => now += ms, [102,104,106,108,108,108,108]);
  now += 5001;
  click(p, 'Next pitch');
  assert.equal(p.session.current, null);
  click(p, 'Start climb');
  assert.equal(p.session.current.routeIndex, 2);
  p.onDestroy();
  const jump = belayReplay(ms => now += ms, [101,140,140,140,140,140]);
  jump.transitionPhase();
  assert.equal(jump.session.current.routeIndex, 2);
  jump.onDestroy();
});

test('live belay prompt appears after a sustained high stop, vibrates once, and clears on movement', t => {
  let now = 10000, vibrations = 0;
  t.mock.method(Date, 'now', () => now);
  const { p } = inputDevice({ Vibrator: class { stop() {} start() { vibrations++; } } });
  p.session = createSession('Outdoor', now, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  const attempt = startAttempt(p.session, now, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  attempt.startAltitude = 100; attempt.highestAltitude = 110;
  p.show('live');
  now += 1000; p.sample({ altitude: 110 }, now);
  for (let i = 0; i < 180; i++) { now += 1000; p.sample({ altitude: 110 }, now); }
  p.updateLive();
  assert.match(p.dynamic.detail.value, /Possible belay · 3:00 · Pause/);
  assert.equal(vibrations, 1);
  now += 1000; p.sample({ altitude: 110 }, now); assert.equal(vibrations, 1);
  now += 1000; p.sample({ altitude: 120 }, now); p.updateLive();
  assert.doesNotMatch(p.dynamic.detail.value, /Possible belay/);
  p.onDestroy();
});

test('paused End pitch returns to belaying and automatic detection links the next guide pitch', t => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  const { p } = inputDevice();
  p.session = createSession('Outdoor', now, { discipline: 'rock', system: 'YDS', grade: '5.8' });
  p.session.selectedRoute = { route: guidedRoute(2), routeIndex: null };
  p.session.autoPitchStart = true;
  p.startPitch(now, false);
  const attempt = p.session.current;
  attempt.startAltitude = 100; attempt.highestAltitude = 110;
  now += 1000; p.altitudeChanged(110);
  for (let i = 0; i < 180; i++) { now += 1000; p.altitudeChanged(110); }
  p.pauseTracking(now); p.show('live');
  assert.ok(p.widgets.some(w => w.type === 'button' && w.spec.text === 'End pitch'));
  assert.ok(p.widgets.some(w => w.type === 'button' && w.spec.text === 'Resume'));
  assert.ok(p.widgets.some(w => w.type === 'button' && w.spec.text === 'Finish'));
  const endedAt = now;
  click(p, 'End pitch');
  assert.equal(p.session.phase, 'rest');
  assert.ok(p.widgets.some(w => w.type === 'text' && /BELAYING · P1/.test(w.spec.text)));
  assert.equal(p.session.current, null);
  assert.equal(p.nextPitch, true);
  for (const height of [110, 110, 113.2, 113.5, 116]) { now += 1000; p.altitudeChanged(height); }
  assert.equal(p.session.current.linkedPitch, true);
  assert.equal(p.session.current.routeIndex, 1);
  assert.equal(p.session.current.grade, guidedRoute(2).pitches[1].grade);
  assert.equal(p.session.attempts[0].finishedAt, endedAt - 180000);
  assert.equal(p.session.nextPitch, false);
  p.onDestroy();
});

test('the Zepp app provides a foreground area fix without recording and stops on pause', () => {
  let read, starts = 0, stops = 0;
  const { p } = inputDevice({ Geolocation: class {
    onChange(callback) { read = callback; } offChange() {}
    start() { starts++; } stop() { stops++; }
    getStatus() { return 'A'; }
    getLatitude() { return 37.2; } getLongitude() { return -122.03; }
  } });
  const responses = [];
  p.onResume();
  const request = () => p.onRequest({ method: 'climbAreaFix' }, (error, data) => responses.push({ error, data }));
  request();
  assert.equal(starts, 1);
  read(); read();
  assert.equal(stops, 1);
  assert.deepEqual(responses, [{ error: null, data: { point: { lat: 37.2, lon: -122.03 } } }]);
  assert.ok(!p.session && !p.gpsEnabled);
  request();
  p.onPause();
  read();
  assert.equal(stops, 2);
  assert.equal(responses.length, 2);
  assert.ok(responses[1].error);
  request();
  assert.equal(starts, 2);
  assert.ok(responses[2].error);
  p.onDestroy();
});

test('a nearby phone download can add a new watch sector but never replace a saved one', () => {
  const saved = [];
  const { p } = inputDevice({ realSectors: true, listSectors: () => saved, saveSector: area => saved.push(area) });
  p.onResume();
  const area = { name: 'Slab', count: 1 };
  const responses = [];
  const send = () => p.onRequest({ method: 'climbSaveNearby', area }, (error, data) => responses.push(error || data));
  send();
  assert.deepEqual(responses[0], { saved: true });
  send();
  assert.match(responses[1].message, /existing sector/);
  assert.deepEqual(saved, [area]);
  p.onDestroy();
  send();
  assert.match(responses[2].message, /unavailable/);
});

const watchParity = JSON.parse(readFileSync(new URL('./fixtures/watch-parity.json', import.meta.url), 'utf8'));

function hasButton(p, label) {
  return p.widgets.some(w => w.type === 'button' && w.spec.text === label);
}
function buttonsByPosition(p) {
  return p.widgets.filter(w => w.type === 'button').map(w => w.spec)
    .sort((a, b) => (a.y - b.y) || (a.x - b.x)).map(w => w.text);
}
function assertGeometry(p) {
  const specs = p.widgets.filter(w => w.type === 'button').map(w => w.spec);
  for (let i = 0; i < specs.length; i++) {
    const a = specs[i];
    for (const x of [a.x, a.x + a.w]) for (const y of [a.y, a.y + a.h]) {
      assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, `out of round screen: ${a.text}`);
    }
    for (let j = i + 1; j < specs.length; j++) {
      const b = specs[j];
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `overlap: ${a.text}/${b.text}`);
    }
  }
}

for (const mode of watchParity.modes) {
  test(`Zepp ${mode} parity flow records a saved attempt`, async (t) => {
    let now = 10000;
    t.mock.method(Date, 'now', () => { now += 1000; return now; });
    const { p } = inputDevice();
    t.after(() => p.onDestroy());

    assert.deepEqual(p.widgets.filter(w => w.type === 'button').map(w => w.spec.text).slice(0, 4), [...watchParity.modes, 'Logbook', 'Settings']);

    click(p, mode);
    assert.equal(p.session.phase, 'rest');
    assert.equal(p.view, 'live');

    click(p, 'Start climb');
    assert.equal(p.session.phase, 'climb');
    click(p, 'Pause');
    assert.equal(p.session.phase, 'paused');

    assert.deepEqual(buttonsByPosition(p), [...(mode === 'Climbing' ? watchParity.pitchPause : watchParity.pause), 'Live stats', 'Options']);
    assertGeometry(p);

    click(p, 'Resume');
    assert.equal(p.session.phase, 'climb');
    click(p, 'Pause');
    assert.equal(p.session.phase, 'paused');

    if (mode === 'Climbing') {
      click(p, 'End pitch');
      assert.equal(p.session.phase, 'rest');
      assert.ok(hasButton(p, 'Start climb'));
      click(p, 'Start climb');
      assert.equal(p.session.phase, 'climb');
      assert.equal(p.session.current.linkedPitch, true);
    } else {
      click(p, 'Resume');
      assert.equal(p.session.phase, 'climb');
    }

    click(p, 'End climb');
    assert.equal(p.view, 'edit');
    assert.ok(hasButton(p, mode === 'Climbing' ? 'Choose route' : 'Choose problem'));
    click(p, 'Result');
    click(p, 'Flash');
    click(p, 'Done');
    assert.equal(p.view, 'live');
    assert.equal(p.session.phase, 'rest');
    assert.equal(p.session.attempts.at(-1).style, 'Flash');

    click(p, 'Pause');
    assert.deepEqual(buttonsByPosition(p), [...watchParity.pause, 'Live stats', 'Options']);
    click(p, 'Finish');
    assert.deepEqual(buttonsByPosition(p), watchParity.finish);
    assertGeometry(p);

    click(p, 'Keep tracking');
    assert.equal(p.view, 'live');
    click(p, 'Finish');
    click(p, 'Save & finish');
    await flushPromises();

    assert.equal(p.view, 'summary');
    assert.ok(p.saved && p.saved.phase === 'finished');
    const saved = p.records.get(String(p.saved.startedAt));
    assert.ok(saved);
    assert.equal(saved.attempts.at(-1).style, 'Flash');
  });

  test(`Zepp ${mode} parity discard flow confirms before deleting`, async (t) => {
    let now = 10000;
    t.mock.method(Date, 'now', () => { now += 1000; return now; });
    const { p } = inputDevice();
    t.after(() => p.onDestroy());

    click(p, mode);
    assert.equal(p.session.phase, 'rest');
    const startedAt = p.session.startedAt;

    click(p, 'Pause');
    click(p, 'Finish');
    click(p, 'Discard session');
    assert.deepEqual(buttonsByPosition(p), watchParity.confirm);
    assertGeometry(p);

    click(p, 'Keep tracking');
    assert.equal(p.view, 'live');
    assert.equal(p.session.phase, 'paused');

    click(p, 'Finish');
    click(p, 'Discard session');
    click(p, 'Discard session');
    assert.equal(p.view, 'home');
    assert.equal(p.session, null);
    assert.equal(p.records.has(String(startedAt)), false);
  });
}
