import { storage } from './store.js';
import { validatePlan } from './workouts.js';
import { validPlan } from './watch.js';
import { systemsByDiscipline, gradeIndex } from './grades.js';

const WORKOUTS = 'climb-workouts';
const PREFERENCES = 'climb-grade-preferences';
function validName(name) { return typeof name === 'string' && name.trim().length > 0 && name.length <= 40; }
function cachedWorkouts() {
  try {
    const values = JSON.parse(storage.getItem(WORKOUTS) || '[]');
    if (!Array.isArray(values)) return [];
    const result = [];
    values.slice(0, 100).forEach(value => {
      try {
        if (value && validName(value.name) && !result.some(item => item.name === value.name)) {
          result.push({ name: value.name, plan: validatePlan(value.plan) });
        }
      } catch (_) {}
    });
    return result;
  } catch (_) { return []; }
}
function preferences(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid grades');
  const result = {};
  Object.keys(systemsByDiscipline).forEach(discipline => {
    const entry = value[discipline];
    if (entry && systemsByDiscipline[discipline].includes(entry.system) && gradeIndex(entry.system, entry.grade, discipline) >= 0) {
      result[discipline] = { system: entry.system, grade: entry.grade };
    }
  });
  return result;
}
function current(page, token) {
  return page.alive && page.setup === token.setup && page.view === 'library' && page.libraryRequest === token;
}

