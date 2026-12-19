import test from 'node:test';
import assert from 'node:assert/strict';
import { createButtonFocus } from '../common/button-focus.js';

const MORE = Symbol('MORE');
function style(spec) {
  const { click_func, longpress_func, ...visual } = spec;
  return visual;
}
function harness() {
  const actions = [];
  const focus = createButtonFocus({ prop: { MORE }, createWidget() { throw Error('Must reuse buttons'); } });
  function add(overrides = {}, view = 'menu') {
    const widget = {
      paints: [], failure: null, native: {}, callbackRegistrations: 1,
      touch() { const click = this.native.click_func; click(this); },
      setProperty(property, value) {
        assert.equal(property, MORE);
        this.paints.push(value);
        if (Object.hasOwn(value, 'click_func')) this.callbackRegistrations++;
        assert.equal(Object.values(value).some(value => typeof value === 'function'), false);
        if (this.failure === 'throw') throw Error('Deleted widget');
        if (this.failure === 'false') return false;
        Object.assign(this.native, value);
      }
    };
    const spec = { x: 78, y: 100, w: 324, h: 52, radius: 20, text: 'Start', text_size: 24,
      normal_color: 0x25323e, press_color: 0x526947, color: 0xf4f7fa,
      click_func: button => actions.push(button), ...overrides };
    widget.native = { ...spec };
    focus.add(widget, spec, view);
    return { widget, spec };
  }
  return { focus, add, actions };
}
function latest(widget) { return widget.paints[widget.paints.length - 1]; }
function highlighted(widget) {
  assert.equal(latest(widget).normal_color, 0x72dce8);
  assert.equal(latest(widget).press_color, 0x72dce8);
  assert.equal(latest(widget).color, 0x090d10);
}

test('empty controls never paint, focus or activate and invalid movement is ignored', () => {
  const { focus, add, actions } = harness();
  assert.equal(focus.active(), false);
  assert.equal(focus.clear(), false);
  assert.equal(focus.move(1), false);
  assert.equal(focus.move(-1), false);
  assert.equal(focus.press(), false);
  const { widget } = add();
  for (const value of [0, 2, -2, NaN, undefined, '1']) assert.equal(focus.move(value), false);
  assert.equal(widget.paints.length, 0);
  assert.deepEqual(actions, []);
});

test('movement uses visual rows within six pixels then x, independent of insertion order', () => {
  const { focus, add } = harness();
  const bottom = add({ text: 'Back', y: 350 });
  const right = add({ text: 'Right', x: 245, y: 100, w: 155 });
  const left = add({ text: 'Left', x: 80, y: 106, w: 155 });
  const nextRow = add({ text: 'Second row', y: 113 });
  for (const entry of [left, right, nextRow, bottom, left]) {
    assert.equal(focus.move(1), true);
    highlighted(entry.widget);
  }
  assert.deepEqual(latest(bottom.widget), style(bottom.spec));
  focus.clear();
  assert.equal(focus.move(-1), true);
  highlighted(bottom.widget);
  assert.equal(focus.move(-1), true);
  highlighted(nextRow.widget);
});

test('row grouping is anchored so a staircase of near rows does not change sorting', () => {
  const { focus, add } = harness();
  const last = add({ x: 10, y: 112 });
  const middle = add({ x: 100, y: 106 });
  const top = add({ x: 200, y: 100 });
  focus.move(1); highlighted(middle.widget);
  focus.move(1); highlighted(top.widget);
  focus.move(1); highlighted(last.widget);
});

test('highlight updates visual fields only and restores primary and normal colors', () => {
  const { focus, add } = harness();
  const primary = add({ normal_color: 0xc5fa45, color: 0x090d10, text: 'Begin' });
  const normal = add({ text: 'Back', y: 200 });
  const original = { ...primary.spec };
  Object.freeze(primary.spec);
  focus.move(1);
  highlighted(primary.widget);
  assert.deepEqual(latest(primary.widget), { ...style(original), normal_color: 0x72dce8, press_color: 0x72dce8, color: 0x090d10 });
  assert.equal(Object.hasOwn(latest(primary.widget), 'click_func'), false);
  assert.equal(primary.widget.native.click_func, primary.spec.click_func);
  focus.move(1);
  assert.deepEqual(latest(primary.widget), style(original));
  highlighted(normal.widget);
  assert.equal(focus.clear(), true);
  assert.deepEqual(latest(normal.widget), style(normal.spec));
  assert.equal(focus.active(), false);
  assert.equal(focus.clear(), false);
  assert.deepEqual(primary.spec, original);
});

test('press restores before the exact guarded callback and supplies native widget argument', () => {
  const { focus, add } = harness();
  let alive = true;
  const calls = [];
  const entry = add({ click_func(widget) {
    assert.equal(focus.active(), false);
    assert.deepEqual(latest(widget), style(entry.spec));
    if (!alive) return;
    calls.push(widget);
  } });
  assert.deepEqual(calls, []);
  focus.move(1);
  assert.deepEqual(calls, []);
  assert.equal(focus.press(), true);
  assert.deepEqual(calls, [entry.widget]);
  assert.equal(focus.press(), false);
  alive = false;
  focus.move(1);
  assert.equal(focus.press(), true);
  assert.equal(calls.length, 1);
});

