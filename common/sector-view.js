import { listSectors, saveSector, readSector, deleteSector, clearSectors } from './sector-store.js';
import { usableProblem } from './watch-gps.js';

function catalog(value) {
  if (!Array.isArray(value) || value.length > 24) throw new Error('Invalid sector list');
  const items = [];
  value.forEach(item => {
    if (!item || typeof item.name !== 'string' || !item.name.trim() || item.name !== item.name.trim() || item.name.length > 120
        || !Number.isInteger(item.count) || item.count < 1 || item.count > 30 || items.some(p => p.name === item.name)) throw new Error('Invalid sector list');
    items.push({ name: item.name, count: item.count, ...(item.path ? { path: [...item.path] } : {}) });
  });
  return items;
}
function label(name, limit = 26) {
  if (name.length <= limit) return name;
  const match = name.match(/\[\d+\/\d+\]$/);
  const suffix = match ? match[0].slice(-(limit - 2)) : '';
  return name.slice(0, limit - suffix.length - 1).trimEnd() + '…' + suffix;
}
const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
const hasRoom = (offline, items) => offline.length + items.filter(item => !offline.some(saved => saved.name === item.name)).length <= 24;
function current(page, token) {
  return page.alive === true && page.view === 'sectors' && page.sectorRequest === token
    && (page.session || null) === token.session && page.setup === token.setup;
}
function matches(area, item) {
  return area && area.name === item.name && Array.isArray(area.routes) && area.routes.length === item.count;
}

