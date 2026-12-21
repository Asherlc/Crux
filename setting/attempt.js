import { tickControls } from './openbeta.js';
import { catalogueIdentity } from '../common/catalogue-id.js';
import { localDate } from '../common/workouts.js';
import { detectedFalls } from '../common/session.js';

const C = { ink: '#dce5ef', muted: '#9aaaba', lime: '#b9f36b', cyan: '#72dce8', card: '#172330', plot: '#101a25', estimate: '#f6a28c' };
const finite = value => Number.isFinite(value);
const heartRate = value => finite(value) && value > 0 && value <= 254;
const number = value => String(Math.round(value * 10) / 10);
const measure = value => finite(value) && value >= 0 ? `${number(value)} m` : 'Unavailable';
function duration(ms) {
  if (!finite(ms) || ms < 0) return 'Unavailable';
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
function channel(points) {
  return { points, min: points.length ? Math.min(...points.map(p => p.value)) : null,
    max: points.length ? Math.max(...points.map(p => p.value)) : null };
}

function attemptModel(session, index) {
  if (!session || !Array.isArray(session.attempts) || !Number.isInteger(index) || index < 0) return null;
  const attempt = session.attempts[index];
  if (!attempt || typeof attempt !== 'object' || Array.isArray(attempt)) return null;
  const timed = finite(session.startedAt) && finite(attempt.startedAt) && finite(attempt.finishedAt)
    && attempt.startedAt >= session.startedAt && attempt.finishedAt >= attempt.startedAt
    && (!finite(session.finishedAt) || attempt.finishedAt <= session.finishedAt);
  const wallMs = timed ? attempt.finishedAt - attempt.startedAt : null;
  const hr = [], altitude = [];
  const trace = Array.isArray(session.trace) ? session.trace : [];
  if (timed) {
    const from = (attempt.startedAt - session.startedAt) / 1000;
    const to = (attempt.finishedAt - session.startedAt) / 1000;
    const pauses = (Array.isArray(session.pauses) ? session.pauses : [])
      .filter(p => Array.isArray(p) && finite(p[0]) && finite(p[1]) && p[1] > p[0]);
    let previous = -1;
    trace.slice(0, 240).forEach(row => {
      if (!Array.isArray(row) || !finite(row[0]) || row[0] < 0 || row[0] <= previous) return;
      if (finite(session.finishedAt) && row[0] > (session.finishedAt - session.startedAt) / 1000) return;
      previous = row[0];
      if (row[0] < from || row[0] > to) return;
      const at = session.startedAt + row[0] * 1000;
      if (pauses.some(p => at >= p[0] && at < p[1])) return;
      const ms = (row[0] - from) * 1000;
      if (heartRate(row[1])) hr.push({ ms, value: row[1] });
      if (finite(row[2])) altitude.push({ ms, value: row[2] });
    });
  }
  return { attempt, index, timed, wallMs, hr: channel(hr), altitude: channel(altitude), truncated: trace.length > 240 };
}

const text = (value, color = C.ink, style = {}) => Text({ style: { color, fontSize: '13px', lineHeight: '1.6', ...style } }, [String(value)]);
function chart(series, name, unit, color, wallMs, estimates = []) {
  const { points, min, max } = series;
  const children = [text(name, color, { fontSize: '15px', fontWeight: 'bold', marginTop: '10px' })];
  if (!points.length) return View({}, [...children, text(`No measured ${name === 'Heart rate' ? 'HR' : 'altitude'} samples in this climb.`, C.muted)]);
  const value = n => `${number(n)} ${unit}`;
  const range = min === max ? value(min) : `${number(min)}–${value(max)}`;
  children.push(text(`${range} · ${points.length} ${points.length === 1 ? 'sample' : 'samples'}`, C.muted));
  children.push(View({ style: { position: 'relative', height: '90px', width: '100%', backgroundColor: C.plot, borderRadius: '10px', margin: '6px 0', overflow: 'hidden' } },
    [...estimates.map(ms => View({ style: { position: 'absolute', left: `${6 + ms / wallMs * 88}%`,
      top: '12%', width: '1px', height: '76%', backgroundColor: C.estimate } }, [])),
    ...points.map(p => View({ style: { position: 'absolute',
      left: `${wallMs ? 6 + p.ms / wallMs * 88 : 50}%`, top: `${max === min ? 50 : 88 - (p.value - min) / (max - min) * 76}%`,
      width: '4px', height: '4px', borderRadius: '50%', backgroundColor: color, transform: 'translate(-50%, -50%)' } }, []))]));
  if (estimates.length) children.push(text('Coral lines · estimated fall confirmations', C.estimate, { fontSize: '12px' }));
  children.push(View({ style: { display: 'flex', justifyContent: 'space-between', gap: '8px' } }, [text('Start · 0m 0s', C.muted), text(`Finish · ${duration(wallMs)}`, C.muted)]));
  const first = points[0], last = points[points.length - 1];
  if (points.length === 1) children.push(text(`Only sample · ${value(first.value)} at ${duration(first.ms)}`, C.muted));
  else children.push(View({ style: { display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } }, [
    text(`First · ${value(first.value)} at ${duration(first.ms)}`, C.muted),
    text(`Last · ${value(last.value)} at ${duration(last.ms)}`, C.muted),
  ]));
  return View({}, children);
}

export function attemptView(session, index, storage) {
  const model = attemptModel(session, index);
  if (!model) return null;
  const a = model.attempt;
  const events = model.timed ? detectedFalls(session, a) : [];
  const grade = typeof a.grade === 'string' && a.grade.trim() ? `${a.grade.trim().slice(0, 40)}${typeof a.system === 'string' ? ' ' + a.system.slice(0, 20) : ''}` : 'Grade unavailable';
  const style = typeof a.style === 'string' && a.style.trim() ? a.style.trim().slice(0, 40) : 'Style unavailable';
  const falls = Number.isInteger(a.falls) && a.falls >= 0 ? String(a.falls) : 'Unavailable';
  const children = [text(`Climb ${index + 1} · ${grade}`, C.lime, { fontSize: '17px', fontWeight: 'bold' }),
    text(style), text(`Recorded duration · ${duration(a.duration)}`),
    text(`Recorded gain ${measure(a.ascentM)} · loss ${measure(a.lossM)}`), text(`Falls ${falls} · longest fall ${measure(a.maxFallM)}`)];
  if (a.catalogue && !a.unreviewed && model.timed && session.finishedAt != null) {
    const ids = catalogueIdentity(a.catalogue);
    if (ids) {
      const summary = [localDate(a.startedAt), a.routeName, a.grade, a.discipline, a.style].filter(Boolean).join(' · ');
      children.push(text('Log a tick', C.lime),
        TextInput({ label: 'Copy tick summary', multiline: true, value: summary, onChange: () => {} }));
      if (ids.mountainProject) children.push(Link({ source: 'https://www.mountainproject.com/route/' + ids.mountainProject }, [text('Open Mountain Project', C.cyan)]));
      if (ids.openbeta) children.push(Link({ source: 'https://openbeta.io/climb/' + ids.openbeta }, [text('Open OpenBeta', C.cyan)]));
      if (storage && ids.openbeta) children.push(...tickControls(storage, session, a, text));
    }
  }
  if (heartRate(a.avgHeartRate) || heartRate(a.maxHeartRate)) children.push(text(
    `Recorded HR avg ${heartRate(a.avgHeartRate) ? number(a.avgHeartRate) + ' bpm' : 'Unavailable'} · max ${heartRate(a.maxHeartRate) ? number(a.maxHeartRate) + ' bpm' : 'Unavailable'}`));
  if (!model.timed) children.push(text('Climb timestamps unavailable. Recorded summary only.', C.muted));
  if (events.length) {
    children.push(text('Detected fall estimates', C.estimate, { fontSize: '15px', fontWeight: 'bold', marginTop: '10px' }));
    events.forEach(event => {
      const seconds = Math.floor((event.at - a.startedAt) / 1000);
      children.push(text(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} · ${event.metres < 0.1 ? '<0.1' : number(event.metres)} m`));
    });
    children.push(text('Times show when Crux confirmed a drop, measured from climb start including pauses. Only the first 12 are shown. Editing totals leaves these estimates unchanged.', C.muted, { fontSize: '12px' }));
  }
  children.push(chart(model.hr, 'Heart rate', 'bpm', C.lime, model.wallMs), chart(model.altitude, 'Altitude', 'm', C.cyan, model.wallMs, events.length ? events.map(event => event.at - a.startedAt) : undefined));
  if (model.hr.points.length || model.altitude.points.length) children.push(text('Dots are recorded samples on climb wall time. Pauses and gaps stay empty.', C.muted, { fontSize: '12px', marginTop: '8px' }));
  if (model.truncated) children.push(text('First 240 trace rows reviewed.', C.muted));
  return View({ style: { backgroundColor: C.card, borderRadius: '12px', padding: '14px', margin: '10px 0' } }, children);
}
