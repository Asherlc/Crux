// QuickJS receives strings only. Keep the full Crux record across edits, including
// fields the native logbook doesn't display.
import * as session from '../common/session.js';
import { guideState, linkPitches } from '../common/guide.js';
import { grades as ladders, gradeIndex, systemsByDiscipline, outdoorGrades, boulderGrades } from '../common/grades.js';
import { recordingDisciplines, styles, detectedFalls } from '../common/session.js';
import { detect as detectClimb } from '../common/detection.js';
import { autoSample, autoEnabled, applyPlan } from '../common/watch.js';
import { motionSample, consumeMotion } from '../common/motion.js';
import { zoneLoad as load } from '../common/load.js';
import { liveSnapshot } from './live.js';
export { decodeStrap } from './accessories.js';
export * from './logbook.js';
export { fitBytes } from './transfer.js';
import { trainingStart } from './training.js';
export * from './training.js';
import { validateArea } from '../common/areas.js';
import { wallFix, rememberFix, addPin, nextRoutePitch, mergedRouteMatches, usableRoute, routeKey } from '../common/watch-gps.js';
import { activityAlert } from '../common/alerts.js';
import { recordZone } from './metrics.js';
export { configureMetrics, zoneSummary, metricFields, metrics } from './metrics.js';

export function grades(system) {
  if (!Array.isArray(ladders[system])) throw new Error('Unknown grading system');
  return JSON.stringify(ladders[system]);
}

export function start(mode, now, automatic, health, settings = '{}', plan = '') {
  const system = mode === 'Boulder' ? 'V' : 'YDS';
  const record = plan ? JSON.parse(trainingStart(plan, now)) : session.createSession(mode, Number(now), { system });
  const options = JSON.parse(settings);
  record.auto = record.mode !== 'Hangboard' && automatic === 'true';
  if (options.lowMoves !== undefined) record.lowTraverse = Boolean(options.lowMoves);
  if (options.leadFalls !== undefined) record.leadFalls = Boolean(options.leadFalls);
  if (mode === 'Outdoor') {
    if (options.pitchAutoFinish !== undefined) record.autoPitchFinish = Boolean(options.pitchAutoFinish);
    record.discipline = recordingDisciplines.Outdoor[0];
  }
  record.appleHealth = health === 'true';
  return session.serializeSession(record);
}

export function choices(mode, discipline) {
  if (!recordingDisciplines[mode]?.includes(discipline)) throw new Error('Invalid discipline');
  const systems = systemsByDiscipline[discipline] || [];
  return JSON.stringify({ disciplines: recordingDisciplines[mode], systems,
    grades: Object.fromEntries(systems.map(system => [system, discipline === 'rock' ? outdoorGrades[system] : discipline === 'boulder' ? boulderGrades[system] : ladders[system]])), styles });
}

export function falls(json, index) {
  const record = session.restoreSession(json);
  return JSON.stringify(detectedFalls(record, record.attempts[Number(index)]));
}

export const configure = edit((record, now, value) => {
  if (record.phase !== 'rest') throw new Error('Configuration is only available at rest');
  const options = JSON.parse(value);
  if (!recordingDisciplines[record.mode]?.includes(options.discipline) || !systemsByDiscipline[options.discipline]?.includes(options.system) || !validGrade(options.system, options.grade, options.discipline)) throw new Error('Invalid climbing configuration');
  delete record.selectedRoute;
  Object.assign(record, { discipline: options.discipline, system: options.system, grade: options.grade });
});

function validGrade(system, grade, discipline) {
  return discipline === 'rock' ? Array.isArray(outdoorGrades[system]) && outdoorGrades[system].includes(grade) : gradeIndex(system, grade, discipline) >= 0;
}

export const settings = edit((record, now, value) => {
  const options = JSON.parse(value);
  record.leadFalls = Boolean(options.leadFalls);
  if (record.mode === 'Outdoor') record.autoPitchFinish = Boolean(options.pitchAutoFinish);
  if (record.mode === 'Boulder' || record.discipline === 'boulder') record.lowTraverse = Boolean(options.lowMoves);
});

