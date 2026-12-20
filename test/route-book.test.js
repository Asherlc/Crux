import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeBook, routeBookGroups } from '../.tools/route-book.js';
import { readFileSync } from 'node:fs';
import { validFix, rangeTo } from '../common/outdoor.js';
import { gradeRank } from '../common/grades.js';
import { routeMatches } from '../common/watch-gps.js';
const nearbyBookSource = readFileSync(new URL('../common/route-book.js', import.meta.url), 'utf8');
let nearbyRoutes = [];
const nearbyBook = new Function('nearbySectors', 'validFix', 'rangeTo', 'gradeRank', 'routeMatches',
  nearbyBookSource.replace(/^import .*;\n/gm, '').replace('export function nearbyBook', 'function nearbyBook') + '\nreturn nearbyBook;')(
  () => nearbyRoutes, validFix, rangeTo, gradeRank, routeMatches);

const row = changes => ({ climb_name: 'Route', grade_yds: '5.9', latitude: 37.001, longitude: -100.001,
  crag: 'Crag', area: 'Area', region: 'Region', state_province: 'State', country: 'USA', ...changes });
const groups = rows => [...routeBookGroups(encodeBook(rows))];
const routes = rows => groups(rows).flatMap(group => group[3]);

function rawBook(value, key = 457207999) {
  const data = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8');
  const buffer = Buffer.alloc(24 + data.length);
  buffer.write('CRX1'); buffer.writeUInt32LE(1, 4);
  buffer.writeUInt32LE(key, 8); buffer.writeUInt32LE(24, 12);
  buffer.writeUInt32LE(0xffffffff, 16); buffer.writeUInt32LE(buffer.length, 20);
  data.copy(buffer, 24);
  return buffer;
}

test('CRX1 little-endian index, strict ascending cell keys and absolute sentinel offsets match exact contract', () => {
  const rows = [row({ latitude: 75, longitude: -40 }), row({ latitude: 0, longitude: -180 }), row()];
  const buffer = encodeBook(rows);
  assert.ok(Buffer.isBuffer(buffer));
  assert.equal(buffer.toString('ascii', 0, 4), 'CRX1');
  assert.equal(buffer.readUInt32LE(4), 3);
  assert.deepEqual([0, 1, 2].map(index => buffer.readUInt32LE(8 + index * 8)), [324000000, 457207999, 594014000]);
  assert.equal(buffer.readUInt32LE(12), 40);
  assert.equal(buffer.readUInt32LE(32), 0xffffffff);
  assert.equal(buffer.readUInt32LE(36), buffer.length);
  for (let index = 0; index < 3; index++) {
    const start = buffer.readUInt32LE(12 + index * 8), end = buffer.readUInt32LE(20 + index * 8);
    assert.ok(end > start && end - start <= 65536);
    assert.ok(Array.isArray(JSON.parse(buffer.toString('ascii', start, end))));
  }
  assert.equal([...routeBookGroups(buffer)].length, 3);
  const empty = encodeBook([]);
  assert.equal(empty.length, 16);
  assert.equal(empty.readUInt32LE(4), 0);
  assert.equal(empty.readUInt32LE(8), 0xffffffff);
  assert.equal(empty.readUInt32LE(12), 16);
  assert.deepEqual([...routeBookGroups(empty)], []);
});

test('deterministic output survives shuffled input, duplicated rows and differing location metadata', () => {
  const rows = [row({ climb_name: ' Z route ' }), row({ climb_name: 'A route' }),
    row({ climb_name: 'A route', crag: undefined }), row({ climb_name: 'A route', crag: 'Another crag' }),
    row({ latitude: 37.004, longitude: -100.004, climb_name: 'Nearby' }),
    row({ latitude: 38.123456789, longitude: -101.123456789, climb_name: 'Far route' })];
  const original = structuredClone(rows);
  const buffer = encodeBook(rows);
  for (const shuffled of [rows.slice().reverse(), [...rows.slice(2), ...rows.slice(0, 2)], [rows[3], rows[0], rows[5], rows[2], rows[4], rows[1]]]) {
    assert.deepEqual(encodeBook(shuffled), buffer);
  }
  assert.deepEqual(rows, original);
  assert.deepEqual(routes(rows).map(route => route[0]).sort(), ['A route', 'Far route', 'Nearby', 'Z route']);
  const a = groups(rows).find(group => group[3].some(route => route[0] === 'A route'));
  assert.equal(a[2], 'Another crag, Area, Region, State, USA');
});

test('same trimmed name and exact point deduplicate, but conflicting overall grades omit every instance', () => {
  const rows = [row({ climb_name: ' Duplicate ' }), row({ climb_name: 'Duplicate' }),
    row({ climb_name: 'Conflict', grade_yds: '5.8' }), row({ climb_name: 'Conflict', grade_yds: '5.9', crag: 'Other' }),
    row({ climb_name: 'Conflict', grade_yds: '5.8' }),
    row({ climb_name: 'Conflict', latitude: 37.00100000001, grade_yds: '5.10a' })];
  const result = groups(rows);
  assert.deepEqual(result.flatMap(group => group[3]).map(route => route[0]).sort(), ['Conflict', 'Duplicate']);
  assert.equal(result.find(group => group[3][0][0] === 'Conflict')[0], 37.00100000001);
  assert.deepEqual(encodeBook(rows), encodeBook(rows.slice().reverse()));
});

