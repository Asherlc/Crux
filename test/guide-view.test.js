import test from 'node:test';
import assert from 'node:assert/strict';
import { guideViews } from '../common/guide-view.js';
import { guideState } from '../common/guide.js';

const pitch = grade => ({ discipline: 'rock', system: 'YDS', grade });
function route(count = 5) {
  return { name: 'North ridge', point: { lat: 40, lon: 10 }, pitches: Array.from({ length: count }, (_, i) => pitch(i % 2 ? '5.10a' : '5.8')) };
}
function attempt(count = 1) {
  return { routeName: 'North ridge', routeIndex: 1, pitchCount: count, discipline: 'rock', system: 'YDS', grade: '5.8', startedAt: 2000, falls: 2 };
}
function harness(count = 5) {
  const session = { mode: 'Outdoor', phase: 'climb', startedAt: 1000, attempts: [], current: attempt(), selectedRoute: { route: route(count), routeIndex: 1 } };
  const p = Object.assign({}, guideViews, {
    alive: true, view: 'pitchControls', session, setup: { mode: 'Outdoor' }, texts: [], buttons: [], saved: [], renders: 0,
    show(view) { this.view = view; this.render(); },
    render() { this.renders++; this.texts = []; this.buttons = []; if (this.view === 'guide') this.guideView(); },
    text(value, y, size = 24) { this.texts.push({ value, y, h: size + 14 }); },
    button(label, y, action, primary = false, x = 78, w = 324) {
      const half = Math.sqrt(240 * 240 - Math.max(Math.abs(y - 240), Math.abs(y + 52 - 240)) ** 2) - 3;
      x = Math.max(x, Math.ceil(240 - half));
      w = Math.min(w, Math.floor(240 + half) - x);
      this.buttons.push({ label, y, action, primary, x, w });
    },
    persist(value) { this.saved.push(value); }
  });
  return { p, click(label) {
    const button = p.buttons.find(button => button.label === label || button.label.startsWith(label + ' ·'));
    assert.ok(button, label); return button.action();
  }, text: () => p.texts.map(text => text.value).join('\n') };
}
function layout(p) {
  for (const button of p.buttons) {
    assert.ok(button.y >= 0 && button.y + 52 <= 480);
    assert.ok(button.w >= button.label.length * 11, button.label);
    for (const text of p.texts) assert.ok(text.y + text.h <= button.y || button.y + 52 <= text.y, text.value);
  }
  for (let i = 0; i < p.buttons.length; i++) {
    const a = p.buttons[i];
    for (const b of p.buttons.slice(i + 1)) assert.ok(a.y + 52 <= b.y || b.y + 52 <= a.y || a.x + a.w <= b.x || b.x + b.w <= a.x);
  }
  for (let i = 0; i < p.texts.length; i++) {
    const a = p.texts[i];
    for (const b of p.texts.slice(i + 1)) assert.ok(a.y + a.h <= b.y || b.y + b.h <= a.y, a.value + ' / ' + b.value);
  }
}

test('current pitch grouping explicitly confirms hardest grade then persists once', () => {
  const h = harness(), { p } = h;
  const current = p.session.current;
  assert.equal(p.openGuide(), true);
  assert.match(h.text(), /Current P1 of 5/);
  assert.ok(p.buttons.find(button => button.label.startsWith('P1 ·')).primary);
  h.click('P2');
  assert.match(h.text(), /Pitches 1–2[\s\S]*Hardest 5.10a YDS[\s\S]*Recorded count 1 → 2/);
  assert.equal(current.pitchCount, 1);
  layout(p);
  const confirm = p.buttons.find(button => button.label === 'Confirm').action;
  confirm(); confirm();
  assert.equal(p.view, 'pitchControls');
  assert.equal(current.pitchCount, 2);
  assert.equal(current.grade, '5.10a');
  assert.equal(current.falls, 2);
  assert.deepEqual(current.guidePitches, [pitch('5.8'), pitch('5.10a')]);
  assert.notEqual(current.guidePitches[0], p.session.selectedRoute.route.pitches[0]);
  assert.deepEqual(p.saved, [true]);
});

