import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { strapViews } from '../common/strap-view.js';

const key = 'climb-straps';
const address = index => index.toString(16).padStart(12, '0');
const device = (index, only = false) => ({ address: address(index), name: `Strap ${index}`, alias: '', only });
const prefs = (devices = [], selected = null) => ({ devices, selected });
function harness(saved) {
  const records = new Map(saved === undefined ? [] : [[key, typeof saved === 'string' ? saved : JSON.stringify(saved)]]);
  const calls = { reads: 0, writes: 0, scans: [], batteries: [], stops: 0, heartStops: 0, renders: 0 };
  const storage = {
    getItem(name) { assert.equal(name, key); calls.reads++; return records.get(name); },
    setItem(name, value) { assert.equal(name, key); calls.writes++; records.set(name, value); },
  };
  const p = Object.assign({}, strapViews, {
    alive: true, session: null, focusLost: false, view: 'home', dataStorage: storage,
    strap: {
      scan(onDevice, onEnd) { calls.scans.push({ onDevice, onEnd }); },
      battery(target, onEnd) { calls.batteries.push({ target, onEnd }); },
      stop() { calls.stops++; },
      connect() { throw Error('Manager does not subscribe to session HR'); },
      tick() { throw Error('Page owns controller ticks'); },
    },
    heart: { stop() { calls.heartStops++; } },
    buttons: [], texts: [],
    show(view) { this.view = view; this.render(); },
    render() {
      calls.renders++; this.buttons = []; this.texts = [];
      if (this.view === 'straps') this.strapsView();
    },
    text(value, y, size) { this.texts.push({ value, y, size }); },
    button(label, y, action, primary, x, width) { this.buttons.push({ label, y, action, primary, x, width }); },
  });
  return { p, records, storage, calls,
    click(label) { const button = p.buttons.find(item => item.label === label); assert.ok(button, label); button.action(); },
    row(suffix) { const button = p.buttons.find(item => item.label.endsWith(' · ' + suffix)); assert.ok(button, suffix); button.action(); },
    text() { return p.texts.map(item => item.value); },
    saved() { return JSON.parse(records.get(key)); },
  };
}

test('home launch is explicit, watch only never connects, and selection cache avoids reads on HR ticks', () => {
  const h = harness(prefs([device(1, true)], address(1))), { p, calls } = h;
  assert.deepEqual(p.selectedStrap(), { address: address(1), name: 'Strap 1', only: true });
  for (let i = 0; i < 100; i++) p.selectedStrap();
  assert.equal(calls.reads, 1); assert.equal(calls.scans.length, 0);
  const result = p.selectedStrap(); result.only = false; assert.equal(p.selectedStrap().only, true);
  p.openStraps(); assert.equal(p.view, 'straps'); assert.equal(calls.heartStops, 1); assert.equal(calls.scans.length, 0);
  h.click('Watch only'); assert.equal(p.selectedStrap(), null); const reads = calls.reads;
  for (let i = 0; i < 100; i++) p.selectedStrap(); assert.equal(calls.reads, reads);
  h.click('Back'); assert.equal(p.view, 'home');
  p.session = { phase: 'rest' }; p.openStraps(); assert.equal(p.view, 'home');
});

test('scan results are fresh, sanitized, bounded and paged, with no implicit save or selection', () => {
  const h = harness(), { p, calls } = h; p.openStraps(); h.click('Scan');
  assert.ok(h.text().includes('Wake your Bluetooth strap')); assert.ok(h.text().includes('Scanning…'));
  assert.equal(h.text().some(text => text.includes('0/12') || text.includes('Looking')), false);
  const scan = calls.scans[0]; scan.onDevice({ address: 'AA:BB', name: 'Invalid' });
  for (let i = 1; i <= 15; i++) scan.onDevice({ address: address(i), name: i === 1 ? '  Chest\u0000 strap  ' : `Strap ${i}` });
  assert.equal(p.strapResults.length, 12); assert.equal(p.strapResults[0].name, 'Chest strap');
  assert.equal(calls.writes, 0); assert.equal(p.selectedStrap(), null);
  h.click('More'); assert.ok(p.buttons.some(button => button.label.endsWith('0004')));
  scan.onEnd('Scan done'); assert.equal(p.strapRequest, null); h.click('Scan again');
  assert.equal(p.strapResults.length, 0); scan.onDevice(device(99)); assert.equal(p.strapResults.length, 0);
  assert.equal(calls.scans.length, 2);
});

