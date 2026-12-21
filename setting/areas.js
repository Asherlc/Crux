import { validateArea } from '../common/areas.js';
import { validFix } from '../common/outdoor.js';

export const areaKey = 'crux.area';
export const requestKey = 'crux.areaRequest';
export const resultsKey = 'crux.areaResults';
export const statusKey = 'crux.areaStatus';
export const inputKey = 'crux.areaInput';
export const pasteKey = 'crux.areaPaste';
export const sectorsKey = 'crux.sectors';
export const destinationKey = 'crux.destination';
export const regionDownloadedAtKey = 'crux.areaRegionDownloadedAt';
export const nearbyQueryKey = 'crux.nearbyQuery';
export const nearbyResultKey = 'crux.nearbyResult';
export const coursesKey = 'crux.courses';
let lastNonce = 0;

function resetAreaView(storage, area = null) {
  const view = JSON.parse(storage.getItem('crux.view') || '{}');
  storage.setItem('crux.view', JSON.stringify({ ...view, areaName: area ? area.name : null,
    areaSource: area ? area.source : null, areaResultsPage: 0, areaRoutePage: 0, areaPitchPage: 0, sectorConfirm: null }));
}

function sector(area) {
  const validated = validateArea(area);
  if (!validated.routes.length) throw new Error('A saved sector needs at least one route');
  const result = { name: validated.name, source: validated.source, routes: validated.routes, approach: [], lines: [] };
  if (validated.path !== undefined) result.path = validated.path;
  return result;
}

export function readSectors(storage) {
  const saved = JSON.parse(storage.getItem(sectorsKey) || '[]');
  if (!Array.isArray(saved) || saved.length > 24) throw new Error('Invalid sector library');
  const names = new Set();
  return saved.map(value => {
    const area = sector(value);
    if (names.has(area.name)) throw new Error('Duplicate sector names in library');
    names.add(area.name);
    return area;
  });
}

export function readSector(storage, name) {
  if (typeof name !== 'string' || !name.trim()) throw new Error('Supply a sector name');
  return readSectors(storage).find(area => area.name === name.trim()) || null;
}

export function saveSectors(storage, areas, replace = false) {
  if (!Array.isArray(areas) || areas.length < 1 || areas.length > 24) throw new Error('Choose 1–24 route sectors');
  const incoming = areas.map(sector);
  const names = new Set(incoming.map(area => area.name));
  if (names.size !== incoming.length) throw new Error('Results have ambiguous duplicate sector names. Save separately after review.');
  if (replace && incoming.length !== 1) throw new Error('Confirm replacement of one sector at a time');
  const saved = readSectors(storage);
  if (!replace && saved.some(area => names.has(area.name))) throw new Error('A sector name already exists. Review and confirm its replacement individually.');
  const next = saved.filter(area => !names.has(area.name)).concat(incoming);
  if (next.length > 24) throw new Error('Sector library holds up to 24 names. Remove a sector first.');
  storage.setItem(sectorsKey, JSON.stringify(next));
}

export function removeSector(storage, name) {
  if (typeof name !== 'string') throw new Error('Supply a sector name');
  storage.setItem(sectorsKey, JSON.stringify(readSectors(storage).filter(area => area.name !== name)));
}

export function clearSectors(storage) { storage.setItem(sectorsKey, '[]'); }

function course(value) {
  const area = validateArea(value);
  if (area.approach.length < 2) throw new Error('A course needs at least two approach points');
  return area;
}

export function readCourses(storage) {
  const saved = JSON.parse(storage.getItem(coursesKey) || '[]');
  if (!Array.isArray(saved) || saved.length > 12) throw new Error('Invalid course library');
  const names = new Set();
  return saved.map(value => {
    const area = course(value);
    if (names.has(area.name)) throw new Error('Duplicate course names in library');
    names.add(area.name); return area;
  });
}

export function saveCourse(storage, value, replace = false) {
  const area = course(value);
  const saved = readCourses(storage);
  if (!replace && saved.some(item => item.name === area.name)) throw new Error('Course name exists. Confirm replacement first.');
  const next = saved.filter(item => item.name !== area.name).concat(area);
  if (next.length > 12) throw new Error('Course library holds up to 12 names. Remove a course first.');
  storage.setItem(coursesKey, JSON.stringify(next));
}

export function removeCourse(storage, name) {
  storage.setItem(coursesKey, JSON.stringify(readCourses(storage).filter(area => area.name !== name)));
}

export function clearCourses(storage) { storage.setItem(coursesKey, '[]'); }

export function editWaypoint(storage, expectedArea, previousIndex, waypoint) {
  if (storage.getItem(areaKey) !== expectedArea) throw new Error('Selected map changed. Reopen the waypoint editor.');
  const area = readArea(storage);
  if (!area || area.approach.length < 2) throw new Error('Select a map with an approach first.');
  const waypoints = (area.waypoints || []).filter(item => item.index !== previousIndex);
  if (waypoint) {
    if (waypoints.some(item => item.index === waypoint.index)) throw new Error('That approach point already has a waypoint.');
    waypoints.push(waypoint);
  }
  selectArea(storage, { ...area, waypoints: waypoints.sort((a, b) => a.index - b.index) });
}

