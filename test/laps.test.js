import test from 'node:test';
import assert from 'node:assert/strict';
import { lapsView } from '../setting/laps.js';
import { hangIntervals } from '../common/hangboard.js';
import { createSession, startAttempt, finishAttempt, finishSession, pauseSession, resumeSession, recordSample, getTotals } from '../common/session.js';

for (const type of ['View', 'Text', 'Button']) globalThis[type] = (props, children = []) => ({ type, props, children });
const walk = node => !node || typeof node !== 'object' ? [] : [node, ...node.children.flatMap(walk)];
const texts = node => walk(node).filter(n => n.type === 'Text').map(n => n.children.join(''));
const labels = node => walk(node).filter(n => n.type === 'Button').map(n => n.props.label);
const base = 1700000000000;
const fixture = () => ({ startedAt: base, finishedAt: base + 100000, mode: 'Outdoor', phase: 'finished', pausedMs: 10000,
  pauses: [[base + 30000, base + 40000]], attempts: [
    { startedAt: base + 10000, finishedAt: base + 50000, discipline: 'lead', grade: '5.10a', style: 'Redpoint', pitchCount: 2, ascentM: 15, hrCount: 2, hrSum: 300, hrMax: 160 },
    { startedAt: base + 60000, finishedAt: base + 90000, grade: '5.9', style: 'Attempt', manualEnd: true },
  ], trace: [[0, 100], [10, 140], [30, 250], [40, 160], [50, 110], [70, null], [100, 120]] });
function harness(s = fixture()) {
  lapsView(null, null);
  let entry = { session: s }, tree, refreshed = 0;
  const values = new Map([['crux.view', JSON.stringify({ tab: 'Logbook', selected: s.startedAt })]]);
  const storage = { getItem: key => values.get(key), setItem() { throw Error('No writes allowed'); } };
  const render = () => tree = lapsView(storage, entry, () => { refreshed++; render(); });
  const click = label => {
    const node = walk(tree).find(n => n.type === 'Button' && n.props.label === label);
    assert.ok(node, label); node.props.onClick();
  };
  render();
  return { storage, values, click, render, get tree() { return tree; }, get refreshed() { return refreshed; }, replace(s) { entry = { session: s }; render(); } };
}
const rows = tree => walk(tree).filter(n => n.type === 'View' && n.props.style?.borderBottom);

test('finished lap details stay collapsed until selected and never mutate history', () => {
  const s = fixture(), original = JSON.stringify(s), h = harness(s);
  assert.deepEqual(labels(h.tree), ['Lap details']); assert.deepEqual(texts(h.tree), []);
  h.click('Lap details');
  assert.ok(texts(h.tree).includes('Active 1m 30s · elapsed 1m 40s'));
  const detail = rows(h.tree); assert.equal(detail.length, 5);
  assert.deepEqual(detail.map(r => texts(r)[0]), ['Recovery or other time', 'Climb 1 · 2 pitches', 'Recovery or other time', 'Climb 2', 'Recovery or other time']);
  assert.ok(texts(detail[1]).includes('Active 0m 30s · elapsed 0m 40s'));
  assert.ok(texts(detail[1]).includes('lead · 5.10a · Redpoint'));
  assert.ok(texts(detail[1]).includes('HR avg 150 bpm · max 160 bpm'));
  assert.ok(texts(detail[1]).includes('Gain 15 m'));
  assert.ok(texts(detail[4]).includes('HR avg 120 bpm · max 120 bpm'));
  assert.ok(texts(detail[1]).some(t => t.includes(new Date(s.attempts[0].startedAt).toLocaleTimeString())));
  h.click('Active only'); assert.equal(rows(h.tree).length, 2);
  assert.ok(texts(h.tree).includes('Active 1m 30s · elapsed 1m 40s'));
  assert.equal(JSON.stringify(s), original);
});

test('trace HR excludes pause samples and respects interval boundaries without inventing gain', () => {
  const s = fixture(); delete s.attempts[0].hrCount; delete s.attempts[0].hrSum; delete s.attempts[0].hrMax;
  const h = harness(s); h.click('Lap details');
  assert.ok(texts(rows(h.tree)[1]).includes('HR avg 150 bpm · max 160 bpm'));
  assert.ok(texts(rows(h.tree)[2]).includes('HR avg 110 bpm · max 110 bpm'));
  assert.ok(texts(rows(h.tree)[3]).includes('HR unavailable'));
  assert.ok(texts(rows(h.tree)[3]).includes('Gain unavailable'));
});

