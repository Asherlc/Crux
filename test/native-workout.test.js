import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNativeWorkout } from '../common/native-workout.js';

function fixture(api) {
  let time = 10000;
  const calls = [];
  const poll = createNativeWorkout(api || ((options, callback) => { calls.push({ ...options, callback }); return true; }), () => time);
  const page = { alive: true, workoutForeground: true, session: { phase: 'rest' } };
  return { page, poll, calls, time: value => { time = value; } };
}
const reply = (call, value, code = 0) => call.callback({ code, data: JSON.stringify([{ [call.type]: value }]) });

test('native metrics retain exact display formatting without inferred units and throttle batches', () => {
  const { poll, page, calls, time } = fixture();
  poll(page);
  assert.deepEqual(calls.map(c => c.type), ['duration', 'calories', 'altitude', 'total_up_altitude', 'distance', 'speed', 'avg_speed', 'vertical_speed']);
  ['01:15:15', '123.45', '-9.99', '1,234.56', '2.50 km', '3.2 km/h', '2.8 km/h', '-0.4 m/s'].forEach((v, i) => reply(calls[i], v));
  assert.deepEqual(page.session.nativeWorkout, { duration: '01:15:15', calories: '123.45', altitude: '-9.99', total_up_altitude: '1,234.56', distance: '2.50 km', speed: '3.2 km/h', avg_speed: '2.8 km/h', vertical_speed: '-0.4 m/s' });
  time(14999); poll(page); assert.equal(calls.length, 8);
  time(15000); poll(page); assert.equal(calls.length, 16);
  assert.deepEqual(page.session.nativeWorkout, {});
  reply(calls[0], 'late previous batch');
  assert.deepEqual(page.session.nativeWorkout, {});
});

test('bad native results and unavailable APIs never leak or retain stale values', () => {
  const { poll, page, calls, time } = fixture();
  poll(page); reply(calls[0], '00:10');
  time(15000); poll(page);
  for (const value of [null, 12, {}, [], '', '   ', 'NaN', 'Infinity', 'undefined', 'x\ny', 'x'.repeat(81)]) reply(calls[8], value);
  calls[9].callback({ code: 0, data: 'bad JSON' });
  calls[10].callback({ code: 0, data: '{}' });
  reply(calls[11], '100', 1);
  assert.deepEqual(page.session.nativeWorkout, {});
  const failed = fixture(() => { throw new Error('not supported'); });
  assert.doesNotThrow(() => failed.poll(failed.page));
  assert.deepEqual(failed.page.session.nativeWorkout, {});
});

test('only explicit foreground live pages poll, lifecycle reset invalidates callbacks after resume', () => {
  for (const flag of ['pause', 'destroy', 'hidden', 'finished', 'session']) {
    const { poll, page, calls, time } = fixture();
    poll(page); reply(calls[0], '00:05');
    const old = page.session;
    poll.reset(page);
    assert.equal(old.nativeWorkout, undefined);
    if (flag === 'pause') page.session.phase = 'paused';
    if (flag === 'destroy') page.alive = false;
    if (flag === 'hidden') page.workoutForeground = false;
    if (flag === 'finished') page.session.phase = 'finished';
    if (flag === 'session') page.session = null;
    poll(page); assert.equal(calls.length, 8);
    page.alive = true; page.workoutForeground = true; page.session = old; old.phase = 'rest';
    reply(calls[1], 'late after resume'); assert.equal(old.nativeWorkout, undefined);
    poll(page); assert.equal(calls.length, 8);
    time(15000); poll(page); reply(calls[8], '00:10'); assert.equal(old.nativeWorkout.duration, '00:10');
  }
});

test('session replacement and implicit inactive ticks reject outstanding callbacks', () => {
  const { poll, page, calls, time } = fixture();
  poll(page); const old = page.session;
  page.session = { phase: 'climb' };
  reply(calls[0], 'old session'); assert.deepEqual(old.nativeWorkout, {});
  time(15000); poll(page); assert.equal(old.nativeWorkout, undefined);
  page.workoutForeground = false; poll(page); reply(calls[8], 'hidden');
  assert.equal(page.session.nativeWorkout, undefined);
  delete page.workoutForeground; poll(page); assert.equal(calls.length, 16);
});

