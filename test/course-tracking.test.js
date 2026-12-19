import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { navigation } from '../common/navigation.js';
import { courseHills } from '../common/hills.js';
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


const ridge = JSON.parse(readFileSync(new URL('../examples/hills.json', import.meta.url), 'utf8'));
function hillsPage({ path = ridge.approach, mode = 'approach', reverse = false, waypoints = ridge.waypoints } = {}) {
  const { p } = page();
  p.hillAlerts = true; p.mapReverse = reverse; p.mapFollowing = mode;
  p.mapArea = { name: 'Ridge', approach: path, waypoints };
  if (mode === 'return') p.mapReturnPath = path;
  const alerts = [];
  p.vibrator = { stop() {}, start() { alerts.push(p.courseNotice); } };
  let cursor = 0, join = true;
  const h = { p, alerts, model: null,
    rejoin() { join = true; },
    read(position, now, { fixAt = now, offLon = 0 } = {}) {
      const ordered = p.mapFollowing === 'return' ? p.mapReturnPath : p.mapReverse ? p.mapArea.approach.slice().reverse() : p.mapArea.approach;
      const index = Math.min(ordered.length - 2, Math.floor(position)), fraction = position - index;
      const a = ordered[index], b = ordered[index + 1];
      const fix = { lon: a[0] + (b[0] - a[0]) * fraction + offLon, lat: a[1] + (b[1] - a[1]) * fraction };
      p.fixAt = fixAt;
      this.model = navigation({ ...p.session, returnPath: p.mapReturnPath || [] }, p.mapArea, fix, p.mapFollowing, cursor,
        { follow: true, join, reverseApproach: p.mapReverse });
      cursor = this.model.cursor; join = false;
      p.courseReading(this.model, now);
      return this.model;
    }
  };
  return h;
}

test('real hills cache once per course ownership, shared summit announces compact transition and final projected end completes standalone', () => {
  const h = hillsPage(), original = JSON.stringify(ridge);
  h.p.session.mountain = true;
  assert.equal(courseHills(ridge.approach).hills.length, 2);
  h.read(0, 0);
  assert.equal(h.alerts.length, 1); assert.match(h.alerts[0], /^Up \d+m \+16m \d+%$/);
  assert.ok(h.alerts[0].length <= 30); assert.equal(h.p.mapHill.index, 0);
  const cache = h.p.courseState.hills;
  for (let i = 1; i <= 4; i++) {
    h.read(i, i * 5000); assert.equal(h.p.courseState.hills, cache);
  }
  assert.equal(h.alerts.length, 2); assert.match(h.alerts[1], /^Done · Dn/); assert.ok(h.alerts[1].length <= 30);
  assert.equal(h.p.mapHill.index, 1); assert.ok(h.p.mapHill.change < 0); assert.ok(h.p.mapHill.grade < 0);
  assert.equal(h.p.session.waypointVisits.length, 1); assert.equal(h.p.session.waypointVisits[0].name, 'Summit');
  for (let i = 5; i <= 8; i++) h.read(i, i * 5000);
  assert.equal(h.model.arrived, true); assert.equal(h.model.projection.along, h.model.totalDistance);
  assert.equal(h.p.mapHill, null); assert.equal(h.alerts.at(-1), 'Descent complete'); assert.equal(h.alerts.length, 3);
  h.read(8, 41000); assert.equal(h.alerts.length, 3);
  assert.equal(JSON.stringify(ridge), original);
  h.p.resetCourseReading(); assert.equal(h.p.courseState.hills, null); assert.equal(h.p.mapHill, null);
  h.rejoin(); h.read(2, 50000); assert.notEqual(h.p.courseState.hills, cache); assert.equal(h.alerts.length, 4);
});

test('joining midway announces only the current hill and never backfills skipped or earlier hills', () => {
  const h = hillsPage(); h.read(6, 0);
  assert.equal(h.p.mapHill.index, 1); assert.match(h.alerts[0], /^Down/); assert.equal(h.alerts.length, 1);
  h.read(3.9, 1000); assert.equal(h.p.mapHill, null);
  h.read(3.95, 2000); h.read(4, 3000);
  assert.equal(h.alerts.length, 1);
});

