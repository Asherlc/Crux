import { validateArea } from '../common/areas.js';
import { validFix, rangeTo } from '../common/outdoor.js';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { clipPolyline } from 'lineclip';
import simplify from 'simplify-js';

const ROOT = 'https://tiles.versatiles.org/tiles/osm-vector';
const MAX_TILE_BYTES = 1024 * 1024;
const MAX_FEATURES = 30000;
const MAX_POINTS = 200000;
const trails = ['path', 'footway', 'steps', 'track', 'bridleway', 'pedestrian', 'cycleway', 'hiking'];
const roads = ['road', 'major_road', 'minor_road', 'highway', 'service', 'residential', 'living_street', 'unclassified', 'tertiary', 'secondary', 'primary', 'motorway', 'trunk'];
const amenities = { parking: 'Parking', parking_space: 'Parking', parking_entrance: 'Parking', drinking_water: 'Water', water_point: 'Water', toilets: 'Toilets', shelter: 'Other' };
const tourism = { camp_site: 'Camp', camping: 'Camp', caravan_site: 'Camp', viewpoint: 'View', alpine_hut: 'Hut', wilderness_hut: 'Hut', hut: 'Hut' };
const generic = { Crag: 'Crag', Trailhead: 'Trailhead', Parking: 'Parking', Water: 'Water', Toilets: 'Toilets', Camp: 'Campsite', Hut: 'Hut', View: 'Viewpoint', Peak: 'Peak', Other: 'Shelter' };
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
function check(ok, text) { if (!ok) throw new Error(text); }
function nameOf(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return null;
  const name = value.trim();
  return name.length <= 40 ? name : null;
}
function expandedBounds(bounds) {
  check(bounds && ['west', 'east', 'south', 'north'].every(key => Number.isFinite(bounds[key])), 'Invalid landmark bounds');
  const { west, east, south, north } = bounds;
  check(west >= -180 && east <= 180 && west < east && east - west <= 180 && south >= -85 && north <= 85 && south < north, 'Split date-line or invalid landmark bounds');
  check(east - west <= 2 && north - south <= 2, 'Landmark bounds too large');
  const lon = (east + west) / 2, lat = (north + south) / 2;
  const dx = Math.max((east - west) / 2, 400 / (111320 * Math.cos(lat * Math.PI / 180)));
  const dy = Math.max((north - south) / 2, 400 / 111320);
  const box = { west: lon - dx, east: lon + dx, south: lat - dy, north: lat + dy };
  check(box.west > -180 && box.east < 180 && box.south >= -85 && box.north <= 85, 'Landmark padding crosses the date line or polar limit');
  return box;
}
const inside = (point, box) => point[0] >= box.west && point[0] <= box.east && point[1] >= box.south && point[1] <= box.north;
const coordinate = point => Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;
const pointKey = point => point.map(value => Math.round(value * 1e7) / 1e7).join(',');
const edgeKey = (a, b) => [pointKey(a), pointKey(b)].sort().join('|');
function lineKey(points) {
  const forward = points.map(pointKey).join('|'), backward = points.slice().reverse().map(pointKey).join('|');
  return forward < backward ? forward : backward;
}
function placeKey(place) { return JSON.stringify([place.kind, place.name, pointKey([place.point.lon, place.point.lat])]); }
function placeKind(layer, props) {
  if (layer === 'mountain_peaks') return ['peak', 'volcano', 'summit'].includes(props.kind) ? 'Peak' : null;
  if (props.highway === 'trailhead' || props.information === 'trailhead') return 'Trailhead';
  if (props.climbing === 'crag' || props.natural === 'crag' || props.sport === 'climbing' && ['rock', 'cliff'].includes(props.natural)) return 'Crag';
  if (own(amenities, props.amenity)) return amenities[props.amenity];
  if (own(tourism, props.tourism)) return tourism[props.tourism];
  if (props.natural === 'spring') return 'Water';
  return null;
}
function distanceTo(points, anchors) {
  // Find the nearest recorded vertex pair cheaply, then use the shared metric.
  let nearest = null, square = Infinity;
  const cos = Math.cos(anchors[0].lat * Math.PI / 180);
  for (const point of points) for (const anchor of anchors) {
    const value = ((point[0] - anchor.lon) * cos) ** 2 + (point[1] - anchor.lat) ** 2;
    if (value < square) { square = value; nearest = { point, anchor }; }
  }
  const range = rangeTo({ lon: nearest.point[0], lat: nearest.point[1] }, nearest.anchor);
  return range ? range.metres : Infinity;
}
function newRuns(points, edges) {
  const runs = [];
  let run = [];
  for (let i = 1; i < points.length; i++) {
    if (pointKey(points[i - 1]) === pointKey(points[i])) continue;
    if (edges.has(edgeKey(points[i - 1], points[i]))) {
      if (run.length) runs.push(run);
      run = [];
    } else {
      if (!run.length) run.push(points[i - 1]);
      run.push(points[i]);
    }
  }
  if (run.length) runs.push(run);
  return runs;
}

