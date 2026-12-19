import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSession, startAttempt, finishAttempt, finishSession, setPhase, pauseSession, resumeSession, recordSample, recordTrace, getTotals, styles, recordedLaps, markTravelLap } from '../common/session.js';
import { gradeBreakdown } from '../common/breakdown.js';
import { phaseSections } from '../common/analytics.js';
import { hangProgress } from '../common/hangboard.js';
import { validatePlan } from '../common/workouts.js';
import { validZoneStats } from '../common/load.js';

const storeSource = readFileSync(new URL('../common/store.js', import.meta.url), 'utf8');
const source = readFileSync(new URL('../common/history-view.js', import.meta.url), 'utf8');
function harness() {
  const data = new Map(), memos = new Set(), calls = [], fail = {}, draws = [];
  class LocalStorage {
    getItem(key) { if (fail.read === key) throw Error('Read failed'); return data.get(key); }
    setItem(key, value) { calls.push(['set', key]); if (fail.write === key) throw Error('Write failed'); if (fail.silentWrite !== key) data.set(key, value); }
    removeItem(key) { calls.push(['remove', key]); if (fail.remove === key) throw Error('Remove failed'); if (fail.silentRemove !== key) data.delete(key); }
  }
  const store = new Function('LocalStorage', 'deleteNote', storeSource.replace(/^import .*;\n/gm, '').replace(/^export /gm, '') +
    '\nreturn {loadIndex,loadSaved,saveHistory,saveCurrent,deleteSaved};')(
      LocalStorage, (id, pin) => { calls.push(['memo', id, pin]); if (fail.memo === pin) return false; memos.delete(`${id}/${pin}`); return true; });
  const ui = { widget: { TEXT: 'text', CANVAS: 'canvas' }, align: {} };
  const { historyViews, historyPages, historyTrace } = new Function('ui', 'getTotals', 'hangProgress', 'loadIndex', 'loadSaved', 'deleteSaved', 'validZoneStats', 'styles', 'gradeBreakdown', 'phaseSections', 'recordedLaps',
    source.replace(/^import .*;\n/gm, '').replace(/^export /gm, '') + '\nreturn {historyViews,historyPages,historyTrace};')(
      ui, getTotals, hangProgress, store.loadIndex, store.loadSaved, store.deleteSaved, validZoneStats, styles, gradeBreakdown, phaseSections, recordedLaps);
  const p = Object.assign({ alive: true, view: 'summary', fields: [], buttons: [],
    foreground() { return !this.focusLost; },
    text(text, y, size = 26) { this.fields.push({ text, y, size }); },
    add(type, props) {
      if (type === 'canvas') {
        this.canvasBox = props; let paint;
        return { setPaint(value) { paint = value; }, drawLine(line) { draws.push({ ...line, ...paint }); } };
      }
      this.fields.push({ text: props.text, y: props.y, size: props.text_size, x: props.x, w: props.w });
    },
    button(text, y, action, primary, x = 78, w = 324) { this.buttons.push({ text, y, action, x, w }); },
    show(view) { this.view = view; if (view === 'historyStats' || view === 'historyDelete') this.render(); },
    render() { this.fields = []; this.buttons = []; if (this.view === 'historyStats') this.historyStatsView(); else if (this.view === 'historyDelete') this.historyDeleteView(); },
    closeRecovery() { this.closedRecovery = true; this.recoveryState = null; }, endNote() {}
  }, historyViews);
  return { p, store, data, memos, calls, fail, draws, historyPages, historyTrace,
    saved(id = 1000, mode = 'Indoor') { const s = createSession(mode, id); finishSession(s, id + 1000); store.saveHistory(s); return s; },
    click(text) { const button = p.buttons.find(b => b.text === text); assert.ok(button, text); button.action(); }
  };
}

