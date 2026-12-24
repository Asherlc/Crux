import { ClimbingCatalogue } from '@dofek/climbing-catalogue/catalogue';
import { ClimbingCatalogueSearch } from '@dofek/climbing-catalogue';
import { KayaCatalogueAdapter } from '@dofek/climbing-catalogue/kaya';
import { MountainProjectCatalogueAdapter } from '@dofek/climbing-catalogue/mountain-project';
import { OpenBetaCatalogueAdapter } from '@dofek/climbing-catalogue/openbeta';
import { TheCragApiCatalogueAdapter, TheCragCatalogueAdapter } from '@dofek/climbing-catalogue/thecrag';
import { VerticalLifeCatalogueAdapter } from '@dofek/climbing-catalogue/vertical-life';

const kayaEndpoint = 'https://kaya-beta.kayaclimb.com/graphql';

// Remove this cap when @dofek/climbing-catalogue stops requesting count 100.
// Live KAYA rejects CatalogueLocationClimbs count 100 with Count Limit Exceeded.
function kayaCatalogueRequest(request) {
  return async (url, options = {}) => {
    if (String(url) === kayaEndpoint && typeof options.body === 'string') {
      try {
        const payload = JSON.parse(options.body);
        if (typeof payload?.query === 'string' && payload.query.includes('query CatalogueLocationClimbs') &&
            payload.variables && Number.isFinite(payload.variables.count) && payload.variables.count > 25) {
          options = { ...options, body: JSON.stringify({ ...payload, variables: { ...payload.variables, count: 25 } }) };
        }
      } catch { /* Leave a non-JSON KAYA body unchanged. */ }
    }
    return request(url, options);
  };
}

function credentialsOf(request) {
  return request?.catalogueCredentials || { theCragMode: 'web' };
}

function phoneAdapters(request) {
  const credentials = credentialsOf(request);
  const adapters = [
    new MountainProjectCatalogueAdapter(request),
    new OpenBetaCatalogueAdapter(request),
    new KayaCatalogueAdapter(kayaCatalogueRequest(request), async () => credentials.kayaToken || null),
    new VerticalLifeCatalogueAdapter(request)
  ];
  if (credentials.theCragMode === 'api') {
    if (credentials.theCragKey) adapters.push(new TheCragApiCatalogueAdapter({ request, environment: 'production' }));
  } else adapters.push(new TheCragCatalogueAdapter({ request, environment: 'production' }));
  return adapters;
}

export function catalogueSearch(request) {
  return new ClimbingCatalogue({ adapters: phoneAdapters(request) });
}

export function catalogueMatcher(request) {
  return new ClimbingCatalogueSearch([
    new MountainProjectCatalogueAdapter(request), new OpenBetaCatalogueAdapter(request)
  ]);
}

export function phoneCatalogueMatcher(request) {
  return new ClimbingCatalogueSearch(phoneAdapters(request));
}
