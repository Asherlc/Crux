import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalogueIdentity } from '../common/catalogue-id.js';
import { localDate } from '../common/workouts.js';
import * as session from '../common/session.js';

const source = readFileSync(new URL('../setting/attempt.js', import.meta.url), 'utf8');
const { attemptModel, attemptView } = new Function('catalogueIdentity', 'localDate', 'TextInput', 'Link', 'View', 'Text', 'detectedFalls', source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn { attemptModel, attemptView };')(
  catalogueIdentity, localDate, props => ({ type: 'TextInput', props }), (props, children) => ({ type: 'Link', props, children }),
  (props, children) => ({ type:'View', props, children }), (props, children) => ({ type:'Text', props, children }), session.detectedFalls);
const base = () => ({ mode:'Outdoor', startedAt:100000, finishedAt:200000, traceInterval:5,
  attempts:[
    { startedAt:110000, finishedAt:130000, duration:18000, grade:'5.10a/b', system:'YDS', style:'Redpoint', ascentM:12, lossM:3, falls:1, maxFallM:2.5, avgHeartRate:135, maxHeartRate:150 },
    { startedAt:140000, finishedAt:150000, duration:10000, grade:'5.8', system:'YDS', style:'Attempt' },
  ],
  trace:[[0,90,10],[5,100,12],[10,120,-20],[15,130,-10],[20,140,0],[25,150,-5],[30,140,10],[35,160,30],[40,170,50],[45,180,60],[50,190,70],[55,200,100]] });
function nodes(tree) { return !tree || typeof tree!=='object' ? [] : [tree,...(tree.children || []).flatMap(nodes)]; }
function texts(tree) { return nodes(tree).filter(n => n.type==='Text').map(n => n.children.join('')); }
function panels(tree) { return nodes(tree).filter(n => n.props.style?.position==='relative'); }

test('selects only this climb using session wall seconds and preserves other records', () => {
  const s=base(),original=JSON.parse(JSON.stringify(s));const m=attemptModel(s,0);
  assert.deepEqual(m.hr.points.map(p => p.ms),[0,5000,10000,15000,20000]);
  assert.deepEqual(m.hr.points.map(p => p.value),[120,130,140,150,140]);
  assert.deepEqual(m.altitude.points.map(p => p.value),[-20,-10,0,-5,10]);
  const second=attemptModel(s,1);assert.deepEqual(second.hr.points.map(p => p.value),[170,180,190]);
  assert.equal(m.wallMs,20000);attemptView(s,0);assert.deepEqual(s,original);
});

test('pauses, invalid timestamps and out-of-order rows stay absent without sorting or joining', () => {
  const s=base();s.pauses=[[115000,120000],[122000,124000]];
  s.trace=[[10,120,-10],[15,125,-5],[18,130,0],[20,135,5],[23,140,10],[25,145,15],[24,200,200],[25,201,201],null,[30,150,20],[-1,1,1],[NaN,1,1],[101,1,1]];
  const m=attemptModel(s,0);
  assert.deepEqual(m.hr.points.map(p => p.value),[120,135,145,150]);
  assert.deepEqual(m.hr.points.map(p => p.ms),[0,10000,15000,20000]);
  const tree=attemptView(s,0);
  assert.ok(nodes(tree).filter(n => n.props.style?.position==='absolute').every(n => n.props.style?.width==='4px' && n.props.style?.height==='4px'));
  assert.ok(nodes(tree).every(n => !n.props.style?.backgroundImage));
  assert.ok(texts(tree).includes('Dots are recorded samples on climb wall time. Pauses and gaps stay empty.'));
});

test('HR and altitude channels remain independent and signed altitude including zero is measured', () => {
  const s=base();s.trace=[[10,0,-12.5],[15,130,null],[20,null,0],[25,NaN,3.5],[30,Infinity,-4]];
  const m=attemptModel(s,0);
  assert.deepEqual(m.hr.points,[{ms:5000,value:130}]);
  assert.deepEqual(m.altitude.points.map(p => p.value),[-12.5,0,3.5,-4]);
  assert.equal(m.altitude.min,-12.5);assert.equal(m.altitude.max,3.5);
  const labels=texts(attemptView(s,0));assert.ok(labels.includes('-12.5–3.5 m · 4 samples'));
  assert.ok(labels.includes('Only sample · 130 bpm at 0m 5s'));
  for(const value of [-1,0,255,'130',null,NaN,Infinity]) {s.trace=[[10,value,0]];assert.equal(attemptModel(s,0).hr.points.length,0);assert.equal(attemptModel(s,0).altitude.points.length,1);}
});

