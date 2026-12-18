import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { activityFields, validateActivity, activityKey, readActivity, shortcutActions } from '../common/activity.js';

const source = readFileSync(new URL('../common/display-view.js', import.meta.url), 'utf8');
function harness() {
  const records = new Map();
  const storage = { getItem: key => records.get(key), setItem: (key, value) => records.set(key, value), removeItem: key => records.delete(key) };
  const views = new Function('storage', 'activityFields', 'validateActivity', 'activityKey', 'readActivity', 'shortcutActions',
    source.replace(/^import .*;\n/gm, '').replace('export const displayViews', 'const displayViews') + '\nreturn displayViews;')(
    storage, activityFields, validateActivity, activityKey, readActivity, shortcutActions);
  const p = Object.assign({}, views, { alive: true, setup: { mode: 'Indoor' }, view: 'setup', dataState: { page: 4 }, resets: 0,
    resetActivityAlerts() { this.resets++; }, foreground() { return !this.focusLost; }, render() {}, show(view) { this.view = view; } });
  return { p, records, storage };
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
