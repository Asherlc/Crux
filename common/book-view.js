import { nearbyBook } from './route-book.js';
import { validFix, rangeTo } from './outdoor.js';
import { gradeRank } from './grades.js';
import { preferCrag, routeSignature, mapPoint } from './watch-gps.js';

const GROUPS = ['ABCDEF', 'GHIJKL', 'MNOPQR', 'STUVWX', 'YZ', '01234', '56789', ' ()-./'];
function short(value, max = 25) {
  const chars = Array.from(value);
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : value;
}
function rowGrade(row) { return row.system ? `${row.system} ${row.grade}` : row.grade; }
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
    (!state.auto || ((page.routePrompt || null) === state.ownerPrompt &&
      (!state.prompt || (state.prompt.session === s && state.prompt.current === state.current && state.prompt.phase === state.phase))));
}
function livePoint(page) {
  const point = page.gpsEnabled !== false && typeof page.liveFix === 'function' ? page.liveFix() : null;
  return validFix(point) ? { lat: point.lat, lon: point.lon } : null;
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
  state.rows = []; state.page = 0; state.filter = ''; state.grade = ''; state.selected = null;
  reviewGuide(state, null);
  state.level = 'list'; state.point = { ...point }; state.origin = origin; state.notice = '';
  try { state.rows = preferCrag(copyRows(nearbyBook(point), point), page.mapTarget); }
  catch (_) { state.notice = 'Route book unavailable · go Back'; }
  page.render();
}
function choose(page, state, row) {
  if (state.auto && row) {
    const point = livePoint(page);
    if (!point || rangeTo(point, row.point).metres > 150) {
      state.notice = point ? 'Now beyond 150 m · review GPS' : 'Fresh GPS needed to start'; page.render(); return;
    }
  }
  if (row) {
    const guide = page.localBookGuide?.(row) || null;
    if (!current(page, state)) return;
    if (row.system && !guide) { state.notice = 'Complete local guide unavailable · choose another route'; page.render(); return; }
    if ((guide ? routeSignature(guide) : null) !== state.guideSignature) {
      reviewGuide(state, guide); state.notice = 'Local guide changed · review again'; page.render(); return;
    }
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
    let point = null, rows = [];
    const prompt = options.prompt || null;
    if (auto) {
      if (!s || s.mode !== 'Outdoor' || s.phase === 'paused' || (s.current && !options.switching)) return false;
      if (prompt && (this.routePrompt !== prompt || prompt.session !== s || prompt.phase !== s.phase || prompt.current !== s.current)) return false;
      point = livePoint(this);
      if (!point) return false;
      rows = preferCrag(copyRows(options.rows, point), this.mapTarget);
      if (!rows.length) return false;
    } else if (this.view !== 'sectors') return false;
    this.closeBook();
    const state = this.bookPicker = { session: s, setup: this.setup, mode: (s || this.setup).mode,
      phase: s && s.phase, current: s && s.current, startedAt: s && s.startedAt, auto, prompt,
      ownerPrompt: this.routePrompt || null, switching: options.switching === true,
      rows, point, origin: auto ? 'Live GPS · opening fix' : '', level: auto ? 'list' : 'origin',
      page: 0, gradePage: 0, filter: '', grade: '', selected: null, guide: null, guideSignature: null, guidePitch: 0, guideGrade: null, notice: '', revision: 0 };
    if (!auto) {
      try { this.readAreaCache(); } catch (_) { state.notice = 'Saved map unavailable'; }
      state.map = mapPoint(this); state.live = s && s.phase !== 'paused' ? livePoint(this) : null;
    }
    this.show('book');
    return true;
  },
  closeBook() { this.bookPicker = null; },
  backBook() {
    const state = this.bookPicker;
    if (!current(this, state)) { this.closeBook(); return; }
    state.notice = '';
    if (state.level === 'letters') state.level = 'groups';
    else if (['groups', 'grades', 'detail'].includes(state.level)) {
      state.level = 'list'; state.selected = null; reviewGuide(state, null);
    }
    else if (!state.auto && state.level === 'list') state.level = 'origin';
    else {
      this.closeBook();
      this.show(state.auto ? state.prompt ? 'routePrompt' : 'live' : 'sectors');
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
    const unlisted = (y = 360, x = 245, w = 155) => button('Unlisted', y, () => choose(this, state, null), false, x, w);
    const footer = next => {
      if (next) button('Next', 360, next, false, 80, 155);
      if (state.auto) { unlisted(360, next ? 245 : 140, next ? 155 : 200); button('Back', 418, () => this.backBook(), false, 180, 120); }
      else button('Back', 360, () => this.backBook(), false, next ? 245 : 140, next ? 155 : 200);
    };
    if (state.level === 'origin') {
      this.text('ROUTE BOOK', 40, 24);
      this.text('Offline · choose lookup origin', 84, 18);
      const canGPS = this.session && this.session.phase !== 'paused' && this.gpsEnabled !== false;
      if (canGPS) button(state.live ? 'Live GPS' : 'Check GPS', 153, () => {
        const point = livePoint(this);
        if (!point) { state.notice = 'Use GPS or select a map point'; this.render(); return; }
        lookup(this, state, point, 'Live GPS · opening fix');
      }, !state.map);
      if (state.map) button(short(state.map.label), canGPS ? 215 : 153, () => {
        const latest = mapPoint(this);
        if (!latest || latest.label !== state.map.label || latest.point.lat !== state.map.point.lat || latest.point.lon !== state.map.point.lon) {
          state.notice = 'Map point changed · reopen book'; this.render(); return;
        }
        lookup(this, state, latest.point, latest.label);
      }, true);
      if (!state.map && !canGPS) {
        this.text(this.session ? 'Choose a map in Controls → Maps' : 'Controls → Maps before starting', 170, 17);
        this.text(this.session ? 'Or use GPS while recording' : 'Or use GPS during a session', 210, 17);
      }
      this.text(state.notice || (state.map ? '150 m around the chosen point' : canGPS ? 'Use GPS or select a saved map' : ''), 290, 17);
      button('Back', 365, () => this.backBook(), false, 140, 200);
      return;
    }
    if (state.level === 'groups' || state.level === 'letters') {
      this.text('NAME PREFIX', 40, 24);
      this.text(state.filter || 'Choose letters or browse', 82, 18);
      const values = state.level === 'groups' ? GROUPS : Array.from(state.group);
      values.forEach((value, index) => button(state.level === 'groups' ? value === ' ()-./' ? 'Other' : value : value === ' ' ? 'Space' : value,
        125 + Math.floor(index / 2) * 54, () => {
          if (state.level === 'groups') { state.group = value; state.level = 'letters'; }
          else { if (state.filter.length < 12) state.filter += value; state.level = 'groups'; state.page = 0; }
          this.render();
        }, false, index % 2 ? 245 : 80, 155));
      button('Delete', 345, () => { state.filter = state.filter.slice(0, -1); state.page = 0; this.render(); }, false, 80, 155);
      button('Reset', 345, () => { state.filter = ''; state.page = 0; this.render(); }, false, 245, 155);
      button('Done', 403, () => { state.level = 'list'; this.render(); }, true, state.auto ? 135 : 160, state.auto ? 100 : 160);
      if (state.auto) unlisted(403, 245, 100);
      return;
    }
    if (state.level === 'detail') {
      const row = state.selected;
      this.text(state.guide ? 'LOCAL GUIDE' : 'ROUTE REFERENCE', 40, 23);
      this.routeTitle(row.name);
      const canUse = state.auto || (this.session ? this.session.mode === 'Outdoor' && this.session.phase === 'rest' : this.setup.mode === 'Outdoor');
      if (state.guide) {
        const pitches = state.guide.pitches, pitch = pitches[state.guidePitch];
        const system = pitches[0].system;
        this.text(canUse ? `${pitches.length} pitches · hardest ${system} ${state.guideGrade.grade}`
          : `Preview only · ${pitches.length} pitches · ${state.guideGrade.grade} ${system}`, 224, canUse ? 16 : 14);
        this.text(state.notice || `${state.sharedPoint ? 'Shared GPS' : 'Book'} · ≈${row.grade} ${row.system || 'YDS'} overall · ≈${Math.round(row.metres)} m`, 258, 13);
        button(`P${state.guidePitch + 1}/${pitches.length} · ${pitch.system} ${pitch.grade} · Next`, 294, () => {
          state.guidePitch = (state.guidePitch + 1) % pitches.length; this.render();
        }, false, 78, 324, 18);
      } else {
        this.text(row.grade + ' ' + (row.system || 'YDS') + ' · ≈' + Math.round(row.metres) + ' m', 224, 22);
        this.text(short(row.location || state.origin, 32), 264, 14);
        this.text(state.notice || (canUse ? 'From ' + short(state.origin, 32) : 'Preview only · Climbing setup or rest'), 296, 13);
        this.text(state.sharedPoint ? 'Shared GPS · overall grade only' : 'Approximate · overall grade only', 326, 13);
      }
      if (canUse) button(state.auto ? 'Start route' : this.session ? 'Use route' : 'Prepare route', 360, () => choose(this, state, row), true, 80, 155, !state.auto && !this.session ? 20 : 24);
      if (state.auto) { unlisted(); button('Back', 418, () => this.backBook(), false, 180, 120); }
      else button('Back', 360, () => this.backBook(), false, canUse ? 245 : 140, canUse ? 155 : 200);
      return;
    }
    const grades = [...new Set(state.rows.map(rowGrade))];
    if (state.level === 'grades') {
      const pages = Math.max(1, Math.ceil(grades.length / 3));
      state.gradePage = Math.max(0, Math.min(state.gradePage, pages - 1));
      this.text('FILTER GRADE', 35, 23);
      this.text(state.grade || 'All grades', 73, 16);
      button('All grades', 105, () => { state.grade = ''; state.page = 0; state.level = 'list'; this.render(); });
      grades.slice(state.gradePage * 3, state.gradePage * 3 + 3).forEach((grade, i) => button(grade, 160 + i * 58, () => {
        state.grade = grade; state.page = 0; state.level = 'list'; this.render();
      }));
      this.text(`${grades.length} ${grades.length === 1 ? 'grade' : 'grades'} · ${state.gradePage + 1}/${pages}`, 330, 12);
      footer(pages > 1 ? () => { state.gradePage = (state.gradePage + 1) % pages; this.render(); } : null);
      return;
    }
    const rows = state.rows.filter(row => row.name.toUpperCase().startsWith(state.filter.toUpperCase()) &&
      (!state.grade || rowGrade(row) === state.grade));
    const pages = Math.max(1, Math.ceil(rows.length / 3));
    state.page = Math.max(0, Math.min(state.page, pages - 1));
    this.text('ROUTE BOOK', 30, 22);
    this.text(short(state.origin, 34), 68, 13);
    button('Name' + (state.filter ? ' · ' + short(state.filter, 4) : ''), 99, () => { state.level = 'groups'; this.render(); }, false, 80, 155);
    button(state.grade || 'Grade', 99, () => { state.level = 'grades'; this.render(); }, false, 245, 155);
    rows.slice(state.page * 3, state.page * 3 + 3).forEach((row, index) => button(short(row.name, Math.max(8, 24 - rowGrade(row).length - 3)) + ' · ' + rowGrade(row),
      157 + index * 58, () => {
        const guide = this.localBookGuide?.(row) || null;
        if (!current(this, state)) return;
        state.sharedPoint = state.rows.some(other => other !== row && other.point.lat === row.point.lat && other.point.lon === row.point.lon);
        state.selected = row; reviewGuide(state, guide); state.level = 'detail'; state.notice = ''; this.render();
      }, false, 78, 324, 21, true));
    if (!rows.length) this.text(state.filter || state.grade ? 'No filter matches' : 'No nearby book references', 220, 21);
    this.text(state.notice || `${rows.length} ${rows.length === 1 ? 'reference' : 'references'}${pages > 1 ? ' · ' + (state.page + 1) + '/' + pages : ''}`, 329, 12);
    footer(pages > 1 ? () => { state.page = (state.page + 1) % pages; this.render(); } : null);
  }
};
