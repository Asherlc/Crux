import { validFix, rangeTo } from '../common/outdoor.js';
import { locatedPauses } from '../common/navigation.js';

const C = { ink: '#dce5ef', muted: '#9aaaba', lime: '#b9f36b', cyan: '#72dce8', coral: '#ff887a', card: '#172330', plot: '#101a25' };
const phases = { approach: 'Approach', prep: 'Preparation', rest: 'Rest', climb: 'Climb', descent: 'Descent' };
const finite = Number.isFinite;
const number = value => String(Math.round(value * 10) / 10);
const reading = (value, unit) => value === null ? '—' : `${number(value)} ${unit}`;
const elapsed = ms => `${Math.floor(ms / 60000)}m ${Math.round(ms % 60000) / 1000}s`;
const text = (value, color = C.ink, style = {}) => Text({ style: { color, fontSize: '13px', lineHeight: '1.6', ...style } }, [String(value)]);
const button = (label, onClick) => Button({ label, onClick });
const row = children => View({ style: { display: 'flex', flexWrap: 'wrap', gap: '8px', margin: '8px 0' } }, children);
let current = null;

function inspectorModel(session) {
  if (!session || session.phase !== 'finished' || !finite(session.startedAt) || !finite(session.finishedAt)
      || session.finishedAt < session.startedAt || !Array.isArray(session.trace) || !session.trace.length) return null;
  const wallMs = session.finishedAt - session.startedAt;
  const pauses = (Array.isArray(session.pauses) ? session.pauses : []).filter(p => Array.isArray(p) && finite(p[0]) && finite(p[1]) && p[1] > p[0]);
  const pausesKnown = locatedPauses(session);
  const interval = finite(session.traceInterval) && session.traceInterval > 0 ? session.traceInterval : 5;
  const samples = [];
  let previous = null, lastMs = -1;
  session.trace.slice(0, 240).forEach((raw, index) => {
    const ms = Array.isArray(raw) && finite(raw[0]) ? Math.round(raw[0] * 1000) : NaN;
    if (!finite(ms) || ms < 0 || ms > wallMs || ms <= lastMs) { previous = null; return; }
    lastMs = ms;
    const at = session.startedAt + ms;
    if (pauses.some(p => at >= p[0] && at < p[1])) { previous = null; return; }
    const geo = { lat: raw[3], lon: raw[4] };
    const fix = validFix(geo) ? geo : null;
    const phase = (session.tracePhases || [])[index];
    const hr = finite(raw[1]) && raw[1] >= 1 && raw[1] <= 254 ? raw[1] : null;
    const source = Array.isArray(session.traceHrSources) ? session.traceHrSources[index] : null;
    const sample = { index, ms, hr, hrSource: hr !== null && ['watch', 'strap'].includes(source) ? source : null,
      altitude: finite(raw[2]) ? raw[2] : null, speed: null, phase: phases[phase] || null };
    if (fix && previous && previous.fix && pausesKnown) {
      const seconds = (ms - previous.ms) / 1000;
      const crossesPause = pauses.some(p => session.startedAt + previous.ms < p[1] && at > p[0]);
      // Match trackModel continuity and GPS jump bounds.
      if (seconds > 0 && seconds <= interval * 1.5 && !crossesPause) {
        const metres = rangeTo(previous.fix, fix).metres;
        if (metres <= Math.max(100, seconds * 15)) sample.speed = metres / seconds * 3.6;
      }
    }
    samples.push(sample);
    previous = { ms, fix };
  });
  return samples.length ? { wallMs, samples, pauses, pausesKnown, truncated: session.trace.length > 240 } : null;
}

function positionDetails(session, model, ms) {
  const sample = model.samples.find(point => point.ms === ms) || null;
  const at = session.startedAt + ms;
  const paused = model.pauses.some(p => at >= p[0] && at < p[1]);
  const attempts = (Array.isArray(session.attempts) ? session.attempts : []).map((attempt, index) => ({ attempt, index }))
    .filter(({ attempt: a }) => a && finite(a.startedAt) && finite(a.finishedAt) && a.startedAt >= session.startedAt
      && a.finishedAt >= a.startedAt && a.finishedAt <= session.finishedAt && at >= a.startedAt
      && (at < a.finishedAt || (at === session.finishedAt && at === a.finishedAt)));
  return { sample, phase: paused ? 'Paused' : sample && sample.phase || null, attempt: attempts.length === 1 ? attempts[0] : null };
}
function chart(model, ms, state) {
  const x = at => model.wallMs ? 6 + at / model.wallMs * 88 : 50;
  const children = [], labels = [];
  for (const [key, name, unit, color] of [['hr', 'HR', 'bpm', C.lime], ['altitude', 'Altitude', 'm', C.cyan], ['speed', 'GPS speed', 'km/h', C.coral]]) {
    if (!state[key]) continue;
    const points = model.samples.filter(point => point[key] !== null);
    const min = points.length ? Math.min(...points.map(point => point[key])) : null;
    const max = points.length ? Math.max(...points.map(point => point[key])) : null;
    labels.push(text(`${name} · ${min === null ? '—' : min === max ? reading(min, unit) : `${number(min)}–${number(max)} ${unit}`}`, color));
    points.forEach(point => children.push(View({ style: { position: 'absolute', left: `${x(point.ms)}%`,
      top: `${min === max ? 50 : 88 - (point[key] - min) / (max - min) * 76}%`, width: '4px', height: '4px',
      borderRadius: '50%', backgroundColor: color, transform: 'translate(-50%, -50%)' } }, [])));
  }
  if (finite(ms) && ms >= 0 && ms <= model.wallMs) children.push(View({ style: { position: 'absolute', left: `${x(ms)}%`,
    top: '6%', height: '88%', width: '1px', backgroundColor: C.ink } }, []));
  return View({}, [
    ...labels,
    ...(!labels.length ? [text('Choose a chart channel to show recorded dots.', C.muted)] : []),
    View({ style: { position: 'relative', width: '100%', height: '130px', borderRadius: '10px', backgroundColor: C.plot, overflow: 'hidden', margin: '8px 0' } }, children),
    View({ style: { display: 'flex', justifyContent: 'space-between' } }, [text('0m 0s', C.muted), text(elapsed(model.wallMs), C.muted)]),
  ]);
}

