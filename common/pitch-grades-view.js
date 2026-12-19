import { pitchLabels, pitchResult, pitchRanges } from './pitch-grades.js';
import { outdoorGrades } from './grades.js';
import { maxRoutePitches } from './outdoor.js';

const views = ['pitchGrades', 'pitchReview'];
const signature = a => JSON.stringify([a.pitchCount, a.discipline, a.system, a.grade, a.guidePitches]);
function current(page, draft) {
  const s = page.saved || page.session;
  return draft && page.pitchDraft === draft && page.alive && page.foreground() && views.includes(page.view) &&
    s === draft.owner && page.editIndex === draft.index && s.attempts[draft.index] === draft.attempt &&
    s.phase === draft.phase && s.current === draft.current && signature(draft.attempt) === draft.signature;
}

export const pitchGradesViews = {
  closePitchGrades() { this.pitchDraft = null; },
  openPitchGrades() {
    const s = this.editingSession(), a = s && s.attempts[this.editIndex];
    if (!this.alive || !this.foreground() || this.view !== 'fields' || !s || s.mode !== 'Outdoor' ||
        !a || !Number.isInteger(a.pitchCount) || a.pitchCount < 2 || a.pitchCount > maxRoutePitches) return;
    const range = pitchRanges(s.attempts)[this.editIndex];
    this.pitchDraft = { owner: s, attempt: a, index: this.editIndex, phase: s.phase, current: s.current,
      signature: signature(a), labels: pitchLabels(a) || Array(a.pitchCount).fill(null),
      start: range.start, range: range.label, pitch: 0, notice: '' };
    this.show('pitchGrades');
  },
  pitchGradesView() {
    const d = this.pitchDraft;
    if (!current(this, d)) { this.closePitchGrades(); this.show(this.editReturn || 'live'); return; }
    const act = action => () => { if (current(this, d)) action(); };
    const cancel = act(() => { this.closePitchGrades(); this.show('fields'); });
    if (this.view === 'pitchReview') {
      const result = pitchResult(d.attempt, d.labels);
      const previous = pitchLabels(d.attempt);
      let changed = 0, changedPitch = 0;
      for (let i = 0; i < d.labels.length; i++) {
        if (!previous || previous[i] !== d.labels[i]) { changed++; changedPitch = i; }
      }
      let changes;
      if (!previous) changes = `${changed} pitch grades set`;
      else if (changed === 0) changes = 'No grade changes';
      else if (changed === 1) changes = `P${d.start + changedPitch} · ${previous[changedPitch]} → ${d.labels[changedPitch]}`;
      else changes = `${changed} grades changed`;
      this.text('REVIEW PITCH GRADES', 48, 23);
      this.text(d.range, 94, 22);
      this.text(`Hardest · ${d.attempt.system} ${result ? result.grade : '—'}`, 146, 24);
      this.text(d.notice || 'One time and result', 190, 17);
      this.text(changes, 228, 21);
      this.button('Confirm', 284, act(() => {
        const result = pitchResult(d.attempt, d.labels);
        if (!result) return;
        if (this.saved) {
          let stored;
          try { stored = this.readPitchGradesSession(); } catch (_) {}
          if (!stored || JSON.stringify(stored) !== JSON.stringify(d.owner)) {
            d.notice = 'Saved log changed · Cancel'; this.render(); return;
          }
        }
        const grade = d.attempt.grade, previous = d.attempt.guidePitches;
        const had = Object.prototype.hasOwnProperty.call(d.attempt, 'guidePitches');
        const syncedAt = d.owner.syncedAt;
        Object.assign(d.attempt, result);
        try {
          this.persist(true);
          const stored = this.readPitchGradesSession(), attempt = stored && stored.attempts[d.index];
          if (!stored || stored.startedAt !== d.owner.startedAt || stored.mode !== 'Outdoor' || !attempt ||
              attempt.startedAt !== d.attempt.startedAt || attempt.finishedAt !== d.attempt.finishedAt ||
              signature(attempt) !== signature(d.attempt)) throw Error('Save not verified');
        }
        catch (_) {
          d.attempt.grade = grade;
          if (had) d.attempt.guidePitches = previous; else delete d.attempt.guidePitches;
          if (syncedAt !== undefined) d.owner.syncedAt = syncedAt;
          d.notice = 'Check saved log · retry or Cancel'; this.render(); return;
        }
        this.closePitchGrades(); this.show('fields');
      }), true, 80, 155);
      this.button('Cancel', 284, cancel, false, 245, 155);
      return;
    }
    const grade = d.labels[d.pitch], ladder = outdoorGrades[d.attempt.system] || [];
    this.text('PITCH GRADES', 40, 24);
    this.text(`P${d.start + d.pitch} · ${d.attempt.system}`, 82, 21);
    this.text(d.notice || grade || 'Not set', 128, grade && !d.notice ? 30 : 20);
    if (grade) {
      [-1, 1].forEach((delta, i) => this.button(delta < 0 ? '−' : '+', 170, act(() => {
        d.labels[d.pitch] = ladder[Math.max(0, Math.min(ladder.length - 1, ladder.indexOf(grade) + delta))];
        d.notice = ''; this.render();
      }), false, i ? 260 : 90, 130));
    } else this.button(`Use ${d.attempt.grade || 'overall grade'}`, 170, act(() => {
      if (!ladder.includes(d.attempt.grade)) { d.notice = 'Set overall grade in result'; this.render(); return; }
      d.labels[d.pitch] = d.attempt.grade; d.notice = ''; this.render();
    }), true);
    this.button('Previous', 238, act(() => { d.pitch = (d.pitch + d.labels.length - 1) % d.labels.length; d.notice = ''; this.render(); }), false, 80, 155);
    this.button('Next', 238, act(() => { d.pitch = (d.pitch + 1) % d.labels.length; d.notice = ''; this.render(); }), false, 245, 155);
    this.button('Review', 300, act(() => {
      const missing = d.labels.findIndex(label => !label);
      if (missing >= 0) { d.pitch = missing; d.notice = `Missing P${d.start + missing}`; this.render(); return; }
      if (!pitchResult(d.attempt, d.labels)) { d.notice = 'Invalid pitch grades'; this.render(); return; }
      d.notice = ''; this.show('pitchReview');
    }), true);
    this.button('Back', 365, cancel, false, 140, 200);
  },
};
