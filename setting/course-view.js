import { daylight } from '../common/daylight.js';
import { courseSegments, courseFromSegment } from './courses.js';
import { readArea, selectArea, areaKey, readCourses, saveCourse, removeCourse, clearCourses, coursesKey, editWaypoint } from './areas.js';
import { readHistory, samePin } from '../common/companion.js';
import { validateArea } from '../common/areas.js';
import { validFix, rangeTo } from '../common/outdoor.js';
import { courseHills } from '../common/hills.js';

const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6' } }, [String(value)]);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });
const clock = value => { const seconds = Math.round(value); return `${Math.floor(seconds / 60)}m ${seconds % 60}s`; };
let current = null;

function measurements(profile) {
  return `${Math.round(profile.distance)} m · ascent ${profile.gain === null ? 'unavailable' : Math.round(profile.gain) + ' m' + (profile.complete ? '' : ' (partial)')}`;
}

function hillsPreview(profile, state, change) {
  const children = [button(state.hillExpanded ? 'Hide hill segments' : 'Hill segments', () => change({ hillExpanded: !state.hillExpanded, hillPage: 0, selectedHill: null }))];
  if (!state.hillExpanded) return View({}, children);
  const elevation = value => value === null ? 'unavailable' : Math.round(value) + ' m' + (profile.complete ? '' : ' (partial)');
  children.push(text('Planned course elevations · ' + (state.hillReverse ? 'reverse preview' : 'forward preview')),
    text('Distance ' + Math.round(profile.distance) + ' m · ascent ' + elevation(profile.gain) + ' · descent ' + elevation(profile.loss)),
    text('Maximum elevation ' + elevation(profile.maxElevation)),
    text('Preview direction does not change the course or watch direction.'),
    button(state.hillReverse ? 'Forward preview' : 'Reverse preview', () => change({ hillReverse: !state.hillReverse, hillPage: 0, selectedHill: null })));
  if (!profile.hills.length) {
    children.push(text(profile.gain === null ? profile.maxElevation === null ? 'Elevation unavailable. No usable elevation pairs.' : 'No usable elevation pairs.' : 'No qualifying hill segments.'));
    return View({}, children);
  }
  const page = Math.min(state.hillPage || 0, Math.ceil(profile.hills.length / 5) - 1);
  const detail = state.selectedHill == null ? null : profile.hills[state.selectedHill];
  const direction = hill => hill.change >= 0 ? 'Up' : 'Down';
  const marked = (hill, value) => View({}, [
    View({ style: { height: '4px', width: '36px', margin: '6px 0', backgroundColor: '#' + hill.color.toString(16).padStart(6, '0') } }, []),
    text(value),
  ]);
  if (detail) {
    children.push(marked(detail, `Hill ${state.selectedHill + 1} · ${direction(detail)} · ${detail.difficulty}`),
      text(`Cumulative ${Math.round(detail.start)}–${Math.round(detail.end)} m · length ${Math.round(detail.distance)} m`),
      text(`Net elevation ${detail.change >= 0 ? '+' : '−'}${Math.round(Math.abs(detail.change))} m · average grade ${detail.grade.toFixed(1)}%`),
      button('Close hill detail', () => change({ selectedHill: null })));
  } else {
    profile.hills.slice(page * 5, page * 5 + 5).forEach((hill, index) => children.push(View({ style: { margin: '8px 0' } }, [
      marked(hill, `Hill ${page * 5 + index + 1} · ${direction(hill)} · ${hill.difficulty} · ${Math.round(hill.distance)} m`),
      button('Inspect hill ' + (page * 5 + index + 1), () => change({ selectedHill: page * 5 + index })),
    ])));
    if (profile.hills.length > 5) children.push(text(`Hills page ${page + 1} of ${Math.ceil(profile.hills.length / 5)}`));
    if (page) children.push(button('Previous hills', () => change({ hillPage: page - 1, selectedHill: null })));
    if ((page + 1) * 5 < profile.hills.length) children.push(button('Next hills', () => change({ hillPage: page + 1, selectedHill: null })));
  }
  return View({}, children);
}
export function courseView(storage, options, refresh = () => {}) {
  if (!options || (options.session && !['Outdoor', 'Boulder'].includes(options.session.mode))) { current = null; return null; }
  const session = options.session;
  const scope = session ? session.startedAt : 'Areas';
  if (!current || current.storage !== storage || current.scope !== scope) current = { storage, scope, page: 0, segmentPage: 0, waypointPage: 0, pinPage: 0, editor: null };
  const state = current;
  const revision = state.revision = (state.revision || 0) + 1;
  const act = (action, editor, redraw = true) => {
    try {
      const view = JSON.parse(storage.getItem('crux.view') || '{}');
      if (current !== state || (session ? view.selected !== scope || (view.tab && view.tab !== 'Logbook') : view.tab !== 'Areas') || (editor && state.editor !== editor)) return;
      state.success = ''; action(); state.error = '';
    } catch (error) { state.error = error.message; redraw = true; }
    if (redraw) refresh();
  };
  const checkLibrary = expected => { if (storage.getItem(coursesKey) !== expected) throw Error('Courses changed. Review the library again.'); };
  const requestSave = (pack, check) => {
    check();
    const expected = storage.getItem(coursesKey);
    if (readCourses(storage).some(item => item.name === pack.name)) state.confirm = { type: 'replace', pack, check, expected };
    else { saveCourse(storage, pack); state.confirm = null; state.success = 'Course saved on this phone. Selected map and session kept.'; }
  };
  const children = [];
  const page = (items, field, label, render) => {
    state[field] = Math.max(0, Math.min(state[field], Math.ceil(items.length / 5) - 1));
    children.push(...items.slice(state[field] * 5, state[field] * 5 + 5).map((item, index) => render(item, state[field] * 5 + index)),
      text(`${label} page ${state[field] + 1} of ${Math.max(1, Math.ceil(items.length / 5))}`));
    if (state[field]) children.push(button('Previous ' + label, () => act(() => { state[field]--; state.confirm = null; })));
    if ((state[field] + 1) * 5 < items.length) children.push(button('Next ' + label, () => act(() => { state[field]++; state.confirm = null; })));
  };
  if (session) {
    children.push(button(state.open ? 'Cancel save as course' : 'Save as course', () => act(() => { state.open = !state.open; state.confirm = null; })));
    if (!state.open) return View({}, children);
    const segments = courseSegments(session);
    children.push(text('Choose one continuous recorded GPS section. Gaps and pauses stay separate. Only an explicit save creates a course.'),
      TextInput({ label: 'Course name', value: state.name ?? '', onChange: value => act(() => { state.name = String(value).slice(0, 120); state.confirm = null; }) }));
    page(segments, 'segmentPage', 'sections', (segment, index) => View({}, [
      text(`Section ${index + 1} · ${segment.phase} · ${clock(segment.start)}–${clock(segment.end)} elapsed · ${segment.points.length} points · ${measurements(courseHills(segment.points))}`),
      button(`${state.segment === index ? '✓ ' : ''}Choose section ${index + 1}`, () => act(() => { state.segment = index; state.segmentSnapshot = JSON.stringify(segment); state.confirm = null; })),
    ]));
    if (!segments.length) children.push(text('No continuous GPS section with two recorded positions is available.'));
    if (state.segment !== undefined) children.push(button('Save recorded course', () => act(() => {
      const check = () => {
        const fresh = readHistory(storage).find(entry => entry.session.startedAt === scope)?.session;
        const section = fresh && courseSegments(fresh)[state.segment];
        if (!section || JSON.stringify(section) !== state.segmentSnapshot) throw Error('Recorded section changed. Choose it again.');
      };
      check(); requestSave(courseFromSegment(segments[state.segment], state.name), check);
    })));
  } else {
    children.push(text('Courses'), text('Up to 12 complete packs, independent of the selected map and Clear stored areas. Select a saved course, then use Load area on the watch.'));
    try {
      const selected = readArea(storage);
      const expectedArea = storage.getItem(areaKey);
      if (state.areaRaw !== expectedArea) { state.areaRaw = expectedArea; state.name = undefined; state.editor = null; state.confirm = null; state.waypointPage = 0; state.pinPage = 0; state.daylight = false; state.hillExpanded = false; state.hillReverse = false; state.hillPage = 0; state.selectedHill = null; }
      if (selected?.approach.length >= 2) {
        const profile = courseHills(state.hillExpanded && state.hillReverse ? selected.approach.slice().reverse() : selected.approach);
        const { areaName, areaSource, areaReviewResult } = JSON.parse(storage.getItem('crux.view') || '{}');
        const changePreview = changes => {
          try {
            const view = JSON.parse(storage.getItem('crux.view') || '{}');
            if (current !== state || state.revision !== revision || view.tab !== 'Areas' || view.areaName !== areaName || view.areaSource !== areaSource || Boolean(view.areaReviewResult) !== Boolean(areaReviewResult) || storage.getItem(areaKey) !== expectedArea) return;
            Object.assign(state, changes); state.revision++; state.error = '';
          } catch (error) { state.error = error.message; }
          refresh();
        };
        children.push(text(`${selected.name} · ${selected.approach.length} approach points${state.hillExpanded ? '' : ' · ' + measurements(profile)}`),
          TextInput({ label: 'Course name', value: state.name ?? selected.name, onChange: value => act(() => { state.name = String(value).slice(0, 120); state.confirm = null; }) }),
          button('Save selected map as course', () => act(() => requestSave(validateArea({ ...selected, name: state.name ?? selected.name }), () => {
            if (storage.getItem(areaKey) !== expectedArea) throw Error('Selected map changed. Review it again.');
          }))), hillsPreview(profile, state, changePreview),
          button(state.daylight ? 'Hide daylight' : 'Daylight', () => changePreview({ daylight: !state.daylight })));
        if (state.daylight) {
          const [lon, lat] = selected.approach[selected.approach.length - 1];
          const sun = daylight({ lat, lon }, Date.now());
          children.push(text('Approach end · phone time · clear horizon'));
          if (sun) children.push(text(sun.sunNext),
            text('Sunrise ' + sun.sunrise + ' · Sunset ' + sun.sunset),
            text('Civil dawn ' + sun.dawn + ' · Civil dusk ' + sun.dusk));
          else children.push(text('Daylight unavailable'));
        }
        children.push(text('Named waypoints · point numbers follow the approach order'));
        page(selected.waypoints || [], 'waypointPage', 'waypoints', waypoint => View({}, [
          text(`Point ${waypoint.index + 1} · ${waypoint.name} · alert ${waypoint.alert ? 'on' : 'off'}`),
          button('Edit waypoint ' + (waypoint.index + 1), () => act(() => { state.editor = { previous: waypoint.index, point: String(waypoint.index + 1), name: waypoint.name, alert: waypoint.alert, expected: expectedArea }; state.confirm = null; state.pinPage = 0; })),
        ]));
        children.push(button('Add waypoint', () => act(() => { state.editor = { previous: null, point: '1', name: '', alert: false, expected: expectedArea }; state.confirm = null; state.pinPage = 0; })));
        const editor = state.editor;
        if (editor) {
          const change = changes => act(() => { Object.assign(editor, changes); state.confirm = null; }, editor);
          children.push(TextInput({ label: 'Waypoint name (1–40 characters)', value: editor.name, onChange: name => change({ name: String(name).slice(0, 40) }) }),
            TextInput({ label: `Approach point number (1–${selected.approach.length})`, value: editor.point, onChange: point => change({ point }) }),
            button('Waypoint alert ' + (editor.alert ? 'on' : 'off'), () => change({ alert: !editor.alert })),
            button('Save waypoint', () => act(() => {
              if (!/^\d+$/.test(editor.point)) throw Error('Choose a whole approach point number.');
              editWaypoint(storage, editor.expected, editor.previous, { index: Number(editor.point) - 1, name: editor.name, alert: editor.alert }); state.editor = null;
            }, editor, false)),
            button('Choose nearby saved pin', () => change({ nearby: !editor.nearby })),
            button('Cancel waypoint', () => act(() => { state.editor = null; state.confirm = null; }, editor)));
          if (editor.previous !== null) children.push(button('Remove waypoint', () => act(() => { state.confirm = { type: 'waypoint', editor }; }, editor)));
          if (editor.nearby) {
            const candidates = [];
            (options.history || []).forEach(({ session: recorded }) => {
              if (!['Outdoor', 'Boulder'].includes(recorded.mode) || !Array.isArray(recorded.gps?.pins)) return;
              recorded.gps.pins.slice(0, 12).forEach((pin, slot) => {
                if (!validFix(pin)) return;
                let distance = Infinity, index = 0;
                selected.approach.forEach((point, i) => { const metres = rangeTo(pin, { lon: point[0], lat: point[1] }).metres; if (metres < distance) { distance = metres; index = i; } });
                if (distance <= 30) candidates.push({ pin, slot, startedAt: recorded.startedAt, index, distance });
              });
            });
            page(candidates, 'pinPage', 'nearby pins', candidate => View({}, [
              text(`${new Date(candidate.startedAt).toLocaleDateString()} · pin ${candidate.slot + 1} · ${Math.round(candidate.distance)} m from point ${candidate.index + 1}`),
              button('Use saved pin ' + (candidate.slot + 1), () => act(() => {
                if (storage.getItem(areaKey) !== editor.expected) throw Error('Selected map changed. Reopen the waypoint editor.');
                const point = readHistory(storage).find(entry => entry.session.startedAt === candidate.startedAt)?.session.gps?.pins?.[candidate.slot];
                if (!samePin(point, candidate.pin)) throw Error('Saved pin changed. Choose it again.');
                editor.point = String(candidate.index + 1);
                editor.name = typeof point.name === 'string' && point.name.trim() && !/[\x00-\x1f\x7f]/.test(point.name) ? point.name.trim().slice(0, 40) : `Pin ${candidate.slot + 1}`;
                editor.nearby = false; state.confirm = null;
              }, editor)),
            ]));
            if (!candidates.length) children.push(text('No retained pins within 30 m of an approach vertex. No waypoint was created.'));
          }
        }
      } else children.push(text('Select a map with an approach to save it as a course or edit its waypoints.'));
    } catch (error) { children.push(text('Selected map unavailable: ' + error.message)); }
    const expected = storage.getItem(coursesKey);
    try {
      const library = readCourses(storage);
      children.push(text(`${library.length}/12 saved courses`));
      page(library, 'page', 'courses', area => View({}, [text(area.name), text(`${area.approach.length} points · ${(area.waypoints || []).length} waypoints · ${area.source}`),
        button('Select course ' + area.name.slice(0, 24), () => act(() => { checkLibrary(expected); selectArea(storage, area); state.editor = null; }, null, false)),
        button('Remove course ' + area.name.slice(0, 24), () => act(() => { state.confirm = { type: 'remove', name: area.name, expected }; })),
      ]));
      if (!library.length) children.push(text('No saved courses. Save a selected map or a recorded GPS section.'));
    } catch (error) { children.push(text('Course library unavailable: ' + error.message)); }
    children.push(button('Clear saved courses', () => act(() => { state.confirm = { type: 'clear', expected }; })));
  }
  const confirm = state.confirm;
  if (confirm) {
    const labels = { replace: 'course replacement', remove: 'remove course', clear: 'clear courses', waypoint: 'remove waypoint' };
    children.push(text(confirm.type === 'replace' ? `Replace saved course ${confirm.pack.name}?` : confirm.type === 'remove' ? `Remove ${confirm.name}?` : confirm.type === 'clear' ? 'Clear all saved courses? Selected map and sessions are kept.' : 'Remove this waypoint from the selected map?'),
      button('Confirm ' + labels[confirm.type], () => act(() => {
        if (state.confirm !== confirm) return;
        if (confirm.type === 'waypoint') {
          if (state.editor !== confirm.editor) return;
          editWaypoint(storage, confirm.editor.expected, confirm.editor.previous, null); state.editor = null;
        } else {
          checkLibrary(confirm.expected);
          if (confirm.type === 'replace') { confirm.check(); saveCourse(storage, confirm.pack, true); }
          if (confirm.type === 'remove') removeCourse(storage, confirm.name);
          if (confirm.type === 'clear') clearCourses(storage);
        }
        state.confirm = null; state.success = 'Course change saved on this phone.';
      })), button('Cancel course action', () => act(() => { state.confirm = null; })));
  }
  if (state.success) children.push(text(state.success));
  if (state.error) children.push(text(state.error));
  return View({}, children);
}
