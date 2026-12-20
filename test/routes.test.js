import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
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
  scrollIntoView(options) { this.scrollOptions = options; }
  focus(options) { this.focusOptions = options; this.focused = true; if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  setAttribute(name, value) { this[name] = value; }
  select() { this.selected = true; }
  set innerHTML(value) { assert.fail('Unsafe HTML interpolation ' + value); }
}
const walk = node => [node, ...node.children.flatMap(walk)];
function harness(data = groups()) {
  const nodes = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m => [m[1], new Element()]));
  const $ = id => nodes.get(id) || [...nodes.values()].flatMap(walk).find(node => node.id === id), calls = { confirms: 0, answer: true, timers: [], events: {} };
  $('route-data').textContent = JSON.stringify(data); $('name').value = 'My route map'; $('radius').value = '5000';
  const win = { navigator: {}, confirm() { calls.confirms++; return calls.answer; }, setTimeout(fn) { calls.timers.push(fn); }, addEventListener(type, fn) { calls.events[type] = fn; } };
  const root = { defaultView: win, body: new Element(), createElement: tag => Object.assign(new Element(tag), { ownerDocument: root }), getElementById: id => { assert.ok($(id), id); return $(id); } };
  nodes.forEach(node => { node.ownerDocument = root; });
  const addRoute = mount(root);
  const click = id => $(id).emit('click');
  const select = index => $('results').children[index].children.find(n => n.tagName === 'button').emit('click');
  return { $, root, win, calls, click, select, addRoute, text(id) { return walk($(id)).map(node => node.textContent).join(' '); }, async output() { await click('copy'); return JSON.parse($('output-json').value); } };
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
  assert.match(build,/routeBookGroups\(await readFile\('\.tools\/openbeta\.dat'\)\)/);
  assert.match(build,/inertRouteData\(groups\)/);assert.match(build,/catalogueServer\(html\)/);
  assert.ok(html.includes("connect-src 'none'"));
});

