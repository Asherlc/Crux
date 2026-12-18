import { BaseSideService } from '@zeppos/zml/base-side';
import { saveClimb, readPlan, readHistory } from '../common/companion.js';
import { routeCatalog } from '../common/outdoor.js';

AppSideService(BaseSideService({
  onRequest(req, reply) {
    if (!req || !['saveClimb', 'climbPlan', 'climbRoutes'].includes(req.method)) return;
    try {
      let data;
      if (req.method === 'saveClimb') data = saveClimb(this.settings, req.session);
      else if (req.method === 'climbRoutes') data = { routes: routeCatalog(readHistory(this.settings)) };
      else data = { plan: readPlan(this.settings) };
      reply(null, data);
    } catch (error) {
      reply({ message: error.message || String(error) });
    }
  },
}));
