import * as ui from '@zos/ui';
import { createHeart } from './heart.js';
import { guideViews } from './guide-view.js';
import { placesViews } from './places-view.js';
import { bookViews } from './book-view.js';
import { pitchGradesViews } from './pitch-grades-view.js';
import { nearbyBook } from './route-book.js';
import { guideState } from './guide.js';
import { observeStop, stoppedHigh, trackBelay, possibleBelayAt } from './belay.js';
import { createButtonFocus } from './button-focus.js';
import { HeartRate, Barometer, Vibrator, Geolocation, Accelerometer, Gyroscope, Battery, BodyTemperature, Calorie, Workout } from '@zos/sensor';
import { phaseSections } from './analytics.js';
import { motionSample, consumeMotion } from './motion.js';
import { BasePage } from '@zeppos/zml/base-page';
import * as display from '@zos/display';
import { onKey, offKey, onDigitalCrown, offDigitalCrown, KEY_BACK, KEY_SELECT, KEY_HOME, KEY_UP, KEY_DOWN, KEY_SHORTCUT, KEY_EVENT_CLICK, KEY_EVENT_LONG_PRESS } from '@zos/interaction';
import { detect } from './detection.js';
import { autoSample, autoEnabled, planProgress, applyPlan, movePlan } from './watch.js';
import { validFix, nearbyRoutes, rangeTo, maxRoutePitches } from './outdoor.js';
import { freshFix, usableRoute, usableProblem, nextRoutePitch, countLabel, routeKey, routeSignature, mergedRouteMatches, wallFix, bookGuide } from './watch-gps.js';
import { createSession, startAttempt, finishAttempt, finishSession, setPhase,
  pauseSession, resumeSession, recoverOutdoorPhase, endPitch, recordSample, recordTrace, recordSensorLog, getTotals, updateAttempt, removeAttempt,
  recordingDisciplines, styles } from './session.js';
import { grades, boulderGrades, outdoorGrades, systemsByDiscipline } from './grades.js';
import { storage, loadCurrent, saveCurrent, historyLimit, loadIndex, loadSaved, saveHistory } from './store.js';
import { startBackground, resumeBackground, stopBackground } from './background.js';
import { exit } from '@zos/router';
import { recordPressure } from './pressure.js';
import { dataViews } from './data-view.js';
import { sectorViews } from './sector-view.js';
import { nearbySectors, nearbySectorNames } from './sector-store.js';
import { displayViews } from './display-view.js';
import { activityAlert, resetAlertContinuity } from './alerts.js';
import { hangViews } from './hang-view.js';
import { liveViews } from './live.js';
import { voiceViews } from './voice-view.js';
import { pauseViews } from './pause-view.js';
import { historyViews } from './history-view.js';

const C = { bg: 0x000000, white: 0xffffff, lime: 0x74f896, slate: 0x545f69, muted: 0xb2b4b7, cyan: 0x81e0da, coral: 0xff645b };
function clock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
function cycle(list, value) { return list[(list.indexOf(value) + 1) % list.length]; }
function ascentText(totals, count) {
  if (count > 0 && totals.ascentCount === 0) return '—';
  const partial = totals.ascentCount < count;
  return `${partial ? '≥' : ''}${partial ? Math.floor(totals.ascentM) : Math.round(totals.ascentM)}`;
}
const homeItems = ['Climbing', 'Bouldering', 'Logbook', 'Settings'];
const preferenceKeys = ['auto', 'autoPitchStart', 'autoPitchFinish', 'leadFalls', 'autoLock', 'pressureAlert'];
function title(value) { return value.replace(/(^|[- ])\w/g, letter => letter.toUpperCase()); }
// One small vector pictogram per screen, independent of the watch font.
function sportIcon(canvas, sport) {
  if (!canvas || !canvas.setPaint || !canvas.drawLine) return;
  function stroke(color, width, ...points) {
    canvas.setPaint({ color, line_width: width });
    for (let i = 2; i < points.length; i += 2) {
      canvas.drawLine({ x1: points[i-2], y1: points[i-1], x2: points[i], y2: points[i+1] });
    }
  }
  const light = 0x89f6a8, dark = 0x22ad89;
  if (sport === 'Settings') {
    stroke(C.white, 4, 13,18, 59,18); stroke(C.white, 4, 13,36, 59,36); stroke(C.white, 4, 13,54, 59,54);
    stroke(light, 8, 27,12, 27,24); stroke(light, 8, 42,30, 42,42); stroke(light, 8, 23,48, 23,60);
  } else if (sport === 'rest') {
    stroke(0xe7e9ed, 2, 56,2, 56,32, 23,69);
    stroke(C.white, 11, 39,19, 39,27);
    stroke(C.white, 7, 38,29, 33,47, 47,49, 48,66);
    stroke(C.white, 5, 34,34, 53,33, 56,18);
    stroke(C.white, 6, 34,47, 21,54, 13,66);
  } else if (sport === 'Logbook') {
    stroke(dark, 5, 14,10, 14,60, 58,60, 58,10, 12,10);
    for (let i = 22; i < 55; i += 12) stroke(light, 4, 23,i, 48,i);
  } else {
    if (sport !== 'Bouldering') stroke(0x57c796, 2, 10,65, 26,35, 45,4, 66,4);
    stroke(light, 5, 25,12, 37,25, 48,29, 56,18, 60,5);
    stroke(light, 11, 48,11, 48,19);
    stroke(0x61dc96, 13, 43,25, 32,43);
    stroke(dark, 6, 32,42, 49,43, 57,61);
    stroke(dark, 6, 32,42, 21,34, 8,44);
  }
}

