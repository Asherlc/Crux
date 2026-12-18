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

export function nearbyRoutes(routes, fix) {
  if (!validFix(fix) || !Array.isArray(routes)) return [];
  return routes.flatMap(route => {
    if (!route || typeof route.name !== 'string' || !route.name.trim() || !validFix(route.point)) return [];
    const range = rangeTo(fix, route.point);
    return range.metres <= 150 ? [{ route, distance: range.metres }] : [];
  }).sort((a, b) => a.distance - b.distance).slice(0, 5)
    .map(item => ({ ...item.route, metres: Math.round(item.distance) }));
}

export function routeCatalog(history) {
  if (!Array.isArray(history)) return [];
  const catalog = [];
  const seen = new Set();
  for (const entry of history) {
    const session = entry && entry.session;
    if (!session || session.mode !== 'Outdoor' || !Array.isArray(session.attempts)) continue;
    const grouped = new Map();
    for (const attempt of session.attempts) {
      if (!attempt || !Number.isInteger(attempt.routeIndex)) continue;
      let group = grouped.get(attempt.routeIndex);
      if (!group) {
        if (!validFix(attempt.point)) continue;
        const annotation = entry.routes && entry.routes[attempt.routeIndex];
        const name = (annotation && annotation.name) || attempt.routeName;
        if (typeof name !== 'string' || !name.trim()) continue;
        group = { name: name.trim().slice(0, 24), point: { lat: attempt.point.lat, lon: attempt.point.lon }, pitches: [] };
        grouped.set(attempt.routeIndex, group);
      }
      group.pitches.push({ discipline: attempt.discipline, system: attempt.system, grade: attempt.grade });
    }
    for (const route of grouped.values()) {
      const key = `${route.name}\u0000${route.point.lat}\u0000${route.point.lon}`;
      if (seen.has(key)) continue;
      seen.add(key);
      catalog.push({ ...route, pitches: route.pitches.slice(0, 24) });
      if (catalog.length === 30) return catalog;
    }
  }
  return catalog;
}
