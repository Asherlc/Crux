import { mapPoint } from '../common/watch-gps.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validFix, rangeTo } from '../common/outdoor.js';
import { gradeRank } from '../common/grades.js';
import { preferCrag, routeSignature, bookGuide, routeMatches } from '../common/watch-gps.js';

const source = readFileSync(new URL('../common/book-view.js', import.meta.url), 'utf8');
const readerSource = readFileSync(new URL('../common/route-book.js', import.meta.url), 'utf8');
const origin = { lat: 40, lon: -105 };
const reference = (name = 'Alpine route', grade = '5.9', lon = -105, location = 'Colorado / North face') => ({ name, grade, point: { lat: 40, lon }, location });
function harness(rows = [reference()], options = {}) {
  const calls = { opens: 0, lookups: [], ranges: 0, ranks: 0, cache: 0, prepared: [], chosen: [], committed: [] };
  let damaged = false;
  const nearbySectors = point => { calls.opens++; if (damaged) throw Error('Missing sector'); return rows.map(row => ({ name: row.name, point: row.point, location: row.location,
    pitches: row.pitches || [{ discipline: 'rock', system: row.system || 'YDS', grade: row.grade }] })); };
  const nearbyBook = new Function('nearbySectors', 'validFix', 'rangeTo', 'gradeRank', 'routeMatches',
    readerSource.replace(/^import .*;\n/gm, '').replace('export function nearbyBook', 'function nearbyBook') + '\nreturn nearbyBook;')(
      nearbySectors, validFix, rangeTo, gradeRank, routeMatches);
  const views = new Function('Geolocation', 'nearbyBook', 'validFix', 'rangeTo', 'gradeRank', 'preferCrag', 'routeSignature', 'mapPoint',
    source.replace(/^import .*;\n/gm, '').replace('export const bookViews', 'const bookViews') + '\nreturn bookViews;')(
      options.Geolocation, (point, matches) => { calls.lookups.push({ ...point }); return nearbyBook(point, matches); }, validFix, (a, b) => { calls.ranges++; return rangeTo(a, b); }, (...args) => { calls.ranks++; return gradeRank(...args); }, preferCrag, routeSignature, mapPoint);
  const p = Object.assign({}, views, {
    alive: true, view: 'sectors', session: null, setup: { mode: 'Outdoor' }, gpsEnabled: false, fix: null,
    mapArea: { name: 'Saved crag', routes: [{ point: { ...origin } }], approach: [] }, mapTarget: null,
    texts: [], buttons: [], renders: 0, routePrompt: null,
    liveFix() { return this.fix; },
    readAreaCache() { calls.cache++; },
    prepareRoute(route) { calls.prepared.push(route); this.show('setup'); },
    chooseRoute(route, manual) { calls.chosen.push({ route, manual }); this.show('live'); },
    commitRouteStart(route, switching) { calls.committed.push({ route, switching }); this.show('live'); },
    show(view) { if (this.view === 'book' && view !== 'book') this.closeBook(); this.view = view; this.render(); },
    render() { this.renders++; this.texts = []; this.buttons = []; if (this.view === 'book') this.bookView(); },
    text(value, y, size = 24) { this.texts.push({ value, y, h: size + 14 }); },
    button(label, y, action, primary = false, x = 78, w = 324, size = 24) {
      const half = Math.sqrt(240 * 240 - Math.max(Math.abs(y - 240), Math.abs(y + 52 - 240)) ** 2) - 3;
      x = Math.max(x, Math.ceil(240 - half)); w = Math.min(w, Math.floor(240 + half) - x);
      this.buttons.push({ label, y, action, primary, x, w, size });
    }, ...options
  });
  return { p, calls,
    text() { return p.texts.map(text => text.value).join('\n'); },
    click(label) { const b = p.buttons.find(button => button.label === label); assert.ok(b, label); return b.action(); },
    pick(index = 0) { const b = p.buttons.filter(button => [157, 215, 273].includes(button.y))[index]; assert.ok(b); return b.action(); },
    damage(value = true) { damaged = value; },
    auto(prompt = false, switching = false) {
      p.session = { mode: 'Outdoor', phase: switching ? 'climb' : 'rest', startedAt: 1, current: switching ? { startedAt: 2 } : null,
        gps: { pins: [] }, selectedRoute: { untouched: true } };
      p.view = prompt ? 'routePrompt' : 'live'; p.gpsEnabled = true; p.fix = { ...origin };
      p.routePrompt = prompt ? { session: p.session, phase: p.session.phase, current: p.session.current } : null;
      return p.openBook({ rows: nearbyBook(p.fix), switching, prompt: p.routePrompt });
    }
  };
}
function layout(p) {
  for (const button of p.buttons) {
    assert.ok(button.y >= 0 && button.y + 52 <= 480);
    assert.ok(button.w >= button.label.length * 10, button.label + ' too narrow');
    for (const x of [button.x, button.x + button.w]) for (const y of [button.y, button.y + 52]) assert.ok((x - 240) ** 2 + (y - 240) ** 2 <= 240 ** 2);
    for (const text of p.texts) assert.ok(text.y + text.h <= button.y || button.y + 52 <= text.y, text.value + ' overlaps ' + button.label);
  }
  for (let i = 0; i < p.texts.length; i++) {
    const a = p.texts[i];
    for (const b of p.texts.slice(i + 1)) assert.ok(a.y + a.h <= b.y || b.y + b.h <= a.y, a.value + ' overlaps ' + b.value);
  }
  for (let i = 0; i < p.buttons.length; i++) {
    const a = p.buttons[i];
    for (const b of p.buttons.slice(i + 1)) assert.ok(a.y + 52 <= b.y || b.y + 52 <= a.y || a.x + a.w <= b.x || b.x + b.w <= a.x);
  }
}
const summary = row => ({ name: row.name, point: { ...row.point }, pitches: [{ discipline: 'rock', system: 'YDS', grade: row.grade }] });

