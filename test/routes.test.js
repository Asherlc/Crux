import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { routeEntries, searchRoutes, routeArea, inertRouteData, mount } from '../.tools/routes.js';
import { encodeBook, routeBookGroups } from '../.tools/route-book.js';
import { validateArea } from '../common/areas.js';
const groups = () => [[37.750123456789,-119.580987654321,'Yosemite / California',[
  ['Sun Wall','5.9'],['Shared name','5.10a/b'],['Shared name','5.10a/b']]],
  [37.76,-119.58,'Other crag / California',[['Sun Wall','5.9'],['High route','5.11+']]],
  [49.7,-123.15,'British Columbia',[['North ridge','5.8']]]];
const html = readFileSync(new URL('../.tools/routes.html', import.meta.url), 'utf8');
class Element {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.handlers = {}; this.dataset = {}; this.value = ''; this.textContent = ''; this.disabled = false; this.hidden = false; }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.append(child); return child; }
  replaceChildren(...children) { this.children = children; }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  async emit(type, props = {}) { if (this.disabled && type === 'click') return; return this.handlers[type]?.({ target: this, preventDefault() {}, ...props }); }
  click() { return this.emit('click'); }
  remove() { this.removed = true; }
  focus() { this.focused = true; }
  select() { this.selected = true; }
  set innerHTML(value) { assert.fail('Unsafe HTML interpolation ' + value); }
}
const walk = node => [node, ...node.children.flatMap(walk)];
function harness(data = groups()) {
  const nodes = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m => [m[1], new Element()]));
  const $ = id => nodes.get(id), calls = { confirms: 0, answer: true, timers: [], events: {} };
  $('route-data').textContent = JSON.stringify(data); $('name').value = 'My route map'; $('radius').value = '5000';
  const win = { navigator: {}, confirm() { calls.confirms++; return calls.answer; }, setTimeout(fn) { calls.timers.push(fn); }, addEventListener(type, fn) { calls.events[type] = fn; } };
  const root = { defaultView: win, body: new Element(), createElement: tag => new Element(tag), getElementById: id => { assert.ok(nodes.has(id), id); return $(id); } };
  mount(root);
  const click = id => $(id).emit('click');
  const select = index => $('results').children[index].children.find(n => n.tagName === 'button').emit('click');
  return { $, root, win, calls, click, select, text(id) { return walk($(id)).map(node => node.textContent).join(' '); }, async output() { await click('copy'); return JSON.parse($('output-json').value); } };
}

test('groups retain original precision and distinguish duplicated route names and records', () => {
  const input = groups(), before = JSON.stringify(input), entries = routeEntries(input);
  assert.equal(entries.length, 6); assert.deepEqual(entries.map(e => e.id), [0,1,2,3,4,5]);
  assert.equal(entries[0].point.lat, 37.750123456789); assert.equal(entries[0].point.lon, -119.580987654321);
  assert.equal(entries[1].name, entries[2].name); assert.notEqual(entries[1].id, entries[2].id);
  assert.equal(entries[0].point, entries[1].point); assert.equal(JSON.stringify(input), before);
  for (const data of [null, {}, [[0,-100,'Area',[[null,'5.9']]]], [[80,-100,'Area',[['A','5.9']]]], [[40,-100,'Area',[['A','bad']]]]]) assert.throws(() => routeEntries(data));
});

test('search matches route and area terms, exact YDS and nearby radius with stable distance ties', () => {
  const entries = routeEntries(groups());
  assert.deepEqual(searchRoutes(entries,'sun california').map(row => row.entry.id), [0,3]);
  assert.deepEqual(searchRoutes(entries,'','5.10a/b').map(row => row.entry.id), [1,2]);
  const near = searchRoutes(entries,'','',{lat:37.75,lon:-119.58},1000);
  assert.deepEqual(near.map(row=>row.entry.id),[0,1,2]); assert.ok(near.every(row=>row.metres<1000));
  const wider = searchRoutes(entries,'sun','',{lat:37.76,lon:-119.58},5000);
  assert.deepEqual(wider.map(row=>row.entry.id),[3,0]);
  assert.throws(()=>searchRoutes(entries,'','5.99')); assert.throws(()=>searchRoutes(entries,'','',{lat:NaN,lon:0}));
});

