import { courseHills, hillAt } from './hills.js';
import { formatDistance } from './navigation.js';
import { freshFix } from './watch-gps.js';

function clearHill(page) {
  page.mapHill = null;
  if (page.courseState) {
    page.courseState.hillFixAt = null;
    page.courseState.hillAlong = null;
    page.courseState.hillIndex = null;
  }
}
function hillLabel(hill, compact) {
  const direction = hill.change > 0 ? 'Up' : compact ? 'Dn' : 'Down';
  const distance = formatDistance(hill.distance).replace(/ /g, '');
  return `${direction} ${distance} ${hill.change > 0 ? '+' : ''}${Math.round(hill.change)}m ${Math.round(hill.grade)}%`;
}

export const courseTracking = {
  resetCourseReading() {
    this.courseState = { lastAt: null, offSince: null, offAlertAt: null, visit: null, waypoint: null, seen: {}, hills: null, hillStarted: -1, hillFrontier: null };
    this.interruptCourseReading();
  },
  interruptCourseReading() {
    clearHill(this);
    this.courseReadingAt = null;
    this.mapNextWaypoint = null;
    this.courseNotice = ''; this.courseNoticeUntil = 0;
    if (this.courseState) {
      this.courseState.lastAt = null; this.courseState.offSince = null;
      this.courseState.visit = null; this.courseState.waypoint = null;
    }
  },
  readCourseHill(model, now) {
    const state = this.courseState;
    if (this.session.mode !== 'Outdoor' || !['approach', 'return'].includes(this.mapFollowing) || model.mode !== this.mapFollowing ||
        this.mapManualFix || model.offTrack || model.outsideMap || !model.projection ||
        !Number.isFinite(model.projection.along) || now < this.fixAt || now - this.fixAt > 5000) {
      clearHill(this); return null;
    }
    if (state.hills === null) state.hills = courseHills(model.path, model.cumulative).hills;
    const along = model.projection.along, previousAt = state.hillFixAt;
    if (previousAt === this.fixAt) return null;
    const elapsed = previousAt === null ? null : this.fixAt - previousAt;
    const delta = state.hillAlong === null ? null : along - state.hillAlong;
    if (elapsed !== null && (elapsed <= 0 || delta < 0 || delta > 100 || (elapsed <= 5000 && delta > elapsed * 0.02))) {
      clearHill(this);
      state.hillFixAt = this.fixAt; state.hillAlong = along;
      return null;
    }
    const continuous = elapsed !== null && elapsed <= 5000;
    const current = hillAt(model, state.hills);
    let completed = '', started = '', cue = null;
    const previous = continuous && state.hillIndex !== null ? state.hills[state.hillIndex] : null;
    if (previous && state.hillStarted === state.hillIndex && state.hillFrontier < previous.end &&
        state.hillAlong < previous.end && along >= previous.end) {
      completed = previous.change > 0 ? 'Climb complete' : 'Descent complete';
      cue = 'hill-done';
    }
    if (current && current.index > state.hillStarted && (state.hillFrontier === null || current.hill.end > state.hillFrontier)) {
      state.hillStarted = current.index;
      started = hillLabel(current.hill, Boolean(completed));
      cue = current.hill.change > 0 ? 'uphill' : 'downhill';
    }
    this.mapHill = current;
    state.hillFixAt = this.fixAt; state.hillAlong = along; state.hillIndex = current ? current.index : null;
    state.hillFrontier = state.hillFrontier === null ? along : Math.max(state.hillFrontier, along);
    if (this.hillAlerts === false) return null;
    const message = completed && started ? `Done · ${started}` : started || completed;
    return message ? { message, cue } : null;
  },
  courseReading(model, now) {
    const s = this.session;
    if (!this.alive || !this.foreground() || !s || !['Outdoor', 'Boulder'].includes(s.mode) ||
        ['paused', 'finished'].includes(s.phase) || !this.gpsEnabled || !this.mapFollowing ||
        this.backgroundRequest || this.backgroundLeaving || Number.isFinite(s.backgroundAt) ||
        !model || !freshFix(model.fix, this.fixAt, now)) {
      this.interruptCourseReading(); return;
    }
    const course = this.mapArea && this.mapArea.name || 'Course';
    const owner = this.mapFollowing === 'return' ? this.mapReturnPath || s.returnPath : this.mapArea && this.mapArea.approach;
    const reverse = this.mapFollowing === 'approach' && Boolean(this.mapReverse);
    if (!this.courseState || this.courseState.sessionId !== s.startedAt || this.courseState.course !== course || this.courseState.direction !== this.mapFollowing || this.courseState.hillOwner !== owner || this.courseState.hillReverse !== reverse) {
      this.resetCourseReading();
      Object.assign(this.courseState, { sessionId: s.startedAt, course, direction: this.mapFollowing, hillOwner: owner, hillReverse: reverse });
    }
    const state = this.courseState;
    const gap = Number.isFinite(state.lastAt) ? now - state.lastAt : null;
    if (gap !== null && gap <= 0) {
      if (gap < 0) this.interruptCourseReading();
      return;
    }
    if (gap !== null && gap > 2500) {
      state.offSince = null; state.visit = null; state.waypoint = null;
      this.courseNotice = ''; this.courseNoticeUntil = 0;
    }
    this.courseReadingAt = now;
    this.mapNextWaypoint = model.nextWaypoint || null;
    state.lastAt = now;
    let priority = false;
    const alert = (message, cue) => {
      this.courseNotice = message; this.courseNoticeUntil = now + 5000;
      try { if (this.vibrator) { this.vibrator.stop(); this.vibrator.start(); } } catch (_) {}
      if (typeof this.speakAlert === 'function') { try { this.speakAlert(cue); } catch (_) {} }
    };
    if (!model.offTrack || !this.mapDeviateAlert) state.offSince = null;
    else {
      if (state.offSince === null) state.offSince = now;
      if (now - state.offSince > 10000 && (state.offAlertAt === null || now - state.offAlertAt >= 60000)) {
        state.offAlertAt = now; priority = true; alert('Off course · check map', 'off-course');
      }
    }
    const hillNotice = this.readCourseHill(model, now);
    const waypoint = !model.offTrack && model.atWaypoint;
    if (!waypoint) {
      state.visit = null; state.waypoint = null;
      if (hillNotice && !priority) alert(hillNotice.message, hillNotice.cue);
      return;
    }
    if (state.visit && state.waypoint === waypoint.index) {
      state.visit.durationMs += gap === null || gap > 2500 || gap < 0 ? 0 : gap;
      this.dirty = true;
      if (hillNotice && !priority) alert(hillNotice.message, hillNotice.cue);
      return;
    }
    const visit = { course, name: waypoint.name, at: now, durationMs: 0 };
    const visits = s.waypointVisits || (s.waypointVisits = []);
    if (visits.length && visits[visits.length - 1].at > now) { this.interruptCourseReading(); return; }
    visits.push(visit);
    if (visits.length > 48) visits.shift();
    state.visit = visit; state.waypoint = waypoint.index;
    this.dirty = true;
    if (!state.seen[waypoint.index]) {
      state.seen[waypoint.index] = true;
      if (waypoint.alert) { priority = true; alert(`At ${waypoint.name.slice(0, 18)}`, 'waypoint'); }
    }
    if (hillNotice && !priority) alert(hillNotice.message, hillNotice.cue);
  }
};
