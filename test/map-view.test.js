import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateArea } from '../common/areas.js';
import { navigation, returnPath, drawNavigation } from '../common/navigation.js';

const source = readFileSync(new URL('../common/map-view.js', import.meta.url), 'utf8');
const route = i => ({ name: `Route ${i}`, point: {lat:40,lon:10 + i/1000}, pitches:[{discipline:'rock',system:'YDS',grade:'5.9'}] });
const area = {name:'Offline crag',source:'Test pack',routes:Array.from({length:30}, (_,i) => route(i)),approach:[[10,40,10],[10.001,40,20],[10.002,40,null]],lines:[]};
function harness(saved = null, sharedStorage = null) {
  const records = new Map(saved ? [['climb-area', JSON.stringify(saved)]] : []);
  const storage = sharedStorage || { getItem:k => records.get(k), setItem(k,v) { records.set(k,v); }, removeItem:k => records.delete(k) };
  const calls = { navigation: 0 };
  const views = new Function('ui','storage','validateArea','navigation','returnPath','drawNavigation',
    source.replace(/^import .*;\n/gm, '').replace('export const mapViews', 'const mapViews') + '\nreturn mapViews;')(
      {widget:{CANVAS:'canvas'}, prop:{TEXT:'text'}}, storage,validateArea,(...args) => { calls.navigation++; return navigation(...args); },returnPath,drawNavigation);
  const p = Object.assign({}, views, {
    alive:true, session:{startedAt:1,mode:'Outdoor',phase:'rest',trace:[[0,null,10,40,10],[1,null,20,40,10.001],[2,null,30,40,10.002]]},
    dynamic:{}, widgets:[], buttons:[], texts:[], fix:null, renders:0, chosen:[],
    liveFix() { return this.fix; },
    chooseRoute(...args) { this.chosen.push(args); },
    show(v) { this.view=v; this.render(); },
    render() { this.renders++; this.buttons=[]; this.texts=[]; this.widgets=[]; this.dynamic={};
      if(this.view === 'maps') this.mapsView();
      if(this.view === 'map') this.mapView();
      if(this.view === 'areaRoutes') this.areaRoutesView();
    },
    text(value,y,size,color,key) { this.texts.push(value); if(key) this.dynamic[key]={value, updates:0,setProperty(_,v) {this.value=v;this.updates++;}}; },
    button(label,y,action,primary,x,w) { this.buttons.push({label,y,action,x,w}); },
    add(type,props) { const c={props,clears:0,lines:[],clear(p) { assert.deepEqual(p,{x:0,y:0,w:328,h:206});this.clears++;this.lines=[]; },setPaint(p) {this.paint=p;},drawLine(l) {this.lines.push({...l,...this.paint});}}; this.widgets.push(c);return c; },
    request:async () => ({area})
  });
  return {p,records,storage,calls,click(label) { const b=p.buttons.find(b => b.label === label);assert.ok(b,label);return b.action(); }};
}

test('cached areas survive sessions and offline route browsing reaches all thirty with manual selection', () => {
  const h=harness(area), {p}=h;
  p.openMaps(); assert.equal(p.view,'maps'); assert.equal(p.mapArea.name,area.name);
  h.click('Routes');
  for(let page=0;page<10;page++) {
    for(let i=0;i<3;i++) h.click(`Route ${page*3+i}`);
    assert.ok(p.texts.includes('YDS 5.9'));
    h.click('More');
  }
  assert.equal(p.chosen.length,30);
  assert.ok(p.chosen.every(args => args[1] === true));
  assert.equal(p.areaRoutePage,0);
  h.click('Back'); h.click('Back'); assert.equal(p.view,'gps');
  const old=p.mapArea;
  p.session={startedAt:2,mode:'Boulder',phase:'rest',trace:[]};p.openMaps();
  assert.equal(p.mapArea,old);
  h.click('Routes');assert.ok(p.texts.includes('Browse · choose at Outdoor rest'));
});

