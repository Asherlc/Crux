import { validFix, maxRoutePitches, rangeTo } from './outdoor.js';
import { usableRoute, countLabel } from './watch-gps.js';

const MAX_BYTES = 22 * 1024;
export const placeKinds = ['Crag', 'Trailhead', 'Parking', 'Water', 'Toilets', 'Camp', 'Hut', 'View', 'Peak', 'Other'];
const OPENBETA = 'https://api.openbeta.io';
const AREA_FIELDS = 'area_name pathTokens metadata {lat lng} climbs { name grades {yds} metadata {lat lng} type {sport trad} pitches { pitchNumber grades {yds french uiaa} } }';
const QUERY = 'query Areas($name: String!, $limit: Int!) { areas(filter:{area_name:{match:$name}},limit:$limit) { ' + AREA_FIELDS + ' } }';
const REGION_QUERY = 'query Region($bbox: [Float]!) { areas: cragsWithin(filter:{bbox:$bbox,zoom:15}) { ' + AREA_FIELDS + ' } }';

function fail(message) { throw new Error(message); }
function record(value) {
  return value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function bytes(text) {
  // UTF-8 byte count without TextEncoder (not available on every Zepp runtime).
  if (!/[^\x00-\x7f]/.test(text)) return text.length;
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
export { bytes };

function label(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail('Invalid area or route label');
  return value.trim();
}
// Shared by line labels and places: UTF-16 length, trimmed, controls rejected before trimming.
function shortName(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) fail('Invalid label');
  const name = value.trim();
  if (!name || name.length > 40) fail('Invalid label');
  return name;
}
function coordinate(value, elevation) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 3 ||
    !validFix({ lon: value[0], lat: value[1] })) fail('Invalid coordinate');
  if (value.length === 3 && value[2] !== null && (!Number.isFinite(value[2]) || value[2] < -500 || value[2] > 9000)) fail('Invalid elevation');
  return elevation ? [value[0], value[1], value.length === 3 ? value[2] : null] : [value[0], value[1]];
}

function fromGeoJSON(value) {
  // 43 keeps the existing route/approach/context allowance; places add up to 24.
  if (!Array.isArray(value.features) || value.features.length > 43 + 24) fail('Invalid GeoJSON features');
  const result = { name: value.name, source: value.source || 'Imported GeoJSON', routes: [], approach: [], lines: [], lineLabels: [], places: [] };
  if (value.osm !== undefined) result.osm = value.osm;
  for (const feature of value.features) {
    if (!record(feature) || feature.type !== 'Feature' || !record(feature.geometry)) fail('Invalid GeoJSON feature');
    const properties = feature.properties || {};
    const geometry = feature.geometry;
    if (geometry.type === 'Point') {
      const point = coordinate(geometry.coordinates, false);
      const located = { lon: point[0], lat: point[1] };
      if (properties.pitches === undefined && placeKinds.includes(properties.kind)) {
        result.places.push({ name: properties.name, kind: properties.kind, point: located });
      } else result.routes.push({ name: properties.name, point: located, pitches: properties.pitches });
    } else if (geometry.type === 'LineString') {
      if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2) fail('Invalid LineString');
      if (properties.kind === 'approach') {
        if (result.approach.length) fail('Only one approach is supported');
        result.approach = geometry.coordinates;
      } else {
        const index = result.lines.length;
        result.lines.push(geometry.coordinates);
        if ((properties.kind === 'Trail' || properties.kind === 'Road') && properties.name !== undefined) {
          result.lineLabels.push({ index, kind: properties.kind, name: properties.name });
        }
      }
    } else fail('Unsupported GeoJSON geometry');
  }
  return result;
}

function safeValue(key, item) {
  if ((typeof item === 'number' && !Number.isFinite(item)) || ['__proto__', 'constructor', 'prototype'].includes(key) ||
    (item && typeof item === 'object' && !Array.isArray(item) && !record(item))) fail('Unsafe area data');
  return item;
}

