import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import JSZip from "jszip";
import vm from "node:vm";
import { Decoder, Stream } from "@garmin/fitsdk";
import { encodeSession, encodeGPX, decodeVoiceMemo } from "../.tools/fit.js";
import { bulkSessions, encodeTCX, exportZip, mountBulk } from "../.tools/bulk.js";

const start = Date.UTC(2026, 11, 18, 12);
const session = () => ({ mode: "Outdoor", startedAt: start, finishedAt: start + 120000,
  phase: "finished", pausedMs: 10000, pauses: [[start + 20000, start + 30000]], attempts: [],
  trace: [[0, 120, -32, -45, -180], [10, 125, -30, -45, 180], [25, 254, 500, 46, 120],
    [30, 140, -20, -45.1, -120], [35, 135, -21, null, null], [40, null, null, null, null],
    [50, 130, -22, -45.2, -120], [120, 110, -23, -45.3, -120]] });

function fit(bytes) {
  const decoder = new Decoder(Stream.fromByteArray(bytes));
  assert.ok(decoder.isFIT());
  assert.ok(decoder.checkIntegrity());
  const { messages, errors } = decoder.read();
  assert.deepEqual(errors, []);
  return messages;
}

test("bulk wrapper is exact, bounded and never accepts history entries as sessions", async () => {
  for (const bad of [null, [], {}, { sessions: [] }, { sessions: [session()], extra: true },
    { sessions: Array(101).fill(session()) }]) assert.throws(() => bulkSessions(bad));
  assert.equal(bulkSessions({ sessions: Array(100).fill(session()) }).length, 100);
  assert.throws(() => bulkSessions({ sessions: [{ notes: "x".repeat(16 * 1024 * 1024) }] }), /16 MiB/);
  const result = await exportZip({ sessions: [{ session: session(), edits: {} }] }, "fit");
  assert.equal(result.count, 0);
  assert.equal(result.bytes, null);
  assert.match(result.skipped[0].reason, /timestamps/);
});

test("real ZIP keeps unique safe slot filenames and exact existing FIT/GPX encoding", async () => {
  const s = session();
  s.name = "../../unsafe<&>";
  const payload = { sessions: [s, s] };
  const result = await exportZip(payload, "fit");
  assert.equal(result.count, 2);
  assert.deepEqual(result.skipped, []);
  const zip = await JSZip.loadAsync(result.bytes);
  const names = Object.keys(zip.files);
  assert.equal(names.length, 2);
  assert.notEqual(names[0], names[1]);
  for (const name of names) {
    assert.match(name, /^Crux-00[12]-[\w-]+\.fit$/);
    const bytes = await zip.file(name).async("uint8array");
    assert.deepEqual(bytes, encodeSession(s));
    const messages = fit(bytes);
    assert.equal(messages.sessionMesgs[0].totalTimerTime, 110);
    assert.equal(messages.recordMesgs.length, s.trace.length);
  }
  const gpx = await exportZip(payload, "gpx", [1]);
  const archive = await JSZip.loadAsync(gpx.bytes);
  assert.equal(Object.keys(archive.files).length, 1);
  assert.equal(await archive.file(Object.keys(archive.files)[0]).async("string"), encodeGPX(s));
});

