import { readHistory, validateRange, getTotals, setActivity, deleteActivity, readDeleted, restoreActivity, eraseActivity } from '../common/companion.js';
import { localDay } from '../common/analytics.js';
import { validFix } from '../common/outdoor.js';
import { hangProgress } from '../common/hangboard.js';
import { bytes } from '../common/areas.js';
import { pitchLabels } from '../common/pitch-grades.js';

const names = { all: 'All modes', Indoor: 'Indoor climbing', Outdoor: 'Outdoor climbing', Mountain: 'Mountain', Boulder: 'Bouldering', Hangboard: 'Hangboard' };
const tags = ['All tags', 'Notes', 'Effort', 'GPS or pins', 'Workout plan'];
const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6' } }, [String(value)]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const row = children => View({ style: { display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '8px 0' } }, children);
let book = null;
let detail = null;
const pins = entry => Array.isArray(entry.session.gps?.pins) ? entry.session.gps.pins : [];

function searchText(entry) {
  return [entry.title, entry.notes,
    ...Object.values(entry.routes || {}).flatMap(route => [route?.name, route?.notes]),
    ...entry.session.attempts.flatMap(attempt => [attempt.routeName, `${attempt.system || ''} ${attempt.grade || ''}`, attempt.beta,
      ...(entry.session.mode === 'Outdoor' ? (pitchLabels(attempt) || []).map(grade => `${attempt.system} ${grade}`) : []),
    ]),
    ...pins(entry).flatMap(pin => [pin?.name, pin?.note]),
  ].filter(value => typeof value === 'string').join('\n').toLowerCase();
}
function tagged(entry, tag) {
  if (tag === 'Notes') return Boolean(entry.notes || Object.values(entry.routes || {}).some(route => route?.notes) || entry.session.attempts.some(attempt => attempt.beta) || pins(entry).some(pin => pin?.note));
  if (tag === 'Effort') return Number.isFinite(entry.effort);
  if (tag === 'Workout plan') return Boolean(entry.session.plan);
  if (tag === 'GPS or pins') return validFix(entry.session.gps?.start) || pins(entry).some(validFix) || (Array.isArray(entry.session.trace) && entry.session.trace.some(point => Array.isArray(point) && validFix({ lat: point[3], lon: point[4] })));
  return true;
}
function label(entry) {
  const s = entry.session;
  let volume;
  if (s.mode === 'Hangboard') {
    const progress = hangProgress(s, s.finishedAt);
    const seconds = progress ? Math.round(progress.hangMs / 1000) : 0;
    volume = progress ? `${progress.done} completed timed ${progress.done === 1 ? 'hold' : 'holds'} · ${Math.floor(seconds / 60)}m ${seconds % 60}s hanging` : 'Hangboard timing unavailable';
  } else if (s.mode === 'Outdoor') {
    const pitches = getTotals(s, s.finishedAt).pitches;
    volume = `${pitches} ${pitches === 1 ? 'pitch' : 'pitches'}`;
  } else volume = `${s.attempts.length} ${s.attempts.length === 1 ? 'attempt' : 'attempts'}`;
  return `${new Date(s.startedAt).toLocaleString()} · ${entry.title ? entry.title + ' · ' : ''}${s.mode === 'Outdoor' && s.mountain === true ? names.Mountain : names[s.mode] || s.mode} · ${volume}`;
}

function bulkJSON(entries) {
  if (!entries.length || entries.length > 100) throw Error('Select 1 to 100 active activities.');
  const sessions = entries.map(entry => entry.session);
  if (sessions.some(session => bytes(JSON.stringify(session)) > 2 * 1024 * 1024)) throw Error('A selected session exceeds the 2 MiB converter limit.');
  const json = JSON.stringify({ sessions });
  if (bytes(json) > 16 * 1024 * 1024) throw Error('Selected sessions exceed the 16 MiB converter limit. Choose fewer activities.');
  return json;
}

