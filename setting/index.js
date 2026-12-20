import { fitUploadView } from './fit-upload.js';
import { connectionsView } from './connections.js';
import { recordedMetrics, zoneDistributionView } from './zones.js';
import { pitchLabels, pitchRanges } from '../common/pitch-grades.js';
import { pitchGradesView } from './pitch-grades.js';
import { importView } from './import.js';
import { grades, boulderGrades, outdoorGrades, systemsByDiscipline } from '../common/grades.js';
import { heartBuckets, analyze, localDay, phaseSections, difficultyRows, travelDistanceSummary } from '../common/analytics.js';
import { attemptKeys, editAttempt, resetAttempt } from '../common/companion.js';
import { styles } from '../common/session.js';
import { trackView, trackPhases, effortProfile } from './track.js';
import { effortView } from './effort.js';
import { gradeBreakdown } from '../common/breakdown.js';
import { periodsView } from './periods.js';
import { attemptView } from './attempt.js';
import { activityView } from './activity.js';
import { liveView } from './live.js';
import { validatePinDetails } from '../common/live-map.js';
import { journalView, savedPinsView } from './journal.js';
import { courseView } from './course-view.js';
import { routeEditor } from './route-editor.js';
import { sessionPerformance, trainingView } from './performance.js';
import { workoutTransferView } from './workout-transfer.js';
import { cropView } from './crop-view.js';
import { inProgressView } from './in-progress.js';
import { logbookView, activityDetails } from './logbook.js';
import { compareView } from './compare.js';
import { lapsView, motionSummary } from './laps.js';
import { inspectorView } from './inspector.js';
import { programView } from './programs.js';
import { scheduleView } from './schedule.js';
import { calendarView } from './calendar.js';
import { pitchProfile } from './pitch-profile.js';
import { readActive, scheduledDay } from '../common/programs.js';
import { hangProgress, hangIntervals } from '../common/hangboard.js';
import { setSessionNotes, validateRange } from '../common/companion.js';
import { readMemo, clearMemo } from '../common/companion.js';
import { readLibrary, readWorkout, saveWorkout, removeWorkout, readPreferences, setPreference, newExercise, preferenceDisciplines, libraryKey, preferencesKey } from '../common/training.js';
import { targets, localDate, validDate } from '../common/workouts.js';
import { readDefaultPlan, readCalendar, schedulePlan, clearScheduledPlan } from '../common/companion.js';
import { validateArea } from '../common/areas.js';
import { readArea, selectArea, cancelDownload, requestArea, importArea, clearAreas, resultsKey, statusKey, inputKey, pasteKey, areaKey, readSectors, saveSectors, removeSector, clearSectors, readDestination, saveDestination, removeDestination, setDestinationAutoRefresh, regionDownloadedAtKey } from './areas.js';
import { readHistory, nameRoute, setEffort, useWatchEffort, sessionLoad, routeHardest, aggregate, zoneDistribution, getTotals, validatePlan, planKey } from '../common/companion.js';

