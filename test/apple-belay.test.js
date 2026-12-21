import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../Apple/core.js';

const reading = altitude => JSON.stringify({ altitude, motion: [] });

test('Apple samples link a sustained outdoor stop and clear it on invalid altitude', () => {
  let json = core.start('Outdoor', 0, 'false', 'false');
  json = core.sample(json, 1000, '5.10a', reading(100));
  json = core.startAttempt(json, 2000, '5.10a', 'null');
  json = core.sample(json, 3000, '5.10a', reading(107));
  for (let at = 4000; at <= 184000; at += 1000) json = core.sample(json, at, '5.10a', reading(107));
  let record = JSON.parse(json);
  assert.equal(record.applePossibleBelayAt, 3000);
  assert.equal(record.belayStop.since, 3000);

  json = core.sample(json, 185000, '5.10a', JSON.stringify({ heartRate: 120, motion: [] }));
  assert.equal(JSON.parse(json).applePossibleBelayAt, 3000);
  json = core.sample(json, 186000, '5.10a', reading(null));
  record = JSON.parse(json);
  assert.equal(record.applePossibleBelayAt, undefined);
  assert.ok(!record.belayStop || record.belayStop.since === null);
});

test('Apple sample restores do not revive stale belay prompts', () => {
  let json = core.start('Outdoor', 0, 'false', 'false');
  json = core.sample(json, 1000, '5.10a', reading(100));
  json = core.startAttempt(json, 2000, '5.10a', 'null');
  json = core.sample(json, 3000, '5.10a', reading(107));
  for (let at = 4000; at <= 184000; at += 1000) json = core.sample(json, at, '5.10a', reading(107));
  const restored = JSON.parse(core.sample(json, 190000, '5.10a', reading(107)));
  assert.equal(restored.applePossibleBelayAt, undefined);
  assert.ok(!restored.belayStop || restored.belayStop.since === null);
});

test('Apple end pitch resumes into a linked next pitch', () => {
  let json = core.start('Outdoor', 0, 'false', 'false');
  json = core.sample(json, 1000, '5.10a', reading(100));
  json = core.startAttempt(json, 2000, '5.10a', 'null');
  json = core.pause(json, 5000);
  json = core.endPitch(json, 6000);
  let record = JSON.parse(json);
  assert.equal(record.phase, 'rest');
  assert.equal(record.attempts[0].unreviewed, undefined);
  assert.equal(record.nextPitch, true);
  json = core.startAttempt(json, 7000, '5.10a', 'null');
  record = JSON.parse(json);
  assert.equal(record.current.routeIndex, record.attempts[0].routeIndex);
  assert.equal(record.current.linkedPitch, true);
});
