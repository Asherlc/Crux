import { cropBounds, cropSession } from '../common/crop.js';
import { cropEntry, readHistory } from '../common/companion.js';
import { getTotals } from '../common/session.js';
import { phaseSections, localDay } from '../common/analytics.js';
import { zoneLoad } from '../common/load.js';
import { formatDistance } from '../common/navigation.js';
import { trackModel, trackView } from './track.js';

const C = { ink: '#dce5ef', muted: '#9aaaba', lime: '#b9f36b', cyan: '#72dce8', coral: '#ff887a', card: '#172330', plot: '#101a25' };
const finite = Number.isFinite;
const number = value => String(Math.round(value * 10) / 10);
const clock = at => new Date(at).toLocaleTimeString();
function selectedTime(start, seconds) {
  if (!/^\d+(?:\.\d{1,3})?$/.test(seconds)) throw Error('Use decimal seconds, up to 3 decimals.');
  return start + Math.round(Number(seconds) * 1000);
}
const duration = ms => finite(ms) && ms >= 0 ? `${number(ms / 1000)} s` : 'Unavailable';
const hr = value => finite(value) ? `${number(value)} bpm` : 'Unavailable';
const load = value => finite(value) ? `${number(value)} AU` : 'Unavailable';
const distance = value => finite(value) ? formatDistance(value) : 'Unavailable';
const text = (value, color = C.ink, style = {}) => Text({ style: { color, fontSize: '13px', lineHeight: '1.6', ...style } }, [String(value)]);
const button = (label, onClick, selected = false) => Button({ label, onClick, ...(selected ? { color: 'primary' } : {}) });
const row = children => View({ style: { display: 'flex', flexWrap: 'wrap', gap: '8px', margin: '8px 0' } }, children);
let current = null;

function measures(session) {
  const totals = getTotals(session, session.finishedAt);
  return { elapsed: session.finishedAt - session.startedAt, active: totals.totalDuration,
    distance: phaseSections(session)[0].distanceM, hr: totals.heartRateAvg, load: zoneLoad(session) };
}
function comparison(original, kept) {
  const before = measures(original), after = measures(kept);
  const difference = key => before[key] === null || after[key] === null ? null : Math.max(0, before[key] - after[key]);
  const count = original.hrCount - kept.hrCount, sum = original.hrSum - kept.hrSum;
  const removedHr = count > 0 && finite(sum) ? sum / count : null;
  const rows = [['Elapsed wall time', duration(after.elapsed), duration(difference('elapsed'))],
    ['Active time', duration(after.active), duration(difference('active'))],
    ['Recorded distance', distance(after.distance), distance(difference('distance'))],
    ['Average HR', hr(after.hr), hr(removedHr)], ['Zone load estimate', load(after.load), load(difference('load'))]];
  const cells = (values, color) => row(values.map((value, i) => View({ style: { flex: i ? 1 : 1.2, minWidth: '72px' } }, [text(value, color)])));
  return View({}, [cells(['Preview', 'Kept', 'Removed'], C.cyan), ...rows.map(values => cells(values, C.ink))]);
}
function timeline(session, bounds, until, elevation) {
  const model = trackModel(session);
  const rows = model ? model.rows.filter(Boolean).map(sample => ({ ...sample, at: Math.round(session.startedAt + sample.time * 1000) }))
    .filter(sample => sample.at >= bounds.start && sample.at < bounds.end) : [];
  const points = elevation ? rows.filter(sample => sample.altitude !== null).map(sample => [sample.at, sample.altitude])
    : session.descentCuts.filter(cut => cut[0] >= bounds.start && cut[0] < bounds.end && cut[11] > 0 && finite(cut[6])).map(cut => [cut[0], cut[6]]);
  const min = points.length ? Math.min(...points.map(p => p[1])) : null;
  const max = points.length ? Math.max(...points.map(p => p[1])) : null;
  const span = bounds.end - bounds.start;
  const marks = points.map(point => View({ style: { position: 'absolute', left: `${6 + (point[0] - bounds.start) / span * 88}%`,
    top: `${max === min ? 50 : 88 - (point[1] - min) / (max - min) * 76}%`, width: '4px', height: '4px', borderRadius: '50%',
    backgroundColor: point[0] <= until ? C.lime : C.coral, transform: 'translate(-50%, -50%)' } }, []));
  if (finite(until) && until >= bounds.start && until < bounds.end) marks.push(View({ style: { position: 'absolute',
    left: `${6 + (until - bounds.start) / span * 88}%`, top: '6%', width: '1px', height: '88%', backgroundColor: C.cyan } }, []));
  const children = [text(elevation ? 'Recorded elevation · metres' : 'Recorded descent distance counter · metres', C.cyan)];
  if (points.length) children.push(text(`${number(min)}–${number(max)} m · ${points.length} recorded points`, C.muted),
    View({ style: { position: 'relative', width: '100%', height: '100px', borderRadius: '8px', backgroundColor: C.plot, overflow: 'hidden', margin: '8px 0' } }, marks));
  else children.push(text(elevation ? 'No elevation samples in this descent.' : 'No recorded distance measurements in this descent.', C.muted));
  children.push(row([text(clock(bounds.start), C.muted), text(clock(bounds.end), C.muted)]),
    text('Recorded dots. Gaps stay empty. Distance includes earlier Descent visits.', C.muted, { fontSize: '12px' }));
  return { view: View({}, children), fixes: rows.filter(sample => sample.geo).map(sample => sample.at) };
}

