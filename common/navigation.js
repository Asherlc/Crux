import { validFix, rangeTo } from './outdoor.js';

const RAD = Math.PI / 180;
const COLORS = { minor: 0x645442, major: 0x927553, context: 0x536479, pins: 0xff806f, trail: 0x55dce0, path: 0xc4ed76, target: 0xffd166, live: 0xffffff };
const wrap = degrees => ((degrees + 540) % 360) - 180;
const point = p => ({ lon: p[0], lat: p[1] });
const valid = p => Array.isArray(p) && validFix(point(p));
const elevation = n => Number.isFinite(n) ? n : null;
const clean = path => (Array.isArray(path) ? path : []).filter(valid).map(p => [p[0], p[1], elevation(p[2])]);
const distance = (a, b) => rangeTo(point(a), point(b)).metres;
const tracePath = session => clean((session.trace || []).map(p => [p[4], p[3], p[2]]));

export function formatDistance(metres) {
  if (!Number.isFinite(metres) || metres < 0) return '—';
  return metres < 1000 ? `${Math.round(metres)} m` : metres < 100000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres / 1000)} km`;
}

// Capture once on entering return mode; the caller persists this snapshot.
export function returnPath(session = {}) {
  const forward = [];
  const start = session.gps && session.gps.start;
  if (validFix(start)) forward.push([start.lon, start.lat, elevation(start.altitude)]);
  tracePath(session).forEach(p => {
    if (!forward.length || distance(forward[forward.length - 1], p) >= 5) forward.push(p);
  });
  return forward.reverse();
}

function local(p, origin) {
  return [wrap(p[0] - origin[0]) * Math.cos(origin[1] * RAD) * 111195,
    (p[1] - origin[1]) * 111195];
}

function nearest(path, fix) {
  if (!path.length || !fix) return null;
  const origin = [fix.lon, fix.lat];
  if (path.length === 1) return distance(origin, path[0]);
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const a = local(path[i - 1], origin), b = local(path[i], origin);
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(a[0] + t * dx, a[1] + t * dy));
  }
  return best;
}

// Track course is usable only after real movement in a recent, plausible segment.
function trackHeading(session, fix, elapsedSeconds) {
  const trace = session.trace || [];
  const last = trace[trace.length - 1];
  if (['paused', 'finished'].includes(session.phase) || !fix || !last || !Number.isFinite(last[0]) || !validFix({ lat: last[3], lon: last[4] }) || !Number.isFinite(elapsedSeconds)
      || elapsedSeconds < last[0] || elapsedSeconds - last[0] > 20) return null;
  // Heading needs two positions after the latest resume; never bridge a pause.
  const pauses = session.pauses || [];
  const resumedAt = pauses.reduce((latest, pause) => Math.max(latest, pause[1]), -Infinity);
  const endAt = session.startedAt + last[0] * 1000;
  if (pauses.length && (!Number.isFinite(endAt) || endAt <= resumedAt)) return null;
  const end = { lat: last[3], lon: last[4] };
  if (rangeTo(end, fix).metres > 30) return null;
  for (let i = trace.length - 2; i >= 0; i--) {
    const p = trace[i], seconds = last[0] - p[0];
    const start = { lat: p[3], lon: p[4] };
    if (!Number.isFinite(p[0]) || !validFix(start) || seconds <= 0 || seconds > 30
        || (pauses.length && session.startedAt + p[0] * 1000 <= resumedAt)) break;
    const range = rangeTo(start, end);
    if (range.metres >= 5) return range.metres / seconds >= 0.5 && range.metres / seconds <= 12 ? range.bearing : null;
  }
  return null;
}

export function navigation(session = {}, area = {}, fix = null, mode = 'track', cursor = 0, options = {}) {
  session = session || {};
  area = area || {};
  const trail = tracePath(session);
  const path = mode === 'approach' ? clean(area.approach)
    : mode === 'return' ? clean(session.returnPath) : trail;
  if (mode === 'approach' && options.reverseApproach) path.reverse();
  // Fix freshness is confirmed by the caller; never substitute a historical fix.
  fix = validFix(fix) ? { lat: fix.lat, lon: fix.lon } : null;
  cursor = Math.max(0, Math.min(path.length - 1, Math.floor(Number(cursor) || 0)));
  if (!Number.isFinite(cursor)) cursor = 0;
  if (fix && mode !== 'track') {
    while (cursor < path.length - 1 && rangeTo(fix, point(path[cursor])).metres <= 12) cursor++;
  }
  const target = mode === 'track' ? null : path[cursor] || null;
  const range = fix && target ? rangeTo(fix, point(target)) : null;
  let remaining = range ? range.metres : null;
  if (remaining !== null) for (let i = cursor + 1; i < path.length; i++) remaining += distance(path[i - 1], path[i]);
  const offTrackMetres = nearest(path, fix);
  const arrived = mode !== 'track' && !!range && cursor === path.length - 1 && range.metres <= 12;
  const cumulative = [0];
  for (let i = 1; i < path.length; i++) cumulative.push(cumulative[i - 1] + distance(path[i - 1], path[i]));
  const heights = path.map(p => p[2]).filter(n => n !== null);
  const min = heights.length ? heights.reduce((a, b) => Math.min(a, b)) : null;
  const max = heights.length ? heights.reduce((a, b) => Math.max(a, b)) : null;
  const profileGaps = [];
  if (mode === 'track') {
    let index = 0, gap = false;
    (session.trace || []).forEach(p => {
      if (!validFix({ lat: p[3], lon: p[4] })) { gap = true; return; }
      if (gap && index) profileGaps.push(index);
      index++;
      gap = false;
    });
  }
  let ascent = 0, descent = 0;
  for (let i = 1; i < path.length; i++) {
    if (profileGaps.includes(i) || path[i - 1][2] === null || path[i][2] === null) continue;
    const rise = path[i][2] - path[i - 1][2];
    ascent += Math.max(0, rise);
    descent += Math.max(0, -rise);
  }
  const profileSummary = heights.length ? `Elevation ${Math.round(min)}–${Math.round(max)} m` : 'No elevation data available';
  const totalDistance = cumulative[cumulative.length - 1] || 0;
  const outsideMap = offTrackMetres !== null && offTrackMetres > 250;
  const climbProgress = mode === 'track' || outsideMap ? null : !fix || !path.length ? null
    : arrived ? 1 : totalDistance ? Math.max(0, Math.min(1, (totalDistance - remaining) / totalDistance)) : 0;
  const heading = options.headingUp ? trackHeading(session, fix, options.elapsedSeconds) : null;
  const orientationLabel = heading !== null ? `Heading-up ${Math.round(heading) % 360}°` : options.headingUp ? 'North-up (no course)' : 'North-up';
  let contourPoints = 0;
  const contours = (Array.isArray(area.contours) ? area.contours : []).slice(0, 40)
    .filter(c => c && Number.isFinite(c.elevation) && Array.isArray(c.points)).map(c => {
      const points = clean(c.points.slice(0, Math.max(0, 560 - contourPoints)));
      contourPoints += points.length;
      return { elevation: c.elevation, points };
    });
  const contourHeights = contours.filter(c => c.points.length > 1).map(c => c.elevation);
  const contourSummary = contourHeights.length ? `Topo ${Math.round(Math.min(...contourHeights))}–${Math.round(Math.max(...contourHeights))} m` : '';
  const locationCount = trail.length;
  const hasContext = (area.routes || []).some(r => validFix(r.point)) || (area.lines || []).some(l => clean(l).length) || contourHeights.length > 0;
  const status = !path.length ? (mode === 'track' ? (hasContext ? 'Area overview' : 'No recorded track') : mode === 'return' ? 'No return track' : 'No approach path')
    : mode === 'track' ? 'Recorded track' : !fix ? 'Waiting for GPS' : arrived ? 'Arrived'
      : outsideMap ? 'Outside map' : offTrackMetres > 30 ? `Off track · ${formatDistance(offTrackMetres)} away` : `Waypoint ${cursor + 1} of ${path.length}`;
  const summary = mode === 'track' ? `${formatDistance(totalDistance)} · ${locationCount} locations`
    : !path.length ? 'No path available' : !fix ? `${path.length} waypoints` : `${formatDistance(range.metres)} · ${Math.round(range.bearing) % 360}° true`;
  return { path, cursor, status, summary, mode, fix, target, trail,
    lines: (area.lines || []).map(clean), pins: (area.routes || []).filter(r => validFix(r.point)).map(r => [r.point.lon, r.point.lat]),
    totalDistance, locationCount, outsideMap, ascent, descent, climbProgress, heading, orientationLabel, contours, contourSummary,
    distance: range ? range.metres : null, bearing: range ? range.bearing : null,
    remaining, offTrackMetres, offTrack: mode !== 'track' && offTrackMetres !== null && offTrackMetres > 30, arrived,
    cumulative, profileGaps, profileSummary, minElevation: min, maxElevation: max };
}

export function drawNavigation(canvas, model, profile = false) {
  const line = (a, b, color, width = 2) => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    let from = 0, to = 1;
    const edges = [[-dx, a[0] - 2], [dx, 325 - a[0]], [-dy, a[1] - 2], [dy, 203 - a[1]]];
    for (const edge of edges) {
      if (edge[0] === 0) { if (edge[1] < 0) return; }
      else {
        const t = edge[1] / edge[0];
        if (edge[0] < 0) from = Math.max(from, t); else to = Math.min(to, t);
        if (from > to) return;
      }
    }
    b = [a[0] + to * dx, a[1] + to * dy];
    a = [a[0] + from * dx, a[1] + from * dy];
    canvas.setPaint({ color, line_width: width });
    canvas.drawLine({ x1: Math.round(a[0]), y1: Math.round(a[1]), x2: Math.round(b[0]), y2: Math.round(b[1]) });
  };
  if (profile) {
    if (model.minElevation === null) return;
    const total = model.cumulative[model.cumulative.length - 1] || 1;
    const span = model.maxElevation - model.minElevation || 1;
    const plot = i => [14 + model.cumulative[i] / total * 300, 190 - (model.path[i][2] - model.minElevation) / span * 174];
    line([14, 16], [14, 190], COLORS.context, 1);
    line([14, 190], [314, 190], COLORS.context, 1);
    model.path.forEach((p, i) => {
      if (i && !(model.profileGaps || []).includes(i) && p[2] !== null && model.path[i - 1][2] !== null) line(plot(i - 1), plot(i), COLORS.path);
      if (p[2] !== null) line(plot(i), [plot(i)[0] + 1, plot(i)[1]], COLORS.path);
    });
    if (model.climbProgress !== null && model.climbProgress !== undefined) {
      const x = 14 + model.climbProgress * 300;
      line([x, 16], [x, 190], COLORS.target, 1);
    }
    return;
  }
  const live = model.fix ? [model.fix.lon, model.fix.lat] : null;
  // The selected path owns the viewport; remote overlays never shrink it.
  const all = model.path.length ? model.path.concat(live && !model.outsideMap ? [live] : [])
    : model.pins.concat(...model.lines, ...(model.contours || []).map(c => c.points), live ? [live] : []);
  if (!all.length) return;
  const origin = all[0];
  const angle = (model.heading || 0) * RAD;
  const rotate = p => { const xy = local(p, origin); return [xy[0] * Math.cos(angle) - xy[1] * Math.sin(angle), xy[0] * Math.sin(angle) + xy[1] * Math.cos(angle)]; };
  const coords = all.map(rotate);
  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  coords.forEach(p => { xmin = Math.min(xmin, p[0]); xmax = Math.max(xmax, p[0]); ymin = Math.min(ymin, p[1]); ymax = Math.max(ymax, p[1]); });
  const scale = Math.min(300 / Math.max(1, xmax - xmin), 178 / Math.max(1, ymax - ymin));
  const project = p => { const xy = rotate(p); return [164 + (xy[0] - (xmin + xmax) / 2) * scale, 103 - (xy[1] - (ymin + ymax) / 2) * scale]; };
  const stroke = (path, color, width) => path.forEach((p, i) => { if (i) line(project(path[i - 1]), project(p), color, width); });
  const marker = (p, color, size, cross) => {
    const q = project(p), x = q[0], y = q[1];
    if (x < 8 || x > 319 || y < 8 || y > 197) return;
    if (cross) { line([x - size, y], [x + size, y], color); line([x, y - size], [x, y + size], color); }
    else { line([x, y - size], [x + size, y], color); line([x + size, y], [x, y + size], color); line([x, y + size], [x - size, y], color); line([x - size, y], [x, y - size], color); }
  };
  (model.contours || []).forEach(c => stroke(c.points, c.elevation % 100 === 0 ? COLORS.major : COLORS.minor, c.elevation % 100 === 0 ? 2 : 1));
  model.lines.forEach(p => stroke(p, COLORS.context, 1));
  stroke(model.trail, COLORS.trail, 2);
  stroke(model.path, COLORS.path, 3);
  model.pins.forEach(p => marker(p, COLORS.pins, 3, false));
  if (model.target) marker(model.target, COLORS.target, 6, false);
  if (live) marker(live, COLORS.live, 4, true);
}
