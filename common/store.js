import { LocalStorage } from '@zos/storage';
import { deleteNote } from './notes.js';

export const storage = new LocalStorage();
export const historyLimit = 12;

function read(key, fallback, onError = fallback) {
  try {
    const value = storage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch (_) {
    return onError;
  }
}

export function loadCurrent() { return read('current', null); }
export function saveCurrent(session) {
  if (session) storage.setItem('current', JSON.stringify(session));
  else storage.removeItem('current');
}
export function loadIndex(onError = []) { return read('history', [], onError); }
export function loadSaved(id) {
  if (!loadIndex().some(item => String(item.id) === String(id))) return null;
  return read(`session-${id}`, null);
}
export function deleteSaved(id, expected) {
  id = String(id);
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || String(Number(id)) !== id) throw Error('Invalid saved session');
  const index = JSON.parse(storage.getItem('history') || '[]');
  if (!Array.isArray(index)) throw Error('History unavailable');
  const current = JSON.parse(storage.getItem('current') || 'null');
  if (current && (typeof current !== 'object' || !Number.isSafeInteger(current.startedAt))) throw Error('Current session unavailable');
  if (current && String(current.startedAt) === id) throw Error('Current session cannot be deleted');
  const key = `session-${id}`;
  const saved = JSON.parse(storage.getItem(key) || 'null');
  const entry = index.find(item => String(item.id) === id);
  if (!entry && !saved && !expected) throw Error('Saved session unavailable');
  if (saved && (String(saved.startedAt) !== id || saved.phase !== 'finished' || !Number.isFinite(saved.finishedAt) ||
      (entry && entry.mode !== saved.mode) || (expected && (expected.mode !== saved.mode || expected.finishedAt !== saved.finishedAt)))) {
    throw Error('Saved session changed');
  }
  if (entry && !saved) throw Error('Saved session unavailable');
  if (entry) {
    const next = index.filter(item => String(item.id) !== id);
    storage.setItem('history', JSON.stringify(next));
    if (storage.getItem('history') !== JSON.stringify(next)) throw Error('History removal not verified');
  }
  let complete = true;
  try { storage.removeItem(key); if (storage.getItem(key)) complete = false; } catch (_) { complete = false; }
  for (let pin = 0; pin <= 12; pin++) {
    try { if (!deleteNote(id, pin)) complete = false; } catch (_) { complete = false; }
  }
  return { removed: true, complete };
}
export function saveHistory(session) {
  const id = String(session.startedAt);
  const index = loadIndex(null);
  if (!Array.isArray(index) || index.some(item => !item || !/^\d+$/.test(item.id))) throw Error('History unavailable');
  const next = index.filter(item => String(item.id) !== id);
  if (next.length >= historyLimit) throw Error('History full');
  const entry = { id, mode: session.mode, count: session.attempts.length };
  if (session.mode === 'Outdoor' && session.mountain === true) entry.mountain = true;
  next.unshift(entry);
  writeVerified(`session-${id}`, session);
  writeVerified('history', next);
}

function writeVerified(key, value) {
  const data = JSON.stringify(value);
  storage.setItem(key, data);
  if (storage.getItem(key) !== data) throw Error('Watch save not verified');
}
