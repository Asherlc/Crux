import { bytes } from './areas.js';
import { gradeRank, gradeIndex } from './grades.js';
import { readImports } from './import.js';
import { validatePlan, validDate, localDate } from './workouts.js';
export { validatePlan } from './workouts.js';
import { getTotals, styles } from './session.js';
import { validFix, maxRoutePitches } from './outdoor.js';
import { validatePinDetails } from './live-map.js';
import { cropSession } from './crop.js';
import { pitchResult } from './pitch-grades.js';
import { readActive, scheduledDay, startProgram } from './programs.js';
import { shiftDay, dayIndex, validateSchedule } from './program.js';
import { trainingSources, loadDays, matchesMode } from './load.js';

export function bulkJSON(entries) {
  if (!entries.length || entries.length > 100) throw Error('Select 1 to 100 active activities.');
  const sessions = entries.map(entry => entry.session);
  if (sessions.some(session => bytes(JSON.stringify(session)) > 2 * 1024 * 1024)) throw Error('A selected session exceeds the 2 MiB converter limit.');
  const json = JSON.stringify({ sessions });
  if (bytes(json) > 16 * 1024 * 1024) throw Error('Selected sessions exceed the 16 MiB converter limit. Choose fewer activities.');
  return json;
}

export const historyKey = 'crux.history';
export const planKey = 'crux.plan';
export const calendarKey = 'crux.calendar';
export const historyLimit = 100;
const trashLifetime = 30 * 24 * 60 * 60 * 1000;
export const memoKey = 'crux.memo';

export function memoPayload(value) {
  if (!value || !Number.isSafeInteger(value.startedAt) || value.startedAt < 0 || !Number.isInteger(value.pin) || value.pin < 0 || value.pin > 12) throw new Error('Invalid memo timestamp or pin');
  const opus = value.opus;
  if (typeof opus !== 'string' || opus.length === 0 || opus.length % 4 !== 0 || opus.length > 174764) throw new Error('Memo must be padded Base64, up to 128 KiB');
  const padding = opus.endsWith('==') ? 2 : opus.endsWith('=') ? 1 : 0;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const end = opus.length - padding;
  for (let i = 0; i < end; i++) if (alphabet.indexOf(opus[i]) < 0) throw new Error('Invalid memo Base64');
  const last = alphabet.indexOf(opus[end - 1]);
  if ((padding === 2 && last % 16 !== 0) || (padding === 1 && last % 4 !== 0) || opus.length / 4 * 3 - padding > 131072) throw new Error('Invalid memo Base64 padding or size');
  return { startedAt: value.startedAt, pin: value.pin, opus };
}

export function saveMemo(storage, value) {
  storage.setItem(memoKey, JSON.stringify(memoPayload(value)));
  return { saved: true };
}

export function readMemo(storage) {
  const raw = storage.getItem(memoKey);
  if (!raw) return null;
  if (raw.length > 175000) throw new Error('Stored memo exceeds size limit');
  return memoPayload(JSON.parse(raw));
}

export function clearMemo(storage) { storage.removeItem(memoKey); }

function identity(a) {
  return a && Number.isFinite(a.startedAt) && Number.isFinite(a.finishedAt) ? JSON.stringify([a.startedAt, a.finishedAt]) : null;
}

export function attemptKeys(session) {
  const keys = session.attempts.map(identity);
  const counts = new Map();
  keys.forEach(key => counts.set(key, (counts.get(key) || 0) + 1));
  return keys.map(key => key && counts.get(key) === 1 ? key : null);
}

export function attemptKey(session, index) { return attemptKeys(session)[index] || null; }

function matchingEdits(entry) {
  if (!entry.edits || !Object.keys(entry.edits).length) return {};
  const edits = {};
  attemptKeys(entry.session).forEach((key, index) => {
    const a = entry.session.attempts[index];
    const edit = key && entry.edits[key];
    if (edit && edit.system === a.system && edit.discipline === a.discipline) {
      const next = { ...edit };
      if (Object.prototype.hasOwnProperty.call(next, 'pitchGrades') &&
          (entry.session.mode !== 'Outdoor' || !pitchResult({ ...a, ...next }, next.pitchGrades))) delete next.pitchGrades;
      edits[key] = next;
    }
  });
  return edits;
}

export function samePin(a, b) {
  return validFix(a) && validFix(b) && a.lat === b.lat && a.lon === b.lon &&
    ['id', 'at'].every(key => Object.prototype.hasOwnProperty.call(a, key) === Object.prototype.hasOwnProperty.call(b, key) && a[key] === b[key]);
}

function matchingPinEdits(entry) {
  const edits = {};
  if (!entry.pinEdits || !['Outdoor', 'Boulder'].includes(entry.session.mode)) return edits;
  const pins = entry.session.gps && entry.session.gps.pins;
  if (!Array.isArray(pins)) return edits;
  Object.keys(entry.pinEdits).forEach(key => {
    const slot = Number(key);
    const edit = entry.pinEdits[key];
    if (!Number.isInteger(slot) || slot < 1 || slot > 12 || String(slot) !== key || !edit || !samePin(pins[slot - 1], edit.point)) return;
    try { edits[key] = { point: edit.point, details: validatePinDetails(edit.details) }; } catch (_) {}
  });
  return edits;
}

