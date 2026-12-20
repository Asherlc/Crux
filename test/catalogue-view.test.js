import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountCatalogue } from '../.tools/catalogue-view.js';

const fragment = readFileSync(new URL('../.tools/catalogue-panel.html', import.meta.url), 'utf8');
const ids = html => [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
const route = { provider: 'openbeta', externalId: 'r1', name: 'West Wall', grade: '5.9',
  location: 'Valley', point: { lat: 37, lon: -119 }, areaPoint: false };
const privateRoute = { ...route, provider: 'thecrag', name: 'Private route', location: '', point: null };
const response = data => ({ ok: !data.error, json: async () => data });

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.handlers = {}; this.style = {}; this.value = this.textContent = ''; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this[name] = value; }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  emit(type) { return this.handlers[type]?.(); }
  click() { if (!this.disabled) return this.emit('click'); }
  set innerHTML(value) { assert.fail('Unsafe HTML'); }
}
const walk = node => [node, ...node.children.flatMap(walk)];
function harness(...replies) {
  const nodes = new Map(ids(fragment).map(id => [id, new Element()]));
  const $ = id => nodes.get('catalogue-' + id);
  const calls = [], added = [], win = new Element();
  win.fetch = (url, options) => {
    calls.push({ url, ...options });
    const reply = replies.shift();
    return typeof reply === 'function' ? reply() : response(reply);
  };
  $('mode').value = 'areas';
  $('page').value = '1';
  $('radius').value = '5000';
  mountCatalogue({ defaultView: win, getElementById: id => nodes.get(id), createElement: tag => new Element(tag) }, entry => {
    if (added.length) throw Error('Map full.');
    added.push(entry);
  });
  const mode = value => { $('mode').value = value; $('mode').emit('change'); };
  const row = (index = 0) => walk($('results').children[index]);
  return { $, calls, added, win, mode, search: () => $('search').click(),
    button: index => row(index).find(el => el.tag === 'button'),
    inputs: index => row(index).filter(el => el.tag === 'input'),
    text: () => walk($('results')).map(el => el.textContent).join(' ') };
}

test('fragment is opt-in, scriptless and distinct from the bundled book', () => {
  const all = ids(fragment + readFileSync(new URL('../.tools/routes.html', import.meta.url), 'utf8'));
  assert.equal(new Set(all).size, all.length);
  assert.doesNotMatch(fragment, /<script|<form|<details[^>]*\bopen\b/i);
  assert.match(fragment, /id="catalogue-key" type="password" autocomplete="off"/);
  const h = harness();
  h.mode('nearby'); h.mode('logbook'); h.mode('areas');
  assert.equal(h.calls.length, 0);
});

test('KAYA mode keeps the climb name visible and renders mixed outdoor results read only', async () => {
  const rows = [
    { provider: 'kaya', externalId: '31', name: 'Supercrack', grade: '5.10a', location: 'Way Rambo', point: { lat: 38.1, lon: -109.6 } },
    { provider: 'kaya', externalId: '32', name: 'Supercrack', grade: 'V4', kind: 'boulder', location: 'Way Rambo', point: null, readOnly: true }
  ];
  const h = harness({ routes: rows, notice: 'Partial KAYA results.' });
  h.mode('kaya');
  assert.equal(h.$('areas').hidden, false);
  assert.equal(h.$('name-label').textContent, 'Climb name');
  assert.equal(h.$('name').placeholder, 'e.g. Supercrack');
  h.$('name').value = ' Supercrack ';
  await h.search();
  assert.deepEqual(JSON.parse(h.calls[0].body), { action: 'kaya', name: 'Supercrack' });
  assert.match(h.$('count').textContent, /2 climbs/);
  assert.match(h.text(), /KAYA · YDS 5.10a.*Way Rambo.*KAYA · V4.*Boulder.*Way Rambo/);
  assert.equal(walk(h.$('results').children[1]).some(el => el.tag === 'button'), false);
  h.button(0).click();
  assert.equal(h.added.length, 1);
});

test('explicit area and direct route lookups, text-only results, published guide and add rejection', async () => {
  const area = { provider: 'mountain-project', id: '42', name: '<b>Rock</b>', location: 'West', point: route.point };
  const guided = { ...route, provider: area.provider, areaPoint: true, guide: ['5.7', '5.9'] };
  const h = harness({ areas: [area], notice: 'Partial' }, { routes: [guided, route], notice: 'Direct routes.' });
  h.$('name').value = ' Rock ';
  await h.search();
  assert.equal(h.$('status').textContent, 'Partial');
  assert.match(h.text(), /<b>Rock<\/b>.*Mountain Project.*Area point/);
  const first = h.button();
  await first.click();
  await first.click();
  assert.deepEqual(h.calls.map(call => JSON.parse(call.body)), [
    { action: 'areas', name: 'Rock' }, { action: 'routes', provider: 'mountain-project', id: '42' }
  ]);
  for (const call of h.calls) {
    assert.equal(call.url, '/catalogue');
    assert.equal(call.method, 'POST');
    assert.deepEqual(call.headers, { 'Content-Type': 'application/json' });
    assert.ok(call.signal instanceof AbortSignal);
  }
  assert.match(h.text(), /YDS 5.9.*Area point.*5.7 → 5.9.*OpenBeta.*Route point/);
  assert.equal(h.added.length, 0);
  h.button().click();
  assert.deepEqual(h.added, [guided]);
  h.button(1).click();
  assert.match(h.text(), /Map full/);
});

