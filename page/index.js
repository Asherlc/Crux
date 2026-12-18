import * as ui from '@zos/ui';
import { HeartRate, Barometer, Vibrator, Geolocation, Accelerometer, Gyroscope } from '@zos/sensor';
import { motionSample, consumeMotion } from '../common/motion.js';
import { BasePage } from '@zeppos/zml/base-page';
import * as display from '@zos/display';
import { onKey, KEY_BACK, KEY_SELECT, KEY_EVENT_CLICK } from '@zos/interaction';
import { detect } from '../common/detection.js';
import { autoSample, validPlan, planProgress, applyPlan } from '../common/watch.js';
import { targets, validatePlan } from '../common/workouts.js';
import { validFix, nearbyRoutes, rangeTo } from '../common/outdoor.js';
import { freshFix, rememberFix, addPin, usableRoute, nextRoutePitch, countLabel } from '../common/watch-gps.js';
import { createSession, startAttempt, finishAttempt, finishSession, setPhase,
  pauseSession, resumeSession, recordSample, recordTrace, getTotals, updateAttempt, removeAttempt,
  modes, styles } from '../common/session.js';
import { grades, systemsByDiscipline } from '../common/grades.js';
import { loadCurrent, saveCurrent, loadIndex, loadSaved, saveHistory } from '../common/store.js';
import { hasNote, deleteNote, startNote } from '../common/notes.js';
import { startBackground, resumeBackground, stopBackground } from '../common/background.js';
import { exit } from '@zos/router';
import { mapViews } from '../common/map-view.js';

const C = { bg: 0x090d10, white: 0xf4f7fa, lime: 0xc5fa45, slate: 0x25323e, muted: 0x9aaaba, cyan: 0x72dce8, coral: 0xff887a };
function clock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
function cycle(list, value) { return list[(list.indexOf(value) + 1) % list.length]; }
function title(value) { return value.replace(/(^|[- ])\w/g, letter => letter.toUpperCase()); }

