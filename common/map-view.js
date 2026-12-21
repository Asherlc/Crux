import * as ui from '@zos/ui';
import { storage } from './store.js';
import { validateArea } from './areas.js';
import { validFix, rangeTo } from './outdoor.js';
import { navigation, returnPath, returnLimited, drawNavigation, bindMapPan, formatDistance } from './navigation.js';
import { mapPoint, usableProblem } from './watch-gps.js';
import { daylight } from './daylight.js';
import { courseHills } from './hills.js';

const AREA_KEY = 'climb-area';
const APPEARANCE_KEY = 'climb-map-appearance';
const MAP_STYLES = ['Hybrid', 'Landscape', 'Topo'];
const C = { white: 0xf4f7fa, cyan: 0x72dce8, muted: 0x9aaaba, coral: 0xff887a };
const short = (text, max = 28) => {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : text;
};
const sessionId = page => page.session ? page.session.startedAt : null;
const foreground = page => page.alive && !page.focusLost && (typeof page.foreground !== 'function' || page.foreground());
const active = page => foreground(page) && page.session && ['Outdoor', 'Boulder'].includes(page.session.mode)
  && !['paused', 'finished'].includes(page.session.phase);
const currentFix = page => {
  const fix = active(page) && page.gpsEnabled !== false ? page.liveFix() : null;
  return validFix(fix) ? fix : null;
};
const fixKey = fix => fix ? `${fix.lat}|${fix.lon}` : '';
const fixId = (page, fix) => fix ? `${fixKey(fix)}|${Number.isFinite(page.fixAt) ? page.fixAt : ''}` : 'missing';
const viewport = () => ({ zoom: 1, panX: 0, panY: 0 });
const gainLabel = metres => metres === null || !Number.isFinite(metres) ? 'gain unavailable' : `↑${Math.round(metres)} m`;

