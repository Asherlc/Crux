import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { guideViews } from '../common/guide-view.js';
import { validateArea } from '../common/areas.js';
import { usableProblem } from '../common/watch-gps.js';

const source = readFileSync(new URL('../common/sector-view.js', import.meta.url), 'utf8');
const area = (name='Crag', count=3) => ({ name, source:'Offline test', approach:[], lines:[], routes:Array.from({length:count},(_,i) => ({name:'Route '+i,point:{lat:40,lon:10+i/1000},pitches:[{discipline:'rock',system:'YDS',grade:'5.9'}]})) });
function harness(saved=[], origin='setup') {
  const records=new Map(saved.map(a => [a.name,validateArea(a)])), calls=[], writes=[], removed=[];
  const api={
    listSectors:() => [...records.values()].map(a => ({name:a.name,count:a.routes.length})),
    readSector:name => records.get(name) || null,
    saveSector(value) {const a=validateArea(value);if(!records.has(a.name) && records.size>=24) throw Error('Full');records.set(a.name,a);writes.push(a.name);},
    deleteSector(name) {records.delete(name);removed.push(name);},
    clearSectors() {records.clear();removed.push('*');}
  };
  const views=new Function('listSectors','saveSector','readSector','deleteSector','clearSectors','usableProblem',
    source.replace(/^import .*;\n/gm,'').replace('export const sectorViews','const sectorViews')+'\nreturn sectorViews;')(
      (...args) => api.listSectors(...args), (...args) => api.saveSector(...args), (...args) => api.readSector(...args), (...args) => api.deleteSector(...args), (...args) => api.clearSectors(...args), usableProblem);
  const p=Object.assign({},views,guideViews,{alive:true,view:origin,session:null,setup:{mode:'Outdoor'},buttons:[],texts:[],chosen:[],renders:0,
    text(value,y,size=26) {this.texts.push({value,y,size});},
    button(label,y,action,primary=false,x=78,w=324,size=24) {this.buttons.push({label,y,action,x,w,size});},
    render() {this.renders++;this.buttons=[];this.texts=[];if(this.view==='sectors')this.sectorsView();if(this.view==='guide')this.guideView();},
    show(v) {this.view=v;this.render();},
    chooseRoute(...args) {this.chosen.push(args);},
    openBook(...args) {this.bookCalls=(this.bookCalls||[]).concat([args]);},
    request:async (data,options) => {calls.push(data);assert.equal(options.timeout,15000);return data.method==='climbSectors'?{sectors:[{name:'Phone',count:3}]}:{area:area(data.name)};}
  });
  return {p,api,records,calls,writes,removed,click(label) {const b=p.buttons.find(b => b.label===label);assert.ok(b,label);return b.action();},values:() => p.texts.map(t => t.value)};
}
async function phone(h) {h.p.openSectors();await h.click('Phone list');}
async function single(h,name='Phone') {await phone(h);h.click(name+' · 3');h.click('Download');return h.click('Download');}

function noOverlap(p) {
  assert.ok(p.buttons.every(b => b.x>=0 && b.x+b.w<=480 && b.y>=0 && b.y+52<=480));
  p.texts.forEach((a,i) => {
    p.texts.slice(i+1).forEach(b => assert.ok(a.y+a.size+14<=b.y || b.y+b.size+14<=a.y, 'Overlapping text'));
    p.buttons.forEach(b => assert.ok(a.y+a.size+14<=b.y || b.y+52<=a.y, 'Text overlaps button'));
  });
  p.buttons.forEach((a,i) => p.buttons.slice(i+1).forEach(b => {
    assert.ok(a.x+a.w<=b.x || b.x+b.w<=a.x || a.y+52<=b.y || b.y+52<=a.y, 'Overlapping buttons');
  }));
}

test('offline browsing before a session uses no network, pages all sectors/routes and returns to setup', () => {
  const h=harness(Array.from({length:24},(_,i) => area('Sector '+i,30))),{p}=h;p.openSectors();
  assert.equal(p.view,'sectors');assert.equal(h.calls.length,0);assert.ok(h.values().includes('24 sectors · 720 routes offline'));
  for(let i=0;i<7;i++) h.click('More');h.click('Sector 21 · 30');h.click('Browse routes');
  for(let i=0;i<10;i++) {assert.ok(p.buttons.some(b => b.label==='Route '+i*3));noOverlap(p);h.click('More');}
  h.click('Route 0');assert.equal(p.chosen.length,0);assert.equal(p.view,'guide');p.backGuide();
  p.backSectors();assert.ok(p.buttons.some(b => b.label==='Delete sector'));
  p.backSectors();assert.ok(p.buttons.some(b => b.label==='Sector 21 · 30'));
  p.backSectors();assert.equal(p.view,'setup');assert.equal(h.calls.length,0);
});