test('saved metric pages use actual time, measured/partial ascent, sends, grades, HR and phase totals', () => {
  const h = harness(); const s = createSession('Outdoor', 0, { discipline: 'rock', system: 'YDS' });
  setPhase(s, 'approach', 1000); setPhase(s, 'prep', 2000); setPhase(s, 'rest', 3000);
  startAttempt(s, 4000, { grade: '5.9', pitchCount: 2 });
  recordSample(s, { altitude: 10, heartRate: 100 }); recordSample(s, { altitude: 14, heartRate: 120 });
  finishAttempt(s, 6000, { style: 'Flash' }); startAttempt(s, 7000, { grade: '5.10a', nextPitch: true });
  finishAttempt(s, 8000, { style: 'Attempt' }); setPhase(s, 'descent', 9000); finishSession(s, 10000);
  s.hrCoverageMs = 120000; s.calorieDelta = 5.5;
  s.hrZones = { range: [80, 100, 120, 140, 160, 180], ms: [1000, 2000, 3000, 4000, 5000] };
  const pages = h.historyPages(s); const rows = pages.flatMap(p => p.rows);
  for (const row of ['Active: 0:10', 'Climbing: 0:03', 'Rest: 0:04', 'Climbs: 2', 'Sends: 1', 'Ascent: ≥4 m',
    'Routes: 1', 'Pitches: 3', 'Approach: 0:01', 'Preparation: 0:01', 'Descent: 0:01', '5.9 YDS · 1 of 1 sent',
    'Average: 110 bpm', 'Maximum: 120 bpm', 'HR coverage: 2:00', 'Calories: 5.5 kcal', 'Zone 5: 0:05']) assert.ok(rows.includes(row), row);
  assert.ok(pages.every(p => p.rows.length <= 5));
});

test('Hangboard saved review uses real holds/timing and missing HR remains unavailable', () => {
  const h = harness(); const s = createSession('Hangboard', 1000, { discipline: 'hangboard' });
  s.plan = validatePlan({ exercises: [{ discipline: 'hangboard', name: 'Hang', climbSeconds: 2, restSeconds: 1, reps: 2 }], rounds: 1 });
  finishSession(s, 11000);
  const rows = h.historyPages(s).flatMap(p => p.rows);
  for (const row of ['Duration: 0:10', 'Hanging: 0:04', 'Holds: 2/2', 'Rounds: 1', 'Steps: 1', 'Average: —', 'Maximum: —']) assert.ok(rows.includes(row), row);
  assert.equal(rows.some(row => /^Climbs:|^Sends:|^Pitches:/.test(row)), false);
  assert.equal(rows.some(row => row.includes('0 bpm')), false);
  assert.equal(h.historyPages(s).some(page => ['Sends by grade', 'Style counts', 'Outdoor trip'].includes(page.title)), false);
});

test('grade pages include failed tries, split grades, explicit scales and groups once, with session style counts', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const h = harness(), boulder = mode === 'Boulder';
    const system = boulder ? 'V' : 'YDS', other = boulder ? 'Font' : 'French';
    const discipline = boulder ? 'boulder' : mode === 'Outdoor' ? 'rock' : 'lead';
    const s = createSession(mode, 1000, { discipline, system });
    const values = boulder ? ['V5', 'V1', 'V3', '6A', '5'] : ['5.11a', '5.8', '5.10a/b', '6a', '5a'];
    const entries = [
      [system, values[0], 'Attempt'], [system, values[1], 'Flash'], [system, values[2], 'Attempt'],
      [system, values[2], 'Redpoint'], [system, null, 'Attempt'], [other, values[3], 'Onsight'], [other, values[4], 'Repeat']
    ];
    entries.forEach(([scale, grade, style], index) => {
      startAttempt(s, 2000 + index * 2000, { discipline, system: scale, grade, pitchCount: index === 3 ? 3 : 1 });
      if (index === 3) s.current.guidePitches = [values[1], values[1], values[2]].map(grade => ({ discipline, system: scale, grade }));
      finishAttempt(s, 3000 + index * 2000, { style });
    });
    finishSession(s, 18000); const before = JSON.stringify(s), pages = h.historyPages(s);
    const gradePages = pages.filter(page => page.title === 'Sends by grade');
    assert.equal(gradePages.length, 2); assert.ok(gradePages.every(page => page.rows.length <= 5));
    assert.deepEqual(gradePages.flatMap(page => page.rows), [
      `${values[1]}${boulder ? '' : ' ' + system} · 1 of 1 sent`, `${values[2]}${boulder ? '' : ' ' + system} · 1 of 2 sent`,
      `${values[0]}${boulder ? '' : ' ' + system} · 0 of 1 sent`, `Ungraded ${system} · 0 of 1 sent`,
      `${values[4]} ${other} · 1 of 1 sent`, `${values[3]} ${other} · 1 of 1 sent`
    ]);
    assert.deepEqual(pages.find(page => page.title === 'Style counts').rows,
      ['Onsight: 1', 'Flash: 1', 'Redpoint: 1', 'Repeat: 1', 'Attempt: 3']);
    assert.equal(pages.some(page => ['Sent grades', 'Grade attempts/sends'].includes(page.title)), false);
    assert.equal(gradeBreakdown(s.attempts).reduce((sum, row) => sum + row.attempts, 0), 7);
    assert.equal(JSON.stringify(s), before);
  }
});

