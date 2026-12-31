import 'core-js/actual/atob.js';
import 'core-js/web/url.js';
import { phoneCatalogueMatcher, catalogueSearch } from './catalogue-search.js';
import { validFix, maxRoutePitches, rangeTo } from '../common/outdoor.js';
import { usableRoute, usableProblem, countLabel } from '../common/watch-gps.js';
import { MAX_BYTES, bytes, validateArea } from '../common/areas.js';
import { normalizeCatalogueCredentials } from '../common/catalogue-access.js';

function fail(message) { throw new Error(message); }
const position = coords => coords && { lat: coords.latitude, lon: coords.longitude };
// Rounding both axes can shift the center by up to 79 m. Use a fixed
// margin for discovery, then apply the requested radius locally.
function discoverNearby(catalogue, center, radiusM) {
  if (!validFix(center)) fail('Invalid region center');
  if (![250, 1000, 5000].includes(radiusM)) fail('Region radius must be 250, 1000, or 5000 m');
  return catalogue.searchNearby(+center.lat.toFixed(3), +center.lon.toFixed(3), radiusM + 80);
}

function catalogueUnavailable(result, adapterCount) {
  return !result.areas.length && !result.complete &&
    result.issues.length === adapterCount &&
    result.issues.every(issue => issue.status === 'failed' || issue.status === 'unsupported');
}
const attributionLabel = sources => {
  const unique = [...new Map(sources.map(source => [source.attribution.providerId, source])).values()];
  return unique.length === 1 ? unique[0].attribution.providerId : unique.map(source => source.attribution.sourceLabel).join(' + ');
};
const routesUnavailable = result => !result.climbs.length && !result.complete && result.issues.length > 0 &&
  result.issues.every(issue => issue.status === 'failed' || issue.status === 'unsupported');

export function nearbyAreaRoutes(matcher, areas) {
  return Promise.all(areas.map(area => matcher.getAreaRoutes(area.adapterId || area.source, area.area.externalId)));
}
export const adapterTraversalKey = source => `${source.adapterId}:${source.attribution.providerId}:${source.attribution.externalId}`;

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
function areaDetailsFor(item, climbs) {
  const sections = new Set(), statistics = new Set();
  const externalId = source => source.attribution.externalId;
  const locationId = (providerId, id) => providerId === 'eight-a' ? id.match(/^crag:(\d+):/)?.[1] || id : id;
  const addContext = (provider, areaName, context) => {
    for (const section of context?.sections || []) {
      const body = typeof section.text === 'string' ? section.text.trim() : '';
      if (body) sections.add(`${provider} · ${areaName} · ${section.label}${section.inheritedFrom ? ` (from ${section.inheritedFrom})` : ''}: ${body}`);
    }
    for (const statistic of context?.statistics || []) {
      if (statistic.value !== null && statistic.value !== undefined && String(statistic.value).trim())
        statistics.add(`${provider} · ${areaName} · ${statistic.label}: ${String(statistic.value)}`);
    }
  };
  for (const areaSource of item.sources) {
    const providerId = areaSource.attribution.providerId;
    const areaName = areaSource.area?.name || item.area.name;
    const id = locationId(providerId, externalId(areaSource));
    addContext(areaSource.attribution.sourceLabel || providerId, areaName, areaSource.area?.context);
    for (const { sources } of climbs) for (const source of sources) {
      if (source.attribution.providerId !== providerId) continue;
      for (const location of source.climb?.locations || []) {
        if (location.scope === 'area' && String(location.externalId ?? location.id ?? '') === id)
          addContext(source.attribution.sourceLabel || providerId, location.name || areaName, location.context);
      }
    }
  }
  const truncate = (detail, limit) => detail.length > limit ? detail.slice(0, limit - 1).trimEnd() + '…' : detail;
  return [...sections].slice(0, 10).map(detail => truncate(detail, 760))
    .concat([...statistics].slice(0, 6).map(detail => truncate(detail, 760)));
}
function boulder(climb, name, point) {
  const grade = climb.grade?.trim().toUpperCase();
  const system = grade?.startsWith('V') ? 'V' : 'Font';
  const route = { name, point, pitches: [{ discipline: 'boulder', system, grade }] };
  if (!(climb.pitches?.length > 1) && usableProblem(route)) return route;
}

