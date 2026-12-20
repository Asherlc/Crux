import { guideState, guideHardest, linkPitches } from './guide.js';
import { usableRoute } from './watch-gps.js';

const PAGE = 2;
const fields = ['pitchCount', 'grade', 'system', 'discipline', 'guidePitches'];
const labels = { lead: 'Lead', 'top-rope': 'Top rope', rock: 'Rock', ice: 'Ice', mixed: 'Mixed', alpine: 'Alpine', aid: 'Aid' };
function short(value, limit = 26) {
  const chars = Array.from(value);
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : value;
}
function live(page) {
  const s = page.session;
  return page.alive && !page.focusLost && s && s.mode === 'Outdoor' &&
    s.finishedAt == null && ['rest', 'climb'].includes(s.phase);
}
function modelFor(page, context) {
  if (!context || page.guideContext !== context || !page.alive || page.focusLost || page.view !== 'guide') return null;
  const route = context.route;
  if (route.name !== context.name || route.pitches !== context.pitches || route.pitches.length !== context.total) return null;
  if (context.preview) {
    const owner = context.origin === 'areaRoutes' ? page.mapArea : page.sectorArea;
    if (page.session || page.setup !== context.setup || owner !== context.owner || !owner.routes.includes(route) || !usableRoute(route)) return null;
    return { route, first: 1, last: 0, total: context.total, canLink: false };
  }
  const s = page.session;
  if (!live(page) || s !== context.session || s.selectedRoute !== context.selected ||
      s.selectedRoute.route !== route || s.selectedRoute.routeIndex !== context.routeIndex ||
      s.attempts !== context.attempts || s.attempts.length !== context.count ||
      s.attempts[s.attempts.length - 1] !== context.latest || s.current !== context.current || s.phase !== context.phase ||
      fields.some((key, i) => (context.attempt && context.attempt[key]) !== context.values[i])) return null;
  const model = guideState(s, context.attempt);
  return model && model.first === context.first && model.last === context.last && model.canLink === context.canLink ? model : null;
}
function rangePitches(model, through) {
  return model.route.pitches.slice(model.first - 1, through).map(({ discipline, system, grade }) => ({ discipline, system, grade }));
}

