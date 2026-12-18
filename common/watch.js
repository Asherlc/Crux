import { targets } from './workouts.js';
import { modes, startAttempt, finishAttempt, recordSample } from './session.js';

function planSteps(plan, mode) {
  try {
    if (mode === 'Outdoor' || !modes[mode]) return null;
    const steps = targets(plan);
    return steps.every(step => modes[mode].includes(step.discipline)) ? steps : null;
  } catch (_) {
    return null;
  }
}

export function validPlan(plan, mode) { return Boolean(planSteps(plan, mode)); }

export function planProgress(session, now) {
  if (!session.plan) return null;
  const steps = planSteps(session.plan, session.mode);
  if (!steps) return null;
  const rounds = session.plan.rounds || 1;
  const perRound = steps.reduce((sum, step) => sum + step.reps, 0);
  const goal = perRound * rounds;
  const position = done => {
    const index = Math.min(done, goal - 1);
    let rep = index % perRound;
    let step = 0;
    while (rep >= steps[step].reps) { rep -= steps[step].reps; step++; }
    return { target: steps[step], round: Math.floor(index / perRound) + 1, step: step + 1, rep };
  };
  const matches = (a, target) => a.discipline === target.discipline &&
    (target.anyGrade || (a.system === target.system && a.grade === target.grade));
  let done = 0;
  let lastMatched = null;
  let lastTarget = null;
  for (const a of session.attempts) {
    if (done >= goal) break;
    const target = position(done).target;
    if (a.startedAt >= session.planStartedAt && matches(a, target) && (!target.open || !a.auto || a.manualEnd) &&
        (!target.climbSeconds || a.duration >= target.climbSeconds * 1000)) {
      done++;
      lastMatched = a;
      lastTarget = target;
    }
  }
  const next = position(done);
  const time = session.phase === 'paused' ? session.pausedAt : now;
  const resting = session.phase === 'rest' || (session.phase === 'paused' && session.pausedPhase === 'rest');
  const last = session.attempts[session.attempts.length - 1];
  const restTarget = last === lastMatched ? lastTarget : next.target;
  const remaining = resting && last && last.startedAt >= session.planStartedAt && (done < goal || last === lastMatched) ?
    Math.max(0, restTarget.restSeconds * 1000 - (time - session.phaseStartedAt)) : null;
  const current = session.current;
  const climbRemaining = done < goal && current && matches(current, next.target) && next.target.climbSeconds > 0 ?
    Math.max(0, next.target.climbSeconds * 1000 - (time - current.startedAt - current.pausedMs)) : null;
  return { ...next, done, goal, rounds, steps: steps.length, repDone: done >= goal ? next.target.reps : next.rep,
    complete: done >= goal, remaining, climbRemaining };
}

export function applyPlan(session, now) {
  const progress = planProgress(session, now);
  if (session.phase === 'rest' && progress && !progress.complete) {
    const { discipline, system, grade } = progress.target;
    Object.assign(session, { discipline, system, grade });
  }
  return progress;
}

// The detector owns its mutable state; session edits always retain their objects.
export function autoEnabled(session) {
  return session.mode === 'Outdoor' ? Boolean((session.autoPitchFinish === undefined ? session.auto : session.autoPitchFinish) ||
    (session.leadFalls === undefined ? session.auto : session.leadFalls)) : Boolean(session.auto);
}

export function autoSample(session, state, now, altitude, detect, motion) {
  if (!autoEnabled(session) || !Number.isFinite(altitude) || !['rest', 'climb'].includes(session.phase)) return {};
  const progress = applyPlan(session, now);
  if (progress && !progress.complete && progress.target.open) return {};
  const discipline = session.current ? session.current.discipline : session.discipline;
  const kind = discipline === 'boulder' ? 'boulder' : discipline === 'top-rope' ? 'rope' :
    ['lead', 'rock'].includes(discipline) ? 'lead' : null;
  if (!kind) return {};
  const result = detect(state, now, altitude, kind, motion);
  if (result.start && session.phase === 'rest' && session.mode !== 'Outdoor') {
    const startedAt = Math.max(session.phaseStartedAt, Math.min(now, result.startedAt));
    const attempt = startAttempt(session, startedAt, { discipline, system: session.system, grade: session.grade });
    attempt.startAltitude = result.base;
    attempt.highestAltitude = altitude;
    attempt.auto = true;
  }
  const falls = session.mode !== 'Outdoor' || (session.leadFalls === undefined ? session.auto : session.leadFalls);
  const finish = session.mode !== 'Outdoor' || (session.autoPitchFinish === undefined ? session.auto : session.autoPitchFinish);
  if (falls && session.phase === 'climb' && result.fallM) recordSample(session, { fallM: result.fallM });
  const current = session.current;
  if (finish && result.finish && current && (session.mode !== 'Outdoor' ||
      (current.pitchCount === 1 && !current.linkedPitch))) {
    const attempt = finishAttempt(session, now, { style: 'Attempt' });
    attempt.unreviewed = true;
    attempt.singlePitch = session.mode === 'Outdoor';
    applyPlan(session, now);
  }
  return result;
}
