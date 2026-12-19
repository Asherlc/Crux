import { validFix, rangeTo } from './outdoor.js';
import { localDay } from './analytics.js';
import { travelLapStats, travelRise } from './session.js';

const WINDOW = 10000;
const FRESH = 5000;
const fields = ['travelSpeed', 'travelPace', 'cadence', 'stride', 'slope', 'travelVertical',
  'meanSpeed', 'meanPace', 'meanCadence', 'meanStride', 'meanVertical', 'maxSpeed',
  'lapCount', 'lapTime', 'lapDistance', 'lapHR', 'lapGain', 'lapLoss',
  'lapSpeed', 'lapPace', 'lapCadence', 'lapStride', 'lapVertical',
  'prevTime', 'prevSpeed', 'prevPace', 'prevHR', 'prevGain', 'prevLoss'];
const finite = (value, min = -Infinity, max = Infinity) => Number.isFinite(value) && value >= min && value <= max;
const nullable = value => Number.isFinite(value) ? value : null;
const fresh = (at, now) => Number.isFinite(at) && at <= now && now - at <= FRESH;
const active = (s, now) => s && s.mode === 'Outdoor' && s.mountain === true &&
  ['approach', 'descent'].includes(s.phase) && s.finishedAt == null && s.pausedAt == null &&
  !Number.isFinite(s.backgroundAt) && Number.isFinite(now) && Number.isFinite(s.startedAt) && now >= s.startedAt &&
  Number.isFinite(s.phaseStartedAt) && now >= s.phaseStartedAt &&
  (s.pausedMs === undefined || finite(s.pausedMs, 0));
const matches = (s, state) => state && state.owner === s && state.phase === s.phase &&
  state.phaseAt === s.phaseStartedAt && state.pausedMs === s.pausedMs && state.lap === s.travelLap;

export function motionValues(motion) {
  const m = motion || {};
  const distance = finite(m.distanceM, 0) && finite(m.speedMs, Number.MIN_VALUE);
  return {
    speed: distance ? nullable(m.distanceM / m.speedMs * 3600) : null,
    pace: distance && m.distanceM > 0 ? nullable(m.speedMs / m.distanceM) : null,
    cadence: finite(m.cadenceSteps, 0) && finite(m.cadenceMs, Number.MIN_VALUE) ? nullable(m.cadenceSteps / m.cadenceMs * 60000) : null,
    stride: finite(m.strideM, 0) && finite(m.strideSteps, Number.MIN_VALUE) ? nullable(m.strideM / m.strideSteps) : null,
    vertical: finite(m.verticalM) && finite(m.verticalMs, Number.MIN_VALUE) ? nullable(m.verticalM / m.verticalMs * 3600000) : null,
    maxSpeed: finite(m.maxSpeed, 0) ? m.maxSpeed : null,
  };
}
function interruptAlert(state, key) {
  const entry = state.alerts && state.alerts[key];
  if (entry) { delete entry.at; delete entry.since; delete entry.side; }
}
function reset(state) {
  for (const key of ['gps', 'alt', 'steps', 'gpsSeenAt', 'altSeenAt', 'gpsSince', 'altSince', 'gpsWindow', 'stepWindow', 'strideWindow', 'altWindow', 'slopeWindow']) delete state[key];
  interruptAlert(state, 'speed');
  interruptAlert(state, 'cadence');
}
function append(state, key, segment, now) {
  const rows = state[key] || (state[key] = []);
  while (rows.length && rows[0].from < now - WINDOW) rows.shift();
  rows.push(segment);
  if (rows.length > 20) rows.shift();
}
function addMotion(session, deltas) {
  for (const target of [session, session.travelLap && session.travelLap.phase === session.phase ? session.travelLap : null]) {
    if (!target) continue;
    if (!target.motion || typeof target.motion !== 'object' || Array.isArray(target.motion)) target.motion = {};
    const motion = target.motion;
    for (const key of Object.keys(deltas)) {
      const previous = finite(motion[key], key === 'verticalM' ? -Infinity : 0) ? motion[key] : 0;
      const value = key === 'maxSpeed' ? Math.max(previous, deltas[key]) : previous + deltas[key];
      if (Number.isFinite(value)) motion[key] = value;
    }
  }
}

