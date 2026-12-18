import { contours as contourGenerator } from 'd3-contour';
import simplify from 'simplify-js';
import { validateArea } from '../common/areas.js';
import { countLabel } from '../common/watch-gps.js';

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

export function simplifyApproach(points, limit = 160) {
  if (!Array.isArray(points) || points.length < 2 || points.length > 100000 || !Number.isInteger(limit) || limit < 2 || limit > 160) throw new Error('Invalid approach size');
  points.forEach(checkPoint);
  const scale = Math.cos(points[0][1] * Math.PI / 180);
  const projected = points.map(point => ({ x: point[0] * scale, y: point[1], point }));
  let tolerance = 0.000001;
  let reduced = projected;
  while (reduced.length > limit && tolerance < 1000) {
    reduced = simplify(projected, tolerance, true);
    tolerance *= 2;
  }
  return reduced.map(({ point }) => [point[0], point[1], point[2] ?? null]);
}

export function parseGPX(text, Parser = globalThis.DOMParser) {
  if (typeof text !== 'string' || text.length > 10 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('Invalid or oversized GPX');
  if (!Parser) throw new Error('GPX parsing requires a browser DOMParser');
  const doc = new Parser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length || doc.documentElement?.localName !== 'gpx') throw new Error('Invalid GPX XML');
  const elements = (root, name) => Array.from(root.getElementsByTagNameNS('*', name));
  const segments = [...elements(doc, 'trkseg'), ...elements(doc, 'rte')];
  if (!segments.length || segments.length > 100) throw new Error('GPX needs a track segment or route');
  return segments.map((segment, index) => {
    const points = elements(segment, segment.localName === 'rte' ? 'rtept' : 'trkpt').map(node => {
      const lon = node.getAttribute('lon'); const lat = node.getAttribute('lat');
      const ele = elements(node, 'ele')[0];
      if (!lon?.trim() || !lat?.trim() || (ele && !ele.textContent.trim())) throw new Error('Missing GPX coordinate or elevation');
      return checkPoint([Number(lon), Number(lat), ele ? Number(ele.textContent.trim()) : null]);
    });
    if (points.length < 2 || points.length > 100000) throw new Error('Each GPX segment needs 2 to 100000 points');
    return { name: 'Segment ' + (index + 1) + ' · ' + points.length + ' points', points };
  });
}

export function areaBounds(area) {
  const points = [...area.approach, ...area.routes.map(route => [route.point.lon, route.point.lat]), ...area.lines.flat()];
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

function draw(area) {
  const canvas = document.querySelector('canvas'); const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const bounds = areaBounds(area);
  const minX = bounds.west; const minY = bounds.south; const maxX = bounds.east; const maxY = bounds.north;
  const cos = Math.cos((minY + maxY) / 2 * Math.PI / 180);
  const scale = Math.min((canvas.width - 70) / Math.max(0.0001, (maxX - minX) * cos), (canvas.height - 70) / Math.max(0.0001, maxY - minY));
  const offsetX = (canvas.width - (maxX - minX) * cos * scale) / 2;
  const offsetY = (canvas.height - (maxY - minY) * scale) / 2;
  const xy = p => [offsetX + (p[0] - minX) * cos * scale, canvas.height - offsetY - (p[1] - minY) * scale];
  const line = (points, color, width) => { ctx.beginPath(); points.map(xy).forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); };
  (area.contours || []).forEach(c => line(c.points, '#a58c67', 1));
  area.lines.forEach(l => line(l, '#61717a', 1.5)); line(area.approach, '#35d3b1', 3);
  area.routes.forEach(r => { const [x, y] = xy([r.point.lon, r.point.lat]); ctx.fillStyle = '#ffb166'; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill(); ctx.fillText(r.name, x + 9, y - 8); });
}

export function mount() {
  const $ = selector => document.querySelector(selector);
  let segments = []; let current; let url;
  let gpxRevision = 0; let readingGPX = false;
  const status = text => { $('#status').textContent = text; };
  const clear = () => { const canvas = $('canvas'); canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height); current = null; $('#size').textContent = ''; $('#output').value = ''; $('#copy').disabled = true; $('#save').hidden = true; $('#save').removeAttribute('href'); if (url) URL.revokeObjectURL(url); url = null; };
  const show = area => {
    clear(); current = area; const json = JSON.stringify(area); $('#output').value = json;
    $('#copy').disabled = false; url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    $('#save').href = url; $('#save').hidden = false; draw(area);
    $('#size').textContent = new TextEncoder().encode(json).length.toLocaleString() + ' / 22,528 bytes';
  };
  const prepare = () => {
    if (readingGPX) throw new Error('Wait for the selected GPX file to finish reading.');
    let base = $('#existing').value.trim() ? validateArea($('#existing').value) : { name: $('#name').value.trim(), source: 'User GPX approach', routes: [], approach: [], lines: [] };
    if (segments.length) base = { ...base, approach: simplifyApproach(segments[Number($('#segment').value)].points) };
    return validateArea(base);
  };
  $('#gpx').addEventListener('change', async () => {
    const revision = ++gpxRevision;
    clear(); segments = []; readingGPX = false; $('#segment').replaceChildren();
    status('Choose a GPX file or paste an existing Crux area to begin.');
    try {
      const file = $('#gpx').files[0]; if (!file) return;
      if (file.size > 10 * 1024 * 1024) throw new Error('GPX exceeds 10 MB');
      readingGPX = true; status('Reading selected GPX file…');
      const text = await file.text();
      if (revision !== gpxRevision) return;
      segments = parseGPX(text);
      segments.forEach((s, i) => { const option = document.createElement('option'); option.value = i; option.textContent = s.name; $('#segment').append(option); });
      status('Choose one segment then prepare your area. Endpoints are retained during simplification.');
    } catch (error) { if (revision === gpxRevision) status(error.message); }
    finally { if (revision === gpxRevision) readingGPX = false; }
  });
  ['#existing', '#name', '#segment', '#interval'].forEach(id => $(id).addEventListener('input', clear));
  $('#prepare').addEventListener('click', () => { try { const area = prepare(); show(area); status('Area ready. Approach simplified to ' + area.approach.length + ' points. Terrain download is optional.'); } catch (error) { clear(); status(error.message); } });
  $('#terrain').addEventListener('click', async () => {
    const controls = Array.from(document.querySelectorAll('input, textarea, select, button'));
    try {
      const area = prepare(); const plan = planTiles(areaBounds(area));
      clear(); controls.forEach(el => { el.disabled = true; });
      status('Downloading ' + countLabel(plan.tiles.length, 'public elevation tile') + ' from AWS…');
      const result = await downloadTerrain(area, Number($('#interval').value)); show(result.area);
      status('Terrain ready from ' + countLabel(result.tiles, 'tile') + '. ' + countLabel(result.omitted, 'contour line') + ' omitted. Only missing approach elevations were filled.');
    } catch (error) { clear(); status(error.message); }
    finally { controls.forEach(el => { el.disabled = false; }); $('#copy').disabled = !current; }
  });
  $('#copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#output').value); status('JSON copied. Paste it into the Zepp area settings.'); }
    catch { $('#output').focus(); $('#output').select(); status('Select and copy the JSON below.'); }
  });
  window.addEventListener('pagehide', () => { if (url) URL.revokeObjectURL(url); });
}
