import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recoverySummary } from '../common/recovery.js';
import { matchesMode, historyMode, zoneLoad, loadTrends, loadDays, trainingSources } from '../common/load.js';
import { compareLoad, loadSeries } from '../common/load-comparison.js';
import { localDay } from '../common/analytics.js';

const source = readFileSync(new URL('../setting/performance.js', import.meta.url), 'utf8');
const { sessionPerformance, trainingView } = new Function('matchesMode', 'historyMode', 'View', 'Text', 'recoverySummary', 'zoneLoad', 'loadTrends', 'loadDays', 'trainingSources', 'compareLoad', 'loadSeries', 'localDay',
  source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn {sessionPerformance, trainingView};')(
  matchesMode, historyMode, (props, children) => ({type:'View',props,children}), (props, children) => ({type:'Text',props,children}),
  recoverySummary, zoneLoad, loadTrends, loadDays, trainingSources, compareLoad, loadSeries, localDay);
const range = [90,110,130,150,170,190];
const now = () => new Date(2026,4,15,18).getTime();
const nodes = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children || []).flatMap(nodes)];
const texts = tree => nodes(tree).filter(n => n.type === 'Text').map(n => n.children.join(''));
const panels = tree => nodes(tree).filter(n => n.props.style?.position === 'relative');
const dots = tree => nodes(tree).filter(n => n.props.style?.borderRadius === '50%');
function recovery(startedAt, changes = {}) {
  return {startedAt,elapsedMs:120000,samples:[[-3000,150],[1000,149],[59000,130],[61000,131],[120000,120]],...changes};
}
function session(mode = 'Outdoor') {
  const startedAt = now()-600000;
  return {mode,phase:'finished',startedAt,finishedAt:startedAt+300000,
    hrZones:{range:range.slice(),ms:[60000,120000,0,60000,0]},hrCoverageMs:300000,
    recovery:recovery(startedAt+120000)};
}
function entry(offset, value = 1, mode = 'Outdoor', current = now()) {
  const date = new Date(current);date.setDate(date.getDate()-offset);date.setHours(9,0,0,0);
  const s={mode,phase:'finished',startedAt:date.getTime(),finishedAt:date.getTime()+600000};
  if(value!==null){s.hrZones={range:range.slice(),ms:[value*60000,0,0,0,0]};s.hrCoverageMs=Math.max(1000,value*60000);}
  return {session:s};
}