export function climbPage() {
return BasePage({
  ...dataViews,
  ...sectorViews,
  ...displayViews,
  ...hangViews,
  ...liveViews,
  ...pauseViews,
  ...historyViews,
  ...guideViews,
  ...placesViews,
  ...bookViews,
  ...pitchGradesViews,
  ...voiceViews,
  onRequest(req, reply) {
    if (req?.method === 'climbAreaFix') return this.requestAreaFix(reply);
    if (req?.method !== 'climbSaveNearby') return;
    try {
      if (!this.foreground() || this.sectorRequest || this.sectorConfirm) throw Error('Watch unavailable');
      this.saveNearbySector(req.area);
    } catch (error) { return reply({ message: error.message }); }
    reply(null, { saved: true });
  },
  onCall(req) {
    if (req?.method === 'climbCancelAreaFix') this.cancelAreaFix();
  },
  build() {
    this.ratingDraft = null;
    this.closePitchGrades();
    this.closeBook();
    this.routePrompt = null;
    this.preparedRoute = null;
    this.closePlaces();
    this.stopInputs();
    if (this.buttonFocus) this.buttonFocus.reset();
    this.homeIndex = 0;
    this.buttonFocus = createButtonFocus(ui);
    this.closeGuide();
    this.liveGuideLabel = '';
    this.alive = true;
    this.detector = {};
    this.locked = false;
    this.gpsEnabled = false;
    this.position = null;
    this.gpsStatus = 'GPS off';
    this.widgets = [];
    this.dynamic = {};
    this.recoveryFailed = false;
    try { this.session = loadCurrent(true); }
    catch (_) { this.session = null; this.recoveryFailed = true; }
    if (recoverOutdoorPhase(this.session, Date.now())) { try { saveCurrent(this.session); } catch (_) {} }
    this.livePhone = false;
    if (!this.session || this.session.mode !== 'Hangboard') this.loadActivityProfile(this.session ? this.session.mode : 'Indoor');
    else this.activityProfile = null;
    this.dataTextProperty = ui.prop.TEXT;
    this.dataStorage = storage;
    this.loadVoice();
    this.initDataSensors({ Battery, BodyTemperature, Calorie, Workout });
    if (this.session) delete this.session.gpsEnabled;
    if (!this.session || this.session.phase !== 'finished') {
      if (this.session && this.session.mode === 'Hangboard') this.recoverHang();
      else this.recoverBackground();
    }
    this.lastInteraction = Date.now();
    this.initializeNutrition();
    this.nextPitch = Boolean(this.session && this.session.nextPitch && this.session.attempts.length);
    const initialPitch = this.session && (this.session.current ? (this.session.current.guidePitches || [this.session.current])[0] : this.session);
    this.pitchPrefill = this.nextPitch ? nextRoutePitch(this.session) : initialPitch ?
      { discipline: initialPitch.discipline, system: initialPitch.system, grade: initialPitch.grade } : null;
    this.refreshPitchPrefill();
    this.view = this.recoveryFailed ? 'recoveryFailed' : !this.session ? 'home' : this.session.phase === 'finished' ? 'saveRetry' : 'live';
    this.setup = { mode: 'Indoor', discipline: 'lead', system: 'YDS', grade: '5.9' };
    if (this.session) this.setup = { mode: this.session.mode, discipline: this.session.discipline,
      system: this.session.system || (systemsByDiscipline[this.session.discipline] || [])[0], grade: this.session.grade };
    if (this.setup.mode !== 'Hangboard' && this.setup.grade !== null && !this.gradeLadder(this.setup).includes(this.setup.grade)) this.defaultGrade();
    this.advanceWorkout();
    this.hr = null;
    this.hrSource = null;
    this.sensorNotice = '';
    try { this.vibrator = new Vibrator(); } catch (_) {}
    let wrist = null;
    try { wrist = new HeartRate(); } catch (_) { this.sensorNotice = 'HR unavailable'; }
    this.heart = createHeart(wrist);
    try {
      this.barometer = new Barometer();
    } catch (_) { this.sensorNotice = 'Altitude: use manual'; }
    try { display.setWakeUpRelaunch({ relaunch: true }); } catch (_) {}
    const token = {};
    this.inputToken = token;
    try {
      onKey({ callback: (key, event) => this.inputToken === token && this.alive && this.foreground() ? this.handleKey(key, event) : false });
      this.keyRegistered = true;
    } catch (_) {}
    try {
      onDigitalCrown({ callback: (key, degree) => this.inputToken === token && this.alive && this.foreground() ? this.handleCrown(key, degree) : false });
      this.crownRegistered = true;
    } catch (_) {}
    this.timer = setInterval(() => this.tick(), 1000);
    this.render();
    this.sendPause();
  },
  sample(sample, now = Date.now()) {
    if (!this.foreground()) return;
    if (!this.session || ['paused', 'finished'].includes(this.session.phase)) return;
    const clean = { ...sample };
    if ('heartRate' in sample) {
      const valid = Number.isFinite(sample.heartRate) && sample.heartRate > 0 && sample.heartRate <= 254;
      this.hrAt = valid ? now : null;
      this.hr = valid ? sample.heartRate : null;
      this.hrSource = valid ? 'watch' : null;
      if (valid && this.sensorNotice === 'HR unavailable') this.sensorNotice = '';
      if (!valid) delete clean.heartRate;
    }
    if ('altitude' in sample) {
      const valid = Number.isFinite(sample.altitude) && sample.altitude >= -500 && sample.altitude <= 9000;
      this.altAt = valid ? now : null;
      this.lastAltitude = valid ? sample.altitude : null;
      if (!valid) delete clean.altitude;
      if (this.belay) this.observeBelay(now, this.lastAltitude);
    }
    if (this.session && this.session.phase !== 'finished') {
      recordSensorLog(this.session, now, { ...clean, at: now });
      recordSample(this.session, clean);
      if ('altitude' in sample) {
        trackBelay(this.session, now, this.lastAltitude);
        const stop = possibleBelayAt(this.session, now);
        if (this.session.mode === 'Outdoor' && this.session.phase === 'climb' && stop !== null && this.belayPromptedAt !== stop) {
          this.belayPromptedAt = stop;
          try { if (this.vibrator) { this.vibrator.stop(); this.vibrator.start(); } } catch (_) {}
        } else if (stop === null) this.belayPromptedAt = null;
      }
      this.dirty = true;
    }
  },
  foreground() { return this.alive !== false && !this.focusLost; },
  stopHeart() { try { if (this.heart) this.heart.stop(); } catch (_) {} },
  heartText(now, hr, at) {
    const fresh = Number.isFinite(at) && now >= at && now - at <= 5000 && Number.isFinite(hr) && hr > 0;
    return `${fresh ? hr : '—'} bpm`;
  },
  resetActivityAlerts() {
    if (this.session) { resetAlertContinuity(this.session); this.dirty = true; }
    this.activityNotice = '';
    this.activityNoticeUntil = 0;
  },
  openData(origin) {
    this.dataOrigin = origin;
    this.show('data');
  },
  phoneView() {
    this.text('LIVE PHONE', 72, 27, C.cyan);
    this.button(`Live phone: ${this.livePhone ? 'On' : 'Off'}`, 149, () => this.togglePhone(), true);
    this.text('Open Zepp settings · Live tab', 220, 19, C.muted);
    this.text('', 257, 18, C.muted, 'phoneStatus');
    this.button('Back', 331, () => this.back(), false, 140, 200);
    this.updatePhoneView();
  },
  updatePhoneView() {
    if (!this.foreground() || this.view !== 'phone' || !this.dynamic.phoneStatus) return;
    const message = this.session ? this.phoneStatus || '' : 'Optional · no session sent';
    this.dynamic.phoneStatus.setProperty(ui.prop.TEXT, message.slice(0, 28));
  },
  onPause() {
    this.cancelAreaFix();
    if (this.view === 'rating') { this.ratingDraft = null; this.view = 'summary'; }
    if (this.pitchDraft) { this.closePitchGrades(); this.view = this.session ? 'live' : 'summary'; }
    this.closeHistoryLoad();
    this.closeBook();
    this.routePrompt = null;
    this.closePlaces();
    this.clearButtonFocus();
    this.crownAt = null;
    this.closeGuide();
    this.focusLost = true;
    this.gpsEnabled = false;
    this.closePause(); this.breakExitId = null; this.breakExiting = false;
    this.stopVoice();
    this.freezeHang(Date.now());
    this.closePhone();
    this.displayRequest = null;
    this.resetActivityAlerts();
    this.cancelSectors();
    this.closeData();
    clearInterval(this.timer);
    this.timer = null;
    this.stopMotion();
    this.stopGps();
    this.stopTrackingSensors();
    this.stopHeart();
    try { if (this.vibrator) this.vibrator.stop(); } catch (_) {}
    this.sensorsActive = false;
    this.hrAt = null;
    this.altAt = null;
    this.detector = {};
    if (this.session) saveCurrent(this.session);
  },
  onResume() {
    if (!this.alive) return;
    if (this.focusLost === false && this.timer != null) return;
    this.stopMotion();
    this.stopTrackingSensors();
    this.focusLost = false;
    this.hrAt = null;
    this.altAt = null;
    this.motionWindow = {};
    this.detector = {};
    this.lastInteraction = Date.now();
    if (this.view === 'problems') {
      this.problemPicker = null;
      this.view = this.session?.phase === 'rest' ? 'edit' : 'live';
    }
    if (this.view === 'places') this.view = this.session ? 'live' : 'setup';
    if (this.view === 'book' || this.view === 'routePrompt') this.view = this.session ? 'live' : 'setup';
    if (this.view === 'guide') this.view = this.session ? 'live' : this.setup ? 'setup' : 'home';
    if (this.timer == null) this.timer = setInterval(() => this.tick(), 1000);
    this.screenPower();
    this.render();
    this.sendPause();
  },
  pollPressure() {
    const s = this.session;
    const now = Date.now();
    if (!this.foreground() || !s || s.mode !== 'Outdoor' || !s.pressureAlert ||
        ['paused', 'finished'].includes(s.phase) || this.backgroundRequest || this.backgroundLeaving ||
        Number.isFinite(s.backgroundAt) || (Number.isFinite(this.pressurePollAt) && now - this.pressurePollAt < 60000)) return;
    this.pressurePollAt = now;
    try {
      if (recordPressure(s, now, this.barometer.getAirPressure())) {
        this.pressureNoticeUntil = now + 10000;
        this.speakAlert('pressure');
        try { if (this.vibrator) { this.vibrator.stop(); this.vibrator.start(); } } catch (_) {}
      }
      this.dirty = true;
    } catch (_) {}
  },
  openPressure(target, returnView) {
    this.pressureTarget = target;
    this.pressureReturn = returnView;
    this.show('pressure');
  },
  pressureView() {
    const target = this.pressureTarget;
    const state = target.pressure || {};
    this.text('PRESSURE ALERT', 48, 24, C.cyan);
    this.text(Number.isFinite(state.hPa) ? `${Math.round(state.hPa * 10) / 10} hPa` : 'No pressure sample', 97, 24);
    this.text(Number.isFinite(state.lastAlertDrop) ? `Last alert: ${Math.round(state.lastAlertDrop * 10) / 10} hPa drop` : 'No drop alert', 139, 20, C.muted);
    this.text(Number.isFinite(state.lastAlertAt) ? `Alert ${new Date(state.lastAlertAt).getHours()}:${String(new Date(state.lastAlertAt).getMinutes()).padStart(2, '0')}` : '', 172, 18, C.muted);
    this.text('Pressure also drops during ascent', 207, 18, C.muted);
    this.text('Not a storm forecast', 240, 19, C.coral);
    this.button(`Alert: ${target.pressureAlert ? 'On' : 'Off'}`, 290, () => {
      target.pressureAlert = !target.pressureAlert;
      if (!target.pressureAlert) delete target.pressure;
      this.pressurePollAt = null;
      this.pressureNoticeUntil = 0;
      if (target === this.session) this.persist();
      this.render();
    });
    this.button('Back', 365, () => this.show(this.pressureReturn), false, 140, 200);
  },
  outdoorMore() {
    this.text('CLIMBING OPTIONS', 65, 24, C.cyan);
    this.button('Pressure alert', 135, () => this.openPressure(this.session, 'outdoorMore'));
    this.button('Back', 335, () => this.show('outdoorControls'), false, 140, 200);
  },
  recoverBackground() {
    if (!this.session || !Number.isFinite(this.session.backgroundAt)) return;
    try {
      const count = resumeBackground(this.session);
      delete this.session.backgroundAt;
      saveCurrent(this.session);
      this.backgroundNotice = count > 0 ? 'Background samples restored' : 'No background samples';
    } catch (_) { this.backgroundNotice = 'Background recovery failed'; }
    this.backgroundNoticeUntil = Date.now() + 5000;
  },
  cancelBackground() {
    if (!this.backgroundRequest) return;
    this.backgroundRequest = null;
    try { stopBackground(); } catch (_) {}
    if (this.session) { delete this.session.backgroundAt; this.persist(); }
  },
  confirmBackground() {
    const session = this.session;
    if (this.backgroundRequest || !session || session.mode === 'Hangboard' || ['paused', 'finished'].includes(session.phase)) return;
    this.stopVoice();
    this.closePhone();
    this.stopTrackingSensors();
    this.stopMotion(); this.resetDetector();
    this.stopHeart();
    const request = { session };
    this.backgroundRequest = request;
    session.backgroundAt = Date.now();
    try {
      this.persist();
      this.backgroundMessage = 'Starting…';
      this.render();
      startBackground(session, (ok, message) => {
        if (request.done) return;
        if (this.backgroundRequest !== request || !this.alive || this.session !== session || this.view !== 'background') {
          try { stopBackground(); } catch (_) {}
          return;
        }
        request.done = true;
        if (ok === true) {
          this.backgroundLeaving = true;
          try { exit(); } catch (_) {
            this.backgroundLeaving = false;
            this.cancelBackground();
            this.backgroundMessage = 'Could not leave · try again';
            this.render();
          }
        } else {
          this.cancelBackground();
          this.backgroundMessage = message || 'Background unavailable';
          this.render();
        }
      });
    } catch (_) {
      this.backgroundLeaving = false;
      this.cancelBackground();
      this.backgroundMessage = 'Could not start background';
      this.render();
    }
  },
  backgroundView() {
    this.text('BACKGROUND', 56, 26, C.cyan);
    this.text('Watch HR + altitude only', 110, 22);
    this.text('No motion or GPS', 153, 22, C.muted);
    this.text('Screen-off is best effort', 194, 21, C.muted);
    this.text('Reopen Crux to resume', 231, 21, C.muted);
    this.text((this.backgroundMessage || '').slice(0, 30), 270, 18, C.coral);
    this.button(this.backgroundRequest ? 'Starting…' : 'Start background', 310, () => this.confirmBackground(), true);
    this.button('Cancel', 375, () => this.show('controls'), false, 140, 200);
  },
  altitudeChanged(altitude) {
    if (!this.foreground()) return;
    if (!this.session || ['paused', 'finished'].includes(this.session.phase)) return;
    const now = Date.now();
    if (Number.isFinite(this.altSampleAt) && now <= this.altSampleAt) return;
    this.sample({ altitude }, now);
    if (!this.session || !Number.isFinite(altitude) || altitude < -500 || altitude > 9000) return;
    this.altSampleAt = now;
    const previousPhase = this.session.phase;
    const motion = consumeMotion(this.motionWindow || {}, now);
    if (motion) recordSensorLog(this.session, now, { altitude, motion, at: now });
    // The previous climb may have been top rope. Keep estimates separate until this climb is reviewed.
    const s = this.session;
    const pending = s.mode === 'Outdoor' && s.current?.discipline === 'top-rope' &&
      (s.leadFalls === undefined ? s.auto : s.leadFalls) && s.current;
    const detector = pending ? (state, at, value, kind, movement, attempt) =>
      detect(state, at, value, 'lead', movement, attempt) : detect;
    const result = autoSample(s, this.detector, now, altitude, detector, motion, (startedAt, base) => {
      const selected = this.session.selectedRoute;
      const routePitch = selected && selected.routeIndex !== null ? nextRoutePitch(this.session) : null;
      this.startPitch(startedAt, Boolean(this.nextPitch || routePitch), true, now, base);
    });
    if (pending && result.fallM) {
      if (!pending.leadEstimates) pending.leadEstimates = [];
      if (pending.leadEstimates.length < 12) pending.leadEstimates.push([now, result.fallM]);
    }
    if (previousPhase !== this.session.phase) {
      if (this.session.phase === 'climb' && this.session.mode !== 'Outdoor') this.stampAttemptPoint();
      this.persist();
      // Keep an open editor intact while hands-free tracking continues.
      if (this.view === 'problems' || this.bookPicker?.returnTo === 'edit' || this.placesPicker?.returnTo === 'edit') this.show('edit');
      else if (this.view === 'routeDetails') this.render();
      else if (this.view === 'live') this.render();
    }
  },
  stampAttemptPoint() {
    const s = this.session;
    const point = this.liveFix();
    if (s && s.current && ['Outdoor', 'Boulder'].includes(s.mode) && point) s.current.point = { ...point };
  },
  stopInputs() {
    this.inputToken = null;
    if (this.keyRegistered) { this.keyRegistered = false; try { offKey(); } catch (_) {} }
    if (this.crownRegistered) { this.crownRegistered = false; try { offDigitalCrown(); } catch (_) {} }
  },
  clearButtonFocus() {
    try { return this.buttonFocus ? this.buttonFocus.clear() : false; } catch (_) { return false; }
  },
  moveFocus(delta) {
    if (!this.buttonFocus) return false;
    if (this.view === 'home' && (this.buttonFocus.active() || delta < 0)) {
      const count = homeItems.length;
      this.homeIndex = (this.homeIndex + delta + count) % count;
      this.render();
    }
    return this.buttonFocus.move(delta);
  },
  handleCrown(key, degree) {
    if (!this.alive || !this.foreground() || this.locked || key !== KEY_HOME || !Number.isFinite(degree) || degree === 0) return false;
    const now = Date.now();
    if (Number.isFinite(this.crownAt) && now >= this.crownAt && now - this.crownAt < 90) return true;
    this.crownAt = now;
    this.lastInteraction = now;
    if (this.view === 'data') { this.clearButtonFocus(); this.moveData(degree > 0 ? -1 : 1); return true; }
    try { return this.moveFocus(degree > 0 ? -1 : 1); } catch (_) { return false; }
  },
  handleKey(key, event) {
    if (!this.alive || !this.foreground()) return false;
    const now = Date.now();
    this.lastInteraction = now;
    if (this.locked) {
      const outdoorAuto = this.lockKind === 'auto' && this.session && this.session.mode === 'Outdoor';
      if (outdoorAuto && key === KEY_BACK && event === KEY_EVENT_LONG_PRESS) {
        this.unlockArmedAt = now; this.updateLocked(); return true;
      }
      if (event !== KEY_EVENT_CLICK) return true;
      if (key === KEY_BACK && this.lockKind !== 'auto') this.unlock();
      else if (key === KEY_BACK && !outdoorAuto) { this.unlockArmedAt = now; this.updateLocked(); }
      else if (key === KEY_SELECT && Number.isFinite(this.unlockArmedAt) && now - this.unlockArmedAt <= 3000) this.unlock();
      return true;
    }
    if (event !== KEY_EVENT_CLICK) return false;
    const focused = this.buttonFocus && this.buttonFocus.active();
    if (focused && (key === KEY_BACK || key === KEY_SHORTCUT)) { this.clearButtonFocus(); return true; }
    if (focused && (key === KEY_SELECT || key === KEY_HOME)) {
      this.buttonFocus.press();
      return true;
    }
    if (key === KEY_SHORTCUT && this.view === 'data') { this.back(); return true; }
    if ((key === KEY_UP || key === KEY_DOWN) && this.view === 'data') { this.clearButtonFocus(); this.moveData(key === KEY_UP ? -1 : 1); return true; }
    if (key === KEY_UP || key === KEY_DOWN) {
      if (!focused && key === KEY_UP && this.view === 'live' && this.session && this.session.mode !== 'Hangboard') this.openData('live');
      else { try { this.moveFocus(key === KEY_UP ? -1 : 1); } catch (_) {} }
      return true;
    }
    if (this.session && this.session.mode === 'Hangboard') {
      if (key === KEY_SELECT && this.view === 'live') { this.toggleHangPause(); return true; }
      if (key === KEY_BACK) { this.view === 'live' ? this.show('hangControls') : this.back(); return true; }
      return false;
    }
    if (key === KEY_SELECT && this.view === 'live') { this.toggleClimb(); return true; }
    if (key !== KEY_BACK) return false;
    if (this.view === 'live' && this.session && this.session.phase === 'rest' && this.planAtRest()) {
      const progress = planProgress(this.session, now);
      if (progress && (progress.awaiting || progress.canUndo) && Number.isFinite(this.planActionAt) && now - this.planActionAt < 350) return true;
      if (progress && progress.awaiting) { this.planMove('next'); return true; }
      if (progress && progress.canUndo) {
        if (now - (this.planActionAt || 0) >= 350) this.planMove('undo');
        return true;
      }
    }
    if (this.view === 'live' && this.session && this.session.mode !== 'Outdoor' && this.session.auto && this.session.phase === 'climb') {
      this.toggleClimb(); return true;
    }
    if (this.view !== 'home' && this.view !== 'live') { this.back(); return true; }
    return false;
  },
  unlock() {
    this.locked = false;
    this.unlockArmedAt = null;
    this.lastInteraction = Date.now();
    this.show('live');
  },
  lockWrist(kind) {
    this.clearButtonFocus();
    this.closeGuide();
    this.lockKind = kind;
    this.locked = true;
    this.unlockArmedAt = null;
    this.touchUnlockAt = null;
    this.show('live');
  },
  touchUnlock(confirm) {
    if (!this.locked) return;
    if (!confirm) { this.touchUnlockAt = Date.now(); this.updateLocked(); }
    else if (Number.isFinite(this.touchUnlockAt) && Date.now() - this.touchUnlockAt <= 3000) this.unlock();
  },
  updateLocked() {
    const armed = Number.isFinite(this.unlockArmedAt) && Date.now() - this.unlockArmedAt <= 3000;
    const touchArmed = Number.isFinite(this.touchUnlockAt) && Date.now() - this.touchUnlockAt <= 3000;
    const instruction = touchArmed ? 'Tap Confirm within 3s' : this.lockKind === 'auto' ? armed ? 'Now press SELECT' :
      this.session && this.session.mode === 'Outdoor' ? 'Hold BACK, then SELECT (3s)' : 'BACK, then SELECT within 3s' : 'Press BACK to unlock';
    if (this.dynamic.unlock) this.dynamic.unlock.setProperty(ui.prop.TEXT, instruction);
    if (this.dynamic.lockNotice) this.dynamic.lockNotice.setProperty(ui.prop.TEXT, this.reminderText());
  },
  reminderText() {
    if (Date.now() < (this.pressureNoticeUntil || 0)) return 'Pressure drop · check conditions';
    if (Date.now() < (this.activityNoticeUntil || 0)) return this.activityNotice;
    return Date.now() < (this.reminderUntil || 0) ? 'Time for food / water' : '';
  },
  initializeNutrition() {
    this.reminderUntil = 0;
    if (!this.session || !this.session.nutritionMinutes) return;
    const interval = this.session.nutritionMinutes * 60000;
    this.session.nutritionLast = Math.floor(getTotals(this.session, Date.now()).totalDuration / interval);
    this.dirty = true;
  },
  checkSessionControls(now) {
    const s = this.session;
    if (!s || !s.nutritionMinutes || ['paused', 'finished'].includes(s.phase)) this.reminderUntil = 0;
    if (!s || ['paused', 'finished'].includes(s.phase)) return;
    if (s.nutritionMinutes) {
      const ordinal = Math.floor(getTotals(s, now).totalDuration / (s.nutritionMinutes * 60000));
      if (ordinal > (s.nutritionLast || 0)) {
        s.nutritionLast = ordinal;
        this.persist();
        this.reminderUntil = now + 8000;
        this.speakAlert('nutrition');
        try { if (this.vibrator) { this.vibrator.stop(); this.vibrator.start(); } } catch (_) {}
      }
    }
    if (s.autoLock && this.view === 'live' && !this.locked && now - this.lastInteraction >= 10000) this.lockWrist('auto');
  },
  persist(savedEdit = false) {
    this.refreshPitchPrefill();
    if (this.session && ['paused', 'finished'].includes(this.session.phase)) {
      this.stopTrackingSensors(); this.stopMotion(); this.stopGps();
    }
    if (this.session && ['paused', 'finished'].includes(this.session.phase)) this.resetActivityAlerts();
    if (this.session && ['paused', 'finished'].includes(this.session.phase)) this.closeData();
    if (this.session && this.session.pressureAlert === false) {
      delete this.session.pressure; this.pressurePollAt = null; this.pressureNoticeUntil = 0;
    }
    this.advanceWorkout();
    if (this.saved && savedEdit) {
      delete this.saved.syncedAt;
      saveHistory(this.saved);
    }
    if (this.session) {
      this.session.nextPitch = Boolean(this.nextPitch && this.session.attempts.length);
      if (this.session.mode === 'Hangboard') this.session.hangCheckpointAt = this.session.phase === 'paused' ? this.session.pausedAt : Date.now();
      saveCurrent(this.session);
      this.sendPause();
    }
    this.dirty = false;
  },
  advanceWorkout() {
    if (!this.session || this.session.mode === 'Hangboard') return;
    const progress = applyPlan(this.session, Date.now());
    if (this.session.phase === 'rest' && progress && progress.complete && this.session.planFinishPause && !this.session.planFinishPaused) {
      this.session.planFinishPaused = true;
      this.pauseTracking(Date.now());
      this.closeData();
      this.screenPower();
      this.dirty = true;
    }
    if (this.planAtRest() && progress && !progress.complete && this.setup && this.view !== 'setup') {
      const { discipline, system, grade } = progress.target;
      Object.assign(this.session, { discipline, system, grade });
      Object.assign(this.setup, { discipline, system, grade, plan: this.session.plan });
    }
  },
  planAtRest() {
    const s = this.session;
    return Boolean(s && !['Outdoor', 'Hangboard'].includes(s.mode) && s.plan && (s.phase === 'rest' || (s.phase === 'paused' && s.pausedPhase === 'rest')));
  },
  planMove(action) {
    if (!this.planAtRest()) return;
    if (movePlan(this.session, Date.now(), action)) {
      this.planActionAt = Date.now();
      this.resetDetector(); this.persist(); this.render();
    }
  },
  planControls() {
    if (!this.planAtRest()) { this.show('live'); return; }
    const s = this.session;
    const p = planProgress(s, Date.now());
    if (!p) { this.show('live'); return; }
    this.text('WORKOUT OPTIONS', 35, 23, C.cyan);
    this.text(`Round ${p.round}/${p.rounds} · Step ${p.step}/${p.steps}`, 75, 19);
    this.text(`${p.done}/${p.goal} reps${p.awaiting ? ' · Awaiting advance' : ''}`, 106, 17, C.muted);
    this.button('Previous', 145, () => this.planMove('back'), false, 80, 150);
    this.button(p.awaiting ? 'Advance' : 'Skip rep', 145, () => this.planMove('next'), false, 245, 155);
    if (p.canUndo) this.button('Undo', 204, () => { if (planProgress(s, Date.now()).canUndo) this.planMove('undo'); });
    this.planUndoShown = Boolean(p.canUndo);
    this.button(`Auto advance: ${s.planManual ? 'Off' : 'On'}`, 263, () => this.planMove('toggle'));
    this.button(`Finish pause: ${s.planFinishPause ? 'On' : 'Off'}`, 322, () => { s.planFinishPause = !s.planFinishPause; this.persist(); this.render(); });
    this.button('Back', 385, () => this.show('live'), false, 140, 200);
  },
  screenPower() {
    this.syncMotion();
    this.syncGps();
    const active = this.foreground() && this.session && !this.backgroundRequest && !this.backgroundLeaving && !['paused', 'finished'].includes(this.session.phase);
    if (!active) { this.hrAt = null; this.hrSource = null; this.altAt = null; }
    if (Boolean(active) !== Boolean(this.sensorsActive)) {
      if (!active) this.resetActivityAlerts();
      if (active) this.startTrackingSensors();
      else this.stopTrackingSensors();
    }
    try {
      if (active) {
        display.setPageBrightTime({ brightTime: 60000 });
        display.pauseDropWristScreenOff({ duration: 0 });
      } else {
        display.resetPageBrightTime();
        display.resetDropWristScreenOff();
      }
    } catch (_) { /* Tracking and manual input still work with standard screen timeout. */ }
  },
  trackingCurrent(token) {
    return this.alive && this.foreground() && token && this.trackingToken === token && this.session === token.session &&
      !['paused', 'finished'].includes(this.session.phase);
  },
  startTrackingSensors() {
    if (this.trackingToken) this.stopTrackingSensors();
    const token = { session: this.session };
    this.trackingToken = token;
    this.sensorsActive = true;
    this.hrListener = () => {
      if (!this.trackingCurrent(token)) return;
      let heartRate = null;
      try { heartRate = this.heart.getCurrent(); } catch (_) {}
      this.sample({ heartRate });
    };
    this.altListener = () => {
      if (!this.trackingCurrent(token)) return;
      this.readTrackingAltitude(token);
    };
    try { if (this.heart) this.heart.onCurrentChange(this.hrListener); } catch (_) { this.sensorNotice = 'HR unavailable'; }
    try { if (this.barometer) this.barometer.onChange(this.altListener); } catch (_) { this.sensorNotice = 'Altitude: use manual'; }
  },
  stopTrackingSensors() {
    this.belay = null;
    this.reminderUntil = 0;
    const token = this.trackingToken;
    let hrStopped = true;
    this.trackingToken = null;
    this.sensorsActive = false;
    try { if (token && this.heart) this.heart.offCurrentChange(this.hrListener); } catch (_) { hrStopped = false; }
    try { if (token && this.barometer) this.barometer.offChange(this.altListener); } catch (_) {}
    this.hrAt = null; this.hrSource = null; this.altAt = null; this.hr = null; this.lastAltitude = null;
    this.altReadAt = null; this.altSampleAt = null;
    return hrStopped;
  },
  readTrackingAltitude(token) {
    if (!this.trackingCurrent(token)) return;
    const now = Date.now();
    if (Number.isFinite(this.altReadAt) && now - this.altReadAt < 1000) return;
    this.altReadAt = now;
    let altitude = null;
    try { altitude = this.barometer.getAltitude(); } catch (_) {}
    this.altitudeChanged(altitude);
  },
  syncMotion() {
    const active = Boolean(this.foreground() && this.alive && !this.backgroundRequest && !this.backgroundLeaving && this.session && autoEnabled(this.session) && ['rest', 'climb'].includes(this.session.phase));
    if (active === Boolean(this.motionActive)) return;
    this.stopMotion();
    if (!active) return;
    this.motionActive = true;
    this.motionSensors = [];
    const window = this.motionWindow;
    [[Accelerometer, 'accel'], [Gyroscope, 'gyro']].forEach(([Sensor, kind]) => {
      let sensor;
      let callback;
      try {
        sensor = new Sensor();
        callback = () => {
          if (!this.motionActive || this.motionWindow !== window) return;
          try { motionSample(this.motionWindow, kind, Date.now(), sensor.getCurrent()); } catch (_) {}
        };
        sensor.onChange(callback);
        sensor.start();
        this.motionSensors.push({ sensor, callback });
      } catch (_) {
        try { if (sensor) sensor.offChange(callback); } catch (_) {}
        try { if (sensor) sensor.stop(); } catch (_) {}
      }
    });
  },
  stopMotion() {
    this.motionActive = false;
    (this.motionSensors || []).forEach(({ sensor, callback }) => {
      try { sensor.offChange(callback); } catch (_) {}
      try { sensor.stop(); } catch (_) {}
    });
    this.motionSensors = [];
    this.motionWindow = {};
  },
  pauseTracking(at = Date.now()) {
    const s = this.session;
    if (!s || ['paused', 'finished'].includes(s.phase)) return;
    // Hangboard freezes immediately after playing its final cue.
    if (s.mode !== 'Hangboard') this.stopVoice();
    this.gpsEnabled = false;
    this.stopGps();
    pauseSession(s, at);
  },
  resumeTracking(at = Date.now()) {
    if (this.session && this.session.phase === 'paused') resumeSession(this.session, at);
  },
  resetSessionState() {
    this.belay = null;
    this.ratingDraft = null;
    this.closePitchGrades();
    this.closeHistoryLoad();
    this.closeBook();
    this.routePrompt = null;
    this.preparedRoute = null;
    this.closePlaces();
    this.clearButtonFocus();
    this.closeGuide();
    this.liveGuideLabel = '';
    this.pitchPrefill = null;
    this.closePause(); this.breakExitId = null; this.breakExiting = false;
    this.closePhone();
    this.stopTrackingSensors();
    this.resetActivityAlerts();
    this.activityProfile = null;
    this.activityMode = null;
    this.closeData();
    this.initDataSensors({ Battery, BodyTemperature, Calorie, Workout });
    this.dataBattery = null;
    this.pressurePollAt = null;
    this.pressureNoticeUntil = 0;
    this.stopMotion();
    this.hrAt = null;
    this.altAt = null;
    this.stopGps();
    this.problemPicker = null;
    this.suggestOnline = false;
    this.gpsEnabled = false;
    this.gpsStatus = 'GPS off';
    this.hr = null;
    this.lastAltitude = null;
    this.nextPitch = false;
    this.detector = {};
    this.locked = false;
    this.routeChoices = [];
    this.routeNotice = '';
    this.planNotice = '';
    this.sensorNotice = '';
    this.loadingRoutes = false;
    this.loadingPlan = false;
    this.nearbyPage = 0;
    this.reminderUntil = 0;
    this.lastInteraction = Date.now();
    this.unlockArmedAt = null;
  },
  tick() {
    if (!this.foreground() || this.view === 'saveRetry') return;
    const hangRendered = this.session && this.session.mode === 'Hangboard' && this.tickHang(Date.now());
    if (this.session && autoEnabled(this.session)) this.readTrackingAltitude(this.trackingToken);
    if (this.session && this.activityProfile && !['paused', 'finished'].includes(this.session.phase) && !this.backgroundRequest && !this.backgroundLeaving) {
      const canAlert = !this.reminderText();
      const notice = activityAlert(this.session, Date.now(), this.activityProfile.alerts, this.hr, this.hrAt,
        cue => { if (canAlert) this.speakAlert(cue); });
      if (notice) {
        this.activityNotice = notice; this.activityNoticeUntil = Date.now() + 5000; this.dirty = true;
        try { if (this.vibrator) { this.vibrator.stop(); this.vibrator.start(); } } catch (_) {}
      }
    }
    if (this.session && !['paused', 'finished'].includes(this.session.phase)) this.sampleData(Date.now());
    else this.closeData();
    if (this.view === 'data') this.updateData(Date.now());
    this.pollPressure();
    const previousPhase = this.session && this.session.phase;
    this.advanceWorkout();
    if (this.view === 'live' && this.session && this.session.phase !== previousPhase) this.render();
    if (this.session) this.updatePhone(Date.now());
    if (this.view === 'phone') this.updatePhoneView();
    const point = this.liveFix();
    if (this.session) {
      const now = Date.now();
      const fresh = at => Number.isFinite(at) && now >= at && now - at <= 5000;
      const traceSample = { heartRate: fresh(this.hrAt) ? this.hr : null,
        hrSource: fresh(this.hrAt) ? this.hrSource : null,
        altitude: fresh(this.altAt) ? this.lastAltitude : null, altAt: this.altAt,
        point, fixAt: this.fixAt, distanceState: this.distanceState || (this.distanceState = {}) };
      recordSensorLog(this.session, now, traceSample);
      if (recordTrace(this.session, now, traceSample)) this.dirty = true;
    }
    this.checkSessionControls(Date.now());
    if (this.view === 'gps') this.updateGps();
    if (this.view === 'nearby') this.updateNearby();
    const progress = this.session && this.session.mode !== 'Hangboard' && planProgress(this.session, Date.now());
    if (this.view === 'live' && Boolean(progress && progress.canUndo && this.session.phase === 'rest') !== Boolean(this.liveUndoShown)) this.render();
    if (this.view === 'planControls' && Boolean(progress && progress.canUndo) !== Boolean(this.planUndoShown)) this.render();
    const lastAttempt = this.session && this.session.attempts[this.session.attempts.length - 1];
    const restId = lastAttempt && lastAttempt.finishedAt;
    if (progress && progress.climbRemaining === 0 && this.session.phase === 'climb' &&
        this.session.targetAlertAt !== this.session.current.startedAt) {
      this.session.targetAlertAt = this.session.current.startedAt;
      this.persist();
      this.speakAlert('target');
      try { if (this.vibrator) { this.vibrator.stop(); this.vibrator.start(); } } catch (_) {}
    }
    if (progress && progress.remaining === 0 && this.session.phase === 'rest' &&
        this.session.restAlertAt !== restId) {
      this.session.restAlertAt = restId;
      this.speakAlert('ready');
      if (this.vibrator) {
        this.vibrator.stop();
        this.vibrator.start();
      }
      this.dirty = true;
    }
    if (this.locked) this.updateLocked();
    else if (this.view === 'live' && !hangRendered) this.updateLive();
    this.ticks = (this.ticks || 0) + 1;
    if (this.ticks % 30 === 0) this.screenPower();
    if (this.dirty && this.ticks % 5 === 0) this.persist();
  },
  add(type, props) {
    const widget = ui.createWidget(type, props);
    this.widgets.push(widget);
    return widget;
  },
  text(text, y, size = 26, color = C.white, key) {
    const widget = this.add(ui.widget.TEXT, { x: 76, y, w: 328, h: size + 14,
      text, text_size: size, color, align_h: ui.align.CENTER_H, align_v: ui.align.CENTER_V });
    if (key) this.dynamic[key] = widget;
  },
  button(text, y, action, primary = false, x = 78, w = 324, size = 24, preferred = false) {
    const view = this.view;
    const vertical = Math.max(Math.abs(y - 240), Math.abs(y + 52 - 240));
    const half = Math.sqrt(Math.max(0, 240 * 240 - vertical * vertical)) - 3;
    x = Math.max(x, Math.ceil(240 - half));
    w = Math.min(w, Math.floor(240 + half) - x);
    const spec = { x, y, w, h: 52, radius: 12, text, text_size: size,
      normal_color: primary ? C.lime : C.slate, press_color: 0x526947,
      color: primary ? C.bg : C.white, click_func: () => {
        if (!this.alive || this.focusLost || this.locked || this.view !== view || !this.widgets.includes(button)) return;
        this.clearButtonFocus();
        this.lastInteraction = Date.now();
        action();
      } };
    if (view === 'home') {
      spec.normal_color = C.bg;
      spec.color = size >= 30 ? C.white : size >= 25 ? 0xcfcfcf : 0x929292;
    }
    const button = this.add(ui.widget.BUTTON, spec);
    if (this.buttonFocus) this.buttonFocus.add(button, spec, view, preferred);
  },
  show(view) {
    if (view !== this.view && ['gps', 'nearby'].includes(view)) this.gpsEnabled = true;
    if (view === 'setupControls' && this.view !== 'setupExtra') this.controlsReturn = this.view;
    if (view === 'book' || view === 'live') this.cancelAreaFix();
    if (view !== 'rating') this.ratingDraft = null;
    if (this.pitchDraft && !['pitchGrades', 'pitchReview'].includes(view)) this.closePitchGrades();
    if (this.view === 'historyLoad' && view !== 'historyLoad') this.closeHistoryLoad();
    if (this.view === 'book' && view !== 'book') {
      this.closeBook();
      if (view !== 'routePrompt') this.routePrompt = null;
    }
    if (this.view === 'routePrompt' && view !== 'routePrompt' && view !== 'book') this.routePrompt = null;
    if (view === 'home' || !this.setup || this.setup.mode !== 'Outdoor') this.preparedRoute = null;
    if (this.view === 'problems' && view !== 'problems') this.problemPicker = null;
    if (this.view === 'places' && view !== 'places') this.closePlaces();
    if (view !== this.view) this.clearButtonFocus();
    if (this.view === 'guide' && view !== 'guide') this.closeGuide();
    if (this.view === 'breaks' && view !== 'breaks') this.pauseConsent = null;
    if (this.session && this.session.mode === 'Hangboard' && !['live', 'hangControls', 'finish', 'saveRetry', 'phone', 'voice'].includes(view)) return;
    if (this.view !== view && (this.view === 'voice' || view === 'voice' || (this.session || this.setup) && (this.session || this.setup).mode === 'Hangboard')) this.stopVoice();
    if (this.view === 'display' && view !== 'display') this.displayRequest = null;
    if (this.view === 'data' && view === 'menu' && this.dataOrigin === 'live') view = 'live';
    if (view === 'data' && this.view !== 'data' && this.dataState) this.dataState.page = 0;
    if (this.view === 'sectors' && view !== 'sectors') this.cancelSectors();
    if (this.view === 'background' && view !== 'background') this.cancelBackground();
    if (view === 'live' && this.view !== 'live') this.lastInteraction = Date.now();
    if (this.view === 'nearby' && view !== 'nearby') this.nearbyLookup = null;
    if (view === 'nearby' && this.view !== view) this.routeNotice = '';
    this.view = view;
    this.render();
  },
  back() {
    if (this.recoveryFailed) return;
    if (this.view === 'saveRetry') return;
    if (this.view === 'discardSession') { this.show('finish'); return; }
    if (this.view === 'capacity') { this.show('home'); return; }
    if (this.view === 'voice') { this.show((this.session || this.setup || {}).mode === 'Hangboard' ? 'hangControls' : 'displayAlerts'); return; }
    if (this.view === 'rating') { this.show('summary'); return; }
    if (['pitchGrades', 'pitchReview'].includes(this.view)) { this.closePitchGrades(); this.show('fields'); return; }
    if (this.view === 'book') { this.backBook(); return; }
    if (this.view === 'settings') { this.show('home'); return; }
    if (this.view === 'problems') {
      const state = this.problemPicker;
      if (!state || state.level === 'list') this.show('edit');
      else { state.level = state.level === 'letters' ? 'groups' : 'list'; this.render(); }
      return;
    }
    if (this.view === 'places') { this.backPlaces(); return; }
    if (this.view === 'defaults') { this.show('display'); return; }
    if (this.view === 'guide') { this.backGuide(); return; }
    if (this.view === 'historyLoad') { this.show('history'); return; }
    if (this.view === 'historyStats') { this.show('summary'); return; }
    if (this.view === 'historyDelete') { this.show(this.historyDeletePartial ? 'history' : 'historyStats'); return; }
    if (this.view === 'breakExit') { if (!this.breakExiting) this.show('breaks'); return; }
    if (this.view === 'breaks') { this.show('menu'); return; }
    if (this.view === 'phone') { this.show(this.session && this.session.mode === 'Hangboard' ? 'hangControls' : 'controls'); return; }
    if (this.session && this.session.mode === 'Hangboard') { this.show('live'); return; }
    if (this.view === 'display') { this.closeDisplay(); return; }
    if (this.view === 'displayAlerts') { this.show('display'); return; }
    if (this.view === 'displayEdit') { this.closeDisplayEdit(); return; }
    if (this.view === 'planControls') { this.show('live'); return; }
    if (this.view === 'sectors') { this.backSectors(); return; }
    if (this.view === 'data') { this.show('menu'); return; }
    if (this.view === 'pressure') { this.show(this.pressureReturn); return; }
    if (this.view === 'outdoorMore') { this.show('outdoorControls'); return; }
    if (this.view === 'routePrompt') {
      if (this.routePrompt && this.routePrompt.selected) {
        this.routePrompt.selected = null;
        this.routeNotice = ''; this.render();
      } else if (this.routePrompt && this.routePrompt.picker && this.routePrompt.level === 'routes') {
        this.routePrompt.level = 'sectors'; this.routePrompt.page = this.routePrompt.pickerPage || 0;
        this.routeNotice = ''; this.render();
      } else { this.routePrompt = null; this.show('live'); }
      return;
    }
    if (this.view === 'preferences') { this.show('settings'); return; }
    if (this.view === 'setupControls') { this.show(this.controlsReturn || 'setup'); return; }
    if (this.view === 'setupExtra') { this.show('setupControls'); return; }
    if (this.view === 'pitchControls') { this.show('controls'); return; }
    if (this.view === 'background') { this.show('controls'); return; }
    if (this.view === 'outdoorControls') { this.show('outdoor'); return; }
    if (this.view === 'gps') { this.show(this.session.mode === 'Boulder' ? 'controls' : 'outdoor'); return; }
    if (this.view === 'nearby') { this.show('gps'); return; }
    if (this.view === 'grade') { this.show('routeDetails'); return; }
    if (['discard', 'details', 'routeDetails', 'fields', 'style'].includes(this.view)) { this.show('edit'); return; }
    if (this.view === 'controls') { this.show('menu'); return; }
    if (this.view === 'setup' && !this.session && this.displayMode === this.setup.mode) { this.show('preferences'); return; }
    if (this.view === 'setup' && this.session) {
      this.setup = { mode: this.session.mode, discipline: this.session.discipline,
        system: this.session.system, grade: this.session.grade, plan: this.session.plan };
    }
    if (this.view === 'edit') {
      this.show(this.editReturn || 'live');
    } else if (this.view === 'routes') this.show(this.saved ? 'summary' : 'live');
    else if (this.view === 'summary') { this.saved = null; this.show('history'); }
    else this.show(this.session ? 'live' : 'home');
  },
  render() {
    if (this.buttonFocus) this.buttonFocus.reset();
    this.widgets.forEach(widget => ui.deleteWidget(widget));
    this.widgets = [];
    this.dynamic = {};
    this.add(ui.widget.FILL_RECT, { x: 0, y: 0, w: 480, h: 480, color: C.bg });
    this.screenPower();
    if (this.locked) {
      const view = this.view;
      this.text('WRIST LOCKED', 120, 30, C.cyan);
      this.text('Tracking continues', 183, 25);
      this.text('', 252, 21, C.lime, 'unlock');
      this.text('', 309, 22, C.coral, 'lockNotice');
      [[90, 'Unlock', false], [260, 'Confirm', true]].forEach(([x, text, confirm]) => {
        const widget = this.add(ui.widget.BUTTON, { x, y: 357, w: 130, h: 52, radius: 20, text, text_size: 22,
          normal_color: C.slate, press_color: C.slate, color: C.white, click_func: () => {
            if (!this.alive || this.focusLost || !this.locked || this.view !== view || !this.widgets.includes(widget)) return;
            this.touchUnlock(confirm);
          } });
      });
      this.updateLocked();
      return;
    }
    if (this.recoveryFailed) {
      this.text('CHECK RECORDING', 125, 26, C.coral);
      this.text('Cannot verify saved data', 184, 21, C.white);
      this.button('Close and retry', 260, () => exit(), true);
    } else if (this.view === 'home') this.home();
    else if (this.view === 'settings') this.settingsView();
    else if (this.view === 'book') this.bookView();
    else if (this.view === 'places') this.placesView();
    else if (this.view === 'defaults') this.defaultsView();
    else if (this.view === 'guide') this.guideView();
    else if (this.view === 'breaks') this.pauseView();
    else if (this.view === 'breakExit') this.breakExitView();
    else if (this.view === 'historyLoad') this.historyLoadView();
    else if (this.view === 'historyStats') this.historyStatsView();
    else if (this.view === 'historyDelete') this.historyDeleteView();
    else if (this.view === 'hangControls') this.hangControls();
    else if (this.view === 'phone') this.phoneView();
    else if (this.view === 'preferences') this.preferences();
    else if (this.view === 'setup') this.setupView();
    else if (this.view === 'setupControls') this.setupControls();
    else if (this.view === 'setupExtra') this.setupExtra();
    else if (this.view === 'pressure') this.pressureView();
    else if (this.view === 'outdoorMore') this.outdoorMore();
    else if (this.view === 'data') this.dataView();
    else if (this.view === 'display') this.displayView();
    else if (this.view === 'displayAlerts') this.displayAlertsView();
    else if (this.view === 'voice') this.voiceView();
    else if (this.view === 'displayEdit') this.displayEditView();
    else if (this.view === 'routePrompt') this.routePromptView();
    else if (this.view === 'pitchControls') this.pitchControls();
    else if (this.view === 'live') this.live();
    else if (this.view === 'menu') this.menu();
    else if (this.view === 'outdoor') this.outdoor();
    else if (this.view === 'finish') this.finishView();
    else if (this.view === 'discardSession') this.discardSessionView();
    else if (this.view === 'capacity') {
      this.text(this.capacityFull ? 'LOGBOOK FULL' : 'CHECK LOGBOOK', 108, 28, C.coral);
      this.text(this.capacityFull ? 'Sync and delete one saved log' : 'Cannot read saved logs', 165, 21, C.white);
      this.text('Session has not started', 200, 21, C.muted);
      if (this.capacityFull) this.button('Logbook', 260, () => { this.historyPage = 0; this.show('history'); }, true);
      this.button('Back', 330, () => this.back());
    } else if (this.view === 'saveRetry') {
      this.text('SAVE INCOMPLETE', 120, 27, C.coral);
      this.text('Recording stopped', 180, 23, C.white);
      this.button('Retry save', 260, () => this.saveFinished(), true);
    }
    else if (this.view === 'problems') this.problemView();
    else if (this.view === 'edit') this.editView();
    else if (this.view === 'details') this.detailsView();
    else if (this.view === 'routeDetails') this.routeDetails();
    else if (this.view === 'grade') this.gradeView();
    else if (this.view === 'style') this.styleView();
    else if (this.view === 'fields') this.fieldsView();
    else if (['pitchGrades', 'pitchReview'].includes(this.view)) this.pitchGradesView();
    else if (this.view === 'history') this.historyView();
    else if (this.view === 'summary') this.summary();
    else if (this.view === 'rating') this.ratingView();
    else if (this.view === 'routes') this.routes();
    else if (this.view === 'discard') this.discardView();
    else if (this.view === 'controls') this.controls();
    else if (this.view === 'background') this.backgroundView();
    else if (this.view === 'planControls') this.planControls();
    else if (this.view === 'sectors') this.sectorsView();
    else if (this.view === 'gps') this.gpsView();
    else if (this.view === 'nearby') this.nearbyView();
    else if (this.view === 'outdoorControls') this.outdoorControls();
  },
  home() {
    const count = homeItems.length;
    const selected = this.homeIndex || 0;
    sportIcon(this.add(ui.widget.CANVAS, { x: 53, y: 204, w: 72, h: 72 }), homeItems[selected]);
    homeItems.forEach((label, index) => {
      const offset = (index - selected + count + 1) % count - 1;
      const row = Math.abs(offset);
      const width = [258, 300, 280][row];
      this.button(label, 214 + offset * 63, () => {
        if (label === 'Settings') this.show('settings');
        else if (label === 'Logbook') { this.historyPage = 0; this.show('history'); }
        else this.selectMode(label === 'Bouldering' ? 'Boulder' : 'Outdoor', 'live');
      }, false, row ? 240 - width / 2 : 131, width, [41, 32, 27][row], !offset);
    });
  },
  settingsView() {
    this.text('SETTINGS', 48, 25, C.cyan);
    this.button('Climbing', 110, () => this.selectMode('Outdoor', 'preferences'));
    this.button('Bouldering', 178, () => this.selectMode('Boulder', 'preferences'));
    this.button('Offline areas', 246, () => this.openSectors());
    this.button('Back', 356, () => this.show('home'), false, 140, 200);
  },
  preferences() {
    this.text(this.setup.mode === 'Boulder' ? 'BOULDERING' : 'CLIMBING', 44, 24, C.cyan);
    this.text(this.displayNotice || 'For future sessions', 84, 17, C.muted);
    this.button('Controls', 128, () => this.show('setupControls'));
    this.button('Display', 190, () => this.openDisplay());
    this.button('Save defaults', 252, () => this.saveDefaults(), true);
    this.button('Custom start', 314, () => this.show('setup'), false, 80, 160, 20);
    this.button('Back', 314, () => this.back(), false, 250, 150);
  },
  selectMode(mode, view = 'setup') {
    const discipline = recordingDisciplines[mode][0];
    this.setup = { mode, discipline, system: systemsByDiscipline[discipline][0] };
    this.loadActivityProfile(mode);
    // Apply the phone profile's grade system when starting new sessions; never overrides an in-progress session.
    if (this.activityProfile && this.activityProfile.gradeSystem && systemsByDiscipline[discipline].includes(this.activityProfile.gradeSystem)) {
      this.setup.system = this.activityProfile.gradeSystem;
    }
    this.seedControls();
    if (view === 'live') {
      this.setup.grade = null;
      this.saveSetup();
      return;
    }
    this.displayMode = mode;
    this.displayNotice = '';
    this.defaultGrade();
    this.show(view);
  },
  localBookGuide(row) {
    if (!row || !validFix(row.point)) return null;
    const local = bookGuide(row, [this.routeChoices || []]);
    if (local) return local;
    try {
      const names = nearbySectorNames(row.point);
      if (names.length > 0 && names.length <= 2) return bookGuide(row, [nearbySectors(row.point, names)]);
      if (names.length > 2 && row.location && names.includes(row.location)) return bookGuide(row, [nearbySectors(row.point, [row.location])]);
    } catch (_) { /* Keep summary selection available when sectors cannot be read. */ }
    return null;
  },
  prepareRoute(route) {
    if (!this.alive || !this.foreground() || this.session || !this.setup || this.setup.mode !== 'Outdoor' ||
        !usableRoute(route)) return false;
    const pitches = route.pitches;
    const system = pitches[0].system;
    if (!pitches.every(pitch => pitch.discipline === 'rock' && pitch.system === system) ||
        (system !== 'YDS' && !(pitches.length >= 2 && ['French', 'UIAA'].includes(system)))) return false;
    const selected = { name: route.name.trim(), point: { lat: route.point.lat, lon: route.point.lon },
      pitches: route.pitches.map(({ discipline, system, grade }) => ({ discipline, system, grade })) };
    Object.assign(this.setup, { system, grade: pitches[0].grade });
    delete this.setup.plan;
    this.preparedRoute = { setup: this.setup, route: selected };
    this.show('setup');
    return true;
  },
  preparedRouteForSetup() {
    const prepared = this.preparedRoute;
    if (prepared && prepared.setup === this.setup && this.setup.mode === 'Outdoor' &&
        ['system', 'grade'].every(key => this.setup[key] === prepared.route.pitches[0][key])) return prepared.route;
    this.preparedRoute = null;
    return null;
  },
  defaultGrade(target = this.setup) {
    const defaults = { YDS: '5.9', French: '5a', V: 'V2', Font: '5', UIAA: 'V', Ewbank: '16', Australian: '16' };
    target.grade = defaults[target.system] || grades[target.system][0];
  },
  gradeLadder(target) {
    const mode = target.mode || (this.view === 'edit' ? this.editingSession().mode : this.session ? this.session.mode : this.setup.mode);
    return (target.discipline === 'boulder' ? boulderGrades : mode === 'Outdoor' && ['rock', 'lead', 'top-rope'].includes(target.discipline) ? outdoorGrades : grades)[target.system] || [];
  },
  gradeControls(target, y) {
    this.button('−', y, () => this.shiftGrade(target, -1), false, 82, 82);
    this.add(ui.widget.TEXT, { x: 166, y: y - 1, w: 148, h: 52,
      text: target.grade || '—', text_size: (target.grade || '').length > 9 ? 27 : (target.grade || '').length > 7 ? 31 : 36, color: C.white,
      align_h: ui.align.CENTER_H, align_v: ui.align.CENTER_V });
    this.button('+', y, () => this.shiftGrade(target, 1), false, 318, 82);
  },
  shiftGrade(target, delta) {
    const ladder = this.gradeLadder(target);
    target.grade = ladder[Math.max(0, Math.min(ladder.length - 1, ladder.indexOf(target.grade) + delta))];
    if (target === this.setup) delete this.setup.plan;
    else if (this.view === 'edit') this.persist(true);
    this.render();
  },
  setupView() {
    const prepared = this.preparedRouteForSetup();
    const boulder = this.setup.mode === 'Boulder';
    const outdoor = this.setup.mode === 'Outdoor';
    if (prepared) {
      const name = Array.from(prepared.name);
      this.button(`${name.length > 12 ? name.slice(0, 11).join('') + '…' : prepared.name} · Clear`, 36,
        () => { this.preparedRoute = null; this.render(); }, false, 130, 220, 16);
    } else this.text(boulder ? 'BOULDERING' : 'SET YOUR CLIMB', 44, 24, C.cyan);
    if (!boulder) this.button(this.setup.discipline === 'top-rope' ? 'Top rope' : title(this.setup.discipline), 92, () => {
      this.preparedRoute = null;
      delete this.setup.plan;
      this.setup.discipline = cycle(recordingDisciplines[this.setup.mode], this.setup.discipline);
      if (!systemsByDiscipline[this.setup.discipline].includes(this.setup.system)) this.setup.system = systemsByDiscipline[this.setup.discipline][0];
      this.defaultGrade(); this.render();
    }, false, 78, outdoor ? 150 : 324);
    const systemRow = outdoor ? 92 : boulder ? 120 : 152;
    this.button(this.setup.system, systemRow, () => {
      this.preparedRoute = null;
      delete this.setup.plan;
      this.setup.system = cycle(systemsByDiscipline[this.setup.discipline], this.setup.system);
      this.defaultGrade(); this.render();
    }, false, outdoor ? 245 : 78, outdoor ? 150 : 324);
    this.gradeControls(this.setup, outdoor ? 152 : boulder ? 190 : 212);
    if (outdoor) {
      this.button('Choose route', 212, () => this.openBook({ nearby: true }), false, 78, 324, 21);
    }
    this.button(this.session ? 'Save setup' : 'Begin session', 274, () => this.saveSetup(), true, 78, 324);
    this.button('Controls', 335, () => {
      preferenceKeys.forEach(key => {
        if (!Object.prototype.hasOwnProperty.call(this.setup, key) && this.session && this.session[key] !== undefined) this.setup[key] = this.session[key];
      });
      this.show('setupControls');
    });
    this.button('Display', 398, () => this.openDisplay(), false, 125, 110);
    this.button('Back', 398, () => this.back(), false, 245, 110);
  },
  saveSetup() {
    if (!this.session && this.setup && this.setup.mode === 'Hangboard') return false;
    if (!this.session) {
      if (!this.hasHistorySpace()) return;
      const prepared = this.preparedRouteForSetup();
      this.resetSessionState();
      this.session = createSession(this.setup.mode, Date.now(), this.setup);
      if (typeof Date.prototype.getTimezoneOffset === 'function') {
        this.session.utcOffsetMinutes = -new Date(this.session.startedAt).getTimezoneOffset();
      }
      if (prepared) this.session.selectedRoute = { route: prepared, routeIndex: null };
      if (this.session.mode === 'Outdoor') this.session.pauseSync = false;
      this.loadActivityProfile(this.session.mode);
      if (this.session.mode === 'Outdoor' && this.activityMode === 'Outdoor') {
        this.session.nutritionMinutes = this.activityProfile && this.activityProfile.alerts.nutritionMinutes || 0;
        this.initializeNutrition();
      }
      this.loadDataFields();
      this.nextPitch = false;
    }
    this.session.discipline = this.setup.discipline;
    if (this.session.selectedProblem && this.session.selectedProblem.system !== this.setup.system) delete this.session.selectedProblem;
    this.session.system = this.setup.system;
    this.session.grade = this.setup.grade;
    preferenceKeys.forEach(key => { if (this.setup[key] !== undefined) this.session[key] = this.setup[key]; });
    if (this.setup.mode === 'Indoor' && Object.prototype.hasOwnProperty.call(this.setup, 'leadFalls') && this.setup.leadFalls === undefined) delete this.session.leadFalls;
    this.gpsEnabled = false;
    delete this.session.gpsEnabled;
    // Outdoor sessions always begin at rest/belay; discard the retired start preference.
    if (this.session.mode === 'Outdoor') delete this.session.startPhase;
    if (this.setup.plan !== this.session.plan) {
      this.planActionAt = null;
      ['planCursor', 'planUndo', 'planManual', 'planFinishPause', 'planFinishPaused'].forEach(key => delete this.session[key]);
      this.session.plan = this.setup.plan || null;
      this.session.planStartedAt = Date.now();
    }
    this.stopMotion(); this.resetDetector();
    this.persist(); this.show('live');
  },
  cycleLeadFalls(target) {
    if (!target || target.mode !== 'Indoor' || (target !== this.session && target !== this.setup)) return;
    if (target.leadFalls === undefined) target.leadFalls = true;
    else if (target.leadFalls) target.leadFalls = false;
    else if (target === this.session) delete target.leadFalls;
    else target.leadFalls = undefined;
    if (target === this.session) { this.stopMotion(); this.resetDetector(); this.persist(); }
    this.render();
  },
  setupControls() {
    const s = this.setup;
    this.text('SESSION OPTIONS', 30, 22, C.cyan);
    if (s.mode === 'Outdoor') {
      this.button(`Pitch finish: ${s.autoPitchFinish === undefined ? s.auto ? 'On' : 'Off' : s.autoPitchFinish ? 'On' : 'Off'}`, 105, () => { s.autoPitchFinish = !(s.autoPitchFinish === undefined ? s.auto : s.autoPitchFinish); this.render(); });
      this.button(`Lead falls: ${(s.leadFalls === undefined ? s.auto : s.leadFalls) ? 'On' : 'Off'}`, 167, () => { s.leadFalls = !(s.leadFalls === undefined ? s.auto : s.leadFalls); this.render(); });
    } else this.button(`Auto: ${s.auto ? 'On' : 'Off'}`, 105, () => { s.auto = !s.auto; this.render(); });
    if (s.mode === 'Indoor') this.button(`Lead falls: ${s.leadFalls === undefined ? 'Auto' : s.leadFalls ? 'On' : 'Off'}`, 229, () => this.cycleLeadFalls(s));
    // GPS starts only after the user opens a nearby or GPS action.
    this.button('More', 291, () => this.show('setupExtra'), false, 78, 324);
    this.button('Back', 365, () => this.back(), false, 140, 200);
  },
  setupExtra() {
    const s = this.setup;
    this.text('MORE CONTROLS', 48, 24, C.cyan);
    this.button(`Auto lock: ${s.autoLock ? '10s' : 'Off'}`, 105, () => { s.autoLock = !s.autoLock; this.render(); });
    if (s.mode === 'Outdoor') {
      this.button(`Pitch start: ${s.autoPitchStart === true ? 'On' : 'Off'}`, 167, () => { s.autoPitchStart = s.autoPitchStart !== true; this.render(); });
      this.button('Pressure alert', 291, () => this.openPressure(s, 'setupExtra'));
    }
    this.button('Back', 365, () => this.show('setupControls'), false, 140, 200);
  },
  transitionPhase() {
    const s = this.session;
    if (!s || this.locked || !this.foreground() || ['paused', 'finished'].includes(s.phase)) return;
    if (s.phase === 'rest') this.refreshPitchPrefill();
    if (s.phase === 'climb' || s.phase === 'rest') this.toggleClimb(true);
  },
  // A high stop can suggest a belay. Never infer from a saved ascent or a single high reading.
  observeBelay(now, altitude) {
    const b = this.belay, current = this.session.current;
    if ((current && current !== b.attempt) || !observeStop(b, current, now, altitude)) this.belay = null;
  },
  atBelay(now, transition = false) {
    const s = this.session, b = this.belay;
    if (!b || !b.ready || this.nextPitch || s.phase !== 'rest' || s.attempts[s.attempts.length - 1] !== b.attempt ||
        s.discipline !== b.attempt.discipline || s.phaseStartedAt !== b.attempt.finishedAt ||
        now < b.at || now - b.at > 5000 || (s.selectedRoute && s.selectedRoute.routeIndex !== b.attempt.routeIndex)) return false;
    return Boolean(transition ||
      (s.autoPitchFinish === undefined ? s.auto : s.autoPitchFinish));
  },
  refreshPitchPrefill() {
    const s = this.session;
    if (!s || s.mode !== 'Outdoor') { this.pitchPrefill = null; return; }
    if (s.phase !== 'rest') return;
    const guide = guideState(s, null);
    if (!guide || guide.total <= 1 || s.selectedRoute.routeIndex === null) return;
    const pitch = nextRoutePitch(s), previous = this.pitchPrefill;
    if (pitch && (!previous || ['discipline', 'system', 'grade'].every(key => s[key] === previous[key]))) Object.assign(s, pitch);
    // Explicit Next pitch with no suggested grade remains a manual continuation.
    this.nextPitch = Boolean(pitch) || (this.nextPitch && previous === null);
    s.nextPitch = this.nextPitch;
    if (pitch) this.pitchPrefill = pitch;
  },
  startPitch(now, linked, detected = false, sampledAt = now, detectedBase) {
    const s = this.session;
    if (s.current || s.phase === 'paused') return;
    const selected = s.selectedRoute;
    const last = s.attempts[s.attempts.length - 1];
    if (linked && selected && selected.routeIndex === null) linked = false;
    if (linked && selected && selected.routeIndex !== null && (!last || last.routeIndex !== selected.routeIndex)) {
      s.selectedRoute = null;
      linked = false;
    }
    if (linked && s.selectedRoute) {
      const pitch = nextRoutePitch(s);
      if (this.nextPitch) this.refreshPitchPrefill();
      else if (pitch) Object.assign(s, pitch);
    }
    this.closeGuide();
    if (s.phase !== 'rest') setPhase(s, 'rest', now);
    const a = startAttempt(s, now, { discipline: s.discipline, system: s.system, grade: s.grade, nextPitch: linked });
    if (detected && Number.isFinite(detectedBase)) a.startAltitude = detectedBase;
    a.linkedPitch = Boolean(linked && s.attempts.length);
    this.attachRoute(a, a.linkedPitch);
    this.stampAttemptPoint();
    if (Number.isFinite(this.lastAltitude) && this.lastAltitude >= -500 && this.lastAltitude <= 9000 && Number.isFinite(this.altAt) && sampledAt >= this.altAt && sampledAt - this.altAt <= 5000) recordSample(s, { altitude: this.lastAltitude });
    this.belay = s.mode === 'Outdoor' && Number.isFinite(a.startAltitude) &&
      (!s.selectedRoute || s.selectedRoute.route.pitches.length === 1)
      ? { attempt: a, at: this.altAt, last: this.lastAltitude, since: null } : null;
    this.nextPitch = false;
    this.pitchPrefill = { discipline: s.discipline, system: s.system, grade: s.grade };
    if (!detected) { this.resetDetector(); this.persist(); this.show('live'); }
  },
  continuePitch() {
    const s = this.session;
    if (!s || s.mode !== 'Outdoor' || s.phase === 'paused') return;
    const now = Date.now();
    if (s.current) { finishAttempt(s, now); s.attempts[s.attempts.length - 1].unreviewed = true; }
    this.refreshPitchPrefill();
    this.startPitch(now, s.attempts.length > 0);
  },
  requestRouteStart(switching = false) {
    const s = this.session;
    if (!s || s.mode !== 'Outdoor' || ['paused', 'finished'].includes(s.phase) || (s.current && !switching)) return;
    const fix = this.liveFix();
    if (validFix(fix) && (switching || !s.selectedRoute || s.selectedRoute.routeIndex !== null)) {
      let names = [];
      try { names = nearbySectorNames(fix); } catch (_) {}
      const picker = names.length > 2;
      let routes = this.startRouteMatches(fix, picker ? [] : names);
      let bookRows = [];
      try {
        const rows = nearbyBook(fix, routes);
        const sectorKeys = new Set(rows.map(routeKey));
        routes = routes.filter(route => !route.location || !sectorKeys.has(routeKey(route)));
        const listed = new Set(routes.map(routeKey));
        bookRows = rows.filter(row => !listed.has(routeKey(row)));
      } catch (_) { /* Keep the existing local/manual path if assets are unavailable. */ }
      if (routes.length || picker) {
        this.routeNotice = '';
        this.routePrompt = { session: s, current: s.current, phase: s.phase, switching,
          picker, names: names.map(name => {
            const suffix = name.match(/\[\d+\/\d+\]$/);
            const label = suffix ? `${name.slice(0, name.length - suffix[0].length).trim().slice(0, Math.max(0, 24 - suffix[0].length))} ${suffix[0]}` : name.slice(0, 26);
            return { name, label };
          }), localChoice: picker && routes.length > 0, level: picker ? 'sectors' : 'routes', scope: picker ? [] : names,
          local: true, routes: this.routeEntries(routes, bookRows), bookRows, page: 0 };
        this.show('routePrompt'); return;
      }
      if (bookRows.length) {
        this.routePrompt = null;
        if (!this.openBook({ rows: bookRows, switching, prompt: null })) { this.routeNotice = 'Fresh nearby GPS needed'; this.show('live'); }
        return;
      }
    }
    this.commitRouteStart(null, switching);
  },
  routeEntries(routes, bookRows) {
    const position = row => row.point.lat + ',' + row.point.lon;
    const local = new Set(routes.map(routeKey));
    const points = new Set(bookRows.filter(row => !local.has(routeKey(row))).map(position));
    const shared = new Set();
    for (const route of routes) {
      const key = position(route);
      if (points.has(key)) shared.add(key);
      points.add(key);
    }
    return routes.map(route => {
      const first = route.pitches[0];
      return { key: routeKey(route), signature: routeSignature(route), name: route.name, grade: first.grade,
        system: first.system, shared: shared.has(position(route)) };
    });
  },
  promptCurrent(prompt) {
    return this.routePrompt === prompt && this.session === prompt.session && this.session.current === prompt.current && this.session.phase === prompt.phase;
  },
  choosePromptSector(prompt, name) {
    if (!this.promptCurrent(prompt)) return;
    const fix = this.liveFix();
    if (!fix) { this.routeNotice = 'Live GPS fix required'; this.render(); return; }
    prompt.pickerPage = prompt.page;
    prompt.scope = name === null ? [] : [name];
    prompt.local = name === null;
    prompt.routes = this.routeEntries(this.startRouteMatches(fix, prompt.scope, prompt.local), prompt.bookRows);
    prompt.level = 'routes'; prompt.page = 0;
    this.routeNotice = prompt.routes.length ? '' : 'No routes / sector unavailable';
    this.render();
  },
  startRouteMatches(fix, names = [], local = true) {
    if (!fix || !this.session || !['Outdoor', 'Boulder'].includes(this.session.mode)) return [];
    let sectors = [];
    try { if (names.length) sectors = nearbySectors(fix, names); } catch (_) { /* Keep a path back to the picker. */ }
    const routes = mergedRouteMatches([this.routeChoices || [], sectors], fix, this.session.mode);
    if (local) return routes;
    const keys = new Set(sectors.filter(usableRoute).map(routeKey));
    return routes.filter(route => keys.has(routeKey(route)));
  },
  commitRouteStart(route, switching) {
    const s = this.session;
    const now = Date.now();
    if (s.phase === 'paused' || (s.current && !switching)) return;
    if (s.current) { finishAttempt(s, now); s.attempts[s.attempts.length - 1].unreviewed = true; }
    if (switching) s.selectedRoute = null;
    if (route) {
      const selected = { name: route.name, point: { lat: route.point.lat, lon: route.point.lon },
        pitches: route.pitches.map(({ discipline, system, grade }) => ({ discipline, system, grade })) };
      s.selectedRoute = { route: selected, routeIndex: null };
      Object.assign(s, nextRoutePitch(s));
    }
    this.routePrompt = null;
    this.startPitch(now, false);
  },
  selectNearby(prompt, entry, confirm) {
    if (!this.promptCurrent(prompt) || prompt.level !== 'routes' || !prompt.routes.includes(entry)) return;
    const fix = this.liveFix();
    const route = fix && this.startRouteMatches(fix, prompt.scope, prompt.local)
      .find(value => routeKey(value) === entry.key && routeSignature(value) === entry.signature);
    if (!route) { this.routeNotice = 'Route / fix changed · cancel'; this.render(); return; }
    if (confirm) { this.commitRouteStart(route, prompt.switching); return; }
    prompt.selected = { entry, count: route.pitches.length, range: rangeTo(fix, route.point) };
    this.routeNotice = '';
    this.render();
  },
  nearbyDetail(prompt) {
    const { entry, count, range } = prompt.selected;
    this.text(entry.shared ? 'SHARED GPS' : 'CHECK ROUTE', 40, 20, entry.shared ? C.coral : C.cyan);
    this.routeTitle(entry.name);
    this.text(entry.system + ' ' + entry.grade + (count > 1 ? ' · P1 of ' + count : ''), 222, 21);
    const bearing = range.metres > 5 ? ' · ' + Math.round(range.bearing) % 360 + '° true' : '';
    this.text('≈' + Math.round(range.metres) + ' m' + bearing, 258, 18, C.muted);
    this.text(this.routeNotice || (entry.shared ? 'Check the name and grade' : 'From selection fix'), 290, 16, C.muted);
    this.button('Start route', 327, () => this.selectNearby(prompt, entry, true), true, 80, 155, 21, true);
    this.button('Unlisted', 327, () => {
      if (this.promptCurrent(prompt)) this.commitRouteStart(null, prompt.switching);
    }, false, 245, 155);
    this.button('Back', 392, () => this.back(), false, 155, 170);
  },
  routePromptView() {
    const prompt = this.routePrompt;
    if (prompt.selected) { this.nearbyDetail(prompt); return; }
    const picking = prompt.level === 'sectors';
    const choices = picking ? [...(prompt.localChoice ? [{ name: null, label: 'History' }] : []), ...prompt.names]
      : prompt.routes;
    const pages = Math.max(1, Math.ceil(choices.length / 3));
    const count = (pages > 1 ? `${prompt.page + 1} / ${pages} · ` : '') + countLabel(choices.length, picking ? 'choice' : 'route');
    this.text(picking ? 'NEARBY SECTORS' : 'NEARBY ROUTES', 37, 23, C.cyan);
    this.text(this.routeNotice || 'Choose or start Unlisted', 76, 16, C.muted);
    this.text(count, 105, 15, C.muted);
    if (!choices.length) this.text('No routes · Back for sectors', 195, 20, C.muted);
    choices.slice(prompt.page * 3, prompt.page * 3 + 3).forEach((entry, i) => {
      if (picking) {
        this.button(entry.label, 140 + i * 61, () => this.choosePromptSector(prompt, entry.name));
        return;
      }
      const chars = Array.from(entry.name);
      const limit = Math.max(8, 21 - entry.grade.length);
      const short = chars.length > limit;
      const name = short ? chars.slice(0, limit - 1).join('').trimEnd() + '…' : entry.name;
      this.button(name + ' · ' + entry.grade, 140 + i * 61, () => {
        this.selectNearby(prompt, entry, !short && !entry.shared && prompt.routes.length === 1);
      }, false, 78, 324, 21, i === 0);
    });
    if (pages > 1) {
      this.button('Prev', 327, () => { prompt.page = (prompt.page + pages - 1) % pages; this.render(); }, false, 80, 95);
      this.button('More', 327, () => { prompt.page = (prompt.page + 1) % pages; this.render(); }, false, 185, 100);
    }
    this.button('Unlisted', 327, () => {
      if (this.session === prompt.session && this.session.current === prompt.current && this.session.phase === prompt.phase) this.commitRouteStart(null, prompt.switching);
    }, false, pages > 1 ? 295 : 140, pages > 1 ? 105 : 200);
    if (prompt.picker && !picking) {
      this.button('Sectors', 392, () => this.back(), false, 125, 110);
      this.button('Cancel', 392, () => { this.routePrompt = null; this.show('live'); }, false, 245, 110);
    } else if (prompt.bookRows && prompt.bookRows.length) {
      this.button('Nearby', 392, () => {
        if (!this.openBook({ rows: prompt.bookRows, switching: prompt.switching, prompt })) {
          this.routeNotice = 'Fresh nearby GPS needed'; this.render();
        }
      }, false, 125, 110, 20);
      this.button('Cancel', 392, () => { this.routePrompt = null; this.show('live'); }, false, 245, 110);
    } else this.button('Cancel', 392, () => { this.routePrompt = null; this.show('live'); }, false, 155, 170);
  },
  resetDetector() {
    this.detector = {};
    const now = Date.now();
    if (Number.isFinite(this.lastAltitude) && this.lastAltitude >= -500 && this.lastAltitude <= 9000 && Number.isFinite(this.altAt) && now >= this.altAt && now - this.altAt <= 5000) {
      this.detector = { lastAt: this.altAt, lastAltitude: this.lastAltitude,
        base: this.lastAltitude, phase: 'idle', riseCount: 0, returnCount: 0, fall: null };
    }
  },
  toggleClimb(transition = false) {
    const s = this.session;
    if (!s || s.mode === 'Hangboard' || this.locked) return;
    if (this.liveBelay && this.view === 'live' && s.phase === 'rest' && !this.atBelay(Date.now(), transition)) {
      this.render(); return;
    }
    if (s.phase === 'rest' && this.planAtRest()) {
      const progress = planProgress(s, Date.now());
      if (progress && progress.awaiting) { this.planMove('next'); return; }
    }
    this.advanceWorkout();
    const now = Date.now();
    this.resetDetector();
    if (s.phase === 'paused') this.resumeTracking(now);
    else if (s.phase === 'climb') {
      const progress = planProgress(s, now);
      if (progress && !progress.complete && progress.target.open) s.current.manualEnd = true;
      const b = this.belay;
      if (b && b.attempt === s.current && stoppedHigh(b.since, b.at, now)) b.ready = true;
      else this.belay = null;
      finishAttempt(s, now);
      this.persist();
      this.openEdit(s.attempts.length - 1, 'live');
      return;
    } else {
      if (this.atBelay(now, transition)) { this.startPitch(now, true); return; }
      if (s.mode === 'Outdoor' && !this.nextPitch && s.grade) { this.requestRouteStart(); return; }
      this.startPitch(now, Boolean(this.nextPitch && s.attempts.length));
      return;
    }
    this.persist(); this.show('live');
  },
  live() {
    const s = this.session;
    if (!s) { this.show('home'); return; }
    if (s.mode === 'Hangboard') { this.hangView(); return; }
    const review = s.phase === 'rest' ? s.attempts.filter(a => a.unreviewed).length : 0;
    this.liveBelay = this.atBelay(Date.now());
    if (s.phase === 'rest' && ['Outdoor', 'Boulder'].includes(s.mode) && !s.grade && !s.plan &&
        !s.selectedRoute && !s.selectedProblem && !this.nextPitch && !this.liveBelay) {
      this.liveUndoShown = false;
      this.liveGuideComplete = false;
      const boulder = s.mode === 'Boulder';
      const totals = getTotals(s, Date.now());
      const problems = new Set(s.attempts.map(a => a.routeName).filter(Boolean));
      this.text(boulder ? 'BOULDERING' : 'CLIMBING', 43, 24, C.cyan);
      this.text(boulder ? 'Rest' : 'Rest / belay', 89, 22, C.muted);
      this.text('', 120, 58, C.white, 'clock');
      this.text(boulder ? countLabel(problems.size, 'problem') + ' · ' + countLabel(s.attempts.length, 'attempt') :
        countLabel(totals.routes, 'route') + ' · ' + countLabel(totals.pitches, 'pitch', 'pitches'), 194, 21, C.muted);
      this.button('Start climb', 254, () => this.toggleClimb(), true, 78, review ? 155 : 324);
      if (review) this.reviewButton(review, 254, 247, 155);
      this.button('Pause', 323, () => this.pauseFromLive(), false, 78, 155);
      this.button('Options', 323, () => this.show('menu'), false, 247, 155);
      this.text('', 389, 17, C.cyan, 'autoStatus');
      this.updateLive();
      return;
    }
    const climbing = s.phase === 'climb' && s.current;
    const rest = s.phase === 'rest' || s.phase === 'paused';
    const accent = rest ? 0xff463a : C.lime;
    const grade = climbing && s.current.grade;
    const numbered = climbing || (s.phase === 'rest' && s.attempts.length > 0);
    let label = s.phase.toUpperCase();
    if (numbered && s.mode === 'Outdoor') {
      const completed = getTotals(s, Date.now()).pitches;
      label = s.phase === 'climb' ? `CLIMB · P${completed + 1}` : s.nextPitch ? `BELAYING · P${completed}` : `REST · P${completed}`;
    } else if (numbered) {
      label = s.phase === 'climb' ? `CLIMB ${s.attempts.length + 1}` : `REST · C${s.attempts.length}`;
    }
    const badge = numbered ? 220 : 154;
    this.add(ui.widget.FILL_RECT, { x: 240 - badge / 2, y: 29, w: badge, h: 42, radius: 10,
      color: rest ? 0x500706 : 0x06411b });
    this.text(label, 30, numbered ? 24 : 26, C.white);
    const indicator = this.add(ui.widget.CANVAS, { x: 59, y: 90, w: 56, h: 66 });
    if (indicator && indicator.setPaint && indicator.drawLine) {
      for (let i = 0; i < 3; i++) {
        indicator.setPaint({ color: rest ? [0x62100b, 0xb41b10, accent][i] : [accent, 0x11ac51, 0x075529][i], line_width: 10 });
        if (rest) {
          const x = 10 + i * 17;
          indicator.drawLine({ x1: x, y1: 13, x2: x, y2: 54 });
        } else {
          const y = 9 + 18 * i, dy = 13;
          const top = dy < 0 ? y + 13 : y;
          indicator.drawLine({ x1: 9, y1: top + dy, x2: 28, y2: top });
          indicator.drawLine({ x1: 28, y1: top, x2: 47, y2: top + dy });
        }
      }
    }
    sportIcon(this.add(ui.widget.CANVAS, { x: 356, y: 88, w: 72, h: 72 }),
      rest ? 'rest' : s.mode === 'Boulder' ? 'Bouldering' : 'Climbing');
    if (grade) {
      this.text(grade, 68, grade.length > 9 ? 30 : grade.length > 7 ? 38 : grade.length > 5 ? 48 : 58, C.white, 'liveGrade');
      this.text('', 131, 25, accent, 'clock');
    } else this.text('', 79, 59, C.white, 'clock');
    this.text('', 169, 22, C.white, 'stats');
    this.text('', 201, 19, C.muted, 'detail');
    this.dynamic.falls = this.add(ui.widget.TEXT, { x: 76, y: 232, w: 328, h: 20,
      text: '', text_size: 17, color: C.coral, align_h: ui.align.CENTER_H, align_v: ui.align.CENTER_V });
    const outdoorClimb = s.mode === 'Outdoor' && s.phase === 'climb';
    const guide = s.mode === 'Outdoor' && ['rest', 'climb'].includes(s.phase) ? guideState(s, s.current || null) : null;
    const guided = guide && guide.total > 1;
    const pausedClimbing = s.phase === 'paused' && s.mode === 'Outdoor' && s.pausedPhase === 'climb';
    this.liveGuideComplete = Boolean(guided && guide.first > guide.total && s.phase === 'rest');
    const guideName = guided ? Array.from(guide.route.name) : [];
    this.liveGuideLabel = guided ? `${guideName.length > 15 ? guideName.slice(0, 14).join('') + '…' : guideName.join('')} · ${guide.first > guide.total ? 'Complete' : 'P' + guide.first + (guide.last > guide.first ? '–' + guide.last : '') + '/' + guide.total}` : '';
    const progress = this.planAtRest() && planProgress(s, Date.now());
    const split = outdoorClimb || s.phase === 'paused' || guided || this.liveBelay;
    const manualStart = s.phase === 'rest' && ((s.mode === 'Boulder' && s.auto === true) || (s.mode === 'Outdoor' && s.autoPitchStart === true));
    if (guided && (outdoorClimb || (this.liveBelay && s.phase === 'rest'))) {
      this.button(outdoorClimb ? 'End climb' : 'Next pitch', 254, () => this.toggleClimb(), true, 65, 120, 19);
      this.button(outdoorClimb ? 'Next pitch' : 'New route', 254,
        () => outdoorClimb ? this.continuePitch() : this.requestRouteStart(true), false, 195, 96, 19);
      this.button('Guide', 254, () => this.openGuide('live', outdoorClimb ? s.current : null), false, 301, 114, 19);
    } else {
      this.button(s.phase === 'paused' ? 'Resume' : progress && progress.awaiting ? 'Advance rep' : s.phase === 'climb' ? 'End climb' : this.liveBelay ? 'Next pitch' : 'Start climb',
        254, () => this.toggleClimb(), !manualStart, pausedClimbing ? 42 : split ? 80 : 78, pausedClimbing ? 122 : split ? 150 : 324, pausedClimbing ? 17 : 24);
      if (this.liveBelay) this.button('New route', 254, () => this.requestRouteStart(true), false, 245, 155);
      if (guided && s.phase === 'rest') this.button('Guide', 254, () => this.openGuide('live', null), false, 245, 155);
      if (outdoorClimb) this.button('Next pitch', 254, () => this.continuePitch(), true, 245, 155);
    }
    this.liveUndoShown = Boolean(progress && progress.canUndo && s.phase === 'rest');
    if (s.phase === 'paused') {
      this.button('Live stats', 318, () => this.openData('live'), false, 80, 150);
    } else if (this.liveUndoShown) {
      this.button('Undo', 318, () => { if (planProgress(s, Date.now()).canUndo) this.planMove('undo'); }, false, 65, 120, 19);
    } else if (review) {
      this.reviewButton(review, 318, 65, 120);
    } else if (outdoorClimb) {
      this.button('Switch route', 318, () => this.requestRouteStart(true), false, 65, 120, 19);
    } else {
      this.button('Live stats', 318, () => this.openData('live'), false, 65, 120, 19);
    }
    if (s.phase !== 'paused') this.button('Pause', 318, () => this.pauseFromLive(), true, 195, 96, 19);
    this.button('Options', 318, () => this.show('menu'), false,
      s.phase === 'paused' ? 245 : 301, s.phase === 'paused' ? 155 : 114, s.phase === 'paused' ? 24 : 19);
    if (s.phase === 'paused') {
      if (s.mode === 'Outdoor' && s.pausedPhase === 'climb') {
        this.button('End pitch', 254, () => this.endPausedPitch(s), true, 170, 140, 17);
        this.button('Finish', 254, () => this.show('finish'), false, 316, 122, 17);
      } else this.button('Finish', 254, () => this.show('finish'), false, 245, 155);
    }
    this.add(ui.widget.FILL_RECT, { x: 100, y: 374, w: 280, h: 1, color: 0x444444 });
    this.text('', 378, 19, C.muted, 'session');
    this.text('', 411, 18, C.lime, 'plan');
    this.updateLive();
  },
  reviewButton(count, y, x, width) {
    this.button(`Review ${count}`, y, () => {
      this.routePage = Math.floor(this.session.attempts.findIndex(a => a.unreviewed) / 3);
      this.show('routes');
    }, true, x, width, 19);
  },
  pauseFromLive() {
    this.detector = {};
    this.pauseTracking();
    this.persist();
    this.show('live');
  },
  endPausedPitch(session) {
    if (this.session !== session || session.mode !== 'Outdoor' || session.phase !== 'paused' || session.pausedPhase !== 'climb') return;
    const now = Date.now();
    try { endPitch(session, now); } catch (_) { return; }
    this.resetDetector();
    this.belay = null;
    this.belayPromptedAt = null;
    this.liveBelay = false;
    this.nextPitch = true;
    this.pitchPrefill = null;
    this.refreshPitchPrefill();
    this.persist();
    this.show('live');
  },
  updateLive() {
    const s = this.session;
    if (!s) return;
    if (s.mode === 'Hangboard') { this.updateHang(Date.now()); return; }
    const now = s.phase === 'paused' ? s.pausedAt : Date.now();
    const possibleStop = s.mode === 'Outdoor' && (s.phase === 'climb' || (s.phase === 'paused' && s.pausedPhase === 'climb')) ? possibleBelayAt(s, now) : null;
    const prompt = possibleStop === null ? '' : `Possible belay · ${clock(now - possibleStop)}${s.phase === 'climb' ? ' · Pause' : ''}`;
    if (this.liveBelay && !this.atBelay(now)) { this.render(); return; }
    const elapsed = s.current ? now - s.current.startedAt - s.current.pausedMs : now - s.phaseStartedAt;
    const totals = getTotals(s, Date.now());
    const notice = this.reminderText() || (Date.now() < (this.backgroundNoticeUntil || 0) ? this.backgroundNotice : '') || this.sensorNotice;
    if (this.dynamic.autoStatus) {
      const auto = s.mode === 'Boulder' ? s.auto : s.autoPitchStart;
      this.dynamic.clock.setProperty(ui.prop.TEXT, clock(totals.totalDuration));
      this.dynamic.autoStatus.setProperty(ui.prop.TEXT, notice || (auto ? 'Auto detection on' : 'Auto detection off'));
      return;
    }
    const current = s.current;
    const height = current ? Number.isFinite(current.startAltitude) && Number.isFinite(current.highestAltitude) ?
      Math.round(Math.max(0, current.highestAltitude - current.startAltitude)) : '—' : ascentText(totals, s.attempts.length);
    const discipline = current ? current.discipline : s.discipline;
    const grade = current ? current.grade : s.grade;
    const fallMax = value => Number.isFinite(value) ? Math.round(value) : '—';
    const maxima = [totals.maxFallM, current && current.maxFallM].filter(Number.isFinite);
    const totalMax = maxima.length ? Math.max(...maxima) : null;
    const falls = ['lead', 'rock'].includes(discipline) && (totals.falls > 0 || (current && current.falls > 0)) ?
      current ? `Falls ${current.falls}/${totals.falls + current.falls} · Max ${fallMax(current.maxFallM)}/${fallMax(totalMax)} m` :
        `Falls ${totals.falls} · Max ${fallMax(totals.maxFallM)} m` : '';
    const count = s.mode === 'Outdoor' ? countLabel(totals.pitches, 'pitch', 'pitches') : countLabel(s.attempts.length, 'climb');
    const completedCount = s.mode === 'Outdoor' ? totals.pitches : s.attempts.length;
    const countText = s.phase === 'climb' ? `${completedCount} done` : count;
    const progress = planProgress(s, now);
    const freshHR = s.phase !== 'paused' && Number.isFinite(this.hrAt) && Date.now() >= this.hrAt && Date.now() - this.hrAt <= 5000 && Number.isFinite(this.hr) && this.hr > 0;
    const heart = s.phase === 'paused' ? '— bpm' : this.heartText(Date.now(), this.hr, freshHR ? this.hrAt : null, this.hrSource);
    const activity = this.detector && this.detector.activity;
    let detectorLabel = '';
    if (autoEnabled(s)) {
      detectorLabel = 'Auto';
      if (['rest', 'climbing', 'lowering', 'fall'].includes(activity) &&
          !(s.mode === 'Indoor' && s.leadFalls === false && activity === 'fall')) detectorLabel = activity;
      if (s.mode === 'Indoor' && !s.auto) detectorLabel = 'Falls';
    }
    if (current && detectorLabel === 'rest') detectorLabel = '';
    if (s.mode === 'Outdoor' && !current && detectorLabel) detectorLabel = 'Auto';
    if (s.phase === 'rest' && s.mode === 'Boulder') detectorLabel = s.auto === true ? 'Auto on' : 'Auto off';
    if (s.phase === 'rest' && s.mode === 'Outdoor' && s.autoPitchStart === true) detectorLabel = 'Pitch start on';
    if (this.liveBelay) detectorLabel = 'Belay estimate';
    const values = { clock: clock(elapsed), stats: `${heart}   ·   ${height} m   ·   ${countText}`,
      detail: prompt || (this.liveGuideComplete ? this.nextPitch ? `Manual next · ${grade || '—'}` : 'Guide complete · New route' : `${progress && progress.target.category ? progress.target.category + ' · ' : ''}${this.dynamic.liveGrade || !grade ? '' : grade + '  '}${title(discipline)}${this.nextPitch ? ' · next pitch' : ''}${detectorLabel ? ' · ' + detectorLabel : ''}`), falls,
      session: notice || `Session ${clock(totals.totalDuration)}`,
      plan: progress ? progress.complete ? `${progress.done}/${progress.goal} · Complete${progress.remaining !== null ? ' · Rest ' + clock(progress.remaining) : ''}` :
        `R${progress.round}/${progress.rounds} S${progress.step} · ${progress.repDone}/${progress.target.reps}${progress.awaiting ? progress.remaining !== null ? ' · Rest ' + clock(progress.remaining) : ' · Awaiting' : progress.target.open ? ' · Manual' : progress.climbRemaining !== null ? ' · Climb ' + clock(progress.climbRemaining) : progress.remaining !== null ? ' · Rest ' + clock(progress.remaining) : ''}` :
        s.selectedRoute ? this.liveGuideLabel || s.selectedRoute.route.name : s.selectedProblem ? s.selectedProblem.name.slice(0, 24) : '' };
    Object.keys(values).forEach(key => { if (this.dynamic[key]) this.dynamic[key].setProperty(ui.prop.TEXT, values[key]); });
  },
  menu() {
    if (this.session.mode === 'Hangboard') { this.hangControls(); return; }
    this.text('SESSION', 42, 24, C.cyan);
    const actions = [
      ['Climb setup', () => { this.setup = { mode: this.session.mode, discipline: this.session.discipline, system: this.session.system, grade: this.session.grade, plan: this.session.plan }; this.show('setup'); }],
      ['Previous climbs', () => { this.routePage = 0; this.show('routes'); }],
      ...(this.session.mode === 'Outdoor' ? [['Climbing phases', () => this.show('outdoor')]] : []),
      ['Auto / wrist lock', () => this.show('controls')],
      ['Back', () => this.show('live')]
    ];
    actions.forEach(([label, fn], i) => {
      if (label === 'Back') {
        this.button('Live stats', 77 + i * 56, () => this.openData('menu'), false, 80, 150, 22);
        this.button(label, 77 + i * 56, fn, false, 245, 155);
      } else if (label === 'Climb setup' && this.session.mode === 'Outdoor') {
        this.button(label, 77 + i * 56, fn, false, 80, 150);
        this.button('Breaks', 77 + i * 56, () => this.show('breaks'), false, 245, 155);
      } else this.button(label, 77 + i * 56, fn);
    });
  },
  takeBreak() {
    const s = this.session;
    if (!this.alive || !this.foreground() || this.locked || !s || s.mode !== 'Outdoor' || s.phase !== 'paused' || s.finishedAt != null || this.breakExiting) return;
    this.breakExitId = String(s.startedAt); this.breakExitMessage = '';
    this.show('breakExit');
  },
  breakExitView() {
    const s = this.session;
    if (!s || s.mode !== 'Outdoor' || s.phase !== 'paused' || String(s.startedAt) !== this.breakExitId) { this.show('menu'); return; }
    this.text('RESUME LATER?', 66, 27, C.cyan);
    this.text('Keep this session paused', 126, 22);
    this.text('Reopen Crux to resume', 165, 21, C.muted);
    this.text(this.breakExitMessage || 'No finished log is created', 211, 18, C.muted);
    this.button(this.breakExiting ? 'Leaving…' : 'Save & exit', 272, () => this.confirmBreakExit(), true);
    this.button('Keep open', 342, () => { if (!this.breakExiting) this.show('breaks'); }, false, 140, 200);
  },
  confirmBreakExit() {
    const s = this.session;
    if (!this.alive || !this.foreground() || this.view !== 'breakExit' || this.breakExiting ||
        !s || s.mode !== 'Outdoor' || s.phase !== 'paused' || s.finishedAt != null || String(s.startedAt) !== this.breakExitId) return;
    this.breakExiting = true;
    let stored;
    try { this.persist(); stored = loadCurrent(); }
    catch (_) {
      this.breakExiting = false; this.breakExitMessage = 'Save failed · retry'; this.render(); return;
    }
    if (this.session !== s || !stored || stored.startedAt !== s.startedAt || stored.mode !== 'Outdoor' ||
        stored.phase !== 'paused' || stored.pausedAt !== s.pausedAt || stored.finishedAt != null) {
      this.breakExiting = false; this.breakExitMessage = 'Paused save not verified'; this.render(); return;
    }
    this.closePhone();
    this.stopTrackingSensors(); this.stopMotion(); this.stopGps();
    this.stopHeart();
    this.render();
    const failed = () => {
      if (!this.alive || !this.foreground() || this.session !== s || this.view !== 'breakExit') return;
      this.breakExiting = false; this.breakExitMessage = 'Exit failed · still paused'; this.render();
    };
    try {
      const pending = exit();
      if (pending === false) failed();
      else if (pending && typeof pending.catch === 'function') pending.catch(failed);
    } catch (_) { failed(); }
  },
  controls() {
    if (this.session.mode === 'Hangboard') { this.hangControls(); return; }
    const s = this.session;
    this.text('TRACKING CONTROLS', 44, 24, C.cyan);
    const outdoor = this.session.mode === 'Outdoor';
    const low = s.auto && s.phase === 'rest' && s.discipline === 'boulder';
    this.button(outdoor ? 'Pitch / route' : `Auto: ${this.session.auto ? 'On' : 'Off'}`, 85, () => {
      if (outdoor) { this.show('pitchControls'); return; }
      this.session.auto = !this.session.auto;
      this.stopMotion(); this.resetDetector(); this.persist(); this.render();
    }, false, low ? 80 : 78, low ? 150 : 324);
    if (low) this.button(`Low moves: ${s.lowTraverse ? 'On' : 'Off'}`, 85, () => {
      s.lowTraverse = !s.lowTraverse;
      this.stopMotion(); this.resetDetector(); this.persist(); this.render();
    }, false, 245, 155, 18);
    this.button('Lock wrist', 141, () => this.lockWrist('manual'), true);
    this.button(`Lock: ${this.session.autoLock ? '10s' : 'Off'}`, 197, () => this.toggleAutoLock(), false, 80, 150);
    if (this.session.mode === 'Boulder') this.button('Nearby', 253, () => this.show('gps'), false, 80, 150);
    if (s.mode === 'Indoor') this.button(`Lead falls: ${s.leadFalls === undefined ? 'Auto' : s.leadFalls ? 'On' : 'Off'}`, 253,
      () => this.cycleLeadFalls(s), false, 80, 150, 18);
    this.button('Live phone', outdoor ? 197 : 253, () => this.show('phone'), false, 245, 155);
    if (this.planAtRest()) this.button('Workout', 309, () => this.show('planControls'), false, 80, 150);
    if (!['paused', 'finished'].includes(this.session.phase)) this.button('Background', outdoor ? 253 : 309, () => {
      this.backgroundMessage = ''; this.show('background');
    }, false, this.planAtRest() ? 245 : 78, this.planAtRest() ? 155 : 324);
    this.button('Display', outdoor ? 309 : 371, () => this.openDisplay(), false, 90, 140);
    this.button('Back', outdoor ? 309 : 371, () => this.show('menu'), false, 245, 145);
  },
  pitchControls() {
    const s = this.session;
    this.text('PITCH / ROUTE', 48, 24, C.cyan);
    [['autoPitchFinish', 'Pitch finish'], ['leadFalls', 'Lead falls']].forEach(([key, label], i) => {
      this.button(`${label}: ${(s[key] === undefined ? s.auto : s[key]) ? 'On' : 'Off'}`, 105 + i * 62, () => {
        s[key] = !(s[key] === undefined ? s.auto : s[key]); this.resetDetector(); this.persist(); this.render();
      });
    });
    this.button('Next pitch', 229, () => this.continuePitch());
    const guide = guideState(s, s.current || null);
    this.button('Switch route', 291, () => this.requestRouteStart(true), false, guide && guide.total > 1 ? 80 : 78, guide && guide.total > 1 ? 150 : 324, guide && guide.total > 1 ? 22 : 24);
    if (guide && guide.total > 1) this.button('Guide', 291, () => this.openGuide('pitchControls', s.current || null), false, 245, 155);
    this.button('Back', 365, () => this.show('controls'), false, 140, 200);
  },
  toggleAutoLock() {
    this.session.autoLock = !this.session.autoLock;
    this.lastInteraction = Date.now();
    this.persist(); this.render();
  },
  outdoorControls() {
    const s = this.session;
    this.text('CLIMBING CONTROLS', 48, 23, C.cyan);
    this.button('More controls', 105, () => this.show('outdoorMore'));
    this.button(`Nutrition: ${s.nutritionMinutes ? s.nutritionMinutes + ' min' : 'Off'}`, 167, () => this.editNutrition());
    this.button(`Auto lock: ${s.autoLock ? '10s' : 'Off'}`, 229, () => this.toggleAutoLock());
    this.button('Back', 365, () => this.show('outdoor'), false, 140, 200);
  },
  outdoor() {
    this.text('CLIMBING', 42, 24, C.cyan);
    this.button(this.nextPitch ? 'New route' : 'Next pitch', 141, () => {
      if (!this.session.attempts.length) { this.nextPitch = false; this.show('live'); return; }
      this.belay = null;
      this.nextPitch = !this.nextPitch;
      if (this.nextPitch) {
        const pitch = nextRoutePitch(this.session);
        if (pitch) Object.assign(this.session, pitch);
        this.pitchPrefill = pitch;
      } else { this.session.selectedRoute = null; this.pitchPrefill = null; }
      this.detector = {};
      this.persist(); this.show('live');
    });
    this.button('GPS / nearby routes', 197, () => this.show('gps'));
    this.button('Climbing controls', 253, () => this.show('outdoorControls'));
    this.button('Back', 309, () => this.show('live'), false, 140, 200);
  },
  syncGps() {
    const s = this.session;
    const active = this.gpsEnabled && this.foreground() && this.alive && s && ['Outdoor', 'Boulder'].includes(s.mode) &&
      !['paused', 'finished'].includes(s.phase);
    if (!active) {
      this.stopGps();
      this.gpsStatus = this.gpsEnabled && s && s.phase === 'paused' ? 'GPS paused' : 'GPS off';
      return;
    }
    if (this.gpsRunning) return;
    try {
      if (!this.geolocation) this.geolocation = new Geolocation();
      const token = {};
      this.gpsToken = token;
      this.gpsListener = () => { if (this.gpsToken === token) this.receiveFix(); };
      this.gpsRunning = true;
      this.gpsStatus = 'Finding satellites…';
      this.geolocation.onChange(this.gpsListener);
      this.geolocation.start();
    } catch (_) {
      this.stopGps();
      this.gpsStatus = 'GPS unavailable · retry';
    }
  },
  stopGps() {
    this.distanceState = null;
    this.wallState = {};
    this.gpsToken = null;
    this.position = null;
    this.fixAt = null;
    if (!this.gpsRunning) return;
    this.gpsRunning = false;
    try { this.geolocation.offChange(this.gpsListener); } catch (_) {}
    try { this.geolocation.stop(); } catch (_) {}
  },
  receiveFix() {
    if (!this.foreground() || !this.gpsRunning || !this.alive || !this.session ||
        !['Outdoor', 'Boulder'].includes(this.session.mode) || ['paused', 'finished'].includes(this.session.phase)) return;
    try {
      if (this.geolocation.getStatus() !== 'A') throw new Error('No fix');
      const point = { lat: this.geolocation.getLatitude({ format: 'DD' }), lon: this.geolocation.getLongitude({ format: 'DD' }) };
      if (!validFix(point)) throw new Error('Invalid fix');
      if (!wallFix(this.wallState || (this.wallState = {}), this.session, point, Date.now())) throw new Error('GPS unavailable');
      this.position = point;
      this.fixAt = Date.now();
      this.gpsStatus = 'Live GPS fix';
    } catch (_) {
      this.position = null;
      this.fixAt = null;
      this.gpsStatus = 'Waiting for GPS fix';
    }
    if (this.view === 'gps') this.updateGps();
  },
  liveFix() {
    if (!this.gpsRunning || !this.session || !['Outdoor', 'Boulder'].includes(this.session.mode) ||
        ['paused', 'finished'].includes(this.session.phase)) {
      this.position = null;
      return null;
    }
    try {
      if (this.geolocation.getStatus() !== 'A' || !freshFix(this.position, this.fixAt, Date.now())) {
        if (this.position) this.gpsStatus = 'GPS fix lost / stale';
        this.position = null;
      }
    } catch (_) { this.position = null; this.gpsStatus = 'GPS unavailable'; }
    return this.position;
  },
  gpsView() {
    this.syncGps();
    let mode;
    if (this.gpsEnabled && this.gpsRunning) {
      try { mode = this.geolocation.getSetting().mode; } catch (_) { /* Older firmware. */ }
    }
    const setting = Number.isInteger(mode) && ['Accuracy', 'Auto', 'Balance', 'Power saving', 'Super saving', 'Custom'][mode];
    const title = this.session.mode === 'Boulder' ? 'BOULDER GPS' : 'CLIMBING GPS';
    this.text(setting ? 'Watch GPS · ' + setting : title, 47, setting ? 20 : 24, C.cyan);
    this.text('', 91, 20, C.muted, 'gpsStatus');
    const retry = !this.gpsRunning;
    if (retry) this.button('Retry GPS', 201, () => { this.gpsEnabled = true; this.syncGps(); }, false, 80, 150);
    const boulder = this.session.mode === 'Boulder';
    if (boulder && this.session.selectedProblem && this.session.phase === 'rest') {
      this.button('Clear problem', 201, () => {
        if (this.session.phase !== 'rest') return;
        delete this.session.selectedProblem;
        this.session.grade = null;
        this.setup.grade = null;
        this.persist(); this.render();
      }, false, 245, 155, 18);
    } else this.button(boulder ? 'Problems' : 'Routes', 201, () => boulder ? this.openPlaces('sectors') : this.openBook(), false,
      retry ? 245 : 140, retry ? 155 : 200);
    this.button('Nearby', 277, () => { this.nearbyPage = 0; this.show('nearby'); }, false, 78, 324);
    this.button('Back', 353, () => this.back(), false, 140, 200);
    this.updateGps();
  },
  updateGps() {
    if (this.dynamic.gpsStatus) this.dynamic.gpsStatus.setProperty(ui.prop.TEXT, this.gpsStatus);
  },
  nearbyView() {
    const boulder = this.session.mode === 'Boulder';
    this.text(boulder ? 'NEARBY PROBLEMS' : 'NEARBY ROUTES', 48, 22, C.cyan);
    const point = this.liveFix();
    this.text(point ? this.routeNotice || 'Within 150 m · nearest first' : this.gpsStatus, 88, 18, C.muted, 'nearbyStatus');
    [0, 1, 2].forEach(i => {
      this.button('—', 132 + i * 60, () => {
        const route = (this.nearbyDisplayed || [])[i];
        if (route) this.chooseRoute(route);
      });
      this.dynamic[`nearby${i}`] = this.widgets[this.widgets.length - 1];
    });
    this.button('More', 315, () => { this.nearbyPage = (this.nearbyPage || 0) + 1; this.updateNearby(); });
    if (boulder) this.button('Problems', 375, () => this.openPlaces('sectors'), false, 100, 175);
    else this.button(this.loadingRoutes ? 'Loading…' : 'Load / refresh', 375, () => this.loadRoutes(), false, 100, 175);
    this.button('Back', 375, () => this.show('gps'), false, 290, 100);
    this.updateNearby();
  },
  updateNearby() {
    const point = this.liveFix();
    const boulder = this.session.mode === 'Boulder';
    const center = point && `${point.lat.toFixed(3)},${point.lon.toFixed(3)}`;
    if (point && this.nearbyLookup?.center !== center) {
      let saved = [];
      try { saved = nearbySectors(point); } catch (_) {}
      const lookup = this.nearbyLookup = { center, saved, online: [], notice: 'Checking catalogue…' };
      this.startNearbyOnline(lookup, point);
    }
    const lookup = this.nearbyLookup;
    const routes = nearbyRoutes(mergedRouteMatches(
      [this.routeChoices, lookup?.saved, lookup?.online], point, this.session.mode), point, Infinity);
    if ((this.nearbyPage || 0) * 3 >= routes.length) this.nearbyPage = 0;
    const page = this.nearbyPage || 0;
    this.nearbyDisplayed = routes.slice(page * 3, page * 3 + 3);
    const status = !point ? this.gpsStatus : this.routeNotice || lookup?.notice ||
      (routes.length ? 'Within 150 m · nearest first' : boulder ? 'No nearby problems' : 'No nearby routes');
    if (this.dynamic.nearbyStatus) this.dynamic.nearbyStatus.setProperty(ui.prop.TEXT, status);
    [0, 1, 2].forEach(i => {
      const route = routes[page * 3 + i];
      if (this.dynamic[`nearby${i}`]) this.dynamic[`nearby${i}`].setProperty(ui.prop.TEXT,
        route ? `${route.name.slice(0, 18)} · ${route.metres} m` : '—');
    });
  },
  async startNearbyOnline(lookup, point) {
    const session = this.session;
    const boulder = session.mode === 'Boulder';
    try {
      const reply = await this.request({
        method: boulder ? 'climbProblems' : 'findRoutes', center: { lat: point.lat, lon: point.lon }
      }, { timeout: 30000 });
      const rows = boulder ? reply?.problems : reply?.routes;
      if (!Array.isArray(rows)) throw Error('Invalid catalogue response');
      lookup.online = rows;
      lookup.notice = '';
    } catch (_) {
      lookup.notice = 'Catalogue offline';
    }
    if (this.alive && this.session === session && this.view === 'nearby' && this.nearbyLookup === lookup) this.updateNearby();
  },
  loadRoutes() {
    if (this.loadingRoutes || !this.liveFix()) {
      this.routeNotice = 'Live GPS fix required';
      this.render(); return;
    }
    const session = this.session;
    this.loadingRoutes = true;
    this.routeNotice = '';
    this.render();
    return this.request({ method: 'climbRoutes' }, { timeout: 8000 }).then(reply => {
      if (!this.alive || this.session !== session) return;
      if (!reply || !Array.isArray(reply.routes)) throw new Error('Invalid routes');
      this.routeChoices = reply.routes.filter(usableRoute).slice(0, 30);
      this.routeNotice = this.routeChoices.length ? '' : 'No named routes on phone';
      this.nearbyPage = 0;
    }).catch(() => { if (this.session === session) this.routeNotice = 'Offline · load again to retry'; }).finally(() => {
      if (this.session !== session) return;
      this.loadingRoutes = false;
      if (this.alive && this.view === 'nearby') this.render();
    });
  },
  chooseRoute(route, manual = false) {
    if (!this.session || !['Outdoor', 'Boulder'].includes(this.session.mode) || this.session.phase !== 'rest') {
      this.routeNotice = 'Rest before choosing a route';
      this.render(); return;
    }
    const boulder = this.session.mode === 'Boulder';
    if (!(boulder ? usableProblem(route) : usableRoute(route))) {
      this.routeNotice = 'Invalid route';
      this.render(); return;
    }
    if (!manual && !nearbyRoutes([route], this.liveFix()).length) {
      this.routeNotice = 'Route needs a live nearby fix';
      this.render(); return;
    }
    const selected = { name: route.name.trim().slice(0, 120), point: { ...route.point },
      pitches: route.pitches.map(({ discipline, system, grade }) => ({ discipline, system, grade })) };
    if (boulder) {
      const { system, grade } = selected.pitches[0];
      Object.assign(this.session, { selectedProblem: { name: selected.name, system, grade }, system, grade });
      this.setup = { ...this.setup, mode: 'Boulder', discipline: 'boulder', system, grade };
      this.persist(); this.show('live'); return;
    }
    this.belay = null;
    this.session.selectedRoute = { route: selected, routeIndex: null };
    const first = nextRoutePitch(this.session);
    Object.assign(this.session, first);
    this.setup = { mode: 'Outdoor', ...first };
    this.nextPitch = false;
    this.detector = {};
    this.persist(); this.show('live');
  },
  attachRoute(attempt, linked) {
    const selected = this.session.selectedRoute;
    if (!selected) return;
    if (selected.routeIndex !== null && (!linked || selected.routeIndex !== attempt.routeIndex)) {
      this.session.selectedRoute = null;
      return;
    }
    selected.routeIndex = attempt.routeIndex;
    attempt.routeName = selected.route.name;
  },
  hasHistorySpace() {
    if (this.recoveryFailed) return false;
    const index = loadIndex(null);
    this.capacityFull = Array.isArray(index) && index.length >= historyLimit;
    if (!this.capacityFull && Array.isArray(index) && index.every(item => item && /^\d+$/.test(item.id))) return true;
    this.show('capacity');
    return false;
  },
  saveFinished() {
    const s = this.session;
    if (!s || s.phase !== 'finished') return;
    try {
      saveHistory(s);
      saveCurrent(null);
    } catch (_) {
      try { saveCurrent(s); } catch (_) {}
      this.show('saveRetry');
      return;
    }
    this.saved = s; this.session = null; this.resetSessionState(); this.show('summary');
    this.detector = {};
    this.syncSaved(s);
  },
  finishView() {
    this.text('FINISH SESSION?', 80, 28, C.cyan);
    this.button('Save & finish', 154, () => {
      this.closePhone(); this.stopVoice();
      if (this.session.mode === 'Hangboard') { this.finishHang(); return; }
      const now = Date.now();
      if (this.session.phase === 'paused') resumeSession(this.session, now);
      if (this.session.phase === 'climb') finishAttempt(this.session, now);
      finishSession(this.session, now);
      for (const a of this.session.attempts) delete a.leadEstimates;
      this.saveFinished();
    }, true);
    this.button('Keep tracking', 222, () => this.show('live'));
    if (this.session.mode !== 'Hangboard') {
      this.button('Discard session', 306, () => {
        this.discardError = false;
        this.show('discardSession');
      });
    }
  },
  discardSessionView() {
    const session = this.session;
    this.text('DISCARD SESSION?', 73, 26, C.coral);
    this.text(this.discardError ? 'Could not discard · retry' : 'Lose all climbs in session', 127, 21);
    this.text('This cannot be undone', 163, 18, C.muted);
    this.button('Keep tracking', 306, () => this.show('live'), true, 78, 324, 24, true);
    this.button('Discard session', 222, () => {
      if (!session || session !== this.session || session.phase === 'finished') return;
      try {
        const current = loadCurrent();
        if (current && current.startedAt !== session.startedAt) throw Error('Recording changed');
        saveCurrent(null);
        if (storage.getItem('current') || loadCurrent()) throw Error('Recording still present');
      } catch (_) {
        this.discardError = true;
        this.render();
        return;
      }
      this.stopVoice();
      this.session = null;
      this.setup = null;
      this.dirty = false;
      this.resetSessionState();
      this.show('home');
    });
  },
  editingSession() { return this.saved || this.session; },
  readPitchGradesSession() { return this.saved ? loadSaved(String(this.saved.startedAt)) : loadCurrent(); },
  openEdit(index, returnView) {
    this.editIndex = index;
    this.resultChosen = false;
    this.editReturn = returnView;
    this.undo = JSON.parse(JSON.stringify(this.editingSession().attempts[index]));
    this.show('edit');
  },
  openProblems() {
    const attempt = this.attempt();
    const center = this.gpsEnabled && validFix(attempt.point) ? { lat: attempt.point.lat, lon: attempt.point.lon } : null;
    let names = [];
    try { if (center) names = nearbySectorNames(center); } catch (_) {}
    const saved = center ? this.startRouteMatches(center, names) : [];
    const state = { attempt, session: this.session, center, saved, rows: saved,
      level: 'list', filter: '', page: 0, status: '' };
    this.problemPicker = state;
    this.show('problems');
    if (center && this.suggestOnline) this.searchProblems(state);
  },
  currentProblemPicker(state) {
    return this.alive && !this.focusLost && this.view === 'problems' && this.problemPicker === state &&
      this.session === state.session && this.session.phase === 'rest' && this.attempt() === state.attempt;
  },
  async searchProblems(state, name) {
    if (!this.currentProblemPicker(state) || (!name && !(state.center && this.gpsEnabled && this.suggestOnline))) return;
    const token = {};
    state.request = token;
    state.status = 'Checking catalogue…';
    state.page = 0;
    state.rows = name ? [] : state.saved;
    this.render();
    try {
      const query = name ? { name } : { center: state.center };
      const result = await this.request({ method: 'climbProblems', ...query }, { timeout: 30000 });
      if (!this.currentProblemPicker(state) || state.request !== token || (!name && (!this.gpsEnabled || !this.suggestOnline))) return;
      const hits = result.problems.filter(usableProblem).slice(0, 10);
      state.rows = name ? hits : [...state.saved, ...hits.filter(hit => !state.saved.some(row =>
        routeKey(row) === routeKey(hit) && routeSignature(row) === routeSignature(hit)))];
      state.status = state.rows.length ? '' : 'No matching problems';
    } catch (_) {
      if (!this.currentProblemPicker(state) || state.request !== token) return;
      state.status = 'Catalogue offline · use grade';
    }
    state.request = null;
    this.render();
  },
  problemView() {
    const state = this.problemPicker;
    if (!state || !this.currentProblemPicker(state)) return;
    const button = (name, y, action, ...args) => this.button(name, y, () => {
      if (this.currentProblemPicker(state)) action();
    }, ...args);
    if (state.level !== 'list') {
      this.text('PROBLEM NAME', 40, 24);
      const typed = state.filter.slice(-22);
      this.text(state.filter.trim().length < 3 ? typed + ' · Min 3 characters' : typed, 82, 18);
      this.nameKeys(state, button, () => {
        const name = state.filter.trim();
        if (name.length < 3) return;
        state.level = 'list';
        state.search = name.slice(0, 24);
        this.searchProblems(state, name);
      }, 60);
      return;
    }
    this.text('PROBLEMS', 32, 24, C.cyan);
    const hint = state.center ? 'Near this climb' : 'Search or choose a saved problem';
    this.text(state.status || state.search || hint, 66, 16);
    const start = state.page * 2;
    state.rows.slice(start, start + 2).forEach((row, i) => {
      button(row.name.slice(0, 23), 92 + i * 80, () => {
        if (!state.rows.includes(row)) return;
        const a = state.attempt;
        a.routeName = row.name; a.system = row.pitches[0].system; a.grade = row.pitches[0].grade;
        this.persist(true); this.show('edit');
      });
      this.text([row.pitches[0].grade, row.area].filter(Boolean).join(' · ').slice(0, 32), 144 + i * 80, 16);
    });
    if (state.center) {
      button(this.suggestOnline ? 'Online: On' : 'Online: Off', 254, () => {
        this.suggestOnline = !this.suggestOnline;
        state.filter = ''; state.search = ''; state.page = 0; state.request = null; state.rows = state.saved; state.status = '';
        if (this.suggestOnline) this.searchProblems(state);
        else this.render();
      }, false, 78, 160);
      this.text('Shares approximate starts this session', 305, 14);
    }
    if (state.rows.length > 2) button('More', 254, () => {
      state.page = (state.page + 1) % Math.ceil(state.rows.length / 2); this.render();
    }, false, 245, 150);
    button('Search name', 330, () => {
      state.level = 'groups'; state.request = null; state.status = ''; this.render();
    }, false, 76, 168, 20);
    button('Saved', 330, () => this.openPlaces('sectors'), false, 250, 150);
    button('Grade / result', 388, () => this.show('edit'), true, 124, 232);
  },
  attempt() { return this.editingSession().attempts[this.editIndex]; },
  setRope(discipline) {
    const a = this.attempt();
    if (a.discipline === discipline) return;
    a.discipline = discipline;
    if (a.guidePitches) a.guidePitches.forEach(pitch => { pitch.discipline = discipline; });
    if (discipline === 'top-rope' && a.fallEvents?.length) {
      a.leadEstimates = a.fallEvents;
      if (a.falls === a.fallEvents.length) a.falls = 0;
      if (a.maxFallM === Math.max(...a.fallEvents.map(row => row[1]))) a.maxFallM = null;
      delete a.fallEvents;
    } else if (discipline === 'lead' && a.leadEstimates?.length) {
      a.fallEvents = a.leadEstimates;
      if (!a.falls) a.falls = a.fallEvents.length;
      if (a.maxFallM == null) a.maxFallM = Math.max(...a.fallEvents.map(row => row[1]));
      delete a.leadEstimates;
    }
    this.persist(true); this.render();
  },
  editView() {
    const a = this.attempt(), s = this.editingSession();
    const boulder = s.mode === 'Boulder';
    if (!boulder && !(s.mode === 'Outdoor' && recordingDisciplines.Outdoor.includes(a.discipline))) {
      this.detailsView(); return;
    }
    this.text('REVIEW CLIMB', 42, 24, C.cyan);
    if (boulder) this.text(`Attempt ${this.editIndex + 1} · ${clock(a.duration)}`, 105, 22, C.muted);
    else {
      this.button('Lead', 96, () => this.setRope('lead'), a.discipline === 'lead', 78, 155);
      this.button('Top rope', 96, () => this.setRope('top-rope'), a.discipline === 'top-rope', 247, 155);
    }
    const name = Array.from(a.routeName || '');
    const label = [name.length > 14 ? name.slice(0, 13).join('') + '…' : a.routeName, a.grade].filter(Boolean).join(' · ');
    this.button(boulder ? 'Choose problem' : 'Choose route', 165, () => this.show('routeDetails'));
    this.button(a.style === 'Attempt' && !this.resultChosen ? 'Result' : a.style, 233, () => this.show('style'), false, 78, 155);
    this.button('More', 233, () => this.show('details'), false, 247, 155);
    this.button('Done', 308, () => {
      a.unreviewed = false;
      delete a.leadEstimates;
      if (!this.saved && !boulder && !s.current && a === s.attempts[s.attempts.length - 1]) s.discipline = a.discipline;
      this.persist(true); this.back();
    }, true, 78, 324, 24, true);
    this.text(label || 'Name and grade optional', 374, label.length > 18 ? 15 : 17, C.muted);
  },
  routeDetails() {
    const a = this.attempt(), s = this.editingSession();
    const boulder = s.mode === 'Boulder';
    this.text(boulder ? 'PROBLEM DETAILS' : 'ROUTE DETAILS', 48, 24, C.cyan);
    if (!this.saved && s.phase === 'rest') {
      this.button(boulder ? 'Find problem' : 'Find route', 111, () => {
        if (boulder) this.openProblems();
        else this.openBook({ returnTo: 'edit' });
      });
    } else this.text(this.saved ? 'Saved climb' : 'Search available at rest', 116, 19, C.muted);
    if (a.guidePitches?.length) {
      this.button('Pitch grades', 179, () => { this.field = 3; this.show('fields'); this.openPitchGrades(); });
    } else this.button('Enter grade', 179, () => {
      const system = a.system || systemsByDiscipline[a.discipline][0];
      this.gradeDraft = { mode: s.mode, discipline: a.discipline, system, grade: a.grade };
      if (!a.grade) this.defaultGrade(this.gradeDraft);
      this.show('grade');
    });
    if (a.routeName || (a.grade && !a.guidePitches)) this.button(a.guidePitches ? 'Clear name' : 'Clear selection', 247, () => {
      delete a.routeName;
      if (!a.guidePitches) a.grade = null;
      this.persist(true); this.show('edit');
    });
    this.button('Back', 327, () => this.show('edit'), false, 140, 200);
  },
  gradeView() {
    const draft = this.gradeDraft;
    this.text('ENTER GRADE', 44, 24, C.cyan);
    this.button(draft.system, 103, () => {
      draft.system = cycle(systemsByDiscipline[draft.discipline], draft.system);
      this.defaultGrade(draft); this.render();
    });
    this.gradeControls(draft, 175);
    this.button('Use grade', 252, () => {
      const a = this.attempt();
      Object.assign(a, { system: draft.system, grade: draft.grade });
      this.persist(true); this.show('edit');
    }, true);
    this.button('Back', 325, () => this.back(), false, 140, 200);
  },
  detailsView() {
    const a = this.attempt();
    const outdoor = this.editingSession().mode === 'Outdoor';
    const legacy = this.view === 'edit';
    const heading = `${outdoor ? 'ROUTE ' + a.routeIndex : 'CLIMB ' + (this.editIndex + 1)} · ${clock(a.duration)}`;
    this.text(heading, a.routeName ? 22 : 40, a.routeName ? 20 : 26, C.cyan);
    if (a.routeName) {
      const chars = Array.from(a.routeName);
      this.text(chars.length > 18 ? chars.slice(0, 17).join('') + '…' : a.routeName, 58, 18, C.cyan);
    }
    if (legacy) {
      this.gradeControls(a, 91);
      this.button(a.style, 158, () => this.show('style'));
    } else this.text([a.grade, a.style].filter(Boolean).join(' · '), 140, 22, C.muted);
    this.button(a.discipline === 'boulder' ? 'Height / falls' : 'Height / falls / pitches', 218, () => { this.field = 0; this.show('fields'); });
    const s = this.session;
    const guide = !this.saved && s && s.mode === 'Outdoor' && s.phase === 'rest' && a === s.attempts[s.attempts.length - 1] ? guideState(s, a) : null;
    this.button('Undo edits', 278, () => {
      this.editingSession().attempts[this.editIndex] = JSON.parse(JSON.stringify(this.undo));
      this.resultChosen = false;
      this.persist(true); this.show('edit');
    }, false, guide && guide.total > 1 ? 80 : 78, guide && guide.total > 1 ? 150 : 324);
    if (guide && guide.total > 1) this.button('Guide', 278, () => this.openGuide('edit', this.attempt()), false, 245, 155);
    this.button(a.auto ? 'Not a climb' : 'Discard', 350, () => this.show('discard'), false, 80, 150);
    if (legacy) this.button('Done', 350, () => { a.unreviewed = false; this.persist(true); this.back(); }, true, 245, 155);
    else this.button('Back', 350, () => this.show('edit'), false, 245, 155);
  },
  styleView() {
    this.text('RESULT', 42, 24, C.cyan);
    styles.forEach((style, i) => this.button(style, 93 + i * 54, () => {
      this.resultChosen = true;
      updateAttempt(this.editingSession(), this.editIndex, { style, unreviewed: false }); this.persist(true); this.show('edit');
    }, this.attempt().style === style));
    this.button('Back', 375, () => this.show('edit'), false, 140, 200);
  },
  fieldsView() {
    const a = this.attempt();
    const fields = a.discipline === 'boulder' ? [['ascentM', 'Height (m)', 1], ['falls', 'Falls', 1]] :
      [['ascentM', 'Height (m)', 1], ['falls', 'Falls', 1], ['maxFallM', 'Max fall (m)', 1], ['pitchCount', 'Linked pitches', 1]];
    const [key, label, step] = fields[this.field % fields.length];
    this.text('CLIMB DETAILS', 55, 24, C.cyan);
    this.button(label, 120, () => { this.field = (this.field + 1) % fields.length; this.render(); });
    this.text(Number.isFinite(a[key]) ? String(Math.round(a[key])) : '—', 190, 46);
    [-1, 1].forEach((delta, i) => this.button(delta < 0 ? '−' : '+', 258, () => {
      const value = Math.max(key === 'pitchCount' ? 1 : 0, (Number.isFinite(a[key]) ? Math.round(a[key]) : 0) + delta * step);
      if (key === 'pitchCount' && value !== a[key]) delete a.guidePitches;
      a[key] = value;
      this.persist(true); this.render();
    }, false, 96 + i * 160, 128));
    const pitchGrades = key === 'pitchCount' && this.editingSession().mode === 'Outdoor' && Number.isInteger(a.pitchCount) && a.pitchCount >= 2 && a.pitchCount <= maxRoutePitches;
    if (pitchGrades) this.button('Pitch grades', 335, () => this.openPitchGrades(), false, 80, 155, 20);
    this.button('Back', 335, () => this.show('edit'), false, pitchGrades ? 245 : 78, pitchGrades ? 155 : 324);
  },
  discardView() {
    this.text('DISCARD CLIMB?', 110, 28, C.coral);
    this.button('Discard', 215, () => {
      const session = this.editingSession();
      const guide = session.selectedRoute;
      removeAttempt(session, this.editIndex);
      if (session === this.session && guide && !session.selectedRoute) {
        this.nextPitch = false;
        this.pitchPrefill = null;
        this.setup.grade = session.grade;
      }
      this.persist(true); this.show(this.editReturn);
    });
    this.button('Keep climb', 285, () => this.show('edit'), true);
  },
  historyView() {
    const stored = loadIndex(null);
    const unavailable = !Array.isArray(stored);
    const index = unavailable ? [] : stored.filter(entry => entry && typeof entry === 'object');
    const damaged = unavailable || index.length !== stored.length;
    this.text('LOGBOOK', 48, 28, C.cyan);
    this.text(unavailable ? 'Saved index unavailable' : damaged ? 'Some logs are unreadable' : this.historyNotice || '', 84, 17, C.muted);
    if (!index.length) this.text(damaged ? 'Saved logs unavailable' : 'Your climbs start here', 175, 26, C.muted);
    const start = (this.historyPage || 0) * 3;
    index.slice(start, start + 3).forEach((entry, i) => {
      const date = new Date(Number(entry.id));
      const label = entry.mountain ? 'Mountain' : ['Indoor', 'Outdoor'].includes(entry.mode) ? 'Climbing' : entry.mode;
      this.button(`${date.getMonth() + 1}/${date.getDate()} · ${label}${entry.mode === 'Hangboard' || entry.mountain ? '' : ' · ' + entry.count}`, 116 + i * 65, () => {
        this.openSavedHistory(entry);
      });
    });
    if (index.length > 3) this.button('More sessions', 318, () => { this.historyPage = ((this.historyPage || 0) + 1) % Math.ceil(index.length / 3); this.render(); }, false, 65, 210, 20);
    this.button('Load', 318, () => this.openHistoryLoad(), false, index.length > 3 ? 290 : 140, index.length > 3 ? 120 : 200, 22);
    this.button('Back', 384, () => this.show(this.session ? 'live' : 'home'), false, 140, 200);
  },
  summary() {
    if (this.saved.mode === 'Hangboard') { this.hangSummary(); return; }
    const totals = getTotals(this.saved, this.saved.finishedAt);
    this.text(this.saved.mountain ? 'MOUNTAIN' : ['Indoor', 'Outdoor'].includes(this.saved.mode) ? 'CLIMBING' : this.saved.mode.toUpperCase(), 24, 22, C.cyan);
    this.savedDuration(clock(totals.totalDuration), 64, 40);
    if (this.saved.mode === 'Outdoor' && this.saved.mountain && !this.saved.attempts.length) {
      const trip = phaseSections(this.saved)[0];
      const metres = value => Number.isFinite(value) ? `${Math.round(value)} m` : '—';
      this.text(`${this.saved.distance3D === true ? 'Trip distance' : 'GPS'} ${metres(trip.distanceM)}`, 120, 22);
      this.text(`Gain ${metres(trip.gainM)} · Loss ${metres(trip.lossM)}`, 156, 22);
      this.text(this.saved.distance3D === true ? '3D travel in Stats' : 'Measured trip', 192, 16, C.muted);
    } else {
      this.text(this.saved.mode !== 'Outdoor' ? countLabel(this.saved.attempts.length, 'climb') : `${countLabel(totals.routes, 'route')} · ${countLabel(totals.pitches, 'pitch', 'pitches')}`, 120, 22);
      this.text(`${countLabel(totals.sends, 'send')} · ${ascentText(totals, this.saved.attempts.length)} m`, 156, 22);
      const hardest = Object.keys(totals.hardest).map(system => `${totals.hardest[system]} ${system}`).join(' · ');
      this.text(hardest ? `Best ${hardest}` : 'No sent grade yet', 192, 16, C.muted);
    }
    this.text(this.saved.syncedAt ? 'Synced' : 'Saved on watch', 222, 15, C.cyan, 'sync');
    this.savedActions();
  },
  savedActions() {
    const s = this.saved;
    const rated = Number.isInteger(s.rpe) && s.rpe >= 0 && s.rpe <= 10;
    this.button(rated ? `RPE ${s.rpe}` :  'Rate', 280, () => { if (this.saved === s) this.openRating(); }, false, 78, 324, 22);
    if (s.mode === 'Hangboard') this.button('Sync', 342, () => this.syncSaved(s), true, 80, 155);
    else this.button(s.mode === 'Indoor' ? 'Climbs & edits' : 'Climbs', 342, () => { this.routePage = 0; this.show('routes'); }, true, 78, 324, 18);
    if (s.mode !== 'Hangboard') this.button('Sync', 404, () => this.syncSaved(s), false, 140, 90, 20);
    this.button('Back', 404, () => this.back(), false, s.mode === 'Hangboard' ? 180 : 250, s.mode === 'Hangboard' ? 120 : 90, 20);
  },
  openRating() {
    const s = this.saved;
    if (!s || !this.alive || !this.foreground() || this.view !== 'summary') return;
    const valid = Number.isInteger(s.rpe) && s.rpe >= 0 && s.rpe <= 10;
    this.ratingDraft = { owner: s, value: valid ? s.rpe : null, original: s.rpe,
      startedAt: s.startedAt, finishedAt: s.finishedAt, mode: s.mode,
      had: Object.prototype.hasOwnProperty.call(s, 'rpe'), clear: false, notice: '' };
    this.show('rating');
  },
  ratingView() {
    const d = this.ratingDraft;
    if (!d || this.saved !== d.owner) { this.show(this.saved ? 'summary' : 'history'); return; }
    this.text(d.clear ? 'CLEAR RATING?' : 'PERCEIVED EFFORT', 38, 24, C.cyan);
    this.text(d.notice || (d.clear ? `Remove RPE ${d.original} from this log` : '0 = no effort · 10 = maximal'), 86, 16, d.notice ? C.coral : C.muted);
    if (d.clear) {
      this.button('Clear rating', 215, () => this.saveRating(null), false);
      this.button('Keep rating', 286, () => { d.clear = false; d.notice = ''; this.render(); }, true);
    } else {
      this.text(d.value === null ? '—' : String(d.value), 125, 46);
      const labels = ['No effort', 'Very easy', 'Easy', 'Moderate', 'Somewhat hard', 'Hard', 'Hard', 'Very hard', 'Very hard', 'Near maximal', 'Maximal'];
      this.text(d.value === null ? 'Choose a rating' : labels[d.value], 190, 20, C.muted);
      [-1, 1].forEach((delta, i) => this.button(delta < 0 ? '−' : '+', 230, () => {
        d.value = d.value === null ? Math.max(0, delta) : Math.max(0, Math.min(10, d.value + delta)); d.notice = ''; this.render();
      }, false, i ? 260 : 90, 130));
      this.button('Save rating', 294, () => {
        if (d.value === null) { d.notice = 'Choose 0–10 first'; this.render(); }
        else this.saveRating(d.value);
      }, true);
      if (d.had) this.button('Clear', 356, () => { d.clear = true; d.notice = ''; this.render(); }, false, 80, 155);
    }
    this.button('Back', 356, () => this.back(), false, !d.clear && d.had ? 245 : 140, !d.clear && d.had ? 155 : 200);
  },
  saveRating(value) {
    const d = this.ratingDraft;
    if (!d || !this.alive || !this.foreground() || this.view !== 'rating' || this.saved !== d.owner ||
        d.owner.startedAt !== d.startedAt || d.owner.finishedAt !== d.finishedAt || d.owner.mode !== d.mode ||
        (value !== null && (!Number.isInteger(value) || value < 0 || value > 10))) return;
    const same = s => s && s.phase === 'finished' && s.startedAt === d.startedAt && s.finishedAt === d.finishedAt && s.mode === d.mode;
    const matches = s => value === null ? !Object.prototype.hasOwnProperty.call(s, 'rpe') : s.rpe === value;
    let stored;
    try {
      stored = loadSaved(String(d.startedAt));
      if (!same(stored)) { d.notice = 'Saved log unavailable · Back'; this.render(); return; }
      const had = Object.prototype.hasOwnProperty.call(stored, 'rpe');
      if ((had !== d.had || stored.rpe !== d.original) && !matches(stored)) { d.notice = 'Rating changed · reopen page'; this.render(); return; }
      if (!matches(stored)) {
        if (value === null) delete stored.rpe; else stored.rpe = value;
        delete stored.syncedAt;
        saveHistory(stored);
        const verified = loadSaved(String(stored.startedAt));
        if (!same(verified) || !matches(verified)) throw Error('Check saved log · retry or Back');
        stored = verified;
      }
    } catch (_) { d.notice = 'Check saved log · retry or Back'; this.render(); return; }
    const changed = d.had !== (value !== null) || d.original !== (value === null ? undefined : value);
    this.saved = stored; this.show('summary');
    if (!changed) return;
    if (this.syncing) {
      this.syncStatus(stored, 'Saved · tap Sync to share');
    } else this.syncSaved(stored);
  },
  syncSaved(session) {
    if (!session || this.syncing) return;
    const snapshot = JSON.stringify(session);
    this.syncing = true;
    this.syncStatus(session, 'Syncing…');
    return this.request({ method: 'saveClimb', session: JSON.parse(snapshot) }, { timeout: 8000 }).then(reply => {
      if (reply && reply.ok === false && ['full', 'verify'].includes(reply.reason)) {
        this.syncStatus(session, reply.reason === 'full' ? 'Phone full · free a slot' : 'Check phone · retry sync');
        return;
      }
      if (!reply || reply.ok !== true) throw new Error('Not saved');
      const stored = loadSaved(String(session.startedAt));
      if (!stored) {
        this.syncStatus(session, 'Local copy no longer saved');
        return;
      }
      if (JSON.stringify(session) !== snapshot || JSON.stringify(stored) !== snapshot) {
        this.syncStatus(session, 'Edited · sync again');
        return;
      }
      stored.syncedAt = Date.now();
      saveHistory(stored);
      session.syncedAt = stored.syncedAt;
      if (this.saved && JSON.stringify(this.saved) === snapshot) {
        this.saved.syncedAt = session.syncedAt;
        this.syncStatus(this.saved, 'Synced');
      } else this.syncStatus(session, 'Synced');
    }).catch(() => this.syncStatus(session, 'Offline · tap Sync to retry')).finally(() => { this.syncing = false; });
  },
  syncStatus(session, message) {
    // UI status stays out of the synchronized session payload.
    if (this.alive && this.saved === session && this.view === 'summary' && this.dynamic.sync) {
      this.dynamic.sync.setProperty(ui.prop.TEXT, message);
    }
  },
  routes() {
    const attempts = this.editingSession().attempts;
    const page = Math.max(0, Math.min(this.routePage || 0, Math.ceil(attempts.length / 3) - 1));
    this.routePage = page;
    this.text(this.editingSession().mode !== 'Outdoor' ? 'CLIMBS' : 'ROUTES / PITCHES', 47, 24, C.cyan);
    if (!attempts.length) this.text('No climbs yet', 165, 27, C.muted);
    attempts.slice(page * 3, page * 3 + 3).forEach((a, i) => {
      this.button(`${a.discipline === 'boulder' ? '#' : 'R'}${a.routeIndex}${a.routeName ? ' ' + a.routeName : ''} · ${a.grade || '—'} · ${a.unreviewed ? 'Review' : a.style}`, 112 + i * 64,
        () => this.openEdit(page * 3 + i, 'routes'));
    });
    if (attempts.length > 3) this.button('More climbs', 314, () => { this.routePage = (page + 1) % Math.ceil(attempts.length / 3); this.render(); });
    this.button('Back', 379, () => this.show(this.saved ? 'summary' : 'live'), false, 140, 200);
  },
  onDestroy() {
    this.cancelAreaFix();
    this.ratingDraft = null;
    this.closePitchGrades();
    this.closeHistoryLoad();
    this.closeBook();
    this.routePrompt = null;
    this.preparedRoute = null;
    this.closePlaces();
    this.stopInputs();
    if (this.buttonFocus) this.buttonFocus.reset();
    this.closeGuide();
    this.liveGuideLabel = '';
    this.pitchPrefill = null;
    this.alive = false;
    this.closePause(); this.breakExitId = null; this.breakExiting = false;
    this.freezeHang(Date.now());
    this.closePhone(); this.stopVoice();
    this.displayRequest = null;
    this.resetActivityAlerts();
    this.cancelSectors();
    this.closeData();
    if (!this.backgroundLeaving) this.cancelBackground();
    this.stopMotion();
    this.stopGps();
    clearInterval(this.timer);
    this.stopTrackingSensors();
    this.stopHeart();
    try { if (this.vibrator) this.vibrator.stop(); } catch (_) {}
    try { if (this.session) saveCurrent(this.session); } catch (_) {}
    try {
      display.resetPageBrightTime();
    } catch (_) {}
    try { display.resetDropWristScreenOff(); } catch (_) {}
    try { display.setWakeUpRelaunch({ relaunch: false }); } catch (_) {}
  }
});
}