test('Sends by grade labels numerator and denominator and removes only the redundant V scale', () => {
  const h = harness(), s = createSession('Indoor', 1000, { discipline: 'boulder', system: 'V' });
  const entries = [['V', 'V2', 'Attempt'], ['V', 'V2', 'Flash'], ['V', null, 'Attempt'],
    ['V', '2', 'Attempt'], ['UIAA', 'V', 'Onsight'], ['Font', '6A', 'Repeat'],
    ['YDS', '5.10b/c', 'Attempt'], ['YDS', '5.9', 'Redpoint']];
  entries.forEach(([system, grade, style], index) => {
    startAttempt(s, 2000 + index * 2000, { discipline: system === 'YDS' ? 'lead' : 'boulder', system, grade });
    finishAttempt(s, 3000 + index * 2000, { style });
  });
  finishSession(s, 19000);
  const pages = h.historyPages(s), rows = pages.filter(page => page.title === 'Sends by grade').flatMap(page => page.rows);
  assert.equal(rows.length, 7);
  for (const label of ['V2 · 1 of 2 sent', 'Ungraded V · 0 of 1 sent', '2 V · 0 of 1 sent', 'V UIAA · 1 of 1 sent',
    '6A Font · 1 of 1 sent', '5.10b/c YDS · 0 of 1 sent', '5.9 YDS · 1 of 1 sent']) assert.ok(rows.includes(label), label);
  assert.equal(pages.some(page => ['Sent grades', 'Grade attempts/sends'].includes(page.title)), false);
  const breakdown = gradeBreakdown(s.attempts);
  assert.equal(breakdown.reduce((sum, row) => sum + row.attempts, 0), 8);
  assert.equal(breakdown.reduce((sum, row) => sum + row.sends, 0), 4);
});

test('empty climbing sessions show no invented grade and all style counts as zero', () => {
  const h = harness();
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    const s = createSession(mode, 1000); finishSession(s, 1000);
    const pages = h.historyPages(s);
    assert.deepEqual(pages.find(page => page.title === 'Sends by grade').rows, ['No climbs recorded']);
    assert.deepEqual(pages.find(page => page.title === 'Style counts').rows, styles.map(style => `${style}: 0`));
    assert.equal(pages.some(page => ['Sent grades', 'Grade attempts/sends'].includes(page.title)), false);
  }
});

