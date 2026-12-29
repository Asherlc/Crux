import './text-encoder.js';
import { syncDofek } from '../setting/dofek.js';
import { uploadSavedFit } from './fit-upload.js';
import { forward } from '../setting/connections.js';
import { savePaused, clearPaused } from '../setting/in-progress.js';
import { receiveLive, clearLive, isLiveTab } from '../setting/live.js';
import { BaseSideService } from '@zeppos/zml/base-side';
import { readActivity } from '../common/activity.js';
import { saveClimb, readHistory } from '../common/companion.js';
import { routeCatalog, validFix } from '../common/outdoor.js';
import { validateArea } from '../common/areas.js';
import { downloadAreas, findProblems, findRoutes, discoverNearbyAreas, downloadSelectedArea } from './catalogue.js';
import { readArea, readSectors, readSector, readDestination, writeDestination, destinationKey, regionDownloadedAtKey, requestKey, resultsKey, statusKey, nearbyQueryKey, nearbyResultKey, saveSectors, saveRouteLinks } from '../setting/areas.js';
import { catalogueFetch } from '../common/catalogue-access.js';

// Keep the watch fix and provider IDs in memory. Settings only needs display values.
async function nearbyAreas(service, raw) {
  const storage = service.settings;
  const current = () => !service.liveDestroyed && storage.getItem(nearbyQueryKey) === raw;
  // settings clears the query on tab exit, and the service can miss the initial tab change
  if (storage.getItem(nearbyQueryKey) !== raw) return;
  if (service.locating) {
    try { service.call({ method: 'climbCancelAreaFix' }); } catch (_) { /* The watch also times out. */ }
    service.locating = null;
  }
  const previous = service.nearby;
  service.nearby = null;
  if (!raw || !current()) return;
  const { nonce, radiusM, reuse, center: entered } = JSON.parse(raw);
  if (!Number.isSafeInteger(nonce) || ![250, 1000, 5000].includes(radiusM)) return;
  const display = value => storage.setItem(nearbyResultKey, JSON.stringify({ nonce, ...value }));
  try {
    let center = entered;
    if (!center) {
      if (storage.getItem('crux.nearbyGPS') !== 'true') return;
      if (previous && previous.nonce === reuse && !previous.manual) center = previous.center;
      else {
        try {
          service.locating = nonce;
          const response = await service.request({ method: 'climbAreaFix' }, { timeout: 35000 });
          center = response.point;
        } catch (_) { throw Error('Open Crux on your watch and retry, or search by name or coordinates.'); }
        finally { if (service.locating === nonce) service.locating = null; }
      }
    }
    if (!current()) return;
    if (!validFix(center)) throw Error('No valid location. Try again or enter coordinates.');
    display({ message: 'Finding nearby areas…' });
    const areas = await discoverNearbyAreas({ center, radiusM }, catalogueFetch(fetch, storage));
    if (!current()) return;
    service.nearby = { nonce, center, areas, manual: !!entered };
    display({ areas: areas.map(({ name, metres, bearing }) => ({ name, metres: Math.round(metres), bearing: Math.round(bearing) })) });
  } catch (error) {
    if (current()) display({ message: error.message || 'Nearby search failed. Try again.' });
  }
}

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
async function syncUploads(service) {
  try {
    if (service.settings.getItem('crux.dofek')) syncDofek(service.settings, fetch);
    if (service.settings.getItem('crux.fit.config')) await uploadSavedFit(service, fetch);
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
        areas = await Promise.race([downloadAreas('Catalogue region', catalogueFetch(fetch, service.settings), saved.point, saved.radiusM), new Promise((_, reject) => {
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
  onInit() {
    try { this.settings.removeItem('crux.connection.member'); } catch (_) {}
    try { this.settings.removeItem('crux.connection.member.status'); } catch (_) {}
    syncUploads(this);
  },
  onRequest(req, reply) {
    if (req?.method === 'climbProblems' || req?.method === 'findRoutes') {
      const routes = req.method === 'findRoutes';
      const hasName = Object.prototype.hasOwnProperty.call(req, 'name');
      const hasCenter = Object.prototype.hasOwnProperty.call(req, 'center');
      try {
        if (hasName === hasCenter || (routes && hasCenter)) throw new Error('Invalid climb lookup');
        if (hasName && (typeof req.name !== 'string' || req.name.trim().length < 3 || req.name.trim().length > 60)) throw new Error('Invalid climb name');
        if (hasCenter && (!validFix(req.center) || Object.keys(req.center).length !== 2)) throw new Error('Invalid center');
        const query = hasName ? { name: req.name.trim() } : { center: req.center };
        const lookup = routes ? findRoutes : findProblems;
        lookup(query, catalogueFetch(fetch, this.settings))
          .then(rows => reply(null, routes ? { routes: rows } : { problems: rows }), error => reply({ message: error.message || String(error) }));
      } catch (error) { reply({ message: error.message || String(error) }); }
      return;
    }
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
      return;
    }
    if (!req || !['saveClimb', 'climbRoutes', 'climbArea', 'climbSectors', 'climbSector', 'climbActivity', 'climbPaused'].includes(req.method)) return;
    try {
      let data;
      if (req.method === 'saveClimb') {
        data = saveClimb(this.settings, req.session);
        try { clearPaused(this.settings, req.session.startedAt); } catch (_) { /* Final sync remains successful if paused cleanup fails. */ }
      }
      else if (req.method === 'climbPaused') data = savePaused(this.settings, req.session);
      else if (req.method === 'climbActivity') data = { profile: readActivity(this.settings, req.mode) };
      else if (req.method === 'climbRoutes') data = { routes: routeCatalog(readHistory(this.settings)) };
      else if (req.method === 'climbArea') data = { area: readArea(this.settings) };
      else if (req.method === 'climbSectors') data = { sectors: readSectors(this.settings).map(area => ({ name: area.name, count: area.routes.length })) };
      else if (req.method === 'climbSector') data = { area: readSector(this.settings, req.name) };
      reply(null, data);
      if (req.method === 'saveClimb') {
        syncUploads(this);
        connected(this, 'save', req.session);
      }
    } catch (error) {
      if (req.method === 'saveClimb' && ['full', 'verify'].includes(error.code)) reply(null, { ok: false, reason: error.code });
      else reply({ message: error.message || String(error) });
    }
  },
  onDestroy() { this.liveDestroyed = true; this.nearby = null; clearLive(this); },
  async onSettingsChange({ key, newValue }) {
    if (key === 'crux.dofek.retry' && newValue) return syncDofek(this.settings, fetch, true);
    if (key === 'crux.fit.retry' && newValue && this.settings.getItem(key) === newValue) return uploadSavedFit(this, fetch);
    if (key === 'crux.connection.request' && newValue && this.settings.getItem(key) === newValue) {
      try {
        const { role } = JSON.parse(newValue);
        if (['strava', 'webhook', 'archive'].includes(role)) return connected(this, role);
      } catch {}
      return;
    }
    if (key === 'crux.view') { if (!isLiveTab(this.settings)) clearLive(this); return; }
    if (key === 'crux.nearbyQuery') return nearbyAreas(this, newValue);
    if (key !== requestKey || !newValue || newValue === 'null' || this.settings.getItem(requestKey) !== newValue) return;
    try {
      const request = JSON.parse(newValue);
      if (!request || typeof request.input !== 'string' || !Number.isFinite(request.nonce)) return;
      let areas;
      if (request.nearby) {
        const { index, nonce } = request.nearby;
        const area = this.nearby?.nonce === nonce && this.nearby?.areas[index];
        if (!area || area.name !== request.input) throw Error('Refresh nearby areas and select again.');
        areas = await downloadSelectedArea(area, catalogueFetch(fetch, this.settings), true);
      } else areas = await downloadAreas(request.input, catalogueFetch(fetch, this.settings), request.center, request.radiusM, true);
      if (this.settings.getItem(requestKey) !== newValue) return;
      if (!Array.isArray(areas) || areas.length < 1 || areas.length > 24) throw new Error('Download must return 1–24 areas');
      const links = areas.map(area => area?.links || []);
      const areaDetails = areas.map(area => area?.areaDetails || []);
      const cleanAreas = areas.map(area => validateArea(area?.raw || area));
      const resultsJson = JSON.stringify(cleanAreas);
      this.settings.setItem(resultsKey, resultsJson);
      saveRouteLinks(this.settings, request.nonce, cleanAreas, links, areaDetails);
      const catalogue = !/^https:\/\//i.test(request.input);
      this.settings.setItem('crux.areaRegionNonce', catalogue ? String(request.nonce) : 'null');
      this.settings.setItem(regionDownloadedAtKey, catalogue && request.center && request.radiusM ? String(Date.now()) : '');
      if (request.nearby) {
        try {
          saveSectors(this.settings, cleanAreas);
        } catch (error) {
          this.settings.setItem(statusKey, 'Downloaded for review. ' + error.message);
          return;
        }
        this.settings.setItem(statusKey, 'Downloaded to phone. On watch, open Settings → Offline areas → From phone.');
        let saved = 0;
        for (const area of cleanAreas) {
          if (this.liveDestroyed || this.settings.getItem(requestKey) !== newValue) return;
          try {
            const result = await this.request({ method: 'climbSaveNearby', area }, { timeout: 15000 });
            if (!result?.saved) break;
            saved++;
          } catch (_) { break; }
        }
        if (this.settings.getItem(requestKey) === newValue) this.settings.setItem(statusKey, saved === areas.length
          ? 'Downloaded to phone. On watch, open Settings → Offline areas → From phone to check the sector.'
          : 'Downloaded to phone. On watch, open Settings → Offline areas → From phone to download or retry the sector.');
        return;
      }
      this.settings.setItem(statusKey, 'Download complete. Review results and choose Download to phone to add a sector to the phone library.' + (request.center ? ' Coverage may be partial; nearest matching crags were included first.' : ''));
    } catch (error) {
      if (this.settings.getItem(requestKey) === newValue) this.settings.setItem(statusKey, 'Download failed: ' + (error.message || String(error)));
    }
  },
}));
