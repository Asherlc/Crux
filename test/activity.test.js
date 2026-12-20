import test from 'node:test';
import assert from 'node:assert/strict';
import { activityFields, shortcutActions, backActions, controlDefaults, profileZoneRange, validateActivity, activityKey, readActivity } from '../common/activity.js';
import { dataViews } from '../common/data-view.js';
import { createSession } from '../common/session.js';

const defaults = () => ({ pages: [], autoScroll: 0, alerts: { lowHr: 0, highHr: 0, timeMinutes: 0, distanceM: 0, ascentM: 0 } });

test('field ids have stable legacy order and labels match the existing data pool', () => {
  assert.equal(activityFields.find(field => field.id === 'distance').label, 'Route distance');
  assert.deepEqual(activityFields.slice(0, 47).map(field => field.id), [
    'time', 'day', 'active', 'climb', 'rest', 'routes', 'currentRoute', 'lastRoute', 'currentHR', 'lastHR', 'sessionHR', 'ascent',
    'nowAscent', 'falls', 'altitude', 'distance', 'phaseGain', 'phaseLoss', 'phase', 'gpsFixes', 'battery', 'skin', 'skinRange',
    'calories', 'load', 'hr', 'grade', 'elapsed', 'phaseTime', 'pitches', 'sends', 'nowFalls', 'maxFall', 'nowMaxFall',
    'lastAscent', 'lastLoss', 'totalLoss', 'avgHR', 'maxHR', 'zone', 'approach', 'descent', 'vertSpeed', 'nativeDistance', 'speed', 'avgSpeed', 'zoneLoad'
  ]);
  assert.equal(new Set(activityFields.map(field => field.id)).size, 52);
  const data = { ...dataViews, session: createSession('Indoor', 0), dataState: { temperatures: [] } };
  const labels = data.customFieldPool(1000).map(value => value.split(':')[0]);
  assert.deepEqual(activityFields.slice(0, 27).map(field => field.label), labels.slice(0, 27));
  assert.equal(labels.at(-1), 'Zone load');
  assert.ok(activityFields.every(field => typeof field.label === 'string' && field.label.length && typeof field.group === 'string' && field.group.length));
  assert.ok(new Set(activityFields.slice(0, 47).map(field => field.group)).size <= 6);
  assert.deepEqual(activityFields.slice(47).map(field => field.id), ['sunNext', 'sunrise', 'sunset', 'dawn', 'dusk']);
});

test('profiles default all missing properties and return fresh canonical objects', () => {
  const first = validateActivity({}); const second = validateActivity({});
  assert.deepEqual(first, defaults());
  first.pages.push(['hr']); first.alerts.lowHr = 80;
  assert.deepEqual(second, defaults());
  const input = { pages: [['hr', 'grade'], ['phaseTime']], autoScroll: 5, alerts: { highHr: 180 } };
  const result = validateActivity(input);
  assert.deepEqual(result, { pages: [['hr', 'grade'], ['phaseTime']], autoScroll: 5, alerts: { ...defaults().alerts, highHr: 180 } });
  result.pages[0][0] = 'day'; result.alerts.highHr = 170;
  assert.deepEqual(input.pages, [['hr', 'grade'], ['phaseTime']]); assert.equal(input.alerts.highHr, 180);
  assert.deepEqual(validateActivity(Object.create(null)), defaults());
});

test('zero to six pages each support one to six known field ids', () => {
  assert.deepEqual(validateActivity({ pages: [] }).pages, []);
  const max = Array.from({ length: 6 }, () => ['time', 'day', 'hr', 'grade', 'phase', 'speed']);
  assert.deepEqual(validateActivity({ pages: max }).pages, max);
  for (const field of activityFields.filter(field => field.group !== 'Mountain')) assert.deepEqual(validateActivity({ pages: [[field.id]] }).pages, ['approach', 'descent'].includes(field.id) ? [] : [[field.id]]);
  assert.deepEqual(validateActivity({ pages: [['hr', 'hr']] }).pages, [['hr', 'hr']]);
  for (const pages of [null, {}, 'hr', Array(7).fill(['hr']), [[]], [Array(7).fill('hr')], [['unknown']], [[25]], [['HR']], [null], ['hr'], Array(1), [Array(1)]]) {
    assert.throws(() => validateActivity({ pages }), /page|field/i);
  }
});

