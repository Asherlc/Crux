import test from 'node:test';
import assert from 'node:assert/strict';
import { pitchProfile } from '../setting/pitch-profile.js';
import { difficultyRows } from '../common/analytics.js';
import { pitchLabels } from '../common/pitch-grades.js';
import { createSession, startAttempt, finishAttempt, finishSession, pauseSession, resumeSession, recordSample, recordTrace } from '../common/session.js';

for (const type of ['View', 'Text']) globalThis[type] = (props, children = []) => ({ type, props, children });
const walk = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...tree.children.flatMap(walk)];
const texts = tree => walk(tree).filter(n => n.type === 'Text').map(n => n.children.join(''));
const views = tree => walk(tree).filter(n => n.type === 'View');
const bars = tree => views(tree).filter(n => n.props.style?.borderTop);
const dots = tree => views(tree).filter(n => n.props.style?.width === '4px');
const changes = tree => views(tree).filter(n => ['#72dce8', '#ff887a'].includes(n.props.style?.backgroundColor) && n.props.style?.height?.endsWith('%'));
const base = 1700000000000;
const x = (ms, wall = 70000) => 6 + ms / wall * 88;
const close = (a, b) => assert.ok(Math.abs(parseFloat(a) - b) < 1e-8, `${a} versus ${b}`);
function fixture() {
  const s = createSession('Outdoor', base, { discipline: 'rock' });
  const sample = (offset, altitude) => { recordSample(s, { altitude }); recordTrace(s, base + offset, { altitude }); };
  startAttempt(s, base + 10000, { system: 'YDS', grade: '5.10a', pitchCount: 16 });
  sample(10000, -10); sample(15000, 0);
  pauseSession(s, base + 20000); resumeSession(s, base + 30000);
  sample(30000, 20); sample(35000, 5); finishAttempt(s, base + 40000, { style: 'Redpoint' });
  startAttempt(s, base + 50000, { discipline: 'ice', system: 'Ice', grade: 'WI3', pitchCount: 15 });
  sample(50000, 0); sample(55000, -5); sample(60000, 0);
  finishAttempt(s, base + 65000, { style: 'Attempt' }); finishSession(s, base + 70000);
  return s;
}

test('one full wall-time chart overlays both real linked efforts and highlights absolute selection', () => {
  const s = fixture(), rows = difficultyRows(s), before = JSON.stringify({ s, rows });
  const tree = pitchProfile(s, rows, 1);
  assert.equal(bars(tree).length, 3); assert.equal(bars(tree).filter(n => n.props.style.borderTop.includes('#c7f06b')).length, 1);
  assert.ok(texts(tree).includes('Entry 2 · 15 linked pitches as one effort'));
  assert.ok(texts(tree).includes('Ice WI3'));
  close(bars(tree).find(n => n.props.style.borderTop.includes('#c7f06b')).props.style.left, x(50000));
  assert.ok(texts(tree).includes('1m 10s')); assert.ok(texts(tree).includes('0m 0s'));
  assert.equal(views(tree).filter(n => n.props.style?.height === '300px').length, 1);
  assert.equal(JSON.stringify({ s, rows }), before);
  assert.equal(walk(tree).some(n => n.props.onClick || n.props.onChange || !['View', 'Text'].includes(n.type)), false);
});

test('selected linked pitch summary emphasizes known ordered grades and keeps missing grades unavailable', () => {
  const s = fixture();
  s.attempts[0].guidePitches = Array.from({ length: 16 }, (_, index) => ({ discipline: 'rock', system: 'YDS', grade: ['5.9', '5.10a', '5.11a'][index] || '5.9' }));
  const tree = pitchProfile(s, difficultyRows(s), 0, pitchLabels(s.attempts[0])), allText = texts(tree).join(' | ');
  assert.match(allText, /Entry 1 · 16 linked pitches as one effort/);
  assert.match(allText, /Linked pitch difficulty · P1 YDS 5\.9 · P2 YDS 5\.10a · P3 YDS 5\.11a/);
  assert.equal(pitchLabels({ ...s.attempts[0], guidePitches: [{ discipline: 'rock', system: 'YDS', grade: 'unchecked' }] }), null);
  assert.ok(allText.includes('Legend · grade bars use each system ladder · cyan altitude/gain · coral loss'));
  assert.ok(views(tree).some(node => node.props.style?.borderLeft === '3px solid #c7f06b'));
  bars(tree).forEach(node => { const top = parseFloat(node.props.style.top), bottom = top + parseFloat(node.props.style.height); assert.ok(top >= 5 && bottom <= 32); });
  dots(tree).forEach(node => { const top = parseFloat(node.props.style.top); assert.ok(top >= 40 && top <= 66); });
  changes(tree).forEach(node => { const top = parseFloat(node.props.style.top), bottom = top + parseFloat(node.props.style.height); assert.ok(top >= 74 && bottom <= 94); });
});

