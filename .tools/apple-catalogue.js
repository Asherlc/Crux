// Load the area bundle's atob polyfill before the adapters initialize in JavaScriptCore.
import { catalogueRequest } from './area-download.js';
import { KayaCatalogueAdapter } from '@dofek/climbing-catalogue/kaya';
import { TheCragCatalogueAdapter } from '@dofek/climbing-catalogue/thecrag';
import { catalogueSearch } from './catalogue-search.js';

export { downloadAreas, discoverNearbyAreas, downloadSelectedArea, findProblems } from './area-download.js';

export async function routeLinks({ name, sources }, fetchFn) {
  if (!sources.length) return [];
  const request = catalogueRequest(fetchFn);
  const catalogue = catalogueSearch(request, [
    new KayaCatalogueAdapter(request, async () => null),
    new TheCragCatalogueAdapter({ request, environment: 'production' })
  ]);
  const { climbs } = await catalogue.searchClimbs(name);
  // Names are ambiguous. Only trust a single catalogue group containing a known native ID.
  const matches = climbs.filter(group => group.sources.some(({ attribution }) =>
    sources.some(source => source.providerId === attribution.providerId && source.externalId === attribution.externalId)));
  return matches.length === 1 ? matches[0].sources.map(source => source.attribution) : [];
}
