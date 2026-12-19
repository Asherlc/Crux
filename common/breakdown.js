import { gradeRank } from './grades.js';
import { styles } from './session.js';

export function gradeBreakdown(attempts) {
  if (!Array.isArray(attempts)) return [];
  const scales = new Map();
  for (const attempt of attempts) {
    if (!attempt || typeof attempt !== 'object' || Array.isArray(attempt)) continue;
    const system = typeof attempt.system === 'string' && attempt.system.trim() ? attempt.system : 'Unspecified';
    const grade = typeof attempt.grade === 'string' && attempt.grade.trim() ? attempt.grade : 'Ungraded';
    if (!scales.has(system)) scales.set(system, new Map());
    const grades = scales.get(system);
    if (!grades.has(grade)) grades.set(grade, {
      rank: gradeRank(system, grade), index: grades.size,
      row: { system, grade, attempts: 0, sends: 0, styles: {} }
    });
    const row = grades.get(grade).row;
    row.attempts++;
    if (styles.includes(attempt.style)) {
      row.styles[attempt.style] = (row.styles[attempt.style] || 0) + 1;
      if (attempt.style !== 'Attempt') row.sends++;
    }
  }
  const result = [];
  for (const grades of scales.values()) {
    const rows = Array.from(grades.values());
    rows.sort((a, b) => {
      if ((a.row.grade === 'Ungraded') !== (b.row.grade === 'Ungraded')) return a.row.grade === 'Ungraded' ? 1 : -1;
      const left = a.rank < 0 ? Number.MAX_SAFE_INTEGER : a.rank;
      const right = b.rank < 0 ? Number.MAX_SAFE_INTEGER : b.rank;
      return left - right || a.index - b.index;
    });
    result.push(...rows.map(value => value.row));
  }
  return result;
}