test('Outdoor trip sums sampled GPS/gain/loss across every phase separately from entered climb height', () => {
  const h = harness(); const s = createSession('Outdoor', 1000, { discipline: 'rock', system: 'YDS' });
  startAttempt(s, 2000, { grade: '5.8' }); finishAttempt(s, 3000, { ascentM: 999 }); finishSession(s, 4000);
  s.phaseStats = {
    approach: { altCount: 2, gainM: 4, lossM: 1, gpsCount: 2, distanceM: 11.4 },
    prep: { altCount: 1, gainM: 0, lossM: 0, gpsCount: 0, distanceM: 999 },
    rest: { altCount: 0, gainM: 999, lossM: 999, gpsCount: 1, distanceM: 0 },
    climb: { altCount: 3, gainM: 20, lossM: 5, gpsCount: 2, distanceM: 3.6 },
    descent: { altCount: 2, gainM: 2, lossM: 30, gpsCount: 4, distanceM: 60 }
  };
  const before = JSON.stringify(s), pages = h.historyPages(s);
  assert.deepEqual(pages.find(page => page.title === 'Outdoor trip').rows,
    ['GPS distance: 75 m', 'Total gain: 26 m', 'Total loss: 36 m', 'All phases · measured only']);
  assert.ok(pages.find(page => page.title === 'Climbing totals').rows.includes('Ascent: 999 m'));
  assert.equal(JSON.stringify(s), before);
  for (const phaseStats of [{}, { rest: { altCount: 0, gpsCount: 0, gainM: 100, lossM: 100, distanceM: 100 } },
    { climb: { altCount: 1, gpsCount: 1, gainM: NaN, lossM: Infinity, distanceM: NaN } }]) {
    s.phaseStats = phaseStats;
    assert.deepEqual(h.historyPages(s).find(page => page.title === 'Outdoor trip').rows.slice(0, 3),
      ['GPS distance: —', 'Total gain: —', 'Total loss: —']);
  }
  s.phaseStats = { approach: { altCount: 1, gpsCount: 1, gainM: 0, lossM: 0, distanceM: 0 } };
  assert.deepEqual(h.historyPages(s).find(page => page.title === 'Outdoor trip').rows.slice(0, 3),
    ['GPS distance: 0 m', 'Total gain: 0 m', 'Total loss: 0 m']);
});

test('deletion commits index first, removes data and all thirteen memo slots, and leaves other records untouched', () => {
  const h = harness(); const s = h.saved(1000); h.saved(2000, 'Boulder');
  for (let pin = 0; pin <= 12; pin++) { h.memos.add(`1000/${pin}`); h.memos.add(`2000/${pin}`); }
  h.calls.length = 0;
  assert.deepEqual(h.store.deleteSaved('1000', s), { removed: true, complete: true });
  assert.deepEqual(h.calls[0], ['set', 'history']);
  assert.deepEqual(h.calls[1], ['remove', 'session-1000']);
  assert.deepEqual(h.calls.filter(c => c[0] === 'memo').map(c => c[2]), Array.from({ length: 13 }, (_, i) => i));
  assert.equal(h.store.loadSaved('1000'), null); assert.equal(h.store.loadIndex().length, 1);
  assert.equal(h.store.loadSaved('2000').mode, 'Boulder'); assert.equal(h.memos.size, 13);
});

test('index storage failure aborts deletion without touching data or audio, including silent failed writes', () => {
  for (const key of ['write', 'silentWrite']) {
    const h = harness(); const s = h.saved(); h.calls.length = 0; h.fail[key] = 'history';
    assert.throws(() => h.store.deleteSaved('1000', s));
    assert.ok(h.store.loadSaved('1000')); assert.equal(h.calls.some(c => c[0] === 'remove' || c[0] === 'memo'), false);
  }
});

test('partial cleanup stays unindexed, reports failure and can retry without allowing an orphan to revive', () => {
  const h = harness(); const s = h.saved(); h.fail.remove = 'session-1000'; h.fail.memo = 3;
  assert.deepEqual(h.store.deleteSaved('1000', s), { removed: true, complete: false });
  assert.ok(h.data.has('session-1000')); assert.equal(h.store.loadSaved('1000'), null);
  assert.equal(h.store.loadIndex().length, 0);
  delete h.fail.remove; delete h.fail.memo;
  assert.deepEqual(h.store.deleteSaved('1000', s), { removed: true, complete: true });
  assert.equal(h.data.has('session-1000'), false);
  const silent = harness(); const old = silent.saved(); silent.fail.silentRemove = 'session-1000';
  assert.equal(silent.store.deleteSaved('1000', old).complete, false);
});

