// A sensor checkpoint must not win over a pause, edit or finish on the other device.
export function markRecording(json, device, at) {
  const record = JSON.parse(json);
  record.appleSource ??= device;
  if (record.appleHealth) {
    record.appleHealthOwner ??= record.appleSource;
    record.appleWorkoutID ??= record.startedAt;
  }
  record.appleActionAt = Math.max(Number(at), (record.appleActionAt || 0) + 1);
  return JSON.stringify(record);
}

function pauses(a, b) {
  const result = [];
  for (const [start, end] of [...a, ...b].sort((x, y) => x[0] - y[0])) {
    const last = result.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else result.push([start, end]);
  }
  return result;
}

// The two copies can share a prefix of pitches. Rebuild route numbers from
// the first pitch of each group, not the device-local route counter.
function combineAttempts(result, other, shared) {
  const byStart = new Map();
  const groups = new Map();
  const removed = new Set([...(result.appleDiscardedAttempts ?? []), ...(other.appleDiscardedAttempts ?? [])]);
  if (removed.size) result.appleDiscardedAttempts = [...removed].sort((a, b) => a - b);
  let selectedGroup;
  for (const record of [other, result]) {
    const roots = new Map();
    for (const a of [...record.attempts, ...(record.current ? [record.current] : [])]) {
      if (!Number.isSafeInteger(a.startedAt)) return false;
      if (removed.has(a.startedAt)) continue;
      const key = a.routeIndex ?? a.startedAt;
      if (!roots.has(key)) roots.set(key, a.startedAt);
      if (record === result && record.selectedRoute?.routeIndex === key) selectedGroup = roots.get(key);
      const previous = byStart.get(a.startedAt);
      if (previous) {
        // A completed pitch supersedes a stale in-progress copy.
        if (previous.finishedAt != null && a.finishedAt == null) continue;
        if (previous.discipline !== a.discipline || (a.routeName && previous.routeName && a.routeName !== previous.routeName)) return false;
        if (!shared && !a.auto && !previous.auto && (a.grade !== previous.grade || a.style !== previous.style)) return false;
        if (a.auto && !previous.auto && previous.finishedAt != null) continue;
      }
      groups.set(a.startedAt, roots.get(key));
      byStart.set(a.startedAt, a);
    }
  }
  const sorted = [];
  for (const a of [...byStart.values()].sort((a, b) => a.startedAt - b.startedAt)) {
    const last = sorted.at(-1);
    if (!last || last.finishedAt <= a.startedAt) {
      sorted.push(a);
      continue;
    }
    // Match one automatic detection to one manual climb only if nearly
    // their entire combined interval agrees and no route labels conflict.
    const overlap = Math.min(last.finishedAt, a.finishedAt) - a.startedAt;
    const span = Math.max(last.finishedAt, a.finishedAt) - last.startedAt;
    if (!a.finishedAt || !last.finishedAt || Boolean(last.auto) === Boolean(a.auto) ||
        overlap < span * 0.8 || last.discipline !== a.discipline ||
        (last.routeName && a.routeName && last.routeName !== a.routeName) ||
        (last.grade && a.grade && last.grade !== a.grade)) return false;
    const [manual, detected] = last.auto ? [a, last] : [last, a];
    manual.ascentM ??= detected.ascentM;
    if (!manual.hrCount && detected.hrCount) {
      for (const key of ['hrSum', 'hrCount', 'hrMax', 'avgHeartRate', 'maxHeartRate']) manual[key] = detected[key];
    }
    sorted[sorted.length - 1] = manual;
  }
  const indices = new Map();
  let end = result.startedAt;
  for (const a of sorted) {
    if (a.startedAt < end) return false; // Ambiguous overlapping climbs.
    const group = groups.get(a.startedAt);
    if (!indices.has(group)) indices.set(group, indices.size + 1);
    a.routeIndex = indices.get(group);
    end = a.finishedAt ?? Infinity;
    if (end < a.startedAt || end > (result.finishedAt ?? Infinity)) return false;
  }
  const current = sorted.length && sorted.at(-1).finishedAt == null ? sorted.pop() : null;
  if (current && current.startedAt !== result.current?.startedAt) return false;
  if (result.current && !current) return false;
  result.attempts = sorted;
  if (current) result.current = current;
  if (selectedGroup != null) result.selectedRoute.routeIndex = indices.get(selectedGroup) ?? null;
  return true;
}

// A control update can omit bulky sample arrays. Keep a complete stream
// independently of which device made the latest control change.
function preserveHistory(result, other, start, key, related = []) {
  const last = r => r.startedAt + (r[key]?.at(-1)?.[0] ?? -Infinity) * 1000;
  const source = last(other) > last(result) ||
    (last(other) === last(result) && other[key]?.length > result[key]?.length) ? other : result;
  if (!source[key]?.length) return;
  const offset = (source.startedAt - start) / 1000;
  result[key] = source[key];
  if (offset) for (const row of result[key]) row[0] += offset;
  for (const field of related) result[field] = source[field];
}

