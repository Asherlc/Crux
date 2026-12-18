export function motionSample(window, kind, now, vector) {
  if (!Number.isFinite(now) || !vector || !Number.isFinite(vector.x) || !Number.isFinite(vector.y) ||
      !Number.isFinite(vector.z) || (Number.isFinite(window.after) && now <= window.after)) return;
  let sample = window[kind];
  if (sample && now <= sample.at) return;
  const magnitude = Math.sqrt(vector.x ** 2 + vector.y ** 2 + vector.z ** 2);
  const value = kind === 'accel' ? Math.abs(magnitude / 980.665 - 1) : magnitude;
  if (!sample) sample = window[kind] = { peak: value, peakAt: now, impactAt: null };
  if (now - sample.peakAt > 2000 || value >= sample.peak) { sample.peak = value; sample.peakAt = now; }
  sample.at = now;
  if (kind === 'accel' && magnitude / 980.665 > 2) sample.impactAt = now;
}

export function consumeMotion(window, now) {
  if (!Number.isFinite(now) || (Number.isFinite(window.after) && now <= window.after)) return undefined;
  const accel = window.accel;
  const gyro = window.gyro;
  const fresh = sample => sample && now >= sample.at && now - sample.at <= 2000 &&
    now >= sample.peakAt && now - sample.peakAt <= 2000;
  const result = fresh(accel) && fresh(gyro) ? { accel: accel.peak, gyro: gyro.peak,
    impact: Number.isFinite(accel.impactAt) && now >= accel.impactAt && now - accel.impactAt <= 2000 } : undefined;
  window.accel = null;
  window.gyro = null;
  window.after = now;
  return result;
}
