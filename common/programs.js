import { validateProgram, dayIndex, shiftDay } from './program.js';
import { validDate } from './workouts.js';

export const programsKey = 'crux.programs';
export const activeProgramKey = 'crux.activeProgram';

function nameOf(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 40) throw new Error('Program names must be 1–40 characters');
  return value.trim();
}

export function readPrograms(storage) {
  const saved = JSON.parse(storage.getItem(programsKey) || '[]');
  if (!Array.isArray(saved) || saved.length > 12) throw new Error('Program library holds up to 12 programs');
  const names = new Set();
  return saved.map(value => {
    const program = validateProgram(value);
    if (names.has(program.name)) throw new Error('Duplicate program name');
    names.add(program.name);
    return program;
  }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

export function saveProgram(storage, value, replace = false) {
  const program = validateProgram(value);
  if (typeof replace !== 'boolean') throw new Error('Confirm replacement explicitly');
  const programs = readPrograms(storage);
  const index = programs.findIndex(item => item.name === program.name);
  if (index >= 0 && !replace) throw new Error('Program name already exists. Confirm replacement first');
  if (index < 0 && programs.length >= 12) throw new Error('Program library holds up to 12 programs');
  if (index < 0) programs.push(program);
  else programs[index] = program;
  storage.setItem(programsKey, JSON.stringify(programs));
}

export function removeProgram(storage, value) {
  const name = nameOf(value);
  const programs = readPrograms(storage);
  if (!programs.some(item => item.name === name)) throw new Error('Program no longer exists');
  storage.setItem(programsKey, JSON.stringify(programs.filter(item => item.name !== name)));
}

export function readActive(storage) {
  const active = JSON.parse(storage.getItem(activeProgramKey) || 'null');
  if (active === null) return null;
  if (!active || typeof active !== 'object' || Array.isArray(active) || !validDate(active.start)) throw new Error('Invalid active program start date');
  const program = validateProgram(active.program);
  shiftDay(active.start, program.weeks.length * 7 - 1);
  return { start: active.start, program };
}

export function startProgram(storage, value, start, replace = false) {
  const program = validateProgram(value);
  if (!validDate(start)) throw new Error('Use a valid YYYY-MM-DD start date');
  shiftDay(start, program.weeks.length * 7 - 1);
  if (typeof replace !== 'boolean') throw new Error('Confirm replacement explicitly');
  if (!replace && readActive(storage)) throw new Error('A program is already active. Confirm replacement first');
  storage.setItem(activeProgramKey, JSON.stringify({ start, program }));
}

export function leaveProgram(storage) {
  storage.removeItem(activeProgramKey);
}

// Inputs come from the canonical readers. One-off calendar entries always win.
export function scheduledDay(active, calendar, dateISO) {
  if (!validDate(dateISO)) throw new Error('Use a valid YYYY-MM-DD date');
  if (calendar && Object.prototype.hasOwnProperty.call(calendar, dateISO)) return { name: 'Scheduled workout', plan: calendar[dateISO] };
  if (!active) return null;
  const index = dayIndex(active.start, dateISO);
  if (index < 0 || index >= active.program.weeks.length * 7) return null;
  const week = active.program.weeks[Math.floor(index / 7)];
  const day = week.days[index % 7];
  if (!day) return null;
  return { name: day.name, ...(day.plan === undefined ? {} : { plan: day.plan }), week: Math.floor(index / 7) + 1, goal: week.goal };
}
