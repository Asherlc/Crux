import test from 'node:test';
import assert from 'node:assert/strict';
import { Decoder, Stream } from '@garmin/fitsdk';
import { uploadSavedFit } from '../app-side/fit-upload.js';
import { fitUploadView, fitConfigKey, fitQueueKey, fitStatusKey, fitUploadHost } from '../setting/fit-upload.js';
import { historyKey, saveClimb, deleteActivity, restoreActivity, eraseActivity } from '../common/companion.js';

const start = Date.UTC(2026, 11, 18, 12);
const url = 'https://upload.example.com:8443/activity?mode=fit';
const token = 'private-token';
const privateText = 'secret-label-memo-pin';
const session = (startedAt = start) => ({ startedAt, finishedAt: startedAt + 60000, phase: 'finished', mode: 'Outdoor',
  pausedMs: 0, attempts: [{ startedAt, finishedAt: startedAt + 30000, system: 'YDS', grade: '5.10a', falls: 2, send: false,
    ascentM: 12, routeName: privateText, discipline: 'lead' }], trace: [[0, 120, 100, 45, -120], [60, 140, 130, 46, -121]],
  name: privateText, notes: privateText, memo: privateText, gps: { pins: [{ lat: 40, lon: -110, name: privateText }] } });
function fixture(gps = false, enable = true) {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  if (enable) storage.setItem(fitConfigKey, JSON.stringify({ url, token, gps, since: start }));
  const requests = [];
  const send = async request => { requests.push(request); return { status: 200 }; };
  return { storage, service: { settings: storage }, requests, send, queue: () => JSON.parse(storage.getItem(fitQueueKey) || '{}') };
}
function decode(request) {
  assert.equal(request.url, url);
  assert.equal(request.method, 'POST');
  assert.deepEqual(request.headers, { Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream' });
  assert.ok(request.body instanceof ArrayBuffer);
  const bytes = new Uint8Array(request.body);
  const decoder = new Decoder(Stream.fromByteArray(bytes));
  assert.equal(decoder.checkIntegrity(), true);
  const result = decoder.read();
  assert.deepEqual(result.errors, []);
  assert.ok(!Buffer.from(bytes).includes(privateText));
  return result.messages;
}

test('only newly saved finished native sessions with explicit opt-in are sent', async () => {
  const f = fixture(false, false);
  const s = session();
  saveClimb(f.storage, s);
  await uploadSavedFit(f.service, f.send, s);
  assert.equal(f.requests.length, 0);
  f.storage.setItem(fitConfigKey, JSON.stringify({ url, token, since: start + 1 }));
  await uploadSavedFit(f.service, f.send, s);
  await uploadSavedFit(f.service, f.send, { ...session(start + 100), phase: 'climb' });
  await uploadSavedFit(f.service, f.send, { ...session(start + 100), imported: true });
  await uploadSavedFit(f.service, f.send);
  assert.equal(f.requests.length, 0);
  const next = session(start + 1000);
  saveClimb(f.storage, next);
  await uploadSavedFit(f.service, f.send, next);
  assert.equal(f.requests.length, 1);
});

test('raw FIT retains HR, grade, falls and outcome, with location omitted even for old GPS opt-ins', async () => {
  for (const gps of [false, true]) {
    const f = fixture(gps);
    const s = session();
    saveClimb(f.storage, s);
    await uploadSavedFit(f.service, f.send, s);
    assert.equal(f.requests.length, 1);
    const m = decode(f.requests[0]);
    assert.equal(m.recordMesgs[0].heartRate, 120);
    assert.equal(m.recordMesgs[0].positionLat, undefined);
    assert.equal(m.recordMesgs[0].positionLong, undefined);
    assert.equal(m.splitMesgs[0].climbGradeYds, '510a');
    assert.equal(m.splitMesgs[0].numFalls, 2);
    assert.equal(m.splitMesgs[0].climbSend, 0);
    assert.equal(m.splitMesgs[0].status, 'climbAttempted');
    assert.equal(m.sessionMesgs[0].subSport, 'generic');
    const desc = m.fieldDescriptionMesgs.find(d => d.fieldName === 'crux_discipline');
    assert.equal(m.splitMesgs[0].developerFields[desc.key], 'lead');
    assert.deepEqual(f.queue(), { synced: [start], pending: [] });
    assert.equal(s.trace[0][3], 45);
  }
});

test('failures retain only pending IDs and retry from history; processing and duplicate acknowledgements deduplicate', async () => {
  const f = fixture();
  const s = session();
  saveClimb(f.storage, s);
  await uploadSavedFit(f.service, async () => { throw Error(url + token); }, s);
  assert.deepEqual(f.queue(), { synced: [], pending: [start] });
  assert.ok(!f.storage.getItem(fitStatusKey).includes(token));
  await uploadSavedFit(f.service, async () => ({ statusCode: 401, body: token }));
  assert.match(f.storage.getItem(fitStatusKey), /401/);
  assert.ok(!f.storage.getItem(fitStatusKey).includes(token));
  let release;
  const send = request => { f.requests.push(request); return new Promise(resolve => { release = resolve; }); };
  const first = uploadSavedFit(f.service, send);
  const second = uploadSavedFit(f.service, send, s);
  await Promise.resolve();
  assert.equal(f.requests.length, 1);
  release({ statusCode: 202 });
  await Promise.all([first, second]);
  assert.match(f.storage.getItem(fitStatusKey), /accepted for processing/);
  await uploadSavedFit(f.service, f.send, s);
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.queue(), { synced: [start], pending: [] });
});

function render(storage) {
  globalThis.Text = (props, children) => ({ ...props, children });
  globalThis.View = (props, children) => ({ ...props, children });
  globalThis.Button = props => props;
  globalThis.TextInput = props => props;
  return fitUploadView(storage).children;
}
const action = (children, label) => children.find(child => child.label === label);

test('settings validates endpoint and token, never echoes a saved token, retries and disconnects in flight', async () => {
  for (const unsafe of ['http://example.com', 'https://user:pass@example.com/a', 'https://example.com/#token',
    'https://example.com\\@evil.com', 'https://example.com:65536/a', 'https://example.com/a b', 'https://example.com/%xy']) {
    assert.equal(fitUploadHost(unsafe), null);
  }
  assert.equal(fitUploadHost(url), 'upload.example.com:8443');
  const f = fixture(false, false);
  let view = render(f.storage);
  action(view, 'Full HTTPS upload URL').onChange(url);
  action(view, 'Bearer token').onChange(token);
  action(view, 'Enable FIT uploads').onClick();
  const config = JSON.parse(f.storage.getItem(fitConfigKey));
  assert.equal(config.gps, undefined);
  view = render(f.storage);
  assert.ok(!JSON.stringify(view).includes(token));
  assert.ok(JSON.stringify(view).includes('upload.example.com:8443'));
  action(view, 'Retry pending uploads').onClick();
  assert.ok(Number(f.storage.getItem('crux.fit.retry')) > 0);
  const s = session(config.since + 1);
  saveClimb(f.storage, s);
  let release;
  const pending = uploadSavedFit(f.service, () => new Promise(resolve => { release = resolve; }), s);
  await Promise.resolve();
  action(view, 'Disconnect FIT uploads').onClick();
  release({ status: 200 });
  await pending;
  for (const key of [fitConfigKey, fitQueueKey, fitStatusKey, 'crux.fit.retry']) assert.equal(f.storage.getItem(key), undefined);
});

test('mixed outdoor session upload keeps per-attempt discipline and strips coordinates/names', async () => {
  const f = fixture(false);
  const s = {
    startedAt: start, finishedAt: start + 90000, phase: 'finished', mode: 'Outdoor', pausedMs: 0,
    attempts: [
      { startedAt: start, finishedAt: start + 20000, discipline: 'lead', system: 'YDS', grade: null, send: false, falls: 1, routeName: privateText },
      { startedAt: start + 30000, finishedAt: start + 50000, discipline: 'top-rope', system: 'YDS', grade: '5.9', send: true, falls: 0, routeName: privateText },
      { startedAt: start + 60000, finishedAt: start + 80000, discipline: 'boulder', system: 'V', grade: null, send: true, falls: 0, routeName: privateText }
    ],
    trace: [[0, 120, 100, 45, -120], [90, 130, 110, 46, -121]],
    name: privateText, notes: privateText, gps: { pins: [{ lat: 40, lon: -110, name: privateText }] }
  };
  saveClimb(f.storage, s);
  await uploadSavedFit(f.service, f.send, s);
  assert.equal(f.requests.length, 1);
  const m = decode(f.requests[0]);
  assert.equal(m.sessionMesgs[0].subSport, 'generic');
  const desc = m.fieldDescriptionMesgs.find(d => d.fieldName === 'crux_discipline');
  assert.deepEqual(m.splitMesgs.map(sp => sp.developerFields[desc.key]), ['lead', 'top-rope', 'boulder']);
  assert.equal(m.splitMesgs[0].climbGradeValue, undefined);
  assert.equal(m.splitMesgs[1].climbGradeYds, '59');
  assert.equal(m.splitMesgs[2].climbGradeValue, undefined);
  assert.ok(!m.recordMesgs.some(r => r.positionLat !== undefined || r.positionLong !== undefined));
});

test('startup reports unreadable history and discards erased pending sessions', async () => {
  const f = fixture();
  f.storage.setItem(historyKey, 'invalid');
  await uploadSavedFit(f.service, f.send);
  assert.match(f.storage.getItem(fitStatusKey), /failed/);
  f.storage.setItem(historyKey, '[]');
  f.storage.setItem(fitQueueKey, JSON.stringify({ synced: [], pending: [start] }));
  await uploadSavedFit(f.service, f.send);
  assert.equal(f.requests.length, 0);
  assert.deepEqual(f.queue(), { synced: [], pending: [] });
});

test('startup reconciles interrupted, rejected and silently dropped queue writes', async () => {
  for (const fault of ['interrupted', 'throw', 'silent']) {
    const f = fixture(), s = session();
    saveClimb(f.storage, s);
    const write = f.storage.setItem;
    f.storage.setItem = (key, value) => {
      if (key !== fitQueueKey) return write(key, value);
      if (fault === 'throw') throw Error('full');
    };
    if (fault !== 'interrupted') await uploadSavedFit(f.service, f.send, s);
    assert.equal(f.requests.length, 0);
    f.storage.setItem = write;
    await uploadSavedFit(f.service, f.send);
    await uploadSavedFit(f.service, f.send);
    assert.equal(f.requests.length, 1);
    assert.deepEqual(f.queue(), { synced: [start], pending: [] });
  }
});

test('trash suspends retries and keeps receipts even when acceptance arrives after deletion', async () => {
  const f = fixture(), a = session(), b = session(start + 120000);
  const deleted = Date.now();
  saveClimb(f.storage, a);
  await uploadSavedFit(f.service, async () => {
    deleteActivity(f.storage, start, a.finishedAt, deleted);
    return { status: 202 };
  });
  saveClimb(f.storage, b);
  deleteActivity(f.storage, b.startedAt, b.finishedAt, deleted);
  await uploadSavedFit(f.service, f.send);
  assert.equal(f.requests.length, 0);
  assert.deepEqual(f.queue(), { synced: [start], pending: [] });
  for (const s of [a, b]) restoreActivity(f.storage, s.startedAt, deleted);
  await uploadSavedFit(f.service, f.send);
  assert.equal(f.requests.length, 1);
  assert.equal(decode(f.requests[0]).sessionMesgs[0].startTime.getTime(), b.startedAt);
  deleteActivity(f.storage, start, a.finishedAt, deleted + 1);
  eraseActivity(f.storage, start, deleted + 1, deleted + 2);
  await uploadSavedFit(f.service, f.send);
  assert.deepEqual(f.queue(), { synced: [b.startedAt], pending: [] });
});

test('HTTP 422 retains its item and continues to the next pending session', async () => {
  const f = fixture(); const first = session(), second = session(start + 120000);
  saveClimb(f.storage, first); saveClimb(f.storage, second);
  const statuses = [422, 200];
  await uploadSavedFit(f.service, async () => ({ status: statuses.shift() }));
  assert.equal(statuses.length, 0);
  assert.deepEqual(f.queue(), { synced: [first.startedAt], pending: [second.startedAt] });
});

test('new upload settings always exclude coordinates', async () => {
  const f = fixture(false, false);
  let view = render(f.storage);
  action(view, 'Full HTTPS upload URL').onChange(url);
  action(view, 'Bearer token').onChange(token);
  action(view, 'Enable FIT uploads').onClick();
  const config = JSON.parse(f.storage.getItem(fitConfigKey));
  assert.equal(config.gps, undefined);
  view = render(f.storage);
  assert.match(JSON.stringify(view), /Disconnecting clears pending retries/);
  const s = session(config.since + 1);
  saveClimb(f.storage, s);
  await uploadSavedFit(f.service, f.send, s);
  assert.equal(f.requests.length, 1);
  assert.equal(decode(f.requests[0]).recordMesgs[0].positionLat, undefined);
});

test('changing a populated draft destination requires fresh token entry', async () => {
  const f = fixture(false, false);
  const otherUrl = 'https://other.example.com/upload';
  const otherToken = 'fresh-token';
  let view = render(f.storage);
  action(view, 'Full HTTPS upload URL').onChange(url);
  action(view, 'Bearer token').onChange(token);
  action(view, 'Full HTTPS upload URL').onChange(otherUrl);
  assert.match(f.storage.getItem(fitStatusKey), /Enter the Bearer token again/);
  view = render(f.storage);
  action(view, 'Enable FIT uploads').onClick();
  assert.equal(f.storage.getItem(fitConfigKey), undefined);
  view = render(f.storage);
  action(view, 'Bearer token').onChange(otherToken);
  action(view, 'Enable FIT uploads').onClick();
  const config = JSON.parse(f.storage.getItem(fitConfigKey));
  assert.equal(config.url, otherUrl);
  assert.equal(config.token, otherToken);
  const s = session(config.since + 1);
  saveClimb(f.storage, s);
  await uploadSavedFit(f.service, f.send, s);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].url, otherUrl);
  assert.equal(f.requests[0].headers.Authorization, 'Bearer ' + otherToken);
});

