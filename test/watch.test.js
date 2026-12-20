import test from 'node:test';
import assert from 'node:assert/strict';
import { validPlan, planProgress, autoEnabled, autoSample, applyPlan, movePlan } from '../common/watch.js';
import { detect } from '../common/detection.js';
import { createSession, startAttempt, finishAttempt, pauseSession, resumeSession, getTotals, recordSample, detectedFalls } from '../common/session.js';

const plan = { discipline: 'boulder', system: 'V', grade: 'V2', reps: 2, restSeconds: 10 };

test('workout validation matches mode and progress survives recovery, pause and edits', () => {
  assert.equal(validPlan(plan, 'Boulder'), true);
  assert.equal(validPlan(plan, 'Outdoor'), false);
  assert.equal(validPlan({ ...plan, discipline: 'lead' }, 'Boulder'), false);
  assert.equal(validPlan({ ...plan, grade: '5.9' }, 'Indoor'), false);
  assert.equal(validPlan({ ...plan, reps: 0 }, 'Boulder'), false);
  assert.equal(validPlan({ ...plan, reps: 99, restSeconds: 900 }, 'Boulder'), true);
  assert.equal(validPlan({ ...plan, reps: 100 }, 'Boulder'), false);
  assert.equal(validPlan({ ...plan, restSeconds: 901 }, 'Boulder'), false);
  const s = createSession('Boulder', 0, plan);
  s.plan = plan;
  s.planStartedAt = 0;
  startAttempt(s, 1000, plan);
  finishAttempt(s, 2000);
  pauseSession(s, 5000);
  assert.equal(planProgress(s, 50000).remaining, 7000);
  resumeSession(s, 6000);
  const recovered = JSON.parse(JSON.stringify(s));
  assert.equal(planProgress(recovered, 13000).remaining, 0);
  assert.equal(planProgress(recovered, 13000).done, 1);
  startAttempt(recovered, 14000, plan);
  finishAttempt(recovered, 15000);
  assert.equal(planProgress(recovered, 16000).complete, true);
  assert.equal(recovered.phase, 'rest');
  recovered.attempts.pop();
  assert.equal(planProgress(recovered, 16000).complete, false);
});

test('automatic boulder climb accounts for baseline and begins rest without replacing existing edits', () => {
  const s = createSession('Boulder', 0, plan);
  s.auto = true;
  const state = {};
  [[0, 100], [1000, 100], [2000, 102], [3000, 103], [4000, 104]].forEach(([at, altitude]) => autoSample(s, state, at, altitude, detect));
  assert.equal(s.phase, 'climb');
  assert.equal(s.current.startAltitude, 100);
  autoSample(s, state, 5000, 100, detect);
  autoSample(s, state, 6000, 100, detect);
  assert.equal(s.phase, 'rest');
  const edited = s.attempts[0];
  assert.equal(edited.unreviewed, true);
  assert.equal(edited.style, 'Attempt');
  edited.grade = 'V3';
  [[7000, 100], [8000, 102], [9000, 103], [10000, 104]].forEach(([at, altitude]) => autoSample(s, state, at, altitude, detect));
  assert.equal(s.attempts[0], edited);
  assert.equal(s.attempts[0].grade, 'V3');
  const totals = getTotals(s, 10000);
  assert.equal(totals.climb + totals.rest, totals.totalDuration);
});

test('auto skips disabled, paused and invalid samples; Outdoor opt-out never starts or ends linked pitches', () => {
  const s = createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  s.autoPitchStart = false;
  let calls = 0;
  const emitStart = () => { calls++; return { start: true, base: 100, startedAt: 1000 }; };
  autoSample(s, {}, 2000, 105, emitStart);
  assert.equal(calls, 0);
  s.auto = true;
  autoSample(s, {}, 2000, NaN, emitStart);
  assert.equal(calls, 0);
  autoSample(s, {}, 2000, 105, emitStart);
  assert.equal(s.phase, 'rest');
  startAttempt(s, 3000);
  s.current.linkedPitch = true;
  autoSample(s, {}, 4000, 100, () => ({ finish: true }));
  assert.equal(s.phase, 'climb');
  pauseSession(s, 5000);
  autoSample(s, {}, 6000, 100, emitStart);
  assert.equal(calls, 1);
  resumeSession(s, 7000);
  s.current.linkedPitch = false;
  autoSample(s, {}, 8000, 100, () => ({ finish: true }));
  assert.equal(s.phase, 'rest');
  assert.equal(s.attempts[0].singlePitch, true);
});

