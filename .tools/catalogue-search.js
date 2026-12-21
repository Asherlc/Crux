import { ClimbingCatalogueSearch } from '@dofek/climbing-catalogue';
import { MountainProjectCatalogueAdapter } from '@dofek/climbing-catalogue/mountain-project';
import { OpenBetaCatalogueAdapter } from '@dofek/climbing-catalogue/openbeta';

export function catalogueSearch(request) {
  return new ClimbingCatalogueSearch([
    new MountainProjectCatalogueAdapter(request), new OpenBetaCatalogueAdapter(request)
  ]);
}

// The bundled adapters validate the requested area and its direct climbs, but
// omit child links from their public result. Keep those links on name downloads
// only. Each lookup owns its response so concurrent providers cannot mix IDs.
export async function catalogueBranch(request, providerId, id) {
  let children = [];
  const search = catalogueSearch(async (url, options) => {
    const body = providerId === 'openbeta' && JSON.parse(options.body);
    const graph = body && body.query.includes('CatalogueParentContext');
    if (graph) {
      body.query = body.query.replace(/area\(uuid:\$uuid\)\s*\{/, '$& children { uuid } ');
      options = { ...options, body: JSON.stringify(body) };
    }
    const response = await request(url, options);
    const data = await response.json();
    if (graph && Array.isArray(data?.data?.area?.children)) {
      children = data.data.area.children.map(child => child?.uuid).filter(id => typeof id === 'string');
    }
    if (providerId === 'mountain-project' && Array.isArray(data?.children)) {
      children = data.children.filter(child => child?.type === 'Area' && Number.isSafeInteger(child.id)).map(child => String(child.id));
    }
    return { ok: response.ok, json: async () => data };
  });
  const result = await search.getAreaRoutes(providerId, id);
  return { ...result, children: result.status === 'ok' ? children : [] };
}
