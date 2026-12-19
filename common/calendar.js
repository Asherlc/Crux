import { shiftDay, dayIndex } from './program.js';
import { scheduledDay } from './programs.js';
import { validatePlan, targets, localDate } from './workouts.js';
import { planProgress, validPlan } from './watch.js';
import { hangProgress } from './hangboard.js';

function planShape(plan) {
  const { description, ...shape } = validatePlan(plan);
  return JSON.stringify(shape);
}

function bestCompletion(history, date, plan) {
  const key = planShape(plan);
  let best = null;
  for (const entry of history) {
    const session = entry && entry.session;
    if (!session || session.phase !== 'finished' || !Number.isFinite(session.finishedAt) || localDate(session.startedAt) !== date) continue;
    try { if (planShape(session.plan) !== key) continue; } catch (_) { continue; }
    try {
      if (session.mode === 'Hangboard') {
        const result = hangProgress(session, session.finishedAt);
        if (result && (!best || result.done > best.done)) best = { done: result.done, goal: result.goal, hangMs: result.hangMs, unit: 'timed holds' };
      } else if (validPlan(session.plan, session.mode)) {
        const result = planProgress({ ...session, planCursor: null, planManual: false }, session.finishedAt);
        if (result && (!best || result.done > best.done)) best = { done: result.done, goal: result.goal, unit: 'reps recorded' };
      }
    } catch (_) { /* A malformed recording cannot hide another valid match. */ }
  }
  return best;
}

export function completion(history, date, plan) {
  let best;
  try { best = bestCompletion(history, date, plan); } catch (_) { return 'No measured completion'; }
  if (!best) return 'No matching finished session';
  return best.hangMs === undefined ? `${best.done}/${best.goal} ${best.unit}` :
    `${best.done}/${best.goal} ${best.unit} · ${Math.floor(best.hangMs / 1000)}s timed`;
}

export function weekStart(date) {
  return shiftDay(date, -(dayIndex('0001-01-01', date) % 7));
}

export function calendarWeek(date, active, calendar, history) {
  return trainingWeek(weekStart(date), active, calendar, history);
}

export function trainingWeek(start, active, calendar, history) {
  start = shiftDay(start, 0);
  const days = [];
  for (let index = 0; index < 7; index++) {
    let date;
    try { date = shiftDay(start, index); } catch (_) { break; }
    days.push({ date, slot: scheduledDay(active, calendar, date),
      oneOff: calendar != null && Object.prototype.hasOwnProperty.call(calendar, date), entries: [], progress: null });
  }
  const result = { start, days, planned: 0, completed: 0, partial: 0, sessions: 0, activeMs: 0,
    reps: 0, repGoal: 0, holds: 0, holdGoal: 0 };
  for (const entry of history || []) {
    const s = entry && entry.session;
    if (!s || s.phase !== 'finished' || !Number.isFinite(s.startedAt) || !Number.isFinite(s.finishedAt)) continue;
    const wall = s.finishedAt - s.startedAt, paused = s.pausedMs === undefined ? 0 : s.pausedMs;
    if (wall < 0 || !Number.isFinite(paused) || paused < 0 || paused > wall) continue;
    const date = localDate(s.startedAt);
    const day = days.find(day => day.date === date);
    if (!day) continue;
    day.entries.push(entry); result.sessions++; result.activeMs += wall - paused;
  }
  for (const day of days) {
    if (!day.slot || !day.slot.plan) continue;
    const plan = day.slot.plan, steps = targets(plan);
    const hang = steps[0].discipline === 'hangboard';
    const goal = steps.reduce((sum, step) => sum + step.reps, 0) * (plan.rounds || 1);
    result.planned++;
    result[hang ? 'holdGoal' : 'repGoal'] += goal;
    day.progress = bestCompletion(day.entries, day.date, plan);
    if (!day.progress) continue;
    result[hang ? 'holds' : 'reps'] += day.progress.done;
    if (day.progress.done >= day.progress.goal) result.completed++;
    else if (day.progress.done > 0) result.partial++;
  }
  return result;
}
