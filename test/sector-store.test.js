import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync as readSource } from 'node:fs';
import { validateArea, validatePath } from '../common/areas.js';
import { validFix, rangeTo } from '../common/outdoor.js';
import { saveSectors, readSectors, readSector as readPhoneSector, sectorsKey } from '../setting/areas.js';
const source = readSource(new URL('../common/sector-store.js', import.meta.url), 'utf8');
const KEY = 'climb-sectors';
const route = (name = 'Route', lat = 40, lon = 10) => ({ name, point: { lat, lon }, pitches: [{ discipline: 'rock', system: 'YDS', grade: '5.9' }] });
const pack = (name = 'Sector', routes = [route()]) => ({ name, source: 'Test', routes, approach: [[10, 40], [10.001, 40]], lines: [[[10, 40], [10.002, 40]]] });
function device(files = new Map(), values = new Map()) {
  const calls = [];
  const fail = {};
  const safe = path => assert.match(path, /^crux-(?:sector-(?:[0-9]|1[0-9]|2[0-4])|course-(?:[0-9]|1[0-2]))\.json$/);
  const readFileSync = ({ path, options }) => {
    safe(path); assert.deepEqual(options, { encoding: 'utf8' }); calls.push(['read', path]);
    if (fail.read) throw Error('Read failed');
    if (fail.missingThrows && !files.has(path)) throw Error('Missing');
    return files.get(path);
  };
  const writeFileSync = ({ path, data, options }) => {
    safe(path); assert.deepEqual(options, { encoding: 'utf8' }); calls.push(['write', path]);
    if (fail.write) throw Error('Write failed');
    if (fail.silentWrite) return;
    files.set(path, fail.partial ? data.slice(0, -2) : data);
  };
  const rmSync = ({ path }) => {
    safe(path); calls.push(['remove', path]);
    if (fail.remove || (fail.missingThrows && !files.has(path))) return -1;
    files.delete(path); return 0;
  };
  const storage = {
    getItem(key) { if (fail.indexRead) throw Error('Index read failed'); return values.get(key); },
    setItem(key, value) {
      calls.push(['index', key]);
      if (fail.indexWrite) throw Error('Index write failed');
      if (!fail.silentIndex) values.set(key, value);
      if (fail.afterIndex) throw Error('Index write reported failure after saving');
    }
  };
  const api = new Function('readFileSync', 'writeFileSync', 'rmSync', 'storage', 'validateArea', 'validatePath', 'validFix', 'rangeTo',
    source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn {listSectors,saveSector,readSector,deleteSector,clearSectors,nearbySectors,nearbySectorNames,listCourses,readCourse,saveCourse,deleteCourse,clearCourses};')(
      readFileSync, writeFileSync, rmSync, storage, validateArea, validatePath, validFix, rangeTo);
  return { ...api, files, values, calls, fail };
}

test('save projects canonical route-only packs, reloads synchronously and preserves unrelated storage', () => {
  const d = device(); d.values.set('current', 'session');
  assert.equal(d.saveSector(pack()), undefined);
  assert.deepEqual(d.listSectors(), [{ name: 'Sector', count: 1 }]);
  const saved = d.readSector('Sector');
  assert.deepEqual(saved.approach, []); assert.deepEqual(saved.lines, []);
  assert.deepEqual(Object.keys(saved), ['name', 'source', 'routes', 'approach', 'lines']);
  assert.deepEqual(saved.routes, [route()]);
  const next = device(d.files, d.values);
  assert.deepEqual(next.readSector('Sector'), saved);
  assert.equal(next.values.get('current'), 'session');
  assert.equal(next.readSector('sector'), null);
  assert.equal(next.readSector('../file'), null);
});

