import { hangProgress } from './hangboard.js';
import { targets, validatePlan } from './workouts.js';
import { createSession, pauseSession, finishSession } from './session.js';
import { saveHistory, saveCurrent } from './store.js';
import { playCue, stopCue } from './cues.js';

const names = ['Hang', 'Repeaters', 'Open hand', 'Half crimp'];
const choices = { climbSeconds: [5, 7, 10, 15, 20, 30, 45, 60], reps: [1, 2, 3, 4, 5, 6, 8, 10], restSeconds: [0, 5, 10, 20, 30, 45, 50, 60, 90, 120] };
function clock(ms) {
  const seconds = Math.ceil(Math.max(0, ms) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
const shortName = name => name.length > 12 ? name.slice(0, 12) + '…' : name;
const count = (n, label) => `${n} ${label}${n === 1 ? '' : 's'}`;

export const hangViews = {
  openHangSetup() {
    if (this.session) return;
    this.closePhone();
    this.saved = null;
    this.activityProfile = null;
    this.hangPhone = false;
    this.hangSound = false;
    this.hangOptions = { name: 'Hang', climbSeconds: 10, reps: 6, restSeconds: 50 };
    this.setup = { mode: 'Hangboard', discipline: 'hangboard' };
    this.setHangTemplate();
    if (!this.offerSchedule()) this.show('hangSetup');
  },
  setHangTemplate() {
    this.setup.plan = validatePlan({ exercises: [{ discipline: 'hangboard', ...this.hangOptions }], rounds: 1 });
    this.planNotice = ''; this.previewStep = 0;
  },
  hangSetup() {
    const o = this.hangOptions;
    this.text('HANGBOARD', 38, 26);
    this.button(o.name, 84, () => { o.name = names[(names.indexOf(o.name) + 1) % names.length]; this.setHangTemplate(); this.render(); });
    [['climbSeconds', 'Hang'], ['reps', 'Reps'], ['restSeconds', 'Rest']].forEach(([key, label], i) => {
      this.button(`${label}: ${o[key]}${key === 'reps' ? '' : 's'}`, 145 + i * 61, () => { this.hangSetting = key; this.show('hangEdit'); });
    });
    this.button('Begin session', 328, () => this.beginHang(), true, 80, 195);
    this.button('Preview', 328, () => this.show('workout'), false, 285, 115);
    this.button('Options', 390, () => this.show('hangControls'), false, 117, 140);
    this.button('Back', 390, () => this.show('home'), false, 267, 96);
  },
  hangEdit() {
    const key = this.hangSetting;
    const values = choices[key];
    this.text(key === 'climbSeconds' ? 'HANG SECONDS' : key === 'restSeconds' ? 'REST SECONDS' : 'REPETITIONS', 88, 25);
    this.text(String(this.hangOptions[key]), 160, 48);
    [-1, 1].forEach((delta, i) => this.button(delta < 0 ? '−' : '+', 250, () => {
      const index = values.indexOf(this.hangOptions[key]);
      this.hangOptions[key] = values[Math.max(0, Math.min(values.length - 1, index + delta))];
      this.setHangTemplate(); this.render();
    }, false, 100 + i * 150, 130));
    this.button('Done', 334, () => this.show('hangSetup'), true, 140, 200);
  },
  hangPreview() {
    const plan = this.setup.plan;
    const steps = targets(plan);
    const index = (this.previewStep || 0) % steps.length;
    const step = steps[index];
    this.text('HANGBOARD PLAN', 35, 24);
    this.previewControls(78, steps.length, index);
    this.text(shortName(step.name), 140, 25);
    this.text(`${count(step.reps, 'rep')} · Hang ${step.climbSeconds}s`, 180, 22);
    this.text(`Rest ${step.restSeconds}s${step.category ? ' · ' + step.category : ''}`, 214, 18);
    this.text(this.planNotice || '', 242, 16);
    this.button('Phone today', 270, () => this.loadWorkout(), false, 80, 155);
    this.button('Library', 270, () => this.openLibrary(), false, 245, 155);
    this.button('Begin session', 330, () => this.beginHang(), true);
    this.button('Template', 393, () => this.returnHangTemplate(), false, 125, 110, 22);
    if (!this.session) this.button('Calendar', 393, () => this.openSchedule(), false, 245, 110, 22);
  },
  returnHangTemplate() {
    this.setHangTemplate(); this.show('hangSetup');
  },
  beginHang() {
    if (this.session || !this.alive || !this.foreground() || this.setup.mode !== 'Hangboard') return;
    const plan = validatePlan(this.setup.plan);
    if (!targets(plan).every(step => step.discipline === 'hangboard')) return;
    this.resetSessionState();
    this.livePhone = Boolean(this.hangPhone);
    this.phoneStatus = this.livePhone ? 'Waiting for phone' : 'Phone live off';
    const now = Date.now();
    this.session = createSession('Hangboard', now, { discipline: 'hangboard' });
    this.session.plan = plan;
    this.session.hangSound = Boolean(this.hangSound);
    this.session.hangCheckpointAt = now;
    this.loadDataFields();
    this.hangCue = null; this.hangTickAt = null;
    this.persist(); this.show('live');
  },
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
    const s = this.session, setup = this.setup;
    this.text('HANGBOARD', 58, 26);
    this.button(`Live phone: ${(s ? this.livePhone : this.hangPhone) ? 'On' : 'Off'}`, 130, () => this.show('phone'));
    this.button(`Sound: ${(s ? s.hangSound : this.hangSound) ? 'On' : 'Off'}`, 195, () => {
      if (s) { s.hangSound = !s.hangSound; this.persist(); }
      else this.hangSound = !this.hangSound;
      if (!(s ? s.hangSound : this.hangSound)) stopCue();
      this.render();
    }, false, 80, 155, 20);
    this.button('Voice', 195, () => {
      if (this.alive && this.foreground() && this.view === 'hangControls' && this.session === s && this.setup === setup
          && (s || setup).mode === 'Hangboard') this.show('voice');
    }, false, 245, 155, 20);
    if (s) this.button('Save & finish', 260, () => this.show('finish'));
    this.button('Back', 335, () => this.show(s ? 'live' : 'hangSetup'), true);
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
    saveHistory(s); saveCurrent(null);
    this.saved = s; this.session = null; this.resetSessionState(true); this.show('summary');
    this.syncSaved(s);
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
