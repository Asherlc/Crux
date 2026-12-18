import { posterData, posterLayout, drawPoster } from './poster.js';

const ratios = { '1:1': [1080, 1080], '4:5': [1080, 1350], '9:16': [1080, 1920], '16:9': [1920, 1080] };
const privateHR = ['heart', 'load', 'calories', 'chart:hr'];
const location = ['distance', 'pace', 'speed', 'chart:track', 'chart:altitude'];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function mountPoster(container, project, anchors) {
  const doc = container.ownerDocument, win = doc.defaultView;
  const node = (tag, value = '') => { const element = doc.createElement(tag); element.textContent = value; return element; };
  const root = node('section');
  Object.assign(root.style, { color: '#11222e', minWidth: '0', maxWidth: '100%', display: 'grid', gap: '16px' });
  container.appendChild(root);
  const listeners = [], pointers = new Map();
  let disposed = false, frame = null, revision = 0, imageToken = 0, pngURL = null, pendingImage = null, imageIndex = '', encoding = false;
  let selected = 0, bounds = [], gesture = null;
  let template = container.dataset.mode === 'summary' ? 'summary' : 'photo';
  const options = { image: null, background: 'dark', photo: { x: .5, y: .5, scale: 1 }, layers: [] };
  const status = node('p'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const message = value => { if (!disposed) status.textContent = value; };
  const on = (element, name, handler) => {
    const guarded = event => { if (!disposed) handler(event); };
    element.addEventListener(name, guarded); listeners.push([element, name, guarded]);
  };
  const releasePointers = () => {
    const ids = Array.from(pointers.keys()); pointers.clear(); gesture = null;
    ids.forEach(id => { try { canvas.releasePointerCapture(id); } catch (_) {} });
  };
  const revokePNG = () => {
    if (pngURL) { win.URL.revokeObjectURL(pngURL); pngURL = null; }
    if (download) { download.hidden = true; download.removeAttribute('href'); }
  };
  const discardImage = image => {
    if (!image) return;
    image.onload = image.onerror = null; image.removeAttribute('src');
  };
  const cleanup = () => {
    if (disposed) return;
    disposed = true; revision++; imageToken++;
    if (frame !== null && typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(frame);
    frame = null; releasePointers(); discardImage(pendingImage); discardImage(options.image);
    pendingImage = options.image = null; revokePNG();
    listeners.forEach(([element, name, handler]) => element.removeEventListener(name, handler));
    root.remove();
  };
  const canvas = node('canvas');
  let download = null, model, ctx;
  root.append(node('h2', template === 'summary' ? 'Data summary' : 'Custom photo'),
    node('p', 'Create a local PNG. Photos, HR, load and location-derived layers are optional. Poster edits stay here until this tool closes.'));
  try {
    if (!project || !project.session) throw Error('Open a journal session first.');
    model = posterData(project.session);
    ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Canvas is unavailable. Try this journal in another browser to create a PNG.');
    options.layers = posterLayout(model, template);
  } catch (error) {
    root.append(node('p', error.message || 'This browser cannot create a poster.'), status);
    return cleanup;
  }
  const catalog = [{ id: 'title', label: 'Crux title' }, ...model.metrics,
    ...model.charts.map(chart => ({ id: 'chart:' + chart.id, label: chart.label }))];
  const label = id => catalog.find(item => item.id === id)?.label || 'Layer';
  const optionLabel = item => `${item.label}${item.value ? ` · ${item.value}` : ''}${privateHR.includes(item.id) ? ' · private HR' : location.includes(item.id) ? ' · location-derived' : ''}`;
  const controls = node('div'); controls.className = 'share-tools';
  const field = (title, input) => {
    const wrapper = node('label'); wrapper.append(node('span', title), input);
    Object.assign(wrapper.style, { display: 'grid', gap: '6px', minWidth: '0', maxWidth: '100%' });
    Object.assign(input.style, { width: '100%', minWidth: '0', maxWidth: '100%', boxSizing: 'border-box' });
    input.setAttribute('aria-label', title); return wrapper;
  };
  const select = entries => {
    const input = node('select');
    entries.forEach(([value, title]) => { const item = node('option', title); item.value = value; input.appendChild(item); });
    return input;
  };
  const button = (title, handler) => {
    const element = node('button', title); element.type = 'button';
    Object.assign(element.style, { minWidth: '0', maxWidth: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere' });
    on(element, 'click', handler); return element;
  };
  const templates = select([['photo', 'Photo layout'], ['summary', 'Summary layout'], ['blank', 'Blank layout']]); templates.value = template;
  const aspect = select(Object.keys(ratios).map(value => [value, value])); aspect.value = template === 'summary' ? '9:16' : '4:5';
  const background = select([['dark', 'Dark'], ['paper', 'Paper'], ['transparent', 'Transparent'], ['photo', 'Chosen photo']]);
  const photos = select([['', 'No photo'], ...(project.items || []).flatMap((item, index) => /^data:image\/(?:jpeg|png|webp);base64,/.test(item.data)
    ? [[String(index), item.name]] : [])]);
  controls.append(field('Template', templates), field('Image ratio', aspect), field('Background', background), field('Attached local photo', photos));
  const stage = node('div'); Object.assign(stage.style, { position: 'relative', width: '100%', maxWidth: '540px', minWidth: '0', margin: '0 auto' });
  canvas.className = 'share-preview'; canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Poster preview. Select a layer and use drag, pinch or arrow keys to edit.');
  Object.assign(canvas.style, { width: '100%', maxWidth: '100%', height: 'auto', display: 'block', touchAction: 'none', borderRadius: '10px', backgroundColor: '#e6e4da' });
  const outline = node('div'); outline.hidden = true;
  Object.assign(outline.style, { position: 'absolute', boxSizing: 'border-box', border: '2px solid #c7f06b', pointerEvents: 'none' });
  stage.append(canvas, outline);
  const layerSelect = select([]), editContent = select(catalog.map(item => [item.id, optionLabel(item)]));
  const addContent = select(catalog.map(item => [item.id, optionLabel(item)]));
  const transforms = node('div'); transforms.className = 'share-tools';
  const axes = {};
  for (const [key, title] of [['x', 'Horizontal position'], ['y', 'Vertical position'], ['scale', 'Size']]) {
    const input = node('input'); input.type = 'range'; input.step = '.01';
    const value = node('output');
    const wrapper = field(title, input); wrapper.appendChild(value); transforms.appendChild(wrapper); axes[key] = { input, value };
    on(input, 'input', () => {
      const target = currentTarget(); if (!target) return;
      releasePointers();
      const n = Number(input.value); if (!Number.isFinite(n)) return;
      target[key] = key === 'scale' ? clamp(n, selected < 0 ? 1 : .1, selected < 0 ? 32 : 8) : clamp(n, 0, 1);
      changed();
    });
  }
  const currentTarget = () => selected >= 0 ? options.layers[selected] : options.image && options.background === 'photo' ? options.photo : null;
  const exportButton = button('Create PNG', () => exportPNG());
  download = node('a', 'Download PNG'); download.download = 'Crux-poster.png'; download.hidden = true;
  const remove = button('Delete layer', () => {
    if (selected < 0) return;
    options.layers.splice(selected, 1); selected = Math.min(selected, options.layers.length - 1); rebuildLayers(); changed();
  });
  const forward = button('Bring forward', () => reorder(1));
  const backward = button('Send backward', () => reorder(-1));
  function reorder(delta) {
    const next = selected + delta;
    if (selected < 0 || next < 0 || next >= options.layers.length) return;
    [options.layers[selected], options.layers[next]] = [options.layers[next], options.layers[selected]];
    selected = next; rebuildLayers(); changed();
  }
  function rebuildLayers() {
    releasePointers(); layerSelect.replaceChildren();
    const photo = node('option', 'Photo / background'); photo.value = '-1'; layerSelect.appendChild(photo);
    options.layers.forEach((layer, index) => { const item = node('option', `${index + 1} · ${label(layer.id)}`); item.value = String(index); layerSelect.appendChild(item); });
    layerSelect.value = String(selected);
  }
  function paint() {
    if (frame !== null && typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(frame);
    frame = null; if (disposed) return;
    try { bounds = drawPoster(ctx, model, options); }
    catch (_) { message('The poster could not be drawn. Try another layout or background.'); return; }
    const box = selected >= 0 ? bounds[selected] : null;
    outline.hidden = !box || box.width <= 0 || box.height <= 0;
    if (!outline.hidden) Object.assign(outline.style, { left: `${box.x / canvas.width * 100}%`, top: `${box.y / canvas.height * 100}%`, width: `${box.width / canvas.width * 100}%`, height: `${box.height / canvas.height * 100}%` });
    const target = currentTarget();
    editContent.disabled = selected < 0;
    if (selected >= 0) editContent.value = options.layers[selected].id;
    remove.disabled = selected < 0; forward.disabled = selected < 0 || selected >= options.layers.length - 1; backward.disabled = selected <= 0;
    for (const key of ['x', 'y', 'scale']) {
      const { input, value } = axes[key]; input.disabled = !target;
      input.min = key === 'scale' ? selected < 0 ? '1' : '.1' : '0'; input.max = key === 'scale' ? selected < 0 ? '32' : '8' : '1';
      input.value = String(target ? target[key] : key === 'scale' ? 1 : .5);
      value.textContent = key === 'scale' ? `${Math.round(Number(input.value) * 100)}%` : `${Math.round(Number(input.value) * 100)} / 100`;
    }
  }
  function changed() {
    revision++; encoding = false; revokePNG(); exportButton.disabled = !!pendingImage;
    if (frame === null) {
      if (typeof win.requestAnimationFrame === 'function') frame = win.requestAnimationFrame(paint);
      else paint();
    }
  }
  function resize() {
    releasePointers();
    [canvas.width, canvas.height] = ratios[aspect.value]; changed();
  }
  on(layerSelect, 'change', () => {
    const index = Number(layerSelect.value);
    if (!Number.isInteger(index) || index < -1 || index >= options.layers.length) return;
    releasePointers(); selected = index; paint();
  });
  on(editContent, 'change', () => {
    if (selected < 0 || !catalog.some(item => item.id === editContent.value)) return;
    options.layers[selected].id = editContent.value; rebuildLayers(); changed();
  });
  const add = button('Add layer', () => {
    if (!catalog.some(item => item.id === addContent.value)) return;
    options.layers.push({ id: addContent.value, x: .5, y: .5, scale: 1 }); selected = options.layers.length - 1;
    rebuildLayers(); changed(); message('Layer added. Drag it or use the position and size controls.');
  });
  const apply = button('Apply template', () => {
    releasePointers(); template = templates.value; options.layers = posterLayout(model, template); selected = options.layers.length ? 0 : -1;
    if (template !== 'blank') aspect.value = template === 'summary' ? '9:16' : '4:5';
    rebuildLayers(); resize(); message('Template applied. It replaces the layer layout.');
  });
  on(aspect, 'change', resize);
  on(background, 'change', () => {
    releasePointers();
    if (pendingImage) { imageToken++; discardImage(pendingImage); pendingImage = null; photos.value = imageIndex; }
    if (background.value === 'photo' && !options.image) { background.value = options.background; message('Choose an attached photo first.'); return; }
    options.background = background.value; changed();
  });
  on(photos, 'change', () => {
    releasePointers();
    const value = photos.value, token = ++imageToken;
    discardImage(pendingImage); pendingImage = null; changed();
    if (!value) {
      discardImage(options.image); options.image = null; imageIndex = ''; options.photo = { x: .5, y: .5, scale: 1 };
      if (options.background === 'photo') options.background = 'dark'; background.value = options.background;
      selected = -1; rebuildLayers(); paint(); message('Photo removed from this poster.'); return;
    }
    const item = project.items[Number(value)];
    if (!item || !/^data:image\/(?:jpeg|png|webp);base64,/.test(item.data)) { photos.value = imageIndex; message('Choose a local attached photo.'); return; }
    const image = doc.createElement('img'); image.decoding = 'async'; pendingImage = image; exportButton.disabled = true;
    image.onload = () => {
      if (disposed || token !== imageToken) return;
      if (!(image.naturalWidth > 0 && image.naturalHeight > 0)) { image.onerror(); return; }
      discardImage(options.image); image.onload = image.onerror = null; pendingImage = null; options.image = image; imageIndex = value;
      options.background = background.value = 'photo'; options.photo = { x: .5, y: .5, scale: 1 };
      selected = -1; rebuildLayers(); changed(); message('Photo chosen. Use crop controls or drag and pinch the background.');
    };
    image.onerror = () => {
      if (disposed || token !== imageToken) return;
      discardImage(image); pendingImage = null; photos.value = imageIndex; exportButton.disabled = false;
      message('This photo could not be decoded. Choose another photo or use a solid background.');
    };
    image.src = item.data; message('Reading the chosen photo locally…');
  });
  function exportPNG() {
    if (pendingImage || encoding) return;
    revokePNG(); const token = revision; encoding = true; exportButton.disabled = true;
    try {
      const output = doc.createElement('canvas'); output.width = canvas.width; output.height = canvas.height;
      const context = output.getContext('2d'); if (!context) throw Error('PNG canvas unavailable');
      drawPoster(context, model, options);
      const ready = blob => {
        if (disposed || token !== revision) return;
        encoding = false; exportButton.disabled = false;
        if (!blob) { message('PNG export failed. Try a smaller ratio or another browser.'); return; }
        try {
          pngURL = win.URL.createObjectURL(blob); download.href = pngURL; download.hidden = false;
          message('PNG ready. It is redrawn without original EXIF metadata. Visible photo content and chosen layers are included.');
        } catch (_) { message('This browser could not prepare a download. Try creating the PNG again.'); }
      };
      if (typeof output.toBlob === 'function' && win.URL && typeof win.URL.createObjectURL === 'function') output.toBlob(ready, 'image/png');
      else if (typeof output.toDataURL === 'function') {
        const data = output.toDataURL('image/png'); if (!data.startsWith('data:image/png')) throw Error('PNG unavailable');
        download.href = data; download.hidden = false; encoding = false; exportButton.disabled = false; message('PNG ready to download.');
      } else throw Error('PNG unavailable');
    } catch (_) { encoding = false; exportButton.disabled = false; message('PNG export is unavailable in this browser. Your journal is unchanged.'); }
  }
  const point = event => {
    const rect = canvas.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
      ? { x: (event.clientX - rect.left) / rect.width * canvas.width, y: (event.clientY - rect.top) / rect.height * canvas.height } : null;
  };
  const pick = position => {
    selected = -1;
    for (let i = bounds.length - 1; i >= 0; i--) {
      const b = bounds[i]; if (b.width > 0 && b.height > 0 && position.x >= b.x && position.x <= b.x + b.width && position.y >= b.y && position.y <= b.y + b.height) { selected = i; break; }
    }
    rebuildLayers(); paint();
  };
  const snapshotGesture = () => {
    const target = currentTarget(), points = Array.from(pointers.values()).slice(0, 2);
    if (!target || !points.length) { gesture = null; return; }
    gesture = { target: selected, x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
      y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
      distance: points.length === 2 ? Math.max(1, Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y)) : 1, base: { ...target } };
  };
  if (typeof win.PointerEvent === 'function') {
    on(canvas, 'pointerdown', event => {
      const p = point(event); if (!p) return;
      event.preventDefault(); if (!pointers.size) pick(p);
      pointers.set(event.pointerId, p); try { canvas.setPointerCapture(event.pointerId); } catch (_) {} snapshotGesture();
    });
    on(canvas, 'pointermove', event => {
      if (!pointers.has(event.pointerId)) return;
      const p = point(event); if (!p) return; pointers.set(event.pointerId, p);
      if (!gesture || selected !== gesture.target) return;
      const points = Array.from(pointers.values()).slice(0, 2), target = currentTarget(); if (!target) return;
      const x = points.reduce((sum, q) => sum + q.x, 0) / points.length, y = points.reduce((sum, q) => sum + q.y, 0) / points.length;
      const ratio = points.length === 2 ? Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) / gesture.distance : 1;
      target.scale = clamp(gesture.base.scale * ratio, selected < 0 ? 1 : .1, selected < 0 ? 32 : 8);
      target.x = clamp(gesture.base.x + (x - gesture.x) / canvas.width, 0, 1);
      target.y = clamp(gesture.base.y + (y - gesture.y) / canvas.height, 0, 1);
      changed();
    });
    on(canvas, 'pointerup', event => { pointers.delete(event.pointerId); try { canvas.releasePointerCapture(event.pointerId); } catch (_) {} snapshotGesture(); });
    on(canvas, 'pointercancel', releasePointers);
    on(canvas, 'lostpointercapture', event => { if (pointers.delete(event.pointerId)) snapshotGesture(); });
  } else {
    on(canvas, 'click', event => { const p = point(event); if (p) pick(p); });
    root.appendChild(node('p', 'Drag gestures are unavailable here. Use the position and size sliders or arrow keys.'));
  }
  on(canvas, 'keydown', event => {
    if (event.key === 'Delete' || event.key === 'Backspace') { if (selected >= 0) { event.preventDefault(); remove.click(); } return; }
    const target = currentTarget(); if (!target) return;
    const step = event.shiftKey ? .05 : .01;
    if (event.key === 'ArrowLeft') target.x = clamp(target.x - step, 0, 1);
    else if (event.key === 'ArrowRight') target.x = clamp(target.x + step, 0, 1);
    else if (event.key === 'ArrowUp') target.y = clamp(target.y - step, 0, 1);
    else if (event.key === 'ArrowDown') target.y = clamp(target.y + step, 0, 1);
    else if (event.key === '+' || event.key === '=') target.scale = clamp(target.scale + .1, selected < 0 ? 1 : .1, selected < 0 ? 32 : 8);
    else if (event.key === '-') target.scale = clamp(target.scale - .1, selected < 0 ? 1 : .1, selected < 0 ? 32 : 8);
    else return;
    event.preventDefault(); changed();
  });
  const actions = node('div'); actions.className = 'share-tools';
  actions.append(forward, backward, remove, button('Center selection', () => {
    const target = currentTarget(); if (!target) return; releasePointers(); target.x = target.y = .5; changed();
  }));
  root.append(controls, apply,
    node('p', 'Templates replace layers. HR, load and location-derived content appear only when you choose them. Photos stay off until selected.'),
    stage, node('p', 'Tap a layer to select. Drag to move and pinch to resize. Arrow keys move the selection, + and − resize.'),
    field('Selected layer', layerSelect), field('Change selected content', editContent), transforms, actions,
    field('Add content', addContent), add, exportButton, download, status);
  rebuildLayers(); [canvas.width, canvas.height] = ratios[aspect.value]; paint();
  message('Ready. Choose layers or an attached photo, then create a PNG.');
  return cleanup;
}