test('manual setup lookup is explicit offline work and prepares only a confirmed summary', () => {
  const row = reference(), h = harness([row]);
  const before = JSON.stringify(h.p.setup);
  assert.equal(h.p.openBook(), true);
  assert.equal(h.p.view, 'book'); assert.equal(h.calls.cache, 1); assert.equal(h.calls.opens, 0);
  layout(h.p);
  h.click('Map · Saved crag');
  assert.equal(h.calls.opens, 1);
  assert.match(h.text(), /Map · Saved crag/);
  assert.deepEqual(h.calls.prepared, []);
  h.pick();
  assert.match(h.text(), /Alpine route[\s\S]*5.9 YDS[\s\S]*Colorado \/ North face/);
  assert.match(h.text(), /Approximate · overall grade only/);
  layout(h.p);
  h.click('Prepare route');
  assert.deepEqual(h.calls.prepared, [summary(row)]);
  assert.equal(h.p.bookPicker, null); assert.equal(h.p.view, 'setup');
  assert.equal(JSON.stringify(h.p.setup), before);
});

test('manual locations prefer map target then first route then last approach and retain explicit origins', () => {
  for (const source of ['target', 'route', 'approach']) {
    const h = harness();
    if (source === 'target') h.p.mapTarget = { name: 'Chosen point', point: { ...origin } };
    if (source === 'approach') h.p.mapArea = { name: 'Approach pack', routes: [], approach: [[-105.1, 40], [-105, 40]] };
    h.p.openBook();
    const label = source === 'target' ? 'Target · Chosen point' : source === 'route' ? 'Map · Saved crag' : 'Approach · Approach pack';
    h.click(label);
    assert.deepEqual(h.calls.lookups, [origin]);
    assert.ok(h.p.texts.some(text => text.value === label));
  }
});

test('manual live GPS is refreshed on selection, map changes never silently switch origin', () => {
  const h = harness(); h.p.session = { mode: 'Outdoor', phase: 'rest', current: null }; h.p.gpsEnabled = true; h.p.fix = { ...origin };
  h.p.openBook(); h.p.fix = null; h.click('Use GPS');
  assert.match(h.text(), /Waiting for GPS/);
  assert.equal(h.calls.opens, 0);
  h.p.fix = { ...origin }; h.click('Use GPS');
  assert.match(h.text(), /Live GPS · opening fix/);
  h.click('Back');
  h.p.mapArea.routes[0].point.lon = -106;
  h.click('Map · Saved crag');
  assert.match(h.text(), /Map point changed/);
  assert.equal(h.calls.lookups.length, 1);
});

test('manual Outdoor rest uses chooseRoute while other session phases stay read-only', () => {
  for (const phase of ['rest', 'climb', 'paused', 'approach']) {
    const h = harness();
    h.p.session = { mode: 'Outdoor', phase, current: phase === 'climb' ? {} : null, gps: { pins: [] }, selectedRoute: { keep: true } };
    const before = JSON.stringify(h.p.session);
    h.p.openBook(); h.click('Map · Saved crag'); h.pick(); layout(h.p);
    if (phase === 'rest') {
      h.click('Use route'); assert.deepEqual(h.calls.chosen, [{ route: summary(reference()), manual: true }]);
    } else {
      assert.equal(h.p.buttons.some(button => ['Use route', 'Prepare route', 'Start route'].includes(button.label)), false);
      assert.match(h.text(), /Preview only/);
    }
    assert.equal(JSON.stringify(h.p.session), before);
    assert.equal(h.calls.committed.length, 0);
  }
});

test('automatic prompt snapshots fresh hits without starting until explicit confirmation', () => {
  const h = harness();
  assert.equal(h.auto(true), true);
  const prompt = h.p.routePrompt;
  const before = JSON.stringify(h.p.session);
  assert.equal(h.calls.committed.length, 0); layout(h.p);
  h.pick(); layout(h.p);
  h.click('Start route');
  assert.deepEqual(h.calls.committed, [{ route: summary(reference()), switching: false }]);
  assert.equal(h.p.view, 'live'); assert.equal(h.p.bookPicker, null);
  assert.equal(h.p.routePrompt, prompt);
  assert.equal(JSON.stringify(h.p.session), before);
});

test('automatic confirmation checks new GPS and distance, never choosing after GPS loss or moving away', () => {
  for (const point of [null, { lat: 95, lon: -105 }, { lat: 40.01, lon: -105 }]) {
    const h = harness(); h.auto(); h.pick(); h.p.fix = point;
    h.click('Start route');
    assert.equal(h.calls.committed.length, 0);
    assert.match(h.text(), point && validFix(point) ? /beyond 150 m/ : /Fresh GPS/);
    layout(h.p);
    h.click('Unlisted'); assert.deepEqual(h.calls.committed, [{ route: null, switching: false }]);
  }
});

test('automatic switching commits the supplied summary without touching the current attempt beforehand', () => {
  const h = harness(); assert.equal(h.auto(true, true), true);
  const current = h.p.session.current;
  h.pick(); assert.equal(h.p.session.current, current);
  h.click('Start route');
  assert.equal(h.calls.committed[0].switching, true);
  assert.equal(h.p.session.current, current);
});

