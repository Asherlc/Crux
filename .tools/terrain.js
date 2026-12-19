import { downloadLandmarks as loadLandmarks } from './landmarks.js';
import { contours as contourGenerator } from 'd3-contour';
import simplify from 'simplify-js';
import { validateArea } from '../common/areas.js';
import { countLabel } from '../common/watch-gps.js';
import { rangeTo } from '../common/outdoor.js';
import { courseHills } from '../common/hills.js';
import { coursePoints } from './course-points.js';
import { smoothElevations } from './course-elevation.js';

const TILE_ROOT = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const credit = 'Mapzen terrain via AWS. Elevation contours simplified.';
const elevationOK = value => Number.isFinite(value) && value >= -500 && value <= 9000;

export function checkPoint(point) {
  if (!Array.isArray(point) || point.length < 2 || point.length > 3 ||
    !Number.isFinite(point[0]) || !Number.isFinite(point[1]) || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 85 ||
    (point[0] === 0 && point[1] === 0) || (point.length === 3 && point[2] !== null && !elevationOK(point[2]))) {
    throw new Error('Invalid coordinate or elevation. Terrain supports latitudes within 85 degrees.');
  }
  return point;
}

function reducedApproach(points, limit, keep = []) {
  if (!Array.isArray(points) || points.length < 2 || points.length > 100000 || !Number.isInteger(limit) || limit < 2 || limit > 160) throw new Error('Invalid approach size');
  points.forEach(checkPoint);
  const fixed = [...new Set([0, ...keep, points.length - 1])].sort((a,b) => a-b);
  if (fixed.length > limit || fixed.some(i => !Number.isInteger(i) || i < 0 || i >= points.length)) throw new Error('Too many required approach vertices');
  return coursePoints(points, limit, fixed).map(index => ({ point: points[index], index }));
}

export function simplifyApproach(points, limit = 160) {
  return reducedApproach(points, limit).map(({ point }) => [point[0], point[1], point[2] ?? null]);
}

const nameLimit = 128;
function stopName(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return null;
  const name = value.trim();
  return name.length > 0 && name.length <= 40 ? name : null;
}

export function parseGPX(text, Parser = globalThis.DOMParser) {
  if (typeof text !== 'string' || text.length > 10 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('Invalid or oversized GPX');
  if (!Parser) throw new Error('GPX parsing requires a browser DOMParser');
  const doc = new Parser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length || doc.documentElement?.localName !== 'gpx') throw new Error('Invalid GPX XML');
  const elements = (root, name) => Array.from(root.getElementsByTagNameNS('*', name));
  const child = (root, name) => elements(root, name).find(node => !node.parentNode || node.parentNode === root);
  const segments = [...elements(doc, 'trkseg'), ...elements(doc, 'rte')];
  if (!segments.length || segments.length > 100) throw new Error('GPX needs a track segment or route');
  const saved = []; let malformed = 0; let excess = 0;
  for (const node of elements(doc, 'wpt')) {
    const title = child(node, 'name');
    if (!title) { malformed += 1; continue; }
    if (saved.length >= nameLimit) { excess += 1; continue; }
    const name = stopName(title.textContent);
    try {
      const lon = node.getAttribute('lon'), lat = node.getAttribute('lat');
      if (!name || !lon?.trim() || !lat?.trim()) throw new Error('Malformed waypoint');
      saved.push({ name, point: checkPoint([Number(lon), Number(lat)]) });
    } catch (_) { malformed += 1; }
  }
  let total = 0;
  const result = segments.map((segment, index) => {
    const nodes = elements(segment, segment.localName === 'rte' ? 'rtept' : 'trkpt');
    total += nodes.length;
    if (nodes.length < 2 || total > 100000) throw new Error('GPX needs 2 to 100000 total path points');
    const names = []; let badNames = 0; let extraNames = 0; let named = 0;
    const points = nodes.map((node, vertex) => {
      const title = child(node, 'name');
      if (title) {
        named += 1;
        const name = stopName(title.textContent);
        if (!name) badNames += 1;
        else if (names.length >= nameLimit) extraNames += 1;
        else names.push({ name, index: vertex });
      }
      const lon = node.getAttribute('lon'); const lat = node.getAttribute('lat');
      const ele = child(node, 'ele');
      if (!lon?.trim() || !lat?.trim() || (ele && !ele.textContent.trim())) throw new Error('Missing GPX coordinate or elevation');
      return checkPoint([Number(lon), Number(lat), ele ? Number(ele.textContent.trim()) : null]);
    });
    return { name: 'Segment ' + (index + 1) + ' · ' + points.length + ' points', points, names, saved,
      omitted: { malformed: malformed + badNames, excess: excess + extraNames, far: 0, duplicate: 0, other: 0 }, named };
  });
  const named = result.reduce((n, segment) => n + segment.named, 0);
  result.forEach(segment => { segment.omitted.other = named - segment.named; });
  return result;
}

const elevationOptions = { smooth: 'Smooth small reversals', original: 'Original heights', none: 'Ignore heights' };
function elevationPoints(points, option) {
  if (!Object.prototype.hasOwnProperty.call(elevationOptions, option)) throw new Error('Choose a valid course elevation option.');
  if (!Array.isArray(points) || points.length === 1 || points.length > 100000) throw new Error('Invalid approach size');
  points.forEach(checkPoint);
  return option === 'smooth' && points.length ? smoothElevations(points) :
    points.map(point => [point[0], point[1], option === 'none' ? null : point[2] ?? null]);
}
function elevationNotice(source, prepared, option, label) {
  if (!source.length) return '';
  const totals = points => {
    const values = courseHills(points);
    return values.gain === null ? 'unavailable' : `↑${Math.round(values.gain * 10) / 10} m ↓${Math.round(values.loss * 10) / 10} m${values.complete ? '' : ' (partial)'}`;
  };
  return `${label} · ${source.length} → ${prepared.length} points · Source ${totals(source)} · Prepared ${totals(prepared)} · ${elevationOptions[option]} applied.`;
}

