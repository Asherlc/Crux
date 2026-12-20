import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { periodStats, periodSeries } from '../common/periods.js';
import { localDate } from '../common/workouts.js';
import { shiftDay } from '../common/program.js';
import { gradeRank } from '../common/grades.js';
import { styles, createSession, startAttempt, finishAttempt, finishSession } from '../common/session.js';

const source = readFileSync(new URL('../setting/periods.js', import.meta.url), 'utf8');
const native = Object.fromEntries(['View', 'Text', 'Button', 'TextInput'].map(type => [type, (props, children = []) => ({ type, props, children })]));
const all = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children || []).flatMap(all)];
const texts = tree => all(tree).filter(node => node.type === 'Text').flatMap(node => node.children).map(String);
const buttons = tree => all(tree).filter(node => node.type === 'Button');
const bars = tree => all(tree).filter(node => node.type === 'View' && node.props.style?.height === '4px' && node.props.style?.width === '100%' && node.props.style?.backgroundColor === '#101a25');
function activity(date, mode = 'Outdoor', options = {}) {
  const startedAt = new Date(date + 'T10:00:00').getTime();
  const discipline = mode === 'Outdoor' ? 'rock' : mode === 'Boulder' ? 'boulder' : mode === 'Hangboard' ? 'hangboard' : 'lead';
  const session = createSession(mode, startedAt, { discipline, system: mode === 'Boulder' ? 'V' : 'YDS' });
  if (mode === 'Hangboard') session.plan = { exercises: [{ discipline: 'hangboard', name: 'Edge', climbSeconds: 10, restSeconds: 0, reps: 2 }] };
  else {
    const grades = options.grades || [mode === 'Boulder' ? 'V3' : '5.9'];
    grades.forEach((grade, index) => {
      startAttempt(session, startedAt + 1000 + index * 3000, { system: options.system || (mode === 'Boulder' ? 'V' : 'YDS'), grade });
      finishAttempt(session, startedAt + 3000 + index * 3000, { style: options.style || 'Redpoint', ...(options.ascent === undefined ? {} : { ascentM: options.ascent }) });
    });
    if (options.group) session.attempts[0].pitchCount = options.group;
  }
  if (options.zone !== undefined) {
    session.hrZones = { range: [90, 110, 130, 150, 170, 190], ms: [options.zone * 60000, 0, 0, 0, 0] };
    session.hrCoverageMs = 600000;
  }
  if (options.distance !== undefined) session.phaseStats.rest = { ...session.phaseStats.rest, gpsCount: 1, distanceM: options.distance };
  finishSession(session, startedAt + 600000);
  return { session, ...(options.excluded ? { trainingExcluded: true } : {}) };
}
function harness(t, history = [], mode = 'all') {
  const clock = { now: new Date(2026, 11, 18, 12).getTime() };
  t.mock.method(Date, 'now', () => clock.now);
  const view = { tab: 'Trends', periods: true, mode, range: 'today', from: '2026-12-18' };
  const calls = { reads: 0, stats: 0, series: 0, refreshes: 0 };
  let malformed = false;
  const storage = {
    getItem(key) { assert.equal(key, 'crux.view'); calls.reads++; return malformed ? 'broken' : JSON.stringify(view); },
    setItem() { throw Error('No writes allowed'); }, removeItem() { throw Error('No writes allowed'); }
  };
  const { periodsView } = new Function(...Object.keys(native), 'periodStats', 'periodSeries', 'localDate', 'shiftDay', 'gradeRank', 'styles',
    source.replace(/^import .*;\n/gm, '').replace('export function periodsView', 'function periodsView') + '\nreturn { periodsView };')(
      ...Object.values(native), (...args) => { calls.stats++; return periodStats(...args); },
      (...args) => { calls.series++; return periodSeries(...args); }, localDate, shiftDay, gradeRank, styles);
  const h = { history, mode, view, clock, storage, calls, tree: null,
    render() { this.tree = periodsView(storage, this.history, this.mode, () => { calls.refreshes++; this.render(); }); return this.tree; },
    click(label) { const node = buttons(this.tree).find(node => node.props.label === label); assert.ok(node, label); node.props.onClick(); },
    pick(index) { const node = buttons(this.tree).find(node => /^([AB]+ )?\d{4}-/.test(node.props.label) && node.props.label.includes(periodSeries(this.history, this.mode, 'week', localDate(clock.now), clock.now)[index].from)); assert.ok(node); node.props.onClick(); },
    input(label, value) { const node = all(this.tree).find(node => node.type === 'TextInput' && node.props.label === label); assert.ok(node, label); node.props.onChange(value); },
    text() { return texts(this.tree).join('\n'); },
    reset() { return periodsView(storage, null); },
    malformed(value) { malformed = value; }
  };
  h.render();
  return h;
}

