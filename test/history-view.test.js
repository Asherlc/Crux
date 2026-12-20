import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSession, startAttempt, finishAttempt, finishSession, setPhase, pauseSession, resumeSession, recordSample, recordTrace, getTotals, styles, recordedLaps, detectedFalls, markTravelLap } from '../common/session.js';
import { autoSample } from '../common/watch.js';
import { detect } from '../common/detection.js';
import { gradeBreakdown } from '../common/breakdown.js';
import { phaseSections, travelDistanceSummary } from '../common/analytics.js';
import { motionValues } from '../common/mountain.js';
import { hangProgress } from '../common/hangboard.js';
import { validatePlan } from '../common/workouts.js';
import { recordedZoneTimes, validZoneStats, zoneLoad, zonePercent, loadDays, loadTrends, trainingSources } from '../common/load.js';

const storeSource = readFileSync(new URL('../common/store.js', import.meta.url), 'utf8');
const source = readFileSync(new URL('../common/history-view.js', import.meta.url), 'utf8');

test('saved 3D travel Stats stay compact, preserve overall trip and omit unknown coverage ratios', () => {
  const h = harness(), s = createSession('Outdoor', 1000);
  s.mountain = true; s.distance3D = true; finishSession(s, 2000);
  s.phaseStats = {
    approach: { distanceM: 5, horizontalM: 3, distance3DCount: 1, gpsCount: 1 },
    descent: { distanceM: 10, horizontalM: 10, distance3DCount: 0, gpsCount: 1 },
    rest: { distanceM: 20, gpsCount: 1 },
  };
  const original = JSON.stringify(s), pages = h.historyPages(s), page = pages.find(page => page.title === '3D travel');
  assert.deepEqual(page.rows, ['Travel: 15 m', 'Horizontal: 13 m', 'Height pairs: 1/2 legs', 'Fallback: horizontal', 'Approach + descent only']);
  assert.ok(pages.find(page => page.title === 'Climbing trip').rows.includes('Trip distance: 35 m'));
  assert.ok(page.rows.every(row => row.length < 32)); assert.equal(JSON.stringify(s), original);
  delete s.phaseStats.descent.horizontalM;
  assert.ok(h.historyPages(s).find(page => page.title === '3D travel').rows.includes('Height pairs: —'));
  s.phaseStats = {};
  assert.deepEqual(h.historyPages(s).find(page => page.title === '3D travel').rows.slice(0, 3), ['Travel: —', 'Horizontal: —', 'Height pairs: —']);
  s.distance3D = false;
  assert.ok(!h.historyPages(s).some(page => page.title === '3D travel'));
  assert.ok(h.historyPages(s).find(page => page.title === 'Climbing trip').rows.includes('GPS distance: —'));
});

test('Outdoor history shows climb and rest by default while retaining legacy travel times and laps', () => {
  const h = harness(), s = createSession('Outdoor', 1000);
  finishSession(s, 61000);
  let pages = h.historyPages(s);
  assert.deepEqual(pages.find(page => page.title === 'Climbing phases').rows.slice(0, 4),
    ['Routes: 0', 'Pitches: 0', 'Climb: 0:00', 'Rest/belay: 1:00']);
  assert.equal(pages.find(page => page.title === 'Climbing phases').rows.some(row => row.startsWith('Approach:')), false);
  s.durations = { approach: 10000, prep: 5000, descent: 20000 };
  s.phase = 'finished'; s.finishedAt = 61000;
  pages = h.historyPages(s);
  assert.deepEqual(pages.find(page => page.title === 'Travel phases').rows,
    ['Approach: 0:10', 'Preparation: 0:05', 'Descent: 0:20']);
});
function harness() {
  const reads = { index: 0, saved: [] };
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
  const { historyViews, historyPages, historyTrace } = new Function('ui', 'getTotals', 'hangProgress', 'loadIndex', 'loadSaved', 'deleteSaved', 'recordedZoneTimes', 'validZoneStats', 'styles', 'gradeBreakdown', 'phaseSections', 'recordedLaps', 'zoneLoad', 'loadDays', 'loadTrends', 'trainingSources',
    'motionValues', 'travelDistanceSummary', 'zonePercent', 'detectedFalls', source.replace(/^import .*;\n/gm, '').replace(/^export /gm, '') + '\nreturn {historyViews,historyPages,historyTrace};')(
      ui, getTotals, hangProgress, onError => { reads.index++; return store.loadIndex(onError); }, id => { reads.saved.push(id); return store.loadSaved(id); }, store.deleteSaved, recordedZoneTimes, validZoneStats, styles, gradeBreakdown, phaseSections, recordedLaps, zoneLoad, loadDays, loadTrends, trainingSources, motionValues, travelDistanceSummary, zonePercent, detectedFalls);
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
    show(view) { this.view = view; if (view === 'historyStats' || view === 'historyDelete' || view === 'historyLoad') this.render(); },
    render() { this.fields = []; this.buttons = []; if (this.view === 'historyStats') this.historyStatsView(); else if (this.view === 'historyDelete') this.historyDeleteView(); else if (this.view === 'historyLoad') this.historyLoadView(); },
    closeRecovery() { this.closedRecovery = true; this.recoveryState = null; }, endNote() {}
  }, historyViews);
  return { p, store, data, memos, calls, fail, draws, reads, historyPages, historyTrace,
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
    'Average: 110 bpm', 'Maximum: 120 bpm', 'HR coverage: 2:00', 'Calories: 5.5 kcal', 'Z5 ≥160 bpm · 0:05 · 4%']) assert.ok(rows.includes(row), row);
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
  assert.equal(h.historyPages(s).some(page => ['Sends by grade', 'Style counts', 'Climbing trip'].includes(page.title)), false);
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

