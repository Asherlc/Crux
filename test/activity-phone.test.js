import { uploadSavedFit } from '../app-side/fit-upload.js';
import { validateProgram } from '../common/program.js';
import { pitchLabels, pitchRanges, pitchResult } from '../common/pitch-grades.js';
import { readImports } from '../common/import.js';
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
import { workoutTransferView } from '../setting/workout-transfer.js';
import { scheduleView } from '../setting/schedule.js';
import { calendarView } from '../setting/calendar.js';
import { routeEditor } from '../setting/route-editor.js';
import { periodsView } from '../setting/periods.js';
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
    const pitchDependencies = { ...native, ...companion, pitchLabels, pitchRanges, pitchResult };
    const pitchGradesView = new Function(...Object.keys(pitchDependencies), source('../setting/pitch-grades.js') + '\nreturn pitchGradesView;')(...Object.values(pitchDependencies));
    const importDependencies = { ...native, ...companion, readImports };
    const importView = new Function(...Object.keys(importDependencies), source('../setting/import.js') + '\nreturn importView;')(...Object.values(importDependencies));
    const connectionDeps = { ...native, ...programStorage, validateProgram };
    const connectionsView = new Function(...Object.keys(connectionDeps), source('../setting/connections.js') + '\nreturn connectionsView;')(...Object.values(connectionDeps));
    const fitUploadView = new Function(...Object.keys(native), source('../setting/fit-upload.js') + '\nreturn fitUploadView;')(...Object.values(native));
    const imports = { fitUploadView, connectionsView, pitchLabels, pitchRanges, pitchGradesView, importView, ...native, ...companion, ...programStorage, activityView, journalView, savedPinsView, courseView, routeEditor, periodsView, sessionPerformance, trainingView, cropView, inProgressView, logbookView, activityDetails, compareView, lapsView, inspectorView, programView, scheduleView, calendarView, workoutTransferView, AppSettingsPage: value => { definition = value; } };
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

test('Mountain alert drafts are Outdoor-only, validate units and pairs, and omit disabled values', () => {
  const store = storage(), ui = nativePage(store);
  const labels = ['Auto lap (m, 100–100000, 0 off)', 'Low speed (km/h, 1–60, 0 off)', 'High speed (km/h, 1–60, 0 off)',
    'Low cadence (steps/min, 1–300, 0 off)', 'High cadence (steps/min, 1–300, 0 off)'];
  const keys = ['autoLapM', 'lowSpeed', 'highSpeed', 'lowCadence', 'highCadence'];
  for (const mode of ['Indoor', 'Boulder']) {
    if (mode === 'Boulder') ui.click(mode);
    ui.click('Options'); assert.ok(labels.every(label => !ui.render().some(node => node.props.label === label)));
  }
  ui.click('Outdoor'); ui.click('Options'); ui.click('Save Outdoor');
  const nodes = ui.render();
  const nutrition = nodes.findIndex(node => node.type === 'TextInput' && node.props.label?.startsWith('Nutrition'));
  const mountain = nodes.findIndex(node => node.type === 'Text' && node.children.includes('Mountain alerts'));
  assert.ok(nutrition >= 0 && mountain > nutrition);
  assert.ok(nodes.slice(nutrition + 1, mountain).some(node => node.children.some(value => typeof value === 'string' && value.startsWith('Nutrition reminders use active session time.'))));
  const original = store.getItem(activity.activityKey('Outdoor'));
  for (const [label, values] of [[labels[0], ['99', '100001', '1e2', '100.5']], [labels[1], ['61', '-1']], [labels[3], ['301', '0xff']]]) {
    for (const value of values) { ui.input(label, value); ui.click('Save Outdoor'); assert.equal(store.getItem(activity.activityKey('Outdoor')), original); }
    ui.input(label, '');
  }
  for (const [i, value] of ['1000', '2', '12', '60', '180'].entries()) ui.input(labels[i], value);
  ui.input(alertLabels.distanceM, '500'); ui.click('Save Outdoor');
  const saved = activity.readActivity(store, 'Outdoor');
  assert.deepEqual(keys.map(key => saved.alerts[key]), [1000, 2, 12, 60, 180]); assert.equal(saved.alerts.distanceM, 500);
  const before = store.getItem(activity.activityKey('Outdoor'));
  ui.input(labels[1], '12'); ui.click('Save Outdoor'); assert.equal(store.getItem(activity.activityKey('Outdoor')), before);
  ui.input(labels[1], '2'); ui.input(labels[3], '180'); ui.click('Save Outdoor'); assert.equal(store.getItem(activity.activityKey('Outdoor')), before);
  for (const [i, label] of labels.entries()) ui.input(label, i % 2 ? '' : '0');
  ui.click('Save Outdoor');
  assert.ok(keys.every(key => !Object.hasOwn(activity.readActivity(store, 'Outdoor').alerts, key)));
  assert.equal(activity.readActivity(store, 'Outdoor').alerts.distanceM, 500);
});

