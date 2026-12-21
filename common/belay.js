export const validBelayAltitude = value => Number.isFinite(value) && value >= -500 && value <= 9000;

export function belayMoved(previous, altitude, elapsed) {
  return !validBelayAltitude(altitude) || !Number.isFinite(elapsed) || elapsed < 0 || elapsed > 5000 ||
    Math.abs(altitude - previous) > 2 + elapsed * 0.005;
}

export function highStop(startAltitude, highestAltitude, altitude) {
  return altitude - startAltitude >= 6 && altitude >= highestAltitude - 2;
}

export function stableStop(previousHeight, altitude, tolerance = 1.5) {
  return Math.abs(altitude - previousHeight) <= tolerance;
}

export function stoppedHigh(since, sampleAt, now) {
  return Number.isFinite(since) && Number.isFinite(sampleAt) && Number.isFinite(now) && now >= sampleAt &&
    now - sampleAt <= 5000 && sampleAt >= since && sampleAt - since >= 3000;
}

// Both recorders keep this state only while following the same pitch.
export function observeStop(state, attempt, now, altitude) {
  if (belayMoved(state.last, altitude, now - state.at)) return false;
  state.at = now;
  state.last = altitude;
  if (state.ready) return !attempt && stableStop(state.height, altitude, 3);
  if (!attempt) return false;
  if (!highStop(attempt.startAltitude, attempt.highestAltitude, altitude)) {
    state.since = null;
  } else if (state.since === null || !stableStop(state.height, altitude)) {
    state.since = now;
    state.height = altitude;
  }
  return true;
}

// A live belay stop is deliberately separate from the legacy post-attempt hint.
function belayEligible(session) {
  return session?.mode === 'Outdoor' && ['lead', 'top-rope', 'rock'].includes(session.current?.discipline) &&
    validBelayAltitude(session.current?.startAltitude) && validBelayAltitude(session.current?.highestAltitude);
}

function validBelayState(state) {
  return state && (state.since === null || Number.isSafeInteger(state.since)) && Number.isSafeInteger(state.at) &&
    validBelayAltitude(state.last) && validBelayAltitude(state.height) &&
    (state.since === null || (state.since <= state.at && Number.isFinite(state.hrSum) &&
      Number.isFinite(state.hrCount) && Number.isFinite(state.hrMax)));
}

export function trackBelay(session, now, altitude) {
  const attempt = session && session.current;
  const eligible = belayEligible(session) && session.phase === 'climb' && Number.isSafeInteger(now) && now >= attempt.startedAt;
  let state = session?.belayStop;
  if (!eligible) {
    if (session) delete session.belayStop;
    return;
  }
  if (state && !validBelayState(state)) {
    delete session.belayStop;
    state = null;
  }
  if (!state) state = session.belayStop = { since: null, at: now, last: altitude, height: altitude, ready: false };
  const previousSince = state.since;
  if (!observeStop(state, attempt, now, altitude)) {
    delete session.belayStop;
    return;
  }
  if (state.since !== previousSince) {
    if (state.since === null) {
      state.stats = null;
      state.hrSum = state.hrCount = state.hrMax = state.postHrMax = 0;
    } else {
      state.stats = { ...(session.phaseStats?.climb || {}) };
      state.hrSum = attempt.hrSum || 0;
      state.hrCount = attempt.hrCount || 0;
      state.hrMax = attempt.hrMax || 0;
      state.highestAltitude = attempt.highestAltitude;
      state.lossM = attempt.lossM || 0;
      state.postHrMax = 0;
    }
  }
}

export function possibleBelayAt(session, now) {
  const state = session?.belayStop;
  const paused = session?.phase === 'paused';
  const at = paused ? session.pausedAt : now;
  if (!belayEligible(session) || (paused ? session.pausedPhase : session.phase) !== 'climb' ||
      !Number.isSafeInteger(at) || !validBelayState(state) || !Number.isSafeInteger(state.since) ||
      state.since <= session.current.startedAt || state.at > at || at - state.at > 5000 ||
      state.at - state.since < 180000 || state.ready ||
      !highStop(session.current.startAltitude, session.current.highestAltitude, state.last) ||
      !stableStop(state.height, state.last)) return null;
  const pauses = session.pauses;
  const lastResume = Array.isArray(pauses) && pauses.length ? pauses[pauses.length - 1]?.[1] : null;
  if (Number.isSafeInteger(lastResume) && state.since < lastResume) return null;
  return state.since;
}