function normalizeFavorites(entry) {
  if (!Object.prototype.hasOwnProperty.call(entry, 'favoritePins')) return;
  const pins = entry.session.gps && entry.session.gps.pins;
  const slots = ['Outdoor', 'Boulder'].includes(entry.session.mode) && Array.isArray(pins) && Array.isArray(entry.favoritePins)
    ? entry.favoritePins.filter(slot => Number.isInteger(slot) && slot >= 1 && slot <= 12 && validFix(pins[slot - 1])) : [];
  if (slots.length) entry.favoritePins = [...new Set(slots)].sort((a, b) => a - b);
  else delete entry.favoritePins;
}

function historyTime(now) {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid history time');
}
function retained(entry, now) {
  return entry.deletedAt === undefined || now - entry.deletedAt < trashLifetime;
}
function activeEntry(history, startedAt) {
  const entry = history.find(value => value.session.startedAt === startedAt);
  if (!entry) throw new Error('Session no longer retained');
  if (entry.deletedAt !== undefined) throw new Error('Session is in trash. Restore it before editing');
  return entry;
}
function readStoredHistory(storage, now = Date.now(), prune = true, raw) {
  historyTime(now);
  const entries = JSON.parse((raw === undefined ? storage.getItem(historyKey) : raw) || '[]');
  if (!Array.isArray(entries)) throw new Error('Invalid phone history');
  const kept = entries.filter(entry => retained(entry, now));
  if (prune && kept.length !== entries.length) writeHistory(storage, kept, now);
  kept.forEach(normalizeFavorites);
  return kept.map(entry => ({ ...entry, edits: entry.edits || {} }));
}

// Persist the watch original once. Only readHistory exposes the effective crop.
function applyCrop(entry) {
  if (!Object.prototype.hasOwnProperty.call(entry, 'crop')) return entry;
  const { crop, ...effective } = entry;
  if (!crop || crop.end !== entry.session.finishedAt) return effective;
  try {
    effective.session = cropSession(entry.session, crop.until);
    effective.crop = { end: crop.end, until: crop.until };
  } catch (_) { /* An incompatible watch resync restores its current original. */ }
  return effective;
}

function writeHistory(storage, entries, now = Date.now()) {
  historyTime(now);
  const raw = JSON.stringify(entries.filter(entry => retained(entry, now)).map(entry => {
    const next = { ...entry, edits: matchingEdits(entry) };
    const cropped = applyCrop(entry);
    if (cropped.crop) next.crop = cropped.crop;
    else delete next.crop;
    const pinEdits = matchingPinEdits(entry);
    if (Object.keys(pinEdits).length) next.pinEdits = pinEdits;
    else delete next.pinEdits;
    normalizeFavorites(next);
    return next;
  }));
  storage.setItem(historyKey, raw);
  return raw;
}

const validEffort = value => Number.isFinite(value) && value >= 0 && value <= 10;
const validWatchEffort = value => Number.isInteger(value) && validEffort(value);
function projectEffort(entry) {
  const phone = entry.effort, watch = entry.watchEffort;
  delete entry.effort;
  delete entry.effortSource;
  if (entry.session.imported || !validWatchEffort(watch)) delete entry.watchEffort;
  if (entry.session.imported || entry.effortCleared !== true) delete entry.effortCleared;
  if (validEffort(phone)) { entry.effort = phone; entry.effortSource = 'phone'; }
  else if (entry.effortCleared === true) entry.effortSource = 'cleared';
  else if (!entry.session.imported && validWatchEffort(watch)) { entry.effort = watch; entry.effortSource = 'watch'; }
}

function applyEdits(entry) {
  entry = applyCrop(entry);
  const edits = matchingEdits(entry);
  const pinEdits = matchingPinEdits(entry);
  let session = entry.session;
  if (Object.keys(pinEdits).length) {
    const pins = session.gps.pins.slice();
    Object.keys(pinEdits).forEach(slot => { pins[slot - 1] = { ...pins[slot - 1], ...pinEdits[slot].details }; });
    session = { ...session, gps: { ...session.gps, pins } };
  }
  const effective = { ...entry, edits, session };
  projectEffort(effective);
  if (Object.keys(pinEdits).length) effective.pinEdits = pinEdits;
  else delete effective.pinEdits;
  if (!Object.keys(edits).length) return effective;
  const attempts = [];
  const excluded = [];
  entry.session.attempts.forEach(a => {
    const key = identity(a);
    const edit = edits[key];
    let attempt = a;
    if (edit) {
      const { system, discipline, excluded: omit, pitchGrades, ...changes } = edit;
      attempt = { ...a, ...changes, send: (changes.style || a.style) !== 'Attempt' };
      const pitches = pitchGrades && pitchResult(attempt, pitchGrades);
      if (pitches) attempt = { ...attempt, ...pitches };
      if (omit === true) { excluded.push({ key, attempt }); return; }
    }
    attempts.push(attempt);
  });
  return { ...effective, excluded, session: { ...session, attempts } };
}

