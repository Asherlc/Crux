import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromByteArray } from 'base64-js';
test('watch rejects overflow and still updates an existing session at capacity', () => {
  const source = readFileSync(new URL('../common/store.js', import.meta.url), 'utf8');
  const values = new Map();
  const removed = [];
  class LocalStorage {
    getItem(key) { return values.get(key); }
    setItem(key, value) { values.set(key, value); }
    removeItem(key) { values.delete(key); }
  }
  const { saveHistory } = new Function('LocalStorage', 'deleteNote',
    source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn { saveHistory };')(LocalStorage, (id, pin) => removed.push([id, pin]));
  for (let i = 1; i <= 12; i++) saveHistory({ startedAt: i, mode: 'Outdoor', attempts: [] });
  const full = new Map(values);
  assert.throws(() => saveHistory({ startedAt: 13, attempts: [] }), /full/);
  assert.deepEqual(values, full);
  saveHistory({ startedAt: 1, mode: 'Outdoor', attempts: [{}] });
  assert.deepEqual(removed, []);
  assert.equal(JSON.parse(values.get('session-1')).attempts.length, 1);
  assert.equal(JSON.parse(values.get('history')).length, 12);
});
