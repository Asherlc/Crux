import { readHistory, readDeleted } from '../common/companion.js';
import { fitUploadHost } from './fit-upload.js';

const key = 'crux.dofek';
const status = key + '.status';
const queue = key + '.queue';
const retry = key + '.retry';
const link = /^https:\/\/([^/]+)\/#([a-zA-Z0-9_-]{43})$/;
let draft;

export function dofekView(storage) {
  const text = label => Text({}, [label]);
  const button = (label, onClick) => Button({ label, color: 'primary', onClick });
  const raw = storage.getItem(key);
  const current = () => storage.getItem(key) === raw;
  const children = [text('Send new climbing and bouldering summaries through your private Field room. No GPS or notes.')];
  if (raw) {
    children.push(text('Enabled · ' + JSON.parse(raw).host),
      text('Disconnect clears local retries. Revoke access in the Field room or Dofek.'),
      button('Retry pending uploads', () => { if (current()) storage.setItem(retry, String(Date.now())); }),
      button('Disconnect Dofek', () => {
        if (!current()) return;
        storage.removeItem(key);
        storage.removeItem(queue);
        storage.removeItem(status);
      }));
  } else {
    if (draft?.storage !== storage) draft = { storage, url: '' };
    const input = draft;
    children.push(text('Choose Connect to Dofek in the Field room owner page. Paste its private Zepp upload link here.'),
      TextInput({ label: 'Dofek upload link', value: input.url, onChange: value => { input.url = String(value).trim(); } }),
      button('Enable Dofek uploads', () => {
        if (!current() || draft !== input) return;
        const match = link.exec(input.url);
        if (!match || fitUploadHost('https://' + match[1]) !== match[1]) {
          storage.setItem(status, 'Enter a trusted HTTPS upload link.');
          return;
        }
        storage.removeItem(queue);
        storage.setItem(key, JSON.stringify({ host: match[1], token: match[2], since: Date.now() }));
        draft = null;
        storage.setItem(status, 'Ready for new workouts. Access is checked on upload.');
      }));
  }
  if (storage.getItem(status)) children.push(text(storage.getItem(status)));
  return View({}, children);
}

const running = new WeakMap();
export async function syncDofek(storage, send, manual = false) {
  let raw;
  try {
    raw = storage.getItem(key);
    if (!raw || running.get(storage) === raw) return;
    const { host, token, since } = JSON.parse(raw);
    if (!Number.isSafeInteger(since) || fitUploadHost('https://' + host) !== host || !/^[\w-]{43}$/.test(token)) return;
    running.set(storage, raw);
    try {
      const saved = JSON.parse(storage.getItem(queue) || '{}');
      const records = saved.records || {};
      const current = () => storage.getItem(key) === raw;
      const persist = () => storage.setItem(queue, JSON.stringify({ ...saved, records }));
      while (current()) {
        const sessions = readHistory(storage).map(entry => entry.session)
          .filter(s => s.phase === 'finished' && !s.imported && s.startedAt >= since &&
            ['Indoor', 'Outdoor', 'Boulder'].includes(s.mode));
        const retained = new Set([...sessions, ...readDeleted(storage).map(entry => entry.session)].map(s => String(s.startedAt)));
        for (const id of Object.keys(records)) if (!retained.has(id)) delete records[id];
        for (const { startedAt, finishedAt, mode, utcOffsetMinutes } of sessions) {
          if (Object.hasOwn(records, startedAt)) continue;
          if (!Number.isInteger(utcOffsetMinutes)) continue; // skip until corrected; warning derived below
          records[startedAt] = { startedAt, finishedAt, mode, utcOffsetMinutes };
        }
        const missingOffset = sessions.some(s => !Number.isInteger(s.utcOffsetMinutes));
        const missingWarning = 'Skipped workout missing its original time offset.';
        if (saved.warningId != null && !retained.has(String(saved.warningId))) {
          if (storage.getItem(status) === saved.warning) storage.removeItem(status);
          saved.warning = saved.warningId = undefined;
        }
        persist();
        const next = sessions.find(s => records[s.startedAt]);
        if (!next) {
          if (saved.warning || missingOffset) storage.setItem(status, saved.warning || missingWarning);
          else if (storage.getItem(status) === missingWarning) storage.removeItem(status);
          return;
        }
        if (saved.retryAt > Date.now() && !(manual && saved.networkFailure)) return;
        const id = next.startedAt;
        let response;
        try {
          response = await send({ url: 'https://' + host + '/api/dofek', method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify(records[id]) });
        } catch { /* Network failure stays pending. */ }
        if (!current()) return;
        const code = Number(response?.status ?? response?.statusCode);
        saved.networkFailure = !Number.isFinite(code) || code === 0;
        if (code === 401 || code === 403) {
          storage.removeItem(key);
          storage.removeItem(queue);
          storage.setItem(status, 'Access denied. Reconnect in the Field room and paste a new link.');
          return;
        }
        if (code >= 200 && code < 300 || code === 409 || code === 422) {
          records[id] = null;
          saved.failures = saved.retryAt = 0;
          if (code >= 400) {
            saved.warning = 'Dofek rejected a workout (HTTP ' + code + ').';
            saved.warningId = id;
          } else saved.warning = saved.warningId = undefined;
          persist();
          storage.setItem(status, saved.warning || 'Uploaded to Dofek.');
          continue;
        }
        saved.failures = Math.min((saved.failures || 0) + 1, 9);
        const delay = Math.max(2 ** saved.failures, Number(response?.headers?.['retry-after'] || response?.headers?.['Retry-After']) || 0);
        saved.retryAt = Date.now() + delay * 1000;
        persist();
        storage.setItem(status, 'Upload pending. Retry in ' + delay + ' seconds or on next sync.');
        return;
      }
    } finally { if (running.get(storage) === raw) running.delete(storage); }
  } catch { /* Never affect the saved workout or watch acknowledgement. */ }
}
