import { Geolocation } from '@zos/sensor';
import { nearbyBook } from './route-book.js';
import { validFix, rangeTo } from './outdoor.js';
import { gradeRank } from './grades.js';
import { routeKey, routeSignature, usableProblem } from './watch-gps.js';
import { readSector } from './sector-store.js';

const GROUPS = ['ABCDEF', 'GHIJKL', 'MNOPQR', 'STUVWX', 'YZ', '01234', '56789', ' ()-./'];
function short(value, max = 25) {
  const chars = Array.from(value);
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : value;
}
function rowGrade(row) { return row.system && row.system !== 'V' ? `${row.system} ${row.grade}` : row.grade; }
function routeRow({ name, point, pitches }, location) {
  const system = pitches[0].system;
  const hardest = pitches.reduce((a, b) => gradeRank(system, a.grade, 'rock') > gradeRank(system, b.grade, 'rock') ? a : b);
  return { name, point, location, grade: hardest.grade, ...(system === 'YDS' ? {} : { system }) };
}
function areaRows(page, items, boulder) {
  return items.flatMap(item => {
    const area = readSector(item.name);
    if (!area || area.name !== item.name || area.routes.length !== item.count ||
        JSON.stringify(item.path) !== JSON.stringify(area.path)) throw Error('Area changed');
    if (boulder) return area.routes.filter(usableProblem).map(route => ({
      name: route.name, location: item.name, grade: route.pitches[0].grade, system: route.pitches[0].system, route
    }));
    return page.rockRoutes(area.routes).flatMap(route => {
      const { pitches } = route;
      const system = pitches[0].system;
      if (system !== 'YDS' && (pitches.length < 2 || !['UIAA', 'French'].includes(system))) return [];
      if (pitches.some(p => p.system !== system)) return [];
      return [routeRow(route, item.name)];
    });
  });
}
function ready(page) {
  const owner = page.session || page.setup;
  return page.alive && !page.focusLost && (typeof page.foreground !== 'function' || page.foreground()) &&
    owner && ['Outdoor', 'Boulder'].includes(owner.mode) && (!page.session || (page.session.phase !== 'finished' && page.session.finishedAt == null));
}
function current(page, state) {
  const s = page.session || null;
  return state && page.bookPicker === state && page.view === 'book' && ready(page) &&
    s === state.session && page.setup === state.setup && (s || page.setup).mode === state.mode &&
    (!s || (s.phase === state.phase && s.current === state.current && s.startedAt === state.startedAt)) &&
    (state.returnTo !== 'edit' || (s.phase === 'rest' && state.attempt === page.attempt())) &&
    (!state.auto || ((page.routePrompt || null) === state.ownerPrompt &&
      (!state.prompt || (state.prompt.session === s && state.prompt.current === state.current && state.prompt.phase === state.phase))));
}
function livePoint(page) {
  const point = page.gpsEnabled !== false && typeof page.liveFix === 'function' ? page.liveFix() : null;
  return validFix(point) ? { lat: point.lat, lon: point.lon } : null;
}
function stopLookup(state) {
  const request = state?.locating;
  if (!request) return;
  state.locating = null;
  clearTimeout(request.timer);
  try { request.geo.offChange(request.read); } catch (_) {}
  try { request.geo.stop(); } catch (_) {}
}