export const libraryViews = {
  openLibrary() {
    this.libraryRequest = null;
    this.libraryNames = [];
    this.libraryOffline = cachedWorkouts();
    this.librarySelected = null;
    this.librarySource = 'offline';
    this.libraryPage = 0;
    this.libraryNotice = '';
    this.show('library');
  },
  closeLibrary() {
    this.libraryRequest = null;
    this.librarySelected = null;
    this.show('workout');
  },
  libraryView() {
    this.text('WORKOUT LIBRARY', 36, 24);
    const selected = this.librarySelected;
    if (selected) {
      this.text(selected.name.slice(0, 26), 92, 23);
      this.text(selected.offline ? 'Saved on watch' : 'Phone workout', 134, 19);
      if (selected.offline) {
        this.button('Use workout', 185, () => this.useLibraryWorkout(selected.name), true);
        this.button('Remove download', 249, () => this.removeLibraryWorkout(selected.name));
      } else this.button(this.libraryRequest ? 'Downloading…' : 'Download', 185, () => this.downloadWorkout(selected.name), true);
      this.text((this.libraryNotice || '').slice(0, 34), 315, 18);
      this.button('Back to list', 375, () => {
        this.libraryRequest = null; this.librarySelected = null; this.libraryNotice = ''; this.render();
      });
      return;
    }
    const offline = this.librarySource !== 'remote';
    this.button(offline ? 'Phone list' : 'Downloads', 79, () => {
      this.libraryRequest = null; this.librarySource = offline ? 'remote' : 'offline';
      this.libraryPage = 0; this.libraryNotice = ''; this.render();
      if (offline) return this.loadLibrary();
    }, false, 80, 155);
    this.button(this.libraryRequest ? 'Loading…' : 'Refresh', 79, () => offline ? this.refreshDownloads() : this.loadLibrary(), false, 245, 155);
    const names = offline ? (this.libraryOffline || []).map(item => item.name) : (this.libraryNames || []);
    const pages = Math.max(1, Math.ceil(names.length / 3));
    const page = Math.max(0, Math.min(this.libraryPage || 0, pages - 1));
    this.libraryPage = page;
    names.slice(page * 3, page * 3 + 3).forEach((name, index) => {
      this.button(name.slice(0, 25), 143 + index * 58, () => {
        this.libraryRequest = null; this.librarySelected = { name, offline }; this.libraryNotice = ''; this.render();
      });
    });
    if (!names.length) this.text(offline ? 'No downloaded workouts' : 'Refresh phone list', 192, 22);
    this.text((this.libraryNotice || `${page + 1} / ${pages}`).slice(0, 34), 310, 17);
    if (pages > 1) this.button('More', 345, () => { this.libraryPage = (page + 1) % pages; this.render(); }, false, 140, 200);
    this.button('Back', 402, () => this.closeLibrary(), false, 140, 200);
  },
  refreshDownloads() {
    this.libraryOffline = cachedWorkouts(); this.libraryPage = 0; this.render();
  },
  async loadLibrary() {
    if (!this.setup || this.view !== 'library' || this.libraryRequest) return;
    const token = { setup: this.setup };
    this.libraryRequest = token; this.libraryNotice = ''; this.render();
    try {
      const response = await this.request({ method: 'climbLibrary' }, { timeout: 8000 });
      if (!current(this, token)) return;
      if (!response || !Array.isArray(response.names) || response.names.length > 100 ||
          response.names.some(name => !validName(name))) throw new Error('Invalid list');
      this.libraryNames = response.names.filter((name, index, list) => list.indexOf(name) === index);
      this.libraryPage = 0;
      this.libraryNotice = this.libraryNames.length ? 'Select one to download' : 'No phone workouts';
    } catch (_) {
      if (current(this, token)) this.libraryNotice = 'Phone unavailable or invalid list';
    } finally {
      if (this.libraryRequest === token) {
        this.libraryRequest = null;
        if (this.alive && this.setup === token.setup && this.view === 'library') this.render();
      }
    }
  },
  async downloadWorkout(name) {
    if (!validName(name) || !this.setup || this.view !== 'library' || this.libraryRequest) return;
    const token = { setup: this.setup };
    this.libraryRequest = token; this.libraryNotice = ''; this.render();
    try {
      const response = await this.request({ method: 'climbWorkout', name }, { timeout: 8000 });
      if (!current(this, token)) return;
      const plan = validatePlan(response && response.plan);
      const items = cachedWorkouts();
      const index = items.findIndex(item => item.name === name);
      if (index < 0 && items.length >= 100) { this.libraryNotice = '100 saved · remove one first'; return; }
      if (index >= 0) items[index] = { name, plan };
      else items.push({ name, plan });
      storage.setItem(WORKOUTS, JSON.stringify(items));
      this.libraryOffline = items;
      this.librarySelected = { name, offline: true };
      this.libraryNotice = 'Downloaded · choose Use workout';
    } catch (_) {
      if (current(this, token)) this.libraryNotice = 'Download failed · retry connected';
    } finally {
      if (this.libraryRequest === token) {
        this.libraryRequest = null;
        if (this.alive && this.setup === token.setup && this.view === 'library') this.render();
      }
    }
  },
  useLibraryWorkout(name) {
    if (!this.setup || this.view !== 'library') return;
    try {
      const item = cachedWorkouts().find(value => value.name === name);
      const plan = validatePlan(item && item.plan);
      if (!validPlan(plan, this.setup.mode)) { this.libraryNotice = 'Workout does not match mode'; this.render(); return; }
      this.acceptPlan(plan);
      this.closeLibrary();
    } catch (_) { this.libraryNotice = 'Saved workout unavailable'; this.render(); }
  },
  removeLibraryWorkout(name) {
    this.libraryRequest = null;
    try {
      const items = cachedWorkouts().filter(item => item.name !== name);
      storage.setItem(WORKOUTS, JSON.stringify(items));
      this.libraryOffline = items; this.librarySelected = null; this.libraryNotice = 'Download removed';
    } catch (_) { this.libraryNotice = 'Could not remove download'; }
    this.render();
  },
  preferredGrade(discipline) {
    try {
      const value = preferences(JSON.parse(storage.getItem(PREFERENCES) || '{}'));
      return Object.prototype.hasOwnProperty.call(value, discipline) ? value[discipline] : null;
    } catch (_) { return null; }
  },
  async loadGrades() {
    const setup = this.setup;
    if (!setup || (this.gradeRequest && this.gradeRequest.setup === setup)) return;
    const token = { setup };
    this.gradeRequest = token; this.gradeNotice = 'Syncing grades…'; this.render();
    const valid = () => this.alive && this.setup === setup && this.gradeRequest === token;
    try {
      const response = await this.request({ method: 'climbGrades' }, { timeout: 8000 });
      if (!valid()) return;
      const values = preferences(response && response.preferences);
      storage.setItem(PREFERENCES, JSON.stringify(values));
      const preferred = values[setup.discipline];
      if (preferred && !setup.plan) Object.assign(setup, preferred);
      this.gradeNotice = Object.keys(values).length ? 'Phone grades synced' : 'Phone grades cleared';
    } catch (_) { if (valid()) this.gradeNotice = 'Grade sync failed · try connected'; }
    finally {
      if (this.gradeRequest === token) {
        this.gradeRequest = null;
        if (this.alive && this.setup === setup) this.render();
      }
    }
  }
};
