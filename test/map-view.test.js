import { daylight } from '../common/daylight.js';
import { mapPoint, usableProblem } from '../common/watch-gps.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateArea } from '../common/areas.js';
import { guideViews } from '../common/guide-view.js';
import { validFix, rangeTo } from '../common/outdoor.js';
import { navigation, returnPath, returnLimited, drawNavigation, formatDistance } from '../common/navigation.js';
import { courseHills } from '../common/hills.js';

const source = readFileSync(new URL('../common/map-view.js', import.meta.url), 'utf8');
const route = i => ({ name: `Route ${i}`, point: {lat:40,lon:10 + i/1000}, pitches:[{discipline:'rock',system:'YDS',grade:'5.9'}] });
const area = {name:'Offline crag',source:'Test pack',routes:Array.from({length:30}, (_,i) => route(i)),approach:[[10,40,10],[10.001,40,20],[10.002,40,null]],lines:[]};
const hillArea = { ...area, approach: [[10, 40, 100], [10.003, 40, 140], [10.006, 40, 110]] };

test('approach profile distinguishes partial, unavailable and fully measured gain without changing other labels', () => {
  const duplicate = [[-119, 37, 10], [-119, 37.0009, 20], [-119, 37.0009, 120], [-119, 37.0018, 130]];
  for (const mode of ['Outdoor', 'Boulder']) for (const reverse of [false, true]) for (const kind of ['duplicate', 'missing', 'flat', 'lone', 'none', 'zeroDistance']) {
    const approach = kind === 'duplicate' ? duplicate : kind === 'missing' ? duplicate.map((p, i) => [p[0], p[1], i === 2 ? null : p[2]]) :
      kind === 'flat' ? [[-119, 37, 10], [-119, 37.001, 10]] : kind === 'lone' ? [[-119, 37, 10], [-119, 37.001, null]] :
        kind === 'zeroDistance' ? [[-119, 37, 10], [-119, 37, 20]] : [[-119, 37], [-119, 37.001]];
    const h = harness({ ...area, osm: true, approach }), { p } = h;
    p.session.mode = mode; p.openMaps();
    if (reverse) { h.click('Settings'); h.click('Approach: Forward'); h.click('Back'); }
    h.click('Approach'); h.click('Profile');
    const summary = p.dynamic.mapSummary.value;
    assert.equal(p.dynamic.mapTopo.value, '© OpenStreetMap · ODbL');
    if (kind === 'duplicate' || kind === 'missing') {
      const result = courseHills(reverse ? approach.slice().reverse() : approach);
      assert.equal(summary, `${formatDistance(result.distance)} · ↑${Math.round(result.gain)} ↓${Math.round(result.loss)} m · partial`);
    } else if (kind === 'flat') assert.match(summary, / · ↑0 ↓0 m$/);
    else if (kind === 'lone' || kind === 'zeroDistance') { assert.equal(summary, `${formatDistance(courseHills(approach).distance)} · gain unavailable`); assert.doesNotMatch(summary, /↑0|↓0/); }
    else {
      assert.equal(p.dynamic.mapCue.value, 'No elevation data available');
      assert.equal(p.dynamic.mapEmpty.value, 'No elevation data available');
      assert.doesNotMatch(summary, /↑0|↓0/);
    }
  }
});
function harness(saved = null, sharedStorage = null) {
  const records = new Map(saved ? [['climb-area', JSON.stringify(saved)]] : []);
  const storage = sharedStorage || { getItem:k => records.get(k), setItem(k,v) { records.set(k,v); }, removeItem:k => records.delete(k) };
  const calls = { navigation: 0, readings: [], resets: 0, interrupts: 0, disposed: 0, pans: [], navArgs: [], draws: [] };
  const views = new Function('ui','storage','validateArea','validFix','navigation','returnPath','returnLimited','drawNavigation','bindMapPan','formatDistance','rangeTo',
    'courseHills', 'mapPoint', 'usableProblem', 'daylight', source.replace(/^import .*;\n/gm, '').replace('export const mapViews', 'const mapViews') + '\nreturn mapViews;')(
      {widget:{CANVAS:'canvas',FILL_RECT:'fill'}, event:{}, prop:{TEXT:'text',VISIBLE:'visible'}}, storage,validateArea,validFix,(...args) => { calls.navigation++; calls.navArgs.push(args); return navigation(...args); },returnPath,returnLimited, (...args) => {calls.draws.push(args);return drawNavigation(...args);}, (canvas,event,pan) => {calls.pans.push(pan);return () => {calls.disposed++;};},formatDistance,rangeTo,courseHills, mapPoint, usableProblem, daylight);
  const p = Object.assign({}, views, guideViews, {
    alive:true, gpsEnabled:true, setup:{mode:'Outdoor',gpsEnabled:true}, session:{startedAt:1,mode:'Outdoor',phase:'rest',trace:[[0,null,10,40,10],[1,null,20,40,10.001],[2,null,30,40,10.002]]},
    dynamic:{}, widgets:[], buttons:[], texts:[], textSpecs:[], fix:null, renders:0, chosen:[],
    liveFix() { return this.fix; },
    courseReading(model,now) { calls.readings.push({model,now}); },
    resetCourseReading() {calls.resets++;},
    interruptCourseReading() {calls.interrupts++;},
    openSavedCourses() {this.savedOpened=true;},
    openPlaces() {this.cancelAreaLoad();this.show('places');},
    openData(origin) {this.dataOpened=origin;this.show('data');},
    chooseRoute(...args) { this.chosen.push(args); },
    show(v) { this.view=v; this.render(); },
    render() { this.renders++; this.buttons=[]; this.texts=[]; this.textSpecs=[]; this.widgets=[]; this.dynamic={};
      if(this.view === 'maps') this.mapsView();
      if(this.view === 'map') this.mapView();
      if(this.view === 'areaRoutes') this.areaRoutesView();
      if(this.view === 'guide') this.guideView();
    },
    text(value,y,size,color,key) { this.texts.push(value); this.textSpecs.push({value,y,size,color,key}); if(key) this.dynamic[key]={value, y, size, updates:0,setProperty(prop,v) {if(prop==='visible') this.visible=v; else {this.value=v;this.updates++;}}}; },
    button(label,y,action,primary,x,w,size=24) {
      const view=this.view, widget={type:'button'}; this.widgets.push(widget);
      this.buttons.push({label,y,x,w,size,action:()=>{
        if(!this.alive||this.focusLost||this.locked||this.view!==view||!this.widgets.includes(widget))return;
        action();
      }});
    },
    add(type,props) { const c={type,props,clears:0,lines:[],clear(p) { assert.deepEqual(p,{x:0,y:0,w:328,h:206});this.clears++;this.lines=[]; },setPaint(p) {this.paint=p;},drawLine(l) {this.lines.push({...l,...this.paint});}}; this.widgets.push(c);return c; },
    request:async () => ({area})
  });
  return {p,records,storage,calls,click(label) { const b=p.buttons.find(b => b.label === label);assert.ok(b,label);return b.action(); }};
}

test('Hills settings are Outdoor-only before and during a session with round-safe controls', () => {
  for (const preparing of [false, true]) for (const mode of ['Outdoor', 'Boulder']) {
    const h = harness(hillArea), { p } = h;
    p.setup.mode = mode;
    if (preparing) p.session = null; else p.session.mode = mode;
    p.openMaps(); h.click('Settings');
    assert.equal(p.buttons.some(b => b.label === 'Hills'), mode === 'Outdoor');
    if (mode !== 'Outdoor') continue;
    assert.deepEqual(p.buttons.filter(b => b.y === 387).map(b => [b.label, b.x, b.w]), [['Hills', 110, 125], ['Back', 245, 125]]);
    h.click('Hills');
    assert.ok(p.texts.includes('Progress stays on with GPS'));
    assert.ok(p.texts.includes('Gain 40 m · Loss 30 m'));
    assert.ok(p.texts.includes(`Distance ${formatDistance(courseHills(hillArea.approach).distance)} · Max 140 m`));
    assert.equal(p.textSpecs.length, 7);
    for (const b of p.buttons) for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + 52])
      assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2, b.label);
    const boxes = p.textSpecs.map(t => ({ y: t.y, h: t.size + 14 })).concat(p.buttons.map(b => ({ y: b.y, h: 52 })));
    for (const t of p.textSpecs) for (const b of p.buttons) assert.ok(t.y + t.size + 14 <= b.y || b.y + 52 <= t.y);
    assert.ok(boxes.every(b => b.y >= 0 && b.y + b.h <= 480));
    p.backMaps(); assert.equal(p.mapSettings, true); assert.equal(p.mapHills, false);
    h.click('Back'); assert.equal(p.mapSettings, false);
  }
});