test('reversed approach and continuous recorded return use planned descending signs and reject track and Boulder', () => {
  const uphill = ridge.approach.slice(0, 5);
  for (const options of [{ path: uphill, reverse: true }, { path: uphill.slice().reverse(), mode: 'return' }]) {
    const h = hillsPage(options); h.read(1, 0);
    assert.ok(h.p.mapHill.change < 0); assert.ok(h.p.mapHill.grade < 0);
    assert.match(h.alerts[0], /^Down \d+m -16m -\d+%$/);
    h.read(2, 5000); h.read(3, 10000); h.read(4, 15000);
    assert.equal(h.alerts.at(-1), 'Descent complete');
  }
  const boulder = hillsPage(); boulder.p.session.mode = 'Boulder'; boulder.read(0, 0);
  assert.equal(boulder.p.mapHill, null); assert.equal(boulder.alerts.length, 0); assert.equal(boulder.p.courseState.hills, null);
  const track = hillsPage(); track.p.mapFollowing = 'track'; track.read(0, 0);
  assert.equal(track.p.mapHill, null); assert.equal(track.alerts.length, 0);
  const preview = hillsPage(); preview.p.mapFollowing = null;
  preview.p.courseReading(navigation({}, preview.p.mapArea, point, 'approach'), 0);
  assert.equal(preview.p.mapHill, null); assert.equal(preview.alerts.length, 0);
});

test('cached GPS ticks do not advance hill events and stale, pause and background interruptions keep dedup but break completion continuity', () => {
  const h = hillsPage(); h.read(3.9, 0); const current = h.p.mapHill;
  h.read(4, 1000, { fixAt: 0 }); assert.equal(h.p.mapHill, current); assert.equal(h.alerts.length, 1);
  h.read(4, 5001, { fixAt: 0 }); assert.equal(h.p.mapHill, null);
  h.read(4, 6000); assert.match(h.alerts.at(-1), /^Down/); assert.equal(h.alerts.length, 2);
  assert.ok(!h.alerts.some(message => /Done|complete/.test(message)));
  const cache = h.p.courseState.hills;
  pauseSession(h.p.session, 6500); h.read(4.1, 7000); assert.equal(h.p.mapHill, null);
  resumeSession(h.p.session, 8000); h.read(4.2, 8000); assert.equal(h.alerts.length, 2);
  h.p.backgroundRequest = {}; h.read(4.3, 9000); assert.equal(h.p.mapHill, null);
  delete h.p.backgroundRequest; h.read(4.4, 10000); assert.equal(h.alerts.length, 2);
  assert.equal(h.p.courseState.hills, cache);
});

test('distinct fixes spaced five seconds can complete while longer gaps, jumps, rollbacks and backwards legs cannot', () => {
  const valid = hillsPage(); valid.read(3.9, 0); valid.read(4, 5000);
  assert.match(valid.alerts.at(-1), /^Done · Dn/);
  for (const [position, now, options] of [[4, 5001, {}], [4, 1000, { fixAt: -1 }], [8, 5000, {}], [4.4, 1000, {}], [3.8, 1000, {}]]) {
    const h = hillsPage(); h.read(3.9, 0); h.read(position, now, options);
    assert.ok(!h.alerts.some(message => /Done|complete/.test(message)));
  }
  const gap = hillsPage(); gap.read(3.9, 0); gap.read(4, 6000);
  gap.read(3.9, 7000); gap.read(3.95, 8000); gap.read(4, 9000);
  assert.ok(!gap.alerts.some(message => /Done|complete/.test(message)));
});

test('disabled hill alerts retain progress and seen events without replay when enabled', () => {
  const h = hillsPage(); h.p.hillAlerts = false;
  h.read(0, 0); assert.ok(h.p.mapHill); assert.equal(h.alerts.length, 0);
  for (let i = 1; i <= 8; i++) h.read(i, i * 5000);
  assert.equal(h.alerts.length, 0);
  h.p.hillAlerts = true; h.read(8, 41000); assert.equal(h.alerts.length, 0);
  h.read(7.9, 42000); h.read(7.95, 43000); h.read(8, 44000); assert.equal(h.alerts.length, 0);
});

