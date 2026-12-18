import { validFix } from './outdoor.js';

export const pinKinds = ['Pin', 'Water', 'Camp', 'Crag', 'Hazard', 'View'];

function exact(value, keys, label) {
  if (!value || typeof value !== 'object' ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) throw new Error(label + ' must be a plain object');
  const names = Object.keys(value);
  if (names.length !== keys.length || names.some(key => !keys.includes(key))) throw new Error(label + ' has invalid fields');
}
function stamp(value) { return Number.isSafeInteger(value) && value >= 0; }
function frameTime(startedAt, at) {
  if (!stamp(startedAt) || !stamp(at) || startedAt > at) throw new Error('Invalid live map timestamps');
}
function point(value) {
  exact(value, ['lat', 'lon'], 'Map point');
  if (!validFix(value)) throw new Error('Invalid map coordinates');
  return { lat: value.lat, lon: value.lon };
}
function text(value, min, max, label) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) throw new Error(label + ' must be printable text');
  const clean = value.trim();
  if (clean.length < min || clean.length > max) throw new Error(label + ' must be ' + min + '–' + max + ' characters');
  return clean;
}

export function validatePinDetails(value) {
  exact(value, ['kind', 'name', 'note'], 'Pin details');
  if (!pinKinds.includes(value.kind)) throw new Error('Invalid pin kind');
  return { kind: value.kind, name: text(value.name, 1, 24, 'Pin name'), note: text(value.note, 0, 100, 'Pin note') };
}

export function validateLiveMap(map, startedAt, at) {
  frameTime(startedAt, at);
  exact(map, ['fix', 'fixAt', 'start', 'pins'], 'Live map');
  let fix = null;
  if (map.fix === null) {
    if (map.fixAt !== null) throw new Error('Missing map fix requires a null fix time');
  } else {
    fix = point(map.fix);
    // A Signals fix may precede session start, but must still be fresh now.
    if (!stamp(map.fixAt) || map.fixAt > at || at - map.fixAt > 15000) throw new Error('Map fix must be within the last 15 seconds');
  }
  const start = map.start === null ? null : point(map.start);
  if (!Array.isArray(map.pins) || map.pins.length > 12) throw new Error('Live map allows up to 12 pins');
  const pins = [];
  const ids = new Set();
  for (const pin of map.pins) {
    if (pin && Object.keys(pin).length === 2) pins.push(point(pin));
    else {
      const key = Object.prototype.hasOwnProperty.call(pin, 'id') ? 'id' : 'at';
      exact(pin, ['lat', 'lon', key, 'kind', 'name', 'note'], 'Map pin');
      if (!validFix(pin)) throw new Error('Invalid pin coordinates');
      if (!stamp(pin[key]) || pin[key] < startedAt || pin[key] > at || (key === 'id' && ids.has(pin.id))) throw new Error('Pin timestamp must be within the live session and request id unique');
      if (key === 'id') ids.add(pin.id);
      const details = validatePinDetails({ kind: pin.kind, name: pin.name, note: pin.note });
      pins.push({ lat: pin.lat, lon: pin.lon, [key]: pin[key], ...details });
    }
  }
  return { fix, fixAt: map.fixAt, start, pins };
}

// Caller also checks mode, foreground state, GPS and both Live opt-ins. Request
// carries no coordinates. Save the point belonging to the matching sent frame.
export function validatePinRequest(request, startedAt, at) {
  frameTime(startedAt, at);
  exact(request, ['startedAt', 'id', 'kind', 'name', 'note'], 'Pin request');
  if (request.startedAt !== startedAt) throw new Error('Pin request belongs to another session');
  if (!stamp(request.id) || request.id < startedAt || request.id > at || at - request.id > 6000) throw new Error('Pin request must match a frame within the last 6 seconds');
  const details = validatePinDetails({ kind: request.kind, name: request.name, note: request.note });
  return { startedAt, id: request.id, ...details };
}