export function editAttempt(storage, startedAt, key, changes, now = Date.now()) {
  const pitchEdit = Object.prototype.hasOwnProperty.call(changes, 'pitchGrades');
  const history = readStoredHistory(storage, now, !pitchEdit);
  const entry = activeEntry(history, startedAt);
  const index = attemptKeys(entry.session).indexOf(key);
  if (!key || index < 0) throw new Error('Attempt identity is missing or ambiguous');
  const attempt = entry.session.attempts[index];
  entry.edits = matchingEdits(entry);
  const current = entry.edits[key] || {};
  const fields = Object.keys(changes);
  if (current.pitchGrades && fields.some(field => field === 'grade' || field === 'pitchCount')) {
    throw new Error('Clear pitch grades before changing grade or pitch count');
  }
  if (pitchEdit) {
    const effective = { ...attempt, ...current };
    if (fields.length !== 1 || entry.session.mode !== 'Outdoor' || current.excluded === true ||
        !Number.isInteger(effective.pitchCount) || effective.pitchCount < 2 || effective.pitchCount > maxRoutePitches ||
        (changes.pitchGrades !== null && !pitchResult(effective, changes.pitchGrades))) throw new Error('Invalid pitch grades for this route');
  }
  const allowed = ['grade', 'style', 'falls', 'maxFallM', 'pitchCount', 'ascentM', 'excluded', 'beta', 'pitchGrades'];
  const rankGrade = entry.session.mode === 'Outdoor' && ['rock', 'lead', 'top-rope'].includes(attempt.discipline) ? gradeRank : gradeIndex;
  Object.keys(changes).forEach(field => {
    const value = changes[field];
    if (!allowed.includes(field)) throw new Error('Unsupported phone edit');
    if (field === 'beta' && (typeof value !== 'string' || /[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]/.test(value) || value.trim().length > 500)) throw new Error('Beta must be printable multiline text up to 500 characters');
    if (field === 'grade' && rankGrade(attempt.system, value, attempt.discipline) < 0) throw new Error('Invalid grade');
    if (field === 'ascentM' && value !== null && (!Number.isFinite(value) || value < 0)) throw new Error('Ascent must be a nonnegative number or null');
    if (field === 'excluded' && typeof value !== 'boolean') throw new Error('Excluded must be true or false');
    if (field === 'style' && !styles.includes(value)) throw new Error('Invalid style');
    if (field === 'falls' && (!Number.isInteger(value) || value < 0)) throw new Error('Invalid falls');
    if (field === 'maxFallM' && value !== null && (!Number.isFinite(value) || value < 0)) throw new Error('Invalid longest fall');
    if (field === 'pitchCount' && (entry.session.mode !== 'Outdoor' || !Number.isInteger(value) || value < 1)) throw new Error('Invalid linked pitch count');
  });
  const edit = { ...entry.edits[key], ...changes, system: attempt.system, discipline: attempt.discipline };
  if (Object.prototype.hasOwnProperty.call(changes, 'beta')) {
    if (changes.beta.trim()) edit.beta = changes.beta.trim();
    else delete edit.beta;
  }
  if (pitchEdit) {
    if (changes.pitchGrades === null) delete edit.pitchGrades;
    else edit.pitchGrades = changes.pitchGrades.slice();
  }
  if (edit.excluded === false) delete edit.excluded;
  if (Object.keys(edit).some(field => field !== 'system' && field !== 'discipline')) entry.edits[key] = edit;
  else delete entry.edits[key];
  const raw = writeHistory(storage, history, now);
  if (pitchEdit) {
    let actual;
    try { actual = storage.getItem(historyKey); }
    catch (_) { throw new Error('Pitch grades could not be verified. Reopen history before retrying'); }
    if (actual !== raw) throw new Error('Pitch grades could not be verified. Reopen history before retrying');
  }
}

export function editPin(storage, startedAt, slot, point, details, now = Date.now()) {
  const { history, entry, saved } = activePin(storage, startedAt, slot, point, now);
  const clean = details === null ? null : validatePinDetails(details);
  if (clean) {
    const identity = { lat: saved.lat, lon: saved.lon };
    ['id', 'at'].forEach(key => { if (Object.prototype.hasOwnProperty.call(saved, key)) identity[key] = saved[key]; });
    entry.pinEdits = { ...entry.pinEdits, [slot]: { point: identity, details: clean } };
  } else if (entry.pinEdits) delete entry.pinEdits[slot];
  writeHistory(storage, history, now);
}

