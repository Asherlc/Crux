import { heartRate } from '../common/strap.js';

export function decodeStrap(data, length) {
  return JSON.stringify(heartRate(Uint8Array.from(JSON.parse(data)).buffer, Number(length))?.bpm ?? null);
}
