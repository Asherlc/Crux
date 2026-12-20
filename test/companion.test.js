import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { saveMemo, readMemo, clearMemo, memoKey } from '../common/companion.js';
import { setActivity, deleteActivity, readDeleted, restoreActivity, eraseActivity, hasRecorded, historyKey, setSessionNotes } from '../common/companion.js';
import { attemptKey, editAttempt, editPin, resetAttempt, setFavoritePin, getTotals, cropEntry } from '../common/companion.js';
import { reschedulePlan, readCalendar, schedulePlan, clearScheduledPlan, readSchedule, calendarKey } from '../common/companion.js';
import { readActive, startProgram, leaveProgram, saveProgram, readPrograms, activeProgramKey, programsKey } from '../common/programs.js';
import { shiftDay } from '../common/program.js';
import { routeCatalog } from '../common/outdoor.js';
import { zoneLoad, loadDays, trainingSources } from '../common/load.js';
import { gradeBreakdown } from '../common/breakdown.js';
import { createSession, startAttempt, finishAttempt, finishSession, setPhase, recordSample, recordTrace } from '../common/session.js';
import { cropSession, cropBounds } from '../common/crop.js';
import { saveClimb, readHistory, nameRoute, setEffort, useWatchEffort, sessionLoad, routeHardest, aggregate, zoneDistribution, validatePlan, readPlan, planKey, historyLimit } from '../common/companion.js';

function storage() {
  const data = new Map();
  return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}

test('memo slot accepts strict canonical Base64 and enforces exact audio byte limit', () => {
  const store = storage();
  for (const opus of ['TQ==', 'TWE=', 'TWFu', '+/8=']) {
    assert.deepEqual(saveMemo(store, { startedAt: 0, pin: 0, opus }), { saved: true });
    assert.deepEqual(readMemo(store), { startedAt: 0, pin: 0, opus });
  }
  const maximum = Buffer.alloc(131072).toString('base64');
  saveMemo(store, { startedAt: Number.MAX_SAFE_INTEGER, pin: 12, opus: maximum });
  const original = store.getItem(memoKey);
  for (const opus of ['', 'TQ', 'TQ=', 'TR==', 'TWF=', 'TW=F', '====', 'A===', 'TQ==\n', 'T WFu', '-_8=', 'éAAA', Buffer.alloc(131073).toString('base64')]) {
    assert.throws(() => saveMemo(store, { startedAt: 0, pin: 0, opus }));
    assert.equal(store.getItem(memoKey), original);
  }
  for (const changes of [{ startedAt: -1 }, { startedAt: 0.5 }, { startedAt: '1' }, { startedAt: Number.MAX_SAFE_INTEGER + 1 }, { pin: -1 }, { pin: 13 }, { pin: 1.5 }, { pin: '1' }, { opus: null }]) assert.throws(() => saveMemo(store, { startedAt: 0, pin: 0, opus: 'TQ==', ...changes }));
});

test('explicit memo transfer replaces only its slot, survives history writes and is removable', () => {
  const store = storage();
  saveMemo(store, { startedAt: 0, pin: 2, opus: 'TQ==' });
  assert.equal(store.getItem('crux.history'), undefined);
  for (let i = 1; i <= historyLimit; i++) saveClimb(store, session(i));
  assert.equal(readMemo(store).pin, 2);
  saveMemo(store, { startedAt: 5, pin: 0, opus: 'TWFu', extra: 'omitted' });
  assert.deepEqual(readMemo(store), { startedAt: 5, pin: 0, opus: 'TWFu' });
  assert.equal(JSON.stringify(readHistory(store)).includes('opus'), false);
  clearMemo(store);
  assert.equal(store.getItem(memoKey), undefined);
  assert.equal(readMemo(store), null);
  clearMemo(store);
  store.setItem(memoKey, '{bad');
  assert.throws(() => readMemo(store));
  clearMemo(store);
});

