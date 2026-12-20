import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTrends } from '../common/load.js';
import { shiftDay } from '../common/program.js';
import { periodStats, periodSeries } from '../common/periods.js';
import { aggregate, saveClimb, readHistory, attemptKey, editAttempt } from '../common/companion.js';
import { gradeBreakdown } from '../common/breakdown.js';
import { createSession, startAttempt, recordSample, finishAttempt, finishSession } from '../common/session.js';

function at(iso, hour = 12, minute = 0) {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(hour, minute, 0, 0);
  return date.getTime();
}
const now = () => at('2028-03-16', 23, 59);
const attempt = changes => ({ discipline: 'lead', system: 'YDS', grade: '5.9', style: 'Flash', duration: 10000, ...changes });
function entry(date, mode = 'Indoor', changes = {}, metadata = {}) {
  const startedAt = at(date);
  return { session: { ...createSession(mode, startedAt), finishedAt: startedAt + 60000, phase: 'finished', ...changes }, ...metadata };
}
const zones = (ms, range = [80, 100, 120, 140, 160, 180]) => ({ range, ms });
const hangPlan = { exercises: [{ discipline: 'hangboard', name: 'Crimp', climbSeconds: 10, restSeconds: 5, reps: 2 }], rounds: 1 };
const fields = ['from', 'to', 'sessions', 'days', 'activeMs', 'attempts', 'indoorAttempts', 'outdoorPitches', 'climbMs', 'sends',
  'ascentM', 'ascentCount', 'distanceM', 'gpsSessions', 'zoneLoad', 'zoneSessions', 'zoneEligible', 'zonesMs', 'hardest', 'grades', 'holds', 'hangMs', 'hangSessions'];
function inZone(zone, run) {
  const previous = process.env.TZ;
  process.env.TZ = zone;
  try { run(); }
  finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
}

test('mixed effective activities use real aggregate and grade rows with distinct grouped pitches, measurements and Hangboard holds', () => {
  const indoor = entry('2028-03-10', 'Indoor', { pausedMs: 10000,
    attempts: [attempt({ ascentM: 0 }), attempt({ grade: '5.10a', style: 'Attempt', duration: 15000, ascentM: null })],
    phaseStats: { rest: { gpsCount: 1, distanceM: 0 } }, hrZones: zones([60000, 0, 0, 0, 0]) });
  const outdoor = entry('2028-03-10', 'Outdoor', { startedAt: at('2028-03-10', 14), finishedAt: at('2028-03-10', 14) + 120000,
    pausedMs: 20000, attempts: [attempt({ discipline: 'rock', grade: '5.12b/c', pitchCount: 3, duration: 40000, ascentM: 12, style: 'Redpoint' })],
    phaseStats: { rest: { gpsCount: 2, distanceM: 100 }, climb: { gpsCount: 1, distanceM: 20 }, prep: { gpsCount: 0, distanceM: 999 } },
    hrZones: zones([0, 60000, 0, 0, 0], [90, 110, 130, 150, 170, 190]) });
  const boulder = entry('2028-03-11', 'Boulder', { finishedAt: at('2028-03-11') + 45000,
    attempts: [attempt({ discipline: 'boulder', system: 'V', grade: 'V3', style: 'Repeat', duration: 8000 })],
    hrZones: zones([0, 0, 0, 0, 1000]) }, { trainingExcluded: true });
  const hang = entry('2028-03-12', 'Hangboard', { discipline: 'hangboard', plan: hangPlan,
    finishedAt: at('2028-03-12') + 25000, pausedMs: 5000, hrZones: zones([0, 0, 0, 0, 0]), hrCoverageMs: 1 });
  const history = [indoor, outdoor, boulder, hang];
  history[0].notes = 'PRIVATE'; history[0].session.attempts[0].beta = 'PRIVATE';
  const original = JSON.stringify(history);
  const result = periodStats(history, 'all', '2028-03-10', '2028-03-12', now());
  assert.deepEqual(Object.keys(result).sort(), fields.slice().sort());
  assert.equal(result.sessions, 4); assert.equal(result.days, 3); assert.equal(result.activeMs, 215000);
  assert.equal(result.attempts, 4); assert.equal(result.indoorAttempts, 3); assert.equal(result.outdoorPitches, 3);
  assert.equal(result.climbMs, 73000); assert.equal(result.sends, 3); assert.equal(result.ascentM, 12); assert.equal(result.ascentCount, 2);
  assert.equal(result.distanceM, 120); assert.equal(result.gpsSessions, 2);
  assert.equal(result.zoneLoad, 3); assert.equal(result.zoneSessions, 3); assert.deepEqual(result.zonesMs, [60000, 60000, 0, 0, 0]);
  assert.equal(result.holds, 1); assert.equal(result.hangMs, 10000); assert.equal(result.hangSessions, 1);
  assert.deepEqual(result.hardest, aggregate(history, 'all', 'all', now()).hardest);
  assert.deepEqual(result.grades, gradeBreakdown(history.flatMap(entry => entry.session.attempts)));
  assert.deepEqual(result.grades.map(row => [row.system, row.grade, row.attempts]), [['YDS', '5.9', 1], ['YDS', '5.10a', 1], ['YDS', '5.12b/c', 1], ['V', 'V3', 1]]);
  assert.equal(JSON.stringify(history), original);
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  assert.equal(periodStats(history, 'Indoor', '2028-03-10', '2028-03-12', now()).sessions, 1);
  assert.equal(periodStats(history, 'Boulder', '2028-03-10', '2028-03-12', now()).sessions, 1);
  assert.equal(periodStats(history, 'Outdoor', '2028-03-10', '2028-03-12', now()).outdoorPitches, 3);
  const climbing = periodStats(history, 'Climbing', '2028-03-10', '2028-03-12', now());
  assert.equal(climbing.sessions, 2);
  assert.equal(climbing.attempts, 3);
  assert.equal(climbing.outdoorPitches, 3);
  assert.equal(climbing.hangSessions, 0);
  assert.equal(aggregate(history, 'all', 'Climbing', now()).entries.length, 2);
});

