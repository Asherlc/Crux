import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleViews } from '../common/schedule-view.js';
import { localDate, validatePlan } from '../common/workouts.js';
import { shiftDay, validateSchedule } from '../common/program.js';

const KEY = 'climb-schedule';
const lead = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 1, restSeconds: 60 };
const boulder = { discipline: 'boulder', system: 'V', grade: 'V3', reps: 2, restSeconds: 30 };
const hang = { exercises: [{ discipline: 'hangboard', name: 'Edge', reps: 2, climbSeconds: 7, restSeconds: 20 }], rounds: 3 };
function calendar(start = localDate(), plan = lead) {
  return validateSchedule({ start, days: Array.from({ length: 14 }, (_, i) => ({ name: 'Day ' + (i + 1), plan })) });
}
function harness(t, options = {}) {
  const clock = { now: new Date(2026, 11, 18, 12).getTime() };
  t.mock.method(Date, 'now', () => clock.now);
  const records = new Map();
  if (options.raw !== undefined) records.set(KEY, options.raw);
  else if (options.cache !== false) records.set(KEY, JSON.stringify(calendar()));
  const calls = [];
  const storage = {
    reads: 0,
    getItem(key) { this.reads++; return records.get(key); },
    setItem(key, value) { records.set(key, value); },
    removeItem(key) { records.delete(key); }
  };
  const page = Object.assign({}, scheduleViews, {
    alive: true, view: 'workout', session: null, setup: { mode: options.mode || 'Indoor' },
    dataStorage: storage, accepted: [], texts: [], buttons: [], renders: 0,
    show(view) { this.view = view; this.render(); },
    render() {
      this.renders++;
      this.texts = [];
      this.buttons = [];
      if (this.view === 'schedule') this.scheduleView();
    },
    text(value, y, size = 24) { this.texts.push({ value, y, h: size + 14 }); },
    button(label, y, action, primary = false, x = 78, w = 324) {
      const vertical = Math.max(Math.abs(y - 240), Math.abs(y + 52 - 240));
      const half = Math.sqrt(Math.max(0, 240 * 240 - vertical * vertical)) - 3;
      x = Math.max(x, Math.ceil(240 - half));
      w = Math.min(w, Math.floor(240 + half) - x);
      this.buttons.push({ label, y, action, primary, x, w, h: 52 });
    },
    acceptPlan(plan) { this.accepted.push(plan); this.setup.plan = plan; return true; },
    async request(request, config) { calls.push({ request, config }); return { schedule: calendar() }; }
  });
  return { page, storage, records, calls, clock,
    click(label) {
      const button = page.buttons.find(button => button.label === label);
      assert.ok(button, 'Missing button ' + label);
      return button.action();
    },
    text() { return page.texts.map(item => item.value).join('\n'); },
    has(label) { return page.buttons.some(button => button.label === label); }
  };
}
function deferred(page) {
  let resolve, reject;
  page.request = () => new Promise((yes, no) => { resolve = yes; reject = no; });
  return { resolve: value => resolve(value), reject: () => reject(Error('Offline')) };
}
function assertLayout(page) {
  for (const button of page.buttons) {
    assert.ok(button.y >= 0 && button.y + button.h <= 480);
    assert.ok(button.w >= button.label.length * 11, button.label + ' too narrow');
    for (const text of page.texts) {
      assert.ok(button.y + button.h <= text.y || text.y + text.h <= button.y,
        button.label + ' overlaps ' + text.value);
    }
  }
  for (let i = 0; i < page.buttons.length; i++) {
    const a = page.buttons[i];
    for (const b of page.buttons.slice(i + 1)) {
      assert.ok(a.y + a.h <= b.y || b.y + b.h <= a.y || a.x + a.w <= b.x || b.x + b.w <= a.x,
        a.label + ' overlaps ' + b.label);
    }
  }
}

