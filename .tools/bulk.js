import JSZip from "jszip";
import { encodeSession, encodeGPX, importedSummary } from "./fit.js";
import { validFix } from "../common/outdoor.js";

const MAX_JSON = 16 * 1024 * 1024;
const formats = { fit: encodeSession, gpx: encodeGPX, tcx: encodeTCX };
function check(ok, message) { if (!ok) throw new Error(message); }
const object = value => value && typeof value === "object" && !Array.isArray(value);
const measured = value => Number.isFinite(value) && value >= 0;
const date = ms => new Date(ms).toISOString();
const xml = value => String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
  .replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g, value => value.length === 2 ? value : "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export function bulkSessions(payload) {
  check(object(payload) && Object.keys(payload).length === 1 && Array.isArray(payload.sessions), "Bulk JSON must contain only a sessions array");
  check(payload.sessions.length >= 1 && payload.sessions.length <= 100, "Choose 1–100 sessions");
  check(new TextEncoder().encode(JSON.stringify(payload)).byteLength <= MAX_JSON, "Bulk JSON exceeds 16 MiB");
  return payload.sessions;
}

// The stock FIT encoder remains the authority for completed-session validation.
// TCX uses one summary lap, with separate tracks for observed sample segments.
export function encodeTCX(session) {
  encodeSession(session);
  const pauses = session.pauses || [];
  const isImported = importedSummary(session, false);
  const unlocated = isImported && session.pausedMs > 0 && session.pauses === undefined;
  const gap = isImported ? (Number.isFinite(session.traceInterval) && session.traceInterval > 0 ? session.traceInterval : 5) * 1500 :
    Math.max(30, Number.isFinite(session.traceInterval) && session.traceInterval >= 1 && session.traceInterval <= 86400 ? session.traceInterval * 3 : 30) * 1000;
  const tracks = [];
  const hr = [];
  let points = [], previous = null, previousFix = null, pauseIndex = 0;
  const flush = () => { if (points.length) tracks.push("<Track>" + points.join("") + "</Track>"); points = []; };
  for (const row of session.trace || []) {
    const at = session.startedAt + row[0] * 1000;
    while (pauseIndex < pauses.length && pauses[pauseIndex][1] <= at) pauseIndex++;
    const pause = pauses[pauseIndex];
    if (pause && at >= pause[0] && at < pause[1]) { flush(); previous = null; previousFix = null; continue; }
    const fix = row[3] !== null && validFix({ lat: row[3], lon: row[4] });
    const hasSample = fix || row[1] !== null || row[2] !== null;
    const crossedPause = pauseIndex > 0 && previous !== null && pauses[pauseIndex - 1][0] >= previous;
    if (!hasSample) { flush(); previous = null; previousFix = null; continue; }
    if (previous !== null && (unlocated || at - previous > gap || crossedPause || fix !== previousFix)) flush();
    let point = "<Trackpoint><Time>" + date(at) + "</Time>";
    if (fix) point += "<Position><LatitudeDegrees>" + row[3] + "</LatitudeDegrees><LongitudeDegrees>" + (row[4] === 180 ? -180 : row[4]) + "</LongitudeDegrees></Position>";
    if (row[2] !== null) point += "<AltitudeMeters>" + row[2] + "</AltitudeMeters>";
    if (row[1] !== null) {
      point += "<HeartRateBpm><Value>" + Math.round(row[1]) + "</Value></HeartRateBpm>";
      hr.push(row[1]);
    }
    points.push(point + "</Trackpoint>");
    previous = at;
    previousFix = fix;
  }
  flush();
  const distances = ['approach', 'prep', 'rest', 'climb', 'descent'].map(phase => session.phaseStats?.[phase])
    .filter(stats => stats && stats.gpsCount > 0 && measured(stats.distanceM)).map(stats => stats.distanceM);
  const average = session.hrCount > 0 ? session.hrSum / session.hrCount : hr.length ? hr.reduce((a, b) => a + b, 0) / hr.length : null;
  const maximum = session.hrMax ?? (hr.length ? hr.reduce((a, b) => Math.max(a, b), 0) : null);
  const imported = importedSummary(session, false, average, maximum);
  const distance = imported?.distanceM ?? (distances.length ? distances.reduce((a, b) => a + b, 0) : null);
  const calories = measured(session.calorieDelta) && Math.round(session.calorieDelta) <= 65535 ? Math.round(session.calorieDelta) : null;
  const heart = (tag, value) => value === null ? "" : "<" + tag + "><Value>" + Math.round(value) + "</Value></" + tag + ">";
  const notes = ["Crux recorded activity. Sport Other."];
  if (distance === null) notes.push("Distance is unmeasured. TCX requires DistanceMeters 0.");
  else notes.push(imported?.distanceM !== undefined ? "Distance is the original recorded activity total." : "Distance is the available recorded phase sum.");
  if (calories === null) notes.push("Calories are unmeasured. TCX requires Calories 0.");
  const addText = value => { if (typeof value === "string" && value.trim()) notes.push(value.slice(0, 10000)); };
  addText(session.name);
  addText(session.journal?.notes);
  addText(session.notes);
  session.attempts.forEach((attempt, index) => {
    notes.push("Climb " + (index + 1));
    const route = session.journal?.routes?.[attempt.routeIndex];
    for (const value of [route?.name, route?.notes, attempt.routeName, attempt.grade, attempt.style, attempt.beta]) addText(value);
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="Other"><Id>' + date(session.startedAt) + '</Id><Lap StartTime="' + date(session.startedAt) + '"><TotalTimeSeconds>' +
    ((session.finishedAt - session.startedAt - (session.pausedMs || 0)) / 1000) + '</TotalTimeSeconds><DistanceMeters>' + (distance ?? 0) + '</DistanceMeters><Calories>' + (calories ?? 0) + '</Calories>' + heart('AverageHeartRateBpm', imported ? imported.avg : average) + heart('MaximumHeartRateBpm', imported ? imported.max : maximum) + '<Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod>' + tracks.join("") + '<Notes>' + xml(notes.join("\n")) + '</Notes></Lap></Activity></Activities></TrainingCenterDatabase>';
}

export async function exportZip(payload, format, indices, isCurrent = () => true) {
  const sessions = bulkSessions(payload);
  check(Object.hasOwn(formats, format), "Choose FIT, TCX or GPX");
  const selected = indices === undefined ? sessions.map((_, index) => index) : indices;
  check(Array.isArray(selected) && selected.length > 0 && selected.length <= sessions.length &&
    new Set(selected).size === selected.length && selected.every(index => Number.isInteger(index) && index >= 0 && index < sessions.length), "Select at least one session without duplicate slots");
  const zip = new JSZip();
  const skipped = [];
  let count = 0, size = 0;
  for (const index of selected) {
    check(isCurrent(), "Export cancelled");
    try {
      const session = sessions[index];
      check(object(session), "Expected a finished session object");
      check(new TextEncoder().encode(JSON.stringify(session)).byteLength <= 2 * 1024 * 1024, "Session exceeds 2 MiB");
      const data = formats[format](session);
      const length = typeof data === "string" ? new TextEncoder().encode(data).length : data.byteLength;
      check(size + length <= 64 * 1024 * 1024, "Export exceeds 64 MiB");
      const filename = "Crux-" + String(index + 1).padStart(3, "0") + "-" + date(session.startedAt).replace(/[:.]/g, "-") + "." + format;
      zip.file(filename, data);
      size += length;
      count++;
    } catch (error) {
      skipped.push({ index, reason: error.message || String(error) });
    }
    // Let input edits and cancellation invalidate work between sessions.
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  check(isCurrent(), "Export cancelled");
  const bytes = count ? await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }) : null;
  check(isCurrent(), "Export cancelled");
  return { bytes, count, skipped, selected: selected.length };
}

// Called by the existing offline page. No parsing or exports run on page load.
export function mountBulk({ document, input, status, clearDownloads, URL, Blob }) {
  const query = selector => document.querySelector(selector);
  const list = query('#bulk-list'), link = query('#download-zip');
  list.style.maxHeight = '22rem';
  list.style.overflowY = 'auto';
  list.style.margin = '16px 0';
  let generation = 0, url = null, payload = null, reviewedRaw = null;
  const invalidate = () => {
    generation++;
    if (url) URL.revokeObjectURL(url);
    url = null;
    link.hidden = true;
    link.removeAttribute('href');
    status.textContent = payload && reviewedRaw === input.value ? 'Review your selection and choose Create ZIP.' : 'Ready to convert.';
  };
  const parse = () => {
    check(new TextEncoder().encode(input.value).byteLength <= MAX_JSON, 'JSON exceeds 16 MiB');
    return JSON.parse(input.value);
  };
  const selection = checked => {
    for (const box of list.querySelectorAll('input')) box.checked = checked;
    invalidate();
  };
  query('#bulk-all').addEventListener('click', () => selection(true));
  query('#bulk-none').addEventListener('click', () => selection(false));
  query('#bulk-format').addEventListener('change', invalidate);
  input.addEventListener('input', () => {
    invalidate();
    payload = null;
    list.replaceChildren();
  });
  query('#review-bulk').addEventListener('click', () => {
    clearDownloads();
    invalidate();
    list.replaceChildren();
    payload = null;
    try {
      const next = parse();
      const sessions = bulkSessions(next);
      sessions.forEach((session, index) => {
        const label = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = true;
        box.value = String(index);
        box.addEventListener('change', invalidate);
        const title = document.createElement('span');
        label.style.padding = '8px 0';
        title.style.overflowWrap = 'anywhere';
        title.textContent = (index + 1) + ' · ' + (object(session) && Number.isFinite(session.startedAt) ? new Date(session.startedAt).toLocaleString() : 'Invalid session');
        label.append(box, title);
        list.append(label);
      });
      payload = next;
      reviewedRaw = input.value;
      status.textContent = sessions.length + (sessions.length === 1 ? ' session listed.' : ' sessions listed.') + ' Choose sessions and a format, then Create ZIP.';
    } catch (error) { status.textContent = error.message; }
  });
  query('#create-zip').addEventListener('click', async () => {
    clearDownloads();
    invalidate();
    const current = generation;
    const original = input.value;
    try {
      check(payload && reviewedRaw === input.value, 'Choose Review bulk sessions first');
      const selected = Array.from(list.querySelectorAll('input')).filter(box => box.checked).map(box => Number(box.value));
      const format = query('#bulk-format').value;
      status.textContent = 'Preparing ZIP locally…';
      const result = await exportZip(payload, format, selected, () => current === generation && input.value === original);
      if (current !== generation || input.value !== original) return;
      if (result.bytes) {
        url = URL.createObjectURL(new Blob([result.bytes], { type: 'application/zip' }));
        link.href = url;
        link.download = 'Crux-' + format.toUpperCase() + '.zip';
        link.hidden = false;
      }
      status.textContent = result.count + ' of ' + result.selected + (result.selected === 1 ? ' session exported. ' : ' sessions exported. ') + result.skipped.length + ' skipped.' +
        result.skipped.map(item => ' Session ' + (item.index + 1) + ' — ' + item.reason).join('');
    } catch (error) {
      if (current === generation) status.textContent = error.message;
    }
  });
  return invalidate;
}
