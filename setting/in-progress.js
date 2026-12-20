import { pausedCopy } from '../common/pause-view.js';
import { getTotals, finishAttempt } from '../common/session.js';
import { hasRecorded } from '../common/companion.js';
import { validFix } from '../common/outdoor.js';
import { validZoneStats, zoneLoad } from '../common/load.js';
import { phaseSections } from '../common/analytics.js';
import { locatedPauses } from '../common/navigation.js';
import { trackView } from './track.js';
import { attemptView } from './attempt.js';
const key = 'crux.paused';
const phases = ['approach', 'prep', 'rest', 'climb', 'descent'];
const limit = 256 * 1024;
const record = value => value && typeof value === 'object' && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const stamp = value => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;
const nonnegative = value => Number.isFinite(value) && value >= 0;
const hr = value => Number.isFinite(value) && value >= 1 && value <= 254;
function check(ok, message) {
  if (!ok) throw new Error(message);
}
function snapshot(value) {
  check(record(value) && value.mode === 'Outdoor' && value.phase === 'paused' && value.finishedAt == null, 'Expected a paused Outdoor session');
  check(stamp(value.startedAt) && stamp(value.pausedAt) && value.pausedAt >= value.startedAt &&
    stamp(value.phaseStartedAt) && value.phaseStartedAt >= value.startedAt &&
    value.phaseStartedAt <= value.pausedAt && phases.includes(value.pausedPhase), 'Invalid paused timestamps or phase');
  check(nonnegative(value.pausedMs) && value.pausedMs <= value.pausedAt - value.startedAt, 'Invalid paused time');
  check(Array.isArray(value.attempts) && value.attempts.every(record) &&
    (value.current == null || record(value.current)) && Boolean(value.current) === (value.pausedPhase === 'climb'), 'Invalid paused attempts or current pitch');
  check(record(value.durations) && ['approach', 'prep', 'descent'].every(p => nonnegative(value.durations[p])), 'Invalid phase durations');
  check(value.phaseStats === undefined || record(value.phaseStats) && Object.values(value.phaseStats).every(record), 'Invalid phase statistics');
  let json;
  try {
    json = JSON.stringify(value);
  } catch (_) {
    throw new Error('Paused session must be plain JSON');
  }
  check(json.length <= limit, 'Paused snapshot exceeds size limit');
  const measurements = ['hrSum', 'hrCount', 'duration', 'pausedMs', 'ascentM', 'lossM', 'falls', 'maxFallM', 'gainM', 'distanceM', 'altCount', 'gpsCount', 'pitchCount', 'routeIndex', 'hrCoverageMs', 'calorieDelta'];
  [value, ...value.attempts, ...(value.current ? [value.current] : []), ...Object.values(value.phaseStats || {})].forEach(stats => {
    measurements.forEach(field => check(stats[field] == null || nonnegative(stats[field]), 'Invalid paused measurement'));
    ['hrMax', 'avgHeartRate', 'maxHeartRate'].forEach(field => check(stats[field] == null || hr(stats[field]), 'Invalid paused HR'));
  });
  value.attempts.forEach(a => check(nonnegative(a.duration) && Number.isInteger(a.pitchCount) && a.pitchCount > 0 &&
    stamp(a.startedAt) && stamp(a.finishedAt) && a.startedAt >= value.startedAt &&
    a.finishedAt >= a.startedAt && a.finishedAt <= value.pausedAt, 'Invalid completed pitch'));
  if (value.current) check(stamp(value.current.startedAt) && value.current.startedAt >= value.startedAt &&
    value.current.startedAt <= value.pausedAt && nonnegative(value.current.pausedMs) &&
    value.current.pausedMs <= value.pausedAt - value.current.startedAt, 'Invalid current pitch');
  if (value.gps !== undefined) check(record(value.gps) && (value.gps.start == null || validFix(value.gps.start)) &&
    Array.isArray(value.gps.pins) && value.gps.pins.length <= 12 && value.gps.pins.every(validFix), 'Invalid paused GPS');
  check(value.trace === undefined || Array.isArray(value.trace) && value.trace.length <= 240, 'Invalid paused trace');
  let previous = -1;
  (value.trace || []).forEach(row => {
    check(Array.isArray(row) && row.length === 5 && Number.isFinite(row[0]) && row[0] >= 0 && row[0] > previous &&
      Math.round(row[0] * 1000) <= value.pausedAt - value.startedAt && (row[1] === null || hr(row[1])) &&
      (row[2] === null || Number.isFinite(row[2])) && (row[3] === null && row[4] === null || validFix({
      lat: row[3],
      lon: row[4]
    })), 'Invalid paused trace row');
    previous = row[0];
  });
  check(value.tracePhases === undefined || Array.isArray(value.tracePhases) &&
    value.tracePhases.length === (value.trace || []).length && value.tracePhases.every(p => p === null || phases.includes(p)), 'Invalid trace phases');
  check(value.traceHrSources === undefined || Array.isArray(value.traceHrSources) &&
    value.traceHrSources.length === (value.trace || []).length && (value.trace || []).every((row, index) => {
      const source = value.traceHrSources[index];
      return source === null || (source === 'strap' || source === 'watch') && hr(row[1]);
    }), 'Invalid trace HR sources');
  check(value.traceInterval === undefined || Number.isFinite(value.traceInterval) && value.traceInterval > 0, 'Invalid trace interval');
  check((value.pauses === undefined || Array.isArray(value.pauses)) && locatedPauses(value) && (!value.pauses?.length || value.pausedMs > 0), 'Invalid pause intervals');
  check(value.hrZones === undefined || validZoneStats(value), 'Invalid paused HR zones');
  const clean = pausedCopy(value);
  const totals = getTotals(clean, clean.pausedAt);
  check(['totalDuration', 'climb', 'approach', 'prep', 'descent', 'rest'].every(k => nonnegative(totals[k])) && totals.climb + totals.approach + totals.prep + totals.descent <= totals.totalDuration, 'Paused durations exceed session time');
  check(totals.heartRateAvg === null || hr(totals.heartRateAvg), 'Invalid paused HR average');
  return clean;
}
function state(storage) {
  const raw = storage.getItem(key);
  if (!raw) return {
    session: null,
    startedAt: null,
    pausedAt: null,
    closed: false,
    expanded: false,
    confirm: false,
    page: 0
  };
  check(typeof raw === 'string' && raw.length <= limit + 2048, 'Invalid stored paused snapshot');
  const value = JSON.parse(raw);
  check(record(value) && stamp(value.startedAt) && stamp(value.pausedAt) && value.pausedAt >= value.startedAt &&
    (value.session === null || record(value.session) && value.session.startedAt === value.startedAt && value.session.pausedAt === value.pausedAt), 'Invalid stored pause state');
  return {
    session: value.session,
    startedAt: value.startedAt,
    pausedAt: value.pausedAt,
    closed: value.closed === true,
    expanded: value.expanded === true,
    confirm: value.confirm === true,
    page: Number.isInteger(value.page) && value.page >= 0 ? value.page : 0
  };
}
const finished = (storage, startedAt) => hasRecorded(storage, startedAt);
export function savePaused(storage, value) {
  const session = snapshot(value);
  const previous = state(storage);
  check(!(previous.closed && previous.startedAt === session.startedAt) && !finished(storage, session.startedAt), 'Session already finished');
  check(previous.startedAt === null || session.startedAt > previous.startedAt ||
    session.startedAt === previous.startedAt && session.pausedAt >= previous.pausedAt, 'Older paused snapshot');
  if (session.startedAt === previous.startedAt && session.pausedAt === previous.pausedAt) {
    check(previous.session !== null, 'Paused snapshot was cleared');
    return {
      saved: true
    };
  }
  storage.setItem(key, JSON.stringify({
    session,
    startedAt: session.startedAt,
    pausedAt: session.pausedAt,
    closed: false,
    expanded: false,
    confirm: false,
    page: 0
  }));
  return {
    saved: true
  };
}

