const yds = ['5.0', '5.1', '5.2', '5.3', '5.4', '5.5', '5.6', '5.7', '5.8', '5.9'];
for (let number = 10; number <= 15; number += 1) {
  for (const letter of ['a', 'b', 'c', 'd']) yds.push(`5.${number}${letter}`);
}

const french = ['1', '2', '3', '4', '5a', '5b', '5c', '6a', '6a+', '6b', '6b+', '6c', '6c+', '7a', '7a+', '7b', '7b+', '7c', '7c+', '8a', '8a+', '8b', '8b+', '8c', '8c+', '9a', '9a+', '9b', '9b+', '9c'];
const boulderFrench = ['3', '4', '4+', '5', '5+', '6A', '6A+', '6B', '6B+', '6C', '6C+', '7A', '7A+', '7B', '7B+', '7C', '7C+', '8A', '8A+', '8B', '8B+', '8C', '8C+', '9A'];
const vScale = Array.from({ length: 18 }, (_, index) => `V${index}`);
const uiaa = ['I', 'II', 'III', 'IV-', 'IV', 'IV+', 'V-', 'V', 'V+', 'VI-', 'VI', 'VI+', 'VII-', 'VII', 'VII+', 'VIII-', 'VIII', 'VIII+', 'IX-', 'IX', 'IX+', 'X-', 'X', 'X+', 'XI-', 'XI', 'XI+', 'XII'];
const ewbank = Array.from({ length: 39 }, (_, index) => String(index + 1));

export const grades = {
  YDS: yds,
  French: french,
  V: vScale,
  Font: boulderFrench,
  UIAA: uiaa,
  Ewbank: ewbank,
  'UK Trad': ['M', 'D', 'VD', 'HVD', 'S', 'HS', 'VS', 'HVS', 'E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8', 'E9', 'E10'],
  Aid: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
  Ice: ['WI1', 'WI2', 'WI3', 'WI4', 'WI5', 'WI6', 'WI7'],
  Mixed: Array.from({ length: 13 }, (_, index) => `M${index + 1}`),
  Alpine: ['F', 'PD', 'AD', 'D', 'TD', 'ED']
};

export const systemsByDiscipline = {
  'lead': ['YDS', 'French', 'UIAA', 'Ewbank', 'UK Trad'],
  'top-rope': ['YDS', 'French', 'UIAA', 'Ewbank', 'UK Trad'],
  boulder: ['V', 'Font', 'UIAA', 'Ewbank', 'Australian'],
  rock: ['YDS', 'French', 'UIAA', 'Ewbank', 'UK Trad'],
  ice: ['Ice'],
  mixed: ['Mixed'],
  alpine: ['Alpine', 'UIAA'],
  aid: ['Aid']
};

export function gradeIndex(system, grade, discipline) {
  if (system === 'Australian' && discipline !== 'boulder') return -1;
  const ladder = (discipline === 'boulder' ? boulderGrades : grades)[system];
  return Array.isArray(ladder) ? ladder.indexOf(grade) : -1;
}


// Preserve outdoor labels as reported. This display order is not a conversion
// between broad, split and letter grades. Canonical workout ladders stay above.
const expandedYds = [];
for (let number = 0; number <= 9; number += 1) {
  for (const suffix of ['-', '', '+']) expandedYds.push(`5.${number}${suffix}`);
}
for (let number = 10; number <= 15; number += 1) {
  for (const suffix of ['a', '-', 'a/b', 'b', '', 'b/c', 'c', 'c/d', '+', 'd']) expandedYds.push(`5.${number}${suffix}`);
}
export const outdoorGrades = { ...grades, YDS: expandedYds };

// Keep the outdoor snapshot and all existing workout ladders unchanged.
grades.Australian = ['12/14', ...Array.from({ length: 21 }, (_, index) => String(index + 16))];
export const boulderGrades = { ...grades,
  UIAA: uiaa.flatMap(grade => grade === 'V-' ? ['IV/V', grade] : grade === 'XII' ? ['XII-', grade] : [grade]),
  Ewbank: ewbank.flatMap(grade => grade === '13' ? ['12/14', grade] : [grade]) };

export function gradeRank(system, grade, discipline) {
  const ladder = discipline === 'boulder' || (!discipline && system !== 'YDS')
    ? boulderGrades[system] : outdoorGrades[system];
  return Array.isArray(ladder) ? ladder.indexOf(grade) : -1;
}
