// QuickJS receives strings only. Keep the full Crux record across edits, including
// fields the native logbook doesn't display.
import * as session from '../common/session.js';
import { grades as ladders, gradeIndex } from '../common/grades.js';
import { detect as detectClimb } from '../common/detection.js';
import { autoSample } from '../common/watch.js';
import { motionSample, consumeMotion } from '../common/motion.js';
import { zoneLoad as load } from '../common/load.js';

export function grades(system) {
  if (!Array.isArray(ladders[system])) throw new Error('Unknown grading system');
  return JSON.stringify(ladders[system]);
}

export function start(mode, now, automatic, health) {
  const system = mode === 'Boulder' ? 'V' : 'YDS';
  const record = session.createSession(mode, Number(now), { system });
  record.auto = automatic === 'true';
  record.appleHealth = health === 'true';
  return session.serializeSession(record);
}

function edit(change) {
  return (json, now, value) => {
    const record = session.restoreSession(json);
    change(record, Number(now), value);
    // Keep climb history over short pauses. The shared detector handles long
    // sample gaps and restores the baseline from the current attempt.
    if (change !== session.pauseSession && change !== session.resumeSession) delete record.appleDetector;
    return session.serializeSession(record);
  };
}

export const startAttempt = edit((record, now, grade) => {
  if (gradeIndex(record.system, grade, record.discipline) < 0) throw new Error('Invalid grade');
  session.startAttempt(record, now, { grade });
});
export const finishAttempt = edit((record, now, style) => session.finishAttempt(record, now, { style }));
export const pause = edit(session.pauseSession);
export const resume = edit(session.resumeSession);
export const finish = edit(session.finishSession);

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
  const { altitude, heartRate, motion } = JSON.parse(reading);
  session.recordSample(record, { altitude, heartRate });
  if (record.auto && Number.isFinite(altitude)) {
    record.appleAltitude = altitude;
    const window = {};
    for (const [at, x, y, z, gx, gy, gz] of motion) {
      motionSample(window, 'accel', at, { x, y, z });
      motionSample(window, 'gyro', at, { x: gx, y: gy, z: gz });
    }
    record.grade = grade;
    record.appleDetector ??= {};
    autoSample(record, record.appleDetector, now, altitude, detectClimb, consumeMotion(window, now));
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
