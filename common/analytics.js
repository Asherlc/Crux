import { gradeRank, outdoorGrades } from './grades.js';
import { getTotals } from './session.js';

export function phaseSections(session) {
  const totals = getTotals(session, session.finishedAt);
  const phases = session.phaseStats || {};
  const metrics = names => {
    const values = names.map(name => phases[name]).filter(Boolean);
    const measured = (count, field) => {
      const available = values.filter(value => value[count] > 0 && Number.isFinite(value[field]));
      return available.length ? available.reduce((sum, value) => sum + value[field], 0) : null;
    };
    const hrCount = values.reduce((sum, value) => sum + (value.hrCount || 0), 0);
    const maxima = values.filter(value => value.hrCount > 0 && Number.isFinite(value.hrMax)).map(value => value.hrMax);
    return { gainM: measured('altCount', 'gainM'), lossM: measured('altCount', 'lossM'), distanceM: measured('gpsCount', 'distanceM'),
      avgHR: hrCount ? values.reduce((sum, value) => sum + (value.hrSum || 0), 0) / hrCount : null,
      maxHR: maxima.length ? Math.max(...maxima) : null };
  };
  return [
    { name: 'Overall', duration: totals.totalDuration, ...metrics(['approach', 'prep', 'descent', 'rest', 'climb']) },
    ...['approach', 'prep', 'climb', 'rest', 'descent'].map(name => ({ name, duration: totals[name], ...metrics([name]) })),
  ];
}

export function difficultyRows(session) {
  const pauses = session.pauses || [];
  return session.attempts.map(a => {
    const elevation = [];
    let segments = [[a.startedAt, a.finishedAt]];
    pauses.forEach(([start, end]) => {
      segments = segments.flatMap(([left, right]) => end <= left || start >= right ? [[left, right]] :
        [[left, Math.min(start, right)], [Math.max(end, left), right]].filter(([x, y]) => y > x));
    });
    segments = segments.filter(([left, right]) => Number.isFinite(left) && Number.isFinite(right) && right > left).map(([left, right]) => {
      let gain = 0, loss = 0, count = 0;
      const trace = session.trace || [];
      for (let i = 1; i < trace.length; i++) {
        const before = trace[i - 1], after = trace[i];
        const t0 = session.startedAt + before[0] * 1000, t1 = session.startedAt + after[0] * 1000;
        if (t0 < left || t1 > right || t1 <= t0 || t1 - t0 > Math.max(15000, (session.traceInterval || 5) * 2000) || !Number.isFinite(before[2]) || !Number.isFinite(after[2])) continue;
        const delta = after[2] - before[2];
        gain += Math.max(0, delta); loss += Math.max(0, -delta); count++;
        elevation.push({ start: t0 - session.startedAt, end: t1 - session.startedAt, gainM: Math.max(0, delta), lossM: Math.max(0, -delta) });
      }
      return { start: left - session.startedAt, end: right - session.startedAt, gainM: count ? gain : null, lossM: count ? loss : null };
    });
    return { system: a.system, grade: a.grade, rank: gradeRank(a.system, a.grade), levels: (outdoorGrades[a.system] || []).length,
      gainM: Number.isFinite(a.ascentM) ? a.ascentM : null, lossM: Number.isFinite(a.lossM) ? a.lossM : null, segments, elevation };
  });
}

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
  const result = { attempts: 0, onsights: 0, pyramids: {}, mostSent: {}, progression: {}, hardestFlash: {}, hardestOnsight: {}, maxDailySends: null, longestClimb: null, greatestAscent: null };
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
    const rank = gradeRank(a.system, a.grade);
    if (rank < 0) return;
    const pyramid = result.pyramids[a.system] || (result.pyramids[a.system] = []);
    let grade = pyramid.find(item => item.grade === a.grade);
    if (!grade) { grade = { grade: a.grade, count: 0 }; pyramid.push(grade); }
    grade.count++;
    if (a.style === 'Redpoint') {
      const progression = result.progression[a.system] || (result.progression[a.system] = []);
      if (!progression.length || rank > gradeRank(a.system, progression[progression.length - 1].grade)) progression.push({ grade: a.grade, at });
    }
    const target = a.style === 'Flash' ? result.hardestFlash : a.style === 'Onsight' ? result.hardestOnsight : null;
    if (target && (!target[a.system] || rank > gradeRank(a.system, target[a.system].grade))) target[a.system] = { grade: a.grade, at };
  });
  Object.keys(result.pyramids).forEach(system => result.pyramids[system].sort((a, b) => gradeRank(system, a.grade) - gradeRank(system, b.grade)));
  Object.keys(result.pyramids).forEach(system => {
    const maximum = Math.max(...result.pyramids[system].map(item => item.count));
    result.mostSent[system] = result.pyramids[system].filter(item => item.count === maximum).map(item => ({ ...item }));
  });
  return result;
}
