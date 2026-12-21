export function locatedPauses(session) {
  if (!session || typeof session !== 'object') return false;
  if (!(session.pausedMs > 0)) return true;
  if (!Number.isFinite(session.pausedMs)) return false;
  if (!Number.isFinite(session.startedAt) || !Array.isArray(session.pauses) || !session.pauses.length) return false;
  let total = 0, previousEnd = session.startedAt;
  for (const pause of session.pauses) {
    if (!Array.isArray(pause) || pause.length !== 2 || !Number.isFinite(pause[0]) || !Number.isFinite(pause[1])
        || pause[0] < previousEnd || pause[1] <= pause[0]
        || (Number.isFinite(session.finishedAt) && pause[1] > session.finishedAt)
        || (Number.isFinite(session.pausedAt) && pause[1] > session.pausedAt)) return false;
    total += pause[1] - pause[0];
    previousEnd = pause[1];
  }
  return total === session.pausedMs;
}

export function formatDistance(metres) {
  if (!Number.isFinite(metres) || metres < 0) return '—';
  return metres < 1000 ? `${Math.round(metres)} m` : metres < 100000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres / 1000)} km`;
}
