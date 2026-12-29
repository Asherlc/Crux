import { Encoder, Profile } from "@garmin/fitsdk";
import { recordedLaps } from "./session.js";
import { systemsByDiscipline } from "./grades.js";
import { hangIntervals } from "./hangboard.js";
import { validFix } from "./outdoor.js";
import { zoneLoad } from "./load.js";
import { recoverySummary } from "./recovery.js";

const EPOCH = 631065600000;
const MAX_DURATION = 4294967;
function check(ok, message) { if (!ok) throw new Error(message); }
function number(value, min, max) { return Number.isFinite(value) && value >= min && value <= max; }

export function phaseDistance(session) {
  let distance = null;
  for (const phase of ["approach", "prep", "rest", "climb", "descent"]) {
    const stats = session.phaseStats?.[phase];
    if (stats && Number.isFinite(stats.gpsCount) && stats.gpsCount > 0 && number(stats.distanceM, 0, Number.MAX_VALUE)) {
      distance = (distance === null ? 0 : distance) + stats.distanceM;
    }
  }
  return Number.isFinite(distance) ? distance : null;
}

// Original recording totals are separate from reduced trace and mapped climbs.
export function importedSummary(session, fit = true, avg = null, max = null) {
  const source = session.imported;
  if (!source || Array.isArray(source) || !Object.hasOwn(source, "format") || !["FIT", "TCX"].includes(source.format) ||
      !Object.hasOwn(source, "sourceSamples") || !Number.isInteger(source.sourceSamples) || !number(source.sourceSamples, 0, 100000)) return null;
  const result = {};
  for (const [key, min, max] of [["distanceM", 0, fit ? 42949672.94 : Number.MAX_VALUE], ["gainM", 0, fit ? 65534 : Number.MAX_VALUE], ["avgHeartRate", 1, 254], ["maxHeartRate", 1, 254]]) {
    if (Object.hasOwn(source, key) && number(source[key], min, max)) result[key] = source[key];
  }
  if (result.avgHeartRate > result.maxHeartRate) { delete result.avgHeartRate; delete result.maxHeartRate; }
  const average = result.avgHeartRate ?? avg;
  const maximum = result.maxHeartRate ?? max;
  result.avg = average;
  result.max = maximum;
  if (average !== null && maximum !== null && average > maximum) {
    if (result.avgHeartRate !== undefined && result.maxHeartRate === undefined) result.max = null;
    else if (result.maxHeartRate !== undefined && result.avgHeartRate === undefined) result.avg = null;
  }
  return result;
}

