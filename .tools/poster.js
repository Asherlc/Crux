import { getTotals } from '../common/session.js';
import { phaseSections } from '../common/analytics.js';
import { trackModel } from '../setting/track.js';
import { gradeRank } from '../common/grades.js';
import { zoneLoad } from '../common/load.js';

const finite = Number.isFinite;
const number = value => finite(value) ? String(Math.round(value * 10) / 10) : '—';
const clock = ms => {
  if (!finite(ms) || ms < 0) return '—';
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};
const modeName = mode => ['Indoor', 'Outdoor', 'Boulder', 'Hangboard'].includes(mode)
  ? { Indoor: 'Indoor climbing', Outdoor: 'Outdoor climbing', Boulder: 'Bouldering', Hangboard: 'Hangboard' }[mode] : 'Climbing';

// Keep chart geometry only, without dates, coordinates, pin or route metadata.
function series(session, column, valid) {
  const points = [], segments = [];
  const duration = (session.finishedAt - session.startedAt) / 1000;
  if (!finite(duration) || duration <= 0) return { points, segments };
  const pauses = (Array.isArray(session.pauses) ? session.pauses : []).filter(p => Array.isArray(p) && finite(p[0]) && finite(p[1]) && p[1] >= p[0]);
  const interval = finite(session.traceInterval) && session.traceInterval > 0 ? session.traceInterval : 5;
  let previous = null, seen = -1;
  for (const row of (Array.isArray(session.trace) ? session.trace : []).slice(0, 240)) {
    const time = Array.isArray(row) ? row[0] : null;
    const at = session.startedAt + time * 1000;
    if (!finite(time) || time < 0 || time > duration || time <= seen) { previous = null; continue; }
    seen = time;
    if (!valid(row[column]) || pauses.some(p => at >= p[0] && at < p[1])) { previous = null; continue; }
    const point = { x: time / duration, y: row[column] };
    points.push(point);
    if (previous && time - previous.time <= interval * 1.5 &&
        !pauses.some(p => previous.at < p[1] && at > p[0])) segments.push([previous.point, point]);
    previous = { time, at, point };
  }
  const values = points.map(p => p.y), min = Math.min(...values), max = Math.max(...values);
  for (const point of points) point.y = max === min ? 0.5 : 1 - (point.y - min) / (max - min);
  return { points, segments };
}

export function posterData(value) {
  const source = value && typeof value === 'object' ? value : {};
  const attempts = (Array.isArray(source.attempts) ? source.attempts : []).filter(a => a && typeof a === 'object');
  const session = { ...source, attempts, current: null, pausedMs: source.pausedMs || 0,
    durations: { approach: 0, prep: 0, descent: 0, ...source.durations } };
  const timed = finite(source.startedAt) && finite(source.finishedAt) && source.finishedAt >= source.startedAt;
  const totals = getTotals(session, source.finishedAt);
  const sections = phaseSections(session);
  // Excluding locations outside the trace also keeps the track framing private.
  const track = trackModel({ mode: source.mode, startedAt: source.startedAt, finishedAt: source.finishedAt,
    trace: source.trace, tracePhases: source.tracePhases, traceInterval: source.traceInterval, pauses: source.pauses, attempts: [] });
  const distance = sections[0].distanceM ?? (track && track.mapSegments.length ? track.metres : null);
  const active = timed && finite(totals.totalDuration) && totals.totalDuration >= 0 ? totals.totalDuration : null;
  const grades = [];
  for (const attempt of attempts) {
    const rank = gradeRank(attempt.system, attempt.grade);
    if (rank < 0) continue;
    let bar = grades.find(g => g.system === attempt.system && g.grade === attempt.grade);
    if (!bar) { bar = { system: attempt.system, grade: attempt.grade, rank, count: 0 }; grades.push(bar); }
    bar.count++;
  }
  grades.sort((a, b) => a.system.localeCompare(b.system) || a.rank - b.rank);
  const best = [];
  for (const grade of grades) {
    const index = best.findIndex(item => item.system === grade.system);
    if (index < 0) best.push(grade); else if (grade.rank > best[index].rank) best[index] = grade;
  }
  const metrics = [];
  const add = (id, label, value) => metrics.push({ id, label, value: String(value) });
  add('active', 'Active time', clock(active));
  add('climb', 'Climbing time', timed ? clock(totals.climb) : '—');
  add('attempts', 'Attempts', attempts.length);
  add('sends', 'Sends', totals.sends);
  const routes = new Set(attempts.filter(a => Number.isInteger(a.routeIndex) && a.routeIndex > 0).map(a => a.routeIndex)).size;
  add('routes', 'Routes', attempts.length && !routes ? '—' : routes);
  add('pitches', 'Pitches', attempts.length && attempts.some(a => !Number.isInteger(a.pitchCount) || a.pitchCount < 1) ? '—' : totals.pitches);
  add('ascent', 'Recorded ascent', totals.ascentCount ? `${totals.ascentCount < attempts.length ? '≥' : ''}${totals.ascentCount < attempts.length ? Math.floor(totals.ascentM) : number(totals.ascentM)} m` : '—');
  add('distance', 'Recorded distance', finite(distance) ? distance < 1000 ? `${number(distance)} m` : `${number(distance / 1000)} km` : '—');
  const pace = finite(distance) && distance > 0 && active > 0 ? Math.round(active / distance) : null;
  add('pace', 'Active pace', pace === null ? '—' : `${Math.floor(pace / 60)}:${String(pace % 60).padStart(2, '0')} /km`);
  add('speed', 'Active speed', finite(distance) && active > 0 ? `${number(distance / active * 3600)} km/h` : '—');
  add('heart', 'Average HR', source.hrCount > 0 && finite(totals.heartRateAvg) ? `${number(totals.heartRateAvg)} bpm` : '—');
  add('calories', 'Recorded calories', finite(source.calorieDelta) && source.calorieDelta >= 0 ? `${number(source.calorieDelta)} kcal` : '—');
  const load = zoneLoad(source);
  add('load', 'Observed zone load', load === null ? '—' : `${number(load)} AU`);
  add('grade', 'Highest recorded grade', best.length ? best.map(g => `${g.system} ${g.grade}`).join(' · ') : '—');
  const geometry = {
    hr: series(session, 1, n => finite(n) && n >= 1 && n <= 254),
    altitude: series(session, 2, n => finite(n) && n >= -500 && n <= 9000),
    track: { points: track ? track.mapPoints.map(p => ({ x: p.x / 100, y: p.y / 100 })) : [],
      segments: track ? track.mapSegments.map(s => [{ x: s.a.x / 100, y: s.a.y / 100 }, { x: s.b.x / 100, y: s.b.y / 100 }]) : [] }
  };
  const bars = grades.length > 12 ? [{ label: 'Other', count: grades.slice(0, -11).reduce((sum, g) => sum + g.count, 0) }].concat(grades.slice(-11).map(g => ({ label: `${g.system} ${g.grade}`, count: g.count })))
    : grades.map(g => ({ label: `${g.system} ${g.grade}`, count: g.count }));
  const charts = [];
  if (bars.length) charts.push({ id: 'grade', label: 'Grade attempts' });
  if (geometry.hr.points.length) charts.push({ id: 'hr', label: 'Recorded heart rate' });
  if (geometry.altitude.points.length) charts.push({ id: 'altitude', label: 'Recorded elevation' });
  if (geometry.track.points.length) charts.push({ id: 'track', label: 'Recorded track' });
  return { metrics, charts, mode: modeName(source.mode), bars, geometry };
}

