import { queryPermission, requestPermission } from '@zos/app';
import { start, stop } from '@zos/app-service';
import { readFileSync } from '@zos/fs';
import { recordSample, recordTrace, recordSensorLog } from './session.js';
import { recordPressure } from './pressure.js';

const file = 'app-service/record';
const permissions = ['device:os.bg_service'];
let pending = null;

export function stopBackground() {
  if (pending) pending.cancel();
  pending = null;
  try { stop({ url: file, file, complete_func: () => {} }); } catch (_) {}
}

export function startBackground(session, callback) {
  if (pending) pending.cancel();
  let done = false;
  let cancelled = false;
  const finish = (ok, message) => {
    if (done) return;
    done = true;
    if (pending === request) pending = null;
    callback(ok, message);
  };
  const request = { cancel() { cancelled = true; finish(false, 'Background recording cancelled'); } };
  pending = request;
  const launch = () => {
    if (done || cancelled) return;
    if (!session || ['paused', 'finished'].includes(session.phase) || session.finishedAt != null) {
      finish(false, 'No active session');
      return;
    }
    try {
      const code = start({ url: file, file,
        param: JSON.stringify({ startedAt: session.startedAt, from: Date.now(), pressureAlert: session.mode === 'Outdoor' && session.pressureAlert === true,
          pressure: session.mode === 'Outdoor' && session.pressureAlert === true ? session.pressure : undefined }),
        complete_func: info => {
          if (done || cancelled) return;
          finish(Boolean(info && info.result === true), info && info.result === true ?
            'Background recording started' : 'Background service failed');
        } });
      if (code !== 0 && code !== true && code !== undefined) finish(false, 'Background service failed (' + code + ')');
    } catch (_) { finish(false, 'Background service unavailable'); }
  };
  try {
    if (queryPermission({ permissions })[0] === 2) launch();
    else {
      const code = requestPermission({ permissions, callback: result => {
        if (done) return;
        if (result && result[0] === 2) launch();
        else finish(false, 'Background permission denied');
      } });
      if (code !== 0) finish(false, 'Background permission denied');
    }
  } catch (_) { finish(false, 'Background permission unavailable'); }
}

// Import the last durable checkpoint; stopping is asynchronous and cannot force
// a final service write while the foreground screen is on. Persist after import.
export function resumeBackground(session) {
  stopBackground();
  if (!session || ['paused', 'finished'].includes(session.phase) || session.finishedAt != null ||
      !Number.isFinite(session.backgroundAt)) return 0;
  try {
    const raw = readFileSync({ path: 'data://background.json', options: { encoding: 'utf8' } });
    if (typeof raw !== 'string' || raw.length > 100000) return 0;
    const data = JSON.parse(raw);
    if (data.startedAt !== session.startedAt || !Number.isFinite(data.from) ||
        data.from < session.backgroundAt || data.from > Date.now() ||
        !Array.isArray(data.samples) || data.samples.length > 1440) return 0;
    let imported = 0;
    let seen = Math.max(session.backgroundSeenAt || 0, session.traceSeenAt || 0, session.backgroundAt);
    const now = Date.now();
    for (const row of data.samples) {
      if (!Array.isArray(row) || !Number.isFinite(row[0]) ||
          row[0] < data.from || row[0] > now || row[0] - data.from > 86400000) continue;
      if (row[0] < session.phaseStartedAt || (session.pauses || []).some(p => row[0] >= p[0] && row[0] <= p[1])) continue;
      const pressureFresh = row[0] >= now - 10800000 &&
        (!session.pressure || !Number.isFinite(session.pressure.lastAt) || row[0] > session.pressure.lastAt);
      const pressureValid = Number.isFinite(row[3]) && row[3] >= 100 && row[3] <= 1200 &&
        session.mode === 'Outdoor' && session.pressureAlert === true;
      if (pressureFresh && pressureValid) recordPressure(session, row[0], row[3]);
      if (row[0] <= seen) continue;
      const sample = {};
      if (Number.isInteger(row[1]) && row[1] > 0 && row[1] <= 254) { sample.heartRate = row[1]; sample.hrSource = 'watch'; }
      if (Number.isFinite(row[2])) sample.altitude = row[2];
      if (sample.heartRate === undefined && sample.altitude === undefined) {
        if (!pressureFresh || !pressureValid) continue;
      } else {
        recordSensorLog(session, row[0], sample);
        recordSample(session, sample);
        recordTrace(session, row[0], sample);
      }
      seen = row[0];
      session.backgroundSeenAt = seen;
      imported++;
    }
    return imported;
  } catch (_) { return 0; }
}
