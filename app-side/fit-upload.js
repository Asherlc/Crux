import { encodeUploadSession } from '../common/fit.js';
import { fitInput } from '../setting/connections.js';
import { readHistory, readDeleted, historyKey } from '../common/companion.js';
import { fitConfigKey, fitQueueKey, fitStatusKey, readFitConfig } from '../setting/fit-upload.js';

const running = new WeakMap();
const eligible = (session, config) => session?.phase === 'finished' && !session.imported &&
  Number.isSafeInteger(session.startedAt) && session.startedAt >= config.since;

function retainedSessions(storage, config) {
  const sessions = new Map(readHistory(storage).map(entry => entry.session)
    .filter(session => eligible(session, config)).map(session => [session.startedAt, session]));
  // Trash is restorable. Keep receipts, but never send trashed recordings.
  const retainedIds = new Set(sessions.keys());
  for (const { session } of readDeleted(storage)) {
    if (eligible(session, config)) retainedIds.add(session.startedAt);
  }
  return { sessions, retainedIds };
}

function readQueue(storage, { sessions, retainedIds }) {
  const queue = JSON.parse(storage.getItem(fitQueueKey) || '{}');
  const ids = values => Array.isArray(values) ? values : [];
  const synced = new Set(ids(queue.synced).filter(id => retainedIds.has(id)));
  // History can commit before the queue write. Preserve existing retry order.
  const pending = new Set([...ids(queue.pending), ...sessions.keys()]);
  return { synced: [...synced], pending: [...pending].filter(id => sessions.has(id) && !synced.has(id)) };
}

function writeQueue(storage, queue) {
  const raw = JSON.stringify(queue);
  if (storage.getItem(fitQueueKey) !== raw) storage.setItem(fitQueueKey, raw);
  if (storage.getItem(fitQueueKey) !== raw) throw Error('FIT queue write failed');
}

async function drain(storage, send, config, active, retained) {
  const { raw } = active;
  const current = () => storage.getItem(fitConfigKey) === raw;
  // A new save, deletion or edit can arrive while a POST is outstanding.
  // Reuse the decoded logbook until its source actually changes.
  function currentQueue() {
    const history = storage.getItem(historyKey);
    if (active.history !== history) {
      retained = retainedSessions(storage, config);
      active.history = history;
    }
    return readQueue(storage, retained);
  }
  const attempted = new Set();
  try {
    while (current()) {
      const queue = currentQueue();
      writeQueue(storage, queue);
      const id = queue.pending.find(value => !attempted.has(value));
      if (id === undefined) return;
      attempted.add(id);
      let success = false, message, status;
      try {
        const input = fitInput(retained.sessions.get(id));
        const bytes = encodeUploadSession(input);
        const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        if (!current()) return;
        const response = await send({ url: config.url, method: 'POST', headers: {
          'Content-Type': 'application/octet-stream', Authorization: 'Bearer ' + config.token }, body });
        status = Number(response?.status ?? response?.statusCode);
        success = Number.isInteger(status) && status >= 200 && status < 300;
        if (status === 202) message = 'FIT accepted for processing.';
        else if (success) message = 'FIT uploaded.';
        else if (status === 401 || status === 403) message = `FIT access denied (HTTP ${status}). Check your token before retrying.`;
        else if (status === 429) message = 'Too many uploads (HTTP 429). Retry later.';
        else if (Number.isInteger(status) && status >= 100 && status <= 599) message = `FIT upload failed (HTTP ${status}). Retry pending uploads.`;
        else message = 'FIT upload failed. Retry pending uploads.';
      } catch { message = 'FIT upload failed. Retry pending uploads.'; }
      if (!current()) return;
      const latest = currentQueue();
      if (success && retained.retainedIds.has(id) && !latest.synced.includes(id)) {
        latest.pending = latest.pending.filter(value => value !== id);
        latest.synced.push(id);
        writeQueue(storage, latest);
      }
      storage.setItem(fitStatusKey, message + (latest.pending.length ? ` ${latest.pending.length} pending.` : ''));
      if ([401, 403, 429].includes(status)) return;
    }
  } finally {
    if (running.get(storage) === active) running.delete(storage);
  }
}

export async function uploadSavedFit(service, send) {
  let storage, raw;
  try {
    storage = service.settings;
    raw = storage.getItem(fitConfigKey);
    const config = readFitConfig(raw);
    if (!config) return;
    const retained = retainedSessions(storage, config);
    const queue = readQueue(storage, retained);
    if (storage.getItem(fitConfigKey) !== raw) return;
    writeQueue(storage, queue);
    const active = running.get(storage);
    if (active?.raw === raw) return await active.job;
    const next = { raw, history: storage.getItem(historyKey) };
    next.job = Promise.resolve().then(() => drain(storage, send, config, next, retained));
    running.set(storage, next);
    await next.job;
  } catch {
    try {
      if (raw && storage.getItem(fitConfigKey) === raw) storage.setItem(fitStatusKey, 'FIT upload failed. Retry pending uploads.');
    } catch { /* Uploads must never affect watch acknowledgements. */ }
  }
}
