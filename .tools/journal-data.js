import { validFix } from '../common/outdoor.js';
import { pinKinds, validatePinDetails } from '../common/live-map.js';
import { memoPayload } from '../common/companion.js';
import { trackModel } from '../setting/track.js';
import { hangProgress } from '../common/hangboard.js';
import { pitchLabels, pitchRanges } from '../common/pitch-grades.js';

function check(ok, message) { if (!ok) throw new Error(message); }
const stamp = value => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;
const inWindow = (session, at) => stamp(at) && at >= session.startedAt && at <= session.finishedAt;
const paused = (session, at) => (session.pauses || []).some(p => at >= p[0] && at < p[1]);
const point = value => value && !Array.isArray(value) && validFix(value) ? { lat: value.lat, lon: value.lon } : null;
const text = (value, max = Infinity) => typeof value === 'string' ? value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, max) : '';

function validateSession(session) {
  check(session && typeof session === 'object' && !Array.isArray(session), 'Expected a finished Crux session object');
  check(['Outdoor', 'Boulder', 'Indoor', 'Hangboard'].includes(session.mode), 'Unsupported journal session mode');
  check(session.phase === 'finished' && !session.current && session.pausedAt == null, 'Journal requires a finished session');
  check(stamp(session.startedAt) && stamp(session.finishedAt) && session.finishedAt >= session.startedAt, 'Invalid session timestamp window');
  check(Array.isArray(session.attempts) && session.attempts.length <= 1000, 'Expected at most 1000 attempts');
  if (session.mode === 'Hangboard') check(session.attempts.length === 0 &&
    (session.gps?.pins === undefined || (Array.isArray(session.gps.pins) && session.gps.pins.length === 0)) &&
    hangProgress(session, session.finishedAt) !== null, 'Invalid Hangboard journal session');
  check(session.trace === undefined || (Array.isArray(session.trace) && session.trace.length <= 100000), 'Invalid or oversized session trace');
  check(session.pausedMs === undefined || (Number.isSafeInteger(session.pausedMs) && session.pausedMs >= 0 && session.pausedMs <= session.finishedAt - session.startedAt), 'Invalid session paused time');
  check(session.pauses === undefined || (Array.isArray(session.pauses) && session.pauses.length <= 10000), 'Invalid or oversized session pauses');
  let previous = session.startedAt;
  (session.pauses || []).forEach(p => {
    check(Array.isArray(p) && p.length === 2 && inWindow(session, p[0]) && inWindow(session, p[1]) && p[0] >= previous && p[1] >= p[0], 'Invalid session pause interval');
    previous = p[1];
  });
  let json;
  try { json = JSON.stringify(session); } catch (_) { throw new Error('Session must contain valid JSON data'); }
  check(json && json.length <= 2 * 1024 * 1024, 'Session exceeds 2 MiB size limit');
}

function time(session, at) { return inWindow(session, at) && !paused(session, at) ? at : null; }
function climbWindow(session, attempt) {
  return attempt && inWindow(session, attempt.startedAt) && inWindow(session, attempt.finishedAt) && attempt.finishedAt >= attempt.startedAt;
}