function activePin(storage, startedAt, slot, point, now) {
  if (!Number.isInteger(slot) || slot < 1 || slot > 12) throw new Error('Pin slot must be 1–12');
  const history = readStoredHistory(storage, now);
  const entry = activeEntry(history, startedAt);
  if (!['Outdoor', 'Boulder'].includes(entry.session.mode)) throw new Error('Pins require a climbing or bouldering session');
  const session = applyCrop(entry).session;
  const saved = session.gps && Array.isArray(session.gps.pins) && session.gps.pins[slot - 1];
  if (!samePin(saved, point)) throw new Error('Saved pin changed. Reload before editing');
  return { history, entry, saved };
}

export function setFavoritePin(storage, startedAt, slot, point, favorite, now = Date.now()) {
  if (typeof favorite !== 'boolean') throw new Error('Favorite must be true or false');
  const { history, entry } = activePin(storage, startedAt, slot, point, now);
  const slots = (entry.favoritePins || []).filter(value => value !== slot);
  if (favorite) slots.push(slot);
  if (slots.length) entry.favoritePins = slots.sort((a, b) => a - b);
  else delete entry.favoritePins;
  writeHistory(storage, history, now);
}

export function resetAttempt(storage, startedAt, key, now = Date.now()) {
  const history = readStoredHistory(storage, now);
  const entry = activeEntry(history, startedAt);
  delete entry.edits[key];
  writeHistory(storage, history, now);
}

export function readHistory(storage, now = Date.now()) {
  return readStoredHistory(storage, now).filter(entry => entry.deletedAt === undefined).map(applyEdits);
}

export function hasRecorded(storage, startedAt, now = Date.now()) {
  return readStoredHistory(storage, now).some(entry => entry.session.startedAt === startedAt && entry.session.phase === 'finished');
}

export function setActivity(storage, startedAt, changes, now = Date.now()) {
  if (!changes || typeof changes !== 'object' ||
      (Object.getPrototypeOf(changes) !== Object.prototype && Object.getPrototypeOf(changes) !== null) ||
      Object.keys(changes).some(key => !['title', 'trainingExcluded'].includes(key))) throw new Error('Invalid activity fields');
  if (Object.prototype.hasOwnProperty.call(changes, 'title') &&
      (typeof changes.title !== 'string' || /[\x00-\x1f\x7f]/.test(changes.title) || changes.title.trim().length > 80)) throw new Error('Title must be printable text up to 80 characters');
  if (Object.prototype.hasOwnProperty.call(changes, 'trainingExcluded') && typeof changes.trainingExcluded !== 'boolean') throw new Error('Training exclusion must be true or false');
  const history = readStoredHistory(storage, now);
  const entry = activeEntry(history, startedAt);
  if (Object.prototype.hasOwnProperty.call(changes, 'title')) {
    if (changes.title.trim()) entry.title = changes.title.trim();
    else delete entry.title;
  }
  if (Object.prototype.hasOwnProperty.call(changes, 'trainingExcluded')) {
    if (changes.trainingExcluded) entry.trainingExcluded = true;
    else delete entry.trainingExcluded;
  }
  writeHistory(storage, history, now);
}

export function deleteActivity(storage, startedAt, expectedEnd, now = Date.now()) {
  const history = readStoredHistory(storage, now);
  const entry = activeEntry(history, startedAt);
  if (applyEdits(entry).session.finishedAt !== expectedEnd) throw new Error('Session end changed. Review before deleting');
  if (history.filter(value => value.deletedAt !== undefined).length >= historyLimit) throw new Error('Trash holds 100 activities. Erase one first');
  entry.deletedAt = now;
  writeHistory(storage, history, now);
}

export function readDeleted(storage, now = Date.now()) {
  return readStoredHistory(storage, now).filter(entry => entry.deletedAt !== undefined)
    .sort((a, b) => b.deletedAt - a.deletedAt).map(applyEdits);
}

function deletedEntry(history, startedAt, deletedAt) {
  const entry = history.find(value => value.session.startedAt === startedAt);
  if (!Number.isSafeInteger(deletedAt) || deletedAt < 0 || !entry || entry.deletedAt !== deletedAt) throw new Error('Deleted activity changed or expired. Reload trash');
  return entry;
}

export function restoreActivity(storage, startedAt, deletedAt, now = Date.now()) {
  const history = readStoredHistory(storage, now);
  const entry = deletedEntry(history, startedAt, deletedAt);
  if (history.filter(value => value.deletedAt === undefined).length >= historyLimit) throw new Error('History holds 100 activities. Delete one before restoring');
  delete entry.deletedAt;
  history.sort((a, b) => b.session.startedAt - a.session.startedAt);
  writeHistory(storage, history, now);
}

export function eraseActivity(storage, startedAt, deletedAt, now = Date.now()) {
  const history = readStoredHistory(storage, now);
  const entry = deletedEntry(history, startedAt, deletedAt);
  writeHistory(storage, history.filter(value => value !== entry), now);
}

