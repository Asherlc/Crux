import test from 'node:test';
import assert from 'node:assert/strict';
import { trackModel, trackPhases, effortProfile, effortAttempt } from '../setting/track.js';

const effortSession = extra => ({ mode: 'Outdoor', startedAt: 1000, finishedAt: 41000, pausedMs: 0,
  trace: [[0, 100, -10, 40, 10], [5, 150, 0, 40, 10.0001], [10, 150, 20, 40, 10.0002],
    [15, null, 20, null, null], [20, 0, null, 40, 10.0004], [30, 120, null, 40, 10.0005]],
  tracePhases: ['approach', 'climb', 'climb', 'rest', 'climb', 'unknown'],
  traceHrSources: ['watch', 'strap', 'strap', 'watch', 'strap', 'watch'], ...extra });

test('effort samples use actual slots, earliest extrema and full wall time with private source labels', () => {
  const s = effortSession(), before = JSON.stringify(s);
  const result = effortProfile(s);
  assert.equal(result.seconds, 40); assert.equal(result.peak, 1); assert.equal(result.high, 2);
  assert.equal(result.pauseLocationsKnown, true); assert.equal(result.truncated, false);
  assert.deepEqual(result.samples.map(sample => sample.index), [0, 1, 2, 3, 5]);
  assert.deepEqual(result.samples[1], { index: 1, time: 5, bpm: 150, altitude: 0, phase: 'climb',
    geo: { lat: 40, lon: 10.0001 }, source: 'strap' });
  assert.equal(result.samples[3].source, null); assert.equal(result.samples[4].phase, 'recorded');
  assert.deepEqual(effortProfile(s, 'climb').samples.map(sample => sample.index), [1, 2]);
  assert.deepEqual(effortProfile(s, 'recorded').samples.map(sample => sample.index), [5]);
  assert.equal(effortProfile(s, 'descent'), null); assert.equal(effortProfile(s, 'bad'), null);
  result.samples[0].geo.lat = 0; result.samples[1].bpm = 1;
  assert.equal(JSON.stringify(s), before);
});

test('effort accepts HR and height independently in all modes without leaking indoor or Hangboard GPS', () => {
  for (const mode of ['Outdoor', 'Boulder', 'Indoor', 'Hangboard']) {
    const s = effortSession({ mode }), result = effortProfile(s);
    assert.equal(result.samples.length, 5);
    assert.equal(result.samples[0].geo !== null, ['Outdoor', 'Boulder'].includes(mode));
    if (!['Outdoor', 'Boulder'].includes(mode)) {
      assert.equal(trackModel(s), null); assert.deepEqual(trackPhases(s), []);
      assert.ok(result.samples.every(sample => sample.geo === null));
    }
  }
  const hr = effortProfile(effortSession({ trace: [[5, 254, null, null, null]] }));
  assert.equal(hr.high, -1); assert.equal(hr.peak, 0);
  const altitude = effortProfile(effortSession({ trace: [[5, 255, 0, null, null]] }));
  assert.equal(altitude.peak, -1); assert.equal(altitude.high, 0); assert.equal(altitude.samples[0].bpm, null);
  for (const s of [null, {}, effortSession({ startedAt: null }), effortSession({ finishedAt: Infinity }),
    effortSession({ finishedAt: 0 }), effortSession({ trace: [[5, 0, null, 40, 10]] })]) assert.equal(effortProfile(s), null);
});

test('source alignment requires the full exact trace length and valid HR at its own slot', () => {
  const trace = [[0, 100, 0, null, null], [5, null, 1, null, null], [10, 255, 2, null, null]];
  for (const traceHrSources of [undefined, {}, ['watch'], ['watch', 'strap', 'watch', 'strap']]) {
    assert.ok(effortProfile(effortSession({ trace, traceHrSources })).samples.every(sample => sample.source === null));
  }
  for (const source of ['PRIVATE', { name: 'PRIVATE' }, null]) {
    assert.equal(effortProfile(effortSession({ trace, traceHrSources: [source, 'strap', 'watch'] })).samples[0].source, null);
  }
  const sparse = Array(3); sparse[1] = 'strap';
  assert.equal(effortProfile(effortSession({ trace, traceHrSources: sparse })).samples[0].source, null);
  const valid = effortProfile(effortSession({ trace, traceHrSources: ['watch', 'strap', 'watch'] }));
  assert.deepEqual(valid.samples.map(sample => sample.source), ['watch', null, null]);
  assert.doesNotMatch(JSON.stringify(valid), /PRIVATE|address|deviceName/);
});