test('extension shell imports shared entries and declares climbing-only pinned widget', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const manifest = JSON.parse(read('.workout/app.json'));
  const main = JSON.parse(read('app.json'));
  assert.equal(manifest.app.appId, 1142838);
  assert.equal(manifest.app.appType, 'app'); assert.equal(manifest.app.extType, 'workout');
  assert.deepEqual(manifest.app.version, main.app.version);
  assert.equal(manifest.runtime.apiVersion.minVersion, '3.6');
  assert.ok(manifest.permissions.includes('data:user.hd.workout'));
  assert.ok(!manifest.permissions.includes('device:os.bg_service'));
  assert.deepEqual(manifest.targets.round480.platforms, main.targets.round480.platforms);
  const modules = manifest.targets.round480.module;
  assert.deepEqual(Object.keys(modules).sort(), ['app-side', 'data-widget', 'setting']);
  const widget = modules['data-widget'].widgets[0];
  assert.equal(widget.window.isPinned, 1);
  assert.deepEqual(widget.runtime.ability, [{ type: 1, subType: [70, 194] }]);
  assert.match(read('.workout/app.js'), /import '@zos\/ui';/);
  assert.match(read('.workout/app.js'), /import '\.\.\/app\.js';/);
  assert.equal(read('.workout/app-side/index.js'), "import '../../app-side/index.js';\n");
  assert.equal(read('.workout/setting/index.js'), "import '../../setting/index.js';\n");
  assert.match(read('.workout/data-widget/index.js'), /DataWidget\(climbPage\(createNativeWorkout\(getSportData\)\)\)/);
  assert.deepEqual(JSON.parse(read('.workout/package.json')).dependencies, undefined);
  assert.deepEqual(readFileSync(new URL('../.workout/assets/round480/icon.png', import.meta.url)), readFileSync(new URL('../assets/round480/icon.png', import.meta.url)));
});


const track = patch => ({ update: 1, isYaw: 0, yawDistance: 0, remainDistance: 2500, turnDistance: 125, turnType: 2, ...patch });
function navigationFixture() {
  const f = fixture();
  let info = track();
  let count = 0;
  f.page.dataSensors = { Workout: { getWorkoutTrackNavInfo() { count += 1; if (info instanceof Error) throw info; return info; } } };
  return { ...f, info: value => { info = value; }, count: () => count };
}

test('native track guidance polls every five seconds, formats units and maps only documented turns', () => {
  const f = navigationFixture();
  f.poll(f.page);
  assert.deepEqual(f.page.nativeNavigation, { turn: 'Right in 125 m', remaining: '2.5 km remaining', course: 'On course' });
  f.time(14999); f.poll(f.page); assert.equal(f.count(), 1);
  const directions = ['Slight right', 'Right', 'Sharp right', 'U-turn right', 'U-turn', 'U-turn left', 'Sharp left', 'Left', 'Slight left'];
  directions.forEach((direction, i) => {
    f.time(15000 + i * 5000);
    f.info(track({ update: true, isYaw: true, yawDistance: 25, turnType: i + 1, turnDistance: 0 }));
    f.poll(f.page);
    assert.deepEqual(f.page.nativeNavigation, { turn: direction + ' in 0 m', remaining: '2.5 km remaining', course: 'Off course 25 m' });
  });
  f.time(60000); f.info(track({ isYaw: 1, yawDistance: 1250 })); f.poll(f.page);
  assert.equal(f.page.nativeNavigation.course, 'Off course 1.3 km');
  f.time(65000); f.info(track({ update: true, isYaw: false })); f.poll(f.page);
  assert.equal(f.page.nativeNavigation.course, 'On course');
});

test('no-update track guidance retains only recent data and expires on ticks between poll batches', () => {
  const f = navigationFixture(); f.poll(f.page);
  const original = f.page.nativeNavigation;
  f.info({ update: 0 }); f.time(15000); f.poll(f.page);
  assert.equal(f.page.nativeNavigation, original);
  f.info({ update: false }); f.time(20000); f.poll(f.page);
  f.time(24999); f.poll(f.page); assert.equal(f.page.nativeNavigation, original);
  assert.equal(f.count(), 3);
  f.time(25000); f.poll(f.page); assert.equal(f.page.nativeNavigation, null);
  f.info(track()); f.time(30000); f.poll(f.page); assert.ok(f.page.nativeNavigation);
  f.info({ update: false }); f.time(44000); f.poll(f.page);
  assert.ok(f.page.nativeNavigation);
  const calls = f.count();
  f.time(45000); f.poll(f.page); assert.equal(f.count(), calls); assert.equal(f.page.nativeNavigation, null);
  f.time(50000); f.info(track()); f.poll(f.page); assert.ok(f.page.nativeNavigation);
  f.time(49000); f.info({ update: false }); f.poll(f.page); assert.equal(f.page.nativeNavigation, null, 'clock rollback cannot prolong stale guidance');
});

