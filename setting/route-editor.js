import { readArea, selectArea, areaKey } from './areas.js';
import { validateArea } from '../common/areas.js';
import { maxRoutePitches } from '../common/outdoor.js';
import { modes } from '../common/session.js';
import { outdoorGrades, systemsByDiscipline } from '../common/grades.js';

const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6', overflowWrap: 'anywhere' } }, [String(value)]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const disciplines = modes.Outdoor;
let current = null;

function pitches(value, discipline, system) {
  const rows = value.trim().replace(/\r\n?/g, '\n').split(/[\n,]/).map(row => row.trim().replace(/\s+/g, ' '));
  if (rows.length > maxRoutePitches) throw Error(`Enter 1–${maxRoutePitches} pitch grades in order.`);
  const missing = rows.findIndex(row => !row);
  if (missing >= 0) throw Error(`Pitch ${missing + 1} is missing. Enter a grade between each comma or line break.`);
  return rows.map((row, index) => {
    let d = discipline, s = system, grade = row;
    for (const candidate of disciplines) {
      for (const scale of systemsByDiscipline[candidate]) {
        const prefix = `${candidate} ${scale} `;
        if (row.toLowerCase().startsWith(prefix.toLowerCase())) {
          d = candidate; s = scale; grade = row.slice(prefix.length).trim();
        }
      }
    }
    const canonical = (outdoorGrades[s] || []).find(item => item.toLowerCase() === grade.toLowerCase());
    if (!systemsByDiscipline[d]?.includes(s) || !canonical) throw Error(`Pitch ${index + 1} needs a supported grade for ${d} / ${s}. Check the examples and grade list.`);
    return { discipline: d, system: s, grade: canonical };
  });
}
function coordinate(value, label) {
  const clean = value.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(clean) || !Number.isFinite(Number(clean))) throw Error(`Enter a signed decimal ${label}.`);
  return Number(clean);
}
function draft(route = null, index = null) {
  const first = route?.pitches[0];
  const discipline = first?.discipline || 'rock', system = first?.system || 'YDS';
  const mixed = route?.pitches.some(p => p.discipline !== discipline || p.system !== system);
  return { index, name: route?.name || '', lat: route ? String(route.point.lat) : '', lon: route ? String(route.point.lon) : '',
    discipline, system, grades: route ? route.pitches.map(p => mixed ? `${p.discipline} ${p.system} ${p.grade}` : p.grade).join(', ') : '' };
}
function parsedRoute(route) {
  const first = route.pitches[0];
  const shared = route.pitches.every(p => p.discipline === first.discipline && p.system === first.system);
  const rows = [text(`Route · ${route.name}`), text(`Latitude ${route.point.lat} · longitude ${route.point.lon}`),
    text(`${route.pitches.length} ${route.pitches.length === 1 ? 'pitch' : 'pitches'}`)];
  if (shared) rows.push(text(`${first.discipline} / ${first.system}`));
  for (let index = 0; index < route.pitches.length; index += 4) {
    rows.push(text(route.pitches.slice(index, index + 4).map((p, offset) =>
      `${index + offset + 1} · ${shared ? p.grade : `${p.discipline} ${p.system} ${p.grade}`}`).join('   /   ')));
  }
  return rows;
}
const selection = view => JSON.stringify([view.areaName, view.areaSource]);

