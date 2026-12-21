import { listSectors, readSector } from './sector-store.js';
import { placeKinds } from './areas.js';
import { validFix, rangeTo } from './outdoor.js';
import { formatDistance } from './navigation.js';

const GROUPS = ['ABCDEF', 'GHIJKL', 'MNOPQR', 'STUVWX', 'YZ', '01234', '56789', ' ()-./'];
function label(value, max = 24) {
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  const suffix = value.match(/\[\d+\/\d+\]$/);
  const end = suffix ? suffix[0] : '';
  return chars.slice(0, Math.max(1, max - end.length - 1)).join('') + '…' + end;
}
function ready(page) {
  const owner = page.session || page.setup;
  return page.alive && !page.focusLost && (typeof page.foreground !== 'function' || page.foreground()) && owner && ['Outdoor', 'Boulder'].includes(owner.mode) &&
    (!page.session || page.session.phase !== 'finished');
}
function current(page, state, area = true) {
  return state && page.placesPicker === state && page.view === 'places' && ready(page) &&
    (page.session || null) === state.session && page.setup === state.setup &&
    (page.session || page.setup).mode === state.mode && (!area || page.mapArea === state.area);
}
function snapshot(item) {
  return { name: item.name, kind: item.kind, point: { lat: item.point.lat, lon: item.point.lon } };
}
function same(item, row) {
  return item && item.name === row.name && item.kind === row.kind && validFix(item.point) &&
    item.point.lat === row.point.lat && item.point.lon === row.point.lon;
}
function mapRows(area, source) {
  const rows = [];
  if (!area) return rows;
  (area.places || []).forEach((item, index) => {
    if (placeKinds.includes(item.kind) && validFix(item.point) && (source === 'crags' ? item.kind === 'Crag' : item.kind !== 'Crag')) {
      rows.push({ ...snapshot(item), type: 'place', index, osm: area.osm === true });
    }
  });
  if (source === 'crags') (area.routes || []).forEach((route, index) => {
    if (validFix(route.point)) rows.push({ name: route.name, kind: 'Crag', point: { ...route.point }, type: 'route', index, osm: area.osm === true });
  });
  return rows;
}
function sectors(state) {
  const items = listSectors().slice().sort((a, b) => a.name.toUpperCase() < b.name.toUpperCase() ? -1 : a.name.toUpperCase() > b.name.toUpperCase() ? 1 : 0);
  if (!state.returnTo) return items.map(item => ({ ...item, type: 'sector' }));
  const children = new Map();
  state.areas = items.filter(item => {
    const path = item.path || [item.name];
    if (!state.path.every((part, i) => path[i] === part)) return false;
    const name = path[state.path.length];
    if (name) {
      if (!children.has(name)) children.set(name, { name, items: [] });
      const child = children.get(name);
      child.items.push(item);
      if (path.length > state.path.length + 1) child.branch = true;
    }
    return true;
  });
  return [...children.values()].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}
function sector(state) {
  if (!listSectors().some(item => item.name === state.sector && item.count === state.sectorCount)) throw Error('Sector changed');
  const area = readSector(state.sector);
  if (!area || area.name !== state.sector || !Array.isArray(area.routes) || area.routes.length !== state.sectorCount) throw Error('Sector unavailable');
  return area;
}
function member(page, state, row) {
  if (row.type === 'sector') return listSectors().some(item => item.name === row.name && item.count === row.count);
  const area = row.type === 'sectorRoute' ? sector(state) : page.mapArea;
  if (!area) return false;
  const item = row.type === 'place' ? (area.places || [])[row.index] : (area.routes || [])[row.index];
  return same(row.type === 'place' ? item : item && { ...item, kind: 'Crag' }, row);
}
function startList(page, state, source) {
  state.source = source; state.page = 0; state.filter = ''; state.notice = ''; state.level = 'list'; state.selected = null; state.rows = [];
  const fix = source !== 'sectors' && state.session && page.gpsEnabled === true && !['paused', 'finished'].includes(page.session.phase) ? page.liveFix() : null;
  state.fix = validFix(fix) ? { lat: fix.lat, lon: fix.lon } : null;
  if (source === 'sectors') state.rows = sectors(state);
  else {
    const rows = source === 'sectorRoutes' ? mapRows(sector(state), 'crags').filter(row => row.type === 'route').map(row => ({ ...row, type: 'sectorRoute' })) : mapRows(page.mapArea, source);
    const unique = source === 'crags' ? rows.filter((row, index) => rows.findIndex(other => same(other, row)) === index) : rows;
    state.rows = unique.map((row, order) => ({ ...row, order, metres: state.fix ? rangeTo(state.fix, row.point).metres : null }));
    if (state.fix) state.rows.sort((a, b) => a.metres - b.metres || a.order - b.order);
  }
}

