import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSession } from '../common/session.js';
import { activityFields, validateActivity, activityKey, readActivity, shortcutActions, controlDefaults } from '../common/activity.js';

const source = readFileSync(new URL('../common/display-view.js', import.meta.url), 'utf8');
function harness() {
  const records = new Map();
  const texts = [], buttons = [];
  const storage = { getItem: key => records.get(key), setItem: (key, value) => records.set(key, value), removeItem: key => records.delete(key) };
  const views = new Function('storage', 'activityFields', 'validateActivity', 'activityKey', 'readActivity', 'shortcutActions', 'controlDefaults',
    source.replace(/^import .*;\n/gm, '').replace('export const displayViews', 'const displayViews') + '\nreturn displayViews;')(
    storage, activityFields, validateActivity, activityKey, readActivity, shortcutActions, controlDefaults);
  const p = Object.assign({}, views, { alive: true, setup: { mode: 'Indoor' }, view: 'setup', dataState: { page: 4 }, resets: 0,
    resetActivityAlerts() { this.resets++; }, foreground() { return !this.focusLost; },
    text(text, y, size = 26) { texts.push({ text, y, size }); },
    button(text, y, action, primary, x = 78, w = 324, size = 24) {
      const vertical = Math.max(Math.abs(y - 240), Math.abs(y + 52 - 240));
      const half = Math.sqrt(Math.max(0, 240 * 240 - vertical * vertical)) - 3;
      x = Math.max(x, Math.ceil(240 - half));
      w = Math.min(w, Math.floor(240 + half) - x);
      buttons.push({ text, y, action, primary, x, w, size });
    },
    render() {
      texts.length = 0; buttons.length = 0;
      if (this.view === 'display') this.displayView();
      if (this.view === 'defaults') this.defaultsView();
      if (this.view === 'displayAlerts') this.displayAlertsView();
      if (this.view === 'displayEdit') this.displayEditView();
      if (this.view === 'mountainAlerts') this.mountainAlertsView();
    },
    show(view) { this.view = view; this.render(); } });
  return { p, records, storage, texts, buttons, click(label) {
    const button = buttons.find(button => button.text === label);
    assert.ok(button, 'Missing ' + label);
    return button.action();
  } };
}

test('profile caches are mode-specific, exact null resets, invalid replies and storage errors retain good data', async () => {
  const { p, records, storage } = harness();
  records.set(activityKey('Indoor'), JSON.stringify({ pages: [['hr', 'grade']] }));
  p.openDisplay();
  assert.deepEqual(p.activityProfile.pages, [['hr', 'grade']]);
  assert.equal(p.dataState.page, 0);
  const original = JSON.stringify(p.activityProfile);
  for (const reply of [{}, { profile: undefined }, { profile: { pages: [['bad']] } }]) {
    p.request = async () => reply; await p.loadPhoneActivity();
    assert.equal(JSON.stringify(p.activityProfile), original);
  }
  p.request = async () => ({ profile: { pages: [['time']], autoScroll: 5 } });
  storage.setItem = () => { throw Error('Full'); }; await p.loadPhoneActivity();
  assert.equal(JSON.stringify(p.activityProfile), original);
  p.request = async () => ({ profile: null }); await p.loadPhoneActivity();
  assert.equal(p.activityProfile, null);
  assert.equal(records.has(activityKey('Indoor')), false);
  p.setup.mode = 'Boulder'; p.openDisplay(); assert.equal(p.activityProfile, null);
});

test('same profile reload does not reset alert continuity; changed profile does', () => {
  const { p, records } = harness();
  records.set(activityKey('Indoor'), JSON.stringify({ alerts: { timeMinutes: 5 } }));
  p.openDisplay();
  const count = p.resets;
  p.closeDisplay(); p.openDisplay();
  assert.equal(p.resets, count);
  p.displaySetting = ['autoScroll', '', [0, 3, 5]]; p.adjustActivity(1);
  assert.equal(p.activityProfile.autoScroll, 3);
  assert.equal(p.resets, count + 1);
});

test('HR presets skip incompatible limits and Off remains reachable from either side', () => {
  const { p } = harness();
  p.openDisplay();
  p.saveActivity({ alerts: { lowHr: 100 } });
  const actions = new Map(); p.text = () => {}; p.button = (label, _, action) => actions.set(label, action);
  p.displayAlertsView(); actions.get('High HR: Off')();
  p.adjustActivity(1);
  assert.equal(p.activityProfile.alerts.highHr, 120);
  p.displayAlertsView(); actions.get('Low HR: 100')();
  p.adjustActivity(1);
  assert.equal(p.activityProfile.alerts.lowHr, 100);
  p.adjustActivity(0); assert.equal(p.activityProfile.alerts.lowHr, 0);
  p.displayAlertsView(); actions.get('High HR: 120')();
  p.adjustActivity(0); assert.equal(p.activityProfile.alerts.highHr, 0);
});

test('late phone responses reject changed mode in-place, session change and lost foreground', async () => {
  for (const mutation of ['setupMode', 'setupModeWithSession', 'sessionMode', 'session', 'foreground', 'exit']) {
    const { p } = harness();
    if (mutation === 'sessionMode' || mutation === 'setupModeWithSession') p.session = { mode: 'Indoor' };
    p.openDisplay();
    let reply;
    p.request = () => new Promise(resolve => { reply = resolve; });
    const pending = p.loadPhoneActivity();
    if (mutation === 'setupMode' || mutation === 'setupModeWithSession') p.setup.mode = 'Outdoor';
    else if (mutation === 'sessionMode') p.session.mode = 'Outdoor';
    else if (mutation === 'session') p.session = { mode: 'Indoor' };
    else if (mutation === 'foreground') p.focusLost = true;
    else p.alive = false;
    reply({ profile: { pages: [['hr']] } }); await pending;
    assert.equal(p.activityProfile, null);
  }
});

