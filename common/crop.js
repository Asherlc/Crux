import { recordedLaps } from './session.js';
import { loadDays } from './load.js';
import { locatedPauses } from './navigation.js';

function finite(value) { return Number.isFinite(value); }
function nonnegative(value) { return finite(value) && value >= 0; }
function validMax(value) { return value === null || (finite(value) && value >= 1 && value <= 254); }

function validCheckpoint(row, distance3D, split) {
  const length = distance3D ? 18 : 16;
  if (!Array.isArray(row) || row.length !== length) return false;
  for (let i = 0; i < length; i++) if (!Object.prototype.hasOwnProperty.call(row, i)) return false;
  if (!Number.isSafeInteger(row[0]) || !nonnegative(row[1]) || !Number.isInteger(row[2]) || row[2] < 0 || !validMax(row[3])) return false;
  for (const index of [4, 5, 6, 7]) if (!nonnegative(row[index])) return false;
  for (const index of [13, 14]) if (row[index] !== null && !nonnegative(row[index])) return false;
  for (const index of [8, 10, 11, 15]) if (!Number.isInteger(row[index]) || row[index] < 0) return false;
  if (!validMax(row[9]) || row[15] > 12) return false;
  if (row[12] !== null) {
    if (!Array.isArray(row[12]) || row[12].length !== (split ? 6 : 5)) return false;
    if (split && (!nonnegative(row[12][5]) || row[12][5] > row[12][4])) return false;
    for (let i = 0; i < 5; i++) if (!Object.prototype.hasOwnProperty.call(row[12], i) || !nonnegative(row[12][i])) return false;
  }
  if (distance3D && (!nonnegative(row[16]) || row[16] > row[6] || !Number.isInteger(row[17]) || row[17] < 0 || row[17] > row[11])) return false;
  return true;
}

function pausesFor(session) {
  const pauses = session.pauses === undefined ? [] : session.pauses;
  const pausedMs = session.pausedMs === undefined ? 0 : session.pausedMs;
  if (!Array.isArray(pauses) || !Number.isSafeInteger(pausedMs) || pausedMs < 0 || !locatedPauses(session)) return null;
  return pausedMs === 0 && pauses.length ? null : pauses;
}

