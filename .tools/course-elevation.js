// Planned course elevations only. Never fill missing heights or process activity traces.
function smoothSpan(points, start, end) {
  if (end - start < 2) return;
  const first = points[start][2], last = points[end][2];
  const up = last >= first;
  const low = Math.min(first, last), high = Math.max(first, last);
  const clamp = value => Math.max(low, Math.min(high, value));
  const suffix = [];
  let extreme = clamp(last);
  for (let i = end; i >= start; i--) {
    const value = clamp(points[i][2]);
    extreme = up ? Math.min(extreme, value) : Math.max(extreme, value);
    suffix[i - start] = extreme;
  }
  extreme = clamp(first);
  for (let i = start + 1; i < end; i++) {
    const original = points[i][2], value = clamp(original);
    extreme = up ? Math.max(extreme, value) : Math.min(extreme, value);
    const other = suffix[i - start];
    const minimum = Math.min(extreme, other), maximum = Math.max(extreme, other);
    // Envelope bounds keep rounding monotone and preserve measured decimal limits.
    const midpoint = minimum + (maximum - minimum) / 2;
    const adjusted = Math.max(minimum, Math.min(maximum, Math.round(midpoint * 10) / 10));
    if (extreme === other) points[i][2] = extreme;
    else if (adjusted !== original) points[i][2] = adjusted;
  }
}

function smoothRun(points, start, end) {
  if (end - start < 2) return;
  const turns = [start];
  let low = start, high = start, first = start, last = start, direction = 0;
  for (let i = start + 1; i <= end; i++) {
    const height = points[i][2];
    if (!direction) {
      if (height < points[low][2]) low = i;
      if (height > points[high][2]) high = i;
      if (height - points[low][2] >= 5) { direction = 1; first = last = i; }
      else if (points[high][2] - height >= 5) { direction = -1; first = last = i; }
    } else {
      const change = (height - points[first][2]) * direction;
      if (change > 0) first = last = i;
      else if (change === 0) last = i;
      else if (change <= -5) {
        // Retain both edges of flat crests/valleys for reverse symmetry.
        if (first > turns[turns.length - 1]) turns.push(first);
        if (last > turns[turns.length - 1]) turns.push(last);
        direction = -direction;
        first = last = i;
      }
    }
  }
  if (end > turns[turns.length - 1]) turns.push(end);
  for (let i = 1; i < turns.length; i++) smoothSpan(points, turns[i - 1], turns[i]);
}

export function smoothElevations(points) {
  if (!Array.isArray(points) || points.length > 100000) throw new Error('Course needs an array of up to 100000 points');
  const result = points.map(point => [point[0], point[1], Number.isFinite(point[2]) ? point[2] : null]);
  let start = 0;
  for (let i = 0; i < result.length; i++) {
    const point = result[i];
    if (point[2] === null) {
      smoothRun(result, start, i - 1);
      start = i + 1;
    } else if (i > start && point[0] === result[i - 1][0] && point[1] === result[i - 1][1]) {
      smoothRun(result, start, i - 1);
      start = i;
    }
  }
  smoothRun(result, start, result.length - 1);
  return result;
}