test('local shortcut cycles skip Map for Indoor and keep unspecified Default absent during other edits', () => {
  const { p } = harness();
  p.openDisplay();
  p.displaySetting = ['autoScroll', 'Scroll', [0, 3, 5]];
  p.adjustActivity(1);
  assert.equal(Object.prototype.hasOwnProperty.call(p.activityProfile, 'shortcut'), false);
  const actions = new Map(); p.text = () => {}; p.button = (label, _, action) => actions.set(label, action);
  const visited = [];
  for (let i = 0; i < 6; i++) {
    actions.clear(); p.displayView();
    const key = [...actions.keys()].find(label => label.startsWith('Key:'));
    visited.push(key); actions.get(key)();
  }
  assert.equal(visited.some(label => label.includes('Map')), false);
  p.isWorkout = true; actions.clear(); p.displayView();
  assert.equal([...actions.keys()].some(label => label.startsWith('Key:')), false);
  p.displayMode = 'Outdoor'; p.isWorkout = false;
  p.saveActivity({ shortcut: 'Compass' }); actions.clear(); p.displayView(); actions.get('Key: Compass')();
  assert.equal(p.activityProfile.shortcut, 'Map');
});

test('stepped on-watch values saturate and Off works without changing phone-defined pages', () => {
  const { p } = harness();
  p.openDisplay(); p.saveActivity({ pages: [['hr', 'grade']] });
  p.displaySetting = ['autoScroll', 'Scroll', [0, 3, 5, 10, 15, 30]];
  for (let i = 0; i < 10; i++) p.adjustActivity(1);
  assert.equal(p.activityProfile.autoScroll, 30);
  p.adjustActivity(0); assert.equal(p.activityProfile.autoScroll, 0);
  assert.deepEqual(p.activityProfile.pages, [['hr', 'grade']]);
});


const outdoorControls = { autoLock: false, autoPitchFinish: true, leadFalls: false,
  startPhase: 'approach', backClimb: 'Edit last', backOther: 'Record pitch' };
const fullProfile = controls => ({ pages: [['hr', 'grade'], ['time']], autoScroll: 10,
  alerts: { lowHr: 80, highHr: 180, timeMinutes: 5 }, shortcut: 'Compass', maxHr: 190,
  ...(controls ? { controls } : {}) });

test('initial seed applies only present valid mode controls, preserves false and never mutates a current session', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor', 'Hangboard']) {
    for (const workout of [false, true]) {
      const { p } = harness();
      p.isWorkout = workout;
      p.setup = { mode, grade: '5.9', gpsEnabled: true, livePhone: true, liveMap: true, pressureAlert: true,
        auto: true, autoLock: true, backClimb: 'Climb' };
      p.activityMode = mode;
      p.activityProfile = { controls: { auto: false, ...outdoorControls } };
      const original = JSON.stringify(p.activityProfile);
      const expected = { ...p.setup, ...controlDefaults(mode, p.activityProfile.controls, workout) };
      p.seedControls();
      assert.deepEqual(p.setup, expected);
      assert.equal(JSON.stringify(p.activityProfile), original);
      p.session = { mode, auto: true, leadFalls: true };
      const before = JSON.stringify({ setup: p.setup, session: p.session });
      p.activityProfile.controls = { auto: true, leadFalls: false };
      p.seedControls();
      assert.equal(JSON.stringify({ setup: p.setup, session: p.session }), before);
    }
  }
  const { p } = harness();
  p.activityMode = 'Outdoor'; p.activityProfile = { controls: outdoorControls };
  const before = JSON.stringify(p.setup);
  p.seedControls();
  assert.equal(JSON.stringify(p.setup), before, 'a different mode profile is not applied');
});

test('explicit phone load clears old relevant setup controls when absent, without touching sharing or unrelated fields', async () => {
  for (const profile of [null, fullProfile(), fullProfile({ auto: false })]) {
    const { p } = harness();
    p.setup = { mode: 'Indoor', auto: true, autoLock: true, leadFalls: true, grade: '5.10a',
      gpsEnabled: true, livePhone: true, liveMap: true, pressureAlert: true };
    p.openDisplay();
    p.request = async () => ({ profile });
    await p.loadPhoneActivity();
    assert.equal(p.setup.auto, profile && profile.controls ? false : undefined);
    assert.equal(Object.hasOwn(p.setup, 'autoLock'), false);
    assert.equal(Object.hasOwn(p.setup, 'leadFalls'), false, 'missing Indoor fall preference returns to following Auto');
    assert.equal(p.setup.grade, '5.10a');
    for (const key of ['gpsEnabled', 'livePhone', 'liveMap', 'pressureAlert']) assert.equal(p.setup[key], true);
    assert.equal(p.view, 'display');
  }
  const { p } = harness();
  p.isWorkout = true;
  p.setup = { mode: 'Outdoor', ...outdoorControls, autoLock: true, backClimb: 'GPS pin' };
  p.openDisplay();
  p.request = async () => ({ profile: fullProfile({ autoPitchFinish: false }) });
  await p.loadPhoneActivity();
  assert.equal(p.setup.autoPitchFinish, false);
  assert.equal(p.setup.leadFalls, undefined);
  assert.equal(p.setup.startPhase, undefined);
  assert.equal(p.setup.autoLock, true);
  assert.equal(p.setup.backClimb, 'GPS pin');
});