test('sparse and thinned traces remain exact observations with no holds or invented endpoints', () => {
  const s=base();s.finishedAt=1200000;s.attempts[0].finishedAt=1100000;s.traceInterval=80;
  s.trace=[[0,100,0],[15,120,-10],[95,125,null],[700,null,20],[1000,160,25],[1100,180,40]];
  const m=attemptModel(s,0);assert.deepEqual(m.hr.points.map(p => p.ms),[5000,85000,990000]);
  const [hr,altitude]=panels(attemptView(s,0));assert.equal(hr.children.length,3);assert.equal(altitude.children.length,3);
  const positions=hr.children.map(n => parseFloat(n.props.style?.left));assert.ok(positions[0]>6);assert.equal(positions[2],94);
  const labels=texts(attemptView(s,0));assert.ok(labels.includes('First · 120 bpm at 0m 5s'));assert.ok(labels.includes('Finish · 16m 30s'));
  assert.equal(m.hr.points.some(p => p.ms===0),false);
});

test('rendered review retains grade/style, recorded duration and summary gain/loss/falls without recomputing', () => {
  const s=base(),labels=texts(attemptView(s,0));
  assert.ok(labels.includes('Climb 1 · 5.10a/b YDS'));assert.ok(labels.includes('Redpoint'));
  assert.ok(labels.includes('Recorded duration · 0m 18s'));assert.ok(labels.includes('Finish · 0m 20s'));
  assert.ok(labels.includes('Recorded gain 12 m · loss 3 m'));assert.ok(labels.includes('Falls 1 · longest fall 2.5 m'));
  assert.ok(labels.includes('Recorded HR avg 135 bpm · max 150 bpm'));
  assert.ok(labels.includes('120–150 bpm · 5 samples'));
  assert.ok(labels.includes('First · 120 bpm at 0m 0s'));assert.ok(labels.includes('Last · 140 bpm at 0m 20s'));
});

test('zero summary metrics and one-sample flat plots remain explicit', () => {
  const s=base();Object.assign(s.attempts[0],{duration:0,ascentM:0,lossM:0,falls:0,maxFallM:0,finishedAt:110000});s.trace=[[10,120,0]];
  const m=attemptModel(s,0),tree=attemptView(s,0),labels=texts(tree);
  assert.equal(m.wallMs,0);assert.ok(labels.includes('Recorded duration · 0m 0s'));assert.ok(labels.includes('Recorded gain 0 m · loss 0 m'));assert.ok(labels.includes('Falls 0 · longest fall 0 m'));
  assert.ok(labels.includes('0 m · 1 sample'));assert.ok(labels.includes('Only sample · 0 m at 0m 0s'));
  for(const plot of panels(tree)) {assert.equal(plot.children.length,1);assert.equal(plot.children[0].props.style.top,'50%');assert.equal(plot.children[0].props.style.left,'50%');}
});

test('legacy, invalid bounds and empty channels disclose missing charts and retain recorded summary', () => {
  const legacy={mode:'Indoor',attempts:[{grade:'6a',system:'French',style:'Flash',duration:1000,ascentM:5,avgHeartRate:122,maxHeartRate:150}]};
  const tree=attemptView(legacy,0),labels=texts(tree);assert.equal(panels(tree).length,0);
  assert.ok(labels.includes('Climb timestamps unavailable. Recorded summary only.'));
  assert.ok(labels.includes('Recorded HR avg 122 bpm · max 150 bpm'));
  assert.ok(labels.includes('No measured HR samples in this climb.'));assert.ok(labels.includes('No measured altitude samples in this climb.'));
  assert.ok(labels.includes('Recorded gain 5 m · loss Unavailable'));assert.ok(labels.includes('Falls Unavailable · longest fall Unavailable'));
  const s=base();s.trace=[];assert.equal(panels(attemptView(s,0)).length,0);
  for(const values of [{startedAt:null},{finishedAt:105000},{finishedAt:210000},{startedAt:90000}]) {
    const s=base();Object.assign(s.attempts[0],values);assert.equal(attemptModel(s,0).timed,false);assert.equal(panels(attemptView(s,0)).length,0);
  }
  for(const [s,i] of [[null,0],[{},0],[base(),-1],[base(),0.5],[base(),2],[{attempts:[null]},0]]) assert.equal(attemptView(s,i),null);
});