const circuit = { rounds: 2, exercises: [
  { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 1, restSeconds: 4, climbSeconds: 2 },
  { discipline: 'boulder', system: 'V', grade: 'V2', offset: 1, reps: 1, restSeconds: 6 }
] };

test('mixed circuits match ordered resolved grades and recover after edits and removal', () => {
  assert.equal(validPlan(circuit, 'Indoor'), true);
  assert.equal(validPlan(circuit, 'Boulder'), false);
  assert.equal(validPlan(circuit, 'Outdoor'), false);
  assert.equal(validPlan({ ...circuit, rounds: 11 }, 'Indoor'), false);
  const s = createSession('Indoor', 0);
  s.plan = circuit;
  s.planStartedAt = 0;
  const original = JSON.stringify(circuit);
  const climb = (at, duration, options) => { startAttempt(s, at, options); finishAttempt(s, at + duration); };
  climb(1000, 3000, { discipline: 'boulder', system: 'V', grade: 'V3' });
  assert.equal(planProgress(s, 4000).done, 0);
  climb(5000, 2000, circuit.exercises[0]);
  applyPlan(s, 7000);
  assert.equal(s.discipline, 'boulder');
  assert.equal(s.grade, 'V3');
  assert.equal(planProgress(s, 8000).remaining, 3000);
  climb(12000, 1000, { discipline: s.discipline, system: s.system, grade: s.grade });
  const p = applyPlan(s, 13000);
  assert.equal(p.round, 2);
  assert.equal(p.step, 1);
  assert.equal(p.done, 2);
  assert.equal(s.discipline, 'lead');
  s.attempts[1].grade = '5.8';
  assert.equal(applyPlan(s, 14000).done, 0);
  s.attempts[1].grade = '5.9';
  s.attempts.pop();
  assert.equal(applyPlan(s, 14000).done, 1);
  assert.equal(s.grade, 'V3');
  const recovered = JSON.parse(JSON.stringify(s));
  assert.equal(applyPlan(recovered, 14000).done, 1);
  assert.equal(JSON.stringify(recovered.plan), original);
});

test('timed repetitions use actual climb duration excluding pauses without forcing a send', () => {
  const s = createSession('Indoor', 0);
  s.plan = circuit;
  s.planStartedAt = 0;
  applyPlan(s, 0);
  startAttempt(s, 1000, { grade: s.grade });
  pauseSession(s, 2000);
  assert.equal(planProgress(s, 9000).climbRemaining, 1000);
  resumeSession(s, 10000);
  finishAttempt(s, 10500);
  assert.equal(planProgress(s, 10500).done, 0);
  assert.equal(s.attempts[0].send, false);
  applyPlan(s, 11000);
  startAttempt(s, 11000, { grade: s.grade });
  finishAttempt(s, 13000);
  assert.equal(applyPlan(s, 13000).done, 1);
});

test('Auto finishes advance mixed targets and complete circuits while keeping tracking active', () => {
  const s = createSession('Indoor', 0);
  s.plan = { ...circuit, exercises: circuit.exercises.map(e => ({ ...e, climbSeconds: 0 })) };
  s.planStartedAt = 0;
  s.auto = true;
  let now = 1000;
  const kinds = [];
  for (let i = 0; i < 4; i++) {
    autoSample(s, {}, now, 100, (_, at, altitude, kind) => { kinds.push(kind); return { start: true, startedAt: at, base: altitude }; });
    now += 1000;
    autoSample(s, {}, now, 100, () => ({ finish: true }));
    now += 1000;
  }
  assert.deepEqual(kinds, ['lead', 'boulder', 'lead', 'boulder']);
  assert.equal(planProgress(s, now).complete, true);
  assert.equal(s.phase, 'rest');
  assert.ok(s.attempts.every(a => a.style === 'Attempt' && a.unreviewed));
});

test('outdoor pitch finish and lead falls can operate independently while legacy auto still works', () => {
  for (const finish of [false, true]) {
    const s = createSession('Outdoor', 0, { discipline: 'rock' });
    s.autoPitchFinish = finish; s.leadFalls = !finish;
    startAttempt(s, 1);
    autoSample(s, {}, 1000, 100, () => ({ fallM: 3, finish: true }));
    assert.equal(s.phase, finish ? 'rest' : 'climb');
    assert.equal((s.current || s.attempts[0]).falls, finish ? 0 : 1);
  }
});

