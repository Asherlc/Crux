import 'core-js/actual/atob.js';
import 'core-js/web/url.js';
import { catalogueSearch } from './catalogue-search.js';
import { validFix, maxRoutePitches, rangeTo } from '../common/outdoor.js';
import { usableRoute, usableProblem, countLabel } from '../common/watch-gps.js';
import { MAX_BYTES, bytes, validateArea } from '../common/areas.js';

function fail(message) { throw new Error(message); }
const position = coords => coords && { lat: coords.latitude, lon: coords.longitude };
// Rounding both axes can shift the center by up to 79 m. Use a fixed
// margin for discovery, then apply the requested radius locally.
function discoverNearby(catalogue, center, radiusM) {
  if (!validFix(center)) fail('Invalid region center');
  if (![250, 1000, 5000].includes(radiusM)) fail('Region radius must be 250, 1000, or 5000 m');
  return catalogue.searchNearby(+center.lat.toFixed(3), +center.lon.toFixed(3), radiusM + 80);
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
  if (body && typeof body === 'object') {
    if (bytes(JSON.stringify(body)) > 1024 * 1024) fail('Area response too large. Try a smaller region.');
  }
  return body;
}

function oversizedNotice(count) {
  return 'Search total ' + countLabel(count, 'climb') + ' over ' + maxRoutePitches + ' pitches omitted.';
}
function boulder(climb, name, point) {
  const grade = climb.grade?.trim().toUpperCase();
  const system = grade?.startsWith('V') ? 'V' : 'Font';
  const route = { name, point, pitches: [{ discipline: 'boulder', system, grade }] };
  if (!(climb.pitches?.length > 1) && usableProblem(route)) return route;
}

