import test from 'node:test';
import assert from 'node:assert/strict';
import { recordedMetrics, zoneDistributionView } from '../setting/zones.js';
import { zoneDistribution } from '../common/companion.js';
import { createSession, finishSession } from '../common/session.js';
import { zonePercent } from '../common/load.js';

for (const type of ['View', 'Text', 'Button']) globalThis[type] = (props, children = []) => ({ type, props, children });
const nodes = tree => [tree, ...(tree.children || []).filter(value => value && typeof value === 'object').flatMap(nodes)];
const texts = tree => nodes(tree).filter(node => node.type === 'Text').flatMap(node => node.children);
const widths = tree => nodes(tree).filter(node => node.props.style?.height === '8px' && node.props.style.width).map(node => parseFloat(node.props.style.width));
const range = [90, 110, 130, 150, 170, 190];
const at = new Date(2026, 11, 18, 12).getTime();
function measured({ start = at, mode = 'Indoor', ms = [60000, 0, 0, 0, 0], coverage, bounds = range, source } = {}) {
  const session = createSession(mode, start);
  finishSession(session, start + 600000);
  session.hrZones = { range: bounds.slice(), ms: ms.slice() };
  if (coverage !== undefined) session.hrCoverageMs = coverage;
  if (source !== undefined) session.hrZoneSource = source;
  return session;
}
const entry = session => ({ session });
const distribution = history => zoneDistribution(history, 'all', 'all', at + 86400000);

test('session detail preserves exact legacy zone labels and time strings while percentages share one denominator', () => {
  const s = measured({ ms: [60500, 1000, 0, 250, 120000] }); s.calorieDelta = 12.5;
  const tree = recordedMetrics(s), labels = texts(tree);
  for (const label of ['Estimated recorded energy: 12.5 kcal', 'Light · ≥90 bpm · 1m 0.5s', 'Aerobic · ≥130 bpm · 0m 0s',
    'Anaerobic · ≥150 bpm · 0m 0.25s', 'VO₂ max · ≥170 bpm · 2m 0s']) assert.ok(labels.includes(label), label);
  assert.ok(labels.some(label => label.includes('compatible Zepp watch profile') && label.includes('Gaps excluded')));
  assert.ok(!labels.some(label => label.includes('≥190')));
  assert.equal(labels.filter(label => label === 'Time in heart-rate zones').length, 1);
  const total = s.hrZones.ms.reduce((sum, ms) => sum + ms, 0);
  assert.deepEqual(widths(tree), s.hrZones.ms.map(ms => ms / total * 100));
  assert.ok(labels.includes('Below Z1 time is unknown. Percentages use measured time in zones 1–5.'));
  const percents = nodes(tree).filter(node => node.props.style?.textAlign === 'right');
  assert.deepEqual(percents.map(node => node.children[0]), s.hrZones.ms.map(ms => zonePercent(ms, total)));
  assert.ok(percents.every(node => node.props.style.whiteSpace === 'nowrap' && node.props.style.flexShrink === 0));
});

test('known coverage includes Below Z1 and all-below measurements preserve genuine zero zoned time', () => {
  const allBelow = measured({ ms: [0, 0, 0, 0, 0], coverage: 60000 }); allBelow.calorieDelta = 0;
  const tree = recordedMetrics(allBelow);
  assert.deepEqual(widths(tree), [0, 0, 0, 0, 0, 100]);
  assert.ok(texts(tree).includes('Below Z1 · 1m 0s')); assert.ok(texts(tree).includes('100%'));
  assert.ok(texts(tree).includes('Estimated recorded energy: 0 kcal'));
  assert.ok(texts(tree).includes('Measured time · 1m 0s · In zones 1–5 · 0m 0s'));
  for (const session of [{}, measured({ ms: [0, 0, 0, 0, 0] }), measured({ ms: [1, 0, 0, 0, 0], coverage: 0 })]) {
    assert.deepEqual(widths(recordedMetrics(session)), []);
    assert.ok(texts(recordedMetrics(session)).includes('No measured zone times available.'));
  }
  const tiny = recordedMetrics(measured({ ms: [1, 0, 0, 0, 99999], coverage: 100000 }));
  assert.ok(texts(tiny).includes('<1%')); assert.ok(texts(tiny).includes('>99%'));
  assert.equal(widths(tiny)[0], 0.001); assert.equal(widths(tiny).at(-1), 0);
});