test('Route book is centered when alone, shares the offline More row, and never replaces phone controls', async () => {
  for (const size of [0, 1, 4]) {
    const h = harness(Array.from({ length: size }, (_, i) => area('Sector ' + i)));
    const { p } = h;
    p.openSectors();
    if (size === 0) assert.ok(h.values().includes('Save routes in phone Areas'));
    const book = p.buttons.find(b => b.label === 'Route book');
    assert.ok(book);
    assert.equal(book.y, 345);
    assert.deepEqual([book.x, book.w], size > 3 ? [245, 155] : [140, 200]);
    noOverlap(p);
    if (size > 3) assert.deepEqual(p.buttons.filter(b => b.y === 345).map(b => [b.label, b.x, b.w]),
      [['More', 80, 155], ['Route book', 245, 155]]);
    h.click('Route book');
    assert.deepEqual(p.bookCalls, [[]]);
    await h.click('Phone list');
    assert.equal(p.buttons.some(b => b.label === 'Route book'), false);
  }
});

test('stale Route book entries reject changed setup, session, phase and current attempt', () => {
  for (const change of ['setup', 'session', 'phase', 'current']) {
    const { p } = harness([area()], 'gps');
    p.session = { mode: 'Outdoor', phase: 'rest', current: null };
    p.openSectors();
    const action = p.buttons.find(b => b.label === 'Route book').action;
    if (change === 'setup') p.setup = { ...p.setup };
    if (change === 'session') p.session = { ...p.session };
    if (change === 'phase') p.session.phase = 'climb';
    if (change === 'current') p.session.current = {};
    action();
    assert.equal(p.bookCalls, undefined, change);
  }
});

test('manual choice requires GPS origin and current Outdoor rest, with no GPS call', () => {
  const h=harness([area()], 'gps'),{p}=h;p.session={mode:'Outdoor',phase:'rest'};p.openSectors();h.click('Crag · 3');h.click('Browse routes');
  h.click('Route 0');assert.equal(p.chosen.length,1);assert.equal(p.chosen[0][1],true);
  for(const session of [null,{mode:'Outdoor',phase:'climb'}]) {
    p.session=session;h.click('Route 1');assert.equal(p.chosen.length,1);
  }
  p.backSectors();p.backSectors();p.backSectors();assert.equal(p.view,'gps');
  const setup=harness([area()]);setup.p.session={mode:'Outdoor',phase:'rest'};setup.p.openSectors();setup.click('Crag · 3');setup.click('Browse routes');setup.click('Route 0');assert.equal(setup.p.chosen.length,0);
});

test('Boulder saved sectors show only valid single pitch problems and select at rest without GPS', () => {
  const pack = area('Boulders', 4);
  pack.routes[0].pitches = [{ discipline: 'boulder', system: 'V', grade: 'V4' }];
  pack.routes[1].pitches = [{ discipline: 'boulder', system: 'Font', grade: '7A' }];
  pack.routes[2].pitches = [{ discipline: 'boulder', system: 'V', grade: 'V3' }, { discipline: 'boulder', system: 'V', grade: 'V4' }];
  pack.routes[3].pitches = [{ discipline: 'boulder', system: 'V', grade: 'V99' }];
  const h = harness([area('Boulders', 4)], 'gps'), { p } = h;
  h.records.set('Boulders', pack);
  p.session = { mode: 'Boulder', phase: 'rest' };
  p.openSectors(); h.click('Boulders · 4'); h.click('Browse problems');
  assert.deepEqual(p.buttons.filter(b => b.y === 137 || b.y === 217).map(b => b.label), ['Route 0', 'Route 1']);
  h.click('Route 0');
  assert.deepEqual(p.chosen[0], [pack.routes[0], true]);
});

