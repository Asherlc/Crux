import { effortAttempt } from './track.js';

const C = { ink: '#dce5ef', muted: '#9aaaba', navy: '#101e2b', lime: '#c7f06b', cyan: '#72dce8', coral: '#ff887a' };
const text = (value, color = C.muted) => Text({ style: { color, fontSize: '13px', lineHeight: '1.6', overflowWrap: 'anywhere' } }, [String(value)]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const clock = seconds => {
  const ms = Math.round(seconds * 1000), whole = Math.floor(ms / 1000), fraction = ms % 1000;
  const tail = fraction ? `.${String(fraction).padStart(3, '0').replace(/0+$/, '')}` : '';
  return `${Math.floor(whole / 3600)}:${String(Math.floor(whole / 60) % 60).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}${tail} (h:m:s)`;
};
const measured = value => String(Number(value.toFixed(2)));
const printable = value => typeof value === 'string' && value.trim() && !/[\x00-\x1f\x7f]/.test(value) ? value.trim() : '';
function routeName(attempt, routes) {
  const key = attempt.routeIndex;
  const edited = routes && Number.isInteger(key) && Object.prototype.hasOwnProperty.call(routes, key) ? routes[key] : null;
  const name = edited && Object.prototype.hasOwnProperty.call(edited, 'name') ? printable(edited.name) : '';
  return name || printable(attempt.routeName);
}
const phaseName = phase => phase === 'recorded' ? 'Recorded (phase unknown)' : phase === 'prep' ? 'Preparation' : phase[0].toUpperCase() + phase.slice(1);

function shownOffsets(profile, position) {
  const count = profile.samples.length;
  if (count <= 60) return Array.from({ length: count }, (_, index) => index);
  const offsets = new Set([position, profile.peak, profile.high].filter(index => index >= 0 && index < count));
  for (let index = 0; index < 57; index++) offsets.add(Math.round(index * (count - 1) / 56));
  return Array.from(offsets).sort((a, b) => a - b);
}

function strip(profile, offsets, position, field, label, unit, color) {
  const values = profile.samples.map(sample => sample[field]).filter(Number.isFinite);
  const low = values.length ? Math.min(...values) : null, high = values.length ? Math.max(...values) : null;
  const x = time => 6 + time / (profile.seconds || 1) * 88;
  const nodes = [View({ style: { position: 'absolute', left: `${x(profile.samples[position].time)}%`,
    top: '8%', height: '80%', width: '1px', backgroundColor: C.lime } }, [])];
  for (const offset of offsets) {
    const sample = profile.samples[offset], value = sample[field];
    if (value === null) continue;
    const selected = offset === position;
    nodes.push(View({ style: { position: 'absolute', left: `${x(sample.time)}%`,
      top: `${high === low ? 48 : 88 - (value - low) / (high - low) * 76}%`,
      width: selected ? '6px' : '4px', height: selected ? '6px' : '4px', borderRadius: '50%',
      backgroundColor: selected ? C.lime : color, transform: 'translate(-50%, -50%)' } }, []));
  }
  return View({}, [text(values.length ? `${label} · ${measured(low)}–${measured(high)} ${unit}` : `${label} unavailable · ${unit}`, color),
    View({ style: { position: 'relative', width: '100%', height: '110px', backgroundColor: C.navy,
      borderRadius: '10px', overflow: 'hidden', margin: '6px 0' } }, nodes),
    View({ style: { display: 'flex', justifyContent: 'space-between', margin: '0 6% 8px' } },
      [text(clock(0)), text(clock(profile.seconds))])]);
}

export function effortView(session, profile, position, change, review, routes = {}) {
  const samples = profile && profile.samples;
  const validOffset = offset => Array.isArray(samples) && Number.isInteger(offset) && offset >= 0 && offset < samples.length;
  if (!validOffset(position)) return View({}, [text('No measured effort sample selected.')]);
  const sample = samples[position], offsets = shownOffsets(profile, position);
  const source = sample.source === 'strap' ? 'Strap' : sample.source === 'watch' ? 'Watch' : 'source unavailable';
  const children = [text('Effort profile', C.ink),
    text(`Sample ${position + 1} of ${samples.length} · Elapsed ${clock(sample.time)}`, C.lime),
    text(phaseName(sample.phase)),
    text(sample.bpm === null ? 'HR unavailable' : `HR ${measured(sample.bpm)} bpm · ${source}`, C.ink),
    text(sample.altitude === null ? 'Altitude unavailable' : `Altitude ${measured(sample.altitude)} m`, C.ink)];
  const attemptIndex = effortAttempt(session, sample);
  if (attemptIndex >= 0) {
    const attempt = session.attempts[attemptIndex];
    const name = routeName(attempt, routes);
    children.push(text(`Climb ${attemptIndex + 1}${name ? ` · ${name}` : ''}`, C.ink),
      text([[attempt.system, attempt.grade || 'Grade unavailable'].filter(Boolean).join(' '), attempt.style || 'Style unavailable'].join(' · ')));
    if (typeof review === 'function') children.push(button(`Review climb ${attemptIndex + 1}`, () => review(attemptIndex)));
  } else children.push(text('No uniquely timed climb for this sample.'));
  children.push(strip(profile, offsets, position, 'bpm', 'Heart rate', 'bpm', C.cyan),
    strip(profile, offsets, position, 'altitude', 'Altitude', 'm', C.coral));
  if (typeof change === 'function') {
    const controls = [];
    const add = (label, offset) => { if (validOffset(offset)) controls.push(button(label, () => change(offset))); };
    add('Previous sample', position - 1);
    add('Next sample', position + 1);
    if (samples.length > 60) {
      add('Back 20 samples', position - 20);
      add('Forward 20 samples', position + 20);
    }
    add('Peak HR', profile.peak);
    add('High point', profile.high);
    children.push(View({ style: { display: 'flex', flexWrap: 'wrap', gap: '8px', margin: '10px 0' } }, controls));
  }
  children.push(text('Full-session wall time includes pauses. Dots show recorded samples only. Gaps stay open.'),
    text('Retained-sample peak HR can differ from the original HR summary.'));
  if (!profile.pauseLocationsKnown) children.push(text('Pause timing unavailable. Climb matching is unavailable.'));
  if (samples.length > offsets.length) children.push(text(`Plot uses ${offsets.length} of ${samples.length} sample positions. Sample controls reach every sample in this inspection.`));
  if (profile.truncated) children.push(text('Inspection uses the first 240 trace rows.'));
  return View({ style: { padding: '14px', margin: '12px 0', borderRadius: '12px', backgroundColor: '#172330' } }, children);
}
