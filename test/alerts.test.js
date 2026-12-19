import test from 'node:test';
import assert from 'node:assert/strict';
import { activityAlert, resetAlertContinuity } from '../common/alerts.js';
import { createSession, pauseSession, resumeSession, startAttempt, recordSample, recordTrace,
  finishAttempt, finishSession, removeAttempt } from '../common/session.js';
const session = () => createSession('Outdoor', 0);
const hrLimits = { lowHr: 60, highHr: 160 };
const tick = (s, now, hr, at = now) => activityAlert(s, now, hrLimits, hr, at);

test('HR requires distinct fresh samples spanning five seconds; boundary values are in range', () => {
  const s = session();
  assert.equal(tick(s, 0, 170), null);
  assert.equal(tick(s, 4999, 170, 0), null);
  assert.equal(tick(s, 5000, 170, 0), null);
  assert.equal(tick(s, 5000, 170), 'High HR 170 bpm');
  assert.equal(tick(s, 6000, 180), null);
  assert.equal(tick(s, 7000, 160), null);
  assert.equal(tick(s, 8000, 50), null);
  assert.equal(tick(s, 13000, 50), 'Low HR 50 bpm');
  assert.equal(tick(s, 14000, 60), null);
});

test('invalid, stale, future and discontinuous samples never bridge sustained HR', () => {
  for (const [now, hr, at] of [[5001, 170, 0], [1000, NaN, 1000], [1000, 255, 1000], [1000, 0, 1000], [1000, 170, 1001], [1000, 170, undefined]]) {
    const s = session(); tick(s, 0, 170);
    assert.equal(activityAlert(s, now, hrLimits, hr, at), null);
    assert.equal(tick(s, 6000, 170), null);
    assert.equal(tick(s, 11000, 170), 'High HR 170 bpm');
  }
  const s = session(); tick(s, 0, 170);
  assert.equal(tick(s, 5001, 170), null);
  assert.equal(tick(s, 10001, 170), 'High HR 170 bpm');
});

test('only an in-range fresh sample rearms HR, including across resets and direction changes', () => {
  const s = session(); tick(s, 0, 170); assert.equal(tick(s, 5000, 170), 'High HR 170 bpm');
  resetAlertContinuity(s);
  assert.equal(tick(s, 6000, 50), null); assert.equal(tick(s, 11000, 50), null);
  tick(s, 12000, NaN); tick(s, 20000, 170); assert.equal(tick(s, 25000, 170), null);
  tick(s, 26000, 100); tick(s, 27000, 170); assert.equal(tick(s, 32000, 170), 'High HR 170 bpm');
});

test('time intervals exclude prior pauses and baseline first or changed settings', () => {
  const s = session(); pauseSession(s, 10000); resumeSession(s, 70000);
  const a = { timeMinutes: 1 };
  assert.equal(activityAlert(s, 70000, a), null);
  assert.equal(activityAlert(s, 119999, a), null);
  assert.equal(activityAlert(s, 120000, a), 'Active 1 min');
  assert.equal(activityAlert(s, 120000, a), null);
  assert.equal(activityAlert(s, 360000, a), 'Active 5 min');
  assert.equal(activityAlert(s, 360001, a), null);
  assert.equal(activityAlert(s, 360002, { timeMinutes: 2 }), null);
  assert.equal(activityAlert(s, 420000, { timeMinutes: 2 }), 'Active 6 min');
  const late = session(); assert.equal(activityAlert(late, 600000, a), null);
});

test('GPS distance sums measured phase distance and suppresses skipped intervals', () => {
  const s = session(); const a = { distanceM: 50 };
  activityAlert(s, 0, a);
  recordTrace(s, 0, { point: { lat: 40, lon: 10 } });
  recordTrace(s, 5000, { point: { lat: 40.0005, lon: 10 } });
  assert.equal(activityAlert(s, 5000, a), 'Distance 50 m');
  assert.equal(activityAlert(s, 5001, a), null);
  recordTrace(s, 10000, { point: { lat: 40.001, lon: 10 } });
  assert.equal(activityAlert(s, 10000, a), 'Distance 100 m');
  s.phaseStats.approach = { distanceM: 200, gpsCount: 10 };
  assert.equal(activityAlert(s, 10001, a), 'Distance 300 m');
  assert.equal(activityAlert(s, 10002, a), null);
});

