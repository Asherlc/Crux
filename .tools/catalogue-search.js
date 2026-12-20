import { ClimbingCatalogueSearch } from '@dofek/climbing-catalogue';
import { MountainProjectCatalogueAdapter } from '@dofek/climbing-catalogue/mountain-project';
import { OpenBetaCatalogueAdapter } from '@dofek/climbing-catalogue/openbeta';

export function catalogueSearch(request) {
  return new ClimbingCatalogueSearch([
    new MountainProjectCatalogueAdapter(request), new OpenBetaCatalogueAdapter(request)
  ]);
}