test('Defaults save captures current relevant controls and preserves all phone display fields and workout-excluded settings', () => {
  for (const workout of [false, true]) {
    const h = harness(), { p, records } = h;
    const profile = validateActivity(fullProfile({ ...outdoorControls, autoLock: true, backClimb: 'Climb' }));
    records.set(activityKey('Outdoor'), JSON.stringify(profile));
    p.isWorkout = workout;
    p.setup = { mode: 'Outdoor', ...outdoorControls, auto: true, gpsEnabled: true, livePhone: true, pressureAlert: true };
    p.openDisplay(); h.click('Defaults');
    assert.equal(p.view, 'defaults');
    assert.equal(h.click('Save defaults'), true);
    const saved = readActivity(h.storage, 'Outdoor');
    const { controls, ...display } = saved;
    const { controls: oldControls, ...oldDisplay } = profile;
    assert.deepEqual(display, oldDisplay);
    assert.deepEqual(controlDefaults('Outdoor', controls, workout), controlDefaults('Outdoor', p.setup, workout));
    assert.equal(Object.hasOwn(controls, 'gpsEnabled'), false);
    assert.equal(Object.hasOwn(controls, 'auto'), false);
    if (workout) {
      assert.equal(controls.autoLock, oldControls.autoLock);
      assert.equal(controls.backClimb, oldControls.backClimb);
    } else assert.equal(controls.backClimb, 'Edit last');
    assert.equal(p.view, 'defaults');
    assert.ok(h.texts.some(line => line.text.includes('Saved for future starts')));
    h.click('Back'); assert.equal(p.view, 'display');
  }
});

test('save during a session changes only future defaults and clear preserves the session and all display data', async () => {
  const h = harness(), { p, records } = h;
  records.set(activityKey('Outdoor'), JSON.stringify(fullProfile(outdoorControls)));
  p.session = { mode: 'Outdoor', ...outdoorControls, leadFalls: true, gpsEnabled: true, livePhone: true, phase: 'climb' };
  p.setup = { mode: 'Outdoor', leadFalls: false };
  const before = JSON.stringify({ session: p.session, setup: p.setup });
  p.openDisplay(); h.click('Defaults');
  assert.ok(h.texts.some(line => line.text.includes('future starts only')));
  h.click('Save defaults');
  assert.equal(readActivity(h.storage, 'Outdoor').controls.leadFalls, true);
  h.click('Clear defaults');
  assert.equal(readActivity(h.storage, 'Outdoor').controls, undefined);
  assert.equal(JSON.stringify({ session: p.session, setup: p.setup }), before);
  p.show('display');
  p.request = async () => ({ profile: fullProfile({ leadFalls: false }) });
  await p.loadPhoneActivity();
  assert.equal(JSON.stringify({ session: p.session, setup: p.setup }), before);
});

test('prestart Clear removes relevant setup keys, preserves other profile data and handles an absent profile', () => {
  const h = harness(), { p, records } = h;
  records.set(activityKey('Outdoor'), JSON.stringify(fullProfile(outdoorControls)));
  p.setup = { mode: 'Outdoor', ...outdoorControls, auto: true, grade: '5.9', gpsEnabled: true, liveMap: true };
  p.openDisplay(); h.click('Defaults');
  const original = p.activityProfile;
  h.click('Clear defaults');
  assert.deepEqual(p.activityProfile, validateActivity({ ...original, controls: {} }));
  for (const key of Object.keys(outdoorControls)) assert.equal(Object.hasOwn(p.setup, key), false);
  assert.equal(p.setup.auto, true);
  assert.equal(p.setup.gpsEnabled, true);
  assert.equal(p.setup.liveMap, true);
  assert.equal(p.setup.grade, '5.9');
  const blank = harness();
  blank.p.setup.auto = true; blank.p.setup.autoLock = true;
  blank.p.openDisplay(); blank.click('Defaults'); blank.click('Clear defaults');
  assert.equal(blank.p.activityProfile, null);
  assert.equal(blank.records.has(activityKey('Indoor')), false);
  assert.equal(blank.p.setup.auto, undefined);
  assert.equal(blank.p.setup.autoLock, undefined);
});

test('verified readback gates local saves, clears and both phone writes and removals', async () => {
  for (const operation of ['save', 'clear', 'phoneWrite', 'phoneRemove']) {
    for (const failure of ['silent', 'readback']) {
      const h = harness(), { p, records, storage } = h;
      const key = activityKey('Indoor');
      records.set(key, JSON.stringify(fullProfile({ auto: true, autoLock: true })));
      p.setup.auto = false; p.setup.autoLock = false;
      p.openDisplay();
      const original = JSON.stringify(p.activityProfile), setup = JSON.stringify(p.setup);
      const get = storage.getItem, set = storage.setItem, remove = storage.removeItem;
      let written = false;
      storage.getItem = key => { if (written && failure === 'readback') throw Error('Readback failed'); return get(key); };
      storage.setItem = (key, value) => { written = true; if (failure !== 'silent') set(key, value); };
      storage.removeItem = key => { written = true; if (failure !== 'silent') remove(key); };
      if (operation.startsWith('phone')) {
        p.request = async () => ({ profile: operation === 'phoneRemove' ? null : fullProfile({ auto: false }) });
        await p.loadPhoneActivity();
      } else {
        h.click('Defaults');
        h.click(operation === 'clear' ? 'Clear defaults' : 'Save defaults');
      }
      assert.equal(JSON.stringify(p.activityProfile), original);
      assert.equal(JSON.stringify(p.setup), setup);
      assert.doesNotMatch(p.displayNotice, /previous kept/);
      assert.match(p.displayNotice, /failed/);
      assert.ok(h.texts.some(line => line.text.includes(p.displayNotice)));
    }
  }
});

