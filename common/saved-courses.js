import { listCourses, readCourse, saveCourse, deleteCourse, clearCourses } from './sector-store.js';

function compactName(name, limit) {
  const chars = Array.from(name);
  if (chars.length <= limit) return name;
  const head = Math.ceil((limit - 1) / 2);
  return chars.slice(0, head).join('') + '…' + chars.slice(-(limit - head - 1)).join('');
}
function listLabel(name, suffix) {
  // Budget in roughly half-em units for the stock 24px button font.
  const width = text => Array.from(text).reduce((sum, char) => sum +
    (char.codePointAt(0) > 255 || /[mwMW]/.test(char) ? 2 : /[A-Z]/.test(char) ? 1.4 : char === ' ' ? 0.5 : 1), 0);
  let limit = Math.min(28, Array.from(name).length);
  while (limit > 3 && width(compactName(name, limit) + suffix) > 28) limit--;
  return compactName(name, limit) + suffix;
}

export const savedCourseViews = {
  openSavedCourses() {
    const source = this.session || this.setup;
    if (!this.alive || !this.foreground() || !source || !['Outdoor', 'Boulder'].includes(source.mode)) return;
    this.savedCourseContext = { id: this.session ? this.session.startedAt : null, mode: source.mode };
    this.savedCoursePage = 0; this.savedCourseName = null; this.savedCourseConfirm = null;
    this.refreshSavedCourses(); this.show('savedCourses');
  },
  currentSavedCourses(token = this.savedCourseContext) {
    const source = this.session || this.setup;
    return Boolean(token && token === this.savedCourseContext && this.alive && this.foreground() &&
      this.view === 'savedCourses' && source && source.mode === token.mode &&
      (this.session ? this.session.startedAt : null) === token.id);
  },
  cancelSavedCourses() {
    this.savedCourseContext = null; this.savedCourseName = null;
    this.savedCourseConfirm = null; this.savedCourseSaveName = null; this.savedCourseList = [];
  },
  refreshSavedCourses() {
    try { this.savedCourseList = listCourses(); this.savedCourseNotice = ''; }
    catch (_) { this.savedCourseList = []; this.savedCourseNotice = 'Storage unavailable · retry'; }
  },
  savedCourseTitle(name) {
    let remaining = Array.from(name.trim());
    for (let row = 0; row < 3 && remaining.length; row++) {
      if (remaining.length <= 16 || row === 2) {
        this.text(compactName(remaining.join(''), 16), 106 + row * 33, 18);
        break;
      }
      let end = 16;
      for (let i = 16; i > 0; i--) if (/\s/.test(remaining[i])) { end = i; break; }
      this.text(remaining.slice(0, end).join('').trim(), 106 + row * 33, 18);
      remaining = Array.from(remaining.slice(end).join('').trimStart());
    }
  },
  savedCoursesView() {
    const token = this.savedCourseContext;
    if (!this.currentSavedCourses(token)) { this.show('maps'); return; }
    const action = fn => () => { if (this.currentSavedCourses(token)) fn(); };
    if (this.savedCourseConfirm) {
      const kind = this.savedCourseConfirm;
      this.text({ use: 'REPLACE GUIDANCE?', save: 'OVERWRITE COURSE?', delete: 'DELETE COURSE?', clear: 'CLEAR ALL COURSES?' }[kind], 48, 24);
      this.savedCourseTitle(kind === 'clear' ? 'All saved courses' : kind === 'save' ? this.savedCourseSaveName : this.savedCourseName);
      if (kind === 'use') this.text('Current guidance will stop', 219, 18);
      this.button('Confirm', 265, action(() => this.savedCourseAction(kind, true)), true);
      this.button('Cancel', 333, action(() => { this.savedCourseConfirm = null; this.render(); }));
      return;
    }
    if (this.savedCourseName) {
      this.text('SAVED COURSE', 36, 24);
      this.text(this.savedCourseNotice || '', 72, 16);
      this.savedCourseTitle(this.savedCourseName);
      const selected = (this.savedCourseList || []).find(item => item.name === this.savedCourseName);
      this.text(`${selected ? selected.count : '—'} points`, 212, 20);
      this.button('Use course', 252, action(() => this.savedCourseAction('use')), true);
      this.button('Delete', 314, action(() => { this.savedCourseConfirm = 'delete'; this.render(); }));
      this.button('Back', 380, action(() => { this.savedCourseName = null; this.savedCourseNotice = ''; this.render(); }), false, 140, 200);
      return;
    }
    this.text('SAVED COURSES', 32, 23);
    this.text(this.savedCourseNotice || 'Offline · 12 courses maximum', 67, 15);
    const items = this.savedCourseList || [];
    const canSave = this.mapArea && this.mapArea.approach && this.mapArea.approach.length >= 2;
    if (canSave) this.button('Save map', 102, action(() => this.savedCourseAction('save')), false, 80, 150);
    if (items.length) this.button('Clear all', 102, action(() => { this.savedCourseConfirm = 'clear'; this.render(); }), false, canSave ? 245 : 78, canSave ? 155 : 324);
    if (!canSave && !items.length) this.text('Load an area first', 112, 21);
    const pages = Math.max(1, Math.ceil(items.length / 3));
    const page = Math.max(0, Math.min(this.savedCoursePage || 0, pages - 1));
    this.savedCoursePage = page;
    items.slice(page * 3, page * 3 + 3).forEach((item, i) => {
      this.button(listLabel(item.name, ` · ${item.count} pts`), 162 + i * 61, action(() => { this.savedCourseName = item.name; this.savedCourseNotice = ''; this.render(); }));
    });
    if (pages > 1) {
      this.button('Previous', 344, action(() => { this.savedCoursePage = Math.max(0, page - 1); this.render(); }), false, 80, 150);
      this.button(`${page + 1}/${pages} Next`, 344, action(() => { this.savedCoursePage = Math.min(pages - 1, page + 1); this.render(); }), false, 245, 155);
    } else this.button('Refresh', 344, action(() => { this.refreshSavedCourses(); this.render(); }), false, 140, 200);
    this.button('Back', 404, action(() => this.show('maps')), false, 140, 200);
  },
  savedCourseAction(kind, confirmed = false) {
    if (!this.currentSavedCourses()) return;
    if (confirmed && this.savedCourseConfirm !== kind) return;
    try {
      if (kind === 'use') {
        if (this.mapFollowing && !confirmed) { this.savedCourseConfirm = kind; this.render(); return; }
        const area = readCourse(this.savedCourseName);
        if (!area) { this.savedCourseNotice = 'Course missing · refresh list'; this.savedCourseConfirm = null; this.render(); return; }
        this.useMapArea(area);
        this.mapSettings = false; this.show('maps'); return;
      }
      if (kind === 'save') {
        const area = this.mapArea;
        if (!area || !area.approach || area.approach.length < 2) throw Error('No approach');
        const items = listCourses();
        const exists = items.some(item => item.name === area.name);
        if (confirmed && this.savedCourseSaveName !== area.name) throw Error('Map changed');
        if (exists && !confirmed) { this.savedCourseSaveName = area.name; this.savedCourseConfirm = kind; this.render(); return; }
        if (!exists && items.length >= 12) { this.savedCourseNotice = '12 saved · delete one first'; this.render(); return; }
        saveCourse(area);
      } else if (kind === 'delete' && confirmed) deleteCourse(this.savedCourseName);
      else if (kind === 'clear' && confirmed) clearCourses();
      else return;
      this.refreshSavedCourses(); this.savedCourseNotice = kind === 'save' ? 'Course saved' : 'Removed';
      this.savedCourseName = null; this.savedCourseConfirm = null;
    } catch (_) {
      this.savedCourseConfirm = null;
      this.savedCourseNotice = kind === 'use' ? 'Use failed · reload area' : `${kind === 'save' ? 'Save' : kind === 'delete' ? 'Delete' : 'Clear'} failed · retry`;
    }
    this.render();
  },
  backSavedCourses() {
    if (this.savedCourseConfirm) this.savedCourseConfirm = null;
    else if (this.savedCourseName) this.savedCourseName = null;
    else { this.show('maps'); return; }
    this.render();
  }
};
