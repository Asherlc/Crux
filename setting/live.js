import { profileNames } from '../common/activity.js';
import { daylight } from '../common/daylight.js';
import { validateLiveMap, validatePinRequest } from '../common/live-map.js';
import { validFix } from '../common/outdoor.js';
import { liveTrackView } from './track.js';
import { readArea } from './areas.js';
import { livePinView } from './pins.js';

export const liveKey = 'crux.live';
const fieldsKey = 'crux.liveFields';
const pinKey = 'crux.livePin';
const freshMs = 6000;
const durationLimit = 90 * 86400000;
const numbers = {
  elapsedMs: [0, durationLimit], phaseMs: [0, durationLimit], heartRate: [1, 254], altitude: [-12000, 100000],
  attempts: [0, 1000000, true], pitches: [0, 1000000, true], sends: [0, 1000000, true], falls: [0, 1000000, true], ascentM: [0, 10000000],
  remainingMs: [0, durationLimit], round: [1, 10000, true], rounds: [1, 10000, true], step: [1, 10000, true], steps: [1, 10000, true],
  rep: [1, 10000, true], reps: [1, 10000, true], done: [0, 1000000, true], goal: [0, 1000000, true],
};
const strings = { grade: 32, discipline: 24, exercise: 24, stage: 24 };
const fallNumbers = { nowFalls: [0, 1000000, true], nowMaxFallM: [0, 10000000], maxFallM: [0, 10000000] };
const fallKeys = Object.keys(fallNumbers);
const allNumbers = { ...numbers, ...fallNumbers };
const keys = ['startedAt', 'at', 'mode', 'phase', 'partial', ...Object.keys(numbers), ...Object.keys(strings)];
const record = value => value && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const stamp = value => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;