export function sampleMountain(session, state, now, sample = {}) {
  if (!state || typeof state !== 'object') return false;
  if (!active(session, now)) {
    reset(state);
    if (Number.isFinite(now)) { state.now = now; state.since = now; }
    else { delete state.owner; delete state.now; delete state.since; }
    return false;
  }
  if (!matches(session, state)) {
    const lapAt = session.travelLap && session.travelLap.startedAt;
    const shared = state.owner === session && state.phase === session.phase && state.phaseAt === session.phaseStartedAt &&
      state.pausedMs === session.pausedMs && state.lap && state.lap !== session.travelLap &&
      lapAt === state.now && fresh(lapAt, now);
    const gps = shared && state.gps && state.gps.at === lapAt ? state.gps : null;
    const alt = shared && state.alt && state.alt.at === lapAt ? state.alt : null;
    const steps = shared && state.steps && state.steps.at === lapAt ? state.steps : null;
    if (state.owner !== session) delete state.alerts;
    reset(state);
    state.owner = session; state.phase = session.phase; state.phaseAt = session.phaseStartedAt;
    state.pausedMs = session.pausedMs; state.lap = session.travelLap; state.since = shared ? lapAt : now;
    if (gps) {
      state.gps = gps; state.gpsSeenAt = lapAt;
      if (!steps || gps.stepAt !== lapAt) gps.steps = null;
      if (!alt || gps.altAt !== lapAt) gps.altitude = null;
    }
    if (alt) { state.alt = alt; state.altSeenAt = lapAt; }
    if (steps) state.steps = steps;
    if (shared) state.now = lapAt;
    else delete state.now;
  }
  if (Number.isFinite(state.now) && now <= state.now) {
    if (now < state.now) { reset(state); state.since = state.now; }
    return false;
  }
  state.now = now;
  const { steps, altitude, altAt, point, fixAt } = sample;
  const pauses = session.pauses;
  const resumedAt = Array.isArray(pauses) && pauses.length ? pauses[pauses.length - 1]?.[1] : null;
  const boundary = Math.max(state.since, session.phaseStartedAt,
    finite(session.travelLap && session.travelLap.startedAt) ? session.travelLap.startedAt : 0,
    finite(resumedAt) ? resumedAt : 0);
  if (now < boundary) { reset(state); return false; }
  const stepValid = Number.isSafeInteger(steps) && steps >= 0;
  const altValid = finite(altitude, -500, 9000) && fresh(altAt, now) && altAt >= Math.max(boundary, state.altSince || 0);
  const gpsValid = validFix(point) && fresh(fixAt, now) && fixAt >= Math.max(boundary, state.gpsSince || 0);
  let changed = false;
  if (stepValid) {
    const before = state.steps;
    if (before) {
      const dt = now - before.at, delta = steps - before.value;
      if (dt > 0 && dt <= WINDOW && localDay(now) === localDay(before.at) && delta >= 0 && delta / dt * 60000 <= 400) {
        append(state, 'stepWindow', { from: before.at, to: now, steps: delta }, now);
        addMotion(session, { cadenceSteps: delta, cadenceMs: dt }); changed = true;
      } else {
        state.stepWindow = []; state.strideWindow = [];
        if (state.gps) state.gps.steps = null;
        interruptAlert(state, 'cadence');
      }
    }
    state.steps = { at: now, value: steps };
  } else {
    state.steps = null; state.stepWindow = []; state.strideWindow = [];
    if (state.gps) state.gps.steps = null;
    interruptAlert(state, 'cadence');
  }

  if (!altValid) {
    if (state.alt || state.altSince === undefined) state.altSince = now;
    state.alt = null; state.altWindow = []; state.slopeWindow = [];
    if (state.gps) state.gps.altitude = null;
  }
  else if (state.altSeenAt === undefined || altAt > state.altSeenAt) {
    const before = state.alt;
    state.altSeenAt = altAt;
    if (before) {
      const dt = altAt - before.at, rise = altitude - before.value;
      if (dt > 0 && dt <= WINDOW && Math.abs(rise) <= 50 && Math.abs(rise) / dt * 1000 <= 5) {
        append(state, 'altWindow', { from: before.at, to: altAt, rise }, now);
        addMotion(session, { verticalM: rise, verticalMs: dt }); changed = true;
      } else {
        state.altWindow = []; state.slopeWindow = [];
        if (state.gps) state.gps.altitude = null;
      }
    }
    state.alt = { at: altAt, value: altitude };
  } else if (altAt < state.altSeenAt) {
    state.altSince = now; state.alt = null; state.altWindow = []; state.slopeWindow = [];
    if (state.gps) state.gps.altitude = null;
  }

  if (!gpsValid) {
    if (state.gps || state.gpsSince === undefined) state.gpsSince = now;
    state.gps = null; state.gpsWindow = []; state.strideWindow = []; state.slopeWindow = [];
    interruptAlert(state, 'speed');
  }
  else if (state.gpsSeenAt === undefined || fixAt > state.gpsSeenAt) {
    const before = state.gps;
    state.gpsSeenAt = fixAt;
    const aligned = now - fixAt <= 2000;
    const current = { at: fixAt, point: { lat: point.lat, lon: point.lon },
      steps: stepValid && aligned ? steps : null, stepAt: now,
      altitude: altValid && Math.abs(altAt - fixAt) <= 2000 ? altitude : null, altAt };
    if (before) {
      const dt = fixAt - before.at;
      const horizontal = rangeTo(before.point, current.point).metres;
      if (dt > 0 && dt <= WINDOW && horizontal <= 100 && horizontal / dt * 1000 <= 20) {
        const rise = travelRise(before, current);
        const metres = session.distance3D === true && horizontal > 0 && rise !== null ?
          Math.hypot(horizontal, rise) : horizontal;
        append(state, 'gpsWindow', { from: before.at, to: fixAt, metres }, now);
        addMotion(session, { distanceM: metres, speedMs: dt, maxSpeed: metres / dt * 3600 }); changed = true;
        const delta = current.steps - before.steps, stepDt = now - before.stepAt;
        if (before.steps !== null && current.steps !== null && localDay(now) === localDay(before.stepAt)
            && Math.abs(stepDt - dt) <= 2000 && delta >= 0 && stepDt > 0 && delta / stepDt * 60000 <= 400) {
          if (delta > 0) {
            append(state, 'strideWindow', { from: before.at, to: fixAt, metres, steps: delta }, now);
            addMotion(session, { strideM: metres, strideSteps: delta });
          }
        } else state.strideWindow = [];
        if (rise !== null) {
          append(state, 'slopeWindow', { from: before.at, to: fixAt, metres: horizontal, rise }, now);
        } else state.slopeWindow = [];
      } else {
        state.gpsWindow = []; state.strideWindow = []; state.slopeWindow = [];
        interruptAlert(state, 'speed');
      }
    }
    state.gps = current;
  } else if (fixAt < state.gpsSeenAt) {
    state.gpsSince = now; state.gps = null; state.gpsWindow = []; state.strideWindow = []; state.slopeWindow = [];
    interruptAlert(state, 'speed');
  }
  return changed;
}
function windowValue(state, key, now) {
  let ms = 0, metres = 0, steps = 0, rise = 0, at = -Infinity;
  for (const row of state[key] || []) {
    if (row.from < now - WINDOW || row.to > now) continue;
    ms += row.to - row.from;
    metres += row.metres || 0; steps += row.steps || 0; rise += row.rise || 0;
    at = row.to;
  }
  return ms > 0 && fresh(at, now) ? { ms, metres, steps, rise, at } : null;
}
export function mountainValues(session, state, now) {
  const result = {};
  for (const key of fields) result[key] = null;
  if (!session || session.mode !== 'Outdoor' || session.mountain !== true) return result;
  const overall = motionValues(session.motion);
  Object.assign(result, { meanSpeed: overall.speed, meanPace: overall.pace, meanCadence: overall.cadence,
    meanStride: overall.stride, meanVertical: overall.vertical, maxSpeed: overall.maxSpeed });
  const laps = Array.isArray(session.travelLaps) ? session.travelLaps : [];
  result.lapCount = laps.length;
  const lap = travelLapStats(session, now);
  if (lap) {
    const values = motionValues(lap.motion);
    Object.assign(result, { lapTime: finite(lap.duration, 0) ? lap.duration : null,
      lapDistance: finite(lap.distanceM, 0) ? lap.distanceM : null,
      lapHR: finite(lap.avgHeartRate, 1, 254) ? lap.avgHeartRate : null,
      lapGain: finite(lap.gainM, 0) ? lap.gainM : null, lapLoss: finite(lap.lossM, 0) ? lap.lossM : null,
      lapSpeed: values.speed, lapPace: values.pace, lapCadence: values.cadence, lapStride: values.stride, lapVertical: values.vertical });
  }
  const previous = laps[laps.length - 1];
  if (previous && ['approach', 'descent'].includes(previous.phase) && finite(previous.duration, Number.MIN_VALUE)) {
    const values = motionValues(previous.motion);
    Object.assign(result, { prevTime: previous.duration, prevSpeed: values.speed, prevPace: values.pace,
      prevHR: finite(previous.avgHeartRate, 1, 254) ? previous.avgHeartRate : null,
      prevGain: finite(previous.gainM, 0) ? previous.gainM : null, prevLoss: finite(previous.lossM, 0) ? previous.lossM : null });
  }
  if (!active(session, now) || !matches(session, state) || !fresh(state.now, now)) return result;
  const gps = windowValue(state, 'gpsWindow', now), steps = windowValue(state, 'stepWindow', now);
  const stride = windowValue(state, 'strideWindow', now), altitude = windowValue(state, 'altWindow', now);
  const slope = windowValue(state, 'slopeWindow', now);
  if (gps) { result.travelSpeed = gps.metres / gps.ms * 3600; result.travelPace = gps.metres > 0 ? gps.ms / gps.metres : null; }
  if (steps) result.cadence = steps.steps / steps.ms * 60000;
  if (stride && stride.steps > 0) result.stride = stride.metres / stride.steps;
  if (altitude) result.travelVertical = altitude.rise / altitude.ms * 3600000;
  if (slope && slope.metres >= 5) result.slope = slope.rise / slope.metres * 100;
  return result;
}

