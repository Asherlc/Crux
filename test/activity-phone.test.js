import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as activity from '../common/activity.js';
import * as companion from '../common/companion.js';
import { journalView, savedPinsView } from '../setting/journal.js';
import { courseView } from '../setting/course-view.js';
import { sessionPerformance, trainingView } from '../setting/performance.js';
import { cropView } from '../setting/crop-view.js';
import { inProgressView, savePaused, clearPaused } from '../setting/in-progress.js';
import { logbookView, activityDetails } from '../setting/logbook.js';
import { compareView } from '../setting/compare.js';
import { lapsView } from '../setting/laps.js';
import { inspectorView } from '../setting/inspector.js';
import { programView } from '../setting/programs.js';
import { scheduleView } from '../setting/schedule.js';
import { routeEditor } from '../setting/route-editor.js';
import * as programStorage from '../common/programs.js';

function storage() {
  const data = new Map();
  return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}
const source = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/^import .*;\n/gm, '').replace(/export /g, '');
const draftKey = mode => 'crux-activity-draft-' + mode;
const alertLabels = {
  lowHr: 'Low HR (bpm, 30–240, 0 off)', highHr: 'High HR (bpm, 30–240, 0 off)',
  timeMinutes: 'Time interval (minutes, 1–1440, 0 off)', distanceM: 'Distance interval (m, 1–100000, 0 off)', ascentM: 'Ascent interval (m, 1–100000, 0 off)',
};

