import { validateArea } from '../common/areas.js';

export const areaKey = 'crux.area';
export const requestKey = 'crux.areaRequest';
export const resultsKey = 'crux.areaResults';
export const statusKey = 'crux.areaStatus';
export const inputKey = 'crux.areaInput';
export const pasteKey = 'crux.areaPaste';
export const sectorsKey = 'crux.sectors';
let lastNonce = 0;

function resetAreaView(storage, area = null) {
  const view = JSON.parse(storage.getItem('crux.view') || '{}');
  storage.setItem('crux.view', JSON.stringify({ ...view, areaName: area ? area.name : null,
    areaSource: area ? area.source : null, areaResultsPage: 0, areaRoutePage: 0, areaPitchPage: 0, sectorConfirm: null }));
}

function sector(area) {
  const validated = validateArea(area);
  if (!validated.routes.length) throw new Error('A saved sector needs at least one route');
  return { name: validated.name, source: validated.source, routes: validated.routes, approach: [], lines: [] };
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

export function requestArea(storage, input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('Enter an area name or HTTPS pack URL.');
  const previous = JSON.parse(storage.getItem(requestKey) || 'null');
  const nonce = Math.max(Date.now(), lastNonce + 1, previous ? previous.nonce + 1 : 0);
  lastNonce = nonce;
  storage.setItem(statusKey, 'Loading areas…');
  resetAreaView(storage);
  storage.setItem(requestKey, JSON.stringify({ input: input.trim(), nonce }));
}

export function importArea(storage, json) {
  const area = validateArea(json);
  cancelDownload(storage);
  storage.setItem(resultsKey, JSON.stringify([area]));
  resetAreaView(storage, area);
  storage.setItem(statusKey, 'Pack validated. Select it for the watch.');
}

export function clearAreas(storage) {
  cancelDownload(storage);
  storage.setItem(areaKey, 'null');
  storage.setItem(resultsKey, '[]');
  storage.setItem(inputKey, '');
  storage.setItem(pasteKey, '');
  resetAreaView(storage);
  storage.setItem(statusKey, 'Selected map, results and private inputs cleared. Saved route sectors kept.');
}
