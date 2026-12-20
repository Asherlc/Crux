import { validateArea } from '../common/areas.js';
import { outdoorGrades } from '../common/grades.js';
import { validFix, rangeTo } from '../common/outdoor.js';
import { pitchResult } from '../common/pitch-grades.js';
import { routeKey } from '../common/watch-gps.js';

const SOURCE = 'OpenBeta CC0 · 2026-12-13. Approximate points and overall grades only. Pitch counts unknown.';
const sources = new Map([['openbeta', 'OpenBeta'], ['mountain-project', 'Mountain Project'], ['thecrag', 'theCrag'], ['kaya', 'KAYA']]);
const PAGE = 15, REVIEW = 6;
const YDS = new Set(outdoorGrades.YDS);
function rockPitches(labels) {
  const result = pitchResult({ pitchCount: labels?.length, discipline: 'rock', system: 'YDS' }, labels);
  if (!result) throw Error('Use 2–64 exact rock YDS grades with no missing lines.');
  return result;
}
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
    if (!entry || entry.provider) continue;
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
export function routeArea(entries, ids, name, optionalGuides) {
  if (typeof name !== 'string' || /[\x00-\x1f\x7f]/.test(name)) throw Error('Map name needs 1–120 printable characters.');
  const selected = [...new Set(ids)].sort((a, b) => a - b);
  if (!selected.length || selected.length > 30) throw Error('Select 1–30 routes for one map.');
  let guided = false;
  const origins = new Set();
  const routes = selected.map(id => {
    const entry = Number.isInteger(id) && entries[id];
    if (!entry) throw Error('Selected route is unavailable.');
    origins.add(entry.provider ? sources.get(entry.provider) : 'OpenBeta CC0 · 2026-12-13');
    const labels = optionalGuides?.get(id);
    let pitches = [{ discipline: 'rock', system: 'YDS', grade: entry.grade }];
    if (labels !== undefined) {
      const result = rockPitches(labels);
      pitches = result.guidePitches; guided = true;
    }
    return { name: entry.name, point: { ...entry.point }, pitches };
  });
  let source = guided ? 'OpenBeta CC0 · 2026-12-13. Approximate points. Guided routes use user-entered pitch grades. Other routes carry one overall reference only.' : SOURCE;
  if (selected.some(id => entries[id].provider)) {
    source = [...origins].join(' / ') + '. Approximate area, route or manually entered points. ' +
      (guided ? 'Pitch grades may be published or user-entered. ' : '') + 'Single grades are overall references only.';
  }
  return validateArea({ name, source, routes, approach: [], lines: [] });
}
export function inertRouteData(groups) {
  return JSON.stringify(Array.from(groups)).replace(/[<>&\u2028\u2029]/g, value => ({ '<': '\\u003c', '>': '\\u003e', '&': '\\u0026', '\u2028': '\\u2028', '\u2029': '\\u2029' }[value]));
}

