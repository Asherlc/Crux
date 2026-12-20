import { daylight } from '../common/daylight.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as companion from '../common/companion.js';
import * as pitchGrades from '../common/pitch-grades.js';
import { effortProfile as buildEffortProfile } from '../setting/track.js';
import { readImports } from '../common/import.js';
import * as analytics from '../common/analytics.js';
import * as workouts from '../common/workouts.js';
import * as grades from '../common/grades.js';
import * as session from '../common/session.js';
import * as areas from '../common/areas.js';
import * as areaSettings from '../setting/areas.js';
import * as training from '../common/training.js';
import * as hangboard from '../common/hangboard.js';
import * as liveMap from '../common/live-map.js';
import * as outdoor from '../common/outdoor.js';
import { toByteArray, fromByteArray } from 'base64-js';
import * as courseHelpers from '../setting/courses.js';
import { courseHills } from '../common/hills.js';
import * as loadData from '../common/load.js';
import * as loadComparison from '../common/load-comparison.js';
import * as recoveryData from '../common/recovery.js';
import * as cropData from '../common/crop.js';
import * as pauseData from '../common/pause-view.js';
import { formatDistance, locatedPauses } from '../common/navigation.js';
import { savePaused, clearPaused } from '../setting/in-progress.js';
import * as programData from '../common/program.js';
import * as programStorage from '../common/programs.js';
import * as watchData from '../common/watch.js';
import * as breakdownData from '../common/breakdown.js';
import * as periodData from '../common/periods.js';
import * as calendarData from '../common/calendar.js';
import * as mountainData from '../common/mountain.js';

function storage() {
  const values = new Map();
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}

function page(storage, trackView = null, attemptView = null, extensions = {}) {
  let definition;
  const node = type => (props, children = []) => ({ type, props, children });
  if (!attemptView) {
    const source = readFileSync(new URL('../setting/attempt.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
    attemptView = new Function('View', 'Text', 'detectedFalls', source + '\nreturn attemptView;')(node('View'), node('Text'), session.detectedFalls);
  }
  const native = { View: node('View'), Text: node('Text'), TextInput: node('TextInput'), Button: node('Button'), Image: node('Image') };
  const load = (file, dependencies, name) => {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
    return new Function(...Object.keys(dependencies), source + `\nreturn ${name};`)(...Object.values(dependencies));
  };
  const livePinView = load('../setting/pins.js', { ...native, ...liveMap, ...outdoor }, 'livePinView');
  const track = load('../setting/track.js', { ...native, ...outdoor, locatedPauses }, '({liveTrackView, trackView, trackModel, trackPhases, effortProfile, effortAttempt})');
  if (!trackView) trackView = track.trackView;
  const { liveTrackView } = track;
  const effortView = extensions.effortView || load('../setting/effort.js', { ...native, ...track }, 'effortView');
  const liveView = load('../setting/live.js', { daylight, ...native, ...liveMap, ...outdoor, ...areaSettings, livePinView, liveTrackView }, 'liveView');
  const { journalView, savedPinsView } = load('../setting/journal.js', { ...native, ...companion, ...pitchGrades, ...liveMap, ...outdoor, ...areaSettings, ...areas, toByteArray, fromByteArray, ...extensions }, '({journalView, savedPinsView})');
  const courseView = load('../setting/course-view.js', { daylight, ...native, ...areaSettings, ...companion, ...areas, ...outdoor, ...courseHelpers, courseHills }, 'courseView');
  const routeEditor = load('../setting/route-editor.js', { ...native, ...areaSettings, ...areas, ...grades, ...session, ...outdoor }, 'routeEditor');
  const zones = load('../setting/zones.js', { ...native, ...loadData }, '({recordedMetrics, zoneDistributionView})');
  const performance = load('../setting/performance.js', { ...native, ...analytics, ...loadData, ...loadComparison, ...recoveryData }, '({sessionPerformance, trainingView})');
  const periodsView = load('../setting/periods.js', { ...native, ...periodData, ...workouts, ...programData, ...analytics, ...breakdownData, ...session, ...grades }, 'periodsView');
  const cropView = load('../setting/crop-view.js', { ...native, ...companion, ...session, ...analytics, ...loadData, ...cropData, ...track, formatDistance }, 'cropView');
  const inProgressView = load('../setting/in-progress.js', { ...native, ...companion, ...session, ...analytics, ...loadData, ...pauseData, ...outdoor, ...track, attemptView, locatedPauses }, 'inProgressView');
  const logbook = load('../setting/logbook.js', { ...native, ...companion, ...pitchGrades, ...analytics, ...outdoor, ...hangboard, bytes: areas.bytes }, '({logbookView, activityDetails})');
  const { lapsView, motionSummary } = load('../setting/laps.js', { ...native, ...hangboard, ...session, ...mountainData, locatedPauses }, '({lapsView, motionSummary})');
  const inspectorView = load('../setting/inspector.js', { ...native, ...outdoor, locatedPauses }, 'inspectorView');
  const compareView = load('../setting/compare.js', { ...native, ...companion, ...analytics, ...grades, ...session, ...hangboard, ...loadData }, 'compareView');
  const programView = load('../setting/programs.js', { ...native, ...programData, ...programStorage, ...training }, 'programView');
  const workoutTransferView = load('../setting/workout-transfer.js', { ...native, ...training }, 'workoutTransferView');
  const scheduleView = load('../setting/schedule.js', { ...native, ...programData, ...programStorage, ...companion, ...watchData, ...hangboard, ...workouts, ...calendarData }, 'scheduleView');
  const calendarDeps = { ...native, ...programData, ...programStorage, ...companion, ...watchData, ...hangboard, ...workouts, ...training, ...calendarData };
  const notes = load('../setting/calendar-notes.js', calendarDeps, '({readCalendarNotes, calendarNotes})');
  const calendarActions = load('../setting/calendar-actions.js', calendarDeps, 'calendarActions');
  const calendarView = load('../setting/calendar.js', { ...calendarDeps, ...notes, calendarActions }, 'calendarView');
  const importView = load('../setting/import.js', { ...native, readImports, ...companion }, 'importView');
  const pitchGradesView = load('../setting/pitch-grades.js', { ...native, ...companion, ...pitchGrades, ...outdoor }, 'pitchGradesView');
  const dependencies = { ...zones, effortView, effortProfile: track.effortProfile, pitchGradesView, ...pitchGrades, importView, ...companion, ...analytics, ...workouts, ...grades, ...session, ...areas, ...areaSettings, ...training, ...hangboard, ...liveMap, ...performance, ...programStorage, ...logbook, ...breakdownData, periodsView, trackPhases: track.trackPhases, lapsView, motionSummary, inspectorView, compareView, programView, scheduleView, calendarView, workoutTransferView, trackView, attemptView, liveView, journalView, savedPinsView, courseView, routeEditor, cropView, inProgressView, pitchProfile: () => null, ...extensions,
    AppSettingsPage: value => { definition = value; }, Section: node('Section'), View: node('View'), Text: node('Text'), TextInput: node('TextInput'), Button: node('Button') };
  const source = readFileSync(new URL('../setting/index.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '');
  new Function(...Object.keys(dependencies), source)(...Object.values(dependencies));
  const render = () => {
    const nodes = [];
    const walk = value => { if (value && typeof value === 'object') { nodes.push(value); (value.children || []).forEach(walk); } };
    walk(definition.build({ settingsStorage: storage }));
    return nodes;
  };
  const click = label => {
    const button = render().find(value => value.type === 'Button' && value.props.label === label);
    if (!button) assert.fail(`Missing ${label}\n${render().filter(value => value.type === 'Text').flatMap(value => value.children).join('\n')}`);
    button.props.onClick();
  };
  const input = (label, value) => {
    const field = render().find(node => node.type === 'TextInput' && node.props.label === label);
    assert.ok(field, `Missing ${label}`); field.props.onChange(value);
  };
  return { render, click, input };
}

test('Workout integrates real Programs and Schedule while preserving editor drafts and guarding actions after tab leave', () => {
  const store = storage();
  const legacy = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 2, restSeconds: 60 };
  const editorDraft = JSON.stringify({ exercises: [legacy], rounds: 2 });
  store.setItem('crux.planDraft', editorDraft);
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Programs' }));
  training.saveWorkout(store, 'Routes', legacy);
  const ui = page(store);
  const fields = ui.render();
  const name = fields.find(node => node.props.label === 'Program name (1–40 characters)').props.onChange;
  const save = fields.find(node => node.props.label === 'Save program').props.onClick;
  const before = store.getItem('crux.view');
  name('B'); name('Bl'); name('Block');
  assert.equal(store.getItem('crux.view'), before);
  save(); assert.equal(programStorage.readPrograms(store)[0].name, 'Block');
  ui.click('Assign named workout'); ui.click('Use workout Routes');
  assert.ok(texts(ui).includes('Routes · 1 exercise · 1 round'));
  ui.click('Save program');
  const confirm = ui.render().find(node => node.props.label === 'Confirm program overwrite').props.onClick;
  ui.click('Live'); ui.render(); confirm();
  assert.equal(programStorage.readPrograms(store)[0].weeks[0].days[0], null);
  ui.click('Workout'); ui.render();
  assert.ok(texts(ui).includes('Routes · 1 exercise · 1 round'));
  assert.ok(!ui.render().some(node => node.props.label === 'Confirm program overwrite'));
  ui.click('Save program'); ui.click('Confirm program overwrite');
  ui.click('Schedule');
  assert.ok(ui.render().some(node => node.props.label === 'Start date (YYYY-MM-DD)'));
  ui.input('Start date (YYYY-MM-DD)', workouts.localDate());
  ui.click('Start program'); ui.click('Confirm start');
  assert.equal(programStorage.readActive(store).program.name, 'Block');
  assert.ok(texts(ui).includes('Today follows the program workout Routes.'), texts(ui).join('\n'));
  ui.click('Leave program');
  const leave = ui.render().find(node => node.props.label === 'Confirm leave').props.onClick;
  ui.click('Logbook'); ui.render(); leave();
  assert.equal(programStorage.readActive(store).program.name, 'Block');
  assert.equal(store.getItem('crux.planDraft'), editorDraft);
});

test('Workout explains today precedence for program rest, workout, open day and calendar overrides', () => {
  const store = storage(), today = workouts.localDate();
  const legacy = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 2, restSeconds: 60 };
  store.setItem(companion.planKey, JSON.stringify(legacy));
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Programs' }));
  const ui = page(store);
  assert.ok(texts(ui).includes('The saved default applies because today has no one-off workout or program day.'));
  const days = Array(7).fill(null);
  days[0] = { name: 'Rest' };
  programStorage.startProgram(store, { name: 'Block', description: '', weeks: [{ goal: '', days }] }, today);
  assert.equal(companion.readPlan(store), null);
  assert.ok(texts(ui).includes('Today’s program rest or note day has no workout target.'));
  companion.schedulePlan(store, [today], { ...legacy, reps: 7 });
  assert.equal(companion.readPlan(store).reps, 7);
  assert.ok(texts(ui).includes('Today uses a scheduled one-off workout.'));
  companion.clearScheduledPlan(store, today);
  days[0] = null;
  programStorage.startProgram(store, { name: 'Open', description: '', weeks: [{ goal: '', days }] }, today, true);
  assert.deepEqual(companion.readPlan(store), legacy);
  assert.ok(texts(ui).includes('The saved default applies because today has no one-off workout or program day.'));
});

test('Workout summary reads each source once and derives the same target as the companion', () => {
  const store = storage(), today = workouts.localDate();
  const plan = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 2, restSeconds: 60 };
  store.setItem(companion.planKey, JSON.stringify(plan));
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Programs' }));
  const days = Array(7).fill(null);
  const calls = { saved: 0, calendar: 0, active: 0, day: 0 };
  const ui = page(store, undefined, undefined, {
    readPlan: () => { throw Error('Summary must reuse existing sources'); },
    readDefaultPlan: value => { calls.saved++; return companion.readDefaultPlan(value); },
    readCalendar: value => { calls.calendar++; return companion.readCalendar(value); },
    readActive: value => { calls.active++; return programStorage.readActive(value); },
    scheduledDay: (...args) => { calls.day++; return programStorage.scheduledDay(...args); },
  });
  for (const day of [null, { name: 'Rest' }, { name: 'Routes', plan }]) {
    days[0] = day;
    programStorage.startProgram(store, { name: 'Block', description: '', weeks: [{ goal: '', days }] }, today, true);
    for (const oneOff of [false, true]) {
      if (oneOff) companion.schedulePlan(store, [today], { ...plan, reps: 7 });
      for (const key of Object.keys(calls)) calls[key] = 0;
      const nodes = ui.render();
      assert.deepEqual(calls, { saved: 1, calendar: 1, active: 1, day: 1 });
      const activeText = nodes.find(node => node.type === 'Text' && node.children[0]?.startsWith('Active today')).children[0];
      const expected = companion.readPlan(store);
      if (expected) assert.ok(activeText.includes(`${expected.reps} reps`));
      else assert.ok(activeText.endsWith('None'));
      if (oneOff) companion.clearScheduledPlan(store, today);
    }
  }
});

test('damaged active program keeps one-off/default fallback and provides Schedule repair without rewriting the copy', () => {
  const store = storage(), today = workouts.localDate();
  const plan = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 2, restSeconds: 60 };
  store.setItem(companion.planKey, JSON.stringify(plan));
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Programs' }));
  const ui = page(store);
  for (const damaged of ['{', JSON.stringify({ start: today, program: { name: 'Broken' } })]) {
    store.setItem(programStorage.activeProgramKey, damaged);
    assert.deepEqual(companion.readPlan(store), plan);
    assert.ok(texts(ui).join('\n').includes('The saved default applies because today has no one-off workout or program day.'));
    assert.ok(texts(ui).join('\n').includes('Open Schedule to leave the damaged program or choose a replacement.'));
    companion.schedulePlan(store, [today], { ...plan, reps: 7 });
    assert.equal(companion.readPlan(store).reps, 7);
    assert.ok(texts(ui).join('\n').includes('Today uses a scheduled one-off workout.'));
    assert.ok(texts(ui).join('\n').includes('7 reps'));
    assert.equal(store.getItem(programStorage.activeProgramKey), damaged);
    companion.clearScheduledPlan(store, today);
  }
  store.removeItem(companion.planKey);
  assert.equal(companion.readPlan(store), null);
  assert.ok(texts(ui).join('\n').includes('No workout target is active today.'));
  ui.click('Schedule');
  assert.ok(ui.render().some(node => node.props.label === 'Leave damaged program'));
  assert.equal(store.getItem(programStorage.activeProgramKey), JSON.stringify({ start: today, program: { name: 'Broken' } }));
});

test('native paginated phone editors change effective data and exported JSON, then reset to watch', () => {
  const store = storage();
  const climb = session.createSession('Outdoor', 1000, { system: 'YDS' });
  for (let i = 0; i < 7; i++) {
    session.startAttempt(climb, 2000 + i * 2000, { system: 'YDS', grade: '5.9' });
    session.finishAttempt(climb, 3000 + i * 2000);
  }
  session.finishSession(climb, 20000);
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const { render, click } = page(store);
  assert.equal(render().filter(value => value.props.label === 'Lead falls').length, 0);
  click('Edit');
  assert.equal(render().filter(value => value.props.label === 'Lead falls').length, 1);
  click('Grade +'); click('Flash');
  render().find(value => value.props.label === 'Lead falls').props.onChange('2');
  render().find(value => value.props.label === 'Longest fall (m, blank if unknown)').props.onChange('4.5');
  render().find(value => value.props.label === 'Linked outdoor pitches').props.onChange('3');
  click('Export FIT');
  const exported = JSON.parse(render().find(value => value.props.label === 'Session JSON').props.value);
  assert.equal(exported.attempts[0].grade, grades.outdoorGrades.YDS[grades.outdoorGrades.YDS.indexOf('5.9') + 1]);
  assert.equal(exported.attempts[0].style, 'Flash');
  assert.equal(exported.attempts[0].falls, 2);
  assert.equal(exported.attempts[0].maxFallM, 4.5);
  assert.equal(exported.attempts[0].pitchCount, 3);
  assert.equal(JSON.parse(store.getItem(companion.historyKey))[0].session.attempts[0].grade, '5.9');
  click('Reset to watch version');
  assert.equal(companion.readHistory(store)[0].session.attempts[0].grade, '5.9');
  click('Done');
  assert.equal(render().filter(value => value.props.label === 'Lead falls').length, 0);
  click('Next');
  assert.equal(render().filter(value => value.props.label === 'Edit').length, 2);
  assert.equal(render().filter(value => value.props.label === 'Lead falls').length, 0);
  climb.mode = 'Indoor';
  companion.saveClimb(store, climb);
  const labels = render().filter(value => value.type === 'Text').flatMap(value => value.children);
  assert.ok(!labels.includes('Session sections'));
  assert.ok(labels.some(value => typeof value === 'string' && value.startsWith('Hardest sent:')));
});

function groupedOutdoor() {
  const climb = session.createSession('Outdoor', 1000, { discipline: 'rock', system: 'YDS' });
  [16, 15, 1, 3, 1, 2, 1].forEach((pitchCount, index) => {
    const attempt = session.startAttempt(climb, 2000 + index * 2000, {
      pitchCount, nextPitch: [1, 4, 6].includes(index), discipline: 'rock', system: 'YDS', grade: index === 1 ? '5.11b/c' : '5.9', style: 'Redpoint',
    });
    if (index < 2) attempt.guidePitches = Array.from({ length: pitchCount }, (_, i) => ({ discipline: 'rock', system: 'YDS', grade: i % 2 ? '5.10a/b' : '5.9' }));
    session.finishAttempt(climb, 3000 + index * 2000);
  });
  session.finishSession(climb, 20000);
  return climb;
}

test('synced 3D Mountain detail uses shared travel totals, honest coverage and horizontal fallback scope', () => {
  const store = storage(), climb = smallActivity(1000, 'Outdoor');
  climb.mountain = true; climb.distance3D = true;
  climb.phaseStats = {
    approach: { distanceM: 5, horizontalM: 3, distance3DCount: 1, gpsCount: 1 },
    descent: { distanceM: 10, horizontalM: 10, distance3DCount: 0, gpsCount: 1 },
    prep: { distanceM: 20, gpsCount: 1 },
  };
  companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const raw = store.getItem(companion.historyKey), ui = page(store), values = texts(ui);
  assert.ok(values.includes('3D travel'));
  assert.ok(values.includes('Travel 15 m · horizontal reference 13 m'));
  assert.ok(values.includes('Height-paired legs 1 of 2 accepted legs'));
  assert.ok(values.some(value => value.includes('Rest, preparation and climbing remain horizontal.')));
  assert.deepEqual(analytics.travelDistanceSummary(companion.readHistory(store)[0].session), { distanceM: 15, horizontalM: 13, paired: 1, legs: 2 });
  assert.equal(store.getItem(companion.historyKey), raw);
  delete climb.phaseStats.descent.distance3DCount; companion.saveClimb(store, climb);
  assert.ok(texts(ui).includes('Height-paired legs Unavailable'));
  climb.phaseStats = {}; companion.saveClimb(store, climb);
  assert.ok(texts(ui).includes('Travel Unavailable · horizontal reference Unavailable'));
  assert.ok(texts(ui).includes('Height-paired legs Unavailable'));
  climb.distance3D = false; companion.saveClimb(store, climb);
  assert.ok(!texts(ui).includes('3D travel'));
});

test('Outdoor phone summary hides empty travel timings and retains actual legacy timings', () => {
  const store = storage(), climb = session.createSession('Outdoor', 1000, { system: 'YDS' });
  session.finishSession(climb, 2000);
  companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  assert.equal(texts(page(store)).some(value => typeof value === 'string' && value.startsWith('Approach ')), false);
  const legacy = session.createSession('Outdoor', 10000, { system: 'YDS' });
  session.setPhase(legacy, 'approach', 15000);
  session.setPhase(legacy, 'prep', 18000);
  session.setPhase(legacy, 'descent', 25000);
  session.setPhase(legacy, 'rest', 32000);
  session.finishSession(legacy, 35000);
  companion.saveClimb(store, legacy);
  store.setItem('crux.view', JSON.stringify({ selected: 10000 }));
  const labels = texts(page(store));
  assert.ok(labels.includes('Approach 0m 3s · preparation 0m 7s · descent 0m 7s'));
});

test('Mountain detail requires the Outdoor variant flag and omits unknown motion values', () => {
  for (const [mode, mountain, heading] of [['Outdoor', true, 'Mountain'], ['Outdoor', false, 'Outdoor climbing'], ['Indoor', true, 'Indoor climbing']]) {
    const store = storage(), climb = smallActivity(1000, mode); climb.mountain = mountain;
    companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
    const ui = page(store), values = texts(ui);
    assert.ok(values.includes(heading));
    assert.ok(!values.some(value => /^(Speed|Pace|Cadence|Step length|Vertical|Max speed) /.test(value)));
  }
});

test('Mountain detail uses real measured overall motion in three compact rows without precision dumps', () => {
  const store = storage(), climb = smallActivity(1000, 'Outdoor');
  climb.mountain = true; climb.finishedAt = 101000;
  climb.motion = { distanceM: 250, speedMs: 90000, cadenceSteps: 120, cadenceMs: 90000, strideM: 250, strideSteps: 400,
    verticalM: 10, verticalMs: 90000, maxSpeed: 12.345 };
  companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const values = texts(page(store));
  for (const value of ['Mountain', 'Speed 10.0 km/h · Pace 6:00 /km', 'Cadence 80 steps/min · Step length 0.63 m/step', 'Vertical 400 m/h · Max speed 12.3 km/h']) {
    assert.equal(values.filter(text => text === value).length, 1, value);
  }
});

test('Calendar context is fresh and navigation preserves a library day with guarded entry return', () => {
  const store = storage(), date = '2026-12-18';
  companion.saveClimb(store, smallActivity(1000));
  const plan = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 2, restSeconds: 60 };
  training.saveWorkout(store, 'Routes', plan);
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Calendar', calendarDate: date }));
  let context, refresh;
  const ui = page(store, null, null, { calendarView: (storage, value, callback) => { if (value) { context = value; refresh = callback; } return null; } });
  ui.render();
  assert.deepEqual(context.history, companion.readHistory(store)); assert.equal(context.initialDate, date);
  const oldChoose = context.chooseLibrary;
  context.chooseLibrary(date); ui.render();
  assert.equal(JSON.parse(store.getItem('crux.view')).workoutSection, 'Library');
  ui.click('Schedule Routes'); ui.render();
  assert.equal(context.scheduleName, 'Routes'); assert.equal(context.initialDate, date);
  context.useDefault(); ui.render(); assert.equal(context.scheduleName, null);
  refresh(); ui.render();
  context.openEntry(1000, date); ui.render();
  assert.equal(JSON.parse(store.getItem('crux.view')).savedPins, false);
  assert.ok(ui.render().some(node => node.props.label === 'Back to calendar'));
  oldChoose('2026-12-19'); assert.equal(JSON.parse(store.getItem('crux.view')).tab, 'Logbook');
  ui.click('Back to calendar'); ui.render();
  assert.equal(context.initialDate, date);
  context.openEntry(1000, date); ui.render();
  const oldBack = ui.render().find(node => node.props.label === 'Back to calendar').props.onClick;
  ui.click('Trends'); ui.render(); oldBack();
  assert.equal(JSON.parse(store.getItem('crux.view')).tab, 'Trends');
  store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: 1000 }));
  assert.ok(!ui.render().some(node => node.props.label === 'Back to calendar'));
});

test('real Calendar actions and notes retain the chosen library and Logbook day while fresh visits start today', () => {
  const store = storage(), date = '2026-12-18', at = new Date(date + 'T12:00:00').getTime();
  const plan = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 2, restSeconds: 60 };
  companion.saveClimb(store, smallActivity(at)); store.setItem(companion.planKey, JSON.stringify(plan));
  training.saveWorkout(store, 'Routes', plan);
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Calendar' }));
  const ui = page(store);
  ui.input('Go to date (YYYY-MM-DD)', date); ui.click('Go to date');
  ui.click('Add day event'); ui.input('Day event', 'Private calendar reminder'); ui.click('Save day event');
  ui.input('Dates (YYYY-MM-DD, comma separated)', date); ui.click('Schedule selected plan');
  assert.deepEqual(companion.readCalendar(store)[date], plan);
  ui.click('Choose from library'); ui.click('Schedule Routes');
  assert.ok(texts(ui).includes('Selected · ' + date));
  assert.equal(JSON.parse(store.getItem('crux.view')).scheduleName, 'Routes');
  ui.click('Use saved default');
  assert.ok(texts(ui).includes('Selected · ' + date));
  const activity = ui.render().find(node => node.type === 'Button' && node.props.label.startsWith('Indoor ·'));
  assert.ok(activity); activity.props.onClick();
  assert.equal(JSON.parse(store.getItem('crux.view')).selected, at);
  ui.click('Back to calendar');
  assert.ok(texts(ui).includes('Selected · ' + date));
  assert.ok(!store.getItem('crux.view').includes('Private calendar reminder'));
  ui.click('Logbook'); ui.click('Workout');
  assert.ok(texts(ui).includes('Selected · ' + workouts.localDate()));
  assert.equal(JSON.parse(store.getItem('crux.view')).calendarDate, null);
});

