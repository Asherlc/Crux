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

function courseNumber(value, label, min = -Infinity, max = Infinity) {
  if (!Number.isFinite(value) || value < min || value > max) throw new Error('Invalid course ' + label);
  return value;
}
function courseBoolean(value, label) {
  if (typeof value !== 'boolean') throw new Error('Invalid course ' + label);
  return value;
}
function course(value) {
  exact(value, ['direction', 'limited', 'path', 'target', 'more', 'offTrackMetres', 'remaining', 'progress', 'arrived', 'waypoint', 'hill'], 'Live course');
  if (!['forward', 'reverse', 'return'].includes(value.direction)) throw new Error('Invalid course direction');
  const limited = courseBoolean(value.limited, 'limited');
  if (limited && value.direction !== 'return') throw new Error('Only a return course can be limited');
  const more = courseBoolean(value.more, 'more'), arrived = courseBoolean(value.arrived, 'arrived');
  if (!Array.isArray(value.path) || value.path.length < 1 || value.path.length > 40) throw new Error('Course path needs 1–40 points');
  const path = [];
  for (let i = 0; i < value.path.length; i++) {
    const pair = value.path[i];
    if (!Object.prototype.hasOwnProperty.call(value.path, i) || !Array.isArray(pair) || pair.length !== 2
        || Object.keys(pair).length !== 2 || !Object.prototype.hasOwnProperty.call(pair, 0)
        || !Object.prototype.hasOwnProperty.call(pair, 1) || !validFix({ lon: pair[0], lat: pair[1] })) throw new Error('Invalid course coordinates');
    path.push([pair[0], pair[1]]);
  }
  if ((value.target !== 0 && value.target !== 1) || value.target >= path.length) throw new Error('Invalid course target');
  const offTrackMetres = courseNumber(value.offTrackMetres, 'off-track distance', 0);
  let remaining = null, progress = null, waypoint = null, hill = null;
  if (offTrackMetres > 20) {
    if (value.remaining !== null || value.progress !== null || value.waypoint !== null || value.hill !== null || arrived) throw new Error('Off-course guidance must be unavailable');
  } else {
    remaining = courseNumber(value.remaining, 'remaining distance', 0);
    progress = courseNumber(value.progress, 'progress', 0, 1);
    if (arrived && progress !== 1) throw new Error('Course arrival requires completed progress');
    if (value.waypoint !== null) {
      if (value.direction === 'return') throw new Error('Return courses cannot include a waypoint');
      const w = value.waypoint;
      exact(w, ['name', 'metres', 'ascent', 'at'], 'Course waypoint');
      const metres = courseNumber(w.metres, 'waypoint distance', 0), at = courseBoolean(w.at, 'waypoint arrival');
      if (at && metres !== 0) throw new Error('Waypoint arrival requires zero distance');
      waypoint = { name: text(w.name, 1, 40, 'Waypoint name'), metres,
        ascent: w.ascent === null ? null : courseNumber(w.ascent, 'waypoint ascent', 0), at };
    }
    if (value.hill !== null) {
      const h = value.hill;
      exact(h, ['number', 'grade', 'average', 'remaining', 'change', 'percent'], 'Course hill');
      if (!Number.isInteger(h.number) || h.number < 1 || h.number > 240) throw new Error('Invalid course hill number');
      const average = courseNumber(h.average, 'hill average'), change = courseNumber(h.change, 'hill change');
      if (average === 0 || (change !== 0 && Math.sign(change) !== Math.sign(average))) throw new Error('Invalid course hill direction');
      hill = { number: h.number, grade: courseNumber(h.grade, 'hill grade'), average,
        remaining: courseNumber(h.remaining, 'hill remaining distance', 0), change,
        percent: courseNumber(h.percent, 'hill progress', 0, 100) };
    }
  }
  return { direction: value.direction, limited, path, target: value.target, more, offTrackMetres,
    remaining, progress, arrived, waypoint, hill };
}

export function validateLiveMap(map, startedAt, at) {
  frameTime(startedAt, at);
  const hasCourse = map != null && Object.prototype.hasOwnProperty.call(map, 'course');
  exact(map, ['fix', 'fixAt', 'start', 'pins', ...(hasCourse ? ['course'] : [])], 'Live map');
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
  const result = { fix, fixAt: map.fixAt, start, pins };
  if (hasCourse) {
    if (!fix || at - map.fixAt > 5000) throw new Error('Live course requires a fix within the last 5 seconds');
    result.course = course(map.course);
  }
  return result;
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