export function prepareGPX(segment, elevation = 'smooth') {
  const points = elevationPoints(segment.points, elevation);
  const omitted = { ...segment.omitted };
  const selected = new Map();
  const add = (index, name) => {
    if (selected.has(index)) omitted.duplicate += 1;
    else if (selected.size >= 24) omitted.excess += 1;
    else selected.set(index, name);
  };
  segment.names.forEach(stop => add(stop.index, stop.name));
  for (const stop of segment.saved) {
    let nearest = -1, metres = 30;
    segment.points.forEach((point, index) => {
      const distance = rangeTo({ lat: point[1], lon: point[0] }, { lat: stop.point[1], lon: stop.point[0] });
      if (distance && distance.metres <= 30 && (nearest < 0 || distance.metres < metres)) { nearest = index; metres = distance.metres; }
    });
    if (nearest < 0) omitted.far += 1;
    else add(nearest, stop.name);
  }
  const reduced = reducedApproach(points, 160, [...selected.keys()]);
  const waypoints = [];
  reduced.forEach((vertex, index) => { if (selected.has(vertex.index)) waypoints.push({ index, name: selected.get(vertex.index), alert: false }); });
  const approach = reduced.map(({ point }) => [point[0], point[1], point[2] ?? null]);
  return { approach, waypoints, omitted, notice: elevationNotice(segment.points, approach, elevation, 'GPX') };
}

function importNotice(omitted, included) {
  const reasons = Object.entries(omitted).filter(([,value]) => value > 0).map(([name,value]) => value + ' ' +
    ({ malformed: 'malformed or unnamed', excess: 'over the name limit', far: 'farther than 30 m', duplicate: 'duplicate vertex', other: 'on other segments' }[name]));
  if (!reasons.length) return included ? 'All ' + countLabel(included, 'named stop') + ' included.' : 'No named GPX stops found.';
  return countLabel(included, 'named stop') + ' included. ' + reasons.join(' · ') + ' omitted.';
}

export function areaBounds(area) {
  const points = [...area.approach, ...area.routes.map(route => [route.point.lon, route.point.lat]), ...area.lines.flat(), ...(area.places || []).map(place => [place.point.lon, place.point.lat])];
  if (!points.length) throw new Error('Add an approach or routes first');
  points.forEach(checkPoint);
  const xs = points.map(p => p[0]); const ys = points.map(p => p[1]);
  const west = Math.min(...xs); const east = Math.max(...xs); const south = Math.min(...ys); const north = Math.max(...ys);
  if (east - west > 180) throw new Error('Split areas crossing the date line before importing');
  const dx = Math.max(0.001, (east - west) * 0.15); const dy = Math.max(0.001, (north - south) * 0.15);
  return { west: Math.max(-180, west - dx), east: Math.min(180, east + dx), south: Math.max(-85, south - dy), north: Math.min(85, north + dy) };
}

function tilePoint(lon, lat, z) {
  const n = 2 ** z; const rad = lat * Math.PI / 180;
  return [(lon + 180) / 360 * n, (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n];
}
function lonLat(x, y, z) {
  const n = 2 ** z;
  return [x / n * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI];
}

export function planTiles(bounds) {
  if (!bounds || !['west', 'east', 'south', 'north'].every(k => Number.isFinite(bounds[k])) ||
    bounds.west < -180 || bounds.east > 180 || bounds.south < -85 || bounds.north > 85 ||
    bounds.west >= bounds.east || bounds.south >= bounds.north) throw new Error('Invalid terrain bounds');
  for (let z = 14; z >= 0; z -= 1) {
    const nw = tilePoint(bounds.west, bounds.north, z); const se = tilePoint(bounds.east, bounds.south, z);
    const x0 = Math.floor(nw[0]); const y0 = Math.floor(nw[1]);
    const x1 = Math.min(2 ** z - 1, Math.floor(se[0])); const y1 = Math.min(2 ** z - 1, Math.floor(se[1]));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 9) continue;
    const tiles = [];
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) tiles.push({ x, y, z, url: `${TILE_ROOT}/${z}/${x}/${y}.png` });
    return { z, x0, y0, columns: x1 - x0 + 1, rows: y1 - y0 + 1, tiles };
  }
  throw new Error('Terrain bounds too large');
}

export function decodeTerrarium(rgba) {
  if (!rgba || rgba.length % 4) throw new Error('Invalid terrain pixels');
  const values = new Float32Array(rgba.length / 4);
  for (let i = 0; i < values.length; i += 1) {
    if (rgba[i * 4 + 3] !== 255) throw new Error('Terrain has missing elevation pixels');
    values[i] = rgba[i * 4] * 256 + rgba[i * 4 + 1] + rgba[i * 4 + 2] / 256 - 32768;
  }
  return values;
}