Page(BasePage({
  ...mapViews,
  build() {
    this.alive = true;
    this.detector = {};
    this.locked = false;
    this.gpsEnabled = false;
    this.position = null;
    this.gpsStatus = 'GPS off';
    this.targetPin = -1;
    this.widgets = [];
    this.dynamic = {};
    this.session = loadCurrent();
    this.recoverBackground();
    this.lastInteraction = Date.now();
    this.initializeNutrition();
    this.nextPitch = Boolean(this.session && this.session.nextPitch && this.session.attempts.length);
    this.view = this.session ? 'live' : 'home';
    this.setup = { mode: 'Indoor', discipline: 'lead', system: 'YDS', grade: '5.9' };
    if (this.session) this.setup = { mode: this.session.mode, discipline: this.session.discipline,
      system: this.session.system || systemsByDiscipline[this.session.discipline][0], grade: this.session.grade };
    if (!grades[this.setup.system].includes(this.setup.grade)) this.defaultGrade();
    this.advanceWorkout();
    this.hr = null;
    this.sensorNotice = '';
    try { this.vibrator = new Vibrator(); } catch (_) {}
    try {
      this.heart = new HeartRate();
      this.hrListener = () => this.sample({ heartRate: this.heart.getCurrent() });
    } catch (_) { this.sensorNotice = 'HR unavailable'; }
    try {
      this.barometer = new Barometer();
      this.altListener = () => this.altitudeChanged(this.barometer.getAltitude());
    } catch (_) { this.sensorNotice = 'Altitude: use manual'; }
    try { display.setWakeUpRelaunch({ relaunch: true }); } catch (_) {}
    onKey({ callback: (key, event) => this.handleKey(key, event) });
    this.timer = setInterval(() => this.tick(), 1000);
    this.render();
  },
  sample(sample) {
    if (!this.session || ['paused', 'finished'].includes(this.session.phase)) return;
    const now = Date.now();
    if (Number.isFinite(sample.heartRate) && sample.heartRate > 0) this.hrAt = now;
    if (Number.isFinite(sample.altitude)) this.altAt = now;
    if (Number.isFinite(sample.heartRate) && sample.heartRate > 0) this.hr = sample.heartRate;
    if (this.session && this.session.phase !== 'finished') {
      recordSample(this.session, sample);
      this.dirty = true;
    }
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
    if (this.backgroundRequest || !session || ['paused', 'finished'].includes(session.phase)) return;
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
    this.text('HR + altitude only', 110, 25);
    this.text('No motion or GPS', 153, 22, C.muted);
    this.text('Screen-off is best effort', 194, 21, C.muted);
    this.text('Reopen Crux to resume', 231, 21, C.muted);
    this.text((this.backgroundMessage || '').slice(0, 30), 270, 18, C.coral);
    this.button(this.backgroundRequest ? 'Starting…' : 'Start background', 310, () => this.confirmBackground(), true);
    this.button('Cancel', 375, () => this.show('controls'), false, 140, 200);
  },
  altitudeChanged(altitude) {
    this.sample({ altitude });
    if (!this.session || !Number.isFinite(altitude)) return;
    this.lastAltitude = altitude;
    const previousPhase = this.session.phase;
    autoSample(this.session, this.detector, Date.now(), altitude, detect, consumeMotion(this.motionWindow || {}, Date.now()));
    if (previousPhase !== this.session.phase) {
      if (this.session.phase === 'climb') this.stampAttemptPoint();
      this.persist();
      // Keep an open editor intact while hands-free tracking continues.
      if (this.view === 'live') this.render();
    }
  },
  stampAttemptPoint() {
    const s = this.session;
    const point = this.liveFix();
    if (s && s.current && ['Outdoor', 'Boulder'].includes(s.mode) && point) s.current.point = { ...point };
  },
  handleKey(key, event) {
    const now = Date.now();
    this.lastInteraction = now;
    if (this.locked) {
      if (event !== KEY_EVENT_CLICK) return true;
      if (key === KEY_BACK && this.lockKind !== 'auto') this.unlock();
      else if (key === KEY_BACK) { this.unlockArmedAt = now; this.updateLocked(); }
      else if (key === KEY_SELECT && Number.isFinite(this.unlockArmedAt) && now - this.unlockArmedAt <= 3000) this.unlock();
      return true;
    }
    if (event !== KEY_EVENT_CLICK) return false;
    if (key === KEY_SELECT && this.view === 'live') { this.toggleClimb(); return true; }
    if (key !== KEY_BACK) return false;
    if (this.view !== 'home' && this.view !== 'live') { this.back(); return true; }
    if (this.view === 'live' && this.session && this.session.mode === 'Outdoor') {
      const shortcut = this.session.backShortcut || 'Normal';
      if (shortcut === 'Climb') this.toggleClimb();
      else if (shortcut === 'GPS pin') this.saveGpsPin();
      else if (shortcut === 'Phase menu') this.show('outdoorPhases');
      else return false;
      return true;
    }
    return false;
  },
  unlock() {
    this.locked = false;
    this.unlockArmedAt = null;
    this.lastInteraction = Date.now();
    this.show('live');
  },
  lockWrist(kind) {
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
    const instruction = touchArmed ? 'Tap Confirm within 3s' : this.lockKind === 'auto' ? armed ? 'Now press SELECT' : 'BACK, then SELECT within 3s' : 'Press BACK to unlock';
    if (this.dynamic.unlock) this.dynamic.unlock.setProperty(ui.prop.TEXT, instruction);
    if (this.dynamic.lockNotice) this.dynamic.lockNotice.setProperty(ui.prop.TEXT, this.reminderText());
  },
  reminderText() { return Date.now() < (this.reminderUntil || 0) ? 'Time for food / water' : ''; },
  initializeNutrition() {
    if (!this.session || !this.session.nutritionMinutes) return;
    const interval = this.session.nutritionMinutes * 60000;
    this.session.nutritionLast = Math.floor(getTotals(this.session, Date.now()).totalDuration / interval);
    this.dirty = true;
  },
  checkSessionControls(now) {
    const s = this.session;
    if (!s || ['paused', 'finished'].includes(s.phase)) return;
    if (s.nutritionMinutes) {
      const ordinal = Math.floor(getTotals(s, now).totalDuration / (s.nutritionMinutes * 60000));
      if (ordinal > (s.nutritionLast || 0)) {
        s.nutritionLast = ordinal;
        this.persist();
        this.reminderUntil = now + 8000;
        try { if (this.vibrator) { this.vibrator.stop(); this.vibrator.start(); } } catch (_) {}
      }
    }
    if (s.autoLock && this.view === 'live' && !this.locked && now - this.lastInteraction >= 10000) this.lockWrist('auto');
  },
  persist(savedEdit = false) {
    this.advanceWorkout();
    if (this.saved && savedEdit) {
      delete this.saved.syncedAt;
      saveHistory(this.saved);
    }
    if (this.session) {
      this.session.nextPitch = Boolean(this.nextPitch && this.session.attempts.length);
      saveCurrent(this.session);
    }
    this.dirty = false;
  },
  advanceWorkout() {
    if (!this.session) return;
    const progress = applyPlan(this.session, Date.now());
    if (this.session.phase === 'rest' && progress && !progress.complete && this.setup && !['setup', 'workout'].includes(this.view)) {
      const { discipline, system, grade } = progress.target;
      Object.assign(this.setup, { discipline, system, grade, plan: this.session.plan });
    }
  },
  screenPower() {
    this.syncMotion();
    this.syncGps();
    const active = this.session && !['paused', 'finished'].includes(this.session.phase);
    if (!active) { this.hrAt = null; this.altAt = null; }
    if (Boolean(active) !== Boolean(this.sensorsActive)) {
      this.sensorsActive = Boolean(active);
      if (this.heart) {
        try { active ? this.heart.onCurrentChange(this.hrListener) : this.heart.offCurrentChange(this.hrListener); } catch (_) { this.sensorNotice = 'HR unavailable'; }
      }
      if (this.barometer) {
        try { active ? this.barometer.onChange(this.altListener) : this.barometer.offChange(this.altListener); } catch (_) { this.sensorNotice = 'Altitude: use manual'; }
      }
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
  syncMotion() {
    const active = Boolean(this.alive && this.session && this.session.auto && ['rest', 'climb'].includes(this.session.phase));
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
  resetSessionState() {
    this.stopMotion();
    this.hrAt = null;
    this.altAt = null;
    this.stopGps();
    this.gpsEnabled = false;
    this.gpsStatus = 'GPS off';
    this.targetPin = -1;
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
    if (this.view === 'map') this.updateMap();
    this.advanceWorkout();
    if (this.session) {
      const now = Date.now();
      const fresh = at => Number.isFinite(at) && now >= at && now - at <= 5000;
      if (recordTrace(this.session, now, { heartRate: fresh(this.hrAt) ? this.hr : null,
        altitude: fresh(this.altAt) ? this.lastAltitude : null, point: this.liveFix() })) this.dirty = true;
    }
    this.checkSessionControls(Date.now());
    this.liveFix();
    if (this.view === 'gps') this.updateGps();
    if (this.view === 'nearby') this.updateNearby();
    const progress = this.session && planProgress(this.session, Date.now());
    const lastAttempt = this.session && this.session.attempts[this.session.attempts.length - 1];
    const restId = lastAttempt && lastAttempt.finishedAt;
    if (progress && progress.climbRemaining === 0 && this.session.phase === 'climb' &&
        this.session.targetAlertAt !== this.session.current.startedAt) {
      this.session.targetAlertAt = this.session.current.startedAt;
      this.persist();
      try { if (this.vibrator) { this.vibrator.stop(); this.vibrator.start(); } } catch (_) {}
    }
    if (progress && progress.remaining === 0 && this.session.phase === 'rest' &&
        this.session.restAlertAt !== restId) {
      this.session.restAlertAt = restId;
      if (this.vibrator) {
        this.vibrator.stop();
        this.vibrator.start();
      }
      this.dirty = true;
    }
    if (this.locked) this.updateLocked();
    else if (this.view === 'live') this.updateLive();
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
  button(text, y, action, primary = false, x = 78, w = 324) {
    this.add(ui.widget.BUTTON, { x, y, w, h: 52, radius: 20, text, text_size: 24,
      normal_color: primary ? C.lime : C.slate, press_color: 0x526947,
      color: primary ? C.bg : C.white, click_func: () => { if (!this.locked) { this.lastInteraction = Date.now(); action(); } } });
  },
  show(view) {
    if (this.view === 'background' && view !== 'background') this.cancelBackground();
    if (this.view === 'note' && view !== 'note') this.endNote();
    if (view === 'live' && this.view !== 'live') this.lastInteraction = Date.now();
    this.view = view;
    this.render();
  },
  back() {
    if (this.view === 'map' || this.view === 'areaRoutes') { this.show('maps'); return; }
    if (this.view === 'maps') { this.show('gps'); return; }
    if (this.view === 'background') { this.show('controls'); return; }
    if (this.view === 'noteDelete') { this.show('note'); return; }
    if (this.view === 'note') { this.show(this.noteReturn || 'outdoorControls'); return; }
    if (this.view === 'outdoorControls') { this.show('outdoor'); return; }
    if (this.view === 'gps') { this.show(this.session.mode === 'Boulder' ? 'controls' : 'outdoor'); return; }
    if (this.view === 'outdoorPhases') { this.show('outdoor'); return; }
    if (this.view === 'nearby') { this.show('gps'); return; }
    if (this.view === 'discard') { this.show('edit'); return; }
    if (this.view === 'controls') { this.show('menu'); return; }
    if (this.view === 'workout') { this.show('setup'); return; }
    if (this.view === 'setup' && this.session) {
      this.setup = { mode: this.session.mode, discipline: this.session.discipline,
        system: this.session.system, grade: this.session.grade, plan: this.session.plan };
    }
    if (this.view === 'edit' || this.view === 'fields' || this.view === 'style') {
      this.show(this.editReturn || 'live');
    } else if (this.view === 'routes') this.show(this.saved ? 'summary' : 'live');
    else if (this.view === 'summary') { this.saved = null; this.show('history'); }
    else this.show(this.session ? 'live' : 'home');
  },
  render() {
    this.widgets.forEach(widget => ui.deleteWidget(widget));
    this.widgets = [];
    this.dynamic = {};
    this.add(ui.widget.FILL_RECT, { x: 0, y: 0, w: 480, h: 480, color: C.bg });
    this.screenPower();
    if (this.locked) {
      this.text('WRIST LOCKED', 120, 30, C.cyan);
      this.text('Tracking continues', 183, 25);
      this.text('', 252, 21, C.lime, 'unlock');
      this.text('', 309, 22, C.coral, 'lockNotice');
      [[90, 'Unlock', false], [260, 'Confirm', true]].forEach(([x, text, confirm]) => {
        this.add(ui.widget.BUTTON, { x, y: 357, w: 130, h: 52, radius: 20, text, text_size: 22,
          normal_color: C.slate, press_color: C.slate, color: C.white, click_func: () => this.touchUnlock(confirm) });
      });
      this.updateLocked();
      return;
    }
    if (this.view === 'home') this.home();
    else if (this.view === 'setup') this.setupView();
    else if (this.view === 'live') this.live();
    else if (this.view === 'menu') this.menu();
    else if (this.view === 'outdoor') this.outdoor();
    else if (this.view === 'finish') this.finishView();
    else if (this.view === 'edit') this.editView();
    else if (this.view === 'style') this.styleView();
    else if (this.view === 'fields') this.fieldsView();
    else if (this.view === 'history') this.historyView();
    else if (this.view === 'summary') this.summary();
    else if (this.view === 'routes') this.routes();
    else if (this.view === 'discard') this.discardView();
    else if (this.view === 'controls') this.controls();
    else if (this.view === 'background') this.backgroundView();
    else if (this.view === 'workout') this.workoutView();
    else if (this.view === 'gps') this.gpsView();
    else if (this.view === 'maps') this.mapsView();
    else if (this.view === 'map') this.mapView();
    else if (this.view === 'areaRoutes') this.areaRoutesView();
    else if (this.view === 'nearby') this.nearbyView();
    else if (this.view === 'outdoorPhases') this.outdoorPhases();
    else if (this.view === 'outdoorControls') this.outdoorControls();
    else if (this.view === 'note') this.noteView();
    else if (this.view === 'noteDelete') this.noteDeleteView();
  },
  home() {
    this.text('CRUX', 48, 36, C.lime);
    ['Indoor', 'Bouldering', 'Outdoor', 'Logbook'].forEach((label, index) => {
      this.button(label, 118 + index * 66, () => {
        if (index === 3) { this.historyPage = 0; this.show('history'); return; }
        const mode = ['Indoor', 'Boulder', 'Outdoor'][index];
        const discipline = modes[mode][0];
        this.setup = { mode, discipline, system: systemsByDiscipline[discipline][0] };
        this.defaultGrade();
        this.show('setup');
      }, index === 0);
    });
  },
  defaultGrade() {
    const defaults = { YDS: '5.9', French: '5a', V: 'V2', Font: '5', UIAA: 'V', Ewbank: '16' };
    this.setup.grade = defaults[this.setup.system] || grades[this.setup.system][0];
  },
  gradeControls(target, y) {
    this.button('−', y, () => this.shiftGrade(target, -1), false, 90, 70);
    this.add(ui.widget.TEXT, { x: 165, y: y + 3, w: 150, h: 43,
      text: target.grade || '—', text_size: 29, color: C.white,
      align_h: ui.align.CENTER_H, align_v: ui.align.CENTER_V });
    this.button('+', y, () => this.shiftGrade(target, 1), false, 320, 70);
  },
  shiftGrade(target, delta) {
    const ladder = grades[target.system];
    target.grade = ladder[Math.max(0, Math.min(ladder.length - 1, ladder.indexOf(target.grade) + delta))];
    if (this.view === 'edit') this.persist(true);
    else delete this.setup.plan;
    this.render();
  },
  setupView() {
    this.text('SET YOUR CLIMB', 44, 24, C.cyan);
    this.button(title(this.setup.discipline), 92, () => {
      delete this.setup.plan;
      this.setup.discipline = cycle(modes[this.setup.mode], this.setup.discipline);
      this.setup.system = systemsByDiscipline[this.setup.discipline][0];
      this.defaultGrade(); this.render();
    });
    this.button(this.setup.system, 152, () => {
      delete this.setup.plan;
      this.setup.system = cycle(systemsByDiscipline[this.setup.discipline], this.setup.system);
      this.defaultGrade(); this.render();
    });
    this.gradeControls(this.setup, 212);
    this.button(this.session ? 'Save setup' : 'Begin session', 274, () => {
      if (!this.session) {
        this.resetSessionState();
        this.session = createSession(this.setup.mode, Date.now(), this.setup);
        this.nextPitch = false;
      }
      this.session.discipline = this.setup.discipline;
      this.session.system = this.setup.system;
      this.session.grade = this.setup.grade;
      if (this.setup.plan !== this.session.plan) {
        this.session.plan = this.setup.plan || null;
        this.session.planStartedAt = Date.now();
      }
      this.detector = {};
      this.persist(); this.show('live');
    }, true);
    if (this.setup.mode !== 'Outdoor') this.button('Workout', 335, () => this.show('workout'));
    this.button('Back', 398, () => this.back(), false, 155, 170);
  },
  resetDetector() {
    this.detector = {};
    if (Number.isFinite(this.lastAltitude)) {
      this.detector = { lastAt: Date.now(), lastAltitude: this.lastAltitude,
        base: this.lastAltitude, phase: 'idle', riseCount: 0, returnCount: 0, fall: null };
    }
  },
  toggleClimb() {
    const s = this.session;
    if (!s || this.locked) return;
    this.advanceWorkout();
    const now = Date.now();
    this.resetDetector();
    if (s.phase === 'paused') resumeSession(s, now);
    else if (s.phase === 'climb') {
      finishAttempt(s, now);
      this.persist();
      this.openEdit(s.attempts.length - 1, 'live');
      return;
    } else {
      if (s.phase !== 'rest') setPhase(s, 'rest', now);
      const attempt = startAttempt(s, now, { discipline: s.discipline, system: s.system,
        grade: s.grade, nextPitch: this.nextPitch });
      const linked = Boolean(this.nextPitch && s.attempts.length);
      attempt.linkedPitch = linked;
      this.attachRoute(attempt, linked);
      this.stampAttemptPoint();
      this.nextPitch = false;
      if (Number.isFinite(this.lastAltitude)) recordSample(s, { altitude: this.lastAltitude });
    }
    this.persist(); this.show('live');
  },
  live() {
    const s = this.session;
    this.text(s.phase.toUpperCase(), 46, 24, C.cyan);
    this.text('', 88, 60, C.white, 'clock');
    this.text('', 165, 24, C.white, 'stats');
    this.text('', 201, 18, C.muted, 'detail');
    this.dynamic.falls = this.add(ui.widget.TEXT, { x: 76, y: 232, w: 328, h: 20,
      text: '', text_size: 17, color: C.coral, align_h: ui.align.CENTER_H, align_v: ui.align.CENTER_V });
    this.button(s.phase === 'climb' ? 'End climb' : s.phase === 'paused' ? 'Resume' : 'Start climb', 254, () => this.toggleClimb(), true);
    const review = s.phase === 'rest' ? s.attempts.filter(a => a.unreviewed).length : 0;
    if (review) {
      this.button(`Review ${review}`, 318, () => { this.routePage = Math.floor(s.attempts.findIndex(a => a.unreviewed) / 3); this.show('routes'); }, false, 80, 150);
      this.button('Options', 318, () => this.show('menu'), false, 245, 155);
    } else this.button('Options', 318, () => this.show('menu'));
    this.text('', 378, 19, C.muted, 'session');
    this.text('', 411, 18, C.lime, 'plan');
    this.updateLive();
  },
  updateLive() {
    const s = this.session;
    const now = s.phase === 'paused' ? s.pausedAt : Date.now();
    const elapsed = s.current ? now - s.current.startedAt - s.current.pausedMs : now - s.phaseStartedAt;
    const totals = getTotals(s, Date.now());
    const current = s.current;
    const ascent = current ? Number.isFinite(current.startAltitude) && Number.isFinite(current.highestAltitude) ?
      Math.max(0, current.highestAltitude - current.startAltitude) : null : totals.ascentM;
    const discipline = current ? current.discipline : s.discipline;
    const grade = current ? current.grade : s.grade;
    const fallMax = value => Number.isFinite(value) ? Math.round(value) : '—';
    const maxima = [totals.maxFallM, current && current.maxFallM].filter(Number.isFinite);
    const totalMax = maxima.length ? Math.max(...maxima) : null;
    const falls = ['lead', 'rock'].includes(discipline) && (totals.falls > 0 || (current && current.falls > 0)) ?
      current ? `Falls ${current.falls}/${totals.falls + current.falls} · Max ${fallMax(current.maxFallM)}/${fallMax(totalMax)} m` :
        `Falls ${totals.falls} · Max ${fallMax(totals.maxFallM)} m` : '';
    const count = s.mode === 'Outdoor' ? countLabel(totals.pitches, 'pitch', 'pitches') : countLabel(s.attempts.length, 'climb');
    const progress = planProgress(s, now);
    const values = { clock: clock(elapsed), stats: `${this.hr || '—'} bpm   ·   ${ascent === null ? '—' : Math.round(ascent)} m   ·   ${count}`,
      detail: `${grade}  ${title(discipline)}${this.nextPitch ? ' · next pitch' : ''}${s.auto ? ' · ' + (['rest', 'climbing', 'lowering', 'fall'].includes(this.detector.activity) ? this.detector.activity : 'Auto') : ''}`, falls,
      session: this.reminderText() || (Date.now() < (this.backgroundNoticeUntil || 0) ? this.backgroundNotice : '') || this.sensorNotice || `Session ${clock(totals.totalDuration)}`,
      plan: progress ? progress.complete ? `${progress.done}/${progress.goal} · Complete${progress.remaining !== null ? ' · Rest ' + clock(progress.remaining) : ''}` :
        `R${progress.round}/${progress.rounds} S${progress.step} · ${progress.repDone}/${progress.target.reps}${progress.climbRemaining !== null ? ' · Climb ' + clock(progress.climbRemaining) : progress.remaining !== null ? ' · Rest ' + clock(progress.remaining) : ''}` :
        s.selectedRoute ? s.selectedRoute.route.name : '' };
    Object.keys(values).forEach(key => { if (this.dynamic[key]) this.dynamic[key].setProperty(ui.prop.TEXT, values[key]); });
  },
  menu() {
    this.text('SESSION', 42, 24, C.cyan);
    const paused = this.session.phase === 'paused';
    const actions = [
      [paused ? 'Resume' : 'Pause', () => { this.detector = {}; paused ? resumeSession(this.session, Date.now()) : pauseSession(this.session, Date.now()); this.persist(); this.show('live'); }],
      ['Climb setup', () => { this.setup = { mode: this.session.mode, discipline: this.session.discipline, system: this.session.system, grade: this.session.grade, plan: this.session.plan }; this.show('setup'); }],
      ['Previous climbs', () => { this.routePage = 0; this.show('routes'); }],
      [this.session.mode === 'Outdoor' ? 'Outdoor phases' : 'Finish session', () => this.show(this.session.mode === 'Outdoor' ? 'outdoor' : 'finish')],
      ['Auto / wrist lock', () => this.show('controls')],
      ['Back', () => this.show('live')]
    ];
    actions.forEach(([label, fn], i) => this.button(label, 77 + i * 56, fn));
  },
  controls() {
    this.text('TRACKING CONTROLS', 44, 24, C.cyan);
    this.button(`Auto: ${this.session.auto ? 'On' : 'Off'}`, 85, () => {
      this.session.auto = !this.session.auto;
      this.resetDetector(); this.persist(); this.render();
    });
    this.button('Lock wrist', 141, () => this.lockWrist('manual'), true);
    this.button(`Auto lock: ${this.session.autoLock ? '10s' : 'Off'}`, 197, () => this.toggleAutoLock());
    if (this.session.mode === 'Boulder') this.button('GPS / pins', 253, () => this.show('gps'));
    if (!['paused', 'finished'].includes(this.session.phase)) this.button('Background', 309, () => {
      this.backgroundMessage = ''; this.show('background');
    });
    this.button('Back', 371, () => this.show('menu'), false, 140, 200);
  },
  toggleAutoLock() {
    this.session.autoLock = !this.session.autoLock;
    this.lastInteraction = Date.now();
    this.persist(); this.render();
  },
  outdoorControls() {
    const s = this.session;
    this.text('OUTDOOR CONTROLS', 48, 23, C.cyan);
    this.button(`BACK: ${s.backShortcut || 'Normal'}`, 105, () => {
      s.backShortcut = cycle(['Normal', 'Climb', 'GPS pin', 'Phase menu'], s.backShortcut || 'Normal');
      this.persist(); this.render();
    });
    this.button(`Nutrition: ${s.nutritionMinutes ? s.nutritionMinutes + ' min' : 'Off'}`, 167, () => {
      s.nutritionMinutes = cycle([0, 30, 45, 60, 90], s.nutritionMinutes || 0);
      this.initializeNutrition(); this.persist(); this.render();
    });
    this.button(`Auto lock: ${s.autoLock ? '10s' : 'Off'}`, 229, () => this.toggleAutoLock());
    this.button('Voice note', 291, () => this.openNote(s, 'outdoorControls'));
    this.button('Back', 365, () => this.show('outdoor'), false, 140, 200);
  },
  workoutView() {
    this.text('WORKOUT', 44, 26, C.cyan);
    const plan = this.setup.plan;
    const steps = plan ? targets(plan) : [];
    const index = (this.previewStep || 0) % (steps.length || 1);
    const step = steps[index];
    if (step) {
      this.button(`Step ${index + 1}/${steps.length} · ${countLabel(plan.rounds || 1, 'round')}`, 94, () => { this.previewStep = index + 1; this.render(); });
      this.text(`${step.reps} × ${step.grade} ${step.system}`, 153, 25);
      this.text(title(step.discipline), 191, 21, C.muted);
      this.text(`${step.climbSeconds ? 'Climb ' + step.climbSeconds + 's' : 'Open climb'} · Rest ${step.restSeconds}s`, 224, 19, C.muted);
    } else this.text('Load from Zepp settings', 137, 24, C.muted);
    this.text(this.planNotice || '', 258, 18, C.coral, 'planNotice');
    this.button(this.planRequest && this.planRequest.setup === this.setup ? 'Loading…' : 'Load workout', 294, () => this.loadWorkout(), true);
    this.button('Clear', 357, () => { delete this.setup.plan; this.render(); }, false, 90, 130);
    this.button('Back', 357, () => this.show('setup'), false, 260, 130);
  },
  loadWorkout() {
    const setup = this.setup;
    if (this.planRequest && this.planRequest.setup === setup) return;
    const request = { setup };
    this.planRequest = request;
    this.loadingPlan = true;
    this.planNotice = '';
    this.render();
    return this.request({ method: 'climbPlan' }, { timeout: 8000 }).then(response => {
      if (!this.alive || this.setup !== setup || this.planRequest !== request) return;
      if (!response || !validPlan(response.plan, setup.mode)) {
        this.planNotice = response && response.plan === null ? 'No workout on phone' : 'Workout does not match mode';
        return;
      }
      // Keep setup changes made while the request was in flight.
      if (this.view !== 'workout') return;
      const plan = validatePlan(response.plan);
      const { discipline, system, grade } = targets(plan)[0];
      Object.assign(setup, { discipline, system, grade, plan });
      this.previewStep = 0;
      this.planNotice = 'Workout loaded';
    }).catch(() => { if (this.setup === setup && this.planRequest === request) this.planNotice = 'Offline · retry when connected'; }).finally(() => {
      if (this.planRequest !== request) return;
      this.planRequest = null;
      this.loadingPlan = false;
      if (this.alive && this.setup === setup && this.view === 'workout') this.render();
    });
  },
  outdoor() {
    this.text('OUTDOOR', 42, 24, C.cyan);
    this.button('Approach / prep / descent', 85, () => this.show('outdoorPhases'));
    this.button(this.nextPitch ? 'New route' : 'Next pitch', 141, () => {
      if (!this.session.attempts.length) { this.nextPitch = false; this.show('live'); return; }
      this.nextPitch = !this.nextPitch;
      if (this.nextPitch) {
        const pitch = nextRoutePitch(this.session);
        if (pitch) Object.assign(this.session, pitch);
      } else this.session.selectedRoute = null;
      this.detector = {};
      this.persist(); this.show('live');
    });
    this.button('GPS / nearby routes', 197, () => this.show('gps'));
    this.button('Outdoor controls', 253, () => this.show('outdoorControls'));
    this.button('Finish session', 309, () => this.show('finish'));
    this.button('Back', 371, () => this.show('live'), false, 140, 200);
  },
  outdoorPhases() {
    this.text('OUTDOOR PHASE', 62, 24, C.cyan);
    ['approach', 'prep', 'descent', 'rest'].forEach((phase, i) => this.button(phase.toUpperCase(), 109 + i * 58, () => {
      if (this.session.phase === 'climb' || this.session.phase === 'paused') { this.show('live'); return; }
      this.detector = {};
      setPhase(this.session, phase, Date.now()); this.persist(); this.show('live');
    }));
    this.button('Back', 362, () => this.show('outdoor'), false, 140, 200);
  },
  syncGps() {
    const s = this.session;
    const active = this.alive && this.gpsEnabled && s && ['Outdoor', 'Boulder'].includes(s.mode) &&
      !['paused', 'finished'].includes(s.phase);
    if (!active) {
      this.stopGps();
      this.gpsStatus = this.gpsEnabled && s && s.phase === 'paused' ? 'GPS paused' : 'GPS off';
      return;
    }
    if (this.gpsRunning) return;
    try {
      if (!this.geolocation) this.geolocation = new Geolocation();
      if (!this.gpsListener) this.gpsListener = () => this.receiveFix();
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
    this.position = null;
    this.fixAt = null;
    if (!this.gpsRunning) return;
    this.gpsRunning = false;
    try { this.geolocation.offChange(this.gpsListener); } catch (_) {}
    try { this.geolocation.stop(); } catch (_) {}
  },
  receiveFix() {
    if (!this.gpsRunning || !this.gpsEnabled || !this.alive || !this.session ||
        !['Outdoor', 'Boulder'].includes(this.session.mode) || ['paused', 'finished'].includes(this.session.phase)) return;
    try {
      if (this.geolocation.getStatus() !== 'A') throw new Error('No fix');
      const point = { lat: this.geolocation.getLatitude({ format: 'DD' }), lon: this.geolocation.getLongitude({ format: 'DD' }) };
      if (!validFix(point)) throw new Error('Invalid fix');
      this.position = point;
      this.fixAt = Date.now();
      this.gpsStatus = 'Live GPS fix';
      const first = !this.session.gps || !this.session.gps.start;
      rememberFix(this.session, point);
      if (first) this.persist();
    } catch (_) {
      this.position = null;
      this.fixAt = null;
      this.gpsStatus = 'Waiting for GPS fix';
    }
    if (this.view === 'gps') this.updateGps();
  },
  liveFix() {
    if (!this.gpsRunning || !this.gpsEnabled || !this.session || !['Outdoor', 'Boulder'].includes(this.session.mode) ||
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
    this.text(this.session.mode === 'Boulder' ? 'BOULDER GPS' : 'OUTDOOR GPS', 47, 24, C.cyan);
    this.text('', 91, 20, C.muted, 'gpsStatus');
    this.text('', 125, 24, C.white, 'gpsRange');
    this.text('Straight line · not a trail route', 163, 17, C.muted);
    this.button(this.gpsEnabled ? 'GPS: On' : 'Enable GPS', 201, () => {
      this.gpsEnabled = !this.gpsEnabled;
      this.render();
    }, !this.gpsEnabled);
    this.button('Add pin', 262, () => this.saveGpsPin(), false, 80, 150);
    this.button('Next target', 262, () => {
      const pins = this.session.gps ? this.session.gps.pins || [] : [];
      this.targetPin = this.targetPin >= pins.length - 1 ? -1 : this.targetPin + 1;
      this.updateGps();
    }, false, 245, 155);
    if (this.session.mode === 'Outdoor') {
      this.button('Nearby', 323, () => { this.nearbyPage = 0; this.show('nearby'); }, false, 80, 150);
      this.button('Maps', 323, () => this.openMaps(), false, 245, 155);
    } else this.button('Maps', 323, () => this.openMaps());
    this.button('Back', 387, () => this.back(), false, 140, 200);
    this.updateGps();
  },
  saveGpsPin() {
    const point = this.liveFix();
    if (!point) this.gpsStatus = 'Live GPS fix required';
    else if (!addPin(this.session, point)) this.gpsStatus = '12 pins saved · limit reached';
    else { this.targetPin = this.session.gps.pins.length - 1; this.persist(); this.gpsStatus = `Pin ${this.targetPin + 1} saved`; }
    if (this.view === 'gps') this.updateGps();
    else if (this.view === 'live' && this.dynamic.session) this.dynamic.session.setProperty(ui.prop.TEXT, this.gpsStatus);
  },
  updateGps() {
    const point = this.liveFix();
    const gps = this.session.gps || {};
    const target = this.targetPin < 0 ? gps.start : (gps.pins || [])[this.targetPin];
    const range = rangeTo(point, target);
    const label = this.targetPin < 0 ? 'Trailhead' : `Pin ${this.targetPin + 1}`;
    const value = range ? `${label} · ${Math.round(range.metres)} m · ${Math.round(range.bearing) % 360}°` : `${label} · ${target ? 'No live fix' : 'Not set'}`;
    if (this.dynamic.gpsStatus) this.dynamic.gpsStatus.setProperty(ui.prop.TEXT, this.gpsStatus);
    if (this.dynamic.gpsRange) this.dynamic.gpsRange.setProperty(ui.prop.TEXT, value);
  },
  nearbyView() {
    this.text('NEARBY SAVED ROUTES', 48, 22, C.cyan);
    const point = this.liveFix();
    this.text(point ? this.routeNotice || 'Within 150 m · nearest first' : this.gpsStatus, 88, 18, C.muted, 'nearbyStatus');
    [0, 1, 2].forEach(i => {
      this.button('—', 132 + i * 60, () => {
        const routes = nearbyRoutes(this.routeChoices || [], this.liveFix()).filter(usableRoute);
        const route = routes[(this.nearbyPage || 0) * 3 + i];
        if (route) this.chooseRoute(route);
      });
      this.dynamic[`nearby${i}`] = this.widgets[this.widgets.length - 1];
    });
    this.button('More', 315, () => { this.nearbyPage = this.nearbyPage ? 0 : 1; this.updateNearby(); });
    this.button(this.loadingRoutes ? 'Loading…' : 'Load / refresh', 375, () => this.loadRoutes(), false, 100, 175);
    this.button('Back', 375, () => this.show('gps'), false, 290, 100);
    this.updateNearby();
  },
  updateNearby() {
    const point = this.liveFix();
    const routes = nearbyRoutes(this.routeChoices || [], point).filter(usableRoute);
    if ((this.nearbyPage || 0) * 3 >= routes.length) this.nearbyPage = 0;
    const page = this.nearbyPage || 0;
    const status = !point ? this.gpsStatus : this.routeNotice ||
      (routes.length ? 'Within 150 m · nearest first' : 'No nearby routes · load from phone');
    if (this.dynamic.nearbyStatus) this.dynamic.nearbyStatus.setProperty(ui.prop.TEXT, status);
    [0, 1, 2].forEach(i => {
      const route = routes[page * 3 + i];
      if (this.dynamic[`nearby${i}`]) this.dynamic[`nearby${i}`].setProperty(ui.prop.TEXT,
        route ? `${route.name.slice(0, 18)} · ${route.metres} m` : '—');
    });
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
    if (!this.session || this.session.mode !== 'Outdoor' || this.session.phase !== 'rest') {
      this.routeNotice = 'Rest before choosing a route';
      this.render(); return;
    }
    if (!usableRoute(route)) {
      this.routeNotice = 'Invalid route';
      this.render(); return;
    }
    if (!manual && !nearbyRoutes([route], this.liveFix()).length) {
      this.routeNotice = 'Route needs a live nearby fix';
      this.render(); return;
    }
    const selected = { name: route.name.trim().slice(0, 120), point: { ...route.point },
      pitches: route.pitches.map(({ discipline, system, grade }) => ({ discipline, system, grade })) };
    this.session.selectedRoute = { route: selected, routeIndex: null };
    Object.assign(this.session, selected.pitches[0]);
    this.setup = { mode: 'Outdoor', ...selected.pitches[0] };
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
  finishView() {
    this.text('FINISH SESSION?', 100, 29, C.cyan);
    this.text('Save to your logbook', 155, 24, C.muted);
    this.button('Save & finish', 230, () => {
      const now = Date.now();
      if (this.session.phase === 'paused') resumeSession(this.session, now);
      if (this.session.phase === 'climb') finishAttempt(this.session, now);
      if (this.session.phase !== 'rest') setPhase(this.session, 'rest', now);
      finishSession(this.session, now);
      saveHistory(this.session); saveCurrent(null);
      this.saved = this.session; this.session = null; this.resetSessionState(); this.show('summary');
      this.detector = {};
      this.syncSaved(this.saved);
    }, true);
    this.button('Keep tracking', 300, () => this.show('live'));
  },
  editingSession() { return this.saved || this.session; },
  openNote(session, returnView) {
    this.noteId = session.startedAt;
    this.noteReturn = returnView;
    this.noteMessage = '';
    this.noteBusy = false;
    this.show('note');
  },
  endNote() {
    const stop = this.stopNote;
    this.stopNote = null;
    this.noteRun = null;
    if (this.noteBusy) this.noteMessage = 'Audio stopped';
    this.noteBusy = false;
    this.leavingNote = true;
    try { if (stop) stop(); } catch (_) { this.noteMessage = 'Audio could not be stopped'; }
    this.leavingNote = false;
  },
  noteAction(action) {
    if (this.noteBusy || (action === 'record' && hasNote(this.noteId))) return;
    this.noteBusy = true;
    this.noteMessage = action === 'record' ? 'Recording · up to 20 seconds' : 'Playing memo';
    this.render();
    const run = {};
    this.noteRun = run;
    let completed = false;
    const done = message => {
      completed = true;
      if (this.noteRun !== run) return;
      this.noteRun = null;
      this.noteBusy = false;
      this.stopNote = null;
      this.noteMessage = message;
      if (this.alive && this.view === 'note' && !this.leavingNote) this.render();
    };
    try {
      const stop = startNote(this.noteId, action, done);
      if (!completed) this.stopNote = stop;
    } catch (_) { done('Audio unavailable on this watch'); }
  },
  noteView() {
    const exists = hasNote(this.noteId);
    this.text('VOICE NOTE', 55, 26, C.cyan);
    this.text('Local only · one 20s memo', 107, 21, C.muted);
    this.text((this.noteMessage || (exists ? 'Memo saved on watch' : 'No memo saved')).slice(0, 31), 159, 20);
    if (this.noteBusy) this.button('Stop', 226, () => { this.endNote(); this.render(); }, true);
    else if (exists) {
      this.button('Play', 226, () => this.noteAction('play'), true);
      this.button('Delete memo', 288, () => this.show('noteDelete'));
    } else this.button('Record', 226, () => this.noteAction('record'), true);
    this.button('Back', 365, () => this.back(), false, 140, 200);
  },
  noteDeleteView() {
    this.text('DELETE VOICE NOTE?', 110, 26, C.coral);
    this.text('Local recording only', 162, 22, C.muted);
    this.button('Delete memo', 233, () => {
      this.noteMessage = deleteNote(this.noteId) ? 'Memo deleted' : 'Could not delete memo';
      this.show('note');
    });
    this.button('Keep memo', 303, () => this.show('note'), true);
  },
  openEdit(index, returnView) {
    this.editIndex = index;
    this.editReturn = returnView;
    this.undo = JSON.parse(JSON.stringify(this.editingSession().attempts[index]));
    this.show('edit');
  },
  attempt() { return this.editingSession().attempts[this.editIndex]; },
  editView() {
    const a = this.attempt();
    this.text(`${a.discipline === 'boulder' ? 'CLIMB' : 'ROUTE'} ${a.routeIndex} · ${clock(a.duration)}`, 43, 24, C.cyan);
    this.gradeControls(a, 94);
    this.button(a.style, 159, () => this.show('style'), true);
    this.button(a.discipline === 'boulder' ? 'Height / falls' : 'Height / falls / pitches', 220, () => { this.field = 0; this.show('fields'); });
    this.button('Undo edits', 281, () => { this.editingSession().attempts[this.editIndex] = JSON.parse(JSON.stringify(this.undo)); this.persist(true); this.render(); });
    this.button('Done', 342, () => { a.unreviewed = false; this.persist(true); this.back(); });
    this.button('Discard', 403, () => this.show('discard'), false, 155, 170);
  },
  styleView() {
    this.text('RESULT', 42, 24, C.cyan);
    styles.forEach((style, i) => this.button(style, 93 + i * 54, () => {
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
      a[key] = Math.max(key === 'pitchCount' ? 1 : 0, (Number.isFinite(a[key]) ? Math.round(a[key]) : 0) + delta * step);
      this.persist(true); this.render();
    }, false, 96 + i * 160, 128));
    this.button('Back', 335, () => this.show('edit'));
  },
  discardView() {
    this.text('DISCARD CLIMB?', 110, 28, C.coral);
    this.button('Discard', 215, () => { removeAttempt(this.editingSession(), this.editIndex); this.persist(true); this.show(this.editReturn); });
    this.button('Keep climb', 285, () => this.show('edit'), true);
  },
  historyView() {
    const index = loadIndex();
    this.text('LOGBOOK', 48, 28, C.cyan);
    if (!index.length) this.text('Your climbs start here', 175, 26, C.muted);
    const start = (this.historyPage || 0) * 3;
    index.slice(start, start + 3).forEach((entry, i) => {
      const date = new Date(Number(entry.id));
      this.button(`${date.getMonth() + 1}/${date.getDate()} · ${entry.mode} · ${entry.count}`, 116 + i * 65, () => {
        this.saved = loadSaved(entry.id); if (this.saved) this.show('summary');
      });
    });
    if (index.length > 3) this.button('More sessions', 318, () => { this.historyPage = ((this.historyPage || 0) + 1) % Math.ceil(index.length / 3); this.render(); });
    this.button('Back', 384, () => this.show(this.session ? 'live' : 'home'), false, 140, 200);
  },
  summary() {
    const totals = getTotals(this.saved, this.saved.finishedAt);
    this.text(this.saved.mode.toUpperCase(), 51, 25, C.cyan);
    this.text(clock(totals.totalDuration), 97, 48);
    this.text(this.saved.mode !== 'Outdoor' ? countLabel(this.saved.attempts.length, 'climb') : `${countLabel(totals.routes, 'route')} · ${countLabel(totals.pitches, 'pitch', 'pitches')}`, 164, 25);
    this.text(`${countLabel(totals.sends, 'send')} · ${Math.round(totals.ascentM)} m`, 203, 25);
    const hardest = Object.keys(totals.hardest).map(system => `${totals.hardest[system]} ${system}`).join(' · ');
    this.text(hardest ? `Best ${hardest}` : 'No sent grade yet', 239, 21, C.muted);
    this.text(this.saved.syncedAt ? 'Synced' : 'Saved on watch', 274, 18, C.cyan, 'sync');
    if (this.saved.mode === 'Outdoor') {
      this.button('Climbs', 309, () => { this.routePage = 0; this.show('routes'); }, true, 80, 150);
      this.button('Voice note', 309, () => this.openNote(this.saved, 'summary'), false, 245, 155);
    } else this.button('Climbs & edits', 309, () => { this.routePage = 0; this.show('routes'); }, true);
    this.button('Sync', 372, () => this.syncSaved(this.saved), false, 115, 115);
    this.button('Back', 372, () => this.back(), false, 250, 115);
  },
  syncSaved(session) {
    if (!session || this.syncing) return;
    const snapshot = JSON.stringify(session);
    this.syncing = true;
    this.syncStatus(session, 'Syncing…');
    return this.request({ method: 'saveClimb', session: JSON.parse(snapshot) }, { timeout: 8000 }).then(reply => {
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
      session.syncedAt = Date.now();
      stored.syncedAt = session.syncedAt;
      saveHistory(stored);
      if (this.saved && JSON.stringify(this.saved) === snapshot) this.saved.syncedAt = session.syncedAt;
      this.syncStatus(session, 'Synced');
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
      this.button(`${a.discipline === 'boulder' ? '#' : 'R'}${a.routeIndex} · ${a.grade || '—'} · ${a.unreviewed ? 'Review' : a.style}`, 112 + i * 64,
        () => this.openEdit(page * 3 + i, 'routes'));
    });
    if (attempts.length > 3) this.button('More climbs', 314, () => { this.routePage = (page + 1) % Math.ceil(attempts.length / 3); this.render(); });
    this.button('Back', 379, () => this.show(this.saved ? 'summary' : 'live'), false, 140, 200);
  },
  onDestroy() {
    this.alive = false;
    if (!this.backgroundLeaving) this.cancelBackground();
    this.stopMotion();
    this.endNote();
    this.stopGps();
    clearInterval(this.timer);
    try { if (this.heart) this.heart.offCurrentChange(this.hrListener); } catch (_) {}
    try { if (this.barometer) this.barometer.offChange(this.altListener); } catch (_) {}
    try { if (this.vibrator) this.vibrator.stop(); } catch (_) {}
    try { if (this.session) saveCurrent(this.session); } catch (_) {}
    try {
      display.resetPageBrightTime();
    } catch (_) {}
    try { display.resetDropWristScreenOff(); } catch (_) {}
    try { display.setWakeUpRelaunch({ relaunch: false }); } catch (_) {}
  }
}));
