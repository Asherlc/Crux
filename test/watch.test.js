import test from 'node:test';
import assert from 'node:assert/strict';
import { validPlan, planProgress, autoSample, applyPlan } from '../common/watch.js';
import { detect } from '../common/detection.js';
import { createSession, startAttempt, finishAttempt, pauseSession, resumeSession, getTotals } from '../common/session.js';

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

test('auto skips disabled, paused and invalid samples; Outdoor never starts or ends linked pitches', () => {
  const s = createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS', grade: '5.9' });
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
