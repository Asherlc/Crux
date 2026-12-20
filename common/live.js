import { getTotals } from './session.js';
import { planProgress } from './watch.js';
import { hangProgress } from './hangboard.js';
import { addPin, freshFix } from './watch-gps.js';
import { validFix } from './outdoor.js';
import { validateLiveMap, validatePinRequest, validatePinDetails } from './live-map.js';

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
  if (page.liveMap === true && mapEligible(page)) {
    try { frame.map = mapFor(page, now); }
    catch (_) { frame.map = { fix: null, fixAt: null, start: null, pins: [] }; }
  }
  return frame;
}
function mapEligible(page) {
  const s = page.session;
  return page.livePhone === true && page.gpsEnabled === true && foreground(page) && s &&
    ['Outdoor', 'Boulder'].includes(s.mode) && !['paused', 'finished'].includes(s.phase) &&
    s.finishedAt == null && !Number.isFinite(s.backgroundAt);
}
function courseFor(page, map, now) {
  const s = page.session, model = page.mapCourseCache && page.mapCourseCache.model, state = page.courseState;
  const mode = page.mapFollowing;
  const owner = mode === 'return' ? page.mapReturnPath || s.returnPath : page.mapArea && page.mapArea.approach;
  const reverse = mode === 'approach' && Boolean(page.mapReverse);
  if (!['approach', 'return'].includes(mode) || page.mapManualFix ||
      page.backgroundRequest || page.backgroundLeaving || !Number.isFinite(page.courseReadingAt) ||
      now < page.courseReadingAt || now - page.courseReadingAt > 2500 ||
      !map.fix || now - map.fixAt > 5000 || !model || model.mode !== mode || !validFix(model.fix) ||
      model.fix.lat !== map.fix.lat || model.fix.lon !== map.fix.lon || !Array.isArray(owner) || !owner.length ||
      !state || state.sessionId !== s.startedAt || state.direction !== mode || state.hillOwner !== owner || state.hillReverse !== reverse ||
      !Array.isArray(model.path) || !Number.isInteger(model.cursor) || model.cursor < 0 || model.cursor >= model.path.length) return null;
  const start = Math.max(0, model.cursor - 1), end = Math.min(model.path.length, start + 40);
  const off = model.offTrackMetres > 20;
  const waypoint = mode === 'approach' && !off && model.nextWaypoint;
  const hill = s.mode === 'Outdoor' && !off && page.mapHill;
  return { direction: mode === 'return' ? 'return' : reverse ? 'reverse' : 'forward',
    limited: mode === 'return' && model.returnLimited === true,
    path: model.path.slice(start, end).map(point => [point[0], point[1]]), target: model.cursor - start,
    more: end < model.path.length, offTrackMetres: model.offTrackMetres,
    remaining: off ? null : model.remaining, progress: off ? null : model.arrived ? 1 : model.climbProgress,
    arrived: !off && model.arrived === true,
    waypoint: waypoint ? { name: waypoint.name,
      metres: waypoint.metres, ascent: waypoint.ascent, at: Boolean(model.atWaypoint && model.atWaypoint.index === waypoint.index) } : null,
    hill: hill ? { number: hill.index + 1, grade: hill.grade, average: hill.hill.grade,
      remaining: hill.remaining, change: hill.change, percent: hill.percent } : null };
}

function mapFor(page, now) {
  const s = page.session;
  let point = null;
  try { point = page.liveFix(); } catch (_) {}
  const fix = freshFix(point, page.fixAt, now) ? { lat: point.lat, lon: point.lon } : null;
  const gps = s.gps || {};
  const pins = (Array.isArray(gps.pins) ? gps.pins : []).filter(validFix).slice(0, 12).map(pin => {
    const copy = { lat: pin.lat, lon: pin.lon };
    const key = Number.isSafeInteger(pin.id) && pin.id >= s.startedAt && pin.id <= now ? 'id' : 'at';
    if (Number.isSafeInteger(pin[key]) && pin[key] >= s.startedAt && pin[key] <= now) {
      try { Object.assign(copy, { [key]: pin[key] }, validatePinDetails({ kind: pin.kind, name: pin.name, note: pin.note })); } catch (_) {}
    }
    return copy;
  });
  const map = { fix, fixAt: fix ? page.fixAt : null,
    start: validFix(gps.start) ? { lat: gps.start.lat, lon: gps.start.lon } : null, pins };
  if (page.liveCourse === true) {
    try {
      const course = courseFor(page, map, now);
      if (course) return validateLiveMap({ ...map, course }, s.startedAt, now);
    } catch (_) {}
  }
  return validateLiveMap(map, s.startedAt, now);
}
function acceptPin(page, token, frame, request) {
  const now = Date.now();
  if (!request || page.liveMap !== true || !mapEligible(page) || page.session.pausedMs !== token.pausedMs ||
      !frame.map || now < frame.at || !freshFix(frame.map.fix, frame.map.fixAt, now)) return;
  let point = null;
  try { point = page.liveFix(); } catch (_) {}
  if (!freshFix(point, page.fixAt, now)) return;
  let pin;
  try { pin = validatePinRequest(request, frame.startedAt, frame.at); } catch (_) { return; }
  if (now < pin.id || now - pin.id > 6000) return;
  const s = page.session;
  const previousGps = s.gps;
  const previousStart = previousGps && previousGps.start;
  const hadPins = previousGps && Array.isArray(previousGps.pins);
  const pins = hadPins ? previousGps.pins : [];
  if (pins.some(value => Number.isFinite(value.id) && value.id >= pin.id)) return;
  if (!addPin(s, frame.map.fix)) { page.phoneStatus = '12 pins saved'; return; }
  const saved = s.gps.pins[s.gps.pins.length - 1];
  Object.assign(saved, { id: pin.id, kind: pin.kind, name: pin.name, note: pin.note });
  try { page.persist(); page.phoneStatus = 'Phone pin saved'; }
  catch (_) {
    s.gps.pins.pop();
    if (!previousGps) delete s.gps;
    else {
      if (!previousStart) delete s.gps.start;
      if (!hadPins) delete s.gps.pins;
    }
    page.phoneStatus = 'Pin save failed';
  }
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
      acceptPin(page, token, frame, reply.pin);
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
  toggleLiveCourse() {
    this.liveCourse = this.liveCourse !== true && this.liveMap === true && Boolean(mapEligible(this));
    const state = stateFor(this);
    state.nextAt = Number.isFinite(state.lastAt) ? state.lastAt + 1000 : 0;
    this.render();
  },
  toggleLiveMap() {
    this.liveCourse = false;
    if (this.liveMap === true) {
      const keepPhone = this.livePhone === true;
      this.closePhone();
      this.livePhone = keepPhone;
      if (keepPhone) {
        stateFor(this).session = this.session;
        this.phoneStatus = 'Live map off';
      }
    } else {
      this.liveMap = Boolean(mapEligible(this));
      if (!this.liveMap) this.phoneStatus = 'Enable GPS + Live phone';
    }
    this.render();
  },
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
    this.liveCourse = false;
    this.liveMap = false;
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
    if (this.liveMap !== true) this.liveCourse = false;
    if (this.livePhone !== true) {
      if (this.liveMap) return this.closePhone();
      return;
    }
    const state = stateFor(this);
    const s = this.session;
    if (!s || !foreground(this) || s.phase === 'finished' || s.finishedAt != null ||
        Number.isFinite(s.backgroundAt) || (state.session && state.session !== s)) {
      return this.closePhone();
    }
    if (this.liveMap === true && !mapEligible(this)) {
      this.toggleLiveMap();
      return;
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
