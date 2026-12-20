// Only restored sessions can still have an active plan.
import { hangProgress } from '../common/hangboard.js';
import { planProgress, movePlan } from '../common/watch.js';

export function trainingProgress(json, now) {
  const session = JSON.parse(json);
  return JSON.stringify(session.mode === 'Hangboard' ? hangProgress(session, Number(now)) : planProgress(session, Number(now)));
}
export function trainingMove(json, now, action) {
  const session = JSON.parse(json);
  const moved = movePlan(session, Number(now), action);
  return JSON.stringify({ moved, session: JSON.stringify(session) });
}
