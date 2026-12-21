import { validFix } from './outdoor.js';
import { usableRoute } from './watch-gps.js';
import { catalogueIdentity } from './catalogue-id.js';

export const MAX_BYTES = 22 * 1024;
export const placeKinds = ['Crag', 'Trailhead', 'Parking', 'Water', 'Toilets', 'Camp', 'Hut', 'View', 'Peak', 'Other'];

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
// Optional hierarchical location: root-to-leaf, inclusive. Bounded so the
// serialized path stays small enough for the watch sector index.
export function validatePath(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.length) fail('Invalid area path');
  const result = value.map(component => {
    if (typeof component !== 'string' || /[\x00-\x1f\x7f]/.test(component)) fail('Invalid area path');
    const name = component.trim();
    if (!name || name.length > 120) fail('Invalid area path');
    return name;
  });
  if (JSON.stringify(result).length > 480) fail('Area path exceeds manifest limit');
  return result;
}
function coordinate(value, elevation) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 3 ||
    !validFix({ lon: value[0], lat: value[1] })) fail('Invalid coordinate');
  if (value.length === 3 && value[2] !== null && (!Number.isFinite(value[2]) || value[2] < -500 || value[2] > 9000)) fail('Invalid elevation');
  return elevation ? [value[0], value[1], value.length === 3 ? value[2] : null] : [value[0], value[1]];
}

function withCatalogue(route, value) {
  const catalogue = catalogueIdentity(value);
  if (catalogue) route.catalogue = catalogue;
  return route;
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
      } else result.routes.push(withCatalogue({ name: properties.name, point: located, pitches: properties.pitches }, properties.catalogue));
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
  const areaPath = validatePath(value.path);
  if (areaPath !== undefined) area.path = areaPath;
  const routes = value.routes === undefined ? [] : value.routes;
  const approach = value.approach === undefined ? [] : value.approach;
  const lines = value.lines === undefined ? [] : value.lines;
  if (!Array.isArray(routes) || routes.length > 30 || !Array.isArray(approach) || approach.length === 1 || approach.length > 160 ||
    !Array.isArray(lines) || lines.length > 12) fail('Area limits exceeded');
  for (const route of routes) {
    if (!record(route) || !record(route.point) || !usableRoute(route, true)) fail('Invalid route');
    area.routes.push(withCatalogue({ name: label(route.name, 120), point: { lat: route.point.lat, lon: route.point.lon },
      pitches: route.pitches.map(pitch => ({ discipline: pitch.discipline, system: pitch.system, grade: pitch.grade })) }, route.catalogue));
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
