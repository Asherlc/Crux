// Load the area bundle's atob polyfill before the adapters initialize in JavaScriptCore.
import './watch-regions.js';
import { catalogueRequest, findRoutes, findProblems } from './area-download.js';
import { catalogueSearch } from './catalogue-search.js';

export { downloadAreas, discoverNearbyAreas, downloadSelectedArea, findProblems, findRoutes } from './area-download.js';

export async function routeLinks({ name, sources }, fetchFn) {
  if (!sources.length) return [];
  const request = catalogueRequest(fetchFn);
  const { catalogue } = catalogueSearch(request);
  const { climbs } = await catalogue.searchClimbs(name);
  // Names are ambiguous. Only trust a single catalogue group containing a known native ID.
  const matches = climbs.filter(group => group.sources.some(({ attribution }) =>
    sources.some(source => source.providerId === attribution.providerId && source.externalId === attribution.externalId)));
  return matches.length === 1 ? matches[0].sources.map(source => source.attribution) : [];
}

// Each watch lookup runs in its own QuickJS context. Swift runs pending jobs
// between batches, then supplies the response bodies in request order.
const pending = [];
let result;

export function startClimbLookup(kind, query) {
  const find = kind === 'boulder' ? findProblems : findRoutes;
  const send = options => new Promise(resolve => pending.push({ options, resolve }));
  find(JSON.parse(query), send).then(
    rows => { result = { rows: rows.map(row => JSON.stringify(row)) }; },
    error => { result = { error: error.message }; }
  );
}

export function lookupStep() {
  return JSON.stringify(result || { requests: pending.map(item => item.options) });
}

export function resolveLookupReplies(json) {
  const bodies = JSON.parse(json);
  pending.splice(0).forEach(({ resolve }, i) =>
    resolve(bodies[i] === null ? { status: 503 } : { body: bodies[i] }));
}
