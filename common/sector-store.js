import { readFileSync, writeFileSync, rmSync } from '@zos/fs';
import { storage } from './store.js';
import { validateArea, validatePath } from './areas.js';
import { validFix, rangeTo } from './outdoor.js';

const KEY = 'climb-sectors';
const LIMIT = 24;
const COURSE_LIMIT = 12;
function path(slot, course = false) {
  const limit = course ? COURSE_LIMIT : LIMIT;
  if (!Number.isInteger(slot) || slot < 0 || slot > limit) throw new Error('Invalid saved slot');
  return `crux-${course ? 'course' : 'sector'}-${slot}.json`;
}
function decode(raw, course = false) {
  if (typeof raw !== 'string' || raw.length > 20000) throw new Error('Invalid sector index');
  const values = JSON.parse(raw);
  const limit = course ? COURSE_LIMIT : LIMIT;
  if (!Array.isArray(values) || values.length > limit) throw new Error('Invalid sector index');
  const result = [];
  for (const item of values) {
    if (!item || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 120 ||
        !Number.isInteger(item.count) || item.count < (course ? 2 : 1) || item.count > (course ? 160 : 30) ||
        !Number.isInteger(item.slot) || item.slot < 0 || item.slot > limit ||
        (!course && (!validFix(item.center) || !Number.isFinite(item.radius) || item.radius < 0 || item.radius > 20015116)) ||
        result.some(other => other.name === item.name || other.slot === item.slot)) throw new Error('Invalid sector index');
    const entry = { name: item.name, count: item.count, slot: item.slot };
    if (item.path !== undefined) entry.path = validatePath(item.path);
    if (!course) {
      entry.center = { lat: item.center.lat, lon: item.center.lon };
      entry.radius = item.radius;
    }
    result.push(entry);
  }
  return result;
}
function manifest(strict = false, course = false) {
  try {
    const raw = storage.getItem(course ? 'climb-courses' : KEY);
    if (!raw) return [];
    return decode(raw, course);
  } catch (_) {
    if (strict) throw new Error(course ? 'Course index unavailable; clear to recover' : 'Sector index unavailable; clear to recover');
    return [];
  }
}
function canonical(value, course = false) {
  const area = validateArea(value);
  if (course) {
    if (area.approach.length < 2) throw new Error('Course needs at least two approach points');
    return area;
  }
  if (!area.routes.length) throw new Error('Sector needs routes');
  const sector = { name: area.name, source: area.source, routes: area.routes, approach: [], lines: [] };
  if (area.path !== undefined) sector.path = area.path;
  return sector;
}
function read(item, course = false) {
  try {
    const raw = readFileSync({ path: path(item.slot, course), options: { encoding: 'utf8' } });
    if (typeof raw !== 'string' || raw.length > 22 * 1024) return null;
    const area = canonical(raw, course);
    return area.name === item.name && (course ? area.approach.length : area.routes.length) === item.count ? area : null;
  } catch (_) { return null; }
}
function commit(items, course = false) {
  const key = course ? 'climb-courses' : KEY;
  const raw = JSON.stringify(items);
  // Refuse to persist an index that decode() cannot read back, so a write can
  // never strand an oversized or malformed (e.g. bad path) manifest in storage.
  decode(raw, course);
  storage.setItem(key, raw);
  if (storage.getItem(key) !== raw) throw new Error(course ? 'Course index write failed' : 'Sector index write failed');
}
function remove(slot, course = false) {
  const result = rmSync({ path: path(slot, course) });
  if (result !== 0 && result !== undefined) throw new Error(course ? 'Course file deletion failed' : 'Sector file deletion failed');
}