test("TCX follows v2 order with Other sport, active time, signed recorded values and split tracks", () => {
  const s = session();
  s.journal = { notes: "A & B <script>\u0000 雪 🧗", routes: { 2: { name: "Route & ridge", notes: "Careful <here>" } } };
  s.attempts = [{ routeIndex: 2, beta: "Use left & right", grade: "5.10a", style: "Flash" }];
  const tcx = encodeTCX(s);
  assert.match(tcx, /xmlns="http:\/\/www.garmin.com\/xmlschemas\/TrainingCenterDatabase\/v2"/);
  assert.match(tcx, /<Activity Sport="Other"><Id>.*<Lap StartTime=/);
  assert.match(tcx, /<TotalTimeSeconds>110<\/TotalTimeSeconds><DistanceMeters>0<\/DistanceMeters><Calories>0<\/Calories>/);
  assert.match(tcx, /<Intensity>Active<\/Intensity><TriggerMethod>Manual<\/TriggerMethod><Track>/);
  assert.match(tcx, /<Time>[^<]+<\/Time><Position><LatitudeDegrees>-45<\/LatitudeDegrees><LongitudeDegrees>-180<\/LongitudeDegrees><\/Position><AltitudeMeters>-32<\/AltitudeMeters><HeartRateBpm><Value>120<\/Value>/);
  const tracks = Array.from(tcx.matchAll(/<Track>([\s\S]*?)<\/Track>/g), match => match[1]);
  assert.deepEqual(tracks.map(track => Array.from(track.matchAll(/<Time>([^<]+)<\/Time>/g), match => Date.parse(match[1]) - start)),
    [[0, 10000], [30000], [35000], [50000], [120000]]);
  assert.ok(!tcx.includes("<Value>254</Value>"), "paused sample omitted");
  assert.ok(!tcx.includes("<AltitudeMeters>500</AltitudeMeters>"));
  assert.match(tcx, /A &amp; B &lt;script&gt; 雪 🧗/);
  assert.match(tcx, /Route &amp; ridge/);
  assert.match(tcx, /Careful &lt;here&gt;/);
  assert.match(tcx, /Use left &amp; right/);
  assert.ok(!tcx.includes("\u0000"));
  assert.match(tcx, /Distance is unmeasured/);
  assert.match(tcx, /Calories are unmeasured/);
  assert.ok(tcx.indexOf("<Notes>") > tcx.lastIndexOf("</Track>"));
});

test("TCX preserves measured zeroes, HR-only legacy and no fabricated samples", async () => {
  const s = { ...session(), trace: [[0, 130, null, null, null], [120, 140, null, null, null]],
    phaseStats: { approach: { gpsCount: 2, distanceM: 0 }, climb: { gpsCount: 0, distanceM: 999 } }, calorieDelta: 0 };
  let tcx = encodeTCX(s);
  assert.match(tcx, /<DistanceMeters>0<\/DistanceMeters><Calories>0<\/Calories>/);
  assert.ok(!tcx.includes("unmeasured"));
  assert.ok(!tcx.includes("<Position>"));
  assert.match(tcx, /<AverageHeartRateBpm><Value>135/);
  delete s.trace;
  s.hrCount = 2; s.hrSum = 270; s.hrMax = 140;
  tcx = encodeTCX(s);
  assert.ok(!tcx.includes("<Trackpoint>"));
  assert.match(tcx, /<AverageHeartRateBpm><Value>135/);
  assert.match(tcx, /<MaximumHeartRateBpm><Value>140/);
  const result = await exportZip({ sessions: [s] }, "tcx");
  const zip = await JSZip.loadAsync(result.bytes);
  assert.equal(await zip.file(Object.keys(zip.files)[0]).async("string"), tcx);
  assert.throws(() => encodeTCX({ ...s, phase: "paused" }), /completed/);
});

test("ZIP reports skipped reasons, rejects bad selections and never silently changes formats", async () => {
  const noGPS = { ...session(), trace: [] };
  const payload = { sessions: [session(), noGPS, { ...session(), phase: "climb" }, null] };
  const result = await exportZip(payload, "gpx");
  assert.equal(result.selected, 4);
  assert.equal(result.count, 1);
  assert.deepEqual(result.skipped.map(item => item.index), [1, 2, 3]);
  assert.match(result.skipped[0].reason, /No recorded GPS/);
  assert.match(result.skipped[1].reason, /completed/);
  assert.match(result.skipped[2].reason, /object/);
  for (const indices of [[], [0, 0], [-1], [4], ["0"]]) await assert.rejects(exportZip(payload, "fit", indices), /Select/);
  await assert.rejects(exportZip(payload, "csv"), /Choose/);
  const large = await exportZip({ sessions: [{ ...session(), notes: "x".repeat(2 * 1024 * 1024) }] }, "fit");
  assert.match(large.skipped[0].reason, /2 MiB/);
  let calls = 0;
  await assert.rejects(exportZip({ sessions: [session(), session()] }, "fit", undefined, () => ++calls < 2), /cancelled/);
});