test('24 case-sensitive sectors fit, overflow fails, and replacement uses spare slot before dropping original', () => {
  const d = device();
  for (let i = 0; i < 24; i++) d.saveSector(pack('S' + i));
  assert.throws(() => d.saveSector(pack('Extra')), /24 sectors/);
  assert.equal(d.files.size, 24);
  d.calls.length = 0; d.saveSector(pack('S0', [route('Replacement')]));
  const write = d.calls.findIndex(c => c[0] === 'write');
  const read = d.calls.findIndex(c => c[0] === 'read');
  const commit = d.calls.findIndex(c => c[0] === 'index');
  const remove = d.calls.findIndex(c => c[0] === 'remove');
  assert.ok(write < read && read < commit && commit < remove);
  assert.equal(d.calls[write][1], 'crux-sector-24.json');
  assert.equal(d.readSector('S0').routes[0].name, 'Replacement');
  assert.equal(d.files.size, 24);
  d.deleteSector('S1'); d.saveSector(pack('s0'));
  assert.equal(d.listSectors().length, 24);
  assert.ok(d.readSector('S0')); assert.ok(d.readSector('s0'));
});

test('invalid or route-empty input is rejected without file or manifest changes', () => {
  const d = device();
  for (const input of [null, {}, pack('Empty', []), pack('Invalid', [route('R', 0, 0)]), { ...pack(), routes: [route('R', 100, 1)] }]) {
    assert.throws(() => d.saveSector(input));
    assert.equal(d.files.size, 0); assert.equal(d.values.size, 0);
  }
});

test('write errors, silent writes, partial files and read-back errors preserve original index and pack', () => {
  for (const failure of ['write', 'silentWrite', 'partial', 'read']) {
    const d = device(); d.saveSector(pack());
    const index = d.values.get(KEY); const oldFile = d.files.get('crux-sector-0.json');
    d.fail[failure] = true;
    assert.throws(() => d.saveSector(pack('Sector', [route('New')])));
    assert.equal(d.values.get(KEY), index);
    assert.equal(d.files.get('crux-sector-0.json'), oldFile);
    assert.equal(d.calls.filter(c => c[0] === 'remove' && c[1] === 'crux-sector-0.json').length, 0);
  }
});

test('index failure never drops original file and silent index writes are detected', () => {
  for (const failure of ['indexWrite', 'silentIndex']) {
    const d = device(); d.saveSector(pack()); const before = d.values.get(KEY);
    d.fail[failure] = true;
    assert.throws(() => d.saveSector(pack('Sector', [route('Changed')])));
    assert.equal(d.values.get(KEY), before); assert.ok(d.files.has('crux-sector-0.json'));
    d.fail[failure] = false;
    assert.equal(d.readSector('Sector').routes[0].name, 'Route');
  }
});

test('missing, corrupt, partial and stale-name/count files are skipped in queries', () => {
  for (const damage of [undefined, '{', new ArrayBuffer(1), JSON.stringify(pack('Wrong')), JSON.stringify(pack('Sector', [route(), route('Extra')]))]) {
    const d = device(); d.saveSector(pack());
    if (damage === undefined) d.files.delete('crux-sector-0.json'); else d.files.set('crux-sector-0.json', damage);
    assert.deepEqual(d.listSectors(), [{ name: 'Sector', count: 1 }]); assert.equal(d.readSector('Sector'), null);
    assert.deepEqual(d.nearbySectors({ lat: 40, lon: 10 }), []);
  }
});

test('nearby returns every route within 150 m and avoids reading distant packs', () => {
  const d = device();
  const point = { lat: 40, lon: 10 };
  const delta = metres => metres / 6371000 * 180 / Math.PI;
  d.saveSector(pack('Near', [route('Here'), route('Inside', 40 + delta(149.9), 10), route('Outside', 40 + delta(150.1), 10)]));
  d.saveSector(pack('Far', [route('Far', -40, 100)]));
  d.calls.length = 0;
  assert.deepEqual(d.nearbySectors(point).map(r => r.name), ['Here', 'Inside']);
  assert.equal(d.calls.some(c => c[0] === 'read' && c[1] === 'crux-sector-1.json'), false);
  d.calls.length = 0; assert.deepEqual(d.nearbySectors({ lat: NaN, lon: 0 }), []); assert.equal(d.calls.length, 0);
});

