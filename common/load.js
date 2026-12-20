import { localDay } from './analytics.js';
import { locatedPauses } from './navigation.js';

// The Climbing history scope includes both free climbing and structured
// training sessions, while the stored mode remains unchanged.
export function historyMode(mode) {
  return mode === 'Indoor' || mode === 'Outdoor' ? 'Climbing' : mode;
}

export function matchesMode(sessionMode, filter) {
  return filter === 'all' || sessionMode === filter || historyMode(sessionMode) === filter;
}

export function validZoneRange(range) {
  if (!Array.isArray(range) || range.length !== 6) return false;
  for (let i = 0; i < 6; i++) {
    if (!Object.prototype.hasOwnProperty.call(range, i) || !Number.isInteger(range[i])
        || range[i] < 1 || range[i] > 254 || (i && range[i] <= range[i - 1])) return false;
  }
  return true;
}

// Load and day checkpoints always use the original five weights. Only split
// the upper bucket for display if the recorder measured that split.
export function recordedZoneTimes(session) {
  const { ms, range } = session.hrZones;
  const sixth = session.zone6Ms;
  if (session.hrZoneSource !== 'custom' || range[5] > 240 || !Number.isFinite(sixth) || sixth < 0 || sixth > ms[4]) return ms;
  return [...ms.slice(0, 4), ms[4] - sixth, sixth];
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
  const total = sum(ms);
  if (total === 0 && (!Object.prototype.hasOwnProperty.call(session, 'hrCoverageMs') || session.hrCoverageMs <= 0)) return null;
  const result = weightedLoad(ms);
  return Number.isFinite(result) ? result : null;
}

const sum = values => values.reduce((total, value) => total + value, 0);
const weightedLoad = ms => ms.reduce((total, value, i) => total + value * (i + 1), 0) / 60000;

export function loadDays(session) {
  const load = zoneLoad(session);
  if (load === null || !Number.isFinite(session.startedAt)
      || !Number.isFinite(new Date(session.startedAt).getTime())) return [];
  const fallback = () => [{ date: localDay(session.startedAt), ms: session.hrZones.ms.slice(), load,
    coverageMs: Number.isFinite(session.hrCoverageMs) ? session.hrCoverageMs : null, fallback: true }];
  const rows = session.hrDays;
  if (!Array.isArray(rows) || !rows.length || rows.length > 366
      || !Number.isFinite(session.finishedAt) || !Number.isFinite(new Date(session.finishedAt).getTime())
      || !Number.isFinite(session.hrCoverageMs)) return fallback();
  const result = [];
  let end = session.finishedAt, totals = [session.hrCoverageMs, ...session.hrZones.ms], nextDate = '';
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length !== 7) return fallback();
    for (let column = 0; column < 7; column++) {
      if (!Object.prototype.hasOwnProperty.call(row, column) || !Number.isFinite(row[column]) || (column > 0 && row[column] < 0)) return fallback();
    }
    if (!Number.isSafeInteger(row[0]) || row[0] < session.startedAt || row[0] >= end
        || (i === 0 && row.slice(1).some(value => value !== 0))) return fallback();
    const deltas = totals.map((value, column) => value - row[column + 1]);
    const date = localDay(row[0]);
    if ((nextDate && date >= nextDate) || deltas.some(value => !Number.isFinite(value) || value < 0)
        || !(deltas[0] > 0) || deltas[0] > end - row[0] || sum(deltas.slice(1)) > deltas[0]) return fallback();
    // A checkpoint must fit its labelled local day, even when observations skip days.
    const midnight = new Date(row[0]);
    midnight.setHours(24, 0, 0, 0);
    if (deltas[0] > midnight.getTime() - row[0]) return fallback();
    result.push({ date, ms: deltas.slice(1), load: weightedLoad(deltas.slice(1)), coverageMs: deltas[0] });
    end = row[0];
    totals = row.slice(1);
    nextDate = date;
  }
  return result.reverse();
}

function overlaps(a, b) {
  if (a.session.finishedAt <= b.session.startedAt || b.session.finishedAt <= a.session.startedAt) return false;
  let i = 0, j = 0;
  while (i < a.intervals.length && j < b.intervals.length) {
    const left = a.intervals[i], right = b.intervals[j];
    if (left[0] < right[1] && right[0] < left[1]) return true;
    if (left[1] <= right[1]) i++;
    else j++;
  }
  return false;
}