export const sectorViews = {
  saveNearbySector(area) {
    if (!area?.name || area.name !== area.name.trim() || listSectors().some(item => item.name === area.name)) {
      throw Error('Review existing sector on watch');
    }
    saveSector(area);
    if (this.view === 'sectors') { this.refreshSectors(); this.render(); }
  },
  openSectors(fromPhone = false) {
    this.cancelSectors();
    this.sectorsOrigin = this.view === 'settings' ? 'settings' : ['book', 'gps'].includes(this.view) ? this.view : ['edit', 'problems'].includes(this.view) ? 'edit' : 'setup';
    this.sectorSource = fromPhone ? 'phone' : 'offline';
    this.sectorPage = 0;
    this.sectorRoutePage = 0;
    this.sectorSelected = null;
    this.sectorArea = null;
    this.sectorRoutes = false;
    this.sectorPhone = [];
    this.sectorNotice = '';
    this.refreshSectors();
    this.show('sectors');
    if (fromPhone) return this.loadSectorList();
  },
  cancelSectors() {
    if (this.sectorRequest) this.sectorNotice = this.sectorRequest.kind === 'download'
      ? `Saved ${this.sectorRequest.done}/${this.sectorRequest.items.length} · canceled` : 'Phone request canceled';
    this.sectorRequest = null;
    this.sectorConfirm = null;
  },
  refreshSectors() {
    try { this.sectorOffline = catalog(listSectors()); return true; }
    catch (_) { this.sectorOffline = []; this.sectorNotice = 'Offline library unavailable'; return false; }
  },
  backSectors() {
    if (this.view !== 'sectors') return;
    if (this.sectorRequest) { this.cancelSectors(); this.refreshSectors(); this.render(); return; }
    if (this.sectorConfirm) this.sectorConfirm = null;
    else if (this.sectorRoutes) this.sectorRoutes = false;
    else if (this.sectorSelected) { this.sectorSelected = null; this.sectorArea = null; this.sectorNotice = ''; }
    else {
      this.cancelSectors();
      if (this.sectorsOrigin === 'book') this.openBook();
      else this.show(this.sectorsOrigin || 'setup');
      return;
    }
    this.render();
  },
  sectorsView() {
    if (this.sectorConfirm) { this.sectorConfirmView(); return; }
    const pending = this.sectorRequest;
    if (pending) {
      this.text(pending.kind === 'download' ? (pending.items.length === 1 ? 'DOWNLOADING SECTOR' : 'DOWNLOADING SECTORS') : 'PHONE SECTORS', 48, 23);
      this.text(pending.kind === 'download' ? `Saved ${pending.done} of ${pending.items.length}` : 'Loading phone list…', 124, 23);
      if (pending.kind === 'download') this.text(label(pending.items[pending.done].name), 174, 20);
      this.text('Keep Zepp connected', 224, 18);
      this.button('Back · cancel', 365, () => this.backSectors(), false, 140, 200);
      return;
    }
    if (this.sectorRoutes) { this.sectorRoutesView(); return; }
    if (this.sectorSelected) {
      const item = this.sectorSelected;
      this.text('SECTOR', 44, 24);
      this.text(label(item.name), 95, 21);
      this.text(`${count(item.count, 'route')} · ${this.sectorSource === 'offline' ? 'saved on watch' : 'on phone'}`, 139, 19);
      if (this.sectorSource === 'offline') {
        if (this.sectorArea) this.button(this.session?.mode === 'Boulder' ? 'Browse problems' : 'Browse routes', 192, () => { this.sectorRoutePage = 0; this.sectorRoutes = true; this.sectorNotice = ''; this.render(); }, true);
        this.button('Delete sector', 255, () => { this.sectorConfirm = { type: 'delete', item }; this.render(); });
      } else this.button('Download', 192, () => this.confirmSectorDownload([item]), true);
      this.text((this.sectorNotice || '').slice(0, 34), 318, 17);
      this.button('Back', 376, () => this.backSectors(), false, 140, 200);
      return;
    }
    const offline = this.sectorSource !== 'phone';
    const items = offline ? this.sectorOffline : this.sectorPhone;
    const pages = Math.max(1, Math.ceil(items.length / 3));
    const page = Math.max(0, Math.min(this.sectorPage || 0, pages - 1));
    this.sectorPage = page;
    this.text(offline ? 'OFFLINE AREAS' : 'PHONE AREAS', 36, 24);
    const removable = items.length > 0 || this.sectorNotice === 'Offline library unavailable';
    this.button(offline ? 'From phone' : 'On watch', 79, () => {
      this.cancelSectors(); this.sectorSource = offline ? 'phone' : 'offline'; this.sectorPage = 0; this.sectorNotice = '';
      if (offline) return this.loadSectorList();
      this.refreshSectors(); this.render();
    }, offline && !removable, offline && !removable ? 140 : 80, offline && !removable ? 200 : 155);
    if (!offline || removable) this.button(offline ? 'Remove all' : 'Refresh', 79, () => {
      if (!offline) return this.loadSectorList();
      this.sectorConfirm = { type: 'clear' }; this.render();
    }, false, 245, 155);
    items.slice(page * 3, page * 3 + 3).forEach((item, i) => {
      this.button(`${label(item.name, 20)} · ${item.count}`, 143 + i * 58, () => {
        this.sectorSelected = item; this.sectorNotice = ''; this.sectorArea = null;
        if (offline) {
          try {
            const area = readSector(item.name);
            if (!matches(area, item)) throw new Error('Unavailable');
            this.sectorArea = area;
          } catch (_) { this.sectorNotice = 'Saved sector unavailable'; }
        }
        this.render();
      });
    });
    if (!items.length) {
      this.text(offline ? 'No areas on watch' : 'No areas on phone', 192, 23);
      this.text(offline ? 'Tap From phone to download' : 'Save an area in the phone app', 236, 17);
    }
    const routeCount = this.sectorOffline.reduce((n, item) => n + item.count, 0);
    this.text((this.sectorNotice || `${count(this.sectorOffline.length, 'sector')} · ${count(routeCount, 'route')} offline`).slice(0, 36), 315, 16);
    if (!offline && items.length) this.button('Get all', 345, () => this.confirmSectorDownload(items), true, pages > 1 ? 80 : 140, pages > 1 ? 155 : 200);
    const browse = offline && items.length && this.session?.mode === 'Boulder';
    if (browse) this.button('Browse areas', 345, () => this.openPlaces('sectors'), true, pages > 1 ? 80 : 140, pages > 1 ? 170 : 200, 21);
    if (pages > 1) this.button('More', 345, () => { this.sectorPage = (page + 1) % pages; this.render(); }, false, browse ? 260 : offline ? 140 : 245, browse ? 140 : offline ? 200 : 155);
    if (offline) {
      this.button('Sync region', 402, () => this.loadSectorList(true), false, 135, 110, 17);
    }
    this.button('Back', 402, () => this.backSectors(), false, offline ? 255 : 140, offline ? 90 : 200, 20);
  },
  useSavedProblem(route, attempt) {
    if (this.session?.mode !== 'Boulder' || this.session.phase !== 'rest' || !usableProblem(route)) return;
    if (this.sectorsOrigin === 'edit') {
      if (!attempt || this.attempt() !== attempt) return;
      attempt.routeName = route.name; attempt.system = route.pitches[0].system; attempt.grade = route.pitches[0].grade;
      this.persist(true); this.show('edit'); return;
    }
    if (this.sectorsOrigin === 'gps') this.chooseRoute(route, true);
  },
  sectorRoutesView() {
    const boulder = this.session && this.session.mode === 'Boulder';
    const routes = boulder ? this.sectorArea.routes.filter(usableProblem) : this.rockRoutes(this.sectorArea.routes);
    const pages = Math.max(1, Math.ceil(routes.length / 3));
    const page = Math.max(0, Math.min(this.sectorRoutePage || 0, pages - 1));
    this.sectorRoutePage = page;
    this.text(label(this.sectorArea.name), 36, 20);
    const setup = this.setup, session = this.session, area = this.sectorArea;
    const revision = this.sectorRoutesRevision = (this.sectorRoutesRevision || 0) + 1;
    const canPreview = !session && (['setup', 'book'].includes(this.sectorsOrigin) || this.sectorsOrigin === 'settings');
    const canChoose = ['gps', 'book'].includes(this.sectorsOrigin) && this.session && ['Outdoor', 'Boulder'].includes(this.session.mode) && this.session.phase === 'rest';
    const canEdit = this.sectorsOrigin === 'edit' && boulder && session.phase === 'rest';
    const attempt = canEdit && this.attempt();
    this.text(canEdit ? 'Choose problem for this climb' : canChoose ? (boulder ? 'Choose problem · no GPS needed' : 'Choose route · no GPS needed') : canPreview ? 'Tap a route to inspect pitches' : 'Browse · choose at rest', 72, 16);
    this.text((this.sectorNotice || `${page + 1}/${pages} · ${count(routes.length, 'route')}`).slice(0, 34), 105, 14);
    if (!routes.length) this.text(boulder ? 'No problems in this sector' : 'No routes in this sector', 190, 22);
    routes.slice(page * 3, page * 3 + 3).forEach((route, i) => {
      this.button(label(route.name), 137 + i * 80, () => {
        if (!this.alive || this.focusLost || this.view !== 'sectors' || !this.sectorRoutes || this.sectorRoutesRevision !== revision || this.session !== session || this.setup !== setup || this.sectorArea !== area || !area.routes.includes(route)) return;
        if (canPreview) {
          this.previewGuide(route, 'sectors'); return;
        }
        if (canEdit || (boulder && canChoose)) return this.useSavedProblem(route, attempt);
        if (!canChoose || session.phase !== 'rest') {
          this.sectorNotice = 'Choose at rest from GPS'; this.render(); return;
        }
        this.chooseRoute(route, true);
      });
      const first = route.pitches[0];
      const hint = canPreview ? (route.pitches.length > 1 ? `${route.pitches.length} pitches · ${first.system} ${first.grade}…` : `Route grade · ${first.system} ${first.grade}`)
        : route.pitches.map(p => `${p.system} ${p.grade}`).join(' / ').slice(0, 37);
      this.text(hint, 189 + i * 80, 14);
    });
    if (pages > 1) this.button('More', 402, () => { this.sectorRoutePage = (page + 1) % pages; this.render(); }, false, 130, 105);
    this.button('Back', 402, () => this.backSectors(), false, pages > 1 ? 245 : 140, pages > 1 ? 105 : 200);
  },
  confirmSectorDownload(items, destination = null) {
    if (!this.alive || this.view !== 'sectors' || (!destination && this.sectorSource !== 'phone') || this.sectorRequest) return;
    let selected;
    try { selected = catalog(items); } catch (_) { this.sectorNotice = 'Invalid selection'; this.render(); return; }
    if (!selected.length) return;
    if (!destination && selected.some(item => !this.sectorPhone.some(p => p.name === item.name && p.count === item.count))) {
      this.sectorNotice = 'Phone list changed · refresh'; this.render(); return;
    }
    if (!this.refreshSectors()) { this.render(); return; }
    if (!hasRoom(this.sectorOffline, selected)) { this.sectorNotice = 'Limit 24 · delete or pick fewer'; this.render(); return; }
    this.sectorConfirm = { type: 'download', items: selected, destination };
    this.render();
  },
  sectorConfirmView() {
    const action = this.sectorConfirm;
    this.text(action.type === 'download' ? (action.destination ? 'SYNC REGION?' : action.items.length === 1 ? 'DOWNLOAD SECTOR?' : 'DOWNLOAD SECTORS?') : action.type === 'delete' ? 'DELETE SECTOR?' : 'REMOVE ALL AREAS?', 70, 24);
    if (action.type === 'download') {
      const replacements = action.items.filter(item => this.sectorOffline.some(p => p.name === item.name)).length;
      if (action.destination) this.text(`Destination · ${label(action.destination.name, 24)}`, 112, 17);
      else if (action.items.length === 1) this.text(label(action.items[0].name), 112, 17);
      this.text(`${action.items.length} selected · ${count(replacements, 'replacement')}`, action.items.length === 1 || action.destination ? 149 : 135, 19);
      this.text(action.destination && action.destination.cached ? 'Replaces same-name · stale cache' : 'Replaces same-name downloads', action.items.length === 1 || action.destination ? 190 : 178, 18);
    } else this.text(action.type === 'delete' ? label(action.item.name) : 'Only downloads on this watch', 140, 20);
    if (action.type === 'clear') this.text('Phone copies are kept', 178, 18);
    this.button(action.type === 'download' ? 'Download' : action.type === 'delete' ? 'Delete' : 'Remove all', 242, () => this.applySectorAction(), action.type === 'download');
    this.button('Back', 365, () => this.backSectors(), action.type !== 'download', 140, 200, 24, action.type !== 'download');
  },
  async loadSectorList(destination = false) {
    if (!this.alive || this.view !== 'sectors' || this.sectorRequest) return;
    const token = { kind: 'list', session: this.session || null, setup: this.setup };
    this.sectorRequest = token; this.sectorNotice = '';
    this.sectorPhone = []; this.sectorPage = 0; this.sectorSelected = null; this.sectorArea = null; this.sectorRoutes = false;
    this.render();
    let destinationInfo = null;
    try {
      const reply = await this.request(destination ? { method: 'climbSectors', destination: true } : { method: 'climbSectors' }, { timeout: 15000 });
      if (!current(this, token)) return;
      const sectors = catalog(reply && reply.sectors);
      if (!destination) this.sectorPhone = sectors;
      this.sectorNotice = sectors.length ? 'Choose one or Get all' : 'No sectors on phone';
      this.sectorPage = 0;
      if (destination) {
        if (!sectors.length) this.sectorNotice = 'Save a destination in phone Areas';
        else if (typeof reply.name !== 'string' || !reply.name.trim() || !Number.isSafeInteger(reply.revision) || reply.revision < 1 || typeof reply.cached !== 'boolean') throw new Error('Invalid destination');
        else destinationInfo = { name: reply.name, revision: reply.revision, cached: reply.cached, session: token.session, setup: token.setup, items: sectors };
      }
    } catch (_) { if (current(this, token)) this.sectorNotice = 'Phone unavailable or invalid list'; }
    finally {
      if (this.sectorRequest === token) {
        const active = current(this, token);
        this.sectorRequest = null;
        if (active && destinationInfo) this.confirmSectorDownload(destinationInfo.items, destinationInfo);
        else if (active) this.render();
      }
    }
  },
  async applySectorAction() {
    const action = this.sectorConfirm;
    if (!this.alive || !action || this.view !== 'sectors' || this.sectorRequest) return;
    if (action.destination && ((this.session || null) !== action.destination.session || this.setup !== action.destination.setup)) {
      this.sectorConfirm = null; this.sectorNotice = 'Destination changed · sync again'; this.render(); return;
    }
    this.sectorConfirm = null;
    if (action.type !== 'download') {
      try {
        if (action.type === 'delete') deleteSector(action.item.name); else clearSectors();
        this.sectorSelected = null; this.sectorArea = null; this.sectorRoutes = false;
        this.sectorNotice = action.type === 'delete' ? 'Sector deleted' : 'Downloads cleared';
      } catch (_) { this.sectorNotice = 'Could not remove downloads'; }
      this.refreshSectors(); this.render(); return;
    }
    if (!this.refreshSectors()) { this.render(); return; }
    if (!hasRoom(this.sectorOffline, action.items)) { this.sectorNotice = 'Limit 24 · delete or pick fewer'; this.render(); return; }
    const token = { kind: 'download', session: this.session || null, setup: this.setup, items: action.items, done: 0 };
    this.sectorRequest = token;
    this.render();
    try {
      for (const item of token.items) {
        const reply = await this.request(action.destination
          ? { method: 'climbSector', revision: action.destination.revision, name: item.name }
          : { method: 'climbSector', name: item.name }, { timeout: 15000 });
        if (!current(this, token)) return;
        if (!matches(reply && reply.area, item)) throw new Error('Sector changed');
        saveSector(reply.area);
        token.done++;
        if (token.done < token.items.length) this.render();
      }
      this.sectorNotice = `Saved ${count(token.done, 'sector')} of ${token.items.length}`;
    } catch (_) {
      if (current(this, token)) this.sectorNotice = `Saved ${token.done}/${token.items.length} · stopped`;
    } finally {
      if (this.sectorRequest === token) {
        const active = current(this, token);
        this.sectorRequest = null;
        if (active) {
          this.sectorSource = 'offline'; this.sectorSelected = null; this.sectorArea = null;
          this.refreshSectors(); this.render();
        }
      }
    }
  }
};