export function cropEntry(storage, startedAt, expectedEnd, until, now = Date.now()) {
  const history = readStoredHistory(storage, now);
  const entry = activeEntry(history, startedAt);
  const effective = applyCrop(entry);
  if (effective.session.finishedAt !== expectedEnd) throw new Error('Session end changed. Review it before trimming or restoring.');
  if (until === null) {
    if (!effective.crop) throw new Error('No active trim to restore');
    delete entry.crop;
  } else {
    if (effective.crop) throw new Error('Restore the original before trimming again');
    cropSession(entry.session, until);
    entry.crop = { end: entry.session.finishedAt, until };
  }
  writeHistory(storage, history, now);
}

// Verify before acknowledging the watch or clearing an import draft.
// Restore only malformed data, never replace another valid writer's history.
function commitHistory(storage, before, entries, now, operation) {
  if (storage.getItem(historyKey) !== before) throw new Error(`History changed before ${operation.toLowerCase()}. Review again`);
  let expected, writeError;
  try { expected = writeHistory(storage, entries, now); } catch (error) { writeError = error; }
  let actual;
  try { actual = storage.getItem(historyKey); }
  catch (_) { throw new Error(`${operation} storage could not be verified. Reopen history before retrying`); }
  if (writeError || actual !== expected) {
    if (writeError && actual === before && operation === 'Watch sync') throw writeError;
    let damaged = false;
    if (actual !== before && typeof actual === 'string') {
      try { damaged = !Array.isArray(JSON.parse(actual)); } catch (_) { damaged = true; }
    }
    if (damaged) {
      if (storage.getItem(historyKey) !== actual) throw new Error(`History changed during ${operation.toLowerCase()}. Reopen history`);
      try {
        if (before == null && typeof storage.removeItem === 'function') storage.removeItem(historyKey);
        else storage.setItem(historyKey, before == null ? '[]' : before);
        if (storage.getItem(historyKey) !== (before == null && typeof storage.removeItem !== 'function' ? '[]' : before)) throw new Error('Restore failed');
      } catch (_) { throw new Error(`${operation} verification failed and previous history could not be restored`); }
    }
    if (actual !== before && !damaged) throw new Error(`History changed during ${operation.toLowerCase()}. Reopen history before retrying`);
    throw new Error(`${operation} storage verification failed. Previous history kept`);
  }
}

export function importActivities(storage, value, now = Date.now()) {
  const sessions = readImports(value);
  const before = storage.getItem(historyKey);
  const history = readStoredHistory(storage, now, false, before == null ? null : before);
  const seconds = new Set(history.map(entry => Math.floor(entry.session.startedAt / 1000)));
  const added = [];
  for (const session of sessions) {
    const second = Math.floor(session.startedAt / 1000);
    if (seconds.has(second)) continue;
    seconds.add(second);
    added.push({ session, routes: {}, edits: {} });
  }
  if (!added.length) return { added: 0, skipped: sessions.length };
  const active = history.filter(entry => entry.deletedAt === undefined);
  if (active.length + added.length > historyLimit) throw new Error('Activity import exceeds available history capacity');
  const next = active.concat(added).sort((a, b) => b.session.startedAt - a.session.startedAt)
    .concat(history.filter(entry => entry.deletedAt !== undefined));
  commitHistory(storage, before, next, now, 'Activity import');
  return { added: added.length, skipped: sessions.length - added.length };
}

