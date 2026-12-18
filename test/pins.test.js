import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pinKinds, validatePinDetails } from '../common/live-map.js';
import { validFix } from '../common/outdoor.js';

function setup() {
  let now = 1000000;
  const values = new Map([['crux.view', JSON.stringify({ tab: 'Live' })], ['crux.history', 'unchanged']]);
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const node = type => (props, children = []) => ({ type, props, children });
  const source = readFileSync(new URL('../setting/pins.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '').replace(/export /g, '');
  const view = new Function('pinKinds', 'validatePinDetails', 'validFix', 'View', 'Text', 'TextInput', 'Button', 'Date', source + '\nreturn livePinView;')(
    pinKinds, validatePinDetails, validFix, node('View'), node('Text'), node('TextInput'), node('Button'), { now: () => now });
  let frame = { startedAt: 10000, at: 20000, mode: 'Outdoor', phase: 'rest', map: { fix: { lat: 45, lon: -120 }, fixAt: 19900, start: null, pins: [] } };
  let receivedAt = now;
  const update = changes => { frame = { ...frame, ...changes }; receivedAt = now; storage.setItem('crux.live', JSON.stringify({ frame, receivedAt })); };
  update({});
  const render = () => {
    const nodes = [];
    const walk = value => { if (value) { nodes.push(value); (value.children || []).forEach(child => { if (child && typeof child === 'object') walk(child); }); } };
    walk(view(storage, frame, receivedAt)); return nodes;
  };
  const button = label => {
    const found = render().find(node => node.type === 'Button' && node.props.label === label);
    assert.ok(found, `Missing ${label}`); return found.props.onClick;
  };
  const input = (label, value) => {
    const found = render().find(node => node.type === 'TextInput' && node.props.label === label);
    assert.ok(found, `Missing ${label}`); found.props.onChange(value);
  };
  return { storage, update, render, button, click: label => button(label)(), input, advance: ms => { now += ms; },
    request: () => JSON.parse(storage.getItem('crux.livePin') || 'null'), labels: () => render().filter(node => node.type === 'Text').flatMap(node => node.children) };
}

const nameLabel = 'Pin name (1–24 characters)';
const noteLabel = 'Pin note (optional, up to 100 characters)';

test('native pin draft survives redraw and saves latest details with current watch frame id, without coordinates or history writes', () => {
  const ui = setup();
  ui.click('Add pin'); ui.click('Water');
  ui.input(nameLabel, '  Spring  '); ui.input(noteLabel, '  Filter water  ');
  assert.equal(ui.request().name, '  Spring  ');
  const oldSave = ui.button('Save pin');
  ui.update({ at: 21000 }); ui.input(nameLabel, '  Lower spring  ');
  oldSave();
  assert.deepEqual(ui.request(), { startedAt: 10000, kind: 'Water', name: 'Lower spring', note: 'Filter water', id: 21000 });
  assert.equal(ui.storage.getItem('crux.history'), 'unchanged');
  assert.ok(!ui.render().some(node => ['Add pin', 'Cancel pin draft', 'Clear expired request'].includes(node.props.label)));
  ui.update({ at: 22000, map: { fix: { lat: 45, lon: -120 }, fixAt: 22000, pins: [{ lat: 46, lon: -121, id: 21000, kind: 'Water', name: 'Lower spring', note: 'Filter water' }] } });
  assert.ok(ui.labels().includes('Pin 1 saved on watch.'));
  assert.ok(ui.labels().some(label => label.includes('1. Lower spring · Water')));
  assert.ok(ui.labels().includes('Filter water'));
});

test('input is bounded, invalid details cannot save and stale cancel cannot remove changed draft or pending request', () => {
  const ui = setup(); ui.click('Add pin');
  ui.click('Save pin'); assert.equal(ui.request().id, undefined);
  const cancel = ui.button('Cancel pin draft');
  ui.input(nameLabel, 'x'.repeat(30)); ui.input(noteLabel, 'y'.repeat(110));
  assert.equal(ui.request().name.length, 24); assert.equal(ui.request().note.length, 100);
  cancel(); assert.ok(ui.request());
  ui.input(nameLabel, 'Bad\nname'); ui.click('Save pin'); assert.equal(ui.request().id, undefined);
  ui.input(nameLabel, 'Crag');
  const pendingCancel = ui.button('Cancel pin draft');
  ui.click('Save pin'); pendingCancel(); assert.equal(ui.request().id, 20000);
});

test('stale Save rechecks latest session, active map, fix, capacity and tab', () => {
  for (const changes of [
    { startedAt: 15000 }, { phase: 'paused' }, { phase: 'finished' }, { mode: 'Indoor' }, { map: undefined },
    { map: { fix: null, fixAt: null, pins: [] } }, { map: { fix: { lat: 0, lon: 0 }, fixAt: 20000, pins: [] } },
    { map: { fix: { lat: 45, lon: -120 }, fixAt: 0, pins: [] } },
    { map: { fix: { lat: 45, lon: -120 }, fixAt: 20000, pins: Array.from({ length: 12 }, () => ({ lat: 45, lon: -120 })) } },
  ]) {
    const ui = setup(); ui.click('Add pin'); ui.input(nameLabel, 'Point'); const save = ui.button('Save pin');
    ui.update(changes); save(); assert.equal(ui.request().id, undefined);
  }
  const stale = setup(); stale.click('Add pin'); stale.input(nameLabel, 'Point'); const save = stale.button('Save pin');
  stale.advance(6000); save(); assert.equal(stale.request().id, undefined);
  assert.deepEqual(stale.render(), []);
  const exited = setup(); exited.click('Add pin'); exited.input(nameLabel, 'Point'); const exitedSave = exited.button('Save pin');
  exited.storage.setItem('crux.view', JSON.stringify({ tab: 'Logbook' })); exitedSave(); assert.equal(exited.request().id, undefined);
});

test('fresh Signals fix can predate session start, and expiry uses watch time rather than phone time', () => {
  const ui = setup();
  ui.update({ at: 20000, map: { fix: { lat: 45, lon: -120 }, fixAt: 9000, pins: [] } });
  ui.click('Add pin'); ui.input(nameLabel, 'Point'); ui.click('Save pin');
  assert.equal(ui.request().id, 20000);
  // Phone clock is far ahead of watch time and must not expire this request.
  assert.ok(!ui.render().some(node => node.props.label === 'Clear expired request'));
  ui.update({ at: 26000, map: { fix: { lat: 45, lon: -120 }, fixAt: 26000, pins: [] } });
  const clear = ui.button('Clear expired request');
  ui.storage.setItem('crux.livePin', JSON.stringify({ ...ui.request(), id: 26000 })); clear();
  assert.equal(ui.request().id, 26000);
  ui.update({ at: 32000, map: { fix: { lat: 45, lon: -120 }, fixAt: 32000, pins: [] } });
  ui.click('Clear expired request'); assert.equal(ui.request(), null);
  assert.ok(!ui.storage.getItem('crux.livePin'));
});

test('cancel removes only current draft, pins retain real slot numbers and capacity blocks Add', () => {
  const ui = setup(); ui.click('Add pin'); ui.click('Cancel pin draft'); assert.equal(ui.request(), null);
  ui.update({ mode: 'Boulder', map: { fix: { lat: 45, lon: -120 }, fixAt: 20000, pins: [
    { lat: 0, lon: 0 }, { lat: 46, lon: -121 }, { lat: 47, lon: -122, id: 19000, kind: 'Hazard', name: 'Loose rock', note: 'Review footing' },
  ] } });
  assert.ok(ui.labels().some(label => label.startsWith('2. Pin')));
  assert.ok(ui.labels().some(label => label.startsWith('3. Loose rock · Hazard')));
  assert.ok(ui.labels().includes('Review footing'));
  ui.update({ map: { fix: { lat: 45, lon: -120 }, fixAt: 20000, pins: Array.from({ length: 12 }, () => ({ lat: 46, lon: -121 })) } });
  assert.ok(ui.labels().includes('All 12 pin slots are used.'));
  assert.ok(!ui.render().some(node => node.props.label === 'Add pin'));
});