test('auto detector preserves the original ground through pause gaps and detector resets', () => {
  const s = createSession('Boulder', 0); s.auto = true;
  let state = {};
  const motion = { accel: 0.2, gyro: 20 };
  const sample = (at, altitude) => {
    recordSample(s, { altitude });
    return autoSample(s, state, at, altitude, detect, motion);
  };
  sample(0, 100); sample(1000, 100.4);
  assert.equal(sample(2000, 100.9).start, true);
  assert.equal(s.current.startAltitude < 100.1, true);
  pauseSession(s, 3000); resumeSession(s, 10000);
  assert.deepEqual(sample(10000, 100.2), {});
  assert.equal(s.phase, 'climb');
  assert.deepEqual(sample(11000, 100.1), { finish: true });
  assert.equal(s.phase, 'rest');

  const resumed = createSession('Boulder', 0); resumed.auto = true;
  state = {};
  const feed = (at, altitude) => {
    recordSample(resumed, { altitude });
    return autoSample(resumed, state, at, altitude, detect, motion);
  };
  feed(0, 50); feed(1000, 50.4); feed(2000, 50.9); feed(3000, 53);
  state = {}; // Same empty detector state installed by resetDetector().
  assert.deepEqual(feed(4000, 52.8), {});
  assert.equal(resumed.phase, 'climb');
  assert.equal(resumed.current.falls, 0);
});

test('manual start without a measured climb cannot finish, while a reset retains its original ground', () => {
  const s = createSession('Boulder', 0); s.auto = true;
  startAttempt(s, 0, { discipline: 'boulder' });
  let state = {};
  const sample = (at, altitude) => {
    recordSample(s, { altitude });
    return autoSample(s, state, at, altitude, detect);
  };
  sample(0, 10); sample(1000, 10.2);
  assert.deepEqual(sample(2000, 10.1), {});
  assert.equal(s.phase, 'climb');
  assert.equal(s.attempts.length, 0);

  sample(3000, 12);
  state = { lastAt: 3000, lastAltitude: 12, base: 12, phase: 'idle', riseCount: 0, returnCount: 0, fall: null };
  assert.deepEqual(sample(4000, 11.8), {});
  assert.deepEqual(sample(5000, 10.2), {});
  assert.deepEqual(sample(6000, 10.1), { finish: true });
  assert.equal(s.attempts.length, 1);
  assert.equal(s.attempts[0].startAltitude, 10);
});

test('real watch sampling ignores noisy motion and duplicate timestamps during an active climb', () => {
  const idle = createSession('Boulder', 0); idle.auto = true;
  const idleState = {};
  const motion = { accel: 0.3, gyro: 25 };
  for (const [at, altitude] of [[0, 10], [1000, 10.2], [2000, 10.1], [3000, 10.3], [4000, 10.15]]) {
    recordSample(idle, { altitude }); autoSample(idle, idleState, at, altitude, detect, motion);
  }
  assert.equal(idle.phase, 'rest');
  assert.equal(idle.attempts.length, 0);

  const s = createSession('Boulder', 0); s.auto = true;
  const state = {};
  const sample = (at, altitude) => {
    recordSample(s, { altitude });
    return autoSample(s, state, at, altitude, detect, motion);
  };
  sample(0, 0); sample(1000, 0.4);
  assert.equal(sample(2000, 0.9).start, true);
  const activeState = { ...state };
  assert.deepEqual(sample(2000, 0), {});
  assert.deepEqual(state, activeState);
  assert.equal(s.phase, 'climb');
});

test('lead local peaks allow a distinct post-pause fall without counting the stale descent', () => {
  const s = createSession('Indoor', 0, { discipline: 'lead' }); s.auto = true;
  startAttempt(s, 0, { discipline: 'lead' });
  const state = {};
  const sample = (at, altitude) => {
    recordSample(s, { altitude });
    return autoSample(s, state, at, altitude, detect);
  };
  for (const [at, altitude] of [[0, 0], [1000, 1], [2000, 3.2], [3000, 3.5], [4000, 6], [5000, 3], [6000, 4.6]]) sample(at, altitude);
  assert.equal(s.current.falls, 1);
  pauseSession(s, 7000); resumeSession(s, 12000);
  assert.deepEqual(sample(13000, 4.6), {});
  assert.equal(s.current.falls, 1);
  sample(14000, 6); sample(15000, 3); sample(16000, 4.6);
  assert.equal(s.current.falls, 2);
  assert.equal(s.current.maxFallM, 3);
});