export function saveClimb(storage, session, now = Date.now()) {
  if (!session || !Number.isFinite(session.startedAt) || !Number.isFinite(session.finishedAt) || session.finishedAt < session.startedAt || session.phase !== 'finished' || !Array.isArray(session.attempts)) {
    throw new Error('Expected a finished session');
  }
  const rated = Object.prototype.hasOwnProperty.call(session, 'rpe');
  if ((rated && !validWatchEffort(session.rpe)) || (!rated && 'rpe' in session)) throw new Error('Watch effort must be an own integer from 0 to 10 or absent');
  const watchEffort = rated ? session.rpe : undefined;
  if (rated) { const { rpe, ...original } = session; session = original; }
  const before = storage.getItem(historyKey);
  const history = readStoredHistory(storage, now, false, before ?? null);
  if (history.some(entry => entry.session.imported && Math.floor(entry.session.startedAt / 1000) === Math.floor(session.startedAt / 1000))) {
    throw new Error('Watch sync conflicts with an imported activity in the same second');
  }
  const previous = history.find(entry => entry.session.startedAt === session.startedAt);
  if (previous && previous.deletedAt !== undefined) throw new Error('Session is in trash. Restore or erase it before syncing');
  if (!previous && history.filter(entry => entry.deletedAt === undefined).length >= historyLimit) {
    const error = new Error('New sync exceeds the 100-session phone retention limit. Delete an activity before retrying');
    error.code = 'full';
    throw error;
  }
  const entry = { ...previous, session, routes: previous ? previous.routes : {}, edits: previous ? previous.edits : {} };
  if (rated && !session.imported) entry.watchEffort = watchEffort;
  else delete entry.watchEffort;
  if (previous && Object.values(entry.edits).some(edit => edit && Object.prototype.hasOwnProperty.call(edit, 'pitchGrades'))) {
    entry.edits = { ...entry.edits };
    const oldKeys = attemptKeys(previous.session);
    const oldAttempts = new Map(oldKeys.map((key, index) => [key, previous.session.attempts[index]]));
    const grades = attempt => Array.isArray(attempt.guidePitches) ? attempt.guidePitches.map(pitch => pitch && pitch.grade) : null;
    attemptKeys(session).forEach((key, index) => {
      const edit = key && entry.edits[key];
      if (!edit || !Object.prototype.hasOwnProperty.call(edit, 'pitchGrades')) return;
      const old = oldAttempts.get(key), next = session.attempts[index];
      if (!old || previous.session.mode !== session.mode || old.routeIndex !== next.routeIndex || old.pitchCount !== next.pitchCount ||
          JSON.stringify(grades(old)) !== JSON.stringify(grades(next))) {
        entry.edits[key] = { ...edit };
        delete entry.edits[key].pitchGrades;
      }
    });
  }
  if (entry.favoritePins) {
    const oldPins = previous.session.gps.pins;
    const newPins = session.gps && session.gps.pins;
    entry.favoritePins = entry.favoritePins.filter(slot => Array.isArray(newPins) && samePin(oldPins[slot - 1], newPins[slot - 1]));
  }
  const trash = history.filter(item => item.deletedAt !== undefined);
  const next = history.filter(item => item.deletedAt === undefined && item.session.startedAt !== session.startedAt);
  next.push(entry);
  next.sort((a, b) => b.session.startedAt - a.session.startedAt);
  try { commitHistory(storage, before, next.concat(trash), now, 'Watch sync'); }
  catch (error) {
    const failure = new Error(error.message || 'Watch sync could not be verified');
    failure.code = 'verify';
    throw failure;
  }
  return { ok: true };
}

export function nameRoute(storage, startedAt, routeIndex, changes, now = Date.now()) {
  const history = readStoredHistory(storage, now);
  const entry = activeEntry(history, startedAt);
  entry.routes[routeIndex] = { ...entry.routes[routeIndex], ...changes };
  writeHistory(storage, history, now);
}

export function setEffort(storage, startedAt, value, now = Date.now()) {
  const clear = value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
  const effort = clear ? null : Number(value);
  if (!clear && !validEffort(effort)) throw new Error('Effort must be between 0 and 10, or blank to clear.');
  const history = readStoredHistory(storage, now);
  const entry = activeEntry(history, startedAt);
  if (clear) {
    delete entry.effort;
    if (!entry.session.imported) entry.effortCleared = true;
    else delete entry.effortCleared;
  } else {
    entry.effort = effort;
    delete entry.effortCleared;
  }
  writeHistory(storage, history, now);
}

export function useWatchEffort(storage, startedAt, now = Date.now()) {
  const history = readStoredHistory(storage, now, false);
  const entry = activeEntry(history, startedAt);
  if (entry.session.imported) throw new Error('Imported activities have no watch effort');
  delete entry.effort;
  delete entry.effortCleared;
  writeHistory(storage, history, now);
}

export function setSessionNotes(storage, startedAt, notes, now = Date.now()) {
  if (typeof notes !== 'string') throw new Error('Session notes must be text');
  const history = readStoredHistory(storage, now);
  const entry = activeEntry(history, startedAt);
  if (notes === '') delete entry.notes;
  else entry.notes = notes;
  writeHistory(storage, history, now);
}

export function sessionLoad(entry) {
  if (!validEffort(entry.effort)) return null;
  const session = entry.session;
  const minutes = Math.max(0, session.finishedAt - session.startedAt - (session.pausedMs || 0)) / 60000;
  return entry.effort * minutes;
}

// Outdoor route grades include attempts as well as sends, kept separate by scale.
export function routeHardest(session, routeIndex) {
  const hardest = {};
  session.attempts.filter(a => a.routeIndex === routeIndex).forEach(a => {
    if (gradeRank(a.system, a.grade, a.discipline) >= 0 && (!hardest[a.system] || gradeRank(a.system, a.grade, a.discipline) > gradeRank(a.system, hardest[a.system], a.discipline))) hardest[a.system] = a.grade;
  });
  return hardest;
}

export function readDefaultPlan(storage) {
  const raw = storage.getItem(planKey);
  const plan = raw ? JSON.parse(raw) : null;
  return plan === null ? null : validatePlan(plan);
}

export const isHangPlan = plan => Boolean(plan && (plan.exercises || [plan]).some(step => step.discipline === 'hangboard'));

export function climbingDay(active, calendar, date) {
  return scheduledDay(active, isHangPlan(calendar[date]) ? null : calendar, date);
}

export function readCalendar(storage) {
  const calendar = JSON.parse(storage.getItem(calendarKey) || '{}');
  if (!calendar || typeof calendar !== 'object' || Array.isArray(calendar) || Object.keys(calendar).length > 16) throw new Error('Invalid workout calendar');
  const result = {};
  Object.keys(calendar).forEach(date => {
    if (!validDate(date)) throw new Error('Use a valid YYYY-MM-DD date');
    result[date] = validatePlan(calendar[date]);
  });
  return result;
}