test('ascent uses finished climbs plus current measured rise, without doubling on finish or undo', () => {
  const s = session(); const a = { ascentM: 10 };
  activityAlert(s, 0, a); startAttempt(s, 1000);
  recordSample(s, { altitude: 100 }); recordSample(s, { altitude: 110 });
  assert.equal(activityAlert(s, 2000, a), 'Ascent 10 m');
  finishAttempt(s, 3000);
  assert.equal(activityAlert(s, 3000, a), null);
  startAttempt(s, 4000); recordSample(s, { altitude: 200 }); recordSample(s, { altitude: 210 });
  assert.equal(activityAlert(s, 5000, a), 'Ascent 20 m');
  finishAttempt(s, 6000); const undone = removeAttempt(s, 1);
  assert.equal(activityAlert(s, 7000, a), null);
  s.attempts.push(undone); assert.equal(activityAlert(s, 8000, a), null);
  startAttempt(s, 9000); recordSample(s, { altitude: 300 }); recordSample(s, { altitude: 310 });
  assert.equal(activityAlert(s, 10000, a), 'Ascent 30 m');
});

test('simultaneous crossings emit one short message and advance every counter', () => {
  const s = session(); const a = { timeMinutes: 1, distanceM: 50, ascentM: 10 };
  activityAlert(s, 0, a);
  s.phaseStats.rest = { distanceM: 50 };
  startAttempt(s, 1000); recordSample(s, { altitude: 100 }); recordSample(s, { altitude: 110 });
  const message = activityAlert(s, 60000, a);
  assert.equal(message, 'Active 1 min'); assert.ok(message.length <= 20);
  assert.equal(activityAlert(s, 60001, a), null);
  assert.equal(s.activityAlerts.intervals.distanceM.index, 1);
  assert.equal(s.activityAlerts.intervals.ascentM.index, 1);
});

test('pause, finish and background suppress alerts and resumed ticks do not replay crossings', () => {
  const s = session(); const a = { timeMinutes: 1, distanceM: 50, ...hrLimits };
  activityAlert(s, 0, a, 170, 0);
  pauseSession(s, 1000); assert.equal(activityAlert(s, 10000, a, 170, 10000), null);
  resumeSession(s, 61000); assert.equal(activityAlert(s, 61000, a, 170, 1000), null);
  s.backgroundAt = 62000; assert.equal(activityAlert(s, 120000, a, 170, 120000), null);
  s.phaseStats.rest = { distanceM: 100 }; delete s.backgroundAt;
  assert.equal(activityAlert(s, 121000, a, 170, 121000), null);
  assert.equal(activityAlert(s, 126000, a, 170, 126000), 'High HR 170 bpm');
  finishSession(s, 130000); assert.equal(activityAlert(s, 180000, a, 170, 180000), null);
});

test('pause and background recovery are detected even without an inactive tick', () => {
  const s = session(); const a = { distanceM: 50, timeMinutes: 1 };
  activityAlert(s, 0, a); pauseSession(s, 1000); resumeSession(s, 61000);
  s.phaseStats.rest = { distanceM: 100 };
  assert.equal(activityAlert(s, 121000, a), null);
  s.backgroundSeenAt = 150000; s.phaseStats.rest.distanceM = 200;
  assert.equal(activityAlert(s, 180000, a), null);
  assert.equal(activityAlert(s, 180001, a), null);
});

test('JSON roundtrip retains progression and HR continuity; explicit reset affects only continuity', () => {
  let s = session(); const a = { timeMinutes: 1, ...hrLimits };
  activityAlert(s, 0, a, 170, 0);
  s = JSON.parse(JSON.stringify(s));
  assert.equal(activityAlert(s, 5000, a, 170, 5000), 'High HR 170 bpm');
  assert.equal(activityAlert(s, 60000, a), 'Active 1 min');
  const counters = JSON.stringify(s.activityAlerts.intervals);
  resetAlertContinuity(s); assert.equal(JSON.stringify(s.activityAlerts.intervals), counters);
  s = JSON.parse(JSON.stringify(s)); assert.equal(activityAlert(s, 60001, a), null);
  assert.ok(JSON.stringify(s.activityAlerts).length < 600);
});

test('decreases, undo and clock rewind never repeat a previously crossed interval', () => {
  const s = session(); const a = { distanceM: 50 };
  activityAlert(s, 0, a); s.phaseStats.rest = { distanceM: 100 };
  assert.equal(activityAlert(s, 1000, a), 'Distance 100 m');
  s.phaseStats.rest.distanceM = 10; assert.equal(activityAlert(s, 2000, a), null);
  pauseSession(s, 3000); resumeSession(s, 4000);
  assert.equal(activityAlert(s, 4000, a), null);
  s.phaseStats.rest.distanceM = 100; assert.equal(activityAlert(s, 5000, a), null);
  assert.equal(activityAlert(s, 4500, a), null);
  s.phaseStats.rest.distanceM = 150; assert.equal(activityAlert(s, 6000, a), 'Distance 150 m');
});