test('extent includes routes far from first point and works across the dateline', () => {
  const d = device();
  d.saveSector(pack('Wide', [route('Start', 40, 10), route('End', 40.02, 10)]));
  assert.deepEqual(d.nearbySectors({ lat: 40.02, lon: 10 }).map(r => r.name), ['End']);
  d.saveSector(pack('Dateline', [route('East', 10, 179.9998), route('West', 10, -179.9998)]));
  assert.deepEqual(d.nearbySectors({ lat: 10, lon: -179.9999 }).map(r => r.name), ['East', 'West']);
  const index = JSON.parse(d.values.get(KEY));
  assert.ok(index.find(item => item.name === 'Dateline').radius < 50);
});

test('broken index never supplies arbitrary paths and clear recovers all 25 fixed slots', () => {
  const d = device(); d.saveSector(pack());
  const index = JSON.parse(d.values.get(KEY)); index[0].slot = '../secret'; d.values.set(KEY, JSON.stringify(index));
  assert.deepEqual(d.listSectors(), []); assert.equal(d.readSector('Sector'), null);
  assert.throws(() => d.saveSector(pack()), /index unavailable/);
  for (let slot = 0; slot <= 24; slot++) d.files.set(`crux-sector-${slot}.json`, 'orphan');
  d.clearSectors(); assert.equal(d.files.size, 0); assert.deepEqual(d.listSectors(), []);
  d.saveSector(pack('Recovered')); assert.ok(d.readSector('Recovered'));
});

test('delete is exact and storage/removal failures throw; clearing tries remaining slots', () => {
  const d = device(); d.saveSector(pack('A')); d.saveSector(pack('B'));
  d.deleteSector('a'); assert.equal(d.listSectors().length, 2);
  d.fail.indexWrite = true; assert.throws(() => d.deleteSector('A')); assert.equal(d.files.size, 2);
  d.fail.indexWrite = false; d.deleteSector('A'); assert.equal(d.readSector('A'), null); assert.ok(d.readSector('B'));
  d.fail.remove = true; assert.throws(() => d.clearSectors(), /could not be cleared/);
  d.fail.remove = false; d.values.set(KEY, 'bad JSON'); d.clearSectors(); assert.equal(d.files.size, 0);
});


test('listing reads manifest only and keeps broken indexed packs visible for removal', () => {
  const d = device(); d.saveSector(pack('Broken')); d.saveSector(pack('Missing'));
  d.files.set('crux-sector-0.json', '{'); d.files.delete('crux-sector-1.json');
  d.calls.length = 0;
  assert.deepEqual(d.listSectors(), [{ name: 'Broken', count: 1 }, { name: 'Missing', count: 1 }]);
  assert.equal(d.calls.filter(call => call[0] === 'read').length, 0);
  d.fail.missingThrows = true;
  d.deleteSector('Broken'); d.deleteSector('Missing');
  assert.deepEqual(d.listSectors(), []); assert.equal(d.files.size, 0);
});

test('clearing missing slots handles throwing firmware without repeated reads or false failures', () => {
  const d = device(); d.fail.missingThrows = true;
  d.clearSectors(); assert.deepEqual(d.listSectors(), []);
  d.saveSector(pack()); d.calls.length = 0;
  d.clearSectors();
  assert.equal(d.files.size, 0);
  assert.equal(d.calls.filter(call => call[0] === 'remove').length, 25);
  assert.equal(d.calls.filter(call => call[0] === 'read' && call[1] === 'crux-sector-0.json').length, 0);
  const missingReads = d.calls.filter(call => call[0] === 'read');
  assert.equal(missingReads.length, 24);
  assert.equal(new Set(missingReads.map(call => call[1])).size, 24);
});


test('24 colocated sector candidates cost no file reads until an explicit subset is selected', () => {
  const d = device(); const point = { lat: 40, lon: 10 };
  for (let i = 0; i < 24; i++) d.saveSector(pack('S' + i, [route('R' + i)]));
  d.calls.length = 0;
  assert.deepEqual(d.nearbySectorNames(point), Array.from({ length: 24 }, (_, i) => 'S' + i));
  assert.equal(d.calls.length, 0);
  assert.deepEqual(d.nearbySectors(point, ['S2', 'S19']).map(r => r.name), ['R2', 'R19']);
  assert.deepEqual(d.calls, [['read', 'crux-sector-2.json'], ['read', 'crux-sector-19.json']]);
  d.calls.length = 0;
  assert.equal(d.nearbySectors(point).length, 24);
  assert.equal(d.calls.length, 24);
});