test('library Schedule rejects stale plan contents and an independent Library visit clears the chosen calendar day', () => {
  const store = storage(), plan = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 2, restSeconds: 60 };
  training.saveWorkout(store, 'Routes', plan);
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', workoutSection: 'Library', calendarDate: '2026-12-18' }));
  const ui = page(store, null, null, { calendarView: () => null });
  const stale = ui.render().find(node => node.props.label === 'Schedule Routes').props.onClick;
  training.saveWorkout(store, 'Routes', { ...plan, reps: 7 }, true); stale();
  assert.equal(JSON.parse(store.getItem('crux.view')).workoutSection, 'Library');
  ui.click('Editor'); ui.click('Library');
  assert.equal(JSON.parse(store.getItem('crux.view')).calendarDate, null);
  const navigation = ui.render().find(node => node.props.label === 'Schedule Routes').props.onClick;
  ui.click('Logbook'); ui.render(); navigation();
  assert.equal(JSON.parse(store.getItem('crux.view')).tab, 'Logbook');
});

test('grade/style breakdown is optional, paged, scale-specific and uses effective grouped entries once', () => {
  const store = storage(), climb = session.createSession('Outdoor', 1000, { discipline: 'rock', system: 'YDS' });
  const source = [['YDS', '5.9', 'Attempt'], ['YDS', '5.9', 'Flash'], ['French', '6a', 'Redpoint'],
    ['YDS', '5.10a', 'Redpoint'], ['YDS', '5.11a', 'Onsight'], ['YDS', null, 'Attempt'], ['French', '6b', 'Flash'], ['French', '6c', 'Attempt']];
  source.forEach(([system, grade, style], index) => {
    session.startAttempt(climb, 2000 + index * 2000, { discipline: 'rock', system, grade, style, pitchCount: index ? 1 : 16 });
    session.finishAttempt(climb, 3000 + index * 2000);
  });
  session.finishSession(climb, 20000); companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  let calls = 0;
  const ui = page(store, null, null, { gradeBreakdown: attempts => { calls++; return breakdownData.gradeBreakdown(attempts); } });
  ui.render(); assert.equal(calls, 0);
  ui.click('Show grade and style counts');
  assert.ok(texts(ui).includes('YDS 5.9 · 2 entries · 1 send'));
  assert.ok(texts(ui).some(value => value.includes('Attempt 1') && value.includes('Flash 1') && value.includes('Onsight 0')));
  assert.ok(texts(ui).includes('Grades page 1 of 2'));
  ui.click('Next grades');
  assert.ok(texts(ui).includes('French 6b · 1 entry · 1 send'));
  assert.ok(texts(ui).includes('French 6c · 1 entry · 0 sends'));
  const entry = companion.readHistory(store)[0], keys = companion.attemptKeys(entry.session);
  for (const key of keys.slice(2)) companion.editAttempt(store, 1000, key, { excluded: true });
  assert.ok(texts(ui).includes('Grades page 1 of 1'));
  assert.ok(texts(ui).includes('YDS 5.9 · 2 entries · 1 send'));
  const staleClose = ui.render().find(node => node.props.label === 'Hide grade and style counts').props.onClick;
  ui.click('Back to logbook'); ui.render(); staleClose();
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  assert.ok(ui.render().some(node => node.props.label === 'Show grade and style counts'));
  assert.ok(!store.getItem('crux.view').includes('breakdown'));
});

function phaseActivity(startedAt = 1000, mode = 'Outdoor') {
  const climb = smallActivity(startedAt, mode);
  climb.trace = [[0, 100, 100, 37, -122], [5, 110, 110, 37.001, -122], [10, null, null, null, null],
    [15, 120, 90, 37.002, -122], [20, 125, 95, 37.0025, -122]];
  climb.tracePhases = ['approach', 'climb', null, 'descent', 'descent'];
  climb.finishedAt = startedAt + 21000;
  return climb;
}

test('Outdoor phase selector computes choices only there and resets on changed samples, session and tab', () => {
  const store = storage(), first = phaseActivity(), second = phaseActivity(50000);
  companion.saveClimb(store, first); companion.saveClimb(store, second);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const calls = [];
  const ui = page(store, (value, phase) => { calls.push([value.startedAt, phase]); return null; });
  ui.render(); assert.deepEqual(calls.at(-1), [1000, null]);
  ui.click('Track · Descent'); ui.render(); assert.deepEqual(calls.at(-1), [1000, 'descent']);
  const stale = ui.render().find(node => node.props.label === 'Track · Approach').props.onClick;
  store.setItem('crux.view', JSON.stringify({ selected: 50000 })); ui.render(); stale(); ui.render();
  assert.deepEqual(calls.at(-1), [50000, null]);
  ui.click('Track · Descent');
  second.tracePhases = Array(5).fill('climb'); companion.saveClimb(store, second);
  ui.render(); assert.deepEqual(calls.at(-1), [50000, null]);
  const before = store.getItem('crux.view'); ui.click('Trends'); ui.render(); stale();
  assert.equal(JSON.parse(store.getItem('crux.view')).tab, 'Trends');
  assert.ok(!before.includes('descent'));
  const indoor = phaseActivity(90000, 'Indoor'); companion.saveClimb(store, indoor);
  store.setItem('crux.view', JSON.stringify({ selected: 90000 }));
  const indoorUI = page(store, () => null, null, { trackPhases: () => { throw Error('Only Outdoor needs phase choices'); } });
  assert.ok(!indoorUI.render().some(node => node.props.label?.startsWith('Track ·')));
});

test('phase track renders real recorded phase data once, handles gaps and leaves legacy overview available', () => {
  const store = storage(), climb = phaseActivity();
  companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store);
  assert.ok(ui.render().some(node => node.props.label === 'Track · Descent'));
  ui.click('Track · Descent');
  assert.ok(ui.render().some(node => node.props.label === '✓ Track · Descent'));
  assert.equal(texts(ui).filter(value => value === 'Descent terrain').length, 1);
  assert.equal(texts(ui).filter(value => value === 'Descent elevation · full wall time').length, 1);
  assert.ok(texts(ui).includes('2 recorded locations · 56 m connected track'));
  assert.ok(!texts(ui).includes('Full-session elevation'));
  delete climb.tracePhases; companion.saveClimb(store, climb);
  assert.ok(!ui.render().some(node => node.props.label?.startsWith('Track ·')));
  assert.ok(texts(ui).some(value => /track|elevation/i.test(value)));
});

test('Trends Redpoint personal bests pair chronological dates with positions on the selected grade ladder', () => {
  const store = storage(), climb = session.createSession('Outdoor', 1000, { discipline: 'rock', system: 'YDS' });
  [['5.9', 'Redpoint'], ['5.10a', 'Redpoint'], ['5.10a', 'Redpoint'], ['5.11a', 'Attempt']].forEach(([grade, style], index) => {
    session.startAttempt(climb, 2000 + index * 2000, { discipline: 'rock', system: 'YDS', grade, style });
    session.finishAttempt(climb, 3000 + index * 2000);
  });
  session.finishSession(climb, 12000); companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ tab: 'Trends', mode: 'Outdoor', period: 'all', analysisScale: 'YDS' }));
  const ui = page(store), nodes = ui.render(), labels = texts(ui);
  assert.ok(labels.includes('Chronological improvements within this period, mode and scale. Bar position follows the recorded grade ladder.'));
  assert.ok(labels.some(value => value.includes('YDS 5.9')));
  assert.ok(labels.some(value => value.includes('YDS 5.10a')));
  const ladderBars = nodes.filter(node => node.type === 'View' && node.props.style?.height === '6px' && node.props.style?.backgroundColor === '#304253');
  assert.equal(ladderBars.length, 2);
  const yds = grades.outdoorGrades.YDS;
  assert.deepEqual(['5.9', '5.10a'].map(grade => grades.gradeRank('YDS', grade)), ['5.9', '5.10a'].map(grade => yds.indexOf(grade)));
  for (const [scale, grade] of [['YDS', '5.10a'], ['Ewbank', '12/14'], ['UIAA', 'IV/V']]) {
    const rankLadder = (scale === 'YDS' ? grades.outdoorGrades : grades.boulderGrades)[scale] || [];
    assert.equal(grades.gradeRank(scale, grade), rankLadder.indexOf(grade));
  }
  const fillWidths = ladderBars.map(node => node.children[0].props.style.width);
  assert.deepEqual(fillWidths, ['5.9', '5.10a'].map(grade => `${100 * (yds.indexOf(grade) + 1) / yds.length}%`));
  assert.ok(yds.indexOf('5.10a') > yds.indexOf('5.9'));
});

test('Trends computes only its selected tool and preserves activity filters across switches', () => {
  const store = storage(); companion.saveClimb(store, smallActivity(1000));
  const dateRange = { from: '2026-01-01', to: '2026-12-31' };
  store.setItem('crux.view', JSON.stringify({ tab: 'Trends', mode: 'Indoor', period: 'month', dateRange, periods: true }));
  const calls = { aggregate: 0, analysis: 0, rolling: 0, periods: 0 };
  const ui = page(store, null, null, {
    aggregate: (...args) => { calls.aggregate++; return companion.aggregate(...args); },
    analyze: (...args) => { calls.analysis++; return analytics.analyze(...args); },
    trainingView: () => { calls.rolling++; return null; },
    periodsView: (storage, history, mode, refresh) => {
      if (history === null) return null;
      assert.deepEqual(history, companion.readHistory(store)); assert.equal(mode, 'Indoor'); assert.equal(typeof refresh, 'function');
      calls.periods++; return null;
    },
  });
  ui.render(); assert.deepEqual(calls, { aggregate: 0, analysis: 0, rolling: 0, periods: 1 });
  const staleBack = ui.render().find(node => node.props.label === 'Back to activity trends').props.onClick;
  ui.click('Show rolling training'); ui.render();
  assert.equal(calls.aggregate, 0); assert.equal(calls.analysis, 0); assert.ok(calls.rolling > 0);
  ui.click('Back to activity trends'); ui.render();
  assert.ok(calls.aggregate > 0); assert.ok(calls.analysis > 0);
  const saved = JSON.parse(store.getItem('crux.view'));
  assert.equal(saved.period, 'month'); assert.deepEqual(saved.dateRange, dateRange);
  ui.click('Logbook'); ui.render(); staleBack();
  assert.equal(JSON.parse(store.getItem('crux.view')).tab, 'Logbook');
});

test('real period comparison uses fresh mode-scoped history, independent dates and guards callbacks on leave and re-entry', () => {
  const store = storage(), today = workouts.localDate(), yesterday = programData.shiftDay(today, -1);
  const at = new Date(yesterday + 'T12:00:00').getTime();
  companion.saveClimb(store, smallActivity(at)); companion.saveClimb(store, smallActivity(at + 10000, 'Outdoor'));
  const oldRange = { from: '2001-01-01', to: '2001-01-01' };
  store.setItem('crux.view', JSON.stringify({ tab: 'Trends', period: 'year', dateRange: oldRange }));
  const ui = page(store);
  ui.click('Compare periods');
  assert.ok(texts(ui).includes('Activity periods'));
  ui.click('Custom ranges');
  for (const [label, value] of [['A from', yesterday], ['A through', yesterday], ['B from', today], ['B through', today]]) ui.input(label, value);
  ui.click('Apply ranges');
  assert.ok(texts(ui).some(value => value.startsWith('Sessions · A 2 / B 0')));
  const staleMonth = ui.render().find(node => node.props.label === 'Monthly').props.onClick;
  ui.click('Indoor climbing'); ui.render(); staleMonth();
  assert.ok(ui.render().some(node => node.props.label === 'Weekly' && node.props.color === 'primary'));
  ui.click('Custom ranges');
  for (const [label, value] of [['A from', yesterday], ['A through', yesterday], ['B from', today], ['B through', today]]) ui.input(label, value);
  ui.click('Apply ranges');
  assert.ok(texts(ui).some(value => value.startsWith('Sessions · A 1 / B 0')));
  const todayAt = new Date(today + 'T00:00:00').getTime();
  companion.saveClimb(store, smallActivity(todayAt));
  assert.ok(texts(ui).some(value => value.startsWith('Sessions · A 1 / B 1')));
  const staleEarlier = ui.render().find(node => node.props.label === 'Earlier periods').props.onClick;
  ui.click('Logbook'); ui.render(); staleEarlier();
  assert.equal(JSON.parse(store.getItem('crux.view')).tab, 'Logbook');
  ui.click('Trends'); ui.render();
  assert.equal(ui.render().find(node => node.props.label === 'Series end · YYYY-MM-DD').props.value, today);
  assert.ok(!ui.render().some(node => node.props.label === 'A from'));
  const view = JSON.parse(store.getItem('crux.view'));
  assert.deepEqual(view.dateRange, oldRange); assert.equal(view.period, 'year');
  ui.click('Back to activity trends');
  assert.ok(!texts(ui).includes('Activity periods'));
});

test('Boulder grade breakdown shows the grade once and Hangboard offers no climbing breakdown', () => {
  const store = storage(); companion.saveClimb(store, smallActivity(1000, 'Boulder'));
  companion.saveClimb(store, smallActivity(50000, 'Hangboard'));
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store); ui.click('Show grade and style counts');
  assert.ok(texts(ui).includes('V1 · 1 entry · 1 send'));
  assert.ok(!texts(ui).includes('V V1 · 1 entry · 1 send'));
  store.setItem('crux.view', JSON.stringify({ selected: 50000 }));
  assert.ok(!ui.render().some(node => /grade and style counts/.test(node.props.label || '')));
});

test('Outdoor pitch ranges accumulate per route through 31 pitches, reset on a new route and cross entry pages', () => {
  const store = storage(), climb = groupedOutdoor();
  companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store), labels = texts(ui);
  assert.ok(labels.includes('1. Route 1 · P1–16'));
  assert.ok(labels.includes('2. Route 1 · P17–31'));
  assert.ok(labels.includes('3. Route 2 · P1'));
  assert.ok(labels.includes('4. Route 3 · P1–3'));
  assert.ok(labels.includes('5. Route 3 · P4'));
  assert.ok(labels.includes('Hardest recorded: YDS 5.11b/c'));
  const guideRows = labels.filter(label => /^P\d+ YDS/.test(label));
  assert.equal(guideRows.length, 8);
  assert.ok(guideRows.every(label => label.split(' · ').length <= 4));
  assert.ok(guideRows[4].startsWith('P17 YDS 5.9'));
  assert.ok(guideRows[7].endsWith('P31 YDS 5.9'));
  assert.equal(labels.filter(label => label === 'Watch pitch grades. This grouped effort has one overall recorded result.').length, 2);
  ui.click('Next');
  assert.equal(JSON.parse(store.getItem('crux.view')).attemptPage, 1);
  assert.ok(texts(ui).includes('6. Route 4 · P1–2'));
  assert.ok(texts(ui).includes('7. Route 4 · P3'));
});

test('Outdoor difficulty profile renders once before entries and follows edit or review on the visible page', () => {
  const store = storage(), climb = groupedOutdoor();
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: climb.startedAt }));
  const calls = []; let keyReads = 0;
  const ui = page(store, undefined, undefined, {
    pitchProfile: (sessionValue, rows, index) => {
      calls.push({ session: sessionValue, rows, index });
      return { type: 'View', props: { profile: true }, children: [{ type: 'Text', props: {}, children: ['Unified pitch profile'] }] };
    },
    attemptKeys: value => { keyReads++; return companion.attemptKeys(value); },
  });
  const rendered = ui.render();
  assert.equal(calls.length, 1);
  assert.equal(keyReads, 1);
  assert.equal(calls[0].session.mode, 'Outdoor');
  assert.equal(calls[0].rows.length, climb.attempts.length);
  assert.equal(calls[0].index, 0);
  assert.ok(rendered.some(node => node.props.profile));
  assert.ok(texts(ui).includes('Difficulty and measured altitude share elapsed time. Highlight follows the reviewed climb, edited pitch or first pitch on this page.'));
  assert.ok(!rendered.some(node => node.props.style && ['56px', '32px'].includes(node.props.style.height)));

  store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: climb.startedAt, editAttemptKey: companion.attemptKey(climb, 1) }));
  calls.length = 0; keyReads = 0; ui.render();
  assert.equal(calls.length, 1);
  assert.equal(keyReads, 1);
  assert.equal(calls[0].index, 1);
  store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: climb.startedAt,
    reviewAttemptKey: JSON.stringify([climb.startedAt, 1, climb.attempts[1].startedAt, climb.attempts[1].finishedAt]) }));
  calls.length = 0; keyReads = 0; ui.render();
  assert.equal(calls[0].index, 1);
  assert.equal(keyReads, 1);
});

test('phone pitch-count edits hide unmatched guides, keep overall grade and restore the watch ranges', () => {
  const store = storage(); companion.saveClimb(store, groupedOutdoor());
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store);
  ui.click('Edit'); ui.input('Linked outdoor pitches', '8');
  assert.ok(texts(ui).includes('1. Route 1 · P1–8'));
  assert.ok(texts(ui).includes('2. Route 1 · P9–23'));
  assert.equal(texts(ui).filter(label => label === 'Watch pitch grades. This grouped effort has one overall recorded result.').length, 1);
  assert.ok(!texts(ui).some(label => label.startsWith('P1 YDS')));
  assert.ok(texts(ui).includes('Hardest recorded: YDS 5.11b/c'));
  ui.click('Reset to watch version');
  assert.ok(texts(ui).includes('1. Route 1 · P1–16'));
  assert.ok(texts(ui).some(label => label.startsWith('P1 YDS')));
  ui.input('Linked outdoor pitches', '1');
  assert.ok(texts(ui).includes('1. Route 1 · P1'));
  assert.ok(!texts(ui).some(label => label.startsWith('P1 YDS')));
});

test('legacy grouped and single efforts do not invent guide grades and Indoor labels stay unchanged', () => {
  for (const mode of ['Outdoor', 'Indoor']) {
    const store = storage(), climb = session.createSession(mode, 1000, { system: 'YDS' });
    session.startAttempt(climb, 2000, { grade: '5.9', pitchCount: mode === 'Outdoor' ? 31 : 1 });
    session.finishAttempt(climb, 3000); session.finishSession(climb, 4000);
    companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
    const ui = page(store), labels = texts(ui);
    assert.ok(!labels.some(label => label.startsWith('Watch pitch grades') || /^P\d+ YDS/.test(label)));
    assert.ok(labels.includes(mode === 'Outdoor' ? '1. Route 1 · P1–31' : '1. Route 1'));
  }
});

test('Outdoor rock editor selects actual split grades while Indoor keeps its regular ladder', () => {
  const store = storage();
  const climb = session.createSession('Outdoor', 1000, { system: 'YDS' });
  session.startAttempt(climb, 2000, { system: 'YDS', grade: '5.11b' });
  session.finishAttempt(climb, 3000); session.finishSession(climb, 4000);
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store);
  ui.click('Edit');
  const ladder = grades.outdoorGrades.YDS;
  const steps = ladder.indexOf('5.11b/c') - ladder.indexOf('5.11b');
  assert.ok(steps > 0);
  for (let i = 0; i < steps; i++) ui.click('Grade +');
  assert.equal(companion.readHistory(store)[0].session.attempts[0].grade, '5.11b/c');
  ui.click('Export FIT');
  assert.equal(JSON.parse(ui.render().find(node => node.props.label === 'Session JSON').props.value).attempts[0].grade, '5.11b/c');
  ui.click('Reset to watch version');
  climb.mode = 'Indoor'; climb.attempts[0].discipline = 'lead';
  companion.saveClimb(store, climb);
  ui.click('Grade +');
  assert.equal(companion.readHistory(store)[0].session.attempts[0].grade, '5.11c');
});

test('detail renders supplied track when available and keeps session notes out of exported watch data', () => {
  const store = storage();
  const climb = session.createSession('Outdoor', 1000, { system: 'YDS' });
  session.finishSession(climb, 2000);
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  let called;
  const ui = page(store, value => { called = value; return { type: 'Text', props: {}, children: ['Native track view'] }; });
  assert.ok(ui.render().some(node => node.children.includes('Native track view')));
  assert.equal(called.startedAt, 1000);
  ui.render().find(node => node.props.label === 'Session notes (phone only)').props.onChange('Meet at the ledge');
  assert.equal(companion.readHistory(store)[0].notes, 'Meet at the ledge');
  ui.click('Export FIT');
  const json = ui.render().find(node => node.props.label === 'Session JSON').props.value;
  assert.equal(json.includes('Meet at the ledge'), false);
  assert.ok(!page(store).render().some(node => node.children.includes('Native track view')));
});

test('saved pins retain watch slot numbers, legacy coordinates and valid name, kind and note', () => {
  const store = storage();
  const climb = session.createSession('Outdoor', 1000, { system: 'YDS' });
  session.finishSession(climb, 5000);
  climb.gps = { pins: [null, { lat: 45, lon: -120 },
    { lat: 46, lon: -121, id: 2000, kind: 'Water', name: 'Spring', note: 'Filter water' },
    { lat: 47, lon: -122, id: 3000, kind: 'Unknown', name: 'Bad metadata', note: 'Ignore this' }] };
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const labels = page(store).render().filter(node => node.type === 'Text').flatMap(node => node.children);
  assert.ok(labels.includes('Pin 2: 45.00000, -120.00000'));
  assert.ok(labels.includes('Pin 3: 46.00000, -121.00000 · Spring · Water'));
  assert.ok(labels.includes('Filter water'));
  assert.ok(labels.includes('Pin 4: 47.00000, -122.00000'));
  assert.ok(!labels.includes('Ignore this'));
});

test('Trends applies inclusive local range only after validation and clears it', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Trends' }));
  const ui = page(store);
  const input = (label, value) => ui.render().find(node => node.props.label === label).props.onChange(value);
  input('From local date (YYYY-MM-DD, optional)', '2026-12-18');
  input('To local date (YYYY-MM-DD, optional)', '2026-12-19');
  ui.click('Apply date range');
  assert.deepEqual(JSON.parse(store.getItem('crux.view')).dateRange, { from: '2026-12-18', to: '2026-12-19' });
  input('To local date (YYYY-MM-DD, optional)', '2026-02-30');
  ui.click('Apply date range');
  assert.equal(JSON.parse(store.getItem('crux.view')).dateRange.to, '2026-12-19');
  assert.match(store.getItem('crux.message'), /valid local/);
  ui.click('Clear date range');
  assert.equal(JSON.parse(store.getItem('crux.view')).dateRange, null);
});

test('Areas exposes read-only selected pack JSON and source for terrain copying', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Areas' }));
  areaSettings.selectArea(store, { name: 'Crag', source: 'Example attribution', routes: [], approach: [[-122, 37], [-122.001, 37.001]] });
  const ui = page(store);
  assert.ok(!ui.render().some(node => node.props.label === 'Copy selected JSON'));
  ui.click('Maps and courses');
  const nodes = ui.render();
  const copy = nodes.find(node => node.props.label === 'Copy selected JSON');
  assert.equal(copy.props.multiline, true);
  assert.equal(JSON.parse(copy.props.value).source, 'Example attribution');
  assert.ok(nodes.some(node => node.children.includes('0 selected contour lines · Example attribution')));
});

test('Logbook lists independent memo JSON with session/pin labels and removes the slot on Clear', () => {
  const store = storage();
  companion.saveMemo(store, { startedAt: 1000, pin: 3, opus: 'TQ==' });
  const ui = page(store);
  assert.ok(ui.render().some(node => node.children.some(value => typeof value === 'string' && value.includes('Pin 3'))));
  assert.ok(!ui.render().some(node => node.props.label === 'Voice memo JSON'));
  ui.click('Voice memo');
  const copy = ui.render().find(node => node.props.label === 'Voice memo JSON');
  assert.equal(copy.props.multiline, true);
  assert.deepEqual(JSON.parse(copy.props.value), { startedAt: 1000, pin: 3, opus: 'TQ==' });
  companion.saveMemo(store, { startedAt: 2000, pin: 0, opus: 'TWFu' });
  assert.ok(ui.render().some(node => node.children.some(value => typeof value === 'string' && value.endsWith('· Session'))));
  ui.click('Clear memo');
  assert.equal(store.getItem(companion.memoKey), undefined);
  assert.ok(!ui.render().some(node => node.props.label === 'Voice memo JSON'));
  store.setItem(companion.memoKey, '{bad');
  ui.click('Clear memo');
  assert.equal(store.getItem(companion.memoKey), undefined);
});

function recordedLabels(fields) {
  const store = storage();
  const climb = session.createSession('Indoor', 1000, { system: 'YDS' });
  session.finishSession(climb, 601000);
  Object.assign(climb, fields);
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  return page(store).render().filter(node => node.type === 'Text').flatMap(node => node.children);
}

test('detail shows recorded kcal including zero and exact measured zone times with lower boundaries', () => {
  const labels = recordedLabels({ calorieDelta: 12.5, hrZones: { range: [90, 110, 130, 150, 170, 190], ms: [60500, 1000, 0, 250, 120000] } });
  assert.ok(labels.includes('Estimated recorded energy: 12.5 kcal'));
  assert.ok(labels.includes('Light · ≥90 bpm · 1m 0.5s'));
  assert.ok(labels.includes('Aerobic · ≥130 bpm · 0m 0s'));
  assert.ok(labels.includes('Anaerobic · ≥150 bpm · 0m 0.25s'));
  assert.ok(labels.includes('VO₂ max · ≥170 bpm · 2m 0s'));
  assert.ok(!labels.some(value => typeof value === 'string' && value.includes('≥190')));
  assert.ok(labels.some(value => typeof value === 'string' && value.includes('compatible Zepp watch profile') && value.includes('Gaps excluded')));
  assert.ok(recordedLabels({ calorieDelta: 0 }).includes('Estimated recorded energy: 0 kcal'));
});