export function posterLayout(model, template) {
  if (!['blank', 'photo', 'summary'].includes(template)) throw new Error('Unknown poster template');
  if (template === 'blank') return [];
  const hasGrade = model.charts.some(chart => chart.id === 'grade');
  if (template === 'photo') return [
    { id: 'title', x: 0.5, y: 0.12, scale: 1 },
    ...(hasGrade ? [{ id: 'chart:grade', x: 0.5, y: 0.49, scale: 0.9 }] : []),
    { id: 'sends', x: 0.27, y: 0.73, scale: 1 }, { id: 'attempts', x: 0.73, y: 0.73, scale: 1 },
    { id: 'active', x: 0.5, y: 0.9, scale: 1.3 }
  ];
  return [
    { id: 'title', x: 0.475, y: 0.09, scale: 1 },
    { id: 'active', x: 0.39, y: 0.24, scale: 1.6 },
    { id: 'sends', x: 0.27, y: 0.4, scale: 1 }, { id: 'attempts', x: 0.725, y: 0.4, scale: 1 },
    { id: 'climb', x: 0.27, y: 0.55, scale: 1 }, { id: 'ascent', x: 0.725, y: 0.55, scale: 1 },
    ...(hasGrade ? [{ id: 'chart:grade', x: 0.49, y: 0.78, scale: 1 }] : [])
  ];
}

const clamp = (value, min, max, fallback) => finite(value) ? Math.max(min, Math.min(max, value)) : fallback;
function text(ctx, value, x, y, size, weight, width) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.fillText(value, x, y, width);
}

