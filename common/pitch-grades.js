import { maxRoutePitches, validOutdoorPitch } from './outdoor.js';
import { gradeRank } from './grades.js';

const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const plain = value => value && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function result(attempt, values, guide) {
  if (!plain(attempt) || !['discipline', 'system', 'pitchCount'].every(key => own(attempt, key))
      || !Number.isInteger(attempt.pitchCount) || attempt.pitchCount < 2 || attempt.pitchCount > maxRoutePitches
      || !Array.isArray(values) || values.length !== attempt.pitchCount) return null;
  const guidePitches = [];
  let grade = null, hardest = -1;
  for (let i = 0; i < values.length; i++) {
    if (!own(values, i)) return null;
    const value = values[i];
    if (guide && (!plain(value) || Object.keys(value).length !== 3
        || !['discipline', 'system', 'grade'].every(key => own(value, key))
        || value.discipline !== attempt.discipline || value.system !== attempt.system)) return null;
    const label = guide ? value.grade : value;
    const gradeDiscipline = ['lead', 'top-rope'].includes(attempt.discipline) ? 'rock' : attempt.discipline;
    const pitch = { discipline: gradeDiscipline, system: attempt.system, grade: label };
    if (typeof label !== 'string' || !validOutdoorPitch(pitch)) return null;
    const rank = gradeRank(pitch.system, label, gradeDiscipline);
    if (rank > hardest) { hardest = rank; grade = label; }
    guidePitches.push({ ...pitch, discipline: attempt.discipline });
  }
  return { grade, guidePitches };
}

export function pitchResult(attempt, labels) {
  return result(attempt, labels, false);
}

export function pitchLabels(attempt) {
  if (!plain(attempt) || !own(attempt, 'guidePitches')) return null;
  const resolved = result(attempt, attempt.guidePitches, true);
  return resolved ? resolved.guidePitches.map(pitch => pitch.grade) : null;
}

export function pitchRanges(attempts) {
  const routePitches = new Map();
  return attempts.map(attempt => {
    const start = (routePitches.get(attempt.routeIndex) || 0) + 1;
    const end = start + (attempt.pitchCount || 1) - 1;
    routePitches.set(attempt.routeIndex, end);
    return { start, label: start === end ? `P${start}` : `P${start}–${end}` };
  });
}
