import { LocalStorage } from '@zos/storage';
import { deleteNote } from './notes.js';

export const storage = new LocalStorage();
const LIMIT = 12;

function read(key, fallback) {
  try {
    const value = storage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch (_) {
    return fallback;
  }
}

export function loadCurrent() { return read('current', null); }
export function saveCurrent(session) {
  if (session) storage.setItem('current', JSON.stringify(session));
  else storage.removeItem('current');
}
export function loadIndex() { return read('history', []); }
export function loadSaved(id) { return read(`session-${id}`, null); }
export function saveHistory(session) {
  const id = String(session.startedAt);
  storage.setItem(`session-${id}`, JSON.stringify(session));
  const index = loadIndex().filter(item => item.id !== id);
  index.unshift({ id, mode: session.mode, count: session.attempts.length });
  index.slice(LIMIT).forEach(item => {
    storage.removeItem(`session-${item.id}`);
    for (let pin = 0; pin <= 12; pin++) deleteNote(item.id, pin);
  });
  storage.setItem('history', JSON.stringify(index.slice(0, LIMIT)));
}