function dom(mount = true) {
  const elements = new Map();
  const make = tag => ({ tag, children: [], hidden: true, value: "", style: {}, handlers: {},
    addEventListener(name, callback) { (this.handlers[name] ||= []).push(callback); },
    emit(name) {
      let result;
      for (const callback of this.handlers[name] || []) result = callback();
      return result;
    },
    removeAttribute(name) { delete this[name]; },
    replaceChildren(...children) { this.children = children; },
    append(...children) { this.children.push(...children); },
    querySelectorAll(tag) { return this.children.flatMap(child => [child, ...child.querySelectorAll(tag)]).filter(child => child.tag === tag); }
  });
  const document = { querySelector(selector) { if (!elements.has(selector)) elements.set(selector, make(selector)); return elements.get(selector); }, createElement: make };
  const input = document.querySelector('textarea');
  const status = document.querySelector('#status');
  const blobs = new Map(), revoked = [];
  const URL = { createObjectURL(blob) { const url = 'blob:' + blobs.size; blobs.set(url, blob); return url; }, revokeObjectURL(url) { revoked.push(url); } };
  let clears = 0;
  const invalidate = mount ? mountBulk({ document, input, status, URL, Blob, clearDownloads: () => { clears++; } }) : () => {};
  return { document, input, status, blobs, revoked, invalidate, URL, clears: () => clears,
    get: selector => document.querySelector(selector), boxes: () => document.querySelector('#bulk-list').querySelectorAll('input') };
}

test("native bulk selection exports only requested subset on demand and revokes URLs", async () => {
  const ui = dom();
  assert.equal(ui.blobs.size, 0);
  ui.input.value = JSON.stringify({ sessions: [session(), session()] });
  ui.get('#bulk-format').value = 'tcx';
  ui.get('#review-bulk').emit('click');
  assert.equal(ui.blobs.size, 0, 'review does not generate files');
  assert.equal(ui.boxes().length, 2);
  ui.get('#bulk-none').emit('click');
  assert.ok(ui.boxes().every(box => !box.checked));
  await ui.get('#create-zip').emit('click');
  assert.match(ui.status.textContent, /Select/);
  ui.get('#bulk-all').emit('click');
  assert.ok(ui.boxes().every(box => box.checked));
  ui.boxes()[0].checked = false;
  ui.boxes()[0].emit('change');
  await ui.get('#create-zip').emit('click');
  assert.match(ui.status.textContent, /1 of 1 session exported. 0 skipped/);
  const link = ui.get('#download-zip');
  const first = link.href;
  const zip = await JSZip.loadAsync(await ui.blobs.get(first).arrayBuffer());
  assert.equal(Object.keys(zip.files).length, 1);
  assert.match(Object.keys(zip.files)[0], /^Crux-002-.*\.tcx$/);
  ui.get('#bulk-format').emit('change');
  assert.ok(ui.revoked.includes(first));
  assert.equal(link.hidden, true);
  assert.equal(link.href, undefined);
  await ui.get('#create-zip').emit('click');
  const second = link.href;
  ui.input.emit('input');
  assert.ok(ui.revoked.includes(second));
  assert.equal(ui.boxes().length, 0);
  await ui.get('#create-zip').emit('click');
  assert.match(ui.status.textContent, /Review/);
});

