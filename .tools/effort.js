import { effortProfile, effortAttempt } from '../setting/track.js';

const NS = 'http://www.w3.org/2000/svg';
const COLORS = { approach: '#72dce8', prep: '#c7a5ff', climb: '#b9f36b', rest: '#90a4b7', descent: '#ff887a', recorded: '#9aaaba' };
const phaseName = phase => phase === 'recorded' ? 'Phase unknown' : phase === 'prep' ? 'Preparation' : phase[0].toUpperCase() + phase.slice(1);
const number = value => String(Math.round(value * 1000) / 1000);
const time = seconds => `${seconds >= 3600 ? Math.floor(seconds / 3600) + 'h ' : ''}${Math.floor(seconds % 3600 / 60)}m ${number(seconds % 60)}s`;
const string = value => typeof value === 'string' ? value.trim() : '';

// The parent owns map highlighting. This child only selects measured trace slots.
export function mountEffort(container, session, onSample) {
  container.replaceChildren();
  const profile = effortProfile(session);
  container.hidden = !profile;
  if (!profile) return () => {};
  const doc = container.ownerDocument;
  const section = doc.createElement('section'); section.className = 'effort-profile';
  container.append(section);
  const active = () => container.firstChild === section;
  const element = (tag, label, parent = section) => {
    const node = doc.createElement(tag);
    if (label !== undefined) node.textContent = label;
    parent.append(node); return node;
  };
  const svgNode = (tag, attrs = {}, label, parent = chart) => {
    const node = doc.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    if (label !== undefined) node.textContent = label;
    parent.append(node); return node;
  };
  element('h2', 'Effort profile');
  element('p', `${profile.samples.length} measured ${profile.samples.length === 1 ? 'sample' : 'samples'} · ${profile.truncated ? 'first 240 trace rows, later rows omitted' : 'retained trace, up to 240 rows'}. Peak HR and High point cover these samples.`).className = 'hint';
  const chart = doc.createElementNS(NS, 'svg');
  chart.id = 'effort-chart'; chart.setAttribute('width', '100%'); chart.setAttribute('height', '310');
  chart.setAttribute('role', 'img');
  chart.setAttribute('aria-label', 'Measured HR and elevation on full session wall time. Click to select the nearest measured sample or use the sample slider.');
  section.append(chart);
  svgNode('rect', { width: '100%', height: '100%', rx: 12, fill: '#101a25' });
  const x = seconds => `${6 + seconds / (profile.seconds || 1) * 88}%`;
  for (const fraction of profile.seconds ? [0, 0.5, 1] : [0]) {
    const at = fraction * profile.seconds;
    svgNode('line', { x1: x(at), x2: x(at), y1: 35, y2: 270, stroke: '#35474c', 'stroke-dasharray': '2 5', 'data-kind': 'time-tick' });
    if (fraction !== 0.5) svgNode('text', { x: x(at), y: 300, fill: '#b3c6cb', 'font-size': 12, 'text-anchor': fraction === 0 ? 'start' : 'end' }, time(at));
  }
  const timed = profile.pauseLocationsKnown && Array.isArray(session.attempts) ? session.attempts.filter(attempt =>
    attempt && Number.isFinite(attempt.startedAt) && Number.isFinite(attempt.finishedAt) &&
    attempt.startedAt >= session.startedAt && attempt.finishedAt <= session.finishedAt && attempt.finishedAt > attempt.startedAt) : [];
  for (const attempt of timed.slice(0, 24)) {
    for (const [at, color, kind] of [[attempt.startedAt, '#72dce8', 'climb-start'], [attempt.finishedAt, '#ff887a', 'climb-finish']]) {
      svgNode('line', { x1: x((at - session.startedAt) / 1000), x2: x((at - session.startedAt) / 1000),
        y1: 35, y2: 270, stroke: color, opacity: 0.5, 'stroke-dasharray': '3 5', 'data-kind': kind });
    }
  }
  const cursorLine = svgNode('line', { y1: 35, y2: 270, stroke: '#ffffff', opacity: 0.65, 'pointer-events': 'none', 'data-kind': 'cursor' });
  svgNode('rect', { x: 0, y: 142, width: '100%', height: 42, fill: '#101a25', 'pointer-events': 'none' });
  const lanes = [
    { key: 'bpm', label: 'Heart rate', unit: 'bpm', top: 45, bottom: 125, color: '#b9f36b' },
    { key: 'altitude', label: 'Elevation', unit: 'm', top: 190, bottom: 270, color: '#72dce8' },
  ];
  for (const lane of lanes) {
    const values = profile.samples.map(sample => sample[lane.key]).filter(value => value !== null);
    const min = Math.min(...values), max = Math.max(...values);
    lane.y = value => min === max ? (lane.top + lane.bottom) / 2 : lane.bottom - (value - min) / (max - min) * (lane.bottom - lane.top);
    svgNode('text', { x: '6%', y: lane.top - 15, fill: lane.color, 'font-size': 13, 'font-weight': 'bold' }, lane.label);
    const range = values.length ? `${number(min)}${min === max ? '' : '–' + number(max)} ${lane.unit}` : 'Unavailable';
    svgNode('text', { x: '94%', y: lane.top - 15, fill: '#dce5ef', 'font-size': 12, 'text-anchor': 'end' }, range);
    svgNode('line', { x1: '6%', x2: '94%', y1: lane.bottom + 5, y2: lane.bottom + 5, stroke: '#35474c' });
    for (const sample of profile.samples) {
      if (sample[lane.key] === null) continue;
      svgNode('circle', { cx: x(sample.time), cy: lane.y(sample[lane.key]), r: 3,
        fill: COLORS[sample.phase], 'data-kind': lane.key, 'data-index': sample.index });
    }
    lane.selected = svgNode('circle', { r: 6, fill: 'none', stroke: '#ffffff', 'stroke-width': 2, 'pointer-events': 'none', 'data-kind': 'selected-' + lane.key });
  }
  const legend = element('div'); legend.className = 'effort-legend';
  for (const phase of Object.keys(COLORS).filter(phase => profile.samples.some(sample => sample.phase === phase))) {
    const item = element('span', undefined, legend);
    const mark = doc.createElementNS(NS, 'svg'); mark.setAttribute('width', '12'); mark.setAttribute('height', '12'); mark.setAttribute('aria-hidden', 'true'); item.append(mark);
    svgNode('circle', { cx: 6, cy: 6, r: 4, fill: COLORS[phase] }, undefined, mark);
    element('span', phaseName(phase), item);
  }
  if (!profile.pauseLocationsKnown) element('p', 'Pause timing unavailable · climb markers omitted.').className = 'hint';
  else if (timed.length) element('p', `Cyan climb start · coral finish · ${Math.min(24, timed.length)} of ${timed.length} timed climbs shown.`).className = 'hint';
  element('p', 'Dots are measured samples. Gaps stay empty. Wall time includes pauses.').className = 'hint';
  const label = element('label', 'Measured sample'); label.htmlFor = 'effort-cursor';
  const cursor = element('input'); cursor.id = 'effort-cursor'; cursor.type = 'range';
  cursor.min = '0'; cursor.max = String(profile.samples.length - 1); cursor.step = '1';
  const actions = element('div'); actions.className = 'actions';
  const button = (id, title, offset) => {
    const control = element('button', title, actions); control.id = id; control.type = 'button'; control.className = 'quiet'; control.disabled = offset < 0;
    control.addEventListener('click', () => { if (active() && offset >= 0) select(offset); });
  };
  button('effort-peak', 'Peak HR', profile.peak); button('effort-high', 'High point', profile.high);
  const detail = element('p'); detail.id = 'effort-detail'; detail.setAttribute('role', 'status'); detail.setAttribute('aria-live', 'polite');
  function select(offset) {
    if (!active() || !Number.isInteger(offset) || !profile.samples[offset]) return;
    const sample = profile.samples[offset]; cursor.value = String(offset);
    cursorLine.setAttribute('x1', x(sample.time)); cursorLine.setAttribute('x2', x(sample.time));
    for (const lane of lanes) {
      const value = sample[lane.key];
      lane.selected.setAttribute('visibility', value === null ? 'hidden' : 'visible');
      if (value !== null) { lane.selected.setAttribute('cx', x(sample.time)); lane.selected.setAttribute('cy', String(lane.y(value))); }
    }
    const parts = [`Sample ${offset + 1} of ${profile.samples.length}`, time(sample.time), phaseName(sample.phase),
      sample.bpm === null ? 'HR unavailable' : `${number(sample.bpm)} bpm · ${sample.source === 'watch' ? 'watch' : sample.source === 'strap' ? 'strap' : 'source unknown'}`,
      sample.altitude === null ? 'Elevation unavailable' : `${number(sample.altitude)} m`];
    const index = effortAttempt(session, sample);
    if (index >= 0) {
      const attempt = session.attempts[index];
      const route = Number.isInteger(attempt.routeIndex) ? session.journal?.routes?.[attempt.routeIndex] : null;
      const name = string(route?.name) || string(attempt.routeName);
      parts.push(`Climb ${index + 1}${name ? ' · ' + name : ''}`, `${string(attempt.system)} ${string(attempt.grade) || 'Grade unavailable'}`.trim(), string(attempt.style) || 'Style unavailable');
    } else if (sample.phase === 'climb' || (sample.phase === 'recorded' && Array.isArray(session.attempts) && session.attempts.length)) parts.push('Climb timing unavailable or ambiguous');
    detail.textContent = parts.join(' · ');
    cursor.setAttribute('aria-valuetext', detail.textContent);
    if (typeof onSample === 'function') onSample(sample);
  }
  cursor.addEventListener('input', () => select(Number(cursor.value)));
  chart.addEventListener('click', event => {
    if (!active()) return;
    const rect = chart.getBoundingClientRect();
    if (!(rect.width > 0) || !Number.isFinite(event.clientX)) return;
    const seconds = Math.max(0, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.06) / 0.88)) * profile.seconds;
    let nearest = 0;
    for (let i = 1; i < profile.samples.length; i++) {
      if (Math.abs(profile.samples[i].time - seconds) < Math.abs(profile.samples[nearest].time - seconds)) nearest = i;
    }
    select(nearest);
  });
  select(profile.peak >= 0 ? profile.peak : profile.high);
  return originalTraceIndex => {
    if (!active() || !Number.isInteger(originalTraceIndex)) return;
    const offset = profile.samples.findIndex(sample => sample.index === originalTraceIndex);
    if (offset >= 0) select(offset);
  };
}
