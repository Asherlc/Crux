import { activityFields, validateActivity } from '../common/activity.js';
import { dataViews } from '../common/data-view.js';
import { recordedZoneTimes, validZoneStats, zoneLoad } from '../common/load.js';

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
  const unsupported = ['approach', 'descent', 'skin', 'skinRange', 'battery', 'load', 'calories',
    'nativeDistance', 'speed', 'avgSpeed', 'vertSpeed', 'altitude'];
  return JSON.stringify(activityFields.filter(field => !unsupported.includes(field.id)));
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