export function mountainAlert(session, state, now, alerts = {}, onCue) {
  if (!state || !active(session, now) || !matches(session, state) || !fresh(state.now, now)) {
    if (state) { interruptAlert(state, 'speed'); interruptAlert(state, 'cadence'); }
    return null;
  }
  let message = null, cue = null;
  for (const [key, lowKey, highKey, max, unit] of [
    ['speed', 'lowSpeed', 'highSpeed', 60, 'km/h'],
    ['cadence', 'lowCadence', 'highCadence', 300, 'steps/min'],
  ]) {
    const setting = value => Number.isInteger(value) && value >= 1 && value <= max ? value : 0;
    let low = setting(alerts && alerts[lowKey]), high = setting(alerts && alerts[highKey]);
    if (low && high && low >= high) low = high = 0;
    if (!state.alerts && !low && !high) continue;
    if (!state.alerts) state.alerts = {};
    const config = `${low}:${high}`;
    if (!state.alerts[key] || state.alerts[key].config !== config) state.alerts[key] = { config };
    const entry = state.alerts[key];
    const window = low || high ? windowValue(state, key === 'speed' ? 'gpsWindow' : 'stepWindow', now) : null;
    const value = window ? key === 'speed' ? window.metres / window.ms * 3600 : window.steps / window.ms * 60000 : null;
    if ((!low && !high) || value === null || !window) { delete entry.at; delete entry.since; delete entry.side; continue; }
    if (entry.at === window.at) continue;
    const side = low && value < low ? 'Low' : high && value > high ? 'High' : null;
    if (!side) { entry.fired = false; delete entry.since; entry.side = null; entry.at = window.at; continue; }
    if (entry.side !== side || !Number.isFinite(entry.at) || window.at < entry.at || window.at - entry.at > FRESH) entry.since = now;
    entry.side = side; entry.at = window.at;
    if (!entry.fired && window.at - entry.since >= 5000) {
      entry.fired = true;
      if (!message) {
        message = `${side} ${key === 'speed' ? 'speed' : 'cadence'} ${key === 'speed' ? Math.round(value * 10) / 10 : Math.round(value)} ${unit}`;
        cue = key + '-' + side.toLowerCase();
      }
    }
  }
  if (message && typeof onCue === 'function') { try { onCue(cue); } catch (_) {} }
  return message;
}