test('a later successful upload reports the earlier pending failure and retries only that session', async () => {
  const f = fixture();
  const earlier = session();
  const later = session(start + 120000);
  saveClimb(f.storage, earlier);
  await uploadSavedFit(f.service, async () => ({ status: 503 }), earlier);
  saveClimb(f.storage, later);
  await uploadSavedFit(f.service, async request => {
    f.requests.push(request);
    return { status: f.requests.length === 1 ? 503 : 200 };
  }, later);
  assert.deepEqual(f.requests.map(request => decode(request).sessionMesgs[0].startTime.getTime()), [earlier.startedAt, later.startedAt]);
  assert.deepEqual(f.queue(), { synced: [later.startedAt], pending: [earlier.startedAt] });
  assert.match(f.storage.getItem(fitStatusKey), /FIT uploaded\. 1 pending\./);
  assert.match(JSON.stringify(render(f.storage)), /1 pending/);
  await uploadSavedFit(f.service, f.send);
  assert.equal(f.requests.length, 3);
  assert.equal(decode(f.requests[2]).sessionMesgs[0].startTime.getTime(), earlier.startedAt);
  assert.deepEqual(f.queue(), { synced: [later.startedAt, earlier.startedAt], pending: [] });
  assert.equal(f.storage.getItem(fitStatusKey), 'FIT uploaded.');
});

