import { create, codec, id } from '@zos/media';
import { statSync, rmSync } from '@zos/fs';

let active = null;

function filename(startedAt) {
  if (typeof startedAt !== 'number' && !(typeof startedAt === 'string' && /^\d+$/.test(startedAt))) throw new Error('Invalid session timestamp');
  const timestamp = Number(startedAt);
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new Error('Invalid session timestamp');
  return `crux-${timestamp}.opus`;
}

export function hasNote(startedAt) {
  try { return Boolean(statSync({ path: filename(startedAt) })); }
  catch (_) { return false; }
}

export function deleteNote(startedAt) {
  try {
    const path = filename(startedAt);
    if (active && active.path === path) return false;
    return !statSync({ path }) || rmSync({ path }) === 0;
  } catch (_) { return false; }
}

// Call the returned stop function on every page exit. Audio stays on the watch.
export function startNote(startedAt, action, onDone) {
  let controller;
  let timer;
  let path;
  let done = false;
  let recordingStarted = false;
  let ownsFile = false;
  const finish = message => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    try { if (controller) controller.stop(); } catch (_) { message = 'Audio could not be stopped'; }
    // Some firmware exposes release in addition to the documented stop method.
    try { if (controller && typeof controller.release === 'function') controller.release(); } catch (_) {}
    if (active && active.stop === stop) active = null;
    if (ownsFile) {
      let nonempty = false;
      try { nonempty = (statSync({ path })?.size || 0) > 0; } catch (_) {}
      if (recordingStarted && nonempty) message = 'Memo saved on watch';
      else {
        deleteNote(startedAt);
        message = 'Recording unavailable or empty';
      }
    }
    try { if (typeof onDone === 'function') onDone(message); } catch (_) {}
  };
  const stop = () => finish(action === 'record' ? 'Recording stopped' : 'Playback stopped');
  try {
    path = filename(startedAt);
    if (!['record', 'play'].includes(action)) throw new Error('Unknown memo action');
    if (active) throw new Error('Another memo is active');
    const exists = statSync({ path });
    if (action === 'record' && exists) throw new Error('Delete the existing memo before recording');
    if (action === 'play' && (!exists || exists.size <= 0)) throw new Error('No memo saved');
    active = { path, stop };
    controller = create(action === 'record' ? id.RECORDER : id.PLAYER);
    if (!controller) throw new Error('Audio unavailable');
    timer = setTimeout(stop, action === 'record' ? 20000 : 25000);
    controller.addEventListener(controller.event.STOP, () => finish('Playback stopped'));
    if (action === 'record') {
      controller.addEventListener(controller.event.START, result => {
        if (done) return;
        if (result === true) recordingStarted = true;
        else finish('Recording unavailable');
      });
      ownsFile = true;
      controller.setFormat(codec.OPUS, { target_file: `data://${path}` });
      controller.start();
    } else {
      controller.addEventListener(controller.event.COMPLETE, () => finish('Playback complete'));
      controller.addEventListener(controller.event.PREPARE, result => {
        if (done) return;
        if (result !== true) { finish('Playback unavailable'); return; }
        try { controller.start(); } catch (_) { finish('Playback unavailable'); }
      });
      controller.addEventListener(controller.event.PLAY, result => {
        if (result === false) finish('Playback unavailable');
      });
      controller.setSource(controller.source.FILE, { file: `data://${path}` });
      controller.prepare();
    }
  } catch (error) { finish(error.message || 'Audio unavailable'); }
  return stop;
}
