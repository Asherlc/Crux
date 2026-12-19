import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validFix, rangeTo } from '../common/outdoor.js';
import { formatDistance } from '../common/navigation.js';

const source = readFileSync(new URL('../common/compass-view.js', import.meta.url), 'utf8');
function harness(config = {}) {
  const state={status:true,angle:90,...config},sensors=[];
  class Compass {
    constructor() {if(state.constructError)throw Error('Unsupported');this.starts=0;this.stops=0;this.statusReads=0;this.angleReads=0;sensors.push(this);}
    start() {this.starts++;if(state.startError)throw Error('Denied');}
    stop() {this.stops++;if(state.stopError)throw Error('Stop failed');}
    getStatus() {this.statusReads++;if(state.statusError)throw Error('No sensor');return state.status;}
    getDirectionAngle() {this.angleReads++;if(state.angleError)throw Error('No angle');return state.angle;}
    onChange() {throw Error('No listeners allowed');}
  }
  const ui={widget:{CANVAS:config.noCanvasConstant?undefined:'canvas'},prop:{TEXT:'text',VISIBLE:'visible'}};
  const views=new Function('Compass','ui','validFix','rangeTo','formatDistance','setInterval','setTimeout',
    source.replace(/^import .*;\n/gm,'').replace('export const compassViews','const compassViews')+'\nreturn compassViews;')(
      Compass,ui,validFix,rangeTo,formatDistance,() => {throw Error('No timers');},() => {throw Error('No timers');});
  const p=Object.assign({},views,{alive:true,view:'compass',focusLost:false,gpsEnabled:true,fix:{lat:40,lon:9.999},fixReads:0,
    session:{startedAt:1,finishedAt:null,mode:'Outdoor',phase:'rest',gps:{start:{lat:40,lon:10},pins:[{lat:40.001,lon:10},{lat:40,lon:10.001}]}},
    dynamic:{},widgets:[],texts:[],buttons:[],canvases:[],
    text(value,y,size=26,color,key) {const t={value,y,size,color,updates:0,setProperty(prop,v) {assert.equal(prop,'text');this.value=v;this.updates++;}};this.texts.push(t);if(key)this.dynamic[key]=t;},
    button(label,y,action,primary=false,x=78,w=324) {this.buttons.push({label,y,action,x,w});},
    add(type,props) {
      assert.equal(type,'canvas');if(state.canvasError)throw Error('No canvas');
      const c={props,clears:0,lines:[],texts:[],visible:true,
        setProperty(prop,v) {assert.equal(prop,'visible');this.visible=v;},
        clear(rect) {if(state.drawError)throw Error('No drawing');assert.deepEqual(rect,{x:0,y:0,w:240,h:188});this.clears++;this.lines=[];this.texts=[];},
        setPaint(paint) {this.paint=paint;},
        drawLine(line) {
          for(const [k,n] of Object.entries(line))assert.ok(Number.isFinite(n) && n>=0 && n<(k.startsWith('x')?240:188),k+': '+n);
          assert.ok(Number.isFinite(this.paint.color));assert.ok(this.paint.line_width>0);this.lines.push({...line,...this.paint});
        },
        drawText(text) {assert.ok(text.x>=0 && text.y>=0 && text.x<240 && text.y+text.text_size<=188);this.texts.push(text);}
      };
      this.canvases.push(c);this.widgets.push(c);return c;
    },
    liveFix() {this.fixReads++;return this.fix;},
    render() {this.dynamic={};this.widgets=[];this.texts=[];this.buttons=[];if(this.view==='compass')this.compassView();},
    show(v) {this.view=v;this.render();}
  });
  return {p,state,sensors,click(label) {const b=p.buttons.find(b => b.label===label);assert.ok(b,label);return b.action();}};
}
const needle = p => p.dynamic.compassCanvas && p.dynamic.compassCanvas.lines.find(l => l.color===0xc5fa45 && l.line_width===4);

