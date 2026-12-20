import { savePaused, clearPaused } from '../setting/in-progress.js';
import { receiveLive, clearLive, isLiveTab } from '../setting/live.js';
import { BaseSideService } from '@zeppos/zml/base-side';
import { readActivity } from '../common/activity.js';
import { saveClimb, readPlan, readHistory, saveMemo, readSchedule } from '../common/companion.js';
import { routeCatalog } from '../common/outdoor.js';
import { downloadAreas, validateArea } from '../common/areas.js';
import { readArea, readSectors, readSector, requestKey, resultsKey, statusKey } from '../setting/areas.js';
import { readLibrary, readWorkout, readPreferences } from '../common/training.js';

AppSideService(BaseSideService({
  onRequest(req, reply) {
    if (req && req.method === 'climbLive') { reply(null, receiveLive(this, req.frame)); return; }
    if (!req || !['saveClimb', 'climbPlan', 'climbRoutes', 'climbArea', 'climbLibrary', 'climbWorkout', 'climbGrades', 'climbMemo', 'climbSectors', 'climbSector', 'climbActivity', 'climbPaused', 'climbSchedule'].includes(req.method)) return;
    try {
      let data;
      if (req.method === 'saveClimb') {
        data = saveClimb(this.settings, req.session);
        try { clearPaused(this.settings, req.session.startedAt); } catch (_) { /* Final sync remains successful if paused cleanup fails. */ }
      }
      else if (req.method === 'climbPaused') data = savePaused(this.settings, req.session);
      else if (req.method === 'climbSchedule') data = { schedule: readSchedule(this.settings) };
      else if (req.method === 'climbActivity') data = { profile: readActivity(this.settings, req.mode) };
      else if (req.method === 'climbMemo') data = saveMemo(this.settings, req);
      else if (req.method === 'climbRoutes') data = { routes: routeCatalog(readHistory(this.settings)) };
      else if (req.method === 'climbArea') data = { area: readArea(this.settings) };
      else if (req.method === 'climbSectors') data = { sectors: readSectors(this.settings).map(area => ({ name: area.name, count: area.routes.length })) };
      else if (req.method === 'climbSector') data = { area: readSector(this.settings, req.name) };
      else if (req.method === 'climbLibrary') data = { names: readLibrary(this.settings).map(item => item.name) };
      else if (req.method === 'climbWorkout') data = { plan: readWorkout(this.settings, req.name) };
      else if (req.method === 'climbGrades') data = { preferences: readPreferences(this.settings) };
      else data = { plan: readPlan(this.settings) };
      reply(null, data);
    } catch (error) {
      if (req.method === 'saveClimb' && ['full', 'verify'].includes(error.code)) reply(null, { ok: false, reason: error.code });
      else reply({ message: error.message || String(error) });
    }
  },
  onDestroy() { this.liveDestroyed = true; clearLive(this); },
  async onSettingsChange({ key, newValue }) {
    if (key === 'crux.view') { if (!isLiveTab(this.settings)) clearLive(this); return; }
    if (key !== requestKey || !newValue || newValue === 'null' || this.settings.getItem(requestKey) !== newValue) return;
    try {
      const request = JSON.parse(newValue);
      if (!request || typeof request.input !== 'string' || !Number.isFinite(request.nonce)) return;
      // Only explicit Download actions write this request. Never include session or location data.
      const areas = await downloadAreas(request.input, fetch);
      if (this.settings.getItem(requestKey) !== newValue) return;
      if (!Array.isArray(areas) || areas.length < 1 || areas.length > 24) throw new Error('Download must return 1–24 areas');
      this.settings.setItem(resultsKey, JSON.stringify(areas.map(validateArea)));
      this.settings.setItem(statusKey, 'Download complete. Select an area for the watch.');
    } catch (error) {
      if (this.settings.getItem(requestKey) === newValue) this.settings.setItem(statusKey, 'Download failed: ' + (error.message || String(error)));
    }
  },
}));