test('HR wins simultaneous time crossing without queuing the suppressed interval', () => {
  const s = session(); const a = { highHr: 160, timeMinutes: 1 };
  activityAlert(s, 0, a);
  assert.equal(activityAlert(s, 55000, a, 170, 55000), null);
  assert.equal(activityAlert(s, 60000, a, 170, 60000), 'High HR 170 bpm');
  assert.equal(activityAlert(s, 60001, a, 170, 60000), null);
  assert.equal(s.activityAlerts.intervals.timeMinutes.index, 1);
});

test('sensor stop resets pending duration and changed HR settings start a fresh duration', () => {
  const s = session(); tick(s, 0, 170); resetAlertContinuity(s);
  assert.equal(tick(s, 5000, 170), null);
  assert.equal(activityAlert(s, 10000, { highHr: 165 }, 170, 10000), null);
  assert.equal(activityAlert(s, 15000, { highHr: 165 }, 170, 15000), 'High HR 170 bpm');
  assert.equal(activityAlert(s, 20000, {} , 170, 20000), null);
});

test('unset alerts stay off and no pending interval state is lost on continuity reset', () => {
  const s = session();
  assert.equal(activityAlert(s, 0), null);
  assert.equal(activityAlert(s, 999999, null, 200, 999999), null);
  const first = { timeMinutes: 1 };
  assert.equal(activityAlert(s, 1000000, first), null);
  resetAlertContinuity(s);
  assert.equal(activityAlert(s, 1020000, first), 'Active 17 min');
});


test('climb undo, pause/resume and re-add retain the ascent high water after JSON recovery', () => {
  for (const pausedTick of [false, true]) {
    let s = session(); const alerts = { ascentM: 10 };
    activityAlert(s, 0, alerts);
    startAttempt(s, 1000); recordSample(s, { altitude: 100 }); recordSample(s, { altitude: 110 });
    assert.equal(activityAlert(s, 2000, alerts), 'Ascent 10 m');
    finishAttempt(s, 3000);
    const removed = removeAttempt(s, 0);
    assert.equal(activityAlert(s, 4000, alerts), null);
    pauseSession(s, 5000);
    if (pausedTick) assert.equal(activityAlert(s, 6000, alerts), null);
    resumeSession(s, 10000);
    assert.equal(activityAlert(s, 10000, alerts), null);
    assert.equal(s.activityAlerts.intervals.ascentM.index, 1);
    s = JSON.parse(JSON.stringify(s));
    s.attempts.push(removed);
    assert.equal(activityAlert(s, 11000, alerts), null);
    startAttempt(s, 12000); recordSample(s, { altitude: 200 }); recordSample(s, { altitude: 210 });
    assert.equal(activityAlert(s, 13000, alerts), 'Ascent 20 m');
  }
});

test('all-off profiles never create alert state on fresh sessions, including inactive ticks', () => {
  const off = { lowHr: 0, highHr: 0, timeMinutes: 0, distanceM: 0, ascentM: 0 };
  for (const alerts of [undefined, null, {}, off]) {
    const s = session();
    assert.equal(activityAlert(s, 0, alerts, 200, 0), null);
    pauseSession(s, 1000); assert.equal(activityAlert(s, 2000, alerts), null);
    resumeSession(s, 3000); s.backgroundAt = 4000;
    assert.equal(activityAlert(s, 5000, alerts), null);
    delete s.backgroundAt; finishSession(s, 6000);
    assert.equal(activityAlert(s, 7000, alerts), null);
    resetAlertContinuity(s);
    assert.equal(Object.prototype.hasOwnProperty.call(s, 'activityAlerts'), false);
  }
});


test('messages show highest crossed milestones instead of current values or queued intervals', () => {
  const timed = session(); const time = { timeMinutes: 10 };
  activityAlert(timed, 0, time);
  assert.equal(activityAlert(timed, 31 * 60000, time), 'Active 30 min');
  assert.equal(activityAlert(timed, 32 * 60000, time), null);
  const measured = session(); const alerts = { distanceM: 500, ascentM: 100 };
  activityAlert(measured, 0, alerts);
  measured.phaseStats.rest = { distanceM: 587 };
  assert.equal(activityAlert(measured, 1000, alerts), 'Distance 500 m');
  startAttempt(measured, 2000); recordSample(measured, { altitude: 100 }); recordSample(measured, { altitude: 247 });
  assert.equal(activityAlert(measured, 3000, alerts), 'Ascent 100 m');
  measured.phaseStats.rest.distanceM = 100999;
  assert.equal(activityAlert(measured, 4000, alerts), 'Distance 100.5 km');
});

