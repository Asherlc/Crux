import { targets as planTargets } from './workouts.js';

const READY_MS = 5000;

function visitHolds(steps, rounds, goal, visit) {
  let startMs = READY_MS;
  let done = 0;
  for (let round = 1; round <= rounds; round += 1) {
    for (let index = 0; index < steps.length; index += 1) {
      const target = steps[index];
      for (let rep = 1; rep <= target.reps; rep += 1) {
        const endMs = startMs + target.climbSeconds * 1000;
        visit(target, round, index + 1, rep, done, startMs, endMs);
        done += 1;
        startMs = endMs + (done < goal ? target.restSeconds * 1000 : 0);
      }
    }
  }
  return startMs;
}

function activeElapsed(session, now) {
  const end = session.phase === 'paused' ? session.pausedAt :
    session.phase === 'finished' ? session.finishedAt : now;
  return Math.max(0, end - session.startedAt - (session.pausedMs || 0));
}

function preparedPlan(session) {
  if (!session || session.mode !== 'Hangboard' || session.discipline !== 'hangboard' ||
      !Number.isFinite(session.startedAt) || !session.plan) return null;
  if (session.pausedMs !== undefined && (!Number.isFinite(session.pausedMs) || session.pausedMs < 0)) return null;
  try {
    const steps = planTargets(session.plan);
    if (!steps.length || steps.some(target => target.discipline !== 'hangboard')) return null;
    return { steps, rounds: session.plan.rounds || 1 };
  } catch (_) { return null; }
}

export function hangProgress(session, now) {
  const prepared = preparedPlan(session);
  if (!prepared || !Number.isFinite(now) || (session.phase === 'paused' && !Number.isFinite(session.pausedAt)) ||
      (session.phase === 'finished' && !Number.isFinite(session.finishedAt))) return null;
  const { steps, rounds } = prepared;
  const goal = steps.reduce((sum, target) => sum + target.reps, 0) * rounds;
  const elapsedMs = activeElapsed(session, now);
  let found = null;
  let hangMs = 0;
  const totalMs = visitHolds(steps, rounds, goal, (target, round, step, rep, completed, startMs, endMs) => {
    if (found) return;
    const duration = endMs - startMs;
    if (elapsedMs < endMs) {
      found = elapsedMs < startMs
        ? { stage: 'Rest', target, round, step, rep, done: completed, remainingMs: startMs - elapsedMs }
        : { stage: 'Hang', target, round, step, rep, done: completed, remainingMs: endMs - elapsedMs };
      hangMs += elapsedMs >= startMs ? elapsedMs - startMs : 0;
    } else {
      hangMs += duration;
    }
  });
  let progress;
  if (elapsedMs < READY_MS) {
    progress = { stage: 'Ready', target: steps[0], round: 1, step: 1, rep: 1, done: 0, remainingMs: READY_MS - elapsedMs, hangMs: 0 };
  } else if (found) {
    progress = { ...found, hangMs };
  } else {
    const target = steps[steps.length - 1];
    progress = { stage: 'Complete', target, round: rounds, step: steps.length, rep: target.reps,
      done: goal, remainingMs: 0, hangMs };
  }
  return { ...progress, rounds, steps: steps.length, goal, elapsedMs: Math.min(elapsedMs, totalMs), totalMs };
}

export function hangIntervals(input) {
  const steps = planTargets(input);
  if (!steps.length || steps.some(target => target.discipline !== 'hangboard')) throw new Error('Hangboard plan required');
  const rounds = input.rounds || 1;
  const goal = steps.reduce((sum, target) => sum + target.reps, 0) * rounds;
  const intervals = [];
  visitHolds(steps, rounds, goal, (target, round, step, rep, _done, startMs, endMs) => {
    intervals.push({ startMs, endMs, target, round, step, rep });
  });
  return intervals;
}