test('OpenBeta snapshot lives only in the desktop tools directory', () => {
  assert.equal(existsSync(new URL('../assets/round480/raw/openbeta.dat', import.meta.url)), false);
  assert.equal(existsSync(new URL('../.workout/assets/round480/raw/openbeta.dat', import.meta.url)), false);
  assert.equal(existsSync(new URL('../.tools/openbeta.dat', import.meta.url)), true);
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
  h.calls.events.pagehide({ persisted: false });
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


const guideButton = (h, id = 0) => walk(h.$('selected-routes')).find(node => node.textContent === 'Pitch guide' && node.dataset.routeId === String(id));
async function editGuide(h, labels, id = 0) {
  await guideButton(h, id).click();
  h.$('guide-grades').value = labels.join('\n');
  await h.$('guide-grades').emit('input');
}

test('routeArea validates exact split grades and long guides while retaining original references and source order', () => {
  const entries = routeEntries(groups()), before = JSON.stringify(entries);
  for (const count of [2, 31, 64]) {
    const labels = Array.from({ length: count }, (_, i) => i % 2 ? '5.10a/b' : '5.9+');
    const guides = new Map([[0, labels]]);
    const pack = routeArea(entries, [3, 0], 'Guided map', guides);
    assert.deepEqual(pack, validateArea(pack));
    assert.deepEqual(pack.routes[0].pitches, labels.map(grade => ({ discipline: 'rock', system: 'YDS', grade })));
    assert.deepEqual(pack.routes[1].pitches, [{ discipline: 'rock', system: 'YDS', grade: '5.9' }]);
    assert.deepEqual(pack.routes[0].point, entries[0].point);
    assert.match(pack.source, /OpenBeta CC0 · 2026-12-13.*Approximate.*user-entered pitch grades.*one overall reference/);
    pack.routes[0].pitches[0].grade = '5.8';
    assert.equal(labels[0], '5.9+');
  }
  assert.equal(JSON.stringify(entries), before);
  for (const labels of [[], ['5.9'], ['5.9', ''], ['5.9', 'V1'], Array(65).fill('5.9')]) {
    assert.throws(() => routeArea(entries, [0], 'Map', new Map([[0, labels]])));
  }
  assert.throws(() => routeArea(entries, [0], 'Map', { 0: ['5.9', '5.10a'] }), /get/);
  const large = routeEntries([[40, -100, 'Area', Array.from({ length: 30 }, (_, i) => ['R' + i, '5.9'])]]);
  assert.throws(() => routeArea(large, large.map(row => row.id), 'Map', new Map(large.map(row => [row.id, Array(64).fill('5.10a/b')]))), /22 KB/);
});

test('native guide preview and explicit Save preserve points IDs search and one original overall label', async () => {
  const h = harness(); await h.select(0); await h.select(3);
  const results = h.text('results');
  const labels = Array.from({ length: 31 }, (_, i) => i % 2 ? '5.10a/b' : '5.9+');
  await editGuide(h, labels);
  const input = h.$('guide-grades');
  assert.equal(h.root.activeElement, input);
  assert.deepEqual(input.focusOptions, { preventScroll: true });
  assert.deepEqual(h.$('guide-editor').scrollOptions, { block: 'start' });
  assert.equal(h.$('guide-preview').children.length, 31);
  assert.match(h.$('guide-summary').textContent, /Original overall · YDS 5.9.*Guide hardest · YDS 5.10a\/b.*31 pitches/);
  assert.equal(h.$('copy').disabled, true); assert.equal(h.$('download').disabled, true);
  await h.click('guide-save');
  assert.equal(h.$('guide-editor').hidden, true);
  assert.equal(h.root.activeElement, guideButton(h));
  assert.equal(h.text('results'), results);
  const review = h.$('selected-routes').children[0];
  assert.equal(walk(review).filter(node => node.textContent.includes('Original overall')).length, 1);
  const pack = await h.output();
  assert.deepEqual(pack.routes[0].pitches, labels.map(grade => ({ discipline: 'rock', system: 'YDS', grade })));
  assert.equal(pack.routes[1].pitches.length, 1);
  assert.equal(pack.routes[0].point.lat, groups()[0][0]);
  input.value = '5.1'; await input.emit('input');
  assert.equal(h.$('output').hidden, false, 'detached input cannot invalidate or overwrite saved work');
});

test('bad drafts remain editable and Cancel restores the prior guide without applying invalid or stale actions', async () => {
  const h = harness(); await h.select(0);
  await editGuide(h, ['5.9+', '5.10a/b']); await h.click('guide-save');
  const before = await h.output();
  for (const draft of ['5.9', '5.9\n\n5.10a', '5.9,5.10a', '5.9\n5.99', Array(65).fill('5.9').join('\n')]) {
    await guideButton(h).click();
    const input = h.$('guide-grades'), save = h.$('guide-save');
    input.value = draft; await input.emit('input'); await save.click();
    assert.equal(input.value, draft); assert.equal(h.$('guide-editor').hidden, false);
    assert.match(h.$('guide-feedback').textContent, /2–64 exact rock YDS grades/);
    await h.click('guide-cancel'); await save.click();
    assert.deepEqual(await h.output(), before, 'cancelled Save callback cannot change the guide');
  }
  await guideButton(h).click();
  h.$('guide-grades').value = Array(64).fill('5.10a/b').join('\n'); await h.$('guide-grades').emit('input');
  assert.equal(h.$('guide-preview').children.length, 64); await h.click('guide-save');
  assert.equal((await h.output()).routes[0].pitches.length, 64);
});

test('Clear guide and removal from either list require confirmation and selection removal forgets its guide', async () => {
  const h = harness(); await h.select(0);
  await editGuide(h, ['5.9', '5.10a']); await h.click('guide-save');
  await guideButton(h).click(); h.calls.answer = false; await h.click('guide-clear');
  assert.equal(h.$('guide-editor').hidden, false);
  h.calls.answer = true; await h.click('guide-clear');
  assert.equal((await h.output()).routes[0].pitches.length, 1);
  await editGuide(h, ['5.9', '5.10a']); await h.click('guide-save');
  h.calls.answer = false; await h.select(0);
  assert.equal((await h.output()).routes.length, 1);
  h.calls.answer = true; await h.select(0);
  assert.equal(h.$('copy').disabled, true);
  await h.select(0); assert.equal((await h.output()).routes[0].pitches.length, 1);
  await editGuide(h, ['5.9', '5.10a']); await h.click('guide-save');
  const stale = guideButton(h);
  const remove = h.$('selected-routes').children[0].children.find(node => node.textContent === 'Remove route');
  await remove.click(); await h.select(0); await stale.click();
  assert.equal(h.$('guide-editor').hidden, true, 'old route button cannot reopen a replacement selection');
  assert.equal((await h.output()).routes[0].pitches.length, 1);
});

test('guide drafts block output and invalidate pending clipboard success and failure', async () => {
  for (const fail of [false, true]) {
    const h = harness(); await h.select(0);
    let resolve, reject;
    h.win.navigator.clipboard = { writeText: () => new Promise((a, b) => { resolve = a; reject = b; }) };
    const pending = h.click('copy');
    await editGuide(h, ['5.9', '5.10a']);
    const message = h.$('status').textContent;
    if (fail) reject(Error('denied')); else resolve();
    await pending;
    assert.equal(h.$('status').textContent, message);
    assert.equal(h.$('output').hidden, true); assert.equal(h.$('output-json').value, '');
    await h.$('copy').handlers.click();
    assert.match(h.$('status').textContent, /Save or cancel/);
    assert.equal(h.$('output-json').value, '');
    await h.$('download').handlers.click();
    assert.match(h.$('status').textContent, /Save or cancel/);
  }
});

test('persisted pagehide preserves a draft and controls while permanent departure invalidates old editor callbacks', async () => {
  const h = harness(); await h.select(0); await editGuide(h, ['5.9+', '5.10a/b']);
  const input = h.$('guide-grades'), save = h.$('guide-save');
  h.calls.events.pagehide({ persisted: true });
  assert.equal(h.$('guide-grades'), input);
  assert.equal(input.value, '5.9+\n5.10a/b'); await save.click();
  assert.equal(h.$('guide-editor').hidden, true);
  const pack = await h.output(); assert.equal(pack.routes[0].pitches.length, 2);
  await guideButton(h).click(); const lateSave = h.$('guide-save');
  h.calls.events.pagehide({ persisted: false }); await lateSave.click();
  assert.equal(h.$('guide-editor').hidden, true);
  assert.equal(h.$('output-json').value, '', 'the open draft and detached Save never regenerate output');
});

test('saved 31-pitch export reopens atomically with original points selection and guide order', async () => {
  const original = harness(); await original.select(0); await original.select(3);
  const labels = Array.from({ length: 31 }, (_, i) => i % 2 ? '5.10a/b' : '5.9+');
  await editGuide(original, labels); await original.click('guide-save'); const pack = await original.output();
  const h = harness(); h.$('saved-route-json').value = JSON.stringify(pack);
  await h.click('open-map');
  assert.equal(h.$('saved-route-json').value, '', 'successful Open clears the pasted private export');
  assert.deepEqual(await h.output(), pack); assert.equal(h.calls.confirms, 0);
  assert.equal(h.$('name').value, pack.name);
  await guideButton(h).click(); assert.equal(h.$('guide-grades').value, labels.join('\n'));
  await h.click('guide-cancel');
  h.calls.answer = false; h.$('saved-route-json').value = JSON.stringify(routeArea(routeEntries(groups()), [5], 'Replacement'));
  await h.click('open-map'); assert.deepEqual(await h.output(), pack);
  h.calls.answer = true; await h.click('open-map');
  assert.equal((await h.output()).name, 'Replacement'); assert.equal(h.$('selection-count').textContent, '1 / 30 selected');
});

test('reopen rejects altered or foreign packs and parser errors never expose pasted input', async () => {
  const h = harness(); await h.select(5); const before = await h.output();
  const canonical = routeArea(routeEntries(groups()), [0], 'Saved');
  const variants = [
    { ...canonical, source: 'Another source' },
    { ...canonical, approach: [[-100, 40, 0], [-100, 40.01, 10]] },
    { ...canonical, places: [{ name: 'Water', kind: 'Water', point: { lat: 40, lon: -100 } }] },
    { ...canonical, unexpected: true },
    { ...canonical, routes: [{ ...canonical.routes[0], name: 'Unknown route' }] },
    { ...canonical, routes: [{ ...canonical.routes[0], point: { lat: 37, lon: -120 } }] },
    { ...canonical, routes: [{ ...canonical.routes[0], pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.10a' }] }] },
    { ...canonical, routes: [canonical.routes[0], canonical.routes[0]] },
    routeArea(routeEntries(groups()), [1], 'Ambiguous record'),
  ];
  for (const pack of variants) {
    const pasted = JSON.stringify(pack);
    h.$('saved-route-json').value = pasted; await h.click('open-map');
    assert.equal(h.$('saved-route-json').value, pasted, 'failed import remains editable');
    assert.equal(h.$('status').dataset.error, 'true'); assert.deepEqual(await h.output(), before);
  }
  h.$('saved-route-json').value = '{"SECRET_PASTED_TEXT"'; await h.click('open-map');
  assert.equal(h.$('status').textContent, 'Saved route JSON is not valid JSON.');
  assert.ok(!h.$('status').textContent.includes('SECRET_PASTED_TEXT'));
  assert.deepEqual(await h.output(), before);
});

test('opening is blocked by a draft and confirmation cannot commit a changed paste or selection', async () => {
  const h = harness(); await h.select(0); const before = await h.output();
  const pack = routeArea(routeEntries(groups()), [5], 'Other');
  h.$('saved-route-json').value = JSON.stringify(pack);
  await editGuide(h, ['5.9', '5.10a']); await h.click('open-map');
  assert.equal(h.calls.confirms, 0); assert.equal(h.root.activeElement, h.$('guide-grades'));
  await h.click('guide-cancel');
  h.win.confirm = () => { h.$('saved-route-json').value = JSON.stringify(before); return true; };
  await h.click('open-map'); assert.match(h.$('status').textContent, /changed/);
  assert.deepEqual(await h.output(), before);
});

test('guide and reopen controls retain bounded native layout and no new network capability', () => {
  assert.match(html, /id="guide-editor" hidden aria-labelledby="guide-title"/);
  assert.match(html, /<details id="reopen-map">/);
  assert.match(html, /Saved route JSON/);
  assert.match(html, /#guide-preview.*max-height: 230px; overflow: auto/);
  assert.match(html, /#guide-grades.*min-height: 140px/);
  assert.match(html, /\.pager button, \.actions button \{ flex: 1; \}/);
  assert.ok(html.includes("connect-src 'none'"));
});


test('guide Save rejects a full-pack byte overflow without committing the last draft', async () => {
  const h = harness([[40, -100, 'Area', Array.from({ length: 8 }, (_, i) => ['Route ' + i, '5.9'])]]);
  for (let i = 0; i < 8; i++) await h.select(i);
  let saved = 0;
  for (let id = 0; id < 8; id++) {
    if (id === 6) await h.click('review-next');
    await editGuide(h, Array(64).fill('5.10a/b'), id);
    await h.click('guide-save');
    if (!h.$('guide-editor').hidden) {
      assert.match(h.$('guide-feedback').textContent, /22 KB/);
      assert.equal(h.$('guide-grades').value.split('\n').length, 64);
      await h.click('guide-cancel');
      const pack = await h.output();
      assert.equal(pack.routes.filter(route => route.pitches.length === 64).length, saved);
      assert.equal(pack.routes[id].pitches.length, 1);
      return;
    }
    saved++;
  }
  assert.fail('Expected a bounded full-pack overflow');
});

test('a selection change during reopen confirmation prevents replacing the newer selection', async () => {
  const h = harness(); await h.select(0);
  h.$('saved-route-json').value = JSON.stringify(routeArea(routeEntries(groups()), [5], 'Saved map'));
  h.win.confirm = () => { h.select(3); return true; };
  await h.click('open-map');
  assert.match(h.$('status').textContent, /selection changed/);
  const pack = await h.output();
  assert.equal(pack.name, 'My route map');
  assert.deepEqual(pack.routes.map(route => route.point), [routeEntries(groups())[0].point, routeEntries(groups())[3].point]);
});


test('opening a guide replaces prior errors and reserves readable narrow-screen footer clearance', async () => {
  const h = harness(); await h.select(0);
  h.$('saved-route-json').value = '{bad'; await h.click('open-map');
  assert.equal(h.$('status').dataset.error, 'true');
  await guideButton(h).click();
  assert.equal(h.$('status').dataset.error, 'false');
  assert.equal(h.$('status').textContent, 'Edit pitch grades, then Save guide or Cancel.');
  assert.match(html, /html \{ scroll-padding-top: 16px; scroll-padding-bottom: 110px;/);
  assert.match(html, /#guide-editor \{[^}]*scroll-margin-bottom: 110px;/);
  assert.match(html, /#guide-editor \.actions button \{ flex: 1 1 100px; scroll-margin-bottom: 110px;/);
  assert.match(html, /@media\(max-width:480px\)[\s\S]*#guide-preview \{ max-height: 140px;/);
});

test('online routes join the map without entering offline searches, identifiers or private metadata', async () => {
  const h = harness();
  const entry = { name: 'Pitch wall', point: { lat: 38, lon: -122 }, areaPoint: true, location: 'Seaside',
    provider: 'openbeta', externalId: 'private-id', grade: '5.11a', guide: ['5.8', '5.11a'] };
  await h.select(0);
  h.addRoute(entry);
  assert.throws(() => h.addRoute(entry), /already selected/);
  assert.match(h.text('selected-routes'), /Approximate area point/);
  assert.match(h.text('selected-routes'), /2 pitches/);
  assert.throws(() => h.addRoute({ ...entry, provider: 'thecrag', point: null }), /valid location/);
  h.addRoute({ name: 'My route', provider: 'thecrag', externalId: 'private-id', grade: '5.9', point: { lat: 38, lon: -121 } });
  const pack = await h.output();
  assert.match(pack.source, /OpenBeta CC0.*OpenBeta.*theCrag/);
  assert.equal(pack.routes.length, 3);
  assert.deepEqual(pack.routes[1].pitches.map(p => p.grade), entry.guide);
  assert.doesNotMatch(JSON.stringify(pack), /private-id|externalId|Seaside/);
  h.$('query').value = 'My route';
  await h.click('search');
  assert.match(h.text('results'), /No matching/);
  await h.click('clear');
  h.addRoute(entry);
  assert.equal((await h.output()).routes.length, 1);
  const remove = walk(h.$('selected-routes')).find(n => n.textContent === 'Remove route');
  await remove.click();
  assert.equal(h.$('copy').disabled, true);
  await h.click('search');
  assert.match(h.text('results'), /No matching/);
});

test('provider and external ID identify a selection even when watch matches overlap', async () => {
  const h = harness();
  const route = { provider: 'mountain-project', externalId: '42', name: 'Ridge', grade: '5.8',
    areaPoint: true, point: { lat: 37, lon: -119 }, location: 'Wall' };
  h.addRoute(route);
  assert.doesNotMatch(h.text('status'), /watch/i);
  assert.throws(() => h.addRoute({ ...route, location: 'East', point: { lat: 38, lon: -120 } }), /already selected/);
  h.addRoute({ ...route, externalId: '43', grade: '5.9' });
  assert.match(h.text('status'), /Added Ridge.*watch may combine/i);
  assert.equal(h.$('status').dataset.error, 'false');
  h.addRoute({ ...route, provider: 'openbeta' });
  assert.match(h.text('status'), /watch may combine/i);
  assert.equal(h.calls.confirms, 0);
  const pack = await h.output();
  assert.deepEqual(pack.routes.map(r => r.pitches[0].grade), ['5.8', '5.9', '5.8']);
  assert.deepEqual(pack.routes[0], pack.routes[2]);
  assert.doesNotMatch(JSON.stringify(pack), /externalId|provider/);
});
