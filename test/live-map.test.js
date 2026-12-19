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


const waypoint = () => ({ name: '  Ridge stop  ', metres: 50, ascent: 12, at: false });
const hill = () => ({ number: 1, grade: -2, average: 8, remaining: 80, change: 10, percent: 25 });
const course = () => ({ direction: 'forward', limited: false, path: [[-122, 37], [-121.999, 37.001]],
  target: 1, more: true, offTrackMetres: 2, remaining: 100, progress: 0.25, arrived: false,
  waypoint: waypoint(), hill: hill() });
const courseMap = changes => ({ ...map(), course: { ...course(), ...changes } });
const checked = changes => validateLiveMap(courseMap(changes), startedAt, at).course;

test('course guidance returns detached exact copies while old map frames stay unchanged', () => {
  const input = courseMap(), before = JSON.stringify(input);
  const clean = validateLiveMap(input, startedAt, at);
  assert.deepEqual(clean.course, { ...course(), waypoint: { ...waypoint(), name: 'Ridge stop' } });
  clean.course.path[0][0] = 10; clean.course.path.push([10, 40]);
  clean.course.waypoint.name = 'Changed'; clean.course.hill.change = 0;
  assert.equal(JSON.stringify(input), before);
  const legacy = validateLiveMap(map(), startedAt, at);
  assert.equal(Object.hasOwn(legacy, 'course'), false);
  assert.deepEqual(legacy.pins, validateLiveMap(input, startedAt, at).pins);
  assert.deepEqual(checked({ direction: 'reverse' }).path, course().path);
  assert.equal(checked({ direction: 'return', limited: true, waypoint: null }).limited, true);
});

test('course requires an own nonnull five-second fix without reducing legacy fix eligibility', () => {
  for (const age of [0, 5000]) assert.doesNotThrow(() => validateLiveMap({ ...courseMap(), fixAt: at - age }, startedAt, at));
  assert.doesNotThrow(() => validateLiveMap({ ...courseMap(), fixAt: startedAt - 1000 }, startedAt, startedAt));
  for (const fixAt of [at - 5001, at - 15000, at + 1, null, '30000', NaN]) {
    assert.throws(() => validateLiveMap({ ...courseMap(), fixAt }, startedAt, at));
  }
  assert.doesNotThrow(() => validateLiveMap({ ...map(), fixAt: at - 15000 }, startedAt, at));
  assert.throws(() => validateLiveMap({ ...courseMap(), fix: null, fixAt: null }, startedAt, at));
  for (const value of [null, undefined, {}, [], true]) assert.throws(() => validateLiveMap({ ...map(), course: value }, startedAt, at));
  assert.throws(() => validateLiveMap(Object.assign(Object.create({ course: course() }), map()), startedAt, at));
});

test('course path pairs are dense exact coordinates bounded to forty and target stays in bounds', () => {
  assert.equal(checked({ path: [[180, -90]], target: 0 }).path.length, 1);
  const maximum = Array.from({ length: 40 }, (_, i) => [-122 + i / 10000, 37]);
  assert.deepEqual(checked({ path: maximum }).path, maximum);
  const sparsePair = [-122, 37]; delete sparsePair[0];
  const sparsePath = [[-122, 37], [-121, 38]]; delete sparsePath[1];
  for (const path of [[], null, {}, maximum.concat([[-120, 37]]), sparsePath, [sparsePair],
    [[0, 0]], [[181, 37]], [[-122, 91]], [['-122', 37]], [[-122, null]], [[NaN, 37]],
    [[-122, Infinity]], [[-122, 37, 100]], [{ lon: -122, lat: 37 }]]) {
    assert.throws(() => checked({ path, target: 0 }));
  }
  for (const target of [-1, 2, 0.5, '1', true, null, NaN]) assert.throws(() => checked({ target }));
  assert.throws(() => checked({ path: [[-122, 37]], target: 1 }));
});