test('today offer reads once, remains offline and requires explicit Use', t => {
  const h = harness(t);
  const setup = h.page.setup;
  assert.equal(h.page.offerSchedule(), true);
  assert.equal(h.storage.reads, 1);
  assert.match(h.text(), /TODAY’S WORKOUT/);
  assert.equal(h.page.setup, setup);
  assert.equal(setup.plan, undefined);
  assert.deepEqual(h.calls, []);
  h.click('Use');
  assert.deepEqual(h.page.accepted, [validatePlan(lead)]);
  assert.equal(h.page.view, 'workout');
  assert.equal(h.page.scheduleCache, null);
});

test('only eligible plans prompt, no active session or Outdoor takeover', t => {
  const h = harness(t);
  for (const day of [null, { name: 'Rest' }, { name: 'Hangboard', plan: hang }]) {
    const schedule = calendar();
    schedule.days[0] = day;
    h.records.set(KEY, JSON.stringify(schedule));
    assert.equal(h.page.offerSchedule(), false);
    assert.equal(h.page.scheduleCache, null);
  }
  for (const mode of ['Outdoor', 'Unknown']) {
    h.page.setup.mode = mode;
    assert.equal(h.page.offerSchedule(), false);
    h.page.openSchedule();
    assert.equal(h.page.view, 'workout');
  }
  h.page.setup.mode = 'Indoor';
  h.page.session = { phase: 'rest' };
  h.page.openSchedule();
  assert.equal(h.page.view, 'workout');
  assert.equal(h.page.offerSchedule(), false);
});

test('rest, open, incompatible and all fourteen days can be browsed offline', t => {
  const h = harness(t);
  const schedule = calendar();
  schedule.days[0] = null;
  schedule.days[1] = { name: 'Recovery', week: 2, goal: 'Easy week' };
  schedule.days[2] = { name: 'Hangboard', plan: hang };
  h.records.set(KEY, JSON.stringify(schedule));
  h.page.openSchedule();
  assert.match(h.text(), /Open day/);
  assert.equal(h.has('Use'), false);
  h.click('Later');
  assert.match(h.text(), /Recovery[\s\S]*Week 2 · Easy week[\s\S]*Rest or note day/);
  h.click('Later');
  assert.match(h.text(), /Open Hangboard to use/);
  assert.equal(h.has('Use'), false);
  for (let i = 2; i < 13; i++) h.click('Later');
  assert.equal(h.has('Later'), false);
  assert.match(h.text(), /Day 14/);
  for (let i = 13; i > 0; i--) h.click('Earlier');
  assert.equal(h.has('Earlier'), false);
  assert.equal(h.calls.length, 0);
});

test('Hangboard, Boulder and climbing previews retain reps, rounds and discipline', t => {
  const h = harness(t);
  for (const [mode, plan, expected] of [
    ['Hangboard', hang, /Edge[\s\S]*2 reps · 3 rounds · 7s work \/ 20s rest/],
    ['Boulder', boulder, /V3 · Boulder[\s\S]*2 reps · 1 round/],
    ['Indoor', { ...lead, discipline: 'top-rope' }, /5.9 · Top rope[\s\S]*1 rep · 1 round/]
  ]) {
    h.page.setup = { mode };
    h.records.set(KEY, JSON.stringify(calendar(localDate(), plan)));
    assert.equal(h.page.offerSchedule(), true);
    assert.match(h.text(), expected);
    h.click('Use');
    assert.equal(h.page.view, 'workout');
  }
  const any = { exercises: [{ ...lead, anyGrade: true }], rounds: 2 };
  h.records.set(KEY, JSON.stringify(calendar(localDate(), any)));
  h.page.openSchedule();
  assert.match(h.text(), /Any grade · Lead/);
});

