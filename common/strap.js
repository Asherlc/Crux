const HRS = '180d';
const HEART_RATE = '2a37';
const BATTERY_SERVICE = '180f';
const BATTERY_LEVEL = '2a19';
const CCCD = '2902';
const UUID_SUFFIX = '-0000-1000-8000-00805f9b34fb';
const TIMEOUT_MS = 12000;

function uuid(value, short) {
  if (typeof value !== 'string') return false;
  const text = value.toLowerCase();
  return text === short || text === `0000${short}${UUID_SUFFIX}`;
}
function viewOf(data) {
  try {
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  } catch (_) {}
  return null;
}
function addressBytes(address) {
  if (typeof address !== 'string' || !/^[0-9a-f]{12}$/.test(address)) return null;
  const out = new Uint8Array(6);
  for (let i = 0; i < 6; i++) out[i] = parseInt(address.slice(i * 2, i * 2 + 2), 16);
  return out.buffer;
}
function addressText(data) {
  const view = viewOf(data);
  if (!view || view.length !== 6) return null;
  let text = '';
  for (let i = 0; i < 6; i++) text += view[i].toString(16).padStart(2, '0');
  return text;
}
export function heartRate(data, length) {
  const value = viewOf(data);
  if (!value || !Number.isInteger(length) || length < 2 || length > value.length) return null;
  const flags = value[0];
  let offset = 1, bpm;
  if (flags & 1) {
    if (offset + 2 > length) return null;
    bpm = value[offset] | value[offset + 1] << 8;
    offset += 2;
  } else bpm = value[offset++];
  if (flags & 8) {
    if (offset + 2 > length) return null;
    offset += 2;
  }
  if (flags & 16) {
    if (length - offset < 2 || (length - offset) % 2) return null;
    offset = length;
  }
  if (offset !== length) return null;
  if ((flags & 6) === 4) return { lost: true };
  if (!Number.isInteger(bpm) || bpm < 1 || bpm > 254) return null;
  return { bpm };
}
function safeName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}
function endSafely(callback, value) {
  if (typeof callback === 'function') { try { callback(value); } catch (_) {} }
}