// Features are decoded GeoJSON geometries plus their Shortbread layer/properties.
// Pure merger also permits fixture tests without network or a custom tile codec.
export function mergeLandmarks(area, bounds, features) {
  const base = validateArea(area);
  const box = expandedBounds(bounds);
  const anchors = [...base.routes.map(route => route.point), ...base.approach.map(point => ({ lon: point[0], lat: point[1] }))];
  check(anchors.some(point => inside([point.lon, point.lat], box)), 'Landmark bounds do not contain the approach or routes');
  check(Array.isArray(features) && features.length <= MAX_FEATURES, 'Too many landmark features');
  const lines = [], places = [];
  let omitted = 0, pointCount = 0;
  for (const feature of features) {
    if (!feature || typeof feature !== 'object') { omitted++; continue; }
    const props = feature.properties || {}, geometry = feature.geometry;
    if (!geometry) { omitted++; continue; }
    const name = nameOf(props.name);
    if (['street_labels', 'streets'].includes(feature.layer)) {
      const rawKind = typeof props.kind === 'string' ? props.kind.replace(/_link$/, '') : '';
      const kind = trails.includes(rawKind) ? 'Trail' : roads.includes(rawKind) ? 'Road' : null;
      if (!kind || feature.layer === 'streets' && kind !== 'Trail') continue;
      if (name === null || feature.layer === 'street_labels' && !name) { omitted++; continue; }
      const parts = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : null;
      if (!Array.isArray(parts)) { omitted++; continue; }
      for (const part of parts) {
        check(Array.isArray(part), 'Invalid landmark line');
        pointCount += part.length;
        check(pointCount <= MAX_POINTS, 'Landmark geometry exceeds point limit');
        if (part.length < 2 || !part.every(coordinate) || part.some((point, index) => index && Math.abs(point[0] - part[index - 1][0]) > 180)) { omitted++; continue; }
        for (const points of clipPolyline(part, [box.west, box.south, box.east, box.north])) {
          if (points.length >= 2) lines.push({ points, name, kind, distance: distanceTo(points, anchors) });
        }
      }
    } else if (['pois', 'mountain_peaks'].includes(feature.layer)) {
      const kind = placeKind(feature.layer, props);
      if (!kind) continue;
      if (name === null || geometry.type !== 'Point' || !coordinate(geometry.coordinates) || !inside(geometry.coordinates, box) ||
          !validFix({ lon: geometry.coordinates[0], lat: geometry.coordinates[1] })) { omitted++; continue; }
      const [lon, lat] = geometry.coordinates;
      const place = { name: name || (props.natural === 'spring' ? 'Spring' : generic[kind]), kind, point: { lat, lon } };
      places.push({ place, name, distance: distanceTo([[lon, lat]], anchors) });
    }
  }
  const rank = (a, b) => Number(Boolean(b.name)) - Number(Boolean(a.name)) || a.distance - b.distance;
  lines.sort(rank); places.sort(rank);
  let result = base, linesAdded = 0, placesAdded = 0;
  let unnamed = base.osm ? base.lines.length - (base.lineLabels || []).length : 0;
  const seenLines = new Set(base.lines.map(lineKey)), seenCandidates = new Set();
  const seenPlaces = new Set((base.places || []).map(placeKey));
  const edges = new Set();
  for (const line of base.lines) for (let i = 1; i < line.length; i++) edges.add(edgeKey(line[i - 1], line[i]));
  const addPlace = item => {
    const key = placeKey(item.place);
    if (seenPlaces.has(key)) return;
    seenPlaces.add(key);
    if ((result.places || []).length >= 24) { omitted++; return; }
    try {
      result = validateArea({ ...result, osm: true, places: [...(result.places || []), item.place] });
      placesAdded++;
    } catch (_) { omitted++; }
  };
  const addLine = item => {
    const key = lineKey(item.points);
    if (seenCandidates.has(key) || seenLines.has(key)) return;
    seenCandidates.add(key);
    const runs = newRuns(item.points, edges);
    for (const points of runs) {
      if (result.lines.length >= 12 || !item.name && unnamed >= 3) { omitted++; continue; }
      const remaining = 320 - result.lines.reduce((total, line) => total + line.length, 0);
      if (remaining < 2) { omitted++; continue; }
      let added = false;
      for (const tolerance of [0.00001, 0.00003, 0.0001]) {
        const simple = simplify(points.map(point => ({ x: point[0], y: point[1] })), tolerance, true).map(point => [point.x, point.y]);
        if (simple.length < 2 || simple.length > remaining) continue;
        if (seenLines.has(lineKey(simple))) { added = true; break; }
        const labels = result.lineLabels || [];
        try {
          result = validateArea({ ...result, osm: true, lines: [...result.lines, simple],
            ...(item.name ? { lineLabels: [...labels, { index: result.lines.length, kind: item.kind, name: item.name }] } : {}) });
          seenLines.add(lineKey(simple));
          linesAdded++;
          if (!item.name) unnamed++;
          added = true;
          break;
        } catch (_) { /* Retry with a smaller simplified shape, never trim existing content. */ }
      }
      if (!added) omitted++;
      else for (let i = 1; i < points.length; i++) edges.add(edgeKey(points[i - 1], points[i]));
    }
  };
  // Rank globally before sharing the remaining point/byte budget between types.
  for (let index = 0; index < Math.max(lines.length, places.length); index++) {
    if (places[index]) addPlace(places[index]);
    if (lines[index]) addLine(lines[index]);
  }
  return { area: linesAdded || placesAdded ? result : typeof area === 'object' ? area : base, linesAdded, placesAdded, omitted };
}