export const guideViews = {
  rockRoutes(routes) {
    return Array.isArray(routes) ? routes.filter(usableRoute) : [];
  },
  openGuide(origin = 'pitchControls', attempt = this.session && this.session.current) {
    if (!live(this)) return false;
    const s = this.session;
    attempt = attempt || null;
    if (attempt && attempt !== s.current && !(origin === 'edit' && s.phase === 'rest' && attempt === s.attempts[s.attempts.length - 1])) return false;
    const model = guideState(s, attempt);
    if (!model) return false;
    this.closeGuide();
    this.guideContext = { session: s, selected: s.selectedRoute, routeIndex: s.selectedRoute.routeIndex,
      attempts: s.attempts, count: s.attempts.length, latest: s.attempts[s.attempts.length - 1], current: s.current,
      phase: s.phase, origin: origin && origin !== 'guide' ? origin : 'live', attempt,
      route: model.route, name: model.route.name, pitches: model.route.pitches, total: model.total,
      first: model.first, last: model.last, canLink: model.canLink, values: fields.map(key => attempt && attempt[key]) };
    this.guidePage = Math.floor(Math.min(model.first - 1, model.total - 1) / PAGE);
    this.guideNotice = '';
    this.show('guide');
    return true;
  },
  previewGuide(route, origin) {
    if (!this.alive || this.focusLost || this.session || !this.setup || this.view !== origin ||
        !['areaRoutes', 'sectors'].includes(origin) || !usableRoute(route)) return false;
    const owner = origin === 'areaRoutes' ? this.mapArea : this.sectorArea;
    if (!owner || !owner.routes.includes(route)) return false;
    this.closeGuide();
    this.guideContext = { preview: true, setup: this.setup, owner, origin, route, name: route.name,
      pitches: route.pitches, total: route.pitches.length };
    this.guidePage = 0;
    this.guideNotice = '';
    this.show('guide');
    return true;
  },
  closeGuide() {
    this.guideContext = null;
    this.guideChoice = null;
    this.guideRevision = (this.guideRevision || 0) + 1;
  },
  backGuide() {
    const context = this.guideContext;
    if (!context) return;
    const active = this.alive && this.view === 'guide' && (context.preview
      ? !this.session && this.setup === context.setup : this.session === context.session);
    this.closeGuide();
    if (active) this.show(context.origin || 'live');
  },
  guideView() {
    const context = this.guideContext;
    const model = modelFor(this, context);
    if (!model) {
      this.text('PITCH GUIDE', 48, 24);
      this.text('Guide no longer available', 181, 22);
      if (context) this.button('Back', 365, () => {
        if (this.guideContext === context) this.backGuide();
      }, false, 140, 200);
      return;
    }
    const revision = this.guideRevision = (this.guideRevision || 0) + 1;
    const button = (label, y, callback, primary = false, x = 78, w = 324) => this.button(label, y, () => {
      const fresh = this.guideRevision === revision && modelFor(this, context);
      if (fresh) return callback(fresh);
    }, primary, x, w);
    const single = model.total === 1;
    const editable = model.canLink && !single;
    const first = model.first;
    const last = model.last;
    this.text(this.guideChoice ? 'USE GRADES?' : 'PITCH GUIDE', 40, 23);
    this.text(short(model.route.name), 80, 20);
    if (this.guideChoice) {
      const choice = this.guideChoice;
      const hardest = guideHardest(model, choice.through);
      if (!hardest) { this.guideChoice = null; this.guideNotice = 'Grades changed · choose again'; this.render(); return; }
      const count = choice.through - first + 1;
      this.text(count === 1 ? 'Reset to pitch ' + first : 'Pitches ' + first + '–' + choice.through, 125, 26);
      this.text(short('Hardest ' + hardest.grade + ' ' + hardest.system), 177, 23);
      this.text(labels[hardest.discipline] || hardest.discipline, 216, 19);
      this.text('Recorded count ' + (context.attempt.pitchCount || 1) + ' → ' + count, 257, 19);
      this.text(short(this.guideNotice || 'Apply this grade to the record', 34), 296, 16);
      button('Confirm', 335, fresh => {
        const pitches = rangePitches(fresh, choice.through);
        if (pitches.some((pitch, i) => Object.keys(pitch).some(key => pitch[key] !== choice.pitches[i][key]))) {
          this.guideChoice = null; this.guideNotice = 'Grades changed · choose again'; this.render(); return;
        }
        const prior = fields.map(key => ({ key, own: Object.prototype.hasOwnProperty.call(context.attempt, key), value: context.attempt[key] }));
        if (!linkPitches(this.session, context.attempt, choice.through)) {
          this.guideChoice = null; this.guideNotice = 'Group unavailable'; this.render(); return;
        }
        try { this.persist(true); }
        catch (_) {
          prior.forEach(item => { if (item.own) context.attempt[item.key] = item.value; else delete context.attempt[item.key]; });
          this.guideChoice = null; this.guideNotice = 'Could not save · try again'; this.render(); return;
        }
        this.backGuide();
      }, true);
      button('Cancel', 397, () => { this.guideChoice = null; this.guideNotice = ''; this.render(); }, false, 140, 200);
      return;
    }
    const range = first === last ? 'P' + first : 'P' + first + '–' + last;
    const position = single ? 'Route grade reference' : context.preview ? model.total + ' guide pitches' : first > model.total ? 'Guide complete' :
      context.attempt ? (context.attempt === this.session.current ? 'Current ' : 'Review ') + range + ' of ' + model.total : 'Next P' + first + ' of ' + model.total;
    this.text(position, 117, 19);
    const pages = Math.ceil(model.total / PAGE);
    this.guidePage = Math.max(0, Math.min(this.guidePage || 0, pages - 1));
    this.text('Page ' + (this.guidePage + 1) + '/' + pages + (context.attempt ? ' · Recorded count ' + (context.attempt.pitchCount || 1) : ' · Read only'), 154, 16);
    model.route.pitches.slice(this.guidePage * PAGE, (this.guidePage + 1) * PAGE).forEach((pitch, row) => {
      const index = this.guidePage * PAGE + row + 1;
      const label = (single ? 'Grade' : 'P' + index) + ' · ' + pitch.system + ' ' + pitch.grade + ' · ' + (labels[pitch.discipline] || pitch.discipline);
      const selected = Boolean(context.attempt && index >= first && index <= last);
      if (!editable) { this.text(short(label, 30), 192 + row * 58, 20, selected ? 0xc7f06b : 0xf4f7fa); return; }
      button(short(label, 25), 192 + row * 58, fresh => {
        if (index < first) { this.guideNotice = 'Choose current pitch or later'; this.render(); return; }
        if (!guideHardest(fresh, index)) { this.guideNotice = 'Mixed grades · cannot group'; this.render(); return; }
        this.guideChoice = { through: index, pitches: rangePitches(fresh, index) };
        this.guideNotice = '';
        this.render();
      }, selected);
    });
    const notice = this.guideNotice || (single ? 'Pitch count stays in the result' : editable ? 'Tap an end pitch to group' : '');
    if (notice) this.text(short(notice, 34), 307, 16);
    if (pages > 1) {
      button('Previous', 341, () => { this.guidePage = (this.guidePage + pages - 1) % pages; this.guideNotice = ''; this.render(); }, false, 80, 155);
      button('Next', 341, () => { this.guidePage = (this.guidePage + 1) % pages; this.guideNotice = ''; this.render(); }, false, 245, 155);
    }
    button('Back', 403, () => this.backGuide(), false, 160, 160);
  }
};