test('damaged or unreadable stored profile cannot be overwritten by Defaults merging', () => {
  for (const clear of [false, true]) {
    const h = harness(), { p, records, storage } = h;
    const key = activityKey('Indoor');
    records.set(key, JSON.stringify(fullProfile({ auto: true })));
    p.openDisplay();
    const original = JSON.stringify(p.activityProfile);
    const damaged = '{"pages":[["unseen"]],"maxHr":199}';
    records.set(key, damaged);
    p.openDisplay(); h.click('Defaults');
    assert.equal(p.saveDefaults(clear), false);
    assert.equal(records.get(key), damaged);
    assert.equal(JSON.stringify(p.activityProfile), original);
    assert.match(p.displayNotice, /unavailable/);
    storage.getItem = () => { throw Error('Unreadable'); };
    assert.equal(p.saveDefaults(clear), false);
    assert.equal(records.get(key), damaged);
  }
  const h = harness();
  h.p.openDisplay(); h.click('Defaults');
  h.records.set(activityKey('Indoor'), JSON.stringify(fullProfile({ autoLock: true })));
  h.p.setup.auto = false;
  h.click('Save defaults');
  assert.deepEqual(h.p.activityProfile.pages, [['hr', 'grade'], ['time']], 'merge reads the latest profile instead of erasing unseen pages');
  assert.equal(h.p.activityProfile.maxHr, 190);
});

test('Defaults navigation invalidates pending phone replies and Load phone remains available with no profile', async () => {
  const h = harness(), { p } = h;
  p.openDisplay();
  assert.ok(h.buttons.some(button => button.text === 'Load phone'));
  let resolve;
  p.request = () => new Promise(done => { resolve = done; });
  const pending = p.loadPhoneActivity();
  h.click('Defaults');
  resolve({ profile: fullProfile({ auto: true }) });
  await pending;
  assert.equal(p.activityProfile, null);
  assert.equal(p.view, 'defaults');
  assert.equal(p.displayRequest, null);
  assert.equal(p.displayNotice, '');
  h.click('Back');
  assert.ok(h.buttons.some(button => button.text === 'Load phone'));
});

test('Display and Defaults fit round 480 with clear feedback and no overlapping rows or buttons', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    for (const workout of [false, true]) {
      const h = harness(), { p } = h;
      p.setup = { mode, auto: false, ...outdoorControls };
      p.isWorkout = workout;
      p.openDisplay();
      for (const view of ['display', 'defaults']) {
        p.show(view);
        for (const button of h.buttons) {
          assert.ok(button.y >= 0 && button.y + 52 <= 448);
          assert.ok(button.w >= 150);
          assert.ok(button.text.length * button.size * 0.54 <= button.w, button.text + ' label fits');
          for (const line of h.texts) assert.ok(line.y + line.size + 14 <= button.y || line.y >= button.y + 52, line.text + ' overlaps ' + button.text);
        }
        for (let i = 0; i < h.texts.length; i++) for (let j = i + 1; j < h.texts.length; j++) {
          const a = h.texts[i], b = h.texts[j];
          assert.ok(a.y + a.size + 14 <= b.y || b.y + b.size + 14 <= a.y, a.text + ' overlaps ' + b.text);
        }
        if (view === 'defaults') {
          const text = h.texts.map(line => line.text).join(' ');
          if (workout) assert.doesNotMatch(text, /Wrist lock|BACK climb|BACK other/);
          if (mode === 'Outdoor' && !workout) assert.match(text, /Edit last/);
          assert.equal(h.buttons.some(button => button.text === 'Save defaults'), true);
        }
      }
    }
  }
});


test('unset Defaults rows show effective Off, Rest and Normal without filling setup or creating saved controls', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    for (const workout of [false, true]) {
      const h = harness();
      h.p.setup = { mode, gpsEnabled: true, livePhone: true };
      const original = JSON.stringify(h.p.setup);
      h.p.isWorkout = workout;
      h.p.openDisplay(); h.click('Defaults');
      const rows = h.texts.filter(line => line.y >= 116 && line.y <= 302).map(line => line.text);
      assert.ok(rows.length > 0);
      assert.ok(rows.every(text => /: (Off|Rest|Normal|Follow Auto)$/.test(text)), rows.join(', '));
      if (mode === 'Indoor') assert.ok(rows.includes('Lead falls: Follow Auto'));
      if (mode === 'Boulder') assert.ok(!rows.some(text => text.startsWith('Lead falls:')));
      assert.ok(rows.every(text => !text.includes('Default')));
      if (mode === 'Outdoor') {
        assert.ok(rows.includes('Pitch finish: Off'));
        assert.ok(rows.includes('Lead falls: Off'));
        assert.ok(rows.includes('Start: Rest'));
        if (!workout) assert.ok(rows.includes('BACK climb: Normal'));
      }
      h.click('Save defaults');
      assert.equal(h.p.activityProfile.controls, undefined, 'ordinary absent controls keep their sparse save semantics');
      assert.equal(JSON.stringify(h.p.setup), original);
    }
  }
});