test('sector route browsing hides legacy nonrock and mixed routes while keeping saved pack data intact', () => {
  const pack = area('Legacy', 4);
  const rock = pack.routes[0];
  pack.routes[1].pitches = [{ discipline: 'ice', system: 'Ice', grade: 'WI3' }];
  pack.routes[2].pitches.push({ discipline: 'ice', system: 'Ice', grade: 'WI3' });
  pack.routes[3].pitches = [{ discipline: 'boulder', system: 'V', grade: 'V3' }];
  const h = harness([pack]), { p, records } = h;
  p.session = { mode: 'Outdoor', phase: 'rest' };
  p.openSectors(); h.click('Legacy · 4'); h.click('Browse routes');
  assert.deepEqual(p.buttons.filter(b => b.y === 137).map(b => b.label), ['Route 0']);
  assert.equal(p.rockRoutes(p.sectorArea.routes)[0], p.sectorArea.routes[0]);
  assert.equal(records.get('Legacy').routes.length, 4);
  assert.ok(!p.buttons.some(button => button.label === 'Route 3'));
  assert.equal(records.get('Legacy').routes[1].pitches[0].discipline, 'ice');
  assert.equal(records.get('Legacy').routes[2].pitches.length, 2);
  assert.ok(p.texts.some(item => item.value.startsWith('1/1 · 1 route')));
});

test('single download requires confirmation, checks replacement and preserves unrelated copies', async () => {
  const h=harness([area('Keep'),area('Phone',1)]);await phone(h);
  assert.deepEqual(h.calls,[{method:'climbSectors'}]);h.click('Phone · 3');h.click('Download');
  assert.ok(h.values().includes('1 selected · 1 replacement'));assert.equal(h.writes.length,0);noOverlap(h.p);
  await h.click('Download');assert.equal(h.records.get('Phone').routes.length,3);assert.ok(h.records.has('Keep'));
  assert.deepEqual(h.writes,['Phone']);assert.equal(h.p.sectorNotice,'Saved 1 sector of 1');assert.equal(h.removed.length,0);
});

test('get all downloads sequentially, reports partial results and stops at the first failure', async () => {
  const h=harness([area('Keep')]),{p}=h;const pending=[];
  p.openSectors();p.request=async () => ({sectors:['A','B','C'].map(name => ({name,count:3}))});await h.click('Phone list');
  h.click('Get all');assert.equal(h.writes.length,0);
  p.request=data => {h.calls.push(data);return new Promise((resolve,reject) => pending.push({resolve,reject}));};
  const download=h.click('Download');assert.equal(pending.length,1);pending[0].resolve({area:area('A')});
  await new Promise(resolve => setImmediate(resolve));assert.equal(pending.length,2);assert.deepEqual(h.writes,['A']);assert.ok(h.values().includes('Saved 1 of 3'));
  pending[1].reject(Error('Offline'));await download;
  assert.equal(pending.length,2);assert.ok(h.records.has('Keep'));assert.ok(h.records.has('A'));assert.equal(h.records.has('C'),false);assert.equal(p.sectorNotice,'Saved 1/3 · stopped');
});

test('get all success is bounded and never silently removes unrelated downloads', async () => {
  const h=harness([area('Keep')]),{p}=h;
  p.openSectors();p.request=async data => data.method==='climbSectors'?{sectors:['A','B'].map(name => ({name,count:3}))}:{area:area(data.name)};
  await h.click('Phone list');h.click('Get all');assert.ok(h.values().includes('2 selected · 0 replacements'));await h.click('Download');
  assert.deepEqual(h.writes,['A','B']);assert.equal(h.records.size,3);assert.equal(p.sectorNotice,'Saved 2 sectors of 2');assert.deepEqual(h.removed,[]);
});

test('phone refresh failures discard stale phone items and reject bad names, counts, duplicates and oversize lists', async () => {
  const h=harness([area()]),{p}=h;await phone(h);assert.equal(p.sectorPhone.length,1);
  for(const reply of [{},{sectors:null},{sectors:[{name:'X',count:0}]},{sectors:[{name:' X',count:1}]},{sectors:[{name:'X',count:31}]},{sectors:[{name:'X',count:1.5}]},
    {sectors:[{name:'X',count:1},{name:'X',count:2}]},{sectors:Array.from({length:25},(_,i) => ({name:String(i),count:1}))}]) {
    p.request=async () => reply;await h.click('Refresh');assert.deepEqual(p.sectorPhone,[]);assert.equal(p.buttons.some(b => b.label==='Get all'),false);assert.match(p.sectorNotice,/invalid list/);
  }
  p.request=() => {throw Error('Disconnected');};await h.click('Refresh');assert.deepEqual(p.sectorPhone,[]);assert.equal(h.records.size,1);
});

