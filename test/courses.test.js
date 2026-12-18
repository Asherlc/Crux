import test from 'node:test';
import assert from 'node:assert/strict';
import { courseSegments, courseFromSegment } from '../setting/courses.js';
import { trackModel } from '../setting/track.js';
import { validateArea } from '../common/areas.js';

const row = (time, offset = time, altitude = 100) => [time, 140, altitude, 40 + offset / 100000, -120 - offset / 100000];
const session = trace => ({ mode: 'Outdoor', phase: 'finished', current: null, startedAt: 100000, finishedAt: 200000,
  traceInterval: 5, pausedMs: 0, attempts: [], trace });

test('courses use real model edges and round trip into a private-field-free canonical area', () => {
  const s = session([row(0, 0, -50), row(5, 1, 0), row(10, 2, 123.456789)]);
  s.tracePhases = ['approach', 'climb', 'descent'];
  s.gps = { start: { lat: 40, lon: -120 }, pins: [{ lat: 40, lon: -120, name: 'Private pin' }] };
  s.attempts = [{ routeIndex: 1, startedAt: 100000, finishedAt: 110000, point: { lat: 40, lon: -120 }, grade: '5.9', beta: 'Private beta' }];
  s.notes = 'Private session'; const before = JSON.stringify(s);
  const model = trackModel(s); const segments = courseSegments(s);
  assert.equal(segments.length, 1);
  assert.deepEqual(segments[0], { points: [[-120, 40, -50], [-120.00001, 40.00001, 0], [-120.00002, 40.00002, 123.456789]], start: 0, end: 10, phase: 'mixed' });
  assert.equal(segments[0].points.length, model.mapSegments.length + 1);
  const pack = courseFromSegment(segments[0], '  Recorded approach  ');
  assert.deepEqual(pack, { name: 'Recorded approach', source: 'Recorded in Crux', routes: [], approach: segments[0].points, lines: [] });
  assert.deepEqual(validateArea(JSON.stringify(pack)), pack);
  assert.doesNotMatch(JSON.stringify(pack), /Private|heart|beta|pins|trace|140|5\.9/);
  pack.approach[0][0] = -121; segments[0].points[1][2] = 25;
  assert.equal(JSON.stringify(s), before);
});

test('missing fixes, long time gaps and implausible horizontal edges never bridge usable runs', () => {
  const trace = [row(0), row(5), [10, 150, 110, null, null], row(15), row(20), row(40), row(45),
    [50, 140, 100, 45, -125], [55, 140, 100, 45.00001, -125.00001]];
  const segments = courseSegments(session(trace));
  assert.deepEqual(segments.map(s => [s.start, s.end]), [[0, 5], [15, 20], [40, 45], [50, 55]]);
  assert.ok(segments.every(s => s.points.length === 2));
  assert.deepEqual(courseSegments(session([row(0), null, row(10)])), []);
  assert.deepEqual(courseSegments(session([row(0)])), []);
});

test('reversed chronology and duplicate times break identity chains even when coordinates meet', () => {
  const s = session([row(0, 0), row(5, 1), row(4, 1), row(10, 2), row(15, 3), row(15, 3), row(20, 4), row(25, 5)]);
  assert.deepEqual(courseSegments(s).map(run => [run.start, run.end]), [[0, 5], [10, 15], [20, 25]]);
  const disconnected = session([row(0, 0), row(5, 1), [10, null, null, null, null], row(15, 1), row(20, 2)]);
  assert.deepEqual(courseSegments(disconnected).map(run => [run.start, run.end]), [[0, 5], [15, 20]]);
});

test('known pauses split courses and legacy unlocated paused time is ineligible', () => {
  const s = session([row(0), row(5), row(10), row(15), row(20), row(25), row(30)]);
  s.pauses = [[112000, 118000]]; s.pausedMs = 6000;
  assert.deepEqual(courseSegments(s).map(run => [run.start, run.end]), [[0, 10], [20, 30]]);
  const crossed = session([row(0), row(5), row(10), row(15)]);
  crossed.pauses = [[106000, 109000]]; crossed.pausedMs = 3000;
  assert.deepEqual(courseSegments(crossed).map(run => [run.start, run.end]), [[0, 5], [10, 15]]);
  assert.deepEqual(courseSegments({ ...crossed, pausedMs: 4000 }), []);
  for (const pauses of [undefined, null, {}, [], [[null, null]], [[110000, 105000]], [[-1, 100000]]]) {
    assert.deepEqual(courseSegments({ ...s, pauses }), []);
  }
});

test('finished Outdoor and Boulder only, with no fabricated runs from old pins or heights', () => {
  const s = session([row(0), row(5)]);
  assert.equal(courseSegments({ ...s, mode: 'Boulder' }).length, 1);
  for (const input of [null, {}, { ...s, mode: 'Indoor' }, { ...s, mode: 'Hangboard' }, { ...s, phase: 'rest' },
    { ...s, phase: 'paused' }, { ...s, current: {} }, { ...s, startedAt: null }, { ...s, finishedAt: null }, { ...s, finishedAt: 1 },
    { ...s, trace: null }, { ...s, trace: [[0, 140, 100, null, null], [5, 150, 110, null, null]], gps: { start: { lat: 40, lon: -120 } } }]) assert.deepEqual(courseSegments(input), []);
});

