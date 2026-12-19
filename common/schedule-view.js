import { validateSchedule, shiftDay, dayIndex } from './program.js';
import { localDate, targets } from './workouts.js';
import { validPlan } from './watch.js';

const KEY = 'climb-schedule';
function short(value, length = 28) {
  const chars = Array.from(value);
  return chars.length > length ? chars.slice(0, length - 1).join('') + '…' : value;
}
const disciplines = { lead: 'Lead', 'top-rope': 'Top rope', boulder: 'Boulder', hangboard: 'Hangboard' };
function eligible(page) {
  return page.alive && !page.focusLost && !page.session && page.setup &&
    ['Indoor', 'Boulder', 'Hangboard'].includes(page.setup.mode);
}
function current(page, context) {
  return eligible(page) && page.view === 'schedule' && page.scheduleContext === context &&
    page.setup === context.setup && page.setup.mode === context.mode;
}
function indexToday(page) {
  return page.scheduleCache ? Math.max(0, Math.min(13, dayIndex(page.scheduleCache.start, localDate()))) : 0;
}
function readCache(page) {
  page.scheduleNotice = '';
  page.scheduleCache = null;
  try {
    const raw = page.dataStorage.getItem(KEY);
    page.scheduleCache = raw ? validateSchedule(JSON.parse(raw)) : null;
  } catch (_) { page.scheduleNotice = 'Saved calendar unavailable'; }
}
function begin(page, origin, prompt) {
  const cache = page.scheduleCache;
  const notice = page.scheduleNotice;
  page.cancelSchedule();
  page.scheduleCache = cache;
  page.scheduleNotice = notice;
  page.scheduleContext = { setup: page.setup, mode: page.setup.mode, origin, day: localDate(), prompt };
  page.scheduleIndex = indexToday(page);
  page.scheduleStep = 0;
  page.scheduleMore = false;
  page.show('schedule');
}
// A date rollover invalidates both the displayed choice and any phone response.
function sameDay(page, context) {
  if (context.day === localDate()) return true;
  page.scheduleRequest = null;
  page.scheduleContext = { ...context, day: localDate(), prompt: false };
  page.scheduleIndex = indexToday(page);
  page.scheduleStep = 0;
  page.scheduleConfirm = false;
  page.scheduleNotice = 'Date changed · review calendar';
  return false;
}
function stopRequest(page) {
  page.scheduleRequest = null;
  if (page.scheduleNotice === 'Syncing…') page.scheduleNotice = '';
}
// Verify synchronous storage before replacing the known-good in-page copy.
function writeCache(page, value) {
  const storage = page.dataStorage;
  const before = storage.getItem(KEY);
  const json = value ? JSON.stringify(value) : null;
  try {
    if (json === null) storage.removeItem(KEY);
    else storage.setItem(KEY, json);
    const after = storage.getItem(KEY);
    if (json === null ? Boolean(after) : after !== json) throw new Error('Storage unavailable');
  } catch (error) {
    try {
      if (before == null) storage.removeItem(KEY);
      else storage.setItem(KEY, before);
    } catch (_) {}
    throw error;
  }
  page.scheduleCache = value;
}
async function sync(page, context) {
  if (page.scheduleRequest) return;
  const token = {};
  page.scheduleRequest = token;
  page.scheduleNotice = 'Syncing…';
  page.render();
  let rolledOver = false;
  try {
    const response = await page.request({ method: 'climbSchedule' }, { timeout: 15000 });
    if (!current(page, context) || page.scheduleRequest !== token) return;
    if (!sameDay(page, context)) { rolledOver = true; return; }
    const schedule = validateSchedule(response && response.schedule);
    if (schedule.start !== localDate()) throw new Error('Phone date differs');
    writeCache(page, schedule);
    page.scheduleIndex = 0;
    page.scheduleStep = 0;
    page.scheduleMore = false;
    page.scheduleNotice = 'Calendar saved offline';
  } catch (_) {
    if (current(page, context) && page.scheduleRequest === token) {
      if (sameDay(page, context)) page.scheduleNotice = 'Sync failed · check phone and date';
      else rolledOver = true;
    }
  } finally {
    const active = current(page, context) && page.scheduleRequest === token;
    if (page.scheduleRequest === token) page.scheduleRequest = null;
    if (active || (rolledOver && page.scheduleContext && current(page, page.scheduleContext))) page.render();
  }
}