test('unavailable or entirely malformed native track data clears guidance without implying on course', () => {
  const invalid = [undefined, null, [], {}, { update: '1' }, track({ update: 2 }),
    { update: 1 }, { update: true, isYaw: false },
    { update: 1, isYaw: 'false', yawDistance: -1, remainDistance: NaN, turnDistance: Infinity, turnType: 2 }, new Error('unavailable')];
  for (const value of invalid) {
    const f = navigationFixture(); f.poll(f.page); assert.ok(f.page.nativeNavigation);
    f.info(value); f.time(15000); assert.doesNotThrow(() => f.poll(f.page));
    assert.equal(f.page.nativeNavigation, null);
    assert.equal(f.calls.length, 16, 'native metric polling survives unavailable navigation');
  }
  for (const sensors of [undefined, {}, { Workout: {} }, { Workout: { getWorkoutTrackNavInfo: 1 } }]) {
    const f = fixture(); f.page.dataSensors = sensors; f.page.nativeNavigation = { course: 'old' };
    assert.doesNotThrow(() => f.poll(f.page)); assert.equal(f.page.nativeNavigation, null);
  }
});

function guide(info) {
  const f = navigationFixture(); f.info(info); f.poll(f.page); return f.page.nativeNavigation;
}

test('native guidance preserves independent course, turn and remaining fields', () => {
  assert.deepEqual(guide({ update: 1, isYaw: 1, yawDistance: 125 }), { turn: '—', remaining: '—', course: 'Off course 125 m' });
  assert.deepEqual(guide({ update: true, isYaw: true, yawDistance: 0, turnType: 99, turnDistance: 20, remainDistance: -1 }),
    { turn: '—', remaining: '—', course: 'Off course 0 m' });
  assert.deepEqual(guide({ update: true, isYaw: false, turnType: 8, turnDistance: 25 }),
    { turn: 'Left in 25 m', remaining: '—', course: 'On course' });
  assert.deepEqual(guide({ update: 1, turnType: 1, turnDistance: 5, isYaw: 'false' }),
    { turn: 'Slight right in 5 m', remaining: '—', course: '—' });
  assert.deepEqual(guide({ update: 1, remainDistance: 0 }), { turn: '—', remaining: '0 m remaining', course: '—' });
  assert.deepEqual(guide({ update: 1, isYaw: true }), { turn: '—', remaining: '—', course: 'Off course' });
  for (const bad of [undefined, null, -1, NaN, Infinity, 1e20, '5']) {
    assert.deepEqual(guide(track({ yawDistance: bad })), { turn: 'Right in 125 m', remaining: '2.5 km remaining', course: 'On course' });
    assert.equal(guide(track({ isYaw: true, remainDistance: bad })).course, 'Off course 0 m');
    assert.equal(guide(track({ turnDistance: bad })).turn, '—');
  }
  for (const turnType of [0, 10, '2', 1.5, undefined]) assert.equal(guide(track({ turnType })).turn, '—');
  for (const isYaw of [undefined, null, 2, 'false']) assert.equal(guide(track({ isYaw })).course, '—');
});

test('track guidance clears on lifecycle reset, inactive pages and session changes', () => {
  for (const inactive of ['paused', 'finished', 'hidden', 'destroyed', 'session']) {
    const f = navigationFixture(); f.poll(f.page); const oldSession = f.page.session;
    if (inactive === 'paused' || inactive === 'finished') f.page.session.phase = inactive;
    if (inactive === 'hidden') f.page.workoutForeground = false;
    if (inactive === 'destroyed') f.page.alive = false;
    if (inactive === 'session') f.page.session = null;
    f.time(15000); f.poll(f.page);
    assert.equal(f.count(), 1); assert.equal(f.page.nativeNavigation, null); assert.equal(oldSession.nativeWorkout, undefined);
    reply(f.calls[0], 'late'); assert.equal(oldSession.nativeWorkout, undefined);
  }
  const f = navigationFixture(); f.poll(f.page); f.poll.reset(f.page);
  assert.equal(f.page.nativeNavigation, null);
  f.info({ update: false }); f.time(15000); f.poll(f.page); assert.equal(f.page.nativeNavigation, null);
  f.info(track()); f.time(20000); f.poll(f.page); assert.ok(f.page.nativeNavigation);
  f.page.session = { phase: 'climb' }; f.info({ update: false }); f.time(21000); f.poll(f.page);
  assert.equal(f.page.nativeNavigation, null); assert.equal(f.count(), 3);
  f.time(25000); f.poll(f.page); assert.equal(f.page.nativeNavigation, null);
});


