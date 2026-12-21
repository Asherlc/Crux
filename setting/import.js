import { historyMode } from '../common/load.js';
import { readImports } from '../common/import.js';
import { importActivities } from '../common/companion.js';

const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6' } }, [String(value)]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const row = children => View({ style: { display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '8px 0' } }, children);
const duration = ms => `${Math.floor(ms / 60000)}m ${Math.floor(ms / 1000) % 60}s`;
const measure = (value, unit) => Number.isFinite(value) ? `${Math.round(value * 10) / 10} ${unit}` : '—';
let current = null;
function topLevel(storage) {
  try {
    const view = JSON.parse(storage.getItem('crux.view') || '{}');
    return view && !Array.isArray(view) && (!view.tab || view.tab === 'Logbook') && view.selected == null && !view.savedPins;
  } catch (_) { return false; }
}
function clear(state) {
  state.raw = ''; state.items = null; state.reviewed = ''; state.index = 0; state.confirm = false;
}

export function importView(storage, refresh) {
  if (refresh === null || !topLevel(storage)) {
    if (current?.storage === storage) { clear(current); current = null; }
    return null;
  }
  if (!current || current.storage !== storage) current = { storage, revision: 0, open: false, message: '', error: '', raw: '', items: null, index: 0 };
  const state = current, revision = ++state.revision;
  const active = () => current === state && state.revision === revision && topLevel(storage);
  const act = action => {
    if (!active()) return;
    try { state.error = ''; action(); }
    catch (error) { state.confirm = false; state.error = error.message || String(error); }
    state.revision++; refresh();
  };
  const children = [Button({
    label: state.open ? 'Close import' : 'Import activities',
    onClick: () => act(() => {
      clear(state); state.open = !state.open; state.message = '';
    }),
  })];
  if (state.open) {
    children.push(text('Paste a compatible activity JSON file. Review before saving.'),
      TextInput({ label: 'Activity JSON', multiline: true, value: state.raw, onChange: value => {
        if (!active()) return;
        // Keep this native input mounted while invalidating every reviewed action.
        state.raw = String(value); state.items = null; state.reviewed = ''; state.confirm = false;
        state.message = ''; state.error = '';
      } }),
      button('Review activities', () => act(() => {
        state.items = null; state.confirm = false;
        state.items = readImports(state.raw); state.reviewed = state.raw; state.index = 0; state.message = '';
      })),
      text('GPS and heart rate stay on this phone. Up to 100 saved activities including imports. Duplicate start seconds are skipped, including trash. No activities are evicted.'));
    if (state.items) {
      const items = state.items, index = state.index, session = items[index], reviewed = state.reviewed;
      const unchanged = () => state.items === items && state.reviewed === reviewed && state.raw === reviewed;
      const reviewedAction = action => act(() => { if (!unchanged()) throw Error('JSON changed. Review again.'); action(); });
      const meta = session.imported;
      const retained = session.trace.filter(point => point.slice(1).some(value => value !== null)).length;
      const gps = (session.trace || []).some(point => point[3] !== null && point[4] !== null);
      children.push(text(`Activity ${index + 1} of ${items.length} · ${meta.format} · ${historyMode(session.mode)}`),
        text(new Date(session.startedAt).toLocaleString()),
        text(`Active ${duration(session.finishedAt - session.startedAt - session.pausedMs)} · elapsed ${duration(session.finishedAt - session.startedAt)}`),
        text(`${session.attempts.length} mapped ${session.attempts.length === 1 ? 'climb' : 'climbs'} · ${retained} of ${meta.sourceSamples} observations`),
        text(`Average HR ${measure(meta.avgHeartRate, 'bpm')} · max ${measure(meta.maxHeartRate, 'bpm')}`),
        text(`Overall distance ${measure(meta.distanceM, 'm')} · overall gain ${measure(meta.gainM, 'm')}`),
        text(gps ? 'Includes GPS coordinates' : 'No GPS coordinates included'),
        row([...(index > 0 ? [button('Previous activity', () => reviewedAction(() => { state.index--; state.confirm = false; }))] : []),
          ...(index + 1 < items.length ? [button('Next activity', () => reviewedAction(() => { state.index++; state.confirm = false; }))] : [])]),
        button('Import reviewed activities', () => reviewedAction(() => { state.confirm = true; })));
      if (state.confirm) children.push(text(`Save ${items.length} reviewed ${items.length === 1 ? 'activity' : 'activities'} to this phone?`),
        button('Confirm import', () => reviewedAction(() => {
          if (!state.confirm) return;
          const result = importActivities(storage, reviewed);
          clear(state); state.message = `Added ${result.added} · skipped ${result.skipped}`;
        })), button('Cancel confirmation', () => reviewedAction(() => { state.confirm = false; })));
    }
    children.push(button('Cancel import', () => act(() => { clear(state); state.open = false; state.message = ''; })));
  }
  if (state.message) children.push(text(state.message));
  if (state.error) children.push(text(state.error));
  return View({}, children);
}
