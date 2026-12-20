import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRange } from '../common/companion.js';
import { travelDistanceSummary } from '../common/analytics.js';

test('3D travel summary uses only accepted Approach and Descent authoritative totals and paired coverage', () => {
  const s = { mode: 'Outdoor', mountain: true, distance3D: true, phaseStats: {
    approach: { distanceM: 5, horizontalM: 3, distance3DCount: 1, gpsCount: 1 },
    descent: { distanceM: 10, horizontalM: 10, distance3DCount: 1, gpsCount: 2 },
    climb: { distanceM: 500, horizontalM: 500, distance3DCount: 5, gpsCount: 5 },
    rest: { distanceM: 500, horizontalM: 500, distance3DCount: 5, gpsCount: 5 },
  } };
  const original = JSON.stringify(s);
  assert.deepEqual(travelDistanceSummary(s), { distanceM: 15, horizontalM: 13, paired: 2, legs: 3 });
  assert.equal(JSON.stringify(s), original);
  s.phaseStats.descent.distance3DCount = 2;
  assert.equal(travelDistanceSummary(s).paired, 3);
  for (const phase of ['approach', 'descent']) {
    s.phaseStats[phase].distance3DCount = 0;
    s.phaseStats[phase].horizontalM = s.phaseStats[phase].distanceM;
  }
  assert.deepEqual(travelDistanceSummary(s), { distanceM: 15, horizontalM: 15, paired: 0, legs: 3 });
});

test('3D travel summary distinguishes no GPS, malformed coverage and legacy sessions without guessed values', () => {
  const enabled = { mode: 'Outdoor', mountain: true, distance3D: true };
  assert.deepEqual(travelDistanceSummary(enabled), { distanceM: null, horizontalM: null, paired: 0, legs: 0 });
  for (const patch of [{ mode: 'Indoor' }, { mode: 'Boulder' }, { mode: 'Hangboard' }, { mountain: false }, { distance3D: false }, { distance3D: undefined }]) assert.equal(travelDistanceSummary({ ...enabled, ...patch }), null);
  for (const stats of [null, [], { gpsCount: -1, distanceM: 5 }, { gpsCount: NaN }, { gpsCount: 1.5 }]) {
    assert.deepEqual(travelDistanceSummary({ ...enabled, phaseStats: { approach: stats } }), { distanceM: null, horizontalM: null, paired: 0, legs: 0 });
  }
  for (const patch of [{ distance3DCount: undefined }, { distance3DCount: -1 }, { distance3DCount: 2 }, { horizontalM: undefined }, { horizontalM: 6 }, { distanceM: NaN }]) {
    const result = travelDistanceSummary({ ...enabled, phaseStats: { descent: { gpsCount: 1, distanceM: 5, horizontalM: 3, distance3DCount: 1, ...patch } } });
    assert.equal(result.paired, null); assert.equal(result.legs, 1);
    if ('horizontalM' in patch) assert.equal(result.horizontalM, null);
    if ('distanceM' in patch) assert.equal(result.distanceM, null);
  }
  assert.deepEqual(travelDistanceSummary({ ...enabled, phaseStats: { approach: { gpsCount: 1, distanceM: 0, horizontalM: 0, distance3DCount: 1 } } }), { distanceM: 0, horizontalM: 0, paired: 1, legs: 1 });
});

test('inclusive arbitrary local date ranges intersect calendar and mode filters', () => {
  const entries = [
    { session: { startedAt: new Date(2026, 11, 18, 0).getTime(), attempts: [], mode: 'Indoor' } },
    { session: { startedAt: new Date(2026, 11, 18, 23, 59, 59).getTime(), attempts: [], mode: 'Indoor' } },
    { session: { startedAt: new Date(2026, 11, 19, 0).getTime(), attempts: [], mode: 'Indoor' } },
    { session: { startedAt: new Date(2026, 10, 18).getTime(), attempts: [], mode: 'Outdoor' } },
  ];
  const now = new Date(2026, 11, 20).getTime();
  assert.equal(aggregate(entries, 'all', 'all', now, { from: '2026-12-18', to: '2026-12-18' }).entries.length, 2);
  assert.equal(aggregate(entries, 'all', 'all', now, { to: '2026-12-18' }).entries.length, 3);
  assert.equal(aggregate(entries, 'month', 'all', now, { from: '2026-11-01', to: '2026-12-18' }).entries.length, 2);
  assert.equal(aggregate(entries, 'all', 'Outdoor', now, { from: '2026-12-01' }).entries.length, 0);
  assert.deepEqual(validateRange({ from: '', to: '' }), null);
  assert.equal(aggregate(entries, 'all', 'all', now, {}).entries.length, 4);
  for (const range of [{ from: '2026-02-30' }, { to: '2026-2-2' }, { from: '2026-12-20', to: '2026-12-18' }, { from: null }, [], 'bad']) assert.throws(() => validateRange(range));
  const dst = [{ session: { startedAt: new Date(2026, 2, 8, 23, 59).getTime(), attempts: [], mode: 'Indoor' } }];
  assert.equal(aggregate(dst, 'all', 'all', now, { from: '2026-03-08', to: '2026-03-08' }).entries.length, 1);
});
import { difficultyRows, phaseSections } from '../common/analytics.js';
import { createSession, finishSession } from '../common/session.js';