test('prompt titles and Back origins follow browsing and mode', t => {
  const h = harness(t);
  h.page.offerSchedule();
  h.click('Later');
  assert.doesNotMatch(h.text(), /TODAY’S WORKOUT/);
  h.click('Back');
  assert.equal(h.page.view, 'setup');
  h.page.setup = { mode: 'Hangboard' };
  h.records.set(KEY, JSON.stringify(calendar(localDate(), hang)));
  h.page.offerSchedule();
  h.click('Back');
  assert.equal(h.page.view, 'hangSetup');
  h.page.view = 'workout';
  h.page.openSchedule();
  h.click('Back');
  assert.equal(h.page.view, 'workout');
});

test('empty and malformed cache stay useful with clear available and no fake days', t => {
  const h = harness(t, { raw: 'bad JSON' });
  assert.equal(h.page.offerSchedule(), false);
  h.page.openSchedule();
  assert.match(h.text(), /No saved calendar/);
  assert.equal(h.has('Later'), false);
  assert.equal(h.has('Earlier'), false);
  assertLayout(h.page);
  h.click('More');
  h.click('Clear watch');
  assertLayout(h.page);
  h.click('Clear');
  assert.equal(h.records.has(KEY), false);
  assert.equal(h.page.setup.plan, undefined);
});

test('explicit sync validates phone date, stores canonical data and survives offline reopen', async t => {
  const h = harness(t, { cache: false });
  h.page.openSchedule();
  assert.equal(h.calls.length, 0);
  await h.click('Sync phone');
  assert.deepEqual(h.calls, [{ request: { method: 'climbSchedule' }, config: { timeout: 15000 } }]);
  assert.equal(h.page.accepted.length, 0);
  assert.deepEqual(JSON.parse(h.records.get(KEY)), calendar());
  h.click('Back');
  h.page.request = () => { throw Error('Offline'); };
  h.page.openSchedule();
  h.click('Use');
  assert.equal(h.page.accepted.length, 1);
});

test('invalid, failed and wrong-date sync preserves good cache and setup', async t => {
  const h = harness(t);
  h.page.openSchedule();
  const before = h.records.get(KEY);
  const setup = JSON.stringify(h.page.setup);
  for (const result of [{}, { schedule: { start: localDate(), days: [] } }, { schedule: calendar(shiftDay(localDate(), 1)) }]) {
    h.page.request = async () => result;
    h.click('More');
    await h.click('Sync phone');
    assert.match(h.text(), /Sync failed/);
    assert.equal(h.records.get(KEY), before);
    h.click('Back');
  }
  h.page.request = async () => { throw Error('Offline'); };
  h.click('More');
  await h.click('Sync phone');
  assert.match(h.text(), /Sync failed/);
  assert.equal(JSON.stringify(h.page.setup), setup);
});

test('storage writes and clear require readback, retaining the good copy on failure', async t => {
  const h = harness(t);
  h.page.openSchedule();
  const before = h.records.get(KEY);
  for (const silent of [false, true]) {
    h.storage.setItem = () => { if (!silent) throw Error('Full'); };
    h.click('More');
    h.page.request = async () => {
      const schedule = calendar();
      schedule.days[0].name = 'Replacement';
      return { schedule };
    };
    await h.click('Sync phone');
    assert.match(h.text(), /Sync failed/);
    assert.equal(h.records.get(KEY), before);
    assert.equal(h.page.scheduleCache.days[0].name, 'Day 1');
    h.click('Back');
  }
  h.storage.removeItem = () => {};
  h.click('More');
  h.click('Clear watch');
  h.click('Clear');
  assert.match(h.text(), /Could not clear/);
  assert.equal(h.page.scheduleCache.days[0].name, 'Day 1');
  h.click('Cancel');
  assert.equal(h.records.get(KEY), before);
});

test('failed external read never offers stale in-memory data', t => {
  const h = harness(t);
  h.page.openSchedule();
  assert.ok(h.page.scheduleCache);
  h.storage.getItem = () => { throw Error('Unavailable'); };
  assert.equal(h.page.offerSchedule(), false);
  assert.equal(h.page.scheduleCache, null);
  h.page.openSchedule();
  assert.equal(h.has('Use'), false);
  assert.match(h.text(), /Saved calendar unavailable/);
});