test('native period view shows eight compact dated bars and independent saved-phone scope', t => {
  const history = [activity('2026-12-08'), activity('2026-12-15')];
  const before = JSON.stringify(history), h = harness(t, history);
  assert.equal(bars(h.tree).length, 8);
  assert.match(h.text(), /Saved activities on this phone/);
  assert.match(h.text(), /A · 2026-12-07 – 2026-12-13/);
  assert.match(h.text(), /B · 2026-12-14 – 2026-12-18/);
  assert.match(h.text(), /Partial period · 2026-12-14 – 2026-12-18/);
  assert.match(h.text(), /Changes are B minus A/);
  assert.match(h.text(), /Sessions · A 1 \/ B 1 · Δ 0/);
  assert.equal(JSON.stringify(history), before);
  assert.ok(all(h.tree).every(node => ['View', 'Text', 'Button', 'TextInput'].includes(node.type)));
  assert.ok(all(h.tree).length < 220);
  assert.ok(all(h.tree).every(node => node.children.every(child => child !== null)));
});

test('Weekly Monthly Yearly and earlier/latest controls preserve dated empty bins', t => {
  const h = harness(t, [activity('2025-03-01')]);
  h.click('Monthly');
  assert.ok(buttons(h.tree).some(node => node.props.label.includes('2026-05-01')));
  assert.match(h.text(), /Partial period · 2026-12-01 – 2026-12-18/);
  h.click('Yearly');
  assert.ok(buttons(h.tree).some(node => node.props.label.includes('2019-01-01')));
  assert.match(h.text(), /Partial period · 2026-01-01 – 2026-12-18/);
  h.click('Earlier periods');
  assert.equal(all(h.tree).find(node => node.type === 'TextInput').props.value, '2018-12-31');
  h.click('Latest periods'); h.click('Weekly');
  assert.equal(bars(h.tree).length, 8);
  assert.equal(all(h.tree).find(node => node.type === 'TextInput').props.value, '2026-12-18');
});

test('A/B picking and comparison metrics use fresh effective history on each render', t => {
  const h = harness(t, [activity('2026-12-08', 'Outdoor', { group: 3, ascent: 0 }), activity('2026-12-15')]);
  assert.match(h.text(), /Climbing pitches · A 3 \/ B 1 · Δ −2/);
  assert.match(h.text(), /Send rate · A 100% \/ B 100%/);
  h.click('Pick B'); h.pick(6);
  assert.match(h.text(), /B · 2026-12-07 – 2026-12-13/);
  assert.match(h.text(), /Sessions · A 1 \/ B 1 · Δ 0/);
  h.history = [];
  h.render();
  assert.match(h.text(), /Sessions · A 0 \/ B 0 · Δ 0/);
  assert.match(h.text(), /Send rate · A Unavailable \/ B Unavailable/);
  assert.equal(bars(h.tree).length, 8);
});

test('draft typing does not refresh, consume callbacks or compute analytics', t => {
  const h = harness(t, [activity('2026-12-15')]);
  h.click('Custom ranges');
  const before = { ...h.calls };
  const input = all(h.tree).find(node => node.type === 'TextInput' && node.props.label === 'A from');
  for (const value of ['2', '20', '2026-', '2026-12-01']) input.props.onChange(value);
  h.input('A through', '2026-12-03'); h.input('B from', '2026-12-14'); h.input('B through', '2026-12-18');
  assert.equal(h.calls.refreshes, before.refreshes);
  assert.equal(h.calls.stats, before.stats);
  assert.equal(h.calls.series, before.series);
  h.click('Apply ranges');
  assert.match(h.text(), /A · 2026-12-01 – 2026-12-03/);
  assert.match(h.text(), /B · 2026-12-14 – 2026-12-18/);
});

