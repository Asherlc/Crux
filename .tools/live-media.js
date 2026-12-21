export function mountMedia(root) {
  const doc = root.ownerDocument, win = doc.defaultView;
  function add(parent, tag, label = '') {
    const node = doc.createElement(tag);
    node.textContent = label;
    parent.append(node);
    return node;
  }
  add(root, 'p', 'Save files on this device before leaving.');
  const cleanups = [];
  for (const [type, title] of [['image', 'Photo'], ['video', 'Video']]) {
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
      const download = add(preview, 'a', 'Download ' + (type === 'image' ? 'photo' : 'video'));
      download.href = url;
      download.download = file.name || (type === 'image' ? 'photo' : 'video');
      const player = add(preview, type === 'image' ? 'img' : 'video');
      player.src = url;
      player.controls = true;
      add(preview, 'button', 'Delete preview').onclick = clear;
    };
  }
  let closed = false;
  function dispose() {
    if (closed) return;
    closed = true;
    cleanups.forEach(clear => clear());
    root.replaceChildren();
  }
  win.addEventListener('pagehide', dispose, { once: true });
  return dispose;
}
