import './text-encoder.js';
import { encodeUploadSession } from '../common/fit.js';
import { restoreSession } from '../common/session.js';

export function fitBytes(json, includeGPS) {
  const session = restoreSession(json);
  if (includeGPS !== 'true') session.trace = (Array.isArray(session.trace) ? session.trace : []).map(row => [row[0], row[1], row[2], null, null]);
  return JSON.stringify(Array.from(encodeUploadSession(session)));
}
