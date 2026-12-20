import { historyMode } from '../common/load.js';
import { readHistory, attemptKey, editAttempt, editPin, samePin, setFavoritePin } from '../common/companion.js';
import { readArea, selectArea, areaKey } from './areas.js';
import { validateArea, placeKinds } from '../common/areas.js';
import { pinKinds, validatePinDetails } from '../common/live-map.js';
import { validFix } from '../common/outdoor.js';
import { pitchLabels, pitchRanges } from '../common/pitch-grades.js';
import { toByteArray, fromByteArray } from 'base64-js';

const coverKey = 'crux.cover';
const text = value => Text({}, [String(value)]);
const button = (label, onClick) => Button({ label, onClick });
let current = null;
let browser = null;
const pinDetails = pin => {
  try { return validatePinDetails({ kind: pin.kind, name: pin.name, note: pin.note ?? '' }); }
  catch (_) { return { kind: 'Pin', name: '', note: '' }; }
};
const journalState = (storage, startedAt) => ({ storage, startedAt, open: false, climbPage: 0, pinPage: 0, editor: null });

export function savedPinsView(storage, history, openSession, refresh) {
  if (!history) { if (browser?.storage === storage) { browser.revision++; browser.pending = null; } return null; }
  if (!browser || browser.storage !== storage) browser = { storage, kind: 'All', query: '', page: 0, revision: 0 };
  const state = browser;
  const revision = state.revision;
  const selectedAt = JSON.parse(storage.getItem('crux.view') || '{}').selected;
  const act = (action, redraw = true) => {
    try {
      const view = JSON.parse(storage.getItem('crux.view') || '{}');
      if (browser !== state || state.revision !== revision || !view.savedPins || view.selected !== selectedAt || (view.tab && view.tab !== 'Logbook')) return;
      state.message = ''; action(); state.error = '';
    } catch (error) { state.error = error.message; state.pending = null; redraw = true; }
    if (redraw) refresh();
  };
  const pins = [];
  history.forEach(({ session, favoritePins }) => {
    if (!['Outdoor', 'Boulder'].includes(session.mode) || !Array.isArray(session.gps?.pins)) return;
    session.gps.pins.slice(0, 12).forEach((point, index) => {
      if (!validFix(point)) return;
      const details = pinDetails(point);
      const favorite = Array.isArray(favoritePins) && favoritePins.includes(index + 1);
      if (state.favorites && !favorite) return;
      if (state.kind !== 'All' && details.kind !== state.kind) return;
      if (!(details.name + '\n' + details.note).toLowerCase().includes(state.query.trim().toLowerCase())) return;
      pins.push({ startedAt: session.startedAt, mode: session.mode, slot: index + 1, point, details, favorite });
    });
  });
  state.page = Math.max(0, Math.min(state.page, Math.ceil(pins.length / 5) - 1));
  const change = updates => act(() => { Object.assign(state, updates); state.pending = null; state.revision++; });
  const freshPin = (item, checkDetails = false) => {
    const entry = readHistory(storage).find(value => value.session.startedAt === item.startedAt && ['Outdoor', 'Boulder'].includes(value.session.mode));
    const point = entry?.session.gps?.pins?.[item.slot - 1];
    if (!samePin(point, item.point) || (checkDetails && JSON.stringify(pinDetails(point)) !== JSON.stringify(item.details))) throw Error('Pin changed or is no longer retained. Choose a pin from the current list.');
    return point;
  };
  const withPlace = (area, item) => {
    if (!area) throw Error('Select a map in Areas before adding a pin.');
    const point = freshPin(item, true), details = pinDetails(point), places = area.places || [];
    if (places.some(place => place.point.lat === point.lat && place.point.lon === point.lon)) throw Error('This location is already in the selected map.');
    return { ...area, places: [...places, {
      name: details.name || `Pin ${item.slot}`, kind: placeKinds.includes(details.kind) ? details.kind : 'Other', point: { lat: point.lat, lon: point.lon },
    }] };
  };
  const children = [text('Saved pins'), text('Climbing and Bouldering pins from retained sessions on this phone. Favorites stay with their session. Add to map creates a separate location copy only after confirmation.'),
    button(state.favorites ? 'Show all pins' : 'Favorites only', () => change({ favorites: !state.favorites, page: 0 })),
    View({}, ['All', ...pinKinds].map(kind => button(`${state.kind === kind ? '✓ ' : ''}${kind}`, () => change({ kind, page: 0 })))),
    text('Pin includes bare, unnamed watch pins.'),
    TextInput({ label: 'Search pin names / notes', value: state.query, onChange: query => change({ query: String(query).slice(0, 100), page: 0 }) }),
    text(`${pins.length} matching ${pins.length === 1 ? 'pin' : 'pins'} · page ${state.page + 1} of ${Math.max(1, Math.ceil(pins.length / 5))}`),
    ...pins.slice(state.page * 5, state.page * 5 + 5).map(item => View({}, [
      text(`${new Date(item.startedAt).toLocaleString()} · ${historyMode(item.mode)} · pin ${item.slot}`),
      text(`${item.details.name || 'Unnamed'} · ${item.details.kind} · ${item.point.lat.toFixed(5)}, ${item.point.lon.toFixed(5)}`),
      ...(item.details.note ? [text(item.details.note)] : []),
      button(`${item.favorite ? 'Unstar' : 'Star'} pin ${item.slot}`, () => act(() => {
        setFavoritePin(storage, item.startedAt, item.slot, item.point, !item.favorite);
        state.pending = null; state.revision++;
      })),
      button('Add to map · pin ' + item.slot, () => act(() => {
        const area = readArea(storage);
        validateArea(withPlace(area, item));
        state.pending = { item, raw: storage.getItem(areaKey), name: area.name };
        state.revision++;
      })),
      button('Open pin ' + item.slot, () => act(() => {
        const point = freshPin(item);
        current = { ...journalState(storage, item.startedAt), open: true, pinPage: Math.floor((item.slot - 1) / 5),
          editor: { type: 'pin', slot: item.slot, point: { ...point }, ...pinDetails(point) } };
        state.revision++;
        openSession(item.startedAt);
      }, false)),
    ])),
    ...(!pins.length ? [text('No saved pins match. Record GPS pins in Climbing or Bouldering, then sync the session to this phone.')] : []),
    ...(state.page ? [button('Previous saved pins', () => change({ page: state.page - 1 }))] : []),
    ...((state.page + 1) * 5 < pins.length ? [button('Next saved pins', () => change({ page: state.page + 1 }))] : []),
  ];
  const pending = state.pending;
  if (pending) children.push(
    text(`Copy ${pending.item.details.name || 'Pin ' + pending.item.slot} to selected map ${pending.name}? This creates a separate location copy with name and kind only. Session notes and timestamps are excluded.`),
    text(`${pending.item.point.lat.toFixed(5)}, ${pending.item.point.lon.toFixed(5)}. After copying, use Load area on the connected watch to transfer this map.`),
    button('Confirm add to map', () => act(() => {
      if (state.pending !== pending) return;
      if (storage.getItem(areaKey) !== pending.raw) throw Error('Selected map changed. Review the pin and map again.');
      selectArea(storage, withPlace(readArea(storage), pending.item));
      state.pending = null; state.revision++;
      state.message = `Location copied to ${pending.name}. Use Load area again on the connected watch to transfer the updated map.`;
    })), button('Cancel add to map', () => act(() => { if (state.pending === pending) { state.pending = null; state.revision++; } })),
  );
  if (state.message) children.push(text(state.message));
  if (state.error) children.push(text(state.error));
  return View({}, children);
}

