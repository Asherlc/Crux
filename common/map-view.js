import * as ui from '@zos/ui';
import { storage } from './store.js';
import { validateArea } from './areas.js';
import { navigation, returnPath, drawNavigation } from './navigation.js';

const AREA_KEY = 'climb-area';
const C = { white: 0xf4f7fa, cyan: 0x72dce8, muted: 0x9aaaba, coral: 0xff887a };

export const mapViews = {
  openMaps() {
    this.cancelAreaLoad();
    if (this.mapSessionId !== this.session.startedAt) {
      this.mapSessionId = this.session.startedAt;
      this.mapCursors = { approach: 0, track: 0, return: 0 };
      this.mapReturnPath = null;
      this.areaRequest = null;
      this.loadingArea = false;
    }
    if (!this.areaCacheRead) {
      this.areaCacheRead = true;
      try {
        const saved = storage.getItem(AREA_KEY);
        this.mapArea = saved ? validateArea(saved) : null;
      } catch (_) { this.areaNotice = 'Saved area unavailable'; }
    }
    this.show('maps');
  },
  cancelAreaLoad() {
    this.areaRequest = null;
    this.loadingArea = false;
    if (this.areaNotice === 'Loading from phone') this.areaNotice = '';
  },
  mapsView() {
    this.text('MAPS', 36, 25, C.cyan);
    this.text(this.mapArea ? this.mapArea.name.slice(0, 29) : 'No saved area', 72, 19, C.white);
    this.text(this.areaNotice || 'Offline maps · north-up', 102, 17, C.muted);
    ['Approach', 'Track', 'Return'].forEach((label, i) => {
      this.button(label, 139 + i * 57, () => this.openMap(label.toLowerCase()));
    });
    this.button(this.loadingArea ? 'Loading…' : 'Load area', 310, () => this.loadArea(), false, 80, 155);
    this.button('Routes', 310, () => { this.cancelAreaLoad(); this.areaRoutePage = 0; this.show('areaRoutes'); }, false, 245, 155);
    this.button('Clear area', 367, () => this.clearArea(), false, 95, 140);
    this.button('Back', 367, () => { this.cancelAreaLoad(); this.show('gps'); }, false, 245, 140);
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
    this.button('More', 402, () => { this.areaRoutePage = (page + 1) % Math.max(1, Math.ceil(routes.length / 3)); this.render(); }, false, 130, 105);
    this.button('Back', 402, () => this.show('maps'), false, 245, 105);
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
    this.text(this.mapMode.toUpperCase(), 28, 23, C.cyan);
    this.text('', 58, 18, C.white, 'mapStatus');
    this.dynamic.mapCanvas = this.add(ui.widget.CANVAS, { x: 76, y: 90, w: 328, h: 206 });
    this.text('', 174, 20, C.muted, 'mapEmpty');
    this.text('', 297, 18, C.white, 'mapSummary');
    this.text('', 324, 16, C.muted, 'mapCue');
    if (this.mapMode !== 'track') {
      const start = this.mapMode === 'return' ? 85 : 140;
      this.button('Prev', 350, () => this.moveMapWaypoint(-1), false, start, 95);
      this.button('Next', 350, () => this.moveMapWaypoint(1), false, start + 105, 95);
      if (this.mapMode === 'return') this.button('Restart', 350, () => this.restartReturn(), false, 295, 100);
    }
    this.button(this.mapProfile ? 'Map' : 'Profile', 402, () => { this.mapProfile = !this.mapProfile; this.render(); }, false, 130, 105);
    this.button('Back', 402, () => this.show('maps'), false, 245, 105);
    this.mapRefreshKey = null;
    this.mapDrawKey = null;
    this.mapText = {};
    this.updateMap();
  },
  updateMap() {
    if (!this.alive || this.view !== 'map' || !this.dynamic.mapCanvas) return;
    const mode = this.mapMode;
    const trace = this.session.trace || [];
    const last = trace[trace.length - 1];
    const fix = this.liveFix();
    const dataKey = `${mode}|${Boolean(this.mapProfile)}|${trace.length}|${last ? last[0] : ''}`;
    const key = `${dataKey}|${this.mapCursors[mode]}|${fix ? fix.lat : ''}|${fix ? fix.lon : ''}`;
    if (this.mapRefreshKey === key) return;
    const model = navigation({ ...this.session, returnPath: this.mapReturnPath || [] }, this.mapArea,
      fix, mode, this.mapCursors[mode]);
    this.mapCursors[mode] = model.cursor;
    this.mapPathLength = model.path.length;
    this.mapRefreshKey = `${dataKey}|${model.cursor}|${fix ? fix.lat : ''}|${fix ? fix.lon : ''}`;
    const cue = this.mapProfile ? model.profileSummary : mode === 'track' ? (model.fix ? 'North-up · cyan trail / lime track' : 'North-up · no live GPS fix')
      : !model.path.length ? 'North-up · load or record a path' : model.remaining === null ? 'North-up · no live GPS fix' : `North-up · ${Math.round(model.remaining)} m remaining`;
    const empty = this.mapProfile && model.minElevation === null ? 'No elevation data available'
      : !this.mapProfile && !model.path.length && !model.trail.length && !model.pins.length && !model.lines.some(l => l.length)
        ? mode === 'approach' ? 'Load an approach from Zepp' : mode === 'return' ? 'Record a track before returning' : 'Record GPS positions first' : '';
    const labels = { mapStatus: model.status, mapSummary: model.summary, mapCue: cue, mapEmpty: empty };
    Object.keys(labels).forEach(key => {
      if (this.mapText[key] !== labels[key] && this.dynamic[key]) this.dynamic[key].setProperty(ui.prop.TEXT, labels[key]);
    });
    this.mapText = labels;
    const drawKey = this.mapProfile ? dataKey : this.mapRefreshKey;
    if (drawKey === this.mapDrawKey) return;
    this.mapDrawKey = drawKey;
    this.dynamic.mapCanvas.clear({ x: 0, y: 0, w: 328, h: 206 });
    drawNavigation(this.dynamic.mapCanvas, model, this.mapProfile);
  }
};