export function anchorsFor(session) {
  validateSession(session);
  const journal = session.journal || {};
  const anchors = [{ key: 'session', label: session.mode + ' session', at: session.startedAt, point: null, detail: text(journal.notes) }];
  if (session.mode === 'Hangboard') return anchors;
  const gps = session.gps || {};
  const start = point(gps.start);
  if (start) anchors.push({ key: 'start', label: 'Trailhead', at: time(session, gps.start.at), point: start, detail: '' });
  if (Array.isArray(gps.pins)) gps.pins.slice(0, 12).forEach((pin, index) => {
    const location = point(pin);
    if (!location) return;
    let details = null;
    try { details = validatePinDetails({ kind: pin.kind, name: pin.name, note: pin.note }); } catch (_) { /* Legacy unnamed pin. */ }
    const name = details ? ' · ' + details.name : '';
    const kind = details && pinKinds.includes(details.kind) ? details.kind : '';
    anchors.push({ key: 'pin:' + (index + 1), label: 'Pin ' + (index + 1) + name,
      at: time(session, pin.at), point: location, detail: [kind, details && details.note].filter(Boolean).join('\n') });
  });
  const ranges = session.mode === 'Outdoor' ? pitchRanges(session.attempts.map(attempt => attempt || {})) : [];
  session.attempts.forEach((attempt, index) => {
    if (!attempt || typeof attempt !== 'object' || Array.isArray(attempt)) return;
    const routes = journal.routes;
    const route = routes && Number.isInteger(attempt.routeIndex) && Object.prototype.hasOwnProperty.call(routes, attempt.routeIndex) ? routes[attempt.routeIndex] : null;
    const name = text(route && route.name, 160) || text(attempt.routeName, 160);
    const labels = session.mode === 'Outdoor' ? pitchLabels(attempt) : null;
    const linked = labels ? labels.map((grade, i) => `P${ranges[index].start + i} ${attempt.system} ${grade}`).join(' · ') : '';
    anchors.push({ key: 'climb:' + (index + 1), label: 'Climb ' + (index + 1) + (name ? ' · ' + name : '') + (labels ? ' · ' + ranges[index].label : ''),
      at: climbWindow(session, attempt) ? time(session, attempt.startedAt) : null, point: point(attempt.point),
      detail: [text(attempt.grade, 40), linked, text(attempt.style, 40), text(route && route.notes), text(attempt.beta)].filter(Boolean).join('\n') });
  });
  const model = trackModel(session);
  if (model) model.rows.forEach((row, index) => {
    if (!row || !point(row.geo)) return;
    const at = time(session, Math.round(session.startedAt + row.time * 1000));
    if (at !== null) anchors.push({ key: 'track:' + index, label: 'Track point ' + (index + 1), at, point: point(row.geo), detail: '' });
  });
  return anchors;
}

export function matchAnchor(session, anchors, at) {
  validateSession(session);
  check(Array.isArray(anchors), 'Expected journal anchors');
  if (time(session, at) === null) return 'session';
  let nearest = null;
  let distance = Infinity;
  // Without legacy pause locations, do not guess which side a GPS sample is on.
  if (!(session.pausedMs > 0 && session.pauses === undefined)) anchors.forEach(anchor => {
    if (!anchor || !/^track:\d+$/.test(anchor.key) || time(session, anchor.at) === null || !point(anchor.point)) return;
    const gap = Math.abs(anchor.at - at);
    const from = Math.min(anchor.at, at), to = Math.max(anchor.at, at);
    const crossesPause = (session.pauses || []).some(p => from < p[1] && to >= p[0]);
    if (gap <= 15000 && gap < distance && !crossesPause) { nearest = anchor.key; distance = gap; }
  });
  if (nearest) return nearest;
  for (let index = 0; index < session.attempts.length; index += 1) {
    const attempt = session.attempts[index];
    const key = 'climb:' + (index + 1);
    if (climbWindow(session, attempt) && at >= attempt.startedAt &&
        (at < attempt.finishedAt || (at === session.finishedAt && at === attempt.finishedAt)) && anchors.some(a => a && a.key === key)) return key;
  }
  return 'session';
}

export function memoItem(session, anchors, payload) {
  validateSession(session);
  check(Array.isArray(anchors), 'Expected journal anchors');
  check(payload && typeof payload === 'object' && !Array.isArray(payload), 'Expected a watch memo object');
  const memo = memoPayload(payload);
  check(memo.startedAt === session.startedAt, 'Watch memo belongs to another session');
  const key = memo.pin === 0 ? 'session' : 'pin:' + memo.pin;
  const pin = session.gps && Array.isArray(session.gps.pins) ? session.gps.pins[memo.pin - 1] : null;
  check(anchors.some(a => a && a.key === key) && (memo.pin === 0 || point(pin)), 'Watch memo pin slot does not exist');
  return { data: 'data:audio/opus;base64,' + memo.opus, name: memo.pin ? 'Pin ' + memo.pin + ' memo.opus' : 'Session memo.opus',
    at: memo.pin ? time(session, pin.at) : null, source: 'watch memo', key, note: '' };
}
