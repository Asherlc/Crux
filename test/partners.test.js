import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, stat, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uploadFit } from '../.tools/partners.js';

const bytes = new Uint8Array([1, 2, 3, 4]);
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'crux-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'refresh');
  await writeFile(file, 'old', { mode: 0o600 });
  return { STRAVA_CLIENT_ID: 'client', STRAVA_CLIENT_SECRET: 'secret', STRAVA_TOKEN_FILE: file };
}

test('Strava refresh is private before FIT upload, followed by one status check', async t => {
  const env = await setup(t);
  const requests = [];
  const send = async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal);
    requests.push(url);
    if (requests.length === 1) {
      assert.equal(options.body.get('refresh_token'), 'old');
      return Response.json({ access_token: 'access', refresh_token: 'renewed' });
    }
    assert.equal(options.headers.Authorization, 'Bearer access');
    if (requests.length === 2) {
      assert.equal((await stat(env.STRAVA_TOKEN_FILE)).mode & 0o777, 0o600);
      assert.equal(await readFile(env.STRAVA_TOKEN_FILE, 'utf8'), 'renewed');
      assert.equal(options.body.get('external_id'), 'crux-456');
      assert.equal(options.body.get('data_type'), 'fit');
      assert.deepEqual(new Uint8Array(await options.body.get('file').arrayBuffer()), bytes);
      return Response.json({ id_str: '12345678901234567890' });
    }
    return Response.json({ activity_id: 123 });
  };
  assert.equal(await uploadFit(bytes, 456, 'strava', env, send), 'uploaded');
  assert.deepEqual(requests, ['https://www.strava.com/oauth/token', 'https://www.strava.com/api/v3/uploads',
    'https://www.strava.com/api/v3/uploads/12345678901234567890']);
});

test('secrets never appear in errors and readable token files fail closed', async t => {
  const env = await setup(t);
  let sent = 0;
  const send = async () => { sent++; throw Error('sensitive response'); };
  await assert.rejects(uploadFit(bytes, 0, 'strava', env, send), /^Error: Failed during Strava authorization$/);
  await chmod(env.STRAVA_TOKEN_FILE, 0o644);
  await assert.rejects(uploadFit(bytes, 0, 'strava', env, send), /configuration/);
  assert.equal(sent, 1);
});

test('partner receives only authenticated FIT at the configured HTTPS endpoint', async () => {
  const env = { CRUX_FIT_URL: 'https://example.org/fit', CRUX_FIT_TOKEN: 'access' };
  let sent = 0;
  const send = async (url, options) => {
    sent++;
    assert.equal(url.href, env.CRUX_FIT_URL);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer access');
    assert.equal(options.body, bytes);
    assert.equal(options.headers['Content-Type'], 'application/octet-stream');
    return new Response(null, { status: sent === 1 ? 202 : 204 });
  };
  assert.equal(await uploadFit(bytes, 456, 'webhook', env, send), 'processing');
  assert.equal(await uploadFit(bytes, 456, 'webhook', env, send), 'uploaded');
  for (const bad of ['http://localhost', 'https://secret@example.org', 'https://host/#token', 'bad']) {
    await assert.rejects(uploadFit(bytes, 456, 'webhook', { ...env, CRUX_FIT_URL: bad }, send), /configuration/);
  }
  assert.equal(sent, 2);
});

test('FIT archive requires private directory, accepts exact retries and never overwrites a different file', async t => {
  const config = await setup(t);
  const dir = join(config.STRAVA_TOKEN_FILE, '..');
  const save = data => uploadFit(data, 456, 'archive', { CRUX_ARCHIVE_DIR: dir }, () => assert.fail('unexpected network'));
  assert.equal(await save(bytes), 'archived');
  assert.equal(await save(bytes), 'archived');
  await assert.rejects(save(new Uint8Array([0])), /archive/);
  const file = join(dir, 'Crux-456.fit');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(new Uint8Array(await readFile(file)), bytes);
  await chmod(dir, 0o755);
  await assert.rejects(save(bytes), /configuration/);
});