test('climbMemo side request replies success only after persistence, without history or network', () => {
  let side;
  const code = readFileSync(new URL('../app-side/index.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '');
  new Function('AppSideService', 'BaseSideService', 'saveMemo', code)(value => { side = value; }, value => value, saveMemo);
  side.settings = storage();
  const call = req => {
    const responses = [];
    side.onRequest(req, (error, data) => responses.push({ error, data }));
    assert.equal(responses.length, 1);
    return responses[0];
  };
  assert.deepEqual(call({ method: 'climbMemo', startedAt: 0, pin: 12, opus: 'TQ==' }), { error: null, data: { saved: true } });
  assert.ok(call({ method: 'climbMemo', startedAt: 0, pin: 13, opus: 'TQ==' }).error);
  side.settings = { setItem() { throw Error('Storage full'); } };
  assert.match(call({ method: 'climbMemo', startedAt: 0, pin: 0, opus: 'TQ==' }).error.message, /Storage full/);
});

test('phone overrides preserve watch source, annotations and effective summary/catalog/export on resync', () => {
  const store = storage();
  const climb = session(1000, 'Outdoor', '5.9', 'Attempt');
  climb.attempts[0].point = { lat: 37, lon: -122 };
  saveClimb(store, climb);
  nameRoute(store, 1000, 1, { name: 'Corner', notes: 'Feet' });
  setEffort(store, 1000, 7);
  const key = attemptKey(climb, 0);
  editAttempt(store, 1000, key, { grade: '5.10a', style: 'Flash', falls: 2, maxFallM: 3.5, pitchCount: 3 });
  saveClimb(store, climb);
  const entry = readHistory(store)[0];
  const original = JSON.parse(store.getItem('crux.history'))[0].session;
  assert.equal(original.attempts[0].grade, '5.9');
  assert.equal(original.attempts[0].style, 'Attempt');
  assert.equal(entry.session.attempts[0].grade, '5.10a');
  assert.equal(entry.effort, 7);
  assert.equal(entry.routes[1].notes, 'Feet');
  const totals = getTotals(entry.session, entry.session.finishedAt);
  assert.equal(totals.sends, 1); assert.equal(totals.pitches, 3); assert.equal(totals.falls, 2);
  assert.equal(aggregate([entry]).hardest.YDS, '5.10a');
  assert.deepEqual(routeCatalog([entry]), [], 'manual linked counts have no individual guide grades');
  editAttempt(store, 1000, key, { pitchCount: 1 });
  assert.equal(routeCatalog(readHistory(store))[0].pitches[0].grade, '5.10a');
  assert.equal(getTotals(readHistory(store)[0].session, climb.finishedAt).pitches, 1);
  assert.equal(JSON.parse(JSON.stringify(entry.session)).attempts[0].maxFallM, 3.5);
  resetAttempt(store, 1000, key);
  assert.equal(readHistory(store)[0].session.attempts[0].style, 'Attempt');
  assert.equal(getTotals(readHistory(store)[0].session, climb.finishedAt).sends, 0);
});

test('overrides never move when attempts are removed or reordered and duplicate identities are safe', () => {
  const store = storage();
  const climb = session(1000);
  const a = climb.attempts[0];
  const b = { ...a, startedAt: a.startedAt + 10, finishedAt: a.finishedAt + 10, routeIndex: 2 };
  climb.attempts.push(b);
  saveClimb(store, climb);
  const key = attemptKey(climb, 1);
  editAttempt(store, 1000, key, { grade: '5.11a' });
  climb.attempts.reverse(); saveClimb(store, climb);
  assert.equal(readHistory(store)[0].session.attempts[0].grade, '5.11a');
  climb.attempts = [a]; saveClimb(store, climb);
  assert.deepEqual(readHistory(store)[0].edits, {});
  assert.equal(readHistory(store)[0].session.attempts[0].grade, a.grade);
  climb.attempts = [a, { ...a, finishedAt: a.finishedAt + 1 }];
  assert.notEqual(attemptKey(climb, 0), attemptKey(climb, 1));
  climb.attempts = [a, { ...a }]; saveClimb(store, climb);
  assert.equal(attemptKey(climb, 0), null);
  assert.throws(() => editAttempt(store, 1000, null, { grade: '5.10a' }), /ambiguous/);
});

test('phone edit validation rejects invalid scales/styles/values and drops incompatible resync edits', () => {
  const store = storage();
  const climb = session(1000);
  saveClimb(store, climb);
  const key = attemptKey(climb, 0);
  for (const changes of [{ grade: 'V2' }, { style: 'fake' }, { falls: -1 }, { falls: 1.5 }, { maxFallM: -1 }, { pitchCount: 2 }, { startedAt: 4 }]) assert.throws(() => editAttempt(store, 1000, key, changes));
  editAttempt(store, 1000, key, { grade: '5.10a' });
  climb.attempts[0].system = 'French'; climb.attempts[0].grade = '6a';
  saveClimb(store, climb);
  assert.deepEqual(readHistory(store)[0].edits, {});
  assert.equal(readHistory(store)[0].session.attempts[0].grade, '6a');
});

test('every history mutation stores one original trace and small edits only', () => {
  const store = storage();
  const climb = session(1000, 'Outdoor');
  climb.trace = [[0, 100, 12, 37, -122], [1, 110, 14, 37.1, -122.1]];
  const key = attemptKey(climb, 0);
  const verify = () => {
    const raw = store.getItem('crux.history');
    assert.equal((raw.match(/"trace":/g) || []).length, 1);
    assert.equal(raw.includes('watchSession'), false);
    const original = JSON.parse(raw)[0].session;
    assert.deepEqual(original, climb);
  };
  saveClimb(store, climb); verify();
  editAttempt(store, 1000, key, { grade: '5.10a', style: 'Flash' }); verify();
  nameRoute(store, 1000, 1, { name: 'Corner' }); verify();
  nameRoute(store, 1000, 1, { notes: 'High feet' }); verify();
  setEffort(store, 1000, 5); verify();
  setSessionNotes(store, 1000, 'Phone-only details'); verify();
  setEffort(store, 1000, ''); verify();
  assert.equal(readHistory(store)[0].session.attempts[0].grade, '5.10a');
  saveClimb(store, climb); verify();
  resetAttempt(store, 1000, key); verify();
  assert.equal(readHistory(store)[0].session.attempts[0].grade, climb.attempts[0].grade);
});

test('session notes are independent phone metadata, survive edits/resync and clear explicitly', () => {
  const store = storage();
  const climb = session(1000);
  saveClimb(store, climb);
  setEffort(store, 1000, 8);
  nameRoute(store, 1000, 1, { name: 'Corner', notes: 'Route notes' });
  setSessionNotes(store, 1000, 'Whole session notes');
  editAttempt(store, 1000, attemptKey(climb, 0), { style: 'Repeat' });
  saveClimb(store, climb);
  const entry = readHistory(store)[0];
  assert.equal(entry.notes, 'Whole session notes');
  assert.equal(entry.effort, 8);
  assert.equal(entry.routes[1].notes, 'Route notes');
  assert.equal(entry.session.notes, undefined);
  assert.equal(JSON.parse(store.getItem('crux.history'))[0].session.notes, undefined);
  assert.throws(() => setSessionNotes(store, 1000, null));
  setSessionNotes(store, 1000, '');
  saveClimb(store, climb);
  assert.equal(readHistory(store)[0].notes, undefined);
  assert.equal(readHistory(store)[0].effort, 8);
});
function session(startedAt, mode = 'Indoor', grade = '5.9', style = 'Flash') {
  const value = createSession(mode, startedAt, { system: 'YDS' });
  startAttempt(value, startedAt + 100);
  value.current.grade = grade;
  finishAttempt(value, startedAt + 1000, { style });
  return finishSession(value, startedAt + 2000);
}

test('retry and watch edit replace by timestamp and preserve latest phone annotations', () => {
  const store = storage();
  const climb = session(1000);
  assert.deepEqual(saveClimb(store, climb), { ok: true });
  nameRoute(store, 1000, 1, { name: 'Corner', notes: 'Small feet' });
  nameRoute(store, 1000, 1, { name: 'Great corner' });
  saveClimb(store, climb);
  climb.attempts[0].grade = '5.10a';
  climb.attempts[0].style = 'Attempt';
  climb.attempts[0].falls = 2;
  saveClimb(store, climb);
  const history = readHistory(store);
  assert.equal(history.length, 1);
  assert.equal(history[0].session.attempts[0].falls, 2);
  assert.equal(history[0].session.attempts[0].grade, '5.10a');
  assert.deepEqual(history[0].routes[1], { name: 'Great corner', notes: 'Small feet' });
});

test('storage failures and sessions outside retention cannot acknowledge a successful save', () => {
  assert.throws(() => saveClimb({ getItem: () => null, setItem: () => { throw Error('full'); } }, session(1)), /full/);
  const store = storage();
  for (let i = 1; i <= historyLimit; i++) saveClimb(store, session(i));
  assert.equal(readHistory(store).length, historyLimit);
  const before = store.getItem(historyKey);
  assert.throws(() => saveClimb(store, session(historyLimit + 1)), /retention/);
  assert.equal(store.getItem(historyKey), before);
  assert.equal(readHistory(store)[0].session.startedAt, historyLimit);
  assert.throws(() => saveClimb(store, { startedAt: 1 }), /finished/);
});

test('new watch syncs at capacity are rejected before any write and in-place updates still succeed', () => {
  const store = storage();
  for (let i = 1; i <= historyLimit; i++) saveClimb(store, session(i), CLOCK);
  let writes = 0;
  const checked = { ...store, setItem(key, value) { writes++; store.setItem(key, value); } };
  const before = store.getItem(historyKey);
  assert.throws(() => saveClimb(checked, session(historyLimit + 1), CLOCK), /retention/);
  assert.equal(writes, 0, 'rejected before any write');
  assert.equal(store.getItem(historyKey), before);
  assert.equal(readHistory(store, CLOCK).length, historyLimit);
  assert.equal(readHistory(store, CLOCK).some(entry => entry.session.startedAt === historyLimit + 1), false);
  // Updating an existing entry at capacity stays in place and keeps phone overrides.
  const climb = session(historyLimit);
  nameRoute(store, historyLimit, 1, { name: 'Corner' }, CLOCK);
  climb.attempts[0].grade = '5.10a';
  writes = 0;
  assert.deepEqual(saveClimb(checked, climb, CLOCK), { ok: true });
  assert.equal(writes, 1);
  const entry = readHistory(store, CLOCK).find(value => value.session.startedAt === historyLimit);
  assert.equal(entry.routes[1].name, 'Corner');
  assert.equal(entry.session.attempts[0].grade, '5.10a');
  assert.equal(readHistory(store, CLOCK).length, historyLimit);
});

test('saveClimb verifies exact history readback and never claims rollback on failed writes', () => {
  for (const failure of ['silent', 'truncate', 'truncateThrow', 'throw', 'read', 'changed']) {
    const store = storage(); saveClimb(store, session(1), CLOCK);
    const before = store.getItem(historyKey);
    let writes = 0;
    const checked = { ...store, getItem(key) {
      if (writes && failure === 'read') throw Error('Read unavailable');
      return store.getItem(key);
    }, setItem(key, value) {
      writes++;
      if (failure === 'throw') throw Error('Full');
      if (failure === 'silent') return;
      const truncate = writes === 1 && failure.startsWith('truncate');
      store.setItem(key, truncate ? value.slice(0, -4) : value);
      if (truncate && failure === 'truncateThrow') throw Error('Full');
      if (failure === 'changed') {
        const update = JSON.parse(store.getItem(key));
        update[0].notes = 'Concurrent note';
        store.setItem(key, JSON.stringify(update));
      }
    } };
    assert.throws(() => saveClimb(checked, session(2), CLOCK), failure === 'throw' ? /Full/ : /could not be verified|verification failed|History changed/);
    assert.equal(writes, failure.startsWith('truncate') ? 2 : 1);
    if (!['changed', 'read'].includes(failure)) assert.equal(store.getItem(historyKey), before);
    else assert.notEqual(store.getItem(historyKey), before);
    if (failure === 'read' || failure === 'changed') assert.equal(readHistory(store, CLOCK)[0].session.startedAt, 2);
  }
  const store = storage(); saveClimb(store, session(1), CLOCK);
  assert.throws(() => saveClimb({ ...store, setItem() {} }, session(2), CLOCK), /verification failed/);
  assert.equal(readHistory(store, CLOCK).length, 1);
});

test('aggregate excludes missing and unknown legacy styles from sends and hardest grades', () => {
  const now = new Date(2026, 11, 18, 23, 45).getTime();
  const start = new Date(2026, 11, 18, 12).getTime();
  const values = ['Onsight', 'Flash', 'Redpoint', 'Repeat', 'Attempt', undefined, 'Legacy send'].map((style, index) => {
    const value = session(start + index * 3000, 'Indoor', index >= 4 ? '5.15d' : '5.10a');
    if (style === undefined) delete value.attempts[0].style;
    else value.attempts[0].style = style;
    return value;
  });
  const history = values.map(value => ({ session: value }));
  const stats = aggregate(history, 'week', 'Indoor', now);
  const breakdown = gradeBreakdown(values.flatMap(value => value.attempts));
  assert.equal(stats.entries.length, 7);
  assert.equal(stats.attempts, 7);
  assert.equal(stats.indoorAttempts, 7);
  assert.equal(stats.sends, 4);
  assert.equal(stats.sends, breakdown.reduce((sum, row) => sum + row.sends, 0));
  assert.equal(stats.hardest.YDS, '5.10a');
  assert.equal(stats.grades['YDS 5.15d'], 3);
  assert.equal(stats.trend['2026-12-18'].attempts, 7);
  assert.equal(stats.trend['2026-12-18'].sends, 4);
  assert.equal(breakdown.find(row => row.grade === '5.15d').sends, 0);
});

test('calendar and mode filters, distributions and hardest sent respect watch styles', () => {
  const now = new Date(2026, 11, 18, 23, 45).getTime();
  const today = session(new Date(2026, 11, 18, 22).getTime(), 'Indoor', '5.10a');
  const attempt = session(new Date(2026, 11, 17).getTime(), 'Indoor', '5.15d', 'Attempt');
  const old = session(new Date(2025, 10, 1).getTime());
  const other = session(new Date(2026, 11, 15).getTime(), 'Outdoor');
  const history = [today, attempt, old, other].map(value => ({ session: value, routes: {} }));
  const stats = aggregate(history, 'week', 'Indoor', now);
  assert.equal(stats.entries.length, 2);
  assert.equal(stats.sends, 1);
  assert.equal(stats.hardest.YDS, '5.10a');
  assert.equal(stats.styles.Attempt, 1);
  assert.equal(stats.grades['YDS 5.15d'], 1);
  assert.equal(stats.indoorAttempts, 2);
  assert.equal(stats.outdoorPitches, 0);
  assert.equal(stats.climbMs, 1800);
  assert.equal(stats.trend['2026-12-18'].attempts, 1);
  assert.equal(aggregate(history, 'month', 'all', now).entries.length, 3);
  assert.equal(aggregate(history, 'year', 'all', now).entries.length, 3);
  assert.equal(aggregate(history, 'all', 'all', now).entries.length, 4);
  other.attempts[0].pitchCount = 3;
  other.attempts[0].ascentM = 80;
  const combined = aggregate(history, 'month', 'all', now);
  assert.equal(combined.indoorAttempts, 2);
  assert.equal(combined.outdoorPitches, 3);
  assert.equal(combined.climbMs, 2700);
  assert.equal(combined.ascentM, 80);
  assert.equal(combined.trend['2026-12-15'].outdoorPitches, 3);
});

test('plan validates disciplines, scales, grades and integer bounds', () => {
  const plan = { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 1, restSeconds: 0 };
  assert.deepEqual(validatePlan(plan), plan);
  assert.doesNotThrow(() => validatePlan({ ...plan, reps: 99, restSeconds: 900 }));
  for (const changes of [{ discipline: 'ice' }, { system: 'V' }, { grade: 'fake' }, { reps: 0 }, { reps: 100 }, { reps: 1.5 }, { restSeconds: -1 }, { restSeconds: 901 }, { restSeconds: 0.5 }]) assert.throws(() => validatePlan({ ...plan, ...changes }));
  assert.doesNotThrow(() => validatePlan({ ...plan, discipline: 'boulder', system: 'Font', grade: '6A' }));
  const store = storage();
  assert.equal(readPlan(store), null);
  store.setItem(planKey, JSON.stringify(plan));
  assert.deepEqual(readPlan(store), plan);
  store.setItem(planKey, 'null');
  assert.equal(readPlan(store), null);
});

test('effort is bounded, clearable, independent of annotations and preserved through resync', () => {
  const store = storage();
  const climb = session(1000);
  saveClimb(store, climb);
  setEffort(store, 1000, '7.5');
  nameRoute(store, 1000, 1, { name: 'Corner' });
  nameRoute(store, 1000, 1, { notes: 'Feet first' });
  climb.attempts[0].grade = '5.10b';
  saveClimb(store, climb);
  let entry = readHistory(store)[0];
  assert.equal(entry.effort, 7.5);
  assert.deepEqual(entry.routes[1], { name: 'Corner', notes: 'Feet first' });
  for (const value of [-1, 11, Infinity, NaN, 'invalid']) assert.throws(() => setEffort(store, 1000, value), /between 0 and 10/);
  assert.equal(readHistory(store)[0].effort, 7.5);
  for (const value of [0, 10]) {
    setEffort(store, 1000, value);
    assert.equal(readHistory(store)[0].effort, value);
  }
  for (const value of ['', '  ', null]) {
    setEffort(store, 1000, 6);
    setEffort(store, 1000, value);
    entry = readHistory(store)[0];
    assert.equal(entry.effort, undefined);
    assert.equal(sessionLoad(entry), null);
    assert.deepEqual(entry.routes[1], { name: 'Corner', notes: 'Feet first' });
  }
  saveClimb(store, climb);
  assert.equal(readHistory(store)[0].effort, undefined);
});

test('session load excludes pauses, distinguishes missing from zero and uses current filters', () => {
  const now = new Date(2026, 11, 18, 23).getTime();
  const rated = session(new Date(2026, 11, 18, 12).getTime());
  rated.finishedAt = rated.startedAt + 90 * 60000;
  rated.pausedMs = 30 * 60000;
  const entries = [
    { session: rated, effort: 5 },
    { session: session(new Date(2026, 11, 17).getTime()), effort: 0 },
    { session: session(new Date(2026, 11, 16).getTime()) },
    { session: session(new Date(2026, 11, 15).getTime(), 'Outdoor'), effort: 3 },
    { session: session(new Date(2025, 1, 1).getTime()), effort: 10 },
  ];
  assert.equal(sessionLoad(entries[0]), 300);
  assert.equal(sessionLoad(entries[1]), 0);
  assert.equal(sessionLoad(entries[2]), null);
  assert.equal(sessionLoad({ session: rated, effort: null }), null);
  const filtered = aggregate(entries, 'week', 'Indoor', now);
  assert.equal(filtered.sessionLoad, 300);
  assert.equal(filtered.ratedSessions, 2);
  assert.equal(aggregate(entries, 'month', 'all', now).ratedSessions, 3);
  assert.equal(aggregate(entries, 'all', 'all', now).ratedSessions, 4);
  assert.equal(aggregate([entries[2]], 'all', 'all', now).ratedSessions, 0);
  assert.equal(aggregate([entries[1]], 'all', 'all', now).ratedSessions, 1);
  assert.equal(aggregate(entries, 'all', 'Outdoor', now).sessionLoad, 0.1);
});

test('hardest recorded route grades compare within each scale and route', () => {
  const climb = session(1000, 'Outdoor', '5.9');
  climb.attempts.push({ ...climb.attempts[0], grade: '5.10a', style: 'Attempt' });
  climb.attempts.push({ ...climb.attempts[0], system: 'French', grade: '6b' });
  climb.attempts.push({ ...climb.attempts[0], routeIndex: 2, grade: '5.15d' });
  assert.deepEqual(routeHardest(climb, 1), { YDS: '5.10a', French: '6b' });
  assert.deepEqual(routeHardest(climb, 2), { YDS: '5.15d' });
});


test('outdoor rock edits and history round trips retain expanded grades while indoor edits stay canonical', () => {
  const store = storage();
  const s = createSession('Outdoor', 1000);
  const labels = ['5.11b/c', '5.12b/c', '5.9+', '5.8-', '5.10+', '5.12'];
  labels.forEach((grade, i) => {
    startAttempt(s, 2000 + i * 2000, { discipline: 'rock', system: 'YDS', grade, nextPitch: i > 0 });
    s.current.point = { lat: 38, lon: -120 }; s.current.routeName = 'Linked route';
    finishAttempt(s, 3000 + i * 2000, { style: 'Redpoint' });
  });
  finishSession(s, 15000); saveClimb(store, s);
  let entry = readHistory(store)[0];
  assert.deepEqual(entry.session.attempts.map(a => a.grade), labels);
  assert.equal(getTotals(entry.session, entry.session.finishedAt).hardest.YDS, '5.12b/c');
  assert.equal(routeHardest(entry.session, 1).YDS, '5.12b/c');
  assert.equal(aggregate([entry], 'all', 'all', 16000).hardest.YDS, '5.12b/c');
  assert.deepEqual(routeCatalog([entry])[0].pitches.map(p => p.grade), labels);
  const key = attemptKey(s, 0);
  for (const grade of labels) {
    editAttempt(store, 1000, key, { grade });
    saveClimb(store, s);
    entry = readHistory(store)[0];
    assert.equal(entry.session.attempts[0].grade, grade);
  }
  assert.throws(() => editAttempt(store, 1000, key, { grade: '5.16a' }), /Invalid grade/);
  const indoor = session(20000, 'Indoor'); saveClimb(store, indoor);
  const indoorKey = attemptKey(indoor, 0);
  for (const grade of labels) assert.throws(() => editAttempt(store, 20000, indoorKey, { grade }), /Invalid grade/);
  editAttempt(store, 20000, indoorKey, { grade: '5.10a' });
  assert.equal(readHistory(store)[0].session.attempts[0].grade, '5.10a');
});


import { analyze, difficultyRows } from '../common/analytics.js';
import { encodeSession, encodeGPX } from '../common/fit.js';
import { Decoder, Stream } from '@garmin/fitsdk';

function measuredSession() {
  const climb = session(Date.UTC(2026, 11, 18, 12), 'Outdoor', '5.8', 'Redpoint');
  climb.attempts[0].discipline = 'rock';
  const first = climb.attempts[0];
  climb.attempts = ['5.8', '5.11b/c', '5.12'].map((grade, index) => ({ ...first, grade,
    startedAt: first.startedAt + index * 1100, finishedAt: first.finishedAt + index * 1100,
    routeIndex: index < 2 ? 1 : 2, ascentM: (index + 1) * 10,
    point: { lat: 37, lon: -122 }, routeName: index < 2 ? 'Corner' : 'Ridge' }));
  climb.finishedAt = climb.startedAt + 6000;
  climb.hrCount = 4; climb.hrSum = 520; climb.hrMax = 150;
  climb.trace = [[0, 110, 100, 37, -122], [1, 120, 105, 37.0001, -122], [4, 140, 120, 37.0002, -122], [5, 150, 130, 37.0003, -122]];
  climb.phaseStats = { climb: { hrCount: 4, hrSum: 520, hrMax: 150, gpsCount: 3, distanceM: 33, altCount: 4, gainM: 30, lossM: 0 } };
  return climb;
}

test('ascent edits and exclusion correct summaries charts routes and FIT without removing measured traces', () => {
  const store = storage(); const climb = measuredSession(); const startedAt = climb.startedAt;
  saveClimb(store, climb);
  const keys = climb.attempts.map((_, index) => attemptKey(climb, index));
  editAttempt(store, startedAt, keys[0], { ascentM: 15 });
  editAttempt(store, startedAt, keys[1], { excluded: true });
  const entry = readHistory(store)[0];
  assert.deepEqual(entry.session.attempts.map(a => a.grade), ['5.8', '5.12']);
  assert.deepEqual(entry.excluded, [{ key: keys[1], attempt: climb.attempts[1] }]);
  assert.equal(aggregate([entry]).attempts, 2); assert.equal(aggregate([entry]).ascentM, 45);
  const totals = getTotals(entry.session, climb.finishedAt);
  assert.equal(totals.pitches, 2); assert.equal(totals.sends, 2); assert.equal(totals.ascentM, 45);
  assert.equal(totals.totalDuration, 6000);
  assert.equal(analyze([entry]).attempts, 2);
  assert.equal(difficultyRows(entry.session).length, 2);
  assert.deepEqual(routeCatalog([entry]).flatMap(r => r.pitches.map(p => p.grade)), ['5.8', '5.12']);
  assert.deepEqual(entry.session.trace, climb.trace); assert.deepEqual(entry.session.phaseStats, climb.phaseStats);
  assert.equal(entry.session.hrSum, climb.hrSum); assert.equal(entry.session.finishedAt, climb.finishedAt);
  assert.ok(entry.session.attempts.concat(entry.excluded.map(item => item.attempt)).every(a => !('excluded' in a)));
  assert.equal('excluded' in entry.session, false);
  const decoded = new Decoder(Stream.fromByteArray(encodeSession(entry.session))).read();
  assert.deepEqual(decoded.errors, []);
  assert.equal(decoded.messages.sessionMesgs[0].totalAscent, 45);
  assert.equal(decoded.messages.sessionMesgs[0].totalElapsedTime, 6);
  assert.equal(decoded.messages.recordMesgs.length, climb.trace.length);
  const original = JSON.parse(store.getItem('crux.history'))[0];
  assert.deepEqual(original.session, climb); assert.equal(original.excluded, undefined);
});

test('edit before and after exclusion retains overrides through annotations resync and restoration', () => {
  const store = storage(); const climb = measuredSession(); const startedAt = climb.startedAt;
  const key = attemptKey(climb, 1); saveClimb(store, climb);
  editAttempt(store, startedAt, key, { grade: '5.12b/c', ascentM: 12.5 });
  editAttempt(store, startedAt, key, { excluded: true });
  editAttempt(store, startedAt, key, { ascentM: null, style: 'Repeat', falls: 2 });
  nameRoute(store, startedAt, 1, { name: 'Renamed', notes: 'Feet' });
  setEffort(store, startedAt, 5); setSessionNotes(store, startedAt, 'Keep this session note');
  saveClimb(store, climb);
  let entry = readHistory(store)[0];
  assert.equal(entry.excluded[0].attempt.ascentM, null);
  assert.equal(entry.excluded[0].attempt.grade, '5.12b/c');
  assert.equal(entry.excluded[0].attempt.style, 'Repeat');
  assert.equal(entry.excluded[0].attempt.falls, 2);
  assert.deepEqual(entry.routes[1], { name: 'Renamed', notes: 'Feet' });
  assert.equal(entry.effort, 5); assert.equal(entry.notes, 'Keep this session note');
  editAttempt(store, startedAt, key, { excluded: false });
  entry = readHistory(store)[0];
  assert.equal(entry.session.attempts.length, 3); assert.equal(entry.excluded.length, 0);
  assert.equal(entry.session.attempts[1].ascentM, null);
  assert.equal(entry.session.attempts[1].grade, '5.12b/c');
  assert.equal('excluded' in entry.edits[key], false);
  const raw = store.getItem('crux.history');
  assert.equal((raw.match(/"trace":/g) || []).length, 1);
  assert.deepEqual(JSON.parse(raw)[0].session, climb);
  resetAttempt(store, startedAt, key);
  entry = readHistory(store)[0];
  assert.deepEqual(entry.edits, {}); assert.deepEqual(entry.session, climb);
  assert.equal(entry.notes, 'Keep this session note');
});

test('excluding and restoring all attempts preserves original order and clears exclusion-only edits', () => {
  const store = storage(); const climb = measuredSession(); const startedAt = climb.startedAt;
  const keys = climb.attempts.map((_, i) => attemptKey(climb, i)); saveClimb(store, climb);
  for (const key of keys.slice().reverse()) editAttempt(store, startedAt, key, { excluded: true });
  let entry = readHistory(store)[0];
  assert.deepEqual(entry.session.attempts, []);
  assert.deepEqual(entry.excluded.map(item => item.key), keys);
  assert.equal(aggregate([entry]).attempts, 0); assert.equal(aggregate([entry]).ascentM, 0);
  assert.equal(getTotals(entry.session, climb.finishedAt).totalDuration, 6000);
  assert.equal(getTotals(entry.session, climb.finishedAt).pitches, 0);
  assert.deepEqual(routeCatalog([entry]), []); assert.equal(analyze([entry]).attempts, 0);
  keys.forEach(key => editAttempt(store, startedAt, key, { excluded: false }));
  entry = readHistory(store)[0];
  assert.deepEqual(entry.session, climb); assert.deepEqual(entry.edits, {});
  assert.deepEqual(entry.excluded || [], []);
  assert.deepEqual(JSON.parse(store.getItem('crux.history'))[0].edits, {});
  editAttempt(store, startedAt, keys[0], { excluded: false });
  assert.deepEqual(readHistory(store)[0].edits, {});
  editAttempt(store, startedAt, keys[0], { excluded: true, ascentM: 0 });
  resetAttempt(store, startedAt, keys[0]);
  assert.deepEqual(readHistory(store)[0].session, climb);
});

test('exclusions follow original identities through reorder but drop on missing duplicate or incompatible resync', () => {
  const store = storage(); const climb = measuredSession(); const startedAt = climb.startedAt;
  const [a, b, c] = climb.attempts;
  const keyA = attemptKey(climb, 0); const keyB = attemptKey(climb, 1); const keyC = attemptKey(climb, 2);
  saveClimb(store, climb);
  editAttempt(store, startedAt, keyB, { excluded: true, ascentM: 5 });
  editAttempt(store, startedAt, keyC, { excluded: true });
  climb.attempts = [c, b, a]; saveClimb(store, climb);
  assert.deepEqual(readHistory(store)[0].excluded.map(item => item.key), [keyC, keyB]);
  climb.attempts = [b, a]; saveClimb(store, climb);
  assert.deepEqual(Object.keys(readHistory(store)[0].edits), [keyB]);
  assert.throws(() => editAttempt(store, startedAt, keyC, { excluded: false }), /missing or ambiguous/);
  b.system = 'French'; b.grade = '6a'; saveClimb(store, climb);
  assert.deepEqual(readHistory(store)[0].edits, {}); assert.equal(readHistory(store)[0].session.attempts.length, 2);
  editAttempt(store, startedAt, keyA, { excluded: true });
  climb.attempts = [a, { ...a }]; saveClimb(store, climb);
  assert.deepEqual(readHistory(store)[0].edits, {}); assert.equal(readHistory(store)[0].session.attempts.length, 2);
  for (const key of [keyA, null, 'missing']) assert.throws(() => editAttempt(store, startedAt, key, { excluded: true }), /missing or ambiguous/);
  climb.attempts = [{ ...a, finishedAt: null }]; saveClimb(store, climb);
  assert.equal(attemptKey(climb, 0), null);
  assert.throws(() => editAttempt(store, startedAt, null, { ascentM: 1 }), /missing or ambiguous/);
  climb.attempts = [a]; saveClimb(store, climb); editAttempt(store, startedAt, keyA, { excluded: true });
  a.discipline = 'ice'; saveClimb(store, climb);
  assert.deepEqual(readHistory(store)[0].edits, {});
});

test('ascent and exclusion edits reject coercion or invalid values atomically', () => {
  const store = storage(); const climb = measuredSession(); const key = attemptKey(climb, 0);
  saveClimb(store, climb);
  for (const ascentM of [null, 0, 0.5, 100000]) {
    editAttempt(store, climb.startedAt, key, { ascentM });
    assert.equal(readHistory(store)[0].session.attempts[0].ascentM, ascentM);
  }
  const before = store.getItem('crux.history');
  for (const changes of [
    ...[-1, NaN, Infinity, -Infinity, '12', '', false, undefined, {}, []].map(ascentM => ({ ascentM })),
    ...[0, 1, 'true', null, undefined, {}, []].map(excluded => ({ excluded })),
    { ascentM: 12, excluded: true, point: { lat: 38, lon: -120 } }
  ]) {
    assert.throws(() => editAttempt(store, climb.startedAt, key, changes));
    assert.equal(store.getItem('crux.history'), before);
  }
});


function pinSession() {
  const s = measuredSession();
  s.gps = { start: { lat: 37, lon: -122 }, pins: [
    { lat: 37.001, lon: -122.001 },
    { lat: 37.002, lon: -122.002, id: s.startedAt + 500, at: s.startedAt + 1000, kind: 'Pin', name: 'Watch name', note: 'Watch note' }
  ] };
  return s;
}
const pinDetails = () => ({ kind: 'Water', name: '  Spring & ledge  ', note: '  Approach water  ' });

test('pin metadata applies without attempt edits and GPX uses corrected labels with original GPS', () => {
  const store = storage(); const s = pinSession(); saveClimb(store, s);
  editPin(store, s.startedAt, 1, s.gps.pins[0], pinDetails());
  const entry = readHistory(store)[0];
  assert.deepEqual(entry.edits, {});
  assert.deepEqual(entry.session.gps.pins[0], { ...s.gps.pins[0], kind: 'Water', name: 'Spring & ledge', note: 'Approach water' });
  assert.deepEqual(entry.session.gps.pins[1], s.gps.pins[1]);
  assert.deepEqual(entry.session.gps.start, s.gps.start); assert.deepEqual(entry.session.trace, s.trace);
  assert.equal(entry.session.finishedAt, s.finishedAt);
  const gpx = encodeGPX(entry.session);
  assert.match(gpx, /Spring &amp; ledge/); assert.match(gpx, /Approach water/); assert.match(gpx, /Water/);
  assert.match(gpx, /lat="37.001" lon="-122.001"/);
  assert.match(gpx, /Trailhead/); assert.match(gpx, /<trk>/);
  const raw = store.getItem('crux.history'); const saved = JSON.parse(raw)[0];
  assert.deepEqual(saved.session, s);
  assert.deepEqual(saved.pinEdits[1].point, s.gps.pins[0]);
  assert.equal((raw.match(/"gps":/g) || []).length, 1); assert.equal((raw.match(/"trace":/g) || []).length, 1);
  const waypointOnly = { ...entry.session, trace: [] };
  assert.match(encodeGPX(waypointOnly), /Spring &amp; ledge/);
  assert.doesNotMatch(encodeGPX(waypointOnly), /<trk>/);
});

test('pin edits survive identical resync and other phone writes while reset restores watch metadata', () => {
  const store = storage(); const s = pinSession(); saveClimb(store, s);
  const key = attemptKey(s, 0);
  editAttempt(store, s.startedAt, key, { beta: 'Feet first', ascentM: 15 });
  editPin(store, s.startedAt, 2, s.gps.pins[1], pinDetails());
  setSessionNotes(store, s.startedAt, 'Whole session'); setEffort(store, s.startedAt, 6);
  nameRoute(store, s.startedAt, 1, { name: 'Route annotation' }); saveClimb(store, s);
  let entry = readHistory(store)[0];
  assert.equal(entry.session.gps.pins[1].name, 'Spring & ledge');
  assert.equal(entry.session.gps.pins[1].id, s.gps.pins[1].id); assert.equal(entry.session.gps.pins[1].at, s.gps.pins[1].at);
  assert.equal(entry.session.attempts[0].beta, 'Feet first'); assert.equal(entry.effort, 6);
  assert.equal(entry.notes, 'Whole session'); assert.equal(entry.routes[1].name, 'Route annotation');
  assert.deepEqual(Object.keys(entry.pinEdits[2].point).sort(), ['at', 'id', 'lat', 'lon']);
  editPin(store, s.startedAt, 2, entry.session.gps.pins[1], null);
  entry = readHistory(store)[0];
  assert.deepEqual(entry.session.gps.pins, s.gps.pins); assert.equal(entry.pinEdits, undefined);
  assert.equal(JSON.parse(store.getItem('crux.history'))[0].pinEdits, undefined);
  assert.equal(entry.session.attempts[0].beta, 'Feet first');
  editPin(store, s.startedAt, 1, s.gps.pins[0], pinDetails());
  editPin(store, s.startedAt, 1, s.gps.pins[0], null);
  assert.deepEqual(readHistory(store)[0].session.gps.pins[0], s.gps.pins[0]);
  s.mode = 'Boulder'; saveClimb(store, s);
  editPin(store, s.startedAt, 1, s.gps.pins[0], pinDetails());
  assert.equal(readHistory(store)[0].session.gps.pins[0].kind, 'Water');
});

test('pin identities reject stale writes and are pruned when slots coordinates ids or drop times change', () => {
  for (const change of [pin => { pin.lat += 0.001; }, pin => { pin.lon += 0.001; },
    pin => { pin.id = 5; }, pin => { pin.at = 5; }, pin => { delete pin.id; }, pin => { delete pin.at; }]) {
    const store = storage(); const s = pinSession(); saveClimb(store, s);
    const expected = { ...s.gps.pins[1] }; editPin(store, s.startedAt, 2, expected, pinDetails());
    change(s.gps.pins[1]); saveClimb(store, s);
    assert.equal(readHistory(store)[0].pinEdits, undefined);
    assert.deepEqual(readHistory(store)[0].session.gps.pins, s.gps.pins);
    assert.throws(() => editPin(store, s.startedAt, 2, expected, pinDetails()), /changed/);
    assert.throws(() => editPin(store, s.startedAt, 2, expected, null), /changed/);
  }
  const store = storage(); const s = pinSession(); saveClimb(store, s);
  editPin(store, s.startedAt, 1, s.gps.pins[0], pinDetails());
  s.gps.pins.reverse(); saveClimb(store, s);
  assert.equal(readHistory(store)[0].pinEdits, undefined);
  editPin(store, s.startedAt, 1, s.gps.pins[0], pinDetails());
  s.gps.pins = []; saveClimb(store, s);
  assert.equal(readHistory(store)[0].pinEdits, undefined);
});

test('invalid pin edits cannot change location slots or storage and optional identity absence is exact', () => {
  const store = storage(); const s = pinSession(); saveClimb(store, s);
  const before = store.getItem('crux.history');
  for (const slot of [0, 13, 1.5, '1', null]) assert.throws(() => editPin(store, s.startedAt, slot, s.gps.pins[0], pinDetails()), /slot/);
  for (const point of [null, {}, { lat: 91, lon: 0 }, { ...s.gps.pins[0], id: undefined }, { ...s.gps.pins[0], at: undefined },
    { ...s.gps.pins[0], id: 1 }, { ...s.gps.pins[0], at: 1 }, { ...s.gps.pins[0], lat: '37.001' }]) assert.throws(() => editPin(store, s.startedAt, 1, point, pinDetails()), /changed/);
  for (const details of [{}, [], undefined, { ...pinDetails(), kind: 'Other' }, { ...pinDetails(), name: '' },
    { ...pinDetails(), note: 'bad\n' }, { ...pinDetails(), name: 'x'.repeat(25) }, { ...pinDetails(), lat: 0 }, { ...pinDetails(), slot: 2 }]) assert.throws(() => editPin(store, s.startedAt, 1, s.gps.pins[0], details));
  assert.throws(() => editPin(store, s.startedAt + 1, 1, s.gps.pins[0], pinDetails()), /retained/);
  assert.equal(store.getItem('crux.history'), before);
  for (const mode of ['Indoor', 'Hangboard']) {
    s.mode = mode; saveClimb(store, s);
    assert.throws(() => editPin(store, s.startedAt, 1, s.gps.pins[0], pinDetails()), /climbing or bouldering/);
  }
});

test('beta supports trimmed multiline notes clearing overrides and exclusion restoration without stale metadata', () => {
  const store = storage(); const s = measuredSession(); s.attempts[0].beta = 'Watch beta'; saveClimb(store, s);
  const key = attemptKey(s, 0);
  editAttempt(store, s.startedAt, key, { beta: '  High feet\nThen mantle\r\nFinish  ' });
  assert.equal(readHistory(store)[0].session.attempts[0].beta, 'High feet\nThen mantle\r\nFinish');
  saveClimb(store, s);
  assert.equal(readHistory(store)[0].session.attempts[0].beta, 'High feet\nThen mantle\r\nFinish');
  editAttempt(store, s.startedAt, key, { beta: '' });
  assert.deepEqual(readHistory(store)[0].edits, {}); assert.equal(readHistory(store)[0].session.attempts[0].beta, 'Watch beta');
  editAttempt(store, s.startedAt, key, { beta: 'phone', excluded: true, falls: 2 });
  editAttempt(store, s.startedAt, key, { beta: '  ' });
  assert.equal(readHistory(store)[0].excluded[0].attempt.beta, 'Watch beta');
  editAttempt(store, s.startedAt, key, { excluded: false, beta: '  Final beta  ' });
  assert.equal(readHistory(store)[0].session.attempts[0].beta, 'Final beta');
  assert.equal(readHistory(store)[0].session.attempts[0].falls, 2);
  resetAttempt(store, s.startedAt, key);
  assert.deepEqual(readHistory(store)[0].session, s);
  const other = attemptKey(s, 1); editAttempt(store, s.startedAt, other, { beta: 'temporary' });
  editAttempt(store, s.startedAt, other, { beta: '\n  ' });
  assert.deepEqual(readHistory(store)[0].edits, {}); assert.equal('beta' in readHistory(store)[0].session.attempts[1], false);
});

test('beta bad values reject atomically and incompatible resync prunes notes with other overrides', () => {
  const store = storage(); const s = measuredSession(); saveClimb(store, s); const key = attemptKey(s, 0);
  editAttempt(store, s.startedAt, key, { beta: 'x'.repeat(500) });
  const before = store.getItem('crux.history');
  for (const beta of [null, 1, true, [], {}, undefined, 'x'.repeat(501), 'tab\t', 'nul\x00', 'del\x7f', 'bad\x0b']) {
    assert.throws(() => editAttempt(store, s.startedAt, key, { beta }));
    assert.equal(store.getItem('crux.history'), before);
  }
  s.attempts[0].system = 'French'; s.attempts[0].grade = '6a'; saveClimb(store, s);
  assert.deepEqual(readHistory(store)[0].edits, {});
  assert.equal('beta' in readHistory(store)[0].session.attempts[0], false);
  assert.deepEqual(JSON.parse(store.getItem('crux.history'))[0].session, s);
});

function finalDescent() {
  const s = createSession('Outdoor', 1000, { system: 'YDS', grade: '5.9' });
  for (const start of [2000, 3500]) {
    startAttempt(s, start); recordSample(s, { heartRate: 150, altitude: 110 }); finishAttempt(s, start + 1000);
  }
  s.gps = { start: { lat: 37, lon: -122 }, pins: [{ lat: 37, lon: -122, at: 5500 }] };
  s.hrZones = { range: [100, 120, 140, 160, 180, 200], ms: [1000, 0, 0, 0, 0] }; s.hrCoverageMs = 1000; s.calorieDelta = 2;
  setPhase(s, 'descent', 6000);
  [7000, 12000, 17000, 22000].forEach((at, index) => {
    if (index === 1) s.gps.pins.push({ lat: 37.0001, lon: -122, at: 10000 });
    if (index === 3) s.gps.pins.push({ lat: 37.0003, lon: -122, at: 20000 });
    const sample = { heartRate: 140 - index * 10, altitude: 100 - index * 10, point: { lat: 37 + index / 10000, lon: -122 } };
    recordSample(s, sample); s.hrZones.ms[0] += 5000; s.hrCoverageMs += 5000; s.calorieDelta += 2;
    recordTrace(s, at, sample);
  });
  finishSession(s, 26000);
  return s;
}

test('crop overlay applies without phone edits while storing one complete watch original and restoring it exactly', () => {
  const store = storage(); const s = finalDescent(); const original = JSON.parse(JSON.stringify(s));
  assert.deepEqual(cropBounds(s), { start: 6000, end: 26000 }); saveClimb(store, s);
  cropEntry(store, s.startedAt, s.finishedAt, 14500);
  let entry = readHistory(store)[0];
  assert.deepEqual(entry.crop, { end: 26000, until: 14500 });
  assert.deepEqual(entry.session, cropSession(s, 14500));
  assert.equal(entry.session.finishedAt, 14500); assert.equal(entry.session.gps.pins.length, 2);
  assert.equal(entry.session.trace.length, 2);
  const stored = JSON.parse(store.getItem('crux.history'))[0];
  assert.deepEqual(stored.session, original); assert.deepEqual(stored.crop, entry.crop);
  assert.equal((store.getItem('crux.history').match(/"trace":/g) || []).length, 1);
  const before = store.getItem('crux.history');
  assert.throws(() => cropEntry(store, s.startedAt, 14500, 13000), /Restore/);
  assert.throws(() => cropEntry(store, s.startedAt, 26000, null), /changed/);
  assert.equal(store.getItem('crux.history'), before);
  cropEntry(store, s.startedAt, 14500, null); entry = readHistory(store)[0];
  assert.equal(entry.crop, undefined); assert.deepEqual(entry.session, original);
});

test('trim composes with annotations, grade/beta/exclusion and pin overrides through writes, compatible save and undo', () => {
  const store = storage(); const s = finalDescent(); saveClimb(store, s);
  const first = attemptKey(s, 0), second = attemptKey(s, 1);
  editAttempt(store, s.startedAt, first, { grade: '5.10a', style: 'Redpoint', beta: 'High feet' });
  editAttempt(store, s.startedAt, second, { excluded: true, beta: 'Excluded beta' });
  for (let slot = 1; slot <= 3; slot++) editPin(store, s.startedAt, slot, s.gps.pins[slot - 1], { kind: 'Pin', name: 'Named ' + slot, note: 'Phone note' });
  nameRoute(store, s.startedAt, 0, { name: 'Route', notes: 'Route note' }); setEffort(store, s.startedAt, 4); setSessionNotes(store, s.startedAt, 'Session note');
  cropEntry(store, s.startedAt, 26000, 14500);
  let entry = readHistory(store)[0];
  assert.equal(entry.session.attempts[0].grade, '5.10a'); assert.equal(entry.session.attempts[0].beta, 'High feet');
  assert.equal(entry.excluded[0].attempt.beta, 'Excluded beta');
  assert.equal(entry.session.gps.pins.length, 2); assert.equal(entry.session.gps.pins[1].name, 'Named 2');
  const beforePin = store.getItem('crux.history');
  assert.throws(() => editPin(store, s.startedAt, 3, s.gps.pins[2], { kind: 'Pin', name: 'Hidden', note: '' }), /changed/);
  assert.equal(store.getItem('crux.history'), beforePin);
  assert.equal(sessionLoad(entry), 4 * 13500 / 60000);
  assert.deepEqual(getTotals(entry.session), getTotals({ ...cropSession(s, 14500), attempts: entry.session.attempts }));
  assert.equal(aggregate([entry]).attempts, 1); assert.equal(aggregate([entry]).sends, 1);
  setSessionNotes(store, s.startedAt, 'Changed note'); setEffort(store, s.startedAt, 5);
  editAttempt(store, s.startedAt, first, { falls: 2 }); nameRoute(store, s.startedAt, 0, { notes: 'Changed route note' });
  editPin(store, s.startedAt, 1, entry.session.gps.pins[0], { kind: 'Water', name: 'Edited while trimmed', note: '' });
  saveClimb(store, JSON.parse(JSON.stringify(s))); entry = readHistory(store)[0];
  assert.equal(entry.session.finishedAt, 14500); assert.equal(entry.effort, 5); assert.equal(entry.notes, 'Changed note');
  cropEntry(store, s.startedAt, 14500, null); entry = readHistory(store)[0];
  assert.equal(entry.session.finishedAt, 26000); assert.equal(entry.session.gps.pins[2].name, 'Named 3');
  assert.equal(entry.session.gps.pins[0].name, 'Edited while trimmed');
  assert.equal(entry.session.attempts[0].falls, 2); assert.equal(entry.session.attempts[0].beta, 'High feet');
  assert.equal(entry.excluded[0].attempt.beta, 'Excluded beta'); assert.equal(entry.routes[0].notes, 'Changed route note');
  assert.equal((store.getItem('crux.history').match(/"trace":/g) || []).length, 1);
  assert.equal(JSON.parse(store.getItem('crux.history'))[0].session.gps.pins.length, 3);
});

test('stale or invalid crop requests leave storage intact, and incompatible resync prunes only the trim overlay', () => {
  for (const until of [5999, 26000, 26001, 14500.5, '14500', undefined, NaN]) {
    const store = storage(); const s = finalDescent(); saveClimb(store, s); const before = store.getItem('crux.history');
    assert.throws(() => cropEntry(store, s.startedAt, s.finishedAt, until)); assert.equal(store.getItem('crux.history'), before);
  }
  for (const change of [s => { s.finishedAt++; }, s => { delete s.descentCuts; }]) {
    const store = storage(); const s = finalDescent(); saveClimb(store, s); setSessionNotes(store, s.startedAt, 'Kept');
    cropEntry(store, s.startedAt, 26000, 14500); change(s); saveClimb(store, s);
    assert.equal(readHistory(store)[0].crop, undefined); assert.equal(JSON.parse(store.getItem('crux.history'))[0].crop, undefined);
    assert.equal(readHistory(store)[0].session.finishedAt, s.finishedAt); assert.equal(readHistory(store)[0].notes, 'Kept');
  }
  const store = storage(); const s = finalDescent(); delete s.descentCuts; saveClimb(store, s);
  assert.throws(() => cropEntry(store, s.startedAt, 26000, 14500));
  assert.throws(() => cropEntry(store, s.startedAt, 26000, null), /No active/);
  assert.throws(() => cropEntry(store, 999, 26000, 14500), /retained/);
});


const LIFE = 30 * 86400000;
const CLOCK = 2000000000000;

test('activity metadata validates supplied fields, resets cleanly and keeps sRPE detail', () => {
  const store = storage(), s = session(1000); saveClimb(store, s, CLOCK); setEffort(store, s.startedAt, 8, CLOCK);
  setActivity(store, s.startedAt, { title: '  Ridge day  ', trainingExcluded: true }, CLOCK);
  let entry = readHistory(store, CLOCK)[0];
  assert.equal(entry.title, 'Ridge day'); assert.equal(entry.trainingExcluded, true);
  assert.equal(sessionLoad(entry), 8 * 2000 / 60000);
  const stats = aggregate([entry], 'all', 'all', CLOCK);
  assert.equal(stats.sessionLoad, 0); assert.equal(stats.ratedSessions, 0);
  assert.equal(stats.entries.length, 1); assert.equal(stats.attempts, 1); assert.equal(stats.sends, 1);
  setActivity(store, s.startedAt, { title: 'x'.repeat(80) }, CLOCK);
  assert.equal(readHistory(store, CLOCK)[0].trainingExcluded, true);
  const before = store.getItem(historyKey);
  for (const changes of [null, [], 'x', { title: null }, { title: undefined }, { title: 'x'.repeat(81) },
    { title: 'bad\nname' }, { title: 'bad\x7fname' }, { trainingExcluded: 1 }, { trainingExcluded: null },
    { title: 'okay', extra: true }, Object.create({ title: 'inherited' })]) {
    assert.throws(() => setActivity(store, s.startedAt, changes, CLOCK)); assert.equal(store.getItem(historyKey), before);
  }
  saveClimb(store, { ...s, grade: '5.10a' }, CLOCK);
  entry = readHistory(store, CLOCK)[0]; assert.equal(entry.title.length, 80); assert.equal(entry.trainingExcluded, true);
  setActivity(store, s.startedAt, { title: '  ', trainingExcluded: false }, CLOCK);
  entry = readHistory(store, CLOCK)[0]; assert.equal('title' in entry, false); assert.equal('trainingExcluded' in entry, false);
});

test('trash retains one original plus all effective edits, crop, notes, routes and training metadata', () => {
  const store = storage(), s = finalDescent(); saveClimb(store, s, CLOCK);
  const key = attemptKey(s, 0);
  editAttempt(store, s.startedAt, key, { beta: 'High feet', grade: '5.10a', excluded: true }, CLOCK);
  editPin(store, s.startedAt, 1, s.gps.pins[0], { kind: 'Water', name: 'Spring', note: 'Fill up' }, CLOCK);
  setSessionNotes(store, s.startedAt, 'Session notes', CLOCK); nameRoute(store, s.startedAt, 1, { name: 'Route name' }, CLOCK);
  setEffort(store, s.startedAt, 7, CLOCK); setActivity(store, s.startedAt, { title: 'Trip', trainingExcluded: true }, CLOCK);
  cropEntry(store, s.startedAt, s.finishedAt, 14500, CLOCK);
  const effective = readHistory(store, CLOCK)[0];
  assert.throws(() => deleteActivity(store, s.startedAt, s.finishedAt, CLOCK), /end changed/);
  deleteActivity(store, s.startedAt, 14500, CLOCK);
  assert.deepEqual(readHistory(store, CLOCK), []);
  assert.deepEqual(readDeleted(store, CLOCK), [{ ...effective, deletedAt: CLOCK }]);
  const raw = JSON.parse(store.getItem(historyKey));
  assert.equal(raw.length, 1); assert.deepEqual(raw[0].session, s); assert.equal(raw[0].crop.until, 14500);
  assert.equal(Object.keys(raw[0]).filter(field => /session|original/i.test(field)).length, 1);
  restoreActivity(store, s.startedAt, CLOCK, CLOCK + 1);
  assert.deepEqual(readHistory(store, CLOCK + 1), [effective]); assert.deepEqual(readDeleted(store, CLOCK + 1), []);
  saveClimb(store, JSON.parse(JSON.stringify(s)), CLOCK + 1);
  assert.deepEqual(readHistory(store, CLOCK + 1), [effective]);
});

test('deleted sessions reject all mutations, stale guards and resync without changing bytes', () => {
  const store = storage(), s = finalDescent(); saveClimb(store, s, CLOCK); deleteActivity(store, s.startedAt, s.finishedAt, CLOCK);
  const before = store.getItem(historyKey), key = attemptKey(s, 0);
  for (const action of [
    () => saveClimb(store, s, CLOCK), () => setActivity(store, s.startedAt, { title: 'No' }, CLOCK),
    () => editAttempt(store, s.startedAt, key, { falls: 2 }, CLOCK), () => resetAttempt(store, s.startedAt, key, CLOCK),
    () => editPin(store, s.startedAt, 1, s.gps.pins[0], null, CLOCK), () => nameRoute(store, s.startedAt, 1, {}, CLOCK),
    () => setSessionNotes(store, s.startedAt, 'No', CLOCK), () => setEffort(store, s.startedAt, 2, CLOCK),
    () => cropEntry(store, s.startedAt, s.finishedAt, 14500, CLOCK), () => deleteActivity(store, s.startedAt, s.finishedAt, CLOCK)
  ]) { assert.throws(action, /trash/i); assert.equal(store.getItem(historyKey), before); }
  for (const operation of [restoreActivity, eraseActivity]) {
    for (const token of [CLOCK - 1, CLOCK + 1, null, '2000000000000']) {
      assert.throws(() => operation(store, s.startedAt, token, CLOCK), /changed|expired/); assert.equal(store.getItem(historyKey), before);
    }
  }
  eraseActivity(store, s.startedAt, CLOCK, CLOCK);
  assert.deepEqual(readDeleted(store, CLOCK), []); assert.equal(hasRecorded(store, s.startedAt, CLOCK), false);
});

test('trash expires at exactly 30 days, prunes on both read APIs and writes, and sorts newest first', () => {
  for (const read of [readHistory, readDeleted]) {
    const store = storage(); const a = session(1000), b = session(2000);
    saveClimb(store, a, CLOCK); saveClimb(store, b, CLOCK);
    deleteActivity(store, a.startedAt, a.finishedAt, CLOCK); deleteActivity(store, b.startedAt, b.finishedAt, CLOCK + 1);
    assert.deepEqual(readDeleted(store, CLOCK + 1).map(entry => entry.session.startedAt), [2000, 1000]);
    assert.equal(readDeleted(store, CLOCK + LIFE - 1).length, 2);
    read(store, CLOCK + LIFE);
    assert.deepEqual(JSON.parse(store.getItem(historyKey)).map(entry => entry.session.startedAt), [2000]);
    assert.throws(() => restoreActivity(store, a.startedAt, CLOCK, CLOCK + LIFE), /expired/);
    assert.equal(readDeleted(store, CLOCK + LIFE + 1).length, 0);
  }
  const store = storage(), s = session(1000); saveClimb(store, s, CLOCK); deleteActivity(store, s.startedAt, s.finishedAt, CLOCK);
  saveClimb(store, session(2000), CLOCK + LIFE);
  assert.equal(JSON.parse(store.getItem(historyKey)).length, 1);
  assert.equal(hasRecorded(store, s.startedAt, CLOCK + LIFE), false);
});

test('active and trash capacity are independent and neither delete nor restore silently evicts', () => {
  const store = storage();
  for (let i = 1; i <= 100; i++) {
    const s = session(i); saveClimb(store, s, CLOCK); deleteActivity(store, i, s.finishedAt, CLOCK + i);
  }
  for (let i = 101; i <= 200; i++) saveClimb(store, session(i), CLOCK + 1000);
  assert.equal(readHistory(store, CLOCK + 1000).length, 100); assert.equal(readDeleted(store, CLOCK + 1000).length, 100);
  const before = store.getItem(historyKey);
  assert.throws(() => deleteActivity(store, 200, session(200).finishedAt, CLOCK + 1000), /Trash holds 100/);
  assert.throws(() => restoreActivity(store, 1, CLOCK + 1, CLOCK + 1000), /History holds 100/);
  assert.equal(store.getItem(historyKey), before);
  assert.throws(() => saveClimb(store, session(201), CLOCK + 1000), /retention/);
  assert.equal(store.getItem(historyKey), before);
  assert.equal(readHistory(store, CLOCK + 1000).some(entry => entry.session.startedAt === 101), true);
  assert.equal(readDeleted(store, CLOCK + 1000).length, 100);
  eraseActivity(store, 1, CLOCK + 1, CLOCK + 1000);
  deleteActivity(store, 200, session(200).finishedAt, CLOCK + 1001);
  restoreActivity(store, 2, CLOCK + 2, CLOCK + 1001);
  assert.equal(readHistory(store, CLOCK + 1001).length, 100); assert.equal(readDeleted(store, CLOCK + 1001).length, 99);
});

test('history failures preserve stored bytes and independent cover/memo keys', () => {
  const store = storage(), s = session(1000); saveClimb(store, s, CLOCK);
  store.setItem('crux.cover', 'cover'); store.setItem(memoKey, 'memo');
  let fail = true;
  const faulty = { ...store, setItem(key, value) { if (fail && key === historyKey) throw Error('Storage failed'); store.setItem(key, value); } };
  let before = store.getItem(historyKey);
  for (const action of [() => setActivity(faulty, s.startedAt, { title: 'No' }, CLOCK),
    () => deleteActivity(faulty, s.startedAt, s.finishedAt, CLOCK)]) {
    assert.throws(action, /Storage failed/); assert.equal(store.getItem(historyKey), before);
  }
  fail = false; deleteActivity(faulty, s.startedAt, s.finishedAt, CLOCK); before = store.getItem(historyKey); fail = true;
  for (const action of [() => restoreActivity(faulty, s.startedAt, CLOCK, CLOCK),
    () => eraseActivity(faulty, s.startedAt, CLOCK, CLOCK), () => readHistory(faulty, CLOCK + LIFE)]) {
    assert.throws(action, /Storage failed/); assert.equal(store.getItem(historyKey), before);
  }
  assert.equal(store.getItem('crux.cover'), 'cover'); assert.equal(store.getItem(memoKey), 'memo');
});

test('hasRecorded checks active or trashed finished originals without applying edit/crop overlays', () => {
  const store = storage(), s = session(1000); assert.equal(hasRecorded(store, s.startedAt, CLOCK), false);
  saveClimb(store, s, CLOCK); assert.equal(hasRecorded(store, s.startedAt, CLOCK), true);
  deleteActivity(store, s.startedAt, s.finishedAt, CLOCK); assert.equal(hasRecorded(store, s.startedAt, CLOCK), true);
  // Invalid overlays would require materialization work; the finished identity is sufficient here.
  const rows = JSON.parse(store.getItem(historyKey)); rows[0].crop = { end: s.finishedAt, until: -1 };
  store.setItem(historyKey, JSON.stringify(rows));
  assert.equal(hasRecorded(store, s.startedAt, CLOCK), true);
  assert.equal(hasRecorded(store, s.startedAt, CLOCK + LIFE), false);
});


test('personal catalog keeps exact linked guide grades through summary edits and omits count mismatches only from matching', () => {
  const store = storage();
  const climb = session(5000, 'Outdoor', '5.10a');
  const first = climb.attempts[0];
  first.point = { lat: 37, lon: -122 };
  first.routeName = 'Two pitches with different grades';
  first.pitchCount = 2;
  first.guidePitches = [
    { discipline: 'rock', system: 'YDS', grade: '5.8' },
    { discipline: 'rock', system: 'YDS', grade: '5.10a' }
  ];
  saveClimb(store, climb);
  const key = attemptKey(climb, 0);
  editAttempt(store, 5000, key, { grade: '5.12b' });
  assert.deepEqual(routeCatalog(readHistory(store))[0].pitches, first.guidePitches);
  for (const pitchCount of [3, 1]) {
    editAttempt(store, 5000, key, { pitchCount });
    const entry = readHistory(store)[0];
    assert.deepEqual(routeCatalog([entry]), []);
    assert.equal(entry.session.attempts.length, 1);
    assert.equal(entry.session.attempts[0].pitchCount, pitchCount);
    assert.equal(entry.session.attempts[0].grade, '5.12b');
    assert.deepEqual(entry.session.attempts[0].guidePitches, first.guidePitches);
    assert.equal(getTotals(entry.session, climb.finishedAt).pitches, pitchCount);
    assert.deepEqual(JSON.parse(store.getItem(historyKey))[0].session, climb);
  }
  resetAttempt(store, 5000, key);
  assert.deepEqual(routeCatalog(readHistory(store))[0].pitches, first.guidePitches);
});

test('favorite slots are sorted unique metadata and preserve one watch original', () => {
  const store = storage(), s = pinSession(); saveClimb(store, s);
  for (const slot of [2, 1, 2]) setFavoritePin(store, s.startedAt, slot, s.gps.pins[slot - 1], true);
  editPin(store, s.startedAt, 1, s.gps.pins[0], pinDetails());
  editAttempt(store, s.startedAt, attemptKey(s, 0), { beta: 'High feet' });
  setSessionNotes(store, s.startedAt, 'Private notes');
  saveClimb(store, JSON.parse(JSON.stringify(s)));
  assert.deepEqual(readHistory(store)[0].favoritePins, [1, 2]);
  const raw = JSON.parse(store.getItem(historyKey))[0];
  assert.deepEqual(raw.session, s);
  assert.equal((store.getItem(historyKey).match(/"gps":/g) || []).length, 1);
  for (const slot of [1, 2, 2]) setFavoritePin(store, s.startedAt, slot, s.gps.pins[slot - 1], false);
  assert.equal('favoritePins' in readHistory(store)[0], false);
});

test('favorite and pin edits share active identity guards and injected history time', () => {
  const store = storage(), s = pinSession(); saveClimb(store, s);
  const before = store.getItem(historyKey);
  for (const favorite of [null, 1, 'true', undefined, {}, []]) {
    assert.throws(() => setFavoritePin(store, s.startedAt, 1, s.gps.pins[0], favorite), /Favorite/);
  }
  for (const update of [
    (slot, point, now) => setFavoritePin(store, s.startedAt, slot, point, true, now),
    (slot, point, now) => editPin(store, s.startedAt, slot, point, pinDetails(), now)
  ]) {
    for (const slot of [0, 13, 1.5, '1', null, 5]) assert.throws(() => update(slot, s.gps.pins[0], 100000));
    for (const point of [null, { lat: 99, lon: -122 }, { ...s.gps.pins[1], id: 999 }, { ...s.gps.pins[1], at: undefined }]) {
      assert.throws(() => update(2, point, 100000), /Saved pin changed/);
    }
    assert.throws(() => update(1, s.gps.pins[0], -1), /history time/);
  }
  assert.equal(store.getItem(historyKey), before);
  deleteActivity(store, s.startedAt, s.finishedAt, 100000);
  assert.throws(() => editPin(store, s.startedAt, 1, s.gps.pins[0], null, 100001), /trash/);
  assert.throws(() => setFavoritePin(store, s.startedAt, 1, s.gps.pins[0], true, 100001), /trash/);
  restoreActivity(store, s.startedAt, 100000, 100002);
  for (const mode of ['Indoor', 'Hangboard']) {
    saveClimb(store, { ...s, mode }, 100003);
    assert.throws(() => setFavoritePin(store, s.startedAt, 1, s.gps.pins[0], true, 100004), /climbing or bouldering/);
  }
});

test('hidden cropped favorites survive writes and trash while hidden pin edits are rejected until restore', () => {
  const store = storage(), s = finalDescent(); saveClimb(store, s, 100000);
  const pin = s.gps.pins[2];
  setFavoritePin(store, s.startedAt, 3, pin, true, 100000);
  cropEntry(store, s.startedAt, s.finishedAt, 14500, 100001);
  assert.equal(readHistory(store, 100001)[0].session.gps.pins.length, 2);
  for (const favorite of [true, false]) assert.throws(() => setFavoritePin(store, s.startedAt, 3, pin, favorite, 100002), /Saved pin changed/);
  assert.throws(() => editPin(store, s.startedAt, 3, pin, pinDetails(), 100002), /Saved pin changed/);
  setSessionNotes(store, s.startedAt, 'Keep favorites', 100002);
  saveClimb(store, JSON.parse(JSON.stringify(s)), 100003);
  deleteActivity(store, s.startedAt, 14500, 100004);
  assert.deepEqual(readDeleted(store, 100005)[0].favoritePins, [3]);
  restoreActivity(store, s.startedAt, 100004, 100006);
  cropEntry(store, s.startedAt, 14500, null, 100007);
  const restored = readHistory(store, 100007)[0];
  assert.deepEqual(restored.favoritePins, [3]);
  assert.deepEqual(restored.session.gps.pins[2], pin);
  editPin(store, s.startedAt, 3, pin, pinDetails(), 100008);
  setFavoritePin(store, s.startedAt, 3, pin, false, 100009);
  assert.equal('favoritePins' in readHistory(store, 100009)[0], false);
});

test('favorites follow original slot identity on sync and never import watch stars', () => {
  for (const change of [
    s => { s.gps.pins.reverse(); },
    s => { s.gps.pins[1].id++; },
    s => { delete s.gps.pins[1].at; },
    s => { s.gps.pins[1].lat += 0.01; },
    s => { s.gps.pins.pop(); },
    s => { s.mode = 'Indoor'; }
  ]) {
    const store = storage(), s = pinSession(); saveClimb(store, s);
    setFavoritePin(store, s.startedAt, 2, s.gps.pins[1], true);
    change(s); saveClimb(store, s);
    assert.equal('favoritePins' in readHistory(store)[0], false);
  }
  const store = storage(), s = pinSession();
  s.mode = 'Boulder'; s.favoritePins = [1, 2]; saveClimb(store, s);
  assert.equal('favoritePins' in readHistory(store)[0], false);
  setFavoritePin(store, s.startedAt, 1, s.gps.pins[0], true);
  saveClimb(store, JSON.parse(JSON.stringify(s)));
  assert.deepEqual(readHistory(store)[0].favoritePins, [1]);
});

test('stored favorites normalize only valid raw pins in supported modes', () => {
  const store = storage(), s = pinSession();
  s.gps.pins.push({ lat: 999, lon: 0 });
  for (const [mode, favorites, expected] of [
    ['Outdoor', [2, 1, 2, 5, 3, 0, 13, '1', null], [1, 2]],
    ['Boulder', [2], [2]], ['Indoor', [1], undefined],
    ['Outdoor', false, undefined], ['Outdoor', [], undefined], ['Outdoor', '1', undefined]
  ]) {
    store.setItem(historyKey, JSON.stringify([{ session: { ...s, mode }, favoritePins: favorites }]));
    assert.deepEqual(readHistory(store)[0].favoritePins, expected);
  }
});


import { importActivities } from '../common/companion.js';
const importedRow = (startedAt = CLOCK) => ({ format: 'FIT', mode: 'Outdoor', startedAt,
  finishedAt: startedAt + 60000, pausedMs: 0, trace: [], traceInterval: 5, sourceSamples: 0, attempts: [] });
const batch = (...activities) => ({ activities });

test('activity imports count rows and skip whole-second active and within-batch conflicts without overwrites', () => {
  const store = storage(), original = session(CLOCK + 123);
  saveClimb(store, original, CLOCK + 100000);
  assert.deepEqual(importActivities(store, batch(importedRow(CLOCK + 999), importedRow(CLOCK + 1000),
    importedRow(CLOCK + 1500), importedRow(CLOCK + 2000)), CLOCK + 100000), { added: 2, skipped: 2 });
  const history = readHistory(store, CLOCK + 100000);
  assert.deepEqual(history.map(entry => entry.session.startedAt), [CLOCK + 2000, CLOCK + 1000, CLOCK + 123]);
  assert.deepEqual(history[2].session, original);
  const before = store.getItem(historyKey);
  assert.deepEqual(importActivities(store, JSON.stringify(batch(importedRow(CLOCK + 1999))), CLOCK + 100000), { added: 0, skipped: 1 });
  assert.equal(store.getItem(historyKey), before);
  for (const startedAt of [CLOCK + 1000, CLOCK + 1999]) {
    assert.throws(() => saveClimb(store, session(startedAt), CLOCK + 100000), /imported activity/);
    assert.equal(store.getItem(historyKey), before);
  }
  saveClimb(store, session(CLOCK + 5000), CLOCK + 100000);
  assert.equal(readHistory(store, CLOCK + 100000).length, 4);
});

test('imported edits survive duplicate import trash restore and blocked watch resync', () => {
  const store = storage(), row = importedRow(CLOCK);
  row.attempts = [{ startedAt: CLOCK + 1000, finishedAt: CLOCK + 2000, discipline: 'rock', system: 'YDS', grade: '5.9', style: 'Attempt' }];
  importActivities(store, batch(row), CLOCK + 100000);
  let entry = readHistory(store, CLOCK + 100000)[0], key = attemptKey(entry.session, 0);
  assert.equal('falls' in entry.session.attempts[0], false);
  editAttempt(store, CLOCK, key, { grade: '5.10b/c', falls: 0, beta: 'Measured later' }, CLOCK + 100000);
  setActivity(store, CLOCK, { title: 'Imported title' }, CLOCK + 100000);
  setSessionNotes(store, CLOCK, 'Keep notes', CLOCK + 100000);
  nameRoute(store, CLOCK, 1, { name: 'Personal route' }, CLOCK + 100000);
  const edited = store.getItem(historyKey);
  assert.deepEqual(importActivities(store, batch({ ...row, gainM: 999 }), CLOCK + 100000), { added: 0, skipped: 1 });
  assert.equal(store.getItem(historyKey), edited);
  deleteActivity(store, CLOCK, row.finishedAt, CLOCK + 100001);
  const trashed = store.getItem(historyKey);
  assert.deepEqual(importActivities(store, batch(importedRow(CLOCK + 999)), CLOCK + 100002), { added: 0, skipped: 1 });
  assert.throws(() => saveClimb(store, session(CLOCK + 500), CLOCK + 100002), /imported activity/);
  assert.equal(store.getItem(historyKey), trashed);
  restoreActivity(store, CLOCK, CLOCK + 100001, CLOCK + 100003);
  entry = readHistory(store, CLOCK + 100003)[0];
  assert.equal(entry.title, 'Imported title'); assert.equal(entry.notes, 'Keep notes');
  assert.equal(entry.session.attempts[0].grade, '5.10b/c'); assert.equal(entry.session.attempts[0].falls, 0);
  assert.equal(entry.routes[1].name, 'Personal route'); assert.equal(entry.session.imported.format, 'FIT');
});

test('retained trash blocks imports until exact expiry and skipped or invalid batches never prune storage', () => {
  const store = storage(), s = session(CLOCK - 10000);
  saveClimb(store, s, CLOCK); deleteActivity(store, s.startedAt, s.finishedAt, CLOCK);
  let writes = 0;
  const checked = { ...store, setItem(key, value) { writes++; store.setItem(key, value); } };
  const before = store.getItem(historyKey);
  assert.deepEqual(importActivities(checked, batch(importedRow(s.startedAt + 999)), CLOCK + LIFE - 1), { added: 0, skipped: 1 });
  assert.equal(writes, 0); assert.equal(store.getItem(historyKey), before);
  assert.throws(() => importActivities(checked, batch({ ...importedRow(), sourceSamples: -1 }), CLOCK + LIFE));
  assert.equal(writes, 0); assert.equal(store.getItem(historyKey), before);
  assert.deepEqual(importActivities(checked, batch(importedRow(s.startedAt)), CLOCK + LIFE), { added: 1, skipped: 0 });
  assert.equal(writes, 1); assert.equal(JSON.parse(store.getItem(historyKey)).length, 1);
  const legacy = session(CLOCK + 10000); saveClimb(store, legacy, CLOCK + LIFE);
  const expired = JSON.parse(store.getItem(historyKey));
  expired.push({ session: session(CLOCK - 20000), deletedAt: CLOCK, routes: {}, edits: {} });
  store.setItem(historyKey, JSON.stringify(expired)); writes = 0;
  const raw = store.getItem(historyKey);
  assert.deepEqual(importActivities(checked, batch(importedRow(legacy.startedAt)), CLOCK + LIFE), { added: 0, skipped: 1 });
  assert.equal(writes, 0); assert.equal(store.getItem(historyKey), raw);
});

test('imports never evict or partially apply invalid and over-capacity batches including legacy history', () => {
  const store = storage();
  const rows = Array.from({ length: 99 }, (_, i) => ({ session: { ...session(CLOCK + i), mode: i ? 'Indoor' : 'Legacy' },
    routes: {}, edits: {}, notes: i ? '' : 'Keep legacy' }));
  store.setItem(historyKey, JSON.stringify(rows));
  const before = store.getItem(historyKey); let writes = 0;
  const checked = { ...store, setItem(key, value) { writes++; store.setItem(key, value); } };
  assert.throws(() => importActivities(checked, batch(importedRow(CLOCK + 100000), importedRow(CLOCK + 200000)), CLOCK + 1000000), /capacity/);
  assert.throws(() => importActivities(checked, batch(importedRow(CLOCK + 100000), { ...importedRow(CLOCK + 200000), format: 'BAD' }), CLOCK + 1000000));
  assert.equal(writes, 0); assert.equal(store.getItem(historyKey), before);
  assert.deepEqual(importActivities(checked, batch(importedRow(CLOCK + 999)), CLOCK + 1000000), { added: 0, skipped: 1 });
  assert.equal(writes, 0);
  assert.deepEqual(importActivities(checked, batch(importedRow(CLOCK + 100000)), CLOCK + 1000000), { added: 1, skipped: 0 });
  assert.equal(writes, 1);
  const history = readHistory(store, CLOCK + 1000000);
  assert.equal(history.length, 100); assert.equal(history.find(entry => entry.session.mode === 'Legacy').notes, 'Keep legacy');
  const full = store.getItem(historyKey);
  assert.throws(() => importActivities(checked, batch(importedRow(CLOCK + 200000)), CLOCK + 1000000), /capacity/);
  assert.equal(store.getItem(historyKey), full);
  assert.deepEqual(importActivities(storage(), batch(importedRow(CLOCK)), CLOCK + 100000), { added: 1, skipped: 0 });
});

test('silent and truncated import writes fail verification and preserve previous raw history', () => {
  for (const failure of ['silent', 'truncated', 'throw']) {
    const store = storage(); saveClimb(store, session(CLOCK), CLOCK + 100000);
    const before = store.getItem(historyKey); let writes = 0;
    const checked = { ...store, setItem(key, value) {
      writes++;
      if (writes === 1) {
        if (failure === 'throw') throw Error('Full');
        if (failure === 'silent') return;
        store.setItem(key, value.slice(0, -8)); return;
      }
      store.setItem(key, value);
    } };
    assert.throws(() => importActivities(checked, batch(importedRow(CLOCK + 100000)), CLOCK + 200000), /verification/);
    assert.equal(store.getItem(historyKey), before);
    assert.equal(writes, failure === 'truncated' ? 2 : 1);
  }
});

test('a readback exception retains the accepted import without retries or extra evictions', () => {
  const store = storage(); saveClimb(store, session(CLOCK), CLOCK + 100000);
  let writes = 0;
  const checked = { getItem(key) { if (writes) throw Error('Read unavailable'); return store.getItem(key); },
    setItem(key, value) { writes++; store.setItem(key, value); } };
  assert.throws(() => importActivities(checked, batch(importedRow(CLOCK + 100000)), CLOCK + 200000), /could not be verified/);
  assert.equal(writes, 1); assert.equal(JSON.parse(store.getItem(historyKey)).length, 2);
});

test('concurrent valid history updates survive import pre-write and readback conflicts', () => {
  for (const when of ['before', 'after']) {
    const store = storage(); saveClimb(store, session(CLOCK), CLOCK + 100000);
    const update = JSON.parse(store.getItem(historyKey)); update[0].notes = 'Independent update';
    const independent = JSON.stringify(update); let reads = 0, writes = 0;
    const checked = { ...store, getItem(key) {
      reads++; if (when === 'before' && reads === 2) store.setItem(key, independent);
      return store.getItem(key);
    }, setItem(key, value) { writes++; store.setItem(key, when === 'after' ? independent : value); } };
    assert.throws(() => importActivities(checked, batch(importedRow(CLOCK + 100000)), CLOCK + 200000), /History changed/);
    assert.equal(store.getItem(historyKey), independent);
    assert.equal(writes, when === 'before' ? 0 : 1);
  }
});


const scheduledWorkout = grade => ({ discipline: 'boulder', system: 'V', grade, reps: 2, restSeconds: 10 });
const firstDate = '2026-03-07';
function rescheduleFixture() {
  const store = storage(), writes = [];
  const setItem = store.setItem;
  store.setItem = (key, value) => { writes.push(key); return setItem(key, value); };
  const program = { name: 'Two weeks', description: 'Keep this template', weeks: [
    { goal: 'Build', days: [{ name: 'First', plan: scheduledWorkout('V2') }, { name: 'Rest' }, null, null, null, null, null] },
    { goal: 'Recover', days: [{ name: 'Second', plan: scheduledWorkout('V4') }, null, null, null, null, null, null] }
  ] };
  saveProgram(store, program); startProgram(store, program, firstDate);
  store.setItem(planKey, JSON.stringify(scheduledWorkout('V0')));
  store.setItem('unrelated', 'untouched'); writes.length = 0;
  return { store, writes, program };
}
function scheduledSnapshot(store) {
  return [calendarKey, activeProgramKey, programsKey, planKey, 'unrelated'].map(key => store.getItem(key));
}

test('reschedule copy prioritizes one-offs, creates independent program copies and leaves source and unrelated state intact', () => {
  const { store, writes, program } = rescheduleFixture();
  const active = store.getItem(activeProgramKey), templates = store.getItem(programsKey), defaults = store.getItem(planKey);
  reschedulePlan(store, firstDate, '2001-01-01', 'copy');
  assert.deepEqual(readCalendar(store)['2001-01-01'], scheduledWorkout('V2'));
  assert.deepEqual(writes, [calendarKey]);
  schedulePlan(store, [firstDate], scheduledWorkout('V6'));
  reschedulePlan(store, firstDate, '2001-01-01', 'copy');
  assert.deepEqual(readCalendar(store)['2001-01-01'], scheduledWorkout('V6'));
  assert.deepEqual(readCalendar(store)[firstDate], scheduledWorkout('V6'));
  const copied = readCalendar(store); copied['2001-01-01'].grade = 'V9';
  assert.equal(readCalendar(store)[firstDate].grade, 'V6');
  assert.equal(store.getItem(activeProgramKey), active); assert.equal(store.getItem(programsKey), templates);
  assert.equal(store.getItem(planKey), defaults); assert.equal(store.getItem('unrelated'), 'untouched');
  assert.deepEqual(readPrograms(store), [program]);
  const before = scheduledSnapshot(store);
  assert.throws(() => reschedulePlan(store, shiftDay(firstDate, 1), '2001-01-02', 'copy'), /Source workout/);
  assert.deepEqual(scheduledSnapshot(store), before);
});

test('legacy Hangboard defaults and calendar entries never become targets or reschedule sources', () => {
  const store = storage(), hang = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 5, reps: 2 }], rounds: 1 };
  const date = '2026-03-07', now = new Date(2026, 2, 7, 12).getTime();
  store.setItem(planKey, JSON.stringify(hang));
  assert.deepEqual(JSON.parse(store.getItem(planKey)), hang);
  assert.equal(readPlan(store, now), null);
  assert.ok(readSchedule(store, now).days.every(day => day === null));
  store.setItem(calendarKey, JSON.stringify({ [date]: hang, '2026-03-08': scheduledWorkout('V2') }));
  assert.equal(readPlan(store, now), null);
  const schedule = readSchedule(store, now);
  assert.equal(schedule.days[0], null);
  assert.equal(schedule.days[1].plan.grade, 'V2');
  assert.deepEqual(readCalendar(store)[date], hang);
  assert.throws(() => schedulePlan(store, ['2026-03-09'], hang), /Hangboard/);
  assert.throws(() => reschedulePlan(store, date, '2026-03-09', 'move'), /Hangboard/);
  clearScheduledPlan(store, date);
  assert.equal(Object.hasOwn(readCalendar(store), date), false);
});

