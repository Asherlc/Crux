import test from 'node:test';
import assert from 'node:assert/strict';
import { grades, gradeIndex, systemsByDiscipline, outdoorGrades, boulderGrades, gradeRank } from '../common/grades.js';

test('grade ladders use the expected ordering and common endpoints', () => {
  assert.deepEqual(grades.YDS.slice(10, 14), ['5.10a', '5.10b', '5.10c', '5.10d']);
  assert.equal(gradeIndex('YDS', '5.11a'), 14);
  assert.equal(gradeIndex('YDS', '5.15d'), grades.YDS.length - 1);
  assert.deepEqual(grades.Font.slice(0, 7), ['3', '4', '4+', '5', '5+', '6A', '6A+']);
  assert.equal(grades.Font.at(-1), '9A');
  assert.ok(grades.UIAA.includes('VI+'));
  assert.ok(grades.UIAA.includes('V-'));
  assert.ok(grades.UIAA.includes('V+'));
  assert.deepEqual(systemsByDiscipline.boulder, ['V', 'Font', 'UIAA', 'Ewbank', 'Australian']);
  assert.ok(grades.UIAA.includes('VII-'));
  assert.equal(grades.UIAA.at(-1), 'XII');
  assert.equal(grades.Ewbank.length, 39);
  assert.equal(grades.Ewbank.at(-1), '39');
  assert.ok(systemsByDiscipline.boulder.includes('Ewbank'));
  assert.ok(systemsByDiscipline.lead.includes('YDS'));
  assert.ok(systemsByDiscipline['top-rope'].includes('French'));
});


import { validatePlan, targets } from '../common/workouts.js';
import { setPreference } from '../common/training.js';

test('outdoor YDS preserves broad split and plus-minus labels in display order', () => {
  const expected = [];
  for (let n = 0; n <= 9; n += 1) for (const suffix of ['-', '', '+']) expected.push('5.' + n + suffix);
  for (let n = 10; n <= 15; n += 1) for (const suffix of ['a', '-', 'a/b', 'b', '', 'b/c', 'c', 'c/d', '+', 'd']) expected.push('5.' + n + suffix);
  assert.deepEqual(outdoorGrades.YDS, expected);
  for (const grade of ['5.11b/c', '5.12b/c', '5.9+', '5.8-', '5.10+', '5.12']) {
    assert.equal(outdoorGrades.YDS[gradeRank('YDS', grade)], grade);
    assert.equal(gradeIndex('YDS', grade), -1);
  }
  assert.equal(new Set(outdoorGrades.YDS).size, outdoorGrades.YDS.length);
  for (const grade of ['5.16a', '5.10a/c', '5.12++', '5.8b', '5.9−', 'fake']) assert.equal(gradeRank('YDS', grade), -1);
  assert.equal(gradeRank('missing', '5.9'), -1);
  for (const system of Object.keys(grades).filter(system => !['YDS', 'Australian'].includes(system))) assert.equal(outdoorGrades[system], grades[system]);
});

test('canonical YDS workout ladders offsets and preferences remain unchanged', () => {
  const canonical = Array.from({ length: 10 }, (_, i) => '5.' + i);
  for (let n = 10; n <= 15; n += 1) for (const suffix of ['a', 'b', 'c', 'd']) canonical.push('5.' + n + suffix);
  assert.deepEqual(grades.YDS, canonical);
  canonical.forEach((grade, i) => assert.equal(gradeIndex('YDS', grade), i));
  const exercise = { discipline: 'lead', system: 'YDS', grade: '5.10b', reps: 2, restSeconds: 30, offset: 1 };
  assert.equal(targets({ exercises: [exercise] })[0].grade, '5.10c');
  assert.equal(targets({ exercises: [{ ...exercise, grade: '5.9' }] })[0].grade, '5.10a');
  for (const grade of ['5.11b/c', '5.12b/c', '5.9+', '5.8-', '5.10+', '5.12']) {
    assert.throws(() => validatePlan({ ...exercise, grade }));
    assert.throws(() => validatePlan({ exercises: [{ ...exercise, grade }] }));
    assert.throws(() => setPreference({ getItem: () => null }, 'rock', { system: 'YDS', grade }));
  }
});


import { readFileSync } from 'node:fs';
import { newExercise, readPreferences, saveWorkout, readWorkout } from '../common/training.js';
import { usableRoute } from '../common/watch-gps.js';
import { validOutdoorPitch, routeCatalog } from '../common/outdoor.js';
import { validateArea } from '../common/areas.js';
import { aggregate, editAttempt, attemptKey, readHistory, saveClimb, routeHardest } from '../common/companion.js';
import { createSession, startAttempt, finishAttempt, finishSession } from '../common/session.js';
import { difficultyRows, analyze } from '../common/analytics.js';

const gradeStore = () => {
  const values = new Map();
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
};
const gradeExercise = (system, grade, discipline = 'boulder', offset = 0) =>
  ({ discipline, system, grade, reps: 1, restSeconds: 0, offset });

