export const MAX_JSON = 16 * 1024 * 1024;
function check(ok, message) { if (!ok) throw new Error(message); }
const object = value => value && typeof value === "object" && !Array.isArray(value);

export function bulkSessions(payload) {
  check(object(payload) && Object.keys(payload).length === 1 && Array.isArray(payload.sessions), "Bulk JSON must contain only a sessions array");
  check(payload.sessions.length >= 1 && payload.sessions.length <= 100, "Choose 1–100 sessions");
  check(new TextEncoder().encode(JSON.stringify(payload)).byteLength <= MAX_JSON, "Bulk JSON exceeds 16 MiB");
  return payload.sessions;
}