function rockRoute(climb, name, point, nameSearch = false) {
  const types = climb.tags?.filter(t => t.kind === 'climb_type' && t.scope === 'direct');
  const eightASport = climb.providerId === 'eight-a' && climb.url?.startsWith('https://www.8a.nu/crags/sportclimbing/');
  const kayaRoute = nameSearch && climb.providerId === 'kaya' && climb.setting === 'outdoor';
  const rockTypes = types?.length && types.every(t =>
    /^(sport|trad|tr|top rope)$/i.test(t.label) || (kayaRoute && t.label === 'Routes'));
  if (!rockTypes && !(eightASport && !climb.tags?.length)) return;

  const ordered = (climb.pitches || []).slice().sort((a, b) => a.pitchNumber - b.pitchNumber);
  if (ordered.length > maxRoutePitches || !ordered.every((p, i) => p.pitchNumber === i + 1)) return;
  const values = ordered.length ? ordered : [{ grades: eightASport ? { french: climb.grade } :
    kayaRoute ? { yds: climb.grade, french: climb.grade, uiaa: climb.grade } : { yds: climb.grade } }];
  for (const system of eightASport ? ['French'] : ['YDS', 'French', 'UIAA']) {
    const pitches = values.map(p => ({ discipline: 'rock', system, grade: p.grades?.[system.toLowerCase()] }));
    const route = { name, point, pitches };
    if (usableRoute(route)) return route;
  }
}

function sectors(result, sectorLimit, oversized, radiusM, includeLinks) {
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
    const route = climb.kind === 'boulder' ? boulder(climb, name, point) :
      climb.kind === 'route' ? rockRoute(climb, name, point) : null;
    if (!route) { omitted++; continue; }
    supported.push({ route, links: climb.links, fallback: exact ? 0 : 1, inferred: climb.kind === 'route' && !pitches.length ? 1 : 0 });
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
    source: (result.sourceLabel || providerId) + (result.complete ? ' approximate' : ' partial, approximate') + (radiusM ? ' within ' + radiusM + ' m' : '') + '. Area total ' + countLabel(omitted, 'unsupported climb') + ' omitted. ' +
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
    const pack = validateArea(sector(group, name.slice(0, 120 - suffix.length) + suffix));
    // Keep phone-only metadata outside sector sizing, saved JSON and watch transfers.
    return includeLinks ? { raw: JSON.stringify(pack), links: group.map(entry => entry.links), areaDetails: result.areaDetails || [] } : pack;
  });
}

export function cataloguePacks(results, center = null, radiusM = 250, includeLinks = false) {
  const distance = r => rangeTo(center, position(r.searchArea.coordinates))?.metres ?? Infinity;
  const matched = results.filter(r => r.status === 'ok' && (!center || distance(r) <= radiusM));
  if (center) matched.sort((a, b) => distance(a) - distance(b));
  const oversized = matched.reduce((n, r) => n + r.candidates.filter(c => c.pitches?.length > maxRoutePitches).length, 0);
  const packs = [];
  for (const result of matched) {
    if (center && packs.length === 24) break;
    const group = sectors(result, 24 - packs.length, oversized, center ? radiusM : 0, includeLinks);
    if (group) packs.push(...group);
    else if (!center) fail('Catalogue result exceeds 24 sectors. Use a more specific area name.');
  }
  if (!packs.length) fail((center ? 'No supported crags within ' + radiusM + ' m. ' : 'No supported areas found. ') + oversizedNotice(oversized));
  return packs;
}

function headerObject(headers) {
  if (!headers) return {};
  if (typeof headers.forEach === 'function' && typeof headers.get === 'function') {
    const values = {};
    headers.forEach((value, key) => { values[key] = value; });
    return values;
  }
  return { ...headers };
}

function dropHeader(headers, name) {
  for (const key of Object.keys(headers)) if (key.toLowerCase() === name) delete headers[key];
}