test('automatic entry without a fresh nearby fix or correct prompt does nothing', () => {
  const h = harness();
  h.p.view = 'live'; h.p.session = { mode: 'Outdoor', phase: 'rest', current: null }; h.p.gpsEnabled = true;
  for (const fix of [null, { lat: 95, lon: -105 }, { lat: 41, lon: -105 }]) {
    h.p.fix = fix;
    assert.equal(h.p.openBook({ rows: [reference()] }), false);
    assert.equal(h.p.view, 'live');
  }
  h.p.fix = { ...origin };
  assert.equal(h.p.openBook({ rows: [reference()], prompt: { session: h.p.session, current: null, phase: 'rest' } }), false);
  assert.equal(h.calls.committed.length, 0);
});

test('Back returns to the captured prompt, live or setup and close has no render side effects', () => {
  for (const prompt of [true, false]) {
    const h = harness(); h.auto(prompt);
    const ownerPrompt = h.p.routePrompt;
    h.pick(); h.click('Back'); assert.equal(h.p.view, 'book');
    h.click('Back');
    assert.equal(h.p.view, prompt ? 'routePrompt' : 'live');
    assert.equal(h.p.routePrompt, ownerPrompt); assert.equal(h.p.bookPicker, null);
  }
  const h = harness(); h.p.openBook(); h.click('Map · Saved crag'); h.click('Back');
  assert.equal(h.p.bookPicker.level, 'origin');
  h.click('Back'); assert.equal(h.p.view, 'setup');
  h.p.openBook(); const renders = h.p.renders; h.p.closeBook();
  assert.equal(h.p.renders, renders); assert.equal(h.p.bookPicker, null);
});

test('rows remain hardest-first and all dense results are reachable three at a time', () => {
  const rows = Array.from({ length: 40 }, (_, i) => reference('Route ' + i, i % 2 ? '5.10a' : '5.8'));
  const h = harness(rows); h.p.openBook(); h.click('Map · Saved crag');
  assert.equal(h.p.bookPicker.rows[0].grade, '5.10a');
  const names = new Set();
  for (let page = 0; page < 14; page++) {
    h.p.buttons.filter(button => [157, 215, 273].includes(button.y)).forEach(button => names.add(button.label));
    layout(h.p); h.click('Next');
  }
  assert.equal(names.size, 40); assert.equal(h.p.bookPicker.page, 0);
  assert.equal(h.calls.lookups.length, 1);
});

test('native name prefix and exact grade filters combine and reset without new sector reads', () => {
  const h = harness([reference('Alpine route', '5.10a'), reference('Another route', '5.8'), reference('Beta route', '5.10a')]);
  h.p.openBook(); h.click('Map · Saved crag'); h.click('Name'); layout(h.p);
  h.click('ABCDEF'); layout(h.p); h.click('A'); h.click('Done');
  assert.equal(h.p.bookPicker.filter, 'A');
  h.click('Grade'); layout(h.p); h.click('5.10a');
  assert.equal(h.p.buttons.filter(button => [157, 215, 273].includes(button.y)).length, 1);
  h.pick(); assert.match(h.text(), /Alpine route/); h.click('Back');
  h.click('Name · A'); h.click('Delete'); h.click('Done');
  h.click('5.10a'); h.click('All grades');
  assert.equal(h.p.bookPicker.grade, ''); assert.equal(h.p.bookPicker.filter, '');
  assert.equal(h.calls.lookups.length, 1);
});

test('Unlisted remains visible through automatic name grade and detail screens', () => {
  for (const screen of ['list', 'groups', 'letters', 'grades', 'detail']) {
    const h = harness(); h.auto();
    if (screen === 'groups' || screen === 'letters') h.click('Name');
    if (screen === 'letters') h.click('ABCDEF');
    if (screen === 'grades') h.click('Grade');
    if (screen === 'detail') h.pick();
    layout(h.p); h.click('Unlisted');
    assert.deepEqual(h.calls.committed, [{ route: null, switching: false }], screen);
  }
});

test('missing locations empty matches and sector errors keep clear paths back without network', () => {
  const h = harness([], { mapArea: null });
  h.p.session = { mode: 'Outdoor', phase: 'rest', current: null }; h.p.gpsEnabled = true;
  h.p.openBook(); layout(h.p); assert.match(h.text(), /Search within 150 m/);
  h.click('Use GPS'); assert.equal(h.calls.opens, 0);
  h.p.gpsEnabled = true; h.p.fix = { ...origin }; h.click('Use GPS');
  assert.match(h.text(), /No routes within 150 m/); layout(h.p); h.click('Back'); h.click('Back');
  assert.equal(h.p.view, 'gps');
  const broken = harness(); broken.damage(); broken.p.openBook(); broken.click('Map · Saved crag');
  assert.match(broken.text(), /Routes unavailable/); layout(broken.p);
  assert.equal(broken.calls.prepared.length, 0);
});

test('stale automatic actions reject changed owner phase current prompt focus view and revision', () => {
  for (const change of ['session', 'setup', 'phase', 'current', 'prompt', 'prompt fields', 'startedAt', 'focus', 'foreground', 'destroy', 'leave', 'render', 'close']) {
    const h = harness(); h.auto(true); h.pick();
    const old = h.p.buttons.find(button => button.label === 'Start route').action;
    if (change === 'session') h.p.session = { ...h.p.session };
    if (change === 'setup') h.p.setup = { ...h.p.setup };
    if (change === 'phase') h.p.session.phase = 'paused';
    if (change === 'current') h.p.session.current = {};
    if (change === 'prompt') h.p.routePrompt = { ...h.p.routePrompt };
    if (change === 'prompt fields') h.p.routePrompt.current = {};
    if (change === 'startedAt') h.p.session.startedAt = 1000;
    if (change === 'focus') h.p.focusLost = true;
    if (change === 'foreground') h.p.foreground = () => false;
    if (change === 'destroy') h.p.alive = false;
    if (change === 'leave') h.p.show('live');
    if (change === 'render') h.p.render();
    if (change === 'close') h.p.closeBook();
    const renders = h.p.renders;
    old(); assert.equal(h.calls.committed.length, 0, change); assert.equal(h.p.renders, renders, change);
  }
});