test('sensor starts once, only tick polls, calibration has no needle and recovers with a fresh heading', () => {
  const h=harness({status:false}),{p,state,sensors}=h;p.render();
  assert.equal(sensors.length,1);assert.equal(sensors[0].starts,1);assert.equal(sensors[0].statusReads,0);
  assert.equal(p.dynamic.compassHeading.value,'Waiting for compass');assert.equal(needle(p),undefined);
  const canvas=p.dynamic.compassCanvas;p.updateCompass();
  assert.equal(p.dynamic.compassHeading.value,'Calibrate compass');assert.equal(sensors[0].angleReads,0);assert.equal(canvas.clears,1);
  assert.deepEqual(canvas.texts.map(t => t.text),['N','E','S','W']);
  state.status=true;p.updateCompass();assert.equal(p.dynamic.compassHeading.value,'90° E');assert.ok(needle(p).x2>120);assert.equal(needle(p).y2,94);
  const clears=canvas.clears;p.updateCompass();assert.equal(canvas.clears,clears);assert.equal(sensors[0].angleReads,2);assert.equal(sensors[0].starts,1);
  state.status=false;p.updateCompass();assert.equal(p.compassHeading,null);assert.equal(needle(p),undefined);assert.equal(canvas.clears,clears+1);
});

test('all valid compass angles draw clockwise in bounds including zero and 360', () => {
  const {p,state}=harness();p.render();
  for(const [angle,label] of [[0,'0° N'],[45,'45° NE'],[90,'90° E'],[180,'180° S'],[270,'270° W'],[360,'0° N']]) {
    state.angle=angle;p.updateCompass();assert.equal(p.dynamic.compassHeading.value,label);
    const n=needle(p);assert.ok(n);if(angle===180)assert.ok(n.y2>94);if(angle===270)assert.ok(n.x2<120);
  }
});

test('invalid numeric/string readings and strict uncalibrated status never retain old headings', () => {
  const {p,state,sensors}=harness();p.render();
  for(const angle of ['INVALID',null,undefined,'90',NaN,Infinity,-1,361]) {
    state.angle=90;p.updateCompass();assert.equal(p.compassHeading,90);
    state.angle=angle;p.updateCompass();assert.equal(p.compassHeading,null);assert.equal(needle(p),undefined);
    assert.equal(p.dynamic.compassHeading.value,angle==='INVALID'?'Calibrate compass':'Heading unavailable');
  }
  const reads=sensors[0].angleReads;state.status=1;state.angle=90;p.updateCompass();assert.equal(sensors[0].angleReads,reads);assert.equal(p.compassHeading,null);
});

test('constructor/start/read failures degrade softly and each created sensor stops at most once', () => {
  for(const field of ['constructError','startError','statusError','angleError']) {
    const {p,sensors}=harness({[field]:true});p.render();p.updateCompass();p.updateCompass();
    assert.equal(p.dynamic.compassHeading.value,'Compass unavailable');assert.match(p.dynamic.compassRange.value,/90° true/);
    assert.equal(needle(p),undefined);p.closeCompass();p.closeCompass();
    assert.equal(sensors.length,field==='constructError'?0:1);
    if(sensors.length)assert.equal(sensors[0].stops,1);
  }
  const {p,sensors}=harness({stopError:true});p.render();p.closeCompass();p.closeCompass();assert.equal(sensors[0].stops,1);
});

test('GPS target bearing and distances remain available independently of sensor calibration or hardware', () => {
  const {p,state}=harness({status:false});const saved=JSON.stringify(p.session);p.render();p.updateCompass();
  assert.match(p.dynamic.compassRange.value,/Trailhead · 85 m · 90° true/);
  state.status=true;state.angle=270;p.updateCompass();assert.equal(p.dynamic.compassHeading.value,'270° W');assert.match(p.dynamic.compassRange.value,/90° true/);
  p.fix={lat:40,lon:-120};p.updateCompass();assert.match(p.dynamic.compassRange.value,/km/);
  assert.equal(p.gpsEnabled,true);assert.equal(JSON.stringify(p.session),saved);
});

