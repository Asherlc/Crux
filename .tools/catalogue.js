import { createServer } from 'node:http';
import { ClimbingCatalogueSearch } from '@dofek/climbing-catalogue';
import { MountainProjectCatalogueAdapter } from '@dofek/climbing-catalogue/mountain-project';
import { OpenBetaCatalogueAdapter } from '@dofek/climbing-catalogue/openbeta';
import { KayaCatalogueAdapter } from '@dofek/climbing-catalogue/kaya';
import { TheCragAccessError, TheCragLogbookClient } from '@dofek/climbing-catalogue/thecrag';
import { outdoorGrades } from '../common/grades.js';
import { pitchResult } from '../common/pitch-grades.js';

const providers = new Map([['mountain-project', 'Mountain Project'], ['openbeta', 'OpenBeta']]);
const point = coords => coords && { lat: coords.latitude, lon: coords.longitude };
const usable = name => typeof name === 'string' && name.trim() && name.length <= 120 && !/[\x00-\x1f\x7f]/.test(name);

function routesForMap(provider, candidates, notice) {
  const routes = [];
  const seen = new Set();
  for (const route of candidates) {
    if (seen.has(route.externalId) || !usable(route.name) || (provider !== 'kaya' && route.kind !== 'route')) continue;
    if (provider !== 'thecrag' && provider !== 'kaya') {
      const types = route.tags?.filter(tag => tag.kind === 'climb_type' && tag.scope === 'direct');
      if (!types?.length || !types.every(tag => /^(sport|trad|tr|top rope)$/i.test(tag.label))) continue;
    }
    const labels = route.pitches?.map(pitch => pitch.grades.yds);
    const guide = labels && route.pitches.every((pitch, index) => pitch.pitchNumber === index + 1)
      && pitchResult({ discipline: 'rock', system: 'YDS', pitchCount: labels.length }, labels);
    const grade = outdoorGrades.YDS.includes(route.grade) ? route.grade : guide?.grade;
    const kayaRoutesTag = route.tags?.some(tag => tag.kind === 'climb_type' && tag.scope === 'direct' && tag.label === 'Routes');
    const readOnly = provider === 'kaya' && (route.kind !== 'route' || !kayaRoutesTag || !grade);
    if (!grade && !readOnly) continue;
    const areas = route.locations.filter(location => location.scope === 'area');
    const exact = route.locations.find(location => location.scope === 'climb')?.coordinates;
    const coords = exact ?? areas.findLast(area => area.coordinates)?.coordinates;
    routes.push({
      provider, externalId: route.externalId, name: route.name, grade: grade ?? (typeof route.grade === 'string' ? route.grade : ''),
      ...(readOnly ? { readOnly: true, kind: route.kind } : {}),
      location: areas.map(area => area.name).filter(Boolean).join(' / '),
      point: point(coords) ?? null, areaPoint: !exact && !!coords,
      ...(guide ? { guide: labels } : {})
    });
    seen.add(route.externalId);
  }
  if (routes.length < candidates.length) notice += ' Duplicate or unsupported routes omitted. Only rock YDS routes can be added.';
  return { routes, notice };
}

export async function lookup(input, fetchFn = fetch, signal = AbortSignal.timeout(30000)) {
  const request = (url, options) => fetchFn(url, { ...options, signal });
  if (input.action === 'kaya') {
    if (!usable(input.name)) throw Error('Invalid climb name');
    const adapter = new KayaCatalogueAdapter(request, async () => null);
    const source = await adapter.search({ providerId: 'kaya', name: input.name.trim(), externalId: null,
      sourceUrl: null, setting: 'outdoor', kind: null, locations: [] });
    return routesForMap('kaya', source.candidates.filter(candidate => candidate.setting === 'outdoor'),
      source.complete ? 'KAYA results · outdoor climbs.' : 'Partial KAYA results. Search may not include every matching climb.');
  }
  if (input.action === 'logbook') {
    if (typeof input.key !== 'string' || !input.key.trim() || !Number.isSafeInteger(input.page) || input.page < 1)
      throw Error('Invalid logbook request');
    const client = new TheCragLogbookClient(request, input.key.trim());
    const { ascents, page, perPage, numberAscents } = await client.fetchPage(input.page);
    // No notes, account identifiers, ascent dates or fallback public searches.
    return routesForMap('thecrag', ascents.map(({ route }) => ({
      externalId: route.id, name: route.name, kind: 'route', locations: [],
      grade: route.grade?.trim().replace(/^YDS(?:\s*:\s*|\s+)/i, '')
    })), `Private logbook · page ${page} of ${Math.max(1, Math.ceil(numberAscents / perPage))}. Enter a point for each selected route.`);
  }
  const search = new ClimbingCatalogueSearch([
    new MountainProjectCatalogueAdapter(request), new OpenBetaCatalogueAdapter(request)
  ]);
  if (input.action === 'routes') {
    if (!providers.has(input.provider) || typeof input.id !== 'string' || input.id.length > 64) throw Error('Invalid area');
    const result = await search.getAreaRoutes(input.provider, input.id);
    if (result.status !== 'ok') throw Error('Lookup unavailable');
    return routesForMap(input.provider, result.candidates,
      result.complete ? 'Direct routes.' : 'Partial results. Large areas and subareas may need a more specific search.');
  }
  const nearby = input.action === 'nearby';
  if (!nearby && (input.action !== 'areas' || !usable(input.name))) throw Error('Invalid area search');
  const results = nearby ? await search.searchNearby(input.lat, input.lon, input.radius) : await search.searchAreas(input.name);
  const areas = [], notices = [];
  for (const result of results) {
    const provider = result.providerId;
    if (result.status === 'unsupported') continue;
    if (result.status === 'failed') {
      notices.push(providers.get(provider) + ' unavailable. Try again later.');
      continue;
    }
    notices.push(providers.get(provider) + (result.complete ? ' · ' : ' · partial · ') + result.areas.length);
    for (const area of result.areas) areas.push({
      provider, id: area.externalId, name: area.name, location: area.ancestors.join(' / '), point: point(area.coordinates)
    });
  }
  return { areas, notice: notices.join(' · ') };
}

// Only the local Routes page can initiate requests. No static file tree or arbitrary upstream URLs.
export function catalogueServer(html, fetchFn) {
  return createServer(async (req, res) => {
    const host = '127.0.0.1:' + req.socket.localPort;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    if (req.headers.host !== host) return res.writeHead(403).end();
    if (req.method === 'GET' && req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
    if (req.method !== 'POST' || req.url !== '/catalogue' || req.headers.origin !== 'http://' + host ||
        req.headers['content-type'] !== 'application/json') return res.writeHead(403).end();
    res.setHeader('Content-Type', 'application/json');
    try {
      let text = '';
      req.setEncoding('utf8');
      for await (const part of req) {
        text += part;
        if (text.length > 4096) return res.writeHead(413).end(JSON.stringify({ error: 'Request too large.' }));
      }
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
      res.end(JSON.stringify(await lookup(JSON.parse(text), fetchFn, signal)));
    } catch (error) {
      // Never forward transport errors or upstream bodies, which may contain private data.
      const message = error instanceof TheCragAccessError ? error.message :
        'Cannot load results. Check your inputs, connection and provider access, then retry.';
      res.writeHead(400).end(JSON.stringify({ error: message }));
    }
  });
}
