import { trackModel } from '../setting/track.js';
import { locatedPauses } from '../common/navigation.js';
import { rangeTo } from '../common/outdoor.js';

const styles = {
  night: { background: '#09131e', ink: '#edf5f8', muted: '#91a7b8', grid: '#203746', accent: '#c1ed89', ribbon: '#3e8593' },
  paper: { background: '#f3f0e7', ink: '#202f35', muted: '#617378', grid: '#d4d9d1', accent: '#426925', ribbon: '#6e9c9a' },
  forest: { background: '#0b211e', ink: '#ecf4df', muted: '#9bb6a6', grid: '#27463c', accent: '#e3cf82', ribbon: '#548b70' },
};
const mix = (a, b, t) => a + (b - a) * t;
const clock = seconds => `${Math.floor(seconds / 3600) ? `${Math.floor(seconds / 3600)}h ` : ''}${Math.floor(seconds / 60) % 60}m ${Math.floor(seconds % 60)}s`;
const interpolate = (a, b, t) => ({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t),
  altitude: a.altitude !== null && b.altitude !== null ? mix(a.altitude, b.altitude, t) : null, phase: a.phase });

export function flightModel(session) {
  // Pins and route points never influence this recorded-track camera or scene.
  const track = trackModel(session && { ...session, gps: null, attempts: [] });
  if (!track || !track.gps.length || !Number.isFinite(track.seconds) || track.seconds <= 0) return null;
  const first = track.gps[0];
  let farthest = first, span = 0;
  const origin = track.project(first.geo);
  for (const row of track.gps) {
    const p = track.project(row.geo), distance = Math.hypot(p.x - origin.x, p.y - origin.y);
    if (distance > span) { farthest = row; span = distance; }
  }
  const metresPerUnit = span ? rangeTo(first.geo, farthest.geo).metres / span : 1;
  const points = track.gps.map(row => {
    const p = track.project(row.geo);
    return { time: row.time, x: (p.x - 50) * metresPerUnit, y: (50 - p.y) * metresPerUnit,
      altitude: row.altitude, phase: row.phase };
  });
  const lookup = new Map(track.gps.map((row, index) => [row, points[index]]));
  const pausedMs = session.pausedMs ?? 0;
  const located = Number.isFinite(pausedMs) && pausedMs >= 0 && pausedMs <= track.seconds * 1000 &&
    !(pausedMs === 0 && session.pauses?.length) && locatedPauses(session);
  const segments = located ? track.mapSegments.map(edge => ({ a: lookup.get(edge.before), b: lookup.get(edge.after), color: edge.color })) : [];
  const heights = points.filter(p => p.altitude !== null).map(p => p.altitude);
  const min = heights.length ? Math.min(...heights) : 0, max = heights.length ? Math.max(...heights) : 0;
  const horizontal = Math.max(10, ...points.map(p => Math.hypot(p.x, p.y) * 2));
  return { duration: track.seconds, points, segments, elevated: heights.length > 0,
    partialHeight: heights.length > 0 && heights.length < points.length, min, max, horizontal,
    mode: session.mode, distance: located ? track.metres : null };
}

function position(model, seconds) {
  const exact = model.points.find(p => p.time === seconds);
  if (exact) return exact;
  const edge = model.segments.find(s => seconds > s.a.time && seconds < s.b.time);
  return edge ? interpolate(edge.a, edge.b, (seconds - edge.a.time) / (edge.b.time - edge.a.time)) : null;
}

