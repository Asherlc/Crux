import { validFix, rangeTo } from '../common/outdoor.js';

const PHASES = { approach: '#72dce8', prep: '#c7a5ff', rest: '#90a4b7', climb: '#b9f36b', descent: '#ff887a' };
const NEUTRAL = '#9aaaba';
const phaseColor = phase => PHASES[phase] || NEUTRAL;
const wrap = degrees => ((degrees + 540) % 360) - 180;
const minutes = seconds => `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;

function trackModel(session) {
  if (!session || !['Outdoor', 'Boulder'].includes(session.mode)) return null;
  const raw = Array.isArray(session.trace) ? session.trace.slice(0, 240) : [];
  const seconds = Number.isFinite(session.finishedAt) && Number.isFinite(session.startedAt)
    ? Math.max(0, (session.finishedAt - session.startedAt) / 1000)
    : raw.reduce((max, p) => Array.isArray(p) && Number.isFinite(p[0]) ? Math.max(max, p[0]) : max, 0);
  const pauses = (Array.isArray(session.pauses) ? session.pauses : []).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] >= p[0])
    .map(p => [(p[0] - session.startedAt) / 1000, (p[1] - session.startedAt) / 1000]);
  let previousTime = -1;
  const rows = raw.map((p, index) => {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || p[0] < 0 || p[0] > seconds || p[0] <= previousTime) return null;
    previousTime = p[0];
    if (pauses.some(pause => p[0] >= pause[0] && p[0] < pause[1])) return null;
    const geo = { lat: p[3], lon: p[4] };
    return { time: p[0], geo: validFix(geo) ? geo : null, altitude: Number.isFinite(p[2]) ? p[2] : null,
      phase: PHASES[(session.tracePhases || [])[index]] ? session.tracePhases[index] : 'recorded' };
  });
  const interval = Number.isFinite(session.traceInterval) && session.traceInterval > 0 ? session.traceInterval : 5;
  const continuous = (a, b) => a && b && b.time - a.time <= interval * 1.5
    && !pauses.some(p => a.time < p[1] && b.time > p[0]);
  const gps = rows.filter(p => p && p.geo);
  const heights = rows.filter(p => p && p.altitude !== null);
  const pins = (session.gps && Array.isArray(session.gps.pins) ? session.gps.pins : []).filter(validFix).slice(0, 12);
  const routes = [];
  (Array.isArray(session.attempts) ? session.attempts : []).forEach(a => {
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
  const trailhead = session.gps && validFix(session.gps.start) ? session.gps.start : null;
  const locations = gps.map(p => p.geo).concat(pins, shownRoutes.filter(r => r.geo).map(r => r.geo), trailhead ? [trailhead] : []);
  if (!locations.length && !heights.length) return null;
  const origin = locations[0];
  let project = null;
  if (origin) {
    const local = p => [wrap(p.lon - origin.lon) * Math.cos(origin.lat * Math.PI / 180), p.lat - origin.lat];
    const coords = locations.map(local);
    const xs = coords.map(p => p[0]), ys = coords.map(p => p[1]);
    const xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys), ymax = Math.max(...ys);
    const span = Math.max(xmax - xmin, ymax - ymin, 0.00001);
    project = p => { const xy = local(p); return { x: 50 + (xy[0] - (xmin + xmax) / 2) / span * 84, y: 50 - (xy[1] - (ymin + ymax) / 2) / span * 84 }; };
  }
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
    heights, min, max, profilePoint, profileSegments, metres, ascent, descent,
    phases: Object.keys(PHASES).concat('recorded').filter(phase => rows.some(p => p && p.phase === phase)) };
}

const text = (value, color = '#dce5ef', style = {}) => Text({ style: { color, fontSize: '13px', lineHeight: '1.6', ...style } }, [String(value)]);
const panel = (height, children, square = false) => View({ style: { position: 'relative', height: `${height}px`, ...(square ? { width: `${height}px`, margin: '12px auto' } : { width: '100%', margin: '12px 0' }), backgroundColor: '#101a25', borderRadius: '12px', overflow: 'hidden' } }, children);
const dot = (p, color, size = '1.6%') => View({ style: { position: 'absolute', left: `${p.x}%`, top: `${p.y}%`, width: size, height: size, backgroundColor: color, borderRadius: '50%' } }, []);
const marker = (p, label, color) => text(label, color, { position: 'absolute', left: `${p.x}%`, top: `${p.y}%`, fontWeight: 'bold', fontSize: '12px', transform: 'translate(-50%, -50%)' });
function segment(a, b, color) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const style = { position: 'absolute', left: `${Math.min(a.x, b.x)}%`, top: `${Math.min(a.y, b.y)}%`, width: `${Math.max(0.6, Math.abs(dx))}%`, height: `${Math.max(0.6, Math.abs(dy))}%` };
  // A diagonal band joins opposite corners of the percentage-sized box at any panel width.
  if (Math.abs(dx) < 0.6 || Math.abs(dy) < 0.6) style.backgroundColor = color;
  else style.backgroundImage = `linear-gradient(to ${dx * dy > 0 ? 'top' : 'bottom'} right, transparent calc(50% - 1px), ${color} calc(50% - 1px), ${color} calc(50% + 1px), transparent calc(50% + 1px))`;
  return View({ style }, []);
}

export function trackView(session) {
  const m = trackModel(session);
  if (!m) return null;
  const legend = m.phases.map(phase => text(`● ${phase === 'recorded' ? 'Recorded (phase unknown)' : phase}`, phaseColor(phase), { marginRight: '12px' }));
  const children = [text('Session terrain', '#b9f36b', { fontSize: '20px', fontWeight: 'bold' }), text('Offline · GPS north-up · no online map')];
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
    map.push(text('N ↑', '#9aaaba', { position: 'absolute', left: '4%', top: '1%' }));
    children.push(panel(240, map, true), text(`${m.gps.length} recorded locations · ${Math.round(m.metres)} m connected track`), text('S start · E end · T trailhead · coral route · purple pin'));
  } else children.push(text('No recorded GPS positions or pins.'));
  children.push(View({ style: { display: 'flex', flexDirection: 'row', flexWrap: 'wrap' } }, legend));
  children.push(text('Full-session elevation', '#b9f36b', { fontSize: '17px', fontWeight: 'bold', marginTop: '14px' }));
  if (m.heights.length) {
    const graph = m.profileSegments.map(s => segment(s.a, s.b, s.color));
    m.heights.filter(p => !m.profileSegments.some(s => s.before === p || s.after === p)).forEach(p => graph.push(dot(m.profilePoint(p), phaseColor(p.phase))));
    m.routes.forEach(route => {
      [route.start, route.finish].forEach((time, i) => graph.push(View({ style: { position: 'absolute', left: `${6 + time / (m.seconds || 1) * 88}%`, top: '8%', height: '84%', width: '0.5%', backgroundColor: i ? '#ff887a' : '#72dce8', opacity: 0.65 } }, [])));
    });
    children.push(text(`${Math.round(m.min)}–${Math.round(m.max)} m · ↑${Math.round(m.ascent)} ↓${Math.round(m.descent)} m measured`), panel(180, graph),
      View({ style: { display: 'flex', justifyContent: 'space-between' } }, [text('0m 0s'), text(minutes(m.seconds))]),
      text('Wall time includes pauses. Gaps stay open. Cyan route start · coral route finish.'));
  } else children.push(text('No recorded elevation samples.'));
  if (m.routeCount > m.routes.length) children.push(text(`First ${m.routes.length} of ${m.routeCount} route markers shown.`));
  if (Array.isArray(session.trace) && session.trace.length > 240) children.push(text('Overview uses the first 240 trace rows.'));
  return View({ style: { backgroundColor: '#172330', borderRadius: '16px', padding: '18px', marginBottom: '14px' } }, children);
}