export function trainingSources(history, now = Date.now(), mode = 'all') {
  const timestamp = Number.isFinite(now) ? now : Date.now();
  const candidates = [];
  for (const entry of Array.isArray(history) ? history : []) {
    const session = entry && entry.session;
    if (!session || entry.trainingExcluded === true || session.phase !== 'finished'
        || !Number.isFinite(session.startedAt) || !Number.isFinite(session.finishedAt)
        || !Number.isFinite(new Date(session.startedAt).getTime())
        || !Number.isFinite(new Date(session.finishedAt).getTime())
        || session.finishedAt > timestamp || !matchesMode(session.mode, mode)) continue;
    const paused = session.pausedMs === undefined ? 0 : session.pausedMs;
    const active = session.finishedAt - session.startedAt - paused;
    if (!Number.isFinite(paused) || paused < 0 || !(active > 0)) continue;
    const load = zoneLoad(session);
    const coverage = load === null ? 0 : Number.isFinite(session.hrCoverageMs)
      ? session.hrCoverageMs : sum(session.hrZones.ms);
    const intervals = [];
    let from = session.startedAt;
    if (paused > 0 && locatedPauses(session)) {
      for (const [start, end] of session.pauses) {
        if (start > from) intervals.push([from, start]);
        from = end;
      }
    }
    if (from < session.finishedAt) intervals.push([from, session.finishedAt]);
    candidates.push({ session, measured: load !== null, coverage, active, intervals });
  }
  candidates.sort((a, b) => Number(b.measured) - Number(a.measured) || b.coverage - a.coverage
    || b.active - a.active || a.session.startedAt - b.session.startedAt);
  const accepted = [], duplicates = [];
  for (const candidate of candidates) {
    const conflict = accepted.some(other => other.session.mode === candidate.session.mode
      && overlaps(other, candidate));
    if (conflict) duplicates.push(candidate.session);
    else accepted.push(candidate);
  }
  return { sessions: accepted.map(candidate => candidate.session), duplicates };
}

export function loadTrends(history, now = Date.now(), mode = 'all', through = now) {
  const timestamp = Number.isFinite(now) ? now : Date.now();
  const throughAt = Number.isFinite(through) && Number.isFinite(new Date(through).getTime()) ? through : timestamp;
  const today = new Date(Math.min(throughAt, timestamp));
  today.setHours(0, 0, 0, 0);
  const days = [];
  for (let offset = 41; offset >= 0; offset--) {
    const date = new Date(today);
    date.setDate(today.getDate() - offset);
    days.push({ date: localDay(date.getTime()), load: null, sessions: 0, measured: 0 });
  }
  const dayIndex = new Map(days.map((day, index) => [day.date, index]));
  const sources = trainingSources(history, timestamp, mode);
  const summaries = [35, 28, 0].map(from => ({ from, to: from === 28 ? 35 : 42,
    load: null, sessions: 0, measured: 0 }));
  let firstMeasurement = null;
  for (const session of sources.sessions) {
    const observed = loadDays(session);
    if (observed.length && (firstMeasurement === null || observed[0].date < firstMeasurement)) firstMeasurement = observed[0].date;
    const allocations = observed.length ? observed : [{ date: localDay(session.startedAt), load: null }];
    const seen = [false, false, false];
    for (const allocation of allocations) {
      const index = dayIndex.get(allocation.date);
      if (index === undefined) continue;
      const day = days[index];
      day.sessions++;
      if (allocation.load !== null) {
        day.load = (day.load === null ? 0 : day.load) + allocation.load;
        day.measured++;
      }
      summaries.forEach((summary, i) => {
        if (index < summary.from || index >= summary.to) return;
        if (!seen[i]) {
          summary.sessions++;
          if (observed.length) summary.measured++;
          seen[i] = true;
        }
        if (allocation.load !== null) summary.load = (summary.load === null ? 0 : summary.load) + allocation.load;
      });
    }
  }
  const [current, previous, base] = summaries.map(({ from, to, ...summary }) => ({ ...summary,
    average: summary.load === null ? null : summary.load / (to - from) }));
  const ratio = firstMeasurement !== null && firstMeasurement <= days[0].date
    && current.measured > 0 && current.sessions === current.measured
    && base.sessions === base.measured && base.average > 0 ? current.average / base.average : null;
  const start = new Date(today);
  start.setDate(today.getDate() - 41);
  const end = new Date(today);
  end.setDate(today.getDate() + 1);
  const duplicates = sources.duplicates.filter(session => session.finishedAt > start.getTime()
    && session.startedAt < end.getTime()).length;
  return { days, current, previous, base, ratio, duplicates, firstMeasurement };
}

export function zonePercent(ms, totalMs) {
  if (!Number.isFinite(ms) || !Number.isFinite(totalMs) || ms < 0 || totalMs <= 0 || ms > totalMs) return '—';
  if (ms === 0) return '0%';
  if (ms === totalMs) return '100%';
  const percent = ms / totalMs * 100;
  if (percent < 1) return '<1%';
  if (percent > 99) return '>99%';
  return `${Math.round(percent)}%`;
}
