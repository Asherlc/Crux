import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validFix, rangeTo } from '../common/outdoor.js';
import { gradeRank } from '../common/grades.js';

const source = readFileSync(new URL('../common/route-book.js', import.meta.url), 'utf8');
const key = (lat, lon) => (Math.floor(lat * 100) + 9000) * 36000 + Math.floor(lon * 100) + 18000;
const group = (lat = 40.005, lon = -120.005, routes = [['Route', '5.9']]) => [lat, lon, 'USA / Test region', routes];
const json = value => JSON.stringify(value).replace(/[^\x00-\x7f]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
function book(groups = [group()]) {
  const cells = new Map();
  for (const g of groups) {
    const k = key(g[0], g[1]);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(g);
  }
  return packed([...cells].sort((a, b) => a[0] - b[0]).map(([k, values]) => [k, json(values)]));
}
function packed(cells) {
  const start = 8 + (cells.length + 1) * 8;
  const payloads = cells.map(([, data]) => Buffer.from(data, 'utf8'));
  const result = Buffer.alloc(start + payloads.reduce((n, data) => n + data.length, 0));
  result.write('CRX1'); result.writeUInt32LE(cells.length, 4);
  let offset = start;
  cells.forEach(([k], i) => {
    result.writeUInt32LE(k, 8 + i * 8); result.writeUInt32LE(offset, 12 + i * 8);
    payloads[i].copy(result, offset); offset += payloads[i].length;
  });
  result.writeUInt32LE(0xffffffff, 8 + cells.length * 8);
  result.writeUInt32LE(offset, 12 + cells.length * 8);
  return result;
}
function device(bytes = book(), failure = {}) {
  const calls = [], fd = Object.prototype.hasOwnProperty.call(failure, 'fd') ? failure.fd : 7;
  const rankCalls = [];
  const rank = (system, grade) => { rankCalls.push(grade); return gradeRank(system, grade); };
  const openAssetsSync = options => {
    assert.deepEqual(options, { path: 'raw/openbeta.dat', flag: 0 }); calls.push(['open']);
    if (failure.open) throw Error('Missing asset');
    return fd;
  };
  const readSync = ({ fd: handle, buffer, options }) => {
    assert.equal(handle, fd); assert.ok(buffer instanceof ArrayBuffer);
    assert.equal(options.offset, 0); assert.equal(options.length, buffer.byteLength);
    calls.push(['read', options.position, options.length]);
    if (failure.read) throw Error('Read failed');
    const count = Math.max(0, Math.min(options.length, bytes.length - options.position));
    new Uint8Array(buffer).set(bytes.subarray(options.position, options.position + count));
    return failure.short ? Math.max(0, count - 1) : count;
  };
  const closeSync = options => { assert.deepEqual(Object.keys(options), ['fd']); assert.equal(options.fd, fd); calls.push(['close']); return failure.close ? -1 : 0; };
  const nearbyBook = new Function('openAssetsSync', 'readSync', 'closeSync', 'O_RDONLY', 'validFix', 'rangeTo', 'gradeRank',
    source.replace(/^import .*;\n/gm, '').replace('export function', 'function') + '\nreturn nearbyBook;')(
      openAssetsSync, readSync, closeSync, 0, validFix, rangeTo, rank);
  return { nearbyBook, calls, rankCalls };
}
const here = { lat: 40.005, lon: -120.005 };

test('nearby book returns exact measured points, escaped Unicode, duplicates and hardest-first order', () => {
  const groups = [group(40.005, -120.005, [['Zulu', '5.9'], ['Alpha', '5.9'], ['Alpha', '5.9'], ['Élan 🪨', '5.11b/c']]),
    group(40.0054, -120.005, [['Near hard', '5.12b/c']]),
    group(40.0059, -120.005, [['Far hard', '5.12b/c']]),
    group(40.009, -120.005, [['Out of range', '5.15d']])];
  const d = device(book(groups)), hits = d.nearbyBook(here);
  assert.deepEqual(hits.map(hit => hit.name), ['Near hard', 'Far hard', 'Élan 🪨', 'Alpha', 'Alpha', 'Zulu']);
  assert.deepEqual(hits[0], { name: 'Near hard', grade: '5.12b/c', point: { lat: 40.0054, lon: -120.005 },
    location: 'USA / Test region', metres: rangeTo(here, { lat: 40.0054, lon: -120.005 }).metres });
  assert.deepEqual(d.rankCalls, ['5.9', '5.11b/c', '5.12b/c']);
  hits[0].point.lat = 0;
  assert.equal(d.nearbyBook(here)[0].point.lat, 40.0054);
  assert.equal(d.calls.filter(call => call[0] === 'open').length, 2);
  assert.equal(d.calls.filter(call => call[0] === 'close').length, 2);
});

test('cell boundaries cover six cells near 75 degrees and read no remote payloads', () => {
  const point = { lat: 74.99, lon: -120.005 };
  const nearby = [74.98999, 74.99001].flatMap(lat => [-120.01001, -120.005, -119.99999].map(lon => group(lat, lon)));
  const groups = nearby.concat([group(40, -100)]);
  const bytes = book(groups), d = device(bytes), hits = d.nearbyBook(point);
  assert.equal(hits.length, 6);
  const reads = d.calls.filter(call => call[0] === 'read');
  assert.equal(reads.length, 8); // Header, index, six selected cells.
  assert.deepEqual(reads.slice(0, 2).map(call => call[2]), [8, 64]);
  assert.ok(reads.slice(2).every(call => call[2] <= 65536));
  assert.equal(d.calls.at(-1)[0], 'close');
});

test('150 metre envelope includes boundaries and dateline while filtering actual distance', () => {
  const delta = 150 / 6371000 * 180 / Math.PI;
  const point = { lat: 40, lon: -120 };
  const candidates = [group(40 + delta * 0.999999, -120), group(40 - delta * 0.999999, -120),
    group(40, -120.0017), group(40 + delta * 1.00001, -120)];
  assert.equal(device(book(candidates)).nearbyBook(point).length, 3);
  for (const lon of [-180, 180, 179.9999]) {
    assert.equal(device(book([group(60, -179.9999)])).nearbyBook({ lat: 60, lon }).length, 1);
  }
  assert.equal(device(book([group(75, -40)])).nearbyBook({ lat: 75.0001, lon: -39.9999 }).length, 1);
});

test('invalid fixes and outside coverage need no I/O, empty books and unpopulated cells return empty', () => {
  const d = device();
  for (const point of [null, {}, { lat: NaN, lon: -120 }, { lat: 91, lon: -120 }, { lat: 0, lon: 0 },
    { lat: -20, lon: -120 }, { lat: 80, lon: -120 }, { lat: 40, lon: 0 }]) assert.deepEqual(d.nearbyBook(point), []);
  assert.equal(d.calls.length, 0);
  assert.deepEqual(device(book([])).nearbyBook(here), []);
  assert.deepEqual(device(book([group(20, -100)])).nearbyBook(here), []);
});

test('damaged header index spans sentinel and truncation throw with cleanup', () => {
  const valid = book([group(), group(41, -120)]);
  const mutations = [
    b => b.write('BAD!'), b => b.writeUInt32LE(12001, 4),
    b => b.writeUInt32LE(0, 12), b => b.writeUInt32LE(b.readUInt32LE(8), 16),
    b => b.writeUInt32LE(0, 24),
    b => b.writeUInt32LE(b.readUInt32LE(12), 20),
    b => b.writeUInt32LE(0, 28)
  ];
  const broken = mutations.map(mutate => { const b = Buffer.from(valid); mutate(b); return b; });
  broken.push(valid.subarray(0, 5), valid.subarray(0, 20), valid.subarray(0, valid.readUInt32LE(20) - 1));
  broken.push(packed([[key(40, -120.005), ' '.repeat(65537)]]));
  for (const bytes of broken) {
    const d = device(bytes); assert.throws(() => d.nearbyBook(here));
    assert.equal(d.calls.at(-1)[0], 'close');
  }
});

test('nearby cell data validates ASCII JSON shape coordinates location and grades without silent drops', () => {
  const values = [null, {}, [], [[40.005, -120.005]], [group(41, -120.005)],
    [[40.005, -120.005, 'x'.repeat(121), [['Route', '5.9']]]],
    [[40.005, -120.005, 'Test', [['Route', 'invalid']]]],
    [[40.005, -120.005, 'Test', [['', '5.9']]]],
    [[40.005, -120.005, 'Test', []]], [[40.005, -120.005, 'Test', [['Route', '5.9', 'extra']]]]];
  const data = values.map(json).concat(['[', '[[1e999,-120,"Test",[["A","5.9"]]]]',
    JSON.stringify([group(40.005, -120.005, [['Élan', '5.9']])])]);
  for (const value of data) {
    const d = device(packed([[key(here.lat, here.lon), value]]));
    assert.throws(() => d.nearbyBook(here)); assert.equal(d.calls.at(-1)[0], 'close');
  }
});

test('missing asset failed byte counts and close failures remain distinguishable from no matches', () => {
  for (const failure of [{ open: true }, { fd: -1 }, { read: true }, { short: true }, { close: true }]) {
    const d = device(book(), failure); assert.throws(() => d.nearbyBook(here));
    assert.equal(d.calls.filter(call => call[0] === 'close').length, failure.open || failure.fd === -1 ? 0 : 1);
  }
});

test('maximum index and 65536 byte cells stay bounded without reading other cells', () => {
  const firstKey = key(40.005, -179.995), selectedKey = key(here.lat, here.lon);
  const payload = json([group()]);
  const cells = Array.from({ length: 12000 }, (_, i) => [firstKey + i,
    firstKey + i === selectedKey ? payload.padEnd(65536, ' ') : '[]']);
  const d = device(packed(cells));
  assert.equal(d.nearbyBook(here).length, 1);
  assert.deepEqual(d.calls.filter(call => call[0] === 'read').map(call => call[2]), [8, 96008, 65536]);
});

test('distant groups and unqueried damage are outside lookup validation', () => {
  const d = device(book([group(40.009, -120.005, [['Ignored', 'invalid']]), group()]));
  assert.equal(d.nearbyBook(here).length, 1);
  assert.deepEqual(d.rankCalls, ['5.9']);
  const bytes = packed([[key(here.lat, here.lon), json([group()])], [key(41, -120), 'broken JSON']]);
  const truncated = bytes.subarray(0, bytes.length - 1);
  assert.equal(device(truncated).nearbyBook(here).length, 1);
  assert.equal(device(Buffer.concat([bytes, Buffer.from('extra')])).nearbyBook(here).length, 1);
});

test('opaque simulator handles preserve identity in every read and documented close options', () => {
  for (const fd of [{}, 0, 7]) {
    const d = device(book(), { fd });
    assert.equal(d.nearbyBook(here).length, 1);
    assert.equal(d.calls.filter(call => call[0] === 'read').length, 3);
    assert.equal(d.calls.at(-1)[0], 'close');
  }
  const failed = device(book(), { fd: {}, read: true });
  assert.throws(() => failed.nearbyBook(here), /Read failed/);
  assert.equal(failed.calls.at(-1)[0], 'close');
  for (const fd of [null, undefined, -1, 0.5, NaN, Infinity, '7', false]) {
    const d = device(book(), { fd });
    assert.throws(() => d.nearbyBook(here));
    assert.deepEqual(d.calls, [['open']]);
  }
});
