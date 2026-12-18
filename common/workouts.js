import { grades, systemsByDiscipline, gradeIndex } from './grades.js';

function integer(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${label} must be ${min}–${max}`);
  return value;
}

function exercise(value, extended) {
  if (!value || !['lead', 'top-rope', 'boulder'].includes(value.discipline) ||
      !systemsByDiscipline[value.discipline].includes(value.system) || gradeIndex(value.system, value.grade) < 0) throw new Error('Choose a valid discipline, scale and grade');
  const result = { discipline: value.discipline, system: value.system, grade: value.grade,
    reps: extended && value.open === true ? 1 : integer(value.reps, 1, 99, 'Repetitions'), restSeconds: integer(value.restSeconds, 0, 900, 'Rest seconds') };
  if (extended) {
    result.climbSeconds = value.open === true ? 0 : integer(value.climbSeconds === undefined ? 0 : value.climbSeconds, 0, 3600, 'Climb seconds');
    result.offset = integer(value.offset === undefined ? 0 : value.offset, -10, 10, 'Grade offset');
    if (value.category !== undefined) {
      if (!['Warm up', 'Training', 'Cool down'].includes(value.category)) throw new Error('Invalid exercise category');
      result.category = value.category;
    }
    for (const flag of ['anyGrade', 'open']) {
      if (value[flag] !== undefined) {
        if (typeof value[flag] !== 'boolean') throw new Error(`Invalid ${flag} flag`);
        result[flag] = value[flag];
      }
    }
    if (value.open === true) result.anyGrade = true;
  }
  return result;
}

export function validatePlan(plan) {
  if (!plan || !Object.prototype.hasOwnProperty.call(plan, 'exercises')) return exercise(plan, false);
  if (!Array.isArray(plan.exercises) || plan.exercises.length < 1 || plan.exercises.length > 8) throw new Error('Choose 1–8 exercises');
  return { exercises: plan.exercises.map(value => exercise(value, true)), rounds: integer(plan.rounds === undefined ? 1 : plan.rounds, 1, 10, 'Rounds') };
}

export function targets(plan) {
  const validated = validatePlan(plan);
  const exercises = validated.exercises || [{ ...validated, climbSeconds: 0, offset: 0 }];
  return exercises.map(value => {
    const ladder = grades[value.system];
    const index = Math.max(0, Math.min(ladder.length - 1, gradeIndex(value.system, value.grade) + value.offset));
    return { ...value, grade: ladder[index] };
  });
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(12, 0, 0, 0);
  return year >= 1 && date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function localDate(now = Date.now()) {
  const date = new Date(now);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