test('native Mountain field group exposes every appended field in bounded pages', () => {
  const store = storage(), ui = nativePage(store);
  ui.click('Outdoor');
  ui.click('Add page'); ui.click('Edit field 1 · HR now');
  while (!ui.render().some(node => node.props.label === 'Mountain')) ui.click('More groups');
  ui.click('Mountain');
  const expected = activity.activityFields.filter(field => field.group === 'Mountain');
  assert.equal(expected.length, 29);
  const shown = [];
  while (true) {
    const options = ui.render().filter(node => node.props.label?.startsWith('Use '));
    assert.ok(options.length <= 6); shown.push(...options.map(node => node.props.label.slice(4)));
    if (!ui.render().some(node => node.props.label === 'More fields')) break;
    ui.click('More fields');
  }
  assert.deepEqual(shown, expected.map(field => field.label));
  ui.click('Use ' + expected.at(-1).label); ui.click('Save Outdoor');
  assert.deepEqual(activity.readActivity(store, 'Outdoor').pages, [[expected.at(-1).id]]);
});

test('Indoor and Boulder retain every existing picker group while hiding Mountain', () => {
  for (const mode of ['Indoor', 'Boulder']) {
    const store = storage(), ui = nativePage(store);
    if (mode === 'Boulder') ui.click(mode);
    ui.click('Add page'); ui.click('Edit field 1 · HR now');
    const seen = new Set();
    const expected = [...new Set(activity.activityFields.filter(field => field.group !== 'Mountain' && (mode === 'Boulder' || field.group !== 'Daylight')).map(field => field.group))];
    while (true) {
      const options = ui.render().filter(node => node.type === 'Button').map(node => node.props.label.replace(/^✓ /, ''));
      assert.ok(!options.includes('Mountain'));
      if (mode === 'Indoor') assert.ok(!options.includes('Daylight'));
      for (const group of expected) if (options.includes(group)) seen.add(group);
      if (!options.includes('More groups')) break;
      ui.click('More groups');
    }
    assert.deepEqual([...seen], expected);
  }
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

test('climbing defaults are optional, preserve explicit false and keep mode drafts and display options independent', () => {
  const store = storage(), ui = nativePage(store);
  ui.click('Add page'); ui.click('Options'); ui.click('Music'); ui.input(alertLabels.highHr, '150');
  ui.click('Save Indoor');
  assert.equal(Object.hasOwn(activity.readActivity(store, 'Indoor'), 'controls'), false);
  ui.click('Climbing defaults');
  assert.ok(ui.render().some(node => node.props.label === 'Lead falls · Watch default'));
  ui.click('Auto detection · Watch default'); ui.click('Off');
  ui.click('Auto lock · Watch default'); ui.click('On');
  assert.equal(Object.hasOwn(activity.readActivity(store, 'Indoor'), 'controls'), false);
  ui.click('Boulder'); ui.click('Climbing defaults');
  ui.click('Auto detection · Watch default'); ui.click('On');
  ui.click('Auto lock · Watch default'); ui.click('Off'); ui.click('Save Boulder');
  assert.deepEqual(activity.readActivity(store, 'Boulder').controls, { auto: true, autoLock: false });
  ui.click('Indoor'); ui.click('Climbing defaults');
  assert.ok(ui.render().some(node => node.props.label === 'Auto detection · Off'));
  ui.click('Save Indoor');
  const indoor = activity.readActivity(store, 'Indoor');
  assert.deepEqual(indoor.controls, { auto: false, autoLock: true });
  assert.deepEqual(indoor.pages, [['hr']]); assert.equal(indoor.shortcut, 'Music'); assert.equal(indoor.alerts.highHr, 150);
  ui.click('Auto detection · Off'); ui.click('Watch default');
  ui.click('Auto lock · On'); ui.click('Watch default'); ui.click('Save Indoor');
  assert.equal(Object.hasOwn(activity.readActivity(store, 'Indoor'), 'controls'), false);
  assert.deepEqual(activity.readActivity(store, 'Boulder').controls, { auto: true, autoLock: false });
});

test('Outdoor defaults expose shared BACK actions with distinct Record pitch and Edit last meanings and one picker at a time', () => {
  const store = storage(), ui = nativePage(store);
  ui.click('Outdoor'); ui.click('Climbing defaults');
  assert.ok(!ui.render().some(node => node.props.label?.startsWith('Auto detection ·')));
  for (const name of ['Auto lock', 'Pitch finish', 'Lead falls']) {
    ui.click(name + ' · Watch default'); ui.click('Off');
  }
  ui.click('Starting phase · Watch default'); ui.click('Approach');
  ui.click('Climbing BACK · Watch default');
  for (const action of activity.backActions.filter(action => action !== 'Lap')) {
    assert.ok(ui.render().some(node => node.props.label?.replace(/^✓ /, '') === action));
  }
  ui.click('Record pitch');
  ui.click('Other phases BACK · Watch default'); ui.click('Edit last');
  ui.click('Save Outdoor');
  assert.deepEqual(activity.readActivity(store, 'Outdoor').controls, {
    autoLock: false, autoPitchFinish: false, leadFalls: false, startPhase: 'approach', backClimb: 'Record pitch', backOther: 'Edit last',
  });
  const copy = ui.render().flatMap(node => node.children).filter(value => typeof value === 'string').join('\n');
  assert.match(copy, /Normal passes BACK to the system/); assert.match(copy, /Off disables the shortcut/);
  assert.match(copy, /GPS pin drops a pin directly/); assert.match(copy, /Pin tools opens its picker/);
  assert.match(copy, /Record pitch starts the next pitch/); assert.match(copy, /Edit last edits the latest completed pitch/);
  assert.match(copy, /standalone sessions only/);
  ui.click('Starting phase · Approach'); ui.click('Rest');
  ui.click('Climbing BACK · Record pitch'); ui.click('Normal'); ui.click('Save Outdoor');
  assert.equal(activity.readActivity(store, 'Outdoor').controls.startPhase, 'rest');
  assert.equal(activity.readActivity(store, 'Outdoor').controls.backClimb, 'Normal');
});

test('control picker callbacks cannot change a switched mode or overwrite another newer control', () => {
  const store = storage(), ui = nativePage(store);
  ui.click('Climbing defaults'); ui.click('Auto detection · Watch default');
  const stale = ui.render().find(node => node.props.label === 'On').props.onClick;
  const staleSave = ui.render().find(node => node.props.label === 'Save Indoor').props.onClick;
  ui.click('Boulder'); ui.click('Climbing defaults'); ui.click('Auto detection · Watch default'); ui.click('Off');
  const before = store.getItem(draftKey('Boulder')); stale(); staleSave();
  assert.equal(activity.readActivity(store, 'Indoor'), null);
  assert.equal(store.getItem(draftKey('Indoor')), undefined);
  assert.equal(store.getItem(draftKey('Boulder')), before);
  ui.click('Auto lock · Watch default'); ui.click('On'); ui.click('Save Boulder');
  assert.deepEqual(activity.readActivity(store, 'Boulder').controls, { auto: false, autoLock: true });
  ui.click('Reset Boulder'); ui.click('Cancel reset');
  assert.deepEqual(activity.readActivity(store, 'Boulder').controls, { auto: false, autoLock: true });
  ui.click('Reset Boulder');
  const staleReset = ui.render().find(node => node.props.label === 'Confirm reset Boulder').props.onClick;
  ui.click('Outdoor'); staleReset();
  assert.deepEqual(activity.readActivity(store, 'Boulder').controls, { auto: false, autoLock: true });
  ui.click('Boulder'); ui.click('Reset Boulder'); ui.click('Confirm reset Boulder');
  assert.equal(activity.readActivity(store, 'Boulder'), null);
  assert.equal(store.getItem(draftKey('Boulder')), undefined);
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

test('malformed editor state and unsupported modes recover to an actionable Indoor editor', () => {
  for (const raw of ['{bad', 'null', '[]', '42', '"Outdoor"', '{"mode":"Bogus","confirmReset":true}', '{"mode":null}']) {
    const store = storage(); store.setItem('crux-activity-editor', raw);
    const ui = nativePage(store);
    assert.ok(ui.render().some(node => node.props.label === 'Save Indoor'));
    assert.ok(!ui.render().some(node => node.props.label === 'Confirm reset Indoor'));
    ui.click('Climbing defaults'); ui.click('Auto detection · Watch default'); ui.click('Off');
    ui.click('Save Indoor');
    assert.deepEqual(activity.readActivity(store, 'Indoor').controls, { auto: false });
    assert.equal(JSON.parse(store.getItem('crux-activity-editor')).mode, 'Indoor');
    ui.click('Outdoor'); ui.click('Save Outdoor');
    assert.deepEqual(activity.readActivity(store, 'Outdoor').pages, []);
    assert.deepEqual(activity.readActivity(store, 'Indoor').controls, { auto: false });
  }
});

test('a queued Confirm reset after Cancel preserves profile and draft while a fresh confirmed reset still works', () => {
  const store = storage(), ui = nativePage(store);
  ui.click('Add page'); ui.click('Save Indoor');
  ui.click('Climbing defaults'); ui.click('Auto lock · Watch default'); ui.click('Off');
  const saved = store.getItem(activity.activityKey('Indoor')), draft = store.getItem(draftKey('Indoor'));
  ui.click('Reset Indoor');
  const confirm = ui.render().find(node => node.props.label === 'Confirm reset Indoor').props.onClick;
  ui.click('Cancel reset'); confirm();
  assert.equal(store.getItem(activity.activityKey('Indoor')), saved);
  assert.equal(store.getItem(draftKey('Indoor')), draft);
  ui.click('Reset Indoor'); ui.click('Confirm reset Indoor');
  assert.equal(activity.readActivity(store, 'Indoor'), null);
  assert.equal(store.getItem(draftKey('Indoor')), undefined);
  ui.click('Pages'); ui.click('Add page'); ui.click('Save Indoor'); confirm();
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
  const controls = activity.validateActivity({ controls: { autoLock: false, startPhase: 'approach', backClimb: 'Record pitch', backOther: 'Edit last' },
    alerts: { autoLapM: 1000, lowSpeed: 2, highSpeed: 12, lowCadence: 60, highCadence: 180 } });
  service.settings.setItem(activity.activityKey('Outdoor'), JSON.stringify(controls));
  assert.deepEqual(request({ method: 'climbActivity', mode: 'Outdoor' }).data.profile, controls);
  assert.deepEqual(request({ method: 'climbPlan' }).data, { plan: null });
  assert.ok(request({ method: 'climbActivity', mode: 'Bouldering' }).error);
  assert.ok(request({ method: 'climbActivity' }).error);
  for (const value of ['{bad', '{}x', '{"pages":[["fake"]]}', '{"autoScroll":2}', '{"alerts":{"lowHr":200,"highHr":100}}', '{"controls":{"auto":"false"}}', '{"controls":{"gps":true}}', '{"controls":{"backClimb":"Unknown"}}']) {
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


test('phone offers Lap only for other phases and explains Lap and guided Transition', () => {
  const store = storage();
  const ui = nativePage(store);
  ui.click('Outdoor');
  ui.click('Climbing defaults');
  ui.click('Climbing BACK · Watch default');
  assert.equal(ui.render().some(node => node.props.label === 'Lap'), false);
  ui.click('Normal');
  ui.click('Other phases BACK · Watch default');
  ui.click('Lap');
  ui.click('Save Outdoor');
  assert.equal(activity.readActivity(store, 'Outdoor').controls.backOther, 'Lap');
  const copy = ui.render().flatMap(node => node.children).join(' ');
  assert.match(copy, /Lap marks Approach \/ Descent/);
  assert.match(copy, /Transition advances on a known guide/);
});

test('nutrition input is Outdoor only, preserves invalid drafts and omits Off without changing other alerts', () => {
  const store = storage();
  const ui = nativePage(store);
  const label = 'Nutrition interval (minutes, 5–60 or 90, 0 off)';
  for (const mode of ['Indoor', 'Boulder']) {
    ui.click(mode);
    ui.click('Options');
    assert.equal(ui.render().some(node => node.props.label === label), false);
  }
  ui.click('Outdoor');
  ui.click('Options');
  ui.input(alertLabels.timeMinutes, '7');
  for (const value of ['5', '6', '59', '60', '90']) {
    ui.input(label, value);
    ui.click('Save Outdoor');
    const alerts = activity.readActivity(store, 'Outdoor').alerts;
    assert.equal(alerts.nutritionMinutes, Number(value));
    assert.equal(alerts.timeMinutes, 7);
  }
  const saved = store.getItem(activity.activityKey('Outdoor'));
  for (const value of ['4', '61', '89', '91', '5.5', '1e1', ' 5', '-5']) {
    ui.input(label, value);
    ui.click('Save Outdoor');
    assert.equal(store.getItem(activity.activityKey('Outdoor')), saved);
    assert.equal(ui.render().find(node => node.props.label === label).props.value, value);
  }
  for (const value of ['0', '']) {
    ui.input(label, value);
    ui.click('Save Outdoor');
    assert.equal(Object.hasOwn(activity.readActivity(store, 'Outdoor').alerts, 'nutritionMinutes'), false);
    assert.equal(activity.readActivity(store, 'Outdoor').alerts.timeMinutes, 7);
  }
});


const maximumLabel = 'Maximum HR (bpm, 100–240, blank uses watch zones)';
const restingLabel = 'Resting HR (bpm)';
const zoneLabels = Array.from({ length: 5 }, (_, i) => `Zone ${i + 1} start (bpm)`);
const textValues = ui => ui.render().filter(node => node.type === 'Text').flatMap(node => node.children);
const inputValue = (ui, label) => ui.render().find(node => node.props.label === label).props.value;

function fillZones(ui, values) {
  values.forEach((value, index) => ui.input(zoneLabels[index], String(value)));
}

test('reserve model previews shared thresholds before Save in every mode and blank resting returns maximum-only', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const store = storage(), ui = nativePage(store);
    if (mode !== 'Indoor') ui.click(mode);
    ui.click('Options'); ui.input(maximumLabel, '200'); ui.input(restingLabel, '60');
    assert.ok(textValues(ui).includes('Model · HR reserve'));
    assert.ok(textValues(ui).includes('Zone starts · 130 · 144 · 158 · 172 · 186 bpm'));
    assert.equal(activity.readActivity(store, mode), null);
    assert.equal(JSON.parse(store.getItem(draftKey(mode))).restHr, '60');
    ui.click('Save ' + mode);
    assert.deepEqual(activity.profileZoneRange(activity.readActivity(store, mode)), [130, 144, 158, 172, 186, 200]);
    ui.input(restingLabel, '');
    assert.ok(textValues(ui).includes('Model · Maximum HR percentages'));
    assert.ok(textValues(ui).includes('Zone starts · 100 · 120 · 140 · 160 · 180 bpm'));
    ui.click('Save ' + mode);
    assert.equal(Object.hasOwn(activity.readActivity(store, mode), 'restHr'), false);
    assert.equal(activity.readActivity(store, mode).maxHr, 200);
  }
});

test('invalid reserve inputs retain drafts and saved profile while shared helper enforces limits and max dependency', () => {
  const store = storage(), ui = nativePage(store);
  ui.click('Options'); ui.input(maximumLabel, '200'); ui.input(restingLabel, '60'); ui.click('Save Indoor');
  const saved = store.getItem(activity.activityKey('Indoor'));
  for (const raw of ['29', '121', '191', '1e2', '0xff', '60.5', '-1', ' 60']) {
    ui.input(restingLabel, raw); ui.click('Save Indoor');
    assert.equal(store.getItem(activity.activityKey('Indoor')), saved);
    assert.equal(JSON.parse(store.getItem(draftKey('Indoor'))).restHr, raw);
  }
  ui.input(restingLabel, '60'); ui.input(maximumLabel, ''); ui.click('Save Indoor');
  assert.equal(store.getItem(activity.activityKey('Indoor')), saved);
  assert.ok(textValues(ui).some(text => text.includes('Resting HR requires maximum HR')));
  ui.input(maximumLabel, '100'); ui.input(restingLabel, '90'); ui.click('Save Indoor');
  assert.deepEqual(activity.profileZoneRange(activity.readActivity(store, 'Indoor')), [95, 96, 97, 98, 99, 100]);
});

test('custom model seeds only valid displayed manual ranges and otherwise leaves all five cells empty', () => {
  for (const [maxHr, restHr, expected] of [
    ['200', '', ['100', '120', '140', '160', '180']],
    ['200', '60', ['130', '144', '158', '172', '186']],
    ['', '', ['', '', '', '', '']], ['invalid', '60', ['', '', '', '', '']],
  ]) {
    const store = storage(), ui = nativePage(store);
    ui.click('Options'); ui.input(maximumLabel, maxHr); ui.input(restingLabel, restHr); ui.click('Custom zones');
    assert.deepEqual(zoneLabels.map(label => inputValue(ui, label)), expected);
    const draft = JSON.parse(store.getItem(draftKey('Indoor')));
    assert.deepEqual(draft.zoneStarts, expected);
    assert.equal(Object.hasOwn(draft, 'maxHr'), false); assert.equal(Object.hasOwn(draft, 'restHr'), false);
    assert.ok(!ui.render().some(node => node.props.label === maximumLabel || node.props.label === restingLabel));
    assert.ok(textValues(ui).some(text => text.includes('Zone 5 stays open-ended')));
  }
});

test('five custom inputs save exact lower bounds and sentinel through real validation without touching unrelated fields', () => {
  const store = storage();
  const original = activity.validateActivity({ pages: [['hr', 'time']], autoScroll: 5, controls: { auto: false }, alerts: { highHr: 180 }, maxHr: 200, restHr: 60 });
  store.setItem(activity.activityKey('Indoor'), JSON.stringify(original));
  const ui = nativePage(store); ui.click('Options'); ui.click('Custom zones'); fillZones(ui, [30, 60, 120, 180, 240]);
  assert.ok(textValues(ui).includes('Model · Custom starts'));
  assert.ok(textValues(ui).includes('Zone starts · 30 · 60 · 120 · 180 · 240 bpm'));
  ui.click('Save Indoor');
  const saved = activity.readActivity(store, 'Indoor');
  assert.deepEqual(saved.zoneStarts, [30, 60, 120, 180, 240]);
  assert.deepEqual(activity.profileZoneRange(saved), [30, 60, 120, 180, 240, 254]);
  for (const key of ['pages', 'autoScroll', 'controls', 'alerts']) assert.deepEqual(saved[key], original[key]);
  assert.equal(Object.hasOwn(saved, 'maxHr'), false); assert.equal(Object.hasOwn(saved, 'restHr'), false);
  ui.click('Use watch zones');
  assert.equal(activity.readActivity(store, 'Indoor').zoneStarts.length, 5);
  ui.click('Save Indoor');
  assert.equal(activity.profileZoneRange(activity.readActivity(store, 'Indoor')), null);
  for (const key of ['maxHr', 'restHr', 'zoneStarts']) assert.equal(Object.hasOwn(activity.readActivity(store, 'Indoor'), key), false);
});

test('custom values require five decimal integer fields and strict order without replacing a valid saved profile', () => {
  const store = storage(), ui = nativePage(store);
  ui.click('Options'); ui.click('Custom zones'); fillZones(ui, [90, 110, 130, 150, 170]); ui.click('Save Indoor');
  const saved = store.getItem(activity.activityKey('Indoor'));
  for (const raw of ['', '1e2', '0xff', '120.5', ' 120', '-1', '29', '241', '110', '180']) {
    ui.input(zoneLabels[2], raw); ui.click('Save Indoor');
    assert.equal(store.getItem(activity.activityKey('Indoor')), saved);
    assert.equal(inputValue(ui, zoneLabels[2]), raw);
    ui.input(zoneLabels[2], '130');
  }
  for (const invalid of [null, [90, 110, null, 150, 170], [90, 110, 130, 150]]) {
    const draft = JSON.parse(store.getItem(draftKey('Indoor'))); draft.zoneStarts = invalid;
    store.setItem(draftKey('Indoor'), JSON.stringify(draft)); ui.click('Save Indoor');
    assert.equal(store.getItem(activity.activityKey('Indoor')), saved);
  }
});

test('custom fields preserve same-tree sibling typing and remain isolated across mode changes', () => {
  const store = storage(), ui = nativePage(store);
  ui.click('Options'); ui.click('Custom zones');
  const fields = ui.render().filter(node => zoneLabels.includes(node.props.label));
  fields[0].props.onChange('9'); fields[0].props.onChange('90');
  fields[1].props.onChange('110'); fields[2].props.onChange('130'); fields[3].props.onChange('150'); fields[4].props.onChange('170');
  assert.deepEqual(JSON.parse(store.getItem(draftKey('Indoor'))).zoneStarts, ['90', '110', '130', '150', '170']);
  ui.click('Boulder'); ui.click('Options');
  assert.equal(inputValue(ui, maximumLabel), '');
  ui.input(maximumLabel, '190'); ui.input(restingLabel, '50'); ui.click('Save Boulder');
  ui.click('Indoor'); ui.click('Options');
  assert.deepEqual(zoneLabels.map(label => inputValue(ui, label)), ['90', '110', '130', '150', '170']);
  const before = store.getItem(draftKey('Indoor'));
  fields[0].props.onChange('100'); assert.equal(store.getItem(draftKey('Indoor')), before);
  ui.click('Save Indoor');
  assert.deepEqual(activity.readActivity(store, 'Indoor').zoneStarts, [90, 110, 130, 150, 170]);
  assert.equal(activity.readActivity(store, 'Boulder').restHr, 50);
});

test('model replacement rejects stale manual custom switch watch and Save callbacks even after switching back', () => {
  const store = storage(), ui = nativePage(store);
  ui.click('Options'); ui.input(maximumLabel, '200');
  const manual = ui.render();
  const oldMax = manual.find(node => node.props.label === maximumLabel).props.onChange;
  const oldCustom = manual.find(node => node.props.label === 'Custom zones').props.onClick;
  const oldSave = manual.find(node => node.props.label === 'Save Indoor').props.onClick;
  const oldWatch = manual.find(node => node.props.label === 'Use watch zones').props.onClick;
  ui.click('Custom zones');
  const customInput = ui.render().find(node => node.props.label === zoneLabels[0]).props.onChange;
  ui.click('Maximum / resting HR');
  assert.equal(inputValue(ui, maximumLabel), ''); assert.equal(inputValue(ui, restingLabel), '');
  ui.click('Custom zones');
  const before = store.getItem(draftKey('Indoor'));
  oldMax('190'); oldCustom(); oldSave(); oldWatch(); customInput('90');
  assert.equal(store.getItem(draftKey('Indoor')), before);
  assert.equal(activity.readActivity(store, 'Indoor'), null);
  assert.deepEqual(zoneLabels.map(label => inputValue(ui, label)), ['', '', '', '', '']);
});

test('Reset and Start new draft invalidate retained zone and mode controls without resurrecting removed data', () => {
  for (const replace of ['reset', 'new']) {
    const store = storage(), ui = nativePage(store);
    ui.click('Options'); ui.click('Custom zones'); fillZones(ui, [90, 110, 130, 150, 170]); ui.click('Save Indoor');
    const nodes = ui.render();
    const input = nodes.find(node => node.props.label === zoneLabels[0]).props.onChange;
    const manual = nodes.find(node => node.props.label === 'Maximum / resting HR').props.onClick;
    const save = nodes.find(node => node.props.label === 'Save Indoor').props.onClick;
    const boulder = nodes.find(node => node.props.label === 'Boulder').props.onClick;
    if (replace === 'reset') { ui.click('Reset Indoor'); ui.click('Confirm reset Indoor'); }
    else { store.setItem(draftKey('Indoor'), '{bad'); ui.click('Start new draft'); }
    const draft = store.getItem(draftKey('Indoor')), saved = store.getItem(activity.activityKey('Indoor'));
    const state = store.getItem('crux-activity-editor');
    input('100'); manual(); save(); boulder();
    assert.equal(store.getItem(draftKey('Indoor')), draft, replace);
    assert.equal(store.getItem(activity.activityKey('Indoor')), saved, replace);
    assert.equal(store.getItem('crux-activity-editor'), state, replace);
    ui.click('Options'); ui.click('Save Indoor');
    assert.equal(activity.profileZoneRange(activity.readActivity(store, 'Indoor')), null);
  }
});


test('Indoor lead-fall defaults are explicit independent booleans and legacy Watch default remains absent', () => {
  for (const [auto, falls] of [[false, true], [true, false]]) {
    const store = storage(), ui = nativePage(store);
    ui.click('Options'); ui.input(alertLabels.highHr, '170'); ui.click('Climbing defaults');
    assert.ok(ui.render().some(node => node.children.includes('Lead climbs only. Watch default follows Auto. On also records fall estimates with manual starts and finishes.')));
    ui.click('Auto detection · Watch default'); ui.click(auto ? 'On' : 'Off');
    ui.click('Lead falls · Watch default'); ui.click(falls ? 'On' : 'Off');
    ui.click('Save Indoor');
    assert.deepEqual(activity.readActivity(store, 'Indoor').controls, { auto, leadFalls: falls });
    assert.equal(activity.readActivity(store, 'Indoor').alerts.highHr, 170);
    ui.click('Boulder'); ui.click('Climbing defaults');
    assert.ok(!ui.render().some(node => node.props.label?.startsWith('Lead falls ·')));
    ui.click('Indoor'); ui.click('Climbing defaults');
    ui.click('Lead falls · ' + (falls ? 'On' : 'Off')); ui.click('Watch default'); ui.click('Save Indoor');
    assert.deepEqual(activity.readActivity(store, 'Indoor').controls, { auto });
    ui.click('Auto lock · Watch default'); ui.click('On'); ui.click('Save Indoor');
    assert.equal(Object.hasOwn(activity.readActivity(store, 'Indoor').controls, 'leadFalls'), false);
    ui.click('Reset Indoor'); ui.click('Confirm reset Indoor');
    assert.equal(activity.readActivity(store, 'Indoor'), null);
  }
});

test('stale Indoor lead-fall choice cannot write another mode or a replacement picker', () => {
  const store = storage(), ui = nativePage(store);
  ui.click('Climbing defaults'); ui.click('Lead falls · Watch default');
  const on = ui.render().find(node => node.props.label === 'On').props.onClick;
  ui.click('Auto detection · Watch default'); on();
  assert.equal(store.getItem(draftKey('Indoor')), undefined);
  ui.click('Boulder'); ui.click('Climbing defaults'); on();
  assert.equal(store.getItem(draftKey('Boulder')), undefined);
  assert.equal(activity.readActivity(store, 'Indoor'), null);
});

test('GPS activities can select the next solar event on a custom page', () => {
  for (const mode of ['Outdoor', 'Boulder']) {
    const store = storage(), ui = nativePage(store);
    ui.click(mode); ui.click('Add page'); ui.click('Edit field 1 · HR now');
    while (ui.render().some(node => node.props.label === 'More groups')) ui.click('More groups');
    ui.click('Daylight');
    for (const label of ['Daylight','Sunrise','Sunset','Civil dawn','Civil dusk']) {
      assert.ok(ui.render().some(node => node.props.label === 'Use ' + label));
    }
    ui.click('Use Daylight'); ui.click('Save ' + mode);
    assert.deepEqual(activity.readActivity(store, mode).pages, [['sunNext']]);
  }
});

test('optional sixth custom zone is strictly higher and cleared with watch defaults', () => {
  const store = storage(), ui = nativePage(store);
  const label = 'Zone 6 start (bpm, optional)';
  ui.click('Options'); ui.click('Custom zones'); fillZones(ui, [90,110,130,150,170]);
  ui.input(label, '185');
  assert.ok(textValues(ui).includes('Zone starts · 90 · 110 · 130 · 150 · 170 · 185 bpm'));
  ui.click('Save Indoor');
  const saved = activity.readActivity(store, 'Indoor');
  assert.equal(saved.zone6Start, 185);
  for (const bad of ['170','170.5','2e2','241']) {
    ui.input(label, bad); ui.click('Save Indoor');
    assert.deepEqual(activity.readActivity(store, 'Indoor'), saved);
  }
  ui.click('Use watch zones'); ui.click('Save Indoor');
  assert.equal(activity.readActivity(store, 'Indoor').zone6Start, undefined);
});

test('threshold calculator validates rounded starts before applying, keeping raw inputs off the watch', () => {
  const store = storage(), ui = nativePage(store);
  ui.click('Options'); ui.click('Custom zones'); ui.click('Use lactate threshold');
  const input = 'Threshold bpm, then zone percentages';
  for (const invalid of ['160 60 61', '160 60 65 70 70.1 95', '160 60 70 80 90 151']) {
    ui.input(input, invalid); ui.click('Calculate starts');
    assert.equal(activity.readActivity(store, 'Indoor'), null);
  }
  ui.input(input, '160 60 75 85 95 100 105'); ui.click('Calculate starts');
  assert.ok(textValues(ui).includes('Zone starts · 96 · 120 · 136 · 152 · 160 · 168 bpm'));
  ui.click('Save Indoor');
  const saved = activity.readActivity(store, 'Indoor');
  assert.deepEqual(saved.zoneStarts, [96,120,136,152,160]);
  assert.equal(saved.zone6Start, 168);
  assert.equal(saved.thresholdInput, undefined);
});

test('Watch Field room requires explicit opt-in, rejects non-HTTPS, and imports a preview without activation', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Watch' }));
  const ui = nativePage(store, true);
  ui.click('Field room');
  const token = 'p'.repeat(43);
  ui.input('Group position · private link', 'http://test.local/#' + token);
  ui.click('Enable Group position');
  assert.equal(store.getItem('crux.connection.member'), undefined);
  ui.input('Coach program · private link', 'https://test.local/#' + token);
  assert.equal(store.getItem('crux.connection.feed'), undefined);
  ui.click('Enable Coach program');
  assert.equal(JSON.parse(store.getItem('crux.connection.request')).role, 'feed');
  assert.equal(JSON.stringify(ui.render()).includes(token), false);
  store.setItem('crux.connection.preview', JSON.stringify({ program: { name: 'Week', weeks: [{ days: Array(7).fill(null) }] }, comment: 'Ready' }));
  ui.click('Save as new program');
  assert.equal(programStorage.readPrograms(store)[0].name, 'Week');
  assert.equal(programStorage.readActive(store), null);
  ui.click('Disconnect Coach program');
  assert.equal(store.getItem('crux.connection.preview'), undefined);
  assert.equal(store.getItem('crux.connection.feed'), undefined);
});

test('Watch FIT sync acknowledges local save before upload and retries after service restart', async () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Watch' }));
  const ui = nativePage(store, true);
  ui.click('FIT sync');
  ui.input('Full HTTPS upload URL', 'https://example.org/fit');
  ui.input('Bearer token', 'synthetic-token');
  ui.click('Enable FIT uploads');
  assert.ok(!JSON.stringify(ui.render()).includes('synthetic-token'));
  const startedAt = Date.now() + 1;
  const session = { startedAt, finishedAt: startedAt + 4000, mode: 'Indoor', phase: 'finished', attempts: [] };
  const calls = [];
  let service;
  const deps = { ...companion, clearPaused, uploadSavedFit, AppSideService: s => { service = s; }, BaseSideService: s => s,
    fetch: async options => {
      calls.push(options);
      return { status: calls.length === 2 ? 503 : 202 };
    } };
  new Function(...Object.keys(deps), source('../app-side/index.js'))(...Object.values(deps));
  service.settings = store;
  const replies = [];
  service.onRequest({ method: 'saveClimb', session }, (error, data) => {
    replies.push({ error, data });
    assert.equal(calls.length, 0);
  });
  assert.deepEqual(replies, [{ error: null, data: { ok: true } }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://example.org/fit');
  assert.equal(Buffer.from(calls[0].body).toString('ascii', 8, 12), '.FIT');
  const another = { ...session, startedAt: startedAt + 5000, finishedAt: startedAt + 9000 };
  service.onRequest({ method: 'saveClimb', session: another }, (error, data) => replies.push({ error, data }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 2);
  assert.equal(replies.length, 2);
  assert.equal(companion.readHistory(store).length, 2);
  service.onInit();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[1].body, calls[2].body);
  ui.click('Disconnect FIT uploads');
  assert.equal(store.getItem('crux.fit.config'), undefined);
});
