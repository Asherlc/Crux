import { hangProgress } from './hangboard.js';
import { pauseSession, finishSession } from './session.js';
import { playCue, stopCue } from './cues.js';

function clock(ms) {
  const seconds = Math.ceil(Math.max(0, ms) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
const shortName = name => name.length > 12 ? name.slice(0, 12) + '…' : name;

export const hangViews = {
  freezeHang(now, recovery = false) {
    const s = this.session;
    if (!s || s.mode !== 'Hangboard' || s.phase !== 'rest') return;
    const progress = hangProgress(s, now);
    const end = progress ? s.startedAt + s.pausedMs + progress.totalMs : now;
    const at = Math.max(s.startedAt, Math.min(now, end));
    if (recovery) this.pauseTracking(at);
    else pauseSession(s, at);
    s.hangCheckpointAt = s.pausedAt;
    this.hangTickAt = null; this.hangCue = null;
  },
  recoverHang() {
    const s = this.session;
    if (!s || s.mode !== 'Hangboard') return;
    const checkpoint = Number.isFinite(s.hangCheckpointAt) ? s.hangCheckpointAt : s.startedAt;
    this.freezeHang(Math.max(s.startedAt, Math.min(Date.now(), checkpoint)));
    this.persist();
  },
  tickHang(now) {
    const s = this.session;
    const progress = hangProgress(s, now);
    if (!progress) return;
    const cue = `${progress.stage}:${progress.round}:${progress.step}:${progress.rep}`;
    if (s.phase === 'rest' && this.hangCue !== null && this.hangCue !== cue &&
        Number.isFinite(this.hangTickAt) && now >= this.hangTickAt && now - this.hangTickAt <= 2500) {
      try { if (this.vibrator) { this.vibrator.stop(); this.vibrator.start(); } } catch (_) {}
      if (['Hang', 'Rest', 'Complete'].includes(progress.stage)) {
        try {
          if (this.voiceLanguage) this.speakAlert(progress.stage.toLowerCase());
          else if (s.hangSound) playCue(progress.stage);
        } catch (_) {}
      }
    }
    this.hangCue = cue; this.hangTickAt = s.phase === 'rest' ? now : null;
    if (progress.stage === 'Complete' && s.phase === 'rest') {
      this.freezeHang(now, true); this.persist();
      if (this.view === 'live') { this.render(); return true; }
    }
    return false;
  },
  toggleHangPause() {
    const s = this.session;
    if (!s || s.mode !== 'Hangboard' || this.locked || !this.foreground() || !this.alive) return;
    const progress = hangProgress(s, Date.now());
    if (!progress || progress.stage === 'Complete') return;
    stopCue();
    if (s.phase === 'paused') this.resumeTracking();
    else this.freezeHang(Date.now(), true);
    const fresh = hangProgress(s, Date.now());
    this.hangCue = `${fresh.stage}:${fresh.round}:${fresh.step}:${fresh.rep}`;
    this.hangTickAt = s.phase === 'rest' ? Date.now() : null;
    this.persist(); this.show('live');
  },
  hangView() {
    const progress = hangProgress(this.session, Date.now());
    this.text('HANGBOARD', 32, 24);
    this.text('', 69, 24, undefined, 'hangStage');
    this.text('', 110, 56, undefined, 'hangClock');
    this.text('', 178, 22, undefined, 'hangName');
    this.text('', 214, 16, undefined, 'hangRep');
    this.text('', 246, 18, undefined, 'hangHR');
    if (progress && progress.stage === 'Complete') this.button('Save & finish', 285, () => this.show('finish'), true);
    else {
      this.button(this.session.phase === 'paused' ? 'Resume' : 'Pause', 285, () => this.toggleHangPause(), true, 80, 150);
      this.button('Finish', 285, () => this.show('finish'), false, 245, 155);
    }
    if (this.session.phase === 'paused') this.button('Recovery', 346, () => this.openRecovery(this.session, 'live'), false, 80, 150);
    this.button('Options', 346, () => this.show('hangControls'), false, this.session.phase === 'paused' ? 245 : 78, this.session.phase === 'paused' ? 155 : 324);
    this.text('Intervals only · no climb detection', 406, 16);
    this.updateHang(Date.now());
  },
  updateHang(now) {
    const p = hangProgress(this.session, now);
    if (!p) return;
    const fresh = this.session.phase !== 'paused' && Number.isFinite(this.hrAt) && now >= this.hrAt && now - this.hrAt <= 5000;
    const recovery = this.session.phase === 'paused' && this.recoveryFor(this.session, now);
    const labels = { hangStage: this.session.phase === 'paused' && p.stage !== 'Complete' ? 'Paused' : p.stage,
      hangClock: clock(p.remainingMs), hangName: shortName(p.target.name),
      hangRep: `R${p.round}/${p.rounds} · S${p.step}/${p.steps} · ${p.done}/${p.goal}`,
      hangHR: (recovery && (recovery.running || recovery.samples.length) && this.recoveryLabel(this.session, now)) || `Rep ${p.rep}/${p.target.reps} · ${this.session.phase === 'paused' ? '— bpm' : this.heartText(now, this.hr, fresh ? this.hrAt : null, this.hrSource)}` };
    Object.keys(labels).forEach(key => { if (this.dynamic[key]) this.dynamic[key].setProperty(this.dataTextProperty, labels[key]); });
  },
  hangControls() {
    const s = this.session;
    this.text('HANGBOARD', 58, 26);
    this.button(`Live phone: ${this.livePhone ? 'On' : 'Off'}`, 130, () => this.show('phone'));
    this.button(`Sound: ${s.hangSound ? 'On' : 'Off'}`, 195, () => {
      s.hangSound = !s.hangSound; this.persist();
      if (!s.hangSound) stopCue();
      this.render();
    }, false, 80, 155, 20);
    this.button('Voice', 195, () => {
      if (this.alive && this.foreground() && this.view === 'hangControls' && this.session === s && s.mode === 'Hangboard') this.show('voice');
    }, false, 245, 155, 20);
    this.button('Save & finish', 260, () => this.show('finish'));
    this.button('Back', 335, () => this.show('live'), true);
  },
  finishHang() {
    const s = this.session;
    if (!s || s.mode !== 'Hangboard') return;
    this.freezeHang(Date.now(), true);
    const end = s.pausedAt;
    // Save at the frozen endpoint without manufacturing a resume/zero-length pause.
    s.phase = 'rest'; s.pausedAt = null; delete s.pausedPhase;
    finishSession(s, end);
    this.saveRecovery(s, Date.now());
    this.saveFinished();
  },
  hangSummary() {
    const s = this.saved;
    const p = hangProgress(s, s.finishedAt);
    this.text('HANGBOARD', 24, 24);
    this.savedDuration(p ? clock(p.elapsedMs) : '—', 64, 40);
    this.text(p ? `${p.done}/${p.goal} holds` : 'Saved workout', 120, 22);
    this.text(p ? `Hang time ${clock(p.hangMs)}` : '', 156, 22);
    this.text(s.syncedAt ? 'Synced' : 'Saved on watch', 222, 15, undefined, 'sync');
    this.text(this.recoveryLabel(s), 251, 15, undefined, 'recoveryStatus');
    this.savedActions();
  }
};
