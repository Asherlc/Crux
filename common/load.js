import { localDay } from './analytics.js';

export function validZoneRange(range) {
  if (!Array.isArray(range) || range.length !== 6) return false;
  for (let i = 0; i < 6; i++) {
    if (!Object.prototype.hasOwnProperty.call(range, i) || !Number.isInteger(range[i])
        || range[i] < 1 || range[i] > 254 || (i && range[i] <= range[i - 1])) return false;
  }
  return true;
}

export function validZoneStats(session) {
  const zones = session && session.hrZones;
  if (!zones || !validZoneRange(zones.range) || !Array.isArray(zones.ms) || zones.ms.length !== 5) return false;
  let total = 0;
  for (let i = 0; i < 5; i++) {
    const value = zones.ms[i];
    if (!Object.prototype.hasOwnProperty.call(zones.ms, i) || !Number.isFinite(value) || value < 0) return false;
    total += value;
  }
  if (Object.prototype.hasOwnProperty.call(session, 'hrCoverageMs')) {
    if (!Number.isFinite(session.hrCoverageMs) || session.hrCoverageMs < total) return false;
  }
  return true;
}

export function zoneLoad(session) {
  if (!validZoneStats(session)) return null;
  const ms = session.hrZones.ms;
  let total = 0, weighted = 0;
  for (let i = 0; i < 5; i++) { total += ms[i]; weighted += ms[i] * (i + 1); }
  if (total === 0 && (!Object.prototype.hasOwnProperty.call(session, 'hrCoverageMs') || session.hrCoverageMs <= 0)) return null;
  const result = weighted / 60000;
  return Number.isFinite(result) ? result : null;
}

export function loadTrends(history, now = Date.now(), mode = 'all') {
  const timestamp = Number.isFinite(now) ? now : Date.now();
  const today = new Date(timestamp);
  today.setHours(0, 0, 0, 0);
  const days = [];
  for (let offset = 41; offset >= 0; offset--) {
    const date = new Date(today);
    date.setDate(today.getDate() - offset);
    days.push({ date: localDay(date.getTime()), load: null, sessions: 0, measured: 0 });
  }
  const dayIndex = new Map(days.map((day, index) => [day.date, index]));
  let measuredAtOrBeforeWindow = false;
  const entries = Array.isArray(history) ? history : [];
  entries.forEach(entry => {
    if (entry && entry.trainingExcluded === true) return;
    const session = entry && entry.session;
    if (!session || session.phase !== 'finished' || !Number.isFinite(session.startedAt)
        || !Number.isFinite(session.finishedAt) || session.finishedAt < session.startedAt || session.finishedAt > timestamp
        || session.startedAt > timestamp || (mode !== 'all' && session.mode !== mode)) return;
    const load = zoneLoad(session);
    const date = localDay(session.startedAt);
    if (load !== null && date <= days[0].date) measuredAtOrBeforeWindow = true;
    const index = dayIndex.get(date);
    if (index === undefined) return;
    const day = days[index];
    day.sessions++;
    if (load !== null) {
      day.load = (day.load === null ? 0 : day.load) + load;
      day.measured++;
    }
  });
  const summarize = slice => {
    const sessions = slice.reduce((sum, day) => sum + day.sessions, 0);
    const measured = slice.reduce((sum, day) => sum + day.measured, 0);
    const load = measured ? slice.reduce((sum, day) => sum + (day.load || 0), 0) : null;
    return { load, sessions, measured, average: load === null ? null : load / slice.length };
  };
  const current = summarize(days.slice(35));
  const previous = summarize(days.slice(28, 35));
  const base = summarize(days);
  const ratio = measuredAtOrBeforeWindow && current.measured > 0 && current.sessions === current.measured
    && base.sessions === base.measured && base.average > 0 ? current.average / base.average : null;
  return { days, current, previous, base, ratio };
}
