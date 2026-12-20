import { readHistory, sessionLoad } from '../common/companion.js';
import { analyze, localDay } from '../common/analytics.js';
import { gradeRank } from '../common/grades.js';
import { getTotals } from '../common/session.js';
import { hangProgress } from '../common/hangboard.js';
import { historyMode, zoneLoad } from '../common/load.js';

const text = value => Text({}, [String(value)]);
const button = (label, onClick, selected = false) => Button({ label, onClick, ...(selected ? { color: 'primary' } : {}) });
let current = null;

function key(entry) {
  if (!entry) return '';
  const session = entry.session;
  return JSON.stringify([session.startedAt, session.finishedAt, session.mode, entry.crop?.end, entry.crop?.until]);
}
function date(entry) { return localDay(entry.session.startedAt); }
function time(entry) { return new Date(entry.session.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
function title(entry) { return entry.title || entry.session.title || historyMode(entry.session.mode); }
function duration(value) {
  if (!Number.isFinite(value) || value < 0) return null;
  const totalSeconds = Math.round(value / 1000), minutes = Math.floor(totalSeconds / 60), seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}
function metricValue(label, entry, totals, hang) {
  const session = entry.session;
  const measured = (value, unit, shown = value) => Number.isFinite(value) ? { value, unit,
    shown: `${shown}${unit && unit !== 'time' && unit !== 'count' ? ` ${unit}` : ''}` } : null;
  if (label === 'Active') return measured(totals.totalDuration, 'time', duration(totals.totalDuration));
  if (label === 'Climb / hold') return measured(session.mode === 'Hangboard' ? hang?.hangMs : totals.climb, 'time', duration(session.mode === 'Hangboard' ? hang?.hangMs : totals.climb));
  if (label === 'Rest') {
    if (session.imported || (session.mode === 'Hangboard' && !hang)) return null;
    const value = session.mode === 'Hangboard' ? Math.max(0, hang.elapsedMs - hang.hangMs - 5000) : totals.rest;
    return measured(value, 'time', duration(value));
  }
  if (label === 'Attempts') return session.mode === 'Hangboard' ? (hang ? { value: hang.done, unit: 'count', shown: `${hang.done} / ${hang.goal} holds` } : null) : measured(session.attempts.length, 'count');
  if (label === 'Sends') return session.mode === 'Hangboard' ? null : measured(totals.sends, 'count');
  if (label === 'Routes') return session.mode === 'Hangboard' ? null : measured(totals.routes, 'count');
  if (label === 'Pitches') return session.mode !== 'Outdoor' ? null : measured(totals.pitches, 'count');
  if (label === 'Falls') return session.mode === 'Hangboard' || !session.attempts.length || !session.attempts.every(attempt => Object.prototype.hasOwnProperty.call(attempt, 'falls')) ? null : measured(totals.falls, 'count');
  if (label === 'Ascent') {
    if (!totals.ascentCount) return null;
    const partial = totals.ascentCount < session.attempts.length;
    return { ...measured(totals.ascentM, 'm', `${partial ? '≥ ' : ''}${Math.floor(totals.ascentM)}`), comparable: !partial };
  }
  if (label === 'Average HR') return measured(totals.heartRateAvg, 'bpm', Math.round(totals.heartRateAvg));
  if (label === 'Max HR') return measured(totals.heartRateMax, 'bpm', Math.round(totals.heartRateMax));
  if (label === 'Calories') return measured(session.calorieDelta, 'kcal', Math.round(session.calorieDelta));
  if (label === 'Zone load') { const value = zoneLoad(session); return measured(value, 'AU', Number.isFinite(value) ? value.toFixed(1) : null); }
  if (label === 'Effort load') { const value = sessionLoad(entry); return measured(value, 'AU', Number.isFinite(value) ? value.toFixed(1) : null); }
  return null;
}
function gradeRows(entry) {
  const session = entry.session;
  const totals = getTotals(session, session.finishedAt);
  const systems = [...new Set([session.system, ...session.attempts.map(attempt => attempt.system)].filter(Boolean))].sort();
  const distribution = analyze([entry]).pyramids;
  return { hardest: systems.map(system => [system, totals.hardest[system] || null]), distribution };
}
function signedDelta(a, b) {
  if (!a || !b || a.comparable === false || b.comparable === false || a.unit !== b.unit) return 'Unavailable';
  const difference = Math.round((a.value - b.value) / (a.unit === 'time' ? 1000 : 1) * 10) / 10;
  const unit = a.unit === 'time' ? ' s' : a.unit === 'count' ? '' : ` ${a.unit}`;
  return `${difference > 0 ? '+' : ''}${difference}${unit}`;
}

export function compareView(storage, entry, history, refresh = () => {}) {
  if (!entry || !entry.session || entry.session.phase !== 'finished') { current = null; return null; }
  const session = entry.session, selectedKey = key(entry);
  if (!current || current.storage !== storage || current.key !== selectedKey) {
    current = { storage, key: selectedKey, startedAt: session.startedAt, finishedAt: session.finishedAt,
      open: false, filter: 'same', page: 0, referenceKey: '', swapped: false, gradePage: 0, revision: 0 };
  }
  const state = current, revision = ++state.revision;
  const valid = targetKey => {
    try {
      const view = JSON.parse(storage.getItem('crux.view') || '{}');
      if (current !== state || state.revision !== revision || view.selected !== state.startedAt || (view.tab && view.tab !== 'Logbook')) return false;
      const latest = readHistory(storage);
      return latest.some(value => key(value) === state.key) && (!state.referenceKey || latest.some(value => key(value) === state.referenceKey))
        && (!targetKey || latest.some(value => key(value) === targetKey));
    } catch (_) { return false; }
  };
  const act = (action, targetKey = '') => {
    if (!valid(targetKey)) return;
    action(); state.revision++; refresh();
  };
  const children = [button(state.open ? 'Close comparison' : 'Compare activities', () => act(() => { state.open = !state.open; }))];
  if (!state.open) return View({}, children);
  children.unshift(text('Compare activities'));
  const all = Array.isArray(history) ? history.filter(value => value && value.session && value.session.phase === 'finished') : [];
  const reference = all.find(value => key(value) === state.referenceKey) || null;
  if (state.referenceKey && !reference) { state.referenceKey = ''; state.page = 0; state.gradePage = 0; }
  const candidates = all.filter(value => key(value) !== selectedKey && (state.filter === 'all' || historyMode(value.session.mode) === historyMode(session.mode)));
  const pages = Math.max(1, Math.ceil(candidates.length / 5));
  state.page = Math.min(state.page, pages - 1);
  children.push(View({}, [button('Same mode', () => act(() => { state.filter = 'same'; state.page = 0; }), state.filter === 'same'),
    button('All modes', () => act(() => { state.filter = 'all'; state.page = 0; }), state.filter === 'all')]),
    text(`${candidates.length} retained ${candidates.length === 1 ? 'activity' : 'activities'} · page ${state.page + 1} of ${pages}`));
  candidates.slice(state.page * 5, state.page * 5 + 5).forEach(candidate => {
    children.push(button(`${date(candidate)} ${time(candidate)} · ${title(candidate)} · ${historyMode(candidate.session.mode)}`, () => act(() => {
      state.referenceKey = key(candidate); state.swapped = false; state.gradePage = 0;
    }, key(candidate))));
  });
  if (state.page) children.push(button('Previous activities', () => act(() => { state.page--; })));
  if ((state.page + 1) * 5 < candidates.length) children.push(button('Next activities', () => act(() => { state.page++; })));
  if (!reference) {
    children.push(text('Choose a retained activity to compare.'));
    return View({}, children);
  }
  const first = state.swapped ? reference : entry, second = state.swapped ? entry : reference;
  const aTotals = getTotals(first.session, first.session.finishedAt), bTotals = getTotals(second.session, second.session.finishedAt);
  const aHang = first.session.mode === 'Hangboard' ? hangProgress(first.session, first.session.finishedAt) : null;
  const bHang = second.session.mode === 'Hangboard' ? hangProgress(second.session, second.session.finishedAt) : null;
  children.push(text(`First · ${title(first)} · ${date(first)} · ${historyMode(first.session.mode)}`), text(`Second · ${title(second)} · ${date(second)} · ${historyMode(second.session.mode)}`),
    text('Changes are first minus second.'),
    button('Swap reference', () => act(() => { state.swapped = !state.swapped; })), button('Clear reference', () => act(() => { state.referenceKey = ''; state.swapped = false; state.gradePage = 0; })));
  const labels = ['Active', 'Climb / hold', 'Rest', 'Attempts', 'Sends', 'Routes', 'Pitches', 'Falls', 'Ascent', 'Average HR', 'Max HR', 'Calories', 'Zone load', 'Effort load'];
  labels.forEach(label => {
    if (label === 'Rest' && (first.session.imported || second.session.imported)) return;
    const left = metricValue(label, first, aTotals, aHang), right = metricValue(label, second, bTotals, bHang);
    if (left === null && right === null) return;
    children.push(text(`${label} · ${left?.shown ?? 'Unavailable'} / ${right?.shown ?? 'Unavailable'} · Δ ${signedDelta(left, right)}`));
  });
  const climbingModes = ['Indoor', 'Outdoor', 'Boulder'];
  if (climbingModes.includes(first.session.mode) && climbingModes.includes(second.session.mode)) {
    const gradesA = gradeRows(first), gradesB = gradeRows(second);
    const systems = [...new Set([...gradesA.hardest.map(item => item[0]), ...gradesB.hardest.map(item => item[0])])].sort();
    systems.forEach(system => {
      const left = gradesA.hardest.find(item => item[0] === system)?.[1] || 'Unavailable';
      const right = gradesB.hardest.find(item => item[0] === system)?.[1] || 'Unavailable';
      const rankA = gradeRank(system, left), rankB = gradeRank(system, right);
      const delta = rankA < 0 || rankB < 0 ? 'Unavailable' : rankA === rankB ? 'Same grade' : rankA > rankB ? 'Harder first' : 'Harder second';
      children.push(text(`Hardest sent · ${system} · ${left} / ${right} · ${delta}`));
    });
    children.push(text('Grade distribution · first / second sends'));
    const distSystems = [...new Set([...Object.keys(gradesA.distribution), ...Object.keys(gradesB.distribution)])].sort();
    const distributions = [];
    for (const system of distSystems) {
      const byGrade = (distribution, grade) => (distribution[system] || []).find(value => value.grade === grade)?.count || 0;
      const grades = [...new Set([...(gradesA.distribution[system] || []).map(item => item.grade), ...(gradesB.distribution[system] || []).map(item => item.grade)])]
        .sort((a, b) => gradeRank(system, a) - gradeRank(system, b));
      grades.forEach(grade => distributions.push(`${system} ${grade} sends · ${byGrade(gradesA.distribution, grade)} / ${byGrade(gradesB.distribution, grade)}`));
    }
    const gradePages = Math.max(1, Math.ceil(distributions.length / 8));
    state.gradePage = Math.min(state.gradePage, gradePages - 1);
    children.push(text(`Grade page ${state.gradePage + 1} of ${gradePages}`), ...distributions.slice(state.gradePage * 8, state.gradePage * 8 + 8).map(text));
    if (state.gradePage) children.push(button('Previous grades', () => act(() => { state.gradePage--; })));
    if ((state.gradePage + 1) * 8 < distributions.length) children.push(button('More grades', () => act(() => { state.gradePage++; })));
  }
  return View({}, children);
}
