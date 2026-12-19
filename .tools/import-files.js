import JSZip from 'jszip';
import { readFit } from './read-fit.js';
import { readTcx } from './read-tcx.js';
import { validFix } from '../common/outdoor.js';

const MiB = 1024 * 1024;
const FILE_LIMIT = 16 * MiB;
const TOTAL_LIMIT = 64 * MiB;
const COUNT_LIMIT = 100;
const finite = (value, min, max = Infinity) => Number.isFinite(value) && value >= min && value <= max;
const check = (condition, message) => { if (!condition) throw Error(message); };
const observed = row => row.slice(1).some(value => value !== null);

// Decoders validate the recording contract. Only validate what sampling relies on.
export function sampleRecord(record) {
  const { startedAt, finishedAt, pausedMs, trace } = record;
  const wall = (finishedAt - startedAt) / 1000;
  check(Number.isFinite(wall) && wall > 0 && wall <= 4294967, 'Invalid recording duration');
  check(Array.isArray(trace) && trace.length <= 100000, 'Invalid trace size');
  const pauses = record.pauses || [];
  check(Array.isArray(pauses) && pauses.length <= 1000, 'More than 1000 located pauses');
  let previous = -1, sourceSamples = 0;
  const spacings = [];
  for (const row of trace) {
    check(Array.isArray(row) && row.length === 5 && finite(row[0], 0, wall) && row[0] > previous, 'Invalid trace time');
    check(row[1] === null || finite(row[1], 1, 254), 'Invalid trace HR');
    check(row[2] === null || finite(row[2], -500, 12606.8), 'Invalid trace altitude');
    check((row[3] === null && row[4] === null) || validFix({ lat: row[3], lon: row[4] }), 'Invalid trace position');
    if (observed(row)) sourceSamples++;
    if (previous >= 0) spacings.push(row[0] - previous);
    previous = row[0];
  }
  spacings.sort((a, b) => a - b);
  // Long silences alone cannot establish a continuous sampling cadence.
  const cadence = spacings.length ? Math.min(30, spacings[Math.floor(spacings.length / 2)]) : 1;
  const cuts = [0], missingGps = [0], missingAlt = [0], empty = [0];
  for (let i = 0; i < trace.length; i++) {
    const row = trace[i], before = trace[i - 1];
    cuts.push(cuts[i] + (before && row[0] - before[0] > cadence * 1.5 ? 1 : 0));
    missingGps.push(missingGps[i] + (row[3] === null ? 1 : 0));
    missingAlt.push(missingAlt[i] + (row[2] === null ? 1 : 0));
    empty.push(empty[i] + (observed(row) ? 0 : 1));
  }
  const unsafe = (a, b) => cuts[b + 1] > cuts[a + 1] || empty[b] > empty[a + 1]
    || (trace[a][3] !== null && trace[b][3] !== null && missingGps[b] > missingGps[a + 1])
    || (trace[a][2] !== null && trace[b][2] !== null && missingAlt[b] > missingAlt[a + 1]);
  const select = limit => {
    const count = Math.min(limit, trace.length);
    const indices = Array.from({ length: count }, (_, i) => count === 1 ? 0 : Math.floor(i * (trace.length - 1) / (count - 1)));
    let interval = cadence;
    for (let i = 1; i < indices.length; i++) {
      if (!unsafe(indices[i - 1], indices[i])) interval = Math.max(interval, trace[indices[i]][0] - trace[indices[i - 1]][0]);
    }
    const rows = [];
    let retained = 0;
    for (let i = 0; i < indices.length; i++) {
      const index = indices[i], row = trace[index];
      if (i) {
        const before = trace[indices[i - 1]];
        const from = startedAt + before[0] * 1000, to = startedAt + row[0] * 1000;
        const sharedChannel = (before[3] !== null && row[3] !== null) || (before[2] !== null && row[2] !== null);
        // trackModel already excludes known pauses, unknown pauses and elapsed gaps.
        const covered = (pausedMs > 0 && record.pauses === undefined) || to - from > interval * 1500
          || pauses.some(pause => from < pause[1] && to > pause[0]);
        if (sharedChannel && !covered && unsafe(indices[i - 1], index)) {
          const time = before[0] + (row[0] - before[0]) / 2;
          if (time > before[0] && time < row[0]) rows.push([time, null, null, null, null]);
          else {
            if (observed(rows[rows.length - 1])) retained--;
            rows[rows.length - 1] = [before[0], null, null, null, null];
          }
        }
      }
      rows.push(row.slice());
      if (observed(row)) retained++;
    }
    return { rows, retained, interval };
  };
  let selected = select(240);
  if (selected.rows.length > 240) selected = select(120);
  const result = { ...record, trace: selected.rows, laps: record.laps.map(lap => ({ ...lap })), warnings: record.warnings.slice(),
    sourceSamples, traceInterval: selected.interval };
  if (record.pauses !== undefined) result.pauses = pauses.map(pause => pause.slice());
  else delete result.pauses;
  if (selected.retained < sourceSamples) {
    result.warnings.push(`${sourceSamples > selected.retained * 10 ? 'Aggressive thinning' : 'Trace reduced'} from ${sourceSamples} source observations to ${selected.retained}. Some detail is omitted and gaps may be wider.`);
  }
  return result;
}