test('lead starts a new local peak after a wall pause longer than the fall window', () => {
  const s = createSession('Indoor', 0, { discipline: 'lead' }); s.auto = true;
  startAttempt(s, 0, { discipline: 'lead' });
  const state = {};
  const sample = (at, altitude) => {
    recordSample(s, { altitude });
    return autoSample(s, state, at, altitude, detect);
  };
  [[0, 0], [1000, 1], [2000, 3.2], [3000, 5], [4000, 10]].forEach(([at, altitude]) => sample(at, altitude));
  pauseSession(s, 5000); resumeSession(s, 9000);
  assert.deepEqual(sample(9000, 8), {});
  assert.equal(s.current.falls, 0);
  sample(10000, 8.5); sample(11000, 5.5); sample(12000, 7);
  assert.equal(s.current.falls, 1);
  assert.equal(s.current.maxFallM, 3);
});

test('Outdoor non-lead disciplines auto-finish single pitches without counting lead falls', () => {
  for (const discipline of ['ice', 'mixed', 'alpine', 'aid']) {
    const s = createSession('Outdoor', 0, { discipline });
    s.autoPitchFinish = true; s.leadFalls = true;
    startAttempt(s, 1); recordSample(s, { altitude: 20 });
    let kind;
    autoSample(s, {}, 1000, 20, (_, _now, _altitude, detectedKind) => {
      kind = detectedKind; return { fallM: 3, finish: true };
    });
    assert.equal(kind, 'rope');
    assert.equal(s.phase, 'rest');
    assert.equal(s.attempts[0].falls, 0);
    assert.equal(s.attempts[0].singlePitch, true);
  }
});

test('linked outdoor pitches stay open after a real detector finish event', () => {
  const s = createSession('Outdoor', 0, { discipline: 'rock' }); s.autoPitchFinish = true;
  startAttempt(s, 1); s.current.linkedPitch = true; recordSample(s, { altitude: 10 });
  const state = {};
  autoSample(s, state, 1000, 10, () => ({ finish: true }));
  assert.equal(s.phase, 'climb');
  assert.equal(s.current.linkedPitch, true);
  assert.equal(s.attempts.length, 0);
});

test('any-grade steps accept other scales in discipline, while open steps require one manual entry', () => {
  const s = createSession('Indoor', 0);
  s.plan = { rounds: 1, exercises: [
    { discipline: 'lead', system: 'YDS', grade: '5.9', anyGrade: true, category: 'Warm up', reps: 1, restSeconds: 0 },
    { discipline: 'boulder', system: 'V', grade: 'V2', open: true, category: 'Cool down', restSeconds: 0 }
  ] };
  s.planStartedAt = 0;
  startAttempt(s, 1000, { discipline: 'boulder', system: 'Font', grade: '6A' }); finishAttempt(s, 2000);
  assert.equal(planProgress(s, 2000).done, 0);
  startAttempt(s, 3000, { discipline: 'lead', system: 'French', grade: '6a' }); finishAttempt(s, 4000);
  assert.equal(planProgress(s, 4000).target.category, 'Cool down');
  startAttempt(s, 5000, { discipline: 'boulder', system: 'Font', grade: '6A' });
  s.current.auto = true; finishAttempt(s, 6000);
  assert.equal(planProgress(s, 6000).done, 1);
  startAttempt(s, 7000, { discipline: 'boulder', system: 'Font', grade: '6B' }); finishAttempt(s, 8000);
  assert.equal(planProgress(s, 8000).complete, true);
  assert.equal(s.attempts[3].style, 'Attempt');
});

test('open manual steps do not invoke detector; manual confirmation can count an Auto-origin entry', () => {
  const s = createSession('Boulder', 0);
  s.auto = true; s.planStartedAt = 0;
  s.plan = { exercises: [{ discipline: 'boulder', system: 'V', grade: 'V2', open: true, restSeconds: 0 }] };
  let calls = 0;
  autoSample(s, {}, 1000, 100, () => { calls++; return { start: true }; });
  assert.equal(calls, 0);
  startAttempt(s, 2000, { discipline: 'boulder', system: 'Font', grade: '6B' });
  s.current.auto = true;
  autoSample(s, {}, 3000, 100, () => { calls++; return { finish: true }; });
  assert.equal(calls, 0);
  assert.equal(s.phase, 'climb');
  s.current.manualEnd = true;
  finishAttempt(s, 4000);
  assert.equal(planProgress(s, 4000).complete, true);
});