test('selected names are exact and stale, duplicate, distant or malformed selections cannot load extra packs', () => {
  const d = device(); const point = { lat: 40, lon: 10 };
  d.saveSector(pack('Near')); d.saveSector(pack('Far', [route('Far', -40, 100)]));
  d.calls.length = 0;
  assert.deepEqual(d.nearbySectorNames(point), ['Near']);
  for (const names of [[], ['near'], ['Removed'], ['../secret'], ['Far'], null, 'Near']) {
    assert.deepEqual(d.nearbySectors(point, names), []);
  }
  assert.equal(d.calls.length, 0);
  assert.equal(d.nearbySectors(point, ['Near', 'Near', 'Far', 'Removed']).length, 1);
  assert.deepEqual(d.calls, [['read', 'crux-sector-0.json']]);
  const candidates = d.nearbySectorNames(point);
  d.deleteSector('Near'); d.calls.length = 0;
  assert.deepEqual(d.nearbySectors(point, candidates), []);
  assert.equal(d.calls.length, 0);
});

test('candidate discovery shares extent and dateline eligibility and defers corrupt-file validation', () => {
  const d = device();
  d.saveSector(pack('Wide', [route('First', 40, 10), route('Last', 40.02, 10)]));
  d.saveSector(pack('Dateline', [route('East', 10, 179.9998), route('West', 10, -179.9998)]));
  d.saveSector(pack('Broken', [route('Broken', 10, -179.9999)]));
  d.files.set('crux-sector-2.json', '{');
  const reloaded = device(d.files, d.values);
  assert.deepEqual(reloaded.nearbySectorNames({ lat: 40.02, lon: 10 }), ['Wide']);
  const point = { lat: 10, lon: -179.9999 };
  assert.deepEqual(reloaded.nearbySectorNames(point), ['Dateline', 'Broken']);
  assert.equal(reloaded.calls.length, 0);
  assert.deepEqual(reloaded.nearbySectors(point, ['Dateline', 'Broken']).map(r => r.name), ['East', 'West']);
  assert.equal(reloaded.calls.length, 2);
  reloaded.calls.length = 0;
  for (const invalid of [null, { lat: 0, lon: 0 }, { lat: NaN, lon: 10 }]) {
    assert.deepEqual(reloaded.nearbySectorNames(invalid), []);
    assert.deepEqual(reloaded.nearbySectors(invalid, ['Dateline']), []);
  }
  reloaded.values.set(KEY, '{');
  assert.deepEqual(reloaded.nearbySectorNames(point), []);
  assert.deepEqual(reloaded.nearbySectors(point, ['Dateline']), []);
  assert.equal(reloaded.calls.length, 0);
});

const COURSE_KEY = 'climb-courses';
const course = (name = 'Course') => ({ ...pack(name),
  approach: [[10, 40, -20], [10.001, 40, null], [10.002, 40, 9000]],
  contours: [{ elevation: 100, points: [[10, 40], [10.001, 40.001]] }],
  waypoints: [{ index: 1, name: 'Water', alert: true }] });

test('courses retain the full validated area and list only index metadata without reads', () => {
  const d = device(); const input = course();
  d.saveCourse(input);
  assert.deepEqual(JSON.parse(d.values.get(COURSE_KEY)), [{ name: 'Course', count: 3, slot: 0 }]);
  d.calls.length = 0;
  const listed = d.listCourses();
  assert.deepEqual(listed, [{ name: 'Course', count: 3 }]);
  assert.deepEqual(d.calls, []);
  listed[0].name = 'Changed';
  assert.deepEqual(d.readCourse('Course'), validateArea(input));
  const saved = d.readCourse('Course'); saved.approach[0][2] = 42; saved.waypoints[0].name = 'Changed';
  assert.deepEqual(device(d.files, d.values).readCourse('Course'), validateArea(input));
  assert.equal(d.readCourse('course'), null);
  assert.equal(d.readCourse('../file'), null);
  assert.deepEqual(d.listSectors(), []);
});