export function createStrap(ble, now = Date.now) {
  let operation = null;
  const clock = () => {
    try { const value = now(); return Number.isFinite(value) ? value : 0; } catch (_) { return 0; }
  };
  const active = op => operation === op;

  function cleanup(op) {
    if (!ble) return;
    if (op.scanning && typeof ble.mstStopScan === 'function') { try { ble.mstStopScan(); } catch (_) {} }
    if (op.ownsCallbacks && typeof ble.mstOffAllCb === 'function') { try { ble.mstOffAllCb(); } catch (_) {} }
    if (op.profile !== null && typeof ble.mstDestroyProfileInstance === 'function') { try { ble.mstDestroyProfileInstance(op.profile); } catch (_) {} }
    if (op.connectId !== null && typeof ble.mstDisconnect === 'function') { try { ble.mstDisconnect(op.connectId); } catch (_) {} }
  }
  function finish(op, message) {
    if (!active(op)) return;
    operation = null;
    cleanup(op);
    endSafely(op.onEnd, message);
  }
  function begin(type, onEnd) {
    if (operation) { endSafely(onEnd, 'Unavailable'); return null; }
    operation = { type, onEnd, startedAt: clock(), lastBpmAt: null,
      scanning: false, ownsCallbacks: false, connectId: null, profile: null, prepared: false,
      buildRequested: false, onBpm: null, battery: null, readComplete: false };
    return operation;
  }
  function register(op) {
    if (!ble) return false;
    function own(ok) {
      if (ok === true) op.ownsCallbacks = true;
      return ok === true;
    }
    function prepared(profile, status) {
      if (!active(op) || !op.buildRequested) return;
      if (!Number.isInteger(profile) || (op.profile !== null && profile !== op.profile)) return;
      op.profile = profile;
      if (op.prepared) return;
      if (status !== 0) { finish(op, 'Unavailable'); return; }
      op.prepared = true;
      if (op.type === 'stream') {
        try {
          if (ble.mstWriteDescriptor(op.profile, HEART_RATE, CCCD, new Uint8Array([1, 0]).buffer, 2) !== true) finish(op, 'Unavailable');
        } catch (_) { finish(op, 'Unavailable'); }
      } else {
        try { ble.mstReadCharacteristic(op.profile, BATTERY_LEVEL); }
        catch (_) { finish(op, 'Unavailable'); }
      }
    }
    try {
      if (typeof ble.mstOnPrepare !== 'function' || !own(ble.mstOnPrepare((profile, status) => prepared(profile, status)))) return false;
      if (op.type === 'stream') {
        if (typeof ble.mstOnDescWriteComplete !== 'function' || !own(ble.mstOnDescWriteComplete((profile, charUuid, descUuid, status) => {
          if (!active(op) || !op.prepared || op.type !== 'stream' || profile !== op.profile || !uuid(charUuid, HEART_RATE) || !uuid(descUuid, CCCD)) return;
          if (status !== 0) finish(op, 'Unavailable');
        }))) return false;
        if (typeof ble.mstOnCharaNotification !== 'function' || !own(ble.mstOnCharaNotification((profile, charUuid, data, length) => {
          if (!active(op) || !op.prepared || op.type !== 'stream' || profile !== op.profile || !uuid(charUuid, HEART_RATE)) return;
          const result = heartRate(data, length);
          if (!result) return;
          if (result.lost) endSafely(op.onBpm, null);
          else { op.lastBpmAt = clock(); endSafely(op.onBpm, result.bpm); }
        }))) return false;
      } else {
        if (typeof ble.mstOnCharaValueArrived !== 'function' || !own(ble.mstOnCharaValueArrived((profile, charUuid, data, status) => {
          if (!active(op) || !op.prepared || op.type !== 'battery' || profile !== op.profile || !uuid(charUuid, BATTERY_LEVEL)) return;
          const value = viewOf(data);
          if (status !== 0 || !value || value.length !== 1 || value[0] > 100) { finish(op, 'Unavailable'); return; }
          op.battery = value[0];
          if (op.readComplete) finish(op, `Battery ${op.battery}%`);
        }))) return false;
        if (typeof ble.mstOnCharaReadComplete !== 'function' || !own(ble.mstOnCharaReadComplete((profile, charUuid, status) => {
          if (!active(op) || !op.prepared || op.type !== 'battery' || profile !== op.profile || !uuid(charUuid, BATTERY_LEVEL)) return;
          if (status !== 0) { finish(op, 'Unavailable'); return; }
          op.readComplete = true;
          if (op.battery !== null) finish(op, `Battery ${op.battery}%`);
        }))) return false;
      }
      return true;
    } catch (_) { return false; }
  }
  function connect(op, address, service, characteristic, descriptor) {
    const bytes = addressBytes(address);
    if (!bytes || !register(op) || typeof ble.mstConnect !== 'function' || typeof ble.mstBuildProfile !== 'function') {
      finish(op, 'Unavailable'); return false;
    }
    op.address = address;
    try {
      const started = ble.mstConnect(bytes, result => {
        if (!active(op)) {
          if (result && result.connected === 0 && Number.isInteger(result.connect_id) &&
              (!operation || operation.connectId !== result.connect_id) && typeof ble.mstDisconnect === 'function') {
            try { ble.mstDisconnect(result.connect_id); } catch (_) {}
          }
          return;
        }
        if (!result || result.connected !== 0 || !Number.isInteger(result.connect_id)) {
          finish(op, result && result.connected === 2 ? 'Disconnected' : 'Unavailable'); return;
        }
        if (result.dev_addr !== undefined && addressText(result.dev_addr) !== op.address) {
          try { ble.mstDisconnect(result.connect_id); } catch (_) {}
          finish(op, 'Unavailable'); return;
        }
        op.connectId = result.connect_id;
        try {
          const char = { uuid: characteristic, permission: 0, len: descriptor ? 1 : 0, list: descriptor ? [{ uuid: descriptor, permission: 0 }] : [] };
          const profile = { pair: false, id: op.connectId, profile: 'CruxStrap', dev: bytes,
            len: 1, list: [{ len: 1, list: [{ uuid: service, permission: 0, len1: 1, list: [char] }] }] };
          op.buildRequested = true;
          const built = ble.mstBuildProfile(profile);
          if (!active(op)) return;
          if (built !== true) { finish(op, 'Unavailable'); return; }
          if (!op.prepared && typeof ble.mstGetProfileInstance === 'function' && typeof ble.mstPrepare === 'function') {
            const pointer = ble.mstGetProfileInstance('CruxStrap', op.connectId);
            if (Number.isInteger(pointer)) {
              op.profile = pointer;
              ble.mstPrepare(pointer);
            }
          }
        } catch (_) { finish(op, 'Unavailable'); }
      });
      if (started !== true) { finish(op, 'Unavailable'); return false; }
      return true;
    } catch (_) { finish(op, 'Unavailable'); return false; }
  }

  return {
    scan(onDevice, onEnd) {
      const op = begin('scan', onEnd);
      if (!op) return false;
      if (!ble || typeof ble.mstStartScan !== 'function') { finish(op, 'Unavailable'); return false; }
      try {
        op.scanning = true;
        const started = ble.mstStartScan(result => {
          if (!active(op) || !result || !Array.isArray(result.service_uuid_array) || !result.service_uuid_array.some(value => uuid(value, HRS))) return;
          const address = addressText(result.dev_addr);
          if (!address) return;
          try { if (typeof onDevice === 'function') onDevice({ address, name: safeName(result.dev_name) }); } catch (_) {}
        }, { service_uuid: HRS });
        if (started !== true) { finish(op, 'Unavailable'); return false; }
        return true;
      } catch (_) { finish(op, 'Unavailable'); return false; }
    },
    connect(address, onBpm, onEnd) {
      const op = begin('stream', onEnd);
      if (!op) return false;
      if (typeof onBpm !== 'function') { finish(op, 'Unavailable'); return false; }
      op.onBpm = onBpm;
      return connect(op, address, HRS, HEART_RATE, CCCD);
    },
    battery(address, onEnd) {
      const op = begin('battery', onEnd);
      if (!op) return false;
      return connect(op, address, BATTERY_SERVICE, BATTERY_LEVEL, null);
    },
    tick(nowMs) {
      if (!operation || !Number.isFinite(nowMs)) return;
      const last = operation.lastBpmAt === null ? operation.startedAt : operation.lastBpmAt;
      const elapsed = nowMs - last;
      if ((operation.lastBpmAt === null && elapsed >= TIMEOUT_MS) || (operation.lastBpmAt !== null && elapsed > TIMEOUT_MS)) {
        finish(operation, operation.type === 'scan' ? 'Scan done' : operation.type === 'stream' ? 'No signal' : 'Unavailable');
      }
    },
    stop() {
      if (!operation) return;
      const ended = operation;
      operation = null;
      cleanup(ended);
    },
  };
}