test("pending ZIP is discarded on input, retry or pagehide invalidation", async () => {
  for (const cancel of [ui => ui.input.emit('input'), ui => ui.invalidate(), ui => ui.get('#review-bulk').emit('click')]) {
    const ui = dom();
    ui.input.value = JSON.stringify({ sessions: Array(5).fill(session()) });
    ui.get('#bulk-format').value = 'fit';
    ui.get('#review-bulk').emit('click');
    const pending = ui.get('#create-zip').emit('click');
    cancel(ui);
    await pending;
    assert.equal(ui.get('#download-zip').hidden, true);
    assert.equal(ui.blobs.size, 0);
  }
  const ui = dom();
  ui.input.value = JSON.stringify({ sessions: [session()] });
  ui.get('#bulk-format').value = 'gpx';
  ui.get('#review-bulk').emit('click');
  const pending = ui.get('#create-zip').emit('click');
  ui.input.value = 'changed without input event';
  await pending;
  assert.equal(ui.blobs.size, 0);
  await ui.get('#create-zip').emit('click');
  assert.match(ui.status.textContent, /Review/);
});

test("offline entry keeps legacy selectors, TCX controls, no external scripts and both licenses", () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const html = read('.tools/fit.html');
  for (const id of ['create-fit', 'download', 'create-gpx', 'download-gpx', 'create-opus', 'memo-audio', 'create-tcx', 'download-tcx', 'create-zip', 'download-zip']) assert.ok(html.includes('id="' + id + '"'));
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(html, /<script[^>]+src=/);
  assert.match(html, /recorded location, pins, notes, climb beta and heart rate/);
  const source = read('.tools/build-fit.js');
  assert.match(source, /node_modules\/jszip\/LICENSE.markdown/);
  assert.match(source, /node_modules\/@garmin\/fitsdk\/LICENSE.txt/);
  assert.match(source, /pagehide", clearAll/);
  assert.match(source, /function clearAll\(\).*cancelBulk/);
});

test("real offline entry prepares single TCX and cancels pending ZIP on single retry and pagehide", async () => {
  const source = readFileSync(new URL('../.tools/build-fit.js', import.meta.url), 'utf8')
    .match(/contents: `([\s\S]*?)`, resolveDir/)[1].replace(/^import[^\n]*\n/, '');
  const ui = dom(false);
  ui.get('#memo-audio').pause = () => {};
  ui.get('#memo-audio').load = () => {};
  const windowEvents = {};
  vm.runInNewContext(source, { document: ui.document, URL: ui.URL, Blob, encodeTCX, encodeSession, encodeGPX, decodeVoiceMemo, mountBulk, TextEncoder,
    window: { addEventListener: (name, callback) => { windowEvents[name] = callback; } } });
  ui.input.value = JSON.stringify(session());
  ui.get('#create-tcx').emit('click');
  const link = ui.get('#download-tcx');
  assert.equal(link.hidden, false, ui.status.textContent);
  const first = link.href;
  assert.equal(await ui.blobs.get(first).text(), encodeTCX(session()));
  ui.get('#create-tcx').emit('click');
  assert.ok(ui.revoked.includes(first));
  const second = link.href;
  ui.input.emit('input');
  assert.ok(ui.revoked.includes(second));
  assert.equal(link.hidden, true);
  ui.input.value = JSON.stringify({ sessions: Array(5).fill(session()) });
  ui.get('#bulk-format').value = 'fit';
  ui.get('#review-bulk').emit('click');
  let pending = ui.get('#create-zip').emit('click');
  ui.get('#create-fit').emit('click');
  await pending;
  assert.equal(ui.get('#download-zip').hidden, true);
  ui.get('#review-bulk').emit('click');
  pending = ui.get('#create-zip').emit('click');
  windowEvents.pagehide();
  await pending;
  assert.equal(ui.get('#download-zip').hidden, true);
  ui.input.value = JSON.stringify(session());
  ui.get('#create-tcx').emit('click');
  const last = link.href;
  windowEvents.pagehide();
  assert.ok(ui.revoked.includes(last));
  assert.equal(link.hidden, true);
});