function authorizedCatalogueOptions(url, options, credentials) {
  const target = new URL(url);
  const headers = headerObject(options.headers);
  const kaya = target.origin === 'https://kaya-beta.kayaclimb.com' && target.pathname === '/graphql' && !target.search && !target.hash;
  const thecrag = target.origin === 'https://www.thecrag.com' && target.pathname.startsWith('/api/') && !target.username && !target.password;
  if (!kaya) dropHeader(headers, 'authorization');
  if (!thecrag || credentials.theCragMode !== 'web') dropHeader(headers, 'cookie');
  if (!thecrag || credentials.theCragMode !== 'api') dropHeader(headers, 'x-cdata-key');
  if (thecrag && credentials.theCragMode === 'web' && credentials.theCragCookie) headers.Cookie = credentials.theCragCookie;
  if (thecrag && credentials.theCragMode === 'api' && credentials.theCragKey) headers['X-CData-Key'] = 'key=' + credentials.theCragKey;
  return { ...options, headers, redirect: 'error' };
}

export function catalogueRequest(fetchFn, modeOverride) {
  const credentials = normalizeCatalogueCredentials(fetchFn?.catalogueCredentials);
  const requestCredentials = modeOverride ? { ...credentials, theCragMode: modeOverride } : credentials;
  const send = async (url, options = {}) => {
    const target = String(url);
    let parsed;
    try { parsed = new URL(target); } catch { fail('Catalogue request URL is invalid'); }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) fail('Catalogue request must use HTTPS');
    const outgoing = { url: target, method: 'GET', ...authorizedCatalogueOptions(target, options, requestCredentials) };
    const response = await fetchFn(outgoing);
    const status = response && (response.status !== undefined ? response.status : response.statusCode);
    if (status !== undefined && (!Number.isFinite(status) || status < 200 || status >= 300)) fail('Area download failed HTTP ' + status);
    if (response?.redirected) fail('Catalogue request redirected');
    if (response?.url) {
      let finalUrl;
      try { finalUrl = new URL(response.url); } catch { fail('Catalogue request redirected'); }
      if (finalUrl.origin !== parsed.origin) fail('Catalogue request redirected');
    }
    const body = parseResponseBody(response.body);
    return { ok: true, redirected: false, json: async () => body };
  };
  send.catalogueCredentials = credentials;
  send.forTheCragMode = mode => catalogueRequest(fetchFn, mode);
  return send;
}

// Session lookups return transient choices without creating area packs.
export function findProblems(query, fetchFn) {
  return findClimbs('boulder', query, fetchFn);
}

export function findRoutes(query, fetchFn) {
  return findClimbs('route', query, fetchFn);
}

async function findClimbs(kind, { name, center }, fetchFn) {
  const requestFn = catalogueRequest(fetchFn);
  const choices = new Map();
  const explicitKeys = new Set();
  const distance = point => rangeTo(center, point)?.metres ?? Infinity;
  function add(climb, source, area) {
    if (climb.kind !== kind || (kind === 'route' && climb.setting === 'indoor')) return;
    const locations = climb.locations || [];
    const local = locations.slice().reverse().find(l => l.scope === 'area');
    const located = locations.slice().reverse().find(l => l.scope === 'area' && l.coordinates);
    const point = position(locations.find(l => l.scope === 'climb')?.coordinates) ||
      position(area?.coordinates) || position(located?.coordinates);
    const label = climb.name?.trim().slice(0, 120);
    const route = kind === 'route' ? rockRoute(climb, label, point, true) : boulder(climb, label, point);
    if (!route || (center && distance(point) > 150)) return;
    const key = JSON.stringify([route.name.toLowerCase(), point.lat, point.lon, kind === 'boulder' ? route.pitches[0].grade : null]);
    const explicit = kind === 'route' && climb.pitches?.length > 0;
    if (!choices.has(key) || (explicit && !explicitKeys.has(key))) {
      choices.set(key, { ...route, area: (area?.name || local?.name || '').slice(0, 120), source });
      if (explicit) explicitKeys.add(key);
    }
  }

  if (center !== undefined) {
    if (name !== undefined || !validFix(center)) fail('Supply only a valid center');
    // Round before discovery. Keep the original fix on the phone for local ranking.
    const { catalogue, adapterCount } = catalogueSearch(requestFn);
    const discovery = await discoverNearby(catalogue, center, 250);
    if (catalogueUnavailable(discovery, adapterCount)) fail('Catalogue unavailable');
    const areas = (discovery.areas || []).map(item => ({
      item,
      area: item.area,
      source: attributionLabel(item.sources || []),
      metres: distance(position(item.area?.coordinates))
    })).filter(a => a.metres <= 250).sort((a, b) => a.metres - b.metres).slice(0, 5);
    const results = await Promise.all(areas.map(entry => catalogue.getAreaRoutes(entry.item)));
    if (results.length && results.every(routesUnavailable)) fail('Catalogue unavailable');
    results.forEach((result, i) => {
      if (routesUnavailable(result)) return;
      (result.climbs || []).forEach(({ climb }) => add(climb, areas[i].source, areas[i].area));
    });
  } else {
    name = typeof name === 'string' ? name.trim() : '';
    if (name.length < 3 || name.length > 60 || /^[a-z][a-z0-9+.-]*:/i.test(name)) fail('Climb name must be 3–60 characters');
    const sources = await phoneCatalogueMatcher(requestFn).search({ providerId: 'crux', externalId: null, sourceUrl: null,
      kind, name, setting: null, locations: [] }).catch(error => error.sources || []);
    if (!sources.length) fail('Catalogue unavailable');
    for (const source of sources) {
      for (const { candidate } of source.matches) add(candidate, source.providerId);
    }
  }
  const score = p => center ? distance(p.point) : Number(p.name.toLowerCase() !== name.toLowerCase());
  return [...choices.values()].sort((a, b) => score(a) - score(b)).slice(0, 10);
}

