import test from 'node:test';
import assert from 'node:assert/strict';
import { pinKinds, validatePinDetails, validateLiveMap, validatePinRequest } from '../common/live-map.js';

const startedAt = 20000;
const at = 30000;
const point = () => ({ lat: 37, lon: -122 });
const details = () => ({ kind: 'Crag', name: '  Corner  ', note: '  Small ledge  ' });
const pin = (id = startedAt) => ({ ...point(), id, ...details() });
const map = () => ({ fix: point(), fixAt: at - 1000, start: point(), pins: [point(), pin()] });
const request = (id = at) => ({ startedAt, id, ...details() });

test('watch pin details use at without becoming request IDs, allowing time collisions and returning safe copies', () => {
  const watch = { ...point(), at: startedAt, ...details() };
  const input = { ...map(), pins: [watch, { ...watch }, pin(startedAt)] };
  const result = validateLiveMap(input, startedAt, at);
  assert.deepEqual(result.pins[0], { ...point(), at: startedAt, kind: 'Crag', name: 'Corner', note: 'Small ledge' });
  assert.equal(Object.hasOwn(result.pins[0], 'id'), false);
  assert.equal(result.pins[2].id, startedAt);
  result.pins[0].name = 'Changed'; assert.equal(watch.name, '  Corner  ');
  assert.doesNotThrow(() => validateLiveMap({ ...map(), pins: [{ ...watch, at }] }, startedAt, at));
  for (const value of [startedAt - 1, at + 1, -1, '20000', null, 20000.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validateLiveMap({ ...map(), pins: [{ ...watch, at: value }] }, startedAt, at));
  }
  for (const bad of [{ ...watch, id: startedAt }, { ...watch, extra: true }, { ...watch, name: '' }, { ...watch, note: '\n' }]) {
    assert.throws(() => validateLiveMap({ ...map(), pins: [bad] }, startedAt, at));
  }
  assert.throws(() => validatePinRequest({ startedAt, at, ...details() }, startedAt, at));
});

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

test('maps return independent copies with bare and detailed pins and exact coordinates', () => {
  const input = map(); const result = validateLiveMap(input, startedAt, at);
  assert.deepEqual(result, { fix: point(), fixAt: at - 1000, start: point(), pins: [point(), { ...point(), id: startedAt, kind: 'Crag', name: 'Corner', note: 'Small ledge' }] });
  result.fix.lat = 38; result.start.lon = -123; result.pins[0].lat = 39; result.pins[1].name = 'Changed'; result.pins.push(point());
  assert.deepEqual(input, map());
  assert.deepEqual(validateLiveMap({ fix: null, fixAt: null, start: null, pins: [] }, startedAt, at), { fix: null, fixAt: null, start: null, pins: [] });
  assert.doesNotThrow(() => validateLiveMap({ ...map(), fix: { lat: -90, lon: 180 } }, startedAt, at));
});

test('fix times are not future and remain fresh within 15 seconds including a Signals seed', () => {
  for (const fixAt of [at, at - 15000, startedAt - 1]) assert.doesNotThrow(() => validateLiveMap({ ...map(), fixAt }, startedAt, at));
  assert.doesNotThrow(() => validateLiveMap({ ...map(), fixAt: startedAt - 15000 }, startedAt, startedAt));
  for (const fixAt of [at + 1, at - 15001, -1, 1.5, '30000', null, JSON.parse('1e400'), Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validateLiveMap({ ...map(), fixAt }, startedAt, at));
  }
  assert.throws(() => validateLiveMap({ ...map(), fix: null }, startedAt, at));
});

