import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { Decoder, Stream, Encoder, Profile } from "@garmin/fitsdk";
import { encodeSession, encodeGPX, decodeVoiceMemo } from "../common/fit.js";

import { readFit } from "../.tools/read-fit.js";
import { readImports } from "../common/import.js";

import { createSession, setPhase, recordTrace, markDistanceLap, finishSession } from "../common/session.js";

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


function timedSession() {
  const s = session();
  s.pauses = [[start + 15000, start + 20000], [start + 35000, start + 40000]];
  s.attempts = [
    { startedAt: start + 10000, finishedAt: start + 25000, ascentM: 12.4, avgHeartRate: 135, maxHeartRate: 150 },
    { startedAt: start + 30000, finishedAt: start + 50000, ascentM: 17.8, hrCount: 2, hrSum: 280, hrMax: 160 }
  ];
  return s;
}

test("individual attempts and recovery laps span the session, sum timers/ascent, and remain chronological", () => {
  const s = timedSession();
  s.trace = [[0, 100, -20, -45, -120], [12, 135, -10, -45, -120], [28, 110, null, null, null], [40, 160, 0, -45, -120], [60, 100, -20, -45, -120]];
  const { messages: m, bytes } = decode(s);
  const laps = m.lapMesgs;
  assert.equal(laps.length, 5);
  assert.deepEqual(laps.map(l => l.intensity), ["recovery", "active", "recovery", "active", "recovery"]);
  assert.deepEqual(laps.map(l => l.totalElapsedTime), [10, 15, 5, 20, 10]);
  assert.deepEqual(laps.map(l => l.totalTimerTime), [10, 10, 5, 15, 10]);
  assert.deepEqual(laps.map(l => l.avgHeartRate), [100, 135, 110, 140, 100]);
  assert.deepEqual(laps.map(l => l.maxHeartRate), [100, 150, 110, 160, 100]);
  assert.deepEqual(laps.map(l => l.totalAscent), [0, 12, 0, 18, 0]);
  assert.equal(laps.reduce((n,l) => n + l.totalAscent, 0), m.sessionMesgs[0].totalAscent);
  assert.equal(laps.reduce((n,l) => n + l.totalTimerTime, 0), m.sessionMesgs[0].totalTimerTime);
  assert.equal(laps.reduce((n,l) => n + l.totalElapsedTime, 0), m.sessionMesgs[0].totalElapsedTime);
  assert.equal(m.sessionMesgs[0].numLaps, 5);
  assert.equal(m.sessionMesgs[0].avgHeartRate, 130);
  let last = -Infinity;
  const result = new Decoder(Stream.fromByteArray(bytes)).read({ mesgListener: (_type, message) => {
    if (message.timestamp) { const at = message.timestamp.getTime(); assert.ok(at >= last); last = at; }
  } });
  assert.deepEqual(result.errors, []);
  assert.equal(laps[0].startTime.getTime(), start);
  assert.equal(laps.at(-1).timestamp.getTime(), s.finishedAt);
});

test("contiguous attempts need no empty recovery laps and malformed timings reject", () => {
  const s = timedSession();
  s.pausedMs = 0; s.pauses = [];
  s.attempts[0].startedAt = start; s.attempts[0].finishedAt = start + 30000;
  s.attempts[1].finishedAt = s.finishedAt;
  assert.equal(decode(s).messages.lapMesgs.length, 2);
  s.attempts[1].startedAt -= 1000;
  assert.throws(() => encodeSession(s), /overlapping/);
  s.attempts[1].startedAt = start + 30000;
  s.attempts[1].finishedAt = s.finishedAt + 1;
  assert.throws(() => encodeSession(s), /timestamps/);
  const legacy = timedSession(); delete legacy.pauses;
  assert.equal(decode(legacy).messages.lapMesgs.length, 1);
});