// Returns a fresh canonical area; invalid/oversized input throws Error.
export function validateArea(value) {
  if (typeof value === 'string') {
    if (bytes(value) > MAX_BYTES) fail('Area exceeds 22 KB');
    // Parsing already gives us fresh plain objects. Check every field in the
    // reviver rather than stringifying and parsing the same data again.
    value = JSON.parse(value, safeValue);
  } else {
    if (!record(value)) fail('Invalid area');
    const json = JSON.stringify(value, safeValue);
    if (bytes(json) > MAX_BYTES) fail('Area exceeds 22 KB');
    value = JSON.parse(json);
  }
  if (!record(value)) fail('Invalid area');
  if (value.type === 'FeatureCollection') value = fromGeoJSON(value);
  const area = { name: label(value.name, 120), source: label(value.source, 500), routes: [], approach: [], lines: [] };
  const routes = value.routes === undefined ? [] : value.routes;
  const approach = value.approach === undefined ? [] : value.approach;
  const lines = value.lines === undefined ? [] : value.lines;
  if (!Array.isArray(routes) || routes.length > 30 || !Array.isArray(approach) || approach.length === 1 || approach.length > 160 ||
    !Array.isArray(lines) || lines.length > 12) fail('Area limits exceeded');
  for (const route of routes) {
    if (!record(route) || !record(route.point) || !usableRoute(route, true)) fail('Invalid route');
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
  if (value.waypoints !== undefined) {
    if (!Array.isArray(value.waypoints) || value.waypoints.length > 24) fail('Choose up to 24 waypoints');
    const waypoints = value.waypoints.map(waypoint => {
      if (!record(waypoint) || Object.keys(waypoint).some(key => !['index', 'name', 'alert'].includes(key)) ||
        !Number.isInteger(waypoint.index) || waypoint.index < 0 || waypoint.index >= area.approach.length ||
        typeof waypoint.name !== 'string' || /[\x00-\x1f\x7f]/.test(waypoint.name) ||
        !waypoint.name.trim() || waypoint.name.trim().length > 40 ||
        (waypoint.alert !== undefined && typeof waypoint.alert !== 'boolean')) fail('Invalid approach waypoint');
      return { index: waypoint.index, name: waypoint.name.trim(), alert: waypoint.alert === true };
    }).sort((a, b) => a.index - b.index);
    if (waypoints.some((waypoint, index) => index > 0 && waypoint.index === waypoints[index - 1].index)) fail('Waypoint indices must be unique');
    if (waypoints.length) area.waypoints = waypoints;
  }
  if (value.lineLabels !== undefined) {
    if (!Array.isArray(value.lineLabels) || value.lineLabels.length > 12) fail('Too many line labels');
    const lineLabels = value.lineLabels.map(entry => {
      if (!record(entry) || Object.keys(entry).some(key => !['index', 'kind', 'name'].includes(key)) ||
        !Number.isInteger(entry.index) || entry.index < 0 || entry.index >= area.lines.length ||
        !['Trail', 'Road'].includes(entry.kind)) fail('Invalid line label');
      return { index: entry.index, kind: entry.kind, name: shortName(entry.name) };
    }).sort((a, b) => a.index - b.index);
    if (lineLabels.some((entry, index) => index > 0 && entry.index === lineLabels[index - 1].index)) fail('Line label indices must be unique');
    if (lineLabels.length) area.lineLabels = lineLabels;
  }
  if (value.places !== undefined) {
    if (!Array.isArray(value.places) || value.places.length > 24) fail('Too many places');
    const places = value.places.map(place => {
      if (!record(place) || Object.keys(place).some(key => !['name', 'kind', 'point'].includes(key)) ||
        !placeKinds.includes(place.kind) || !record(place.point) ||
        Object.keys(place.point).some(key => !['lat', 'lon'].includes(key)) || !validFix(place.point)) fail('Invalid place');
      return { name: shortName(place.name), kind: place.kind, point: { lat: place.point.lat, lon: place.point.lon } };
    });
    if (places.length) area.places = places;
  }
  if (value.osm !== undefined) {
    if (typeof value.osm !== 'boolean') fail('Invalid osm flag');
    if (value.osm) area.osm = true;
  }
  if (!area.routes.length && !area.approach.length) fail('Area needs routes or an approach');
  if (bytes(JSON.stringify(area)) > MAX_BYTES) fail('Area exceeds 22 KB');
  return area;
}

async function request(fetchFn, options) {
  const response = await fetchFn(options);
  const status = response && (response.status !== undefined ? response.status : response.statusCode);
  if (status !== undefined && (!Number.isFinite(status) || status < 200 || status >= 300)) fail('Area download failed HTTP ' + status);
  return parseResponseBody(response.body);
}

function parseResponseBody(body) {
  if (typeof body === 'string') {
    if (bytes(body) > 1024 * 1024) fail('Area response too large. Try a smaller region.');
    return JSON.parse(body);
  }
  if (record(body) || Array.isArray(body)) {
    if (bytes(JSON.stringify(body)) > 1024 * 1024) fail('Area response too large. Try a smaller region.');
  }
  return body;
}

function oversizedNotice(count) {
  return 'Search total ' + countLabel(count, 'climb') + ' over ' + maxRoutePitches + ' pitches omitted.';
}
function openBetaAreas(value, sectorLimit, oversized, radiusM) {
  if (!record(value) || !Array.isArray(value.climbs)) return [];
  const supported = [];
  const scales = ['YDS', 'French', 'UIAA'];
  let omitted = 0;
  for (const climb of value.climbs) {
    if (!record(climb) || !climb.type || !(climb.type.sport || climb.type.trad)) { omitted += 1; continue; }
    if (Array.isArray(climb.pitches) && climb.pitches.length > maxRoutePitches) continue;
    const metadata = climb.metadata || {};
    const fallback = value.metadata || {};
    const located = validFix({ lat: metadata.lat, lon: metadata.lng });
    const point = located ? { lat: metadata.lat, lon: metadata.lng } : { lat: fallback.lat, lon: fallback.lng };
    const sourcePitches = Array.isArray(climb.pitches) && climb.pitches.length ? climb.pitches : null;
    const published = sourcePitches && sourcePitches.some(pitch => record(pitch) && record(pitch.grades) &&
      scales.some(system => pitch.grades[system.toLowerCase()] !== undefined && pitch.grades[system.toLowerCase()] !== null && pitch.grades[system.toLowerCase()] !== ''));
    let pitches = published ? sourcePitches : [{ grades: climb.grades }];
    let selectedRoute;
    if (published && sourcePitches.some(pitch => pitch && Object.prototype.hasOwnProperty.call(pitch, 'pitchNumber'))) {
      let numbered = true;
      for (let i = 0; i < pitches.length; i++) {
        const pitch = pitches[i];
        if (!Object.prototype.hasOwnProperty.call(pitches, i) || !record(pitch)
            || !Object.prototype.hasOwnProperty.call(pitch, 'pitchNumber') || !Number.isInteger(pitch.pitchNumber)) numbered = false;
      }
      if (!numbered) { omitted += 1; continue; }
      pitches = pitches.slice().sort((a, b) => a.pitchNumber - b.pitchNumber);
      if (pitches.some((pitch, index) => pitch.pitchNumber !== index + 1)) { omitted += 1; continue; }
    }
    const routeName = typeof climb.name === 'string' ? climb.name.trim().slice(0, 120) : '';
    const preferred = pitches.length > 1 ? scales : ['YDS'];
    for (const system of preferred) {
      const key = system.toLowerCase();
      const candidate = { name: routeName, point,
        pitches: pitches.map(pitch => ({ discipline: 'rock', system, grade: pitch && pitch.grades && pitch.grades[key] })) };
      if (usableRoute(candidate)) { selectedRoute = candidate; break; }
    }
    if (!selectedRoute) { omitted += 1; continue; }
    supported.push({ route: selectedRoute, fallback: located ? 0 : 1, inferred: published ? 0 : 1 });
  }
  if (!supported.length) return [];
  const regions = Array.isArray(value.pathTokens) ? value.pathTokens.filter(token =>
    typeof token === 'string' && token.trim() && token.trim() !== value.area_name).slice(-2) : [];
  const name = (String(value.area_name || '').trim() + (regions.length ? ' (' + regions.map(region => region.trim()).join(', ') + ')' : '')).slice(0, 120);
  const sector = (entries, sectorName) => ({
    name: sectorName,
    source: 'OpenBeta approximate' + (radiusM ? ' within ' + radiusM + ' m' : '') + '. Area total ' + countLabel(omitted, 'unsupported climb') + ' omitted. ' +
      oversizedNotice(oversized) + ' This sector has ' +
      countLabel(entries.reduce((n, entry) => n + entry.fallback, 0), 'climb') + ' using area coordinates. ' +
      countLabel(entries.reduce((n, entry) => n + entry.inferred, 0), 'climb') +
      (entries.filter(entry => entry.inferred).length === 1 ? ' uses' : ' use') + ' overall route grades with unknown pitch count.',
    routes: entries.map(entry => entry.route), approach: [], lines: []
  });
  const groups = [];
  let entries = [];
  // Reserve the longest possible sector suffix while measuring UTF-8 bytes.
  // Final names are no larger, including when a single-sector name stays intact.
  for (const entry of supported) {
    const next = entries.concat(entry);
    if (next.length > 30 || bytes(JSON.stringify(sector(next, name + ' [24/24]'))) > MAX_BYTES) {
      if (!entries.length) fail('An OpenBeta route exceeds the area size limit');
      groups.push(entries);
      entries = [];
      if (groups.length >= sectorLimit) return null;
    }
    entries.push(entry);
  }
  groups.push(entries);
  if (groups.length > sectorLimit) return null;
  return groups.map((group, index) => {
    const suffix = groups.length > 1 ? ' [' + (index + 1) + '/' + groups.length + ']' : '';
    return validateArea(sector(group, name.slice(0, 120 - suffix.length) + suffix));
  });
}

// input is an explicit HTTPS pack URL or a 3–60 character OpenBeta area name.
// fetchFn is Zepp's fetch({url, method, headers, body}); never sends credentials.
export async function downloadAreas(input, fetchFn, center, radiusM = 250) {
  if (typeof input !== 'string' || typeof fetchFn !== 'function') fail('Supply an area name or HTTPS URL and fetch');
  input = input.trim();
  if (center === undefined && /^https:\/\//i.test(input)) {
    if (!/^https:\/\/[^\s/@?#]+(?:[/?#][^\s]*)?$/i.test(input)) fail('Invalid HTTPS pack URL');
    const body = await request(fetchFn, { url: input, method: 'GET' });
    const pack = Array.isArray(body) ? body : [body];
    if (!pack.length || pack.length > 6) fail('Pack must contain 1–6 areas');
    return pack.map(validateArea);
  }
  if (center !== undefined) {
    const requestOptions = regionRequest(center, radiusM);
    const body = await request(fetchFn, requestOptions);
    return parseOpenBetaAreas(body, center, radiusM);
  }
  const body = await request(fetchFn, areaSearchRequest(input));
  return parseOpenBetaAreas(body, null, 0);
}

export function areaSearchRequest(input) {
  if (typeof input !== 'string' || /^[a-z][a-z0-9+.-]*:/i.test(input.trim()) || input.trim().length < 3 || input.trim().length > 60) {
    fail('Area name must be 3–60 characters');
  }
  return { url: OPENBETA, method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { name: input.trim(), limit: 6 } }) };
}

export function parseAreaSearchResponse(body) {
  return parseOpenBetaAreas(parseResponseBody(body), null, 0);
}

function region(center, radiusM) {
  if (!record(center) || !validFix({ lat: center.lat, lon: center.lon })) fail('Invalid region center');
  if (![250, 1000, 5000].includes(radiusM)) fail('Region radius must be 250, 1000, or 5000 m');
  const dy = radiusM / 6371000 * 180 / Math.PI, dx = dy / Math.max(0.01, Math.cos(center.lat * Math.PI / 180));
  return { center: { lat: center.lat, lon: center.lon }, radiusM,
    bbox: [Math.max(-180, center.lon - dx), Math.max(-90, center.lat - dy),
      Math.min(180, center.lon + dx), Math.min(90, center.lat + dy)] };
}

export function regionRequest(center, radiusM = 250) {
  const bounds = region(center, radiusM);
  const variables = { bbox: bounds.bbox };
  return { url: OPENBETA, method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: REGION_QUERY, variables }) };
}

