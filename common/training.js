import { validatePlan } from './workouts.js';
import { grades, systemsByDiscipline, gradeIndex } from './grades.js';

export const libraryKey = 'crux.library';
export const preferencesKey = 'crux.gradePreferences';
export const preferenceDisciplines = ['lead', 'top-rope', 'boulder', 'rock'];

function nameOf(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 40) throw new Error('Workout names must be 1–40 characters');
  return value.trim();
}

export function readLibrary(storage) {
  const saved = JSON.parse(storage.getItem(libraryKey) || '[]');
  if (!Array.isArray(saved) || saved.length > 100) throw new Error('Invalid workout library');
  const names = new Set();
  return saved.map(item => {
    const name = nameOf(item && item.name);
    if (names.has(name)) throw new Error('Duplicate workout name');
    names.add(name);
    return { name, plan: validatePlan(item.plan) };
  }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

export function readWorkout(storage, name) {
  const item = readLibrary(storage).find(value => value.name === nameOf(name));
  if (!item) throw new Error('Workout not found');
  return item.plan;
}

export function saveWorkout(storage, name, plan, overwrite = false) {
  name = nameOf(name);
  const validated = validatePlan(plan);
  const library = readLibrary(storage);
  const index = library.findIndex(value => value.name === name);
  if (index >= 0 && !overwrite) throw new Error('Name already exists. Use Overwrite named workout to replace it.');
  if (index < 0 && library.length >= 100) throw new Error('Library holds up to 100 workouts');
  if (index < 0) library.push({ name, plan: validated });
  else library[index] = { name, plan: validated };
  storage.setItem(libraryKey, JSON.stringify(library));
}

export function removeWorkout(storage, name) {
  name = nameOf(name);
  storage.setItem(libraryKey, JSON.stringify(readLibrary(storage).filter(item => item.name !== name)));
}

function preference(discipline, value) {
  if (!preferenceDisciplines.includes(discipline) || !value || !systemsByDiscipline[discipline].includes(value.system) || gradeIndex(value.system, value.grade) < 0) throw new Error('Choose a valid preferred scale and onsight grade');
  return { system: value.system, grade: value.grade };
}

export function readPreferences(storage) {
  const saved = JSON.parse(storage.getItem(preferencesKey) || '{}');
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid grade preferences');
  const result = {};
  Object.keys(saved).forEach(discipline => { result[discipline] = preference(discipline, saved[discipline]); });
  return result;
}

export function setPreference(storage, discipline, value) {
  if (!preferenceDisciplines.includes(discipline)) throw new Error('Invalid discipline');
  const preferences = readPreferences(storage);
  if (value === null) delete preferences[discipline];
  else preferences[discipline] = preference(discipline, value);
  storage.setItem(preferencesKey, JSON.stringify(preferences));
}

export function newExercise(storage, discipline = 'lead') {
  if (!['lead', 'top-rope', 'boulder'].includes(discipline)) throw new Error('Invalid workout discipline');
  const system = systemsByDiscipline[discipline][0];
  const selected = readPreferences(storage)[discipline] || { system, grade: grades[system][0] };
  return { discipline, ...selected, reps: 5, restSeconds: 120, climbSeconds: 0, offset: 0 };
}