export function drawFlight(ctx, model, seconds, style = 'night', yaw = 0, tilt = 0, zoom = 1) {
  const { width, height } = ctx.canvas;
  const palette = styles[style] || styles.night;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.setLineDash([]); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.fillStyle = palette.background; ctx.fillRect(0, 0, width, height);
  if (!model) { ctx.restore(); return; }
  const at = Math.max(0, Math.min(model.duration, Number.isFinite(seconds) ? seconds : 0));
  const progress = at / model.duration, marker = position(model, at);
  const angle = -0.65 + progress * 1.15 + yaw, cos = Math.cos(angle), sin = Math.sin(angle);
  const depthScale = 0.48 * Math.cos(tilt) + 0.88 * Math.sin(tilt);
  const heightScale = 0.88 * Math.cos(tilt) - 0.48 * Math.sin(tilt);
  const rotated = (p, ground = false) => {
    const z = ground || p.altitude === null ? 0 : p.altitude - model.min;
    const depth = p.x * sin + p.y * cos;
    return { x: p.x * cos - p.y * sin, y: depth * depthScale - z * heightScale, depth };
  };
  // Fit the actual rotated geometry, including the feet of measured ribbons.
  // Extrema and their center vary continuously with rotation without frame state.
  const bounds = model.points.flatMap(p => [rotated(p), rotated(p, true)]);
  const left = Math.min(...bounds.map(p => p.x)), right = Math.max(...bounds.map(p => p.x));
  const top = Math.min(...bounds.map(p => p.y)), bottom = Math.max(...bounds.map(p => p.y));
  const scale = zoom * Math.min(width * 0.80 / Math.max(1, right - left), height * 0.54 / Math.max(1, bottom - top));
  const centerX = (left + right) / 2, centerY = (top + bottom) / 2;
  const project = (p, ground = false) => {
    const r = rotated(p, ground);
    return { x: width * 0.5 + (r.x - centerX) * scale,
      y: height * 0.5 + (r.y - centerY) * scale, depth: r.depth };
  };
  const stroke = (a, b, color, lineWidth, alpha = 1) => {
    ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = lineWidth;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  };
  ctx.save(); ctx.beginPath(); ctx.rect(0, height * 0.18, width, height * 0.64); ctx.clip();
  const extent = Math.max(model.horizontal, width / scale, height / (scale * 0.48)) * 1.5;
  for (let i = -6; i <= 6; i++) {
    const n = i * extent / 6;
    stroke(project({ x: n, y: -extent }, true), project({ x: n, y: extent }, true), palette.grid, 1);
    stroke(project({ x: -extent, y: n }, true), project({ x: extent, y: n }, true), palette.grid, 1);
  }
  const edges = model.segments.slice().sort((a, b) => project(a.a).depth - project(b.a).depth);
  edges.forEach(edge => {
    const known = edge.a.altitude !== null && edge.b.altitude !== null;
    const a = project(edge.a, !known), b = project(edge.b, !known);
    if (known) {
      const floorA = project(edge.a, true), floorB = project(edge.b, true);
      ctx.globalAlpha = edge.a.time <= at ? 0.25 : 0.12;
      ctx.fillStyle = palette.ribbon; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      ctx.lineTo(floorB.x, floorB.y); ctx.lineTo(floorA.x, floorA.y); ctx.closePath(); ctx.fill();
      stroke(floorA, a, palette.ribbon, 1, 0.22);
    }
    ctx.setLineDash(known || !model.elevated ? [] : [4, 5]);
    stroke(a, b, palette.background, Math.max(5, width / 180), 0.9);
    stroke(a, b, palette.muted, Math.max(2.6, width / 300), 0.9);
    if (at > edge.a.time) {
      const t = Math.min(1, (at - edge.a.time) / (edge.b.time - edge.a.time));
      const end = project(interpolate(edge.a, edge.b, t), !known);
      stroke(a, end, style === 'paper' ? palette.accent : edge.color, Math.max(3.4, width / 220), 1);
    }
    ctx.setLineDash([]);
  });
  // An isolated recorded fix is visible without fabricating an edge to it.
  model.points.forEach(p => {
    const xy = project(p); ctx.globalAlpha = p.time <= at ? 0.8 : 0.65; ctx.fillStyle = palette.muted;
    ctx.beginPath(); ctx.arc(xy.x, xy.y, Math.max(1.2, width / 850), 0, Math.PI * 2); ctx.fill();
  });
  if (marker) {
    const p = project(marker), floor = project(marker, true);
    stroke(floor, p, palette.accent, 1, 0.65);
    ctx.globalAlpha = 0.25; ctx.fillStyle = palette.accent;
    ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(10, width / 65), 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1; ctx.fillStyle = palette.background;
    ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(6, width / 120), 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = palette.accent;
    ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(4, width / 170), 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore(); ctx.globalAlpha = 1;
  const unit = Math.max(12, Math.min(width / 42, height / 22));
  const label = (value, x, y, size, color = palette.ink, align = 'left') => {
    ctx.font = `${size >= unit * 1.2 ? 650 : 500} ${size}px system-ui, sans-serif`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'top'; ctx.fillText(value, x, y);
  };
  label('CRUX  /  RECORDED FLIGHT', width * 0.05, height * 0.035, unit * 0.78, palette.muted);
  label(model.mode.toUpperCase(), width * 0.05, height * 0.085, unit * 1.45);
  label(model.elevated ? model.partialHeight ? 'Measured height · partial' : 'Measured height' : 'Planar · height unavailable', width * 0.95, height * 0.04, unit * 0.82, palette.muted, 'right');
  label(marker ? marker.phase === 'recorded' ? 'Recorded position' : marker.phase.toUpperCase() : 'GPS gap · position unavailable', width * 0.95, height * 0.10, unit * 0.82, palette.accent, 'right');
  const telemetry = [[clock(at), 'ELAPSED'], [marker?.altitude != null ? `${Math.round(marker.altitude)} m` : 'Unavailable', marker?.altitude == null ? 'HEIGHT UNAVAILABLE' : model.points.includes(marker) ? 'MEASURED HEIGHT' : 'PLAYBACK HEIGHT'],
    [model.distance === null ? 'Unavailable' : `${Math.round(model.distance)} m`, 'CONNECTED TRACK']];
  telemetry.forEach(([value, title], i) => {
    label(title, width * (0.05 + i * 0.32), height * 0.835, unit * 0.76, palette.muted);
    label(value, width * (0.05 + i * 0.32), height * 0.875, unit * 1.38);
  });
  ctx.fillStyle = palette.grid; ctx.fillRect(width * 0.05, height * 0.956, width * 0.90, Math.max(2, height / 220));
  ctx.fillStyle = palette.accent; ctx.fillRect(width * 0.05, height * 0.956, width * 0.90 * progress, Math.max(2, height / 220));
  ctx.restore();
}