test('legacy Outdoor behavior is displayed and captured for future starts without overriding explicit false or BACK actions', () => {
  for (const workout of [false, true]) {
    for (const running of [false, true]) {
      const h = harness();
      h.p.isWorkout = workout;
      const source = { mode: 'Outdoor', auto: true, autoPitchFinish: false, backShortcut: 'Edit last', backOther: 'Off' };
      if (running) h.p.session = source;
      else h.p.setup = source;
      const original = JSON.stringify(source);
      h.p.openDisplay(); h.click('Defaults');
      const text = h.texts.map(line => line.text).join(' ');
      assert.match(text, /Pitch finish: Off/);
      assert.match(text, /Lead falls: On/);
      if (!workout) {
        assert.match(text, /BACK climb: Edit last/);
        assert.match(text, /BACK other: Off/);
      } else assert.doesNotMatch(text, /BACK climb|BACK other/);
      h.click('Save defaults');
      assert.deepEqual(h.p.activityProfile.controls, { autoPitchFinish: false, leadFalls: true,
        ...(workout ? {} : { backClimb: 'Edit last', backOther: 'Off' }) });
      assert.equal(JSON.stringify(source), original);
      if (running) {
        h.click('Clear defaults');
        assert.equal(JSON.stringify(source), original);
        assert.equal(h.p.activityProfile.controls, undefined);
      }
    }
  }
});

test('legacy fallback applies only when relevant and valid, and explicit false remains false', () => {
  const h = harness();
  h.p.setup = { mode: 'Outdoor', auto: true, autoPitchFinish: false, leadFalls: false,
    backShortcut: 'GPS pin', backClimb: 'Normal' };
  h.p.openDisplay(); h.click('Defaults');
  const text = h.texts.map(line => line.text).join(' ');
  assert.match(text, /Pitch finish: Off/);
  assert.match(text, /Lead falls: Off/);
  assert.match(text, /BACK climb: Normal/);
  assert.match(text, /BACK other: GPS pin/);
  h.click('Save defaults');
  assert.deepEqual(h.p.activityProfile.controls, { autoPitchFinish: false, leadFalls: false, backClimb: 'Normal', backOther: 'GPS pin' });
  for (const mode of ['Indoor', 'Boulder']) {
    const other = harness();
    other.p.setup = { mode, auto: false, backShortcut: 'Edit last' };
    other.p.openDisplay(); other.click('Defaults'); other.click('Save defaults');
    assert.deepEqual(other.p.activityProfile.controls, { auto: false });
  }
  const invalid = harness();
  invalid.p.setup = { mode: 'Outdoor', auto: false, backShortcut: 'PRIVATE' };
  const original = JSON.stringify(invalid.p.setup);
  invalid.p.openDisplay(); invalid.click('Defaults'); invalid.click('Save defaults');
  assert.equal(invalid.p.activityProfile.controls, undefined);
  assert.equal(JSON.stringify(invalid.p.setup), original);
  assert.ok(!JSON.stringify(invalid.p.activityProfile).includes('PRIVATE'));
});


function outdoorNutrition(h, minutes = 0) {
  h.p.session = createSession('Outdoor', 1000);
  h.p.session.nutritionMinutes = minutes;
  h.p.nutritionInitializations = 0;
  h.p.persists = 0;
  h.p.initializeNutrition = function () { this.nutritionInitializations++; };
  h.p.persist = function () { this.persists++; };
}

test('verified phone nutrition loads apply only actual changes to a current Outdoor session including reset', async () => {
  const h = harness();
  outdoorNutrition(h, 30);
  h.p.openDisplay();
  for (const minutes of [6, 6, 90, 0, 0]) {
    const before = h.p.session.nutritionMinutes;
    const calls = h.p.persists;
    h.p.request = async () => ({ profile: minutes ? { alerts: { nutritionMinutes: minutes } } : null });
    await h.p.loadPhoneActivity();
    assert.equal(h.p.session.nutritionMinutes, minutes);
    assert.equal(h.p.persists, calls + (before === minutes ? 0 : 1));
    assert.equal(h.p.nutritionInitializations, h.p.persists);
  }
  for (const mode of ['Indoor', 'Boulder']) {
    const other = harness();
    outdoorNutrition(other, 30);
    other.p.session.mode = mode;
    other.p.openDisplay();
    other.p.request = async () => ({ profile: { alerts: { nutritionMinutes: 10 } } });
    await other.p.loadPhoneActivity();
    assert.equal(other.p.session.nutritionMinutes, 30);
    assert.equal(other.p.persists, 0);
  }
});

test('nutrition minute editor uses active override, supports Off and 90 and preserves the original return flow', () => {
  const h = harness();
  outdoorNutrition(h, 0);
  h.p.view = 'outdoorControls';
  h.p.displayReturn = 'menu';
  h.p.editNutrition();
  assert.equal(h.p.view, 'displayEdit');
  assert.equal(h.p.displaySetting[0], 'nutritionMinutes');
  assert.equal(h.p.displayReturn, 'menu');
  for (const expected of [...Array.from({ length: 56 }, (_, i) => i + 5), 90]) {
    h.click('+');
    assert.equal(h.p.session.nutritionMinutes, expected);
    assert.equal(h.p.activityProfile.alerts.nutritionMinutes, expected);
  }
  const calls = h.p.persists;
  h.click('+');
  assert.equal(h.p.persists, calls);
  h.click('−');
  assert.equal(h.p.session.nutritionMinutes, 60);
  h.click('Off');
  assert.equal(h.p.session.nutritionMinutes, 0);
  assert.equal(Object.hasOwn(h.p.activityProfile.alerts, 'nutritionMinutes'), false);
  const offCalls = h.p.persists;
  h.click('Off');
  assert.equal(h.p.persists, offCalls);
  h.click('Back');
  assert.equal(h.p.view, 'outdoorControls');
  h.p.editNutrition();
  h.p.closeDisplayEdit();
  assert.equal(h.p.view, 'outdoorControls', 'physical Back uses the same return method');

  h.p.openDisplay();
  h.p.show('displayAlerts');
  h.click('Nutrition: Off');
  h.click('Back');
  assert.equal(h.p.view, 'displayAlerts');
  h.click('Back');
  assert.equal(h.p.view, 'display');
  h.p.displaySetting = ['autoScroll', 'Scroll', [0, 3, 5]];
  h.p.show('displayEdit');
  h.click('Back');
  assert.equal(h.p.view, 'display');
});

