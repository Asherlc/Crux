import { listSectors } from './sector-store.js';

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
function current(page, state) {
  return state && page.placesPicker === state && page.view === 'places' && ready(page) &&
    (state.returnTo !== 'edit' || (page.session?.phase === 'rest' && state.attempt === page.attempt())) &&
    (page.session || null) === state.session && page.setup === state.setup &&
    (page.session || page.setup).mode === state.mode;
}
function sectors(state) {
  const items = listSectors().slice().sort((a, b) => a.name.toUpperCase() < b.name.toUpperCase() ? -1 : a.name.toUpperCase() > b.name.toUpperCase() ? 1 : 0);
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
function startList(page, state, source) {
  state.source = source; state.page = 0; state.filter = ''; state.notice = ''; state.level = 'list'; state.selected = null; state.rows = [];
  if (source === 'sectors') state.rows = sectors(state);
}

export const placesViews = {
  openPlaces(source, path = []) {
    if (!['book', 'sectors', 'gps', 'nearby', 'problems'].includes(this.view) || source !== 'sectors' || !ready(this)) return false;
    if (this.view === 'problems') this.sectorsOrigin = 'edit';
    else if (['gps', 'nearby'].includes(this.view)) this.sectorsOrigin = 'gps';
    const returnTo = this.view === 'book' ? (this.bookPicker?.returnTo || 'book') : this.view;
    this.closePlaces();
    this.placesPicker = { session: this.session || null, setup: this.setup, mode: (this.session || this.setup).mode,
      level: 'list', source: '', rows: [], selected: null, filter: '', page: 0, notice: '', revision: 0 };
    this.placesPicker.returnTo = returnTo;
    if (returnTo === 'edit') this.placesPicker.attempt = this.bookPicker.attempt;
    this.placesPicker.path = path;
    try { startList(this, this.placesPicker, source); }
    catch (_) { this.placesPicker.notice = 'Could not read saved areas'; }
    this.show('places');
    return true;
  },
  closePlaces() { this.placesPicker = null; },
  backPlaces() {
    const state = this.placesPicker;
    if (!current(this, state)) { this.closePlaces(); return; }
    if (state.locationPage != null) {
      state.locationPage = null; this.render(); return;
    }
    state.notice = '';
    if (state.path?.length && state.level === 'list') {
      state.path.pop();
      startList(this, state, 'sectors'); this.render(); return;
    }
    if (state.level === 'list') {
      if (state.returnTo === 'edit') this.openBook({ returnTo: 'edit' });
      else if (state.returnTo === 'problems') this.openProblems();
      else if (state.returnTo === 'book') this.openBook();
      else this.show(state.returnTo);
      return;
    }
    if (state.level === 'letters') state.level = 'groups';
    else if (state.level === 'groups') state.level = 'list';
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
  areaLocation(state, path, button, back) {
    const lines = path.flatMap((name, index) => ((index + 1) + '. ' + name).match(/.{1,18}/gu));
    const pages = Math.ceil(lines.length / 6);
    this.text('Location' + (pages > 1 ? ' · ' + (state.locationPage + 1) + '/' + pages : ''), 40, 22);
    const start = state.locationPage * 6;
    lines.slice(start, start + 6).forEach((line, i) => this.text(line, 93 + i * 43, 17));
    if (pages > 1) button('Next', 365, () => {
      state.locationPage = (state.locationPage + 1) % pages; this.render();
    }, false, 100, 135);
    button('Back', 365, back, false, pages > 1 ? 245 : 140, pages > 1 ? 135 : 200);
  },
  placesView() {
    const state = this.placesPicker;
    if (!current(this, state)) return;
    const revision = ++state.revision;
    const act = callback => () => {
      if (!current(this, state) || state.revision !== revision) return;
      try { return callback(); }
      catch (_) { state.notice = 'Saved data changed · go Back'; this.render(); }
    };
    const button = (text, y, callback, primary = false, x = 78, w = 324, size = 24) => this.button(text, y, act(callback), primary, x, w, size);
    if (state.locationPage != null) return this.areaLocation(state, state.path, button, () => this.backPlaces());
    const back = (y = 389, x = 140, w = 200) => this.button('Back', y, () => {
      if (current(this, state) && state.revision === revision) this.backPlaces();
    }, false, x, w);
    if (state.level === 'groups' || state.level === 'letters') {
      this.text('NAME PREFIX', 40, 24);
      this.text(state.filter || 'Choose letters or browse', 82, 18);
      this.nameKeys(state, button, () => { state.level = 'list'; this.render(); });
      return;
    }
    const filtered = state.rows.filter(item => item.name.toUpperCase().startsWith(state.filter.toUpperCase()));
    const pages = Math.max(1, Math.ceil(filtered.length / 3));
    state.page = Math.max(0, Math.min(state.page, pages - 1));
    const parent = state.path[state.path.length - 1];
    if (parent) button(label(parent, 21) + ' ⓘ', 44, () => {
      state.locationPage = 0; this.render();
    }, false, 78, 324, 18);
    else this.text('CHOOSE AN AREA', 35, 23);
    if (!state.areas?.length && !state.path.length && !state.notice) {
      this.text('No areas on watch', 183, 20);
      this.text('Settings → Offline areas', 211, 18);
      back(389);
      return;
    }
    if (!parent) this.text(state.filter ? 'Prefix · ' + state.filter : 'Downloaded on watch', 76, 17);
    const search = state.areas?.length;
    button(state.filter ? 'Filter · ' + state.filter.slice(0, 2) : 'Filter', 112, () => { state.level = 'groups'; this.render(); }, false, 78, search ? 120 : 324, state.filter ? 17 : 24);
    if (search) button(state.mode === 'Boulder' ? 'All problems' : 'All routes', 112, () => {
      this.openBook({ areas: state.areas, path: state.path, origin: parent || 'All areas', returnTo: state.returnTo });
    }, false, 205, 197);
    filtered.slice(state.page * 3, state.page * 3 + 3).forEach((item, i) => {
      button(label(item.name, 23) + (item.branch ? ' ›' : ''), 173 + i * 58, () => {
          if (!item.branch) return this.openBook({ areas: item.items, path: state.path, origin: item.name, leaf: true, returnTo: state.returnTo });
          state.path.push(item.name);
          startList(this, state, 'sectors'); this.render(); return;
      });
    });
    if (!filtered.length) this.text(state.filter ? 'No prefix matches · edit Filter' : 'No saved sectors', 231, 20);
    this.text(state.notice || `${filtered.length} found${pages > 1 ? ' · ' + (state.page + 1) + '/' + pages : ''}`, 347, 14);
    if (pages > 1) button('Next', 389, () => { state.page = (state.page + 1) % pages; state.notice = ''; this.render(); }, false, 130, 105);
    back(389, pages > 1 ? 245 : 140, pages > 1 ? 105 : 200);
  }
};
