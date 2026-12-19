import { storage } from './store.js';
import { activityFields, validateActivity, activityKey, readActivity, shortcutActions, controlDefaults } from './activity.js';

const settings = [
  ['lowHr', 'Low HR', [0, 30, 40, 50, 60, 80, 100, 120, 140, 160, 180, 200, 220, 240]],
  ['highHr', 'High HR', [0, 30, 40, 50, 60, 80, 100, 120, 140, 160, 180, 200, 220, 240]],
  ['timeMinutes', 'Time (min)', [0, 1, 5, 10, 15, 30, 45, 60, 90, 120, 180, 360, 720, 1440]],
  ['distanceM', 'Distance (m)', [0, 100, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000]],
  ['ascentM', 'Ascent (m)', [0, 10, 25, 50, 100, 250, 500, 1000, 2000, 5000, 10000, 100000]]
];
const nutrition = ['nutritionMinutes', 'Nutrition (min)', [0, ...Array.from({ length: 56 }, (_, i) => i + 5), 90]];
const mountainSettings = [
  ['autoLapM', 'Auto lap (m)', [0, 100, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000]],
  ['lowSpeed', 'Low speed (km/h)', [0, 1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 40, 50, 60]],
  ['highSpeed', 'High speed (km/h)', [0, 1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 40, 50, 60]],
  ['lowCadence', 'Low cadence (steps/min)', [0, 1, 30, 60, 80, 100, 120, 140, 160, 180, 200, 240, 280, 300]],
  ['highCadence', 'High cadence (steps/min)', [0, 1, 30, 60, 80, 100, 120, 140, 160, 180, 200, 240, 280, 300]],
];
const mountainSetting = key => mountainSettings.some(setting => setting[0] === key);
const scroll = ['autoScroll', 'Scroll (sec)', [0, 3, 5, 10, 15, 30]];
const shown = value => value ? String(value) : 'Off';

const controlRows = [
  ['auto', 'Detector', false], ['autoLock', 'Wrist lock', false],
  ['autoPitchFinish', 'Pitch finish', false], ['leadFalls', 'Lead falls', false],
  ['startPhase', 'Start', 'rest'], ['backClimb', 'BACK climb', 'Normal'], ['backOther', 'BACK other', 'Normal']
];
const controlValues = {};
for (const [key, , value] of controlRows) controlValues[key] = value;
function currentControls(page) {
  const source = page.session || page.setup || {};
  const values = controlDefaults(page.displayMode, source, page.isWorkout);
  if (page.displayMode === 'Outdoor' && Object.prototype.hasOwnProperty.call(source, 'auto') && source.auto === true) {
    for (const key of ['autoPitchFinish', 'leadFalls']) if (source[key] === undefined) values[key] = true;
  }
  if (Object.prototype.hasOwnProperty.call(source, 'backShortcut')) {
    const legacy = controlDefaults(page.displayMode, { backClimb: source.backShortcut, backOther: source.backShortcut }, page.isWorkout);
    for (const key of Object.keys(legacy)) if (!source[key]) values[key] = legacy[key];
  }
  return values;
}
function mountainStart(page) {
  return !page.session && page.setup && page.setup.mode === 'Outdoor' && page.setup.mountain === true
    ? page.setup.startPhase === 'rest' ? 'rest' : 'approach' : null;
}
function clearSetupControls(page) {
  if (page.session || !page.setup || page.activityMode !== page.setup.mode) return;
  const start = mountainStart(page);
  for (const key of Object.keys(controlDefaults(page.setup.mode, controlValues, page.isWorkout))) delete page.setup[key];
  if (start) page.setup.startPhase = start;
  page.seedControls();
}
function applyNutrition(page, profile) {
  const session = page.session;
  if (!session || session.mode !== 'Outdoor' || session.phase === 'finished' || page.displayMode !== 'Outdoor') return;
  const minutes = profile && profile.alerts.nutritionMinutes || 0;
  if ((session.nutritionMinutes || 0) === minutes) return;
  session.nutritionMinutes = minutes;
  page.initializeNutrition();
  page.persist();
}

function writeProfile(mode, profile) {
  const key = activityKey(mode);
  const json = profile === null ? null : JSON.stringify(profile);
  if (json === null) storage.removeItem(key);
  else storage.setItem(key, json);
  const saved = storage.getItem(key);
  if (json === null ? saved !== null && saved !== undefined : saved !== json) throw Error('Profile save not verified');
}

