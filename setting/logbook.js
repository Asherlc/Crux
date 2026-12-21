import { bulkJSON, readHistory, validateRange, getTotals, setActivity, deleteActivity, readDeleted, restoreActivity, eraseActivity } from '../common/companion.js';
import { matchesMode } from '../common/load.js';
import { localDay } from '../common/analytics.js';
import { hangProgress } from '../common/hangboard.js';
import { pitchLabels } from '../common/pitch-grades.js';

const names = { all: 'All modes', Climbing: 'Climbing', Indoor: 'Climbing', Outdoor: 'Climbing', Boulder: 'Bouldering', Hangboard: 'Hangboard' };
const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6' } }, [String(value)]);
const button = (label, onClick, primary = false) => Button({ label, onClick, ...(primary ? { color: 'primary' } : {}) });
const caption = value => Text({ style: { color: '#afbecd', fontSize: '13px', lineHeight: '1.5', margin: '6px 0' } }, [value]);
const row = children => View({ style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', margin: '8px 0' } }, children);
let book = null;
let detail = null;

function searchText(entry) {
  return [entry.title,
    ...Object.values(entry.routes || {}).flatMap(route => [route?.name, route?.notes]),
    ...entry.session.attempts.flatMap(attempt => [attempt.routeName, `${attempt.system || ''} ${attempt.grade || ''}`, attempt.beta,
      ...(entry.session.mode === 'Outdoor' ? (pitchLabels(attempt) || []).map(grade => `${attempt.system} ${grade}`) : []),
    ]),
  ].filter(value => typeof value === 'string').join('\n').toLowerCase();
}
function tagged(entry, tag) {
  if (tag === 'Notes') return Boolean(Object.values(entry.routes || {}).some(route => route?.notes) || entry.session.attempts.some(attempt => attempt.beta));
  if (tag === 'Effort') return Number.isFinite(entry.effort);
  if (tag === 'Workout plan') return Boolean(entry.session.plan);
  return true;
}
function summary(entry) {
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
  return `${names[s.mode] || s.mode} · ${volume}`;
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
      if (book !== state || state.revision !== revision || view.selected !== selectedAt || (view.tab && view.tab !== 'Logbook')) return;
      action(); state.error = '';
    } catch (error) { state.error = error.message; redraw = true; }
    state.revision++; if (redraw) refresh();
  };
  const activeIds = new Set(history.map(entry => entry.session.startedAt));
  const tags = ['All tags', 'Notes', 'Effort'];
  if (history.some(entry => entry.session.plan)) tags.push('Workout plan');
  else if (state.tag === 'Workout plan') state.tag = 'All tags';
  const hasHangboardHistory = history.some(entry => entry.session.mode === 'Hangboard');
  if (state.mode === 'Indoor' || state.mode === 'Outdoor') state.mode = 'Climbing';
  state.selected = new Set([...state.selected].filter(id => activeIds.has(id)));
  const filter = entries => entries.filter(entry => {
    const s = entry.session, date = localDay(s.startedAt);
    return matchesMode(s.mode, state.mode) && (!state.range || ((!state.range.from || date >= state.range.from) && (!state.range.to || date <= state.range.to)))
      && tagged(entry, state.tag) && searchText(entry).includes(state.query.trim().toLowerCase());
  });
  const filtered = filter(history);
  const change = changes => act(() => { Object.assign(state, changes); state.page = 0; state.generated = false; });
  const children = [row([
    caption(`${filtered.length} of ${history.length} activities`),
    button(state.filters ? 'Hide filters' : 'Filters', () => act(() => { state.filters = !state.filters; })),
  ])];
  if (state.filters) children.push(
    row(['all', 'Climbing', 'Boulder', ...(hasHangboardHistory ? ['Hangboard'] : [])].map(mode => button(`${state.mode === mode ? '✓ ' : ''}${names[mode]}`, () => change({ mode }), state.mode === mode))),
    TextInput({ label: 'Search activities', value: state.query, onChange: query => change({ query: String(query).slice(0, 200) }) }),
    TextInput({ label: 'From date (YYYY-MM-DD)', value: state.from, onChange: from => act(() => { state.from = String(from).slice(0, 10); }) }),
    TextInput({ label: 'To date (YYYY-MM-DD)', value: state.to, onChange: to => act(() => { state.to = String(to).slice(0, 10); }) }),
    button('Apply date range', () => act(() => { state.range = validateRange({ from: state.from.trim(), to: state.to.trim() }); state.page = 0; state.generated = false; })),
    row(tags.map(tag => button(`${state.tag === tag ? '✓ ' : ''}${tag}`, () => change({ tag }), state.tag === tag))),
    button('Reset filters', () => change({ mode: 'all', tag: 'All tags', query: '', from: '', to: '', range: null })),
    text('Dates use local time. Search includes activity titles, routes, notes, grades and beta.'));
  const toggleExport = button(state.bulk ? 'Close bulk export' : 'Bulk export', () => act(() => { state.bulk = !state.bulk; state.generated = false; }));
  if (state.bulk) children.push(toggleExport,
    text('Export selected activities as JSON for backup or compatible Crux imports. Includes recorded location, pins, notes, beta and HR when present. Keep the copied JSON private.'),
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
  const card = content => View({ style: {
    backgroundColor: '#19212a', borderRadius: '14px', padding: '12px 14px', marginBottom: '10px',
  } }, content);
  const title = value => Text({ style: { color: '#f6f8fb', fontSize: '18px', fontWeight: 'bold', overflowWrap: 'anywhere' } }, [value]);
  children.push(...filtered.slice(state.page * 5, state.page * 5 + 5).map(entry => card([
    ...(entry.title ? [title(entry.title)] : []),
    caption(new Date(entry.session.startedAt).toLocaleString()),
    button(summary(entry), () => act(() => {
      const latest = readHistory(storage).find(value => value.session.startedAt === entry.session.startedAt);
      if (!latest || latest.session.finishedAt !== entry.session.finishedAt) throw Error('Activity changed. Choose it from the current list.');
      openSession(entry.session.startedAt);
    }, false)),
    ...(state.bulk ? [button(state.selected.has(entry.session.startedAt) ? 'Remove from export' : 'Select for export', () => act(() => {
      if (state.selected.has(entry.session.startedAt)) state.selected.delete(entry.session.startedAt); else state.selected.add(entry.session.startedAt);
      state.generated = false;
    }))] : []),
  ])));
  if (filtered.length > 5) children.push(text(`Page ${state.page + 1} of ${Math.ceil(filtered.length / 5)}`), row([
    ...(state.page ? [button('Previous', () => act(() => { state.page--; }))] : []),
    ...((state.page + 1) * 5 < filtered.length ? [button('Next', () => act(() => { state.page++; }))] : []),
  ]));
  if (!filtered.length) children.push(history.length ? text('No activities match these filters.') : card([
    title('No sessions yet'),
    caption('Finish a Crux session on your watch and sync it with Zepp. Stay connected until the watch confirms the save.'),
  ]));
  children.push(row([
    ...(!state.bulk ? [toggleExport] : []),
    button(state.trash ? 'Close recently deleted' : 'Recently deleted', () => act(() => { state.trash = !state.trash; state.confirm = null; })),
  ]));
  if (state.trash) {
    try {
      const deleted = readDeleted(storage);
      state.trashPage = Math.max(0, Math.min(state.trashPage, Math.ceil(deleted.length / 5) - 1));
      children.push(text('Deleted phone activities remain for 30 days. Watch copies remain on the watch.'));
      deleted.slice(state.trashPage * 5, state.trashPage * 5 + 5).forEach(entry => {
        const id = entry.session.startedAt, at = entry.deletedAt;
        children.push(text([new Date(entry.session.startedAt).toLocaleString(), entry.title, summary(entry)].filter(Boolean).join(' · ')), text(`${Math.max(0, Math.ceil((at + 30 * 86400000 - Date.now()) / 86400000))} days remaining`),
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
    children.push(caption('This phone keeps the newest 100 active activities. Recently deleted holds up to 100 activities for 30 days.'));
  }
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
    text(entry.trainingExcluded ? 'Excluded from rolling load and effort totals. Activity counts stay included.' : 'Included in rolling load and effort totals when measurements are available.'),
    button(entry.trainingExcluded ? 'Include in load' : 'Exclude from load', () => act(() => update({ trainingExcluded: !entry.trainingExcluded }))),
    ...(state.confirm ? [text('Move this phone activity to Recently deleted for 30 days? The watch keeps its copy. A sync of the same activity requires restoring or erasing the deleted copy first.'),
      button('Confirm delete activity', () => act(() => {
        if (!state.confirm) return;
        deleteActivity(storage, state.id, state.end); detail = null; goHome();
      }, false)), button('Cancel delete activity', () => act(() => { state.confirm = false; }))]
      : [button('Delete activity', () => act(() => { state.confirm = true; }))]));
  if (state.error) children.push(text(state.error));
  return View({}, children);
}
