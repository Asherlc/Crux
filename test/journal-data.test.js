import test from 'node:test';
import assert from 'node:assert/strict';
import { anchorsFor, matchAnchor, memoItem } from '../.tools/journal-data.js';

const start = Date.UTC(2026, 11, 18, 12);
const session = patch => ({ mode: 'Outdoor', phase: 'finished', startedAt: start, finishedAt: start + 120000,
  attempts: [], pausedAt: null, current: null, pausedMs: 0, ...patch });
const capture = (s, seconds) => matchAnchor(s, anchorsFor(s), start + seconds * 1000);
const memo = patch => ({ startedAt: start, pin: 0, opus: 'AAH+/w==', ...patch });

test('journal anchors support no GPS, legacy and Indoor without invented metadata', () => {
  for (const mode of ['Outdoor', 'Boulder', 'Indoor']) {
    const s = session({ mode });
    assert.deepEqual(anchorsFor(s), [{ key: 'session', label: mode + ' session', at: start, point: null, detail: '' }]);
    assert.equal(capture(s, 0), 'session'); assert.equal(capture(s, 120), 'session');
  }
  const s = session({ mode: 'Indoor', attempts: [{ grade: '5.9', style: 'Attempt' }] });
  assert.deepEqual(anchorsFor(s)[1], { key: 'climb:1', label: 'Climb 1', at: null, point: null, detail: '5.9\nAttempt' });
});

test('pin anchors keep original slots, valid metadata and drop timestamps independently of live IDs', () => {
  const s = session({ gps: { start: { lat: 1, lon: 2 }, pins: [
    null, { lat: 0, lon: 0 }, { lat: 1, lon: 2, at: start + 1000, id: start + 60000, name: ' Creek ', kind: 'Water', note: ' Filter here ' },
    { lat: 2, lon: 3, id: start + 5000 }, { lat: 3, lon: 4, at: null },
    { lat: 4, lon: 5, at: start - 1 }, { lat: 5, lon: 6, at: start + 120001 },
    { lat: 6, lon: 7, name: 'Bad\nname', kind: 'Water', note: 'note' },
    ...Array.from({ length: 5 }, () => ({ lat: 7, lon: 8 }))
  ] } });
  const before = JSON.stringify(s); const anchors = anchorsFor(s);
  assert.equal(anchors[1].key, 'start'); assert.equal(anchors[1].at, null);
  const pin = anchors.find(a => a.key === 'pin:3');
  assert.deepEqual(pin, { key: 'pin:3', label: 'Pin 3 · Creek', at: start + 1000, point: { lat: 1, lon: 2 }, detail: 'Water\nFilter here' });
  assert.equal(anchors.find(a => a.key === 'pin:4').at, null);
  assert.equal(anchors.find(a => a.key === 'pin:5').at, null);
  assert.equal(anchors.find(a => a.key === 'pin:6').at, null);
  assert.equal(anchors.find(a => a.key === 'pin:7').at, null);
  assert.equal(anchors.find(a => a.key === 'pin:8').label, 'Pin 8');
  assert.ok(!anchors.some(a => ['pin:1', 'pin:2', 'pin:13'].includes(a.key)));
  assert.equal(JSON.stringify(s), before);
  pin.point.lat = 10; assert.equal(s.gps.pins[2].lat, 1);
});

test('climb anchors use phone route labels, watch fallback, recorded grade/style, beta and journal notes', () => {
  const s = session({ journal: { notes: ' Session notes ', routes: { 7: { name: ' Phone route ', notes: ' Bring slings ' } } }, attempts: [
    { routeIndex: 7, routeName: 'Watch route', grade: '5.10a/b', style: 'Flash', beta: ' Left foot ', startedAt: start + 10000, finishedAt: start + 30000, point: { lat: 1, lon: 2 } },
    { routeIndex: 8, routeName: ' Watch fallback ', startedAt: start + 40000, finishedAt: start + 50000 },
    null, { startedAt: start - 1, finishedAt: start + 60000 }, {}
  ] });
  const anchors = anchorsFor(s);
  assert.equal(anchors[0].detail, 'Session notes');
  assert.deepEqual(anchors[1], { key: 'climb:1', label: 'Climb 1 · Phone route', at: start + 10000, point: { lat: 1, lon: 2 }, detail: '5.10a/b\nFlash\nBring slings\nLeft foot' });
  assert.equal(anchors[2].label, 'Climb 2 · Watch fallback'); assert.equal(anchors[2].detail, '');
  assert.equal(anchors.find(a => a.key === 'climb:4').at, null);
  assert.equal(anchors.find(a => a.key === 'climb:5').detail, '');
  assert.equal(capture(s, 10), 'climb:1'); assert.equal(capture(s, 29), 'climb:1'); assert.equal(capture(s, 30), 'session');
});

