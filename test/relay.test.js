import { Decoder, Stream } from '@garmin/fitsdk';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { relay } from '../.tools/relay.js';
import { forward } from '../setting/connections.js';
import { encodeUploadSession } from '../common/fit.js';

const time = Date.UTC(2026, 10, 20);
const session = { mode: 'Outdoor', startedAt: time, finishedAt: time + 60000, phase: 'finished',
  attempts: [{ ascentM: 20, name: 'private' }], notes: 'private', gps: { pins: [{ name: 'private' }] }, trace: [[0, 130, 0, 45, 9], [5, 131, 4, 45.1, 9.1]] };
async function setup(t, { stravaToken, upload } = {}) {
  const sent = [], traffic = [];
  let now = time;
  const { server, owner } = relay({ assets: {}, now: () => now, stravaToken,
    upload: upload || (async (...args) => { sent.push(args); return 'uploaded'; }) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const postFit = async (bytes, token = stravaToken, type = 'application/octet-stream') => {
    const res = await fetch(origin + '/api/strava', { method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': type }, body: bytes });
    return res.ok ? { code: res.status, ...await res.json() } : { code: res.status };
  };
  const call = async (token, action, data = {}) => {
    const res = await fetch(origin + '/api/' + action, { method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    return res.ok ? res.json() : res.status;
  };
  const create = async (type, extra) => (await call(owner, 'create', { type, hours: 1, ...extra })).id;
  const storage = new Map();
  const service = { settings: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) } };
  const send = async ({ url, body, headers, method }) => {
    traffic.push({ url, body });
    const res = await fetch(url.replace('https://host.test', origin), { method, body, headers });
    return { statusCode: res.status, body: await res.text() };
  };
  async function connect(role, id) {
    storage.set('crux.connection.' + role, JSON.stringify({ url: 'https://host.test/#' + id, since: time }));
    await forward(service, role, null, send, now);
  }
  return { owner, storage, service, send, sent, traffic, call, create, connect, origin, postFit,
    tick: ms => { now += ms; } };
}

test('guest summary allowlist, opt-in trace, revocation and role boundaries', async t => {
  const { call, create, owner } = await setup(t);
  const id = await create('activity', { session });
  const result = await call(id, 'state');
  assert.deepEqual(result.summary, { mode: 'Outdoor', elapsed: 60000, climbs: 1 });
  assert.equal(result.members, undefined);
  assert.equal(await call('invalid', 'state'), 403);
  for (const action of ['create', 'plan', 'position', 'upload', 'revoke']) assert.equal(await call(id, action), 403);
  const shared = await create('activity', { session, track: true });
  assert.deepEqual((await call(shared, 'state')).summary.track, [{ lat: 45, lon: 9 }, { lat: 45.1, lon: 9.1 }]);
  assert.equal((await call(owner, 'revoke')).closed, true);
  assert.equal(await call(shared, 'state'), 403);
});

test('legacy member links no longer send watch positions', async t => {
  const { service, send, traffic } = await setup(t);
  service.settings.setItem('crux.connection.member', JSON.stringify({ url: 'https://test.local/#' + 'p'.repeat(43), since: 0, until: time + 100000 }));
  const frame = { startedAt: time, at: time, map: { fix: { lat: 45, lon: 9 }, fixAt: time, pins: ['private'] } };
  service.liveSnapshot = { frame };
  const notify = () => forward(service, 'member', frame, send, time);
  await notify();
  assert.equal(traffic.length, 0);
});

test('Field Room rejects coach/feed roles and workout plan sharing while preserving room state', async t => {
  const { call, create, owner } = await setup(t);
  assert.equal(await call(owner, 'create', { type: 'coach', hours: 1 }), 400);
  assert.equal(await call(owner, 'create', { type: 'feed', hours: 1 }), 400);
  assert.equal(await call(owner, 'plan', { program: {}, comment: '' }), 403);
  const viewer = await create('viewer');
  assert.equal((await call(viewer, 'state')).plan, undefined);
});

test('partner opt-in excludes earlier activities and private notes, encodes and deduplicates FIT', async t => {
  const { connect, create, service, sent, traffic, send, storage } = await setup(t);
  const save = value => forward(service, 'save', value, send, time);
  await save(session);
  assert.equal(traffic.length, 0);
  await connect('strava', await create('strava'));
  await save({ ...session, startedAt: time - 1 });
  await save({ ...session, imported: true });
  assert.equal(traffic.length, 1);
  await save(session);
  await save(session);
  assert.equal(sent.length, 1);
  assert.equal(new TextDecoder().decode(sent[0][0].slice(8,12)), '.FIT');
  assert.equal(sent[0][2], 'strava');
  assert.doesNotMatch(traffic.at(-1).body, /private/);
  assert.match(storage.get('crux.connection.strava.status'), /uploaded/);
});

test('FIT partner receives native attempt details without the private climb annotations', async t => {
  const { connect, create, service, sent, traffic, send } = await setup(t);
  await connect('webhook', await create('webhook'));
  const attempt = { startedAt: time, finishedAt: time + 30000, system: 'V', grade: 'V5',
    send: false, falls: 1, beta: 'private beta', routeName: 'private route' };
  await forward(service, 'save', { ...session, attempts: [attempt] }, send, time);
  assert.doesNotMatch(traffic.at(-1).body, /private/);
  const { messages, errors } = new Decoder(Stream.fromByteArray(sent[0][0])).read();
  assert.deepEqual(errors, []);
  const [split] = messages.splitMesgs;
  assert.equal(split.climbGradeVermin, 'v5');
  assert.equal(split.climbSend, 0);
  assert.equal(split.numFalls, 1);
});

test('strava accepts real encoded FIT via /api/strava', async t => {
  const { origin, postFit } = await setup(t, { stravaToken: 'a'.repeat(64) });
  const bytes = encodeUploadSession(session);
  const result = await postFit(bytes);
  assert.strictEqual(result.code, 200);
  assert.strictEqual(result.status, 'uploaded');
});

test('strava returns 202 while processing', async t => {
  const { origin, postFit } = await setup(t, { stravaToken: 'a'.repeat(64), upload: async () => 'processing' });
  const bytes = encodeUploadSession(session);
  const result = await postFit(bytes);
  assert.strictEqual(result.code, 202);
  assert.strictEqual(result.status, 'processing');
});

test('strava invalid payload returns 400', async t => {
  const { origin, postFit } = await setup(t, { stravaToken: 'a'.repeat(64) });
  const uint8 = new Uint8Array([1, 2, 3]);
  assert.strictEqual((await postFit(uint8.buffer)).code, 400);
  const strBytes = new TextEncoder().encode('not a fit file');
  assert.strictEqual((await postFit(strBytes.buffer)).code, 400);
});

test('strava requires correct bearer token', async t => {
  const { origin, postFit } = await setup(t, { stravaToken: 'a'.repeat(64) });
  const bytes = encodeUploadSession(session);
  assert.strictEqual((await postFit(bytes, 'wrong-token')).code, 403);
  assert.strictEqual((await postFit(bytes, 'b'.repeat(64))).code, 403);
});

test('strava fails closed when env token missing', async t => {
  const { origin, postFit } = await setup(t, { stravaToken: '' });
  assert.strictEqual((await postFit(new Uint8Array([1]).buffer)).code, 403);
});

test('strava rejects wrong content-type', async t => {
  const { origin, postFit } = await setup(t, { stravaToken: 'a'.repeat(64) });
  assert.strictEqual((await postFit(new Uint8Array([1]).buffer, 'a'.repeat(64), 'application/json')).code, 400);
});

test('strava dedupe same session by second-floored startedAt (room plus direct)', async t => {
  const { connect, create, service, send, sent, origin, postFit } = await setup(t, { stravaToken: 'a'.repeat(64) });
  await connect('strava', await create('strava'));
  await forward(service, 'save', session, send, time);
  assert.equal(sent.length, 1); // room upload recorded
  const direct = await postFit(encodeUploadSession(session)); // same startedAt, direct route
  assert.strictEqual(direct.code, 200);
  const subsecond = new Date(time + 999).getTime(); // subsecond offset floors to same second
  const offset = await postFit(encodeUploadSession({ ...session, startedAt: subsecond, finishedAt: subsecond + 60000 }));
  assert.strictEqual(offset.code, 200);
  assert.equal(sent.length, 1); // still only one delivery for the same second
});

test('strava retries after 502 then succeeds', async t => {
  let attempts = 0;
  const { origin, postFit } = await setup(t, { stravaToken: 'a'.repeat(64),
    upload: async () => { attempts += 1; if (attempts === 1) throw Object.assign(Error('up'), { status: 502 }); return 'uploaded'; } });
  const bytes = encodeUploadSession(session);
  const first = await postFit(bytes);
  assert.strictEqual(first.code, 502);
  const second = await postFit(bytes);
  assert.strictEqual(second.code, 200);
  assert.equal(attempts, 2);
});
