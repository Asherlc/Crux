import test from 'node:test';
import assert from 'node:assert/strict';
import { courseTracking } from '../common/course-tracking.js';
import { createSession, pauseSession, resumeSession } from '../common/session.js';

const point = { lat: 40, lon: 10 };
const waypoint = { index: 0, name: 'Trailhead', alert: true };
function page() {
  let buzzes = 0;
  const p = Object.assign({ alive: true, gpsEnabled: true, fixAt: 0, session: createSession('Outdoor', 0),
    foreground() { return !this.focusLost; }, mapFollowing: 'approach', mapArea: { name: 'Crag' }, mapDeviateAlert: true,
    vibrator: { stop() {}, start() { buzzes++; } } }, courseTracking);
  return { p, buzzes: () => buzzes,
    read(now, values = {}) { p.fixAt = now; p.courseReading({ fix: point, offTrack: false, atWaypoint: null, nextWaypoint: null, ...values }, now); } };
}

test('deviation requires more than ten fresh continuous seconds and repeats no faster than one minute', () => {
  const h = page();
  for (let now = 0; now <= 10000; now += 1000) h.read(now, { offTrack: true });
  assert.equal(h.buzzes(), 0);
  h.read(11000, { offTrack: true }); assert.equal(h.buzzes(), 1);
  assert.equal(h.p.courseNoticeUntil, 16000);
  for (let now = 12000; now <= 70000; now += 1000) h.read(now, { offTrack: true });
  assert.equal(h.buzzes(), 1);
  h.read(71000, { offTrack: true }); assert.equal(h.buzzes(), 2);
  h.read(72000); assert.equal(h.p.courseState.offSince, null);
});

test('loss, stale fixes, pauses, background and blur reset pending continuity and clear waypoint details', () => {
  for (const stop of [p => { p.focusLost = true; }, p => pauseSession(p.session, 9000),
    p => { p.backgroundRequest = {}; }, p => { p.session.backgroundAt = 9000; },
    p => { p.gpsEnabled = false; }, p => { p.alive = false; }, p => { p.session.mode = 'Indoor'; }]) {
    const h = page();
    for (let now = 0; now <= 9000; now += 1000) h.read(now, { offTrack: true, nextWaypoint: waypoint });
    stop(h.p); h.read(11000, { offTrack: true, nextWaypoint: waypoint });
    assert.equal(h.buzzes(), 0); assert.equal(h.p.courseState.offSince, null);
    assert.equal(h.p.mapNextWaypoint, null); assert.equal(h.p.courseReadingAt, null);
  }
  const h = page(); h.read(0, { offTrack: true });
  h.p.courseReading({ fix: point, offTrack: true }, 16000);
  assert.equal(h.p.courseState.offSince, null);
  for (let now = 17000; now <= 27000; now += 1000) h.read(now, { offTrack: true });
  assert.equal(h.buzzes(), 0); h.read(28000, { offTrack: true }); assert.equal(h.buzzes(), 1);
  h.p.courseReading(null, 29000); assert.equal(h.p.courseNotice, '');
});

test('waypoint visits measure continuous active time only; arrival alerts ignore jitter and rearm on reset', () => {
  const h = page();
  h.read(0, { atWaypoint: waypoint }); h.read(1000, { atWaypoint: waypoint });
  assert.deepEqual(h.p.session.waypointVisits, [{ course: 'Crag', name: 'Trailhead', at: 0, durationMs: 1000 }]);
  assert.equal(h.buzzes(), 1); assert.equal(h.p.dirty, true);
  h.read(2000); h.read(3000, { atWaypoint: waypoint });
  assert.equal(h.p.session.waypointVisits.length, 2); assert.equal(h.buzzes(), 1);
  pauseSession(h.p.session, 3500); h.read(4000, { atWaypoint: waypoint });
  resumeSession(h.p.session, 10000); h.read(10000, { atWaypoint: waypoint });
  assert.equal(h.p.session.waypointVisits.at(-1).durationMs, 0); assert.equal(h.buzzes(), 1);
  h.read(11000, { atWaypoint: waypoint });
  assert.equal(h.p.session.waypointVisits.at(-1).durationMs, 1000);
  h.read(15000, { atWaypoint: waypoint });
  assert.equal(h.p.session.waypointVisits.at(-1).durationMs, 0);
  h.p.resetCourseReading(); h.read(16000, { atWaypoint: waypoint }); assert.equal(h.buzzes(), 2);
  h.p.mapFollowing = 'return'; h.read(17000, { atWaypoint: waypoint }); assert.equal(h.buzzes(), 3);
});

test('visits stay bounded and chronological and off-track, silent and repeated timestamps never buzz', () => {
  const h = page();
  for (let i = 0; i < 50; i++) {
    h.read(i * 2000, { atWaypoint: { ...waypoint, alert: false } }); h.read(i * 2000 + 1000);
  }
  const visits = h.p.session.waypointVisits;
  assert.equal(visits.length, 48); assert.equal(visits[0].at, 4000);
  assert.equal(h.buzzes(), 0);
  h.read(100000, { atWaypoint: waypoint, offTrack: true }); assert.equal(visits.length, 48);
  h.read(101000, { atWaypoint: waypoint }); const last = visits.at(-1);
  h.read(101000, { atWaypoint: waypoint }); assert.equal(visits.at(-1), last);
  h.p.resetCourseReading(); h.read(500, { atWaypoint: waypoint });
  assert.equal(visits.at(-1), last);
});

test('disabled deviation alerts never buzz and returning to a course starts a new sustained timer', () => {
  const h = page(); h.p.mapDeviateAlert = false;
  for (let now = 0; now <= 20000; now += 1000) h.read(now, { offTrack: true });
  assert.equal(h.buzzes(), 0);
  h.p.mapDeviateAlert = true; h.read(21000, { offTrack: true });
  h.read(22000, { offTrack: false });
  for (let now = 23000; now <= 33000; now += 1000) h.read(now, { offTrack: true });
  assert.equal(h.buzzes(), 0); h.read(34000, { offTrack: true }); assert.equal(h.buzzes(), 1);
});