function sectors(result, sectorLimit, oversized, radiusM) {
  const { searchArea: area, candidates, providerId } = result;
  const supported = [];
  let omitted = 0;
  for (const climb of candidates) {
    const pitches = climb.pitches || [];
    if (pitches.length > maxRoutePitches) continue;
    const locations = climb.locations || [];
    const exact = position(locations.find(l => l.scope === 'climb')?.coordinates);
    const point = exact || position(area.coordinates) || position(locations.slice().reverse().find(l => l.scope === 'area' && l.coordinates)?.coordinates);
    const name = climb.name?.trim().slice(0, 120);
    let route;
    if (climb.kind === 'boulder') {
      route = boulder(climb, name, point);
    } else if (climb.kind === 'route') {
      const types = climb.tags?.filter(t => t.kind === 'climb_type' && t.scope === 'direct');
      if (types?.length && types.every(t => /^(sport|trad|tr|top rope)$/i.test(t.label))) {
        const ordered = pitches.slice().sort((a, b) => a.pitchNumber - b.pitchNumber);
        if (ordered.every((p, i) => p.pitchNumber === i + 1)) {
          const values = ordered.length ? ordered : [{ grades: { yds: climb.grade } }];
          for (const system of ['YDS', 'French', 'UIAA']) {
            const candidate = { name, point, pitches: values.map(p => ({
              discipline: 'rock', system, grade: p.grades[system.toLowerCase()]
            })) };
            if (usableRoute(candidate)) { route = candidate; break; }
          }
        }
      }
    }
    if (!route) { omitted++; continue; }
    supported.push({ route, fallback: exact ? 0 : 1, inferred: climb.kind === 'route' && !pitches.length ? 1 : 0 });
  }
  if (!supported.length) return [];
  const ancestors = (area.ancestors || []).map(n => n.trim()).filter(n => n && n !== area.name.trim());
  const regions = ancestors.slice(-2);
  const path = [...ancestors, area.name.trim()].map(n => n.slice(0, 120));
  const suffix = ' [' + providerId + ']';
  const name = (area.name.trim() + (regions.length ? ' (' + regions.join(', ') + ')' : '')).slice(0, 120 - suffix.length) + suffix;
  const sector = (entries, sectorName) => ({
    name: sectorName,
    path,
    source: providerId + (result.complete ? ' approximate' : ' partial, approximate') + (radiusM ? ' within ' + radiusM + ' m' : '') + '. Area total ' + countLabel(omitted, 'unsupported climb') + ' omitted. ' +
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
      if (!entries.length) fail('A catalogue route exceeds the area size limit');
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

export function cataloguePacks(results, center = null, radiusM = 250) {
  const distance = r => rangeTo(center, position(r.searchArea.coordinates))?.metres ?? Infinity;
  const matched = results.filter(r => r.status === 'ok' && (!center || distance(r) <= radiusM));
  if (center) matched.sort((a, b) => distance(a) - distance(b));
  const oversized = matched.reduce((n, r) => n + r.candidates.filter(c => c.pitches?.length > maxRoutePitches).length, 0);
  const packs = [];
  for (const result of matched) {
    if (center && packs.length === 24) break;
    const group = sectors(result, 24 - packs.length, oversized, center ? radiusM : 0);
    if (group) packs.push(...group);
    else if (!center) fail('Catalogue result exceeds 24 sectors. Use a more specific area name.');
  }
  if (!packs.length) fail((center ? 'No supported crags within ' + radiusM + ' m. ' : 'No supported areas found. ') + oversizedNotice(oversized));
  return packs;
}

function catalogueRequest(fetchFn) {
  return async (url, options) => {
    const body = await request(fetchFn, { url: String(url), method: 'GET', ...options });
    return { ok: true, json: async () => body };
  };
}

// Review suggestions are transient. Do not create packs or send a recording.
export async function findProblems({ name, center }, fetchFn) {
  const catalogue = catalogueSearch(catalogueRequest(fetchFn));
  const problems = new Map();
  const distance = point => rangeTo(center, point)?.metres ?? Infinity;
  function add(climb, source, area) {
    if (climb.kind !== 'boulder') return;
    const locations = climb.locations || [];
    const local = locations.slice().reverse().find(l => l.scope === 'area');
    const point = position(locations.find(l => l.scope === 'climb')?.coordinates) ||
      position(area?.coordinates) || position(local?.coordinates);
    const route = boulder(climb, climb.name?.trim().slice(0, 120), point);
    if (!route || (center && distance(point) > 150)) return;
    const key = JSON.stringify([route.name.toLowerCase(), point.lat, point.lon, route.pitches[0].grade]);
    if (!problems.has(key)) problems.set(key, { ...route, area: (area?.name || local?.name || '').slice(0, 120), source });
  }

  if (center !== undefined) {
    if (name !== undefined || !validFix(center)) fail('Supply only a valid center');
    // Round before discovery. Keep the original fix on the phone for local ranking.
    const sources = await discoverNearby(catalogue, center, 250);
    const available = sources.filter(s => s.status === 'ok');
    if (!available.length) fail('Catalogue unavailable');
    const areas = available.flatMap(s => s.areas.map(area => ({ area, source: s.providerId,
      metres: distance(position(area.coordinates)) }))).filter(a => a.metres <= 250);
    const nearest = areas.sort((a, b) => a.metres - b.metres).slice(0, 5);
    const results = await Promise.all(nearest.map(a => catalogue.getAreaRoutes(a.source, a.area.externalId)));
    if (results.length && !results.some(r => r.status === 'ok')) fail('Catalogue unavailable');
    results.forEach((result, i) => {
      if (result.status === 'ok') result.candidates.forEach(c => add(c, nearest[i].source, nearest[i].area));
    });
  } else {
    name = typeof name === 'string' ? name.trim() : '';
    if (name.length < 3 || name.length > 60 || /^[a-z][a-z0-9+.-]*:/i.test(name)) fail('Problem name must be 3–60 characters');
    const sources = await catalogue.search({ providerId: 'crux', externalId: null, sourceUrl: null,
      kind: 'boulder', name, setting: null, locations: [] }).catch(error => error.sources || []);
    if (!sources.length) fail('Catalogue unavailable');
    for (const source of sources) {
      for (const { candidate } of source.matches) add(candidate, source.providerId);
    }
  }
  const score = p => center ? distance(p.point) : Number(p.name.toLowerCase() !== name.toLowerCase());
  return [...problems.values()].sort((a, b) => score(a) - score(b)).slice(0, 10);
}

async function namedAreas(source, input, catalogue) {
  const query = input.toLowerCase();
  const exact = source.areas.filter(area => area.name.toLowerCase() === query);
  const matches = a => a.name.toLowerCase().includes(query);
  const roots = exact.length ? exact : source.areas.slice().sort((a, b) => Number(matches(b)) - Number(matches(a)));
  const pending = new Map();
  const results = [];
  let partial = !source.complete;
  for (const area of roots.slice(0, 6)) {
    pending.set(area.externalId, area.ancestors.filter(n => n.trim() !== area.name.trim()));
  }
  // Map iteration includes appended descendants. IDs are unique per provider,
  // including when discovery returns both an ancestor and the same child.
  for (const [id, ancestors] of pending) {
    const result = await catalogue.getAreaRoutes(source.providerId, id, { includeChildren: true });
    if (result.status !== 'ok') { partial = true; continue; }
    const searchArea = { ...result.searchArea, ancestors };
    if (result.candidates.length) results.push({ ...result, searchArea });
    for (const child of result.childAreas?.areas ?? []) {
      if (!child?.externalId || pending.has(child.externalId)) continue;
      if (pending.size >= 64) fail('Too many subareas. Try a smaller area name.');
      pending.set(child.externalId, [...ancestors, searchArea.name]);
    }
  }
  if (partial) for (const result of results) result.complete = false;
  return results;
}

// Preview only. Fetch routes for the selected provider ID after a tap.
export async function discoverNearbyAreas({ center, radiusM = 1000 }, fetchFn) {
  const catalogue = catalogueSearch(catalogueRequest(fetchFn));
  const sources = await discoverNearby(catalogue, center, radiusM);
  const available = sources.filter(s => s.status === 'ok');
  if (!available.length) fail('Catalogue unavailable. Try again later.');
  const areas = [];
  for (const source of available) {
    for (const area of source.areas) {
      const distance = rangeTo(center, position(area.coordinates));
      if (!distance || distance.metres > radiusM) continue;
      areas.push({ ...area, providerId: source.providerId, ...distance, complete: source.complete });
    }
  }
  return areas.sort((a, b) => a.metres - b.metres).slice(0, 24);
}

export async function downloadSelectedArea(area, fetchFn) {
  const catalogue = catalogueSearch(catalogueRequest(fetchFn));
  const result = await catalogue.getAreaRoutes(area.providerId, area.externalId);
  if (result.status !== 'ok') fail('Catalogue unavailable. Try again later.');
  return cataloguePacks([{ ...result, searchArea: area, complete: result.complete && area.complete }]);
}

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
  if (center === undefined && (/^[a-z][a-z0-9+.-]*:/i.test(input) || input.length < 3 || input.length > 60)) fail('Area name must be 3–60 characters');
  const send = catalogueRequest(fetchFn);
  const catalogue = catalogueSearch(send);
  const sources = center !== undefined ? await discoverNearby(catalogue, center, radiusM) : await catalogue.searchAreas(input);
  if (!sources.some(s => s.status === 'ok')) fail('Catalogue unavailable. Try again later.');
  // Fetch one area per source at a time and retain the catalogue's source order.
  const results = await Promise.all(sources.filter(s => s.status === 'ok').map(async source => {
    if (!center) return namedAreas(source, input, catalogue);
    const packs = [];
    const distance = area => rangeTo(center, position(area.coordinates))?.metres ?? Infinity;
    const areas = source.areas.filter(a => distance(a) <= radiusM).sort((a, b) => distance(a) - distance(b));
    for (const area of areas.slice(0, 24)) {
      const result = await catalogue.getAreaRoutes(source.providerId, area.externalId);
      if (result.status === 'ok') packs.push({ ...result, searchArea: area, complete: result.complete && source.complete });
    }
    return packs;
  }));
  return cataloguePacks(results.flat(), center, radiusM);
}