test('selected pack is canonical source order, contains exactly one overall reference and no invented pitches', () => {
  const entries=routeEntries(groups()), pack=routeArea(entries,[3,1,0],'Chosen routes');
  assert.deepEqual(pack,validateArea(pack)); assert.deepEqual(pack.routes.map(r=>r.name),['Sun Wall','Shared name','Sun Wall']);
  assert.deepEqual(pack.routes[0].point,entries[0].point); assert.equal(pack.routes[0].pitches.length,1);
  assert.deepEqual(pack.routes[0].pitches[0],{discipline:'rock',system:'YDS',grade:'5.9'});
  assert.match(pack.source,/OpenBeta CC0 · 2026-12-13/); assert.match(pack.source,/Pitch counts unknown/);
  for(const selection of [[],[-1],[99],[0.5]])assert.throws(()=>routeArea(entries,selection,'Name'));
  assert.throws(()=>routeArea(entries,[0],'  ')); assert.throws(()=>routeArea(entries,[0],'Bad\u0000name'));
  pack.routes[0].point.lat=0; assert.notEqual(entries[0].point.lat,0);
});

test('inert JSON blocks closing scripts, HTML and separators without changing data', () => {
  const data=[[40,-100,'</script><img src=x>&\u2028', [['<script>alert(1)</script>','5.9']]]];
  const encoded=inertRouteData(data);
  assert.equal(/[<>&\u2028\u2029]/.test(encoded),false); assert.deepEqual(JSON.parse(encoded),data);
  const build=readFileSync(new URL('../.tools/build-routes.js',import.meta.url),'utf8');
  assert.match(build,/routeBookGroups\(await readFile\('assets\/round480\/raw\/openbeta.dat'\)\)/);
  assert.match(build,/inertRouteData\(groups\)/);assert.match(build,/Crux-Routes.html/);
  assert.ok(html.includes("connect-src 'none'"));
});

test('native DOM uses safe full names, bounded paging and reviewed duplicate records', async () => {
  const data=[[40,-100,'<Area>',Array.from({length:40},(_,i)=>[i<2?'Same name':`Route ${i}`,'5.9'])]];
  const h=harness(data); assert.equal(h.$('results').children.length,15);
  assert.ok(h.text('results').includes('<Area>')); await h.select(1); await h.select(0);
  assert.ok(h.text('selected-routes').includes('record 1')); assert.ok(h.text('selected-routes').includes('record 2'));
  const pack=await h.output();assert.equal(pack.routes.length,2);assert.equal(pack.routes[0].name,'Same name');
  await h.click('next');assert.equal(h.$('results').children.length,15);await h.click('next');assert.equal(h.$('results').children.length,10);
  assert.equal(h.$('next').disabled,true);await h.click('previous');assert.equal(h.$('results').children.length,15);
});

test('coordinate and grade input errors keep valid search results and selection intact', async () => {
  const h=harness();await h.select(0);const before=h.text('results');
  for(const [lat,lon] of [['40',''],['1e2','-119'],['91','-119'],['0x20','-119']]){
    h.$('latitude').value=lat;h.$('longitude').value=lon;await h.click('search');
    assert.equal(h.$('status').dataset.error,'true');assert.equal(h.text('results'),before);
  }
  h.$('latitude').value='';h.$('longitude').value='';h.$('grade').value='bad';await h.click('search');
  assert.equal(h.text('results'),before);assert.equal((await h.output()).routes.length,1);
  h.$('grade').value='5.9';h.$('query').value='Other';await h.click('search');assert.equal(h.$('results').children.length,1);
  assert.equal(h.$('result-count').textContent,'1 match · page 1 of 1');
});