test('invalid or future custom ranges stay drafts and preserve last explicitly applied ranges', t => {
  const h = harness(t);
  h.click('Custom ranges');
  h.input('A from', '2026-01-01'); h.input('A through', '2026-02-01');
  h.input('B from', '2026-11-01'); h.input('B through', '2026-12-18'); h.click('Apply ranges');
  for (const [from, to] of [['2026-02-30', '2026-03-01'], ['2026-12-18', '2026-12-01'], ['2026-01-01', '2026-12-19'], ['0x10', '2026-12-01']]) {
    h.input('A from', from); h.input('A through', to); h.click('Apply ranges');
    assert.match(h.text(), /Use ordered YYYY-MM-DD dates through today/);
    assert.match(h.text(), /A · 2026-01-01 – 2026-02-01/);
  }
  h.click('Use selected periods');
  assert.match(h.text(), /A · 2026-12-07 – 2026-12-13/);
});

test('unit changes validate earliest supported end before committing and errors stay by date field', t => {
  const h = harness(t);
  h.input('Series end · YYYY-MM-DD', '0005-06-15'); h.click('Apply end date');
  assert.equal(bars(h.tree).length, 8);
  h.click('Yearly');
  assert.match(h.text(), /Use ordered YYYY-MM-DD dates through today/);
  assert.equal(buttons(h.tree).find(node => node.props.label === 'Weekly').props.color, 'primary');
  assert.equal(bars(h.tree).length, 8);
  h.input('Series end · YYYY-MM-DD', '2026-12-19'); h.click('Apply end date');
  assert.match(h.text(), /Use ordered YYYY-MM-DD dates through today/);
  h.click('Latest periods');
  assert.doesNotMatch(h.text(), /Use ordered YYYY/);
});

test('clock moving backward cannot throw for series or applied custom dates', t => {
  const h = harness(t);
  h.clock.now = new Date(2026, 11, 17, 12).getTime();
  assert.doesNotThrow(() => h.render());
  assert.match(h.text(), /Use ordered YYYY/);
  h.click('Latest periods');
  assert.equal(bars(h.tree).length, 8);
  h.input('Series end · YYYY-MM-DD', '2026-12-10'); h.click('Apply end date');
  h.click('Custom ranges');
  h.input('A from', '2026-12-01'); h.input('A through', '2026-12-05');
  h.input('B from', '2026-12-11'); h.input('B through', '2026-12-17'); h.click('Apply ranges');
  h.clock.now = new Date(2026, 11, 16, 12).getTime();
  assert.doesNotThrow(() => h.render());
  assert.match(h.text(), /Use ordered YYYY/);
  assert.ok(all(h.tree).some(node => node.type === 'TextInput' && node.props.label === 'B through'));
});

test('recorded zero zone load and distance remain zero width, unknowns and coverage stay explicit', t => {
  const h = harness(t, [activity('2026-12-08'), activity('2026-12-15', 'Outdoor', { zone: 0, distance: 0, ascent: 0 })]);
  h.click('Zone load estimate');
  const marks = bars(h.tree).flatMap(node => node.children);
  assert.equal(marks.length, 1);
  assert.equal(marks[0].props.style.width, '0%');
  assert.match(h.text(), /Zone load estimate · A Unavailable \/ B 0 AU · Δ Unavailable/);
  assert.match(h.text(), /Recorded zone load · A 0\/1 sessions · B 1\/1 sessions/);
  assert.ok(texts(h.tree).includes('Unavailable · 0/1'));
  assert.match(h.text(), /Zone 1 · Unavailable \/ 0m 0s/);
  assert.match(h.text(), /different watch or manual thresholds/);
  h.click('Recorded distance');
  assert.equal(bars(h.tree).flatMap(node => node.children)[0].props.style.width, '0%');
  assert.match(h.text(), /Recorded distance · A Unavailable \/ B 0 m/);
  assert.match(h.text(), /Reported ascent · A Unavailable \/ B 0 m/);
});

