import { pinKinds } from '../common/live-map.js';

export function mountMedia(root, location) {
  const doc = root.ownerDocument, win = doc.defaultView;
  function add(parent, tag, label = '') {
    const node = doc.createElement(tag);
    node.textContent = label;
    parent.append(node);
    return node;
  }
  add(root, 'p', 'Save files on this device before leaving. Media and pin text stay in this browser.');
  const cleanups = [];
  for (const [type, title] of [['image', 'Photo'], ['video', 'Video'], ['audio', 'Voice memo']]) {
    const input = add(add(root, 'label', title), 'input');
    input.type = 'file';
    input.accept = type + '/*';
    input.setAttribute('capture', 'environment');
    const preview = add(root, 'div');
    let url;
    const clear = () => {
      preview.replaceChildren();
      if (url) win.URL.revokeObjectURL(url);
      url = null;
      input.value = '';
    };
    cleanups.push(clear);
    input.onchange = () => {
      const file = input.files[0];
      clear();
      if (!file) return;
      if (!file.type.startsWith(type + '/') || file.size > 64 * 1024 * 1024) {
        add(preview, 'p', 'Choose a matching file up to 64 MiB.');
        return;
      }
      url = win.URL.createObjectURL(file);
      const player = add(preview, type === 'image' ? 'img' : type);
      player.src = url;
      player.controls = true;
      const save = add(preview, 'a', 'Download ' + title + ' ');
      save.download = file.name;
      save.href = url;
      add(preview, 'button', 'Delete preview').onclick = clear;
    };
  }

  const note = add(add(root, 'label', 'Pin text'), 'input');
  note.maxLength = 120;
  const icon = add(add(root, 'label', 'Icon'), 'select');
  for (const name of pinKinds) add(icon, 'option', name).value = name;
  note.oninput = () => {
    icon.value = pinKinds.find(name => note.value.toLowerCase().includes(name.toLowerCase()))
      || (/photo|lookout/i.test(note.value) ? 'View' : 'Pin');
  };
  const speak = add(root, 'button', 'Speak pin locally');
  const save = add(root, 'button', 'Download pin with GPS');
  const status = add(root, 'p');
  let recognition, closed = false;
  speak.onclick = async () => {
    speak.disabled = true;
    const Recognition = win.SpeechRecognition || win.webkitSpeechRecognition;
    try {
      const lang = win.navigator.language || 'en-US';
      const rec = new Recognition();
      if (!('processLocally' in rec) || !Recognition.available) throw Error();
      rec.lang = lang;
      rec.processLocally = true;
      if (!rec.processLocally || await Recognition.available({ langs: [lang], processLocally: true }) !== 'available') throw Error();
      if (closed) return;
      recognition = rec;
      rec.onresult = event => {
        if (closed) return;
        note.value = event.results[0][0].transcript.slice(0, 120);
        note.oninput();
        status.textContent = 'Review text and icon before saving.';
      };
      rec.onend = () => { speak.disabled = false; recognition = null; };
      rec.onerror = () => { status.textContent = 'Speech unavailable. Type a pin.'; };
      status.textContent = 'Listening on device…';
      rec.start();
    } catch {
      speak.disabled = false;
      status.textContent = 'On-device speech unavailable. Type a pin.';
    }
  };
  save.onclick = async () => {
    if (!note.value.trim()) {
      status.textContent = 'Enter a note first.';
      return;
    }
    let point = location();
    if (!point) {
      try {
        const fix = await new Promise((resolve, reject) =>
          win.navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10000, maximumAge: 5000 }));
        point = { lat: fix.coords.latitude, lon: fix.coords.longitude };
      } catch {
        status.textContent = 'A phone position is required to save a pin.';
        return;
      }
    }
    if (closed) return;
    const pin = { lat: point.lat, lon: point.lon, kind: icon.value, text: note.value.trim(), at: Date.now() };
    const link = doc.createElement('a');
    link.href = win.URL.createObjectURL(new Blob([JSON.stringify(pin)], { type: 'application/json' }));
    link.download = 'Crux-pin-' + pin.at + '.json';
    link.click();
    win.setTimeout(() => win.URL.revokeObjectURL(link.href), 1000);
  };
  function dispose() {
    if (closed) return;
    closed = true;
    recognition?.abort();
    cleanups.forEach(clear => clear());
    root.replaceChildren();
  }
  win.addEventListener('pagehide', dispose, { once: true });
  return dispose;
}
