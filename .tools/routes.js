import { validateArea } from '../common/areas.js';
import { outdoorGrades } from '../common/grades.js';
import { validFix, rangeTo } from '../common/outdoor.js';

const SOURCE = 'OpenBeta CC0 · 2026-12-13. Approximate points and overall grades only. Pitch counts unknown.';
const PAGE = 15, REVIEW = 6;
const YDS = new Set(outdoorGrades.YDS);
const printable = value => typeof value === 'string' && value.trim() && value.length <= 120 && !/[\x00-\x1f\x7f]/.test(value);
export function routeEntries(groups) {
  if (!Array.isArray(groups)) throw Error('Route data is unavailable in this copy.');
  const entries = [];
  groups.forEach(group => {
    if (!Array.isArray(group) || group.length !== 4 || (typeof group[2] !== 'string' || group[2].length > 120 || /[\x00-\x1f\x7f]/.test(group[2])) || !Array.isArray(group[3])) throw Error('Invalid bundled route group.');
    const [lat, lon, location, routes] = group, point = { lat, lon };
    if (!validFix(point) || lat < 0 || lat > 75 || lon < -180 || lon > -40) throw Error('Bundled points must be in US/Canada coverage.');
    routes.forEach(route => {
      if (!Array.isArray(route) || route.length !== 2 || !printable(route[0]) || !YDS.has(route[1])) throw Error('Invalid bundled route or overall grade.');
      const [name, grade] = route;
      entries.push({ id: entries.length, name, grade, location, point, search: `${name} ${location}`.toLowerCase() });
    });
  });
  return entries;
}
export function searchRoutes(entries, query = '', grade = '', point = null, radiusM = 5000) {
  if (grade && !YDS.has(grade)) throw Error('Choose an available YDS grade.');
  if (point && (!validFix(point) || ![1000, 5000, 25000].includes(radiusM))) throw Error('Use valid coordinates and a 1, 5 or 25 km radius.');
  const terms = String(query).trim().toLowerCase().split(/\s+/).filter(Boolean), distances = new Map(), results = [];
  for (const entry of entries) {
    if ((grade && entry.grade !== grade) || !terms.every(term => entry.search.includes(term))) continue;
    let metres = null;
    if (point) {
      if (!distances.has(entry.point)) distances.set(entry.point, rangeTo(point, entry.point).metres);
      metres = distances.get(entry.point);
      if (metres > radiusM) continue;
    }
    results.push({ entry, metres });
  }
  if (point) results.sort((a, b) => a.metres - b.metres || a.entry.id - b.entry.id);
  return results;
}
export function routeArea(entries, ids, name) {
  if (typeof name !== 'string' || /[\x00-\x1f\x7f]/.test(name)) throw Error('Map name needs 1–120 printable characters.');
  const selected = [...new Set(ids)].sort((a, b) => a - b);
  if (!selected.length || selected.length > 30) throw Error('Select 1–30 routes for one map.');
  const routes = selected.map(id => {
    const entry = Number.isInteger(id) && entries[id];
    if (!entry) throw Error('Selected route is unavailable.');
    return { name: entry.name, point: { ...entry.point }, pitches: [{ discipline: 'rock', system: 'YDS', grade: entry.grade }] };
  });
  return validateArea({ name, source: SOURCE, routes, approach: [], lines: [] });
}
export function inertRouteData(groups) {
  return JSON.stringify(Array.from(groups)).replace(/[<>&\u2028\u2029]/g, value => ({ '<': '\\u003c', '>': '\\u003e', '&': '\\u0026', '\u2028': '\\u2028', '\u2029': '\\u2029' }[value]));
}

