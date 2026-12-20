import { storage } from './store.js';
import { activityFields, validateActivity, activityKey, readActivity, shortcutActions, controlDefaults } from './activity.js';

const profileNames = { Indoor: 'CLIMBING', Outdoor: 'CLIMBING', Boulder: 'BOULDERING' };
const settings = [
  ['lowHr', 'Low HR', [0, 30, 40, 50, 60, 80, 100, 120, 140, 160, 180, 200, 220, 240]],
  ['highHr', 'High HR', [0, 30, 40, 50, 60, 80, 100, 120, 140, 160, 180, 200, 220, 240]],
  ['timeMinutes', 'Time (min)', [0, 1, 5, 10, 15, 30, 45, 60, 90, 120, 180, 360, 720, 1440]],
  ['distanceM', 'Distance (m)', [0, 100, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000]],
  ['ascentM', 'Ascent (m)', [0, 10, 25, 50, 100, 250, 500, 1000, 2000, 5000, 10000, 100000]]
];
const nutrition = ['nutritionMinutes', 'Nutrition (min)', [0, ...Array.from({ length: 56 }, (_, i) => i + 5), 90]];
const scroll = ['autoScroll', 'Scroll (sec)', [0, 3, 5, 10, 15, 30]];
const shown = value => value ? String(value) : 'Off';

const controlRows = [
  ['auto', 'Detector', false], ['autoLock', 'Wrist lock', false],
  ['autoPitchStart', 'Pitch start', false], ['autoPitchFinish', 'Pitch finish', false], ['leadFalls', 'Lead falls', false],
  ['backClimb', 'BACK climb', 'Normal'], ['backOther', 'BACK other', 'Normal']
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
function clearSetupControls(page) {
  if (page.session || !page.setup || page.activityMode !== page.setup.mode) return;
  for (const key of Object.keys(controlDefaults(page.setup.mode, controlValues, page.isWorkout))) delete page.setup[key];
  if (page.setup.mode === 'Outdoor') delete page.setup.startPhase;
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
    if (this.setup.mode === 'Outdoor') this.setup.autoPitchStart = true;
    if (this.setup.mode === 'Boulder') this.setup.auto = true;
    Object.assign(this.setup, controlDefaults(this.setup.mode, this.activityProfile && this.activityProfile.controls, this.isWorkout));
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
    this.show(target || (this.displaySetting[0] === 'autoScroll' ? 'display' : 'displayAlerts'));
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
    this.text(`${profileNames[this.displayMode]} DISPLAY`, 39, 23);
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
    this.text(`${profileNames[mode]} DEFAULTS`, 39, 23);
    this.text((this.displayNotice || (this.session ? 'Session · future starts only' : 'For future starts on this watch')).slice(0, 34), 79, 16);
    rows.forEach(([key, label, fallback], index) => {
      const value = values[key] === undefined ? (mode === 'Indoor' && key === 'leadFalls' ? 'Follow Auto' : fallback) : values[key];
      let text;
      if (typeof value === 'boolean') text = value ? key === 'autoLock' ? '10s' : 'On' : 'Off';
      else if (value !== undefined) text = value;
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
    }, false, 140, 200, 20);
    if (this.displayMode === 'Outdoor') {
      this.text('Nutrition uses active time · 0 is Off', 355, 14);
    }
    this.button('Back', this.displayMode === 'Outdoor' ? 390 : 379, () => this.show('display'), false, 140, 200);
  },
  adjustActivity(direction) {
    const profile = validateActivity(this.activityProfile || {});
    const [key, , values] = this.displaySetting;
    if (key === 'nutritionMinutes' && this.displayMode !== 'Outdoor') return;
    const value = key === 'nutritionMinutes' && this.session && this.session.mode === 'Outdoor'
      ? this.session.nutritionMinutes || 0 : key === 'autoScroll' ? profile.autoScroll : profile.alerts[key] || 0;
    const low = { highHr: 'lowHr' }[key];
    const high = { lowHr: 'highHr' }[key];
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
    this.text(label.toUpperCase(), 67, 26);
    this.text(shown(value), 132, 40);
    this.text((this.displayNotice || '').slice(0, 34), 197, 17);
    this.button('−', 245, () => this.adjustActivity(-1), false, 90, 130);
    this.button('+', 245, () => this.adjustActivity(1), false, 260, 130);
    this.button('Off', 307, () => this.adjustActivity(0));
    this.button('Back', 371, () => this.closeDisplayEdit(), false, 140, 200);
  }
};
