import { editWaypoint } from './terrain.js';
import { validateArea } from '../common/areas.js';
import { validFix, rangeTo } from '../common/outdoor.js';
import { formatDistance } from '../common/navigation.js';

const USGS = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}';

function coursePoint(point) {
  if (!Array.isArray(point) || point.length < 2 || point.length > 3 ||
      !validFix({ lon: point[0], lat: point[1] }) || Math.abs(point[1]) > 85 ||
      (point[2] != null && (!Number.isFinite(point[2]) || point[2] < -500 || point[2] > 9000))) throw new Error('Use signed latitude −85…85 and longitude −180…180.');
  return [point[0], point[1], point[2] ?? null];
}

// Edits may temporarily contain zero or one point; Apply validates the pack.
export function editCourse(area, action, point) {
  const approach = area.approach.map(p => p.slice());
  let waypoints = (area.waypoints || []).map(p => ({ ...p }));
  if (action === 'add') {
    const next = coursePoint(point);
    if (approach.length >= 160) throw new Error('Course limit is 160 points.');
    approach.push(next);
  } else if (action === 'undo') {
    approach.pop(); waypoints = waypoints.filter(p => p.index < approach.length);
  } else if (action === 'reverse') {
    approach.reverse(); waypoints = waypoints.map(p => ({ ...p, index: approach.length - 1 - p.index })).sort((a, b) => a.index - b.index);
  } else if (action === 'outBack') {
    if (approach.length < 2) throw new Error('Add at least two points for out & back.');
    if (approach.length * 2 - 1 > 160) throw new Error('Out & back would exceed 160 points.');
    const end = approach.length - 1;
    const returning = waypoints.filter(p => p.index < end).map(p => ({ ...p, index: 2 * end - p.index })).reverse();
    if (waypoints.length + returning.length > 24) throw new Error('Out & back would exceed 24 named stops.');
    approach.push(...approach.slice(0, -1).reverse().map(p => p.slice()));
    waypoints = waypoints.concat(returning);
  } else if (action === 'clear') {
    approach.length = 0; waypoints = [];
  } else throw new Error('Unknown course edit');
  const next = { ...area, approach };
  if (waypoints.length) next.waypoints = waypoints; else delete next.waypoints;
  return next;
}

