import { getTotals } from './session.js';
import { planProgress } from './watch.js';
import { hangProgress } from './hangboard.js';

function number(value) { return Number.isFinite(value) ? value : null; }
function text(value) { return typeof value === 'string' && value ? value.slice(0, 24) : null; }
function fresh(now, at, value, min, max) {
  return Number.isFinite(at) && now >= at && now - at <= 5000 &&
    Number.isFinite(value) && value >= min && value <= max ? value : null;
}
function foreground(page) {
  return page.alive !== false && !page.focusLost &&
    (typeof page.foreground !== 'function' || page.foreground());
}
function frameFor(page, now) {
  const s = page.session;
  const paused = s.phase === 'paused';
  const at = paused ? s.pausedAt : now;
  const hang = s.mode === 'Hangboard';
  const totals = hang ? null : getTotals(s, at);
  const progress = hang ? hangProgress(s, at) : planProgress(s, at);
  const current = s.current;
  const attempts = s.attempts || [];
  const rise = current && Number.isFinite(current.startAltitude) && Number.isFinite(current.highestAltitude)
    ? Math.max(0, current.highestAltitude - current.startAltitude) : null;
  const count = attempts.length + (current ? 1 : 0);
  const measured = totals ? totals.ascentCount + (rise === null ? 0 : 1) : 0;
  const phase = paused ? s.pausedPhase : s.phase;
  const target = progress && progress.target;
  const reps = target ? number(target.reps) : null;
  const stage = !progress ? null : hang ? text(progress.stage) : progress.complete ? 'Complete' :
    progress.awaiting ? 'Awaiting' : phase === 'climb' ? 'Climb' : progress.remaining !== null ? 'Rest' : 'Ready';
  const frame = {
    startedAt: number(s.startedAt), at: now, mode: text(s.mode), phase: text(s.phase),
    elapsedMs: number(hang && progress ? progress.elapsedMs : totals ? totals.totalDuration : at - s.startedAt - (s.pausedMs || 0)),
    phaseMs: number(Math.max(0, at - s.phaseStartedAt)),
    heartRate: paused ? null : fresh(now, page.hrAt, page.hr, 1, 254),
    altitude: paused ? null : fresh(now, page.altAt, page.lastAltitude, -500, 9000),
    grade: hang ? null : text(current && current.grade || s.grade),
    discipline: text(current && current.discipline || s.discipline),
    attempts: hang ? 0 : attempts.length, pitches: totals ? number(totals.pitches) : 0,
    sends: totals ? number(totals.sends) : 0,
    falls: totals ? number(totals.falls + (current && current.falls || 0)) : null,
    ascentM: !totals || (count > 0 && measured === 0) ? null : number(totals.ascentM + (rise || 0)),
    partial: !hang && measured < count,
    exercise: target ? text(hang ? target.name : target.category || 'Training') : null,
    stage,
    remainingMs: !progress ? null : number(hang ? progress.remainingMs : progress.complete ? 0 :
      progress.climbRemaining !== null ? progress.climbRemaining : progress.remaining),
    round: progress ? number(progress.round) : null, rounds: progress ? number(progress.rounds) : null,
    step: progress ? number(progress.step) : null, steps: progress ? number(progress.steps) : null,
    rep: !progress ? null : hang ? number(progress.rep) : reps === null ? null : Math.min(reps, (progress.repDone || 0) + 1),
    reps, done: progress ? number(progress.done) : null, goal: progress ? number(progress.goal) : null
  };
  if (['Indoor', 'Outdoor'].includes(s.mode)) {
    const active = current && phase === 'climb' && (s.mode === 'Indoor' ? current.discipline === 'lead' : ['lead', 'rock'].includes(current.discipline));
    const known = [totals.maxFallM, current && current.maxFallM]
      .filter(value => Number.isFinite(value) && value >= 0 && value <= 10000000);
    if (active || known.length) {
      frame.nowFalls = active && Number.isInteger(current.falls) && current.falls >= 0 && current.falls <= frame.falls ? current.falls : null;
      frame.nowMaxFallM = frame.nowFalls !== null && Number.isFinite(current.maxFallM) && current.maxFallM >= 0 && current.maxFallM <= 10000000 ? current.maxFallM : null;
      frame.maxFallM = known.length ? Math.max(...known) : null;
    }
  }
  if (frame.heartRate !== null && ['watch', 'strap'].includes(page.hrSource)) frame.hrSource = page.hrSource;
  return frame;
}
function stateFor(page) {
  if (!page.phoneLiveState) page.phoneLiveState = { generation: 0, nextAt: 0, request: null, session: null, sentId: null, closing: null };
  return page.phoneLiveState;
}
function drainClose(page, state) {
  if (state.request || !state.closing) return;
  const frame = state.closing;
  state.closing = null;
  return send(page, state, frame, true);
}
async function send(page, state, frame, closing = false) {
  const token = { generation: state.generation, session: state.session,
    pausedMs: state.session && state.session.pausedMs };
  state.request = token;
  const current = () => !closing && state.request === token && state.generation === token.generation && page.livePhone === true &&
    page.session === token.session && page.session.startedAt === frame.startedAt && foreground(page);
  try {
    const reply = await page.request({ method: 'climbLive', frame }, { timeout: 3000 });
    if (!current()) return;
    if (reply && reply.watching === true) {
      page.phoneStatus = 'Phone live';
    }
    else {
      page.phoneStatus = 'Open Live on phone';
      state.nextAt = Math.max(Date.now(), frame.at) + 3000;
    }
  } catch (_) {
    if (current()) {
      page.phoneStatus = 'Phone unavailable';
      state.nextAt = Math.max(Date.now(), frame.at) + 3000;
    }
  } finally {
    if (state.request === token) state.request = null;
    drainClose(page, state);
  }
}

export const liveViews = {
  togglePhone() {
    if (this.livePhone) this.closePhone();
    else {
      const state = stateFor(this);
      state.generation++;
      state.session = this.session;
      this.livePhone = true;
      this.phoneStatus = 'Waiting for phone';
    }
    this.render();
  },
  closePhone() {
    this.livePhone = false;
    this.phoneStatus = 'Phone live off';
    const state = this.phoneLiveState;
    if (!state) return;
    state.generation++;
    if (Number.isFinite(state.sentId)) {
      state.closing = { startedAt: state.sentId, at: Math.max(Date.now(), state.lastAt + 1), closed: true };
      state.sentId = null;
    }
    state.session = null;
    return drainClose(this, state);
  },
  updatePhone(now) {
    if (this.livePhone !== true) return;
    const state = stateFor(this);
    const s = this.session;
    if (!s || !foreground(this) || s.phase === 'finished' || s.finishedAt != null ||
        Number.isFinite(s.backgroundAt) || (state.session && state.session !== s)) {
      return this.closePhone();
    }
    if (!Number.isFinite(now) || !Number.isFinite(s.startedAt) || now < s.startedAt ||
        state.request || state.closing || now < state.nextAt) return;
    state.session = s;
    let frame;
    try { frame = frameFor(this, now); }
    catch (_) {
      this.phoneStatus = 'Live data unavailable';
      state.nextAt = now + 3000;
      return;
    }
    state.nextAt = now + 1000;
    state.sentId = s.startedAt;
    state.lastAt = now;
    return send(this, state, frame);
  }
};