test('download mismatches, empty sectors, invalid canonical content and storage errors preserve a good copy', async () => {
  for(const reply of [{area:null},{area:area('Wrong')},{area:area('Phone',2)},{area:{...area('Phone'),source:''}}]) {
    const h=harness([area('Phone',1)]);await phone(h);h.click('Phone · 3');h.click('Download');h.p.request=async () => reply;await h.click('Download');
    assert.equal(h.records.get('Phone').routes.length,1);assert.equal(h.writes.length,0);assert.match(h.p.sectorNotice,/stopped/);
  }
  const h=harness([area('Phone',1)]);h.api.saveSector=() => {throw Error('Full');};await single(h);assert.equal(h.records.get('Phone').routes.length,1);assert.match(h.p.sectorNotice,/stopped/);
});

test('cancel while downloading keeps completed sectors and ignores outstanding replies', async () => {
  const h=harness(),{p}=h;p.openSectors();p.request=async () => ({sectors:[{name:'A',count:3},{name:'B',count:3}]});await h.click('Phone list');h.click('Get all');
  const replies=[];p.request=() => new Promise(resolve => replies.push(resolve));const pending=h.click('Download');
  replies[0]({area:area('A')});await new Promise(resolve => setImmediate(resolve));assert.equal(h.writes.length,1);
  h.click('Back · cancel');assert.match(p.sectorNotice,/Saved 1\/2 · canceled/);replies[1]({area:area('B')});await pending;
  assert.deepEqual(h.writes,['A']);assert.equal(h.records.has('B'),false);
});

test('stale list and download replies cannot write or render after context, lifecycle or newer request changes', async () => {
  for(const kind of ['list','download']) for(const change of ['session','start','setup','view','dead','cancel','reopen']) {
    const h=harness([area('Keep')]),{p}=h;p.openSectors();
    if(change==='session') p.session={mode:'Outdoor',phase:'rest'};
    if(kind==='download') {p.request=async () => ({sectors:[{name:'Phone',count:3}]});await h.click('Phone list');h.click('Phone · 3');h.click('Download');}
    let resolve;p.request=() => new Promise(r => {resolve=r;});
    const pending=kind==='list'?h.click('Phone list'):h.click('Download');
    if(change==='session') p.session={...p.session};
    if(change==='start') p.session={mode:'Outdoor',phase:'rest'};
    if(change==='setup') p.setup={...p.setup};
    if(change==='view') p.view='gps';
    if(change==='dead') p.alive=false;
    if(change==='cancel') p.cancelSectors();
    if(change==='reopen') {p.view='setup';p.openSectors();}
    const renders=p.renders;
    resolve(kind==='list'?{sectors:[{name:'Late',count:1}]}:{area:area('Phone')});await pending;
    assert.equal(p.renders,renders);assert.deepEqual(h.writes,[]);assert.ok(h.records.has('Keep'));assert.equal(p.sectorPhone.some(s => s.name==='Late'),false);
  }
});

test('cancelSectors has no rendering side effect and canceled refresh cannot clear a newer result', async () => {
  const h=harness(),{p}=h;p.openSectors();const replies=[];p.request=() => new Promise(r => replies.push(r));
  const first=h.click('Phone list');const before=p.renders;p.cancelSectors();assert.equal(p.renders,before);
  const second=p.loadSectorList();replies[0]({sectors:[{name:'Old',count:1}]});await first;assert.ok(p.sectorRequest);
  replies[1]({sectors:[{name:'New',count:1}]});await second;assert.deepEqual(p.sectorPhone,[{name:'New',count:1}]);
});