export function readArea(storage) {
  const value = JSON.parse(storage.getItem(areaKey) || 'null');
  return value === null ? null : validateArea(value);
}

export function selectArea(storage, area) {
  const validated = validateArea(area);
  storage.setItem(areaKey, JSON.stringify(validated));
  resetAreaView(storage, validated);
}

export function cancelDownload(storage) {
  storage.setItem(requestKey, 'null');
  storage.setItem(statusKey, '');
}

export function requestArea(storage, input, center, radiusM, nearby) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('Enter an area name or HTTPS pack URL.');
  if (center !== undefined && (!center || !validFix({ lat: center.lat, lon: center.lon }))) throw new Error('Invalid region center.');
  if (radiusM !== undefined && (!center || ![250, 1000, 5000].includes(radiusM))) throw new Error('Invalid region radius.');
  const previous = JSON.parse(storage.getItem(requestKey) || 'null');
  const nonce = Math.max(Date.now(), lastNonce + 1, previous ? previous.nonce + 1 : 0);
  lastNonce = nonce;
  storage.setItem(statusKey, 'Loading areas…');
  resetAreaView(storage);
  storage.setItem(requestKey, JSON.stringify({ input: input.trim(), nonce, ...(center ? { center: { lat: center.lat, lon: center.lon } } : {}), ...(radiusM ? { radiusM } : {}), ...(nearby ? { nearby } : {}) }));
}

function normalizeDestination(value) {
  if (!value || typeof value !== 'object' || typeof value.name !== 'string' || !value.name.trim() || value.name.trim().length > 120 || !Number.isSafeInteger(value.revision) || value.revision < 1 ||
      typeof value.downloadedAt !== 'number' || !Number.isFinite(value.downloadedAt) ||
      ![250, 1000, 5000].includes(value.radiusM) || !value.point || !validFix(value.point) || typeof value.autoRefresh !== 'boolean' || !Array.isArray(value.sectors)) throw new Error('Invalid destination');
  if (!value.sectors.length || value.sectors.length > 24) throw new Error('Invalid destination sectors');
  const areas = value.sectors.map(sector);
  if (new Set(areas.map(area => area.name)).size !== areas.length) throw new Error('Invalid destination sectors');
  return { name: value.name, point: { lat: value.point.lat, lon: value.point.lon }, radiusM: value.radiusM,
    downloadedAt: value.downloadedAt, autoRefresh: value.autoRefresh, revision: value.revision, sectors: areas };
}

export function readDestination(storage) {
  const raw = storage.getItem(destinationKey);
  return raw ? normalizeDestination(JSON.parse(raw)) : null;
}

export function writeDestination(storage, value) {
  const normalized = normalizeDestination(value);
  const raw = JSON.stringify(normalized);
  storage.setItem(destinationKey, raw);
  if (storage.getItem(destinationKey) !== raw) throw new Error('Destination write could not be verified');
  lastNonce = Math.max(lastNonce, normalized.revision);
  return normalized;
}

export function saveDestination(storage, name, point, radiusM, areas, downloadedAt, expectedRevision) {
  const previous = readDestination(storage);
  if ((previous?.revision || null) !== (expectedRevision || null)) throw new Error('Destination changed. Review it before saving.');
  const revision = Math.max(Date.now(), lastNonce + 1, (previous?.revision || 0) + 1);
  lastNonce = revision;
  return writeDestination(storage, { name, point, radiusM, downloadedAt, autoRefresh: false, revision, sectors: areas });
}

export function removeDestination(storage, expectedRevision) {
  const saved = readDestination(storage);
  if (!saved || saved.revision !== expectedRevision) throw new Error('Destination changed. Review it before removing.');
  storage.setItem(destinationKey, '');
}
export function setDestinationAutoRefresh(storage, enabled, expectedRevision, expectedRaw) {
  const value = readDestination(storage);
  if (!value || value.revision !== expectedRevision || storage.getItem(destinationKey) !== expectedRaw || typeof enabled !== 'boolean') throw new Error('Destination changed. Review it before changing Auto refresh.');
  value.autoRefresh = enabled;
  value.revision = Math.max(Date.now(), lastNonce + 1, value.revision + 1);
  writeDestination(storage, value);
}

export function importArea(storage, json) {
  const area = validateArea(json);
  cancelDownload(storage);
  storage.setItem(resultsKey, JSON.stringify([area]));
  resetAreaView(storage, area);
  storage.setItem(statusKey, 'Pack validated. Select it for the watch.');
}

export function clearAreas(storage) {
  storage.setItem('crux.areaCoordinates', '');
  cancelDownload(storage);
  storage.setItem(nearbyQueryKey, '');
  storage.setItem(nearbyResultKey, '');
  storage.setItem(areaKey, 'null');
  storage.setItem(resultsKey, '[]');
  storage.setItem(inputKey, '');
  storage.setItem(pasteKey, '');
  storage.setItem(destinationKey, '');
  storage.setItem(regionDownloadedAtKey, '');
  resetAreaView(storage);
  storage.setItem(statusKey, 'Selected map, results and private inputs cleared. Saved route sectors and courses kept.');
}
