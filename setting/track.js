import { validFix, rangeTo } from '../common/outdoor.js';
import { locatedPauses } from '../common/navigation.js';

const PHASES = { approach: '#72dce8', prep: '#c7a5ff', climb: '#b9f36b', rest: '#90a4b7', descent: '#ff887a' };
const TRACK_PHASES = Object.keys(PHASES);
const knownPhase = phase => Object.prototype.hasOwnProperty.call(PHASES, phase);
const NEUTRAL = '#9aaaba';
const phaseColor = phase => PHASES[phase] || NEUTRAL;
const wrap = degrees => ((degrees + 540) % 360) - 180;
const minutes = seconds => `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;

function localProjector(locations) {
  const origin = locations[0];
  if (!origin) return null;
  const local = point => [wrap(point.lon - origin.lon) * Math.cos(origin.lat * Math.PI / 180), point.lat - origin.lat];
  const coords = locations.map(local);
  const xs = coords.map(point => point[0]), ys = coords.map(point => point[1]);
  const xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys), ymax = Math.max(...ys);
  const span = Math.max(xmax - xmin, ymax - ymin, 0.00001);
  return point => {
    const xy = local(point);
    return { x: 50 + (xy[0] - (xmin + xmax) / 2) / span * 84, y: 50 - (xy[1] - (ymin + ymax) / 2) / span * 84 };
  };
}

const measuredHR = value => Number.isFinite(value) && value > 0 && value <= 254 ? value : null;

function recordedRows(session, effort = false) {
  if (!session) return null;
  const spatial = ['Outdoor', 'Boulder'].includes(session.mode);
  if (!effort && !spatial) return null;
  const pauseLocationsKnown = locatedPauses(session);
  const raw = Array.isArray(session.trace) ? session.trace.slice(0, 240) : [];
  const seconds = Number.isFinite(session.finishedAt) && Number.isFinite(session.startedAt)
    ? Math.max(0, (session.finishedAt - session.startedAt) / 1000)
    : raw.reduce((max, p) => Array.isArray(p) && Number.isFinite(p[0]) ? Math.max(max, p[0]) : max, 0);
  const pauses = (Array.isArray(session.pauses) ? session.pauses : []).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] >= p[0])
    .map(p => [(p[0] - session.startedAt) / 1000, (p[1] - session.startedAt) / 1000]);
  const sources = effort && Array.isArray(session.trace) && Array.isArray(session.traceHrSources) && session.traceHrSources.length === session.trace.length
    ? session.traceHrSources : null;
  let previousTime = -1;
  const rows = raw.map((p, index) => {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || p[0] < 0 || p[0] > seconds || p[0] <= previousTime) return null;
    previousTime = p[0];
    if (pauses.some(pause => p[0] >= pause[0] && p[0] < pause[1])) return null;
    const recordedPhase = knownPhase((session.tracePhases || [])[index]) ? session.tracePhases[index] : 'recorded';
    const geo = { lat: p[3], lon: p[4] };
    const row = { time: p[0], geo: validFix(geo) && spatial ? geo : null,
      altitude: Number.isFinite(p[2]) ? p[2] : null, phase: recordedPhase };
    if (effort) {
      row.index = index;
      row.bpm = measuredHR(p[1]);
      const source = sources && Object.prototype.hasOwnProperty.call(sources, index) ? sources[index] : null;
      row.source = row.bpm !== null && (source === 'watch' || source === 'strap') ? source : null;
    }
    return row;
  });
  return { seconds, pauses, rows, pauseLocationsKnown };
}

export function effortProfile(session, phase = null) {
  if (!session || !Number.isFinite(session.startedAt) || !Number.isFinite(session.finishedAt)
      || !Number.isFinite(session.finishedAt - session.startedAt) || session.finishedAt < session.startedAt
      || (phase !== null && phase !== 'recorded' && !knownPhase(phase))) return null;
  const recorded = recordedRows(session, true);
  const samples = recorded.rows.filter(row => row && (phase === null || row.phase === phase)
    && (row.bpm !== null || row.altitude !== null));
  if (!samples.length) return null;
  let peak = -1, high = -1;
  samples.forEach((sample, index) => {
    if (sample.bpm !== null && (peak < 0 || sample.bpm > samples[peak].bpm)) peak = index;
    if (sample.altitude !== null && (high < 0 || sample.altitude > samples[high].altitude)) high = index;
  });
  return { seconds: recorded.seconds, samples, peak, high, pauseLocationsKnown: recorded.pauseLocationsKnown,
    truncated: Array.isArray(session.trace) && session.trace.length > 240 };
}

export function effortAttempt(session, sample) {
  if (!session || !sample || !['climb', 'recorded'].includes(sample.phase)
      || !Number.isFinite(session.startedAt) || !Number.isFinite(session.finishedAt) || !Number.isFinite(sample.time)
      || sample.time < 0 || !Array.isArray(session.attempts)) return -1;
  const at = session.startedAt + sample.time * 1000;
  if (!Number.isFinite(at) || at < session.startedAt || at > session.finishedAt || !locatedPauses(session)
      || (Array.isArray(session.pauses) && session.pauses.some(p => Array.isArray(p) && at >= p[0] && at < p[1]))) return -1;
  let found = -1;
  for (let i = 0; i < session.attempts.length; i++) {
    const attempt = session.attempts[i];
    if (!attempt || !Number.isFinite(attempt.startedAt) || !Number.isFinite(attempt.finishedAt)
        || attempt.startedAt < session.startedAt || attempt.finishedAt > session.finishedAt
        || attempt.finishedAt <= attempt.startedAt || at < attempt.startedAt || at > attempt.finishedAt) continue;
    if (found >= 0) return -1;
    found = i;
  }
  return found;
}

export function trackModel(session, phase = null) {
  if (phase !== null && !knownPhase(phase)) return null;
  const recorded = recordedRows(session);
  if (!recorded) return null;
  const isolated = phase !== null;
  const { seconds, pauses, pauseLocationsKnown } = recorded;
  const rows = isolated ? recorded.rows.map(row => row && row.phase === phase ? row : null) : recorded.rows;
  const interval = Number.isFinite(session.traceInterval) && session.traceInterval > 0 ? session.traceInterval : 5;
  const continuous = (a, b) => pauseLocationsKnown && a && b && b.time - a.time <= interval * 1.5
    && !pauses.some(p => a.time < p[1] && b.time > p[0]);
  const gps = rows.filter(p => p && p.geo);
  const heights = rows.filter(p => p && p.altitude !== null);
  const pins = (!isolated && session.gps && Array.isArray(session.gps.pins) ? session.gps.pins : []).filter(validFix).slice(0, 12);
  const routes = [];
  (!isolated && Array.isArray(session.attempts) ? session.attempts : []).forEach(a => {
    if (!a || !Number.isFinite(a.startedAt) || !Number.isFinite(a.finishedAt) || a.finishedAt < a.startedAt) return;
    const start = (a.startedAt - session.startedAt) / 1000, finish = (a.finishedAt - session.startedAt) / 1000;
    if (!Number.isFinite(start) || start < 0 || finish > seconds) return;
    const existing = Number.isInteger(a.routeIndex) ? routes.find(r => r.index === a.routeIndex) : null;
    if (existing) {
      existing.start = Math.min(existing.start, start); existing.finish = Math.max(existing.finish, finish);
      if (!existing.geo && validFix(a.point)) existing.geo = a.point;
      return;
    }
    routes.push({ index: a.routeIndex, start, finish, geo: validFix(a.point) ? a.point : null });
  });
  const routeCount = routes.length;
  const shownRoutes = routes.slice(0, 24);
  const trailhead = !isolated && session.gps && validFix(session.gps.start) ? session.gps.start : null;
  const locations = gps.map(p => p.geo).concat(pins, shownRoutes.filter(r => r.geo).map(r => r.geo), trailhead ? [trailhead] : []);
  if (!locations.length && !heights.length) return null;
  const project = localProjector(locations);
  const mapPoints = gps.map(p => ({ ...project(p.geo), color: phaseColor(p.phase), row: p }));
  const mapSegments = [], profileSegments = [];
  let metres = 0, ascent = 0, descent = 0;
  const min = heights.length ? Math.min(...heights.map(p => p.altitude)) : null;
  const max = heights.length ? Math.max(...heights.map(p => p.altitude)) : null;
  const profilePoint = p => ({ x: 6 + p.time / (seconds || 1) * 88, y: 88 - (p.altitude - min) / (max - min || 1) * 76 });
  rows.forEach((p, i) => {
    const before = rows[i - 1];
    if (!continuous(before, p)) return;
    if (before.geo && p.geo) {
      const range = rangeTo(before.geo, p.geo);
      if (range.metres <= Math.max(100, (p.time - before.time) * 15)) {
        mapSegments.push({ a: project(before.geo), b: project(p.geo), color: phaseColor(before.phase), before, after: p });
        metres += range.metres;
      }
    }
    if (before.altitude !== null && p.altitude !== null) {
      profileSegments.push({ a: profilePoint(before), b: profilePoint(p), color: phaseColor(before.phase), before, after: p });
      const rise = p.altitude - before.altitude;
      ascent += Math.max(0, rise); descent += Math.max(0, -rise);
    }
  });
  return { seconds, rows, gps, pins, routes: shownRoutes, routeCount, trailhead, project, mapPoints, mapSegments,
    heights, min, max, profilePoint, profileSegments, metres, ascent, descent, pauseLocationsKnown,
    phases: TRACK_PHASES.concat('recorded').filter(phase => rows.some(p => p && p.phase === phase)) };
}

const text = (value, color = '#dce5ef', style = {}) => Text({ style: { color, fontSize: '13px', lineHeight: '1.6', ...style } }, [String(value)]);
const panel = (height, children, square = false) => View({ style: { position: 'relative', height: `${height}px`, ...(square ? { width: `${height}px`, margin: '12px auto' } : { width: '100%', margin: '12px 0' }), backgroundColor: '#101a25', borderRadius: '12px', overflow: 'hidden' } }, children);
const dot = (p, color, size = '1.6%') => View({ style: { position: 'absolute', left: `${p.x}%`, top: `${p.y}%`, width: size, height: size, backgroundColor: color, borderRadius: '50%' } }, []);
const ring = p => View({ style: { position: 'absolute', left: `${p.x}%`, top: `${p.y}%`, width: '12px', height: '12px', border: '2px solid #ffffff', boxShadow: '0 0 0 2px #101a25', backgroundColor: 'transparent', borderRadius: '50%', transform: 'translate(-50%, -50%)', pointerEvents: 'none' } }, []);
const marker = (p, label, color) => text(label, color, { position: 'absolute', left: `${p.x}%`, top: `${p.y}%`, fontWeight: 'bold', fontSize: '12px', transform: 'translate(-50%, -50%)' });
function segment(a, b, color, weight = 1) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const style = { position: 'absolute', left: `${Math.min(a.x, b.x)}%`, top: `${Math.min(a.y, b.y)}%`, width: `${Math.max(0.6 * weight, Math.abs(dx))}%`, height: `${Math.max(0.6 * weight, Math.abs(dy))}%` };
  // A diagonal band joins opposite corners of the percentage-sized box at any panel width.
  if (Math.abs(dx) < 0.6 || Math.abs(dy) < 0.6) style.backgroundColor = color;
  else style.backgroundImage = `linear-gradient(to ${dx * dy > 0 ? 'top' : 'bottom'} right, transparent calc(50% - ${weight}px), ${color} calc(50% - ${weight}px), ${color} calc(50% + ${weight}px), transparent calc(50% + ${weight}px))`;
  return View({ style }, []);
}
const fixDot = point => View({ style: { position: 'absolute', left: `${point.x}%`, top: `${point.y}%`, width: '2.4%', height: '2.4%', transform: 'translate(-50%, -50%)', backgroundColor: '#b9f36b', border: '1px solid #ffffff', borderRadius: '50%' } }, []);

export function trackPhases(session) {
  const recorded = recordedRows(session);
  return recorded ? TRACK_PHASES.filter(phase => recorded.rows.some(row => row && row.phase === phase && (row.geo || row.altitude !== null))) : [];
}

export function trackView(session, phase = null, slot = null) {
  const m = trackModel(session, phase);
  if (!m) return null;
  const row = Number.isInteger(slot) && slot >= 0 ? m.rows[slot] : null;
  const selected = row && (row.altitude !== null || measuredHR(session.trace[slot][1]) !== null) ? row : null;
  const legend = m.phases.map(phase => text(`● ${phase === 'recorded' ? 'Recorded (phase unknown)' : phase}`, phaseColor(phase), { marginRight: '12px' }));
  const name = phase === 'prep' ? 'Preparation' : phase ? phase[0].toUpperCase() + phase.slice(1) : 'Session';
  const children = [text(`${name} terrain`, '#b9f36b', { fontSize: '20px', fontWeight: 'bold' }), text('Offline · GPS north-up · no online map')];
  if (m.project) {
    const map = m.mapSegments.map(s => segment(s.a, s.b, s.color));
    m.mapPoints.filter(p => !m.mapSegments.some(s => s.before === p.row || s.after === p.row)).forEach(p => map.push(dot(p, p.color)));
    m.pins.forEach(p => map.push(dot(m.project(p), '#c7a5ff', '2%')));
    m.routes.filter(r => r.geo).forEach(r => map.push(dot(m.project(r.geo), '#ff887a', '2%')));
    if (m.trailhead) map.push(marker(m.project(m.trailhead), 'T', '#72dce8'));
    if (m.gps.length) {
      const first = m.gps[0].geo, last = m.gps[m.gps.length - 1].geo;
      if (rangeTo(first, last).metres < 1) map.push(marker(m.project(first), 'S/E', '#b9f36b'));
      else { map.push(marker(m.project(first), 'S', '#b9f36b')); map.push(marker(m.project(last), 'E', '#ff887a')); }
    }
    const selectedPoint = selected && m.mapPoints.find(point => point.row === selected);
    if (selectedPoint) map.push(ring(selectedPoint));
    map.push(text('N ↑', '#9aaaba', { position: 'absolute', left: '4%', top: '1%' }));
    children.push(panel(240, map, true), text(`${m.gps.length} recorded ${m.gps.length === 1 ? 'location' : 'locations'} · ${Math.round(m.metres)} m connected track`), text(phase === null ? 'S start · E end · T trailhead · coral route · purple pin' : 'S first shown fix · E last shown fix'));
  } else children.push(text(phase === null ? 'No recorded GPS positions or pins.' : 'No recorded GPS positions in this phase.'));
  children.push(View({ style: { display: 'flex', flexDirection: 'row', flexWrap: 'wrap' } }, legend));
  children.push(text(phase === null ? 'Full-session elevation' : `${name} elevation · full wall time`, '#b9f36b', { fontSize: '17px', fontWeight: 'bold', marginTop: '14px' }));
  if (m.heights.length) {
    const graph = m.profileSegments.map(s => segment(s.a, s.b, s.color));
    m.heights.filter(p => !m.profileSegments.some(s => s.before === p || s.after === p)).forEach(p => graph.push(dot(m.profilePoint(p), phaseColor(p.phase))));
    m.routes.forEach(route => {
      [route.start, route.finish].forEach((time, i) => graph.push(View({ style: { position: 'absolute', left: `${6 + time / (m.seconds || 1) * 88}%`, top: '8%', height: '84%', width: '0.5%', backgroundColor: i ? '#ff887a' : '#72dce8', opacity: 0.65 } }, [])));
    });
    if (selected) {
      graph.push(View({ style: { position: 'absolute', left: `${6 + selected.time / (m.seconds || 1) * 88}%`,
        top: '8%', height: '84%', width: '1px', backgroundColor: '#ffffff', pointerEvents: 'none' } }, []));
      if (selected.altitude !== null) graph.push(ring(m.profilePoint(selected)));
    }
    children.push(text(`${Math.round(m.min)}–${Math.round(m.max)} m · ↑${Math.round(m.ascent)} ↓${Math.round(m.descent)} m measured`), panel(180, graph),
      View({ style: { display: 'flex', justifyContent: 'space-between' } }, [text('0m 0s'), text(minutes(m.seconds))]),
      text(phase === null ? 'Wall time includes pauses. Gaps stay open. Cyan route start · coral route finish.' : 'Full-session wall time. Only matching recorded phase samples are shown. Gaps stay open.'));
  } else children.push(text('No recorded elevation samples.'));
  if (!m.pauseLocationsKnown) children.push(text('Pause timing unavailable. Recorded points are shown without connections.'));
  if (m.routeCount > m.routes.length) children.push(text(`First ${m.routes.length} of ${m.routeCount} route markers shown.`));
  if (Array.isArray(session.trace) && session.trace.length > 240) children.push(text(phase === null ? 'Overview uses the first 240 trace rows.' : 'Phase view uses the first 240 trace rows.'));
  return View({ style: { backgroundColor: '#172330', borderRadius: '16px', padding: '18px', marginBottom: '14px' } }, children);
}

const LIVE_AREA_RADIUS = 2000;
const LIVE_PATH_LIMIT = 120;
const LIVE_APPROACH_LIMIT = 40;
const LIVE_FIX_AGE = 15000;
const direction = degrees => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(degrees / 45) % 8];

function livePoint(point) {
  return Array.isArray(point) && point.length >= 2 ? { lon: point[0], lat: point[1] } : null;
}

function localToAny(point, references) {
  return references.some(reference => {
    const range = rangeTo(reference, point);
    return range && range.metres <= LIVE_AREA_RADIUS;
  });
}

function downsample(points, limit) {
  if (points.length <= limit) return points.slice();
  const result = [];
  for (let index = 0; index < limit; index += 1) {
    result.push(points[Math.round(index * (points.length - 1) / (limit - 1))]);
  }
  return result;
}

export function liveTrackView(frame, path, area, focus = false) {
  const map = frame && frame.map;
  if (!map) return null;

  const frameAt = frame.at;
  const current = validFix(map.fix) && Number.isFinite(frameAt) && Number.isFinite(map.fixAt) &&
    frameAt >= map.fixAt && frameAt - map.fixAt <= LIVE_FIX_AGE ? map.fix : null;
  const course = current && frameAt - map.fixAt <= 5000 ? map.course : null;
  const coursePoints = course ? course.path.map(livePoint) : [];
  const focused = Boolean(course && focus);
  const points = [];
  const pathSegments = [];
  const rawPath = Array.isArray(path) ? path.slice(-LIVE_PATH_LIMIT) : [];
  let previous = null;
  rawPath.forEach(row => {
    if (!Array.isArray(row) || row.length < 3 || !Number.isFinite(row[0]) || !validFix({ lat: row[1], lon: row[2] })) {
      previous = null;
      return;
    }
    const point = { at: row[0], lat: row[1], lon: row[2] };
    points.push(point);
    if (previous && point.at > previous.at && point.at - previous.at <= 10000) {
      pathSegments.push({ a: previous, b: point });
    }
    previous = point;
  });

  const start = validFix(map.start) ? map.start : null;
  const pins = Array.isArray(map.pins) ? map.pins.filter(validFix).slice(0, 12) : [];
  const references = points.map(point => ({ lat: point.lat, lon: point.lon }));
  if (current) references.push(current);
  const routeRows = !course && area && Array.isArray(area.routes) ? area.routes.slice(0, 30) : [];
  const nearbyRoutes = routeRows.filter(route => route && validFix(route.point) && localToAny(route.point, references));
  const approachRows = !course && area && Array.isArray(area.approach) ? downsample(area.approach, LIVE_APPROACH_LIMIT) : [];
  const approachPoints = approachRows.map((row, index) => ({ index, point: livePoint(row) }))
    .filter(row => validFix(row.point) && localToAny(row.point, references));
  const approachSegments = [];
  for (let index = 1; index < approachPoints.length; index += 1) {
    const before = approachPoints[index - 1], after = approachPoints[index];
    if (after.index === before.index + 1) approachSegments.push({ a: before.point, b: after.point });
  }

  const locations = [];
  points.forEach(point => locations.push({ lat: point.lat, lon: point.lon }));
  if (current) locations.push(current);
  if (start) locations.push(start);
  pins.forEach(point => locations.push(point));
  nearbyRoutes.forEach(route => locations.push(route.point));
  approachPoints.forEach(row => locations.push(row.point));

  const project = localProjector(focused ? [current, ...coursePoints] : locations.concat(coursePoints));
  const inside = point => {
    if (!focused) return true;
    const p = project(point);
    return p.x >= 4 && p.x <= 96 && p.y >= 4 && p.y <= 96;
  };
  const shownPoints = points.filter(inside), shownPins = pins.filter(inside);
  const shownStart = start && inside(start) ? start : null;
  const shownSegments = pathSegments.filter(item => inside(item.a) && inside(item.b));
  const omitted = points.length - shownPoints.length + pins.length - shownPins.length + (start && !shownStart ? 1 : 0);

  const mapNodes = [];
  for (let i = 1; i < coursePoints.length; i++) {
    mapNodes.push(segment(project(coursePoints[i - 1]), project(coursePoints[i]), '#ffb86b', 3));
  }
  shownSegments.forEach(item => mapNodes.push(segment(project(item.a), project(item.b), '#72dce8')));
  const connected = [];
  shownSegments.forEach(item => connected.push(item.a, item.b));
  shownPoints.filter(point => !connected.includes(point)).forEach(point => mapNodes.push(dot(project(point), '#72dce8')));
  approachSegments.forEach(item => mapNodes.push(segment(project(item.a), project(item.b), '#f4c95d')));
  const fixPosition = current ? project(current) : null;
  const labelPosition = (point, dx, dy) => {
    const position = project(point);
    if (!fixPosition || Math.hypot(position.x - fixPosition.x, position.y - fixPosition.y) > 2.5) return position;
    return { x: Math.max(3.5, Math.min(96.5, position.x + dx)), y: Math.max(4, Math.min(96, position.y + dy)) };
  };
  nearbyRoutes.forEach((route, index) => mapNodes.push(marker(labelPosition(route.point, -5, 5), `R${index + 1}`, '#ff887a')));
  shownPins.forEach(point => {
    const index = pins.indexOf(point);
    const angle = index * Math.PI * 2 / Math.max(1, pins.length);
    mapNodes.push(marker(labelPosition(point, Math.cos(angle) * 5, Math.sin(angle) * 5), String(index + 1), '#c7a5ff'));
  });
  if (shownStart) mapNodes.push(marker(labelPosition(shownStart, -5, -5), 'T', '#72dce8'));
  if (course) {
    const target = coursePoints[course.target], label = labelPosition(target, 5, -5);
    mapNodes.push(marker(project(target), '◆', '#ffb86b'));
    mapNodes.push(marker({ x: Math.max(12, Math.min(88, label.x)), y: label.y }, 'NEXT', '#ffb86b'));
  }
  if (current) mapNodes.push(fixDot(fixPosition));
  mapNodes.push(text('N ↑', '#9aaaba', { position: 'absolute', left: '4%', top: '1%' }));

  const nextRoute = current ? nearbyRoutes.map((route, index) => ({ route, index, range: rangeTo(current, route.point) }))
    .filter(item => item.range && item.range.metres <= LIVE_AREA_RADIUS)
    .sort((a, b) => a.range.metres - b.range.metres)[0] : null;
  const children = [
    text(current ? 'CURRENT GPS FIX' : 'GPS UNAVAILABLE', current ? '#b9f36b' : '#ff887a', { fontSize: '19px', fontWeight: 'bold' }),
    text(current ? `${current.lat.toFixed(5)}, ${current.lon.toFixed(5)}` : 'Waiting for a fresh fix', current ? '#dce5ef' : '#9aaaba'),
    text('Live trail · offline · north-up', '#b9f36b', { fontSize: '18px', fontWeight: 'bold', marginTop: '10px' }),
  ];
  if (course) {
    const number = value => String(Math.round(value * 10) / 10);
    const signed = value => {
      const magnitude = Math.abs(value);
      return (value > 0 ? '+' : value < 0 ? '−' : '') +
        (magnitude > 0 && magnitude < 0.1 ? magnitude.toPrecision(1) : number(magnitude));
    };
    const offCourse = course.offTrackMetres > 20;
    children.push(text('Watch course · ' + ({ forward: 'Forward', reverse: 'Reverse', return: 'Return' })[course.direction], '#ffb86b', { fontSize: '16px', fontWeight: 'bold' }));
    if (offCourse) children.push(text(`Off course · ${number(course.offTrackMetres)} m deviation`, '#ff887a'));
    else {
      children.push(text(`${number(course.remaining)} m remaining · ${Math.round(course.progress * 100)}% progress${course.arrived ? ' · Arrived' : ''}`));
      const waypoint = course.waypoint;
      if (waypoint) children.push(text(`${waypoint.at ? 'At' : 'Next'} ${waypoint.name} · ${number(waypoint.metres)} m · ${waypoint.ascent === null ? 'ascent unavailable' : number(waypoint.ascent) + ' m planned ascent'}`));
      const hill = course.hill;
      if (hill) children.push(
        text(`Hill ${hill.number} · ${number(hill.remaining)} m planned remaining · ${signed(hill.change)} m change`),
        text(`${number(hill.percent)}% hill progress · ${signed(hill.grade)}% current grade · ${signed(hill.average)}% average grade`));
    }
    if (course.limited) children.push(text('Limited return course', '#ffb86b'));
    if (course.more) children.push(text('Course window · more points ahead', '#9aaaba'));
  }
  children.push(panel(240, mapNodes, true));
  children.push(View({ style: { display: 'flex', flexDirection: 'row', flexWrap: 'wrap' } }, [
    text('━ Track', '#72dce8', { marginRight: '12px' }),
    text('● Fix', '#b9f36b', { marginRight: '12px' }),
    text('T Start', '#72dce8', { marginRight: '12px' }),
    text('1–12 Pins', '#c7a5ff', { marginRight: '12px' }),
    ...(course ? [text('━ Watch course · NEXT target', '#ffb86b')] : [
      text('R1–R30 Routes', '#ff887a', { marginRight: '12px' }),
      text('━ Phone ref', '#f4c95d'),
    ]),
  ]));
  children.push(text(`${focused ? shownPoints.length + ' of ' : ''}${points.length} last sampled positions · gaps left open`));
  if (focused) children.push(text(omitted ? `Course focus · ${omitted} ${omitted === 1 ? 'point' : 'points'} outside view` : 'Course focus · watch course and current fix', '#9aaaba'));
  if (shownStart) children.push(text('T Trailhead from session GPS.'));
  if (shownPins.length) children.push(text(focused ?
    `${shownPins.length} saved pin${shownPins.length === 1 ? '' : 's'} · original pin numbers` :
    `${shownPins.length} saved pin${shownPins.length === 1 ? '' : 's'} numbered by display order.`));
  if (area && !course) {
    children.push(text(`Phone reference · ${typeof area.name === 'string' ? area.name : 'selected area'} · not turn guidance.`));
    if (!nearbyRoutes.length && !approachSegments.length) children.push(text('Area references outside approximately 2 km of track/current fix are omitted.'));
    if (nearbyRoutes.length) {
      const labels = nearbyRoutes.slice(0, 8).map((route, index) => `R${index + 1} ${String(route.name || 'Route').slice(0, 28)}`);
      children.push(text(labels.join(' · ')));
      if (nearbyRoutes.length > labels.length) children.push(text(`Showing ${labels.length} of ${nearbyRoutes.length} nearby area routes.`));
    }
    if (nextRoute) children.push(text(`Nearest area route reference: ${Math.round(nextRoute.range.metres)} m ${direction(nextRoute.range.bearing)} (approximate bearing).`));
    if (approachSegments.length) children.push(text('Approach line is a phone reference only, not turn guidance.'));
    const omitted = routeRows.length - nearbyRoutes.length;
    if (omitted > 0 && nearbyRoutes.length) children.push(text(`${omitted} area route references omitted outside approximately 2 km.`));
  }
  children.push(text('Approximate projection · last 120 samples · offline only.', '#9aaaba'));
  return View({ style: { backgroundColor: '#172330', borderRadius: '16px', padding: '18px', marginBottom: '14px' } }, children);
}