test('finished windows through now and mandatory date/mode validation exclude invalid or future activity', () => {
  const good = entry('2028-03-10');
  const history = [good, null, {}, entry('2028-03-10', 'Indoor', { phase: 'rest' }),
    entry('2028-03-10', 'Indoor', { finishedAt: at('2028-03-09') }),
    entry('2028-03-10', 'Indoor', { startedAt: NaN }), entry('2028-03-10', 'Indoor', { pausedMs: -1 }),
    entry('2028-03-10', 'Indoor', { pausedMs: 60001 }), entry('2028-03-10', 'Indoor', { current: {} }),
    entry('2028-03-10', 'Indoor', { attempts: null }), entry('2028-03-10', 'Indoor', { attempts: [null] }),
    entry('2028-03-10', 'Indoor', { mode: 'Unknown' }), entry('2028-03-17'), entry('2028-03-16', 'Indoor', { finishedAt: now() + 1 })];
  const result = periodStats(history, 'all', '2028-03-10', '2028-03-16', now());
  assert.equal(result.sessions, 1);
  assert.equal(result.activeMs, 60000);
  for (const [mode, from, to, time] of [['all', undefined, '2028-03-10', now()], ['all', '2028-03-10', null, now()],
    ['all', '2027-02-29', '2028-03-10', now()], ['all', '2028-03-12', '2028-03-10', now()],
    ['all', '2028-03-10', '2028-03-17', now()], ['bad', '2028-03-10', '2028-03-10', now()],
    ['constructor', '2028-03-10', '2028-03-10', now()], ['all', '2028-03-10', '2028-03-10', NaN],
    ['all', '2028-03-10', '2028-03-10', Infinity]]) assert.throws(() => periodStats([], mode, from, to, time));
  assert.throws(() => periodSeries([], 'all', 'day', '2028-03-10', now()));
  assert.throws(() => periodSeries([], 'all', 'week', '2028-03-17', now()));
  const empty = periodStats(null, 'all', '2028-03-10', '2028-03-10', now());
  assert.equal(empty.sessions, 0); assert.equal(empty.distanceM, null); assert.equal(empty.zoneLoad, null);
});