function nativePage(store, root = false) {
  const node = type => (props, children = []) => ({ type, props, children });
  const native = { Section: node('Section'), View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput') };
  const dependencies = { ...activity, ...native };
  const activityView = new Function(...Object.keys(dependencies), source('../setting/activity.js') + '\nreturn activityView;')(...Object.values(dependencies));
  let definition;
  if (root) {
    const imports = { ...native, ...companion, ...programStorage, activityView, journalView, savedPinsView, courseView, routeEditor, sessionPerformance, trainingView, cropView, inProgressView, logbookView, activityDetails, compareView, lapsView, inspectorView, programView, scheduleView, AppSettingsPage: value => { definition = value; } };
    new Function(...Object.keys(imports), source('../setting/index.js'))(...Object.values(imports));
  }
  const render = () => {
    const nodes = [];
    const walk = value => { if (value && typeof value === 'object') { nodes.push(value); (value.children || []).forEach(walk); } };
    walk(root ? definition.build({ settingsStorage: store }) : activityView(store)); return nodes;
  };
  return {
    render,
    click(label) {
      const button = render().find(node => node.type === 'Button' && node.props.label.replace(/^✓ /, '') === label);
      assert.ok(button, 'Missing button ' + label); button.props.onClick();
    },
    input(label, value) {
      const input = render().find(node => node.type === 'TextInput' && node.props.label === label);
      assert.ok(input, 'Missing input ' + label); input.props.onChange(value);
    },
  };
}

test('Watch maximum HR is an explicit per-mode draft, validates decimals and clears to absent device default', () => {
  const store = storage(); const ui = nativePage(store);
  const label = 'Maximum HR (bpm, 100–240, blank uses watch zones)';
  ui.click('Options'); ui.input(label, '190');
  assert.equal(activity.readActivity(store, 'Indoor'), null);
  assert.equal(JSON.parse(store.getItem(draftKey('Indoor'))).maxHr, '190');
  ui.click('Save Indoor'); assert.equal(activity.readActivity(store, 'Indoor').maxHr, 190);
  const saved = store.getItem(activity.activityKey('Indoor'));
  for (const raw of ['1e2', '0xff', '190.5', '99', '241', 'NaN', ' 190']) {
    ui.input(label, raw); ui.click('Save Indoor'); assert.equal(store.getItem(activity.activityKey('Indoor')), saved);
    assert.equal(JSON.parse(store.getItem(draftKey('Indoor'))).maxHr, raw);
  }
  ui.input(label, '200'); ui.click('Boulder'); ui.click('Options');
  assert.equal(ui.render().find(node => node.props.label === label).props.value, '');
  ui.input(label, '180'); ui.click('Save Boulder'); assert.equal(activity.readActivity(store, 'Boulder').maxHr, 180);
  ui.click('Indoor'); ui.click('Options'); assert.equal(ui.render().find(node => node.props.label === label).props.value, '200');
  ui.click('Use watch zones'); assert.equal(activity.readActivity(store, 'Indoor').maxHr, 190);
  ui.click('Save Indoor'); assert.equal(Object.hasOwn(activity.readActivity(store, 'Indoor'), 'maxHr'), false);
  assert.equal(activity.readActivity(store, 'Boulder').maxHr, 180);
  ui.input(label, '100'); ui.click('Save Indoor'); assert.equal(activity.readActivity(store, 'Indoor').maxHr, 100);
  ui.input(label, ''); ui.click('Save Indoor'); assert.equal(Object.hasOwn(activity.readActivity(store, 'Indoor'), 'maxHr'), false);
  assert.ok(ui.render().some(node => node.children.some(value => typeof value === 'string' && value.includes('50%, 60%, 70%, 80% and 90%'))));
});

test('native Heart field picker exposes appended Zone load without changing legacy fields', () => {
  const store = storage(); const ui = nativePage(store);
  ui.click('Add page'); ui.click('Edit field 1 · HR now'); ui.click('Heart'); ui.click('More fields');
  ui.click('Use Zone load'); ui.click('Save Indoor');
  assert.deepEqual(activity.readActivity(store, 'Indoor').pages, [['zoneLoad']]);
  assert.equal(Object.hasOwn(activity.readActivity(store, 'Indoor'), 'maxHr'), false);
});

test('native page editor creates, resizes, picks grouped fields, reorders and removes pages with explicit save', () => {
  const store = storage();
  const ui = nativePage(store);
  assert.equal(activity.readActivity(store, 'Indoor'), null);
  ui.click('Add page'); ui.click('6');
  assert.equal(JSON.parse(store.getItem(draftKey('Indoor'))).pages[0].length, 6);
  ui.click('Edit field 1 · HR now'); ui.click('Terrain');
  assert.ok(ui.render().filter(node => node.type === 'Button' && node.props.label.startsWith('Use ')).length <= 6);
  const field = activity.activityFields.find(field => field.id === 'nativeDistance');
  while (!ui.render().some(node => node.props.label === 'Use ' + field.label)) ui.click('More fields');
  ui.click('Use ' + field.label);
  assert.equal(JSON.parse(store.getItem(draftKey('Indoor'))).pages[0][0], 'nativeDistance');
  const cells = ui.render().filter(node => node.type === 'View' && node.props.style?.boxSizing === 'border-box');
  assert.equal(cells.length, 6); assert.ok(cells.every(node => node.props.style.width === '100%'));
  assert.ok(ui.render().some(node => node.children.includes('Vertical speed, Speed, Avg speed and Native distance require Crux Workout focus.')));
  ui.click('Add page'); ui.click('Move page earlier');
  assert.equal(JSON.parse(store.getItem(draftKey('Indoor'))).pages[0].length, 1);
  ui.click('Remove page');
  assert.equal(JSON.parse(store.getItem(draftKey('Indoor'))).pages.length, 1);
  assert.equal(activity.readActivity(store, 'Indoor'), null);
  ui.click('Save Indoor');
  const saved = activity.readActivity(store, 'Indoor');
  assert.equal(saved.pages[0][0], 'nativeDistance');
  assert.equal(Object.hasOwn(saved, 'shortcut'), false);
  assert.ok(ui.render().some(node => node.children.some(text => typeof text === 'string' && text.includes('Display > Load phone'))));
});

test('page editor bounds six pages and keeps unsaved mode drafts independent', () => {
  const store = storage();
  const ui = nativePage(store);
  for (let i = 0; i < 6; i++) ui.click('Add page');
  assert.ok(!ui.render().some(node => node.props.label === 'Add page'));
  ui.click('Outdoor');
  assert.equal(store.getItem(draftKey('Outdoor')), undefined);
  ui.click('Add page'); ui.click('2');
  ui.click('Indoor');
  assert.equal(JSON.parse(store.getItem(draftKey('Indoor'))).pages.length, 6);
  ui.click('Save Indoor');
  ui.click('Outdoor');
  assert.equal(JSON.parse(store.getItem(draftKey('Outdoor'))).pages[0].length, 2);
  assert.equal(activity.readActivity(store, 'Outdoor'), null);
  ui.click('Save Outdoor');
  assert.equal(activity.readActivity(store, 'Outdoor').pages.length, 1);
  ui.click('Reset Outdoor'); ui.click('Cancel reset');
  assert.ok(activity.readActivity(store, 'Outdoor'));
  ui.click('Reset Outdoor'); ui.click('Confirm reset Outdoor');
  assert.equal(activity.readActivity(store, 'Outdoor'), null);
  assert.equal(store.getItem(draftKey('Outdoor')), undefined);
  assert.equal(activity.readActivity(store, 'Indoor').pages.length, 6);
});

test('numeric drafts preserve typed input and reject nondecimal numbers on Save without touching saved profiles', () => {
  const store = storage();
  const ui = nativePage(store);
  ui.click('Save Indoor');
  const original = store.getItem(activity.activityKey('Indoor'));
  ui.click('Options'); ui.click('5');
  for (const value of ['1e2', '0xff', '-', '1.', ' 100', '100 ', 'NaN', 'Infinity', '+100']) {
    ui.input(alertLabels.highHr, value);
    assert.equal(JSON.parse(store.getItem(draftKey('Indoor'))).alerts.highHr, value);
    assert.equal(ui.render().find(node => node.props.label === alertLabels.highHr).props.value, value);
    ui.click('Save Indoor');
    assert.equal(store.getItem(activity.activityKey('Indoor')), original);
    assert.match(store.getItem('crux-activity-editor'), /decimal digits only/);
  }
  ui.input(alertLabels.highHr, '150'); ui.input(alertLabels.lowHr, '160');
  ui.click('Save Indoor');
  assert.equal(store.getItem(activity.activityKey('Indoor')), original);
  ui.input(alertLabels.lowHr, '60');
  ui.input(alertLabels.timeMinutes, '10'); ui.input(alertLabels.distanceM, '1000'); ui.input(alertLabels.ascentM, '50');
  ui.click('Save Indoor');
  assert.deepEqual(activity.readActivity(store, 'Indoor').alerts, { lowHr: 60, highHr: 150, timeMinutes: 10, distanceM: 1000, ascentM: 50 });
  assert.equal(activity.readActivity(store, 'Indoor').autoScroll, 5);
  ui.input(alertLabels.lowHr, ''); ui.click('Save Indoor');
  assert.equal(activity.readActivity(store, 'Indoor').alerts.lowHr, 0);
});

test('native shortcut selector respects modes, absent Default and independent saved profiles', () => {
  const store = storage();
  const ui = nativePage(store);
  ui.click('Options');
  assert.ok(!ui.render().some(node => node.props.label === 'Map'));
  ui.click('Music'); ui.click('Save Indoor');
  assert.equal(activity.readActivity(store, 'Indoor').shortcut, 'Music');
  assert.ok(ui.render().some(node => node.children.some(text => typeof text === 'string' && text.includes('Music asks for confirmation') && text.includes('may interrupt tracking'))));
  ui.click('Outdoor'); ui.click('Options'); ui.click('Map'); ui.click('Save Outdoor');
  assert.equal(activity.readActivity(store, 'Outdoor').shortcut, 'Map');
  ui.click('Boulder'); ui.click('Options'); ui.click('Data'); ui.click('Save Boulder');
  assert.equal(activity.readActivity(store, 'Boulder').shortcut, 'Data');
  ui.click('Indoor'); ui.click('Options'); ui.click('Default'); ui.click('Save Indoor');
  assert.equal(Object.hasOwn(activity.readActivity(store, 'Indoor'), 'shortcut'), false);
  assert.equal(activity.readActivity(store, 'Outdoor').shortcut, 'Map');
});

test('malformed profile/draft has scoped recovery and confirmed per-mode Reset', () => {
  const store = storage();
  store.setItem(activity.activityKey('Indoor'), '{bad');
  store.setItem(activity.activityKey('Outdoor'), JSON.stringify(activity.validateActivity({ pages: [['grade']] })));
  const ui = nativePage(store);
  ui.click('Start new draft'); ui.click('Save Indoor');
  assert.deepEqual(activity.readActivity(store, 'Indoor').pages, []);
  store.setItem(draftKey('Indoor'), '{bad');
  ui.click('Reset Indoor');
  assert.equal(store.getItem(draftKey('Indoor')), '{bad');
  ui.click('Confirm reset Indoor');
  assert.equal(activity.readActivity(store, 'Indoor'), null);
  assert.deepEqual(activity.readActivity(store, 'Outdoor').pages, [['grade']]);
  ui.click('Add page'); ui.click('Save Indoor');
  assert.deepEqual(activity.readActivity(store, 'Indoor').pages, [['hr']]);
});

test('climbActivity returns canonical per-mode saved profile or null, errors once on invalid inputs', () => {
  let service;
  const dependencies = { ...activity, ...companion, savePaused, clearPaused, BaseSideService: value => value, AppSideService: value => { service = value; } };
  new Function(...Object.keys(dependencies), source('../app-side/index.js'))(...Object.values(dependencies));
  service.settings = storage();
  const request = req => {
    const replies = [];
    service.onRequest(req, (error, data) => replies.push({ error, data }));
    assert.equal(replies.length, 1); return replies[0];
  };
  assert.deepEqual(request({ method: 'climbActivity', mode: 'Indoor' }), { error: null, data: { profile: null } });
  const profile = activity.validateActivity({ pages: [['hr', 'grade']], autoScroll: 3, alerts: { highHr: 150 }, shortcut: 'Data' });
  service.settings.setItem(activity.activityKey('Boulder'), JSON.stringify(profile));
  assert.deepEqual(request({ method: 'climbActivity', mode: 'Boulder' }).data.profile, profile);
  assert.deepEqual(request({ method: 'climbPlan' }).data, { plan: null });
  assert.ok(request({ method: 'climbActivity', mode: 'Bouldering' }).error);
  assert.ok(request({ method: 'climbActivity' }).error);
  for (const value of ['{bad', '{}x', '{"pages":[["fake"]]}', '{"autoScroll":2}', '{"alerts":{"lowHr":200,"highHr":100}}']) {
    service.settings.setItem(activity.activityKey('Indoor'), value);
    assert.ok(request({ method: 'climbActivity', mode: 'Indoor' }).error);
    assert.equal(service.settings.getItem(activity.activityKey('Indoor')), value);
  }
});

test('Watch tab mounts native editor and preserves other settings keys', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Watch' }));
  store.setItem('crux.history', '[]');
  store.setItem('crux.areaInput', 'Private query');
  store.setItem('crux.message', 'Saved on this phone.');
  const ui = nativePage(store, true);
  ui.click('Add page'); ui.click('Save Indoor');
  assert.deepEqual(activity.readActivity(store, 'Indoor').pages, [['hr']]);
  assert.equal(store.getItem('crux.areaInput'), 'Private query');
  assert.equal(store.getItem('crux.history'), '[]');
  assert.ok(!ui.render().some(node => node.children.includes('Saved on this phone.')));
  assert.ok(ui.render().some(node => node.props.label === 'Logbook'));
});
