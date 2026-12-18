const KEY = 'climb-straps';
const C = { white: 0xf4f7fa, lime: 0xc5fa45, cyan: 0x72dce8, muted: 0x9aaaba, coral: 0xff887a };
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -';
const plain = value => value && typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const address = value => typeof value === 'string' && /^[0-9a-f]{12}$/.test(value);
const cleanText = (value, limit) => typeof value === 'string' && value.length <= limit && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
const active = page => page.alive === true && page.view === 'straps' && page.strapManagerActive && !page.session && !page.focusLost
  && (typeof page.foreground !== 'function' || page.foreground());
const message = value => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 34) || 'Unavailable' : 'Unavailable';

function preferences(raw) {
  if (raw == null) return { devices: [], selected: null };
  if (typeof raw === 'string' && raw.length > 4096) throw Error('Oversized strap settings');
  const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!plain(value) || !Array.isArray(value.devices) || value.devices.length > 5
      || Object.keys(value).some(key => !['devices', 'selected'].includes(key))) throw Error('Invalid strap settings');
  const devices = value.devices.map(row => {
    if (!plain(row) || !address(row.address) || !cleanText(row.name, 40) || !row.name
        || (row.alias !== undefined && (!cleanText(row.alias, 12) || !/^[A-Z0-9 -]*$/.test(row.alias)))
        || (row.only !== undefined && typeof row.only !== 'boolean')
        || Object.keys(row).some(key => !['address', 'name', 'alias', 'only'].includes(key))) throw Error('Invalid strap settings');
    return { address: row.address, name: row.name, alias: row.alias || '', only: row.only === true };
  });
  if (new Set(devices.map(row => row.address)).size !== devices.length) throw Error('Duplicate saved strap');
  const selected = value.selected == null ? null : value.selected;
  if (selected !== null && !devices.some(row => row.address === selected)) throw Error('Unknown saved strap');
  return { devices, selected };
}
function cache(page, value) {
  page.strapPreferences = value;
  page.strapCacheRead = true;
  const selected = value.devices.find(row => row.address === value.selected);
  page.strapSelection = selected ? { address: selected.address, name: selected.alias || selected.name, only: selected.only } : null;
}
function load(page, force = false) {
  if (page.strapCacheRead && !force) return;
  try { cache(page, preferences(page.dataStorage.getItem(KEY))); }
  catch (_) {
    // A failed refresh must retain a previously validated strict selection.
    if (!page.strapPreferences) cache(page, { devices: [], selected: null });
    page.strapCacheRead = true;
    page.strapNotice = 'Saved strap settings unavailable';
  }
}
function save(page, edit) {
  load(page);
  try {
    const next = { selected: page.strapPreferences.selected, devices: page.strapPreferences.devices.map(row => ({ ...row })) };
    edit(next);
    page.dataStorage.setItem(KEY, JSON.stringify(next));
    const written = preferences(page.dataStorage.getItem(KEY));
    if (JSON.stringify(written) !== JSON.stringify({ devices: next.devices, selected: next.selected })) throw Error('Write not verified');
    cache(page, written);
    return true;
  } catch (_) { page.strapNotice = 'Could not save strap settings'; return false; }
}
function stopRequest(page) {
  const request = page.strapRequest;
  page.strapRequest = null;
  if (request && page.strap) { try { page.strap.stop(); } catch (_) {} }
}
function suffix(page, row) {
  const rows = page.strapPreferences.devices.concat(page.strapResults || []);
  for (const length of [4, 6, 8, 12]) {
    const end = row.address.slice(-length);
    if (!rows.some(other => other.address !== row.address && other.address.endsWith(end))) return end;
  }
  return row.address;
}
function label(page, row) {
  const end = suffix(page, row), name = row.alias || row.name;
  const room = Math.min(18 - end.length - 3, /[MW\u2e80-\uffff]/.test(name) ? 8 : 18);
  const letters = Array.from(name);
  return `${letters.length > room ? letters.slice(0, Math.max(1, room - 1)).join('') + '…' : name} · ${end}`;
}
function chosen(page) {
  return page.strapChosen && (page.strapPreferences.devices.find(row => row.address === page.strapChosen.address)
    || { ...page.strapChosen, alias: '', only: page.strapDraftOnly === true });
}
function select(page, row, origin) {
  stopRequest(page);
  page.strapChosen = { address: row.address, name: row.name };
  page.strapDraftOnly = row.only === true;
  page.strapOrigin = origin; page.strapScreen = 'device'; page.strapNotice = ''; page.render();
}
function begin(page, kind, target) {
  if (!active(page) || (kind === 'battery' && page.strapRequest && page.strapRequest.kind === 'battery')) return;
  stopRequest(page);
  const token = { kind };
  page.strapRequest = token;
  if (kind === 'scan') { page.strapResults = []; page.strapScanPage = 0; page.strapScreen = 'scan'; }
  page.strapNotice = kind === 'scan' ? 'Scanning…' : 'Checking battery…'; page.render();
  const current = () => active(page) && page.strapRequest === token;
  const end = status => {
    if (!current()) return;
    page.strapRequest = null; page.strapNotice = message(status); page.render();
  };
  try {
    if (!page.strap || typeof page.strap[kind] !== 'function') throw Error('Unavailable');
    const result = kind === 'scan' ? page.strap.scan(device => {
      if (!current() || !device || !address(device.address)) return;
      const name = typeof device.name === 'string' ? device.name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 40) || 'HR strap' : 'HR strap';
      const old = page.strapResults.find(row => row.address === device.address);
      if (old && old.name === name) return;
      if (old) old.name = name;
      else if (page.strapResults.length < 12) page.strapResults.push({ address: device.address, name });
      else return;
      page.render();
    }, end) : page.strap.battery(target.address, end);
    if (result === false && current()) end('Unavailable');
  } catch (_) { if (current()) { stopRequest(page); page.strapNotice = 'Unavailable'; page.render(); } }
}

