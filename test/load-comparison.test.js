import test from 'node:test';
import assert from 'node:assert/strict';
import { compareLoad, loadSeries } from '../common/load-comparison.js';
import { loadTrends, zoneLoad } from '../common/load.js';

const range = [75, 100, 125, 150, 170, 205];
const at = (day, hour = 12) => new Date(2026, 2, 22 + day, hour).getTime();
const now = at(0, 20);
function session(startedAt, value, mode = 'Indoor') {
  return { mode, startedAt, finishedAt: startedAt + Math.max(60000, (value || 0) * 60000),
    phase: 'finished', pausedMs: 0, ...(value === undefined ? {} : {
      hrZones: { range: range.slice(), ms: [value * 60000, 0, 0, 0, 0] }, hrCoverageMs: Math.max(1, value * 60000) }) };
}
const history = sessions => sessions.map(session => ({ session }));

test('comparison distinguishes missing load, measured zero and fewer than six priors', () => {
  assert.equal(compareLoad(session(at(0), undefined), []), null);
  const zero = session(at(0), 0);
  assert.equal(zoneLoad(zero), 0);
  for (let count = 0; count < 6; count++) {
    const priors = Array.from({ length: count }, (_, i) => session(at(-i - 1), i + 1));
    assert.deepEqual(compareLoad(zero, history(priors)), { load: 0, count, low: null, high: null, band: null });
  }
});

test('sorted quartiles use floor and ceil positions with inclusive ties', () => {
  const priors = history([8, 1, 6, 3, 7, 2, 5, 4].map((value, i) => session(at(-i - 1), value)));
  const before = JSON.stringify(priors);
  for (const [value, band] of [[1, 'Low'], [2, 'Typical'], [4, 'Typical'], [7, 'Typical'], [8, 'High']]) {
    assert.deepEqual(compareLoad(session(at(0), value), priors), { load: value, count: 8, low: 2, high: 7, band });
  }
  const ties = history([2, 2, 2, 5, 5, 5].map((value, i) => session(at(-i - 1), value)));
  assert.deepEqual(compareLoad(session(at(0), 5), ties), { load: 5, count: 6, low: 2, high: 5, band: 'Typical' });
  assert.equal(JSON.stringify(priors), before);
});

test('comparison admits local day minus 41 and same-day finishes, rejecting ineligible sources', () => {
  const selected = session(at(0, 18), 3);
  const boundary = session(at(-41, 0), 1), prior = session(at(-1), 2);
  const sameDay = session(selected.startedAt - 60000, 1);
  const duplicate = session(prior.startedAt, 1);
  const entries = history([boundary, prior, sameDay, duplicate, selected,
    session(at(-41, 0) - 60000, 1), session(at(1), 1), session(at(-2), 1, 'Outdoor'), session(at(-6), 1, 'Boulder'),
    session(at(-3), undefined), { ...session(at(0, 17), 1), finishedAt: selected.startedAt + 1 },
    { ...session(at(-4), 1), phase: 'climb' }]);
  entries.push({ session: session(at(-5), 100), trainingExcluded: true });
  const before = JSON.stringify(entries);
  assert.deepEqual(compareLoad(selected, entries), { load: 3, count: 4, low: null, high: null, band: null });
  assert.equal(JSON.stringify(entries), before);
});

test('six ISO weekly anchors cross DST using local dates and real rolling means', () => {
  const entries = history([session(at(-80), 1), session(at(-7), 14), session(at(0), 7), session(at(0), 100, 'Outdoor')]);
  const before = JSON.stringify(entries);
  const points = loadSeries(entries, now, 'Indoor');
  assert.deepEqual(points.map(point => point.date), ['2026-02-15', '2026-02-22', '2026-03-01', '2026-03-08', '2026-03-15', '2026-03-22']);
  assert.deepEqual(points[4], { date: '2026-03-15', recent: 2, base: 14 / 42 });
  assert.deepEqual(points[5], { date: '2026-03-22', recent: 1, base: 21 / 42 });
  assert.equal(points[0].recent, null);
  for (let i = 0; i < 6; i++) {
    const trend = loadTrends(entries, now, 'Indoor', at(-35 + i * 7, 20));
    assert.equal(points[i].date, trend.days[41].date);
    if (points[i].base !== null) assert.equal(points[i].base, trend.base.average);
  }
  assert.equal(JSON.stringify(entries), before);
});

test('series eligibility distinguishes zero, unknown, incomplete and excluded observations', () => {
  const zero = history([session(at(-80), 0), session(at(0), 0)]);
  assert.deepEqual(loadSeries(zero, now).at(-1), { date: '2026-03-22', recent: 0, base: 0 });
  assert.deepEqual(loadSeries([], now).at(-1), { date: '2026-03-22', recent: null, base: null });
  assert.equal(loadSeries(history([session(at(-2), 7)]), now).at(-1).recent, null);
  const recentOnly = loadSeries(history([session(at(-6), 7)]), now).at(-1);
  assert.equal(recentOnly.recent, 1);
  assert.equal(recentOnly.base, null);
  const missing = { session: session(at(-1), undefined) };
  assert.equal(loadSeries([...zero, missing], now).at(-1).recent, null);
  assert.equal(loadSeries([...zero, missing], now).at(-1).base, null);
  assert.equal(loadSeries([...zero, { ...missing, trainingExcluded: true }], now).at(-1).recent, 0);
  assert.equal(loadSeries([...zero, { session: session(at(1), 50) }], now).at(-1).recent, 0);
  assert.equal(loadSeries(zero, now, 'Outdoor').at(-1).recent, null);
});

test('an earlier anchor includes its measured part of an overnight recording finished later', () => {
  const midnight = at(0, 0), start = midnight - 30000;
  const overnight = { ...session(start, 1), finishedAt: midnight + 30000,
    hrDays: [[start, 0, 0, 0, 0, 0, 0], [midnight, 30000, 30000, 0, 0, 0, 0]] };
  const entries = history([session(at(-90), 1), overnight]);
  const laterNow = at(6, 20);
  const points = loadSeries(entries, laterNow);
  assert.deepEqual(points[4], { date: '2026-03-21', recent: 0.5 / 7, base: 0.5 / 42 });
  assert.deepEqual(points[5], { date: '2026-03-28', recent: 0.5 / 7, base: 1 / 42 });
});