test('grade spans split around pauses and remain aligned with altitude dots and gain/loss amounts', () => {
  const s = fixture(), rows = difficultyRows(s), tree = pitchProfile(s, rows, 0);
  const selected = bars(tree).filter(n => n.props.style.borderTop.includes('#c7f06b'));
  assert.equal(selected.length, 2);
  close(selected[0].props.style.left, x(10000)); close(selected[0].props.style.width, x(20000) - x(10000));
  close(selected[1].props.style.left, x(30000)); close(selected[1].props.style.width, x(40000) - x(30000));
  close(dots(tree)[0].props.style.left, x(10000)); close(dots(tree)[0].props.style.top, 64);
  assert.ok(texts(tree).includes('Recorded altitude -10 to 20 m'));
  const gain = changes(tree).find(n => n.props.style.backgroundColor === '#72dce8' && Math.abs(parseFloat(n.props.style.left) - x(10000)) < 1e-8);
  close(gain.props.style.left, x(10000)); close(gain.props.style.width, x(15000) - x(10000));
  // The biggest measured delta is a 15 m loss, so a 10 m gain uses 2/3 of its band.
  close(gain.props.style.height, 10 / 15 * 10);
  assert.ok(texts(tree).some(t => t.includes('0–15 m per sampled change')));
});

test('real analytics splits disjoint pauses and excludes readings and changes', () => {
  const s = fixture(); s.pauses = [[base + 12000, base + 17000], [base + 32000, base + 34000]]; s.pausedMs = 7000;
  const rows = difficultyRows(s);
  const tree = pitchProfile(s, rows);
  const chosen = bars(tree).filter(n => n.props.style.borderTop.includes('#c7f06b'));
  assert.equal(chosen.length, 3);
  assert.equal(dots(tree).some(n => Math.abs(parseFloat(n.props.style.left) - x(15000)) < 1e-8), false);
  assert.equal(changes(tree).some(n => Math.abs(parseFloat(n.props.style.left) - x(10000)) < 1e-8), false);
});

test('ambiguous, invalid or unlocated pause timing hides timed data instead of joining it', () => {
  for (const change of [s => delete s.pauses, s => s.pausedMs = 0, s => s.pausedMs = -1,
    s => s.pausedMs = Infinity, s => s.pausedMs = 90000, s => s.pauses = [[base + 30000, base + 20000]]]) {
    const s = fixture(), rows = difficultyRows(s); change(s);
    const tree = pitchProfile(s, rows); assert.equal(bars(tree).length, 0); assert.equal(dots(tree).length, 0); assert.equal(changes(tree).length, 0);
    assert.ok(texts(tree).some(t => t.includes('Pause timing unavailable')));
  }
});

test('no altitude interpolation or delta across missing or sparse frames, zero and signed height retained', () => {
  const s = fixture(); s.trace = [[10, null, -0.4, null, null], [15, null, null, null, null], [20, null, 0, null, null], [35, null, 0.6, null, null]];
  s.pauses = []; s.pausedMs = 0;
  const tree = pitchProfile(s, difficultyRows(s)); assert.equal(dots(tree).length, 3); assert.equal(changes(tree).length, 0);
  assert.ok(texts(tree).includes('Recorded altitude -0.4 to 0.6 m'));
  assert.ok(texts(tree).includes('Gain/loss · unavailable'));
  assert.equal(views(tree).some(n => n.props.style?.backgroundImage || n.props.style?.transform?.includes('rotate')), false);
});

test('missing altitude, missing grades and missing wall boundaries use honest fallbacks', () => {
  const s = fixture(); s.trace = []; const rows = difficultyRows(s); const noHeight = pitchProfile(s, rows);
  assert.equal(dots(noHeight).length, 0); assert.ok(bars(noHeight).length > 0); assert.ok(texts(noHeight).includes('Recorded altitude unavailable'));
  const noGradeRows = rows.map(row => ({ ...row, rank: -1, grade: '', gainM: null, lossM: null }));
  const noGrade = pitchProfile(s, noGradeRows); assert.equal(bars(noGrade).length, 0);
  assert.ok(texts(noGrade).includes('Grade unavailable')); assert.ok(texts(noGrade).includes('Recorded gain unavailable · loss unavailable'));
  const noTime = pitchProfile({ ...s, finishedAt: null }, rows); assert.equal(bars(noTime).length, 0); assert.ok(texts(noTime).some(t => t.includes('boundaries unavailable')));
  for (const mode of ['Indoor', 'Boulder', 'Hangboard']) assert.equal(pitchProfile({ ...s, mode }, rows), null);
  assert.equal(pitchProfile(null, rows), null);
});