test('other display settings and future control defaults never clear an active nutrition override', () => {
  const h = harness();
  outdoorNutrition(h, 45);
  h.p.openDisplay();
  for (const setting of [
    ['timeMinutes', 'Time', [0, 1, 5]],
    ['autoScroll', 'Scroll', [0, 3, 5]],
  ]) {
    h.p.displaySetting = setting;
    h.p.adjustActivity(1);
    assert.equal(h.p.session.nutritionMinutes, 45);
  }
  h.p.saveDefaults();
  h.p.saveDefaults(true);
  assert.equal(h.p.session.nutritionMinutes, 45);
  assert.equal(h.p.persists, 0);
  h.p.saveActivity(null);
  h.p.saveDefaults(true);
  assert.equal(h.p.session.nutritionMinutes, 45);
  assert.equal(h.p.persists, 0);
  h.p.saveActivity(null, true);
  assert.equal(h.p.session.nutritionMinutes, 0);
  assert.equal(h.p.persists, 1);
});

test('failed and stale phone nutrition loads never change the active override', async () => {
  for (const failure of ['invalid', 'write', 'readback', 'focus', 'replacement']) {
    const h = harness();
    outdoorNutrition(h, 30);
    h.p.openDisplay();
    let resolve;
    h.p.request = () => new Promise(done => { resolve = done; });
    const pending = h.p.loadPhoneActivity();
    if (failure === 'write') h.storage.setItem = () => {};
    if (failure === 'readback') h.storage.getItem = () => { throw Error('Read failed'); };
    if (failure === 'focus') h.p.focusLost = true;
    if (failure === 'replacement') h.p.session = { ...h.p.session };
    resolve({ profile: { alerts: { nutritionMinutes: failure === 'invalid' ? 61 : 10 } } });
    await pending;
    assert.equal(h.p.session.nutritionMinutes, 30);
    assert.equal(h.p.persists, 0);
  }
  const h = harness();
  outdoorNutrition(h, 30);
  h.p.editNutrition();
  h.storage.setItem = () => { throw Error('Full'); };
  h.click('+');
  assert.equal(h.p.session.nutritionMinutes, 30);
  assert.equal(h.p.persists, 0);
});

test('nutrition is offered only Outdoor and all alert controls fit round 480 at maximum values', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const h = harness();
    h.p.setup.mode = mode;
    h.p.openDisplay();
    h.p.saveActivity({ alerts: { lowHr: 30, highHr: 240, timeMinutes: 1440, distanceM: 100000, ascentM: 100000, nutritionMinutes: 90 } });
    h.p.show('displayAlerts');
    assert.equal(h.buttons.some(button => button.text.startsWith('Nutrition:')), mode === 'Outdoor');
    for (const button of h.buttons) {
      assert.ok(button.w >= 150);
      assert.ok(button.text.length * button.size * 0.54 <= button.w, button.text);
      assert.ok(button.y + 52 <= 448);
      for (const line of h.texts) {
        assert.ok(line.y + line.size + 14 <= button.y || line.y >= button.y + 52);
      }
    }
    for (let i = 0; i < h.buttons.length; i++) {
      for (let j = i + 1; j < h.buttons.length; j++) {
        const a = h.buttons[i], b = h.buttons[j];
        assert.ok(a.y + 52 <= b.y || b.y + 52 <= a.y || a.x + a.w <= b.x || b.x + b.w <= a.x);
      }
    }
    if (mode !== 'Outdoor') {
      const view = h.p.view;
      h.p.editNutrition();
      assert.equal(h.p.view, view);
    }
  }
});


test('Outdoor Mountain alert navigation edits bounded presets and returns to Mountain without changing legacy alerts', () => {
  const h = harness(), p = h.p;
  p.setup = { mode: 'Outdoor', mountain: true, startPhase: 'approach' }; p.openDisplay();
  p.saveActivity({ pages: [['hr', 'grade']], alerts: { timeMinutes: 5, distanceM: 1000, nutritionMinutes: 30 } });
  p.render(); h.click('Alerts: 3'); h.click('Mountain');
  assert.equal(p.view, 'mountainAlerts');
  h.click('Auto lap: Off'); assert.equal(p.view, 'displayEdit');
  for (const expected of [100, 250, 500, 1000]) { h.click('+'); assert.equal(p.activityProfile.alerts.autoLapM, expected); }
  h.click('Back'); assert.equal(p.view, 'mountainAlerts');
  h.click('Low speed: Off'); h.click('+'); h.click('Back');
  assert.equal(p.activityProfile.alerts.lowSpeed, 1);
  h.click('High speed: Off'); h.click('+');
  assert.equal(p.activityProfile.alerts.highSpeed, 2);
  h.click('Back'); h.click('Low speed: 1'); h.click('+');
  assert.equal(p.activityProfile.alerts.lowSpeed, 1);
  h.click('Off'); assert.equal(Object.hasOwn(p.activityProfile.alerts, 'lowSpeed'), false);
  h.click('Back'); h.click('Low cadence: Off'); h.click('+'); h.click('Back');
  h.click('High cadence: Off'); h.click('+');
  assert.equal(p.activityProfile.alerts.highCadence, 30);
  h.click('Back'); h.click('Back'); assert.equal(p.view, 'displayAlerts');
  assert.equal(p.activityProfile.alerts.timeMinutes, 5);
  assert.equal(p.activityProfile.alerts.distanceM, 1000);
  assert.equal(p.activityProfile.alerts.nutritionMinutes, 30);
  assert.deepEqual(p.activityProfile.pages, [['hr', 'grade']]);
});