test('auto scroll accepts only the enumerated integer seconds', () => {
  for (const autoScroll of [0, 3, 5, 10, 15, 30]) assert.equal(validateActivity({ autoScroll }).autoScroll, autoScroll);
  for (const autoScroll of [-1, 1, 2, 4, 6, 60, 3.1, '5', true, null, NaN, Infinity]) assert.throws(() => validateActivity({ autoScroll }), /Auto scroll/);
});

test('alerts enforce integer unit bounds with zero disabled and independent missing defaults', () => {
  for (const [key, min, max] of [['lowHr', 30, 240], ['highHr', 30, 240], ['timeMinutes', 1, 1440], ['distanceM', 1, 100000], ['ascentM', 1, 100000]]) {
    for (const value of [0, min, max]) assert.equal(validateActivity({ alerts: { [key]: value } }).alerts[key], value);
    for (const value of [-1, min > 1 ? min - 1 : 0.5, max + 1, min + 0.5, String(min), null, true, NaN, Infinity]) {
      assert.throws(() => validateActivity({ alerts: { [key]: value } }), new RegExp(key));
    }
  }
  assert.deepEqual(validateActivity({ alerts: { lowHr: 30, highHr: 240 } }).alerts, { ...defaults().alerts, lowHr: 30, highHr: 240 });
  for (const alerts of [{ lowHr: 100, highHr: 100 }, { lowHr: 180, highHr: 100 }]) assert.throws(() => validateActivity({ alerts }), /below/);
});

test('invalid shapes inherited profiles and arbitrary keys are rejected', () => {
  class Profile {}
  for (const value of [null, [], new Date(), new Profile(), 1, true, 'plain', Object.create({ pages: [['hr']] }),
    { extra: true }, { alerts: [] }, { alerts: null }, { alerts: new Date() }, { alerts: { unknown: 1 } },
    JSON.parse('{"__proto__":{}}'), { alerts: JSON.parse('{"constructor":{}}') }]) assert.throws(() => validateActivity(value), /plain object|unknown property/);
});

test('mode storage keys are exact and modes are validated before reading storage', () => {
  const seen = [];
  for (const mode of ['Indoor', 'Outdoor', 'Boulder']) {
    assert.equal(activityKey(mode), 'crux-activity-' + mode);
    assert.equal(readActivity({ getItem: key => { seen.push(key); return null; } }, mode), null);
  }
  assert.deepEqual(seen, ['crux-activity-Indoor', 'crux-activity-Outdoor', 'crux-activity-Boulder']);
  for (const mode of ['', 'outdoor', 'Running', null, {}, 0]) {
    assert.throws(() => activityKey(mode), /mode/);
    assert.throws(() => readActivity({ getItem: () => assert.fail('invalid mode reached storage') }, mode), /mode/);
  }
});

test('cached JSON profiles round trip and malformed caches throw instead of defaulting', () => {
  const stored = { pages: [['hr', 'grade']], autoScroll: 10, alerts: { lowHr: 80, highHr: 180, distanceM: 500 } };
  const cache = new Map([[activityKey('Outdoor'), JSON.stringify(stored)]]);
  const storage = { getItem: key => cache.get(key) };
  assert.equal(readActivity(storage, 'Indoor'), null);
  assert.deepEqual(readActivity(storage, 'Outdoor'), validateActivity(stored));
  const first = readActivity(storage, 'Outdoor'); first.pages[0][0] = 'time'; first.alerts.lowHr = 90;
  assert.deepEqual(readActivity(storage, 'Outdoor'), validateActivity(stored));
  for (const raw of ['', '{', 'null', '[]', '3', '{"pages":[[]]}', '{"alerts":{"lowHr":1e400}}', '{"constructor":{}}', '{} trailing', stored]) {
    cache.set(activityKey('Outdoor'), raw);
    assert.throws(() => readActivity(storage, 'Outdoor'));
  }
  assert.throws(() => readActivity({ getItem: () => { throw new Error('Storage unavailable'); } }, 'Outdoor'), /Storage unavailable/);
});


