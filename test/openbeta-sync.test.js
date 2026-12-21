import test from 'node:test';
import assert from 'node:assert/strict';
import { submitTick } from '../.tools/phone-catalogue.js';
import { sendTicks } from '../app-side/openbeta.js';
import { autoKey, tokenKey, tickFor } from '../setting/openbeta.js';
import { saveClimb } from '../common/companion.js';
import { start, selectRoute, startAttempt, finishAttempt, finish } from '../Apple/core.js';

function fixture() {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const userId = 'f93f615d-286d-4763-abe0-bde3ec6f9aaf';
  const payload = { 'https://tacos.openbeta.io/uuid': userId, exp: Math.floor(Date.now() / 1000) + 600 };
  const token = 'test.' + Buffer.from(JSON.stringify(payload)).toString('base64url') + '.test';
  storage.setItem(tokenKey, token);
  const route = { name: 'Edge', point: { lat: 37, lon: -120 }, pitches: [{ discipline: 'boulder', system: 'V', grade: 'V3' }],
    catalogue: { openbeta: '6cc9b5d5-02d5-555a-948b-e2fffc9bd82c' } };
  let record = selectRoute(start('Boulder', 1000, false, false), JSON.stringify(route));
  record = finishAttempt(startAttempt(record, 2000, 'V3'), 3000, 'Flash');
  const session = JSON.parse(finish(record, 4000));
  saveClimb(storage, session);
  return { storage, session, token, userId, tick: tickFor(session, session.attempts[0]) };
}

test('Zepp auto-post is opt-in, scoped to future sessions and ignores duplicate deliveries', async () => {
  const { storage, token, userId, tick } = fixture();
  const calls = [];
  const sync = () => sendTicks(storage, submitTick, async options => {
    calls.push(options);
    return { statusCode: 200, body: { data: { addTick: { _id: 'ok' } } } };
  }, 1000);
  await sync();
  storage.setItem(autoKey, '1001');
  await sync();
  assert.equal(calls.length, 0);
  storage.setItem(autoKey, '999');
  await Promise.all([sync(), sync()]);
  await sync();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.openbeta.io');
  assert.equal(calls[0].headers.Authorization, 'Bearer ' + token);
  assert.equal(JSON.parse(calls[0].body).variables.input.userId, userId);
  assert.equal(storage.getItem(tick.key), 'posted');
});

test('Zepp requires explicit retry after uncertain delivery and rejects stale edits', async () => {
  const { storage, tick, session } = fixture();
  const manual = { attempt: 2000, input: tick.input };
  let calls = 0;
  const post = request => sendTicks(storage, submitTick, async () => {
    calls++;
    return calls === 1 ? { status: 200, body: { errors: [{}] } }
      : { status: 200, body: JSON.stringify({ data: { addTick: { _id: 'ok' } } }) };
  }, 1000, request);
  await post(manual);
  await post(manual);
  assert.equal(storage.getItem(tick.key), 'pending');
  assert.equal(calls, 1);
  await post({ ...manual, retry: true, input: { ...manual.input, name: 'Changed' } });
  assert.equal(calls, 1);
  await post({ ...manual, retry: true });
  assert.equal(storage.getItem(tick.key), 'posted');
  assert.equal(calls, 2);
  session.attempts[0].unreviewed = true;
  assert.equal(tickFor(session, session.attempts[0]), undefined);
});