test('outdoor chart aligns real readings to pitch time, splits pauses and preserves elevation gaps', () => {
  const s = { startedAt: 1000, finishedAt: 31000, pauses: [[11000, 16000]], attempts: [{ startedAt: 1000, finishedAt: 31000, system: 'YDS', grade: '5.9', ascentM: 8, lossM: 3 }], trace: [[0, 100, 10], [5, 105, 15], [10, 100, 12], [15, 110, 90], [20, 100, null], [25, 110, 100], [30, 110, 102]] };
  const row = difficultyRows(s)[0];
  assert.equal(row.rank, gradeRank('YDS', '5.9'));
  assert.deepEqual(row.segments, [{ start: 0, end: 10000, gainM: 5, lossM: 3 }, { start: 15000, end: 30000, gainM: 2, lossM: 0 }]);
  assert.equal(row.lossM, 3);
  assert.deepEqual(row.elevation.map(value => [value.start, value.end]), [[0, 5000], [5000, 10000], [25000, 30000]]);
  s.trace = [[0, 100, 10], [30, 100, 30]];
  assert.equal(difficultyRows(s)[0].segments[0].gainM, null);
  delete s.trace;
  assert.equal(difficultyRows(s)[0].segments[1].lossM, null);
});

test('difficulty bars stop at incomplete pauses, repeated gaps, malformed rows and stale or out-of-range samples', () => {
  const attempt = { startedAt: 1000, finishedAt: 41000, system: 'YDS', grade: '5.9' };
  for (const session of [
    { startedAt: 1000, finishedAt: 41000, pausedMs: 8000, attempts: [attempt], trace: [[0, 100, 1], [40, 100, 40]] },
    { startedAt: 1000, finishedAt: 41000, pausedMs: 0, pauses: [[11000, 15000]], attempts: [attempt], trace: [[0, 100, 1], [5, 100, 6]] },
  ]) {
    const row = difficultyRows(session)[0];
    assert.deepEqual(row.segments, []);
    assert.deepEqual(row.elevation, []);
  }
  const repeated = difficultyRows({ startedAt: 1000, finishedAt: 41000, pausedMs: 8000,
    pauses: [[11000, 15000], [21000, 25000]], attempts: [attempt],
    trace: [[0, 100, 0], [5, 100, 5], [10, 100, 10], [15, 100, 15], [20, 100, 20], [25, 100, 25], [30, 100, 30], [35, 100, 35], [40, 100, 40]] })[0];
  assert.deepEqual(repeated.segments.map(value => [value.start, value.end]), [[0, 10000], [14000, 20000], [24000, 40000]]);
  assert.deepEqual(repeated.elevation.map(value => [value.start, value.end]), [[0, 5000], [5000, 10000], [15000, 20000], [25000, 30000], [30000, 35000], [35000, 40000]]);

  const samples = [[0, 100, 0], [1, 100, 1], null, [2, 100, 20], [3, 100, 21], [20, 100, 100], [41, 100, 500]];
  const malformed = difficultyRows({ startedAt: 1000, finishedAt: 41000, attempts: [attempt], trace: samples })[0];
  assert.deepEqual(malformed.elevation.map(value => [value.start, value.end]), [[0, 1000], [2000, 3000]]);
  const boundedTrace = Array.from({ length: 242 }, (_, index) => [index, 100, index]);
  const bounded = difficultyRows({ startedAt: 1000, finishedAt: 400000, attempts: [{ startedAt: 1000, finishedAt: 241000 }], trace: boundedTrace })[0];
  assert.equal(bounded.elevation.length, 239);
  assert.equal(bounded.elevation.at(-1).end, 239000);
  const longInterval = difficultyRows({ startedAt: 1000, finishedAt: 241000, traceInterval: 120,
    attempts: [{ startedAt: 1000, finishedAt: 241000 }], trace: [[0, 100, 0], [120, 100, 10], [240, 100, 20]] })[0];
  assert.deepEqual(longInterval.elevation.map(value => [value.start, value.end]), [[0, 120000], [120000, 240000]]);
  const badPauses = difficultyRows({ startedAt: 1000, finishedAt: 41000, pausedMs: 5000, pauses: [null], attempts: [attempt], trace: [[0, 100, 0], [5, 100, 5]] })[0];
  assert.deepEqual(badPauses.segments, []);
  assert.deepEqual(badPauses.elevation, []);
});