// Leaflet is injected by the browser entry; importing this module needs no DOM.
export function mountPlanner(container, area, apply, L) {
  if (!container || typeof apply !== 'function' || !L || typeof L.map !== 'function') throw new Error('Planner requires a container and bundled Leaflet.');
  let draft = area ? validateArea(area) : { name: 'Drawn course', source: 'User-drawn straight-segment course', routes: [], approach: [], lines: [] };
  const doc = container.ownerDocument;
  const node = (tag, parent, text, className) => {
    const el = doc.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    parent.append(el); return el;
  };
  const style = node('style', container);
  style.textContent = '#planner .planner-map{height:min(55vh,430px);min-height:280px;background-color:#18252a;background-image:linear-gradient(#35474c44 1px,transparent 1px),linear-gradient(90deg,#35474c44 1px,transparent 1px);background-size:32px 32px;border-radius:12px}#planner .planner-coordinates{display:flex;gap:10px;flex-wrap:wrap;align-items:end;min-width:0}#planner .planner-coordinates label.studio-label{flex:1 1 140px;min-width:0;max-width:100%;box-sizing:border-box}#planner input.studio-control,#planner button.studio-control{min-width:0;max-width:100%;box-sizing:border-box}#planner .studio-copy{overflow-wrap:anywhere}#planner .planner-controls{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0}#planner .planner-tile-label{display:flex;gap:10px;align-items:center}#planner .planner-tile-label input{width:auto}';
  node('h2', container, 'Draw a course', 'studio-heading');
  node('p', container, 'Tap the map to add points. Pan or zoom with the map controls. The course follows straight lines between your points. Your original routes, source and known elevations are kept.', 'studio-copy note');
  const title = node('label', container, 'Course name', 'studio-label');
  const name = node('input', title, '', 'studio-control'); name.value = draft.name; name.maxLength = 120;
  const mapElement = node('div', container, '', 'planner-map');
  mapElement.setAttribute('aria-label', 'Manual course planner map');
  if (draft.osm === true) {
    const credit = node('p', container, '', 'studio-copy note');
    const link = node('a', credit, '© OpenStreetMap contributors', 'studio-link');
    link.href = 'https://www.openstreetmap.org/copyright'; link.target = '_blank'; link.rel = 'noreferrer';
    node('span', credit, ' · ODbL · via VersaTiles');
  }
  const coordinates = node('p', container, '', 'studio-copy note');
  const summary = node('p', container, '', 'studio-copy note');
  const controls = node('div', container, '', 'planner-controls');
  const button = (parent, label, fn, primary = false) => {
    const el = node('button', parent, label, primary ? 'studio-control' : 'studio-control secondary'); el.type = 'button'; el.addEventListener('click', fn); return el;
  };
  const coordinatesForm = node('div', container, '', 'planner-coordinates');
  const latitude = node('input', node('label', coordinatesForm, 'Latitude · signed degrees', 'studio-label'), '', 'studio-control');
  const longitude = node('input', node('label', coordinatesForm, 'Longitude · signed degrees', 'studio-label'), '', 'studio-control');
  for (const input of [latitude, longitude]) { input.type = 'text'; input.inputMode = 'decimal'; }
  node('p', container, 'Optional USGS Topo has US coverage only. Enabling it sends precise viewed tile locations and your IP address to USGS, including while panning or zooming. Turn it off to stop requests. Your GPX and course stay on this device. The blank grid and supplied context work offline.', 'studio-copy note privacy');
  const tileLabel = node('label', container, '', 'studio-label planner-tile-label');
  const tileToggle = node('input', tileLabel); tileToggle.type = 'checkbox';
  node('span', tileLabel, 'Enable USGS Topo · US only');
  node('p', container, 'Source · ' + draft.source, 'studio-copy note');
  const status = node('p', container, '', 'studio-copy'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const confirmation = node('div', container, '', 'planner-controls'); confirmation.hidden = true;
  const stopForm = node('div', container);
  stopForm.hidden = true;
  const stopLabel = node('label', stopForm, 'Stop name', 'studio-label');
  const stopInput = node('input', stopLabel, '', 'studio-control');
  stopInput.maxLength = 40;
  const alertLabel = node('label', stopForm, 'Alert at this stop', 'studio-label planner-tile-label');
  const alert = node('input', alertLabel);
  alert.type = 'checkbox';
  const actions = node('div', container, '', 'planner-controls');
  let active = true, tiles = null;
  const map = L.map(mapElement, { doubleClickZoom: false, worldCopyJump: false, minZoom: 2, maxZoom: 19 });
  if (map.attributionControl) map.attributionControl.setPrefix(false);
  const context = L.layerGroup().addTo(map);
  const course = L.layerGroup().addTo(map);
  const latlng = p => [p[1], p[0]];
  const polyline = (points, color, group, weight = 2) => {
    if (points.length > 1) L.polyline(points.map(latlng), { color, weight, interactive: false }).addTo(group);
  };
  const inspect = (layer, label) => {
    const content = doc.createElement('span'); content.textContent = label; layer.bindTooltip(content);
  };
  draft.lines.forEach((points, index) => {
    const label = draft.lineLabels?.find(item => item.index === index);
    const line = L.polyline(points.map(latlng), { color: label?.kind === 'Road' ? '#e1b87e' : label ? '#89b8ff' : '#61717a',
      weight: 2, interactive: Boolean(label), bubblingMouseEvents: false }).addTo(context);
    if (label) inspect(line, label.kind + ' · ' + label.name);
  });
  (draft.places || []).forEach(place => inspect(L.circleMarker([place.point.lat, place.point.lon],
    { radius: 5, color: '#d8a6ed', bubblingMouseEvents: false }).addTo(context), place.kind + ' · ' + place.name));
  (draft.contours || []).forEach(c => polyline(c.points, '#a58c67', context, 1));
  draft.routes.forEach(route => L.circleMarker([route.point.lat, route.point.lon], { radius: 5, color: '#ffb166', interactive: false }).addTo(context));
  let choosing = false, selected = -1;
  const render = () => {
    course.clearLayers();
    polyline(draft.approach, '#35d3b1', course, 3);
    const named = new Set((draft.waypoints || []).map(p => p.index));
    draft.approach.forEach((p, i) => L.circleMarker(latlng(p), { radius: i === selected ? 9 : named.has(i) ? 6 : 3,
      color: i === selected ? '#ffcd65' : named.has(i) ? '#89b8ff' : '#35d3b1', interactive: false }).addTo(course));
    let metres = 0;
    for (let i = 1; i < draft.approach.length; i++) metres += rangeTo({ lon: draft.approach[i - 1][0], lat: draft.approach[i - 1][1] }, { lon: draft.approach[i][0], lat: draft.approach[i][1] }).metres;
    const stops = (draft.waypoints || []).length;
    summary.textContent = draft.approach.length + ' / 160 points · ' + formatDistance(metres) + ' · ' + stops + (stops === 1 ? ' named stop' : ' named stops');
  };
  const centerText = () => {
    if (!active) return;
    const center = map.getCenter().wrap();
    coordinates.textContent = 'Map center ' + center.lat.toFixed(6) + ', ' + center.lng.toFixed(6) + ' · latitude, longitude';
  };
  const pick = button(controls, 'Name stop', () => {
    if (!active) return;
    if (draft.approach.length < 2) { status.textContent = 'Draw at least two points first.'; return; }
    setPicking(!choosing);
    status.textContent = choosing ? 'Tap the route point to name or edit.' : 'Tap the map to add points.';
  });
  function setPicking(value) {
    choosing = value;
    selected = -1;
    stopForm.hidden = true;
    pick.textContent = choosing ? 'Cancel stop' : 'Name stop';
    render();
  }
  function saveStop(value) {
    if (!active || !choosing || selected < 0) return;
    try {
      draft = editWaypoint(draft, selected, value, alert.checked);
      setPicking(false);
      status.textContent = 'Draft updated. Apply when ready.';
    } catch (error) { status.textContent = error.message; }
  }
  button(stopForm, 'Save stop', () => saveStop(stopInput.value));
  const removeStop = button(stopForm, 'Remove stop', () => saveStop(null));
  const edit = (action, point) => {
    if (!active) return;
    try { draft = editCourse(draft, action, point); confirmation.hidden = true; setPicking(false); status.textContent = 'Draft updated. Apply when ready.'; }
    catch (error) { status.textContent = error.message; }
  };
  const click = event => {
    if (!active || !event.latlng) return;
    if (event.originalEvent && event.originalEvent.detail > 1) return;
    const p = event.latlng.wrap();
    if (!choosing) return edit('add', [p.lng, p.lat, null]);
    const distances = draft.approach.map(([lon, lat]) =>
      rangeTo({ lat: p.lat, lon: p.lng }, { lat, lon })?.metres ?? Infinity);
    selected = distances.indexOf(Math.min(...distances));
    if (!Number.isFinite(distances[selected])) return;
    const stop = draft.waypoints?.find(item => item.index === selected);
    stopInput.value = stop?.name || '';
    alert.checked = stop?.alert || false;
    removeStop.hidden = !stop;
    stopForm.hidden = false;
    status.textContent = 'Selected point ' + (selected + 1) + ' · ' + formatDistance(distances[selected]) + ' from tap';
    render();
  };
  map.on('click', click); map.on('moveend', centerText);
  const all = [...draft.approach, ...draft.routes.map(r => [r.point.lon, r.point.lat]), ...draft.lines.flat(), ...(draft.places || []).map(place => [place.point.lon, place.point.lat]), ...(draft.contours || []).flatMap(c => c.points)];
  if (all.length) map.fitBounds(all.map(latlng), { padding: [20, 20], maxZoom: 16 }); else map.setView([39, -98], 4);
  const initial = map.getCenter().wrap(); latitude.value = initial.lat.toFixed(6); longitude.value = initial.lng.toFixed(6);
  const typedPoint = () => {
    const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
    if (!decimal.test(latitude.value.trim()) || !decimal.test(longitude.value.trim())) throw new Error('Enter signed decimal coordinates.');
    return coursePoint([Number(longitude.value), Number(latitude.value), null]);
  };
  button(coordinatesForm, 'Center map', () => { try { const p = typedPoint(); map.setView(latlng(p), 15); centerText(); } catch (error) { status.textContent = error.message; } });
  button(coordinatesForm, 'Add coordinate', () => { try { edit('add', typedPoint()); } catch (error) { status.textContent = error.message; } });
  button(controls, 'Undo last', () => edit('undo'));
  button(controls, 'Reverse', () => edit('reverse'));
  button(controls, 'Out & back', () => edit('outBack'));
  button(controls, 'Clear draft', () => { confirmation.hidden = false; });
  button(confirmation, 'Confirm clear approach', () => edit('clear'));
  button(confirmation, 'Keep draft', () => { confirmation.hidden = true; });
  tileToggle.addEventListener('change', () => {
    if (!active) return;
    if (tiles) { map.removeLayer(tiles); tiles = null; }
    if (!tileToggle.checked) { status.textContent = 'USGS tiles off. Offline drawing remains available.'; return; }
    const layer = L.tileLayer(USGS, { attribution: 'USGS The National Map', maxNativeZoom: 16, maxZoom: 19, minZoom: 4,
      bounds: [[18, -180], [72, -66]], noWrap: true, updateWhenIdle: true, keepBuffer: 1, referrerPolicy: 'no-referrer' });
    tiles = layer;
    tiles.on('tileerror', () => { if (active && tiles === layer) status.textContent = 'USGS tile unavailable. Offline drawing still works.'; });
    tiles.addTo(map); status.textContent = 'USGS tiles on. Viewed tile locations are sent to USGS.';
  });
  const cleanup = () => {
    if (!active) return;
    active = false; map.off('click', click); map.off('moveend', centerText); map.remove(); container.replaceChildren();
  };
  button(actions, 'Apply course', () => {
    if (!active) return;
    try { apply(validateArea({ ...draft, name: name.value })); }
    catch (error) { status.textContent = error.message; }
  }, true);
  render(); centerText();
  return cleanup;
}