export const displayViews = {
  seedControls() {
    if (this.session || !this.setup || this.activityMode !== this.setup.mode) return;
    const start = mountainStart(this);
    Object.assign(this.setup, controlDefaults(this.setup.mode, this.activityProfile && this.activityProfile.controls, this.isWorkout));
    if (start) this.setup.startPhase = start;
  },
  setActivityProfile(profile, mode) {
    const changed = this.activityMode !== mode || JSON.stringify(this.activityProfile) !== JSON.stringify(profile);
    this.activityProfile = profile;
    this.activityMode = mode;
    if (this.dataState) this.dataState.page = 0;
    if (changed) this.resetActivityAlerts();
  },
  loadActivityProfile(mode) {
    try { this.setActivityProfile(readActivity(storage, mode), mode); }
    catch (_) {
      if (this.activityMode !== mode) this.setActivityProfile(null, mode);
      this.displayNotice = 'Saved display unavailable';
    }
  },
  openDisplay() {
    this.nutritionReturn = null;
    this.mountainClear = null;
    this.displayRequest = null;
    this.displayMode = this.session ? this.session.mode : this.setup.mode;
    this.displayReturn = this.view;
    this.displayNotice = '';
    this.displayPage = 0;
    this.loadActivityProfile(this.displayMode);
    this.show('display');
  },
  closeDisplay() {
    this.displayRequest = null;
    this.show(this.displayReturn || (this.session ? 'controls' : 'setup'));
  },
  editNutrition() {
    if (!this.session || this.session.mode !== 'Outdoor' || this.session.phase === 'finished') return;
    this.displayRequest = null;
    this.nutritionReturn = this.view;
    this.displayMode = 'Outdoor';
    this.displayNotice = '';
    this.loadActivityProfile('Outdoor');
    this.displaySetting = nutrition;
    this.show('displayEdit');
  },
  closeDisplayEdit() {
    const target = this.nutritionReturn;
    this.nutritionReturn = null;
    this.show(target || (this.displaySetting[0] === 'autoScroll' ? 'display' : mountainSetting(this.displaySetting[0]) ? 'mountainAlerts' : 'displayAlerts'));
  },
  saveActivity(profile, nutritionChanged = false) {
    this.displayRequest = null;
    try {
      const checked = profile === null ? null : validateActivity(profile);
      writeProfile(this.displayMode, checked);
      this.setActivityProfile(checked, this.displayMode);
      if (nutritionChanged) applyNutrition(this, checked);
      this.displayNotice = 'Saved on watch';
      return true;
    } catch (_) { this.displayNotice = 'Save failed · retry'; return false; }
  },
  async loadPhoneActivity() {
    if (this.displayRequest || this.view !== 'display') return;
    const token = { mode: this.displayMode, session: this.session, setup: this.setup,
      sessionMode: this.session && this.session.mode, setupMode: this.setup && this.setup.mode };
    this.displayRequest = token;
    this.displayNotice = 'Loading…'; this.render();
    const current = () => this.alive && this.displayRequest === token && this.view === 'display' &&
      this.displayMode === token.mode && this.session === token.session && this.setup === token.setup &&
      (this.session && this.session.mode) === token.sessionMode && (this.setup && this.setup.mode) === token.setupMode &&
      (this.session ? this.session.mode : this.setup.mode) === token.mode && this.foreground();
    try {
      const reply = await this.request({ method: 'climbActivity', mode: token.mode }, { timeout: 8000 });
      if (!current()) return;
      if (!reply || !Object.prototype.hasOwnProperty.call(reply, 'profile')) throw Error('Missing profile');
      const checked = reply.profile === null ? null : validateActivity(reply.profile);
      writeProfile(token.mode, checked);
      this.setActivityProfile(checked, token.mode);
      clearSetupControls(this);
      applyNutrition(this, checked);
      this.displayNotice = checked === null ? 'Phone display reset' : 'Phone display saved';
    } catch (_) { if (current()) this.displayNotice = 'Load failed · retry'; }
    finally {
      if (this.displayRequest === token) {
        this.displayRequest = null;
        if (this.alive && this.view === 'display') this.render();
      }
    }
  },
  displayView() {
    const profile = this.activityProfile;
    const pages = profile ? profile.pages : [];
    const index = (this.displayPage || 0) % Math.max(1, pages.length);
    this.text(`${this.displayMode.toUpperCase()} DISPLAY`, 39, 23);
    this.button(pages.length ? `Page ${index + 1}/${pages.length}` : 'Default data pages', 84, () => {
      this.displayPage = pages.length ? (index + 1) % pages.length : 0; this.render();
    });
    const labels = (pages[index] || []).map(id => (activityFields.find(field => field.id === id) || { label: id }).label);
    this.text(labels.slice(0, 3).join(' · ').slice(0, 33), 141, 18);
    this.text(labels.slice(3).join(' · ').slice(0, 33), 173, 18);
    this.text((this.displayNotice || '').slice(0, 34), 205, 16);
    this.button(this.displayRequest ? 'Loading…' : 'Load phone', 238, () => this.loadPhoneActivity(), true, 80, 155, 20);
    this.button('Defaults', 238, () => {
      this.displayRequest = null;
      this.displayNotice = '';
      this.show('defaults');
    }, false, 245, 155, 20);
    this.button(`Scroll: ${shown(profile && profile.autoScroll)}`, 297, () => { this.displaySetting = scroll; this.show('displayEdit'); }, false, 80, 150);
    const count = profile ? Object.keys(profile.alerts).filter(key => profile.alerts[key] > 0).length : 0;
    this.button(`Alerts: ${count}`, 297, () => this.show('displayAlerts'), false, 245, 155);
    this.button('Back', 367, () => this.closeDisplay(), false, this.isWorkout ? 140 : 245, this.isWorkout ? 200 : 155);
    if (!this.isWorkout) this.button(`Key: ${profile && profile.shortcut || 'Default'}`, 367, () => {
      const value = validateActivity(this.activityProfile || {});
      const options = shortcutActions.filter(action => this.displayMode !== 'Indoor' || action !== 'Map');
      const current = value.shortcut || 'Default';
      const index = options.indexOf(current);
      value.shortcut = options[(index + 1) % options.length];
      this.saveActivity(value); this.render();
    }, false, 80, 155, 20);
  },
  saveDefaults(clear = false) {
    const keys = Object.keys(controlDefaults(this.displayMode, controlValues, this.isWorkout));
    let saved = false;
    try {
      if (!keys.length) throw Error('No control defaults for this mode');
      const stored = readActivity(storage, this.displayMode);
      const profile = clear && stored === null ? null : validateActivity(stored || {});
      if (profile) {
        const controls = { ...profile.controls };
        for (const key of keys) delete controls[key];
        if (!clear) Object.assign(controls, currentControls(this));
        if (Object.keys(controls).length) profile.controls = controls;
        else delete profile.controls;
      }
      saved = this.saveActivity(profile);
      if (saved) {
        if (clear) clearSetupControls(this);
        this.displayNotice = clear ? 'Cleared for future starts' : 'Saved for future starts';
      }
    } catch (_) { this.displayNotice = 'Defaults unavailable · load phone'; }
    this.render();
    return saved;
  },
  defaultsView() {
    const mode = this.displayMode;
    const relevant = controlDefaults(mode, controlValues, this.isWorkout);
    const values = currentControls(this);
    const rows = controlRows.filter(([key]) => Object.prototype.hasOwnProperty.call(relevant, key));
    this.text(`${mode.toUpperCase()} DEFAULTS`, 39, 23);
    this.text((this.displayNotice || (this.session ? 'Session · future starts only' : 'For future starts on this watch')).slice(0, 34), 79, 16);
    rows.forEach(([key, label, fallback], index) => {
      const value = values[key] === undefined ? (mode === 'Indoor' && key === 'leadFalls' ? 'Follow Auto' : fallback) : values[key];
      let text;
      if (typeof value === 'boolean') text = value ? key === 'autoLock' ? '10s' : 'On' : 'Off';
      else if (value !== undefined) text = key === 'startPhase' ? value === 'approach' ? 'Approach' : 'Rest' : value;
      this.text(`${label}: ${text}`, 116 + index * 31, 17);
    });
    if (!rows.length) this.text('No control defaults for this mode', 147, 17);
    else {
      this.button('Save defaults', 310, () => this.saveDefaults(), true, 80, 155, 18);
      this.button('Clear defaults', 310, () => this.saveDefaults(true), false, 245, 155, 18);
    }
    this.button('Back', 374, () => this.show('display'), false, 140, 200);
  },
  displayAlertsView() {
    this.text('ACTIVITY ALERTS', 40, 23);
    const rows = this.displayMode === 'Outdoor' ? [...settings, nutrition] : settings;
    rows.forEach((setting, index) => this.button(`${setting[1].split(' (')[0]}: ${shown(setting === nutrition && this.session && this.session.mode === 'Outdoor'
      ? this.session.nutritionMinutes : this.activityProfile && this.activityProfile.alerts[setting[0]])}`,
      79 + Math.floor(index / 2) * 76, () => { this.displaySetting = setting; this.show('displayEdit'); }, false, index % 2 ? 245 : 65, 170, 16));
    const session = this.session, setup = this.setup, mode = (session || setup).mode;
    this.button('Voice', 303, () => {
      if (this.alive && this.foreground() && this.view === 'displayAlerts' && this.session === session && this.setup === setup
          && (this.session || this.setup).mode === mode) this.show('voice');
    }, false, this.displayMode === 'Outdoor' ? 245 : 140, this.displayMode === 'Outdoor' ? 155 : 200, 20);
    if (this.displayMode === 'Outdoor') {
      this.button('Mountain', 303, () => { this.mountainClear = null; this.show('mountainAlerts'); }, false, 80, 155, 20);
      this.text('Nutrition uses active time · 0 is Off', 355, 14);
    }
    this.button('Back', this.displayMode === 'Outdoor' ? 390 : 379, () => this.show('display'), false, 140, 200);
  },
  mountainAlertsView() {
    if (this.displayMode !== 'Outdoor') { this.show('displayAlerts'); return; }
    this.text('MOUNTAIN ALERTS', 39, 23);
    const active = () => this.alive && this.view === 'mountainAlerts' && this.displayMode === 'Outdoor' && this.foreground();
    const pending = this.mountainClear;
    if (pending) {
      this.text('Clear Mountain alerts?', 126, 23);
      this.text('Other display settings are kept', 171, 18);
      this.text(this.displayNotice || '', 214, 16);
      this.button('Clear', 267, () => {
        if (!active() || this.mountainClear !== pending || pending.owner !== (this.session || this.setup) || pending.profile !== this.activityProfile) return;
        const profile = validateActivity(this.activityProfile || {});
        mountainSettings.forEach(([key]) => { delete profile.alerts[key]; });
        if (this.saveActivity(profile)) this.mountainClear = null;
        this.render();
      }, false, 80, 155, 20);
      this.button('Cancel', 267, () => { if (active() && this.mountainClear === pending) { this.mountainClear = null; this.render(); } }, true, 245, 155, 20);
      return;
    }
    this.text('Mountain Approach / Descent only', 73, 16);
    mountainSettings.forEach((setting, index) => {
      const y = index === 0 ? 104 : 168 + Math.floor((index - 1) / 2) * 64;
      const x = index === 0 ? 110 : index % 2 ? 65 : 245;
      const w = index === 0 ? 260 : 170;
      const value = this.activityProfile && this.activityProfile.alerts[setting[0]];
      this.button(`${setting[1].split(' (')[0]}: ${shown(value)}${index === 0 && value ? ' m' : ''}`, y, () => {
        if (active()) { this.displaySetting = setting; this.show('displayEdit'); }
      }, false, x, w, 16);
    });
    this.text(this.displayNotice || 'Speed km/h · cadence steps/min', 291, 15);
    this.text('GPS for speed and laps · steps for cadence', 316, 14);
    this.button('Clear alerts', 348, () => {
      if (active()) { this.mountainClear = { owner: this.session || this.setup, profile: this.activityProfile }; this.render(); }
    }, false, 80, 155, 18);
    this.button('Back', 348, () => { if (active()) this.show('displayAlerts'); }, false, 245, 155, 20);
  },
  adjustActivity(direction) {
    const profile = validateActivity(this.activityProfile || {});
    const [key, , values] = this.displaySetting;
    if ((key === 'nutritionMinutes' || mountainSetting(key)) && this.displayMode !== 'Outdoor') return;
    if (mountainSetting(key) && (!this.alive || this.view !== 'displayEdit' || !this.foreground())) return;
    const value = key === 'nutritionMinutes' && this.session && this.session.mode === 'Outdoor'
      ? this.session.nutritionMinutes || 0 : key === 'autoScroll' ? profile.autoScroll : profile.alerts[key] || 0;
    const low = { highHr: 'lowHr', highSpeed: 'lowSpeed', highCadence: 'lowCadence' }[key];
    const high = { lowHr: 'highHr', lowSpeed: 'highSpeed', lowCadence: 'highCadence' }[key];
    const compatible = item => item === 0 || (!low || !profile.alerts[low] || item > profile.alerts[low]) &&
      (!high || !profile.alerts[high] || item < profile.alerts[high]);
    const choices = values.filter(item => compatible(item) && (direction > 0 ? item > value : item < value));
    const next = direction === 0 ? 0 : choices.length ? direction > 0 ? choices[0] : choices[choices.length - 1] : value;
    if (key === 'autoScroll') profile.autoScroll = next;
    else profile.alerts[key] = next;
    this.saveActivity(profile, key === 'nutritionMinutes'); this.render();
  },
  displayEditView() {
    const [key, label] = this.displaySetting;
    const profile = this.activityProfile;
    const value = key === 'nutritionMinutes' && this.session && this.session.mode === 'Outdoor'
      ? this.session.nutritionMinutes || 0 : profile ? key === 'autoScroll' ? profile.autoScroll : profile.alerts[key] : 0;
    this.text(label.toUpperCase(), 67, key === 'lowCadence' || key === 'highCadence' ? 19 : 26);
    this.text(shown(value), 132, 40);
    this.text((this.displayNotice || '').slice(0, 34), 197, 17);
    this.button('−', 245, () => this.adjustActivity(-1), false, 90, 130);
    this.button('+', 245, () => this.adjustActivity(1), false, 260, 130);
    this.button('Off', 307, () => this.adjustActivity(0));
    this.button('Back', 371, () => this.closeDisplayEdit(), false, 140, 200);
  }
};
