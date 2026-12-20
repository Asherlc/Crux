import { flightModel, drawFlight } from './flight.js';

// Pixels and locally generated sound only. The host disposes on project changes.
export function mountFlight(container, project, anchors) {
  container.style.backgroundColor = '#11222e';
  container.style.color = '#faf7ed';
  container.style.padding = '18px';
  container.style.borderRadius = '12px';
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const element = (tag, text, parent = container) => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    parent.append(node);
    return node;
  };
  const message = element('p', '');
  let model;
  try {
    if (!['Outdoor', 'Boulder'].includes(project?.session?.mode)) throw new Error('Flyover needs an Outdoor or Boulder session with recorded GPS.');
    model = flightModel(project.session);
    if (!model || !Number.isFinite(model.duration) || model.duration <= 0) throw new Error('No usable recorded GPS route is available for a flyover.');
  } catch (error) {
    message.textContent = error.message || 'This session cannot be shown as a flyover.';
    return () => {};
  }
  const canvas = element('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  canvas.className = 'share-preview';
  canvas.style.width = '100%';
  canvas.style.maxWidth = '100%';
  canvas.style.height = 'auto';
  canvas.style.aspectRatio = '16 / 9';
  canvas.setAttribute('aria-label', 'Recorded route flyover preview');
  canvas.setAttribute('data-testid', 'flight-preview');
  let ctx;
  try { ctx = canvas.getContext('2d'); } catch (_) { /* Unsupported canvas. */ }
  if (!ctx || typeof win?.requestAnimationFrame !== 'function') {
    message.textContent = 'Canvas playback is unavailable in this browser. Try a current browser with canvas support.';
    return () => {};
  }
  element('p', 'A local view of recorded GPS, including wall-clock pauses and gaps. No tiles, geolocation or uploads. The route shape can still identify a place. No notes, pin labels, heart rate or raw coordinates are included.');
  if (!model.elevated) element('p', 'Recorded elevations are unavailable. The route is shown without measured height.');
  const tools = element('div');
  tools.className = 'share-tools';
  const cleanups = [];
  let disposed = false, playing = false, frame = null, last = null, position = 0;
  let recording = null, stream = null, audio = null, url = null, generation = 0;
  const listen = (node, event, fn) => {
    const handler = e => { if (!disposed) return fn(e); };
    node.addEventListener(event, handler);
    cleanups.push(() => node.removeEventListener(event, handler));
  };
  const select = (label, values) => {
    const wrap = element('label', label, tools);
    wrap.style.display = 'grid';
    wrap.style.gap = '8px';
    wrap.style.minWidth = '0';
    const node = element('select', undefined, wrap);
    node.style.maxWidth = '100%';
    for (const [value, name] of values) {
      const option = element('option', name, node);
      option.value = value;
    }
    node.value = values[0][0];
    return node;
  };
  const style = select('Appearance', [['night', 'Night'], ['paper', 'Paper'], ['forest', 'Forest']]);
  const duration = select('Playback and export length', [['10', '10 seconds'], ['20', '20 seconds'], ['30', '30 seconds']]);
  const music = select('Original synthesized music', [['off', 'Off'], ['calm', 'Calm pulse'], ['bright', 'Bright steps']]);
  function cameraControl(label, min, max, initial) {
    const control = element('input', undefined, element('label', label, tools));
    control.type = 'range';
    control.min = String(min);
    control.max = String(max);
    control.step = '0.01';
    control.value = String(initial);
    control.style.width = '100%';
    listen(control, 'input', () => { change(); paint(); });
    return control;
  }
  const yaw = cameraControl('Rotate', -3.14, 3.14, 0);
  const tilt = cameraControl('Tilt', -0.4, 0.9, 0);
  const zoom = cameraControl('Zoom', 0.5, 2, 1);
  const action = text => {
    const node = element('button', text, tools);
    node.type = 'button';
    node.style.backgroundColor = '#c7f06b';
    node.style.color = '#11222e';
    node.style.padding = '12px 16px';
    node.style.borderRadius = '8px';
    node.style.minHeight = '44px';
    return node;
  };
  const play = action('Play'), pause = action('Pause'), reset = action('Reset');
  const scrubLabel = element('label', 'Session elapsed seconds');
  const scrub = element('input', undefined, scrubLabel);
  scrub.type = 'range';
  scrub.min = '0';
  scrub.max = String(model.duration);
  scrub.step = '0.1';
  scrub.value = '0';
  scrub.style.width = '100%';
  const clock = element('p', '');
  element('h3', 'Optional attached photos and short videos');
  element('p', 'Nothing is selected by default. Choose up to 15 attachments. Each appears at its chosen anchor time for up to five playback seconds. Videos must be at most 60 seconds, are muted, and use the selected five-second clip offset. Overlapping attachments appear together.');
  const mediaList = element('div');
  mediaList.className = 'share-tools';
  const media = [];
  const privacyLabel = element('label');
  const privacy = element('input', undefined, privacyLabel);
  privacy.type = 'checkbox';
  element('span', ' I reviewed the route shape and chosen attachments for sharing. Canvas export includes only the preview pixels and optional original music, without source file metadata.', privacyLabel);
  const recordButton = action('Record download');
  const cancelButton = action('Cancel recording');
  cancelButton.disabled = true;
  const link = element('a', 'Download flyover');
  link.hidden = true;
  const invalidate = () => {
    generation++;
    if (url) win.URL.revokeObjectURL(url);
    url = null;
    link.hidden = true;
    link.removeAttribute('href');
  };
  const stopAudio = () => {
    if (!audio) return;
    for (const oscillator of audio.oscillators) { try { oscillator.stop(); } catch (_) {} }
    for (const track of audio.destination?.stream.getTracks() || []) track.stop();
    try { audio.context.close()?.catch(() => {}); } catch (_) {}
    audio = null;
  };
  const stopPlayback = () => {
    playing = false;
    last = null;
    if (frame !== null) win.cancelAnimationFrame(frame);
    frame = null;
    stopAudio();
    for (const item of media) item.node?.pause?.();
  };
  const stopTracks = () => {
    for (const track of stream?.getTracks() || []) track.stop();
    stream = null;
  };
  const cancelRecording = () => {
    invalidate();
    const current = recording;
    recording = null;
    if (current) {
      current.ondataavailable = null;
      current.onstop = null;
      current.onerror = null;
      try { if (current.state !== 'inactive') current.stop(); } catch (_) {}
    }
    stopPlayback();
    stopTracks();
    cancelButton.disabled = true;
    recordButton.disabled = !canRecord;
  };
  const change = () => {
    cancelRecording();
    privacy.checked = false;
  };
  const release = item => {
    if (!item.node) return;
    item.node.onload = null;
    item.node.onerror = null;
    item.node.onloadedmetadata = null;
    item.node.onloadeddata = null;
    item.node.onseeked = null;
    item.node.pause?.();
    item.node.removeAttribute('src');
    item.node.load?.();
    item.node = null;
    item.ready = false;
    item.playPending = false;
    item.offset.disabled = true;
  };
  const paint = () => {
    drawFlight(ctx, model, position, style.value, Number(yaw.value), Number(tilt.value), Number(zoom.value));
    const outputAt = position / model.duration * Number(duration.value);
    const active = media.filter(item => item.box.checked && item.ready && outputAt >= item.time / model.duration * Number(duration.value) &&
      outputAt - item.time / model.duration * Number(duration.value) <= 5);
    for (const item of media) {
      if (!active.includes(item)) item.node?.pause?.();
    }
    active.forEach((item, index) => {
      const node = item.node;
      if (item.video) {
        const elapsed = outputAt - item.time / model.duration * Number(duration.value);
        const target = Math.min(node.duration - 0.01, Number(item.offset.value) + elapsed);
        if (Number.isFinite(target) && Math.abs(node.currentTime - Math.max(0, target)) > 0.25) {
          try { node.currentTime = Math.max(0, target); } catch (_) {}
        }
        if (playing && node.paused && !item.playPending && elapsed < 5 && target < node.duration - 0.02) {
          item.playPending = true;
          try {
            Promise.resolve(node.play()).then(() => { item.playPending = false; }, () => {
              item.playPending = false;
              if (!disposed && item.node === node) item.error('This video cannot play in this browser. Deselect it or try another browser.');
            });
          } catch (_) {
            item.playPending = false;
            item.error('This video cannot play in this browser. Deselect it or try another browser.');
          }
        }
        if (node.readyState < 2 || node.seeking) return;
      }
      const width = active.length > 5 ? 220 : 340;
      const height = Math.min(170, Math.floor((canvas.height - 48) / Math.min(active.length, 5)) - 10);
      const column = Math.floor(index / 5), row = index % 5;
      const x = canvas.width - 24 - width - column * (width + 12), y = 24 + row * (height + 10);
      ctx.fillStyle = '#11222e';
      ctx.fillRect(x - 4, y - 4, width + 8, height + 8);
      const sourceWidth = item.video ? node.videoWidth : node.naturalWidth;
      const sourceHeight = item.video ? node.videoHeight : node.naturalHeight;
      if (!sourceWidth || !sourceHeight) return;
      const scale = Math.min(width / sourceWidth, height / sourceHeight);
      try { ctx.drawImage(node, x + (width - sourceWidth * scale) / 2, y + (height - sourceHeight * scale) / 2, sourceWidth * scale, sourceHeight * scale); } catch (_) {}
    });
    scrub.value = String(position);
    clock.textContent = Math.round(position) + ' of ' + Math.round(model.duration) + ' session seconds';
  };
  for (const [index, attachment] of (project.items || []).slice(0, 40).entries()) {
    const video = /^data:video\/(mp4|webm|quicktime);base64,/.test(attachment.data);
    if (!video && !/^data:image\/(jpeg|png|webp);base64,/.test(attachment.data)) continue;
    const anchor = anchors?.find(anchor => anchor.key === attachment.key);
    const at = anchor?.at;
    const timed = Number.isSafeInteger(at) && at >= project.session.startedAt && at <= project.session.finishedAt;
    const wrap = element('div', undefined, mediaList);
    const label = element('label', undefined, wrap);
    label.style.overflowWrap = 'anywhere';
    const box = element('input', undefined, label);
    box.type = 'checkbox';
    box.disabled = !timed;
    element('span', ' ' + (attachment.name || 'Attachment ' + (index + 1)), label);
    if (!timed) element('p', 'Skipped because the chosen anchor has no recorded session time.', wrap);
    const offsetLabel = element('label', 'Video clip start in seconds', wrap);
    offsetLabel.hidden = !video;
    const offset = element('input', undefined, offsetLabel);
    offset.type = 'number'; offset.min = '0'; offset.max = '0'; offset.step = '0.1'; offset.value = '0'; offset.disabled = true;
    const item = { box, offset, video, ready: false, node: null, time: timed ? (at - project.session.startedAt) / 1000 : null };
    media.push(item);
    listen(offset, 'change', () => {
      change();
      const value = Number(offset.value);
      offset.value = String(Number.isFinite(value) ? Math.max(0, Math.min(Number(offset.max), value)) : 0);
      paint();
    });
    listen(box, 'change', () => {
      change();
      release(item);
      if (!box.checked) { paint(); return; }
      if (!timed || media.filter(item => item.box.checked).length > 15) {
        box.checked = false;
        message.textContent = 'Choose at most 15 attachments with recorded anchor times.';
        return;
      }
      const node = doc.createElement(video ? 'video' : 'img');
      item.node = node;
      const failed = text => {
        if (disposed || item.node !== node) return;
        change();
        box.checked = false;
        release(item);
        message.textContent = text;
        paint();
      };
      item.error = failed;
      node.onerror = () => failed('This attachment cannot be decoded locally. It was removed from the flyover.');
      const ready = () => {
        if (disposed || item.node !== node) return;
        if (video && (!Number.isFinite(node.duration) || node.duration <= 0 || node.duration > 60)) {
          failed('Choose a video of at most 60 seconds. This video was removed.');
          return;
        }
        item.ready = !video || node.readyState >= 2;
        if (video) { offset.disabled = false; offset.max = String(Math.max(0, node.duration - 5)); }
        message.textContent = 'Attachment ready. Review the preview before recording.';
        paint();
      };
      if (video) {
        node.muted = true; node.playsInline = true; node.preload = 'auto';
        node.onloadedmetadata = ready;
        node.onloadeddata = ready;
        node.onseeked = () => { if (!disposed && item.node === node && !playing) paint(); };
      } else node.onload = ready;
      node.src = attachment.data;
      message.textContent = 'Loading selected attachment locally…';
    });
  }
  if (!media.length) element('p', 'No attached photos or videos are available. The route can still be exported.');
  const startAudio = async record => {
    if (music.value === 'off') return;
    const AudioContext = win.AudioContext || win.webkitAudioContext;
    if (!AudioContext) throw new Error('Music is unavailable in this browser. Choose Off to continue.');
    const context = new AudioContext();
    audio = { context, oscillators: [], destination: null };
    if (record) audio.destination = context.createMediaStreamDestination();
    const gain = context.createGain();
    gain.gain.value = 0.06;
    gain.connect(context.destination);
    if (audio.destination) gain.connect(audio.destination);
    const oscillator = context.createOscillator();
    audio.oscillators.push(oscillator);
    oscillator.type = music.value === 'calm' ? 'sine' : 'triangle';
    oscillator.connect(gain);
    const notes = music.value === 'calm' ? [196, 246.94, 293.66, 246.94] : [261.63, 329.63, 392, 440, 392, 329.63];
    for (let index = 0; index < Number(duration.value) * 2; index++) {
      const at = context.currentTime + index / 2;
      oscillator.frequency.setValueAtTime(notes[index % notes.length], at);
      gain.gain.setValueAtTime(0.01, at);
      gain.gain.linearRampToValueAtTime(0.06, at + 0.05);
      gain.gain.linearRampToValueAtTime(0.01, at + 0.45);
    }
    oscillator.start();
    await context.resume();
  };
  const tick = now => {
    frame = null;
    if (disposed || !playing) return;
    if (last !== null) position = Math.min(model.duration, position + Math.max(0, now - last) / 1000 * model.duration / Number(duration.value));
    last = now;
    try { paint(); } catch (_) {
      cancelRecording();
      message.textContent = 'The preview could not be drawn. Try another style or a supported browser.';
      return;
    }
    if (position >= model.duration) {
      stopPlayback();
      if (recording?.state === 'recording') recording.stop();
      return;
    }
    frame = win.requestAnimationFrame(tick);
  };
  const begin = () => { playing = true; last = null; frame = win.requestAnimationFrame(tick); };
  const canRecord = typeof win.MediaRecorder === 'function' && typeof canvas.captureStream === 'function';
  recordButton.disabled = !canRecord;
  if (!canRecord) element('p', 'Recording is unavailable in this browser. You can still play and scrub the local preview. Try a browser with MediaRecorder and canvas capture support.');
  listen(play, 'click', async () => {
    if (recording || playing) return;
    invalidate();
    stopPlayback();
    if (position >= model.duration) position = 0;
    const token = generation;
    try {
      await startAudio(false);
      if (disposed || token !== generation) return;
      begin();
    } catch (error) {
      if (!disposed && token === generation) { stopPlayback(); message.textContent = error.message; }
    }
  });
  listen(pause, 'click', () => { if (!recording) { invalidate(); stopPlayback(); paint(); } });
  listen(reset, 'click', () => {
    change();
    position = 0;
    yaw.value = tilt.value = '0';
    zoom.value = '1';
    paint();
  });
  listen(scrub, 'input', () => { change(); position = Math.max(0, Math.min(model.duration, Number(scrub.value) || 0)); paint(); });
  for (const control of [style, duration, music]) listen(control, 'change', () => { change(); paint(); });
  listen(privacy, 'change', () => { if (!privacy.checked) cancelRecording(); });
  listen(cancelButton, 'click', () => { cancelRecording(); message.textContent = 'Recording cancelled. No file was kept.'; });
  listen(recordButton, 'click', async () => {
    if (!canRecord || !privacy.checked) { message.textContent = 'Review the preview and confirm the privacy check before recording.'; return; }
    if (media.some(item => item.box.checked && !item.ready)) { message.textContent = 'Wait for selected attachments to load, or deselect them.'; return; }
    cancelRecording();
    const token = generation;
    try {
      position = 0;
      paint();
      await startAudio(true);
      if (disposed || token !== generation) return;
      stream = canvas.captureStream(30);
      for (const track of audio?.destination?.stream.getAudioTracks() || []) stream.addTrack(track);
      const types = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
      const mimeType = types.find(type => win.MediaRecorder.isTypeSupported?.(type));
      const recorder = new win.MediaRecorder(stream, mimeType ? { mimeType } : {});
      recording = recorder;
      const chunks = [];
      recorder.ondataavailable = event => { if (!disposed && token === generation && event.data?.size) chunks.push(event.data); };
      recorder.onerror = () => { if (recording === recorder) { cancelRecording(); message.textContent = 'Recording failed. No file was kept. Try a different browser.'; } };
      recorder.onstop = () => {
        if (disposed || recording !== recorder || token !== generation) return;
        recording = null;
        stopPlayback();
        stopTracks();
        cancelButton.disabled = true;
        recordButton.disabled = !canRecord;
        const type = recorder.mimeType || chunks[0]?.type || '';
        if (!chunks.length || !/^video\/(webm|mp4)(;|$)/.test(type)) { message.textContent = 'This browser did not return a supported video file.'; return; }
        url = win.URL.createObjectURL(new win.Blob(chunks, { type }));
        link.href = url;
        link.download = 'Crux-flyover.' + (type.startsWith('video/mp4') ? 'mp4' : 'webm');
        link.hidden = false;
        message.textContent = 'Local video ready. Review it before sharing.';
      };
      recorder.start(250);
      recordButton.disabled = true;
      cancelButton.disabled = false;
      message.textContent = 'Recording locally…';
      begin();
    } catch (error) {
      if (!disposed && token === generation) { cancelRecording(); message.textContent = 'Recording could not start. ' + error.message; }
    }
  });
  try { paint(); message.textContent = 'Ready. Play or scrub the recorded route.'; }
  catch (_) { message.textContent = 'The recorded scene could not be drawn in this browser.'; recordButton.disabled = true; }
  return () => {
    if (disposed) return;
    disposed = true;
    cancelRecording();
    for (const item of media) release(item);
    for (const cleanup of cleanups) cleanup();
  };
}