test('boulder extensions preserve original ladders and keep Australian distinct with safe lookups', () => {
  assert.deepEqual(grades.Australian, ['12/14', ...Array.from({ length: 21 }, (_, i) => String(i + 16))]);
  assert.notEqual(grades.Australian, grades.Ewbank);
  assert.equal('Australian' in outdoorGrades, false);
  assert.equal(grades.UIAA.includes('IV/V'), false); assert.equal(grades.UIAA.includes('XII-'), false);
  assert.equal(grades.Ewbank.includes('12/14'), false);
  assert.deepEqual(boulderGrades.UIAA.filter(grade => !['IV/V', 'XII-'].includes(grade)), grades.UIAA);
  assert.deepEqual(boulderGrades.Ewbank.filter(grade => grade !== '12/14'), grades.Ewbank);
  for (const [system, grade, before, after] of [['UIAA', 'IV/V', 'IV+', 'V-'], ['UIAA', 'XII-', 'XI+', 'XII'], ['Ewbank', '12/14', '12', '13']]) {
    const index = gradeIndex(system, grade, 'boulder');
    assert.equal(boulderGrades[system][index], grade);
    assert.equal(boulderGrades[system][index - 1], before); assert.equal(boulderGrades[system][index + 1], after);
    assert.equal(gradeIndex(system, grade), -1);
    assert.ok(gradeRank(system, before) < gradeRank(system, grade)); assert.ok(gradeRank(system, grade) < gradeRank(system, after));
    for (const discipline of ['lead', 'top-rope', 'rock', 'alpine']) {
      assert.equal(gradeIndex(system, grade, discipline), -1); assert.equal(gradeRank(system, grade, discipline), -1);
    }
  }
  assert.equal(gradeIndex('Australian', '16'), -1);
  assert.equal(gradeIndex('Australian', '16', 'boulder'), 1);
  for (const system of ['missing', 'constructor', '__proto__', 'toString']) {
    assert.equal(gradeIndex(system, '16', 'boulder'), -1); assert.equal(gradeRank(system, '16'), -1);
  }
});

test('workout offsets retain every original ladder step and resolve only new references on boulder ladders', () => {
  for (const system of ['V', 'Font', 'UIAA', 'Ewbank']) {
    for (const grade of grades[system]) for (const offset of [-1, 0, 1]) {
      const index = grades[system].indexOf(grade), expected = grades[system][Math.max(0, Math.min(grades[system].length - 1, index + offset))];
      assert.equal(targets({ exercises: [gradeExercise(system, grade, 'boulder', offset)] })[0].grade, expected);
    }
  }
  for (const [system, grade, offset, expected] of [['UIAA', 'IV/V', 1, 'V-'], ['UIAA', 'IV/V', -1, 'IV+'],
    ['UIAA', 'XII-', 1, 'XII'], ['Ewbank', '12/14', 1, '13'], ['Ewbank', '12/14', -1, '12'],
    ['Australian', '12/14', 1, '16'], ['Australian', '36', 10, '36']]) {
    const plan = { exercises: [gradeExercise(system, grade, 'boulder', offset)], rounds: 2 };
    assert.equal(targets(plan)[0].grade, expected);
    const store = gradeStore(); saveWorkout(store, 'Example', plan);
    assert.deepEqual(readWorkout(store, 'Example'), validatePlan(plan));
    for (const discipline of ['lead', 'top-rope']) assert.throws(() => validatePlan({ exercises: [gradeExercise(system, grade, discipline)] }));
  }
  for (const system of ['YDS', 'French', 'UK Trad']) for (const grade of grades[system]) {
    assert.doesNotThrow(() => validatePlan(gradeExercise(system, grade, 'lead')));
  }
});

test('boulder preferences presets and watch preference sync preserve extended labels only for boulder', async () => {
  const store = gradeStore();
  for (const [system, grade] of [['UIAA', 'IV/V'], ['UIAA', 'XII-'], ['Ewbank', '12/14'], ['Australian', '16']]) {
    setPreference(store, 'boulder', { system, grade });
    assert.deepEqual(readPreferences(store).boulder, { system, grade });
    assert.deepEqual(newExercise(store, 'boulder'), { discipline: 'boulder', system, grade, reps: 5, restSeconds: 120, climbSeconds: 0, offset: 0 });
    for (const discipline of ['lead', 'top-rope', 'rock']) assert.throws(() => setPreference(store, discipline, { system, grade }));
  }
  const source = readFileSync(new URL('../common/library-view.js', import.meta.url), 'utf8');
  const views = new Function('storage', 'validatePlan', 'validPlan', 'systemsByDiscipline', 'gradeIndex',
    source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn libraryViews;')(
      store, validatePlan, () => true, systemsByDiscipline, gradeIndex);
  const page = { ...views, alive: true, setup: { mode: 'Boulder', discipline: 'boulder' }, render() {},
    request: async () => ({ preferences: { boulder: { system: 'Australian', grade: '16' }, rock: { system: 'UIAA', grade: 'IV/V' } } }) };
  await page.loadGrades();
  assert.equal(page.setup.system, 'Australian'); assert.equal(page.setup.grade, '16');
  assert.deepEqual(page.preferredGrade('boulder'), { system: 'Australian', grade: '16' });
  assert.equal(page.preferredGrade('rock'), null);
});

