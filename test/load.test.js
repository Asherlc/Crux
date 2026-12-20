import test from 'node:test';
import assert from 'node:assert/strict';
import { zoneLoad, loadDays, trainingSources, loadTrends, validZoneRange, validZoneStats, zonePercent } from '../common/load.js';

const range=[50,90,130,170,210,250];
const measured=(startedAt,load,mode='Outdoor',extra={})=>({session:{mode,startedAt,finishedAt:startedAt+60000,phase:'finished',hrZones:{range:range.slice(),ms:[load*60000,0,0,0,0]},...extra}});
function localOffset(now,offset,hour=12) {
  const date=new Date(now);date.setHours(hour,0,0,0);date.setDate(date.getDate()+offset);return date.getTime();
}

test('zone load validates canonical thresholds and weights measured zone milliseconds', () => {
  const session={hrZones:{range,ms:[60000,120000,0,30000,60000]}};
  const before=JSON.stringify(session);
  assert.equal(zoneLoad(session),12);
  assert.equal(JSON.stringify(session),before);
  assert.equal(zoneLoad({hrZones:{range,ms:[0,0,0,0,0]},hrCoverageMs:1}),0);
  assert.equal(zoneLoad({hrZones:{range,ms:[0,0,0,0,0]}}),null);
});

test('zone load rejects sparse, unordered, out-of-range and inconsistent measurements', () => {
  const sparse=range.slice();delete sparse[2];
  const sparseMs=[0,0,0,0,0];delete sparseMs[3];
  for(const invalid of [
    {range:sparse,ms:[0,0,0,0,0]},
    {range:[50,90,90,170,210,250],ms:[0,0,0,0,0]},
    {range:[0,90,130,170,210,250],ms:[0,0,0,0,0]},
    {range:[50,90,130,170,210,255],ms:[0,0,0,0,0]},
    {range,ms:sparseMs},
    {range,ms:[0,0,0,-1,0]},
    {range,ms:[0,0,0,Infinity,0]},
  ]) assert.equal(zoneLoad({hrZones:invalid}),null);
  assert.equal(zoneLoad({hrZones:{range,ms:[60000,0,0,0,0]},hrCoverageMs:59999}),null);
  assert.equal(zoneLoad({hrZones:{range,ms:[0,0,0,0,0]},hrCoverageMs:NaN}),null);
});

test('shared threshold validation rejects sparse and non-canonical ranges', () => {
  const sparse = range.slice(); delete sparse[2];
  assert.equal(validZoneRange(range), true);
  assert.equal(validZoneRange(sparse), false);
  assert.equal(validZoneRange([50, 90, 90, 170, 210, 250]), false);
  assert.equal(validZoneRange([50, 90, 130, 170, 210]), false);
  assert.equal(validZoneStats({ hrZones: { range, ms: [0, 0, 0, 0, 0] }, hrCoverageMs: 0 }), true);
  assert.equal(validZoneStats({ hrZones: { range, ms: [0, 0, 0, 0, 0] }, hrCoverageMs: NaN }), false);
  assert.equal(validZoneStats({ hrZones: { range, ms: [0, 0, 0] } }), false);
});

test('42 local days include window boundaries and compute daily averages and qualified ratio', () => {
  const now=new Date(2026,11,18,15).getTime();
  const history=[
    measured(localOffset(now,-42),9),
    measured(localOffset(now,-41),1),
    measured(localOffset(now,-7),2),
    measured(localOffset(now,-6),3,'Hangboard'),
  ];
  const before=JSON.stringify(history);
  const result=loadTrends(history,now);
  assert.equal(result.days.length,42);
  assert.equal(result.days[0].date,new Date(localOffset(now,-41)).toLocaleDateString('en-CA'));
  assert.equal(result.days[0].load,1);
  assert.equal(result.days[0].sessions,1);
  assert.equal(result.days[0].measured,1);
  assert.equal(result.days[34].load,2); // day -7 belongs to the previous week
  assert.equal(result.days[35].load,3); // day -6 begins the current week
  assert.deepEqual(result.current,{load:3,sessions:1,measured:1,average:3/7});
  assert.deepEqual(result.previous,{load:2,sessions:1,measured:1,average:2/7});
  assert.equal(result.base.load,6);
  assert.equal(result.base.average,6/42);
  assert.equal(result.ratio,3);
  assert.equal(JSON.stringify(history),before);
});

