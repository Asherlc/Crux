import test from 'node:test';
import assert from 'node:assert/strict';
import { editWorkout } from '../.tools/workout-editor.js';
import { validatePlan, targets } from '../common/workouts.js';
import { parseLibrary } from '../common/training.js';

class Element extends EventTarget {
  constructor(tag, doc) {
    super(); this.tagName = tag; this.ownerDocument = doc; this.children = []; this.parentNode = null;
    this.value = ''; this.checked = false; this.disabled = false; this.hidden = false;
    this.className = ''; this.id = ''; this.style = {}; this.attributes = {}; this.ownText = '';
  }
  set innerHTML(_) { throw Error('Unsafe HTML'); }
  set textContent(value) { this.replaceChildren(); this.ownText = String(value); }
  get textContent() { return this.ownText + this.children.map(child => child.textContent).join(''); }
  append(...nodes) {
    for (const node of nodes) {
      if (node.parentNode) node.parentNode.children.splice(node.parentNode.children.indexOf(node), 1);
      node.parentNode = this; this.children.push(node);
    }
  }
  replaceChildren(...nodes) { for (const child of this.children) child.parentNode = null; this.children = []; this.ownText = ''; this.append(...nodes); }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key]; }
  focus() { this.ownerDocument.activeElement = this; }
  fire(type) { this.dispatchEvent(new Event(type, { cancelable: true })); }
  click() {
    if (this.disabled) return;
    this.fire('click');
    if (this.type === 'submit') {
      let form = this.parentNode;
      while (form && form.tagName !== 'form') form = form.parentNode;
      if (form) form.fire('submit');
    }
  }
}
const walk = node => [node, ...node.children.flatMap(walk)];
const climbing = (grade = '5.9', discipline = 'lead', system = 'YDS') => ({ discipline, system, grade, reps: 2, restSeconds: 60, climbSeconds: 0, offset: 0 });
function harness(item = null, options = {}) {
  const doc = { activeElement: null, createElement(tag) { return new Element(tag, this); },
    getElementById(id) { return walk(this.body).find(node => node.id === id) || null; } };
  doc.body = doc.createElement('body');
  const container = doc.createElement('div'); doc.body.append(container);
  const saved = []; let cancelled = 0;
  editWorkout(container, item, value => {
    if (options.save) options.save(value);
    saved.push(value); container.replaceChildren();
  }, () => { cancelled++; container.replaceChildren(); });
  const h = { doc, container, saved, cancelled: () => cancelled,
    nodes: () => walk(container), text: () => container.textContent,
    field(id) { const node = doc.getElementById(id); assert.ok(node, id); return node; },
    input(id, value) {
      const node = this.field(id); node.focus();
      if (node.type === 'checkbox') node.checked = value; else node.value = String(value);
      node.fire(node.tagName === 'select' || node.type === 'checkbox' ? 'change' : 'input');
    },
    button(label) { const node = walk(container).find(node => node.tagName === 'button' && node.textContent === label); assert.ok(node, label); return node; },
    click(label) { this.button(label).click(); },
    select(index) { const list = walk(container).find(node => node.tagName === 'ol'); assert.ok(list.children[index]); list.children[index].children[0].click(); },
    labels() { const list = walk(container).find(node => node.tagName === 'ol'); return list.children.map(child => child.textContent); }
  };
  return h;
}

test('new editor is a native labeled form with host classes and no duplicate heading or inline layout', () => {
  const h = harness();
  assert.equal(h.nodes().some(node => node.tagName === 'h2'), false);
  assert.ok(h.nodes().some(node => node.className === 'workout-form'));
  assert.ok(h.nodes().some(node => node.className === 'field-grid'));
  assert.ok(h.nodes().every(node => Object.keys(node.style).length === 0));
  for (const id of ['workout-name', 'workout-description', 'save-workout', 'cancel-workout']) assert.ok(h.field(id));
  assert.match(h.text(), /1 exercise · 1 round · 1 step per round · 3 attempts/);
  assert.deepEqual(h.labels(), ['5.9 · Lead · 3 reps']);
  h.input('workout-name', '  First workout  '); h.click('Save workout');
  assert.equal(h.saved[0].name, 'First workout');
  assert.deepEqual(h.saved[0].plan, validatePlan(h.saved[0].plan));
  assert.equal(h.container.children.length, 0);
});