test('partial ascent distance and zone measurements are labeled without complete-coverage deltas', t => {
  const h = harness(t, [activity('2026-12-08', 'Outdoor', { distance: 100, zone: 1, ascent: 1 }), activity('2026-12-09'),
    activity('2026-12-15', 'Outdoor', { distance: 200, zone: 2, ascent: 2 }), activity('2026-12-16')]);
  assert.match(h.text(), /Recorded distance · A 100 m \/ B 200 m · Δ Unavailable · partial coverage/);
  assert.match(h.text(), /Zone load estimate · A 1 AU \/ B 2 AU · Δ Unavailable · partial coverage/);
  assert.match(h.text(), /Ascent samples · A 1\/2 climb entries · B 1\/2 climb entries/);
});

test('scales hardest changes send rates and grouped style matrix use real shared breakdown', t => {
  const h = harness(t, [activity('2026-12-08', 'Outdoor', { grades: ['5.8', '5.9'], style: 'Attempt' }),
    activity('2026-12-15', 'Outdoor', { grades: ['5.9'], group: 3 }), activity('2026-12-16', 'Boulder')]);
  assert.match(h.text(), /Send rate · A 0% \/ B 100% · Δ \+100 percentage points/);
  assert.match(h.text(), /Hardest sent · YDS · A Unavailable \/ B 5.9/);
  h.click('Grade and style matrix');
  assert.match(h.text(), /Grouped climbs count once/);
  assert.match(h.text(), /Climb entries · A 1 \/ B 1 · sends 0 \/ 1/);
  assert.match(h.text(), /Send rate · A 0% \/ B 100%/);
  const labels = texts(h.tree);
  assert.ok(styles.every(style => labels.includes(style)));
  h.click('V');
  assert.match(h.text(), /Hardest sent · V · A Unavailable \/ B V3/);
  assert.doesNotMatch(h.text(), /YDS 5.9/);
});

test('grade matrix is bounded and paged even for large mixed histories and empty grades', t => {
  const history = Array.from({ length: 40 }, (_, index) => activity(index % 2 ? '2026-12-08' : '2026-12-15', 'Outdoor', {
    grades: ['5.' + (index % 10)], style: styles[index % styles.length] }));
  const h = harness(t, history);
  h.click('Grade and style matrix');
  assert.match(h.text(), /Grade page 1 of 3/);
  assert.ok(all(h.tree).length < 450);
  h.click('More grades'); h.click('More grades');
  assert.match(h.text(), /Grade page 3 of 3/);
  assert.equal(buttons(h.tree).some(node => node.props.label === 'More grades'), false);
  h.click('Previous grades');
  assert.match(h.text(), /Grade page 2 of 3/);
  h.history = []; h.render();
  assert.match(h.text(), /No recorded grades in A or B/);
  assert.equal(buttons(h.tree).some(node => node.props.label === 'More grades'), false);
});

test('Hangboard has timed holds and hold time with no synthetic climbing metrics', t => {
  const h = harness(t, [activity('2026-12-08', 'Hangboard'), activity('2026-12-15', 'Hangboard')], 'Hangboard');
  assert.match(h.text(), /Timed holds · A 2 \/ B 2/);
  assert.match(h.text(), /Hold time · A 0m 20s \/ B 0m 20s/);
  assert.equal(buttons(h.tree).some(node => ['Sends', 'Climbing pitches', 'Climb entries', 'Climbing time'].includes(node.props.label)), false);
  assert.doesNotMatch(h.text(), /Send rate ·|Sends · A/);
  assert.match(h.text(), /Timed holds have no grade or send matrix/);
});

test('fresh activity history omits empty timed hold metrics', t => {
  const h = harness(t, [activity('2026-12-15', 'Indoor')]);
  assert.doesNotMatch(h.text(), /Timed holds|Hold time/);
  assert.doesNotMatch(h.text(), /Timed hold sessions/);
});