test('delete guards current, stale, mismatched and noncanonical selections before changing index', () => {
  for (const change of [h => h.store.saveCurrent(createSession('Indoor', 1000)), h => { h.fail.read = 'current'; },
    h => h.data.set('current', '{broken'), h => h.data.set('current', '{}')]) {
    const h = harness(); const s = h.saved(); const before = h.data.get('history'); change(h);
    assert.throws(() => h.store.deleteSaved('1000', s)); assert.equal(h.data.get('history'), before);
  }
  const h = harness(); const s = h.saved();
  assert.throws(() => h.store.deleteSaved('1000', { ...s, mode: 'Outdoor' }));
  assert.throws(() => h.store.deleteSaved('1000', { ...s, finishedAt: 9999 }));
  assert.throws(() => h.store.deleteSaved('01000', s));
  assert.throws(() => h.store.deleteSaved('99999'));
  assert.ok(h.store.loadSaved('1000'));
});

test('native Stats paging, confirmed deletion, cleanup retry and stale action guards preserve selected records', () => {
  const h = harness(); const s = h.saved(); h.p.saved = s; h.p.openHistoryStats();
  assert.equal(h.p.view, 'historyStats'); h.click('Next'); assert.equal(h.p.historyStatsPage, 1);
  h.click('Previous'); assert.equal(h.p.historyStatsPage, 0);
  h.p.recoveryState = { owner: s, running: true }; h.click('Delete');
  assert.ok(h.p.fields.some(f => f.text === 'Its HR recovery will end'));
  h.click('Keep activity'); assert.equal(h.p.closedRecovery, undefined); assert.ok(h.store.loadSaved('1000'));
  h.click('Delete'); h.fail.memo = 1; h.click('Delete from watch');
  assert.equal(h.p.historyDeletePartial, true); assert.equal(h.p.saved, null); assert.equal(h.p.closedRecovery, true);
  assert.ok(h.p.fields.some(f => /Cleanup failed/.test(f.text)));
  delete h.fail.memo; h.click('Retry cleanup'); assert.equal(h.p.view, 'history');
  assert.equal(h.p.historyNotice, 'Deleted from watch');
  const active = h.saved(2000); h.p.saved = active; h.p.session = active;
  h.p.openHistoryStats(); assert.equal(h.p.view, 'history');
});

test('selection replacement or stale deletion cannot touch another record or unrelated recovery', () => {
  const h = harness(); const first = h.saved(); const other = h.saved(2000);
  h.p.saved = first; h.p.openHistoryStats(); h.click('Delete');
  const stale = h.p.buttons.find(b => b.text === 'Delete from watch').action;
  h.p.saved = other; stale(); assert.ok(h.store.loadSaved('1000')); assert.ok(h.store.loadSaved('2000'));
  h.p.saved = first; h.p.recoveryState = { owner: other, running: true };
  stale(); assert.equal(h.p.closedRecovery, undefined); assert.ok(h.store.loadSaved('2000'));
});

test('HR chart draws only measured dots at wall times, retaining missing and paused gaps without connecting samples', () => {
  const h = harness(); const s = createSession('Indoor', 1000); finishSession(s, 11000);
  s.pauses = [[3000, 7000]];
  s.trace = [[0, 100], [1, null], [2, 110], [4, 120], [6, 130], [9, 140], [10, 0], [11, 150]];
  assert.deepEqual(h.historyTrace(s), [[0, 100], [2, 110], [6, 130], [9, 140]]);
  h.store.saveHistory(s); h.p.saved = s; h.p.openHistoryStats();
  const pages = h.historyPages(s); h.p.historyStatsPage = pages.findIndex(p => p.chart); h.p.render();
  const dots = h.draws.filter(row => row.line_width === 3);
  assert.equal(dots.length, 4);
  assert.deepEqual(dots.map(p => p.x1 + 1), [14, 74, 194, 284]);
  assert.ok(dots.every(p => p.x2 - p.x1 === 2 && p.y1 === p.y2));
  assert.equal(h.draws.filter(row => row.line_width === 1).length, 2);
  assert.ok(h.p.fields.some(row => row.text === 'Elapsed 0:10 · measured dots'));
  assert.equal(h.p.canvasBox.y + h.p.canvasBox.h, 288);
});