export function validateLiveFrame(frame) {
  if (!record(frame) || !stamp(frame.startedAt) || !stamp(frame.at) || frame.at < frame.startedAt) throw Error('Invalid live timestamps');
  const names = Object.keys(frame);
  if (frame.closed === true) {
    if (names.length !== 3 || !names.every(k => ['startedAt', 'at', 'closed'].includes(k))) throw Error('Invalid live close');
    return { startedAt: frame.startedAt, at: frame.at, closed: true };
  }
  const hasMap = Object.prototype.hasOwnProperty.call(frame, 'map');
  const hasSource = Object.prototype.hasOwnProperty.call(frame, 'hrSource');
  const hasFalls = names.some(k => fallKeys.includes(k));
  if (names.length !== keys.length + (hasMap ? 1 : 0) + (hasSource ? 1 : 0) + (hasFalls ? fallKeys.length : 0) || !names.every(k => keys.includes(k) || k === 'map' || k === 'hrSource' || fallKeys.includes(k)) || typeof frame.partial !== 'boolean'
      || !['Indoor', 'Boulder', 'Outdoor', 'Hangboard'].includes(frame.mode)
      || !['approach', 'prep', 'rest', 'climb', 'descent', 'paused', 'finished'].includes(frame.phase)) throw Error('Invalid live frame');
  const bounds = hasFalls ? allNumbers : numbers;
  Object.keys(bounds).forEach(k => {
    const value = frame[k], [min, max, integer] = bounds[k];
    if (value !== null && (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value)))) throw Error('Invalid live metric');
  });
  if (hasFalls) {
    const current = ['climb', 'paused'].includes(frame.phase) && (frame.mode === 'Indoor' ? frame.discipline === 'lead' : ['lead', 'rock'].includes(frame.discipline));
    if (!['Indoor', 'Outdoor'].includes(frame.mode) || (!current && frame.maxFallM === null) ||
        (frame.nowFalls !== null && (!current || frame.falls === null || frame.nowFalls > frame.falls)) ||
        (frame.nowMaxFallM !== null && (frame.nowFalls === null || frame.maxFallM === null || frame.nowMaxFallM > frame.maxFallM))) throw Error('Invalid live fall scope');
  }
  if (hasSource && (!['watch', 'strap'].includes(frame.hrSource) || frame.heartRate === null)) throw Error('Invalid live HR source');
  Object.keys(strings).forEach(k => {
    const value = frame[k];
    if (value !== null && (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > strings[k] || /[\x00-\x1f\x7f]/.test(value))) throw Error('Invalid live text');
  });
  for (const [a, b] of [['round', 'rounds'], ['step', 'steps'], ['rep', 'reps'], ['done', 'goal']]) {
    if (frame[a] !== null && frame[b] !== null && frame[a] > frame[b]) throw Error('Invalid live progress');
  }
  if (['paused', 'finished'].includes(frame.phase) && (frame.heartRate !== null || frame.altitude !== null)) throw Error('Inactive live readings');
  if (frame.mode === 'Hangboard' && (frame.grade !== null || (frame.goal !== null && frame.goal > 500))) throw Error('Invalid hangboard frame');
  if (hasMap) {
    if (!['Outdoor', 'Boulder'].includes(frame.mode) || ['paused', 'finished'].includes(frame.phase)) throw Error('Inactive live map');
    const map = validateLiveMap(frame.map, frame.startedAt, frame.at);
    if (map.course && map.course.hill !== null && frame.mode !== 'Outdoor') throw Error('Hill guidance requires Climbing');
    return { ...frame, map };
  }
  return { ...frame };
}
export function isLiveTab(storage) {
  try { const view = JSON.parse(storage.getItem('crux.view') || '{}'); return !!view && view.tab === 'Live'; }
  catch (_) { return false; }
}
function readPath(path, frame) {
  if (!Array.isArray(path) || path.length > 120 || !frame.map) throw Error('Invalid live path');
  let previous = null, time = null;
  return path.map(point => {
    if (point === null) { previous = null; return null; }
    if (!Array.isArray(point) || point.length !== 3 || !stamp(point[0]) || point[0] < frame.startedAt || (time !== null && point[0] - time < 5000) || point[0] > frame.at
        || !validFix({ lat: point[1], lon: point[2] }) || (previous !== null && (point[0] - previous < 5000 || point[0] - previous > 10000))) throw Error('Invalid live path');
    time = point[0]; previous = time;
    return point.slice();
  });
}
function snapshot(storage, service) {
  try {
    const raw = storage.getItem(liveKey);
    if (service && service.liveSnapshot && service.liveSnapshot.raw === raw) return service.liveSnapshot;
    if (!raw || raw.length > 32768) return null;
    const value = JSON.parse(raw);
    if (!record(value) || !stamp(value.receivedAt) || !Object.keys(value).every(k => ['receivedAt', 'frame', 'path'].includes(k))) return null;
    const frame = validateLiveFrame(value.frame);
    if (frame.closed) return null;
    const saved = { raw, receivedAt: value.receivedAt, frame };
    if (Object.prototype.hasOwnProperty.call(value, 'path')) saved.path = readPath(value.path, frame);
    if (service) service.liveSnapshot = saved;
    return saved;
  } catch (_) { return null; }
}
function clearPin(storage) {
  if (storage.getItem(pinKey) != null) storage.removeItem(pinKey);
}
function nextPath(saved, frame, gap) {
  const path = saved && saved.frame.map ? (saved.path || []).slice() : [];
  const last = path.length ? path[path.length - 1] : null;
  let index = path.length - 1;
  while (index >= 0 && path[index] === null) index--;
  const sampled = index >= 0 ? path[index] : null;
  if (!frame.map.fix) {
    if (last !== null) path.push(null);
  } else {
    if (last && (gap || frame.at - last[0] > 10000)) path.push(null);
    if (!sampled || frame.at - sampled[0] >= 5000) path.push([frame.at, frame.map.fix.lat, frame.map.fix.lon]);
  }
  const bounded = path.slice(-120);
  if (bounded[0] === null) bounded.shift();
  return bounded;
}
function pendingPin(storage, frame) {
  const raw = storage.getItem(pinKey);
  if (raw == null) return null;
  try {
    if (raw.length > 1024) throw Error('Invalid pin request');
    const input = JSON.parse(raw);
    // Draft text is still being edited and is not a sendable pin request.
    if (record(input) && input.startedAt === frame.startedAt && !Object.prototype.hasOwnProperty.call(input, 'id')) return null;
    // Validate expired requests at their original timestamp so the UI can retain
    // them for explicit Clear. Only the fresh branch below can send them.
    const request = validatePinRequest(input, frame.startedAt, input && stamp(input.id) && input.id < frame.at ? input.id : frame.at);
    if (request.id === undefined) return null;
    if (frame.map.pins.some(pin => pin.id === request.id)) { clearPin(storage); return null; }
    return frame.map.fix && frame.map.pins.length < 12 && request.id <= frame.at && frame.at - request.id <= freshMs ? request : null;
  } catch (_) { clearPin(storage); return null; }
}
function cancelExpiry(service) {
  if (service.liveExpiry && typeof clearTimeout === 'function') {
    clearTimeout(service.liveExpiry.id);
    service.liveExpiry = null;
  }
}
export function clearLive(service) {
  cancelExpiry(service);
  service.liveSnapshot = null; service.liveMapGap = false;
  try { if (service.settings.getItem(liveKey) != null) service.settings.removeItem(liveKey); } catch (_) {}
  try { clearPin(service.settings); } catch (_) {}
}
function expireLive(service, raw, receivedAt) {
  cancelExpiry(service);
  if (service.liveExpiry || typeof setTimeout !== 'function') return;
  const token = {};
  service.liveExpiry = token;
  token.id = setTimeout(() => {
    if (service.liveExpiry !== token) return;
    service.liveExpiry = null;
    try {
      if (service.settings.getItem(liveKey) === raw && Date.now() - receivedAt >= freshMs) {
        clearLive(service);
      } else {
        const saved = snapshot(service.settings, service);
        if (saved && isLiveTab(service.settings) && !service.liveDestroyed) expireLive(service, saved.raw, saved.receivedAt);
      }
    } catch (_) { /* Render-time freshness also suppresses stale values. */ }
  }, Math.max(0, receivedAt + freshMs - Date.now()));
}