test('manual plan waits on each completed repetition until next confirmation', () => {
  const s = createSession('Boulder', 0);
  s.plan = plan; s.planStartedAt = 0; s.planManual = true; s.auto = true;
  startAttempt(s, 1000, plan); finishAttempt(s, 2000);
  let progress = planProgress(s, 3000);
  assert.equal(progress.done, 0);
  assert.equal(progress.awaiting, true);
  assert.equal(progress.rep, 0);
  let calls = 0;
  autoSample(s, {}, 3000, 100, () => { calls += 1; return { start: true }; });
  assert.equal(calls, 0);
  assert.equal(s.phase, 'rest');
  assert.equal(movePlan(s, 3000, 'next'), true);
  progress = planProgress(s, 3000);
  assert.equal(progress.done, 1);
  assert.equal(progress.awaiting, false);
  assert.equal(progress.rep, 1);
  assert.equal(progress.remaining, 9000);
  assert.equal(s.attempts.length, 1);
});

test('manual cursor ignores earlier edits, advances/skips and backs from completion', () => {
  const s = createSession('Boulder', 0);
  s.plan = plan; s.planStartedAt = 0; s.planManual = true;
  startAttempt(s, 100, plan); finishAttempt(s, 200);
  assert.equal(planProgress(s, 500).done, 0);
  assert.equal(movePlan(s, 600, 'next'), true);
  assert.deepEqual(s.planCursor, { done: 1, at: 600, attemptCount: 1, lastStartedAt: 100, restSeconds: 10 });
  assert.equal(planProgress(s, 700).complete, false);
  startAttempt(s, 800, plan); finishAttempt(s, 900);
  assert.equal(planProgress(s, 1000).awaiting, true);
  assert.equal(movePlan(s, 1100, 'next'), true);
  assert.equal(planProgress(s, 1101).complete, true);
  assert.equal(movePlan(s, 1200, 'back'), true);
  assert.equal(s.planCursor.done, 1);
  assert.equal(planProgress(s, 1300).complete, false);
  assert.equal(s.attempts.length, 2);
});

test('move undo is bounded, does not alter attempts, and is invalidated by a new attempt', () => {
  const s = createSession('Indoor', 0);
  s.plan = circuit; s.planStartedAt = 0; s.planManual = true;
  assert.equal(movePlan(s, 1000, 'next'), true);
  assert.equal(planProgress(s, 2000).done, 1);
  assert.equal(planProgress(s, 5000).canUndo, true);
  assert.equal(movePlan(s, 7000, 'undo'), false);
  assert.equal(movePlan(s, 5000, 'undo'), true);
  assert.equal(planProgress(s, 5001).done, 0);
  assert.equal(s.attempts.length, 0);
  assert.equal(movePlan(s, 6000, 'next'), true);
  startAttempt(s, 6100, circuit.exercises[0]); finishAttempt(s, 6200);
  assert.equal(planProgress(s, 6300).canUndo, false);
});

test('manual controls work paused in rest, toggling auto consumes pending, and reject invalid phases', () => {
  const s = createSession('Boulder', 0);
  s.plan = plan; s.planStartedAt = 0; s.planManual = true;
  pauseSession(s, 1000);
  assert.equal(movePlan(s, 1500, 'next'), true);
  assert.equal(movePlan(s, 1500, 'toggle'), true);
  assert.equal(s.planManual, false);
  resumeSession(s, 2000);
  assert.equal(movePlan(s, 3000, 'back'), true);
  startAttempt(s, 4000);
  assert.equal(movePlan(s, 4500, 'next'), false);
  assert.equal(movePlan(s, 4500, 'nonsense'), false);
});

test('manual progress anchor survives serialization, timed rest, and a new plan start invalidates old cursor', () => {
  const s = createSession('Indoor', 0);
  s.plan = circuit; s.planStartedAt = 100; s.planManual = true;
  assert.equal(movePlan(s, 1000, 'next'), true);
  const recovered = JSON.parse(JSON.stringify(s));
  assert.equal(planProgress(recovered, 2000).done, 1);
  assert.equal(recovered.planCursor.at, 1000);
  recovered.planStartedAt = 3000;
  assert.equal(planProgress(recovered, 4000).done, 0);
  assert.equal(planProgress(recovered, 7000).canUndo, false);
});