test('legacy Hangboard one-offs fall through to active program days and climbing defaults', () => {
  const store = storage(), date = '2026-03-07', now = new Date(2026, 2, 7, 12).getTime();
  const hang = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 5, reps: 2 }], rounds: 1 };
  const programPlan = scheduledWorkout('V4');
  const program = { name: 'Climb block', description: '', weeks: [{ goal: '', days: [{ name: 'Routes', plan: programPlan }, ...Array(6).fill(null)] }] };
  startProgram(store, program, date);
  store.setItem(calendarKey, JSON.stringify({ [date]: hang }));
  assert.deepEqual(readPlan(store, now), programPlan);
  assert.deepEqual(readSchedule(store, now).days[0], { name: 'Routes', plan: programPlan, week: 1, goal: '' });

  leaveProgram(store);
  store.setItem(planKey, JSON.stringify(scheduledWorkout('V5')));
  assert.deepEqual(readPlan(store, now), scheduledWorkout('V5'));
  assert.equal(readSchedule(store, now).days[0], null);
});

test('legacy Hangboard program days suppress the default and remain visibly unavailable', () => {
  const store = storage(), date = '2026-03-07', now = new Date(2026, 2, 7, 12).getTime();
  const hang = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 5, reps: 2 }], rounds: 1 };
  const program = { name: 'Hang block', description: '', weeks: [{ goal: '', days: [{ name: 'Holds', plan: hang }, ...Array(6).fill(null)] }] };
  store.setItem(planKey, JSON.stringify(scheduledWorkout('V5')));
  startProgram(store, program, date);
  assert.equal(readPlan(store, now), null);
  const slot = readSchedule(store, now).days[0];
  assert.ok(slot && !Object.hasOwn(slot, 'plan'));
});

