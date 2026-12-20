import { nearbySectors } from './sector-store.js';
import { validFix, rangeTo } from './outdoor.js';
import { gradeRank } from './grades.js';
import { routeMatches } from './watch-gps.js';

export function nearbyBook(point, matches) {
  if (!validFix(point)) return [];
  const routes = matches === undefined ? routeMatches(nearbySectors(point), point) : matches;
  const rows = [];
  for (const route of routes) {
    if (!route || !route.location || !Array.isArray(route.pitches) || !route.pitches.length) continue;
    if (matches !== undefined && route.pitches.length !== 1) continue;
    if (!route.pitches.every(pitch => pitch.discipline === 'rock' && pitch.system === 'YDS' && gradeRank('YDS', pitch.grade, 'rock') >= 0)) continue;
    const hardest = route.pitches.reduce((a, b) => gradeRank('YDS', b.grade, 'rock') > gradeRank('YDS', a.grade, 'rock') ? b : a);
    const range = rangeTo(point, route.point);
    if (!range || range.metres > 150) continue;
    rows.push({ name: route.name, grade: hardest.grade, point: { lat: route.point.lat, lon: route.point.lon },
      location: route.location, metres: range.metres });
  }
  return rows;
}
