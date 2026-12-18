import { validFix } from './outdoor.js';
import { usableRoute } from './watch-gps.js';
import { grades } from './grades.js';

const MAX_BYTES = 22 * 1024;
const OPENBETA = 'https://api.openbeta.io';
const QUERY = 'query Areas($name: String!, $limit: Int!) { areas(filter:{area_name:{match:$name}},limit:$limit) { area_name pathTokens metadata {lat lng} climbs { name grades {yds} metadata {lat lng} type {sport trad} pitches { grades {yds} } } } }';

function fail(message) { throw new Error(message); }
function record(value) {
  return value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function bytes(text) {
  // UTF-8 byte count without TextEncoder (not available on every Zepp runtime).
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 128) count += 1;
    else if (c < 2048) count += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length &&
      text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff) { count += 4; i += 1; }
    else count += 3;
  }
  return count;
}

function label(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail('Invalid area or route label');
  return value.trim();
}
function coordinate(value, elevation) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 3 ||
    !validFix({ lon: value[0], lat: value[1] })) fail('Invalid coordinate');
  if (value.length === 3 && value[2] !== null && (!Number.isFinite(value[2]) || value[2] < -500 || value[2] > 9000)) fail('Invalid elevation');
  return elevation ? [value[0], value[1], value.length === 3 ? value[2] : null] : [value[0], value[1]];
}

function fromGeoJSON(value) {
  if (!Array.isArray(value.features) || value.features.length > 43) fail('Invalid GeoJSON features');
  const result = { name: value.name, source: value.source || 'Imported GeoJSON', routes: [], approach: [], lines: [] };
  for (const feature of value.features) {
    if (!record(feature) || feature.type !== 'Feature' || !record(feature.geometry)) fail('Invalid GeoJSON feature');
    const properties = feature.properties || {};
    const geometry = feature.geometry;
    if (geometry.type === 'Point') {
      const point = coordinate(geometry.coordinates, false);
      result.routes.push({ name: properties.name, point: { lon: point[0], lat: point[1] }, pitches: properties.pitches });
    } else if (geometry.type === 'LineString') {
      if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2) fail('Invalid LineString');
      if (properties.kind === 'approach') {
        if (result.approach.length) fail('Only one approach is supported');
        result.approach = geometry.coordinates;
      } else result.lines.push(geometry.coordinates);
    } else fail('Unsupported GeoJSON geometry');
  }
  return result;
}

// Returns a fresh canonical area; invalid/oversized input throws Error.
export function validateArea(value) {
  if (typeof value === 'string') {
    if (bytes(value) > MAX_BYTES) fail('Area exceeds 22 KB');
    value = JSON.parse(value);
  }
  if (!record(value) || Object.keys(value).some(key => ['__proto__', 'constructor', 'prototype'].includes(key))) fail('Invalid area');
  const json = JSON.stringify(value, (key, item) => {
    if ((typeof item === 'number' && !Number.isFinite(item)) || ['__proto__', 'constructor', 'prototype'].includes(key) ||
      (item && typeof item === 'object' && !Array.isArray(item) && !record(item))) fail('Unsafe area data');
    return item;
  });
  if (bytes(json) > MAX_BYTES) fail('Area exceeds 22 KB');
  // Parse plain JSON and project only supported fields into fresh objects.
  value = JSON.parse(json);
  if (value.type === 'FeatureCollection') value = fromGeoJSON(value);
  const area = { name: label(value.name, 120), source: label(value.source, 500), routes: [], approach: [], lines: [] };
  const routes = value.routes === undefined ? [] : value.routes;
  const approach = value.approach === undefined ? [] : value.approach;
  const lines = value.lines === undefined ? [] : value.lines;
  if (!Array.isArray(routes) || routes.length > 30 || !Array.isArray(approach) || approach.length === 1 || approach.length > 160 ||
    !Array.isArray(lines) || lines.length > 12) fail('Area limits exceeded');
  for (const route of routes) {
    if (!record(route) || !record(route.point) || !usableRoute(route)) fail('Invalid route');
    area.routes.push({ name: label(route.name, 120), point: { lat: route.point.lat, lon: route.point.lon },
      pitches: route.pitches.map(pitch => ({ discipline: pitch.discipline, system: pitch.system, grade: pitch.grade })) });
  }
  area.approach = approach.map(point => coordinate(point, true));
  let total = 0;
  area.lines = lines.map(line => {
    if (!Array.isArray(line) || line.length < 2) fail('Invalid context line');
    total += line.length;
    if (total > 320) fail('Too many context points');
    return line.map(point => coordinate(point, false));
  });
  if (value.contours !== undefined) {
    if (!Array.isArray(value.contours) || value.contours.length > 40) fail('Too many contours');
    let contourPoints = 0;
    area.contours = value.contours.map(contour => {
      if (!record(contour) || !Number.isFinite(contour.elevation) || contour.elevation < -500 || contour.elevation > 9000 ||
        !Array.isArray(contour.points) || contour.points.length < 2) fail('Invalid contour');
      contourPoints += contour.points.length;
      if (contourPoints > 560) fail('Too many contour points');
      return { elevation: contour.elevation, points: contour.points.map(point => {
        if (!Array.isArray(point) || point.length !== 2) fail('Invalid contour coordinate');
        return coordinate(point, false);
      }) };
    });
  }
  if (!area.routes.length && !area.approach.length) fail('Area needs routes or an approach');
  if (bytes(JSON.stringify(area)) > MAX_BYTES) fail('Area exceeds 22 KB');
  return area;
}

