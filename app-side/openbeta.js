import { tokenKey, autoKey, tickFor } from '../setting/openbeta.js';
import { readHistory } from '../common/companion.js';

const sending = new Set();

// Re-read the saved record so stale controls cannot post a different attempt.
export async function sendTicks(storage, submitTick, send, sessionId, manual) {
  const token = storage.getItem(tokenKey);
  if (!token) return;
  const since = Number(storage.getItem(autoKey));
  if (!manual && !(since > 0 && sessionId >= since)) return;
  const session = readHistory(storage).find(entry => entry.session.startedAt === sessionId)?.session;
  if (!session) return;
  let account;
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    account = JSON.parse(atob(payload));
  } catch { account = null; }
  const userId = account?.['https://tacos.openbeta.io/uuid'];
  if (!userId || !(account.exp * 1000 > Date.now())) {
    storage.removeItem(autoKey); storage.removeItem(tokenKey);
    return;
  }
  const request = async (url, options) => {
    if (url !== 'https://api.openbeta.io') throw Error('Unexpected tick destination');
    const response = await send({ ...options, url, headers: { ...options.headers, Authorization: 'Bearer ' + token } });
    const status = Number(response.status ?? response.statusCode);
    return { ok: status === 200, status, json: async () => typeof response.body === 'string' ? JSON.parse(response.body) : response.body };
  };
  for (const attempt of session.attempts) {
    if (storage.getItem(tokenKey) !== token || (!manual && Number(storage.getItem(autoKey)) !== since)) return;
    const tick = tickFor(session, attempt);
    if (!tick || sending.has(tick.key)) continue;
    if (manual ? attempt.startedAt !== manual.attempt || JSON.stringify(tick.input) !== JSON.stringify(manual.input) : !tick.single) continue;
    const previous = storage.getItem(tick.key);
    if (previous && !(previous === 'pending' && manual?.retry)) continue;
    storage.setItem(tick.key, 'pending');
    if (storage.getItem(tick.key) !== 'pending') return;
    sending.add(tick.key);
    try {
      await submitTick(userId, tick.input, request);
      storage.setItem(tick.key, 'posted');
    } catch {
      // Keep the pending marker. Retrying automatically may duplicate an accepted tick.
      return;
    } finally { sending.delete(tick.key); }
  }
}