function eligible(session) {
  if (!session || session.mode !== 'Outdoor' || session.phase !== 'finished' || session.current
      || !Number.isSafeInteger(session.startedAt) || !Number.isSafeInteger(session.finishedAt)
      || session.finishedAt <= session.startedAt || session.pausedAt != null || !Array.isArray(session.attempts)
      || !Array.isArray(session.descentCuts) || !session.descentCuts.length || session.descentCuts.length > 241
      || !session.durations || !nonnegative(session.durations.descent)) return null;
  const pauses = pausesFor(session);
  if (!pauses) return null;
  const distance3D = session.mountain === true && session.distance3D === true;
  const cuts = session.descentCuts;
  const split = cuts.some(row => Array.isArray(row) && row[12]?.length === 6);
  if (split && (session.hrZoneSource !== 'custom' || !nonnegative(session.zone6Ms))) return null;
  for (let i = 0; i < cuts.length; i++) {
    const row = cuts[i];
    if (!validCheckpoint(row, distance3D, split) || row[0] < session.startedAt || row[0] > session.finishedAt || (i && row[0] <= cuts[i - 1][0])) return null;
    if (i) {
      const previous = cuts[i - 1];
      if (distance3D && (row[16] < previous[16] || row[17] < previous[17] || row[11] - row[17] < previous[11] - previous[17])) return null;
      for (const index of [1, 2, 4, 5, 6, 7, 8, 10, 11]) if (row[index] < previous[index]) return null;
      for (const index of [3, 9]) if (previous[index] !== null && (row[index] === null || row[index] < previous[index])) return null;
      if (previous[12] !== null && (row[12] === null || row[12].some((value, zone) => value < previous[12][zone]))) return null;
      if (split && previous[12] && row[12][4] - row[12][5] < previous[12][4] - previous[12][5]) return null;
      for (const index of [13, 14]) if (previous[index] !== null && (row[index] === null || row[index] < previous[index])) return null;
    }
  }
  const start = cuts[0][0];
  if (start >= session.finishedAt) return null;
  if (session.attempts.some(attempt => !attempt || !Number.isSafeInteger(attempt.startedAt) || !Number.isSafeInteger(attempt.finishedAt)
      || attempt.finishedAt < attempt.startedAt || attempt.finishedAt > start)) return null;
  const trace = Array.isArray(session.trace) ? session.trace : [];
  const phases = Array.isArray(session.tracePhases) ? session.tracePhases : null;
  const descentTraceTimes = new Set();
  trace.forEach((row, index) => {
    if (Array.isArray(row) && finite(row[0]) && (!phases || phases[index] === 'descent')) {
      descentTraceTimes.add(Math.round(session.startedAt + row[0] * 1000));
    }
  });
  for (let i = 1; i < cuts.length; i++) {
    if (!descentTraceTimes.has(cuts[i][0])) return null;
  }
  const stats = session.phaseStats && session.phaseStats.descent || {};
  const gain = stats.gainM === undefined ? 0 : stats.gainM;
  const loss = stats.lossM === undefined ? 0 : stats.lossM;
  const distance = stats.distanceM === undefined ? 0 : stats.distanceM;
  const phaseHrSum = stats.hrSum === undefined ? 0 : stats.hrSum;
  const phaseHrCount = stats.hrCount === undefined ? 0 : stats.hrCount;
  const altCount = stats.altCount === undefined ? 0 : stats.altCount;
  const gpsCount = stats.gpsCount === undefined ? 0 : stats.gpsCount;
  if (!nonnegative(gain) || !nonnegative(loss) || !nonnegative(distance) || !nonnegative(phaseHrSum)
      || !Number.isInteger(phaseHrCount) || phaseHrCount < 0 || !validMax(stats.hrMax ?? null)
      || !Number.isInteger(altCount) || altCount < 0 || !Number.isInteger(gpsCount) || gpsCount < 0) return null;
  const last = cuts[cuts.length - 1];
  if (distance3D) {
    const horizontal = stats.horizontalM === undefined && gpsCount === 0 ? 0 : stats.horizontalM;
    const paired = stats.distance3DCount === undefined && gpsCount === 0 ? 0 : stats.distance3DCount;
    if ((gpsCount > 0 && !nonnegative(stats.distanceM)) || !nonnegative(horizontal) || horizontal > distance || !Number.isInteger(paired) || paired < 0 || paired > gpsCount ||
        last[16] > horizontal || last[17] > paired || last[11] - last[17] > gpsCount - paired) return null;
  }
  const fullRemovedDescent = session.finishedAt - start - pausedBetween(pauses, start, session.finishedAt);
  if (start >= session.finishedAt || fullRemovedDescent > session.durations.descent) return null;
  if (!nonnegative(session.hrSum) || !Number.isInteger(session.hrCount) || session.hrCount < 0 || !validMax(session.hrMax)
      || last[1] > session.hrSum || last[2] > session.hrCount
      || (last[3] !== null && (session.hrMax === null || last[3] > session.hrMax))) return null;
  if (last[12] !== null) {
    const currentZones = session.hrZones && session.hrZones.ms;
    if (!Array.isArray(currentZones) || currentZones.length !== 5) return null;
    if (split && (last[12][5] > session.zone6Ms || last[12][4] - last[12][5] > currentZones[4] - session.zone6Ms)) return null;
    for (let i = 0; i < 5; i++) {
      if (!Object.prototype.hasOwnProperty.call(currentZones, i) || !nonnegative(currentZones[i]) || last[12][i] > currentZones[i]) return null;
    }
  }
  if (last[13] !== null && (!finite(session.hrCoverageMs) || last[13] > session.hrCoverageMs)) return null;
  if (last[14] !== null && (!nonnegative(session.calorieDelta) || last[14] > session.calorieDelta)) return null;
  if (last[4] > gain || last[5] > loss || last[6] > distance
      || last[7] > phaseHrSum || last[8] > phaseHrCount
      || (last[9] !== null && (stats.hrMax == null || last[9] > stats.hrMax))
      || last[10] > altCount || last[11] > gpsCount) return null;
  return { start, end: session.finishedAt, pauses, cuts, distance3D };
}