test('12 courses fit independently of 24 sectors and replacement verifies spare slot 12 first', () => {
  const d = device();
  for (let i = 0; i < 24; i++) d.saveSector(pack('S' + i));
  for (let i = 0; i < 12; i++) d.saveCourse(course('C' + i));
  const sectors = d.values.get(KEY);
  assert.throws(() => d.saveCourse(course('Extra')), /12 courses/);
  const changed = course('C0'); changed.source = 'Updated';
  d.calls.length = 0; d.saveCourse(changed);
  assert.deepEqual(d.calls, [
    ['write', 'crux-course-12.json'], ['read', 'crux-course-12.json'],
    ['index', COURSE_KEY], ['remove', 'crux-course-0.json']
  ]);
  assert.equal(d.readCourse('C0').source, 'Updated');
  assert.equal(d.files.size, 36); assert.equal(d.values.get(KEY), sectors);
  d.deleteCourse('C1'); d.saveCourse(course('c0'));
  assert.equal(d.listCourses().length, 12);
  assert.ok(d.readCourse('C0')); assert.ok(d.readCourse('c0'));
});

test('course validation rejects missing trail and malformed metadata without writes', () => {
  const d = device();
  for (const value of [null, {}, { ...course(), approach: [] }, { ...course(), approach: [[10, 40]] },
    { ...course(), approach: [[10, 91], [10, 40]] },
    { ...course(), waypoints: [{ index: 8, name: 'Bad' }] }]) {
    assert.throws(() => d.saveCourse(value));
    assert.deepEqual(d.calls, []); assert.equal(d.values.size, 0); assert.equal(d.files.size, 0);
  }
  d.saveCourse({ name: 'Trail only', source: 'Recorded in Crux', approach: [[10, 40], [11, 40]] });
  assert.equal(d.readCourse('Trail only').routes.length, 0);
});

test('course failed file/index writes preserve originals and sector storage', () => {
  for (const failure of ['write', 'silentWrite', 'partial', 'read', 'indexWrite', 'silentIndex']) {
    const d = device(); d.saveSector(pack()); d.saveCourse(course());
    const oldIndex = d.values.get(COURSE_KEY), sectors = d.values.get(KEY);
    const original = d.files.get('crux-course-0.json'), sectorFile = d.files.get('crux-sector-0.json');
    d.calls.length = 0; d.fail[failure] = true;
    assert.throws(() => d.saveCourse({ ...course(), source: 'Replacement' }));
    assert.equal(d.values.get(COURSE_KEY), oldIndex); assert.equal(d.values.get(KEY), sectors);
    assert.equal(d.files.get('crux-course-0.json'), original);
    assert.equal(d.files.get('crux-sector-0.json'), sectorFile);
    assert.equal(d.calls.some(c => c[0] === 'remove' && c[1] === 'crux-course-0.json'), false);
    d.fail[failure] = false;
    assert.deepEqual(d.readCourse('Course'), validateArea(course()));
  }
});

test('course deletion and clearing are isolated and recover corrupt index and orphan files', () => {
  const d = device(); d.saveSector(pack()); d.saveCourse(course('A')); d.saveCourse(course('B'));
  const sectorFile = d.files.get('crux-sector-0.json'), sectors = d.values.get(KEY);
  d.deleteCourse('a'); assert.equal(d.listCourses().length, 2);
  d.fail.indexWrite = true; assert.throws(() => d.deleteCourse('A')); assert.ok(d.readCourse('A'));
  assert.throws(() => d.clearCourses()); assert.ok(d.readCourse('B'));
  d.fail.indexWrite = false; d.deleteCourse('A'); assert.equal(d.readCourse('A'), null);
  assert.ok(d.readCourse('B'));
  d.fail.remove = true; assert.throws(() => d.clearCourses(), /could not be cleared/);
  assert.deepEqual(d.listCourses(), []);
  d.fail.remove = false;
  for (let slot = 0; slot <= 12; slot++) d.files.set(`crux-course-${slot}.json`, 'orphan');
  d.values.set(COURSE_KEY, '{');
  assert.throws(() => d.saveCourse(course()), /Course index unavailable/);
  d.calls.length = 0; d.clearCourses();
  assert.equal(d.calls.filter(c => c[0] === 'remove').length, 13);
  assert.equal(d.files.size, 1); assert.equal(d.files.get('crux-sector-0.json'), sectorFile);
  assert.equal(d.values.get(KEY), sectors);
  d.saveCourse(course('Recovered')); d.clearSectors();
  assert.ok(d.readCourse('Recovered')); assert.deepEqual(d.listSectors(), []);
});

