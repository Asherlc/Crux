import { gradeRank } from './grades.js';
import { rangeTo, outdoorDisciplines } from './outdoor.js';
import { possibleBelayAt } from './belay.js';

const SECTION_PHASES = ['approach', 'prep', 'rest', 'climb', 'descent'];
function phaseStat(session, phase = session.phase) {
  if (!session.phaseStats) session.phaseStats = {};
  if (!session.phaseStats[phase]) session.phaseStats[phase] = { gainM: 0, lossM: 0, distanceM: 0, hrSum: 0, hrCount: 0, hrMax: null, altCount: 0, gpsCount: 0 };
  return session.phaseStats[phase];
}
function resetPhaseSamples(session, phase) {
  session.phaseAltitude = null;
  session.phaseGpsPoint = null;
  session.phaseGpsAt = null;
  session.phaseGpsPhase = phase;
}

// Columns: epoch, session HR sum/count/max, descent gain/loss/distance,
// descent HR sum/count/max and altitude/GPS counts, zones, HR coverage, calories, pins.
// Enabled 3D travel appends cumulative horizontal distance and paired-height leg count.
function descentCut(session, now) {
  const stats = session.phaseStats && session.phaseStats.descent || {};
  const zones = session.hrZones && session.hrZones.ms;
  const row = [now, session.hrSum || 0, session.hrCount || 0, session.hrMax ?? null,
    stats.gainM || 0, stats.lossM || 0, stats.distanceM || 0,
    stats.hrSum || 0, stats.hrCount || 0, stats.hrMax ?? null, stats.altCount || 0, stats.gpsCount || 0,
    Array.isArray(zones) ? zones.slice() : null,
    Number.isFinite(session.hrCoverageMs) ? session.hrCoverageMs : null,
    Number.isFinite(session.calorieDelta) ? session.calorieDelta : null,
    session.gps && Array.isArray(session.gps.pins) ? session.gps.pins.length : 0];
  // Keep the load-compatible five buckets and the measured subset separately.
  if (row[12] && session.hrZoneSource === 'custom' && Number.isFinite(session.zone6Ms)) row[12].push(session.zone6Ms);
  if (distance3DTravel(session)) row.push(stats.horizontalM || 0, stats.distance3DCount || 0);
  return row;
}

const TRAVEL_PHASES = ['approach', 'descent'];
function mountainTravel(session) {
  return session.mode === 'Outdoor' && session.mountain === true && TRAVEL_PHASES.includes(session.phase);
}
function distance3DTravel(session) {
  return mountainTravel(session) && session.distance3D === true;
}
const freshTravelTime = (at, now) => Number.isFinite(at) && now >= at && now - at <= 5000;
export function travelRise(a, b) {
  if (!a || !b) return null;
  for (const endpoint of [a, b]) {
    if (!Number.isFinite(endpoint.at) || !Number.isFinite(endpoint.altAt) || !Number.isFinite(endpoint.altitude)
        || endpoint.altitude < -500 || endpoint.altitude > 9000 || Math.abs(endpoint.altAt - endpoint.at) > 2000) return null;
  }
  const gpsMs = b.at - a.at, altitudeMs = b.altAt - a.altAt;
  const rise = b.altitude - a.altitude;
  return gpsMs > 0 && gpsMs <= 10000 && altitudeMs > 0 && altitudeMs <= 10000
    && Math.abs(rise) <= 50 && Math.abs(rise) <= altitudeMs * 0.005 ? rise : null;
}

