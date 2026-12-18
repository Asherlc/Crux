import { trackModel } from './track.js';
import { validateArea } from '../common/areas.js';
import { locatedPauses } from '../common/navigation.js';

// Export only continuous edges already accepted by the recorded-track model.
// Each chunk keeps every point, sharing its boundary with the next chunk.
export function courseSegments(session) {
  if (!session || !['Outdoor', 'Boulder'].includes(session.mode) || session.phase !== 'finished' || session.current ||
    !Number.isFinite(session.startedAt) || !Number.isFinite(session.finishedAt) || session.finishedAt < session.startedAt) return [];
  if (!locatedPauses(session)) return [];
  const model = trackModel(session);
  if (!model) return [];
  const segments = [];
  const append = edges => {
    let rows = [];
    const flush = () => {
      for (let index = 0; index < rows.length - 1; index += 159) {
        const chunk = rows.slice(index, index + 160);
        const start = chunk[0].time; const end = chunk[chunk.length - 1].time;
        if (segments.some(segment => segment.start === start && segment.end === end)) continue;
        const phase = chunk.every(row => row.phase === chunk[0].phase) ? chunk[0].phase : 'mixed';
        segments.push({ points: chunk.map(row => [row.geo.lon, row.geo.lat,
          Number.isFinite(row.altitude) && row.altitude >= -500 && row.altitude <= 9000 ? row.altitude : null]), start, end, phase });
      }
      rows = [];
    };
    for (const edge of edges) {
      if (rows.length && rows[rows.length - 1] !== edge.before) flush();
      if (!rows.length) rows.push(edge.before);
      rows.push(edge.after);
    }
    flush();
  };
  append(model.mapSegments);
  if (model.phases.length > 1) {
    for (const phase of ['approach', 'descent']) append(model.mapSegments.filter(edge => edge.before.phase === phase && edge.after.phase === phase));
  }
  return segments;
}

export function courseFromSegment(segment, name) {
  return validateArea({ name, source: 'Recorded in Crux', approach: segment && segment.points });
}