test('stale manual setup phase and Back callbacks cannot affect a replacement owner', () => {
  for (const change of ['setup', 'session', 'mode']) {
    const h = harness(); h.p.openBook(); h.click('Map · Saved crag'); h.pick();
    const old = h.p.buttons.find(button => button.label === 'Prepare route').action;
    const back = h.p.buttons.find(button => button.label === 'Back').action;
    if (change === 'setup') h.p.setup = { mode: 'Outdoor' };
    if (change === 'session') h.p.session = { mode: 'Outdoor', phase: 'rest' };
    if (change === 'mode') h.p.setup.mode = 'Boulder';
    const renders = h.p.renders; old(); back(); h.p.backBook();
    assert.equal(h.p.renders, renders); assert.equal(h.calls.prepared.length, 0); assert.equal(h.p.bookPicker, null);
  }
});

test('book actions never reuse previous callbacks after reopening and refuse wrong manual entry', () => {
  const h = harness(); h.p.openBook();
  const old = h.p.buttons.find(button => button.label === 'Map · Saved crag').action;
  h.p.backBook(); h.p.openBook(); const renders = h.p.renders; old();
  assert.equal(h.p.renders, renders); assert.equal(h.calls.lookups.length, 0);
  h.p.backBook(); h.p.view = 'home'; assert.equal(h.p.openBook(), false);
  h.p.view = 'sectors'; h.p.setup.mode = 'Indoor'; assert.equal(h.p.openBook(), false);
});

test('long reference names remain complete and every control fits the round display', () => {
  for (const length of [18, 36, 72, 73, 120]) {
    const name = 'W'.repeat(length), h = harness([reference(name)]);
    h.auto(); layout(h.p); h.pick(); layout(h.p);
    assert.equal(h.p.texts.filter(text => text.y >= 80 && text.y < 224).map(text => text.value).join(''), name);
    assert.equal(h.calls.committed.length, 0);
  }
});


test('list and grade footer distinguish singular from plural', () => {
  for (const count of [1, 2]) {
    const h = harness(Array.from({ length: count }, (_, i) => reference('Route ' + i, i ? '5.10a' : '5.9')));
    h.p.openBook(); h.click('Map · Saved crag');
    assert.ok(h.p.texts.some(text => text.value === count + (count === 1 ? ' route' : ' routes')));
    layout(h.p); h.click('Grade');
    assert.ok(h.p.texts.some(text => text.value === count + (count === 1 ? ' grade' : ' grades') + ' · 1/1'));
    layout(h.p);
  }
});

test('the roped finder excludes Boulder and fits the Prepare route button', () => {
  for (const session of [null, { mode: 'Boulder', phase: 'rest', current: null }]) {
    const h = harness(); h.p.setup.mode = 'Boulder'; h.p.session = session;
    assert.equal(h.p.openBook(), false);
    assert.equal(h.calls.lookups.length, 0);
  }
  const h = harness(); h.p.openBook(); h.click('Map · Saved crag'); h.pick();
  assert.equal(h.p.buttons.find(button => button.label === 'Prepare route').size, 20);
});

test('same-named references show different cached distances beside their grades', () => {
  const rows = [reference('Sun Wall', '5.9'), reference('Sun Wall', '5.9', -105.001)];
  const h = harness(rows); h.p.openBook(); h.click('Map · Saved crag');
  assert.equal(h.calls.ranges, 2);
  h.pick();
  const first = h.p.texts.find(text => text.y === 224).value;
  assert.match(first, /5.9 YDS · ≈0 m/);
  h.click('Back'); h.pick(1);
  const second = h.p.texts.find(text => text.y === 224).value;
  assert.notEqual(second, first);
  assert.ok(second.includes('≈' + Math.round(rangeTo(origin, rows[1].point).metres) + ' m'));
  h.p.fix = { lat: 41, lon: -105 }; h.p.render();
  assert.equal(h.p.texts.find(text => text.y === 224).value, second);
  assert.equal(h.calls.ranges, 2);
  layout(h.p);
});

test('word-aware full-name wrapping preserves Unicode and never adds rows', () => {
  const names = ['North Face Crack', 'North Wall of the Quiet Mountain', 'North Face Route '.repeat(7).trim(), '🧗 Ridge Crossing North Face Route', 'W'.repeat(120)];
  for (const name of names) {
    const h = harness([reference(name)]); h.auto(); h.pick();
    const lines = h.p.texts.filter(text => text.y >= 80 && text.y < 224).map(text => text.value);
    const width = Array.from(name).length > 72 ? 24 : 18;
    assert.equal(lines.join(''), name);
    assert.ok(lines.length <= Math.ceil(Array.from(name).length / width));
    assert.ok(lines.every(line => line.isWellFormed() && Array.from(line).length <= width));
    layout(h.p);
    if (name === 'North Wall of the Quiet Mountain') assert.equal(lines[0], 'North Wall of the ');
  }
});