// Discard d3's artificial closure along the raster border and keep only interior runs.
export function deriveContours(values, width, height, project, interval = 20) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || width * height > 600000 || values.length !== width * height ||
    !Number.isFinite(interval) || interval < 5 || interval > 1000) throw new Error('Invalid contour grid');
  let min = Infinity; let max = -Infinity;
  for (const value of values) {
    if (!Number.isFinite(value) || value < -12000 || value > 9000) throw new Error('Invalid terrain elevation');
    min = Math.min(min, value); max = Math.max(max, value);
  }
  const step = Math.max(interval, Math.ceil((max - min) / 40 / interval) * interval);
  const thresholds = [];
  for (let v = Math.ceil(Math.max(-500, min) / step) * step; v <= max; v += step) thresholds.push(v);
  const result = [];
  for (const geometry of contourGenerator().size([width, height]).thresholds(thresholds)(values)) {
    for (const polygon of geometry.coordinates) for (const ring of polygon) {
      let run = [];
      const flush = () => {
        if (run.length >= 2) {
          const projected = run.map(p => ({ x: p[0], y: p[1] }));
          let tolerance = 0.8;
          let reduced = simplify(projected, tolerance, true);
          while (reduced.length > 80) { tolerance *= 2; reduced = simplify(projected, tolerance, true); }
          const points = reduced.map(p => project(p.x, p.y).map(v => Math.round(v * 1e6) / 1e6));
          if (points.length >= 2) result.push({ elevation: geometry.value, points });
        }
        run = [];
      };
      for (const p of ring) {
        if (p[0] <= 0.5 || p[0] >= width - 0.5 || p[1] <= 0.5 || p[1] >= height - 0.5) flush();
        else run.push(p);
      }
      flush();
    }
  }
  return { contours: result, interval: step };
}

// Crop in native tile pixels before downsampling so relief outside the area cannot
// determine thresholds or consume the contour budget. Keep one pixel of context.
export function cropTerrain(mosaic, width, height, plan, bounds) {
  if (mosaic.length !== width * height || width < 3 || height < 3) throw new Error('Invalid terrain mosaic');
  const nw = tilePoint(bounds.west, bounds.north, plan.z);
  const se = tilePoint(bounds.east, bounds.south, plan.z);
  const x0 = Math.max(0, Math.min(width - 3, Math.floor((nw[0] - plan.x0) * 256) - 1));
  const y0 = Math.max(0, Math.min(height - 3, Math.floor((nw[1] - plan.y0) * 256) - 1));
  const x1 = Math.min(width - 1, Math.max(x0 + 2, Math.ceil((se[0] - plan.x0) * 256) + 1));
  const y1 = Math.min(height - 1, Math.max(y0 + 2, Math.ceil((se[1] - plan.y0) * 256) + 1));
  const w = Math.min(192, x1 - x0 + 1); const h = Math.min(192, y1 - y0 + 1);
  const dx = (x1 - x0) / (w - 1); const dy = (y1 - y0) / (h - 1);
  const values = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    values[y * w + x] = mosaic[Math.round(y0 + y * dy) * width + Math.round(x0 + x * dx)];
  }
  // d3 locates each value at grid coordinates i + 0.5, j + 0.5.
  const project = (x, y) => lonLat(plan.x0 + (x0 + 0.5 + (x - 0.5) * dx) / 256,
    plan.y0 + (y0 + 0.5 + (y - 0.5) * dy) / 256, plan.z);
  return { values, width: w, height: h, project };
}

// Prefer nearby lines within each elevation band, then alternate bands so a
// tight budget still shows relief across the local elevation range.
export function prioritizeContours(contours, area) {
  if (!contours.length) return [];
  const anchors = [...area.approach, ...area.routes.map(route => [route.point.lon, route.point.lat])];
  const cos = Math.cos(anchors[0][1] * Math.PI / 180);
  const distance = contour => {
    let best = Infinity;
    for (const anchor of anchors) for (let i = 1; i < contour.points.length; i += 1) {
      const a = contour.points[i - 1]; const b = contour.points[i];
      const dx = (b[0] - a[0]) * cos; const dy = b[1] - a[1];
      const x = (anchor[0] - a[0]) * cos; const y = anchor[1] - a[1];
      const t = dx || dy ? Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy))) : 0;
      best = Math.min(best, (x - t * dx) ** 2 + (y - t * dy) ** 2);
    }
    return best;
  };
  let min = Infinity; let max = -Infinity;
  contours.forEach(c => { min = Math.min(min, c.elevation); max = Math.max(max, c.elevation); });
  const bands = Array.from({ length: 8 }, () => []);
  contours.forEach(contour => {
    const band = Math.min(7, Math.floor((contour.elevation - min) / Math.max(1, max - min) * 8));
    bands[band].push({ contour, distance: distance(contour) });
  });
  const groups = bands.filter(band => band.length);
  groups.forEach(band => band.sort((a, b) => a.distance - b.distance));
  groups.sort((a, b) => a[0].distance - b[0].distance);
  const result = [];
  for (let index = 0; groups.some(band => index < band.length); index += 1) {
    groups.forEach(band => { if (band[index]) result.push(band[index].contour); });
  }
  return result;
}

export function addTerrain(area, generated, sample) {
  const base = validateArea(area);
  const approach = base.approach.map(p => {
    if (p[2] !== null) return p.slice();
    const height = sample(p[0], p[1]);
    return [p[0], p[1], elevationOK(height) ? Math.round(height * 10) / 10 : null];
  });
  const contours = [];
  let total = 0; let omitted = 0;
  for (const contour of prioritizeContours(generated.contours, base)) {
    if (contours.length === 40 || total + contour.points.length > 560) { omitted += 1; continue; }
    total += contour.points.length; contours.push(contour);
  }
  while (true) {
    const source = base.source + '. ' + credit + ' Contour interval ' + generated.interval + ' m. ' + countLabel(omitted, 'contour line') + ' omitted to fit limits.';
    if (source.length > 500) throw new Error('Existing source text leaves insufficient room for terrain attribution. Shorten the source explicitly before adding terrain.');
    try { return { area: validateArea({ ...base, source, approach, contours }), omitted }; }
    catch (error) {
      if (error.message !== 'Area exceeds 22 KB' || !contours.length) throw error;
      contours.pop(); omitted += 1;
    }
  }
}

