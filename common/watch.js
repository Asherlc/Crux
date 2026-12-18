import { validatePlan } from './companion.js';
import { modes, startAttempt, finishAttempt, recordSample } from './session.js';

export function validPlan(plan, mode) {
  try {
    const checked = validatePlan(plan);
    return mode !== 'Outdoor' && Boolean(modes[mode] && modes[mode].includes(checked.discipline));
  } catch (_) {
    return false;
  }
}

export function planProgress(session, now) {
  if (!session.plan) return null;
  const plan = session.plan;
  const done = session.attempts.filter(a => a.startedAt >= session.planStartedAt &&
    a.discipline === plan.discipline && a.system === plan.system && a.grade === plan.grade).length;
  const time = session.phase === 'paused' ? session.pausedAt : now;
  const resting = session.phase === 'rest' || (session.phase === 'paused' && session.pausedPhase === 'rest');
  const remaining = resting && done > 0 ? Math.max(0, plan.restSeconds * 1000 - (time - session.phaseStartedAt)) : null;
  return { done, goal: plan.reps, complete: done >= plan.reps, remaining };
}

// The detector owns its mutable state; session edits always retain their objects.
export function autoSample(session, state, now, altitude, detect) {
  if (!session.auto || !Number.isFinite(altitude) || !['rest', 'climb'].includes(session.phase)) return {};
  const discipline = session.current ? session.current.discipline : session.discipline;
  const kind = discipline === 'boulder' ? 'boulder' : discipline === 'top-rope' ? 'rope' :
    ['lead', 'rock'].includes(discipline) ? 'lead' : null;
  if (!kind) return {};
  const result = detect(state, now, altitude, kind);
  if (result.start && session.phase === 'rest' && session.mode !== 'Outdoor') {
    const startedAt = Math.max(session.phaseStartedAt, Math.min(now, result.startedAt));
    const attempt = startAttempt(session, startedAt, { discipline, system: session.system, grade: session.grade });
    attempt.startAltitude = result.base;
    attempt.highestAltitude = altitude;
    attempt.auto = true;
  }
  if (session.phase === 'climb' && result.fallM) recordSample(session, { fallM: result.fallM });
  const current = session.current;
  if (result.finish && current && (session.mode !== 'Outdoor' ||
      (current.pitchCount === 1 && !current.linkedPitch))) {
    const attempt = finishAttempt(session, now, { style: 'Attempt' });
    attempt.unreviewed = true;
    attempt.singlePitch = session.mode === 'Outdoor';
  }
  return result;
}