test('confirming a manual rep preserves its completed target rest through paused time', () => {
  const s = createSession('Boulder', 0);
  s.planStartedAt = 0; s.planManual = true;
  s.plan = { exercises: [
    { discipline: 'boulder', system: 'V', grade: 'V2', reps: 1, restSeconds: 60 },
    { discipline: 'boulder', system: 'V', grade: 'V3', reps: 1, restSeconds: 0 },
  ] };
  startAttempt(s, 1000, { discipline: 'boulder', system: 'V', grade: 'V2' });
  finishAttempt(s, 2000);
  assert.equal(planProgress(s, 12000).remaining, 50000);
  assert.equal(planProgress(s, 12000).awaiting, true);
  assert.equal(movePlan(s, 12000, 'next'), true);
  assert.equal(planProgress(s, 12000).remaining, 50000);
  pauseSession(s, 15000);
  assert.equal(planProgress(s, 50000).remaining, 47000);
  resumeSession(s, 60000);
  assert.equal(planProgress(s, 77000).remaining, 30000);
});

test('confirming during a rest pause does not restart the completed repetition countdown', () => {
  const s = createSession('Boulder', 0); s.planStartedAt = 0; s.planManual = true;
  s.plan = { ...plan, restSeconds: 60 };
  startAttempt(s, 1000, plan); finishAttempt(s, 2000); pauseSession(s, 12000);
  assert.equal(planProgress(s, 30000).remaining, 50000);
  assert.equal(movePlan(s, 30000, 'next'), true);
  assert.equal(planProgress(s, 30000).remaining, 50000);
  resumeSession(s, 50000);
  assert.equal(planProgress(s, 60000).remaining, 40000);
});

test('enabling manual mode anchors prior auto reps and leaves them confirmed', () => {
  const s = createSession('Boulder', 0);
  s.plan = plan; s.planStartedAt = 0;
  startAttempt(s, 1000, plan); finishAttempt(s, 2000);
  assert.equal(planProgress(s, 3000).done, 1);
  assert.equal(movePlan(s, 3000, 'toggle'), true);
  assert.equal(planProgress(s, 3000).done, 1);
  assert.equal(planProgress(s, 3000).awaiting, false);
  startAttempt(s, 4000, plan); finishAttempt(s, 5000);
  assert.equal(planProgress(s, 6000).awaiting, true);
});

test('manual toggle cycles preserve the matched target rest countdown', () => {
  const s = createSession('Boulder', 0);
  s.planStartedAt = 0; s.planManual = true;
  s.plan = { exercises: [
    { discipline: 'boulder', system: 'V', grade: 'V2', reps: 1, restSeconds: 60 },
    { discipline: 'boulder', system: 'V', grade: 'V3', reps: 1, restSeconds: 0 },
  ] };
  startAttempt(s, 1000, { discipline: 'boulder', system: 'V', grade: 'V2' });
  finishAttempt(s, 2000);
  assert.equal(movePlan(s, 12000, 'next'), true);
  assert.equal(planProgress(s, 12000).remaining, 50000);
  assert.equal(movePlan(s, 13000, 'toggle'), true);
  assert.equal(planProgress(s, 13000).remaining, 49000);
  assert.equal(movePlan(s, 14000, 'toggle'), true);
  assert.equal(planProgress(s, 14000).remaining, 48000);
  assert.equal(planProgress(s, 14000).done, 1);
});

test('manual cursor skips an already-counted zero-duration attempt at its timestamp', () => {
  const s = createSession('Boulder', 0);
  s.plan = { ...plan, reps: 2 }; s.planStartedAt = 0; s.planManual = true;
  startAttempt(s, 1000, plan); finishAttempt(s, 1000);
  assert.equal(planProgress(s, 1000).awaiting, true);
  assert.equal(movePlan(s, 1000, 'next'), true);
  assert.equal(planProgress(s, 1000).done, 1);
  assert.equal(planProgress(s, 1000).awaiting, false);
  startAttempt(s, 1000, plan); finishAttempt(s, 1000);
  assert.equal(planProgress(s, 1000).done, 1);
  assert.equal(planProgress(s, 1000).awaiting, true);
});