export const scheduleViews = {
  offerSchedule() {
    if (!eligible(this)) return false;
    readCache(this);
    const cache = this.scheduleCache;
    const index = cache ? dayIndex(cache.start, localDate()) : -1;
    const day = index >= 0 && index < 14 ? cache.days[index] : null;
    if (!day || !day.plan || !validPlan(day.plan, this.setup.mode)) { this.scheduleCache = null; return false; }
    begin(this, this.setup.mode === 'Hangboard' ? 'hangSetup' : 'setup', true);
    return true;
  },
  openSchedule() {
    if (!eligible(this)) return;
    readCache(this);
    begin(this, this.view === 'setup' || this.view === 'hangSetup' ? this.view : 'workout', false);
  },
  cancelSchedule() {
    stopRequest(this);
    this.scheduleContext = null;
    this.scheduleCache = null;
    this.scheduleConfirm = false;
    this.scheduleRevision = (this.scheduleRevision || 0) + 1;
  },
  backSchedule() {
    const context = this.scheduleContext;
    const active = context && current(this, context);
    if (active && this.scheduleConfirm) {
      this.scheduleConfirm = false;
      this.render();
      return;
    }
    if (active && this.scheduleMore) {
      stopRequest(this);
      this.scheduleMore = false;
      this.render();
      return;
    }
    this.cancelSchedule();
    if (active) this.show(context.origin);
  },
  scheduleView() {
    let context = this.scheduleContext;
    if (!context || !current(this, context)) return;
    sameDay(this, context);
    context = this.scheduleContext;
    const revision = this.scheduleRevision = (this.scheduleRevision || 0) + 1;
    const action = (callback, checkDay) => () => {
      if (!current(this, context) || this.scheduleRevision !== revision) return;
      if (checkDay && !sameDay(this, context)) { this.render(); return; }
      return callback();
    };
    const button = (label, y, callback, primary = false, x = 78, w = 324) =>
      this.button(label, y, action(callback, label !== 'Back' && label !== 'Cancel'), primary, x, w);
    const notice = () => this.text(short(this.scheduleNotice || '', 34), 304, 16);
    this.text(this.scheduleConfirm ? 'CLEAR CALENDAR?' : context.prompt && this.scheduleCache && shiftDay(this.scheduleCache.start, this.scheduleIndex) === context.day ? 'TODAY’S WORKOUT' : 'CALENDAR', 30, 23);
    if (this.scheduleConfirm) {
      this.text('Remove the watch download', 127, 22);
      this.text('Phone calendar stays saved', 169, 18);
      notice();
      button('Clear', 229, () => {
        stopRequest(this);
        try {
          writeCache(this, null);
          this.scheduleConfirm = false;
          this.scheduleMore = false;
          this.scheduleIndex = 0;
          this.scheduleNotice = 'Watch calendar cleared';
        } catch (_) { this.scheduleNotice = 'Could not clear calendar'; }
        this.render();
      }, true);
      button('Cancel', 370, () => this.backSchedule(), false, 140, 200);
      return;
    }
    if (this.scheduleMore) {
      this.text(this.scheduleCache ? '14 days · saved on watch' : 'No saved calendar', 105, 21);
      this.text('Sync only when you choose', 144, 18);
      button(this.scheduleRequest ? 'Syncing…' : 'Sync phone', 199, () => sync(this, context), true);
      button('Clear watch', 263, () => {
        stopRequest(this);
        this.scheduleConfirm = true;
        this.scheduleNotice = '';
        this.render();
      });
      this.text(short(this.scheduleNotice || '', 34), 327, 16);
      button('Back', 383, () => this.backSchedule(), false, 140, 200);
      return;
    }
    const cache = this.scheduleCache;
    const date = shiftDay(cache ? cache.start : context.day, this.scheduleIndex);
    const day = cache ? cache.days[this.scheduleIndex] : null;
    const past = dayIndex(date, context.day) > 0;
    const compatible = Boolean(day && day.plan && validPlan(day.plan, context.mode));
    const usable = compatible && !past;
    this.text(date + (date === context.day ? ' · Today' : ''), 69, 18);
    this.text(short(day ? day.name : cache ? 'Open day' : 'No saved calendar', 26), 105, 20);
    this.text(day && day.week ? short('Week ' + day.week + (day.goal ? ' · ' + day.goal : ''), 36) : 'Offline calendar', 140, 15);
    if (compatible) {
      const steps = targets(day.plan);
      this.scheduleStep = Math.max(0, Math.min(this.scheduleStep || 0, steps.length - 1));
      const step = steps[this.scheduleStep];
      button('Step ' + (this.scheduleStep + 1) + ' of ' + steps.length, 173, () => {
        this.scheduleStep = (this.scheduleStep + 1) % steps.length;
        this.render();
      });
      const label = step.name || ((step.open ? 'Open climb' : step.anyGrade ? 'Any grade' : step.grade) + ' · ' + disciplines[step.discipline]);
      this.text(short(label, 26), 229, 20);
      const rounds = day.plan.rounds || 1;
      let details = step.reps + (step.reps === 1 ? ' rep' : ' reps') + ' · ' + rounds + (rounds === 1 ? ' round' : ' rounds') + ' · ' +
        (step.climbSeconds ? step.climbSeconds + 's work / ' : '') + step.restSeconds + 's rest';
      if (details.length > 43) details = details.replace('s work /', 's /');
      this.text(details, 263, 14);
    } else {
      const mode = day && day.plan && ['Boulder', 'Indoor', 'Hangboard'].find(mode => validPlan(day.plan, mode));
      this.text(!cache ? 'Sync a calendar from Zepp' : mode ? 'Open ' + mode + ' to use' : day ? 'Rest or note day' : 'No planned workout', 199, 21);
      if (!cache) button(this.scheduleRequest ? 'Syncing…' : 'Sync phone', 245, () => sync(this, context), true);
    }
    if (!this.scheduleNotice && cache && dayIndex(shiftDay(cache.start, 13), context.day) > 0) this.text('Calendar expired · sync from phone', 304, 16);
    else if (!this.scheduleNotice && past) this.text('Past day · preview only', 304, 16);
    else notice();
    const earlier = cache && this.scheduleIndex > 0;
    const later = cache && this.scheduleIndex < 13;
    if (earlier) button('Earlier', 334, () => {
      stopRequest(this); this.scheduleIndex--; this.scheduleStep = 0; this.scheduleNotice = ''; this.render();
    }, false, later ? 80 : 160, later ? 155 : 160);
    if (later) button('Later', 334, () => {
      stopRequest(this); this.scheduleIndex++; this.scheduleStep = 0; this.scheduleNotice = ''; this.render();
    }, false, earlier ? 245 : 160, earlier ? 155 : 160);
    if (usable) button('Use', 391, () => {
      stopRequest(this);
      if (this.acceptPlan(day.plan) === false) { this.scheduleNotice = 'Workout does not match mode'; this.render(); return; }
      this.cancelSchedule();
      this.show('workout');
    }, true, 125, 80);
    button('More', 391, () => {
      stopRequest(this); this.scheduleMore = true; this.scheduleConfirm = false; this.render();
    }, false, usable ? 211 : 130, usable ? 75 : 105);
    button('Back', 391, () => this.backSchedule(), false, usable ? 292 : 245, usable ? 65 : 105);
  }
};