test('zone sources are explicit and custom or reserve labels stay neutral without Watch attribution', () => {
  for (const [source, label] of [['manual', 'Maximum HR'], ['device', 'Watch'], ['reserve', 'HR reserve'], ['custom', 'Custom zones']]) {
    const labels = texts(recordedMetrics(measured({ source })));
    assert.ok(labels.includes('Zone model · ' + label));
    if (['custom', 'reserve'].includes(source)) {
      assert.ok(labels.includes('Zone 1 · ≥90 bpm · 1m 0s'));
      assert.ok(!labels.some(value => /Light|Aerobic|compatible Zepp watch profile/.test(value)));
    }
    assert.equal(labels.filter(value => value.startsWith('Zone model')).length, 1);
  }
  for (const source of [undefined, 'unknown', '__proto__', {}]) {
    assert.ok(!texts(recordedMetrics(measured({ source }))).some(value => value.startsWith('Zone model')));
  }
});

test('distribution handles measured zeros and unmeasured sessions in every mode without fabricated below-zone time', () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
    const s = measured({ mode, ms: [0, 0, 0, 0, 0], coverage: 60000 });
    const data = distribution([entry(s)]), tree = zoneDistributionView(data);
    assert.ok(texts(tree).includes('Measured 1 / 1 session'));
    assert.deepEqual(widths(tree), [0, 0, 0, 0, 0, 100]);
    assert.ok(texts(tree).includes('Z5 · ≥170 bpm · 0m 0s'));
  }
  const missing = measured(); delete missing.hrZones;
  const tree = zoneDistributionView(distribution([entry(missing)]));
  assert.ok(texts(tree).includes('Measured 0 / 1 session')); assert.ok(texts(tree).includes('No measured zone times available.'));
  assert.deepEqual(widths(tree), []);
  assert.ok(texts(zoneDistributionView(distribution([]))).includes('No sessions match these filters.'));
  const legacy = zoneDistributionView(distribution([entry(measured())]));
  assert.equal(widths(legacy).length, 5); assert.ok(texts(legacy).includes('Below Z1 time is unknown for 1 session.'));
});

test('mixed zone sets inspect one bounded group in measured-time order and show exact inclusive lower boundaries', () => {
  const history = [
    entry(measured({ start: at, ms: [60000, 0, 0, 0, 0], coverage: 60000 })),
    entry(measured({ start: at + 900000, ms: [120000, 0, 0, 0, 0], coverage: 120000, bounds: [100, 120, 140, 160, 180, 200] })),
    entry(measured({ start: at + 1800000, ms: [30000, 0, 0, 0, 0], coverage: 30000, bounds: [80, 100, 120, 140, 160, 180] })),
  ];
  const before = JSON.stringify(history), data = distribution(history);
  let group = -1;
  const render = () => zoneDistributionView(data, group, value => { group = value; });
  const click = label => nodes(render()).find(node => node.props.label === label).props.onClick();
  assert.ok(texts(render()).includes('All 3 zone sets · most measured time first'));
  assert.ok(texts(render()).some(value => value.includes('different BPM limits')));
  assert.ok(!texts(render()).some(value => value.includes('≥')));
  click('Next zone set'); assert.equal(group, 0);
  assert.ok(texts(render()).includes('Z1 · ≥100 bpm · 2m 0s'));
  click('Next zone set'); assert.equal(group, 1);
  assert.ok(texts(render()).includes('Z1 · ≥90 bpm · 1m 0s'));
  click('Next zone set'); assert.equal(group, 2);
  assert.ok(!nodes(render()).some(node => node.props.label === 'Next zone set'));
  click('Previous zone set'); assert.equal(group, 1);
  click('All zone sets'); assert.equal(group, -1);
  assert.equal(JSON.stringify(history), before);
});

test('overnight allocations use local measured dates and disclose unknown day splits without manufacturing coverage', () => {
  const start = new Date(2026, 11, 18, 23, 50).getTime(), midnight = new Date(2026, 11, 19).getTime();
  const s = measured({ start, ms: [1200000, 0, 0, 0, 0], coverage: 1200000 });
  s.finishedAt = midnight + 600000;
  s.hrDays = [[start, 0, 0, 0, 0, 0, 0], [midnight, 600000, 600000, 0, 0, 0, 0]];
  const data = zoneDistribution([entry(s)], 'all', 'all', s.finishedAt + 1, { from: '2026-12-19', to: '2026-12-19' });
  assert.equal(data.measured, 1); assert.equal(data.totalMs, 600000);
  assert.ok(texts(zoneDistributionView(data)).includes('Measured time · 10m 0s · In zones 1–5 · 10m 0s'));
  delete s.hrDays;
  const fallback = zoneDistribution([entry(s)], 'all', 'all', s.finishedAt + 1);
  assert.equal(fallback.fallback, 1);
  assert.ok(texts(zoneDistributionView(fallback)).some(label => label.includes('1 overnight session uses the session start date')));
  const outside = zoneDistribution([entry(s)], 'all', 'all', s.finishedAt + 1, { from: '2026-12-19', to: '2026-12-19' });
  assert.equal(outside.measured, 0); assert.equal(outside.eligible, 0);
});
