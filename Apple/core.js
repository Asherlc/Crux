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
import { validFix } from '../common/outdoor.js';
export * from './logbook.js';
export * from './training.js';
export { markRecording, reconcileRecordings } from './reconcile.js';

import { validateArea } from '../common/areas.js';
import { wallFix, nextRoutePitch, mergedRouteMatches, usableRoute, usableProblem, routeKey } from '../common/watch-gps.js';
import { activityAlert } from '../common/alerts.js';
import { validBelayAltitude, trackBelay, possibleBelayAt, observeStop, stoppedHigh } from '../common/belay.js';
import { recordZone } from './metrics.js';
export { configureMetrics, zoneSummary, metrics } from './metrics.js';

export function watchWorkout(json) {
  const record = JSON.parse(json);
  record.appleHealthOwner = 'watch';
  return JSON.stringify(record);
}

export function grades(system) {
  if (!Array.isArray(ladders[system])) throw new Error('Unknown grading system');
  return JSON.stringify(ladders[system]);
}

export function start(mode, now, automatic, health, settings = '{}', utcOffsetMinutes) {
  if (mode === 'Hangboard') throw new Error('Hangboard workouts are no longer supported');
  const system = mode === 'Boulder' ? 'V' : 'YDS';
  const record = session.createSession(mode, Number(now), { system });
  if (utcOffsetMinutes !== undefined) record.utcOffsetMinutes = Number(utcOffsetMinutes);
  const options = JSON.parse(settings);
  record.auto = ['Indoor', 'Boulder'].includes(record.mode) && automatic === 'true';
  if (options.lowMoves !== undefined) record.lowTraverse = Boolean(options.lowMoves);
  if (options.leadFalls !== undefined) record.leadFalls = Boolean(options.leadFalls);
  if (mode === 'Outdoor') {
    if (options.autoPitchStart !== undefined) record.autoPitchStart = Boolean(options.autoPitchStart);
    if (options.pitchAutoFinish !== undefined) record.autoPitchFinish = Boolean(options.pitchAutoFinish);
    record.discipline = recordingDisciplines.Outdoor[0];
  }
  record.appleHealth = health === 'true';
  return session.serializeSession(record);
}

export function choices(mode, discipline) {
  if (!recordingDisciplines[mode]?.includes(discipline) && !(mode === 'Outdoor' && discipline === 'rock')) throw new Error('Invalid discipline');
  const systems = systemsByDiscipline[discipline] || [];
  const disciplines = mode === 'Outdoor' && discipline === 'rock' ? [...recordingDisciplines[mode], 'rock'] : recordingDisciplines[mode];
  return JSON.stringify({ disciplines, systems,
    grades: Object.fromEntries(systems.map(system => [system, mode === 'Outdoor' && ['rock', 'lead', 'top-rope'].includes(discipline) ? outdoorGrades[system] : discipline === 'boulder' ? boulderGrades[system] : ladders[system]])), styles });
}

export function falls(json, index) {
  const record = session.restoreSession(json);
  return JSON.stringify(detectedFalls(record, record.attempts[Number(index)]));
}

export const configure = edit((record, now, value) => {
  if (record.phase !== 'rest') throw new Error('Configuration is only available at rest');
  const options = JSON.parse(value);
  const legacyRock = record.mode === 'Outdoor' && record.discipline === 'rock' && options.discipline === 'rock';
  if ((!recordingDisciplines[record.mode]?.includes(options.discipline) && !legacyRock) || !systemsByDiscipline[options.discipline]?.includes(options.system) || !validGrade(options.system, options.grade, options.discipline, record.mode)) throw new Error('Invalid climbing configuration');
  delete record.selectedRoute;
  delete record.selectedProblem;
  Object.assign(record, { discipline: options.discipline, system: options.system, grade: options.grade || null });
});

function validGrade(system, grade, discipline, mode) {
  // Swift passes an empty string for an ungraded climb. Persist it as null.
  if (grade === '' && (mode === 'Outdoor' || mode === 'Boulder')) return true;
  return mode === 'Outdoor' && ['rock', 'lead', 'top-rope'].includes(discipline) ? Array.isArray(outdoorGrades[system]) && outdoorGrades[system].includes(grade) : gradeIndex(system, grade, discipline) >= 0;
}

