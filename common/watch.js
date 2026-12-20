import { guideState } from './guide.js';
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
  if (!session || session.mode === 'Hangboard' || !session.plan) return null;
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
  const cursor = session.planCursor && Number.isFinite(session.planCursor.done) && Number.isFinite(session.planCursor.at)
    && session.planCursor.at >= session.planStartedAt ? session.planCursor : null;
  let done = cursor ? Math.max(0, Math.min(goal, Math.floor(cursor.done))) : 0;
  let lastMatched = null;
  let lastTarget = null;
  let awaiting = false;
  for (let attemptIndex = 0; attemptIndex < session.attempts.length; attemptIndex += 1) {
    const a = session.attempts[attemptIndex];
    if (cursor && (a.startedAt < cursor.at || (a.startedAt === cursor.at && attemptIndex < cursor.attemptCount))) continue;
    if (done >= goal) break;
    const target = position(done).target;
    if (a.startedAt >= session.planStartedAt && matches(a, target) && (!target.open || !a.auto || a.manualEnd) &&
        (!target.climbSeconds || a.duration >= target.climbSeconds * 1000)) {
      lastMatched = a;
      lastTarget = target;
      if (session.planManual) { awaiting = true; break; }
      done++;
    }
  }
  const next = position(done);
  const time = session.phase === 'paused' ? session.pausedAt : now;
  const resting = session.phase === 'rest' || (session.phase === 'paused' && session.pausedPhase === 'rest');
  const last = session.attempts[session.attempts.length - 1];
  const cursorRest = cursor && last && last.startedAt === cursor.lastStartedAt;
  const restTarget = last === lastMatched ? lastTarget : next.target;
  const restSeconds = cursorRest ? cursor.restSeconds : restTarget.restSeconds;
  const remaining = resting && last && last.startedAt >= session.planStartedAt && (done < goal || last === lastMatched || cursorRest) ?
    Math.max(0, restSeconds * 1000 - (time - session.phaseStartedAt)) : null;
  const current = session.current;
  const climbRemaining = done < goal && current && matches(current, next.target) && next.target.climbSeconds > 0 ?
    Math.max(0, next.target.climbSeconds * 1000 - (time - current.startedAt - current.pausedMs)) : null;
  const undo = session.planUndo;
  const canUndo = Boolean(undo && undo.planStartedAt === session.planStartedAt
    && now >= undo.at && now - undo.at <= 5000 && !session.current && session.attempts.length === undo.attemptCount);
  return { ...next, done, goal, rounds, steps: steps.length, repDone: done >= goal ? next.target.reps : next.rep,
    complete: done >= goal, remaining, climbRemaining, awaiting, canUndo,
    restSeconds: cursorRest ? cursor.restSeconds : last === lastMatched && lastTarget ? lastTarget.restSeconds : null,
    restStartedAt: cursorRest ? cursor.lastStartedAt : last === lastMatched && lastTarget ? last.startedAt : null };
}