test('names remain complete, Unicode is ASCII escaped, and original numeric precision is retained', () => {
  const latitude = 44.12345678901234, longitude = -80.12345678901234;
  const prefix = 'P'.repeat(24);
  const rows = [row({ climb_name: 'Crête 🧗', crag: 'Région 雪', latitude, longitude }),
    row({ climb_name: 'X'.repeat(120) }), row({ climb_name: prefix + ' North' }), row({ climb_name: prefix + ' South' }), row({ climb_name: 'X'.repeat(121) })];
  const buffer = encodeBook(rows);
  assert.ok([...buffer.subarray(buffer.readUInt32LE(12))].every(byte => byte < 128));
  assert.ok(buffer.toString('ascii').includes('\\u00ea'));
  assert.ok(buffer.toString('ascii').includes('\\ud83e\\uddd7'));
  const decoded = [...routeBookGroups(buffer)];
  const unicode = decoded.find(group => group[0] === latitude);
  assert.equal(unicode[1], longitude);
  assert.equal(unicode[2], 'Région 雪, Area, Region, State, USA');
  assert.deepEqual(unicode[3], [['Crête 🧗', '5.9']]);
  assert.equal(decoded.flatMap(group => group[3]).length, 4);
  assert.ok(decoded.flatMap(group => group[3]).some(route => route[0] === 'X'.repeat(120)));
  unicode[3][0][0] = 'Edited';
  assert.equal([...routeBookGroups(buffer)].find(group => group[0] === latitude)[3][0][0], 'Crête 🧗');
});

test('projection omits malformed points, placeholders, controls and noncanonical YDS without inventing pitches', () => {
  const invalid = [null, {}, row({ latitude: '37' }), row({ longitude: NaN }), row({ latitude: -0.01 }), row({ latitude: 75.001 }),
    row({ longitude: -180.001 }), row({ longitude: -39.999 }), row({ climb_name: '' }), row({ climb_name: 'bad\nname' }),
    row({ climb_name: 'Bad\u007fname' }), row({ grade_yds: 'V3' }), row({ grade_yds: 'WI2' }), row({ grade_yds: ' 5.9 ' }),
    ...['Unknown', 'unknown 2', 'Unnamed Route #3', 'No Name 4', 'Untitled', 'N/A', '???', 'Unknown 5.9'].map(climb_name => row({ climb_name }))];
  assert.deepEqual(groups(invalid), []);
  const valid = [row({ climb_name: 'Unknown Pleasures' }), row({ climb_name: 'Overall', grade_yds: '5.12b/c', pitches: ['5.8', '5.10a'] }),
    row({ climb_name: 'Broad', grade_yds: '5.10' }), row({ climb_name: 'Plus', grade_yds: '5.10+' })];
  assert.equal(routes(valid).length, 4);
  assert.deepEqual(routes(valid).find(route => route[0] === 'Overall'), ['Overall', '5.12b/c']);
  assert.throws(() => encodeBook({ rows: valid }), /JSON array/);
});

test('location labels preserve safe hierarchy in priority order, skip repeats and controls, and stay within 120 units', () => {
  assert.equal(groups([row({ crag: ' State ', state_province: 'state' })])[0][2], 'State, Area, Region, USA');
  assert.equal(groups([row({ crag: 'Bad\ncrag', area: 'Clean area', state_province: 'Bad\tstate', country: 'Canada' })])[0][2], 'Clean area, Region, Canada');
  assert.equal(groups([row({ crag: 'X'.repeat(121), area: undefined })])[0][2], 'Region, State, USA');
  assert.equal(groups([row({ crag: 'X'.repeat(100), state_province: 'Y'.repeat(50) })])[0][2], 'X'.repeat(100) + ', Area, Region, USA');
  assert.equal(groups([row({ crag: undefined, area: undefined, region: undefined, state_province: undefined, country: undefined })])[0][2], '');
  const samePoint = groups([row({ climb_name: 'One' }), row({ climb_name: 'Two' }), row({ climb_name: 'Three', crag: 'Another' })]);
  assert.equal(samePoint.length, 2);
  assert.deepEqual(samePoint.find(group => group[2] === 'Crag, Area, Region, State, USA')[3].map(route => route[0]), ['One', 'Two']);
});

