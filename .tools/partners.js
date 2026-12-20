import { join } from 'node:path';
import { lstat, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const uploads = 'https://www.strava.com/api/v3/uploads';

export async function uploadFit(bytes, startedAt, partner, env = process.env, send = fetch) {
  async function request(url, options) {
    const response = await send(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error();
    return response;
  }
  let stage = 'configuration';
  try {
    if (partner === 'archive') {
      const folder = env.CRUX_ARCHIVE_DIR;
      const stat = await lstat(folder);
      if (!Number.isSafeInteger(startedAt) || !stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw Error();
      stage = 'local FIT archive';
      const path = join(folder, 'Crux-' + startedAt + '.fit');
      try { await writeFile(path, bytes, { flag: 'wx', mode: 0o600 }); }
      catch (error) {
        if (error.code !== 'EEXIST' || !(await lstat(path)).isFile() || !(await readFile(path)).equals(bytes)) throw error;
      }
      return 'archived';
    }
    if (partner === 'webhook') {
      const url = new URL(env.CRUX_FIT_URL);
      if (url.protocol !== 'https:' || url.username || url.password || url.hash || !env.CRUX_FIT_TOKEN) throw Error();
      stage = 'partner upload';
      const response = await request(url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream',
        Authorization: 'Bearer ' + env.CRUX_FIT_TOKEN }, body: bytes });
      return response.status === 202 ? 'processing' : 'uploaded';
    }
    if (partner !== 'strava' || !env.STRAVA_CLIENT_ID || !env.STRAVA_CLIENT_SECRET) throw Error();
    const path = env.STRAVA_TOKEN_FILE;
    const stat = await lstat(path);
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600 || stat.size > 4096) throw Error();
    const previous = (await readFile(path, 'utf8')).trim();
    if (!previous) throw Error();
    stage = 'Strava authorization';
    const token = await (await request('https://www.strava.com/oauth/token', { method: 'POST',
      body: new URLSearchParams({ client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET,
        grant_type: 'refresh_token', refresh_token: previous }) })).json();
    if (!token.access_token || !token.refresh_token) throw Error();
    if (token.refresh_token !== previous) {
      stage = 'token rotation';
      const temp = path + '.' + randomUUID();
      await writeFile(temp, token.refresh_token, { flag: 'wx', mode: 0o600 });
      try { await rename(temp, path); }
      catch (error) { await unlink(temp); throw error; }
    }
    stage = 'Strava upload';
    const headers = { Authorization: 'Bearer ' + token.access_token };
    const form = new FormData();
    form.append('data_type', 'fit');
    form.append('external_id', 'crux-' + startedAt);
    form.append('file', new Blob([bytes], { type: 'application/fit' }), 'crux-' + startedAt + '.fit');
    const upload = await (await request(uploads, { method: 'POST', headers, body: form })).json();
    if (upload.error) throw Error();
    if (upload.activity_id) return 'uploaded';
    const id = upload.id_str || upload.id;
    if (!/^\d+$/.test(String(id))) throw Error();
    await delay(1000);
    let result;
    try { result = await (await request(uploads + '/' + id, { headers })).json(); }
    catch { return 'processing'; }
    if (result.error) throw Error();
    return result.activity_id ? 'uploaded' : 'processing';
  } catch { throw Error('Failed during ' + stage); }
}