test('optional shortcuts validate every action and preserve legacy absence', () => {
  assert.deepEqual(shortcutActions, ['Default', 'Data', 'Compass', 'Map', 'Music', 'Off']);
  assert.deepEqual(validateActivity({}), defaults());
  assert.equal('shortcut' in validateActivity({}), false);
  assert.equal('shortcut' in validateActivity({ shortcut: undefined }), false);
  for (const shortcut of shortcutActions) {
    const profile = validateActivity({ pages: [['hr', 'grade']], shortcut });
    assert.equal(profile.shortcut, shortcut);
    assert.deepEqual(profile.pages, [['hr', 'grade']]);
    for (const mode of ['Indoor', 'Outdoor', 'Boulder']) {
      const stored = { getItem: key => key === activityKey(mode) ? JSON.stringify(profile) : null };
      assert.deepEqual(readActivity(stored, mode), profile);
    }
  }
  for (const shortcut of ['', 'data', 'Maps', 'GPS', 'Running', 0, false, null, [], {}]) {
    assert.throws(() => validateActivity({ shortcut }), /Shortcut/);
    assert.throws(() => readActivity({ getItem: () => JSON.stringify({ shortcut }) }, 'Outdoor'), /Shortcut/);
  }
  assert.throws(() => validateActivity({ shortcut: new String('Data') }), /Shortcut/);
  const explicitDefault = validateActivity({ shortcut: 'Default' });
  assert.deepEqual(explicitDefault, { ...defaults(), shortcut: 'Default' });
  assert.deepEqual(readActivity({ getItem: () => '{}' }, 'Indoor'), defaults());
});

test('optional user-supplied maximum HR preserves legacy absence and validates integer bounds', () => {
  assert.deepEqual(validateActivity({}), defaults());
  assert.equal(Object.hasOwn(validateActivity({ maxHr: undefined }), 'maxHr'), false);
  for (const maxHr of [100, 190, 240]) {
    const input = { pages: [['hr', 'zone']], autoScroll: 5, shortcut: 'Data', alerts: { highHr: 180 }, maxHr };
    const result = validateActivity(input);
    assert.equal(result.maxHr, maxHr);
    for (const mode of ['Indoor', 'Outdoor', 'Boulder']) assert.deepEqual(readActivity({ getItem: () => JSON.stringify(input) }, mode), result);
    assert.equal(result.shortcut, 'Data'); assert.equal(result.alerts.highHr, 180);
  }
  for (const maxHr of [0, 99, 241, 190.5, '190', null, true, NaN, Infinity, {}, []]) {
    assert.throws(() => validateActivity({ maxHr }), /Maximum HR/);
  }
  assert.throws(() => readActivity({ getItem: () => '{"maxHr":null}' }, 'Indoor'), /Maximum HR/);
});


test('optional controls preserve legacy absence, false values and independent fresh snapshots', () => {
  for (const value of [{}, { controls: undefined }, { controls: {} }]) assert.deepEqual(validateActivity(value), defaults());
  const controls = { auto: false, autoLock: false, autoPitchFinish: true, leadFalls: false,
    startPhase: 'approach', backClimb: 'Pin tools', backOther: 'Off' };
  const input = { pages: [['hr']], shortcut: 'Data', maxHr: 190, controls };
  const clean = validateActivity(input);
  assert.deepEqual(clean.controls, { auto: false, autoLock: false, autoPitchFinish: true, leadFalls: false, backClimb: 'Pin tools', backOther: 'Off' }); assert.notEqual(clean.controls, controls);
  for (const mode of ['Indoor', 'Outdoor', 'Boulder']) {
    const cached = readActivity({ getItem: () => JSON.stringify(input) }, mode);
    assert.deepEqual(cached.controls, clean.controls);
    cached.controls.startPhase = 'rest'; assert.equal(controls.startPhase, 'approach');
  }
  clean.controls.auto = true; assert.equal(controls.auto, false);
});

