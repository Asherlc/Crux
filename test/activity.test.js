import test from 'node:test';
import assert from 'node:assert/strict';
import { activityFields, shortcutActions, validateActivity, activityKey, readActivity } from '../common/activity.js';
import { dataViews } from '../common/data-view.js';
import { createSession } from '../common/session.js';

const defaults = () => ({ pages: [], autoScroll: 0, alerts: { lowHr: 0, highHr: 0, timeMinutes: 0, distanceM: 0, ascentM: 0 } });

test('field ids have stable legacy order and labels match the existing data pool', () => {
  assert.deepEqual(activityFields.map(field => field.id), [
    'time', 'day', 'active', 'climb', 'rest', 'routes', 'currentRoute', 'lastRoute', 'currentHR', 'lastHR', 'sessionHR', 'ascent',
    'nowAscent', 'falls', 'altitude', 'distance', 'phaseGain', 'phaseLoss', 'phase', 'gpsFixes', 'battery', 'skin', 'skinRange',
    'calories', 'load', 'hr', 'grade', 'elapsed', 'phaseTime', 'pitches', 'sends', 'nowFalls', 'maxFall', 'nowMaxFall',
    'lastAscent', 'lastLoss', 'totalLoss', 'avgHR', 'maxHR', 'zone', 'approach', 'descent', 'vertSpeed', 'nativeDistance', 'speed', 'avgSpeed', 'zoneLoad'
  ]);
  assert.equal(new Set(activityFields.map(field => field.id)).size, 47);
  const data = { ...dataViews, session: createSession('Indoor', 0), dataState: { temperatures: [] } };
  const labels = data.customFieldPool(1000).map(value => value.split(':')[0]);
  assert.deepEqual(activityFields.slice(0, 27).map(field => field.label), labels.slice(0, 27));
  assert.equal(labels.at(-1), 'Zone load');
  assert.ok(activityFields.every(field => typeof field.label === 'string' && field.label.length && typeof field.group === 'string' && field.group.length));
  assert.ok(new Set(activityFields.map(field => field.group)).size <= 6);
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
  for (const field of activityFields) assert.deepEqual(validateActivity({ pages: [[field.id]] }).pages, [[field.id]]);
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
