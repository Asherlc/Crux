import { validFix, rangeTo, maxRoutePitches, validOutdoorPitch } from './outdoor.js';
import { gradeRank } from './grades.js';

export const FIX_MAX_AGE = 15000;

export function mapPoint(page) {
  if (page.mapTarget && validFix(page.mapTarget.point)) return { label: 'Target · ' + page.mapTarget.name, point: { ...page.mapTarget.point } };
  const area = page.mapArea;
  if (!area) return null;
  if (area.routes && area.routes[0] && validFix(area.routes[0].point)) return { label: 'Map · ' + area.name, point: { ...area.routes[0].point } };
  const last = area.approach && area.approach[area.approach.length - 1];
  const point = last && { lon: last[0], lat: last[1] };
  return validFix(point) ? { label: 'Approach · ' + area.name, point } : null;
}

export function freshFix(point, at, now) {
  return validFix(point) && Number.isFinite(at) && now >= at && now - at <= FIX_MAX_AGE;
}

// Page-owned transient state only. Call once per new physical GPS reading,
// before publishing it, and clear state on GPS stop or session recovery.
// Movement gate is 40 m + 3 m/s, with elapsed time capped at 15 s. Larger
// jumps need three readings over 5 s, each within 20 m + 3 m/s of the last.
// A gap over 15 s reacquires immediately. Pitch-start seeds expire at 15 s.
// Persistent multipath can resemble relocation, and smaller spikes remain
// possible. Accepted points are unaltered, never pinned to the pitch base.
export function wallFix(state, session, point, now) {
  if (!state || typeof state !== 'object' || Array.isArray(state) || !validFix(point) || !Number.isFinite(now) || now < 0) return false;
  if (!session || session.mode !== 'Outdoor' || session.phase !== 'climb' || !session.current || session.finishedAt != null) {
    delete state.wall;
    return true;
  }
  const pitch = session.current;
  let wall = state.wall;
  if (!wall || wall.pitch !== pitch) {
    const seed = validFix(pitch.point) && Number.isFinite(pitch.startedAt) && now >= pitch.startedAt && now - pitch.startedAt <= FIX_MAX_AGE;
    wall = { pitch, point: seed ? { lat: pitch.point.lat, lon: pitch.point.lon } : null, at: seed ? pitch.startedAt : now, lastAt: null, candidate: null };
    state.wall = wall;
  }
  if (wall.lastAt !== null) {
    if (now <= wall.lastAt) {
      if (now < wall.lastAt) delete state.wall;
      return false;
    }
    if (now - wall.lastAt > FIX_MAX_AGE) { wall.point = null; wall.candidate = null; }
  }
  wall.lastAt = now;
  const copy = { lat: point.lat, lon: point.lon };
  const accept = () => { wall.point = copy; wall.at = now; wall.candidate = null; return true; };
  if (!wall.point || rangeTo(wall.point, point).metres <= 40 + 3 * Math.min(FIX_MAX_AGE, now - wall.at) / 1000) return accept();
  const candidate = wall.candidate;
  if (candidate && rangeTo(candidate.point, point).metres <= 20 + 3 * (now - candidate.at) / 1000) {
    candidate.point = copy;
    candidate.at = now;
    candidate.count += 1;
    if (candidate.count >= 3 && now - candidate.since >= 5000) return accept();
  } else wall.candidate = { point: copy, at: now, since: now, count: 1 };
  return false;
}

export function rememberFix(session, point) {
  if (!session || !['Outdoor', 'Boulder'].includes(session.mode) || !validFix(point)) return false;
  if (!session.gps) session.gps = { pins: [] };
  if (!session.gps.start) session.gps.start = { lat: point.lat, lon: point.lon };
  return true;
}

export function addPin(session, point) {
  if (!rememberFix(session, point)) return false;
  const pins = session.gps.pins || (session.gps.pins = []);
  if (pins.length >= 12) return false;
  pins.push({ lat: point.lat, lon: point.lon });
  return true;
}

export function usableRoute(route, allowNonrock = false) {
  if (allowNonrock === true && usableProblem(route)) return true;
  if (!(route && typeof route.name === 'string' && route.name.trim() &&
    validFix(route.point) && Array.isArray(route.pitches) && route.pitches.length > 0 &&
    route.pitches.length <= maxRoutePitches)) return false;
  for (let index = 0; index < route.pitches.length; index++) {
    if (!Object.prototype.hasOwnProperty.call(route.pitches, index) || !validOutdoorPitch(route.pitches[index]) ||
      (allowNonrock !== true && route.pitches[index].discipline !== 'rock')) return false;
  }
  return true;
}

export function usableProblem(route) {
  if (!(route && typeof route.name === 'string' && route.name.trim() && validFix(route.point) &&
    Array.isArray(route.pitches) && route.pitches.length === 1)) return false;
  const pitch = route.pitches[0];
  return pitch && pitch.discipline === 'boulder' && ['V', 'Font'].includes(pitch.system) &&
    gradeRank(pitch.system, pitch.grade, 'boulder') >= 0;
}

