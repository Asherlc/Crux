import { Decoder, Stream } from '@garmin/fitsdk';
import { validFix } from '../common/outdoor.js';

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_SECONDS = 4294967;
const finite = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const time = value => value instanceof Date && Number.isSafeInteger(value.getTime()) && value.getTime() >= 0 ? value.getTime() : null;
const hr = value => Number.isInteger(value) && finite(value, 1, 254) ? value : null;
const altitude = value => finite(value, -500, 12606.8) ? value : null;
function requireValue(ok, message) { if (!ok) throw new Error(message); }
function summary(target, source) {
  for (const [key, field, min, max] of [
    ['distanceM', 'totalDistance', 0, Number.MAX_SAFE_INTEGER], ['gainM', 'totalAscent', 0, Number.MAX_SAFE_INTEGER],
    ['calories', 'totalCalories', 0, Number.MAX_SAFE_INTEGER], ['avgHeartRate', 'avgHeartRate', 1, 254], ['maxHeartRate', 'maxHeartRate', 1, 254]
  ]) if (finite(source[field], min, max)) target[key] = source[field];
  if (target.avgHeartRate > target.maxHeartRate) {
    delete target.avgHeartRate;
    delete target.maxHeartRate;
    target.warnings.push('Inconsistent summary heart rates omitted.');
  }
}

function pauseLocations(events, start, end, pausedMs, stamp) {
  if (pausedMs === 0) return [];
  let stopped = null;
  let previous = start;
  const pauses = [];
  for (const event of events) {
    if (event.event !== 'timer') continue;
    const at = time(event.timestamp);
    if (at === null) return null;
    if (at === stamp && ['stop', 'stopAll', 'stopDisable', 'stopDisableAll'].includes(event.eventType)) continue;
    if (at < start || at > end) continue;
    if (at < previous) return null;
    previous = at;
    if (event.eventType === 'start') {
      if (stopped !== null) {
        if (at <= stopped) return null;
        pauses.push([stopped, at]);
        if (pauses.length > 1000) return null;
        stopped = null;
      }
    } else if (['stop', 'stopAll', 'stopDisable', 'stopDisableAll'].includes(event.eventType)) {
      if (stopped !== null) return null;
      stopped = at;
    }
  }
  if (stopped !== null && stopped < end) pauses.push([stopped, end]);
  if (pauses.length > 1000) return null;
  const total = pauses.reduce((sum, p) => sum + p[1] - p[0], 0);
  return total === pausedMs ? pauses : null;
}

function traceRows(records, start, end, stamp, pauses, warnings) {
  const byTime = new Map();
  let omitted = 0, duplicates = 0;
  for (const record of records) {
    const recordedAt = time(record.timestamp);
    const at = recordedAt === stamp ? end : recordedAt;
    if (at === null) { omitted++; continue; }
    if (at < start || at > end) continue;
    const point = { lat: record.positionLat * 180 / 2147483648, lon: record.positionLong * 180 / 2147483648 };
    const fix = Number.isInteger(record.positionLat) && Number.isInteger(record.positionLong) && validFix(point);
    const row = [(at - start) / 1000, hr(record.heartRate), altitude(record.enhancedAltitude) ?? altitude(record.altitude),
      fix ? point.lat : null, fix ? point.lon : null];
    if (byTime.has(at)) duplicates++;
    byTime.set(at, row);
  }
  const ordered = [...byTime.entries()].sort((a, b) => a[0] - b[0]);
  const trace = [];
  let pauseIndex = 0;
  for (let i = 0; i < ordered.length; i++) {
    const [at, row] = ordered[i];
    if (i && pauses) {
      const before = ordered[i - 1][0];
      while (pauseIndex < pauses.length && pauses[pauseIndex][1] <= before) pauseIndex++;
      const pause = pauses[pauseIndex];
      if (pause && pause[0] < at && pause[1] > before) {
        const gap = Math.max(before + 1, pause[0]);
        if (gap < at) trace.push([(gap - start) / 1000, null, null, null, null]);
      }
    }
    trace.push(row);
  }
  requireValue(trace.length <= 100000, 'FIT trace exceeds 100000 observations including gaps');
  if (omitted) warnings.push(`${omitted} records without valid timestamps omitted.`);
  if (duplicates) warnings.push(`${duplicates} duplicate record timestamps replaced by the last recorded observation.`);
  return trace;
}

