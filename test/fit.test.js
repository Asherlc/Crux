import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { Decoder, Stream } from "@garmin/fitsdk";
import { encodeSession, encodeGPX, decodeVoiceMemo } from "../.tools/fit.js";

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