test('phase summaries use sensor counts and weighted HR without inventing legacy zeros', () => {
  const s = createSession('Outdoor', 0);
  finishSession(s, 60000);
  assert.equal(phaseSections(s)[0].gainM, null);
  s.phaseStats = { approach: { gainM: 12, lossM: 2, distanceM: 100, altCount: 3, gpsCount: 2, hrSum: 300, hrCount: 3, hrMax: 120 }, climb: { gainM: 20, lossM: 0, distanceM: 0, altCount: 2, gpsCount: 0, hrSum: 150, hrCount: 1, hrMax: 150 }, descent: { gainM: 0, lossM: 0, altCount: 0, gpsCount: 0, hrCount: 0 } };
  const sections = phaseSections(s);
  assert.equal(sections[0].gainM, 32);
  assert.equal(sections[0].lossM, 2);
  assert.equal(sections[0].avgHR, 112.5);
  assert.equal(sections[0].distanceM, 100);
  assert.equal(sections.find(value => value.name === 'descent').lossM, null);
});

test('phase sections keep Overall first, omit empty travel rows and preserve recorded legacy phases', () => {
  const s = createSession('Outdoor', 0);
  finishSession(s, 60000);
  assert.deepEqual(phaseSections(s).map(section => section.name), ['Overall', 'climb', 'rest']);
  s.durations = { approach: 1000, prep: 0, descent: 0 };
  assert.deepEqual(phaseSections(s).map(section => section.name), ['Overall', 'approach', 'climb', 'rest']);
  s.durations = { approach: 0, prep: 0, descent: 0 };
  s.phaseStats = { approach: {}, prep: {}, descent: {} };
  assert.deepEqual(phaseSections(s).map(section => section.name), ['Overall', 'approach', 'prep', 'climb', 'rest', 'descent']);
});

test('most sent grade stays per scale and retains ties in grade order', () => {
  const stats = analyze([{ session: { startedAt: 1, attempts: [{ system: 'YDS', grade: '5.9', style: 'Flash' }, { system: 'YDS', grade: '5.10a', style: 'Onsight' }, { system: 'YDS', grade: '5.15d', style: 'Attempt' }, { system: 'V', grade: 'V1', style: 'Repeat' }] } }]);
  assert.deepEqual(stats.mostSent.YDS.map(value => value.grade), ['5.9', '5.10a']);
  assert.deepEqual(stats.mostSent.V, [{ grade: 'V1', count: 1 }]);
});
import { readFileSync } from 'node:fs';
import { heartBuckets, analyze, localDay } from '../common/analytics.js';
import { aggregate } from '../common/companion.js';

test('native pyramid bars use all-scale counts across pages and HR ticks span axis', () => {
  const source = readFileSync(new URL('../setting/index.js', import.meta.url), 'utf8');
  const View = (props, children) => ({ props, children });
  const helpers = new Function('View', 'text', 'heading', 'heartBuckets', 'duration',
    source.slice(source.indexOf('const bars ='), source.indexOf('AppSettingsPage(')) + '\nreturn { bars, heartGraph };')(View, value => value, value => value, heartBuckets, value => String(value));
  const nodes = helpers.bars({ V0: 10, V1: 5, V2: 2 }, ['V2']);
  assert.equal(nodes[0].children[1].children[0].props.style.width, '20%');
  const graph = helpers.heartGraph({ startedAt: 0, finishedAt: 60000, trace: [[0, 100]] });
  assert.equal(graph.children[3].props.style.justifyContent, 'space-between');
  assert.match(source, /\(analysis\.pyramids\[scale\] \|\| \[\]\)\.forEach/);
});

test('heart graph has fixed time buckets, gaps, means, range and rejects invalid samples', () => {
  const graph = heartBuckets({ startedAt: 0, finishedAt: 60000, trace: [
    [0, 100], [1, 120], [2, null], [8, 140], [60, 130],
    [-1, 180], [61, 200], [10, 0], [12, NaN], [null, 200],
  ] });
  assert.equal(graph.values.length, 30);
  assert.equal(graph.bucketSeconds, 2);
  assert.equal(graph.values[0], 110);
  assert.equal(graph.values[1], null);
  assert.equal(graph.values[4], 140);
  assert.equal(graph.values[29], 130);
  assert.equal(graph.min, 100);
  assert.equal(graph.max, 140);
  assert.equal(heartBuckets({ startedAt: 0, finishedAt: 100 }).min, null);
  assert.ok(heartBuckets({ startedAt: 0, finishedAt: 100, trace: [[0, null]] }).values.every(value => value === null));
});