test('the route finder offers GPS, maps and offline areas without starting a sensor on entry', () => {
  for (const mapArea of [null, { name: 'Saved crag', routes: [{ point: origin }] }]) {
    const h = harness([], { mapArea, openMaps() { this.show('maps'); }, openSectors() { this.show('sectors'); } });
    h.p.openBook(); layout(h.p);
    assert.match(h.text(), /FIND A ROUTE/);
    assert.ok(h.p.buttons.some(b => b.label === 'Use GPS' && b.primary));
    assert.equal(h.p.buttons.some(b => b.label === 'Map · Saved crag'), !!mapArea);
    assert.equal(h.calls.opens, 0);
    h.click('Choose on map'); assert.equal(h.p.view, 'maps');
    h.p.openBook(); h.click('Manage offline areas'); assert.equal(h.p.view, 'sectors');
  }
});

test('an empty watch offers phone downloads directly without a pointless location request', () => {
  const h = harness([], { refreshSectors() { this.sectorOffline = []; return true; },
    openSectors(fromPhone) { assert.equal(fromPhone, true); this.show('sectors'); } });
  h.p.openBook(); layout(h.p);
  assert.match(h.text(), /No areas on watch/);
  assert.equal(h.p.buttons.some(b => b.label === 'Use GPS'), false);
  h.click('Get areas from phone'); assert.equal(h.p.view, 'sectors');
});

test('one-time GPS cleans up on fix, Back, timeout and focus loss without enabling recording', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const exit of ['fix', 'back', 'timeout', 'focus']) {
    let read, stopped = 0, detached = 0;
    const h = harness([reference()], { mapArea: null, Geolocation: class {
      onChange(callback) { read = callback; }
      start() {}
      getStatus() { return 'A'; }
      getLatitude() { return origin.lat; }
      getLongitude() { return origin.lon; }
      offChange(callback) { assert.equal(callback, read); detached++; }
      stop() { stopped++; }
    } });
    h.p.openBook(); assert.equal(read, undefined);
    h.click('Use GPS'); assert.match(h.text(), /Finding GPS/);
    if (exit === 'fix') read();
    if (exit === 'back') h.click('Back');
    if (exit === 'focus') { h.p.focusLost = true; h.p.closeBook(); }
    t.mock.timers.tick(31000);
    if (exit === 'timeout') assert.match(h.text(), /No GPS signal/);
    read();
    assert.equal(stopped, 1); assert.equal(detached, 1);
    assert.equal(h.p.gpsEnabled, false);
    assert.deepEqual(h.calls.lookups, exit === 'fix' ? [origin] : []);
    assert.equal(h.calls.prepared.length, 0);
  }
});

test('detail names center above the fixed grade with larger short names and balanced two-line words', () => {
  for (const name of ['Short', 'W'.repeat(10), 'W'.repeat(11), 'W'.repeat(14), 'W'.repeat(15), 'To Bolt Or Not To Be', 'W'.repeat(72), 'W'.repeat(120)]) {
    const h = harness([reference(name)]); h.auto(); h.pick();
    const lines = h.p.texts.filter(text => text.y >= 80 && text.y < 224);
    const first = lines[0], last = lines[lines.length - 1];
    assert.ok(first.y >= 80);
    assert.ok(last.y + last.h <= 220);
    assert.ok(Math.abs((first.y + last.y + last.h) / 2 - 150) <= 0.5);
    assert.equal(first.h - 14, name.length <= 10 ? 32 : name.length <= 14 ? 22 : name.length > 72 ? 13 : 18);
    assert.equal(lines.map(line => line.value).join(''), name);
    assert.equal(h.p.texts.find(text => text.value.includes('YDS ·')).y, 224);
    if (name === 'To Bolt Or Not To Be') assert.deepEqual(lines.map(line => line.value), ['To Bolt Or ', 'Not To Be']);
    layout(h.p);
  }
});

test('truncated list labels never leave whitespace before the ellipsis', () => {
  const name = 'ABCDEFGHIJKLMNO  Long route';
  const h = harness([reference(name)]); h.auto();
  const label = h.p.buttons.find(button => button.y === 157).label;
  assert.ok(label.includes('…'));
  assert.equal(label.includes(' …'), false);
  h.pick();
  assert.equal(h.p.texts.filter(text => text.y >= 80 && text.y < 224).map(text => text.value).join(''), name);
  layout(h.p);
});


const cragRows = () => [
  reference('Unrelated hard route', '5.13a', -105.0012, 'Other wall, Colorado'),
  reference('Cluster route', '5.11a', -105.0002, 'Other wall, Colorado'),
  reference('Lower line', '5.10a', -105.001, ' SUN WALL , Colorado'),
  reference('Sun Wall', '5.7', -105, 'Sun Wall, Colorado'),
  reference('Sun Wall', '5.7', -105, 'Sun Wall, Colorado')
];

test('manual book lookup prioritizes the target, preserves exact duplicate references and applies name/grade filters', () => {
  const target = Object.freeze({ kind: 'Crag', name: 'Sun Wall', point: Object.freeze({ ...origin }), toJSON() { throw Error('Never serialize target'); } });
  const h = harness(cragRows(), { mapTarget: target });
  h.p.openBook(); h.click('Target · Sun Wall');
  assert.deepEqual(h.p.bookPicker.rows.map(row => row.name), ['Sun Wall', 'Sun Wall', 'Cluster route', 'Lower line', 'Unrelated hard route']);
  assert.equal(h.p.bookPicker.rows.length, 5);
  h.click('Grade'); h.click('5.10a');
  h.click('Name'); h.click('GHIJKL'); h.click('L'); h.click('MNOPQR'); h.click('O'); h.click('Done');
  assert.equal(h.p.bookPicker.filter, 'LO');
  const shown = h.p.buttons.filter(button => [157, 215, 273].includes(button.y));
  assert.equal(shown.length, 1); assert.ok(shown[0].label.includes('Lower line'));
  assert.deepEqual(h.p.bookPicker.rows.map(row => row.name), ['Sun Wall', 'Sun Wall', 'Cluster route', 'Lower line', 'Unrelated hard route']);
  h.pick(); h.click('Prepare route');
  assert.equal(h.calls.prepared[0].name, 'Lower line');
  assert.equal(h.calls.prepared[0].pitches[0].grade, '5.10a');
  assert.equal(h.p.mapTarget, target);
});