test('typing keeps native fields focused and present through incomplete numbers and validation errors', () => {
  const h = harness();
  const reps = h.field('step-reps'), name = h.field('workout-name');
  for (const value of ['', '-', '1e', '9']) {
    h.input('step-reps', value);
    assert.equal(h.field('step-reps'), reps); assert.equal(h.doc.activeElement, reps);
  }
  h.input('workout-name', 'Draft'); h.input('step-rest', ''); h.click('Save workout');
  assert.equal(h.saved.length, 0); assert.match(h.text(), /Rest seconds/);
  assert.equal(h.doc.activeElement.getAttribute('role'), 'alert');
  assert.equal(h.field('step-rest').value, ''); assert.equal(h.field('workout-name'), name);
  h.input('step-rest', '0'); h.input('step-seconds', '0'); h.click('Save workout');
  assert.equal(h.saved[0].plan.exercises[0].reps, 9);
  assert.equal(h.saved[0].plan.exercises[0].restSeconds, 0);
});

test('mixed imported disciplines and optional absent flags survive note-only edits without mutating input', () => {
  const item = { name: 'Mixed', plan: { exercises: [climbing(), climbing('5.10a', 'top-rope'), climbing('V2', 'boulder', 'V')], rounds: 2 } };
  const before = JSON.stringify(item), h = harness(item);
  assert.equal(h.field('workout-type').value, 'Indoor');
  h.input('workout-description', '  Notes\nSecond line\r\nThird line  ');
  h.click('Save workout');
  assert.equal(JSON.stringify(item), before);
  const result = h.saved[0].plan;
  assert.deepEqual(result.exercises, item.plan.exercises);
  assert.equal(result.description, 'Notes\nSecond line\r\nThird line');
  assert.ok(result.exercises.every(step => !Object.hasOwn(step, 'open') && !Object.hasOwn(step, 'anyGrade')));
});

test('explicit false imported flags remain false and flat plans become editable extended plans', () => {
  const flat = { name: 'Old', plan: { discipline: 'lead', system: 'YDS', grade: '5.8', reps: 1, restSeconds: 0 } };
  const h = harness(flat); h.input('workout-name', 'Updated'); h.click('Save workout');
  assert.equal(h.saved[0].plan.exercises.length, 1);
  assert.equal(h.saved[0].plan.exercises[0].grade, '5.8');
  assert.equal(h.saved[0].plan.exercises[0].reps, 1);
  const explicit = harness({ name: 'Explicit', plan: { exercises: [{ ...climbing(), open: false, anyGrade: false }], rounds: 1 } });
  explicit.input('workout-description', 'Notes'); explicit.click('Save workout');
  assert.equal(explicit.saved[0].plan.exercises[0].open, false);
  assert.equal(explicit.saved[0].plan.exercises[0].anyGrade, false);
});

test('resolved grades update source exercise labels without rebuilding inputs', () => {
  const h = harness({ name: 'Reference', plan: { exercises: [climbing()], rounds: 1 } });
  const offset = h.field('step-offset'); h.input('step-offset', '1');
  assert.equal(h.field('step-offset'), offset); assert.equal(h.doc.activeElement, offset);
  assert.deepEqual(h.labels(), ['5.10a · Lead · 2 reps']);
  assert.match(h.text(), /Resolved grade · YDS 5.10a/);
  h.input('step-grade', '5.15d'); h.input('step-offset', '10');
  assert.deepEqual(h.labels(), ['5.15d · Lead · 2 reps']);
});