test('phone boulder edits accept new labels while rope and Outdoor route packs reject them', () => {
  for (const [system, grade, initial] of [['UIAA', 'IV/V', 'IV+'], ['UIAA', 'XII-', 'XI+'], ['Ewbank', '12/14', '12'], ['Australian', '16', '12/14']]) {
    const store = gradeStore(), s = createSession('Boulder', 0, { discipline: 'boulder', system });
    startAttempt(s, 1000, { system, grade: initial }); finishAttempt(s, 2000, { style: 'Flash' }); finishSession(s, 3000);
    saveClimb(store, s); editAttempt(store, 0, attemptKey(s, 0), { grade });
    assert.equal(readHistory(store)[0].session.attempts[0].grade, grade);
    const pitch = { discipline: 'rock', system, grade };
    assert.equal(validOutdoorPitch(pitch), false);
    const route = { name: 'No boulder extras', point: { lat: 40, lon: -120 }, pitches: [pitch] };
    assert.equal(usableRoute(route), false);
    assert.throws(() => validateArea({ name: 'Map', routes: [route], approach: [], lines: [] }));
    for (const [mode, discipline] of [['Indoor', 'lead'], ['Outdoor', 'rock']]) {
      const rope = createSession(mode, 0, { discipline, system });
      startAttempt(rope, 1000, { discipline, system, grade: initial }); finishAttempt(rope, 2000); finishSession(rope, 3000);
      const other = gradeStore(); saveClimb(other, rope);
      assert.throws(() => editAttempt(other, 0, attemptKey(rope, 0), { grade }));
    }
    const outdoor = { ...s, mode: 'Outdoor', attempts: [{ ...s.attempts[0], ...pitch, point: route.point, routeName: 'Reject' }] };
    assert.deepEqual(routeCatalog([{ session: outdoor }]), []);
    assert.deepEqual(routeHardest(outdoor, 1), {});
  }
});

test('analytics compare expanded grades without conversion and keep Outdoor rank and levels aligned', () => {
  const make = (system, grade, discipline, index) => ({ system, grade, discipline, startedAt: index * 1000,
    finishedAt: index * 1000 + 500, duration: 500, style: 'Redpoint' });
  const attempts = [make('UIAA', 'IV+', 'rock', 1), make('UIAA', 'IV/V', 'boulder', 2), make('UIAA', 'V-', 'rock', 3),
    make('Ewbank', '12', 'rock', 4), make('Ewbank', '12/14', 'boulder', 5), make('Ewbank', '13', 'rock', 6),
    make('Australian', '12/14', 'boulder', 7), make('Australian', '16', 'boulder', 8)];
  const session = { mode: 'Outdoor', startedAt: 0, finishedAt: 10000, attempts };
  const stats = analyze([{ session }]);
  assert.deepEqual(stats.progression.UIAA.map(row => row.grade), ['IV+', 'IV/V', 'V-']);
  assert.deepEqual(stats.progression.Ewbank.map(row => row.grade), ['12', '12/14', '13']);
  assert.deepEqual(stats.progression.Australian.map(row => row.grade), ['12/14', '16']);
  assert.deepEqual(aggregate([{ session }]).hardest, { UIAA: 'V-', Ewbank: '13', Australian: '16' });
  const rows = difficultyRows(session);
  for (let i = 0; i < attempts.length; i++) {
    const a = attempts[i], ladder = a.discipline === 'boulder' ? boulderGrades[a.system] : outdoorGrades[a.system];
    assert.equal(rows[i].rank, ladder.indexOf(a.grade)); assert.equal(rows[i].levels, ladder.length);
  }
  assert.equal(gradeRank('UIAA', 'XII', 'rock'), grades.UIAA.indexOf('XII'));
  assert.equal(gradeRank('Ewbank', '39', 'rock'), grades.Ewbank.indexOf('39'));
});

test('legacy profiles without discipline keep canonical Outdoor UIAA rank and level counts', () => {
  const rows = difficultyRows({ startedAt: 0, finishedAt: 1000,
    attempts: [{ system: 'UIAA', grade: 'XII', startedAt: 0, finishedAt: 1000 }] });
  assert.equal(rows[0].rank, outdoorGrades.UIAA.indexOf('XII'));
  assert.equal(rows[0].levels, outdoorGrades.UIAA.length);
});

test('unknown inherited system names never supply chart ranks or levels', () => {
  for (const system of ['constructor', '__proto__', 'missing']) {
    const [row] = difficultyRows({ attempts: [{ discipline: 'boulder', system, grade: '16' }] });
    assert.equal(row.rank, -1); assert.equal(row.levels, 0);
  }
});