export async function downloadTerrain(area, interval, fetchFn = globalThis.fetch) {
  const bounds = areaBounds(area);
  const plan = planTiles(bounds);
  const width = plan.columns * 256; const height = plan.rows * 256;
  const mosaic = new Float32Array(width * height);
  for (const tile of plan.tiles) {
    const response = await fetchFn(tile.url, { method: 'GET', mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('Terrain download failed HTTP ' + response.status);
    const bitmap = await createImageBitmap(await response.blob());
    try {
      if (bitmap.width !== 256 || bitmap.height !== 256) throw new Error('Unexpected terrain tile size');
      const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 256;
      const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.drawImage(bitmap, 0, 0);
      const values = decodeTerrarium(ctx.getImageData(0, 0, 256, 256).data);
      for (let y = 0; y < 256; y += 1) mosaic.set(values.subarray(y * 256, (y + 1) * 256), ((tile.y - plan.y0) * 256 + y) * width + (tile.x - plan.x0) * 256);
    } finally { bitmap.close(); }
  }
  const sample = (lon, lat) => {
    const p = tilePoint(lon, lat, plan.z);
    const x = Math.floor((p[0] - plan.x0) * 256); const y = Math.floor((p[1] - plan.y0) * 256);
    return x >= 0 && y >= 0 && x < width && y < height ? mosaic[y * width + x] : null;
  };
  const grid = cropTerrain(mosaic, width, height, plan, bounds);
  const generated = deriveContours(grid.values, grid.width, grid.height, grid.project, interval);
  return { ...addTerrain(area, generated, sample), tiles: plan.tiles.length };
}

export function editWaypoint(area, index, name, alert = false) {
  const base = validateArea(area);
  if (!Number.isInteger(index) || index < 0 || index >= base.approach.length) throw new Error('Choose an approach point first');
  if (name !== null && (!stopName(name) || typeof alert !== 'boolean')) throw new Error('Stop name needs 1–40 printable characters');
  const waypoints = (base.waypoints || []).filter(stop => stop.index !== index);
  if (name !== null) waypoints.push({ index, name: stopName(name), alert });
  waypoints.sort((a,b) => a.index-b.index);
  const result = validateArea({ ...base, waypoints });
  return result;
}

function approachDistances(area, rounded = true) {
  let distance = 0;
  return area.approach.map((point, i) => {
    if (i) distance += rangeTo({ lat: point[1], lon: point[0] }, { lat: area.approach[i-1][1], lon: area.approach[i-1][0] }).metres;
    return rounded ? Math.round(distance) : distance;
  });
}

function draw(area, selected = 0, hill = null) {
  const canvas = document.querySelector('#preview'); const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = '12px system-ui'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  const bounds = areaBounds(area);
  const minX = bounds.west; const minY = bounds.south; const maxX = bounds.east; const maxY = bounds.north;
  const cos = Math.cos((minY + maxY) / 2 * Math.PI / 180);
  const scale = Math.min((canvas.width - 70) / Math.max(0.0001, (maxX - minX) * cos), (canvas.height - 70) / Math.max(0.0001, maxY - minY));
  const offsetX = (canvas.width - (maxX - minX) * cos * scale) / 2;
  const offsetY = (canvas.height - (maxY - minY) * scale) / 2;
  const xy = p => [offsetX + (p[0] - minX) * cos * scale, canvas.height - offsetY - (p[1] - minY) * scale];
  const displayWidth = Math.max(1, canvas.getBoundingClientRect().width);
  const labelScale = canvas.width / displayWidth;
  const labelLimit = Math.max(4, Math.min(24, Math.floor(displayWidth / 36)));
  const labelSize = 11.5 * labelScale, padding = 3 * labelScale, gap = 7 * labelScale;
  const labels = [], routeLabels = [], boxes = [];
  const reserve = (point, radius) => { const [x,y] = xy(point); boxes.push({ x:x-radius, y:y-radius, w:radius*2, h:radius*2 }); };
  (area.places || []).forEach(place => reserve([place.point.lon,place.point.lat], 4 * labelScale));
  area.routes.forEach(route => reserve([route.point.lon,route.point.lat], 8));
  (area.waypoints || []).forEach(stop => reserve(area.approach[stop.index], 15));
  if (area.approach[selected]) reserve(area.approach[selected], 19);
  const line = (points, color, width) => { ctx.beginPath(); points.map(xy).forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); };
  (area.contours || []).forEach(c => line(c.points, '#a58c67', 1));
  area.lines.forEach((points, index) => {
    const label = area.lineLabels?.find(item => item.index === index);
    line(points, label?.kind === 'Road' ? '#e1b87e' : label ? '#89b8ff' : '#61717a', 2);
    if (label) labels.push({ point: points[Math.floor(points.length / 2)], text: 'L' + (index + 1), color: label.kind === 'Road' ? '#e1b87e' : '#89b8ff' });
  });
  line(area.approach, '#35d3b1', 3);
  if (hill) {
    const points = area.approach.slice(hill.from, hill.to + 1);
    line(points, '#ecf4ef', 10);
    line(points, hillColor(hill), 6);
  }
  (area.places || []).forEach((place, index) => {
    const [x, y] = xy([place.point.lon, place.point.lat]); ctx.fillStyle = '#d8a6ed';
    ctx.beginPath(); ctx.arc(x, y, Math.max(4, 3 * labelScale), 0, Math.PI * 2); ctx.fill();
    labels.push({ point: [place.point.lon, place.point.lat], text: 'P' + (index + 1), color: '#d8a6ed' });
  });
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  area.routes.forEach((route, index) => {
    const point = [route.point.lon, route.point.lat], [x,y] = xy(point);
    ctx.fillStyle = '#ffb166'; ctx.beginPath(); ctx.arc(x,y,5,0,Math.PI*2); ctx.fill();
    routeLabels.push({point, text: 'R' + (index + 1) + ' ' + route.name, color: '#ffb166', route: true});
  });
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = 'bold 14px system-ui';
  (area.waypoints || []).forEach((stop, index) => {
    const [x,y] = xy(area.approach[stop.index]);
    ctx.fillStyle = stop.alert ? '#ffd166' : '#c7a5ff'; ctx.beginPath(); ctx.arc(x,y,12,0,Math.PI*2); ctx.fill();
    ctx.fillStyle = '#101b20'; ctx.fillText(String(index+1),x,y);
  });
  if (area.approach[selected]) {
    const [x,y] = xy(area.approach[selected]); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x,y,17,0,Math.PI*2); ctx.stroke();
  }
  ctx.font = '600 ' + labelSize + 'px system-ui'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  const lines = labels.filter(label => label.text.startsWith('L')), places = labels.filter(label => label.text.startsWith('P'));
  const ordered = routeLabels.slice();
  for (let index = 0; index < Math.max(lines.length, places.length); index++) {
    if (lines[index]) ordered.push(lines[index]);
    if (places[index]) ordered.push(places[index]);
  }
  let placed = 0;
  for (const label of ordered) {
    if (placed >= labelLimit) break;
    let shown = label.text;
    if (label.route) {
      const letters = Array.from(shown), maxWidth = Math.min(canvas.width * 0.42, 140 * labelScale);
      while (letters.length > 1 && ctx.measureText(shown).width > maxWidth) { letters.pop(); shown = letters.join('') + '…'; }
    }
    const [x,y] = xy(label.point), w = ctx.measureText(shown).width + padding * 2, h = labelSize + padding * 2;
    const offsets = [[gap,-h-gap],[gap,gap],[-w-gap,-h-gap],[-w-gap,gap],[-w/2,-h-gap],[-w/2,gap],[gap*2,-h/2],[-w-gap*2,-h/2]];
    const position = offsets.map(([dx,dy]) => ({x:x+dx,y:y+dy,w,h})).find(box =>
      box.x >= padding && box.y >= padding && box.x+w <= canvas.width-padding && box.y+h <= canvas.height-padding &&
      !boxes.some(other => box.x < other.x+other.w+padding && box.x+w+padding > other.x && box.y < other.y+other.h+padding && box.y+h+padding > other.y));
    if (!position) continue;
    placed++; boxes.push(position); ctx.fillStyle = 'rgba(16,27,32,0.72)'; ctx.fillRect(position.x,position.y,w,h);
    ctx.fillStyle = label.color; ctx.fillText(shown,position.x+padding,position.y+padding);
  }
  return xy;
}