function writeCalendar(storage, calendar) {
  if (Object.keys(calendar).length > 16) throw new Error('Calendar holds up to 16 dates. Clear an old date first.');
  const raw = JSON.stringify(calendar);
  storage.setItem(calendarKey, raw);
  if (storage.getItem(calendarKey) !== raw) throw new Error('Workout calendar save could not be verified');
}

export function schedulePlan(storage, dates, plan) {
  if (!Array.isArray(dates) || !dates.length || dates.some(date => !validDate(date))) throw new Error('Use valid YYYY-MM-DD dates');
  const calendar = readCalendar(storage);
  const validated = validatePlan(plan);
  if (isHangPlan(validated)) throw new Error('Hangboard workouts cannot be scheduled in Crux.');
  dates.forEach(date => { calendar[date] = validated; });
  writeCalendar(storage, calendar);
}

export function clearScheduledPlan(storage, date) {
  if (!validDate(date)) throw new Error('Use a valid YYYY-MM-DD date');
  const calendar = readCalendar(storage);
  delete calendar[date];
  writeCalendar(storage, calendar);
}

// Caller confirms replacement and checks that the active program and calendar are unchanged.
export function reschedulePlan(storage, from, to, action) {
  if (!validDate(from) || !validDate(to) || from === to) throw new Error('Choose distinct valid YYYY-MM-DD dates');
  if (!['copy', 'move', 'swap'].includes(action)) throw new Error('Choose copy, move or swap');
  const calendar = readCalendar(storage);
  const oneOff = date => Object.prototype.hasOwnProperty.call(calendar, date);
  if (action === 'copy') {
    const day = scheduledDay(oneOff(from) ? null : readActive(storage), calendar, from);
    if (!day?.plan) throw new Error('Source workout no longer exists');
    schedulePlan(storage, [to], day.plan);
    return;
  }
  if (action === 'move') {
    if (!oneOff(from)) throw new Error('Only a dated one-off workout can be moved');
    if (isHangPlan(calendar[from])) throw new Error('Hangboard workouts cannot be rescheduled in Crux.');
    calendar[to] = calendar[from];
    delete calendar[from];
    writeCalendar(storage, calendar);
    return;
  }
  if (oneOff(from) || oneOff(to)) throw new Error('Clear dated one-off workouts before swapping program days');
  const active = readActive(storage);
  if (!active || !scheduledDay(active, calendar, from)) throw new Error('Source program day no longer exists');
  const source = dayIndex(active.start, from), destination = dayIndex(active.start, to);
  if (destination < 0 || destination >= active.program.weeks.length * 7) throw new Error('Destination must be within the active program');
  const sourceDays = active.program.weeks[Math.floor(source / 7)].days;
  const destinationDays = active.program.weeks[Math.floor(destination / 7)].days;
  if (isHangPlan(sourceDays[source % 7]?.plan) || isHangPlan(destinationDays[destination % 7]?.plan)) throw new Error('Hangboard workouts cannot be rescheduled in Crux.');
  const day = sourceDays[source % 7];
  sourceDays[source % 7] = destinationDays[destination % 7];
  destinationDays[destination % 7] = day;
  startProgram(storage, active.program, active.start, true);
  if (JSON.stringify(readActive(storage)) !== JSON.stringify(active)) throw new Error('Active program save could not be verified');
}

function activeForSchedule(storage) {
  try { return readActive(storage); }
  catch (_) { return null; } // A damaged active copy must not hide one-offs or the default.
}

export function readPlan(storage, now = Date.now()) {
  const calendar = readCalendar(storage);
  const today = localDate(now);
  const day = climbingDay(activeForSchedule(storage), calendar, today);
  const plan = day === null ? readDefaultPlan(storage) : day.plan || null;
  return isHangPlan(plan) ? null : plan;
}

export function readSchedule(storage, now = Date.now()) {
  const start = localDate(now);
  const calendar = readCalendar(storage);
  const active = readActive(storage);
  return validateSchedule({ start, days: Array.from({ length: 14 }, (_, index) => {
    const day = climbingDay(active, calendar, shiftDay(start, index));
    if (!day?.plan || !isHangPlan(day.plan)) return day;
    const { plan, ...details } = day;
    return details;
  }) });
}

export function validateRange(range) {
  if (range === null || range === undefined) return null;
  if (typeof range !== 'object' || Array.isArray(range)) throw new Error('Invalid date range');
  const from = range.from === undefined ? '' : range.from;
  const to = range.to === undefined ? '' : range.to;
  if ((from !== '' && !validDate(from)) || (to !== '' && !validDate(to))) throw new Error('Use valid local YYYY-MM-DD dates, or leave a bound blank');
  if (from && to && from > to) throw new Error('From date must be on or before To date');
  return from || to ? { from, to } : null;
}