test('all actual modes filter finished effective entries and exclude future data and excluded load', t => {
  const history = ['Indoor', 'Boulder', 'Outdoor', 'Hangboard'].map(mode => activity('2026-12-15', mode, { zone: 1 }));
  history.push(activity('2026-12-19'), activity('2026-12-16', 'Outdoor', { zone: 2, excluded: true }));
  const h = harness(t, history);
  assert.match(h.text(), /Sessions · A 0 \/ B 5/);
  assert.match(h.text(), /Zone load estimate · A Unavailable \/ B 4 AU/);
  for (const mode of ['Indoor', 'Boulder', 'Outdoor', 'Hangboard']) {
    h.mode = mode; h.view.mode = mode; h.render();
    const expected = mode === 'Outdoor' ? 2 : 1;
    assert.match(h.text(), new RegExp('Sessions · A 0 / B ' + expected));
  }
});

test('view mode revision reset and storage guards reject stale callback mutations', t => {
  const h = harness(t);
  const old = buttons(h.tree).find(node => node.props.label === 'Monthly').props.onClick;
  const input = all(h.tree).find(node => node.type === 'TextInput').props.onChange;
  h.render();
  const before = h.calls.refreshes;
  old(); input('2020-01-01');
  assert.equal(h.calls.refreshes, before);
  assert.equal(all(h.tree).find(node => node.type === 'TextInput').props.value, '2026-12-18');
  for (const change of ['tab', 'hidden', 'mode', 'reset', 'storage']) {
    h.view.tab = 'Trends'; h.view.periods = true; h.view.mode = 'all'; h.malformed(false); h.render();
    const callback = buttons(h.tree).find(node => node.props.label === 'Monthly').props.onClick;
    if (change === 'tab') h.view.tab = 'Logbook';
    if (change === 'hidden') h.view.periods = false;
    if (change === 'mode') h.view.mode = 'Indoor';
    if (change === 'reset') assert.equal(h.reset(), null);
    if (change === 'storage') h.malformed(true);
    const count = h.calls.refreshes;
    callback();
    assert.equal(h.calls.refreshes, count, change);
  }
  h.malformed(false); h.view.tab = 'Trends'; h.view.periods = true; delete h.view.mode;
  assert.ok(h.render());
  h.view.tab = 'Live'; assert.equal(h.render(), null);
});

test('empty data has eight empty bins and no missing measurement rendered as measured zero', t => {
  const h = harness(t);
  assert.equal(bars(h.tree).length, 8);
  assert.ok(bars(h.tree).every(node => node.children.length === 0));
  assert.match(h.text(), /Zone load estimate · A Unavailable \/ B Unavailable/);
  assert.match(h.text(), /Reported ascent · A Unavailable \/ B Unavailable/);
  assert.match(h.text(), /No recorded zone times/);
  assert.ok(texts(h.tree).every(value => !/[;:]/.test(value)));
});


test('hardest trend finds scales across all eight bins including earlier-only sends', t => {
  const h = harness(t, [activity('2026-11-01', 'Outdoor', { system: 'French', grades: ['6a'] }), activity('2026-12-15')]);
  h.click('Hardest sent');
  assert.match(h.text(), /Weekly · Hardest sent/);
  assert.ok(buttons(h.tree).some(node => node.props.label === 'Trend · French'));
  assert.ok(buttons(h.tree).some(node => node.props.label === 'Trend · YDS'));
  assert.match(h.text(), /Grade bars show order within French only/);
  assert.equal(texts(h.tree).filter(value => value === 'No graded sends').length, 7);
  assert.ok(texts(h.tree).includes('French 6a'));
  assert.equal(bars(h.tree).flatMap(node => node.children).length, 1);
  h.click('Trend · YDS');
  assert.match(h.text(), /Grade bars show order within YDS only/);
  assert.equal(texts(h.tree).filter(value => value === 'No graded sends').length, 7);
  assert.ok(texts(h.tree).includes('YDS 5.9'));
  assert.equal(texts(h.tree).some(value => /^Hardest sent · A .*Δ/.test(value)), false);
});

test('rank-zero grade is a real ordinal bar and V labels are never duplicated', t => {
  const h = harness(t, [activity('2026-12-15', 'Boulder', { grades: ['V0'] })], 'Boulder');
  h.click('Hardest sent');
  assert.equal(gradeRank('V', 'V0'), 0);
  assert.equal(bars(h.tree).flatMap(node => node.children).length, 1);
  assert.equal(bars(h.tree).flatMap(node => node.children)[0].props.style.width, '100%');
  assert.ok(texts(h.tree).includes('V0'));
  assert.doesNotMatch(h.text(), /V V0/);
  h.click('Grade and style matrix');
  assert.ok(texts(h.tree).includes('V0'));
  assert.doesNotMatch(h.text(), /V V0/);
});

