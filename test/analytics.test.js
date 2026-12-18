import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { heartBuckets, analyze, localDay } from '../common/analytics.js';
import { aggregate } from '../common/companion.js';

test('native pyramid bars use all-scale counts across pages and HR ticks span axis', () => {
  const source = readFileSync(new URL('../setting/index.js', import.meta.url), 'utf8');
  const View = (props, children) => ({ props, children });
  const helpers = new Function('View', 'text', 'heading', 'heartBuckets', 'duration',
    source.slice(source.indexOf('const bars ='), source.indexOf('AppSettingsPage(')) + '\nreturn { bars, heartGraph };')(View, value => value, value => value, heartBuckets, value => String(value));
  const nodes = helpers.bars({ V0: 10, V1: 5, V2: 2 }, ['V2']);
  assert.equal(nodes[0].children[1].children[0].props.style.width, '20%');
  const graph = helpers.heartGraph({ startedAt: 0, finishedAt: 60000, trace: [[0, 100]] });
  assert.equal(graph.children[3].props.style.justifyContent, 'space-between');
  assert.match(source, /\(analysis\.pyramids\[scale\] \|\| \[\]\)\.forEach/);
});

test('heart graph has fixed time buckets, gaps, means, range and rejects invalid samples', () => {
  const graph = heartBuckets({ startedAt: 0, finishedAt: 60000, trace: [
    [0, 100], [1, 120], [2, null], [8, 140], [60, 130],
    [-1, 180], [61, 200], [10, 0], [12, NaN], [null, 200],
  ] });
  assert.equal(graph.values.length, 30);
  assert.equal(graph.bucketSeconds, 2);
  assert.equal(graph.values[0], 110);
  assert.equal(graph.values[1], null);
  assert.equal(graph.values[4], 140);
  assert.equal(graph.values[29], 130);
  assert.equal(graph.min, 100);
  assert.equal(graph.max, 140);
  assert.equal(heartBuckets({ startedAt: 0, finishedAt: 100 }).min, null);
  assert.ok(heartBuckets({ startedAt: 0, finishedAt: 100, trace: [[0, null]] }).values.every(value => value === null));
});

const at = (day, hour = 12) => new Date(2026, 11, day, hour).getTime();
const attempt = (grade, style, finishedAt, system = 'YDS') => ({ system, grade, style, finishedAt, duration: 1000, ascentM: 10 });
const entry = (day, attempts, mode = 'Indoor') => ({ session: { startedAt: at(day), mode, attempts } });

test('pyramids count sends only and sort each scale using grade rank', () => {
  const stats = analyze([entry(18, [attempt('5.10a', 'Flash', at(18)), attempt('5.9', 'Onsight', at(18)), attempt('5.9', 'Repeat', at(18)), attempt('5.15d', 'Attempt', at(18)), attempt('V2', 'Redpoint', at(18), 'V'), attempt('fake', 'Flash', at(18))])]);
  assert.deepEqual(stats.pyramids.YDS, [{ grade: '5.9', count: 2 }, { grade: '5.10a', count: 1 }]);
  assert.deepEqual(stats.pyramids.V, [{ grade: 'V2', count: 1 }]);
  assert.equal(stats.attempts, 6);
  assert.equal(stats.onsights, 1);
  assert.equal(stats.hardestFlash.YDS.grade, '5.10a');
  assert.equal(stats.hardestOnsight.YDS.grade, '5.9');
});

test('Redpoint progression is chronological, strict improvements and independent by scale', () => {
  const stats = analyze([entry(18, [attempt('5.11a', 'Redpoint', at(18))]), entry(15, [attempt('5.9', 'Redpoint', at(15)), attempt('V4', 'Redpoint', at(15), 'V')]), entry(16, [attempt('5.8', 'Redpoint', at(16)), attempt('5.9', 'Redpoint', at(16))]), entry(17, [attempt('5.15d', 'Flash', at(17))])]);
  assert.deepEqual(stats.progression.YDS.map(item => item.grade), ['5.9', '5.11a']);
  assert.deepEqual(stats.progression.V.map(item => item.grade), ['V4']);
});

test('personal records and local days respect filtered selection and missing values', () => {
  const a = attempt('5.9', 'Onsight', at(18, 23));
  a.duration = 9000; a.ascentM = 30;
  const missing = { style: 'Attempt', finishedAt: at(18) };
  const history = [entry(18, [a, attempt('5.10a', 'Flash', at(18, 23)), missing]), entry(17, [attempt('5.15d', 'Redpoint', at(17))], 'Outdoor'), { session: { startedAt: new Date(2025, 0, 1).getTime(), mode: 'Indoor', attempts: [attempt('5.15d', 'Onsight', new Date(2025, 0, 1).getTime())] } }];
  const filtered = aggregate(history, 'week', 'Indoor', at(18, 23) + 1000);
  const stats = analyze(filtered.entries);
  assert.equal(stats.attempts, 3);
  assert.deepEqual(stats.maxDailySends, { value: 2, day: '2026-12-18' });
  assert.equal(localDay(at(18, 23)), '2026-12-18');
  assert.equal(stats.longestClimb.value, 9000);
  assert.equal(stats.greatestAscent.value, 30);
  assert.equal(stats.hardestOnsight.YDS.grade, '5.9');
  assert.equal(analyze([]).longestClimb, null);
  assert.equal(analyze([]).maxDailySends, null);
});