test('ratio is withheld for incomplete coverage, unmeasured sessions or zero base', () => {
  const now=new Date(2026,5,15,12).getTime();
  const noCoverage=[measured(localOffset(now,-3),2)];
  assert.equal(loadTrends(noCoverage,now).ratio,null);
  const unmeasured={session:{mode:'Outdoor',startedAt:localOffset(now,-2),finishedAt:localOffset(now,-2)+1000,phase:'finished'}};
  const partial=[measured(localOffset(now,-50),1),measured(localOffset(now,-1),2),unmeasured];
  const trend=loadTrends(partial,now);
  assert.equal(trend.current.sessions,2);
  assert.equal(trend.current.measured,1);
  assert.equal(trend.ratio,null);
  const zero=[measured(localOffset(now,-50),0,{})];
  assert.equal(loadTrends(zero,now).ratio,null);
});

test('unfinished, future and other-mode sessions are excluded from the selected scope', () => {
  const now=new Date(2026,1,20,12).getTime();
  const unfinished={session:{mode:'Outdoor',startedAt:localOffset(now,-1),finishedAt:null,phase:'rest',hrZones:{range,ms:[60000,0,0,0,0]}}};
  const future=measured(localOffset(now,1),10);
  const history=[measured(localOffset(now,-45),4,'Indoor'),measured(localOffset(now,-2),2,'Outdoor'),unfinished,future];
  const outdoor=loadTrends(history,now,'Outdoor');
  assert.equal(outdoor.current.sessions,1);
  assert.equal(outdoor.current.load,2);
  assert.equal(outdoor.ratio,null); // no older Outdoor load establishes coverage
  const all=loadTrends(history,now);
  assert.equal(all.current.sessions,1);
  assert.equal(all.current.load,2);
  const indoor=loadTrends(history,now,'Indoor');
  assert.equal(indoor.current.sessions,0);
  assert.equal(indoor.current.load,null);
  const climbing=loadTrends(history,now,'Climbing');
  assert.equal(climbing.current.sessions,1);
  assert.equal(climbing.current.load,2);
});

test('training-excluded entries do not affect rolling counts, measurements or ratio coverage', () => {
  const now=new Date(2026,1,20,12).getTime();
  const unmeasured=measured(localOffset(now,-1),1);
  delete unmeasured.session.hrZones;
  const history=[
    measured(localOffset(now,-45),4),
    { ...measured(localOffset(now,-2),2), trainingExcluded:true },
    { ...unmeasured, trainingExcluded:true },
  ];
  const result=loadTrends(history,now);
  assert.equal(result.current.sessions,0);
  assert.equal(result.current.measured,0);
  assert.equal(result.current.load,null);
  assert.equal(result.base.sessions,0);
  assert.equal(result.ratio,null);

  history.push(measured(localOffset(now,-1),3));
  const included=loadTrends(history,now);
  assert.equal(included.current.sessions,1);
  assert.equal(included.current.measured,1);
  assert.equal(included.current.load,3);
  assert.equal(included.ratio,6);
});

test('calendar windows advance by local dates across daylight-saving changes', () => {
  const now=new Date(2026,2,8,15).getTime();
  const result=loadTrends([],now);
  assert.equal(result.days.length,42);
  const expected=new Date(now);expected.setHours(0,0,0,0);expected.setDate(expected.getDate()-41);
  for(const day of result.days) {
    assert.equal(day.date,`${expected.getFullYear()}-${String(expected.getMonth()+1).padStart(2,'0')}-${String(expected.getDate()).padStart(2,'0')}`);
    expected.setDate(expected.getDate()+1);
  }
  assert.equal(result.days[41].date,'2026-03-08');
  assert.equal(result.base.average,null);
  assert.equal(result.ratio,null);
});


function overnight(start, midnight, end) {
  return { mode: 'Outdoor', phase: 'finished', startedAt: start, finishedAt: end, pausedMs: 0,
    hrZones: { range: range.slice(), ms: [30000, 30000, 0, 0, 0] }, hrCoverageMs: 60000,
    hrDays: [[start, 0, 0, 0, 0, 0, 0], [midnight, 30000, 30000, 0, 0, 0, 0]] };
}