// Baseline columns are gain, loss, distance, HR sum/count, altitude/GPS counts.
const TRAVEL_STATS = ['gainM', 'lossM', 'distanceM', 'hrSum', 'hrCount', 'altCount', 'gpsCount'];
function openTravelLap(session, now) {
  if (session.mode !== 'Outdoor' || !TRAVEL_PHASES.includes(session.phase) ||
      !Number.isSafeInteger(now) || now < session.startedAt) return;
  const stats = session.phaseStats && session.phaseStats[session.phase] || {};
  session.travelLap = { phase: session.phase, startedAt: now, pausedMs: session.pausedMs,
    stats: TRAVEL_STATS.map(key => stats[key] ?? 0), hrMax: null };
}
export function travelLapStats(session, now) {
  const lap = session && session.travelLap;
  const pauses = session && session.pauses;
  const resumedAt = Array.isArray(pauses) && pauses.length ? pauses[pauses.length - 1]?.[1] : null;
  if (!session || session.mode !== 'Outdoor' || session.finishedAt != null || session.pausedAt != null || !lap || lap.phase !== session.phase || !TRAVEL_PHASES.includes(session.phase) ||
      !Number.isFinite(session.startedAt) || session.startedAt < 0 || !Number.isFinite(session.phaseStartedAt) ||
      !Number.isSafeInteger(now) || now < session.phaseStartedAt || (Number.isFinite(resumedAt) && now < resumedAt) ||
      (Number.isFinite(session.traceSeenAt) && now < session.traceSeenAt) ||
      !Number.isSafeInteger(lap.startedAt) || lap.startedAt < session.startedAt ||
      (session.travelLaps !== undefined && !Array.isArray(session.travelLaps)) ||
      !Number.isFinite(session.pausedMs) || !Number.isFinite(lap.pausedMs) ||
      lap.pausedMs < 0 || session.pausedMs < lap.pausedMs || !Array.isArray(lap.stats) || lap.stats.length !== 7 ||
      lap.stats.some(value => !Number.isFinite(value) || value < 0)) return null;
  const duration = now - lap.startedAt - (session.pausedMs - lap.pausedMs);
  if (!Number.isFinite(duration) || duration <= 0 || duration > now - lap.startedAt) return null;
  const stats = session.phaseStats && session.phaseStats[session.phase] || {};
  const delta = TRAVEL_STATS.map((key, index) => (stats[key] ?? 0) - lap.stats[index]);
  if (delta.some(value => !Number.isFinite(value) || value < 0)) return null;
  const result = { phase: lap.phase, startedAt: lap.startedAt, finishedAt: now, duration, manual: false,
    distanceM: delta[6] ? delta[2] : null, gainM: delta[5] ? delta[0] : null, lossM: delta[5] ? delta[1] : null,
    avgHeartRate: delta[4] ? delta[3] / delta[4] : null, maxHeartRate: delta[4] ? lap.hrMax : null };
  if (delta[4] && (!Number.isFinite(lap.hrMax) || lap.hrMax < 1 || lap.hrMax > 254 ||
      result.avgHeartRate < 1 || result.avgHeartRate > 254)) return null;
  if (lap.motion && typeof lap.motion === 'object' && !Array.isArray(lap.motion)) result.motion = { ...lap.motion };
  return result;
}
function closeTravelLap(session, now, manual) {
  const result = travelLapStats(session, now);
  if (!result) return null;
  result.manual = manual;
  if (!session.travelLaps) session.travelLaps = [];
  session.travelLaps.push(result);
  return result;
}
export function markTravelLap(session, now) {
  const lap = closeTravelLap(session, now, true);
  if (lap) openTravelLap(session, now);
  return lap;
}

export function markDistanceLap(session, now, limitM, previousDistanceM) {
  const lap = session && session.travelLap;
  const distance = session && session.phaseStats && session.phaseStats[session.phase]?.distanceM;
  if (!lap || session.mode !== 'Outdoor' || session.mountain !== true || !TRAVEL_PHASES.includes(session.phase) || session.phaseGpsAt !== now ||
      !Number.isInteger(limitM) || limitM < 100 || limitM > 100000 ||
      !Number.isFinite(previousDistanceM) || previousDistanceM < 0 || !Number.isFinite(distance) || distance <= previousDistanceM ||
      !Array.isArray(lap.stats) || !Number.isFinite(lap.stats[2]) || previousDistanceM < lap.stats[2] ||
      Math.floor((distance - lap.stats[2]) / limitM) <= Math.floor((previousDistanceM - lap.stats[2]) / limitM)) return null;
  const result = closeTravelLap(session, now, false);
  if (result) {
    result.trigger = 'distance';
    openTravelLap(session, now);
  }
  return result;
}

export function recordedLaps(session) {
  if (!session || session.phase !== 'finished' || session.mode === 'Hangboard' ||
      !Number.isFinite(session.startedAt) || session.startedAt < 0 || !Number.isFinite(session.finishedAt) ||
      session.finishedAt < session.startedAt || session.finishedAt > Number.MAX_SAFE_INTEGER || !Array.isArray(session.attempts) ||
      (session.mode === 'Outdoor' && session.travelLaps !== undefined && !Array.isArray(session.travelLaps))) return null;
  const result = [];
  for (const [kind, rows] of [['attempt', session.attempts], ['travel', session.mode === 'Outdoor' ? session.travelLaps || [] : []]]) {
    let previous = session.startedAt;
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      if (!row || !Number.isFinite(row.startedAt) || !Number.isFinite(row.finishedAt) || row.startedAt < previous ||
          row.finishedAt <= row.startedAt || row.finishedAt > session.finishedAt) return null;
      if (kind === 'travel' && (!Number.isFinite(row.duration) || row.duration <= 0 || row.duration > row.finishedAt - row.startedAt ||
          !TRAVEL_PHASES.includes(row.phase) || typeof row.manual !== 'boolean' ||
          !Number.isSafeInteger(row.startedAt) || !Number.isSafeInteger(row.finishedAt) ||
          ['distanceM', 'gainM', 'lossM', 'avgHeartRate', 'maxHeartRate'].some(key =>
            row[key] !== null && (!Number.isFinite(row[key]) || row[key] < 0)) ||
          ['avgHeartRate', 'maxHeartRate'].some(key => row[key] !== null && (row[key] < 1 || row[key] > 254)))) return null;
      previous = row.finishedAt;
      result.push({ from: row.startedAt, to: row.finishedAt, index, [kind]: row });
    }
  }
  result.sort((a, b) => a.from - b.from);
  for (let index = 1; index < result.length; index++) if (result[index].from < result[index - 1].to) return null;
  return result;
}

