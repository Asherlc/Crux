const LIMITS = {
  boulder: { ascent: 1.5, settle: 0.45 },
  rope: { ascent: 3, settle: 0.7 },
  lead: { ascent: 3, settle: 0.7 },
};

const MAX_GAP = 5000;

export function detect(state, now, altitude, kind) {
  if (!Number.isFinite(now) || !Number.isFinite(altitude) || !LIMITS[kind]) return {};

  if (!Number.isFinite(state.lastAt) || now <= state.lastAt || now - state.lastAt > MAX_GAP) {
    state.lastAt = now;
    state.lastAltitude = altitude;
    state.base = altitude;
    state.phase = "idle";
    state.riseCount = 0;
    state.returnCount = 0;
    state.fall = null;
    return {};
  }

  const previousAt = state.lastAt;
  const previousAltitude = state.lastAltitude;
  state.lastAt = now;
  state.lastAltitude = altitude;
  const limits = LIMITS[kind];

  if (state.phase !== "active") {
    // Track slow baseline drift while idle; only a quick, sustained rise starts an attempt.
    if (state.phase !== "candidate") {
      if (altitude >= state.base + limits.ascent) {
        state.phase = "candidate";
        state.riseFrom = previousAltitude;
        state.riseAt = previousAt;
        state.riseCount = 1;
      } else if (Math.abs(altitude - state.base) <= limits.settle) {
        state.base = state.base * 0.9 + altitude * 0.1;
      } else {
        state.base = state.base * 0.95 + altitude * 0.05;
      }
      return {};
    }

    state.riseCount += 1;
    if (altitude < state.base + limits.ascent * 0.8) {
      state.phase = "idle";
      state.riseCount = 0;
      state.base = altitude;
      return {};
    }
    if (state.riseCount >= 2 && now - state.riseAt >= 2000) {
      state.phase = "active";
      state.startedAt = state.riseAt;
      state.peakAltitude = Math.max(altitude, state.riseFrom);
      state.peakAt = now;
      state.returnCount = 0;
      state.fall = null;
      return { start: true, base: state.base, startedAt: state.startedAt };
    }
    return {};
  }

  if (state.phase === "active") {
    if (kind === "lead") {
      if (state.fall && now - state.fall.at > 3000) state.fall = null;
      if (state.fall) {
        state.fall.low = Math.min(state.fall.low, altitude);
        if (altitude >= state.fall.low + 1.5) {
          const fallM = state.fall.high - state.fall.low;
          state.fall = null;
          state.peakAltitude = altitude;
          state.peakAt = now;
          return { fallM };
        }
      } else if (now - state.peakAt <= 3000 && state.peakAltitude - altitude >= 2.5 && altitude > state.base + 1.5) {
        state.fall = { low: altitude, high: state.peakAltitude, at: now };
      } else if (altitude >= state.peakAltitude) {
        state.peakAltitude = altitude;
        state.peakAt = now;
      }
    }

    if (altitude <= state.base + limits.settle) state.returnCount += 1;
    else state.returnCount = 0;
    if (state.returnCount >= 2) {
      state.phase = "idle";
      state.base = altitude;
      state.riseCount = 0;
      state.returnCount = 0;
      state.fall = null;
      state.peakAltitude = altitude;
      state.peakAt = now;
      return { finish: true };
    }
  }
  return {};
}