test('exact 65536-byte cell fits, next byte fails, and populated cell count is capped without partial output', () => {
  const rows = Array.from({ length: 600 }, (_, index) => row({ climb_name: 'R' + String(index).padStart(3, '0') }));
  let remaining = 65536 - (encodeBook(rows).length - 24);
  for (const value of rows) {
    const extra = Math.min(120 - value.climb_name.length, remaining);
    value.climb_name += 'x'.repeat(extra);
    remaining -= extra;
  }
  assert.equal(remaining, 0);
  assert.equal(encodeBook(rows).length - 24, 65536);
  rows.find(value => value.climb_name.length < 120).climb_name += 'x';
  assert.throws(() => encodeBook(rows), /cell .* exceeds 65536 bytes/);
  const cells = Array.from({ length: 12001 }, (_, index) => row({ climb_name: 'Cell ' + index, latitude: 10.005, longitude: -179.995 + index * 0.01 }));
  assert.equal(encodeBook(cells.slice(0, 12000)).readUInt32LE(4), 12000);
  assert.throws(() => encodeBook(cells), /12000/);
});

test('reader rejects damaged header, counts, ordering, offsets, sentinel and non-ASCII payloads', () => {
  const buffer = encodeBook([row(), row({ latitude: 38.001 })]);
  for (const mutate of [copy => { copy[0] = 0; }, copy => copy.writeUInt32LE(12001, 4),
    copy => copy.writeUInt32LE(copy.readUInt32LE(8), 16), copy => copy.writeUInt32LE(0, 12),
    copy => copy.writeUInt32LE(copy.readUInt32LE(12), 20), copy => copy.writeUInt32LE(0, 24),
    copy => copy.writeUInt32LE(copy.length - 1, 28), copy => { copy[copy.readUInt32LE(12)] = 255; }]) {
    const copy = Buffer.from(buffer); mutate(copy);
    assert.throws(() => [...routeBookGroups(copy)]);
  }
  for (const value of [null, new Uint8Array(buffer), Buffer.alloc(0), buffer.subarray(0, 15), buffer.subarray(0, buffer.length - 1)]) assert.throws(() => [...routeBookGroups(value)]);
  for (const value of [[], {}, [[37.001, -100.001, ' Place ', [['Route', '5.9']]]],
    [[37.001, -100.001, 'Place', [['Route', 'V1']]]], [[38.001, -100.001, 'Place', [['Route', '5.9']]]]]) {
    assert.throws(() => [...routeBookGroups(rawBook(value))]);
  }
  assert.throws(() => [...routeBookGroups(rawBook('x'.repeat(65537)))], /Oversized/);
});


test('real named hierarchies keep Yosemite and Smith Rock searchable without weakening specific-location preference', () => {
  const snake = row({ climb_name: 'Snake Dike', crag: 'Valley South Side', area: 'Yosemite Valley', region: 'Yosemite National Park', state_province: 'California' });
  const bolt = row({ climb_name: 'To Bolt Or Not To Be', crag: '(k) The Dihedrals', area: 'Smith Rock', region: 'Central Oregon', state_province: 'Oregon' });
  const rows = [snake, bolt, { ...snake, crag: undefined }];
  const result = groups(rows);
  const snakeLocation = result.find(group => group[3].some(route => route[0] === 'Snake Dike'))[2];
  const boltLocation = result.find(group => group[3].some(route => route[0] === 'To Bolt Or Not To Be'))[2];
  assert.equal(snakeLocation, 'Valley South Side, Yosemite Valley, Yosemite National Park, California, USA');
  assert.equal(boltLocation, '(k) The Dihedrals, Smith Rock, Central Oregon, Oregon, USA');
  assert.ok(snakeLocation.includes('Yosemite'));
  assert.ok(boltLocation.includes('Smith Rock'));
  assert.deepEqual(encodeBook(rows), encodeBook(rows.slice().reverse()));
});

test('overflow omits whole lower-priority location parts, never truncates a component or duplicates a hierarchy name', () => {
  const crag = 'X'.repeat(100), area = 'A'.repeat(19);
  const value = row({ crag, area, region: 'Nearby' });
  const location = groups([value])[0][2];
  assert.equal(location, crag + ', Nearby, State, USA');
  assert.equal(location.length, 120);
  assert.ok(!location.includes(area));
  assert.equal(groups([row({ crag: ' Area ', area: 'area', region: 'AREA', state_province: 'State', country: 'USA' })])[0][2], 'Area, State, USA');
});

test('nearby book preserves YDS rows and exposes only complete same-scale French and UIAA guides', () => {
  const point = { lat: 37, lon: -100 };
  const candidate = (name, system, grades) => ({ name, point, location: 'Crag',
    pitches: grades.map(grade => ({ discipline: 'rock', system, grade })) });
  nearbyRoutes = [candidate('YDS', 'YDS', ['5.8']), candidate('French', 'French', ['5a', '6b']),
    candidate('UIAA', 'UIAA', ['IV', 'VI+']), candidate('Mixed', 'French', ['5a', 'VI']),
    candidate('Single French', 'French', ['5b'])];
  const rows = nearbyBook(point);
  assert.deepEqual(rows.map(({ name, grade, system }) => ({ name, grade, system })), [
    { name: 'French', grade: '6b', system: 'French' }, { name: 'UIAA', grade: 'VI+', system: 'UIAA' },
    { name: 'YDS', grade: '5.8', system: undefined }
  ]);
  assert.deepEqual(nearbyBook(point, nearbyRoutes).map(({ name, system }) => ({ name, system })), [
    { name: 'YDS', system: undefined }
  ]);
});