export const modes = { Indoor: ['lead', 'top-rope', 'boulder'], Boulder: ['boulder'], Outdoor: ['lead', 'top-rope', ...outdoorDisciplines], Hangboard: ['hangboard'] };
// Keep historical disciplines in modes for reading and importing older logs.
export const recordingDisciplines = { ...modes, Outdoor: ['lead', 'top-rope'] };
export const styles = ['Onsight', 'Flash', 'Redpoint', 'Repeat', 'Attempt'];

export function createSession(mode, now, options = {}) {
  if (!modes[mode]) throw new Error('Invalid session mode');
  return { mode, startedAt: now, finishedAt: null, phase: 'rest', phaseStartedAt: now, pausedAt: null, pausedMs: 0,
    ...(mode === 'Outdoor' ? { autoPitchStart: options.autoPitchStart !== false } : {}),
    attempts: [], current: null, discipline: options.discipline || modes[mode][0], system: options.system || null, grade: options.grade || null,
    durations: { approach: 0, prep: 0, descent: 0 }, phaseStats: {}, hrSum: 0, hrCount: 0, hrMax: null };
}

function activeElapsed(session, now) {
  return now - session.startedAt - session.pausedMs;
}
function transition(session, phase, now) {
  const elapsed = now - session.phaseStartedAt;
  if (elapsed < 0) throw new Error('Time must be monotonic');
  if (['approach', 'prep', 'descent'].includes(session.phase)) {
    session.durations[session.phase] += elapsed;
  }
  closeTravelLap(session, now, false);
  delete session.travelLap;
  session.phase = phase;
  session.phaseStartedAt = now;
  resetPhaseSamples(session, phase);
  openTravelLap(session, now);
}
function assertPhase(session, ...phases) {
  if (!phases.includes(session.phase)) {
    throw new Error(`Invalid transition from ${session.phase}`);
  }
}

export function setPhase(session, phase, now) {
  assertPhase(session, 'rest', 'approach', 'prep', 'descent');
  if (!['rest', 'approach', 'prep', 'descent'].includes(phase)) throw new Error('Invalid phase');
  if (phase === session.phase && (phase === 'rest' || (TRAVEL_PHASES.includes(phase) && session.mode === 'Outdoor'))) return session;
  transition(session, phase, now);
  if (session.mode === 'Outdoor') {
    if (phase === 'descent') session.descentCuts = [descentCut(session, now)];
    else delete session.descentCuts;
  }
  return session;
}

export function startAttempt(session, now, options = {}) {
  assertPhase(session, 'rest');
  const discipline = options.discipline || session.discipline;
  if (!modes[session.mode].includes(discipline)) throw new Error('Invalid discipline for session');
  if (options.style && !styles.includes(options.style)) throw new Error('Invalid style');
  const nextPitch = Boolean(options.nextPitch && session.attempts.length);
  const previous = session.attempts[session.attempts.length - 1];
  const routeIndex = nextPitch ? previous.routeIndex : (previous ? previous.routeIndex + 1 : 1);
  session.current = { routeIndex, pitchCount: options.pitchCount || 1, discipline, system: options.system || session.system, grade: options.grade || null,
    style: options.style || 'Attempt', startedAt: now, finishedAt: null, pausedMs: 0,
    hrSum: 0, hrCount: 0, hrMax: null, ascentM: null, falls: 0, maxFallM: null };
  if (session.mode === 'Boulder' && session.selectedProblem && session.selectedProblem.system === session.current.system) {
    session.current.routeName = session.selectedProblem.name;
  }
  session.discipline = discipline;
  session.system = session.current.system;
  session.phase = 'climb';
  session.phaseStartedAt = now;
  resetPhaseSamples(session, 'climb');
  return session.current;
}

export function pauseSession(session, now) {
  assertPhase(session, 'rest', 'approach', 'prep', 'descent', 'climb');
  session.pausedAt = now;
  session.pausedPhase = session.phase;
  session.phase = 'paused';
  resetPhaseSamples(session, 'paused');
}
export function resumeSession(session, now) {
  assertPhase(session, 'paused');
  const gap = now - session.pausedAt;
  if (gap < 0) throw new Error('Time must be monotonic');
  if (gap > 0) {
    session.pausedMs += gap;
    if (!session.pauses) session.pauses = [];
    session.pauses.push([session.pausedAt, now]);
    if (session.current) session.current.pausedMs += gap;
  }
  session.phase = session.pausedPhase;
  session.phaseStartedAt += gap;
  resetPhaseSamples(session, session.phase);
  session.pausedAt = null;
  delete session.pausedPhase;
  delete session.belayStop;
}

