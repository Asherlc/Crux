import { historyMode, trainingSources, zoneLoad, loadTrends } from './load.js';

const windowAverage = (trend, dayDate, window) =>
  trend.firstMeasurement && trend.firstMeasurement <= dayDate
    && window.measured > 0 && window.measured === window.sessions ? window.average : null;

export function compareLoad(session, history) {
  const load = zoneLoad(session);
  if (load === null) return null;
  const start = new Date(session.startedAt);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 41);
  const { sessions } = trainingSources(history, session.startedAt, historyMode(session.mode));
  const values = sessions
    .filter(other => other !== session && other.startedAt >= start.getTime())
    .map(zoneLoad)
    .filter(value => value !== null)
    .sort((a, b) => a - b);
  const count = values.length;
  let low = null, high = null, band = null;
  if (count >= 6) {
    low = values[Math.floor((count - 1) / 4)];
    high = values[Math.ceil(3 * (count - 1) / 4)];
    band = load < low ? 'Low' : load > high ? 'High' : 'Typical';
  }
  return { load, count, low, high, band };
}

export function loadSeries(history, now = Date.now(), mode = 'all') {
  const timestamp = Number.isFinite(now) ? now : Date.now();
  const points = [];
  for (let offset = 35; offset >= 0; offset -= 7) {
    const anchor = new Date(timestamp);
    anchor.setDate(anchor.getDate() - offset);
    const t = loadTrends(history, timestamp, mode, anchor.getTime());
    points.push({
      date: t.days[41].date,
      recent: windowAverage(t, t.days[35].date, t.current),
      base: windowAverage(t, t.days[0].date, t.base),
    });
  }
  return points;
}