test('touch cycles trailhead and valid saved pins without polling sensor, preserving original pin numbers', () => {
  const h=harness(),{p,sensors}=h;p.session.gps.pins=[null,{lat:40.001,lon:10}];p.render();
  h.click('Next target');assert.match(p.dynamic.compassRange.value,/^Pin 2/);assert.equal(sensors[0].angleReads,0);
  h.click('Next target');assert.match(p.dynamic.compassRange.value,/^Trailhead/);
  p.compassTargetIndex=99;p.updateCompass();assert.equal(p.compassTargetIndex,0);
  p.session={...p.session,startedAt:2};p.compassTargetIndex=1;p.updateCompass();assert.equal(p.compassTargetIndex,0);
});

test('Next target is absent without valid saved pins and Back always remains reachable', () => {
  for(const gps of [undefined,{}, {start:{lat:40,lon:10}}, {pins:[null,{lat:0,lon:0}]}]) {
    const h=harness(),{p}=h;p.session.gps=gps;p.render();
    assert.equal(p.buttons.some(b => b.label==='Next target'),false);assert.ok(p.buttons.some(b => b.label==='Back'));
    h.click('Back');assert.equal(p.view,'menu');
  }
});

test('missing GPS, missing target and arrival have explicit labels with no invented bearing', () => {
  const {p}=harness();p.gpsEnabled=false;p.fix=null;p.render();p.updateCompass();assert.equal(p.dynamic.compassRange.value,'Trailhead · GPS off');assert.equal(p.compassHeading,90);
  p.gpsEnabled=true;p.updateCompass();assert.equal(p.dynamic.compassRange.value,'Trailhead · no fresh GPS');
  p.fix={lat:40,lon:10};p.updateCompass();assert.equal(p.dynamic.compassRange.value,'At Trailhead · 0 m');assert.doesNotMatch(p.dynamic.compassRange.value,/°/);
  p.session.gps.start=null;p.updateCompass();assert.equal(p.dynamic.compassRange.value,'Trailhead not saved');
});

test('close on leaving, pause or destruction stops once and returning starts with no stale needle', () => {
  for(const action of ['back','pause','view','destroy','focus']) {
    const h=harness(),{p,sensors}=h;p.render();p.updateCompass();assert.equal(p.compassHeading,90);
    if(action==='back')h.click('Back');
    if(action==='pause')p.session.phase='paused';
    if(action==='view')p.view='menu';
    if(action==='destroy')p.alive=false;
    if(action==='focus')p.focusLost=true;
    p.closeCompass();p.updateCompass();p.closeCompass();assert.equal(sensors[0].stops,1);assert.equal(p.compassHeading,null);
    p.alive=true;p.focusLost=false;p.session.phase='rest';p.view='compass';p.render();
    assert.equal(sensors.length,2);assert.equal(sensors[1].starts,1);assert.equal(sensors[1].angleReads,0);
    assert.equal(p.dynamic.compassHeading.value,'Waiting for compass');assert.equal(needle(p),undefined);
    p.updateCompass();assert.equal(p.dynamic.compassHeading.value,'90° E');p.closeCompass();assert.equal(sensors[1].stops,1);
  }
});

test('paused/finished/no-session screens never create a sensor and can resume fresh on tick', () => {
  for(const session of [null,{phase:'paused'}, {phase:'finished'}, {phase:'rest',finishedAt:100}]) {
    const {p,sensors}=harness();p.session=session;p.render();p.updateCompass();assert.equal(sensors.length,0);assert.equal(p.compassHeading,null);
    assert.ok(p.buttons.some(b => b.label==='Back'));assert.doesNotMatch(p.dynamic.compassHeading.value,/\d+°/);
  }
  const {p,sensors}=harness();p.session.phase='paused';p.render();p.session.phase='rest';p.updateCompass();assert.equal(sensors.length,1);assert.equal(p.compassHeading,90);
});

