import { getTotals } from './session.js';

function setting(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max ? value : 0;
}
function positive(value) { return Number.isFinite(value) && value > 0 ? value : 0; }

// Preserve the fired latch: only an in-range sample rearms an HR alert.
export function resetAlertContinuity(session) {
  const hr = session && session.activityAlerts && session.activityAlerts.hr;
  if (!hr) return;
  delete hr.at;
  delete hr.since;
  delete hr.side;
}
function heartAlert(session, state, now, low, high, hr, hrAt) {
  const config = `${low}:${high}`;
  if (state.hrConfig !== config) { state.hrConfig = config; state.hr = {}; }
  const sample = state.hr;
  const pauses = session.pauses || [];
  const resumedAt = pauses.length ? pauses[pauses.length - 1][1] : session.startedAt;
  if ((!low && !high) || !Number.isFinite(hr) || hr < 1 || hr > 254 ||
      !Number.isFinite(hrAt) || hrAt < resumedAt || hrAt > now || now - hrAt > 5000) {
    resetAlertContinuity(session);
    return null;
  }
  if (sample.at === hrAt) return null;
  if (Number.isFinite(sample.at) && hrAt < sample.at) {
    resetAlertContinuity(session);
    return null;
  }
  const side = low && hr < low ? 'low' : high && hr > high ? 'high' : null;
  if (!side) {
    state.hr = { at: hrAt, fired: false };
    return null;
  }
  if (sample.side !== side || !Number.isFinite(sample.at) || hrAt - sample.at > 5000) sample.since = hrAt;
  sample.side = side;
  sample.at = hrAt;
  if (!sample.fired && hrAt - sample.since >= 5000) {
    sample.fired = true;
    return { message: `${side === 'low' ? 'Low' : 'High'} HR ${Math.round(hr)} bpm`, cue: side === 'low' ? 'hr-low' : 'hr-high' };
  }
  return null;
}

// Called on foreground ticks with a canonical activity profile's alerts object.
// Counters advance even when another simultaneous crossing wins the display.
export function activityAlert(session, now, alerts = {}, hr, hrAt, onCue) {
  if (!session || !Number.isFinite(now) || now < session.startedAt) return null;
  const config = alerts || {};
  const low = setting(config.lowHr, 30, 240);
  const high = setting(config.highHr, 30, 240);
  const timeInterval = setting(config.timeMinutes, 1, 1440);
  const distanceInterval = setting(config.distanceM, 1, 100000);
  const ascentInterval = setting(config.ascentM, 1, 100000);
  if (!session.activityAlerts && !low && !high && !timeInterval && !distanceInterval && !ascentInterval) return null;
  const state = session.activityAlerts || (session.activityAlerts = { intervals: {} });
  if (!state.intervals) state.intervals = {};
  if (session.phase === 'paused' || session.phase === 'finished' || session.finishedAt != null ||
      Number.isFinite(session.backgroundAt)) {
    state.baseline = true;
    resetAlertContinuity(session);
    return null;
  }
  const interrupted = state.baseline || (Number.isFinite(state.now) && now < state.now) ||
    (state.pausedMs !== undefined && state.pausedMs !== session.pausedMs) ||
    (state.backgroundSeenAt !== undefined && state.backgroundSeenAt !== (session.backgroundSeenAt || 0));
  if (interrupted) resetAlertContinuity(session);
  state.baseline = false;
  state.now = now;
  state.pausedMs = session.pausedMs;
  state.backgroundSeenAt = session.backgroundSeenAt || 0;
  const heart = heartAlert(session, state, now, low, high, hr, hrAt);
  let message = heart ? heart.message : null, cue = heart ? heart.cue : null;
  const time = positive(now - session.startedAt - (session.pausedMs || 0)) / 60000;
  const distance = Object.keys(session.phaseStats || {}).reduce((total, phase) =>
    total + positive(session.phaseStats[phase].distanceM), 0);
  let ascent = 0;
  if (ascentInterval) {
    ascent = positive(getTotals(session, now).ascentM);
    const current = session.current;
    if (current && Number.isFinite(current.startAltitude) && Number.isFinite(current.highestAltitude)) {
      ascent += positive(current.highestAltitude - current.startAltitude);
    }
  }
  const values = [
    ['timeMinutes', timeInterval, time, 'Active', 'time'],
    ['distanceM', distanceInterval, distance, 'Distance', 'distance'],
    ['ascentM', ascentInterval, ascent, 'Ascent', 'ascent']
  ];
  for (const [key, interval, value, label, id] of values) {
    const index = interval ? Math.floor(value / interval) : 0;
    const previous = state.intervals[key];
    if (!previous || previous.setting !== interval) {
      state.intervals[key] = { setting: interval, index };
      continue;
    }
    if (interrupted) {
      previous.index = Math.max(previous.index, index);
      continue;
    }
    if (index > previous.index) {
      previous.index = index;
      if (!message && interval) {
        const milestone = index * interval;
        const amount = key === 'timeMinutes' ? `${milestone} min` :
          milestone >= 1000 ? `${Math.floor(milestone / 100) / 10} km` : `${milestone} m`;
        message = `${label} ${amount}`;
        cue = id;
      }
    }
  }
  if (message && typeof onCue === 'function') { try { onCue(cue); } catch (_) {} }
  return message;
}
