import test from 'node:test';
import assert from 'node:assert/strict';
import { grades, gradeIndex, systemsByDiscipline, outdoorGrades, gradeRank } from '../common/grades.js';

test('grade ladders use the expected ordering and common endpoints', () => {
  assert.deepEqual(grades.YDS.slice(10, 14), ['5.10a', '5.10b', '5.10c', '5.10d']);
  assert.equal(gradeIndex('YDS', '5.11a'), 14);
  assert.equal(gradeIndex('YDS', '5.15d'), grades.YDS.length - 1);
  assert.deepEqual(grades.Font.slice(0, 7), ['3', '4', '4+', '5', '5+', '6A', '6A+']);
  assert.equal(grades.Font.at(-1), '9A');
  assert.ok(grades.UIAA.includes('VI+'));
  assert.ok(grades.UIAA.includes('V-'));
  assert.ok(grades.UIAA.includes('V+'));
  assert.deepEqual(systemsByDiscipline.boulder, ['V', 'Font', 'UIAA', 'Ewbank']);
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
  for (const system of Object.keys(grades).filter(system => system !== 'YDS')) assert.equal(outdoorGrades[system], grades[system]);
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
