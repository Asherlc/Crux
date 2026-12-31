import { systemsByDiscipline, gradeRank } from './grades.js';

export const maxRoutePitches = 64;
export const outdoorDisciplines = ['rock', 'ice', 'mixed', 'alpine', 'aid'];

export function validOutdoorPitch(pitch) {
  return Boolean(pitch && outdoorDisciplines.includes(pitch.discipline) &&
    systemsByDiscipline[pitch.discipline].includes(pitch.system) && gradeRank(pitch.system, pitch.grade, pitch.discipline) >= 0);
}

const EARTH_RADIUS_METRES = 6371000;

export function validFix(point) {
  return !!point && Number.isFinite(point.lat) && Number.isFinite(point.lon)
    && point.lat >= -90 && point.lat <= 90
    && point.lon >= -180 && point.lon <= 180
    && (point.lat !== 0 || point.lon !== 0);
}

export function rangeTo(from, to) {
  if (!validFix(from) || !validFix(to)) return null;
  const radians = degrees => degrees * Math.PI / 180;
  const lat1 = radians(from.lat);
  const lat2 = radians(to.lat);
  const deltaLat = lat2 - lat1;
  const deltaLon = radians(to.lon - from.lon);
  const a = Math.sin(deltaLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  const metres = 2 * EARTH_RADIUS_METRES * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const y = Math.sin(deltaLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2)
    - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLon);
  const bearing = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  return { metres, bearing };
}

export function nearbyRoutes(routes, fix, limit = 5) {
  if (!validFix(fix) || !Array.isArray(routes)) return [];
  return routes.flatMap(route => {
    if (!route || typeof route.name !== 'string' || !route.name.trim() || !validFix(route.point)) return [];
    const range = rangeTo(fix, route.point);
    return range.metres <= 150 ? [{ route, distance: range.metres }] : [];
  }).sort((a, b) => a.distance - b.distance).slice(0, limit)
    .map(item => ({ ...item.route, metres: Math.round(item.distance) }));
}

const own = (value, key) => value != null && Object.prototype.hasOwnProperty.call(value, key);
function catalogName(value) {
  if (typeof value !== 'string') return '';
  const name = value.trim().replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g, pair => pair.length === 2 ? pair : '').slice(0, 120);
  return (/[\ud800-\udbff]$/.test(name) ? name.slice(0, -1) : name).trim();
}
function catalogPitch(value, guide = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !['discipline', 'system', 'grade'].every(key => own(value, key))) return null;
  if (guide && (Object.keys(value).length !== 3 ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null))) return null;
  const discipline = ['lead', 'top-rope'].includes(value.discipline) ? 'rock' : value.discipline;
  const pitch = { discipline, system: value.system, grade: value.grade };
  return validOutdoorPitch(pitch) ? pitch : null;
}

export function routeCatalog(history) {
  if (!Array.isArray(history)) return [];
  const catalog = [];
  const seen = new Set();
  let pitchRows = 0;
  for (const entry of history) {
    const session = own(entry, 'session') && entry.session;
    if (!session || !own(session, 'mode') || session.mode !== 'Outdoor' || !own(session, 'attempts') || !Array.isArray(session.attempts)) continue;
    const grouped = new Map();
    for (const attempt of session.attempts) {
      if (!own(attempt, 'routeIndex') || !Number.isInteger(attempt.routeIndex)) continue;
      const index = attempt.routeIndex;
      if (!grouped.has(index)) {
        const routes = own(entry, 'routes') && entry.routes;
        const annotation = own(routes, index) && routes[index];
        const name = catalogName(own(annotation, 'name') && annotation.name) || catalogName(own(attempt, 'routeName') && attempt.routeName);
        const point = own(attempt, 'point') && attempt.point;
        const located = point && !Array.isArray(point) && own(point, 'lat') && own(point, 'lon') && validFix(point);
        // Remember unusable first attempts so a later fix never becomes pitch 1.
        grouped.set(index, name && located ? { name, point: { lat: point.lat, lon: point.lon }, pitches: [] } : null);
      }
      const group = grouped.get(index);
      if (!group) continue;
      const count = own(attempt, 'pitchCount') ? attempt.pitchCount : 1;
      if (!Number.isInteger(count) || count < 1 || count > maxRoutePitches || group.pitches.length + count > maxRoutePitches) {
        grouped.set(index, null);
        continue;
      }
      const hasGuide = own(attempt, 'guidePitches');
      const guide = hasGuide && attempt.guidePitches;
      const pitches = [];
      if (count > 1 || hasGuide) {
        if (!Array.isArray(guide) || guide.length !== count) { grouped.set(index, null); continue; }
        for (let i = 0; i < count; i++) {
          const pitch = own(guide, i) && catalogPitch(guide[i], true);
          if (!pitch) break;
          pitches.push(pitch);
        }
        if (pitches.length !== count) { grouped.set(index, null); continue; }
      }
      if (count === 1) {
        const pitch = catalogPitch(attempt);
        if (!pitch) { grouped.set(index, null); continue; }
        group.pitches.push(pitch);
      } else group.pitches.push(...pitches);
    }
    for (const route of grouped.values()) {
      if (!route || !route.pitches.length) continue;
      const key = `${route.name}\u0000${route.point.lat}\u0000${route.point.lon}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (pitchRows + route.pitches.length > 720) continue;
      catalog.push(route);
      pitchRows += route.pitches.length;
      if (catalog.length === 30) return catalog;
    }
  }
  return catalog;
}