test('Mountain alert clear is explicit, selective, cancelable and rejects stale confirmations', () => {
  const h = harness(), p = h.p;
  p.setup.mode = 'Outdoor'; p.openDisplay();
  const profile = { pages: [['time']], autoScroll: 5, shortcut: 'Map', controls: { startPhase: 'approach' }, maxHr: 190,
    alerts: { autoLapM: 500, lowSpeed: 2, highSpeed: 10, lowCadence: 60, highCadence: 180, lowHr: 90, highHr: 180, distanceM: 1000, nutritionMinutes: 30 } };
  p.saveActivity(profile); p.show('displayAlerts'); h.click('Mountain');
  const before = JSON.stringify(p.activityProfile);
  h.click('Clear alerts'); const stale = h.buttons.find(button => button.text === 'Clear').action;
  assert.equal(JSON.stringify(p.activityProfile), before);
  h.click('Cancel'); stale(); assert.equal(JSON.stringify(p.activityProfile), before);
  h.click('Clear alerts');
  const lost = h.buttons.find(button => button.text === 'Clear').action;
  p.focusLost = true; lost(); assert.equal(JSON.stringify(p.activityProfile), before); p.focusLost = false;
  h.click('Clear');
  const expected = validateActivity(profile);
  for (const key of ['autoLapM', 'lowSpeed', 'highSpeed', 'lowCadence', 'highCadence']) delete expected.alerts[key];
  assert.deepEqual(p.activityProfile, expected);
  assert.equal(p.mountainClear, null);
  assert.equal(h.records.get(activityKey('Outdoor')), JSON.stringify(expected));
});

test('Mountain alert failed writes remain visible and retain settings for retry', () => {
  const h = harness(), p = h.p;
  p.setup.mode = 'Outdoor'; p.openDisplay(); p.saveActivity({ alerts: { autoLapM: 500, timeMinutes: 5 } });
  p.show('displayAlerts'); h.click('Mountain'); h.click('Clear alerts');
  const original = h.storage.setItem;
  h.storage.setItem = () => { throw Error('Full'); }; h.click('Clear');
  assert.equal(p.activityProfile.alerts.autoLapM, 500);
  assert.ok(h.texts.some(line => line.text === 'Save failed · retry'));
  h.storage.setItem = original; h.click('Clear');
  assert.equal(Object.hasOwn(p.activityProfile.alerts, 'autoLapM'), false);
  assert.equal(p.activityProfile.alerts.timeMinutes, 5);
});

test('Mountain alert controls and editor titles fit round 480 and remain Outdoor-only', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const h = harness(), p = h.p; p.setup.mode = mode; p.openDisplay(); p.show('displayAlerts');
    assert.equal(h.buttons.some(button => button.text === 'Mountain'), mode === 'Outdoor');
    if (mode !== 'Outdoor') continue;
    p.saveActivity({ alerts: { autoLapM: 100000, lowSpeed: 59, highSpeed: 60, lowCadence: 299, highCadence: 300 } });
    h.click('Mountain');
    for (const button of h.buttons) {
      assert.ok(button.text.length * button.size * 0.54 <= button.w, button.text);
      assert.ok(button.y + 52 <= 448);
      for (const line of h.texts) assert.ok(line.y + line.size + 14 <= button.y || line.y >= button.y + 52, line.text + ' / ' + button.text);
    }
    for (let i = 0; i < h.buttons.length; i++) for (const b of h.buttons.slice(i + 1)) {
      const a = h.buttons[i]; assert.ok(a.y + 52 <= b.y || b.y + 52 <= a.y || a.x + a.w <= b.x || b.x + b.w <= a.x);
    }
    h.click('High cadence: 300');
    assert.ok(h.texts.some(line => line.text === 'HIGH CADENCE (STEPS/MIN)' && line.size === 19));
    h.click('+'); assert.equal(p.activityProfile.alerts.highCadence, 300);
  }
});


test('Mountain initial seed, explicit phone loads and Clear preserve Approach or deliberate Rest', async () => {
  for (const phase of [undefined, 'approach', 'rest']) {
    for (const reply of [null, { pages: [['hr']], controls: {} }, { controls: { startPhase: 'rest' } }]) {
      const h = harness(), p = h.p;
      p.setup = { mode: 'Outdoor', mountain: true, ...(phase ? { startPhase: phase } : {}) };
      p.activityMode = 'Outdoor'; p.activityProfile = validateActivity({ controls: { startPhase: 'rest' } });
      p.seedControls(); assert.equal(p.setup.startPhase, phase || 'approach');
      p.openDisplay(); p.request = async () => ({ profile: reply });
      await p.loadPhoneActivity();
      assert.equal(p.setup.startPhase, phase || 'approach');
      assert.equal(p.setup.mountain, true);
      p.show('defaults'); p.saveDefaults(true);
      assert.equal(p.setup.startPhase, phase || 'approach');
      assert.equal(p.setup.mountain, true);
    }
  }
});