test('reset drops widgets and focus without painting even deleted widgets', () => {
  const { focus, add, actions } = harness();
  const old = add();
  focus.move(1);
  const paints = old.widget.paints.length;
  old.widget.failure = 'throw';
  focus.reset();
  assert.equal(old.widget.paints.length, paints);
  assert.equal(focus.active(), false);
  assert.equal(focus.press(), false);
  assert.equal(focus.move(1), false);
  assert.equal(focus.clear(), false);
  add({ text: 'New' });
  assert.equal(focus.active(), false);
  assert.deepEqual(actions, []);
});

test('paint failure entering or leaving focus cannot leave a logically active action', () => {
  for (const failure of ['throw', 'false']) {
    const { focus, add, actions } = harness();
    const first = add();
    first.widget.failure = failure;
    assert.equal(focus.move(1), false);
    assert.equal(focus.active(), false);
    assert.equal(focus.press(), false);
    first.widget.failure = null;
    assert.equal(focus.move(1), true);
    const second = add({ y: 200 });
    first.widget.failure = failure;
    assert.equal(focus.move(1), false);
    assert.equal(second.widget.paints.length, 0);
    assert.equal(focus.press(), false);
    assert.deepEqual(actions, []);
  }
});

test('failed restore on press blocks the callback and clear still reports prior focus', () => {
  const { focus, add, actions } = harness();
  const entry = add();
  focus.move(1);
  entry.widget.failure = 'throw';
  assert.equal(focus.press(), false);
  assert.equal(focus.active(), false);
  assert.deepEqual(actions, []);
  entry.widget.failure = null;
  focus.move(1);
  entry.widget.failure = 'false';
  assert.equal(focus.clear(), true);
  assert.equal(focus.active(), false);
  assert.equal(focus.press(), false);
});

test('only deliberate press-driven synchronous rerenders retain unchanged repeat controls', () => {
  for (const text of ['+', '−', 'Next', 'Previous']) {
    const { focus, add } = harness();
    let calls = 0;
    let entry;
    function render() {
      focus.reset();
      entry = add({ text, click_func() { calls++; focus.clear(); render(); } }, 'fields');
    }
    render();
    focus.move(1);
    const first = entry;
    assert.equal(focus.press(), true);
    assert.equal(calls, 1);
    assert.equal(focus.active(), true);
    highlighted(entry.widget);
    assert.equal(first.widget.paints.length, 2);
    assert.equal(focus.press(), true);
    assert.equal(calls, 2);
    focus.clear();
    assert.equal(focus.press(), false);
    assert.equal(calls, 2);
  }
});

test('ordinary renders and touch clear remove repeat focus without invoking the control', () => {
  const { focus, add } = harness();
  let calls = 0;
  const spec = { text: 'Next', click_func() { calls++; } };
  add(spec, 'routes');
  focus.move(1);
  focus.reset();
  add(spec, 'routes');
  assert.equal(focus.active(), false);
  assert.equal(focus.press(), false);
  focus.move(1);
  focus.clear();
  focus.reset();
  add(spec, 'routes');
  assert.equal(focus.active(), false);
  assert.equal(calls, 0);
});

test('repeat requires identical label x y and a supplied matching view', () => {
  for (const change of [{ text: 'Previous' }, { x: 79 }, { y: 101 }, { view: 'another' }, { view: null }]) {
    const { focus, add } = harness();
    let calls = 0;
    add({ text: 'Next', click_func() {
      calls++;
      focus.reset();
      const { view, ...spec } = change;
      add({ text: 'Next', ...spec }, Object.hasOwn(change, 'view') ? view : 'routes');
    } }, 'routes');
    focus.move(1); focus.press();
    assert.equal(calls, 1);
    assert.equal(focus.active(), false);
  }
  const { focus, add } = harness();
  const spec = { text: '+', click_func() { focus.reset(); add({ text: '+' }, null); } };
  add(spec, null); focus.move(1); focus.press();
  assert.equal(focus.active(), false);
});

test('new nonrepeat controls never inherit focus even at identical geometry', () => {
  for (const text of ['Save', 'Begin', 'Back', '-', 'Next pitch', 'Confirm']) {
    const { focus, add } = harness();
    add({ text, click_func() { focus.reset(); add({ text }, 'same'); } }, 'same');
    focus.move(1); focus.press();
    assert.equal(focus.active(), false, text);
  }
});

test('no rerender, no reset and delayed registration cannot retain repeat focus', () => {
  for (const behavior of ['none', 'add', 'later']) {
    const { focus, add } = harness();
    let later;
    add({ text: '+', click_func() {
      if (behavior === 'add') add({ text: '+' }, 'fields');
      if (behavior === 'later') { focus.reset(); later = () => add({ text: '+' }, 'fields'); }
    } }, 'fields');
    focus.move(1); focus.press();
    if (later) later();
    assert.equal(focus.active(), false, behavior);
  }
});

