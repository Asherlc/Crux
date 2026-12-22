import { ClimbingCatalogue } from '@dofek/climbing-catalogue/catalogue';
import { ClimbingCatalogueSearch } from '@dofek/climbing-catalogue';
import { MountainProjectCatalogueAdapter } from '@dofek/climbing-catalogue/mountain-project';
import { OpenBetaCatalogueAdapter } from '@dofek/climbing-catalogue/openbeta';

export function catalogueSearch(request, extraAdapters = []) {
  return new ClimbingCatalogue({ adapters: [
    new MountainProjectCatalogueAdapter(request), new OpenBetaCatalogueAdapter(request), ...extraAdapters
  ] });
}

export function catalogueMatcher(request) {
  return new ClimbingCatalogueSearch([
    new MountainProjectCatalogueAdapter(request), new OpenBetaCatalogueAdapter(request)
  ]);
}