export function movePlan(session, now, action) {
  const allowed = session.phase === 'rest' || (session.phase === 'paused' && session.pausedPhase === 'rest' && !session.current);
  if (!allowed || !session.plan || !['next', 'back', 'undo', 'toggle'].includes(action)) return false;
  const progress = planProgress(session, now);
  if (!progress) return false;
  const previousCursor = session.planCursor ? { ...session.planCursor } : null;
  const previousManual = Boolean(session.planManual);
  if (action === 'undo') {
    const undo = session.planUndo;
    if (!progress.canUndo || !undo) return false;
    session.planCursor = undo.cursor;
    session.planManual = undo.manual;
    session.discipline = undo.discipline;
    session.system = undo.system;
    session.grade = undo.grade;
    delete session.planUndo;
    return true;
  }
  const previousSettings = { discipline: session.discipline, system: session.system, grade: session.grade };
  let done;
  let keepRest = false;
  if (action === 'toggle') {
    const nextManual = !session.planManual;
    done = progress.done + (!nextManual && progress.awaiting ? 1 : 0);
    keepRest = progress.restStartedAt !== null;
    session.planManual = nextManual;
  } else {
    if (action === 'next') {
      if (!progress.awaiting && progress.done >= progress.goal) return false;
      done = Math.min(progress.goal, progress.done + 1);
      keepRest = progress.awaiting;
    } else {
      if (progress.done <= 0) return false;
      done = progress.done - 1;
    }
  }
  session.planCursor = { done: Math.max(0, Math.min(progress.goal, done)), at: now, attemptCount: session.attempts.length };
  if (keepRest && progress.restStartedAt !== null) {
    session.planCursor.lastStartedAt = progress.restStartedAt;
    session.planCursor.restSeconds = progress.restSeconds;
  }
  session.planUndo = { at: now, cursor: previousCursor, manual: previousManual, ...previousSettings,
    planStartedAt: session.planStartedAt, attemptCount: session.attempts.length };
  applyPlan(session, now);
  return true;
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
  return session.mode === 'Outdoor' ? Boolean(session.autoPitchStart === true || (session.autoPitchFinish === undefined ? session.auto : session.autoPitchFinish) ||
    (session.leadFalls === undefined ? session.auto : session.leadFalls)) : Boolean(session.auto ||
      (session.mode === 'Indoor' && session.leadFalls === true && session.phase === 'climb' && session.current && session.current.discipline === 'lead'));
}

export function autoSample(session, state, now, altitude, detect, motion, startOutdoorPitch) {
  if (!autoEnabled(session) || !Number.isFinite(altitude) || !['rest', 'climb'].includes(session.phase)) return {};
  const progress = applyPlan(session, now);
  if (progress && progress.awaiting) return {};
  if (progress && !progress.complete && progress.target.open) return {};
  const discipline = session.current ? session.current.discipline : session.discipline;
  const kind = discipline === 'boulder' ? 'boulder' : discipline === 'top-rope' ? 'rope' :
    ['lead', 'rock'].includes(discipline) ? 'lead' : session.mode === 'Outdoor' && ['ice', 'mixed', 'alpine', 'aid'].includes(discipline) ? 'rope' : null;
  if (!kind) return {};
  const result = detect(state, now, altitude, kind, motion, session.current,
    kind === 'boulder' && session.auto && session.lowTraverse === true);
  const outdoorStart = session.mode === 'Outdoor' && ['lead', 'top-rope', 'rock'].includes(discipline) && session.autoPitchStart === true;
  const ordinaryStart = session.mode !== 'Outdoor' && session.auto === true;
  if (result.start && session.phase === 'rest' && (outdoorStart || ordinaryStart)) {
    const startedAt = Math.max(session.phaseStartedAt, Math.min(now, result.startedAt));
    if (outdoorStart && startOutdoorPitch) startOutdoorPitch(startedAt, result.base);
    else startAttempt(session, startedAt, { discipline, system: session.system, grade: session.grade });
    if (session.current) {
      session.current.startAltitude = result.base;
      session.current.highestAltitude = altitude;
      session.current.auto = true;
    }
  }
  const falls = kind === 'lead' && (session.leadFalls === undefined ? session.auto : session.leadFalls);
  const finish = session.mode === 'Outdoor' ? (session.autoPitchFinish === undefined ? session.auto : session.autoPitchFinish) : session.auto;
  if (falls && session.phase === 'climb' && result.fallM) recordSample(session, { fallM: result.fallM, at: now });
  const current = session.current;
  if (finish && result.finish && current && (session.mode !== 'Outdoor' ||
      (current.pitchCount === 1 && !current.linkedPitch))) {
    const guide = session.mode === 'Outdoor' ? guideState(session, current) : null;
    if (guide && guide.canLink && guide.total > 1) return result;
    const attempt = finishAttempt(session, now, { style: 'Attempt' });
    attempt.unreviewed = true;
    attempt.singlePitch = session.mode === 'Outdoor';
    applyPlan(session, now);
  }
  return result;
}