test('no graded sends or Hangboard never offers a synthetic hardest trend', t => {
  const h = harness(t, [activity('2026-12-15', 'Outdoor', { style: 'Attempt' })]);
  assert.equal(buttons(h.tree).some(node => node.props.label === 'Hardest sent'), false);
  h.history = [activity('2026-12-15')]; h.render(); h.click('Hardest sent');
  h.history = []; h.render();
  assert.match(h.text(), /Weekly · Sessions/);
  assert.equal(buttons(h.tree).some(node => node.props.label === 'Hardest sent'), false);
  h.mode = 'Hangboard'; h.view.mode = 'Hangboard'; h.history = [activity('2026-12-15', 'Hangboard')]; h.render();
  assert.equal(buttons(h.tree).some(node => node.props.label === 'Hardest sent'), false);
  assert.equal(buttons(h.tree).some(node => node.props.label.startsWith('Trend ·')), false);
});

test('hardest trend scales follow selected unit and applied end while unit remains explicit', t => {
  const h = harness(t, [activity('2020-06-01', 'Outdoor', { system: 'French', grades: ['6a'] }), activity('2026-12-15')]);
  h.click('Hardest sent');
  assert.equal(buttons(h.tree).some(node => node.props.label === 'Trend · French'), false);
  h.click('Yearly');
  assert.match(h.text(), /Yearly · Hardest sent/);
  assert.ok(buttons(h.tree).some(node => node.props.label === 'Trend · French'));
  h.click('Trend · French');
  assert.ok(texts(h.tree).includes('French 6a'));
  h.click('Monthly');
  assert.match(h.text(), /Monthly · Hardest sent/);
  assert.equal(buttons(h.tree).some(node => node.props.label === 'Trend · French'), false);
  h.input('Series end · YYYY-MM-DD', '2020-06-30'); h.click('Apply end date');
  assert.match(h.text(), /Monthly · Hardest sent/);
  assert.ok(texts(h.tree).includes('French 6a'));
  assert.equal(buttons(h.tree).some(node => node.props.label === 'Trend · YDS'), false);
  assert.doesNotMatch(h.text(), /Partial period/);
});

test('hardest comparisons preserve scale and state harder direction without numeric grade deltas', t => {
  const h = harness(t, [activity('2026-12-08', 'Outdoor', { grades: ['5.9'] }), activity('2026-12-15', 'Outdoor', { grades: ['5.10a'] })]);
  assert.ok(h.text().includes('Hardest sent · YDS · A 5.9 / B 5.10a · Harder in B'));
  h.click('Pick B'); h.pick(6);
  assert.ok(h.text().includes('Hardest sent · YDS · A 5.9 / B 5.9 · Same grade'));
  h.click('Pick A'); h.pick(7);
  assert.ok(h.text().includes('Hardest sent · YDS · A 5.10a / B 5.9 · Harder in A'));
});

test('inclusive local custom dates survive DST without borrowing the Trends date filter', t => {
  const h = harness(t);
  const prior = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    h.clock.now = new Date(2026, 2, 8, 12).getTime();
    h.history = [activity('2026-03-07'), activity('2026-03-08')];
    h.reset(); h.render(); h.click('Custom ranges');
    h.input('A from', '2026-03-07'); h.input('A through', '2026-03-07');
    h.input('B from', '2026-03-08'); h.input('B through', '2026-03-08'); h.click('Apply ranges');
    assert.ok(h.text().includes('Sessions · A 1 / B 1'));
    assert.ok(h.text().includes('Active days · A 1 / B 1'));
    assert.ok(h.text().includes('Activity time · A 10m 0s / B 10m 0s'));
  } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
});