// Count linked pitches only in the route that was actually started from this selection.
export function nextRoutePitch(session) {
  const selected = session.selectedRoute;
  if (!selected || !usableRoute(selected.route)) return null;
  if (selected.routeIndex === null) {
    const pitch = selected.route.pitches[0];
    return pitch.discipline === 'rock' && ['lead', 'top-rope'].includes(session.discipline) ? { ...pitch, discipline: session.discipline } : pitch;
  }
  const last = session.attempts[session.attempts.length - 1];
  if (!last || last.routeIndex !== selected.routeIndex) return null;
  const done = session.attempts.filter(a => a.routeIndex === selected.routeIndex)
    .reduce((count, a) => count + (a.pitchCount || 1), 0);
  const pitch = selected.route.pitches[done];
  return pitch && pitch.discipline === 'rock' && ['lead', 'top-rope'].includes(session.discipline) ? { ...pitch, discipline: session.discipline } : pitch || null;
}

export function countLabel(count, singular, plural = singular + 's') {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function routeMatches(routes, point, mode = 'Outdoor') {
  if (!validFix(point) || !Array.isArray(routes)) return [];
  return routes.flatMap((route, index) => {
    if (mode === 'Boulder' ? !usableProblem(route) : !usableRoute(route)) return [];
    const range = rangeTo(point, route.point).metres;
    if (range > 150) return [];
    const system = route.pitches[0].system;
    let rank = -1;
    route.pitches.forEach(p => { if (p.system === system) rank = Math.max(rank, gradeRank(p.system, p.grade)); });
    return [{ route, system, rank, range, index }];
  }).sort((a, b) => a.system.localeCompare(b.system) || b.rank - a.rank || a.range - b.range || a.index - b.index)
    .map(item => item.route);
}

export function routeKey(route) {
  const key = [route.name, route.point.lat, route.point.lon];
  if (route.catalogue) key.push(route.catalogue.openbeta, route.catalogue.mountainProject);
  return JSON.stringify(key);
}

export function routeSignature(route) {
  return route.pitches.map(p => `${p.discipline}:${p.system}:${p.grade}`).join('|');
}

function rockBookScale(route, system) {
  return Array.isArray(route && route.pitches) && route.pitches.length > 0 &&
    ['YDS', 'French', 'UIAA'].includes(system) && route.pitches.every(pitch =>
    pitch.discipline === 'rock' && pitch.system === system);
}

export function bookGuide(row, groups) {
  if (!row || typeof row.name !== 'string' || !row.name.trim() || !validFix(row.point) || !Array.isArray(groups)) return null;
  const system = row.system || 'YDS';
  const key = routeKey(row);
  for (const routes of groups) {
    if (!Array.isArray(routes)) continue;
    for (const route of routes) {
      if (!usableRoute(route) || route.pitches.length < 2 || !rockBookScale(route, system) || routeKey(route) !== key) continue;
      return { name: route.name, point: { lat: route.point.lat, lon: route.point.lon },
        pitches: route.pitches.map(pitch => ({ discipline: 'rock', system, grade: pitch.grade })) };
    }
  }
  return null;
}

export function mergedRouteMatches(groups, point, mode = 'Outdoor') {
  const unique = new Map();
  groups.forEach(routes => {
    if (Array.isArray(routes)) routes.forEach(route => {
      if (mode === 'Boulder' ? !usableProblem(route) : !usableRoute(route)) return;
      const key = routeKey(route), previous = unique.get(key);
      if (!previous || (previous.pitches.length === 1 && route.pitches.length > 1 &&
          rockBookScale(previous, 'YDS') && rockBookScale(route, 'YDS'))) {
        unique.set(key, route);
      }
    });
  });
  return routeMatches(Array.from(unique.values()), point, mode);
}


// Keep the existing nearby membership and grade order inside each priority tier.
export function preferCrag(rows, target) {
  if (!Array.isArray(rows)) return [];
  if (!target || target.kind !== 'Crag' || !validFix(target.point) || typeof target.name !== 'string' ||
      !target.name.trim() || /[\x00-\x1f\x7f]/.test(target.name)) return rows;
  const exact = [], crag = [], other = [];
  const name = target.name.trim().toLowerCase();
  for (const row of rows) {
    if (!row || !validFix(row.point)) { other.push(row); continue; }
    if (row.name === target.name && row.point.lat === target.point.lat && row.point.lon === target.point.lon) {
      exact.push(row); continue;
    }
    const metres = rangeTo(target.point, row.point).metres;
    const location = typeof row.location === 'string' && row.location.split(',')[0].trim().toLowerCase() === name;
    (metres <= 30 || (location && metres <= 150) ? crag : other).push(row);
  }
  return exact.concat(crag, other);
}