const hillColor = hill => '#' + hill.color.toString(16).padStart(6, '0');
const metresLabel = value => value >= 1000 ? (value / 1000).toFixed(2) + ' km' : Math.round(value) + ' m';
const signedMetres = value => (value > 0 ? '+' : value < 0 ? '−' : '') + Math.abs(value).toFixed(1) + ' m';

function drawHillProfile(canvas, path, along, hill) {
  const width = Math.max(240, canvas.getBoundingClientRect().width);
  canvas.width = Math.round(width * 2); canvas.height = 380;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const heights = path.map(point => point[2]).filter(Number.isFinite);
  canvas.setAttribute('aria-label', 'Planned elevation unavailable');
  if (!heights.length) return;
  const min = Math.min(...heights), max = Math.max(...heights);
  canvas.setAttribute('aria-label', 'Planned elevation ' + min.toFixed(1) + ' to ' + max.toFixed(1) +
    ' metres over ' + metresLabel(along.at(-1) || 0) + ' in course direction. Missing heights leave gaps.');
  const left = 30, right = canvas.width - 30, top = 65, bottom = canvas.height - 65;
  const xy = index => [left + along[index] / (along.at(-1) || 1) * (right - left),
    bottom - (path[index][2] - min) / (max - min || 1) * (bottom - top)];
  ctx.font = '24px system-ui'; ctx.fillStyle = '#b0c1bf'; ctx.textBaseline = 'top';
  const elevation = value => String(Math.round(value * 10) / 10).replace('-', '−');
  const range = elevation(min) + (min === max ? '' : '–' + elevation(max));
  ctx.textAlign = 'left'; ctx.fillText('Elevation ' + range + ' m', left, 10, right - left);
  ctx.textAlign = 'left'; ctx.fillText('0 m', left, canvas.height - 38);
  ctx.textAlign = 'right'; ctx.fillText(metresLabel(along.at(-1) || 0), right, canvas.height - 38);
  ctx.beginPath(); ctx.moveTo(left, bottom + 15); ctx.lineTo(right, bottom + 15);
  ctx.strokeStyle = '#61717a'; ctx.lineWidth = 2; ctx.stroke();
  // Only adjacent supplied heights form an edge. Missing heights stay gaps.
  for (let i = 0; i < path.length; i++) {
    if (!Number.isFinite(path[i][2])) continue;
    const selected = hill && i >= hill.from && i <= hill.to;
    const p = xy(i);
    ctx.fillStyle = selected ? hillColor(hill) : '#ecf4ef';
    ctx.beginPath(); ctx.arc(...p, selected ? 5 : 3, 0, Math.PI * 2); ctx.fill();
    if (!i || !Number.isFinite(path[i - 1][2]) || along[i] <= along[i - 1]) continue;
    ctx.beginPath(); ctx.moveTo(...xy(i - 1)); ctx.lineTo(...p);
    ctx.strokeStyle = selected && i > hill.from ? hillColor(hill) : '#b0c1bf';
    ctx.lineWidth = selected && i > hill.from ? 7 : 3; ctx.stroke();
  }
}