// Final cleanup only touches a matching session. Manual clear leaves a watermark
// so a delayed copy of that same pause cannot reappear.
export function clearPaused(storage, startedAt) {
  if (startedAt !== undefined) check(stamp(startedAt), 'Invalid finished session ID');
  if (!storage.getItem(key)) return;
  const previous = state(storage);
  if (startedAt !== undefined && previous.startedAt !== startedAt) return;
  storage.setItem(key, JSON.stringify({
    ...previous,
    session: null,
    closed: startedAt !== undefined || previous.closed,
    expanded: false,
    confirm: false,
    page: 0
  }));
}
let invalidConfirmation = null;
let currentRender = null;
const text = value => Text({
  style: {
    color: '#dce5ef',
    fontSize: '14px',
    lineHeight: '1.6'
  }
}, [String(value)]);
const button = (label, onClick) => Button({
  label,
  color: 'primary',
  onClick
});
const panel = children => View({
  style: {
    backgroundColor: '#172330',
    borderRadius: '14px',
    padding: '16px',
    margin: '12px 0'
  }
}, children);
const measure = (value, unit) => Number.isFinite(value) ? `${Math.round(value * 10) / 10} ${unit}` : 'Unavailable';
const duration = ms => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};
export function inProgressView(storage, refresh) {
  let saved, s, original;
  const render = {};
  const confirmation = invalidConfirmation;
  currentRender = render;
  const mutate = action => {
    try {
      if (currentRender !== render) return;
      if (storage.getItem(key) !== original) {
        if (invalidConfirmation === confirmation) invalidConfirmation = null;
        currentRender = null;
        return;
      }
      const rawView = storage.getItem('crux.view');
      const view = rawView == null ? {} : JSON.parse(rawView);
      if (!record(view) || (view.tab !== undefined && view.tab !== 'Logbook') ||
        view.selected != null || view.savedPins) return;
    } catch (_) {
      return;
    }
    currentRender = null;
    action();
    refresh();
  };
  try {
    original = storage.getItem(key);
    saved = state(storage);
    if (!saved.session || finished(storage, saved.startedAt)) return null;
    s = snapshot(saved.session);
  } catch (error) {
    const confirming = invalidConfirmation?.storage === storage && invalidConfirmation.raw === original;
    return panel([text('Paused snapshot unavailable'), text(error.message), ...(confirming ? [text('Clear this stored paused copy?'), button('Confirm clear paused snapshot', () => mutate(() => {
      storage.removeItem(key);
      invalidConfirmation = null;
    })), button('Cancel', () => mutate(() => {
      invalidConfirmation = null;
    }))] : [button('Clear paused snapshot', () => mutate(() => {
      invalidConfirmation = {
        storage,
        raw: original
      };
    }))])]);
  }
  const update = change => mutate(() => {
    change(saved);
    storage.setItem(key, JSON.stringify(saved));
  });
  const frozen = {
    ...s,
    finishedAt: s.pausedAt
  };
  const totals = getTotals(s, s.pausedAt);
  const children = [text('Climbing in progress'), text('As of pause · ' + new Date(s.pausedAt).toLocaleString()), text(`${duration(totals.totalDuration)} active · ${s.attempts.length} completed climbs · ${totals.pitches} completed pitches`), ...(s.current ? [text('Current pitch in progress at pause · not counted as completed')] : []), button(saved.expanded ? 'Hide paused details' : 'Show paused details', () => update(value => {
    value.expanded = !value.expanded;
  })), ...(saved.confirm ? [text('Clear the retained stats and GPS/pins?'), button('Confirm clear paused snapshot', () => update(value => {
    value.session = null;
    value.expanded = false;
    value.confirm = false;
    value.page = 0;
  })), button('Cancel', () => update(value => {
    value.confirm = false;
  }))] : [button('Clear paused snapshot', () => update(value => {
    value.confirm = true;
  }))])];
  if (saved.expanded) {
    const sections = phaseSections(frozen),
      overall = sections[0],
      load = zoneLoad(s);
    const ascent = totals.ascentCount ? measure(totals.ascentM, 'm') + (totals.ascentCount < s.attempts.length ? ' (partial)' : '') : 'Unavailable';
    children.push(text('Session ' + new Date(s.startedAt).toLocaleString()), text('Retained after resume until finished sync, replacement or Clear. Includes saved GPS and pins.'), text('Turning watch sharing off stops future sends. Clear this copy here in Logbook.'), text(`${totals.routes} completed routes · ${totals.sends} sends · completed ascent ${ascent}`), text('Distance ' + measure(overall.distanceM, 'm')), text(`Speed ${overall.distanceM !== null && totals.totalDuration > 0 ? measure(overall.distanceM / totals.totalDuration * 3600, 'km/h') : 'Unavailable'} · Pace ${overall.distanceM > 0 ? duration(totals.totalDuration / overall.distanceM * 1000) + '/km' : 'Unavailable'}`), text(`HR average ${measure(totals.heartRateAvg, 'bpm')} · max ${measure(totals.heartRateMax, 'bpm')} · Zone load ${measure(load, 'AU')}`));
    sections.forEach(section => children.push(text(`${section.name} · ${duration(section.duration)} · distance ${measure(section.distanceM, 'm')} · gain ${measure(section.gainM, 'm')} · loss ${measure(section.lossM, 'm')}`)));
    if (s.current) {
      const review = {
        ...frozen,
        phase: 'climb',
        current: {
          ...s.current
        },
        attempts: s.attempts.slice()
      };
      const index = review.attempts.length;
      const a = finishAttempt(review, s.pausedAt);
      children.push(text('Current pitch · partial measured samples'), ...(a.routeName ? [text(a.routeName)] : []), attemptView(review, index));
    }
    const page = Math.min(saved.page, Math.max(0, s.attempts.length - 1));
    if (s.attempts.length) children.push(text(`Completed climb ${page + 1} of ${s.attempts.length}`), ...(s.attempts[page].routeName ? [text(s.attempts[page].routeName)] : []), attemptView(frozen, page), View({}, [...(page > 0 ? [button('Previous completed climb', () => update(value => {
      value.page = page - 1;
    }))] : []), ...(page < s.attempts.length - 1 ? [button('Next completed climb', () => update(value => {
      value.page = page + 1;
    }))] : [])]));
    const map = trackView(frozen);
    if (map) children.push(map);else children.push(text('No recorded map available.'));
  }
  return panel(children);
}
