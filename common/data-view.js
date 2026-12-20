import { mountainValues } from './mountain.js';
import { getTotals } from './session.js';
import { activityFields, profileZoneRange } from './activity.js';
import { zoneLoad, validZoneRange, validZoneStats, recordedZoneTimes } from './load.js';
import { freshFix } from './watch-gps.js';
import { daylight } from './daylight.js';

const DAYLIGHT = activityFields.filter(field => field.group === 'Daylight').map(field => field.id);
const PAGE_COUNT = 5;
const MOUNTAIN_PAGES = [
  ['travelSpeed', 'travelPace', 'cadence', 'stride', 'slope', 'travelVertical'],
  ['meanSpeed', 'meanPace', 'meanCadence', 'meanStride', 'meanVertical', 'maxSpeed'],
  ['lapCount', 'lapTime', 'lapDistance', 'lapHR', 'lapGain', 'lapLoss'],
  ['lapSpeed', 'lapPace', 'lapCadence', 'lapStride', 'lapVertical'],
  ['prevTime', 'prevSpeed', 'prevPace', 'prevHR', 'prevGain', 'prevLoss'],
];
const MOUNTAIN_UNITS = {
  travelSpeed: ' km/h', travelPace: 'pace', cadence: ' steps/min', stride: ' m', slope: '%', travelVertical: ' m/h',
  meanSpeed: ' km/h', meanPace: 'pace', meanCadence: ' steps/min', meanStride: ' m', meanVertical: ' m/h', maxSpeed: ' km/h',
  lapCount: '', lapTime: 'time', lapDistance: ' m', lapHR: ' bpm', lapGain: ' m', lapLoss: ' m',
  lapSpeed: ' km/h', lapPace: 'pace', lapCadence: ' steps/min', lapStride: ' m', lapVertical: ' m/h',
  prevTime: 'time', prevSpeed: ' km/h', prevPace: 'pace', prevHR: ' bpm', prevGain: ' m', prevLoss: ' m',
};
function mountainText(id, value) {
  if (!Number.isFinite(value)) return '—';
  const unit = MOUNTAIN_UNITS[id];
  if (unit === 'time') return clock(value);
  if (unit === 'pace') {
    if (value > 0 && value < 1) return '<1 s/km';
    return `${clock(Math.round(value) * 1000)} /km`;
  }
  const precision = ['stride', 'meanStride', 'lapStride'].includes(id) ? 100 : 10;
  const minimum = 1 / precision;
  const shown = value > 0 && value < minimum ? `<${minimum}` : value < 0 && value > -minimum ? `>−${minimum}` : String(Math.round(value * precision) / precision);
  return shown + unit;
}

const CUSTOM_COUNT = 4;
const CUSTOM_POOL_COUNT = 28;
const ACTIVITY_BY_ID = activityFields.reduce((result, item) => { result[item.id] = item; return result; }, {});

