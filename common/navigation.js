import { validFix, rangeTo } from './outdoor.js';

const RAD = Math.PI / 180;
const COLORS = { minor: 0x645442, major: 0x927553, context: 0x536479, trailContext: 0x668fe0, pins: 0xff806f, trail: 0x55dce0, road: 0xe0b35e, place: 0x89b8ff, temp: 0xff9b54, path: 0xc4ed76, target: 0xffd166, live: 0xffffff, section: 0x89b8ff, saved: 0xd5a7ff };
const LIGHT_COLORS = { minor: 0x85745e, major: 0x665039, context: 0x59697a, trailContext: 0x365fa0, pins: 0xa33424, trail: 0x00767b, road: 0x805b16, place: 0x245a94, temp: 0xac4d00, path: 0x3c6818, target: 0x8c5700, live: 0x18291f, section: 0x245a94, saved: 0x74418e };
const wrap = degrees => ((degrees + 540) % 360) - 180;
const point = p => ({ lon: p[0], lat: p[1] });
const valid = p => Array.isArray(p) && validFix(point(p));
const elevation = n => Number.isFinite(n) ? n : null;
const clean = path => (Array.isArray(path) ? path : []).filter(valid).map(p => [p[0], p[1], elevation(p[2])]);
const distance = (a, b) => rangeTo(point(a), point(b)).metres;
export function locatedPauses(session) {
  if (!session || typeof session !== 'object') return false;
  if (!(session.pausedMs > 0)) return true;
  if (!Number.isFinite(session.pausedMs)) return false;
  if (!Number.isFinite(session.startedAt) || !Array.isArray(session.pauses) || !session.pauses.length) return false;
  let total = 0, previousEnd = session.startedAt;
  for (const pause of session.pauses) {
    if (!Array.isArray(pause) || pause.length !== 2 || !Number.isFinite(pause[0]) || !Number.isFinite(pause[1])
        || pause[0] < previousEnd || pause[1] <= pause[0]
        || (Number.isFinite(session.finishedAt) && pause[1] > session.finishedAt)
        || (Number.isFinite(session.pausedAt) && pause[1] > session.pausedAt)) return false;
    total += pause[1] - pause[0];
    previousEnd = pause[1];
  }
  return total === session.pausedMs;
}

function recordedTrack(session = {}) {
  const rows = Array.isArray(session.trace) ? session.trace : [];
  const interval = Number.isFinite(session.traceInterval) && session.traceInterval > 0 ? session.traceInterval
    : Number.isFinite(session.startedAt) ? 5 : 10;
  const pauseLocationsKnown = locatedPauses(session);
  const path = [], gaps = [];
  let previous = null, pendingGap = false, gapBeforeFirst = false;
  rows.forEach(row => {
    const geo = row && Array.isArray(row) ? { lat: row[3], lon: row[4] } : null;
    if (!geo || !Number.isFinite(row[0]) || row[0] < 0 || !validFix(geo)) {
      if (path.length) pendingGap = true;
      else gapBeforeFirst = true;
      return;
    }
    const current = { at: row[0], point: [row[4], row[3], elevation(row[2])] };
    if (previous) {
      const elapsed = current.at - previous.at;
      if (!pauseLocationsKnown && session.pausedMs > 0) pendingGap = true;
      const pauses = Array.isArray(session.pauses) ? session.pauses : [];
      const startAt = Number.isFinite(session.startedAt) ? session.startedAt + previous.at * 1000 : null;
      const endAt = Number.isFinite(session.startedAt) ? session.startedAt + current.at * 1000 : null;
      const crossesPause = pauses.some(pause => Array.isArray(pause) && Number.isFinite(pause[0]) && Number.isFinite(pause[1])
        && (startAt === null || (startAt < pause[1] && endAt > pause[0])));
      if (elapsed <= 0 || elapsed > interval * 1.5 || crossesPause
          || distance(previous.point, current.point) > Math.max(100, elapsed * 15)) pendingGap = true;
    }
    if (pendingGap && path.length) gaps.push(path.length);
    path.push(current.point);
    previous = current;
    pendingGap = false;
  });
  return { path, gaps, gapBeforeFirst, trailingGap: pendingGap };
}