export function routeEditor(storage, refresh) {
  if (refresh === null) { current = null; return null; }
  if (typeof refresh !== 'function') refresh = () => {};
  let view, raw;
  try {
    view = JSON.parse(storage.getItem('crux.view') || '{}');
    if (!view || typeof view !== 'object' || Array.isArray(view)) throw Error('Invalid Areas view');
    raw = storage.getItem(areaKey);
  }
  catch (_) { current = null; return View({}, [text('Selected map unavailable. Reopen Areas to try again.')]); }
  if (!current || current.storage !== storage || current.raw !== raw || current.selection !== selection(view)) {
    current = { storage, raw, selection: selection(view), open: false, page: 0, revision: 0 };
  }
  const state = current, revision = ++state.revision;
  const valid = () => {
    try {
      const nextView = JSON.parse(storage.getItem('crux.view') || '{}');
      return current === state && state.revision === revision && nextView.tab === 'Areas' &&
        selection(nextView) === state.selection && storage.getItem(areaKey) === state.raw;
    } catch (_) { return false; }
  };
  const act = (action, redraw = true) => {
    if (!valid()) return;
    try { action(); state.error = ''; }
    catch (error) { state.error = error.message || 'Could not update this route.'; state.confirm = null; redraw = true; }
    if (redraw) { state.revision++; refresh(); }
  };
  const open = fresh => act(() => {
    const area = fresh ? null : readArea(storage);
    if (!fresh && !area) throw Error('Select a map first or create personal routes.');
    state.open = true; state.fresh = fresh; state.areaName = ''; state.page = 0;
    state.disciplines = false; state.scales = false; state.showGrades = false;
    state.draft = draft(area?.routes[0], area?.routes.length ? 0 : null); state.confirm = null;
  });
  const candidate = remove => {
    const name = state.areaName.trim();
    if (state.fresh && (!name || name.length > 120 || /[\x00-\x1f\x7f]/.test(state.areaName))) throw Error('Area name needs 1–120 printable characters.');
    const area = state.fresh ? { name, source: 'Personal routes', routes: [], approach: [], lines: [] } : readArea(storage);
    if (!area) throw Error('Selected map is unavailable. Reopen the editor.');
    const d = state.draft;
    if (remove) {
      if (d.index === null) throw Error('Choose an existing route to remove.');
      area.routes.splice(d.index, 1);
    } else {
      const route = { name: d.name.trim(), point: { lat: coordinate(d.lat, 'latitude'), lon: coordinate(d.lon, 'longitude') },
        pitches: pitches(d.grades, d.discipline, d.system) };
      if (!route.name || route.name.length > 120 || /[\x00-\x1f\x7f]/.test(route.name)) throw Error('Route name needs 1–120 printable characters.');
      if (d.index === null) area.routes.push(route); else area.routes[d.index] = route;
    }
    return validateArea(area);
  };
  const children = [button(state.open ? 'Close route editor' : 'Edit selected routes', () => {
    if (state.open) act(() => { state.open = false; state.draft = null; state.confirm = null; }); else open(false);
  })];
  if (!state.open) {
    children.push(button('Create personal routes', () => open(true)), text('Edit the selected watch map or create a new route-only pack. Saved libraries stay as they are.'));
  } else {
    const area = state.fresh ? null : (() => { try { return readArea(storage); } catch (_) { return null; } })();
    children.push(text(state.fresh ? 'New personal route pack' : area?.name || 'Selected map'),
      text(`Up to 30 routes and ${maxRoutePitches} pitches per route within 22 KiB. Review changes before selecting the updated map.`));
    if (state.fresh) children.push(TextInput({ label: 'Area name', value: state.areaName,
      onChange: value => act(() => { state.areaName = String(value); state.confirm = null; }, false) }));
    if (area) {
      const count = area.routes.length, pages = Math.max(1, Math.ceil(count / 5));
      state.page = Math.min(state.page, pages - 1);
      children.push(text(`${count} ${count === 1 ? 'route' : 'routes'} · page ${state.page + 1} of ${pages}`));
      area.routes.slice(state.page * 5, state.page * 5 + 5).forEach((route, index) => {
        const slot = state.page * 5 + index;
        children.push(text(route.name), button(`Edit route ${slot + 1}`, () => act(() => { state.draft = draft(route, slot); state.confirm = null; })));
      });
      if (state.page) children.push(button('Previous routes', () => act(() => { state.page--; state.confirm = null; })));
      if (state.page + 1 < pages) children.push(button('Next routes', () => act(() => { state.page++; state.confirm = null; })));
      children.push(button('Add route', () => act(() => { state.draft = draft(); state.confirm = null; })));
    }
    const d = state.draft;
    const change = field => value => act(() => { if (state.draft !== d) return; d[field] = String(value); state.confirm = null; }, false);
    children.push(text(d.index === null ? 'Add a route' : `Editing route ${d.index + 1}`),
      TextInput({ label: 'Route name', value: d.name, onChange: change('name') }),
      TextInput({ label: 'Latitude · −90 to 90', value: d.lat, onChange: change('lat') }),
      TextInput({ label: 'Longitude · −180 to 180', value: d.lon, onChange: change('lon') }),
      button('Choose discipline', () => act(() => { state.disciplines = !state.disciplines; state.scales = false; })), text(`Shared discipline · ${d.discipline}`));
    if (state.disciplines) disciplines.forEach(value => children.push(button(value, () => act(() => {
      d.discipline = value; if (!systemsByDiscipline[value].includes(d.system)) d.system = systemsByDiscipline[value][0];
      state.disciplines = false; state.confirm = null;
    }))));
    children.push(button('Choose grade scale', () => act(() => { state.scales = !state.scales; state.disciplines = false; })), text(`Shared scale · ${d.system}`));
    if (state.scales) systemsByDiscipline[d.discipline].forEach(value => children.push(button(value, () => act(() => { d.system = value; state.scales = false; state.confirm = null; }))));
    children.push(TextInput({ label: 'Pitch grades · one per line or comma separated', value: d.grades, multiline: true, onChange: change('grades') }),
      text('Enter comma-separated grades in pitch order. For rock / YDS, try 5.9, 5.10a/b, 5.11+. Line breaks also work. Leave no empty pitch.'),
      text('For mixed entries, include discipline and scale before the grade. Examples are rock UK Trad HVS and rock YDS 5.10a/b.'),
      button(state.showGrades ? 'Hide grades' : 'Show grades', () => act(() => { state.showGrades = !state.showGrades; })),
      ...(state.showGrades ? [text(`Supported ${d.system} grades · ${outdoorGrades[d.system].join(', ')}`)] : []),
      button('Review route', () => act(() => { state.confirm = { area: candidate(false), remove: false }; })));
    if (d.index !== null) children.push(button('Review removal', () => act(() => { state.confirm = { area: candidate(true), remove: true }; })));
    const confirm = state.confirm;
    if (confirm) children.push(text(confirm.remove ? `Remove ${area.routes[d.index].name} from the selected map?` :
      `${state.fresh ? 'Select new personal pack' : 'Update selected map'} · ${confirm.area.name} · ${confirm.area.routes.length} ${confirm.area.routes.length === 1 ? 'route' : 'routes'}`),
      ...(!confirm.remove ? parsedRoute(confirm.area.routes[d.index === null ? confirm.area.routes.length - 1 : d.index]) : []),
      ...(state.fresh ? [text('This replaces the selected map. Existing saved sectors and courses are kept.')] : []),
      button('Confirm selected map', () => act(() => {
        if (state.confirm !== confirm) throw Error('Draft changed. Review again before saving.');
        selectArea(storage, confirm.area); current = null;
      })), button('Cancel route change', () => act(() => { state.confirm = null; })));
  }
  if (state.error) children.push(text(state.error));
  return View({ style: { padding: '14px', margin: '10px 0', borderRadius: '12px', backgroundColor: '#172330' } }, children);
}
