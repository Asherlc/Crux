export const pinKinds = ['Pin', 'Water', 'Camp', 'Crag', 'Hazard', 'View'];

function exact(value, keys, label) {
  if (!value || typeof value !== 'object' ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) throw new Error(label + ' must be a plain object');
  const names = Object.keys(value);
  if (names.length !== keys.length || names.some(key => !keys.includes(key))) throw new Error(label + ' has invalid fields');
}
function text(value, min, max, label) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) throw new Error(label + ' must be printable text');
  const clean = value.trim();
  if (clean.length < min || clean.length > max) throw new Error(label + ' must be ' + min + '–' + max + ' characters');
  return clean;
}

export function validatePinDetails(value) {
  exact(value, ['kind', 'name', 'note'], 'Pin details');
  if (!pinKinds.includes(value.kind)) throw new Error('Invalid pin kind');
  return { kind: value.kind, name: text(value.name, 1, 24, 'Pin name'), note: text(value.note, 0, 100, 'Pin note') };
}