export function recoverOutdoorPhase(session, now) {
  if (!session || session.mode !== 'Outdoor') return false;
  const paused = session.phase === 'paused';
  const phase = paused ? session.pausedPhase : session.phase;
  if (['approach', 'prep', 'descent'].includes(phase)) {
    const at = paused ? session.pausedAt : now;
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(session.phaseStartedAt) || at < session.phaseStartedAt) return false;
    // Close the last travel lap at the pause boundary without counting time away.
    if (paused) resumeSession(session, at);
    setPhase(session, 'rest', at);
    if (paused) pauseSession(session, at);
  } else if (!Object.prototype.hasOwnProperty.call(session, 'startPhase')) return false;
  delete session.startPhase;
  return true;
}

export function finishAttempt(session, now, options = {}) {
  assertPhase(session, 'climb');
  if (options.style && !styles.includes(options.style)) throw new Error('Invalid style');
  const attempt = session.current;
  attempt.finishedAt = now;
  attempt.duration = now - attempt.startedAt - attempt.pausedMs;
  attempt.style = options.style || attempt.style;
  attempt.send = attempt.style !== 'Attempt';
  if (Number.isFinite(options.ascentM)) attempt.ascentM = options.ascentM;
  if (attempt.ascentM === null && Number.isFinite(attempt.startAltitude) && Number.isFinite(attempt.highestAltitude)) {
    attempt.ascentM = Math.max(0, attempt.highestAltitude - attempt.startAltitude);
  }
  attempt.avgHeartRate = attempt.hrCount ? attempt.hrSum / attempt.hrCount : null;
  attempt.maxHeartRate = attempt.hrMax;
  session.attempts.push(attempt);
  session.current = null;
  session.phase = 'rest';
  session.phaseStartedAt = now;
  resetPhaseSamples(session, 'rest');
  delete session.belayStop;
  return attempt;
}

export function endPitch(session, now) {
  if (!session || session.mode !== 'Outdoor' || session.phase !== 'paused' || session.pausedPhase !== 'climb' ||
      !session.current || !['lead', 'rock', 'top-rope'].includes(session.current.discipline) ||
      !Number.isSafeInteger(now) || !Number.isSafeInteger(session.pausedAt) || now < session.pausedAt ||
      session.current.finishedAt != null || !Number.isSafeInteger(session.current.startedAt) || session.current.startedAt > session.pausedAt) {
    throw new Error('Cannot end pitch in this session state');
  }
  const stop = possibleBelayAt(session, session.pausedAt);
  const pauseAt = session.pausedAt;
  const stopState = stop === null ? null : session.belayStop;
  const split = stop ?? pauseAt;
  if (split <= session.current.startedAt) throw new Error('Invalid pitch stop time');
  if (stopState && stopState.stats && typeof stopState.stats === 'object' && !Array.isArray(stopState.stats)) {
    const rest = phaseStat(session, 'rest');
    const climb = phaseStat(session, 'climb');
    climb.hrMax = stopState.stats.hrMax ?? null;
    for (const key of ['gainM', 'lossM', 'altCount', 'distanceM', 'gpsCount', 'hrCount', 'hrSum']) {
      const baseline = stopState.stats[key] ?? 0;
      const current = climb[key] ?? 0;
      if (Number.isFinite(baseline) && Number.isFinite(current) && current >= baseline) {
        const delta = current - baseline;
        climb[key] = baseline;
        rest[key] = (rest[key] || 0) + delta;
      }
    }
    if (stopState.postHrMax > 0) rest.hrMax = Math.max(rest.hrMax || 0, stopState.postHrMax);
  }
  if (stopState) {
    session.current.hrSum = stopState.hrSum;
    session.current.hrCount = stopState.hrCount;
    session.current.hrMax = stopState.hrMax || null;
    if (Number.isFinite(stopState.highestAltitude)) session.current.highestAltitude = stopState.highestAltitude;
    if (Number.isFinite(stopState.lossM) && stopState.lossM >= 0) session.current.lossM = stopState.lossM;
  }
  resumeSession(session, pauseAt);
  const attempt = finishAttempt(session, split);
  // Trace rows are sparse, but their phase labels can still reflect the backdated split.
  if (Array.isArray(session.trace) && Array.isArray(session.tracePhases)) {
    for (let i = 0; i < session.trace.length && i < session.tracePhases.length; i++) {
      const row = session.trace[i];
      const at = Number.isFinite(row?.[0]) ? session.startedAt + row[0] * 1000 : NaN;
      if (session.tracePhases[i] === 'climb' && at >= split && at <= pauseAt) session.tracePhases[i] = 'rest';
    }
  }
  pauseSession(session, pauseAt);
  resumeSession(session, now);
  session.nextPitch = true;
  return attempt;
}
export function finishSession(session, now) {
  assertPhase(session, 'rest', 'approach', 'prep', 'descent');
  if (session.attempts?.some(attempt => attempt.unreviewed === true)) {
    throw new Error('Review detected climbs before finishing the session');
  }
  if (session.phase !== 'rest') transition(session, 'rest', now);
  session.finishedAt = now;
  session.phase = 'finished';
  return session;
}