test('track anchors retain filtered original positions and use only recorded points across gaps', () => {
  const s = session({ pauses: [[start + 20000, start + 30000]], pausedMs: 10000, trace: [
    [0, 90, 0, 1, 2], null, [10, 100, null, 3, 4], [8, 90, 0, 5, 6],
    [15, 90, 0, null, null], [20, 90, 0, 5, 6], [30, 90, 0, 7, 8],
    [60, 90, 0, 9, 10], [120, 90, 0, 11, 12], [121, 90, 0, 1, 2]
  ] });
  const track = anchorsFor(s).filter(a => a.key.startsWith('track:'));
  assert.deepEqual(track.map(a => a.key), ['track:0', 'track:2', 'track:6', 'track:7', 'track:8']);
  assert.deepEqual(track.map(a => a.at), [0, 10, 30, 60, 120].map(t => start + t * 1000));
  assert.deepEqual(track.map(a => a.point), [{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }, { lat: 7, lon: 8 }, { lat: 9, lon: 10 }, { lat: 11, lon: 12 }]);
  assert.equal(capture(s, 0), 'track:0'); assert.equal(capture(s, 120), 'track:8');
  assert.equal(capture(s, 75), 'track:7'); assert.equal(capture(s, 75.001), 'session');
  assert.equal(capture(s, 90), 'session');
  assert.equal(capture(s, 5), 'track:0', 'nearest ties retain earlier sample');
});

test('matching rejects invalid and paused captures and never selects a point across a pause', () => {
  const s = session({ pauses: [[start + 20000, start + 30000]], pausedMs: 10000,
    attempts: [{ startedAt: start, finishedAt: start + 120000 }],
    trace: [[19, 90, null, 1, 2], [40, 90, null, 3, 4]] });
  const anchors = anchorsFor(s);
  for (const at of [null, undefined, NaN, '1', start - 1, start + 120001, start + 1.5, start + 20000, start + 25000]) assert.equal(matchAnchor(s, anchors, at), 'session');
  assert.equal(capture(s, 30), 'track:1', 'pause end is active, sample before pause is closer but barred');
  assert.equal(capture(s, 60), 'climb:1'); assert.equal(capture(s, 120), 'climb:1');
  const legacy = session({ pausedMs: 10000, trace: [[20, 90, null, 1, 2]], attempts: [{ startedAt: start, finishedAt: start + 120000 }] });
  assert.equal(capture(legacy, 20), 'climb:1', 'unlocated legacy pauses cannot support GPS matching');
});

test('memo items attach to exact saved slot, preserve Base64 and use only the pin drop time', () => {
  const s = session({ gps: { pins: [null, { lat: 1, lon: 2, at: start + 1000, id: start + 40000 }, { lat: 3, lon: 4, id: start + 5000 }] } });
  const anchors = anchorsFor(s);
  assert.deepEqual(memoItem(s, anchors, memo()), { data: 'data:audio/opus;base64,AAH+/w==', name: 'Session memo.opus', at: null, source: 'watch memo', key: 'session', note: '' });
  assert.equal(memoItem(s, anchors, memo({ pin: 2 })).at, start + 1000);
  assert.equal(memoItem(s, anchors, memo({ pin: 2 })).key, 'pin:2');
  assert.equal(memoItem(s, anchors, memo({ pin: 3 })).at, null);
  assert.throws(() => memoItem(s, anchors, memo({ pin: 1 })), /slot/);
  assert.throws(() => memoItem(s, anchors, memo({ pin: 4 })), /slot/);
  assert.throws(() => memoItem(s, anchors, memo({ startedAt: start + 1 })), /another session/);
  assert.throws(() => memoItem(s, [], memo()), /slot/);
  const maximum = Buffer.alloc(131072).toString('base64');
  assert.equal(memoItem(s, anchors, memo({ opus: maximum })).data, 'data:audio/opus;base64,' + maximum);
  for (const opus of ['', 'AB==', 'AAB=', '-_8=', 'AA==\n', Buffer.alloc(131073).toString('base64')]) assert.throws(() => memoItem(s, anchors, memo({ opus })));
  for (const payload of [null, [], {}]) assert.throws(() => memoItem(s, anchors, payload));
});

test('invalid session inputs fail explicitly with bounded sizes and timestamp windows', () => {
  for (const [patch, message] of [
    [{ mode: 'Running' }, /mode/], [{ phase: 'rest' }, /finished/], [{ current: {} }, /finished/], [{ pausedAt: start }, /finished/],
    [{ startedAt: -1 }, /timestamp/], [{ finishedAt: start - 1 }, /timestamp/], [{ finishedAt: Infinity }, /timestamp/],
    [{ attempts: null }, /attempts/], [{ attempts: Array(1001).fill({}) }, /attempts/],
    [{ trace: {} }, /trace/], [{ trace: Array(100001).fill(null) }, /trace/], [{ pausedMs: -1 }, /paused/],
    [{ pauses: {} }, /pauses/], [{ pauses: [[start + 20000, start + 10000]] }, /pause/],
    [{ pauses: [[start - 1, start + 1]] }, /pause/], [{ notes: 'x'.repeat(2 * 1024 * 1024) }, /size/]
  ]) assert.throws(() => anchorsFor(session(patch)), message);
  for (const value of [null, [], 'bad']) assert.throws(() => anchorsFor(value), /session/);
  const cyclic = session(); cyclic.self = cyclic; assert.throws(() => anchorsFor(cyclic), /JSON/);
  const s = session(); assert.throws(() => matchAnchor(s, null, start), /anchors/); assert.throws(() => memoItem(s, null, memo()), /anchors/);
});
