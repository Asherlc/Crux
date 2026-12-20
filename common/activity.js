// Stable field order also preserves the legacy custom-field indices 0–26.
export const activityFields = [
  { id: 'time', label: 'Time', group: 'Time' },
  { id: 'day', label: 'Day', group: 'Time' },
  { id: 'active', label: 'Active', group: 'Time' },
  { id: 'climb', label: 'Climb', group: 'Time' },
  { id: 'rest', label: 'Rest', group: 'Time' },
  { id: 'routes', label: 'Routes', group: 'Climb' },
  { id: 'currentRoute', label: 'Now route', group: 'Climb' },
  { id: 'lastRoute', label: 'Last route', group: 'Climb' },
  { id: 'currentHR', label: 'Now HR avg/max', group: 'Heart' },
  { id: 'lastHR', label: 'Last HR avg/max', group: 'Heart' },
  { id: 'sessionHR', label: 'Session HR avg/max', group: 'Heart' },
  { id: 'ascent', label: 'Ascent total', group: 'Terrain' },
  { id: 'nowAscent', label: 'Now ascent', group: 'Terrain' },
  { id: 'falls', label: 'Falls', group: 'Climb' },
  { id: 'altitude', label: 'Altitude', group: 'Terrain' },
  { id: 'distance', label: 'Outdoor dist', group: 'Terrain' },
  { id: 'phaseGain', label: 'Phase gain', group: 'Terrain' },
  { id: 'phaseLoss', label: 'Phase loss', group: 'Terrain' },
  { id: 'phase', label: 'Phase', group: 'Climb' },
  { id: 'gpsFixes', label: 'GPS fixes', group: 'Device' },
  { id: 'battery', label: 'Battery', group: 'Device' },
  { id: 'skin', label: 'Skin °C now/avg', group: 'Device' },
  { id: 'skinRange', label: 'Skin °C high/low', group: 'Device' },
  { id: 'calories', label: 'Session kcal', group: 'Energy' },
  { id: 'load', label: 'Device load / VO₂', group: 'Energy' },
  { id: 'hr', label: 'HR now', group: 'Heart' },
  { id: 'grade', label: 'Grade', group: 'Climb' },
  { id: 'elapsed', label: 'Elapsed', group: 'Time' },
  { id: 'phaseTime', label: 'Phase time', group: 'Time' },
  { id: 'pitches', label: 'Pitches', group: 'Climb' },
  { id: 'sends', label: 'Sends', group: 'Climb' },
  { id: 'nowFalls', label: 'Now falls', group: 'Climb' },
  { id: 'maxFall', label: 'Longest fall', group: 'Climb' },
  { id: 'nowMaxFall', label: 'Now longest fall', group: 'Climb' },
  { id: 'lastAscent', label: 'Last ascent', group: 'Terrain' },
  { id: 'lastLoss', label: 'Last loss', group: 'Terrain' },
  { id: 'totalLoss', label: 'Loss total', group: 'Terrain' },
  { id: 'avgHR', label: 'HR avg', group: 'Heart' },
  { id: 'maxHR', label: 'HR max', group: 'Heart' },
  { id: 'zone', label: 'HR zone', group: 'Heart' },
  { id: 'approach', label: 'Approach', group: 'Time' },
  { id: 'descent', label: 'Descent', group: 'Time' },
  { id: 'vertSpeed', label: 'Vertical speed', group: 'Terrain' },
  { id: 'nativeDistance', label: 'Native distance', group: 'Terrain' },
  { id: 'speed', label: 'Speed', group: 'Terrain' },
  { id: 'avgSpeed', label: 'Avg speed', group: 'Terrain' },
  { id: 'zoneLoad', label: 'Zone load', group: 'Heart' },
  { id: 'travelSpeed', label: 'Trail speed', group: 'Mountain' },
  { id: 'travelPace', label: 'Pace', group: 'Mountain' },
  { id: 'cadence', label: 'Cadence', group: 'Mountain' },
  { id: 'stride', label: 'Step length', group: 'Mountain' },
  { id: 'slope', label: 'Slope', group: 'Mountain' },
  { id: 'travelVertical', label: 'Vertical', group: 'Mountain' },
  { id: 'meanSpeed', label: 'Avg speed', group: 'Mountain' },
  { id: 'meanPace', label: 'Avg pace', group: 'Mountain' },
  { id: 'meanCadence', label: 'Avg cadence', group: 'Mountain' },
  { id: 'meanStride', label: 'Avg step length', group: 'Mountain' },
  { id: 'meanVertical', label: 'Avg vertical', group: 'Mountain' },
  { id: 'maxSpeed', label: 'Max speed', group: 'Mountain' },
  { id: 'lapCount', label: 'Laps', group: 'Mountain' },
  { id: 'lapTime', label: 'Lap time', group: 'Mountain' },
  { id: 'lapDistance', label: 'Lap distance', group: 'Mountain' },
  { id: 'lapHR', label: 'Lap HR', group: 'Mountain' },
  { id: 'lapGain', label: 'Lap gain', group: 'Mountain' },
  { id: 'lapLoss', label: 'Lap loss', group: 'Mountain' },
  { id: 'lapSpeed', label: 'Lap speed', group: 'Mountain' },
  { id: 'lapPace', label: 'Lap pace', group: 'Mountain' },
  { id: 'lapCadence', label: 'Lap cadence', group: 'Mountain' },
  { id: 'lapStride', label: 'Lap step length', group: 'Mountain' },
  { id: 'lapVertical', label: 'Lap vertical', group: 'Mountain' },
  { id: 'prevTime', label: 'Last time', group: 'Mountain' },
  { id: 'prevSpeed', label: 'Last speed', group: 'Mountain' },
  { id: 'prevPace', label: 'Last pace', group: 'Mountain' },
  { id: 'prevHR', label: 'Last HR', group: 'Mountain' },
  { id: 'prevGain', label: 'Last gain', group: 'Mountain' },
  { id: 'prevLoss', label: 'Last loss', group: 'Mountain' },
  { id: 'sunNext', label: 'Daylight', group: 'Daylight' },
  { id: 'sunrise', label: 'Sunrise', group: 'Daylight' },
  { id: 'sunset', label: 'Sunset', group: 'Daylight' },
  { id: 'dawn', label: 'Civil dawn', group: 'Daylight' },
  { id: 'dusk', label: 'Civil dusk', group: 'Daylight' }
];

