import test from 'node:test';
import assert from 'node:assert/strict';
import { grades, gradeIndex, systemsByDiscipline } from '../common/grades.js';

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