function effectFixture(ui, fail) {
  const f = fixture();
  const widgets = [];
  const texts = [];
  f.page.view = 'data';
  f.page.add = (type, props) => { if (fail && fail(props)) throw new Error('Unsupported'); widgets.push({ type, ...props }); };
  f.page.text = (text, y, size, color) => texts.push({ text, x: 76, y, w: 328, h: size + 14, size, color });
  return { ...f, ui, widgets, texts, draw: () => f.poll.drawEffect(f.page, ui) };
}
const nativeUI = () => ({ widget: { SPORT_DATA: 10 }, edit_widget_group_type: { SPORTS: 2 }, sport_data: { OTHER_AEROBIC_TE: 100, OTHER_ANAEROBIC_TE: 101, OTHER_TRAIN_LOAD: 102 } });

test('native effect draws labelled native-only values within nonoverlapping page bounds', () => {
  const f = effectFixture(nativeUI()); const original = JSON.stringify(f.page.session);
  assert.equal(f.draw(), true);
  assert.deepEqual(f.texts.map(t => t.text), ['Aerobic TE', 'Anaerobic TE', 'Training load']);
  assert.deepEqual(f.widgets.map(w => w.default_type), [100, 101, 102]);
  assert.equal(new Set(f.widgets.map(w => w.edit_id)).size, 3);
  for (const w of f.widgets) {
    assert.equal(w.type, 10); assert.equal(w.category, 2); assert.equal(w.sub_text_visible, false);
    assert.equal(w.text_size, 32); assert.equal(w.text_color, 0xe2e8f0);
    assert.equal(w.mock_data, undefined);
  }
  const boxes = [...f.texts, ...f.widgets].sort((a,b) => a.y-b.y);
  boxes.forEach((box, index) => {
    assert.ok(box.x >= 76 && box.x + box.w <= 404);
    assert.ok(box.y >= 88 && box.y + box.h <= 348);
    if (index) assert.ok(box.y >= boxes[index - 1].y + boxes[index - 1].h);
  });
  assert.equal(JSON.stringify(f.page.session), original, 'effect is not persisted or computed');
});

test('native effect accepts numeric zero enums and isolates missing or throwing rows', () => {
  const zero = effectFixture({ widget: { SPORT_DATA: 0 }, edit_widget_group_type: { SPORTS: 0 }, sport_data: { OTHER_AEROBIC_TE: 0, OTHER_ANAEROBIC_TE: 1, OTHER_TRAIN_LOAD: 2 } });
  zero.draw(); assert.equal(zero.widgets.length, 3); assert.equal(zero.widgets[0].default_type, 0);
  const partial = nativeUI(); delete partial.sport_data.OTHER_ANAEROBIC_TE;
  const f = effectFixture(partial); f.draw(); assert.equal(f.widgets.length, 2);
  assert.deepEqual(f.texts.filter(t => t.text === '—').map(t => t.y), [206]);
  const failed = effectFixture(nativeUI(), props => props.default_type === 100);
  assert.doesNotThrow(failed.draw); assert.equal(failed.widgets.length, 2);
  assert.deepEqual(failed.texts.filter(t => t.text === '—').map(t => t.y), [120]);
  for (const ui of [undefined, {}, { widget: {}, edit_widget_group_type: {}, sport_data: {} }]) {
    const unavailable = effectFixture(ui); assert.doesNotThrow(unavailable.draw);
    assert.equal(unavailable.widgets.length, 0); assert.equal(unavailable.texts.filter(t => t.text === '—').length, 3);
  }
});

test('native effect only draws on the active extension data page', () => {
  for (const patch of [{ alive: false }, { workoutForeground: false }, { workoutForeground: undefined }, { session: null },
    { session: { phase: 'paused' } }, { session: { phase: 'finished' } }, { view: 'live' }, { view: 'home' }]) {
    const f = effectFixture(nativeUI()); Object.assign(f.page, patch);
    assert.equal(f.draw(), false); assert.deepEqual(f.widgets, []); assert.deepEqual(f.texts, []);
  }
  const f = effectFixture(nativeUI()); f.page.workoutForeground = false; f.poll.reset(f.page);
  assert.equal(f.draw(), false);
  f.page.workoutForeground = true; assert.equal(f.draw(), true);
  f.page.alive = false; f.poll.reset(f.page); const count = f.widgets.length;
  assert.equal(f.draw(), false); assert.equal(f.widgets.length, count);
});
