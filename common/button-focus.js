const REPEAT = ['+', '−', 'Next', 'Previous'];
const PAINT = ['x', 'y', 'w', 'h', 'text', 'normal_color', 'press_color', 'color', 'radius', 'text_size'];

// Adjacent controls within six vertical pixels share a row anchored at its top.
function visualOrder(buttons) {
  const sorted = buttons.slice().sort((a, b) => a.spec.y - b.spec.y || a.spec.x - b.spec.x);
  const ordered = [];
  for (let i = 0; i < sorted.length;) {
    let end = i + 1;
    while (end < sorted.length && sorted[end].spec.y - sorted[i].spec.y <= 6) end++;
    ordered.push(...sorted.slice(i, end).sort((a, b) => a.spec.x - b.spec.x || a.spec.y - b.spec.y));
    i = end;
  }
  return ordered;
}

export function createButtonFocus(ui) {
  let buttons = [];
  let focused = null;
  let pressing = false;
  let repeat = null;

  function paint(entry, highlight) {
    try {
      const spec = highlight ? { ...entry.spec, normal_color: 0x72dce8, press_color: 0x72dce8, color: 0x090d10 } : { ...entry.spec };
      if (highlight && entry.view === 'home') { spec.normal_color = 0; spec.color = 0x74f896; }
      if (entry.widget.setProperty(ui.prop.MORE, spec) !== false) return true;
    } catch (_) {}
    repeat = null;
    return false;
  }
  function release() {
    const entry = focused;
    focused = null;
    return !entry || paint(entry, false);
  }

  return {
    add(widget, spec, view, preferred = false) {
      if (!widget || typeof widget.setProperty !== 'function' || !spec || typeof spec.click_func !== 'function' ||
          !['x', 'y', 'w', 'h'].every(key => Number.isFinite(spec[key]))) return;
      // Re-registering native callbacks during a color update retains the page.
      const style = {};
      PAINT.forEach(key => {
        if (typeof spec[key] === 'number' || typeof spec[key] === 'string') style[key] = spec[key];
      });
      const entry = { widget, spec: style, click: spec.click_func, view, preferred };
      buttons.push(entry);
      if (!repeat || !repeat.ready) return;
      if (view !== repeat.view) { repeat = null; return; }
      if (spec.text === repeat.text && spec.x === repeat.x && spec.y === repeat.y && !focused && paint(entry, true)) focused = entry;
    },
    // Called before old widgets are deleted. Never paint a widget being removed.
    reset() {
      buttons = [];
      focused = null;
      if (pressing && repeat) repeat.ready = true;
      else repeat = null;
    },
    clear() {
      const hadFocus = Boolean(focused);
      if (!pressing) repeat = null;
      release();
      return hadFocus;
    },
    active() { return Boolean(focused); },
    move(delta) {
      if ((delta !== 1 && delta !== -1) || !buttons.length) return false;
      repeat = null;
      const ordered = visualOrder(buttons);
      const index = ordered.indexOf(focused);
      let next;
      if (index < 0) {
        if (delta < 0) ordered.reverse();
        next = ordered.find(entry => entry.preferred) || ordered[0];
      } else next = ordered[(index + delta + ordered.length) % ordered.length];
      if (!release() || !paint(next, true)) return false;
      focused = next;
      return true;
    },
    press() {
      if (!focused || pressing) return false;
      const entry = focused;
      if (!release()) return false;
      pressing = true;
      repeat = entry.view != null && REPEAT.includes(entry.spec.text)
        ? { text: entry.spec.text, x: entry.spec.x, y: entry.spec.y, view: entry.view, ready: false } : null;
      try {
        const click = entry.click;
        click(entry.widget);
        return true;
      } finally {
        pressing = false;
        repeat = null;
      }
    }
  };
}
