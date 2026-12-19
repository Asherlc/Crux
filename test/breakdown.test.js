import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeBreakdown } from '../common/breakdown.js';
import { styles, createSession, startAttempt, finishAttempt, finishSession } from '../common/session.js';
import { saveClimb, readHistory, editAttempt, attemptKey } from '../common/companion.js';
const attempt = (grade, style = 'Attempt', system = 'YDS') => ({ system, grade, style });

test('scales retain first-observed order while unsorted grades follow their own ladders', () => {
  const rows = gradeBreakdown([
    attempt('6b', 'Flash', 'French'), attempt('5.11b/c', 'Attempt'), attempt('5a', 'Onsight', 'French'),
    attempt('5.9+', 'Flash'), attempt('5.10', 'Redpoint'), attempt('5.8-', 'Repeat'),
    attempt('5.10', 'Attempt', 'French'), attempt('5.10a/b', 'Attempt'), attempt('5.10b/c', 'Attempt')
  ]);
  assert.deepEqual(rows.map(row => [row.system, row.grade]), [
    ['French', '5a'], ['French', '6b'], ['French', '5.10'],
    ['YDS', '5.8-'], ['YDS', '5.9+'], ['YDS', '5.10a/b'], ['YDS', '5.10'], ['YDS', '5.10b/c'], ['YDS', '5.11b/c']
  ]);
  assert.equal(rows.filter(row => row.grade === '5.10').length, 2);
});

test('only exact existing send styles count, regardless of legacy send flags', () => {
  assert.deepEqual(styles, ['Onsight', 'Flash', 'Redpoint', 'Repeat', 'Attempt']);
  const input = styles.map(style => ({ ...attempt('5.9', style), send: style === 'Attempt' }));
  input.push(attempt('5.9', 'Unknown'), attempt('5.9', 'flash'), attempt('5.9', '__proto__'), { system: 'YDS', grade: '5.9', send: true });
  assert.deepEqual(gradeBreakdown(input), [{ system: 'YDS', grade: '5.9', attempts: 9, sends: 4,
    styles: { Onsight: 1, Flash: 1, Redpoint: 1, Repeat: 1, Attempt: 1 } }]);
  const [onlyAttempts] = gradeBreakdown([attempt('V2', 'Attempt', 'V'), attempt('V2', 'Attempt', 'V')]);
  assert.equal(onlyAttempts.sends, 0); assert.equal(onlyAttempts.styles.Flash ?? 0, 0);
});

test('missing grades sort last within each first-observed scale and legacy labels stay exact', () => {
  const rows = gradeBreakdown([
    { style: 'Flash' }, attempt('Legacy Z'), attempt(undefined), attempt('Legacy A'), attempt('5.10a'),
    attempt('5.7'), attempt('Legacy Z', 'Repeat'), { system: '', grade: 'Legacy', style: 'Attempt' },
    { system: 'YDS', grade: '   ', style: 'Attempt' }, { system: 'YDS', grade: 7, style: 'Attempt' }
  ]);
  assert.deepEqual(rows.map(row => [row.system, row.grade]), [
    ['Unspecified', 'Legacy'], ['Unspecified', 'Ungraded'],
    ['YDS', '5.7'], ['YDS', '5.10a'], ['YDS', 'Legacy Z'], ['YDS', 'Legacy A'], ['YDS', 'Ungraded']
  ]);
  assert.equal(rows[4].attempts, 2); assert.equal(rows[4].sends, 1);
  assert.equal(rows.at(-1).attempts, 3);
});

test('grouped guide efforts count once and retain their recorded summary grade', () => {
  const guide = Array.from({ length: 16 }, (_, index) => ({ discipline: 'rock', system: 'YDS', grade: index === 7 ? '5.10b' : '5.7' }));
  const rows = gradeBreakdown([
    { ...attempt('5.10b', 'Flash'), pitchCount: 16, guidePitches: guide },
    { ...attempt('5.11a', 'Attempt'), pitchCount: 15, guidePitches: Array(15).fill(guide[0]) }
  ]);
  assert.deepEqual(rows, [
    { system: 'YDS', grade: '5.10b', attempts: 1, sends: 1, styles: { Flash: 1 } },
    { system: 'YDS', grade: '5.11a', attempts: 1, sends: 0, styles: { Attempt: 1 } }
  ]);
});

test('effective phone edits and exclusions feed the same breakdown without changing originals', () => {
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const session = createSession('Outdoor', 1000, { discipline: 'rock', system: 'YDS' });
  for (const [index, grade] of ['5.7', '5.9', '5.11a'].entries()) {
    startAttempt(session, 2000 + index * 3000, { grade }); finishAttempt(session, 3000 + index * 3000, { style: 'Flash' });
  }
  finishSession(session, 12000); saveClimb(storage, session);
  editAttempt(storage, session.startedAt, attemptKey(session, 0), { grade: '5.10a/b', style: 'Attempt' });
  editAttempt(storage, session.startedAt, attemptKey(session, 1), { excluded: true });
  const effective = readHistory(storage)[0], original = JSON.stringify(session), before = JSON.stringify(effective);
  assert.deepEqual(gradeBreakdown(effective.session.attempts), [
    { system: 'YDS', grade: '5.10a/b', attempts: 1, sends: 0, styles: { Attempt: 1 } },
    { system: 'YDS', grade: '5.11a', attempts: 1, sends: 1, styles: { Flash: 1 } }
  ]);
  assert.equal(effective.excluded.length, 1);
  assert.equal(JSON.stringify(session), original); assert.equal(JSON.stringify(effective), before);
});

test('nulls and malformed entries are skipped and prototype-like labels are harmless', () => {
  for (const input of [null, undefined, {}, 'bad']) assert.deepEqual(gradeBreakdown(input), []);
  const input = [null, undefined, 3, false, 'bad', [], attempt('__proto__', 'Flash', '__proto__'),
    attempt('constructor', 'Attempt', '__proto__'), attempt('toString', 'Repeat', 'constructor')];
  const before = JSON.stringify(input), rows = gradeBreakdown(input);
  assert.deepEqual(rows.map(row => [row.system, row.grade, row.attempts, row.sends]), [
    ['__proto__', '__proto__', 1, 1], ['__proto__', 'constructor', 1, 0], ['constructor', 'toString', 1, 1]
  ]);
  assert.equal(JSON.stringify(input), before); assert.equal(Object.prototype.polluted, undefined);
  const another = gradeBreakdown(input); rows[0].styles.Flash = 99;
  assert.equal(another[0].styles.Flash, 1); assert.notEqual(rows[0], another[0]);
});
