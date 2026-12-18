import test from "node:test";
import assert from "node:assert/strict";
import { Decoder, Stream } from "@garmin/fitsdk";
import { encodeSession } from "../.tools/fit.js";

const start = Date.UTC(2026, 11, 18, 12);
const session = () => ({ startedAt: start, finishedAt: start + 60000, phase: "finished", current: null, pausedAt: null, pausedMs: 10000,
  attempts: [{ ascentM: 12 }, { ascentM: 18 }], hrCount: 2, hrSum: 260, hrMax: 140 });
function decode(s) {
  const bytes = encodeSession(s);
  assert.ok(bytes instanceof Uint8Array);
  const decoder = new Decoder(Stream.fromByteArray(bytes));
  assert.equal(decoder.isFIT(), true);
  assert.equal(decoder.checkIntegrity(), true);
  const result = decoder.read();
  assert.deepEqual(result.errors, []);
  return { bytes, messages: result.messages };
}

test("legacy completed sessions round trip with summaries and no invented samples or pauses", () => {
  const { messages: m } = decode(session());
  assert.equal(m.fileIdMesgs[0].type, "activity");
  assert.equal(m.fileIdMesgs[0].timeCreated.getTime(), start);
  assert.equal(m.sessionMesgs.length, 1);
  assert.equal(m.lapMesgs.length, 1);
  assert.equal(m.activityMesgs.length, 1);
  const summary = m.sessionMesgs[0];
  assert.equal(summary.sport, "rockClimbing");
  assert.equal(summary.totalElapsedTime, 60);
  assert.equal(summary.totalTimerTime, 50);
  assert.equal(summary.totalAscent, 30);
  assert.equal(summary.avgHeartRate, 130);
  assert.equal(summary.maxHeartRate, 140);
  assert.equal(summary.numLaps, 1);
  assert.equal(m.lapMesgs[0].totalTimerTime, 50);
  assert.equal(m.activityMesgs[0].totalTimerTime, 50);
  assert.equal(m.recordMesgs?.length || 0, 0);
  assert.deepEqual(m.eventMesgs.map(e => e.eventType), ["start", "stopAll"]);
});

test("trace and pause intervals preserve ordered timestamps, sensor values, and active totals", () => {
  const s = session();
  s.pauses = [[start + 20000, start + 30000]];
  s.trace = [[0, 120, 100, 45, -120], [15, null, null, null, null], [30, 140, 130, 46, -121], [60, null, 135, null, null]];
  const { messages: m, bytes } = decode(s);
  assert.equal(m.recordMesgs.length, 4);
  assert.deepEqual(m.recordMesgs.map(r => r.timestamp.getTime()), [0, 15, 30, 60].map(t => start + t * 1000));
  assert.equal(m.recordMesgs[0].positionLat, 536870912);
  assert.equal(m.recordMesgs[0].positionLong, -1431655765);
  assert.equal(m.recordMesgs[0].altitude, 100);
  assert.equal(m.recordMesgs[0].heartRate, 120);
  assert.equal(m.recordMesgs[1].heartRate, undefined);
  assert.equal(m.recordMesgs[1].positionLat, undefined);
  assert.deepEqual(m.eventMesgs.map(e => e.eventType), ["start", "stopAll", "start", "stopAll"]);
  assert.deepEqual(m.eventMesgs.map(e => e.timestamp.getTime()), [0, 20, 30, 60].map(t => start + t * 1000));
  assert.equal(m.sessionMesgs[0].totalElapsedTime - m.sessionMesgs[0].totalTimerTime, 10);
  const damaged = bytes.slice(); damaged[damaged.length - 1] ^= 1;
  assert.equal(new Decoder(Stream.fromByteArray(damaged)).checkIntegrity(), false);
});

test("trace HR fallback and empty legacy session", () => {
  const s = session(); delete s.hrCount; delete s.hrSum; delete s.hrMax;
  s.trace = [[0, 100, null, null, null], [60, 160, null, null, null]];
  const { messages: m } = decode(s);
  assert.equal(m.sessionMesgs[0].avgHeartRate, 130);
  assert.equal(m.sessionMesgs[0].maxHeartRate, 160);
  delete s.trace; delete s.pausedMs; s.attempts = [];
  const { messages: legacy } = decode(s);
  assert.equal(legacy.sessionMesgs[0].totalTimerTime, 60);
  assert.equal(legacy.sessionMesgs[0].avgHeartRate, undefined);
});

test("malformed and uncompleted inputs are rejected before encoding", () => {
  for (const patch of [
    { phase: "rest" }, { finishedAt: null }, { current: {} }, { pausedAt: start },
    { startedAt: "bad" }, { finishedAt: start - 1 }, { pausedMs: -1 }, { pausedMs: 61000 },
    { attempts: null }, { attempts: [{ ascentM: -1 }] }, { hrSum: NaN }, { hrMax: 255 },
    { pauses: [[start + 1000, start + 2000]] }, { pauses: [[start - 1, start + 9999]] },
    { pauses: [[start + 5000, start + 15000], [start + 14000, start + 15000]] },
    { trace: [[61, 100, 100, 45, 1]] }, { trace: [[0, 0, 100, 45, 1]] },
    { trace: [[0, null, -501, null, null]] }, { trace: [[0, null, null, 91, 0]] },
    { trace: [[0, null, null, 0, null]] }, { trace: [[0, null, null, null, null], [0, null, null, null, null]] },
    { trace: Array(100001).fill([0, null, null, null, null]) }
  ]) assert.throws(() => encodeSession({ ...session(), ...patch }), JSON.stringify(patch).slice(0, 100));
  assert.throws(() => encodeSession(null));
});