// Only selection times and UI flags live here. The original session stays in history.
export function cropView(storage, entry, refresh = () => {}) {
  if (!entry || !entry.session || entry.session.mode !== 'Outdoor') { current = null; return null; }
  const session = entry.session, cropped = !!entry.crop;
  const originalEnd = cropped ? entry.crop.end : session.finishedAt;
  const dated = localDay(session.startedAt) !== localDay(originalEnd);
  const time = at => dated ? `${localDay(at)} ${clock(at)}` : clock(at);
  const bounds = cropped ? null : cropBounds(session);
  if (!cropped && !bounds) { current = null; return null; }
  if (!current || current.storage !== storage || current.startedAt !== session.startedAt || current.end !== session.finishedAt) {
    const changed = current && current.storage === storage && current.startedAt === session.startedAt;
    current = { storage, startedAt: session.startedAt, end: session.finishedAt, open: false, seconds: bounds ? String((Math.max(bounds.start + 1, bounds.end - 1000) - bounds.start) / 1000) : '',
      elevation: false, map: false, confirm: null, revision: 0, error: changed ? 'Session end changed. Review the current end.' : '' };
  }
  const state = current, revision = ++state.revision;
  const valid = () => {
    try {
      const view = JSON.parse(storage.getItem('crux.view') || '{}');
      return current === state && state.revision === revision && view.selected === state.startedAt && (!view.tab || view.tab === 'Logbook');
    } catch (_) { return false; }
  };
  const act = (action, reload = false) => {
    if (!valid()) return;
    try {
      let latest;
      if (reload) {
        latest = readHistory(storage).find(value => value.session.startedAt === state.startedAt);
        if (!latest || latest.session.finishedAt !== state.end || !!latest.crop !== cropped) throw Error('Session end changed. Reopen trim.');
      }
      state.error = ''; action(latest);
    } catch (error) { state.error = error.message || 'Trim could not be saved.'; state.confirm = null; }
    state.revision++; refresh();
  };
  const change = updates => act(() => { Object.assign(state, updates); state.confirm = null; });
  const children = [text(cropped ? 'Descent trimmed on phone' : 'Trim final Descent', C.lime, { fontSize: '17px', fontWeight: 'bold' })];
  if (cropped) {
    children.push(text(`Current end · ${time(session.finishedAt)}`, C.muted), text(`Original end · ${time(originalEnd)}`, C.muted), text('Restore before choosing another end.', C.muted));
    if (state.confirm === 'restore') children.push(text('Restore the original session end and all removed descent data?'),
      button('Confirm restore', () => act(() => { if (state.confirm !== 'restore') return; cropEntry(storage, state.startedAt, state.end, null); current = null; }, true)),
      button('Cancel restore', () => change({})));
    else children.push(button('Restore original end', () => act(() => { state.confirm = 'restore'; })));
  } else {
    children.push(button(state.open ? 'Close trim preview' : 'Review trim', () => change({ open: !state.open, map: false })));
    if (state.open) {
      let until = NaN, preview = null, error = '';
      try { until = selectedTime(bounds.start, state.seconds); preview = cropSession(session, until); }
      catch (failure) { error = failure.message; }
      children.push(text(`Eligible from · ${time(bounds.start)}`, C.cyan), text(`Original end · ${time(bounds.end)}`, C.muted),
        text('Phone-only and reversible. Earlier phases and climbs stay. Summaries and exports use the trim.', C.muted));
      const setUntil = at => change({ seconds: String((Math.max(bounds.start, Math.min(bounds.end - 1, Math.round(at))) - bounds.start) / 1000) });
      const selected = finite(until) ? Math.round((until - bounds.start) / (bounds.end - bounds.start - 1 || 1) * 7) : -1;
      children.push(text('Position bar · 1 earliest / 8 latest', C.muted), row(Array.from({ length: 8 }, (_, index) =>
        View({ style: { flex: 1, minWidth: '30px' } }, [button(`${selected === index ? '✓ ' : ''}${index + 1}`, () => setUntil(bounds.start + (bounds.end - bounds.start - 1) * index / 7), selected === index)]))),
        TextInput({ label: 'Seconds after eligible Descent start (up to 3 decimals)', value: state.seconds,
          onChange: value => change({ seconds: String(value) }) }),
        row([button('−1 s', () => setUntil(finite(until) ? until - 1000 : bounds.start)), button('+1 s', () => setUntil(finite(until) ? until + 1000 : bounds.start))]),
        row([button('Distance / time', () => change({ elevation: false }), !state.elevation), button('Elevation', () => change({ elevation: true }), state.elevation)]));
      const chart = timeline(session, bounds, until, state.elevation);
      children.push(chart.view);
      const earlier = chart.fixes.filter(at => at < until);
      const previous = earlier[earlier.length - 1], next = chart.fixes.find(at => at > until);
      if (previous !== undefined || next !== undefined) children.push(row([
        ...(previous === undefined ? [] : [button('Earlier GPS fix', () => setUntil(previous))]),
        ...(next === undefined ? [] : [button('Later GPS fix', () => setUntil(next))]),
      ]));
      if (!chart.fixes.length) children.push(text('No GPS fixes here. Use the time controls.', C.muted));
      if (preview) {
        children.push(text(`Cut end · ${time(until)}`, C.cyan), comparison(session, preview));
        const checkpoints = session.descentCuts.filter(cut => cut[0] <= until);
        const checkpoint = checkpoints[checkpoints.length - 1];
        children.push(text(`Latest retained measurements · ${time(checkpoint[0])}`, C.muted), text('A cut between checkpoints uses the latest retained measurements.', C.muted),
          text('Removed HR uses removed samples only. Unknowns stay unavailable. Later pins and data are excluded.', C.muted, { fontSize: '12px' }));
        const retained = trackModel(preview);
        if (retained && retained.project) {
          children.push(button(state.map ? 'Hide retained map' : 'Preview retained map', () => change({ map: !state.map })));
          if (state.map) { const map = trackView(preview); if (map) children.push(map); }
        }
        if (state.confirm === until) children.push(text('Apply this phone trim? You can restore the original end.'),
          button('Confirm trim', () => act(() => { if (state.confirm !== until) return; cropEntry(storage, state.startedAt, state.end, until); current = null; }, true)),
          button('Cancel trim', () => change({})));
        else children.push(button('Apply trim', () => act(latest => { cropSession(latest.session, until); state.confirm = until; }, true)));
      } else children.push(text(error || 'Choose an earlier end inside the verified final Descent.', C.coral));
    }
  }
  if (state.error) children.push(text(state.error, C.coral));
  return View({ style: { backgroundColor: C.card, borderRadius: '12px', padding: '14px', margin: '10px 0' } }, children);
}