test('canvas absence, allocation failure and drawing failure leave live heading, GPS and Back usable', () => {
  for(const config of [{noCanvasConstant:true},{canvasError:true},{drawError:true}]) {
    const h=harness(config),{p}=h;p.render();p.updateCompass();
    assert.equal(p.dynamic.compassCanvas,null);assert.equal(p.dynamic.compassHeading.value,'90° E');assert.match(p.dynamic.compassRange.value,/true/);
    h.click('Back');assert.equal(p.view,'menu');assert.equal(h.sensors[0].stops,1);
  }
  const {p,state}=harness();p.render();p.updateCompass();const c=p.dynamic.compassCanvas;
  state.drawError=true;state.angle='INVALID';p.updateCompass();assert.equal(c.visible,false);assert.equal(p.dynamic.compassHeading.value,'Calibrate compass');
});

test('round 480 layout fits and no text/button/canvas overlap exists', () => {
  const {p}=harness();p.render();p.updateCompass();const canvas=p.dynamic.compassCanvas;
  const rects=p.texts.map(t => ({x:76,y:t.y,w:328,h:t.size+14})).concat(p.buttons.map(b => ({x:b.x,y:b.y,w:b.w,h:52})),[canvas.props]);
  rects.forEach((a,i) => {
    assert.ok(a.x>=0 && a.y>=0 && a.x+a.w<=480 && a.y+a.h<=480);
    rects.slice(i+1).forEach(b => assert.ok(a.x+a.w<=b.x || b.x+b.w<=a.x || a.y+a.h<=b.y || b.y+b.h<=a.y));
  });
  assert.equal(p.buttons.find(b => b.label==='Back').x,140);
});

test('Indoor shows only watch heading and a raised Back, even with old saved GPS metadata', () => {
  const {p}=harness();p.session.mode='Indoor';p.render();p.updateCompass();
  assert.equal(p.dynamic.compassRange.value,'Watch heading');assert.equal(p.fixReads,0);
  assert.equal(p.buttons.some(b => b.label==='Next target'),false);assert.ok(p.buttons.find(b => b.label==='Back').y<400);
  p.session.phase='paused';p.closeCompass();assert.equal(p.dynamic.compassRange.value,'');
  for(const n of p.texts)assert.doesNotMatch(n.value,/Trailhead|GPS|target/i);
});

test('Outdoor and Boulder distinguish disabled GPS from missing/expired fixes without retaining range', () => {
  for(const mode of ['Outdoor','Boulder']) {
    const {p}=harness();p.session.mode=mode;p.gpsEnabled=true;
    let age=0;p.liveFix=() => age<=15000?{lat:40,lon:9.999}:null;
    p.render();p.updateCompass();assert.match(p.dynamic.compassRange.value,/90° true/);
    age=15001;p.updateCompass();assert.equal(p.dynamic.compassRange.value,'Trailhead · no fresh GPS');assert.equal(p.compassHeading,90);
    p.gpsEnabled=false;p.updateCompass();assert.equal(p.dynamic.compassRange.value,'Trailhead · GPS off');
    p.session.gps.start=null;p.updateCompass();assert.equal(p.dynamic.compassRange.value,'GPS off · no saved trailhead');
    p.session.gps.pins=[];p.render();assert.ok(p.buttons.find(b => b.label==='Back').y<400);
  }
});

test('GPS accessor failures cannot prevent fresh compass heading or Back', () => {
  const h=harness(),{p}=h;p.gpsEnabled=true;p.liveFix=() => {throw Error('No GPS sensor');};
  p.render();p.updateCompass();assert.equal(p.dynamic.compassHeading.value,'90° E');assert.equal(p.dynamic.compassRange.value,'Trailhead · no fresh GPS');
  h.click('Back');assert.equal(p.view,'menu');assert.equal(h.sensors[0].stops,1);
});