const MAX_FALL_EVENTS = 12;
function fallEligible(session, attempt) {
  return session && attempt && ((session.mode === 'Indoor' && attempt.discipline === 'lead') ||
    (session.mode === 'Outdoor' && ['lead', 'rock'].includes(attempt.discipline)));
}
function validFallAt(session, attempt, at, end) {
  return Number.isSafeInteger(at) && Number.isFinite(attempt.startedAt) && at >= attempt.startedAt && at <= end &&
    (!Array.isArray(session.pauses) || !session.pauses.some(pause => Array.isArray(pause) &&
      Number.isFinite(pause[0]) && Number.isFinite(pause[1]) && at > pause[0] && at < pause[1]));
}
function validFallEvents(session, attempt, end) {
  const rows = attempt.fallEvents;
  if (!Array.isArray(rows) || rows.length > MAX_FALL_EVENTS) return false;
  let previous = -Infinity;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (!Object.prototype.hasOwnProperty.call(rows, index) || !Array.isArray(row) || row.length !== 2 ||
        !Object.prototype.hasOwnProperty.call(row, 0) || !Object.prototype.hasOwnProperty.call(row, 1) ||
        !validFallAt(session, attempt, row[0], end) || row[0] <= previous || !Number.isFinite(row[1]) || row[1] <= 0) return false;
    previous = row[0];
  }
  return true;
}

// Times are detector confirmations on the wall clock, not individual pitch timings.
export function detectedFalls(session, attempt) {
  if (!fallEligible(session, attempt) || !Number.isFinite(session.startedAt) ||
      !Number.isFinite(attempt.finishedAt) || attempt.startedAt < session.startedAt || attempt.finishedAt <= attempt.startedAt ||
      (Number.isFinite(session.finishedAt) && attempt.finishedAt > session.finishedAt) ||
      !validFallEvents(session, attempt, attempt.finishedAt)) return [];
  return attempt.fallEvents.map(row => ({ at: row[0], metres: row[1] }));
}

export function recordSample(session, sample) {
  if (session.phase === 'paused' || session.phase === 'finished') return false;
  if (session.current && Number.isFinite(sample.altitude)) {
    const current = session.current;
    if (!Number.isFinite(current.startAltitude)) current.startAltitude = sample.altitude;
    if (!Number.isFinite(current.highestAltitude) || sample.altitude > current.highestAltitude) current.highestAltitude = sample.altitude;
  }
  if (SECTION_PHASES.includes(session.phase) && Number.isFinite(sample.altitude)) {
    const stats = phaseStat(session);
    stats.altCount += 1;
    const last = session.phaseAltitude;
    const change = Number.isFinite(last) ? sample.altitude - last : 0;
    if (!Number.isFinite(last) || Math.abs(change) >= 0.5) {
      if (change > 0) stats.gainM += change;
      else stats.lossM += -change;
      session.phaseAltitude = sample.altitude;
      if (session.phase === 'climb' && session.current) {
        session.current.lossM = (session.current.lossM || 0) + Math.max(0, -change);
      }
    }
  }
  if (session.current && Number.isFinite(sample.fallM) && sample.fallM > 0) {
    delete session.belayStop;
    session.current.falls = (session.current.falls || 0) + 1;
    session.current.maxFallM = Math.max(session.current.maxFallM || 0, sample.fallM);
    const attempt = session.current;
    const pauses = session.pauses;
    const resumedAt = Array.isArray(pauses) && pauses.length ? pauses[pauses.length - 1]?.[1] : null;
    if (session.phase === 'climb' && fallEligible(session, attempt) && validFallAt(session, attempt, sample.at, Infinity) &&
        (!Number.isFinite(resumedAt) || sample.at >= resumedAt)) {
      const rows = attempt.fallEvents;
      if (rows === undefined) attempt.fallEvents = [[sample.at, sample.fallM]];
      else if (Array.isArray(rows) && rows.length < MAX_FALL_EVENTS && validFallEvents(session, attempt, sample.at) &&
          (!rows.length || sample.at > rows[rows.length - 1][0])) rows.push([sample.at, sample.fallM]);
    }
  }
  const hr = sample.heartRate;
  if (!Number.isFinite(hr) || hr <= 0) return false;
  if (session.phase === 'climb' && Number.isSafeInteger(session.belayStop?.since)) {
    session.belayStop.postHrMax = Math.max(session.belayStop.postHrMax || 0, hr);
  }
  session.hrSum += hr;
  session.hrCount += 1;
  session.hrMax = session.hrMax === null ? hr : Math.max(session.hrMax, hr);
  if (SECTION_PHASES.includes(session.phase)) {
    const stats = phaseStat(session);
    stats.hrSum += hr;
    stats.hrCount += 1;
    stats.hrMax = stats.hrMax === null ? hr : Math.max(stats.hrMax, hr);
  }
  if (session.mode === 'Outdoor' && session.travelLap && session.travelLap.phase === session.phase) {
    const lap = session.travelLap;
    lap.hrMax = lap.hrMax === null ? hr : Math.max(lap.hrMax, hr);
  }
  if (session.current) {
    session.current.hrSum += hr;
    session.current.hrCount += 1;
    session.current.hrMax = session.current.hrMax === null ? hr : Math.max(session.current.hrMax, hr);
  }
  return true;
}

