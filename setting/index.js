import { grades, systemsByDiscipline } from '../common/grades.js';
import { heartBuckets, analyze, localDay } from '../common/analytics.js';
import { targets, localDate } from '../common/workouts.js';
import { readDefaultPlan, readCalendar, schedulePlan, clearScheduledPlan } from '../common/companion.js';
import { validateArea } from '../common/areas.js';
import { readArea, selectArea, cancelDownload, requestArea, importArea, clearAreas, resultsKey, statusKey, inputKey, pasteKey } from './areas.js';
import { readHistory, nameRoute, setEffort, sessionLoad, routeHardest, aggregate, getTotals, readPlan, validatePlan, planKey } from '../common/companion.js';

const viewKey = 'crux.view';
const draftKey = 'crux.planDraft';
const messageKey = 'crux.message';
const names = { all: 'All', week: 'This week', month: 'This month', year: 'This year', lead: 'Lead', 'top-rope': 'Top rope', boulder: 'Bouldering', Indoor: 'Indoor climbing', Boulder: 'Bouldering', Outdoor: 'Outdoor climbing' };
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
const volume = stats => `${stats.indoorAttempts} indoor/boulder attempts · ${stats.outdoorPitches} outdoor pitches`;
const sendRate = stats => stats.attempts ? `${Math.round(stats.sends / stats.attempts * 100)}%` : '—';
const coordinates = point => point && Number.isFinite(point.lat) && Number.isFinite(point.lon) ? `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}` : null;
const loadExplanation = 'Session load = effort × session minutes, excluding pauses and including rest, approach and descent. Measured in arbitrary units (AU). Unrated sessions are omitted.';
const loadText = value => value === null ? 'Not rated' : `${Math.round(value * 10) / 10} AU`;
const bars = (values, keys = Object.keys(values)) => {
  const maximum = Math.max(1, ...Object.keys(values).map(key => values[key]));
  return keys.map(key => View({ style: { marginBottom: '10px' } }, [
    text(`${key} · ${values[key]}`),
    View({ style: { backgroundColor: '#304253', borderRadius: '4px', height: '8px' } }, [
      View({ style: { backgroundColor: '#b9f36b', borderRadius: '4px', height: '8px', width: `${values[key] / maximum * 100}%` } }, []),
    ]),
  ]));
};

