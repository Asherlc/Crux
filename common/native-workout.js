const fields = ['duration', 'calories', 'altitude', 'total_up_altitude', 'distance', 'speed', 'avg_speed', 'vertical_speed'];
const interval = 5000;
const navigationLifetime = 15000;
const turns = ['Slight right', 'Right', 'Sharp right', 'U-turn right', 'U-turn', 'U-turn left', 'Sharp left', 'Left', 'Slight left'];
const flag = value => value === true || value === false || value === 0 || value === 1;
// Distances beyond the Earth circumference are not credible live guidance.
const validDistance = value => Number.isFinite(value) && value >= 0 && value <= 40075000;
const metres = value => value < 1000 ? Math.round(value) + ' m' : (value / 1000).toFixed(1) + ' km';

function navigation(info, hasTurn, onCourse) {
  const hasRemaining = validDistance(info.remainDistance);
  const hasYaw = validDistance(info.yawDistance);
  const offCourse = info.isYaw === true || info.isYaw === 1;
  const locatedOnCourse = onCourse && (hasTurn || hasRemaining || hasYaw);
  const result = {
    turn: hasTurn ? turns[info.turnType - 1] + ' in ' + metres(info.turnDistance) : '—',
    remaining: hasRemaining ? metres(info.remainDistance) + ' remaining' : '—',
    course: offCourse ? 'Off course' + (hasYaw ? ' ' + metres(info.yawDistance) : '') : locatedOnCourse ? 'On course' : '—'
  };
  return result.turn === '—' && result.remaining === '—' && result.course === '—' ? null : result;
}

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
  let navigationAt = null;
  let turnCue = null;
  function reset(page) {
    generation += 1;
    if (session) delete session.nativeWorkout;
    if (owner) owner.nativeNavigation = null;
    if (page) page.nativeNavigation = null;
    navigationAt = null;
    turnCue = null;
    owner = null;
    session = null;
    // Keep the throttle across lifecycle changes: at most one batch per 5s.
  }
  function active(page) {
    return page && page.alive === true && page.workoutForeground === true && page.session &&
      page.session.phase !== 'paused' && page.session.phase !== 'finished';
  }
  function poll(page) {
    if (!active(page)) { reset(page); return; }
    if (page !== owner || page.session !== session) {
      reset(page);
      owner = page;
      session = page.session;
      delete session.nativeWorkout;
    }
    const at = now();
    if (!Number.isFinite(at)) { page.nativeNavigation = null; navigationAt = null; turnCue = null; return; }
    if (navigationAt !== null && (at < navigationAt || at - navigationAt >= navigationLifetime)) {
      page.nativeNavigation = null;
      navigationAt = null;
      turnCue = null;
    }
    if (lastPoll !== null && at >= lastPoll && at - lastPoll < interval) return;
    lastPoll = at;
    const token = ++generation;
    const current = session;
    // Clear the previous batch even when the API fails or never calls back.
    current.nativeWorkout = {};
    try {
      const workout = page.dataSensors && page.dataSensors.Workout;
      const info = workout && typeof workout.getWorkoutTrackNavInfo === 'function' ? workout.getWorkoutTrackNavInfo() : null;
      if (generation === token && page === owner && page.session === current && active(page)) {
        if (!info || typeof info !== 'object' || Array.isArray(info) || !flag(info.update)) {
          page.nativeNavigation = null;
          navigationAt = null;
        } else if (info.update) {
          const hasTurn = Number.isInteger(info.turnType) && info.turnType >= 1 && info.turnType <= turns.length && validDistance(info.turnDistance);
          const onCourse = info.isYaw === false || info.isYaw === 0;
          page.nativeNavigation = navigation(info, hasTurn, onCourse);
          navigationAt = page.nativeNavigation ? at : null;
          if (hasTurn && onCourse) {
            if (info.turnDistance >= 60) turnCue = null;
            else if (info.turnDistance <= 40) {
              const cue = info.turnType <= 3 ? 'turn-right' : info.turnType <= 6 ? 'turn-around' : 'turn-left';
              const changed = cue !== turnCue;
              // Muted or locally suppressed turns are still consumed, never replayed.
              turnCue = cue;
              if (changed && ['Outdoor', 'Boulder'].includes(current.mode) && page.voiceLanguage &&
                  !page.mapFollowing && !page.mapTarget && !page.backgroundRequest && !page.backgroundLeaving &&
                  !Number.isFinite(current.backgroundAt) && typeof page.speakAlert === 'function') {
                try { page.speakAlert(cue); } catch (_) {}
              }
            }
          }
        }
      }
    } catch (_) { page.nativeNavigation = null; navigationAt = null; }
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
  // Native widgets render live values only. Never infer or save training effect.
  // The caller owns page clearing, title, selection and controls.
  poll.drawEffect = (page, ui) => {
    if (!active(page) || page.view !== 'data' || typeof page.text !== 'function') return false;
    const rows = [['Aerobic TE', 'OTHER_AEROBIC_TE'], ['Anaerobic TE', 'OTHER_ANAEROBIC_TE'], ['Training load', 'OTHER_TRAIN_LOAD']];
    rows.forEach((row, index) => {
      const y = 88 + index * 86;
      page.text(row[0], y, 18, 0x94a3b8);
      try {
        const type = ui && ui.widget && ui.widget.SPORT_DATA;
        const category = ui && ui.edit_widget_group_type && ui.edit_widget_group_type.SPORTS;
        const data = ui && ui.sport_data && ui.sport_data[row[1]];
        if (![type, category, data].every(value => Number.isInteger(value) && value >= 0)) throw new Error('Native effect unavailable');
        page.add(type, { x: 76, y: y + 32, w: 328, h: 48, edit_id: 43001 + index,
          category, default_type: data, text_size: 32, text_color: 0xe2e8f0,
          text_x: 0, text_y: 0, text_w: 328, text_h: 48, sub_text_visible: false });
      } catch (_) { page.text('—', y + 32, 32, 0xe2e8f0); }
    });
    return true;
  };
  poll.reset = reset;
  return poll;
}
