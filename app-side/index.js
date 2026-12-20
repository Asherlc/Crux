import './text-encoder.js';
import { uploadSavedFit } from './fit-upload.js';
import { forward } from '../setting/connections.js';
import { savePaused, clearPaused } from '../setting/in-progress.js';
import { receiveLive, clearLive, isLiveTab } from '../setting/live.js';
import { BaseSideService } from '@zeppos/zml/base-side';
import { readActivity } from '../common/activity.js';
import { saveClimb, readPlan, readHistory, saveMemo, readSchedule } from '../common/companion.js';
import { routeCatalog } from '../common/outdoor.js';
import { downloadAreas, validateArea } from '../common/areas.js';
import { readArea, readSectors, readSector, readDestination, writeDestination, destinationKey, regionDownloadedAtKey, requestKey, resultsKey, statusKey } from '../setting/areas.js';
import { readLibrary, readWorkout, readPreferences } from '../common/training.js';

// The watch reply is final even if the optional bridge or settings storage fails.
function connected(service, action, session) {
  try {
    const enabled = role => service.settings.getItem('crux.connection.' + role);
    if (action === 'save' ? enabled('strava') || enabled('webhook') || enabled('archive') : enabled(action)) {
      return forward(service, action, session, fetch);
    }
  } catch (_) {}
}

// Local saves must succeed even when the destination is offline or settings are unavailable.
async function syncFit(service, session) {
  try {
    if (service.settings.getItem('crux.fit.config')) await uploadSavedFit(service, fetch, session);
  } catch (_) { /* The upload queue handles retries independently of watch sync. */ }
}

async function destinationList(service) {
  let saved = readDestination(service.settings);
  if (!saved) return { sectors: [] };
  let cached = false;
  if (saved.autoRefresh && Date.now() - saved.downloadedAt > 24 * 60 * 60 * 1000) {
    const snapshot = service.settings.getItem(destinationKey);
    try {
      let timer;
      let areas;
      try {
        areas = await Promise.race([downloadAreas('OpenBeta region', fetch, saved.point, saved.radiusM), new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Region refresh timed out')), 8000);
        })]);
      } finally { clearTimeout(timer); }
      if (service.settings.getItem(destinationKey) !== snapshot) throw new Error('Destination changed during refresh');
      saved = writeDestination(service.settings, { ...saved, sectors: areas, downloadedAt: Date.now(), revision: saved.revision + 1 });
    } catch (_) {
      if (service.settings.getItem(destinationKey) !== snapshot) throw new Error('Destination changed during refresh');
      cached = true;
    }
    if (!saved) return { sectors: [] };
  }
  return { sectors: saved.sectors.map(area => ({ name: area.name, count: area.routes.length })),
    name: saved.name, revision: saved.revision, cached };
}

AppSideService(BaseSideService({
  onInit() { syncFit(this); },
  onRequest(req, reply) {
    if (req?.method === 'climbSectors' && req.destination === true) {
      destinationList(this).then(data => reply(null, data), error => reply({ message: error.message || String(error) }));
      return;
    }
    if (req?.method === 'climbSector' && Object.prototype.hasOwnProperty.call(req, 'revision')) {
      try {
        const saved = readDestination(this.settings);
        if (!Number.isSafeInteger(req.revision) || req.revision < 1 || !saved || saved.revision !== req.revision || typeof req.name !== 'string') throw new Error('Destination changed. Refresh the sector list.');
        reply(null, { area: saved.sectors.find(area => area.name === req.name) || null });
      } catch (error) { reply({ message: error.message || String(error) }); }
      return;
    }
    if (req && req.method === 'climbLive') {
      const response = receiveLive(this, req.frame);
      reply(null, response);
      if (response.watching && this.liveSnapshot?.frame.map?.fix) connected(this, 'member', this.liveSnapshot.frame);
      return;
    }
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
      if (req.method === 'saveClimb') {
        syncFit(this, req.session);
        connected(this, 'save', req.session);
      }
    } catch (error) {
      if (req.method === 'saveClimb' && ['full', 'verify'].includes(error.code)) reply(null, { ok: false, reason: error.code });
      else reply({ message: error.message || String(error) });
    }
  },
  onDestroy() { this.liveDestroyed = true; clearLive(this); },
  async onSettingsChange({ key, newValue }) {
    if (key === 'crux.fit.retry' && newValue && this.settings.getItem(key) === newValue) return syncFit(this);
    if (key === 'crux.connection.request' && newValue && this.settings.getItem(key) === newValue) {
      try {
        const { role } = JSON.parse(newValue);
        if (['member', 'strava', 'webhook', 'archive', 'feed'].includes(role)) return connected(this, role);
      } catch {}
      return;
    }
    if (key === 'crux.view') { if (!isLiveTab(this.settings)) clearLive(this); return; }
    if (key !== requestKey || !newValue || newValue === 'null' || this.settings.getItem(requestKey) !== newValue) return;
    try {
      const request = JSON.parse(newValue);
      if (!request || typeof request.input !== 'string' || !Number.isFinite(request.nonce)) return;
      // Only explicit Download actions write this request. Never include session or location data.
      const areas = await downloadAreas(request.input, fetch, request.center, request.radiusM);
      if (this.settings.getItem(requestKey) !== newValue) return;
      if (!Array.isArray(areas) || areas.length < 1 || areas.length > 24) throw new Error('Download must return 1–24 areas');
      this.settings.setItem(resultsKey, JSON.stringify(areas.map(validateArea)));
      const openBeta = !/^https:\/\//i.test(request.input);
      this.settings.setItem('crux.areaRegionNonce', openBeta ? String(request.nonce) : 'null');
      this.settings.setItem(regionDownloadedAtKey, openBeta && request.center && request.radiusM ? String(Date.now()) : '');
      this.settings.setItem(statusKey, 'Download complete. Select an area for the watch.' + (request.center ? ' Coverage may be partial; nearest matching crags were included first.' : ''));
    } catch (error) {
      if (this.settings.getItem(requestKey) === newValue) this.settings.setItem(statusKey, 'Download failed: ' + (error.message || String(error)));
    }
  },
}));