// Reuse the validated snapshot until storage changes, plus one guarded timeout.
export function receiveLive(service, input, now = Date.now()) {
  try {
    const storage = service.settings;
    if (service.liveDestroyed || !isLiveTab(storage)) { clearLive(service); return { watching: false }; }
    let frame;
    try { frame = validateLiveFrame(input); }
    catch (error) {
      if (input && input.startedAt === service.liveStartedAt && input.at > service.liveAt) service.liveMapGap = true;
      throw error;
    }
    if (!stamp(now)) return { watching: false };
    const saved = snapshot(storage, service);
    if (!Number.isFinite(service.liveStartedAt)) {
      if (saved) { service.liveStartedAt = saved.frame.startedAt; service.liveAt = saved.frame.at; }
    }
    if (frame.closed) {
      if (frame.startedAt === service.liveStartedAt && frame.at >= service.liveAt) {
        service.liveAt = frame.at;
        clearLive(service);
      }
      return { watching: false };
    }
    if (Number.isFinite(service.liveStartedAt) && (frame.startedAt < service.liveStartedAt
        || (frame.startedAt === service.liveStartedAt && frame.at <= service.liveAt))) return { watching: false };
    const same = saved && saved.frame.startedAt === frame.startedAt && now >= saved.receivedAt && now - saved.receivedAt < freshMs;
    const value = { receivedAt: now, frame };
    if (frame.map) value.path = nextPath(same ? saved : null, frame, service.liveMapGap);
    const raw = JSON.stringify(value);
    if (raw.length > 32768) return { watching: false };
    storage.setItem(liveKey, raw);
    service.liveStartedAt = frame.startedAt; service.liveAt = frame.at;
    service.liveSnapshot = { ...value, raw }; service.liveMapGap = false;
    if (!same || !frame.map) clearPin(storage);
    expireLive(service, raw, now);
    const pin = frame.map ? pendingPin(storage, frame) : null;
    return pin ? { watching: true, pin } : { watching: true };
  } catch (_) { return { watching: false }; }
}