test('delete and clear require explicit confirmation, preserve files on cancel and recover damaged indexes', async () => {
  const h=harness([area('A'),area('B')]),{p}=h;p.openSectors();h.click('A · 3');h.click('Delete sector');
  assert.equal(h.records.size,2);h.click('Back');assert.equal(h.records.size,2);h.click('Delete sector');await h.click('Delete');assert.equal(h.records.has('A'),false);assert.equal(h.records.has('B'),true);
  h.click('Clear all');h.click('Back');assert.equal(h.records.size,1);h.click('Clear all');await h.click('Clear all');assert.equal(h.records.size,0);
  h.api.listSectors=() => {throw Error('Damaged');};p.openSectors();assert.match(p.sectorNotice,/unavailable/);
  h.api.clearSectors=() => {h.records.clear();h.api.listSectors=() => [];};h.click('Clear all');await h.click('Clear all');assert.equal(p.sectorNotice,'Downloads cleared');
});

test('delete failures and missing saved sectors leave a clear recovery action', async () => {
  const h=harness([area()]),{p}=h;p.openSectors();h.api.readSector=() => null;h.click('Crag · 3');assert.match(p.sectorNotice,/unavailable/);assert.equal(p.buttons.some(b => b.label==='Browse routes'),false);
  h.api.deleteSector=() => {throw Error('Storage');};h.click('Delete sector');await h.click('Delete');assert.equal(h.records.size,1);assert.equal(p.sectorNotice,'Could not remove downloads');
});

test('capacity includes existing downloads and rechecks before starting a confirmed download', async () => {
  const h=harness(Array.from({length:24},(_,i) => area('L'+i))),{p}=h;await phone(h);h.click('Get all');
  assert.match(p.sectorNotice,/delete or pick fewer/);assert.equal(p.sectorConfirm,null);assert.equal(h.writes.length,0);
  p.sectorPhone=[{name:'L0',count:3}];p.render();h.click('Get all');assert.ok(p.sectorConfirm);await h.click('Download');assert.equal(h.records.size,24);
  h.records.delete('L23');p.sectorSource='phone';p.sectorPhone=[{name:'New',count:3}];p.render();h.click('Get all');
  h.records.set('Added',area('Added'));const calls=h.calls.length;await h.click('Download');assert.equal(h.calls.length,calls);assert.match(p.sectorNotice,/delete or pick fewer/);
});

test('multipart names retain numbered endings everywhere, singular nouns and small lists remain centered', () => {
  const names=['(d) Aggro Gully (Central Oregon, Smith Rock) [1/2]','(d) Aggro Gully (Central Oregon, Smith Rock) [2/2]'];
  const h=harness(names.map(n => area(n,1))),{p}=h;p.openSectors();
  const items=p.buttons.filter(b => b.label.includes('Aggro'));
  assert.equal(items.length,2);assert.notEqual(items[0].label,items[1].label);assert.ok(items[0].label.includes('[1/2]'));assert.ok(items[1].label.includes('[2/2]'));
  assert.ok(items.every(b => b.label.length<=25));h.click(items[1].label);assert.ok(h.values().some(v => v.endsWith('[2/2]')));assert.ok(h.values().includes('1 route · saved on watch'));
  h.click('Delete sector');assert.ok(h.values().some(v => v.endsWith('[2/2]')));noOverlap(p);
  h.click('Back');h.click('Browse routes');assert.equal(p.buttons.some(b => b.label==='More'),false);const back=p.buttons.find(b => b.label==='Back');assert.equal(back.x+back.w/2,240);
  const one=harness([area('Solo',1)]);one.p.openSectors();assert.ok(one.values().includes('1 sector · 1 route offline'));
});

test('phone multipart labels, confirmation and progress retain suffixes and never overlap controls', async () => {
  const names=['(d) Aggro Gully (Central Oregon, Smith Rock) [1/2]','(d) Aggro Gully (Central Oregon, Smith Rock) [2/2]'];
  const h=harness(),{p}=h;p.openSectors();p.request=async () => ({sectors:names.map(name => ({name,count:1}))});await h.click('Phone list');
  const buttons=p.buttons.filter(b => b.label.includes('Aggro'));assert.ok(buttons[1].label.includes('[2/2]'));noOverlap(p);
  h.click(buttons[1].label);h.click('Download');assert.ok(h.values().some(v => v.endsWith('[2/2]')));noOverlap(p);
  let resolve;p.request=() => new Promise(r => {resolve=r;});const pending=h.click('Download');
  assert.ok(h.values().some(v => v.endsWith('[2/2]')));assert.ok(h.values().includes('DOWNLOADING SECTOR'));noOverlap(p);
  resolve({area:area(names[1],1)});await pending;assert.equal(h.records.size,1);
});