test('expired token can be replaced explicitly without changing pending or synced uploads', async () => {
  const f = fixture(true);
  const synced = session();
  const pending = session(start + 120000);
  saveClimb(f.storage, synced);
  await uploadSavedFit(f.service, f.send, synced);
  saveClimb(f.storage, pending);
  await uploadSavedFit(f.service, async request => {
    assert.equal(request.headers.Authorization, 'Bearer ' + token);
    return { status: 401 };
  }, pending);
  assert.match(f.storage.getItem(fitStatusKey), /401/);
  const originalConfig = JSON.parse(f.storage.getItem(fitConfigKey));
  const originalQueue = f.storage.getItem(fitQueueKey);
  const view = render(f.storage);
  const replacement = 'replacement-secret';
  const input = action(view, 'Replacement token');
  assert.equal(input.value, '');
  assert.match(JSON.stringify(view), /same account/);
  input.onChange('invalid token');
  action(view, 'Update token').onClick();
  assert.deepEqual(JSON.parse(f.storage.getItem(fitConfigKey)), originalConfig);
  input.onChange(replacement);
  action(view, 'Update token').onClick();
  assert.deepEqual(JSON.parse(f.storage.getItem(fitConfigKey)), { ...originalConfig, token: replacement });
  assert.equal(f.storage.getItem(fitQueueKey), originalQueue);
  assert.deepEqual(f.queue(), { synced: [synced.startedAt], pending: [pending.startedAt] });
  assert.equal(f.storage.getItem('crux.fit.retry'), undefined);
  assert.equal(f.requests.length, 1);
  const updatedView = render(f.storage);
  assert.equal(action(updatedView, 'Replacement token').value, '');
  assert.ok(!JSON.stringify(updatedView).includes(replacement));
  assert.ok(!JSON.stringify(updatedView).includes(token));
  action(updatedView, 'Retry pending uploads').onClick();
  assert.ok(Number(f.storage.getItem('crux.fit.retry')) > 0);
  await uploadSavedFit(f.service, f.send);
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1].url, url);
  assert.equal(f.requests[1].headers.Authorization, 'Bearer ' + replacement);
  assert.deepEqual(f.queue(), { synced: [synced.startedAt, pending.startedAt], pending: [] });
});