test('reschedule move uses exactly one calendar write at full capacity and supports explicit replacement', () => {
  const { store, writes } = rescheduleFixture();
  const dates = Array.from({ length: 16 }, (_, i) => shiftDay(firstDate, i));
  schedulePlan(store, dates, scheduledWorkout('V2'));
  const unrelated = scheduledSnapshot(store).slice(1);
  writes.length = 0;
  reschedulePlan(store, firstDate, '1999-01-01', 'move');
  assert.deepEqual(writes, [calendarKey]);
  let calendar = readCalendar(store);
  assert.equal(Object.keys(calendar).length, 16); assert.equal(calendar[firstDate], undefined);
  assert.deepEqual(calendar['1999-01-01'], scheduledWorkout('V2'));
  const before = store.getItem(calendarKey);
  assert.throws(() => reschedulePlan(store, '1999-01-01', '1999-01-02', 'copy'), /16 dates/);
  assert.equal(store.getItem(calendarKey), before);
  schedulePlan(store, [dates[1]], scheduledWorkout('V5')); writes.length = 0;
  reschedulePlan(store, '1999-01-01', dates[1], 'move');
  assert.deepEqual(writes, [calendarKey]); calendar = readCalendar(store);
  assert.equal(Object.keys(calendar).length, 15); assert.equal(calendar['1999-01-01'], undefined);
  assert.deepEqual(calendar[dates[1]], scheduledWorkout('V2'));
  assert.deepEqual(scheduledSnapshot(store).slice(1), unrelated);
});