test('metric messages round kilometres down and stay compact at watch-scale milestones', () => {
  for (const [interval, value, expected] of [[999, 999, '999 m'], [1000, 1000, '1 km'], [1099, 1099, '1 km'], [1150, 1150, '1.1 km'], [100000, 100001, '100 km']]) {
    for (const key of ['distanceM', 'ascentM']) {
      const s = session(); const a = { [key]: interval };
      activityAlert(s, 0, a);
      if (key === 'distanceM') s.phaseStats.rest = { distanceM: value };
      else { startAttempt(s, 1000); recordSample(s, { altitude: 100 }); recordSample(s, { altitude: 100 + value }); }
      const result = activityAlert(s, 2000, a);
      assert.equal(result, `${key === 'distanceM' ? 'Distance' : 'Ascent'} ${expected}`);
      assert.ok(result.length <= 20);
    }
  }
});

test('HR messages show triggering sample rather than threshold or first sample', () => {
  const s = session(); tick(s, 0, 170);
  assert.equal(tick(s, 5000, 171), 'High HR 171 bpm');
  tick(s, 6000, 100); tick(s, 7000, 50);
  assert.equal(tick(s, 12000, 54), 'Low HR 54 bpm');
});


test('activity cues identify each real winning decision once without changing displayed strings', () => {
  for (const [hr, id, expected] of [[50, 'hr-low', 'Low HR 50 bpm'], [170, 'hr-high', 'High HR 170 bpm']]) {
    const s = session(), cues = [], emit = cue => cues.push(cue);
    assert.equal(activityAlert(s, 0, hrLimits, hr, 0, emit), null);
    assert.equal(activityAlert(s, 5000, hrLimits, hr, 5000, emit), expected);
    assert.equal(activityAlert(s, 5001, hrLimits, hr, 5000, emit), null);
    assert.deepEqual(cues, [id]);
  }
  for (const [alerts, id, expected] of [[{ timeMinutes: 1 }, 'time', 'Active 1 min'],
    [{ distanceM: 50 }, 'distance', 'Distance 50 m'], [{ ascentM: 10 }, 'ascent', 'Ascent 10 m']]) {
    const s = session(), cues = [], emit = cue => cues.push(cue);
    activityAlert(s, 0, alerts, undefined, undefined, emit);
    if (alerts.distanceM) {
      recordTrace(s, 0, { point: { lat: 40, lon: 10 } });
      recordTrace(s, 5000, { point: { lat: 40.0005, lon: 10 } });
    }
    if (alerts.ascentM) {
      startAttempt(s, 1000); recordSample(s, { altitude: 100 }); recordSample(s, { altitude: 110 });
    }
    assert.equal(activityAlert(s, 60000, alerts, undefined, undefined, emit), expected);
    assert.equal(activityAlert(s, 60001, alerts, undefined, undefined, emit), null);
    assert.deepEqual(cues, [id]);
  }
});

test('activity cue priority advances suppressed counters and never queues speech or stores callbacks', () => {
  const run = onCue => {
    const s = session(), alerts = { ...hrLimits, timeMinutes: 1, distanceM: 50, ascentM: 10 };
    activityAlert(s, 0, alerts, undefined, undefined, onCue);
    startAttempt(s, 1000); recordSample(s, { altitude: 100 }); recordSample(s, { altitude: 110 });
    activityAlert(s, 55000, alerts, 170, 55000, onCue);
    s.phaseStats.climb.distanceM = 50;
    assert.equal(activityAlert(s, 60000, alerts, 170, 60000, onCue), 'High HR 170 bpm');
    assert.equal(activityAlert(s, 60001, alerts, 170, 60000, onCue), null);
    return s;
  };
  const cues = [], plain = run(), spoken = run(cue => cues.push(cue));
  assert.deepEqual(cues, ['ascent', 'hr-high']); // Ascent crosses at the earlier 55-second tick.
  assert.deepEqual(spoken, plain);
  assert.equal(spoken.activityAlerts.intervals.distanceM.index, 1);
  assert.equal(spoken.activityAlerts.intervals.timeMinutes.index, 1);
});

test('activity null paths never emit and an unavailable callback cannot break an alert', () => {
  const cues = [], emit = cue => cues.push(cue), s = session();
  activityAlert(s, 0, {}, 170, 0, emit);
  activityAlert(s, NaN, hrLimits, 170, 0, emit);
  activityAlert(s, 1000, hrLimits, 170, 1001, emit);
  pauseSession(s, 2000); activityAlert(s, 3000, hrLimits, 170, 3000, emit);
  assert.deepEqual(cues, []);
  const timed = session(); activityAlert(timed, 0, { timeMinutes: 1 });
  assert.equal(activityAlert(timed, 60000, { timeMinutes: 1 }, null, null, () => { throw Error('Audio unavailable'); }), 'Active 1 min');
  assert.equal(activityAlert(timed, 60001, { timeMinutes: 1 }, null, null, emit), null);
  assert.deepEqual(cues, []);
});