test('legacy missing or overlapping boundaries and unlocated pauses use honest session fallback', () => {
  for (const change of [s => delete s.attempts[0].startedAt, s => s.attempts[1].startedAt = base + 20000,
    s => delete s.pauses, s => s.pauses = [[base + 30000, base + 50000]], s => s.pausedMs = 0,
    s => s.pausedMs = -1, s => s.pausedMs = Infinity, s => s.pausedMs = 200000]) {
    const s = fixture(); change(s); const h = harness(s); h.click('Lap details');
    assert.equal(rows(h.tree).length, 1); assert.equal(texts(rows(h.tree)[0])[0], 'Session');
    assert.ok(texts(rows(h.tree)[0]).includes('Gain 15 m'));
    assert.ok(texts(h.tree).includes('Lap timing unavailable for this session. Session totals shown.'));
    h.click('Active only'); assert.equal(rows(h.tree).length, 0);
    assert.ok(texts(h.tree).includes('No timed active intervals recorded.'));
  }
});

test('a climbing plan adds no invented climbs and unfinished sessions return null', () => {
  const s = fixture(); s.attempts = []; s.plan = { exercises: [{ grade: '5.12', reps: 20 }] };
  const h = harness(s); h.click('Lap details'); assert.equal(rows(h.tree).length, 1);
  h.click('Active only'); assert.equal(rows(h.tree).length, 0);
  assert.equal(lapsView(h.storage, { session: { ...s, finishedAt: null } }), null);
  assert.equal(lapsView(h.storage, null), null);
});

test('pagination is bounded and active filtering resets the page', () => {
  const s = fixture(); s.pausedMs = 0; s.pauses = [];
  s.attempts = Array.from({ length: 12 }, (_, i) => ({ startedAt: base + i * 6000 + 1000, finishedAt: base + i * 6000 + 4000 }));
  const h = harness(s); h.click('Lap details'); assert.equal(rows(h.tree).length, 5);
  assert.ok(texts(h.tree).includes('Page 1 of 5'));
  h.click('Next laps'); assert.ok(texts(h.tree).includes('Page 2 of 5'));
  h.click('Active only'); assert.ok(texts(h.tree).includes('Page 1 of 3'));
  h.click('Next laps'); h.click('Next laps'); assert.equal(rows(h.tree).length, 2);
  assert.equal(labels(h.tree).includes('Next laps'), false);
  h.click('Previous laps'); assert.equal(rows(h.tree).length, 5);
});

test('events are scoped to storage selection and rendering revision and reset on exit or end change', () => {
  const h = harness(); const old = walk(h.tree).find(n => n.type === 'Button').props.onClick;
  h.render(); old(); assert.equal(h.refreshed, 0);
  for (const view of [{ tab: 'Live', selected: base }, { tab: 'Logbook', selected: base + 1 }, {}, null]) {
    h.values.set('crux.view', JSON.stringify(view)); h.click('Lap details'); assert.equal(h.refreshed, 0);
  }
  h.values.set('crux.view', JSON.stringify({ tab: 'Logbook', selected: base })); h.click('Lap details');
  const stale = walk(h.tree).find(n => n.type === 'Button').props.onClick;
  h.replace({ ...fixture(), finishedAt: base + 110000 }); assert.deepEqual(labels(h.tree), ['Lap details']);
  stale(); assert.equal(h.refreshed, 1);
  h.click('Lap details'); lapsView(h.storage, null); const before = h.refreshed;
  walk(h.tree).find(n => n.type === 'Button').props.onClick(); assert.equal(h.refreshed, before);
  h.render(); assert.deepEqual(labels(h.tree), ['Lap details']);
});