test('real altitude detector advances repeated Indoor and Boulder plan reps in V and Font without duplicate rest attempts or HR', () => {
  for (const mode of ['Indoor', 'Boulder']) for (const system of ['V', 'Font']) {
    const grade = system === 'V' ? 'V2' : '6A';
    const nextGrade = system === 'V' ? 'V3' : '6B';
    const s = createSession(mode, 0, { discipline: 'boulder', system, grade });
    s.auto = true; s.planStartedAt = 0;
    s.plan = { rounds: 2, exercises: [
      { discipline: 'boulder', system, grade, reps: 2, restSeconds: 10 },
      { discipline: 'boulder', system, grade: nextGrade, reps: 2, restSeconds: 10 }
    ] };
    const state = {};
    let now = 0;
    const sample = altitude => { recordSample(s, { altitude }); autoSample(s, state, now, altitude, detect); now += 1000; };
    for (let rep = 0; rep < 8; rep++) {
      for (const altitude of [100, 100, 102, 103, 104, 100, 100]) sample(altitude);
      assert.equal(s.phase, 'rest'); assert.equal(s.current, null);
      assert.equal(s.attempts.length, rep + 1);
      assert.equal(planProgress(s, now).done, rep + 1);
      assert.equal(s.attempts[rep].grade, rep % 4 < 2 ? grade : nextGrade);
      for (let i = 0; i < 12; i++) sample(100);
      assert.equal(s.attempts.length, rep + 1);
    }
    assert.equal(planProgress(s, now).complete, true);
    assert.equal(s.hrCount, 0); assert.equal(s.hrMax, null);
    for (const a of s.attempts) { assert.equal(a.avgHeartRate, null); assert.equal(a.maxHeartRate, null); }
  }
});

test('real detector respects manual confirmation, open steps and disabled Auto without inventing reps', () => {
  for (const mode of ['Indoor', 'Boulder']) for (const system of ['V', 'Font']) {
    const target = { discipline: 'boulder', system, grade: system === 'V' ? 'V2' : '6A', reps: 2, restSeconds: 0 };
    for (const option of ['manual', 'open', 'disabled']) {
      const s = createSession(mode, 0, target); s.auto = option !== 'disabled';
      s.planStartedAt = 0; s.planManual = option === 'manual';
      s.plan = { exercises: [{ ...target, ...(option === 'open' ? { open: true } : {}) }] };
      const state = {}; let now = 0;
      const cycle = () => {
        for (const altitude of [100, 100, 102, 103, 104, 100, 100]) {
          recordSample(s, { altitude }); autoSample(s, state, now, altitude, detect); now += 1000;
        }
      };
      cycle(); cycle();
      assert.equal(s.attempts.length, option === 'manual' ? 1 : 0);
      assert.equal(s.current, null);
      if (option === 'manual') {
        assert.equal(planProgress(s, now).awaiting, true);
        assert.equal(movePlan(s, now, 'next'), true);
        assert.equal(s.attempts.length, 1);
        cycle(); assert.equal(s.attempts.length, 2);
        assert.equal(planProgress(s, now).awaiting, true);
      }
      assert.equal(s.hrCount, 0);
    }
  }
});

function guideSession(count = 2) {
  const s = createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS', grade: '5.9' });
  s.autoPitchFinish = true; s.leadFalls = true;
  const route = { name: 'Granite ridge', point: { lat: 40, lon: -120 },
    pitches: Array.from({ length: count }, () => ({ discipline: 'rock', system: 'YDS', grade: '5.9' })) };
  s.selectedRoute = { route, routeIndex: 1 };
  startAttempt(s, 1); Object.assign(s.current, { routeIndex: 1, routeName: route.name });
  return s;
}

test('verified multi-pitch first pitch stays open on real return-to-ground finish, with manual completion and falls intact', () => {
  const s = guideSession(); const current = s.current;
  current.startAltitude = 100; current.highestAltitude = 110;
  const state = {};
  for (const [at, altitude] of [[1000, 110], [2000, 100], [3000, 100]]) {
    recordSample(s, { altitude }); autoSample(s, state, at, altitude, detect);
  }
  assert.equal(s.current, current); assert.equal(s.attempts.length, 0);
  autoSample(s, state, 4000, 105, () => ({ finish: true, fallM: 3 }));
  assert.equal(s.current, current); assert.equal(current.falls, 1);
  finishAttempt(s, 5000, { style: 'Redpoint' });
  assert.equal(s.attempts.length, 1); assert.equal(s.attempts[0].style, 'Redpoint');
  assert.equal(s.attempts[0].unreviewed, undefined);
});

test('single, unknown, mismatched and switched guides retain single-pitch Auto finish behavior', () => {
  for (const condition of ['single', 'missing', 'name', 'index', 'invalid', 'switched']) {
    const s = guideSession(condition === 'single' ? 1 : 2);
    if (condition === 'missing') delete s.selectedRoute;
    if (condition === 'name') s.current.routeName = 'Other ridge';
    if (condition === 'index') s.current.routeIndex = 2;
    if (condition === 'invalid') s.selectedRoute.route.pitches[1].grade = 'invalid';
    if (condition === 'switched') {
      const original = s.selectedRoute;
      s.selectedRoute = { route: { ...original.route, name: 'Other ridge' }, routeIndex: 2 };
      autoSample(s, {}, 1000, 100, () => ({ finish: true }));
      assert.equal(s.attempts.length, 1);
      s.selectedRoute = original;
      startAttempt(s, 2000); Object.assign(s.current, { routeIndex: 1, routeName: original.route.name });
      autoSample(s, {}, 3000, 100, () => ({ finish: true }));
      assert.equal(s.phase, 'climb');
      continue;
    }
    autoSample(s, {}, 1000, 100, () => ({ finish: true }));
    assert.equal(s.phase, 'rest'); assert.equal(s.attempts.length, 1);
    assert.equal(s.attempts[0].singlePitch, true);
  }
});