test('back actions and all control values validate strictly without consent or unrelated fields', () => {
  assert.deepEqual(backActions, ['Normal', 'Off', 'Climb', 'Transition', 'GPS pin', 'Pin tools', 'Record pitch', 'Edit last', 'Switch route']);
  for (const key of ['auto', 'autoLock', 'autoPitchFinish', 'leadFalls']) {
    for (const value of [true, false]) assert.equal(validateActivity({ controls: { [key]: value } }).controls[key], value);
    for (const value of [0, 1, 'false', null, undefined, {}, []]) assert.throws(() => validateActivity({ controls: { [key]: value } }), new RegExp(key));
  }
  for (const key of ['backClimb', 'backOther']) {
    for (const action of backActions) {
      assert.equal(validateActivity({ controls: { [key]: action } }).controls[key], action);
    }
    for (const value of ['', 'off', 'GPS', 'Map', true, 0, null, undefined]) assert.throws(() => validateActivity({ controls: { [key]: value } }), new RegExp(key));
  }
  for (const startPhase of ['rest', 'approach']) assert.equal(validateActivity({ controls: { startPhase } }).controls, undefined);
  for (const startPhase of ['climb', 'prep', 'descent', 'Rest', null, true, 0]) assert.throws(() => validateActivity({ controls: { startPhase } }), /startPhase/);
  for (const key of ['gpsEnabled', 'livePhone', 'liveMap', 'pressureAlert', 'pauseSync', 'shortcut', 'unknown']) {
    assert.throws(() => validateActivity({ controls: { [key]: true } }), /unknown property/);
  }
  for (const controls of [null, [], false, 'auto', new Date(), Object.create({ auto: true }),
    JSON.parse('{"__proto__":{}}'), JSON.parse('{"constructor":{}}')]) assert.throws(() => validateActivity({ controls }), /plain object|unknown property/);
});

test('control defaults filter actual session fields by mode and workout while preserving false', () => {
  const values = { auto: false, autoLock: false, autoPitchStart: true, autoPitchFinish: true, leadFalls: false,
    startPhase: 'approach', backClimb: 'Pin tools', backOther: 'Off', gpsEnabled: true,
    pauseSync: true, pressureAlert: true, livePhone: true, attempts: [], startedAt: 1234 };
  const before = JSON.stringify(values);
  assert.deepEqual(controlDefaults('Indoor', values), { auto: false, autoLock: false, leadFalls: false });
  assert.deepEqual(controlDefaults('Indoor', values, true), { auto: false, leadFalls: false });
  assert.deepEqual(controlDefaults('Boulder', values), { auto: false, autoLock: false });
  assert.deepEqual(controlDefaults('Boulder', values, true), { auto: false });
  assert.deepEqual(controlDefaults('Outdoor', values), { autoLock: false, autoPitchStart: true, autoPitchFinish: true, leadFalls: false,
    backClimb: 'Pin tools', backOther: 'Off' });
  assert.deepEqual(controlDefaults('Outdoor', values, true), { autoPitchStart: true, autoPitchFinish: true, leadFalls: false });
  assert.equal(JSON.stringify(values), before);
  const copied = controlDefaults('Outdoor', values); copied.leadFalls = true; assert.equal(values.leadFalls, false);
  for (const mode of ['Hangboard', 'outdoor', 'Running', '', null, undefined]) assert.deepEqual(controlDefaults(mode, values), {});
});

