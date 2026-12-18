import { Encoder, Profile } from "@garmin/fitsdk";

const EPOCH = 631065600000;
const MAX_DURATION = 4294967;
function check(ok, message) { if (!ok) throw new Error(message); }
function number(value, min, max) { return Number.isFinite(value) && value >= min && value <= max; }

// Browser/Node tool only: the watch never imports the SDK.
export function encodeSession(session) {
  check(session && typeof session === "object", "Paste a completed session object");
  const { startedAt, finishedAt } = session;
  check(number(startedAt, EPOCH, EPOCH + 4294967293 * 1000) && number(finishedAt, startedAt + 1, EPOCH + 4294967294 * 1000), "Invalid session timestamps");
  check(session.phase === "finished" && !session.current && session.pausedAt == null, "Session must be completed");
  const elapsed = (finishedAt - startedAt) / 1000;
  const pausedMs = session.pausedMs === undefined ? 0 : session.pausedMs;
  check(elapsed <= MAX_DURATION && number(pausedMs, 0, elapsed * 1000), "Invalid session duration or pausedMs");
  check(Array.isArray(session.attempts), "Invalid attempts");
  let ascent = 0;
  session.attempts.forEach(a => {
    check(a && typeof a === "object" && (a.ascentM == null || number(a.ascentM, 0, 65534)), "Invalid attempt ascent");
    ascent += a.ascentM || 0;
  });
  check(ascent <= 65534, "Ascent exceeds FIT range");
  const pauses = session.pauses === undefined ? [] : session.pauses;
  check(Array.isArray(pauses) && pauses.length <= 100000, "Invalid pauses");
  let previousEnd = startedAt;
  let pauseTotal = 0;
  pauses.forEach(p => {
    check(Array.isArray(p) && p.length === 2 && number(p[0], previousEnd, finishedAt) && number(p[1], p[0] + 1, finishedAt), "Invalid or overlapping pauses");
    previousEnd = p[1]; pauseTotal += p[1] - p[0];
  });
  check(session.pauses === undefined || Math.abs(pauseTotal - pausedMs) < 1, "Pause intervals do not match pausedMs");
  const trace = session.trace === undefined ? [] : session.trace;
  check(Array.isArray(trace) && trace.length <= 100000, "Invalid trace (maximum 100000 samples)");
  let previousTime = -1;
  trace.forEach(t => {
    check(Array.isArray(t) && t.length === 5 && number(t[0], 0, elapsed) && t[0] > previousTime, "Trace must be ordered within the session");
    check(t[1] === null || number(t[1], 1, 254), "Invalid trace heart rate");
    check(t[2] === null || number(t[2], -500, 12606.8), "Invalid trace altitude");
    check((t[3] === null && t[4] === null) || (number(t[3], -90, 90) && number(t[4], -180, 180)), "Invalid trace position");
    previousTime = t[0];
  });
  const hrs = trace.filter(t => t[1] !== null).map(t => t[1]);
  check(session.hrCount === undefined || number(session.hrCount, 0, Number.MAX_SAFE_INTEGER), "Invalid heart rate count");
  const avg = session.hrCount > 0 ? session.hrSum / session.hrCount : (hrs.length ? hrs.reduce((a,b) => a+b,0) / hrs.length : null);
  const max = session.hrMax == null ? (hrs.length ? hrs.reduce((a,b) => Math.max(a,b),0) : null) : session.hrMax;
  check(avg === null || number(avg, 1, 254), "Invalid average heart rate");
  check(max === null || number(max, 1, 254), "Invalid maximum heart rate");
  check(avg === null || max === null || avg <= max, "Average heart rate exceeds maximum");
  const encoder = new Encoder();
  const write = (type, data) => encoder.onMesg(Profile.MesgNum[type], data);
  const date = ms => new Date(ms);
  write("FILE_ID", { type: "activity", manufacturer: "development", product: 1, serialNumber: 0, timeCreated: date(startedAt) });
  const timeline = [];
  const event = (ms, eventType) => timeline.push({ ms, type: "EVENT", data: { timestamp: date(ms), event: "timer", eventType, eventGroup: 0 } });
  event(startedAt, "start");
  pauses.forEach(p => { event(p[0], "stopAll"); event(p[1], "start"); });
  trace.forEach(t => {
    const ms = startedAt + t[0] * 1000;
    const data = { timestamp: date(ms) };
    if (t[1] !== null) data.heartRate = Math.round(t[1]);
    if (t[2] !== null) data.altitude = t[2];
    if (t[3] !== null) {
      data.positionLat = Math.round(t[3] * 2147483648 / 180);
      // +180 wraps to -180; 0x7fffffff is FIT invalid.
      data.positionLong = Math.min(2147483646, Math.round((t[4] === 180 ? -180 : t[4]) * 2147483648 / 180));
    }
    timeline.push({ ms, type: "RECORD", data });
  });
  event(finishedAt, "stopAll");
  timeline.sort((a,b) => a.ms-b.ms).forEach(m => write(m.type, m.data));
  const totals = { timestamp: date(finishedAt), startTime: date(startedAt), sport: "rockClimbing", subSport: "generic", totalElapsedTime: elapsed, totalTimerTime: elapsed - pausedMs / 1000, totalAscent: Math.round(ascent) };
  if (avg !== null) totals.avgHeartRate = Math.round(avg);
  if (max !== null) totals.maxHeartRate = Math.round(max);
  write("LAP", { ...totals, messageIndex: 0, event: "lap", eventType: "stop", lapTrigger: "sessionEnd" });
  write("SESSION", { ...totals, messageIndex: 0, event: "session", eventType: "stop", firstLapIndex: 0, numLaps: 1, trigger: "activityEnd" });
  write("ACTIVITY", { timestamp: date(finishedAt), totalTimerTime: totals.totalTimerTime, numSessions: 1, type: "manual", event: "activity", eventType: "stop" });
  return encoder.close();
}
