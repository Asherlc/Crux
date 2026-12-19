import test from 'node:test';
import assert from 'node:assert/strict';
import { getTimes } from 'suncalc';
import { daylight } from '../common/daylight.js';

const point = Object.freeze({ lat: 40, lon: -105 });
const now = Date.UTC(2026, 5, 21, 10);
const event = getTimes(new Date(now), point.lat, point.lon, 0, 0).sunrise.getTime();

test('next sunrise at the June solstice, civil twilight and exact transition', () => {
  const cache = {};
  const result = daylight(point, now, cache);
  assert.equal(result.sunNext, 'Sunrise in 1h 32m');
  assert.ok(Math.abs(event - Date.UTC(2026, 5, 21, 11, 32)) < 120000);
  for (const key of ['dawn', 'dusk', 'sunrise', 'sunset']) assert.match(result[key], /^\d\d-\d\d \d\d:\d\d$/);
  assert.equal(daylight(point, event - 1, cache).sunNext, 'Sunrise in 1m');
  assert.match(daylight(point, event, cache).sunNext, /^Sunset in /);
  assert.notEqual(daylight(point, event, cache).sunrise, result.sunrise);
});

test('one location cache survives nearby polls and switches on move and UTC rollover', () => {
  const cache = {};
  const first = daylight(point, now, cache), original = cache.times;
  first.sunNext = 'modified';
  assert.notEqual(daylight({ ...point, lat: 40.0001 }, now, cache).sunNext, first.sunNext);
  assert.equal(cache.times, original);
  const moved = {lat: -18, lon: 179.99};
  for (const t of [now, now + 86400000]) {
    const old = cache.times;
    assert.deepEqual(daylight(moved, t, cache), daylight(moved, t));
    assert.notEqual(old, cache.times);
  }
});

test('dateline, winter and summer polar absence, invalid point or time', () => {
  for (const lon of [-180, 180]) {
    assert.match(daylight({lat: 1, lon}, Date.UTC(2026, 2, 8, 23, 59)).sunNext, /^Sunset in /);
  }
  for (const lat of [89, -89]) {
    const result = daylight({lat, lon: 10}, now);
    assert.deepEqual(result, { sunNext: 'None in 48h', sunrise: '—', sunset: '—', dawn: '—', dusk: '—' });
  }
  for (const p of [null, {}, {lat: 0, lon: 0}, {lat: 91, lon: 2}]) assert.equal(daylight(p, now), null);
  for (const t of [NaN, Infinity, null, 1e17]) assert.equal(daylight(point, t), null);
});
