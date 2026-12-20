import { historyMode } from '../common/load.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readImports } from '../common/import.js';
import * as companion from '../common/companion.js';

const source = readFileSync(new URL('../setting/import.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const all = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children || []).flatMap(all)];
const texts = tree => all(tree).filter(node => node.type === 'Text').flatMap(node => node.children);
const base = Math.floor(Date.now() / 1000) * 1000 - 600000;
function activity(offset = 0) {
  return { format: 'TCX', mode: 'Outdoor', startedAt: base + offset, finishedAt: base + offset + 60000,
    pausedMs: 0, trace: [[0, 100, null, 45, -120], [10, null, null, null, null], [20, 120, 0, null, null]],
    traceInterval: 10, sourceSamples: 10, distanceM: 0, gainM: 0, avgHeartRate: 110, maxHeartRate: 120, attempts: [] };
}
const payload = (...activities) => JSON.stringify({ activities });
function harness() {
  const data = new Map([['crux.view', JSON.stringify({ tab: 'Logbook' })]]), writes = [], fail = {};
  const storage = { getItem: key => data.get(key), setItem(key, value) {
    if (key === companion.historyKey && fail.write) throw Error('Write failed');
    writes.push([key, value]); if (!(key === companion.historyKey && fail.silent)) data.set(key, value);
  }, removeItem: key => data.delete(key) };
  const node = type => (props, children = []) => ({ type, props, children });
  const native = { historyMode, View: node('View'), Text: node('Text'), Button: node('Button'), TextInput: node('TextInput') };
  let parses = 0, commits = 0, refreshes = 0;
  const deps = { ...native, readImports(value) { parses++; return readImports(value); },
    importActivities(...args) { commits++; return companion.importActivities(...args); } };
  const importView = new Function(...Object.keys(deps), source + '\nreturn importView;')(...Object.values(deps));
  const render = () => importView(storage, () => { refreshes++; });
  const button = (tree, label) => { const value = all(tree).find(node => node.type === 'Button' && node.props.label === label); assert.ok(value, label); return value.props.onClick; };
  const input = (tree, value) => { const field = all(tree).find(node => node.type === 'TextInput'); assert.ok(field); field.props.onChange(value); };
  const click = label => button(render(), label)();
  const review = raw => { click('Import activities'); input(render(), raw); click('Review activities'); };
  return { storage, data, writes, fail, render, button, input, click, review, reset: () => importView(storage, null),
    parses: () => parses, commits: () => commits, refreshes: () => refreshes };
}

test('native import stays collapsed, reviews real data once and commits original text only after confirmation', () => {
  const h = harness(), raw = payload(activity(), activity(120000));
  assert.deepEqual(texts(h.render()), []);
  h.review(raw);
  const output = texts(h.render());
  assert.ok(output.includes('Activity 1 of 2 · TCX · Climbing'));
  assert.ok(output.includes('0 mapped climbs · 2 of 10 observations'));
  assert.ok(output.includes('Overall distance 0 m · overall gain 0 m'));
  assert.ok(output.includes('Includes GPS coordinates'));
  assert.equal(h.parses(), 1);
  h.render(); h.render(); assert.equal(h.parses(), 1);
  assert.equal(companion.readHistory(h.storage).length, 0);
  h.click('Next activity'); assert.ok(texts(h.render()).includes('Activity 2 of 2 · TCX · Climbing'));
  h.click('Previous activity'); h.click('Import reviewed activities');
  assert.equal(h.commits(), 0);
  h.click('Confirm import');
  assert.equal(h.commits(), 1); assert.equal(companion.readHistory(h.storage).length, 2);
  assert.ok(texts(h.render()).includes('Added 2 · skipped 0'));
  assert.ok(h.writes.every(([key]) => key === companion.historyKey));
  assert.equal(h.storage.getItem('crux.view'), JSON.stringify({ tab: 'Logbook' }));
});

test('same-tree typing keeps field alive, avoids parsing or redraw and immediately invalidates saved confirmation', () => {
  const h = harness(); h.review(payload(activity())); h.click('Import reviewed activities');
  const tree = h.render(), stale = h.button(tree, 'Confirm import'), before = h.refreshes();
  const field = all(tree).find(node => node.type === 'TextInput');
  for (const value of ['{', '', payload(activity(120000))]) h.input(tree, value);
  assert.equal(all(tree).find(node => node.type === 'TextInput'), field);
  assert.equal(h.refreshes(), before); assert.equal(h.parses(), 1);
  stale(); assert.equal(h.commits(), 0);
  assert.match(texts(h.render()).join(' '), /JSON changed/);
  h.click('Review activities'); h.click('Import reviewed activities'); h.click('Confirm import');
  assert.equal(companion.readHistory(h.storage)[0].session.startedAt, base + 120000);
});

test('cancel confirmation, close, exit, selection, saved pins and prior renders cannot commit stale imports', () => {
  for (const change of [
    h => h.click('Cancel confirmation'), h => h.click('Cancel import'), h => h.click('Close import'), h => h.reset(),
    h => h.storage.setItem('crux.view', JSON.stringify({ tab: 'Trends' })),
    h => h.storage.setItem('crux.view', JSON.stringify({ selected: base })),
    h => h.storage.setItem('crux.view', JSON.stringify({ savedPins: true })),
    h => h.render(),
  ]) {
    const h = harness(); h.review(payload(activity())); h.click('Import reviewed activities');
    const stale = h.button(h.render(), 'Confirm import'); change(h); stale();
    assert.equal(h.commits(), 0); assert.equal(companion.readHistory(h.storage).length, 0);
  }
});

test('malformed and oversized JSON show retry errors, preserve history and never truncate input', () => {
  for (const raw of ['{', '{"activities":[]}', payload({ ...activity(), pausedMs: -1 }), 'x'.repeat(2 * 1024 * 1024 + 1)]) {
    const h = harness(); h.review(raw);
    assert.equal(all(h.render()).some(node => node.props?.label === 'Import reviewed activities'), false);
    assert.equal(all(h.render()).find(node => node.type === 'TextInput').props.value, raw);
    assert.equal(h.commits(), 0);
    h.input(h.render(), payload(activity())); h.click('Review activities');
    h.click('Import reviewed activities'); h.click('Confirm import');
    assert.equal(companion.readHistory(h.storage).length, 1);
  }
});

test('duplicate activities and active or deleted start seconds are skipped through the real commit helper', () => {
  const h = harness();
  companion.importActivities(h.storage, payload(activity()));
  let entry = companion.readHistory(h.storage)[0];
  companion.deleteActivity(h.storage, entry.session.startedAt, entry.session.finishedAt);
  h.review(payload(activity(), activity(999), activity(120000)));
  h.click('Import reviewed activities'); h.click('Confirm import');
  assert.ok(texts(h.render()).includes('Added 1 · skipped 2'));
  assert.equal(companion.readDeleted(h.storage).length, 1);
  h.input(h.render(), payload(activity(120000))); h.click('Review activities');
  h.click('Import reviewed activities'); h.click('Confirm import');
  assert.ok(texts(h.render()).includes('Added 0 · skipped 1'));
  assert.equal(companion.readHistory(h.storage).some(entry => entry.session.startedAt === base + 999), false);
  h.input(h.render(), payload(activity(1000))); h.click('Review activities');
  h.click('Import reviewed activities'); h.click('Confirm import');
  assert.ok(texts(h.render()).includes('Added 1 · skipped 0'));
  assert.ok(companion.readHistory(h.storage).some(entry => entry.session.startedAt === base + 1000));
});

test('storage errors retain reviewed source for retry and verified capacity never evicts saved sessions', () => {
  for (const failure of ['write', 'silent']) {
    const h = harness(); h.review(payload(activity())); h.click('Import reviewed activities'); h.fail[failure] = true;
    h.click('Confirm import');
    assert.match(texts(h.render()).join(' '), /storage|verification/i);
    assert.equal(all(h.render()).find(node => node.type === 'TextInput').props.value, payload(activity()));
    assert.equal(companion.readHistory(h.storage).length, 0);
    h.fail[failure] = false; h.click('Import reviewed activities'); h.click('Confirm import');
    assert.equal(companion.readHistory(h.storage).length, 1);
  }
  const h = harness();
  companion.importActivities(h.storage, payload(...Array.from({ length: 100 }, (_, i) => activity(i * 120000))));
  const before = h.storage.getItem(companion.historyKey);
  h.review(payload(activity(20000000))); h.click('Import reviewed activities'); h.click('Confirm import');
  assert.match(texts(h.render()).join(' '), /capacity/i);
  assert.equal(h.storage.getItem(companion.historyKey), before);
});