test('new preset switches preserve metadata without replacement prompts until exercises were changed', () => {
  const h = harness(); h.input('workout-name', 'Kept'); h.input('workout-rounds', '2'); h.input('workout-description', 'Training');
  h.input('workout-type', 'Hangboard');
  assert.equal(h.nodes().some(node => node.textContent === 'Replace exercises'), false);
  assert.equal(h.field('hold-name').value, 'Edge');
  h.input('workout-type', 'Bouldering');
  assert.equal(h.field('step-discipline').value, 'boulder');
  assert.equal(h.field('workout-name').value, 'Kept'); assert.equal(h.field('workout-rounds').value, '2');
  assert.equal(h.field('workout-description').value, 'Training');
  h.input('step-reps', '8'); h.input('workout-type', 'Hangboard');
  assert.ok(h.button('Replace exercises')); assert.equal(h.field('workout-type').value, 'Bouldering');
  assert.equal(h.doc.activeElement, h.button('Keep editing'));
  h.click('Keep editing'); assert.equal(h.field('step-reps').value, '8');
  h.input('workout-type', 'Hangboard'); h.click('Replace exercises');
  assert.equal(h.field('hold-name').value, 'Edge');
});

test('existing incompatible mode switches require confirmation and compatible switches preserve exercises', () => {
  const item = { name: 'Saved', plan: { exercises: [climbing(), climbing('V2', 'boulder', 'V')], rounds: 3, sets: [{ start: 1, end: 2, repeats: 2 }] } };
  const h = harness(item); h.input('workout-type', 'Hangboard');
  assert.equal(h.field('step-discipline').value, 'lead');
  h.click('Keep editing'); h.input('workout-type', 'Hangboard'); h.click('Replace exercises');
  assert.equal(h.nodes().some(node => node.id === 'set-0-start'), false);
  assert.equal(h.field('workout-rounds').value, '3');
  h.click('Save workout'); assert.equal(h.saved[0].plan.exercises[0].discipline, 'hangboard');
  const b = harness({ name: 'Boulder', plan: { exercises: [climbing('V3', 'boulder', 'V')], rounds: 1 } });
  b.input('workout-type', 'Indoor');
  assert.equal(b.field('step-grade').value, 'V3'); assert.equal(b.nodes().some(node => node.textContent === 'Replace exercises'), false);
});

test('exercise duplicate move and remove preserve fixed set positions and use bounded source rows', () => {
  const h = harness({ name: 'Sets', plan: { exercises: [climbing('5.8'), climbing('5.10a')], rounds: 2, sets: [{ start: 1, end: 2, repeats: 3 }] } });
  h.click('Duplicate exercise');
  assert.equal(h.labels().length, 3); h.click('Move down'); h.click('Move up');
  assert.equal(h.field('set-0-start').value, '1'); assert.equal(h.field('set-0-end').value, '2');
  h.click('Remove exercise'); h.click('Keep editing'); assert.equal(h.labels().length, 3);
  h.click('Remove exercise'); h.click('Confirm remove'); assert.equal(h.labels().length, 2);
  h.click('Save workout');
  const plan = h.saved[0].plan;
  assert.deepEqual(plan.sets, [{ start: 1, end: 2, repeats: 3 }]);
  assert.equal(plan.exercises.length, 2); assert.equal(targets(plan).length, 6);
});

test('repeated sets validate with shared helpers, keep incomplete fields and remove cleanly', () => {
  const h = harness(); h.input('workout-name', 'Circuit'); h.click('Add exercise'); h.click('Add set');
  const start = h.field('set-0-start'); h.input('set-0-start', ''); h.click('Save workout');
  assert.equal(h.saved.length, 0); assert.equal(h.field('set-0-start'), start); assert.match(h.text(), /Set start/);
  h.input('set-0-start', '1'); h.input('set-0-end', '2'); h.input('set-0-repeats', '3');
  assert.match(h.text(), /6 steps per round/);
  h.click('Remove set 1'); assert.equal(h.nodes().some(node => node.id === 'set-0-start'), false);
  start.value = '99'; start.fire('input');
  h.click('Save workout'); assert.equal(h.saved[0].plan.sets, undefined);
});