export const mapViews = {
  prepareMapSession() {
    this.readMapAppearance();
    const id = sessionId(this);
    if (this.mapSessionId === id) return;
    this.readHillAlerts();
    this.endCourse();
    this.closeMapPan();
    this.cancelAreaLoad();
    this.mapSessionId = id;
    this.mapCursors = { approach: 0, track: 0, return: 0 };
    this.mapReturnPath = null;
    this.mapReturnLimited = false;
    this.mapViewport = viewport();
    this.mapRefreshKey = null;
    this.mapDrawKey = null;
  },
  openMaps() {
    this.mapForRoutes = this.view === 'book';
    this.prepareMapSession();
    this.cancelAreaLoad();
    this.closeMapPan();
    this.mapSettings = false;
    this.mapSections = false;
    this.readAreaCache();
    this.show('maps');
  },
  readAreaCache() {
    this.readMapAppearance();
    this.readHillAlerts();
    if (!this.areaCacheRead) {
      this.areaCacheRead = true;
      try {
        const saved = storage.getItem(AREA_KEY);
        this.mapArea = saved ? validateArea(saved) : null;
      } catch (_) { this.areaNotice = 'Saved area unavailable'; }
    }
  },
  cancelAreaLoad() {
    this.mapDaylight = false;
    this.mapAppearanceOpen = false;
    this.mapHills = false;
    this.areaRequest = null;
    this.loadingArea = false;
    if (this.areaNotice === 'Loading from phone') this.areaNotice = '';
  },
  backMaps() {
    if (this.view === 'map' && !this.mapProfile && this.mapViewport && (this.mapViewport.panX || this.mapViewport.panY)) {
      this.mapViewport = { zoom: this.mapViewport.zoom, panX: 0, panY: 0 };
      this.mapDrawKey = null; this.updateMap(); return;
    }
    const fromSettings = this.mapAppearanceOpen || this.mapHills || this.mapDaylight;
    this.cancelAreaLoad();
    this.closeMapPan();
    if (fromSettings) { this.mapSettings = true; this.render(); return; }
    if (this.view === 'map' || this.view === 'areaRoutes') { this.show('maps'); return; }
    if (this.mapSettings || this.mapSections) {
      this.mapSettings = false; this.mapSections = false; this.render(); return;
    }
    if (this.mapForRoutes) {
      this.mapForRoutes = false;
      this.openBook();
    } else this.show(this.session ? 'gps' : 'setupControls');
  },
  mapsView() {
    if (this.mapAppearanceOpen) { this.mapAppearanceView(); return; }
    if (this.mapDaylight) { this.daylightView(); return; }
    if (this.mapHills) { this.hillsView(); return; }
    if (this.mapSettings) { this.mapSettingsView(); return; }
    if (this.mapSections) { this.mapSectionsView(); return; }
    if (this.mapForRoutes) {
      const origin = mapPoint(this);
      this.text('CHOOSE ON MAP', 44, 25, C.cyan);
      this.text(short(this.areaNotice || origin?.label || 'No map loaded', 33), 88, 17, C.muted);
      let y = 135;
      if (this.mapArea) {
        this.button('Map locations', y, () => this.openPlaces('crags'), true);
        this.button('Preview map', y + 58, () => this.openMap('approach'));
        y += 116;
      }
      this.button('Browse areas', y, () => this.openPlaces('sectors'), !this.mapArea);
      this.button(this.loadingArea ? 'Loading…' : 'Load map from phone', y + 58, () => this.loadArea());
      this.button('Back', y + 116, () => this.backMaps(), false, 140, 200);
      return;
    }
    this.text('MAPS', 36, 25, C.cyan);
    this.text(this.mapArea ? short(this.mapArea.name) : 'No saved area', 72, 19, C.white);
    const gpsOff = this.session ? this.gpsEnabled === false : !this.setup || !this.setup.gpsEnabled;
    this.text(this.areaNotice || this.mapNotice || (gpsOff ? 'GPS off · enable in Setup / GPS' : `Offline maps · ${this.mapHeadingUp ? 'heading-up' : 'north-up'}`), 102, 17, C.muted);
    if (!this.session) {
      this.button('Approach', 139, () => this.openMap('approach'), false, this.mapTarget ? 80 : 78, this.mapTarget ? 155 : 324);
      if (this.mapTarget) this.button('Track', 139, () => this.openMap('track'), false, 245, 155);
      const routes = this.mapArea && this.mapArea.routes.length;
      this.button('Sections', 196, () => this.openSections(), false, routes ? 80 : 78, routes ? 155 : 324);
      if (routes) {
        const setup = this.setup, area = this.mapArea;
        this.button('Routes', 196, () => {
          if (!this.alive || this.focusLost || this.view !== 'maps' || this.session || this.setup !== setup || this.mapArea !== area) return;
          this.cancelAreaLoad(); this.areaRoutePage = 0; this.show('areaRoutes');
        }, false, 245, 155);
      }
      this.button(`Follow at start: ${this.setup && this.setup.followCourse ? 'On' : 'Off'}`, 253, () => {
        if (!this.setup || !this.mapArea || !this.mapArea.approach.length) { this.areaNotice = 'Load an approach first'; this.render(); return; }
        this.setup.followCourse = !this.setup.followCourse;
        this.render();
      });
      this.button(this.loadingArea ? 'Loading…' : 'Load area', 310, () => this.loadArea(), false, 80, 155);
      this.button('Settings', 310, () => this.openMapSettings(), false, 245, 155);
      this.button('Search crags', 367, () => this.openPlaces(), false, 95, 140, 20);
      this.button('Back', 367, () => this.backMaps(), false, 245, 140);
      return;
    }
    this.button('Approach', 139, () => this.openMap('approach'), false, 80, 155);
    this.button('Track', 139, () => this.openMap('track'), false, 245, 155);
    this.button('Return', 196, () => this.openMap('return'), false, 80, 155);
    this.button('Sections', 196, () => this.openSections(), false, 245, 155);
    this.button(this.loadingArea ? 'Loading…' : 'Load area', 253, () => this.loadArea(), false, 80, 155);
    this.button('Routes', 253, () => { this.cancelAreaLoad(); this.areaRoutePage = 0; this.show('areaRoutes'); }, false, 245, 155);
    this.button('Settings', 310, () => this.openMapSettings(), false, this.mapFollowing ? 80 : 140, this.mapFollowing ? 155 : 200);
    if (this.mapFollowing) this.button('End course', 310, () => { this.endCourse(); this.mapNotice = 'Course ended'; this.render(); }, false, 245, 155);
    this.button('Search crags', 367, () => this.openPlaces(), false, 95, 140, 20);
    this.button('Back', 367, () => this.backMaps(), false, 245, 140);
  },
  openMapSettings() { this.cancelAreaLoad(); this.mapSettings = true; this.mapSections = false; this.render(); },
  mapSettingsView() {
    this.text('MAP SETTINGS', 50, 24, C.cyan);
    this.text(this.areaNotice || 'Heading from recent GPS movement', 94, 17, C.muted);
    this.button(`Approach: ${this.mapReverse ? 'Reverse' : 'Forward'}`, 143, () => {
      this.mapReverse = !this.mapReverse;
      if (this.mapCursors) this.mapCursors.approach = 0;
      this.mapSectionPage = 0;
      this.resetMapCourse(); this.render();
    });
    this.button(this.mapHeadingUp ? 'Orientation: Heading' : 'Orientation: North', 204, () => {
      this.mapHeadingUp = !this.mapHeadingUp; this.mapRefreshKey = null; this.mapCourseCache = null; this.render();
    }, false, 80, 190, 16);
    if (['Outdoor', 'Boulder'].includes((this.session || this.setup || {}).mode)) {
      this.button('Daylight', 204, () => {
        if (!foreground(this) || this.view !== 'maps' || !this.mapSettings) return;
        this.cancelAreaLoad(); this.mapSettings = false; this.mapDaylight = true; this.render();
      }, false, 280, 120, 19);
    }
    this.button(`Deviate alert: ${this.mapDeviateAlert ? 'On' : 'Off'}`, 265, () => {
      this.mapDeviateAlert = !this.mapDeviateAlert; this.resetCourseReading(); this.render();
    }, false, 80, 155, 16);
    this.button('Appearance', 265, () => this.openMapAppearance(), false, 245, 155, 20);
    this.button('Clear area', 326, () => this.clearArea(), false, 80, 155);
    this.button('Saved', 326, () => { this.cancelAreaLoad(); this.openSavedCourses(); }, false, 245, 155);
    const outdoor = (this.session || this.setup || {}).mode === 'Outdoor';
    if (outdoor) this.button('Hills', 387, () => this.openHills(), false, 110, 125);
    this.button('Back', 387, () => this.backMaps(), false, outdoor ? 245 : 140, outdoor ? 125 : 200);
  },
  daylightView() {
    const origin = mapPoint(this);
    const sun = origin && daylight(origin.point, Date.now());
    this.text('DAYLIGHT', 42, 25, C.cyan);
    if (sun) {
      this.text(short(origin.label, 23), 85, 18, C.white);
      this.text(sun.sunNext, 127, 28, C.cyan);
      this.text('Sunrise   ' + sun.sunrise, 175, 20, C.white);
      this.text('Sunset   ' + sun.sunset, 212, 20, C.white);
      this.text('Civil dawn   ' + sun.dawn, 249, 19, C.muted);
      this.text('Civil dusk   ' + sun.dusk, 286, 19, C.muted);
      this.text('Watch time · clear horizon', 329, 17, C.muted);
      this.button('Refresh', 382, () => this.render(), false, 100, 135, 19);
    } else {
      this.text(origin ? 'Daylight unavailable' : 'Set a target or load a map', 190, 21, C.white);
      if (!origin) this.text('with a route or approach', 230, 19, C.muted);
    }
    this.button('Back', 382, () => this.backMaps(), false, sun ? 245 : 140, sun ? 135 : 200);
  },
  readMapAppearance() {
    if (this.mapAppearanceRead) return;
    this.mapAppearanceRead = true;
    this.mapAppearance = { style: 'Hybrid', light: false };
    try {
      const raw = storage.getItem(APPEARANCE_KEY);
      if (raw == null) return;
      const value = JSON.parse(raw);
      if (!value || Array.isArray(value) || Object.keys(value).length !== 2 || !MAP_STYLES.includes(value.style) || typeof value.light !== 'boolean') throw Error('Invalid appearance');
      this.mapAppearance = { style: value.style, light: value.light };
    } catch (_) { this.mapAppearanceNotice = 'Saved appearance unavailable'; }
  },
  openMapAppearance() {
    if (!foreground(this) || this.view !== 'maps' || !this.mapSettings || this.mapAppearanceOpen || !['Outdoor', 'Boulder'].includes((this.session || this.setup || {}).mode)) return;
    this.cancelAreaLoad(); this.readMapAppearance(); this.mapAppearanceOpen = true; this.render();
  },
  mapAppearanceView() {
    const session = this.session, setup = this.setup, id = sessionId(this), mode = (session || setup || {}).mode;
    const valid = () => foreground(this) && this.view === 'maps' && this.mapAppearanceOpen &&
      this.session === session && this.setup === setup && sessionId(this) === id && (this.session || this.setup || {}).mode === mode;
    const edit = changes => {
      if (!valid()) return;
      const value = { ...this.mapAppearance, ...changes }, json = JSON.stringify(value);
      try {
        if (storage.setItem(APPEARANCE_KEY, json) === false || storage.getItem(APPEARANCE_KEY) !== json) throw Error('Save failed');
        this.mapAppearance = value; this.mapAppearanceNotice = ''; this.mapDrawKey = null;
      } catch (_) { this.mapAppearanceNotice = 'Appearance not saved · retry'; }
      this.render();
    };
    this.text('MAP APPEARANCE', 48, 24, C.cyan);
    this.button('Style: ' + this.mapAppearance.style, 104, () => edit({ style: MAP_STYLES[(MAP_STYLES.indexOf(this.mapAppearance.style) + 1) % MAP_STYLES.length] }));
    this.button('Color: ' + (this.mapAppearance.light ? 'Light' : 'Dark'), 168, () => edit({ light: !this.mapAppearance.light }));
    this.text('Hybrid · both layers', 234, 17, C.white);
    this.text('Landscape · roads, trails, places', 266, 17, C.muted);
    this.text('Topo · contour lines', 298, 17, C.muted);
    this.text(this.mapAppearanceNotice || (this.mapArea ? 'Uses your saved map' : 'No offline area saved'), 330, 15, C.muted);
    this.button('Back', 379, () => { if (valid()) this.backMaps(); }, false, 140, 200);
  },
  readHillAlerts() {
    if (this.hillAlertsRead) return;
    this.hillAlertsRead = true;
    this.hillAlerts = true;
    try {
      const saved = storage.getItem('climb-hill-alerts');
      if (saved != null && saved !== '') {
        if (saved !== 'true' && saved !== 'false') throw Error('Invalid preference');
        this.hillAlerts = saved === 'true';
      }
    } catch (_) { this.hillNotice = 'Hill alert setting unavailable'; }
  },
  openHills() {
    if (!foreground(this) || this.view !== 'maps' || !this.mapSettings || (this.session || this.setup || {}).mode !== 'Outdoor') return;
    this.cancelAreaLoad();
    this.readHillAlerts();
    this.mapSettings = false; this.mapSections = false;
    this.mapHills = true; this.hillPage = 0;
    this.render();
  },
  hillsView() {
    if ((this.session || this.setup || {}).mode !== 'Outdoor') { this.mapHills = false; this.mapSettings = true; this.mapSettingsView(); return; }
    const session = this.session, setup = this.setup, area = this.mapArea, reverse = this.mapReverse;
    const revision = this.hillRevision = (this.hillRevision || 0) + 1;
    const guard = action => () => {
      if (!foreground(this) || this.view !== 'maps' || !this.mapHills || this.hillRevision !== revision ||
          this.session !== session || this.setup !== setup || this.mapArea !== area || this.mapReverse !== reverse) return;
      action();
    };
    const path = area && area.approach || [];
    const result = courseHills(reverse ? path.slice().reverse() : path);
    const hills = result.hills;
    this.hillPage = Math.max(0, Math.min(this.hillPage || 0, hills.length - 1));
    const hill = hills[this.hillPage];
    const signed = value => `${value > 0 ? '+' : ''}${Math.round(value)} m`;
    this.text(reverse ? 'HILLS · REVERSE' : 'COURSE HILLS', 30, 22, C.cyan);
    this.button(`Hill alerts: ${this.hillAlerts ? 'On' : 'Off'}`, 76, guard(() => {
      const value = String(!this.hillAlerts);
      try {
        if (storage.setItem('climb-hill-alerts', value) === false || storage.getItem('climb-hill-alerts') !== value) throw Error('Save failed');
        this.hillAlerts = value === 'true'; this.hillNotice = '';
      } catch (_) { this.hillNotice = 'Not saved · retry hill alerts'; }
      this.render();
    }), false, 100, 280);
    this.text(result.gain === null
      ? 'Gain / loss unavailable'
      : `Gain ${Math.round(result.gain)} m · Loss ${Math.round(result.loss)} m`, 133, 16, C.white);
    this.text(`Distance ${path.length ? formatDistance(result.distance) : '—'} · Max ${result.maxElevation === null ? '—' : Math.round(result.maxElevation) + ' m'}`, 164, 16, C.white);
    this.text(this.hillNotice || (!path.length ? 'No approach loaded' : result.maxElevation === null ? 'Elevation data unavailable' : result.complete ? 'Progress stays on with GPS' : 'Partial elevation data'), 196, 14, C.muted);
    if (hill) {
      this.text(`${hill.change >= 0 ? 'Up' : 'Down'} ${this.hillPage + 1}/${hills.length} · ${formatDistance(hill.start)}–${formatDistance(hill.end)}`, 226, 16, C.white);
      this.text(`${formatDistance(hill.distance)} · ${signed(hill.change)}`, 258, 16, C.white);
      this.text(`${hill.difficulty} · ${hill.grade > 0 ? '+' : ''}${Math.round(hill.grade * 10) / 10}% avg`, 290, 16, hill.color);
    } else this.text(result.gain === null ? 'No elevation-based preview' : 'No qualifying hills', 258, 19, C.muted);
    if (hills.length > 1) {
      this.button('Previous', 322, guard(() => { this.hillPage = (this.hillPage + hills.length - 1) % hills.length; this.render(); }), false, 80, 155);
      this.button('Next', 322, guard(() => { this.hillPage = (this.hillPage + 1) % hills.length; this.render(); }), false, 245, 155);
    }
    this.button('Back', 387, guard(() => this.backMaps()), false, 140, 200);
  },
  openSections() {
    this.cancelAreaLoad(); this.mapSettings = false; this.mapSections = true; this.mapSectionPage = 0; this.render();
  },
  mapSectionsView() {
    const model = navigation({}, this.mapArea, null, 'approach', 0, { reverseApproach: this.mapReverse });
    const sections = model.sections || [];
    const count = Math.ceil(sections.length / 3);
    const page = Math.max(0, Math.min(this.mapSectionPage || 0, count - 1));
    this.mapSectionPage = page;
    this.text(this.mapReverse ? 'SECTIONS · REVERSE' : 'COURSE SECTIONS', 36, 24, C.cyan);
    this.text(this.mapArea ? short(this.mapArea.name) : 'No saved area', 75, 19, C.white);
    if (!sections.length) this.text('No named waypoints in this area', 180, 20, C.muted);
    sections.slice(page * 3, page * 3 + 3).forEach((section, i) => {
      this.text(short(section.name, 27), 128 + i * 72, 21, C.white);
      this.text(`${formatDistance(section.metres)} · ${gainLabel(section.ascent)}${section.alert ? ' · alert' : ''}`, 162 + i * 72, 16, C.muted);
    });
    this.text(count ? `${page + 1} / ${count} · from course start` : 'Load a pack with named waypoints', 342, 16, C.muted);
    if (count > 1) this.button('More', 370, () => { this.mapSectionPage = (page + 1) % count; this.render(); }, false, 85, 95);
    this.button('Profile', 370, () => { this.mapSections = false; this.openMap('approach', true); }, false, count > 1 ? 190 : 130, 105);
    this.button('Back', 370, () => this.backMaps(), false, count > 1 ? 305 : 245, 95);
  },
  resetMapCourse() {
    this.mapCourseCache = null;
    this.mapPreviewCache = null;
    this.mapJoin = true;
    this.mapManualFix = null;
    this.mapNextWaypoint = null;
    this.mapRefreshKey = null;
    this.mapDrawKey = null;
    this.resetCourseReading();
  },
  endCourse() {
    this.mapFollowing = null;
    this.mapNotice = '';
    this.resetMapCourse();
  },
  startPreparedCourse() {
    const wanted = this.setup && this.setup.followCourse;
    this.prepareMapSession(); this.readAreaCache();
    if (!wanted || !this.session || !['Outdoor', 'Boulder'].includes(this.session.mode) || !this.mapArea || !this.mapArea.approach.length) return;
    this.mapFollowing = 'approach'; this.mapCursors.approach = 0; this.resetMapCourse();
  },
  useMapArea(area) {
    // Write first: an unavailable store must preserve both the area and guidance.
    storage.setItem(AREA_KEY, JSON.stringify(area));
    this.cancelAreaLoad(); this.endCourse();
    this.mapTarget = null; this.mapTargetMode = null;
    this.mapArea = area; this.areaCacheRead = true; this.areaNotice = 'Area saved for offline use';
    this.mapCursors = { ...(this.mapCursors || {}), approach: 0 };
    this.mapSectionPage = 0; this.areaRoutePage = 0; this.mapViewport = viewport();
    if (this.setup) this.setup.followCourse = false;
  },
  async loadArea() {
    if (this.loadingArea) return;
    const id = sessionId(this), token = {};
    this.areaRequest = token; this.loadingArea = true; this.areaNotice = 'Loading from phone'; this.render();
    const current = () => foreground(this) && sessionId(this) === id && this.areaRequest === token && this.view === 'maps';
    try {
      const reply = await this.request({ method: 'climbArea' }, { timeout: 15000 });
      if (!current()) return;
      if (reply && reply.area == null) { this.areaNotice = 'Select area in Zepp'; return; }
      const area = validateArea(reply && reply.area);
      this.useMapArea(area);
      this.areaNotice = 'Area saved for offline use'; this.render();
    } catch (_) {
      if (current()) this.areaNotice = 'Load failed · saved area kept';
    } finally {
      if (this.areaRequest === token) {
        const visible = current(); this.cancelAreaLoad(); if (visible) this.render();
      }
    }
  },
  clearArea() {
    this.cancelAreaLoad();
    try {
      storage.removeItem(AREA_KEY);
      this.mapTarget = null; this.mapTargetMode = null;
      this.endCourse(); this.mapArea = null; this.areaCacheRead = true; this.areaRoutePage = 0;
      if (this.mapCursors) this.mapCursors.approach = 0;
      if (this.setup) this.setup.followCourse = false;
      this.mapViewport = viewport(); this.areaNotice = 'Saved area cleared';
    } catch (_) { this.areaNotice = 'Could not clear saved area'; }
    this.render();
  },
  areaRoutesView() {
    const boulder = this.session && this.session.mode === 'Boulder';
    const routes = boulder ? (this.mapArea ? this.mapArea.routes.filter(usableProblem) : []) : this.rockRoutes(this.mapArea ? this.mapArea.routes : []);
    const page = Math.max(0, Math.min(this.areaRoutePage || 0, Math.ceil(routes.length / 3) - 1));
    this.areaRoutePage = page;
    const revision = this.areaRoutesRevision = (this.areaRoutesRevision || 0) + 1;
    const setup = this.setup, session = this.session, area = this.mapArea;
    this.text(boulder ? 'AREA PROBLEMS' : 'AREA ROUTES', 37, 24, C.cyan);
    this.text(this.mapArea ? short(this.mapArea.name) : 'No saved area', 75, 19, C.white);
    this.text(this.routeNotice || (!this.session ? 'Tap a route to inspect pitches' : this.session.mode === 'Outdoor'
      ? this.session.phase === 'rest' ? 'Choose a route · no GPS needed' : 'Route selection available at rest'
      : boulder ? this.session.phase === 'rest' ? 'Choose problem · no GPS needed' : 'Choose problem at rest' : 'Browse only'), 106, 17, C.muted);
    if (!routes.length) this.text(boulder ? 'No problems in saved area' : 'No routes in saved area', 195, 22, C.muted);
    routes.slice(page * 3, page * 3 + 3).forEach((route, i) => {
      this.button(short(route.name, 26), 143 + i * 76, () => {
        if (!this.alive || this.focusLost || this.view !== 'areaRoutes' || this.areaRoutesRevision !== revision || this.setup !== setup || this.session !== session || this.mapArea !== area || !area.routes.includes(route)) return;
        if (!session) { this.previewGuide(route, 'areaRoutes'); return; }
        if (this.session && ['Outdoor', 'Boulder'].includes(this.session.mode) && this.session.phase === 'rest') this.chooseRoute(route, true);
      });
      const first = route.pitches[0];
      const hint = !session ? (route.pitches.length > 1 ? `${route.pitches.length} pitches · ${first.system} ${first.grade}…` : `Route grade · ${first.system} ${first.grade}`)
        : route.pitches.map(p => `${p.system} ${p.grade}`).join(' / ').slice(0, 37);
      this.text(hint, 193 + i * 76, 16, C.muted);
    });
    this.text(routes.length ? `${page + 1} / ${Math.ceil(routes.length / 3)} · ${routes.length} ${routes.length === 1 ? 'route' : 'routes'}` : 'Load an area from Maps', 369, 17, C.muted);
    if (routes.length > 3) this.button('More', 402, () => { this.areaRoutePage = (page + 1) % Math.ceil(routes.length / 3); this.render(); }, false, 130, 105);
    this.button('Back', 402, () => this.backMaps(), false, routes.length > 3 ? 245 : 140, routes.length > 3 ? 105 : 200);
  },
  openMap(mode, profile = false) {
    this.prepareMapSession(); this.cancelAreaLoad(); this.closeMapPan();
    if (!this.session && mode !== 'approach' && !(mode === 'track' && this.mapTarget && validFix(this.mapTarget.point))) return;
    this.mapPreviewCache = null; this.mapMode = mode; this.mapRefreshKey = null; this.mapDrawKey = null; this.mapViewport = viewport();
    if (mode === 'return' && (!this.mapReturnPath || !this.mapReturnPath.length)) this.captureMapReturn();
    const available = mode === 'return' ? this.mapReturnPath && this.mapReturnPath.length : this.mapArea && this.mapArea.approach.length;
    if (this.session && mode !== 'track') {
      if (available && ['Outdoor', 'Boulder'].includes(this.session.mode)) {
        if (this.mapFollowing !== mode) { this.mapFollowing = mode; this.mapNotice = ''; this.resetMapCourse(); }
      } else this.endCourse();
    }
    this.mapProfile = profile; this.show('map');
  },
  captureMapReturn() {
    this.mapReturnPath = returnPath(this.session);
    this.mapReturnLimited = returnLimited(this.session);
  },
  restartReturn() {
    if (!this.session) return;
    this.captureMapReturn(); this.mapCursors.return = 0;
    this.mapFollowing = this.mapReturnPath.length ? 'return' : null;
    this.mapViewport = viewport(); this.resetMapCourse(); this.render();
  },
  moveMapWaypoint(delta) {
    const mode = this.mapMode;
    if (!this.session || mode === 'track' || !this.mapPathLength) return;
    this.mapCursors[mode] = Math.max(0, Math.min(this.mapPathLength - 1, this.mapCursors[mode] + delta));
    const fix = currentFix(this);
    this.resetMapCourse(); this.mapJoin = false; this.mapManualFix = fixId(this, fix);
    this.updateMap();
  },
  closeMapPan() {
    if (typeof this.mapPanCleanup === 'function') this.mapPanCleanup();
    this.mapPanCleanup = null;
  },
  zoomMap(direction) {
    if (!foreground(this) || this.view !== 'map' || this.mapProfile) return;
    const current = this.mapViewport || viewport();
    const zoom = direction === undefined ? current.zoom >= 32 ? 1 : current.zoom * 2
      : direction > 0 ? Math.min(32, current.zoom * 2) : direction < 0 ? Math.max(1, current.zoom / 2) : current.zoom;
    if (zoom === current.zoom) return;
    this.mapViewport = { zoom, panX: 0, panY: 0 };
    this.mapDrawKey = null; this.updateMap();
  },
  mapView() {
    this.closeMapPan();
    const title = this.mapMode === 'return' && this.mapReturnLimited ? 'RETURN · LIMITED' : this.mapMode === 'approach' && this.mapReverse ? 'APPROACH · REVERSE' : this.mapMode.toUpperCase();
    this.text(title, 11, 20, C.cyan);
    this.text('', 38, 16, C.white, 'mapStatus');
    if (!this.mapProfile && this.mapAppearance.light) this.add(ui.widget.FILL_RECT, { x: 76, y: 68, w: 328, h: 206, color: 0xf1f5ed });
    const canvas = this.add(ui.widget.CANVAS, { x: 76, y: 68, w: 328, h: 206 });
    this.dynamic.mapCanvas = canvas;
    const id = sessionId(this);
    this.mapPanCleanup = bindMapPan(canvas, ui.event, (dx, dy) => {
      if (!foreground(this) || this.view !== 'map' || this.dynamic.mapCanvas !== canvas || sessionId(this) !== id || this.mapProfile || !this.mapViewport || this.mapViewport.zoom === 1) return;
      const v = this.mapViewport;
      this.mapViewport = { zoom: v.zoom, panX: Math.max(-164 * (v.zoom - 1), Math.min(164 * (v.zoom - 1), v.panX + dx)),
        panY: Math.max(-103 * (v.zoom - 1), Math.min(103 * (v.zoom - 1), v.panY + dy)) };
      this.mapDrawKey = null; this.updateMap();
    });
    this.text('', 271, 13, C.muted, 'mapTopo');
    this.text('', 289, 18, C.white, 'mapSummary');
    this.text('', 314, 16, C.muted, 'mapCue');
    const controls = [];
    if (this.session && this.mapMode !== 'track') {
      controls.push(['Prev', () => this.moveMapWaypoint(-1)], ['Next', () => this.moveMapWaypoint(1)]);
      if (this.mapMode === 'return') controls.push(['Restart', () => this.restartReturn()]);
    }
    if (active(this)) controls.push(['Stats', () => { if (active(this)) this.openData('map'); }]);
    if (controls.length) {
      const width = controls.length === 1 ? 160 : controls.length === 4 ? 80 : 100;
      const start = 240 - (controls.length * width + (controls.length - 1) * 5) / 2;
      controls.forEach(([label, action], index) => this.button(label, 345, action, false, start + index * (width + 5), width, 18));
    }
    const row = controls.length ? 399 : 370;
    if (this.mapProfile) {
      this.button('Map', row, () => { this.mapProfile = false; this.render(); }, false, 130, 105);
      this.button('Back', row, () => this.backMaps(), false, 245, 105);
    } else {
      this.button('Profile', row, () => { this.mapProfile = true; this.render(); }, false, controls.length ? 129 : 95, controls.length ? 78 : 90, 18);
      this.button('Zoom', row, () => this.zoomMap(), false, controls.length ? 210 : 195, controls.length ? 71 : 90, 18);
      this.button('Back', row, () => this.backMaps(), false, controls.length ? 284 : 295, controls.length ? 66 : 90, 18);
    }
    this.mapRefreshKey = null; this.mapDrawKey = null; this.mapText = {};
    this.updateMap();
  },
  courseKey(fix, now, full) {
    const s = this.session || {}, mode = this.mapFollowing;
    const base = `${mode}|${this.mapCursors[mode]}|${Boolean(this.mapReverse)}|${Boolean(this.mapJoin)}|${this.mapManualFix || ''}|${fixKey(fix)}`;
    if (!full) return base;
    const trace = s.trace || [], last = trace[trace.length - 1];
    const recent = Boolean(this.mapHeadingUp) && !!last && (now - s.startedAt) / 1000 >= last[0] && (now - s.startedAt) / 1000 - last[0] <= 20;
    const pins = s.gps && s.gps.pins || [];
    return `${base}|full|${trace.length}|${last ? last[0] : ''}|${pins.length}|${Boolean(this.mapHeadingUp)}|${recent}|${s.phase}|${s.pausedMs || 0}`;
  },
  readCourseModel(fix, now, full) {
    if (this.mapManualFix && this.mapManualFix !== fixId(this, fix)) this.mapManualFix = null;
    const key = this.courseKey(fix, now, full);
    if (this.mapCourseCache && this.mapCourseCache.key === key) return this.mapCourseCache.model;
    const s = this.session;
    const source = full ? { ...s, returnPath: this.mapReturnPath || [], returnLimited: this.mapReturnLimited } : { returnPath: this.mapReturnPath || [], returnLimited: this.mapReturnLimited };
    const area = full ? this.mapArea : this.mapArea && { approach: this.mapArea.approach, waypoints: this.mapArea.waypoints };
    const model = navigation(source, area, this.mapManualFix ? null : fix, this.mapFollowing, this.mapCursors[this.mapFollowing],
      { reverseApproach: this.mapReverse, join: !this.mapManualFix && this.mapJoin, follow: !this.mapManualFix,
        headingUp: full && this.mapHeadingUp, elapsedSeconds: full ? (now - s.startedAt) / 1000 : undefined });
    if (this.mapManualFix) { model.fix = fix; model.status = 'Waypoint selected · next GPS'; model.nextWaypoint = null; model.atWaypoint = null; }
    this.mapCursors[this.mapFollowing] = model.cursor;
    if (fix && model.path.length && !model.offTrack && !this.mapManualFix) this.mapJoin = false;
    this.mapNextWaypoint = fix && !this.mapManualFix ? model.nextWaypoint || null : null;
    this.mapCourseCache = { key: this.courseKey(fix, now, full), model };
    return model;
  },
  tickCourse(now = Date.now()) {
    this.prepareMapSession();
    const running = active(this);
    const fix = currentFix(this);
    if (this.mapFollowing && (!fix || !running)) {
      this.mapNextWaypoint = null; this.mapJoin = true;
      if (this.mapCourseCache && this.mapCourseCache.model.fix) this.mapCourseCache = null;
    }
    let model = null;
    if (this.view === 'map') model = this.updateMap(now, fix);
    if (!this.mapFollowing) return;
    if (!running) {
      this.mapNextWaypoint = null; this.mapJoin = true;
      if (!this.mapReadingInterrupted) this.interruptCourseReading();
      this.mapReadingInterrupted = true; return;
    }
    this.mapReadingInterrupted = false;
    if (!fix) {
      this.mapNextWaypoint = null; this.mapJoin = true;
      this.courseReading(null, now); return;
    }
    if (!model || this.mapMode !== this.mapFollowing) model = this.readCourseModel(fix, now, false);
    this.courseReading(this.mapManualFix ? null : model, now);
  },
  updateMap(now = Date.now(), suppliedFix) {
    if (!foreground(this) || this.view !== 'map' || !this.dynamic.mapCanvas) return null;
    const mode = this.mapMode, s = this.session || {}, trace = s.trace || [], last = trace[trace.length - 1];
    const candidate = suppliedFix === undefined ? currentFix(this) : suppliedFix;
    const fix = active(this) && this.gpsEnabled !== false && validFix(candidate) ? candidate : null;
    const recent = Boolean(this.mapHeadingUp) && !!last && (now - s.startedAt) / 1000 >= last[0] && (now - s.startedAt) / 1000 - last[0] <= 20;
    const target = this.mapTarget && validFix(this.mapTarget.point) ? this.mapTarget : null;
    const dataKey = `${mode}|${trace.length}|${last ? last[0] : ''}|${Boolean(this.mapReverse)}|${Boolean(this.mapHeadingUp)}|${recent}|${s.phase}|${s.pausedMs || 0}|${s.gps && s.gps.pins ? s.gps.pins.length : 0}`;
    let model;
    if (this.mapFollowing === mode) model = this.readCourseModel(fix, now, true);
    else {
      const key = `${dataKey}|${this.mapCursors[mode]}|${fixKey(fix)}`;
      if (this.mapPreviewCache && this.mapPreviewCache.key === key) model = this.mapPreviewCache.model;
      else {
        model = navigation({ ...s, returnPath: this.mapReturnPath || [], returnLimited: this.mapReturnLimited }, this.mapArea, fix, mode, this.mapCursors[mode],
          { reverseApproach: this.mapReverse, headingUp: this.mapHeadingUp, elapsedSeconds: (now - s.startedAt) / 1000 });
        this.mapCursors[mode] = model.cursor;
        this.mapPreviewCache = { key: `${dataKey}|${model.cursor}|${fixKey(fix)}`, model };
      }
    }
    this.mapPathLength = model.path.length;
    model.savedPins = (s.gps && s.gps.pins || []).filter(validFix).map(p => [p.lon, p.lat]);
    if (model.mapTarget !== target) this.mapDrawKey = null;
    model.mapTarget = target;
    const v = this.mapViewport || (this.mapViewport = viewport());
    const refreshKey = `${dataKey}|${model.cursor}|${fixKey(fix)}|${Boolean(this.mapProfile)}|${this.mapManualFix || ''}`;
    const appearance = this.mapAppearance;
    const drawKey = `${refreshKey}|${v.zoom}|${v.panX}|${v.panY}|${appearance.style}|${appearance.light}`;
    let scale = this.mapScale;
    if (drawKey !== this.mapDrawKey) {
      this.dynamic.mapCanvas.clear({ x: 0, y: 0, w: 328, h: 206 });
      scale = drawNavigation(this.dynamic.mapCanvas, model, this.mapProfile, { ...v, centerLive: v.zoom > 1 }, appearance);
      this.mapScale = Number.isFinite(scale) ? scale : null; this.mapDrawKey = drawKey;
    }
    this.mapRefreshKey = refreshKey;
    const next = model.nextWaypoint;
    const waypoint = next ? `${short(next.name, this.mapProfile ? 10 : 15)} · ${formatDistance(next.metres)}` : '';
    const progress = model.climbProgress == null ? '' : ` · ${Math.round(model.climbProgress * 100)}%`;
    let cue = this.mapProfile ? (waypoint ? `${waypoint} · ${gainLabel(next.ascent)}` : model.minElevation === null ? model.profileSummary : `${Math.round(model.minElevation)}–${Math.round(model.maxElevation)} m${progress}`)
      : next ? `${gainLabel(next.ascent)} · ${model.orientationLabel}` : !model.path.length ? `${model.orientationLabel} · no path`
        : model.remaining === null ? `${model.orientationLabel} · ${fix ? 'recorded track' : 'no GPS'}` : `${model.orientationLabel} · ${formatDistance(model.remaining)} left`;
    if (v.zoom > 1 && !this.mapProfile) cue = `${cue} · ${v.zoom}×`;
    const savedPlaces = this.mapArea && this.mapArea.places && this.mapArea.places.length;
    const places = appearance.style !== 'Topo' && savedPlaces;
    const lines = model.lines.some(line => line.length), contours = model.contours.some(contour => contour.points.length > 1);
    const offline = places || appearance.style !== 'Topo' && lines || appearance.style !== 'Landscape' && contours;
    const emptyMap = !target && !model.path.length && !model.trail.length && !model.pins.length && !model.savedPins.length && !offline;
    let empty = '';
    if (this.mapProfile && model.minElevation === null) empty = 'No elevation data available';
    else if (!this.mapProfile && emptyMap) {
      if (savedPlaces || lines || contours) empty = 'No offline layers for this style';
      else if (mode === 'approach') empty = 'Load an approach from Zepp';
      else if (mode === 'return') empty = 'Record a track before returning';
      else empty = 'Record GPS positions first';
    }
    if (empty && !this.dynamic.mapEmpty) this.text('', 174, 20, !this.mapProfile && appearance.light ? 0x25352d : C.muted, 'mapEmpty');
    if (this.dynamic.mapEmpty) this.dynamic.mapEmpty.setProperty(ui.prop.VISIBLE, Boolean(empty));
    let summary = this.mapProfile && model.minElevation !== null ? `${formatDistance(model.totalDistance)} · ↑${Math.round(model.ascent)} ↓${Math.round(model.descent)} m`
      : !this.session && model.path.length ? `${formatDistance(model.totalDistance)} · ${(model.sections || []).length} ${(model.sections || []).length === 1 ? 'stop' : 'stops'}`
      : model.offTrack ? `Off course · ${formatDistance(model.offTrackMetres)}` : waypoint || model.summary;
    if (this.mapProfile && mode === 'approach' && model.path.length && model.minElevation !== null) {
      const legs = model.path.length - 1;
      if (model.profileGaps.length >= legs) summary = `${formatDistance(model.totalDistance)} · gain unavailable`;
      else if (model.profileGaps.length) summary += ' · partial';
    }
    const direct = target && mode === 'track' && !this.mapProfile;
    if (direct) {
      summary = short(target.name, 27);
      const range = rangeTo(fix, target.point);
      const gpsOff = this.session ? this.gpsEnabled === false : !this.setup || !this.setup.gpsEnabled;
      cue = !range ? gpsOff ? 'Direct · GPS off' : 'Direct · No fresh GPS' :
        `Direct · ${formatDistance(range.metres)}${range.metres > 5 ? ' · ' + Math.round(range.bearing) % 360 + '° true' : ''}`;
      if (v.zoom > 1) cue += ` · ${v.zoom}×`;
    } else if (places && !this.mapProfile && !model.path.length) cue = `Offline places · ${model.orientationLabel}`;
    const osm = this.mapArea && this.mapArea.osm;
    const topo = this.mapProfile ? [] : [appearance.style === 'Landscape' ? '' : osm ? model.contourSummary.replace(/^Topo /, '') : model.contourSummary,
      this.mapScale === null ? '' : formatDistance(this.mapScale)];
    if (osm) topo.push('© OpenStreetMap · ODbL');
    const labels = { mapStatus: fix && this.courseNoticeUntil > now && this.courseNotice ? short(this.courseNotice, 30) : direct ? 'Direct reference' : places && !this.mapProfile && !model.path.length ? 'Offline places' : !this.session && model.path.length ? 'Course preview · no live GPS' : this.gpsEnabled === false && this.session && model.path.length ? 'GPS off · enable in GPS' : model.status,
      mapSummary: summary, mapCue: cue, mapEmpty: empty,
      mapTopo: topo.filter(Boolean).join(' · ') };
    Object.keys(labels).forEach(key => { if (this.mapText[key] !== labels[key] && this.dynamic[key]) this.dynamic[key].setProperty(ui.prop.TEXT, labels[key]); });
    this.mapText = labels;
    return model;
  }
};
