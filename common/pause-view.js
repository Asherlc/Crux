const phases = ['approach', 'prep', 'rest', 'climb', 'descent'];
const sessionFields = ['startedAt', 'mode', 'phase', 'phaseStartedAt', 'pausedAt', 'pausedPhase', 'pausedMs',
  'discipline', 'system', 'grade', 'traceInterval', 'hrSum', 'hrCount', 'hrMax', 'hrCoverageMs', 'calorieDelta'];
const attemptFields = ['routeName', 'routeIndex', 'pitchCount', 'discipline', 'system', 'grade', 'style', 'startedAt', 'finishedAt',
  'pausedMs', 'duration', 'send', 'hrSum', 'hrCount', 'hrMax', 'avgHeartRate', 'maxHeartRate',
  'ascentM', 'startAltitude', 'highestAltitude', 'lossM', 'falls', 'maxFallM', 'auto', 'manualEnd', 'unreviewed', 'singlePitch'];
function fields(value, keys) {
  const result = {};
  if (!value || typeof value !== 'object') return result;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    const item = value[key];
    if (item === null || typeof item === 'string' || typeof item === 'boolean' || Number.isFinite(item)) result[key] = item;
  }
  return result;
}
function numbers(rows, size) {
  return Array.isArray(rows) ? rows.map(row => Array.isArray(row) ? row.slice(0, size).map(value => Number.isFinite(value) ? value : null) : []) : [];
}
function attempt(value) {
  const result = fields(value, attemptFields);
  if (value && value.point) result.point = fields(value.point, ['lat', 'lon']);
  return result;
}
export function pausedCopy(s) {
  const result = { ...fields(s, sessionFields), finishedAt: null,
    current: s.current ? attempt(s.current) : null,
    attempts: (s.attempts || []).map(attempt), durations: fields(s.durations, ['approach', 'prep', 'descent']), phaseStats: {} };
  for (const phase of phases) {
    if (s.phaseStats && s.phaseStats[phase]) result.phaseStats[phase] = fields(s.phaseStats[phase],
      ['gainM', 'lossM', 'distanceM', 'hrSum', 'hrCount', 'hrMax', 'altCount', 'gpsCount']);
  }
  if (s.gps) {
    result.gps = { pins: (s.gps.pins || []).slice(0, 12).map(pin => fields(pin, ['lat', 'lon', 'at', 'id', 'kind', 'name'])) };
    if (s.gps.start) result.gps.start = fields(s.gps.start, ['lat', 'lon', 'at', 'altitude']);
  }
  if (s.trace) result.trace = numbers(s.trace, 5);
  if (Array.isArray(s.traceHrSources) && result.trace) result.traceHrSources = result.trace.map((row, index) =>
    Number.isFinite(row[1]) && row[1] >= 1 && row[1] <= 254 &&
    (s.traceHrSources[index] === 'strap' || s.traceHrSources[index] === 'watch') ? s.traceHrSources[index] : null);
  if (s.tracePhases) result.tracePhases = s.tracePhases.map(phase => phases.includes(phase) ? phase : null);
  if (s.pauses) result.pauses = numbers(s.pauses, 2);
  if (s.hrZones) result.hrZones = { range: (s.hrZones.range || []).map(value => Number.isFinite(value) ? value : null),
    ms: (s.hrZones.ms || []).map(value => Number.isFinite(value) ? value : null) };
  return result;
}
function foreground(page) {
  return page.alive === true && !page.focusLost &&
    (typeof page.foreground !== 'function' || page.foreground());
}
function outdoor(s) { return s && s.mode === 'Outdoor' && s.finishedAt == null && s.phase !== 'finished'; }
function eligible(page) {
  const s = page.session;
  return foreground(page) && outdoor(s) && s.pauseSync === true && s.phase === 'paused' &&
    Number.isSafeInteger(s.startedAt) && Number.isSafeInteger(s.pausedAt) && s.pausedAt >= s.startedAt;
}