test('open attempts force one manual entry while any-grade and zero timing stay truthful', () => {
  const h = harness(); h.input('workout-name', 'Open'); h.input('step-reps', '9'); h.input('step-seconds', '30');
  h.input('step-open', true);
  assert.equal(h.field('step-reps').disabled, true); assert.equal(h.field('step-reps').value, '1');
  assert.equal(h.field('step-seconds').disabled, true); assert.equal(h.field('step-seconds').value, '0');
  assert.equal(h.field('step-any-grade').checked, true); assert.equal(h.field('step-any-grade').disabled, true);
  h.input('step-open', false);
  assert.equal(h.field('step-reps').value, '9'); assert.equal(h.field('step-seconds').value, '30');
  h.input('step-any-grade', true); assert.match(h.labels()[0], /Any grade/);
  h.input('step-open', true); h.click('Save workout');
  const step = h.saved[0].plan.exercises[0];
  assert.equal(step.reps, 1); assert.equal(step.climbSeconds, 0); assert.equal(step.open, true); assert.equal(step.anyGrade, true);
});

test('hangboard uses timed holds only and reports shared expansion limits without losing raw drafts', () => {
  const h = harness(); h.input('workout-type', 'Hangboard'); h.input('workout-name', 'Edges');
  assert.equal(h.nodes().some(node => node.id === 'step-grade'), false);
  h.input('hold-name', 'Small edge'); h.input('step-reps', '99'); h.input('workout-rounds', '10'); h.click('Save workout');
  assert.equal(h.saved.length, 0); assert.match(h.text(), /500 holds/); assert.equal(h.field('step-reps').value, '99');
  h.input('workout-rounds', '5'); h.input('step-category', 'Training'); h.click('Save workout');
  const plan = h.saved[0].plan;
  assert.equal(plan.exercises[0].name, 'Small edge'); assert.equal(plan.exercises[0].category, 'Training');
  assert.equal(Object.hasOwn(plan.exercises[0], 'grade'), false); assert.equal(Object.hasOwn(plan.exercises[0], 'offset'), false);
});

test('cancel requires explicit discard only when changed and focuses the inline prompt', () => {
  const clean = harness(); clean.click('Cancel'); assert.equal(clean.cancelled(), 1);
  const h = harness(); h.input('workout-name', 'Unsaved'); h.click('Cancel');
  assert.equal(h.cancelled(), 0); assert.equal(h.doc.activeElement, h.button('Keep editing'));
  const stale = h.button('Discard changes');
  h.input('workout-description', 'New typing'); stale.click(); assert.equal(h.cancelled(), 0);
  h.click('Cancel'); h.click('Keep editing'); assert.equal(h.field('workout-name').value, 'Unsaved');
  h.click('Cancel'); h.click('Discard changes'); assert.equal(h.cancelled(), 1); assert.equal(h.saved.length, 0);
});

test('host save errors are inline and focused, preserve drafts, and allow a corrected retry', () => {
  let attempts = 0;
  const h = harness(null, { save() { if (++attempts === 1) throw Error('Name already exists'); } });
  h.input('workout-name', 'Existing'); h.click('Save workout');
  assert.equal(h.saved.length, 0); assert.match(h.text(), /Name already exists/);
  assert.equal(h.doc.activeElement.getAttribute('role'), 'alert');
  h.input('workout-name', 'New name'); const oldSave = h.field('save-workout'); h.click('Save workout'); oldSave.click();
  assert.equal(h.saved.length, 1); assert.equal(attempts, 2); assert.equal(h.saved[0].name, 'New name');
});

test('raw description controls and name errors use shared validation with no silent truncation', () => {
  for (const description of ['\t', '  \u0000  ', 'x'.repeat(241)]) {
    const h = harness(); h.input('workout-name', 'Draft'); h.input('workout-description', description); h.click('Save workout');
    assert.equal(h.saved.length, 0); assert.equal(h.field('workout-description').value, description); assert.equal(h.doc.activeElement.getAttribute('role'), 'alert');
  }
  for (const name of ['', 'x'.repeat(41), 'bad\u007fname']) {
    const h = harness(); h.input('workout-name', name); h.click('Save workout');
    assert.equal(h.saved.length, 0); assert.equal(h.field('workout-name').value, name);
  }
});

