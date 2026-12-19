import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as training from '../common/training.js';
import * as workouts from '../common/workouts.js';
import * as companion from '../common/companion.js';
import * as analytics from '../common/analytics.js';
import * as gradeData from '../common/grades.js';
import * as session from '../common/session.js';
import * as areas from '../common/areas.js';
import * as areaSettings from '../setting/areas.js';
import { routeCatalog } from '../common/outdoor.js';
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
import { periodsView } from '../setting/periods.js';
import * as programStorage from '../common/programs.js';
import { locatedPauses } from '../common/navigation.js';

const legacy = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 5, restSeconds: 120 };
function storage() {
  const data = new Map();
  return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
}
const source = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/^import .*;\n/gm, '');
const shared = { ...training, ...workouts, ...companion, ...analytics, ...gradeData, ...session, ...areas, ...areaSettings, ...programStorage, routeCatalog, savePaused, clearPaused, locatedPauses };

test('library names trim, stay unique, overwrite intentionally and cap at 100', () => {
  const store = storage();
  training.saveWorkout(store, ' Circuit ', legacy);
  assert.deepEqual(training.readLibrary(store).map(item => item.name), ['Circuit']);
  assert.throws(() => training.saveWorkout(store, 'Circuit', legacy), /Overwrite/);
  training.saveWorkout(store, 'Circuit', { ...legacy, grade: '5.10a' }, true);
  assert.equal(training.readWorkout(store, ' Circuit ').grade, '5.10a');
  for (const name of ['', '  ', 'x'.repeat(41), null]) assert.throws(() => training.saveWorkout(store, name, legacy));
  for (let i = 1; i < 100; i++) training.saveWorkout(store, 'Plan ' + i, legacy);
  assert.equal(training.readLibrary(store).length, 100);
  assert.throws(() => training.saveWorkout(store, 'Extra', legacy), /100/);
  training.removeWorkout(store, 'Circuit');
  assert.throws(() => training.readWorkout(store, 'Circuit'), /not found/);
  training.removeWorkout(store, 'Circuit');
  training.saveWorkout(store, 'Extra', legacy);
});

test('library and preferences leave default and calendar copies independent', () => {
  const store = storage();
  store.setItem(companion.planKey, JSON.stringify(legacy));
  const plan = { exercises: [{ ...legacy, category: 'Warm up', open: true }], rounds: 2 };
  training.saveWorkout(store, 'Warm up', plan);
  companion.schedulePlan(store, ['2026-12-18'], training.readWorkout(store, 'Warm up'));
  training.saveWorkout(store, 'Warm up', legacy, true);
  training.removeWorkout(store, 'Warm up');
  assert.equal(companion.readPlan(store, new Date(2026, 11, 18, 23).getTime()).exercises[0].open, true);
  assert.deepEqual(companion.readDefaultPlan(store), legacy);
  const before = store.getItem(companion.calendarKey);
  training.setPreference(store, 'lead', { system: 'French', grade: '6b' });
  assert.deepEqual(companion.readDefaultPlan(store), legacy);
  assert.equal(store.getItem(companion.calendarKey), before);
});

test('preferences validate discipline-specific scales, seed new exercises, and omit unset values', () => {
  const store = storage();
  assert.deepEqual(training.readPreferences(store), {});
  for (const [discipline, system, grade] of [['lead', 'YDS', '5.10a'], ['top-rope', 'French', '6a'], ['boulder', 'Font', '6B'], ['rock', 'UIAA', 'VII']]) training.setPreference(store, discipline, { system, grade });
  const fresh = training.newExercise(store, 'boulder');
  assert.equal(fresh.system, 'Font'); assert.equal(fresh.grade, '6B');
  assert.equal(workouts.targets({ exercises: [{ ...fresh, offset: -1 }], rounds: 1 })[0].grade, '6A+');
  assert.throws(() => training.setPreference(store, 'ice', { system: 'Ice', grade: 'WI3' }));
  assert.throws(() => training.setPreference(store, 'lead', { system: 'V', grade: 'V2' }));
  assert.throws(() => training.setPreference(store, 'lead', { system: 'YDS', grade: 'fake' }));
  training.setPreference(store, 'lead', null);
  assert.equal(Object.hasOwn(training.readPreferences(store), 'lead'), false);
  assert.equal(training.readPreferences(store).rock.grade, 'VII');
});

test('corrupt storage fails explicitly without silently overwriting or affecting the default', () => {
  const store = storage();
  store.setItem(companion.planKey, JSON.stringify(legacy));
  for (const value of ['{bad', '{}', '[{"name":"a","plan":{}}]', JSON.stringify([{ name: 'same', plan: legacy }, { name: ' same ', plan: legacy }])]) {
    store.setItem(training.libraryKey, value);
    assert.throws(() => training.readLibrary(store));
    assert.throws(() => training.saveWorkout(store, 'New', legacy));
    assert.equal(store.getItem(training.libraryKey), value);
    assert.deepEqual(companion.readPlan(store), legacy);
  }
  for (const value of ['{bad', '[]', 'null', '{"lead":{"system":"V","grade":"V2"}}']) {
    store.setItem(training.preferencesKey, value);
    assert.throws(() => training.readPreferences(store));
    assert.throws(() => training.setPreference(store, 'lead', { system: 'YDS', grade: '5.9' }));
    assert.equal(store.getItem(training.preferencesKey), value);
  }
});