function edit(change) {
  return (json, now, value) => {
    const record = session.restoreSession(json);
    change(record, Number(now), value);
    if (record.plan) applyPlan(record, Number(now));
    // Keep climb history over short pauses. The shared detector handles long
    // sample gaps and restores the baseline from the current attempt.
    if (record.phase === 'paused' || record.phase === 'finished') {
      delete record.applePulse;
      delete record.appleAlert;
      delete record.appleZoneState;
    }
    if (change !== session.pauseSession && change !== session.resumeSession) delete record.appleDetector;
    return session.serializeSession(record);
  };
}

function begin(record, now, grade, linked) {
  const selected = record.selectedRoute;
  const pitch = nextRoutePitch(record);
  const system = pitch?.system || record.system;
  const discipline = pitch?.discipline || record.discipline;
  grade = pitch?.grade || grade;
  if (!validGrade(system, grade, discipline)) throw new Error('Invalid grade');
  const nextPitch = linked || Boolean(pitch && selected.routeIndex !== null);
  const current = session.startAttempt(record, now, { grade, system, discipline, nextPitch });
  if (nextPitch) current.linkedPitch = true;
  if (pitch) {
    selected.routeIndex = current.routeIndex;
    current.routeName = selected.route.name;
    current.point = selected.route.point;
  } else delete record.selectedRoute;
}

export function guideRange(json) {
  const record = session.restoreSession(json);
  const model = guideState(record);
  if (!model?.canLink || model.total < 2) return 'null';
  return JSON.stringify({ first: model.first, last: model.last, total: model.total });
}

export function linkGuide(json, through) {
  const record = session.restoreSession(json);
  if (!linkPitches(record, record.current, Number(through))) throw new Error('Choose pitches on the same grade scale');
  return session.serializeSession(record);
}

export const startAttempt = edit((record, now, grade) => begin(record, now, grade, false));
export const nextPitch = edit((record, now, grade) => {
  if (record.mode !== 'Outdoor' || record.discipline !== 'rock') throw new Error('Next pitch requires outdoor rock climbing');
  if (record.phase === 'climb') {
    session.finishAttempt(record, now).unreviewed = true;
    suggestPitch(record);
  }
  if (!record.attempts.length) throw new Error('Next pitch requires a completed outdoor pitch');
  begin(record, now, grade, true);
});
export const finishAttempt = edit((record, now, style) => {
  session.finishAttempt(record, now, { style });
  suggestPitch(record);
});

function suggestPitch(record) {
  if (!record.selectedRoute) return;
  const pitch = nextRoutePitch(record);
  if (pitch) Object.assign(record, { system: pitch.system, discipline: pitch.discipline, grade: pitch.grade });
  else delete record.selectedRoute;
}
export const pause = edit(session.pauseSession);
export const resume = edit(session.resumeSession);
export const finish = edit((record, now) => {
  if (record.phase === 'paused' && !record.current) session.resumeSession(record, now);
  session.finishSession(record, now);
});

export function totals(json, now) {
  return JSON.stringify(session.getTotals(session.restoreSession(json), Number(now)));
}

export function zoneLoad(json) {
  return JSON.stringify(load(session.restoreSession(json)));
}

export function live(json, now) {
  return JSON.stringify(liveSnapshot(session.restoreSession(json), Number(now)));
}

export function detect(json, now, altitude, kind) {
  const state = JSON.parse(json);
  const event = detectClimb(state, Number(now), Number(altitude), kind);
  return JSON.stringify({ state: JSON.stringify(state), ...event });
}