async function request(fetchFn, options) {
  const response = await fetchFn(options);
  const status = response && (response.status !== undefined ? response.status : response.statusCode);
  if (status !== undefined && (!Number.isFinite(status) || status < 200 || status >= 300)) fail('Area download failed HTTP ' + status);
  const body = response.body;
  if (typeof body === 'string') {
    if (bytes(body) > 1024 * 1024) fail('Area response too large');
    return JSON.parse(body);
  }
  return body;
}

function openBetaArea(value) {
  if (!record(value) || !Array.isArray(value.climbs)) return null;
  const routes = [];
  const counts = [];
  let omitted = 0;
  let truncated = 0;
  let inferred = 0;
  for (const climb of value.climbs) {
    if (!record(climb) || !climb.type || !(climb.type.sport || climb.type.trad)) { omitted += 1; continue; }
    const metadata = climb.metadata || {};
    const fallback = value.metadata || {};
    const point = validFix({ lat: metadata.lat, lon: metadata.lng }) ? { lat: metadata.lat, lon: metadata.lng } : { lat: fallback.lat, lon: fallback.lng };
    const knownPitches = Array.isArray(climb.pitches) && climb.pitches.length &&
      climb.pitches.some(pitch => pitch && pitch.grades && pitch.grades.yds);
    const pitches = knownPitches ? climb.pitches : [{ grades: climb.grades }];
    const route = { name: typeof climb.name === 'string' ? climb.name.trim().slice(0, 120) : '', point,
      pitches: pitches.slice(0, 24).map(pitch => ({ discipline: 'rock', system: 'YDS', grade: pitch && pitch.grades && pitch.grades.yds })) };
    if (!route.pitches.every(p => grades.YDS.includes(p.grade)) || !usableRoute(route)) { omitted += 1; continue; }
    if (routes.length === 30) { omitted += 1; continue; }
    if (pitches.length > 24) truncated += pitches.length - 24;
    if (!knownPitches) inferred += 1;
    routes.push(route);
    counts.push({ inferred: knownPitches ? 0 : 1, truncated: Math.max(0, pitches.length - 24) });
  }
  if (!routes.length) return null;
  const regions = Array.isArray(value.pathTokens) ? value.pathTokens.filter(token =>
    typeof token === 'string' && token.trim() && token.trim() !== value.area_name).slice(-2) : [];
  const name = (String(value.area_name || '').trim() + (regions.length ? ' (' + regions.map(region => region.trim()).join(', ') + ')' : '')).slice(0, 120);
  while (routes.length) {
    const source = 'OpenBeta approximate. Locations may use area coordinates. ' + omitted +
      ' climbs omitted. ' + truncated + ' pitches truncated. ' + inferred +
      ' climbs use overall route grades with unknown pitch count.';
    try { return validateArea({ name, source, routes, approach: [], lines: [] }); }
    catch (error) {
      if (error.message !== 'Area exceeds 22 KB') throw error;
      routes.pop();
      const removed = counts.pop();
      inferred -= removed.inferred;
      truncated -= removed.truncated;
      omitted += 1;
    }
  }
  return null;
}

// input is an explicit HTTPS pack URL or a 3–60 character OpenBeta area name.
// fetchFn is Zepp's fetch({url, method, headers, body}); never sends credentials.
export async function downloadAreas(input, fetchFn) {
  if (typeof input !== 'string' || typeof fetchFn !== 'function') fail('Supply an area name or HTTPS URL and fetch');
  input = input.trim();
  if (/^https:\/\//i.test(input)) {
    if (!/^https:\/\/[^\s/@?#]+(?:[/?#][^\s]*)?$/i.test(input)) fail('Invalid HTTPS pack URL');
    const body = await request(fetchFn, { url: input, method: 'GET' });
    const pack = Array.isArray(body) ? body : [body];
    if (!pack.length || pack.length > 6) fail('Pack must contain 1–6 areas');
    return pack.map(validateArea);
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(input) || input.length < 3 || input.length > 60) fail('Area name must be 3–60 characters (or use HTTPS)');
  const body = await request(fetchFn, { url: OPENBETA, method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { name: input, limit: 6 } }) });
  if (!record(body) || (body.errors && body.errors.length) || !body.data || !Array.isArray(body.data.areas)) fail('OpenBeta API error');
  const areas = body.data.areas.slice(0, 6).map(openBetaArea).filter(Boolean);
  if (!areas.length) fail('No supported areas found');
  return areas;
}
