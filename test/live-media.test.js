import test from 'node:test';
import assert from 'node:assert/strict';
import { mountMedia } from '../.tools/live-media.js';

function panel(Recognition) {
  const urls = new Map(), nodes = [];
  let saved, hide;
  const doc = {
    defaultView: { SpeechRecognition: Recognition, navigator: { language: 'en-US' },
      addEventListener(type, fn) { if (type === 'pagehide') hide = fn; },
      setTimeout(fn) { fn(); },
      URL: { createObjectURL(blob) { const id = 'blob:' + urls.size; urls.set(id, blob); return id; },
        revokeObjectURL(id) { urls.delete(id); } } },
    createElement(tag) {
      const node = { tag, ownerDocument: doc, setAttribute(key, value) { this[key] = value; },
        append() {}, replaceChildren() {}, click() { saved = urls.get(this.href); } };
      nodes.push(node);
      return node;
    },
  };
  mountMedia(doc.createElement('main'), () => ({ lat: 42, lon: 9 }));
  return { urls, hide, nodes, saved: () => saved, button: text => nodes.find(n => n.textContent === text) };
}

test('camera, video and voice files have distinct local previews released on exit', () => {
  const { nodes, urls, hide } = panel();
  for (const type of ['image', 'video', 'audio']) {
    const input = nodes.find(n => n.accept === type + '/*');
    assert.equal(input.capture, 'environment');
    input.files = [{ type: type + '/test', name: 'private', size: 100 }];
    input.onchange();
  }
  assert.equal(urls.size, 3);
  nodes.find(n => n.textContent === 'Delete preview').onclick();
  assert.equal(urls.size, 2);
  hide();
  assert.equal(urls.size, 0);
});

test('speech cannot start with missing or remote-only recognition, missing packs or a closed view', async () => {
  let starts = 0;
  class Recognition { start() { starts++; } }
  for (const implementation of [undefined, Recognition,
    class extends Recognition { processLocally = false; static async available() { return 'downloadable'; } },
    class extends Recognition { get processLocally() { return false; } set processLocally(v) {} static async available() { return 'available'; } }]) {
    await panel(implementation).button('Speak pin locally').onclick();
  }
  const local = panel(class extends Recognition { processLocally = false; static async available() { return 'available'; } });
  const pending = local.button('Speak pin locally').onclick();
  local.hide();
  await pending;
  assert.equal(starts, 0);
});

test('on-device speech suggests an editable icon and saves the reviewed note and position', async () => {
  class Local {
    processLocally = false;
    static async available(config) {
      assert.deepEqual(config, { langs: ['en-US'], processLocally: true });
      return 'available';
    }
    start() {
      assert.equal(this.processLocally, true);
      this.onresult({ results: [[{ transcript: 'Water stop' }]] });
      this.onend();
    }
  }
  const ui = panel(Local);
  await ui.button('Speak pin locally').onclick();
  const icon = ui.nodes.find(n => n.tag === 'select');
  assert.equal(icon.value, 'Water');
  icon.value = 'Camp';
  await ui.button('Download pin with GPS').onclick();
  const result = JSON.parse(await ui.saved().text());
  assert.equal(result.text, 'Water stop');
  assert.equal(result.kind, 'Camp');
  assert.equal(result.lat, 42);
});
