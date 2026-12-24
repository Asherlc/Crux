export const catalogueAccessKey = 'crux.catalogueAccess';
export const catalogueAccessStatusKey = 'crux.catalogueAccessStatus';

const allowedKeys = new Set(['kayaToken', 'theCragMode', 'theCragKey', 'theCragCookie']);
const tokenPattern = /^[A-Za-z0-9._~+/-]+=*$/;
const keyPattern = /^[A-Za-z0-9._-]{1,128}$/;

function fail(message) { throw new Error(message); }

function optionalSecret(value, valid, message) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value !== value.trim() || !valid(value)) fail(message);
  return value;
}

export function validKayaToken(value) {
  return typeof value === 'string' && value.length >= 1 && value.length <= 4096 && tokenPattern.test(value);
}

export function validTheCragKey(value) {
  return typeof value === 'string' && keyPattern.test(value);
}

export function validTheCragCookie(value) {
  return typeof value === 'string' && value.length >= 1 && value.length <= 4096 &&
    !/[\x00-\x1f\x7f]/.test(value) && !value.includes('\n') && !value.includes('\r');
}

export function normalizeCatalogueCredentials(value) {
  if (value === undefined || value === null) return { theCragMode: 'web' };
  const proto = typeof value === 'object' && value ? Object.getPrototypeOf(value) : undefined;
  if (typeof value !== 'object' || Array.isArray(value) || (proto !== Object.prototype && proto !== null))
    fail('Invalid catalogue credentials');
  for (const key of Object.keys(value)) if (!allowedKeys.has(key)) fail('Invalid catalogue credentials');
  const theCragMode = value.theCragMode === undefined ? 'web' : value.theCragMode;
  if (!['web', 'api', 'both'].includes(theCragMode)) fail('theCrag mode must be web, api, or both');
  const credentials = { theCragMode };
  const kayaToken = optionalSecret(value.kayaToken, validKayaToken, 'Enter a valid KAYA token');
  const theCragKey = optionalSecret(value.theCragKey, validTheCragKey, 'Enter a valid theCrag application key');
  const theCragCookie = optionalSecret(value.theCragCookie, validTheCragCookie, 'Enter a valid theCrag session cookie');
  if (kayaToken) credentials.kayaToken = kayaToken;
  if (theCragKey) credentials.theCragKey = theCragKey;
  if (theCragCookie) credentials.theCragCookie = theCragCookie;
  if (theCragMode === 'both' && !theCragKey) fail('Both mode needs an approved theCrag application key');
  return credentials;
}

export function readStoredCatalogueCredentials(storage) {
  try {
    const raw = storage.getItem(catalogueAccessKey);
    if (!raw) return { theCragMode: 'web' };
    return normalizeCatalogueCredentials(JSON.parse(raw));
  } catch {
    return { theCragMode: 'web' };
  }
}

export function writeStoredCatalogueCredentials(storage, value) {
  const credentials = normalizeCatalogueCredentials(value);
  const stored = { theCragMode: credentials.theCragMode };
  if (credentials.kayaToken) stored.kayaToken = credentials.kayaToken;
  if (credentials.theCragKey) stored.theCragKey = credentials.theCragKey;
  if (credentials.theCragCookie) stored.theCragCookie = credentials.theCragCookie;
  storage.setItem(catalogueAccessKey, JSON.stringify(stored));
  return credentials;
}

export function catalogueFetch(fetchFn, storage) {
  const send = request => fetchFn(request);
  send.catalogueCredentials = readStoredCatalogueCredentials(storage);
  return send;
}
