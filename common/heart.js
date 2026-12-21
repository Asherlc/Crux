const validBpm = value => Number.isInteger(value) && value >= 1 && value <= 254;

export function createHeart(wrist) {
  const listeners = new Set();
  let wristListener = null;
  let wristEnabled = false;
  let delivering = false;
  let reading = null;
  const heart = {
    source: null,
    status: 'Watch',
    onCurrentChange(fn) {
      if (typeof fn !== 'function' || listeners.has(fn)) return;
      if (!wrist) throw Error('Heart rate unavailable');
      listeners.add(fn);
      if (wristListener) {
        if (wristEnabled) return;
        try { wrist.offCurrentChange(wristListener); wristListener = null; }
        catch (error) { listeners.delete(fn); throw error; }
      }
      const callback = () => {
        if (wristListener !== callback || !wristEnabled || !listeners.size) return;
        let value;
        try { value = wrist.getCurrent(); }
        catch (_) { clear('Unavailable'); return; }
        if (validBpm(value)) {
          heart.source = 'watch';
          heart.status = 'Watch';
          emit(value);
        } else clear('No signal');
      };
      wristListener = callback;
      wristEnabled = true;
      try { wrist.onCurrentChange(callback); }
      catch (error) {
        wristEnabled = false;
        listeners.delete(fn);
        try { wrist.offCurrentChange(callback); wristListener = null; } catch (_) {}
        throw error;
      }
    },
    offCurrentChange(fn) {
      listeners.delete(fn);
      if (!listeners.size) {
        heart.source = null;
        detachWrist(false);
      }
    },
    getCurrent() { return delivering ? reading : null; },
    stop() {
      listeners.clear();
      detachWrist(true);
      heart.source = null;
      heart.status = 'Stopped';
    },
  };
  function emit(value) {
    reading = value;
    delivering = true;
    try { for (const fn of Array.from(listeners)) if (listeners.has(fn)) fn(); }
    finally { delivering = false; reading = null; }
  }
  function clear(status) {
    heart.status = status;
    if (heart.source !== null && listeners.size) {
      heart.source = null;
      emit(null);
    } else heart.source = null;
  }
  function detachWrist(quiet) {
    wristEnabled = false;
    const callback = wristListener;
    if (!callback) return;
    try { wrist.offCurrentChange(callback); wristListener = null; }
    catch (error) { if (!quiet) throw error; }
  }
  return heart;
}