export function parseCover(raw, startedAt) {
  if (typeof raw !== 'string' || raw.length > 60200) throw Error('Cover JSON is too large. Use a JPEG data URL up to 60000 characters.');
  const value = JSON.parse(raw);
  if (!value || Array.isArray(value) || Object.keys(value).length !== 2 || !Object.prototype.hasOwnProperty.call(value, 'cover')
      || !Number.isSafeInteger(value.startedAt) || value.startedAt < 0 || value.startedAt !== startedAt) throw Error('Cover must match this session.');
  const cover = value.cover;
  const prefix = 'data:image/jpeg;base64,';
  if (typeof cover !== 'string' || cover.length > 60000 || !cover.startsWith(prefix)) throw Error('Cover must be a local JPEG data URL up to 60000 characters.');
  const data = cover.slice(prefix.length);
  if (!data.length || data.length % 4) throw Error('Invalid JPEG Base64.');
  const bytes = toByteArray(data);
  if (fromByteArray(bytes) !== data) throw Error('Invalid JPEG Base64.');
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[bytes.length - 2] !== 255 || bytes[bytes.length - 1] !== 217) throw Error('Invalid JPEG image.');
  let dimensions = false;
  let scan = false;
  for (let i = 2; i < bytes.length - 2;) {
    if (bytes[i++] !== 255) throw Error('Invalid JPEG header.');
    while (bytes[i] === 255) i++;
    const marker = bytes[i++];
    const length = bytes[i] * 256 + bytes[i + 1];
    if (!Number.isInteger(length) || length < 2 || i + length > bytes.length - 2) throw Error('Invalid JPEG segment.');
    if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
      const height = bytes[i + 3] * 256 + bytes[i + 4];
      const width = bytes[i + 5] * 256 + bytes[i + 6];
      if (length < 8 || !(width >= 1 && width <= 480 && height >= 1 && height <= 480)) throw Error('Cover dimensions must be at most 480 pixels.');
      dimensions = true;
    }
    if (marker === 218) { scan = true; break; }
    i += length;
  }
  if (!dimensions || !scan) throw Error('JPEG dimensions or scan are missing.');
  return { startedAt, cover };
}