export const pauseViews = {
  pauseView() {
    const s = this.session;
    if (!outdoor(s)) {
      this.text('BREAKS', 72, 27);
      this.text('Climbing session required', 173, 22);
      this.button('Back', 330, () => this.show('menu'));
      return;
    }
    const current = () => this.session === s && outdoor(s) && foreground(this);
    if (this.pauseConsent === s) {
      this.text('PAUSE SHARING', 42, 25);
      ['Stats + GPS, including pins,', 'go to your paired phone.', 'Last pause stays after resume.',
        'Kept until finished sync,', 'replacement or Logbook Clear.', 'Separate from Live phone.'].forEach((line, i) => this.text(line, 92 + i * 36, 18));
      this.button('Enable sharing', 322, () => {
        if (!current() || this.pauseConsent !== s) return;
        const previous = s.pauseSync;
        this.pauseConsent = null; s.pauseSync = true; this.pauseNotice = '';
        try { this.persist(); this.sendPause(); }
        catch (_) {
          if (previous === undefined) delete s.pauseSync; else s.pauseSync = previous;
          this.closePause(); this.pauseNotice = 'Could not save preference';
        }
        this.render();
      }, true);
      this.button('Cancel', 390, () => { this.pauseConsent = null; this.render(); }, false, 140, 200);
      return;
    }
    const paused = s.phase === 'paused';
    const later = paused && this.isWorkout === false;
    this.text('CLIMBING BREAKS', 32, 24);
    this.button(`Share pauses: ${s.pauseSync === true ? 'On' : 'Off'}`, 72, () => {
      if (!current()) return;
      if (s.pauseSync !== true) { this.pauseConsent = s; this.render(); return; }
      this.closePause(); s.pauseSync = false;
      try { this.persist(); this.pauseNotice = ''; }
      catch (_) { s.pauseSync = true; this.pauseNotice = 'Could not save preference'; }
      this.render();
    }, s.pauseSync === true);
    this.text(s.pauseSync === true ? 'Sends stats and recorded GPS' : 'No new pauses will be sent', 131, 18);
    this.text(s.pauseSync === true ? 'Clear in phone Logbook' : 'Clear old copies in Logbook', 165, 17);
    if (this.isWorkout) this.text('Native log runs separately', 232, 17);
    const message = this.pauseNotice || (s.pauseSync === true ? 'At each new pause' : '');
    if (message) this.text(message.slice(0, 32), 199, 16);
    const transfer = this.pauseTransfer;
    const confirmed = transfer && !transfer.cancelled && transfer.session === s && transfer.startedAt === s.startedAt &&
      transfer.at === s.pausedAt && transfer.saved === true;
    if (paused && s.pauseSync === true) this.button(transfer && transfer.busy ? 'Sending…' : confirmed ? 'Send again' : 'Retry phone sync', this.isWorkout ? 274 : 266,
      () => { if (current()) this.sendPause(true); });
    if (later) {
      this.button('Resume later', 326, () => {
        if (current() && s.phase === 'paused' && this.isWorkout === false && typeof this.takeBreak === 'function') this.takeBreak();
      }, true);
      this.text('Saves pause. Ends HR recovery.', 232, 16);
    }
    this.button('Back', later ? 388 : 354, () => this.show('menu'), false, 140, 200);
  },
  async sendPause(force = false) {
    const s = this.session;
    const previous = this.pauseTransfer;
    if (!eligible(this)) {
      if (previous) this.closePause();
      return;
    }
    const same = previous && previous.session === s && previous.startedAt === s.startedAt && previous.at === s.pausedAt;
    if (same && (previous.busy || (!force && !previous.cancelled))) return;
    if (previous && !same) this.closePause();
    const token = { session: s, startedAt: s.startedAt, at: s.pausedAt, busy: true };
    this.pauseTransfer = token;
    const owner = () => this.session === s && s.startedAt === token.startedAt && s.pausedAt === token.at && eligible(this);
    const current = () => !token.cancelled && this.pauseTransfer === token && owner();
    this.pauseNotice = 'Sending pause…';
    if (this.view === 'breaks') this.render();
    try {
      const session = pausedCopy(s);
      const reply = await this.request({ method: 'climbPaused', session }, { timeout: 8000 });
      if (!current()) return;
      token.saved = Boolean(reply && reply.saved === true);
      this.pauseNotice = token.saved ? 'Pause saved on phone' : 'Offline · tap Retry';
    } catch (_) { if (current()) this.pauseNotice = 'Offline · tap Retry'; }
    finally {
      const matching = this.pauseTransfer === token;
      if (matching) {
        token.busy = false;
        if (token.cancelled) this.pauseTransfer = null;
      }
      if (matching && owner() && this.view === 'breaks') this.render();
    }
  },
  closePause() {
    const token = this.pauseTransfer;
    if (token) token.cancelled = true;
    // Keep an outstanding same-pause request as a blocker until it settles.
    if (!token || !token.busy) this.pauseTransfer = null;
    this.pauseConsent = null;
    this.pauseNotice = '';
  }
};