test('program swap exchanges workout and rest or open days across weeks without moving goals or templates', () => {
  const { store, writes, program } = rescheduleFixture();
  const originalTemplate = store.getItem(programsKey), originalDefault = store.getItem(planKey);
  reschedulePlan(store, firstDate, shiftDay(firstDate, 7), 'swap');
  assert.deepEqual(writes, [activeProgramKey]);
  let active = readActive(store);
  assert.equal(active.program.weeks[0].days[0].name, 'Second');
  assert.equal(active.program.weeks[1].days[0].name, 'First');
  assert.deepEqual(active.program.weeks.map(week => week.goal), ['Build', 'Recover']);
  reschedulePlan(store, shiftDay(firstDate, 1), shiftDay(firstDate, 8), 'swap');
  active = readActive(store);
  assert.equal(active.program.weeks[0].days[1], null);
  assert.deepEqual(active.program.weeks[1].days[1], { name: 'Rest' });
  assert.equal(active.program.name, program.name); assert.equal(active.program.description, program.description);
  assert.equal(active.start, firstDate);
  assert.equal(store.getItem(calendarKey), undefined);
  assert.equal(store.getItem(programsKey), originalTemplate); assert.equal(store.getItem(planKey), originalDefault);
  assert.equal(store.getItem('unrelated'), 'untouched');
});