test('maximum phone list is paged three at once and Get all downloads all 24 in order', async () => {
  const h=harness(),{p}=h;const names=Array.from({length:24},(_,i) => 'Phone '+i);p.openSectors();
  p.request=async data => {h.calls.push(data);return data.method==='climbSectors'?{sectors:names.map(name => ({name,count:1}))}:{area:area(data.name,1)};};
  await h.click('Phone list');for(let i=0;i<7;i++) h.click('More');assert.ok(p.buttons.some(b => b.label==='Phone 23 · 1'));noOverlap(p);
  h.click('Get all');await h.click('Download');assert.deepEqual(h.writes,names);assert.equal(h.records.size,24);assert.equal(h.calls.length,25);
});

test('failed Refresh has no stale phone choices while pending and dead screens start no requests', async () => {
  const h=harness(),{p}=h;await phone(h);let reject;
  p.request=() => new Promise((_,r) => {reject=r;});const pending=h.click('Refresh');
  assert.deepEqual(p.sectorPhone,[]);assert.equal(p.buttons.some(b => b.label==='Get all'),false);
  reject(Error('Offline'));await pending;assert.deepEqual(p.sectorPhone,[]);
  p.alive=false;const calls=h.calls.length;await p.loadSectorList();p.confirmSectorDownload([{name:'X',count:1}]);assert.equal(h.calls.length,calls);assert.equal(p.sectorConfirm,null);
});

test('a delayed click from the old phone list cannot re-confirm stale items after Refresh fails', async () => {
  const h=harness(),{p}=h;await phone(h);
  const stale=p.buttons.find(b => b.label==='Get all').action;
  p.request=async () => {throw Error('Offline');};await h.click('Refresh');stale();
  assert.equal(p.sectorConfirm,null);assert.match(p.sectorNotice,/changed/);assert.equal(h.writes.length,0);
});


test('setup sector route preview uses 64-pitch counts and returns to original routes page', () => {
  const pack = area('Long sector', 6);
  pack.routes[3].pitches = Array.from({ length: 64 }, () => ({ discipline: 'rock', system: 'YDS', grade: '5.7' }));
  const h = harness([pack]), { p } = h;
  p.openSectors(); h.click('Long sector · 6'); h.click('Browse routes'); h.click('More');
  assert.ok(h.values().includes('Tap a route to inspect pitches'));
  assert.ok(h.values().includes('64 pitches · YDS 5.7…'));
  const setup = JSON.stringify(p.setup);
  h.click('Route 3');
  assert.equal(p.view, 'guide');
  assert.ok(h.values().includes('64 guide pitches'));
  h.click('Previous');
  assert.ok(h.values().includes('Page 32/32 · Read only'));
  h.click('Back');
  assert.equal(p.view, 'sectors');
  assert.equal(p.sectorRoutePage, 1);
  assert.equal(p.sectorRoutes, true);
  assert.equal(JSON.stringify(p.setup), setup);
  assert.equal(p.session, null);
  assert.deepEqual(p.chosen, []);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.writes, []);
});

test('setup sector stale route taps cannot inspect or select after context changes', () => {
  for (const change of ['setup', 'sector', 'session', 'leave', 'page', 'removed', 'focus']) {
    const h = harness([area('Crag', 6)]), { p } = h;
    p.openSectors(); h.click('Crag · 6'); h.click('Browse routes');
    const old = p.buttons.find(button => button.label === 'Route 0').action;
    if (change === 'setup') p.setup = { ...p.setup };
    if (change === 'sector') p.sectorArea = { ...p.sectorArea };
    if (change === 'session') p.session = { mode: 'Outdoor', phase: 'rest' };
    if (change === 'leave') p.backSectors();
    if (change === 'page') h.click('More');
    if (change === 'removed') p.sectorArea.routes.splice(0, 1);
    if (change === 'focus') p.focusLost = true;
    const renders = p.renders;
    old();
    assert.equal(p.renders, renders, change);
    assert.deepEqual(p.chosen, [], change);
  }
});