test('automatic book preference still requires a fresh nearby GPS fix on confirmation', () => {
  const target = Object.freeze({ kind: 'Crag', name: 'Sun Wall', point: Object.freeze({ ...origin }) });
  const h = harness(cragRows(), { mapTarget: target });
  assert.equal(h.auto(true), true);
  assert.deepEqual(h.p.bookPicker.rows.map(row => row.name), ['Sun Wall', 'Sun Wall', 'Cluster route', 'Lower line', 'Unrelated hard route']);
  assert.equal(h.calls.committed.length, 0);
  h.pick(); h.p.fix = { lat: 40.01, lon: -105 }; h.click('Start route');
  assert.equal(h.calls.committed.length, 0); assert.match(h.text(), /beyond 150 m/);
  h.p.fix = null; h.click('Start route');
  assert.equal(h.calls.committed.length, 0); assert.match(h.text(), /Fresh GPS/);
  h.p.fix = { ...origin }; h.click('Start route');
  assert.equal(h.calls.committed[0].route.name, 'Sun Wall');
  assert.equal(h.calls.committed[0].route.pitches[0].grade, '5.7');
  assert.equal(h.p.mapTarget, target);
});

test('automatic book ignores non-crag and far targets and never adds a distant matching sector row', () => {
  const rows = [...cragRows(), reference('Far target', '5.15d', -105.01, 'Far wall, Colorado')];
  for (const target of [null, { kind: 'Water', name: 'Sun Wall', point: origin }, { kind: 'Crag', name: 'Far target', point: { lat: 40, lon: -105.01 } }]) {
    const h = harness(rows, { mapTarget: target }); h.auto();
    assert.deepEqual(h.p.bookPicker.rows.map(row => row.name), ['Unrelated hard route', 'Cluster route', 'Lower line', 'Sun Wall', 'Sun Wall']);
    assert.ok(h.p.bookPicker.rows.every(row => rangeTo(origin, row.point).metres <= 150));
    assert.equal(h.calls.opens, 1);
    assert.equal(h.calls.committed.length, 0);
  }
});


function localRoute(row, labels = ['5.7', '5.10b']) {
  return { name: row.name, point: { ...row.point },
    pitches: labels.map(grade => ({ discipline: 'rock', system: 'YDS', grade })) };
}

function guided(rows = [reference()], groups = [[localRoute(rows[0])], [], []]) {
  const h = harness(rows);
  h.calls.guides = [];
  h.p.guideGroups = groups;
  h.p.localBookGuide = row => { h.calls.guides.push(row); return bookGuide(row, h.p.guideGroups); };
  return h;
}

function pitchButton(h) {
  const button = h.p.buttons.find(button => /^P\d+\/\d+ · YDS .* · Next$/.test(button.label));
  assert.ok(button, 'Missing pitch review button');
  return button;
}

test('manual setup, Outdoor rest and automatic selection confirm real local pitches instead of book summary', () => {
  for (const entry of ['setup', 'rest', 'auto', 'switch']) {
    const row = reference('Alpine route', '5.13a'), local = localRoute(row), h = guided([row], [[local], [], []]);
    const auto = entry === 'auto' || entry === 'switch';
    if (auto) h.auto(true, entry === 'switch');
    else {
      if (entry === 'rest') h.p.session = { mode: 'Outdoor', phase: 'rest', current: null, startedAt: 1 };
      h.p.openBook(); h.click('Map · Saved crag');
    }
    const owner = JSON.stringify(h.p.session || h.p.setup);
    assert.equal(h.calls.guides.length, 0);
    h.pick();
    assert.equal(h.calls.guides.length, 1);
    assert.match(h.text(), /LOCAL GUIDE/);
    assert.match(h.text(), /2 pitches · hardest YDS 5.10b/);
    assert.match(h.text(), /Offline · ≈5.13a YDS overall · ≈0 m/);
    assert.equal(pitchButton(h).label, 'P1/2 · YDS 5.7 · Next');
    assert.notEqual(h.p.bookPicker.guide, local);
    assert.notEqual(h.p.bookPicker.guide.pitches[0], local.pitches[0]);
    assert.equal(h.calls.prepared.length + h.calls.chosen.length + h.calls.committed.length, 0);
    layout(h.p);
    h.click(auto ? 'Start route' : entry === 'rest' ? 'Use route' : 'Prepare route');
    const route = auto ? h.calls.committed[0].route : entry === 'rest' ? h.calls.chosen[0].route : h.calls.prepared[0];
    if (auto) assert.equal(h.calls.committed[0].switching, entry === 'switch');
    assert.deepEqual(route, local);
    assert.deepEqual(Object.keys(route), ['name', 'point', 'pitches']);
    assert.equal(h.calls.guides.length, 2);
    assert.equal(JSON.stringify(h.p.session || h.p.setup), owner);
    assert.equal(h.p.bookPicker, null);
  }
});

