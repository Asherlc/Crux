const DURATION = 120000;
function stamp(value) { return Number.isSafeInteger(value) && value >= 0; }
function heartRate(value) { return Number.isInteger(value) && value >= 1 && value <= 254; }
function bucket(offset) { return offset <= 0 ? 0 : Math.ceil(offset / 1000); }
function validRecord(record) {
  if (!record || typeof record !== 'object' ||
      (Object.getPrototypeOf(record) !== Object.prototype && Object.getPrototypeOf(record) !== null) ||
      Object.keys(record).some(key => !['startedAt', 'samples', 'elapsedMs'].includes(key)) ||
      !Object.prototype.hasOwnProperty.call(record, 'startedAt') ||
      !Object.prototype.hasOwnProperty.call(record, 'samples') || !stamp(record.startedAt) ||
      !Array.isArray(record.samples) || record.samples.length > 121) return false;
  const snapshot = Object.prototype.hasOwnProperty.call(record, 'elapsedMs');
  if (snapshot && (!Number.isInteger(record.elapsedMs) || record.elapsedMs < 0 || record.elapsedMs > DURATION)) return false;
  const limit = snapshot ? record.elapsedMs : DURATION;
  let previous = -5001, previousBucket = -1;
  for (const sample of record.samples) {
    if (!Array.isArray(sample) || sample.length !== 2 || !Number.isInteger(sample[0]) ||
        sample[0] < -5000 || sample[0] > limit || sample[0] <= previous ||
        bucket(sample[0]) <= previousBucket || !heartRate(sample[1]) ||
        !stamp(record.startedAt + sample[0])) return false;
    previous = sample[0]; previousBucket = bucket(sample[0]);
  }
  return true;
}

export function startRecovery(startedAt, hr, hrAt) {
  if (!stamp(startedAt)) throw new Error('Invalid recovery start time');
  const samples = [];
  if (heartRate(hr) && stamp(hrAt) && hrAt <= startedAt && startedAt - hrAt <= 5000) {
    samples.push([hrAt - startedAt, hr]);
  }
  return { startedAt, samples };
}

export function appendRecovery(record, now, bpm) {
  if (!validRecord(record) || Object.prototype.hasOwnProperty.call(record, 'elapsedMs') ||
      !stamp(now) || !heartRate(bpm)) return false;
  const offset = now - record.startedAt;
  if (offset < 0 || offset > DURATION) return false;
  const samples = record.samples;
  const last = samples[samples.length - 1];
  if (last && (offset <= last[0] || (offset === 0 && last[0] <= 0))) return false;
  const sample = [offset, bpm];
  if (last && bucket(offset) === bucket(last[0])) samples[samples.length - 1] = sample;
  else samples.push(sample);
  return true;
}

export function recoverySummary(record, now = Infinity) {
  if (!validRecord(record) || (now !== Infinity && !stamp(now))) return null;
  const elapsedMs = Math.max(0, Math.min(record.elapsedMs === undefined ? DURATION : record.elapsedMs, now - record.startedAt));
  const samples = record.samples.filter(sample => record.startedAt + sample[0] <= now)
    .map(sample => [sample[0], sample[1]]);
  const first = samples[0];
  const baseline = first && first[0] <= 5000 ? first[1] : null;
  const readingAt = target => {
    if (elapsedMs < target) return null;
    let closest = null, difference = 5001;
    for (const sample of samples) {
      const delta = Math.abs(sample[0] - target);
      // Sorted readings keep the earlier measurement on a tie.
      if (delta <= 5000 && delta < difference) { closest = sample[1]; difference = delta; }
    }
    return closest;
  };
  const oneMinute = readingAt(60000), twoMinute = readingAt(DURATION);
  return { elapsedMs, complete: elapsedMs >= DURATION, baseline,
    latest: samples.length ? samples[samples.length - 1][1] : null,
    oneMinute, twoMinute,
    drop60: baseline === null || oneMinute === null ? null : baseline - oneMinute,
    drop120: baseline === null || twoMinute === null ? null : baseline - twoMinute,
    samples };
}