test('Hills preview pages both directions using shared totals and never starts navigation or requests', () => {
  const h = harness(hillArea), { p } = h;
  let requests = 0; p.request = () => { requests++; throw Error('No requests'); };
  p.openMaps();
  const original = JSON.stringify([p.session, p.setup, p.mapArea]);
  h.click('Settings'); h.click('Hills');
  const result = courseHills(hillArea.approach);
  assert.equal(result.hills.length, 2);
  assert.ok(p.texts.some(text => text.startsWith('Up 1/2')));
  assert.ok(p.texts.some(text => / · \+\d+(\.\d+)?% avg$/.test(text)));
  assert.ok(p.texts.some(text => text.includes(`${formatDistance(result.hills[0].start)}–${formatDistance(result.hills[0].end)}`)));
  assert.ok(p.textSpecs.some(text => text.color === result.hills[0].color));
  h.click('Next'); assert.ok(p.texts.some(text => text.startsWith('Down 2/2')));
  assert.ok(p.texts.some(text => / · -\d+(\.\d+)?% avg$/.test(text)));
  h.click('Previous'); assert.equal(p.hillPage, 0);
  h.click('Back'); h.click('Approach: Forward'); h.click('Hills');
  assert.ok(p.texts.includes('HILLS · REVERSE'));
  assert.ok(p.texts.includes('Gain 30 m · Loss 40 m'));
  assert.ok(p.texts.some(text => text.startsWith('Up 1/2')));
  assert.equal(JSON.stringify([p.session, p.setup, p.mapArea]), original);
  assert.equal(requests, 0); assert.equal(p.mapFollowing || null, null);
});

test('Hill alert preference defaults On and survives recreation with a single read', () => {
  const h = harness(hillArea), { p } = h;
  let reads = 0; const get = h.storage.getItem;
  h.storage.getItem = key => { if (key === 'climb-hill-alerts') reads++; return get(key); };
  p.readAreaCache(); assert.equal(p.hillAlerts, true);
  p.openMaps(); h.click('Settings'); h.click('Hills');
  h.click('Hill alerts: On');
  assert.equal(p.hillAlerts, false); assert.equal(h.records.get('climb-hill-alerts'), 'false');
  assert.equal(reads, 2, 'one initial read plus verified write readback');
  const next = harness(null, h.storage);
  next.p.prepareMapSession(); assert.equal(next.p.hillAlerts, false);
  next.p.readAreaCache(); next.p.openMaps();
  assert.equal(reads, 3);
});

test('unchanged map sessions skip preference dispatch and known flat courses disclose no qualifying hills', () => {
  const h = harness({ ...hillArea, approach: [[10, 40, 100], [10.003, 40, 100]] }), { p } = h;
  const read = p.readHillAlerts;
  let dispatched = 0;
  p.readHillAlerts = function () { dispatched++; return read.call(this); };
  p.prepareMapSession();
  for (let i = 0; i < 10; i++) p.prepareMapSession();
  assert.equal(dispatched, 1);
  p.openMaps(); h.click('Settings'); h.click('Hills');
  assert.ok(p.texts.includes('Gain 0 m · Loss 0 m'));
  assert.ok(p.texts.includes('No qualifying hills'));
  assert.ok(p.texts.includes('Progress stays on with GPS'));
  assert.equal(p.texts.some(text => text.includes('unavailable')), false);
});

test('Hill preference read and verified write failures remain visible and preserve memory', () => {
  for (const failure of ['read', 'write', 'silent', 'readback', 'invalid']) {
    const values = new Map([['climb-area', JSON.stringify(hillArea)]]);
    let written = false;
    if (failure === 'invalid') values.set('climb-hill-alerts', 'broken');
    const h = harness(null, {
      getItem(key) {
        if (key === 'climb-hill-alerts' && (failure === 'read' || failure === 'readback' && written)) throw Error('Read failed');
        return values.get(key);
      },
      setItem(key, value) {
        if (failure === 'write') throw Error('Write failed');
        written = true;
        if (failure !== 'silent') values.set(key, value);
      }
    });
    h.p.openMaps(); h.click('Settings'); h.click('Hills');
    if (['read', 'invalid'].includes(failure)) assert.ok(h.p.texts.includes('Hill alert setting unavailable'));
    if (failure === 'invalid') continue;
    h.click('Hill alerts: On');
    assert.equal(h.p.hillAlerts, true);
    assert.ok(h.p.texts.includes('Not saved · retry hill alerts'));
  }
});

test('missing and incomplete elevations disclose limits while Hills toggle remains available', () => {
  for (const approach of [[], [[10, 40], [10.003, 40]], area.approach]) {
    const h = harness({ ...area, approach });
    h.p.openMaps(); h.click('Settings'); h.click('Hills');
    assert.ok(h.p.buttons.some(b => b.label === 'Hill alerts: On'));
    assert.ok(h.p.texts.includes(!approach.length ? 'No approach loaded' : approach[0][2] == null ? 'Elevation data unavailable' : 'Partial elevation data'));
    if (approach.length < 1 || approach[0][2] == null) assert.ok(h.p.texts.includes('Gain / loss unavailable'));
    assert.ok(h.p.texts.includes(!approach.length || approach[0][2] == null ? 'No elevation-based preview' : 'No qualifying hills'));
  }
});

test('stale Hills controls reject redraw, owner changes, reverse, area replacement and lifecycle cleanup', () => {
  for (const change of ['render', 'session', 'setup', 'area', 'reverse', 'blur', 'cancel', 'back']) {
    const h = harness(hillArea), { p } = h;
    p.openMaps(); h.click('Settings'); h.click('Hills');
    const action = p.buttons.find(b => b.label === 'Hill alerts: On').action;
    if (change === 'render') p.render();
    if (change === 'session') p.session = { ...p.session };
    if (change === 'setup') p.setup = { ...p.setup };
    if (change === 'area') p.mapArea = { ...p.mapArea };
    if (change === 'reverse') p.mapReverse = !p.mapReverse;
    if (change === 'blur') p.focusLost = true;
    if (change === 'cancel') p.cancelAreaLoad();
    if (change === 'back') p.backMaps();
    action(); assert.equal(p.hillAlerts, true, change);
    assert.equal(h.records.has('climb-hill-alerts'), false);
  }
});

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
  h.click('Routes');assert.ok(p.texts.includes('Choose problem · no GPS needed'));
  p.session.mode='Outdoor';p.render();assert.ok(p.texts.includes('Choose a route · no GPS needed'));
  p.session.phase='climb';p.render();assert.ok(p.texts.includes('Route selection available at rest'));
});

test('Search crags stays accessible without an area before start and during Outdoor/Boulder sessions', () => {
  for (const mode of ['Outdoor','Boulder']) for (const preparing of [false,true]) {
    const h=harness(),{p}=h;
    p.setup.mode=mode;
    if(preparing)p.session=null;else p.session.mode=mode;
    p.openMaps();assert.ok(p.buttons.some(b=>b.label==='Search crags'));
    p.areaRequest={};p.loadingArea=true;h.click('Search crags');
    assert.equal(p.view,'places');assert.equal(p.areaRequest,null);assert.equal(p.loadingArea,false);
  }
});

test('temporary target alone opens pre-start Track with no fake GPS or no-path overlay', () => {
  const h=harness(),{p,calls}=h;p.session=null;p.setup.gpsEnabled=false;
  p.mapTarget={kind:'Water',name:'Creek spring',point:{lat:40,lon:10}};
  p.openMaps();h.click('Track');
  assert.equal(p.view,'map');assert.equal(p.mapMode,'track');assert.equal(p.mapFollowing,null);
  assert.deepEqual(calls.draws.at(-1)[1].mapTarget,p.mapTarget);
  assert.equal(calls.draws.at(-1)[1].fix,null);
  assert.ok(Number.isFinite(p.mapScale)&&p.mapScale>0);assert.ok(p.dynamic.mapCanvas.lines.length>0);
  assert.equal(p.dynamic.mapStatus.value,'Direct reference');assert.equal(p.dynamic.mapSummary.value,'Creek spring');
  assert.equal(p.dynamic.mapCue.value,'Direct · GPS off');assert.notEqual(p.dynamic.mapEmpty?.visible,true);
  p.setup.gpsEnabled=true;p.updateMap();assert.equal(p.dynamic.mapCue.value,'Direct · No fresh GPS');
  assert.equal(p.session,null);assert.equal(h.records.size,0);
});

test('target distance/bearing uses only fresh enabled fixes, suppresses arrival bearing, and redraws only on change', () => {
  const h=harness(),{p,calls}=h;p.session.trace=[];p.openMaps();h.click('Track');
  assert.equal(p.dynamic.mapEmpty.visible,true);
  p.mapTarget={kind:'Crag',name:'North wall',point:{lat:40,lon:10}};p.fix={lat:40,lon:9.999};
  p.updateMap();assert.equal(p.dynamic.mapEmpty.visible,false);
  assert.match(p.dynamic.mapCue.value,/Direct · 85 m · 90° true/);
  const clears=p.dynamic.mapCanvas.clears;p.updateMap();assert.equal(p.dynamic.mapCanvas.clears,clears);
  const same={...p.mapTarget,point:{...p.mapTarget.point}};
  Object.defineProperty(same,'toJSON',{value:()=>assert.fail('Do not serialize temporary targets on ticks')});
  p.mapTarget=same;p.updateMap();assert.equal(p.dynamic.mapCanvas.clears,clears+1);
  p.updateMap();assert.equal(p.dynamic.mapCanvas.clears,clears+1);
  p.mapTarget={kind:'Water',name:'New choice',point:{lat:40,lon:10.001}};p.updateMap();
  assert.equal(p.dynamic.mapCanvas.clears,clears+2);assert.equal(p.dynamic.mapSummary.value,'New choice');
  assert.deepEqual(calls.draws.at(-1)[1].mapTarget,p.mapTarget);
  p.fix=null;p.updateMap();assert.equal(p.dynamic.mapCue.value,'Direct · No fresh GPS');
  p.gpsEnabled=false;p.fix={lat:40,lon:9.999};p.updateMap();assert.equal(p.dynamic.mapCue.value,'Direct · GPS off');
  p.gpsEnabled=true;p.fix={...p.mapTarget.point};p.updateMap();
  assert.equal(p.dynamic.mapCue.value,'Direct · 0 m');assert.doesNotMatch(p.dynamic.mapCue.value,/°/);
});

