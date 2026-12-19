import { hangIntervals } from '../common/hangboard.js';
import { locatedPauses } from '../common/navigation.js';
import { recordedLaps } from '../common/session.js';
import { motionValues } from '../common/mountain.js';

const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6', overflowWrap: 'anywhere' } }, [String(value)]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const duration = ms => {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};
const bpm = value => Number.isFinite(value) && value >= 1 && value <= 254 ? Math.round(value) : null;
let current = null;

export function motionSummary(motion) {
  const values = motionValues(motion);
  const fixed = (value, digits) => {
    const rounded = value.toFixed(digits);
    return Number(rounded) === 0 && value !== 0 ? `${value < 0 ? '>−' : '<'}${10 ** -digits}` : rounded;
  };
  const pace = value => {
    const seconds = Math.round(value);
    return value > 0 && seconds === 0 ? '<0:01' : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  };
  return [
    [['speed', 'Speed', 'km/h', 1], ['pace', 'Pace', '/km', null]],
    [['cadence', 'Cadence', 'steps/min', 0], ['stride', 'Step length', 'm/step', 2]],
    [['vertical', 'Vertical', 'm/h', 0], ['maxSpeed', 'Max speed', 'km/h', 1]],
  ].map(pair => pair.filter(([key]) => Number.isFinite(values?.[key])).map(([key, label, unit, digits]) =>
    `${label} ${digits === null ? pace(values[key]) : fixed(values[key], digits)} ${unit}`).join(' · ')).filter(Boolean).map(text);
}

function laps(session) {
  const start = session.startedAt, end = session.finishedAt;
  const pauses = Array.isArray(session.pauses) ? session.pauses : [];
  const pausedMs = session.pausedMs ?? 0;
  const located = Number.isFinite(pausedMs) && pausedMs >= 0 && pausedMs <= end - start &&
    !(pausedMs === 0 && pauses.length > 0) && locatedPauses(session);
  const paused = located ? pausedMs : 0;
  const measured = session.mode === 'Hangboard' ? [] : (Array.isArray(session.attempts) ? session.attempts : []).filter(a => Number.isFinite(a?.ascentM));
  const fallback = () => [{ label: 'Session', from: start, to: end,
    active: Math.max(0, end - start - (Number.isFinite(pausedMs) && pausedMs >= 0 && pausedMs <= end - start ? pausedMs : 0)), unknown: true,
    avg: bpm(session.hrCount > 0 ? session.hrSum / session.hrCount : null), max: bpm(session.hrMax), gain: measured.length ? Math.round(measured.reduce((sum, a) => sum + a.ascentM, 0)) : null }];
  if (!located) return fallback();
  const overlap = (from, to) => pauses.reduce((sum, p) => sum + Math.max(0, Math.min(to, p[1]) - Math.max(from, p[0])), 0);
  const samples = (Array.isArray(session.trace) ? session.trace : []).filter(row => Array.isArray(row) && Number.isFinite(row[0]) && bpm(row[1]) !== null)
    .map(row => [start + row[0] * 1000, row[1]])
    .filter(row => !pauses.some(p => row[0] >= p[0] && row[0] < p[1]));
  const rows = [];
  const add = (from, to, label, activeLap = false, attempt = null, partial = false, travel = null) => {
    if (to <= from) return;
    if (travel) {
      rows.push({ from, to, label, activeLap: true, active: travel.duration, travel,
        detail: travel.trigger === 'distance' ? 'Auto distance' : travel.manual ? 'Manual mark' : 'Interval end',
        avg: bpm(travel.avgHeartRate), max: bpm(travel.maxHeartRate), gain: null });
      return;
    }
    const hr = samples.filter(row => row[0] >= from && (row[0] < to || (to === end && row[0] === to))).map(row => row[1]);
    rows.push({ from, to, label, activeLap, partial, active: to - from - overlap(from, to),
      detail: attempt ? [attempt.discipline, attempt.grade, attempt.style].filter(v => typeof v === 'string' && v).join(' · ') : '',
      avg: bpm(attempt?.avgHeartRate ?? (attempt?.hrCount > 0 ? attempt.hrSum / attempt.hrCount : hr.length ? hr.reduce((a, b) => a + b, 0) / hr.length : null)),
      max: bpm(attempt?.maxHeartRate ?? attempt?.hrMax ?? (hr.length ? hr.reduce((a, b) => Math.max(a, b), 0) : null)),
      gain: session.mode !== 'Hangboard' && Number.isFinite(attempt?.ascentM) ? attempt.ascentM : null });
  };
  if (session.mode === 'Hangboard') {
    let holds;
    try { holds = hangIntervals(session.plan); } catch (_) { return fallback(); }
    const wallTime = (ms, endBoundary) => {
      let elapsedPause = 0;
      for (const p of pauses) {
        const at = p[0] - start - elapsedPause;
        if (ms < at || (endBoundary && ms === at)) break;
        elapsedPause += p[1] - p[0];
      }
      return Math.min(end, start + ms + elapsedPause);
    };
    const activeEnd = end - start - paused;
    let cursor = start;
    holds.forEach((hold, i) => {
      if (hold.startMs >= activeEnd) return;
      const from = wallTime(hold.startMs, false), to = wallTime(hold.endMs, true);
      add(cursor, from, i === 0 ? 'Ready' : 'Rest');
      add(from, to, `Hang ${i + 1} · ${hold.target.name} · round ${hold.round} · step ${hold.step} · rep ${hold.rep}`, true, null, activeEnd < hold.endMs);
      cursor = to;
    });
    add(cursor, end, activeEnd <= holds[0].startMs ? 'Ready' : activeEnd < holds[holds.length - 1].endMs ? 'Rest' : 'Complete');
    return rows;
  }
  const recorded = recordedLaps(session);
  if (!recorded || !recorded.length || recorded.some(lap => lap.travel &&
      Math.abs(lap.travel.duration - (lap.to - lap.from - overlap(lap.from, lap.to))) >= 1)) return fallback();
  let cursor = start;
  const counts = { approach: 0, descent: 0 };
  recorded.forEach(lap => {
    add(cursor, lap.from, session.imported ? 'Unclassified time' : 'Recovery or other time');
    if (lap.travel) {
      const phase = lap.travel.phase;
      const name = phase === 'approach' ? 'Approach' : 'Descent';
      add(lap.from, lap.to, `${name} ${++counts[phase]}`, true, null, false, lap.travel);
    } else {
      const a = lap.attempt;
      const pitches = Number.isInteger(a.pitchCount) && a.pitchCount > 1 ? ` · ${a.pitchCount} pitches` : '';
      add(lap.from, lap.to, `Climb ${lap.index + 1}${pitches}`, true, a, false);
    }
    cursor = lap.to;
  });
  add(cursor, end, session.imported ? 'Unclassified time' : 'Recovery or other time');
  let gain = 0, rounded = 0;
  for (const row of rows) {
    if (row.gain === null) continue;
    gain += row.gain;
    const next = Math.round(gain);
    row.gain = next - rounded; rounded = next;
  }
  return rows;
}