test('new temporary target is first and trailhead/pins remain cyclable without changing recorded GPS', () => {
  for(const mode of ['Outdoor','Boulder']) {
    const h=harness(),{p}=h;p.session.mode=mode;
    p.mapTarget={kind:'Water',name:'Spring',point:{lat:40,lon:10}};
    const saved=JSON.stringify(p.session);p.render();p.updateCompass();
    assert.equal(p.dynamic.compassRange.value,'Spring · 85 m · 90° true');
    h.click('Next target');assert.match(p.dynamic.compassRange.value,/^Trailhead/);
    h.click('Next target');assert.match(p.dynamic.compassRange.value,/^Pin 1/);
    h.click('Next target');assert.match(p.dynamic.compassRange.value,/^Pin 2/);
    h.click('Next target');assert.match(p.dynamic.compassRange.value,/^Spring/);
    h.click('Next target');
    const same={...p.mapTarget,point:{...p.mapTarget.point}};
    Object.defineProperty(same,'toJSON',{value:()=>assert.fail('Do not serialize temporary targets on ticks')});
    p.mapTarget=same;p.updateCompass();assert.equal(p.compassTargetIndex,0);assert.match(p.dynamic.compassRange.value,/^Spring/);
    p.mapTarget={kind:'Camp',name:'Camp',point:{lat:40.001,lon:10}};p.updateCompass();
    assert.equal(p.compassTargetIndex,0);assert.match(p.dynamic.compassRange.value,/^Camp/);
    assert.equal(JSON.stringify(p.session),saved);
  }
});

test('temporary reference loses stale ranges on missing/disabled GPS and clearing it restores trailhead', () => {
  const h=harness(),{p}=h;
  p.mapTarget={kind:'Peak',name:'Peak',point:{lat:40,lon:10}};
  p.render();p.updateCompass();assert.match(p.dynamic.compassRange.value,/90° true/);
  p.fix=null;p.updateCompass();assert.equal(p.dynamic.compassRange.value,'Peak · no fresh GPS');
  p.gpsEnabled=false;p.fix={lat:40,lon:9.999};const reads=p.fixReads;
  p.updateCompass();assert.equal(p.dynamic.compassRange.value,'Peak · GPS off');assert.equal(p.fixReads,reads);
  p.gpsEnabled=true;p.fix={...p.mapTarget.point};p.updateCompass();
  assert.equal(p.dynamic.compassRange.value,'At Peak · 0 m');assert.doesNotMatch(p.dynamic.compassRange.value,/°/);
  p.mapTarget=null;p.updateCompass();assert.match(p.dynamic.compassRange.value,/^At Trailhead/);assert.equal(p.compassTargetIndex,0);
  p.mapTarget={kind:'Water',name:'Invalid fix',point:{lat:0,lon:0}};p.updateCompass();assert.match(p.dynamic.compassRange.value,/Trailhead/);
});

test('temporary names fit without splitting emoji and pause keeps the target but clears live readings', () => {
  const h=harness(),{p}=h;
  p.mapTarget={kind:'View',name:'abcdefghijkl🧗qrstuvwxyz',point:{lat:40,lon:10}};
  const target=JSON.stringify(p.mapTarget);p.render();p.updateCompass();
  assert.match(p.dynamic.compassRange.value,/^abcdefghijkl🧗… ·/);
  p.session.phase='paused';p.updateCompass();assert.equal(p.dynamic.compassRange.value,'');
  assert.equal(JSON.stringify(p.mapTarget),target);
  p.session.phase='rest';p.render();assert.match(p.dynamic.compassRange.value,/^abcdefghijkl🧗… ·/);
  p.session.mode='Indoor';p.render();p.updateCompass();assert.equal(p.dynamic.compassRange.value,'Watch heading');
  assert.equal(p.buttons.some(b=>b.label==='Next target'),false);
});
