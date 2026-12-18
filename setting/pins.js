import { pinKinds, validatePinDetails } from '../common/live-map.js';
import { validFix } from '../common/outdoor.js';

const key = 'crux.livePin';
const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6' } }, [String(value)]);
const button = (label, onClick) => Button({ label, onClick });
const detailsOf = value => validatePinDetails({ kind: value.kind, name: value.name, note: value.note ?? '' });
const active = (frame, receivedAt) => frame && ['Outdoor', 'Boulder'].includes(frame.mode)
  && ['approach', 'prep', 'rest', 'climb', 'descent'].includes(frame.phase)
  && Number.isSafeInteger(frame.startedAt) && frame.startedAt >= 0 && Number.isSafeInteger(frame.at) && frame.at >= frame.startedAt
  && Number.isFinite(receivedAt) && Date.now() >= receivedAt && Date.now() - receivedAt < 6000
  && frame.map && Array.isArray(frame.map.pins) && frame.map.pins.length <= 12;
const hasFix = frame => validFix(frame.map.fix) && Number.isSafeInteger(frame.map.fixAt)
  && frame.map.fixAt >= 0 && frame.map.fixAt <= frame.at && frame.at - frame.map.fixAt <= 15000;
const pending = draft => draft && Object.prototype.hasOwnProperty.call(draft, 'id');
const expired = (draft, frame) => Number.isSafeInteger(draft?.id) && frame.at - draft.id >= 6000;
const sameDraft = (a, b) => a && b && ['startedAt', 'id', 'kind', 'name', 'note'].every(field => a[field] === b[field]);

// The side service validates snapshots and owns acknowledgements, expiry and teardown.
export function livePinView(storage, frame, receivedAt) {
  if (!active(frame, receivedAt)) return null;
  const latest = () => {
    try {
      if (JSON.parse(storage.getItem('crux.view') || '{}').tab !== 'Live') return null;
      const value = JSON.parse(storage.getItem('crux.live') || 'null');
      return value && active(value.frame, value.receivedAt) && value.frame.startedAt === frame.startedAt ? value.frame : null;
    } catch (_) { return null; }
  };
  const read = () => {
    try { return JSON.parse(storage.getItem(key) || 'null'); } catch (_) { return null; }
  };
  const writeDraft = changes => {
    const current = read();
    if (!latest() || !current || current.startedAt !== frame.startedAt || pending(current)) return;
    storage.setItem(key, JSON.stringify({ ...current, ...changes }));
  };
  const draft = read();
  const currentDraft = draft && draft.startedAt === frame.startedAt ? draft : null;
  const pins = frame.map.pins;
  const children = [text('Watch pins'), text(`${pins.length}/12 slots used · numbered in watch order`),
    ...pins.flatMap((pin, index) => {
      if (!validFix(pin)) return [];
      let details;
      try { details = detailsOf(pin); } catch (_) {}
      return [text(`${index + 1}. ${details ? `${details.name} · ${details.kind}` : 'Pin'} · ${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}`),
        ...(details?.note ? [text(details.note)] : [])];
    }),
    ...(!pins.length ? [text('No pins on this watch session.')] : []),
    text('Save pin requests the next reported watch GPS fix, which may differ from the position displayed now. The watch can confirm within 6 seconds. A pin appears here after the watch confirms it.'),
  ];
  if (!hasFix(frame)) children.push(text('Waiting for a fresh watch GPS fix. Keep GPS, Live phone and Live map on.'));
  if (currentDraft && pending(currentDraft)) {
    const echoed = pins.findIndex(pin => pin.id === currentDraft.id);
    children.push(text(echoed >= 0 ? `Pin ${echoed + 1} saved on watch.` : expired(currentDraft, frame) ? 'Pin request expired. Check the watch pins before making a new request.' : 'Waiting for the watch to confirm this pin.'));
    if (expired(currentDraft, frame)) children.push(button('Clear expired request', () => {
      const live = latest();
      const current = read();
      if (live && sameDraft(current, currentDraft) && expired(current, live)) storage.removeItem(key);
    }));
  } else if (currentDraft) {
    children.push(text('Pin type'), View({ style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } }, pinKinds.map(kind =>
      button(`${currentDraft.kind === kind ? '✓ ' : ''}${kind}`, () => writeDraft({ kind })))),
    TextInput({ label: 'Pin name (1–24 characters)', value: currentDraft.name || '', onChange: name => writeDraft({ name: String(name).slice(0, 24) }) }),
    TextInput({ label: 'Pin note (optional, up to 100 characters)', value: currentDraft.note || '', multiline: true, onChange: note => writeDraft({ note: String(note).slice(0, 100) }) }));
    try { detailsOf(currentDraft); } catch (error) { children.push(text(error.message)); }
    children.push(button('Save pin', () => {
      const live = latest();
      const current = read();
      if (!live || !hasFix(live) || live.map.pins.length >= 12 || !current || current.startedAt !== live.startedAt || pending(current)) return;
      let details;
      try { details = detailsOf(current); } catch (_) { return; }
      storage.setItem(key, JSON.stringify({ startedAt: live.startedAt, ...details, id: live.at }));
    }), button('Cancel pin draft', () => {
      const current = read();
      if (sameDraft(current, currentDraft) && !pending(current)) storage.removeItem(key);
    }));
  } else if (pins.length >= 12) children.push(text('All 12 pin slots are used.'));
  else if (hasFix(frame)) children.push(button('Add pin', () => {
    const live = latest();
    if (!live || !hasFix(live) || live.map.pins.length >= 12 || storage.getItem(key) != null) return;
    storage.setItem(key, JSON.stringify({ startedAt: live.startedAt, kind: 'Pin', name: '', note: '' }));
  }));
  return View({ style: { backgroundColor: '#172330', padding: '16px', marginTop: '12px' } }, children);
}