test('disconnect clears the replacement draft and ignores stale replacement callbacks', () => {
  const f = fixture();
  const view = render(f.storage);
  action(view, 'Replacement token').onChange('draft-secret');
  action(view, 'Disconnect FIT uploads').onClick();
  action(view, 'Replacement token').onChange('stale-secret');
  action(view, 'Update token').onClick();
  for (const key of [fitConfigKey, fitQueueKey, fitStatusKey, 'crux.fit.retry']) assert.equal(f.storage.getItem(key), undefined);
  const disconnectedView = render(f.storage);
  action(disconnectedView, 'Full HTTPS upload URL').onChange(url);
  action(disconnectedView, 'Enable FIT uploads').onClick();
  assert.equal(f.storage.getItem(fitConfigKey), undefined);
});

test('access and rate limits stop a batch without dropping later activities', async () => {
  for (const status of [401, 403, 429]) {
    const f = fixture();
    const ids = [start, start + 90000];
    for (const id of ids) saveClimb(f.storage, session(id));
    f.storage.setItem(fitQueueKey, JSON.stringify({ synced: [], pending: ids }));
    let attempts = 0;
    await uploadSavedFit(f.service, async () => { attempts++; return { status }; });
    assert.equal(attempts, 1);
    assert.deepEqual(f.queue().pending, ids);
    assert.match(f.storage.getItem(fitStatusKey), new RegExp(String(status)));
    await uploadSavedFit(f.service, f.send);
    assert.deepEqual(f.queue().synced, ids);
  }
});

test('a save arriving during a POST is delivered once and a removed pending session is skipped', async () => {
  const f = fixture();
  const sessions = [start, start + 90000, start + 180000].map(session);
  for (const s of sessions.slice(0, 2)) saveClimb(f.storage, s);
  f.storage.setItem(fitQueueKey, JSON.stringify({ synced: [], pending: [start, sessions[1].startedAt] }));
  const sent = [];
  let release;
  const post = async request => {
    sent.push(decode(request).sessionMesgs[0].startTime.getTime());
    if (sent.length === 1) await new Promise(resolve => { release = resolve; });
    return { status: 204 };
  };
  const active = uploadSavedFit(f.service, post);
  await Promise.resolve();
  const retained = JSON.parse(f.storage.getItem(historyKey)).filter(entry => entry.session.startedAt === start);
  f.storage.setItem(historyKey, JSON.stringify(retained));
  saveClimb(f.storage, sessions[2]);
  const queued = uploadSavedFit(f.service, post, sessions[2]);
  release();
  await Promise.all([active, queued]);
  assert.deepEqual(sent, [start, sessions[2].startedAt]);
  assert.deepEqual(f.queue(), { synced: sent, pending: [] });
});