test('Save & use commits one selection, Back returns to saved list, selected Done cleans and returns Home', () => {
  const h = harness(), { p, calls } = h; p.openStraps(); h.click('Scan'); calls.scans[0].onDevice(device(1));
  h.row('0001'); assert.equal(calls.stops, 1); assert.ok(h.text().includes('Save to connect during sessions'));
  h.click('Save & use'); assert.deepEqual(p.selectedStrap(), { address: address(1), name: 'Strap 1', only: false });
  assert.equal(p.strapOrigin, 'saved'); h.click('Back'); assert.equal(p.strapScreen, 'list');
  assert.equal(p.buttons.some(button => button.label === 'Scan again'), false); h.row('0001');
  assert.ok(p.buttons.some(button => button.label === 'Done')); assert.equal(p.buttons.some(button => button.label === 'Use strap'), false);
  const writes = calls.writes; h.click('Done'); assert.equal(p.view, 'home'); assert.equal(p.strapManagerActive, false); assert.equal(calls.writes, writes);
  assert.equal(h.saved().devices.length, 1);
});

test('saved unselected rows use explicit Use strap and retain independent fallback policies', () => {
  const h = harness(prefs([device(1, true), device(2)], address(1))), { p } = h; p.openStraps(); h.row('0002');
  h.click('Use strap'); assert.equal(p.selectedStrap().address, address(2)); assert.equal(p.selectedStrap().only, false);
  h.click('Watch fallback'); assert.equal(p.selectedStrap().only, true); assert.ok(h.text().includes('No HR if strap signal is missing'));
  h.click('Strap only'); assert.equal(p.selectedStrap().only, false); h.click('Back'); h.click('Watch only');
  assert.equal(p.selectedStrap(), null); assert.equal(h.saved().devices[0].only, true);
});

test('known strict selection survives failed reads, failed writes and silent writes without false success', () => {
  for (const failure of ['throw', 'silent', 'readback']) {
    const h = harness(prefs([device(1, true)], address(1))), { p, storage } = h; p.openStraps();
    if (failure === 'throw') storage.setItem = () => { throw Error('Full'); };
    if (failure === 'silent') storage.setItem = () => {};
    if (failure === 'readback') storage.getItem = () => { throw Error('Read failed'); };
    h.click('Watch only'); assert.equal(p.selectedStrap().only, true); assert.equal(p.selectedStrap().address, address(1));
    assert.ok(h.text().includes('Could not save strap settings'));
  }
  const h = harness(prefs([device(1, true)], address(1))); h.p.selectedStrap();
  h.storage.getItem = () => { throw Error('Read failed'); }; h.p.openStraps();
  assert.equal(h.p.selectedStrap().only, true); assert.ok(h.text().includes('Saved strap settings unavailable'));
});

test('invalid cache is never auto-written and explicit watch-only can repair it', () => {
  const invalid = ['broken', [], prefs([device(1), device(1)]), prefs([device(1)], address(2)),
    prefs([{ ...device(1), address: 'ABCDEF123456' }]), prefs([{ ...device(1), name: 'Bad\nname' }]),
    prefs([{ ...device(1), alias: 'A'.repeat(13) }]), prefs([{ ...device(1), only: 'true' }]), prefs(Array.from({ length: 6 }, (_, i) => device(i + 1)))];
  for (const raw of invalid) {
    const h = harness(raw); assert.equal(h.p.selectedStrap(), null); assert.equal(h.calls.writes, 0);
    h.p.openStraps(); assert.ok(h.text().includes('Saved strap settings unavailable')); h.click('Watch only');
    assert.deepEqual(h.saved(), { selected: null, devices: [] });
  }
});

test('battery is single flight with explicit progress, result, unavailable states and no stale callback', () => {
  const h = harness(prefs([device(1)], address(1))), { p, calls } = h; p.openStraps(); h.row('0001'); h.click('Battery');
  assert.equal(calls.batteries.length, 1); assert.equal(calls.batteries[0].target, address(1)); assert.ok(h.text().includes('Checking battery…'));
  h.click('Checking…'); assert.equal(calls.batteries.length, 1); assert.equal(calls.stops, 0);
  calls.batteries[0].onEnd('Battery 75%'); assert.ok(h.text().includes('Battery 75%'));
  h.click('Battery'); const pending = calls.batteries[1]; h.click('Back'); assert.equal(calls.stops, 1);
  const renders = calls.renders; pending.onEnd('Battery 5%'); assert.equal(calls.renders, renders);
  h.row('0001'); p.strap.battery = () => { throw Error('Unavailable'); }; h.click('Battery'); assert.ok(h.text().includes('Unavailable'));
});

test('alias picker limits to twelve characters, reset and save update cache with visible failure feedback', () => {
  const h = harness(prefs([device(1, true)], address(1))), { p, storage } = h; p.openStraps(); h.row('0001'); h.click('Rename');
  for (let i = 0; i < 13; i++) h.click('Add');
  assert.equal(p.strapAlias, 'A'.repeat(12)); assert.ok(h.text().includes('Alias limit 12'));
  h.click('Delete'); assert.equal(p.strapAlias.length, 11); h.click('Reset alias'); h.click('Add'); h.click('Next'); h.click('Add');
  h.click('Save'); assert.equal(p.selectedStrap().name, 'AB'); assert.equal(p.selectedStrap().only, true);
  h.click('Rename'); h.click('Reset alias'); h.click('Save'); assert.equal(p.selectedStrap().name, 'Strap 1');
  h.click('Rename'); h.click('Add'); storage.setItem = () => {}; h.click('Save');
  assert.equal(p.strapScreen, 'rename'); assert.ok(h.text().includes('Could not save strap settings')); assert.equal(p.selectedStrap().name, 'Strap 1');
});

