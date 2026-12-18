import { gradeIndex } from './grades.js';

export function localDay(timestamp) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// Fixed wall-time buckets leave missing intervals empty rather than interpolating.
export function heartBuckets(session) {
  const seconds = Math.max(0, (session.finishedAt - session.startedAt) / 1000);
  const bucketSeconds = Math.max(1, Math.ceil(seconds / 30));
  const buckets = Array.from({ length: 30 }, () => ({ sum: 0, count: 0 }));
  let min = null;
  let max = null;
  (session.trace || []).forEach(sample => {
    if (!Array.isArray(sample)) return;
    const [time, bpm] = sample;
    if (!Number.isFinite(time) || time < 0 || time > seconds || !Number.isFinite(bpm) || bpm <= 0) return;
    const index = Math.min(29, Math.floor(time / bucketSeconds));
    buckets[index].sum += bpm;
    buckets[index].count++;
    min = min === null ? bpm : Math.min(min, bpm);
    max = max === null ? bpm : Math.max(max, bpm);
  });
  return { seconds, bucketSeconds, min, max, values: buckets.map(b => b.count ? b.sum / b.count : null) };
}

// The caller supplies entries from the existing period/mode filter.
export function analyze(entries) {
  const result = { attempts: 0, onsights: 0, pyramids: {}, progression: {}, hardestFlash: {}, hardestOnsight: {}, maxDailySends: null, longestClimb: null, greatestAscent: null };
  const attempts = [];
  const daily = {};
  entries.forEach(({ session }) => session.attempts.forEach(a => attempts.push({ a, at: Number.isFinite(a.finishedAt) ? a.finishedAt : session.startedAt })));
  attempts.sort((a, b) => a.at - b.at);
  attempts.forEach(({ a, at }) => {
    result.attempts++;
    if (a.style === 'Onsight') result.onsights++;
    if (Number.isFinite(a.duration) && (!result.longestClimb || a.duration > result.longestClimb.value)) result.longestClimb = { value: a.duration, at };
    if (Number.isFinite(a.ascentM) && (!result.greatestAscent || a.ascentM > result.greatestAscent.value)) result.greatestAscent = { value: a.ascentM, at };
    if (!['Onsight', 'Flash', 'Redpoint', 'Repeat'].includes(a.style)) return;
    const day = localDay(at);
    daily[day] = (daily[day] || 0) + 1;
    if (!result.maxDailySends || daily[day] > result.maxDailySends.value) result.maxDailySends = { value: daily[day], day };
    const rank = gradeIndex(a.system, a.grade);
    if (rank < 0) return;
    const pyramid = result.pyramids[a.system] || (result.pyramids[a.system] = []);
    let grade = pyramid.find(item => item.grade === a.grade);
    if (!grade) { grade = { grade: a.grade, count: 0 }; pyramid.push(grade); }
    grade.count++;
    if (a.style === 'Redpoint') {
      const progression = result.progression[a.system] || (result.progression[a.system] = []);
      if (!progression.length || rank > gradeIndex(a.system, progression[progression.length - 1].grade)) progression.push({ grade: a.grade, at });
    }
    const target = a.style === 'Flash' ? result.hardestFlash : a.style === 'Onsight' ? result.hardestOnsight : null;
    if (target && (!target[a.system] || rank > gradeIndex(a.system, target[a.system].grade))) target[a.system] = { grade: a.grade, at };
  });
  Object.keys(result.pyramids).forEach(system => result.pyramids[system].sort((a, b) => gradeIndex(system, a.grade) - gradeIndex(system, b.grade)));
  return result;
}