const viewKey = 'crux.view';
const draftKey = 'crux.planDraft';
const messageKey = 'crux.message';
let detailTools = null;
let shownMemo = null;
let calendarReturn = null;
let placeRemoval = null;
let destinationConfirmation = null;
function resetDetailTools(storage) {
  compareView(storage, null, []);
  lapsView(storage, null);
  inspectorView(storage, null);
  activityDetails(storage, null);
  detailTools = null;
}
const names = { all: 'All', week: 'This week', month: 'This month', year: 'This year', lead: 'Lead', 'top-rope': 'Top rope', boulder: 'Bouldering', Indoor: 'Indoor climbing', Boulder: 'Bouldering', Outdoor: 'Outdoor climbing', Hangboard: 'Hangboard' };
const human = value => names[value] || value;
const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6' } }, [String(value)]);
const heading = value => Text({ style: { color: '#b9f36b', fontSize: '22px', fontWeight: 'bold', marginBottom: '12px' } }, [value]);
const card = children => View({ style: { backgroundColor: '#172330', borderRadius: '16px', padding: '18px', marginBottom: '14px' } }, children);
const row = children => View({ style: { display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' } }, children);
const duration = ms => {
  const seconds = Math.max(0, Math.round((ms || 0) / 1000));
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};
const measure = (value, unit) => Number.isFinite(value) ? `${Math.round(value)} ${unit}` : 'Unavailable';
const ascent = (value, count = 0, attempts = 0) => attempts > 0 && count === 0 ? 'Unavailable' : measure(value, 'm') + (count < attempts ? ' (partial)' : '');
const volume = stats => `${stats.indoorAttempts} indoor/boulder attempts · ${stats.outdoorPitches} outdoor pitches`;
const sendRate = stats => stats.attempts ? `${Math.round(stats.sends / stats.attempts * 100)}%` : '—';
const isHangPlan = plan => Boolean(plan && plan.exercises && plan.exercises[0]?.discipline === 'hangboard');
const newHangExercise = () => ({ discipline: 'hangboard', name: 'Hold', climbSeconds: 10, reps: 3, restSeconds: 60, category: 'Training' });
const hangTotals = entries => entries.reduce((total, { session }) => {
  if (session.mode !== 'Hangboard') return total;
  const progress = hangProgress(session, session.finishedAt ?? Date.now());
  total.sessions++;
  if (progress) { total.holds += progress.done; total.hangMs += progress.hangMs; }
  else total.unavailable++;
  return total;
}, { sessions: 0, holds: 0, hangMs: 0, unavailable: 0 });
const hangLabel = total => total.sessions && total.sessions === total.unavailable ? 'Hangboard timing unavailable' : `${total.holds} completed timed holds · ${duration(total.hangMs)} hanging${total.unavailable ? ` · ${total.unavailable} sessions unavailable` : ''}`;
const coordinates = point => point && Number.isFinite(point.lat) && Number.isFinite(point.lon) ? `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}` : null;
const loadExplanation = 'Session load = effort × active minutes. Active minutes include climbing and rest, plus any travel and preparation in older sessions. Pauses are excluded. Measured in arbitrary units (AU). Unrated sessions are omitted.';
const loadText = value => value === null ? 'Not rated' : `${Math.round(value * 10) / 10} AU`;
const bars = (values, keys = Object.keys(values), format = value => value) => {
  const maximum = Math.max(1, ...Object.keys(values).map(key => values[key]));
  return keys.map(key => View({ style: { marginBottom: '10px' } }, [
    text(`${key} · ${format(values[key])}`),
    View({ style: { backgroundColor: '#304253', borderRadius: '4px', height: '8px' } }, [
      View({ style: { backgroundColor: '#b9f36b', borderRadius: '4px', height: '8px', width: `${values[key] / maximum * 100}%` } }, []),
    ]),
  ]));
};


const heartGraph = (session, retained) => {
  const graph = heartBuckets(retained === undefined ? session : { startedAt: session.startedAt, finishedAt: session.finishedAt,
    trace: retained ? retained.samples.map(sample => [sample.time, sample.bpm]) : [] });
  return View({}, [
    heading('Heart rate over time'),
    ...(graph.min === null ? [text(session.trace?.length ? 'No heart-rate samples in this trace.' : 'No recorded trace. Legacy sessions retain summary HR only.')] : [
      text(`${Math.round(graph.min)}–${Math.round(graph.max)} bpm · ${graph.bucketSeconds}s buckets · mean per bucket`),
      View({ style: { display: 'flex', flexDirection: 'row', alignItems: 'flex-end', height: '100px', gap: '2px' } }, graph.values.map(value => View({ style: {
        flex: 1, height: value === null ? '0px' : `${Math.max(2, value / graph.max * 100)}px`, backgroundColor: '#b9f36b',
      } }, []))),
      View({ style: { display: 'flex', flexDirection: 'row', justifyContent: 'space-between' } }, [text('0m 0s'), text(duration(graph.bucketSeconds * 15000)), text(duration(graph.bucketSeconds * 30000))]),
      text(`Session duration ${duration(graph.seconds * 1000)}. Wall time includes pauses. Empty buckets are gaps. Bar height starts at 0 bpm.`),
    ]),
  ]);
};

AppSettingsPage({
  build({ settingsStorage: storage }) {
    try {
      const view = JSON.parse(storage.getItem(viewKey) || '{}');
      if (shownMemo && (shownMemo.storage !== storage || shownMemo.selectedAt !== (view.selected ?? null) || (view.tab && view.tab !== 'Logbook'))) shownMemo = null;
      if (calendarReturn && (calendarReturn.storage !== storage || (view.tab && view.tab !== 'Logbook') || view.selected !== calendarReturn.startedAt)) calendarReturn = null;
      if (view.tab !== 'Workout' || view.workoutSection !== 'Calendar') calendarView(storage, null);
      if (view.tab !== 'Areas' || !view.mapsOpen) placeRemoval = null;
      if ((view.tab && view.tab !== 'Logbook') || view.selected != null || view.savedPins) importView(storage, null);
      if (view.tab !== 'Trends' || !view.periods) periodsView(storage, null);
      if (view.tab !== 'Areas') routeEditor(storage, null);
      if (view.tab !== 'Workout' || view.workoutSection !== 'Library') workoutTransferView(storage, null);
      if (view.tab !== 'Workout' || view.workoutSection !== 'Programs') programView(storage, null);
      if (view.tab !== 'Workout' || view.workoutSection !== 'Schedule') scheduleView(storage);
      if (view.selected == null || (view.tab && view.tab !== 'Logbook')) resetDetailTools(storage);
      if (view.savedPins || (view.tab && view.tab !== 'Logbook')) logbookView(storage, null);
      if (view.selected == null || (view.tab && view.tab !== 'Logbook')) cropView(storage, null);
      if (view.selected == null || view.editAttemptKey == null || view.savedPins || (view.tab && view.tab !== 'Logbook')) pitchGradesView(storage, null);
      if (view.tab !== 'Areas' && (view.selected == null || (view.tab && view.tab !== 'Logbook'))) courseView(storage, null);
      if (!view.savedPins || view.selected != null || (view.tab && view.tab !== 'Logbook')) savedPinsView(storage, null);
      if (view.selected == null || (view.tab && view.tab !== 'Logbook')) journalView(storage, null);
      const setView = changes => {
        if (((changes.tab && changes.tab !== view.tab) || (changes.workoutSection && changes.workoutSection !== view.workoutSection)) && !('calendarDate' in changes)) changes = { ...changes, calendarDate: null };
        if ((changes.tab && changes.tab !== 'Logbook') || ('selected' in changes && changes.selected !== calendarReturn?.startedAt)) calendarReturn = null;
        storage.setItem(viewKey, JSON.stringify({ ...view, reviewAttemptKey: null, confirmExcludeKey: null, confirmNewHangboard: false, setEnd: null, setRuns: null, ...changes }));
      };
      const refreshJournal = changes => setView({ ...changes, journalRedraw: !JSON.parse(storage.getItem(viewKey) || '{}').journalRedraw });
      const refreshWorkout = section => () => {
        const latest = JSON.parse(storage.getItem(viewKey) || '{}');
        if (latest.tab === 'Workout' && latest.workoutSection === section) storage.setItem(viewKey, JSON.stringify({ ...latest, workoutRedraw: !latest.workoutRedraw }));
      };
      const refreshLogbook = selectedAt => () => {
        try {
          const latest = JSON.parse(storage.getItem(viewKey) || '{}');
          if ((latest.tab && latest.tab !== 'Logbook') || (latest.selected ?? null) !== selectedAt || (selectedAt === null && latest.savedPins)) return;
          storage.setItem(viewKey, JSON.stringify({ ...latest, logbookRedraw: !latest.logbookRedraw }));
        } catch (_) {}
      };
      const act = action => {
        try { action(); storage.setItem(messageKey, 'Saved on this phone.'); }
        catch (error) { storage.setItem(messageKey, error.message); }
      };
      const button = (label, onClick) => Button({ label, color: 'primary', onClick });
      const chips = (values, selected, onChange) => row(values.map(value => button(`${value === selected ? '✓ ' : ''}${human(value)}`, () => onChange(value))));
      const paginate = (items, key) => {
        const page = Math.max(0, Math.min(view[key] || 0, Math.ceil(items.length / 5) - 1));
        return { offset: page * 5, items: items.slice(page * 5, page * 5 + 5), controls: row([
          ...(page > 0 ? [button('Previous', () => setView({ [key]: page - 1 }))] : []),
          text(`Page ${page + 1} of ${Math.max(1, Math.ceil(items.length / 5))}`),
          ...((page + 1) * 5 < items.length ? [button('Next', () => setView({ [key]: page + 1 }))] : []),
        ]) };
      };
      const memoSection = (selectedAt = null, detail = null) => {
        let memo, memoError = '';
        try { memo = readMemo(storage); } catch (error) { memoError = error.message; }
        const sameMemo = (a, b) => !!a && !!b && a.startedAt === b.startedAt && a.pin === b.pin && a.opus === b.opus;
        if (shownMemo && shownMemo.storage === storage && !sameMemo(shownMemo.memo, memo)) shownMemo = null;
        if (selectedAt !== null && (!memo || memo.startedAt !== selectedAt || memo.pin !== 0)) return null;
        const revision = detail && detail.revision;
        const guarded = action => () => {
          try {
            const latestView = JSON.parse(storage.getItem(viewKey) || '{}');
            if ((latestView.tab && latestView.tab !== 'Logbook') || (latestView.selected ?? null) !== selectedAt
                || (detail && (detailTools !== detail || detail.revision !== revision))) return;
            let latest;
            try { latest = readMemo(storage); } catch (_) { if (!memoError) return; }
            if (memo ? !sameMemo(latest, memo) : latest) return;
            action();
          } catch (_) { /* Ignore stale memo controls. */ }
        };
        const open = shownMemo && shownMemo.storage === storage && shownMemo.selectedAt === selectedAt && sameMemo(shownMemo.memo, memo);
        const change = value => {
          shownMemo = value ? { storage, selectedAt, memo } : null;
          if (detail) detail.revision++;
          refreshLogbook(selectedAt)();
        };
        return View({}, [heading('Voice memo'),
          text('One explicit audio transfer slot, independent of history. It stays here until you clear or replace it.'),
          ...(memo ? [text(`${new Date(memo.startedAt).toLocaleString()} · ${memo.pin === 0 ? 'Session' : 'Pin ' + memo.pin}`),
            button('Voice memo', guarded(() => change(!open))),
            ...(open ? [TextInput({ label: 'Voice memo JSON', multiline: true, value: JSON.stringify(memo), onChange: () => {} }),
              text('Copy this separate audio JSON into offline Crux-FIT.html or Crux-Journal.html. Playback depends on codec support. Audio stays local. Keep this copy private.') ] : []),
          ] : [text(memoError ? 'Stored memo could not be read: ' + memoError : 'No voice memo transferred yet.')]),
          ...(memo || memoError ? [button('Clear memo', guarded(() => act(() => { clearMemo(storage); change(false); })))] : []),
        ]);
      };
      const tabs = ['Logbook', 'Trends', 'Workout', 'Areas', 'Watch', 'Live'];
      if (view.tab === 'Live') return Section({ style: { backgroundColor: '#0b1420', padding: '16px' } }, [
        heading('CRUX'), chips(tabs, 'Live', tab => setView({ tab, selected: null })), liveView(storage),
      ]);
      const history = readHistory(storage);
      if ((!view.tab || view.tab === 'Logbook') && view.selected != null && !history.some(entry => entry.session.startedAt === view.selected)) {
        view.selected = null; setView({ selected: null });
      }
      const detailEntry = (!view.tab || view.tab === 'Logbook') ? history.find(entry => entry.session.startedAt === view.selected) : null;
      if (!detailEntry) pitchGradesView(storage, null);
      if (detailEntry) {
        logbookView(storage, null);
        if (!detailTools || detailTools.storage !== storage || detailTools.id !== detailEntry.session.startedAt || detailTools.end !== detailEntry.session.finishedAt) {
          resetDetailTools(storage);
          detailTools = { storage, id: detailEntry.session.startedAt, end: detailEntry.session.finishedAt };
        }
      } else if (view.selected != null) resetDetailTools(storage);
      if (view.selected != null && !history.some(({ session }) => session.startedAt === view.selected)) cropView(storage, null);
      if (view.tab !== 'Areas' && view.selected != null && !history.some(({ session }) => session.startedAt === view.selected && ['Outdoor', 'Boulder'].includes(session.mode))) courseView(storage, null);
      let content;
      if (view.tab === 'Watch') {
        content = card([activityView(storage),
          button(view.fitUpload ? 'Hide FIT sync' : 'FIT sync', () => setView({ fitUpload: !view.fitUpload })),
          ...(view.fitUpload ? [fitUploadView(storage)] : []),
          button(view.connections ? 'Hide Field room' : 'Field room', () => setView({ connections: !view.connections })),
          ...(view.connections ? [connectionsView(storage)] : [])]);
      } else if (view.tab === 'Areas') {
        let mapDetails = [];
        if (!view.mapsOpen) courseView(storage, null);
        try {
          const selected = readArea(storage);
          const destination = readDestination(storage);
          const resultsSnapshot = storage.getItem(resultsKey);
          const selectedSnapshot = storage.getItem(areaKey);
          const destinationSnapshot = storage.getItem('crux.destination');
          const regionRequestSnapshot = storage.getItem('crux.areaRequest');
          let regionResultsAreOpenBeta = false;
          let regionNonce = null;
          let regionRequest = null;
          try {
            const request = JSON.parse(regionRequestSnapshot || 'null');
            regionRequest = request;
            if (request && Number.isFinite(request.nonce)) regionNonce = request.nonce;
            regionResultsAreOpenBeta = regionNonce !== null && !/^https:\/\//i.test(request.input) &&
              storage.getItem('crux.areaRegionNonce') === String(regionNonce);
          } catch {}
          const verifiedRegion = regionResultsAreOpenBeta && regionRequest?.center && [250, 1000, 5000].includes(regionRequest.radiusM) &&
            Number.isFinite(Number(storage.getItem(regionDownloadedAtKey))) && Number(storage.getItem(regionDownloadedAtKey)) > 0;
          if (destinationConfirmation && (destinationConfirmation.storage !== storage || destinationConfirmation.request !== regionRequestSnapshot ||
              destinationConfirmation.results !== resultsSnapshot || destinationConfirmation.nonce !== regionNonce ||
              destinationConfirmation.revision !== (destination?.revision || null))) destinationConfirmation = null;
          const destinationConfirming = Boolean(destinationConfirmation);
          if (placeRemoval && (placeRemoval.storage !== storage || placeRemoval.raw !== selectedSnapshot)) placeRemoval = null;
          const results = JSON.parse(storage.getItem(resultsKey) || '[]').map(validateArea);
          const resultPage = paginate(results, 'areaResultsPage');
          const shown = selected && !view.areaReviewResult ? selected : results.find(area => area.name === view.areaName && area.source === view.areaSource) || selected;
          const routes = paginate(shown ? shown.routes : [], 'areaRoutePage');
          const pitchRows = routes.items.flatMap(route => route.pitches.map((pitch, index) => ({ route, pitch, index })));
          const pitches = paginate(pitchRows, 'areaPitchPage');
          const areaAction = action => {
            try { action(); } catch (error) { storage.setItem(statusKey, error.message || String(error)); }
          };
          const reviewed = action => areaAction(() => {
            const latest = JSON.parse(storage.getItem(viewKey) || '{}');
            if (latest.tab !== 'Areas' || Boolean(latest.areaReviewResult) !== Boolean(view.areaReviewResult) || latest.areaName !== view.areaName || latest.areaSource !== view.areaSource || latest.sectorConfirm !== view.sectorConfirm) throw new Error('Area review changed. Review the current area before saving.');
            if (storage.getItem(resultsKey) !== resultsSnapshot || storage.getItem(areaKey) !== selectedSnapshot) throw new Error('Area results changed. Review the current results before saving.');
            action();
          });
          const saveReviewed = replace => {
            saveSectors(storage, [shown], replace);
            setView({ sectorConfirm: null, sectorPage: 0 });
            storage.setItem(statusKey, 'Route sector saved. Selected map kept.');
          };
          if (view.mapsOpen && selected) {
            const places = paginate(selected.places || [], 'areaPlacePage');
            const lines = paginate(selected.lineLabels || [], 'areaLinePage');
            const removePlace = placeRemoval;
            const placeAction = action => areaAction(() => {
              const latest = JSON.parse(storage.getItem(viewKey) || '{}');
              if (!latest.mapsOpen || latest.tab !== 'Areas' || storage.getItem(areaKey) !== selectedSnapshot) throw Error('Selected map changed. Review its places again.');
              action();
            });
            mapDetails = [
              text(`${(selected.contours || []).length} selected contour lines · ${selected.attribution || selected.source}`),
              text(`Selected map · ${(selected.places || []).length} ${(selected.places || []).length === 1 ? 'place' : 'places'} · ${(selected.lineLabels || []).length} named ${(selected.lineLabels || []).length === 1 ? 'line' : 'lines'}`),
              ...places.items.map((place, index) => View({}, [
                text(`${place.name} · ${place.kind} · ${place.point.lat.toFixed(5)}, ${place.point.lon.toFixed(5)}`),
                button('Remove place ' + (places.offset + index + 1), () => placeAction(() => {
                  placeRemoval = { storage, raw: selectedSnapshot, index: places.offset + index };
                  refreshAreas();
                })),
              ])),
              ...((selected.places || []).length ? [places.controls] : []),
              ...(removePlace ? [
                text(`Remove ${selected.places[removePlace.index].name} from selected map ${selected.name}? Its saved session pin and other map copies are kept.`),
                button('Confirm remove place', () => placeAction(() => {
                  if (placeRemoval !== removePlace) return;
                  selectArea(storage, { ...selected, places: selected.places.filter((_, index) => index !== removePlace.index) });
                  placeRemoval = null; refreshAreas();
                })), button('Cancel remove place', () => placeAction(() => { if (placeRemoval === removePlace) { placeRemoval = null; refreshAreas(); } })),
              ] : []),
              ...lines.items.map(line => text(`Line ${line.index + 1} · ${line.name} · ${line.kind}`)),
              ...((selected.lineLabels || []).length ? [lines.controls] : []),
              TextInput({ label: 'Copy selected JSON', multiline: true, value: JSON.stringify(selected), onChange: () => {} }),
              text('Copy this pack into the offline terrain tool. Source attribution is included when supplied.'),
            ];
          }
          content = card([
            heading('Areas'),
            text('Download by OpenBeta area name, such as Aggro Gully, or an HTTPS JSON/GeoJSON pack URL.'),
            TextInput({ label: 'Area name or HTTPS pack URL', value: storage.getItem(inputKey) || '', onChange: value => {
              destinationConfirmation = null;
              cancelDownload(storage); storage.setItem(inputKey, value);
            } }),
            button('Download', () => areaAction(() => { destinationConfirmation = null; requestArea(storage, storage.getItem(inputKey) || ''); })),
            text('Area search sends your query to OpenBeta or requests your pack URL. No device location or sessions are sent.'),
            TextInput({ label: 'Paste area pack JSON (offline)', multiline: true, value: storage.getItem(pasteKey) || '', onChange: value => {
              destinationConfirmation = null;
              cancelDownload(storage); storage.setItem(pasteKey, value);
            } }),
            button('Validate pasted pack', () => areaAction(() => { destinationConfirmation = null; importArea(storage, storage.getItem(pasteKey) || ''); })),
            text(storage.getItem(statusKey) || ''),
            text(selected ? `Selected for watch offline copy: ${selected.name} · ${selected.source}` : 'No area selected for the watch.'),
            ...(selected?.osm ? [text('© OpenStreetMap contributors · ODbL · openstreetmap.org/copyright')] : []),
            ...(selected && view.areaReviewResult ? [button('Review selected map', () => setView({ areaReviewResult: false, areaName: null, areaSource: null, areaRoutePage: 0, areaPitchPage: 0, sectorConfirm: null }))] : []),
            heading('Results'),
            ...(regionResultsAreOpenBeta && !regionRequest?.center ? [
              button(view.regionDownloadOpen ? 'Hide Download region' : 'Download region', () => setView({ regionDownloadOpen: !view.regionDownloadOpen })),
              ...(view.regionDownloadOpen ? [text('Choose a public crag point and radius. OpenBeta coverage may be incomplete.')] : []),
            ] : []),
            ...(results.length ? [button('Add all results', () => reviewed(() => {
              saveSectors(storage, results);
              setView({ sectorConfirm: null, sectorPage: 0 });
              storage.setItem(statusKey, 'All route sectors saved. Selected map kept.');
            }))] : []),
            ...resultPage.items.map(area => View({ style: { marginBottom: '12px' } }, [
              text(area.name), text(`Source: ${area.source}`),
              row([
                button('Details', () => setView({ areaReviewResult: true, areaName: area.name, areaSource: area.source, areaRoutePage: 0, areaPitchPage: 0, sectorConfirm: null })),
                button('Select for watch', () => areaAction(() => {
                  selectArea(storage, area);
                  setView({ areaReviewResult: false, areaName: null, areaSource: null, areaRoutePage: 0, areaPitchPage: 0, sectorConfirm: null });
                  storage.setItem(statusKey, 'Selected. Load the area on the watch while connected.');
                })),
              ]),
              ...(regionResultsAreOpenBeta && !regionRequest?.center && view.regionDownloadOpen && area.routes.length ? [
                text('Region around ' + area.name),
                row([[250, '250 m'], [1000, '1 km'], [5000, '5 km']].map(([radius, label]) => button(label, () => reviewed(() => {
                  if (storage.getItem('crux.areaRequest') !== regionRequestSnapshot ||
                    storage.getItem('crux.areaRegionNonce') !== String(regionNonce)) {
                    throw new Error('OpenBeta result changed. Review the current results before downloading a region.');
                  }
                  destinationConfirmation = null;
                  requestArea(storage, area.name, area.routes[0].point, radius);
                })))),
              ] : []),
            ])),
            ...(verifiedRegion && results.length ? [
              text(`Verified region: ${regionRequest.input} · ${regionRequest.radiusM >= 1000 ? regionRequest.radiusM / 1000 + ' km' : regionRequest.radiusM + ' m'} · ${results.length} sectors`),
              ...(destination ? [text(`Saved destination: ${destination.name} · ${destination.radiusM >= 1000 ? destination.radiusM / 1000 + ' km' : destination.radiusM + ' m'} · ${destination.sectors.length} sectors. Saving replaces it.`)] : []),
              ...(!destinationConfirming ? [button(destination ? 'Replace destination' : 'Save destination', () => areaAction(() => {
                if (storage.getItem('crux.areaRequest') !== regionRequestSnapshot || storage.getItem(resultsKey) !== resultsSnapshot ||
                    storage.getItem('crux.areaRegionNonce') !== String(regionNonce) || !Number.isFinite(Number(storage.getItem(regionDownloadedAtKey))) || Number(storage.getItem(regionDownloadedAtKey)) <= 0) throw Error('Verified region results changed. Review the current results.');
                if (destination) {
                  destinationConfirmation = { storage, request: regionRequestSnapshot, results: resultsSnapshot, nonce: regionNonce, revision: destination.revision };
                  setView({ destinationConfirming: true }); return;
                }
                saveDestination(storage, regionRequest.input, regionRequest.center, regionRequest.radiusM, results, Number(storage.getItem(regionDownloadedAtKey)), null);
                destinationConfirmation = null;
                storage.setItem(statusKey, 'Destination saved. On watch, open Sector library → Sync region.');
              }))] : []),
              ...(destinationConfirming ? [text('This replaces the active destination. Personal saved sectors stay separate.'), button('Confirm destination replacement', () => areaAction(() => {
                const confirmed = destinationConfirmation;
                if (!confirmed || confirmed.storage !== storage || storage.getItem('crux.areaRequest') !== confirmed.request || storage.getItem(resultsKey) !== confirmed.results ||
                    confirmed.nonce !== regionNonce || storage.getItem('crux.areaRegionNonce') !== String(regionNonce) ||
                    (readDestination(storage)?.revision || null) !== confirmed.revision) throw Error('Destination or verified results changed. Review again.');
                saveDestination(storage, regionRequest.input, regionRequest.center, regionRequest.radiusM, results, Number(storage.getItem(regionDownloadedAtKey)), confirmed.revision);
                destinationConfirmation = null;
                storage.setItem(statusKey, 'Destination saved. On watch, open Sector library → Sync region.');
              }))] : []),
            ] : []),
            ...(destination ? [
              text(`Watch destination ${destination.name} · ${destination.radiusM >= 1000 ? destination.radiusM / 1000 + ' km' : destination.radiusM + ' m'} · ${destination.sectors.length} sectors. On watch, open Sector library → Sync region. Auto refresh runs only during Sync region after 24 hours, sends the public crag point to OpenBeta, and uses the saved cache if refresh fails.`),
              button(destination.autoRefresh ? 'Turn off Auto refresh' : 'Opt in to Auto refresh', () => areaAction(() => setDestinationAutoRefresh(storage, !destination.autoRefresh, destination.revision, destinationSnapshot))),
              button('Remove destination', () => areaAction(() => { removeDestination(storage, destination.revision); destinationConfirmation = null; })),
            ] : []),
            ...(!results.length ? [text('No results yet. Download or validate a pasted pack.')] : []),
            resultPage.controls,
            ...(shown ? [
              heading(shown.name), text(`Source: ${shown.source}`),
              ...(shown.routes.length ? [
                button('Save reviewed routes', () => reviewed(() => {
                  if (readSectors(storage).some(area => area.name === shown.name)) setView({ sectorConfirm: JSON.stringify([shown.name, shown.source]) });
                  else saveReviewed(false);
                })),
                ...(view.sectorConfirm === JSON.stringify([shown.name, shown.source]) ? [
                  text(`Replace saved routes for ${shown.name}? The selected map stays unchanged.`),
                  button('Confirm sector replacement', () => reviewed(() => saveReviewed(true))),
                  button('Keep saved sector', () => setView({ sectorConfirm: null })),
                ] : []),
              ] : [text('This area has no routes to save as a sector.')]),
              text(`${shown.routes.length} routes · ${shown.approach.length} approach points · ${shown.lines.length} context lines`),
              text('Approximate coordinates and grades require review. OpenBeta may use area coordinates and overall route grades. Omitted or truncated climbs are described in the source. No complete route database or navigation guarantee.'),
              text('Pack limits are 22 KiB, 30 routes, 64 pitch entries per route, 160 approach points, 12 context lines and 320 context points.'),
              ...routes.items.map(route => text(`${route.name} · approximately ${route.point.lat.toFixed(5)}, ${route.point.lon.toFixed(5)} · ${route.pitches.length} pitch entries`)),
              routes.controls,
              ...pitches.items.map(({ route, pitch, index }) => text(`${route.name} · pitch ${index + 1} · ${human(pitch.discipline)} · ${pitch.system} ${pitch.grade}`)),
              pitches.controls,
            ] : []),
            button('Clear stored areas', () => areaAction(() => { destinationConfirmation = null; clearAreas(storage); })),
            text('Clear stored areas removes the selected map, results, destination and private inputs. Saved route sectors and courses are kept.'),
          ]);
        } catch (error) {
          content = card([
            heading('Areas'),
            text(`Stored area data could not be read: ${error.message || String(error)}`),
            text('Clear the selected map, results and private inputs to recover. Saved sectors, session history and workouts are kept.'),
            button('Clear stored areas', () => clearAreas(storage)),
          ]);
        }
        let sectorPanel;
        const sectorAction = action => {
          try { action(); } catch (error) { storage.setItem(statusKey, error.message || String(error)); }
        };
        const clearSectorControls = () => view.clearSectorsConfirm ? [
          text('Clear all saved route sectors? The selected map stays unchanged.'),
          button('Confirm clear saved sectors', () => sectorAction(() => {
            clearSectors(storage); setView({ clearSectorsConfirm: false, sectorConfirm: null, sectorPage: 0 });
            storage.setItem(statusKey, 'Saved sectors cleared. Selected map kept.');
          })),
          button('Cancel clear saved sectors', () => setView({ clearSectorsConfirm: false })),
        ] : [button('Clear saved sectors', () => setView({ clearSectorsConfirm: true }))];
        try {
          const library = readSectors(storage);
          const sectors = paginate(library, 'sectorPage');
          sectorPanel = card([
            heading('Saved route sectors'),
            text(`${library.length}/24 sectors · unique case-sensitive names · independent of the selected map`),
            text('Only route names, pitches, coordinates and source are saved here. Approach, context lines and contours stay in the navigation pack.'),
            text(storage.getItem(statusKey) || ''),
            ...sectors.items.map(area => View({ style: { marginBottom: '12px' } }, [
              text(`${area.name} · ${area.routes.length} ${area.routes.length === 1 ? 'route' : 'routes'}`), text(`Source: ${area.source}`),
              button('Remove sector ' + (area.name.length > 24 ? area.name.slice(0, 23) + '…' : area.name), () => sectorAction(() => {
                removeSector(storage, area.name); setView({ sectorConfirm: null });
                storage.setItem(statusKey, 'Sector removed. Selected map kept.');
              })),
            ])),
            ...(!library.length ? [text('No saved sectors. Review a result above and save its routes, or add all route results.')] : []),
            sectors.controls,
            ...clearSectorControls(),
          ]);
        } catch (error) {
          sectorPanel = card([heading('Saved route sectors'), text('Sector library could not be read: ' + error.message),
            ...clearSectorControls(),
          ]);
        }
        const editingAreaSnapshot = storage.getItem(areaKey);
        const refreshAreas = () => {
          const latest = JSON.parse(storage.getItem(viewKey) || '{}');
          if (latest.tab === 'Areas') storage.setItem(viewKey, JSON.stringify({
            ...latest, areasRedraw: !latest.areasRedraw,
            ...(storage.getItem(areaKey) !== editingAreaSnapshot ? { areaReviewResult: false, areaName: null, areaSource: null, areaRoutePage: 0, areaPitchPage: 0, sectorConfirm: null } : {}),
          }));
        };
        const routesEditor = routeEditor(storage, refreshAreas);
        content = View({}, [content, ...(routesEditor ? [card([
          text('Route edits update the selected map only. Saved sectors and courses keep their existing copies. After editing, use Load area on the connected watch to transfer the selected map.'),
          routesEditor,
        ])] : []), sectorPanel, card([
          button(view.mapsOpen ? 'Hide maps and courses' : 'Maps and courses', () => {
            const latest = JSON.parse(storage.getItem(viewKey) || '{}');
            if (latest.tab !== 'Areas' || latest.mapsOpen !== view.mapsOpen) return;
            placeRemoval = null;
            courseView(storage, null);
            storage.setItem(viewKey, JSON.stringify({ ...latest, mapsOpen: !latest.mapsOpen }));
          }),
          ...mapDetails,
          ...(view.mapsOpen ? [courseView(storage, { history }, refreshAreas)] : []),
        ])]);
      } else if (view.tab === 'Workout') {
        const hangEditor = view.planKind === 'Hangboard';
        const draftKey = hangEditor ? 'crux.hangboardDraft' : 'crux.planDraft';
        const saved = readDefaultPlan(storage);
        const calendar = readCalendar(storage);
        const section = view.workoutSection || 'Editor';
        const today = localDate();
        let program = null, damagedProgram = false;
        try { program = readActive(storage); }
        catch (_) { damagedProgram = true; }
        const slot = scheduledDay(program, calendar, today);
        const active = slot === null ? saved : slot.plan || null;
        let activeSource;
        if (Object.prototype.hasOwnProperty.call(calendar, today)) {
          activeSource = 'Today uses a scheduled one-off workout.';
        } else if (slot?.plan) {
          activeSource = `Today follows the program workout ${slot.name}.`;
        } else if (slot) {
          activeSource = 'Today’s program rest or note day has no workout target.';
        } else if (saved) {
          activeSource = 'The saved default applies because today has no one-off workout or program day.';
        } else {
          activeSource = 'No workout target is active today.';
        }
        if (damagedProgram) activeSource += ' Open Schedule to leave the damaged program or choose a replacement.';
        const summary = plan => {
          if (!plan) return 'None';
          const checked = validatePlan(plan);
          const { sets = [], ...source } = checked;
          const gradeLabel = value => value.system === 'V' ? value.grade : `${value.system} ${value.grade}`;
          const out = targets(source).map((value, index) => {
            const prefix = `${index + 1}. ${value.category || 'Training'}`;
            if (value.discipline === 'hangboard') {
              return `${prefix} · ${value.name} · ${value.reps} × ${value.climbSeconds}s hold · ${value.restSeconds}s rest`;
            }
            const target = value.open
              ? 'Open attempt, any grade, no minimum time'
              : `${value.anyGrade ? 'Any grade' : gradeLabel(value)} · ${value.reps} ${value.reps === 1 ? 'rep' : 'reps'} · ${value.climbSeconds}s minimum`;
            return `${prefix} · ${human(value.discipline)} · ${target} · ${value.restSeconds}s rest`;
          }).concat(
            sets.map(set => `Exercises ${set.start}–${set.end} ×${set.repeats} per round`),
            [`${checked.rounds || 1} round${(checked.rounds || 1) === 1 ? '' : 's'}`],
          );
          if (checked.description) out.push(checked.description);
          return out.join('\n');
        };
        let body;
        if (section === 'Programs' || section === 'Schedule') {
          const panel = section === 'Programs' ? programView(storage, refreshWorkout('Programs')) : scheduleView(storage, refreshWorkout('Schedule'), history);
          body = panel ? [panel] : [];
        } else if (section === 'Library') {
          try {
            const library = readLibrary(storage);
            const page = paginate(library, 'libraryPage');
            body = [
              workoutTransferView(storage, refreshWorkout('Library'), library, summary),
              heading('Named workouts'),
              text(`${library.length}/100 saved. Names are unique after trimming, up to 40 characters.`),
              ...page.items.map(item => View({ style: { marginBottom: '12px' } }, [
                text(item.name), text(summary(item.plan)),
                row([
                  button('Load ' + item.name, () => {
                    const hangboard = isHangPlan(item.plan);
                    storage.setItem(hangboard ? 'crux.hangboardDraft' : 'crux.planDraft', JSON.stringify(item.plan));
                    setView({ workoutSection: 'Editor', exerciseIndex: 0, libraryName: item.name, planKind: hangboard ? 'Hangboard' : 'Climbing' });
                  }),
                  button('Schedule ' + item.name, () => {
                    const latest = JSON.parse(storage.getItem(viewKey) || '{}');
                    if (latest.tab !== 'Workout' || latest.workoutSection !== 'Library' || latest.calendarDate !== view.calendarDate || latest.scheduleName !== view.scheduleName) return;
                    act(() => {
                      if (JSON.stringify(readWorkout(storage, item.name)) !== JSON.stringify(item.plan)) throw Error('Workout changed. Choose it again.');
                      setView({ workoutSection: 'Calendar', scheduleName: item.name, calendarDate: latest.calendarDate || null });
                    });
                  }),
                  button('Remove ' + item.name, () => act(() => removeWorkout(storage, item.name))),
                ]),
              ])),
              ...(!library.length ? [text('No named workouts. Save one from the editor.')] : []), page.controls,
            ];
          } catch (error) {
            workoutTransferView(storage, null);
            body = [text('Library could not be read: ' + error.message), button('Clear workout library', () => act(() => storage.setItem(libraryKey, '[]')))];
          }
        } else if (section === 'Grades') {
          try {
            const preferences = readPreferences(storage);
            const discipline = preferenceDisciplines.includes(view.preferenceDiscipline) ? view.preferenceDiscipline : 'lead';
            const ladders = discipline === 'boulder' ? boulderGrades : grades;
            const fallback = { system: systemsByDiscipline[discipline][0], grade: ladders[systemsByDiscipline[discipline][0]][0] };
            const selected = view.preferenceDraft && view.preferenceDraft.discipline === discipline ? view.preferenceDraft : preferences[discipline] || fallback;
            const update = changes => setView({ preferenceDraft: { ...selected, ...changes, discipline } });
            const scale = ladders[selected.system];
            const rank = scale.indexOf(selected.grade);
            body = [
              heading('Preferred scales and onsight grades'),
              chips(preferenceDisciplines, discipline, preferenceDiscipline => setView({ preferenceDiscipline, preferenceDraft: null })),
              text(preferences[discipline] ? `Saved: ${preferences[discipline].system} ${preferences[discipline].grade}` : 'Unset'),
              chips(systemsByDiscipline[discipline], selected.system, system => update({ system, grade: ladders[system][0] })),
              text(`Onsight reference: ${selected.system} ${selected.grade}`),
              row([
                ...(rank > 0 ? [button('Easier onsight', () => update({ grade: scale[rank - 1] }))] : []),
                ...(rank < scale.length - 1 ? [button('Harder onsight', () => update({ grade: scale[rank + 1] }))] : []),
              ]),
              button('Save grade preference', () => act(() => setPreference(storage, discipline, selected))),
              button('Unset grade preference', () => act(() => { setPreference(storage, discipline, null); setView({ preferenceDraft: null }); })),
              text('New exercises start from this preference. Use saved onsight in an existing exercise to copy its reference. Saved workouts keep their grades when preferences change. Rock preferences are available to the watch.'),
            ];
          } catch (error) {
            body = [text('Preferences could not be read: ' + error.message), button('Clear grade preferences', () => act(() => { storage.setItem(preferencesKey, '{}'); setView({ preferenceDraft: null }); }))];
          }
        } else if (section === 'Calendar') {
          const navigateCalendar = action => {
            const latest = JSON.parse(storage.getItem(viewKey) || '{}');
            if (latest.tab !== 'Workout' || latest.workoutSection !== 'Calendar' || latest.calendarDate !== view.calendarDate || (latest.scheduleName || null) !== (view.scheduleName || null)) return;
            action();
          };
          const panel = calendarView(storage, {
            history, active: program, calendar, saved, summary, scheduleName: view.scheduleName || null, initialDate: view.calendarDate || undefined,
            chooseLibrary: date => navigateCalendar(() => { if (validDate(date)) setView({ workoutSection: 'Library', calendarDate: date }); }),
            useDefault: () => navigateCalendar(() => setView({ scheduleName: null })),
            openEntry: (startedAt, date) => navigateCalendar(() => {
              if (!validDate(date) || !history.some(entry => entry.session.startedAt === startedAt)) return;
              setView({ tab: 'Logbook', selected: startedAt, savedPins: false, attemptPage: 0, excludedPage: 0, routePage: 0, holdPage: 0, editAttemptKey: null, editRoute: null, exportSession: null });
              calendarReturn = { storage, startedAt, date };
            }),
          }, refreshWorkout('Calendar'));
          body = panel ? [panel] : [];
        } else {
          try {
            let expectedDraft = storage.getItem(draftKey);
            const initial = JSON.parse(expectedDraft || 'null') || (saved && isHangPlan(saved) === hangEditor ? saved : null) || { exercises: [hangEditor ? newHangExercise() : newExercise(storage)], rounds: 1 };
            let draft = initial.exercises ? initial : { exercises: [{ ...initial, offset: 0, climbSeconds: 0 }], rounds: 1 };
            if (draft.exercises.some(value => (value.discipline === 'hangboard') !== hangEditor)) throw new Error('Use separate homogeneous climbing and Hangboard drafts. Load the plan from its library to select the matching editor.');
            const index = Math.max(0, Math.min(view.exerciseIndex || 0, draft.exercises.length - 1));
            const selected = draft.exercises[index];
            const currentEditor = () => {
              try {
                const latest = JSON.parse(storage.getItem(viewKey) || '{}');
                return latest.tab === 'Workout' && (!latest.workoutSection || latest.workoutSection === 'Editor') &&
                  (latest.planKind === 'Hangboard') === hangEditor && storage.getItem(draftKey) === expectedDraft;
              } catch (_) { return false; }
            };
            const update = (changes, redraw = true) => {
              if (!currentEditor()) return;
              const next = { ...draft, ...changes };
              if (Array.isArray(next.sets) && !next.sets.length) delete next.sets;
              const json = JSON.stringify(next);
              storage.setItem(draftKey, json);
              draft = next; expectedDraft = json;
              if (redraw) setView({});
            };
            const saveDraft = action => { if (currentEditor()) act(() => action(draft)); };
            const edit = changes => update({ exercises: draft.exercises.map((value, i) => i === index ? { ...value, ...changes } : value) });
            const ladders = selected.discipline === 'boulder' ? boulderGrades : grades;
            const scale = hangEditor ? [] : ladders[selected.system];
            const rank = hangEditor ? 0 : Math.max(0, scale.indexOf(selected.grade));
            const move = delta => {
              const exercises = draft.exercises.slice();
              [exercises[index], exercises[index + delta]] = [exercises[index + delta], exercises[index]];
              update({ exercises }); setView({ exerciseIndex: index + delta });
            };
            const sets = draft.sets || [];
            const position = index + 1;
            const ends = Array.from({ length: draft.exercises.length - position }, (_, i) => position + i + 1).filter(end => !sets.some(set => position <= set.end && end >= set.start));
            const setEnd = ends.includes(view.setEnd) ? view.setEnd : ends[0];
            const setRuns = Number.isInteger(view.setRuns) && view.setRuns >= 2 && view.setRuns <= 10 ? view.setRuns : 2;
            const updateSets = next => update({ sets: validatePlan({ ...draft, sets: next }).sets || [] });
            const remove = () => {
              const next = sets.map(set => {
                if (position < set.start) return { ...set, start: set.start - 1, end: set.end - 1 };
                if (position <= set.end) return { ...set, end: set.end - 1 };
                return set;
              }).filter(set => set.end > set.start);
              update({ exercises: draft.exercises.filter((_, i) => i !== index), sets: next });
              setView({ exerciseIndex: Math.max(0, index - 1) });
            };
            let resolved = 'Save requires valid fields.';
            try { resolved = summary(draft); } catch (error) { resolved = error.message; }
            body = [
              heading(hangEditor ? 'Hangboard plan editor' : 'Climbing plan editor'),
              text(`Saved default: ${summary(saved)}`),
              TextInput({ label: 'Workout description (optional, up to 240 characters)', multiline: true, value: draft.description || '', onChange: value => update({ description: String(value) }, false) }),
              text('Optional workout notes · up to 240 characters including line breaks. Clear to omit. Correct invalid notes before saving.'),
              TextInput({ label: 'Rounds (1–10)', value: String(draft.rounds), onChange: value => update({ rounds: Number(value) }) }),
              chips(draft.exercises.map((_, i) => String(i + 1)), String(index + 1), value => setView({ exerciseIndex: Number(value) - 1 })),
              text(`Exercise ${index + 1} of ${draft.exercises.length}`),
              chips(['Unspecified', 'Warm up', 'Training', 'Cool down'], selected.category || 'Unspecified', value => {
                const exercises = draft.exercises.map((exercise, i) => {
                  if (i !== index) return exercise;
                  const next = { ...exercise }; if (value === 'Unspecified') delete next.category; else next.category = value; return next;
                }); update({ exercises });
              }),
              ...(hangEditor ? [TextInput({ label: 'Grip / exercise name (1–24 characters)', value: selected.name, onChange: name => edit({ name }) })] : [
              chips(['lead', 'top-rope', 'boulder'], selected.discipline, discipline => act(() => {
                const reference = newExercise(storage, discipline);
                edit({ discipline, system: reference.system, grade: reference.grade });
              })),
              chips(['Grade target', 'Any grade', 'Open attempt'], selected.open ? 'Open attempt' : selected.anyGrade ? 'Any grade' : 'Grade target', value => edit({
                open: value === 'Open attempt', anyGrade: value !== 'Grade target', ...(value === 'Open attempt' ? { reps: 1, climbSeconds: 0 } : {}),
              })),
              text(selected.open ? 'Open counts one successful or unsuccessful attempt in this discipline, any grade, with no minimum time.' : selected.anyGrade ? 'Any grade in this discipline counts when repetition/time targets are met.' : 'Attempts match the resolved grade in this scale.'),
              chips(systemsByDiscipline[selected.discipline], selected.system, system => edit({ system, grade: ladders[system][0] })),
              text(`Starting / reference grade: ${selected.system === 'V' ? selected.grade : `${selected.system} ${selected.grade}`}`),
              row([
                ...(rank > 0 ? [button('Easier reference', () => edit({ grade: scale[rank - 1] }))] : []),
                ...(rank < scale.length - 1 ? [button('Harder reference', () => edit({ grade: scale[rank + 1] }))] : []),
                button('Use saved onsight', () => act(() => {
                  const preference = readPreferences(storage)[selected.discipline];
                  if (!preference) throw new Error('Save an onsight preference for this discipline first.');
                  edit(preference);
                })),
              ]),
              ...(!selected.anyGrade && !selected.open ? [
                TextInput({ label: 'Offset from reference / saved onsight (−10 to +10 rungs)', value: String(selected.offset), onChange: value => edit({ offset: Number(value) }) }),
              ] : []),
              ]),
              ...(!selected.open ? [
                TextInput({ label: 'Repetitions (1–99)', value: String(selected.reps), onChange: value => edit({ reps: Number(value) }) }),
                TextInput({ label: hangEditor ? 'Hold seconds (1–3600)' : 'Climb target seconds (0 count only, up to 3600)', value: String(selected.climbSeconds), onChange: value => edit({ climbSeconds: Number(value) }) }),
              ] : []),
              TextInput({ label: 'Rest between repetitions / exercises (0–900 seconds)', value: String(selected.restSeconds), onChange: value => edit({ restSeconds: Number(value) }) }),
              row([
                ...(draft.exercises.length < 8 ? [
                  button('Add exercise', () => act(() => { update({ exercises: [...draft.exercises, hangEditor ? newHangExercise() : newExercise(storage, selected.discipline)] }); setView({ exerciseIndex: draft.exercises.length }); })),
                  button('Duplicate exercise', () => { update({ exercises: [...draft.exercises, { ...selected }] }); setView({ exerciseIndex: draft.exercises.length }); }),
                ] : []),
                ...(index > 0 ? [button('Move earlier', () => move(-1))] : []),
                ...(index < draft.exercises.length - 1 ? [button('Move later', () => move(1))] : []),
                ...(draft.exercises.length > 1 ? [button('Remove exercise', remove)] : []),
              ]),
              heading('Repeated sets'),
              text('Sets run contiguous exercises multiple times per round. Runs include the first pass. Whole-workout rounds repeat the full sequence. Moves swap exercise contents at fixed numbered positions.'),
              ...sets.map((set, setIndex) => View({ style: { marginBottom: '10px' } }, [
                text(`Exercises ${set.start}–${set.end} ×${set.repeats} per round`),
                row([
                  ...(set.repeats > 2 ? [button(`Set ${set.start}–${set.end} fewer runs`, () => act(() => updateSets(sets.map((value, i) => i === setIndex ? { ...value, repeats: value.repeats - 1 } : value))))] : []),
                  ...(set.repeats < 10 ? [button(`Set ${set.start}–${set.end} more runs`, () => act(() => updateSets(sets.map((value, i) => i === setIndex ? { ...value, repeats: value.repeats + 1 } : value))))] : []),
                  button(`Remove set ${set.start}–${set.end}`, () => act(() => updateSets(sets.filter((_, i) => i !== setIndex)))),
                ]),
              ])),
              ...(ends.length ? [
                text(`New set starts at exercise ${position}. Select its last exercise.`),
                row(ends.map(end => button(`End at ${end}`, () => setView({ setEnd: end, setRuns })))),
                text(`Exercises ${position}–${setEnd} · ${setRuns} total runs per round`),
                row([
                  ...(setRuns > 2 ? [button('Fewer set runs', () => setView({ setEnd, setRuns: setRuns - 1 }))] : []),
                  ...(setRuns < 10 ? [button('More set runs', () => setView({ setEnd, setRuns: setRuns + 1 }))] : []),
                  button('Apply set', () => act(() => updateSets([...sets, { start: position, end: setEnd, repeats: setRuns }].sort((a, b) => a.start - b.start)))),
                ]),
                text('Selections change the plan only when you tap Apply set.'),
              ] : [text('Select an ungrouped exercise with an ungrouped following exercise to create a set.')]),
              text(`Resolved targets: ${resolved}`),
              text(hangEditor ? 'Timed holds use a fixed plan timeline, up to 500 holds. No automatic climb detection.' : 'Offset is captured from the reference grade and clamped within its scale. Send success is not required.'),
              row([
                button('Save default', () => saveDraft(value => storage.setItem(planKey, JSON.stringify(validatePlan(value))))),
                button('Clear default', () => act(() => { storage.setItem(planKey, 'null'); setView({}); })),
              ]),
              TextInput({ label: 'Workout name (1–40 characters)', value: view.libraryName || '', onChange: libraryName => setView({ libraryName }) }),
              button('Save named workout', () => saveDraft(value => saveWorkout(storage, view.libraryName, value))),
              button('Overwrite named workout', () => saveDraft(value => {
                readWorkout(storage, view.libraryName);
                saveWorkout(storage, view.libraryName, value, true);
              })),
            ];
          } catch (error) {
            body = [text('Editor could not be read: ' + error.message),
              button('Clear editor draft', () => act(() => { storage.setItem(draftKey, 'null'); setView({ exerciseIndex: 0 }); })),
              button('Open grade preferences', () => setView({ workoutSection: 'Grades' })),
            ];
          }
        }
        content = card([
          heading('Workout'),
          text(`Active today (${localDate()}) · ${summary(active)}`),
          text(activeSource),
          chips(['Editor', 'Library', 'Grades', 'Calendar', 'Programs', 'Schedule'], section, workoutSection => setView({ workoutSection, ...(workoutSection === 'Library' ? { calendarDate: null } : {}) })),
          ...(section === 'Editor' ? [
            row([
              button('Climbing editor', () => setView({ planKind: 'Climbing', exerciseIndex: 0, confirmNewHangboard: false })),
              ...(storage.getItem('crux.hangboardDraft') ? [button('Resume Hangboard draft', () => setView({ planKind: 'Hangboard', exerciseIndex: 0, confirmNewHangboard: false }))] : []),
              button('New Hangboard plan', () => setView({ confirmNewHangboard: true })),
            ]),
            ...(view.confirmNewHangboard ? [
              text('Start a new Hangboard draft? This replaces only the Hangboard draft. Your climbing draft, saved workouts, default and calendar are kept.'),
              button('Confirm new Hangboard', () => act(() => {
                storage.setItem('crux.hangboardDraft', JSON.stringify(validatePlan({ exercises: [newHangExercise()], rounds: 1 })));
                setView({ planKind: 'Hangboard', exerciseIndex: 0, confirmNewHangboard: false, libraryName: '' });
              })),
              button('Cancel new Hangboard', () => setView({ confirmNewHangboard: false })),
            ] : []),
          ] : []),
          ...body,
          text('On the watch, open Workout and tap Load workout for today’s phone target, or load a named workout from its library. Schedule lists dated and program days. Open days use the saved default when available.'),
        ]);
      } else if (view.tab === 'Trends') {
        const mode = view.mode || 'all';
        const changeTrend = changes => {
          const latest = JSON.parse(storage.getItem(viewKey) || '{}');
          if (latest.tab !== 'Trends' || (latest.mode || 'all') !== mode || Boolean(latest.periods) !== Boolean(view.periods) || Boolean(latest.rollingTraining) !== Boolean(view.rollingTraining)) return;
          storage.setItem(viewKey, JSON.stringify({ ...latest, ...changes }));
        };
        const changeZones = changes => {
          try {
            const latest = JSON.parse(storage.getItem(viewKey) || '{}');
            if (latest.tab !== 'Trends' || (latest.mode || 'all') !== mode || (latest.period || 'all') !== (view.period || 'all') ||
                JSON.stringify(latest.dateRange || null) !== JSON.stringify(view.dateRange || null) || latest.periods || latest.rollingTraining ||
                Boolean(latest.hrZonesOpen) !== Boolean(view.hrZonesOpen) || latest.zoneSet !== view.zoneSet || latest.selected !== view.selected) return;
            storage.setItem(viewKey, JSON.stringify({ ...latest, ...changes }));
          } catch (_) {}
        };
        const trendControls = [
          heading('Trends'),
          text('Activities excluded from training keep their activity counts and skip training totals.'),
          chips(['all', 'Indoor', 'Boulder', 'Outdoor', 'Hangboard'], mode, mode => changeTrend({ mode, trendPage: 0, zoneSet: -1 })),
          ...(view.periods || view.rollingTraining ? [button('Back to activity trends', () => changeTrend({ periods: false, rollingTraining: false }))] : []),
          ...(!view.periods ? [button('Compare periods', () => changeTrend({ periods: true, rollingTraining: false }))] : []),
          ...(!view.rollingTraining ? [button('Show rolling training', () => changeTrend({ periods: false, rollingTraining: true }))] : []),
        ];
        if (view.periods) {
          const comparison = periodsView(storage, history, mode, () => {
            changeTrend({ periodsRedraw: !JSON.parse(storage.getItem(viewKey) || '{}').periodsRedraw });
          });
          content = card([...trendControls, ...(comparison ? [comparison] : [])]);
        } else if (view.rollingTraining) {
          const rolling = trainingView(history, mode, Date.now());
          content = card([
            ...trendControls,
            text('Rolling training · 7 and 42 days ending today, scoped to the selected mode. Calendar periods and custom date ranges do not apply. Separate from effort × time session load (sRPE).'),
            ...(rolling ? [rolling] : []),
          ]);
        } else {
          let range = null;
          let rangeError = '';
          try { range = validateRange(view.dateRange); } catch (error) { rangeError = error.message; }
          const now = Date.now();
          const stats = aggregate(history, view.period || 'all', mode, now, range);
          const hanging = hangTotals(stats.entries);
          const hangOnly = view.mode === 'Hangboard';
          const days = paginate(Object.keys(stats.trend).sort().reverse(), 'trendPage');
          const analysis = analyze(stats.entries);
          const systems = Object.keys(analysis.pyramids);
          const scale = systems.includes(view.analysisScale) ? view.analysisScale : systems[0];
          const pyramid = paginate(analysis.pyramids[scale] || [], 'pyramidPage');
          const progression = paginate(analysis.progression[scale] || [], 'progressPage');
          const progressionLadder = (scale === 'YDS' ? outdoorGrades : boulderGrades)[scale] || [];
          const pyramidCounts = {};
          (analysis.pyramids[scale] || []).forEach(item => { pyramidCounts[item.grade] = item.count; });
          const record = (label, value, unit) => text(value ? `${label}: ${unit === 'time' ? duration(value.value) : `${value.value} ${unit}`} · ${value.day || localDay(value.at)}` : `${label}: No data`);
          content = card([
            ...trendControls,
            chips(['week', 'month', 'year', 'all'], view.period || 'all', period => setView({ period, trendPage: 0, zoneSet: -1 })),
            TextInput({ label: 'From local date (YYYY-MM-DD, optional)', value: view.rangeFrom || '', onChange: rangeFrom => setView({ rangeFrom }) }),
            TextInput({ label: 'To local date (YYYY-MM-DD, optional)', value: view.rangeTo || '', onChange: rangeTo => setView({ rangeTo }) }),
            row([
              button('Apply date range', () => act(() => setView({ dateRange: validateRange({ from: (view.rangeFrom || '').trim(), to: (view.rangeTo || '').trim() }), trendPage: 0, pyramidPage: 0, progressPage: 0, zoneSet: -1 }))),
              button('Clear date range', () => setView({ dateRange: null, rangeFrom: '', rangeTo: '', trendPage: 0, pyramidPage: 0, progressPage: 0, zoneSet: -1 })),
            ]),
            text(rangeError ? `Invalid saved date range ignored: ${rangeError}. Clear or reapply it.` : range ? `Inclusive local range: ${range.from || 'earliest'} through ${range.to || 'latest'}, intersected with the selected calendar period.` : 'No custom date range. Blank bounds are unlimited.'),
            button(view.hrZonesOpen ? 'Hide HR zones' : 'Show HR zones', () => changeZones({ hrZonesOpen: !view.hrZonesOpen, zoneSet: -1 })),
            ...(view.hrZonesOpen ? [zoneDistributionView(zoneDistribution(history, view.period || 'all', mode, now, range), view.zoneSet,
              group => changeZones({ zoneSet: group }))] : []),
            text(hangOnly ? `${stats.entries.length} Hangboard sessions` : `${stats.entries.length} sessions · ${stats.sends} sends · ${sendRate(stats)} send rate`),
            ...(!hangOnly ? [text(volume(stats)), text(`${duration(stats.climbMs)} climbing · ${ascent(stats.ascentM, stats.ascentCount, stats.attempts)} ascent`)] : []),
            ...(hanging.sessions || hangOnly ? [text(hangLabel(hanging)), text('Counts and hanging time follow each saved plan’s fixed timeline, excluding pauses and including partial holds in hanging time.')] : []),
            text(`Session load: ${loadText(stats.sessionLoad)} · ${stats.ratedSessions} rated sessions`),
            text(loadExplanation),
            ...(!hangOnly ? [
            text('Send rate is sends per recorded attempt or pitch entry. Weeks begin Monday; dates use local time.'),
            text(`Onsights: ${analysis.attempts ? Math.round(analysis.onsights / analysis.attempts * 100) + '%' : '—'} · ${analysis.onsights} of ${analysis.attempts} recorded attempts/pitch entries`),
            text('Records and pyramids cover retained sessions within the selected period and mode. Each recorded entry counts once, including a linked-pitch entry.'),
            heading('Send-only grade pyramid'),
            chips(systems, scale, analysisScale => setView({ analysisScale, pyramidPage: 0, progressPage: 0 })),
            text(scale || 'No graded sends in this selection.'),
            text(analysis.mostSent[scale] ? `Most sent (${scale}): ${analysis.mostSent[scale].map(item => `${item.grade} · ${item.count}`).join(' / ')}` : 'No most-sent grade.'),
            ...bars(pyramidCounts, pyramid.items.map(item => item.grade)), pyramid.controls,
            heading('Redpoint personal bests'),
            text('Chronological improvements within this period, mode and scale. Bar position follows the recorded grade ladder.'),
            ...progression.items.map(item => {
              const rank = progressionLadder.indexOf(item.grade);
              return View({ style: { margin: '3px 0', padding: '5px 7px', borderRadius: '6px', backgroundColor: '#172330' } }, [
                text(`${localDay(item.at)} · ${scale} ${item.grade}`, '#dce5ef'),
                ...(rank < 0 ? [text('Grade position unavailable')] : [View({ style: { height: '6px', borderRadius: '3px', backgroundColor: '#304253' } }, [
                  View({ style: { height: '6px', borderRadius: '3px', width: `${100 * (rank + 1) / progressionLadder.length}%`, backgroundColor: '#c7f06b' } }, []),
                ])]),
              ]);
            }),
            ...(!progression.items.length ? [text('No Redpoints in this scale.')] : []), progression.controls,
            heading('Personal records · selected scope'),
            record('Most sends in a local day', analysis.maxDailySends, 'sends'),
            record('Longest climb', analysis.longestClimb, 'time'),
            record('Greatest single-entry ascent', analysis.greatestAscent, 'm'),
            text(analysis.hardestFlash[scale] ? `Hardest Flash: ${scale} ${analysis.hardestFlash[scale].grade} · ${localDay(analysis.hardestFlash[scale].at)}` : 'No Flash in this scale.'),
            text(analysis.hardestOnsight[scale] ? `Hardest Onsight: ${scale} ${analysis.hardestOnsight[scale].grade} · ${localDay(analysis.hardestOnsight[scale].at)}` : 'No Onsight in this scale.'),
            heading('Hardest sent'),
            ...(Object.keys(stats.hardest).length ? Object.keys(stats.hardest).map(system => text(`${system} ${stats.hardest[system]}`)) : [text('No sends in this period.')]),
            heading('Grades · all attempts'), ...bars(stats.grades),
            heading('Styles'), ...bars(stats.styles),
            ] : []),
            heading('Daily activity'),
            ...days.items.map(day => {
              const daily = stats.trend[day];
              const dailyHang = hangTotals(stats.entries.filter(({ session }) => localDay(session.startedAt) === day));
              return View({ style: { marginBottom: '12px' } }, [text(day),
                ...(!hangOnly ? [text(`${volume(daily)} · ${daily.sends} sends · ${sendRate(daily)}`), text(`${duration(daily.climbMs)} climbing · ${ascent(daily.ascentM, daily.ascentCount, daily.attempts)} ascent`)] : []),
                ...(dailyHang.sessions ? [text(hangLabel(dailyHang))] : []),
              ]);
            }),
            days.controls,
          ]);
        }
      } else {
        const selected = history.find(entry => entry.session.startedAt === view.selected);
        if (selected) {
          const session = selected.session;
          const detail = detailTools, detailRevision = (detail.revision || 0) + 1;
          detail.revision = detailRevision;
          const currentDetail = () => {
            if (detailTools !== detail || detail.revision !== detailRevision) return false;
            try {
              const latest = JSON.parse(storage.getItem(viewKey) || '{}');
              return !!latest && (!latest.tab || latest.tab === 'Logbook') && latest.selected === session.startedAt;
            } catch (_) { return false; }
          };
          const changeDetail = changes => {
            if (!currentDetail()) return;
            if ('phase' in changes && changes.phase !== detail.phase) detail.effortPosition = null;
            Object.assign(detail, changes);
            detail.revision++;
            refreshLogbook(session.startedAt)();
          };
          const effortVersion = entry => JSON.stringify([entry.session.finishedAt, !!entry.session.imported, entry.effort, entry.effortSource, entry.watchEffort]);
          const ratingVersion = effortVersion(selected);
          let fieldVersion = ratingVersion;
          const changeEffort = (value, watch = false, typing = false) => {
            if (!currentDetail()) return;
            act(() => {
              const latest = readHistory(storage).find(entry => entry.session.startedAt === session.startedAt);
              if (!latest || effortVersion(latest) !== (typing ? fieldVersion : ratingVersion)) throw Error('Effort changed. Review the current rating.');
              if (watch) useWatchEffort(storage, session.startedAt);
              else setEffort(storage, session.startedAt, value);
              if (typing) {
                const cleared = value == null || (typeof value === 'string' && value.trim() === '');
                fieldVersion = effortVersion({ session: latest.session, watchEffort: latest.watchEffort,
                  effort: cleared ? undefined : Number(value), effortSource: cleared ? (latest.session.imported ? undefined : 'cleared') : 'phone' });
              } else detail.revision++;
              refreshLogbook(session.startedAt)();
            });
          };
          const imported = session.imported;
          const hangboard = session.mode === 'Hangboard';
          const hang = hangboard ? hangProgress(session, session.finishedAt ?? Date.now()) : null;
          const holds = paginate(hang ? hangIntervals(session.plan).filter(interval => interval.startMs < hang.elapsedMs) : [], 'holdPage');
          const totals = getTotals(session, session.finishedAt);
          const travelDistance = travelDistanceSummary(session);
          const performance = sessionPerformance(session, history);
          const cropControls = cropView(storage, selected, refreshLogbook(session.startedAt));
          const tools = [
            activityDetails(storage, selected, refreshLogbook(session.startedAt), () => setView({ selected: null, editAttemptKey: null, editRoute: null })),
            compareView(storage, selected, history, refreshLogbook(session.startedAt)),
            lapsView(storage, selected, refreshLogbook(session.startedAt)),
            inspectorView(storage, selected, refreshLogbook(session.startedAt)),
          ].filter(value => value !== null && value !== undefined);
          const stats = aggregate([selected], 'all', 'all', session.finishedAt);
          const attempts = paginate(session.attempts, 'attemptPage');
          const pageKeys = attemptKeys(session).slice(attempts.offset, attempts.offset + attempts.items.length);
          const reviewKey = (attempt, index) => JSON.stringify([session.startedAt, index, attempt.startedAt, attempt.finishedAt]);
          const reviewKeys = attempts.items.map((a, index) => reviewKey(a, attempts.offset + index));
          const ranges = session.mode === 'Outdoor' ? pitchRanges(session.attempts) : [];
          const difficulty = session.mode === 'Outdoor' ? difficultyRows(session) : [];
          const excluded = paginate(selected.excluded || [], 'excludedPage');
          const editedIndex = view.editAttemptKey == null ? -1 : pageKeys.indexOf(view.editAttemptKey);
          if (editedIndex < 0 || session.mode !== 'Outdoor') pitchGradesView(storage, null);
          const reviewIndex = view.reviewAttemptKey == null ? -1 : reviewKeys.indexOf(view.reviewAttemptKey);
          const profileIndex = reviewIndex >= 0 ? attempts.offset + reviewIndex : editedIndex >= 0 ? attempts.offset + editedIndex : attempts.offset;
          const profile = session.mode === 'Outdoor' && session.attempts.length ? pitchProfile(session, difficulty, profileIndex, pitchLabels(session.attempts[profileIndex])) : null;
          const phases = session.mode === 'Outdoor' && !imported ? trackPhases(session) : [];
          if (!phases.includes(detail.phase)) {
            if (detail.phase != null) detail.effortPosition = null;
            detail.phase = null;
          }
          const retained = effortProfile(session);
          const effort = detail.phase ? effortProfile(session, detail.phase) : retained;
          if (!effort) { detail.effortOpen = false; detail.effortPosition = null; }
          else {
            const initial = effort.peak >= 0 ? effort.peak : effort.high;
            detail.effortPosition = Math.max(0, Math.min(effort.samples.length - 1, Number.isInteger(detail.effortPosition) ? detail.effortPosition : initial));
          }
          const inspected = detail.effortOpen && effort ? effort.samples[detail.effortPosition] : null;
          const terrain = inspected ? trackView(session, detail.phase, inspected.index) : trackView(session, detail.phase);
          const reviewClimb = index => {
            if (!currentDetail() || !Number.isInteger(index) || index < 0 || !session.attempts[index]) return;
            detail.revision++;
            setView({ attemptPage: Math.floor(index / 5), reviewAttemptKey: reviewKey(session.attempts[index], index), editAttemptKey: null, editRoute: null });
          };
          const effortPanel = inspected ? effortView(session, effort, detail.effortPosition,
            offset => { if (Number.isInteger(offset)) changeDetail({ effortPosition: offset }); },
            index => { if (detail.effortOpen) reviewClimb(index); }, selected.routes) : null;
          const ladderFor = a => (a.discipline === 'boulder' ? boulderGrades[a.system] :
            session.mode === 'Outdoor' && a.discipline === 'rock' ? outdoorGrades[a.system] : grades[a.system]) || [];
          const breakdown = !hangboard && detail.breakdown ? gradeBreakdown(session.attempts) : [];
          const breakdownPage = Math.max(0, Math.min(detail.breakdownPage || 0, Math.ceil(breakdown.length / 5) - 1));
          const longest = Math.max(1, ...session.attempts.map(a => a.duration || 0));
          const routePage = paginate(Object.keys(selected.routes).concat(session.attempts.map(a => String(a.routeIndex))).filter((key, index, keys) => keys.indexOf(key) === index), 'routePage');
          const waypointVisits = paginate((Array.isArray(session.waypointVisits) ? session.waypointVisits : []).filter(visit => visit && typeof visit.course === 'string' && typeof visit.name === 'string' && Number.isSafeInteger(visit.at) && visit.at >= 0 && Number.isFinite(visit.durationMs) && visit.durationMs >= 0), 'waypointVisitPage');
          const backCalendar = calendarReturn;
          const sessionMemo = memoSection(session.startedAt, detail);
          content = card([
            button(view.savedPins ? 'Back to saved pins' : 'Back to logbook', () => setView({ selected: null, editAttemptKey: null, editRoute: null })),
            ...(calendarReturn ? [button('Back to calendar', () => {
              const back = backCalendar, latest = JSON.parse(storage.getItem(viewKey) || '{}');
              if (!back || calendarReturn !== back || back.storage !== storage || back.startedAt !== session.startedAt || (latest.tab && latest.tab !== 'Logbook') || latest.selected !== back.startedAt) return;
              setView({ tab: 'Workout', workoutSection: 'Calendar', calendarDate: back.date, selected: null, savedPins: false, editAttemptKey: null, editRoute: null });
            })] : []),
            ...(selected.title ? [heading(selected.title)] : []),
            heading(session.mode === 'Outdoor' && session.mountain === true ? 'Mountain' : human(session.mode)), text(new Date(session.startedAt).toLocaleString()),
            ...(session.mode === 'Outdoor' && session.mountain === true ? motionSummary(session.motion) : []),
            ...(hangboard ? [
              text(hang ? `${hang.done}/${hang.goal} completed timed holds · ${duration(hang.hangMs)} hanging` : 'Hangboard timing unavailable for this plan.'),
              text(`Session ${duration(totals.totalDuration)} · ${hang ? duration(Math.max(0, totals.totalDuration - hang.hangMs)) : 'Unavailable'} ready/rest`),
            ] : [heading(session.mode === 'Outdoor' ? `${totals.routes} routes · ${totals.pitches} pitches · ${totals.sends} sends` : `${session.attempts.length} attempts · ${totals.sends} sends`),
            text(`Hardest sent: ${Object.keys(totals.hardest).map(system => `${system} ${totals.hardest[system]}`).join(' / ') || 'No graded sends'}`),
            text(imported ? `Active ${duration(totals.totalDuration)} · climbing ${duration(totals.climb)} · unclassified ${duration(Math.max(0, totals.totalDuration - totals.climb))}` : `Total ${duration(totals.totalDuration)} · climbing ${duration(totals.climb)} · rest ${duration(totals.rest)}`),
            ...(imported ? [text(`Mapped climb ascent ${ascent(totals.ascentM, totals.ascentCount, session.attempts.length)}`)] : [
              ...(totals.approach || totals.prep || totals.descent ? [text(`Approach ${duration(totals.approach)} · preparation ${duration(totals.prep)} · descent ${duration(totals.descent)}`)] : []),
              text(`Ascent ${ascent(totals.ascentM, totals.ascentCount, session.attempts.length)} · ${totals.falls} falls · longest fall ${measure(totals.maxFallM, 'm')}`),
            ]),
            ]),
            ...(attempts.items.length ? [
              heading('Climb sequence'),
              text('Select a climb to review. Bars show grade within each scale.'),
              ...attempts.items.map((a, i) => {
                const ladder = ladderFor(a);
                const rank = Array.isArray(ladder) ? ladder.indexOf(a.grade) : -1;
                const grade = a.grade ? [a.system === 'V' ? '' : a.system, a.grade].filter(Boolean).join(' ') : 'Ungraded';
                const number = attempts.offset + i + 1;
                return View({ style: { margin: '8px 0' } }, [
                  button(`#${number} · ${grade} · ${a.style || 'Unknown'}`, () => reviewClimb(number - 1)),
                  ...(rank < 0 ? [] : [View({ style: { backgroundColor: '#304253', height: '7px', borderRadius: '4px' } }, [
                    View({ style: { backgroundColor: a.send ? '#b9f36b' : '#ffa46b', height: '7px', borderRadius: '4px',
                      width: `${100 * (rank + 1) / ladder.length}%` } }, []),
                  ])]),
                ]);
              }),
              row([...(attempts.offset ? [button('Earlier climbs', () => { if (currentDetail()) setView({ attemptPage: attempts.offset / 5 - 1 }); })] : []),
                ...(attempts.offset + 5 < session.attempts.length ? [button('Later climbs', () => { if (currentDetail()) setView({ attemptPage: attempts.offset / 5 + 1 }); })] : [])]),
            ] : []),
            ...tools,
            ...(imported ? [
              text(`Imported ${imported.format} activity`),
              text(`${session.trace.filter(point => point.slice(1).some(value => value !== null)).length} retained of ${imported.sourceSamples} source observations`),
              text(`Overall distance ${measure(imported.distanceM, 'm')} · overall gain ${measure(imported.gainM, 'm')}`),
              text(session.attempts.length ? 'Included climbs were explicitly mapped during import. Other active time is unclassified.' : 'No included mapped climbs. Other active time is unclassified.'),
            ] : []),
            text(`HR average ${measure(totals.heartRateAvg, 'bpm')} · max ${measure(totals.heartRateMax, 'bpm')}`),
            recordedMetrics(session),
            ...(performance ? [performance] : []),
            ...(session.mode === 'Outdoor' && !imported ? [heading('Session sections'),
            text('Gain/loss and distance cover measured samples only. Unavailable means no recorded readings.'),
            ...phaseSections(session).map(section => View({ style: { marginBottom: '10px' } }, [
              text(`${human(section.name)} · ${duration(section.duration)}`),
              text(`Gain ${measure(section.gainM, 'm')} · loss ${measure(section.lossM, 'm')} · distance ${measure(section.distanceM, 'm')}`),
              text(`HR average ${measure(section.avgHR, 'bpm')} · max ${measure(section.maxHR, 'bpm')}`),
            ]))] : []),
            heartGraph(session, retained),
            ...(effort ? [button(detail.effortOpen ? 'Close effort' : 'Inspect effort', () => changeDetail({ effortOpen: !detail.effortOpen, effortPosition: null }))] : []),
            ...(effortPanel ? [effortPanel] : []),
            ...(travelDistance ? [
              heading('3D travel'),
              text(`Travel ${measure(travelDistance.distanceM, 'm')} · horizontal reference ${measure(travelDistance.horizontalM, 'm')}`),
              text(`Height-paired legs ${travelDistance.paired === null || !travelDistance.legs ? 'Unavailable' : travelDistance.paired + ' of ' + travelDistance.legs + ' accepted legs'}`),
              text('Approach and Descent only. Legs without reliable paired heights keep horizontal distance. Rest, preparation and climbing remain horizontal.'),
            ] : []),
            ...(phases.length ? [
              heading('Recorded track phase'),
              text('Choose recorded phase samples or the overall track. Missing phase labels are excluded from phase views.'),
              row([button(`${detail.phase === null ? '✓ ' : ''}Track · Overall`, () => changeDetail({ phase: null })),
                ...phases.map(phase => button(`${detail.phase === phase ? '✓ ' : ''}Track · ${phase === 'prep' ? 'Preparation' : phase[0].toUpperCase() + phase.slice(1)}`, () => changeDetail({ phase })))]),
            ] : []),
            ...(terrain ? [terrain] : []),
            ...(cropControls ? [cropControls] : []),
            ...(['Outdoor', 'Boulder'].includes(session.mode) ? [courseView(storage, { history, session }, () => refreshJournal({}))] : []),
            ...(waypointVisits.items.length ? [heading('Waypoint visits'), ...waypointVisits.items.map(visit => text(`${visit.course} · ${visit.name} · ${new Date(visit.at).toLocaleString()} · ${duration(visit.durationMs)} active time`)), waypointVisits.controls] : []),
            button('Export FIT', () => setView({ exportSession: view.exportSession === session.startedAt ? null : session.startedAt })),
            ...(view.exportSession === session.startedAt ? [
              text('Copy this session JSON into the offline Crux FIT HTML tool to create FIT. No upload. This includes heart-rate and location data when recorded.'),
              TextInput({ label: 'Session JSON', multiline: true, value: JSON.stringify(session), onChange: () => {} }),
            ] : []),
            TextInput({ label: 'Effort (0–10)', value: selected.effort === undefined ? '' : String(selected.effort), onChange: value => changeEffort(value, false, true) }),
            text(selected.effortSource === 'watch' ? 'Effort source · Watch' : selected.effortSource === 'cleared' ? 'Effort cleared on phone' : selected.effort !== undefined ? 'Effort source · Phone' : 'Effort not rated'),
            ...(!imported && ['phone', 'cleared'].includes(selected.effortSource) ? [
              text(Number.isInteger(selected.watchEffort) ? `Watch effort · ${selected.watchEffort}/10` : 'Watch effort unavailable'),
              button('Use watch effort', () => changeEffort(null, true)),
            ] : []),
            TextInput({ label: 'Session notes (phone only)', multiline: true, value: selected.notes || '', onChange: value => act(() => { setSessionNotes(storage, session.startedAt, value); setView({}); }) }),
            journalView(storage, selected, () => refreshJournal({ editAttemptKey: null, editRoute: null }), view.editAttemptKey != null || view.editRoute != null),
            ...(sessionMemo ? [sessionMemo] : []),
            text('Your perceived exertion for the whole session: 0 = no effort, 10 = maximal. Optional; leave blank to clear.'),
            button('Clear effort', () => changeEffort(null)),
            text(`Session load: ${loadText(sessionLoad(selected))}`), text(loadExplanation),
            ...(hangboard ? [
              heading('Timed holds'),
              text('Fixed plan timeline in active session time. Pauses are excluded. HR above shows recorded samples, including gaps. Holds are timed, with no climb detection.'),
              ...holds.items.map(interval => {
                const elapsed = Math.max(0, Math.min(hang.elapsedMs, interval.endMs) - interval.startMs);
                return View({ style: { marginBottom: '12px' } }, [
                  text(`${interval.target.name} · round ${interval.round} · exercise ${interval.step} · rep ${interval.rep}`),
                  text(`${duration(interval.startMs)}–${duration(interval.endMs)} · ${duration(elapsed)} of ${duration(interval.endMs - interval.startMs)} hanging`),
                  View({ style: { height: '8px', backgroundColor: '#304253' } }, [View({ style: { height: '8px', width: `${elapsed / (interval.endMs - interval.startMs) * 100}%`, backgroundColor: '#b9f36b' } }, [])]),
                ]);
              }),
              ...(!holds.items.length ? [text('No timed holds started.')] : []), holds.controls,
            ] : [
            heading('Grades · all attempts'), ...bars(stats.grades),
            heading('Styles'), ...bars(stats.styles),
            button(detail.breakdown ? 'Hide grade and style counts' : 'Show grade and style counts', () => changeDetail({ breakdown: !detail.breakdown, breakdownPage: 0 })),
            ...(detail.breakdown ? [
              text('Effective recorded entries by grade and style. A grouped pitch effort counts once.'),
              ...breakdown.slice(breakdownPage * 5, breakdownPage * 5 + 5).map(item => View({ style: { marginBottom: '10px' } }, [
                text(`${item.system === 'V' ? '' : item.system + ' '}${item.grade} · ${item.attempts} ${item.attempts === 1 ? 'entry' : 'entries'} · ${item.sends} ${item.sends === 1 ? 'send' : 'sends'}`),
                text(styles.map(style => `${style} ${item.styles[style] || 0}`).join(' · ')),
              ])),
              ...(!breakdown.length ? [text('No included climbing entries.')] : []),
              text(`Grades page ${breakdownPage + 1} of ${Math.max(1, Math.ceil(breakdown.length / 5))}`),
              row([...(breakdownPage ? [button('Previous grades', () => changeDetail({ breakdownPage: breakdownPage - 1 }))] : []),
                ...((breakdownPage + 1) * 5 < breakdown.length ? [button('Next grades', () => changeDetail({ breakdownPage: breakdownPage + 1 }))] : [])]),
            ] : []),
            text('Pitch edits here are phone-only. They update this logbook, trends, route suggestions and exported JSON. Watch originals are preserved. Reset to watch version removes an entry’s phone edits.'),
            text('Not a climb hides an entry from phone totals and exported attempts. The raw trace, watch data and route notes are kept. Restore it below to retain its prior phone edits.'),
            ...(['Outdoor', 'Boulder'].includes(session.mode) ? [
              ...(coordinates(session.gps?.start) ? [text(`Trailhead: ${coordinates(session.gps.start)}`)] : []),
              ...(Array.isArray(session.gps?.pins) ? session.gps.pins : []).slice(0, 12).flatMap((point, index) => {
                if (!coordinates(point)) return [];
                let details;
                try { details = validatePinDetails({ kind: point.kind, name: point.name, note: point.note ?? '' }); } catch (_) {}
                return [text(`Pin ${index + 1}: ${coordinates(point)}${details ? ` · ${details.name} · ${details.kind}` : ''}`), ...(details?.note ? [text(details.note)] : [])];
              }),
              ...(session.mode === 'Outdoor' ? [text('Naming a route with GPS makes it available for nearby matching on the watch.')] : []),
            ] : []),
            ...(profile ? [text('Difficulty and measured altitude share elapsed time. Highlight follows the reviewed climb, edited pitch or first pitch on this page.'), profile] : []),
            heading(session.mode === 'Outdoor' ? 'Pitch entries · in order' : 'Attempts · in order'),
            text('Bar length shows climbing duration relative to the longest entry.'),
            ...(!session.attempts.length ? [text(imported ? 'No climbs mapped during import.' : 'No included climbs. Restore an excluded climb below if needed.')] : []),
            ...attempts.items.map((a, index) => View({ style: { borderTop: '1px solid #334455', paddingTop: '10px', marginTop: '10px' } }, [
              text(`${attempts.offset + index + 1}. ${selected.routes[a.routeIndex]?.name ?? a.routeName ?? `Route ${a.routeIndex}`}${session.mode === 'Outdoor' ? ` · ${ranges[attempts.offset + index].label}` : ''}`),
              text(`${human(a.discipline)} · ${a.system || ''} ${a.grade || 'Ungraded'} · ${a.style}`),
              ...(session.mode === 'Outdoor' ? [
                text(`Entry gain ${measure(a.ascentM, 'm')} · loss ${measure(a.lossM, 'm')}`),
                ...difficulty[attempts.offset + index].segments.slice(0, 3).map(segment => text(`${duration(segment.start)}–${duration(segment.end)} · sampled gain ${measure(segment.gainM, 'm')} / loss ${measure(segment.lossM, 'm')}`)),
                ...(difficulty[attempts.offset + index].segments.length > 3 ? [text('First three unpaused intervals labelled.')] : []),
              ] : []),
              View({ style: { backgroundColor: '#304253', height: '8px', borderRadius: '4px' } }, [View({ style: { backgroundColor: '#b9f36b', height: '8px', borderRadius: '4px', width: `${Math.max(0, a.duration || 0) / longest * 100}%` } }, [])]),
              ...(session.mode === 'Outdoor' ? [
                text(`${a.pitchCount || 1} ${(a.pitchCount || 1) === 1 ? 'pitch' : 'pitches'}`),
                ...(() => {
                  const pitches = pitchLabels(a);
                  if (!pitches) return [];
                  const start = ranges[attempts.offset + index].start;
                  const labels = pitches.map((grade, i) => `P${start + i} ${a.system} ${grade}`);
                  const lines = [];
                  for (let i = 0; i < labels.length; i += 4) lines.push(text(labels.slice(i, i + 4).join(' · ')));
                  return [text(`${Array.isArray(selected.edits[pageKeys[index]]?.pitchGrades) ? 'Edited pitch grades.' : 'Watch pitch grades.'} This grouped effort has one overall recorded result.`), ...lines];
                })(),
              ] : []),
              ...(['Outdoor', 'Boulder'].includes(session.mode) && coordinates(a.point) ? [text(`Route start: ${coordinates(a.point)}`)] : []),
              text(imported ? `${duration(a.duration)} · ascent ${measure(a.ascentM, 'm')}${Number.isInteger(a.falls) ? ` · ${a.falls} falls` : ''}${Number.isFinite(a.maxFallM) ? ` · longest fall ${measure(a.maxFallM, 'm')}` : ''}` : `${duration(a.duration)} · ascent ${measure(a.ascentM, 'm')} · ${a.falls || 0} falls · longest fall ${measure(a.maxFallM, 'm')}`),
              text(`HR average ${measure(a.avgHeartRate, 'bpm')} · max ${measure(a.maxHeartRate, 'bpm')}`),
              ...(() => {
                const absoluteIndex = attempts.offset + index;
                const reviewKey = reviewKeys[index];
                const open = view.reviewAttemptKey === reviewKey;
                const review = open ? attemptView(session, absoluteIndex) : null;
                return [button(open ? 'Close review' : 'Review climb', () => setView({ reviewAttemptKey: open ? null : reviewKey, editAttemptKey: null, editRoute: null })), ...(review ? [review] : [])];
              })(),
              ...(() => {
                const key = pageKeys[index];
                if (!key) return [text('Phone editing unavailable for ambiguous or missing attempt timestamps.')];
                if (view.editAttemptKey !== key) return [button('Edit', () => setView({ editAttemptKey: key, editRoute: null }))];
                const ladder = ladderFor(a);
                const rank = ladder.indexOf(a.grade);
                const pitchOverride = session.mode === 'Outdoor' && Array.isArray(selected.edits[key]?.pitchGrades);
                const pitchEditor = session.mode === 'Outdoor' ? pitchGradesView(storage, selected, attempts.offset + index, refreshLogbook(session.startedAt)) : null;
                const edit = changes => act(() => { editAttempt(storage, session.startedAt, key, changes); setView({}); });
                return [
                  button('Done', () => setView({ editAttemptKey: null })),
                  ...(pitchOverride ? [text('Pitch grades set the group grade and count. Clear pitch grades to edit them.')] : [row([
                    ...(rank > 0 ? [button('Grade −', () => edit({ grade: ladder[rank - 1] }))] : []),
                    ...(rank < ladder.length - 1 ? [button('Grade +', () => edit({ grade: ladder[rank + 1] }))] : []),
                  ])]),
                  ...(pitchEditor ? [pitchEditor] : []),
                  chips(styles, a.style, style => edit({ style })),
                  TextInput({ label: 'Ascent (m, blank if unknown)', value: Number.isFinite(a.ascentM) ? String(a.ascentM) : '', onChange: value => {
                    act(() => {
                      const raw = value.trim();
                      if (raw !== '' && (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || !Number.isFinite(Number(raw)))) throw new Error('Ascent needs a nonnegative decimal in metres, or blank for unknown.');
                      editAttempt(storage, session.startedAt, key, { ascentM: raw === '' ? null : Number(raw) });
                      setView({});
                    });
                  } }),
                  ...(['lead', 'rock'].includes(a.discipline) ? [
                    TextInput({ label: 'Lead falls', value: imported && !Number.isInteger(a.falls) ? '' : String(a.falls || 0), onChange: value => { if (imported && !value.trim()) return; edit({ falls: Number(value) }); } }),
                    TextInput({ label: 'Longest fall (m, blank if unknown)', value: Number.isFinite(a.maxFallM) ? String(a.maxFallM) : '', onChange: value => edit({ maxFallM: value.trim() === '' ? null : Number(value) }) }),
                  ] : []),
                  ...(session.mode === 'Outdoor' && !pitchOverride ? [TextInput({ label: 'Linked outdoor pitches', value: String(a.pitchCount || 1), onChange: value => edit({ pitchCount: Number(value) }) })] : []),
                  text(selected.edits[key] ? 'Phone overrides active.' : 'Watch version.'),
                  button('Reset to watch version', () => act(() => { resetAttempt(storage, session.startedAt, key); setView({}); })),
                  ...(view.confirmExcludeKey === key ? [
                    text('Exclude this entry from phone totals and exported attempts? Raw trace, watch data and route notes stay unchanged.'),
                    button('Confirm not a climb', () => act(() => {
                      editAttempt(storage, session.startedAt, key, { excluded: true });
                      setView({ editAttemptKey: null });
                    })),
                    button('Cancel not a climb', () => setView({ confirmExcludeKey: null })),
                  ] : [button('Not a climb', () => setView({ confirmExcludeKey: key }))]),
                ];
              })(),
            ])),
            attempts.controls,
            ...((selected.excluded || []).length ? [
              heading(`Excluded climbs · ${selected.excluded.length}`),
              ...excluded.items.map(({ key, attempt }) => View({ style: { marginBottom: '12px' } }, [
                text(`${new Date(attempt.startedAt).toLocaleString()} · ${attempt.system || ''} ${attempt.grade || 'Ungraded'} · ${attempt.style}`),
                text(`${duration(attempt.duration)} · ascent ${measure(attempt.ascentM, 'm')}`),
                button('Restore climb', () => act(() => { editAttempt(storage, session.startedAt, key, { excluded: false }); setView({ editAttemptKey: null }); })),
              ])),
              excluded.controls,
            ] : []),
            heading('Route names and notes'),
            ...routePage.items.map(key => {
              const routeIndex = Number(key);
              const attempt = session.attempts.find(a => a.routeIndex === routeIndex);
              const hardest = routeHardest(session, routeIndex);
              return View({ style: { marginBottom: '12px' } }, [
                text(`Route ${key}`),
                ...(session.mode === 'Outdoor' ? [text(`Hardest recorded: ${Object.keys(hardest).map(system => `${system} ${hardest[system]}`).join(' · ') || 'Ungraded'}`)] : []),
                ...(view.editRoute === key ? [
                  button('Done', () => setView({ editRoute: null })),
                  TextInput({ label: 'Route name', value: selected.routes[key]?.name ?? attempt?.routeName ?? '', onChange: value => act(() => nameRoute(storage, session.startedAt, routeIndex, { name: value })) }),
                  TextInput({ label: 'Route notes', value: selected.routes[key]?.notes || '', onChange: value => act(() => nameRoute(storage, session.startedAt, routeIndex, { notes: value })) }),
                ] : [button('Edit name / notes', () => setView({ editRoute: key, editAttemptKey: null }))]),
              ]);
            }),
            routePage.controls,
            ]),
          ]);
        } else if (view.savedPins) {
          content = card([
            button('Back to logbook', () => setView({ selected: null, savedPins: false })),
            savedPinsView(storage, history, startedAt => setView({ selected: startedAt, editAttemptKey: null, editRoute: null, attemptPage: 0, excludedPage: 0, routePage: 0 }), () => refreshJournal({})),
          ]);
        } else {
          const paused = inProgressView(storage, refreshLogbook(null));
          content = card([
            heading('Logbook'),
            importView(storage, refreshLogbook(null)),
            ...(paused ? [paused] : []),
            button('Saved pins', () => setView({ savedPins: true, selected: null })),
            memoSection(),
            logbookView(storage, history, refreshLogbook(view.selected ?? null), startedAt => setView({ selected: startedAt, attemptPage: 0, holdPage: 0, excludedPage: 0, routePage: 0, editAttemptKey: null, editRoute: null })),
          ]);
        }
      }
      return Section({ style: { backgroundColor: '#0b1420', padding: '16px' } }, [
        heading('CRUX'),
        chips(tabs, view.tab || 'Logbook', tab => setView({ tab, selected: null })),
        ...(!['Areas', 'Watch'].includes(view.tab) && storage.getItem(messageKey) ? [text(storage.getItem(messageKey))] : []),
        content,
      ]);
    } catch (error) {
      return Section({}, [text(`Cannot read phone data: ${error.message}. Your saved data has not been replaced.`)]);
    }
  },
});