test('effort excludes located pauses and malformed times while retaining unknown-pause observations', () => {
  const s = effortSession({ pauses: [[6000, 16000]], pausedMs: 10000 });
  const result = effortProfile(s);
  assert.deepEqual(result.samples.map(sample => sample.index), [0, 3, 5]);
  assert.equal(result.seconds, 40); assert.equal(s.pausedMs, 10000);
  const unknown = effortProfile(effortSession({ pausedMs: 10000 }));
  assert.equal(unknown.pauseLocationsKnown, false); assert.equal(unknown.samples.length, 5);
  const malformed = effortSession({ trace: [[0, 100, 0], [0, 200, 10], [10, 110, 5], [5, 220, 90],
    [NaN, 250, 100], [-1, 250, 100], [50, 250, 100], null, [20, 120, 10]] });
  assert.deepEqual(effortProfile(malformed).samples.map(sample => sample.index), [0, 2, 8]);
  assert.deepEqual(effortProfile(malformed).samples.map(sample => sample.time), [0, 10, 20]);
});

test('effort stays dense within original 240 slots and exact full-array source alignment', () => {
  const trace = Array.from({ length: 260 }, (_, i) => [i, i === 239 ? 200 : 100, i, 40, 10]);
  delete trace[1];
  const s = effortSession({ finishedAt: 301000, trace, traceHrSources: Array(260).fill('strap') });
  const result = effortProfile(s);
  assert.equal(result.truncated, true); assert.equal(result.samples.length, 239);
  assert.equal(result.samples.at(-1).index, 239); assert.equal(result.peak, 238); assert.equal(result.high, 238);
  assert.equal(result.samples.at(-1).source, 'strap');
  assert.ok(result.samples.every((sample, i) => Object.hasOwn(result.samples, i)));
  assert.equal(effortProfile({ ...s, traceHrSources: Array(240).fill('strap') }).samples[0].source, null);
});

test('attempt matching keeps absolute indices, inclusive unique endpoints and grouped timing only', () => {
  const s = effortSession({ attempts: [null, { startedAt: 6000, finishedAt: 11000, pitchCount: 3 },
    { startedAt: 16000, finishedAt: 21000 }, { startedAt: 500, finishedAt: 1000 }, { startedAt: 30000, finishedAt: null }] });
  const sample = { time: 5, phase: 'climb' }, before = JSON.stringify(s);
  assert.equal(effortAttempt(s, sample), 1); assert.equal(effortAttempt(s, { ...sample, time: 10 }), 1);
  assert.equal(effortAttempt(s, { ...sample, time: 15, phase: 'recorded' }), 2);
  assert.equal(effortAttempt(s, { ...sample, time: 12 }), -1);
  assert.equal(effortAttempt({ ...s, attempts: [{ startedAt: 6000, finishedAt: 11000 }, { startedAt: 11000, finishedAt: 16000 }] }, { ...sample, time: 10 }), -1);
  assert.equal(effortAttempt({ ...s, attempts: [{ startedAt: 6000, finishedAt: 16000 }, { startedAt: 10000, finishedAt: 20000 }] }, { ...sample, time: 10 }), -1);
  for (const phase of ['rest', 'approach', 'prep', 'descent', 'unknown', null]) assert.equal(effortAttempt(s, { ...sample, phase }), -1);
  assert.equal(effortAttempt({ ...s, pausedMs: 1000 }, sample), -1);
  assert.equal(effortAttempt({ ...s, pausedMs: 1000, pauses: [[6000, 7000]] }, sample), -1);
  for (const time of [NaN, Infinity, -1, 41, '5']) assert.equal(effortAttempt(s, { ...sample, time }), -1);
  assert.equal(JSON.stringify(s), before);
  const bad = { ...s, startedAt: NaN };
  Object.defineProperty(bad, 'pauses', { get() { assert.fail('Invalid sessions must not scan pauses'); } });
  assert.equal(effortAttempt(bad, sample), -1);
});

test('imported and summary-only recordings use only retained measured observations', () => {
  const imported = effortSession({ imported: { format: 'FIT', sourceSamples: 999, avgHeartRate: 200, maxHeartRate: 220 },
    hrSum: 900, hrCount: 3, hrMax: 250, durations: { approach: 1000, descent: 0 } });
  const before = JSON.stringify(imported), profile = effortProfile(imported);
  assert.equal(profile.samples[profile.peak].bpm, 150);
  assert.equal(profile.seconds, 40);
  assert.equal(effortProfile({ ...imported, trace: [] }), null);
  for (const trace of [undefined, null, {}]) assert.equal(effortProfile({ ...imported, trace, traceHrSources: [] }), null);
  assert.doesNotMatch(JSON.stringify(profile), /imported|sourceSamples|avgHeartRate|hrSum|durations/);
  assert.equal(JSON.stringify(imported), before);
  assert.deepEqual(Object.keys(trackModel(imported).rows[0]), ['time', 'geo', 'altitude', 'phase']);
});