test('empty, invalid or future trace never fabricates HR, and paused traces stop at pausedAt', () => {
  const h = harness(); const s = createSession('Indoor', 1000);
  s.phase = 'paused'; s.pausedAt = 5000; s.pausedPhase = 'rest';
  s.trace = [[0, 120], [2, 130], [4, 140], [5, 150]];
  assert.deepEqual(h.historyTrace(s), [[0, 120], [2, 130], [4, 140]]);
  h.p.historyChart(s, h.historyTrace(s));
  assert.ok(h.draws.filter(row => row.line_width === 3).every(row => row.x2 <= 315));
  s.trace = [[0, null], [1, 0], [2, 255], [3, NaN], [4, Infinity]];
  assert.deepEqual(h.historyTrace(s), []);
  assert.equal(h.historyPages(s).some(p => p.chart), false);
  h.p.saved = s; h.p.openHistoryStats(); assert.equal(h.p.view, 'summary');
});

test('HR zone review uses shared validation including ordered ranges and real coverage', () => {
  const h = harness(); const s = h.saved();
  s.hrZones = { range: [80, 100, 120, 140, 160, 180], ms: [1000, 0, 0, 0, 0] };
  assert.equal(h.historyPages(s).some(p => p.title === 'Heart rate zones'), true);
  s.hrCoverageMs = 500; assert.equal(h.historyPages(s).some(p => p.title === 'Heart rate zones'), false);
  s.hrCoverageMs = 1000; s.hrZones.range[2] = 90;
  assert.equal(h.historyPages(s).some(p => p.title === 'Heart rate zones'), false);
});

const lapPages = (h, s) => h.historyPages(s).filter(page => page.title === 'Laps' || page.title === 'Laps · * manual');

test('Outdoor laps interleave real manual splits and phase-end records after trip with measured distance', () => {
  const h = harness(), s = createSession('Outdoor', 1000, { discipline: 'rock', system: 'YDS' });
  setPhase(s, 'approach', 1000);
  recordTrace(s, 1000, { point: { lat: 45, lon: -120 } });
  recordTrace(s, 2000, { point: { lat: 45.0001, lon: -120 } });
  const manual = markTravelLap(s, 3000);
  assert.ok(manual.distanceM > 11 && manual.distanceM < 12);
  setPhase(s, 'rest', 4000);
  startAttempt(s, 5000, { grade: '5.9', pitchCount: 2 });
  finishAttempt(s, 7000, { style: 'Flash', ascentM: 99 });
  setPhase(s, 'descent', 8000);
  finishSession(s, 10000);
  const before = JSON.stringify(s), pages = h.historyPages(s), laps = lapPages(h, s);
  assert.deepEqual(laps, [{ title: 'Laps · * manual', rows: [
    'Approach 1* · 0:02 · 11.1 m', 'Approach 2 · 0:01 · —',
    'Climb 1 · 0:02 · 5.9', 'Descent 1 · 0:02 · —',
  ] }]);
  assert.equal(pages.findIndex(page => page.title === 'Laps · * manual'), pages.findIndex(page => page.title === 'Outdoor trip') + 1);
  assert.ok(pages.find(page => page.title === 'Climbing totals').rows.includes('Ascent: 99 m'));
  assert.equal(JSON.stringify(s), before);
  assert.equal(s.travelLaps[0].manual, true);
  assert.equal(s.travelLaps[1].manual, false);
  assert.equal(s.travelLaps[2].manual, false);
});

test('lap active durations exclude real pauses in both travel and climbs without recovery rows', () => {
  const h = harness(), s = createSession('Outdoor', 1000);
  setPhase(s, 'approach', 1000);
  pauseSession(s, 2000); resumeSession(s, 5000);
  setPhase(s, 'rest', 7000);
  startAttempt(s, 10000, { grade: '5.8' });
  pauseSession(s, 11000); resumeSession(s, 14000);
  finishAttempt(s, 16000);
  setPhase(s, 'descent', 20000);
  pauseSession(s, 21000); resumeSession(s, 24000);
  finishSession(s, 26000);
  assert.deepEqual(lapPages(h, s), [{ title: 'Laps', rows: [
    'Approach 1 · 0:03 · —', 'Climb 1 · 0:03 · 5.8', 'Descent 1 · 0:03 · —',
  ] }]);
});

