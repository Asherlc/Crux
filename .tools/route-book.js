import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { validFix } from '../common/outdoor.js';
import { gradeRank } from '../common/grades.js';

const MAX_CELLS = 12000;
const MAX_CELL_BYTES = 65536;
const SENTINEL = 0xffffffff;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function check(ok, message) { if (!ok) throw new Error(message); }
function text(value, maximum, empty = false) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return null;
  const clean = value.trim();
  return clean.length <= maximum && (empty || clean.length > 0) ? clean : null;
}
function routeName(value) {
  const name = text(value, 120);
  if (!name || /^(?:unknown|unnamed|untitled|no[ -]?name|n\/?a|\?+)(?:\s+(?:route|climb|problem))?(?:[\s#-]*(?:\d+(?:\.\d+[a-d+-]?)?|[a-z]))?$/i.test(name)) return null;
  return name;
}
function point(lat, lon) {
  return validFix({ lat, lon }) && lat >= 0 && lat <= 75 && lon >= -180 && lon <= -40;
}
function cellKey(lat, lon) { return (Math.floor(lat * 100) + 9000) * 36000 + Math.floor(lon * 100) + 18000; }
function locationOf(row) {
  const specific = ['crag', 'area', 'region'].map(key => text(row[key], 120));
  const index = specific.findIndex(Boolean);
  const parts = [], seen = new Set();
  for (const part of [...specific, text(row.state_province, 120), text(row.country, 120)]) {
    if (!part || seen.has(part.toLowerCase())) continue;
    if ([...parts, part].join(', ').length > 120) continue;
    parts.push(part);
    seen.add(part.toLowerCase());
  }
  return { label: parts.join(', '), rank: index < 0 ? 0 : 3 - index, parts: parts.length };
}
function preferredLocation(a, b) {
  return a.rank > b.rank || a.rank === b.rank && (a.parts > b.parts || a.parts === b.parts && compare(a.label, b.label) < 0);
}
function ascii(value) {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
}

function buildBook(rows) {
  check(Array.isArray(rows), 'Route input must be a JSON array');
  const unique = new Map();
  const counts = { inputRows: rows.length, invalidRows: 0, duplicateRows: 0, conflictRows: 0, conflictingRoutes: 0, routes: 0, groups: 0, cells: 0, bytes: 0 };
  for (const row of rows) {
    const name = row && routeName(row.climb_name);
    if (!name || !point(row.latitude, row.longitude) || gradeRank('YDS', row.grade_yds) < 0) { counts.invalidRows++; continue; }
    const lat = row.latitude, lon = row.longitude;
    const id = JSON.stringify([name, lat, lon]);
    const location = locationOf(row);
    const previous = unique.get(id);
    if (previous) {
      previous.rows++;
      if (previous.grade !== row.grade_yds) previous.conflict = true;
      if (preferredLocation(location, previous.location)) previous.location = location;
    } else unique.set(id, { name, lat, lon, grade: row.grade_yds, location, rows: 1, conflict: false });
  }
  const cells = new Map();
  for (const route of unique.values()) {
    if (route.conflict) { counts.conflictingRoutes++; counts.conflictRows += route.rows; continue; }
    counts.duplicateRows += route.rows - 1;
    counts.routes++;
    const key = cellKey(route.lat, route.lon);
    if (!cells.has(key)) cells.set(key, new Map());
    const cell = cells.get(key);
    const id = JSON.stringify([route.lat, route.lon, route.location.label]);
    if (!cell.has(id)) cell.set(id, [route.lat, route.lon, route.location.label, []]);
    cell.get(id)[3].push([route.name, route.grade]);
  }
  check(cells.size <= MAX_CELLS, 'Route book exceeds 12000 populated cells');
  const spans = [];
  for (const [key, cell] of [...cells].sort((a, b) => a[0] - b[0])) {
    const groups = [...cell.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1] || compare(a[2], b[2]));
    for (const group of groups) group[3].sort((a, b) => compare(a[0], b[0]) || compare(a[1], b[1]));
    const data = Buffer.from(ascii(groups), 'ascii');
    check(data.length <= MAX_CELL_BYTES, 'Route cell ' + key + ' exceeds 65536 bytes (' + data.length + '). No assets written');
    spans.push({ key, data });
    counts.groups += groups.length;
  }
  const headerSize = 8 + (spans.length + 1) * 8;
  const length = spans.reduce((sum, span) => sum + span.data.length, headerSize);
  const buffer = Buffer.alloc(length);
  buffer.write('CRX1', 0, 'ascii');
  buffer.writeUInt32LE(spans.length, 4);
  let offset = headerSize;
  for (let index = 0; index < spans.length; index++) {
    const { key, data } = spans[index];
    buffer.writeUInt32LE(key, 8 + index * 8);
    buffer.writeUInt32LE(offset, 12 + index * 8);
    data.copy(buffer, offset);
    offset += data.length;
  }
  buffer.writeUInt32LE(SENTINEL, 8 + spans.length * 8);
  buffer.writeUInt32LE(length, 12 + spans.length * 8);
  counts.cells = spans.length;
  counts.bytes = length;
  return { buffer, counts };
}

export function encodeBook(rows) { return buildBook(rows).buffer; }

export function* routeBookGroups(buffer) {
  check(Buffer.isBuffer(buffer) && buffer.length >= 16 && buffer.toString('utf8', 0, 4) === 'CRX1', 'Invalid CRX1 route book');
  const count = buffer.readUInt32LE(4);
  const headerSize = 8 + (count + 1) * 8;
  check(count <= MAX_CELLS && headerSize <= buffer.length, 'Invalid route book index');
  let previousKey = -1, previousOffset = -1;
  for (let index = 0; index <= count; index++) {
    const key = buffer.readUInt32LE(8 + index * 8), offset = buffer.readUInt32LE(12 + index * 8);
    check(index === 0 ? offset === headerSize : offset > previousOffset && offset <= buffer.length, 'Invalid route book offsets');
    check(index === count ? key === SENTINEL && offset === buffer.length : key > previousKey && key !== SENTINEL, 'Invalid route book cell order or sentinel');
    if (index > 0) check(offset - previousOffset <= MAX_CELL_BYTES, 'Oversized route book cell');
    previousKey = key; previousOffset = offset;
  }
  for (let index = 0; index < count; index++) {
    const key = buffer.readUInt32LE(8 + index * 8);
    const start = buffer.readUInt32LE(12 + index * 8), end = buffer.readUInt32LE(20 + index * 8);
    for (let offset = start; offset < end; offset++) check(buffer[offset] < 128, 'Route book payload must be ASCII JSON');
    const groups = JSON.parse(buffer.toString('utf8', start, end));
    check(Array.isArray(groups) && groups.length > 0, 'Invalid route book groups');
    for (const group of groups) {
      check(Array.isArray(group) && group.length === 4 && point(group[0], group[1]) && cellKey(group[0], group[1]) === key &&
        text(group[2], 120, true) === group[2] && Array.isArray(group[3]) && group[3].length > 0, 'Invalid route book group');
      for (const route of group[3]) check(Array.isArray(route) && route.length === 2 && routeName(route[0]) === route[0] && gradeRank('YDS', route[1]) >= 0, 'Invalid route book route');
      yield group;
    }
  }
}

// Imported safely by tests/builders. Only an explicit CLI invocation writes assets.
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  check(process.argv.length === 3, 'Usage: node .tools/route-book.js routes.json');
  const rows = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const { buffer, counts } = buildBook(rows);
  for (const relative of ['../assets/round480/raw/openbeta.dat', '../.workout/assets/round480/raw/openbeta.dat']) {
    const path = fileURLToPath(new URL(relative, import.meta.url));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, buffer);
  }
  console.log(JSON.stringify(counts));
}