test('side methods return validated names, named plan and preferences and reply errors once', () => {
  const store = storage();
  let side;
  const dependencies = { ...shared, BaseSideService: value => value, AppSideService: value => { side = value; } };
  new Function(...Object.keys(dependencies), source('../app-side/index.js'))(...Object.values(dependencies));
  side.settings = store;
  const call = req => {
    const responses = [];
    side.onRequest(req, (error, data) => responses.push({ error, data }));
    assert.equal(responses.length, 1);
    return responses[0];
  };
  assert.deepEqual(call({ method: 'climbLibrary' }).data, { names: [] });
  training.saveWorkout(store, 'Circuit', { exercises: [{ ...legacy, anyGrade: true, category: 'Cool down' }], rounds: 3 });
  training.setPreference(store, 'rock', { system: 'YDS', grade: '5.9' });
  assert.deepEqual(call({ method: 'climbLibrary' }).data, { names: ['Circuit'] });
  assert.equal(call({ method: 'climbWorkout', name: 'Circuit' }).data.plan.exercises[0].anyGrade, true);
  assert.deepEqual(call({ method: 'climbGrades' }).data, { preferences: { rock: { system: 'YDS', grade: '5.9' } } });
  assert.ok(call({ method: 'climbWorkout', name: 'Missing' }).error);
  assert.deepEqual(call({ method: 'climbPlan' }).data, { plan: null });
  store.setItem(training.libraryKey, '{bad');
  assert.ok(call({ method: 'climbLibrary' }).error);
  store.setItem(training.preferencesKey, '{bad');
  assert.ok(call({ method: 'climbGrades' }).error);
});

function page(store) {
  let definition;
  const node = type => (props, children = []) => ({ type, props, children });
  const dependencies = { ...shared, journalView, savedPinsView, courseView, routeEditor, periodsView, sessionPerformance, trainingView, cropView, inProgressView, logbookView, activityDetails, compareView, lapsView, inspectorView, programView, scheduleView, pitchProfile: () => null, AppSettingsPage: value => { definition = value; }, Section: node('Section'), View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput') };
  new Function(...Object.keys(dependencies), source('../setting/index.js'))(...Object.values(dependencies));
  const render = () => {
    const nodes = [];
    const walk = node => { if (node && typeof node === 'object') { nodes.push(node); (node.children || []).forEach(walk); } };
    walk(definition.build({ settingsStorage: store })); return nodes;
  };
  return {
    render,
    click(label) { const node = render().find(node => node.type === 'Button' && node.props.label === label); assert.ok(node, label); node.props.onClick(); },
    input(label, value) { const node = render().find(node => node.type === 'TextInput' && node.props.label === label); assert.ok(node, label); node.props.onChange(value); },
  };
}

test('native editor duplicates, reorders, uses saved onsight and saves/loads/schedules library copies', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout' }));
  training.setPreference(store, 'lead', { system: 'French', grade: '6a' });
  const ui = page(store);
  ui.click('Duplicate exercise');
  ui.click('Warm up'); ui.click('Open attempt'); ui.click('Move earlier');
  ui.input('Workout name (1–40 characters)', 'Circuit');
  ui.click('Save named workout');
  const saved = training.readWorkout(store, 'Circuit');
  assert.equal(saved.exercises.length, 2);
  assert.equal(saved.exercises[0].category, 'Warm up');
  assert.equal(saved.exercises[0].open, true);
  assert.equal(saved.exercises[0].system, 'French');
  ui.click('Save named workout');
  assert.match(store.getItem('crux.message'), /Overwrite/);
  ui.click('Overwrite named workout');
  ui.click('Library'); ui.click('Load Circuit');
  assert.equal(JSON.parse(store.getItem('crux.planDraft')).exercises[0].open, true);
  ui.click('Library'); ui.click('Schedule Circuit');
  ui.input('Dates (YYYY-MM-DD, comma separated)', '2026-12-18, 2026-12-19');
  ui.click('Schedule selected plan');
  assert.equal(Object.keys(companion.readCalendar(store)).length, 2);
  ui.click('Library'); ui.click('Remove Circuit');
  assert.equal(training.readLibrary(store).length, 0);
  assert.equal(Object.keys(companion.readCalendar(store)).length, 2);
  ui.click('Grades'); ui.click('Harder onsight'); ui.click('Save grade preference');
  assert.equal(training.readPreferences(store).lead.grade, '6a+');
  ui.click('Editor'); ui.click('Use saved onsight');
  assert.equal(JSON.parse(store.getItem('crux.planDraft')).exercises[0].grade, '6a+');
});

test('native library and preferences recover independently from corrupt saved data', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Library' }));
  store.setItem(companion.planKey, JSON.stringify(legacy));
  store.setItem(training.libraryKey, '{bad');
  const ui = page(store);
  ui.click('Clear workout library');
  assert.deepEqual(training.readLibrary(store), []);
  store.setItem(training.preferencesKey, '{bad');
  ui.click('Grades'); ui.click('Clear grade preferences');
  assert.deepEqual(training.readPreferences(store), {});
  assert.deepEqual(companion.readDefaultPlan(store), legacy);
});

test('corrupt preferences leave editor navigation and calendar accessible with no saved default', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout' }));
  store.setItem(training.preferencesKey, '{bad');
  const ui = page(store);
  ui.click('Open grade preferences');
  ui.click('Clear grade preferences');
  ui.click('Calendar');
  assert.ok(ui.render().some(node => node.props.label === 'Choose from library'));
  assert.equal(companion.readDefaultPlan(store), null);
});