test('effective phone edits and exclusions flow through period totals without touching stored watch originals', () => {
  const startedAt = at('2028-03-10');
  const s = createSession('Outdoor', startedAt, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  startAttempt(s, startedAt + 1000);
  recordSample(s, { altitude: 100 }); recordSample(s, { altitude: 110 });
  finishAttempt(s, startedAt + 11000, { style: 'Redpoint' });
  startAttempt(s, startedAt + 12000);
  recordSample(s, { altitude: 110 }); recordSample(s, { altitude: 115 });
  finishAttempt(s, startedAt + 17000, { style: 'Flash' });
  finishSession(s, startedAt + 20000);
  const values = new Map();
  const store = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  saveClimb(store, s, now());
  editAttempt(store, startedAt, attemptKey(s, 0), { grade: '5.11b/c', pitchCount: 4, ascentM: 0 }, now());
  editAttempt(store, startedAt, attemptKey(s, 1), { excluded: true }, now());
  const history = readHistory(store, now());
  const stored = values.get('crux.history');
  const result = periodStats(history, 'all', '2028-03-10', '2028-03-10', now());
  assert.equal(result.attempts, 1); assert.equal(result.outdoorPitches, 4); assert.equal(result.climbMs, 10000);
  assert.equal(result.ascentM, 0); assert.equal(result.ascentCount, 1);
  assert.equal(result.hardest.YDS, '5.11b/c');
  assert.deepEqual(result.grades, [{ system: 'YDS', grade: '5.11b/c', attempts: 1, sends: 1, styles: { Redpoint: 1 } }]);
  assert.equal(values.get('crux.history'), stored);
  assert.equal(JSON.parse(stored)[0].session.attempts.length, 2);
});

test('distance and zone sums keep measured zero distinct from missing and training exclusions affect zones only', () => {
  const base = entry('2028-03-10');
  const zero = entry('2028-03-10', 'Outdoor', { phaseStats: { climb: { gpsCount: 1, distanceM: 0 } }, hrZones: zones([0, 0, 0, 0, 0]), hrCoverageMs: 100 });
  const unknown = entry('2028-03-10', 'Indoor', { phaseStats: { rest: { gpsCount: 0, distanceM: 50 }, prep: { gpsCount: 2, distanceM: -1 } }, hrZones: zones([0, 0, 0, 0, 0]) });
  const invalid = entry('2028-03-10', 'Indoor', { phaseStats: { rest: { gpsCount: 1, distanceM: Infinity } }, hrZones: zones([1, 2]) });
  let result = periodStats([base, zero, unknown, invalid], 'all', '2028-03-10', '2028-03-10', now());
  assert.equal(result.sessions, 4); assert.equal(result.distanceM, 0); assert.equal(result.gpsSessions, 1);
  assert.equal(result.zoneLoad, 0); assert.equal(result.zoneSessions, 1); assert.deepEqual(result.zonesMs, [0, 0, 0, 0, 0]);
  zero.trainingExcluded = true;
  result = periodStats([base, zero, unknown, invalid], 'all', '2028-03-10', '2028-03-10', now());
  assert.equal(result.sessions, 4); assert.equal(result.distanceM, 0);
  assert.equal(result.zoneLoad, null); assert.equal(result.zoneSessions, 0);
});

test('Hangboard counts only fully timed holds plus actual partial hang time and rejects invalid plans from hang metrics only', () => {
  const ready = entry('2028-03-10', 'Hangboard', { discipline: 'hangboard', plan: hangPlan, finishedAt: at('2028-03-10') + 4000 });
  const partial = entry('2028-03-11', 'Hangboard', { discipline: 'hangboard', plan: hangPlan, finishedAt: at('2028-03-11') + 12000 });
  const complete = entry('2028-03-12', 'Hangboard', { discipline: 'hangboard', plan: hangPlan, finishedAt: at('2028-03-12') + 40000 });
  const invalid = entry('2028-03-13', 'Hangboard', { discipline: 'hangboard' });
  const result = periodStats([ready, partial, complete, invalid], 'Hangboard', '2028-03-10', '2028-03-13', now());
  assert.equal(result.sessions, 4); assert.equal(result.hangSessions, 3);
  assert.equal(result.holds, 2); assert.equal(result.hangMs, 27000);
  assert.equal(result.activeMs, 116000); assert.equal(result.attempts, 0);
});

test('eight Monday weeks retain empty bins and clip the last bin at an inclusive leap-day end', () => {
  const history = [entry('2028-01-10'), entry('2028-02-28'), entry('2028-02-29'), entry('2028-03-01')];
  const result = periodSeries(history, 'all', 'week', '2028-02-29', now());
  assert.deepEqual(result.map(bin => bin.from), ['2028-01-10', '2028-01-17', '2028-01-24', '2028-01-31', '2028-02-07', '2028-02-14', '2028-02-21', '2028-02-28']);
  assert.equal(result[0].to, '2028-01-16'); assert.equal(result[6].to, '2028-02-27'); assert.equal(result[7].to, '2028-02-29');
  assert.deepEqual(result.map(bin => bin.sessions), [1, 0, 0, 0, 0, 0, 0, 2]);
  assert.equal(result[1].zoneLoad, null); assert.equal(result[1].distanceM, null);
  result[0].zonesMs[0] = 99;
  assert.equal(result[1].zonesMs[0], 0);
});

test('month and year bins use whole preceding calendar periods with final partial bins', () => {
  const history = [entry('2027-07-31'), entry('2027-08-01'), entry('2027-12-31'), entry('2028-02-29'), entry('2028-03-10'), entry('2028-03-11')];
  const months = periodSeries(history, 'all', 'month', '2028-03-10', now());
  assert.deepEqual(months.map(bin => bin.from), ['2027-08-01', '2027-09-01', '2027-10-01', '2027-11-01', '2027-12-01', '2028-01-01', '2028-02-01', '2028-03-01']);
  assert.equal(months[6].to, '2028-02-29'); assert.equal(months[7].to, '2028-03-10');
  assert.deepEqual(months.map(bin => bin.sessions), [1, 0, 0, 0, 1, 0, 1, 1]);
  const years = periodSeries(history, 'all', 'year', '2028-02-29', now());
  assert.equal(years[0].from, '2021-01-01'); assert.equal(years[0].to, '2021-12-31');
  assert.equal(years[6].from, '2027-01-01'); assert.equal(years[6].to, '2027-12-31');
  assert.equal(years[7].to, '2028-02-29'); assert.equal(years[7].sessions, 1);
});

test('local dates and physical active milliseconds survive spring/fall DST and overnight activities', () => inZone('America/Los_Angeles', () => {
  const spring = entry('2027-03-14', 'Outdoor', { startedAt: at('2027-03-14', 1, 55), finishedAt: at('2027-03-14', 3, 5) });
  const overnight = entry('2027-03-14', 'Outdoor', { startedAt: at('2027-03-14', 23, 59), finishedAt: at('2027-03-15', 0, 14) });
  const result = periodStats([spring, overnight], 'all', '2027-03-14', '2027-03-14', at('2027-03-15'));
  assert.equal(result.sessions, 2); assert.equal(result.days, 1); assert.equal(result.activeMs, 1500000);
  const weeks = periodSeries([spring], 'all', 'week', '2027-03-14', at('2027-03-15'));
  assert.equal(weeks[7].from, '2027-03-08'); assert.equal(weeks[7].sessions, 1);
  const fall = entry('2027-11-07', 'Outdoor', { startedAt: at('2027-11-07', 1, 30), finishedAt: at('2027-11-07', 2, 30) });
  assert.equal(periodStats([fall], 'all', '2027-11-07', '2027-11-07', at('2027-11-08')).activeMs, 7200000);
}));

test('series walks out-of-window history only once and large attempt arrays do not exceed argument limits', () => {
  let reads = 0;
  const old = entry('2000-01-01').session;
  const history = Array.from({ length: 100 }, () => ({ get session() { reads++; return old; } }));
  const series = periodSeries(history, 'all', 'year', '2028-03-10', now());
  assert.equal(reads, 100);
  assert.equal(series.length, 8); assert.ok(series.every(bin => bin.sessions === 0));
  const many = entry('2028-03-10', 'Indoor', { attempts: Array.from({ length: 150000 }, () => attempt()) });
  const result = periodStats([many], 'all', '2028-03-10', '2028-03-10', now());
  assert.equal(result.attempts, 150000);
  assert.equal(result.grades[0].attempts, 150000);
});


function overnightZones(date = '2027-12-31', mode = 'Outdoor') {
  const next = shiftDay(date, 1), startedAt = at(date, 23, 59), midnight = at(next, 0, 0);
  return entry(date, mode, { startedAt, finishedAt: midnight + 60000, hrCoverageMs: 120000,
    hrZones: zones([60000, 60000, 0, 0, 0]), hrDays: [[startedAt, 0, 0, 0, 0, 0, 0], [midnight, 60000, 60000, 0, 0, 0, 0]],
    attempts: [attempt({ discipline: mode === 'Outdoor' ? 'rock' : 'lead', pitchCount: 2, ascentM: 10 })],
    phaseStats: { climb: { gpsCount: 1, distanceM: 25 } } });
}

test('overnight measured load crosses date, month and year boundaries without moving start-date volume', () => {
  const history = [overnightZones()], timestamp = at('2028-01-02'), before = JSON.stringify(history);
  const first = periodStats(history, 'all', '2027-12-31', '2027-12-31', timestamp);
  const next = periodStats(history, 'all', '2028-01-01', '2028-01-01', timestamp);
  assert.equal(first.sessions, 1); assert.equal(first.activeMs, 120000); assert.equal(first.attempts, 1);
  assert.equal(first.outdoorPitches, 2); assert.equal(first.distanceM, 25); assert.equal(first.ascentM, 10);
  assert.equal(first.zoneLoad, 1); assert.equal(first.zoneEligible, 1); assert.equal(first.zoneSessions, 1);
  assert.deepEqual(first.zonesMs, [60000, 0, 0, 0, 0]);
  assert.equal(next.sessions, 0); assert.equal(next.activeMs, 0); assert.equal(next.days, 0); assert.equal(next.attempts, 0);
  assert.equal(next.outdoorPitches, 0); assert.equal(next.distanceM, null); assert.deepEqual(next.grades, []);
  assert.equal(next.zoneLoad, 2); assert.equal(next.zoneEligible, 1); assert.equal(next.zoneSessions, 1);
  assert.deepEqual(next.zonesMs, [0, 60000, 0, 0, 0]);
  const trend = loadTrends(history, timestamp);
  for (const [date, stats] of [['2027-12-31', first], ['2028-01-01', next]]) {
    const day = trend.days.find(day => day.date === date);
    assert.equal(stats.zoneLoad, day.load); assert.equal(stats.zoneEligible, day.sessions); assert.equal(stats.zoneSessions, day.measured);
  }
  for (const unit of ['week', 'month', 'year']) {
    const series = periodSeries(history, 'all', unit, '2028-01-01', timestamp);
    assert.equal(series.reduce((sum, bin) => sum + (bin.zoneLoad || 0), 0), 3);
    assert.equal(series.reduce((sum, bin) => sum + bin.sessions, 0), 1);
    if (unit !== 'week') { assert.equal(series[7].sessions, 0); assert.equal(series[7].zoneLoad, 2); }
  }
  assert.equal(JSON.stringify(history), before);
});

test('multi-day zone allocations count each contributing session once per touched period', () => {
  const first = '2028-01-01', startedAt = at(first), second = at('2028-01-02', 0), third = at('2028-01-03', 0);
  const history = [entry(first, 'Indoor', { startedAt, finishedAt: at('2028-01-03'), hrCoverageMs: 180000,
    hrZones: zones([60000, 60000, 60000, 0, 0]),
    hrDays: [[startedAt, 0, 0, 0, 0, 0, 0], [second, 60000, 60000, 0, 0, 0, 0], [third, 120000, 60000, 60000, 0, 0, 0]] })];
  const timestamp = at('2028-01-04');
  const whole = periodStats(history, 'Indoor', first, '2028-01-03', timestamp);
  assert.equal(whole.sessions, 1); assert.equal(whole.zoneEligible, 1); assert.equal(whole.zoneSessions, 1); assert.equal(whole.zoneLoad, 6);
  assert.deepEqual(whole.zonesMs, [60000, 60000, 60000, 0, 0]);
  for (let i = 0; i < 3; i++) {
    const date = shiftDay(first, i), result = periodStats(history, 'Indoor', date, date, timestamp);
    assert.equal(result.zoneLoad, i + 1); assert.equal(result.zoneEligible, 1); assert.equal(result.zoneSessions, 1);
    assert.equal(result.sessions, i === 0 ? 1 : 0);
  }
  const series = periodSeries(history, 'all', 'month', '2028-01-03', timestamp);
  assert.equal(series[7].zoneEligible, 1); assert.equal(series[7].zoneSessions, 1); assert.equal(series[7].zoneLoad, 6);
});

test('zone eligibility matches training-source exclusions and same-mode overlap dedupe while volume remains unchanged', () => {
  const original = overnightZones();
  const duplicate = structuredClone(original); duplicate.session.hrCoverageMs = 60000;
  duplicate.session.hrZones = zones([60000, 0, 0, 0, 0]); delete duplicate.session.hrDays;
  const excluded = structuredClone(original); excluded.trainingExcluded = true;
  const otherMode = overnightZones('2027-12-31', 'Indoor');
  const history = [duplicate, excluded, otherMode, original], timestamp = at('2028-01-02');
  const whole = periodStats(history, 'all', '2027-12-31', '2028-01-01', timestamp);
  assert.equal(whole.sessions, 4); assert.equal(whole.attempts, 4); assert.equal(whole.zoneEligible, 2);
  assert.equal(whole.zoneSessions, 2); assert.equal(whole.zoneLoad, 6);
  const noStarts = periodStats(history, 'all', '2028-01-01', '2028-01-01', timestamp);
  assert.equal(noStarts.sessions, 0); assert.equal(noStarts.zoneEligible, 2); assert.equal(noStarts.zoneLoad, 4);
  assert.equal(periodStats(history, 'Outdoor', '2028-01-01', '2028-01-01', timestamp).zoneEligible, 1);
  const trends = loadTrends(history, timestamp);
  assert.equal(whole.zoneLoad, trends.current.load); assert.equal(whole.zoneEligible, trends.current.sessions);
  assert.equal(whole.zoneSessions, trends.current.measured);
});

test('unmeasured sessions and malformed or missing day references retain legacy start-date eligibility and missing values', () => {
  const missing = overnightZones(); delete missing.session.hrZones; delete missing.session.hrDays; delete missing.session.hrCoverageMs;
  const timestamp = at('2028-01-02');
  const first = periodStats([missing], 'all', '2027-12-31', '2027-12-31', timestamp);
  assert.equal(first.zoneEligible, 1); assert.equal(first.zoneSessions, 0); assert.equal(first.zoneLoad, null);
  assert.equal(periodStats([missing], 'all', '2028-01-01', '2028-01-01', timestamp).zoneEligible, 0);
  for (const damage of [s => delete s.hrDays, s => s.hrDays[1][1] = -1]) {
    const measured = overnightZones(); damage(measured.session);
    assert.equal(periodStats([measured], 'all', '2027-12-31', '2027-12-31', timestamp).zoneLoad, 3);
    assert.equal(periodStats([measured], 'all', '2028-01-01', '2028-01-01', timestamp).zoneLoad, null);
  }
  const zero = entry('2028-01-01', 'Boulder', { hrZones: zones([0, 0, 0, 0, 0]), hrCoverageMs: 1000 });
  const measuredZero = periodStats([zero], 'Boulder', '2028-01-01', '2028-01-01', timestamp);
  assert.equal(measuredZero.zoneLoad, 0); assert.equal(measuredZero.zoneEligible, 1); assert.equal(measuredZero.zoneSessions, 1);
});
