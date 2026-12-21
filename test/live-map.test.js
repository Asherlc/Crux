import test from 'node:test';
import assert from 'node:assert/strict';
import { pinKinds, validatePinDetails } from '../common/live-map.js';

const point = () => ({ lat: 37, lon: -122 });
const details = () => ({ kind: 'Crag', name: '  Corner  ', note: '  Small ledge  ' });
test('pin kinds and exact three-field details trim text without copying extra fields', () => {
  assert.deepEqual(pinKinds, ['Pin', 'Water', 'Camp', 'Crag', 'Hazard', 'View']);
  for (const kind of pinKinds) assert.deepEqual(validatePinDetails({ ...details(), kind }), { kind, name: 'Corner', note: 'Small ledge' });
  assert.deepEqual(validatePinDetails({ kind: 'Pin', name: ' x ', note: '   ' }), { kind: 'Pin', name: 'x', note: '' });
  assert.doesNotThrow(() => validatePinDetails({ kind: 'View', name: '界'.repeat(24), note: 'é'.repeat(100) }));
  for (const value of [null, [], true, 1, 'Pin', {}, { ...details(), kind: 'crag' }, { ...details(), kind: 0 },
    { ...details(), name: '' }, { ...details(), name: '   ' }, { ...details(), name: null }, { ...details(), name: 1 },
    { ...details(), name: 'x'.repeat(25) }, { ...details(), note: 'x'.repeat(101) }, { ...details(), note: null },
    { kind: 'Pin', name: 'A' }, { ...details(), lat: 37 }, { ...details(), point: point() }, JSON.parse('{"kind":"Pin","name":"A","note":"","__proto__":{}}')]) {
    assert.throws(() => validatePinDetails(value));
  }
});

test('all ASCII controls and DEL are rejected even where trimming would remove them', () => {
  for (const code of [...Array.from({ length: 32 }, (_, i) => i), 127]) {
    const control = String.fromCharCode(code);
    assert.throws(() => validatePinDetails({ ...details(), name: control + 'A' }), /printable/);
    assert.throws(() => validatePinDetails({ ...details(), note: 'note' + control }), /printable/);
  }
});
