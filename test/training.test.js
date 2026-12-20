import { pitchLabels, pitchRanges, pitchResult } from '../common/pitch-grades.js';
import * as loadData from '../common/load.js';
import { readImports } from '../common/import.js';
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
import * as calendarData from '../common/calendar.js';
import * as programData from '../common/program.js';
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
const shared = { pitchLabels, pitchRanges, pitchResult, ...training, ...workouts, ...companion, ...analytics, ...gradeData, ...session, ...areas, ...areaSettings, ...programStorage, routeCatalog, savePaused, clearPaused, locatedPauses };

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
  for (const reason of ['full', 'verify']) {
    new Function(...Object.keys(dependencies), source('../app-side/index.js'))(...Object.values({
      ...dependencies, saveClimb() { const error = Error('Private detail'); error.code = reason; throw error; },
    }));
    assert.deepEqual(call({ method: 'saveClimb', session: {} }), { error: null, data: { ok: false, reason } });
  }
  new Function(...Object.keys(dependencies), source('../app-side/index.js'))(...Object.values(dependencies));
  side.settings = store;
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

function page(store, overrides = {}) {
  let definition;
  const node = type => (props, children = []) => ({ type, props, children });
  const native = { View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput') };
  const loadCalendar = (path, deps, result) => new Function(...Object.keys(deps), source(path).replace(/^export /gm, '') + '\nreturn ' + result + ';')(...Object.values(deps));
  const calendarDeps = { ...native, ...shared, ...calendarData, ...programData };
  const pitchGradesView = loadCalendar('../setting/pitch-grades.js', { ...native, ...shared }, 'pitchGradesView');
  const zones = loadCalendar('../setting/zones.js', { ...native, ...loadData }, '({recordedMetrics, zoneDistributionView})');
  const notes = loadCalendar('../setting/calendar-notes.js', calendarDeps, '({readCalendarNotes, calendarNotes})');
  const calendarActions = loadCalendar('../setting/calendar-actions.js', calendarDeps, 'calendarActions');
  const calendarView = loadCalendar('../setting/calendar.js', { ...calendarDeps, ...notes, calendarActions }, 'calendarView');
  const transferDependencies = { ...training, ...native };
  const workoutTransferView = new Function(...Object.keys(transferDependencies), source('../setting/workout-transfer.js').replace(/^export /gm, '') + '\nreturn workoutTransferView;')(...Object.values(transferDependencies));
  const importDependencies = { ...native, ...companion, readImports };
  const importView = new Function(...Object.keys(importDependencies), source('../setting/import.js').replace(/^export /gm, '') + '\nreturn importView;')(...Object.values(importDependencies));
  const dependencies = { ...zones, pitchGradesView, importView, ...shared, workoutTransferView, journalView, savedPinsView, courseView, routeEditor, periodsView, sessionPerformance, trainingView, cropView, inProgressView, logbookView, activityDetails, compareView, lapsView, inspectorView, programView, scheduleView, calendarView, pitchProfile: () => null, AppSettingsPage: value => { definition = value; }, Section: node('Section'), View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput'), ...overrides };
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

test('external libraries normalize sorted fresh plans with descriptions sets and all workout types', () => {
  const climbing = { exercises: [{ ...legacy }, { ...legacy, grade: '5.10a' }], rounds: 2,
    sets: [{ start: 1, end: 2, repeats: 3 }], description: '  Work\nRecover  ' };
  const hang = { exercises: [{ discipline: 'hangboard', name: 'Edge', reps: 2, climbSeconds: 7, restSeconds: 3 }], rounds: 1, description: '  Easy  ' };
  const input = [{ name: ' Zebra ', plan: climbing, private: 'omit' }, { name: ' Alpha ', plan: hang }, { name: 'Legacy', plan: legacy }];
  const original = JSON.stringify(input), result = training.parseLibrary(input);
  assert.deepEqual(result.map(item => item.name), ['Alpha', 'Legacy', 'Zebra']);
  assert.equal(result[0].plan.description, 'Easy');
  assert.equal(result[2].plan.description, 'Work\nRecover');
  assert.deepEqual(result[1].plan, legacy);
  assert.equal('private' in result[2], false);
  assert.deepEqual(training.parseLibrary(JSON.stringify(input)), result);
  const store = storage(); store.setItem(training.libraryKey, original);
  assert.deepEqual(training.readLibrary(store), result);
  result[2].plan.sets[0].repeats = 2; result[0].plan.exercises[0].name = 'Changed';
  assert.equal(JSON.stringify(input), original);
  assert.deepEqual(training.parseLibrary([]), []);
  assert.deepEqual(training.parseLibrary('[]'), []);
});

test('external library rejects malformed names counts plans sparse arrays and raw UTF8 oversize imports', () => {
  const item = { name: 'Circuit', plan: legacy };
  for (const value of ['', '  ', 'null', '{}', null, {}, [null], Array(1), [{ ...item, name: '' }],
    [{ ...item, name: 'x'.repeat(41) }], [item, { ...item, name: ' Circuit ' }],
    [{ ...item, plan: { ...legacy, grade: 'bad' } }],
    [{ ...item, plan: { exercises: [legacy, legacy], sets: [{ start: 1, end: 2, repeats: 11 }] } }]]) {
    assert.throws(() => training.parseLibrary(value));
  }
  for (let code = 0; code <= 127; code++) {
    if (code > 31 && code !== 127) continue;
    assert.throws(() => training.parseLibrary([{ ...item, name: String.fromCharCode(code) + 'Circuit' }]), /printable/);
  }
  const maximum = Array.from({ length: 100 }, (_, i) => ({ name: 'Workout ' + i, plan: legacy }));
  assert.equal(training.parseLibrary(maximum).length, 100);
  assert.throws(() => training.parseLibrary([...maximum, { name: 'Extra', plan: legacy }]));
  const valid = JSON.stringify([item]);
  assert.deepEqual(training.parseLibrary(' '.repeat(512 * 1024 - valid.length) + valid), [item]);
  assert.throws(() => training.parseLibrary(' '.repeat(512 * 1024 - valid.length + 1) + valid), /512/);
  const unicode = [{ ...item, ignored: 'é'.repeat(262144) }];
  assert.throws(() => training.parseLibrary(unicode), /512/);
  assert.throws(() => training.parseLibrary(JSON.stringify(unicode)), /512/);
  const store = storage(); store.setItem(training.libraryKey, JSON.stringify([{ ...item, name: '\tCircuit\n' }]));
  assert.equal(training.readLibrary(store)[0].name, 'Circuit');
  assert.throws(() => training.parseLibrary(store.getItem(training.libraryKey)), /printable/);
});


const descriptionLabel = 'Workout description (optional, up to 240 characters)';
const findControl = (nodes, type, label) => {
  const found = nodes.find(node => node.type === type && node.props.label === label);
  assert.ok(found, label);
  return found;
};
const shownText = ui => ui.render()
  .filter(node => node.type === 'Text')
  .flatMap(node => node.children)
  .join('\n');

function describedPlan(hang = false) {
  return workouts.validatePlan(hang ? {
    exercises: [{
      discipline: 'hangboard', name: 'Edge', reps: 3, climbSeconds: 10, restSeconds: 60,
    }],
    rounds: 2,
    description: 'Old notes',
  } : {
    exercises: [
      { ...legacy, climbSeconds: 12 },
      { ...legacy, grade: '5.10a', climbSeconds: 9 },
    ],
    rounds: 2,
    sets: [{ start: 1, end: 2, repeats: 3 }],
    description: 'Old notes',
  });
}

test('description typing and immediate same-tree saves use exact latest valid, invalid or cleared text for both editors', () => {
  const actions = ['Save default', 'Save named workout', 'Overwrite named workout'];
  const values = [
    '  New notes\nRecover fully  ',
    '',
    'x'.repeat(241),
    'bad\u0000note',
    'bad\tnote',
    'bad\u007fnote',
  ];

  for (const hang of [false, true]) {
    for (const action of actions) {
      for (const value of values) {
        const store = storage();
        const original = describedPlan(hang);
        const key = hang ? 'crux.hangboardDraft' : 'crux.planDraft';
        store.setItem(key, JSON.stringify(original));
        store.setItem(companion.planKey, JSON.stringify(original));
        store.setItem('crux.view', JSON.stringify({
          tab: 'Workout',
          workoutSection: 'Editor',
          planKind: hang ? 'Hangboard' : 'Climbing',
          libraryName: 'Target',
        }));
        if (action === 'Overwrite named workout') {
          training.saveWorkout(store, 'Target', original);
        }

        const ui = page(store);
        const nodes = ui.render();
        const beforeDefault = store.getItem(companion.planKey);
        const beforeLibrary = store.getItem(training.libraryKey);
        const beforeView = store.getItem('crux.view');
        findControl(nodes, 'TextInput', descriptionLabel).props.onChange(value);
        assert.equal(JSON.parse(store.getItem(key)).description, value);
        assert.equal(store.getItem('crux.view'), beforeView);
        findControl(nodes, 'Button', action).props.onClick();

        const valid = value.length <= 240 && !/[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]/.test(value);
        if (valid) {
          const saved = action === 'Save default'
            ? companion.readDefaultPlan(store)
            : training.readWorkout(store, 'Target');
          assert.equal(saved.description, value.trim() || undefined);
          assert.deepEqual(saved.sets, original.sets);
        } else {
          assert.equal(store.getItem(companion.planKey), beforeDefault);
          assert.equal(store.getItem(training.libraryKey), beforeLibrary);
          assert.ok(shownText(ui).includes('240'));
          assert.equal(findControl(ui.render(), 'TextInput', descriptionLabel).props.value, value);
        }
      }
    }
  }
});

test('same-tree description edits compose and stale Editor cannot mutate a newly loaded same-kind draft', () => {
  const store = storage();
  const original = describedPlan();
  store.setItem('crux.planDraft', JSON.stringify(original));
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Editor' }));
  const ui = page(store);
  const nodes = ui.render();
  const input = findControl(nodes, 'TextInput', descriptionLabel).props.onChange;
  input('First');
  input('Second');
  findControl(nodes, 'Button', 'Save default').props.onClick();
  assert.equal(companion.readDefaultPlan(store).description, 'Second');

  const loaded = { ...original, description: 'New loaded notes' };
  training.saveWorkout(store, 'Loaded', loaded);
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Library' }));
  ui.click('Load Loaded');
  const expected = store.getItem('crux.planDraft');
  const saved = store.getItem(companion.planKey);
  input('Stale overwrite');
  findControl(nodes, 'Button', 'Save default').props.onClick();
  assert.equal(store.getItem('crux.planDraft'), expected);
  assert.equal(store.getItem(companion.planKey), saved);
  assert.equal(
    findControl(ui.render(), 'TextInput', descriptionLabel).props.value,
    'New loaded notes',
  );
});

test('Library mounts real transfer once with description/reps/time previews and resets its drafts on section exit', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Library' }));
  const ui = page(store);
  assert.equal(
    ui.render().filter(node => node.type === 'Button' && node.props.label === 'Import workouts').length,
    1,
  );
  const plan = {
    exercises: [{
      discipline: 'boulder', system: 'V', grade: 'V1', reps: 3, restSeconds: 4, climbSeconds: 17,
    }],
    rounds: 2,
    description: 'Session focus',
  };
  ui.click('Import workouts');
  ui.input('Workout JSON to import', JSON.stringify([{ name: 'Imported', plan }]));
  ui.click('Review workouts');
  const preview = shownText(ui);
  assert.ok(preview.includes('V1 · 3 reps · 17s minimum · 4s rest'));
  assert.equal(preview.includes('V V1'), false);
  assert.ok(preview.includes('Session focus'));
  ui.click('Save reviewed workout');
  assert.equal(training.readWorkout(store, 'Imported').description, 'Session focus');

  ui.click('Export workout');
  ui.click('Export Imported');
  const exported = findControl(ui.render(), 'TextInput', 'Workout JSON to copy');
  assert.deepEqual(JSON.parse(exported.props.value), training.readLibrary(store));
  const oldExport = findControl(ui.render(), 'Button', 'Export Imported').props.onClick;
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Grades' }));
  ui.render();
  oldExport();
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Library' }));
  assert.equal(ui.render().some(node => node.type === 'TextInput'
    && ['Workout JSON to copy', 'Workout JSON to import'].includes(node.props.label)), false);
});

test('all phone plan previews preserve description, original grade repetitions, timing and repeated sets', () => {
  const store = storage();
  const plan = describedPlan();
  training.saveWorkout(store, 'Circuit', plan);
  store.setItem(companion.planKey, JSON.stringify(plan));
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Library' }));
  const ui = page(store);
  let text = shownText(ui);
  for (const expected of [
    'YDS 5.9 · 5 reps · 12s minimum · 120s rest',
    'Exercises 1–2 ×3 per round',
    '2 rounds',
    'Old notes',
  ]) {
    assert.ok(text.includes(expected), expected);
  }

  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Editor' }));
  text = shownText(ui);
  assert.ok(text.includes('Old notes'));
  ui.input(descriptionLabel, 'Too long '.repeat(40));
  ui.click('Save default');
  assert.equal(companion.readDefaultPlan(store).description, 'Old notes');
  ui.input(descriptionLabel, 'Corrected');
  ui.click('Save default');
  assert.equal(companion.readDefaultPlan(store).description, 'Corrected');
});

test('Workout summaries use singular and plural repetitions for any-grade and required targets', () => {
  for (const anyGrade of [false, true]) {
    for (const reps of [1, 3]) {
      const store = storage();
      const plan = {
        exercises: [{ ...legacy, anyGrade, reps, climbSeconds: 12 }],
        rounds: 1,
      };
      training.saveWorkout(store, 'Repetitions', plan);
      store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Library' }));
      const text = shownText(page(store));
      const target = anyGrade ? 'Any grade' : 'YDS 5.9';
      assert.ok(text.includes(`${target} · ${reps} ${reps === 1 ? 'rep' : 'reps'} · 12s minimum`));
      if (reps === 1) assert.equal(text.includes('1 reps'), false);
    }
  }
});


test('phone boulder preferences and reference controls round trip expanded grades and Australian', () => {
  for (const [system, grade, next] of [['Australian', '12/14', '16'], ['UIAA', 'IV+', 'IV/V'], ['UIAA', 'XI+', 'XII-'], ['Ewbank', '12', '12/14']]) {
    const store = storage();
    store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Grades', preferenceDiscipline: 'boulder' }));
    training.setPreference(store, 'boulder', { system, grade });
    const ui = page(store);
    ui.click('Harder onsight'); ui.click('Save grade preference');
    assert.deepEqual(training.readPreferences(store).boulder, { system, grade: next });
    ui.click('Editor'); ui.click('Bouldering');
    assert.equal(JSON.parse(store.getItem('crux.planDraft')).exercises[0].grade, next);
    ui.click('Harder reference'); ui.click('Easier reference');
    const draft = JSON.parse(store.getItem('crux.planDraft'));
    assert.equal(draft.exercises[0].grade, next);
    assert.equal(draft.exercises[0].system, system);
    ui.input('Workout name (1–40 characters)', 'Boulder reference');
    ui.click('Save named workout');
    assert.equal(training.readWorkout(store, 'Boulder reference').exercises[0].grade, next);
  }
});

test('phone Indoor boulder editor uses full ladders while rope preferences keep canonical rungs', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout' }));
  store.setItem('crux.planDraft', JSON.stringify({ exercises: [
    { ...legacy, discipline: 'boulder', system: 'UIAA', grade: 'IV+', offset: 0, climbSeconds: 0 },
    { ...legacy, offset: 0, climbSeconds: 0 },
  ], rounds: 1 }));
  const ui = page(store);
  ui.click('Harder reference');
  assert.equal(JSON.parse(store.getItem('crux.planDraft')).exercises[0].grade, 'IV/V');
  ui.click('Grades'); ui.click('UIAA');
  // Lead preferences still use the canonical ladder with no boulder-only rungs.
  for (let i = 0; i < 6; i++) ui.click('Harder onsight');
  ui.click('Save grade preference');
  assert.equal(training.readPreferences(store).lead.grade, 'V-');
  assert.equal(ui.render().some(node => node.type === 'Button' && node.props.label === 'Australian'), false);
});

test('phone previous-climb edits wrap expanded boulder ladders in Indoor and Boulder without altering the watch record', () => {
  const hidden = () => null;
  const unrelatedViews = {
    activityDetails: hidden, compareView: hidden, lapsView: hidden, inspectorView: hidden,
    sessionPerformance: hidden, cropView: hidden, journalView: hidden, courseView: hidden,
    trackView: hidden, effortProfile: hidden, trackPhases: () => [],
  };
  for (const mode of ['Indoor', 'Boulder']) {
    for (const [system, grade, next] of [['Australian', '12/14', '16'], ['UIAA', 'IV+', 'IV/V'], ['UIAA', 'XI+', 'XII-'], ['Ewbank', '12', '12/14']]) {
      const store = storage(), now = Date.now(), startedAt = now - 60000;
      const recorded = session.createSession(mode, startedAt, { discipline: 'boulder', system });
      session.startAttempt(recorded, startedAt + 1000, { discipline: 'boulder', system, grade });
      session.finishAttempt(recorded, startedAt + 10000, { style: 'Flash' });
      session.finishSession(recorded, startedAt + 20000);
      companion.saveClimb(store, recorded, now);
      store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: startedAt }));
      const ui = page(store, unrelatedViews);
      ui.click('Edit'); ui.click('Grade +');
      assert.equal(companion.readHistory(store)[0].session.attempts[0].grade, next);
      ui.click('Grade −');
      assert.equal(companion.readHistory(store)[0].session.attempts[0].grade, grade);
      ui.click('Grade +'); ui.click('Reset to watch version');
      assert.equal(companion.readHistory(store)[0].session.attempts[0].grade, grade);
      assert.equal(JSON.parse(store.getItem(companion.historyKey))[0].session.attempts[0].grade, grade);
    }
  }
});


test('phone offers Australian explicitly for boulder preferences and references only', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Grades', preferenceDiscipline: 'boulder' }));
  const ui = page(store);
  ui.click('Australian'); ui.click('Save grade preference');
  assert.deepEqual(training.readPreferences(store).boulder, { system: 'Australian', grade: '12/14' });
  ui.click('Editor'); ui.click('Bouldering');
  ui.click('V'); ui.click('Australian');
  ui.click('Harder reference');
  assert.equal(JSON.parse(store.getItem('crux.planDraft')).exercises[0].grade, '16');
  ui.click('Top rope');
  assert.equal(ui.render().some(node => node.type === 'Button' && node.props.label === 'Australian'), false);
});
