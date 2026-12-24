import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as realLive from '../setting/live.js';
const live = realLive;
import * as companion from '../common/companion.js';
import * as areaActions from '../setting/areas.js';
import * as areas from '../common/areas.js';
import { readActivity, profileNames } from '../common/activity.js';
import { routeCatalog } from '../common/outdoor.js';
import { liveViews } from '../common/live.js';
import { createSession, startAttempt, recordSample, finishAttempt, pauseSession } from '../common/session.js';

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
    fetch:() => {throw Error('No external calls');},catalogueFetch:(fetchFn) => fetchFn,BaseSideService,AppSideService:value => {service=value;}};
  new Function(...Object.keys(deps),sideSource)(...Object.values(deps));
  service.settings=store;return service;
}
function send(service, f) {
  const replies=[];service.onRequest({method:'climbLive',frame:f},(error,data) => replies.push({error,data}));
  assert.equal(replies.length,1);assert.equal(replies[0].error,null);return replies[0].data;
}
function environment(t) {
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
  store.setItem('crux.livePin', 'Private draft');
  live.clearLive(service);
  assert.equal(store.getItem('crux.livePin'), undefined);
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
