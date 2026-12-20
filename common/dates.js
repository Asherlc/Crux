import { validDate } from './workouts.js';
function calendar(iso) {
  if (!validDate(iso)) throw new Error('Use a valid YYYY-MM-DD date');
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}
export function shiftDay(iso, integerDays) {
  const date = calendar(iso);
  if (!Number.isSafeInteger(integerDays)) throw new Error('Day shift must be an integer');
  date.setUTCDate(date.getUTCDate() + integerDays);
  const year = date.getUTCFullYear();
  if (!Number.isFinite(date.getTime()) || year < 1 || year > 9999) throw new Error('Shifted date is outside supported years');
  return `${String(year).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}
export function dayIndex(startIso, dateIso) {
  return (calendar(dateIso).getTime() - calendar(startIso).getTime()) / 86400000;
}
