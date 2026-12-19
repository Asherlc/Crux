import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { validFix } from '../common/outdoor.js';
import { trackModel } from '../setting/track.js';
import { readImports } from '../common/import.js';
import { encodeSession } from '../.tools/fit.js';
import { readFiles as realReadFiles, sampleRecord } from '../.tools/import-files.js';

const MiB = 1024 * 1024;
const start = Date.UTC(2026, 11, 18);
const row = (at, altitude = 100) => [at, 120, altitude, 37 + at / 10000000, -122];
const record = (changes = {}) => ({
  format: 'FIT', sport: 'rockClimbing', startedAt: start, finishedAt: start + 100000,
  pausedMs: 0, pauses: [], trace: [row(0), row(1), row(2)], laps: [], warnings: [], ...changes,
});
function file(name, data, onRead = () => {}) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return { name, size: bytes.byteLength, async arrayBuffer() {
    onRead();
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  } };
}
function harness({ fit = () => [record()], tcx = () => [record({ format: 'TCX' })], zip = JSZip } = {}) {
  const source = readFileSync(new URL('../.tools/import-files.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  return new Function('JSZip', 'readFit', 'readTcx', 'validFix', source + '\nreturn { readFiles, sampleRecord };')(zip, fit, tcx, validFix);
}
async function zipFile(entries) {
  const zip = new JSZip();
  for (const [name, bytes] of entries) zip.file(name, bytes);
  return file('activities.zip', await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
}
function transport(sampled) {
  const { sport, laps, warnings, ...activity } = sampled;
  return { activities: [{ ...activity, mode: 'Outdoor', attempts: [] }] };
}
function model(sampled) {
  return trackModel({ ...sampled, mode: 'Outdoor', phase: 'finished', attempts: [] });
}

test('sampling preserves exact observations, unknown optional measurements, first/last and independent arrays', () => {
  for (const trace of [[], [row(0)], [row(0), row(1), row(2)]]) {
    const original = record({ trace });
    const sampled = sampleRecord(original);
    assert.deepEqual(sampled.trace, trace);
    assert.equal(sampled.sourceSamples, trace.length);
    assert.ok(sampled.traceInterval > 0);
    assert.equal(Object.hasOwn(sampled, 'distanceM'), false);
    assert.deepEqual(readImports(transport(sampled))[0].trace, trace);
    sampled.warnings.push('Changed');
    assert.deepEqual(original.warnings, []);
    if (trace.length) {
      sampled.trace[0][1] = 50;
      assert.equal(original.trace[0][1], 120);
    }
  }
});

test('100000 observations thin deterministically with honest disclosure and real endpoint readings', () => {
  const input = record({ finishedAt: start + 100000000, trace: Array.from({ length: 100000 }, (_, i) => row(i)) });
  const sampled = sampleRecord(input);
  assert.deepEqual(sampled, sampleRecord(input));
  assert.equal(sampled.trace.length, 240);
  assert.equal(sampled.sourceSamples, 100000);
  assert.deepEqual(sampled.trace[0], input.trace[0]);
  assert.deepEqual(sampled.trace.at(-1), input.trace.at(-1));
  assert.match(sampled.warnings.join(' '), /Aggressive thinning/);
  assert.ok(sampled.trace.every(value => input.trace.some(original => original[0] === value[0])));
  assert.ok(sampled.traceInterval >= 418);
});

test('sampling preserves missing GPS/altitude and explicit breaks hidden between retained observations', () => {
  const trace = Array.from({ length: 1000 }, (_, i) => row(i));
  trace[5] = [5, 120, 100, null, null];
  trace[15] = [15, 120, null, 37, -122];
  trace[25] = [25, null, null, null, null];
  const sampled = sampleRecord(record({ finishedAt: start + 1000000, trace }));
  assert.ok(sampled.trace.length <= 240);
  assert.equal(sampled.sourceSamples, 999);
  const drawn = model(sampled);
  for (const gap of [5, 25]) assert.equal(drawn.mapSegments.some(edge => edge.before.time < gap && edge.after.time > gap), false);
  for (const gap of [15, 25]) assert.equal(drawn.profileSegments.some(edge => edge.before.time < gap && edge.after.time > gap), false);
  assert.ok(sampled.trace.some(value => value.slice(1).every(channel => channel === null)));
});

test('time gaps and known or unknown pauses already handled by trackModel need no adjacent separators', () => {
  const trace = [row(0), row(1), row(2), row(70), row(71)];
  const sampled = sampleRecord(record({ trace }));
  assert.deepEqual(sampled.trace, trace);
  assert.equal(model(sampled).mapSegments.length, 3);
  const paused = sampleRecord(record({ trace: [row(0), row(1), row(2), row(3)], pausedMs: 1000, pauses: [[start + 1000, start + 2000]] }));
  assert.equal(paused.trace.length, 4);
  assert.equal(model(paused).mapSegments.length, 1);
  const unknown = record({ pausedMs: 1000 });
  delete unknown.pauses;
  const result = sampleRecord(unknown);
  assert.equal(result.trace.length, 3);
  assert.equal(model(result).mapSegments.length, 0);
  assert.equal(model(result).profileSegments.length, 0);
});

test('explicit separator observations count separately and round-trip through actual transport validation', () => {
  const sampled = sampleRecord(record({ trace: [row(0), [0.5, null, null, null, null], row(1)] }));
  assert.equal(sampled.sourceSamples, 2);
  assert.equal(sampled.trace.length, 3);
  assert.deepEqual(readImports(JSON.stringify(transport(sampled)))[0].trace, sampled.trace);
});

test('trace safety guards reject bad counts, unordered times, invalid channels and too many located pauses', () => {
  for (const trace of [Array(100001), [row(2), row(1)], [row(1), row(1)], [row(-1)], [row(101)],
    [[0, 0, 10, 37, -122]], [[0, 255, 10, 37, -122]], [[0, 100, -501, 37, -122]],
    [[0, 100, 12606.9, 37, -122]], [[0, 100, 0, 37, null]], [[0, 100, 0, 0, 0]]]) {
    assert.throws(() => sampleRecord(record({ trace })), /trace/i);
  }
  const extremes = sampleRecord(record({ trace: [[0, 1, -500, -90, -180], [1, 254, 12606.8, 90, 180]] }));
  assert.equal(extremes.trace.length, 2);
  assert.throws(() => sampleRecord(record({ pauses: Array(1001).fill([start, start + 1]) })), /1000/);
});

test('readFiles sequences FileList-like inputs and preserves each decoded activity and error without network', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Network is forbidden'));
  const calls = [];
  const { readFiles } = harness({
    fit(bytes) { calls.push(['FIT', ...bytes]); return [record(), record({ sport: 'running' })]; },
    tcx(xml) { calls.push(['TCX', xml]); return [record({ format: 'TCX' })]; },
  });
  const result = await readFiles({
    0: file('first.FIT', new Uint8Array([1, 2])),
    1: file('second.tcx', '<xml/>'),
    2: file('ignored.txt', 'Not read', () => assert.fail('Unsupported file read')),
    length: 3,
  });
  assert.deepEqual(calls, [['FIT', 1, 2], ['TCX', '<xml/>']]);
  assert.deepEqual(result.records.map(value => value.name), ['first.FIT (1)', 'first.FIT (2)', 'second.tcx']);
  assert.equal(result.records[0].record.sourceSamples, 3);
  assert.match(result.errors.join(' '), /ignored.txt skipped/);
});

test('real JSZip extracts sequentially, flattens names, reports directories and skips nested archives', async () => {
  const archive = await zipFile([['folder/first.fit', new Uint8Array([7])], ['second.TCX', '<xml/>'], ['nested.zip', 'ZIP'], ['note.txt', 'note']]);
  const { records, errors } = await harness().readFiles([archive]);
  assert.deepEqual(records.map(value => value.name), ['first.fit', 'second.TCX']);
  assert.ok(records.every(value => value.record.warnings.some(warning => /CRC/.test(warning))));
  assert.match(errors.join(' '), /nested.zip skipped/);
  assert.match(errors.join(' '), /note.txt skipped/);
  assert.match(errors.join(' '), /directory skipped/);
});

test('selected size and count limits are enforced before any file reads', async () => {
  const read = () => assert.fail('Preflight limit must prevent reads');
  const { readFiles } = harness();
  const tooMany = await readFiles(Array.from({ length: 101 }, () => ({ name: 'a.fit', size: 1, arrayBuffer: read })));
  assert.match(tooMany.errors.join(' '), /100 selected/);
  const tooLarge = await readFiles([{ name: 'a.zip', size: 64 * MiB + 1, arrayBuffer: read }]);
  assert.match(tooLarge.errors.join(' '), /64 MiB/);
  const perFile = await readFiles([{ name: 'a.fit', size: 16 * MiB + 1, arrayBuffer: read }]);
  assert.match(perFile.errors.join(' '), /16 MiB/);
});

test('inflation pauses and discards oversized files without using ZipObject.async or trusting size headers', async () => {
  const original = await zipFile([['bomb.fit', new Uint8Array(17 * MiB)], ['good.fit', new Uint8Array([1])]]);
  const buffer = await original.arrayBuffer();
  const headers = new DataView(buffer);
  headers.setUint32(22, 1, true);
  for (let i = 0; i + 28 <= buffer.byteLength; i++) {
    if (headers.getUint32(i, true) === 0x02014b50) {
      headers.setUint32(i + 24, 1, true);
      break;
    }
  }
  const archive = file('misleading.zip', new Uint8Array(buffer));
  let paused = 0;
  const zip = { async loadAsync(bytes, options) {
    assert.equal(options.checkCRC32, false);
    const loaded = await JSZip.loadAsync(bytes, options);
    for (const entry of Object.values(loaded.files)) {
      entry.async = () => assert.fail('Unbounded inflate');
      const create = entry.internalStream.bind(entry);
      entry.internalStream = type => {
        const stream = create(type);
        const pause = stream.pause.bind(stream);
        stream.pause = () => { paused++; return pause(); };
        return stream;
      };
    }
    return loaded;
  } };
  const result = await harness({ zip }).readFiles([archive]);
  assert.equal(paused, 1);
  assert.deepEqual(result.records.map(value => value.name), ['good.fit']);
  assert.match(result.errors.join(' '), /bomb.fit.*16 MiB/);
});

test('expanded cumulative budget aborts the import and does not read a following file', async () => {
  const archive = await zipFile(Array.from({ length: 5 }, (_, i) => [i + '.fit', new Uint8Array(16 * MiB)]));
  const result = await harness().readFiles([archive, file('later.fit', new Uint8Array([1]), () => assert.fail('Read after overall limit'))]);
  assert.equal(result.records.length, 4);
  assert.match(result.errors.join(' '), /Expanded input exceeds 64 MiB.*stopped/);
});

test('activity and archive entry count limits stop rather than retrying', async () => {
  const result = await harness({ fit: () => Array.from({ length: 101 }, () => record()) }).readFiles([file('many.fit', new Uint8Array([1]))]);
  assert.equal(result.records.length, 0);
  assert.match(result.errors.join(' '), /100 activities/);
  const archive = await zipFile(Array.from({ length: 101 }, (_, i) => [i + '.fit', new Uint8Array([1])]));
  const entries = await harness().readFiles([archive]);
  assert.equal(entries.records.length, 100);
  assert.match(entries.errors.join(' '), /100 files/);
});

test('cancellation before reading, after async read and between decoded files prevents stale work', async () => {
  const { readFiles } = harness({ fit: () => assert.fail('Stale decode') });
  const before = await readFiles([file('a.fit', new Uint8Array([1]), () => assert.fail('Cancelled read'))], () => false);
  assert.match(before.errors.join(' '), /cancelled/);
  let active = true;
  const after = await readFiles([file('a.fit', new Uint8Array([1]), () => { active = false; })], () => active);
  assert.equal(after.records.length, 0);
  assert.match(after.errors.join(' '), /cancelled/);
  active = true;
  const sequential = await harness({ fit: () => { active = false; return [record()]; } }).readFiles([
    file('a.fit', new Uint8Array([1])), file('b.fit', new Uint8Array([2]), () => assert.fail('Late second read')),
  ], () => active);
  assert.equal(sequential.records.length, 0);
  assert.match(sequential.errors.join(' '), /cancelled/);
});

test('corrupt archives, incomplete reads, decoder failures and empty activities are reported without retries', async () => {
  const { readFiles } = harness({ fit: () => { throw Error('FIT failure'); }, tcx: () => [] });
  const result = await readFiles([
    file('bad.zip', 'not a zip'),
    { name: 'short.fit', size: 4, arrayBuffer: async () => new ArrayBuffer(3) },
    file('bad.fit', new Uint8Array([1])), file('empty.tcx', '<xml/>'),
  ]);
  assert.equal(result.records.length, 0);
  for (const text of ['bad.zip failed', 'incomplete', 'FIT failure', 'no activities']) assert.ok(result.errors.join(' ').includes(text));
});

test('real FIT decoding and canonical transport round-trip preserve genuine measured channels', async () => {
  const session = {
    mode: 'Outdoor', phase: 'finished', startedAt: start, finishedAt: start + 60000,
    pausedMs: 0, pauses: [], attempts: [], hrSum: 250, hrCount: 2, hrMax: 130,
    trace: [row(0), [60, 130, 110, 37.00001, -122]], traceInterval: 60,
  };
  const result = await realReadFiles([file('actual.fit', encodeSession(session))]);
  assert.deepEqual(result.errors, []);
  assert.equal(result.records.length, 1);
  const sampled = result.records[0].record;
  assert.equal(sampled.format, 'FIT');
  assert.equal(sampled.startedAt, start);
  assert.equal(sampled.finishedAt, start + 60000);
  assert.equal(sampled.sourceSamples, 2);
  assert.equal(sampled.trace[0][1], 120);
  assert.equal(readImports(transport(sampled))[0].attempts.length, 0);
});


test('cancellation during real inflation pauses the worker and discards the partial file', async () => {
  const archive = await zipFile([['first.fit', new Uint8Array(MiB)], ['second.fit', new Uint8Array([1])]]);
  let active = true, pauses = 0, decodes = 0;
  const zip = { async loadAsync(bytes, options) {
    const loaded = await JSZip.loadAsync(bytes, options);
    const entry = loaded.file('first.fit');
    const create = entry.internalStream.bind(entry);
    entry.internalStream = type => {
      const stream = create(type);
      stream.on('data', () => { active = false; });
      const pause = stream.pause.bind(stream);
      stream.pause = () => { pauses++; return pause(); };
      return stream;
    };
    return loaded;
  } };
  const result = await harness({ zip, fit() { decodes++; return [record()]; } }).readFiles([archive], () => active);
  assert.equal(pauses, 1);
  assert.equal(decodes, 0);
  assert.deepEqual(result.records, []);
  assert.match(result.errors.join(' '), /cancelled/);
});
