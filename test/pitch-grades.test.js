import test from 'node:test';
import assert from 'node:assert/strict';
import { pitchResult, pitchLabels, pitchRanges } from '../common/pitch-grades.js';
import { outdoorDisciplines, maxRoutePitches, validOutdoorPitch } from '../common/outdoor.js';
import { systemsByDiscipline, outdoorGrades } from '../common/grades.js';

const attempt = (pitchCount = 2, extra = {}) => ({ discipline: 'rock', system: 'YDS', pitchCount, ...extra });
function guided(labels, extra = {}) {
  const a = attempt(labels.length, extra);
  return { ...a, ...pitchResult(a, labels) };
}

test('every Outdoor discipline and allowed scale keeps exact ordered labels and hardest grade', () => {
  for (const discipline of outdoorDisciplines) {
    for (const system of systemsByDiscipline[discipline]) {
      const ladder = outdoorGrades[system], labels = [ladder.at(-1), ladder[0]];
      const a = attempt(2, { discipline, system, grade: ladder[0] });
      const resolved = pitchResult(a, labels);
      assert.equal(resolved.grade, ladder.at(-1));
      assert.deepEqual(resolved.guidePitches, labels.map(grade => ({ discipline, system, grade })));
      assert.ok(resolved.guidePitches.every(validOutdoorPitch));
      assert.deepEqual(pitchLabels({ ...a, ...resolved }), labels);
    }
  }
  assert.equal(pitchResult(attempt(2, { system: 'UK Trad' }), ['HVS', 'E1']).grade, 'E1');
  const split = guided(['5.11b/c', '5.12b/c', '5.9+', '5.8-']);
  assert.equal(split.grade, '5.12b/c');
  assert.deepEqual(pitchLabels(split), ['5.11b/c', '5.12b/c', '5.9+', '5.8-']);
});

test('groups of 2, 31 and 64 preserve order and independent canonical snapshots', () => {
  assert.equal(maxRoutePitches, 64);
  for (const count of [2, 31, 64]) {
    const labels = Array.from({ length: count }, (_, i) => i % 2 ? '5.11b/c' : '5.7');
    const a = attempt(count, { routeName: 'Private', point: { lat: 40, lon: 10 }, beta: 'Private' });
    const before = JSON.stringify({ a, labels });
    const result = pitchResult(a, labels), second = pitchResult(a, labels);
    assert.equal(result.grade, '5.11b/c');
    assert.equal(result.guidePitches.length, count);
    assert.notEqual(result.guidePitches, second.guidePitches);
    assert.notEqual(result.guidePitches[0], second.guidePitches[0]);
    assert.deepEqual(Object.keys(result.guidePitches[0]), ['discipline', 'system', 'grade']);
    const saved = { ...a, ...result }, output = pitchLabels(saved);
    assert.deepEqual(output, labels);
    output[0] = 'changed'; second.guidePitches[0].grade = '5.8';
    assert.equal(result.guidePitches[0].grade, labels[0]);
    assert.equal(JSON.stringify({ a, labels }), before);
  }
  const a = Object.assign(Object.create(null), attempt());
  assert.equal(pitchResult(a, ['5.7', '5.8']).grade, '5.8');
});

test('lead and top-rope groups accept rock grade ladders and retain their recording discipline', () => {
  for (const discipline of ['lead', 'top-rope']) {
    const a = attempt(2, { discipline });
    const resolved = pitchResult(a, ['5.9', '5.11a']);
    assert.equal(resolved.grade, '5.11a');
    assert.deepEqual(resolved.guidePitches, [
      { discipline, system: 'YDS', grade: '5.9' },
      { discipline, system: 'YDS', grade: '5.11a' }
    ]);
    assert.deepEqual(pitchLabels({ ...a, ...resolved }), ['5.9', '5.11a']);
  }
});