test('stale detached exercise inputs and previous editor callbacks cannot edit the active draft', () => {
  const h = harness(); h.input('workout-name', 'First'); const oldReps = h.field('step-reps');
  h.click('Add exercise'); oldReps.value = '99'; oldReps.fire('input');
  assert.equal(h.field('step-reps').value, '3'); h.select(0); assert.equal(h.field('step-reps').value, '3');
  const oldSave = h.field('save-workout'), oldCancel = h.field('cancel-workout');
  editWorkout(h.container, { name: 'Replacement', plan: { exercises: [climbing('5.8')], rounds: 1 } }, value => h.saved.push(value), () => {});
  oldSave.click(); oldCancel.click(); assert.equal(h.saved.length, 0); assert.equal(h.cancelled(), 0);
  assert.equal(h.doc.getElementById('workout-name').value, 'Replacement');
});

test('source and repeated-set limits stay bounded and the submitted snapshot is fresh', () => {
  const item = { name: 'Bounded', plan: { exercises: Array.from({ length: 8 }, () => climbing()), rounds: 10,
    sets: [{ start: 1, end: 2, repeats: 10 }, { start: 3, end: 4, repeats: 10 }, { start: 5, end: 6, repeats: 10 }, { start: 7, end: 8, repeats: 10 }] } };
  const before = JSON.stringify(item), h = harness(item);
  assert.equal(h.labels().length, 8); assert.equal(h.button('Add exercise').disabled, true); assert.equal(h.button('Duplicate exercise').disabled, true);
  assert.equal(h.button('Add set').disabled, true); assert.ok(h.nodes().length < 300);
  h.click('Save workout'); assert.equal(JSON.stringify(item), before);
  assert.deepEqual(h.saved, parseLibrary([item])); assert.notEqual(h.saved[0].plan.exercises[0], item.plan.exercises[0]);
});

test('all user content is native text and descriptions render multiline without remote capabilities', () => {
  const name = '<img src=x onerror=bad>', h = harness(); h.input('workout-type', 'Hangboard'); h.input('workout-name', name);
  h.input('hold-name', '<script>bad</script>'); h.input('workout-description', 'First\nSecond');
  assert.ok(h.labels()[0].includes('<script>bad</script>'));
  assert.equal(h.nodes().some(node => ['img', 'script', 'iframe'].includes(node.tagName)), false);
  assert.equal(h.field('workout-description').value, 'First\nSecond');
  h.click('Save workout'); assert.equal(h.saved[0].name, name);
});


test('explicit discipline scale and open changes restore focus to their replacement control', () => {
  const h = harness();
  h.input('step-discipline', 'top-rope');
  assert.equal(h.doc.activeElement, h.field('step-discipline'));
  assert.equal(h.field('step-grade').value, '5.9');
  h.input('step-system', 'French');
  assert.equal(h.doc.activeElement, h.field('step-system'));
  assert.equal(h.field('step-grade').value, '1');
  h.input('step-open', true);
  assert.equal(h.doc.activeElement, h.field('step-open'));
  h.click('Add exercise'); h.select(0);
  assert.equal(h.doc.activeElement.getAttribute('aria-pressed'), 'true');
});


