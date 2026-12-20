import { periodStats, periodSeries } from '../common/periods.js';
import { localDate } from '../common/workouts.js';
import { shiftDay } from '../common/program.js';
import { gradeRank } from '../common/grades.js';
import { styles } from '../common/session.js';

const C = { ink: '#dce5ef', muted: '#9aaaba', lime: '#b9f36b', cyan: '#72dce8', coral: '#ff887a', card: '#172330', plot: '#101a25' };
const text = (value, color = C.ink, style = {}) => Text({ style: { color, fontSize: '13px', lineHeight: '1.6', overflowWrap: 'anywhere', ...style } }, [String(value)]);
const button = (label, onClick, selected = false) => Button({ label, onClick, ...(selected ? { color: 'primary' } : {}) });
const row = children => View({ style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' } }, children);
const panel = children => View({ style: { backgroundColor: C.card, borderRadius: '12px', padding: '12px', margin: '10px 0', minWidth: 0 } }, children);
const number = value => String(Math.round(value * 10) / 10);
function duration(value) {
  const seconds = Math.round(value / 1000), minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m ${seconds % 60}s`;
}
function format(key, value) {
  if (!Number.isFinite(value)) return 'Unavailable';
  if (['activeMs', 'climbMs', 'hangMs'].includes(key)) return duration(value);
  if (key === 'zoneLoad') return value > 0 && value < 0.1 ? '<0.1 AU' : number(value) + ' AU';
  if (key === 'distanceM') return value >= 1000 ? number(value / 1000) + ' km' : number(value) + ' m';
  if (key === 'ascentM') return number(value) + ' m';
  return number(value);
}
function metrics(mode, hasHangboard) {
  const result = [['sessions', 'Sessions'], ['days', 'Active days'], ['activeMs', 'Activity time']];
  if (mode !== 'Hangboard') {
    result.push(['climbMs', 'Climbing time'], ['attempts', 'Climb entries'], ['sends', 'Sends']);
    if (mode === 'all') result.push(['indoorAttempts', 'Indoor / Boulder attempts']);
    if (mode === 'all' || mode === 'Outdoor') result.push(['outdoorPitches', 'Outdoor pitches']);
  }
  if ((mode === 'all' || mode === 'Hangboard') && hasHangboard) result.push(['holds', 'Timed holds'], ['hangMs', 'Hold time']);
  result.push(['zoneLoad', 'Zone load estimate']);
  if (mode !== 'Hangboard') result.push(['distanceM', 'Recorded distance']);
  return result;
}
function measured(stats, key) {
  if (key === 'ascentM' && !stats.ascentCount) return null;
  if (['holds', 'hangMs'].includes(key) && !stats.hangSessions) return null;
  return stats[key];
}
function covered(stats, key) {
  if (key === 'ascentM') return stats.ascentCount === stats.attempts;
  if (key === 'zoneLoad') return stats.zoneSessions === stats.zoneEligible;
  if (key === 'distanceM') return stats.gpsSessions === stats.sessions;
  return true;
}
function change(a, b, key) {
  const first = measured(a, key), second = measured(b, key);
  if (!Number.isFinite(first) || !Number.isFinite(second)) return 'Unavailable';
  if (!covered(a, key) || !covered(b, key)) return 'Unavailable · partial coverage';
  const delta = second - first;
  return (delta > 0 ? '+' : delta < 0 ? '−' : '') + format(key, Math.abs(delta));
}
function partial(stats, unit) {
  if (unit === 'week') return stats.to !== shiftDay(stats.from, 6);
  const next = shiftDay(stats.to, 1);
  return unit === 'month' ? next.slice(8) !== '01' : next.slice(5) !== '01-01';
}
function viewMatches(storage, mode) {
  try {
    const view = JSON.parse(storage.getItem('crux.view') || '{}');
    return view.tab === 'Trends' && view.periods === true && (view.mode || 'all') === mode;
  } catch (_) { return false; }
}
const dateError = 'Use ordered YYYY-MM-DD dates through today';
const rate = (sends, attempts) => attempts > 0 ? number(sends / attempts * 100) + '%' : 'Unavailable';
function rateChange(a, b) {
  if (!a.attempts || !b.attempts) return 'Unavailable';
  const delta = (b.sends / b.attempts - a.sends / a.attempts) * 100;
  return (delta > 0 ? '+' : '') + number(delta) + ' percentage points';
}
let current = null;

export function periodsView(storage, history, mode = 'all', refresh = () => {}) {
  if (!Array.isArray(history) || !viewMatches(storage, mode)) { current = null; return null; }
  if (!current || current.storage !== storage || current.mode !== mode) {
    const today = localDate();
    current = { storage, mode, unit: 'week', end: today, endDraft: today, metric: 'sessions', a: 6, b: 7, pick: 'A',
      custom: false, applied: false, aFrom: '', aTo: '', bFrom: '', bTo: '',
      draftAFrom: '', draftATo: '', draftBFrom: '', draftBTo: '', matrix: false, scale: '', trendScale: '', gradePage: 0, endError: '', rangeError: '', revision: 0 };
  }
  const state = current, revision = ++state.revision, now = Date.now();
  const valid = () => current === state && state.revision === revision && viewMatches(storage, mode);
  const act = callback => {
    if (!valid()) return;
    state.revision++;
    callback();
    refresh();
  };
  // Native inputs retain their own displayed value. Drafts never compute history.
  const edit = (key, value) => { if (valid()) state[key] = String(value); };
  const dates = (key, callback) => {
    try { callback(); state[key] = ''; } catch (_) { state[key] = dateError; }
  };
  let series = null;
  try { series = periodSeries(history, mode, state.unit, state.end, now); }
  catch (_) { state.endError = dateError; }
  const hasHangboard = history.some(entry => entry.session.mode === 'Hangboard');
  const choices = metrics(mode, hasHangboard);
  const trendScales = mode === 'Hangboard' || !series ? [] : [...new Set(series.flatMap(stats =>
    Object.keys(stats.hardest).filter(scale => gradeRank(scale, stats.hardest[scale]) >= 0)))];
  const chartChoices = [...choices, ...(trendScales.length ? [['hardest', 'Hardest sent']] : [])];
  if (!chartChoices.some(item => item[0] === state.metric)) state.metric = 'sessions';
  if (!trendScales.includes(state.trendScale)) state.trendScale = trendScales[0] || '';
  const metric = chartChoices.find(item => item[0] === state.metric);
  const hardest = state.metric === 'hardest';
  const selectEnd = end => {
    periodSeries(history, mode, state.unit, end, Date.now());
    state.end = end; state.endDraft = end; state.applied = false; state.a = 6; state.b = 7; state.gradePage = 0;
  };
  const children = [text('Activity periods', C.lime, { fontSize: '19px', fontWeight: 'bold' }), text(mode === 'all' ? 'All modes' : mode, C.cyan),
    text('Saved activities on this phone. These dates are independent of the Trends filter.', C.muted),
    text('Zone load excludes training-excluded recordings and duplicate same-mode overlaps. Each contributing session counts once per period. Volume uses local start dates.', C.muted),
    row([['week', 'Weekly'], ['month', 'Monthly'], ['year', 'Yearly']].map(([unit, label]) => button(label, () => act(() => {
      dates('endError', () => {
        periodSeries(history, mode, unit, state.end, Date.now());
        state.unit = unit; state.a = 6; state.b = 7; state.applied = false; state.gradePage = 0;
      });
    }), state.unit === unit))),
    TextInput({ label: 'Series end · YYYY-MM-DD', value: state.endDraft, onChange: value => edit('endDraft', value) }),
    ...(state.endError ? [text(state.endError, C.coral)] : []),
    row([button('Apply end date', () => act(() => dates('endError', () => selectEnd(state.endDraft)))),
      ...(series ? [button('Earlier periods', () => act(() => dates('endError', () => selectEnd(shiftDay(series[0].from, -1)))))] : []),
      button('Latest periods', () => act(() => dates('endError', () => selectEnd(localDate()))))]),
    row(chartChoices.map(([key, label]) => button(label, () => act(() => { state.metric = key; }), state.metric === key))),
    text(({ week: 'Weekly', month: 'Monthly', year: 'Yearly' })[state.unit] + ' · ' + metric[1], C.cyan, { fontWeight: 'bold' }),
    ...(hardest ? [row(trendScales.map(scale => button('Trend · ' + scale, () => act(() => { state.trendScale = scale; }), state.trendScale === scale))),
      text('Grade bars show order within ' + state.trendScale + ' only', C.muted)] : []),
    row([button('Pick A', () => act(() => { state.pick = 'A'; }), state.pick === 'A'), button('Pick B', () => act(() => { state.pick = 'B'; }), state.pick === 'B')]),
    text('Choosing ' + state.pick + ' · tap a dated row' + (state.applied ? ' to replace custom ranges' : ''), C.muted)];
  if (!series) return panel(children);
  const barValue = stats => {
    if (!hardest) return measured(stats, metric[0]);
    const rank = gradeRank(state.trendScale, stats.hardest[state.trendScale]);
    return rank < 0 ? null : rank + 1;
  };
  const maximum = Math.max(1, ...series.map(stats => barValue(stats) || 0));
  series.forEach((stats, index) => {
    const hasActivities = stats.sessions > 0 || (metric[0] === 'zoneLoad' && stats.zoneEligible > 0);
    const value = barValue(stats);
    const grade = stats.hardest[state.trendScale];
    const valueLabel = hardest ? value === null ? 'No graded sends' : (state.trendScale === 'V' ? grade : state.trendScale + ' ' + grade)
      : !hasActivities ? 'No activities' : format(metric[0], value);
    const selected = state.applied ? '' : (state.a === index ? 'A' : '') + (state.b === index ? 'B' : '');
    const date = stats.from + '–' + (stats.to.slice(0, 4) === stats.from.slice(0, 4) ? stats.to.slice(5) : stats.to);
    const coverage = metric[0] === 'zoneLoad' ? `${stats.zoneSessions}/${stats.zoneEligible}` : metric[0] === 'distanceM' ? `${stats.gpsSessions}/${stats.sessions}` : '';
    children.push(View({ style: { margin: '4px 0', minWidth: 0 } }, [
      row([View({ style: { flex: 1, minWidth: '160px' } }, [button((selected ? selected + ' ' : '') + date, () => act(() => {
        state[state.pick === 'A' ? 'a' : 'b'] = index; state.applied = false; state.gradePage = 0;
      }), Boolean(selected))]), text(valueLabel + (coverage ? ' · ' + coverage : ''))]),
      View({ style: { height: '4px', width: '100%', backgroundColor: C.plot, marginTop: '2px' } }, Number.isFinite(value) && hasActivities ? [
        View({ style: { height: '4px', width: `${value / maximum * 100}%`, backgroundColor: C.lime } }, [])] : [])]));
  });
  const last = series[7];
  if (partial(last, state.unit)) children.push(text(`Partial period · ${last.from} – ${last.to}`, C.cyan));
  if (metric[0] === 'zoneLoad') children.push(text('Zone coverage · measured / eligible sessions. Missing measurements stay unavailable.', C.muted));
  if (metric[0] === 'distanceM') children.push(text('Row coverage · measured sessions / saved sessions. Missing measurements stay unavailable.', C.muted));
  let a, b;
  try {
    a = state.applied ? periodStats(history, mode, state.aFrom, state.aTo, now) : series[state.a];
    b = state.applied ? periodStats(history, mode, state.bFrom, state.bTo, now) : series[state.b];
  } catch (_) { state.custom = true; state.rangeError = dateError; }
  children.push(button(state.custom ? 'Hide custom ranges' : 'Custom ranges', () => act(() => {
    state.custom = !state.custom;
    if (state.custom && !state.draftAFrom) {
      state.draftAFrom = series[state.a].from; state.draftATo = series[state.a].to;
      state.draftBFrom = series[state.b].from; state.draftBTo = series[state.b].to;
    }
  })));
  if (state.custom) {
    children.push(text('Inclusive local dates · YYYY-MM-DD', C.muted),
      ...[['draftAFrom', 'A from'], ['draftATo', 'A through'], ['draftBFrom', 'B from'], ['draftBTo', 'B through']].map(([key, label]) =>
        TextInput({ label, value: state[key], onChange: value => edit(key, value) })),
      ...(state.rangeError ? [text(state.rangeError, C.coral)] : []),
      button('Apply ranges', () => act(() => dates('rangeError', () => {
        periodStats(history, mode, state.draftAFrom, state.draftATo, Date.now());
        periodStats(history, mode, state.draftBFrom, state.draftBTo, Date.now());
        state.aFrom = state.draftAFrom; state.aTo = state.draftATo; state.bFrom = state.draftBFrom; state.bTo = state.draftBTo;
        state.applied = true; state.gradePage = 0;
      }))), button('Use selected periods', () => act(() => { state.applied = false; state.gradePage = 0; })));
  }
  if (!a || !b) return panel(children);
  children.push(panel([text('A / B comparison', C.lime, { fontSize: '17px', fontWeight: 'bold' }),
    text(`A · ${a.from} – ${a.to}`, C.cyan), text(`B · ${b.from} – ${b.to}`, C.cyan), text('Changes are B minus A', C.muted),
    ...[...choices, ...(mode === 'Hangboard' ? [] : [['ascentM', 'Reported ascent']])].map(([key, label]) =>
      text(`${label} · A ${format(key, measured(a, key))} / B ${format(key, measured(b, key))} · Δ ${change(a, b, key)}`)),
    ...(mode === 'Hangboard' ? [] : [text(`Send rate · A ${rate(a.sends, a.attempts)} / B ${rate(b.sends, b.attempts)} · Δ ${rateChange(a, b)}`), text(`Ascent samples · A ${a.ascentCount}/${a.attempts} climb entries · B ${b.ascentCount}/${b.attempts} climb entries`, C.muted),
      text(`Recorded distance · A ${a.gpsSessions}/${a.sessions} sessions · B ${b.gpsSessions}/${b.sessions} sessions`, C.muted)]),
    text(`Recorded zone load · A ${a.zoneSessions}/${a.zoneEligible} sessions · B ${b.zoneSessions}/${b.zoneEligible} sessions`, C.muted),
    ...(hasHangboard && (mode === 'all' || mode === 'Hangboard') ? [text(`Timed hold sessions · A ${a.hangSessions}/${a.sessions} · B ${b.hangSessions}/${b.sessions}`, C.muted)] : []),
    text((mode === 'Hangboard' ? 'Zone totals include recorded portions only.' : 'Ascent, distance and zone totals include reported portions only.') + ' Missing measurements stay unavailable.', C.muted)]));
  if (a.zoneSessions || b.zoneSessions) children.push(panel([text('Recorded zone times · A / B', C.cyan),
    ...Array.from({ length: 5 }, (_, i) => text(`Zone ${i + 1} · ${a.zoneSessions ? duration(a.zonesMs[i]) : 'Unavailable'} / ${b.zoneSessions ? duration(b.zonesMs[i]) : 'Unavailable'}`)),
    text('Zone indices can use different watch or manual thresholds. Training-excluded entries are omitted from zone totals.', C.muted)]));
  else children.push(text('No recorded zone times in A or B', C.muted));
  const scales = [...new Set([...a.grades, ...b.grades].map(item => item.system || 'Ungraded').concat(Object.keys(a.hardest), Object.keys(b.hardest)))];
  if (!scales.includes(state.scale)) { state.scale = scales[0] || ''; state.gradePage = 0; }
  if (scales.length) {
    children.push(row(scales.map(scale => button(scale, () => act(() => { state.scale = scale; state.gradePage = 0; }), state.scale === scale))));
    const first = a.hardest[state.scale], second = b.hardest[state.scale];
    const rankA = gradeRank(state.scale, first), rankB = gradeRank(state.scale, second);
    const comparison = rankA < 0 || rankB < 0 ? 'Comparison unavailable' : rankA === rankB ? 'Same grade' : rankB > rankA ? 'Harder in B' : 'Harder in A';
    children.push(text(`Hardest sent · ${state.scale} · A ${first || 'Unavailable'} / B ${second || 'Unavailable'} · ${comparison}`),
      button(state.matrix ? 'Hide grade matrix' : 'Grade and style matrix', () => act(() => { state.matrix = !state.matrix; })));
    if (state.matrix) {
      const rowsA = a.grades.filter(item => (item.system || 'Ungraded') === state.scale);
      const rowsB = b.grades.filter(item => (item.system || 'Ungraded') === state.scale);
      const grades = [...new Set([...rowsA, ...rowsB].map(item => item.grade))].sort((a, b) => {
        const x = gradeRank(state.scale, a), y = gradeRank(state.scale, b);
        return (x < 0 ? Infinity : x) - (y < 0 ? Infinity : y);
      });
      const pages = Math.max(1, Math.ceil(grades.length / 4));
      state.gradePage = Math.min(state.gradePage, pages - 1);
      children.push(text(`Grade page ${state.gradePage + 1} of ${pages}`, C.muted), text('Grouped climbs count once. Style counts use recorded labels.', C.muted));
      grades.slice(state.gradePage * 4, state.gradePage * 4 + 4).forEach(grade => {
        const x = rowsA.find(item => item.grade === grade), y = rowsB.find(item => item.grade === grade);
        const cells = values => row(values.map((value, i) => text(value, C.ink, { flex: i ? 1 : 2, minWidth: '40px' })));
        children.push(panel([text(state.scale === 'V' ? grade || 'Ungraded' : `${state.scale} ${grade || 'Ungraded'}`, C.cyan), text(`Climb entries · A ${x?.attempts || 0} / B ${y?.attempts || 0} · sends ${x?.sends || 0} / ${y?.sends || 0}`),
          text(`Send rate · A ${rate(x?.sends || 0, x?.attempts || 0)} / B ${rate(y?.sends || 0, y?.attempts || 0)}`),
          cells(['Style', 'A', 'B']), ...styles.map(style => cells([style, x?.styles[style] || 0, y?.styles[style] || 0]))]));
      });
      if (state.gradePage) children.push(button('Previous grades', () => act(() => { state.gradePage--; })));
      if (state.gradePage + 1 < pages) children.push(button('More grades', () => act(() => { state.gradePage++; })));
    }
  } else children.push(text(mode === 'Hangboard' ? 'Timed holds have no grade or send matrix' : 'No recorded grades in A or B', C.muted));
  children.push(text('Zone load is a recorded Crux estimate. Manual effort and Zepp load are separate measures.', C.muted));
  return panel(children);
}