test('signed heights remain exact within bounds and unsupported heights become unknown', () => {
  const s = session([-500, -0.123456789, 0, 9000, -501, 9001, null, Infinity].map((altitude, i) => row(i * 5, i, altitude)));
  const [run] = courseSegments(s);
  assert.deepEqual(run.points.map(p => p[2]), [-500, -0.123456789, 0, 9000, null, null, null, null]);
  assert.deepEqual(courseFromSegment(run, 'Heights').approach, run.points);
});

test('long model runs split at 160 points with one shared endpoint and no simplification', () => {
  const trace = Array.from({ length: 240 }, (_, i) => row(i * 5, i, i % 2 ? -30 : 40));
  const s = { ...session(trace), finishedAt: 100000 + 239 * 5000, tracePhases: trace.map((_, i) => i < 160 ? 'approach' : 'descent') };
  const before = JSON.stringify(s); const segments = courseSegments(s);
  assert.deepEqual(segments.map(s => s.points.length), [160, 81, 80]);
  assert.deepEqual(segments.map(s => [s.start, s.end]), [[0, 795], [795, 1195], [800, 1195]]);
  assert.deepEqual(segments[0].points.at(-1), segments[1].points[0]);
  assert.equal(segments[0].phase, 'approach'); assert.equal(segments[1].phase, 'mixed'); assert.equal(segments[2].phase, 'descent');
  assert.deepEqual([...segments[0].points, ...segments[1].points.slice(1)], trace.map(r => [r[4], r[3], r[2]]));
  for (const segment of segments) assert.deepEqual(validateArea(courseFromSegment(segment, 'Part')), courseFromSegment(segment, 'Part'));
  assert.equal(JSON.stringify(s), before);
  const exact = { ...s, trace: trace.slice(0, 160) }; assert.equal(courseSegments(exact).length, 1);
  const oneMore = { ...s, trace: trace.slice(0, 161) }; assert.deepEqual(courseSegments(oneMore).map(s => s.points.length), [160, 2]);
});

test('dateline and coordinate precision are preserved without projecting or rounding the course', () => {
  const s = session([[0, 140, null, 1, 179.99999], [5, 140, -10, 1, -179.99999], [10, 140, 0, 1, -179.99998]]);
  const [run] = courseSegments(s);
  assert.deepEqual(run.points, [[179.99999, 1, null], [-179.99999, 1, -10], [-179.99998, 1, 0]]);
  assert.deepEqual(courseFromSegment(run, 'Crossing').approach, run.points);
});

test('invalid selected segments and course names fail canonical validation', () => {
  for (const segment of [null, {}, { points: [] }, { points: [[10, 40, 100]] }, { points: [[10, 40, 100], [200, 40, 100]] },
    { points: Array(161).fill([10, 40, 100]) }]) assert.throws(() => courseFromSegment(segment, 'Course'));
  const [valid] = courseSegments(session([row(0), row(5)]));
  for (const name of ['', null, 'x'.repeat(121)]) assert.throws(() => courseFromSegment(valid, name));
});


test('mixed selections also offer clean approach and descent runs without crossing phase boundaries', () => {
  const trace = Array.from({ length: 9 }, (_, i) => row(i * 5, i));
  const s = { ...session(trace), tracePhases: ['approach', 'approach', 'approach', 'climb', 'climb', 'climb', 'descent', 'descent', 'descent'] };
  const runs = courseSegments(s);
  assert.deepEqual(runs.map(run => [run.start, run.end, run.phase]), [[0, 40, 'mixed'], [0, 10, 'approach'], [30, 40, 'descent']]);
  assert.equal(runs[0].points.length, trace.length);
  assert.deepEqual(runs[1].points, runs[0].points.slice(0, 3));
  assert.deepEqual(runs[2].points, runs[0].points.slice(6));
  const separated = { ...s, trace: trace.map((r, i) => i === 3 || i === 5 ? [r[0], null, null, null, null] : r) };
  assert.deepEqual(courseSegments(separated).map(run => run.phase), ['approach', 'descent']);
  const singleTags = { ...session([row(0), row(5), row(10)]), tracePhases: ['approach', 'climb', 'descent'] };
  assert.deepEqual(courseSegments(singleTags).map(run => run.phase), ['mixed']);
});

test('partially located overlapping or reversed pauses cannot produce reusable courses', () => {
  const s = session([row(0), row(5), row(10), row(15), row(20), row(25), row(30)]);
  for (const pauses of [[[106000, 107000]], [[106000, 107000], [115000, 116000]],
    [[110000, 112000], [106000, 108000]], [[106000, 108000], [107000, 109000]]]) {
    assert.deepEqual(courseSegments({ ...s, pausedMs: 4000, pauses }), []);
  }
  assert.ok(courseSegments({ ...s, pausedMs: 4000, pauses: [[106000, 108000], [116000, 118000]] }).length > 0);
});

test('course export preserves fractional elapsed seconds and tiny coordinates without rounding gaps or geometry', () => {
  const s = session([[0.125, 123, -0.0000001, 0.00000001, -0.00000002], [5.375, 124, 0.0000002, 0.00000002, -0.00000003]]);
  const [run] = courseSegments(s);
  assert.equal(run.start, 0.125); assert.equal(run.end, 5.375);
  assert.deepEqual(courseFromSegment(run, 'Precision').approach, [[-0.00000002, 0.00000001, -0.0000001], [-0.00000003, 0.00000002, 0.0000002]]);
});