test('arrival alerts take priority over simultaneous hill transitions without losing waypoint updates', () => {
  const h = hillsPage({ waypoints: [{ index: 4, name: 'Summit', alert: true }] });
  h.read(3.7, 0); h.read(4, 1000);
  assert.equal(h.alerts.at(-1), 'At Summit'); assert.equal(h.alerts.length, 2);
  assert.equal(h.p.mapHill.index, 1); assert.equal(h.p.session.waypointVisits.length, 1);
  h.read(4, 2000); assert.equal(h.p.session.waypointVisits[0].durationMs, 1000); assert.equal(h.alerts.length, 2);
});

test('off-course and manual selection clear hill intervals, and a new owner or reset clears cache and re-arms', () => {
  const h = hillsPage(); h.read(1, 0); const cache = h.p.courseState.hills;
  h.read(1.1, 1000, { offLon: 0.001 }); assert.equal(h.model.offTrack, true); assert.equal(h.p.mapHill, null);
  h.read(1.2, 2000); assert.equal(h.alerts.length, 1); assert.equal(h.p.courseState.hills, cache);
  h.p.mapManualFix = 'selected'; h.read(1.3, 3000); assert.equal(h.p.mapHill, null);
  delete h.p.mapManualFix; h.read(1.4, 4000); assert.equal(h.alerts.length, 1);
  h.p.mapArea = { ...h.p.mapArea, approach: h.p.mapArea.approach.map(row => row.slice()) };
  h.read(1.5, 5000); assert.notEqual(h.p.courseState.hills, cache); assert.equal(h.alerts.length, 2);
  h.p.focusLost = true; h.read(1.6, 6000); assert.equal(h.p.mapHill, null);
  h.p.focusLost = false; h.read(1.7, 7000); assert.equal(h.alerts.length, 2);
});


test('missing planned elevations keep hill progress unavailable without affecting ordinary course reading', () => {
  const h = hillsPage({ path: ridge.approach.map(row => row.slice(0, 2)), waypoints: [] });
  h.read(0, 0); assert.equal(h.p.mapHill, null); assert.equal(h.alerts.length, 0);
  const cache = h.p.courseState.hills; assert.deepEqual(cache, []);
  h.read(1, 5000); assert.equal(h.p.courseState.hills, cache); assert.equal(h.p.mapHill, null);
  assert.equal(h.p.courseReadingAt, 5000); assert.equal(h.alerts.length, 0);
});


test('hill alerts retain decimal kilometre distance and complete figures in single and shared-apex messages', () => {
  const path = [[10, 40, 100], [10, 40.001, 110], [10, 40.002, 120], [10, 40.0083, 70], [10, 40.0146, 20]];
  const h = hillsPage({ path, waypoints: [] });
  h.read(1.9, 0); h.read(2, 1000);
  assert.equal(h.alerts.at(-1), 'Done · Dn 1.4km -100m -7%');
  assert.ok(h.alerts.at(-1).length <= 30);
  const joined = hillsPage({ path, waypoints: [] }); joined.read(2.5, 0);
  assert.equal(joined.alerts[0], 'Down 1.4km -100m -7%');
  assert.ok(joined.alerts[0].length <= 30);
});

test('scalar start ownership never completes an unentered earlier hill after joining beyond it or rolling back', () => {
  const h = hillsPage(); h.read(6, 0);
  assert.equal(h.p.courseState.hillStarted, 1);
  assert.equal(Object.hasOwn(h.p.courseState, 'hillSeen'), false);
  h.read(3.7, 1000); h.read(3.8, 2000); h.read(3.9, 3000); h.read(4, 4000);
  assert.equal(h.alerts.length, 1); assert.equal(h.p.courseState.hillStarted, 1);
  h.read(3.7, 5000, { fixAt: 3500 }); h.read(3.8, 6000); h.read(4, 7000);
  assert.equal(h.alerts.length, 1);
});