test('selected resolved summary uses Planner grade labels and omits requirements for flexible attempts', () => {
  const resolved = h => h.nodes().find(node => node.tagName === 'fieldset').children.find(node => node.tagName === 'p').textContent;
  const boulder = harness({ name: 'Boulder', plan: { exercises: [climbing('V1', 'boulder', 'V')], rounds: 1 } });
  assert.equal(resolved(boulder), 'Resolved grade · V1');
  boulder.input('step-offset', '1');
  assert.equal(resolved(boulder), 'Resolved grade · V2');
  const lead = harness({ name: 'Lead', plan: { exercises: [climbing()], rounds: 1 } });
  assert.equal(resolved(lead), 'Resolved grade · YDS 5.9');
  lead.input('step-system', 'French'); lead.input('step-grade', '6a');
  assert.equal(resolved(lead), 'Resolved grade · French 6a');
  lead.input('step-any-grade', true);
  assert.equal(resolved(lead), 'Any grade');
  lead.input('step-open', true);
  assert.equal(resolved(lead), 'Open manual attempt');
  const hang = harness({ name: 'Holds', plan: { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 7, restSeconds: 20, reps: 3 }], rounds: 1 } });
  assert.equal(resolved(hang), '7s hang · 20s rest');
});


test('boulder editors offer Australian and expanded scales with real saved selections', () => {
  for (const [system, grade] of [['Australian', '12/14'], ['Australian', '36'], ['UIAA', 'IV/V'], ['UIAA', 'XII-'], ['Ewbank', '12/14']]) {
    const h = harness({ name: 'Boulder reference', plan: { exercises: [climbing('V1', 'boulder', 'V')], rounds: 1 } });
    const systems = h.field('step-system').children.map(option => option.value);
    assert.equal(systems.indexOf('Australian'), systems.indexOf('Ewbank') + 1);
    h.input('step-system', system);
    assert.ok(h.field('step-grade').children.some(option => option.value === grade), system + ' ' + grade);
    h.input('step-grade', grade);
    assert.match(h.text(), new RegExp('Resolved grade · ' + system + ' ' + grade));
    h.click('Save workout');
    assert.equal(h.saved[0].plan.exercises[0].grade, grade);
    const reopened = harness(h.saved[0]);
    assert.equal(reopened.field('step-grade').value, grade);
  }
});

test('mixed Indoor boulder reference edits preserve optional flags and imported offsets', () => {
  for (const [system, grade] of [['Australian', '16'], ['UIAA', 'IV/V'], ['Ewbank', '12/14']]) {
    const step = { ...climbing(grade, 'boulder', system), offset: 1 };
    const item = { name: 'Mixed grades', plan: { exercises: [climbing(), step], rounds: 2 } };
    const before = JSON.stringify(item), h = harness(item);
    h.select(1);
    assert.equal(h.field('workout-type').value, 'Indoor');
    assert.equal(h.field('step-grade').value, grade);
    const resolved = targets(item.plan).find(target => target.discipline === 'boulder');
    assert.match(h.text(), new RegExp('Resolved grade · ' + system + ' ' + resolved.grade));
    h.input('workout-description', 'Notes only'); h.click('Save workout');
    assert.deepEqual(h.saved[0].plan.exercises[1], step);
    assert.equal(JSON.stringify(item), before);
    assert.equal(Object.hasOwn(h.saved[0].plan.exercises[1], 'open'), false);
    assert.equal(Object.hasOwn(h.saved[0].plan.exercises[1], 'anyGrade'), false);
  }
});

test('rope selectors retain canonical ladders and reset unsupported boulder references without converting', () => {
  for (const [system, grade] of [['UIAA', 'IV/V'], ['UIAA', 'XII-'], ['Ewbank', '12/14'], ['Australian', '16']]) {
    const h = harness({ name: 'Mixed', plan: { exercises: [climbing(), climbing(grade, 'boulder', system)], rounds: 1 } });
    h.select(1); h.input('step-discipline', 'top-rope');
    assert.equal(h.field('step-system').children.some(option => option.value === 'Australian'), false);
    assert.equal(h.field('step-grade').children.some(option => option.value === grade), false);
    h.click('Save workout');
    assert.equal(h.saved[0].plan.exercises[1].discipline, 'top-rope');
    assert.notEqual(h.saved[0].plan.exercises[1].grade, grade);
  }
  const h = harness({ name: 'Canonical', plan: { exercises: [climbing('V-', 'boulder', 'UIAA'), climbing()], rounds: 1 } });
  h.input('step-discipline', 'lead');
  assert.equal(h.field('step-grade').value, 'V-');
});