test('day checkpoints conserve zones and coverage across midnight without estimating gaps', () => {
  const midnight = new Date(2026, 2, 8).getTime();
  const session = overnight(midnight - 30000, midnight, midnight + 30000);
  const before = JSON.stringify(session);
  assert.deepEqual(loadDays(session), [
    { date: '2026-03-07', ms: [30000, 0, 0, 0, 0], load: 0.5, coverageMs: 30000 },
    { date: '2026-03-08', ms: [0, 30000, 0, 0, 0], load: 1, coverageMs: 30000 },
  ]);
  assert.equal(JSON.stringify(session), before);
  const days = loadTrends([{ session }], midnight + 60000);
  assert.equal(days.current.sessions, 1);
  assert.equal(days.current.measured, 1);
  assert.equal(days.days[40].sessions, 1);
  assert.equal(days.days[41].sessions, 1);
  assert.equal(days.current.load, 1.5);
  assert.equal(days.firstMeasurement, '2026-03-07');
});

test('DST local days, skipped observation days and below-zone measurements remain measured', () => {
  for (const [month, day] of [[2, 8], [10, 1]]) {
    const start = new Date(2026, month, day).getTime();
    const next = new Date(2026, month, day + 1).getTime();
    const session = overnight(start, next, next + 30000);
    session.hrDays[1][1] = next - start;
    session.hrDays[1][2] = 0;
    session.hrCoverageMs = next - start + 30000;
    session.hrZones.ms = [0, 30000, 0, 0, 0];
    const rows = loadDays(session);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].coverageMs, next - start);
    assert.equal(rows[0].load, 0);
    assert.equal(rows[0].fallback, undefined);
  }
  const start = new Date(2026, 5, 1, 12).getTime();
  const later = new Date(2026, 5, 3, 12).getTime();
  const session = overnight(start, later, later + 30000);
  assert.deepEqual(loadDays(session).map(row => row.date), ['2026-06-01', '2026-06-03']);
});

test('malformed checkpoints fall back wholly and identify fallback rows', () => {
  const midnight = new Date(2026, 5, 2).getTime();
  const good = overnight(midnight - 30000, midnight, midnight + 30000);
  const mutations = [
    s => { delete s.hrDays; },
    s => { s.hrDays = []; },
    s => { s.hrDays[1] = null; },
    s => { s.hrDays[1] = {}; },
    s => { delete s.hrDays[1]; },
    s => { delete s.hrDays[1][3]; },
    s => { s.hrDays[0][1] = 1; },
    s => { s.hrDays[1][1] = Infinity; },
    s => { s.hrDays[1][2] = -1; },
    s => { s.hrDays[1][0] = s.finishedAt; },
    s => { s.hrDays[1][0] = s.startedAt; },
    s => { s.hrDays[1][0] = midnight - 1; }, // duplicate local date
    s => { s.hrDays[1][0] += 0.5; },
    s => { s.hrDays[1][1] = 0; },
    s => { s.hrDays[1][2] = 30001; },
    s => { s.hrCoverageMs = 60001; }, // more coverage than wall time
    s => { delete s.hrCoverageMs; },
    s => { s.hrDays = Array(367).fill(s.hrDays[0]); },
  ];
  for (const mutate of mutations) {
    const session = JSON.parse(JSON.stringify(good));
    mutate(session);
    const result = loadDays(session);
    assert.equal(result.length, 1);
    assert.equal(result[0].fallback, true);
    assert.equal(result[0].date, '2026-06-01');
    assert.equal(result[0].load, zoneLoad(session));
    assert.deepEqual(result[0].ms, good.hrZones.ms);
  }
  assert.deepEqual(loadDays({ startedAt: midnight }), []);
  const legacy = { ...good }; delete legacy.hrDays; delete legacy.hrCoverageMs;
  assert.equal(loadDays(legacy)[0].coverageMs, null);
  const copy = loadDays(legacy); copy[0].ms[0] = 999;
  assert.equal(legacy.hrZones.ms[0], 30000);
});

