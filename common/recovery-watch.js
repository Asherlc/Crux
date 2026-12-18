import { startRecovery, appendRecovery, recoverySummary } from './recovery.js';
import { loadSaved, saveHistory } from './store.js';

function foreground(page) {
  return page.alive === true && !page.focusLost &&
    (typeof page.foreground !== 'function' || page.foreground());
}
function snapshot(record, now) {
  const summary = recoverySummary(record, now);
  return summary && summary.samples.length ? {
    startedAt: record.startedAt, samples: summary.samples, elapsedMs: summary.elapsedMs
  } : null;
}
function sameSession(a, b) {
  return a && b && a.startedAt === b.startedAt && a.finishedAt === b.finishedAt && a.mode === b.mode;
}
function changed(before, after) {
  const previous = recoverySummary(before);
  const next = recoverySummary(after);
  if (previous && next && (previous.elapsedMs > next.elapsedMs ||
      (previous.samples.length && (!next.samples.length || previous.samples[previous.samples.length - 1][0] > next.samples[next.samples.length - 1][0])))) return false;
  return next && (!previous || before.startedAt !== after.startedAt ||
    JSON.stringify(previous.samples) !== JSON.stringify(next.samples) ||
    Math.floor(next.elapsedMs / 60000) > Math.floor(previous.elapsedMs / 60000));
}
function finalize(page, state) {
  if (!state.saved || state.finalized) return;
  state.finalized = true;
  const next = snapshot(state.record, Infinity);
  if (!next) return;
  try {
    const stored = loadSaved(String(state.owner.startedAt));
    if (!sameSession(stored, state.owner) || stored.phase !== 'finished' ||
        (stored.recovery && stored.recovery.startedAt !== next.startedAt) || !changed(stored.recovery, next)) return;
    stored.recovery = next;
    delete stored.syncedAt;
    saveHistory(stored);
    for (const target of [state.owner, page.saved]) {
      if (sameSession(target, stored)) {
        target.recovery = snapshot(next, Infinity);
        delete target.syncedAt;
      }
    }
    if (foreground(page) && typeof page.syncRecovery === 'function') {
      try {
        const pending = page.syncRecovery(stored);
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch (_) {}
    }
  } catch (_) {} // Keep the local result usable when history storage is unavailable.
}
function owns(page, state) {
  return page.recoveryState === state && state.running && foreground(page) &&
    (state.saved || page.session === state.owner) &&
    (!state.fromPause || state.owner.phase === 'finished' ||
      (state.owner.phase === 'paused' && state.owner.pausedAt === state.record.startedAt));
}

export const recoveryWatch = {
  beginRecovery(session, at, hr, hrAt) {
    if (!session) return;
    const seen = this.recoverySeen;
    if (seen && seen.sessionAt === session.startedAt && seen.at === at) return;
    this.closeRecovery();
    let record;
    try { record = startRecovery(at, hr, hrAt); } catch (_) { return; }
    this.recoverySeen = { sessionAt: session.startedAt, at };
    if (!foreground(this)) return;
    const state = { owner: session, record, heart: this.heart, running: true,
      fromPause: session.phase === 'paused', saved: false, finalized: false, listener: null };
    this.recoveryState = state;
    state.listener = () => {
      if (this.recoveryState !== state || !state.running) return;
      const now = Date.now();
      if (!owns(this, state)) { this.closeRecovery(); return; }
      if (!Number.isSafeInteger(now) || now < at || now > at + 120000) { this.stopRecovery(now); return; }
      try { appendRecovery(state.record, now, state.heart.getCurrent()); }
      catch (_) { this.stopRecovery(now); return; }
      if (now === at + 120000) this.stopRecovery(now);
    };
    try {
      if (!state.heart || typeof state.heart.onCurrentChange !== 'function') throw new Error('HR unavailable');
      state.heart.onCurrentChange(state.listener);
    } catch (_) { this.stopRecovery(at); }
  },
  tickRecovery(now) {
    const state = this.recoveryState;
    if (!state || !state.running) return;
    if (!owns(this, state)) { this.closeRecovery(); return; }
    if (Number.isSafeInteger(now) && (now < state.record.startedAt || now >= state.record.startedAt + 120000)) this.stopRecovery(now);
  },
  recoveryFor(session, now = Date.now()) {
    if (!session) return null;
    const state = this.recoveryState;
    const live = state && state.owner === session;
    const record = live ? state.record : session.recovery;
    const summary = recoverySummary(record, now);
    return summary ? { startedAt: record.startedAt, ...summary, running: Boolean(live && state.running && owns(this, state) &&
      now >= state.record.startedAt && now < state.record.startedAt + 120000) } : null;
  },
  saveRecovery(session, now = Date.now()) {
    const state = this.recoveryState;
    if (!state || state.owner !== session || session.phase !== 'finished' || session.finishedAt == null || state.saved) return;
    const next = snapshot(state.record, now);
    state.saved = true;
    if (next) session.recovery = next;
  },
  stopRecovery(now = Date.now()) {
    const state = this.recoveryState;
    if (!state) return;
    if (state.running) {
      state.running = false;
      try { if (state.heart) state.heart.offCurrentChange(state.listener); } catch (_) {}
      const at = state.record.startedAt;
      const stopAt = Number.isSafeInteger(now) ? Math.max(at, Math.min(at + 120000, now)) : at;
      const summary = recoverySummary(state.record, stopAt);
      state.record = { startedAt: at, samples: summary ? summary.samples : [], elapsedMs: stopAt - at };
    }
    finalize(this, state);
  },
  closeRecovery() {
    this.stopRecovery();
    this.recoveryState = null;
  }
};