export function parseRegionResponse(body, center, radiusM = 250) {
  const bounds = region(center, radiusM);
  return parseOpenBetaAreas(parseResponseBody(body), bounds.center, bounds.radiusM);
}

function parseOpenBetaAreas(body, center, radiusM) {
  if (!record(body) || (body.errors && body.errors.length) || !body.data) fail('OpenBeta API error');
  let matched = body.data.areas;
  if (!Array.isArray(matched)) fail('OpenBeta API error');
  if (!center && matched.length > 6) fail('OpenBeta returned more than 6 matched areas');
  if (center) {
    matched = matched.map(area => {
      if (!record(area) || !record(area.metadata) || !validFix({ lat: area.metadata.lat, lon: area.metadata.lng })) return null;
      return { area, distance: rangeTo(center, { lat: area.metadata.lat, lon: area.metadata.lng }) };
    }).filter(item => item && item.distance && item.distance.metres <= radiusM)
      .sort((a, b) => a.distance.metres - b.distance.metres).map(item => item.area);
  }
  const oversized = matched.reduce((count, area) => count +
    (record(area) && Array.isArray(area.climbs) ? area.climbs.filter(climb =>
      record(climb) && Array.isArray(climb.pitches) && climb.pitches.length > maxRoutePitches).length : 0), 0);
  const areas = [];
  for (const area of matched) {
    if (center && areas.length === 24) break;
    const candidate = openBetaAreas(area, 24 - areas.length, oversized, center ? radiusM : 0);
    if (candidate) areas.push(...candidate);
    else if (!center) fail('OpenBeta result exceeds 24 sectors. Use a more specific area name.');
  }
  if (!areas.length) fail((center ? 'No supported crags within ' + radiusM + ' m. ' : 'No supported areas found. ') + oversizedNotice(oversized));
  return areas;
}