function boundaryLoad() {
  const start = new Date('2026-12-13T23:59:00').getTime();
  const midnight = new Date('2026-12-14T00:00:00').getTime();
  const s = createSession('Outdoor', start, { discipline: 'rock', system: 'YDS' });
  startAttempt(s, start + 1000, { grade: '5.9' }); finishAttempt(s, start + 3000, { style: 'Redpoint' });
  finishSession(s, midnight + 60000);
  s.hrCoverageMs = 120000; s.hrZones = { range: [90, 110, 130, 150, 170, 190], ms: [60000, 60000, 0, 0, 0] };
  s.hrDays = [[start, 0, 0, 0, 0, 0, 0], [midnight, 60000, 60000, 0, 0, 0, 0]];
  return { session: s };
}

test('overnight zone values, coverage, bars and deltas render even when the current period has no session starts', t => {
  const original = boundaryLoad(), before = JSON.stringify(original), h = harness(t, [original]);
  assert.match(h.text(), /Sessions · A 1 \/ B 0/);
  assert.match(h.text(), /Zone load estimate · A 1 AU \/ B 2 AU · Δ \+1 AU/);
  assert.match(h.text(), /Recorded zone load · A 1\/1 sessions · B 1\/1 sessions/);
  assert.match(h.text(), /Each contributing session counts once per period/);
  assert.match(h.text(), /Volume uses local start dates/);
  h.click('Zone load estimate');
  assert.ok(texts(h.tree).includes('2 AU · 1/1'));
  assert.equal(bars(h.tree)[7].children.length, 1); assert.equal(bars(h.tree)[7].children[0].props.style.width, '100%');
  assert.equal(bars(h.tree)[6].children[0].props.style.width, '50%');
  assert.match(h.text(), /Zone coverage · measured \/ eligible sessions/);
  assert.match(h.text(), /Zone 1 · 1m 0s \/ 0m 0s/); assert.match(h.text(), /Zone 2 · 0m 0s \/ 1m 0s/);
  h.click('Custom ranges'); h.input('A from', '2026-12-13'); h.input('A through', '2026-12-13');
  h.input('B from', '2026-12-14'); h.input('B through', '2026-12-14'); h.click('Apply ranges');
  assert.match(h.text(), /Sessions · A 1 \/ B 0/); assert.match(h.text(), /Zone load estimate · A 1 AU \/ B 2 AU · Δ \+1 AU/);
  assert.equal(JSON.stringify(original), before);
});

test('zone coverage denominator excludes duplicates and training exclusions and still discloses genuinely missing coverage', t => {
  const original = boundaryLoad(), duplicate = structuredClone(original), excluded = structuredClone(original);
  duplicate.session.hrCoverageMs = 60000; duplicate.session.hrZones.ms = [60000, 0, 0, 0, 0]; delete duplicate.session.hrDays;
  excluded.trainingExcluded = true;
  const h = harness(t, [original, duplicate, excluded]);
  assert.match(h.text(), /Sessions · A 3 \/ B 0/);
  assert.match(h.text(), /Recorded zone load · A 1\/1 sessions · B 1\/1 sessions/);
  assert.match(h.text(), /Zone load estimate · A 1 AU \/ B 2 AU · Δ \+1 AU/);
  assert.match(h.text(), /duplicate same-mode overlaps/);
  h.history.push(activity('2026-12-16')); h.render();
  assert.match(h.text(), /Recorded zone load · A 1\/1 sessions · B 1\/2 sessions/);
  assert.match(h.text(), /Zone load estimate · A 1 AU \/ B 2 AU · Δ Unavailable · partial coverage/);
  h.click('Zone load estimate'); assert.ok(texts(h.tree).includes('2 AU · 1/2'));
  assert.equal(bars(h.tree)[7].children.length, 1);
});


test('tiny positive zone load and deltas retain their sign and never display measured zero', t => {
  const h = harness(t, [activity('2026-12-08', 'Outdoor', { zone: 0 }), activity('2026-12-15', 'Outdoor', { zone: 0.01 })]);
  h.click('Zone load estimate');
  assert.ok(texts(h.tree).includes('<0.1 AU · 1/1'));
  assert.match(h.text(), /Zone load estimate · A 0 AU \/ B <0.1 AU · Δ \+<0.1 AU/);
  assert.ok(Number.parseFloat(bars(h.tree)[7].children[0].props.style.width) > 0);
  h.history = [activity('2026-12-15', 'Outdoor', { excluded: true })]; h.render();
  assert.ok(texts(h.tree).includes('Unavailable · 0/0'));
});