export const settings = edit((record, now, value) => {
  const options = JSON.parse(value);
  record.leadFalls = Boolean(options.leadFalls);
  if (record.mode === 'Outdoor') {
    if (options.autoPitchStart !== null && options.autoPitchStart !== undefined) record.autoPitchStart = Boolean(options.autoPitchStart);
    record.autoPitchFinish = Boolean(options.pitchAutoFinish);
  }
  if (record.mode === 'Boulder' || record.discipline === 'boulder') record.lowTraverse = Boolean(options.lowMoves);
  if (record.mode === 'Boulder' && options.auto !== undefined) {
    record.auto = Boolean(options.auto);
  }
});

function edit(change) {
  return (json, now, ...values) => {
    const record = session.restoreSession(json);
    change(record, Number(now), ...values);
    if (record.plan) applyPlan(record, Number(now));
    // Keep climb history over short pauses. The shared detector handles long
    // sample gaps and restores the baseline from the current attempt.
    if (record.phase === 'paused' || record.phase === 'finished') {
      delete record.applePulse;
      delete record.appleAlert;
      delete record.appleZoneState;
      delete record.appleBelay;
      delete record.appleAltitudeAt;
    }
    if (change === session.resumeSession || record.phase === 'finished') clearBelayPrompt(record);
    else updateBelayPrompt(record, Number(now));
    if (change !== session.pauseSession && change !== session.resumeSession) delete record.appleDetector;
    return session.serializeSession(record);
  };
}

function clearBelayPrompt(record) {
  delete record.applePossibleBelayAt;
  delete record.applePossibleBelaySampleAt;
}

function updateBelayPrompt(record, now) {
  const at = record.mode === 'Outdoor' ? possibleBelayAt(record, now) : null;
  if (at === null) clearBelayPrompt(record);
  else {
    record.applePossibleBelayAt = at;
    record.applePossibleBelaySampleAt = record.belayStop.at;
  }
}

