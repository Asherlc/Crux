import { pauseSession, resumeSession } from './session.js';
import { loadSaved } from './store.js';
import { zoneLoad } from './load.js';

const value = n => Number.isFinite(n) ? String(n) : '—';
const drop = n => Number.isFinite(n) ? `${n > 0 ? '+' : ''}${n}` : '—';
const countdown = elapsed => {
  const seconds = Math.ceil(Math.max(0, 120000 - elapsed) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};
function freshLatest(summary, now, startedAt) {
  const sample = summary && summary.samples && summary.samples[summary.samples.length - 1];
  return sample && Number.isFinite(startedAt) && now >= startedAt + sample[0] && now - startedAt - sample[0] <= 5000 ? sample[1] : null;
}

export const recoveryViews = {
  beginTrackingRecovery(s, at) {
    if (!this.alive || !this.foreground()) return;
    const hr = this.hr, hrAt = this.hrAt;
    if (!this.stopTrackingSensors()) return;
    this.beginRecovery(s, at, hr, hrAt);
  },
  pauseTracking(at = Date.now()) {
    const s = this.session;
    if (!s || ['paused', 'finished'].includes(s.phase)) return;
    // Hangboard freezes immediately after playing its final cue.
    if (s.mode !== 'Hangboard') this.stopVoice();
    pauseSession(s, at);
    this.beginTrackingRecovery(s, s.pausedAt);
  },
  resumeTracking(at = Date.now()) {
    this.closeRecovery();
    if (this.session && this.session.phase === 'paused') resumeSession(this.session, at);
  },
  openRecovery(s, origin) {
    if (!s || !this.alive || !this.foreground()) return;
    this.recoveryViewId = String(s.startedAt); this.recoveryReturn = origin;
    this.show('recovery');
  },
  recoveryViewTarget() {
    if (this.session && String(this.session.startedAt) === this.recoveryViewId) return this.session;
    if (this.saved && String(this.saved.startedAt) === this.recoveryViewId) return this.saved;
    return null;
  },
  recoveryLabel(s, now = Date.now()) {
    const r = this.recoveryFor(s, now);
    if (!r) return '';
    if (r.running) return `Recovery ${countdown(r.elapsedMs)}`;
    if (!r.samples.length) return 'No recovery measurements';
    return r.oneMinute === null ? r.complete ? 'Recovery complete' : 'Recovery stopped' : `Recovery 1m ${drop(r.drop60)} bpm`;
  },
  recoveryView() {
    this.text('HR RECOVERY', 43, 26);
    this.text('', 86, 19, undefined, 'recoveryState');
    this.text('', 121, 34, undefined, 'recoveryNow');
    this.text('', 175, 23, undefined, 'recoveryStart');
    this.text('', 216, 23, undefined, 'recovery60');
    this.text('', 254, 23, undefined, 'recovery120');
    const s = this.recoveryViewTarget();
    const load = s && zoneLoad(s);
    this.text(Number.isFinite(load) ? `Zone load ${Math.round(load * 10) / 10} AU` : 'Zone load — AU', 296, 16);
    const r = s && this.recoveryFor(s, Date.now());
    this.recoveryStopShown = Boolean(r && r.running);
    if (this.recoveryStopShown) this.button('Stop', 329, () => {
      if (this.recoveryViewTarget() !== s) return;
      this.stopRecovery(); this.render();
    }, false, 80, 150);
    this.button('Back', 329, () => this.back(), false, this.recoveryStopShown ? 245 : 140, this.recoveryStopShown ? 155 : 200);
    this.updateRecoveryView(Date.now());
  },
  updateRecoveryView(now) {
    if (this.view === 'recovery') {
      const s = this.recoveryViewTarget();
      const r = s && this.recoveryFor(s, now);
      if (Boolean(r && r.running) !== this.recoveryStopShown) { this.render(); return; }
      const latest = r && r.samples[r.samples.length - 1];
      const measured = latest && latest[0] > 0 && freshLatest(r, now, r.startedAt) !== null;
      const status = r && r.running && this.selectedStrap() && this.heart ?
        measured && ['Watch', 'Strap'].includes(this.heart.status) ? this.heart.status : this.heartStatus() : '';
      const labels = { recoveryState: !r || (!r.running && !r.samples.length) ? 'No measurements' : r.running ? `${countdown(r.elapsedMs)} left${status ? ' · ' + status : ''}` : r.complete ? 'Complete' : 'Stopped',
        recoveryNow: `Now ${value(r ? freshLatest(r, now, r.startedAt) : null)} bpm`,
        recoveryStart: `Start ${value(r && r.baseline)} bpm`,
        recovery60: `1 min drop ${drop(r && r.drop60)} bpm`, recovery120: `2 min drop ${drop(r && r.drop120)} bpm` };
      Object.keys(labels).forEach(key => { if (this.dynamic[key]) this.dynamic[key].setProperty(this.dataTextProperty, labels[key]); });
    } else if (this.view === 'summary' && this.saved && this.dynamic.recoveryStatus) {
      const label = this.recoveryLabel(this.saved, now);
      this.dynamic.recoveryStatus.setProperty(this.dataTextProperty, label);
    }
  },
  syncRecovery(stored) {
    if (!stored || !this.alive || !this.foreground()) return;
    this.recoverySyncId = String(stored.startedAt);
    this.flushRecoverySync();
  },
  flushRecoverySync() {
    if (this.syncing) return;
    const id = this.recoverySyncId; this.recoverySyncId = null;
    if (!id || !this.alive || !this.foreground()) return;
    let latest;
    try { latest = loadSaved(id); } catch (_) { return; }
    if (!latest || String(latest.startedAt) !== id || latest.phase !== 'finished' || Number.isFinite(latest.syncedAt)) return;
    try { this.syncSaved(latest); } catch (_) {}
  }
};
