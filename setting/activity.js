import { activityFields, activityKey, readActivity, validateActivity, shortcutActions, backActions, controlDefaults, profileZoneRange } from '../common/activity.js';

const stateKey = 'crux-activity-editor';
const modes = ['Indoor', 'Boulder', 'Outdoor'];
const draftKey = mode => 'crux-activity-draft-' + mode;
const mountainFields = [
  ['autoLapM', 'Auto lap (m, 100–100000, 0 off)'],
  ['lowSpeed', 'Low speed (km/h, 1–60, 0 off)'], ['highSpeed', 'High speed (km/h, 1–60, 0 off)'],
  ['lowCadence', 'Low cadence (steps/min, 1–300, 0 off)'], ['highCadence', 'High cadence (steps/min, 1–300, 0 off)'],
];
const alertFields = [
  ['lowHr', 'Low HR (bpm, 30–240, 0 off)'], ['highHr', 'High HR (bpm, 30–240, 0 off)'],
  ['timeMinutes', 'Time interval (minutes, 1–1440, 0 off)'], ['distanceM', 'Distance interval (m, 1–100000, 0 off)'], ['ascentM', 'Ascent interval (m, 1–100000, 0 off)'],
];
const nutritionField = ['nutritionMinutes', 'Nutrition interval (minutes, 5–60 or 90, 0 off)'];
const text = value => Text({ style: { color: '#dce5ef', fontSize: '14px', lineHeight: '1.6' } }, [String(value)]);
const title = value => Text({ style: { color: '#b9f36b', fontSize: '20px', marginBottom: '12px' } }, [value]);
const row = children => View({ style: { display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' } }, children);
const button = (label, onClick) => Button({ label, color: 'primary', onClick });

function zoneValues(draft) {
  const integer = (value, label, required = false) => {
    if (typeof value !== 'string') return value;
    if (!/^\d+$/.test(value)) {
      if (value === '' && !required) return undefined;
      const hint = required || label === 'Zone 6 start' ? '.' : label === 'Resting HR' ? ', or blank for the maximum-only model.' : ', or blank to use watch zones.';
      throw Error(label + ' requires decimal digits only' + hint);
    }
    return Number(value);
  };
  return { zone6Start: integer(draft.zone6Start, 'Zone 6 start'), maxHr: integer(draft.maxHr, 'Maximum HR'), restHr: integer(draft.restHr, 'Resting HR'),
    zoneStarts: Array.isArray(draft.zoneStarts) ? draft.zoneStarts.map((value, i) => integer(value, `Zone ${i + 1} start`, true)) : draft.zoneStarts };
}

function readState(storage) {
  let value;
  try { value = JSON.parse(storage.getItem(stateKey) || '{}'); } catch (_) {}
  if (!value || typeof value !== 'object' || Array.isArray(value) || (value.mode !== undefined && !modes.includes(value.mode))) value = {};
  return { ...value, mode: value.mode || 'Indoor' };
}

export function activityView(storage) {
  const state = readState(storage), mode = state.mode;
  const zoneRevision = state.zoneRevision || 0;
  const setState = (changes, latest = readState(storage)) => {
    if (latest.mode === mode) storage.setItem(stateKey, JSON.stringify({ ...latest, ...changes }));
  };
  const act = action => {
    try {
      const latest = readState(storage);
      if (latest.mode !== mode) return;
      action(latest);
    } catch (error) { setState({ message: error.message || String(error) }); }
  };
  const choices = (values, selected, onChange) => row(values.map(value => button((value === selected ? '✓ ' : '') + value, () => onChange(value))));
  const reset = state.confirmReset ? [
    text(`Reset ${mode} only? This removes its saved phone profile and draft. Other modes are kept.`),
    button('Confirm reset ' + mode, () => act(latest => {
      if (!latest.confirmReset) return;
      storage.removeItem(activityKey(mode)); storage.removeItem(draftKey(mode));
      setState({ confirmReset: false, page: 0, field: 0, message: `${mode} reset. Load phone on the watch to use its defaults.`, thresholdOpen: false, thresholdInput: '', zoneRevision: (latest.zoneRevision || 0) + 1 }, latest);
    })),
    button('Cancel reset', () => setState({ confirmReset: false })),
  ] : [button('Reset ' + mode, () => setState({ confirmReset: true, message: '' }))];
  const header = [
    title('Watch display'),
    choices(modes, mode, mode => act(latest => {
      if ((latest.zoneRevision || 0) !== zoneRevision) return;
      setState({ mode, page: 0, field: 0, section: 'Pages', controlField: null, confirmReset: false, message: '', thresholdOpen: false, thresholdInput: '', zoneRevision: (latest.zoneRevision || 0) + 1 }, latest);
    })),
    text('Drafts stay separate for each mode. Save explicitly, then on the watch open Display > Load phone. Outdoor nutrition also updates the current session.'),
    text(state.message || ''),
  ];
  let draft;
  let saved;
  let savedError = '';
  try { saved = readActivity(storage, mode); } catch (error) { savedError = error.message; }
  try {
    const raw = storage.getItem(draftKey(mode));
    if (!raw && savedError) throw new Error(savedError);
    draft = raw ? JSON.parse(raw) : saved || validateActivity({});
    if (!draft || !Array.isArray(draft.pages) || draft.pages.length > 6 || draft.pages.some(page => !Array.isArray(page) || page.length < 1 || page.length > 6 || page.some(id => !activityFields.some(field => field.id === id)))) throw new Error('Invalid display draft pages');
    if (!draft.alerts || typeof draft.alerts !== 'object') throw new Error('Invalid display draft alerts');
  } catch (error) {
    return View({}, [...header, text('Cannot read this mode’s profile or draft. ' + error.message),
      button('Start new draft', () => act(latest => {
        if ((latest.zoneRevision || 0) !== zoneRevision) return;
        storage.setItem(draftKey(mode), JSON.stringify(validateActivity({})));
        setState({ message: 'New draft started. Saved profile is unchanged until Save.', page: 0, field: 0, thresholdOpen: false, thresholdInput: '', zoneRevision: (latest.zoneRevision || 0) + 1 }, latest);
      })), ...reset,
    ]);
  }
  const update = (changes, latestState = readState(storage)) => {
    if (latestState.mode !== mode) return;
    const latest = JSON.parse(storage.getItem(draftKey(mode)) || 'null') || draft;
    storage.setItem(draftKey(mode), JSON.stringify({ ...latest, ...changes }));
    setState({ message: 'Draft only · Save to apply.', confirmReset: false }, latestState);
  };
  const custom = draft.zoneStarts !== undefined;
  const changeZones = action => act(latestState => {
    if (latestState.section !== 'Options' || (latestState.zoneRevision || 0) !== zoneRevision) return;
    const latest = JSON.parse(storage.getItem(draftKey(mode)) || 'null') || draft;
    if ((latest.zoneStarts !== undefined) !== custom) return;
    action(latest, latestState);
  });
  const switchZones = target => changeZones((latest, latestState) => {
    let starts;
    if (target === 'custom') {
      let range = null;
      try { range = profileZoneRange(zoneValues(latest)); } catch (_) {}
      starts = range ? range.slice(0, 5).map(String) : Array(5).fill('');
    }
    update({ maxHr: undefined, restHr: undefined, zone6Start: undefined, zoneStarts: starts }, { ...latestState, thresholdOpen: false, thresholdInput: '', zoneRevision: (latestState.zoneRevision || 0) + 1 });
  });
  const pageIndex = Math.max(0, Math.min(state.page || 0, draft.pages.length - 1));
  const fields = draft.pages[pageIndex] || [];
  const fieldIndex = Math.max(0, Math.min(state.field || 0, fields.length - 1));
  const label = id => activityFields.find(field => field.id === id)?.label || id;
  const updatePage = next => update({ pages: draft.pages.map((page, index) => index === pageIndex ? next : page) });
  let body;
  if (state.section === 'Climbing defaults') {
    const controls = controlDefaults(mode, draft.controls);
    const fields = mode === 'Outdoor' ? [
      ['autoLock', 'Auto lock'], ['autoPitchFinish', 'Pitch finish'], ['leadFalls', 'Lead falls'],
      ['startPhase', 'Starting phase'], ['backClimb', 'Climbing BACK'], ['backOther', 'Other phases BACK'],
    ] : [['auto', 'Auto detection'], ['autoLock', 'Auto lock'], ...(mode === 'Indoor' ? [['leadFalls', 'Lead falls']] : [])];
    const values = field => field.startsWith('back') ? ['Watch default', ...backActions.filter(action => field !== 'backClimb' || action !== 'Lap')] : field === 'startPhase' ? ['Watch default', 'Rest', 'Approach'] : ['Watch default', 'On', 'Off'];
    const label = field => controls[field] === undefined ? 'Watch default' : typeof controls[field] === 'boolean' ? controls[field] ? 'On' : 'Off' : field === 'startPhase' ? controls[field] === 'rest' ? 'Rest' : 'Approach' : controls[field];
    body = [
      title('Climbing defaults'),
      text('Optional starting settings for this mode. Watch default leaves a setting unspecified. Save, then use Display > Load phone on the watch.'),
      text('Auto lock engages after 10 seconds. Auto lock and BACK choices apply to standalone sessions only.'),
      ...(mode === 'Outdoor' ? [
        text('Normal passes BACK to the system. Off disables the shortcut. GPS pin drops a pin directly and Pin tools opens its picker.'),
        text('Lap marks Approach / Descent. Transition advances on a known guide.'),
        text('Record pitch starts the next pitch. Edit last edits the latest completed pitch without changing the current one.'),
      ] : [text('Auto detection uses motion estimates. Review detected climbs and use Manual when needed.')]),
      ...(mode === 'Indoor' ? [text('Lead climbs only. Watch default follows Auto. On also records fall estimates with manual starts and finishes.')] : []),
      ...fields.flatMap(([field, name]) => [
        button(`${name} · ${label(field)}`, () => setState({ controlField: state.controlField === field ? null : field })),
        ...(state.controlField === field ? [choices(values(field), label(field), value => act(latestState => {
          if (latestState.section !== 'Climbing defaults' || latestState.controlField !== field) return;
          const latest = JSON.parse(storage.getItem(draftKey(mode)) || 'null') || draft;
          const next = controlDefaults(mode, latest.controls);
          if (value === 'Watch default') delete next[field];
          else next[field] = field.startsWith('back') ? value : field === 'startPhase' ? value.toLowerCase() : value === 'On';
          update({ controls: Object.keys(next).length ? next : undefined }, { ...latestState, controlField: null });
        }))] : []),
      ]),
    ];
  } else if (state.section === 'Options') {
    let model = 'Watch zones';
    if (custom) model = 'Custom starts';
    else if (draft.restHr !== undefined && draft.restHr !== '') model = 'HR reserve';
    else if (draft.maxHr !== undefined && draft.maxHr !== '') model = 'Maximum HR percentages';
    let zonePreview;
    try {
      const raw = zoneValues(draft);
      const range = profileZoneRange(raw);
      zonePreview = range ? `Zone starts · ${range.slice(0, raw.zone6Start === undefined ? 5 : 6).join(' · ')} bpm` : 'Use watch-provided zones when available.';
    } catch (error) { zonePreview = 'Zone preview unavailable · ' + error.message; }
    body = [
      title('Scroll and alerts'),
      text('Auto-scroll interval in seconds. 0 keeps pages manual.'),
      choices(['0', '3', '5', '10', '15', '30'], String(draft.autoScroll), value => update({ autoScroll: Number(value) })),
      text('All alerts are opt-in. Use 0 to turn one off. When both HR thresholds are enabled, low must be less than high.'),
      ...(mode === 'Outdoor' ? [...alertFields, nutritionField] : alertFields).map(([id, label]) => TextInput({ label, value: String(draft.alerts[id] ?? ''), onChange: value => update({ alerts: { ...draft.alerts, [id]: value } }) })),
      ...(mode === 'Outdoor' ? [text('Nutrition reminders use active session time. 0 turns them off. Choose any minute from 5 to 60, or 90.')] : []),
      ...(mode === 'Outdoor' ? [
        title('Mountain alerts'),
        text('Only Mountain Approach and Descent use these settings. Auto lap records distance laps. Speed and cadence alerts require recorded measurements. These are independent of the distance notification above. Use 0 or blank to disable. Enabled low thresholds must be below high thresholds.'),
        ...mountainFields.map(([id, label]) => TextInput({ label, value: String(draft.alerts[id] ?? ''), onChange: value => update({ alerts: { ...draft.alerts, [id]: value } }) })),
      ] : []),
      title('Heart-rate zones'),
      text(`Model · ${model}`),
      ...(custom ? [
        text('Enter five or six increasing starts from 30–240 bpm. Zone 5 stays open-ended if Zone 6 is blank. Load combines zones 5 and 6.'),
        ...Array.from({ length: 5 }, (_, index) => TextInput({ label: `Zone ${index + 1} start (bpm)`, value: String(draft.zoneStarts?.[index] ?? ''),
          onChange: value => changeZones((latest, latestState) => {
            const starts = Array.from({ length: 5 }, (_, i) => latest.zoneStarts?.[i] ?? '');
            starts[index] = String(value); update({ zoneStarts: starts }, latestState);
          }) })),
        TextInput({ label: 'Zone 6 start (bpm, optional)', value: String(draft.zone6Start ?? ''),
          onChange: value => changeZones((_, latestState) => update({ zone6Start: String(value) }, latestState)) }),
        button(state.thresholdOpen ? 'Close threshold calculator' : 'Use lactate threshold', () => changeZones((_, latest) =>
          setState({ thresholdOpen: !latest.thresholdOpen, thresholdInput: '', zoneRevision: zoneRevision + 1 }, latest))),
        ...(state.thresholdOpen ? [
          text('Use your measured threshold and five or six increasing percentages from your training plan. Separate numbers with spaces. Review the rounded bpm values before saving.'),
          TextInput({ label: 'Threshold bpm, then zone percentages', value: state.thresholdInput || '',
            onChange: value => changeZones((_, latest) => setState({ thresholdInput: String(value).slice(0, 64) }, latest)) }),
          button('Calculate starts', () => changeZones((_, latest) => {
            const parts = (latest.thresholdInput || '').trim().split(/\s+/);
            const [threshold, ...percent] = parts.map(Number);
            if (!/^[0-9]+$/.test(parts[0]) || threshold < 30 || threshold > 240 || ![5, 6].includes(percent.length)
                || !parts.slice(1).every(value => /^\d+(?:\.\d+)?$/.test(value))) {
              throw Error('Enter a threshold of 30–240 bpm followed by five or six percentages.');
            }
            const starts = percent.map(value => Math.round(threshold * value / 100));
            const values = { zoneStarts: starts.slice(0, 5), zone6Start: starts[5] };
            profileZoneRange(values);
            update(values, { ...latest, thresholdOpen: false, thresholdInput: '', zoneRevision: zoneRevision + 1 });
          })),
        ] : []),
        button('Maximum / resting HR', () => switchZones('manual')),
      ] : [
        TextInput({ label: 'Maximum HR (bpm, 100–240, blank uses watch zones)', value: String(draft.maxHr ?? ''),
          onChange: value => changeZones((_, latestState) => update({ maxHr: String(value) }, latestState)) }),
        TextInput({ label: 'Resting HR (bpm)', value: String(draft.restHr ?? ''),
          onChange: value => changeZones((_, latestState) => update({ restHr: String(value) }, latestState)) }),
        text('Optional, supplied by you for this mode. Five HR zones start at 50%, 60%, 70%, 80% and 90% of this maximum. No age estimate is made.'),
        text('Resting HR is optional, 30–120 bpm and at least 10 below maximum. Blank resting HR keeps the maximum-only model. Otherwise percentages use HR reserve plus resting HR.'),
        button('Custom zones', () => switchZones('custom')),
      ]),
      text(zonePreview),
      button('Use watch zones', () => switchZones('watch')),
      title('Native watch shortcut'),
      choices(shortcutActions.filter(action => mode !== 'Indoor' || action !== 'Map'), draft.shortcut || 'Default', action => update({ shortcut: action === 'Default' ? undefined : action })),
      text('Requires a supported shortcut key on the normal app live page. BACK, SELECT and tracking shortcuts keep their existing actions.'),
      text('Map opens the Maps menu in Outdoor or Bouldering without enabling GPS. Music asks for confirmation before opening the watch Music app and may interrupt tracking.'),
    ];
  } else if (state.section === 'Fields' && fields.length) {
    const available = activityFields.filter(field => mode === 'Outdoor' ||
      (field.group !== 'Mountain' && (field.group !== 'Daylight' || mode === 'Boulder')));
    const groups = [...new Set(available.map(field => field.group))];
    const currentGroup = available.find(field => field.id === fields[fieldIndex])?.group || groups[0];
    const group = groups.includes(state.group) ? state.group : currentGroup;
    const groupPage = Math.max(0, Math.min(state.groupPage || 0, Math.ceil(groups.length / 6) - 1));
    const options = available.filter(field => field.group === group);
    const pickerPage = Math.max(0, Math.min(state.pickerPage || 0, Math.ceil(options.length / 6) - 1));
    body = [
      title(`Page ${pageIndex + 1} · field ${fieldIndex + 1}`), text('Current field · ' + label(fields[fieldIndex])),
      text('Choose a field group'),
      choices(groups.slice(groupPage * 6, groupPage * 6 + 6), group, group => setState({ group, pickerPage: 0 })),
      row([
        ...(groupPage > 0 ? [button('Previous groups', () => setState({ groupPage: groupPage - 1 }))] : []),
        ...(groupPage * 6 + 6 < groups.length ? [button('More groups', () => setState({ groupPage: groupPage + 1 }))] : []),
      ]),
      text(group),
      ...options.slice(pickerPage * 6, pickerPage * 6 + 6).map(field => button('Use ' + field.label, () => {
        updatePage(fields.map((id, index) => index === fieldIndex ? field.id : id));
        setState({ section: 'Pages', message: 'Draft only · Save to apply.', confirmReset: false });
      })),
      row([
        ...(pickerPage > 0 ? [button('Previous fields', () => setState({ pickerPage: pickerPage - 1 }))] : []),
        ...(pickerPage * 6 + 6 < options.length ? [button('More fields', () => setState({ pickerPage: pickerPage + 1 }))] : []),
      ]),
      button('Back to pages', () => setState({ section: 'Pages' })),
    ];
  } else {
    const move = delta => {
      const pages = draft.pages.slice();
      [pages[pageIndex], pages[pageIndex + delta]] = [pages[pageIndex + delta], pages[pageIndex]];
      update({ pages }); setState({ page: pageIndex + delta, field: 0, message: 'Draft only · Save to apply.' });
    };
    body = [
      title('Activity pages'),
      text(`${draft.pages.length}/6 custom pages. Leave the list empty to keep the watch’s built-in display.`),
      choices(draft.pages.map((_, index) => String(index + 1)), String(pageIndex + 1), value => setState({ page: Number(value) - 1, field: 0 })),
      ...(fields.length ? [
        title(`Page ${pageIndex + 1} preview`),
        View({ style: { display: 'flex', flexDirection: 'column', backgroundColor: '#0b1420', borderRadius: '12px', padding: '12px' } }, fields.map(id => View({ style: { width: '100%', padding: '8px', boxSizing: 'border-box' } }, [text(label(id)), text('—')]))),
        text('Layout preview. Values come from the watch while tracking.'),
        text('Vertical speed, Speed, Avg speed and Native distance require Crux Workout focus.'),
        text('Fields on this page'),
        choices(['1', '2', '3', '4', '5', '6'], String(fields.length), value => updatePage(Array.from({ length: Number(value) }, (_, index) => fields[index] || 'hr'))),
        ...fields.map((id, index) => button(`Edit field ${index + 1} · ${label(id)}`, () => setState({ field: index, section: 'Fields', group: null, groupPage: 0, pickerPage: 0 }))),
      ] : []),
      row([
        ...(draft.pages.length < 6 ? [button('Add page', () => {
          update({ pages: [...draft.pages, ['hr']] }); setState({ page: draft.pages.length, field: 0, message: 'Draft only · Save to apply.' });
        })] : []),
        ...(pageIndex > 0 ? [button('Move page earlier', () => move(-1))] : []),
        ...(pageIndex + 1 < draft.pages.length ? [button('Move page later', () => move(1))] : []),
        ...(fields.length ? [button('Remove page', () => {
          update({ pages: draft.pages.filter((_, index) => index !== pageIndex) }); setState({ page: Math.max(0, pageIndex - 1), field: 0, message: 'Draft only · Save to apply.' });
        })] : []),
      ]),
    ];
  }
  return View({}, [...header,
    ...(savedError ? [text('Saved profile is invalid. ' + savedError + '. Save a valid draft to replace it, or Reset this mode.')] : []),
    text(saved ? `${saved.pages.length} custom pages saved for ${mode}.` : `No phone profile saved for ${mode}.`),
    choices(['Pages', 'Options', 'Climbing defaults'], ['Options', 'Climbing defaults'].includes(state.section) ? state.section : 'Pages', section => setState({ section, controlField: null })),
    ...body,
    button('Save ' + mode, () => act(latestState => {
      if ((latestState.zoneRevision || 0) !== zoneRevision) return;
      const pending = JSON.parse(storage.getItem(draftKey(mode)) || 'null') || draft;
      const alerts = { ...pending.alerts };
      [...alertFields, nutritionField, ...mountainFields].forEach(([id, label]) => {
        const raw = alerts[id];
        if (typeof raw === 'string') {
          if (raw !== '' && !/^\d+$/.test(raw)) throw new Error(label + ' requires decimal digits only, or blank for off.');
          alerts[id] = raw === '' ? 0 : Number(raw);
        }
      });
      if (mode === 'Indoor' && pending.shortcut === 'Map') throw new Error('Map shortcut is available only in Outdoor or Bouldering.');
      const profile = validateActivity({ ...pending, alerts, ...zoneValues(pending) });
      storage.setItem(activityKey(mode), JSON.stringify(profile));
      storage.setItem(draftKey(mode), JSON.stringify(profile));
      setState({ message: `${mode} saved. On the watch use Display > Load phone.`, confirmReset: false });
    })), ...reset,
  ]);
}
