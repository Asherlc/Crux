import { validFix } from '../common/outdoor.js';

const NS = 'http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2';
const MAX_SECONDS = 4294967;
function check(ok, message) { if (!ok) throw new Error(message); }
const children = (node, name) => Array.from(node.children || []).filter(child => child.namespaceURI === NS && child.localName === name);
function one(node, name, required = false) {
  const found = children(node, name);
  check(found.length <= 1 && (!required || found.length === 1), 'Invalid TCX ' + name);
  return found[0];
}
function text(node) {
  check(!node.children.length, 'Invalid nested TCX value');
  return node.textContent.trim();
}
function decimal(value, min, max, integer = false) {
  check(typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value), 'Invalid TCX number');
  const n = Number(value);
  check(Number.isFinite(n) && n >= min && n <= max && (!integer || Number.isInteger(n)), 'TCX number out of range');
  return n;
}
function numeric(node, name, min, max, integer = false, required = false) {
  const child = one(node, name, required);
  return child ? decimal(text(child), min, max, integer) : undefined;
}
function timestamp(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(value || '');
  check(match, 'TCX time needs an explicit timezone and millisecond precision');
  const [, year, month, day, hour, minute, second, , zone] = match;
  const calendar = new Date(Date.UTC(+year, +month - 1, +day));
  check(+year >= 1970 && +month >= 1 && +month <= 12 && +day >= 1 &&
    calendar.getUTCFullYear() === +year && calendar.getUTCMonth() === +month - 1 && calendar.getUTCDate() === +day &&
    +hour < 24 && +minute < 60 && +second < 60, 'Invalid TCX date');
  if (zone !== 'Z') check(+zone.slice(1, 3) <= 14 && +zone.slice(4) < 60 &&
    (+zone.slice(1, 3) !== 14 || +zone.slice(4) === 0), 'Invalid TCX timezone');
  const at = Date.parse(value);
  check(Number.isSafeInteger(at) && at >= 0, 'Invalid TCX timestamp');
  return at;
}
function heart(node, name) {
  const child = one(node, name);
  return child ? numeric(child, 'Value', 1, 254, true, true) : undefined;
}
function decode(activity) {
  const sport = activity.getAttribute('Sport');
  check(['Running', 'Biking', 'Other'].includes(sport), 'Invalid TCX sport');
  const id = one(activity, 'Id');
  if (id) timestamp(text(id));
  const sourceLaps = children(activity, 'Lap');
  check(sourceLaps.length > 0 && sourceLaps.length <= 500, 'TCX needs 1–500 laps');
  const warnings = new Set(['TCX lap ends are estimated from timers, observations and subsequent lap starts']);
  const laps = [], observations = [];
  let previousTime = -1, pendingBreak = false, totalPoints = 0;
  for (const node of sourceLaps) {
    const start = timestamp(node.getAttribute('StartTime'));
    const seconds = numeric(node, 'TotalTimeSeconds', 0, MAX_SECONDS, false, true);
    const active = Math.round(seconds * 1000);
    check(Math.abs(active - seconds * 1000) < 0.000001, 'TCX timer exceeds millisecond precision');
    check(!laps.length || start > laps[laps.length - 1].start, 'TCX laps must be ordered');
    const lap = { start, active, last: start };
    const notes = one(node, 'Notes');
    const note = notes ? text(notes) : '';
    lap.distanceM = numeric(node, 'DistanceMeters', 0, Number.MAX_SAFE_INTEGER);
    lap.calories = numeric(node, 'Calories', 0, 65535, true);
    if (/Distance is unmeasured\. TCX requires DistanceMeters 0\./.test(note)) delete lap.distanceM;
    if (/Calories are unmeasured\. TCX requires Calories 0\./.test(note)) delete lap.calories;
    lap.avgHeartRate = heart(node, 'AverageHeartRateBpm');
    lap.maxHeartRate = heart(node, 'MaximumHeartRateBpm');
    check(lap.avgHeartRate === undefined || lap.maxHeartRate === undefined || lap.avgHeartRate <= lap.maxHeartRate, 'Invalid TCX heart rate summary');
    const intensity = one(node, 'Intensity');
    const category = intensity ? text(intensity) : '';
    check(!category || ['Active', 'Resting'].includes(category), 'Invalid TCX intensity');
    lap.category = category === 'Active' ? 'active' : category === 'Resting' ? 'recovery' : 'unknown';
    for (const track of children(node, 'Track')) {
      pendingBreak = observations.length > 0;
      for (const point of children(track, 'Trackpoint')) {
        check(++totalPoints <= 100000, 'TCX exceeds 100000 trackpoints');
        const hr = heart(point, 'HeartRateBpm') ?? null;
        const altitude = numeric(point, 'AltitudeMeters', -500, 12606.8) ?? null;
        numeric(point, 'DistanceMeters', 0, Number.MAX_SAFE_INTEGER);
        const position = one(point, 'Position');
        let lat = null, lon = null;
        if (position) {
          lat = numeric(position, 'LatitudeDegrees', -90, 90, false, true);
          lon = numeric(position, 'LongitudeDegrees', -180, 180, false, true);
          check(validFix({ lat, lon }), 'Invalid TCX coordinates');
        }
        const time = one(point, 'Time');
        if (!time) {
          warnings.add('Untimed trackpoints omitted and track continuity broken');
          pendingBreak = true;
          continue;
        }
        const at = timestamp(text(time));
        check(at >= start && at > previousTime, 'TCX observations must have unique increasing times within laps');
        previousTime = at;
        lap.last = at;
        observations.push({ at, values: [hr, altitude, lat, lon], gap: pendingBreak });
        pendingBreak = false;
      }
    }
    laps.push(lap);
  }
  const startedAt = laps[0].start;
  let active = 0;
  laps.forEach((lap, index) => {
    const next = laps[index + 1];
    lap.end = Math.max(lap.start + lap.active, lap.last, next ? next.start : 0);
    check(!next || lap.end <= next.start, 'TCX laps overlap');
    active += lap.active;
  });
  const finishedAt = laps[laps.length - 1].end, wall = finishedAt - startedAt;
  check(active > 0 && active <= wall && wall <= MAX_SECONDS * 1000, 'TCX active or wall duration out of range');
  const pausedMs = wall - active;
  const trace = [];
  for (const point of observations) {
    if (point.gap && trace.length) {
      const previous = trace[trace.length - 1][0], next = (point.at - startedAt) / 1000;
      const middle = previous + (next - previous) / 2;
      check(middle > previous && middle < next, 'TCX segment gap cannot be represented');
      trace.push([middle, null, null, null, null]);
    }
    trace.push([(point.at - startedAt) / 1000, ...point.values]);
    check(trace.length <= 100000, 'TCX exceeds 100000 trace rows including gaps');
  }
  const result = { format: 'TCX', sport, startedAt, finishedAt, pausedMs, trace, laps: [], warnings: [] };
  if (pausedMs) warnings.add('Timer time is shorter than elapsed time and pause locations are unknown');
  else result.laps = laps.filter(lap => lap.end > lap.start).map(lap => {
    const row = { startedAt: lap.start, finishedAt: lap.end, category: lap.category };
    for (const key of ['avgHeartRate', 'maxHeartRate']) if (lap[key] !== undefined) row[key] = lap[key];
    return row;
  });
  for (const key of ['distanceM', 'calories']) {
    if (laps.every(lap => lap[key] !== undefined)) {
      const sum = laps.reduce((sum, lap) => sum + lap[key], 0);
      check(Number.isSafeInteger(Math.ceil(sum)), 'TCX summary exceeds numeric bounds');
      result[key] = sum;
    }
  }
  if (laps.length === 1 && laps[0].avgHeartRate !== undefined) result.avgHeartRate = laps[0].avgHeartRate;
  else if (laps.some(lap => lap.avgHeartRate !== undefined)) warnings.add('Multi-lap average heart rate omitted without sample weighting');
  if (laps.every(lap => lap.maxHeartRate !== undefined)) result.maxHeartRate = Math.max(...laps.map(lap => lap.maxHeartRate));
  result.warnings = [...warnings];
  return result;
}

export function readTcx(xmlText) {
  check(typeof xmlText === 'string' && xmlText.length <= 16 * 1024 * 1024 &&
    new TextEncoder().encode(xmlText).byteLength <= 16 * 1024 * 1024, 'TCX exceeds 16 MiB or is not text');
  check(!/<!\s*(?:DOCTYPE|ENTITY)/i.test(xmlText) && !/&(?!(?:amp|lt|gt|quot|apos);|#(?:[0-9]+|x[0-9a-fA-F]+);)/.test(xmlText), 'TCX DTD and custom entities are not allowed');
  check(typeof globalThis.DOMParser === 'function', 'TCX requires a browser DOMParser');
  const doc = new globalThis.DOMParser().parseFromString(xmlText, 'application/xml');
  check(doc && !doc.doctype && !doc.getElementsByTagNameNS('*', 'parsererror').length, 'Malformed TCX XML');
  const root = doc.documentElement;
  check(root && root.namespaceURI === NS && root.localName === 'TrainingCenterDatabase', 'Expected Garmin TCX v2');
  const activities = one(root, 'Activities', true);
  const rows = children(activities, 'Activity');
  check(rows.length > 0 && rows.length <= 100, 'TCX needs 1–100 activities');
  return rows.map(decode);
}