export const shortcutActions = ['Default', 'Data', 'Compass', 'Map', 'Music', 'Off'];
export const backActions = ['Normal', 'Off', 'Climb', 'Transition', 'GPS pin', 'Pin tools', 'Record pitch', 'Edit last', 'Switch route', 'Phase menu', 'Lap'];

const booleanControls = ['auto', 'autoLock', 'autoPitchFinish', 'leadFalls'];
const controlKeys = [...booleanControls, 'startPhase', 'backClimb', 'backOther'];
function validControl(key, value) {
  if (booleanControls.includes(key)) return typeof value === 'boolean';
  if (key === 'startPhase') return value === 'rest' || value === 'approach';
  return (key === 'backClimb' || key === 'backOther') && backActions.includes(value) && (key !== 'backClimb' || value !== 'Lap');
}

export function controlDefaults(mode, values, workout = false) {
  if (!['Indoor', 'Boulder', 'Outdoor'].includes(mode) || !values || typeof values !== 'object') return {};
  const result = {};
  for (const key of controlKeys) {
    if (mode === 'Outdoor' && key === 'auto') continue;
    if (mode === 'Indoor' && !['auto', 'autoLock', 'leadFalls'].includes(key)) continue;
    if (mode === 'Boulder' && !['auto', 'autoLock'].includes(key)) continue;
    if (workout && ['autoLock', 'backClimb', 'backOther'].includes(key)) continue;
    if (Object.prototype.hasOwnProperty.call(values, key) && validControl(key, values[key])) result[key] = values[key];
  }
  return result;
}


const fieldIds = activityFields.map(field => field.id);
const mountainAlerts = ['autoLapM', 'lowSpeed', 'highSpeed', 'lowCadence', 'highCadence'];
const alertRanges = { lowHr: [30, 240], highHr: [30, 240], timeMinutes: [1, 1440], distanceM: [1, 100000], ascentM: [1, 100000],
  autoLapM: [100, 100000], lowSpeed: [1, 60], highSpeed: [1, 60], lowCadence: [1, 300], highCadence: [1, 300] };

function shape(value, keys, label) {
  if (!value || typeof value !== 'object' ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) throw new Error(label + ' must be a plain object');
  if (keys && Object.keys(value).some(key => !keys.includes(key))) throw new Error(label + ' has an unknown property');
}

export function profileZoneRange(profile) {
  if (profile === null || profile === undefined) return null;
  shape(profile, null, 'Activity profile');
  const { maxHr, restHr, zoneStarts, zone6Start } = profile;
  if (zone6Start !== undefined && zoneStarts === undefined) throw new Error('Zone 6 requires custom starts');
  if (zoneStarts !== undefined) {
    if (maxHr !== undefined || restHr !== undefined) throw new Error('Zone starts cannot be combined with maximum or resting HR');
    const message = 'Zone starts must contain five increasing integers from 30 to 240 bpm';
    if (!Array.isArray(zoneStarts) || zoneStarts.length !== 5) throw new Error(message);
    const range = [];
    for (let index = 0; index < 5; index += 1) {
      const value = zoneStarts[index];
      if (!Object.prototype.hasOwnProperty.call(zoneStarts, index) || !Number.isInteger(value) || value < 30 || value > 240 || (index && value <= range[index - 1])) {
        throw new Error(message);
      }
      range.push(value);
    }
    if (zone6Start === undefined) return [...range, 254];
    if (!Number.isInteger(zone6Start) || zone6Start <= range[4] || zone6Start > 240) {
      throw new Error('Zone 6 must start above zone 5 at an integer up to 240 bpm');
    }
    return [...range, zone6Start];
  }
  if (maxHr === undefined) {
    if (restHr !== undefined) throw new Error('Resting HR requires maximum HR');
    return null;
  }
  if (!Number.isInteger(maxHr) || maxHr < 100 || maxHr > 240) throw new Error('Maximum HR must be an integer from 100 to 240 bpm');
  if (restHr !== undefined && (!Number.isInteger(restHr) || restHr < 30 || restHr > 120 || maxHr - restHr < 10)) {
    throw new Error('Resting HR must be an integer from 30 to 120 bpm and at least 10 below maximum HR');
  }
  const rest = restHr === undefined ? 0 : restHr;
  return [50, 60, 70, 80, 90, 100].map(percent => Math.round(rest + (maxHr - rest) * percent / 100));
}

