import { validatePlan, validDate } from './workouts.js';
import { bytes } from './areas.js';

const LIMIT = 512 * 1024;
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
function record(value, keys, label) {
  if (!value || typeof value !== 'object' ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
      Object.keys(value).some(key => !keys.includes(key))) throw new Error('Invalid ' + label + ' fields');
}
function text(value, min, max, label, multiline = false) {
  const controls = multiline ? /[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
  if (typeof value !== 'string' || controls.test(value) || value.trim().length < min || value.trim().length > max) {
    throw new Error(label + ' must be ' + min + '–' + max + ' printable characters');
  }
  return value.trim();
}
function size(value) {
  const json = typeof value === 'string' ? value : JSON.stringify(value);
  if (typeof json !== 'string' || bytes(json) > LIMIT) throw new Error('Program or schedule exceeds 512 KiB');
}
function slots(value, length) {
  if (!Array.isArray(value) || value.length !== length) throw new Error('Expected exactly ' + length + ' day slots');
  for (let index = 0; index < length; index++) if (!own(value, index)) throw new Error('Day slots cannot be sparse');
}
function day(value, scheduled = false) {
  if (value === null) return null;
  record(value, scheduled ? ['name', 'plan', 'week', 'goal'] : ['name', 'plan'], 'day');
  const result = { name: text(value.name, 1, 40, 'Day name') };
  if (own(value, 'plan')) result.plan = validatePlan(value.plan);
  if (scheduled && (own(value, 'week') || own(value, 'goal'))) {
    if (!own(value, 'week') || !own(value, 'goal') || !Number.isInteger(value.week) || value.week < 1 || value.week > 16) {
      throw new Error('Scheduled program days need week 1–16 and goal together');
    }
    result.week = value.week;
    result.goal = text(value.goal, 0, 80, 'Week goal');
  }
  return result;
}

export function validateProgram(value) {
  size(value);
  if (typeof value === 'string') value = JSON.parse(value);
  record(value, ['name', 'description', 'weeks'], 'program');
  if (!Array.isArray(value.weeks) || value.weeks.length < 1 || value.weeks.length > 16) throw new Error('Program needs 1–16 weeks');
  const weeks = [];
  for (const week of value.weeks) {
    record(week, ['goal', 'days'], 'week');
    slots(week.days, 7);
    weeks.push({ goal: text(week.goal === undefined ? '' : week.goal, 0, 80, 'Week goal'), days: week.days.map(value => day(value)) });
  }
  const program = { name: text(value.name, 1, 40, 'Program name'),
    description: text(value.description === undefined ? '' : value.description, 0, 240, 'Description', true), weeks };
  return program;
}

export function validateSchedule(value) {
  record(value, ['start', 'days'], 'schedule');
  size(value);
  shiftDay(value.start, 13);
  slots(value.days, 14);
  const schedule = { start: value.start, days: value.days.map(value => day(value, true)) };
  return schedule;
}

// UTC calendar arithmetic counts dates independently of local DST clock changes.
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