test('Climbing trip sums sampled GPS/gain/loss across every phase separately from entered climb height', () => {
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
  assert.deepEqual(pages.find(page => page.title === 'Climbing trip').rows,
    ['GPS distance: 75 m', 'Total gain: 26 m', 'Total loss: 36 m', 'All phases · measured only']);
  assert.ok(pages.find(page => page.title === 'Climbing totals').rows.includes('Ascent: 999 m'));
  assert.equal(JSON.stringify(s), before);
  for (const phaseStats of [{}, { rest: { altCount: 0, gpsCount: 0, gainM: 100, lossM: 100, distanceM: 100 } },
    { climb: { altCount: 1, gpsCount: 1, gainM: NaN, lossM: Infinity, distanceM: NaN } }]) {
    s.phaseStats = phaseStats;
    assert.deepEqual(h.historyPages(s).find(page => page.title === 'Climbing trip').rows.slice(0, 3),
      ['GPS distance: —', 'Total gain: —', 'Total loss: —']);
  }
  s.phaseStats = { approach: { altCount: 1, gpsCount: 1, gainM: 0, lossM: 0, distanceM: 0 } };
  assert.deepEqual(h.historyPages(s).find(page => page.title === 'Climbing trip').rows.slice(0, 3),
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
  assert.equal(pages.findIndex(page => page.title === 'Laps · * manual'), pages.findIndex(page => page.title === 'Climbing trip') + 1);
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
    assert.ok(h.historyPages(copy).some(page => page.title === 'Climbing trip'));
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


function zoneSession(startedAt, finishedAt, changes = {}) {
  const s = createSession('Indoor', startedAt);
  finishSession(s, finishedAt);
  return Object.assign(s, { hrZones: { range: [80, 100, 120, 140, 160, 180], ms: [60000, 0, 0, 0, 0] }, hrCoverageMs: 60000 }, changes);
}
function overnightLoad() {
  const start = new Date(2026, 11, 17, 23, 59).getTime();
  const midnight = new Date(2026, 11, 18).getTime();
  return zoneSession(start, midnight + 60000, {
    hrZones: { range: [80, 100, 120, 140, 160, 180], ms: [60000, 60000, 0, 0, 0] },
    hrCoverageMs: 120000,
    hrDays: [[start, 0, 0, 0, 0, 0, 0], [midnight, 60000, 60000, 0, 0, 0, 0]],
  });
}

test('saved Load Stats show actual total AU, measured below-zone zero and genuine overnight dates only', () => {
  const h = harness();
  const s = overnightLoad();
  const pages = h.historyPages(s);
  const load = pages.find(page => page.title === 'Zone load');
  assert.ok(load.rows.includes('Total · 3 AU'));
  const daily = pages.find(page => page.title === 'Daily zone load');
  assert.deepEqual(daily.rows, ['2026-12-17 · 1 AU', '2026-12-18 · 2 AU']);
  s.hrZones.ms = [0, 0, 0, 0, 0];
  delete s.hrDays;
  const zero = h.historyPages(s).find(page => page.title === 'Zone load');
  assert.ok(zero.rows.includes('Total · 0 AU'));
  assert.ok(zero.rows.includes('Measured below zone 1'));
  s.hrZones.ms = [1000, 0, 0, 0, 0];
  assert.ok(h.historyPages(s).find(page => page.title === 'Zone load').rows.includes('Total · <0.1 AU'));
  s.hrZones.ms = [0, 0, 0, 0, 0];
  s.hrCoverageMs = 0;
  assert.equal(h.historyPages(s).some(page => page.title === 'Zone load'), false);
  s.hrCoverageMs = 120000;
  s.hrZones.range = [80, 80, 120, 140, 160, 180];
  assert.equal(h.historyPages(s).some(page => page.title === 'Zone load'), false);
});

test('saved zones show inclusive recorded thresholds and measured shares in one five-row page', () => {
  const h = harness();
  const s = zoneSession(1000, 121000, {
    hrZones: { range: [90, 110, 130, 150, 170, 254], ms: [500, 1000, 20000, 0, 78400] },
    hrCoverageMs: 100000,
  });
  const before = JSON.stringify(s);
  const pages = h.historyPages(s);
  assert.deepEqual(pages.filter(page => page.title === 'Heart rate zones').map(page => page.rows), [[
    'Z1 ≥90 bpm · <1s · <1%', 'Z2 ≥110 bpm · 0:01 · 1%', 'Z3 ≥130 bpm · 0:20 · 20%',
    'Z4 ≥150 bpm · 0:00 · 0%', 'Z5 ≥170 bpm · 1:18 · 78%',
  ]]);
  const load = pages.find(page => page.title === 'Zone load');
  assert.ok(load.rows.includes('Below Z1 · <1s · <1%'));
  assert.ok(pages.every(page => page.rows.length <= 5));
  assert.equal(JSON.stringify(s), before);
  delete s.hrCoverageMs;
  const legacy = h.historyPages(s);
  assert.ok(legacy.find(page => page.title === 'Heart rate zones').rows.includes('Z5 ≥170 bpm · 1:18 · 78%'));
  assert.ok(legacy.find(page => page.title === 'Zone load').rows.includes('Below Z1 · —'));
  s.hrZones.ms = [1, 0, 0, 0, 99999];
  const nearAll = h.historyPages(s).find(page => page.title === 'Heart rate zones');
  assert.equal(nearAll.rows[4], 'Z5 ≥170 bpm · 1:39 · >99%');
});

test('all-below, known zero and missing coverage stay distinct with compact load rows', () => {
  const h = harness(), s = zoneSession(1000, 61000);
  s.hrZones.ms = [0, 0, 0, 0, 0];
  const pages = h.historyPages(s);
  assert.ok(pages.find(page => page.title === 'Heart rate zones').rows.every(row => row.endsWith('0%')));
  const load = pages.find(page => page.title === 'Zone load');
  assert.equal(load.rows.length, 5);
  assert.ok(load.rows.includes('Below Z1 · 1:00 · 100%'));
  s.hrCoverageMs = 0;
  assert.ok(h.historyPages(s).find(page => page.title === 'Heart rate zones').rows.every(row => row.endsWith(' · —')));
  delete s.hrCoverageMs;
  assert.equal(h.historyPages(s).some(page => page.title === 'Zone load'), false);
  s.hrZones.ms[0] = 60000;
  s.hrCoverageMs = 60000;
  const known = h.historyPages(s);
  assert.equal(known.find(page => page.title === 'Heart rate zones').rows[0], 'Z1 ≥80 bpm · 1:00 · 100%');
  assert.equal(known.find(page => page.title === 'Zone load').rows.some(row => row.startsWith('Below Z1')), false);
  h.store.saveHistory(s); h.p.saved = s; h.p.openHistoryStats();
  h.p.historyStatsPage = known.findIndex(page => page.title === 'Heart rate zones'); h.p.render();
  const rows = h.p.fields.filter(field => /^Z[1-5] ≥/.test(field.text));
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map(row => row.y), [116, 156, 196, 236, 276]);
  assert.ok(rows.every(row => row.size === 18 && row.y + row.size + 14 < 330 && row.text.length < 30));
});

test('zone rows retain full multiday times with BPM units and compact shares', () => {
  const h = harness();
  for (const days of [7, 30, 365]) {
    const ms = days * 86400000;
    const s = zoneSession(1000, 1000 + ms + 1, {
      hrZones: { range: [100, 130, 160, 200, 240, 254], ms: [1, 0, 0, 0, ms] }, hrCoverageMs: ms + 1,
    });
    const rows = h.historyPages(s).find(page => page.title === 'Heart rate zones').rows;
    assert.equal(rows[4], `Z5 ≥240 bpm · ${days * 1440}:00 · >99%`);
    assert.equal(rows.length, 5);
    assert.ok(rows.every(row => row.length <= 32));
  }
});

test('genuine measured daily AU Stats page at five rows and malformed breakdown keeps only the legacy total', () => {
  const h = harness();
  const start = new Date(2026, 11, 10, 12).getTime();
  const checkpoints = Array.from({ length: 6 }, (_, i) => [new Date(2026, 11, 10 + i, 12).getTime(), i * 60000, i * 60000, 0, 0, 0, 0]);
  const s = zoneSession(start, checkpoints.at(-1)[0] + 60000, {
    hrZones: { range: [80, 100, 120, 140, 160, 180], ms: [360000, 0, 0, 0, 0] }, hrCoverageMs: 360000, hrDays: checkpoints,
  });
  const daily = h.historyPages(s).filter(page => page.title === 'Daily zone load');
  assert.deepEqual(daily.map(page => page.rows.length), [5, 1]);
  assert.ok(daily.flatMap(page => page.rows).every(row => row.endsWith('1 AU')));
  for (const page of h.historyPages(s).filter(page => ['Zone load', 'Daily zone load'].includes(page.title))) {
    assert.ok(page.rows.every(row => row.length <= 29), page.rows.join(' / '));
  }
  s.hrDays[1][1] = -1;
  const fallback = h.historyPages(s);
  assert.equal(fallback.some(page => page.title === 'Daily zone load'), false);
  assert.ok(fallback.find(page => page.title === 'Zone load').rows.includes('Total · 6 AU'));
});

test('watch load reads only twelve saved logs on explicit open and caches formatted pages without private history', t => {
  const now = new Date(2026, 11, 18, 12).getTime();
  t.mock.method(Date, 'now', () => now);
  const h = harness();
  const index = [];
  for (let i = 0; i < 14; i++) {
    const s = zoneSession(now - (i + 1) * 3600000, now - (i + 1) * 3600000 + 120000, { notes: 'PRIVATE MEMO', trace: [[0, 120, 1, 37, -122]], gps: { pins: [{ lat: 37, lon: -122 }] } });
    index.push({ id: String(s.startedAt), mode: s.mode, count: 0 });
    h.data.set('session-' + s.startedAt, JSON.stringify(s));
  }
  h.data.set('history', JSON.stringify(index));
  assert.equal(h.reads.saved.length, 0);
  h.p.view = 'history';
  const writes = h.calls.length;
  h.p.openHistoryLoad();
  assert.equal(h.p.view, 'historyLoad');
  assert.equal(h.reads.saved.length, 12);
  assert.equal(h.reads.index, 1);
  assert.equal(h.calls.length, writes);
  assert.ok(h.p.historyLoad.pages[0].rows.includes('7d · 12 AU · 12/12'));
  const snapshot = JSON.stringify(h.p.historyLoad);
  for (const value of ['PRIVATE MEMO', 'gps', 'pins', 'trace', 'hrZones', 'startedAt']) assert.equal(snapshot.includes(value), false);
  h.click('Next'); h.click('Next'); h.click('Next');
  assert.equal(h.reads.saved.length, 12);
  assert.equal(h.reads.index, 1);
  assert.ok(h.p.historyLoad.pages.every(page => page.rows.length <= 5));
});

test('empty watch load is one clear page while bad saved records and overlaps are disclosed honestly', t => {
  const now = new Date(2026, 11, 18, 12).getTime();
  t.mock.method(Date, 'now', () => now);
  const h = harness();
  h.p.view = 'history';
  h.p.openHistoryLoad();
  assert.equal(h.p.historyLoad.pages.length, 1);
  assert.ok(h.p.historyLoad.pages[0].rows.includes('No retained watch logs'));
  assert.deepEqual(h.p.buttons.map(button => button.text), ['Back']);
  assert.equal(h.p.buttons[0].y, 394);
  assert.equal(h.p.buttons[0].x + h.p.buttons[0].w / 2, 240);
  assert.equal(h.p.fields.find(field => field.y === 83).text, 'Watch-only retained logs');
  h.click('Back');
  const s = zoneSession(now - 3600000, now - 3480000);
  const duplicate = zoneSession(s.startedAt + 1000, s.finishedAt + 1000, { hrCoverageMs: 30000,
    hrZones: { range: [80, 100, 120, 140, 160, 180], ms: [30000, 0, 0, 0, 0] } });
  const missing = zoneSession(now - 7200000, now - 7080000, { hrZones: null });
  for (const saved of [s, duplicate, missing]) h.store.saveHistory(saved);
  const index = h.store.loadIndex();
  index.push({ id: 'broken', mode: 'Indoor' });
  h.data.set('history', JSON.stringify(index));
  h.p.openHistoryLoad();
  const rows = h.p.historyLoad.pages.flatMap(page => page.rows);
  assert.ok(rows.includes('7d · 1 AU · 1/2'));
  assert.ok(rows.includes('1 overlap omitted in 42d'));
  assert.ok(rows.includes('1 unreadable/invalid log'));
  assert.ok(rows.includes('1 unmeasured in 42d'));
  assert.ok(rows.includes('1 partial / 0 unknown HR'));
});

test('overnight watch totals and daily rows use actual observed days without duplicating session counts', t => {
  const now = new Date(2026, 11, 18, 12).getTime();
  t.mock.method(Date, 'now', () => now);
  const h = harness();
  h.store.saveHistory(overnightLoad());
  h.p.view = 'history';
  h.p.openHistoryLoad();
  assert.ok(h.p.historyLoad.pages[0].rows.includes('7d · 3 AU · 1/1'));
  const rows = h.p.historyLoad.pages.slice(2).flatMap(page => page.rows);
  assert.ok(rows.includes('2026-12-17 · 1 AU · 1/1'));
  assert.ok(rows.includes('2026-12-18 · 2 AU · 1/1'));
});

test('load opening cancels during a lost-focus read and stale paging callbacks cannot revive closed data', () => {
  const h = harness();
  h.saved();
  const load = h.store.loadSaved;
  h.store.loadSaved = id => {
    h.p.focusLost = true;
    h.p.closeHistoryLoad();
    return load(id);
  };
  h.p.view = 'history';
  h.p.openHistoryLoad();
  assert.equal(h.p.view, 'history');
  assert.equal(h.p.historyLoad, null);
  h.p.focusLost = false;
  h.store.loadSaved = load;
  h.p.openHistoryLoad();
  const next = h.p.buttons.find(button => button.text === 'Next').action;
  h.p.closeHistoryLoad();
  h.p.view = 'home';
  next();
  assert.equal(h.p.view, 'home');
  assert.equal(h.p.historyLoad, null);
});


test('single observed date stays explicit even across midnight and only overnight fallback has unavailable split', () => {
  const h = harness();
  const start = new Date(2026, 11, 17, 23, 58).getTime();
  const nextDay = new Date(2026, 11, 18, 0, 1).getTime();
  const s = zoneSession(start, nextDay, { hrDays: [[start, 0, 0, 0, 0, 0, 0]] });
  assert.equal(loadDays(s)[0].fallback, undefined);
  let page = h.historyPages(s).find(page => page.title === 'Zone load');
  assert.ok(page.rows.includes('Observed 2026-12-17'));
  assert.equal(page.rows.some(row => row.includes('unavailable')), false);
  delete s.hrDays;
  page = h.historyPages(s).find(page => page.title === 'Zone load');
  assert.ok(page.rows.includes('Daily split unavailable'));
  s.finishedAt = start + 60000;
  page = h.historyPages(s).find(page => page.title === 'Zone load');
  assert.ok(page.rows.includes('Observed 2026-12-17'));
});

test('watch rolling windows show 7d prior 7d and 42d measured totals and scope partial coverage over all retained logs', t => {
  const now = new Date(2026, 11, 18, 12).getTime();
  t.mock.method(Date, 'now', () => now);
  const h = harness();
  for (const [ago, zone] of [[1, 0], [8, 1], [30, 2], [60, 0]]) {
    const startedAt = now - ago * 86400000;
    const ms = [0, 0, 0, 0, 0]; ms[zone] = 60000;
    h.store.saveHistory(zoneSession(startedAt, startedAt + 120000, { hrZones: { range: [80, 100, 120, 140, 160, 180], ms } }));
  }
  h.p.view = 'history';
  h.p.openHistoryLoad();
  assert.ok(h.p.historyLoad.pages[0].rows.includes('7d · 1 AU · 1/1'));
  assert.ok(h.p.historyLoad.pages[0].rows.includes('Prior 7d · 2 AU · 1/1'));
  assert.ok(h.p.historyLoad.pages[0].rows.includes('42d · 6 AU · 3/3'));
  const scope = h.p.historyLoad.pages[1];
  assert.equal(scope.title, 'All retained HR coverage');
  assert.ok(scope.rows.includes('4 partial / 0 unknown HR'));
  for (const page of h.p.historyLoad.pages) {
    assert.ok(page.rows.length <= 5);
    assert.ok(page.rows.every(row => row.length <= 29), page.rows.join(' / '));
  }
});

test('missing index remains empty while malformed JSON nonarrays and read failures show unavailable', () => {
  const h = harness();
  assert.deepEqual(h.store.loadIndex(), []);
  assert.deepEqual(h.store.loadIndex(null), []);
  h.p.view = 'history';
  h.p.openHistoryLoad();
  assert.ok(h.p.historyLoad.pages[0].rows.includes('No retained watch logs'));
  for (const raw of ['{broken', '{}', 'null', '123', '"invalid"']) {
    h.data.set('history', raw);
    if (raw === '{broken') {
      assert.deepEqual(h.store.loadIndex(), [], 'normal callers retain their existing fallback');
      assert.equal(h.store.loadIndex(null), null);
    }
    h.p.closeHistoryLoad();
    h.p.view = 'history';
    h.p.openHistoryLoad();
    assert.equal(h.p.historyLoad.pages.length, 1);
    assert.ok(h.p.historyLoad.pages[0].rows.includes('Load unavailable'));
    assert.deepEqual(h.p.buttons.map(button => button.text), ['Back']);
    assert.equal(h.p.fields.find(field => field.y === 83).text, 'Watch-only retained logs');
    assert.equal(h.p.historyLoad.pages[0].rows.includes('No retained watch logs'), false);
    assert.equal(h.data.get('history'), raw);
  }
  h.fail.read = 'history';
  assert.deepEqual(h.store.loadIndex(), []);
  assert.equal(h.store.loadIndex(null), null);
  h.p.closeHistoryLoad();
  h.p.view = 'history';
  h.p.openHistoryLoad();
  assert.ok(h.p.historyLoad.pages[0].rows.includes('Load unavailable'));
  assert.equal(h.calls.length, 0);
});

test('saved Outdoor motion retains measured trip and manual lap history', () => {
  const h = harness();
  const s = createSession('Outdoor', 1000, { discipline: 'rock', system: 'YDS' });
  s.mountain = true;
  setPhase(s, 'approach', 1000);
  recordTrace(s, 1000, { point: { lat: 37, lon: -122 } });
  recordTrace(s, 6000, { point: { lat: 37.0002, lon: -122 } });
  s.motion = { distanceM: 22.2, speedMs: 5000, cadenceSteps: 10, cadenceMs: 5000,
    strideM: 22.2, strideSteps: 10, verticalM: 2, verticalMs: 5000, maxSpeed: 4.44 };
  s.phaseStats.approach = { ...s.phaseStats.approach, gpsCount: 2, distanceM: 22.2, altCount: 2, gainM: 2, lossM: 0 };
  s.travelLaps = [{ phase: 'approach', startedAt: 1000, finishedAt: 6000, duration: 5000,
    manual: false, trigger: 'distance', distanceM: 22.2, gainM: 2, lossM: 0, avgHeartRate: null, maxHeartRate: null }];
  s.travelLap.startedAt = 6000;
  markTravelLap(s, 7000);
  finishSession(s, 33000);
  h.store.saveHistory(s);
  const index = h.store.loadIndex();
  assert.equal(index.length, 1);
  assert.equal(index[0].id, String(s.startedAt));
  assert.equal(index[0].mode, 'Outdoor');
  assert.equal(index[0].mountain, true);
  const stored = h.store.loadSaved(String(s.startedAt));
  const pages = h.historyPages(stored);
  const laps = pages.filter(page => page.title === 'Laps · D auto * manual');
  assert.equal(laps.length, 1);
  assert.ok(laps[0].rows.some(row => row.startsWith('Approach 1D ·')));
  assert.ok(laps[0].rows.some(row => row.startsWith('Approach 2* ·')));
  const position = pages.findIndex(page => page.title === 'Climbing trip');
  assert.equal(pages[position + 2].title, 'Laps · D auto * manual');
  assert.deepEqual(pages[position].rows.slice(0, 3), ['GPS distance: 22.2 m', 'Total gain: 2 m', 'Total loss: 0 m']);
  assert.ok(pages.some(page => page.title === 'Mountain'));
  const legacy = createSession('Outdoor', 40000);
  finishSession(legacy, 41000); h.store.saveHistory(legacy);
  assert.equal(Object.hasOwn(h.store.loadIndex().find(entry => entry.id === '40000'), 'mountain'), false);
});

test('Mountain Stats preserve missing values and never appear for ordinary Outdoor motion', () => {
  const h = harness();
  const s = createSession('Outdoor', 1000);
  finishSession(s, 2000); s.mountain = true;
  for (const motion of [undefined, {}, { speedMs: 0 }]) {
    s.motion = motion;
    assert.equal(h.historyPages(s).some(page => page.title === 'Mountain'), false);
  }
  s.motion = { cadenceSteps: 0, cadenceMs: 1000 };
  assert.deepEqual(h.historyPages(s).find(page => page.title === 'Mountain').rows, [
    'Avg speed: —', 'Top speed: —', 'Pace: —', 'Cadence: 0 steps/min', 'Step length: —',
  ]);
  delete s.mountain;
  assert.equal(h.historyPages(s).some(page => page.title === 'Mountain'), false);
});

test('Mountain saved pace rounds seconds and step length retains hundredths', () => {
  const h = harness();
  const s = createSession('Outdoor', 1000);
  s.mountain = true;
  finishSession(s, 11000);
  s.motion = { distanceM: 38.92, speedMs: 10000, cadenceSteps: 20, cadenceMs: 10000,
    strideM: 38.92, strideSteps: 20, maxSpeed: 3.892 * 3.6 };
  const rows = h.historyPages(s).find(page => page.title === 'Mountain').rows;
  assert.deepEqual(rows, ['Avg speed: 14 km/h', 'Top speed: 14 km/h', 'Pace: 4:17 /km',
    'Cadence: 120 steps/min', 'Step length: 1.95 m']);
});


function estimatedFallSession(mode = 'Indoor') {
  const discipline = mode === 'Indoor' ? 'lead' : 'rock';
  const s = createSession(mode, 1000, { discipline, system: 'YDS' });
  s.auto = false; s.leadFalls = true;
  const start = 11000, state = {};
  startAttempt(s, start, { discipline, system: 'YDS', grade: '5.9' });
  const sample = (offset, altitude) => {
    recordSample(s, { altitude });
    autoSample(s, state, start + offset, altitude, detect);
  };
  for (const [at, altitude] of [[0, 0], [1000, 1], [2000, 3.2], [3000, 3.5], [4000, 6], [5000, 3], [6000, 4.6]]) sample(at, altitude);
  pauseSession(s, start + 7000); resumeSession(s, start + 12000);
  for (const [at, altitude] of [[13000, 4.6], [14000, 6], [15000, 3], [16000, 4.6]]) sample(at, altitude);
  finishAttempt(s, start + 20000, { style: 'Attempt' });
  finishSession(s, start + 21000);
  return s;
}
const fallPages = (h, s) => h.historyPages(s).filter(page => page.title === 'Fall estimates');

test('real Indoor lead and Outdoor rock detections appear immediately after climbing totals at confirmation wall offsets', () => {
  for (const mode of ['Indoor', 'Outdoor']) {
    const h = harness(), s = estimatedFallSession(mode), before = JSON.stringify(s);
    assert.equal(s.hrCount, 0, 'detector fixture does not fabricate HR');
    assert.equal(s.attempts[0].falls, 2);
    const pages = h.historyPages(s), index = pages.findIndex(page => page.title === 'Climbing totals');
    assert.deepEqual(pages[index + 1], { title: 'Fall estimates', rows: [
      'Min:sec into climb · first 12', 'Climb 1 · 0:06 · 3 m', 'Climb 1 · 0:16 · 3 m',
    ] });
    assert.equal(fallPages(h, s).length, 1, 'no instructions-only page or extra swipe');
    assert.equal(pages.some(page => page.rows.some(row => row.includes('0:05 · 3 m') || row.includes('0:11 · 3 m'))), false);
    assert.ok(pages.every(page => page.rows.length <= 5));
    assert.equal(JSON.stringify(s), before);
    const legacy = JSON.parse(before); delete legacy.attempts[0].fallEvents;
    assert.deepEqual(pages.filter(page => page.title !== 'Fall estimates'), h.historyPages(legacy));
  }
});

test('edited fall summaries remain independent and grouped attempts never acquire invented inner pitch timings', () => {
  const h = harness(), s = estimatedFallSession('Outdoor');
  const expected = fallPages(h, s);
  s.attempts[0].falls = 0; s.attempts[0].maxFallM = 200;
  s.attempts[0].pitchCount = 5; s.attempts[0].linkedPitch = true;
  const before = JSON.stringify(s), pages = h.historyPages(s);
  assert.deepEqual(fallPages(h, s), expected);
  const totals = pages.find(page => page.title === 'Climbing totals');
  assert.ok(totals.rows.includes('Falls: 0')); assert.ok(totals.rows.includes('Max fall: 200 m'));
  assert.ok(pages.find(page => page.title === 'Climbing phases').rows.includes('Pitches: 5'));
  assert.ok(expected.flatMap(page => page.rows.slice(1)).every(row => row.startsWith('Climb 1 ·')));
  assert.equal(JSON.stringify(s), before);
});

test('recorded first-twelve caps paginate four detections per page and preserve original climb order', () => {
  const h = harness(), s = createSession('Outdoor', 1000, { discipline: 'rock', system: 'YDS' });
  startAttempt(s, 2000, { discipline: 'rock', pitchCount: 4 });
  for (let i = 1; i <= 13; i++) recordSample(s, { fallM: i / 2, at: 2000 + i * 1000 });
  finishAttempt(s, 17000);
  startAttempt(s, 18000, { discipline: 'rock', nextPitch: true, pitchCount: 2 });
  recordSample(s, { fallM: 2.25, at: 19000 }); recordSample(s, { fallM: 0.01, at: 20000 });
  finishAttempt(s, 21000); finishSession(s, 22000);
  const pages = fallPages(h, s);
  assert.deepEqual(pages.map(page => page.rows.length), [5, 5, 5, 3]);
  const rows = pages.flatMap(page => page.rows.slice(1));
  assert.equal(rows.length, 14);
  assert.equal(rows[0], 'Climb 1 · 0:01 · 0.5 m');
  assert.equal(rows[11], 'Climb 1 · 0:12 · 6 m');
  assert.equal(rows[12], 'Climb 2 · 0:01 · 2.3 m');
  assert.equal(rows[13], 'Climb 2 · 0:02 · <0.1 m');
  assert.equal(rows.some(row => row.includes('0:13')), false);
  assert.ok(h.historyPages(s).find(page => page.title === 'Climbing totals').rows.includes('Falls: 15'));
  h.store.saveHistory(s); h.p.saved = s; h.p.openHistoryStats();
  h.p.historyStatsPage = h.historyPages(s).findIndex(page => page.title === 'Fall estimates');
  h.p.render();
  const fields = h.p.fields.filter(field => field.y >= 116 && field.y <= 276);
  assert.deepEqual(fields.map(field => field.y), [116, 156, 196, 236, 276]);
  assert.ok(fields.every(field => field.size === 18 && field.y + field.size + 14 < 330 && field.text.length <= 32));
  assert.deepEqual(h.p.buttons.map(button => button.text), ['Previous', 'Next', 'Back', 'Delete']);
});

test('legacy and unsupported climbing modes never infer detector events from fall totals', () => {
  const h = harness(), original = estimatedFallSession();
  const legacy = JSON.parse(JSON.stringify(original)); delete legacy.attempts[0].fallEvents;
  legacy.attempts[0].falls = 10; legacy.attempts[0].maxFallM = 30;
  assert.deepEqual(fallPages(h, legacy), []);
  for (const [mode, discipline] of [['Indoor', 'top-rope'], ['Boulder', 'boulder'], ['Hangboard', 'hangboard'],
    ['Outdoor', 'ice'], ['Outdoor', 'mixed'], ['Outdoor', 'aid'], ['Outdoor', 'alpine']]) {
    const s = JSON.parse(JSON.stringify(original));
    s.mode = mode; s.attempts[0].discipline = discipline;
    assert.deepEqual(detectedFalls(s, s.attempts[0]), []);
    assert.deepEqual(fallPages(h, s), []);
  }
});

test('malformed detector tuples stay hidden through the real helper without duplicating validation or mutating saved inputs', () => {
  const h = harness();
  const mutations = [
    a => { a.fallEvents = null; }, a => { a.fallEvents = {}; }, a => { a.fallEvents[0] = null; },
    a => { delete a.fallEvents[0]; }, a => { a.fallEvents[0].push('extra'); },
    a => { a.fallEvents[0][0] = a.startedAt - 1; }, a => { a.fallEvents[0][0] = a.finishedAt + 1; },
    a => { a.fallEvents[0][0] += 0.5; }, a => { a.fallEvents[1][0] = a.fallEvents[0][0]; },
    a => { a.fallEvents[0][1] = 0; }, a => { a.fallEvents[0][1] = -1; }, a => { a.fallEvents[0][1] = Infinity; },
    a => { a.fallEvents[0][0] = a.startedAt + 8000; }, a => { delete a.finishedAt; },
    a => { a.fallEvents = Array(13).fill(a.fallEvents[0]); },
  ];
  for (const corrupt of mutations) {
    const s = estimatedFallSession(); corrupt(s.attempts[0]);
    const before = JSON.stringify(s);
    assert.deepEqual(detectedFalls(s, s.attempts[0]), []);
    assert.deepEqual(fallPages(h, s), []);
    assert.equal(JSON.stringify(s), before);
  }
});

test('six measured zones split over two watch pages without changing weighted load', () => {
  const h = harness(), s = zoneSession(1000, 61000, { hrZoneSource: 'custom', zone6Ms: 20000 });
  s.hrZones.ms = [0,0,0,0,60000];
  const pages = h.historyPages(s).filter(page => page.title.startsWith('Heart rate zones'));
  assert.deepEqual(pages.map(p => p.rows.length), [3,3]);
  assert.match(pages[1].rows[2], /Z6 ≥180 bpm · 0:20 · 33%/);
  assert.equal(zoneLoad(s), 5);
});