test('nearby requires decimal coordinates, a valid fix and a supported metre radius', async () => {
  const h = harness({ areas: [], notice: 'OpenBeta' });
  h.mode('nearby');
  for (const [lat, lon, radius] of [['', '20', '1000'], ['0', '0', '5000'], ['1e1', '0', '1000'],
    ['91', '0', '5000'], ['10', '-181', '25000'], ['10', '-10', '10'], ['37.5', '-119', '25000']]) {
    h.$('lat').value = lat; h.$('lon').value = lon; h.$('radius').value = radius;
    await h.search();
  }
  assert.deepEqual(h.calls.map(call => JSON.parse(call.body)), [{ action: 'nearby', lat: 37.5, lon: -119, radius: 25000 }]);
  assert.match(h.$('count').textContent, /No areas/);
});

test('private results need a separate manual fix per route and never trigger public lookups', async () => {
  const h = harness({ routes: [{ ...privateRoute, notes: 'secret', account: 'user42' }, privateRoute], notice: 'Private page' });
  h.mode('logbook');
  h.$('key').value = 'sample';
  h.$('page').value = '0';
  await h.search();
  assert.equal(h.calls.length, 0);
  h.$('page').value = '2';
  const pending = h.search();
  assert.equal(h.$('key').value, '');
  await pending;
  assert.match(h.text(), /theCrag.*No point/);
  assert.doesNotMatch(h.text(), /secret|user42|sample/);
  const [lat, lon] = h.inputs();
  for (const [a, b] of [['', '12'], ['0', '0'], ['1', '200'], ['1e1', '2']]) {
    lat.value = a; lon.value = b; h.button().click();
    assert.equal(h.added.length, 0);
  }
  lat.value = '38.5'; lon.value = '-112';
  h.button(1).click();
  assert.equal(h.added.length, 0);
  h.button().click();
  assert.deepEqual(h.added, [{ ...privateRoute, point: { lat: 38.5, lon: -112 } }]);
  assert.deepEqual(h.calls.map(call => JSON.parse(call.body)), [{ action: 'logbook', key: 'sample', page: 2 }]);
});

test('paging and filtering stay bounded and local, new requests erase previous private results', async () => {
  const routes = Array.from({ length: 18 }, (_, i) => ({ ...privateRoute, name: 'Private ' + i }));
  const h = harness({ routes, notice: 'Private' }, { error: 'Access denied.' });
  h.mode('logbook'); h.$('key').value = 'sample'; await h.search();
  assert.equal(h.$('results').children.length, 5);
  h.$('next').click(); assert.match(h.text(), /Private 5/);
  h.$('previous').click(); assert.match(h.text(), /Private 0/);
  h.$('filter').value = 'PRIVATE 17 5.9'; h.$('filter').emit('input');
  assert.equal(h.$('results').children.length, 1);
  assert.match(h.text(), /Private 17/);
  assert.equal(h.calls.length, 1);
  const stale = h.button();
  h.$('key').value = 'again';
  const pending = h.search();
  assert.equal(h.text(), ''); assert.equal(h.$('filter').value, '');
  stale.click(); assert.equal(h.added.length, 0);
  await pending;
  assert.equal(h.$('status').textContent, 'Access denied.');
});

test('cancel, replacement and pagehide abort requests and ignore late responses', async () => {
  for (const action of ['clear', 'replace', 'pagehide']) {
    let resolve;
    const h = harness(() => new Promise(done => { resolve = done; }), { areas: [], notice: 'New' });
    h.mode('logbook'); h.$('key').value = 'sample';
    const pending = h.search();
    h.$('key').value = 'new secret';
    if (action === 'clear') h.$('clear').click();
    if (action === 'replace') { h.mode('areas'); h.$('name').value = 'West'; await h.search(); }
    if (action === 'pagehide') h.win.emit('pagehide');
    assert.ok(h.calls[0].signal.aborted);
    assert.equal(h.$('key').value, '');
    resolve(response({ routes: [privateRoute], notice: 'Old' }));
    await pending;
    assert.equal(h.text(), '');
    assert.equal(h.$('status').textContent, action === 'replace' ? 'New' : '');
  }
});

test('pagehide clears displayed logbook data and transport failures stay generic', async () => {
  const h = harness({ routes: [privateRoute], notice: 'Private' }, () => { throw Error('secret'); });
  h.mode('logbook'); h.$('key').value = 'sample'; await h.search();
  assert.match(h.text(), /Private/);
  h.win.emit('pagehide');
  assert.equal(h.text(), ''); assert.equal(h.$('status').textContent, '');
  h.$('key').value = 'secret'; await h.search();
  assert.match(h.$('status').textContent, /unavailable/);
  assert.doesNotMatch(h.$('status').textContent, /secret/);
});