test('all modes return only bounded stock native View/Text elements with time and value geometry', () => {
  for(const mode of ['Indoor','Boulder','Outdoor']) {
    const s=base();s.mode=mode;const tree=attemptView(s,0);
    assert.ok(nodes(tree).every(n => n.type==='View' || n.type==='Text'));
    for(const p of panels(tree)) {assert.equal(p.props.style.height,'90px');assert.equal(p.props.style.width,'100%');}
    const dots=nodes(tree).filter(n => n.props.style?.position==='absolute');
    dots.forEach(n => {const {left,top}=n.props.style;assert.match(left,/%$/);assert.match(top,/%$/);assert.ok(parseFloat(left)>=6 && parseFloat(left)<=94);assert.ok(parseFloat(top)>=12 && parseFloat(top)<=88);});
    assert.doesNotMatch(JSON.stringify(tree),/https?:|svg|canvas|Difficulty timeline/);
    const h=panels(tree)[0];assert.equal(h.children[0].props.style.left,'6%');assert.equal(h.children.at(-1).props.style.left,'94%');
  }
});

test('worst-case 240-row review stays lightweight and oversized traces disclose their bound', () => {
  const s=base();s.finishedAt=2000000;s.attempts[0].startedAt=s.startedAt;s.attempts[0].finishedAt=s.startedAt+1195000;
  s.trace=Array.from({length:240},(_,i) => [i*5,100+i%100,-40+i%80]);
  const m=attemptModel(s,0),tree=attemptView(s,0);assert.equal(m.hr.points.length,240);assert.equal(m.altitude.points.length,240);
  assert.ok(nodes(tree).length<530,nodes(tree).length);assert.equal(nodes(tree).filter(n => n.props.style?.position==='absolute').length,480);
  s.trace.push([1200,200,300]);assert.ok(texts(attemptView(s,0)).includes('First 240 trace rows reviewed.'));
});

function detectedSession(mode = 'Outdoor') {
  const s = session.createSession(mode, 100000);
  session.startAttempt(s, 110000, { discipline: mode === 'Indoor' ? 'lead' : 'rock', system: 'YDS', grade: '5.9' });
  session.recordSample(s, { at: 115000, fallM: 2.5 });
  session.pauseSession(s, 120000);
  session.resumeSession(s, 150000);
  session.recordSample(s, { at: 175000, fallM: 4 });
  session.finishAttempt(s, 180000);
  session.finishSession(s, 190000);
  s.trace = [[10, 120, 0], [15, 130, 5], [75, 140, 10], [80, 125, 12]];
  return s;
}

test('real detected estimates use confirmation wall time including pauses behind altitude dots only', () => {
  for (const mode of ['Indoor', 'Outdoor']) {
    const s = detectedSession(mode);
    const original = structuredClone(s);
    const events = session.detectedFalls(s, s.attempts[0]);
    assert.deepEqual(events, [{ at: 115000, metres: 2.5 }, { at: 175000, metres: 4 }]);
    events[0].metres = 99;
    const tree = attemptView(s, 0);
    const labels = texts(tree);
    assert.ok(labels.includes('0:05 · 2.5 m'));
    assert.ok(labels.includes('1:05 · 4 m'));
    assert.ok(labels.some(label => label.includes('measured from climb start including pauses')));
    assert.ok(labels.some(label => label.includes('Only the first 12 are shown. Editing totals leaves these estimates unchanged.')));
    const [hr, alt] = panels(tree);
    assert.equal(hr.children.length, 4);
    assert.equal(alt.children.length, 6);
    assert.deepEqual(alt.children.slice(0, 2).map(n => n.props.style.width), ['1px', '1px']);
    assert.deepEqual(alt.children.slice(2).map(n => n.props.style.width), ['4px', '4px', '4px', '4px']);
    assert.equal(parseFloat(alt.children[0].props.style.left), 6 + 5000 / 70000 * 88);
    assert.ok(labels.includes('Coral lines · estimated fall confirmations'));
    assert.deepEqual(s, original);
    s.trace = [];
    assert.ok(texts(attemptView(s, 0)).includes('1:05 · 4 m'));
    assert.ok(!texts(attemptView(s, 0)).includes('Coral lines · estimated fall confirmations'));
  }
});