export function validateActivity(value) {
  shape(value, ['pages', 'autoScroll', 'alerts', 'shortcut', 'maxHr', 'restHr', 'zoneStarts', 'zone6Start', 'controls'], 'Activity profile');
  const pages = value.pages === undefined ? [] : value.pages;
  if (!Array.isArray(pages) || pages.length > 6) throw new Error('Activity pages must contain 0–6 pages');
  const canonicalPages = [];
  // Explicit iteration also rejects sparse arrays instead of preserving holes.
  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index];
    if (!Array.isArray(page) || page.length < 1 || page.length > 6) throw new Error('Each activity page needs 1–6 fields');
    const fields = [];
    for (let row = 0; row < page.length; row += 1) {
      if (!fieldIds.includes(page[row])) throw new Error('Unknown activity field on page ' + (index + 1));
      fields.push(page[row]);
    }
    canonicalPages.push(fields);
  }
  const autoScroll = value.autoScroll === undefined ? 0 : value.autoScroll;
  if (![0, 3, 5, 10, 15, 30].includes(autoScroll)) throw new Error('Auto scroll must be 0, 3, 5, 10, 15 or 30 seconds');
  const inputAlerts = value.alerts === undefined ? {} : value.alerts;
  shape(inputAlerts, [...Object.keys(alertRanges), 'nutritionMinutes'], 'Activity alerts');
  const alerts = {};
  Object.keys(alertRanges).forEach(key => {
    const number = inputAlerts[key] === undefined ? 0 : inputAlerts[key];
    const [min, max] = alertRanges[key];
    if (!Number.isInteger(number) || (number !== 0 && (number < min || number > max))) throw new Error(key + ' must be 0 to disable or an integer from ' + min + ' to ' + max);
    if (number || !mountainAlerts.includes(key)) alerts[key] = number;
  });
  const nutrition = inputAlerts.nutritionMinutes === undefined ? 0 : inputAlerts.nutritionMinutes;
  if (!Number.isInteger(nutrition) || (nutrition !== 0 && nutrition !== 90 && (nutrition < 5 || nutrition > 60))) {
    throw new Error('nutritionMinutes must be 0 to disable, an integer from 5 to 60 or 90');
  }
  if (nutrition) alerts.nutritionMinutes = nutrition;
  if (alerts.lowHr && alerts.highHr && alerts.lowHr >= alerts.highHr) throw new Error('Low HR alert must be below high HR alert');
  for (const [low, high] of [['lowSpeed', 'highSpeed'], ['lowCadence', 'highCadence']]) {
    if (alerts[low] && alerts[high] && alerts[low] >= alerts[high]) throw new Error(low + ' must be below ' + high);
  }
  const profile = { pages: canonicalPages, autoScroll, alerts };
  const range = profileZoneRange(value);
  if (value.zoneStarts !== undefined) profile.zoneStarts = range.slice(0, 5);
  if (value.zone6Start !== undefined) profile.zone6Start = value.zone6Start;
  if (value.maxHr !== undefined) profile.maxHr = value.maxHr;
  if (value.restHr !== undefined) profile.restHr = value.restHr;
  if (value.shortcut !== undefined) {
    if (!shortcutActions.includes(value.shortcut)) throw new Error('Shortcut must be Default, Data, Compass, Map, Music or Off');
    profile.shortcut = value.shortcut;
  }
  if (value.controls !== undefined) {
    shape(value.controls, controlKeys, 'Activity controls');
    const controls = {};
    for (const key of Object.keys(value.controls)) {
      if (!validControl(key, value.controls[key])) throw new Error('Invalid activity control ' + key);
      controls[key] = value.controls[key];
    }
    if (Object.keys(controls).length) profile.controls = controls;
  }
  return profile;
}

export function activityKey(mode) {
  if (!['Indoor', 'Outdoor', 'Boulder'].includes(mode)) throw new Error('Activity mode must be Indoor, Outdoor or Boulder');
  return 'crux-activity-' + mode;
}

export function readActivity(storage, mode) {
  const raw = storage.getItem(activityKey(mode));
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') throw new Error('Stored activity profile must be JSON text');
  let value;
  try { value = JSON.parse(raw); } catch (_) { throw new Error('Stored activity profile contains invalid JSON'); }
  return validateActivity(value);
}
