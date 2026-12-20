const finite = (value, min = -Infinity, max = Infinity) => Number.isFinite(value) && value >= min && value <= max;
const nullable = value => Number.isFinite(value) ? value : null;

export function motionValues(motion) {
  const m = motion || {};
  const distance = finite(m.distanceM, 0) && finite(m.speedMs, Number.MIN_VALUE);
  return {
    speed: distance ? nullable(m.distanceM / m.speedMs * 3600) : null,
    pace: distance && m.distanceM > 0 ? nullable(m.speedMs / m.distanceM) : null,
    cadence: finite(m.cadenceSteps, 0) && finite(m.cadenceMs, Number.MIN_VALUE) ? nullable(m.cadenceSteps / m.cadenceMs * 60000) : null,
    stride: finite(m.strideM, 0) && finite(m.strideSteps, Number.MIN_VALUE) ? nullable(m.strideM / m.strideSteps) : null,
    vertical: finite(m.verticalM) && finite(m.verticalMs, Number.MIN_VALUE) ? nullable(m.verticalM / m.verticalMs * 3600000) : null,
    maxSpeed: finite(m.maxSpeed, 0) ? m.maxSpeed : null,
  };
}
