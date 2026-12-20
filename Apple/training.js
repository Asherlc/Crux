import { validatePlan, targets } from '../common/workouts.js';
import { hangProgress } from '../common/hangboard.js';
import { planProgress, movePlan } from '../common/watch.js';
import { saveWorkout, removeWorkout, parseLibrary } from '../common/training.js';
import { memory } from './storage.js';
import { createSession } from '../common/session.js';
import { readCalendar, schedulePlan, clearScheduledPlan } from '../common/companion.js';
import { readPrograms, saveProgram, removeProgram, startProgram, readActive, leaveProgram, scheduledDay } from '../common/programs.js';
import { validateProgram, shiftDay } from '../common/program.js';

export function trainingPlan(json) { return JSON.stringify(validatePlan(JSON.parse(json))); }
export function trainingProgress(json, now) {
  const session = JSON.parse(json);
  return JSON.stringify(session.mode === 'Hangboard' ? hangProgress(session, Number(now)) : planProgress(session, Number(now)));
}
export function trainingStart(json, now) {
  const plan = validatePlan(JSON.parse(json));
  const first = targets(plan)[0];
  const hangboard = first.discipline === 'hangboard';
  const session = createSession(hangboard ? 'Hangboard' : 'Indoor', Number(now), { system: first.system || 'YDS' });
  session.plan = plan;
  session.planStartedAt = Number(now);
  session.planManual = false;
  if (hangboard) session.discipline = 'hangboard';
  else Object.assign(session, { discipline: first.discipline, grade: first.grade });
  return JSON.stringify(session);
}
export function trainingMove(json, now, action) {
  const session = JSON.parse(json);
  const moved = movePlan(session, Number(now), action);
  return JSON.stringify({ moved, session: JSON.stringify(session) });
}
export function trainingLibrary(json) { return JSON.stringify(parseLibrary(json)); }
export function trainingCalendar(json) { return JSON.stringify(readCalendar({ getItem: () => json || '{}' })); }
export function scheduleTraining(calendarJSON, date, planJSON) {
  const storage = memory(calendarJSON || '{}');
  if (Object.prototype.hasOwnProperty.call(readCalendar(storage), date)) throw new Error('This date already has a workout. Remove it first.');
  schedulePlan(storage, [date], JSON.parse(planJSON));
  return storage.value;
}
export function clearTrainingSchedule(calendarJSON, date) {
  const storage = memory(calendarJSON || '{}');
  clearScheduledPlan(storage, date);
  return storage.value;
}

export function editLibrary(raw, name, plan, replace = 'false') {
  const storage = memory(raw);
  if (plan) saveWorkout(storage, name, JSON.parse(plan), replace === 'true');
  else removeWorkout(storage, name);
  return trainingLibrary(storage.value);
}

export function validateTrainingProgram(json) { return JSON.stringify(validateProgram(JSON.parse(json))); }
export function trainingPrograms(json) { return JSON.stringify(readPrograms(memory(json))); }
export function saveTrainingProgram(raw, programJSON, replace) {
  const storage = memory(raw);
  saveProgram(storage, JSON.parse(programJSON), replace === 'true');
  return storage.value;
}
export function removeTrainingProgram(raw, name) {
  const storage = memory(raw);
  removeProgram(storage, name);
  return storage.value;
}
export function activeTrainingProgram(json) { return JSON.stringify(readActive(memory(json || 'null'))); }
export function startTrainingProgram(activeJSON, programJSON, date, replace) {
  const storage = memory(activeJSON || 'null');
  startProgram(storage, JSON.parse(programJSON), date, replace === 'true');
  return storage.value;
}
export function stopTrainingProgram(activeJSON) {
  const storage = memory(activeJSON || 'null');
  leaveProgram(storage);
  return storage.value || 'null';
}
export function scheduledProgramDay(activeJSON, calendarJSON, date) {
  const active = readActive(memory(activeJSON || 'null'));
  const calendar = readCalendar(memory(calendarJSON || '{}'));
  return JSON.stringify(scheduledDay(active, calendar, date));
}
export function trainingProgramDate(start, offset) { return shiftDay(start, Number(offset)); }