test('Track target does not change course following, session data, route cursors or waypoint readings', () => {
  const h=harness(area),{p,calls}=h;p.fix={lat:40,lon:10};p.openMaps();h.click('Approach');
  const saved=JSON.stringify(p.session),cursor=p.mapCursors.approach,following=p.mapFollowing;
  p.mapTarget={kind:'Camp',name:'Camp',point:{lat:40.001,lon:10.002}};p.openMap('track');p.tickCourse(1000);
  assert.equal(p.mapFollowing,following);assert.equal(p.mapCursors.approach,cursor);
  assert.equal(JSON.stringify(p.session),saved);assert.equal(p.gpsEnabled,true);
  assert.ok(calls.readings.at(-1).model.nextWaypoint===null || typeof calls.readings.at(-1).model.nextWaypoint==='object');
  assert.equal(calls.readings.at(-1).model.mode,'approach');
});

test('area replacement/clear discard temporary target only after successful storage and failures retain it', async () => {
  const h=harness(area),{p,storage}=h;p.openMaps();
  const target={kind:'Peak',name:'Peak',point:{lat:40,lon:10}};p.mapTarget=target;p.mapTargetMode='Outdoor';
  p.request=async()=>{throw Error('Offline');};await p.loadArea();assert.equal(p.mapTarget,target);
  const set=storage.setItem;storage.setItem=()=>{throw Error('Full');};
  assert.throws(()=>p.useMapArea(validateArea({...area,name:'New'})));assert.equal(p.mapTarget,target);
  storage.setItem=set;p.useMapArea(validateArea({...area,name:'New'}));assert.equal(p.mapTarget,null);assert.equal(p.mapTargetMode,null);
  p.mapTarget=target;p.mapTargetMode='Outdoor';const remove=storage.removeItem;
  storage.removeItem=()=>{throw Error('Unavailable');};p.clearArea();assert.equal(p.mapTarget,target);
  storage.removeItem=remove;p.clearArea();assert.equal(p.mapTarget,null);assert.equal(p.mapTargetMode,null);
});

test('OSM credit remains separate from scale/contours and places-only maps never advertise no path', () => {
  const h=harness({...area,approach:[],osm:true,places:[{kind:'Crag',name:'Crag',point:{lat:40,lon:10}}]}),{p}=h;
  p.session.trace=[];p.openMaps();h.click('Track');
  assert.equal(p.dynamic.mapCredit,undefined);assert.match(p.dynamic.mapTopo.value,/© OpenStreetMap · ODbL$/);
  assert.doesNotMatch(p.dynamic.mapCue.value,/no path/);assert.match(p.dynamic.mapCue.value,/Offline places/);
  assert.equal(p.dynamic.mapStatus.value,'Offline places');
  assert.notEqual(p.dynamic.mapEmpty?.visible,true);
  assert.ok(p.dynamic.mapTopo.value.length>0);h.click('Profile');assert.equal(p.dynamic.mapTopo.value,'© OpenStreetMap · ODbL');
});

