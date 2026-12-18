import * as ui from '@zos/ui';
import { storage } from './store.js';
import { validateArea } from './areas.js';
import { navigation, returnPath, drawNavigation, formatDistance } from './navigation.js';

const AREA_KEY = 'climb-area';
const C = { white: 0xf4f7fa, cyan: 0x72dce8, muted: 0x9aaaba, coral: 0xff887a };

export const mapViews = {
  openMaps() {
    this.cancelAreaLoad();
    this.stopMapAlert();
    this.mapSettings = false;
    if (this.mapSessionId !== this.session.startedAt) {
      this.mapSessionId = this.session.startedAt;
      this.mapCursors = { approach: 0, track: 0, return: 0 };
      this.mapReturnPath = null;
      this.areaRequest = null;
      this.loadingArea = false;
    }
    this.readAreaCache();
    this.show('maps');
  },
  readAreaCache() {
    if (!this.areaCacheRead) {
      this.areaCacheRead = true;
      try {
        const saved = storage.getItem(AREA_KEY);
        this.mapArea = saved ? validateArea(saved) : null;
      } catch (_) { this.areaNotice = 'Saved area unavailable'; }
    }
  },
  cancelAreaLoad() {
    this.areaRequest = null;
    this.loadingArea = false;
    if (this.areaNotice === 'Loading from phone') this.areaNotice = '';
  },
  mapsView() {
    this.stopMapAlert();
    if (this.mapSettings) { this.mapSettingsView(); return; }
    this.text('MAPS', 36, 25, C.cyan);
    this.text(this.mapArea ? this.mapArea.name.slice(0, 29) : 'No saved area', 72, 19, C.white);
    this.text(this.areaNotice || `Offline maps · ${this.mapHeadingUp ? 'heading-up' : 'north-up'}`, 102, 17, C.muted);
    ['Approach', 'Track', 'Return'].forEach((label, i) => {
      this.button(label, 139 + i * 57, () => this.openMap(label.toLowerCase()));
    });
    this.button(this.loadingArea ? 'Loading…' : 'Load area', 310, () => this.loadArea(), false, 80, 155);
    this.button('Routes', 310, () => { this.cancelAreaLoad(); this.areaRoutePage = 0; this.show('areaRoutes'); }, false, 245, 155);
    this.button('Settings', 367, () => { this.cancelAreaLoad(); this.mapSettings = true; this.render(); }, false, 95, 140);
    this.button('Back', 367, () => { this.cancelAreaLoad(); this.show('gps'); }, false, 245, 140);
  },
  mapSettingsView() {
    this.text('MAP SETTINGS', 50, 24, C.cyan);
    this.text(this.areaNotice || 'Course from recent GPS movement', 94, 17, C.muted);
    this.button(`Approach: ${this.mapReverse ? 'Reverse' : 'Forward'}`, 143, () => {
      this.mapReverse = !this.mapReverse;
      if (this.mapCursors) this.mapCursors.approach = 0;
      this.mapRefreshKey = null;
      this.render();
    });
    this.button(this.mapHeadingUp ? 'Orientation: Heading' : 'Orientation: North', 204, () => {
      this.mapHeadingUp = !this.mapHeadingUp; this.mapRefreshKey = null; this.render();
    });
    this.button(`Deviate alert: ${this.mapDeviateAlert ? 'On' : 'Off'}`, 265, () => {
      this.mapDeviateAlert = !this.mapDeviateAlert; this.stopMapAlert(); this.render();
    });
    this.button('Clear area', 326, () => this.clearArea());
    this.button('Back', 387, () => { this.mapSettings = false; this.render(); }, false, 140, 200);
  },
  stopMapAlert() {
    if (this.mapAlertActive && this.vibrator) { try { this.vibrator.stop(); } catch (_) {} }
    this.mapAlertActive = false;
    this.mapAlertAt = null;
    this.mapOffTrack = false;
  },
  updateMapAlert(fix, now) {
    if (!this.alive || this.view !== 'map' || !this.mapDeviateAlert || !fix || !this.mapOffTrack
        || ['paused', 'finished'].includes(this.session.phase)) { this.stopMapAlert(); return; }
    if (this.mapAlertAt !== null && this.mapAlertAt !== undefined && now - this.mapAlertAt < 60000) return;
    this.mapAlertAt = now;
    if (this.vibrator) {
      try { this.vibrator.stop(); this.vibrator.start(); this.mapAlertActive = true; } catch (_) {}
    }
  },
  async loadArea() {
    if (this.loadingArea) return;
    const sessionId = this.session.startedAt;
    const token = {};
    this.areaRequest = token;
    this.loadingArea = true;
    this.areaNotice = 'Loading from phone';
    this.render();
    const current = () => this.alive && this.session && this.session.startedAt === sessionId && this.areaRequest === token && this.view === 'maps';
    try {
      const reply = await this.request({ method: 'climbArea' }, { timeout: 15000 });
      if (!current()) return;
      if (reply && reply.area == null) {
        this.areaNotice = 'Select area in Zepp';
        return;
      }
      const area = validateArea(reply && reply.area);
      // Commit durable data before replacing the working offline copy.
      storage.setItem(AREA_KEY, JSON.stringify(area));
      this.mapArea = area;
      this.mapRefreshKey = null;
      this.mapDrawKey = null;
      this.areaCacheRead = true;
      this.mapCursors = { ...(this.mapCursors || {}), approach: 0 };
      this.areaNotice = 'Area saved for offline use';
    } catch (_) {
      if (current()) this.areaNotice = 'Load failed · saved area kept';
    } finally {
      if (this.areaRequest === token) {
        this.cancelAreaLoad();
        if (this.alive && this.session && this.session.startedAt === sessionId && this.view === 'maps') this.render();
      }
    }
  },
  clearArea() {
    // Invalidate an in-flight response before clearing the offline copy.
    this.cancelAreaLoad();
    this.mapRefreshKey = null;
    this.mapDrawKey = null;
    try {
      storage.removeItem(AREA_KEY);
      this.mapArea = null;
      this.areaCacheRead = true;
      this.areaRoutePage = 0;
      if (this.mapCursors) this.mapCursors.approach = 0;
      this.areaNotice = 'Saved area cleared';
    } catch (_) { this.areaNotice = 'Could not clear saved area'; }
    this.render();
  },
  areaRoutesView() {
    const routes = this.mapArea ? this.mapArea.routes : [];
    const page = Math.max(0, Math.min(this.areaRoutePage || 0, Math.ceil(routes.length / 3) - 1));
    this.areaRoutePage = page;
    this.text('AREA ROUTES', 37, 24, C.cyan);
    this.text(this.mapArea ? this.mapArea.name.slice(0, 29) : 'No saved area', 75, 19, C.white);
    this.text(this.routeNotice || (this.session.mode === 'Outdoor' && this.session.phase === 'rest' ? 'Choose a route · no GPS needed' : 'Browse · choose at Outdoor rest'), 106, 17, C.muted);
    if (!routes.length) this.text('No routes in saved area', 195, 22, C.muted);
    routes.slice(page * 3, page * 3 + 3).forEach((route, i) => {
      this.button(route.name.slice(0, 26), 143 + i * 76, () => this.chooseRoute(route, true));
      const grades = route.pitches.map(p => `${p.system} ${p.grade}`);
      this.text(grades.join(' / ').slice(0, 37), 193 + i * 76, 16, C.muted);
    });
    this.text(routes.length ? `${page + 1} / ${Math.ceil(routes.length / 3)} · ${routes.length} routes` : 'Load an area from Maps', 369, 17, C.muted);
    if (routes.length > 3) this.button('More', 402, () => { this.areaRoutePage = (page + 1) % Math.max(1, Math.ceil(routes.length / 3)); this.render(); }, false, 130, 105);
    this.button('Back', 402, () => { this.stopMapAlert(); this.show('maps'); }, false, routes.length > 3 ? 245 : 140, routes.length > 3 ? 105 : 200);
  },
  openMap(mode) {
    this.cancelAreaLoad();
    this.mapMode = mode;
    this.mapRefreshKey = null;
    this.mapCursors = this.mapCursors || { approach: 0, track: 0, return: 0 };
    if (mode === 'return' && (!this.mapReturnPath || !this.mapReturnPath.length)) this.mapReturnPath = returnPath(this.session);
    this.mapProfile = false;
    this.show('map');
  },
  restartReturn() {
    this.mapReturnPath = returnPath(this.session);
    this.mapCursors.return = 0;
    this.mapRefreshKey = null;
    this.mapDrawKey = null;
    this.updateMap();
  },
  moveMapWaypoint(delta) {
    const mode = this.mapMode;
    if (mode === 'track' || !this.mapPathLength) return;
    this.mapCursors[mode] = Math.max(0, Math.min(this.mapPathLength - 1, this.mapCursors[mode] + delta));
    this.updateMap();
  },
  mapView() {
    this.text(this.mapMode === 'approach' && this.mapReverse ? 'APPROACH · REVERSE' : this.mapMode.toUpperCase(), 28, 23, C.cyan);
    this.text('', 58, 18, C.white, 'mapStatus');
    this.dynamic.mapCanvas = this.add(ui.widget.CANVAS, { x: 76, y: 90, w: 328, h: 206 });
    this.text('', 265, 14, C.muted, 'mapTopo');
    this.text('', 297, 18, C.white, 'mapSummary');
    this.text('', 324, 16, C.muted, 'mapCue');
    if (this.mapMode !== 'track') {
      const start = this.mapMode === 'return' ? 85 : 140;
      this.button('Prev', 350, () => this.moveMapWaypoint(-1), false, start, 95);
      this.button('Next', 350, () => this.moveMapWaypoint(1), false, start + 105, 95);
      if (this.mapMode === 'return') this.button('Restart', 350, () => this.restartReturn(), false, 295, 100);
    }
    this.button(this.mapProfile ? 'Map' : 'Profile', 402, () => { this.mapProfile = !this.mapProfile; this.render(); }, false, 130, 105);
    this.button('Back', 402, () => { this.stopMapAlert(); this.show('maps'); }, false, 245, 105);
    this.mapRefreshKey = null;
    this.mapDrawKey = null;
    this.mapText = {};
    this.updateMap();
  },
  updateMap() {
    if (!this.alive || this.view !== 'map' || !this.dynamic.mapCanvas) { this.stopMapAlert(); return; }
    const mode = this.mapMode;
    const trace = this.session.trace || [];
    const last = trace[trace.length - 1];
    const fix = this.liveFix();
    const now = Date.now();
    const elapsedSeconds = (now - this.session.startedAt) / 1000;
    const headingRecent = !!last && elapsedSeconds >= last[0] && elapsedSeconds - last[0] <= 20;
    const dataKey = `${mode}|${Boolean(this.mapProfile)}|${trace.length}|${last ? last[0] : ''}|${Boolean(this.mapReverse)}|${Boolean(this.mapHeadingUp)}|${headingRecent}|${this.session.phase}|${this.session.pausedMs || 0}`;
    const key = `${dataKey}|${this.mapCursors[mode]}|${fix ? fix.lat : ''}|${fix ? fix.lon : ''}`;
    if (this.mapRefreshKey === key) { this.updateMapAlert(fix, now); return; }
    const model = navigation({ ...this.session, returnPath: this.mapReturnPath || [] }, this.mapArea,
      fix, mode, this.mapCursors[mode], { reverseApproach: this.mapReverse, headingUp: this.mapHeadingUp, elapsedSeconds });
    this.mapCursors[mode] = model.cursor;
    this.mapPathLength = model.path.length;
    this.mapOffTrack = model.offTrack;
    this.updateMapAlert(model.fix, now);
    this.mapRefreshKey = `${dataKey}|${model.cursor}|${fix ? fix.lat : ''}|${fix ? fix.lon : ''}`;
    const progress = model.climbProgress === null ? '' : ` · ${Math.round(model.climbProgress * 100)}%`;
    const cue = this.mapProfile ? (model.minElevation === null ? model.profileSummary : `${Math.round(model.minElevation)}–${Math.round(model.maxElevation)} m${progress}`)
      : !model.path.length ? `${model.orientationLabel} · no path` : model.remaining === null ? `${model.orientationLabel} · ${model.fix ? 'recorded track' : 'no GPS'}`
        : `${model.orientationLabel} · ${formatDistance(model.remaining)} left`;
    const empty = this.mapProfile && model.minElevation === null ? 'No elevation data available'
      : !this.mapProfile && !model.path.length && !model.trail.length && !model.pins.length && !model.lines.some(l => l.length) && !model.contours.some(c => c.points.length > 1)
        ? mode === 'approach' ? 'Load an approach from Zepp' : mode === 'return' ? 'Record a track before returning' : 'Record GPS positions first' : '';
    if (empty && !this.dynamic.mapEmpty) this.text('', 174, 20, C.muted, 'mapEmpty');
    if (this.dynamic.mapEmpty) this.dynamic.mapEmpty.setProperty(ui.prop.VISIBLE, Boolean(empty));
    const labels = { mapStatus: model.status, mapSummary: this.mapProfile && model.minElevation !== null ? `${formatDistance(model.totalDistance)} · ↑${Math.round(model.ascent)} ↓${Math.round(model.descent)} m` : model.summary, mapCue: cue, mapEmpty: empty, mapTopo: this.mapProfile ? '' : model.contourSummary };
    Object.keys(labels).forEach(key => {
      if (this.mapText[key] !== labels[key] && this.dynamic[key]) this.dynamic[key].setProperty(ui.prop.TEXT, labels[key]);
    });
    this.mapText = labels;
    const drawKey = this.mapProfile ? `${dataKey}|${model.climbProgress}` : this.mapRefreshKey;
    if (drawKey === this.mapDrawKey) return;
    this.mapDrawKey = drawKey;
    this.dynamic.mapCanvas.clear({ x: 0, y: 0, w: 328, h: 206 });
    drawNavigation(this.dynamic.mapCanvas, model, this.mapProfile);
  }
};