test("UTF-8 byte limits reject real multibyte JSON at session, bulk and single-input boundaries", async () => {
  const s = { ...session(), notes: '雪'.repeat(Math.floor(2 * 1024 * 1024 / 3) + 1) };
  const raw = JSON.stringify(s);
  assert.ok(raw.length < 2 * 1024 * 1024);
  assert.ok(Buffer.byteLength(raw, 'utf8') > 2 * 1024 * 1024);
  const result = await exportZip({ sessions: [s] }, 'fit');
  assert.equal(result.count, 0);
  assert.match(result.skipped[0].reason, /2 MiB/);
  const payload = { sessions: Array(9).fill(s) };
  const bulk = JSON.stringify(payload);
  assert.ok(bulk.length < 16 * 1024 * 1024);
  assert.ok(Buffer.byteLength(bulk, 'utf8') > 16 * 1024 * 1024);
  assert.throws(() => bulkSessions(payload), /16 MiB/);
  const ui = dom();
  ui.input.value = bulk;
  ui.get('#review-bulk').emit('click');
  assert.match(ui.status.textContent, /16 MiB/);
  const source = readFileSync(new URL('../.tools/build-fit.js', import.meta.url), 'utf8')
    .match(/contents: `([\s\S]*?)`, resolveDir/)[1].replace(/^import[^\n]*\n/, '');
  const single = dom(false);
  single.get('#memo-audio').pause = () => {};
  single.get('#memo-audio').load = () => {};
  vm.runInNewContext(source, { document: single.document, URL: single.URL, Blob, TextEncoder, encodeTCX, encodeSession, encodeGPX, decodeVoiceMemo, mountBulk,
    window: { addEventListener() {} } });
  single.input.value = JSON.stringify({ ...session(), notes: '雪'.repeat(Math.floor(16 * 1024 * 1024 / 3) + 1) });
  assert.ok(single.input.value.length < 16 * 1024 * 1024);
  single.get('#create-fit').emit('click');
  assert.match(single.status.textContent, /16 MiB/);
  assert.equal(single.blobs.size, 0);
});

test("single-session wording and selection changes clear obsolete ZIP status", async () => {
  const ui = dom();
  ui.input.value = JSON.stringify({ sessions: [session()] });
  ui.get('#bulk-format').value = 'fit';
  ui.get('#review-bulk').emit('click');
  assert.match(ui.status.textContent, /^1 session listed/);
  await ui.get('#create-zip').emit('click');
  assert.match(ui.status.textContent, /^1 of 1 session exported/);
  ui.get('#bulk-none').emit('click');
  assert.doesNotMatch(ui.status.textContent, /exported|Preparing/);
  ui.get('#bulk-all').emit('click');
  const pending = ui.get('#create-zip').emit('click');
  assert.match(ui.status.textContent, /Preparing/);
  ui.get('#bulk-format').emit('change');
  const status = ui.status.textContent;
  await pending;
  assert.equal(ui.status.textContent, status);
  assert.doesNotMatch(status, /exported|Preparing/);
  ui.input.value = '';
  ui.input.emit('input');
  assert.equal(ui.status.textContent, 'Ready to convert.');
});


test("imported TCX retains original totals, zeroes and independent HR while keeping format-specific ranges", () => {
  const s = session(); s.imported = { format: "FIT", sourceSamples: 500, distanceM: 50000000.25, gainM: 120,
    avgHeartRate: 100, maxHeartRate: 180 }; s.calorieDelta = 65535;
  s.hrCount = 1; s.hrSum = 140; s.hrMax = 140;
  let tcx = encodeTCX(s);
  assert.match(tcx, /<DistanceMeters>50000000.25<\/DistanceMeters><Calories>65535<\/Calories>/);
  assert.match(tcx, /<AverageHeartRateBpm><Value>100/); assert.match(tcx, /<MaximumHeartRateBpm><Value>180/);
  assert.match(tcx, /Distance is the original recorded activity total/);
  const fitSummary = fit(encodeSession(s)).sessionMesgs[0];
  assert.equal(fitSummary.totalDistance, undefined); assert.equal(fitSummary.totalCalories, undefined);
  s.imported.distanceM = 0; s.calorieDelta = 0;
  tcx = encodeTCX(s); assert.match(tcx, /<DistanceMeters>0<\/DistanceMeters><Calories>0<\/Calories>/);
  assert.ok(!tcx.includes('unmeasured'));
  delete s.imported.distanceM; delete s.calorieDelta;
  tcx = encodeTCX(s); assert.match(tcx, /Distance is unmeasured/); assert.match(tcx, /Calories are unmeasured/);
  s.imported.avgHeartRate = 200; delete s.imported.maxHeartRate;
  tcx = encodeTCX(s); assert.match(tcx, /<AverageHeartRateBpm><Value>200/); assert.ok(!tcx.includes('<MaximumHeartRateBpm>'));
});

