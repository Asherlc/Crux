import * as ui from '@zos/ui';
import { getTotals, styles, recordedLaps, detectedFalls } from './session.js';
import { gradeBreakdown } from './breakdown.js';
import { phaseSections, travelDistanceSummary } from './analytics.js';
import { motionValues } from './mountain.js';
import { hangProgress } from './hangboard.js';
import { loadIndex, loadSaved, deleteSaved } from './store.js';
import { recordedZoneTimes, validZoneStats, zoneLoad, zonePercent, loadDays, loadTrends, trainingSources } from './load.js';

function clock(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
const au = value => Number.isFinite(value) ? value > 0 && value < 0.1 ? '<0.1'
  : value >= 1000000 ? value.toExponential(1) : String(Math.round(value * 10) / 10) : '—';
const zoneTime = ms => ms > 0 && ms < 1000 ? '<1s' : clock(ms);
const number = (n, unit = '') => Number.isFinite(n) ? `${Math.round(n * 10) / 10}${unit}` : '—';
function date(at) {
  if (!Number.isFinite(at)) return '—';
  const d = new Date(at), pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function historyTrace(s) {
  const end = s.phase === 'paused' ? s.pausedAt : s.finishedAt;
  if (!Number.isFinite(s.startedAt) || !Number.isFinite(end) || end < s.startedAt) return [];
  const points = []; let last = -1;
  const pauses = Array.isArray(s.pauses) ? s.pauses : [];
  for (const row of Array.isArray(s.trace) ? s.trace : []) {
    if (!Array.isArray(row) || !Number.isFinite(row[0]) || row[0] < 0 || row[0] <= last || s.startedAt + row[0] * 1000 > end) continue;
    last = row[0];
    if (!Number.isFinite(row[1]) || row[1] < 1 || row[1] > 254) continue;
    const at = s.startedAt + row[0] * 1000;
    if (pauses.some(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && at > p[0] && at < p[1])) continue;
    points.push([row[0], row[1]]);
  }
  return points;
}
export function historyPages(s) {
  const t = getTotals(s, s.finishedAt);
  const pages = [];
  if (s.mode === 'Hangboard') {
    const p = hangProgress(s, s.finishedAt);
    pages.push({ title: 'Hangboard', rows: [`Duration: ${p ? clock(p.elapsedMs) : '—'}`, `Hanging: ${p ? clock(p.hangMs) : '—'}`,
      `Holds: ${p ? p.done + '/' + p.goal : '—'}`, `Rounds: ${p ? p.rounds : '—'}`, `Steps: ${p ? p.steps : '—'}`] });
    pages.push({ title: 'Session time', rows: [`Started: ${date(s.startedAt)}`, `Finished: ${date(s.finishedAt)}`] });
  } else {
    pages.push({ title: 'Time', rows: [`Active: ${clock(t.totalDuration)}`, `Climbing: ${clock(t.climb)}`, `Rest: ${clock(t.rest)}`,
      `Started: ${date(s.startedAt)}`, `Finished: ${date(s.finishedAt)}`] });
    const count = s.attempts.length, partial = t.ascentCount < count;
    const ascent = count && !t.ascentCount ? '—' : `${partial ? '≥' : ''}${partial ? Math.floor(t.ascentM) : Math.round(t.ascentM)} m`;
    pages.push({ title: 'Climbing totals', rows: [`Climbs: ${count}`, `Sends: ${t.sends}`, `Ascent: ${ascent}`,
      `Falls: ${t.falls}`, `Max fall: ${number(t.maxFallM, ' m')}`] });
    const fallRows = [];
    s.attempts.forEach((attempt, index) => {
      detectedFalls(s, attempt).forEach(event => {
        const metres = event.metres < 0.1 ? '<0.1' : number(event.metres);
        fallRows.push(`Climb ${index + 1} · ${clock(event.at - attempt.startedAt)} · ${metres} m`);
      });
    });
    if (fallRows.length) {
      for (let i = 0; i < fallRows.length; i += 4) pages.push({ title: 'Fall estimates', rows:
        ['Min:sec into climb · first 12', ...fallRows.slice(i, i + 4)] });
    }
    if (s.mode === 'Outdoor') {
      pages.push({ title: 'Climbing phases', rows: [`Routes: ${t.routes}`, `Pitches: ${t.pitches}`,
        `Climb: ${clock(t.climb)}`, `Rest/belay: ${clock(t.rest)}`] });
      if (t.approach || t.prep || t.descent) pages.push({ title: 'Travel phases', rows: [
        `Approach: ${clock(t.approach)}`, `Preparation: ${clock(t.prep)}`, `Descent: ${clock(t.descent)}`,
      ] });
      const trip = phaseSections(s)[0];
      const travel = travelDistanceSummary(s);
      pages.push({ title: 'Climbing trip', rows: [`${travel ? 'Trip distance' : 'GPS distance'}: ${number(trip.distanceM, ' m')}`,
        `Total gain: ${number(trip.gainM, ' m')}`, `Total loss: ${number(trip.lossM, ' m')}`, 'All phases · measured only'] });
      if (travel) pages.push({ title: '3D travel', rows: [
        `Travel: ${number(travel.distanceM, ' m')}`, `Horizontal: ${number(travel.horizontalM, ' m')}`,
        `Height pairs: ${travel.paired === null || !travel.legs ? '—' : travel.paired + '/' + travel.legs + ' legs'}`,
        'Fallback: horizontal', 'Approach + descent only',
      ] });
      if (s.mountain === true) {
        const motion = motionValues(s.motion);
        if (Object.values(motion).some(Number.isFinite)) pages.push({ title: 'Mountain', rows: [
          `Avg speed: ${number(motion.speed, ' km/h')}`, `Top speed: ${number(motion.maxSpeed, ' km/h')}`,
          `Pace: ${Number.isFinite(motion.pace) ? clock(Math.round(motion.pace) * 1000) + ' /km' : '—'}`,
          `Cadence: ${number(motion.cadence, ' steps/min')}`, `Step length: ${Number.isFinite(motion.stride) ? Math.round(motion.stride * 100) / 100 + ' m' : '—'}`,
        ] });
      }
      const laps = recordedLaps(s);
      if (laps && laps.length) {
        let climbNo = 0, approachNo = 0, descentNo = 0;
        const distance = s.mountain === true && laps.some(lap => lap.travel && lap.travel.trigger === 'distance');
        const manual = laps.some(lap => lap.travel && lap.travel.manual);
        const title = distance ? 'Laps · D auto' + (manual ? ' * manual' : '') : manual ? 'Laps · * manual' : 'Laps';
        for (let i = 0; i < laps.length; i += 4) {
          const rows = [];
          for (const lap of laps.slice(i, i + 4)) {
            if (lap.travel) {
              const phase = lap.travel.phase;
              const no = phase === 'approach' ? ++approachNo : ++descentNo;
              const label = phase[0].toUpperCase() + phase.slice(1);
              const marker = lap.travel.manual ? '*' : distance && lap.travel.trigger === 'distance' ? 'D' : '';
              const dist = number(lap.travel.distanceM, ' m');
              rows.push(`${label} ${no}${marker} · ${clock(lap.travel.duration)} · ${dist}`);
            } else {
              climbNo += 1;
              const attempt = lap.attempt;
              rows.push(`Climb ${climbNo} · ${clock(attempt.duration)} · ${attempt.grade || '—'}`);
            }
          }
          pages.push({ title, rows });
        }
      }
    }
    const breakdown = gradeBreakdown(s.attempts).map(row => {
      const grade = row.grade || 'Ungraded';
      const label = row.system === 'V' && grade.startsWith('V') ? grade : `${grade} ${row.system || '(no scale)'}`;
      return `${label} · ${row.sends} of ${row.attempts} sent`;
    });
    if (!breakdown.length) breakdown.push('No climbs recorded');
    for (let i = 0; i < breakdown.length; i += 5) pages.push({ title: 'Sends by grade', rows: breakdown.slice(i, i + 5) });
    pages.push({ title: 'Style counts', rows: styles.map(style => `${style}: ${t.styles[style] || 0}`) });
  }
  pages.push({ title: 'Heart rate & energy', rows: [`Average: ${number(t.heartRateAvg, ' bpm')}`, `Maximum: ${number(t.heartRateMax, ' bpm')}`,
    `HR samples: ${number(s.hrCount)}`, `HR coverage: ${clock(s.hrCoverageMs)}`, `Calories: ${number(s.calorieDelta, ' kcal')}`] });
  const trace = historyTrace(s);
  if (trace.length) pages.push({ title: 'HR trace', rows: [], chart: trace });
  const zones = validZoneStats(s) ? s.hrZones : null;
  const zoneMs = zones ? zones.ms.reduce((total, ms) => total + ms, 0) : 0;
  const coverage = zones && Number.isFinite(s.hrCoverageMs) ? s.hrCoverageMs : null;
  if (zones) {
    const rows = recordedZoneTimes(s).map((ms, i) =>
      `Z${i + 1} ≥${zones.range[i]} bpm · ${zoneTime(ms)} · ${zonePercent(ms, coverage === null ? zoneMs : coverage)}`);
    if (rows.length === 6) {
      pages.push({ title: 'Heart rate zones · 1/2', rows: rows.slice(0, 3) });
      pages.push({ title: 'Heart rate zones · 2/2', rows: rows.slice(3) });
    } else pages.push({ title: 'Heart rate zones', rows });
  }
  const load = zoneLoad(s);
  if (load !== null) {
    const days = loadDays(s);
    const overnight = date(s.startedAt).slice(0, 10) !== date(s.finishedAt).slice(0, 10);
    const attribution = days.length > 1 ? 'Daily dates on next pages'
      : days[0] && days[0].fallback && overnight ? 'Daily split unavailable'
        : days[0] ? `Observed ${days[0].date}` : 'Observed date unavailable';
    const rows = [
      `Total · ${au(load)} AU`,
      `HR coverage · ${clock(s.hrCoverageMs)}`,
      load === 0 ? 'Measured below zone 1' : 'HR zones · may be partial',
      attribution,
    ];
    if (coverage === null) rows.push('Below Z1 · —');
    else if (coverage > zoneMs) rows.push(`Below Z1 · ${zoneTime(coverage - zoneMs)} · ${zonePercent(coverage - zoneMs, coverage)}`);
    pages.push({ title: 'Zone load', rows });
    if (days.length > 1) {
      for (let i = 0; i < days.length; i += 5) {
        pages.push({ title: 'Daily zone load', rows: days.slice(i, i + 5).map(day => `${day.date} · ${au(day.load)} AU`) });
      }
    }
  }
  if (s.nativeWorkout) {
    const fields = [['duration', 'Duration'], ['calories', 'Calories'], ['altitude', 'Altitude'], ['total_up_altitude', 'Ascent'], ['distance', 'Distance']];
    if (fields.some(([key]) => typeof s.nativeWorkout[key] === 'string' && s.nativeWorkout[key])) {
      pages.push({ title: 'Native log', rows: fields.map(([key, label]) => `${label}: ${typeof s.nativeWorkout[key] === 'string' ? s.nativeWorkout[key].slice(0, 24) : '—'}`) });
    }
  }
  return pages;
}
function same(a, b) { return a && b && a.startedAt === b.startedAt && a.finishedAt === b.finishedAt && a.mode === b.mode; }

export const historyViews = {
  closeHistoryLoad() { this.historyLoad = null; },
  openHistoryLoad() {
    if (!this.alive || !this.foreground() || this.locked || this.view !== 'history') return;
    const owner = this.session;
    const state = { page: 0, pages: [] };
    this.historyLoad = state;
    const current = () => this.historyLoad === state && this.alive && this.foreground() && !this.locked &&
      this.view === 'history' && this.session === owner;
    try {
      const index = loadIndex(null);
      if (!Array.isArray(index)) throw Error('Index unavailable');
      if (!index.length) {
        state.pages = [{ title: 'Watch-only retained logs', rows: ['No retained watch logs', 'Record an activity to see load', 'Phone history is not included'] }];
        if (current()) this.show('historyLoad');
        return;
      }
      const entries = [];
      let unreadable = 0;
      for (const entry of index.slice(0, 12)) {
        if (!current()) return;
        try {
          const session = entry && loadSaved(String(entry.id));
          if (!current()) return;
          if (!session || session.phase !== 'finished' || String(session.startedAt) !== String(entry.id) ||
              session.mode !== entry.mode || !['Indoor', 'Outdoor', 'Boulder', 'Hangboard'].includes(session.mode)) throw Error('Saved log unavailable');
          const projection = {};
          for (const key of ['startedAt', 'finishedAt', 'mode', 'phase', 'hrZones', 'hrDays', 'hrCoverageMs', 'pauses', 'pausedMs']) {
            if (Object.prototype.hasOwnProperty.call(session, key)) projection[key] = session[key];
          }
          entries.push({ session: projection });
        } catch (_) { unreadable++; }
      }
      const now = Date.now();
      const sources = trainingSources(entries, now);
      unreadable += entries.length - sources.sessions.length - sources.duplicates.length;
      const trends = loadTrends(entries, now);
      const periods = [['7d', trends.current], ['Prior 7d', trends.previous], ['42d', trends.base]];
      let partial = 0, unknown = 0;
      for (const session of sources.sessions) {
        if (zoneLoad(session) === null) continue;
        if (!Number.isFinite(session.hrCoverageMs)) unknown++;
        else if (session.hrCoverageMs < session.finishedAt - session.startedAt - (session.pausedMs || 0)) partial++;
      }
      state.pages.push({ title: 'Observed zone load', rows: periods.map(([label, value]) =>
        `${label} · ${au(value.load)} AU · ${value.measured}/${value.sessions}`).concat(['Measured / eligible sessions', 'Watch-only retained logs']) });
      state.pages.push({ title: 'All retained HR coverage', rows: [
        `${Math.min(index.length, 12)} local log${index.length === 1 ? '' : 's'} checked`,
        `${partial} partial / ${unknown} unknown HR`,
        `${trends.base.sessions - trends.base.measured} unmeasured in 42d`,
        `${trends.duplicates} overlap${trends.duplicates === 1 ? '' : 's'} omitted in 42d`,
        `${unreadable} unreadable/invalid log${unreadable === 1 ? '' : 's'}`,
      ] });
      const daily = trends.days.slice(-7);
      for (let i = 0; i < daily.length; i += 4) {
        state.pages.push({ title: 'Last 7 daily readings', rows: daily.slice(i, i + 4).map(day =>
          `${day.date} · ${au(day.load)} AU · ${day.measured}/${day.sessions}`).concat(['— no observed load']) });
      }
    } catch (_) {
      state.pages = [{ title: 'Watch-only retained logs', rows: ['Load unavailable', 'Saved index is unreadable', 'Return to Logbook and retry'] }];
    }
    if (current()) this.show('historyLoad');
  },
  historyLoadView() {
    const state = this.historyLoad;
    if (!state || !state.pages.length) { this.show('history'); return; }
    const page = Math.max(0, Math.min(state.page, state.pages.length - 1));
    const current = () => this.historyLoad === state && this.view === 'historyLoad' && this.alive && this.foreground() && !this.locked;
    this.text('WATCH LOAD', 43, 24);
    this.text(state.pages[page].title + (state.pages.length > 1 ? ` · ${page + 1}/${state.pages.length}` : ''), 83, 16);
    state.pages[page].rows.forEach((row, i) => this.text(row, 116 + i * 40, 18));
    if (state.pages.length > 1) {
      this.button('Previous', 330, () => { if (current()) { state.page = (page + state.pages.length - 1) % state.pages.length; this.render(); } }, false, 80, 150);
      this.button('Next', 330, () => { if (current()) { state.page = (page + 1) % state.pages.length; this.render(); } }, false, 245, 155);
    }
    this.button('Back', 394, () => { if (current()) this.show('history'); }, false, 140, 200);
  },
  savedDuration(text, y, size = 44) {
    this.add(ui.widget.TEXT, { x: 76, y, w: 210, h: size + 14, text, text_size: size, color: 0xf4f7fa,
      align_h: ui.align.CENTER_H, align_v: ui.align.CENTER_V });
    this.button('Stats', y + 3, () => this.openHistoryStats(), false, 300, 100);
  },
  selectedHistory() {
    const s = this.saved;
    if (!s || s.phase !== 'finished' || (this.session && this.session.startedAt === s.startedAt)) return null;
    const entry = loadIndex().find(item => String(item.id) === String(s.startedAt));
    const fresh = entry && loadSaved(String(s.startedAt));
    return entry && entry.mode === s.mode && same(s, fresh) ? fresh : null;
  },
  openSavedHistory(entry) {
    const latest = loadIndex().find(item => String(item.id) === String(entry.id));
    const s = latest && loadSaved(entry.id);
    if (!s || !latest || latest.mode !== entry.mode || s.mode !== entry.mode || String(s.startedAt) !== String(entry.id) ||
        s.phase !== 'finished' || (this.session && this.session.startedAt === s.startedAt)) {
      this.historyNotice = 'Saved session unavailable'; this.render(); return;
    }
    this.saved = s; this.show('summary');
  },
  openHistoryStats() {
    if (!this.alive || !this.foreground()) return;
    if (!this.selectedHistory()) { this.historyNotice = 'Saved session unavailable'; return; }
    this.historyStatsPage = 0; this.historyDeleteNotice = ''; this.show('historyStats');
  },
  historyStatsView() {
    const s = this.selectedHistory();
    if (!s) { this.historyNotice = 'Saved session unavailable'; this.saved = null; this.show('history'); return; }
    const pages = historyPages(s);
    const page = Math.max(0, Math.min(this.historyStatsPage || 0, pages.length - 1));
    this.historyStatsPage = page;
    this.text('ACTIVITY STATS', 43, 24);
    this.text(`${pages[page].title} · ${page + 1}/${pages.length}`, 83, 18);
    if (pages[page].chart) this.historyChart(s, pages[page].chart);
    else pages[page].rows.forEach((row, i) => this.text(row, 116 + i * 40, 18));
    this.button('Previous', 330, () => { this.historyStatsPage = (page + pages.length - 1) % pages.length; this.render(); }, false, 80, 150);
    this.button('Next', 330, () => { this.historyStatsPage = (page + 1) % pages.length; this.render(); }, false, 245, 155);
    this.button('Back', 394, () => this.show('summary'), false, 140, 90);
    this.button('Delete', 394, () => this.openHistoryDelete(), false, 250, 90);
  },
  historyChart(s, points) {
    const values = points.map(p => p[1]);
    const low = Math.min(...values), high = Math.max(...values);
    const end = s.phase === 'paused' ? s.pausedAt : s.finishedAt;
    const seconds = Math.max(0, (end - s.startedAt) / 1000);
    this.text(`Trace ${number(low)}–${number(high)} bpm · dots`, 116, 16);
    const canvas = this.add(ui.widget.CANVAS, { x: 76, y: 148, w: 328, h: 140 });
    canvas.setPaint({ color: 0x52616c, line_width: 1 });
    canvas.drawLine({ x1: 14, y1: 8, x2: 14, y2: 126 });
    canvas.drawLine({ x1: 14, y1: 126, x2: 314, y2: 126 });
    canvas.setPaint({ color: 0x72dce8, line_width: 3 });
    for (const point of points) {
      const x = Math.round(14 + point[0] / Math.max(1, seconds) * 300);
      const y = high === low ? 62 : Math.round(8 + (high - point[1]) / (high - low) * 108);
      canvas.drawLine({ x1: x - 1, y1: y, x2: x + 1, y2: y });
    }
    this.text(`Elapsed ${clock(seconds * 1000)} · measured dots`, 296, 16);
  },
  openHistoryDelete() {
    const s = this.selectedHistory();
    if (!s || !this.alive || !this.foreground()) return;
    this.historyDeleteTarget = { id: String(s.startedAt), mode: s.mode, finishedAt: s.finishedAt };
    this.historyDeletePartial = false; this.historyDeleteNotice = ''; this.show('historyDelete');
  },
  historyDeleteView() {
    const target = this.historyDeleteTarget;
    if (!target) { this.show('history'); return; }
    this.text(this.historyDeletePartial ? 'REMOVED FROM WATCH' : 'DELETE FROM WATCH?', 54, 24, 0xff887a);
    this.text(date(Number(target.id)), 98, 18);
    this.text(this.historyDeletePartial ? 'Some files could not be removed' : 'Local log + all 13 memo slots', 142, 18);
    this.text('Phone copy is unchanged', 180, 18);
    const state = this.recoveryState;
    if (state && state.running && String(state.owner.startedAt) === target.id) this.text('Its HR recovery will end', 216, 18);
    this.text(this.historyDeleteNotice || '', 252, 16);
    this.button(this.historyDeletePartial ? 'Retry cleanup' : 'Delete from watch', 294, () => this.confirmHistoryDelete(target));
    this.button(this.historyDeletePartial ? 'Back' : 'Keep activity', 362, () => this.show(this.historyDeletePartial ? 'history' : 'historyStats'), true, 140, 200);
  },
  confirmHistoryDelete(target) {
    if (!this.alive || !this.foreground() || this.view !== 'historyDelete' || target !== this.historyDeleteTarget ||
        (this.session && String(this.session.startedAt) === target.id)) return;
    if (!this.historyDeletePartial && (!this.saved || String(this.saved.startedAt) !== target.id ||
        this.saved.mode !== target.mode || this.saved.finishedAt !== target.finishedAt)) return;
    try {
      const result = deleteSaved(target.id, target);
      if (!result.removed) throw Error('Removal failed');
      if (this.recoverySyncId === target.id) this.recoverySyncId = null;
      if (this.recoveryState && String(this.recoveryState.owner.startedAt) === target.id) this.closeRecovery();
      if (this.noteSession && String(this.noteSession.startedAt) === target.id) { this.endNote(); this.noteSession = null; }
      if (this.saved && String(this.saved.startedAt) === target.id) this.saved = null;
      this.historyPage = 0;
      if (!result.complete) {
        this.historyDeletePartial = true; this.historyDeleteNotice = 'Cleanup failed · tap Retry'; this.render(); return;
      }
      this.historyDeleteTarget = null; this.historyNotice = 'Deleted from watch'; this.show('history');
    } catch (_) { this.historyDeleteNotice = 'Delete failed · retry'; this.render(); }
  }
};
