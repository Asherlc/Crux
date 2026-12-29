import { randomBytes, createHash } from 'node:crypto';
import { lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises';

const issuer = 'https://dofek.fit/';
const resource = issuer + 'api/v1';
const random = () => randomBytes(32).toString('base64url');

// One Field room per athlete. The phone only gets a grant-specific upload key.
export async function dofek(env, send = fetch, now = Date.now) {
  const { DOFEK_CLIENT_ID: client_id, DOFEK_REDIRECT_URI: redirect_uri, DOFEK_TOKEN_FILE: file } = env;
  if (!client_id && !redirect_uri && !file) return null;
  const url = new URL(redirect_uri);
  if (!client_id || !file || url.protocol !== 'https:' || redirect_uri !== url.origin + '/oauth/dofek')
    throw Error('Check Dofek client, HTTPS callback and token file');
  if (typeof process === 'undefined' || typeof process.getuid !== 'function')
    throw Error('Dofek disabled: secure token storage requires a POSIX system with process.getuid() ownership checks');

  let grant, login, active, disconnecting = false, pending = null, durable = true, retryAt = 0, failures = 0;
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 || stat.size > 32768)
      throw Error('Unsafe Dofek token file');
    if (typeof stat.uid !== 'number' || stat.uid !== process.getuid())
      throw Error('Dofek disabled: secure token storage requires a POSIX token file with verifiable owner');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    if (saved?.pending === true) {
      if (saved.client_id !== client_id || saved.redirect_uri !== redirect_uri || !saved.refresh) throw Error('Dofek registration changed or invalid grant');
      pending = { client_id, redirect_uri, refresh: saved.refresh, pending: true };
    } else {
      if (saved.client_id !== client_id || saved.redirect_uri !== redirect_uri || !saved.access || !saved.refresh ||
          !saved.key || !Number.isSafeInteger(saved.since)) throw Error('Dofek registration changed or invalid grant');
      grant = saved;
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }

  const post = (path, options) => send(issuer + path, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), ...options
  });
  const form = (path, fields) => post(path, { body: new URLSearchParams({ client_id, ...fields }) });

  async function save(value) {
    const temp = file + '.' + random();
    try {
      await writeFile(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
      await rename(temp, file);
    } catch (error) {
      await unlink(temp).catch(() => {});
      throw error;
    }
  }

  async function clear() {
    grant = login = undefined;
    await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
    durable = true;
    pending = undefined;
  }

  async function holdForRevoke(token = pending?.refresh ?? grant?.refresh) {
    if (pending && durable) return pending.refresh;
    if (!token) return;
    pending = { client_id, redirect_uri, refresh: token, pending: true };
    grant = login = undefined;
    durable = false;
    try {
      await save(pending);
      durable = true;
    } catch {
      // Do not let a stale active grant survive restart if its replacement failed.
      await unlink(file).catch(() => {});
      console.warn('Dofek revocation token could not be saved. Retry disconnect before restarting the relay or revoke access in Dofek’s Connected apps.');
    }
    return token;
  }

  async function finishDisconnect(token) {
    if (token) {
      const result = await form('revoke', { token, token_type_hint: 'refresh_token' });
      if (!result.ok) throw Error();
    }
    await clear();
  }

  async function replace(fields, previous) {
    const response = await form('token', { ...fields, resource });
    if (response.status === 429 || response.status >= 500 || response.status === 408) return backoff(response);
    if (!response.ok) {
      if (previous) {
        const body = await response.json().catch(() => null);
        if (body?.error === 'invalid_grant') await clear();
        else await holdForRevoke();
        return 403;
      }
      return 401;
    }
    const { access_token, refresh_token, expires_in } = await response.json();
    if (!access_token || !refresh_token || !Number.isSafeInteger(expires_in) || expires_in <= 0) throw Error();
    const next = { client_id, redirect_uri, key: previous?.key ?? random(), since: previous?.since ?? now(),
      access: access_token, refresh: refresh_token, expires: now() + expires_in * 1000 };
    try {
      await save(next);
      grant = next;
      pending = undefined;
    } catch (error) {
      await holdForRevoke(refresh_token);
      if (!disconnecting) {
        try { await finishDisconnect(refresh_token); }
        catch {}
      }
      return 403;
    }
    return 200;
  }

  function backoff(response) {
    const value = response?.headers.get('Retry-After');
    const wait = value && (/^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now());
    retryAt = now() + Math.max(wait || 0, 1000 * 2 ** Math.min(++failures, 9));
    return 429;
  }

  async function upload({ startedAt, finishedAt, mode, utcOffsetMinutes: offset }) {
    if (!Number.isSafeInteger(startedAt) || startedAt < grant.since || !Number.isSafeInteger(finishedAt) ||
        finishedAt <= startedAt || !['Indoor', 'Outdoor', 'Boulder'].includes(mode) ||
        !Number.isInteger(offset) || offset < -720 || offset > 840) return 422;
    const local = new Date(startedAt + offset * 60000);
    if (!Number.isFinite(local.getTime())) return 422;
    const pad = n => String(n).padStart(2, '0');
    const zone = (offset < 0 ? '-' : '+') + pad(Math.floor(Math.abs(offset) / 60)) + ':' + pad(Math.abs(offset) % 60);
    const body = JSON.stringify({
      external_id: 'crux-' + startedAt, name: mode === 'Boulder' ? 'Bouldering' : 'Climbing', sport: 'climbing',
      started_at: local.toISOString().slice(0, -1) + zone,
      duration_seconds: Math.max(1, Math.floor((finishedAt - startedAt) / 1000))
    });
    let renew = grant.expires <= now() + 30000;
    while (true) {
      if (renew) {
        const status = await replace({ grant_type: 'refresh_token', refresh_token: grant.refresh }, grant);
        if (status !== 200) return status;
      }
      if (disconnecting) return 403;
      const result = await post('api/v1/activities', {
        headers: { Authorization: 'Bearer ' + grant.access, 'Content-Type': 'application/json' }, body
      });
      if (disconnecting) return 403;
      if (result.status === 401 && !renew) { renew = true; continue; }
      if (result.status === 401 || result.status === 403) {
        await holdForRevoke();
        return 403;
      }
      if (result.status === 429 || result.status >= 500 || result.status === 408) return backoff(result);
      failures = 0;
      return result.status;
    }
  }

  return {
    status: () => pending ? { connected: false, pending: true, durable }
      : grant ? { connected: true, link: url.origin + '/#' + grant.key }
      : login && login.expires > now() ? { connected: false, authorizing: true }
      : { connected: false },
    begin(res) {
      if (grant || pending || active || disconnecting || now() < retryAt || (login && login.expires > now())) throw Error();
      const state = random(), verifier = random(), cookie = random();
      login = { state, verifier, cookie, expires: now() + 600000 };
      res.setHeader('Set-Cookie', '__Host-crux=' + cookie + '; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax');
      const params = new URLSearchParams({
        client_id, redirect_uri, response_type: 'code', scope: 'activity:write offline_access', prompt: 'consent',
        resource, state, code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url')
      });
      return { url: issuer + 'authorize?' + params };
    },
    async callback(req) {
      const params = new URL(req.url, url.origin).searchParams;
      const single = name => params.getAll(name).length === 1 && params.get(name);
      if (active || disconnecting || pending || !login || login.expires <= now() || single('state') !== login.state ||
          !req.headers.cookie?.split(/;\s*/).includes('__Host-crux=' + login.cookie)) return false;
      const code_verifier = login.verifier;
      login = undefined;
      if (params.has('error') || !single('code') || single('iss') !== issuer) return false;
      active = replace({ grant_type: 'authorization_code', code: single('code'), redirect_uri, code_verifier });
      try { return await active === 200 && !disconnecting; }
      finally { active = undefined; }
    },
    async disconnect() {
      if (disconnecting) throw Error();
      disconnecting = true;
      try {
        // Block new requests immediately. Revoke the latest pair even during rotation.
        if (active) await active.catch(() => {});
        await finishDisconnect(await holdForRevoke());
        return { connected: false };
      } finally { disconnecting = false; }
    },
    async submit(key, summary) {
      if (disconnecting || pending || !grant || key !== grant.key) return 403;
      if (!summary || typeof summary !== 'object' || Array.isArray(summary)) return 422;
      if (active || now() < retryAt) return 429;
      active = upload(summary);
      try { return await active; }
      catch { return backoff(); }
      finally { active = undefined; }
    },
    retryAfter: () => String(Math.max(1, Math.ceil((retryAt - now()) / 1000)))
  };
}
