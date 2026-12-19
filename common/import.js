import { bytes } from './areas.js';
import { validFix } from './outdoor.js';
import { gradeIndex, gradeRank, systemsByDiscipline } from './grades.js';
import { createSession, startAttempt, finishAttempt, finishSession, modes, styles, recordedLaps } from './session.js';
import { locatedPauses } from './navigation.js';

const EPOCH = 631065600000;
const MAX_DURATION = 4294967 * 1000;
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
function check(ok, message) { if (!ok) throw new Error(message); }
function number(value, min, max = Number.MAX_VALUE) { return Number.isFinite(value) && value >= min && value <= max; }
function timestamp(value, min, max) { return Number.isSafeInteger(value) && number(value, min, max); }
function shape(value, required, optional, label) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    required.every(key => own(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key)),
  'Invalid ' + label + ' fields');
}
function list(value, min, max, label) {
  check(Array.isArray(value) && value.length >= min && value.length <= max, 'Invalid ' + label + ' count');
  for (let i = 0; i < value.length; i++) check(own(value, i), label + ' cannot be sparse');
}
function measurements(value, keys) {
  const result = {};
  for (const key of keys) if (own(value, key)) {
    const hr = key === 'avgHeartRate' || key === 'maxHeartRate';
    check(number(value[key], hr ? 1 : 0, hr ? 254 : Number.MAX_VALUE), 'Invalid ' + key);
    result[key] = value[key];
  }
  check(result.avgHeartRate === undefined || result.maxHeartRate === undefined || result.avgHeartRate <= result.maxHeartRate,
    'Average heart rate exceeds maximum');
  return result;
}
function routeName(value) {
  check(typeof value === 'string' && !/[\x00-\x1f\x7f]/.test(value) && value.trim().length >= 1 && value.trim().length <= 120,
    'Route name must be 1–120 printable characters');
  return value.trim();
}
function pausedBetween(pauses, from, to) {
  return pauses.reduce((total, pause) => total + Math.max(0, Math.min(to, pause[1]) - Math.max(from, pause[0])), 0);
}
function traceHeart(readings, from, to, finish) {
  let hrSum = 0, hrCount = 0, hrMax = null;
  for (const [at, hr] of readings) {
    if (at < from || (at >= to && !(at === to && to === finish))) continue;
    hrSum += hr; hrCount++;
    hrMax = hrMax === null ? hr : Math.max(hrMax, hr);
  }
  return { hrSum, hrCount, hrMax };
}
function activity(row) {
  shape(row, ['format', 'mode', 'startedAt', 'finishedAt', 'pausedMs', 'trace', 'traceInterval', 'sourceSamples', 'attempts'],
    ['pauses', 'distanceM', 'gainM', 'calories', 'avgHeartRate', 'maxHeartRate'], 'import activity');
  check(['FIT', 'TCX'].includes(row.format) && ['Outdoor', 'Indoor', 'Boulder'].includes(row.mode), 'Choose FIT or TCX and an eligible mode');
  check(timestamp(row.startedAt, EPOCH, EPOCH + 4294967293 * 1000) &&
    timestamp(row.finishedAt, row.startedAt + 1, EPOCH + 4294967294 * 1000), 'Invalid activity timestamps');
  const wall = row.finishedAt - row.startedAt;
  check(wall <= MAX_DURATION && Number.isSafeInteger(row.pausedMs) && number(row.pausedMs, 0, wall - 1), 'Invalid active duration or pausedMs');
  const summary = measurements(row, ['distanceM', 'gainM', 'calories', 'avgHeartRate', 'maxHeartRate']);
  const session = createSession(row.mode, row.startedAt);
  session.pausedMs = row.pausedMs;
  session.finishedAt = row.finishedAt;
  if (own(row, 'pauses')) {
    list(row.pauses, 0, 1000, 'pause');
    let total = 0, previous = row.startedAt;
    session.pauses = row.pauses.map(pause => {
      list(pause, 2, 2, 'pause pair');
      check(timestamp(pause[0], previous, row.finishedAt) && timestamp(pause[1], pause[0] + 1, row.finishedAt), 'Invalid or overlapping pause');
      previous = pause[1]; total += pause[1] - pause[0];
      return pause.slice();
    });
    check(total === row.pausedMs, 'Pause intervals do not match pausedMs');
  }
  list(row.trace, 0, 240, 'trace');
  check(number(row.traceInterval, Number.MIN_VALUE) && row.traceInterval <= MAX_DURATION / 1000, 'Invalid traceInterval');
  check(Number.isInteger(row.sourceSamples) && number(row.sourceSamples, 0, 100000), 'Invalid sourceSamples');
  let previous = -1;
  session.trace = row.trace.map(sample => {
    list(sample, 5, 5, 'trace row');
    check(number(sample[0], 0, wall / 1000) && sample[0] > previous, 'Trace must be ordered within the activity');
    check(sample[1] === null || number(sample[1], 1, 254), 'Invalid trace heart rate');
    check(sample[2] === null || number(sample[2], -500, 12606.8), 'Invalid trace altitude');
    const empty = sample[3] === null && sample[4] === null;
    check(empty || (row.mode !== 'Indoor' && validFix({ lat: sample[3], lon: sample[4] })), 'Invalid trace GPS or Indoor coordinates');
    previous = sample[0];
    return sample.slice();
  });
  check(row.sourceSamples >= session.trace.filter(sample => sample.slice(1).some(value => value !== null)).length, 'sourceSamples is less than retained observations');
  session.traceInterval = row.traceInterval;
  session.imported = { format: row.format, sourceSamples: row.sourceSamples };
  for (const key of ['distanceM', 'gainM', 'avgHeartRate', 'maxHeartRate']) if (own(summary, key)) session.imported[key] = summary[key];
  if (own(summary, 'calories')) session.calorieDelta = summary.calories;
  list(row.attempts, 0, 500, 'attempt');
  check(!row.attempts.length || locatedPauses(session), 'Mapped climbs need located pauses');
  previous = row.startedAt;
  let ascent = 0;
  // Build explicit mapped climbs only. Source totals never create climb entries.
  session.finishedAt = null;
  for (const value of row.attempts) {
    shape(value, ['startedAt', 'finishedAt', 'discipline', 'system', 'grade', 'style'],
      ['ascentM', 'avgHeartRate', 'maxHeartRate', 'routeName'], 'mapped climb');
    check(timestamp(value.startedAt, previous, row.finishedAt) && timestamp(value.finishedAt, value.startedAt + 1, row.finishedAt),
      'Mapped climbs must be ordered and disjoint within the activity');
    check(modes[row.mode].includes(value.discipline) && systemsByDiscipline[value.discipline].includes(value.system), 'Invalid climb discipline or system');
    const rank = row.mode === 'Outdoor' ? gradeRank : gradeIndex;
    check(value.grade === null || rank(value.system, value.grade, value.discipline) >= 0, 'Invalid climb grade');
    check(styles.includes(value.style), 'Choose an explicit climb style');
    const measured = measurements(value, ['ascentM', 'avgHeartRate', 'maxHeartRate']);
    const name = own(value, 'routeName') ? routeName(value.routeName) : null;
    const pausedMs = pausedBetween(session.pauses || [], value.startedAt, value.finishedAt);
    check(value.finishedAt - value.startedAt > pausedMs, 'Mapped climb has no active duration');
    const attempt = startAttempt(session, value.startedAt, value);
    attempt.pausedMs = pausedMs;
    finishAttempt(session, value.finishedAt, { style: value.style });
    delete attempt.falls;
    Object.assign(attempt, measured);
    if (name !== null) attempt.routeName = name;
    ascent += attempt.ascentM || 0;
    check(Number.isFinite(ascent), 'Mapped climb ascent total is too large');
    previous = value.finishedAt;
  }
  finishSession(session, row.finishedAt);
  const readings = session.trace.map(sample => [session.startedAt + sample[0] * 1000, sample[1]])
    .filter(([at, hr]) => hr !== null && !(session.pauses || []).some(pause => at >= pause[0] && at < pause[1]));
  Object.assign(session, traceHeart(readings, row.startedAt, row.finishedAt, row.finishedAt));
  for (let index = 0; index < session.attempts.length; index++) {
    const attempt = session.attempts[index], supplied = row.attempts[index];
    Object.assign(attempt, traceHeart(readings, attempt.startedAt, attempt.finishedAt, row.finishedAt));
    if (attempt.avgHeartRate === null) attempt.avgHeartRate = attempt.hrCount ? attempt.hrSum / attempt.hrCount : null;
    if (attempt.maxHeartRate === null) attempt.maxHeartRate = attempt.hrMax;
    if (attempt.avgHeartRate !== null && attempt.maxHeartRate !== null && attempt.avgHeartRate > attempt.maxHeartRate) {
      if (own(supplied, 'avgHeartRate') && !own(supplied, 'maxHeartRate')) attempt.maxHeartRate = null;
      if (own(supplied, 'maxHeartRate') && !own(supplied, 'avgHeartRate')) attempt.avgHeartRate = null;
    }
  }
  session.tracePhases = session.trace.map(sample => {
    const at = session.startedAt + sample[0] * 1000;
    return session.attempts.some(attempt => at >= attempt.startedAt && (at < attempt.finishedAt || (at === attempt.finishedAt && at === session.finishedAt))) &&
      !(session.pauses || []).some(pause => at >= pause[0] && at < pause[1]) ? 'climb' : null;
  });
  check(recordedLaps(session) !== null, 'Invalid mapped climb timings');
  return session;
}

export function readImports(value) {
  const raw = typeof value === 'string' ? value : JSON.stringify(value);
  check(typeof raw === 'string' && bytes(raw) <= 2 * 1024 * 1024, 'Import transport exceeds 2 MiB');
  const input = typeof value === 'string' ? JSON.parse(value) : value;
  shape(input, ['activities'], [], 'import transport');
  list(input.activities, 1, 100, 'activity');
  return input.activities.map(activity);
}