// A single fix for a route search must never enable trail recording.
function locate(page, state) {
  if (page.session && page.session.phase !== 'paused' && page.gpsEnabled) {
    const point = livePoint(page);
    if (point) return lookup(page, state, point, 'Live GPS · opening fix');
    state.notice = 'Waiting for GPS · try again';
    page.render();
    return;
  }
  state.notice = '';
  oneFix(state, point => {
    if (!current(page, state)) return;
    if (point) return lookup(page, state, point, 'GPS');
    state.notice = 'No GPS signal · try again';
    page.render();
  });
  if (state.locating) page.render();
}
function oneFix(state, done) {
  const request = state.locating = {};
  const finish = point => {
    if (state.locating !== request) return;
    stopLookup(state);
    done(point);
  };
  try {
    const geo = request.geo = new Geolocation();
    request.read = () => {
      if (state.locating !== request) return;
      try {
        if (geo.getStatus() !== 'A') return;
        const point = { lat: geo.getLatitude({ format: 'DD' }), lon: geo.getLongitude({ format: 'DD' }) };
        if (validFix(point)) finish(point);
      } catch (_) { finish(); }
    };
    request.timer = setTimeout(() => finish(), 30000);
    geo.onChange(request.read);
    if (state.locating === request) geo.start();
  } catch (_) { finish(); }
}
function copyRows(rows, point) {
  if (!Array.isArray(rows)) throw Error('Invalid route book');
  return rows.flatMap(row => {
    const system = row && (row.system || 'YDS');
    if (!row || typeof row.name !== 'string' || !row.name.trim() || !validFix(row.point) ||
        !['YDS', 'French', 'UIAA'].includes(system) || gradeRank(system, row.grade, 'rock') < 0) return [];
    const metres = rangeTo(point, row.point).metres;
    return metres <= 150 ? [{ name: row.name, grade: row.grade, ...(system === 'YDS' ? {} : { system }), point: { lat: row.point.lat, lon: row.point.lon },
      location: typeof row.location === 'string' ? row.location : '', metres }] : [];
  });
}
// Prefer spaces when remaining text still fits the original number of rows.
function nameLines(name, width) {
  let chars = Array.from(name), remaining = Math.ceil(chars.length / width);
  const lines = [];
  if (remaining === 2) {
    let split = 0, difference = Infinity;
    for (let i = Math.max(1, chars.length - width); i <= Math.min(width, chars.length - 1); i++) {
      const balance = Math.abs(chars.length - 2 * i);
      if (/\s/.test(chars[i - 1]) && balance <= difference) { split = i; difference = balance; }
    }
    if (split) return [chars.slice(0, split).join(''), chars.slice(split).join('')];
  }
  while (chars.length) {
    let end = Math.min(width, chars.length);
    const minimum = Math.max(1, chars.length - (remaining - 1) * width);
    for (let i = end; i >= minimum; i--) {
      if (i < chars.length && /\s/.test(chars[i - 1])) { end = i; break; }
    }
    lines.push(chars.slice(0, end).join(''));
    chars = chars.slice(end);
    remaining--;
  }
  return lines;
}
function reviewGuide(state, guide) {
  state.guide = guide || null;
  state.guideSignature = guide ? routeSignature(guide) : null;
  state.guidePitch = 0;
  state.guideGrade = guide ? guide.pitches.reduce((a, b) =>
    gradeRank(b.system, b.grade, 'rock') > gradeRank(a.system, a.grade, 'rock') ? b : a) : null;
}
function lookup(page, state, point, origin) {
  state.rows = []; state.page = 0; state.filter = ''; state.selected = null;
  reviewGuide(state, null);
  state.level = 'list'; state.point = { ...point }; state.origin = origin; state.notice = '';
  try { state.rows = copyRows(nearbyBook(point), point); }
  catch (_) { state.notice = 'Routes unavailable · go Back'; }
  if (page.request && state.mode === 'Outdoor') return searchCatalogue(page, state, { center: { lat: point.lat, lon: point.lon } });
  page.render();
}
function searchAllAreas(page, state) {
  stopLookup(state); state.request = null; state.point = null; state.origin = 'All downloaded areas';
  state.manualSearch = true; state.level = 'groups'; state.filter = ''; state.page = 0;
  state.notice = ''; state.rows = [];
  try { state.rows = areaRows(page, page.sectorOffline || [], false); }
  catch (_) { state.notice = 'Areas unavailable · go Back'; }
  page.render();
}
async function submitName(page, state) {
  state.level = 'list';
  const name = state.filter.trim();
  if (!state.manualSearch || !page.request || name.length < 3) return page.render();
  return searchCatalogue(page, state, { name });
}
async function searchCatalogue(page, state, query) {
  const token = {};
  state.request = token;
  state.notice = 'Checking catalogue…';
  page.render();
  try {
    const result = await page.request({ method: 'findRoutes', ...query }, { timeout: 30000 });
    if (!current(page, state) || state.request !== token) return;
    const saved = new Set(state.rows.filter(row => row.name.toUpperCase().startsWith(query.name || '')).map(routeKey));
    const matches = page.rockRoutes(result.routes)
      .filter(route => !saved.has(routeKey(route)))
      .filter(route => state.session || route.pitches.length > 1 || route.pitches[0].system === 'YDS')
      .map(route => ({ ...routeRow(route, route.area), route }));
    if (query.center) {
      for (const row of matches) {
        const metres = rangeTo(query.center, row.point)?.metres;
        if (metres <= 150) state.rows.push({ ...row, metres });
      }
      state.rows.sort((a, b) => a.metres - b.metres);
      state.notice = '';
    } else {
      state.online = matches;
      state.notice = matches.length ? '' : 'No additional routes online';
    }
  } catch (_) {
    if (!current(page, state) || state.request !== token) return;
    state.notice = 'Catalogue offline';
  }
  state.request = null;
  page.render();
}
function routeGuide(page, row) {
  if (row.route) return row.route.pitches.length > 1 ? row.route : null;
  return page.localBookGuide?.(row) || null;
}
function choose(page, state, row) {
  if (state.auto && row) {
    const point = livePoint(page);
    if (!point || rangeTo(point, row.point).metres > 150) {
      state.notice = point ? 'Now beyond 150 m · review GPS' : 'Fresh GPS needed to start'; page.render(); return;
    }
  }
  if (row) {
    const guide = routeGuide(page, row);
    if (!current(page, state)) return;
    if (row.system && !row.route && !guide) { state.notice = 'Complete local guide unavailable · choose another route'; page.render(); return; }
    if ((guide ? routeSignature(guide) : null) !== state.guideSignature) {
      reviewGuide(state, guide); state.notice = 'Local guide changed · review again'; page.render(); return;
    }
  }
  if (state.returnTo === 'edit' && row) {
    const a = state.attempt;
    a.routeName = row.name;
    if (!a.guidePitches) {
      a.system = row.system || 'YDS';
      a.grade = row.grade;
    }
    page.persist(true);
    page.show('edit');
    return;
  }
  const route = row ? { name: row.name, point: { ...row.point },
      pitches: state.guide ? state.guide.pitches : [{ discipline: 'rock', system: row.system || 'YDS', grade: row.grade }] } : null;
  const result = state.auto ? page.commitRouteStart(route, state.switching) : page.session ? page.chooseRoute(route, true) : page.prepareRoute(route);
  if (result === false) {
    if (current(page, state)) { state.notice = 'Route could not be selected'; page.render(); }
    return;
  }
  if (page.bookPicker === state) page.closeBook();
}