function periodStart(period, now) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (period === 'week') start.setDate(start.getDate() - (start.getDay() + 6) % 7);
  if (period === 'month') start.setDate(1);
  if (period === 'year') start.setMonth(0, 1);
  return start.getTime();
}

export function aggregate(history, period = 'all', mode = 'all', now = Date.now(), range = null) {
  range = validateRange(range);
  const start = periodStart(period, now);
  const entries = history.filter(({ session }) => {
    const date = localDate(session.startedAt);
    return matchesMode(session.mode, mode) && session.startedAt <= now && (period === 'all' || session.startedAt >= start) &&
      (!range || ((!range.from || date >= range.from) && (!range.to || date <= range.to)));
  });
  const result = { entries, sessionLoad: 0, ratedSessions: 0, attempts: 0, indoorAttempts: 0, outdoorPitches: 0, climbMs: 0, ascentM: 0, ascentCount: 0, sends: 0, grades: {}, styles: {}, hardest: {}, trend: {} };
  entries.forEach(entry => {
    const { session } = entry;
    const load = entry.trainingExcluded === true ? null : sessionLoad(entry);
    if (load !== null) { result.sessionLoad += load; result.ratedSessions++; }
    const date = new Date(session.startedAt);
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const bucket = result.trend[day] || (result.trend[day] = { attempts: 0, indoorAttempts: 0, outdoorPitches: 0, climbMs: 0, ascentM: 0, ascentCount: 0, sends: 0, grades: {}, styles: {} });
    session.attempts.forEach(a => {
      result.attempts++; bucket.attempts++;
      const sent = styles.includes(a.style) && a.style !== 'Attempt';
      if (sent) { result.sends++; bucket.sends++; }
      const key = `${a.system || 'Unspecified'} ${a.grade || 'Ungraded'}`;
      [result, bucket].forEach(target => {
        if (session.mode === 'Outdoor') target.outdoorPitches += a.pitchCount || 1;
        else target.indoorAttempts++;
        target.climbMs += a.duration || 0;
        target.ascentM += a.ascentM || 0;
        if (Number.isFinite(a.ascentM)) target.ascentCount++;
        target.grades[key] = (target.grades[key] || 0) + 1;
        target.styles[a.style] = (target.styles[a.style] || 0) + 1;
      });
      if (sent && gradeRank(a.system, a.grade) >= 0 && (!result.hardest[a.system] || gradeRank(a.system, a.grade) > gradeRank(a.system, result.hardest[a.system]))) result.hardest[a.system] = a.grade;
    });
  });
  return result;
}

export function zoneDistribution(history, period = 'all', mode = 'all', now = Date.now(), range = null) {
  range = validateRange(range);
  const lower = period === 'all' ? '' : localDate(periodStart(period, now));
  const from = range && range.from > lower ? range.from : lower;
  const to = range && range.to || '';
  const inside = date => (!from || date >= from) && (!to || date <= to);
  const result = { eligible: 0, measured: 0, fallback: 0, legacy: 0, ms: [0, 0, 0, 0, 0], belowMs: 0, totalMs: 0, starts: null, groups: [] };
  const groups = new Map();
  for (const session of trainingSources(history, now, mode).sessions) {
    const days = loadDays(session);
    if (!days.length) {
      if (inside(localDate(session.startedAt))) result.eligible++;
      continue;
    }
    const allocated = days.filter(day => inside(day.date));
    if (!allocated.length) continue;
    result.eligible++;
    result.measured++;
    const legacy = days[0].coverageMs === null;
    if (legacy) result.legacy++;
    if (days[0].fallback && localDate(session.startedAt) !== localDate(session.finishedAt)) result.fallback++;
    const starts = session.hrZones.range.slice(0, 5), key = starts.join(',');
    if (!groups.has(key)) groups.set(key, { starts, ms: [0, 0, 0, 0, 0], belowMs: 0, totalMs: 0, measured: 0, legacy: 0 });
    const group = groups.get(key);
    group.measured++;
    if (legacy) group.legacy++;
    for (const day of allocated) {
      let zoned = 0;
      for (let index = 0; index < 5; index++) {
        result.ms[index] += day.ms[index];
        group.ms[index] += day.ms[index];
        zoned += day.ms[index];
      }
      const below = day.coverageMs === null ? 0 : day.coverageMs - zoned;
      result.belowMs += below;
      group.belowMs += below;
    }
  }
  const total = value => value.ms.reduce((sum, ms) => sum + ms, 0) + value.belowMs;
  result.totalMs = total(result);
  result.groups = Array.from(groups.values());
  for (const group of result.groups) group.totalMs = total(group);
  result.groups.sort((a, b) => {
    const left = a.starts.join(','), right = b.starts.join(',');
    return b.totalMs - a.totalMs || (left < right ? -1 : left > right ? 1 : 0);
  });
  if (result.groups.length === 1) result.starts = result.groups[0].starts.slice();
  return result;
}

export { getTotals };
