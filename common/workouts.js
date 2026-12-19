import { grades, boulderGrades, systemsByDiscipline, gradeIndex } from './grades.js';

function integer(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${label} must be ${min}–${max}`);
  return value;
}
function category(value, result) {
  if (value === undefined) return;
  if (!['Warm up', 'Training', 'Cool down'].includes(value)) throw new Error('Invalid exercise category');
  result.category = value;
}

function exercise(value, extended) {
  if (!value || !['lead', 'top-rope', 'boulder'].includes(value.discipline) ||
      !systemsByDiscipline[value.discipline].includes(value.system) || gradeIndex(value.system, value.grade, value.discipline) < 0) throw new Error('Choose a valid discipline, scale and grade');
  const result = { discipline: value.discipline, system: value.system, grade: value.grade,
    reps: extended && value.open === true ? 1 : integer(value.reps, 1, 99, 'Repetitions'), restSeconds: integer(value.restSeconds, 0, 900, 'Rest seconds') };
  if (extended) {
    result.climbSeconds = value.open === true ? 0 : integer(value.climbSeconds === undefined ? 0 : value.climbSeconds, 0, 3600, 'Climb seconds');
    result.offset = integer(value.offset === undefined ? 0 : value.offset, -10, 10, 'Grade offset');
    category(value.category, result);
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

function hangboardExercise(value) {
  const allowed = ['discipline', 'name', 'climbSeconds', 'restSeconds', 'reps', 'category'];
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
      Object.keys(value).some(key => !allowed.includes(key)) || value.discipline !== 'hangboard') {
    throw new Error('Hangboard exercises only accept timed hang fields');
  }
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (!name || name.length > 24 || /[\x00-\x1F\x7F]/.test(name)) throw new Error('Hold name must be 1–24 printable characters');
  const result = { discipline: 'hangboard', name,
    climbSeconds: integer(value.climbSeconds, 1, 3600, 'Hang seconds'),
    restSeconds: integer(value.restSeconds, 0, 900, 'Rest seconds'),
    reps: integer(value.reps, 1, 99, 'Repetitions') };
  category(value.category, result);
  return result;
}

function validateSets(plan, exerciseCount) {
  if (plan.sets === undefined) return undefined;
  if (!Array.isArray(plan.sets) || plan.sets.length > 4) throw new Error('Choose up to 4 non-overlapping sets');
  const sets = [];
  let previousEnd = 0;
  for (const set of plan.sets) {
    if (!set || typeof set !== 'object' ||
      (Object.getPrototypeOf(set) !== Object.prototype && Object.getPrototypeOf(set) !== null) ||
      Object.keys(set).some(key => !['start', 'end', 'repeats'].includes(key))) throw new Error('Each set needs start, end and repeats');
    const start = integer(set.start, 1, exerciseCount - 1, 'Set start');
    const end = integer(set.end, start + 1, exerciseCount, 'Set end');
    const repeats = integer(set.repeats, 2, 10, 'Set repeats');
    if (start <= previousEnd) throw new Error('Sets must be ascending and non-overlapping');
    sets.push({ start, end, repeats });
    previousEnd = end;
  }
  return sets.length ? sets : undefined;
}

function visitTargets(exercises, sets, visit) {
  for (let index = 0; index < exercises.length; index += 1) {
    const set = sets && sets.find(value => value.start === index + 1);
    if (!set) { visit(exercises[index]); continue; }
    for (let run = 0; run < set.repeats; run += 1) {
      for (let current = set.start - 1; current < set.end; current += 1) visit(exercises[current]);
    }
    index = set.end - 1;
  }
}

function hangCount(plan) {
  let perRound = 0;
  visitTargets(plan.exercises, plan.sets, step => { perRound += step.reps; });
  return perRound * plan.rounds;
}

export function validatePlan(plan) {
  if (!plan || !Object.prototype.hasOwnProperty.call(plan, 'exercises')) {
    if (plan && plan.sets !== undefined && (!Array.isArray(plan.sets) || plan.sets.length)) throw new Error('Sets require a plan with exercises');
    return exercise(plan, false);
  }
  if (!Array.isArray(plan.exercises) || plan.exercises.length < 1 || plan.exercises.length > 8) throw new Error('Choose 1–8 exercises');
  for (let index = 0; index < plan.exercises.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(plan.exercises, index)) throw new Error('Exercise list cannot be sparse');
  }
  const hangboard = plan.exercises.some(value => value && value.discipline === 'hangboard');
  const result = { exercises: plan.exercises.map(value => hangboard ? hangboardExercise(value) : exercise(value, true)),
    rounds: integer(plan.rounds === undefined ? 1 : plan.rounds, 1, 10, 'Rounds') };
  if (plan.description !== undefined) {
    if (typeof plan.description !== 'string' || /[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]/.test(plan.description) || plan.description.trim().length > 240) {
      throw new Error('Description must be printable multiline text up to 240 characters');
    }
    const description = plan.description.trim();
    if (description) result.description = description;
  }
  const sets = validateSets(plan, result.exercises.length);
  if (sets) result.sets = sets;
  if (hangboard && hangCount(result) > 500) throw new Error('Hangboard plans are limited to 500 holds');
  return result;
}

export function targets(plan) {
  const validated = validatePlan(plan);
  const exercises = validated.exercises || [{ ...validated, climbSeconds: 0, offset: 0 }];
  const hangboard = exercises[0].discipline === 'hangboard';
  const resolved = hangboard ? exercises : exercises.map(value => {
    // Existing reference labels retain their original offset steps.
    const ladder = value.discipline === 'boulder' && gradeIndex(value.system, value.grade) < 0
      ? boulderGrades[value.system] : grades[value.system];
    const index = Math.max(0, Math.min(ladder.length - 1, ladder.indexOf(value.grade) + value.offset));
    return { ...value, grade: ladder[index] };
  });
  if (!validated.sets) return resolved;
  // Playback treats targets as read-only, so repeats share resolved objects.
  const expanded = [];
  visitTargets(resolved, validated.sets, value => expanded.push(value));
  return expanded;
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
