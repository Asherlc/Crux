import { create, id } from '@zos/media';

export const voiceLanguages = Object.freeze({ en: 'English', es: 'Español', fr: 'Français', de: 'Deutsch', zh: 'Mandarin', ja: 'Japanese' });
const voiceCues = ['preview', 'lap', 'auto-lap', 'hr-low', 'hr-high', 'time', 'distance', 'ascent', 'nutrition', 'pressure',
  'speed-low', 'speed-high', 'cadence-low', 'cadence-high', 'target', 'ready', 'hang', 'rest', 'complete',
  'off-course', 'waypoint', 'uphill', 'downhill', 'hill-done', 'turn-right', 'turn-left', 'turn-around'];

let active = null;
let pending = null;

function cleanup(player) {
  try { player.stop(); } catch (_) {}
  try { if (typeof player.release === 'function') player.release(); } catch (_) {}
}

export function stopCue() {
  const player = active;
  active = null;
  if (!player) return;
  try {
    if (typeof player.getStatus === 'function') {
      const status = player.getStatus(), state = player.state;
      if (state && ((state.PREPARING !== undefined && status === state.PREPARING) ||
          (state.STARTING !== undefined && status === state.STARTING))) {
        pending = player;
        return;
      }
    }
  } catch (_) {}
  cleanup(player);
}

// The caller owns the opt-in setting and calls stopCue on pause or page exit.
// Files are relative to assets; playback uses the existing system volume.
function playFile(file) {
  stopCue();
  if (!file || pending) return false;
  let player;
  try {
    player = create(id.PLAYER);
    if (!player) return false;
    active = player;
    let started = false;
    const finish = () => {
      if (active !== player && pending !== player) return;
      if (active === player) active = null;
      if (pending === player) pending = null;
      cleanup(player);
    };
    player.addEventListener(player.event.STOP, finish);
    player.addEventListener(player.event.COMPLETE, finish);
    player.addEventListener(player.event.PREPARE, ready => {
      if (pending === player) { finish(); return; }
      if (active !== player || started) return;
      if (ready !== true) { finish(); return; }
      started = true;
      try { player.start(); } catch (_) { finish(); }
    });
    player.addEventListener(player.event.PLAY, playing => { if (pending === player || playing === false) finish(); });
    player.setSource(player.source.FILE, { file });
    player.prepare();
    return active === player;
  } catch (_) { if (active === player) stopCue(); }
  return false;
}

export function playCue(stage) {
  playFile(stage === 'Hang' ? 'raw/hang.mp3' : stage === 'Rest' || stage === 'Complete' ? 'raw/rest.mp3' : null);
}

export function playVoice(language, cue) {
  if (typeof language !== 'string' || !Object.prototype.hasOwnProperty.call(voiceLanguages, language) ||
      typeof cue !== 'string' || !voiceCues.includes(cue)) return false;
  return playFile(`raw/${language}-${cue}.mp3`);
}