test('manual, malformed and out-of-range counts or labels fail without coercion', () => {
  for (const count of [undefined, null, 0, 1, 65, 2.5, '2', NaN, Infinity]) {
    assert.equal(pitchResult({ ...attempt(), pitchCount: count }, ['5.7', '5.8']), null);
    assert.equal(pitchLabels({ ...attempt(), pitchCount: count, guidePitches: guided(['5.7', '5.8']).guidePitches }), null);
  }
  for (const labels of [null, {}, '5.7', [], ['5.7'], ['5.7', '5.8', '5.9'],
    ['5.7', null], ['5.7', 8], ['5.7', ' 5.8'], ['5.7', '5.8\n'], ['5.7', 'unknown'],
    ['5.7', new String('5.8')], Array(2)]) assert.equal(pitchResult(attempt(), labels), null);
  const sparse = ['5.7', '5.8']; delete sparse[1];
  assert.equal(pitchResult(attempt(), sparse), null);
  const inherited = ['5.7']; inherited.length = 2;
  const proto = Object.create(Array.prototype); proto[1] = '5.8'; Object.setPrototypeOf(inherited, proto);
  assert.equal(pitchResult(attempt(), inherited), null);
  assert.equal(pitchLabels(attempt()), null);
  assert.equal(pitchLabels({ ...attempt(), guidePitches: undefined }), null);
});

test('unknown or unrelated scales and inherited attempt fields are rejected safely', () => {
  for (const a of [null, [], {}, Object.create(attempt()),
    attempt(2, { discipline: 'boulder', system: 'V' }),
    attempt(2, { system: 'constructor' }), attempt(2, { system: '__proto__' }),
    attempt(2, { system: {} }), attempt(2, { discipline: 'unknown' })]) {
    assert.equal(pitchResult(a, ['5.7', '5.8']), null);
    assert.equal(pitchLabels(a), null);
  }
  for (const [system, labels] of [['UIAA', ['IV', 'IV/V']], ['Ewbank', ['12', '12/14']],
    ['Australian', ['16', '18']], ['V', ['V1', 'V2']], ['French', ['5.7', '5.8']]]) {
    assert.equal(pitchResult(attempt(2, { system }), labels), null);
  }
});

test('guide rows require exact own canonical fields, matching scale, discipline and count', () => {
  const original = guided(['5.7', '5.8']), before = JSON.stringify(original);
  const badRows = [null, [], '5.7', {}, { ...original.guidePitches[0], private: true },
    { system: 'YDS', grade: '5.7' }, { ...original.guidePitches[0], grade: undefined },
    { ...original.guidePitches[0], discipline: 'ice' }, { ...original.guidePitches[0], system: 'French' },
    Object.create(original.guidePitches[0]), JSON.parse('{"discipline":"rock","system":"YDS","__proto__":"5.7"}')];
  for (const row of badRows) assert.equal(pitchLabels({ ...original, guidePitches: [row, original.guidePitches[1]] }), null);
  const sparse = original.guidePitches.slice(); delete sparse[0];
  assert.equal(pitchLabels({ ...original, guidePitches: sparse }), null);
  assert.equal(pitchLabels({ ...original, pitchCount: 3 }), null);
  assert.equal(pitchLabels({ ...original, guidePitches: original.guidePitches.slice(1) }), null);
  const ownRows = original.guidePitches.map(row => Object.assign(Object.create(null), row));
  assert.deepEqual(pitchLabels({ ...original, guidePitches: ownRows }), ['5.7', '5.8']);
  assert.equal(JSON.stringify(original), before);
});

test('pitch ranges retain existing cumulative per-route labels without treating entries as pitches', () => {
  const attempts = [
    { routeIndex: 1, pitchCount: 3 }, { routeIndex: 2 }, { routeIndex: 1, pitchCount: 2 },
    { routeIndex: 2, pitchCount: 1 }, {}, { pitchCount: 31 }, { routeIndex: 1, pitchCount: 64 },
    { routeIndex: '1', pitchCount: 2 },
  ];
  const before = JSON.stringify(attempts);
  assert.deepEqual(pitchRanges(attempts), [
    { start: 1, label: 'P1–3' }, { start: 1, label: 'P1' }, { start: 4, label: 'P4–5' },
    { start: 2, label: 'P2' }, { start: 1, label: 'P1' }, { start: 2, label: 'P2–32' },
    { start: 6, label: 'P6–69' }, { start: 1, label: 'P1–2' },
  ]);
  assert.deepEqual(pitchRanges([]), []);
  assert.equal(JSON.stringify(attempts), before);
});