export const strapViews = {
  selectedStrap() {
    load(this);
    return this.strapSelection ? { ...this.strapSelection } : null;
  },
  openStraps() {
    if (!this.alive || this.session || this.focusLost) return;
    this.closeStraps();
    if (this.heart) { try { this.heart.stop(); } catch (_) {} }
    this.strapNotice = ''; load(this, true);
    this.strapManagerActive = true; this.strapScreen = 'list'; this.strapPage = 0;
    this.strapScanPage = 0; this.strapResults = []; this.show('straps');
  },
  closeStraps() {
    stopRequest(this);
    this.strapManagerActive = false; this.strapRevision = (this.strapRevision || 0) + 1;
    this.strapResults = []; this.strapChosen = null; this.strapAlias = null; this.strapScreen = 'list';
  },
  backStraps() {
    if (this.view !== 'straps' || !this.strapManagerActive) return;
    stopRequest(this);
    if (this.strapScreen === 'rename' || this.strapScreen === 'forget') { this.strapScreen = 'device'; this.strapAlias = null; }
    else if (this.strapScreen === 'device') { this.strapScreen = this.strapOrigin === 'scan' ? 'scan' : 'list'; this.strapChosen = null; }
    else if (this.strapScreen === 'scan') this.strapScreen = 'list';
    else { this.closeStraps(); this.show('home'); return; }
    this.strapNotice = ''; this.render();
  },
  strapsView() {
    if (!active(this)) { this.closeStraps(); this.text('HR straps unavailable', 170, 23, C.muted); return; }
    load(this);
    const revision = this.strapRevision = (this.strapRevision || 0) + 1;
    const button = (title, y, action, primary = false, x = 78, width = 324) => this.button(title, y, () => {
      if (active(this) && this.strapRevision === revision) action();
    }, primary, x, width);
    const notice = y => this.text(this.strapNotice || '', y, 16, C.muted);
    const prefs = this.strapPreferences;
    const device = chosen(this);
    if (this.strapScreen === 'forget' && device) {
      this.text('FORGET STRAP?', 65, 25, C.coral);
      this.text(label(this, device), 125, 21, C.white);
      this.text(prefs.selected === device.address ? 'HR returns to watch only' : 'Remove from this watch', 177, 18, C.muted);
      notice(215);
      button('Forget', 260, () => {
        if (save(this, next => {
          next.devices = next.devices.filter(row => row.address !== device.address);
          if (next.selected === device.address) next.selected = null;
        })) { this.strapChosen = null; this.strapScreen = 'list'; this.strapNotice = 'Strap forgotten'; }
        this.render();
      }, true);
      button('Cancel', 365, () => this.backStraps(), false, 140, 200); return;
    }
    if (this.strapScreen === 'rename' && device) {
      const index = this.strapCharacter || 0, char = alphabet[index];
      this.text('RENAME STRAP', 40, 24, C.cyan);
      this.text(label(this, device), 82, 18, C.muted);
      this.text(this.strapAlias || 'No alias', 126, 26, C.white);
      this.text(this.strapNotice || `${(this.strapAlias || '').length}/12 · watch only`, 168, 16, C.muted);
      this.text(char === ' ' ? 'Space' : char, 205, 28, C.lime);
      button('Prev', 252, () => { this.strapCharacter = (index + alphabet.length - 1) % alphabet.length; this.render(); }, false, 85, 95);
      button('Add', 252, () => {
        if (this.strapAlias.length < 12) { this.strapAlias += char; this.strapNotice = ''; } else this.strapNotice = 'Alias limit 12';
        this.render();
      }, false, 190, 95);
      button('Next', 252, () => { this.strapCharacter = (index + 1) % alphabet.length; this.render(); }, false, 295, 100);
      button('Delete', 309, () => { this.strapAlias = this.strapAlias.slice(0, -1); this.strapNotice = ''; this.render(); }, false, 80, 155);
      button('Reset alias', 309, () => { this.strapAlias = ''; this.strapNotice = ''; this.render(); }, false, 245, 155);
      button('Save', 366, () => {
        if (save(this, next => {
          const row = next.devices.find(row => row.address === device.address); if (!row) throw Error('Missing strap'); row.alias = this.strapAlias.trim();
        })) { this.strapScreen = 'device'; this.strapAlias = null; this.strapNotice = 'Alias saved'; }
        this.render();
      }, true, 80, 155);
      button('Cancel', 366, () => this.backStraps(), false, 245, 155); return;
    }
    if (this.strapScreen === 'device' && device) {
      const saved = prefs.devices.some(row => row.address === device.address);
      this.text(saved ? 'SAVED HR STRAP' : 'FOUND HR STRAP', 36, 24, C.cyan);
      this.text(label(this, device), 78, 22, C.white);
      this.text(prefs.selected === device.address ? 'Selected for session HR' : saved ? 'Saved on this watch' : 'Save to connect during sessions', 114, 17, C.muted);
      notice(146);
      if (saved || prefs.devices.length < 5) button(saved && prefs.selected === device.address ? 'Done' : saved ? 'Use strap' : 'Save & use', 182, () => {
        if (saved && prefs.selected === device.address) { this.closeStraps(); this.show('home'); return; }
        if (save(this, next => {
          if (!next.devices.some(row => row.address === device.address)) {
            if (next.devices.length >= 5) throw Error('Limit reached');
            next.devices.push({ address: device.address, name: device.name, alias: '', only: device.only });
          }
          next.selected = device.address;
        })) { stopRequest(this); this.strapOrigin = 'saved'; this.strapNotice = 'Strap selected'; }
        this.render();
      }, true);
      else this.text('5 saved · forget one first', 198, 20, C.coral);
      button(device.only ? 'Strap only' : 'Watch fallback', 241, () => {
        if (saved) save(this, next => {
          const row = next.devices.find(row => row.address === device.address); if (!row) throw Error('Missing strap'); row.only = !row.only;
        });
        else this.strapDraftOnly = !device.only;
        this.render();
      });
      this.text(device.only ? 'No HR if strap signal is missing' : 'Watch fills missing strap HR', 295, 16, C.muted);
      button(this.strapRequest && this.strapRequest.kind === 'battery' ? 'Checking…' : 'Battery', 327, () => begin(this, 'battery', device), false, saved ? 80 : 140, saved ? 155 : 200);
      if (saved) button('Rename', 327, () => {
        stopRequest(this); this.strapAlias = device.alias; this.strapCharacter = 0; this.strapScreen = 'rename'; this.strapNotice = ''; this.render();
      }, false, 245, 155);
      if (saved) button('Forget', 384, () => { stopRequest(this); this.strapScreen = 'forget'; this.strapNotice = ''; this.render(); }, false, 130, 105);
      button('Back', 384, () => this.backStraps(), false, saved ? 245 : 140, saved ? 105 : 200); return;
    }
    const scan = this.strapScreen === 'scan';
    const rows = scan ? this.strapResults : prefs.devices;
    const pages = Math.max(1, Math.ceil(rows.length / 3));
    const field = scan ? 'strapScanPage' : 'strapPage';
    const page = this[field] = Math.max(0, Math.min(this[field] || 0, pages - 1));
    this.text(scan ? 'FIND HR STRAPS' : 'HR STRAPS', 36, 24, C.cyan);
    if (scan) {
      this.text('Wake your Bluetooth strap', 78, 17, C.muted);
      if (rows.length || this.strapNotice !== 'Scan done') notice(106);
    } else {
      const selected = prefs.devices.find(row => row.address === prefs.selected);
      this.text(selected ? label(this, selected) : 'Watch HR only', 78, 18, C.white);
      notice(107);
      button('Scan', 137, () => begin(this, 'scan'), false, 80, 155);
      button('Watch only', 137, () => {
        if (save(this, next => { next.selected = null; })) this.strapNotice = 'Watch HR selected';
        this.render();
      }, false, 245, 155);
    }
    rows.slice(page * 3, page * 3 + 3).forEach((row, i) => button(label(this, row), (scan ? 145 : 199) + i * 57, () => select(this, row, scan ? 'scan' : 'saved')));
    if (!rows.length && (!scan || !this.strapRequest)) this.text(scan ? 'No straps found' : 'No saved HR straps', scan ? 205 : 238, 21, C.muted);
    if (rows.length) this.text(`${rows.length}${scan ? ' found' : '/5 saved'}${pages > 1 ? ` · ${page + 1}/${pages}` : ''}`, scan ? 319 : 365, 16, C.muted);
    else if (!scan) this.text('Up to 5 saved straps', 365, 16, C.muted);
    if (pages > 1) button('More', scan ? 350 : 395, () => { this[field] = (page + 1) % pages; this.render(); }, false, 130, 105);
    if (scan) button(this.strapRequest ? 'Stop scan' : 'Scan again', 350, () => {
      if (this.strapRequest) { stopRequest(this); this.strapNotice = 'Scan stopped'; this.render(); } else begin(this, 'scan');
    }, false, pages > 1 ? 245 : 140, pages > 1 ? 155 : 200);
    button('Back', scan ? 407 : 395, () => this.backStraps(), false, pages > 1 && !scan ? 245 : 140, pages > 1 && !scan ? 105 : 200);
  }
};
