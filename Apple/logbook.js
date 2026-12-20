import { localDate } from '../common/workouts.js';
import { readImports } from '../common/import.js';
import { bulkJSON, readHistory, saveClimb, editAttempt, nameRoute, setActivity, setEffort, setSessionNotes, attemptKey } from '../common/companion.js';
import { periodSeries } from '../common/periods.js';

import { memory } from './storage.js';

export function overlayRead(raw) {
  return JSON.stringify(readHistory(memory(raw)).map(entry => {
    const session = { ...entry.session, attempts: entry.session.attempts.map(attempt => ({ ...attempt,
      routeName: entry.routes && entry.routes[attempt.routeIndex] && entry.routes[attempt.routeIndex].name || attempt.routeName })) };
    return { session: JSON.stringify(session), notes: entry.notes || '', effort: entry.effort ?? null, trainingExcluded: entry.trainingExcluded === true, routes: entry.routes || {},
      excluded: (entry.excluded || []).map(row => ({key: row.key, grade: row.attempt.grade, style: row.attempt.style})) };
  }));
}
export function overlaySave(raw, session) {
  const storage = memory(raw); saveClimb(storage, JSON.parse(session)); return storage.value;
}
export function overlayEdit(raw, startedAt, key, changes) {
  const storage = memory(raw); editAttempt(storage, Number(startedAt), key, JSON.parse(changes)); return storage.value;
}
export function overlayRoute(raw, startedAt, routeIndex, name) {
  const storage = memory(raw); nameRoute(storage, Number(startedAt), Number(routeIndex), { name }); return storage.value;
}
export function overlayActivity(raw, startedAt, excluded) {
  const storage = memory(raw); setActivity(storage, Number(startedAt), { trainingExcluded: excluded === 'true' }); return storage.value;
}
export function overlayEffort(raw, startedAt, effort) {
  const storage = memory(raw); setEffort(storage, Number(startedAt), effort === '' ? null : Number(effort)); return storage.value;
}
export function overlayNotes(raw, startedAt, notes) {
  const storage = memory(raw); setSessionNotes(storage, Number(startedAt), notes); return storage.value;
}
export function keyFor(raw, startedAt, index) {
  const entry = readHistory(memory(raw)).find(row => row.session.startedAt === Number(startedAt));
  if (!entry) throw new Error('Session not found');
  return attemptKey(entry.session, Number(index)) || '';
}
export function trends(raw, unit, mode, now) {
  const entries = JSON.parse(raw).map(session => ({ session }));
  return JSON.stringify(periodSeries(entries, mode, unit, localDate(Number(now)), Number(now)));
}
export function exportSessions(raw) {
  return bulkJSON(JSON.parse(raw).map(session => ({ session })));
}
export function importSessions(raw) {
  return JSON.stringify(readImports(raw).map(session => JSON.stringify(session)));
}