test('session load uses shared observed AU and total HR coverage, preserving all recorded data', t => {
  t.mock.method(Date,'now',now);const s=session(),before=JSON.stringify(s),tree=sessionPerformance(s),labels=texts(tree);
  assert.equal(zoneLoad(s),9);assert.ok(labels.includes('Zone load estimate'));assert.ok(labels.includes('9 AU'));
  assert.ok(labels.includes('Recorded HR coverage · 5m 0s · includes time below zone 1'));
  assert.ok(labels.some(s=>s.includes('Manual session effort and Zepp device metrics are separate')));
  assert.equal(JSON.stringify(s),before);assert.doesNotMatch(source,/@zos|storage|request\(|getCurrent|setTimeout/);
});

test('known below-zone coverage produces true zero AU while unavailable total coverage is explicit', t => {
  t.mock.method(Date,'now',now);const s=session();delete s.recovery;s.hrZones.ms=[0,0,0,0,0];s.hrCoverageMs=61000;
  let labels=texts(sessionPerformance(s));assert.ok(labels.includes('0 AU'));assert.ok(labels.some(s=>s.startsWith('Recorded HR coverage · 1m 1s')));
  s.hrZones.ms[0]=60000;delete s.hrCoverageMs;labels=texts(sessionPerformance(s));assert.ok(labels.includes('1 AU'));assert.ok(labels.some(s=>s.startsWith('Total HR coverage unavailable')));
  s.hrZones.ms[0]=1;s.hrCoverageMs=1;assert.ok(texts(sessionPerformance(s)).includes('<0.1 AU'));
});

test('training periods use independent latest-seven, previous-seven and all-42 summaries and show ratio only when supplied', () => {
  const history=[entry(41,1),entry(8,2),entry(1,3)],before=JSON.stringify(history);
  let tree=trainingView(history,'Outdoor',now()),labels=texts(tree),trend=loadTrends(history,now(),'Outdoor');
  assert.ok(labels.includes('Latest 7 days'));assert.ok(labels.includes('Previous 7 days'));assert.ok(labels.includes('All 42 days'));
  for(const value of [trend.current.load,trend.previous.load,trend.base.load])assert.ok(labels.includes(`${value} AU`));
  assert.ok(labels.includes('Latest-week / 42-day daily average · 3×'));assert.equal(JSON.stringify(history),before);
  const missing = entry(2,null); missing.session.startedAt += 900000; missing.session.finishedAt += 900000;
  history.push(missing);labels=texts(trainingView(history,'Outdoor',now()));assert.equal(labels.some(s=>s.startsWith('Latest-week /')),false);
  assert.ok(labels.includes('2 sessions · 1 measured'));assert.ok(labels.some(s=>s.endsWith('partial coverage')));
});

test('daily native bars and counts distinguish missing HR, actual zero, partial days and no recorded sessions', () => {
  const history=[entry(3,null),entry(2,0),entry(1,2),entry(1,null)];
  history[3].session.startedAt += 900000; history[3].session.finishedAt += 900000;
  const tree=trainingView(history,'all',now()),labels=texts(tree),daily=panels(tree)[0];
  assert.equal(daily.children.length,43);assert.ok(labels.includes(`${localDay(history[0].session.startedAt)} · Unavailable`));
  assert.ok(labels.includes(`${localDay(history[1].session.startedAt)} · 0 AU`));assert.ok(labels.includes('2 sessions · 1 measured · partial coverage'));
  const marks=daily.children.slice(1);assert.ok(marks.some(n=>n.props.style.height==='1px'));
  assert.ok(marks.some(n=>n.props.style.height==='3px'&&n.props.style.backgroundColor==='#72dce8'));
  assert.ok(marks.some(n=>n.props.style.height==='7px'&&n.props.style.border));assert.ok(marks.some(n=>String(n.props.style.height).endsWith('%')&&n.props.style.border));
  assert.ok(labels.some(s=>s.includes('Faint tick · no session')));
  const empty=trainingView([],'all',now());assert.equal(panels(empty).length,0);assert.ok(texts(empty).includes('No recorded sessions in this 42-day window.'));
});

test('all modes use stock bounded View/Text trees, percentage dots and no null native children', t => {
  t.mock.method(Date,'now',now);
  for(const mode of ['Indoor','Outdoor','Boulder','Hangboard']){
    const tree=sessionPerformance(session(mode)),training=trainingView([entry(1,1,mode)],mode,now());
    for(const output of [tree,training])for(const n of nodes(output)){
      assert.ok(['View','Text'].includes(n.type));assert.ok(Array.isArray(n.children));assert.equal(n.children.some(v=>v===null||v===undefined),false);
      for(const name of ['left','top'])if(n.props.style?.[name]){assert.match(n.props.style[name],/%$/);assert.ok(parseFloat(n.props.style[name])>=0&&parseFloat(n.props.style[name])<=100);}
    }
    for(const p of panels(tree)){assert.equal(p.props.style.width,'100%');assert.equal(p.props.style.height,'112px');}
  }
});

test('daily scope remains local across UTC, Los Angeles DST and Auckland calendar boundaries', () => {
  const prior=process.env.TZ;
  try {
    for(const zone of ['UTC','America/Los_Angeles','Pacific/Auckland']){
      process.env.TZ=zone;const current=new Date(2026,2,10,0,30).getTime();const yesterday=new Date(2026,2,9,23).getTime();
      const e=entry(1,1,'Outdoor',current);e.session.startedAt=yesterday;e.session.finishedAt=yesterday+600000;
      const labels=texts(trainingView([e],'Outdoor',current));assert.ok(labels.includes('2026-03-09 · 1 AU'));assert.ok(labels.includes('2026-03-10'));
      assert.equal(labels.some(s=>s.startsWith('2026-03-08 · 1 AU')),false);
    }
  } finally {if(prior===undefined)delete process.env.TZ;else process.env.TZ=prior;}
});

test('session details label device and manual zone sources only when supplied and show actual known coverage', t => {
  t.mock.method(Date,'now',now);const s=session();s.hrZoneSource='device';
  let labels=texts(sessionPerformance(s));assert.ok(labels.includes('Zone thresholds · watch profile'));
  s.hrZoneSource='manual';labels=texts(sessionPerformance(s));assert.ok(labels.includes('Zone thresholds · manual max 190 bpm'));
  assert.equal(labels.some(s=>s.includes('watch profile')),false);delete s.hrCoverageMs;labels=texts(sessionPerformance(s));
  assert.ok(labels.some(s=>s.startsWith('Total HR coverage unavailable')));assert.equal(labels.some(s=>s.startsWith('Recorded HR coverage')),false);
  delete s.hrZoneSource;assert.equal(texts(sessionPerformance(s)).some(s=>s.startsWith('Zone thresholds')),false);
});

test('session comparison labels observed same-mode quartiles without changing AU or giving advice', t => {
  t.mock.method(Date, 'now', now);
  const history = Array.from({ length: 8 }, (_, i) => entry(i + 1, i + 1));
  history.push(entry(1, 100, 'Boulder'));
  for (const load of [0, 4, 10]) {
    const selected = entry(0, load).session;
    const expected = compareLoad(selected, history), before = JSON.stringify([selected, history]);
    const labels = texts(sessionPerformance(selected, history));
    assert.ok(labels.includes(`Load context · ${expected.band} relative to earlier Climbing sessions`));
    assert.ok(labels.includes(`${expected.count} prior measured Climbing sessions · 42 calendar days · quartiles ${Math.round(expected.low * 10) / 10}–${Math.round(expected.high * 10) / 10} AU`));
    assert.ok(labels.includes(`${load} AU`));
    assert.equal(JSON.stringify([selected, history]), before);
  }
  const labels = texts(sessionPerformance(entry(0).session, history.slice(0, 5)));
  assert.ok(labels.includes('Load context needs 6 earlier Climbing sessions with HR load in 42 days · 5 available'));
  assert.equal(texts(sessionPerformance(entry(0).session)).some(label => label.startsWith('Load context')), false);
});

function overnight(days = 2) {
  const startedAt = new Date(2026, 4, 1, 23, 59).getTime();
  const checkpoints = [[startedAt, 0, 0, 0, 0, 0, 0]];
  for (let i = 1; i < days; i++) checkpoints.push([new Date(2026, 4, 1 + i).getTime(), i * 60000, i * 60000, 0, 0, 0, 0]);
  return { mode: 'Outdoor', phase: 'finished', startedAt, finishedAt: checkpoints.at(-1)[0] + 60000,
    hrZones: { range: range.slice(), ms: [days * 60000, 0, 0, 0, 0] }, hrCoverageMs: days * 60000, hrDays: checkpoints };
}

test('overnight load shows actual day AU and coverage, bounds latest seven and explains unsplit legacy fallback', () => {
  const measured = overnight(), rows = loadDays(measured), before = JSON.stringify(measured);
  let labels = texts(sessionPerformance(measured));
  assert.ok(labels.includes('Measured load by day · 2 days'));
  for (const day of rows) assert.ok(labels.includes(`${day.date} · ${day.load} AU · HR coverage 1m 0s`));
  assert.equal(labels.some(label => label.startsWith('Daily split unavailable')), false);
  assert.equal(JSON.stringify(measured), before);
  const long = overnight(12); labels = texts(sessionPerformance(long));
  assert.ok(labels.includes('Measured load by day · latest 7 of 12 days'));
  assert.equal(labels.filter(label => /^2026-05-\d\d · .*HR coverage/.test(label)).length, 7);
  delete measured.hrDays; labels = texts(sessionPerformance(measured));
  assert.ok(labels.includes('Daily split unavailable · older or incomplete breakdown uses the session start date.'));
  assert.ok(labels.some(label => label.startsWith('2026-05-01 · 2 AU')));
});

test('six weekly dots use helper values, zeroes stay measured and missing averages have no dot or connecting line', () => {
  const history = Array.from({ length: 70 }, (_, i) => entry(i, i % 3));
  const expected = loadSeries(history, now(), 'Outdoor'), tree = trainingView(history, 'Outdoor', now());
  const comparison = nodes(tree).find(node => node.type === 'View' && node.children?.some(child => child.type === 'Text' && child.children[0] === 'Rolling load averages'));
  assert.ok(comparison);
  assert.equal(expected.length, 6);
  assert.equal(dots(comparison).length, expected.flatMap(point => [point.recent, point.base]).filter(Number.isFinite).length);
  for (const point of expected) {
    assert.ok(texts(comparison).some(label => label.startsWith(point.date + ' · 7d ')));
  }
  assert.ok(texts(comparison).includes('Lime · rolling 7 days / cyan · rolling 42 days'));
  assert.ok(texts(comparison).some(label => label.includes('No interpolation')));
  assert.equal(nodes(comparison).some(node => node.props.style?.transform?.includes('rotate')), false);
  const zero = Array.from({ length: 70 }, (_, i) => entry(i, 0));
  assert.ok(texts(trainingView(zero, 'Outdoor', now())).some(label => label.includes('7d 0 / 42d 0')));
  const missing = trainingView([entry(0, null)], 'Outdoor', now());
  assert.equal(texts(missing).includes('Rolling load averages'), false);
});

test('same-mode active overlaps disclose duplicates while distinct partial sessions retain daily counts', () => {
  const measured = entry(1, 1), duplicate = entry(1, null);
  const labels = texts(trainingView([measured, duplicate], 'Outdoor', now()));
  assert.ok(labels.includes('1 overlapping duplicate omitted from zone load'));
  assert.ok(labels.includes('1 session · 1 measured'));
  assert.equal(labels.some(label => label.includes('partial coverage')), false);
  assert.ok(labels.some(label => label.includes('Each activity counts on its measured days')));
  duplicate.session.startedAt += 900000; duplicate.session.finishedAt += 900000;
  const separate = texts(trainingView([measured, duplicate], 'Outdoor', now()));
  assert.equal(separate.some(label => label.includes('duplicate omitted')), false);
  assert.ok(separate.includes('2 sessions · 1 measured · partial coverage'));
});

test('ordinary same-date recordings omit daily breakdown and legacy split warnings', () => {
  const labels = texts(sessionPerformance(session()));
  assert.equal(labels.some(label => label.startsWith('Measured load by day')), false);
  assert.equal(labels.some(label => label.startsWith('Daily split unavailable')), false);
});

test('overnight zero load, unknown coverage and malformed splits keep measured and missing values distinct', () => {
  const zero = overnight(); zero.hrZones.ms = [0, 0, 0, 0, 0];
  zero.hrDays = zero.hrDays.map(row => [row[0], row[1], 0, 0, 0, 0, 0]);
  let labels = texts(sessionPerformance(zero));
  assert.ok(labels.includes('2026-05-01 · 0 AU · HR coverage 1m 0s'));
  assert.ok(labels.includes('2026-05-02 · 0 AU · HR coverage 1m 0s'));
  const malformed = overnight(); malformed.hrDays[1][2] = -1;
  labels = texts(sessionPerformance(malformed));
  assert.ok(labels.some(label => label.startsWith('Daily split unavailable')));
  assert.ok(labels.includes('2026-05-01 · 2 AU · HR coverage 2m 0s'));
  delete malformed.hrCoverageMs;
  labels = texts(sessionPerformance(malformed));
  assert.ok(labels.includes('2026-05-01 · 2 AU · HR coverage Unavailable'));
});

test('selected overlapping recordings disclose zone-load omission even without HR while keeping observed data', t => {
  t.mock.method(Date, 'now', now);
  const accepted = entry(1, 2), measured = entry(1, 1), missing = entry(1, null);
  const notice = 'Another Climbing session overlaps. This activity is left out of zone load totals.';
  const history = [accepted, measured, missing], before = JSON.stringify(history);
  assert.ok(texts(sessionPerformance(measured.session, history)).includes(notice));
  assert.ok(texts(sessionPerformance(measured.session, history)).includes('1 AU'));
  assert.ok(texts(sessionPerformance(missing.session, history)).includes(notice));
  assert.equal(texts(sessionPerformance(missing.session, history)).includes('Zone load estimate'), false);
  assert.equal(texts(sessionPerformance(accepted.session, history)).includes(notice), false);
  assert.equal(JSON.stringify(history), before);
  const excluded = { ...measured, trainingExcluded: true };
  assert.equal(texts(sessionPerformance(excluded.session, [accepted, excluded])).includes(notice), false);
  const other = entry(1, 2, 'Boulder');
  assert.equal(texts(sessionPerformance(measured.session, [other, measured])).includes(notice), false);
  assert.equal(texts(sessionPerformance(measured.session, [measured])).includes(notice), false);
});

test('weekly target uses five prior measured weeks and projects the actual days rolling off', () => {
  const history = [1, 5, 2, 4, 3].map((load, i) => entry(41 - i * 7, load));
  const show = entries => texts(trainingView(entries, 'Outdoor', now())).join(' ');
  const above = [...history, entry(6, 4), entry(0, 2)];
  assert.match(show(above), /Weekly reference target · 3 AU.*3 AU above target.*in 1 day\./);
  assert.match(show([...history, entry(0, 4)]), /in 7 days/);
  assert.match(show([...history, entry(0, 0)]), /3 AU below target/);
  assert.doesNotMatch(show([...above, entry(1, null)]), /Weekly reference/);
  assert.doesNotMatch(show(above.slice(1)), /Weekly reference/);
  assert.doesNotMatch(show(history), /Weekly reference/);
});