test('legacy, missing and invalid zone values do not create a chart or fabricated readings', () => {
  const range = [90, 110, 130, 150, 170, 190];
  const ms = [1000, 0, 0, 0, 0];
  const holeRange = range.slice(); delete holeRange[2];
  const holeTimes = ms.slice(); delete holeTimes[1];
  for (const hrZones of [undefined, null, {}, { range, ms: [0, 0, 0, 0, 0] }, { range: holeRange, ms }, { range, ms: holeTimes },
    { range: [90, 110, 110, 150, 170, 190], ms }, { range: [0, 110, 130, 150, 170, 190], ms },
    { range: [90, 110, 130, 150, 170, 255], ms }, { range: [90, 110.5, 130, 150, 170, 190], ms },
    { range, ms: [1000, -1, 0, 0, 0] }, { range, ms: [1000, NaN, 0, 0, 0] }, { range, ms: [1000, Infinity, 0, 0, 0] },
    { range, ms: ['1000', 0, 0, 0, 0] }, { range: range.slice(1), ms }, { range, ms: ms.slice(1) }]) {
    const labels = recordedLabels({ hrZones });
    assert.ok(!labels.includes('Time in heart-rate zones'));
    assert.ok(labels.includes('No measured zone times available.'));
  }
  for (const calorieDelta of [undefined, null, -1, NaN, Infinity, '12']) {
    assert.ok(!recordedLabels({ calorieDelta }).some(value => typeof value === 'string' && value.startsWith('Estimated recorded energy:')));
  }
});

function reviewSession(mode, count) {
  const system = mode === 'Boulder' ? 'V' : 'YDS';
  const grade = mode === 'Boulder' ? 'V2' : '5.9';
  const climb = session.createSession(mode, 1000, { system });
  for (let i = 0; i < count; i++) {
    session.startAttempt(climb, 2000 + i * 2000, { system, grade });
    session.finishAttempt(climb, 3000 + i * 2000, { style: 'Flash', ascentM: 10 });
  }
  session.finishSession(climb, 20000 + count * 2000);
  climb.trace = [[1, 100, 10, 37.12345, -122.54321], [2, 110, 11, 37.12346, -122.54322]];
  return climb;
}

test('Review climb opens only one native review in every mode and passes absolute included index', () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder']) {
    const store = storage();
    const climb = reviewSession(mode, 7);
    companion.saveClimb(store, climb);
    store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
    const calls = [];
    const ui = page(store, () => null, (value, index) => {
      calls.push({ session: value, index });
      return { type: 'Text', props: {}, children: ['Review native ' + index] };
    });
    const reviews = () => ui.render().filter(node => node.type === 'Text' && node.children.some(value => typeof value === 'string' && value.startsWith('Review native ')));
    assert.equal(reviews().length, 0);
    ui.click('Review climb');
    assert.equal(reviews().length, 1); assert.equal(calls.at(-1).index, 0);
    assert.deepEqual(JSON.parse(JSON.parse(store.getItem('crux.view')).reviewAttemptKey), [1000, 0, 2000, 3000]);
    assert.equal(store.getItem('crux.view').includes('37.12345'), false);
    ui.click('Review climb');
    assert.equal(reviews().length, 1); assert.equal(calls.at(-1).index, 1);
    ui.click('Close review'); assert.equal(reviews().length, 0);
    ui.click('Next'); ui.click('Review climb');
    assert.equal(reviews().length, 1); assert.equal(calls.at(-1).index, 5);
    assert.equal(calls.at(-1).session.mode, mode);
    ui.click('Edit'); assert.equal(reviews().length, 0);
    ui.click('Done'); ui.click('Review climb');
    ui.click('Previous'); assert.equal(reviews().length, 0);
    ui.click('Review climb');
    ui.click('Back to logbook'); assert.equal(JSON.parse(store.getItem('crux.view')).reviewAttemptKey, null);
  }
});

test('review identity cannot follow a shifted attempt after watch resync', () => {
  const store = storage();
  const climb = reviewSession('Indoor', 2);
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store);
  ui.click('Review climb');
  climb.attempts.shift(); companion.saveClimb(store, climb);
  assert.ok(!ui.render().some(node => node.props.label === 'Close review'));
});

test('actual native review closes across sessions and phone editing without leaking expanded state', () => {
  const store = storage();
  const first = reviewSession('Outdoor', 1);
  const second = reviewSession('Boulder', 1);
  second.startedAt = 500;
  companion.saveClimb(store, first); companion.saveClimb(store, second);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store);
  ui.click('Review climb');
  assert.ok(ui.render().some(node => node.type === 'Text' && node.children.some(value => typeof value === 'string' && value.startsWith('Climb 1 ·'))));
  ui.render().find(node => node.props.label === 'Session notes (phone only)').props.onChange('Changed notes');
  assert.ok(!ui.render().some(node => node.props.label === 'Close review'));
  ui.click('Review climb');
  ui.click('Back to logbook');
  const button = ui.render().find(node => node.type === 'Button' && String(node.props.label || '').includes('Bouldering') && String(node.props.label || '').endsWith('1 attempt'));
  assert.ok(button); button.props.onClick();
  assert.equal(JSON.parse(store.getItem('crux.view')).selected, 500);
  assert.ok(!ui.render().some(node => node.props.label === 'Close review'));
  assert.equal(ui.render().filter(node => node.props.label === 'Review climb').length, 1);
});

test('Ascent editor accepts zero, finite nonnegative decimal and blank, rejects malformed input', () => {
  const store = storage();
  const climb = reviewSession('Indoor', 1);
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store);
  ui.click('Edit');
  const change = value => ui.render().find(node => node.props.label === 'Ascent (m, blank if unknown)').props.onChange(value);
  for (const [input, expected] of [['0', 0], ['12.75', 12.75], ['.5', 0.5]]) {
    change(input); assert.equal(companion.readHistory(store)[0].session.attempts[0].ascentM, expected);
  }
  for (const input of ['-1', '1e2', '0xff', 'Infinity', 'no', '+2']) {
    change(input); assert.equal(companion.readHistory(store)[0].session.attempts[0].ascentM, 0.5);
    assert.match(store.getItem('crux.message'), /nonnegative decimal/);
  }
  change(''); assert.equal(companion.readHistory(store)[0].session.attempts[0].ascentM, null);
  ui.click('Reset to watch version');
  assert.equal(companion.readHistory(store)[0].session.attempts[0].ascentM, 10);
});

test('Not a climb confirms exclusion, keeps trace/notes and restores prior overrides across resync', () => {
  const store = storage();
  const climb = reviewSession('Indoor', 1);
  companion.saveClimb(store, climb);
  companion.nameRoute(store, 1000, 1, { name: 'Corner', notes: 'Route notes' });
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store);
  ui.click('Edit'); ui.click('Grade +');
  ui.render().find(node => node.props.label === 'Ascent (m, blank if unknown)').props.onChange('15.25');
  const edited = companion.readHistory(store)[0].session.attempts[0];
  ui.click('Not a climb');
  assert.equal(companion.readHistory(store)[0].session.attempts.length, 1);
  ui.click('Cancel not a climb');
  assert.equal(companion.readHistory(store)[0].session.attempts.length, 1);
  ui.click('Not a climb'); ui.click('Confirm not a climb');
  let entry = companion.readHistory(store)[0];
  assert.equal(entry.session.attempts.length, 0);
  assert.equal(entry.excluded.length, 1);
  assert.equal(entry.excluded[0].attempt.grade, edited.grade);
  assert.equal(entry.routes[1].notes, 'Route notes');
  assert.deepEqual(entry.session.trace, climb.trace);
  assert.equal(JSON.parse(store.getItem(companion.historyKey))[0].session.attempts.length, 1);
  assert.ok(ui.render().some(node => node.children.includes('No included climbs. Restore an excluded climb below if needed.')));
  ui.click('Export FIT');
  const exported = JSON.parse(ui.render().find(node => node.props.label === 'Session JSON').props.value);
  assert.equal(exported.attempts.length, 0); assert.deepEqual(exported.trace, climb.trace);
  companion.saveClimb(store, climb);
  ui.click('Restore climb');
  entry = companion.readHistory(store)[0];
  assert.equal(entry.excluded.length, 0);
  assert.equal(entry.session.attempts[0].grade, edited.grade);
  assert.equal(entry.session.attempts[0].ascentM, 15.25);
  assert.equal(entry.routes[1].notes, 'Route notes');
});

test('excluding the last page clamps active and excluded pages, restores by identity and protects ambiguities', () => {
  const store = storage();
  const climb = reviewSession('Outdoor', 7);
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000, attemptPage: 1 }));
  const ui = page(store);
  for (let i = 0; i < 2; i++) { ui.click('Edit'); ui.click('Not a climb'); ui.click('Confirm not a climb'); }
  assert.equal(companion.readHistory(store)[0].session.attempts.length, 5);
  assert.equal(ui.render().filter(node => node.props.label === 'Edit').length, 5);
  const entry = companion.readHistory(store)[0];
  for (const attempt of entry.session.attempts) companion.editAttempt(store, 1000, companion.attemptKey(entry.session, entry.session.attempts.indexOf(attempt)), { excluded: true });
  assert.equal(companion.readHistory(store)[0].excluded.length, 7);
  store.setItem('crux.view', JSON.stringify({ selected: 1000, excludedPage: 1 }));
  assert.equal(ui.render().filter(node => node.props.label === 'Restore climb').length, 2);
  ui.click('Restore climb'); ui.click('Restore climb');
  assert.equal(ui.render().filter(node => node.props.label === 'Restore climb').length, 5);
  const merged = companion.readHistory(store)[0].session;
  ui.click('Review climb');
  const key = JSON.parse(JSON.parse(store.getItem('crux.view')).reviewAttemptKey);
  assert.equal(key[2], merged.attempts[0].startedAt);
  const duplicate = reviewSession('Indoor', 1);
  duplicate.attempts.push({ ...duplicate.attempts[0] });
  companion.saveClimb(store, duplicate);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  assert.ok(!ui.render().some(node => node.props.label === 'Edit'));
  assert.ok(!ui.render().some(node => node.props.label === 'Not a climb'));
});

function setPlan(count = 4) {
  return { exercises: Array.from({ length: count }, (_, index) => ({ discipline: 'lead', system: 'YDS', grade: grades.grades.YDS[index + 6], reps: 1, restSeconds: 30, climbSeconds: 0, offset: 0 })), rounds: 2 };
}

test('native sets apply deliberately, save compactly, change runs and round-trip through library/calendar', () => {
  const store = storage();
  const plan = setPlan();
  store.setItem('crux.planDraft', JSON.stringify(plan));
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', exerciseIndex: 1 }));
  const ui = page(store);
  const draft = () => JSON.parse(store.getItem('crux.planDraft'));
  ui.render(); assert.deepEqual(draft(), plan);
  ui.click('End at 3'); ui.click('More set runs');
  assert.deepEqual(draft(), plan);
  ui.click('Apply set');
  assert.deepEqual(draft().sets, [{ start: 2, end: 3, repeats: 3 }]);
  assert.deepEqual(workouts.targets(draft()).map(value => value.grade), [plan.exercises[0].grade, plan.exercises[1].grade, plan.exercises[2].grade, plan.exercises[1].grade, plan.exercises[2].grade, plan.exercises[1].grade, plan.exercises[2].grade, plan.exercises[3].grade]);
  assert.ok(!ui.render().some(node => node.props.label === 'Apply set'));
  ui.click('Set 2–3 more runs');
  assert.equal(draft().sets[0].repeats, 4);
  ui.click('Set 2–3 fewer runs');
  assert.equal(draft().sets[0].repeats, 3);
  ui.click('Save default');
  assert.deepEqual(companion.readDefaultPlan(store).sets, draft().sets);
  ui.input('Workout name (1–40 characters)', 'Set circuit'); ui.click('Save named workout');
  assert.deepEqual(training.readWorkout(store, 'Set circuit').sets, draft().sets);
  ui.click('Library'); ui.click('Load Set circuit');
  assert.deepEqual(draft().sets, [{ start: 2, end: 3, repeats: 3 }]);
  ui.click('Library'); ui.click('Schedule Set circuit');
  ui.input('Dates (YYYY-MM-DD, comma separated)', '2026-12-18'); ui.click('Schedule selected plan');
  ui.input('Go to date (YYYY-MM-DD)', '2026-12-18'); ui.click('Go to date');
  assert.deepEqual(companion.readCalendar(store)['2026-12-18'].sets, draft().sets);
  const summary = ui.render().filter(node => node.type === 'Text').flatMap(node => node.children).find(value => typeof value === 'string' && value.includes('2026-12-18 ·'));
  assert.ok(summary.includes('Exercises 2–3 ×3 per round'));
  assert.equal(summary.split('\n').filter(line => /^\d+\./.test(line)).length, 3); // first source line follows the date prefix
});

test('sets stay on fixed positions when moving, duplicating and removing source exercises', () => {
  const store = storage();
  const plan = { ...setPlan(6), sets: [{ start: 2, end: 4, repeats: 3 }, { start: 5, end: 6, repeats: 2 }] };
  store.setItem('crux.planDraft', JSON.stringify(plan));
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', exerciseIndex: 1 }));
  const ui = page(store);
  const draft = () => JSON.parse(store.getItem('crux.planDraft'));
  ui.click('Move earlier');
  assert.deepEqual(draft().sets, plan.sets);
  assert.equal(draft().exercises[0].grade, plan.exercises[1].grade);
  ui.click('Duplicate exercise');
  assert.equal(draft().exercises.length, 7);
  assert.deepEqual(draft().sets, plan.sets);
  ui.click('Remove exercise'); // appended copy outside both sets
  assert.deepEqual(draft().sets, plan.sets);
  ui.click('Remove exercise'); // position 6 shrinks second set to one and drops it
  assert.deepEqual(draft().sets, [{ start: 2, end: 4, repeats: 3 }]);
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', exerciseIndex: 0 }));
  ui.click('Remove exercise'); // removing before set shifts both bounds
  assert.deepEqual(draft().sets, [{ start: 1, end: 3, repeats: 3 }]);
  ui.click('Remove exercise');
  assert.deepEqual(draft().sets, [{ start: 1, end: 2, repeats: 3 }]);
  ui.click('Remove exercise');
  assert.equal(Object.hasOwn(draft(), 'sets'), false);
  ui.click('Save default');
  assert.equal(Object.hasOwn(companion.readDefaultPlan(store), 'sets'), false);
});

test('set removal, overlap prevention and pending controls stay safe when switching exercise or plan', () => {
  const store = storage();
  const plan = setPlan(4);
  store.setItem('crux.planDraft', JSON.stringify(plan));
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout' }));
  training.saveWorkout(store, 'Other plan', setPlan(2));
  const ui = page(store);
  ui.click('End at 4'); ui.click('More set runs');
  ui.click('Library'); ui.click('Load Other plan');
  assert.equal(JSON.parse(store.getItem('crux.view')).setEnd, null);
  assert.equal(JSON.parse(store.getItem('crux.view')).setRuns, null);
  assert.equal(Object.hasOwn(JSON.parse(store.getItem('crux.planDraft')), 'sets'), false);
  ui.click('Apply set');
  assert.deepEqual(JSON.parse(store.getItem('crux.planDraft')).sets, [{ start: 1, end: 2, repeats: 2 }]);
  ui.click('Remove set 1–2');
  assert.equal(Object.hasOwn(JSON.parse(store.getItem('crux.planDraft')), 'sets'), false);
  store.setItem('crux.planDraft', JSON.stringify({ ...plan, sets: [{ start: 2, end: 3, repeats: 2 }] }));
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', exerciseIndex: 0 }));
  assert.ok(!ui.render().some(node => node.props.label === 'Apply set'));
  assert.ok(!ui.render().some(node => node.props.label === 'End at 4'));
});

test('maximal repeated plan summaries show eight source steps, not eighty expanded targets', () => {
  const store = storage();
  const plan = { ...setPlan(8), sets: [{ start: 1, end: 8, repeats: 10 }], rounds: 10 };
  store.setItem('crux.planDraft', JSON.stringify(plan));
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout' }));
  const ui = page(store);
  const summary = ui.render().filter(node => node.type === 'Text').flatMap(node => node.children).find(value => typeof value === 'string' && value.startsWith('Resolved targets:'));
  assert.equal(workouts.targets(plan).length, 80);
  assert.equal(summary.split('\n').length, 10);
  assert.ok(summary.includes('Exercises 1–8 ×10 per round'));
  assert.ok(summary.endsWith('10 rounds'));
  ui.click('Save default');
  const before = store.getItem(companion.planKey);
  store.setItem('crux.planDraft', JSON.stringify({ ...plan, sets: [{ start: 1, end: 8, repeats: 11 }] }));
  ui.click('Save default');
  assert.equal(store.getItem(companion.planKey), before);
});

test('phone ascent summaries distinguish unknown, measured zero and partial data without changing sums', () => {
  const cases = [
    { values: [null], sum: 0, count: 0, label: 'Unavailable' },
    { values: [0], sum: 0, count: 1, label: '0 m' },
    { values: [12, null], sum: 12, count: 1, label: '12 m (partial)' },
    { values: [0, null], sum: 0, count: 1, label: '0 m (partial)' },
    { values: [2, 3], sum: 5, count: 2, label: '5 m' },
    { values: [], sum: 0, count: 0, label: '0 m' },
  ];
  for (const { values, sum, count, label } of cases) {
    const store = storage();
    const climb = reviewSession('Indoor', values.length);
    climb.attempts.forEach((attempt, i) => { attempt.ascentM = values[i]; });
    companion.saveClimb(store, climb);
    const history = companion.readHistory(store);
    const totals = companion.aggregate(history);
    assert.equal(totals.ascentM, sum);
    assert.equal(totals.ascentCount, count);
    const daily = totals.trend[analytics.localDay(climb.startedAt)];
    assert.equal(daily.ascentM, sum);
    assert.equal(daily.ascentCount, count);
    store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt }));
    const labels = () => page(store).render().filter(node => node.type === 'Text').flatMap(node => node.children);
    assert.ok(labels().some(value => typeof value === 'string' && value.startsWith(`Ascent ${label} ·`)), label);
    store.setItem('crux.view', JSON.stringify({ tab: 'Trends' }));
    assert.equal(labels().filter(value => typeof value === 'string' && value.endsWith(`· ${label} ascent`)).length, 2, label);
  }
});

test('blank ascent edit and exclusion update summary availability while entry text stays unchanged', () => {
  const store = storage();
  const climb = reviewSession('Indoor', 2);
  climb.attempts[1].ascentM = 0;
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt }));
  const ui = page(store);
  const labels = () => ui.render().filter(node => node.type === 'Text').flatMap(node => node.children);
  ui.click('Edit');
  ui.input('Ascent (m, blank if unknown)', '');
  assert.ok(labels().some(value => typeof value === 'string' && value.startsWith('Ascent 0 m (partial) ·')));
  assert.ok(labels().some(value => typeof value === 'string' && value.includes('· ascent Unavailable ·')));
  ui.click('Not a climb'); ui.click('Confirm not a climb');
  assert.ok(labels().some(value => typeof value === 'string' && value.startsWith('Ascent 0 m ·')));
  let totals = companion.aggregate(companion.readHistory(store));
  assert.equal(totals.ascentM, 0); assert.equal(totals.ascentCount, 1);
  ui.click('Restore climb');
  assert.ok(labels().some(value => typeof value === 'string' && value.startsWith('Ascent 0 m (partial) ·')));
  ui.click('Edit'); ui.input('Ascent (m, blank if unknown)', '0');
  assert.ok(labels().some(value => typeof value === 'string' && value.startsWith('Ascent 0 m ·')));
  totals = companion.aggregate(companion.readHistory(store));
  assert.equal(totals.ascentCount, 2);
});

test('daily ascent availability is counted independently for each filtered day', () => {
  const store = storage();
  for (const [day, ascentM] of [[1, null], [2, 0]]) {
    const startedAt = new Date(2026, 0, day, 12).getTime();
    const climb = session.createSession('Indoor', startedAt, { system: 'YDS' });
    session.startAttempt(climb, startedAt + 1000, { system: 'YDS', grade: '5.9' });
    session.finishAttempt(climb, startedAt + 2000);
    climb.attempts[0].ascentM = ascentM;
    session.finishSession(climb, startedAt + 3000);
    companion.saveClimb(store, climb);
  }
  const totals = companion.aggregate(companion.readHistory(store), 'all', 'Indoor', new Date(2026, 0, 3).getTime());
  assert.equal(totals.ascentCount, 1);
  assert.equal(totals.trend['2026-01-01'].ascentCount, 0);
  assert.equal(totals.trend['2026-01-02'].ascentCount, 1);
  store.setItem('crux.view', JSON.stringify({ tab: 'Trends' }));
  const labels = page(store).render().filter(node => node.type === 'Text').flatMap(node => node.children);
  for (const label of ['Unavailable', '0 m', '0 m (partial)']) assert.ok(labels.some(value => typeof value === 'string' && value.endsWith(`· ${label} ascent`)));
});

function hangPlan() {
  return { exercises: [
    { discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 5, reps: 2, category: 'Warm up' },
    { discipline: 'hangboard', name: 'Jug', climbSeconds: 20, restSeconds: 5, reps: 1, category: 'Training' },
  ], rounds: 1 };
}

function hangSession(startedAt = 1000, paused = false) {
  const climb = session.createSession('Hangboard', startedAt, { discipline: 'hangboard' });
  climb.plan = workouts.validatePlan(hangPlan());
  session.recordSample(climb, { heartRate: 100 }); session.recordSample(climb, { heartRate: 120 });
  if (paused) { session.pauseSession(climb, startedAt + 20000); session.resumeSession(climb, startedAt + 25000); }
  session.finishSession(climb, startedAt + 40000 + (paused ? 5000 : 0));
  climb.trace = [[0, 100, null, null, null], [10, 120, null, null, null], [25, null, null, null, null]];
  return climb;
}

test('explicit Hangboard creation keeps the climbing draft and confirms replacement of only its own draft', () => {
  const store = storage();
  const climbing = setPlan(3);
  store.setItem('crux.planDraft', JSON.stringify(climbing));
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout' }));
  const ui = page(store);
  ui.click('New Hangboard plan'); ui.click('Cancel new Hangboard');
  assert.equal(store.getItem('crux.hangboardDraft'), undefined);
  assert.deepEqual(JSON.parse(store.getItem('crux.planDraft')), climbing);
  ui.click('New Hangboard plan'); ui.click('Confirm new Hangboard');
  ui.input('Grip / exercise name (1–24 characters)', '  Edge  ');
  ui.input('Hold seconds (1–3600)', '12');
  ui.input('Repetitions (1–99)', '2');
  ui.input('Rest between repetitions / exercises (0–900 seconds)', '8');
  ui.click('Warm up'); ui.click('Add exercise');
  assert.ok(JSON.parse(store.getItem('crux.hangboardDraft')).exercises.every(value => value.discipline === 'hangboard'));
  for (const label of ['Grade target', 'Use saved onsight', 'Lead', 'Bouldering']) assert.ok(!ui.render().some(node => node.props.label === label));
  ui.input('Grip / exercise name (1–24 characters)', 'Jug');
  ui.click('Move earlier');
  assert.equal(JSON.parse(store.getItem('crux.hangboardDraft')).exercises[0].name, 'Jug');
  ui.click('End at 2'); ui.click('Apply set');
  ui.click('Save default');
  assert.equal(companion.readDefaultPlan(store).exercises[1].name, 'Edge');
  assert.deepEqual(companion.readDefaultPlan(store).sets, [{ start: 1, end: 2, repeats: 2 }]);
  ui.input('Workout name (1–40 characters)', 'Board circuit'); ui.click('Save named workout');
  assert.equal(training.readWorkout(store, 'Board circuit').exercises[0].discipline, 'hangboard');
  ui.click('Climbing editor');
  assert.deepEqual(JSON.parse(store.getItem('crux.planDraft')), climbing);
  assert.ok(ui.render().some(node => node.props.label === '✓ Grade target'));
  ui.click('Library'); ui.click('Load Board circuit');
  assert.equal(JSON.parse(store.getItem('crux.view')).planKind, 'Hangboard');
  ui.click('Library'); ui.click('Schedule Board circuit');
  ui.input('Dates (YYYY-MM-DD, comma separated)', '2026-12-18'); ui.click('Schedule selected plan');
  assert.equal(companion.readCalendar(store)['2026-12-18'].exercises[0].name, 'Jug');
  ui.click('Editor'); ui.click('New Hangboard plan'); ui.click('Cancel new Hangboard');
  assert.equal(JSON.parse(store.getItem('crux.hangboardDraft')).exercises[0].name, 'Jug');
  assert.deepEqual(JSON.parse(store.getItem('crux.planDraft')), climbing);
});

test('Hangboard saves validate timed-only homogeneous plans and keep compact summaries', () => {
  const store = storage();
  const plan = { exercises: Array.from({ length: 8 }, (_, i) => ({ discipline: 'hangboard', name: 'Grip ' + i, climbSeconds: 10, reps: 1, restSeconds: 0 })), sets: [{ start: 1, end: 8, repeats: 10 }], rounds: 1 };
  store.setItem('crux.hangboardDraft', JSON.stringify(plan));
  store.setItem('crux.view', JSON.stringify({ tab: 'Workout', planKind: 'Hangboard' }));
  const ui = page(store);
  const summary = ui.render().filter(node => node.type === 'Text').flatMap(node => node.children).find(value => typeof value === 'string' && value.startsWith('Resolved targets:'));
  assert.equal(summary.split('\n').length, 10);
  assert.ok(summary.includes('Grip 0')); assert.ok(summary.includes('Exercises 1–8 ×10 per round'));
  ui.click('Save default');
  const saved = store.getItem(companion.planKey);
  for (const [label, value] of [['Hold seconds (1–3600)', '0'], ['Hold seconds (1–3600)', '3601'], ['Grip / exercise name (1–24 characters)', ' ']]) {
    store.setItem('crux.hangboardDraft', JSON.stringify(plan));
    ui.input(label, value); ui.click('Save default');
    assert.equal(store.getItem(companion.planKey), saved);
  }
  store.setItem('crux.hangboardDraft', JSON.stringify({ ...plan, rounds: 10 }));
  ui.click('Save default'); // 800 holds exceeds the shared bound
  assert.equal(store.getItem(companion.planKey), saved);
  store.setItem('crux.hangboardDraft', JSON.stringify({ exercises: [hangPlan().exercises[0], setPlan().exercises[0]], rounds: 1 }));
  assert.ok(ui.render().some(node => node.children.some(value => typeof value === 'string' && value.includes('homogeneous'))));
  assert.equal(store.getItem(companion.planKey), saved);
});

