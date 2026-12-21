import { validFix } from '../common/outdoor.js';
import { locatedPauses } from '../common/navigation.js';

const PHASES = { approach: '#72dce8', prep: '#c7a5ff', climb: '#b9f36b', rest: '#90a4b7', descent: '#ff887a' };
const TRACK_PHASES = Object.keys(PHASES);
const knownPhase = phase => Object.prototype.hasOwnProperty.call(PHASES, phase);
const measuredHR = value => Number.isFinite(value) && value > 0 && value <= 254 ? value : null;

function recordedRows(session, effort = false) {
  if (!session) return null;
  const spatial = ['Outdoor', 'Boulder'].includes(session.mode);
  if (!effort && !spatial) return null;
  const pauseLocationsKnown = locatedPauses(session);
  const raw = Array.isArray(session.trace) ? session.trace.slice(0, 240) : [];
  const seconds = Number.isFinite(session.finishedAt) && Number.isFinite(session.startedAt)
    ? Math.max(0, (session.finishedAt - session.startedAt) / 1000)
    : raw.reduce((max, p) => Array.isArray(p) && Number.isFinite(p[0]) ? Math.max(max, p[0]) : max, 0);
  const pauses = (Array.isArray(session.pauses) ? session.pauses : []).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] >= p[0])
    .map(p => [(p[0] - session.startedAt) / 1000, (p[1] - session.startedAt) / 1000]);
  const sources = effort && Array.isArray(session.trace) && Array.isArray(session.traceHrSources) && session.traceHrSources.length === session.trace.length
    ? session.traceHrSources : null;
  let previousTime = -1;
  const rows = raw.map((p, index) => {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || p[0] < 0 || p[0] > seconds || p[0] <= previousTime) return null;
    previousTime = p[0];
    if (pauses.some(pause => p[0] >= pause[0] && p[0] < pause[1])) return null;
    const recordedPhase = knownPhase((session.tracePhases || [])[index]) ? session.tracePhases[index] : 'recorded';
    const geo = { lat: p[3], lon: p[4] };
    const row = { time: p[0], geo: validFix(geo) && spatial ? geo : null,
      altitude: Number.isFinite(p[2]) ? p[2] : null, phase: recordedPhase };
    if (effort) {
      row.index = index;
      row.bpm = measuredHR(p[1]);
      const source = sources && Object.prototype.hasOwnProperty.call(sources, index) ? sources[index] : null;
      row.source = row.bpm !== null && (source === 'watch' || source === 'strap') ? source : null;
    }
    return row;
  });
  return { seconds, pauses, rows, pauseLocationsKnown };
}

export function effortProfile(session, phase = null) {
  if (!session || !Number.isFinite(session.startedAt) || !Number.isFinite(session.finishedAt)
      || !Number.isFinite(session.finishedAt - session.startedAt) || session.finishedAt < session.startedAt
      || (phase !== null && phase !== 'recorded' && !knownPhase(phase))) return null;
  const recorded = recordedRows(session, true);
  const samples = recorded.rows.filter(row => row && (phase === null || row.phase === phase)
    && (row.bpm !== null || row.altitude !== null));
  if (!samples.length) return null;
  let peak = -1, high = -1;
  samples.forEach((sample, index) => {
    if (sample.bpm !== null && (peak < 0 || sample.bpm > samples[peak].bpm)) peak = index;
    if (sample.altitude !== null && (high < 0 || sample.altitude > samples[high].altitude)) high = index;
  });
  return { seconds: recorded.seconds, samples, peak, high, pauseLocationsKnown: recorded.pauseLocationsKnown,
    truncated: Array.isArray(session.trace) && session.trace.length > 240 };
}

export function effortAttempt(session, sample) {
  if (!session || !sample || !['climb', 'recorded'].includes(sample.phase)
      || !Number.isFinite(session.startedAt) || !Number.isFinite(session.finishedAt) || !Number.isFinite(sample.time)
      || sample.time < 0 || !Array.isArray(session.attempts)) return -1;
  const at = session.startedAt + sample.time * 1000;
  if (!Number.isFinite(at) || at < session.startedAt || at > session.finishedAt || !locatedPauses(session)
      || (Array.isArray(session.pauses) && session.pauses.some(p => Array.isArray(p) && at >= p[0] && at < p[1]))) return -1;
  let found = -1;
  for (let i = 0; i < session.attempts.length; i++) {
    const attempt = session.attempts[i];
    if (!attempt || !Number.isFinite(attempt.startedAt) || !Number.isFinite(attempt.finishedAt)
        || attempt.startedAt < session.startedAt || attempt.finishedAt > session.finishedAt
        || attempt.finishedAt <= attempt.startedAt || at < attempt.startedAt || at > attempt.finishedAt) continue;
    if (found >= 0) return -1;
    found = i;
  }
  return found;
}

export function trackPhases(session) {
  const recorded = recordedRows(session);
  return recorded ? TRACK_PHASES.filter(phase => recorded.rows.some(row => row && row.phase === phase && (row.geo || row.altitude !== null))) : [];
}

export function trackModel(session) {
  const record = recordedRows(session);
  if (!record) return null;
  return { rows: record.rows, heights: record.rows.filter(row => row && row.altitude !== null) };
}