test('Sync region validates destination metadata, confirms replacements, and downloads with its revision', async () => {
  const h = harness([area('Keep'), area('Phone', 1)]), { p } = h;
  p.openSectors();
  const syncButton = p.buttons.find(button => button.label === 'Sync region');
  const backButton = p.buttons.find(button => button.label === 'Back');
  assert.deepEqual([syncButton.x, syncButton.w, syncButton.y, syncButton.size], [135, 100, 402, 17]);
  assert.deepEqual([backButton.x, backButton.w, backButton.y, backButton.size], [245, 100, 402, 20]);
  for (const button of [syncButton, backButton]) {
    for (const x of [button.x, button.x + button.w]) for (const y of [button.y, button.y + 52]) {
      assert.ok(Math.hypot(x - 240, y - 240) <= 240, 'Button corner exceeds round display');
    }
  }
  noOverlap(p);
  p.request = async data => {
    h.calls.push(data);
    if (data.method === 'climbSectors') return { sectors: [{ name: 'Phone', count: 3 }, { name: 'New', count: 2 }], name: 'Central Oregon', revision: 42, cached: true };
    return { area: area(data.name, data.name === 'New' ? 2 : 3) };
  };
  noOverlap(p);
  assert.deepEqual(await h.click('Sync region'), undefined);
  assert.deepEqual(h.calls[0], { method: 'climbSectors', destination: true });
  assert.ok(h.values().includes('SYNC REGION?'));
  assert.ok(h.values().some(value => value.includes('Central Oregon')));
  assert.ok(h.values().some(value => value.includes('stale cache')));
  assert.ok(h.values().includes('2 selected · 1 replacement'));
  assert.equal(h.writes.length, 0);
  noOverlap(p);
  await h.click('Download');
  assert.deepEqual(h.calls.slice(1), [
    { method: 'climbSector', revision: 42, name: 'Phone' },
    { method: 'climbSector', revision: 42, name: 'New' }
  ]);
  assert.deepEqual(h.writes, ['Phone', 'New']);
  assert.ok(h.records.has('Keep'));
  assert.deepEqual(h.removed, []);
});

test('Sync region missing destination, invalid metadata, capacity, cancellation and stale owner are guarded', async () => {
  const missing = harness(), mp = missing.p;
  mp.openSectors(); mp.request = async data => { missing.calls.push(data); return { sectors: [] }; };
  await missing.click('Sync region');
  assert.deepEqual(missing.calls, [{ method: 'climbSectors', destination: true }]);
  assert.equal(mp.sectorConfirm, null);
  assert.ok(mp.sectorNotice.includes('Save a destination in phone Areas'));

  for (const reply of [
    { sectors: [{ name: 'A', count: 1 }], name: 'Area', revision: 0, cached: false },
    { sectors: [{ name: 'A', count: 1 }], name: 'Area', revision: Number.MAX_SAFE_INTEGER + 1, cached: false },
    { sectors: [{ name: 'A', count: 1 }], name: 'Area', revision: 2, cached: 'yes' }
  ]) {
    const h = harness(); h.p.openSectors(); h.p.request = async () => reply;
    await h.click('Sync region'); assert.equal(h.p.sectorConfirm, null);
  }

  const full = harness(Array.from({ length: 24 }, (_, i) => area('Saved ' + i)));
  full.p.openSectors(); full.p.request = async () => ({ sectors: [{ name: 'New', count: 1 }], name: 'Area', revision: 9, cached: false });
  await full.click('Sync region'); assert.equal(full.p.sectorConfirm, null); assert.match(full.p.sectorNotice, /delete or pick fewer/);

  const stale = harness(); stale.p.openSectors();
  stale.p.request = async () => ({ sectors: [{ name: 'New', count: 1 }], name: 'Area', revision: 9, cached: false });
  await stale.click('Sync region'); assert.ok(stale.p.sectorConfirm);
  stale.p.setup = { ...stale.p.setup };
  const calls = stale.calls.length; await stale.click('Download');
  assert.equal(stale.calls.length, calls); assert.equal(stale.writes.length, 0); assert.equal(stale.p.sectorConfirm, null);

  const canceled = harness(); canceled.p.openSectors(); let resolve;
  canceled.p.request = () => new Promise(r => { resolve = r; });
  const pending = canceled.click('Sync region'); canceled.click('Back · cancel');
  resolve({ sectors: [{ name: 'Late', count: 1 }], name: 'Area', revision: 1, cached: false }); await pending;
  assert.equal(canceled.p.sectorConfirm, null); assert.deepEqual(canceled.writes, []);
  assert.deepEqual(canceled.p.sectorPhone, []);
});
