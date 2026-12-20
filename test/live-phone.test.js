import { daylight } from '../common/daylight.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validFix } from '../common/outdoor.js';
import { validateLiveMap, validatePinRequest } from '../common/live-map.js';
import * as realLive from '../setting/live.js';
import * as companion from '../common/companion.js';
import * as areaActions from '../setting/areas.js';
import * as areas from '../common/areas.js';
import { readActivity, profileNames } from '../common/activity.js';
import { routeCatalog } from '../common/outdoor.js';
import { liveViews } from '../common/live.js';
import { createSession, startAttempt, recordSample, finishAttempt, pauseSession } from '../common/session.js';

// Spy only on renderer boundaries for call ordering. All validation and Live
// receiver/snapshot logic is real, with an additional full-import UI test below.
const mapCalls=[],pinCalls=[];
let failArea=false,pathChecks=0,areaReads=0;
const liveSource=readFileSync(new URL('../setting/live.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/export /g,'');
const live=new Function('profileNames','daylight','validateLiveMap','validatePinRequest','validFix','liveTrackView','readArea','livePinView',
  liveSource+'\nreturn {liveKey,validateLiveFrame,isLiveTab,clearLive,receiveLive,liveView};')(
  profileNames,daylight,validateLiveMap,validatePinRequest,point=>{pathChecks++;return validFix(point);},
  (frame,path,area,focus)=>{mapCalls.push({frame,path,area,focus});return Text({},['Live map']);},
  storage=>{areaReads++;if(failArea)throw Error('Bad area');return areaActions.readArea(storage);},
  (storage,frame,receivedAt)=>{pinCalls.push({storage,frame,receivedAt});return Text({},['Pin editor']);});

const frame = changes => ({startedAt:100000,at:120000,mode:'Indoor',phase:'climb',elapsedMs:20000,phaseMs:5000,
  heartRate:140,altitude:100,grade:'5.9',discipline:'lead',attempts:2,pitches:2,sends:1,falls:0,ascentM:10,partial:false,
  exercise:null,stage:'Climb',remainingMs:null,round:null,rounds:null,step:null,steps:null,rep:null,reps:null,done:null,goal:null,...changes});
function storage(tab='Live') {
  const values=new Map([['crux.view',JSON.stringify({tab})]]),reads=[],writes=[];
  return {values,reads,writes,getItem(key) {reads.push(key);if(key==='crux.history')throw Error('Live must not read history');return values.get(key);},
    setItem(key,value) {writes.push(key);values.set(key,value);},removeItem(key) {values.delete(key);},removeListener() {this.removed=true;}};
}
const sideSource=readFileSync(new URL('../app-side/index.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
function side(store, BaseSideService=value => value, liveApi=live) {
  let service;
  const deps={...companion,...areaActions,...areas,...liveApi,routeCatalog,readActivity,
    fetch:() => {throw Error('No external calls');},BaseSideService,AppSideService:value => {service=value;}};
  new Function(...Object.keys(deps),sideSource)(...Object.values(deps));
  service.settings=store;return service;
}
function send(service, f) {
  const replies=[];service.onRequest({method:'climbLive',frame:f},(error,data) => replies.push({error,data}));
  assert.equal(replies.length,1);assert.equal(replies[0].error,null);return replies[0].data;
}
function environment(t) {
  mapCalls.length=0;pinCalls.length=0;failArea=false;pathChecks=0;areaReads=0;
  const clock={now:200000},active=new Map(),all=new Map();let next=0;
  t.mock.method(Date,'now',() => clock.now);
  t.mock.method(globalThis,'setTimeout',(fn,delay) => {const id=++next;active.set(id,{fn,delay});all.set(id,{fn,delay});return id;});
  t.mock.method(globalThis,'clearTimeout',id => active.delete(id));
  const platform={};
  for(const name of ['View','Text','Button','TextInput']) {
    const old=globalThis[name];globalThis[name]=(props,children=[]) => ({type:name,props,children});
    t.after(() => {if(old===undefined)delete globalThis[name];else globalThis[name]=old;});
    platform[name]=globalThis[name];
  }
  return {clock,active,all,fire(id) {active.delete(id);all.get(id).fn();}};
}
function walk(tree) {return !tree || typeof tree!=='object'?[]:[tree,...(tree.children || []).flatMap(walk)];}
const texts=tree => walk(tree).filter(n => n.type==='Text').map(n => n.children.join(''));
function click(store,label) {const b=walk(live.liveView(store)).find(n => n.type==='Button' && n.props.label===label);assert.ok(b,label);b.props.onClick();}
const snapshot=store => JSON.parse(store.getItem(live.liveKey));

test('actual side receiver stores only a strict Live snapshot with phone arrival time, no history or network', t => {
  const {active}=environment(t),store=storage(),service=side(store),input=frame();
  assert.deepEqual(send(service,input),{watching:true});assert.deepEqual(snapshot(store),{receivedAt:200000,frame:input});
  assert.deepEqual(store.writes,['crux.live']);assert.equal(active.size,1);assert.equal(store.reads.includes('crux.history'),false);
  input.heartRate=999;assert.equal(snapshot(store).frame.heartRate,140);
  for(const tab of ['Logbook','Workout','Areas',undefined]) {store.setItem('crux.view',JSON.stringify({tab}));assert.deepEqual(send(service,frame({at:121000})),{watching:false});assert.equal(store.getItem(live.liveKey),undefined);}
  store.setItem('crux.view','broken');assert.deepEqual(send(service,frame()),{watching:false});
});

test('optional fall metrics are a strict bounded triple scoped to Indoor and Outdoor lead', t => {
  environment(t); const store = storage(), service = side(store);
  const falls = { nowFalls: 1, nowMaxFallM: 2.5, maxFallM: 4 };
  const good = frame({ ...falls, falls: 2 });
  assert.deepEqual(realLive.validateLiveFrame(good), good);
  assert.deepEqual(send(service, good), { watching: true });
  const raw = store.getItem(live.liveKey);
  const bad = [];
  for (let mask = 1; mask < 7; mask++) {
    const partial = {};
    Object.keys(falls).forEach((key, index) => { if (mask & (1 << index)) partial[key] = falls[key]; });
    bad.push(frame({ ...partial, falls: 2 }));
  }
  for (const [key, values] of Object.entries({ nowFalls: [-1, 0.5, 3, 1000001, undefined, NaN],
    nowMaxFallM: [-1, 10000001, undefined, Infinity], maxFallM: [-1, 10000001, undefined, NaN] })) {
    values.forEach(value => bad.push(frame({ ...falls, falls: 2, [key]: value })));
  }
  bad.push(frame({ ...falls, falls: 2, maxFallM: 2 }), frame({ ...falls, falls: null }),
    frame({ ...falls, falls: 2, nowFalls: null }), frame({ ...falls, falls: 2, maxFallM: null }),
    frame({ ...falls, falls: 2, discipline: 'top-rope' }), frame({ ...falls, falls: 2, mode: 'Outdoor', discipline: 'top-rope' }),
    frame({ ...falls, falls: 2, phase: 'rest' }), frame({ ...falls, falls: 2, phase: 'finished', heartRate: null, altitude: null }),
    frame({ nowFalls: null, nowMaxFallM: null, maxFallM: null, phase: 'rest' }),
    frame({ ...falls, falls: 2, mode: 'Boulder' }), frame({ ...falls, falls: 2, mode: 'Hangboard', grade: null }),
    frame({ ...falls, falls: 2, fallEvents: [[110000, 2.5]] }), frame({ ...falls, falls: 2, routeName: 'Private' }),
    { startedAt: 100000, at: 121000, closed: true, ...falls });
  for (const input of bad) {
    assert.throws(() => realLive.validateLiveFrame(input));
    assert.deepEqual(send(service, input), { watching: false });
    assert.equal(store.getItem(live.liveKey), raw);
  }
  for (const input of [frame(), frame({ nowFalls: 0, nowMaxFallM: 0, maxFallM: 0 }),
    frame({ nowFalls: 0, nowMaxFallM: null, maxFallM: null }),
    frame({ ...falls, falls: 2, phase: 'paused', heartRate: null, altitude: null }),
    frame({ ...falls, falls: 2, mode: 'Outdoor', discipline: 'lead' }),
    frame({ phase: 'rest', nowFalls: null, nowMaxFallM: null, maxFallM: 0 }),
    frame({ discipline: 'top-rope', nowFalls: null, nowMaxFallM: null, maxFallM: 4 })]) {
    assert.deepEqual(realLive.validateLiveFrame(input), input);
  }
});

test('real sender and side roundtrip fall scalars with legacy selectable fields and no history or event payloads', async t => {
  const env = environment(t), store = storage(), service = side(store, value => value, realLive);
  const s = createSession('Indoor', 100000, { discipline: 'lead' });
  startAttempt(s, 101000); recordSample(s, { fallM: 4, at: 102000 }); finishAttempt(s, 103000);
  startAttempt(s, 104000); recordSample(s, { fallM: 0.075, at: 105000 });
  s.current.routeName = 'Private route'; s.current.notes = 'Private note';
  const page = Object.assign({}, liveViews, { alive: true, session: s, render() {},
    request: async request => send(service, request.frame) });
  page.togglePhone(); await page.updatePhone(120000);
  const f = snapshot(store).frame;
  assert.equal(f.falls, 2); assert.equal(f.nowFalls, 1); assert.equal(f.nowMaxFallM, 0.075); assert.equal(f.maxFallM, 4);
  assert.equal('fallEvents' in f, false); assert.ok(!JSON.stringify(f).includes('Private'));
  assert.deepEqual(store.writes, ['crux.live']);
  click(store, 'Customize fields'); click(store, 'More fields'); click(store, 'More fields'); click(store, 'More fields');
  for (const name of ['Now falls', 'Now longest fall', 'Longest fall']) click(store, 'Add ' + name);
  click(store, 'Done'); let labels = texts(realLive.liveView(store));
  assert.ok(labels.includes('Now falls · 1')); assert.ok(labels.includes('Now longest fall · <0.1 m')); assert.ok(labels.includes('Longest fall · 4 m'));
  assert.equal(labels.some(label => /undefined|NaN/.test(label)), false);
  s.current.maxFallM = 0; pauseSession(s, 121000); await page.updatePhone(122000);
  labels = texts(realLive.liveView(store)); assert.ok(labels.includes('Now longest fall · 0 m'));
  assert.ok(labels.includes('Paused · timer frozen') || labels.some(label => label.includes('Paused')));
  // Old senders still render selected new fields safely.
  send(service, frame({ at: 123000 })); labels = texts(realLive.liveView(store));
  for (const name of ['Now falls', 'Now longest fall', 'Longest fall']) assert.ok(labels.includes(name + ' · Unavailable'));
  click(store, 'Customize fields');
  assert.ok(!walk(realLive.liveView(store)).some(n => n.props.label === 'Hangboard fields'));
  click(store, 'Bouldering fields');
  for (let i = 0; i < 4; i++) {
    const nodes = walk(realLive.liveView(store));
    assert.equal(nodes.some(n => /^(Add|Remove) (Now falls|Now longest fall|Longest fall)$/.test(n.props.label)), false);
    const more = nodes.find(n => n.props.label === 'More fields'); if (more) more.props.onClick(); else break;
  }
  click(store, 'Climbing fields');
  assert.ok(walk(realLive.liveView(store)).some(n => n.props.label === 'Remove Longest fall'));
  assert.equal(store.reads.includes('crux.history'), false);
  env.clock.now += 6000;
  assert.ok(texts(realLive.liveView(store)).includes('Connection stale'));
});

test('shape, bounds, unsafe data and paused current readings are rejected without replacing a good frame', t => {
  environment(t);const store=storage(),service=side(store);send(service,frame());const good=store.getItem(live.liveKey);
  const bad=[null,[],{},frame({coordinates:[1,2]}),frame({routeName:'Private'}),frame({at:99999}),frame({at:Infinity}),frame({elapsedMs:-1}),
    frame({heartRate:0}),frame({altitude:Infinity}),frame({attempts:1.5}),frame({partial:1}),frame({mode:'Other'}),frame({phase:'Other'}),
    frame({grade:{name:'secret'}}),frame({exercise:'x'.repeat(25)}),frame({stage:' '}),frame({round:3,rounds:2}),frame({done:3,goal:2}),
    frame({phase:'paused'}),frame({mode:'Hangboard',grade:'5.9'}),frame({mode:'Hangboard',grade:null,goal:501})];
  const missing=frame();delete missing.ascentM;bad.push(missing);
  const inherited=Object.assign(Object.create({secret:'x'}),frame());bad.push(inherited);
  bad.forEach(value => {assert.throws(() => live.validateLiveFrame(value));assert.deepEqual(send(service,value),{watching:false});assert.equal(store.getItem(live.liveKey),good);});
});

test('optional HR source accepts only generic labels with measured HR and preserves legacy absence', t => {
  environment(t); const store=storage(),service=side(store);
  for(const [index,hrSource] of ['watch','strap'].entries()) {
    const value=frame({at:120000+index*1000,hrSource});
    assert.deepEqual(realLive.validateLiveFrame(value),value); assert.deepEqual(send(service,value),{watching:true});
    assert.equal(snapshot(store).frame.hrSource,hrSource);
  }
  const good=store.getItem(live.liveKey);
  for(const hrSource of [undefined,null,'','Watch','Strap','sensor',0,false,[],{kind:'strap',name:'Private device'}]) {
    const input=frame({at:122000,hrSource});
    assert.throws(()=>realLive.validateLiveFrame(input),/HR source/);
    assert.deepEqual(send(service,input),{watching:false}); assert.equal(store.getItem(live.liveKey),good);
  }
  for(const input of [frame({at:122000,heartRate:null,hrSource:'watch'}),frame({at:122000,phase:'paused',heartRate:null,altitude:null,hrSource:'strap'}),
    frame({at:122000,phase:'finished',heartRate:null,altitude:null,hrSource:'watch'}),frame({at:122000,hrSource:'strap',deviceName:'Private device'}),
    {startedAt:100000,at:122000,closed:true,hrSource:'strap'}]) {
    assert.throws(()=>realLive.validateLiveFrame(input)); assert.deepEqual(send(service,input),{watching:false}); assert.equal(store.getItem(live.liveKey),good);
  }
  assert.deepEqual(send(service,frame({at:119999,hrSource:'watch'})),{watching:false}); assert.equal(store.getItem(live.liveKey),good);
  const legacy=frame({at:122000}); assert.deepEqual(send(service,legacy),{watching:true});
  assert.equal(Object.hasOwn(snapshot(store).frame,'hrSource'),false);
});

test('real Live UI shows current generic HR source including Hangboard and hides it on missing HR or stale arrival', t => {
  const env=environment(t);
  for(const mode of ['Indoor','Outdoor','Boulder','Hangboard']) {
    for(const hrSource of ['watch','strap']) {
      env.clock.now=200000;
      const store=storage(),service=side(store,undefined,realLive);
      const changes=mode==='Hangboard'?{mode,grade:null,discipline:'hangboard',phase:'rest',stage:'Hang',exercise:'Edge'}:{mode};
      send(service,frame({...changes,hrSource}));
      const label='HR source · '+(hrSource==='strap'?'Strap':'Watch');
      assert.equal(texts(realLive.liveView(store)).filter(value=>value===label).length,1);
      env.clock.now=206000; assert.ok(!texts(realLive.liveView(store)).includes(label));
      env.clock.now=199999; assert.ok(!texts(realLive.liveView(store)).includes(label));
      env.clock.now=200000; send(service,frame({...changes,at:121000}));
      assert.ok(!texts(realLive.liveView(store)).some(value=>value.startsWith('HR source')));
      send(service,frame({...changes,at:122000,phase:'paused',heartRate:null,altitude:null}));
      assert.ok(texts(realLive.liveView(store)).includes('HR paused'));
      assert.ok(!texts(realLive.liveView(store)).some(value=>value.startsWith('HR source')));
      realLive.clearLive(service);
    }
  }
});

test('replayed/superseded streams and wrong closes cannot erase or revive the newest stream', t => {
  environment(t);const store=storage(),service=side(store);send(service,frame());
  assert.deepEqual(send(service,frame()),{watching:false});assert.deepEqual(send(service,frame({at:119999})),{watching:false});
  send(service,frame({startedAt:110000,at:125000}));const good=store.getItem(live.liveKey);
  assert.deepEqual(send(service,frame({startedAt:100000,at:999000})),{watching:false});
  assert.deepEqual(send(service,{startedAt:100000,at:999000,closed:true}),{watching:false});assert.equal(store.getItem(live.liveKey),good);
  send(service,{startedAt:110000,at:124999,closed:true});assert.equal(store.getItem(live.liveKey),good);
  send(service,{startedAt:110000,at:125000,closed:true});assert.equal(store.getItem(live.liveKey),undefined);
  assert.deepEqual(send(service,frame({startedAt:110000,at:125000})),{watching:false});
  assert.deepEqual(send(service,frame({startedAt:110000,at:126000})),{watching:true}); // deliberate same-session toggle on
});

test('one guarded expiry never removes newer data and watermark survives expiry and side restart', t => {
  const env=environment(t),store=storage(),service=side(store);send(service,frame());const old=service.liveExpiry.id;
  env.clock.now+=2000;send(service,frame({at:122000}));const recent=service.liveExpiry.id;assert.equal(env.active.size,1);
  env.clock.now=206000;env.all.get(old).fn();assert.ok(store.getItem(live.liveKey));assert.equal(service.liveExpiry.id,recent);
  const fresh=texts(live.liveView(store));assert.ok(fresh.includes('140 bpm'));
  env.clock.now=208000;env.fire(recent);assert.equal(store.getItem(live.liveKey),undefined);assert.equal(env.active.size,0);
  assert.deepEqual(send(service,frame({at:122000})),{watching:false});
  send(service,frame({at:123000}));const restarted=side(store);assert.deepEqual(send(restarted,frame({at:123000})),{watching:false});
  live.clearLive(service);
});

test('render-time freshness removes current values at 6 seconds, future arrival and no-timer runtimes', t => {
  const env=environment(t),store=storage(),service=side(store);const original=globalThis.setTimeout;
  try {globalThis.setTimeout=undefined;send(service,frame());} finally {globalThis.setTimeout=original;}
  assert.equal(service.liveExpiry,undefined);assert.ok(texts(live.liveView(store)).includes('140 bpm'));
  env.clock.now=206000;let labels=texts(live.liveView(store));assert.ok(labels.includes('Connection stale'));assert.equal(labels.includes('140 bpm'),false);assert.ok(labels.some(s => s.includes('expired')));
  env.clock.now=199999;labels=texts(live.liveView(store));assert.equal(labels.includes('140 bpm'),false);
  store.setItem(live.liveKey,'{bad');assert.ok(texts(live.liveView(store)).includes('Waiting for watch'));
});

test('timer runtimes without clearTimeout keep only one callback and rearm for the latest snapshot', t => {
  const env=environment(t),store=storage(),service=side(store);const clear=globalThis.clearTimeout;
  try {
    globalThis.clearTimeout=undefined;send(service,frame());const first=service.liveExpiry.id;
    env.clock.now+=2000;send(service,frame({at:122000}));assert.equal(env.active.size,1);
    env.clock.now=206000;env.fire(first);assert.ok(store.getItem(live.liveKey));assert.equal(env.active.size,1);
    env.clock.now=208000;env.fire(service.liveExpiry.id);assert.equal(store.getItem(live.liveKey),undefined);assert.equal(env.active.size,0);
  } finally {globalThis.clearTimeout=clear;}
});

test('settings changes clear Live only when the actual selected tab changes and keep other storage', async t => {
  const env=environment(t),store=storage(),service=side(store);store.setItem('crux.plan','private plan');send(service,frame());
  await service.onSettingsChange({key:'crux.view',newValue:JSON.stringify({tab:'Logbook'})});assert.ok(store.getItem(live.liveKey)); // stale notification, actual tab Live
  store.setItem('crux.view',JSON.stringify({tab:'Logbook'}));await service.onSettingsChange({key:'crux.view',newValue:store.getItem('crux.view')});
  assert.equal(store.getItem(live.liveKey),undefined);assert.equal(env.active.size,0);assert.equal(store.getItem('crux.plan'),'private plan');
  store.setItem('crux.view',JSON.stringify({tab:'Live'}));assert.deepEqual(send(service,frame()),{watching:false});assert.deepEqual(send(service,frame({at:121000})),{watching:true});
});

test('tab exit rejects delayed closes and reopening keeps the actual newer saved snapshot', async t => {
  const env=environment(t),store=storage(),service=side(store);send(service,frame());
  store.setItem('crux.view',JSON.stringify({tab:'Logbook'}));
  await service.onSettingsChange({key:'crux.view',newValue:store.getItem('crux.view')});
  assert.equal(store.getItem(live.liveKey),undefined);assert.equal(env.active.size,0);
  assert.deepEqual(send(service,{startedAt:100000,at:120000,closed:true}),{watching:false});
  assert.equal(store.getItem(live.liveKey),undefined);
  store.setItem('crux.view',JSON.stringify({tab:'Live'}));env.clock.now+=1000;
  const newer=frame({startedAt:121000,at:122000,grade:'5.10a'});send(service,newer);
  const saved=store.getItem(live.liveKey),expiry=service.liveExpiry;
  assert.deepEqual(snapshot(store),{receivedAt:201000,frame:newer});
  assert.deepEqual(send(service,{startedAt:100000,at:999000,closed:true}),{watching:false});
  assert.deepEqual(send(service,{startedAt:121000,at:121999,closed:true}),{watching:false});
  assert.equal(store.getItem(live.liveKey),saved);assert.equal(service.liveExpiry,expiry);assert.equal(env.active.size,1);
  assert.ok(texts(live.liveView(store)).includes('5.10a · lead'));
});

test('real ZML onDestroy wrapper invokes receiver cleanup before platform teardown', async t => {
  const env=environment(t),store=storage();const prior={};
  for(const [key,value] of Object.entries({transferFile:{},image:{},messaging:{},Logger:{getLogger:() => ({log(){},error(){},debug(){}})},settings:{settingsStorage:store}})) {prior[key]=globalThis[key];globalThis[key]=value;}
  t.after(() => {for(const key of Object.keys(prior)) {if(prior[key]===undefined)delete globalThis[key];else globalThis[key]=prior[key];}});
  const {BaseSideService}=await import('@zeppos/zml/base-side');
  const service=side(store,BaseSideService);let stopped=0;
  service.messaging={offOnRequest(){return this;},stop(){assert.equal(store.getItem(live.liveKey),undefined);stopped++;}};
  service._onRequest=service.onRequest.bind(service);service._onSettingsChange=service.onSettingsChange.bind(service);
  send(service,frame());service.onDestroy();assert.equal(stopped,1);assert.equal(store.removed,true);assert.equal(env.active.size,0);
  assert.equal(service.liveDestroyed,true);assert.deepEqual(send(service,frame({at:121000})),{watching:false});
});

test('paused snapshots freeze values, hide current sensors and preserve Complete for completed Hangboard', t => {
  const env=environment(t),store=storage(),service=side(store);
  const paused=frame({mode:'Hangboard',phase:'paused',grade:null,discipline:'hangboard',exercise:'20 mm edge',stage:'Complete',remainingMs:0,
    heartRate:null,altitude:null,round:2,rounds:2,step:3,steps:3,rep:5,reps:5,done:30,goal:30});
  assert.deepEqual(send(service,paused),{watching:true});let labels=texts(live.liveView(store));
  assert.ok(labels.includes('Hangboard · Complete · paused'));assert.ok(labels.includes('HR paused'));assert.ok(labels.includes('0:00'));
  assert.ok(labels.includes('Rep 5/5 · Step 3/3 · Round 2/2'));assert.ok(labels.includes('20 mm edge'));
  assert.equal(labels.some(s => /^(Attempts|Pitches|Sends|Falls|Ascent|Altitude) ·/.test(s)),false);
  env.clock.now+=4000;assert.deepEqual(texts(live.liveView(store)),labels);
});

test('free climbing shows labelled large elapsed/phase time, grade and discipline, never a generic dash', t => {
  environment(t);const store=storage(),service=side(store);send(service,frame());let tree=live.liveView(store),labels=texts(tree);
  assert.ok(labels.includes('Phase elapsed'));assert.ok(labels.includes('0:05'));assert.ok(labels.includes('5.9 · lead'));
  assert.equal(labels.includes('Watch session'),false);assert.equal(labels.includes('—'),false);
  assert.ok(walk(tree).some(n => n.type==='Text' && n.props.style.fontSize==='44px' && n.children.includes('0:05')));
  send(service,frame({at:121000,phaseMs:null}));assert.ok(texts(live.liveView(store)).includes('Elapsed'));
  send(service,frame({at:122000,remainingMs:2500,exercise:'Warm up',stage:'Rest',round:1,rounds:2,step:2,steps:3,rep:1,reps:5}));
  labels=texts(live.liveView(store));assert.ok(labels.includes('Remaining'));assert.ok(labels.includes('0:03'));assert.ok(labels.includes('Rep 1/5 · Step 2/3 · Round 1/2'));
});

test('field customization is hidden, bounded to ten, reorderable and saved separately for each mode', t => {
  environment(t);const store=storage(),service=side(store);send(service,frame());
  assert.equal(walk(live.liveView(store)).some(n => n.props.label==='Remove Attempts'),false);click(store,'Customize fields');
  click(store,'Up Altitude');click(store,'Remove Ascent');click(store,'Done');
  let config=JSON.parse(store.getItem('crux.liveFields'));assert.deepEqual(config.modes.Outdoor.metrics,['pitches','altitude','falls']);
  send(service,frame({at:121000,mode:'Hangboard',grade:null,discipline:'hangboard',exercise:'Edge',stage:'Hang',remainingMs:10000,done:0,goal:5}));
  click(store,'Customize fields');let nodes=walk(live.liveView(store));assert.equal(nodes.some(n => n.props.label==='Add Attempts'),false);
  click(store,'Add Elapsed');click(store,'Done');config=JSON.parse(store.getItem('crux.liveFields'));assert.deepEqual(config.modes.Hangboard.metrics,['done','goal','elapsedMs']);assert.deepEqual(config.modes.Outdoor.metrics,['pitches','altitude','falls']);
  click(store,'Customize fields');click(store,'Climbing fields');
  for(let i=0;i<3;i++) {
    for(const n of walk(live.liveView(store)).filter(n => n.type==='Button' && String(n.props.label).startsWith('Add '))) {
      const current=JSON.parse(store.getItem('crux.liveFields'));if(current.modes.Outdoor.metrics.length<10)click(store,n.props.label);
    }
    const more=walk(live.liveView(store)).find(n => n.props.label==='More fields');if(more)more.props.onClick();
  }
  config=JSON.parse(store.getItem('crux.liveFields'));assert.equal(config.modes.Outdoor.metrics.length,10);
  assert.equal(walk(live.liveView(store)).some(n => String(n.props.label).startsWith('Add ')),false);assert.ok(walk(live.liveView(store)).length<170);
});

test('offline guidance, malformed settings and legacy field preferences remain readable without history', t => {
  environment(t);const store=storage();let labels=texts(live.liveView(store));assert.ok(labels.some(s => s.includes('Live phone')));
  store.setItem('crux.liveFields',JSON.stringify({metrics:['elapsedMs','falls'],page:0}));click(store,'Customize fields');click(store,'Done');
  const prefs=JSON.parse(store.getItem('crux.liveFields'));assert.deepEqual(prefs.modes.Outdoor.metrics,['elapsedMs','falls']);
  store.setItem('crux.liveFields', JSON.stringify({ mode: 'Indoor', modes: { Indoor: { metrics: ['grade'] } } }));
  click(store, 'Customize fields'); click(store, 'Done');
  assert.deepEqual(JSON.parse(store.getItem('crux.liveFields')).modes.Outdoor.metrics, ['grade']);
  store.setItem('crux.liveFields','broken');assert.doesNotThrow(() => live.liveView(store));
  assert.equal(store.reads.includes('crux.history'),false);assert.ok(walk(live.liveView(store)).every(n => ['View','Text','Button','TextInput'].includes(n.type)));
});

test('storage failure cannot replace the accepted stream or refresh its lifetime', t => {
  environment(t);const store=storage(),service=side(store);send(service,frame());const saved=store.getItem(live.liveKey),timer=service.liveExpiry;
  const write=store.setItem;store.setItem=() => {throw Error('Full');};assert.deepEqual(send(service,frame({at:121000})),{watching:false});assert.equal(store.getItem(live.liveKey),saved);assert.equal(service.liveExpiry,timer);
  store.setItem=write;assert.deepEqual(send(service,frame({at:121000})),{watching:true});
});

const mapped = (at=120000,changes={}) => frame({mode:'Outdoor',at,map:{fix:{lat:40,lon:10},fixAt:at,start:{lat:40,lon:9.99},pins:[]},...changes});
const draft = changes => ({startedAt:100000,kind:'Pin',name:'',note:'',...changes});
const request = changes => draft({id:120000,name:'Water stop',kind:'Water',note:' By the tree ',...changes});
const savePin = (store,value) => store.setItem('crux.livePin',JSON.stringify(value));

test('optional map is strictly limited to active Outdoor or Boulder without changing scalar envelopes', t => {
  environment(t);const store=storage(),service=side(store);
  for(const mode of ['Indoor','Hangboard'])assert.throws(()=>live.validateLiveFrame(mapped(120000,{mode,grade:null})));
  for(const phase of ['paused','finished'])assert.throws(()=>live.validateLiveFrame(mapped(120000,{phase,heartRate:null,altitude:null})));
  for(const map of [null,{}, {fix:null,fixAt:120000,start:null,pins:[]}, {...mapped().map,fixAt:100000}, {...mapped().map,path:[]}]) {
    assert.throws(()=>live.validateLiveFrame(mapped(120000,{map})));
  }
  const input=mapped(120000,{mode:'Boulder'});assert.deepEqual(send(service,input),{watching:true});
  assert.deepEqual(snapshot(store),{receivedAt:200000,frame:input,path:[[120000,40,10]]});
  input.map.fix.lat=50;assert.equal(snapshot(store).frame.map.fix.lat,40);
  send(service,frame({at:121000}));assert.deepEqual(Object.keys(snapshot(store)).sort(),['frame','receivedAt']);
  assert.equal('map' in snapshot(store).frame,false);assert.equal(store.reads.includes('crux.history'),false);
});

test('path samples at most every five seconds and breaks on missing, invalid or long-gap fixes', t => {
  const env=environment(t),store=storage(),service=side(store);
  const next=f=>{env.clock.now+=1000;return send(service,f);};
  next(mapped());next(mapped(121000));assert.deepEqual(snapshot(store).path,[[120000,40,10]]);
  next(mapped(125000));assert.deepEqual(snapshot(store).path,[[120000,40,10],[125000,40,10]]);
  next(mapped(126000,{map:{fix:null,fixAt:null,start:null,pins:[]}}));assert.equal(snapshot(store).path.at(-1),null);
  next(mapped(127000));assert.equal(snapshot(store).path.at(-1),null);
  next(mapped(130000));assert.deepEqual(snapshot(store).path.slice(-2),[null,[130000,40,10]]);
  const before=store.getItem(live.liveKey);assert.deepEqual(next(mapped(131000,{map:{bad:true}})),{watching:false});assert.equal(store.getItem(live.liveKey),before);
  next(mapped(132000));assert.equal(snapshot(store).path.at(-1),null);
  next(mapped(135000));assert.deepEqual(snapshot(store).path.slice(-2),[null,[135000,40,10]]);
  next(mapped(146001));assert.deepEqual(snapshot(store).path.slice(-2),[null,[146001,40,10]]);
  assert.ok(mapCalls.length===0);live.liveView(store);assert.equal(mapCalls.length,1);
});

test('path stays bounded, recovers safely, and resets across scalar, close, expiry or session replacement', t => {
  const env=environment(t),store=storage(),service=side(store);
  for(let i=0;i<140;i++){env.clock.now+=5000;send(service,mapped(120000+i*5000));}
  assert.equal(pathChecks,0); // The side reuses its validated snapshot between frames.
  let saved=snapshot(store);assert.equal(saved.path.length,120);assert.deepEqual(saved.path[0],[220000,40,10]);
  const restarted=side(store);env.clock.now+=1000;send(restarted,mapped(820000));assert.equal(snapshot(store).path.length,120);
  assert.ok(restarted.liveSnapshot);assert.equal(pathChecks,120);assert.equal(store.reads.includes('crux.history'),false);
  send(restarted,frame({mode:'Outdoor',at:821000}));assert.equal('path' in snapshot(store),false);
  send(restarted,mapped(822000));assert.deepEqual(snapshot(store).path,[[822000,40,10]]);
  send(restarted,{startedAt:100000,at:822000,closed:true});assert.equal(store.getItem(live.liveKey),undefined);
  send(restarted,mapped(823000));assert.deepEqual(snapshot(store).path,[[823000,40,10]]);
  env.clock.now+=6000;env.fire(restarted.liveExpiry.id);assert.equal(store.getItem(live.liveKey),undefined);
  send(restarted,mapped(830000));assert.deepEqual(snapshot(store).path,[[830000,40,10]]);
  send(restarted,mapped(840000,{startedAt:835000}));assert.deepEqual(snapshot(store).path,[[840000,40,10]]);
  live.clearLive(service);live.clearLive(restarted);
});

test('recovered snapshots reject malformed, unbounded and connected-gap paths without exposing map data', t => {
  environment(t);const store=storage();
  const paths=[[[119000,91,10]],[[119000,0,0]],[[99999,40,10]],[[121000,40,10]],[[110000,40,10],[120000,40,10],[119000,40,10]],
    [[100000,40,10],[120000,40,10]],[[119000,40,10],[120000,40,10]],Array.from({length:121},()=>null),[[120000,40,10,'private']]];
  for(const path of paths){store.setItem(live.liveKey,JSON.stringify({receivedAt:200000,frame:mapped(),path}));
    assert.ok(texts(live.liveView(store)).includes('Waiting for watch'));}
  assert.equal(mapCalls.length,0);assert.equal(pinCalls.length,0);
  store.setItem(live.liveKey,JSON.stringify({receivedAt:200000,frame:frame(),path:[]}));assert.ok(texts(live.liveView(store)).includes('Waiting for watch'));
  store.setItem(live.liveKey,JSON.stringify({receivedAt:200000,frame:mapped(),path:[[110000,40,10],null,[120000,40,10]]}));
  live.liveView(store);assert.deepEqual(mapCalls[0].path,[[110000,40,10],null,[120000,40,10]]);
});

test('map and pin editor render before optional metrics only while fresh and area failures stay local', t => {
  const env=environment(t),store=storage(),service=side(store);send(service,mapped());failArea=true;
  let labels=texts(live.liveView(store));assert.ok(labels.indexOf('Live map')<labels.indexOf('Pin editor'));
  assert.ok(labels.indexOf('Pin editor')<labels.findIndex(s=>s.startsWith('Pitches ·')));
  assert.equal(mapCalls[0].area,null);assert.equal(pinCalls[0].receivedAt,200000);
  assert.deepEqual(mapCalls[0].path,[[120000,40,10]]);
  env.clock.now+=6000;labels=texts(live.liveView(store));assert.equal(labels.includes('Live map'),false);assert.equal(labels.includes('Pin editor'),false);
  assert.equal(mapCalls.length,1);assert.equal(pinCalls.length,1);
  send(service,frame({at:130000}));live.liveView(store);assert.equal(mapCalls.length,1);
});

test('phone title and note entry survive a fresh map frame before Save even with unfinished invalid text', t => {
  const env=environment(t),store=storage(),service=side(store);send(service,mapped());
  for(const input of [draft(),draft({name:'W',note:'Typing'}),draft({name:' A title much longer than twenty four characters ',note:'line\nbreak'})]) {
    savePin(store,input);const raw=store.getItem('crux.livePin');env.clock.now+=1000;
    const at=service.liveAt+1000;assert.deepEqual(send(service,mapped(at)),{watching:true});assert.equal(store.getItem('crux.livePin'),raw);
  }
});

test('pending pin retries only while fresh with GPS and capacity, then matching echo clears it', t => {
  const env=environment(t),store=storage(),service=side(store);send(service,mapped());savePin(store,request());
  const expected={...request(),note:'By the tree'};
  assert.deepEqual(send(service,mapped(121000)),{watching:true,pin:expected});
  assert.deepEqual(send(service,mapped(122000)),{watching:true,pin:expected});assert.ok(store.getItem('crux.livePin'));
  const pin={lat:40,lon:10,id:120000,kind:'Water',name:'Water stop',note:'By the tree'};
  assert.deepEqual(send(service,mapped(123000,{map:{...mapped(123000).map,pins:[pin]}})),{watching:true});assert.equal(store.getItem('crux.livePin'),undefined);
  savePin(store,request({id:123000}));
  assert.deepEqual(send(service,mapped(124000,{map:{fix:null,fixAt:null,start:null,pins:[]}})),{watching:true});assert.ok(store.getItem('crux.livePin'));
  assert.deepEqual(send(service,mapped(125000,{map:{...mapped(125000).map,pins:Array.from({length:12},()=>({lat:40,lon:10}))}})),{watching:true});
  env.clock.now+=1000;assert.deepEqual(send(service,mapped(129001)),{watching:true});assert.equal(JSON.parse(store.getItem('crux.livePin')).id,123000);
  assert.equal('pin' in send(service,mapped(130000)),false); // expired requests stay visible, never retried
});

test('mismatched or malformed pending requests cannot control the watch or read private history', t => {
  environment(t);const store=storage(),service=side(store);send(service,mapped());
  const bad=[request({startedAt:99999}),request({name:''}),request({kind:'Other'}),request({lat:40,lon:10}),request({id:null}),request({id:999000})];
  bad.forEach((input,i)=>{savePin(store,input);assert.deepEqual(send(service,mapped(121000+i*1000)),{watching:true});assert.equal(store.getItem('crux.livePin'),undefined);});
  assert.equal(store.reads.includes('crux.history'),false);
});

test('all live teardown paths clear draft or pending input and map snapshots, including native destroy', async t => {
  const env=environment(t);
  for(const how of ['scalar','paused','finished','session','close','tab','destroy','expiry']) {
    const store=storage(),service=side(store);send(service,mapped());savePin(store,how==='scalar'?draft():request());
    if(how==='scalar')send(service,frame({mode:'Outdoor',at:121000}));
    if(how==='paused'||how==='finished')send(service,frame({mode:'Outdoor',at:121000,phase:how,heartRate:null,altitude:null}));
    if(how==='session')send(service,mapped(122000,{startedAt:121000}));
    if(how==='close')send(service,{startedAt:100000,at:121000,closed:true});
    if(how==='tab'){store.setItem('crux.view',JSON.stringify({tab:'Logbook'}));await service.onSettingsChange({key:'crux.view'});}
    if(how==='destroy')service.onDestroy();
    if(how==='expiry'){env.clock.now+=6000;env.fire(service.liveExpiry.id);}
    assert.equal(store.getItem('crux.livePin'),undefined,how);
    const raw=store.getItem(live.liveKey);
    if(raw){const saved=JSON.parse(raw);assert.equal('path' in saved,how==='session');if(how==='session')assert.deepEqual(saved.path,[[122000,40,10]]);}
    else assert.equal(service.liveSnapshot,null);
    live.clearLive(service);
  }
});

test('real imported Live map and pin UI preserve typing through transport and hide private data on expiry', t => {
  const env=environment(t),store=storage(),service=side(store,undefined,realLive);
  env.clock.now=120000;send(service,mapped());
  const render=()=>realLive.liveView(store);
  const press=label=>{const b=walk(render()).find(n=>n.type==='Button'&&n.props.label===label);assert.ok(b,label);b.props.onClick();};
  let labels=texts(render());assert.ok(labels.includes('CURRENT GPS FIX'));assert.ok(labels.includes('Watch pins'));
  press('Add pin');let inputs=walk(render()).filter(n=>n.type==='TextInput');assert.equal(inputs.length,2);
  inputs[0].props.onChange('Water stop');inputs[1].props.onChange('Behind the tree');
  env.clock.now=121000;send(service,mapped(121000));inputs=walk(render()).filter(n=>n.type==='TextInput');
  assert.deepEqual(inputs.map(n=>n.props.value),['Water stop','Behind the tree']);
  press('Save pin');assert.deepEqual(JSON.parse(store.getItem('crux.livePin')),{startedAt:100000,kind:'Pin',name:'Water stop',note:'Behind the tree',id:121000});
  env.clock.now=122000;assert.deepEqual(send(service,mapped(122000)),{watching:true,pin:{startedAt:100000,id:121000,kind:'Pin',name:'Water stop',note:'Behind the tree'}});
  env.clock.now=128000;labels=texts(render());assert.equal(labels.includes('CURRENT GPS FIX'),false);assert.equal(labels.includes('Watch pins'),false);
  env.fire(service.liveExpiry.id);assert.equal(store.getItem('crux.livePin'),undefined);assert.equal(store.getItem(live.liveKey),undefined);
});


const course = changes => ({
  direction: 'forward', limited: false, path: [[10, 40], [10.001, 40.001]], target: 1, more: false,
  offTrackMetres: 0, remaining: 100, progress: 0.5, arrived: false,
  waypoint: { name: 'Ridge', metres: 50, ascent: 20, at: false },
  hill: { number: 1, grade: -3, average: -4, remaining: 80, change: -10, percent: 20 },
  ...changes,
});
const coursed = (at = 120000, details = course(), changes = {}) => mapped(at, {
  map: { ...mapped(at).map, course: details }, ...changes,
});
const focusButton = (store, api = live) => walk(api.liveView(store)).find(node =>
  node.type === 'Button' && ['Focus course', 'Show all'].includes(node.props.label));

test('shared course transport validates real directions and copies only the normal Live snapshot', t => {
  const env = environment(t), store = storage(), service = side(store);
  for (const [index, direction] of ['forward', 'reverse', 'return'].entries()) {
    const at = 120000 + index * 1000;
    const details = course({ direction, limited: direction === 'return', waypoint: direction === 'return' ? null : course().waypoint });
    const input = coursed(at, details);
    assert.deepEqual(send(service, input), { watching: true });
    const saved = snapshot(store);
    assert.deepEqual(Object.keys(saved).sort(), ['frame', 'path', 'receivedAt']);
    assert.deepEqual(saved.frame.map.course, details);
    details.path[0][0] = 99;
    assert.equal(snapshot(store).frame.map.course.path[0][0], 10);
    assert.equal(env.active.size, 1);
  }
  assert.deepEqual([...new Set(store.writes)], [live.liveKey]);
  assert.equal(store.reads.includes('crux.history'), false);
  assert.equal(store.getItem('crux.liveFields'), undefined);
});

test('invalid courses cannot replace valid scalar data or weaken frame and map validation', t => {
  environment(t);
  const store = storage(), service = side(store);
  send(service, frame());
  const good = store.getItem(live.liveKey);
  const bad = [null, {}, course({ direction: 'other' }), course({ limited: true }), course({ path: [] }),
    course({ path: Array(41).fill([10, 40]) }), course({ path: [[10, 40, 100]] }), course({ path: [[10, 91]] }),
    course({ path: [[10, 40]], target: 1 }), course({ target: 2 }), course({ more: 1 }), course({ arrived: true }),
    course({ remaining: -1 }), course({ progress: 1.1 }), course({ offTrackMetres: -1 }),
    course({ waypoint: { ...course().waypoint, name: 'Secret\nname' } }),
    course({ waypoint: { ...course().waypoint, metres: 1, at: true } }),
    course({ waypoint: { ...course().waypoint, ascent: -1 } }),
    course({ hill: { ...course().hill, number: 0 } }), course({ hill: { ...course().hill, average: 0 } }),
    course({ hill: { ...course().hill, grade: '3' } }), course({ hill: { ...course().hill, percent: Infinity } }),
    course({ hill: { ...course().hill, change: 1 } }), course({ offTrackMetres: 21 }),
    course({ routeName: 'Private course' }), course({ path: [[10, 40], [10.001, 40.001]], notes: 'Private' })];
  for (const details of bad) {
    const input = coursed(121000, details);
    assert.throws(() => realLive.validateLiveFrame(input));
    assert.deepEqual(send(service, input), { watching: false });
    assert.equal(store.getItem(live.liveKey), good);
  }
  for (const input of [
    coursed(121000, course(), { mode: 'Boulder' }),
    coursed(121000, course(), { phase: 'paused', heartRate: null, altitude: null }),
    coursed(121000, course(), { map: { ...coursed(121000).map, fix: null, fixAt: null } }),
    coursed(121000, course(), { map: { ...coursed(121000).map, fixAt: 115999 } }),
    coursed(121000, course(), { coordinates: [10, 40] }),
  ]) {
    assert.throws(() => realLive.validateLiveFrame(input));
    assert.deepEqual(send(service, input), { watching: false });
    assert.equal(store.getItem(live.liveKey), good);
  }
  const boulder = coursed(121000, course({ hill: null }), { mode: 'Boulder' });
  assert.deepEqual(send(service, boulder), { watching: true });
  assert.equal(snapshot(store).frame.map.course.hill, null);
});

test('course arrival off-course and boundary fix age remain measured and strict', t => {
  environment(t);
  const store = storage(), service = side(store);
  const off = course({ offTrackMetres: 21, remaining: null, progress: null, waypoint: null, hill: null });
  assert.deepEqual(send(service, coursed(120000, off)), { watching: true });
  assert.deepEqual(snapshot(store).frame.map.course, off);
  const arrived = course({ remaining: 0, progress: 1, arrived: true,
    waypoint: { name: 'Ridge', metres: 0, ascent: null, at: true },
    hill: { ...course().hill, remaining: 0, change: 0, percent: 100 } });
  const input = coursed(121000, arrived);
  input.map.fixAt = 116000;
  assert.deepEqual(send(service, input), { watching: true });
  assert.deepEqual(snapshot(store).frame.map.course, arrived);
});

test('course focus is explicit, persisted as only an opt-in flag, and never reads cached areas', t => {
  environment(t);
  const store = storage(), service = side(store);
  send(service, coursed()); failArea = true;
  const before = store.getItem(live.liveKey);
  assert.equal(focusButton(store).props.label, 'Focus course');
  assert.equal(mapCalls[mapCalls.length - 1].focus, false);
  assert.equal(mapCalls[mapCalls.length - 1].area, null);
  assert.equal(areaReads, 0);
  assert.equal(store.getItem('crux.liveFields'), undefined);
  click(store, 'Focus course');
  let prefs = JSON.parse(store.getItem('crux.liveFields'));
  assert.equal(prefs.focusCourse, true);
  assert.deepEqual(Object.keys(prefs).sort(), ['editing', 'focusCourse', 'mode', 'modes']);
  assert.ok(!JSON.stringify(prefs).includes('Ridge'));
  assert.equal(focusButton(store).props.label, 'Show all');
  assert.equal(mapCalls[mapCalls.length - 1].focus, true);
  click(store, 'Customize fields'); click(store, 'Add Elapsed'); click(store, 'Done');
  prefs = JSON.parse(store.getItem('crux.liveFields'));
  assert.equal(prefs.focusCourse, true);
  assert.ok(prefs.modes.Outdoor.metrics.includes('elapsedMs'));
  click(store, 'Show all');
  prefs = JSON.parse(store.getItem('crux.liveFields'));
  assert.equal(Object.hasOwn(prefs, 'focusCourse'), false);
  assert.ok(prefs.modes.Outdoor.metrics.includes('elapsedMs'));
  assert.equal(areaReads, 0);
  assert.equal(store.getItem(live.liveKey), before);
  assert.equal(store.reads.includes('crux.history'), false);
});

test('legacy maps retain three-argument behavior and course transitions retain only the focus preference', t => {
  environment(t);
  const store = storage(), service = side(store);
  send(service, mapped()); live.liveView(store);
  assert.equal(mapCalls[mapCalls.length - 1].focus, undefined);
  assert.equal(areaReads, 1); assert.equal(focusButton(store), undefined);
  send(service, coursed(121000)); click(store, 'Focus course');
  assert.equal(focusButton(store).props.label, 'Show all');
  const reads = areaReads;
  send(service, mapped(122000));
  assert.equal(focusButton(store), undefined);
  assert.equal(mapCalls[mapCalls.length - 1].focus, undefined);
  assert.equal(areaReads, reads + 1);
  assert.equal('course' in snapshot(store).frame.map, false);
  send(service, frame({ at: 123000, mode: 'Outdoor' }));
  assert.equal(focusButton(store), undefined);
  assert.deepEqual(Object.keys(snapshot(store)).sort(), ['frame', 'receivedAt']);
  send(service, coursed(124000));
  assert.equal(focusButton(store).props.label, 'Show all');
  assert.equal(mapCalls[mapCalls.length - 1].focus, true);
});

test('stale focus buttons cannot write after stream tab course or lifetime changes', t => {
  const env = environment(t);
  for (const leave of ['session', 'tab', 'course', 'scalar', 'paused', 'finished', 'close', 'expiry', 'future', 'new frame']) {
    env.clock.now = 200000;
    const store = storage(), service = side(store);
    send(service, coursed());
    const old = focusButton(store).props.onClick;
    if (leave === 'session') send(service, coursed(122000, course(), { startedAt: 121000 }));
    if (leave === 'tab') store.setItem('crux.view', JSON.stringify({ tab: 'Logbook' }));
    if (leave === 'course') send(service, mapped(121000));
    if (leave === 'scalar') send(service, frame({ at: 121000 }));
    if (leave === 'paused' || leave === 'finished') send(service, frame({ at: 121000, phase: leave, heartRate: null, altitude: null }));
    if (leave === 'close') send(service, { startedAt: 100000, at: 121000, closed: true });
    if (leave === 'expiry') env.clock.now = 206000;
    if (leave === 'future') env.clock.now = 199999;
    if (leave === 'new frame') send(service, coursed(121000));
    const writes = store.writes.length;
    old();
    assert.equal(store.writes.length, writes, leave);
    assert.equal(store.getItem('crux.liveFields'), undefined, leave);
    live.clearLive(service);
  }
});

test('repeated focus taps and malformed focus preferences cannot toggle or retain private fields', t => {
  environment(t);
  const store = storage(), service = side(store);
  send(service, coursed());
  for (const value of ['true', 1, {}, null, false]) {
    store.setItem('crux.liveFields', JSON.stringify({ focusCourse: value, course: course() }));
    const button = focusButton(store);
    assert.equal(button.props.label, 'Focus course');
    button.props.onClick(); button.props.onClick();
    const prefs = JSON.parse(store.getItem('crux.liveFields'));
    assert.equal(prefs.focusCourse, true);
    assert.equal(Object.hasOwn(prefs, 'course'), false);
  }
});

test('course receipt preserves pin drafts retries and acknowledgement without widening requests', t => {
  const env = environment(t), store = storage(), service = side(store);
  send(service, coursed()); savePin(store, draft({ name: 'Typing' }));
  send(service, coursed(121000));
  assert.equal(JSON.parse(store.getItem('crux.livePin')).name, 'Typing');
  savePin(store, request({ id: 121000 }));
  assert.deepEqual(send(service, coursed(122000)), { watching: true, pin: { ...request({ id: 121000 }), note: 'By the tree' } });
  const input = coursed(123000);
  input.map.pins.push({ lat: 40, lon: 10, id: 121000, kind: 'Water', name: 'Water stop', note: 'By the tree' });
  assert.deepEqual(send(service, input), { watching: true });
  assert.equal(store.getItem('crux.livePin'), undefined);
  env.clock.now = 206000;
  env.fire(service.liveExpiry.id);
  assert.equal(store.getItem(live.liveKey), undefined);
  assert.equal(focusButton(store), undefined);
});

test('course snapshots stay below 32768 with 40 course vertices 120 trail samples and 12 full pins', t => {
  const env = environment(t), store = storage(), service = side(store);
  const path = Array.from({ length: 40 }, (_, i) => [10.12345678901234 + i / 100000, 40.12345678901234]);
  for (let i = 0; i < 140; i++) {
    const at = 120000 + i * 5000;
    env.clock.now += 5000;
    const input = coursed(at, course({ path, more: true, waypoint: { name: '🧗'.repeat(20), metres: 100, ascent: null, at: false } }));
    input.map.pins = Array.from({ length: 12 }, (_, index) => ({ lat: 40.12345678901234, lon: 10.12345678901234,
      at: at - index, kind: 'Pin', name: '🧗'.repeat(12), note: '🧗'.repeat(50) }));
    assert.deepEqual(send(service, input), { watching: true });
  }
  const raw = store.getItem(live.liveKey), saved = JSON.parse(raw);
  assert.equal(saved.path.length, 120);
  assert.equal(saved.frame.map.course.path.length, 40);
  assert.ok(Buffer.byteLength(raw, 'utf8') < 32768);
  assert.equal(env.active.size, 1);
  const recovered = side(store);
  assert.deepEqual(send(recovered, coursed(820000)), { watching: true });
  assert.equal(snapshot(store).path.length, 120);
  assert.equal(store.reads.includes('crux.history'), false);
  live.clearLive(service); live.clearLive(recovered);
});

test('recovered invalid or oversized course snapshots never expose controls map or pin data', t => {
  environment(t);
  const store = storage();
  const values = [coursed(120000, course({ remaining: '100' })), coursed(120000, course(), { mode: 'Boulder' })];
  for (const value of values) {
    store.setItem(live.liveKey, JSON.stringify({ receivedAt: 200000, frame: value, path: [] }));
    assert.equal(focusButton(store), undefined);
    assert.ok(texts(live.liveView(store)).includes('Waiting for watch'));
  }
  store.setItem(live.liveKey, ' '.repeat(32768) + JSON.stringify({ receivedAt: 200000, frame: coursed(), path: [] }));
  assert.equal(focusButton(store), undefined);
  assert.equal(mapCalls.length, 0); assert.equal(pinCalls.length, 0);
});

test('real native course renderer focus and pin editor expire together without history or saved-area reads', t => {
  const env = environment(t), store = storage(), service = side(store, undefined, realLive);
  env.clock.now = 120000;
  send(service, coursed());
  let tree = realLive.liveView(store), labels = texts(tree);
  assert.ok(labels.includes('Watch course · Forward'));
  assert.ok(labels.some(value => value.includes('Ridge')));
  assert.ok(labels.includes('Watch pins'));
  assert.ok(!store.reads.some(key => /crux\.area|crux\.history/.test(key)));
  const button = focusButton(store, realLive);
  assert.equal(button.props.label, 'Focus course'); button.props.onClick();
  tree = realLive.liveView(store);
  assert.ok(texts(tree).some(value => value.startsWith('Course focus ·')));
  const add = walk(tree).find(node => node.props.label === 'Add pin'); add.props.onClick();
  const inputs = walk(realLive.liveView(store)).filter(node => node.type === 'TextInput');
  inputs[0].props.onChange('Water'); inputs[1].props.onChange('Under the wall');
  env.clock.now = 121000; send(service, coursed(121000));
  assert.deepEqual(walk(realLive.liveView(store)).filter(node => node.type === 'TextInput').map(node => node.props.value), ['Water', 'Under the wall']);
  env.clock.now = 127000;
  labels = texts(realLive.liveView(store));
  assert.ok(!labels.includes('Watch course · Forward'));
  assert.ok(!labels.includes('Watch pins'));
  assert.equal(focusButton(store, realLive), undefined);
  env.fire(service.liveExpiry.id);
  assert.equal(store.getItem('crux.livePin'), undefined);
  assert.equal(store.getItem(live.liveKey), undefined);
});

test('Live daylight uses shared GPS only, including transit age, and expires without changing the frame', t => {
  const env = environment(t), store = storage(), service = side(store, undefined, realLive);
  const at = Date.UTC(2026, 5, 21, 10);
  const frame = mapped(at, {map: { fix:{lat:40,lon:-105}, fixAt:at-14000, start:null, pins:[] }});
  env.clock.now = at; send(service, frame);
  const saved = store.getItem(live.liveKey);
  const message = () => texts(realLive.liveView(store)).find(s => s.startsWith('Daylight estimate'));
  env.clock.now += 1000;
  assert.equal(message(), 'Daylight estimate · Sunrise in 1h 32m');
  env.clock.now++;
  assert.equal(message(), undefined);
  assert.equal(store.getItem(live.liveKey), saved);
  send(service, mapped(at+1001, {map:null}));
  assert.equal(message(), undefined);
});
