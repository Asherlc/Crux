import { gradeRank } from './grades.js';
import { usableRoute } from './watch-gps.js';

function pitchCount(attempt) {
  if (!attempt || typeof attempt !== 'object') return null;
  if (!Object.prototype.hasOwnProperty.call(attempt, 'pitchCount')) return 1;
  return Number.isInteger(attempt.pitchCount) && attempt.pitchCount > 0 ? attempt.pitchCount : null;
}

function selection(session) {
  if (!session || session.mode !== 'Outdoor' || session.phase === 'paused' || session.phase === 'finished' || session.finishedAt != null) return null;
  const selected = session.selectedRoute;
  if (!selected || !usableRoute(selected.route) ||
      !(selected.routeIndex === null || (Number.isInteger(selected.routeIndex) && selected.routeIndex > 0))) return null;
  const attempts = Array.isArray(session.attempts) ? session.attempts : [];
  const currentMatches = session.phase === 'climb' && session.current &&
    session.current.routeIndex === selected.routeIndex && session.current.routeName === selected.route.name;
  if (selected.routeIndex !== null && !currentMatches) {
    const last = attempts[attempts.length - 1];
    if (!last || typeof last !== 'object' || last.routeIndex !== selected.routeIndex || last.routeName !== selected.route.name) return null;
  }
  return { selected, attempts, route: selected.route };
}

export function guideState(session, attempt = session && session.current ? session.current : null) {
  const chosen = selection(session);
  if (!chosen || !['rest', 'climb'].includes(session.phase)) return null;
  const { selected, attempts, route } = chosen;
  let attachedIndex = -1;
  if (attempt !== null) {
    if (session.phase === 'climb' && attempt === session.current) attachedIndex = attempts.length;
    else if (session.phase === 'rest' && !session.current && attempts[attempts.length - 1] === attempt) attachedIndex = attempts.length - 1;
    else return null;
    if (selected.routeIndex === null || attempt.routeIndex !== selected.routeIndex || attempt.routeName !== route.name) return null;
  } else if (session.phase !== 'rest' || session.current) return null;

  let completed = 0;
  for (let index = 0; index < (attachedIndex < 0 ? attempts.length : attachedIndex); index += 1) {
    if (!Object.prototype.hasOwnProperty.call(attempts, index)) return null;
    const item = attempts[index];
    if (!item || typeof item !== 'object') return null;
    if (item.routeIndex !== selected.routeIndex) continue;
    if (item.routeName !== route.name) return null;
    const count = pitchCount(item);
    if (count === null) return null;
    completed += count;
  }
  const first = completed + 1;
  const total = route.pitches.length;
  if (attempt === null) return { route, first, last: completed, total, canLink: false };
  const count = pitchCount(attempt);
  if (count === null || first > total) return { route, first, last: first + (count || 1) - 1, total, canLink: false };
  return { route, first, last: first + count - 1, total, canLink: true };
}

export function guideHardest(model, through) {
  if (!model || !model.canLink || !model.route || !Array.isArray(model.route.pitches) ||
      !Number.isInteger(model.first) || !Number.isInteger(model.total) || model.first < 1 ||
      model.first > model.total || model.total !== model.route.pitches.length ||
      !Number.isInteger(through) || through < model.first || through > model.total) return null;
  const pitches = model.route.pitches.slice(model.first - 1, through);
  if (!pitches.length) return null;
  let hardest = pitches[0];
  for (const pitch of pitches) {
    if (!pitch || pitch.discipline !== pitches[0].discipline || pitch.system !== pitches[0].system) return null;
    const rank = gradeRank(pitch.system, pitch.grade);
    if (rank < 0) return null;
    if (rank > gradeRank(hardest.system, hardest.grade)) hardest = pitch;
  }
  return hardest;
}

export function linkPitches(session, attempt, through) {
  if (attempt === undefined || attempt === null) return false;
  const state = guideState(session, attempt);
  if (!state || !state.canLink || !Number.isInteger(through) || through < state.first || through > state.total) return false;
  const hardest = guideHardest(state, through);
  if (!hardest) return false;
  const pitches = state.route.pitches.slice(state.first - 1, through);
  attempt.pitchCount = pitches.length;
  attempt.grade = hardest.grade;
  const discipline = ['lead', 'top-rope'].includes(attempt.discipline) ? attempt.discipline : hardest.discipline;
  attempt.discipline = discipline;
  attempt.system = hardest.system;
  if (pitches.length > 1) attempt.guidePitches = pitches.map(({ discipline: pitchDiscipline, system, grade }) => ({
    discipline: ['lead', 'top-rope'].includes(discipline) ? discipline : pitchDiscipline, system, grade
  }));
  else delete attempt.guidePitches;
  return true;
}
