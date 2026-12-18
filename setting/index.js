import { grades, systemsByDiscipline } from '../common/grades.js';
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
const bars = values => {
  const maximum = Math.max(1, ...Object.keys(values).map(key => values[key]));
  return Object.keys(values).map(key => View({ style: { marginBottom: '10px' } }, [
    text(`${key} · ${values[key]}`),
    View({ style: { backgroundColor: '#304253', borderRadius: '4px', height: '8px' } }, [
      View({ style: { backgroundColor: '#b9f36b', borderRadius: '4px', height: '8px', width: `${values[key] / maximum * 100}%` } }, []),
    ]),
  ]));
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
      if (view.tab === 'Workout') {
        const saved = readPlan(storage);
        const draft = JSON.parse(storage.getItem(draftKey) || 'null') || saved || { discipline: 'lead', system: 'YDS', grade: '5.9', reps: 5, restSeconds: 120 };
        const update = changes => storage.setItem(draftKey, JSON.stringify({ ...draft, ...changes }));
        const scale = grades[draft.system];
        const gradeIndex = Math.max(0, scale.indexOf(draft.grade));
        content = card([
          heading('Workout'),
          chips(['lead', 'top-rope', 'boulder'], draft.discipline, discipline => {
            const system = systemsByDiscipline[discipline][0];
            update({ discipline, system, grade: grades[system][0] });
          }),
          text('Grade scale'),
          chips(systemsByDiscipline[draft.discipline], draft.system, system => update({ system, grade: grades[system][0] })),
          text(`Target grade: ${draft.system} ${draft.grade}`),
          row([
            ...(gradeIndex > 0 ? [button('Easier grade', () => update({ grade: scale[gradeIndex - 1] }))] : []),
            ...(gradeIndex < scale.length - 1 ? [button('Harder grade', () => update({ grade: scale[gradeIndex + 1] }))] : []),
          ]),
          TextInput({ label: 'Repetitions (1–99)', value: String(draft.reps), onChange: value => update({ reps: Number(value) }) }),
          TextInput({ label: 'Rest between climbs (0–900 seconds)', value: String(draft.restSeconds), onChange: value => update({ restSeconds: Number(value) }) }),
          row([
            button('Save plan', () => act(() => storage.setItem(planKey, JSON.stringify(validatePlan(draft))))),
            button('Clear plan', () => act(() => storage.setItem(planKey, 'null'))),
          ]),
          text(saved ? `Saved: ${saved.reps} × ${saved.system} ${saved.grade} · ${human(saved.discipline)} · ${saved.restSeconds}s rest` : 'No saved plan.'),
          text('On the watch, open Workout and tap Load workout to retrieve your saved plan.'),
        ]);
      } else if (view.tab === 'Trends') {
        const stats = aggregate(history, view.period || 'all', view.mode || 'all');
        const days = paginate(Object.keys(stats.trend).sort().reverse(), 'trendPage');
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
        chips(['Logbook', 'Trends', 'Workout'], view.tab || 'Logbook', tab => setView({ tab, selected: null })),
        ...(storage.getItem(messageKey) ? [text(storage.getItem(messageKey))] : []),
        content,
      ]);
    } catch (error) {
      return Section({}, [text(`Cannot read phone data: ${error.message}. Your saved data has not been replaced.`)]);
    }
  },
});