export function mount(mountPlanner, downloadLandmarks = loadLandmarks) {
  const $ = selector => document.querySelector(selector);
  let segments = []; let current = null; let draft = null; let url; let project;
  let draftElevation = 'original';
  $('#course-elevation').value = 'original';
  let hillData = null; let hillAlong = []; let selectedHill = -1;
  let selected = 0; let editorDirty = false; let revision = 0;
  let gpxRevision = 0; let readingGPX = false; let downloading = false; let planning = null;
  const status = text => { $('#status').textContent = text; };
  const scrollTo = selector => { $(selector)?.scrollIntoView?.({ block: 'start', behavior: 'auto' }); };
  const release = () => {
    const canvas = $('#preview'); canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
    hillData = null; hillAlong = []; selectedHill = -1;
    $('#hill-segments').hidden = true; $('#hill-list').replaceChildren();
    $('#hill-summary').textContent = ''; $('#hill-detail').textContent = '';
    const profile = $('#hill-profile'); profile.getContext('2d').clearRect(0, 0, profile.width, profile.height);
    $('#osm-credit').hidden = true; $('#landmark-key').replaceChildren();
    $('#size').textContent = ''; $('#output').value = ''; $('#copy').disabled = true;
    $('#save').hidden = true; $('#save').removeAttribute('href');
    if (url) URL.revokeObjectURL(url); url = null;
  };
  const clear = () => {
    release(); current = null; project = null; editorDirty = false;
    $('#waypoint-editor').hidden = true; $('#restore').hidden = !draft;
  };
  const editor = () => {
    $('#waypoint-editor').hidden = !current?.approach.length;
    $('#point').replaceChildren(); $('#stops').replaceChildren();
    if (!current?.approach.length) return;
    const distances = approachDistances(current);
    const describe = index => 'Point ' + (index+1) + ' · ' + distances[index] + ' m from start · ' +
      (current.approach[index][2] === null ? 'height unavailable' : current.approach[index][2] + ' m high');
    current.approach.forEach((_,index) => {
      const option = document.createElement('option'); option.value = index; option.textContent = describe(index); $('#point').append(option);
    });
    selected = Math.min(selected, current.approach.length-1); $('#point').value = selected;
    const stop = (current.waypoints || []).find(stop => stop.index === selected);
    $('#waypoint-name').value = stop?.name || ''; $('#waypoint-alert').checked = stop?.alert || false;
    $('#waypoint-remove').disabled = !stop;
    (current.waypoints || []).forEach((stop,index) => {
      const row = document.createElement('li');
      const button = document.createElement('button'); button.type = 'button'; button.className = 'studio-control secondary';
      button.textContent = (index+1) + ' · ' + stop.name + ' · ' + describe(stop.index) + (stop.alert ? ' · Alert on' : ' · Alert off');
      button.addEventListener('click', () => choose(stop.index)); row.append(button); $('#stops').append(row);
    });
    editorDirty = false;
  };
  const redraw = () => {
    project = draw(current, selected, hillData?.hills[selectedHill]);
    if (hillData) drawHillProfile($('#hill-profile'), current.approach, hillAlong, hillData.hills[selectedHill]);
  };
  const chooseHill = index => {
    if (!current || planning || !hillData?.hills[index]) return;
    selectedHill = index;
    const hill = hillData.hills[index];
    Array.from($('#hill-list').children).forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    $('#hill-detail').textContent = 'Segment ' + (index + 1) + ' · ' + hill.difficulty + ' · ' +
      metresLabel(hill.start) + ' to ' + metresLabel(hill.end) + ' from start · ' +
      metresLabel(hill.distance) + ' long · ' + signedMetres(hill.change) + ' net ' +
      (hill.change < 0 ? 'descent' : 'ascent') + ' · ' + (hill.grade > 0 ? '+' : hill.grade < 0 ? '−' : '') + Math.abs(hill.grade).toFixed(1) + '% average grade';
    redraw();
  };
  const hills = () => {
    $('#hill-segments').hidden = !current.approach.length;
    if (!current.approach.length) { redraw(); return; }
    hillAlong = approachDistances(current, false);
    hillData = courseHills(current.approach, hillAlong);
    $('#hill-summary').textContent = hillData.gain === null ? 'Planned elevation unavailable' :
      'Planned ascent ' + metresLabel(hillData.gain) + ' · Descent ' + metresLabel(hillData.loss) +
      (hillData.complete ? ' · Complete elevation' : ' · Partial elevation');
    const owner = current;
    hillData.hills.forEach((hill, index) => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'studio-control secondary hill-choice';
      button.style.borderLeftColor = hillColor(hill);
      button.textContent = (index + 1) + ' · ' + hill.difficulty + ' · ' + (hill.change < 0 ? 'Downhill' : 'Uphill');
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => { if (current === owner) chooseHill(index); });
      $('#hill-list').append(button);
    });
    if (hillData.hills.length) chooseHill(0);
    else {
      $('#hill-detail').textContent = hillData.gain === null ?
        'No elevation pairs to identify hill segments.' : 'No qualifying hill segments in this course.';
      redraw();
    }
  };
  const show = (area, elevation = draftElevation) => {
    const canonical = validateArea(area);
    areaBounds(canonical);
    release(); current = canonical; draft = canonical; draftElevation = elevation; const json = JSON.stringify(canonical);
    $('#output').value = json; $('#copy').disabled = false;
    url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    $('#save').href = url; $('#save').hidden = false; $('#restore').hidden = true;
    $('#prepare').textContent = 'Replace prepared area';
    hills(); editor();
    $('#osm-credit').hidden = canonical.osm !== true;
    const labels = canonical.routes.map((route, index) => ({text: 'R' + (index + 1) + ' · Route · ' + route.name, kind: 'route'})).concat((canonical.lineLabels || []).map(label => ({ text: 'L' + (label.index + 1) + ' · ' + label.kind + ' · ' + label.name, kind: label.kind.toLowerCase() })))
      .concat((canonical.places || []).map((place, index) => ({ text: 'P' + (index + 1) + ' · ' + place.kind + ' · ' + place.name, kind: 'place' })));
    labels.forEach(label => { const item = document.createElement('li'); item.textContent = label.text; item.className = 'landmark-' + label.kind; $('#landmark-key').append(item); });
    $('#size').textContent = new TextEncoder().encode(json).length.toLocaleString() + ' / 22,528 bytes';
  };
  const choose = index => {
    if (planning) return;
    if (editorDirty) { $('#point').value = selected; status('Save or discard the stop edit before choosing another point.'); return; }
    if (!current || !Number.isInteger(index) || !current.approach[index]) return;
    selected = index; redraw(); editor();
  };
  const prepare = () => {
    if (readingGPX) throw new Error('Wait for the selected GPX file to finish reading.');
    let base = $('#existing').value.trim() ? validateArea($('#existing').value) : { name: $('#name').value.trim(), source: 'User GPX approach', routes: [], approach: [], lines: [] };
    let notice = ''; const elevation = $('#course-elevation').value;
    if (segments.length) {
      const imported = prepareGPX(segments[Number($('#segment').value)], elevation);
      // A new path never inherits indices from the previously selected map.
      base = { ...base, approach: imported.approach, waypoints: imported.waypoints };
      notice = imported.notice + ' ' + importNotice(imported.omitted, imported.waypoints.length);
    } else {
      const source = base.approach;
      base = { ...base, approach: elevationPoints(source, elevation) };
      notice = elevationNotice(source, base.approach, elevation, 'Existing area');
    }
    const area = validateArea(base);
    return { area, notice, elevation };
  };
  const inputChanged = () => {
    if (planning) return;
    revision += 1;
    if (editorDirty) { status('Save or discard the stop edit before preparing changed inputs.'); return; }
    clear(); status(draft ? 'Inputs changed. Prepare replaces previous stop edits, or restore the prepared area.' : 'Prepare the area to preview it.');
  };
  $('#gpx').addEventListener('change', async () => {
    if (planning) return;
    const readRevision = ++gpxRevision; revision += 1; readingGPX = false;
    if (editorDirty) { $('#gpx').value = ''; status('Save or discard the stop edit, then choose the GPX file again.'); return; }
    clear(); segments = []; readingGPX = false; $('#segment').replaceChildren();
    status('Choose a GPX file or paste an existing Crux area to begin.');
    try {
      const file = $('#gpx').files[0];
      $('#course-elevation').value = file ? 'smooth' : 'original';
      if (!file) return;
      if (file.size > 10 * 1024 * 1024) throw new Error('GPX exceeds 10 MB');
      readingGPX = true; status('Reading selected GPX file…');
      const text = await file.text();
      if (readRevision !== gpxRevision) return;
      segments = parseGPX(text);
      segments.forEach((s,i) => { const option = document.createElement('option'); option.value = i; option.textContent = s.name; $('#segment').append(option); });
      status('Choose one segment then prepare. Endpoints and up to 24 accepted named vertices are retained. Other names are disclosed after Prepare.');
    } catch (error) { if (readRevision === gpxRevision) { $('#course-elevation').value = 'original'; status(error.message); } }
    finally { if (readRevision === gpxRevision) readingGPX = false; }
  });
  ['#existing','#name','#segment'].forEach(id => $(id).addEventListener('input', inputChanged));
  $('#course-elevation').addEventListener('change', inputChanged);
  $('#interval').addEventListener('input', () => { revision += 1; });
  $('#prepare').addEventListener('click', () => {
    if (planning) return;
    if (editorDirty) { status('Save or discard the stop edit before replacing the area.'); return; }
    revision += 1;
    try { const prepared = prepare(); selected = 0; show(prepared.area, prepared.elevation); status('Area ready.' + (prepared.notice ? ' ' + prepared.notice : '')); }
    catch (error) { clear(); status(error.message); }
  });
  $('#restore').addEventListener('click', () => { if (draft && !planning) { revision += 1; $('#course-elevation').value = draftElevation; show(draft); status('Prepared area restored with its stop edits. Prepare again only to replace it with the current inputs.'); } });
  $('#point').addEventListener('change', () => choose(Number($('#point').value)));
  ['#waypoint-name','#waypoint-alert'].forEach(id => $(id).addEventListener('input', () => { if (planning) return; editorDirty = true; revision += 1; status('Stop edit not saved yet. Save stop or discard the edit.'); }));
  $('#waypoint-reset').addEventListener('click', () => { if (planning) return; editor(); status('Unsaved stop edit discarded.'); });
  $('#waypoint-save').addEventListener('click', () => {
    if (!current || planning) return;
    try { const area = editWaypoint(current, selected, $('#waypoint-name').value, $('#waypoint-alert').checked); revision += 1; show(area); status('Stop saved in the JSON below.'); }
    catch (error) { status(error.message); }
  });
  $('#waypoint-remove').addEventListener('click', () => {
    if (!current || planning) return;
    try { const area = editWaypoint(current, selected, null); revision += 1; show(area); status('Stop removed from the JSON below.'); }
    catch (error) { status(error.message); }
  });
  $('#preview').addEventListener('click', event => {
    if (!current?.approach.length || !project) return;
    const canvas = $('#preview'), rect = canvas.getBoundingClientRect();
    const x = (event.clientX-rect.left)*canvas.width/rect.width, y = (event.clientY-rect.top)*canvas.height/rect.height;
    let nearest = 0, best = Infinity;
    current.approach.forEach((point,index) => { const p = project(point); const distance = (p[0]-x)**2+(p[1]-y)**2; if (distance < best) { best = distance; nearest = index; } });
    choose(nearest);
  });
  $('#terrain').addEventListener('click', async () => {
    if (downloading || planning) return;
    downloading = true;
    const controls = Array.from(document.querySelectorAll('input, textarea, select, button'));
    const token = ++revision;
    try {
      if (editorDirty) throw new Error('Save or discard the stop edit before downloading terrain.');
      if (readingGPX) throw new Error('Wait for the selected GPX file to finish reading.');
      const prepared = current ? { area: current, elevation: draftElevation } : prepare();
      const area = prepared.area; const plan = planTiles(areaBounds(area));
      controls.forEach(el => { el.disabled = true; });
      status('Downloading ' + countLabel(plan.tiles.length, 'public elevation tile') + ' from AWS…');
      const result = await downloadTerrain(area, Number($('#interval').value));
      if (token !== revision) return;
      show(result.area, prepared.elevation);
      status('Terrain ready from ' + countLabel(result.tiles, 'tile') + '. ' + countLabel(result.omitted, 'contour line') + ' omitted. Only missing elevations were filled. Stop edits retained.');
    } catch (error) { if (token === revision) status(error.message); }
    finally { downloading = false; controls.forEach(el => { el.disabled = false; }); $('#copy').disabled = !current; $('#waypoint-remove').disabled = !current?.waypoints?.some(stop => stop.index === selected); $('#draw-course').disabled = typeof mountPlanner !== 'function'; }
  });
  $('#landmarks').addEventListener('click', async () => {
    if (downloading || planning) return;
    if (!current) { status('Prepare an area before downloading trails and places.'); return; }
    if (readingGPX || editorDirty) { status('Finish the file read and save or discard the stop edit first.'); return; }
    downloading = true;
    const controls = Array.from(document.querySelectorAll('input, textarea, select, button'));
    const disabled = controls.map(el => el.disabled), token = ++revision, source = current;
    controls.forEach(el => { el.disabled = true; });
    status('Downloading trails and places from VersaTiles…');
    try {
      const result = await downloadLandmarks(current, areaBounds(current), globalThis.fetch, planTiles);
      if (token !== revision || current !== source) return;
      show(result.area);
      status('Reference ready · ' + countLabel(result.linesAdded, 'line') + ' and ' + countLabel(result.placesAdded, 'place') + ' added · ' + countLabel(result.omitted, 'item') + ' omitted. Paths may be incomplete. Stop edits retained.');
    } catch (error) { if (token === revision && current === source) status(error.message); }
    finally {
      downloading = false; controls.forEach((el, index) => { el.disabled = disabled[index]; });
      $('#copy').disabled = !current;
      $('#waypoint-remove').disabled = !current?.waypoints?.some(stop => stop.index === selected);
    }
  });
  $('#draw-course').disabled = typeof mountPlanner !== 'function';
  $('#draw-course').addEventListener('click', () => {
    if (planning) return;
    if (typeof mountPlanner !== 'function') { status('Course drawing is unavailable in this copy.'); return; }
    if (readingGPX || downloading) { status('Wait for the current file or terrain download to finish before drawing.'); return; }
    if (editorDirty) { status('Save or discard the stop edit before drawing a course.'); return; }
    const state = { closed: false, cleanup: null };
    planning = state;
    const controls = Array.from(document.querySelectorAll('.studio-control')).filter(el => el !== $('#planner-cancel'));
    const disabled = controls.map(el => el.disabled);
    controls.forEach(el => { el.disabled = true; });
    $('#planner').replaceChildren(); $('#planner').hidden = false; $('#planner-cancel').hidden = false;
    $('#waypoint-editor').hidden = true;
    const close = () => {
      if (state.closed) return;
      state.closed = true;
      if (state.cleanup) { try { state.cleanup(); } catch (_) { /* Still restore the editor. */ } }
      $('#planner').replaceChildren(); $('#planner').hidden = true; $('#planner-cancel').hidden = true;
      planning = null;
      controls.forEach((el,i) => { el.disabled = disabled[i]; });
      $('#waypoint-editor').hidden = !current?.approach.length;
    };
    state.close = close;
    try {
      const cleanup = mountPlanner($('#planner'), current ? validateArea(current) : null, nextArea => {
        if (state.closed || planning !== state) return;
        try {
          const area = validateArea(nextArea); areaBounds(area);
          revision += 1; gpxRevision += 1;
          show(area, 'original'); $('#course-elevation').value = 'original';
          segments = []; $('#segment').replaceChildren(); $('#gpx').value = '';
          $('#existing').value = JSON.stringify(area); $('#name').value = area.name;
          close();
          // Restore controls according to the new area, not the pre-planner state.
          $('#copy').disabled = false; editor();
          scrollTo('#preview');
          status('Drawn course applied. Its stops and terrain are in the JSON below.');
        } catch (error) { status(error.message); }
      });
      state.cleanup = typeof cleanup === 'function' ? cleanup : null;
      if (state.closed && state.cleanup) state.cleanup();
      if (!state.closed) { scrollTo('#planner'); $('#planner-cancel').focus?.({ preventScroll: true }); }
    } catch (error) { close(); status(error.message); }
  });
  $('#planner-cancel').addEventListener('click', () => {
    if (planning) { planning.close(); scrollTo('#draw-course'); $('#draw-course').focus?.({ preventScroll: true }); status('Course drawing cancelled. The prepared area and stop edits are unchanged.'); }
  });
  $('#copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#output').value); status('JSON copied. Paste it into the Zepp area settings.'); }
    catch { $('#output').focus(); $('#output').select(); status('Select and copy the JSON below.'); }
  });
  window.addEventListener('resize', () => { if (current && !planning) redraw(); });
  window.addEventListener('pagehide', () => { if (planning) planning.close(); revision += 1; gpxRevision += 1; if (url) URL.revokeObjectURL(url); });
}