test('map caption glyphs stay outside the 328x206 canvas and clear all bottom controls', () => {
  for(const mode of ['track','approach','return'])for(const profile of [false,true])for(const osm of [false,true]) {
    const h=harness({...area,osm}),{p}=h;p.openMaps();p.openMap(mode,profile);
    const canvas=p.dynamic.mapCanvas.props;
    assert.deepEqual(canvas,{x:76,y:68,w:328,h:206});
    const title=p.textSpecs.find(row=>!row.key);
    const headers=[title,p.dynamic.mapStatus];
    assert.equal(title.y+7+title.size/2,28);assert.equal(p.dynamic.mapStatus.y+7+p.dynamic.mapStatus.size/2,53);
    assert.ok(headers[0].y+7+headers[0].size<=headers[1].y+7);
    assert.ok(headers[1].y+7+headers[1].size<=canvas.y);
    const rows=['mapTopo','mapSummary','mapCue'].map(key=>p.dynamic[key]);
    assert.ok(rows[0].y+7>=canvas.y+canvas.h);
    for(let i=1;i<rows.length;i++)assert.ok(rows[i-1].y+7+rows[i-1].size<=rows[i].y+7);
    const end=rows.at(-1).y+7+rows.at(-1).size;
    assert.ok(end<=Math.min(...p.buttons.map(b=>b.y)));
    assert.equal(p.dynamic.mapCredit,undefined);
    assert.equal(p.dynamic.mapTopo.value.includes('© OpenStreetMap · ODbL'),osm);
    assert.equal(p.dynamic.mapSummary.size,18);assert.equal(p.dynamic.mapCue.size,16);
    assert.deepEqual(rows.map(row=>row.y+7+row.size/2),[284.5,305,329]);
  }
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
  assert.deepEqual(c.props,{x:76,y:68,w:328,h:206});
  assert.equal(c.clears,1);assert.equal(p.dynamic.mapStatus.value,'Waiting for GPS');
  p.updateMap();assert.equal(c.clears,1);assert.equal(p.dynamic.mapStatus.updates,1);
  h.click('Next');assert.equal(p.mapCursors.approach,1);assert.equal(c.clears,2);
  p.fix={lat:40,lon:10};p.updateMap();assert.match(p.dynamic.mapStatus.value,/Waypoint/);
  assert.match(p.dynamic.mapSummary.value,/true/);assert.match(p.dynamic.mapCue.value,/left/);
  h.click('Profile');assert.equal(p.mapProfile,true);assert.match(p.dynamic.mapCue.value,/10–20 m/);
  const profileCanvas=p.dynamic.mapCanvas;p.fix={lat:40,lon:10.0001};p.updateMap();assert.equal(profileCanvas.clears,2);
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
  storage.removeItem=() => {throw Error('Storage unavailable');};h.click('Settings');h.click('Clear area');
  assert.equal(p.mapArea.name,area.name);assert.equal(p.areaNotice,'Could not clear saved area');
  h.click('Back');h.click('Routes');assert.ok(p.buttons.some(b => b.label==='Route 0'));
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
  assert.ok(!p.dynamic.mapEmpty || p.dynamic.mapEmpty.visible===false);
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
  h.click('Back');p.mapArea=validateArea(area);h.click('Track');assert.ok(!p.dynamic.mapEmpty || p.dynamic.mapEmpty.visible===false);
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

test('approach controls stay centered with Stats while return retains Restart in its four-button row', () => {
  const h = harness(area), {p} = h;p.openMaps();h.click('Approach');
  const approach = p.buttons.filter(b => b.y === 345);
  assert.deepEqual(approach.map(b => b.label), ['Prev','Next','Stats']);
  assert.equal((approach[0].x + approach[2].x + approach[2].w) / 2,240);
  h.click('Back');h.click('Return');
  assert.deepEqual(p.buttons.filter(b => b.y === 345).map(b => [b.label,b.x,b.w]),
    [['Prev',72.5,80],['Next',157.5,80],['Restart',242.5,80],['Stats',327.5,80]]);
});

test('Maps settings toggle reverse approach, orientation and optional alerts without new view dispatch', () => {
  const h=harness(area),{p}=h;p.openMaps();h.click('Settings');
  assert.equal(p.view,'maps');h.click('Approach: Forward');h.click('Orientation: North');h.click('Deviate alert: Off');
  assert.equal(p.mapReverse,true);assert.equal(p.mapHeadingUp,true);assert.equal(p.mapDeviateAlert,true);
  h.click('Back');h.click('Approach');assert.equal(p.mapMode,'approach');
  assert.match(p.dynamic.mapCue.value,/North-up \(no course\)/);
  p.fix={lat:40,lon:10.002};p.updateMap();assert.equal(p.mapCursors.approach,1);
  assert.match(p.dynamic.mapSummary.value,/270° true/);
});

test('heading indication expires when movement is stale even with an unchanged fix', t => {
  let now=20001;t.mock.method(Date,'now',() => now);
  const h=harness(area),{p}=h;p.openMaps();p.session.trace=[[0,null,10,40,10],[10,null,20,40,10.0001],[20,null,30,40,10.0002]];
  p.fix={lat:40,lon:10.0002};h.click('Settings');h.click('Orientation: North');h.click('Back');h.click('Track');
  assert.match(p.dynamic.mapCue.value,/Heading-up/);now+=21000;p.updateMap();
  assert.match(p.dynamic.mapCue.value,/North-up \(no course\)/);
});

test('map topo legend and profile totals and progress remain visible', () => {
  const h=harness(area),{p}=h;p.openMaps();
  p.mapArea.contours=[{elevation:100,points:[[9.99,40],[10.01,40]]},{elevation:120,points:[[9.99,40.0001],[10.01,40.0001]]}];
  p.fix={lat:40,lon:10};h.click('Approach');
  assert.match(p.dynamic.mapTopo.value,/^Topo 100–120 m · [\d.]+ m$/);
  assert.ok(p.dynamic.mapCanvas.lines.some(l => l.color===0x927553));
  h.click('Profile');assert.match(p.dynamic.mapSummary.value,/m · ↑10 ↓0 m/);assert.match(p.dynamic.mapCue.value,/%/);
  assert.equal(p.dynamic.mapTopo.value,'');
});

test('OSM combines compact topo, scale and credit in one caption and keeps credit on Profile', () => {
  const h=harness({...area,osm:true}),{p}=h;p.openMaps();
  p.mapArea.contours=[{elevation:100,points:[[9.99,40],[10.01,40]]},{elevation:120,points:[[9.99,40.0001],[10.01,40.0001]]}];
  h.click('Approach');assert.match(p.dynamic.mapTopo.value,/^100–120 m · [\d.]+ m · © OpenStreetMap · ODbL$/);
  assert.equal(p.dynamic.mapCredit,undefined);
  h.click('Profile');assert.equal(p.dynamic.mapTopo.value,'© OpenStreetMap · ODbL');
});

test('readAreaCache is independently callable, reads once, and leaves screen/session state alone', () => {
  const {p,storage}=harness(area);let reads=0;const get=storage.getItem;
  storage.getItem=key => {if(key==='climb-area')reads++;return get(key);};
  const session=p.session;p.view='live';p.readAreaCache();
  assert.equal(p.mapArea.name,area.name);assert.equal(p.view,'live');assert.equal(p.session,session);
  p.readAreaCache();p.openMaps();assert.equal(reads,1);
});

test('Maps subtitle reflects selected orientation and heading cannot survive pause/resume without new GPS', t => {
  let now=20001;t.mock.method(Date,'now',() => now);
  const h=harness(area),{p}=h;p.openMaps();assert.ok(p.texts.includes('Offline maps · north-up'));
  h.click('Settings');h.click('Orientation: North');h.click('Back');
  assert.ok(p.texts.includes('Offline maps · heading-up'));
  p.session.trace=[[0,null,10,40,10],[10,null,20,40,10.0001],[20,null,30,40,10.0002]];
  p.fix={lat:40,lon:10.0002};h.click('Track');assert.match(p.dynamic.mapCue.value,/Heading-up/);
  p.session.phase='paused';p.updateMap();assert.match(p.dynamic.mapCue.value,/North-up/);
  now=25001;p.session.phase='rest';p.session.pausedMs=5000;p.session.pauses=[[20001,25001]];
  p.updateMap();assert.match(p.dynamic.mapCue.value,/North-up/);
  now=30001;p.session.trace.push([30,null,40,40,10.0003]);p.fix={lat:40,lon:10.0003};p.updateMap();
  assert.match(p.dynamic.mapCue.value,/North-up/);
  now=40001;p.session.trace.push([40,null,50,40,10.0004]);p.fix={lat:40,lon:10.0004};p.updateMap();
  assert.match(p.dynamic.mapCue.value,/Heading-up/);
  now=41001;p.session.trace.push([41,null,50,null,null]);p.updateMap();assert.match(p.dynamic.mapCue.value,/North-up/);
});

test('small route lists omit More and center Back, while larger lists stay paged', () => {
  for(const count of [0,1,3,4]) {
    const saved={...area,routes:area.routes.slice(0,count)};
    const h=harness(saved),{p}=h;p.openMaps();h.click('Routes');
    assert.equal(p.buttons.some(b => b.label==='More'),count>3);
    const back=p.buttons.find(b => b.label==='Back');
    if(count<=3) assert.equal(back.x+back.w/2,240);
    if(count>3) {h.click('More');assert.ok(p.buttons.some(b => b.label==='Route 3'));}
    h.click('Back');assert.equal(p.view,'maps');
  }
});

test('area route browsing hides legacy nonrock and mixed routes without replacing rock route objects', () => {
  const rock = route(0);
  const ice = { ...route(1), pitches: [{ discipline: 'ice', system: 'Ice', grade: 'WI3' }] };
  const mixed = { ...route(2), pitches: [...route(2).pitches, ...ice.pitches] };
  const h = harness({ ...area, routes: [rock, ice, mixed] }), { p } = h;
  p.openMaps(); h.click('Routes');
  assert.deepEqual(p.buttons.filter(b => b.y === 143).map(b => b.label), ['Route 0']);
  assert.equal(p.rockRoutes(p.mapArea.routes)[0], p.mapArea.routes[0]);
  assert.ok(p.mapArea.routes.some(item => item.pitches[0].discipline === 'ice'));
  assert.ok(p.mapArea.routes.some(item => item.pitches.length === 2));
  assert.ok(p.texts.some(value => value.startsWith('1 / 1 · 1 route')));
});

test('Boulder area route browsing filters mixed and malformed problems while keeping browse data intact', () => {
  const problem = { name: 'Problem', point: { lat: 40, lon: 10 }, pitches: [{ discipline: 'boulder', system: 'V', grade: 'V5' }] };
  const mixed = { ...problem, name: 'Mixed', pitches: [...problem.pitches, { discipline: 'rock', system: 'YDS', grade: '5.9' }] };
  const malformed = { ...problem, name: 'Bad grade', pitches: [{ discipline: 'boulder', system: 'V', grade: 'V99' }] };
  const h = harness({ ...area, routes: [problem, area.routes[0]] }), { p } = h;
  p.session.mode = 'Boulder'; p.openMaps();
  p.mapArea.routes.push(mixed, malformed);
  h.click('Routes');
  const names = p.mapArea.routes.map(r => r.name);
  assert.deepEqual(p.buttons.map(b => b.label).filter(label => names.includes(label)), ['Problem']);
  assert.equal(p.mapArea.routes.length, 4);
  assert.equal(p.mapArea.routes[1].name, area.routes[0].name);
  assert.equal(p.mapArea.routes[2].pitches.length, 2);
  assert.equal(p.mapArea.routes[3].pitches[0].grade, 'V99');
  assert.equal(usableProblem(mixed), false);
  assert.equal(usableProblem(malformed), false);
});

test('pins-only map has no empty Text overlay, while profile still explains missing heights', () => {
  const h=harness({...area,approach:[],lines:[],routes:[area.routes[0]]}),{p}=h;
  p.session.trace=[];p.openMaps();h.click('Approach');
  assert.equal(p.dynamic.mapEmpty,undefined);
  assert.ok(p.dynamic.mapCanvas.lines.some(l => l.color===0xff806f));
  h.click('Profile');assert.equal(p.dynamic.mapEmpty.value,'No elevation data available');assert.equal(p.dynamic.mapEmpty.visible,true);
  h.click('Map');assert.equal(p.dynamic.mapEmpty,undefined);
});

test('empty overlay hides as real GPS track arrives', () => {
  const h=harness(),{p}=h;p.session.trace=[];p.openMaps();h.click('Track');
  const empty=p.dynamic.mapEmpty;assert.equal(empty.visible,true);
  p.session.trace.push([0,null,100,40,10],[10,null,120,40,10.001]);p.updateMap();
  assert.equal(empty.visible,false);assert.equal(empty.value,'');
});

test('far map guidance and profile show compact distances, metres for ascent, and no progress percent', () => {
  const saved={...area,approach:[[10,40,100],[10.02,40,1600]]};
  const h=harness(saved),{p}=h;p.openMaps();p.fix={lat:37,lon:-122};h.click('Approach');
  assert.match(p.dynamic.mapSummary.value,/^Off course · \d+ km/);assert.match(p.dynamic.mapCue.value,/\d+ km left/);
  assert.doesNotMatch(p.dynamic.mapSummary.value,/\d{7} m/);
  h.click('Profile');assert.match(p.dynamic.mapSummary.value,/^1\.7 km · ↑1500 ↓0 m$/);
  assert.doesNotMatch(p.dynamic.mapCue.value,/%/);assert.equal(p.dynamic.mapEmpty,undefined);
});


const namedArea = () => ({...area, approach:[[10,40,0],[10.001,40,20],[10.002,40,10],[10.003,40,40]],
  waypoints:[{index:0,name:'Trailhead',alert:false},{index:1,name:'Water stop',alert:true},{index:3,name:'Summit finish',alert:true}]});

test('prestart maps use no session, show valid choices, prepare follow flag and return to setup controls', async () => {
  const h=harness(namedArea()),{p}=h;p.session=null;p.setup.gpsEnabled=false;p.openMaps();
  assert.equal(p.view,'maps');assert.equal(p.session,null);assert.ok(p.texts.some(t=>t.includes('GPS off')));
  assert.equal(p.buttons.some(b=>['Track','Return','End course'].includes(b.label)),false);
  h.click('Follow at start: Off');assert.equal(p.setup.followCourse,true);assert.equal(p.gpsEnabled,true);assert.equal(p.setup.gpsEnabled,false);
  h.click('Approach');assert.equal(p.view,'map');assert.equal(p.session,null);assert.equal(p.mapFollowing,null);
  assert.equal(p.dynamic.mapStatus.value,'Course preview · no live GPS');assert.equal(p.buttons.some(b=>b.label==='Next'),false);
  p.backMaps();assert.equal(p.view,'maps');p.backMaps();assert.equal(p.view,'setupControls');
  p.openMaps();p.session={startedAt:500,mode:'Boulder',phase:'rest',trace:[]};
  p.startPreparedCourse();assert.equal(p.mapFollowing,'approach');assert.equal(p.session.returnPath,undefined);assert.equal(p.session.followCourse,undefined);
  assert.equal(p.setup.followCourse,true);
});

test('prestart downloads validate and preserve existing copy on failure and late session start', async () => {
  const h=harness(namedArea()),{p,records}=h;p.session=null;p.openMaps();p.setup.followCourse=true;
  p.request=async()=>({area:{...namedArea(),name:'New pack'}});await p.loadArea();
  assert.equal(p.mapArea.name,'New pack');assert.equal(p.setup.followCourse,false);assert.equal(p.loadingArea,false);
  let resolve;p.request=()=>new Promise(r=>{resolve=r;});const pending=p.loadArea();
  p.session={startedAt:100,mode:'Outdoor',phase:'rest',trace:[]};resolve({area:{...namedArea(),name:'Late'}});await pending;
  assert.equal(p.mapArea.name,'New pack');assert.equal(JSON.parse(records.get('climb-area')).name,'New pack');assert.equal(p.loadingArea,false);
});

test('sections page all names, cumulative distance, gain and alerts in travel order and open profile', () => {
  const saved=namedArea();saved.approach=Array.from({length:7},(_,i)=>[10+i*.001,40,i*10]);
  saved.waypoints=saved.approach.map((_,index)=>({index,name:`Section ${index+1}`,alert:index===2}));
  const h=harness(saved),{p}=h;p.session=null;p.openMaps();h.click('Sections');
  assert.equal(p.view,'maps');assert.ok(p.texts.includes('Section 1'));assert.ok(p.texts.some(t=>t.includes('0 m · ↑0 m')));
  assert.ok(p.texts.some(t=>t.endsWith('· alert')));h.click('More');assert.ok(p.texts.includes('Section 4'));
  h.click('More');assert.ok(p.texts.includes('Section 7'));p.backMaps();h.click('Settings');h.click('Approach: Forward');h.click('Back');h.click('Sections');
  assert.ok(p.texts.includes('Section 7'));assert.ok(p.texts.includes('SECTIONS · REVERSE'));h.click('Profile');
  assert.equal(p.view,'map');assert.equal(p.mapProfile,true);assert.equal(p.session,null);
});

test('active course follows off-screen on changed GPS only and calls the page reader every active tick', t => {
  let now=30001;t.mock.method(Date,'now',()=>now);
  const h=harness(namedArea()),{p,calls}=h;p.openMaps();p.fix={lat:40,lon:10.0015};h.click('Approach');
  assert.equal(p.mapFollowing,'approach');assert.ok(p.mapCursors.approach>=2);p.backMaps();p.show('data');
  p.session.trace.toJSON=()=>{throw Error('No trace serialization');};
  Object.defineProperty(p.mapArea,'lines',{get(){throw Error('No context overlays off-screen');}});
  p.tickCourse(now);const count=calls.navigation;const args=calls.navArgs.at(-1);
  assert.equal(args[0].trace,undefined);assert.equal(args[1].lines,undefined);assert.equal(args[1].routes,undefined);assert.equal(args[5].follow,true);
  for(let i=0;i<10;i++){now+=1000;p.tickCourse(now);}
  assert.equal(calls.navigation,count);assert.equal(calls.readings.length,11);assert.ok(calls.readings.every(r=>r.model));
  assert.equal(p.mapNextWaypoint.name,'Summit finish');p.fix={lat:40,lon:10.002};p.tickCourse(++now);assert.equal(calls.navigation,count+1);
  assert.equal(p.mapFollowing,'approach');assert.equal(p.session.returnPath,undefined);
});

test('invalid GPS clears course data, rejoins with a fresh fix, and pause/focus loss interrupt without sensor side effects', () => {
  const h=harness(namedArea()),{p,calls}=h;p.openMaps();p.fix={lat:40,lon:10.0015};h.click('Approach');p.show('live');p.tickCourse(1000);
  for(const fix of [null,{lat:NaN,lon:10},{lat:0,lon:0}]){p.fix=fix;p.tickCourse(2000);assert.equal(calls.readings.at(-1).model,null);assert.equal(p.mapNextWaypoint,null);}
  p.fix={lat:40,lon:10.002};p.tickCourse(3000);assert.equal(calls.navArgs.at(-1)[5].join,true);assert.ok(calls.readings.at(-1).model);
  const readings=calls.readings.length;p.session.phase='paused';p.tickCourse(4000);p.tickCourse(5000);
  assert.equal(calls.interrupts,1);assert.equal(calls.readings.length,readings);assert.equal(p.mapNextWaypoint,null);assert.equal(p.mapFollowing,'approach');
  p.session.phase='rest';p.focusLost=true;p.tickCourse(6000);assert.equal(calls.interrupts,1);
  p.focusLost=false;p.tickCourse(7000);assert.equal(calls.readings.length,readings+1);
  p.gpsEnabled=false;p.tickCourse(8000);assert.equal(calls.readings.at(-1).model,null);assert.equal(p.gpsEnabled,false);
  p.endCourse();const done=calls.readings.length;p.tickCourse(9000);assert.equal(calls.readings.length,done);assert.equal(p.mapFollowing,null);assert.equal(p.mapNextWaypoint,null);
});

test('manual cursor stays selected until a newer sensor fix, even with identical coordinates', () => {
  const h=harness(namedArea()),{p,calls}=h;p.openMaps();p.fixAt=100;p.fix={lat:40,lon:10};h.click('Approach');
  h.click('Prev');const cursor=p.mapCursors.approach;assert.equal(cursor,0);assert.match(p.dynamic.mapStatus.value,/next GPS/);
  p.tickCourse(200);assert.equal(p.mapCursors.approach,cursor);assert.equal(calls.readings.at(-1).model,null);assert.equal(p.mapNextWaypoint,null);
  p.fixAt=200;p.tickCourse(201);assert.equal(p.mapCursors.approach,1);assert.ok(calls.readings.at(-1).model);assert.equal(p.mapManualFix,null);
});

test('missing GPS while a map is visible does not recalculate unchanged geometry every tick', () => {
  const h=harness(namedArea()),{p,calls}=h;p.openMaps();h.click('Approach');const count=calls.navigation;
  for(let i=0;i<10;i++)p.tickCourse(1000+i*1000);
  assert.equal(calls.navigation,count);assert.equal(calls.readings.length,10);assert.ok(calls.readings.every(r=>r.model===null));
  p.session.phase='paused';p.tickCourse(20000);const pausedCount=calls.navigation;
  p.tickCourse(21000);p.tickCourse(22000);assert.equal(calls.navigation,pausedCount);
});

test('End course and reversed direction reset page-owned guidance without direct vibration calls', () => {
  const h=harness(namedArea()),{p,calls}=h;p.vibrator={start(){throw Error('Owned by page');},stop(){throw Error('Owned by page');}};
  p.openMaps();h.click('Approach');assert.equal(p.mapFollowing,'approach');p.backMaps();assert.ok(p.buttons.some(b=>b.label==='End course'));
  const resets=calls.resets;h.click('Settings');h.click('Approach: Forward');assert.ok(calls.resets>resets);assert.equal(p.mapCursors.approach,0);
  h.click('Deviate alert: Off');assert.equal(p.mapDeviateAlert,true);h.click('Back');h.click('End course');assert.equal(p.mapFollowing,null);
  assert.equal(p.buttons.some(b=>b.label==='End course'),false);assert.equal(p.stopMapAlert,undefined);assert.equal(p.updateMapAlert,undefined);
});

test('useMapArea is atomic on failure, resets prepared choice and course only after a durable commit, and Saved is reachable', () => {
  const h=harness(namedArea()),{p,storage,calls}=h;p.openMaps();p.fix={lat:40,lon:10};h.click('Approach');p.setup.followCourse=true;
  const previous=p.mapArea,reading=p.mapNextWaypoint,mode=p.mapFollowing,resets=calls.resets,renders=p.renders;
  const set=storage.setItem;storage.setItem=()=>{throw Error('Full');};assert.throws(()=>p.useMapArea(validateArea({...namedArea(),name:'Saved replacement'})),/Full/);
  assert.equal(p.mapArea,previous);assert.equal(p.mapFollowing,mode);assert.equal(p.mapNextWaypoint,reading);assert.equal(calls.resets,resets);assert.equal(p.renders,renders);assert.equal(p.setup.followCourse,true);
  storage.setItem=set;p.useMapArea(validateArea({...namedArea(),name:'Saved replacement'}));assert.equal(p.mapArea.name,'Saved replacement');assert.equal(p.mapFollowing,null);assert.equal(p.setup.followCourse,false);assert.equal(p.renders,renders);assert.equal(p.mapCursors.approach,0);
  p.backMaps();h.click('Settings');h.click('Saved');assert.equal(p.savedOpened,true);
});

test('zoom cycles, reset restores overview, scale and saved pins are supplied, and stale pan callbacks are inert', () => {
  const h=harness(area),{p,calls}=h;p.session.gps={pins:[{lat:40,lon:10.001},{lat:0,lon:0},{lat:NaN,lon:10}]};
  p.openMaps();h.click('Track');assert.deepEqual(calls.draws.at(-1)[1].savedPins,[[10.001,40]]);assert.equal(calls.draws.at(-1)[3].zoom,1);
  const initial=calls.pans.at(-1);initial(30,10);assert.equal(p.mapViewport.panX,0);const count=calls.navigation;
  h.click('Zoom');assert.equal(p.mapViewport.zoom,2);initial(10,-10);assert.equal(p.mapViewport.panX,10);assert.equal(p.mapViewport.panY,-10);
  assert.equal(calls.navigation,count);assert.ok(p.dynamic.mapTopo.value.endsWith('m'));
  for(let i=0;i<5;i++)h.click('Zoom');assert.deepEqual(p.mapViewport,{zoom:1,panX:0,panY:0});
  h.click('Profile');const before={...p.mapViewport};initial(100,100);assert.deepEqual(p.mapViewport,before);
  const current=calls.pans.at(-1);p.backMaps();current(100,100);assert.deepEqual(p.mapViewport,before);assert.ok(calls.disposed>=2);
});

test('new session and area changes clear active following without retaining old session objects', () => {
  const h=harness(namedArea()),{p,calls}=h;p.openMaps();h.click('Return');const old=p.session;
  p.session={startedAt:200,mode:'Outdoor',phase:'rest',trace:[]};p.tickCourse(300);assert.equal(p.mapFollowing,null);assert.equal(p.mapReturnPath,null);assert.equal(p.mapNextWaypoint,null);
  assert.equal(p.mapSession,undefined);assert.equal(p.mapSessionId,200);assert.ok(!Object.values(p).includes(old));assert.ok(calls.resets>0);
  p.openMaps();h.click('Approach');p.setup.followCourse=true;p.backMaps();h.click('Settings');h.click('Clear area');
  assert.equal(p.mapFollowing,null);assert.equal(p.setup.followCourse,false);assert.equal(p.mapNextWaypoint,null);
});


test('map and profile display next named waypoint distance and gain, suppress it when off course or GPS is missing', () => {
  const h=harness(namedArea()),{p}=h;p.openMaps();p.fix={lat:40,lon:10.0015};h.click('Approach');
  assert.match(p.dynamic.mapSummary.value,/Summit finish · \d+ m/);assert.match(p.dynamic.mapCue.value,/↑30 m/);
  h.click('Profile');assert.match(p.dynamic.mapCue.value,/Summit fi… · \d+ m · ↑30 m/);
  h.click('Map');p.fix={lat:40.0003,lon:10.0015};p.tickCourse(30000);
  assert.equal(p.mapNextWaypoint,null);assert.match(p.dynamic.mapSummary.value,/Off course/);
  p.fix=null;p.tickCourse(31000);assert.equal(p.mapNextWaypoint,null);assert.doesNotMatch(p.dynamic.mapSummary.value,/Summit finish/);
});

test('limited return snapshot is disclosed and remains frozen until a deliberate restart', () => {
  const h=harness(area),{p,calls}=h;p.session.trace=[[0,null,0,40,10],[5,null,10,40,10.0001],[10,null,null,null,null],[15,null,20,40,10.0002],[20,null,30,40,10.0003]];
  p.openMaps();h.click('Return');assert.equal(p.mapReturnLimited,true);assert.ok(p.texts.includes('RETURN · LIMITED'));assert.equal(p.mapReturnPath.length,2);
  const frozen=JSON.stringify(p.mapReturnPath);p.backMaps();p.session.trace=[[0,null,0,40,10],[5,null,10,40,10.0001],[10,null,20,40,10.0002]];
  h.click('Return');assert.equal(JSON.stringify(p.mapReturnPath),frozen);assert.equal(p.mapReturnLimited,true);
  assert.equal(calls.navArgs.at(-1)[0].returnLimited,true);
  p.show('data');p.fix={lat:40,lon:10.0003};p.tickCourse(20000);
  assert.equal(calls.navArgs.at(-1)[0].returnLimited,true);assert.equal(calls.navArgs.at(-1)[0].trace,undefined);
  p.openMap('return');h.click('Restart');assert.equal(p.mapReturnLimited,false);assert.ok(p.texts.includes('RETURN'));assert.equal(p.mapReturnPath.length,3);assert.equal(p.session.returnPath,undefined);
});

test('temporary page course notices appear without forcing navigation and disappear by their deadline', () => {
  const h=harness(namedArea()),{p,calls}=h;p.openMaps();p.fix={lat:40,lon:10};h.click('Approach');
  const count=calls.navigation;p.courseNotice='Reached Water stop';p.courseNoticeUntil=2000;p.updateMap(1000);
  assert.equal(p.dynamic.mapStatus.value,'Reached Water stop');p.updateMap(2000);assert.notEqual(p.dynamic.mapStatus.value,'Reached Water stop');
  assert.equal(calls.navigation,count);p.fix=null;p.courseNoticeUntil=4000;p.updateMap(3000);assert.equal(p.dynamic.mapStatus.value,'Waiting for GPS');
});


test('map controls fit the round-screen clamp with a two-pixel row gap and profile hides Zoom', () => {
  const h=harness(namedArea()),{p}=h;p.openMaps();h.click('Approach');
  const footer=p.buttons.filter(b=>b.y===399);
  assert.deepEqual(footer.map(b=>[b.label,b.x,b.w]),[['Profile',129,78],['Zoom',210,71],['Back',284,66]]);
  assert.equal(399-(345+52),2);
  const roundClamp=b=>{
    const vertical=Math.max(Math.abs(b.y-240),Math.abs(b.y+52-240));
    const half=Math.sqrt(Math.max(0,240*240-vertical*vertical))-3;
    const x=Math.max(b.x,Math.ceil(240-half));return {...b,x,w:Math.min(b.w,Math.floor(240+half)-x)};
  };
  const clamped=footer.map(roundClamp);assert.ok(clamped[1].w>=71);
  assert.ok(clamped[0].x+clamped[0].w<clamped[1].x);assert.ok(clamped[1].x+clamped[1].w<clamped[2].x);
  h.click('Profile');assert.equal(p.buttons.some(b=>b.label==='Zoom'),false);
  const profile=p.buttons.filter(b=>b.y===399);assert.deepEqual(profile.map(b=>b.label),['Map','Back']);
  assert.equal((profile[0].x+profile[1].x+profile[1].w)/2,240);
});

test('setup previews and track use higher wide controls while setup summary counts only named stops', () => {
  const saved={...area,approach:Array.from({length:16},(_,i)=>[10+i*.0006,40,i*2]),
    waypoints:[0,5,10,15].map((index,i)=>({index,name:`Stop ${i+1}`,alert:false}))};
  const h=harness(saved),{p}=h;p.session=null;p.openMaps();h.click('Approach');
  assert.match(p.dynamic.mapSummary.value,/^[\d.]+ (?:m|km) · 4 stops$/);assert.doesNotMatch(p.dynamic.mapSummary.value,/16 waypoints/);
  assert.deepEqual(p.buttons.filter(b=>b.y===370).map(b=>[b.label,b.w]),[['Profile',90],['Zoom',90],['Back',90]]);
  h.click('Profile');assert.equal(p.buttons.some(b=>b.label==='Zoom'),false);assert.match(p.dynamic.mapSummary.value,/↑30 ↓0 m/);
  h.click('Map');p.backMaps();p.session={startedAt:2,mode:'Outdoor',phase:'rest',trace:[]};p.openMaps();h.click('Track');
  assert.deepEqual(p.buttons.filter(b=>b.y===345).map(b=>[b.label,b.x,b.w]),[['Stats',160,160]]);
  assert.deepEqual(p.buttons.filter(b=>b.y===399).map(b=>[b.label,b.w]),[['Profile',78],['Zoom',71],['Back',66]]);
});


test('Follow preparation uses current GPS settings and never retains the setup GPS-off hint after enabling and starting', () => {
  const h=harness(namedArea()),{p}=h;p.session=null;p.setup.gpsEnabled=false;p.openMaps();
  h.click('Follow at start: Off');assert.equal(p.setup.followCourse,true);
  assert.ok(p.texts.some(text=>text.includes('GPS off')));assert.ok(!p.areaNotice || !p.areaNotice.includes('GPS off'));
  p.backMaps();p.setup.gpsEnabled=true;p.gpsEnabled=true;
  p.session={startedAt:200,mode:'Outdoor',phase:'rest',trace:[]};p.startPreparedCourse();
  p.fix={lat:40,lon:10};p.show('gps');p.openMaps();
  assert.equal(p.mapFollowing,'approach');assert.equal(p.texts.some(text=>text.includes('GPS off')),false);
  h.click('Approach');assert.equal(p.dynamic.mapSummary.y,289);assert.equal(p.dynamic.mapCue.y,314);
  assert.doesNotMatch(p.dynamic.mapStatus.value,/GPS off/);
});

test('Follow preparation preserves real area loading and failure messages', () => {
  const h=harness(namedArea()),{p}=h;p.session=null;p.setup.gpsEnabled=false;p.openMaps();
  for(const notice of ['Loading from phone','Load failed · saved area kept']){
    p.areaNotice=notice;const label=`Follow at start: ${p.setup.followCourse?'On':'Off'}`;
    h.click(label);assert.equal(p.areaNotice,notice);
  }
});


test('pre-start Maps Routes inspect a real long guide and return to the same page without selection', () => {
  const saved = JSON.parse(JSON.stringify(area));
  saved.routes[3].pitches = Array.from({ length: 31 }, () => ({ discipline: 'rock', system: 'YDS', grade: '5.7' }));
  const h = harness(saved), { p } = h;
  p.session = null;
  p.openMaps();
  const sections = p.buttons.find(button => button.label === 'Sections');
  const routes = p.buttons.find(button => button.label === 'Routes');
  assert.deepEqual([sections.y, sections.x, sections.w], [196, 80, 155]);
  assert.deepEqual([routes.y, routes.x, routes.w], [196, 245, 155]);
  h.click('Routes'); h.click('More');
  assert.ok(p.texts.includes('Tap a route to inspect pitches'));
  assert.ok(p.texts.includes('31 pitches · YDS 5.7…'));
  const setup = JSON.stringify(p.setup);
  h.click('Route 3');
  assert.equal(p.view, 'guide');
  assert.ok(p.texts.includes('31 guide pitches'));
  assert.ok(p.texts.includes('Page 1/16 · Read only'));
  assert.equal(p.texts.includes('Read-only pitch list'), false);
  h.click('Previous');
  assert.ok(p.texts.includes('Page 16/16 · Read only'));
  h.click('Back');
  assert.equal(p.view, 'areaRoutes');
  assert.equal(p.areaRoutePage, 1);
  assert.equal(p.session, null);
  assert.equal(JSON.stringify(p.setup), setup);
  assert.deepEqual(p.chosen, []);
  h.click('Back'); h.click('Back');
  assert.equal(p.view, 'setupControls');
});

test('pre-start Routes entry is absent without routes and stale route taps cannot start preview', () => {
  const empty = harness({ ...area, routes: [] });
  empty.p.session = null; empty.p.openMaps();
  assert.equal(empty.p.buttons.some(button => button.label === 'Routes'), false);
  for (const change of ['setup', 'area', 'session', 'leave', 'page', 'removed']) {
    const h = harness(area), { p } = h;
    p.session = null; p.openMaps(); h.click('Routes');
    const old = p.buttons.find(button => button.label === 'Route 0').action;
    if (change === 'setup') p.setup = { ...p.setup };
    if (change === 'area') p.mapArea = { ...p.mapArea };
    if (change === 'session') p.session = { mode: 'Outdoor', phase: 'rest' };
    if (change === 'leave') p.show('maps');
    if (change === 'page') h.click('More');
    if (change === 'removed') p.mapArea.routes.splice(0, 1);
    const renders = p.renders;
    old();
    assert.equal(p.renders, renders, change);
    assert.deepEqual(p.chosen, [], change);
  }
});


test('area route count uses singular for one route and plural for multiple routes', () => {
  for (const count of [1, 2]) {
    const h = harness({ ...area, routes: area.routes.slice(0, count) }), { p } = h;
    p.openMaps(); h.click('Routes');
    assert.ok(p.texts.includes('1 / 1 · ' + count + (count === 1 ? ' route' : ' routes')));
  }
});


test('watch Hills maximum is shared in forward and reverse previews with compact totals and unchanged controls', () => {
  const h = harness(hillArea), { p } = h; p.openMaps(); h.click('Settings'); h.click('Hills');
  const totals = p.texts.find(value => value.startsWith('Distance '));
  assert.ok(totals.endsWith(' · Max 140 m'));
  assert.equal(p.texts.filter(value => value.includes('Max ')).length, 1);
  assert.equal(p.texts.some(value => / m m| km m/.test(value)), false);
  assert.deepEqual(p.buttons.map(button => [button.label, button.y, button.x, button.w]), [
    ['Hill alerts: On', 76, 100, 280], ['Previous', 322, 80, 155], ['Next', 322, 245, 155], ['Back', 387, 140, 200],
  ]);
  h.click('Next'); assert.ok(p.texts.includes(totals));
  h.click('Back'); h.click('Approach: Forward'); h.click('Hills');
  assert.ok(p.texts.includes(totals)); assert.ok(p.texts.includes('Gain 30 m · Loss 40 m'));
});

test('watch Hills separates empty, no elevation, lone known height, negative and flat planned totals', () => {
  for (const [approach, notice, max, gains] of [
    [[], 'No approach loaded', '—', 'Gain / loss unavailable'],
    [[[10, 40, null], [10.003, 40, null]], 'Elevation data unavailable', '—', 'Gain / loss unavailable'],
    [[[10, 40, -12], [10.003, 40, null]], 'Partial elevation data', '-12 m', 'Gain / loss unavailable'],
    [[[10, 40, -30], [10.003, 40, -20]], 'Progress stays on with GPS', '-20 m', 'Gain 10 m · Loss 0 m'],
    [[[10, 40, 0], [10.003, 40, 0]], 'Progress stays on with GPS', '0 m', 'Gain 0 m · Loss 0 m'],
  ]) {
    const h = harness({ ...area, approach }), { p } = h;
    p.openMaps(); h.click('Settings'); h.click('Hills');
    assert.ok(p.texts.includes(notice), notice); assert.ok(p.texts.includes(gains), gains);
    assert.ok(p.texts.some(value => value.startsWith('Distance ') && value.endsWith(' · Max ' + max)));
    assert.equal(p.texts.some(value => value.includes('Infinity') || value.includes('NaN')), false);
    for (const text of p.textSpecs) for (const button of p.buttons) {
      assert.ok(text.y + text.size + 14 <= button.y || button.y + 52 <= text.y, text.value + ' / ' + button.label);
    }
    const ordered = p.textSpecs.slice().sort((a, b) => a.y - b.y);
    for (let i = 1; i < ordered.length; i++) assert.ok(ordered[i - 1].y + ordered[i - 1].size + 14 <= ordered[i].y);
  }
});


test('Appearance settings are available before start and live in both modes with one verified app-local preference', () => {
  const records=new Map(), writes=[];
  let reads=0;
  const storage={getItem:key=>{if(key==='climb-map-appearance')reads++;return records.get(key);},setItem:(key,value)=>{writes.push(key);records.set(key,value);}};
  const h=harness(area,storage),p=h.p;
  p.openMaps();h.click('Settings');h.click('Appearance');
  assert.equal(reads,1);assert.deepEqual(writes,[]);assert.equal(p.view,'maps');
  assert.deepEqual(p.mapAppearance,{style:'Hybrid',light:false});
  const course={following:p.mapFollowing,cursors:JSON.stringify(p.mapCursors),session:JSON.stringify(p.session),area:p.mapArea,resets:h.calls.resets};
  h.click('Style: Hybrid');assert.equal(p.mapAppearance.style,'Landscape');
  h.click('Style: Landscape');assert.equal(p.mapAppearance.style,'Topo');
  h.click('Style: Topo');assert.equal(p.mapAppearance.style,'Hybrid');
  h.click('Color: Dark');assert.deepEqual(JSON.parse(records.get('climb-map-appearance')),{style:'Hybrid',light:true});
  assert.equal(p.mapFollowing,course.following);assert.equal(JSON.stringify(p.mapCursors),course.cursors);
  assert.equal(JSON.stringify(p.session),course.session);assert.equal(p.mapArea,course.area);assert.equal(h.calls.resets,course.resets);
  h.click('Back');assert.equal(p.mapSettings,true);assert.equal(p.mapAppearanceOpen,false);
  assert.ok(p.buttons.some(b=>b.label==='Hills'));h.click('Back');assert.equal(p.mapSettings,false);
  const readCount=reads;p.openMaps();assert.equal(reads,readCount);
  const restored=harness(area,storage);restored.p.openMaps();assert.deepEqual(restored.p.mapAppearance,{style:'Hybrid',light:true});
  for(const mode of ['Outdoor','Boulder'])for(const live of [true,false]){
    const h=harness(area),p=h.p;p.setup.mode=mode;p.session=live?{...p.session,mode,mountain:mode==='Outdoor'}:null;
    p.openMaps();h.click('Settings');h.click('Appearance');assert.ok(p.buttons.some(b=>b.label==='Style: Hybrid'));
  }
});

test('Appearance malformed or unreadable storage uses safe defaults and failed writes never apply edits', () => {
  for(const raw of ['{','null','[]','{"style":"Topo","light":false,"extra":1}','{"style":"topo","light":false}','{"style":"Hybrid","light":0}']){
    const h=harness(area);h.records.set('climb-map-appearance',raw);h.p.openMaps();h.click('Settings');h.click('Appearance');
    assert.deepEqual(h.p.mapAppearance,{style:'Hybrid',light:false});assert.ok(h.p.texts.includes('Saved appearance unavailable'));
  }
  for(const failure of ['read','throw','silent','false','readback']){
    const h=harness(area),p=h.p,get=h.storage.getItem,set=h.storage.setItem;
    if(failure==='read')h.storage.getItem=key=>{if(key==='climb-map-appearance')throw Error('Read');return get(key);};
    p.openMaps();h.click('Settings');h.click('Appearance');
    if(failure==='read'){assert.deepEqual(p.mapAppearance,{style:'Hybrid',light:false});continue;}
    h.storage.setItem=(key,value)=>{if(key==='climb-map-appearance'){if(failure==='throw')throw Error('Full');if(failure==='false')return false;if(failure==='silent')return;}return set(key,value);};
    if(failure==='readback')h.storage.getItem=key=>{if(key==='climb-map-appearance')throw Error('Readback');return get(key);};
    h.click('Style: Hybrid');assert.equal(p.mapAppearance.style,'Hybrid');assert.ok(p.texts.includes('Appearance not saved · retry'));
    h.storage.setItem=set;h.storage.getItem=get;h.click('Style: Hybrid');assert.equal(p.mapAppearance.style,'Landscape');
  }
});

test('native button and owner guards reject stale Appearance edits and lifecycle cancellation returns to Settings', () => {
  for(const change of ['render','back','cancel','exit','blur','dead','session','setup','mode']){
    const h=harness(area),p=h.p;p.openMaps();h.click('Settings');h.click('Appearance');
    const old=p.buttons.find(b=>b.label==='Style: Hybrid').action;
    if(change==='render')p.render();if(change==='back')p.backMaps();if(change==='cancel')p.cancelAreaLoad();
    if(change==='exit')p.show('gps');if(change==='blur')p.focusLost=true;if(change==='dead')p.alive=false;
    if(change==='session')p.session={...p.session,startedAt:2};if(change==='setup')p.setup={...p.setup};if(change==='mode')p.session.mode='Boulder';
    old();assert.equal(p.mapAppearance.style,'Hybrid',change);assert.equal(h.records.has('climb-map-appearance'),false,change);
    if(change==='cancel'){p.render();assert.ok(p.buttons.some(b=>b.label==='Appearance'));}
  }
});

test('light flat maps use a shadowless fill before canvas and pass appearance plus centered zoom without changing viewport shape', () => {
  const h=harness(area),p=h.p;p.openMaps();h.click('Settings');h.click('Appearance');h.click('Color: Dark');
  h.click('Back');h.click('Back');h.click('Approach');
  const canvas=p.dynamic.mapCanvas;
  assert.deepEqual(p.widgets.filter(w=>w.type==='fill').map(w=>w.props),[{x:76,y:68,w:328,h:206,color:0xf1f5ed}]);
  assert.ok(p.widgets.findIndex(w=>w.type==='fill')<p.widgets.indexOf(canvas));
  let args=h.calls.draws.at(-1);assert.equal(args[4],p.mapAppearance);assert.equal(args[3].centerLive,false);
  const navigationCount=h.calls.navigation,draws=h.calls.draws.length;p.mapAppearance={style:'Topo',light:true};p.updateMap();
  assert.equal(h.calls.draws.length,draws+1);assert.equal(h.calls.navigation,navigationCount);
  p.zoomMap(1);args=h.calls.draws.at(-1);assert.equal(args[3].centerLive,true);
  assert.deepEqual(Object.keys(p.mapViewport),['zoom','panX','panY']);
  h.click('Profile');assert.equal(p.widgets.some(w=>w.type==='fill'),false);
  assert.equal(h.calls.draws.at(-1)[2],true);
});

test('Appearance captions keep OSM credit while hiding unavailable style layers and light empty text uses dark ink', () => {
  const pack={...area,routes:[],approach:[],lines:[],osm:true,places:[{kind:'Crag',name:'Crag',point:{lat:40,lon:10}}]};
  const h=harness(pack),p=h.p;p.session.trace=[];p.openMaps();
  p.mapArea=pack;p.mapAppearance={style:'Topo',light:true};h.click('Track');
  assert.doesNotMatch(p.dynamic.mapCue.value,/places/i);assert.doesNotMatch(p.dynamic.mapStatus.value,/places/i);
  assert.equal(p.dynamic.mapEmpty.value,'No offline layers for this style');assert.equal(p.dynamic.mapEmpty.visible,true);
  assert.equal(p.textSpecs.find(s=>s.key==='mapEmpty').color,0x25352d);
  assert.match(p.dynamic.mapTopo.value,/© OpenStreetMap · ODbL/);
  const terrain=harness({...area,osm:true,contours:[{elevation:10,points:[[10,40],[10.001,40]]}]}),q=terrain.p;
  q.openMaps();q.mapAppearance={style:'Landscape',light:false};terrain.click('Approach');
  assert.doesNotMatch(q.dynamic.mapTopo.value,/Topo|10.*m.*10/);assert.match(q.dynamic.mapTopo.value,/© OpenStreetMap · ODbL/);
  terrain.click('Profile');assert.equal(q.dynamic.mapTopo.value,'© OpenStreetMap · ODbL');
});

test('directional zoom clamps and resets pan only on change, touch wraps and Back recenters only flat maps', () => {
  const h=harness(area),p=h.p;p.openMaps();h.click('Approach');
  p.zoomMap(-1);assert.deepEqual(p.mapViewport,{zoom:1,panX:0,panY:0});
  for(let i=0;i<10;i++)p.zoomMap(1);assert.equal(p.mapViewport.zoom,32);
  h.calls.pans.at(-1)(20,10);const panned={...p.mapViewport};p.zoomMap(1);assert.deepEqual(p.mapViewport,panned);
  const following=p.mapFollowing,resets=h.calls.resets;
  p.backMaps();assert.equal(p.view,'map');assert.deepEqual(p.mapViewport,{zoom:32,panX:0,panY:0});assert.equal(p.mapFollowing,following);assert.equal(h.calls.resets,resets);
  p.backMaps();assert.equal(p.view,'maps');
  h.click('Approach');p.zoomMap(1);h.calls.pans.at(-1)(20,10);h.click('Profile');p.backMaps();assert.equal(p.view,'maps');
  h.click('Approach');for(let i=0;i<6;i++)h.click('Zoom');assert.equal(p.mapViewport.zoom,1);
});

test('active Stats is available once on every map/profile including Track and Return with bounded two-row controls', () => {
  for(const mode of ['approach','track','return'])for(const profile of [false,true])for(const deviceMode of ['Outdoor','Boulder']){
    const h=harness(area),p=h.p;p.session.mode=deviceMode;p.openMaps();p.openMap(mode,profile);
    const data=p.buttons.filter(b=>b.label==='Stats');assert.equal(data.length,1);
    assert.ok(new Set(p.buttons.map(b=>b.y)).size<=2);
    const clamp=b=>{const vertical=Math.max(Math.abs(b.y-240),Math.abs(b.y+52-240));const half=Math.sqrt(240*240-vertical*vertical)-3;const x=Math.max(b.x,Math.ceil(240-half));return {...b,x,w:Math.min(b.w,Math.floor(240+half)-x)};};
    const controls=p.buttons.map(clamp);
    for(const button of controls){assert.ok(button.w>0);assert.ok(button.label.length*button.size*.54<=button.w,button.label);}
    for(let i=0;i<controls.length;i++)for(const b of controls.slice(i+1)){const a=controls[i];assert.ok(a.y+52<=b.y||b.y+52<=a.y||a.x+a.w<=b.x||b.x+b.w<=a.x);}
    h.click('Stats');assert.equal(p.dataOpened,'map');assert.equal(p.view,'data');
  }
  const h=harness(area),p=h.p;p.session=null;p.openMaps();h.click('Approach');assert.equal(p.buttons.some(b=>b.label==='Stats'),false);
  p.session={startedAt:2,mode:'Outdoor',phase:'paused',trace:[]};p.openMaps();h.click('Track');assert.equal(p.buttons.some(b=>b.label==='Stats'),false);
});


test('Appearance explains missing offline area and Stats cannot open after the session pauses', () => {
  const h=harness(),p=h.p;p.openMaps();h.click('Settings');h.click('Appearance');
  assert.ok(p.texts.includes('No offline area saved'));
  h.click('Back');h.click('Back');h.click('Track');
  const old=p.buttons.find(button=>button.label==='Stats').action;
  p.session.phase='paused';old();assert.equal(p.dataOpened,undefined);assert.equal(p.view,'map');
  p.render();assert.equal(p.buttons.some(button=>button.label==='Stats'),false);
});

test('saved daylight preview uses the route book origin, no GPS, and returns to Settings', t => {
  const now = Date.UTC(2026, 5, 21, 10);
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['Outdoor', 'Boulder']) {
    const h = harness(hillArea), { p } = h;
    p.session = null; p.setup = {mode, gpsEnabled: false};
    p.liveFix = () => assert.fail('preview must use the saved location');
    p.openMaps(); h.click('Settings'); h.click('Daylight');
    assert.ok(p.texts.includes('Map · Offline crag'));
    assert.ok(p.texts.includes(daylight(area.routes[0].point, now).sunNext));
    p.mapTarget = { name: 'Far', point: {lat:40, lon:-105} };
    h.click('Refresh'); assert.ok(p.texts.includes('Target · Far'));
    assert.ok(p.texts.includes('Sunrise in 1h 32m'));
    p.mapTarget = null; p.mapArea.routes = [];
    h.click('Refresh'); assert.ok(p.texts.includes('Approach · Offline crag'));
    p.backMaps(); assert.ok(p.texts.includes('MAP SETTINGS'));
    p.mapArea = null; h.click('Daylight');
    assert.ok(p.texts.includes('Set a target or load a map'));
    h.click('Back'); assert.ok(p.texts.includes('MAP SETTINGS'));
  }
});
