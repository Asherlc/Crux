import { getTimes } from 'suncalc';
import { validFix } from './outdoor.js';

const DAY = 86400000;
const events = ['sunrise', 'sunset', 'dawn', 'dusk'];
const pad = n => n < 10 ? '0' + n : String(n);

function clock(at) {
  if (!Number.isFinite(at)) return '—';
  const date = new Date(at);
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// UTC days cover the full 48-hour window independently of device zone and DST.
// The optional cache belongs to one watch Data session. Never cache a countdown.
export function daylight(point, now, cache = {}) {
  if (!validFix(point) || !Number.isFinite(now) || Math.abs(now) > 8640000000000000 - 3 * DAY) return null;
  const day = Math.floor(now / DAY);
  const key = `${day}/${Math.round(point.lat * 1000)}/${Math.round(point.lon * 1000)}`;
  if (cache.key !== key) {
    const times = [];
    try {
      for (let i = 0; i < 3; i++) {
        const noon = new Date((day + i + 0.5) * DAY);
        const solar = getTimes(noon, point.lat, point.lon, 0, 0);
        times.push(events.map(event => solar[event] ? solar[event].getTime() : null));
      }
    } catch (_) { return null; }
    cache.times = times;
    cache.key = key;
  }
  const next = events.map((_, i) => {
    for (const row of cache.times) {
      if (row[i] !== null && row[i] > now && row[i] <= now + 2 * DAY) return row[i];
    }
    return Infinity;
  });
  const [rise, set] = next;
  const minutes = Math.ceil((Math.min(rise, set) - now) / 60000);
  let sunNext = 'None in 48h';
  if (Number.isFinite(minutes)) {
    const duration = minutes < 60 ? minutes + 'm' : Math.floor(minutes / 60) + 'h ' + pad(minutes % 60) + 'm';
    sunNext = (rise < set ? 'Sunrise' : 'Sunset') + ' in ' + duration;
  }
  return { sunNext, sunrise: clock(rise), sunset: clock(set), dawn: clock(next[2]), dusk: clock(next[3]) };
}