export function drawPoster(ctx, model, options = {}) {
  // Cap vertical typography on short canvases so the same templates fit every ratio.
  const width = ctx.canvas.width, height = ctx.canvas.height, unit = Math.min(width, height * 0.62);
  const layers = Array.isArray(options.layers) ? options.layers : [];
  const paper = options.background === 'paper';
  const ink = paper ? '#17251e' : '#f7f8f0', accent = paper ? '#287448' : '#d1fa69';
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, width, height);
  if (options.background !== 'transparent') {
    ctx.fillStyle = paper ? '#f2f0e7' : '#111d20'; ctx.fillRect(0, 0, width, height);
    const image = options.image, iw = image && (image.naturalWidth || image.width), ih = image && (image.naturalHeight || image.height);
    if (options.background === 'photo' && iw > 0 && ih > 0) {
      const photo = options.photo || {}, scale = Math.max(width / iw, height / ih) * clamp(photo.scale, 1, 32, 1);
      const w = iw * scale, h = ih * scale;
      const left = clamp(clamp(photo.x, 0, 1, 0.5) * width - w / 2, width - w, 0, (width - w) / 2);
      const top = clamp(clamp(photo.y, 0, 1, 0.5) * height - h / 2, height - h, 0, (height - h) / 2);
      ctx.drawImage(image, left, top, w, h);
      const shade = ctx.createLinearGradient(0, 0, 0, height);
      shade.addColorStop(0, '#07101577'); shade.addColorStop(0.45, '#07101522'); shade.addColorStop(1, '#071015cc');
      ctx.fillStyle = shade; ctx.fillRect(0, 0, width, height);
    }
  }
  ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const bounds = layers.map(layer => {
    const metric = model.metrics.find(item => item.id === layer.id);
    const chart = layer.id && layer.id.startsWith('chart:') && model.charts.find(item => 'chart:' + item.id === layer.id);
    const title = layer.id === 'title';
    if (!metric && !chart && !title) return { x: 0, y: 0, width: 0, height: 0 };
    const scale = clamp(layer.scale, 0.1, 8, 1);
    const w = Math.min(width, (metric ? width * 0.4 : width * 0.84) * scale);
    const h = Math.min(height, unit * (chart ? 0.34 : title ? 0.15 : 0.18) * scale);
    // x/y are layer centres; clamp the full hit area inside the canvas.
    const left = clamp(clamp(layer.x, 0, 1, 0.5) * width - w / 2, 0, width - w, 0);
    const top = clamp(clamp(layer.y, 0, 1, 0.5) * height - h / 2, 0, height - h, 0);
    ctx.save(); ctx.beginPath(); ctx.rect(left, top, w, h); ctx.clip();
    const pad = Math.min(width * 0.015, w * 0.08, h * 0.2);
    ctx.fillStyle = ink;
    if (title) {
      ctx.fillStyle = accent; ctx.fillRect(left, top + pad, unit * 0.009, h - pad * 2);
      ctx.fillStyle = ink; text(ctx, 'CRUX', left + pad * 2, top, h * 0.57, 900, w - pad * 3);
      text(ctx, model.mode.toUpperCase(), left + pad * 2, top + h * 0.69, h * 0.17, 600, w - pad * 3);
    } else if (metric) {
      ctx.fillStyle = accent; text(ctx, metric.label.toUpperCase(), left + pad, top + pad, h * 0.13, 600, w - pad * 2);
      ctx.fillStyle = ink; text(ctx, metric.value, left + pad, top + h * 0.31, h * 0.43, 800, w - pad * 2);
      ctx.fillStyle = accent; ctx.fillRect(left + pad, top + h * 0.88, Math.min(w * 0.2, unit * 0.07), unit * 0.003);
    } else {
      const heading = Math.min(unit * 0.035, h * 0.12);
      ctx.fillStyle = ink; text(ctx, chart.label.toUpperCase(), left + pad, top + pad, heading, 600, w - pad * 2);
      const box = { x: left + pad, y: top + heading + pad * 3, w: w - 2 * pad, h: h - heading - pad * 4 };
      ctx.strokeStyle = accent; ctx.fillStyle = accent; ctx.lineWidth = Math.max(1, unit * 0.004);
      if (chart.id === 'grade') {
        const maximum = Math.max(...model.bars.map(bar => bar.count));
        const columns = model.bars.length > 4 ? 3 : model.bars.length > 1 ? 2 : 1;
        const rows = Math.ceil(model.bars.length / columns);
        const step = box.w / columns, rowHeight = box.h / rows;
        const size = Math.min(unit * 0.035, rowHeight * 0.45);
        model.bars.forEach((bar, index) => {
          const x = box.x + (index % columns) * step, y = box.y + Math.floor(index / columns) * rowHeight;
          ctx.fillStyle = ink;
          text(ctx, bar.label, x, y, size, 600, step * 0.7);
          ctx.textAlign = 'right'; text(ctx, String(bar.count), x + step * 0.9, y, size, 800, step * 0.18);
          ctx.textAlign = 'left';
          ctx.fillStyle = accent;
          ctx.fillRect(x, y + rowHeight * 0.66, step * 0.9 * bar.count / maximum, rowHeight * 0.12);
        });
      } else {
        const shape = model.geometry[chart.id];
        if (chart.id === 'track') {
          const side = Math.min(box.w, box.h);
          box.x += (box.w - side) / 2; box.y += (box.h - side) / 2;
          box.w = side; box.h = side;
        }
        const xy = p => [box.x + p.x * box.w, box.y + p.y * box.h];
        for (const segment of shape.segments) {
          ctx.beginPath(); ctx.moveTo(...xy(segment[0])); ctx.lineTo(...xy(segment[1])); ctx.stroke();
        }
        for (const point of shape.points) { ctx.beginPath(); ctx.arc(...xy(point), Math.max(1.5, unit * 0.003), 0, Math.PI * 2); ctx.fill(); }
      }
    }
    ctx.restore(); return { x: left, y: top, width: w, height: h };
  });
  ctx.restore(); return bounds;
}