test('rescheduling validates dates, action, current source and one-off conflicts before any write', () => {
  const { store, writes } = rescheduleFixture();
  for (const args of [[firstDate, firstDate, 'copy'], ['2026-02-30', firstDate, 'copy'],
    [firstDate, 'bad', 'move'], [null, firstDate, 'swap'], [firstDate, shiftDay(firstDate, 1), 'delete'],
    [firstDate, shiftDay(firstDate, 1), 'move'], [shiftDay(firstDate, 2), shiftDay(firstDate, 3), 'swap'],
    [firstDate, shiftDay(firstDate, -1), 'swap'], [firstDate, shiftDay(firstDate, 14), 'swap']]) {
    const before = scheduledSnapshot(store); writes.length = 0;
    assert.throws(() => reschedulePlan(store, ...args));
    assert.deepEqual(writes, []); assert.deepEqual(scheduledSnapshot(store), before);
  }
  for (const date of [firstDate, shiftDay(firstDate, 7)]) {
    schedulePlan(store, [date], scheduledWorkout('V6')); writes.length = 0;
    const before = scheduledSnapshot(store);
    assert.throws(() => reschedulePlan(store, firstDate, shiftDay(firstDate, 7), 'swap'), /one-off/);
    assert.deepEqual(writes, []); assert.deepEqual(scheduledSnapshot(store), before);
    clearScheduledPlan(store, date);
  }
});

test('copy and move one-offs remain usable with damaged active program while program operations fail safely', () => {
  const { store, writes } = rescheduleFixture();
  schedulePlan(store, [firstDate], scheduledWorkout('V3'));
  store.setItem(activeProgramKey, '{broken'); const broken = store.getItem(activeProgramKey);
  reschedulePlan(store, firstDate, '2026-03-08', 'copy');
  reschedulePlan(store, '2026-03-08', '2026-03-09', 'move');
  assert.deepEqual(readCalendar(store)['2026-03-09'], scheduledWorkout('V3'));
  assert.equal(store.getItem(activeProgramKey), broken);
  for (const action of ['copy', 'swap']) {
    const before = scheduledSnapshot(store); writes.length = 0;
    assert.throws(() => reschedulePlan(store, '2026-03-10', '2026-03-11', action));
    assert.deepEqual(writes, []); assert.deepEqual(scheduledSnapshot(store), before);
  }
});

test('reschedule storage failures propagate, ignored writes fail readback and pre-write errors preserve source', () => {
  for (const action of ['copy', 'move', 'swap']) {
    const { store } = rescheduleFixture();
    if (action !== 'swap') schedulePlan(store, [firstDate], scheduledWorkout('V3'));
    const before = scheduledSnapshot(store);
    const throwing = { ...store, setItem() { throw Error('Storage unavailable'); } };
    assert.throws(() => reschedulePlan(throwing, firstDate, '2026-03-08', action), /Storage unavailable/);
    assert.deepEqual(scheduledSnapshot(store), before);
    const ignored = { ...store, setItem() {} };
    assert.throws(() => reschedulePlan(ignored, firstDate, '2026-03-08', action), /could not be verified/);
    assert.deepEqual(scheduledSnapshot(store), before);
    const unreadable = { ...store, getItem() { throw Error('Read unavailable'); } };
    assert.throws(() => reschedulePlan(unreadable, firstDate, '2026-03-08', action), /Read unavailable/);
    assert.deepEqual(scheduledSnapshot(store), before);
  }
});

test('reschedule operations preserve readPlan and 14-day sync parity across local DST dates', () => {
  const { store } = rescheduleFixture();
  reschedulePlan(store, firstDate, '2026-03-09', 'copy');
  reschedulePlan(store, '2026-03-09', '2026-03-10', 'move');
  reschedulePlan(store, firstDate, '2026-03-08', 'swap');
  const now = new Date(2026, 2, 7, 12).getTime(), schedule = readSchedule(store, now);
  assert.equal(schedule.start, firstDate); assert.equal(schedule.days.length, 14);
  for (let i = 0; i < 14; i++) {
    const day = schedule.days[i];
    const current = readPlan(store, new Date(2026, 2, 7 + i, 12).getTime());
    assert.deepEqual(current, day ? day.plan || null : scheduledWorkout('V0'));
  }
  assert.deepEqual(schedule.days[0], { name: 'Rest', week: 1, goal: 'Build' });
  assert.deepEqual(schedule.days[1].plan, scheduledWorkout('V2'));
  assert.deepEqual(schedule.days[3], { name: 'Scheduled workout', plan: scheduledWorkout('V2') });
  assert.equal(schedule.days[7].week, 2); assert.equal(schedule.days[7].goal, 'Recover');
});


function linkedSession() {
  const s = session(5000, 'Outdoor', '5.10a'); s.attempts[0].discipline = 'rock';
  Object.assign(s.attempts[0], { pitchCount: 2, routeName: 'Different pitches', point: { lat: 37, lon: -122 },
    guidePitches: [{ discipline: 'rock', system: 'YDS', grade: '5.8' }, { discipline: 'rock', system: 'YDS', grade: '5.10a' }] });
  return s;
}

test('phone pitch grades project canonical ordered guides and hardest grade without changing the watch original', () => {
  const store = storage(), s = linkedSession(), key = attemptKey(s, 0);
  const original = JSON.stringify(s);
  saveClimb(store, s);
  editAttempt(store, s.startedAt, key, { grade: '5.12b', beta: 'High feet' });
  const labels = ['5.9', '5.11a'];
  editAttempt(store, s.startedAt, key, { pitchGrades: labels });
  labels[0] = '5.15a';
  let entry = readHistory(store)[0], a = entry.session.attempts[0];
  assert.equal(a.grade, '5.11a');
  assert.deepEqual(a.guidePitches, [{ discipline: 'rock', system: 'YDS', grade: '5.9' }, { discipline: 'rock', system: 'YDS', grade: '5.11a' }]);
  assert.equal(a.pitchGrades, undefined);
  assert.equal(a.beta, 'High feet');
  assert.deepEqual(routeCatalog([entry])[0].pitches, a.guidePitches);
  assert.equal(getTotals(entry.session, s.finishedAt).pitches, 2);
  assert.equal(aggregate([entry]).hardest.YDS, '5.11a');
  const saved = JSON.parse(store.getItem(historyKey))[0];
  assert.deepEqual(saved.session, s);
  assert.deepEqual(saved.edits[key].pitchGrades, ['5.9', '5.11a']);
  assert.equal(saved.edits[key].grade, '5.12b');
  assert.equal(saved.edits[key].guidePitches, undefined);
  assert.equal(JSON.stringify(s), original);
  editAttempt(store, s.startedAt, key, { pitchGrades: null });
  entry = readHistory(store)[0];
  assert.equal(entry.session.attempts[0].grade, '5.12b');
  assert.deepEqual(entry.session.attempts[0].guidePitches, s.attempts[0].guidePitches);
  assert.equal(entry.edits[key].pitchGrades, undefined);
  assert.equal(entry.edits[key].beta, 'High feet');
  assert.deepEqual(routeCatalog([entry])[0].pitches, s.attempts[0].guidePitches, 'raw guide behavior remains independent of summary grade');
});

test('pitch grades respect effective linked count, lock only grade/count and survive exclusion restore and reset', () => {
  const store = storage(), s = linkedSession(), key = attemptKey(s, 0);
  saveClimb(store, s);
  editAttempt(store, s.startedAt, key, { pitchCount: 3 });
  editAttempt(store, s.startedAt, key, { pitchGrades: ['5.7', '5.10a', '5.9'] });
  for (const changes of [{ grade: '5.12a' }, { pitchCount: 2 }]) {
    const before = store.getItem(historyKey);
    assert.throws(() => editAttempt(store, s.startedAt, key, changes), /Clear pitch grades/);
    assert.equal(store.getItem(historyKey), before);
  }
  editAttempt(store, s.startedAt, key, { style: 'Repeat', beta: 'Keep beta', falls: 2, ascentM: 12, excluded: true });
  assert.equal(readHistory(store)[0].session.attempts.length, 0);
  saveClimb(store, s);
  editAttempt(store, s.startedAt, key, { excluded: false });
  let entry = readHistory(store)[0];
  assert.equal(getTotals(entry.session, s.finishedAt).pitches, 3);
  assert.deepEqual(routeCatalog([entry])[0].pitches.map(p => p.grade), ['5.7', '5.10a', '5.9']);
  assert.equal(entry.session.attempts[0].falls, 2);
  editAttempt(store, s.startedAt, key, { pitchGrades: null });
  assert.equal(readHistory(store)[0].session.attempts[0].pitchCount, 3);
  resetAttempt(store, s.startedAt, key);
  entry = readHistory(store)[0];
  assert.deepEqual(entry.edits, {});
  assert.deepEqual(entry.session, s);
});

test('invalid pitch edits never write and require a unique active non-excluded Outdoor group', () => {
  const store = storage(), s = linkedSession(), key = attemptKey(s, 0);
  saveClimb(store, s);
  let writes = 0;
  const checked = { ...store, setItem(k, v) { writes++; store.setItem(k, v); } };
  for (const pitchGrades of [undefined, [], ['5.8'], ['5.8', '5.9', '5.10a'], ['V2', 'V3'], ['5.8', null],
    { 0: '5.8', 1: '5.9', length: 2 }, ['5.8', '5.16a'], Array(2)]) {
    assert.throws(() => editAttempt(checked, s.startedAt, key, { pitchGrades }));
  }
  assert.throws(() => editAttempt(checked, s.startedAt, key, { pitchGrades: ['5.8', '5.9'], beta: 'No combined edit' }));
  assert.throws(() => editAttempt(checked, s.startedAt, 'missing', { pitchGrades: ['5.8', '5.9'] }));
  assert.equal(writes, 0);
  for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    const other = { ...s, mode };
    saveClimb(store, other);
    assert.throws(() => editAttempt(checked, s.startedAt, key, { pitchGrades: ['5.8', '5.9'] }));
  }
  saveClimb(store, s);
  editAttempt(store, s.startedAt, key, { excluded: true });
  assert.throws(() => editAttempt(checked, s.startedAt, key, { pitchGrades: ['5.8', '5.9'] }));
  assert.throws(() => editAttempt(checked, s.startedAt, key, { pitchGrades: null }));
  resetAttempt(store, s.startedAt, key);
  editAttempt(store, s.startedAt, key, { pitchCount: 1 });
  assert.throws(() => editAttempt(checked, s.startedAt, key, { pitchGrades: ['5.8'] }));
  editAttempt(store, s.startedAt, key, { pitchCount: 65 });
  assert.throws(() => editAttempt(checked, s.startedAt, key, { pitchGrades: Array(65).fill('5.8') }));
  assert.equal(writes, 0);
  editAttempt(store, s.startedAt, key, { pitchCount: 64 });
  editAttempt(store, s.startedAt, key, { pitchGrades: Array(64).fill('5.8') });
  assert.equal(readHistory(store)[0].session.attempts[0].guidePitches.length, 64);
  const duplicate = { ...s, attempts: [s.attempts[0], { ...s.attempts[0] }] };
  saveClimb(store, duplicate);
  assert.throws(() => editAttempt(checked, s.startedAt, key, { pitchGrades: ['5.8', '5.9'] }), /ambiguous/);
  saveClimb(store, s);
  deleteActivity(store, s.startedAt, s.finishedAt, 10000);
  assert.throws(() => editAttempt(checked, s.startedAt, key, { pitchGrades: ['5.8', '5.9'] }, 10000), /trash/);
});