// The Zepp phone service and Field Room share this encoder. The watch never imports it.
function validateSession(session) {
  check(session && typeof session === "object", "Paste a completed session object");
  const { startedAt, finishedAt } = session;
  check(number(startedAt, EPOCH, EPOCH + 4294967293 * 1000) && number(finishedAt, startedAt + 1, EPOCH + 4294967294 * 1000), "Invalid session timestamps");
  check(session.phase === "finished" && !session.current && session.pausedAt == null, "Session must be completed");
  const elapsed = (finishedAt - startedAt) / 1000;
  const pausedMs = session.pausedMs === undefined ? 0 : session.pausedMs;
  check(elapsed <= MAX_DURATION && number(pausedMs, 0, elapsed * 1000), "Invalid session duration or pausedMs");
  check(Array.isArray(session.attempts), "Invalid attempts");
  let ascent = 0;
  let hasAscent = session.attempts.length === 0;
  session.attempts.forEach(a => {
    check(a && typeof a === "object" && (a.ascentM == null || number(a.ascentM, 0, 65534)), "Invalid attempt ascent");
    if (Number.isFinite(a.ascentM)) { ascent += a.ascentM; hasAscent = true; }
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
  let imported = importedSummary(session);
  const hrs = trace.filter(t => t[1] !== null && (!imported || !pauses.some(p => {
    const at = startedAt + t[0] * 1000;
    return at >= p[0] && at < p[1];
  }))).map(t => t[1]);
  check(session.hrCount === undefined || number(session.hrCount, 0, Number.MAX_SAFE_INTEGER), "Invalid heart rate count");
  let avg = session.hrCount > 0 ? session.hrSum / session.hrCount : (hrs.length ? hrs.reduce((a,b) => a+b,0) / hrs.length : null);
  let max = session.hrMax == null ? (hrs.length ? hrs.reduce((a,b) => Math.max(a,b),0) : null) : session.hrMax;
  imported = imported && importedSummary(session, true, avg, max);
  if (imported) {
    avg = imported.avg;
    max = imported.max;
    if (!session.attempts.length) hasAscent = false;
  }
  check(avg === null || number(avg, 1, 254), "Invalid average heart rate");
  check(max === null || number(max, 1, 254), "Invalid maximum heart rate");
  check(avg === null || max === null || avg <= max, "Average heart rate exceeds maximum");
  return { startedAt, finishedAt, elapsed, pausedMs, ascent: imported?.gainM ?? (session.mode !== "Hangboard" && hasAscent ? ascent : null), pauses, trace, avg, max, imported };
}

function heartFields(avg, max) {
  check(avg == null || number(avg, 1, 254), "Invalid lap average heart rate");
  check(max == null || number(max, 1, 254), "Invalid lap maximum heart rate");
  check(avg == null || max == null || avg <= max, "Invalid lap heart rate summary");
  const fields = {};
  if (avg != null) fields.avgHeartRate = Math.round(avg);
  if (max != null) fields.maxHeartRate = Math.round(max);
  return fields;
}

// Translate active plan boundaries through actual pause intervals, never beyond
// the recorded finish. Pauses exactly at a boundary remain an implicit gap.
function hangboardAttempts(session, data) {
  check(session.discipline === "hangboard" && session.attempts.length === 0, "Invalid Hangboard session");
  check(data.pausedMs === 0 || session.pauses !== undefined, "Hangboard export requires recorded pause intervals");
  const holds = hangIntervals(session.plan);
  check(Array.isArray(holds) && holds.length > 0, "Invalid Hangboard plan");
  const wallTime = (activeMs, endBoundary) => {
    let paused = 0;
    for (const pause of data.pauses) {
      const at = pause[0] - data.startedAt - paused;
      if (activeMs < at || (endBoundary && activeMs === at)) break;
      paused += pause[1] - pause[0];
    }
    return Math.min(data.finishedAt, data.startedAt + activeMs + paused);
  };
  return holds.filter(hold => hold.startMs < data.elapsed * 1000 - data.pausedMs).map(hold => ({
    startedAt: wallTime(hold.startMs, false), finishedAt: wallTime(hold.endMs, true)
  })).filter(hold => hold.finishedAt > hold.startedAt);
}

function sessionLaps(session, data) {
  const { startedAt, finishedAt, pausedMs, pauses, trace } = data;
  const hangboard = session.mode === "Hangboard";
  const attempts = hangboard ? hangboardAttempts(session, data) : session.attempts;
  // Missing legacy boundaries or unlocated pauses cannot be split accurately.
  const untimed = attempts.some(a => a.startedAt == null || a.finishedAt == null);
  const fallback = () => [{ from: startedAt, to: finishedAt, timer: data.elapsed - pausedMs / 1000,
    ...(hangboard ? { intensity: "recovery" } : {}), ascent: data.imported || data.ascent === null ? null : Math.round(data.ascent), heart: heartFields(data.avg, data.max) }];
  const travel = session.mode === "Outdoor" && session.travelLaps !== undefined ? session.travelLaps : [];
  if (Array.isArray(travel) && !travel.length && (!attempts.length || untimed)) return fallback();
  const recorded = hangboard ? attempts.map(attempt => ({ from: attempt.startedAt, to: attempt.finishedAt, attempt })) : recordedLaps(session);
  check(recorded !== null, "Invalid or overlapping attempt/travel timestamps");
  recorded.forEach(({ travel: lap }) => {
    if (!lap) return;
    check(pausedMs === 0 || session.pauses !== undefined, "Travel laps require recorded pause intervals");
    const paused = pauses.reduce((sum, p) => sum + Math.max(0, Math.min(lap.finishedAt, p[1]) - Math.max(lap.startedAt, p[0])), 0);
    check(Math.abs(lap.duration - (lap.finishedAt - lap.startedAt - paused)) < 1, "Travel duration does not match pauses");
    check(lap.distanceM === null || number(lap.distanceM, 0, 42949672.94), "Invalid travel distance");
  });
  let cursor = startedAt;
  const laps = [];
  const add = (from, to, attempt, travel) => {
    if (to <= from) return;
    const overlap = pauses.reduce((total, p) => total + Math.max(0, Math.min(to, p[1]) - Math.max(from, p[0])), 0);
    const hr = trace.filter(t => {
      const at = startedAt + t[0] * 1000;
      return at >= from && (at < to || (to === finishedAt && at === to)) && t[1] !== null &&
        !pauses.some(p => at >= p[0] && at < p[1]);
    }).map(t => t[1]);
    const avg = travel ? travel.avgHeartRate : attempt && (data.imported ? Object.hasOwn(attempt, "avgHeartRate") : attempt.avgHeartRate != null) ? attempt.avgHeartRate :
      (attempt && attempt.hrCount > 0 ? attempt.hrSum / attempt.hrCount : (hr.length ? hr.reduce((a,b) => a+b, 0) / hr.length : null));
    const max = travel ? travel.maxHeartRate : attempt && (data.imported ? Object.hasOwn(attempt, "maxHeartRate") : attempt.maxHeartRate != null) ? attempt.maxHeartRate :
      (attempt && attempt.hrMax != null ? attempt.hrMax : (hr.length ? hr.reduce((a,b) => Math.max(a,b), 0) : null));
    const unclassified = data.imported && !attempt && !travel;
    laps.push({ from, to, attempt: hangboard || data.imported ? null : attempt, timer: (to - from - overlap) / 1000,
      ...(unclassified ? { trigger: to === finishedAt ? "sessionEnd" : null } : { intensity: attempt || travel ? "active" : "recovery" }),
      ...(travel ? { distance: travel.distanceM, trigger: travel.trigger === "distance" ? "distance" : travel.manual ? "manual" : to === finishedAt ? "sessionEnd" : null } : {}),
      ascent: hangboard || travel || unclassified ? null : attempt ? (Number.isFinite(attempt.ascentM) ? attempt.ascentM : null) : 0, heart: heartFields(avg, max) });
  };
  recorded.forEach(lap => {
    check(number(lap.from, cursor, finishedAt) && number(lap.to, lap.from + 1, finishedAt), "Invalid or overlapping attempt/travel timestamps");
    add(cursor, lap.from, null);
    add(lap.from, lap.to, lap.attempt, lap.travel);
    cursor = lap.to;
  });
  add(cursor, finishedAt, null);
  check(laps.length <= 65534, "Too many laps");
  if (pausedMs > 0 && session.pauses === undefined) return fallback();
  // Distribute metre rounding without changing the rounded session ascent sum.
  let ascent = 0;
  let rounded = 0;
  laps.forEach(lap => {
    if (lap.ascent === null) return;
    ascent += lap.ascent;
    const next = Math.round(ascent);
    lap.ascent = next - rounded;
    rounded = next;
  });
  return laps;
}

const fitScales = { V: "vermin", Font: "font", YDS: "yds", French: "french", UIAA: "uiaa",
  Ewbank: "ewbank", Australian: "ewbank", "UK Trad": "britishAdjectival" };
const disciplineValue = value => typeof value === "string" && Object.hasOwn(systemsByDiscipline, value) ? value : null;

function fitSubSport(mode) {
  if (mode === "Hangboard") return { sport: "fitnessEquipment", subSport: "strengthTraining" };
  const subSport = mode === "Boulder" ? "bouldering" : mode === "Indoor" ? "indoorClimbing" : "generic";
  return { sport: "rockClimbing", subSport };
}

function climbFields({ system, grade, send, falls }) {
  const fields = {};
  if (typeof send === "boolean") {
    fields.climbSend = Number(send);
    fields.status = send ? "climbCompleted" : "climbAttempted";
  }
  if (Number.isInteger(falls) && number(falls, 0, 65534)) fields.numFalls = falls;

  // FIT enum numbers are not indexes into the Crux grade ladders.
  const scale = fitScales[system];
  const values = Profile.types[scale + "GradingScale"];
  if (values && typeof grade === "string") {
    const label = system === "YDS" ? grade.replace(/^5[.]/, "5") : grade;
    const token = label.toLowerCase().replace(/\+$/, "plus").replace(/-$/, "minus");
    const code = Object.keys(values).find(key => values[key].toLowerCase() === token);
    if (code !== undefined) {
      fields.climbGradingScale = scale;
      fields.climbGradeValue = Number(code);
    }
  }
  return fields;
}

export function encodeSession(session) {
  const data = validateSession(session);
  const { startedAt, finishedAt, elapsed, pausedMs, ascent, pauses, trace, avg, max } = data;
  const laps = sessionLaps(session, data);
  const sport = fitSubSport(session.mode);
  const encoder = new Encoder();
  const write = (type, data) => encoder.onMesg(Profile.MesgNum[type], data);
  const date = ms => new Date(ms);
  write("FILE_ID", { type: "activity", manufacturer: "development", product: 1, serialNumber: 0, timeCreated: date(startedAt) });
  const load = zoneLoad(session);
  const record = session.recovery;
  // Saved recovery can continue after workout finish. The shared summary honours
  // its finalized elapsedMs snapshot, while the workout timestamps stay intact.
  const recovery = record && number(record.startedAt, startedAt, finishedAt) ? recoverySummary(record) : null;
  const drops = [recovery?.drop60, recovery?.drop120].map(value => Number.isInteger(value) && number(value, -253, 253) ? value : null);
  // FIT base type IDs 136=float32 and 131=sint16, from the installed SDK profile.
  const sessionFields = [
    [0, "crux_zone_load", 136, "AU", Number.isFinite(load) && load >= 0 && Number.isFinite(Math.fround(load)) ? load : null],
    [1, "crux_hr_recovery_60", 131, "bpm", drops[0]],
    [2, "crux_hr_recovery_120", 131, "bpm", drops[1]]
  ].filter(field => field[4] !== null);
  const hasSplitDiscipline = session.mode !== "Hangboard" && laps.some(lap => disciplineValue(lap.attempt?.discipline));
  // Stable Crux application UUID A2404F01-79EC-4CEE-A88C-6ADC97559E14.
  const developerId = { developerDataIndex: 0, applicationId: "a2404f0179ec4ceea88c6adc97559e14".match(/../g).map(byte => parseInt(byte, 16)) };
  const developerFields = {};
  if (sessionFields.length || hasSplitDiscipline) write("DEVELOPER_DATA_ID", developerId);
  sessionFields.forEach(([fieldDefinitionNumber, fieldName, fitBaseTypeId, units, value]) => {
    const description = { developerDataIndex: 0, fieldDefinitionNumber, fitBaseTypeId, fieldName, units,
      scale: 1, offset: 0, nativeMesgNum: Profile.MesgNum.SESSION };
    encoder.addDeveloperField(fieldName, developerId, description);
    write("FIELD_DESCRIPTION", description);
    developerFields[fieldName] = value;
  });
  if (hasSplitDiscipline) {
    // Field 3 is a string developer field on SPLIT for per-attempt discipline.
    const splitDescription = { developerDataIndex: 0, fieldDefinitionNumber: 3, fitBaseTypeId: 7, fieldName: "crux_discipline", units: "",
      scale: 1, offset: 0, nativeMesgNum: Profile.MesgNum.SPLIT };
    encoder.addDeveloperField("crux_discipline", developerId, splitDescription);
    write("FIELD_DESCRIPTION", splitDescription);
  }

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
  laps.forEach((lap, index) => timeline.push({ ms: lap.to, type: "LAP", data: {
    timestamp: date(lap.to), startTime: date(lap.from), ...sport,
    totalElapsedTime: (lap.to - lap.from) / 1000, totalTimerTime: lap.timer, ...(lap.ascent === null ? {} : { totalAscent: lap.ascent }),
    ...lap.heart, ...(lap.distance == null ? {} : { totalDistance: lap.distance }), ...(lap.intensity ? { intensity: lap.intensity } : {}), messageIndex: index,
    event: "lap", eventType: "stop",
    ...(lap.trigger === null ? {} : { lapTrigger: lap.trigger || (index === laps.length - 1 ? "sessionEnd" : "manual") })
  } }));
  let splitIndex = 0;
  laps.forEach((lap, index) => {
    if (!lap.attempt) return;
    const discipline = disciplineValue(lap.attempt.discipline);
    timeline.push({ ms: lap.to, type: "SPLIT", data: {
      messageIndex: splitIndex++, splitType: "climbActive", ...sport,
      timestamp: date(lap.to), startTime: date(lap.from), endTime: date(lap.to),
      totalElapsedTime: (lap.to - lap.from) / 1000, totalTimerTime: lap.timer,
      firstLapIndex: index, numLaps: 1, ...climbFields(lap.attempt),
      ...(discipline ? { developerFields: { crux_discipline: discipline } } : {})
    } });
  });
  timeline.sort((a,b) => a.ms-b.ms).forEach(m => write(m.type, m.data));
  const distance = data.imported?.distanceM ?? (session.mode === "Outdoor" && session.mountain === true ? phaseDistance(session) : null);
  const totals = { timestamp: date(finishedAt), startTime: date(startedAt), ...sport, totalElapsedTime: elapsed, totalTimerTime: elapsed - pausedMs / 1000, ...(ascent === null ? {} : { totalAscent: Math.round(ascent) }),
    ...(number(distance, 0, 42949672.94) ? { totalDistance: distance } : {}) };
  if (avg !== null) totals.avgHeartRate = Math.round(avg);
  if (max !== null) totals.maxHeartRate = Math.round(max);
  const calories = Number.isFinite(session.calorieDelta) ? Math.round(session.calorieDelta) : null;
  const sessionCalories = number(calories, 0, 65534) ? { totalCalories: calories } : {};
  write("SESSION", { ...totals, ...sessionCalories, ...(sessionFields.length ? { developerFields } : {}), messageIndex: 0, event: "session", eventType: "stop", firstLapIndex: 0, numLaps: laps.length, trigger: "activityEnd" });
  write("ACTIVITY", { timestamp: date(finishedAt), totalTimerTime: totals.totalTimerTime, numSessions: 1, type: "manual", event: "activity", eventType: "stop" });
  return encoder.close();
}

// Strava can reject activities with zero RECORD messages. Phone uploads with
// no sensor trace add timestamp-only start and finish records; no invented metrics.
export function encodeUploadSession(session) {
  const trace = Array.isArray(session?.trace) && session.trace.length ? session.trace : null;
  if (trace) return encodeSession(session);
  const elapsed = (session.finishedAt - session.startedAt) / 1000;
  return encodeSession({ ...session, trace: [[0, null, null, null, null], [elapsed, null, null, null, null]] });
}


function xmlText(text) {
  return String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g, value => value.length === 2 ? value : "");
}

function xml(text) {
  return xmlText(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function pinText(value, max) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length > 0 && text.length <= max && !/[\x00-\x1f\x7f]/.test(text) && xmlText(text) === text ? text : null;
}

// Valid coordinates are bounded by 180. Only tiny magnitudes stringify with
// an exponent, which GPX decimal attributes do not accept.
function gpxCoordinate(value) {
  const parts = String(value).split("e-");
  if (parts.length === 1) return parts[0];
  return (value < 0 ? "-" : "") + "0." + "0".repeat(Number(parts[1]) - 1) + parts[0].replace("-", "").replace(".", "");
}

function gpxWaypoints(gps) {
  if (!gps || typeof gps !== "object" || Array.isArray(gps)) return "";
  const points = [];
  const add = (point, fallback, named) => {
    if (!point || typeof point !== "object" || Array.isArray(point) || !validFix(point)) return;
    const name = named ? pinText(point.name, 24) : null;
    const note = name ? pinText(point.note, 100) : null;
    const kind = name && ["Pin", "Water", "Camp", "Crag", "Hazard", "View"].includes(point.kind) ? point.kind : null;
    points.push('<wpt lat="' + gpxCoordinate(point.lat) + '" lon="' + gpxCoordinate(point.lon === 180 ? -180 : point.lon) + '"><name>' + xml(name || fallback) + "</name>" +
      (note ? "<desc>" + xml(note) + "</desc>" : "") + (kind ? "<type>" + xml(kind) + "</type>" : "") + "</wpt>");
  };
  add(gps.start, "Trailhead", false);
  if (Array.isArray(gps.pins)) gps.pins.slice(0, 12).forEach((point, index) => add(point, "Pin " + (index + 1), true));
  return points.join("");
}

// GPX contains only observed positions. No interpolation across loss or pauses.
export function encodeGPX(session) {
  const { startedAt, trace, pauses, imported, pausedMs } = validateSession(session);
  const segments = [];
  let points = [];
  let previous = null;
  // Trace compaction raises the sample interval on long sessions.
  const gap = imported ? (Number.isFinite(session.traceInterval) && session.traceInterval > 0 ? session.traceInterval : 5) * 1500 :
    Math.max(30, number(session.traceInterval, 1, 86400) ? session.traceInterval * 3 : 30) * 1000;
  const unlocated = imported && pausedMs > 0 && session.pauses === undefined;
  const flush = () => { if (points.length) segments.push("<trkseg>" + points.join("") + "</trkseg>"); points = []; };
  trace.forEach(t => {
    const at = startedAt + t[0] * 1000;
    if (t[3] === null || pauses.some(p => at >= p[0] && at < p[1])) { flush(); previous = null; return; }
    if (previous !== null && (unlocated || at - previous > gap || pauses.some(p => p[0] >= previous && p[0] < at))) flush();
    let point = '<trkpt lat="' + gpxCoordinate(t[3]) + '" lon="' + gpxCoordinate(t[4] === 180 ? -180 : t[4]) + '">';
    if (t[2] !== null) point += "<ele>" + t[2] + "</ele>";
    point += "<time>" + new Date(at).toISOString() + "</time>";
    if (t[1] !== null) point += "<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>" + Math.round(t[1]) + "</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>";
    points.push(point + "</trkpt>");
    previous = at;
  });
  flush();
  const waypoints = gpxWaypoints(session.gps);
  check(segments.length > 0 || waypoints.length > 0, "No recorded GPS positions available for GPX");
  const name = typeof session.name === "string" ? session.name.slice(0, 200) : "Crux climbing session";
  return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Crux" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">' + waypoints + (segments.length ? "<trk><name>" + xml(name) + "</name>" + segments.join("") + "</trk>" : "") + "</gpx>";
}