const routeResult = (item, result, groupingLabel, ancestors = item.area.ancestors) => ({
  status: 'ok', searchArea: { ...item.area, ancestors }, providerId: groupingLabel,
  sourceLabel: attributionLabel(item.sources), complete: result.complete,
  areaDetails: areaDetailsFor(item, result.climbs),
  candidates: result.climbs.map(({ climb, sources }) => ({ ...climb, links: sources.map(source => source.attribution) }))
});

async function namedAreas(catalogue, discovery, input) {
  const roots = discovery.areas;
  const needle = input.toLowerCase();
  const selected = new Set();
  for (const providerId of new Set(roots.flatMap(item => item.sources.map(s => s.attribution.providerId)))) {
    const providerAreas = roots.filter(item => item.sources.some(s => s.attribution.providerId === providerId));
    const containing = providerAreas.filter(item => item.area.name.toLowerCase().includes(needle));
    const descendants = new Set(providerAreas.flatMap(item => item.area.ancestors || []).map(name => name.toLowerCase()));
    const preferred = containing.length ? containing : providerAreas;
    preferred.sort((a, b) =>
      Number(b.area.name.toLowerCase() === needle) - Number(a.area.name.toLowerCase() === needle) ||
      Number(descendants.has(b.area.name.toLowerCase())) - Number(descendants.has(a.area.name.toLowerCase())));
    const top = preferred.slice(0, 6);
    // Leave room for a partial match when exact names fill the provider limit.
    const firstPartial = preferred.findIndex(item => item.area.name.toLowerCase() !== needle);
    if (firstPartial >= top.length) top[top.length - 1] = preferred[firstPartial];
    top.forEach(item => selected.add(item));
  }
  const pending = [];
  const admitted = new Map();
  const visited = new Set();
  const enqueue = (item, ancestors, label) => {
    const sources = item.sources.filter(source => !visited.has(adapterTraversalKey(source)));
    if (!sources.length) return;
    const keys = sources.map(adapterTraversalKey);
    const overlaps = [...new Set(keys.map(key => admitted.get(key)).filter(Boolean))];
    const additions = keys.filter(key => !admitted.has(key));
    if (visited.size + admitted.size + additions.length > 64) fail('Too many subareas. Try a smaller area name.');
    const entry = overlaps[0] || { item: { ...item, sources: [] }, ancestors, label };
    if (!overlaps.length) pending.push(entry);
    for (const overlap of overlaps.slice(1)) {
      entry.item.sources.push(...overlap.item.sources.filter(source => !entry.item.sources.some(existing =>
        adapterTraversalKey(existing) === adapterTraversalKey(source))));
      pending.splice(pending.indexOf(overlap), 1);
      for (const [key, value] of admitted) if (value === overlap) admitted.set(key, entry);
    }
    for (const source of sources) {
      if (!entry.item.sources.some(existing => adapterTraversalKey(existing) === adapterTraversalKey(source)))
        entry.item.sources.push(source);
      admitted.set(adapterTraversalKey(source), entry);
    }
  };
  for (const item of selected) enqueue(item, (item.area.ancestors || []).filter(name => name.trim() !== item.area.name.trim()), attributionLabel(item.sources));
  const results = [];
  let partial = !discovery.complete;
  let attemptedRead = false;
  let successfulRead = false;
  const emittedClimbs = new Set();
  while (pending.length) {
    const entry = pending.shift();
    const { item, label } = entry;
    for (const source of item.sources) admitted.delete(adapterTraversalKey(source));
    const area = item.area;
    item.sources.forEach(source => visited.add(adapterTraversalKey(source)));
    attemptedRead = true;
    const result = await catalogue.getAreaRoutes(item);
    if (!result.complete) partial = true;
    if (!routesUnavailable(result) || result.childAreas.length) successfulRead = true;
    const climbs = result.climbs.filter(climb => {
      const keys = climb.sources.map(source => source.attribution.providerId + ':' + source.attribution.externalId);
      if (keys.some(key => emittedClimbs.has(key))) return false;
      keys.forEach(key => emittedClimbs.add(key));
      return true;
    });
    if (climbs.length) results.push(routeResult(item, { ...result, climbs }, label, entry.ancestors));
    for (const child of result.childAreas) {
      enqueue(child, [...entry.ancestors, area.name], label);
    }
  }
  if (attemptedRead && !successfulRead && results.length === 0) fail('Catalogue unavailable. Try again later.');
  if (partial) for (const result of results) result.complete = false;
  return results;
}