export function mount(root = document) {
  const win = root.defaultView || window, $ = id => root.getElementById(id);
  const node = (tag, value = '', className = '') => { const el = root.createElement(tag); el.textContent = String(value); if (className) el.className = className; return el; };
  const button = (label, callback) => { const el = node('button', label); el.type = 'button'; el.addEventListener('click', callback); return el; };
  let entries = [], bookCount = 0, results = [], page = 0, reviewPage = 0, revision = 0;
  const selected = new Set(), urls = new Set(), guides = new Map();
  let editor = null, renderRevision = 0, closed = false;
  let guideButtons = new Map();
  const status = (message, error = false) => { $('status').textContent = message; $('status').dataset.error = String(error); };
  const changed = () => {
    revision++; $('output').hidden = true; $('output-json').value = '';
    urls.forEach(url => URL.revokeObjectURL(url)); urls.clear();
  };
  function closeGuide() {
    editor = null; $('guide-editor').hidden = true; $('guide-editor').replaceChildren();
  }
  function returnToRoute(id) { (guideButtons.get(id) || $('review-title')).focus(); }
  function choose(id, remove = false) {
    if (closed) return;
    if (remove || selected.has(id)) {
      if ((guides.has(id) || editor?.id === id) && !win.confirm(`Remove ${entries[id].name} and its pitch guide or draft?`)) return;
      selected.delete(id); guides.delete(id);
      if (id >= bookCount) entries[id] = null;
      if (editor?.id === id) closeGuide();
    }
    else if (selected.size >= 30) { status('One map holds up to 30 routes. Remove a selected route first.', true); return; }
    else selected.add(id);
    changed(); render();
  }
  const distance = metres => metres === null ? '' : ` · ${metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`}`;
  function details(entry, metres = null, guided = false) {
    const content = node('div', '', 'route-copy');
    content.append(node('h3', entry.name), node('p', entry.location || 'Region not recorded'),
      node('p', `${guided ? 'Original overall · ' : ''}YDS ${entry.grade}${distance(metres)} · ${entry.provider ? sources.get(entry.provider) : 'record ' + (entry.id + 1)}`, 'meta'),
      node('p', `${entry.point.lat}, ${entry.point.lon}`, 'coordinates'));
    return content;
  }
  // Connected selections occupy at most 30 temporary slots beyond the immutable book.
  function addRoute(entry) {
    if (closed || editor) throw Error('Save or cancel your pitch guide first.');
    if (!sources.has(entry.provider) || !validFix(entry.point) || !YDS.has(entry.grade) || !printable(entry.name))
      throw Error('Choose a supported route with a valid location and YDS grade.');
    const key = routeKey(entry);
    let warning = '';
    for (const id of selected) {
      const other = entries[id];
      if (other.provider === entry.provider && other.externalId === entry.externalId)
        throw Error('This route is already selected.');
      if (routeKey(other) === key) warning = ' The watch may combine routes with the same name and point.';
    }
    if (selected.size >= 30) throw Error('One map holds up to 30 routes. Remove a selected route first.');
    if (entry.guide) rockPitches(entry.guide);
    let id = bookCount;
    while (entries[id]) id++;
    const scope = entry.areaPoint ? 'Approximate area point' : entry.provider === 'thecrag' ? 'Manual point' : entry.provider === 'kaya' ? 'Approximate manual point' : 'Approximate point';
    entries[id] = { ...entry, id, location: [entry.location, scope].filter(Boolean).join(' · ') };
    if (entry.guide) guides.set(id, [...entry.guide]);
    selected.add(id);
    reviewPage = Math.floor([...selected].sort((a, b) => a - b).indexOf(id) / REVIEW);
    changed(); render();
    status('Added ' + entry.name + '. Review the location and grades before export.' + warning);
  }
  function render() {
    const token = ++renderRevision;
    const act = fn => () => { if (!closed && token === renderRevision) fn(); };
    const pages = Math.max(1, Math.ceil(results.length / PAGE)); page = Math.max(0, Math.min(page, pages - 1));
    $('result-count').textContent = `${results.length.toLocaleString()} ${results.length === 1 ? 'match' : 'matches'} · page ${page + 1} of ${pages}`;
    $('results').replaceChildren(...results.slice(page * PAGE, (page + 1) * PAGE).map(({ entry, metres }) => {
      const row = node('article', '', 'route-row');
      row.append(details(entry, metres), button(selected.has(entry.id) ? 'Remove selection' : 'Select route', act(() => choose(entry.id))));
      return row;
    }));
    if (!results.length) $('results').append(node('p', 'No matching routes. Try fewer words, another grade or a wider radius.', 'empty'));
    $('previous').disabled = page === 0; $('next').disabled = page + 1 >= pages;
    const ids = [...selected].sort((a, b) => a - b), reviewPages = Math.max(1, Math.ceil(ids.length / REVIEW));
    reviewPage = Math.max(0, Math.min(reviewPage, reviewPages - 1));
    $('selection-count').textContent = `${ids.length} / 30 selected`;
    guideButtons = new Map();
    $('selected-routes').replaceChildren(...ids.slice(reviewPage * REVIEW, (reviewPage + 1) * REVIEW).map(id => {
      const row = node('article', '', 'route-row');
      const labels = guides.get(id), copy = details(entries[id], null, Boolean(labels));
      if (labels) {
        const result = rockPitches(labels);
        copy.append(node('p', `Guide · ${labels.length} pitches · hardest YDS ${result.grade}`, 'meta'));
      }
      const edit = button('Pitch guide', act(() => openGuide(id)));
      edit.dataset.routeId = String(id); guideButtons.set(id, edit);
      row.append(copy, button('Remove route', act(() => choose(id, true))), edit); return row;
    }));
    if (!ids.length) $('selected-routes').append(node('p', 'Select routes from the results to prepare one map.', 'empty'));
    $('review-page').textContent = `Page ${reviewPage + 1} of ${reviewPages}`;
    $('review-previous').disabled = reviewPage === 0; $('review-next').disabled = reviewPage + 1 >= reviewPages;
    for (const id of ['copy', 'download']) $(id).disabled = !ids.length || Boolean(editor);
    $('clear').disabled = !ids.length;
  }
  function openGuide(id) {
    if (closed || !selected.has(id)) return;
    if (editor && editor.text !== editor.original && !win.confirm('Discard the unsaved pitch guide?')) return;
    changed();
    const original = (guides.get(id) || []).join('\n');
    const draft = { id, text: original, original }; editor = draft;
    const active = () => !closed && editor === draft && selected.has(id);
    const title = node('h3', entries[id].name + ' · Pitch guide');
    title.id = 'guide-title';
    const help = node('p', 'Enter 2–64 exact rock YDS grades, one per line. For example 5.9+ or 5.10a/b. ' +
      (entries[id].provider ? 'Verify any published grades before saving.' : 'These are your guide grades. OpenBeta supplies the original overall grade only.'), 'hint');
    const label = node('label', 'Ordered pitch grades'); label.htmlFor = 'guide-grades';
    const input = node('textarea'); input.id = 'guide-grades'; input.rows = 6; input.value = draft.text; input.spellcheck = false;
    const summary = node('p', '', 'hint'); summary.id = 'guide-summary';
    const preview = node('ol'); preview.id = 'guide-preview';
    const feedback = node('p', '', 'hint'); feedback.id = 'guide-feedback'; feedback.setAttribute('role', 'status');
    const parse = () => {
      const labels = draft.text.trim().split(/\r?\n/).map(grade => grade.trim());
      const result = rockPitches(labels);
      return { labels, result };
    };
    const update = () => {
      preview.replaceChildren(); summary.textContent = `Original overall · YDS ${entries[id].grade}`; feedback.textContent = '';
      try {
        const { labels, result } = parse();
        summary.textContent += ` · Guide hardest · YDS ${result.grade} · ${labels.length} pitches`;
        preview.append(...labels.map(grade => node('li', 'YDS ' + grade)));
      } catch (error) { if (draft.text) feedback.textContent = error.message; }
    };
    input.addEventListener('input', () => {
      if (!active()) return;
      draft.text = input.value; changed(); update();
    });
    const save = button('Save guide', () => {
      if (!active()) return;
      try {
        const { labels } = parse(), next = new Map(guides); next.set(id, labels);
        routeArea(entries, selected, $('name').value, next);
        guides.set(id, labels); closeGuide(); changed(); render(); returnToRoute(id);
        status('Pitch guide saved in this page. Export the map to keep it.');
      } catch (error) { feedback.textContent = error.message; }
    });
    save.id = 'guide-save'; save.className = 'primary';
    const cancel = button('Cancel', () => {
      if (!active()) return;
      closeGuide(); changed(); render(); returnToRoute(id); status('Pitch guide edit cancelled.');
    });
    cancel.id = 'guide-cancel';
    const actions = node('div', '', 'actions'); actions.append(save, cancel);
    if (guides.has(id)) {
      const clear = button('Clear guide', () => {
        if (!active() || !win.confirm(`Clear the pitch guide for ${entries[id].name}? The original overall reference will remain.`)) return;
        guides.delete(id); closeGuide(); changed(); render(); returnToRoute(id); status('Pitch guide cleared. Original overall reference restored.');
      });
      clear.id = 'guide-clear'; actions.append(clear);
    }
    $('guide-editor').replaceChildren(title, help, label, input, summary, preview, feedback, actions);
    $('guide-editor').hidden = false; update();
    $('copy').disabled = true; $('download').disabled = true;
    status('Edit pitch grades, then Save guide or Cancel.');
    input.focus({ preventScroll: true }); $('guide-editor').scrollIntoView?.({ block: 'start' });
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
    if (closed || !selected.size || !win.confirm('Clear all selected routes and their pitch guides or drafts?')) return;
    entries.length = bookCount;
    guides.clear(); closeGuide(); selected.clear(); reviewPage = 0; changed(); render(); status('Selection cleared. Search results stay available.');
  });
  $('saved-route-json').addEventListener('input', () => { revision++; });
  $('open-map').addEventListener('click', () => {
    if (closed) return;
    if (editor) { status('Save or cancel the pitch guide before opening a map.', true); $('guide-grades').focus(); return; }
    const text = $('saved-route-json').value, token = ++revision;
    try {
      const area = validateArea(text);
      const wanted = new Map(), names = new Set(area.routes.map(route => route.name));
      for (const route of area.routes) {
        const identity = routeKey(route);
        if (wanted.has(identity)) throw Error('Saved map contains duplicate routes.');
        wanted.set(identity, { route, id: null });
      }
      // Match only on explicit Open. Search and typing never rebuild the book.
      for (const entry of entries) {
        if (!entry || entry.provider || !names.has(entry.name)) continue;
        const match = wanted.get(routeKey(entry));
        if (!match) continue;
        if (match.id !== null) throw Error('A saved route matches multiple records in this book.');
        match.id = entry.id;
      }
      const ids = [], restored = new Map();
      for (const { route, id } of wanted.values()) {
        if (id === null) throw Error('A saved route is not in this book.');
        ids.push(id);
        if (route.pitches.length > 1) restored.set(id, route.pitches.map(pitch => pitch.grade));
      }
      const canonical = routeArea(entries, ids, area.name, restored);
      if (JSON.stringify(canonical) !== JSON.stringify(JSON.parse(text))) {
        throw Error('Open an unchanged Crux-Routes export from this book.');
      }
      if (selected.size && !win.confirm('Replace the selected routes and pitch guides with this saved map?')) return;
      if (token !== revision || text !== $('saved-route-json').value || editor) throw Error('The map or selection changed. Open the saved map again.');
      entries.length = bookCount;
      selected.clear(); ids.forEach(id => selected.add(id));
      guides.clear(); restored.forEach((labels, id) => guides.set(id, labels));
      $('name').value = canonical.name; $('saved-route-json').value = ''; reviewPage = 0; changed(); render();
      $('review-title').focus(); status('Route map reopened. Review the routes and pitch guides before export.');
    } catch (error) {
      status(error instanceof SyntaxError ? 'Saved route JSON is not valid JSON.' : error.message, true);
    }
  });
  const output = () => {
    if (closed || editor) throw Error('Save or cancel the pitch guide before exporting.');
    const text = JSON.stringify(routeArea(entries, selected, $('name').value, guides));
    $('output-json').value = text; $('output').hidden = false; return text;
  };
  $('copy').addEventListener('click', async () => {
    changed(); const token = revision;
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
    changed();
    try {
      const url = URL.createObjectURL(new Blob([output()], { type: 'application/json' })); urls.add(url);
      const link = node('a'); link.href = url; link.download = 'Crux-Routes.json'; root.body.appendChild(link); link.click(); link.remove();
      win.setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url); }, 30000); status('Area download requested. Import the JSON in phone Areas.');
    } catch (error) { status(error.message, true); }
  });
  win.addEventListener('pagehide', event => {
    revision++; urls.forEach(url => URL.revokeObjectURL(url)); urls.clear();
    if (!event.persisted) { closed = true; closeGuide(); }
  });
  try {
    entries = routeEntries(JSON.parse($('route-data').textContent));
    bookCount = entries.length;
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
  return addRoute;
}