test('loads area without GPS, validates response, and retains prior cache on any failure', async () => {
  const h=harness(area),{p,records,storage}=h;p.openMaps();
  p.request=async (data,options) => {assert.deepEqual(data,{method:'climbArea'});assert.equal(options.timeout,15000);return {area:{...area,name:'Updated'}};};
  await p.loadArea();assert.equal(p.mapArea.name,'Updated');assert.equal(JSON.parse(records.get('climb-area')).name,'Updated');
  const good=records.get('climb-area');
  for (const reply of [null, {area:{name:'Bad'}}, {area:{...area,approach:[[0,0]]}}]) {
    p.request=async () => reply;await p.loadArea();assert.equal(records.get('climb-area'),good);assert.equal(p.mapArea.name,'Updated');assert.match(p.areaNotice,/Load failed/);
  }
  p.request=async () => {throw Error('Offline');};await p.loadArea();assert.equal(records.get('climb-area'),good);
  p.request=async () => ({area});storage.setItem=() => {throw Error('Full');};await p.loadArea();assert.equal(p.mapArea.name,'Updated');
  assert.equal(p.loadingArea,false);
});

test('stale loads cannot overwrite after clear, exit, destruction, or session change', async () => {
  for(const change of ['clear','exit','destroy','session']) {
    const {p,records}=harness(area);p.openMaps();let resolve;
    p.request=() => new Promise(r => {resolve=r;});const pending=p.loadArea();
    if(change==='clear') p.clearArea();
    if(change==='exit') p.show('gps');
    if(change==='destroy') p.alive=false;
    if(change==='session') p.session={startedAt:2,mode:'Boulder'};
    resolve({area:{...area,name:'Late'}});await pending;
    assert.equal(change==='clear' ? !records.has('climb-area') : JSON.parse(records.get('climb-area')).name === area.name,true);
    assert.notEqual(p.mapArea && p.mapArea.name,'Late');
    assert.equal(p.loadingArea,false);
  }
});

test('clear invalidates pending request while newer download can still finish', async () => {
  const {p,records}=harness(area);p.openMaps();const replies=[];
  p.request=() => new Promise(r => replies.push(r));
  const first=p.loadArea();p.clearArea();const second=p.loadArea();
  replies[0]({area:{...area,name:'Old'}});await first;assert.equal(p.loadingArea,true);
  replies[1]({area:{...area,name:'New'}});await second;
  assert.equal(p.mapArea.name,'New');assert.equal(JSON.parse(records.get('climb-area')).name,'New');
});

test('map refresh clears canvas only when changed; profile and labels explain missing GPS', () => {
  const h=harness(area),{p}=h;p.openMaps();h.click('Approach');
  const c=p.dynamic.mapCanvas;
  assert.deepEqual(c.props,{x:76,y:90,w:328,h:206});
  assert.equal(c.clears,1);assert.equal(p.dynamic.mapStatus.value,'Waiting for GPS');
  p.updateMap();assert.equal(c.clears,1);assert.equal(p.dynamic.mapStatus.updates,1);
  h.click('Next');assert.equal(p.mapCursors.approach,1);assert.equal(c.clears,2);
  p.fix={lat:40,lon:10};p.updateMap();assert.match(p.dynamic.mapStatus.value,/Waypoint/);
  assert.match(p.dynamic.mapSummary.value,/true/);assert.match(p.dynamic.mapCue.value,/remaining/);
  h.click('Profile');assert.equal(p.mapProfile,true);assert.match(p.dynamic.mapCue.value,/Elevation/);
  const profileCanvas=p.dynamic.mapCanvas;p.fix={lat:40,lon:10.0001};p.updateMap();assert.equal(profileCanvas.clears,1);
  h.click('Map');assert.equal(p.mapProfile,false);
  h.click('Back');assert.equal(p.view,'maps');
  h.click('Track');assert.equal(p.mapPathLength,3);assert.match(p.dynamic.mapSummary.value,/3 locations/);
  assert.equal(p.buttons.some(b => b.label==='Next'),false);
});