async function tileBytes(response) {
  const length = Number(response.headers?.get('content-length'));
  check(!length || length <= MAX_TILE_BYTES, 'Landmark tile exceeds 1 MiB');
  const type = response.headers?.get('content-type');
  check(!type || /^(application\/(vnd\.mapbox-vector-tile|x-protobuf|protobuf|octet-stream))(;|$)/i.test(type), 'Landmark service did not return a vector tile');
  if (!response.body?.getReader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    check(bytes.length > 0 && bytes.length <= MAX_TILE_BYTES, 'Invalid or oversized landmark tile');
    return bytes;
  }
  const reader = response.body.getReader(), chunks = [];
  let count = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > MAX_TILE_BYTES) { await reader.cancel(); throw new Error('Landmark tile exceeds 1 MiB'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  check(count > 0, 'Blank landmark tile');
  const bytes = new Uint8Array(count);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

export async function downloadLandmarks(area, bounds, fetchFn = globalThis.fetch, planTiles) {
  validateArea(area);
  check(typeof fetchFn === 'function' && typeof planTiles === 'function', 'Landmark fetch and planTiles are required');
  const box = expandedBounds(bounds), plan = planTiles(box);
  check(plan && plan.z === 14 && Array.isArray(plan.tiles) && plan.tiles.length > 0 && plan.tiles.length <= 9, 'Landmarks require zoom 14 and at most 9 tiles. Choose a smaller area');
  const ids = new Set();
  for (const tile of plan.tiles) {
    check(tile && tile.z === 14 && Number.isInteger(tile.x) && tile.x >= 0 && tile.x < 16384 && Number.isInteger(tile.y) && tile.y >= 0 && tile.y < 16384, 'Invalid landmark tile coordinates');
    const id = tile.x + '/' + tile.y;
    check(!ids.has(id), 'Duplicate landmark tile in plan'); ids.add(id);
  }
  const features = [];
  for (const tile of plan.tiles) {
    const response = await fetchFn(`${ROOT}/14/${tile.x}/${tile.y}`, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
    check(response && response.ok, 'Landmark tile request failed' + (response?.status ? ' (' + response.status + ')' : ''));
    let vector;
    try {
      vector = new VectorTile(new PbfReader(await tileBytes(response)));
      check(Object.values(vector.layers).some(layer => layer.length > 0), 'Blank vector tile');
      for (const name of ['street_labels', 'streets', 'pois', 'mountain_peaks']) {
        const layer = vector.layers[name];
        if (!layer) continue;
        check(features.length + layer.length <= MAX_FEATURES, 'Too many landmark features');
        for (let index = 0; index < layer.length; index++) {
          const feature = layer.feature(index);
          features.push({ layer: name, properties: feature.properties, geometry: feature.toGeoJSON(tile.x, tile.y, 14).geometry });
        }
      }
    } catch (error) { throw new Error('Landmark tile unavailable or invalid. ' + error.message); }
  }
  return mergeLandmarks(area, box, features);
}
