import { openAssetsSync, readSync, closeSync, O_RDONLY } from '@zos/fs';
import { validFix, rangeTo } from './outdoor.js';
import { gradeRank } from './grades.js';

const radius = 150;
const degrees = 180 / Math.PI;
const cellKey = point => (Math.floor(point.lat * 100) + 9000) * 36000 + Math.floor(point.lon * 100) + 18000;
const text = (value, required) => typeof value === 'string' && value.length <= 120 &&
  (!required || value.trim().length > 0) && !/[\x00-\x1f\x7f]/.test(value);
function damaged() { throw new Error('Offline route book damaged or unavailable'); }
function read(fd, position, length) {
  const buffer = new ArrayBuffer(length);
  if (readSync({ fd, buffer, options: { position, length, offset: 0 } }) !== length) damaged();
  return buffer;
}
function ascii(buffer) {
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i++) if (bytes[i] > 127) damaged();
  let result = '';
  for (let i = 0; i < bytes.length; i += 256) result += String.fromCharCode.apply(null, bytes.subarray(i, i + 256));
  return result;
}

export function nearbyBook(point) {
  if (!validFix(point)) return [];
  const angle = radius / 6371000;
  const south = Math.max(0, point.lat - angle * degrees), north = Math.min(75, point.lat + angle * degrees);
  if (south > north) return [];
  const spread = Math.asin(Math.sin(angle) / Math.cos(point.lat / degrees)) * degrees;
  const lon = point.lon === 180 ? -180 : point.lon;
  const west = lon - spread, east = lon + spread;
  const windows = [[Math.max(-180, west), Math.min(-40, east)]];
  if (east > 180) windows.push([-180, Math.min(-40, east - 360)]);
  const keys = [];
  for (const [left, right] of windows) {
    if (left > right) continue;
    for (let lat = Math.floor(south * 100); lat <= Math.floor(north * 100); lat++) {
      for (let lon = Math.floor(left * 100); lon <= Math.floor(right * 100); lon++) keys.push((lat + 9000) * 36000 + lon + 18000);
    }
  }
  if (!keys.length) return [];
  const fd = openAssetsSync({ path: 'raw/openbeta.dat', flag: O_RDONLY });
  if (!(fd !== null && typeof fd === 'object') && !(Number.isInteger(fd) && fd >= 0)) damaged();
  try {
    const header = new DataView(read(fd, 0, 8));
    if (header.getUint32(0, true) !== 0x31585243) damaged();
    const count = header.getUint32(4, true);
    if (count > 12000) damaged();
    const index = new DataView(read(fd, 8, (count + 1) * 8));
    const keyAt = i => index.getUint32(i * 8, true);
    const offsetAt = i => index.getUint32(i * 8 + 4, true);
    const start = 8 + index.byteLength, end = offsetAt(count);
    if (offsetAt(0) !== start || keyAt(count) !== 0xffffffff ||
        end < start + count * 2 || end > start + count * 65536) damaged();
    const hits = [], ranks = new Map();
    for (const key of keys) {
      let low = 0, high = count;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (keyAt(mid) < key) low = mid + 1;
        else high = mid;
      }
      if (low === count || keyAt(low) !== key) continue;
      const from = offsetAt(low), to = offsetAt(low + 1), length = to - from;
      if ((low > 0 && (keyAt(low - 1) >= key || offsetAt(low - 1) >= from)) || key >= keyAt(low + 1) ||
          from < start || to > end || length < 2 || length > 65536) damaged();
      const groups = JSON.parse(ascii(read(fd, from, length)));
      if (!Array.isArray(groups) || !groups.length) damaged();
      for (const group of groups) {
        if (!Array.isArray(group) || group.length !== 4) damaged();
        const [lat, lon, location, routes] = group, fix = { lat, lon };
        if (!validFix(fix) || lat < 0 || lat > 75 || lon < -180 || lon > -40 || cellKey(fix) !== key ||
            !text(location, false) || !Array.isArray(routes) || !routes.length) damaged();
        const metres = rangeTo(point, fix).metres;
        if (metres > radius) continue;
        for (const route of routes) {
          if (!Array.isArray(route) || route.length !== 2 || !text(route[0], true)) damaged();
          const grade = route[1];
          if (!ranks.has(grade)) ranks.set(grade, gradeRank('YDS', grade));
          if (ranks.get(grade) < 0) damaged();
          hits.push({ name: route[0], grade, point: { lat, lon }, location, metres });
        }
      }
    }
    return hits.sort((a, b) => ranks.get(b.grade) - ranks.get(a.grade) || a.metres - b.metres ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  } finally {
    if (closeSync({ fd }) !== 0) damaged();
  }
}
