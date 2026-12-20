// Read-only projection for opted-in companion snapshots. Never requests GPS.
export function liveSnapshot(session, now) {
  const trace = Array.isArray(session.trace) ? session.trace : [];
  const fresh = trace.filter(row => Array.isArray(row) && Number.isFinite(row[0])
    && now - (Number(session.startedAt) + row[0] * 1000) >= 0
    && now - (Number(session.startedAt) + row[0] * 1000) <= 120000
    && Number.isFinite(row[3]) && Number.isFinite(row[4])
    && Math.abs(row[3]) <= 90 && Math.abs(row[4]) <= 180);
  const pins = session.gps && Array.isArray(session.gps.pins) ? session.gps.pins
    .filter(p => p && Number.isFinite(p.lat) && Number.isFinite(p.lon)
      && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180) : [];
  return { paused: session.phase === 'paused', trace: fresh.map(row => [row[4], row[3]]),
    pins: pins.map(p => [p.lon, p.lat]), updated: now };
}