test('Hangboard list and detail show fixed timed holds and actual HR, notes, effort and FIT without climb editors', () => {
  for (const paused of [false, true]) {
    const store = storage();
    const climb = hangSession(1000, paused);
    companion.saveClimb(store, climb);
    const ui = page(store);
    const button = ui.render().find(node => node.type === 'Button' && node.props.label.includes('Hangboard') && node.props.label.includes('2 completed timed holds'));
    assert.ok(button); button.props.onClick();
    const labels = ui.render().filter(node => node.type === 'Text').flatMap(node => node.children);
    assert.ok(labels.includes('2/3 completed timed holds · 0m 25s hanging'));
    assert.ok(labels.some(value => typeof value === 'string' && value.includes('Edge · round 1')));
    assert.ok(labels.some(value => typeof value === 'string' && value.includes('Jug · round 1')));
    assert.ok(labels.includes('Heart rate over time'));
    assert.ok(labels.includes('HR average 110 bpm · max 120 bpm'));
    for (const label of ['Grade +', 'Edit', 'Not a climb', 'Edit name / notes']) assert.ok(!ui.render().some(node => node.props.label === label));
    assert.ok(!labels.some(value => typeof value === 'string' && (value.startsWith('Ascent ') || value.startsWith('Hardest sent:') || value.includes('attempts ·'))));
    ui.input('Session notes (phone only)', 'Timed edge work'); ui.input('Effort (0–10)', '6');
    assert.equal(companion.readHistory(store)[0].notes, 'Timed edge work');
    assert.equal(companion.readHistory(store)[0].effort, 6);
    ui.click('Export FIT');
    const exported = JSON.parse(ui.render().find(node => node.props.label === 'Session JSON').props.value);
    assert.equal(exported.mode, 'Hangboard'); assert.deepEqual(exported.attempts, []);
    assert.deepEqual(exported.trace, climb.trace);
  }
});

test('Hangboard Trends counts completed timed holds and partial hanging time in filtered sessions and days', () => {
  const store = storage();
  companion.saveClimb(store, hangSession(1000));
  companion.saveClimb(store, hangSession(100000, true));
  const indoor = session.createSession('Indoor', 300000, { system: 'YDS' });
  session.startAttempt(indoor, 301000, { system: 'YDS', grade: '5.9' });
  session.finishAttempt(indoor, 302000, { style: 'Flash', ascentM: 10 }); session.finishSession(indoor, 303000);
  companion.saveClimb(store, indoor);
  store.setItem('crux.view', JSON.stringify({ tab: 'Trends', mode: 'Hangboard' }));
  const ui = page(store);
  const labels = ui.render().filter(node => node.type === 'Text').flatMap(node => node.children);
  assert.ok(labels.includes('2 Hangboard sessions'));
  assert.equal(labels.filter(value => value === '4 completed timed holds · 0m 50s hanging').length, 2);
  assert.ok(!labels.includes('Send-only grade pyramid'));
  assert.ok(!labels.some(value => typeof value === 'string' && value.includes('indoor/boulder attempts')));
  ui.click('Indoor climbing');
  assert.ok(ui.render().some(node => node.children.includes('Send-only grade pyramid')));
});

test('Hangboard detail paginates timed holds and unavailable plans stay explicit', () => {
  const store = storage();
  const climb = hangSession();
  climb.plan = workouts.validatePlan({ exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 1, reps: 12, restSeconds: 0 }], rounds: 1 });
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt }));
  const ui = page(store);
  const holdLabels = () => ui.render().filter(node => node.type === 'Text').flatMap(node => node.children).filter(value => typeof value === 'string' && value.startsWith('Edge · round'));
  assert.equal(holdLabels().length, 5);
  ui.click('Next'); assert.equal(holdLabels().length, 5);
  assert.ok(holdLabels()[0].includes('rep 6'));
  ui.click('Next'); assert.equal(holdLabels().length, 2);
  assert.ok(holdLabels()[0].includes('rep 11'));
  delete climb.plan;
  companion.saveClimb(store, climb);
  assert.ok(ui.render().some(node => node.children.includes('Hangboard timing unavailable for this plan.')));
  assert.equal(holdLabels().length, 0);
});

test('Live mounts with its storage, bypasses malformed history and hides stale save text', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Live' }));
  store.setItem('crux.history', '{bad'); store.setItem('crux.message', 'Saved on this phone.');
  let supplied;
  const ui = page(store, () => null, null, {
    readHistory: () => { throw Error('Live must bypass history'); },
    liveView: value => { supplied = value; return { type: 'Text', props: {}, children: ['Native Live'] }; },
  });
  assert.ok(ui.render().some(node => node.children.includes('Native Live')));
  assert.equal(supplied, store);
  assert.ok(!ui.render().some(node => node.children.includes('Saved on this phone.')));
  assert.equal(store.getItem('crux.history'), '{bad');
  ui.click('Logbook');
  assert.equal(JSON.parse(store.getItem('crux.view')).tab, 'Logbook');
});

test('actual native Live view renders independently and retains field choices across tab navigation', () => {
  const store = storage();
  store.setItem('crux.view', JSON.stringify({ tab: 'Live' }));
  store.setItem('crux.history', '[]');
  store.setItem('crux.message', 'Saved on this phone.');
  const ui = page(store);
  assert.ok(ui.render().some(node => node.children.includes('Waiting for watch')));
  assert.ok(!ui.render().some(node => node.children.includes('Saved on this phone.')));
  assert.ok(!ui.render().some(node => node.props.label === 'Add Phase time'));
  ui.click('Customize fields');
  ui.click('Add Phase time');
  const choices = () => JSON.parse(store.getItem('crux.liveFields'));
  assert.ok(choices().modes.Indoor.metrics.includes('phaseMs'));
  ui.click('Hangboard fields');
  assert.ok(!choices().modes.Hangboard.metrics.includes('phaseMs'));
  ui.click('Add Phase time');
  ui.click('Remove Holds done');
  assert.ok(choices().modes.Hangboard.metrics.includes('phaseMs'));
  assert.ok(!choices().modes.Hangboard.metrics.includes('done'));
  ui.click('Indoor fields');
  assert.ok(ui.render().some(node => node.props.label === 'Remove Phase time'));
  ui.click('Done');
  assert.equal(choices().editing, false);
  assert.ok(!ui.render().some(node => node.props.label === 'Remove Phase time'));
  ui.click('Workout'); ui.click('Live');
  assert.equal(JSON.parse(store.getItem('crux.view')).tab, 'Live');
  ui.click('Customize fields');
  assert.ok(ui.render().some(node => node.props.label === 'Remove Phase time'));
  ui.click('Hangboard fields');
  assert.ok(ui.render().some(node => node.props.label === 'Remove Phase time'));
  assert.ok(!ui.render().some(node => node.props.label === 'Remove Holds done'));
  assert.ok(choices().modes.Indoor.metrics.includes('sends'));
  ui.click('Done');
  assert.equal(store.getItem('crux.history'), '[]');
});

function journalSession(startedAt = 1000, count = 2) {
  const climb = session.createSession('Outdoor', startedAt, { system: 'YDS' });
  for (let i = 0; i < count; i++) {
    session.startAttempt(climb, startedAt + 100 + i * 100, { system: 'YDS', grade: '5.9' });
    session.finishAttempt(climb, startedAt + 150 + i * 100);
  }
  session.finishSession(climb, startedAt + 5000);
  climb.gps = { pins: [{ lat: 45, lon: -120, at: startedAt + 200 },
    { lat: 46, lon: -121, at: startedAt + 300, id: startedAt + 250, kind: 'Water', name: 'Spring', note: 'Watch note' }] };
  return climb;
}

const betaLabel = 'Climb beta (phone only, up to 500 characters)';
const journalPinName = 'Journal pin name (1–24 characters)';
const journalPinNote = 'Journal pin note (optional, up to 100 characters)';
const texts = ui => ui.render().filter(node => node.type === 'Text').flatMap(node => node.children);
const callback = (ui, label) => {
  const node = ui.render().find(value => value.props.label === label);
  assert.ok(node, `Missing ${label}`); return node.props.onClick || node.props.onChange;
};

test('Journal beta is multiline, bounded, clearable, independent and retained across resync and exclusion/restoration', () => {
  const store = storage(); const climb = journalSession(); companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store);
  ui.click('Open Journal'); ui.click('Edit beta 1');
  ui.input(betaLabel, '  Left foot\nHigh step  ');
  assert.equal(companion.readHistory(store)[0].session.attempts[0].beta, 'Left foot\nHigh step');
  const before = store.getItem('crux.view'); ui.input(betaLabel, 'x'.repeat(500));
  assert.notEqual(store.getItem('crux.view'), before);
  ui.input(betaLabel, 'x'.repeat(501));
  assert.equal(companion.readHistory(store)[0].session.attempts[0].beta.length, 500);
  ui.input(betaLabel, 'bad\u0000text');
  assert.equal(companion.readHistory(store)[0].session.attempts[0].beta.length, 500);
  ui.input(betaLabel, 'Beta'); ui.click('Edit beta 2');
  assert.equal(ui.render().filter(node => node.props.label === betaLabel).length, 1);
  const stale = callback(ui, betaLabel);
  ui.click('Edit beta 1'); stale('Wrong climb');
  assert.equal(companion.readHistory(store)[0].session.attempts[1].beta, undefined);
  ui.input('Session notes (phone only)', 'Whole session'); ui.input('Effort (0–10)', '4');
  companion.saveClimb(store, climb);
  assert.equal(companion.readHistory(store)[0].session.attempts[0].beta, 'Beta');
  ui.click('Edit'); ui.click('Not a climb'); ui.click('Confirm not a climb');
  assert.equal(companion.readHistory(store)[0].excluded[0].attempt.beta, 'Beta');
  ui.click('Restore climb'); ui.click('Edit beta 1'); ui.input(betaLabel, '');
  assert.equal(companion.readHistory(store)[0].session.attempts[0].beta, undefined);
  assert.equal(companion.readHistory(store)[0].notes, 'Whole session');
  assert.equal(companion.readHistory(store)[0].effort, 4);
  assert.equal(JSON.parse(store.getItem(companion.historyKey))[0].session.attempts[0].beta, undefined);
});

test('Journal pin editing preserves bare and named pin slots, at and id, rejects stale positions and resets originals', () => {
  const store = storage(); const climb = journalSession(); companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store);
  ui.click('Open Journal'); ui.click('Edit pin 1'); ui.click('Camp');
  ui.input(journalPinName, '  Ledge  '); ui.input(journalPinNote, '  Small ledge  '); ui.click('Save pin details');
  let pin = companion.readHistory(store)[0].session.gps.pins[0];
  assert.deepEqual(pin, { ...climb.gps.pins[0], kind: 'Camp', name: 'Ledge', note: 'Small ledge' });
  assert.equal(pin.id, undefined);
  ui.click('Edit pin 2');
  assert.equal(ui.render().find(node => node.props.label === journalPinName).props.value, 'Spring');
  assert.ok(!ui.render().find(node => node.props.label === journalPinNote).props.multiline);
  ui.input(journalPinName, 'Lower spring'); ui.input(journalPinNote, 'bad\nnote'); ui.click('Save pin details');
  assert.equal(companion.readHistory(store)[0].session.gps.pins[1].name, 'Spring');
  ui.input(journalPinNote, 'Phone note'); ui.click('Save pin details'); companion.saveClimb(store, climb);
  pin = companion.readHistory(store)[0].session.gps.pins[1];
  assert.equal(pin.id, 1250); assert.equal(pin.at, 1300); assert.equal(pin.name, 'Lower spring');
  ui.click('Edit pin 2'); ui.click('Reset pin to watch');
  assert.deepEqual(companion.readHistory(store)[0].session.gps.pins[1], climb.gps.pins[1]);
  ui.click('Edit pin 1'); ui.input(journalPinName, 'Stale'); const save = callback(ui, 'Save pin details');
  climb.gps.pins.reverse(); companion.saveClimb(store, climb); save();
  assert.ok(companion.readHistory(store)[0].session.gps.pins.every(value => value.name !== 'Stale'));
  assert.ok(texts(ui).some(value => value.includes('Saved pin changed')));
});

test('Journal copy contains effective beta, pins, session notes and route annotations, separately from FIT', () => {
  const store = storage(); const climb = journalSession(); companion.saveClimb(store, climb);
  companion.setSessionNotes(store, 1000, 'Session note'); companion.nameRoute(store, 1000, 0, { name: 'Named route', notes: 'Route note' });
  companion.editAttempt(store, 1000, companion.attemptKey(climb, 0), { beta: 'Toe hook' });
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store);
  ui.click('Open Journal'); ui.click('Copy Journal JSON');
  const payload = JSON.parse(ui.render().find(node => node.props.label === 'Journal JSON').props.value);
  const entry = companion.readHistory(store)[0];
  assert.deepEqual(payload, { ...entry.session, journal: { notes: entry.notes, routes: entry.routes } });
  assert.ok(texts(ui).some(value => value.includes('GPS and HR') && value.includes('No upload')));
  ui.click('Export FIT');
  const fit = JSON.parse(ui.render().find(node => node.props.label === 'Session JSON').props.value);
  assert.equal(fit.journal, undefined); assert.equal(fit.attempts[0].beta, 'Toe hook');
});

test('Journal editors paginate, hide ambiguous beta and guard callbacks after navigation or another editor', () => {
  const store = storage(); const climb = journalSession(1000, 7); companion.saveClimb(store, climb);
  const other = journalSession(10000); companion.saveClimb(store, other);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store);
  ui.click('Open Journal'); ui.click('Edit beta 1'); const stale = callback(ui, betaLabel);
  ui.click('Journal next climbs'); stale('Wrong page');
  assert.equal(companion.readHistory(store).find(entry => entry.session.startedAt === 1000).session.attempts[0].beta, undefined);
  assert.ok(ui.render().some(node => node.props.label === 'Edit beta 6'));
  ui.click('Edit beta 6'); const oldBeta = callback(ui, betaLabel);
  ui.click('Edit'); oldBeta('Wrong editor');
  assert.equal(companion.readHistory(store).find(entry => entry.session.startedAt === 1000).session.attempts[5].beta, undefined);
  ui.click('Back to logbook');
  store.setItem('crux.view', JSON.stringify({ selected: 10000 })); ui.render(); oldBeta('Wrong session');
  assert.ok(companion.readHistory(store).every(entry => entry.session.attempts.every(attempt => !attempt.beta)));
  ui.click('Open Journal'); ui.click('Edit pin 1'); const oldPin = callback(ui, 'Save pin details');
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); ui.render(); oldPin();
  assert.ok(companion.readHistory(store).every(entry => !entry.pinEdits));
  const ambiguous = journalSession(20000); ambiguous.attempts[1] = { ...ambiguous.attempts[0] };
  companion.saveClimb(store, ambiguous); store.setItem('crux.view', JSON.stringify({ selected: 20000 }));
  ui.click('Open Journal'); assert.ok(texts(ui).includes('Beta editing unavailable for ambiguous climb timestamps.'));
});

// A 1×1 JPEG fixture. Cover validation checks canonical Base64, JPEG headers and dimensions.
const jpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EB//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EB//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EB//2Q==';
const coverData = 'data:image/jpeg;base64,' + jpeg;
const coverJSON = (startedAt = 1000, cover = coverData) => JSON.stringify({ startedAt, cover });

test('Journal cover saves only explicitly, displays natively or falls back, confirms replacement/clear and guards changed slot', () => {
  const store = storage(); companion.saveClimb(store, journalSession());
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store);
  ui.click('Open Journal'); ui.click('Import cover JSON'); ui.input('Cover JSON', coverJSON());
  assert.equal(store.getItem('crux.cover'), undefined);
  assert.ok(!store.getItem('crux.view').includes('data:image'));
  ui.click('Save cover'); assert.equal(JSON.parse(store.getItem('crux.cover')).cover, coverData);
  assert.ok(ui.render().some(node => node.type === 'Image' && node.props.src === coverData));
  ui.click('Import cover JSON'); ui.input('Cover JSON', coverJSON()); ui.click('Save cover');
  assert.ok(ui.render().some(node => node.props.label === 'Confirm replace cover'));
  ui.click('Cancel cover import'); assert.equal(JSON.parse(store.getItem('crux.cover')).cover, coverData);
  ui.click('Import cover JSON'); ui.input('Cover JSON', coverJSON()); ui.click('Save cover'); ui.click('Confirm replace cover');
  ui.click('Clear phone cover'); ui.click('Cancel clear cover'); assert.ok(store.getItem('crux.cover'));
  ui.click('Clear phone cover'); const staleClear = callback(ui, 'Confirm clear cover');
  store.setItem('crux.cover', coverJSON(10000)); staleClear();
  assert.equal(JSON.parse(store.getItem('crux.cover')).startedAt, 10000);
  ui.click('Clear phone cover'); ui.click('Confirm clear cover'); assert.equal(store.getItem('crux.cover'), undefined);
  store.setItem('crux.cover', coverJSON());
  const fallback = page(store, () => null, null, { Image: undefined }); fallback.click('Open Journal');
  assert.ok(texts(fallback).includes('Cover saved. This settings host cannot display images.'));
});

test('Journal cover rejects wrong sessions, network strings, malformed/oversized Base64 and excessive dimensions', () => {
  const store = storage(); companion.saveClimb(store, journalSession());
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store); ui.click('Open Journal');
  const largeDimensions = Buffer.from(jpeg, 'base64');
  const sof = largeDimensions.indexOf(Buffer.from([255, 192])); assert.ok(sof > 0);
  largeDimensions[sof + 5] = 1; largeDimensions[sof + 6] = 225; // Height 481.
  const invalid = [coverJSON(2000), coverJSON(1000, 'https://example.com/photo.jpg'), coverJSON(1000, 'data:image/png;base64,' + jpeg),
    coverJSON(1000, coverData + ' '), coverJSON(1000, coverData.slice(0, -3) + '!=='), coverJSON(1000, 'data:image/jpeg;base64,' + 'A'.repeat(60000)),
    coverJSON(1000, 'data:image/jpeg;base64,' + largeDimensions.toString('base64')), '{bad'];
  for (const raw of invalid) {
    ui.click('Import cover JSON'); ui.input('Cover JSON', raw); ui.click('Save cover');
    assert.equal(store.getItem('crux.cover'), undefined);
  }
  const original = Buffer.from(jpeg, 'base64');
  const comment = Buffer.alloc(44982 - original.length); comment[0] = 255; comment[1] = 254; comment.writeUInt16BE(comment.length - 2, 2);
  const boundary = 'data:image/jpeg;base64,' + Buffer.concat([original.subarray(0, 2), comment, original.subarray(2)]).toString('base64');
  assert.equal(boundary.length, 59999);
  ui.click('Import cover JSON'); ui.input('Cover JSON', coverJSON(1000, boundary)); ui.click('Save cover');
  assert.equal(JSON.parse(store.getItem('crux.cover')).cover, boundary);
});

test('Journal cover paste is discarded on navigation and stale import cannot target another session', () => {
  const store = storage(); companion.saveClimb(store, journalSession()); companion.saveClimb(store, journalSession(10000));
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store);
  ui.click('Open Journal'); ui.click('Import cover JSON'); ui.input('Cover JSON', coverJSON()); const save = callback(ui, 'Save cover');
  ui.click('Back to logbook'); store.setItem('crux.view', JSON.stringify({ selected: 10000 })); ui.render(); save();
  assert.equal(store.getItem('crux.cover'), undefined);
  ui.click('Open Journal'); assert.ok(!ui.render().some(node => node.props.label === 'Cover JSON'));
  ui.click('Import cover JSON'); assert.equal(ui.render().find(node => node.props.label === 'Cover JSON').props.value, '');
  assert.ok(!store.getItem('crux.view').includes('data:image'));
});

test('Journal beta works in Indoor and Boulder and empty pins have no pagination', () => {
  for (const mode of ['Indoor', 'Boulder']) {
    const store = storage();
    const climb = session.createSession(mode, 1000, { system: mode === 'Boulder' ? 'V' : 'YDS' });
    session.startAttempt(climb, 1100, { system: mode === 'Boulder' ? 'V' : 'YDS', grade: mode === 'Boulder' ? 'V1' : '5.9' });
    session.finishAttempt(climb, 1200); session.finishSession(climb, 1500); companion.saveClimb(store, climb);
    store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store);
    ui.click('Open Journal'); ui.click('Edit beta 1'); ui.input(betaLabel, 'Footwork');
    assert.equal(companion.readHistory(store)[0].session.attempts[0].beta, 'Footwork');
    assert.ok(!texts(ui).some(value => typeof value === 'string' && value.startsWith('pins page')));
  }
});

function savedPinSessions(store) {
  const outdoorSession = journalSession(1000, 0);
  outdoorSession.gps.pins = Array.from({ length: 8 }, (_, index) => ({ lat: 35 + index / 100, lon: -120, at: 1100 + index }));
  const boulderSession = journalSession(10000, 0); boulderSession.mode = 'Boulder';
  boulderSession.gps.pins = [
    { lat: 40, lon: -121, at: 10100, kind: 'Water', name: 'Spring', note: 'Secret north plate' },
    { lat: 41, lon: -122, at: 10200, kind: 'Camp', name: 'High camp', note: 'Flat ground' },
  ];
  companion.saveClimb(store, outdoorSession); companion.saveClimb(store, boulderSession);
  return { outdoorSession, boulderSession };
}

const pinMap = () => areas.validateArea({ name: 'Local map', source: 'Personal map', routes: [], approach: [[-122, 37], [-122, 37.001]],
  lines: [[[-122, 37], [-122, 37.001]]], lineLabels: [{ index: 0, kind: 'Trail', name: 'Path' }], osm: true });

test('saved pin favorites preserve filtering, Journal detail reset and phone-only export boundaries', () => {
  const store = storage(); savedPinSessions(store); const ui = page(store);
  ui.click('Saved pins'); ui.click('Water'); ui.input('Search pin names / notes', 'north');
  const star = callback(ui, 'Star pin 1'), getItem = store.getItem;
  let historyReads = 0;
  store.getItem = key => { if (key === companion.historyKey) historyReads++; return getItem(key); };
  star(); assert.equal(historyReads, 1);
  store.getItem = getItem;
  ui.click('Favorites only');
  assert.ok(texts(ui).includes('1 matching pin · page 1 of 1'));
  let entry = companion.readHistory(store).find(value => value.session.startedAt === 10000);
  assert.deepEqual(entry.favoritePins, [1]); assert.equal(entry.session.favoritePins, undefined);
  ui.click('Open pin 1'); ui.click('Reset pin to watch');
  entry = companion.readHistory(store).find(value => value.session.startedAt === 10000);
  assert.deepEqual(entry.favoritePins, [1]);
  ui.click('Export FIT');
  const exported = JSON.parse(ui.render().find(node => node.props.label === 'Session JSON').props.value);
  assert.equal(exported.favoritePins, undefined);
  ui.click('Back to saved pins');
  assert.ok(ui.render().some(node => node.props.label === 'Show all pins'));
  assert.ok(ui.render().some(node => node.props.label === '✓ Water'));
  assert.equal(ui.render().find(node => node.props.label === 'Search pin names / notes').props.value, 'north');
  ui.click('Unstar pin 1');
  assert.ok(texts(ui).includes('0 matching pins · page 1 of 1'));
  assert.equal(companion.readHistory(store).find(value => value.session.startedAt === 10000).favoritePins, undefined);
  assert.ok(!store.getItem('crux.view').includes('north'));
});

test('favorite toggles retain the saved-pin page and reject stale slot, navigation and eviction callbacks', () => {
  const store = storage(); const { outdoorSession } = savedPinSessions(store); const ui = page(store);
  ui.click('Saved pins'); ui.click('Next saved pins'); ui.click('Star pin 8');
  assert.ok(texts(ui).includes('10 matching pins · page 2 of 2'));
  ui.click('Open pin 8'); ui.click('Back to saved pins');
  assert.ok(texts(ui).includes('10 matching pins · page 2 of 2'));
  const stale = callback(ui, 'Unstar pin 8');
  ui.click('Areas'); ui.render(); stale();
  assert.deepEqual(companion.readHistory(store).find(value => value.session.startedAt === 1000).favoritePins, [8]);
  ui.click('Logbook');
  assert.ok(texts(ui).includes('10 matching pins · page 2 of 2'));
  const changed = callback(ui, 'Unstar pin 8');
  outdoorSession.gps.pins[7].at++;
  companion.saveClimb(store, outdoorSession); changed();
  assert.equal(companion.readHistory(store).find(value => value.session.startedAt === 1000).favoritePins, undefined);
  const removed = callback(ui, 'Star pin 8');
  companion.deleteActivity(store, 1000, outdoorSession.finishedAt); removed();
  assert.ok(companion.readHistory(store).every(value => value.session.startedAt !== 1000));
});

