import { validFix } from '../common/outdoor.js';

const providers = { 'mountain-project': 'Mountain Project', openbeta: 'OpenBeta', thecrag: 'theCrag', kaya: 'KAYA' };
const pageSize = 5;

function coordinates(latitude, longitude) {
  const lat = latitude.value.trim(), lon = longitude.value.trim();
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
  const point = { lat: Number(lat), lon: Number(lon) };
  if (!decimal.test(lat) || !decimal.test(lon) || !validFix(point))
    throw Error('Enter latitude (−90 to 90) and longitude (−180 to 180) in decimal degrees. Both cannot be zero.');
  return point;
}

export function mountCatalogue(root = document, addRoute) {
  const $ = id => root.getElementById('catalogue-' + id);
  const node = (tag, text = '', className = '') => {
    const el = root.createElement(tag);
    el.textContent = text;
    el.className = className;
    return el;
  };
  let pending, items = [], areas = false, page = 0, revision = 0;

  function clear() {
    pending?.abort();
    pending = null;
    revision++;
    items = [];
    page = 0;
    $('key').value = $('filter').value = '';
    $('status').textContent = $('count').textContent = '';
    $('clear').textContent = 'Clear results';
    $('filter-box').hidden = $('pager').hidden = true;
    $('results').replaceChildren();
  }

  async function request(input) {
    clear();
    pending = new AbortController();
    const { signal } = pending;
    $('clear').textContent = 'Cancel';
    $('status').textContent = 'Loading…';
    try {
      const response = await root.defaultView.fetch('/catalogue', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal
      });
      const data = await response.json();
      if (signal.aborted) return;
      if (!response.ok) {
        $('status').textContent = data.error || 'Lookup unavailable.';
        return;
      }
      areas = Array.isArray(data.areas);
      items = areas ? data.areas : data.routes;
      $('status').textContent = data.notice;
      $('filter-box').hidden = areas || !items.length;
      render();
    } catch {
      if (!signal.aborted) $('status').textContent = 'Lookup unavailable. Check the local connection and try again.';
    } finally {
      if (!signal.aborted) {
        pending = null;
        $('clear').textContent = 'Clear results';
      }
    }
  }

  function render() {
    const token = ++revision;
    const terms = $('filter').value.trim().toLowerCase().split(/\s+/);
    const matches = areas ? items : items.filter(entry => {
      const text = `${entry.name} ${entry.location} ${entry.grade}`.toLowerCase();
      return terms.every(term => text.includes(term));
    });
    const pages = Math.ceil(matches.length / pageSize);
    $('pager').hidden = false;
    $('count').textContent = matches.length
      ? `${matches.length} ${areas ? 'area' : $('mode').value === 'kaya' ? 'climb' : 'route'}${matches.length === 1 ? '' : 's'} · Page ${page + 1} of ${pages}`
      : areas ? 'No areas found.' : 'No matching routes.';
    $('previous').hidden = $('next').hidden = pages <= 1;
    $('previous').disabled = page === 0;
    $('next').disabled = page + 1 >= pages;
    $('results').replaceChildren(...matches.slice(page * pageSize, (page + 1) * pageSize).map(entry => {
      const { provider, name, location, grade, point, areaPoint, guide, readOnly, kind } = entry;
      const row = node('article', '', 'route-row'), copy = node('div', '', 'route-copy');
      row.append(copy);
      copy.append(node('h3', name), node('p', providers[provider] + (areas || readOnly ? (grade ? ' · ' + grade : '') : ' · YDS ' + grade), 'meta'));
      if (readOnly && kind) copy.append(node('p', kind === 'boulder' ? 'Boulder' : kind, 'meta'));
      if (location) copy.append(node('p', location));
      if (validFix(point)) {
        const scope = areas || areaPoint ? 'Area point' : 'Route point';
        copy.append(node('p', `${scope} · ${point.lat}, ${point.lon}`, 'coordinates'));
      }
      if (readOnly) return row;
      const button = node('button', areas ? 'View routes' : 'Add to map');
      button.type = 'button';
      row.append(button);
      if (areas) {
        button.addEventListener('click', () => {
          if (token === revision) return request({ action: 'routes', provider, id: entry.id });
        });
        return row;
      }
      if (guide) copy.append(node('p', 'Published pitches · YDS ' + guide.join(' → ')));
      const manual = !validFix(point);
      const fields = [];
      if (manual) {
        copy.append(node('p', 'No point supplied. Enter this route’s location locally.', 'coordinates'));
        const pair = node('div', '', 'actions');
        for (const title of ['Latitude', 'Longitude']) {
          const label = node('label', title), input = node('input');
          input.inputMode = 'decimal';
          input.autocomplete = 'off';
          label.style.flex = '1 1 8rem';
          label.append(input);
          pair.append(label);
          fields.push(input);
        }
        copy.append(pair);
      }
      const feedback = node('p', '', 'hint');
      feedback.setAttribute('role', 'status');
      copy.append(feedback);
      button.addEventListener('click', () => {
        if (token !== revision) return;
        try {
          const fix = manual ? coordinates(...fields) : point;
          addRoute({ provider, externalId: entry.externalId, name, location, point: fix,
            areaPoint: !manual && areaPoint, grade, ...(guide ? { guide } : {}) });
          feedback.textContent = 'Added to your route map.';
        } catch (error) { feedback.textContent = error.message; }
      });
      return row;
    }));
  }

  function setMode() {
    clear();
    const mode = $('mode').value;
    for (const id of ['areas', 'nearby', 'logbook']) $(id).hidden = id !== (mode === 'kaya' ? 'areas' : mode);
    $('name-label').textContent = mode === 'kaya' ? 'Climb name' : 'Area name';
    $('name').placeholder = mode === 'kaya' ? 'e.g. Supercrack' : 'e.g. Yosemite Valley';
    $('search').textContent = mode === 'logbook' ? 'Load page' : mode === 'kaya' ? 'Find climbs' : 'Find areas';
    const target = mode === 'nearby' ? 'coordinates and radius to OpenBeta' : 'area name to Mountain Project and OpenBeta';
    $('disclosure').textContent = mode === 'logbook'
      ? 'Load page sends your key and page number through this computer to theCrag only. The key is cleared immediately. No public lookup uses your logbook.'
      : mode === 'kaya' ? 'Find climbs sends the trimmed climb name to KAYA through this computer. No coordinates or account key are sent. YDS routes can be added. Other outdoor results are read only.'
      : `Find areas sends your ${target} through this computer. View routes sends the area ID to its provider for direct routes only.`;
  }

  function search() {
    const action = $('mode').value;
    try {
      if (action === 'logbook') {
        const key = $('key').value.trim(), page = Number($('page').value);
        if (!key || !Number.isSafeInteger(page) || page < 1) throw Error('Enter your key and a whole page number starting at 1.');
        return request({ action, key, page });
      }
      if (action === 'nearby') {
        const radius = Number($('radius').value);
        if (![1000, 5000, 25000].includes(radius)) throw Error('Choose a 1, 5 or 25 km radius.');
        return request({ action, ...coordinates($('lat'), $('lon')), radius });
      }
      const name = $('name').value.trim();
      if (!name) throw Error(action === 'kaya' ? 'Enter a climb name.' : 'Enter an area name.');
      return request({ action, name });
    } catch (error) { $('status').textContent = error.message; }
  }

  $('mode').addEventListener('change', setMode);
  $('search').addEventListener('click', search);
  $('clear').addEventListener('click', clear);
  $('filter').addEventListener('input', () => { page = 0; render(); });
  $('previous').addEventListener('click', () => { page--; render(); });
  $('next').addEventListener('click', () => { page++; render(); });
  root.defaultView.addEventListener('pagehide', clear);
  setMode();
}
