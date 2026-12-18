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
  assert.deepEqual(calls.map(c => c.type), ['duration', 'calories', 'altitude', 'total_up_altitude']);
  ['01:15:15', '123.45', '-9.99', '1,234.56'].forEach((v, i) => reply(calls[i], v));
  assert.deepEqual(page.session.nativeWorkout, { duration: '01:15:15', calories: '123.45', altitude: '-9.99', total_up_altitude: '1,234.56' });
  time(14999); poll(page); assert.equal(calls.length, 4);
  time(15000); poll(page); assert.equal(calls.length, 8);
  assert.deepEqual(page.session.nativeWorkout, {});
  reply(calls[0], 'late previous batch');
  assert.deepEqual(page.session.nativeWorkout, {});
});

test('bad native results and unavailable APIs never leak or retain stale values', () => {
  const { poll, page, calls, time } = fixture();
  poll(page); reply(calls[0], '00:10');
  time(15000); poll(page);
  for (const value of [null, 12, {}, [], '', '   ', 'NaN', 'Infinity', 'undefined', 'x\ny', 'x'.repeat(81)]) reply(calls[4], value);
  calls[5].callback({ code: 0, data: 'bad JSON' });
  calls[6].callback({ code: 0, data: '{}' });
  reply(calls[7], '100', 1);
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
    poll(page); assert.equal(calls.length, 4);
    page.alive = true; page.workoutForeground = true; page.session = old; old.phase = 'rest';
    reply(calls[1], 'late after resume'); assert.equal(old.nativeWorkout, undefined);
    poll(page); assert.equal(calls.length, 4);
    time(15000); poll(page); reply(calls[4], '00:10'); assert.equal(old.nativeWorkout.duration, '00:10');
  }
});

test('session replacement and implicit inactive ticks reject outstanding callbacks', () => {
  const { poll, page, calls, time } = fixture();
  poll(page); const old = page.session;
  page.session = { phase: 'climb' };
  reply(calls[0], 'old session'); assert.deepEqual(old.nativeWorkout, {});
  time(15000); poll(page); assert.equal(old.nativeWorkout, undefined);
  page.workoutForeground = false; poll(page); reply(calls[4], 'hidden');
  assert.equal(page.session.nativeWorkout, undefined);
  delete page.workoutForeground; poll(page); assert.equal(calls.length, 8);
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