export function sample(json, time, grade, reading) {
  const record = session.restoreSession(json);
  if (!['rest', 'climb'].includes(record.phase)) return json;
  const now = Number(time);
  const { altitude, heartRate, hrSource, motion = [], point } = JSON.parse(reading);
  if (Number.isFinite(altitude)) record.appleAltitude = altitude;
  session.recordSample(record, { altitude, heartRate });
  // Sensor callbacks are independent. Only count a heart sample once, but
  // pair recent values at trace cadence and keep alert continuity between pulses.
  if (Number.isFinite(heartRate)) {
    recordZone(record, now, heartRate);
    record.applePulse = { heartRate, hrSource, at: now };
  }
  const pulse = record.applePulse;
  const fresh = pulse && now >= pulse.at && now - pulse.at <= 5000 ? pulse : {};
  session.recordTrace(record, now, { altitude, point, heartRate: fresh.heartRate, hrSource: fresh.hrSource });
  if (record.appleMetrics) {
    record.appleAlert = activityAlert(record, now, record.appleMetrics.alerts, fresh.heartRate, fresh.at);
  }
  if (autoEnabled(record) && Number.isFinite(altitude)) {
    const window = {};
    for (const [at, x, y, z, gx, gy, gz] of motion) {
      motionSample(window, 'accel', at, { x, y, z });
      motionSample(window, 'gyro', at, { x: gx, y: gy, z: gz });
    }
    if (record.auto) record.grade = grade;
    record.appleDetector ??= {};
    autoSample(record, record.appleDetector, now, altitude, detectClimb, consumeMotion(window, now));
    if (record.phase === 'rest') suggestPitch(record);
  }
  return session.serializeSession(record);
}

export function review(json, index, style) {
  const record = session.restoreSession(json);
  if (!record.attempts[Number(index)]?.unreviewed) throw new Error('No detected climb to review');
  if (style === 'discard') session.removeAttempt(record, Number(index));
  else session.updateAttempt(record, Number(index), { style, unreviewed: false });
  return session.serializeSession(record);
}

export function area(json) { return JSON.stringify(validateArea(json)); }
export function nearby(json, lat, lon) {
  const areas = JSON.parse(json);
  const groups = areas.map(area => Array.isArray(area.routes) ? area.routes : []);
  return JSON.stringify(mergedRouteMatches(groups, { lat: Number(lat), lon: Number(lon) }));
}
// Return the same validated pitch data for offline and GPS-based selection.
export function routeRows(json, lat, lon) {
  const rows = lat === '' ? JSON.parse(json).flatMap(area => area.routes || []) : JSON.parse(nearby(json, lat, lon));
  const unique = new Map();
  for (const route of rows) {
    if (!usableRoute(route)) continue;
    const id = routeKey(route);
    unique.set(id, { id, name: route.name, grades: route.pitches.map(p => p.grade), json: JSON.stringify(route) });
  }
  return JSON.stringify([...unique.values()]);
}

export function trace(json, point, pin) {
  const record = session.restoreSession(json), fix = JSON.parse(point);
  const now = Number(fix.at);
  if (!['rest', 'climb'].includes(record.phase) || !Number.isFinite(now) || now < record.startedAt || !rememberFix(record, fix)) {
    return JSON.stringify({ json, accepted: false });
  }
  const ok = pin !== 'true';
  if (ok) session.recordTrace(record, now, { point: fix });
  const pinned = pin === 'true' && addPin(record, fix);
  if (ok) {
    record.gps ??= { pins: [], trail: [] };
    record.gps.trail ??= [];
    if (!record.gps.trail.length || now - record.gps.trail[record.gps.trail.length - 1].at >= 10000) {
      record.gps.trail.push({ lat: fix.lat, lon: fix.lon, at: now });
      if (record.gps.trail.length > 1500) record.gps.trail.shift();
    }
  }
  return JSON.stringify({ json: session.serializeSession(record), accepted: ok || pinned });
}
export function filteredFix(state, json, point, now) {
  const record = session.restoreSession(json), filter = JSON.parse(state);
  if (filter.wall?.pitch === record.current?.startedAt && filter.wall) filter.wall.pitch = record.current;
  const accepted = wallFix(filter, record, JSON.parse(point), Number(now));
  if (filter.wall) filter.wall.pitch = filter.wall.pitch.startedAt;
  return JSON.stringify({ state: JSON.stringify(filter), accepted });
}
export function routeNextGrade(json) { return JSON.stringify(nextRoutePitch(session.restoreSession(json))); }
export function selectRoute(json, route) {
  const record = session.restoreSession(json);
  if (record.phase !== 'rest' || record.mode !== 'Outdoor') throw new Error('Select a route at rest outdoors');
  if (!route) delete record.selectedRoute;
  else {
    const selected = JSON.parse(route);
    if (!usableRoute(selected)) throw new Error('Invalid route');
    record.selectedRoute = { route: selected, routeIndex: null };
    suggestPitch(record);
  }
  return session.serializeSession(record);
}