test('course exact shapes and boolean direction fields reject metadata and contradictions', () => {
  for (const changes of [{ name: 'Private course' }, { heights: [] }, { notes: 'Private' }, { trace: [] },
    { direction: 'approach' }, { direction: null }, { limited: true }, { more: 1 }, { arrived: 'false' }, { limited: null }]) {
    assert.throws(() => checked(changes));
  }
  for (const key of Object.keys(course())) {
    const input = courseMap(); delete input.course[key];
    assert.throws(() => validateLiveMap(input, startedAt, at));
  }
  assert.throws(() => validateLiveMap(courseMap({ ...JSON.parse('{"constructor":{}}') }), startedAt, at));
  assert.throws(() => checked({ waypoint: Object.create(waypoint()) }));
  assert.throws(() => checked({ hill: Object.create(hill()) }));
});

test('on-course metrics are finite and arrival requires complete progress', () => {
  for (const key of ['offTrackMetres', 'remaining', 'progress']) {
    for (const value of [null, undefined, '1', true, NaN, Infinity, -1]) assert.throws(() => checked({ [key]: value }));
  }
  assert.equal(checked({ offTrackMetres: 20, remaining: 0, progress: 0 }).remaining, 0);
  assert.equal(checked({ arrived: true, progress: 1 }).progress, 1); // Arrival may be within the navigation tolerance.
  assert.throws(() => checked({ progress: 1.001 }));
  assert.throws(() => checked({ arrived: true, progress: 0.99 }));
});

test('off-course guidance has only unavailable metrics and never arrival or nested guidance', () => {
  const off = { offTrackMetres: 20.001, remaining: null, progress: null, arrived: false, waypoint: null, hill: null };
  const result = checked(off);
  assert.equal(result.remaining, null); assert.equal(result.progress, null);
  for (const changes of [{ remaining: 0 }, { progress: 0 }, { arrived: true }, { waypoint: waypoint() }, { hill: hill() }]) {
    assert.throws(() => checked({ ...off, ...changes }));
  }
  assert.throws(() => checked({ ...off, offTrackMetres: 20 }));
});

test('approach waypoints require printable names, finite measures and exact arrival shape', () => {
  assert.deepEqual(checked({ waypoint: { name: ' A ', metres: 0, ascent: null, at: true } }).waypoint,
    { name: 'A', metres: 0, ascent: null, at: true });
  assert.equal(checked({ waypoint: { ...waypoint(), name: '界'.repeat(40), ascent: 0 } }).waypoint.ascent, 0);
  for (const changes of [{ name: '' }, { name: ' ' }, { name: 'x'.repeat(41) }, { name: null },
    { metres: -1 }, { metres: '1' }, { metres: Infinity }, { ascent: -1 }, { ascent: '1' }, { ascent: NaN },
    { at: 1 }, { at: true }, { note: 'Private' }, { index: 1 }]) assert.throws(() => checked({ waypoint: { ...waypoint(), ...changes } }));
  for (const key of Object.keys(waypoint())) {
    const value = waypoint(); delete value[key]; assert.throws(() => checked({ waypoint: value }));
  }
  for (const code of [...Array.from({ length: 32 }, (_, i) => i), 127]) {
    assert.throws(() => checked({ waypoint: { ...waypoint(), name: String.fromCharCode(code) + 'A' } }));
  }
  assert.throws(() => checked({ direction: 'return', waypoint: waypoint() }));
});

test('hill values retain signed local grade and change with strict bounds and fresh copies', () => {
  for (const value of [hill(), { ...hill(), grade: 0, change: 0, remaining: 0, percent: 100 },
    { ...hill(), number: 240, grade: 2, average: -8, change: -10, percent: 0 }]) {
    assert.deepEqual(checked({ hill: value }).hill, value);
  }
  for (const changes of [{ number: 0 }, { number: 241 }, { number: 1.5 }, { number: '1' },
    { average: 0 }, { remaining: -1 }, { percent: -1 }, { percent: 101 }, { change: -1 }, { name: 'Private' }]) {
    assert.throws(() => checked({ hill: { ...hill(), ...changes } }));
  }
  for (const key of Object.keys(hill())) {
    for (const value of [undefined, null, '1', NaN, Infinity]) assert.throws(() => checked({ hill: { ...hill(), [key]: value } }));
    const value = hill(); delete value[key]; assert.throws(() => checked({ hill: value }));
  }
});