test('a screen transition cancels repeat even if it returns to the initial view synchronously', () => {
  const { focus, add } = harness();
  add({ text: 'Next', click_func() {
    focus.reset(); add({ text: 'Back' }, 'other');
    focus.reset(); add({ text: 'Next' }, 'initial');
  } }, 'initial');
  focus.move(1); focus.press();
  assert.equal(focus.active(), false);
});

test('retained focus restores the new control actual colors and cannot press recursively', () => {
  const { focus, add } = harness();
  let recursive;
  let replacement;
  add({ text: '+', click_func() {
    focus.reset();
    replacement = add({ text: '+', normal_color: 0xc5fa45, color: 0x090d10 }, 'fields');
    recursive = focus.press();
  } }, 'fields');
  focus.move(1); focus.press();
  assert.equal(recursive, false);
  assert.equal(focus.active(), true);
  highlighted(replacement.widget);
  focus.clear();
  assert.deepEqual(latest(replacement.widget), style(replacement.spec));
});

test('failed repeat highlight cancels carryover without invoking a replacement callback', () => {
  const focus = createButtonFocus({ prop: { MORE } });
  let calls = 0;
  const base = { x: 80, y: 100, w: 155, h: 52, text: 'Next', normal_color: 1, press_color: 2, color: 3 };
  const good = { setProperty() {} };
  focus.add(good, { ...base, click_func() {
    focus.reset();
    focus.add({ setProperty() { throw Error('Unavailable'); } }, { ...base, click_func() { calls++; } }, 'routes');
    focus.add(good, { ...base, click_func() { calls++; } }, 'routes');
  } }, 'routes');
  focus.move(1); focus.press();
  assert.equal(focus.active(), false);
  assert.equal(focus.press(), false);
  assert.equal(calls, 0);
});

test('invalid registrations and unavailable UI fail softly without activity', () => {
  const { focus, add } = harness();
  focus.add(null, {});
  focus.add({}, {});
  focus.add({ setProperty() {} }, { click_func() {}, x: NaN, y: 1, w: 1, h: 1 });
  assert.equal(focus.move(1), false);
  const unavailable = createButtonFocus({});
  unavailable.add(add().widget, { x: 0, y: 0, w: 100, h: 52, click_func() { throw Error('Never called'); } });
  assert.equal(unavailable.move(1), false);
  assert.equal(unavailable.press(), false);
});


test('all native partial color patches exclude callbacks while touch and key actions stay functional', () => {
  const { focus, add } = harness();
  let calls = 0;
  const callback = widget => {
    focus.clear();
    assert.equal(widget.native.click_func, callback);
    calls++;
  };
  const longpress = () => {};
  const entry = add({ click_func: callback, longpress_func: longpress });
  for (let i = 0; i < 4; i++) {
    assert.equal(focus.move(1), true);
    highlighted(entry.widget);
    assert.equal(focus.clear(), true);
    assert.deepEqual(entry.widget.native, entry.spec);
  }
  focus.move(1);
  entry.widget.touch();
  assert.equal(calls, 1);
  assert.equal(focus.active(), false);
  focus.move(1);
  assert.equal(focus.press(), true);
  assert.equal(calls, 2);
  assert.equal(entry.widget.callbackRegistrations, 1);
  assert.equal(entry.widget.native.click_func, callback);
  assert.equal(entry.widget.native.longpress_func, longpress);
  assert.ok(entry.widget.paints.length > 0);
  for (const patch of entry.widget.paints) {
    assert.equal(Object.hasOwn(patch, 'click_func'), false);
    assert.equal(Object.hasOwn(patch, 'longpress_func'), false);
    assert.equal(Object.values(patch).some(value => typeof value === 'function'), false);
    assert.deepEqual([patch.x, patch.y, patch.w, patch.h], [78, 100, 324, 52]);
  }
});

test('painting whitelists scalar layout fields even when unrelated callbacks or objects are present', () => {
  const { focus, add } = harness();
  const entry = add({ text_size: () => 24, longpress_func() {}, custom_callback() {}, metadata: { callback() {} } });
  focus.move(1);
  focus.clear();
  for (const patch of entry.widget.paints) {
    assert.equal(Object.hasOwn(patch, 'text_size'), false);
    assert.equal(Object.hasOwn(patch, 'longpress_func'), false);
    assert.equal(Object.hasOwn(patch, 'custom_callback'), false);
    assert.equal(Object.hasOwn(patch, 'metadata'), false);
    assert.ok(Object.values(patch).every(value => ['number', 'string'].includes(typeof value)));
  }
  assert.equal(entry.widget.native.text_size, entry.spec.text_size);
  assert.equal(entry.widget.native.custom_callback, entry.spec.custom_callback);
  assert.equal(entry.widget.callbackRegistrations, 1);
});