test('return snapshot and cursor survive screens, restart deliberately captures latest trail', () => {
  const h=harness(area),{p}=h;p.openMaps();h.click('Return');
  const frozen=JSON.stringify(p.mapReturnPath);h.click('Next');const cursor=p.mapCursors.return;
  h.click('Back');p.session.trace.push([3,null,40,40,10.003]);h.click('Return');
  assert.equal(JSON.stringify(p.mapReturnPath),frozen);assert.equal(p.mapCursors.return,cursor);
  assert.equal(p.session.returnPath,undefined);
  h.click('Restart');assert.equal(p.mapCursors.return,0);assert.equal(p.mapReturnPath[0][0],10.003);
  h.click('Back');p.session={startedAt:2,mode:'Boulder',phase:'rest',trace:[]};p.openMaps();h.click('Return');
  assert.equal(p.dynamic.mapStatus.value,'No return track');
});

test('empty conditions, no elevation, and failed cache reads remain usable', () => {
  const h=harness(),{p,records}=h;records.set('climb-area','broken JSON');p.openMaps();
  assert.equal(p.mapArea,undefined);assert.equal(p.areaNotice,'Saved area unavailable');
  h.click('Approach');assert.equal(p.dynamic.mapStatus.value,'No approach path');h.click('Back');
  p.session.trace=[];h.click('Track');assert.equal(p.dynamic.mapStatus.value,'No recorded track');
  h.click('Profile');assert.equal(p.dynamic.mapCue.value,'No elevation data available');
  h.click('Back');h.click('Routes');assert.ok(p.texts.includes('No routes in saved area'));
});

test('failed cache deletion retains the usable area and exposes an error', () => {
  const h=harness(area),{p,storage}=h;p.openMaps();
  storage.removeItem=() => {throw Error('Storage unavailable');};h.click('Clear area');
  assert.equal(p.mapArea.name,area.name);assert.equal(p.areaNotice,'Could not clear saved area');
  h.click('Routes');assert.ok(p.buttons.some(b => b.label==='Route 0'));
});

test('refresh skips navigation and serialization until the short inputs change', () => {
  const h=harness(area),{p,calls}=h;p.openMaps();h.click('Track');
  p.session.trace.toJSON=() => {throw Error('Do not serialize traces');};
  p.mapArea.lines.toJSON=() => {throw Error('Do not serialize geometry');};
  assert.equal(calls.navigation,1);
  for(let i=0;i<10;i++) p.updateMap();
  assert.equal(calls.navigation,1);
  p.session.trace.push([3,null,35,40,10.003]);p.updateMap();assert.equal(calls.navigation,2);
  p.session.trace[3][0]=4;p.updateMap();assert.equal(calls.navigation,3);
  p.fix={lat:40,lon:10};p.updateMap();assert.equal(calls.navigation,4);
  p.updateMap();assert.equal(calls.navigation,4);
  assert.equal(p.mapModel,undefined);assert.equal(p.mapSession,undefined);
  assert.ok(p.mapRefreshKey.length<100);assert.ok(p.mapDrawKey.length<100);
  h.click('Back');h.click('Track');assert.equal(calls.navigation,5);
});

test('empty return is recaptured on later open and session state uses startedAt only', () => {
  const h=harness(),{p}=h;p.session.trace=[];p.openMaps();h.click('Return');
  assert.deepEqual(p.mapReturnPath,[]);
  assert.equal(p.dynamic.mapEmpty.value,'Record a track before returning');
  h.click('Back');p.session.trace.push([0,null,10,40,10],[1,null,20,40,10.001]);h.click('Return');
  assert.equal(p.mapReturnPath.length,2);
  assert.equal(p.dynamic.mapEmpty.value,'');
  h.click('Next');h.click('Back');
  p.session={...p.session};p.openMaps();assert.equal(p.mapCursors.return,1);
  assert.equal(p.mapSessionId,1);assert.equal(p.mapSession,undefined);
  p.session={startedAt:2,mode:'Boulder',trace:[]};p.openMaps();assert.equal(p.mapReturnPath,null);assert.equal(p.mapCursors.return,0);
});

test('empty canvas has centered guidance, but cached overlays suppress empty-map labels', () => {
  const h=harness(),{p}=h;p.session.trace=[];p.openMaps();h.click('Track');
  assert.equal(p.dynamic.mapEmpty.value,'Record GPS positions first');
  h.click('Profile');assert.equal(p.dynamic.mapEmpty.value,'No elevation data available');
  h.click('Back');h.click('Approach');assert.equal(p.dynamic.mapEmpty.value,'Load an approach from Zepp');
  h.click('Back');p.mapArea=validateArea(area);h.click('Track');assert.equal(p.dynamic.mapEmpty.value,'');
});