test('Add to map confirms a separate minimal place copy, preserves the full map and never writes session data', () => {
  const store = storage(); savedPinSessions(store); const selected = pinMap(); areaSettings.selectArea(store, selected);
  const originalHistory = store.getItem(companion.historyKey), ui = page(store); ui.click('Saved pins');
  ui.click('Add to map · pin 1');
  assert.deepEqual(areaSettings.readArea(store), selected);
  assert.ok(!store.getItem('crux.view').includes('approach'));
  assert.ok(!store.getItem('crux.view').includes('40.00000'));
  assert.ok(texts(ui).some(value => value.includes('Local map') && value.includes('separate location copy')));
  assert.ok(texts(ui).some(value => value.includes('40.00000, -121.00000') && value.includes('Load area')));
  ui.click('Confirm add to map');
  assert.ok(texts(ui).includes('Location copied to Local map. Use Load area again on the connected watch to transfer the updated map.'));
  const copied = areaSettings.readArea(store);
  assert.deepEqual(copied.places, [{ name: 'Spring', kind: 'Water', point: { lat: 40, lon: -121 } }]);
  assert.deepEqual({ ...copied, places: undefined }, { ...selected, places: undefined });
  assert.equal(store.getItem(companion.historyKey), originalHistory);
  assert.ok(!store.getItem('crux.view').includes('Secret north plate'));
  ui.click('Pin'); ui.click('Add to map · pin 1'); ui.click('Confirm add to map');
  assert.deepEqual(areaSettings.readArea(store).places[1], { name: 'Pin 1', kind: 'Other', point: { lat: 35, lon: -120 } });
});

test('pin-to-map confirmations reject cancel, changed same-name map, details, slot identity and other screens', () => {
  for (const change of ['cancel', 'map', 'details', 'slot', 'session', 'back', 'tab', 'deleted']) {
    const store = storage(); const { boulderSession } = savedPinSessions(store);
    areaSettings.selectArea(store, pinMap()); const ui = page(store); ui.click('Saved pins');
    ui.click('Add to map · pin 1'); const confirm = callback(ui, 'Confirm add to map');
    if (change === 'cancel') ui.click('Cancel add to map');
    if (change === 'map') areaSettings.selectArea(store, { ...pinMap(), source: 'Replaced same-name map' });
    if (change === 'details') companion.editPin(store, 10000, 1, boulderSession.gps.pins[0], { kind: 'Water', name: 'Renamed', note: '' });
    if (change === 'slot') { boulderSession.gps.pins.reverse(); companion.saveClimb(store, boulderSession); }
    if (change === 'session') { ui.click('Open pin 2'); ui.render(); }
    if (change === 'back') { ui.click('Back to logbook'); ui.render(); }
    if (change === 'tab') { ui.click('Areas'); ui.render(); }
    if (change === 'deleted') companion.deleteActivity(store, 10000, boulderSession.finishedAt);
    confirm();
    assert.equal(areaSettings.readArea(store).places, undefined, change);
    assert.ok(!store.getItem('crux.view').includes('40.00000'), change);
  }
});

test('pin map copy rejects duplicate coordinates, absent or malformed map and the 24-place capacity atomically', () => {
  for (const type of ['duplicate', 'missing', 'malformed', 'full']) {
    const store = storage(); savedPinSessions(store);
    if (type === 'duplicate') areaSettings.selectArea(store, { ...pinMap(), places: [{ name: 'Existing', kind: 'Other', point: { lat: 40, lon: -121 } }] });
    if (type === 'full') areaSettings.selectArea(store, { ...pinMap(), places: Array.from({ length: 24 }, (_, i) => ({ name: 'Place ' + i, kind: 'Other', point: { lat: 10 + i / 100, lon: 20 } })) });
    if (type === 'malformed') store.setItem(areaSettings.areaKey, '{bad');
    const before = store.getItem(areaSettings.areaKey), history = store.getItem(companion.historyKey), ui = page(store);
    ui.click('Saved pins'); ui.click('Add to map · pin 1');
    assert.ok(!ui.render().some(node => node.props.label === 'Confirm add to map'), type);
    assert.equal(store.getItem(areaSettings.areaKey), before, type);
    assert.equal(store.getItem(companion.historyKey), history, type);
  }
});

test('Saved pins browses retained activities five at a time and opens the exact Journal slot with Back paging preserved', () => {
  const store = storage(); savedPinSessions(store);
  store.setItem('crux.view', JSON.stringify({ logPage: 1 })); const ui = page(store);
  const originalHistory = store.getItem(companion.historyKey);
  ui.click('Saved pins');
  assert.equal(ui.render().filter(node => node.type === 'Button' && node.props.label.startsWith('Open pin ')).length, 5);
  assert.ok(texts(ui).includes('10 matching pins · page 1 of 2'));
  assert.ok(texts(ui).some(value => value.includes('Boulder · pin 1')));
  assert.ok(texts(ui).some(value => value.includes('Spring · Water · 40.00000, -121.00000')));
  ui.click('Next saved pins');
  assert.ok(texts(ui).includes('10 matching pins · page 2 of 2'));
  assert.equal(store.getItem(companion.historyKey), originalHistory);
  ui.click('Open pin 8');
  assert.equal(JSON.parse(store.getItem('crux.view')).selected, 1000);
  assert.ok(texts(ui).includes('pins page 2 of 2'));
  assert.ok(ui.render().some(node => node.props.label === 'Close Journal'));
  assert.equal(ui.render().filter(node => node.props.label === journalPinName).length, 1);
  ui.input(journalPinName, 'Upper view'); ui.input(journalPinNote, 'Quiet ledge'); ui.click('View'); ui.click('Save pin details');
  assert.equal(companion.readHistory(store).find(entry => entry.session.startedAt === 1000).session.gps.pins[7].name, 'Upper view');
  ui.click('Back to saved pins');
  assert.ok(texts(ui).includes('10 matching pins · page 2 of 2'));
  assert.ok(texts(ui).some(value => value.includes('Upper view · View')));
  const persisted = store.getItem('crux.view');
  assert.ok(!persisted.includes('Quiet ledge')); assert.ok(!persisted.includes('Upper view')); assert.ok(!persisted.includes('35.07000'));
  assert.equal(JSON.parse(persisted).logPage, 1);
  ui.click('Back to logbook');
  const activity = ui.render().find(node => node.type === 'Button' && node.props.label.includes('Outdoor climbing'));
  assert.ok(activity); activity.props.onClick();
  assert.ok(ui.render().some(node => node.props.label === 'Back to logbook'));
  assert.ok(!ui.render().some(node => node.props.label === 'Back to saved pins'));
});

test('Saved pins filters bare Pin kinds and case-insensitive names/notes in memory with independent scoped paging', () => {
  const store = storage(); savedPinSessions(store); const ui = page(store); ui.click('Saved pins'); ui.click('Next saved pins');
  ui.click('Water');
  assert.ok(texts(ui).includes('1 matching pin · page 1 of 1'));
  assert.ok(!ui.render().some(node => node.props.label === 'Previous saved pins'));
  ui.input('Search pin names / notes', 'nOrTh PLATE');
  assert.ok(texts(ui).includes('1 matching pin · page 1 of 1'));
  assert.ok(!store.getItem('crux.view').includes('PLATE'));
  ui.click('Open pin 1'); assert.equal(JSON.parse(store.getItem('crux.view')).selected, 10000);
  assert.equal(ui.render().find(node => node.props.label === journalPinName).props.value, 'Spring');
  ui.click('Back to saved pins');
  assert.equal(ui.render().find(node => node.props.label === 'Search pin names / notes').props.value, 'nOrTh PLATE');
  ui.input('Search pin names / notes', 'no match'); assert.ok(texts(ui).includes('0 matching pins · page 1 of 1'));
  ui.input('Search pin names / notes', ''); ui.click('Pin');
  assert.ok(texts(ui).includes('8 matching pins · page 1 of 2'));
  assert.ok(texts(ui).some(value => value.includes('Unnamed · Pin')));
  ui.click('Next saved pins'); ui.click('Camp');
  assert.ok(texts(ui).includes('1 matching pin · page 1 of 1'));
});

test('Saved pins rejects queued opens after navigation, changed identities and evicted sessions', () => {
  const store = storage(); const { boulderSession } = savedPinSessions(store); const ui = page(store);
  ui.click('Saved pins'); const firstOpen = callback(ui, 'Open pin 1');
  firstOpen(); assert.equal(JSON.parse(store.getItem('crux.view')).selected, 10000);
  ui.click('Back to saved pins'); firstOpen(); assert.equal(JSON.parse(store.getItem('crux.view')).selected, null);
  const beforeFilter = callback(ui, 'Open pin 1'); ui.click('Camp'); beforeFilter();
  assert.equal(JSON.parse(store.getItem('crux.view')).selected, null);
  ui.click('All'); const oldNavigation = callback(ui, 'Open pin 1');
  ui.click('Back to logbook'); ui.click('Saved pins'); oldNavigation();
  assert.equal(JSON.parse(store.getItem('crux.view')).selected, null);
  const oldPosition = callback(ui, 'Open pin 1');
  boulderSession.gps.pins[0].at++; companion.saveClimb(store, boulderSession); oldPosition();
  assert.equal(JSON.parse(store.getItem('crux.view')).selected, null);
  assert.ok(texts(ui).some(value => value.includes('Pin changed or is no longer retained')));
  const evicted = callback(ui, 'Open pin 1'); store.setItem(companion.historyKey, '[]'); evicted();
  assert.equal(JSON.parse(store.getItem('crux.view')).selected, null);
  assert.ok(texts(ui).includes('0 matching pins · page 1 of 1'));
  // A selection evicted while its detail was open recovers to the browser.
  store.setItem('crux.view', JSON.stringify({ savedPins: true, selected: 10000 }));
  assert.ok(texts(ui).includes('0 matching pins · page 1 of 1'));
  ui.input('Search pin names / notes', 'anything'); ui.click('Back to logbook');
  assert.ok(ui.render().some(node => node.props.label === 'Saved pins'));
});

test('Saved pins ignores other modes and invalid GPS while retaining original pin slots', () => {
  const store = storage(); const climb = journalSession();
  climb.gps.pins = [null, { lat: 0, lon: 0 }, { lat: 45, lon: -120, at: 1500 }]; companion.saveClimb(store, climb);
  const indoor = journalSession(10000); indoor.mode = 'Indoor'; companion.saveClimb(store, indoor);
  const ui = page(store); ui.click('Saved pins');
  assert.ok(texts(ui).includes('1 matching pin · page 1 of 1'));
  ui.click('Open pin 3');
  assert.equal(JSON.parse(store.getItem('crux.view')).selected, 1000);
  assert.ok(texts(ui).includes('Pin 3 · Unnamed · Pin'));
  assert.ok(ui.render().some(node => node.props.label === 'Save pin details'));
});

function recordedCourseSession(mode = 'Outdoor', startedAt = 1000) {
  const climb = session.createSession(mode, startedAt);
  session.finishSession(climb, startedAt + 100000);
  const times = [0, 5, 10, 15, 20, 25, 35, 40, 50, 55, 65, 70, 80, 85];
  climb.trace = times.map(time => [time, null, time < 30 ? 100 + time : null, 37 + time / 100000, -122]);
  climb.tracePhases = times.map(time => time <= 10 ? 'approach' : time <= 15 ? 'climb' : time <= 25 ? 'descent' : 'rest');
  return climb;
}

test('Save as course pages real continuous sections and mixed/approach/descent choices without changing session or map', () => {
  for (const mode of ['Outdoor', 'Boulder']) {
    const store = storage(); const climb = recordedCourseSession(mode); companion.saveClimb(store, climb);
    const selected = areas.validateArea({ name: 'Existing map', source: 'Local', approach: [[-122, 37], [-122, 37.001]] });
    areaSettings.selectArea(store, selected); const map = store.getItem(areaSettings.areaKey);
    store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store);
    const history = store.getItem(companion.historyKey); const sections = courseHelpers.courseSegments(climb);
    assert.ok(sections.length > 5); assert.ok(sections.some(value => value.phase === 'mixed'));
    assert.ok(sections.some(value => value.phase === 'approach')); assert.ok(sections.some(value => value.phase === 'descent'));
    ui.click('Save as course');
    assert.equal(ui.render().filter(node => node.type === 'Button' && node.props.label.startsWith('Choose section')).length, 5);
    assert.ok(texts(ui).some(value => typeof value === 'string' && value.includes('Section 1 · mixed · 0m 0s–0m 25s elapsed')));
    ui.input('Course name', 'Recorded trail'); ui.click('Next sections'); ui.click('Choose section 6');
    assert.equal(store.getItem(areaSettings.coursesKey), undefined);
    ui.click('Save recorded course');
    assert.deepEqual(areaSettings.readCourses(store), [courseHelpers.courseFromSegment(sections[5], 'Recorded trail')]);
    assert.equal(store.getItem(companion.historyKey), history); assert.equal(store.getItem(areaSettings.areaKey), map);
    assert.ok(!store.getItem('crux.view').includes('Recorded trail')); assert.ok(!store.getItem('crux.view').includes('37.000'));
    ui.click('Save recorded course');
    const original = store.getItem(areaSettings.coursesKey);
    assert.ok(ui.render().some(node => node.props.label === 'Confirm course replacement'));
    ui.click('Confirm course replacement'); assert.equal(store.getItem(areaSettings.coursesKey), original);
  }
});

test('recorded-course stale save and replacement reject resynced GPS and cross-session callbacks; missing GPS is explicit', () => {
  const store = storage(); const climb = recordedCourseSession(); companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store);
  ui.click('Save as course'); ui.input('Course name', 'Trail'); ui.click('Choose section 1');
  const stale = callback(ui, 'Save recorded course'); climb.trace[0][3] += 0.00001; companion.saveClimb(store, climb); stale();
  assert.equal(store.getItem(areaSettings.coursesKey), undefined);
  assert.ok(texts(ui).includes('Recorded section changed. Choose it again.'));
  ui.click('✓ Choose section 1'); ui.click('Save recorded course'); const saved = store.getItem(areaSettings.coursesKey);
  ui.click('Save recorded course'); const replace = callback(ui, 'Confirm course replacement');
  climb.trace[0][3] += 0.00001; companion.saveClimb(store, climb); replace(); assert.equal(store.getItem(areaSettings.coursesKey), saved);
  ui.click('Cancel course action'); ui.click('✓ Choose section 1'); const crossSession = callback(ui, 'Save recorded course');
  const other = journalSession(200000); companion.saveClimb(store, other);
  store.setItem('crux.view', JSON.stringify({ selected: 200000 })); ui.render(); crossSession();
  assert.equal(store.getItem(areaSettings.coursesKey), saved);
  ui.click('Save as course'); assert.ok(texts(ui).includes('No continuous GPS section with two recorded positions is available.'));
});

test('logbook waypoint visits show absolute visit time and active duration without fabricating missing records', () => {
  const store = storage(); const climb = journalSession();
  climb.waypointVisits = Array.from({ length: 7 }, (_, index) => ({ course: 'Trail', name: 'Point ' + index, at: 1000 + index * 100, durationMs: index * 1000 }));
  climb.waypointVisits.push({ course: 'Trail', name: 'Unknown duration', at: 1100 });
  companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store);
  assert.ok(texts(ui).includes('Waypoint visits'));
  assert.equal(texts(ui).filter(value => typeof value === 'string' && value.startsWith('Trail ·')).length, 5);
  assert.ok(texts(ui).some(value => typeof value === 'string' && value.includes('Point 0') && value.endsWith('0m 0s active time')));
  assert.ok(!texts(ui).some(value => typeof value === 'string' && value.includes('Unknown duration')));
});

test('Indoor and Hangboard details reset course state outside native child arrays', () => {
  for (const mode of ['Indoor', 'Hangboard']) {
    const store = storage();
    const climb = mode === 'Hangboard' ? hangSession() : journalSession();
    climb.mode = mode; companion.saveClimb(store, climb);
    store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt }));
    const resets = [];
    const ui = page(store, () => null, null, { courseView: (storage, options) => { resets.push({ storage, options }); return null; } });
    const nodes = ui.render();
    assert.equal(resets.length, 1);
    assert.equal(resets[0].storage, store); assert.equal(resets[0].options, null);
    for (const node of nodes.filter(node => node.type === 'View' || node.type === 'Section')) {
      assert.ok(node.children.every(child => child !== null && child !== undefined), `${mode} native child arrays must omit null values`);
    }
    assert.ok(!nodes.some(node => node.props.label === 'Save as course'));
    const labels = nodes.filter(node => node.type === 'Text').flatMap(node => node.children);
    assert.ok(labels.includes(mode === 'Hangboard' ? 'Timed holds' : 'Grades · all attempts'));
  }
});

test('actual session performance renders recorded zone load and recovery once in all modes, omitting unavailable data', () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
    const store = storage(); const climb = mode === 'Hangboard' ? hangSession() : journalSession(); climb.mode = mode;
    companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt })); const ui = page(store);
    assert.ok(!texts(ui).includes('Zone load estimate')); assert.ok(!texts(ui).includes('Recorded HR recovery'));
    climb.finishedAt = climb.startedAt + 180000;
    climb.hrZones = { range: [100, 120, 140, 160, 180, 200], ms: [60000, 120000, 0, 0, 0] };
    climb.hrCoverageMs = 180000; climb.calorieDelta = 12.5;
    climb.recovery = { startedAt: climb.finishedAt, elapsedMs: 120000, samples: [[0, 160], [60000, 130], [120000, 110]] };
    companion.saveClimb(store, climb);
    const labels = texts(ui);
    for (const heading of ['Zone load estimate', 'Recorded HR recovery', 'Time in heart-rate zones', 'Estimated recorded energy: 12.5 kcal']) assert.equal(labels.filter(label => label === heading).length, 1);
    assert.equal(labels.filter(label => label === '5 AU').length, 1);
    assert.ok(labels.includes('Drop · +30 bpm')); assert.ok(labels.includes('Drop · +50 bpm'));
    assert.ok(labels.some(label => typeof label === 'string' && label.includes('Manual session effort and Zepp device metrics are separate')));
    climb.hrZones.ms[1] = null; climb.recovery.samples[1][1] = 0; companion.saveClimb(store, climb);
    assert.ok(!texts(ui).includes('Zone load estimate')); assert.ok(!texts(ui).includes('Recorded HR recovery'));
    for (const node of ui.render().filter(node => ['View', 'Section'].includes(node.type))) assert.ok(node.children.every(value => value !== null && value !== undefined));
  }
});

test('actual rolling training uses mode-scoped retained history independently of saved activity date range', () => {
  const store = storage(); const date = new Date(); date.setDate(date.getDate() - 1); date.setHours(12, 0, 0, 0);
  const startedAt = date.getTime();
  const indoor = journalSession(startedAt); indoor.mode = 'Indoor'; indoor.finishedAt = startedAt + 180000;
  indoor.hrZones = { range: [100, 120, 140, 160, 180, 200], ms: [60000, 0, 0, 0, 0] }; indoor.hrCoverageMs = 60000;
  const hang = hangSession(startedAt + 200000); hang.hrZones = { range: [100, 120, 140, 160, 180, 200], ms: [0, 120000, 0, 0, 0] }; hang.hrCoverageMs = 120000;
  hang.finishedAt = hang.startedAt + 180000;
  companion.saveClimb(store, indoor); companion.saveClimb(store, hang); companion.saveClimb(store, journalSession(startedAt + 400000));
  const old = journalSession(startedAt - 86400000 * 60); old.mode = 'Boulder'; companion.saveClimb(store, old);
  store.setItem('crux.view', JSON.stringify({ tab: 'Trends', period: 'week', dateRange: { from: '1999-01-01', to: '1999-01-02' } }));
  const ui = page(store); ui.click('Show rolling training');
  let labels = texts(ui);
  assert.equal(labels.filter(label => label === 'Recorded training · All modes').length, 1);
  assert.ok(labels.includes('Latest 7 days')); assert.ok(labels.includes('All 42 days'));
  assert.ok(labels.some(label => typeof label === 'string' && label.includes('7 and 42 days ending today') && label.includes('sRPE')));
  assert.ok(!ui.render().some(node => node.props.label === 'From local date (YYYY-MM-DD, optional)'));
  assert.ok(labels.includes('3 sessions · 2 measured')); assert.ok(labels.includes('5 AU'));
  assert.ok(!labels.some(label => typeof label === 'string' && label.startsWith('Session load:')));
  ui.click('Hangboard'); labels = texts(ui);
  assert.equal(labels.filter(label => label === 'Recorded training · Hangboard').length, 1);
  assert.ok(labels.includes('1 session · 1 measured')); assert.ok(labels.includes('4 AU')); assert.ok(!labels.includes('5 AU'));
  ui.click('Back to activity trends'); assert.ok(texts(ui).includes('0 Hangboard sessions'));
  assert.equal(JSON.parse(store.getItem('crux.view')).period, 'week');
  assert.deepEqual(JSON.parse(store.getItem('crux.view')).dateRange, { from: '1999-01-01', to: '1999-01-02' });
  assert.ok(ui.render().some(node => node.props.label === 'From local date (YYYY-MM-DD, optional)'));
});

function trimmableSession(startedAt = 1000) {
  const climb = session.createSession('Outdoor', startedAt, { system: 'YDS', grade: '5.9' });
  session.startAttempt(climb, startedAt + 1000); session.finishAttempt(climb, startedAt + 2000);
  climb.gps = { pins: [{ lat: 37, lon: -122, at: startedAt + 2500 }] };
  session.setPhase(climb, 'descent', startedAt + 3000);
  [4000, 9000, 14000].forEach((offset, index) => {
    if (index) climb.gps.pins.push({ lat: 37 + index / 10000, lon: -122, at: startedAt + offset - 1000 });
    const sample = { heartRate: 140 - index * 10, altitude: 100 - index * 10, point: { lat: 37 + index / 10000, lon: -122 } };
    session.recordSample(climb, sample); session.recordTrace(climb, startedAt + offset, sample);
  });
  session.finishSession(climb, startedAt + 19000); return climb;
}

const cropSeconds = 'Seconds after eligible Descent start (up to 3 decimals)';

test('real crop controls preview, confirm and restore effective phone summaries and JSON without duplicate original', () => {
  const store = storage(); const climb = trimmableSession(); companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt })); const ui = page(store);
  assert.ok(texts(ui).includes('Trim final Descent')); ui.click('Review trim'); ui.input(cropSeconds, '8.5');
  assert.ok(texts(ui).includes('Preview')); assert.ok(texts(ui).includes('Kept')); assert.ok(texts(ui).includes('Removed'));
  assert.ok(texts(ui).some(value => typeof value === 'string' && value.startsWith('Cut end')));
  ui.click('Apply trim'); assert.equal(companion.readHistory(store)[0].crop, undefined);
  ui.click('Cancel trim'); ui.click('Apply trim'); ui.click('Confirm trim');
  const entry = companion.readHistory(store)[0]; assert.equal(entry.session.finishedAt, 12500);
  assert.ok(texts(ui).includes('Descent trimmed on phone'));
  ui.click('Export FIT'); const copy = () => JSON.parse(ui.render().find(node => node.props.label === 'Session JSON').props.value);
  assert.equal(copy().finishedAt, 12500); assert.equal(copy().gps.pins.length, 2);
  assert.equal(JSON.parse(store.getItem(companion.historyKey))[0].session.finishedAt, 20000);
  assert.equal((store.getItem(companion.historyKey).match(/"trace":/g) || []).length, 1);
  ui.click('Restore original end'); ui.click('Cancel restore'); assert.equal(copy().finishedAt, 12500);
  ui.click('Restore original end'); ui.click('Confirm restore'); assert.equal(copy().finishedAt, 20000);
  assert.equal(companion.readHistory(store)[0].crop, undefined);
  for (const node of ui.render().filter(node => ['View', 'Section'].includes(node.type))) assert.ok(node.children.every(value => value !== null && value !== undefined));
});

test('crop confirmations reset when leaving detail, changing sessions or losing eligibility', () => {
  const store = storage(); const climb = trimmableSession(); companion.saveClimb(store, climb);
  companion.saveClimb(store, trimmableSession(100000));
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store);
  ui.click('Review trim'); ui.input(cropSeconds, '8.5'); ui.click('Apply trim'); const confirm = callback(ui, 'Confirm trim');
  store.setItem('crux.view', JSON.stringify({ tab: 'Trends', selected: null })); ui.render(); confirm();
  assert.ok(companion.readHistory(store).every(entry => !entry.crop));
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  assert.ok(!ui.render().some(node => node.props.label === 'Confirm trim'));
  ui.click('Review trim'); ui.click('Apply trim'); const crossSession = callback(ui, 'Confirm trim');
  store.setItem('crux.view', JSON.stringify({ selected: 100000 })); ui.render(); crossSession();
  assert.ok(companion.readHistory(store).every(entry => !entry.crop));
  delete climb.descentCuts; companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); assert.ok(!texts(ui).includes('Trim final Descent'));
});

function pausedOutdoor() {
  const climb = session.createSession('Outdoor', 1000, { system: 'YDS', grade: '5.9' });
  session.startAttempt(climb, 2000); session.recordSample(climb, { heartRate: 140, altitude: 100 });
  session.recordTrace(climb, 2500, { heartRate: 140, altitude: 100, point: { lat: 37, lon: -122 } }); session.finishAttempt(climb, 4000);
  session.startAttempt(climb, 5000); session.recordSample(climb, { heartRate: 150, altitude: 110 });
  session.recordTrace(climb, 8000, { heartRate: 150, altitude: 110, point: { lat: 37.0001, lon: -122 } });
  climb.gps = { start: { lat: 37, lon: -122 }, pins: [{ lat: 37, lon: -122, at: 3000 }] };
  session.pauseSession(climb, 10000); return climb;
}

