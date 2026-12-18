import { create, id } from '@zos/media';

let active = null;

export function stopCue() {
  const player = active;
  active = null;
  try { if (player) player.stop(); } catch (_) {}
}

// The caller owns the opt-in setting and calls stopCue on pause or page exit.
// Files are relative to assets; playback uses the existing system volume.
export function playCue(stage) {
  stopCue();
  const file = stage === 'Hang' ? 'raw/hang.mp3' :
    stage === 'Rest' || stage === 'Complete' ? 'raw/rest.mp3' : null;
  if (!file) return;
  let player;
  try {
    player = create(id.PLAYER);
    if (!player) return;
    active = player;
    let started = false;
    const finish = () => { if (active === player) stopCue(); };
    player.addEventListener(player.event.STOP, finish);
    player.addEventListener(player.event.COMPLETE, finish);
    player.addEventListener(player.event.PREPARE, ready => {
      if (active !== player || started) return;
      if (ready !== true) { finish(); return; }
      started = true;
      try { player.start(); } catch (_) { finish(); }
    });
    player.addEventListener(player.event.PLAY, playing => { if (playing === false) finish(); });
    player.setSource(player.source.FILE, { file });
    player.prepare();
  } catch (_) { if (active === player) stopCue(); }
}
