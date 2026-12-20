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