test('control defaults skip missing, malformed and inherited values without adding defaults', () => {
  for (const mode of ['Indoor', 'Boulder', 'Outdoor']) {
    for (const values of [undefined, null, {}, false, 3, 'bad', []]) assert.deepEqual(controlDefaults(mode, values), {});
    assert.deepEqual(controlDefaults(mode, Object.create({ auto: true, autoLock: true, backClimb: 'Normal' })), {});
  }
  const bad = { auto: 'true', autoLock: 0, autoPitchFinish: null, leadFalls: undefined,
    startPhase: 'descent', backClimb: 'Back', backOther: 1, mode: 'Outdoor' };
  assert.deepEqual(controlDefaults('Outdoor', bad), {}); assert.deepEqual(controlDefaults('Indoor', bad), {});
  assert.deepEqual(controlDefaults('Outdoor', { autoPitchFinish: false, startPhase: 'rest' }), { autoPitchFinish: false });
});


test('nutrition accepts every minute from 5 through 60 and legacy 90 while disabled stays absent', () => {
  for (const nutritionMinutes of [...Array.from({ length: 56 }, (_, i) => i + 5), 90]) {
    const profile = validateActivity({ alerts: { nutritionMinutes, lowHr: 80 } });
    assert.equal(profile.alerts.nutritionMinutes, nutritionMinutes);
    assert.equal(profile.alerts.lowHr, 80);
    assert.deepEqual(readActivity({ getItem: () => JSON.stringify(profile) }, 'Outdoor'), profile);
  }
  assert.deepEqual(validateActivity({ alerts: { nutritionMinutes: 0 } }), defaults());
  assert.deepEqual(validateActivity({ alerts: { nutritionMinutes: undefined } }), defaults());
  for (const nutritionMinutes of [-1, 1, 4, 61, 89, 91, 5.5, '5', null, true, NaN, Infinity, {}, []]) {
    assert.throws(() => validateActivity({ alerts: { nutritionMinutes } }), /nutritionMinutes/);
  }
});

test('legacy Lap and Phase menu defaults are stripped without losing other profile settings', () => {
  const input = { backOther: 'Lap', backClimb: 'Lap' };
  assert.deepEqual(controlDefaults('Outdoor', input), {});
  assert.deepEqual(validateActivity({ pages: [['grade', 'approach', 'descent']], controls: { startPhase: 'approach', backOther: 'Lap', autoPitchFinish: false } }),
    { pages: [['grade']], autoScroll: 0, alerts: { lowHr: 0, highHr: 0, timeMinutes: 0, distanceM: 0, ascentM: 0 }, controls: { autoPitchFinish: false } });
  assert.deepEqual(validateActivity({ controls: { backOther: 'Phase menu', backClimb: 'Edit last' } }).controls, { backClimb: 'Edit last' });
  assert.deepEqual(controlDefaults('Outdoor', input, true), {});
  assert.deepEqual(controlDefaults('Indoor', input), {});
  assert.deepEqual(controlDefaults('Boulder', input), {});
  assert.deepEqual(input, { backOther: 'Lap', backClimb: 'Lap' });
});


test('legacy Outdoor profiles drop removed rows and alert keys while preserving remaining native order', () => {
  const stored = JSON.stringify({ pages: [['hr', 'travelSpeed', 'grade'], ['lapTime'], ['phaseTime', 'prevHR']], alerts: {
    lowHr: 80, distanceM: 500, autoLapM: 'obsolete', lowSpeed: null, highCadence: {},
  } });
  const profile = readActivity({ getItem: () => stored }, 'Outdoor');
  assert.deepEqual(profile.pages, [['hr', 'grade'], ['phaseTime']]);
  assert.deepEqual(profile.alerts, { ...defaults().alerts, lowHr: 80, distanceM: 500 });
  assert.throws(() => validateActivity({ pages: [['unknown']] }), /Unknown activity field/);
});