test('French and UIAA book rows show their scale and commit complete matching guides', () => {
  for (const [system, grades] of [['French', ['5a', '6b']], ['UIAA', ['IV', 'VI+']]]) {
    const row = { ...reference('Multi pitch', grades[1]), system,
      pitches: grades.map(grade => ({ discipline: 'rock', system, grade })) };
    const guide = { name: row.name, point: row.point, pitches: grades.map(grade => ({ discipline: 'rock', system, grade })) };
    const h = guided([row], [[guide], [], []]);
    h.auto(); h.pick();
    assert.ok(h.text().includes(`${grades[1]} ${system}`));
    assert.ok(h.p.buttons.some(button => button.label === `P1/2 · ${system} ${grades[0]} · Next`));
    h.click('Start route');
    assert.deepEqual(h.calls.committed[0].route.pitches, guide.pitches);
  }
});

test('non-YDS book selection cannot fall back to a fabricated single pitch', () => {
  const row = { ...reference('French multi', '6b'), system: 'French',
    pitches: ['5a', '6b'].map(grade => ({ discipline: 'rock', system: 'French', grade })) };
  const h = guided([row], [[], [], []]);
  h.auto(); h.pick();
  h.click('Start route');
  assert.equal(h.calls.committed.length, 0);
  assert.match(h.text(), /Complete local guide unavailable/);
});