function hang(endMs, pauses = [], plan) {
  return { startedAt: base, finishedAt: base + endMs, mode: 'Hangboard', discipline: 'hangboard', phase: 'finished',
    attempts: [], pausedMs: pauses.reduce((sum, p) => sum + p[1] - p[0], 0), pauses,
    plan: plan || { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 2, reps: 2 }], rounds: 1 } };
}
test('Hangboard maps real ready holds rest and partial stop through pauses', () => {
  const h = harness(hang(25000, [[base + 8000, base + 13000]])); h.click('Lap details');
  const detail = rows(h.tree); assert.equal(detail.length, 4);
  assert.deepEqual(detail.map(r => texts(r)[0]), ['Ready', 'Hang 1 · Edge · round 1 · step 1 · rep 1', 'Rest', 'Hang 2 · Edge · round 1 · step 1 · rep 2 · partial']);
  assert.ok(texts(detail[1]).includes('Active 0m 10s · elapsed 0m 15s'));
  assert.ok(texts(detail[3]).includes('Active 0m 3s · elapsed 0m 3s'));
  assert.ok(texts(h.tree).includes('Active 0m 20s · elapsed 0m 25s'));
  h.click('Active only'); assert.equal(rows(h.tree).length, 2);
  assert.ok(rows(h.tree).every(r => texts(r).includes('Gain unavailable')));
});

test('Hangboard early Ready and exact pause boundaries remain gaps and completion is bounded', () => {
  for (const [end, pauses, expected] of [[3000, [], ['Ready']], [10000, [[base + 5000, base + 10000]], ['Ready']],
    [40000, [], ['Ready', 'Hang 1 · Edge · round 1 · step 1 · rep 1', 'Rest', 'Hang 2 · Edge · round 1 · step 1 · rep 2', 'Complete']]]) {
    const h = harness(hang(end, pauses)); h.click('Lap details');
    assert.deepEqual(rows(h.tree).map(r => texts(r)[0]), expected);
  }
});

test('Hangboard repeated sets and rounds use expanded real intervals only', () => {
  const plan = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 1, restSeconds: 1, reps: 2 },
    { discipline: 'hangboard', name: 'Sloper', climbSeconds: 1, restSeconds: 1, reps: 1 }],
    sets: [{ start: 1, end: 2, repeats: 2 }], rounds: 2 };
  const holds = hangIntervals(plan), h = harness(hang(holds.at(-1).endMs, [], plan));
  h.click('Lap details'); h.click('Active only');
  let count = rows(h.tree).length;
  while (labels(h.tree).includes('Next laps')) { h.click('Next laps'); assert.ok(rows(h.tree).length <= 5); count += rows(h.tree).length; }
  assert.equal(count, holds.length);
  assert.ok(texts(h.tree).some(t => t.includes('round 2')));
  assert.ok(texts(h.tree).includes(`Active ${Math.floor(holds.at(-1).endMs / 60000)}m ${Math.floor(holds.at(-1).endMs / 1000) % 60}s · elapsed ${Math.floor(holds.at(-1).endMs / 60000)}m ${Math.floor(holds.at(-1).endMs / 1000) % 60}s`));
});


test('real finished session agrees with active totals and cumulative FIT metre rounding', () => {
  const s = createSession('Outdoor', base);
  startAttempt(s, base + 1000);
  recordSample(s, { heartRate: 100, altitude: 10 });
  recordSample(s, { heartRate: 140, altitude: 10.4 });
  pauseSession(s, base + 3000); resumeSession(s, base + 5000);
  finishAttempt(s, base + 6000, { style: 'Redpoint' });
  startAttempt(s, base + 7000);
  recordSample(s, { heartRate: 120, altitude: 20 });
  recordSample(s, { heartRate: 140, altitude: 20.4 });
  finishAttempt(s, base + 10000, { style: 'Attempt' }); finishSession(s, base + 12000);
  const h = harness(s); h.click('Lap details');
  const total = getTotals(s, s.finishedAt);
  assert.equal(total.totalDuration, 10000);
  assert.ok(texts(h.tree).includes('Active 0m 10s · elapsed 0m 12s'));
  h.click('Active only');
  assert.deepEqual(rows(h.tree).map(r => texts(r).find(t => t.startsWith('Gain '))), ['Gain 0 m', 'Gain 1 m']);
  assert.equal(Math.round(total.ascentM), 1);
});


test('selected-only view is implicit Logbook and manual finishes are complete climbs', () => {
  const h = harness(); h.values.set('crux.view', JSON.stringify({ selected: base }));
  h.click('Lap details'); assert.equal(h.refreshed, 1);
  assert.ok(texts(h.tree).includes('Climb 2'));
  assert.equal(texts(h.tree).some(t => t.startsWith('Climb') && t.includes('partial')), false);
});