test('real paused snapshot appears above empty Logbook list, expands measured details and clears independently', () => {
  const store = storage(); const paused = pausedOutdoor(); savePaused(store, paused); const ui = page(store);
  assert.ok(texts(ui).includes('Outdoor in progress'));
  assert.ok(texts(ui).includes('Current pitch in progress at pause · not counted as completed'));
  assert.equal(companion.readHistory(store).length, 0);
  const nodes = ui.render();
  assert.ok(nodes.findIndex(node => node.children.includes('Outdoor in progress')) < nodes.findIndex(node => node.children.includes('Voice memo')));
  const before = store.getItem('crux.paused'); ui.click('Show paused details');
  assert.ok(texts(ui).includes('Current pitch · partial measured samples'));
  assert.ok(texts(ui).includes('Completed climb 1 of 1'));
  assert.notEqual(store.getItem('crux.paused'), before);
  assert.ok(!store.getItem('crux.view').includes('37.0001'));
  ui.click('Hide paused details'); ui.click('Clear paused snapshot');
  assert.ok(texts(ui).includes('Outdoor in progress')); ui.click('Confirm clear paused snapshot');
  assert.ok(!texts(ui).includes('Outdoor in progress')); assert.equal(companion.readHistory(store).length, 0);
  assert.ok(ui.render().some(node => node.props.label === 'Saved pins'));
  for (const node of ui.render().filter(node => ['View', 'Section'].includes(node.type))) assert.ok(node.children.every(value => value !== null && value !== undefined));
});

test('paused copy is hidden outside Logbook home and finished sync cannot reappear as unfinished', () => {
  const store = storage(); const paused = pausedOutdoor(); savePaused(store, paused); const ui = page(store);
  ui.click('Trends'); assert.ok(!texts(ui).includes('Outdoor in progress'));
  ui.click('Logbook'); assert.ok(texts(ui).includes('Outdoor in progress'));
  const finished = JSON.parse(JSON.stringify(paused)); session.resumeSession(finished, 11000); session.finishAttempt(finished, 13000); session.finishSession(finished, 14000);
  companion.saveClimb(store, finished); clearPaused(store, finished.startedAt);
  assert.ok(!texts(ui).includes('Outdoor in progress'));
  assert.throws(() => savePaused(store, paused), /finished/);
  assert.equal(companion.readHistory(store).length, 1);
});

test('real crop input edits use the existing detail render without an extra history reload', () => {
  const store = storage(); const climb = trimmableSession(); companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt }));
  let historyReads = 0; const get = store.getItem;
  store.getItem = key => { if (key === companion.historyKey) historyReads++; return get(key); };
  const ui = page(store); ui.click('Review trim');
  for (const value of ['1', '1.5', '8.5']) {
    const before = historyReads; ui.input(cropSeconds, value);
    assert.equal(historyReads - before, 1); // The settings test renders once before dispatching the input.
  }
});

test('paused callbacks cannot redirect another tab or clear a replacement snapshot', () => {
  const store = storage(); const paused = pausedOutdoor(); savePaused(store, paused); const ui = page(store);
  const expand = callback(ui, 'Show paused details');
  store.setItem('crux.view', JSON.stringify({ tab: 'Trends', period: 'month' }));
  const navigation = store.getItem('crux.view'); expand(); assert.equal(store.getItem('crux.view'), navigation);
  store.setItem('crux.view', JSON.stringify({ tab: 'Logbook' }));
  ui.click('Clear paused snapshot'); const clear = callback(ui, 'Confirm clear paused snapshot');
  const newer = JSON.parse(JSON.stringify(paused)); session.resumeSession(newer, 11000); session.pauseSession(newer, 12000);
  savePaused(store, newer); const replacement = store.getItem('crux.paused'); clear();
  assert.equal(store.getItem('crux.paused'), replacement);
});

function activityButtons(ui) {
  return ui.render().filter(node => node.type === 'Button' && / · (?:Indoor climbing|Outdoor climbing|Bouldering|Hangboard) · /.test(node.props.label));
}

function smallActivity(startedAt, mode = 'Indoor') {
  if (mode === 'Hangboard') return hangSession(startedAt);
  const system = mode === 'Boulder' ? 'V' : 'YDS', grade = mode === 'Boulder' ? 'V1' : '5.9';
  const climb = session.createSession(mode, startedAt, { system, grade });
  session.startAttempt(climb, startedAt + 1000, { system, grade }); session.finishAttempt(climb, startedAt + 2000, { style: 'Flash' });
  session.finishSession(climb, startedAt + 3000); return climb;
}

test('browse labels use singular only for one attempt, pitch or completed timed hold', () => {
  for (const mode of ['Indoor', 'Outdoor', 'Hangboard']) {
    const store = storage();
    for (const count of [0, 1, 2]) {
      const startedAt = 1000 + count * 10000;
      const climb = session.createSession(mode, startedAt, { system: 'YDS', grade: '5.9' });
      if (mode === 'Hangboard') {
        climb.plan = workouts.validatePlan({ exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 1, restSeconds: 0, reps: Math.max(1, count) }], rounds: 1 });
        session.finishSession(climb, startedAt + (count ? 5000 + count * 1000 : 1000));
      } else {
        for (let i = 0; i < count; i++) {
          session.startAttempt(climb, startedAt + 1000 + i * 2000, { system: 'YDS', grade: '5.9' });
          session.finishAttempt(climb, startedAt + 2000 + i * 2000);
        }
        session.finishSession(climb, startedAt + 1000 + count * 2000);
      }
      companion.saveClimb(store, climb);
    }
    const labels = activityButtons(page(store)).map(node => node.props.label);
    for (const count of [0, 1, 2]) {
      const noun = mode === 'Outdoor' ? count === 1 ? 'pitch' : 'pitches' : mode === 'Indoor' ? count === 1 ? 'attempt' : 'attempts' : `completed timed ${count === 1 ? 'hold' : 'holds'}`;
      const ending = ` · ${count} ${noun}`;
      assert.ok(labels.some(label => mode === 'Hangboard' ? label.includes(ending + ' · ') : label.endsWith(ending)), `${mode} ${count}`);
    }
  }
});

test('native activity options save/reset title and training inclusion independently and confirm soft delete/restore', () => {
  const store = storage(); const climb = smallActivity(1000); companion.saveClimb(store, climb);
  companion.setEffort(store, 1000, 4); companion.setSessionNotes(store, 1000, 'Kept private note');
  const ui = page(store); const originalLabel = activityButtons(ui)[0].props.label;
  assert.ok(originalLabel.startsWith(new Date(1000).toLocaleString() + ' · Indoor climbing · 1 attempt'));
  activityButtons(ui)[0].props.onClick(); ui.click('Activity options');
  ui.input('Activity title (1–80 characters)', '  Footwork day  ');
  assert.equal(companion.readHistory(store)[0].title, undefined); ui.click('Save title');
  assert.equal(companion.readHistory(store)[0].title, 'Footwork day'); assert.ok(texts(ui).includes('Footwork day'));
  assert.ok(!store.getItem('crux.view').includes('Footwork day'));
  ui.click('Exclude from training'); assert.equal(companion.readHistory(store)[0].trainingExcluded, true);
  assert.equal(companion.aggregate(companion.readHistory(store)).attempts, 1);
  assert.equal(companion.aggregate(companion.readHistory(store)).ratedSessions, 0);
  ui.click('Include in training'); assert.equal(companion.readHistory(store)[0].trainingExcluded, undefined);
  assert.equal(companion.aggregate(companion.readHistory(store)).ratedSessions, 1);
  ui.click('Delete activity'); ui.click('Cancel delete activity'); assert.equal(companion.readHistory(store).length, 1);
  ui.click('Delete activity'); ui.click('Confirm delete activity');
  assert.equal(companion.readHistory(store).length, 0); assert.equal(JSON.parse(store.getItem('crux.view')).selected, null);
  ui.click('Recently deleted'); assert.ok(texts(ui).includes('30 days remaining'));
  assert.equal(ui.render().filter(node => node.props.label === 'Restore activity').length, 1);
  ui.click('Restore activity'); const restored = companion.readHistory(store)[0];
  assert.equal(restored.title, 'Footwork day'); assert.equal(restored.effort, 4); assert.equal(restored.notes, 'Kept private note');
  activityButtons(ui)[0].props.onClick(); ui.click('Activity options'); ui.click('Reset title');
  assert.equal(companion.readHistory(store)[0].title, undefined);
});

test('filters search local dates, title/route/grade/beta and tags without writing private input or snapshots', () => {
  const store = storage(); const at = new Date(2025, 0, 2, 12).getTime();
  const indoor = smallActivity(at); const outdoor = smallActivity(at + 86400000, 'Outdoor');
  outdoor.gps = { pins: [{ lat: 37, lon: -122, at: at + 86400000 + 1000 }] };
  companion.saveClimb(store, indoor); companion.saveClimb(store, outdoor); companion.saveClimb(store, smallActivity(at + 2 * 86400000, 'Hangboard'));
  companion.setActivity(store, at, { title: 'Private footwork' }); companion.setSessionNotes(store, at, 'Secret ledge'); companion.setEffort(store, at, 0);
  companion.nameRoute(store, at, 1, { name: 'Blue corner', notes: 'Route note' }); companion.editAttempt(store, at, companion.attemptKey(indoor, 0), { beta: 'High LEFT foot' });
  const before = store.getItem(companion.historyKey); const ui = page(store); ui.click('Filters');
  ui.input('Search activities', 'high left FOOT'); assert.ok(texts(ui).includes('1 of 3 activities'));
  ui.input('Search activities', 'blue CORNER'); assert.ok(texts(ui).includes('1 of 3 activities'));
  ui.input('Search activities', 'PRIVATE footwork'); assert.ok(texts(ui).includes('1 of 3 activities'));
  ui.input('Search activities', 'YDS 5.9'); assert.ok(texts(ui).includes('2 of 3 activities'));
  ui.click('Reset filters'); ui.click('Notes'); assert.ok(texts(ui).includes('1 of 3 activities'));
  ui.click('Effort'); assert.ok(texts(ui).includes('1 of 3 activities'));
  ui.click('GPS or pins'); assert.ok(texts(ui).includes('1 of 3 activities'));
  ui.click('Workout plan'); assert.ok(texts(ui).includes('1 of 3 activities'));
  ui.click('Reset filters'); ui.input('From date (YYYY-MM-DD)', '2025-02-30'); ui.click('Apply date range');
  assert.ok(texts(ui).includes('3 of 3 activities'));
  ui.input('From date (YYYY-MM-DD)', '2025-01-03'); ui.input('To date (YYYY-MM-DD)', '2025-01-03'); ui.click('Apply date range');
  assert.ok(texts(ui).includes('1 of 3 activities')); assert.ok(activityButtons(ui)[0].props.label.includes('Outdoor climbing'));
  ui.click('Bulk export'); ui.click('Select filtered activities');
  activityButtons(ui)[0].props.onClick(); ui.click('Back to logbook');
  assert.ok(texts(ui).includes('1 of 3 activities')); assert.ok(texts(ui).includes('1 selected across all pages'));
  assert.equal(store.getItem(companion.historyKey), before);
  const view = store.getItem('crux.view');
  for (const privateText of ['footwork', '2025-01-03', 'high left', 'Secret ledge', '-122']) assert.ok(!view.includes(privateText));
});

test('all 100 retained activities paginate and export all, filtered and explicit subsets only on demand', () => {
  const store = storage(); const start = new Date(2025, 0, 1, 12).getTime();
  const modes = ['Indoor', 'Outdoor', 'Boulder', 'Hangboard'];
  for (let i = 0; i < 100; i++) companion.saveClimb(store, smallActivity(start + i * 86400000, modes[i % 4]));
  const original = store.getItem(companion.historyKey); const ui = page(store); const seen = new Set();
  for (let pageIndex = 0; pageIndex < 20; pageIndex++) {
    const rows = activityButtons(ui); assert.equal(rows.length, 5); rows.forEach(node => seen.add(node.props.label));
    if (pageIndex < 19) ui.click('Next');
  }
  assert.equal(seen.size, 100); ui.click('Bulk export'); ui.click('Select all activities');
  assert.ok(!ui.render().some(node => node.props.label === 'Bulk session JSON'));
  ui.click('Generate bulk JSON');
  const payload = () => JSON.parse(ui.render().find(node => node.props.label === 'Bulk session JSON').props.value);
  assert.deepEqual(Object.keys(payload()), ['sessions']); assert.equal(payload().sessions.length, 100);
  assert.deepEqual(payload().sessions, companion.readHistory(store).map(entry => entry.session));
  ui.click('Clear export selection'); ui.click('Generate bulk JSON'); assert.ok(!ui.render().some(node => node.props.label === 'Bulk session JSON'));
  ui.click('Select for export'); ui.click('Select for export'); ui.click('Previous');
  assert.ok(texts(ui).includes('2 selected across all pages')); ui.click('Generate bulk JSON'); assert.equal(payload().sessions.length, 2);
  ui.click('Filters'); ui.click('Indoor climbing'); assert.ok(texts(ui).includes('25 of 100 activities'));
  ui.click('Select filtered activities'); ui.click('Generate bulk JSON'); assert.equal(payload().sessions.length, 25);
  assert.ok(payload().sessions.every(s => s.mode === 'Indoor')); assert.equal(store.getItem(companion.historyKey), original);
  assert.ok(!store.getItem('crux.view').includes('"sessions"'));
});

test('bulk JSON contains only effective session objects after crop and phone attempt/pin edits', () => {
  const store = storage(); const climb = trimmableSession(); companion.saveClimb(store, climb);
  companion.editAttempt(store, climb.startedAt, companion.attemptKey(climb, 0), { beta: 'Hidden beta', excluded: true });
  companion.editPin(store, climb.startedAt, 1, climb.gps.pins[0], { kind: 'Water', name: 'Spring', note: 'Pin note' });
  companion.setActivity(store, climb.startedAt, { title: 'Private title', trainingExcluded: true }); companion.setSessionNotes(store, climb.startedAt, 'Unexported entry note');
  companion.cropEntry(store, climb.startedAt, climb.finishedAt, 12500);
  const ui = page(store); ui.click('Bulk export'); ui.click('Select all activities'); ui.click('Generate bulk JSON');
  const value = ui.render().find(node => node.props.label === 'Bulk session JSON').props.value; const payload = JSON.parse(value);
  assert.deepEqual(payload, { sessions: [companion.readHistory(store)[0].session] });
  assert.equal(payload.sessions[0].finishedAt, 12500); assert.equal(payload.sessions[0].attempts.length, 0);
  assert.equal(payload.sessions[0].gps.pins[0].name, 'Spring'); assert.equal(payload.sessions[0].gps.pins.length, 2);
  for (const privateText of ['Hidden beta', 'Private title', 'Unexported entry note', '"edits"', '"excluded"']) assert.ok(!value.includes(privateText));
  assert.ok(texts(ui).some(text => typeof text === 'string' && text.includes('location, pins, notes, beta and HR')));
});

test('activity/trash callbacks reject stale navigation, end changes, cancellation and changed deletion timestamps', () => {
  const store = storage(); const climb = smallActivity(1000); companion.saveClimb(store, climb); companion.saveClimb(store, smallActivity(10000));
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store); ui.click('Activity options');
  ui.input('Activity title (1–80 characters)', 'Stale'); const title = callback(ui, 'Save title');
  store.setItem('crux.view', JSON.stringify({ selected: 10000 })); ui.render(); title();
  assert.ok(companion.readHistory(store).every(entry => !entry.title));
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); ui.click('Activity options'); ui.click('Delete activity'); const cancelled = callback(ui, 'Confirm delete activity');
  ui.click('Cancel delete activity'); cancelled(); assert.equal(companion.readHistory(store).length, 2);
  ui.click('Delete activity'); const changed = callback(ui, 'Confirm delete activity'); climb.finishedAt++; companion.saveClimb(store, climb); changed();
  assert.equal(companion.readHistory(store).length, 2);
  companion.deleteActivity(store, 1000, climb.finishedAt, Date.now() - 10000);
  store.setItem('crux.view', JSON.stringify({ selected: null })); ui.click('Recently deleted'); ui.click('Erase permanently'); const erase = callback(ui, 'Confirm permanent erase');
  const deleted = companion.readDeleted(store)[0]; companion.restoreActivity(store, 1000, deleted.deletedAt); companion.deleteActivity(store, 1000, climb.finishedAt, deleted.deletedAt + 1);
  const before = store.getItem(companion.historyKey); erase(); assert.equal(store.getItem(companion.historyKey), before);
  ui.click('Erase permanently'); ui.click('Cancel permanent erase'); assert.equal(companion.readDeleted(store).length, 1);
  ui.click('Erase permanently'); ui.click('Confirm permanent erase'); assert.equal(companion.readDeleted(store).length, 0);
});

test('Recently deleted pages five entries, shows expiry and keeps full-capacity failures recoverable', () => {
  const store = storage(); const now = Date.now();
  for (let i = 1; i <= 6; i++) {
    const climb = smallActivity(i * 10000); companion.saveClimb(store, climb); companion.deleteActivity(store, climb.startedAt, climb.finishedAt, now - i * 86400000);
  }
  const ui = page(store); ui.click('Recently deleted');
  assert.equal(ui.render().filter(node => node.props.label === 'Restore activity').length, 5);
  assert.ok(texts(ui).some(text => typeof text === 'string' && text.includes('days remaining')));
  ui.click('Next deleted'); assert.equal(ui.render().filter(node => node.props.label === 'Restore activity').length, 1);
  ui.click('Restore activity'); assert.equal(companion.readHistory(store).length, 1); assert.equal(companion.readDeleted(store).length, 5);
  const expired = smallActivity(900000); companion.saveClimb(store, expired); companion.deleteActivity(store, expired.startedAt, expired.finishedAt, now - 31 * 86400000);
  assert.ok(companion.readDeleted(store).every(entry => entry.session.startedAt !== expired.startedAt));
  const capacity = storage(); const trashed = smallActivity(1000); companion.saveClimb(capacity, trashed); companion.deleteActivity(capacity, 1000, trashed.finishedAt);
  for (let i = 1; i <= 100; i++) companion.saveClimb(capacity, smallActivity(10000 + i * 10000));
  const full = page(capacity); full.click('Recently deleted'); const original = capacity.getItem(companion.historyKey); full.click('Restore activity');
  assert.equal(capacity.getItem(companion.historyKey), original); assert.equal(companion.readHistory(capacity).length, 100); assert.equal(companion.readDeleted(capacity).length, 1);
  assert.ok(texts(full).some(text => typeof text === 'string' && text.includes('History holds 100')));
});

test('visible bulk JSON follows same-tab resync, phone edits and deletes instead of retaining prior data', () => {
  const store = storage(); const first = smallActivity(1000), second = smallActivity(10000);
  companion.saveClimb(store, first); companion.saveClimb(store, second); const ui = page(store);
  ui.click('Bulk export'); ui.click('Select all activities'); ui.click('Generate bulk JSON');
  const copy = () => JSON.parse(ui.render().find(node => node.props.label === 'Bulk session JSON').props.value);
  assert.equal(copy().sessions.length, 2);
  second.attempts[0].style = 'Redpoint'; companion.saveClimb(store, second);
  assert.equal(copy().sessions.find(s => s.startedAt === 10000).attempts[0].style, 'Redpoint');
  companion.editAttempt(store, 1000, companion.attemptKey(first, 0), { beta: 'New phone beta' });
  assert.equal(copy().sessions.find(s => s.startedAt === 1000).attempts[0].beta, 'New phone beta');
  companion.deleteActivity(store, 10000, second.finishedAt); assert.deepEqual(copy().sessions.map(s => s.startedAt), [1000]);
  companion.deleteActivity(store, 1000, first.finishedAt);
  assert.ok(!ui.render().some(node => node.props.label === 'Bulk session JSON'));
  assert.ok(!store.getItem('crux.view').includes('New phone beta'));
});

function paddedActivity(startedAt, byteLength) {
  const climb = smallActivity(startedAt); climb.padding = '';
  climb.padding = 'x'.repeat(byteLength - Buffer.byteLength(JSON.stringify(climb)));
  return climb;
}

test('bulk converter limits use UTF-8 bytes and show clear per-session and total errors without stale JSON', () => {
  const store = storage(); const maximum = paddedActivity(1000, 2 * 1024 * 1024); companion.saveClimb(store, maximum);
  const ui = page(store); ui.click('Bulk export'); ui.click('Select all activities'); ui.click('Generate bulk JSON');
  assert.ok(ui.render().some(node => node.props.label === 'Bulk session JSON'));
  maximum.padding += 'é'; companion.saveClimb(store, maximum);
  assert.ok(!ui.render().some(node => node.props.label === 'Bulk session JSON'));
  assert.ok(texts(ui).includes('A selected session exceeds the 2 MiB converter limit.'));
  maximum.padding = 'é'.repeat(1024 * 1024); assert.ok(JSON.stringify(maximum).length < 2 * 1024 * 1024);
  companion.saveClimb(store, maximum); ui.click('Generate bulk JSON');
  assert.ok(!ui.render().some(node => node.props.label === 'Bulk session JSON'));
  assert.ok(texts(ui).includes('A selected session exceeds the 2 MiB converter limit.'));
  const total = storage();
  for (let i = 0; i < 8; i++) companion.saveClimb(total, paddedActivity(1000 + i * 10000, 2 * 1024 * 1024));
  const many = page(total); many.click('Bulk export'); many.click('Select all activities'); many.click('Generate bulk JSON');
  assert.ok(!many.render().some(node => node.props.label === 'Bulk session JSON'));
  assert.ok(texts(many).includes('Selected sessions exceed the 16 MiB converter limit. Choose fewer activities.'));
  many.click('Clear export selection'); many.click('Select for export'); many.click('Generate bulk JSON');
  assert.ok(many.render().some(node => node.props.label === 'Bulk session JSON'));
  assert.ok(!total.getItem('crux.view').includes('padding'));
});

test('full trash rejects soft delete in place and duplicate confirmations cannot mutate restored or erased activities', () => {
  const store = storage();
  for (let i = 0; i < 100; i++) {
    const climb = smallActivity(1000 + i * 10000); companion.saveClimb(store, climb); companion.deleteActivity(store, climb.startedAt, climb.finishedAt);
  }
  const active = smallActivity(2000000); companion.saveClimb(store, active);
  store.setItem('crux.view', JSON.stringify({ selected: active.startedAt })); const ui = page(store);
  ui.click('Activity options'); ui.click('Delete activity'); const confirm = callback(ui, 'Confirm delete activity');
  const before = store.getItem(companion.historyKey); confirm(); assert.equal(store.getItem(companion.historyKey), before);
  assert.ok(texts(ui).some(text => typeof text === 'string' && text.includes('Trash holds 100')));
  assert.equal(JSON.parse(store.getItem('crux.view')).selected, active.startedAt);
  ui.click('Back to logbook'); ui.click('Recently deleted'); ui.click('Erase permanently'); const erase = callback(ui, 'Confirm permanent erase');
  erase(); const after = store.getItem(companion.historyKey); erase(); assert.equal(store.getItem(companion.historyKey), after);
  assert.equal(companion.readDeleted(store).length, 99);
});

test('real comparison, laps and inspector stay collapsed until selected and reset on detail exits and crop changes', () => {
  const store = storage(); const first = trimmableSession(), second = trimmableSession(100000);
  companion.saveClimb(store, first); companion.saveClimb(store, second);
  companion.setActivity(store, 1000, { title: 'Alpha' }); companion.setActivity(store, 100000, { title: 'Bravo' });
  store.setItem('crux.view', JSON.stringify({ selected: 1000 })); const ui = page(store);
  for (const label of ['Compare activities', 'Lap details', 'Inspect timeline']) assert.equal(ui.render().filter(node => node.type === 'Button' && node.props.label === label).length, 1);
  assert.ok(!ui.render().some(node => node.props.label === 'Elapsed seconds from session start'));
  ui.click('Compare activities');
  const candidate = ui.render().find(node => node.type === 'Button' && node.props.label.endsWith(' · Bravo · Outdoor'));
  assert.ok(candidate, 'Missing Bravo comparison candidate'); candidate.props.onClick();
  assert.ok(ui.render().some(node => node.props.label === 'Swap reference'));
  ui.click('Lap details');
  assert.ok(ui.render().some(node => node.props.label === 'Inspect timeline'), texts(ui).join(' | '));
  ui.click('Inspect timeline');
  assert.ok(ui.render().some(node => node.props.label === 'Hide lap details'));
  assert.ok(ui.render().some(node => node.props.label === 'Elapsed seconds from session start'));
  const stale = callback(ui, 'Last sample'); ui.click('Back to logbook');
  const navigation = store.getItem('crux.view'); stale(); assert.equal(store.getItem('crux.view'), navigation);
  const row = activityButtons(ui).find(node => node.props.label.includes('Alpha')); assert.ok(row); row.props.onClick();
  assert.ok(!ui.render().some(node => ['Swap reference', 'Hide lap details', 'Close inspector'].includes(node.props.label)));
  ui.click('Lap details'); companion.cropEntry(store, first.startedAt, first.finishedAt, 12500); ui.render();
  assert.ok(!ui.render().some(node => node.props.label === 'Hide lap details'));
  companion.deleteActivity(store, first.startedAt, 12500); const nodes = ui.render();
  assert.ok(!nodes.some(node => node.props.label === 'Compare activities'));
  for (const node of nodes.filter(node => ['View', 'Section'].includes(node.type))) assert.ok(node.children.every(value => value !== null && value !== undefined));
});


function importedActivity(startedAt = Date.now() - 120000, mapped = true) {
  return { format: 'TCX', mode: 'Outdoor', startedAt, finishedAt: startedAt + 60000, pausedMs: 0,
    traceInterval: 10, sourceSamples: 20, distanceM: 0, gainM: 80, avgHeartRate: 135, maxHeartRate: 160,
    trace: [[0, 100, null, 45, -120], [10, null, null, null, null], [20, 120, -5, null, null]],
    attempts: mapped ? [{ startedAt: startedAt + 10000, finishedAt: startedAt + 30000,
      discipline: 'rock', system: 'YDS', grade: null, style: 'Attempt', ascentM: 5 }] : [] };
}

