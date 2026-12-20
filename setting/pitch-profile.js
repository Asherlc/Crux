import { trackModel } from './track.js';
import { pitchPausesKnown } from '../common/analytics.js';

const C = { ink: '#dce5ef', muted: '#9aaaba', navy: '#101e2b', grid: '#263b4b', lime: '#c7f06b', grade: '#334b38', cyan: '#72dce8', coral: '#ff887a' };
const text = (value, color = C.muted) => Text({ style: { color, fontSize: '13px', lineHeight: '1.6', overflowWrap: 'anywhere' } }, [String(value)]);
const clock = ms => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 3600) ? `${Math.floor(seconds / 3600)}h ` : ''}${Math.floor(seconds / 60) % 60}m ${seconds % 60}s`;
};
const measure = value => Number.isFinite(value) && value >= 0 ? `${Math.round(value)} m` : 'unavailable';
function sample(values, limit) {
  if (values.length <= limit) return values;
  if (limit <= 0) return [];
  if (limit === 1) return [values[0]];
  return Array.from({ length: limit }, (_, index) => values[Math.round(index * (values.length - 1) / (limit - 1))]);
}
function priority(values, limit, selected) {
  const chosen = values.filter(value => value.index === selected);
  return sample(values.filter(value => value.index !== selected), Math.max(0, limit - chosen.length)).concat(sample(chosen, limit));
}
const knownGrade = row => row && Number.isInteger(row.rank) && Number.isInteger(row.levels) && row.levels > 0 && row.rank >= 0 && row.rank < row.levels;

export function pitchProfile(session, rows, selected = 0, linkedLabels = null) {
  if (!session || session.mode !== 'Outdoor') return null;
  rows = Array.isArray(rows) ? rows : [];
  const chosen = Number.isInteger(selected) && selected >= 0 ? rows[selected] : null;
  const count = session.attempts?.[selected]?.pitchCount;
  const children = [text('Pitch profile · full session', C.ink),
    text('Grade bars · altitude dots · cyan gain / coral loss'),
    text('Wall time includes pauses. Grades are relative to their own system ladders.')];
  if (chosen) {
    children.push(View({ style: { padding: '10px', margin: '4px 0 8px', borderRadius: '8px', backgroundColor: '#22352b', borderLeft: `3px solid ${C.lime}` } }, [
      text(`Entry ${selected + 1}${Number.isInteger(count) && count > 1 ? ` · ${count} linked pitches as one effort` : ''}`, C.lime),
      text(knownGrade(chosen) ? `${chosen.system} ${chosen.grade}` : 'Grade unavailable', C.ink),
      text(`Recorded gain ${measure(chosen.gainM)} · loss ${measure(chosen.lossM)}`),
    ]));
    if (Number.isInteger(count) && count > 1 && Array.isArray(linkedLabels)) {
      const labelled = linkedLabels.slice(0, Math.min(count, 5)).map((grade, index) =>
        typeof grade === 'string' && grade ? `P${index + 1} ${chosen.system} ${grade}` : `P${index + 1} difficulty unavailable`);
      if (labelled.length) children.push(text(`Linked pitch difficulty · ${labelled.join(' · ')}${count > labelled.length ? ` · +${count - labelled.length} pitches` : ''}`));
    }
  } else children.push(text('No selected pitch entry.'));
  const wall = session.finishedAt - session.startedAt;
  if (!Number.isFinite(session.startedAt) || !Number.isFinite(session.finishedAt) || !Number.isFinite(wall) || wall <= 0) {
    children.push(text('Wall-time boundaries unavailable. Timed profile cannot be drawn.'));
    return View({}, children);
  }
  const located = pitchPausesKnown(session);
  const track = located ? trackModel({ ...session, gps: null, attempts: [] }) : null;
  const heights = track?.heights || [];
  const min = heights.length ? Math.min(...heights.map(p => p.altitude)) : null;
  const max = heights.length ? Math.max(...heights.map(p => p.altitude)) : null;
  const spans = [], changes = [];
  if (located) rows.forEach((row, index) => {
    if (!row) return;
    if (knownGrade(row)) (Array.isArray(row.segments) ? row.segments : []).forEach(span => {
      if (!span || !Number.isFinite(span.start) || !Number.isFinite(span.end)) return;
      const start = Math.max(0, span.start), end = Math.min(wall, span.end);
      if (end > start) spans.push({ index, start, end, row });
    });
    (Array.isArray(row.elevation) ? row.elevation : []).forEach(change => {
      if (!change || !Number.isFinite(change.start) || !Number.isFinite(change.end) || change.start < 0 || change.end > wall || change.end <= change.start ||
          !Number.isFinite(change.gainM) || change.gainM < 0 || !Number.isFinite(change.lossM) || change.lossM < 0) return;
      changes.push({ ...change, index });
    });
  });
  const gradeSpans = priority(spans, 120, selected), sampled = priority(changes, 240, selected), dots = sample(heights, 240);
  const deltaMax = changes.reduce((max, change) => Math.max(max, change.gainM, change.lossM), 0);
  const deltaScale = deltaMax > 0 ? Math.ceil(deltaMax * 100) / 100 : 1;
  const x = ms => 6 + ms / wall * 88;
  const nodes = [];
  for (const y of [5, 32, 40, 66, 74, 84, 94]) nodes.push(View({ style: { position: 'absolute', left: '6%', top: `${y}%`, width: '88%', height: '1px', backgroundColor: C.grid } }, []));
  gradeSpans.forEach(({ start, end, index, row }) => {
    const y = 30 - row.rank / Math.max(1, row.levels - 1) * 22;
    nodes.push(View({ style: { position: 'absolute', left: `${x(start)}%`, width: `${(end - start) / wall * 88}%`,
      top: `${y}%`, height: `${32 - y}%`, backgroundColor: index === selected ? '#465e35' : C.grade,
      borderTop: `2px solid ${index === selected ? C.lime : '#647e57'}`, overflow: 'hidden' } }, []));
  });
  dots.forEach(point => nodes.push(View({ style: { position: 'absolute', left: `${x(point.time * 1000)}%`,
    top: `${max === min ? 53 : 64 - (point.altitude - min) / (max - min) * 24}%`, width: '4px', height: '4px',
    borderRadius: '50%', backgroundColor: C.cyan, transform: 'translate(-50%, -50%)' } }, [])));
  sampled.forEach(change => {
    for (const [value, color, top] of [[change.gainM, C.cyan, 84 - change.gainM / deltaScale * 10], [change.lossM, C.coral, 84]]) {
      if (value <= 0) continue;
      nodes.push(View({ style: { position: 'absolute', left: `${x(change.start)}%`, width: `${(change.end - change.start) / wall * 88}%`,
        top: `${top}%`, height: `${Math.min(10, value / deltaScale * 10)}%`, backgroundColor: color } }, []));
    }
  });
  children.push(text(heights.length ? `Recorded altitude ${Math.round(min * 10) / 10} to ${Math.round(max * 10) / 10} m` : 'Recorded altitude unavailable', C.cyan),
    text('Legend · grade bars use each system ladder · cyan altitude/gain · coral loss', C.muted),
    View({ style: { position: 'relative', width: '100%', height: '300px', backgroundColor: C.navy, borderRadius: '10px', overflow: 'hidden' } }, nodes),
    View({ style: { display: 'flex', justifyContent: 'space-between', margin: '4px 6% 8px' } }, [text('0m 0s'), text(clock(wall))]),
    text(changes.length ? deltaMax > 0 ? `Gain/loss · 0–${deltaScale} m per sampled change` : 'Gain/loss · sampled height unchanged' : 'Gain/loss · unavailable'));
  if (!located) children.push(text('Pause timing unavailable. Timed grade and measured overlays are hidden.'));
  else if (!spans.length) children.push(text('No timed graded entries available.'));
  if ((session.trace?.length || 0) > 240 || gradeSpans.length < spans.length || sampled.length < changes.length) children.push(text(`Overview limits · ${dots.length} altitude dots of the first 240 trace rows · ${gradeSpans.length}/${spans.length} grade spans · ${sampled.length}/${changes.length} sampled changes. Selected entry has priority.`));
  return View({ style: { padding: '14px', margin: '12px 0', borderRadius: '12px', backgroundColor: '#172330' } }, children);
}