export function cropBounds(session) {
  const value = eligible(session);
  return value ? { start: value.start, end: value.end } : null;
}

function pausedBetween(pauses, from, to) {
  return pauses.reduce((sum, pause) => sum + Math.max(0, Math.min(to, pause[1]) - Math.max(from, pause[0])), 0);
}

export function cropSession(session, until) {
  const bounds = eligible(session);
  if (!bounds || !Number.isSafeInteger(until) || until < bounds.start || until >= bounds.end) throw new Error('Session has no eligible descent crop at that time');
  if (session.travelLaps !== undefined && recordedLaps(session) === null) throw new Error('Invalid recorded travel laps');
  const retainedPaused = pausedBetween(bounds.pauses, session.startedAt, until);
  if (until - session.startedAt - retainedPaused <= 0) throw new Error('Crop must retain positive active time');
  const checkpoint = bounds.cuts.reduce((latest, row) => row[0] <= until ? row : latest, null);
  if (!checkpoint) throw new Error('No descent checkpoint is available at that time');
  const removedDescent = bounds.end - until - pausedBetween(bounds.pauses, until, bounds.end);

  const result = { ...session, finishedAt: until, phase: 'finished', phaseStartedAt: until, pausedAt: null,
    pausedMs: retainedPaused, durations: { ...session.durations, descent: session.durations.descent - removedDescent } };
  const retainedPauses = bounds.pauses.map(pause => [pause[0], Math.min(pause[1], until)]).filter(pause => pause[0] < until && pause[1] > pause[0]);
  if (session.pauses !== undefined) result.pauses = retainedPauses;
  else delete result.pauses;
  delete result.pausedPhase;

  if (Array.isArray(session.travelLaps)) {
    result.travelLaps = session.travelLaps.filter(lap => lap.startedAt < until).map(lap => {
      if (lap.finishedAt <= until) return { ...lap, ...(lap.motion ? { motion: { ...lap.motion } } : {}) };
      const partial = { ...lap, finishedAt: until, duration: until - lap.startedAt - pausedBetween(bounds.pauses, lap.startedAt, until),
        manual: false, distanceM: null, gainM: null, lossM: null, avgHeartRate: null, maxHeartRate: null };
      delete partial.motion; delete partial.trigger;
      return partial;
    }).filter(lap => lap.duration > 0);
  }
  delete result.travelLap;
  delete result.motion;

  const stats = session.phaseStats && session.phaseStats.descent || {};
  result.phaseStats = { ...(session.phaseStats || {}), descent: { ...stats, gainM: checkpoint[4], lossM: checkpoint[5], distanceM: checkpoint[6],
    hrSum: checkpoint[7], hrCount: checkpoint[8], hrMax: checkpoint[9], altCount: checkpoint[10], gpsCount: checkpoint[11],
    ...(bounds.distance3D ? { horizontalM: checkpoint[16], distance3DCount: checkpoint[17] } : {}) } };
  if (bounds.distance3D && checkpoint[11] === 0) {
    delete result.phaseStats.descent.horizontalM;
    delete result.phaseStats.descent.distance3DCount;
  }
  result.hrSum = checkpoint[1]; result.hrCount = checkpoint[2]; result.hrMax = checkpoint[3];
  if (checkpoint[12] !== null && session.hrZones && Array.isArray(session.hrZones.range)) {
    result.hrZones = { ...session.hrZones, ms: checkpoint[12].slice(0, 5) };
  } else {
    delete result.hrZones; delete result.hrZoneSource; delete result.hrCoverageMs;
  }
  if (checkpoint[12] === null || checkpoint[13] === null || !session.hrZones || !Array.isArray(session.hrZones.range)) delete result.hrCoverageMs;
  else result.hrCoverageMs = checkpoint[13];
  if (checkpoint[12]?.length === 6) result.zone6Ms = checkpoint[12][5];
  else delete result.zone6Ms;
  delete result.hrDays;
  if (Array.isArray(session.hrDays) && session.hrDays.length > 0 && session.hrDays.length <= 366 && result.hrCoverageMs > 0) {
    const days = loadDays(session);
    if (days.length && !days[0].fallback) {
      const kept = session.hrDays.filter(row => row[0] < checkpoint[0] && row[1] < result.hrCoverageMs);
      if (kept.length) result.hrDays = kept.map(row => row.slice());
    }
  }
  if (checkpoint[14] === null) delete result.calorieDelta;
  else result.calorieDelta = checkpoint[14];

  const trace = Array.isArray(session.trace) ? session.trace : [];
  const phases = Array.isArray(session.tracePhases) ? session.tracePhases : null;
  const sources = Array.isArray(session.traceHrSources) ? session.traceHrSources : null;
  const keptRows = [];
  const keptSources = [];
  const keptPhases = [];
  trace.forEach((row, index) => {
    if (Array.isArray(row) && finite(row[0]) && Math.round(session.startedAt + row[0] * 1000) <= until) {
      keptRows.push(row.slice());
      if (sources) keptSources.push(Number.isFinite(row[1]) && row[1] >= 1 && row[1] <= 254 &&
        (sources[index] === 'strap' || sources[index] === 'watch') ? sources[index] : null);
      if (phases) keptPhases.push(phases[index] === undefined ? null : phases[index]);
    }
  });
  if (session.trace !== undefined) result.trace = keptRows;
  if (phases) result.tracePhases = keptPhases;
  else delete result.tracePhases;
  if (sources) result.traceHrSources = keptSources;
  else delete result.traceHrSources;
  if (Array.isArray(session.sensorLog)) {
    result.sensorLog = session.sensorLog.filter(row => Array.isArray(row) && Number.isFinite(row[0]) && row[0] * 1000 <= until - session.startedAt);
  }

  if (session.gps && typeof session.gps === 'object') {
    result.gps = { ...session.gps };
    if (finite(session.gps.startAt) && session.gps.startAt > until) {
      delete result.gps.start; delete result.gps.startAt;
    }
    if (Array.isArray(session.gps.pins)) {
      const retained = session.gps.pins.map((pin, index) => Boolean(pin) && (Number.isSafeInteger(pin.at) ? pin.at <= until : index < checkpoint[15]));
      let last = retained.lastIndexOf(true);
      if (last >= 0) result.gps.pins = session.gps.pins.slice(0, last + 1).map((pin, index) => retained[index] ? pin : null);
      else result.gps.pins = [];
    }
  }
  if (Array.isArray(session.waypointVisits)) result.waypointVisits = session.waypointVisits.filter(visit => visit && Number.isSafeInteger(visit.at) && visit.at <= until)
    .map(visit => Number.isFinite(visit.durationMs) && visit.durationMs >= 0
      ? { ...visit, durationMs: Math.min(visit.durationMs, until - visit.at) } : { ...visit });

  ['descentCuts', 'recovery', 'nativeWorkout', 'pressure', 'pressureAlert', 'activityAlerts', 'backgroundAt', 'backgroundSeenAt',
    'traceSeenAt', 'phaseAltitude', 'phaseGpsPoint', 'phaseGpsAt', 'phaseGpsPhase', 'returnPath', 'returnLimited'].forEach(key => delete result[key]);
  return result;
}
