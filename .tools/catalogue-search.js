import { ClimbingCatalogue } from '@dofek/climbing-catalogue/catalogue';
import { ClimbingCatalogueSearch } from '@dofek/climbing-catalogue';
import { KayaCatalogueAdapter } from '@dofek/climbing-catalogue/kaya';
import { MountainProjectCatalogueAdapter } from '@dofek/climbing-catalogue/mountain-project';
import { OpenBetaCatalogueAdapter } from '@dofek/climbing-catalogue/openbeta';
import { TheCragApiCatalogueAdapter, TheCragCatalogueAdapter } from '@dofek/climbing-catalogue/thecrag';
import { VerticalLifeCatalogueAdapter } from '@dofek/climbing-catalogue/vertical-life';

function credentialsOf(request) {
  return request?.catalogueCredentials || { theCragMode: 'web' };
}

function phoneAdapters(request) {
  const credentials = credentialsOf(request);
  const adapters = [
    new MountainProjectCatalogueAdapter(request),
    new OpenBetaCatalogueAdapter(request),
    new KayaCatalogueAdapter(request, async () => credentials.kayaToken || null),
    new VerticalLifeCatalogueAdapter(request)
  ];
  if (['api', 'both'].includes(credentials.theCragMode) && credentials.theCragKey)
    adapters.push(new TheCragApiCatalogueAdapter({ request: request.forTheCragMode?.('api') || request, environment: 'production' }));
  if (['web', 'both'].includes(credentials.theCragMode))
    adapters.push(new TheCragCatalogueAdapter({ request: request.forTheCragMode?.('web') || request, environment: 'production' }));
  return adapters;
}

export function catalogueSearch(request) {
  const adapters = phoneAdapters(request);
  return { catalogue: new ClimbingCatalogue({ adapters }), adapterCount: adapters.length };
}

export function catalogueMatcher(request) {
  return new ClimbingCatalogueSearch([
    new MountainProjectCatalogueAdapter(request), new OpenBetaCatalogueAdapter(request)
  ]);
}

export function phoneCatalogueMatcher(request) {
  return new ClimbingCatalogueSearch(phoneAdapters(request));
}
