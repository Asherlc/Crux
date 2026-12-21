import { statSync, rmSync } from '@zos/fs';
function filename(startedAt, pin = 0) {
  if (!Number.isInteger(pin) || pin < 0 || pin > 12) throw new Error('Invalid memo pin');
  if (typeof startedAt !== 'number' && !(typeof startedAt === 'string' && /^\d+$/.test(startedAt))) throw new Error('Invalid session timestamp');
  const timestamp = Number(startedAt);
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new Error('Invalid session timestamp');
  return pin === 0 ? `crux-${timestamp}.opus` : `crux-${timestamp}-pin-${pin}.opus`;
}

export function deleteNote(startedAt, pin = 0) {
  try {
    const path = filename(startedAt, pin);
    return !statSync({ path }) || rmSync({ path }) === 0;
  } catch (_) { return false; }
}