export const bookViews = {
  requestAreaFix(reply) {
    const finish = point => {
      if (this.foreground() && point) reply(null, { point });
      else reply({ message: 'Open Crux on the watch and try again outdoors.' });
    };
    if (!this.foreground()) return finish();
    // Never stop a sensor owned by a workout or the route picker.
    if (this.session && this.gpsEnabled && this.session.phase !== 'paused') return finish(livePoint(this));
    if (this.bookPicker?.locating) return finish();
    this.cancelAreaFix();
    this.areaFix = { finish };
    oneFix(this.areaFix, point => {
      this.areaFix = null;
      finish(point);
    });
  },
  cancelAreaFix() {
    if (!this.areaFix) return;
    const request = this.areaFix;
    this.areaFix = null;
    stopLookup(request);
    try { request.finish(); } catch (_) { /* The phone may already have disconnected. */ }
  },
  routeTitle(name) {
    const length = Array.from(name).length;
    const size = length <= 10 ? 32 : length <= 14 ? 22 : length > 72 ? 13 : 18;
    const lines = nameLines(name, length > 72 ? 24 : 18);
    const height = size + 14;
    const top = Math.floor(80 + (140 - lines.length * height) / 2);
    lines.forEach((line, index) => this.text(line, top + index * height, size));
  },
  openBook(options = {}) {
    if (!ready(this)) return false;
    const auto = Array.isArray(options.rows) && options.rows.length > 0;
    const s = this.session || null;
    const review = options.returnTo === 'edit';
    if (review && (auto || !s || s.mode !== 'Outdoor' || s.phase !== 'rest' ||
        !['edit', 'routeDetails', 'places'].includes(this.view))) return false;
    const attempt = review ? this.attempt() : null;
    if (review && (!attempt || (this.view === 'places' && this.placesPicker?.attempt !== attempt))) return false;
    let point = null, rows = [];
    const prompt = options.prompt || null;
    if (auto) {
      if (!s || s.mode !== 'Outdoor' || s.phase === 'paused' || (s.current && !options.switching)) return false;
      if (prompt && (this.routePrompt !== prompt || prompt.session !== s || prompt.phase !== s.phase || prompt.current !== s.current)) return false;
      point = livePoint(this);
      if (!point) return false;
      rows = copyRows(options.rows, point);
      if (!rows.length) return false;
    } else if (options.areas) {
      if (this.view !== 'places') return false;
      rows = areaRows(this, options.areas, s?.mode === 'Boulder');
    } else if ((s || this.setup).mode !== 'Outdoor' ||
        (!review && !['setup', 'gps', 'sectors', 'maps', 'places'].includes(this.view))) return false;
    this.closeBook();
    this.mapForRoutes = false;
    const state = this.bookPicker = { session: s, setup: this.setup, mode: (s || this.setup).mode,
      phase: s && s.phase, current: s && s.current, startedAt: s && s.startedAt, auto, prompt,
      ownerPrompt: this.routePrompt || null, switching: options.switching === true,
      directNearby: options.nearby === true,
      returnTo: options.returnTo || null, attempt,
      rows, point, origin: auto ? 'Live GPS · opening fix' : '', level: auto ? 'list' : 'origin',
      page: 0, filter: '', selected: null, guide: null, guideSignature: null, guidePitch: 0, guideGrade: null, notice: '', revision: 0 };
    if (!auto) {
      state.empty = this.refreshSectors?.() && !this.sectorOffline.length;
      if (options.areas) {
        state.level = 'list';
        state.origin = options.origin;
        state.path = options.path;
        state.areaPath = options.leaf ? [...options.path, options.origin] : options.path;
        if (state.mode === 'Boulder' && this.sectorsOrigin === 'edit') state.attempt = this.attempt();
      }
    }
    this.show('book');
    if (options.location && !state.empty) lookup(this, state, options.location.point, options.location.name);
    else if (options.nearby && (!state.empty || this.request)) locate(this, state);
    return true;
  },
  closeBook() {
    stopLookup(this.bookPicker);
    this.bookPicker = null;
  },
  backBook() {
    const state = this.bookPicker;
    if (!current(this, state)) { this.closeBook(); return; }
    if (state.locationPage != null) {
      state.locationPage = null; this.render(); return;
    }
    state.notice = '';
    state.request = null;
    if (state.level === 'letters') state.level = 'groups';
    else if (['groups', 'detail'].includes(state.level)) {
      state.level = 'list'; state.selected = null; reviewGuide(state, null);
    }
    else if (!state.auto && state.level === 'list') {
      if (state.directNearby && state.point) {
        this.closeBook(); this.show('setup'); return;
      } else if (!state.point && state.manualSearch) {
        state.level = 'origin'; state.manualSearch = false; state.rows = []; state.online = [];
        state.origin = ''; state.filter = ''; state.page = 0;
      } else if (!state.point) { this.openPlaces('sectors', state.path); return; }
      state.level = 'origin';
    }
    else {
      this.closeBook();
      this.show(state.returnTo === 'edit' ? 'edit' : state.auto ? state.prompt ? 'routePrompt' : 'live' : state.session ? 'gps' : 'setup');
      return;
    }
    this.render();
  },
  bookView() {
    const state = this.bookPicker;
    if (!current(this, state)) return;
    const revision = ++state.revision;
    const act = callback => () => {
      if (!current(this, state) || state.revision !== revision) return;
      try { return callback(); }
      catch (_) { if (current(this, state)) { state.notice = 'Selection unavailable · go Back'; this.render(); } }
    };
    const button = (label, y, callback, primary = false, x = 78, w = 324, size = 24, preferred = false) => this.button(label, y, act(callback), primary, x, w, size, preferred);
    if (state.locationPage != null) return this.areaLocation(state, state.areaPath, button, () => this.backBook());
    const unlisted = (y = 360, x = 245, w = 155) => button('Unlisted', y, () => choose(this, state, null), false, x, w);
    const footer = next => {
      if (next) button('Next', 360, next, false, 80, 155);
      if (state.auto) { unlisted(360, next ? 245 : 140, next ? 155 : 200); button('Back', 418, () => this.backBook(), false, 180, 120); }
      else button('Back', 360, () => this.backBook(), false, next ? 245 : 140, next ? 155 : 200);
    };
    if (state.level === 'origin') {
      this.text('FIND A ROUTE', 34, 25);
      if (state.empty) {
        this.text('No areas on watch', 94, 23);
        this.text('Settings → Offline areas', 137, 20);
        this.text(state.notice || (state.locating ? 'Finding GPS signal…' : 'Download an area to browse routes'), 174, 16);
        if (this.request) button('Search by name', 212, () => searchAllAreas(this, state), true);
        if (this.request && !state.locating) button('Nearby climbs', 278, () => locate(this, state), true);
        button('Back', 350, () => this.backBook(), false, 140, 200);
        return;
      }
      this.text(state.notice || (state.locating ? 'Finding GPS signal…' : 'Search within 150 m'), 80, 16);
      button('Browse areas', 121, () => { stopLookup(state); this.openPlaces('sectors'); });
      button('Search by name', 180, () => searchAllAreas(this, state), true);
      if (!state.locating) button('Nearby climbs', 239, () => locate(this, state), true, 78, 324, 20);
      button('Back', 356, () => this.backBook(), false, 140, 200);
      return;
    }
    if (state.level === 'groups' || state.level === 'letters') {
      const online = state.manualSearch && this.request;
      this.text(online ? 'ROUTE NAME' : 'NAME PREFIX', 40, 24);
      this.text(state.filter.slice(-22) || (online ? '3+ letters to search online' : 'Choose letters or browse'), 82, 18);
      const values = state.level === 'groups' ? GROUPS : Array.from(state.group);
      values.forEach((value, index) => button(state.level === 'groups' ? value === ' ()-./' ? 'Other' : value : value === ' ' ? 'Space' : value,
        125 + Math.floor(index / 2) * 54, () => {
          if (state.level === 'groups') { state.group = value; state.level = 'letters'; }
          else { if (state.filter.length < (online ? 60 : 12)) state.filter += value; state.level = 'groups'; state.page = 0; }
          this.render();
        }, false, index % 2 ? 245 : 80, 155));
      button('Delete', 345, () => { state.filter = state.filter.slice(0, -1); state.page = 0; this.render(); }, false, 80, 155);
      button('Reset', 345, () => { state.filter = ''; state.page = 0; this.render(); }, false, 245, 155);
      button('Done', 403, () => submitName(this, state), true, state.auto ? 135 : 160, state.auto ? 100 : 160);
      if (state.auto) unlisted(403, 245, 100);
      return;
    }
    if (state.level === 'detail') {
      const row = state.selected;
      if (state.mode === 'Boulder') {
        this.text('SAVED PROBLEM', 40, 23);
        this.routeTitle(row.name);
        this.text(rowGrade(row), 224, 22);
        this.text(short(row.location, 32), 264, 14);
        if (state.phase === 'rest') button('Use problem', 328, () => this.useSavedProblem(row.route, state.attempt), true);
        else this.text('Choose at rest', 328, 16);
        button('Back', 388, () => this.backBook(), false, 140, 200);
        return;
      }
      const distance = Number.isFinite(row.metres) ? ' · ≈' + Math.round(row.metres) + ' m' : '';
      this.text(row.route ? 'ONLINE ROUTE' : state.guide ? 'LOCAL GUIDE' : 'ROUTE REFERENCE', 40, 23);
      this.routeTitle(row.name);
      const canUse = state.auto || (this.session ? this.session.mode === 'Outdoor' && this.session.phase === 'rest' : this.setup.mode === 'Outdoor');
      if (state.guide) {
        const pitches = state.guide.pitches, pitch = pitches[state.guidePitch];
        const system = pitches[0].system;
        this.text(canUse ? `${pitches.length} pitches · hardest ${system} ${state.guideGrade.grade}`
          : `Preview only · ${pitches.length} pitches · ${state.guideGrade.grade} ${system}`, 224, canUse ? 16 : 14);
        this.text(state.notice || `${row.route ? row.route.source : state.sharedPoint ? 'Shared GPS' : 'Offline'} · ≈${row.grade} ${row.system || 'YDS'} overall${distance}`, 258, 13);
        button(`P${state.guidePitch + 1}/${pitches.length} · ${pitch.system} ${pitch.grade} · Next`, 294, () => {
          state.guidePitch = (state.guidePitch + 1) % pitches.length; this.render();
        }, false, 78, 324, 18);
      } else {
        this.text(row.grade + ' ' + (row.system || 'YDS') + distance, 224, 22);
        this.text(short(row.location || row.route?.source || state.origin, 32), 264, 14);
        this.text(state.notice || (canUse ? 'From ' + short(row.route?.source || state.origin, 32) : 'Preview only · Climbing setup or rest'), 296, 13);
        this.text(state.sharedPoint ? 'Shared GPS · overall grade only' : 'Approximate · overall grade only', 326, 13);
      }
      if (canUse) button(state.auto ? 'Start route' : this.session ? 'Use route' : 'Prepare route', 360, () => choose(this, state, row), true, 80, 155, !state.auto && !this.session ? 20 : 24);
      if (state.auto) { unlisted(); button('Back', 418, () => this.backBook(), false, 180, 120); }
      else button('Back', 360, () => this.backBook(), false, canUse ? 245 : 140, canUse ? 155 : 200);
      return;
    }
    const prefix = state.filter.trim().toUpperCase();
    const rows = state.rows.filter(row => row.name.toUpperCase().startsWith(prefix)).concat(state.online || []);
    const pages = Math.max(1, Math.ceil(rows.length / 3));
    state.page = Math.max(0, Math.min(state.page, pages - 1));
    const boulder = state.mode === 'Boulder';
    const roomy = state.directNearby && !!state.point;
    if (state.areaPath?.length) {
      button(short(state.origin, 21) + ' ⓘ', 40, () => {
        state.locationPage = 0; this.render();
      }, false, 78, 324, 18);
    } else {
      this.text(state.point ? 'NEARBY ROUTES' : boulder ? 'AREA PROBLEMS' : 'AREA ROUTES', 30, 22);
      if (!roomy) this.text(state.online?.length ? (rows.length === state.online.length ? 'Online' : 'Saved + online') : short(state.origin, 34), 68, 13);
    }
    if (roomy) {
      button('Search by name' + (state.filter ? ' · ' + short(state.filter, 4) : ''), 84, () => searchAllAreas(this, state), false, 80, 155, 18);
      button('Browse areas', 84, () => this.openPlaces('sectors'), false, 245, 155, 18);
    } else {
      button('Name' + (state.filter ? ' · ' + short(state.filter, 4) : ''), 99, () => {
        state.request = null; state.online = []; state.notice = ''; state.level = 'groups'; this.render();
      });
    }
    rows.slice(state.page * 3, state.page * 3 + 3).forEach((row, index) => button(short(row.name, Math.max(8, 24 - rowGrade(row).length - 3)) + ' · ' + rowGrade(row),
      (roomy ? 147 : 157) + index * 58, () => {
        if (boulder) { state.selected = row; state.level = 'detail'; this.render(); return; }
        state.request = null;
        const guide = routeGuide(this, row);
        if (!current(this, state)) return;
        state.sharedPoint = state.rows.concat(state.online || []).some(other => other !== row && other.point.lat === row.point.lat && other.point.lon === row.point.lon);
        state.selected = row; reviewGuide(state, guide); state.level = 'detail'; state.notice = ''; this.render();
      }, false, 78, 324, 21, true));
    if (!rows.length) this.text(state.request ? 'Searching…' : state.manualSearch && this.request ? 'No matching routes' : state.filter ? 'No prefix matches' : state.point ? 'No routes within 150 m' : boulder ? 'No problems in this area' : 'No roped routes in this area', 220, 21);
    this.text(state.notice || `${rows.length} ${boulder ? 'problem' : 'route'}${rows.length === 1 ? '' : 's'}${pages > 1 ? ' · ' + (state.page + 1) + '/' + pages : ''}`, 329, 12);
    footer(pages > 1 ? () => { state.page = (state.page + 1) % pages; this.render(); } : null);
  }
};
