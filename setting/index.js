import { dofekView } from './dofek.js';
import { fitUploadView } from './fit-upload.js';
import { connectionsView } from './connections.js';
import { recordedMetrics } from './zones.js';
import { pitchLabels, pitchRanges } from '../common/pitch-grades.js';
import { pitchGradesView } from './pitch-grades.js';
import { grades, boulderGrades, outdoorGrades } from '../common/grades.js';
import { heartBuckets, phaseSections, difficultyRows, travelDistanceSummary } from '../common/analytics.js';
import { attemptKeys, editAttempt, resetAttempt } from '../common/companion.js';
import { styles } from '../common/session.js';
import { trackPhases, effortProfile } from './track.js';
import { effortView } from './effort.js';
import { gradeBreakdown } from '../common/breakdown.js';
import { attemptView } from './attempt.js';
import { activityView } from './activity.js';
import { liveView } from './live.js';
import { journalView } from './journal.js';
import { sessionPerformance } from './performance.js';
import { cropView } from './crop-view.js';
import { inProgressView } from './in-progress.js';
import { logbookView, activityDetails } from './logbook.js';
import { compareView } from './compare.js';
import { lapsView, motionSummary } from './laps.js';
import { inspectorView } from './inspector.js';
import { pitchProfile } from './pitch-profile.js';
import { hangProgress, hangIntervals } from '../common/hangboard.js';
import { validateArea } from '../common/areas.js';
import { nearbyQueryKey, nearbyResultKey, readArea, cancelDownload, requestArea, resultsKey, statusKey, inputKey, areaKey, sectorsKey, readSectors, saveSectors, removeSector, readDestination, saveDestination, setDestinationAutoRefresh, regionDownloadedAtKey, readRouteLinks, readAreaDetails, verifiedRouteLink } from './areas.js';
import { catalogueAccessView, resetCatalogueAccessDraft } from './catalogue-access.js';
import { readHistory, nameRoute, setEffort, useWatchEffort, sessionLoad, routeHardest, aggregate, getTotals } from '../common/companion.js';