test('course corrupt files and unsafe or inconsistent indexes fail safely', () => {
  for (const damage of [undefined, '{', JSON.stringify(course('Wrong')), JSON.stringify({ ...course(), approach: [[10, 40], [10.1, 40]], waypoints: [] })]) {
    const d = device(); d.saveCourse(course());
    if (damage === undefined) d.files.delete('crux-course-0.json'); else d.files.set('crux-course-0.json', damage);
    d.calls.length = 0;
    assert.deepEqual(d.listCourses(), [{ name: 'Course', count: 3 }]); assert.deepEqual(d.calls, []);
    assert.equal(d.readCourse('Course'), null);
    d.fail.missingThrows = true; d.deleteCourse('Course'); assert.deepEqual(d.listCourses(), []);
  }
  for (const item of [{ slot: '../file' }, { slot: 13 }, { count: 1 }, { count: 161 }, { name: '' }]) {
    const d = device(); d.saveCourse(course());
    const index = JSON.parse(d.values.get(COURSE_KEY)); Object.assign(index[0], item);
    d.values.set(COURSE_KEY, JSON.stringify(index)); d.calls.length = 0;
    assert.deepEqual(d.listCourses(), []); assert.equal(d.readCourse('Course'), null);
    assert.throws(() => d.saveCourse(course()), /index unavailable/);
    assert.deepEqual(d.calls, []); d.clearCourses();
  }
});

test('course removal failure after verified replacement retains new indexed full pack', () => {
  const d = device(); d.saveCourse(course()); d.fail.remove = true;
  assert.throws(() => d.saveCourse({ ...course(), source: 'New source' }));
  assert.equal(d.readCourse('Course').source, 'New source');
  assert.ok(d.files.has('crux-course-0.json')); assert.ok(d.files.has('crux-course-1.json'));
  d.fail.remove = false; d.clearCourses(); assert.equal(d.files.size, 0);
});


test('ambiguous course index commit keeps both files and never invalidates the committed entry', () => {
  const d = device(); d.saveCourse(course()); d.fail.afterIndex = true;
  assert.throws(() => d.saveCourse({ ...course(), source: 'Committed replacement' }));
  assert.equal(d.readCourse('Course').source, 'Committed replacement');
  assert.equal(d.files.size, 2);
  d.fail.afterIndex = false; d.clearCourses(); assert.equal(d.files.size, 0);
});


test('path roundtrips through the watch file and the small list manifest without listing reads', () => {
  const d = device();
  const expected = ['Europe', 'France', 'Verdon'];
  d.saveSector({ ...pack('Nested'), path: ['  Europe  ', 'France', 'Verdon'] });
  assert.deepEqual(d.readSector('Nested').path, expected);
  assert.deepEqual(JSON.parse(d.files.get('crux-sector-0.json')).path, expected);
  d.calls.length = 0;
  assert.deepEqual(d.listSectors(), [{ name: 'Nested', count: 1, path: expected }]);
  assert.equal(d.calls.filter(call => call[0] === 'read').length, 0);
  const reloaded = device(d.files, d.values);
  assert.deepEqual(reloaded.readSector('Nested').path, expected);
  assert.deepEqual(reloaded.listSectors(), [{ name: 'Nested', count: 1, path: expected }]);
});