test('latest immediate edit can reset a group while older edits and other origins cannot', () => {
  const h = harness(), { p } = h;
  const latest = attempt(3);
  latest.guidePitches = [pitch('5.8'), pitch('5.10a'), pitch('5.8')];
  p.session.current = null;
  p.session.phase = 'rest';
  p.session.attempts = [latest];
  assert.equal(p.openGuide('pitchControls', latest), false);
  assert.equal(p.openGuide('edit', latest), true);
  assert.match(h.text(), /Review P1–3 of 5/);
  h.click('P1'); h.click('Confirm');
  assert.equal(p.view, 'edit');
  assert.equal(latest.pitchCount, 1);
  assert.equal(Object.hasOwn(latest, 'guidePitches'), false);
  p.session.attempts.push(attempt());
  assert.equal(p.openGuide('edit', latest), false);
});

test('rest preview shows NEXT without mutation or dead pitch buttons and handles completion', () => {
  const h = harness(), { p } = h;
  p.session.current = null; p.session.phase = 'rest'; p.session.attempts = [attempt(2)];
  const before = JSON.stringify(p.session);
  assert.equal(p.openGuide('live', null), true);
  assert.match(h.text(), /Next P3 of 5/);
  assert.match(h.text(), /P3 · YDS 5.8 · Rock/);
  assert.equal(p.buttons.some(button => button.label.startsWith('P3 ·')), false);
  h.click('Previous'); h.click('Next'); h.click('Back');
  assert.equal(p.view, 'live');
  assert.equal(JSON.stringify(p.session), before);
  assert.deepEqual(p.saved, []);
  p.session.attempts[0].pitchCount = 5;
  p.openGuide('live', null);
  assert.match(h.text(), /Guide complete/);
});

test('single-grade packs never claim one pitch or replace manual count', () => {
  const h = harness(1), { p } = h;
  p.session.current.pitchCount = 7;
  p.openGuide();
  assert.match(h.text(), /Route grade reference[\s\S]*Recorded count 7/);
  assert.doesNotMatch(h.text(), /of 1|Guide complete/);
  assert.equal(p.buttons.length, 1);
  h.click('Back');
  assert.equal(p.session.current.pitchCount, 7);
  assert.deepEqual(p.saved, []);
});

test('mixed rock scales refuse grouping with clear feedback and legacy nonrock routes cannot start a guide', () => {
  for (const second of [{ discipline: 'rock', system: 'French', grade: '6a' }]) {
    const h = harness(), { p } = h;
    p.session.selectedRoute.route.pitches[1] = second;
    p.openGuide(); h.click('P2');
    assert.match(h.text(), /Mixed grades · cannot group/);
    assert.equal(p.session.current.pitchCount, 1);
    assert.deepEqual(p.saved, []);
  }
  const h = harness(), { p } = h;
  p.session.selectedRoute.route.pitches[1] = { discipline: 'ice', system: 'Ice', grade: 'WI3' };
  p.openGuide();
  assert.doesNotMatch(h.text(), /P2/);
});

test('64-pitch lists wrap directly to last page with clear page position', () => {
  const h = harness(64), { p } = h;
  p.openGuide();
  assert.match(h.text(), /Page 1\/32/);
  h.click('Previous');
  assert.match(h.text(), /Page 32\/32/);
  assert.ok(p.buttons.some(button => button.label.startsWith('P64 ·')));
  layout(p);
  h.click('Next');
  assert.match(h.text(), /Page 1\/32/);
});

test('failure to persist restores changed fields and original group array in place', () => {
  const h = harness(), { p } = h;
  const current = p.session.current;
  current.pitchCount = 2;
  current.guidePitches = [pitch('5.8'), pitch('5.10a')];
  const original = current.guidePitches;
  const before = JSON.stringify(current);
  p.persist = () => { throw Error('Full'); };
  p.openGuide(); h.click('P1'); h.click('Confirm');
  assert.equal(p.session.current, current);
  assert.equal(current.guidePitches, original);
  assert.equal(JSON.stringify(current), before);
  assert.match(h.text(), /Could not save/);
  assert.equal(p.view, 'guide');
});

test('confirmation rejects changed range grades even when hardest grade remains the same', () => {
  const h = harness(), { p } = h;
  p.openGuide(); h.click('P2');
  p.session.selectedRoute.route.pitches[0].grade = '5.9';
  h.click('Confirm');
  assert.match(h.text(), /Grades changed/);
  assert.equal(p.session.current.pitchCount, 1);
  assert.deepEqual(p.saved, []);
});