const viewKey = 'crux.view';
const messageKey = 'crux.message';
let detailTools = null;
let destinationConfirmation = null;
let pendingDeletion = null;
let pendingSectorSave = null;
function resetDetailTools(storage) {
  compareView(storage, null, []);
  lapsView(storage, null);
  inspectorView(storage, null);
  activityDetails(storage, null);
  detailTools = null;
}
const names = { all: 'All', week: 'This week', month: 'This month', year: 'This year', lead: 'Lead', 'top-rope': 'Top rope', boulder: 'Bouldering', Climbing: 'Climbing', Indoor: 'Climbing', Boulder: 'Bouldering', Outdoor: 'Climbing', Hangboard: 'Hangboard', Watch: 'Settings' };
const human = value => names[value] || value;
const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6' } }, [String(value)]);
const heading = value => Text({ style: { color: '#f6f8fb', fontSize: '20px', fontWeight: 'bold', marginBottom: '12px' } }, [value]);
const card = children => View({ style: { backgroundColor: '#19212a', borderRadius: '16px', padding: '14px', marginBottom: '14px' } }, children);
const row = children => View({ style: { display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' } }, children);
const duration = ms => {
  const seconds = Math.max(0, Math.round((ms || 0) / 1000));
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};
const measure = (value, unit) => Number.isFinite(value) ? `${Math.round(value)} ${unit}` : 'Unavailable';
const ascent = (value, count = 0, attempts = 0) => attempts > 0 && count === 0 ? 'Unavailable' : measure(value, 'm') + (count < attempts ? ' (partial)' : '');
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

let areasOpen = false;
let nearbyNonce = 0;
function startNearby(storage, radiusM = 1000, center, reuse) {
  const nonce = nearbyNonce = Math.max(Date.now(), nearbyNonce + 1);
  storage.setItem(nearbyResultKey, '');
  storage.setItem(nearbyQueryKey, JSON.stringify({ nonce, radiusM, center, reuse }));
}

function nearbyView(storage, view, setView, button, action) {
  const query = JSON.parse(storage.getItem(nearbyQueryKey) || 'null');
  const result = JSON.parse(storage.getItem(nearbyResultKey) || 'null');
  const radius = query?.radiusM || 1000;
  const controls = [];
  if (!query) return controls;
  const current = () => JSON.parse(storage.getItem(viewKey) || '{}').tab === 'Areas' &&
    JSON.parse(storage.getItem(nearbyQueryKey) || 'null')?.nonce === query.nonce;
  controls.push(row([[250, '250 m'], [1000, '1 km'], [5000, '5 km']].map(([metres, label]) =>
    button((metres === radius ? '✓ ' : '') + label, () => {
      if (current() && metres !== radius) startNearby(storage, metres, query.center, query.nonce);
    }))));
  if (result?.nonce !== query.nonce) return [...controls, text(query.center ? 'Finding nearby areas…' : 'Waiting for watch GPS…')];
  if (!result.areas?.length) return [...controls, text(result.message || 'No nearby crags. Increase the radius or search by name.')];
  const areas = result.areas;
  const choose = index => {
    if (current()) setView({ nearbySelected: index, nearbySnapshot: query.nonce });
  };
  const download = index => action(() => {
    if (current()) requestArea(storage, areas[index].name, undefined, undefined, { nonce: query.nonce, index });
  });
  const label = (area, i) => (i + 1) + '. ' + area.name + ' · ' + area.metres + ' m';
  controls.push(button(view.nearbyMap ? 'Show list' : 'Show map', () => setView({ nearbyMap: !view.nearbyMap })));
  if (view.nearbyMap) {
    const selected = view.nearbySnapshot === query.nonce && areas[view.nearbySelected] ? view.nearbySelected : 0;
    const pin = (x, y, color) => ({ position: 'absolute', left: x + '%', top: y + '%', transform: 'translate(-50%, -50%)',
      borderRadius: '50%', backgroundColor: color, width: '26px', height: '26px', textAlign: 'center', lineHeight: '26px' });
    controls.push(View({ style: { position: 'relative', height: '244px', width: '244px', margin: '12px auto', backgroundColor: '#101a25', borderRadius: '50%', border: '1px solid #527087' } }, [
      Text({ style: { position: 'absolute', top: '2%', left: '46%', color: '#fff' } }, ['N ↑']),
      View({ style: { ...pin(50, 50, '#72dce8'), border: '3px solid #fff' } }, []),
      ...areas.map((area, i) => {
        const angle = area.bearing * Math.PI / 180;
        const distance = area.metres / radius * 43;
        return View({ style: { ...pin(50 + Math.sin(angle) * distance, 50 - Math.cos(angle) * distance, i === selected ? '#b9f36b' : '#f4c95d'),
          zIndex: i === selected ? 2 : 1 }, onClick: () => choose(i) }, [
          Text({ style: { color: '#101a25', fontWeight: 'bold' } }, [String(i + 1)])
        ]);
      })
    ]), text((query.center ? 'Search center' : 'Watch position') + ' in blue · radius ' + radius + ' m'),
    text(label(areas[selected], selected)), button('Download selected area', () => download(selected)));
  }
  areas.forEach((area, i) => controls.push(button(label(area, i), () => view.nearbyMap ? choose(i) : download(i))));
  return controls;
}

function nearbyControls(storage, button) {
  const enabled = storage.getItem('crux.nearbyGPS') === 'true';
  const query = JSON.parse(storage.getItem(nearbyQueryKey) || 'null');
  const radius = query?.radiusM || 1000;
  return row([button(enabled ? 'Hide current location' : 'Current Location', () => {
    storage.setItem('crux.nearbyGPS', String(!enabled));
    if (!enabled) startNearby(storage);
    else {
      storage.setItem(nearbyQueryKey, '');
      storage.setItem(nearbyResultKey, '');
    }
  }), ...(enabled ? [button('Refresh GPS', () => startNearby(storage, radius))] : [])]);
}

AppSettingsPage({
  build({ settingsStorage: storage }) {
    try {
      const view = JSON.parse(storage.getItem(viewKey) || '{}');
      // Default to Live tab when nothing is stored so the UI matches the chip; keep Watch state untouched.
      // A legacy stored view with a selected session but no tab keeps opening the Logbook detail.
      if (!view.tab) view.tab = view.selected != null ? 'Logbook' : 'Live';
      else if (!['Logbook', 'Areas', 'Watch', 'Live'].includes(view.tab)) {
        view.tab = 'Live';
        view.selected = null;
      }
      const normalizedView = JSON.stringify(view);
      if (normalizedView !== storage.getItem(viewKey)) storage.setItem(viewKey, normalizedView);
      if (pendingDeletion && (pendingDeletion.storage !== storage || view.tab !== 'Areas' || pendingDeletion.page !== (view.sectorPage || 0))) pendingDeletion = null;
      if (pendingSectorSave && (pendingSectorSave.storage !== storage || view.tab !== 'Areas')) pendingSectorSave = null;
      if (view.tab === 'Areas' && !areasOpen) {
        areasOpen = true;
      } else if (view.tab !== 'Areas' && areasOpen) {
        areasOpen = false;
        storage.setItem('crux.nearbyGPS', 'false');
        storage.setItem(nearbyQueryKey, '');
        storage.setItem(nearbyResultKey, '');
      }
      if (view.selected == null || (view.tab && view.tab !== 'Logbook')) resetDetailTools(storage);
      if ((view.tab && view.tab !== 'Logbook')) logbookView(storage, null);
      if (view.selected == null || (view.tab && view.tab !== 'Logbook')) cropView(storage, null);
      if (view.selected == null || view.editAttemptKey == null || (view.tab && view.tab !== 'Logbook')) pitchGradesView(storage, null);
      if (view.selected == null || (view.tab && view.tab !== 'Logbook')) journalView(storage, null);
      const setView = changes => {
        let latest;
        try { latest = JSON.parse(storage.getItem(viewKey) || '{}'); } catch { return; }
        if (changes.tab !== undefined && changes.tab !== latest.tab) {
          if (pendingDeletion?.storage === storage) pendingDeletion = null;
          if (pendingSectorSave?.storage === storage) pendingSectorSave = null;
        }
        if (Object.keys(changes).some(key => /Page$/.test(key) && changes[key] !== latest[key]) && pendingDeletion?.storage === storage) pendingDeletion = null;
        storage.setItem(viewKey, JSON.stringify({ ...latest, reviewAttemptKey: null, confirmExcludeKey: null, setEnd: null, setRuns: null, ...changes }));
      };
      const redraw = key => {
        try { setView({ [key]: !JSON.parse(storage.getItem(viewKey) || '{}')[key] }); } catch {}
      };
      const refreshJournal = changes => setView({ ...changes, journalRedraw: !JSON.parse(storage.getItem(viewKey) || '{}').journalRedraw });
      const refreshLogbook = selectedAt => () => {
        try {
          const latest = JSON.parse(storage.getItem(viewKey) || '{}');
          if ((latest.tab && latest.tab !== 'Logbook') || (latest.selected ?? null) !== selectedAt) return;
          storage.setItem(viewKey, JSON.stringify({ ...latest, logbookRedraw: !latest.logbookRedraw }));
        } catch (_) {}
      };
      const act = action => {
        try { action(); storage.setItem(messageKey, 'Saved on this phone.'); }
        catch (error) { storage.setItem(messageKey, error.message); }
      };
      const button = (label, onClick, primary = false) => Button({ label, ...(primary ? { color: 'primary' } : {}), onClick });
      const chips = (values, selected, onChange, markSelected = true) => row(values.map(value => Button({
        label: `${markSelected && value === selected ? '✓ ' : ''}${human(value)}`,
        ...(value === selected ? { color: 'primary' } : {}), onClick: () => onChange(value),
      })));
      const paginate = (items, key) => {
        const page = Math.max(0, Math.min(view[key] || 0, Math.ceil(items.length / 5) - 1));
        return { offset: page * 5, items: items.slice(page * 5, page * 5 + 5), controls: row([
          ...(page > 0 ? [button('Previous', () => setView({ [key]: page - 1 }))] : []),
          text(`Page ${page + 1} of ${Math.max(1, Math.ceil(items.length / 5))}`),
          ...((page + 1) * 5 < items.length ? [button('Next', () => setView({ [key]: page + 1 }))] : []),
        ]) };
      };
      const tabs = ['Live', 'Logbook', 'Areas', 'Watch'];
      const screen = content => Section({ style: { backgroundColor: '#0e1319', padding: '12px' } }, [
        Text({ style: { color: '#b9f36b', fontSize: '16px', fontWeight: 'bold', letterSpacing: '3px', marginBottom: '10px' } }, ['CRUX']),
        chips(tabs, view.tab || 'Live', tab => setView({ tab, selected: null }), false),
        ...content,
      ]);
      if (view.tab === 'Live') return screen([liveView(storage)]);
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
      let content;
      if (view.tab === 'Watch') {
        content = card([activityView(storage),
          button(view.dofek ? 'Hide Dofek' : 'Dofek', () => setView({ dofek: !view.dofek })),
          ...(view.dofek ? [dofekView(storage)] : []),
          button(view.fitUpload ? 'Hide Strava & FIT sync' : 'Strava & FIT sync', () => setView({ fitUpload: !view.fitUpload })),
          ...(view.fitUpload ? [fitUploadView(storage)] : []),
          button(view.connections ? 'Hide Field room' : 'Field room', () => setView({ connections: !view.connections })),
          ...(view.connections ? [connectionsView(storage)] : [])]);
      } else if (view.tab === 'Areas') {
        const rawAreaInput = storage.getItem(inputKey) || '';
        const isUrl = value => /^[a-z][a-z0-9+.-]*:\/\//i.test(String(value).trim());
        const areaNameDraft = isUrl(rawAreaInput) ? '' : rawAreaInput;
        const areaAction = action => {
          try { action(); } catch (error) { storage.setItem(statusKey, error.message || String(error)); }
        };
        try {
          const selected = readArea(storage);
          const destination = readDestination(storage);
          const resultsSnapshot = storage.getItem(resultsKey);
          const selectedSnapshot = storage.getItem(areaKey);
          const destinationSnapshot = storage.getItem('crux.destination');
          const regionRequestSnapshot = storage.getItem('crux.areaRequest');
          let regionRequest = null;
          let regionNonce = null;
          try {
            regionRequest = JSON.parse(regionRequestSnapshot || 'null');
            if (regionRequest && Number.isFinite(regionRequest.nonce)) regionNonce = regionRequest.nonce;
          } catch {}
          const catalogueResults = regionNonce !== null && !isUrl(regionRequest.input) &&
            storage.getItem('crux.areaRegionNonce') === String(regionNonce);
          const results = JSON.parse(storage.getItem(resultsKey) || '[]').map(validateArea);
          const routeLinks = readRouteLinks(storage, regionNonce, results);
          const areaDetails = readAreaDetails(storage, regionNonce, results);
          const verifiedRegion = catalogueResults && regionRequest?.center && [250, 1000, 5000].includes(regionRequest.radiusM) &&
            Number.isFinite(Number(storage.getItem(regionDownloadedAtKey))) && Number(storage.getItem(regionDownloadedAtKey)) > 0;
          if (destinationConfirmation && (destinationConfirmation.storage !== storage || destinationConfirmation.request !== regionRequestSnapshot ||
              destinationConfirmation.results !== resultsSnapshot || destinationConfirmation.nonce !== regionNonce ||
              destinationConfirmation.revision !== (destination?.revision || null))) destinationConfirmation = null;
          const destinationConfirming = Boolean(destinationConfirmation);
          const resultPage = paginate(results, 'areaResultsPage');
          const phoneSectorsSnapshot = storage.getItem(sectorsKey);
          if (pendingSectorSave && (pendingSectorSave.storage !== storage || pendingSectorSave.results !== resultsSnapshot || pendingSectorSave.library !== phoneSectorsSnapshot)) pendingSectorSave = null;
          const pendingSectorSaveForView = pendingSectorSave;
          const selectedReview = view.areaReviewResult && selected && selected.name === view.areaName && selected.source === view.areaSource;
          const resultReview = view.areaReviewResult && results.find(area => area.name === view.areaName && area.source === view.areaSource);
          const reviewedArea = resultReview || (selectedReview ? selected : null);
          const basePath = reviewedArea?.path || (reviewedArea ? [reviewedArea.name] : []);
          const candidatePaths = [...results.map(area => area.path || [area.name]), ...(reviewedArea ? [basePath] : [])];
          const requestedPath = Array.isArray(view.areaBrowsePath) && view.areaBrowsePath.length > 0 && candidatePaths.some(path =>
            view.areaBrowsePath.length <= path.length && view.areaBrowsePath.every((part, i) => path[i] === part)) ? view.areaBrowsePath : basePath;
          const browseChildren = [...new Set(results.flatMap(area => {
            const path = area.path || [area.name];
            return path.length > requestedPath.length && requestedPath.every((part, i) => path[i] === part) ? [path[requestedPath.length]] : [];
          }))].sort();
          const pathMatches = area => JSON.stringify(area.path || [area.name]) === JSON.stringify(requestedPath);
          const routeAreas = results.filter(pathMatches);
          if (!routeAreas.length && reviewedArea && pathMatches(reviewedArea)) routeAreas.push(reviewedArea);
          const currentAreaDetails = [...new Set(routeAreas.flatMap(area => areaDetails[results.indexOf(area)] || []))];
          const routeRows = routeAreas.flatMap(area => area.routes.map((route, routeIndex) => ({ area, route, routeIndex })));
          const reviewedRoutes = paginate(routeRows, 'areaRoutePage');
          const sourcesForRoute = ({ area, routeIndex }) => (routeLinks[results.indexOf(area)]?.[routeIndex] || []).map(verifiedRouteLink).filter(Boolean);
          const reviewPitchRows = reviewedRoutes.items.flatMap(({ route }) => route.pitches.map((pitch, index) => ({ route, pitch, index })));
          const reviewedPitches = paginate(reviewPitchRows, 'areaPitchPage');
          const reviewed = action => areaAction(() => {
            const latest = JSON.parse(storage.getItem(viewKey) || '{}');
            if (latest.tab !== 'Areas' || latest.areaName !== view.areaName || latest.areaSource !== view.areaSource) throw new Error('Area review changed. Review the current area before saving.');
            if (storage.getItem(resultsKey) !== resultsSnapshot || storage.getItem(areaKey) !== selectedSnapshot) throw new Error('Area results changed. Review the current results before saving.');
            action();
          });
          content = View({}, [
            heading(reviewedArea ? requestedPath[requestedPath.length - 1] : 'Areas'),
            card([
              heading('Find a climbing area'),
              TextInput({ label: 'Area name', value: areaNameDraft, onChange: value => {
                destinationConfirmation = null;
                cancelDownload(storage);
                storage.setItem(inputKey, value);
              } }),
              button('Search', () => areaAction(() => {
                destinationConfirmation = null;
                const name = storage.getItem(inputKey) || '';
                if (isUrl(name)) throw Error('Enter an area name, not a URL.');
                requestArea(storage, name);
              }), true),
              nearbyControls(storage, button),
              text('Search shares the area name with climbing catalogues.'),
              text('With watch GPS on, tap Current Location to share a rounded location with nearby search. No trail is recorded.'),
              button(view.catalogueAccess ? 'Hide Catalogue access' : 'Catalogue access', () => {
                if (view.catalogueAccess) resetCatalogueAccessDraft();
                setView({ catalogueAccess: !view.catalogueAccess });
              }),
              ...(view.catalogueAccess ? [catalogueAccessView(storage)] : []),
              ...nearbyView(storage, view, setView, button, areaAction),
              ...(storage.getItem(statusKey) ? [text(storage.getItem(statusKey))] : []),
              ...(reviewedArea ? [
                text(`Reviewing ${reviewedArea.name} · ${reviewedArea.source}`),
                ...(reviewedArea.osm ? [text('© OpenStreetMap contributors · ODbL · openstreetmap.org/copyright')] : []),
                text(`${routeRows.length} routes · ${browseChildren.length} subareas`),
                ...currentAreaDetails.map(detail => text(detail)),
                button('Close details', () => setView({ areaReviewResult: false, areaName: null, areaSource: null })),
                text(requestedPath.join(' › ')),
                ...requestedPath.map((part, index) => button(part, () => setView({ areaBrowsePath: requestedPath.slice(0, index + 1), areaRoutePage: 0 }))),
                ...browseChildren.map(child => button(`Open ${child}`, () => setView({ areaBrowsePath: [...requestedPath, child], areaRoutePage: 0 }))),
                ...reviewedRoutes.items.flatMap(row => {
                  const { area, route } = row;
                  return [text(`${route.name} · approximately ${route.point.lat.toFixed(5)}, ${route.point.lon.toFixed(5)} · ${route.pitches.length} pitch entries`),
                    ...sourcesForRoute(row).map(source => Link({ source: source.url }, [Text({ style: { color: '#72dce8' } }, [source.title])]))];
                }),
                ...(routeRows.length > 5 ? [reviewedRoutes.controls] : []),
                ...reviewedPitches.items.map(({ route, pitch, index }) => text(`${route.name} · pitch ${index + 1} · ${human(pitch.discipline)} · ${pitch.system} ${pitch.grade}`)),
                ...(reviewPitchRows.length > 5 ? [reviewedPitches.controls] : []),
              ] : []),
              ...(selected ? [button(selectedReview ? 'Hide area review' : 'Review selected area', () => {
                setView({ areaReviewResult: !selectedReview, areaName: selected.name, areaSource: selected.source, areaBrowsePath: selected.path || [selected.name], areaRoutePage: 0 });
              })] : []),
            ]),
            ...(results.length ? [card([
              heading('Results'),
              button('Add all results', () => areaAction(() => {
                const latest = JSON.parse(storage.getItem(viewKey) || '{}');
                if (latest.tab !== 'Areas' || storage.getItem(resultsKey) !== resultsSnapshot || storage.getItem(sectorsKey) !== phoneSectorsSnapshot) return;
                const current = JSON.parse(storage.getItem(resultsKey) || '[]').map(validateArea);
                if (JSON.stringify(current) !== JSON.stringify(results)) return;
                saveSectors(storage, results);
                setView({ sectorPage: 0 });
                storage.setItem(statusKey, 'All results downloaded to phone.');
              })),
              ...(catalogueResults && !regionRequest?.center ? [
                button(view.regionDownloadOpen ? 'Hide Download region' : 'Download region', () => setView({ regionDownloadOpen: !view.regionDownloadOpen })),
                ...(view.regionDownloadOpen ? [text('Choose a public crag point and radius to discover nearby areas. Catalogue coverage may be incomplete.')] : []),
              ] : []),
              ...resultPage.items.map(area => View({ style: { marginBottom: '12px' } }, [
                text(area.name), text(`Source: ${area.source}`),
                button('Details', () => setView({ areaReviewResult: true, areaName: area.name, areaSource: area.source, areaBrowsePath: area.path || [area.name], areaRoutePage: 0 })),
                ...(pendingSectorSaveForView?.storage === storage && pendingSectorSaveForView.area.name === area.name && pendingSectorSaveForView.area.source === area.source ? [
                  text(`Replace the downloaded phone sector ${area.name}?`),
                  button('Confirm replacement', () => areaAction(() => {
                    const latest = JSON.parse(storage.getItem(viewKey) || '{}');
                    const confirmation = pendingSectorSaveForView;
                    const current = JSON.parse(storage.getItem(resultsKey) || '[]').map(validateArea).find(item => item.name === area.name && item.source === area.source);
                    if (confirmation !== pendingSectorSave || confirmation.storage !== storage || latest.tab !== 'Areas' || confirmation.results !== storage.getItem(resultsKey) || confirmation.library !== storage.getItem(sectorsKey) || JSON.stringify(current) !== JSON.stringify(confirmation.area)) return;
                    pendingSectorSave = null;
                    saveSectors(storage, [confirmation.area], true);
                    setView({ sectorPage: 0, sectorSaveRedraw: !latest.sectorSaveRedraw });
                    storage.setItem(statusKey, `${area.name} downloaded to phone.`);
                  })),
                  button('Cancel', () => {
                    if (pendingSectorSave !== pendingSectorSaveForView || pendingSectorSaveForView.storage !== storage) return;
                    pendingSectorSave = null;
                    redraw('sectorSaveRedraw');
                  }),
                ] : [button('Download to phone', () => areaAction(() => {
                  const latest = JSON.parse(storage.getItem(viewKey) || '{}');
                  const current = JSON.parse(storage.getItem(resultsKey) || '[]').map(validateArea).find(item => item.name === area.name && item.source === area.source);
                  if (latest.tab !== 'Areas' || storage.getItem(resultsKey) !== resultsSnapshot || storage.getItem(sectorsKey) !== phoneSectorsSnapshot || JSON.stringify(current) !== JSON.stringify(area)) return;
                  if (readSectors(storage).some(saved => saved.name === area.name)) {
                    pendingSectorSave = { storage, area, results: resultsSnapshot, library: phoneSectorsSnapshot };
                    redraw('sectorSaveRedraw');
                  }
                  else {
                    saveSectors(storage, [area]);
                    setView({ sectorPage: 0 });
                    storage.setItem(statusKey, `${area.name} downloaded to phone.`);
                  }
                }))]),
                ...(catalogueResults && !regionRequest?.center && view.regionDownloadOpen && area.routes.length ? [
                  text('Region around ' + area.name),
                  row([[250, '250 m'], [1000, '1 km'], [5000, '5 km']].map(([radius, label]) => button(label, () => reviewed(() => {
                    if (storage.getItem('crux.areaRequest') !== regionRequestSnapshot || storage.getItem('crux.areaRegionNonce') !== String(regionNonce)) throw new Error('Catalogue results changed. Review the current results before downloading a region.');
                    destinationConfirmation = null;
                    requestArea(storage, area.name, area.routes[0].point, radius);
                  })))),
                ] : []),
              ])),
              ...(results.length > 5 ? [resultPage.controls] : []),
            ])] : []),
            ...(verifiedRegion || destination ? [card([
              ...(verifiedRegion ? [
                text(`Verified region: ${regionRequest.input} · ${regionRequest.radiusM >= 1000 ? regionRequest.radiusM / 1000 + ' km' : regionRequest.radiusM + ' m'} · ${results.length} sectors`),
                ...(destination ? [text(`Saved destination: ${destination.name} · ${destination.radiusM >= 1000 ? destination.radiusM / 1000 + ' km' : destination.radiusM + ' m'} · ${destination.sectors.length} sectors. Saving replaces it.`)] : []),
                ...(!destinationConfirming ? [button(destination ? 'Replace destination' : 'Save destination', () => areaAction(() => {
                  if (storage.getItem('crux.areaRequest') !== regionRequestSnapshot || storage.getItem(resultsKey) !== resultsSnapshot || storage.getItem('crux.areaRegionNonce') !== String(regionNonce) || !Number.isFinite(Number(storage.getItem(regionDownloadedAtKey))) || Number(storage.getItem(regionDownloadedAtKey)) <= 0) throw Error('Verified region results changed. Review the current results.');
                  if (destination) {
                    destinationConfirmation = { storage, request: regionRequestSnapshot, results: resultsSnapshot, nonce: regionNonce, revision: destination.revision };
                    setView({ destinationConfirming: true });
                    return;
                  }
                  saveDestination(storage, regionRequest.input, regionRequest.center, regionRequest.radiusM, results, Number(storage.getItem(regionDownloadedAtKey)), null);
                  destinationConfirmation = null;
                  storage.setItem(statusKey, 'Destination saved. On watch, open Sector library → Sync region.');
                }))] : []),
                ...(destinationConfirming ? [text('This replaces the active destination. Personal saved sectors stay separate.'), button('Confirm destination replacement', () => areaAction(() => {
                  const confirmed = destinationConfirmation;
                  if (!confirmed || confirmed.storage !== storage || storage.getItem('crux.areaRequest') !== confirmed.request || storage.getItem(resultsKey) !== confirmed.results || confirmed.nonce !== regionNonce || storage.getItem('crux.areaRegionNonce') !== String(regionNonce) || (readDestination(storage)?.revision || null) !== confirmed.revision) throw Error('Destination or verified results changed. Review again.');
                  saveDestination(storage, regionRequest.input, regionRequest.center, regionRequest.radiusM, results, Number(storage.getItem(regionDownloadedAtKey)), confirmed.revision);
                  destinationConfirmation = null;
                  storage.setItem(statusKey, 'Destination saved. On watch, open Sector library → Sync region.');
                }))] : []),
              ] : []),
              ...(destination ? [
                text(`Watch destination ${destination.name} · ${destination.sectors.length} sectors.`),
                button(destination.autoRefresh ? 'Turn off Auto refresh' : 'Opt in to Auto refresh', () => areaAction(() => setDestinationAutoRefresh(storage, !destination.autoRefresh, destination.revision, destinationSnapshot))),
              ] : []),
            ])] : []),
          ]);
        } catch (error) {
          content = card([heading('Areas'), text(`Stored area data could not be read: ${error.message || String(error)}`)]);
        }
        let sectorPanel;
        try {
          const library = readSectors(storage);
          if (pendingDeletion?.storage === storage) {
            const current = library.find(item => item.name === pendingDeletion.area.name);
            if (pendingDeletion.page !== (view.sectorPage || 0) || !current || JSON.stringify(current) !== JSON.stringify(pendingDeletion.area)) pendingDeletion = null;
          }
          const sectors = paginate(library, 'sectorPage');
          sectorPanel = View({}, [
            card([
              heading('Downloaded to phone'),
              text(`${library.length}/24 sectors`),
              ...sectors.items.map(area => {
                const deleteConfirmation = pendingDeletion?.storage === storage && pendingDeletion.page === (view.sectorPage || 0) && pendingDeletion.area.name === area.name ? pendingDeletion : null;
                const confirming = deleteConfirmation && pendingDeletion === deleteConfirmation;
                const confirmDelete = () => areaAction(() => {
                  const latest = JSON.parse(storage.getItem(viewKey) || '{}');
                  if (!deleteConfirmation || pendingDeletion !== deleteConfirmation || latest.tab !== 'Areas' || (latest.sectorPage || 0) !== deleteConfirmation.page) return;
                  const current = readSectors(storage).find(item => item.name === area.name);
                  if (!current || JSON.stringify(current) !== JSON.stringify(deleteConfirmation.area)) return;
                  removeSector(storage, area.name);
                  pendingDeletion = null;
                  const remaining = readSectors(storage);
                  setView({ sectorPage: Math.min(latest.sectorPage || 0, Math.max(0, Math.ceil(remaining.length / 5) - 1)), sectorDeleteRedraw: !latest.sectorDeleteRedraw });
                  storage.setItem(statusKey, `${area.name} deleted from phone. The watch copy stays.`);
                });
                return View({ style: { marginBottom: '12px' } }, [
                  text(`${area.name} · ${area.routes.length} ${area.routes.length === 1 ? 'route' : 'routes'}`),
                  ...(confirming ? [text(`Delete ${area.name} from phone? The downloaded watch copy stays.`), button('Confirm delete', confirmDelete), button('Cancel', () => {
                    if (pendingDeletion !== deleteConfirmation) return;
                    pendingDeletion = null;
                    redraw('sectorDeleteRedraw');
                  })] : [button('Delete from phone', () => {
                    pendingDeletion = { storage, area, page: view.sectorPage || 0 };
                    redraw('sectorDeleteRedraw');
                  })]),
                ]);
              }),
              ...(library.length > 5 ? [sectors.controls] : []),
            ]),
            card([heading('Download to watch'), text('On your watch, open Settings → Offline areas → From phone. Choose an area and tap Download.')]),
          ]);
        } catch (error) {
          sectorPanel = View({}, [card([heading('Downloaded to phone'), text('Sector library could not be read: ' + error.message)]), card([heading('Download to watch'), text('On your watch, open Settings → Offline areas → From phone. Choose an area and tap Download.')])]);
        }
        content = View({}, [content, sectorPanel]);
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
          const reviewClimb = index => {
            if (!currentDetail() || !Number.isInteger(index) || index < 0 || !session.attempts[index]) return;
            detail.revision++;
            setView({ attemptPage: Math.floor(index / 5), reviewAttemptKey: reviewKey(session.attempts[index], index), editAttemptKey: null, editRoute: null });
          };
          const effortPanel = inspected ? effortView(session, effort, detail.effortPosition,
            offset => { if (Number.isInteger(offset)) changeDetail({ effortPosition: offset }); },
            index => { if (detail.effortOpen) reviewClimb(index); }, selected.routes) : null;
          const ladderFor = a => (a.discipline === 'boulder' ? boulderGrades[a.system] :
            session.mode === 'Outdoor' && ['rock', 'lead', 'top-rope'].includes(a.discipline) ? outdoorGrades[a.system] : grades[a.system]) || [];
          const breakdown = !hangboard && detail.breakdown ? gradeBreakdown(session.attempts) : [];
          const breakdownPage = Math.max(0, Math.min(detail.breakdownPage || 0, Math.ceil(breakdown.length / 5) - 1));
          const longest = Math.max(1, ...session.attempts.map(a => a.duration || 0));
          const routePage = paginate(Object.keys(selected.routes).concat(session.attempts.map(a => String(a.routeIndex))).filter((key, index, keys) => keys.indexOf(key) === index), 'routePage');
          content = card([
            button('Back to logbook', () => setView({ selected: null, editAttemptKey: null, editRoute: null })),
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
            ...(phases.length ? [row([button(`${detail.phase === null ? '✓ ' : ''}Effort · Overall`, () => changeDetail({ phase: null, effortPosition: null })),
              ...phases.map(phase => button(`${detail.phase === phase ? '✓ ' : ''}Effort · ${phase === 'prep' ? 'Preparation' : phase[0].toUpperCase() + phase.slice(1)}`, () => changeDetail({ phase, effortPosition: null })))])] : []),
            ...(effort ? [button(detail.effortOpen ? 'Close effort' : 'Inspect effort', () => changeDetail({ effortOpen: !detail.effortOpen, effortPosition: null }))] : []),
            ...(effortPanel ? [effortPanel] : []),
            ...(travelDistance ? [
              heading('3D travel'),
              text(`Travel ${measure(travelDistance.distanceM, 'm')} · horizontal reference ${measure(travelDistance.horizontalM, 'm')}`),
              text(`Height-paired legs ${travelDistance.paired === null || !travelDistance.legs ? 'Unavailable' : travelDistance.paired + ' of ' + travelDistance.legs + ' accepted legs'}`),
              text('Approach and Descent only. Legs without reliable paired heights keep horizontal distance. Rest, preparation and climbing remain horizontal.'),
            ] : []),
            ...(cropControls ? [cropControls] : []),
            button('Export JSON', () => setView({ exportSession: view.exportSession === session.startedAt ? null : session.startedAt })),
            ...(view.exportSession === session.startedAt ? [
              text('Export this session as JSON for backup or compatible data transfer. It includes heart-rate and location data when recorded.'),
              TextInput({ label: 'Session JSON', multiline: true, value: JSON.stringify(session), onChange: () => {} }),
            ] : []),
            TextInput({ label: 'Effort (0–10)', value: selected.effort === undefined ? '' : String(selected.effort), onChange: value => changeEffort(value, false, true) }),
            text(selected.effortSource === 'watch' ? 'Effort source · Watch' : selected.effortSource === 'cleared' ? 'Effort cleared on phone' : selected.effort !== undefined ? 'Effort source · Phone' : 'Effort not rated'),
            ...(!imported && ['phone', 'cleared'].includes(selected.effortSource) ? [
              text(Number.isInteger(selected.watchEffort) ? `Watch effort · ${selected.watchEffort}/10` : 'Watch effort unavailable'),
              button('Use watch effort', () => changeEffort(null, true)),
            ] : []),
            journalView(storage, selected, () => refreshJournal({ editAttemptKey: null, editRoute: null }), view.editAttemptKey != null || view.editRoute != null),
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
            text('Pitch edits here are phone-only. They update this logbook, route suggestions and exported JSON. Watch originals are preserved. Reset to watch version removes an entry’s phone edits.'),
            text('Not a climb hides an entry from phone totals and exported attempts. The raw trace, watch data and route notes are kept. Restore it below to retain its prior phone edits.'),
            ...(['Outdoor', 'Boulder'].includes(session.mode) ? [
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
                  ...(session.mode === 'Outdoor' && !pitchOverride ? [TextInput({ label: 'Linked climbing pitches', value: String(a.pitchCount || 1), onChange: value => edit({ pitchCount: Number(value) }) })] : []),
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
        } else {
          const paused = inProgressView(storage, refreshLogbook(null));
          content = View({}, [
            heading('Logbook'),
            ...(paused ? [paused] : []),
            logbookView(storage, history, refreshLogbook(view.selected ?? null), startedAt => setView({ selected: startedAt, attemptPage: 0, holdPage: 0, excludedPage: 0, routePage: 0, editAttemptKey: null, editRoute: null })),
          ]);
        }
      }
      return screen([
        ...(!['Areas', 'Watch'].includes(view.tab) && storage.getItem(messageKey) ? [text(storage.getItem(messageKey))] : []),
        content,
      ]);
    } catch (error) {
      return Section({}, [text(`Cannot read phone data: ${error.message}. Your saved data has not been replaced.`)]);
    }
  },
});