test('lap pages keep four rows, continuous phase numbering and native Stats bounds', () => {
  const h = harness(), s = createSession('Outdoor', 1000);
  setPhase(s, 'approach', 1000);
  markTravelLap(s, 2000); markTravelLap(s, 3000);
  setPhase(s, 'rest', 4000);
  startAttempt(s, 5000, { grade: '5.10a' }); finishAttempt(s, 6000);
  setPhase(s, 'descent', 7000);
  markTravelLap(s, 8000); finishSession(s, 9000);
  const pages = h.historyPages(s), laps = lapPages(h, s);
  assert.deepEqual(laps.map(page => page.rows.length), [4, 2]);
  assert.deepEqual(laps[1].rows, ['Descent 1* · 0:01 · —', 'Descent 2 · 0:01 · —']);
  assert.ok(laps.every(page => page.title === 'Laps · * manual'));
  h.store.saveHistory(s); h.p.saved = s; h.p.openHistoryStats();
  h.p.historyStatsPage = pages.findIndex(page => page.title === 'Laps · * manual'); h.p.render();
  assert.deepEqual(h.p.fields.filter(field => field.y >= 116).map(field => field.y), [116, 156, 196, 236]);
  assert.ok(h.p.fields.every(field => field.y + field.size < 330));
  assert.ok(h.p.fields.every(field => field.text.length <= 36));
  h.click('Next');
  assert.ok(h.p.fields.some(field => field.text === 'Descent 2 · 0:01 · —'));
  h.click('Previous');
  assert.ok(h.p.fields.some(field => field.text === 'Approach 1* · 0:01 · —'));
});

test('measured zero distance stays zero while missing distance remains unavailable', () => {
  const h = harness(), s = createSession('Outdoor', 1000);
  setPhase(s, 'approach', 1000);
  markTravelLap(s, 2000); finishSession(s, 3000);
  s.travelLaps[0].distanceM = 0;
  assert.deepEqual(lapPages(h, s)[0].rows, ['Approach 1* · 0:01 · 0 m', 'Approach 2 · 0:01 · —']);
});

test('legacy timed climbs remain reviewable but untimed or malformed lap sets are omitted as a whole', () => {
  const h = harness(), s = createSession('Outdoor', 1000);
  setPhase(s, 'approach', 1000); setPhase(s, 'rest', 2000);
  startAttempt(s, 3000, { grade: '5.9' }); finishAttempt(s, 4000); finishSession(s, 5000);
  const legacy = JSON.parse(JSON.stringify(s)); delete legacy.travelLaps;
  assert.deepEqual(lapPages(h, legacy), [{ title: 'Laps', rows: ['Climb 1 · 0:01 · 5.9'] }]);
  delete legacy.attempts[0].finishedAt;
  assert.deepEqual(lapPages(h, legacy), []);
  for (const corrupt of [
    copy => { copy.travelLaps = {}; },
    copy => { copy.travelLaps[0].duration = 9000; },
    copy => { copy.travelLaps[0].distanceM = -1; },
    copy => { copy.travelLaps[0].manual = 'yes'; },
    copy => { copy.travelLaps[0].finishedAt = 3500; },
    copy => { copy.attempts[0].startedAt = 1500; },
  ]) {
    const copy = JSON.parse(JSON.stringify(s)); corrupt(copy);
    const before = JSON.stringify(copy);
    assert.equal(recordedLaps(copy), null);
    assert.deepEqual(lapPages(h, copy), []);
    assert.ok(h.historyPages(copy).some(page => page.title === 'Outdoor trip'));
    assert.equal(JSON.stringify(copy), before);
  }
});

test('empty Outdoor and all other modes preserve existing pages without travel tables', () => {
  const h = harness();
  for (const mode of ['Indoor', 'Boulder', 'Hangboard', 'Outdoor']) {
    const s = createSession(mode, 1000); finishSession(s, 2000);
    assert.deepEqual(lapPages(h, s), []);
    if (mode !== 'Outdoor') {
      s.travelLaps = [{ phase: 'approach', startedAt: 1000, finishedAt: 2000, duration: 1000, manual: true,
        distanceM: 20, gainM: 0, lossM: 0, avgHeartRate: null, maxHeartRate: null }];
      assert.deepEqual(lapPages(h, s), []);
    }
  }
});