test('date changes invalidate displayed Use and old requests, Back still exits', async t => {
  const h = harness(t);
  h.page.offerSchedule();
  h.clock.now = new Date(2026, 11, 19, 0, 1).getTime();
  h.click('Use');
  assert.equal(h.page.accepted.length, 0);
  assert.match(h.text(), /2026-12-19 · Today/);
  assert.match(h.text(), /Date changed/);
  h.click('Back');
  assert.equal(h.page.view, 'setup');
  h.page.openSchedule();
  const reply = deferred(h.page);
  h.click('More');
  const pending = h.click('Sync phone');
  const before = h.records.get(KEY);
  const old = calendar();
  h.clock.now = new Date(2026, 11, 20, 0, 1).getTime();
  reply.resolve({ schedule: old });
  await pending;
  assert.equal(h.records.get(KEY), before);
  assert.equal(h.page.scheduleRequest, null);
  h.click('Back');
  h.clock.now = new Date(2026, 11, 21, 0, 1).getTime();
  h.click('Back');
  assert.equal(h.page.view, 'setup');
});

test('expired calendar is preview only and directs explicit sync', t => {
  const h = harness(t);
  h.records.set(KEY, JSON.stringify(calendar(shiftDay(localDate(), -14))));
  assert.equal(h.page.offerSchedule(), false);
  h.page.openSchedule();
  assert.match(h.text(), /Calendar expired · sync from phone/);
  assert.equal(h.has('Use'), false);
});

test('late replies and stale widgets cannot affect changed contexts or newer requests', async t => {
  const h = harness(t);
  for (const change of ['back', 'cancel', 'setup', 'mode', 'session', 'focus', 'destroy', 'reopen']) {
    h.page.alive = true;
    h.page.focusLost = false;
    h.page.session = null;
    h.page.setup = { mode: 'Indoor' };
    h.page.view = 'workout';
    h.page.openSchedule();
    const use = h.page.buttons.find(button => button.label === 'Use').action;
    const reply = deferred(h.page);
    h.click('More');
    const pending = h.click('Sync phone');
    const before = h.records.get(KEY);
    if (change === 'back') { h.page.backSchedule(); h.page.backSchedule(); }
    if (change === 'cancel') h.page.cancelSchedule();
    if (change === 'setup') h.page.setup = { mode: 'Indoor' };
    if (change === 'mode') h.page.setup.mode = 'Boulder';
    if (change === 'session') h.page.session = { phase: 'rest' };
    if (change === 'focus') h.page.focusLost = true;
    if (change === 'destroy') h.page.alive = false;
    if (change === 'reopen') h.page.openSchedule();
    const renders = h.page.renders;
    reply.resolve({ schedule: calendar() });
    await pending;
    use();
    assert.equal(h.records.get(KEY), before, change);
    assert.equal(h.page.renders, renders, change);
    assert.equal(h.page.accepted.length, 0, change);
  }
});

test('cancel has no render, clears loading and releases large cache', async t => {
  const h = harness(t);
  h.page.openSchedule();
  const reply = deferred(h.page);
  h.click('More');
  const pending = h.click('Sync phone');
  const renders = h.page.renders;
  h.page.cancelSchedule();
  assert.equal(h.page.renders, renders);
  assert.equal(h.page.scheduleCache, null);
  assert.equal(h.page.scheduleContext, null);
  assert.equal(h.page.scheduleNotice, '');
  reply.reject();
  await pending;
  assert.equal(h.page.renders, renders);
});

