import { freshFix } from './watch-gps.js';

export const courseTracking = {
  resetCourseReading() {
    this.courseState = { lastAt: null, offSince: null, offAlertAt: null, visit: null, waypoint: null, seen: {} };
    this.interruptCourseReading();
  },
  interruptCourseReading() {
    this.courseReadingAt = null;
    this.mapNextWaypoint = null;
    this.courseNotice = ''; this.courseNoticeUntil = 0;
    if (this.courseState) {
      this.courseState.lastAt = null; this.courseState.offSince = null;
      this.courseState.visit = null; this.courseState.waypoint = null;
    }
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
    if (!this.courseState || this.courseState.sessionId !== s.startedAt || this.courseState.course !== course || this.courseState.direction !== this.mapFollowing) {
      this.resetCourseReading();
      Object.assign(this.courseState, { sessionId: s.startedAt, course, direction: this.mapFollowing });
    }
    const state = this.courseState;
    const gap = Number.isFinite(state.lastAt) ? now - state.lastAt : null;
    if (gap !== null && gap <= 0) {
      if (gap < 0) this.interruptCourseReading();
      return;
    }
    if (gap !== null && gap > 2500) this.interruptCourseReading();
    this.courseReadingAt = now;
    this.mapNextWaypoint = model.nextWaypoint || null;
    state.lastAt = now;
    const alert = message => {
      this.courseNotice = message; this.courseNoticeUntil = now + 5000;
      try { if (this.vibrator) { this.vibrator.stop(); this.vibrator.start(); } } catch (_) {}
    };
    if (!model.offTrack || !this.mapDeviateAlert) state.offSince = null;
    else {
      if (state.offSince === null) state.offSince = now;
      if (now - state.offSince > 10000 && (state.offAlertAt === null || now - state.offAlertAt >= 60000)) {
        state.offAlertAt = now; alert('Off course · check map');
      }
    }
    const waypoint = !model.offTrack && model.atWaypoint;
    if (!waypoint) { state.visit = null; state.waypoint = null; return; }
    if (state.visit && state.waypoint === waypoint.index) {
      state.visit.durationMs += gap === null || gap > 2500 || gap < 0 ? 0 : gap;
      this.dirty = true;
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
      if (waypoint.alert) alert(`At ${waypoint.name.slice(0, 18)}`);
    }
  }
};