// Always pass the watch first, so simultaneous edits and sensor selection
// converge regardless of which device received the transfer first.
export function reconcileRecordings(watchJSON, phoneJSON, now) {
  const watch = JSON.parse(watchJSON), phone = JSON.parse(phoneJSON);
  if (watch.mode !== phone.mode || !watch.appleSource || !phone.appleSource) return '';
  const ids = r => r.appleIDs ?? [r.startedAt];
  const shared = ids(watch).some(id => ids(phone).includes(id));
  const end = r => r.finishedAt ?? Number(now);
  const start = Math.min(watch.startedAt, phone.startedAt);
  const overlap = Math.min(end(watch), end(phone)) - Math.max(watch.startedAt, phone.startedAt);
  if (!shared) {
    if (watch.appleSource === phone.appleSource || watch.imported || phone.imported ||
        watch.plan || phone.plan || watch.appleIDs || phone.appleIDs ||
        !['Boulder', 'Outdoor'].includes(watch.mode) || overlap <= 0) return '';
    const shorter = Math.min(end(watch) - watch.startedAt, end(phone) - phone.startedAt);
    if (overlap * 2 < shorter) return '';
    if (overlap < 60000 && Math.abs(watch.startedAt - phone.startedAt) > 30000) return '';
  }
  const finished = watch.finishedAt != null || phone.finishedAt != null;
  const change = r => finished ? (r.finishedAt ?? -1) : r.appleActionAt;
  const preferWatch = change(watch) === change(phone)
    ? ids(watch).length >= ids(phone).length : change(watch) > change(phone);
  const [result, other] = preferWatch ? [watch, phone] : [phone, watch];
  if (finished && other.finishedAt == null && other.appleActionAt > result.appleActionAt) return '';
  const allIDs = [...new Set([...ids(watch), ...ids(phone)])].sort((a, b) => a - b);
  // Capture health identity before mutating result/other. Do not key by appleSource:
  // both copies can share the same appleSource during a watch handoff.
  const enabled = [watch, phone].filter((r) => r.appleHealth === true);
  const preferred = enabled.find((r) => (r.appleHealthOwner ?? r.appleSource) === 'watch') ?? enabled[0];
  const owner = preferred?.appleHealthOwner ?? preferred?.appleSource;
  const selected = enabled.find((r) => r.appleIDs && (r.appleHealthOwner ?? r.appleSource) === owner) ?? preferred;
  const workoutID = selected?.appleWorkoutID ?? selected?.startedAt;
  if (allIDs.length > 1) result.appleIDs = allIDs;
  if (watch.appleSource !== phone.appleSource) {
    result.appleSource = watch.appleHealth || !phone.appleHealth ? watch.appleSource : phone.appleSource;
    result.appleHealth = Boolean(watch.appleHealth || phone.appleHealth);
  }
  if (selected) {
    result.appleHealth = true;
    result.appleHealthOwner = owner;
    result.appleWorkoutID = workoutID;
  }
  preserveHistory(result, other, start, 'trace',
    ['tracePhases', 'traceHrSources', 'traceSeenAt', 'traceInterval', 'descentCuts']);
  preserveHistory(result, other, start, 'sensorLog');
  result.startedAt = start;
  if (!combineAttempts(result, other, shared)) return '';
  const gaps = pauses(result.pauses ?? [], other.pauses ?? []);
  if (gaps.length) {
    const climbs = [...result.attempts, ...(result.current ? [result.current] : [])];
    for (const [from, to] of gaps) {
      if (from < start || to < from || to > (result.pausedAt ?? result.finishedAt ?? Infinity)) return '';
      for (const a of climbs) {
        const finish = a.finishedAt ?? Infinity;
        if (a.startedAt < to && finish > from && (a.startedAt > from || finish < to)) return '';
      }
    }
    result.pauses = gaps;
    result.pausedMs = gaps.reduce((n, [from, to]) => n + to - from, 0);
    for (const a of climbs) {
      a.pausedMs = gaps.reduce((n, [from, to]) => n + (from >= a.startedAt && to <= (a.finishedAt ?? Infinity) ? to - from : 0), 0);
      if (a.finishedAt != null) a.duration = a.finishedAt - a.startedAt - a.pausedMs;
    }
  }
  // The snapshots contain cumulative measurements. Adding them would count
  // the synchronized part of a workout twice.
  if (watch.hrCount || phone.hrCount) {
    const measured = watch.hrCount ? watch : phone;
    for (const key of ['hrSum', 'hrCount', 'hrMax', 'hrZones', 'hrCoverageMs', 'zone6Ms']) {
      if (measured[key] !== undefined) result[key] = measured[key];
    }
  }
  return JSON.stringify(result);
}