export const placesViews = {
  openPlaces(source, path = []) {
    const fromBook = ['book', 'sectors'].includes(this.view) && source === 'sectors';
    if ((!fromBook && this.view !== 'maps') || !ready(this)) return false;
    this.cancelAreaLoad();
    this.closePlaces();
    this.placesPicker = { session: this.session || null, setup: this.setup, mode: (this.session || this.setup).mode,
      area: this.mapArea, level: 'menu', source: '', rows: [], selected: null, filter: '', page: 0, notice: '', revision: 0 };
    if (fromBook || this.mapForRoutes) {
      this.placesPicker.returnTo = fromBook && this.session?.mode === 'Boulder' ? 'sectors' : this.view;
      this.placesPicker.path = path;
      try { startList(this, this.placesPicker, source); }
      catch (_) { this.placesPicker.notice = 'Could not read saved areas'; }
    }
    this.show('places');
    return true;
  },
  closePlaces() { this.placesPicker = null; },
  backPlaces() {
    const state = this.placesPicker;
    if (!current(this, state, false)) { this.closePlaces(); return; }
    state.notice = '';
    if (state.path?.length && state.level === 'list' && this.mapArea === state.area) {
      state.path.pop();
      startList(this, state, 'sectors'); this.render(); return;
    }
    if (state.returnTo && (this.mapArea !== state.area || state.level === 'list')) {
      if (state.returnTo === 'book') this.openBook();
      else this.show(state.returnTo);
      return;
    }
    if (this.mapArea !== state.area || state.level === 'menu') { this.closePlaces(); this.show('maps'); return; }
    if (state.level === 'letters') state.level = 'groups';
    else if (state.level === 'groups' || state.level === 'detail') state.level = 'list';
    else if (state.level === 'clear') state.level = 'menu';
    else if (state.source === 'sectorRoutes') {
      state.source = 'sectors'; state.rows = state.sectors; state.page = state.sectorPage; state.filter = state.sectorFilter; state.fix = null; state.level = 'list';
    } else state.level = 'menu';
    state.selected = null;
    this.render();
  },
  nameKeys(state, button, done, limit = 12) {
    const values = state.level === 'groups' ? GROUPS : Array.from(state.group);
    values.forEach((value, index) => {
      const name = state.level === 'groups' ? value === ' ()-./' ? 'Other' : value : value === ' ' ? 'Space' : value;
      button(name, 125 + Math.floor(index / 2) * 56, () => {
        if (state.level === 'groups') { state.group = value; state.level = 'letters'; }
        else { if (state.filter.length < limit) state.filter += value; state.level = 'groups'; state.page = 0; }
        this.render();
      }, false, index % 2 ? 245 : 80, 155);
    });
    button('Delete', 353, () => { state.filter = state.filter.slice(0, -1); state.page = 0; this.render(); }, false, 80, 155);
    button('Reset', 353, () => { state.filter = ''; state.page = 0; this.render(); }, false, 245, 155);
    button('Done', 411, done, true, 180, 120);
  },
  placesView() {
    const state = this.placesPicker;
    if (!current(this, state, false)) return;
    const revision = ++state.revision;
    const act = callback => () => {
      if (!current(this, state) || state.revision !== revision) return;
      try { return callback(); }
      catch (_) { state.notice = 'Saved data changed · go Back'; this.render(); }
    };
    const button = (text, y, callback, primary = false, x = 78, w = 324) => this.button(text, y, act(callback), primary, x, w);
    const back = (y = 389, x = 140, w = 200) => this.button('Back', y, () => {
      if (current(this, state, false) && state.revision === revision) this.backPlaces();
    }, false, x, w);
    if (this.mapArea !== state.area) {
      this.text('SEARCH CRAGS', 48, 24);
      this.text('Area changed · reopen search', 183, 21); back(365); return;
    }
    if (state.level === 'menu') {
      this.text('SEARCH CRAGS', 35, 24);
      this.text(this.mapTarget ? 'Target · ' + label(this.mapTarget.name, 22) : 'No temporary target', 77, 18);
      this.text(state.notice || (!state.session ? 'Offline preview · no live distances' : this.gpsEnabled !== true ? 'GPS off · browse offline' : 'Browse saved map points'), 112, 16);
      [['Crags', 'crags'], ['Other places', 'places'], ['Saved sectors', 'sectors']].forEach(([name, source], i) =>
        button(name, 149 + i * 58, () => { startList(this, state, source); this.render(); }));
      if (this.mapTarget) button('Clear target', 323, () => {
        state.clearTarget = this.mapTarget; state.clearPoint = snapshot(this.mapTarget); state.level = 'clear'; this.render();
      });
      back(this.mapTarget ? 385 : 337);
      return;
    }
    if (state.level === 'clear') {
      this.text('CLEAR TARGET?', 55, 24);
      this.text(label(state.clearTarget.name, 27), 128, 21);
      this.text('Temporary map target only', 180, 20);
      this.text(state.notice || 'Saved pins and routes stay', 222, 17);
      button('Clear target', 280, () => {
        if (this.mapTarget !== state.clearTarget || !same(this.mapTarget, state.clearPoint)) throw Error('Target changed');
        this.chooseMapTarget(null);
      }, true);
      back(365);
      return;
    }
    if (state.level === 'groups' || state.level === 'letters') {
      this.text('NAME PREFIX', 40, 24);
      this.text(state.filter || 'Choose letters or browse', 82, 18);
      this.nameKeys(state, button, () => { state.level = 'list'; this.render(); });
      return;
    }
    if (state.level === 'detail') {
      const item = state.selected;
      this.text('MAP TARGET', 40, 24);
      const chars = Array.from(item.name);
      const size = chars.length > 72 ? 13 : 18, width = chars.length > 72 ? 24 : 18;
      for (let i = 0; i < chars.length; i += width) this.text(chars.slice(i, i + width).join(''), 80 + i / width * (size + 14), size);
      this.text(item.kind + (item.type === 'sectorRoute' ? ' · ' + label(state.sector, 20) : ' · Saved map'), 224, 15);
      this.text('Temporary · approximate map point', 255, 13);
      if (state.notice) this.text(state.notice, 284, 13);
      else if (item.type !== 'place') this.text('Approximate route reference', 284, 13);
      else if (item.metres !== null) this.text(formatDistance(item.metres) + ' from opening fix', 284, 13);
      if (item.osm) this.text('© OpenStreetMap', 313, 13);
      button('Set target', 347, () => {
        if (!member(this, state, item)) throw Error('Point changed');
        this.chooseMapTarget(snapshot(item));
      }, true);
      back(407, 160, 160);
      return;
    }
    const filtered = state.rows.filter(item => item.name.toUpperCase().startsWith(state.filter.toUpperCase()));
    const pages = Math.max(1, Math.ceil(filtered.length / 3));
    state.page = Math.max(0, Math.min(state.page, pages - 1));
    const byArea = state.source === 'sectors';
    const title = byArea ? 'SAVED SECTORS' : state.source === 'sectorRoutes' ? label(state.sector, 25) : state.source === 'crags' ? 'CRAGS' : 'MAP PLACES';
    this.text(state.returnTo && byArea ? 'CHOOSE AN AREA' : title, 35, 23);
    const approximate = state.rows.some(item => item.type === 'route' || item.type === 'sectorRoute');
    let hint = state.fix ? 'Nearest to opening fix' : 'Browse offline';
    if (approximate) hint = (state.fix ? 'Nearest · ' : '') + '≈ route reference';
    if (byArea) hint = 'Alphabetical sectors';
    const browsing = state.returnTo && byArea;
    const parent = browsing && state.path[state.path.length - 1];
    if (state.returnTo) hint = byArea ? parent ? label(parent) : 'Downloaded on watch' : 'Find routes within 150 m';
    this.text(state.filter ? 'Prefix · ' + state.filter : hint, 76, 17);
    const search = browsing && state.areas?.length;
    button(search ? 'Filter' : 'Filter' + (state.filter ? ' · ' + state.filter : ''), 112, () => { state.level = 'groups'; this.render(); }, false, 78, search ? 120 : 324);
    if (search) button(state.mode === 'Boulder' ? 'All problems' : 'All routes', 112, () => {
      this.openBook({ areas: state.areas, path: state.path, origin: parent || 'All areas' });
    }, false, 205, 197);
    filtered.slice(state.page * 3, state.page * 3 + 3).forEach((item, i) => {
      const distance = item.metres != null ? ' · ' + formatDistance(item.metres) : '';
      const approximate = item.type === 'route' || item.type === 'sectorRoute';
      button((approximate ? '≈ ' : '') + label(item.name, distance ? 14 : 23) + distance + (item.branch ? ' ›' : ''), 173 + i * 58, () => {
        if (browsing) {
          if (!item.branch) return this.openBook({ areas: item.items, path: state.path, origin: item.name });
          state.path.push(item.name);
          startList(this, state, 'sectors'); this.render(); return;
        }
        if (!member(this, state, item)) throw Error('Point changed');
        if (state.returnTo) return this.openBook({ location: item });
        if (item.type === 'sector') {
          state.sectors = state.rows; state.sectorPage = state.page; state.sectorFilter = state.filter;
          state.sector = item.name; state.sectorCount = item.count;
          startList(this, state, 'sectorRoutes');
        } else { state.selected = item; state.level = 'detail'; state.notice = ''; }
        this.render();
      });
    });
    if (!filtered.length) this.text(state.filter ? 'No prefix matches · edit Filter' : state.source === 'sectors' ? 'No saved sectors' : 'No map points · load an area', 231, 20);
    this.text(state.notice || `${filtered.length} found${pages > 1 ? ' · ' + (state.page + 1) + '/' + pages : ''}`, 347, 14);
    if (pages > 1) button('Next', 389, () => { state.page = (state.page + 1) % pages; state.notice = ''; this.render(); }, false, 130, 105);
    back(389, pages > 1 ? 245 : 140, pages > 1 ? 105 : 200);
  }
};