test('malformed and mismatched stored pitch lists disappear on projection and writes while other edits survive', () => {
  for (const pitchGrades of [null, '5.8', ['5.8'], ['5.8', 'V2'], ['5.8', '5.9', '5.10a']]) {
    const store = storage(), s = linkedSession(), key = attemptKey(s, 0);
    saveClimb(store, s);
    const raw = JSON.parse(store.getItem(historyKey));
    raw[0].edits[key] = { system: 'YDS', discipline: 'rock', grade: '5.12a', beta: 'Kept', pitchGrades };
    store.setItem(historyKey, JSON.stringify(raw));
    const before = store.getItem(historyKey), entry = readHistory(store)[0];
    assert.equal(entry.edits[key].pitchGrades, undefined);
    assert.equal(entry.session.attempts[0].grade, '5.12a');
    assert.equal(entry.session.attempts[0].beta, 'Kept');
    assert.equal(store.getItem(historyKey), before, 'projection does not rewrite original history');
    editAttempt(store, s.startedAt, key, { falls: 3 });
    assert.equal(JSON.parse(store.getItem(historyKey))[0].edits[key].pitchGrades, undefined);
    assert.equal(readHistory(store)[0].session.attempts[0].falls, 3);
  }
});

test('compatible raw resync retains pitch overrides but raw route/count/mode/ordered-guide changes drop only the list', () => {
  const changes = [s => { s.mode = 'Indoor'; }, s => { s.attempts[0].routeIndex++; },
    s => { s.attempts[0].pitchCount = 3; }, s => { s.attempts[0].guidePitches.reverse(); },
    s => { s.attempts[0].guidePitches[0].grade = '5.7'; }, s => { delete s.attempts[0].guidePitches; }];
  for (const change of changes) {
    const store = storage(), s = linkedSession(), key = attemptKey(s, 0);
    saveClimb(store, s);
    editAttempt(store, s.startedAt, key, { grade: '5.12a', beta: 'Retained', pitchCount: 2 });
    editAttempt(store, s.startedAt, key, { pitchGrades: ['5.9', '5.11a'] });
    const same = structuredClone(s);
    same.attempts[0].grade = '5.10b';
    same.attempts[0].falls = 1;
    saveClimb(store, same);
    assert.deepEqual(readHistory(store)[0].edits[key].pitchGrades, ['5.9', '5.11a']);
    change(same);
    saveClimb(store, same);
    const entry = readHistory(store)[0];
    assert.equal(entry.edits[key].pitchGrades, undefined);
    assert.equal(entry.edits[key].grade, '5.12a');
    assert.equal(entry.edits[key].beta, 'Retained');
    assert.equal(entry.edits[key].pitchCount, 2);
  }
});

test('manual groups can receive a phone list without fabricating one in the watch original', () => {
  const store = storage(), s = linkedSession(), key = attemptKey(s, 0);
  delete s.attempts[0].guidePitches;
  saveClimb(store, s);
  assert.deepEqual(routeCatalog(readHistory(store)), []);
  editAttempt(store, s.startedAt, key, { pitchGrades: ['5.9', '5.8'] });
  saveClimb(store, s);
  assert.deepEqual(routeCatalog(readHistory(store))[0].pitches.map(p => p.grade), ['5.9', '5.8']);
  assert.equal(JSON.parse(store.getItem(historyKey))[0].session.attempts[0].guidePitches, undefined);
  editAttempt(store, s.startedAt, key, { pitchGrades: null });
  assert.deepEqual(routeCatalog(readHistory(store)), []);
});

test('pitch edit storage must read back exactly without claiming rollback after failed verification', () => {
  for (const failure of ['silent', 'truncate', 'throw', 'read', 'changed']) {
    const store = storage(), s = linkedSession(), key = attemptKey(s, 0);
    saveClimb(store, s);
    const before = store.getItem(historyKey);
    let writes = 0;
    const checked = { ...store, getItem(k) {
      if (writes && failure === 'read') throw Error('Read unavailable');
      return store.getItem(k);
    }, setItem(k, value) {
      writes++;
      if (failure === 'silent') return;
      if (failure === 'throw') throw Error('Full');
      store.setItem(k, failure === 'truncate' ? value.slice(0, -4) : value);
      if (failure === 'changed') {
        const update = JSON.parse(store.getItem(k));
        update[0].notes = 'Concurrent note';
        store.setItem(k, JSON.stringify(update));
      }
    } };
    assert.throws(() => editAttempt(checked, s.startedAt, key, { pitchGrades: ['5.8', '5.9'] }), failure === 'throw' ? /Full/ : /could not be verified/);
    assert.equal(writes, 1, 'no retry or dishonest rollback');
    if (failure === 'silent' || failure === 'throw') assert.equal(store.getItem(historyKey), before);
    else assert.notEqual(store.getItem(historyKey), before);
    if (failure === 'read' || failure === 'changed') assert.deepEqual(readHistory(store)[0].edits[key].pitchGrades, ['5.8', '5.9']);
  }
  const store = storage(), s = linkedSession(), key = attemptKey(s, 0);
  saveClimb(store, s);
  editAttempt(store, s.startedAt, key, { pitchGrades: ['5.8', '5.9'] });
  assert.throws(() => editAttempt({ ...store, setItem() {} }, s.startedAt, key, { pitchGrades: null }), /could not be verified/);
  assert.deepEqual(readHistory(store)[0].edits[key].pitchGrades, ['5.8', '5.9']);
});


test('invalid pitch edit never prunes expired trash or revives an expired activity', () => {
  const store = storage(), s = linkedSession(), key = attemptKey(s, 0), now = 10000 + 30 * 24 * 60 * 60 * 1000;
  saveClimb(store, s, 10000);
  deleteActivity(store, s.startedAt, s.finishedAt, 10000);
  const before = store.getItem(historyKey);
  assert.throws(() => editAttempt(store, s.startedAt, key, { pitchGrades: ['5.8', '5.9'] }, now), /no longer retained/);
  assert.equal(store.getItem(historyKey), before);
});


test('phone pitch labels use the attempt Outdoor discipline and scale for canonical guides', () => {
  for (const [discipline, system, labels] of [['rock', 'UIAA', ['IV', 'V']], ['ice', 'Ice', ['WI2', 'WI4']],
    ['mixed', 'Mixed', ['M2', 'M5']], ['alpine', 'Alpine', ['PD', 'D']], ['aid', 'Aid', ['A1', 'A3']]]) {
    const store = storage(), s = linkedSession(), key = attemptKey(s, 0);
    Object.assign(s.attempts[0], { discipline, system, grade: labels[1] });
    delete s.attempts[0].guidePitches;
    saveClimb(store, s);
    editAttempt(store, s.startedAt, key, { pitchGrades: labels });
    const a = readHistory(store)[0].session.attempts[0];
    assert.equal(a.grade, labels[1]);
    assert.deepEqual(a.guidePitches, labels.map(grade => ({ discipline, system, grade })));
    const before = store.getItem(historyKey);
    assert.throws(() => editAttempt(store, s.startedAt, key, { pitchGrades: ['V2', 'V3'] }));
    assert.equal(store.getItem(historyKey), before);
  }
});


test('watch effort sync strips ratings into metadata in all modes without mutating payloads or read writes', () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
    const store = storage(), writes = [];
    const checked = { ...store, setItem(key, value) { writes.push(key); return store.setItem(key, value); } };
    const s = finishSession(createSession(mode, 1000), 61000);
    for (const rpe of [0, 10, 4]) {
      const payload = Object.freeze({ ...s, rpe }), before = JSON.stringify(payload);
      writes.length = 0; saveClimb(checked, payload, CLOCK);
      assert.deepEqual(writes, [historyKey]); assert.equal(JSON.stringify(payload), before);
      const raw = JSON.parse(store.getItem(historyKey))[0];
      assert.equal(raw.watchEffort, rpe); assert.equal(Object.hasOwn(raw, 'effort'), false);
      assert.equal(Object.hasOwn(raw, 'effortSource'), false); assert.deepEqual(raw.session, s);
      writes.length = 0;
      const entry = readHistory(checked, CLOCK)[0];
      assert.equal(entry.effort, rpe); assert.equal(entry.watchEffort, rpe); assert.equal(entry.effortSource, 'watch');
      assert.equal(sessionLoad(entry), rpe); assert.deepEqual(writes, []);
      assert.doesNotMatch(JSON.stringify(entry.session), /"(?:rpe|effort|effortSource|watchEffort)":/);
    }
    saveClimb(checked, s, CLOCK);
    const entry = readHistory(checked, CLOCK)[0];
    assert.equal(Object.hasOwn(entry, 'effort'), false); assert.equal(Object.hasOwn(entry, 'watchEffort'), false);
    assert.equal(Object.hasOwn(entry, 'effortSource'), false);
    setEffort(store, s.startedAt, 2.5, CLOCK);
    assert.equal(readHistory(store, CLOCK)[0].effortSource, 'phone');
    setEffort(store, s.startedAt, '', CLOCK);
    assert.equal(readHistory(store, CLOCK)[0].effortSource, 'cleared');
    useWatchEffort(store, s.startedAt, CLOCK);
    assert.equal(readHistory(store, CLOCK)[0].effortSource, undefined);
  }
});

test('malformed or inherited watch rpe rejects before reads or expired-trash pruning', () => {
  const store = storage(), s = session(1000);
  const before = JSON.stringify([{ session: session(2000), deletedAt: CLOCK - LIFE }]);
  store.setItem(historyKey, before);
  let reads = 0, writes = 0;
  const checked = { getItem(key) { reads++; return store.getItem(key); }, setItem(key, raw) { writes++; store.setItem(key, raw); } };
  for (const rpe of [undefined, null, '', '0', false, true, -1, 11, 4.5, NaN, Infinity, [], {}, new Number(4)]) {
    assert.throws(() => saveClimb(checked, { ...s, rpe }, CLOCK), /Watch effort/);
  }
  assert.throws(() => saveClimb(checked, Object.assign(Object.create({ rpe: 4 }), s), CLOCK), /Watch effort/);
  assert.equal(reads, 0); assert.equal(writes, 0); assert.equal(store.getItem(historyKey), before);
});

test('phone fractional override and explicit clear survive repeated sync until use watch resets them', () => {
  const store = storage(), s = session(1000);
  saveClimb(store, { ...s, rpe: 5 }, CLOCK);
  setEffort(store, 1000, '7.5', CLOCK);
  saveClimb(store, { ...s, rpe: 2 }, CLOCK);
  let entry = readHistory(store, CLOCK)[0];
  assert.equal(entry.effort, 7.5); assert.equal(entry.effortSource, 'phone'); assert.equal(entry.watchEffort, 2);
  saveClimb(store, s, CLOCK); assert.equal(readHistory(store, CLOCK)[0].effort, 7.5);
  useWatchEffort(store, 1000, CLOCK);
  entry = readHistory(store, CLOCK)[0]; assert.equal(entry.effort, undefined); assert.equal(entry.effortSource, undefined);
  saveClimb(store, { ...s, rpe: 0 }, CLOCK);
  assert.equal(readHistory(store, CLOCK)[0].effort, 0);
  for (const blank of ['', '  ', null, undefined]) {
    setEffort(store, 1000, blank, CLOCK); saveClimb(store, { ...s, rpe: 9 }, CLOCK);
    entry = readHistory(store, CLOCK)[0];
    assert.equal(entry.effort, undefined); assert.equal(entry.effortSource, 'cleared'); assert.equal(entry.watchEffort, 9);
    assert.equal(sessionLoad(entry), null);
    const raw = JSON.parse(store.getItem(historyKey))[0];
    assert.equal(raw.effortCleared, true); assert.equal(Object.hasOwn(raw, 'effort'), false);
    useWatchEffort(store, 1000, CLOCK); assert.equal(readHistory(store, CLOCK)[0].effort, 9);
  }
  setEffort(store, 1000, 0, CLOCK); entry = readHistory(store, CLOCK)[0];
  assert.equal(entry.effort, 0); assert.equal(entry.effortSource, 'phone'); assert.equal(entry.effortCleared, undefined);
  useWatchEffort(store, 1000, CLOCK); saveClimb(store, { ...s, rpe: 3 }, CLOCK);
  assert.equal(readHistory(store, CLOCK)[0].effort, 3);
});

test('clearing before a watch rating arrives suppresses future values and reset works without one', () => {
  const store = storage(), s = session(1000);
  saveClimb(store, s, CLOCK); setEffort(store, 1000, '', CLOCK);
  assert.equal(readHistory(store, CLOCK)[0].effortSource, 'cleared');
  saveClimb(store, { ...s, rpe: 4 }, CLOCK); assert.equal(readHistory(store, CLOCK)[0].effort, undefined);
  saveClimb(store, s, CLOCK); useWatchEffort(store, 1000, CLOCK);
  const raw = JSON.parse(store.getItem(historyKey))[0];
  assert.equal(Object.hasOwn(raw, 'effortCleared'), false); assert.equal(Object.hasOwn(raw, 'effort'), false);
  saveClimb(store, { ...s, rpe: 4 }, CLOCK); assert.equal(readHistory(store, CLOCK)[0].effortSource, 'watch');
  assert.throws(() => useWatchEffort(store, 999, CLOCK), /retained/);
});

test('corrupted effort metadata is ignored in projection without rewriting raw history', () => {
  const store = storage(), s = session(1000);
  for (const effort of [null, '8', false, -1, 11, {}, []]) {
    const raw = JSON.stringify([{ session: s, effort, watchEffort: 4 }]); store.setItem(historyKey, raw);
    const entry = readHistory(store, CLOCK)[0];
    assert.equal(entry.effort, 4); assert.equal(entry.effortSource, 'watch'); assert.equal(store.getItem(historyKey), raw);
  }
  for (const watchEffort of [null, '8', false, -1, 11, 4.5, {}, []]) {
    const raw = JSON.stringify([{ session: s, watchEffort, effortSource: 'watch' }]); store.setItem(historyKey, raw);
    const entry = readHistory(store, CLOCK)[0];
    assert.equal(Object.hasOwn(entry, 'effort'), false); assert.equal(Object.hasOwn(entry, 'watchEffort'), false);
    assert.equal(Object.hasOwn(entry, 'effortSource'), false); assert.equal(store.getItem(historyKey), raw);
  }
  store.setItem(historyKey, JSON.stringify([{ session: s, effort: 0, watchEffort: 'bad' }]));
  assert.equal(readHistory(store, CLOCK)[0].effortSource, 'phone');
  store.setItem(historyKey, JSON.stringify([{ session: s, effortCleared: 'true', watchEffort: 6 }]));
  assert.equal(readHistory(store, CLOCK)[0].effort, 6);
});

test('imported activities keep phone-only effort and cannot enable watch fallback', () => {
  const store = storage(); importActivities(store, batch(importedRow(CLOCK)), CLOCK + 100000);
  setEffort(store, CLOCK, 2.5, CLOCK + 100000);
  assert.equal(readHistory(store, CLOCK + 100000)[0].effortSource, 'phone');
  setEffort(store, CLOCK, '', CLOCK + 100000);
  let raw = JSON.parse(store.getItem(historyKey));
  assert.equal(Object.hasOwn(raw[0], 'effortCleared'), false);
  raw[0].watchEffort = 8; raw[0].effortCleared = true;
  store.setItem(historyKey, JSON.stringify(raw));
  const before = store.getItem(historyKey), entry = readHistory(store, CLOCK + 100000)[0];
  assert.equal(entry.effort, undefined); assert.equal(entry.effortSource, undefined); assert.equal(entry.watchEffort, undefined);
  assert.equal(entry.effortCleared, undefined);
  assert.throws(() => useWatchEffort(store, CLOCK, CLOCK + 100000), /Imported/);
  assert.equal(store.getItem(historyKey), before);
});

