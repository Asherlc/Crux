const validBpm = value => Number.isInteger(value) && value >= 1 && value <= 254;

export function createHeart(wrist, strap, readSelection, now = Date.now) {
  const listeners = new Set();
  let selection = null, link = null, wristListener = null, strapAt = null, retryAt = 0;
  let delivering = false, reading = null, wristEnabled = false;
  const heart = {
    source: null, status: 'Watch',
    onCurrentChange(fn) {
      if (typeof fn !== 'function' || listeners.has(fn)) return;
      if (!wrist && !strap) throw Error('Heart rate unavailable');
      listeners.add(fn);
      try { update(now()); } catch (error) { listeners.delete(fn); detachWrist(); throw error; }
    },
    offCurrentChange(fn) {
      listeners.delete(fn);
      if (!listeners.size) { heart.source = null; detachWrist(false); }
    },
    getCurrent() {
      if (delivering) return reading;
      return null;
    },
    tick(at) { update(Number.isFinite(at) ? at : now()); },
    stop() {
      listeners.clear(); detachWrist(); disconnect(); retryAt = 0;
      heart.source = null; heart.status = 'Stopped';
    },
  };
  function chosen() {
    const value = readSelection();
    return value && typeof value.address === 'string' && /^[0-9a-f]{12}$/.test(value.address)
      ? { address: value.address, only: value.only === true } : null;
  }
  function emit(value, source) {
    heart.source = source; reading = value; delivering = true;
    try { for (const fn of Array.from(listeners)) { if (listeners.has(fn)) fn(); } }
    finally { delivering = false; reading = null; }
  }
  function clear(status) {
    heart.status = status;
    if (heart.source !== null && listeners.size) emit(null, null);
    else heart.source = null;
  }
  function detachWrist(quiet = true) {
    wristEnabled = false;
    const fn = wristListener;
    if (!fn) return;
    try { wrist.offCurrentChange(fn); wristListener = null; }
    catch (error) { if (!quiet) throw error; }
  }
  function attachWrist() {
    if (wristEnabled || !listeners.size || selection?.only) return;
    // A failed detach keeps the actual native subscription inert. Remove it
    // successfully before registering another listener, including after stop.
    if (wristListener) {
      try { detachWrist(false); }
      catch (error) { if (!selection) throw error; heart.status = 'Unavailable'; return; }
    }
    const fn = () => {
      if (wristListener !== fn || !wristEnabled || !listeners.size || selection?.only) return;
      let value;
      try { value = wrist.getCurrent(); }
      catch (_) { clear('Unavailable'); return; }
      if (validBpm(value)) { heart.status = 'Watch'; emit(value, 'watch'); }
      else clear('No signal');
    };
    wristListener = fn; wristEnabled = true;
    try { wrist.onCurrentChange(fn); }
    catch (error) { detachWrist(); if (!selection) throw error; heart.status = 'Unavailable'; }
  }
  function disconnect() {
    const owned = link; link = null; strapAt = null;
    if (owned) { try { strap.stop(); } catch (_) {} }
  }
  function connect(at) {
    if (!selection || link || at < retryAt || !listeners.size) return;
    const token = { address: selection.address };
    link = token; heart.status = 'Connecting';
    const current = () => link === token && listeners.size;
    const ended = (failedStart = false) => {
      if (link !== token) return;
      link = null; strapAt = null; retryAt = now() + 10000;
      if (failedStart === true) { try { strap.stop(); } catch (_) {} }
      if (!listeners.size) return;
      loseStrap('No signal'); attachWrist();
    };
    try {
      strap.connect(token.address, value => {
        if (!current()) return;
        if (!validBpm(value)) { strapAt = null; loseStrap(value === null ? 'No contact' : 'No signal'); attachWrist(); return; }
        strapAt = now(); detachWrist(); heart.status = 'Strap'; emit(value, 'strap');
      }, () => ended());
    } catch (_) { ended(true); }
  }
  function loseStrap(status) {
    if (heart.source === 'strap') clear(status);
    else heart.status = heart.source === 'watch' ? 'Watch' : status;
  }
  function update(at) {
    if (!listeners.size) { detachWrist(); disconnect(); heart.source = null; return; }
    const next = chosen();
    if (next?.address !== selection?.address) {
      disconnect(); retryAt = 0; clear(next ? 'Connecting' : 'Watch');
    }
    selection = next;
    if (selection?.only) { detachWrist(); if (heart.source === 'watch') clear('Connecting'); }
    if (strapAt !== null && (at - strapAt > 5000 || at < strapAt)) {
      strapAt = null; loseStrap('No signal');
    }
    if (strapAt === null) attachWrist();
    connect(at);
  }
  return heart;
}
