import test from 'node:test';
import assert from 'node:assert/strict';
import { mountMedia } from '../.tools/live-media.js';

function panel() {
  const urls = new Map(), nodes = [];
  let hide;
  const doc = {
    defaultView: {
      addEventListener(type, fn) { if (type === 'pagehide') hide = fn; },
      URL: {
        createObjectURL(blob) { const id = 'blob:' + urls.size; urls.set(id, blob); return id; },
        revokeObjectURL(id) { urls.delete(id); }
      }
    },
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

test('camera and video files have distinct local previews released on exit', () => {
  const { nodes, urls, hide } = panel();
  for (const type of ['image', 'video']) {
    const input = nodes.find(n => n.accept === type + '/*');
    assert.equal(input.capture, 'environment');
    input.files = [{ type: type + '/test', name: 'private', size: 100 }];
    input.onchange();
  }
  assert.equal(urls.size, 2);
  nodes.find(n => n.textContent === 'Delete preview').onclick();
  assert.equal(urls.size, 1);
  hide();
  assert.equal(urls.size, 0);
});