test('full frame times are nonnegative safe integers in session order', () => {
  const empty = { fix: null, fixAt: null, start: null, pins: [] };
  assert.doesNotThrow(() => validateLiveMap(empty, 0, 0));
  assert.doesNotThrow(() => validateLiveMap(empty, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER));
  for (const [start, end] of [[30001, at], [-1, at], [null, at], ['20000', at], [1.5, at], [startedAt, -1],
    [startedAt, null], [startedAt, '30000'], [startedAt, 30000.5], [startedAt, JSON.parse('1e400')], [startedAt, Number.MAX_SAFE_INTEGER + 1]]) {
    assert.throws(() => validateLiveMap(empty, start, end));
    assert.throws(() => validatePinRequest(request(), start, end));
  }
});

test('map and point shapes reject unknown fields malformed numbers and incomplete pin metadata', () => {
  for (const value of [null, [], 'map', {}, { ...map(), extra: true }, { ...map(), path: [] }, { ...map(), name: 'Crag' },
    { ...map(), pins: null }, { ...map(), pins: {} }, { ...map(), fix: {} }, { ...map(), start: {} },
    { ...map(), pins: [null] }, { ...map(), pins: [1] }, { ...map(), pins: [{ ...point(), id: startedAt }] },
    { ...map(), pins: [{ ...pin(), extra: true }] }, JSON.parse('{"fix":null,"fixAt":null,"start":null,"pins":[],"constructor":{}}')]) {
    assert.throws(() => validateLiveMap(value, startedAt, at));
  }
  for (const bad of [[], { lat: 0, lon: 0 }, { lat: 91, lon: 1 }, { lat: 1, lon: -181 }, { lat: '37', lon: -122 },
    { lat: null, lon: -122 }, { lat: JSON.parse('1e400'), lon: -122 }, { ...point(), altitude: 12 }]) {
    assert.throws(() => validateLiveMap({ ...map(), fix: bad }, startedAt, at));
    assert.throws(() => validateLiveMap({ ...map(), start: bad }, startedAt, at));
    assert.throws(() => validateLiveMap({ ...map(), pins: [bad] }, startedAt, at));
  }
});

test('pin ids are unique safe timestamps inside the session and at most twelve pins are allowed', () => {
  assert.doesNotThrow(() => validateLiveMap({ ...map(), pins: [pin(startedAt), pin(at)] }, startedAt, at));
  assert.doesNotThrow(() => validateLiveMap({ ...map(), pins: Array.from({ length: 12 }, (_, i) => pin(startedAt + i)) }, startedAt, at));
  assert.doesNotThrow(() => validateLiveMap({ ...map(), pins: [point(), point()] }, startedAt, at));
  assert.throws(() => validateLiveMap({ ...map(), pins: [pin(), pin()] }, startedAt, at), /unique/);
  assert.throws(() => validateLiveMap({ ...map(), pins: Array.from({ length: 13 }, point) }, startedAt, at), /12/);
  for (const id of [startedAt - 1, at + 1, -1, '20000', null, 20000.5, JSON.parse('1e400'), Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validateLiveMap({ ...map(), pins: [pin(id)] }, startedAt, at));
  }
});

test('pin requests match the session and accept ages zero through six seconds inclusive', () => {
  for (const id of [at, at - 6000]) {
    const input = request(id); const result = validatePinRequest(input, startedAt, at);
    assert.deepEqual(result, { startedAt, id, kind: 'Crag', name: 'Corner', note: 'Small ledge' });
    result.name = 'Changed'; assert.equal(input.name, '  Corner  ');
  }
  assert.doesNotThrow(() => validatePinRequest({ ...request(startedAt) }, startedAt, startedAt));
  for (const value of [request(at + 1), request(at - 6001), request(startedAt - 1), request(30000.5), request('30000'),
    { ...request(), startedAt: startedAt + 1 }, { ...request(), startedAt: String(startedAt) },
    { ...request(), point: point() }, { ...request(), lat: 37, lon: -122 }, { ...request(), kind: 'Other' },
    { ...request(), note: 'bad\n' }, null, [], {}, { startedAt, id: at }]) {
    assert.throws(() => validatePinRequest(value, startedAt, at));
  }
});