test('sync is single flight, clear is explicit, stale callbacks cannot clear new data', async t => {
  const h = harness(t);
  h.page.openSchedule();
  h.click('More');
  let requests = 0;
  let resolve;
  h.page.request = () => { requests++; return new Promise(done => { resolve = done; }); };
  const pending = h.click('Sync phone');
  await h.click('Syncing…');
  assert.equal(requests, 1);
  h.click('Clear watch');
  const clear = h.page.buttons.find(button => button.label === 'Clear').action;
  h.click('Cancel');
  resolve({ schedule: calendar() });
  await pending;
  clear();
  assert.ok(h.records.has(KEY));
  h.click('Clear watch');
  h.click('Clear');
  assert.equal(h.records.has(KEY), false);
  assert.equal(h.page.setup.plan, undefined);
});

test('all controls fit round watch bounds with nonoverlapping text and buttons', t => {
  const h = harness(t);
  h.page.openSchedule();
  assertLayout(h.page);
  h.click('Later');
  assertLayout(h.page);
  h.click('More');
  assertLayout(h.page);
  h.click('Clear watch');
  assertLayout(h.page);
  h.click('Cancel');
  h.click('Back');
  h.page.setup = { mode: 'Hangboard' };
  h.records.set(KEY, JSON.stringify(calendar(localDate(), hang)));
  h.page.openSchedule();
  assertLayout(h.page);
});

test('shared local dates match calendar across DST and unicode labels remain intact', t => {
  const h = harness(t);
  const before = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    h.clock.now = new Date(2026, 2, 7, 23, 55).getTime();
    const schedule = calendar();
    schedule.days[1].name = '🧗'.repeat(20);
    h.records.set(KEY, JSON.stringify(schedule));
    h.page.openSchedule();
    h.clock.now = new Date(2026, 2, 8, 3, 1).getTime();
    h.click('Use');
    assert.match(h.text(), /2026-03-08 · Today/);
    assert.equal(h.page.scheduleIndex, 1);
    assert.equal(h.page.accepted.length, 0);
    for (const { value } of h.page.texts) assert.equal(value.isWellFormed(), true);
    h.click('Use');
    assert.equal(h.page.accepted.length, 1);
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});


test('newer sync wins over delayed older response without an extra redraw', async t => {
  const h = harness(t);
  h.page.openSchedule();
  h.click('More');
  const replies = [];
  h.page.request = () => new Promise(resolve => replies.push(resolve));
  const first = h.click('Sync phone');
  h.click('Back');
  h.click('More');
  const second = h.click('Sync phone');
  const newer = calendar();
  newer.days[0].name = 'Newest';
  replies[1]({ schedule: newer });
  await second;
  const renders = h.page.renders;
  replies[0]({ schedule: calendar() });
  await first;
  assert.equal(h.page.renders, renders);
  assert.equal(h.page.scheduleCache.days[0].name, 'Newest');
  assert.equal(JSON.parse(h.records.get(KEY)).days[0].name, 'Newest');
});

test('failed readback restores original storage and does not replace in-page calendar', async t => {
  const h = harness(t);
  h.page.openSchedule();
  const before = h.records.get(KEY);
  const get = h.storage.getItem.bind(h.storage);
  let reads = 0;
  h.storage.getItem = key => {
    if (++reads === 2) throw Error('Readback failed');
    return get(key);
  };
  h.page.request = async () => {
    const schedule = calendar();
    schedule.days[0].name = 'Unverified';
    return { schedule };
  };
  h.click('More');
  await h.click('Sync phone');
  assert.match(h.text(), /Sync failed/);
  assert.equal(h.records.get(KEY), before);
  assert.equal(h.page.scheduleCache.days[0].name, 'Day 1');
});