test('local sources use real exact eligibility and first source, otherwise keep book summary', () => {
  const row = reference(), exact = localRoute(row), personal = localRoute(row, ['5.8', '5.11a']);
  const cases = [
    { groups: [[exact], [personal], []], expected: exact },
    { groups: [[], [personal], [exact]], expected: personal },
    { groups: [[], [], [exact]], expected: exact },
    { groups: [[{ ...exact, name: exact.name.toUpperCase() }], [], []], expected: null },
    { groups: [[{ ...exact, point: { ...origin, lon: origin.lon + 0.00001 } }], [], []], expected: null },
    { groups: [[{ ...exact, pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.7' }] }], [], []], expected: null },
    { groups: [[{ ...exact, pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.7' }, { discipline: 'lead', system: 'YDS', grade: '5.9' }] }], [], []], expected: null },
  ];
  for (const { groups, expected } of cases) {
    const h = guided([row], groups); h.auto(); h.pick();
    assert.equal(h.text().includes('LOCAL GUIDE'), !!expected);
    h.click('Start route');
    assert.deepEqual(h.calls.committed[0].route, expected || summary(row));
  }
});

test('all 64 local pitches and full long names remain accessible without extra guide reads or grade scans', () => {
  for (const name of ['Short', 'To Bolt Or Not To Be', 'W'.repeat(120), '🧗 Ridge '.repeat(12).trim()]) {
    const row = reference(name), labels = Array.from({ length: 64 }, (_, i) => i % 2 ? '5.10a/b' : '5.7');
    const h = guided([row], [[localRoute(row, labels)], [], []]);
    h.auto(); h.pick();
    const ranks = h.calls.ranks;
    for (let index = 0; index < labels.length; index++) {
      const button = pitchButton(h);
      assert.equal(button.label, `P${index + 1}/64 · YDS ${labels[index]} · Next`);
      assert.equal(button.x + button.w / 2, 240);
      assert.equal(h.p.texts.filter(text => text.y >= 80 && text.y < 224).map(text => text.value).join(''), name);
      layout(h.p);
      button.action();
    }
    assert.equal(pitchButton(h).label, 'P1/64 · YDS 5.7 · Next');
    h.p.render();
    assert.equal(h.calls.guides.length, 1);
    assert.equal(h.calls.ranks, ranks);
    assert.equal(h.calls.committed.length, 0);
  }
});

test('guide snapshot changes require re-review for appearance disappearance and changed pitch order', () => {
  for (const change of ['appears', 'disappears', 'grades', 'order']) {
    const row = reference(), first = localRoute(row), second = localRoute(row, ['5.10b', '5.7']);
    const h = guided([row], [change === 'appears' ? [] : [first], [], []]);
    h.auto(true); h.pick();
    if (h.p.bookPicker.guide) pitchButton(h).action();
    const oldStart = h.p.buttons.find(button => button.label === 'Start route').action;
    const next = change === 'disappears' ? null : change === 'grades' ? localRoute(row, ['5.8', '5.11a']) : second;
    h.p.guideGroups = [next ? [next] : [], [], []];
    oldStart();
    assert.equal(h.calls.committed.length, 0, change);
    assert.match(h.text(), /Local guide changed · review again/);
    assert.equal(h.p.bookPicker.guidePitch, 0);
    assert.deepEqual(h.p.bookPicker.guide, next);
    layout(h.p);
    const reads = h.calls.guides.length;
    oldStart();
    assert.equal(h.calls.guides.length, reads);
    assert.equal(h.calls.committed.length, 0);
    h.click('Start route');
    assert.deepEqual(h.calls.committed[0].route, next || summary(row));
  }
});

test('changes to original local route never mutate the displayed snapshot and are checked again on confirm', () => {
  const row = reference(), local = localRoute(row), h = guided([row], [[local], [], []]);
  h.auto(); h.pick();
  local.pitches[0].grade = '5.9+';
  h.p.render();
  assert.equal(pitchButton(h).label, 'P1/2 · YDS 5.7 · Next');
  h.click('Start route');
  assert.equal(h.calls.committed.length, 0);
  assert.equal(pitchButton(h).label, 'P1/2 · YDS 5.9+ · Next');
  h.click('Start route');
  assert.equal(h.calls.committed[0].route.pitches[0].grade, '5.9+');
});

test('Back and a new selected route discard guide details and reset pitch review to P1', () => {
  const first = reference('First'), second = reference('Second', '5.8');
  const h = guided([first, second], [[localRoute(first), localRoute(second, ['5.8', '5.9+', '5.10a'])], [], []]);
  h.auto(); h.pick(); pitchButton(h).action();
  assert.equal(h.p.bookPicker.guidePitch, 1);
  h.click('Back');
  assert.equal(h.p.bookPicker.selected, null);
  assert.equal(h.p.bookPicker.guide, null);
  assert.equal(h.p.bookPicker.guideSignature, null);
  assert.equal(h.p.bookPicker.guideGrade, null);
  assert.equal(h.p.bookPicker.guidePitch, 0);
  h.pick(1);
  assert.equal(pitchButton(h).label, 'P1/3 · YDS 5.8 · Next');
  h.click('Back'); h.pick();
  assert.equal(pitchButton(h).label, 'P1/2 · YDS 5.7 · Next');
});

test('automatic guide confirmation keeps fresh GPS and 150 m guards before local lookups', () => {
  for (const fix of [null, { lat: 40.01, lon: -105 }]) {
    const h = guided(); h.auto(true); h.pick(); h.p.fix = fix;
    h.click('Start route');
    assert.equal(h.calls.committed.length, 0);
    assert.equal(h.calls.guides.length, 1);
    assert.match(h.text(), fix ? /Now beyond 150 m/ : /Fresh GPS needed/);
    layout(h.p);
    h.p.fix = { ...origin };
    h.click('Start route');
    assert.equal(h.calls.committed.length, 1);
    assert.deepEqual(h.calls.committed[0].route.pitches, localRoute(reference()).pitches);
  }
});

test('Unlisted skips all local guide reads and remains reachable in guide detail and after guide failures', () => {
  for (const fail of [false, true]) {
    const h = guided(); h.auto(); h.pick();
    if (fail) {
      h.p.localBookGuide = () => { throw Error('Cache unavailable'); };
      h.click('Start route');
      assert.equal(h.calls.committed.length, 0);
      assert.match(h.text(), /Selection unavailable/);
    }
    const reads = h.calls.guides.length;
    h.click('Unlisted');
    assert.deepEqual(h.calls.committed, [{ route: null, switching: false }]);
    assert.equal(h.calls.guides.length, reads);
  }
});

test('preview-only guide details do not expose selection or mutate owner', () => {
  for (const phase of ['climb', 'paused']) {
    const h = guided();
    h.p.session = { mode: 'Outdoor', phase, current: null };
    const original = JSON.stringify(h.p.session);
    h.p.openBook(); h.click('Map · Saved crag'); h.pick();
    assert.match(h.text(), /LOCAL GUIDE[\s\S]*Preview only/);
    assert.ok(!h.p.buttons.some(button => ['Start route', 'Use route', 'Prepare route'].includes(button.label)));
    pitchButton(h).action(); layout(h.p);
    assert.equal(JSON.stringify(h.p.session), original);
    assert.equal(h.calls.chosen.length, 0);
  }
});

test('guide controls cannot read or commit after stale owner focus revision or close', () => {
  for (const change of ['session', 'phase', 'prompt', 'focus', 'render', 'close']) {
    const h = guided(); h.auto(true); h.pick();
    const cycle = pitchButton(h).action;
    const confirm = h.p.buttons.find(button => button.label === 'Start route').action;
    if (change === 'session') h.p.session = { ...h.p.session };
    if (change === 'phase') h.p.session.phase = 'paused';
    if (change === 'prompt') h.p.routePrompt = { ...h.p.routePrompt };
    if (change === 'focus') h.p.focusLost = true;
    if (change === 'render') h.p.render();
    if (change === 'close') h.p.closeBook();
    const reads = h.calls.guides.length, renders = h.p.renders;
    cycle(); confirm();
    assert.equal(h.calls.guides.length, reads, change);
    assert.equal(h.p.renders, renders, change);
    assert.equal(h.calls.committed.length, 0, change);
  }
});

test('guide lookup failures cannot silently select summary and retry preserves explicit confirmation', () => {
  const h = guided(); h.auto();
  const lookup = h.p.localBookGuide;
  h.p.localBookGuide = () => { throw Error('Failed to read local guides'); };
  h.pick();
  assert.equal(h.p.bookPicker.level, 'list');
  assert.equal(h.p.bookPicker.selected, null);
  assert.match(h.text(), /Selection unavailable/);
  h.p.localBookGuide = lookup; h.pick();
  const snapshot = h.p.bookPicker.guide;
  h.p.localBookGuide = () => { throw Error('Failed to read local guides'); };
  h.click('Start route');
  assert.equal(h.p.bookPicker.guide, snapshot);
  assert.equal(h.calls.committed.length, 0);
  h.p.localBookGuide = lookup; h.click('Start route');
  assert.deepEqual(h.calls.committed[0].route, snapshot);
});

test('a guide helper or fallback leaving the screen cannot redraw stale status or commit', () => {
  for (const moment of ['selection', 'confirmation', 'fallback']) {
    const h = guided(); h.auto();
    const lookup = h.p.localBookGuide;
    if (moment !== 'selection') h.pick();
    if (moment === 'fallback') h.p.commitRouteStart = () => { h.p.show('live'); return false; };
    else h.p.localBookGuide = row => { const guide = lookup(row); h.p.show('live'); return guide; };
    if (moment === 'selection') h.pick(); else h.click('Start route');
    assert.equal(h.p.view, 'live');
    assert.equal(h.p.bookPicker, null);
    assert.equal(h.calls.committed.length, 0);
    assert.deepEqual(h.p.texts, []);
  }
});