export function inspectorView(storage, entry, refresh = () => {}) {
  const session = entry && entry.session;
  const model = inspectorModel(session);
  if (!model) { current = null; return null; }
  if (!current || current.storage !== storage || current.startedAt !== session.startedAt || current.finishedAt !== session.finishedAt) {
    current = { storage, startedAt: session.startedAt, finishedAt: session.finishedAt, open: false, seconds: '0', hr: true, altitude: true, speed: true, revision: 0 };
  }
  const state = current, revision = ++state.revision;
  const change = updates => {
    try {
      const view = JSON.parse(storage.getItem('crux.view') || '{}');
      if (current !== state || state.revision !== revision || (view.tab && view.tab !== 'Logbook') || view.selected !== state.startedAt) return;
      Object.assign(state, updates); state.revision++; refresh();
    } catch (_) { /* Malformed view state cannot move a stale inspector. */ }
  };
  const children = [text('Timeline inspector', C.lime, { fontSize: '17px', fontWeight: 'bold' }),
    button(state.open ? 'Close inspector' : 'Inspect timeline', () => change({ open: !state.open }))];
  if (state.open) {
    const sources = { watch: 0, strap: 0 };
    model.samples.forEach(sample => { if (sample.hrSource) sources[sample.hrSource]++; });
    const ms = /^\d+(?:\.\d{1,3})?$/.test(state.seconds) ? Math.round(Number(state.seconds) * 1000) : NaN;
    const valid = finite(ms) && ms >= 0 && ms <= model.wallMs;
    const details = valid ? positionDetails(session, model, ms) : null;
    const sample = details && details.sample;
    children.push(text('Full session wall time · pauses included', C.muted),
      text(sources.watch || sources.strap ? `Labeled HR samples · Watch ${sources.watch} · Strap ${sources.strap}` : 'No recorded HR source labels.', C.muted),
      text('Source counts cover measured trace points with recorded labels.', C.muted, { fontSize: '12px' }),
      row([button(state.hr ? 'Hide HR' : 'Show HR', () => change({ hr: !state.hr })),
        button(state.altitude ? 'Hide altitude' : 'Show altitude', () => change({ altitude: !state.altitude })),
        button(state.speed ? 'Hide GPS speed' : 'Show GPS speed', () => change({ speed: !state.speed }))]),
      chart(model, ms, state),
      text('Each channel has its own value scale. Dots are recorded readings. Speed uses the preceding connected GPS segment.', C.muted, { fontSize: '12px' }),
      TextInput({ label: 'Elapsed seconds from session start', value: state.seconds, onChange: value => change({ seconds: String(value) }) }));
    const seek = at => change({ seconds: String(Math.max(0, Math.min(model.wallMs, Math.round(at))) / 1000) });
    children.push(row([button('−1 s', () => seek(valid ? ms - 1000 : 0)), button('+1 s', () => seek(valid ? ms + 1000 : 0)),
      button('First sample', () => seek(model.samples[0].ms)), button('Last sample', () => seek(model.samples[model.samples.length - 1].ms))]));
    if (!valid) children.push(text('Enter decimal seconds within the session, up to 3 decimals.', C.coral));
    else {
      children.push(text(`Selected · ${elapsed(ms)}`, C.cyan), text(sample ? `Sample ${model.samples.indexOf(sample) + 1} of ${model.samples.length} · trace row ${sample.index + 1}` : 'No sample at this time', C.muted),
        text(`HR · ${reading(sample ? sample.hr : null, 'bpm')}`, C.lime),
        ...(sample && sample.hrSource ? [text(`HR source · ${sample.hrSource === 'strap' ? 'Strap' : 'Watch'}`, C.muted)] : []),
        text(`Altitude · ${reading(sample ? sample.altitude : null, 'm')}`, C.cyan),
        text(`GPS speed · ${reading(sample ? sample.speed : null, 'km/h')}`, C.coral),
        text(`Phase · ${details.phase || (details.attempt ? 'Climb' : '—')}`, C.muted));
      if (details.attempt) {
        const a = details.attempt.attempt;
        const label = [a.grade, a.style].filter(value => typeof value === 'string' && value.trim()).map(value => value.trim().slice(0, 40)).join(' · ');
        children.push(text(`Climb ${details.attempt.index + 1}${label ? ` · ${label}` : ''}`, C.muted));
      }
      const earlier = model.samples.filter(point => point.ms < ms), later = model.samples.find(point => point.ms > ms);
      children.push(row([
        ...(earlier.length ? [button('Earlier sample', () => seek(earlier[earlier.length - 1].ms))] : []),
        ...(later ? [button('Later sample', () => seek(later.ms))] : []),
      ]));
    }
    children.push(text('Missing readings stay —. No interpolation. GPS speed is unavailable across gaps, jumps or pauses.', C.muted, { fontSize: '12px' }));
    if (!model.pausesKnown) children.push(text('Pause locations are unavailable. GPS speed is unavailable for this session.', C.coral));
    if (model.truncated) children.push(text('First 240 trace rows shown.', C.muted));
  }
  return View({ style: { backgroundColor: C.card, borderRadius: '12px', padding: '14px', margin: '10px 0' } }, children);
}