const heartGraph = session => {
  const graph = heartBuckets(session);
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
      const history = readHistory(storage);
      const view = JSON.parse(storage.getItem(viewKey) || '{}');
      const setView = changes => storage.setItem(viewKey, JSON.stringify({ ...view, ...changes }));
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
      let content;
      if (view.tab === 'Areas') {
        try {
          const selected = readArea(storage);
          const results = JSON.parse(storage.getItem(resultsKey) || '[]').map(validateArea);
          const resultPage = paginate(results, 'areaResultsPage');
          const shown = results.find(area => area.name === view.areaName && area.source === view.areaSource) || selected;
          const routes = paginate(shown ? shown.routes : [], 'areaRoutePage');
          const pitchRows = routes.items.flatMap(route => route.pitches.map((pitch, index) => ({ route, pitch, index })));
          const pitches = paginate(pitchRows, 'areaPitchPage');
          const areaAction = action => {
            try { action(); } catch (error) { storage.setItem(statusKey, error.message || String(error)); }
          };
          content = card([
            heading('Areas'),
            text('Download by OpenBeta area name, such as Aggro Gully, or an HTTPS JSON/GeoJSON pack URL.'),
            TextInput({ label: 'Area name or HTTPS pack URL', value: storage.getItem(inputKey) || '', onChange: value => {
              cancelDownload(storage); storage.setItem(inputKey, value);
            } }),
            button('Download', () => areaAction(() => requestArea(storage, storage.getItem(inputKey) || ''))),
            text('Only Download contacts the supplied host or OpenBeta. No sessions or device location are sent. The host receives the requested URL or area name.'),
            TextInput({ label: 'Paste area pack JSON (offline)', multiline: true, value: storage.getItem(pasteKey) || '', onChange: value => {
              cancelDownload(storage); storage.setItem(pasteKey, value);
            } }),
            button('Validate pasted pack', () => areaAction(() => importArea(storage, storage.getItem(pasteKey) || ''))),
            text(storage.getItem(statusKey) || ''),
            text(selected ? `Selected for watch offline copy: ${selected.name} · ${selected.source}` : 'No area selected for the watch.'),
            button('Clear stored areas', () => areaAction(() => clearAreas(storage))),
            heading('Results'),
            ...resultPage.items.map(area => View({ style: { marginBottom: '12px' } }, [
              text(area.name), text(`Source: ${area.source}`),
              row([
                button('Details', () => setView({ areaName: area.name, areaSource: area.source, areaRoutePage: 0, areaPitchPage: 0 })),
                button('Select for watch', () => areaAction(() => { selectArea(storage, area); storage.setItem(statusKey, 'Selected. Load the area on the watch while connected.'); })),
              ]),
            ])),
            ...(!results.length ? [text('No results yet. Download or validate a pasted pack.')] : []),
            resultPage.controls,
            ...(shown ? [
              heading(shown.name), text(`Source: ${shown.source}`),
              text(`${shown.routes.length} routes · ${shown.approach.length} approach points · ${shown.lines.length} context lines`),
              text('Approximate coordinates and grades require review. OpenBeta may use area coordinates and overall route grades. Omitted or truncated climbs are described in the source. No complete route database or navigation guarantee.'),
              text('Pack limits: 22 KB, 30 routes, 24 pitch entries per route, 160 approach points, 12 context lines and 320 context points.'),
              ...routes.items.map(route => text(`${route.name} · approximately ${route.point.lat.toFixed(5)}, ${route.point.lon.toFixed(5)} · ${route.pitches.length} pitch entries`)),
              routes.controls,
              ...pitches.items.map(({ route, pitch, index }) => text(`${route.name} · pitch ${index + 1} · ${human(pitch.discipline)} · ${pitch.system} ${pitch.grade}`)),
              pitches.controls,
            ] : []),
          ]);
        } catch (error) {
          content = card([
            heading('Areas'),
            text(`Stored area data could not be read: ${error.message || String(error)}`),
            text('Clear area storage to recover. Session history and workouts are kept.'),
            button('Clear stored areas', () => clearAreas(storage)),
          ]);
        }
      } else if (view.tab === 'Workout') {
        const saved = readDefaultPlan(storage);
        const active = readPlan(storage);
        const calendar = readCalendar(storage);
        const initial = JSON.parse(storage.getItem(draftKey) || 'null') || saved || { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 5, restSeconds: 120 };
        const draft = initial.exercises ? initial : { exercises: [{ ...initial, offset: 0, climbSeconds: 0 }], rounds: 1 };
        const index = Math.max(0, Math.min(view.exerciseIndex || 0, draft.exercises.length - 1));
        const selected = draft.exercises[index];
        const update = changes => storage.setItem(draftKey, JSON.stringify({ ...draft, ...changes }));
        const edit = changes => update({ exercises: draft.exercises.map((value, i) => i === index ? { ...value, ...changes } : value) });
        const scale = grades[selected.system];
        const gradeIndex = Math.max(0, scale.indexOf(selected.grade));
        const scheduled = paginate(Object.keys(calendar).sort(), 'calendarPage');
        const summary = plan => {
          if (!plan) return 'None';
          const count = plan.exercises ? plan.exercises.length : 1;
          const rounds = plan.rounds || 1;
          return `${count} ${count === 1 ? 'exercise' : 'exercises'} × ${rounds} ${rounds === 1 ? 'round' : 'rounds'} · ${targets(plan).map(value => `${human(value.discipline)} ${value.system} ${value.grade}, ${value.reps} reps, ${value.climbSeconds || 0}s target, ${value.restSeconds}s rest`).join(' / ')}`;
        };
        let resolved = 'Save requires valid fields.';
        try { resolved = summary(draft); } catch (_) {}
        content = card([
          heading('Workout'),
          text(`Active today (${localDate()}): ${summary(active)}`),
          text(calendar[localDate()] ? 'Today’s scheduled copy is active. The editor below changes the default draft.' : 'The saved default is active today.'),
          heading('Default plan editor'),
          text(`Saved default: ${summary(saved)}`),
          TextInput({ label: 'Rounds (1–10)', value: String(draft.rounds), onChange: value => update({ rounds: Number(value) }) }),
          chips(draft.exercises.map((_, i) => String(i + 1)), String(index + 1), value => setView({ exerciseIndex: Number(value) - 1 })),
          text(`Exercise ${index + 1} of ${draft.exercises.length}`),
          chips(['lead', 'top-rope', 'boulder'], selected.discipline, discipline => {
            const system = systemsByDiscipline[discipline][0];
            edit({ discipline, system, grade: grades[system][0] });
          }),
          text('Grade scale'),
          chips(systemsByDiscipline[selected.discipline], selected.system, system => edit({ system, grade: grades[system][0] })),
          text(`Reference / onsight grade: ${selected.system} ${selected.grade}`),
          row([
            ...(gradeIndex > 0 ? [button('Easier reference', () => edit({ grade: scale[gradeIndex - 1] }))] : []),
            ...(gradeIndex < scale.length - 1 ? [button('Harder reference', () => edit({ grade: scale[gradeIndex + 1] }))] : []),
          ]),
          TextInput({ label: 'Grade offset (−10 to +10 rungs, 0 uses reference)', value: String(selected.offset), onChange: value => edit({ offset: Number(value) }) }),
          TextInput({ label: 'Repetitions (1–99)', value: String(selected.reps), onChange: value => edit({ reps: Number(value) }) }),
          TextInput({ label: 'Climb target seconds (0 count only, up to 3600)', value: String(selected.climbSeconds), onChange: value => edit({ climbSeconds: Number(value) }) }),
          TextInput({ label: 'Rest seconds (0–900)', value: String(selected.restSeconds), onChange: value => edit({ restSeconds: Number(value) }) }),
          row([
            ...(draft.exercises.length < 8 ? [button('Add exercise', () => { update({ exercises: [...draft.exercises, { ...selected }] }); setView({ exerciseIndex: draft.exercises.length }); })] : []),
            ...(draft.exercises.length > 1 ? [button('Remove exercise', () => { update({ exercises: draft.exercises.filter((_, i) => i !== index) }); setView({ exerciseIndex: Math.max(0, index - 1) }); })] : []),
          ]),
          text(`Resolved targets: ${resolved}`),
          text('Offsets move within the chosen scale and clamp at its ends. Reference grades stay unchanged.'),
          row([
            button('Save default', () => act(() => storage.setItem(planKey, JSON.stringify(validatePlan(draft))))),
            button('Clear default', () => act(() => storage.setItem(planKey, 'null'))),
          ]),
          heading('Calendar'),
          text('Schedule copies of the saved default on up to 16 local dates. Later default edits leave scheduled copies unchanged.'),
          TextInput({ label: 'Dates (YYYY-MM-DD, comma separated)', value: view.scheduleDates || '', onChange: scheduleDates => setView({ scheduleDates }) }),
          button('Schedule saved default', () => act(() => {
            if (!saved) throw new Error('Save a default plan first.');
            schedulePlan(storage, (view.scheduleDates || '').split(',').map(value => value.trim()), saved);
          })),
          ...scheduled.items.map(date => View({ style: { marginBottom: '12px' } }, [
            text(`${date} · ${summary(calendar[date])}`),
            button('Clear ' + date, () => act(() => clearScheduledPlan(storage, date))),
          ])),
          ...(!scheduled.items.length ? [text('No dated workouts.')] : []),
          scheduled.controls,
          text('On the watch, open Workout and tap Load workout to retrieve today’s scheduled plan or the saved default.'),
        ]);
      } else if (view.tab === 'Trends') {
        const stats = aggregate(history, view.period || 'all', view.mode || 'all');
        const days = paginate(Object.keys(stats.trend).sort().reverse(), 'trendPage');
        const analysis = analyze(stats.entries);
        const systems = Object.keys(analysis.pyramids);
        const scale = systems.includes(view.analysisScale) ? view.analysisScale : systems[0];
        const pyramid = paginate(analysis.pyramids[scale] || [], 'pyramidPage');
        const progression = paginate(analysis.progression[scale] || [], 'progressPage');
        const pyramidCounts = {};
        (analysis.pyramids[scale] || []).forEach(item => { pyramidCounts[item.grade] = item.count; });
        const record = (label, value, unit) => text(value ? `${label}: ${unit === 'time' ? duration(value.value) : `${value.value} ${unit}`} · ${value.day || localDay(value.at)}` : `${label}: No data`);
        content = card([
          heading('Trends'),
          chips(['week', 'month', 'year', 'all'], view.period || 'all', period => setView({ period, trendPage: 0 })),
          chips(['all', 'Indoor', 'Boulder', 'Outdoor'], view.mode || 'all', mode => setView({ mode, trendPage: 0 })),
          text(`${stats.entries.length} sessions · ${stats.sends} sends · ${sendRate(stats)} send rate`),
          text(volume(stats)),
          text(`${duration(stats.climbMs)} climbing · ${measure(stats.ascentM, 'm')} ascent`),
          text(`Session load: ${loadText(stats.sessionLoad)} · ${stats.ratedSessions} rated sessions`),
          text(loadExplanation),
          text('Send rate is sends per recorded attempt or pitch entry. Weeks begin Monday; dates use local time.'),
          text(`Onsights: ${analysis.attempts ? Math.round(analysis.onsights / analysis.attempts * 100) + '%' : '—'} · ${analysis.onsights} of ${analysis.attempts} recorded attempts/pitch entries`),
          text('Records and pyramids cover retained sessions within the selected period and mode. Each recorded entry counts once, including a linked-pitch entry.'),
          heading('Send-only grade pyramid'),
          chips(systems, scale, analysisScale => setView({ analysisScale, pyramidPage: 0, progressPage: 0 })),
          text(scale || 'No graded sends in this selection.'),
          ...bars(pyramidCounts, pyramid.items.map(item => item.grade)), pyramid.controls,
          heading('Redpoint personal bests'),
          text('Chronological improvements within this selection and scale.'),
          ...progression.items.map(item => text(`${localDay(item.at)} · ${scale} ${item.grade}`)),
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
          heading('Daily activity'),
          ...days.items.map(day => {
            const daily = stats.trend[day];
            return View({ style: { marginBottom: '12px' } }, [text(day), text(`${volume(daily)} · ${daily.sends} sends · ${sendRate(daily)}`), text(`${duration(daily.climbMs)} climbing · ${measure(daily.ascentM, 'm')} ascent`)]);
          }),
          days.controls,
        ]);
      } else {
        const selected = history.find(entry => entry.session.startedAt === view.selected);
        if (selected) {
          const session = selected.session;
          const totals = getTotals(session, session.finishedAt);
          const stats = aggregate([selected], 'all', 'all', session.finishedAt);
          const attempts = paginate(session.attempts, 'attemptPage');
          const longest = Math.max(1, ...session.attempts.map(a => a.duration || 0));
          const routePage = paginate(Object.keys(selected.routes).concat(session.attempts.map(a => String(a.routeIndex))).filter((key, index, keys) => keys.indexOf(key) === index), 'routePage');
          content = card([
            button('Back to logbook', () => setView({ selected: null })),
            heading(human(session.mode)), text(new Date(session.startedAt).toLocaleString()),
            text(session.mode === 'Outdoor' ? `${totals.routes} routes · ${totals.pitches} pitches · ${totals.sends} sends` : `${session.attempts.length} attempts · ${totals.sends} sends`),
            text(`Total ${duration(totals.totalDuration)} · climbing ${duration(totals.climb)} · rest ${duration(totals.rest)}`),
            text(`Approach ${duration(totals.approach)} · preparation ${duration(totals.prep)} · descent ${duration(totals.descent)}`),
            text(`Ascent ${measure(totals.ascentM, 'm')} · ${totals.falls} falls · longest fall ${measure(totals.maxFallM, 'm')}`),
            text(`HR average ${measure(totals.heartRateAvg, 'bpm')} · max ${measure(totals.heartRateMax, 'bpm')}`),
            heartGraph(session),
            button('Export FIT', () => setView({ exportSession: view.exportSession === session.startedAt ? null : session.startedAt })),
            ...(view.exportSession === session.startedAt ? [
              text('Copy this session JSON into the offline Crux FIT HTML tool to create FIT. No upload. This includes heart-rate and location data when recorded.'),
              TextInput({ label: 'Session JSON', multiline: true, value: JSON.stringify(session), onChange: () => {} }),
            ] : []),
            TextInput({ label: 'Effort (0–10)', value: selected.effort === undefined ? '' : String(selected.effort), onChange: value => act(() => setEffort(storage, session.startedAt, value)) }),
            text('Your perceived exertion for the whole session: 0 = no effort, 10 = maximal. Optional; leave blank to clear.'),
            button('Clear effort', () => act(() => setEffort(storage, session.startedAt, null))),
            text(`Session load: ${loadText(sessionLoad(selected))}`), text(loadExplanation),
            heading('Grades · all attempts'), ...bars(stats.grades),
            heading('Styles'), ...bars(stats.styles),
            text('Edit grades, styles and falls on the watch, then sync again.'),
            ...(['Outdoor', 'Boulder'].includes(session.mode) ? [
              ...(coordinates(session.gps?.start) ? [text(`Trailhead: ${coordinates(session.gps.start)}`)] : []),
              ...(session.gps?.pins || []).filter(point => coordinates(point)).map((point, index) => text(`Pin ${index + 1}: ${coordinates(point)}`)),
              ...(session.mode === 'Outdoor' ? [text('Naming a route with GPS makes it available for nearby matching on the watch.')] : []),
            ] : []),
            heading(session.mode === 'Outdoor' ? 'Pitch entries · in order' : 'Attempts · in order'),
            text('Bar length shows climbing duration relative to the longest entry.'),
            ...attempts.items.map((a, index) => View({ style: { borderTop: '1px solid #334455', paddingTop: '10px', marginTop: '10px' } }, [
              text(`${attempts.offset + index + 1}. ${selected.routes[a.routeIndex]?.name ?? a.routeName ?? `Route ${a.routeIndex}`}`),
              text(`${human(a.discipline)} · ${a.system || ''} ${a.grade || 'Ungraded'} · ${a.style}`),
              View({ style: { backgroundColor: '#304253', height: '8px', borderRadius: '4px' } }, [View({ style: { backgroundColor: '#b9f36b', height: '8px', borderRadius: '4px', width: `${Math.max(0, a.duration || 0) / longest * 100}%` } }, [])]),
              ...(session.mode === 'Outdoor' ? [text(`${a.pitchCount} pitches`)] : []),
              ...(['Outdoor', 'Boulder'].includes(session.mode) && coordinates(a.point) ? [text(`Route start: ${coordinates(a.point)}`)] : []),
              text(`${duration(a.duration)} · ascent ${measure(a.ascentM, 'm')} · ${a.falls || 0} falls · longest fall ${measure(a.maxFallM, 'm')}`),
              text(`HR average ${measure(a.avgHeartRate, 'bpm')} · max ${measure(a.maxHeartRate, 'bpm')}`),
            ])),
            attempts.controls,
            heading('Route names and notes'),
            ...routePage.items.map(key => {
              const routeIndex = Number(key);
              const attempt = session.attempts.find(a => a.routeIndex === routeIndex);
              const hardest = routeHardest(session, routeIndex);
              return View({ style: { marginBottom: '12px' } }, [
                text(`Route ${key}`),
                ...(session.mode === 'Outdoor' ? [text(`Hardest recorded: ${Object.keys(hardest).map(system => `${system} ${hardest[system]}`).join(' · ') || 'Ungraded'}`)] : []),
                TextInput({ label: 'Route name', value: selected.routes[key]?.name ?? attempt?.routeName ?? '', onChange: value => act(() => nameRoute(storage, session.startedAt, routeIndex, { name: value })) }),
                TextInput({ label: 'Route notes', value: selected.routes[key]?.notes || '', onChange: value => act(() => nameRoute(storage, session.startedAt, routeIndex, { notes: value })) }),
              ]);
            }),
            routePage.controls,
          ]);
        } else {
          const page = paginate(history, 'logPage');
          content = card([
            heading('Logbook'),
            ...page.items.map(({ session }) => button(`${new Date(session.startedAt).toLocaleString()} · ${human(session.mode)} · ${session.mode === 'Outdoor' ? `${getTotals(session, session.finishedAt).pitches} pitches` : `${session.attempts.length} attempts`}`, () => setView({ selected: session.startedAt, attemptPage: 0, routePage: 0 }))),
            ...(history.length ? [page.controls] : [text('Connect your watch to Zepp, finish a Crux session and sync it. Keep Zepp connected until the watch confirms the save.')]),
            text('The newest 100 sessions are stored on this phone. Older sessions and their route notes are removed as new sessions arrive.'),
          ]);
        }
      }
      return Section({ style: { backgroundColor: '#0b1420', padding: '16px' } }, [
        heading('CRUX'),
        chips(['Logbook', 'Trends', 'Workout', 'Areas'], view.tab || 'Logbook', tab => setView({ tab, selected: null })),
        ...(view.tab !== 'Areas' && storage.getItem(messageKey) ? [text(storage.getItem(messageKey))] : []),
        content,
      ]);
    } catch (error) {
      return Section({}, [text(`Cannot read phone data: ${error.message}. Your saved data has not been replaced.`)]);
    }
  },
});