function number(value, suffix = '') {
  return Number.isFinite(value) ? `${Math.round(value * 10) / 10}${suffix}` : '—';
}
function clock(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
function avg(sum, count) { return count > 0 ? sum / count : null; }
function field(label, value) { return `${label}: ${value}`; }
function dateTime(now) {
  const d = new Date(now);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}
function dateDay(now) {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function recordHrDays(session, state, from, to, zone) {
  const coverage = session.hrCoverageMs, totals = session.hrZones.ms;
  if (!Number.isSafeInteger(session.startedAt) || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) ||
      from < session.startedAt || to <= from || !Number.isFinite(coverage) || coverage < 0) { delete session.hrDays; return; }
  let rows = session.hrDays;
  if (rows === undefined) {
    if (coverage !== 0) return;
    for (const value of totals) if (value !== 0) return;
    rows = session.hrDays = [[from, 0, 0, 0, 0, 0, 0]];
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > 366) { delete session.hrDays; return; }
  let last = rows[rows.length - 1];
  if (!Array.isArray(last) || last.length !== 7 || !Number.isSafeInteger(last[0]) || last[0] < session.startedAt || last[0] > from) { delete session.hrDays; return; }
  let sum = 0;
  for (let i = 1; i < 7; i++) {
    if (!Number.isFinite(last[i]) || last[i] < 0 || last[i] > (i === 1 ? coverage : totals[i - 2]) ||
        (rows.length === 1 && last[i] !== 0)) { delete session.hrDays; return; }
    if (i > 1) sum += last[i];
  }
  if (sum > last[1]) { delete session.hrDays; return; }
  let at = from;
  while (at < to) {
    if (state.hrDayAt !== last[0] || !Number.isFinite(state.hrDayEnd)) {
      const midnight = new Date(last[0]);
      midnight.setHours(24, 0, 0, 0);
      state.hrDayAt = last[0]; state.hrDayEnd = midnight.getTime();
    }
    if (!Number.isFinite(state.hrDayEnd) || state.hrDayEnd <= last[0]) { delete session.hrDays; return; }
    if (at >= state.hrDayEnd) {
      if (rows.length >= 366 || dateDay(at) <= dateDay(last[0])) { delete session.hrDays; return; }
      const elapsed = at - from;
      last = [at, coverage + elapsed];
      for (let i = 0; i < 5; i++) last.push(totals[i] + (i === zone ? elapsed : 0));
      rows.push(last);
      continue;
    }
    at = Math.min(to, state.hrDayEnd);
  }
}

export const dataViews = {
  initDataSensors(api) {
    this.dataSensors = {};
    ['Battery', 'BodyTemperature', 'Calorie', 'Workout'].forEach(name => {
      try { if (api && api[name]) this.dataSensors[name] = new api[name](); } catch (_) {}
    });
    this.loadDataFields();
  },
  loadDataFields() {
    this.dataState = { sun: {}, page: 0, lastPoll: 0, temperatures: [], tempTime: null, calorie: null, calorieDay: null,
      calorieAt: null, paused: false, workout: null, lastZonePoll: null, zoneAt: null, zoneHr: null, lastScroll: 0 };
    this.dataBattery = null;
    this.lastAltitude = null;
    this.altAt = null;
    this.hr = null;
    this.hrAt = null;
    this.dataValues = {};
    const key = `crux-data-${this.session && this.session.mode || 'Indoor'}`;
    let values = null;
    try { values = JSON.parse(this.dataStorage && this.dataStorage.getItem(key) || 'null'); } catch (_) {}
    this.customDataFields = Array.isArray(values) && values.length === CUSTOM_COUNT && values.every(value => Number.isInteger(value) && value >= 0 && value < CUSTOM_POOL_COUNT)
      ? values : [0, 1, 2, 3];
  },
  saveDataFields() {
    const key = `crux-data-${this.session && this.session.mode || 'Indoor'}`;
    try { if (this.dataStorage) this.dataStorage.setItem(key, JSON.stringify(this.customDataFields)); } catch (_) {}
  },
  dataPages(now) {
    const s = this.session;
    if (!s) return [['No session', '—']];
    const totals = getTotals(s, now);
    const attempts = s.attempts || [];
    const current = s.current;
    const last = attempts[attempts.length - 1];
    const at = s.phase === 'paused' ? s.pausedAt : now;
    const currentMs = current ? at - current.startedAt - (current.pausedMs || 0) : 0;
    const phaseName = s.phase === 'paused' ? s.pausedPhase : s.phase;
    const phaseStats = s.phaseStats && s.phaseStats[phaseName];
    const distance = s.phaseStats && Object.keys(s.phaseStats).some(key => s.phaseStats[key].gpsCount > 0)
      ? Object.keys(s.phaseStats).reduce((sum, key) => sum + (s.phaseStats[key].distanceM || 0), 0) : null;
    const currentAscent = current && Number.isFinite(current.startAltitude) && Number.isFinite(current.highestAltitude)
      ? Math.max(0, current.highestAltitude - current.startAltitude) : null;
    const ascentCount = totals.ascentCount + (currentAscent === null ? 0 : 1);
    const climbCount = attempts.length + (current ? 1 : 0);
    const partialAscent = ascentCount < climbCount;
    const ascentM = totals.ascentM + (currentAscent || 0);
    const ascent = climbCount > 0 && ascentCount === 0 ? '—' :
      `${partialAscent ? '≥' : ''}${number(partialAscent ? Math.floor(ascentM * 10) / 10 : ascentM, ' m')}`;
    const freshHr = Number.isFinite(this.hrAt) && now >= this.hrAt && now - this.hrAt <= 5000
      && Number.isFinite(this.hr) && this.hr >= 1 && this.hr <= 254 ? this.hr : null;
    const freshAltitude = Number.isFinite(this.altAt) && now >= this.altAt && now - this.altAt <= 5000 ? this.lastAltitude : null;
    const calculatedZoneLoad = zoneLoad(s);
    const values = {
      time: dateTime(now), day: dateDay(now), active: clock(totals.totalDuration), climb: clock(totals.climb), rest: clock(totals.rest),
      routes: String(totals.routes), currentRoute: current ? `#${current.routeIndex} ${clock(currentMs)}` : '—',
      lastRoute: last ? `#${last.routeIndex} ${clock(last.duration)}` : '—', currentHR: current ? `${number(avg(current.hrSum, current.hrCount))}/${number(current.hrMax)}` : '—',
      lastHR: last ? `${number(last.avgHeartRate)}/${number(last.maxHeartRate)}` : '—', sessionHR: `${number(avg(s.hrSum, s.hrCount))}/${number(s.hrMax)}`,
      ascent, nowAscent: number(currentAscent, ' m'),
      falls: String((totals.falls || 0) + (current && current.falls || 0)), altitude: number(freshAltitude, ' m'), distance: number(distance, ' m'),
      phaseGain: phaseStats && phaseStats.altCount > 0 ? number(phaseStats.gainM, ' m') : '—',
      phaseLoss: phaseStats && phaseStats.altCount > 0 ? number(phaseStats.lossM, ' m') : '—', phase: phaseName,
      gpsFixes: phaseStats && phaseStats.gpsCount > 0 ? number(phaseStats.gpsCount) : '—', battery: number(this.dataBattery, '%'),
      skin: this.temperatureText(), skinRange: this.temperatureRange(), calories: Number.isFinite(s.calorieDelta) ? `${number(s.calorieDelta)} kcal` : '—',
      load: this.deviceLoadText(), hr: number(freshHr, ' bpm'), grade: current && current.grade || s.grade || '—', elapsed: clock(Math.max(0, now - s.startedAt)),
      phaseTime: clock(Math.max(0, at - s.phaseStartedAt)), pitches: String(totals.pitches || 0), sends: String(totals.sends || 0),
      nowFalls: String(current && current.falls || 0), maxFall: Number.isFinite(totals.maxFallM) || Number.isFinite(current && current.maxFallM)
        ? number(Math.max(totals.maxFallM || 0, current && current.maxFallM || 0), ' m') : '—', nowMaxFall: number(current && current.maxFallM, ' m'),
      lastAscent: last && Number.isFinite(last.ascentM) ? number(last.ascentM, ' m') : '—',
      lastLoss: last && Number.isFinite(last.lossM) ? number(last.lossM, ' m') : '—',
      totalLoss: s.phaseStats && Object.keys(s.phaseStats).some(key => s.phaseStats[key].altCount > 0)
        ? number(Object.keys(s.phaseStats).reduce((sum, key) => sum + (s.phaseStats[key].lossM || 0), 0), ' m') : '—',
      avgHR: number(avg(s.hrSum, s.hrCount)), maxHR: number(s.hrMax),
      zone: validZoneStats(s) && Number.isFinite(freshHr) && freshHr >= s.hrZones.range[0]
        ? `Zone ${Math.min(recordedZoneTimes(s).length, s.hrZones.range.filter(boundary => freshHr >= boundary).length)}` : '—',
      zoneLoad: calculatedZoneLoad === null ? '—' : `${number(calculatedZoneLoad)} AU`,
      approach: clock(totals.approach), descent: clock(totals.descent), vertSpeed: this.nativeValue('vertical_speed'),
      nativeDistance: this.nativeValue('distance'), speed: this.nativeValue('speed'), avgSpeed: this.nativeValue('avg_speed'),
    };
    if (this.mountainPageCount()) {
      const mountain = mountainValues(s, this.mountainState || {}, now);
      MOUNTAIN_PAGES.forEach(ids => ids.forEach(id => { values[id] = mountainText(id, mountain[id]); }));
    }
    const pages = [
      ['time', 'day', 'active', 'climb', 'rest'],
      ['routes', 'currentRoute', 'lastRoute', 'currentHR', 'lastHR'],
      ['sessionHR', 'ascent', 'nowAscent', 'falls', 'altitude'],
      ['distance', 'phaseGain', 'phaseLoss', 'phase', 'gpsFixes'],
      ['battery', 'skin', 'skinRange', 'calories', 'load'],
    ].map(ids => ids.map(id => this.row(id, values[id])));
    if (this.mountainPageCount()) MOUNTAIN_PAGES.forEach(ids => pages.push(ids.map(id => this.row(id, values[id]))));
    if (validZoneStats(s)) {
      const neutral = s.hrZoneSource === 'custom' || s.hrZoneSource === 'reserve';
      const times = recordedZoneTimes(s);
      const names = ['Light', 'Intensive', 'Aerobic', 'Anaerobic', 'VO₂ max'];
      const rows = times.map((ms, i) => neutral
        ? `Z${i + 1} ≥${s.hrZones.range[i]} bpm · ${clock(ms)}`
        : `${names[i]}: ${clock(ms)}`);
      if (rows.length === 5) rows.push(this.row('zoneLoad', values.zoneLoad));
      pages.push(rows);
    }
    if (this.hasCoursePage()) {
      const fresh = this.alive !== false && !this.focusLost && (!this.foreground || this.foreground()) &&
        !['paused', 'finished'].includes(s.phase) && this.gpsEnabled && !Number.isFinite(s.backgroundAt) &&
        !this.backgroundRequest && !this.backgroundLeaving && Number.isFinite(this.courseReadingAt) && now >= this.courseReadingAt &&
        now - this.courseReadingAt <= 2500 && Number.isFinite(this.fixAt) && now >= this.fixAt && now - this.fixAt <= 15000;
      const next = fresh && this.mapNextWaypoint;
      const name = value => value.length > 16 ? value.slice(0, 16) + '…' : value;
      pages.push([name(this.mapArea.name), next ? name(next.name) : fresh ? 'No next waypoint' : 'Waiting for GPS',
        field('Remaining', number(next ? next.metres : null, ' m')), field('Gain', number(next ? next.ascent : null, ' m'))]);
    }
    if (this.hasHillPage(now)) {
      const progress = this.mapHill, hill = progress.hill;
      const signed = value => {
        const shown = mountainText('slope', value);
        return value > 0 && /^[0-9]/.test(shown) ? '+' + shown : shown;
      };
      const direction = hill.change < 0 ? 'Down' : 'Up';
      const change = hill.change < 0 ? 'loss' : 'gain';
      pages.push([`${direction} hill ${progress.index + 1} · ${hill.difficulty}`,
        field('Progress', number(progress.percent, '%')), field('Distance left', mountainText('lapDistance', progress.remaining)),
        field(`Planned ${change} left`, mountainText('lapGain', Math.abs(progress.change))),
        field('Course grade', signed(progress.grade)), field('Avg grade', signed(hill.grade))]);
    }
    if (this.hasDaylightPage()) {
      const active = this.alive !== false && !this.focusLost && (!this.foreground || this.foreground()) &&
        !['paused', 'finished'].includes(s.phase) && !Number.isFinite(s.backgroundAt) &&
        !this.backgroundRequest && !this.backgroundLeaving;
      const fresh = active && freshFix(this.position, this.fixAt, now);
      const sun = fresh && daylight(this.position, now, this.dataState && this.dataState.sun);
      if (sun) Object.assign(values, sun);
      const rows = DAYLIGHT.map(id => id === 'sunNext' && sun ? sun.sunNext : this.row(id, values[id]));
      rows.push(sun ? 'Watch time · clear horizon' : !active ? 'Daylight paused' : fresh ? 'Unavailable' : 'Waiting for GPS');
      pages.push(rows);
    }
    this.dataValues = values;
    return pages;
  },
  row(id, value) {
    const definition = ACTIVITY_BY_ID[id];
    return `${definition ? definition.label : id}: ${value === undefined || value === null || value === '' ? '—' : String(value)}`;
  },
  dataPageFields(now) {
    return this.dataPages(now)[this.standardPageIndex()];
  },
  nativeValue(key) {
    const value = this.session && this.session.nativeWorkout && this.session.nativeWorkout[key];
    return typeof value === 'string' && value ? value : '—';
  },
  phonePageCount() { return this.activityProfile ? this.activityProfile.pages.length : 0; },
  nativePageCount() { return this.workoutForeground === true ? 3 + (typeof this.drawEffect === 'function' ? 1 : 0) : 0; },
  standardPageIndex() {
    return this.dataState.page - this.phonePageCount() - this.nativePageCount();
  },
  hasDaylightPage() {
    return this.gpsEnabled === true && !!this.session && ['Outdoor', 'Boulder'].includes(this.session.mode);
  },
  hasCoursePage() {
    return Boolean(this.session && ['Outdoor', 'Boulder'].includes(this.session.mode) && this.mapFollowing === 'approach' &&
      this.mapArea && this.mapArea.waypoints && this.mapArea.waypoints.length);
  },
  hasHillPage(now = Date.now()) {
    const s = this.session, progress = this.mapHill, hill = progress && progress.hill;
    return Boolean(s && s.mode === 'Outdoor' && ['approach', 'return'].includes(this.mapFollowing) && progress && hill &&
      this.alive !== false && !this.focusLost && (!this.foreground || this.foreground()) &&
      !['paused', 'finished'].includes(s.phase) && this.gpsEnabled && !Number.isFinite(s.backgroundAt) &&
      !this.backgroundRequest && !this.backgroundLeaving && Number.isFinite(this.courseReadingAt) && now >= this.courseReadingAt &&
      now - this.courseReadingAt <= 2500 && Number.isFinite(this.fixAt) && now >= this.fixAt && now - this.fixAt <= 5000 &&
      Number.isInteger(progress.index) && progress.index >= 0 && Number.isFinite(progress.remaining) && progress.remaining >= 0 &&
      Number.isFinite(progress.change) && Number.isFinite(progress.grade) && Number.isFinite(progress.percent) && progress.percent >= 0 && progress.percent <= 100 &&
      Number.isFinite(hill.change) && Number.isFinite(hill.grade) && typeof hill.difficulty === 'string' && hill.difficulty.length > 0);
  },
  syncDataPages(now) {
    const course = this.hasCoursePage(), hill = this.hasHillPage(now), sun = this.hasDaylightPage();
    const oldCourse = this.dataCourseShown === undefined ? course : this.dataCourseShown;
    const oldHill = this.dataHillShown === undefined ? hill : this.dataHillShown;
    const oldSun = this.dataSunShown === undefined ? sun : this.dataSunShown;
    this.dataCourseShown = course; this.dataHillShown = hill; this.dataSunShown = sun;
    if (oldCourse === course && oldHill === hill && oldSun === sun) return false;
    const base = this.phonePageCount() + this.nativePageCount() + PAGE_COUNT + this.mountainPageCount() + (validZoneStats(this.session) ? 1 : 0);
    const page = this.dataState.page;
    const oldEnd = base + Number(oldCourse) + Number(oldHill);
    const end = base + Number(course) + Number(hill);
    if (page === oldEnd + Number(oldSun)) this.dataState.page = end + Number(sun);
    else if (oldSun && page === oldEnd) this.dataState.page = sun ? end : 0;
    else if (oldCourse && page === base) this.dataState.page = course ? base : 0;
    else if (oldHill && page === base + Number(oldCourse)) this.dataState.page = hill ? base + Number(course) : course ? base : 0;
    return true;
  },
  mountainPageCount() { return this.session && this.session.mode === 'Outdoor' && this.session.mountain === true ? MOUNTAIN_PAGES.length : 0; },
  standardPageCount(now = Date.now()) {
    return PAGE_COUNT + this.mountainPageCount() + (validZoneStats(this.session) ? 1 : 0) +
      Number(this.hasCoursePage()) + Number(this.hasHillPage(now)) + Number(this.hasDaylightPage());
  },
  displayedDataFields(now = Date.now(), data) {
    const result = data || this.dataPages(now);
    const nativeCount = this.nativePageCount();
    const nativeIndex = this.dataState.page - this.phonePageCount();
    if (this.workoutForeground === true && nativeIndex >= 0 && nativeIndex < nativeCount) {
      if (nativeIndex === 0) return [field('Native duration', this.nativeValue('duration')), field('Native calories', this.nativeValue('calories')),
        field('Native altitude', this.nativeValue('altitude')), field('Native ascent', this.nativeValue('total_up_altitude')), 'Finish both logs separately'];
      if (nativeIndex === 1) return ['Native distance: ' + this.nativeValue('distance'), 'Native speed: ' + this.nativeValue('speed'),
        'Native avg speed: ' + this.nativeValue('avg_speed'), 'Native vertical speed: ' + this.nativeValue('vertical_speed')];
      if (nativeIndex === 2) return this.nativeNavigation ? [this.nativeNavigation.turn || '—', this.nativeNavigation.remaining || '—',
        this.nativeNavigation.course || '—'] : ['No native navigation', '—', '—'];
      return [];
    }
    const phoneIndex = this.dataState.page;
    if (phoneIndex >= 0 && phoneIndex < this.phonePageCount()) return this.activityProfile.pages[phoneIndex].map(id =>
      this.row(id, Object.prototype.hasOwnProperty.call(this.dataValues, id) ? this.dataValues[id] : '—'));
    const customIndex = this.phonePageCount() + nativeCount + this.standardPageCount(now);
    if (this.dataState.page === customIndex) {
      const pool = this.customFieldPool(now, result);
      return this.customDataFields.map(index => this.customFieldLabel(pool[index] || pool[0]) + ' ›');
    }
    return result[this.dataState.page - nativeCount - this.phonePageCount()] || result[0];
  },
  customFieldLabel(value) {
    return String(value).replace('Session HR avg/max', 'HR avg/max').replace('Outdoor dist', 'Dist')
      .replace('Skin °C now/avg', 'Skin now/avg').replace('Skin °C high/low', 'Skin hi/lo')
      .replace('Device load / VO₂', 'Load/VO₂').replace('Phase gain', 'Gain').replace('Phase loss', 'Loss');
  },
  customFieldPool(now = Date.now(), pages = this.dataPages(now)) {
    const standard = pages.slice(0, PAGE_COUNT).reduce((all, page) => all.concat(page), []);
    const hr = Number.isFinite(this.hrAt) && now >= this.hrAt && now - this.hrAt <= 5000
      && Number.isFinite(this.hr) && this.hr >= 1 && this.hr <= 254 ? number(this.hr, ' bpm') : '—';
    const grade = this.session && (this.session.current && this.session.current.grade || this.session.grade) || '—';
    return standard.concat([this.row('hr', hr), this.row('grade', grade), this.row('zoneLoad', this.dataValues.zoneLoad || '—')]);
  },
  temperatureText() {
    const list = this.dataState && this.dataState.temperatures || [];
    if (!list.length) return '—';
    return `${number(list[list.length - 1], ' °C')} / ${number(list.reduce((a, b) => a + b, 0) / list.length, ' °C')}`;
  },
  temperatureRange() {
    const list = this.dataState && this.dataState.temperatures || [];
    return list.length ? `${number(Math.max(...list), ' °C')} / ${number(Math.min(...list), ' °C')}` : '—';
  },
  deviceLoadText() {
    const status = this.dataState && this.dataState.workout;
    return status ? `${number(status.trainingLoad)} / ${number(status.vo2Max)}` : '—';
  },
  dataEffectPage() {
    return this.workoutForeground === true && this.dataState.page === this.phonePageCount() + 3 && typeof this.drawEffect === 'function';
  },
  dataHeading(now) {
    const mountain = this.mountainPageCount();
    if (mountain && this.session === this.lapNoticeSession && now < (this.lapNoticeUntil || 0) && this.lapNotice) return this.lapNotice;
    if (this.activityNotice && this.activityNoticeUntil > now) return this.activityNotice;
    if (this.courseNotice && this.courseNoticeUntil > now) return this.courseNotice;
    const page = this.dataState.page, phone = this.phonePageCount(), native = this.nativePageCount();
    if (page < phone) return `PAGE ${page + 1} / ${phone}`;
    const index = page - phone - native, hill = this.hasHillPage(now), course = this.hasCoursePage();
    const sun = this.hasDaylightPage();
    const last = PAGE_COUNT + mountain + (validZoneStats(this.session) ? 1 : 0) + Number(course) + Number(hill) - 1;
    if (index === last + 1 && sun) return 'DAYLIGHT';
    if (index === last + 1 + Number(sun)) return 'TAP TO CHANGE';
    if (this.workoutForeground === true && page === phone + 2) return 'NATIVE NAV';
    if (this.workoutForeground === true && native > 3 && page === phone + 3) return 'ZEPP EFFECT';
    if (index >= PAGE_COUNT && index < PAGE_COUNT + mountain) return 'MOUNTAIN DATA';
    if (hill && index === last) return 'HILL PROGRESS';
    if (course && index === last - Number(hill)) return 'WAYPOINT';
    return 'LIVE DATA';
  },
  dataView() {
    const now = Date.now();
    this.syncDataPages(now);
    this.dataState.lastScroll = now;
    const customPage = this.nativePageCount() + this.phonePageCount() + this.standardPageCount(now);
    const custom = this.dataState.page === customPage;
    const effectPage = this.dataEffectPage();
    this.text(this.dataHeading(now), 42, 27, undefined, 'dataHeading');
    const pages = this.dataPages(now);
    const fields = this.displayedDataFields(now, pages);
    const configured = this.dataState.page < this.phonePageCount();
    if (effectPage) this.drawEffect();
    fields.forEach((item, index) => {
      if (custom) {
        this.button(item, 84 + index * 60, () => {
          const standardCount = this.customFieldPool(now, pages).length;
          this.customDataFields[index] = (this.customDataFields[index] + 1) % standardCount;
          this.saveDataFields();
          this.dataState.lastScroll = Date.now(); this.render();
        }, false, 78, 324);
        const widget = this.widgets && this.widgets[this.widgets.length - 1];
        if (widget && this.dynamic) this.dynamic[`data${index}`] = widget;
      } else if (configured) {
        const ids = this.activityProfile.pages[this.dataState.page];
        const id = ids[index];
        const definition = ACTIVITY_BY_ID[id];
        const value = this.dataValues[id] === undefined || this.dataValues[id] === null ? '—' : String(this.dataValues[id]);
        if (fields.length <= 2) {
          const labelY = fields.length === 1 ? 247 : 160 + index * 124;
          const valueY = fields.length === 1 ? 150 : 91 + index * 124;
          this.text(definition ? definition.label : id, labelY, 21, 0xe9b960);
          const compact = DAYLIGHT.includes(id) || value.length > 12;
          const largeSize = compact ? 25 : value.length > 8 ? 38 : fields.length === 1 ? 64 : 50;
          this.text(value, valueY, largeSize, undefined, `data${index}`);
        } else {
          const y = 94 + index * 42;
          this.text(String(item), y, 20, undefined, `data${index}`);
        }
      } else {
        const step = Math.floor(250 / Math.max(fields.length, 1));
        this.text(String(item), 84 + index * step, fields.length <= 2 ? 25 : 18, undefined, `data${index}`);
      }
    });
    this.button('Next', 362, () => this.moveData(1), false, 95, 140);
    this.button('Back', 362, () => this.show(this.dataOrigin || 'menu'), false, 245, 140);
  },
  moveData(delta) {
    if (!this.dataState || !Number.isFinite(delta)) return;
    const now = Date.now();
    this.syncDataPages(now);
    const count = this.nativePageCount() + this.phonePageCount() + this.standardPageCount(now) + 1;
    this.dataState.page = ((this.dataState.page + (delta >= 0 ? 1 : -1)) % count + count) % count;
    this.dataState.lastScroll = Date.now();
    this.render();
  },
  updateData(now = Date.now()) {
    if (this.view !== 'data' || !this.dataState) return;
    if (this.syncDataPages(now)) { this.render(); return; }
    const pages = this.dataPages(now);
    const effectPage = this.dataEffectPage();
    if (effectPage) {
      const heading = this.dynamic && this.dynamic.dataHeading;
      if (heading && this.dataTextProperty !== undefined) try { heading.setProperty(this.dataTextProperty, this.dataHeading(now)); } catch (_) {}
      return;
    }
    if (this.activityProfile && this.activityProfile.autoScroll > 0 && this.view === 'data' && !['paused', 'finished'].includes(this.session.phase)
      && this.phonePageCount() > 1 && this.dataState.page < this.phonePageCount()
      && now - this.dataState.lastScroll >= this.activityProfile.autoScroll * 1000) {
      this.dataState.page = (this.dataState.page + 1) % this.phonePageCount();
      this.dataState.lastScroll = now;
      this.render();
      return;
    }
    const fields = this.displayedDataFields(now, pages);
    const heading = this.dynamic && this.dynamic.dataHeading;
    if (heading && this.dataTextProperty !== undefined) try { heading.setProperty(this.dataTextProperty, this.dataHeading(now)); } catch (_) {}
    fields.slice(0, 6).forEach((item, index) => {
      const widget = this.dynamic && this.dynamic[`data${index}`];
      if (widget && this.dataTextProperty !== undefined) {
        let label = String(item);
        if (this.dataState.page < this.phonePageCount() && this.activityProfile.pages[this.dataState.page].length <= 2) {
          const id = this.activityProfile.pages[this.dataState.page][index];
          const value = this.dataValues[id];
          label = value === undefined || value === null ? '—' : String(value);
        }
        try { widget.setProperty(this.dataTextProperty, label); } catch (_) {}
      }
    });
  },
  sampleData(now = Date.now()) {
    if (!this.session || !this.dataState) return;
    const pagesChanged = this.syncDataPages(now);
    const hadZones = validZoneStats(this.session);
    const afterZones = !hadZones && this.standardPageIndex() >= PAGE_COUNT + this.mountainPageCount();
    this.sampleHrZones(now);
    const zonesAppeared = !hadZones && validZoneStats(this.session);
    if (zonesAppeared && afterZones) this.dataState.page += 1;
    if ((zonesAppeared || pagesChanged) && this.view === 'data') this.render();
    if (now - this.dataState.lastPoll < 60000) return;
    this.dataState.lastPoll = now;
    const read = (name, fn) => { try { return this.dataSensors && this.dataSensors[name] && fn(this.dataSensors[name]); } catch (_) { return null; } };
    const battery = read('Battery', sensor => sensor.getCurrent());
    this.dataBattery = Number.isFinite(battery) && battery >= 0 && battery <= 100 ? battery : null;

    const temp = read('BodyTemperature', sensor => sensor.getCurrent());
    if (temp && Number.isFinite(temp.current) && temp.current !== -1000) {
      const rawTime = Number.isFinite(temp.time) ? temp.time : temp.timeinterval;
      const stamp = rawTime > 1e12 ? rawTime : rawTime > 1e9 ? rawTime * 1000 : null;
      if (stamp !== null && Math.abs(now - stamp) <= 86400000 && stamp !== this.dataState.tempTime) {
        this.dataState.tempTime = stamp;
        this.dataState.temperatures.push(temp.current);
        if (this.dataState.temperatures.length > 60) this.dataState.temperatures.shift();
      }
    }

    const paused = ['paused', 'finished'].includes(this.session.phase);
    const day = new Date(now).toDateString();
    const calorie = read('Calorie', sensor => sensor.getCurrent());
    if (!paused && Number.isFinite(calorie) && calorie >= 0) {
      const elapsed = now - this.dataState.calorieAt;
      if (this.dataState.calorie !== null && this.dataState.calorieDay === day && this.dataState.calorieAt && elapsed <= 120000 && !this.dataState.paused && calorie >= this.dataState.calorie) {
        this.session.calorieDelta = (Number.isFinite(this.session.calorieDelta) ? this.session.calorieDelta : 0) + calorie - this.dataState.calorie;
      }
      this.dataState.calorie = calorie;
      this.dataState.calorieDay = day;
      this.dataState.calorieAt = now;
    } else {
      this.dataState.calorie = null;
      this.dataState.calorieAt = null;
    }
    this.dataState.paused = paused;

    const status = read('Workout', sensor => sensor.getStatus());
    this.dataState.workout = status ? {
      trainingLoad: Number.isFinite(status.trainingLoad) && status.trainingLoad >= 0 ? status.trainingLoad : null,
      vo2Max: Number.isFinite(status.vo2Max) && status.vo2Max > 0 ? status.vo2Max : null,
    } : null;
  },
  sampleHrZones(now) {
    const s = this.session;
    const state = this.dataState;
    if (!s || !state) return;
    if (!validZoneRange(s.hrZones && s.hrZones.range)) {
      let override = null;
      if (['Indoor', 'Outdoor', 'Boulder'].includes(s.mode)) {
        try { override = profileZoneRange(this.activityProfile); } catch (_) {}
      }
      if (override) {
        s.hrZones = { range: override, ms: [0, 0, 0, 0, 0] };
        if (this.activityProfile.zone6Start !== undefined) s.zone6Ms = 0;
        s.hrZoneSource = this.activityProfile.zoneStarts !== undefined ? 'custom' : this.activityProfile.restHr !== undefined ? 'reserve' : 'manual';
        s.hrCoverageMs = 0;
      } else if (state.lastZonePoll === null || now - state.lastZonePoll >= 60000) {
        state.lastZonePoll = now;
        let settings = null;
        try { const sensor = this.dataSensors && this.dataSensors.Workout; settings = sensor && sensor.getUserHrZoneSettings(); } catch (_) {}
        const range = settings && settings.range;
        if (validZoneRange(range)) {
          s.hrZones = { range: range.slice(), ms: [0, 0, 0, 0, 0] };
          s.hrZoneSource = 'device';
          s.hrCoverageMs = 0;
        }
      }
    }
    if (!validZoneStats(s)) {
      state.zoneAt = null; state.zoneHr = null; return;
    }
    const hr = this.hr;
    const foreground = this.alive !== false && !this.focusLost && (typeof this.foreground !== 'function' || this.foreground());
    const valid = foreground && !['paused', 'finished'].includes(s.phase) && Number.isFinite(hr) && hr >= 1 && hr <= 254
      && Number.isFinite(this.hrAt) && now >= this.hrAt && now - this.hrAt <= 5000;
    if (valid && Number.isFinite(state.zoneAt) && this.hrAt > state.zoneAt && this.hrAt - state.zoneAt <= 5000 && Number.isFinite(state.zoneHr)
        && state.zonePausedMs === (Number.isFinite(s.pausedMs) ? s.pausedMs : 0)) {
      const midpoint = (state.zoneHr + hr) / 2;
      const elapsed = this.hrAt - state.zoneAt;
      let index = -1;
      if (midpoint >= s.hrZones.range[0]) {
        index = 0;
        while (index < 4 && midpoint >= s.hrZones.range[index + 1]) index += 1;
      }
      recordHrDays(s, state, state.zoneAt, this.hrAt, index);
      if (Number.isFinite(s.hrCoverageMs)) s.hrCoverageMs += elapsed;
      if (index >= 0) s.hrZones.ms[index] += elapsed;
      if (Number.isFinite(s.zone6Ms) && midpoint >= s.hrZones.range[5]) s.zone6Ms += elapsed;
    }
    if (valid && Number.isFinite(state.zoneAt) && this.hrAt <= state.zoneAt) {
      return;
    }
    state.zoneAt = valid ? this.hrAt : null;
    state.zoneHr = valid ? hr : null;
    state.zonePausedMs = valid ? (Number.isFinite(s.pausedMs) ? s.pausedMs : 0) : null;
  },
  closeData() {
    if (this.dataState) {
      this.dataState.calorie = null;
      this.dataState.calorieAt = null;
      this.dataState.lastPoll = 0;
      this.dataState.zoneAt = null;
      this.dataState.zoneHr = null;
      this.dataState.zonePausedMs = null;
    }
  },
};
