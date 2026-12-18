// Raw station pressure in hPa; this is a pressure-drop advisory, not a forecast.
const windowMs = 3 * 60 * 60 * 1000;
export function recordPressure(session, now, hPa) {
  if (!session || session.mode !== 'Outdoor' || session.pressureAlert !== true ||
      session.phase === 'paused' || session.phase === 'finished' || session.finishedAt != null ||
      !Number.isFinite(now) || now < session.startedAt) return false;
  const state = session.pressure || (session.pressure = { peaks: [], invalidCount: 0 });
  if (!Array.isArray(state.peaks)) state.peaks = [];
  if (Number.isFinite(state.lastAt) && (now < state.lastAt || now - state.lastAt > windowMs)) {
    state.peaks = [];
    state.breached = false;
    delete state.lastAt;
  }
  state.peaks = state.peaks.filter(p => Array.isArray(p) && Number.isFinite(p[0]) &&
    p[0] >= now - windowMs && p[0] <= now && Number.isFinite(p[1]) && p[1] >= 100 && p[1] <= 1200).slice(-181);
  if (!Number.isFinite(hPa) || hPa < 100 || hPa > 1200) {
    state.invalidCount = (state.invalidCount || 0) + 1;
    state.lastInvalidAt = now;
    return false;
  }
  if (state.lastAt === now) return false;
  const bucket = Math.floor(now / 60000);
  const last = state.peaks[state.peaks.length - 1];
  if (last && Math.floor(last[0] / 60000) === bucket) {
    if (hPa > last[1]) state.peaks[state.peaks.length - 1] = [now, hPa];
  } else state.peaks.push([now, hPa]);
  if (state.peaks.length > 181) state.peaks.shift();
  const high = state.peaks.reduce((value, p) => Math.max(value, p[1]), hPa);
  state.lastAt = now;
  state.hPa = hPa;
  state.drop = high - hPa;
  if (state.drop < 4) { state.breached = false; return false; }
  if (state.breached) return false;
  state.breached = true;
  state.lastAlertAt = now;
  state.lastAlertDrop = state.drop;
  return true;
}
