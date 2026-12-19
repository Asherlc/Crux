import { attemptKeys, editAttempt, readHistory } from '../common/companion.js';
import { pitchLabels, pitchRanges, pitchResult } from '../common/pitch-grades.js';
import { maxRoutePitches } from '../common/outdoor.js';

const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6' } }, [String(value)]);
const button = (label, onClick) => Button({ label, onClick });
const row = children => View({ style: { display: 'flex', flexWrap: 'wrap', gap: '8px', margin: '8px 0' } }, children);
let current = null;

function source(entry, index) {
  const session = entry && entry.session, attempt = session && session.attempts[index];
  if (!session || session.mode !== 'Outdoor' || !attempt || !Number.isInteger(attempt.pitchCount)
      || attempt.pitchCount < 2 || attempt.pitchCount > maxRoutePitches) return null;
  const key = attemptKeys(session)[index];
  if (!key) return null;
  const range = pitchRanges(session.attempts)[index];
  const override = entry.edits && entry.edits[key] && entry.edits[key].pitchGrades;
  const stamp = JSON.stringify([session.finishedAt, key, attempt.startedAt, attempt.finishedAt, attempt.routeIndex,
    attempt.pitchCount, attempt.discipline, attempt.system, attempt.grade, attempt.guidePitches, range, override]);
  return { attempt, key, range, stamp, overridden: Array.isArray(override) };
}

// Drafts stay local. Only confirmed edits go through the shared history writer.
export function pitchGradesView(storage, entry, index, refresh = () => {}) {
  const selected = source(entry, index);
  if (!selected) { current = null; return null; }
  const startedAt = entry.session.startedAt;
  if (!current || current.storage !== storage || current.startedAt !== startedAt || current.key !== selected.key || current.stamp !== selected.stamp) {
    const changed = current && current.storage === storage && current.startedAt === startedAt && current.key === selected.key;
    current = { storage, startedAt, key: selected.key, stamp: selected.stamp, open: false, draft: '', review: null,
      clearing: false, page: 0, revision: 0, error: changed ? 'Pitch group changed. Review the current grades.' : '' };
  }
  const state = current, revision = ++state.revision;
  const valid = () => {
    try {
      const view = JSON.parse(storage.getItem('crux.view') || '{}');
      return current === state && revision === state.revision && (!view.tab || view.tab === 'Logbook')
        && !view.savedPins && view.selected === startedAt && view.editAttemptKey === state.key;
    } catch (_) { return false; }
  };
  const fresh = () => {
    const latest = readHistory(storage).find(value => value.session.startedAt === startedAt);
    const position = latest ? attemptKeys(latest.session).indexOf(state.key) : -1;
    const value = position >= 0 ? source(latest, position) : null;
    if (!value || value.stamp !== state.stamp) throw Error('Pitch group changed. Reopen the editor.');
    return value;
  };
  const act = action => {
    if (!valid()) return;
    try { state.error = ''; action(); }
    catch (error) { state.error = error.message || 'Pitch grades could not be saved.'; state.review = null; state.clearing = false; }
    state.revision++; refresh();
  };
  const close = () => { state.open = false; state.draft = ''; state.review = null; state.clearing = false; };
  const children = [];
  if (state.error) children.push(text(state.error));
  if (!state.open) {
    children.push(button('Edit pitch grades', () => act(() => {
      const value = fresh();
      state.draft = (pitchLabels(value.attempt) || []).join('\n');
      state.open = true; state.review = null; state.clearing = false; state.page = 0;
    })));
  } else {
    children.push(text(`${selected.range.label} · ${selected.attempt.system} · ${selected.attempt.pitchCount} pitches`),
      text('One exact grade per line, in pitch order. One grouped duration and result.'),
      TextInput({ label: 'Pitch grades (one per line)', multiline: true, value: state.draft, onChange: value => {
        if (!valid()) return;
        state.draft = String(value); state.review = null; state.clearing = false; state.page = 0; state.error = '';
      } }));
    if (state.review) {
      const review = state.review;
      children.push(text(`Hardest grade · ${selected.attempt.system} ${review.grade}`));
      const count = Math.ceil(review.labels.length / 8), start = state.page * 8;
      children.push(...review.labels.slice(start, start + 8).map((grade, i) => text(`P${selected.range.start + start + i} · ${selected.attempt.system} ${grade}`)));
      if (count > 1) children.push(text(`Pitch preview ${state.page + 1}/${count}`), row([
        ...(state.page > 0 ? [button('Earlier pitches', () => act(() => { state.page--; }))] : []),
        ...(state.page + 1 < count ? [button('Later pitches', () => act(() => { state.page++; }))] : []),
      ]));
      children.push(button('Confirm pitch grades', () => act(() => {
        if (state.review !== review) return;
        fresh(); editAttempt(storage, startedAt, state.key, { pitchGrades: review.labels }); current = null;
      })));
    } else children.push(button('Review pitch grades', () => act(() => {
      const value = fresh(), labels = state.draft.split(/\r?\n/);
      const result = pitchResult(value.attempt, labels);
      if (!result) throw Error(`Enter ${value.attempt.pitchCount} exact ${value.attempt.system} grades, one per line.`);
      state.review = { labels: result.guidePitches.map(pitch => pitch.grade), grade: result.grade };
      state.clearing = false; state.page = 0;
    })));
    if (selected.overridden) {
      if (state.clearing) children.push(text('Clear the phone pitch grades and restore the previous group summary?'),
        button('Confirm clear pitch grades', () => act(() => {
          if (!state.clearing) return;
          fresh(); editAttempt(storage, startedAt, state.key, { pitchGrades: null }); current = null;
        })));
      else children.push(button('Clear pitch grades', () => act(() => { fresh(); state.clearing = true; state.review = null; })));
    }
    children.push(button('Cancel pitch grades', () => act(close)));
  }
  return View({ style: { margin: '10px 0', padding: '10px', backgroundColor: '#172330', borderRadius: '8px' } }, children);
}
