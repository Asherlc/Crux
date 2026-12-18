import { validateArea } from '../common/areas.js';

export const areaKey = 'crux.area';
export const requestKey = 'crux.areaRequest';
export const resultsKey = 'crux.areaResults';
export const statusKey = 'crux.areaStatus';
export const inputKey = 'crux.areaInput';
export const pasteKey = 'crux.areaPaste';
let lastNonce = 0;

function resetAreaView(storage, area = null) {
  const view = JSON.parse(storage.getItem('crux.view') || '{}');
  storage.setItem('crux.view', JSON.stringify({ ...view, areaName: area ? area.name : null,
    areaSource: area ? area.source : null, areaResultsPage: 0, areaRoutePage: 0, areaPitchPage: 0 }));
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
  storage.setItem(statusKey, 'Stored areas cleared.');
}