const C = { ink: '#dce5ef', muted: '#9aaaba', lime: '#b9f36b', cyan: '#72dce8' };
const text = (value, color = C.ink, style = {}) => Text({ style: { color, fontSize: '14px', lineHeight: '1.6', ...style } }, [String(value)]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const row = children => View({ style: { display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' } }, children);
const clock = ms => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const amount = (value, unit = '') => value == null ? 'Unavailable' : `${Math.round(value * 10) / 10}${unit}`;
const fallMetres = value => value > 0 && value < 0.1 ? '<0.1 m' : amount(value, ' m');
const metrics = [
  ['elapsedMs', 'Elapsed', v => v === null ? 'Unavailable' : clock(v)], ['phaseMs', 'Phase time', v => v === null ? 'Unavailable' : clock(v)],
  ['altitude', 'Altitude', v => amount(v, ' m')], ['ascentM', 'Ascent', v => amount(v, ' m')],
  ['attempts', 'Attempts', amount], ['pitches', 'Pitches', amount], ['sends', 'Sends', amount], ['falls', 'Falls', amount],
  ['grade', 'Grade', v => v || 'Unavailable'], ['discipline', 'Discipline', v => v || 'Unavailable'],
  ['round', 'Round', amount], ['rounds', 'Rounds', amount], ['step', 'Step', amount], ['steps', 'Steps', amount],
  ['rep', 'Repetition', amount], ['reps', 'Repetitions', amount], ['done', 'Done', amount], ['goal', 'Goal', amount],
  ['nowFalls', 'Now falls', amount],
  ['nowMaxFallM', 'Now longest fall', fallMetres], ['maxFallM', 'Longest fall', fallMetres],
];
const modes = ['Outdoor', 'Boulder', 'Hangboard'];
const defaults = { Boulder: ['attempts', 'sends', 'falls'],
  Outdoor: ['pitches', 'ascentM', 'falls', 'altitude'], Hangboard: ['done', 'goal'] };
const hangFields = ['elapsedMs', 'phaseMs', 'round', 'rounds', 'step', 'steps', 'rep', 'reps', 'done', 'goal'];
const available = mode => metrics.filter(m => (mode !== 'Hangboard' || hangFields.includes(m[0]))
  && (!fallKeys.includes(m[0]) || mode === 'Outdoor'));
function fieldChoice(mode, value) {
  const pool = available(mode);
  const valid = record(value) && Array.isArray(value.metrics) && value.metrics.length <= 10
    && new Set(value.metrics).size === value.metrics.length && value.metrics.every(id => metrics.some(m => m[0] === id));
  return { metrics: valid ? value.metrics.filter(id => pool.some(m => m[0] === id)) : defaults[mode].slice(),
    page: valid && Number.isInteger(value.page) ? Math.max(0, Math.min(Math.ceil(pool.length / 6) - 1, value.page)) : 0 };
}
function choices(storage) {
  let value;
  try { value = JSON.parse(storage.getItem(fieldsKey) || 'null'); } catch (_) {}
  const result = { mode: record(value) && modes.includes(value.mode) ? value.mode : 'Outdoor', editing: !!(value && value.editing === true), modes: {} };
  if (record(value) && value.focusCourse === true) result.focusCourse = true;
  for (const mode of modes) {
    let fields = value && value.modes && value.modes[mode];
    if (!fields && mode === 'Outdoor' && value && value.modes) fields = value.modes.Indoor;
    if (value && !value.modes && mode !== 'Hangboard') fields = value;
    result.modes[mode] = fieldChoice(mode, fields);
  }
  return result;
}
function progressText(frame) {
  return [['Rep', 'rep', 'reps'], ['Step', 'step', 'steps'], ['Round', 'round', 'rounds']]
    .filter(([, a, b]) => frame[a] !== null && frame[b] !== null).map(([label, a, b]) => `${label} ${frame[a]}/${frame[b]}`).join(' · ');
}

export function liveView(storage) {
  const saved = isLiveTab(storage) ? snapshot(storage) : null;
  const now = Date.now();
  const age = saved ? now - saved.receivedAt : null;
  const frame = saved && age >= 0 && age < freshMs ? saved.frame : null;
  const config = choices(storage);
  const frameMode = saved && (saved.frame.mode === 'Indoor' ? 'Outdoor' : saved.frame.mode);
  const mode = config.editing && (config.mode !== 'Hangboard' || frameMode === 'Hangboard') ? config.mode : frameMode || 'Outdoor';
  const selected = config.modes[mode];
  const label = m => mode === 'Hangboard' && m[0] === 'done' ? 'Holds done' : mode === 'Hangboard' && m[0] === 'goal' ? 'Holds planned' : m[1];
  const save = next => storage.setItem(fieldsKey, JSON.stringify(next));
  const saveMode = changes => { const next = choices(storage); next.modes[mode] = { ...next.modes[mode], ...changes }; save(next); };
  const children = [text('Live', C.lime, { fontSize: '22px', fontWeight: 'bold' })];
  if (saved) children.push(text(`Last received ${new Date(saved.receivedAt).toLocaleTimeString()}${frame ? '' : ' · expired'}`, C.muted));
  if (frame) {
    const paused = frame.phase === 'paused';
    const detail = frame.exercise || (frame.mode === 'Hangboard' ? 'Awaiting hangboard exercise' : [frame.grade, frame.discipline].filter(Boolean).join(' · ') || 'Climb details unavailable');
    const remaining = frame.remainingMs !== null;
    const timer = remaining ? frame.remainingMs : frame.phaseMs !== null ? frame.phaseMs : frame.elapsedMs;
    children.push(text(`${profileNames[frameMode]} · ${frame.stage === 'Complete' ? (paused ? 'Complete · paused' : 'Complete') : paused ? 'Paused · timer frozen' : frame.phase === 'finished' ? 'Finished' : frame.stage || frame.phase}`, C.cyan),
      text(detail, C.ink, { fontSize: '22px', fontWeight: 'bold' }),
      text(remaining ? 'Remaining' : frame.phaseMs !== null ? 'Phase elapsed' : 'Elapsed', C.muted),
      text(timer === null ? 'Awaiting watch data' : clock(timer), C.lime, { fontSize: timer === null ? '24px' : '44px', fontWeight: 'bold' }),
      text(paused ? 'HR paused' : frame.heartRate === null ? 'HR unavailable' : `${Math.round(frame.heartRate)} bpm`, C.ink, { fontSize: '28px' }));
    if (frame.hrSource) children.push(text(`HR source · ${frame.hrSource === 'strap' ? 'Strap' : 'Watch'}`, C.muted));
    const progress = progressText(frame);
    if (progress) children.push(text(progress, C.cyan));
    if (frame.stage === 'Awaiting') children.push(text('Awaiting next step', C.muted));
    if (frame.partial) children.push(text('Partial measurements', C.muted));
    if (frame.map) {
      const course = frame.map.course, focused = config.focusCourse === true;
      let area = null;
      if (!course) {
        try { area = readArea(storage); } catch (_) { /* Cached terrain is optional. */ }
      }
      children.push(course ? liveTrackView(frame, saved.path || [], null, focused) : liveTrackView(frame, saved.path || [], area));
      if (!paused && frame.phase !== 'finished' && frame.map.fix && frame.at - frame.map.fixAt + age <= 15000) {
        const sun = daylight(frame.map.fix, now);
        if (sun) children.push(text('Daylight estimate · ' + sun.sunNext, C.cyan));
      }
      if (course) children.push(button(focused ? 'Show all' : 'Focus course', () => {
        try {
          const age = Date.now() - saved.receivedAt;
          if (!isLiveTab(storage) || age < 0 || age >= freshMs || storage.getItem(liveKey) !== saved.raw) return;
          const next = choices(storage);
          if ((next.focusCourse === true) !== focused) return;
          if (focused) delete next.focusCourse;
          else next.focusCourse = true;
          save(next);
        } catch (_) { /* Keep the current preference on storage failure. */ }
      }));
      children.push(livePinView(storage, frame, saved.receivedAt));
    }
    config.modes[frameMode].metrics.forEach(id => {
      const m = metrics.find(m => m[0] === id);
      const title = frame.mode === 'Hangboard' && id === 'done' ? 'Holds done' : frame.mode === 'Hangboard' && id === 'goal' ? 'Holds planned' : m[1];
      children.push(text(`${title} · ${m[2](frame[id])}`));
    });
  } else children.push(text(saved ? 'Connection stale' : 'Waiting for watch', C.cyan, { fontSize: '22px' }),
    text('Open a watch session and turn on Live phone. Keep this Live tab open with Zepp connected. Values appear after the next watch update.', C.muted));
  if (!config.editing) children.push(button('Customize fields', () => save({ ...choices(storage), mode, editing: true })));
  else {
    const pool = available(mode), pages = Math.ceil(pool.length / 6);
    children.push(text('Optional fields', C.cyan, { fontSize: '17px', marginTop: '16px' }),
      text(`${selected.metrics.length}/10 selected · ${profileNames[mode]} · saved on this phone`, C.muted),
      row(modes.filter(m => m !== 'Hangboard' || frameMode === m).map(m => button(profileNames[m] + ' fields', () => save({ ...choices(storage), mode: m, editing: true })))));
    selected.metrics.forEach((id, i) => {
      const m = metrics.find(m => m[0] === id), title = label(m);
      const move = delta => { const list = selected.metrics.slice(); [list[i], list[i + delta]] = [list[i + delta], list[i]]; saveMode({ metrics: list }); };
      children.push(text(title), row([
        ...(i ? [button('Up ' + title, () => move(-1))] : []),
        ...(i + 1 < selected.metrics.length ? [button('Down ' + title, () => move(1))] : []),
        button('Remove ' + title, () => saveMode({ metrics: selected.metrics.filter(value => value !== id) })),
      ]));
    });
    if (selected.metrics.length < 10) children.push(row(pool.slice(selected.page * 6, selected.page * 6 + 6).filter(m => !selected.metrics.includes(m[0])).map(m =>
      button('Add ' + label(m), () => saveMode({ metrics: selected.metrics.concat(m[0]) })))));
    children.push(row([...(selected.page ? [button('Previous fields', () => saveMode({ page: selected.page - 1 }))] : []),
      ...(selected.page + 1 < pages ? [button('More fields', () => saveMode({ page: selected.page + 1 }))] : [])]),
      button('Done', () => save({ ...choices(storage), editing: false })));
  }
  return View({ style: { backgroundColor: '#172330', borderRadius: '16px', padding: '18px', marginBottom: '14px' } }, children);
}
