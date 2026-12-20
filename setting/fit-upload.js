const prefix = 'crux.fit.';
export const fitConfigKey = prefix + 'config';
export const fitQueueKey = prefix + 'queue';
export const fitStatusKey = prefix + 'status';
const retryKey = prefix + 'retry';

// Zepp settings and side services need not provide the browser URL API.
export function fitUploadHost(url) {
  if (typeof url !== 'string' || /[\s\\#\x00-\x1f\x7f]/.test(url) || /%(?![a-f0-9]{2})/i.test(url)) return null;
  const match = /^https:\/\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)(?::(\d{1,5}))?(?:[/?][^#]*)?$/i.exec(url);
  if (!match || (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535))) return null;
  return match[1] + (match[2] ? ':' + match[2] : '');
}

export function readFitConfig(raw) {
  try {
    const config = JSON.parse(raw);
    if (config && fitUploadHost(config.url) && typeof config.token === 'string' &&
        !/\s/.test(config.token) && /^[a-zA-Z0-9._~+/-]+=*$/.test(config.token) && Number.isSafeInteger(config.since) && config.since >= 0) return config;
  } catch {}
  return null;
}

function clearQueue(storage) {
  for (const key of [fitQueueKey, fitStatusKey, retryKey]) storage.removeItem(key);
}

let draft = null;
export function fitUploadView(storage) {
  const text = value => Text({ style: { color: '#b7cbd3', fontSize: '14px' } }, [value]);
  const button = (label, onClick) => Button({ label, color: 'primary', onClick });
  const raw = storage.getItem(fitConfigKey);
  const config = readFitConfig(raw);
  const current = () => storage.getItem(fitConfigKey) === raw;
  const status = message => storage.setItem(fitStatusKey, message);
  const children = [
    text('Automatically send new workouts to your HTTPS endpoint. Only enable uploads to a host you trust.'),
    text('Your URL and Bearer token are stored locally on your phone.'),
    text('FIT includes heart rate, ascent, supported grades, outcomes and falls.'),
    text('Private labels, notes, memos and pins are omitted. GPS is off by default.')
  ];
  const message = storage.getItem(fitStatusKey);
  if (message) children.push(text(message));
  if (config) {
    if (draft?.storage !== storage || draft.raw !== raw) draft = { storage, raw, token: '' };
    const input = draft;
    children.push(text('Enabled · ' + fitUploadHost(config.url)),
      text(config.gps === true ? 'GPS coordinates included' : 'GPS coordinates excluded'),
      text('Disconnect to change GPS sharing. Disconnecting clears pending retries.'),
      text('Use a replacement token for the same account. Pending uploads will use the updated token.'),
      TextInput({ label: 'Replacement token', value: '', onChange: value => {
        if (current() && draft === input) input.token = String(value).trim();
      } }),
      button('Update token', () => {
        if (!current() || draft !== input) return;
        const encoded = JSON.stringify({ ...config, token: input.token });
        if (!readFitConfig(encoded)) return status('Enter a valid replacement Bearer token.');
        input.token = '';
        draft = null;
        storage.setItem(fitConfigKey, encoded);
        status('Token updated. Retry pending uploads when ready.');
      }),
      button('Retry pending uploads', () => {
        if (current()) storage.setItem(retryKey, String(Date.now()));
      }));
  } else {
    if (draft?.storage !== storage || draft.raw !== raw) draft = { storage, raw, url: '', token: '', gps: false };
    const input = draft;
    children.push(TextInput({ label: 'Full HTTPS upload URL', value: input.url, onChange: value => {
      if (!current() || draft !== input) return;
      const url = String(value).trim();
      const clearToken = input.url && input.url !== url && input.token;
      input.url = url;
      if (clearToken) {
        input.token = '';
        status('Destination changed. Enter the Bearer token again.');
      }
    } }),
      TextInput({ label: 'Bearer token', value: '', onChange: value => { input.token = String(value).trim(); } }),
      button(input.gps ? 'GPS sharing on · turn off' : 'GPS sharing off · turn on', () => {
        if (!current() || draft !== input) return;
        input.gps = !input.gps;
        status(input.gps ? 'GPS coordinates will be included.' : 'GPS coordinates will be excluded.');
      }),
      button('Enable FIT uploads', () => {
        if (!current() || draft !== input) return;
        const next = { url: input.url, token: input.token, gps: input.gps, since: Date.now() };
        const encoded = JSON.stringify(next);
        if (!readFitConfig(encoded)) return status('Enter a valid HTTPS URL without credentials or fragments, and a Bearer token.');
        clearQueue(storage);
        draft = null;
        storage.setItem(fitConfigKey, encoded);
      }));
  }
  if (raw) children.push(button('Disconnect FIT uploads', () => {
    if (!current()) return;
    if (draft?.storage === storage) draft.token = '';
    draft = null;
    storage.removeItem(fitConfigKey);
    clearQueue(storage);
  }));
  return View({ style: { marginTop: '18px' } }, children);
}
