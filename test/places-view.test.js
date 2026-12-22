import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../common/places-view.js', import.meta.url), 'utf8');
function harness(rows, mode = 'Outdoor') {
  const views = new Function('listSectors', source.replace(/^import .*;/m, '').replace('export const', 'const') + '\nreturn placesViews;')(() => rows);
  const p = {
    ...views, alive: true, view: 'sectors', setup: { mode },
    buttons: new Map(), texts: [],
    button(label, y, action) { this.buttons.set(label, action); },
    text(value) { this.texts.push(value); },
    render() { this.buttons.clear(); this.texts = []; if (this.view === 'places') this.placesView(); },
    show(view) { this.view = view; this.render(); },
    openBook(value) { this.chosen = value; this.show('book'); },
    click(label) { assert.ok(this.buttons.has(label), label); this.buttons.get(label)(); }
  };
  assert.ok(p.openPlaces('sectors'));
  return p;
}

test('browse downloaded areas by name, page and prefix without a location', () => {
  const rows = ['Zoo', 'Crag', 'Delta', 'Arch'].map(name => ({ name }));
  const p = harness(rows);
  assert.ok(p.buttons.has('Arch'));
  const old = p.buttons.get('Arch');
  p.click('Next');
  assert.ok(p.buttons.has('Zoo'));
  assert.ok(!p.buttons.has('Arch'));
  old(); assert.equal(p.chosen, undefined);
  p.click('Filter'); p.click('ABCDEF'); p.click('C'); p.click('Done');
  assert.ok(!p.buttons.has('Arch'));
  p.click('Crag'); assert.deepEqual(p.chosen.areas, [rows[1]]);
});

test('subareas restrict the catalogue and Back returns to the parent', () => {
  for (const mode of ['Outdoor', 'Boulder']) {
    const rows = [{ name: 'East', path: ['Rock', 'East'] }, { name: 'West', path: ['Rock', 'West'] }, { name: 'Other' }];
    const p = harness(rows, mode);
    p.click('Rock ›'); p.click('Back'); assert.ok(p.buttons.has('Other'));
    p.click('Rock ›'); p.click(mode === 'Outdoor' ? 'All routes' : 'All problems');
    assert.deepEqual(p.chosen.areas, rows.slice(0, 2));
  }
});

test('empty areas offer Back and stale controls cannot choose a route for a new session', () => {
  const p = harness([]);
  assert.ok(p.texts.includes('No areas on watch'));
  assert.ok(p.texts.includes('Settings → Offline areas'));
  assert.deepEqual([...p.buttons.keys()], ['Back']);
  p.click('Back'); assert.equal(p.view, 'sectors');
  const boulder = harness([], 'Boulder');
  assert.ok(boulder.texts.includes('No areas on watch'));
  assert.ok(boulder.texts.includes('Settings → Offline areas'));
  assert.deepEqual([...boulder.buttons.keys()], ['Back']);
  const q = harness([{ name: 'Arch' }]);
  q.session = { mode: 'Outdoor' }; q.click('Arch'); assert.equal(q.chosen, undefined);
});

test('deep locations paginate independently of the area picker', () => {
  const path = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'Wall'];
  const p = harness([{ name: 'Wall', path }]);
  for (const name of path.slice(0, -1)) p.click(name + ' ›');
  p.click('G ⓘ');
  assert.ok(p.texts.includes('1. A'));
  p.click('Next');
  assert.ok(p.texts.includes('7. G'));
  p.click('Back');
  p.click('Wall');
  assert.deepEqual(p.chosen.path, path.slice(0, -1));
});