// Preview only. Fetch routes for the selected provider ID after a tap.
export async function discoverNearbyAreas({ center, radiusM = 1000 }, fetchFn) {
  const { catalogue, adapterCount } = catalogueSearch(catalogueRequest(fetchFn));
  const result = await discoverNearby(catalogue, center, radiusM);
  if (catalogueUnavailable(result, adapterCount)) fail('Catalogue unavailable. Try again later.');
  const areas = [];
  for (const item of result.areas) {
    const area = item.area;
    const distance = rangeTo(center, position(area.coordinates));
    if (!distance || distance.metres > radiusM) continue;
    areas.push({ ...area, item, ...distance, complete: result.complete });
  }
  return areas.sort((a, b) => a.metres - b.metres).slice(0, 24);
}

export async function downloadSelectedArea(area, fetchFn, includeLinks = false) {
  const { catalogue } = catalogueSearch(catalogueRequest(fetchFn));
  const result = await catalogue.getAreaRoutes(area.item);
  if (routesUnavailable(result)) fail('Catalogue unavailable. Try again later.');
  const normalized = routeResult(area.item, result, attributionLabel(area.item.sources));
  return cataloguePacks([{ ...normalized, complete: result.complete && area.complete }], null, 250, includeLinks);
}

export async function downloadAreas(input, fetchFn, center, radiusM = 250, includeLinks = false) {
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
  const { catalogue, adapterCount } = catalogueSearch(send);
  const discovery = center !== undefined ? await discoverNearby(catalogue, center, radiusM) : await catalogue.searchAreas(input);
  if (catalogueUnavailable(discovery, adapterCount)) fail('Catalogue unavailable. Try again later.');
  if (!center) return cataloguePacks(await namedAreas(catalogue, discovery, input), null, radiusM, includeLinks);
  const packs = [];
  let attemptedRead = false;
  let successfulRead = false;
  const distance = item => rangeTo(center, position(item.area.coordinates))?.metres ?? Infinity;
  const areas = discovery.areas.filter(item => distance(item) <= radiusM).sort((a, b) => distance(a) - distance(b));
  for (const item of areas.slice(0, 24)) {
    attemptedRead = true;
    const result = await catalogue.getAreaRoutes(item);
    if (routesUnavailable(result)) continue;
    successfulRead = true;
    const normalized = routeResult(item, result, attributionLabel(item.sources));
    if (result.climbs.length) packs.push({ ...normalized, complete: result.complete && discovery.complete });
  }
  if (attemptedRead && !successfulRead) fail('Catalogue unavailable. Try again later.');
  return cataloguePacks(packs, center, radiusM, includeLinks);
}
