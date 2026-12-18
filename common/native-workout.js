const fields = ['duration', 'calories', 'altitude', 'total_up_altitude'];
const interval = 5000;

function display(result, type) {
  if (!result || result.code !== 0 || typeof result.data !== 'string') return null;
  try {
    const rows = JSON.parse(result.data);
    const value = Array.isArray(rows) && rows[0] && rows[0][type];
    if (typeof value !== 'string') return null;
    const text = value.trim();
    if (!text || text.length > 80 || /[\x00-\x1f\x7f]/.test(text) || /^(nan|[+-]?infinity|null|undefined)$/i.test(text)) return null;
    return text;
  } catch (_) { return null; }
}

// Inject the native API only from the extension. No native module in normal Crux.
// Call poll(page) on foreground ticks. Call poll.reset(page) on EVERY pause,
// destroy, and session change, including a Crux session pause before resuming.
// page.alive and page.workoutForeground must both be true to accept data.
export function createNativeWorkout(getSportData, now = Date.now) {
  let owner = null;
  let session = null;
  let generation = 0;
  let lastPoll = null;
  function reset() {
    generation += 1;
    if (session) delete session.nativeWorkout;
    owner = null;
    session = null;
    // Keep the throttle across lifecycle changes: at most one batch per 5s.
  }
  function active(page) {
    return page && page.alive === true && page.workoutForeground === true && page.session &&
      page.session.phase !== 'paused' && page.session.phase !== 'finished';
  }
  function poll(page) {
    if (!active(page)) { reset(); return; }
    if (page !== owner || page.session !== session) {
      reset();
      owner = page;
      session = page.session;
      delete session.nativeWorkout;
    }
    const at = now();
    if (!Number.isFinite(at)) return;
    if (lastPoll !== null && at >= lastPoll && at - lastPoll < interval) return;
    lastPoll = at;
    const token = ++generation;
    const current = session;
    // Clear the previous batch even when the API fails or never calls back.
    current.nativeWorkout = {};
    fields.forEach(type => {
      try {
        getSportData({ type }, result => {
          if (generation !== token || page !== owner || page.session !== current || !active(page)) return;
          const text = display(result, type);
          if (text !== null) current.nativeWorkout[type] = text;
        });
      } catch (_) { /* An unavailable native field leaves no stale display. */ }
    });
  }
  poll.reset = reset;
  return poll;
}