test('step preview cycles real snapshots and old Use callbacks cannot change selection', t => {
  const h = harness(t);
  const plan = { exercises: [lead, { ...lead, discipline: 'top-rope', grade: '5.10a', reps: 2 }], rounds: 2 };
  h.records.set(KEY, JSON.stringify(calendar(localDate(), plan)));
  h.page.openSchedule();
  const use = h.page.buttons.find(button => button.label === 'Use').action;
  h.click('Step 1 of 2');
  assert.match(h.text(), /5.10a · Top rope/);
  assert.match(h.text(), /2 reps · 2 rounds/);
  assertLayout(h.page);
  use();
  assert.equal(h.page.accepted.length, 0);
  h.click('Step 2 of 2');
  assert.match(h.text(), /5.9 · Lead/);
  h.click('Use');
  assert.deepEqual(h.page.accepted, [validatePlan(plan)]);
});


test('single day navigation is centered and middle dates keep the symmetric pair', t => {
  const h = harness(t);
  h.page.openSchedule();
  const nav = label => h.page.buttons.find(button => button.label === label);
  assert.deepEqual([nav('Later').x, nav('Later').w, nav('Later').y], [160, 160, 334]);
  assertLayout(h.page);
  h.click('Later');
  assert.deepEqual([nav('Earlier').x, nav('Earlier').w, nav('Earlier').y], [80, 155, 334]);
  assert.deepEqual([nav('Later').x, nav('Later').w, nav('Later').y], [245, 155, 334]);
  assertLayout(h.page);
  for (let i = 1; i < 13; i++) h.click('Later');
  assert.equal(h.has('Later'), false);
  assert.deepEqual([nav('Earlier').x, nav('Earlier').w, nav('Earlier').y], [160, 160, 334]);
  assertLayout(h.page);
});

test('More describes only a calendar actually saved on the watch', t => {
  const h = harness(t, { cache: false });
  h.page.openSchedule();
  h.click('More');
  assert.match(h.text(), /No saved calendar/);
  assert.doesNotMatch(h.text(), /14 days · saved on watch/);
  assertLayout(h.page);
  h.click('Back');
  h.page.backSchedule();
  h.records.set(KEY, JSON.stringify(calendar()));
  h.page.openSchedule();
  h.click('More');
  assert.match(h.text(), /14 days · saved on watch/);
});

test('incompatible plans name a mode that can use the complete workout', t => {
  const h = harness(t);
  const mixed = { exercises: [lead, boulder], rounds: 2 };
  for (const [mode, plan, destination] of [
    ['Boulder', mixed, 'Indoor'],
    ['Indoor', hang, 'Hangboard'],
    ['Hangboard', boulder, 'Boulder'],
    ['Hangboard', lead, 'Indoor']
  ]) {
    h.page.setup = { mode };
    h.records.set(KEY, JSON.stringify(calendar(localDate(), plan)));
    h.page.openSchedule();
    assert.match(h.text(), new RegExp('Open ' + destination + ' to use'));
    assert.equal(h.has('Use'), false);
    assertLayout(h.page);
  }
});

test('synced maximum workout labels retain reps rounds and complete rest seconds', async t => {
  const h = harness(t, { cache: false });
  for (const [mode, reps, rounds] of [['Indoor', 99, 10], ['Hangboard', 50, 10], ['Hangboard', 99, 5]]) {
    const exercise = mode === 'Hangboard' ? { discipline: 'hangboard', name: 'Twenty four letter edge' } : lead;
    const plan = { exercises: [{ ...exercise, reps, climbSeconds: 3600, restSeconds: 900 }], rounds };
    h.page.setup = { mode };
    h.page.openSchedule();
    h.page.request = async () => ({ schedule: calendar(localDate(), plan) });
    if (h.has('More') && !h.has('Sync phone')) h.click('More');
    await h.click('Sync phone');
    const details = h.page.texts.find(text => text.y === 263).value;
    assert.match(details, new RegExp(reps + ' reps · ' + rounds + ' rounds'));
    assert.match(details, /3600s.*900s rest$/);
    assert.doesNotMatch(details, /…/);
    assert.ok(details.length <= 43, details);
    assertLayout(h.page);
  }
});
