import { gradeRank, outdoorGrades, boulderGrades } from './grades.js';
import { getTotals } from './session.js';
import { locatedPauses } from './navigation.js';

export function travelDistanceSummary(session) {
  if (session?.mode !== 'Outdoor' || session.mountain !== true || session.distance3D !== true) return null;
  let distanceM = 0, horizontalM = 0, paired = 0, legs = 0;
  let distanceKnown = true, horizontalKnown = true, coverageKnown = true;
  for (const phase of ['approach', 'descent']) {
    const stats = session.phaseStats?.[phase];
    if (!stats || typeof stats !== 'object' || Array.isArray(stats) || !Number.isSafeInteger(stats.gpsCount) || stats.gpsCount <= 0) continue;
    legs += stats.gpsCount;
    const distance = Number.isFinite(stats.distanceM) && stats.distanceM >= 0;
    const horizontal = distance && Number.isFinite(stats.horizontalM) && stats.horizontalM >= 0 && stats.horizontalM <= stats.distanceM;
    const coverage = horizontal && Number.isSafeInteger(stats.distance3DCount) && stats.distance3DCount >= 0 && stats.distance3DCount <= stats.gpsCount;
    if (distance) distanceM += stats.distanceM;
    else distanceKnown = false;
    if (horizontal) horizontalM += stats.horizontalM;
    else horizontalKnown = false;
    if (coverage) paired += stats.distance3DCount;
    else coverageKnown = false;
  }
  return {
    distanceM: legs && distanceKnown && Number.isFinite(distanceM) ? distanceM : null,
    horizontalM: legs && horizontalKnown && Number.isFinite(horizontalM) ? horizontalM : null,
    paired: coverageKnown && Number.isSafeInteger(paired) ? paired : null,
    legs: Number.isSafeInteger(legs) ? legs : 0,
  };
}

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
  const phasesToShow = ['approach', 'prep', 'climb', 'rest', 'descent'].filter(name =>
    name === 'climb' || name === 'rest' || totals[name] > 0 ||
    (phases[name] && typeof phases[name] === 'object' && !Array.isArray(phases[name])));
  return [
    { name: 'Overall', duration: totals.totalDuration, ...metrics(['approach', 'prep', 'descent', 'rest', 'climb']) },
    ...phasesToShow.map(name => ({ name, duration: totals[name], ...metrics([name]) })),
  ];
}

export function pitchPausesKnown(session) {
  if (!session || typeof session !== 'object') return false;
  const pauses = Array.isArray(session.pauses) ? session.pauses : [];
  if (session.pauses != null && !Array.isArray(session.pauses)) return false;
  let pausedMs = session.pausedMs;
  if (pausedMs === undefined && pauses.length) pausedMs = pauses.reduce((sum, pause) =>
    Array.isArray(pause) && pause.length === 2 && pause.every(Number.isFinite) ? sum + pause[1] - pause[0] : NaN, 0);
  if (pausedMs !== undefined && (!Number.isFinite(pausedMs) || pausedMs < 0)) return false;
  const value = pausedMs === undefined ? session : { ...session, pausedMs };
  return locatedPauses(value) && !(pauses.length && !(pausedMs > 0));
}

export function difficultyRows(session) {
  const attempts = session && Array.isArray(session.attempts) ? session.attempts : [];
  const start = session && session.startedAt, finish = session && session.finishedAt;
  const timelineValid = Number.isFinite(start) && Number.isFinite(finish) && finish >= start;
  const pauses = session && Array.isArray(session.pauses) ? session.pauses : [];
  const pausesValid = pitchPausesKnown(session);
  const trace = pausesValid && session && Array.isArray(session.trace) ? session.trace.slice(0, 240) : [];
  const seconds = timelineValid ? (finish - start) / 1000 : 0;
  const interval = session && Number.isFinite(session.traceInterval) && session.traceInterval > 0
    ? session.traceInterval : 5;
  let previousTime = -1;
  const samples = trace.map(row => {
    if (!Array.isArray(row) || !Number.isFinite(row[0]) || row[0] < 0 || row[0] > seconds || row[0] <= previousTime) return null;
    previousTime = row[0];
    return { time: row[0], altitude: Number.isFinite(row[2]) ? row[2] : null };
  });
  const edges = [];
  for (let index = 1; index < samples.length; index += 1) {
    const before = samples[index - 1], after = samples[index];
    if (!before || !after || before.altitude === null || after.altitude === null ||
        after.time <= before.time || after.time - before.time > interval * 1.5) continue;
    edges.push({ start: before.time, end: after.time, delta: after.altitude - before.altitude });
  }
  return attempts.map(attempt => {
    let segments = [];
    if (timelineValid && pausesValid && attempt && Number.isFinite(attempt.startedAt) && Number.isFinite(attempt.finishedAt) &&
        attempt.startedAt >= start && attempt.finishedAt <= finish && attempt.finishedAt > attempt.startedAt) {
      segments = [[attempt.startedAt, attempt.finishedAt]];
      pauses.forEach(([pauseStart, pauseEnd]) => {
        segments = segments.flatMap(([left, right]) => pauseEnd <= left || pauseStart >= right ? [[left, right]] :
          [[left, Math.min(pauseStart, right)], [Math.max(pauseEnd, left), right]].filter(([from, to]) => to > from));
      });
    }
    const elevation = [];
    segments = segments.map(([left, right]) => {
      let gain = 0, loss = 0, count = 0;
      for (const edge of edges) {
        const t0 = start + edge.start * 1000, t1 = start + edge.end * 1000;
        if (t0 < left || t1 > right) continue;
        const rise = Math.max(0, edge.delta), drop = Math.max(0, -edge.delta);
        gain += rise; loss += drop; count++;
        elevation.push({ start: edge.start * 1000, end: edge.end * 1000, gainM: rise, lossM: drop });
      }
      return { start: left - start, end: right - start, gainM: count ? gain : null, lossM: count ? loss : null };
    });
    const ladder = attempt && (attempt.discipline === 'boulder' ? boulderGrades : outdoorGrades)[attempt.system];
    return { system: attempt && attempt.system, grade: attempt && attempt.grade,
      rank: attempt ? gradeRank(attempt.system, attempt.grade, attempt.discipline === 'boulder' ? 'boulder' : 'rock') : -1,
      levels: Array.isArray(ladder) ? ladder.length : 0,
      gainM: attempt && Number.isFinite(attempt.ascentM) ? attempt.ascentM : null,
      lossM: attempt && Number.isFinite(attempt.lossM) ? attempt.lossM : null, segments, elevation };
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