test('unsafe area paths are rejected before any file or manifest write', () => {
  const d = device();
  const long = 'X'.repeat(120);
  const bad = [
    [], 'Europe/France', null, {},
    [1, 2], ['', 'France'], ['  '], ['Europe', null], [undefined],
    [long + 'X'],
    ['Europe\nFrance'],
    [long, long, long, 'X'.repeat(108)] // JSON.stringify length 481 > 480
  ];
  for (const path of bad) {
    assert.throws(() => d.saveSector({ ...pack('Nested'), path }), /path/);
    assert.equal(d.files.size, 0);
    assert.equal(d.values.size, 0);
  }
  // Boundary: a trimmed 120-char component and a path serialized to exactly 480 are valid.
  d.saveSector({ ...pack('Ok'), path: [long] });
  assert.deepEqual(d.readSector('Ok').path, [long]);
  const edge = [long, long, long, 'X'.repeat(107)];
  d.saveSector({ ...pack('Edge'), path: edge });
  assert.deepEqual(d.readSector('Edge').path, edge);
});

test('old shapes without path stay unchanged on write, read, list and reload', () => {
  const d = device();
  d.saveSector(pack('Legacy'));
  assert.deepEqual(d.listSectors(), [{ name: 'Legacy', count: 1 }]);
  const saved = d.readSector('Legacy');
  assert.deepEqual(Object.keys(saved), ['name', 'source', 'routes', 'approach', 'lines']);
  assert.equal(saved.path, undefined);
  assert.deepEqual(Object.keys(JSON.parse(d.files.get('crux-sector-0.json'))), ['name', 'source', 'routes', 'approach', 'lines']);
  assert.deepEqual(JSON.parse(d.values.get(KEY)), [{ name: 'Legacy', count: 1, slot: 0, center: { lat: 40, lon: 10 }, radius: 0 }]);
  const reloaded = device(d.files, d.values);
  assert.deepEqual(reloaded.readSector('Legacy'), saved);
  assert.deepEqual(reloaded.listSectors(), [{ name: 'Legacy', count: 1 }]);
});

test('a tampered oversized path manifest is unreadable and cannot be committed', () => {
  const d = device(); d.saveSector(pack('Nested'));
  const index = JSON.parse(d.values.get(KEY));
  const long = 'X'.repeat(120);
  index[0].path = [long, long, long, long]; // JSON.stringify length 493 > 480
  d.values.set(KEY, JSON.stringify(index));
  assert.deepEqual(d.listSectors(), []);
  assert.throws(() => d.saveSector(pack('Another')), /index unavailable/);
  assert.equal(d.files.size, 1);
  d.clearSectors();
  d.saveSector({ ...pack('Fresh'), path: ['Europe', 'France'] });
  assert.deepEqual(d.listSectors(), [{ name: 'Fresh', count: 1, path: ['Europe', 'France'] }]);
});

test('phone sector projection preserves path through storage and reload', () => {
  const store = new Map();
  const storage = { getItem: key => store.get(key), setItem: (key, value) => { store.set(key, value); } };
  const expected = ['Europe', 'France', 'Verdon'];
  saveSectors(storage, [{ ...pack('Nested'), path: [' Europe ', 'France', 'Verdon'] }]);
  assert.deepEqual(JSON.parse(store.get(sectorsKey))[0].path, expected);
  assert.deepEqual(Object.keys(JSON.parse(store.get(sectorsKey))[0]), ['name', 'source', 'routes', 'approach', 'lines', 'path']);
  assert.deepEqual(readSectors(storage)[0].path, expected);
  assert.deepEqual(readPhoneSector(storage, 'Nested').path, expected);
  const legacy = new Map();
  const legacyStorage = { getItem: key => legacy.get(key), setItem: (key, value) => { legacy.set(key, value); } };
  saveSectors(legacyStorage, [pack('Legacy')]);
  assert.deepEqual(Object.keys(JSON.parse(legacy.get(sectorsKey))[0]), ['name', 'source', 'routes', 'approach', 'lines']);
});

test('course files preserve path while listCourses stays metadata-only', () => {
  const d = device();
  d.saveCourse({ ...course(), path: ['Europe', 'France'] });
  assert.deepEqual(d.readCourse('Course').path, ['Europe', 'France']);
  d.calls.length = 0;
  assert.deepEqual(d.listCourses(), [{ name: 'Course', count: 3 }]);
  assert.deepEqual(d.calls, []);
});
