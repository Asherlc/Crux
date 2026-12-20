import { recoverySummary } from '../common/recovery.js';
import { historyMode, zoneLoad, loadTrends, loadDays, trainingSources } from '../common/load.js';
import { compareLoad, loadSeries } from '../common/load-comparison.js';
import { localDay } from '../common/analytics.js';

const C = { ink: '#dce5ef', muted: '#9aaaba', lime: '#b9f36b', cyan: '#72dce8', coral: '#ff887a', card: '#172330', plot: '#101a25', line: '#304253' };
const finite = Number.isFinite;
const number = value => value > 0 && value < 0.1 ? '<0.1' : String(Math.round(value * 10) / 10);
const loadLabel = value => finite(value) ? `${number(value)} AU` : 'Unavailable';
const signed = value => !finite(value) ? 'Unavailable' : value > 0 ? `+${number(value)} bpm` : value < 0 ? `−${number(-value)} bpm` : '0 bpm';
const bpm = value => finite(value) ? `${value} bpm` : 'Unavailable';
function duration(ms) {
  if (!finite(ms) || ms < 0) return 'Unavailable';
  const seconds = Math.round(ms / 100) / 10;
  return `${Math.floor(seconds / 60)}m ${number(seconds % 60)}s`;
}
const text = (value, color = C.ink, style = {}) => Text({ style: { color, fontSize: '13px', lineHeight: '1.6', ...style } }, [String(value)]);
const heading = value => text(value, C.lime, { fontSize: '18px', fontWeight: 'bold', marginBottom: '6px' });
const row = children => View({ style: { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' } }, children);
const panel = children => View({ style: { backgroundColor: C.card, borderRadius: '12px', padding: '14px', margin: '10px 0' } }, children);
const plot = (children, height = '112px') => View({ style: { position: 'relative', height, width: '100%', backgroundColor: C.plot, borderRadius: '10px', margin: '8px 0', overflow: 'hidden' } }, children);
const dot = (x, y, color, size = 5) => View({ style: { position: 'absolute', left: `${x}%`, top: `${y}%`, width: `${size}px`, height: `${size}px`,
  borderRadius: '50%', backgroundColor: color, transform: 'translate(-50%, -50%)' } }, []);
const grid = x => View({ style: { position: 'absolute', left: `${x}%`, top: '10%', width: '1px', height: '80%', backgroundColor: C.line } }, []);

function recoveryView(recovery) {
  const samples = recovery.samples;
  const values = samples.map(sample => sample[1]), min = Math.min(...values), max = Math.max(...values);
  const first = samples[0];
  const children = [heading('Recorded HR recovery'),
    text(recovery.complete ? '2-minute recovery window' : `Recorded ${duration(recovery.elapsedMs)} · partial window`, C.cyan),
    text(`${min === max ? min : `${min}–${max}`} bpm · ${samples.length} ${samples.length === 1 ? 'sample' : 'samples'}`, C.muted)];
  if (recovery.baseline === null) children.push(text('Baseline unavailable · no reading within 5 s of the start.', C.muted));
  else children.push(text(`Baseline · ${bpm(recovery.baseline)} · ${first[0] < 0 ? `${-first[0] / 1000} s before start (left edge)` : first[0] > 0 ? `${first[0] / 1000} s after start` : 'at recovery start'}`, C.muted));
  children.push(plot([grid(6), grid(50), grid(94), ...samples.map(sample =>
    dot(6 + Math.max(0, sample[0]) / 120000 * 88, max === min ? 50 : 88 - (sample[1] - min) / (max - min) * 76, sample[0] <= 0 ? C.cyan : C.lime))]),
    row([text('0 s', C.muted), text('60 s', C.muted), text('120 s', C.muted)]),
    row([['60 s', recovery.oneMinute, recovery.drop60], ['120 s', recovery.twoMinute, recovery.drop120]].map(([label, value, drop]) =>
      View({ style: { flex: 1, minWidth: '110px', marginTop: '8px' } }, [text(label, C.cyan), text(bpm(value), C.ink, { fontSize: value === null ? '16px' : '22px' }), text(`Drop · ${signed(drop)}`, C.muted)]))),
    text(`Latest recorded · ${bpm(recovery.latest)}`, C.muted, { marginTop: '8px' }),
    text('Dots are actual readings on recovery wall time. Gaps stay empty. Minute readings use the closest sample within 5 s. No interpolation.', C.muted, { fontSize: '12px', marginTop: '6px' }));
  if (recovery.baseline === null || recovery.oneMinute === null || recovery.twoMinute === null) children.push(text('Partial signal · some minute readings or the baseline are unavailable.', C.coral));
  children.push(text('A positive drop is an HR decrease. A negative drop is an HR rise.', C.muted, { fontSize: '12px' }));
  return View({}, children);
}

function savedRecovery(session, now) {
  const record = session && session.recovery;
  if (!record) return null;
  if (finite(session.startedAt) && finite(session.finishedAt)
      && (record.startedAt < session.startedAt || record.startedAt > session.finishedAt)) return null;
  return recoverySummary(record, now);
}

export function sessionPerformance(session, history) {
  const load = zoneLoad(session);
  const now = Date.now();
  const recovery = savedRecovery(session, now);
  const hasRecovery = recovery && recovery.samples.length > 0;
  const duplicate = session && Array.isArray(history) && history.length > 1 && trainingSources(history, now, session.mode).duplicates.includes(session);
  if (load === null && !hasRecovery && !duplicate) return null;
  const children = [];
  if (duplicate) children.push(text(`Another ${historyMode(session.mode)} session overlaps. This activity is left out of zone load totals.`, C.coral));
  if (load !== null) {
    children.push(heading('Zone load estimate'), text(loadLabel(load), C.lime, { fontSize: '25px', fontWeight: 'bold' }));
    if (session.hrZoneSource === 'device') children.push(text('Zone thresholds · watch profile', C.muted));
    if (session.hrZoneSource === 'manual') children.push(text(`Zone thresholds · manual max ${session.hrZones.range[5]} bpm`, C.muted));
    if (finite(session.hrCoverageMs) && session.hrCoverageMs >= 0) children.push(text(`Recorded HR coverage · ${duration(session.hrCoverageMs)} · includes time below zone 1`, C.muted));
    else children.push(text('Total HR coverage unavailable. Zone load uses recorded zone time only.', C.muted));
    children.push(text('Recorded zone minutes × weights 1–5, in arbitrary units (AU). Time below zone 1 contributes zero.', C.muted, { fontSize: '12px' }));
    if (Array.isArray(history)) {
      const comparison = compareLoad(session, history);
      if (comparison) {
        if (comparison.band) children.push(text(`Load context · ${comparison.band} relative to earlier ${historyMode(session.mode)} sessions`, C.cyan),
          text(`${comparison.count} prior measured ${historyMode(session.mode)} sessions · 42 calendar days · quartiles ${number(comparison.low)}–${number(comparison.high)} AU`, C.muted));
        else children.push(text(`Load context needs 6 earlier ${historyMode(session.mode)} sessions with HR load in 42 days · ${comparison.count} available`, C.muted));
      }
    }
    const days = loadDays(session);
    if (days.length && finite(session.startedAt) && finite(session.finishedAt) && localDay(session.startedAt) !== localDay(session.finishedAt)) {
      children.push(text(`Measured load by day · ${days.length > 7 ? 'latest 7 of ' : ''}${days.length} ${days.length === 1 ? 'day' : 'days'}`, C.cyan));
      days.slice(-7).forEach(day => children.push(text(`${day.date} · ${loadLabel(day.load)} · HR coverage ${duration(day.coverageMs)}`, C.muted)));
      if (days.some(day => day.fallback)) children.push(text('Daily split unavailable · older or incomplete breakdown uses the session start date.', C.muted));
    }

  }
  if (hasRecovery) children.push(recoveryView(recovery));
  children.push(text('Crux estimates use recorded observations. Manual session effort and Zepp device metrics are separate measures.', C.muted, { fontSize: '12px', marginTop: '8px' }));
  return panel(children);
}

function periodView(title, period) {
  return View({ style: { flex: 1, minWidth: '120px', padding: '10px', backgroundColor: C.plot, borderRadius: '8px', margin: '4px 0' } }, [
    text(title, C.cyan, { fontWeight: 'bold' }), text(loadLabel(period.load), C.lime, { fontSize: '21px' }),
    text(`${period.sessions} ${period.sessions === 1 ? 'session' : 'sessions'} · ${period.measured} measured`, C.muted),
    text(`Daily average · ${loadLabel(period.average)}`, C.muted),
  ]);
}
function dailyView(days) {
  const maximum = Math.max(1, ...days.map(day => day.load === null ? 0 : day.load));
  const width = 88 / days.length;
  const marks = [View({ style: { position: 'absolute', left: `${6 + width * (days.length - 7)}%`, top: '8%', width: `${width * 7}%`, height: '82%', backgroundColor: '#1d323d' } }, [])];
  days.forEach((day, index) => {
    const measured = day.load !== null, zero = measured && day.load === 0;
    const height = measured && !zero ? day.load / maximum * 70 : 0;
    marks.push(View({ style: { position: 'absolute', left: `${6 + index * width + width * 0.16}%`,
      top: `${measured && !zero ? 86 - height : 84}%`, width: `${width * 0.68}%`,
      height: measured && !zero ? `${height}%` : day.sessions ? zero ? '3px' : '7px' : '1px',
      backgroundColor: measured ? zero ? C.cyan : C.lime : day.sessions ? C.plot : C.line,
      ...(day.sessions > day.measured ? { border: `1px solid ${C.coral}` } : {}),
    } }, []));
  });
  const activeDays = days.filter(day => day.sessions > 0);
  return View({ style: { marginTop: '14px' } }, [heading('Daily recorded zone load'), plot(marks),
    row([text(days[0].date, C.muted), text(days[days.length - 1].date, C.muted)]),
    text('Bars · observed load. Cyan dot · measured zero. Coral outline · missing HR load. Faint tick · no session. Shaded days · latest week.', C.muted, { fontSize: '12px' }),
    ...activeDays.map(day => View({ style: { marginTop: '8px' } }, [text(`${day.date} · ${loadLabel(day.load)}`),
      text(`${day.sessions} ${day.sessions === 1 ? 'session' : 'sessions'} · ${day.measured} measured${day.measured < day.sessions ? ' · partial coverage' : ''}`, day.measured < day.sessions ? C.coral : C.muted)])),
  ]);
}
function comparisonView(series) {
  if (!series.some(point => finite(point.recent) || finite(point.base))) return null;
  const max = Math.max(1, ...series.flatMap(point => [point.recent, point.base]).filter(finite));
  const marks = [];
  series.forEach((point, index) => {
    const x = 6 + index / Math.max(1, series.length - 1) * 88;
    marks.push(grid(x));
    if (finite(point.recent)) marks.push(dot(x - 0.7, 88 - point.recent / max * 76, C.lime, 6));
    if (finite(point.base)) marks.push(dot(x + 0.7, 88 - point.base / max * 76, C.cyan, 4));
  });
  const average = value => finite(value) ? number(value) : '—';
  return View({ style: { marginTop: '14px' } }, [heading('Rolling load averages'),
    text('Lime · rolling 7 days / cyan · rolling 42 days', C.muted),
    text(`0–${number(max)} AU/day · weekly end dates`, C.muted), plot(marks, '100px'),
    ...series.map(point => text(`${point.date} · 7d ${average(point.recent)} / 42d ${average(point.base)}`, C.muted)),
    text('Dots show recorded daily averages. Missing coverage has no dot. No interpolation.', C.muted, { fontSize: '12px' }),
  ]);
}

function recoveryTrend(history, mode, now, days) {
  const dates = new Set(days.map(day => day.date));
  const records = history.filter(entry => entry && entry.trainingExcluded !== true && entry.session && entry.session.phase === 'finished' && (mode === 'all' || entry.session.mode === mode)
      && finite(entry.session.startedAt) && entry.session.startedAt <= now && finite(entry.session.finishedAt)
      && entry.session.finishedAt >= entry.session.startedAt && entry.session.finishedAt <= now && dates.has(localDay(entry.session.startedAt)))
    .map(entry => ({ session: entry.session, recovery: savedRecovery(entry.session, now) }))
    .filter(entry => entry.recovery && (entry.recovery.drop60 !== null || entry.recovery.drop120 !== null))
    .sort((a, b) => b.session.startedAt - a.session.startedAt);
  const children = [heading('Recent recovery drops')];
  if (!records.length) return View({ style: { marginTop: '18px' } }, [...children, text('No measured 60 / 120 s recovery drops in this window.', C.muted)]);
  const recent = records.slice(0, 12).reverse();
  const values = recent.flatMap(entry => [entry.recovery.drop60, entry.recovery.drop120]).filter(value => value !== null);
  const min = Math.min(0, ...values), max = Math.max(0, ...values);
  const y = value => max === min ? 50 : 88 - (value - min) / (max - min) * 76;
  const marks = [View({ style: { position: 'absolute', left: '6%', top: `${y(0)}%`, width: '88%', height: '1px', backgroundColor: C.line } }, [])];
  recent.forEach((entry, index) => {
    const x = recent.length === 1 ? 50 : 6 + index / (recent.length - 1) * 88;
    if (entry.recovery.drop60 !== null) marks.push(dot(x, y(entry.recovery.drop60), C.lime, 6));
    if (entry.recovery.drop120 !== null) marks.push(dot(x, y(entry.recovery.drop120), C.cyan, 3));
  });
  children.push(text(`Latest ${recent.length} of ${records.length} measured ${records.length === 1 ? 'session' : 'sessions'} · signed BPM drop`, C.muted),
    text(`${min} to ${max} bpm · lime 60 s / cyan 120 s`, C.muted), plot(marks, '100px'),
    text('Each position is a measured session, oldest to newest. Spacing is by session order. Positive means HR decreased. Negative means HR rose. Gaps have no dot.', C.muted, { fontSize: '12px' }));
  recent.forEach(entry => children.push(View({ style: { marginTop: '8px' } }, [
    text(`${localDay(entry.session.startedAt)} · ${historyMode(entry.session.mode)}`),
    text(`60 s · ${signed(entry.recovery.drop60)} / 120 s · ${signed(entry.recovery.drop120)}`, C.muted),
  ])));
  return View({ style: { marginTop: '18px' } }, children);
}

function weeklyTarget(trend) {
  const { days, firstMeasurement, base, current } = trend;
  if (!firstMeasurement || firstMeasurement > days[0].date || base.sessions !== base.measured || !finite(current.load)) return null;
  const totals = [];
  for (let start = 0; start < 35; start += 7) {
    const week = days.slice(start, start + 7);
    if (!week.some(day => day.measured > 0)) return null;
    totals.push(week.reduce((sum, day) => sum + (day.load ?? 0), 0));
  }
  totals.sort((a, b) => a - b);
  const target = totals[2], gap = current.load - target;
  let projected = current.load, count = 0;
  while (projected > target && count < 7) projected -= days[35 + count++].load ?? 0;
  return View({ style: { marginTop: '14px' } }, [
    heading('Weekly reference target · ' + loadLabel(target)),
    text('Median of the previous five weeks · range ' + loadLabel(totals[0]) + ' – ' + loadLabel(totals[4]), C.muted),
    text(gap ? loadLabel(Math.abs(gap)) + (gap > 0 ? ' above target' : ' below target') : 'At target', C.cyan),
    ...(count ? [text('Without new training, the seven-day total falls to target or lower in ' + count + (count === 1 ? ' day.' : ' days.'))] : []),
    text('Recorded load only. This cannot predict physical recovery.', C.muted)
  ]);
}

export function trainingView(history, mode = 'all', now = Date.now()) {
  const entries = Array.isArray(history) ? history : [];
  const trend = loadTrends(entries, now, mode);
  const children = [heading(`Recorded training · ${mode === 'all' ? 'All modes' : mode}`),
    text('Zone load is an estimate from recorded Crux sessions only. Manual session effort and Zepp Load / Training Effect are separate measures.', C.muted),
    row([periodView('Latest 7 days', trend.current), periodView('Previous 7 days', trend.previous), periodView('All 42 days', trend.base)])];
  const target = weeklyTarget(trend);
  if (target) children.push(target);
  if (finite(trend.ratio)) children.push(text(`Latest-week / 42-day daily average · ${number(trend.ratio)}×`, C.cyan));
  if (trend.days.some(day => day.sessions > 0)) children.push(dailyView(trend.days));
  else children.push(text('No recorded sessions in this 42-day window.', C.muted, { marginTop: '12px' }));
  const series = comparisonView(loadSeries(entries, now, mode));
  if (series) children.push(series);
  if (trend.duplicates > 0) children.push(text(`${trend.duplicates} overlapping ${trend.duplicates === 1 ? 'duplicate omitted' : 'duplicates omitted'} from zone load`, C.coral));
  children.push(text('Zone load counts same-mode overlapping active time once. Each activity counts on its measured days and once per period.', C.muted, { fontSize: '12px' }));
  children.push(text('Totals include measured portions only. Missing HR coverage stays unavailable. Comparisons need complete known coverage across the history window.', C.muted, { fontSize: '12px', marginTop: '10px' }),
    recoveryTrend(entries, mode, now, trend.days));
  return panel(children);
}