function begin(record, now, grade, linked, point = null, sampledAt = now) {
  const selected = record.selectedRoute;
  const pitch = nextRoutePitch(record);
  const system = pitch?.system || record.system;
  const discipline = pitch?.discipline || record.discipline;
  grade = pitch?.grade || grade;
  if (!validGrade(system, grade, discipline, record.mode)) throw new Error('Invalid grade');
  const nextPitch = linked || record.nextPitch === true || Boolean(pitch && selected.routeIndex !== null);
  const current = session.startAttempt(record, now, { grade, system, discipline, nextPitch });
  record.grade = current.grade;
  record.nextPitch = false;
  delete record.applePossibleBelayAt;
  delete record.applePossibleBelaySampleAt;
  delete record.appleBelay;
  if (nextPitch) current.linkedPitch = true;
  if (pitch) {
    selected.routeIndex = current.routeIndex;
    current.routeName = selected.route.name;
  } else delete record.selectedRoute;
  if (['Outdoor', 'Boulder'].includes(record.mode) && validFix(point)) {
    current.point = { lat: point.lat, lon: point.lon };
  }
  if (validBelayAltitude(record.appleAltitude) &&
      Number.isFinite(record.appleAltitudeAt) && sampledAt >= record.appleAltitudeAt && sampledAt - record.appleAltitudeAt <= 5000) {
    session.recordSample(record, { altitude: record.appleAltitude });
    if (record.mode === 'Outdoor' && (!pitch || selected.route.pitches.length === 1)) {
      record.appleBelay = { at: record.appleAltitudeAt, last: record.appleAltitude, since: null };
    }
  }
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

export const startAttempt = edit((record, now, grade, point) => begin(record, now, grade, false, JSON.parse(point || 'null')));
export const nextPitch = edit((record, now, grade, point) => {
  if (record.mode !== 'Outdoor' || !['rock', 'lead', 'top-rope'].includes(record.discipline)) throw new Error('Next pitch requires roped climbing');
  if (record.phase === 'climb') {
    session.finishAttempt(record, now).unreviewed = true;
    suggestPitch(record);
  }
  if (!record.attempts.length) throw new Error('Next pitch requires a completed pitch');
  begin(record, now, grade, true, JSON.parse(point || 'null'));
});
export const finishAttempt = edit((record, now, style) => {
  const belay = record.appleBelay;
  session.finishAttempt(record, now, { style });
  if (belay && stoppedHigh(belay.since, belay.at, now)) belay.ready = true;
  else delete record.appleBelay;
  suggestPitch(record);
});

export const endPitch = edit((record, now) => {
  session.endPitch(record, now);
  suggestPitch(record);
});

function suggestPitch(record) {
  const pitch = nextRoutePitch(record);
  if (pitch) Object.assign(record, { system: pitch.system, discipline: pitch.discipline, grade: pitch.grade });
  else {
    delete record.selectedRoute;
    // A new climb should not inherit the grade of the one just finished.
    if (!record.selectedProblem && !record.nextPitch && !record.plan &&
        ['Outdoor', 'Boulder'].includes(record.mode)) record.grade = null;
  }
}
export const pause = edit(session.pauseSession);
export const resume = edit(session.resumeSession);
export const finish = edit((record, now) => {
  if (record.phase === 'paused') {
    session.resumeSession(record, now);
    if (record.current) session.finishAttempt(record, now, { style: 'Attempt' });
  }
  session.finishSession(record, now);
});

export function totals(json, now) {
  return JSON.stringify(session.getTotals(session.restoreSession(json), Number(now)));
}

export function zoneLoad(json) {
  return JSON.stringify(load(session.restoreSession(json)));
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
  const validAltitude = Number.isFinite(altitude) && altitude >= -500 && altitude <= 9000 ? altitude : null;
  if (validAltitude !== null) {
    record.appleAltitude = validAltitude;
    record.appleAltitudeAt = now;
  }
  session.recordSample(record, { altitude: validAltitude, heartRate });
  if (record.appleBelay && altitude != null && !observeStop(record.appleBelay, record.current, now, altitude)) {
    delete record.appleBelay;
  }
  if (record.mode === 'Outdoor' && altitude !== undefined) {
    trackBelay(record, now, altitude);
  }
  // Sensor callbacks are independent. Only count a heart sample once, but
  // pair recent values at trace cadence and keep alert continuity between pulses.
  if (Number.isFinite(heartRate)) {
    recordZone(record, now, heartRate);
    record.applePulse = { heartRate, hrSource, at: now };
  }
  const pulse = record.applePulse;
  const fresh = pulse && now >= pulse.at && now - pulse.at <= 5000 ? pulse : {};
  const motionPeak = Array.isArray(motion) && motion.length ? motion.reduce((best, row) => {
    if (!Array.isArray(row) || row.length < 7) return best;
    const [, ax, ay, az, gx, gy, gz] = row;
    const accel = [ax, ay, az].every(Number.isFinite) ? Math.abs(Math.sqrt(ax*ax + ay*ay + az*az) / 980.665 - 1) : null;
    const gyro = [gx, gy, gz].every(Number.isFinite) ? Math.sqrt(gx*gx + gy*gy + gz*gz) : null;
    if (accel === null && gyro === null) return best;
    if (!best || (accel || 0) + (gyro || 0) / 100 > (best.accel || 0) + (best.gyro || 0) / 100) return { accel, gyro, impact: accel !== null && Math.sqrt(ax*ax + ay*ay + az*az) / 980.665 > 2 };
    return best;
  }, null) : null;
  session.recordSensorLog(record, now, { altitude: validAltitude, heartRate: fresh.heartRate, motion: motionPeak, point: validFix(point) ? point : null });
  session.recordTrace(record, now, { altitude: validAltitude, heartRate: fresh.heartRate, hrSource: fresh.hrSource });
  if (record.appleMetrics) {
    record.appleAlert = activityAlert(record, now, record.appleMetrics.alerts, fresh.heartRate, fresh.at);
  }
  if (autoEnabled(record) && validAltitude !== null) {
    const previousPhase = record.phase;
    const window = {};
    for (const [at, x, y, z, gx, gy, gz] of motion) {
      motionSample(window, 'accel', at, { x, y, z });
      motionSample(window, 'gyro', at, { x: gx, y: gy, z: gz });
    }
    if (record.mode === 'Outdoor' ? record.autoPitchStart === true : record.auto) record.grade = grade || null;
    record.appleDetector ??= {};
    autoSample(record, record.appleDetector, now, validAltitude, detectClimb, consumeMotion(window, now), record.mode === 'Outdoor' ? startedAt => {
      begin(record, startedAt, grade, false, point, now);
    } : undefined);
    if (previousPhase !== 'climb' && record.phase === 'climb' && record.mode === 'Boulder' && validFix(point)) {
      record.current.point = { lat: point.lat, lon: point.lon };
    }
    if (previousPhase === 'climb' && record.phase === 'rest') {
      delete record.appleBelay;
      suggestPitch(record);
    }
  }
  updateBelayPrompt(record, now);
  return session.serializeSession(record);
}

function problemDetails(json) {
  const route = JSON.parse(json);
  if (!usableProblem(route)) throw new Error('Invalid problem');
  const { system, grade } = route.pitches[0];
  return { name: route.name, system, grade };
}

export function review(json, index, style, grade = '', problem = '') {
  const record = session.restoreSession(json);
  const attempt = record.attempts[Number(index)];
  if (!attempt?.unreviewed) throw new Error('No detected climb to review');
  if (style === 'discard') {
    (record.appleDiscardedAttempts ??= []).push(attempt.startedAt);
    session.removeAttempt(record, Number(index));
  }
  else {
    if (problem) {
      if (record.mode !== 'Boulder') throw new Error('Only bouldering attempts can use problems');
      const selected = problemDetails(problem);
      attempt.routeName = selected.name;
      attempt.system = selected.system;
      grade = grade || selected.grade;
    }
    if (grade !== '' && !validGrade(attempt.system, grade, attempt.discipline, record.mode)) throw new Error('Invalid grade');
    session.updateAttempt(record, Number(index), { style, ...(grade === '' ? {} : { grade }), unreviewed: false });
  }
  return session.serializeSession(record);
}

export function area(json) { return JSON.stringify(validateArea(json)); }
export function nearby(json, lat, lon, mode = 'Outdoor') {
  const areas = JSON.parse(json);
  const groups = areas.map(area => Array.isArray(area.routes) ? area.routes : []);
  return JSON.stringify(mergedRouteMatches(groups, { lat: Number(lat), lon: Number(lon) }, mode));
}
// Return the same validated pitch data for offline and GPS-based selection.
export function routeRows(json, lat, lon, mode = 'Outdoor') {
  if ((lat === '') !== (lon === '')) throw new Error('Route lookup needs both coordinates or neither');
  const rows = lat === '' ? JSON.parse(json).flatMap(area =>
    (area.routes || []).map(route => ({ area: area.path?.join(' › ') || area.name, ...route }))) : JSON.parse(nearby(json, lat, lon, mode));
  const unique = new Map();
  for (const route of rows) {
    if (!(mode === 'Boulder' ? usableProblem(route) : usableRoute(route))) continue;
    const id = routeKey(route) + (mode === 'Boulder' ? route.pitches[0].grade : '');
    unique.set(id, { id, name: route.name, area: route.area, source: route.source, system: route.pitches[0].system, grades: route.pitches.map(p => p.grade), json: JSON.stringify(route) });
  }
  return JSON.stringify([...unique.values()]);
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
  if (record.phase !== 'rest' || !['Outdoor', 'Boulder'].includes(record.mode)) throw new Error('Select a route while resting');
  if (!route) record.grade = null;
  if (record.mode === 'Boulder') {
    if (!route) delete record.selectedProblem;
    else {
      const problem = problemDetails(route);
      Object.assign(record, { selectedProblem: problem, system: problem.system, grade: problem.grade });
    }
    return session.serializeSession(record);
  }
  if (!route) delete record.selectedRoute;
  else {
    const selected = JSON.parse(route);
    if (!usableRoute(selected)) throw new Error('Invalid route');
    record.selectedRoute = { route: selected, routeIndex: null };
    suggestPitch(record);
  }
  record.nextPitch = false;
  delete record.belayStop;
  delete record.appleBelay;
  return session.serializeSession(record);
}
