import test from 'node:test';
import assert from 'node:assert/strict';
import { zoneLoad, loadTrends, validZoneRange, validZoneStats } from '../common/load.js';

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
