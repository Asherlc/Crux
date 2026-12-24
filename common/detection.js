const LIMITS = {
  boulder: { ascent: 1.5, settle: 0.45 },
  rope: { ascent: 3, settle: 0.7 },
  lead: { ascent: 3, settle: 0.7 },
};
const MAX_GAP = 5000;

export function detect(state, now, altitude, kind, motion, attempt, lowTraverse = false) {
  if (!Number.isFinite(now) || !Number.isFinite(altitude) || !LIMITS[kind]) return {};
  if (Number.isFinite(state.lastAt) && now <= state.lastAt) return {};
  const reset = !Number.isFinite(state.lastAt) || now - state.lastAt > MAX_GAP;
  if (reset) {
    state.lowMoves = 0;
    state.lowStart = false;
    state.candidateMotion = false;
  }
  if (attempt && Number.isFinite(attempt.startAltitude) && (reset || state.phase !== 'active')) {
    const limits = LIMITS[kind];
    state.lastAt = now;
    state.lastAltitude = altitude;
    state.base = attempt.startAltitude;
    state.phase = 'active';
    state.activity = 'rest';
    state.riseCount = 0;
    state.hadRise = attempt.auto === true || (Number.isFinite(attempt.highestAltitude) &&
      attempt.highestAltitude - state.base >= limits.ascent);
    state.returnCount = state.hadRise && altitude <= state.base + limits.settle ? 1 : 0;
    state.fall = null;
    state.peakAltitude = altitude;
    state.peakAt = now;
    state.previousMoving = false;
    return {};
  }
  if (reset) {
    state.lastAt = now;
    state.lastAltitude = state.base = altitude;
    state.phase = 'idle';
    state.activity = 'rest';
    state.riseCount = state.returnCount = 0;
    state.fall = null;
    state.peakAt = now;
    state.peakAltitude = altitude;
    state.previousMoving = false;
    state.hadRise = false;
    state.candidateMotion = false;
    return {};
  }

  const previousAt = state.lastAt;
  const previousAltitude = state.lastAltitude;
  state.lastAt = now;
  state.lastAltitude = altitude;
  const limits = LIMITS[kind];
  const sensor = motion && Number.isFinite(motion.accel) && Number.isFinite(motion.gyro);
  const moving = !!(sensor && (motion.accel > 0.08 || motion.gyro > 12));
  const motionSupport = sensor && state.previousMoving === true && moving;
  const verticalRise = altitude - state.base;
  const impact = !!(motion && motion.impact === true);
  state.previousMoving = moving;

  if (state.phase !== 'active' && kind === 'boulder' && lowTraverse && moving) {
    if (!state.lowMoves) {
      state.lowBase = previousAltitude;
      state.lowAt = now;
    }
    state.lowMoves++;
  } else state.lowMoves = 0;
  const low = state.lowMoves >= 3 && now - state.lowAt >= 2000 && altitude - state.lowBase >= 0.45;
  if (state.phase !== 'active' && motionSupport && (verticalRise >= (kind === 'boulder' ? 0.8 : 1.8) || low)) {
    state.lowStart = low && verticalRise < 0.8;
    if (state.lowStart) state.base = state.lowBase;
    state.phase = 'active';
    state.activity = 'climbing';
    state.startedAt = state.lowStart ? state.lowAt : previousAt;
    state.peakAltitude = altitude;
    state.peakAt = now;
    state.hadRise = true;
    state.returnCount = 0;
    state.fall = null;
    return { start: true, base: state.base, startedAt: state.startedAt };
  }

  if (state.phase !== 'active') {
    if (state.phase !== 'candidate') {
      if (verticalRise >= limits.ascent) {
        state.phase = 'candidate';
        state.riseFrom = previousAltitude;
        state.riseAt = previousAt;
        state.riseCount = 1;
        state.candidateMotion = moving;
      } else if (Math.abs(altitude - state.base) <= limits.settle) {
        state.base = state.base * 0.9 + altitude * 0.1;
      } else {
        state.base = state.base * 0.95 + altitude * 0.05;
      }
      state.activity = 'rest';
      return {};
    }
    state.riseCount += 1;
    state.candidateMotion = state.candidateMotion || moving;
    const quick = now - state.riseAt <= 4000;
    const supported = !sensor || state.candidateMotion;
    if (verticalRise < limits.ascent || !quick || (!supported && now - state.riseAt >= 2000)) {
      state.phase = 'idle';
      state.riseCount = 0;
      state.candidateMotion = false;
      state.base = altitude;
      state.activity = 'rest';
      return {};
    }
    if (state.riseCount >= 2 && now - state.riseAt >= 2000 && supported) {
      state.phase = 'active';
      state.activity = 'climbing';
      state.startedAt = state.riseAt;
      state.peakAltitude = Math.max(altitude, state.riseFrom);
      state.peakAt = now;
      state.hadRise = true;
      state.returnCount = 0;
      state.fall = null;
      state.candidateMotion = false;
      return { start: true, base: state.base, startedAt: state.startedAt };
    }
    state.activity = moving ? 'climbing' : 'rest';
    return {};
  }

  if (kind === 'lead') {
    if (state.fall && now - state.fall.at > 3000) state.fall = null;
    if (state.fall) {
      state.fall.low = Math.min(state.fall.low, altitude);
      const regained = altitude >= state.fall.low + 1.5;
      state.fall.recovery = regained ? state.fall.recovery + 1 : 0;
      if ((regained && (!sensor || state.fall.recovery >= 2)) || (impact && now - state.fall.at <= 1000 && altitude > state.base + 1.5)) {
        const fallM = state.fall.high - state.fall.low;
        state.fall = null;
        state.activity = 'fall';
        state.peakAltitude = altitude;
        state.peakAt = now;
        return { fallM };
      }
    } else if (now - state.peakAt > 3000) {
      state.peakAltitude = altitude;
      state.peakAt = now;
    } else if (state.peakAltitude - altitude >= (impact && sensor ? 2 : 2.5)
      && altitude > state.base + 1.5) {
      state.fall = { low: altitude, high: state.peakAltitude, at: now, recovery: 0 };
      state.activity = impact ? 'fall' : 'lowering';
      if (impact) {
        const fallM = state.fall.high - state.fall.low;
        state.fall = null;
        state.peakAltitude = altitude;
        state.peakAt = now;
        state.activity = 'fall';
        return { fallM };
      }
    } else if (altitude >= state.peakAltitude) {
      state.peakAltitude = altitude;
      state.peakAt = now;
    }
  }

  const delta = altitude - previousAltitude;
  if (verticalRise >= limits.ascent) state.hadRise = true;
  if (state.fall) state.activity = 'lowering';
  else if (delta < -0.15) state.activity = 'lowering';
  else if (moving || delta > 0.15) state.activity = 'climbing';
  else state.activity = 'rest';

  if (altitude <= state.base + (state.lowStart ? 0.2 : limits.settle)) state.returnCount += 1;
  else state.returnCount = 0;
  if (state.returnCount >= 2 && state.hadRise) {
    state.phase = 'idle';
    state.lowStart = false;
    state.base = altitude;
    state.riseCount = state.returnCount = 0;
    state.fall = null;
    state.peakAltitude = altitude;
    state.peakAt = now;
    state.hadRise = false;
    state.activity = 'rest';
    return { finish: true };
  }
  return {};
}