test("imported TCX avoids all unlocated pause bridges and follows trackModel gap cadence only for imports", async () => {
  const s = session(); s.traceInterval = 5; s.pausedMs = 0; s.pauses = [];
  s.trace = [[0, 100, 0, 40, -120], [5, 110, 1, 40.001, -120], [13, 120, 2, 40.002, -120]];
  const native = encodeTCX(s);
  assert.equal((native.match(/<Track>/g) || []).length, 1);
  s.imported = { format: "TCX", sourceSamples: 3 };
  assert.equal((encodeTCX(s).match(/<Track>/g) || []).length, 2);
  s.pausedMs = 10000; delete s.pauses;
  assert.equal((encodeTCX(s).match(/<Track>/g) || []).length, 3);
  const result = await exportZip({ sessions: [s] }, 'tcx');
  const zip = await JSZip.loadAsync(result.bytes);
  const exported = await zip.file(Object.keys(zip.files)[0]).async('string');
  assert.equal(exported, encodeTCX(s));
  delete s.imported; assert.equal((encodeTCX(s).match(/<Track>/g) || []).length, 1);
});


test("TCX shares measured Mountain phase sums, preserves large values and documents enabled 3D fallback", () => {
  const s = { ...session(), mountain: true, distance3D: true,
    phaseStats: { approach: { gpsCount: 2, distanceM: 10.25 }, descent: { gpsCount: 2, distanceM: 20.5 },
      climb: { gpsCount: 0, distanceM: 999 }, rest: { gpsCount: 1, distanceM: null },
      unknown: { gpsCount: 1, distanceM: 999 } } };
  assert.match(encodeTCX(s), /<DistanceMeters>30.75<\/DistanceMeters>/);
  assert.match(encodeTCX(s), /3D travel distance.*horizontal fallback/);
  assert.equal(fit(encodeSession(s)).sessionMesgs[0].totalDistance, 30.75);
  s.distance3D = false;
  assert.ok(!encodeTCX(s).includes("3D travel"));
  assert.equal(fit(encodeSession(s)).sessionMesgs[0].totalDistance, 30.75);
  s.phaseStats = { approach: { gpsCount: 1, distanceM: 0 } };
  assert.match(encodeTCX(s), /<DistanceMeters>0<\/DistanceMeters>/);
  assert.ok(!encodeTCX(s).includes("Distance is unmeasured"));
  s.phaseStats.approach.distanceM = 50000000;
  assert.match(encodeTCX(s), /<DistanceMeters>50000000<\/DistanceMeters>/);
  assert.equal(fit(encodeSession(s)).sessionMesgs[0].totalDistance, undefined);
  s.imported = { format: "TCX", sourceSamples: 0, distanceM: 4.5 };
  assert.match(encodeTCX(s), /<DistanceMeters>4.5<\/DistanceMeters>/);
  assert.equal(fit(encodeSession(s)).sessionMesgs[0].totalDistance, 4.5);
  delete s.imported;
  for (const distanceM of [null, undefined, -1, NaN, Infinity]) {
    s.phaseStats = { approach: { gpsCount: 1, distanceM }, descent: { gpsCount: 0, distanceM: 999 } };
    assert.match(encodeTCX(s), /Distance is unmeasured/);
  }
});