test('selection is capped at thirty, paged in sixes and clear requires confirmation', async () => {
  const h=harness([[40,-100,'Area',Array.from({length:45},(_,i)=>[`Route ${i}`,'5.9'])]]);
  for(let page=0;page<2;page++){for(let i=0;i<15;i++)await h.select(i);await h.click('next');}
  await h.select(0);assert.match(h.$('status').textContent,/30 routes/);assert.equal((await h.output()).routes.length,30);
  assert.equal(h.$('selected-routes').children.length,6);await h.click('review-next');assert.ok(h.text('review-page').includes('2 of 5'));
  await h.$('selected-routes').children[0].children.find(n=>n.tagName==='button').emit('click');assert.equal((await h.output()).routes.length,29);
  h.calls.answer=false;await h.click('clear');assert.equal((await h.output()).routes.length,29);
  h.calls.answer=true;await h.click('clear');assert.equal(h.$('copy').disabled,true);assert.equal(h.$('output').hidden,true);
});

test('download contains validated pack and names do not get interpreted as markup', async t => {
  const h=harness();await h.select(0);h.$('name').value='<My map>';
  let blob;t.mock.method(URL,'createObjectURL',value=>{blob=value;return'blob:routes';});t.mock.method(URL,'revokeObjectURL',()=>{});
  await h.click('download');const saved=JSON.parse(await blob.text());assert.equal(saved.name,'<My map>');assert.equal(saved.routes[0].point.lat,37.750123456789);
  assert.equal(h.root.body.children[0].download,'Crux-Routes.json');assert.equal(h.root.body.children[0].removed,true);
  h.calls.events.pagehide();
});

test('late clipboard success or failure cannot overwrite newer output feedback', async () => {
  for(const fail of [false,true]){
    const h=harness();await h.select(0);let resolve,reject;
    h.win.navigator.clipboard={writeText:()=>new Promise((a,b)=>{resolve=a;reject=b;})};
    const pending=h.click('copy');h.$('name').value='Changed';await h.$('name').emit('input');const message=h.$('status').textContent;
    if(fail)reject(Error('Denied'));else resolve();await pending;
    assert.equal(h.$('status').textContent,message);assert.equal(h.$('output-json').value,'');assert.equal(h.$('output').hidden,true);
  }
});

test('large source can be searched once without rendering a large DOM or sorting without distance', () => {
  const count=143000, data=Array.from({length:7150},(_,g)=>[40+g/100000,-100,'Area',Array.from({length:20},(_,i)=>[`Route ${g*20+i}`,'5.9'])]);
  const entries=routeEntries(data);assert.equal(entries.length,count);
  const all=searchRoutes(entries);assert.equal(all.length,count);assert.equal(all.at(-1).entry.id,count-1);
  const found=searchRoutes(entries,'route 142999');assert.equal(found.length,1);assert.equal(found[0].entry.id,142999);
});

test('bad bundled data fails safely without an alternate dataset or automatic request', () => {
  const h=harness({wrong:true});assert.equal(h.$('search').disabled,true);assert.equal(h.$('copy').disabled,true);
  assert.equal(h.$('status').dataset.error,'true');
});


test('real encoded route-book generator serializes once into inert array data with complete roundtrip', () => {
  const point={latitude:37.750123456789,longitude:-119.580987654321,area:'Crag <ridge & wall>'};
  const buffer=encodeBook([
    {...point,climb_name:'Élan </script><script>alert(1)</script>',grade_yds:'5.10a/b'},
    {...point,climb_name:'Sun Wall',grade_yds:'5.9'}
  ]);
  const iterator=routeBookGroups(buffer);
  assert.equal(iterator[Symbol.iterator](),iterator);
  const serialized=inertRouteData(iterator), decoded=JSON.parse(serialized);
  assert.equal(iterator.next().done,true);
  assert.equal(Array.isArray(decoded),true); assert.equal(decoded.length,1);
  assert.deepEqual(decoded,[[point.latitude,point.longitude,point.area,[
    ['Sun Wall','5.9'],['Élan </script><script>alert(1)</script>','5.10a/b']
  ]]]);
  assert.equal(/[<>&]/.test(serialized),false);
  const entries=routeEntries(decoded); assert.equal(entries.length,2);
  const pack=routeArea(entries,[0,1],'Real book import');
  assert.equal(pack.routes[1].name,'Élan </script><script>alert(1)</script>');
  assert.deepEqual(pack.routes[0].point,{lat:point.latitude,lon:point.longitude});
});
