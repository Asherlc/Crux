import { nearbySectors } from './sector-store.js';
import { validFix, rangeTo } from './outdoor.js';
import { gradeRank } from './grades.js';
import { routeMatches } from './watch-gps.js';

export function nearbyBook(point, matches) {
  if (!validFix(point)) return [];
  const routes = matches === undefined ? routeMatches(nearbySectors(point), point) : matches;
  const rows = [];
  for (const route of routes) {
    if (!route || !route.location || !Array.isArray(route.pitches) || !route.pitches.length || !route.pitches[0]) continue;
    const system = route.pitches[0].system;
    if (!['YDS', 'French', 'UIAA'].includes(system) || !route.pitches.every(pitch => pitch &&
      pitch.discipline === 'rock' && pitch.system === system && gradeRank(system, pitch.grade, 'rock') >= 0)) continue;
    if (system !== 'YDS' && route.pitches.length < 2) continue;
    if (matches !== undefined && route.pitches.length !== 1) continue;
    const hardest = route.pitches.reduce((a, b) => gradeRank(system, b.grade, 'rock') > gradeRank(system, a.grade, 'rock') ? b : a);
    const range = rangeTo(point, route.point);
    if (!range || range.metres > 150) continue;
    rows.push({ ...(route.catalogue && { catalogue: route.catalogue }), name: route.name, grade: hardest.grade, ...(system === 'YDS' ? {} : { system }), point: { lat: route.point.lat, lon: route.point.lon },
      location: route.location, metres: range.metres });
  }
  return rows;
}
