import { aggregate } from './companion.js';
import { validDate, localDate } from './workouts.js';
import { modes } from './session.js';
import { shiftDay, dayIndex } from './program.js';
import { trainingSources, loadDays, matchesMode } from './load.js';
import { hangProgress } from './hangboard.js';
import { gradeBreakdown } from './breakdown.js';

function checkRange(mode, from, to, now) {
  if (mode !== 'all' && mode !== 'Climbing' && !Object.prototype.hasOwnProperty.call(modes, mode)) throw new Error('Choose an activity mode, Climbing or all');
  if (!Number.isFinite(now) || !validDate(localDate(now))) throw new Error('Invalid period time');
  if (!validDate(from) || !validDate(to) || from > to || to > localDate(now)) throw new Error('Use ordered, inclusive YYYY-MM-DD dates through today');
}

// Volume remains assigned by local start date. Zone time follows measured days.
function partition(history, mode, ranges, now) {
  const bins = ranges.map(() => ({ entries: [], zoneEligible: 0, zoneSessions: 0, zoneLoad: null, zonesMs: [0, 0, 0, 0, 0] }));
  const eligible = [];
  for (const entry of Array.isArray(history) ? history : []) {
    const session = entry && entry.session;
    if (!session || session.phase !== 'finished' || session.current || session.pausedAt != null ||
        !Object.prototype.hasOwnProperty.call(modes, session.mode) || !matchesMode(session.mode, mode) ||
        !Number.isFinite(session.startedAt) || !Number.isFinite(session.finishedAt) ||
        session.startedAt < 0 || session.finishedAt < session.startedAt || session.finishedAt > now ||
        !Array.isArray(session.attempts) || session.attempts.some(attempt => !attempt || typeof attempt !== 'object' || Array.isArray(attempt))) continue;
    const pausedMs = session.pausedMs === undefined ? 0 : session.pausedMs;
    if (!Number.isFinite(pausedMs) || pausedMs < 0 || pausedMs > session.finishedAt - session.startedAt) continue;
    eligible.push({ session, trainingExcluded: entry.trainingExcluded });
    const date = localDate(session.startedAt);
    const index = ranges.findIndex(range => date >= range.from && date <= range.to);
    if (index >= 0) bins[index].entries.push(entry);
  }
  for (const session of trainingSources(eligible, now, mode).sessions) {
    const days = loadDays(session);
    if (!days.length) {
      const date = localDate(session.startedAt);
      const index = ranges.findIndex(range => date >= range.from && date <= range.to);
      if (index >= 0) bins[index].zoneEligible++;
      continue;
    }
    let lastBin = -1;
    for (const day of days) {
      const index = ranges.findIndex(range => day.date >= range.from && day.date <= range.to);
      if (index < 0) continue;
      const bin = bins[index];
      if (lastBin !== index) { bin.zoneEligible++; bin.zoneSessions++; lastBin = index; }
      bin.zoneLoad = (bin.zoneLoad === null ? 0 : bin.zoneLoad) + day.load;
      for (let zone = 0; zone < 5; zone++) bin.zonesMs[zone] += day.ms[zone];
    }
  }
  return bins;
}

function summarize({ entries, zoneEligible, zoneSessions, zoneLoad, zonesMs }, from, to, now) {
  const totals = aggregate(entries, 'all', 'all', now);
  let activeMs = 0, distanceM = null, gpsSessions = 0;
  let holds = 0, hangMs = 0, hangSessions = 0;
  const attempts = [];
  for (const entry of entries) {
    const session = entry.session;
    activeMs += session.finishedAt - session.startedAt - (session.pausedMs || 0);
    for (const attempt of session.attempts) attempts.push(attempt);
    let distance = null;
    for (const phase of ['approach', 'prep', 'rest', 'climb', 'descent']) {
      const stats = session.phaseStats && session.phaseStats[phase];
      if (stats && Number.isFinite(stats.gpsCount) && stats.gpsCount > 0 && Number.isFinite(stats.distanceM) && stats.distanceM >= 0) {
        distance = (distance === null ? 0 : distance) + stats.distanceM;
      }
    }
    if (distance !== null) { distanceM = (distanceM === null ? 0 : distanceM) + distance; gpsSessions++; }
    const hang = hangProgress(session, now);
    if (hang) { holds += hang.done; hangMs += hang.hangMs; hangSessions++; }
  }
  return { from, to, sessions: entries.length, days: Object.keys(totals.trend).length, activeMs,
    attempts: totals.attempts, indoorAttempts: totals.indoorAttempts, outdoorPitches: totals.outdoorPitches,
    climbMs: totals.climbMs, sends: totals.sends, ascentM: totals.ascentM, ascentCount: totals.ascentCount,
    distanceM, gpsSessions, zoneLoad, zoneSessions, zoneEligible, zonesMs, hardest: totals.hardest, grades: gradeBreakdown(attempts),
    holds, hangMs, hangSessions };
}

export function periodStats(history, mode, from, to, now = Date.now()) {
  checkRange(mode, from, to, now);
  return summarize(partition(history, mode, [{ from, to }], now)[0], from, to, now);
}

function startFor(unit, date) {
  return unit === 'week' ? shiftDay(date, -((dayIndex('1970-01-05', date) % 7 + 7) % 7)) :
    unit === 'month' ? date.slice(0, 7) + '-01' : date.slice(0, 4) + '-01-01';
}

export function periodSeries(history, mode, unit, end, now = Date.now()) {
  checkRange(mode, end, end, now);
  if (!['week', 'month', 'year'].includes(unit)) throw new Error('Choose week, month or year');
  let to = end;
  const ranges = [];
  for (let index = 0; index < 8; index++) {
    const from = startFor(unit, to);
    ranges.unshift({ from, to });
    if (index < 7) to = shiftDay(from, -1);
  }
  const bins = partition(history, mode, ranges, now);
  return ranges.map((range, index) => summarize(bins[index], range.from, range.to, now));
}