test('stale callbacks after context changes never persist or navigate', () => {
  for (const change of ['close', 'session', 'selection', 'current', 'attempts', 'phase', 'grade', 'destroy', 'focus']) {
    const h = harness(), { p } = h;
    p.openGuide(); h.click('P2');
    const confirm = p.buttons.find(button => button.label === 'Confirm').action;
    if (change === 'close') p.closeGuide();
    if (change === 'session') p.session = { ...p.session };
    if (change === 'selection') p.session.selectedRoute = { ...p.session.selectedRoute };
    if (change === 'current') p.session.current = { ...p.session.current };
    if (change === 'attempts') p.session.attempts.push(attempt());
    if (change === 'phase') p.session.phase = 'paused';
    if (change === 'grade') p.session.current.grade = '5.9';
    if (change === 'destroy') p.alive = false;
    if (change === 'focus') p.focusLost = true;
    const renders = p.renders;
    confirm();
    assert.equal(p.renders, renders, change);
    assert.deepEqual(p.saved, [], change);
  }
});

test('close has no render and previous callbacks cannot control reopened guide', () => {
  const h = harness(), { p } = h;
  p.openGuide();
  const back = p.buttons.find(button => button.label === 'Back').action;
  const renders = p.renders;
  p.closeGuide();
  assert.equal(p.renders, renders);
  p.openGuide('live');
  back();
  assert.equal(p.view, 'guide');
  p.backGuide();
  assert.equal(p.view, 'live');
});

test('invalid modes, inactive sessions and absent selection fail softly', () => {
  const h = harness(), { p } = h;
  for (const phase of ['paused', 'finished', 'approach']) {
    p.session.phase = phase;
    assert.equal(p.openGuide(), false);
  }
  p.session.phase = 'climb'; p.session.mode = 'Indoor';
  assert.equal(p.openGuide(), false);
  p.session.mode = 'Outdoor'; p.session.selectedRoute = null;
  assert.equal(p.openGuide(), false);
  p.session = null;
  assert.equal(p.openGuide(), false);
});

test('real guide ranges reflect previous recorded counts without overwriting manual count on preview', () => {
  const h = harness(), { p } = h;
  p.session.attempts = [attempt(2)];
  p.session.current.pitchCount = 2;
  assert.deepEqual([guideState(p.session).first, guideState(p.session).last], [3, 4]);
  p.openGuide();
  assert.match(h.text(), /Current P3–4 of 5[\s\S]*Recorded count 2/);
  layout(p);
  h.click('P4'); h.click('Cancel');
  assert.equal(p.session.current.pitchCount, 2);
  assert.deepEqual(p.saved, []);
});

test('pre-start previews use the real route without creating or selecting a session', () => {
  for (const origin of ['areaRoutes', 'sectors']) {
    const h = harness(31), { p } = h;
    const chosen = p.session.selectedRoute.route;
    p.session = null; p.view = origin;
    const owner = { routes: [chosen] };
    if (origin === 'areaRoutes') { p.mapArea = owner; p.areaRoutePage = 4; }
    else { p.sectorArea = owner; p.sectorRoutePage = 4; }
    const setup = JSON.stringify(p.setup);
    assert.equal(p.previewGuide(chosen, origin), true);
    assert.match(h.text(), /31 guide pitches/);
    assert.equal(p.buttons.some(button => button.label.startsWith('P1 ·')), false);
    layout(p);
    h.click('Previous');
    assert.match(h.text(), /Page 16\/16/);
    h.click('Back');
    assert.equal(p.view, origin);
    assert.equal(origin === 'areaRoutes' ? p.areaRoutePage : p.sectorRoutePage, 4);
    assert.equal(p.session, null);
    assert.equal(JSON.stringify(p.setup), setup);
    assert.deepEqual(p.saved, []);
  }
});

test('preview guards setup, route availability, session start and original origin', () => {
  for (const change of ['setup', 'owner', 'removed', 'session', 'close', 'route']) {
    const h = harness(), { p } = h;
    const selected = p.session.selectedRoute.route;
    p.session = null; p.view = 'areaRoutes'; p.mapArea = { routes: [selected] };
    assert.equal(p.previewGuide(selected, 'sectors'), false);
    assert.equal(p.previewGuide(selected, 'areaRoutes'), true);
    const next = p.buttons.find(button => button.label === 'Next').action;
    if (change === 'setup') p.setup = { ...p.setup };
    if (change === 'owner') p.mapArea = { routes: [selected] };
    if (change === 'removed') p.mapArea.routes = [];
    if (change === 'session') p.session = { mode: 'Outdoor', phase: 'rest' };
    if (change === 'close') p.closeGuide();
    if (change === 'route') selected.pitches = [...selected.pitches];
    const renders = p.renders;
    next();
    assert.equal(p.renders, renders, change);
    assert.deepEqual(p.saved, []);
  }
});