test('real top-level import commits and refreshes into selectable imported details with honest measured totals', () => {
  const store = storage(), row = importedActivity(), ui = page(store);
  store.setItem('crux.view', JSON.stringify({ tab: 'Logbook' }));
  ui.click('Import activities'); ui.input('Activity JSON', JSON.stringify({ activities: [row] }));
  ui.click('Review activities'); ui.click('Import reviewed activities'); ui.click('Confirm import');
  assert.ok(texts(ui).includes('Added 1 · skipped 0'));
  const entry = companion.readHistory(store)[0];
  store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: entry.session.startedAt }));
  const output = texts(ui);
  assert.ok(output.includes('Imported TCX activity'));
  assert.ok(output.includes('2 retained of 20 source observations'));
  assert.ok(output.includes('Overall distance 0 m · overall gain 80 m'));
  assert.ok(output.some(value => /unclassified 0m 40s/.test(value)));
  assert.ok(output.includes('Mapped climb ascent 5 m'));
  assert.ok(output.includes('HR average 135 bpm · max 160 bpm'));
  assert.equal(output.includes('Session sections'), false);
  assert.equal(output.some(value => /0 falls|Approach 0m| · rest /.test(value)), false);
  assert.ok(output.includes('rock · YDS Ungraded · Attempt'));
  ui.click('Edit');
  assert.equal(ui.render().find(node => node.type === 'TextInput' && node.props.label === 'Lead falls').props.value, '');
  ui.input('Lead falls', '');
  assert.equal(Object.hasOwn(companion.readHistory(store)[0].session.attempts[0], 'falls'), false);
  ui.input('Lead falls', '0');
  assert.ok(texts(ui).some(value => value.includes(' · 0 falls')));
  ui.input('Lead falls', '2');
  assert.ok(texts(ui).some(value => value.includes(' · 2 falls')));
  ui.click('Grade +'); ui.click('Flash');
  const edited = companion.readHistory(store)[0].session.attempts[0];
  assert.equal(edited.grade, grades.outdoorGrades.YDS[0]); assert.equal(edited.style, 'Flash');
});

test('import resets across Saved pins and detail exits, missing selected record returns a usable top-level import', () => {
  const store = storage(), row = importedActivity(), ui = page(store);
  store.setItem('crux.view', JSON.stringify({ tab: 'Logbook' }));
  ui.click('Import activities'); ui.input('Activity JSON', JSON.stringify({ activities: [row] }));
  ui.click('Review activities'); ui.click('Import reviewed activities');
  const stale = ui.render().find(node => node.type === 'Button' && node.props.label === 'Confirm import').props.onClick;
  ui.click('Saved pins'); stale();
  assert.equal(companion.readHistory(store).length, 0);
  ui.click('Back to logbook');
  assert.ok(ui.render().some(node => node.type === 'Button' && node.props.label === 'Import activities'));
  assert.equal(ui.render().some(node => node.type === 'TextInput' && node.props.label === 'Activity JSON'), false);
  store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: row.startedAt }));
  const nodes = ui.render();
  assert.equal(JSON.parse(store.getItem('crux.view')).selected, null);
  assert.ok(nodes.some(node => node.type === 'Button' && node.props.label === 'Import activities'));
  assert.ok(nodes.every(node => (node.children || []).every(child => child !== null && child !== undefined)));
});

test('imported zero or excluded mapped climbs do not claim included climbs or measured falls', () => {
  for (const mapped of [false, true]) {
    const store = storage(), row = importedActivity(Date.now() - 120000, mapped);
    companion.importActivities(store, JSON.stringify({ activities: [row] }));
    if (mapped) {
      const s = companion.readHistory(store)[0].session;
      companion.editAttempt(store, s.startedAt, companion.attemptKeys(s)[0], { excluded: true });
    }
    store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: row.startedAt }));
    const output = texts(page(store));
    assert.ok(output.includes('No included mapped climbs. Other active time is unclassified.'));
    assert.equal(output.some(value => value.includes('Included climbs were explicitly mapped')), false);
    assert.equal(output.some(value => value.includes('0 falls')), false);
  }
});


test('selected session load context receives complete history while retaining recorded AU and separate climb totals', () => {
  const store = storage(), current = Date.now();
  for (let i = 1; i <= 8; i++) {
    const s = session.createSession('Outdoor', current - i * 86400000);
    s.hrZones = { range: [90, 110, 130, 150, 170, 190], ms: [60000 * i, 0, 0, 0, 0] };
    s.hrCoverageMs = 60000 * i;
    session.finishSession(s, s.startedAt + 600000); companion.saveClimb(store, s);
  }
  const selected = session.createSession('Outdoor', current - 600000);
  selected.hrZones = { range: [90, 110, 130, 150, 170, 190], ms: [600000, 0, 0, 0, 0] };
  selected.hrCoverageMs = 600000; session.finishSession(selected, current);
  companion.saveClimb(store, selected);
  store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: selected.startedAt }));
  const labels = texts(page(store)), expected = loadComparison.compareLoad(selected, companion.readHistory(store));
  assert.ok(labels.includes(`Load context · ${expected.band} relative to earlier Outdoor sessions`));
  assert.ok(labels.some(label => label.startsWith('8 prior measured Outdoor sessions · 42 calendar days · quartiles ')));
  assert.ok(labels.includes('10 AU'));
  assert.ok(labels.includes('Session load = effort × active minutes. Active minutes include climbing and rest, plus any travel and preparation in older sessions. Pauses are excluded. Measured in arbitrary units (AU). Unrated sessions are omitted.'));
});


test('selected Logbook records disclose overlap omission using the exact retained history reference', () => {
  for (const measured of [true, false]) {
    const store = storage(), startedAt = Date.now() - 1200000;
    const accepted = session.createSession('Outdoor', startedAt);
    accepted.hrZones = { range: [90, 110, 130, 150, 170, 190], ms: [120000, 0, 0, 0, 0] };
    accepted.hrCoverageMs = 120000; session.finishSession(accepted, startedAt + 600000);
    const dropped = session.createSession('Outdoor', startedAt + 1000);
    if (measured) {
      dropped.hrZones = { range: [90, 110, 130, 150, 170, 190], ms: [60000, 0, 0, 0, 0] };
      dropped.hrCoverageMs = 60000;
    }
    session.finishSession(dropped, startedAt + 601000);
    companion.saveClimb(store, accepted); companion.saveClimb(store, dropped);
    store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: dropped.startedAt }));
    const raw = store.getItem(companion.historyKey), ui = page(store);
    const notice = 'Another Outdoor session overlaps. This activity is left out of zone load totals.';
    assert.ok(texts(ui).includes(notice));
    assert.equal(texts(ui).includes('1 AU'), measured);
    assert.equal(store.getItem(companion.historyKey), raw);
    store.setItem('crux.view', JSON.stringify({ tab: 'Logbook', selected: accepted.startedAt }));
    assert.equal(texts(ui).includes(notice), false);
  }
});


test('native grouped pitch editor locks summary controls, exports ordered labels and clears only its override', () => {
  const store = storage(), climb = smallActivity(1000, 'Outdoor');
  climb.attempts[0].pitchCount = 3;
  companion.saveClimb(store, climb);
  const key = companion.attemptKey(climb, 0);
  companion.editAttempt(store, 1000, key, { grade: '5.10b', pitchCount: 2, beta: 'Keep the beta' });
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store);
  ui.click('Edit'); ui.click('Edit pitch grades');
  assert.equal(ui.render().find(node => node.props.label === 'Pitch grades (one per line)').props.value, '');
  ui.input('Pitch grades (one per line)', '5.9+\n5.11a');
  ui.click('Review pitch grades');
  assert.ok(texts(ui).includes('P1 · YDS 5.9+'));
  assert.ok(texts(ui).includes('P2 · YDS 5.11a'));
  ui.click('Confirm pitch grades');
  let nodes = ui.render();
  assert.ok(!texts(ui).some(value => value.includes('Pitch group changed')));
  assert.ok(texts(ui).includes('Edited pitch grades. This grouped effort has one overall recorded result.'));
  assert.ok(!nodes.some(node => ['Grade −', 'Grade +', 'Linked outdoor pitches'].includes(node.props.label)));
  assert.ok(nodes.some(node => node.props.label === 'Ascent (m, blank if unknown)'));
  ui.click('Export FIT');
  const exported = JSON.parse(ui.render().find(node => node.props.label === 'Session JSON').props.value);
  assert.equal(exported.attempts[0].grade, '5.11a');
  assert.deepEqual(pitchGrades.pitchLabels(exported.attempts[0]), ['5.9+', '5.11a']);
  assert.equal(exported.attempts[0].duration, climb.attempts[0].duration);
  ui.click('Edit pitch grades'); ui.click('Clear pitch grades'); ui.click('Confirm clear pitch grades');
  const restored = companion.readHistory(store)[0];
  assert.equal(restored.session.attempts[0].grade, '5.10b');
  assert.equal(restored.session.attempts[0].pitchCount, 2);
  assert.equal(restored.session.attempts[0].beta, 'Keep the beta');
  nodes = ui.render();
  assert.ok(nodes.some(node => node.props.label === 'Grade +'));
  assert.ok(nodes.some(node => node.props.label === 'Linked outdoor pitches'));
  assert.ok(!texts(ui).some(value => value.includes('Pitch group changed')));
  ui.click('Reset to watch version');
  assert.equal(companion.readHistory(store)[0].session.attempts[0].pitchCount, 3);
});

test('native search finds an edited inner YDS 5.9+ below the hardest and Journal keeps its actual pitch order', () => {
  const store = storage(), climb = smallActivity(1000, 'Outdoor');
  climb.attempts[0].pitchCount = 3;
  companion.saveClimb(store, climb);
  companion.saveClimb(store, smallActivity(10000, 'Outdoor'));
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store);
  ui.click('Edit'); ui.click('Edit pitch grades');
  ui.input('Pitch grades (one per line)', '5.8\n5.9+\n5.11a');
  ui.click('Review pitch grades'); ui.click('Confirm pitch grades');
  assert.equal(companion.readHistory(store).find(entry => entry.session.startedAt === 1000).session.attempts[0].grade, '5.11a');
  ui.click('Done'); ui.click('Open Journal');
  assert.ok(texts(ui).some(value => value.includes('P1 YDS 5.8 · P2 YDS 5.9+ · P3 YDS 5.11a')));
  ui.click('Copy Journal JSON');
  const journal = JSON.parse(ui.render().find(node => node.props.label === 'Journal JSON').props.value);
  assert.deepEqual(pitchGrades.pitchLabels(journal.attempts[0]), ['5.8', '5.9+', '5.11a']);
  ui.click('Back to logbook'); ui.click('Filters');
  ui.input('Search activities', 'YDS 5.9+');
  assert.ok(texts(ui).includes('1 of 2 activities'));
  assert.equal(activityButtons(ui).length, 1);
  activityButtons(ui)[0].props.onClick();
  assert.equal(JSON.parse(store.getItem('crux.view')).selected, 1000);
  assert.ok(texts(ui).some(value => value.includes('P1 YDS 5.8 · P2 YDS 5.9+ · P3 YDS 5.11a')));
});


test('pitch confirmation cannot write after its native entry page is hidden or selected activity disappears', () => {
  for (const leave of ['page', 'deleted']) {
    const store = storage(), climb = groupedOutdoor();
    companion.saveClimb(store, climb);
    store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
    const ui = page(store);
    ui.click('Edit'); ui.click('Edit pitch grades');
    ui.input('Pitch grades (one per line)', Array(16).fill('5.9+').join('\n'));
    ui.click('Review pitch grades');
    const nodes = ui.render();
    const confirm = nodes.find(node => node.props.label === 'Confirm pitch grades').props.onClick;
    if (leave === 'page') nodes.find(node => node.props.label === 'Next').props.onClick();
    else companion.deleteActivity(store, 1000, climb.finishedAt);
    ui.render();
    const before = store.getItem(companion.historyKey);
    confirm();
    assert.equal(store.getItem(companion.historyKey), before);
    assert.ok(!ui.render().some(node => node.props.label === 'Confirm pitch grades'));
  }
});


function effortActivity(mode = 'Outdoor', startedAt = 100000) {
  const climb = smallActivity(startedAt, mode);
  climb.finishedAt = startedAt + 40000;
  climb.trace = [[0, 100, 0, 37, -122], [2, null, null, null, null], [4, 140, -5, 37.0001, -122],
    [7, 120, 12, 37.0002, -122], [12, null, 30, null, null], [20, 110, -20, 37.0003, -122]];
  climb.tracePhases = ['approach', null, 'climb', 'climb', 'descent', 'descent'];
  climb.traceHrSources = ['watch', null, 'strap', 'watch', null, 'watch'];
  return climb;
}

function timedEffort(startedAt = 100000) {
  const climb = session.createSession('Outdoor', startedAt, { system: 'YDS', grade: '5.9' });
  for (let i = 0; i < 7; i++) {
    session.startAttempt(climb, startedAt + i * 10000 + 1000, { system: 'YDS', grade: '5.9', style: 'Redpoint', pitchCount: i === 6 ? 3 : 1 });
    session.finishAttempt(climb, startedAt + i * 10000 + 3000);
  }
  session.finishSession(climb, startedAt + 70000);
  climb.trace = Array.from({ length: 7 }, (_, i) => [i * 10 + 2, 100 + i * 10, i, 37 + i / 10000, -122]);
  climb.tracePhases = Array(7).fill('climb');
  return climb;
}

test('native effort inspector is opt-in in all modes, defaults to measured peak and keeps raw history untouched', () => {
  for (const mode of ['Outdoor', 'Indoor', 'Boulder', 'Hangboard']) {
    const store = storage(), climb = effortActivity(mode), trackCalls = [];
    companion.saveClimb(store, climb);
    store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt }));
    const raw = store.getItem(companion.historyKey);
    const ui = page(store, (...args) => { trackCalls.push(args); return null; });
    let nodes = ui.render();
    assert.ok(nodes.some(node => node.props.label === 'Inspect effort'));
    assert.ok(!texts(ui).includes('Effort profile'));
    assert.equal(trackCalls.at(-1).length, 2);
    ui.click('Inspect effort');
    assert.ok(texts(ui).includes('Effort profile'));
    assert.ok(texts(ui).includes('Sample 2 of 5 · Elapsed 0:00:04 (h:m:s)'));
    assert.ok(texts(ui).includes('HR 140 bpm · Strap'));
    assert.ok(texts(ui).includes('Altitude -5 m'));
    assert.equal(trackCalls.at(-1)[2], 2);
    ui.click('High point');
    assert.ok(texts(ui).includes('Sample 4 of 5 · Elapsed 0:00:12 (h:m:s)'));
    assert.ok(texts(ui).includes('HR unavailable'));
    assert.ok(texts(ui).includes('Altitude 30 m'));
    ui.click('Close effort');
    nodes = ui.render();
    assert.ok(!nodes.some(node => node.props.label === 'Next sample'));
    assert.equal(trackCalls.at(-1).length, 2);
    assert.equal(store.getItem(companion.historyKey), raw);
    assert.ok(!/effortOpen|effortPosition|trace|altitude/.test(store.getItem('crux.view')));
  }
});

test('effort phase changes reset to phase peak while the HR overview stays full-session and markers use original slots', () => {
  const store = storage(), climb = effortActivity(), calls = [];
  companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt }));
  const ui = page(store, (...args) => { calls.push(args); return null; });
  ui.click('Inspect effort'); ui.click('High point');
  assert.ok(texts(ui).includes('Altitude 30 m'));
  assert.equal(calls.at(-1)[2], 4);
  ui.click('Track · Climb');
  assert.ok(texts(ui).includes('Sample 1 of 2 · Elapsed 0:00:04 (h:m:s)'));
  assert.deepEqual(calls.at(-1).slice(1), ['climb', 2]);
  ui.click('Track · Descent');
  assert.ok(texts(ui).includes('Sample 2 of 2 · Elapsed 0:00:20 (h:m:s)'));
  assert.deepEqual(calls.at(-1).slice(1), ['descent', 5]);
  assert.ok(texts(ui).includes('100–140 bpm · 2s buckets · mean per bucket'));
  ui.click('High point');
  assert.ok(texts(ui).includes('Sample 1 of 2 · Elapsed 0:00:12 (h:m:s)'));
  assert.deepEqual(calls.at(-1).slice(1), ['descent', 4]);
  ui.click('Track · Overall');
  assert.ok(texts(ui).includes('Sample 2 of 5 · Elapsed 0:00:04 (h:m:s)'));
  assert.deepEqual(calls.at(-1).slice(1), [null, 2]);
});

test('real track highlights selected effort only when open and filtering to GPS-only phase hides inspection', () => {
  const store = storage(), climb = effortActivity();
  climb.trace.push([30, null, null, 37.0004, -122]); climb.tracePhases.push('prep'); climb.traceHrSources.push(null);
  companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt }));
  const ui = page(store);
  const selectedMarkers = () => ui.render().filter(node => node.props.style?.border === '2px solid #ffffff');
  ui.click('Inspect effort');
  assert.equal(selectedMarkers().length, 2);
  assert.ok(ui.render().some(node => node.props.style?.width === '1px' && node.props.style?.backgroundColor === '#ffffff'
    && node.props.style?.left === '14.8%'));
  ui.click('Track · Preparation');
  assert.ok(!ui.render().some(node => node.props.label === 'Inspect effort' || node.props.label === 'Close effort'));
  assert.ok(!texts(ui).includes('Effort profile'));
  assert.ok(texts(ui).includes('Preparation terrain'));
  ui.click('Track · Overall');
  assert.ok(ui.render().some(node => node.props.label === 'Inspect effort'));
  assert.ok(!texts(ui).includes('Effort profile'));
  assert.equal(selectedMarkers().length, 0);
});

test('effort review uses effective absolute climb identity across pages, preserves edits and shows edited route name', () => {
  const store = storage(), climb = timedEffort(), reviewed = [];
  companion.saveClimb(store, climb);
  const keys = companion.attemptKeys(climb);
  companion.editAttempt(store, climb.startedAt, keys[0], { excluded: true });
  companion.editAttempt(store, climb.startedAt, keys[6], { grade: '5.10b' });
  companion.nameRoute(store, climb.startedAt, climb.attempts[6].routeIndex, { name: 'Phone route name' });
  store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt, editAttemptKey: keys[6] }));
  const raw = store.getItem(companion.historyKey);
  const ui = page(store, null, (value, index) => { reviewed.push([value.attempts[index].grade, index]); return { type: 'Text', props: {}, children: ['Effort review result'] }; });
  ui.click('Inspect effort');
  assert.ok(texts(ui).includes('Climb 6 · Phone route name'));
  assert.ok(texts(ui).includes('YDS 5.10b · Redpoint'));
  ui.click('Review climb 6');
  const view = JSON.parse(store.getItem('crux.view'));
  const effective = companion.readHistory(store)[0].session;
  assert.equal(view.attemptPage, 1);
  assert.equal(view.editAttemptKey, null);
  assert.deepEqual(JSON.parse(view.reviewAttemptKey), [climb.startedAt, 5, effective.attempts[5].startedAt, effective.attempts[5].finishedAt]);
  assert.ok(texts(ui).includes('Effort review result'));
  assert.deepEqual(reviewed.at(-1), ['5.10b', 5]);
  assert.equal(effective.attempts[5].pitchCount, 3);
  assert.equal(store.getItem(companion.historyKey), raw);
});

test('same-tree and stale effort controls cannot reopen or review after phase close tab entry or revision changes', () => {
  for (const leave of ['phase', 'close', 'tab', 'entry', 'render', 'removed', 'invalid view', 'null view']) {
    const store = storage(), climb = timedEffort();
    companion.saveClimb(store, climb); companion.saveClimb(store, timedEffort(300000));
    store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt }));
    const ui = page(store);
    ui.click('Inspect effort');
    const nodes = ui.render();
    const move = nodes.find(node => node.props.label === 'Previous sample').props.onClick;
    const review = nodes.find(node => node.props.label === 'Review climb 7').props.onClick;
    if (leave === 'phase') nodes.find(node => node.props.label === 'Track · Climb').props.onClick();
    if (leave === 'close') nodes.find(node => node.props.label === 'Close effort').props.onClick();
    if (leave === 'tab') store.setItem('crux.view', JSON.stringify({ tab: 'Trends', selected: climb.startedAt }));
    if (leave === 'entry') store.setItem('crux.view', JSON.stringify({ selected: 300000 }));
    if (leave === 'render') ui.render();
    if (leave === 'invalid view') store.setItem('crux.view', 'broken');
    if (leave === 'null view') store.setItem('crux.view', 'null');
    if (leave === 'removed') { companion.deleteActivity(store, climb.startedAt, climb.finishedAt); ui.render(); }
    const before = store.getItem('crux.view'), raw = store.getItem(companion.historyKey);
    move(); review();
    assert.equal(store.getItem('crux.view'), before, leave);
    assert.equal(store.getItem(companion.historyKey), raw, leave);
  }
});

test('effort selection resets on new entry and crop, with no leaked controls for missing measurements', () => {
  const store = storage(), first = trimmableSession(100000), second = effortActivity('Indoor', 300000);
  companion.saveClimb(store, first); companion.saveClimb(store, second);
  store.setItem('crux.view', JSON.stringify({ selected: first.startedAt }));
  const ui = page(store); ui.click('Inspect effort'); ui.click('Next sample');
  const stale = ui.render().find(node => node.props.label === 'Previous sample').props.onClick;
  companion.cropEntry(store, first.startedAt, first.finishedAt, first.startedAt + 10000);
  assert.ok(ui.render().some(node => node.props.label === 'Inspect effort'));
  assert.ok(!texts(ui).includes('Effort profile'));
  const croppedView = store.getItem('crux.view'); stale(); assert.equal(store.getItem('crux.view'), croppedView);
  store.setItem('crux.view', JSON.stringify({ selected: second.startedAt }));
  assert.ok(!texts(ui).includes('Effort profile'));
  ui.click('Inspect effort'); assert.ok(texts(ui).includes('Sample 2 of 5 · Elapsed 0:00:04 (h:m:s)'));
  second.trace = [[0, null, null, null, null], [10, 0, null, null, null]];
  companion.saveClimb(store, second);
  assert.ok(!ui.render().some(node => node.props.label === 'Inspect effort' || node.props.label === 'Close effort'));
  assert.ok(!texts(ui).includes('Effort profile'));
});

test('altitude-only zero and negative measurements offer inspection while no-value traces do not', () => {
  const store = storage(), climb = effortActivity('Indoor');
  climb.trace = [[0, null, -10, null, null], [5, null, 0, null, null], [10, null, 0, null, null]];
  delete climb.tracePhases; delete climb.traceHrSources;
  companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt }));
  const ui = page(store); ui.click('Inspect effort');
  assert.ok(texts(ui).includes('Sample 2 of 3 · Elapsed 0:00:05 (h:m:s)'));
  assert.ok(texts(ui).includes('Altitude 0 m')); assert.ok(texts(ui).includes('HR unavailable'));
  assert.ok(!ui.render().some(node => node.props.label === 'Peak HR'));
  assert.ok(texts(ui).includes('No heart-rate samples in this trace.'));
});

test('imported overview and effort peak exclude located-pause readings without altering summary HR', () => {
  const store = storage(), row = importedActivity(undefined, false);
  row.pausedMs = 5000; row.pauses = [[row.startedAt + 10000, row.startedAt + 15000]];
  row.trace = [[0, 100, 0, 45, -120], [5, 140, -1, 45.001, -120], [12, 210, 200, 45.002, -120], [20, 130, 5, 45.003, -120]];
  row.maxHeartRate = 210; row.avgHeartRate = 155;
  companion.importActivities(store, { activities: [row] });
  store.setItem('crux.view', JSON.stringify({ selected: row.startedAt }));
  const ui = page(store);
  assert.ok(texts(ui).includes('100–140 bpm · 2s buckets · mean per bucket'));
  assert.ok(texts(ui).includes('HR average 155 bpm · max 210 bpm'));
  ui.click('Inspect effort');
  assert.ok(texts(ui).includes('Sample 2 of 3 · Elapsed 0:00:05 (h:m:s)'));
  assert.ok(texts(ui).includes('HR 140 bpm · source unavailable'));
  assert.ok(texts(ui).includes('Heart rate · 100–140 bpm'));
  assert.ok(!texts(ui).some(value => /HR 210|100–210/.test(value)));
});

test('imports with unknown pause locations inspect actual dots but suppress climb matching', () => {
  const store = storage(), row = importedActivity(undefined, false);
  row.pausedMs = 5000;
  companion.importActivities(store, { activities: [row] });
  store.setItem('crux.view', JSON.stringify({ selected: row.startedAt }));
  const ui = page(store); ui.click('Inspect effort');
  assert.ok(texts(ui).includes('Pause timing unavailable. Climb matching is unavailable.'));
  assert.ok(texts(ui).includes('Sample 2 of 2 · Elapsed 0:00:20 (h:m:s)'));
  assert.ok(!ui.render().some(node => /^Review climb \d+$/.test(node.props.label || '')));
});


test('effort parent reuses the retained overall profile and existing history read without caching measurements', () => {
  const store = storage(), climb = effortActivity(), profiles = [];
  companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt }));
  let reads = 0;
  const ui = page(store, null, null, {
    effortProfile: (value, phase = null) => { profiles.push(phase); return buildEffortProfile(value, phase); },
    readHistory: value => { reads++; return companion.readHistory(value); },
  });
  ui.render(); assert.deepEqual(profiles, [null]); assert.equal(reads, 1);
  ui.click('Inspect effort'); profiles.length = 0; reads = 0;
  ui.render(); assert.deepEqual(profiles, [null]); assert.equal(reads, 1);
  ui.click('Track · Descent'); profiles.length = 0; reads = 0;
  ui.render(); assert.deepEqual(profiles, [null, 'descent']); assert.equal(reads, 1);
  assert.ok(!/samples|bpm|effortPosition/.test(store.getItem('crux.view')));
});


