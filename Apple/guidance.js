import { restoreSession } from '../common/session.js';
import { navigation } from '../common/navigation.js';
import { courseHills, hillAt } from '../common/hills.js';

export function courseGuidance(json, areaJson, latitude, longitude) {
  const session = restoreSession(json);
  if (session.mode !== 'Outdoor' || ['paused', 'finished'].includes(session.phase)
      || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const area = JSON.parse(areaJson);
  if (!Array.isArray(area.approach) || area.approach.length < 2) return null;
  const model = navigation(session, area, { lat: latitude, lon: longitude }, 'approach', 0, { join: true });
  if (!model.path.length || !model.projection || !Number.isFinite(model.offTrackMetres)) return null;
  const hills = courseHills(model.path, model.cumulative).hills;
  const hill = model.offTrack ? null : hillAt(model, hills);
  const terrainKnown = model.profileGaps.every(i => Number.isFinite(model.path[i-1][2]) && model.path[i-1][2] === model.path[i][2]);
  return { area: area.name, path: model.path, offTrackMetres: model.offTrackMetres,
    remaining: model.remaining, progress: model.climbProgress, arrived: model.arrived,
    waypoint: model.nextWaypoint ? model.nextWaypoint.name : null,
    waypointMetres: model.nextWaypoint ? model.nextWaypoint.metres : null,
    ascent: terrainKnown ? model.ascent : null, descent: terrainKnown ? model.descent : null,
    minElevation: model.minElevation,
    maxElevation: model.maxElevation,
    hill: hill ? { direction: hill.change > 0 ? 'Uphill' : 'Downhill', grade: hill.grade,
      remaining: hill.remaining, change: hill.change, percent: hill.percent } : null };
}