// Only small view state and the unsaved paste live in memory. Leaving the session discards them.
export function journalView(storage, entry, refresh = () => {}, editingElsewhere = false) {
  if (!entry || !['Indoor', 'Outdoor', 'Boulder', 'Hangboard'].includes(entry.session.mode)) { current = null; return null; }
  const session = entry.session;
  if (!current || current.storage !== storage || current.startedAt !== session.startedAt) current = journalState(storage, session.startedAt);
  const state = current;
  if (editingElsewhere) state.editor = null;
  const valid = editor => {
    try {
      const view = JSON.parse(storage.getItem('crux.view') || '{}');
      return current === state && view.selected === session.startedAt && (!view.tab || view.tab === 'Logbook')
        && (!editor || (state.editor === editor && view.editAttemptKey == null && view.editRoute == null));
    } catch (_) { return false; }
  };
  const act = (action, editor) => {
    if (!valid(editor)) return;
    try { action(); state.error = ''; } catch (error) { state.error = error.message; }
    refresh();
  };
  const latest = () => {
    const found = readHistory(storage).find(value => value.session.startedAt === session.startedAt);
    if (!found) throw Error('Session no longer retained.');
    return found;
  };
  const edit = editor => act(() => { state.editor = editor; });
  const children = [text('Journal'), button(state.open ? 'Close Journal' : 'Open Journal', () => act(() => {
    state.open = !state.open; state.editor = null; state.copy = false;
  }))];
  if (!state.open) return View({}, children);
  children.push(text(session.mode === 'Hangboard' ? 'Private session journal. Audio transfers separately from the watch.' : 'Beta and pin details are phone-only. Watch originals stay unchanged.'),
    button('Copy Journal JSON', () => act(() => { state.copy = !state.copy; })),
    ...(state.copy ? [text('Export this journal JSON for backup or compatible Crux imports. It includes the optional effort rating, session notes, route names and notes, beta, GPS and HR when recorded. Audio is separate. No upload. Keep the copied data private.'),
      TextInput({ label: 'Journal JSON', multiline: true, value: JSON.stringify({ ...session, journal: { notes: entry.notes || '', routes: entry.routes || {},
        ...(Number.isFinite(entry.effort) && entry.effort >= 0 && entry.effort <= 10 ? { effort: entry.effort } : {}) } }), onChange: () => {} })] : []));
  if (session.mode === 'Hangboard') return View({}, children);
  const page = (items, field, label, render) => {
    state[field] = Math.max(0, Math.min(state[field], Math.ceil(items.length / 5) - 1));
    children.push(...items.slice(state[field] * 5, state[field] * 5 + 5).map((item, index) => render(item, state[field] * 5 + index)),
      text(`${label} page ${state[field] + 1} of ${Math.max(1, Math.ceil(items.length / 5))}`));
    if (state[field]) children.push(button('Journal previous ' + label, () => act(() => { state[field]--; state.editor = null; })));
    if ((state[field] + 1) * 5 < items.length) children.push(button('Journal next ' + label, () => act(() => { state[field]++; state.editor = null; })));
  };
  const ranges = session.mode === 'Outdoor' ? pitchRanges(session.attempts) : [];
  page(session.attempts, 'climbPage', 'climbs', (attempt, index) => {
    const labels = session.mode === 'Outdoor' ? pitchLabels(attempt) : null;
    const key = attemptKey(session, index);
    const editor = state.editor;
    const open = editor?.type === 'beta' && editor.key === key;
    return View({}, [text(`Climb ${index + 1} · ${attempt.system || ''} ${attempt.grade || ''} · ${attempt.style}${labels ? ' · ' + ranges[index].label : ''}`),
      ...(labels ? [text(labels.map((grade, i) => `P${ranges[index].start + i} ${attempt.system} ${grade}`).join(' · '))] : []),
      ...(attempt.beta ? [text(attempt.beta)] : []),
      ...(!key ? [text('Beta editing unavailable for ambiguous climb timestamps.')] : open ? [
        TextInput({ label: 'Climb beta (phone only, up to 500 characters)', multiline: true, value: attempt.beta || '', onChange: value => act(() => {
          const found = latest();
          if (!found.session.attempts.some((_, i) => attemptKey(found.session, i) === key)) throw Error('Climb changed. Reopen its beta editor.');
          editAttempt(storage, session.startedAt, key, { beta: value });
        }, editor) }),
        button('Done beta', () => act(() => { state.editor = null; }, editor)),
      ] : [button('Edit beta ' + (index + 1), () => edit({ type: 'beta', key }))]),
    ]);
  });
  const pins = ['Outdoor', 'Boulder'].includes(session.mode) && Array.isArray(session.gps?.pins) ? session.gps.pins.slice(0, 12) : [];
  if (pins.length) page(pins, 'pinPage', 'pins', (pin, index) => {
    if (!validFix(pin)) return text(`Pin ${index + 1} · position unavailable`);
    const details = pinDetails(pin);
    const editor = state.editor;
    const open = editor?.type === 'pin' && editor.slot === index + 1;
    return View({}, [text(`Pin ${index + 1} · ${details.name || 'Unnamed'} · ${details.kind}`), ...(details.note ? [text(details.note)] : []),
      ...(open ? [
        View({}, pinKinds.map(kind => button(`${editor.kind === kind ? '✓ ' : ''}${kind}`, () => act(() => { editor.kind = kind; }, editor)))),
        TextInput({ label: 'Journal pin name (1–24 characters)', value: editor.name, onChange: value => act(() => { editor.name = String(value).slice(0, 24); }, editor) }),
        TextInput({ label: 'Journal pin note (optional, up to 100 characters)', value: editor.note, onChange: value => act(() => { editor.note = String(value).slice(0, 100); }, editor) }),
        button('Save pin details', () => act(() => {
          editPin(storage, session.startedAt, editor.slot, editor.point, validatePinDetails({ kind: editor.kind, name: editor.name, note: editor.note })); state.editor = null;
        }, editor)),
        button('Reset pin to watch', () => act(() => { editPin(storage, session.startedAt, editor.slot, editor.point, null); state.editor = null; }, editor)),
        button('Cancel pin details', () => act(() => { state.editor = null; }, editor)),
      ] : [button('Edit pin ' + (index + 1), () => edit({ type: 'pin', slot: index + 1, point: { ...pin }, ...details }))]),
    ]);
  });
  const rawCover = storage.getItem(coverKey);
  let cover;
  try { cover = rawCover ? parseCover(rawCover, session.startedAt).cover : null; } catch (_) {}
  if (cover) {
    try { children.push(typeof Image === 'function' ? Image({ src: cover, width: '100%' }) : text('Cover saved. This settings host cannot display images.')); }
    catch (_) { children.push(text('Cover saved. This settings host cannot display images.')); }
  }
  children.push(text('One local cover is kept on this phone, independent of history. Import JPEG cover JSON, up to 480 pixels and 60000 data URL characters. No network image links.'),
    button('Import cover JSON', () => edit({ type: 'cover', raw: '' })));
  if (rawCover) children.push(button('Clear phone cover', () => edit({ type: 'clear', expected: rawCover })));
  const editor = state.editor;
  if (editor?.type === 'cover') children.push(
    TextInput({ label: 'Cover JSON', multiline: true, value: editor.raw, onChange: value => act(() => { editor.raw = String(value).slice(0, 60201); editor.confirm = false; }, editor) }),
    ...(editor.confirm ? [text('Replace the phone’s existing cover? Only one session cover is kept.'),
      button('Confirm replace cover', () => act(() => {
        if (storage.getItem(coverKey) !== editor.expected) throw Error('Cover changed. Review the import again.');
        storage.setItem(coverKey, JSON.stringify(parseCover(editor.raw, session.startedAt))); state.editor = null;
      }, editor))] : [button('Save cover', () => act(() => {
        const payload = parseCover(editor.raw, session.startedAt);
        if (storage.getItem(coverKey)) { editor.confirm = true; editor.expected = storage.getItem(coverKey); }
        else { storage.setItem(coverKey, JSON.stringify(payload)); state.editor = null; }
      }, editor))]),
    button('Cancel cover import', () => act(() => { state.editor = null; }, editor)));
  if (editor?.type === 'clear') children.push(text('Clear the one phone cover? Session history is kept.'),
    button('Confirm clear cover', () => act(() => {
      if (storage.getItem(coverKey) !== editor.expected) throw Error('Cover changed. Review it before clearing.');
      storage.removeItem(coverKey); state.editor = null;
    }, editor)), button('Cancel clear cover', () => act(() => { state.editor = null; }, editor)));
  if (state.error) children.push(text(state.error));
  return View({}, children);
}
