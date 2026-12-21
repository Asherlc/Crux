import { profileNames } from '../common/activity.js';

export const liveKey = 'crux.live';
const fieldsKey = 'crux.liveFields';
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
  const hasSource = Object.prototype.hasOwnProperty.call(frame, 'hrSource');
  const hasFalls = names.some(k => fallKeys.includes(k));
  if (names.length !== keys.length + (hasSource ? 1 : 0) + (hasFalls ? fallKeys.length : 0) || !names.every(k => keys.includes(k) || k === 'hrSource' || fallKeys.includes(k)) || typeof frame.partial !== 'boolean'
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
  return { ...frame };
}
export function isLiveTab(storage) {
  try { const view = JSON.parse(storage.getItem('crux.view') || '{}'); return !!view && view.tab === 'Live'; }
  catch (_) { return false; }
}
function snapshot(storage, service) {
  try {
    const raw = storage.getItem(liveKey);
    if (service && service.liveSnapshot && service.liveSnapshot.raw === raw) return service.liveSnapshot;
    if (!raw || raw.length > 32768) return null;
    const value = JSON.parse(raw);
    if (!record(value) || !stamp(value.receivedAt) || !Object.keys(value).every(k => ['receivedAt', 'frame'].includes(k))) return null;
    const frame = validateLiveFrame(value.frame);
    if (frame.closed) return null;
    const saved = { raw, receivedAt: value.receivedAt, frame };
    if (service) service.liveSnapshot = saved;
    return saved;
  } catch (_) { return null; }
}
function cancelExpiry(service) {
  if (service.liveExpiry && typeof clearTimeout === 'function') {
    clearTimeout(service.liveExpiry.id);
    service.liveExpiry = null;
  }
}
export function clearLive(service) {
  cancelExpiry(service);
  service.liveSnapshot = null;
  try { if (service.settings.getItem(liveKey) != null) service.settings.removeItem(liveKey); } catch (_) {}
  try { service.settings.removeItem('crux.livePin'); } catch (_) {}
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
    const frame = validateLiveFrame(input);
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
    const value = { receivedAt: now, frame };
    const raw = JSON.stringify(value);
    if (raw.length > 32768) return { watching: false };
    storage.setItem(liveKey, raw);
    service.liveStartedAt = frame.startedAt; service.liveAt = frame.at;
    service.liveSnapshot = { ...value, raw };
    expireLive(service, raw, now);
    return { watching: true };
  } catch (_) { return { watching: false }; }
}

const C = { ink: '#dce5ef', muted: '#9aaaba', lime: '#b9f36b', cyan: '#72dce8' };
const text = (value, color = C.ink, style = {}) => Text({ style: { color, fontSize: '14px', lineHeight: '1.6', ...style } }, [String(value)]);
const button = (label, onClick) => Button({ label, onClick });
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
      Button({ label: 'Done', color: 'primary', onClick: () => save({ ...choices(storage), editing: false }) }));
  }
  return View({ style: { backgroundColor: '#172330', borderRadius: '16px', padding: '18px', marginBottom: '14px' } }, children);
}
