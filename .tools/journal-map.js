import { trackModel } from '../setting/track.js';
import { validFix } from '../common/outdoor.js';

const NS = 'http://www.w3.org/2000/svg';
const make = (svg, name, attrs = {}, label = null) => {
  const node = svg.ownerDocument.createElementNS(NS, name);
  Object.keys(attrs).forEach(key => node.setAttribute(key, String(attrs[key])));
  if (label !== null) node.textContent = String(label);
  return node;
};
const xy = point => ({ x: point.x * 4, y: point.y * 4 });
const samePoint = (a, b) => a && b && a.lat === b.lat && a.lon === b.lon;

export function drawTrack(svg, session, anchors, items, selectedKey, onPick) {
  if (!svg || !svg.ownerDocument) return false;
  while (svg.firstChild) svg.removeChild(svg.firstChild);
  svg.setAttribute('viewBox', '0 0 400 400');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const model = trackModel(session);
  if (!model || !model.project) return false;

  const anchorList = Array.isArray(anchors) ? anchors : [];
  const media = Array.isArray(items) ? items : [];
  const byKey = new Map(anchorList.filter(anchor => anchor && typeof anchor.key === 'string').map(anchor => [anchor.key, anchor]));
  const root = make(svg, 'g');
  svg.appendChild(root);
  root.appendChild(make(svg, 'rect', { x: 0, y: 0, width: 400, height: 400, rx: 18, fill: '#101a25' }));

  const append = node => root.appendChild(node);
  const mark = (point, key, label, color, radius = 6, labelOffset = [0, 0]) => {
    const position = xy(model.project(point));
    const hasMedia = media.some(item => item && item.key === key);
    const circle = make(svg, 'circle', { cx: position.x, cy: position.y, r: radius, fill: color,
      stroke: hasMedia ? '#f4c95d' : '#101a25', 'stroke-width': hasMedia ? 4 : 1.5,
      'data-kind': 'marker', 'data-key': key || '' });
    bindPick(circle, key);
    circle.setAttribute('aria-label', label || key || 'Map location');
    append(circle);
    if (label) append(make(svg, 'text', { x: position.x + labelOffset[0], y: position.y - radius - 3 + labelOffset[1], fill: color,
      'font-size': 12, 'font-weight': 'bold', 'text-anchor': 'middle', 'data-kind': 'label', 'pointer-events': 'none' }, label));
    return position;
  };
  const bindPick = (node, key) => {
    if (typeof onPick !== 'function' || !key) return;
    node.setAttribute('data-key', key);
    node.setAttribute('tabindex', '0');
    node.setAttribute('role', 'button');
    node.style.cursor = 'pointer';
    node.addEventListener('click', () => onPick(key));
    node.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onPick(key); }
    });
  };

  model.mapSegments.forEach(part => {
    const a = xy(part.a), b = xy(part.b);
    append(make(svg, 'line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: part.color,
      'stroke-width': 3, 'stroke-linecap': 'round', 'data-kind': 'track', 'data-phase': part.before.phase }));
  });
  model.mapPoints.forEach(point => {
    const index = model.rows.indexOf(point.row);
    const key = `track:${index}`;
    const position = xy(point);
    const hasMedia = media.some(item => item && item.key === key);
    const circle = make(svg, 'circle', { cx: position.x, cy: position.y, r: 3.2, fill: point.color,
      stroke: hasMedia ? '#f4c95d' : '#101a25', 'stroke-width': hasMedia ? 3 : 1,
      'data-kind': 'trace-point', 'data-phase': point.row.phase, 'data-key': key });
    circle.setAttribute('aria-label', `Track point ${index + 1}`);
    bindPick(circle, key);
    append(circle);
  });

  const start = model.trailhead;
  if (start) mark(start, byKey.has('start') ? 'start' : null, 'T', '#72dce8', 6);
  const pinAnchors = anchorList.filter(anchor => /^pin:\d+$/.test(anchor.key) && validFix(anchor.point));
  pinAnchors.forEach(anchor => {
    const duplicates = pinAnchors.filter(other => samePoint(other.point, anchor.point));
    const duplicateIndex = duplicates.indexOf(anchor);
    const sharesStart = samePoint(anchor.point, start);
    const offset = duplicates.length > 1 ? [duplicateIndex % 2 ? 10 : -10, Math.floor(duplicateIndex / 2) * 13]
      : sharesStart ? [10, 0] : [0, 0];
    mark(anchor.point, anchor.key, anchor.key.slice(4), '#c7a5ff', 6, offset);
  });
  model.routes.filter(route => route.geo).forEach(route => {
    if (anchorList.some(anchor => /^climb:\d+$/.test(anchor.key) && samePoint(anchor.point, route.geo))) return;
    const label = Number.isInteger(route.index) && route.index >= 0 ? `R${route.index + 1}` : 'R';
    mark(route.geo, null, label, '#ff887a', 6);
  });
  anchorList.filter(anchor => /^climb:\d+$/.test(anchor.key) && validFix(anchor.point)).forEach(anchor => {
    mark(anchor.point, anchor.key, `C${anchor.key.slice(6)}`, '#b9f36b', 5);
  });
  append(make(svg, 'text', { x: 365, y: 28, fill: '#dce5ef', 'font-size': 16, 'font-weight': 'bold', 'text-anchor': 'middle' }, 'N'));
  append(make(svg, 'line', { x1: 365, y1: 36, x2: 365, y2: 56, stroke: '#dce5ef', 'stroke-width': 2 }));
  append(make(svg, 'path', { d: 'M365 32 L359 42 L365 39 L371 42 Z', fill: '#dce5ef' }));
  const selected = byKey.get(selectedKey);
  if (selected && validFix(selected.point)) {
    const position = xy(model.project(selected.point));
    append(make(svg, 'circle', { cx: position.x, cy: position.y, r: 12, fill: 'none', stroke: '#ffffff',
      'stroke-width': 3, 'data-kind': 'selected', 'data-key': selectedKey, 'pointer-events': 'none' }));
  }
  return true;
}
