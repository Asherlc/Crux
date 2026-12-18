import { gradeIndex } from './grades.js';
import { validatePlan, validDate, localDate } from './workouts.js';
export { validatePlan } from './workouts.js';
import { getTotals } from './session.js';

export const historyKey = 'crux.history';
export const planKey = 'crux.plan';
export const calendarKey = 'crux.calendar';
export const historyLimit = 100;

export function readHistory(storage) {
  const raw = storage.getItem(historyKey);
  const entries = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(entries)) throw new Error('Invalid phone history');
  return entries;
}

export function saveClimb(storage, session) {
  if (!session || !Number.isFinite(session.startedAt) || !Number.isFinite(session.finishedAt) || session.finishedAt < session.startedAt || session.phase !== 'finished' || !Array.isArray(session.attempts)) {
    throw new Error('Expected a finished session');
  }
  const history = readHistory(storage);
  const previous = history.find(entry => entry.session.startedAt === session.startedAt);
  const entry = { session, routes: previous ? previous.routes : {} };
  if (previous && previous.effort !== undefined) entry.effort = previous.effort;
  const next = history.filter(item => item.session.startedAt !== session.startedAt);
  next.push(entry);
  next.sort((a, b) => b.session.startedAt - a.session.startedAt);
  if (next.findIndex(item => item.session.startedAt === session.startedAt) >= historyLimit) throw new Error('Session is older than the 100-session phone retention limit');
  storage.setItem(historyKey, JSON.stringify(next.slice(0, historyLimit)));
  return { ok: true };
}

export function nameRoute(storage, startedAt, routeIndex, changes) {
  const history = readHistory(storage);
  const entry = history.find(item => item.session.startedAt === startedAt);
  if (!entry) throw new Error('Session no longer retained');
  entry.routes[routeIndex] = { ...entry.routes[routeIndex], ...changes };
  storage.setItem(historyKey, JSON.stringify(history));
}

export function setEffort(storage, startedAt, value) {
  const clear = value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
  const effort = clear ? null : Number(value);
  if (!clear && (!Number.isFinite(effort) || effort < 0 || effort > 10)) throw new Error('Effort must be between 0 and 10, or blank to clear.');
  const history = readHistory(storage);
  const entry = history.find(item => item.session.startedAt === startedAt);
  if (!entry) throw new Error('Session no longer retained');
  if (clear) delete entry.effort;
  else entry.effort = effort;
  storage.setItem(historyKey, JSON.stringify(history));
}

export function sessionLoad(entry) {
  if (!Number.isFinite(entry.effort) || entry.effort < 0 || entry.effort > 10) return null;
  const session = entry.session;
  const minutes = Math.max(0, session.finishedAt - session.startedAt - (session.pausedMs || 0)) / 60000;
  return entry.effort * minutes;
}

// Outdoor route grades include attempts as well as sends, kept separate by scale.
export function routeHardest(session, routeIndex) {
  const hardest = {};
  session.attempts.filter(a => a.routeIndex === routeIndex).forEach(a => {
    if (gradeIndex(a.system, a.grade) >= 0 && (!hardest[a.system] || gradeIndex(a.system, a.grade) > gradeIndex(a.system, hardest[a.system]))) hardest[a.system] = a.grade;
  });
  return hardest;
}

export function readDefaultPlan(storage) {
  const raw = storage.getItem(planKey);
  const plan = raw ? JSON.parse(raw) : null;
  return plan === null ? null : validatePlan(plan);
}

export function readCalendar(storage) {
  const calendar = JSON.parse(storage.getItem(calendarKey) || '{}');
  if (!calendar || typeof calendar !== 'object' || Array.isArray(calendar) || Object.keys(calendar).length > 16) throw new Error('Invalid workout calendar');
  const result = {};
  Object.keys(calendar).forEach(date => {
    if (!validDate(date)) throw new Error('Use a valid YYYY-MM-DD date');
    result[date] = validatePlan(calendar[date]);
  });
  return result;
}

export function schedulePlan(storage, dates, plan) {
  if (!Array.isArray(dates) || !dates.length || dates.some(date => !validDate(date))) throw new Error('Use valid YYYY-MM-DD dates');
  const calendar = readCalendar(storage);
  const validated = validatePlan(plan);
  dates.forEach(date => { calendar[date] = validated; });
  if (Object.keys(calendar).length > 16) throw new Error('Calendar holds up to 16 dates. Clear an old date first.');
  storage.setItem(calendarKey, JSON.stringify(calendar));
}

export function clearScheduledPlan(storage, date) {
  if (!validDate(date)) throw new Error('Use a valid YYYY-MM-DD date');
  const calendar = readCalendar(storage);
  delete calendar[date];
  storage.setItem(calendarKey, JSON.stringify(calendar));
}

export function readPlan(storage, now = Date.now()) {
  const calendar = readCalendar(storage);
  return calendar[localDate(now)] || readDefaultPlan(storage);
}

export function aggregate(history, period = 'all', mode = 'all', now = Date.now()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (period === 'week') start.setDate(start.getDate() - (start.getDay() + 6) % 7);
  if (period === 'month') start.setDate(1);
  if (period === 'year') start.setMonth(0, 1);
  const entries = history.filter(({ session }) => (mode === 'all' || session.mode === mode) && session.startedAt <= now && (period === 'all' || session.startedAt >= start.getTime()));
  const result = { entries, sessionLoad: 0, ratedSessions: 0, attempts: 0, indoorAttempts: 0, outdoorPitches: 0, climbMs: 0, ascentM: 0, sends: 0, grades: {}, styles: {}, hardest: {}, trend: {} };
  entries.forEach(entry => {
    const { session } = entry;
    const load = sessionLoad(entry);
    if (load !== null) { result.sessionLoad += load; result.ratedSessions++; }
    const date = new Date(session.startedAt);
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const bucket = result.trend[day] || (result.trend[day] = { attempts: 0, indoorAttempts: 0, outdoorPitches: 0, climbMs: 0, ascentM: 0, sends: 0, grades: {}, styles: {} });
    session.attempts.forEach(a => {
      result.attempts++; bucket.attempts++;
      const sent = a.style !== 'Attempt';
      if (sent) { result.sends++; bucket.sends++; }
      const key = `${a.system || 'Unspecified'} ${a.grade || 'Ungraded'}`;
      [result, bucket].forEach(target => {
        if (session.mode === 'Outdoor') target.outdoorPitches += a.pitchCount || 1;
        else target.indoorAttempts++;
        target.climbMs += a.duration || 0;
        target.ascentM += a.ascentM || 0;
        target.grades[key] = (target.grades[key] || 0) + 1;
        target.styles[a.style] = (target.styles[a.style] || 0) + 1;
      });
      if (sent && gradeIndex(a.system, a.grade) >= 0 && (!result.hardest[a.system] || gradeIndex(a.system, a.grade) > gradeIndex(a.system, result.hardest[a.system]))) result.hardest[a.system] = a.grade;
    });
  });
  return result;
}

export { getTotals };