test('no selected phone area prompts selection and preserves good cache', async () => {
  const {p,records}=harness(area);p.openMaps();const saved=records.get('climb-area');
  for(const reply of [{area:null},{}]) {
    p.request=async () => reply;await p.loadArea();
    assert.equal(p.areaNotice,'Select area in Zepp');assert.equal(p.mapArea.name,area.name);
    assert.equal(records.get('climb-area'),saved);assert.equal(p.loadingArea,false);
  }
});

test('leaving menus cancels loading immediately and stale completion cannot restore it', async () => {
  for(const label of ['Back','Routes','Track']) {
    const h=harness(area),{p}=h;p.openMaps();let resolve;
    p.request=() => new Promise(r => {resolve=r;});const pending=p.loadArea();
    h.click(label);assert.equal(p.loadingArea,false);assert.equal(p.areaNotice,'');
    resolve({area:{...area,name:'Late'}});await pending;assert.equal(p.mapArea.name,area.name);
    p.openMaps();assert.equal(p.loadingArea,false);assert.equal(p.areaNotice,'');
  }
  const {p}=harness(area);p.openMaps();let resolve;p.request=() => new Promise(r => {resolve=r;});
  const pending=p.loadArea();p.show('gps');resolve({area});await pending;
  assert.equal(p.areaNotice,'');assert.equal(p.loadingArea,false);
});

test('shared storage preserves area and session data across interleaved writes and reopen', async () => {
  // Zepp instances snapshot the whole backing store, then overwrite it on writes.
  let disk = {};
  let instances = 0;
  class LocalStorage {
    constructor() { this.snapshot = { ...disk }; instances++; }
    getItem(key) { return this.snapshot[key]; }
    setItem(key, value) { this.snapshot[key] = value; disk = { ...this.snapshot }; }
    removeItem(key) { delete this.snapshot[key]; disk = { ...this.snapshot }; }
  }
  const storeSource = readFileSync(new URL('../common/store.js', import.meta.url), 'utf8');
  const openStore = () => new Function('LocalStorage', 'deleteNote',
    storeSource.replace(/^import .*;\n/gm, '').replace(/export /g, '') +
      '\nreturn { storage, saveCurrent, loadCurrent, saveHistory, loadSaved };')(LocalStorage, () => {});
  const store = openStore();
  const h = harness(null, store.storage), {p} = h;
  store.saveCurrent(p.session);
  p.openMaps();await p.loadArea();
  p.session.phase = 'climb';store.saveCurrent(p.session);
  store.saveHistory({...p.session, attempts:[{grade:'5.9'}]});
  p.request = async () => ({area:{...area,name:'Refreshed crag'}});await p.loadArea();
  p.session.phase = 'rest';store.saveCurrent(p.session);
  assert.equal(instances,1);
  const reopened = openStore();
  const next = harness(null, reopened.storage).p;
  next.openMaps();
  assert.equal(next.mapArea.name,'Refreshed crag');
  assert.equal(reopened.loadCurrent().phase,'rest');
  assert.equal(reopened.loadSaved('1').attempts[0].grade,'5.9');
  next.clearArea();reopened.saveCurrent(next.session);
  const afterClear = openStore();
  assert.equal(afterClear.storage.getItem('climb-area'),undefined);
  assert.equal(afterClear.loadSaved('1').attempts[0].grade,'5.9');
});

test('approach controls are centered while return retains its three-button row', () => {
  const h = harness(area), {p} = h;p.openMaps();h.click('Approach');
  const approach = p.buttons.filter(b => b.y === 350);
  assert.deepEqual(approach.map(b => b.label), ['Prev','Next']);
  assert.equal((approach[0].x + approach[1].x + approach[1].w) / 2,240);
  h.click('Back');h.click('Return');
  assert.deepEqual(p.buttons.filter(b => b.y === 350).map(b => [b.label,b.x,b.w]),
    [['Prev',85,95],['Next',190,95],['Restart',295,100]]);
});
