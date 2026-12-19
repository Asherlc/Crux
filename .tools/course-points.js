export function coursePoints(points, limit, keep = []) {
  const count = points.length;
  if (count <= limit) return Array.from({ length: count }, (_, index) => index);
  const selected = new Set([0, count - 1, ...keep]);
  const boundaries = [];
  const x = new Float64Array(count), y = new Float64Array(count), along = new Float64Array(count);
  const scale = Math.cos(points[0][1] * Math.PI / 180) * 111195;
  let knownStart = -1, missingStart = -1, missingKept = false, duplicateStart = -1, low = -1, high = -1;
  for (let index = 0; index < count; index++) {
    const point = points[index], height = point[2];
    x[index] = (point[0] - points[0][0]) * scale;
    y[index] = (point[1] - points[0][1]) * 111195;
    if (index) along[index] = along[index - 1] + Math.hypot(x[index] - x[index - 1], y[index] - y[index - 1]);
    const duplicate = index > 0 && Number.isFinite(height) && Number.isFinite(points[index - 1][2])
      && point[0] === points[index - 1][0] && point[1] === points[index - 1][1];
    if (duplicate && duplicateStart < 0) duplicateStart = index - 1;
    if (!duplicate && duplicateStart >= 0) {
      selected.add(duplicateStart);
      selected.add(index - 1);
      duplicateStart = -1;
    }
    if (Number.isFinite(height)) {
      if (knownStart < 0) knownStart = index;
      if (missingStart > 0 && !missingKept) selected.add(missingStart);
      missingStart = -1;
      missingKept = false;
      if (low < 0 || height < points[low][2]) low = index;
      if (high < 0 || height > points[high][2]) high = index;
    } else {
      if (knownStart >= 0) { boundaries.push(knownStart, index - 1); knownStart = -1; }
      if (missingStart < 0) missingStart = index;
      if (selected.has(index)) missingKept = true;
    }
  }
  if (knownStart >= 0) boundaries.push(knownStart, count - 1);
  if (duplicateStart >= 0) { selected.add(duplicateStart); selected.add(count - 1); }
  if (selected.size > limit) throw new Error('Too many elevation gap separators. Split the segment or ignore heights before reducing it.');
  for (const index of [high, low, ...boundaries]) {
    if (index >= 0 && selected.size < limit) selected.add(index);
  }

  // Cache each span's worst error. Splitting scans only its two new children.
  const span = (from, to) => {
    const dx = x[to] - x[from], dy = y[to] - y[from], length2 = dx * dx + dy * dy;
    const distance = along[to] - along[from];
    const first = points[from][2], last = points[to][2];
    const elevated = Number.isFinite(first) && Number.isFinite(last) && distance > 0;
    let error = 0, split = -1;
    for (let index = from + 1; index < to; index++) {
      const fraction = length2 ? Math.max(0, Math.min(1, ((x[index] - x[from]) * dx + (y[index] - y[from]) * dy) / length2)) : 0;
      const horizontal = Math.hypot(x[index] - x[from] - fraction * dx, y[index] - y[from] - fraction * dy);
      const vertical = elevated ? points[index][2] - (first + (last - first) * (along[index] - along[from]) / distance) : 0;
      const deviation = Math.hypot(horizontal, vertical);
      if (deviation > error) { error = deviation; split = index; }
    }
    return { from, to, error, split };
  };
  const fixed = Array.from(selected).sort((a, b) => a - b);
  const spans = [];
  for (let index = 1; index < fixed.length; index++) spans.push(span(fixed[index - 1], fixed[index]));
  while (selected.size < limit) {
    let best = -1;
    for (let index = 0; index < spans.length; index++) {
      if (spans[index].error > 0.1 && (best < 0 || spans[index].error > spans[best].error)) best = index;
    }
    if (best < 0) break;
    const { from, to, split } = spans[best];
    selected.add(split);
    spans.splice(best, 1, span(from, split), span(split, to));
  }
  return Array.from(selected).sort((a, b) => a - b);
}
