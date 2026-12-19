import { rangeTo, validFix } from './outdoor.js';

const point = row => Array.isArray(row) ? { lon: row[0], lat: row[1] } : null;
const height = row => Array.isArray(row) && Number.isFinite(row[2]) ? row[2] : null;
const ratings = [
  [6, 'Gentle', 0x168579], [10, 'Moderate', 0x3979b7],
  [15, 'Steep', 0xb87916], [Infinity, 'Very steep', 0xd35e53],
];

export function courseHills(path, cumulative) {
  path = Array.isArray(path) ? path : [];
  const supplied = Array.isArray(cumulative) && cumulative.length === path.length && cumulative[0] === 0
    && Array.from(cumulative).every((value, i) => Number.isFinite(value) && (i === 0 || value >= cumulative[i - 1]));
  const along = supplied ? cumulative : [0];
  const hills = [];
  let gain = 0, loss = 0, known = false, complete = path.length > 1;
  let low = 0, high = 0, from = 0, extreme = 0, turn = 0, direction = 0, running = false;
  const finish = () => {
    if (!direction) return;
    const distance = along[extreme] - along[from];
    const change = height(path[extreme]) - height(path[from]);
    const grade = change / distance * 100;
    if (!Number.isFinite(change) || !Number.isFinite(grade) || distance < 100 || Math.abs(change) < 10 || Math.abs(grade) < 3) return;
    const rating = ratings.find(row => Math.abs(grade) < row[0]);
    hills.push({ from, to: extreme, start: along[from], end: along[extreme], distance,
      change, grade, difficulty: rating[1], color: rating[2] });
  };
  for (let i = 1; i < path.length; i++) {
    const a = point(path[i - 1]), b = point(path[i]);
    const valid = validFix(a) && validFix(b);
    const metres = valid ? supplied ? along[i] - along[i - 1] : rangeTo(a, b).metres : 0;
    if (!supplied) along.push(along[i - 1] + metres);
    const first = height(path[i - 1]), second = height(path[i]);
    if (!valid || !Number.isFinite(metres) || !(metres > 0) || (a.lat === b.lat && a.lon === b.lon)
        || first === null || second === null || !Number.isFinite(second - first)) {
      finish(); direction = 0; running = false; complete = false;
      continue;
    }
    known = true;
    gain += Math.max(0, second - first);
    loss += Math.max(0, first - second);
    if (!running) { low = high = i - 1; direction = 0; running = true; }
    if (!direction) {
      // The latest equal extreme excludes level lead-ins.
      if (second <= height(path[low])) low = i;
      if (second >= height(path[high])) high = i;
      if (second - height(path[low]) >= 5) { direction = 1; from = low; extreme = turn = i; }
      else if (height(path[high]) - second >= 5) { direction = -1; from = high; extreme = turn = i; }
    } else {
      const change = (second - height(path[extreme])) * direction;
      if (change > 0) extreme = turn = i;
      else if (change === 0) turn = i;
      else if (change <= -5) {
        finish();
        from = turn; extreme = turn = i; direction = -direction;
      }
    }
  }
  finish();
  const maxElevation = path.reduce((max, row) => {
    const value = height(row);
    return validFix(point(row)) && value !== null && (max === null || value > max) ? value : max;
  }, null);
  return { hills, gain: known ? gain : null, loss: known ? loss : null, complete,
    distance: along[path.length - 1] || 0, maxElevation };
}

export function hillAt(model, hills) {
  const projection = model && model.projection;
  if (!model || !['approach', 'return'].includes(model.mode) || !validFix(model.fix)
      || model.offTrack || model.outsideMap || !projection || !Array.isArray(hills)
      || !Number.isInteger(projection.index) || projection.index < 0
      || !Number.isFinite(projection.fraction) || projection.fraction < 0 || projection.fraction > 1
      || !Number.isFinite(projection.along) || !Number.isFinite(projection.metres)
      || projection.metres < 0 || projection.metres > 20) return null;
  const path = model.path, cumulative = model.cumulative;
  if (!Array.isArray(path) || !Array.isArray(cumulative)) return null;
  let leg = projection.index, fraction = projection.fraction;
  const projectedStart = cumulative[leg], projectedEnd = cumulative[leg + 1];
  if (!Number.isFinite(projectedStart) || !Number.isFinite(projectedEnd) || projectedEnd <= projectedStart
      || Math.abs(projection.along - (projectedStart + (projectedEnd - projectedStart) * fraction)) > 0.01) return null;
  // At a shared apex, nearestSegment can still report the preceding leg's end.
  if (fraction === 1) { leg++; fraction = 0; }
  const a = point(path[leg]), b = point(path[leg + 1]);
  const first = height(path[leg]), second = height(path[leg + 1]);
  const metres = cumulative[leg + 1] - cumulative[leg];
  if (!validFix(a) || !validFix(b) || first === null || second === null || !Number.isFinite(metres)
      || metres <= 0 || (a.lat === b.lat && a.lon === b.lon)) return null;
  const index = hills.findIndex(hill => projection.along >= hill.start && projection.along < hill.end
    && leg >= hill.from && leg < hill.to);
  if (index < 0) return null;
  const hill = hills[index], end = height(path[hill.to]);
  if (end === null || !(hill.distance > 0)) return null;
  const change = end - (first + (second - first) * fraction);
  return { index, hill, remaining: Math.max(0, hill.end - projection.along),
    change: hill.change > 0 ? Math.max(0, change) : Math.min(0, change),
    grade: (second - first) / metres * 100,
    percent: Math.max(0, Math.min(100, (projection.along - hill.start) / hill.distance * 100)) };
}