test('Display Alerts launches Voice centered or beside Mountain with existing Back and nutrition intact', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const h = harness(); h.p.setup.mode = mode; h.p.openDisplay(); h.p.show('displayAlerts');
    const voice = h.buttons.find(button => button.text === 'Voice');
    assert.ok(voice); assert.equal(voice.y, 303);
    assert.deepEqual([voice.x, voice.w], mode === 'Outdoor' ? [245, 155] : [140, 200]);
    const mountain = h.buttons.find(button => button.text === 'Mountain');
    if (mode === 'Outdoor') {
      assert.deepEqual([mountain.x, mountain.w, mountain.y], [80, 155, 303]);
      assert.ok(mountain.x + mountain.w <= voice.x);
      assert.ok(h.texts.some(text => text.text === 'Nutrition uses active time · 0 is Off'));
    } else assert.equal(mountain, undefined);
    assert.ok(h.buttons.some(button => button.text === 'Back'));
    h.click('Voice'); assert.equal(h.p.view, 'voice'); assert.equal(h.records.has('climb-voice'), false);
  }
});

test('Voice launch ignores changed Display session setup mode and foreground ownership', () => {
  for (const change of ['session', 'setup', 'mode', 'view', 'foreground', 'dead']) {
    const h = harness(); h.p.openDisplay(); h.p.show('displayAlerts');
    const action = h.buttons.find(button => button.text === 'Voice').action;
    if (change === 'session') h.p.session = { mode: 'Indoor' };
    if (change === 'setup') h.p.setup = { mode: 'Indoor' };
    if (change === 'mode') h.p.setup.mode = 'Outdoor';
    if (change === 'view') h.p.view = 'display';
    if (change === 'foreground') h.p.focusLost = true;
    if (change === 'dead') h.p.alive = false;
    const before = h.p.view; action(); assert.equal(h.p.view, before, change);
  }
});


test('Indoor watch seed summary save and clear retain independent lead falls in normal and Workout defaults', () => {
  for (const workout of [false, true]) for (const [auto, leadFalls] of [[false, true], [true, false], [false, undefined], [true, undefined]]) {
    const h = harness(), { p } = h;
    p.isWorkout = workout;
    const controls = { auto, ...(leadFalls === undefined ? {} : { leadFalls }) };
    const original = validateActivity(fullProfile(controls));
    h.records.set(activityKey('Indoor'), JSON.stringify(original));
    p.setup = { mode: 'Indoor', grade: '5.9' };
    p.openDisplay(); p.seedControls();
    assert.equal(p.setup.auto, auto);
    assert.equal(Object.hasOwn(p.setup, 'leadFalls'), leadFalls !== undefined);
    assert.equal(p.setup.leadFalls, leadFalls);
    const before = JSON.stringify(p.setup);
    h.click('Defaults');
    assert.ok(h.texts.some(row => row.text === 'Lead falls: ' + (leadFalls === undefined ? 'Follow Auto' : leadFalls ? 'On' : 'Off')));
    h.click('Save defaults');
    const saved = readActivity(h.storage, 'Indoor');
    assert.deepEqual(saved.controls, controls);
    assert.deepEqual(saved.pages, original.pages); assert.deepEqual(saved.alerts, original.alerts);
    assert.equal(JSON.stringify(p.setup), before);
    h.click('Clear defaults');
    assert.equal(readActivity(h.storage, 'Indoor').controls, undefined);
    assert.equal(Object.hasOwn(p.setup, 'leadFalls'), false);
    assert.equal(Object.hasOwn(p.setup, 'auto'), false);
    assert.equal(p.setup.grade, '5.9');
  }
});

test('explicit phone load applies Indoor lead falls or restores missing follow-Auto without altering active sessions', async () => {
  for (const workout of [false, true]) for (const leadFalls of [undefined, false, true]) {
    const h = harness(), { p } = h;
    p.isWorkout = workout;
    p.setup = { mode: 'Indoor', auto: true, leadFalls: true };
    p.openDisplay();
    const profile = fullProfile({ auto: false, ...(leadFalls === undefined ? {} : { leadFalls }) });
    p.request = async () => ({ profile }); await p.loadPhoneActivity();
    assert.equal(p.setup.auto, false); assert.equal(p.setup.leadFalls, leadFalls);
    assert.equal(Object.hasOwn(p.setup, 'leadFalls'), leadFalls !== undefined);
    p.session = Object.assign(createSession('Indoor', 1000, { discipline: 'lead' }), { auto: true, leadFalls: false });
    p.openDisplay();
    const before = JSON.stringify(p.session);
    p.request = async () => ({ profile: fullProfile({ auto: false, leadFalls: true }) }); await p.loadPhoneActivity();
    assert.equal(JSON.stringify(p.session), before);
    h.click('Defaults'); h.click('Save defaults');
    assert.deepEqual(readActivity(h.storage, 'Indoor').controls, { auto: true, leadFalls: false });
    h.click('Clear defaults');
    assert.equal(JSON.stringify(p.session), before);
    assert.equal(readActivity(h.storage, 'Indoor').controls, undefined);
  }
});