test('rating metadata composes with crop edits exclusions and trash restoration without raw session duplication', () => {
  const store = storage(), s = finalDescent(), key = attemptKey(s, 0);
  saveClimb(store, { ...s, rpe: 6 }, CLOCK); setEffort(store, s.startedAt, 7.5, CLOCK);
  setSessionNotes(store, s.startedAt, 'Kept note', CLOCK);
  setActivity(store, s.startedAt, { title: 'Kept title', trainingExcluded: true }, CLOCK);
  editAttempt(store, s.startedAt, key, { excluded: true, beta: 'Keep beta' }, CLOCK);
  cropEntry(store, s.startedAt, s.finishedAt, 14500, CLOCK);
  deleteActivity(store, s.startedAt, 14500, CLOCK);
  assert.equal(readHistory(store, CLOCK).length, 0);
  const deleted = readDeleted(store, CLOCK)[0];
  assert.equal(deleted.effort, 7.5); assert.equal(deleted.effortSource, 'phone');
  const before = store.getItem(historyKey);
  assert.throws(() => useWatchEffort(store, s.startedAt, CLOCK), /trash/);
  assert.equal(store.getItem(historyKey), before);
  restoreActivity(store, s.startedAt, deleted.deletedAt, CLOCK + 1);
  useWatchEffort(store, s.startedAt, CLOCK + 1);
  saveClimb(store, { ...s, rpe: 8 }, CLOCK + 1);
  const entry = readHistory(store, CLOCK + 1)[0];
  assert.equal(entry.effort, 8); assert.equal(entry.effortSource, 'watch'); assert.equal(entry.notes, 'Kept note');
  assert.equal(entry.title, 'Kept title'); assert.equal(entry.trainingExcluded, true);
  assert.equal(entry.session.finishedAt, 14500); assert.equal(entry.excluded[0].attempt.beta, 'Keep beta');
  assert.equal(entry.session.attempts.length, 1);
  const raw = store.getItem(historyKey);
  assert.equal((raw.match(/"trace":/g) || []).length, 1); assert.doesNotMatch(raw, /"rpe":/);
  assert.equal(sessionLoad(entry), 8 * (entry.session.finishedAt - entry.session.startedAt) / 60000);
  setEffort(store, s.startedAt, '', CLOCK + 2);
  deleteActivity(store, s.startedAt, 14500, CLOCK + 2);
  assert.equal(readDeleted(store, CLOCK + 2)[0].effortSource, 'cleared');
  restoreActivity(store, s.startedAt, CLOCK + 2, CLOCK + 3);
  assert.equal(readHistory(store, CLOCK + 3)[0].effortSource, 'cleared');
});

test('rating projection does not add writes and reset prunes expiry with its one existing writer', () => {
  const store = storage(), s = session(1000); let writes = 0;
  const checked = { ...store, setItem(key, value) { writes++; store.setItem(key, value); } };
  saveClimb(checked, { ...s, rpe: 3 }, CLOCK); assert.equal(writes, 1);
  readHistory(checked, CLOCK); readHistory(checked, CLOCK); assert.equal(writes, 1);
  setEffort(checked, 1000, '', CLOCK); assert.equal(writes, 2);
  const rows = JSON.parse(store.getItem(historyKey)); rows.push({ session: session(2000), deletedAt: CLOCK - LIFE });
  store.setItem(historyKey, JSON.stringify(rows));
  useWatchEffort(checked, 1000, CLOCK); assert.equal(writes, 3);
  assert.equal(JSON.parse(store.getItem(historyKey)).length, 1);
  assert.equal(readHistory(checked, CLOCK)[0].effort, 3); assert.equal(writes, 3);
  const fail = { ...store, setItem() { throw Error('Storage unavailable'); } };
  assert.throws(() => useWatchEffort(fail, 1000, CLOCK), /Storage unavailable/);
});


const distributionRange = [100, 120, 140, 160, 180, 200];
const zoneAt = (year, month, day, hour = 10) => new Date(year, month - 1, day, hour).getTime();
function zoneEntry(startedAt, ms = [1000, 2000, 3000, 4000, 5000], extra = {}) {
  return { session: { mode: 'Outdoor', phase: 'finished', startedAt, finishedAt: startedAt + 60000, pausedMs: 0, attempts: [],
    hrZones: { range: distributionRange.slice(), ms: ms.slice() }, hrCoverageMs: ms.reduce((sum, value) => sum + value, 0) + 5000, ...extra } };
}
function splitZones(midnight) {
  const startedAt = midnight - 30000;
  return zoneEntry(startedAt, [10000, 20000, 0, 0, 0], { finishedAt: midnight + 30000, hrCoverageMs: 60000,
    hrDays: [[startedAt, 0, 0, 0, 0, 0, 0], [midnight, 30000, 10000, 0, 0, 0, 0]] });
}

test('zone distribution distinguishes eligibility, known below-zone zero load and missing measurements with detached output', () => {
  const first = zoneEntry(zoneAt(2026, 6, 15, 10));
  const zero = zoneEntry(zoneAt(2026, 6, 15, 11), [0, 0, 0, 0, 0], { hrCoverageMs: 3000 });
  const missing = zoneEntry(zoneAt(2026, 6, 15, 12)); delete missing.session.hrZones;
  const history = [first, zero, missing], before = JSON.stringify(history), now = zoneAt(2026, 6, 15, 15);
  const result = zoneDistribution(history, 'all', 'all', now);
  assert.deepEqual(Object.keys(result), ['eligible', 'measured', 'fallback', 'legacy', 'ms', 'belowMs', 'totalMs', 'starts', 'groups']);
  assert.deepEqual(result, { eligible: 3, measured: 2, fallback: 0, legacy: 0,
    ms: [1000, 2000, 3000, 4000, 5000], belowMs: 8000, totalMs: 23000, starts: distributionRange.slice(0, 5),
    groups: [{ starts: distributionRange.slice(0, 5), ms: [1000, 2000, 3000, 4000, 5000], belowMs: 8000, totalMs: 23000, measured: 2, legacy: 0 }] });
  assert.notEqual(result.ms, result.groups[0].ms);
  assert.notEqual(result.starts, result.groups[0].starts);
  result.groups[0].starts[0] = 1; result.groups[0].ms[0] = 999; result.ms[1] = 999; result.starts[1] = 1;
  assert.equal(JSON.stringify(history), before);
  assert.equal(zoneDistribution(history, 'all', 'all', now).ms[0], 1000);
  const empty = zoneDistribution([], 'all', 'all', now);
  assert.deepEqual(empty, { eligible: 0, measured: 0, fallback: 0, legacy: 0, ms: [0, 0, 0, 0, 0], belowMs: 0, totalMs: 0, starts: null, groups: [] });
});

test('zone distribution shares period lower bounds, inclusive custom intersections and rollover without changing aggregate keys', () => {
  const history = [zoneEntry(zoneAt(2026, 1, 1)), zoneEntry(zoneAt(2026, 12, 27)), zoneEntry(zoneAt(2026, 12, 31)), zoneEntry(zoneAt(2027, 1, 1))];
  const now = zoneAt(2027, 1, 1, 15);
  for (const [period, count] of [['all', 4], ['week', 2], ['month', 1], ['year', 1]]) {
    assert.equal(zoneDistribution(history, period, 'all', now).eligible, count);
    assert.equal(aggregate(history, period, 'all', now).entries.length, count);
  }
  const range = { from: '2026-01-01', to: '2026-12-31' }, before = JSON.stringify(range);
  assert.equal(zoneDistribution(history, 'week', 'all', now, range).measured, 1);
  assert.equal(zoneDistribution(history, 'year', 'all', now, range).eligible, 0);
  assert.equal(zoneDistribution(history, 'all', 'all', now, { from: '', to: '2026-12-27' }).measured, 2);
  assert.equal(zoneDistribution(history, 'all', 'all', now, { from: '2026-12-31' }).measured, 2);
  assert.equal(JSON.stringify(range), before);
  for (const invalid of [{ from: '2026-02-30' }, { to: 'bad' }, { from: '2027-01-02', to: '2027-01-01' }, []]) {
    assert.throws(() => zoneDistribution(history, 'all', 'all', now, invalid));
  }
  assert.deepEqual(Object.keys(aggregate(history)).sort(), ['entries', 'sessionLoad', 'ratedSessions', 'attempts', 'indoorAttempts', 'outdoorPitches',
    'climbMs', 'ascentM', 'ascentCount', 'sends', 'grades', 'styles', 'hardest', 'trend'].sort());
});

test('overnight measured dates allocate inside week/range even without a session start and count the source once', () => {
  const midnight = zoneAt(2026, 3, 9, 0), entry = splitZones(midnight), now = zoneAt(2026, 3, 9, 12);
  assert.equal(loadDays(entry.session).length, 2);
  const monday = zoneDistribution([entry], 'week', 'Outdoor', now);
  assert.equal(monday.eligible, 1); assert.equal(monday.measured, 1); assert.equal(monday.fallback, 0);
  assert.deepEqual(monday.ms, [0, 20000, 0, 0, 0]); assert.equal(monday.belowMs, 10000);
  assert.equal(aggregate([entry], 'week', 'Outdoor', now).entries.length, 0);
  const sunday = zoneDistribution([entry], 'all', 'all', now, { from: '2026-03-08', to: '2026-03-08' });
  assert.deepEqual(sunday.ms, [10000, 0, 0, 0, 0]); assert.equal(sunday.belowMs, 20000);
  const all = zoneDistribution([entry], 'all', 'all', now);
  assert.equal(all.eligible, 1); assert.equal(all.groups[0].measured, 1);
  assert.equal(all.totalMs, sunday.totalMs + monday.totalMs);
  assert.equal(all.ms.reduce((sum, value, index) => sum + value * (index + 1), 0) / 60000, zoneLoad(entry.session));
});

test('local DST days preserve actual measured coverage, below-zone time and skipped observation dates', () => {
  for (const [month, day] of [[3, 8], [11, 1]]) {
    const startedAt = zoneAt(2026, month, day, 0), next = zoneAt(2026, month, day + 1, 0);
    const coverage = next - startedAt;
    const entry = zoneEntry(startedAt, [0, 30000, 0, 0, 0], { finishedAt: next + 30000, hrCoverageMs: coverage + 30000,
      hrDays: [[startedAt, 0, 0, 0, 0, 0, 0], [next, coverage, 0, 0, 0, 0, 0]] });
    const date = `${2026}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const result = zoneDistribution([entry], 'all', 'all', next + 60000, { from: date, to: date });
    assert.equal(result.totalMs, coverage);
    assert.equal(result.belowMs, coverage);
    assert.deepEqual(result.ms, [0, 0, 0, 0, 0]);
    assert.equal(result.measured, 1); assert.equal(result.legacy, 0); assert.equal(result.fallback, 0);
  }
  const start = zoneAt(2026, 6, 1), later = zoneAt(2026, 6, 3);
  const entry = zoneEntry(start, [10000, 20000, 0, 0, 0], { finishedAt: later + 20000, hrCoverageMs: 30000,
    hrDays: [[start, 0, 0, 0, 0, 0, 0], [later, 10000, 10000, 0, 0, 0, 0]] });
  assert.equal(zoneDistribution([entry], 'month', 'all', later + 60000).measured, 1);
  const skipped = zoneDistribution([entry], 'all', 'all', later + 60000, { from: '2026-06-02', to: '2026-06-02' });
  assert.equal(skipped.eligible, 0); assert.equal(skipped.measured, 0);
  assert.equal(zoneDistribution([entry], 'all', 'all', later + 60000, { from: '2026-06-03' }).totalMs, 20000);
});

test('legacy and crossing fallback counts are distinct and never guess below-zone coverage', () => {
  const edge = zoneAt(2026, 6, 2, 0);
  const crossing = splitZones(edge); delete crossing.session.hrDays;
  const legacy = splitZones(edge + 86400000); delete legacy.session.hrDays; delete legacy.session.hrCoverageMs;
  const sameDay = zoneEntry(zoneAt(2026, 6, 4), [1000, 0, 0, 0, 0]); delete sameDay.session.hrCoverageMs;
  const history = [crossing, legacy, sameDay], now = zoneAt(2026, 6, 5);
  const result = zoneDistribution(history, 'all', 'all', now);
  assert.equal(result.eligible, 3); assert.equal(result.measured, 3);
  assert.equal(result.fallback, 2); assert.equal(result.legacy, 2);
  assert.equal(result.belowMs, 30000);
  assert.equal(result.totalMs, 91000);
  assert.equal(result.groups[0].legacy, 2);
  assert.equal(zoneDistribution(history, 'all', 'all', now, { from: '2026-06-02', to: '2026-06-02' }).measured, 1);
  const malformed = splitZones(edge); malformed.session.hrDays[1][1] = Infinity;
  assert.equal(zoneDistribution([malformed], 'all', 'all', now).fallback, 1);
});

test('group thresholds keep distinct first-five boundaries, ignore sixth sentinel and sort totals with deterministic keys', () => {
  const ranges = [distributionRange, [...distributionRange.slice(0, 5), 220], [101, 121, 141, 161, 181, 201], [90, 110, 130, 150, 170, 190]];
  const history = ranges.map((range, index) => zoneEntry(zoneAt(2026, 6, 15, 9 + index), [1000, 0, 0, 0, 0], {
    hrCoverageMs: 1000, hrZones: { range: range.slice(), ms: [1000, 0, 0, 0, 0] } }));
  const before = JSON.stringify(history), now = zoneAt(2026, 6, 15, 15);
  const result = zoneDistribution(history, 'all', 'all', now);
  assert.equal(result.starts, null); assert.equal(result.groups.length, 3);
  assert.deepEqual(result.groups.map(group => group.starts[0]), [100, 101, 90]);
  assert.deepEqual(result.groups.map(group => group.measured), [2, 1, 1]);
  assert.equal(result.groups.reduce((sum, group) => sum + group.totalMs, 0), result.totalMs);
  const expectedLoad = trainingSources(history, now).sessions.reduce((sum, session) => sum + zoneLoad(session), 0);
  assert.equal(result.ms.reduce((sum, value, i) => sum + value * (i + 1), 0) / 60000, expectedLoad);
  assert.equal(JSON.stringify(history), before);
});

test('distribution uses shared source dedup, exclusions, mode, future and active-duration eligibility', () => {
  const start = zoneAt(2026, 6, 15, 10), now = zoneAt(2026, 6, 15, 15);
  const chosen = zoneEntry(start), copy = zoneEntry(start + 1000, [1000, 0, 0, 0, 0], { hrCoverageMs: 1000 });
  const indoor = { session: { ...chosen.session, mode: 'Indoor' } };
  const hang = zoneEntry(start + 120000, [2000, 0, 0, 0, 0], { mode: 'Hangboard' });
  const unmeasured = zoneEntry(start + 240000); delete unmeasured.session.hrZones;
  const excluded = { ...zoneEntry(start + 360000), trainingExcluded: true };
  const future = zoneEntry(now + 1), unfinished = zoneEntry(start + 480000, undefined, { phase: 'rest' });
  const paused = zoneEntry(start + 600000, undefined, { pausedMs: 60000 });
  const history = [copy, chosen, indoor, hang, unmeasured, excluded, future, unfinished, paused, null, {}];
  const result = zoneDistribution(history, 'all', 'all', now);
  assert.equal(result.eligible, 4); assert.equal(result.measured, 3);
  const outdoor = zoneDistribution(history, 'all', 'Outdoor', now);
  assert.equal(outdoor.eligible, 2); assert.equal(outdoor.measured, 1);
  assert.deepEqual(outdoor.ms, chosen.session.hrZones.ms);
  assert.equal(zoneDistribution(history, 'all', 'Indoor', now).eligible, 1);
  assert.equal(zoneDistribution(history, 'all', 'Boulder', now).eligible, 0);
});

test('real descent trim uses retained cumulative zones while the stored original remains intact', () => {
  const store = storage(), original = finalDescent();
  saveClimb(store, original);
  const raw = JSON.stringify(original);
  cropEntry(store, original.startedAt, original.finishedAt, 14500);
  const history = readHistory(store), result = zoneDistribution(history, 'all', 'Outdoor', 30000);
  assert.equal(result.measured, 1);
  assert.deepEqual(result.ms, history[0].session.hrZones.ms);
  assert.equal(result.totalMs, history[0].session.hrCoverageMs);
  assert.ok(result.totalMs < original.hrCoverageMs);
  assert.equal(result.totalMs, result.ms.reduce((sum, ms) => sum + ms, 0) + result.belowMs);
  assert.deepEqual(JSON.parse(store.getItem(historyKey))[0].session, original);
  assert.equal(JSON.stringify(original), raw);
});
