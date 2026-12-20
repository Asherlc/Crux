import { validatePlan, targets } from '../common/workouts.js';
import { hangProgress } from '../common/hangboard.js';
import { planProgress, movePlan } from '../common/watch.js';
import { saveWorkout, removeWorkout, parseLibrary } from '../common/training.js';
import { memory } from './storage.js';
import { createSession } from '../common/session.js';
import { readCalendar, schedulePlan, clearScheduledPlan } from '../common/companion.js';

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

export function editLibrary(raw, name, plan) {
  const storage = memory(raw);
  if (plan) saveWorkout(storage, name, JSON.parse(plan));
  else removeWorkout(storage, name);
  return trainingLibrary(storage.value);
}