test('first twelve detections stay bounded independently of summary totals and invalid or legacy events stay absent', () => {
  const s = session.createSession('Outdoor', 100000);
  session.startAttempt(s, 110000, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  for (let i = 1; i <= 14; i++) session.recordSample(s, { at: 110000 + i * 1000, fallM: i });
  session.finishAttempt(s, 130000);
  session.finishSession(s, 140000);
  assert.equal(s.attempts[0].falls, 14);
  assert.equal(session.detectedFalls(s, s.attempts[0]).length, 12);
  assert.equal(texts(attemptView(s, 0)).filter(label => /^0:\d{2} · \d+ m$/.test(label)).length, 12);
  for (const events of [undefined, [[109999, 2]], [[111000, -1]], [[111000, 1], [111000, 2]], Array.from({ length: 13 }, (_, i) => [111000 + i, 1])]) {
    s.attempts[0].fallEvents = events;
    assert.ok(!texts(attemptView(s, 0)).includes('Detected fall estimates'));
  }
  for (const [mode, discipline] of [['Indoor', 'top-rope'], ['Boulder', 'boulder'], ['Outdoor', 'top-rope']]) {
    s.mode = mode;
    s.attempts[0].discipline = discipline;
    s.attempts[0].fallEvents = [[111000, 2]];
    assert.ok(!texts(attemptView(s, 0)).includes('Detected fall estimates'));
  }
  s.mode = 'Outdoor'; s.attempts[0].discipline = 'lead';
  assert.ok(texts(attemptView(s, 0)).includes('Detected fall estimates'));
});


test('tiny positive estimates stay distinct from zero and invalid timing never draws estimate markers', () => {
  const s = detectedSession();
  s.attempts[0].fallEvents[0][1] = 0.001;
  const labels = texts(attemptView(s, 0));
  assert.ok(labels.includes('0:05 · <0.1 m'));
  assert.ok(!labels.some(label => /m estimated$/.test(label)));
  for (const change of [{ startedAt: null }, { startedAt: NaN }, { finishedAt: 105000 }, { finishedAt: 200000 }]) {
    const invalid = structuredClone(s);
    Object.assign(invalid.attempts[0], change);
    const tree = attemptView(invalid, 0);
    assert.ok(!texts(tree).includes('Detected fall estimates'));
    assert.ok(!nodes(tree).some(node => node.props.style?.width === '1px'));
  }
  delete s.attempts[0].fallEvents;
  const tree = attemptView(s, 0);
  assert.ok(!texts(tree).some(label => label.includes('Only the first 12')));
  assert.ok(!nodes(tree).some(node => node.props.style?.width === '1px'));
});

test('review links only the recorded IDs and omits private data from the tick summary', () => {
  const record = base();
  const climb = record.attempts[0];
  const id = '6cc9b5d5-02d5-555a-948b-e2fffc9bd82c';
  Object.assign(climb, { routeName: 'Corner', discipline: 'lead', beta: 'private', catalogue: { openbeta: id, mountainProject: '105736399' } });
  const shown = nodes(attemptView(record, 0));
  assert.deepEqual(shown.filter(n => n.type === 'Link').map(n => n.props.source),
    ['https://www.mountainproject.com/route/105736399', 'https://openbeta.io/climb/' + id]);
  assert.equal(shown.find(n => n.type === 'TextInput').props.value, localDate(climb.startedAt) + ' · Corner · 5.10a/b · lead · Redpoint');
  climb.unreviewed = true;
  assert.ok(!nodes(attemptView(record, 0)).some(n => n.type === 'Link'));
  Object.assign(climb, { unreviewed: false, catalogue: { mountainProject: '9/bad' } });
  assert.ok(!nodes(attemptView(record, 0)).some(n => n.type === 'Link'));
});
