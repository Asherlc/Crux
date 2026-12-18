import { HeartRate, Barometer, Time, Vibrator } from '@zos/sensor';
import { getSettings } from '@zos/display';
import { getScene, SCENE_AOD } from '@zos/app';
import { readFileSync, writeFileSync } from '@zos/fs';
import { exit } from '@zos/app-service';
import { recordPressure } from '../common/pressure.js';

let heart;
let barometer;
let time;
let checkpoint;
let active = false;
let lastAt = 0;
let heartRate = null;
let altitude = null;
let heartAt = 0;
let altitudeAt = 0;
let pressure = null;
let pressureAt = 0;
let pressureEnabled = false;
let pressureSession;
let vibrator;

function flush() {
  if (!active || !checkpoint) return;
  try {
    if (getSettings().screen.status !== 2 && getScene() !== SCENE_AOD) return;
    writeFileSync({ path: 'data://background.json', data: JSON.stringify(checkpoint), options: { encoding: 'utf8' } });
  } catch (_) {}
}
function collect() {
  if (!active) return;
  const now = Date.now();
  if (now - checkpoint.from >= 86400000 || now < checkpoint.from) {
    flush();
    cleanup();
    exit();
    return true;
  }
  if (now - heartAt > 15000 || now < heartAt) heartRate = null;
  if (now - altitudeAt > 15000 || now < altitudeAt) altitude = null;
  if (now - pressureAt > 15000 || now < pressureAt) pressure = null;
  if ((now - lastAt >= 15000 || (pressure !== null && now > lastAt)) &&
      (heartRate !== null || altitude !== null || pressure !== null)) {
    // A recent sensor event must not starve minute pressure checkpoints or
    // double-count its HR when the minute arrives less than 15 seconds later.
    const row = now - lastAt < 15000 ? [now, null, null] : [now, heartRate, altitude];
    if (pressure !== null) row.push(pressure);
    checkpoint.samples.push(row);
    if (checkpoint.samples.length > 1440) checkpoint.samples.shift();
    lastAt = now;
    heartRate = null;
    altitude = null;
    pressure = null;
    flush();
    return true;
  }
  return false;
}
function pollHeart() {
  if (!active) return;
  try {
    const value = heart.getCurrent();
    if (Number.isFinite(value) && value >= 1 && value <= 254) {
      heartRate = value;
      heartAt = Date.now();
    }
  } catch (_) {}
}
function pollAltitude() {
  if (!active) return;
  try {
    const value = barometer.getAltitude();
    if (Number.isFinite(value) && value >= -500 && value <= 9000) {
      altitude = value;
      altitudeAt = Date.now();
    }
  } catch (_) {}
}
function onHeart() { pollHeart(); collect(); }
function onAltitude() { pollAltitude(); collect(); }
function onMinute() {
  if (!active) return;
  // Poll independently: these sensors may not emit change events in a service.
  heartRate = null;
  altitude = null;
  pollHeart();
  pollAltitude();
  pressure = null;
  if (pressureEnabled) {
    try {
      const value = barometer.getAirPressure();
      if (Number.isFinite(value) && value >= 100 && value <= 1200) {
        pressure = value;
        pressureAt = Date.now();
      }
    } catch (_) {}
  }
  if (pressureEnabled && recordPressure(pressureSession, Date.now(), pressure)) {
    // The default vibration is finite; no timer or notification is needed.
    try { if (vibrator) vibrator.start(); } catch (_) {}
  }
  if (!collect()) flush();
}
function cleanup() {
  active = false;
  try { if (heart) heart.offCurrentChange(onHeart); } catch (_) {}
  try { if (barometer) barometer.offChange(onAltitude); } catch (_) {}
  try { if (vibrator) vibrator.stop(); } catch (_) {}
  // Time has no documented unsubscribe; active guards its callback until exit.
}
AppService({
  onInit(param) {
    try {
      const data = JSON.parse(param);
      if (!Number.isFinite(data.startedAt) || !Number.isFinite(data.from) ||
          data.from < data.startedAt || data.from > Date.now() || Date.now() - data.from >= 86400000) throw new Error('Invalid session');
      checkpoint = { startedAt: data.startedAt, from: data.from, samples: [] };
      try {
        const raw = readFileSync({ path: 'data://background.json', options: { encoding: 'utf8' } });
        const saved = typeof raw === 'string' && raw.length <= 100000 ? JSON.parse(raw) : null;
        if (saved && saved.startedAt === data.startedAt && saved.from === data.from &&
            Array.isArray(saved.samples) && saved.samples.length <= 1440) {
          let previous = data.from;
          const valid = saved.samples.every(row => {
            if (!Array.isArray(row) || !Number.isFinite(row[0]) || row[0] <= previous || row[0] > Date.now()) return false;
            previous = row[0];
            return (row[1] === null || (Number.isFinite(row[1]) && row[1] > 0 && row[1] <= 254)) &&
              (row[2] === null || (Number.isFinite(row[2]) && row[2] >= -500 && row[2] <= 9000));
          });
          if (valid) checkpoint = saved;
        }
      } catch (_) {}
      lastAt = checkpoint.samples.length ? checkpoint.samples[checkpoint.samples.length - 1][0] : data.from;
      heartRate = null;
      altitude = null;
      active = true;
      pressure = null;
      pressureEnabled = data.pressureAlert === true;
      pressureSession = { mode: 'Outdoor', pressureAlert: pressureEnabled, phase: 'rest',
        startedAt: data.startedAt, pressure: data.pressure };
      // Rebuild silently so a service restart does not repeat a prior crossing.
      if (pressureEnabled) {
        for (const row of checkpoint.samples) {
          if (row[0] >= Date.now() - 10800000 && Number.isFinite(row[3]) &&
              (!pressureSession.pressure || !Number.isFinite(pressureSession.pressure.lastAt) || row[0] > pressureSession.pressure.lastAt)) {
            recordPressure(pressureSession, row[0], row[3]);
          }
        }
      }
      vibrator = undefined;
      if (pressureEnabled) { try { vibrator = new Vibrator(); } catch (_) {} }
      heart = undefined;
      barometer = undefined;
      try { heart = new HeartRate(); heart.onCurrentChange(onHeart); } catch (_) {}
      try { barometer = new Barometer(); barometer.onChange(onAltitude); } catch (_) {}
      try { time = new Time(); time.onPerMinute(onMinute); } catch (_) {}
    } catch (_) { cleanup(); exit(); }
  },
  onDestroy() { flush(); cleanup(); }
});