function traceSource(bpm, source) {
  return Number.isFinite(bpm) && bpm >= 1 && bpm <= 254 && (source === 'strap' || source === 'watch') ? source : null;
}

// Callers provide only fresh sensor values. Missing channels stay independent.

export function recordSensorLog(session, now, sample = {}) {
  if (!session || !Number.isFinite(now) || !Number.isFinite(session.startedAt) || now < session.startedAt || session.phase === 'finished') return false;
  const phase = session.phase === 'paused' ? session.pausedPhase : session.phase;
  if (!SECTION_PHASES.includes(phase)) return false;
  const altitude = Number.isFinite(sample.altitude) ? sample.altitude : null;
  const hr = Number.isFinite(sample.heartRate) && sample.heartRate > 0 && sample.heartRate <= 254 ? sample.heartRate : null;
  const motion = sample.motion && typeof sample.motion === 'object' ? sample.motion : null;
  const accel = motion && Number.isFinite(motion.accel) ? motion.accel : null;
  const gyro = motion && Number.isFinite(motion.gyro) ? motion.gyro : null;
  const impact = motion && motion.impact ? 1 : 0;
  const p = sample.point;
  const gps = sample.gps ? 1 : (p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && (p.lat !== 0 || p.lon !== 0) ? 1 : 0);
  if (altitude === null && hr === null && accel === null && gyro === null && !impact && !gps) return false;
  // Keep debug sensor values but do not persist raw coordinates.
  const row = [Math.round((now - session.startedAt) / 1000 * 10) / 10, altitude, hr, accel, gyro, impact, gps, null, phase];
  const log = session.sensorLog || (session.sensorLog = []);
  const last = log[log.length - 1];
  if (last && last[0] === row[0] && last[1] === row[1] && last[2] === row[2] && last[3] === row[3] && last[4] === row[4] && last[5] === row[5] && last[6] === row[6] && last[7] === row[7] && last[8] === row[8]) return false;
  log.push(row);
  if (log.length > 4000) session.sensorLog = log.slice(log.length - 4000);
  return true;
}
export function recordTrace(session, now, sample = {}) {
  if (!Number.isFinite(now) || now < session.startedAt || ['paused', 'finished'].includes(session.phase) ||
      (Number.isFinite(session.traceSeenAt) && now <= session.traceSeenAt)) return false;
  session.traceSeenAt = now;
  const hr = Number.isFinite(sample.heartRate) && sample.heartRate > 0 ? sample.heartRate : null;
  const altitude = Number.isFinite(sample.altitude) ? sample.altitude : null;
  // Live watches keep the last fix on the page, outside the saved session.
  const anchor = sample.distanceState || session;
  const p = sample.point;
  const geo = p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 &&
    Math.abs(p.lon) <= 180 && (p.lat !== 0 || p.lon !== 0);
  const phase = session.phase;
  if (hr === null && altitude === null && !geo) {
    anchor.phaseGpsPoint = null;
    session.phaseGpsAt = null;
    return false;
  }
  const stats = SECTION_PHASES.includes(phase) ? phaseStat(session, phase) : null;
  if (geo && stats) {
    const previous = anchor.phaseGpsPoint;
    const mountain = mountainTravel(session);
    const threeD = distance3DTravel(session);
    const current = { lat: p.lat, lon: p.lon };
    if (threeD) {
      const pauses = session.pauses;
      const resumedAt = Array.isArray(pauses) && pauses.length ? pauses[pauses.length - 1]?.[1] : null;
      const boundary = Math.max(session.startedAt, session.phaseStartedAt, Number.isFinite(resumedAt) ? resumedAt : session.startedAt);
      current.at = freshTravelTime(sample.fixAt, now) ? sample.fixAt : null;
      current.altAt = sample.altAt;
      current.altitude = current.at !== null && current.at >= boundary && sample.altAt >= boundary
        && freshTravelTime(sample.altAt, now) && altitude !== null && altitude >= -500 && altitude <= 9000 ? altitude : null;
    }
    const timed = threeD && previous && Number.isFinite(previous.at) && Number.isFinite(current.at);
    const wallAge = now - session.phaseGpsAt;
    const age = timed ? current.at - previous.at : wallAge;
    const fresh = Number.isFinite(session.phaseGpsAt) && age <= (mountain ? 10000 : 15000)
      && (!threeD || (wallAge >= 0 && wallAge <= 10000));
    if (previous && session.phaseGpsPhase === phase && fresh && timed && age <= 0) {
      // A repeated poll keeps the original height/time pair, never refreshing it.
      if (age === 0 && previous.lat === p.lat && previous.lon === p.lon) {
        if (current.altitude === null || current.altAt < previous.altAt) previous.altitude = null;
      } else { anchor.phaseGpsPoint = null; session.phaseGpsAt = null; }
    } else if (previous && session.phaseGpsPhase === phase && fresh) {
      const range = rangeTo(previous, p);
      if (range && mountain && (range.metres > 100 || range.metres > age * 0.02)) {
        anchor.phaseGpsPoint = null;
        session.phaseGpsAt = null;
      } else if (range && range.metres >= 3 && range.metres <= 100) {
        const rise = threeD ? travelRise(previous, current) : null;
        if (threeD && Number.isFinite(previous.altAt) && current.altAt < previous.altAt) current.altitude = null;
        stats.distanceM += rise === null ? range.metres : Math.sqrt(range.metres * range.metres + rise * rise);
        stats.gpsCount += 1;
        if (threeD) {
          stats.horizontalM = (stats.horizontalM || 0) + range.metres;
          stats.distance3DCount = (stats.distance3DCount || 0) + (rise === null ? 0 : 1);
        }
        anchor.phaseGpsPoint = current;
        session.phaseGpsAt = now;
      } else if (threeD && range && (range.metres === 0 || travelRise(previous, current) === null)) {
        // Keep sub-threshold horizontal accumulation, but never bridge missing heights.
        previous.altitude = null;
      }
    } else {
      anchor.phaseGpsPoint = current;
      session.phaseGpsAt = now;
      session.phaseGpsPhase = phase;
    }
  } else if (!geo) {
    anchor.phaseGpsPoint = null;
    session.phaseGpsAt = null;
  }
  const storePoint = geo && !sample.distanceState;
  if (!storePoint && hr === null && altitude === null) return session.phaseGpsAt === now;
  const trace = session.trace || (session.trace = []);
  const tracePhases = session.tracePhases || (session.tracePhases = []);
  while (tracePhases.length < trace.length) tracePhases.push(null);
  const seconds = (now - session.startedAt) / 1000;
  const interval = session.traceInterval || 5;
  const last = trace.length ? trace[trace.length - 1][0] : -Infinity;
  const early = (!trace.length || interval <= 5) ? seconds - last < interval :
    Math.floor((seconds - trace[0][0]) / interval) === Math.floor((last - trace[0][0]) / interval);
  if (early) {
    // A new observed peak can land between scheduled rows on long recordings.
    if (interval <= 5 || hr === null || hr > 254 || hr < session.hrMax) return false;
    for (let i = trace.length - 1; i >= 0; i--) {
      if (trace[i][1] >= hr && trace[i][1] <= 254) return false;
    }
  }
  const source = traceSource(hr, sample.hrSource);
  let sources = Array.isArray(session.traceHrSources) ? session.traceHrSources : null;
  if (!sources && source !== null) sources = session.traceHrSources = Array(trace.length).fill(null);
  else if (!sources) delete session.traceHrSources;
  if (sources) {
    if (sources.length !== trace.length) {
      sources.length = trace.length;
      for (let index = 0; index < trace.length; index++) sources[index] = traceSource(trace[index] && trace[index][1], sources[index]);
    }
    sources.push(source);
  }
  trace.push([seconds, hr, altitude, storePoint ? Math.round(p.lat * 1e6) / 1e6 : null, storePoint ? Math.round(p.lon * 1e6) / 1e6 : null]);
  tracePhases.push(SECTION_PHASES.includes(phase) ? phase : null);
  const cuts = session.mode === 'Outdoor' && phase === 'descent' && session.descentCuts;
  if (cuts && cuts.length && now > cuts[cuts.length - 1][0]) cuts.push(descentCut(session, now));
  if (trace.length > 240) {
    // Keep actual rows, including their time, GPS and source. Never splice a
    // peak value into another observation to fit the coarser interval.
    let peak = -1, high = -1, low = -1;
    for (let i = 0; i < trace.length; i++) {
      const [, bpm, height] = trace[i];
      if (bpm > 0 && bpm <= 254 && (peak < 0 || bpm > trace[peak][1])) peak = i;
      if (!Number.isFinite(height)) continue;
      if (high < 0 || height > trace[high][2]) high = i;
      if (low < 0 || height < trace[low][2]) low = i;
    }
    // Preserve the regular cadence even when an extra peak survives a pass.
    const retained = new Set([peak, high, low, trace.length - 1]);
    let next = trace[0][0];
    for (let i = 0; i < trace.length; i++) {
      if (trace[i][0] < next) continue;
      retained.add(i);
      next = trace[i][0] + interval * 2;
      i++; // Also halve sparse traces where every observation already exceeds the interval.
    }
    const keep = (_, i) => retained.has(i);
    session.trace = trace.filter(keep);
    session.tracePhases = tracePhases.filter(keep);
    if (sources) session.traceHrSources = sources.filter(keep);
    session.traceInterval = interval * 2;
    if (cuts) {
      const times = new Set(session.trace.map(row => Math.round(session.startedAt + row[0] * 1000)));
      session.descentCuts = cuts.filter((row, index) => index === 0 || times.has(row[0]));
    }
  }
  return true;
}
export function updateAttempt(session, index, changes) {
  const attempt = session.attempts[index];
  if (!attempt) throw new Error('Attempt not found');
  if (changes.style !== undefined && !styles.includes(changes.style)) throw new Error('Invalid style');
  if (changes.ascentM !== undefined && !Number.isFinite(changes.ascentM)) throw new Error('Invalid ascent');
  Object.assign(attempt, changes);
  if (changes.style !== undefined) attempt.send = changes.style !== 'Attempt';
  return attempt;
}
export function removeAttempt(session, index) {
  if (index < 0 || index >= session.attempts.length) throw new Error('Attempt not found');
  const [removed] = session.attempts.splice(index, 1);
  if (Number.isInteger(removed.routeIndex) && session.selectedRoute?.routeIndex === removed.routeIndex) {
    delete session.selectedRoute;
    delete session.nextPitch;
    session.grade = session.current?.grade ?? null;
  }
  return removed;
}
export function getTotals(session, now) {
  if (session.phase === 'paused') now = session.pausedAt;
  const totalDuration = activeElapsed(session, session.finishedAt === null ? now : session.finishedAt);
  const completedClimbTime = session.attempts.reduce((sum, attempt) => sum + attempt.duration, 0);
  const currentClimbTime = session.current ? now - session.current.startedAt - session.current.pausedMs : 0;
  const climbs = completedClimbTime + currentClimbTime;
  const imported = session.imported || {};
  let heartRateAvg = Number.isFinite(imported.avgHeartRate) ? imported.avgHeartRate : session.hrCount ? session.hrSum / session.hrCount : null;
  let heartRateMax = Number.isFinite(imported.maxHeartRate) ? imported.maxHeartRate : session.hrMax;
  if (heartRateAvg != null && heartRateMax != null && heartRateAvg > heartRateMax) {
    if (Number.isFinite(imported.avgHeartRate) && !Number.isFinite(imported.maxHeartRate)) heartRateMax = null;
    if (Number.isFinite(imported.maxHeartRate) && !Number.isFinite(imported.avgHeartRate)) heartRateAvg = null;
  }
  const totals = { totalDuration, climb: climbs, approach: session.durations.approach, prep: session.durations.prep, descent: session.durations.descent,
    rest: Math.max(0, totalDuration - climbs - session.durations.approach - session.durations.prep - session.durations.descent), routes: new Set(session.attempts.map(a => a.routeIndex)).size,
    pitches: session.attempts.reduce((count, attempt) => count + attempt.pitchCount, 0), sends: 0, styles: {}, grades: {}, hardest: {}, ascentM: 0, ascentCount: 0, falls: 0, maxFallM: null,
    heartRateAvg, heartRateMax };
  const phase = session.phase === 'paused' ? session.pausedPhase : session.phase;
  if (['approach', 'prep', 'descent'].includes(phase)) {
    const elapsed = now - session.phaseStartedAt;
    totals[phase] += elapsed;
    totals.rest = Math.max(0, totals.rest - elapsed);
  }
  for (const attempt of session.attempts) {
    if (attempt.send) totals.sends += 1;
    totals.styles[attempt.style] = (totals.styles[attempt.style] || 0) + 1;
    if (attempt.send && attempt.grade && attempt.system) {
      const key = `${attempt.system}:${attempt.grade}`;
      totals.grades[key] = (totals.grades[key] || 0) + 1;
      const previous = totals.hardest[attempt.system];
      if (!previous || gradeRank(attempt.system, attempt.grade) > gradeRank(attempt.system, previous)) totals.hardest[attempt.system] = attempt.grade;
    }
    if (Number.isFinite(attempt.ascentM)) {
      totals.ascentM += attempt.ascentM;
      totals.ascentCount += 1;
    }
    totals.falls += attempt.falls || 0;
    if (Number.isFinite(attempt.maxFallM)) totals.maxFallM = Math.max(totals.maxFallM || 0, attempt.maxFallM);
  }
  return totals;
}
export function serializeSession(session) { return JSON.stringify(session); }
export function restoreSession(json) { return JSON.parse(json); }