const at = (day, hour = 12) => new Date(2026, 11, day, hour).getTime();
const attempt = (grade, style, finishedAt, system = 'YDS') => ({ system, grade, style, finishedAt, duration: 1000, ascentM: 10 });
const entry = (day, attempts, mode = 'Indoor') => ({ session: { startedAt: at(day), mode, attempts } });

test('pyramids count sends only and sort each scale using grade rank', () => {
  const stats = analyze([entry(18, [attempt('5.10a', 'Flash', at(18)), attempt('5.9', 'Onsight', at(18)), attempt('5.9', 'Repeat', at(18)), attempt('5.15d', 'Attempt', at(18)), attempt('V2', 'Redpoint', at(18), 'V'), attempt('fake', 'Flash', at(18))])]);
  assert.deepEqual(stats.pyramids.YDS, [{ grade: '5.9', count: 2 }, { grade: '5.10a', count: 1 }]);
  assert.deepEqual(stats.pyramids.V, [{ grade: 'V2', count: 1 }]);
  assert.equal(stats.attempts, 6);
  assert.equal(stats.onsights, 1);
  assert.equal(stats.hardestFlash.YDS.grade, '5.10a');
  assert.equal(stats.hardestOnsight.YDS.grade, '5.9');
});

test('Redpoint progression is chronological, strict improvements and independent by scale', () => {
  const stats = analyze([entry(18, [attempt('5.11a', 'Redpoint', at(18))]), entry(15, [attempt('5.9', 'Redpoint', at(15)), attempt('V4', 'Redpoint', at(15), 'V')]), entry(16, [attempt('5.8', 'Redpoint', at(16)), attempt('5.9', 'Redpoint', at(16))]), entry(17, [attempt('5.15d', 'Flash', at(17))])]);
  assert.deepEqual(stats.progression.YDS.map(item => item.grade), ['5.9', '5.11a']);
  assert.deepEqual(stats.progression.V.map(item => item.grade), ['V4']);
});

test('personal records and local days respect filtered selection and missing values', () => {
  const a = attempt('5.9', 'Onsight', at(18, 23));
  a.duration = 9000; a.ascentM = 30;
  const missing = { style: 'Attempt', finishedAt: at(18) };
  const history = [entry(18, [a, attempt('5.10a', 'Flash', at(18, 23)), missing]), entry(17, [attempt('5.15d', 'Redpoint', at(17))], 'Outdoor'), { session: { startedAt: new Date(2025, 0, 1).getTime(), mode: 'Indoor', attempts: [attempt('5.15d', 'Onsight', new Date(2025, 0, 1).getTime())] } }];
  const filtered = aggregate(history, 'week', 'Indoor', at(18, 23) + 1000);
  const stats = analyze(filtered.entries);
  assert.equal(stats.attempts, 3);
  assert.deepEqual(stats.maxDailySends, { value: 2, day: '2026-12-18' });
  assert.equal(localDay(at(18, 23)), '2026-12-18');
  assert.equal(stats.longestClimb.value, 9000);
  assert.equal(stats.greatestAscent.value, 30);
  assert.equal(stats.hardestOnsight.YDS.grade, '5.9');
  assert.equal(analyze([]).longestClimb, null);
  assert.equal(analyze([]).maxDailySends, null);
});

import { gradeRank, outdoorGrades } from '../common/grades.js';


test('expanded grades drive pyramids progression records and chart levels without label conversion', () => {
  const labels = ['5.8-', '5.9+', '5.10+', '5.11b/c', '5.12', '5.12b/c'];
  const attempts = labels.map((grade, i) => attempt(grade, 'Redpoint', at(18) + i * 1000));
  const stats = analyze([entry(18, attempts, 'Outdoor')]);
  assert.deepEqual(stats.progression.YDS.map(a => a.grade), labels);
  assert.deepEqual(stats.pyramids.YDS.map(a => a.grade), labels);
  assert.deepEqual(stats.mostSent.YDS.map(a => a.grade), labels);
  const sends = analyze([entry(18, [attempt('5.11b/c', 'Flash', at(18)), attempt('5.12b/c', 'Flash', at(18)), attempt('5.10+', 'Onsight', at(18)), attempt('5.12', 'Onsight', at(18))], 'Outdoor')]);
  assert.equal(sends.hardestFlash.YDS.grade, '5.12b/c');
  assert.equal(sends.hardestOnsight.YDS.grade, '5.12');
  const rows = difficultyRows({ startedAt: at(18), finishedAt: at(18) + 10000, attempts });
  assert.deepEqual(rows.map(r => r.grade), labels);
  assert.deepEqual(rows.map(r => r.rank), labels.map(grade => gradeRank('YDS', grade)));
  assert.ok(rows.every(r => r.levels === outdoorGrades.YDS.length));
});
