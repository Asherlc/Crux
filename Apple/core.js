// QuickJS receives strings only. Keep the full Crux record across edits, including
// fields the native logbook doesn't display.
import * as session from '../common/session.js';
import { grades as ladders, gradeIndex } from '../common/grades.js';
import { detect as sample } from '../common/detection.js';
import { zoneLoad as load } from '../common/load.js';

export function grades(system) {
  if (!Array.isArray(ladders[system])) throw new Error('Unknown grading system');
  return JSON.stringify(ladders[system]);
}

export function start(mode, now) {
  const system = mode === 'Boulder' ? 'V' : 'YDS';
  return session.serializeSession(session.createSession(mode, Number(now), { system }));
}

function edit(change) {
  return (json, now, value) => {
    const record = session.restoreSession(json);
    change(record, Number(now), value);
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
  const event = sample(state, Number(now), Number(altitude), kind);
  return JSON.stringify({ state: JSON.stringify(state), ...event });
}
