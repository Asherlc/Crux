import { validFix, rangeTo } from './outdoor.js';
import { systemsByDiscipline, gradeRank } from './grades.js';
import { modes } from './session.js';

export const FIX_MAX_AGE = 15000;

export function freshFix(point, at, now) {
  return validFix(point) && Number.isFinite(at) && now >= at && now - at <= FIX_MAX_AGE;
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

export function usableRoute(route) {
  return Boolean(route && typeof route.name === 'string' && route.name.trim() &&
    validFix(route.point) && Array.isArray(route.pitches) && route.pitches.length > 0 &&
    route.pitches.length <= 24 && route.pitches.every(pitch => pitch &&
      modes.Outdoor.includes(pitch.discipline) && systemsByDiscipline[pitch.discipline].includes(pitch.system) &&
      gradeRank(pitch.system, pitch.grade) >= 0));
}

// Count linked pitches only in the route that was actually started from this selection.
export function nextRoutePitch(session) {
  const selected = session.selectedRoute;
  if (!selected || !usableRoute(selected.route)) return null;
  if (selected.routeIndex === null) return selected.route.pitches[0];
  const last = session.attempts[session.attempts.length - 1];
  if (!last || last.routeIndex !== selected.routeIndex) return null;
  const done = session.attempts.filter(a => a.routeIndex === selected.routeIndex)
    .reduce((count, a) => count + (a.pitchCount || 1), 0);
  return selected.route.pitches[done] || null;
}

export function countLabel(count, singular, plural = singular + 's') {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function routeMatches(routes, point) {
  if (!validFix(point) || !Array.isArray(routes)) return [];
  return routes.filter(route => usableRoute(route) && rangeTo(point, route.point).metres <= 150)
    .map((route, index) => {
      const system = route.pitches[0].system;
      let rank = -1;
      route.pitches.forEach(p => { if (p.system === system) rank = Math.max(rank, gradeRank(p.system, p.grade)); });
      return { route, system, rank, index };
    }).sort((a, b) => a.system.localeCompare(b.system) || b.rank - a.rank || a.index - b.index)
    .map(item => item.route);
}

export function routeKey(route) {
  return JSON.stringify([route.name, route.point.lat, route.point.lon]);
}

export function routeSignature(route) {
  return route.pitches.map(p => `${p.discipline}:${p.system}:${p.grade}`).join('|');
}

export function mergedRouteMatches(groups, point) {
  const unique = new Map();
  groups.forEach(routes => {
    if (Array.isArray(routes)) routes.forEach(route => {
      if (usableRoute(route) && !unique.has(routeKey(route))) unique.set(routeKey(route), route);
    });
  });
  return routeMatches(Array.from(unique.values()), point);
}