test('five saved straps require Forget confirmation and Cancel keeps strict selection', () => {
  const h = harness(prefs(Array.from({ length: 5 }, (_, i) => device(i + 1, true)), address(1))), { p, calls } = h;
  p.openStraps(); h.click('More'); assert.ok(p.buttons.some(button => button.label.endsWith('0004'))); h.click('More');
  h.click('Scan'); calls.scans[0].onDevice(device(6)); h.row('0006');
  assert.ok(h.text().includes('5 saved · forget one first')); assert.equal(p.buttons.some(button => button.label === 'Save & use'), false);
  p.backStraps(); p.backStraps(); h.row('0001'); h.click('Forget'); assert.ok(h.text().includes('HR returns to watch only'));
  h.click('Cancel'); assert.equal(p.selectedStrap().only, true); h.click('Forget'); h.click('Forget');
  assert.equal(h.saved().devices.length, 4); assert.equal(p.selectedStrap(), null);
});

test('cleanup and revision guards reject stale scan, battery and button callbacks without rendering', () => {
  for (const change of ['back', 'focus', 'destroy', 'session']) {
    const h = harness(), { p, calls } = h; p.openStraps(); const staleButton = p.buttons.find(button => button.label === 'Scan').action;
    p.render(); staleButton(); assert.equal(calls.scans.length, 0); h.click('Scan'); const scan = calls.scans[0];
    if (change === 'back') p.backStraps();
    else { if (change === 'focus') p.focusLost = true; if (change === 'destroy') p.alive = false; if (change === 'session') p.session = { phase: 'rest' }; p.closeStraps(); }
    const renders = calls.renders; scan.onDevice(device(1)); scan.onEnd('Scan done');
    assert.equal(calls.renders, renders); assert.equal(p.strapResults.length, 0); assert.equal(calls.stops, 1);
    p.closeStraps(); assert.equal(calls.stops, 1);
  }
});

test('single-page and empty views stay concise and long or colliding names preserve identifying suffixes', () => {
  const h = harness(), { p, calls } = h; p.openStraps(); assert.ok(h.text().includes('Up to 5 saved straps'));
  assert.equal(h.text().some(text => text.includes('1/1')), false); h.click('Scan');
  assert.equal(h.text().some(text => text.includes('0/12')), false); calls.scans[0].onEnd('Scan done');
  assert.ok(h.text().includes('No straps found')); assert.equal(h.text().includes('Scan done'), false); assert.ok(p.buttons.some(button => button.label === 'Scan again'));
  h.click('Scan again'); calls.scans[1].onDevice({ address: 'aa0011223344', name: 'WWWWWWWWWWWWWWWWWWWWWWWW' });
  calls.scans[1].onDevice({ address: 'bb0011223344', name: 'WWWWWWWWWWWWWWWWWWWWWWWW' });
  const labels = p.buttons.filter(button => button.label.includes(' · ')).map(button => button.label);
  assert.equal(new Set(labels).size, 2); assert.ok(labels.some(label => label.endsWith('aa0011223344')));
  assert.ok(labels.some(label => label.endsWith('bb0011223344'))); assert.ok(labels.every(label => label.length <= 19));
  assert.equal(h.text().some(text => text.includes('1/1') || /HRS|advertisement/.test(text)), false);
  const source = readFileSync(new URL('../common/strap-view.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /@zos|LocalStorage|setTimeout|setInterval|request\(/);
});

test('rendered rows and controls fit round-screen clamps and selected Done cancels an owned battery request', () => {
  const h = harness(prefs([device(1)], address(1))), { p, calls } = h; p.openStraps(); h.row('0001'); h.click('Battery');
  const clamp = button => {
    const vertical = Math.max(Math.abs(button.y - 240), Math.abs(button.y + 52 - 240));
    const half = Math.sqrt(Math.max(0, 240 * 240 - vertical * vertical)) - 3;
    const x = Math.max(button.x, Math.ceil(240 - half));
    return { ...button, x, width: Math.min(button.width, Math.floor(240 + half) - x) };
  };
  const buttons = p.buttons.map(clamp);
  buttons.forEach(button => assert.ok(button.width >= 95));
  for (const y of new Set(buttons.map(button => button.y))) {
    const row = buttons.filter(button => button.y === y).sort((a, b) => a.x - b.x);
    for (let i = 1; i < row.length; i++) assert.ok(row[i - 1].x + row[i - 1].width <= row[i].x);
  }
  h.click('Done'); assert.equal(p.view, 'home'); assert.equal(calls.stops, 1); assert.equal(p.strapRequest, null);
});