export function mount(root = document) {
  const win = root.defaultView || window, $ = id => root.getElementById(id);
  const node = (tag, value = '', className = '') => { const el = root.createElement(tag); el.textContent = String(value); if (className) el.className = className; return el; };
  const button = (label, callback) => { const el = node('button', label); el.type = 'button'; el.addEventListener('click', callback); return el; };
  let entries = [], results = [], page = 0, reviewPage = 0, revision = 0;
  const selected = new Set(), urls = new Set();
  const status = (message, error = false) => { $('status').textContent = message; $('status').dataset.error = String(error); };
  const changed = () => { revision++; $('output').hidden = true; $('output-json').value = ''; };
  function choose(id, remove = false) {
    if (remove || selected.has(id)) selected.delete(id);
    else if (selected.size >= 30) { status('One map holds up to 30 routes. Remove a selected route first.', true); return; }
    else selected.add(id);
    changed(); render();
  }
  const distance = metres => metres === null ? '' : ` · ${metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`}`;
  function details(entry, metres = null) {
    const content = node('div', '', 'route-copy');
    content.append(node('h3', entry.name), node('p', entry.location || 'Region not recorded'),
      node('p', `YDS ${entry.grade}${distance(metres)} · record ${entry.id + 1}`, 'meta'),
      node('p', `${entry.point.lat}, ${entry.point.lon}`, 'coordinates'));
    return content;
  }
  function render() {
    const pages = Math.max(1, Math.ceil(results.length / PAGE)); page = Math.max(0, Math.min(page, pages - 1));
    $('result-count').textContent = `${results.length.toLocaleString()} ${results.length === 1 ? 'match' : 'matches'} · page ${page + 1} of ${pages}`;
    $('results').replaceChildren(...results.slice(page * PAGE, (page + 1) * PAGE).map(({ entry, metres }) => {
      const row = node('article', '', 'route-row');
      row.append(details(entry, metres), button(selected.has(entry.id) ? 'Remove selection' : 'Select route', () => choose(entry.id)));
      return row;
    }));
    if (!results.length) $('results').append(node('p', 'No matching routes. Try fewer words, another grade or a wider radius.', 'empty'));
    $('previous').disabled = page === 0; $('next').disabled = page + 1 >= pages;
    const ids = [...selected].sort((a, b) => a - b), reviewPages = Math.max(1, Math.ceil(ids.length / REVIEW));
    reviewPage = Math.max(0, Math.min(reviewPage, reviewPages - 1));
    $('selection-count').textContent = `${ids.length} / 30 selected`;
    $('selected-routes').replaceChildren(...ids.slice(reviewPage * REVIEW, (reviewPage + 1) * REVIEW).map(id => {
      const row = node('article', '', 'route-row'); row.append(details(entries[id]), button('Remove route', () => choose(id, true))); return row;
    }));
    if (!ids.length) $('selected-routes').append(node('p', 'Select routes from the results to prepare one map.', 'empty'));
    $('review-page').textContent = `Page ${reviewPage + 1} of ${reviewPages}`;
    $('review-previous').disabled = reviewPage === 0; $('review-next').disabled = reviewPage + 1 >= reviewPages;
    for (const id of ['copy', 'download', 'clear']) $(id).disabled = !ids.length;
  }
  const inputPoint = () => {
    const lat = $('latitude').value.trim(), lon = $('longitude').value.trim();
    if (!lat && !lon) return null;
    const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
    if (!decimal.test(lat) || !decimal.test(lon)) throw Error('Enter both latitude and longitude as signed decimal degrees, or leave both empty.');
    const point = { lat: Number(lat), lon: Number(lon) };
    if (!validFix(point)) throw Error('Latitude must be −90 to 90 and longitude −180 to 180.');
    return point;
  };
  const search = () => {
    try {
      const point = inputPoint();
      const next = searchRoutes(entries, $('query').value, $('grade').value, point, Number($('radius').value));
      results = next; page = 0; render(); status(point ? 'Sorted nearest first within your entered radius. No coordinates were sent.' : 'Results follow source order. Add optional coordinates to search nearby.');
    } catch (error) { status(error.message, true); }
  };
  $('search').addEventListener('click', search);
  $('query').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); search(); } });
  for (const [id, change] of [['previous', () => page--], ['next', () => page++], ['review-previous', () => reviewPage--], ['review-next', () => reviewPage++]]) {
    $(id).addEventListener('click', () => { change(); render(); });
  }
  $('name').addEventListener('input', changed);
  $('clear').addEventListener('click', () => {
    if (!selected.size || !win.confirm('Clear all selected routes?')) return;
    selected.clear(); reviewPage = 0; changed(); render(); status('Selection cleared. Search results stay available.');
  });
  const output = () => {
    const text = JSON.stringify(routeArea(entries, selected, $('name').value));
    $('output-json').value = text; $('output').hidden = false; return text;
  };
  $('copy').addEventListener('click', async () => {
    const token = revision;
    try {
      const text = output();
      if (!win.navigator?.clipboard?.writeText) throw Error('Clipboard unavailable');
      await win.navigator.clipboard.writeText(text);
      if (token === revision) status('Area JSON copied. Paste into phone Areas, validate and select it for the watch.');
    } catch (error) {
      if (token !== revision) return;
      if ($('output-json').value) { $('output-json').focus(); $('output-json').select(); status('Copy the selected JSON below into phone Areas.'); }
      else status(error.message, true);
    }
  });
  $('download').addEventListener('click', () => {
    try {
      const url = URL.createObjectURL(new Blob([output()], { type: 'application/json' })); urls.add(url);
      const link = node('a'); link.href = url; link.download = 'Crux-Routes.json'; root.body.appendChild(link); link.click(); link.remove();
      win.setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url); }, 30000); status('Area download requested. Import the JSON in phone Areas.');
    } catch (error) { status(error.message, true); }
  });
  win.addEventListener('pagehide', () => { revision++; urls.forEach(url => URL.revokeObjectURL(url)); urls.clear(); });
  try {
    entries = routeEntries(JSON.parse($('route-data').textContent));
    const used = new Set(entries.map(entry => entry.grade));
    $('grade').replaceChildren(...['', ...outdoorGrades.YDS.filter(grade => used.has(grade))].map(grade => {
      const option = node('option', grade ? `YDS ${grade}` : 'Any grade'); option.value = grade; return option;
    })); $('grade').value = '';
    results = entries.map(entry => ({ entry, metres: null })); render();
    $('catalog-count').textContent = `${entries.length.toLocaleString()} routes · US/Canada`;
    status('Ready. Search locally by route or area. Nothing is requested from the network.');
  } catch (error) {
    render(); $('search').disabled = true; status(error.message || 'Bundled route data could not be read.', true);
  }
}