test('single ascent ends with natural completion once and a shared valley announces the next ascent compactly', () => {
  const climb = hillsPage({ path: ridge.approach.slice(0, 5), waypoints: [] });
  climb.read(3.9, 0); climb.read(4, 1000);
  assert.equal(climb.alerts.at(-1), 'Climb complete'); assert.equal(climb.alerts.length, 2);
  climb.read(4, 2000); climb.read(3.9, 3000); climb.read(3.95, 4000); climb.read(4, 5000);
  assert.equal(climb.alerts.length, 2);
  const valley = hillsPage({ path: ridge.approach.map(([lon, lat, altitude]) => [lon, lat, 200 - altitude]), waypoints: [] });
  valley.read(3.9, 0); valley.read(4, 1000);
  assert.match(valley.alerts[0], /^Down/);
  assert.equal(valley.alerts.at(-1), 'Done · Up 222m +16m 7%');
  assert.ok(valley.alerts.at(-1).length <= 30);
});


test('real hill events speak new direction at a shared apex and finish only for a standalone end', () => {
  const h = hillsPage(), cues = [];
  h.p.speakAlert = cue => cues.push(cue);
  for (let i = 0; i <= 8; i++) h.read(i, i * 5000);
  assert.deepEqual(cues, ['uphill', 'downhill', 'hill-done']);
  assert.equal(h.alerts.length, 3);
  h.read(8, 41000); assert.deepEqual(cues, ['uphill', 'downhill', 'hill-done']);
  const valley = hillsPage({ path: ridge.approach.map(([lon, lat, altitude]) => [lon, lat, 200 - altitude]), waypoints: [] });
  const reverseCues = []; valley.p.speakAlert = cue => reverseCues.push(cue);
  for (let i = 0; i <= 8; i++) valley.read(i, i * 5000);
  assert.deepEqual(reverseCues, ['downhill', 'uphill', 'hill-done']);
});

test('course speech follows waypoint and off-course winners without a suppressed hill replay', () => {
  const h = hillsPage({ waypoints: [{ index: 4, name: 'Summit', alert: true }] }), cues = [];
  h.p.speakAlert = cue => cues.push(cue);
  for (let i = 0; i <= 8; i++) h.read(i, i * 5000);
  assert.deepEqual(cues, ['uphill', 'waypoint', 'hill-done']);
  assert.equal(h.alerts[1], 'At Summit');
  const deviation = page(), offCues = []; deviation.p.speakAlert = cue => offCues.push(cue);
  for (let now = 0; now <= 12000; now += 1000) deviation.read(now, { offTrack: true });
  assert.deepEqual(offCues, ['off-course']);
  deviation.p.focusLost = true; deviation.read(72000, { offTrack: true });
  assert.deepEqual(offCues, ['off-course']);
});

test('silent and stale hill readings never speak and optional speech changes no event state', () => {
  const silent = hillsPage(), cues = []; silent.p.speakAlert = cue => cues.push(cue); silent.p.hillAlerts = false;
  for (let i = 0; i <= 8; i++) silent.read(i, i * 5000);
  assert.deepEqual(cues, []); silent.p.hillAlerts = true; silent.read(8, 41000); assert.deepEqual(cues, []);
  const stale = hillsPage(); stale.p.speakAlert = cue => cues.push(cue);
  stale.read(3.9, 10000, { fixAt: 4999 }); assert.deepEqual(cues, []);
  const plain = hillsPage(), spoken = hillsPage();
  spoken.p.speakAlert = () => { throw Error('Speaker unavailable'); };
  for (let i = 0; i <= 8; i++) { plain.read(i, i * 5000); spoken.read(i, i * 5000); }
  assert.deepEqual(spoken.alerts, plain.alerts);
  assert.deepEqual(spoken.p.courseState, plain.p.courseState);
  assert.deepEqual(spoken.p.session, plain.p.session);
});