export function lapsView(storage, entry, refresh = () => {}) {
  const s = entry?.session;
  if (!s || !Number.isFinite(s.startedAt) || !Number.isFinite(s.finishedAt) || s.finishedAt <= s.startedAt) {
    current = null; return null;
  }
  if (!current || current.storage !== storage || current.start !== s.startedAt || current.end !== s.finishedAt) {
    current = { storage, start: s.startedAt, end: s.finishedAt, open: false, active: false, page: 0, revision: 0 };
  }
  const state = current, revision = ++state.revision;
  const act = action => {
    try {
      const view = JSON.parse(storage.getItem('crux.view') || '{}');
      if (current !== state || state.revision !== revision || s.finishedAt !== state.end || (view.tab && view.tab !== 'Logbook') || view.selected !== s.startedAt) return;
      action(); state.revision++; refresh();
    } catch (_) { /* A removed or malformed selection cannot change this view. */ }
  };
  const children = [button(state.open ? 'Hide lap details' : 'Lap details', () => act(() => { state.open = !state.open; }))];
  if (state.open) {
    const all = laps(s), rows = state.active ? all.filter(row => row.activeLap) : all;
    const pages = Math.max(1, Math.ceil(rows.length / 5));
    state.page = Math.min(state.page, pages - 1);
    children.push(text(`Active ${duration(all.reduce((sum, row) => sum + row.active, 0))} · elapsed ${duration(s.finishedAt - s.startedAt)}`),
      button(state.active ? 'Show all intervals' : 'Active only', () => act(() => { state.active = !state.active; state.page = 0; })));
    if (all.some(row => row.unknown)) children.push(text('Lap timing unavailable for this session. Session totals shown.'));
    if (!rows.length) children.push(text('No timed active intervals recorded.'));
    rows.slice(state.page * 5, state.page * 5 + 5).forEach(row => {
      const dated = new Date(row.from).toLocaleDateString() !== new Date(row.to).toLocaleDateString();
      const time = at => dated ? new Date(at).toLocaleString() : new Date(at).toLocaleTimeString();
      children.push(View({ style: { padding: '10px 0', borderBottom: '1px solid #304253' } }, [
        text(row.label + (row.partial ? ' · partial' : '')), ...(row.detail ? [text(row.detail)] : []),
        text(`${time(row.from)} – ${time(row.to)}`), text(`Active ${duration(row.active)} · elapsed ${duration(row.to - row.from)}`),
        ...(row.travel ? [
          text(`HR avg ${row.avg === null ? 'unavailable' : row.avg + ' bpm'} · max ${row.max === null ? 'unavailable' : row.max + ' bpm'}`),
          text(row.travel.distanceM === null ? 'Distance unavailable' : `Distance ${Math.round(row.travel.distanceM)} m`),
          text(row.travel.gainM === null ? 'Gain unavailable' : `Gain ${Math.round(row.travel.gainM)} m`),
          text(row.travel.lossM === null ? 'Loss unavailable' : `Loss ${Math.round(row.travel.lossM)} m`),
          ...(s.mode === 'Outdoor' && s.mountain === true ? motionSummary(row.travel.motion) : []),
        ] : [
          text(`HR ${row.avg === null ? 'unavailable' : `avg ${row.avg} bpm`}${row.max === null ? '' : ` · max ${row.max} bpm`}`),
          text(row.gain === null ? 'Gain unavailable' : `Gain ${Math.round(row.gain)} m`),
        ]),
      ]));
    });
    children.push(text(`Page ${state.page + 1} of ${pages}`));
    if (state.page) children.push(button('Previous laps', () => act(() => { state.page--; })));
    if (state.page + 1 < pages) children.push(button('Next laps', () => act(() => { state.page++; })));
  }
  return View({ style: { padding: '14px', margin: '10px 0', borderRadius: '12px', backgroundColor: '#182330' } }, children);
}