function abort(message) {
  const error = Error(message);
  error.abort = true;
  throw error;
}
function current(isCurrent) {
  if (!isCurrent()) abort('Import cancelled');
}
const extension = name => String(name).split('.').pop().toLowerCase();
const basename = name => String(name || 'Recording').split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g, '�').slice(0, 160) || 'Recording';

// Pause and release chunks on overflow or cancellation. Never use ZipObject.async.
function inflate(entry, budget, isCurrent) {
  return new Promise((resolve, reject) => {
    let chunks = [], size = 0, done = false;
    const stream = entry.internalStream('uint8array');
    const fail = error => {
      if (done) return;
      done = true;
      stream.pause();
      chunks = [];
      reject(error);
    };
    stream.on('data', chunk => {
      if (done) return;
      try {
        current(isCurrent);
        size += chunk.byteLength;
        budget.expanded += chunk.byteLength;
        if (budget.expanded > TOTAL_LIMIT) abort('Expanded input exceeds 64 MiB. Import stopped.');
        if (size > FILE_LIMIT) throw Error('Extracted file exceeds 16 MiB');
        chunks.push(chunk);
      } catch (error) { fail(error); }
    }).on('error', fail).on('end', () => {
      if (done) return;
      done = true;
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      chunks = [];
      resolve(bytes);
    }).resume();
  });
}

export async function readFiles(files, isCurrent = () => true) {
  const records = [], errors = [];
  const budget = { expanded: 0, files: 0 };
  const consume = async (name, bytes, zip = false) => {
    current(isCurrent);
    const decoded = await (extension(name) === 'fit' ? readFit(bytes) : readTcx(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
    current(isCurrent);
    check(Array.isArray(decoded), 'Decoder did not return recordings');
    if (!decoded.length) errors.push(basename(name) + ' has no activities');
    if (records.length + decoded.length > COUNT_LIMIT) abort('More than 100 activities. Import stopped.');
    for (let i = 0; i < decoded.length; i++) {
      current(isCurrent);
      const record = sampleRecord(decoded[i]);
      if (zip) record.warnings.push('ZIP CRC was not verified with bounded streaming.');
      records.push({ name: basename(name) + (decoded.length > 1 ? ` (${i + 1})` : ''), record });
    }
  };
  const countFile = () => { if (++budget.files > COUNT_LIMIT) abort('More than 100 files. Import stopped.'); };
  try {
    current(isCurrent);
    check(files && Number.isSafeInteger(files.length) && files.length >= 0, 'Choose FIT, TCX or ZIP files');
    if (files.length > COUNT_LIMIT) abort('More than 100 selected files. Import stopped.');
    let total = 0;
    for (let i = 0; i < files.length; i++) {
      check(files[i] && Number.isSafeInteger(files[i].size) && files[i].size >= 0, 'Invalid file size');
      total += files[i].size;
      if (total > TOTAL_LIMIT) abort('Selected input exceeds 64 MiB. Import stopped.');
    }
    for (let i = 0; i < files.length; i++) {
      current(isCurrent);
      const file = files[i], name = basename(file.name), type = extension(file.name);
      try {
        if (!['fit', 'tcx', 'zip'].includes(type)) {
          countFile(); errors.push(name + ' skipped. Choose FIT, TCX or ZIP.'); continue;
        }
        if (type !== 'zip') {
          countFile();
          check(file.size <= FILE_LIMIT, 'File exceeds 16 MiB');
        }
        const buffer = await file.arrayBuffer();
        current(isCurrent);
        check(buffer instanceof ArrayBuffer && buffer.byteLength === file.size, 'File read is incomplete');
        const bytes = new Uint8Array(buffer);
        if (type !== 'zip') {
          budget.expanded += bytes.byteLength;
          if (budget.expanded > TOTAL_LIMIT) abort('Expanded input exceeds 64 MiB. Import stopped.');
          await consume(name, bytes);
          continue;
        }
        const archive = await JSZip.loadAsync(bytes, { checkCRC32: false, createFolders: false });
        current(isCurrent);
        let directories = 0;
        for (const key in archive.files) {
          current(isCurrent);
          const entry = archive.files[key];
          const entryName = basename(entry.name);
          if (entry.dir) { directories++; continue; }
          countFile();
          if (!['fit', 'tcx'].includes(extension(entry.name))) {
            errors.push(entryName + ' skipped. Only FIT and TCX entries are imported.'); continue;
          }
          try { await consume(entryName, await inflate(entry, budget, isCurrent), true); }
          catch (error) {
            if (error.abort) throw error;
            errors.push(entryName + ' failed. ' + error.message);
          }
        }
        if (directories) errors.push(`${directories} ${directories === 1 ? 'directory' : 'directories'} skipped.`);
      } catch (error) {
        if (error.abort) throw error;
        errors.push(name + ' failed. ' + error.message);
      }
    }
  } catch (error) { errors.push(error.message); }
  return { records, errors };
}