// Search and selection stay in memory. Requested JSON is derived from each current render.
export function logbookView(storage, history, refresh = () => {}, openSession = () => {}) {
  if (!history) { if (book?.storage === storage) { book.revision++; book.generated = false; book.confirm = null; } return null; }
  if (!book || book.storage !== storage) book = { storage, revision: 0, mode: 'all', tag: 'All tags', query: '', from: '', to: '', range: null, page: 0, trashPage: 0, selected: new Set() };
  const state = book, revision = ++state.revision;
  const selectedAt = JSON.parse(storage.getItem('crux.view') || '{}').selected;
  const act = (action, redraw = true) => {
    try {
      const view = JSON.parse(storage.getItem('crux.view') || '{}');
      if (book !== state || state.revision !== revision || view.selected !== selectedAt || view.savedPins || (view.tab && view.tab !== 'Logbook')) return;
      action(); state.error = '';
    } catch (error) { state.error = error.message; redraw = true; }
    state.revision++; if (redraw) refresh();
  };
  const activeIds = new Set(history.map(entry => entry.session.startedAt));
  state.selected = new Set([...state.selected].filter(id => activeIds.has(id)));
  const filter = entries => entries.filter(entry => {
    const s = entry.session, date = localDay(s.startedAt);
    return (state.mode === 'all' || s.mode === state.mode || (state.mode === 'Mountain' && s.mode === 'Outdoor' && s.mountain === true)) && (!state.range || ((!state.range.from || date >= state.range.from) && (!state.range.to || date <= state.range.to)))
      && tagged(entry, state.tag) && searchText(entry).includes(state.query.trim().toLowerCase());
  });
  const filtered = filter(history);
  const change = changes => act(() => { Object.assign(state, changes); state.page = 0; state.generated = false; });
  const children = [button(state.filters ? 'Hide filters' : 'Filters', () => act(() => { state.filters = !state.filters; })),
    text(`${filtered.length} of ${history.length} activities`)];
  if (state.filters) children.push(
    row(Object.keys(names).map(mode => button(`${state.mode === mode ? '✓ ' : ''}${names[mode]}`, () => change({ mode })))),
    TextInput({ label: 'Search activities', value: state.query, onChange: query => change({ query: String(query).slice(0, 200) }) }),
    TextInput({ label: 'From date (YYYY-MM-DD)', value: state.from, onChange: from => act(() => { state.from = String(from).slice(0, 10); }) }),
    TextInput({ label: 'To date (YYYY-MM-DD)', value: state.to, onChange: to => act(() => { state.to = String(to).slice(0, 10); }) }),
    button('Apply date range', () => act(() => { state.range = validateRange({ from: state.from.trim(), to: state.to.trim() }); state.page = 0; state.generated = false; })),
    row(tags.map(tag => button(`${state.tag === tag ? '✓ ' : ''}${tag}`, () => change({ tag })))),
    button('Reset filters', () => change({ mode: 'all', tag: 'All tags', query: '', from: '', to: '', range: null })),
    text('Dates use local time. Search includes activity titles, routes, notes, grades and beta.'));
  children.push(button(state.bulk ? 'Close bulk export' : 'Bulk export', () => act(() => { state.bulk = !state.bulk; state.generated = false; })));
  if (state.bulk) children.push(
    text('Copy into offline Crux-FIT.html, or Crux-Planner.html to compare recorded activities with the program preview. Includes recorded location, pins, notes, beta and HR when present. Keep the copied JSON private.'),
    text('Converter limits are 16 MiB total and 2 MiB per session.'),
    row([button('Select all activities', () => act(() => { state.selected = new Set(history.map(entry => entry.session.startedAt)); state.generated = false; })),
      button('Select filtered activities', () => act(() => { state.selected = new Set(filtered.map(entry => entry.session.startedAt)); state.generated = false; })),
      button('Clear export selection', () => act(() => { state.selected.clear(); state.generated = false; }))]),
    text(`${state.selected.size} selected across all pages`),
    button('Generate bulk JSON', () => act(() => {
      if (!state.selected.size) throw Error('Select 1 to 100 active activities.');
      state.generated = true;
    })));
  if (state.bulk && state.generated) {
    try {
      const json = bulkJSON(history.filter(entry => state.selected.has(entry.session.startedAt)));
      children.push(TextInput({ label: 'Bulk session JSON', multiline: true, value: json, onChange: () => {} }));
    } catch (error) { state.error = error.message; state.generated = false; }
  }
  state.page = Math.max(0, Math.min(state.page, Math.ceil(filtered.length / 5) - 1));
  children.push(...filtered.slice(state.page * 5, state.page * 5 + 5).map(entry => View({ style: { margin: '10px 0' } }, [
    button(label(entry), () => act(() => {
      const latest = readHistory(storage).find(value => value.session.startedAt === entry.session.startedAt);
      if (!latest || latest.session.finishedAt !== entry.session.finishedAt) throw Error('Activity changed. Choose it from the current list.');
      openSession(entry.session.startedAt);
    }, false)),
    ...(state.bulk ? [button(state.selected.has(entry.session.startedAt) ? 'Remove from export' : 'Select for export', () => act(() => {
      if (state.selected.has(entry.session.startedAt)) state.selected.delete(entry.session.startedAt); else state.selected.add(entry.session.startedAt);
      state.generated = false;
    }))] : []),
  ])));
  if (filtered.length) children.push(text(`Page ${state.page + 1} of ${Math.ceil(filtered.length / 5)}`), row([
    ...(state.page ? [button('Previous', () => act(() => { state.page--; }))] : []),
    ...((state.page + 1) * 5 < filtered.length ? [button('Next', () => act(() => { state.page++; }))] : []),
  ]));
  else children.push(text(history.length ? 'No activities match these filters.' : 'Connect your watch to Zepp, finish a Crux session and sync it. Keep Zepp connected until the watch confirms the save.'));
  children.push(button(state.trash ? 'Close recently deleted' : 'Recently deleted', () => act(() => { state.trash = !state.trash; state.confirm = null; })));
  if (state.trash) {
    try {
      const deleted = readDeleted(storage);
      state.trashPage = Math.max(0, Math.min(state.trashPage, Math.ceil(deleted.length / 5) - 1));
      children.push(text('Deleted phone activities remain for 30 days. Watch copies remain on the watch.'));
      deleted.slice(state.trashPage * 5, state.trashPage * 5 + 5).forEach(entry => {
        const id = entry.session.startedAt, at = entry.deletedAt;
        children.push(text(label(entry)), text(`${Math.max(0, Math.ceil((at + 30 * 86400000 - Date.now()) / 86400000))} days remaining`),
          button('Restore activity', () => act(() => { restoreActivity(storage, id, at); state.generated = false; })),
          button('Erase permanently', () => act(() => { state.confirm = { id, at }; })));
        const confirm = state.confirm;
        if (confirm?.id === id && confirm.at === at) children.push(text('Permanently erase this phone activity and its phone edits? The watch copy remains.'),
          button('Confirm permanent erase', () => act(() => { if (state.confirm !== confirm) return; eraseActivity(storage, id, at); state.confirm = null; })),
          button('Cancel permanent erase', () => act(() => { state.confirm = null; })));
      });
      if (!deleted.length) children.push(text('Recently deleted is empty.'));
      else children.push(text(`Deleted page ${state.trashPage + 1} of ${Math.ceil(deleted.length / 5)}`), row([
        ...(state.trashPage ? [button('Previous deleted', () => act(() => { state.trashPage--; state.confirm = null; }))] : []),
        ...((state.trashPage + 1) * 5 < deleted.length ? [button('Next deleted', () => act(() => { state.trashPage++; state.confirm = null; }))] : []),
      ]));
    } catch (error) { children.push(text(error.message)); }
  }
  children.push(text('This phone keeps the newest 100 active activities. Recently deleted holds up to 100 activities for 30 days.'));
  if (state.error) children.push(text(state.error));
  return View({}, children);
}