function lapRows(messages, start, end, stamp, warnings) {
  const laps = [];
  let malformed = false;
  for (const lap of messages) {
    const from = time(lap.startTime);
    const recordedEnd = time(lap.timestamp);
    const to = recordedEnd === stamp ? end : recordedEnd;
    if (from === null || to === null) { malformed = true; continue; }
    if (to <= start || from >= end) continue;
    if (from < start || to > end || to <= from) { malformed = true; continue; }
    const row = { startedAt: from, finishedAt: to,
      category: lap.intensity === 'active' ? 'active' : ['recovery', 'rest'].includes(lap.intensity) ? 'recovery' : 'unknown' };
    if (finite(lap.totalAscent, 0, Number.MAX_SAFE_INTEGER)) row.ascentM = lap.totalAscent;
    if (hr(lap.avgHeartRate) !== null) row.avgHeartRate = lap.avgHeartRate;
    if (hr(lap.maxHeartRate) !== null) row.maxHeartRate = lap.maxHeartRate;
    laps.push(row);
  }
  requireValue(laps.length <= 500, 'FIT recording exceeds 500 laps');
  laps.sort((a, b) => a.startedAt - b.startedAt);
  if (laps.some((lap, i) => i && lap.startedAt < laps[i - 1].finishedAt)) {
    warnings.push('Overlapping lap times omitted.');
    return [];
  }
  if (malformed) warnings.push('Laps with invalid or out-of-session times omitted.');
  return laps;
}

export function readFit(bytes) {
  requireValue(bytes instanceof Uint8Array && bytes.byteLength >= 14 && bytes.byteLength <= MAX_BYTES, 'FIT input must be 14 bytes to 16 MiB');
  const header = bytes[0];
  requireValue(header === 12 || header === 14, 'Invalid FIT header');
  const dataSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true);
  requireValue(header + dataSize + 2 === bytes.byteLength, 'Invalid FIT length or concatenated files');
  const decoder = new Decoder(Stream.fromByteArray(bytes));
  requireValue(decoder.isFIT() && decoder.checkIntegrity(), 'Invalid FIT header or CRC');
  // Component expansion can overwrite an explicitly recorded enhanced altitude.
  // Keep raw record fields and timestamps rather than synthesizing merged rows.
  const { messages, errors } = decoder.read({ expandComponents: false, mergeHeartRates: false });
  requireValue(!errors.length, 'Malformed FIT messages');
  requireValue(messages.fileIdMesgs?.length === 1 && messages.fileIdMesgs[0].type === 'activity' &&
    messages.activityMesgs?.length === 1 && [undefined, 'stop', 'stopAll'].includes(messages.activityMesgs[0].eventType), 'FIT must contain a completed activity');
  const sessions = messages.sessionMesgs || [];
  requireValue(sessions.length > 0, 'FIT has no completed sessions');
  requireValue(sessions.length === 1, 'Multiple sessions and multisport FIT files are unsupported');
  const records = messages.recordMesgs || [];
  requireValue(records.length <= 100000, 'FIT exceeds 100000 records');
  const activityEnd = time(messages.activityMesgs[0].timestamp);
  const session = sessions[0];
  const startedAt = time(session.startTime), stamp = time(session.timestamp);
  const elapsed = session.totalElapsedTime, active = session.totalTimerTime;
  requireValue(startedAt !== null && stamp !== null && finite(elapsed, 0.001, MAX_SECONDS) &&
    finite(active, 0.001, elapsed), 'Invalid FIT session times or duration');
  const finishedAt = startedAt + Math.round(elapsed * 1000);
  requireValue(Number.isSafeInteger(finishedAt) && Math.abs(stamp - finishedAt) <= 1000 &&
    activityEnd !== null && activityEnd + 1000 >= finishedAt, 'FIT session timestamps disagree with elapsed time');
  const pausedMs = Math.round(elapsed * 1000) - Math.round(active * 1000);
  const warnings = [];
  if (stamp !== finishedAt) warnings.push('Second-precision FIT boundaries aligned with recorded elapsed duration.');
  const pauses = pauseLocations(messages.eventMesgs || [], startedAt, finishedAt, pausedMs, stamp);
  if (pauses === null) warnings.push('Timer pauses could not be located consistently. Lap boundaries omitted.');
  const recording = { format: 'FIT', sport: typeof session.sport === 'string' ? session.sport : 'unknown',
    startedAt, finishedAt, pausedMs, ...(pauses === null ? {} : { pauses }),
    trace: traceRows(records, startedAt, finishedAt, stamp, pauses, warnings),
    laps: pauses === null ? [] : lapRows(messages.lapMesgs || [], startedAt, finishedAt, stamp, warnings), warnings };
  summary(recording, session);
  return [recording];
}