export function listSectors() {
  return manifest().map(item => item.path === undefined ?
    { name: item.name, count: item.count } : { name: item.name, count: item.count, path: item.path });
}
export function readSector(name) {
  const item = manifest().find(entry => entry.name === name);
  return item ? read(item) : null;
}
function save(value, course = false) {
  const area = canonical(value, course);
  const items = manifest(true, course);
  const old = items.find(item => item.name === area.name);
  if (!old && items.length >= (course ? COURSE_LIMIT : LIMIT)) throw new Error(course ? '12 courses saved; delete one first' : '24 sectors saved; delete one first');
  let slot = 0;
  while (items.some(item => item.slot === slot)) slot++;
  const next = { name: area.name, count: course ? area.approach.length : area.routes.length, slot };
  if (area.path !== undefined) next.path = area.path;
  if (!course) {
    next.center = area.routes[0].point;
    next.radius = area.routes.reduce((maximum, route) => Math.max(maximum, rangeTo(next.center, route.point).metres), 0);
    if (!Number.isFinite(next.radius)) throw new Error('Invalid sector extent');
  }
  const raw = JSON.stringify(area);
  try {
    writeFileSync({ path: path(slot, course), data: raw, options: { encoding: 'utf8' } });
    if (readFileSync({ path: path(slot, course), options: { encoding: 'utf8' } }) !== raw) throw new Error(course ? 'Course file write incomplete' : 'Sector file write incomplete');
  } catch (error) {
    try { remove(slot, course); } catch (_) {}
    throw error;
  }
  // Keep both files if manifest storage fails: a write may have succeeded before
  // reporting an error. No indexed file is removed until commit is verified.
  commit(old ? items.map(item => item === old ? next : item) : items.concat([next]), course);
  if (old) remove(old.slot, course);
}
function deleteSaved(name, course = false) {
  const items = manifest(true, course);
  const item = items.find(entry => entry.name === name);
  if (!item) return;
  commit(items.filter(entry => entry !== item), course);
  removeIfPresent(item.slot, course);
}
function removeIfPresent(slot, course = false) {
  try { remove(slot, course); }
  catch (error) {
    // Firmware may signal absent files with undefined or a read exception.
    // Do not read packs on the normal successful removal path.
    let exists = false;
    try { exists = readFileSync({ path: path(slot, course), options: { encoding: 'utf8' } }) !== undefined; } catch (_) {}
    if (exists) throw error;
  }
}
function clear(course = false) {
  // Fixed slots recover orphaned writes and a broken or missing manifest.
  commit([], course);
  let failure = false;
  for (let slot = 0; slot <= (course ? COURSE_LIMIT : LIMIT); slot++) {
    try { removeIfPresent(slot, course); } catch (_) { failure = true; }
  }
  if (failure) throw new Error(course ? 'Some course files could not be cleared' : 'Some sector files could not be cleared');
}

export function saveSector(value) { return save(value); }
export function deleteSector(name) { return deleteSaved(name); }
export function clearSectors() { return clear(); }

export function listCourses() {
  return manifest(false, true).map(item => ({ name: item.name, count: item.count }));
}
export function readCourse(name) {
  const item = manifest(false, true).find(entry => entry.name === name);
  return item ? read(item, true) : null;
}
export function saveCourse(value) { return save(value, true); }
export function deleteCourse(name) { return deleteSaved(name, true); }
export function clearCourses() { return clear(true); }

function nearbyEntries(point) {
  if (!validFix(point)) return [];
  return manifest().filter(item => {
    const extent = rangeTo(point, item.center);
    return !(extent && extent.metres > item.radius + 150 + 0.001);
  });
}

// Candidate discovery reads only the small manifest, never sector files.
export function nearbySectorNames(point) {
  return nearbyEntries(point).map(item => item.name);
}

export function nearbySectors(point, names) {
  if (names !== undefined && (!Array.isArray(names) || !names.length)) return [];
  const routes = [];
  for (const item of nearbyEntries(point)) {
    if (names !== undefined && !names.includes(item.name)) continue;
    const area = read(item);
    if (!area) continue;
    for (const route of area.routes) {
      const range = rangeTo(point, route.point);
      if (range && range.metres <= 150) routes.push({ ...route, location: item.name, metres: Math.round(range.metres) });
    }
  }
  return routes;
}
