import { Decoder, Stream } from '@garmin/fitsdk';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { relay } from '../.tools/relay.js';
import { forward } from '../setting/connections.js';

const time = Date.UTC(2026, 10, 20);
const session = { mode: 'Outdoor', startedAt: time, finishedAt: time + 60000, phase: 'finished',
  attempts: [{ ascentM: 20, name: 'private' }], notes: 'private', gps: { pins: [{ name: 'private' }] }, trace: [[0, 130, 0, 45, 9], [5, 131, 4, 45.1, 9.1]] };
const program = { name: 'Easy', weeks: [{ days: Array(7).fill(null) }] };
async function setup(t) {
  const sent = [], traffic = [];
  let now = time;
  const { server, owner } = relay({ assets: {}, now: () => now, upload: async (...args) => { sent.push(args); return 'uploaded'; } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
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
  return { owner, storage, service, send, sent, traffic, call, create, connect, tick: ms => { now += ms; } };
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

test('watch position requires a member link, fresh GPS, bounded cadence and same recording', async t => {
  const { call, create, service, send, connect, tick, traffic } = await setup(t);
  const member = await create('member', { name: 'P1' });
  const viewer = await create('viewer');
  const frame = { startedAt: time, at: time, map: { fix: { lat: 45, lon: 9 }, fixAt: time, pins: ['private'] } };
  service.liveSnapshot = { frame };
  const notify = () => forward(service, 'member', frame, send, time);
  await notify();
  assert.equal(traffic.length, 0);
  await connect('member', viewer);
  await notify();
  assert.equal(traffic.length, 1);
  assert.equal(await call(viewer, 'position', { at: time, lat: 45, lon: 9 }), 403);
  await connect('member', member);
  frame.at += 6000;
  await notify();
  assert.equal(traffic.length, 2);
  frame.at = time;
  await notify();
  await notify();
  assert.equal(traffic.length, 3);
  assert.deepEqual(JSON.parse(traffic.at(-1).body), { lat: 45, lon: 9, at: time });
  const members = async () => (await call(viewer, 'state')).members;
  assert.equal((await members())[0].point.at, time);
  assert.equal(await call(member, 'position', { at: time, lat: 46, lon: 9 }), 400);
  frame.startedAt += 1;
  frame.at = frame.map.fixAt = time + 5000;
  await notify();
  assert.equal(traffic.length, 3);
  tick(30000);
  assert.equal((await members())[0].point, null);
  tick(3600000);
  assert.equal(await call(viewer, 'state'), 403);
});

test('coach updates are validated, read-only feed previews never activate a program', async t => {
  const { call, create, connect, storage } = await setup(t);
  const coach = await create('coach'), feed = await create('feed');
  assert.equal(await call(feed, 'plan', { program, comment: 'oops' }), 403);
  assert.equal(await call(coach, 'plan', { program: {}, comment: '' }), 400);
  await call(coach, 'plan', { program, comment: 'Start slowly' });
  await connect('feed', feed);
  assert.equal(JSON.parse(storage.get('crux.connection.preview')).comment, 'Start slowly');
  assert.equal(storage.has('crux.activeProgram'), false);
  assert.equal(storage.has('crux.programs'), false);
  assert.equal((await call(await create('viewer'), 'state')).plan, undefined);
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