export function activityDetails(storage, entry, refresh = () => {}, goHome = () => {}) {
  if (!entry) { detail = null; return null; }
  const s = entry.session;
  if (!detail || detail.storage !== storage || detail.id !== s.startedAt || detail.end !== s.finishedAt) detail = { storage, id: s.startedAt, end: s.finishedAt, revision: 0, title: entry.title || '', open: false };
  const state = detail, revision = ++state.revision;
  const act = (action, redraw = true) => {
    try {
      const view = JSON.parse(storage.getItem('crux.view') || '{}');
      if (detail !== state || state.revision !== revision || view.selected !== state.id || (view.tab && view.tab !== 'Logbook')) return;
      action(); state.error = '';
    } catch (error) { state.error = error.message; redraw = true; }
    state.revision++; if (redraw) refresh();
  };
  const update = changes => {
    const latest = readHistory(storage).find(value => value.session.startedAt === state.id);
    if (!latest || latest.session.finishedAt !== state.end) throw Error('Activity changed. Reopen its options.');
    setActivity(storage, state.id, changes);
  };
  const children = [button(state.open ? 'Close activity options' : 'Activity options', () => act(() => { state.open = !state.open; state.confirm = false; }))];
  if (state.open) children.push(
    TextInput({ label: 'Activity title (1–80 characters)', value: state.title, onChange: title => act(() => { state.title = String(title).slice(0, 80); state.confirm = false; }) }),
    button('Save title', () => act(() => update({ title: state.title }))),
    button('Reset title', () => act(() => { update({ title: '' }); state.title = ''; })),
    text(entry.trainingExcluded ? 'Excluded from rolling training and effort totals. Activity counts stay included.' : 'Included in rolling training and effort totals when measurements are available.'),
    button(entry.trainingExcluded ? 'Include in training' : 'Exclude from training', () => act(() => update({ trainingExcluded: !entry.trainingExcluded }))),
    ...(state.confirm ? [text('Move this phone activity to Recently deleted for 30 days? The watch keeps its copy. A sync of the same activity requires restoring or erasing the deleted copy first.'),
      button('Confirm delete activity', () => act(() => {
        if (!state.confirm) return;
        deleteActivity(storage, state.id, state.end); detail = null; goHome();
      }, false)), button('Cancel delete activity', () => act(() => { state.confirm = false; }))]
      : [button('Delete activity', () => act(() => { state.confirm = true; }))]));
  if (state.error) children.push(text(state.error));
  return View({}, children);
}
