import { readFileSync, writeFileSync, rmSync } from '@zos/fs';
import { storage } from './store.js';
import { validateArea, validatePath } from './areas.js';
import { validFix, rangeTo } from './outdoor.js';

const KEY = 'climb-sectors';
const LIMIT = 24;
function path(slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot > LIMIT) throw new Error('Invalid saved slot');
  return `crux-sector-${slot}.json`;
}
function decode(raw) {
  if (typeof raw !== 'string' || raw.length > 20000) throw new Error('Invalid sector index');
  const values = JSON.parse(raw);
  if (!Array.isArray(values) || values.length > LIMIT) throw new Error('Invalid sector index');
  const result = [];
  for (const item of values) {
    if (!item || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 120 ||
        !Number.isInteger(item.count) || item.count < 1 || item.count > 30 ||
        !Number.isInteger(item.slot) || item.slot < 0 || item.slot > LIMIT ||
        (!validFix(item.center) || !Number.isFinite(item.radius) || item.radius < 0 || item.radius > 20015116) ||
        result.some(other => other.name === item.name || other.slot === item.slot)) throw new Error('Invalid sector index');
    const entry = { name: item.name, count: item.count, slot: item.slot };
    if (item.path !== undefined) entry.path = validatePath(item.path);
    entry.center = { lat: item.center.lat, lon: item.center.lon };
    entry.radius = item.radius;
    result.push(entry);
  }
  return result;
}
function manifest(strict = false) {
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return [];
    return decode(raw);
  } catch (_) {
    if (strict) throw new Error('Sector index unavailable; clear to recover');
    return [];
  }
}
function canonical(value) {
  const area = validateArea(value);
  if (!area.routes.length) throw new Error('Sector needs routes');
  const sector = { name: area.name, source: area.source, routes: area.routes, approach: [], lines: [] };
  if (area.path !== undefined) sector.path = area.path;
  return sector;
}
function read(item) {
  try {
    const raw = readFileSync({ path: path(item.slot), options: { encoding: 'utf8' } });
    if (typeof raw !== 'string' || raw.length > 22 * 1024) return null;
    const area = canonical(raw);
    return area.name === item.name && area.routes.length === item.count ? area : null;
  } catch (_) { return null; }
}
function commit(items) {
  const raw = JSON.stringify(items);
  // Refuse to persist an index that decode() cannot read back, so a write can
  // never strand an oversized or malformed (e.g. bad path) manifest in storage.
  decode(raw);
  storage.setItem(KEY, raw);
  if (storage.getItem(KEY) !== raw) throw new Error('Sector index write failed');
}
function remove(slot) {
  const result = rmSync({ path: path(slot) });
  if (result !== 0 && result !== undefined) throw new Error('Sector file deletion failed');
}

export function listSectors() {
  return manifest().map(item => item.path === undefined ?
    { name: item.name, count: item.count } : { name: item.name, count: item.count, path: item.path });
}
export function readSector(name) {
  const item = manifest().find(entry => entry.name === name);
  return item ? read(item) : null;
}
export function saveSector(value) {
  const area = canonical(value);
  const items = manifest(true);
  const old = items.find(item => item.name === area.name);
  if (!old && items.length >= LIMIT) throw new Error('24 sectors saved; delete one first');
  let slot = 0;
  while (items.some(item => item.slot === slot)) slot++;
  const next = { name: area.name, count: area.routes.length, slot };
  if (area.path !== undefined) next.path = area.path;
  next.center = area.routes[0].point;
  next.radius = area.routes.reduce((maximum, route) => Math.max(maximum, rangeTo(next.center, route.point).metres), 0);
  if (!Number.isFinite(next.radius)) throw new Error('Invalid sector extent');
  const raw = JSON.stringify(area);
  try {
    writeFileSync({ path: path(slot), data: raw, options: { encoding: 'utf8' } });
    if (readFileSync({ path: path(slot), options: { encoding: 'utf8' } }) !== raw) throw new Error('Sector file write incomplete');
  } catch (error) {
    try { remove(slot); } catch (_) {}
    throw error;
  }
  // Keep both files if manifest storage fails: a write may have succeeded before
  // reporting an error. No indexed file is removed until commit is verified.
  commit(old ? items.map(item => item === old ? next : item) : items.concat([next]));
  if (old) remove(old.slot);
}
export function deleteSector(name) {
  const items = manifest(true);
  const item = items.find(entry => entry.name === name);
  if (!item) return;
  commit(items.filter(entry => entry !== item));
  removeIfPresent(item.slot);
}
function removeIfPresent(slot) {
  try { remove(slot); }
  catch (error) {
    // Firmware may signal absent files with undefined or a read exception.
    // Do not read packs on the normal successful removal path.
    let exists = false;
    try { exists = readFileSync({ path: path(slot), options: { encoding: 'utf8' } }) !== undefined; } catch (_) {}
    if (exists) throw error;
  }
}
export function clearSectors() {
  // Fixed slots recover orphaned writes and a broken or missing manifest.
  commit([]);
  let failure = false;
  for (let slot = 0; slot <= LIMIT; slot++) {
    try { removeIfPresent(slot); } catch (_) { failure = true; }
  }
  if (failure) throw new Error('Some sector files could not be cleared');
}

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