test('Indoor lead fall opt-in is independent of Auto and never enables detector transitions alone', () => {
  for (const auto of [false, true]) for (const leadFalls of [undefined, false, true]) {
    const s = createSession('Indoor', 0, { discipline: 'lead' }); s.auto = auto;
    if (leadFalls !== undefined) s.leadFalls = leadFalls;
    let calls = 0;
    const event = () => { calls++; return { start: true, startedAt: 1000, base: 100, fallM: 3, finish: true }; };
    if (!auto) { autoSample(s, {}, 1000, 100, event); assert.equal(calls, 0); assert.equal(s.current, null); }
    startAttempt(s, 1000);
    assert.equal(autoEnabled(s), auto || leadFalls === true);
    autoSample(s, {}, 2000, 100, event);
    const attempt = s.current || s.attempts[0];
    assert.equal(attempt.falls, (leadFalls === undefined ? auto : leadFalls) ? 1 : 0);
    assert.equal(s.phase, auto ? 'rest' : 'climb');
    if (!auto) finishAttempt(s, 3000);
    assert.equal(detectedFalls(s, attempt).length, attempt.falls);
    if (attempt.falls) assert.deepEqual(detectedFalls(s, attempt), [{ at: 2000, metres: 3 }]);
  }
});

test('real lead detector records confirmation time in manual fall-only mode without auto finishing', () => {
  for (const auto of [false, true]) {
    const s = createSession('Indoor', 0, { discipline: 'lead' }); s.auto = auto; s.leadFalls = true;
    startAttempt(s, 0); let state = {};
    const feed = (at, altitude) => { recordSample(s, { altitude }); return autoSample(s, state, at, altitude, detect); };
    for (const [at, height] of [[0, 100], [1000, 104], [2000, 108], [3000, 112], [4000, 108], [5000, 110]]) feed(at, height);
    assert.deepEqual(s.current.fallEvents, [[5000, 4]]);
    pauseSession(s, 6000); assert.deepEqual(feed(7000, 100), {});
    resumeSession(s, 10000); state = {};
    feed(10000, 110); feed(11000, 114); feed(12000, 110); feed(13000, 112);
    assert.deepEqual(s.current.fallEvents, [[5000, 4], [13000, 4]]);
    feed(14000, 100); feed(15000, 100);
    assert.equal(s.phase, auto ? 'rest' : 'climb');
    if (!auto) finishAttempt(s, 16000);
    assert.deepEqual(detectedFalls(s, s.attempts[0]), [{ at: 5000, metres: 4 }, { at: 13000, metres: 4 }]);
  }
});

test('fall-only opt-in does not enable other disciplines and respects open or awaiting plan gates', () => {
  for (const [mode, discipline] of [['Indoor', 'top-rope'], ['Indoor', 'boulder'], ['Boulder', 'boulder'], ['Outdoor', 'ice']]) {
    const s = createSession(mode, 0, { discipline }); s.auto = false; s.leadFalls = true;
    startAttempt(s, 1000);
    autoSample(s, {}, 2000, 100, () => ({ fallM: 3 }));
    assert.equal(s.current.falls, 0); assert.equal(s.current.fallEvents, undefined);
  }
  for (const open of [false, true]) {
    const target = { discipline: 'lead', system: 'YDS', grade: '5.9', restSeconds: 0, ...(open ? { open: true } : { reps: 1 }) };
    const s = createSession('Indoor', 0, target); s.leadFalls = true;
    s.plan = { exercises: [target] }; s.planManual = !open; s.planStartedAt = 0;
    if (!open) { startAttempt(s, 1000, target); finishAttempt(s, 2000); }
    startAttempt(s, 3000, target);
    let calls = 0;
    autoSample(s, {}, 4000, 100, () => { calls++; return { fallM: 3, finish: true }; });
    assert.equal(calls, 0); assert.equal(s.phase, 'climb'); assert.equal(s.current.falls, 0);
  }
});