export function formatDistance(metres) {
  if (!Number.isFinite(metres) || metres < 0) return '—';
  return metres < 1000 ? `${Math.round(metres)} m` : metres < 100000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres / 1000)} km`;
}

// Capture once on entering return mode; the caller persists this snapshot.
export function returnPath(session = {}) {
  if (session.pausedMs > 0 && !locatedPauses(session)) return [];
  const recorded = recordedTrack(session);
  if (recorded.trailingGap) return [];
  const lastGap = recorded.gaps.length ? recorded.gaps[recorded.gaps.length - 1] : 0;
  const forward = recorded.path.slice(lastGap);
  const start = session.gps && session.gps.start;
  if (!recorded.gaps.length && !recorded.gapBeforeFirst && validFix(start)) {
    const trailhead = [start.lon, start.lat, elevation(start.altitude)];
    if (!forward.length) forward.unshift(trailhead);
    else if (distance(trailhead, forward[0]) < 5) forward[0] = trailhead;
    else forward.unshift(trailhead);
  }
  const filtered = [];
  forward.forEach(p => { if (!filtered.length || distance(filtered[filtered.length - 1], p) >= 5) filtered.push(p); });
  return filtered.reverse();
}

export function returnLimited(session = {}) {
  if (typeof session.returnLimited === 'boolean') return session.returnLimited;
  if (session.pausedMs > 0 && !locatedPauses(session)) return true;
  const track = recordedTrack(session);
  return track.gaps.length > 0 || track.gapBeforeFirst || track.trailingGap;
}

function local(p, origin) {
  return [wrap(p[0] - origin[0]) * Math.cos(origin[1] * RAD) * 111195,
    (p[1] - origin[1]) * 111195];
}

function nearestSegment(path, fix, gaps = null, cumulative = [0], preferredIndex = null, follow = false) {
  if (!path.length || !fix) return null;
  const origin = [fix.lon, fix.lat];
  if (path.length === 1) {
    const metres = distance(origin, path[0]);
    return { metres, index: 0, fraction: 0, along: 0, startMetres: metres, endMetres: metres };
  }
  const active = preferredIndex === null ? null : Math.max(0, Math.min(path.length - 2, preferredIndex > 0 ? preferredIndex - 1 : 0));
  const from = follow ? Math.max(0, active - 1) : 0;
  const to = follow ? Math.min(path.length - 2, active + 8) : path.length - 2;
  let best = null, current = null, adjacent = null;
  for (let i = 1; i < path.length; i++) {
    const index = i - 1;
    if (index < from || index > to || (gaps && gaps.has(i))) continue;
    if (follow && cumulative[index] - cumulative[active] > 200) continue;
    const a = local(path[i - 1], origin), b = local(path[i], origin);
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const rawT = -(a[0] * dx + a[1] * dy) / (dx * dx + dy * dy || 1);
    const t = Math.max(0, Math.min(1, rawT));
    const metres = Math.hypot(a[0] + t * dx, a[1] + t * dy);
    const candidate = { metres, index, fraction: t, along: cumulative[index] + (cumulative[i] - cumulative[index]) * t,
      startMetres: Math.hypot(a[0], a[1]), endMetres: Math.hypot(b[0], b[1]), inside: rawT >= 0 && rawT <= 1 };
    if (index === active) current = candidate;
    if (index === active + 1) adjacent = candidate;
    if (!best || metres < best.metres - 0.01 || (Math.abs(metres - best.metres) <= 0.01 && index < best.index)) best = candidate;
  }
  if (follow && current && current.inside && current.metres <= 12) {
    const leaving = current.fraction >= 1 && adjacent && adjacent.metres < current.metres && adjacent.metres <= 12;
    if (!leaving) return current;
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
  const recorded = recordedTrack(session);
  const trail = recorded.path;
  const path = mode === 'approach' ? clean(area.approach)
    : mode === 'return' ? clean(session.returnPath) : trail;
  const reversed = mode === 'approach' && options.reverseApproach === true;
  if (reversed) path.reverse();
  // Fix freshness is confirmed by the caller; never substitute a historical fix.
  fix = validFix(fix) ? { lat: fix.lat, lon: fix.lon } : null;
  cursor = Math.max(0, Math.min(path.length - 1, Math.floor(Number(cursor) || 0)));
  if (!Number.isFinite(cursor)) cursor = 0;
  const trailGaps = recorded.gaps;
  const pathGaps = mode === 'track' ? trailGaps : [];
  const gapSet = new Set(pathGaps);
  const cumulative = [0];
  let totalDistance = 0, totalAscent = 0, ascentKnown = !path.length || path[0][2] !== null;
  const cumulativeAscent = [ascentKnown ? 0 : null];
  for (let i = 1; i < path.length; i++) {
    if (gapSet.has(i)) ascentKnown = false;
    else {
      totalDistance += distance(path[i - 1], path[i]);
      if (path[i - 1][2] === null || path[i][2] === null) ascentKnown = false;
      if (ascentKnown) totalAscent += Math.max(0, path[i][2] - path[i - 1][2]);
    }
    cumulative.push(totalDistance);
    cumulativeAscent.push(ascentKnown ? totalAscent : null);
  }
  let routeProjection = nearestSegment(path, fix, gapSet, cumulative,
    options.join === true || options.follow !== true ? null : cursor, options.follow === true && options.join !== true);
  if (mode !== 'track' && routeProjection && routeProjection.metres <= 20) {
    const step = routeProjection.fraction >= 0.999 ? 2 : 1;
    const projectedCursor = Math.min(path.length - 1, routeProjection.index + step);
    if (options.join === true) cursor = projectedCursor;
    else if (options.follow === true) cursor = Math.max(cursor, projectedCursor);
  }
  if (fix && mode !== 'track' && options.join !== true && options.follow !== true && cursor < path.length - 1
      && rangeTo(fix, point(path[cursor])).metres <= 12) {
    cursor++;
  }
  const target = mode === 'track' ? null : path[cursor] || null;
  const range = fix && target ? rangeTo(fix, point(target)) : null;
  let remaining = range ? range.metres : null;
  if (remaining !== null) remaining += Math.max(0, cumulative[cumulative.length - 1] - cumulative[cursor]);
  const offTrackMetres = routeProjection ? routeProjection.metres : null;
  const arrived = mode !== 'track' && !!range && cursor === path.length - 1 && range.metres <= 12;
  const heights = path.map(p => p[2]).filter(n => n !== null);
  const min = heights.length ? heights.reduce((a, b) => Math.min(a, b)) : null;
  const max = heights.length ? heights.reduce((a, b) => Math.max(a, b)) : null;
  const profileGaps = pathGaps.slice();
  let ascent = 0, descent = 0;
  for (let i = 1; i < path.length; i++) {
    if (gapSet.has(i) || path[i - 1][2] === null || path[i][2] === null) continue;
    const rise = path[i][2] - path[i - 1][2];
    ascent += Math.max(0, rise);
    descent += Math.max(0, -rise);
  }
  const sourceWaypoints = mode === 'approach' && Array.isArray(area.waypoints) ? area.waypoints : [];
  const waypoints = sourceWaypoints.map(waypoint => {
    const index = reversed ? path.length - 1 - waypoint.index : waypoint.index;
    return { index, name: waypoint.name, alert: waypoint.alert,
      metres: cumulative[index], ascent: cumulativeAscent[index] };
  }).sort((a, b) => a.index - b.index);
  let atWaypoint = null, nextWaypoint = null;
  const onPath = !!fix && routeProjection && routeProjection.metres <= 20;
  if (mode === 'approach' && onPath) {
    atWaypoint = waypoints.find(waypoint => ((waypoint.index === routeProjection.index && routeProjection.startMetres <= 12)
      || (waypoint.index === routeProjection.index + 1 && routeProjection.endMetres <= 12))
      && Math.abs(routeProjection.along - cumulative[waypoint.index]) <= 12) || null;
    nextWaypoint = atWaypoint || waypoints.find(waypoint => cumulative[waypoint.index] >= routeProjection.along - 0.01) || null;
    if (nextWaypoint) {
      const metres = atWaypoint ? 0 : Math.max(0, cumulative[nextWaypoint.index] - routeProjection.along);
      let gain = null;
      if (atWaypoint && path[nextWaypoint.index][2] !== null) gain = 0;
      else if (routeProjection.index < path.length - 1 && nextWaypoint.index > routeProjection.index) {
        const first = path[routeProjection.index][2], second = path[routeProjection.index + 1][2];
        if (first !== null && second !== null) {
          let height = first + (second - first) * routeProjection.fraction;
          gain = 0;
          for (let i = routeProjection.index + 1; i <= nextWaypoint.index; i++) {
            if (path[i][2] === null) { gain = null; break; }
            gain += Math.max(0, path[i][2] - height);
            height = path[i][2];
          }
        }
      } else if (nextWaypoint.index === 0 && path[0][2] !== null) gain = 0;
      nextWaypoint = { index: nextWaypoint.index, name: nextWaypoint.name, alert: nextWaypoint.alert, metres, ascent: gain };
    }
  }
  const profileSummary = heights.length ? `Elevation ${Math.round(min)}–${Math.round(max)} m` : 'No elevation data available';
  totalDistance = cumulative[cumulative.length - 1] || 0;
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
  const places = Array.isArray(area.places) ? area.places : [];
  const lineLabels = Array.isArray(area.lineLabels) ? area.lineLabels : [];
  const hasContext = (area.routes || []).some(r => validFix(r.point)) || (area.lines || []).some(l => clean(l).length)
    || places.some(place => place && validFix(place.point)) || contourHeights.length > 0;
  const status = !path.length ? (mode === 'track' ? (hasContext ? 'Area overview' : 'No recorded track') : mode === 'return' ? 'No return track' : 'No approach path')
    : mode === 'track' ? 'Recorded track' : !fix ? 'Waiting for GPS' : arrived ? 'Arrived'
      : outsideMap ? 'Outside map' : offTrackMetres > 20 ? `Off track · ${formatDistance(offTrackMetres)} away` : `Waypoint ${cursor + 1} of ${path.length}`;
  const summary = mode === 'track' ? `${formatDistance(totalDistance)} · ${locationCount} locations`
    : !path.length ? 'No path available' : !fix ? `${path.length} waypoints` : `${formatDistance(range.metres)} · ${Math.round(range.bearing) % 360}° true`;
  return { path, cursor, status, summary, mode, fix, target, trail,
    lines: (area.lines || []).map(clean), lineLabels, places,
    pins: (area.routes || []).filter(r => validFix(r.point)).map(r => [r.point.lon, r.point.lat]),
    totalDistance, locationCount, outsideMap, ascent, descent, climbProgress, heading, orientationLabel, contours, contourSummary,
    distance: range ? range.metres : null, bearing: range ? range.bearing : null,
    remaining, offTrackMetres, offTrack: mode !== 'track' && offTrackMetres !== null && offTrackMetres > 20, arrived,
    cumulative, profileGaps, trailGaps, profileSummary, minElevation: min, maxElevation: max,
    sections: waypoints, nextWaypoint, atWaypoint,
    returnLimited: returnLimited(session), projection: routeProjection };
}

export function drawNavigation(canvas, model, profile = false, viewport = {}, appearance = {}) {
  const line = (a, b, color, width = 2) => {
    if (![...a, ...b].every(Number.isFinite)) return;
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
    const segment = { x1: Math.round(a[0]), y1: Math.round(a[1]), x2: Math.round(b[0]), y2: Math.round(b[1]) };
    canvas.drawLine(segment);
    return segment;
  };
  const sections = (Array.isArray(model.sections) ? model.sections : []).slice(0, 24)
    .filter(section => section && typeof section.name === 'string' && section.name.trim() &&
      Number.isInteger(section.index) && valid(model.path[section.index]));
  const trailGaps = new Set(model.trailGaps || []);
  if (profile) {
    if (model.minElevation === null) return null;
    const total = model.cumulative[model.cumulative.length - 1] || 1;
    const span = model.maxElevation - model.minElevation || 1;
    const plot = i => [14 + model.cumulative[i] / total * 300, 190 - (model.path[i][2] - model.minElevation) / span * 174];
    const gaps = new Set(model.profileGaps || []);
    if (model.mode === 'track') trailGaps.forEach(index => gaps.add(index));
    line([14, 16], [14, 190], COLORS.context, 1);
    line([14, 190], [314, 190], COLORS.context, 1);
    model.path.forEach((p, i) => {
      if (i && !gaps.has(i) && p[2] !== null && model.path[i - 1][2] !== null) line(plot(i - 1), plot(i), COLORS.path);
      if (p[2] !== null) line(plot(i), [plot(i)[0] + 1, plot(i)[1]], COLORS.path);
    });
    sections.forEach(section => {
      const x = 14 + model.cumulative[section.index] / total * 300;
      line([x, 184], [x, 198], COLORS.section, 2);
    });
    if (model.climbProgress !== null && model.climbProgress !== undefined) {
      const x = 14 + model.climbProgress * 300;
      line([x, 16], [x, 190], COLORS.target, 1);
    }
    return null;
  }
  appearance = appearance || {};
  const colors = appearance.light === true ? LIGHT_COLORS : COLORS;
  const contextLines = appearance.style === 'Topo' ? [] : model.lines;
  const contours = appearance.style === 'Landscape' ? [] : model.contours || [];
  const live = model.fix && validFix(model.fix) ? [model.fix.lon, model.fix.lat] : null;
  const savedPins = (Array.isArray(model.savedPins) ? model.savedPins : []).filter(valid).slice(0, 12);
  // The selected path owns the viewport; remote overlays never shrink it.
  const mapTarget = model.mapTarget && model.mapTarget.point && validFix(model.mapTarget.point)
    ? [model.mapTarget.point.lon, model.mapTarget.point.lat] : null;
  const targetFocus = model.mode === 'track' && mapTarget;
  const nearbyTrack = targetFocus ? model.path.slice(-12).filter(p => valid(p)
    && distance(p, live || mapTarget) <= 160) : [];
  const places = (appearance.style !== 'Topo' && Array.isArray(model.places) ? model.places : []).filter(place => place && validFix(place.point)).slice(0, 24);
  const all = targetFocus ? [mapTarget, ...(live ? [live] : []), ...nearbyTrack]
    : model.path.length ? model.path.concat(live && !model.outsideMap ? [live] : [])
      : model.pins.concat(...contextLines, ...contours.map(c => c.points), places.map(place => [place.point.lon, place.point.lat]), savedPins, live ? [live] : []);
  if (!all.length) return null;
  const origin = all[0];
  const angle = (model.heading || 0) * RAD;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const rotate = p => { const xy = local(p, origin); return [xy[0] * cos - xy[1] * sin, xy[0] * sin + xy[1] * cos]; };
  const coords = all.map(rotate);
  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  coords.forEach(p => { xmin = Math.min(xmin, p[0]); xmax = Math.max(xmax, p[0]); ymin = Math.min(ymin, p[1]); ymax = Math.max(ymax, p[1]); });
  if (targetFocus) {
    const focus = rotate(mapTarget);
    const centerX = live ? (xmin + xmax) / 2 : focus[0], centerY = live ? (ymin + ymax) / 2 : focus[1];
    const halfX = Math.max(100, Math.abs(xmin - centerX) + 30, Math.abs(xmax - centerX) + 30);
    const halfY = Math.max(100, Math.abs(ymin - centerY) + 30, Math.abs(ymax - centerY) + 30);
    xmin = centerX - halfX; xmax = centerX + halfX; ymin = centerY - halfY; ymax = centerY + halfY;
  }
  const scale = Math.min(300 / Math.max(1, xmax - xmin), 178 / Math.max(1, ymax - ymin));
  const overview = p => { const xy = rotate(p); return [164 + (xy[0] - (xmin + xmax) / 2) * scale, 103 - (xy[1] - (ymin + ymax) / 2) * scale]; };
  const inside = p => p[0] >= 8 && p[0] <= 319 && p[1] >= 8 && p[1] <= 197;
  viewport = viewport || {};
  const zoom = [1, 2, 4, 8, 16, 32].includes(viewport.zoom) ? viewport.zoom : 1;
  const panX = Number.isFinite(viewport.panX) ? viewport.panX : 0;
  const panY = Number.isFinite(viewport.panY) ? viewport.panY : 0;
  const liveAnchor = live && !model.outsideMap ? overview(live) : null;
  const anchor = liveAnchor && inside(liveAnchor) ? liveAnchor : valid(model.target) ? overview(model.target) : [164, 103];
  const screenAnchor = viewport.centerLive === true && zoom > 1 && liveAnchor && inside(liveAnchor) ? [164, 103] : anchor;
  const project = p => {
    const xy = overview(p);
    return [screenAnchor[0] + (xy[0] - anchor[0]) * zoom + panX, screenAnchor[1] + (xy[1] - anchor[1]) * zoom + panY];
  };
  const lineLabels = new Map((appearance.style !== 'Topo' && Array.isArray(model.lineLabels) ? model.lineLabels : [])
    .filter(item => item && Number.isInteger(item.index) && typeof item.name === 'string' && ['Trail', 'Road'].includes(item.kind))
    .map(item => [item.index, item]));
  const guidance = typeof canvas.drawText === 'function' && (lineLabels.size || places.length || mapTarget) ? [] : null;
  const stroke = (path, color, width, gaps = null, segments = null) => {
    let previous = null;
    path.forEach((p, index) => {
      if (!valid(p)) { previous = null; return; }
      const xy = project(p);
      if (previous && (!gaps || !gaps.has(index))) {
        const segment = line(previous, xy, color, width);
        if (segments && segment) segments.push(segment);
      }
      previous = xy;
    });
  };
  const markerPoints = [];
  const marker = (p, color, size, shape) => {
    const q = project(p), x = q[0], y = q[1];
    if (!inside(q)) return;
    markerPoints.push({ x, y, radius: size + 2 });
    if (shape === 'cross') { line([x - size, y], [x + size, y], color); line([x, y - size], [x, y + size], color); }
    else if (shape === 'square') {
      line([x - size, y - size], [x + size, y - size], color);
      line([x + size, y - size], [x + size, y + size], color);
      line([x + size, y + size], [x - size, y + size], color);
      line([x - size, y + size], [x - size, y - size], color);
    } else { line([x, y - size], [x + size, y], color); line([x + size, y], [x, y + size], color); line([x, y + size], [x - size, y], color); line([x - size, y], [x, y - size], color); }
  };
  contours.forEach(c => stroke(c.points, c.elevation % 100 === 0 ? colors.major : colors.minor, c.elevation % 100 === 0 ? 2 : 1));
  (Array.isArray(contextLines) ? contextLines : []).forEach((p, index) => {
    const label = lineLabels.get(index);
    stroke(p, label ? label.kind === 'Trail' ? colors.trailContext : colors.road : colors.context, 1);
  });
  stroke(model.trail, colors.trail, 2, trailGaps, guidance);
  stroke(model.path, colors.path, 3, model.mode === 'track' ? trailGaps : null, guidance);
  model.pins.forEach(p => marker(p, colors.pins, 3));
  places.forEach(place => marker([place.point.lon, place.point.lat], colors.place, 4, 'square'));
  savedPins.forEach(p => marker(p, colors.saved, 4, 'square'));
  sections.forEach(section => marker(model.path[section.index], colors.section, 4, 'square'));
  if (model.target) marker(model.target, colors.target, 6);
  if (mapTarget) marker(mapTarget, colors.temp, 7);
  if (live) marker(live, colors.live, 4, 'cross');
  if (typeof canvas.drawText === 'function') {
    const candidates = [];
    const seen = new Set();
    const labelName = (kind, name) => {
      const type = typeof kind === 'string' ? kind.trim() : '';
      const title = typeof name === 'string' ? name.trim() : '';
      return !title || !type || title.toLowerCase().includes(type.toLowerCase()) ? title || type : `${type} ${title}`;
    };
    const addText = (q, value) => {
      if (!q || typeof value !== 'string' || !value.trim()) return;
      const cleanName = Array.from(value.replace(/[\x00-\x1f\x7f]/g, '').trim());
      if (!cleanName.length) return;
      const text = cleanName.length > 18 ? cleanName.slice(0, 17).join('') + '…' : cleanName.join('');
      const key = text.toLowerCase();
      if (inside(q) && !seen.has(key)) { seen.add(key); candidates.push({ q, text }); }
    };
    const addLabel = (p, value) => { if (valid(p)) addText(project(p), value); };
    if (mapTarget && model.mapTarget) addLabel(mapTarget, labelName(model.mapTarget.kind, model.mapTarget.name));
    const lineMidpoint = path => {
      let best = null, bestOffset = Infinity, bestLength = 0;
      const middle = (path.length - 2) / 2;
      for (let index = 1; index < path.length; index++) {
        if (!valid(path[index - 1]) || !valid(path[index])) continue;
        const a = project(path[index - 1]), b = project(path[index]);
        const dx = b[0] - a[0], dy = b[1] - a[1];
        let from = 0, to = 1;
        for (const [p, q] of [[-dx, a[0] - 8], [dx, 319 - a[0]], [-dy, a[1] - 8], [dy, 197 - a[1]]]) {
          if (p === 0) { if (q < 0) { from = 1; to = 0; break; } }
          else {
            const t = q / p;
            if (p < 0) from = Math.max(from, t); else to = Math.min(to, t);
            if (from > to) break;
          }
        }
        if (from > to) continue;
        const length = Math.hypot(dx * (to - from), dy * (to - from));
        const offset = Math.abs(index - 1 - middle);
        if (length >= 4 && (offset < bestOffset || offset === bestOffset && length > bestLength)) {
          best = [a[0] + dx * (from + to) / 2, a[1] + dy * (from + to) / 2];
          bestOffset = offset; bestLength = length;
        }
      }
      return best;
    };
    lineLabels.forEach((item, index) => {
      const path = model.lines[index];
      if (path && path.length) addText(lineMidpoint(path), labelName(item.kind, item.name));
    });
    places.forEach(place => addLabel([place.point.lon, place.point.lat], labelName(place.kind, place.name)));
    const boxes = [];
    const intersects = (a, b) => a.x1 < b.x2 + 3 && a.x2 + 3 > b.x1 && a.y1 < b.y2 + 3 && a.y2 + 3 > b.y1;
    const crossesGuidance = (box, segment) => {
      const left = box.x1 - 4.5, right = box.x2 + 4.5, top = box.y1 - 4.5, bottom = box.y2 + 4.5;
      if (Math.max(segment.x1, segment.x2) < left || Math.min(segment.x1, segment.x2) > right ||
          Math.max(segment.y1, segment.y2) < top || Math.min(segment.y1, segment.y2) > bottom) return false;
      const dx = segment.x2 - segment.x1, dy = segment.y2 - segment.y1;
      const side = (x, y) => dx * (y - segment.y1) - dy * (x - segment.x1);
      const a = side(left, top), b = side(right, top), c = side(right, bottom), d = side(left, bottom);
      return Math.min(a, b, c, d) <= 0 && Math.max(a, b, c, d) >= 0;
    };
    for (const item of candidates) {
      if (boxes.length >= 5) break;
      const width = item.text.length * 7, height = 14;
      const positions = [[item.q[0] + 8, item.q[1] - height - 3], [item.q[0] + 8, item.q[1] + 8],
        [item.q[0] - width - 8, item.q[1] - height - 3], [item.q[0] - width - 8, item.q[1] + 8]];
      let box = null, fallback = null;
      for (const [x, y] of positions) {
        const candidate = { x1: x, x2: x + width, y1: y, y2: y + height };
        if (candidate.x1 < 3 || candidate.x2 > 324 || candidate.y1 < 8 || candidate.y2 > 198) continue;
        if (boxes.some(other => intersects(candidate, other))) continue;
        if (markerPoints.some(marker => {
          const dx = Math.max(candidate.x1 - marker.x, 0, marker.x - candidate.x2);
          const dy = Math.max(candidate.y1 - marker.y, 0, marker.y - candidate.y2);
          return Math.hypot(dx, dy) <= marker.radius;
        })) continue;
        if (intersects(candidate, { x1: 10, x2: 90, y1: 176, y2: 203 })) continue;
        if (!fallback) fallback = candidate;
        if (guidance.some(segment => crossesGuidance(candidate, segment))) continue;
        box = candidate; break;
      }
      if (box && typeof canvas.clear === 'function') {
        try { canvas.clear({ x: Math.round(box.x1), y: Math.round(box.y1), w: Math.round(box.x2 - box.x1), h: Math.round(box.y2 - box.y1) }); }
        catch (_) {}
      }
      box = box || fallback;
      if (!box) continue;
      try { canvas.drawText({ x: box.x1, y: box.y1, text_size: 12, text: item.text, color: colors.live }); }
      catch (_) { break; }
      boxes.push(box);
    }
  }
  // A 1/2/5 scale no wider than 72 px, independent of pan and heading.
  const maxMetres = 72 / (scale * zoom);
  const power = 10 ** Math.floor(Math.log10(maxMetres));
  const metres = (maxMetres / power >= 5 ? 5 : maxMetres / power >= 2 ? 2 : 1) * power;
  const width = metres * scale * zoom;
  line([14, 190], [14 + width, 190], colors.live, 2);
  line([14, 186], [14, 194], colors.live, 2);
  line([14 + width, 186], [14 + width, 194], colors.live, 2);
  return metres;
}

// Widget-local events only. Returns an optional disposer for page teardown.
export function bindMapPan(canvas, events, onPan) {
  let enabled = false, start = null, last = null;
  const bindings = [];
  const position = info => info && Number.isFinite(info.x) && Number.isFinite(info.y) ? [info.x, info.y] : null;
  const down = info => { if (enabled && !start) { start = position(info); last = start; } };
  const move = info => { if (enabled && start && position(info)) last = position(info); };
  const cancel = () => { start = last = null; };
  const up = info => {
    if (!enabled || !start) return;
    const origin = start, end = position(info) || last;
    cancel();
    const dx = Math.max(-328, Math.min(328, end[0] - origin[0]));
    const dy = Math.max(-206, Math.min(206, end[1] - origin[1]));
    if (Math.hypot(dx, dy) >= 4) onPan(dx, dy);
  };
  const dispose = () => {
    enabled = false; cancel();
    if (canvas && typeof canvas.removeEventListener === 'function') bindings.forEach(([event, listener]) => {
      try { canvas.removeEventListener(event, listener); } catch (_) {}
    });
    bindings.length = 0;
  };
  if (!canvas || typeof canvas.addEventListener !== 'function' || !events || typeof onPan !== 'function' ||
      events.CLICK_DOWN == null || events.CLICK_UP == null) return dispose;
  const add = (event, listener) => { canvas.addEventListener(event, listener); bindings.push([event, listener]); };
  try { add(events.CLICK_DOWN, down); add(events.CLICK_UP, up); }
  catch (_) { dispose(); return dispose; }
  for (const [event, listener] of [[events.MOVE, move], [events.MOVE_OUT, cancel]]) {
    if (event != null) { try { add(event, listener); } catch (_) {} }
  }
  enabled = true;
  return dispose;
}