test("GPX escapes names and preserves signed coordinates, negative altitude, time and HR", () => {
  const s = session(); s.name = 'Rock & <ice> "line" \'pitch\'\u0001';
  s.trace = [[0, 120, -42.5, -45.25, -120.5], [5, null, null, 0, 0]];
  const gpx = encodeGPX(s);
  assert.ok(gpx.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(gpx.includes('Rock &amp; &lt;ice&gt; &quot;line&quot; &apos;pitch&apos;'));
  assert.ok(!gpx.includes('\u0001'));
  assert.ok(gpx.includes('<trkpt lat="-45.25" lon="-120.5"><ele>-42.5</ele><time>' + new Date(start).toISOString()));
  assert.ok(gpx.includes('<gpxtpx:hr>120</gpxtpx:hr>'));
  assert.equal((gpx.match(/<ele>/g) || []).length, 1);
  assert.equal((gpx.match(/<gpxtpx:hr>/g) || []).length, 1);
  assert.equal((gpx.match(/<trkpt /g) || []).length, 2);
});

test("GPX splits on pauses, missing fixes and long gaps, without fabricated positions", () => {
  const s = session(); s.finishedAt = start + 180000;
  s.pauses = [[start + 20000, start + 30000]];
  s.trace = [[0, null, null, 1, 2], [10, null, null, null, null], [15, null, null, 1, 2],
    [25, null, null, 3, 4], [30, null, null, 5, 6], [35, null, null, 7, 8], [120, null, null, 9, 10]];
  const gpx = encodeGPX(s);
  assert.equal((gpx.match(/<trkseg>/g) || []).length, 4);
  assert.equal((gpx.match(/<trkpt /g) || []).length, 5);
  assert.ok(!gpx.includes('lat="3"'));
  s.trace = [[0, null, null, 1, 2], [35, null, null, 3, 4]];
  assert.equal((encodeGPX(s).match(/<trkseg>/g) || []).length, 2, "pause splits even without samples inside it");
  delete s.pauses; s.pausedMs = 0; s.traceInterval = 60;
  assert.equal((encodeGPX(s).match(/<trkseg>/g) || []).length, 1, "compacted traces use their recorded cadence");
  s.trace = [[0, 100, -30, null, null]];
  assert.throws(() => encodeGPX(s), /No recorded GPS/);
  delete s.trace;
  assert.throws(() => encodeGPX(s), /No recorded GPS/);
  assert.throws(() => encodeGPX({ ...s, phase: "rest" }), /completed/);
});


test("pause overlap is apportioned at lap boundaries including recovery", () => {
  const s = timedSession();
  s.pauses = [[start + 5000, start + 15000]];
  const laps = decode(s).messages.lapMesgs;
  assert.deepEqual(laps.map(l => l.totalTimerTime), [5, 10, 5, 20, 10]);
  assert.equal(laps.reduce((n,l) => n + l.totalTimerTime, 0), 50);
});


test("voice memo decoding preserves exact raw bytes and accepts byte-limit boundary", () => {
  const bytes = Uint8Array.from([0, 1, 127, 128, 254, 255, 42]);
  const memo = { startedAt: 0, pin: 0, opus: Buffer.from(bytes).toString("base64") };
  assert.deepEqual(decodeVoiceMemo(memo), bytes);
  assert.throws(() => decodeVoiceMemo(Object.assign([], memo)), /voice memo object/);
  for (const size of [1, 2, 3, 128 * 1024]) {
    const original = Uint8Array.from({ length: size }, (_, i) => i % 256);
    assert.deepEqual(decodeVoiceMemo({ startedAt: Number.MAX_SAFE_INTEGER, pin: 12, opus: Buffer.from(original).toString("base64") }), original);
  }
});

test("voice memo rejects malformed, noncanonical, unbounded or nonstandard Base64 inputs", () => {
  const good = { startedAt: 123, pin: 1, opus: "AA==" };
  for (const patch of [
    { startedAt: -1 }, { startedAt: 1.5 }, { startedAt: Infinity }, { startedAt: "123" },
    { startedAt: Number.MAX_SAFE_INTEGER + 1 }, { pin: -1 }, { pin: 13 }, { pin: 1.2 }, { pin: "1" },
    { opus: "" }, { opus: null }, { opus: 123 }, { opus: "A" }, { opus: "AA" }, { opus: "AA=" },
    { opus: "AA==\n" }, { opus: "AA A" }, { opus: "_w==" }, { opus: "-w==" },
    { opus: "data:audio/opus;base64,AA==" }, { opus: "AB==" }, { opus: "AAB=" },
    { opus: "=AAA" }, { opus: "====" }, { opus: "AAAA====" },
    { opus: Buffer.alloc(128 * 1024 + 1).toString("base64") }, { opus: "A".repeat(174768) }
  ]) assert.throws(() => decodeVoiceMemo({ ...good, ...patch }));
  for (const memo of [null, [], {}, { pin: 0, opus: "AA==" }, { startedAt: 0, opus: "AA==" }]) assert.throws(() => decodeVoiceMemo(memo));
});

test("offline voice controls preserve bytes, never autoplay and revoke stale download/playback URLs", async () => {
  const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const source = read(".tools/build-fit.js").match(/contents: `([\s\S]*?)`, resolveDir/)[1].replace(/^import[^\n]*\n/, "");
  const html = read(".tools/fit.html");
  assert.match(html, /media-src blob:/);
  assert.match(html, /<audio[^>]*controls[^>]*preload="none"/);
  assert.doesNotMatch(html, /autoplay/);
  const handlers = {};
  const blobs = new Map();
  const revoked = [];
  const element = name => ({ hidden: true, addEventListener: (event, callback) => { handlers[name + ":" + event] = callback; }, removeAttribute(key) { delete this[key]; } });
  const input = element("input");
  const audio = element("audio");
  let paused = 0;
  audio.pause = () => { paused += 1; };
  audio.load = () => {};
  audio.play = () => { assert.fail("Playback must require user interaction"); };
  const status = {};
  const fit = element("fit"); const gpx = element("gpx"); const opus = element("opus");
  const elements = { textarea: input, "#status": status, "#memo-audio": audio, "#download": fit, "#download-gpx": gpx, "#download-opus": opus,
    "#create-fit": element("fit-button"), "#create-gpx": element("gpx-button"), "#create-opus": element("opus-button") };
  let next = 0;
  vm.runInNewContext(source, { encodeSession, encodeGPX, decodeVoiceMemo, Blob,
    document: { querySelector: selector => elements[selector] },
    window: { addEventListener: (name, callback) => { handlers[name] = callback; } },
    URL: { createObjectURL: blob => { const url = "blob:" + next++; blobs.set(url, blob); return url; }, revokeObjectURL: url => revoked.push(url) } });
  input.value = JSON.stringify({ startedAt: 0, pin: 12, opus: "AAH+/w==" });
  handlers["opus-button:click"]();
  assert.equal(opus.hidden, false); assert.equal(audio.hidden, false); assert.equal(audio.src, opus.href);
  assert.equal(opus.download, "Crux-memo-0-pin-12.opus");
  assert.deepEqual(new Uint8Array(await blobs.get(opus.href).arrayBuffer()), Uint8Array.from([0, 1, 254, 255]));
  handlers["audio:error"](); assert.match(status.textContent, /still downloadable/);
  assert.equal(opus.hidden, false);
  const old = opus.href;
  input.value = "bad"; handlers["input:input"]();
  assert.ok(revoked.includes(old)); assert.ok(paused > 0); assert.equal(audio.src, undefined);
  assert.equal(audio.hidden, true); assert.equal(opus.hidden, true);
  handlers["opus-button:click"](); assert.equal(opus.hidden, true);
  input.value = JSON.stringify({ ...session(), trace: [[0, 120, -30, -45, -120]] });
  handlers["input:input"](); handlers["fit-button:click"](); handlers["gpx-button:click"]();
  assert.equal(fit.hidden, false, status.textContent); assert.equal(gpx.hidden, false, status.textContent);
  handlers.pagehide(); assert.equal(fit.hidden, true); assert.equal(gpx.hidden, true); assert.equal(opus.hidden, true);
});


test("FIT session includes bounded rounded calories and skips missing or invalid values", () => {
  for (const [value, expected] of [[0, 0], [123.6, 124], [65534.4, 65534]]) {
    const { messages } = decode({ ...session(), calorieDelta: value });
    assert.equal(messages.sessionMesgs[0].totalCalories, expected);
    assert.equal(messages.lapMesgs[0].totalCalories, undefined);
  }
  for (const value of [undefined, null, NaN, Infinity, -Infinity, -1, 65534.5, 65535, "120", {}]) {
    assert.equal(decode({ ...session(), calorieDelta: value }).messages.sessionMesgs[0].totalCalories, undefined);
  }
});


test("FIT omits unknown climb and session ascent while keeping recovery zero", () => {
  const s = timedSession();
  s.attempts[0].ascentM = null;
  delete s.attempts[1].ascentM;
  const { messages } = decode(s);
  assert.equal(Object.hasOwn(messages.sessionMesgs[0], "totalAscent"), false);
  assert.deepEqual(messages.lapMesgs.map(lap => lap.totalAscent), [0, undefined, 0, undefined, 0]);
  for (const lap of messages.lapMesgs.filter(lap => lap.intensity === "active")) assert.equal(Object.hasOwn(lap, "totalAscent"), false);
});

test("FIT partial ascent rounds only available heights and preserves lap sums", () => {
  const s = timedSession();
  s.attempts[0].ascentM = 12.6;
  delete s.attempts[1].ascentM;
  const { messages } = decode(s);
  assert.equal(messages.sessionMesgs[0].totalAscent, 13);
  assert.deepEqual(messages.lapMesgs.map(lap => lap.totalAscent), [0, 13, 0, undefined, 0]);
  const compact = { ...s, pausedMs: 0, pauses: [], attempts: [
    { startedAt: start, finishedAt: start + 10000, ascentM: 0.4 },
    { startedAt: start + 10000, finishedAt: start + 20000, ascentM: null },
    { startedAt: start + 20000, finishedAt: start + 30000, ascentM: 0.4 },
    { startedAt: start + 30000, finishedAt: s.finishedAt, ascentM: 0 }
  ] };
  const rounded = decode(compact).messages;
  assert.equal(rounded.sessionMesgs[0].totalAscent, 1);
  assert.deepEqual(rounded.lapMesgs.map(lap => lap.totalAscent), [0, undefined, 1, 0]);
});

test("FIT recorded zero remains explicit in active laps, session and legacy summaries", () => {
  const s = timedSession(); s.attempts.forEach(a => { a.ascentM = 0; });
  const { messages } = decode(s);
  assert.equal(messages.sessionMesgs[0].totalAscent, 0);
  assert.ok(messages.lapMesgs.every(lap => Object.hasOwn(lap, "totalAscent") && lap.totalAscent === 0));
  for (const [attempts, expected] of [[[{ ascentM: null }, {}], undefined], [[{ ascentM: 12.6 }, {}], 13], [[{ ascentM: 0 }, {}], 0], [[], 0]]) {
    const legacy = decode({ ...session(), attempts }).messages;
    assert.equal(legacy.lapMesgs.length, 1);
    assert.equal(legacy.lapMesgs[0].totalAscent, expected);
    assert.equal(legacy.sessionMesgs[0].totalAscent, expected);
    assert.equal(Object.hasOwn(legacy.sessionMesgs[0], "totalAscent"), expected !== undefined);
    assert.equal(Object.hasOwn(legacy.lapMesgs[0], "totalAscent"), expected !== undefined);
  }
  const unlocatedPauses = timedSession(); delete unlocatedPauses.pauses;
  unlocatedPauses.attempts.forEach(a => { a.ascentM = null; });
  const fallback = decode(unlocatedPauses).messages;
  assert.equal(fallback.lapMesgs.length, 1);
  assert.equal(Object.hasOwn(fallback.lapMesgs[0], "totalAscent"), false);
  for (const ascentM of [NaN, Infinity, -1, "12"]) assert.throws(() => encodeSession({ ...session(), attempts: [{ ascentM }] }), /Invalid attempt ascent/);
});


function hangboardSession(seconds = 27, plan = null) {
  return { startedAt: start, finishedAt: start + seconds * 1000, phase: "finished", pausedMs: 0, pauses: [],
    current: null, pausedAt: null, mode: "Hangboard", discipline: "hangboard", attempts: [],
    plan: plan || { exercises: [{ discipline: "hangboard", name: "Edge", climbSeconds: 10, restSeconds: 2, reps: 2 }], rounds: 1 } };
}
function hangLaps(s) {
  const { messages, bytes } = decode(s);
  const summary = messages.sessionMesgs[0];
  assert.equal(summary.sport, "fitnessEquipment"); assert.equal(summary.subSport, "strengthTraining");
  assert.equal(Object.hasOwn(summary, "totalAscent"), false);
  const laps = messages.lapMesgs;
  assert.equal(summary.numLaps, laps.length);
  assert.equal(laps[0].startTime.getTime(), s.startedAt);
  assert.equal(laps.at(-1).timestamp.getTime(), s.finishedAt);
  let previous = s.startedAt;
  laps.forEach(lap => {
    assert.equal(lap.startTime.getTime(), previous); previous = lap.timestamp.getTime();
    assert.ok(lap.timestamp.getTime() <= s.finishedAt);
    assert.ok(lap.totalElapsedTime > 0);
    assert.equal(lap.sport, "fitnessEquipment"); assert.equal(lap.subSport, "strengthTraining");
    assert.equal(Object.hasOwn(lap, "totalAscent"), false);
  });
  assert.equal(laps.reduce((sum, l) => sum + l.totalElapsedTime, 0), (s.finishedAt-s.startedAt)/1000);
  assert.equal(laps.reduce((sum, l) => sum + l.totalTimerTime, 0), (s.finishedAt-s.startedAt-s.pausedMs)/1000);
  let timestamp = -Infinity;
  const decoded = new Decoder(Stream.fromByteArray(bytes)).read({ mesgListener: (_type, message) => {
    if (message.timestamp) { assert.ok(message.timestamp.getTime() >= timestamp); timestamp = message.timestamp.getTime(); }
  } });
  assert.deepEqual(decoded.errors, []);
  return { laps, messages };
}

test("Hangboard complete FIT includes ready, holds, rest and only recorded HR", () => {
  const s = hangboardSession();
  s.trace = [[0, 90, null, null, null], [5, 100, null, null, null], [10, 120, null, null, null],
    [15, 80, null, null, null], [17, 130, null, null, null], [27, 150, null, null, null]];
  const { laps, messages } = hangLaps(s);
  assert.deepEqual(laps.map(l => l.intensity), ["recovery", "active", "recovery", "active"]);
  assert.deepEqual(laps.map(l => l.totalTimerTime), [5, 10, 2, 10]);
  assert.deepEqual(laps.map(l => l.avgHeartRate), [90, 110, 80, 140]);
  assert.deepEqual(laps.map(l => l.maxHeartRate), [90, 120, 80, 150]);
  assert.equal(messages.recordMesgs.length, s.trace.length);
  assert.equal(messages.sessionMesgs[0].totalTimerTime, 27);
});

test("Hangboard early stops clip ready, partial holds and rest to actual finish", () => {
  for (const [seconds, expected] of [[3, [3]], [12, [5, 7]], [16, [5, 10, 1]], [21, [5, 10, 2, 4]], [30, [5, 10, 2, 10, 3]]]) {
    const { laps } = hangLaps(hangboardSession(seconds));
    assert.deepEqual(laps.map(l => l.totalTimerTime), expected);
    assert.ok(laps.every(l => l.avgHeartRate === undefined));
  }
});

test("Hangboard wall-time pauses extend only recorded intervals and exclude paused HR", () => {
  const s = hangboardSession(35);
  s.pauses = [[start + 7000, start + 12000], [start + 22000, start + 25000]];
  s.pausedMs = 8000;
  s.trace = [[6, 100, null, null, null], [8, 250, null, null, null], [13, 120, null, null, null], [26, 130, null, null, null]];
  const { laps, messages } = hangLaps(s);
  assert.deepEqual(laps.map(l => l.totalElapsedTime), [5, 15, 5, 10]);
  assert.deepEqual(laps.map(l => l.totalTimerTime), [5, 10, 2, 10]);
  assert.equal(laps[1].avgHeartRate, 110); assert.equal(laps[1].maxHeartRate, 120);
  assert.deepEqual(messages.eventMesgs.map(e => e.timestamp.getTime()), [0, 7, 12, 22, 25, 35].map(t => start + t * 1000));
  const partial = hangboardSession(10); partial.pauses = [[start + 7000, start + 10000]]; partial.pausedMs = 3000;
  const partialLaps = hangLaps(partial).laps;
  assert.deepEqual(partialLaps.map(l => l.totalTimerTime), [5, 2]);
  assert.deepEqual(partialLaps.map(l => l.totalElapsedTime), [5, 5]);
});

test("Hangboard rounds and repeated sets expand holds once and allow zero rest", () => {
  const plan = { exercises: [
    { discipline: "hangboard", name: "A", climbSeconds: 2, restSeconds: 0, reps: 2 },
    { discipline: "hangboard", name: "B", climbSeconds: 3, restSeconds: 0, reps: 1 }
  ], sets: [{ start: 1, end: 2, repeats: 2 }], rounds: 2 };
  const s = hangboardSession(33, plan);
  const { laps } = hangLaps(s);
  assert.deepEqual(laps.map(l => l.totalTimerTime), [5, 2, 2, 3, 2, 2, 3, 2, 2, 3, 2, 2, 3]);
  assert.equal(laps.filter(l => l.intensity === "active").length, 12);
  assert.equal(laps.filter(l => l.intensity === "recovery").length, 1);
  const boundary = hangboardSession(38, plan); boundary.pauses = [[start + 7000, start + 12000]]; boundary.pausedMs = 5000;
  const paused = hangLaps(boundary).laps;
  assert.equal(paused.filter(l => l.intensity === "active").length, 12);
  assert.equal(paused.find(l => l.startTime.getTime() === start + 7000).totalTimerTime, 0);
});

test("Hangboard export rejects missing plans and ambiguous pauses without changing GPX", () => {
  const invalid = hangboardSession(); delete invalid.plan;
  assert.throws(() => encodeSession(invalid));
  const paused = hangboardSession(); paused.pausedMs = 1000; delete paused.pauses;
  assert.throws(() => encodeSession(paused), /pause intervals/);
  const s = hangboardSession(); s.trace = [[0, 100, -20, -45, -120]];
  assert.ok(encodeGPX(s).includes('<trkpt lat="-45" lon="-120"><ele>-20</ele>'));
});


test("GPX named saved waypoints precede track, escape metadata and never export raw IDs or imagined measurements", () => {
  const s = session(); s.trace = [[0, 120, -20, -45, -120]];
  const originalFit = encodeSession(s);
  s.gps = { start: { lat: -45, lon: -120 }, pins: [
    { lat: -44, lon: -119, id: 9876543210123, kind: "Camp", name: '  Crag 🧗 & <R>  ', note: '  </desc><evil>"water" & \'ice\'  ' },
    { lat: 46, lon: 120, id: 9876543210124 }
  ] };
  const before = JSON.stringify(s);
  const gpx = encodeGPX(s);
  assert.match(gpx, /<wpt lat="-45" lon="-120"><name>Trailhead<\/name><\/wpt>/);
  assert.ok(gpx.includes('<name>Crag 🧗 &amp; &lt;R&gt;</name><desc>&lt;/desc&gt;&lt;evil&gt;&quot;water&quot; &amp; &apos;ice&apos;</desc><type>Camp</type>'));
  assert.ok(gpx.includes('<name>Pin 2</name>'));
  assert.equal((gpx.match(/<wpt /g) || []).length, 3);
  assert.ok(gpx.lastIndexOf('</wpt>') < gpx.indexOf('<trk>'));
  const saved = gpx.slice(0, gpx.indexOf('<trk>'));
  assert.doesNotMatch(saved, /<ele>|<time>|<extensions>|987654321012|<evil>|<id>/);
  assert.equal(JSON.stringify(s), before);
  assert.deepEqual(encodeSession(s), originalFit);
});

test("GPX waypoint-only export accepts bounds and a zero coordinate without inventing a track", () => {
  const s = session(); s.gps = { start: { lat: 90, lon: 180 }, pins: [{ lat: 0, lon: 1 }, { lat: -90, lon: -180 }] };
  const gpx = encodeGPX(s);
  assert.equal((gpx.match(/<wpt /g) || []).length, 3);
  assert.ok(gpx.includes('<wpt lat="90" lon="-180"><name>Trailhead</name>'));
  assert.ok(gpx.includes('<wpt lat="0" lon="1"><name>Pin 1</name>'));
  assert.ok(gpx.includes('<wpt lat="-90" lon="-180"><name>Pin 2</name>'));
  assert.doesNotMatch(gpx, /<trk>|<trkseg>|<ele>|<time>|<gpxtpx:hr>/);
  s.gps = { pins: [{ lat: 1, lon: 2 }] };
  assert.ok(encodeGPX(s).includes('<name>Pin 1</name>'));
});

test("GPX skips malformed saved fixes without renumbering later valid pin slots", () => {
  const s = session();
  s.gps = { start: { lat: 91, lon: 0 }, pins: [null, { lat: '1', lon: 2 }, { lat: 1, lon: 181 },
    { lat: NaN, lon: 0 }, { lat: 0, lon: Infinity }, [], { lon: 0 }, { lat: null, lon: 0 }, { lat: 1, lon: 2 }] };
  const gpx = encodeGPX(s);
  assert.equal((gpx.match(/<wpt /g) || []).length, 1);
  assert.ok(gpx.includes('<name>Pin 9</name>')); assert.ok(!gpx.includes('Trailhead'));
  s.gps.pins = s.gps.pins.slice(0, -1);
  assert.throws(() => encodeGPX(s), /No recorded GPS positions available for GPX/);
  for (const gps of [null, [], 'bad', { pins: {} }, { start: [] }]) {
    assert.throws(() => encodeGPX({ ...s, gps }), /No recorded GPS positions available for GPX/);
  }
});

test("GPX invalid pin labels fall back safely and Unicode/XML controls cannot inject content", () => {
  const s = session();
  const invalidNames = [undefined, null, 42, {}, '', '   ', 'a'.repeat(25), 'bad\u0001name', 'bad\u007fname', 'bad\ud800name', 'bad\uffffname'];
  s.gps = { pins: invalidNames.map(name => ({ lat: 1, lon: 2, name, note: 'ignored', kind: 'Camp' })) };
  let gpx = encodeGPX(s);
  invalidNames.forEach((_, i) => assert.ok(gpx.includes('<name>Pin ' + (i + 1) + '</name>')));
  assert.doesNotMatch(gpx, /<desc>|<type>/);
  for (const note of [null, {}, '', 'bad\u0000note', 'bad\u007fnote', 'bad\udc00note', 'a'.repeat(101)]) {
    s.gps = { pins: [{ lat: 1, lon: 2, name: ' é & 山 ', note, kind: '</type><bad>' }] };
    gpx = encodeGPX(s);
    assert.ok(gpx.includes('<name>é &amp; 山</name>'));
    assert.doesNotMatch(gpx, /<desc>|<type>|<bad>/);
  }
  s.name = 'Track 🧗 & \ud800bad\udc00\u0000\uffff';
  s.trace = [[0, null, null, 1, 2]]; delete s.gps;
  gpx = encodeGPX(s);
  assert.ok(gpx.includes('<name>Track 🧗 &amp; bad</name>'));
  assert.doesNotMatch(gpx, /[\u0000\uffff]/);
});


test("GPX ignores sentinel waypoints and limits saved pins to the first twelve numbered slots", () => {
  const s = session(); s.gps = { start: { lat: 0, lon: 0 }, pins: [
    { lat: 0, lon: 0 }, null, ...Array.from({ length: 11 }, (_, i) => ({ lat: i + 1, lon: 2 }))
  ] };
  const gpx = encodeGPX(s);
  assert.equal((gpx.match(/<wpt /g) || []).length, 10);
  assert.ok(gpx.includes('<name>Pin 3</name>')); assert.ok(gpx.includes('<name>Pin 12</name>'));
  assert.ok(!gpx.includes('<name>Pin 13</name>')); assert.ok(!gpx.includes('Trailhead'));
  s.gps = { start: { lat: 0, lon: 0 }, pins: [{ lat: 0, lon: 0 }] };
  assert.throws(() => encodeGPX(s), /No recorded GPS positions available for GPX/);
});

test("GPX waypoint and track coordinates use exact plain decimals including tiny fixes", () => {
  for (const [lat, lon] of [[0.0000001, -0.0000002], [-1.234e-10, 5e-324], [45.123456, -120.654321], [90, 180]]) {
    const s = session(); s.gps = { start: { lat, lon }, pins: [{ lat, lon }] };
    s.trace = [[0, null, null, lat, lon]];
    const gpx = encodeGPX(s);
    const coords = [...gpx.matchAll(/<(?:wpt|trkpt) lat="([^"]+)" lon="([^"]+)"/g)];
    assert.equal(coords.length, 3);
    for (const [, latitude, longitude] of coords) {
      assert.match(latitude, /^-?\d+(?:\.\d+)?$/); assert.match(longitude, /^-?\d+(?:\.\d+)?$/);
      assert.equal(Number(latitude), lat); assert.equal(Number(longitude), lon === 180 ? -180 : lon);
    }
  }
  const tiny = { ...session(), gps: { pins: [{ lat: 0.0000001, lon: -0.0000002 }] } };
  assert.ok(encodeGPX(tiny).includes('lat="0.0000001" lon="-0.0000002"'));
});


const measuredZones = (ms = [10000,10000,10000,10000,10000], coverage = 50000) => ({ hrZones: { range:[80,100,120,140,160,180], ms }, hrCoverageMs:coverage });
const savedRecovery = (s, samples = [[0,150],[60000,140],[120000,130]], elapsedMs = 120000) => ({ startedAt:s.finishedAt, samples, elapsedMs });
function cruxFields(messages) {
  const result = {};
  for (const description of messages.fieldDescriptionMesgs || []) result[description.fieldName] = messages.sessionMesgs[0].developerFields[description.key];
  return result;
}

test("FIT Crux developer SESSION fields preserve measured AU and signed HR recovery with stable metadata", () => {
  const s = { ...session(), ...measuredZones([10001,0,0,0,0], 10001) };
  s.recovery = savedRecovery(s);
  const before = JSON.stringify(s);
  const { messages } = decode(s);
  assert.equal(JSON.stringify(s), before);
  const fields = cruxFields(messages);
  assert.deepEqual(fields, { crux_zone_load:Math.fround(10001/60000), crux_hr_recovery_60:10, crux_hr_recovery_120:20 });
  assert.equal(messages.developerDataIdMesgs.length,1);
  assert.deepEqual(messages.developerDataIdMesgs[0].applicationId, [0xa2,0x40,0x4f,0x01,0x79,0xec,0x4c,0xee,0xa8,0x8c,0x6a,0xdc,0x97,0x55,0x9e,0x14]);
  assert.deepEqual(messages.fieldDescriptionMesgs.map(d => [d.fieldDefinitionNumber,d.fitBaseTypeId,d.units,d.nativeMesgNum,d.nativeFieldNum]),
    [[0,136,'AU',18,undefined],[1,131,'bpm',18,undefined],[2,131,'bpm',18,undefined]]);
  for (const group of ['lapMesgs','recordMesgs','eventMesgs','activityMesgs']) assert.ok((messages[group] || []).every(message => !message.developerFields));
  assert.equal(messages.sessionMesgs[0].totalElapsedTime,60);assert.equal(messages.sessionMesgs[0].totalTimerTime,50);
  for (const field of ['totalTrainingEffect','totalAnaerobicTrainingEffect','trainingLoadPeak']) assert.equal(messages.sessionMesgs[0][field],undefined);
});

test("FIT developer recovery keeps real zeroes and rises for every Crux mode", () => {
  for (const mode of ['Indoor','Boulder','Outdoor','Hangboard']) {
    for (const [samples,expected] of [
      [[[0,100],[60000,100],[120000,100]],[0,0]],
      [[[-2000,100],[60000,130],[120000,150]],[-30,-50]],
      [[[0,150],[60000,120],[120000,100]],[30,50]]
    ]) {
      const s = mode === 'Hangboard' ? hangboardSession() : { ...session(), mode };
      Object.assign(s,measuredZones([0,0,0,0,0],10000)); s.recovery = savedRecovery(s,samples);
      assert.deepEqual(cruxFields(decode(s).messages), { crux_zone_load:0, crux_hr_recovery_60:expected[0], crux_hr_recovery_120:expected[1] });
    }
  }
});

test("FIT saved recovery summary honours early-stop snapshots and actual nearby readings", () => {
  const s = session(); s.recovery = savedRecovery(s,[[0,150],[59000,130]],59000);
  let messages = decode(s).messages;
  assert.equal(messages.developerDataIdMesgs,undefined);assert.equal(messages.fieldDescriptionMesgs,undefined);
  s.recovery.elapsedMs = 60000;
  messages = decode(s).messages;
  assert.deepEqual(cruxFields(messages),{crux_hr_recovery_60:20});
  assert.deepEqual(messages.fieldDescriptionMesgs.map(d=>d.fieldDefinitionNumber),[1]);
  s.recovery = savedRecovery(s,[[0,150],[55000,120],[65000,130],[115000,100]]);
  assert.deepEqual(cruxFields(decode(s).messages),{crux_hr_recovery_60:30,crux_hr_recovery_120:50});
  s.recovery = savedRecovery(s,[[0,150],[120000,100]]);
  assert.deepEqual(cruxFields(decode(s).messages),{crux_hr_recovery_120:50});
  s.recovery.startedAt = s.startedAt;
  assert.deepEqual(cruxFields(decode(s).messages),{crux_hr_recovery_120:50},'session start is an inclusive recovery boundary');
  s.recovery = savedRecovery(s,[[10000,150],[60000,120],[120000,100]]);
  assert.deepEqual(cruxFields(decode(s).messages),{},'missing measured baseline cannot fabricate recovery');
});

test("FIT omits invalid or absent Crux stats and never writes empty developer definitions", () => {
  const s = session();
  for (const recovery of [null,{},[],
    {...savedRecovery(s),startedAt:s.startedAt-1}, {...savedRecovery(s),startedAt:s.finishedAt+1},
    savedRecovery(s,[[0,150],[60000,300]]), savedRecovery(s,[[0,150],[60000,120],[50000,100]]),
    savedRecovery(s,[[0,150],[60000,120]],-1), savedRecovery(s,[[0,150],[60000,120]],120001)
  ]) {
    const messages = decode({ ...s, recovery }).messages;
    assert.equal(messages.developerDataIdMesgs,undefined);assert.equal(messages.fieldDescriptionMesgs,undefined);
    assert.equal(messages.sessionMesgs[0].developerFields,undefined);
  }
  for (const hrZones of [null,{}, {range:[80,80,120,140,160,180],ms:[100,0,0,0,0]},
    {range:[80,100,120,140,160,180],ms:[-1,0,0,0,0]}, {range:[80,100,120,140,160,180],ms:[NaN,0,0,0,0]}]) {
    const messages = decode({ ...s, hrZones }).messages;assert.equal(messages.developerDataIdMesgs,undefined);
  }
  const overflow = decode({ ...s, ...measuredZones([1e100,0,0,0,0],1e100) }).messages;
  assert.equal(overflow.developerDataIdMesgs,undefined,'finite AU that overflows float32 must be omitted');
  const loadOnly = decode({ ...s, ...measuredZones() }).messages;
  assert.deepEqual(cruxFields(loadOnly),{crux_zone_load:2.5});assert.equal(loadOnly.fieldDescriptionMesgs.length,1);
});

test("FIT Crux stats do not alter laps, trace, durations or GPX", () => {
  const s = timedSession();s.trace = [[0,100,20,1,2],[60,150,25,1,2]];
  const original = decode(s).messages;const gpx=encodeGPX(s);
  Object.assign(s,measuredZones());s.recovery=savedRecovery(s);
  const withStats=decode(s).messages;
  for (const group of ['lapMesgs','recordMesgs','eventMesgs','activityMesgs']) assert.deepEqual(withStats[group],original[group]);
  const {developerFields,...summary}=withStats.sessionMesgs[0];assert.deepEqual(summary,original.sessionMesgs[0]);
  assert.equal(encodeGPX(s),gpx);
});

function travelLap(from, to, patch = {}) {
  return { phase: "approach", startedAt: start + from, finishedAt: start + to, duration: to - from,
    manual: false, distanceM: null, gainM: null, lossM: null, avgHeartRate: null, maxHeartRate: null, ...patch };
}

test("Outdoor travel-only FIT preserves measured zeros and rounded HR without climbing gain", () => {
  const s = { ...session(), mode: "Outdoor", pausedMs: 0, pauses: [], attempts: [],
    travelLaps: [travelLap(0, 20000, { manual: true, distanceM: 0, gainM: 100, lossM: 5, avgHeartRate: 120.4, maxHeartRate: 140.6 }),
      travelLap(20000, 60000, { phase: "descent", distanceM: 123.45 })] };
  const before = JSON.stringify(s);
  const m = decode(s).messages;
  assert.equal(JSON.stringify(s), before);
  assert.deepEqual(m.lapMesgs.map(l => l.intensity), ["active", "active"]);
  assert.deepEqual(m.lapMesgs.map(l => l.totalDistance), [0, 123.45]);
  assert.deepEqual(m.lapMesgs.map(l => l.lapTrigger), ["manual", "sessionEnd"]);
  assert.deepEqual(m.lapMesgs.map(l => l.totalAscent), [undefined, undefined]);
  assert.equal(m.lapMesgs[0].avgHeartRate, 120);
  assert.equal(m.lapMesgs[0].maxHeartRate, 141);
  assert.equal(m.lapMesgs[1].avgHeartRate, undefined);
  assert.equal(m.sessionMesgs[0].totalAscent, 0);
});

test("mixed travel and climbing FIT uses actual wall times and pause-adjusted timers", () => {
  const s = { ...session(), mode: "Outdoor", pauses: [[start + 5000, start + 15000]],
    attempts: [{ startedAt: start + 25000, finishedAt: start + 35000, ascentM: 12.4 }],
    travelLaps: [travelLap(0, 20000, { duration: 10000, manual: true, distanceM: 50 }),
      travelLap(40000, 60000, { phase: "descent", gainM: 500, lossM: 200, distanceM: 80 })] };
  const laps = decode(s).messages.lapMesgs;
  assert.deepEqual(laps.map(l => l.startTime.getTime()), [0, 20000, 25000, 35000, 40000].map(t => start + t));
  assert.deepEqual(laps.map(l => l.totalElapsedTime), [20, 5, 10, 5, 20]);
  assert.deepEqual(laps.map(l => l.totalTimerTime), [10, 5, 10, 5, 20]);
  assert.deepEqual(laps.map(l => l.totalAscent), [undefined, 0, 12, 0, undefined]);
  assert.equal(laps.reduce((n, l) => n + l.totalTimerTime, 0), 50);
  assert.equal(decode(s).messages.sessionMesgs[0].totalAscent, 12);
});

test("invalid travel boundaries, overlaps, pause duration and measurements reject", () => {
  const base = { ...session(), mode: "Outdoor", attempts: [], pausedMs: 0, pauses: [], travelLaps: [travelLap(0, 60000)] };
  for (const patch of [{ startedAt: null }, { startedAt: start - 1 }, { finishedAt: start + 60001 },
    { finishedAt: start }, { duration: 59999 }, { duration: 0 }, { phase: "climb" }, { manual: 1 },
    { distanceM: -1 }, { avgHeartRate: 0 }, { maxHeartRate: 255 }, { avgHeartRate: 150, maxHeartRate: 140 }]) {
    assert.throws(() => encodeSession({ ...base, travelLaps: [{ ...base.travelLaps[0], ...patch }] }));
  }
  assert.throws(() => encodeSession({ ...base, travelLaps: null }));
  assert.throws(() => encodeSession({ ...base, travelLaps: [travelLap(0, 40000), travelLap(30000, 60000)] }), /overlapping/);
  assert.throws(() => encodeSession({ ...base, attempts: [{ startedAt: start + 10000, finishedAt: start + 20000 }] }), /overlapping/);
  const paused = { ...base, pausedMs: 10000, pauses: [[start + 10000, start + 20000]] };
  assert.throws(() => encodeSession(paused), /duration/);
  paused.travelLaps = [travelLap(0, 60000, { duration: 50000 })];
  assert.equal(decode(paused).messages.lapMesgs[0].totalTimerTime, 50);
  delete paused.pauses;
  assert.throws(() => encodeSession(paused), /pause intervals/);
});

test("legacy and non-Outdoor sessions do not acquire travel laps", () => {
  const s = { ...timedSession(), mode: "Indoor", travelLaps: [travelLap(0, 60000)] };
  const withTravel = decode(s).bytes;
  delete s.travelLaps;
  assert.deepEqual(decode(s).bytes, withTravel);
  assert.equal(decode(session()).messages.lapMesgs.length, 1);
});


test("FIT travel triggers distinguish intermediate automatic boundaries, marks and session end", () => {
  const s = { ...session(), mode: "Outdoor", pausedMs: 0, pauses: [], attempts: [], travelLaps: [
    travelLap(0, 20000), travelLap(20000, 40000, { manual: true }), travelLap(40000, 60000, { phase: "descent" })] };
  assert.deepEqual(decode(s).messages.lapMesgs.map(l => l.lapTrigger), [undefined, "manual", "sessionEnd"]);
  s.travelLaps[2].manual = true;
  assert.equal(decode(s).messages.lapMesgs.at(-1).lapTrigger, "manual");
});


function importedSession(patch = {}, attempts = []) {
  return { ...session(), mode: "Outdoor", pausedMs: 0, pauses: [], attempts,
    trace: [[0, 80, 100, 40, -120], [60, 90, 110, 40.001, -120]], hrCount: 2, hrSum: 170, hrMax: 90,
    imported: { format: "FIT", sourceSamples: 50, ...patch } };
}

test("imported totals prefer recorded overall summaries and never assign original gain to mapped climbs or gaps", () => {
  const s = importedSession({ distanceM: 1234.56, gainM: 123.4, avgHeartRate: 130.4, maxHeartRate: 180.4 }, [
    { startedAt: start + 10000, finishedAt: start + 20000, ascentM: 0.4 },
    { startedAt: start + 30000, finishedAt: start + 40000, ascentM: 0.4 }
  ]);
  const before = JSON.stringify(s), m = decode(s).messages;
  assert.equal(JSON.stringify(s), before);
  assert.equal(m.sessionMesgs[0].totalDistance, 1234.56);
  assert.equal(m.sessionMesgs[0].totalAscent, 123);
  assert.equal(m.sessionMesgs[0].avgHeartRate, 130);
  assert.equal(m.sessionMesgs[0].maxHeartRate, 180);
  assert.deepEqual(m.lapMesgs.map(l => l.totalAscent), [undefined, 0, undefined, 1, undefined]);
  assert.deepEqual(m.lapMesgs.map(l => l.intensity), [undefined, "active", undefined, "active", undefined]);
  assert.deepEqual(m.lapMesgs.map(l => l.lapTrigger), [undefined, "manual", undefined, "manual", "sessionEnd"]);
});

test("imported zeroes stay measured and absent gain is omitted unless a confirmed climb measured it", () => {
  const s = importedSession({ distanceM: 0, gainM: 0 }); s.calorieDelta = 0;
  const m = decode(s).messages;
  assert.equal(m.sessionMesgs[0].totalDistance, 0); assert.equal(m.sessionMesgs[0].totalAscent, 0);
  assert.equal(m.sessionMesgs[0].totalCalories, 0);
  assert.equal(m.lapMesgs.length, 1); assert.equal(m.lapMesgs[0].totalAscent, undefined);
  assert.equal(m.lapMesgs[0].intensity, undefined);
  delete s.imported.gainM;
  assert.equal(decode(s).messages.sessionMesgs[0].totalAscent, undefined);
  s.attempts = [{ startedAt: start, finishedAt: s.finishedAt, ascentM: null }];
  assert.equal(decode(s).messages.sessionMesgs[0].totalAscent, undefined);
  s.attempts[0].ascentM = 0;
  assert.equal(decode(s).messages.sessionMesgs[0].totalAscent, 0);
  s.attempts[0].ascentM = 12.6;
  assert.equal(decode(s).messages.sessionMesgs[0].totalAscent, 13);
});

test("invalid optional imported totals cannot wrap FIT fields or activate import behavior through permissive markers", () => {
  for (const patch of [{ distanceM: 42949672.95 }, { distanceM: "12" }, { distanceM: Infinity },
    { gainM: 65535 }, { gainM: -1 }, { avgHeartRate: 255, maxHeartRate: 0 }]) {
    const m = decode(importedSession(patch)).messages.sessionMesgs[0];
    assert.equal(m.totalDistance, undefined); assert.equal(m.totalAscent, undefined);
  }
  const s = importedSession({ distanceM: 42949672.94, gainM: 65534 }); s.calorieDelta = 65534;
  const m = decode(s).messages.sessionMesgs[0];
  assert.equal(m.totalDistance, 42949672.94); assert.equal(m.totalAscent, 65534); assert.equal(m.totalCalories, 65534);
  s.calorieDelta = 65535; assert.equal(decode(s).messages.sessionMesgs[0].totalCalories, undefined);
  const native = session(), expected = encodeSession(native);
  for (const marker of [true, {}, [], { format: "bad", sourceSamples: 0 }, { format: "FIT", sourceSamples: -1 }, { format: "FIT", sourceSamples: "10" }]) {
    assert.deepEqual(encodeSession({ ...native, imported: marker }), expected);
  }
  const avgOnly = importedSession({ avgHeartRate: 130 });
  assert.equal(decode(avgOnly).messages.sessionMesgs[0].maxHeartRate, undefined);
  const maxOnly = importedSession({ maxHeartRate: 70 });
  assert.equal(decode(maxOnly).messages.sessionMesgs[0].avgHeartRate, undefined);
});

test("real external SDK FIT parses, restores through import transport, and re-exports recorded summaries", () => {
  for (const zero of [false, true]) {
    const encoder = new Encoder();
    const write = (type, values) => encoder.writeMesg({ mesgNum: Profile.MesgNum[type], ...values });
    write("FILE_ID", { type: "activity", manufacturer: "development", product: 1, timeCreated: new Date(start) });
    write("EVENT", { timestamp: new Date(start), event: "timer", eventType: "start" });
    write("RECORD", { timestamp: new Date(start), heartRate: 80, altitude: -10 });
    write("EVENT", { timestamp: new Date(start + 20000), event: "timer", eventType: "stopAll" });
    write("EVENT", { timestamp: new Date(start + 30000), event: "timer", eventType: "start" });
    write("RECORD", { timestamp: new Date(start + 60000), heartRate: 90, altitude: 0 });
    write("EVENT", { timestamp: new Date(start + 60000), event: "timer", eventType: "stopAll" });
    write("SESSION", { startTime: new Date(start), timestamp: new Date(start + 60000), sport: "hiking",
      totalElapsedTime: 60, totalTimerTime: 50, totalDistance: zero ? 0 : 1500.25, totalAscent: zero ? 0 : 100,
      totalCalories: zero ? 0 : 120, avgHeartRate: 130, maxHeartRate: 180 });
    write("ACTIVITY", { timestamp: new Date(start + 60000), event: "activity", eventType: "stop", numSessions: 1 });
    const [raw] = readFit(encoder.close());
    assert.equal(raw.sport, "hiking");
    const { sport, laps, warnings, ...activity } = raw;
    const [restored] = readImports({ activities: [{ ...activity, mode: "Outdoor", traceInterval: 5, sourceSamples: raw.trace.length, attempts: [] }] });
    const saved = JSON.parse(JSON.stringify(restored));
    const m = decode(saved).messages;
    assert.equal(m.sessionMesgs[0].totalDistance, raw.distanceM);
    assert.equal(m.sessionMesgs[0].totalAscent, raw.gainM);
    assert.equal(m.sessionMesgs[0].totalCalories, raw.calories);
    assert.equal(m.sessionMesgs[0].avgHeartRate, raw.avgHeartRate);
    assert.equal(m.sessionMesgs[0].maxHeartRate, raw.maxHeartRate);
    const [again] = readFit(encodeSession(saved));
    assert.equal(again.pausedMs, 10000); assert.equal(again.distanceM, raw.distanceM);
    assert.equal(again.gainM, raw.gainM); assert.equal(again.calories, raw.calories);
  }
});

test("imported GPX isolates unlocated pauses and uses recorded track gap cadence without changing native segments", () => {
  const s = importedSession(); s.traceInterval = 5;
  s.trace = [[0, 100, 0, 40, -120], [5, 110, 1, 40.001, -120], [13, 120, 2, 40.002, -120]];
  assert.equal((encodeGPX(s).match(/<trkseg>/g) || []).length, 2);
  delete s.imported; assert.equal((encodeGPX(s).match(/<trkseg>/g) || []).length, 1);
  s.imported = { format: "TCX", sourceSamples: 3 }; s.pausedMs = 10000; delete s.pauses;
  assert.equal((encodeGPX(s).match(/<trkseg>/g) || []).length, 3);
  delete s.imported; assert.equal((encodeGPX(s).match(/<trkseg>/g) || []).length, 1);
});


function restoreHeartImport(attempt, trace, pauses = []) {
  return readImports({ activities: [{ format: "FIT", mode: "Outdoor", startedAt: start, finishedAt: start + 60000,
    pausedMs: pauses.reduce((sum, p) => sum + p[1] - p[0], 0), pauses, trace, traceInterval: 5, sourceSamples: trace.length,
    attempts: attempt ? [{ startedAt: start, finishedAt: start + 60000, discipline: "rock", system: "YDS", grade: null,
      style: "Attempt", ...attempt }] : [] }] })[0];
}

test("real import mapped lap preserves supplied average with explicit unknown maximum despite lower trace HR", () => {
  const s = restoreHeartImport({ avgHeartRate: 142 }, [[0, 90, null, null, null]]);
  assert.equal(s.attempts[0].avgHeartRate, 142);
  assert.equal(s.attempts[0].maxHeartRate, null);
  assert.equal(s.attempts[0].hrMax, 90);
  const before = JSON.stringify(s);
  const m = decode(JSON.parse(before)).messages;
  assert.equal(m.lapMesgs.length, 1);
  assert.equal(m.lapMesgs[0].avgHeartRate, 142);
  assert.equal(m.lapMesgs[0].maxHeartRate, undefined);
  assert.equal(JSON.stringify(s), before);
});

test("real import mapped lap preserves supplied maximum with explicit unknown average despite higher trace HR", () => {
  const s = restoreHeartImport({ maxHeartRate: 90 }, [[0, 142, null, null, null]]);
  assert.equal(s.attempts[0].avgHeartRate, null);
  assert.equal(s.attempts[0].maxHeartRate, 90);
  assert.equal(s.attempts[0].hrSum, 142);
  const m = decode(JSON.parse(JSON.stringify(s))).messages;
  assert.equal(m.lapMesgs[0].avgHeartRate, undefined);
  assert.equal(m.lapMesgs[0].maxHeartRate, 90);
});

test("imported summaries never promote paused-only trace HR into activity or summary lap measurements", () => {
  const s = restoreHeartImport(null, [[25, 180, null, null, null]], [[start + 20000, start + 30000]]);
  assert.equal(s.hrCount, 0); assert.equal(s.hrMax, null);
  let m = decode(s).messages;
  assert.equal(m.sessionMesgs[0].avgHeartRate, undefined);
  assert.equal(m.sessionMesgs[0].maxHeartRate, undefined);
  assert.equal(m.lapMesgs[0].avgHeartRate, undefined);
  assert.equal(m.lapMesgs[0].maxHeartRate, undefined);
  assert.equal(m.recordMesgs[0].heartRate, 180);
  s.imported.avgHeartRate = 120; s.imported.maxHeartRate = 150;
  m = decode(s).messages;
  assert.equal(m.sessionMesgs[0].avgHeartRate, 120);
  assert.equal(m.sessionMesgs[0].maxHeartRate, 150);
  delete s.imported; m = decode(s).messages;
  assert.equal(m.sessionMesgs[0].avgHeartRate, 180);
  assert.equal(m.sessionMesgs[0].maxHeartRate, 180);
});


test("recorded distance marks use stock FIT distance trigger including a final mark without changing automatic or manual boundaries", () => {
  const s = { ...session(), mode: "Outdoor", pausedMs: 0, pauses: [], attempts: [], travelLaps: [
    travelLap(0, 15000, { manual: false, trigger: "distance", distanceM: 100.5, motion: { samples: 2 } }),
    travelLap(15000, 30000, { phase: "descent", manual: false, distanceM: 50 }),
    travelLap(30000, 45000, { phase: "approach", manual: true, distanceM: 25 }),
    travelLap(45000, 60000, { phase: "descent", manual: false, trigger: "distance", distanceM: 101 })
  ] };
  const before = JSON.stringify(s), m = decode(s).messages;
  assert.deepEqual(m.lapMesgs.map(lap => lap.lapTrigger), ["distance", undefined, "manual", "distance"]);
  assert.deepEqual(m.lapMesgs.map(lap => lap.totalDistance), [100.5, 50, 25, 101]);
  assert.equal(m.sessionMesgs[0].totalAscent, 0);
  assert.ok(m.lapMesgs.every(lap => lap.totalAscent === undefined));
  assert.equal(JSON.stringify(s), before);
});


test("real recorded GPS distance crossing exports a final SDK distance lap with valid CRC", () => {
  const s = createSession("Outdoor", start); s.mountain = true; setPhase(s, "approach", start);
  let marked = null;
  for (let i = 0; i < 3; i++) {
    const previous = s.phaseStats.approach?.distanceM || 0;
    recordTrace(s, start + i * 5000, { point: { lat: 40, lon: -120 + i * 0.0006 } });
    marked = markDistanceLap(s, start + i * 5000, 100, previous);
  }
  assert.ok(marked); assert.equal(marked.trigger, "distance");
  finishSession(s, start + 10000);
  const m = decode(s).messages;
  assert.equal(m.lapMesgs.length, 1); assert.equal(m.lapMesgs[0].lapTrigger, "distance");
  assert.ok(Math.abs(m.lapMesgs[0].totalDistance - marked.distanceM) < 0.01);
  assert.equal(m.lapMesgs[0].totalTimerTime, 10); assert.equal(m.lapMesgs[0].totalAscent, undefined);
});


test("native Mountain FIT uses only measured known phase distances, preserving zero and imported priority", () => {
  const s = { ...session(), mode: "Outdoor", mountain: true, pausedMs: 0, attempts: [],
    phaseStats: { approach: { gpsCount: 2, distanceM: 12.34 }, descent: { gpsCount: 1, distanceM: 7.89 },
      rest: { gpsCount: 1, distanceM: 0 }, climb: { gpsCount: 0, distanceM: 999 },
      prep: { gpsCount: 1, distanceM: null }, unknown: { gpsCount: 100, distanceM: 1000 } } };
  for (const distance3D of [undefined, false, true]) {
    s.distance3D = distance3D;
    assert.equal(decode(s).messages.sessionMesgs[0].totalDistance, 20.23);
  }
  s.trace = [[0, null, null, 40, -120], [60, null, null, 41, -121]];
  assert.equal(decode(s).messages.sessionMesgs[0].totalDistance, 20.23, "trace never supplies summary distance");
  s.imported = { format: "FIT", sourceSamples: 2, distanceM: 0 };
  assert.equal(decode(s).messages.sessionMesgs[0].totalDistance, 0);
  delete s.imported;
  s.phaseStats = { descent: { gpsCount: 1, distanceM: 0 } };
  assert.equal(decode(s).messages.sessionMesgs[0].totalDistance, 0);
  for (const invalid of [null, undefined, -1, NaN, Infinity, 42949672.95, 1e100]) {
    s.phaseStats.descent.distanceM = invalid;
    assert.equal(decode(s).messages.sessionMesgs[0].totalDistance, undefined);
  }
  s.phaseStats = { approach: { gpsCount: 1, distanceM: 30000000 }, descent: { gpsCount: 1, distanceM: 30000000 } };
  assert.equal(decode(s).messages.sessionMesgs[0].totalDistance, undefined, "sum cannot wrap the FIT field");
  s.phaseStats = { approach: { gpsCount: 0, distanceM: 0 }, descent: { distanceM: 100 } };
  assert.equal(decode(s).messages.sessionMesgs[0].totalDistance, undefined);
});

test("phase distance additions leave native non-Mountain FIT byte-equivalent", () => {
  for (const mode of [undefined, "Outdoor", "Indoor", "Boulder", "Hangboard"]) {
    const s = mode === "Hangboard" ? hangboardSession() : { ...session(), mode };
    const before = encodeSession(s);
    s.distance3D = true;
    s.mountain = mode !== "Outdoor";
    s.phaseStats = { approach: { gpsCount: 10, distanceM: 555 }, descent: { gpsCount: 10, distanceM: 555 } };
    assert.deepEqual(encodeSession(s), before);
  }
});


test("real Mountain 3D distance mark retains measured lap distance and SDK distance trigger", () => {
  const s = createSession("Outdoor", start, { discipline: "rock" });
  s.mountain = true;
  s.distance3D = true;
  setPhase(s, "approach", start + 1000);
  for (const [seconds, lon, altitude] of [[1, -120, 100], [6, -119.9994, 105], [11, -119.9988, 110]]) {
    const at = start + seconds * 1000;
    const previous = s.phaseStats.approach?.distanceM || 0;
    recordTrace(s, at, { altitude, altAt: at, fixAt: at, point: { lat: 40, lon } });
    const lap = markDistanceLap(s, at, 100, previous);
    assert.equal(Boolean(lap), seconds === 11);
  }
  assert.equal(s.phaseStats.approach.distance3DCount, 2);
  assert.ok(s.phaseStats.approach.distanceM > s.phaseStats.approach.horizontalM);
  finishSession(s, start + 16000);
  const { messages } = decode(s);
  const marked = messages.lapMesgs.find(lap => lap.timestamp.getTime() === start + 11000);
  assert.equal(marked.lapTrigger, "distance");
  assert.ok(Math.abs(marked.totalDistance - s.travelLaps[0].distanceM) < 0.01);
  assert.equal(marked.totalAscent, undefined);
  assert.ok(Math.abs(messages.sessionMesgs[0].totalDistance - s.phaseStats.approach.distanceM) < 0.01);
});

test("FIT climbing splits preserve exact grades, results, falls and paused attempt time", () => {
  const attempts = [["V", "V5"], ["YDS", "5.10a"], ["Font", "6B+"], ["French", "6b+"], ["Ice", "WI3"]]
    .map(([system, grade], i) => ({ system, grade, send: i !== 0, falls: i === 0 ? 2 : 0,
      startedAt: start + i * 10000, finishedAt: start + i * 10000 + 9000 }));
  const { messages } = decode({ ...session(), mode: "Outdoor", attempts, pausedMs: 2000, pauses: [[start + 1000, start + 3000]] });
  const splits = messages.splitMesgs;
  assert.equal(splits.length, 5);
  assert.equal(splits[0].splitType, "climbActive");
  assert.equal(splits[0].totalTimerTime, 7);
  assert.equal(splits[0].totalElapsedTime, 9);
  assert.equal(splits[0].startTime.getTime(), start);
  assert.equal(splits[0].endTime.getTime(), start + 9000);
  assert.equal(splits[0].climbGradeVermin, "v5");
  assert.equal(splits[0].climbSend, 0);
  assert.equal(splits[0].status, "climbAttempted");
  assert.equal(splits[0].numFalls, 2);
  assert.equal(splits[1].climbSend, 1);
  assert.equal(splits[1].status, "climbCompleted");
  assert.equal(splits[1].numFalls, 0);
  assert.equal(splits[1].climbGradeYds, "510a");
  assert.equal(splits[2].climbGradeFont, "6bPlus");
  assert.equal(splits[3].climbGradeFrench, "6bPlus");
  assert.equal(splits[4].climbGradeValue, undefined);
  assert.equal(splits[4].climbGradingScale, undefined);
  assert.equal(decode(session()).messages.splitMesgs, undefined);
  assert.equal(decode({ ...session(), attempts, pausedMs: 0, imported: { format: "FIT", sourceSamples: 2 } }).messages.splitMesgs, undefined);
});
