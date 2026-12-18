import { getTotals } from './session.js';
const PAGE_COUNT = 5;
const CUSTOM_COUNT = 4;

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

export const dataViews = {
  initDataSensors(api) {
    this.dataSensors = {};
    ['Battery', 'BodyTemperature', 'Calorie', 'Workout'].forEach(name => {
      try { if (api && api[name]) this.dataSensors[name] = new api[name](); } catch (_) {}
    });
    this.dataState = { page: 0, lastPoll: 0, temperatures: [], tempTime: null, calorie: null, calorieDay: null,
      calorieAt: null, paused: false, workout: null, lastZonePoll: null, zoneAt: null, zoneHr: null };
    this.loadDataFields();
  },
  loadDataFields() {
    const key = `crux-data-${this.session && this.session.mode || 'Indoor'}`;
    let values = null;
    try { values = JSON.parse(this.dataStorage && this.dataStorage.getItem(key) || 'null'); } catch (_) {}
    this.customDataFields = Array.isArray(values) && values.length === CUSTOM_COUNT && values.every(value => Number.isInteger(value) && value >= 0 && value < 27)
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
    const pages = [
      [field('Time', dateTime(now)), field('Day', dateDay(now)),
        field('Active', clock(totals.totalDuration)), field('Climb', clock(totals.climb)), field('Rest', clock(totals.rest))],
      [field('Routes', String(new Set(attempts.map(a => a.routeIndex)).size)),
        field('Now route', current ? `#${current.routeIndex} ${clock(currentMs)}` : '—'),
        field('Last route', last ? `#${last.routeIndex} ${clock(last.duration)}` : '—'),
        field('Now HR avg/max', current ? `${number(avg(current.hrSum, current.hrCount))}/${number(current.hrMax)}` : '—'),
        field('Last HR avg/max', last ? `${number(last.avgHeartRate)}/${number(last.maxHeartRate)}` : '—')],
      [field('Session HR avg/max', `${number(avg(s.hrSum, s.hrCount))}/${number(s.hrMax)}`),
        field('Ascent total', `${number(totals.ascentM, ' m')}`),
        field('Now ascent', current && Number.isFinite(current.startAltitude) && Number.isFinite(current.highestAltitude) ? `${number(Math.max(0, current.highestAltitude - current.startAltitude), ' m')}` : '—'),
        field('Falls', String((totals && totals.falls || 0) + (current && current.falls || 0))),
        field('Altitude', Number.isFinite(this.altAt) && now >= this.altAt && now - this.altAt <= 5000 ? number(this.lastAltitude, ' m') : '—')],
      [field('Outdoor dist', `${s.phaseStats && Object.keys(s.phaseStats).some(key => s.phaseStats[key].gpsCount > 0) ? number(Object.keys(s.phaseStats).reduce((sum, key) => sum + (s.phaseStats[key].distanceM || 0), 0), ' m') : '—'}`),
        field('Phase gain', `${s.phaseStats && s.phaseStats[s.phase] && s.phaseStats[s.phase].altCount > 0 ? number(s.phaseStats[s.phase].gainM, ' m') : '—'}`),
        field('Phase loss', `${s.phaseStats && s.phaseStats[s.phase] && s.phaseStats[s.phase].altCount > 0 ? number(s.phaseStats[s.phase].lossM, ' m') : '—'}`),
        field('Phase', s.phase), field('GPS fixes', s.phaseStats && s.phaseStats[s.phase] && s.phaseStats[s.phase].gpsCount > 0 ? number(s.phaseStats[s.phase].gpsCount) : '—')],
      [field('Battery', number(this.dataBattery, '%')),
        field('Skin °C now/avg', this.temperatureText()),
        field('Skin °C high/low', this.temperatureRange()),
        field('Session kcal', Number.isFinite(s.calorieDelta) ? `${number(s.calorieDelta)} kcal` : '—'),
        field('Device load / VO₂', this.deviceLoadText())],
    ];
    if (s.hrZones) pages.push(['Light', 'Intensive', 'Aerobic', 'Anaerobic', 'VO₂ max'].map((name, index) =>
      field(`${name} time`, clock(s.hrZones.ms[index]))));
    return pages;
  },
  dataPageFields(now) {
    const pages = this.dataPages(now);
    const page = this.standardPageIndex();
    return pages[page];
  },
  standardPageIndex() {
    const offset = this.workoutForeground === true ? 1 : 0;
    const count = this.standardPageCount();
    return ((this.dataState.page - offset) % count + count) % count;
  },
  standardPageCount() { return PAGE_COUNT + (this.session && this.session.hrZones ? 1 : 0); },
  displayedDataFields(now = Date.now(), pages) {
    const native = this.workoutForeground === true && this.dataState.page === 0;
    if (native) return [field('Native duration', this.nativeValue('duration')), field('Native calories', this.nativeValue('calories')),
      field('Native altitude', this.nativeValue('altitude')), field('Native ascent', this.nativeValue('total_up_altitude')), 'Finish both logs separately'];
    const customPage = this.standardPageCount() + (this.workoutForeground === true ? 1 : 0);
    if (this.dataState.page === customPage) {
      const pool = this.customFieldPool(now, pages);
      return this.customDataFields.map((index, row) => `${this.customFieldLabel(pool[index] || pool[0])} ›`);
    }
    return (pages || this.dataPages(now))[this.standardPageIndex()];
  },
  customFieldLabel(value) {
    return String(value).replace('Session HR avg/max', 'HR avg/max').replace('Outdoor dist', 'Dist')
      .replace('Skin °C now/avg', 'Skin now/avg').replace('Skin °C high/low', 'Skin hi/lo')
      .replace('Device load / VO₂', 'Load/VO₂').replace('Phase gain', 'Gain').replace('Phase loss', 'Loss');
  },
  customFieldPool(now = Date.now(), pages) {
    const standard = (pages || this.dataPages(now)).slice(0, PAGE_COUNT).reduce((all, page) => all.concat(page), []);
    const hr = Number.isFinite(this.hrAt) && now >= this.hrAt && now - this.hrAt <= 5000 && Number.isFinite(this.hr) ? number(this.hr, ' bpm') : '—';
    const grade = this.session && (this.session.current && this.session.current.grade || this.session.grade) || '—';
    return standard.concat([field('HR now', hr), field('Grade', grade)]);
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
  nativeValue(key) {
    const value = this.session && this.session.nativeWorkout && this.session.nativeWorkout[key];
    return typeof value === 'string' && value ? value : '—';
  },
  dataView() {
    const customPage = this.standardPageCount() + (this.workoutForeground === true ? 1 : 0);
    const custom = this.dataState.page === customPage;
    this.text(custom ? 'TAP TO CHANGE' : 'LIVE DATA', 42, 27);
    const pages = this.dataPages(Date.now());
    const fields = this.displayedDataFields(Date.now(), pages);
    fields.forEach((item, index) => {
      if (custom) {
        this.button(item, 84 + index * 60, () => {
          const standardCount = this.customFieldPool(Date.now(), pages).length;
          this.customDataFields[index] = (this.customDataFields[index] + 1) % standardCount;
          this.saveDataFields();
          this.render();
        }, false, 78, 324);
        const widget = this.widgets && this.widgets[this.widgets.length - 1];
        if (widget && this.dynamic) this.dynamic[`data${index}`] = widget;
      } else {
        this.text(item, 84 + index * 50, 20, undefined, `data${index}`);
      }
    });
    const pageCount = this.standardPageCount() + 1 + (this.workoutForeground === true ? 1 : 0);
    this.button('Next', 362, () => { this.dataState.page = (this.dataState.page + 1) % pageCount; this.render(); }, false, 95, 140);
    this.button('Back', 362, () => this.show('menu'), false, 245, 140);
  },
  updateData(now = Date.now()) {
    if (this.view !== 'data' || !this.dataState) return;
    const pages = this.dataPages(now);
    const fields = this.displayedDataFields(now, pages);
    fields.slice(0, 5).forEach((item, index) => {
      const widget = this.dynamic && this.dynamic[`data${index}`];
      if (widget && this.dataTextProperty !== undefined) {
        try { widget.setProperty(this.dataTextProperty, item); } catch (_) {}
      }
    });
  },
  sampleData(now = Date.now()) {
    if (!this.session || !this.dataState) return;
    const hadZones = !!this.session.hrZones;
    const wasCustom = this.dataState.page === this.standardPageCount() + (this.workoutForeground === true ? 1 : 0);
    this.sampleHrZones(now);
    const zonesAppeared = !hadZones && !!this.session.hrZones;
    if (zonesAppeared && wasCustom) this.dataState.page += 1;
    if (zonesAppeared && this.view === 'data') this.render();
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
    if (!s.hrZones && (state.lastZonePoll === null || now - state.lastZonePoll >= 60000)) {
      state.lastZonePoll = now;
      let settings = null;
      try { const sensor = this.dataSensors && this.dataSensors.Workout; settings = sensor && sensor.getUserHrZoneSettings(); } catch (_) {}
      const range = settings && settings.range;
      if (Array.isArray(range) && range.length === 6 && range.every((n, i) => Number.isInteger(n) && n > 0 && n <= 254 && (!i || n > range[i - 1]))) {
        s.hrZones = { range: range.slice(), ms: [0, 0, 0, 0, 0] };
      }
    }
    const hr = this.hr;
    const valid = !['paused', 'finished'].includes(s.phase) && Number.isFinite(hr) && hr > 0 && hr <= 254
      && Number.isFinite(this.hrAt) && now >= this.hrAt && now - this.hrAt <= 5000;
    if (valid && s.hrZones && hr >= s.hrZones.range[0] && Number.isFinite(state.zoneAt) && now > state.zoneAt && now - state.zoneAt <= 5000 && Number.isFinite(state.zoneHr)) {
      const midpoint = (state.zoneHr + hr) / 2;
      if (midpoint < s.hrZones.range[0]) { state.zoneAt = now; state.zoneHr = hr; return; }
      let index = 0;
      while (index < 4 && midpoint >= s.hrZones.range[index + 1]) index += 1;
      s.hrZones.ms[index] += now - state.zoneAt;
    }
    state.zoneAt = valid ? now : null;
    state.zoneHr = valid ? hr : null;
  },
  closeData() {
    if (this.dataState) {
      this.dataState.calorie = null;
      this.dataState.calorieAt = null;
      this.dataState.lastPoll = 0;
      this.dataState.zoneAt = null;
      this.dataState.zoneHr = null;
    }
  },
};