test('invalid attempt boundaries cannot draw outside the session and all visible marks remain bounded', () => {
  const s = fixture(); s.attempts[0].startedAt = base - 10000;
  const tree = pitchProfile(s, difficultyRows(s));
  assert.equal(bars(tree).length, 1);
  [...bars(tree), ...changes(tree)].forEach(n => {
    assert.ok(parseFloat(n.props.style.left) >= 6);
    assert.ok(parseFloat(n.props.style.left) + parseFloat(n.props.style.width) <= 94 + 1e-8);
    assert.ok(parseFloat(n.props.style.top) >= 0 && parseFloat(n.props.style.height) <= 100);
  });
});

test('large actual row lists are bounded, retain selected last effort and disclose limits across full time', () => {
  const s = fixture(); s.pauses = []; s.pausedMs = 0; s.finishedAt = base + 600000;
  s.attempts = Array.from({ length: 300 }, (_, i) => ({ startedAt: base + i * 2000, finishedAt: base + i * 2000 + 1000,
    system: 'YDS', grade: '5.9', pitchCount: 1 }));
  s.trace = Array.from({ length: 601 }, (_, i) => [i, null, i % 20, null, null]);
  const tree = pitchProfile(s, difficultyRows(s), 299);
  assert.equal(bars(tree).length, 120); assert.equal(dots(tree).length, 240); assert.ok(changes(tree).length <= 480);
  assert.ok(texts(tree).some(t => t.includes('120/300 grade spans'))); assert.ok(texts(tree).some(t => t.includes('first 240 trace rows')));
  const selected = bars(tree).find(n => n.props.style.borderTop.includes('#c7f06b'));
  close(selected.props.style.left, x(598000, 600000));
  assert.ok(walk(tree).filter(n => n.type === 'Text').length < 25);
});


test('constant zero altitude stays measured and altitude-only sessions need no fabricated grades', () => {
  const s = fixture(); s.trace = [[0, null, 0, null, null], [5, null, 0, null, null]]; s.attempts = []; s.pauses = []; s.pausedMs = 0;
  const tree = pitchProfile(s, difficultyRows(s), -1);
  assert.equal(bars(tree).length, 0); assert.equal(dots(tree).length, 2);
  dots(tree).forEach(n => close(n.props.style.top, 53));
  assert.ok(texts(tree).includes('Recorded altitude 0 to 0 m')); assert.ok(texts(tree).includes('No selected pitch entry.'));
});


test('ordinary profiles avoid sampling captions and sub-metre scale matches the full band', () => {
  const s = fixture(); s.pauses = []; s.pausedMs = 0;
  s.trace = [[10, null, 0, null, null], [15, null, 0.25, null, null], [20, null, 0, null, null]];
  const tree = pitchProfile(s, difficultyRows(s));
  assert.equal(texts(tree).some(t => t.startsWith('Overview limits')), false);
  assert.ok(texts(tree).includes('Gain/loss · 0–0.25 m per sampled change'));
  changes(tree).forEach(n => close(n.props.style.height, 10));
});

test('long thinned traces retain authoritative continuous changes and unlocated legacy pause totals use shared guard', () => {
  const s = fixture(); s.pauses = []; s.pausedMs = 0; s.finishedAt = base + 600000; s.traceInterval = 30;
  s.attempts = [{ ...s.attempts[0], startedAt: base, finishedAt: base + 600000 }];
  s.trace = Array.from({ length: 21 }, (_, index) => [index * 30, null, index % 2 ? 1 : 0, null, null]);
  const rows = difficultyRows(s), tree = pitchProfile(s, rows);
  assert.equal(rows[0].elevation.length, 20); assert.equal(changes(tree).length, 20);
  assert.equal(dots(tree).length, 21); close(changes(tree)[0].props.style.width, 30 / 600 * 88);
  const paused = fixture(); delete paused.pausedMs;
  const legacy = pitchProfile(paused, difficultyRows(paused));
  assert.equal(bars(legacy).length, 3); assert.equal(texts(legacy).some(t => t.includes('Pause timing unavailable')), false);
});