test('zone profiles preserve defaults and use explicit maximum or reserve boundaries', () => {
  for (const value of [null, undefined, {}, { maxHr: undefined, restHr: undefined, zoneStarts: undefined }]) {
    assert.equal(profileZoneRange(value), null);
  }
  for (const [input, expected] of [
    [{ maxHr: 183 }, [92, 110, 128, 146, 165, 183]],
    [{ maxHr: 200, restHr: 60 }, [130, 144, 158, 172, 186, 200]],
    [{ maxHr: 100, restHr: 90 }, [95, 96, 97, 98, 99, 100]],
    [{ maxHr: 240, restHr: 30 }, [135, 156, 177, 198, 219, 240]],
  ]) {
    const before = JSON.stringify(input);
    assert.deepEqual(profileZoneRange(input), expected);
    assert.deepEqual(validateActivity(input), { ...defaults(), ...input });
    assert.equal(JSON.stringify(input), before);
  }
  const input = { zoneStarts: [30, 60, 120, 180, 240] };
  const range = profileZoneRange(input);
  const canonical = validateActivity(input);
  assert.deepEqual(range, [30, 60, 120, 180, 240, 254]);
  assert.deepEqual(readActivity({ getItem: () => JSON.stringify(canonical) }, 'Outdoor'), canonical);
  range[0] = 50; canonical.zoneStarts[0] = 40;
  assert.equal(input.zoneStarts[0], 30);
  assert.deepEqual(profileZoneRange(input), [30, 60, 120, 180, 240, 254]);
});

test('zone overrides reject malformed shapes, nulls, conflicts and sparse or unordered starts', () => {
  const sparse = [30, 60, , 180, 240];
  const inherited = [30, 60, , 180, 240];
  Object.setPrototypeOf(inherited, { 2: 120 });
  const invalid = [
    { restHr: 60 }, { maxHr: 100, restHr: 91 }, { maxHr: 200, restHr: 29 },
    { maxHr: 200, restHr: 121 }, { maxHr: 200, restHr: 60.5 },
    { maxHr: 200, restHr: '60' }, { maxHr: null }, { restHr: null }, { zoneStarts: null },
    { zoneStarts: [30, 60, 120, 180, 240], maxHr: 200 },
    { zoneStarts: [30, 60, 120, 180, 240], restHr: 60 },
    ...[[], [30, 60, 120, 180], sparse, inherited, [29, 60, 120, 180, 240],
      [30, 60, 120, 180, 241], [30, 60, 60, 180, 240], [30, 60, 120, 180, NaN],
      [30, 60, 120, 180, Infinity], [30, 60, 120, 180, '240'], [30, 60, 120, 180, 200.5]]
      .map(zoneStarts => ({ zoneStarts })),
    [], 1, 'profile', Object.create({ maxHr: 200 }),
  ];
  for (const input of invalid) {
    assert.throws(() => profileZoneRange(input), Error);
    assert.throws(() => validateActivity(input), Error);
  }
});


test('Indoor leadFalls keeps explicit true or false independent of Auto including Workout without manufacturing absence', () => {
  for (const workout of [false, true]) {
    for (const auto of [false, true]) {
      const missing = controlDefaults('Indoor', { auto }, workout);
      assert.deepEqual(missing, { auto });
      for (const leadFalls of [false, true]) {
        const input = { auto, leadFalls }, before = JSON.stringify(input);
        const profile = validateActivity({ controls: input });
        assert.deepEqual(controlDefaults('Indoor', profile.controls, workout), input);
        assert.equal(JSON.stringify(input), before);
        assert.deepEqual(controlDefaults('Boulder', profile.controls, workout), { auto });
      }
    }
  }
  assert.deepEqual(controlDefaults('Indoor', Object.create({ leadFalls: true })), {});
  assert.deepEqual(controlDefaults('Indoor', { leadFalls: null }), {});
});

test('sixth start requires five custom starts and a strict upper threshold', () => {
  const valid = { ...defaults(), zoneStarts: [90,110,130,150,170], zone6Start: 240 };
  assert.deepEqual(profileZoneRange(validateActivity(valid)), [90,110,130,150,170,240]);
  for (const zone6Start of [null, false, '185', 180.5, 170, 241]) {
    assert.throws(() => validateActivity({ ...valid, zone6Start }));
  }
  assert.throws(() => validateActivity({ ...defaults(), maxHr: 200, zone6Start: 185 }));
});
