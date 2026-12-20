import { zoneLoad, zonePercent, recordedZoneTimes } from '../common/load.js';

const text = (value, style = {}) => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6', ...style } }, [String(value)]);
const heading = value => Text({ style: { color: '#b9f36b', fontSize: '22px', fontWeight: 'bold', marginBottom: '12px' } }, [value]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const row = children => View({ style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' } }, children);
const duration = ms => `${Math.floor(ms / 60000)}m ${(ms % 60000) / 1000}s`;
const sum = values => values.reduce((total, value) => total + value, 0);
function bar(label, ms, totalMs) {
  return View({ style: { marginBottom: '10px' } }, [
    View({ style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '12px', marginBottom: '6px' } }, [
      text(`${label} · ${duration(ms)}`, { flex: 1, minWidth: 0 }),
      text(zonePercent(ms, totalMs), { flexShrink: 0, minWidth: '40px', textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }),
    ]),
    View({ style: { backgroundColor: '#304253', borderRadius: '4px', height: '8px' } }, [
      View({ style: { backgroundColor: '#b9f36b', borderRadius: '4px', height: '8px', width: `${totalMs > 0 ? ms / totalMs * 100 : 0}%` } }, []),
    ]),
  ]);
}

export function recordedMetrics(session) {
  const children = Number.isFinite(session.calorieDelta) && session.calorieDelta >= 0 ?
    [text(`Estimated recorded energy: ${session.calorieDelta} kcal`), text('Recorded portions only.')] : [];
  if (zoneLoad(session) === null) return View({}, [...children, text('No measured zone times available.')]);
  const zones = session.hrZones, times = recordedZoneTimes(session), zoned = sum(zones.ms);
  const coverage = Number.isFinite(session.hrCoverageMs) ? session.hrCoverageMs : null;
  const total = coverage === null ? zoned : coverage;
  const sources = { manual: 'Maximum HR', device: 'Watch', reserve: 'HR reserve', custom: 'Custom zones' };
  const source = typeof session.hrZoneSource === 'string' && Object.prototype.hasOwnProperty.call(sources, session.hrZoneSource) ? sources[session.hrZoneSource] : null;
  const neutral = ['reserve', 'custom'].includes(session.hrZoneSource);
  const labels = ['Light', 'Intensive', 'Aerobic', 'Anaerobic', 'VO₂ max'];
  children.push(heading('Time in heart-rate zones'),
    text(neutral ? 'Measured active time. Gaps excluded. Labels show lower BPM boundaries.' : 'Measured active time from a compatible Zepp watch profile. Gaps excluded. Labels show lower BPM boundaries.'));
  if (source) children.push(text(`Zone model · ${source}`));
  children.push(text(`Measured time · ${duration(total)} · In zones 1–${times.length} · ${duration(zoned)}`));
  if (times.length === 6) children.push(text('Load and period totals combine zones 5 and 6.'));
  times.forEach((ms, i) => children.push(bar(`${neutral ? 'Zone ' + (i + 1) : labels[i]} · ≥${zones.range[i]} bpm`, ms, total)));
  if (coverage !== null) children.push(bar('Below Z1', coverage - zoned, total));
  else children.push(text('Below Z1 time is unknown. Percentages use measured time in zones 1–5.'));
  return View({}, children);
}

// Distribution is computed by the caller only while its collapsed panel is open.
export function zoneDistributionView(distribution, group = -1, onGroup = () => {}) {
  const d = distribution, groups = d.groups;
  const selected = Number.isInteger(group) && group >= 0 && group < groups.length ? group : -1;
  const values = selected < 0 ? d : groups[selected];
  const children = [heading('HR zones'), text(`Measured ${d.measured} / ${d.eligible} ${d.eligible === 1 ? 'session' : 'sessions'}`)];
  if (!d.measured) {
    children.push(text(d.eligible ? 'No measured zone times available.' : 'No sessions match these filters.'));
  } else {
    if (groups.length > 1) {
      children.push(text(selected < 0 ? `All ${groups.length} zone sets · most measured time first` :
        `Zone set ${selected + 1} of ${groups.length} · ${values.measured} measured ${values.measured === 1 ? 'session' : 'sessions'} · most measured time first`),
      row([
        ...(selected >= 0 ? [button('All zone sets', () => onGroup(-1))] : []),
        ...(selected > 0 ? [button('Previous zone set', () => onGroup(selected - 1))] : []),
        ...(selected + 1 < groups.length ? [button('Next zone set', () => onGroup(selected + 1))] : []),
      ]));
    } else children.push(text('1 zone set'));
    if (!values.starts) children.push(text('Zone numbers use different BPM limits. Choose a zone set to see its lower limits.'));
    children.push(text(`Measured time · ${duration(values.totalMs)} · In zones 1–5 · ${duration(sum(values.ms))}`));
    values.ms.forEach((ms, i) => children.push(bar(`Z${i + 1}${values.starts ? ' · ≥' + values.starts[i] + ' bpm' : ''}`, ms, values.totalMs)));
    if (values.measured > values.legacy) children.push(bar(values.legacy ? 'Below Z1 · measured' : 'Below Z1', values.belowMs, values.totalMs));
    if (values.legacy) children.push(text(`Below Z1 time is unknown for ${values.legacy} ${values.legacy === 1 ? 'session' : 'sessions'}.`));
    if (d.fallback) children.push(text(`${d.fallback} overnight ${d.fallback === 1 ? 'session uses' : 'sessions use'} the session start date because daily measurements are unavailable.`));
  }
  children.push(text('Zone time follows measurement dates. Activity counts follow session start dates. Activities excluded from training, future sessions and duplicate same-mode overlaps are left out.'));
  return View({}, children);
}
