import { currentActivityFields, validateActivity } from '../common/activity.js';
import { dataViews } from '../common/data-view.js';
import { recordedZoneTimes, validZoneStats, zoneLoad } from '../common/load.js';
import { startRecovery, appendRecovery, recoverySummary } from '../common/recovery.js';

export function configureMetrics(json, profileJSON) {
  const record = JSON.parse(json);
  record.appleMetrics = validateActivity(JSON.parse(profileJSON));
  recordZone(record, record.startedAt, null);
  return JSON.stringify(record);
}

export function recordZone(record, now, heartRate) {
  record.appleZoneState ??= {};
  dataViews.sampleHrZones.call({ session: record, activityProfile: record.appleMetrics,
    dataState: record.appleZoneState, hr: heartRate, hrAt: now }, now);
}

export function metricFields() {
  const unsupported = ['skin', 'skinRange', 'battery', 'load', 'calories',
    'nativeDistance', 'speed', 'avgSpeed', 'vertSpeed', 'altitude'];
  return JSON.stringify(currentActivityFields.filter(field => !unsupported.includes(field.id)));
}

export function metrics(json, time, grade, fix) {
  const session = JSON.parse(json);
  const point = fix && JSON.parse(fix);
  const view = Object.assign(Object.create(dataViews), {
    session, dataState: {}, gpsEnabled: Boolean(point), position: point, fixAt: point?.at,
    hr: session.applePulse?.heartRate, hrAt: session.applePulse?.at,
  });
  if (grade) session.grade = grade;
  view.dataPages(Number(time));
  return JSON.stringify((session.appleMetrics?.pages || []).flat().map(id => view.row(id, view.dataValues[id])));
}

export function zoneSummary(json) {
  const record = JSON.parse(json);
  const valid = validZoneStats(record);
  return JSON.stringify({ times: valid ? recordedZoneTimes(record) : null, load: valid ? zoneLoad(record) : null });
}

export function recoveryStart(now, bpm, hrAt) { return JSON.stringify(startRecovery(Number(now), bpm === '' ? null : Number(bpm), hrAt === '' ? null : Number(hrAt))); }
export function recoveryAppend(json, now, bpm) {
  const record = JSON.parse(json);
  const accepted = appendRecovery(record, Number(now), Number(bpm));
  return JSON.stringify({ record: JSON.stringify(record), accepted });
}
export function recoveryRead(json, now) {
  const record = JSON.parse(json);
  const summary = recoverySummary(record, now === '' ? Infinity : Number(now));
  return JSON.stringify(summary && { startedAt: record.startedAt, ...summary });
}
export function recoveryFinish(json, now) {
  const record = JSON.parse(json);
  if (record.elapsedMs !== undefined) return json;
  record.elapsedMs = Math.max(0, Math.min(120000, Number(now) - record.startedAt));
  return JSON.stringify(record);
}