test('partial windows allocate only measured days and count a session once per summary', () => {
  const now = new Date(2026, 5, 15, 12).getTime();
  const edge = localOffset(now, -6, 0);
  const session = overnight(edge - 30000, edge, edge + 30000);
  const trend = loadTrends([{ session }], now);
  assert.equal(trend.previous.load, 0.5);
  assert.equal(trend.current.load, 1);
  assert.equal(trend.previous.sessions, 1);
  assert.equal(trend.current.sessions, 1);
  assert.equal(trend.base.sessions, 1);
  const windowStart = localOffset(now, -41, 0);
  const crossing = overnight(windowStart - 30000, windowStart, windowStart + 30000);
  const partial = loadTrends([{ session: crossing }], now);
  assert.equal(partial.base.load, 1);
  assert.equal(partial.base.sessions, 1);
  assert.equal(partial.firstMeasurement, localDayForTest(windowStart - 30000));
});

function localDayForTest(at) {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function recording(start, end, extra = {}) {
  return { session: { mode: 'Outdoor', phase: 'finished', startedAt: start, finishedAt: end, ...extra } };
}

test('source selection prioritizes measurement, coverage, active duration and earlier start', () => {
  const start = new Date(2026, 5, 15).getTime(), now = start + 100000;
  const raw = recording(start, start + 60000);
  const measuredShort = measured(start + 1000, 0.01);
  assert.deepEqual(trainingSources([raw, measuredShort], now).sessions, [measuredShort.session]);
  const larger = measured(start + 2000, 0.02);
  assert.deepEqual(trainingSources([measuredShort, larger], now).sessions, [larger.session]);
  const longer = recording(start + 3000, start + 90000, { hrZones: { range, ms: [1200, 0, 0, 0, 0] } });
  assert.deepEqual(trainingSources([larger, longer], now).sessions, [longer.session]);
  const earlier = recording(start + 2000, start + 89000, { hrZones: { range, ms: [1200, 0, 0, 0, 0] } });
  assert.deepEqual(trainingSources([longer, earlier], now).sessions, [earlier.session]);
  const covered = recording(start + 4000, start + 10000, { hrZones: { range, ms: [0, 0, 0, 0, 0] }, hrCoverageMs: 3000 });
  assert.deepEqual(trainingSources([earlier, covered], now).sessions, [covered.session]);
  const excluded = { ...covered, trainingExcluded: true };
  assert.deepEqual(trainingSources([raw, excluded], now).sessions, [raw.session]);
});

test('greedy selection rejects conflicts only against accepted sources, touching and cross modes survive', () => {
  const start = new Date(2026, 5, 15).getTime(), now = start + 100000;
  const a = recording(start, start + 10000);
  const b = recording(start + 9000, start + 19000);
  const c = recording(start + 18000, start + 28000);
  const touch = recording(start + 28000, start + 38000);
  const indoor = recording(start, start + 10000, { mode: 'Indoor' });
  const result = trainingSources([b, c, a, touch, indoor], now);
  assert.deepEqual(result.duplicates, [b.session]);
  assert.ok(result.sessions.includes(a.session));
  assert.ok(result.sessions.includes(c.session));
  assert.ok(result.sessions.includes(touch.session));
  assert.ok(result.sessions.includes(indoor.session));
  assert.equal(trainingSources([a, indoor], now, 'Indoor').sessions[0], indoor.session);
});

test('fully located pauses leave real holes, unknown or partial pause timing uses wall bounds', () => {
  const start = new Date(2026, 5, 15).getTime(), now = start + 100000;
  const pausing = recording(start, start + 90000, { pausedMs: 30000, pauses: [[start + 30000, start + 60000]] });
  const hole = recording(start + 30000, start + 60000);
  assert.equal(trainingSources([pausing, hole], now).sessions.length, 2);
  const unknown = recording(start, start + 90000, { pausedMs: 30000 });
  assert.deepEqual(trainingSources([unknown, hole], now).duplicates, [hole.session]);
  const partial = recording(start, start + 90000, { pausedMs: 30000, pauses: [[start + 30000, start + 40000]] });
  assert.deepEqual(trainingSources([partial, hole], now).duplicates, [hole.session]);
  const crosses = recording(start + 25000, start + 35000);
  assert.deepEqual(trainingSources([pausing, crosses], now).duplicates, [crosses.session]);
  const many = recording(start, start + 90000, { pausedMs: 30000,
    pauses: [[start + 10000, start + 20000], [start + 30000, start + 40000], [start + 50000, start + 60000]] });
  const secondHole = recording(start + 30000, start + 40000);
  assert.equal(trainingSources([many, secondHole], now).sessions.length, 2);
});

test('invalid bounds, future, fully paused and excluded sources cannot suppress valid sessions', () => {
  const start = new Date(2026, 5, 15).getTime(), now = start + 100000;
  const valid = recording(start, start + 60000);
  const bad = [null, {}, recording(start, start), recording(start, now + 1),
    recording(start, start + 60000, { pausedMs: -1 }),
    recording(start, start + 60000, { pausedMs: NaN }),
    recording(start, start + 60000, { pausedMs: 60000 }),
    recording(NaN, start + 60000), recording(start, start + 60000, { phase: 'paused' })];
  const before = JSON.stringify(valid);
  assert.deepEqual(trainingSources([...bad, valid], now).sessions, [valid.session]);
  assert.equal(JSON.stringify(valid), before);
  const result = loadTrends([valid], now);
  assert.equal(result.firstMeasurement, null);
  assert.equal(result.current.sessions, 1);
  assert.equal(result.current.load, null);
});

test('through uses known overnight days even when the recording finishes after the displayed date', () => {
  const midnight = new Date(2026, 5, 15).getTime();
  const session = overnight(midnight - 30000, midnight, midnight + 30000);
  const duplicate = recording(midnight - 20000, midnight + 20000);
  const later = recording(midnight + 60000, midnight + 70000);
  const now = midnight + 100000;
  const trend = loadTrends([{ session }, duplicate, later], now, 'all', midnight - 1000);
  assert.equal(trend.days[41].date, '2026-06-14');
  assert.equal(trend.current.load, 0.5);
  assert.equal(trend.current.sessions, 1);
  assert.equal(trend.duplicates, 1);
  assert.equal(trend.firstMeasurement, '2026-06-14');
  assert.equal(loadTrends([{ session }], now, 'all', now + 86400000).days[41].date, '2026-06-15');
  assert.equal(loadTrends([{ session }], now, 'all', NaN).days[41].date, '2026-06-15');
});


test('eligibility starts at the first measured day and duplicate counts respect the displayed window', () => {
  const now = new Date(2026, 5, 15, 12).getTime();
  const startedAt = localOffset(now, -50);
  const observedAt = localOffset(now, -2);
  const session = recording(startedAt, observedAt + 60000, {
    hrZones: { range, ms: [60000, 0, 0, 0, 0] }, hrCoverageMs: 60000,
    hrDays: [[observedAt, 0, 0, 0, 0, 0, 0]]
  }).session;
  const result = loadTrends([{ session }], now);
  assert.equal(result.firstMeasurement, localDayForTest(observedAt));
  assert.equal(result.ratio, null);
  const outside = recording(localOffset(now, -60), localOffset(now, -59));
  const oldCopy = recording(localOffset(now, -60) + 1, localOffset(now, -59) - 1);
  assert.equal(loadTrends([outside, oldCopy], now).duplicates, 0);
  const nextDay = localOffset(now, -1, 0);
  const futureOfThrough = recording(nextDay, nextDay + 60000);
  const duplicate = recording(nextDay + 1, nextDay + 59000);
  assert.equal(loadTrends([futureOfThrough, duplicate], now, 'all', nextDay - 1).duplicates, 0);
  assert.equal(loadTrends([futureOfThrough, duplicate], now).duplicates, 1);
});


test('zone percentages retain true zero and full values, show small positives honestly and round interior values', () => {
  for (const [ms, total, expected] of [[0, 1000, '0%'], [1000, 1000, '100%'], [365, 1000, '37%'],
    [1, 1000000, '<1%'], [9, 1000, '<1%'], [10, 1000, '1%'], [990, 1000, '99%'],
    [991, 1000, '>99%'], [999999, 1000000, '>99%'], [5e307, 1e308, '50%']]) {
    assert.equal(zonePercent(ms, total), expected);
  }
});

test('zone percentages reject missing, nonnumeric, nonfinite and inconsistent totals without coercion', () => {
  for (const [ms, total] of [[0, 0], [1, 0], [-1, 100], [101, 100], [1, -1], [null, 100], [undefined, 100],
    ['1', 100], [1, '100'], [1, null], [NaN, 100], [Infinity, 100], [1, Infinity], [1, NaN]]) {
    assert.equal(zonePercent(ms, total), '—');
  }
});