test('watch effort provenance uses existing controls in all modes and explicit phone clearing survives resync', () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
    const store = storage(), climb = smallActivity(1000, mode);
    climb.rpe = 0;
    companion.saveClimb(store, climb);
    store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
    const ui = page(store);
    const value = () => ui.render().find(node => node.props.label === 'Effort (0–10)').props.value;
    assert.equal(value(), '0'); assert.ok(texts(ui).includes('Effort source · Watch'));
    assert.equal(ui.render().filter(node => node.props.label === 'Effort (0–10)').length, 1);
    assert.equal(ui.render().filter(node => node.props.label === 'Clear effort').length, 1);
    ui.input('Effort (0–10)', '6.5');
    assert.equal(value(), '6.5'); assert.ok(texts(ui).includes('Effort source · Phone'));
    assert.ok(texts(ui).includes('Watch effort · 0/10'));
    climb.rpe = 9; companion.saveClimb(store, climb);
    assert.equal(value(), '6.5'); assert.ok(texts(ui).includes('Watch effort · 9/10'));
    climb.rpe = 0; companion.saveClimb(store, climb);
    ui.click('Clear effort');
    assert.equal(value(), ''); assert.ok(texts(ui).includes('Effort cleared on phone'));
    assert.ok(texts(ui).includes('Watch effort · 0/10'));
    climb.rpe = 8; companion.saveClimb(store, climb);
    assert.equal(value(), ''); assert.equal(companion.readHistory(store)[0].effortSource, 'cleared');
    ui.click('Use watch effort');
    assert.equal(value(), '8'); assert.ok(texts(ui).includes('Effort source · Watch'));
    climb.rpe = 0; companion.saveClimb(store, climb);
    assert.equal(value(), '0');
    assert.equal(Object.hasOwn(JSON.parse(store.getItem(companion.historyKey))[0].session, 'rpe'), false);
  }
});

test('Use watch effort resets an override even when current watch effort is unavailable', () => {
  const store = storage(), climb = smallActivity(1000);
  companion.saveClimb(store, climb); store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store);
  ui.input('Effort (0–10)', '2.25');
  assert.ok(texts(ui).includes('Watch effort unavailable'));
  ui.click('Use watch effort');
  let entry = companion.readHistory(store)[0];
  assert.equal(entry.effort, undefined); assert.equal(entry.effortSource, undefined);
  assert.ok(!ui.render().some(node => node.props.label === 'Use watch effort'));
  climb.rpe = 3; companion.saveClimb(store, climb);
  assert.equal(companion.readHistory(store)[0].effort, 3);
  ui.input('Effort (0–10)', '');
  delete climb.rpe; companion.saveClimb(store, climb);
  assert.ok(texts(ui).includes('Effort cleared on phone'));
  assert.ok(texts(ui).includes('Watch effort unavailable'));
  ui.click('Use watch effort');
  climb.rpe = 4; companion.saveClimb(store, climb);
  entry = companion.readHistory(store)[0];
  assert.equal(entry.effort, 4); assert.equal(entry.effortSource, 'watch');
});

test('rating mutations reject stale session tab revision and changed effective override or watch original', () => {
  for (const change of ['session', 'tab', 'render', 'override', 'watch', 'reset']) {
    const store = storage(), climb = smallActivity(1000), second = smallActivity(10000);
    climb.rpe = 3; companion.saveClimb(store, climb); companion.saveClimb(store, second);
    companion.setEffort(store, 1000, 5.5);
    store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
    const ui = page(store), nodes = ui.render();
    const edit = nodes.find(node => node.props.label === 'Effort (0–10)').props.onChange;
    const clear = nodes.find(node => node.props.label === 'Clear effort').props.onClick;
    const reset = nodes.find(node => node.props.label === 'Use watch effort').props.onClick;
    if (change === 'session') store.setItem('crux.view', JSON.stringify({ selected: 10000 }));
    if (change === 'tab') store.setItem('crux.view', JSON.stringify({ selected: 1000, tab: 'Live' }));
    if (change === 'render') ui.render();
    if (change === 'override') companion.setEffort(store, 1000, 7.25);
    if (change === 'watch') { climb.rpe = 4; companion.saveClimb(store, climb); }
    if (change === 'reset') companion.useWatchEffort(store, 1000);
    const before = store.getItem(companion.historyKey);
    edit('9'); clear(); reset();
    assert.equal(store.getItem(companion.historyKey), before, change);
    if (['override', 'watch', 'reset'].includes(change)) assert.equal(store.getItem('crux.message'), 'Effort changed. Review the current rating.');
  }
});

test('imported activities retain phone ratings without any watch reset choice', () => {
  const store = storage(), row = importedActivity(undefined, false);
  companion.importActivities(store, { activities: [row] });
  store.setItem('crux.view', JSON.stringify({ selected: row.startedAt }));
  const ui = page(store);
  ui.input('Effort (0–10)', '0');
  assert.ok(texts(ui).includes('Effort source · Phone'));
  assert.ok(!ui.render().some(node => node.props.label === 'Use watch effort'));
  assert.ok(!texts(ui).some(value => value.startsWith('Watch effort')));
  ui.click('Clear effort');
  assert.equal(companion.readHistory(store)[0].effort, undefined);
  assert.ok(!ui.render().some(node => node.props.label === 'Use watch effort'));
});

test('explicit Journal JSON exports only valid effective effort, while FIT and bulk session shapes stay clean', () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
    const store = storage(), climb = smallActivity(1000, mode);
    climb.rpe = 0; companion.saveClimb(store, climb);
    store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
    const ui = page(store);
    assert.ok(!ui.render().some(node => node.props.label === 'Journal JSON'));
    ui.click('Open Journal');
    assert.ok(!ui.render().some(node => node.props.label === 'Journal JSON'));
    ui.click('Copy Journal JSON');
    const copied = () => JSON.parse(ui.render().find(node => node.props.label === 'Journal JSON').props.value);
    assert.equal(copied().journal.effort, 0);
    assert.ok(texts(ui).some(value => value.includes('optional effort rating') && value.includes('GPS and HR') && value.includes('private')));
    ui.input('Effort (0–10)', '7.25'); assert.equal(copied().journal.effort, 7.25);
    ui.click('Clear effort'); assert.equal(Object.hasOwn(copied().journal, 'effort'), false);
    ui.click('Use watch effort'); assert.equal(copied().journal.effort, 0);
    ui.click('Export FIT');
    const exported = JSON.parse(ui.render().find(node => node.props.label === 'Session JSON').props.value);
    for (const key of ['rpe', 'effort', 'watchEffort', 'effortSource', 'journal']) assert.equal(Object.hasOwn(exported, key), false);
    if (mode === 'Hangboard') {
      const labels = ui.render().filter(node => node.type === 'Button').map(node => node.props.label);
      for (const label of ['Edit beta 1', 'Edit pin 1', 'Import cover JSON']) assert.ok(!labels.includes(label));
      assert.ok(!texts(ui).some(value => value.startsWith('Journal climbs page') || value.startsWith('Journal pins page')));
    }
    ui.click('Back to logbook'); ui.click('Bulk export'); ui.click('Select all activities'); ui.click('Generate bulk JSON');
    const bulk = JSON.parse(ui.render().find(node => node.props.label === 'Bulk session JSON').props.value);
    assert.equal(bulk.sessions.length, 1);
    for (const key of ['rpe', 'effort', 'watchEffort', 'effortSource', 'journal']) assert.equal(Object.hasOwn(bulk.sessions[0], key), false);
  }
});

test('matching explicitly transferred session memo is private and directly accessible in every selected mode', () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
    const store = storage(), climb = smallActivity(1000, mode);
    companion.saveClimb(store, climb); companion.saveMemo(store, { startedAt: 1000, pin: 0, opus: 'TQ==' });
    store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
    const ui = page(store), raw = store.getItem(companion.memoKey);
    assert.ok(texts(ui).includes('Voice memo'));
    assert.equal(ui.render().filter(node => node.props.label === 'Voice memo').length, 1);
    assert.ok(!ui.render().some(node => node.props.label === 'Voice memo JSON'));
    ui.click('Voice memo');
    const copies = ui.render().filter(node => node.props.label === 'Voice memo JSON');
    assert.equal(copies.length, 1);
    assert.deepEqual(JSON.parse(copies[0].props.value), { startedAt: 1000, pin: 0, opus: 'TQ==' });
    assert.ok(texts(ui).some(value => value.includes('private') && value.includes('codec')));
    ui.click('Open Journal'); ui.click('Copy Journal JSON');
    const payload = ui.render().find(node => node.props.label === 'Journal JSON').props.value;
    assert.ok(!payload.includes('opus')); assert.ok(!payload.includes('TQ=='));
    assert.equal(store.getItem(companion.memoKey), raw);
    ui.click('Clear memo'); assert.equal(store.getItem(companion.memoKey), undefined);
    assert.ok(!ui.render().some(node => node.props.label === 'Voice memo JSON'));
  }
});

test('different-session and pin memos are never revealed as the selected session memo and old controls cannot clear replacements', () => {
  const store = storage(); companion.saveClimb(store, smallActivity(1000)); companion.saveClimb(store, smallActivity(10000));
  store.setItem('crux.view', JSON.stringify({ selected: 1000, showMemo: true }));
  const ui = page(store);
  for (const memo of [{ startedAt: 10000, pin: 0, opus: 'TQ==' }, { startedAt: 1000, pin: 1, opus: 'TQ==' }]) {
    companion.saveMemo(store, memo);
    assert.ok(!ui.render().some(node => node.props.label === 'Voice memo' || node.props.label === 'Voice memo JSON'));
  }
  companion.saveMemo(store, { startedAt: 1000, pin: 0, opus: 'TQ==' });
  ui.click('Voice memo');
  const nodes = ui.render();
  const clear = nodes.find(node => node.props.label === 'Clear memo').props.onClick;
  const show = nodes.find(node => node.props.label === 'Voice memo').props.onClick;
  companion.saveMemo(store, { startedAt: 10000, pin: 0, opus: 'TWFu' });
  const replacement = store.getItem(companion.memoKey);
  clear(); show(); assert.equal(store.getItem(companion.memoKey), replacement);
  assert.ok(!ui.render().some(node => node.props.label === 'Voice memo JSON'));
  store.setItem('crux.view', JSON.stringify({ selected: 10000 }));
  assert.ok(!ui.render().some(node => node.props.label === 'Voice memo JSON'));
  ui.click('Voice memo'); assert.equal(JSON.parse(ui.render().find(node => node.props.label === 'Voice memo JSON').props.value).opus, 'TWFu');
});


test('session memo controls reject another selected entry tab and rendered revision', () => {
  for (const leave of ['entry', 'tab', 'render']) {
    const store = storage(); companion.saveClimb(store, smallActivity(1000));
    companion.saveMemo(store, { startedAt: 1000, pin: 0, opus: 'TQ==' });
    store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
    const ui = page(store), nodes = ui.render();
    const show = nodes.find(node => node.props.label === 'Voice memo').props.onClick;
    const clear = nodes.find(node => node.props.label === 'Clear memo').props.onClick;
    if (leave === 'entry') store.setItem('crux.view', JSON.stringify({ selected: 2000 }));
    if (leave === 'tab') store.setItem('crux.view', JSON.stringify({ selected: 1000, tab: 'Workout' }));
    if (leave === 'render') ui.render();
    const memo = store.getItem(companion.memoKey), view = store.getItem('crux.view');
    show(); clear();
    assert.equal(store.getItem(companion.memoKey), memo);
    assert.equal(store.getItem('crux.view'), view);
  }
});


test('same-tree rating input accepts complete decimal typing and still rejects external override changes', () => {
  for (const imported of [false, true]) {
    const store = storage();
    let startedAt;
    if (imported) {
      const row = importedActivity(undefined, false); startedAt = row.startedAt;
      companion.importActivities(store, { activities: [row] });
    } else {
      const climb = smallActivity(1000); climb.rpe = 4; startedAt = climb.startedAt;
      companion.saveClimb(store, climb);
    }
    store.setItem('crux.view', JSON.stringify({ selected: startedAt }));
    const ui = page(store);
    const input = ui.render().find(node => node.props.label === 'Effort (0–10)').props.onChange;
    input('1'); input('10');
    assert.equal(companion.readHistory(store)[0].effort, 10);
    input('7'); input('7.'); input('7.5');
    assert.equal(companion.readHistory(store)[0].effort, 7.5);
    input(''); input('0');
    assert.equal(companion.readHistory(store)[0].effort, 0);
    companion.setEffort(store, startedAt, 8.25);
    input('9');
    assert.equal(companion.readHistory(store)[0].effort, 8.25);
    assert.equal(store.getItem('crux.message'), 'Effort changed. Review the current rating.');
    ui.render(); input('6');
    assert.equal(companion.readHistory(store)[0].effort, 8.25);
  }
});

test('opened memo payload is tied to its exact slot contents for selected detail and Logbook home', () => {
  for (const selected of [false, true]) for (const change of ['audio', 'session', 'pin']) {
    const store = storage(); companion.saveClimb(store, smallActivity(1000));
    const original = { startedAt: 1000, pin: 0, opus: 'TQ==' };
    companion.saveMemo(store, original);
    store.setItem('crux.view', JSON.stringify(selected ? { selected: 1000 } : {}));
    const ui = page(store); ui.click('Voice memo');
    assert.equal(JSON.parse(ui.render().find(node => node.props.label === 'Voice memo JSON').props.value).opus, 'TQ==');
    const before = ui.render();
    const oldShow = before.find(node => node.props.label === 'Voice memo').props.onClick;
    const oldClear = before.find(node => node.props.label === 'Clear memo').props.onClick;
    const replacement = { ...original, ...(change === 'audio' ? { opus: 'TWFu' } : change === 'session' ? { startedAt: 2000 } : { pin: 1 }) };
    companion.saveMemo(store, replacement);
    assert.ok(!ui.render().some(node => node.props.label === 'Voice memo JSON'));
    oldShow(); oldClear();
    assert.deepEqual(companion.readMemo(store), replacement);
    assert.ok(!ui.render().some(node => node.props.label === 'Voice memo JSON'));
    assert.ok(!/opus|TQ==|TWFu/.test(store.getItem('crux.view')));
    if (selected && change !== 'audio') {
      companion.saveMemo(store, original);
      assert.ok(!ui.render().some(node => node.props.label === 'Voice memo JSON'));
    }
    ui.click('Voice memo');
    const expected = selected && change !== 'audio' ? original : replacement;
    assert.deepEqual(JSON.parse(ui.render().find(node => node.props.label === 'Voice memo JSON').props.value), expected);
  }
});


function zoneActivity(start, bounds = [90, 110, 130, 150, 170, 190], mode = 'Indoor') {
  const s = session.createSession(mode, start);
  session.finishSession(s, start + 600000);
  s.hrZones = { range: bounds, ms: [60000, 0, 0, 0, 0] }; s.hrCoverageMs = 120000;
  return s;
}
function zonesHistory(t, view = {}) {
  const now = new Date(2026, 11, 19, 12).getTime();
  t.mock.method(Date, 'now', () => now);
  const store = storage(), start = new Date(2026, 11, 18, 12).getTime();
  companion.saveClimb(store, zoneActivity(start));
  companion.saveClimb(store, zoneActivity(start + 900000, [100, 120, 140, 160, 180, 200]));
  companion.saveClimb(store, zoneActivity(start + 1800000, [80, 100, 120, 140, 160, 180], 'Outdoor'));
  companion.saveClimb(store, zoneActivity(start - 86400000));
  store.setItem('crux.view', JSON.stringify({ tab: 'Trends', mode: 'Indoor', period: 'all', ...view }));
  return { store, now };
}
const nativeButton = (ui, label) => ui.render().find(node => node.type === 'Button' && node.props.label === label).props.onClick;

test('HR zones stay collapsed and use full fresh history with the exact aggregate filters and clock only when open', t => {
  const { store, now } = zonesHistory(t, { dateRange: { from: '2026-12-18', to: '2026-12-18' } });
  const historyBefore = store.getItem(companion.historyKey), calls = { aggregate: [], zones: [] };
  const ui = page(store, null, null, {
    aggregate: (...args) => { calls.aggregate.push(args); return companion.aggregate(...args); },
    zoneDistribution: (...args) => { calls.zones.push(args); return companion.zoneDistribution(...args); },
  });
  assert.ok(!texts(ui).includes('HR zones')); assert.equal(calls.zones.length, 0);
  ui.click('Show HR zones');
  assert.ok(texts(ui).includes('HR zones')); assert.ok(calls.zones.length > 0);
  const args = calls.zones.at(-1), aggregated = calls.aggregate.at(-1);
  assert.equal(args[0].length, 4, 'unfiltered history goes to the measured-date allocator');
  assert.deepEqual(args, aggregated); assert.equal(args[3], now);
  assert.ok(texts(ui).includes('Measured 2 / 2 sessions'));
  ui.click('Hide HR zones'); const count = calls.zones.length; ui.render();
  assert.equal(calls.zones.length, count);
  assert.equal(store.getItem(companion.historyKey), historyBefore);
  const view = JSON.parse(store.getItem('crux.view'));
  assert.equal(view.zoneSet, -1); assert.equal(view.hrZonesOpen, false);
  assert.ok(!Object.hasOwn(view, 'zoneScope'));
});

test('zone set controls are bounded and stale handlers reject changed tab mode period range tools open group and selection', t => {
  const { store } = zonesHistory(t, { hrZonesOpen: true });
  const ui = page(store), original = store.getItem('crux.view');
  const old = nativeButton(ui, 'Next zone set');
  for (const changes of [{ tab: 'Watch' }, { mode: 'Outdoor' }, { period: 'week' },
    { dateRange: { from: '2026-12-18', to: '2026-12-18' } }, { periods: true }, { rollingTraining: true },
    { hrZonesOpen: false }, { zoneSet: 0 }, { selected: 123 }]) {
    const next = JSON.stringify({ ...JSON.parse(original), ...changes }); store.setItem('crux.view', next);
    old(); assert.equal(store.getItem('crux.view'), next, JSON.stringify(changes));
  }
  store.setItem('crux.view', original); ui.click('Next zone set');
  assert.equal(JSON.parse(store.getItem('crux.view')).zoneSet, 0);
  ui.click('Next zone set'); assert.equal(JSON.parse(store.getItem('crux.view')).zoneSet, 1);
  assert.ok(!ui.render().some(node => node.props.label === 'Next zone set'));
  ui.click('Previous zone set'); assert.equal(JSON.parse(store.getItem('crux.view')).zoneSet, 0);
  ui.click('All zone sets'); assert.equal(JSON.parse(store.getItem('crux.view')).zoneSet, -1);
});

test('changing mode or period and returning resets group selection without reviving old undefined or selected handlers', t => {
  const { store } = zonesHistory(t);
  for (const selectedGroup of [undefined, 0]) {
    for (const switcher of ['mode', 'period']) {
      store.setItem('crux.view', JSON.stringify({ tab: 'Trends', mode: 'Indoor', period: 'all', hrZonesOpen: true,
        ...(selectedGroup === undefined ? {} : { zoneSet: selectedGroup }) }));
      const ui = page(store), stale = nativeButton(ui, 'Next zone set');
      if (switcher === 'mode') { ui.click('Outdoor climbing'); ui.click('Indoor climbing'); }
      else {
        ui.click('This month');
        ui.render().filter(node => node.type === 'Button' && node.props.label === 'All').at(-1).props.onClick();
      }
      const current = store.getItem('crux.view');
      assert.equal(JSON.parse(current).zoneSet, -1); stale();
      assert.equal(store.getItem('crux.view'), current, switcher + ' with ' + selectedGroup);
      assert.ok(texts(ui).some(label => label.startsWith('All 2 zone sets')));
    }
  }
});

test('Apply Clear and Hide Show reset the zone set and guarded group actions cannot follow those transitions', t => {
  const { store } = zonesHistory(t, { hrZonesOpen: true });
  const ui = page(store);
  ui.click('Next zone set'); const first = nativeButton(ui, 'Next zone set');
  ui.input('From local date (YYYY-MM-DD, optional)', '2026-12-18');
  ui.input('To local date (YYYY-MM-DD, optional)', '2026-12-18');
  ui.click('Apply date range'); let saved = store.getItem('crux.view');
  assert.equal(JSON.parse(saved).zoneSet, -1); first(); assert.equal(store.getItem('crux.view'), saved);
  ui.click('Next zone set'); const second = nativeButton(ui, 'Next zone set');
  ui.click('Clear date range'); saved = store.getItem('crux.view'); second();
  assert.equal(store.getItem('crux.view'), saved); assert.equal(JSON.parse(saved).zoneSet, -1);
  ui.click('Next zone set'); const third = nativeButton(ui, 'Next zone set');
  ui.click('Hide HR zones'); ui.click('Show HR zones'); saved = store.getItem('crux.view'); third();
  assert.equal(store.getItem('crux.view'), saved); assert.equal(JSON.parse(saved).zoneSet, -1);
});

test('HR zones are available for all activity modes including all-below Hangboard measurements', t => {
  const now = new Date(2026, 11, 19, 12).getTime(); t.mock.method(Date, 'now', () => now);
  for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
    const store = storage(), climb = zoneActivity(now - 3600000, undefined, mode);
    climb.hrZones.ms = [0, 0, 0, 0, 0]; companion.saveClimb(store, climb);
    store.setItem('crux.view', JSON.stringify({ tab: 'Trends', mode, period: 'all' }));
    const ui = page(store); ui.click('Show HR zones');
    assert.ok(texts(ui).includes('Measured 1 / 1 session'), mode);
    assert.ok(texts(ui).includes('Below Z1 · 2m 0s'), mode);
    assert.ok(texts(ui).includes('100%'), mode);
  }
});


test('Review climb keeps real detector estimates separate from edited phone fall summaries', () => {
  const store = storage();
  const climb = session.createSession('Outdoor', 1000, { system: 'YDS' });
  session.startAttempt(climb, 2000, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  session.recordSample(climb, { at: 7000, fallM: 2.5 });
  session.finishAttempt(climb, 12000);
  session.finishSession(climb, 15000);
  companion.saveClimb(store, climb);
  const original = structuredClone(climb.attempts[0].fallEvents);
  store.setItem('crux.view', JSON.stringify({ selected: climb.startedAt }));
  const ui = page(store);
  ui.click('Review climb');
  assert.ok(texts(ui).includes('0:05 · 2.5 m'));
  ui.click('Close review');
  ui.click('Edit');
  ui.render().find(node => node.props.label === 'Lead falls').props.onChange('7');
  ui.render().find(node => node.props.label === 'Longest fall (m, blank if unknown)').props.onChange('9');
  ui.click('Done');
  ui.click('Review climb');
  assert.ok(texts(ui).includes('Falls 7 · longest fall 9 m'));
  assert.ok(texts(ui).includes('0:05 · 2.5 m'));
  const effective = companion.readHistory(store)[0].session;
  assert.deepEqual(effective.attempts[0].fallEvents, original);
  assert.deepEqual(JSON.parse(store.getItem(companion.historyKey))[0].session.attempts[0].fallEvents, original);
  assert.deepEqual(session.detectedFalls(effective, effective.attempts[0]), [{ at: 7000, metres: 2.5 }]);
});

test('climb sequence pages through effective grades and opens the absolute review without rewriting history', () => {
  const store = storage(), climb = groupedOutdoor();
  companion.saveClimb(store, climb);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const ui = page(store), saved = store.getItem(companion.historyKey);
  const rows = () => ui.render().filter(n => n.type === 'Button' && n.props.label.startsWith('#'));
  assert.equal(rows().length, 5);
  assert.match(rows()[1].props.label, /^#2 · YDS 5.11b.c · Redpoint/);
  const stale = rows()[0].props.onClick;
  ui.click('Later climbs');
  assert.equal(rows().length, 2);
  const sixth = rows()[0];
  stale();
  sixth.props.onClick();
  assert.deepEqual(JSON.parse(JSON.parse(store.getItem('crux.view')).reviewAttemptKey), [1000, 5, 12000, 13000]);
  assert.equal(store.getItem(companion.historyKey), saved);
});

test('legacy Outdoor history remains available under the Outdoor filter', () => {
  const store = storage(), climb = smallActivity(1000, 'Outdoor');
  climb.mountain = true;
  companion.saveClimb(store, climb);
  companion.saveClimb(store, smallActivity(30000, 'Outdoor'));
  const ui = page(store);
  const labels = () => ui.render().filter(n => n.type === 'Button').map(n => n.props.label);
  ui.click('Filters');
  assert.ok(!labels().includes('Mountain'));
  ui.click('Outdoor climbing');
  assert.ok(labels().some(t => t.includes(' · Outdoor climbing · ')));
  assert.ok(companion.readHistory(store).every(entry => entry.session.mode === 'Outdoor'));
});

test('phone activity review shows the sixth zone without double-counting the upper bucket', () => {
  const store = storage(), s = smallActivity(1000, 'Indoor');
  s.hrZoneSource = 'custom'; s.hrCoverageMs = 3000; s.zone6Ms = 2000;
  s.hrZones = { range: [90,110,130,150,170,185], ms: [0,0,0,0,3000] };
  companion.saveClimb(store, s);
  store.setItem('crux.view', JSON.stringify({ selected: 1000 }));
  const labels = texts(page(store));
  assert.ok(labels.includes('Zone 5 · ≥170 bpm · 0m 1s'));
  assert.ok(labels.includes('Zone 6 · ≥185 bpm · 0m 2s'));
});
