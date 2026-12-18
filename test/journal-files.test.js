import test from 'node:test';
import assert from 'node:assert/strict';
import { readProject, readMedia, coverPayload } from '../.tools/journal-files.js';
import { anchorsFor, memoItem } from '../.tools/journal-data.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lL8AAAAASUVORK5CYII=', 'base64');
const jpeg = Buffer.from([255, 216, 255, 224, 0, 4, 0, 0, 255, 217]);
const ogg = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(23)]);
const data = (bytes = png, type = 'image/png') => `data:${type};base64,${bytes.toString('base64')}`;
const session = () => ({ mode: 'Outdoor', phase: 'finished', startedAt: 1000, finishedAt: 11000, current: null, pausedAt: null,
  attempts: [{ startedAt: 2000, finishedAt: 3000, routeIndex: 1, grade: '5.9' }],
  gps: { start: { lat: 40, lon: 10 }, pins: [{ lat: 40.001, lon: 10, at: 4000 }] },
  journal: { notes: 'Journal note', routes: { 1: { name: 'Route', notes: 'Beta' } } } });
const item = (extra = {}) => ({ data: data(), name: 'Photo.png', at: null, source: 'manual', key: 'session', note: '', ...extra });
function file(bytes, type, name = 'Media', lastModified = 5000) {
  return new File([bytes], name, { type, lastModified });
}
async function browser(run, options = {}) {
  const saved = new Map();
  const calls = { reads: 0, images: [], media: [], canvas: [], encodes: 0, network: 0 };
  const replace = (key, value) => { saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { value, configurable: true, writable: true }); };
  class Reader {
    readAsDataURL(file) {
      calls.reads++;
      if (options.readError) { queueMicrotask(() => this.onerror()); return; }
      Promise.resolve(file.arrayBuffer()).then(bytes => {
        this.result = options.result || data(Buffer.from(bytes), file.type || 'application/octet-stream');
        this.onload();
      }, () => this.onerror());
    }
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then(value => { this.result = value; this.onload && this.onload({ target: this }); this.onloadend && this.onloadend({ target: this }); }, () => this.onerror && this.onerror());
    }
  }
  class Picture {
    naturalWidth = options.width || 1200;
    naturalHeight = options.height || 600;
    set src(value) {
      assert.match(value, /^data:image\/(jpeg|png|webp);base64,/); calls.images.push(value);
      queueMicrotask(() => options.imageError ? this.onerror() : this.onload());
    }
  }
  replace('FileReader', Reader); replace('Image', Picture);
  replace('fetch', () => { calls.network++; throw Error('No network'); });
  replace('document', { createElement(type) {
    assert.equal(type, 'canvas', 'AV decoder must not gate recognized media');
    const canvas = { width: 0, height: 0,
      getContext() { return options.noContext ? null : { drawImage(img, x, y, w, h) { calls.canvas.push([w, h]); } }; },
      toDataURL(type, quality) {
        assert.equal(type, 'image/jpeg'); assert.equal(quality, 0.75); calls.encodes++;
        if (options.largeCover && this.width > 360) return data(Buffer.concat([jpeg.subarray(0, -2), Buffer.alloc(50000), jpeg.subarray(-2)]), 'image/jpeg');
        return data(jpeg, 'image/jpeg');
      }
    }; return canvas;
  } });
  try { return await run(calls); }
  finally { for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } }
}

function exifJpeg() {
  // Local fixture: a real little-endian EXIF APP1 containing DateTimeOriginal.
  const tiff = Buffer.alloc(64);
  tiff.write('II', 0); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8); tiff.writeUInt16LE(0x8769, 10); tiff.writeUInt16LE(4, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt32LE(26, 18);
  tiff.writeUInt16LE(1, 26); tiff.writeUInt16LE(0x9003, 28); tiff.writeUInt16LE(2, 30); tiff.writeUInt32LE(20, 32); tiff.writeUInt32LE(44, 36);
  tiff.write('2024:05:06 07:08:09\0', 44);
  const exif = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  const length = Buffer.alloc(2); length.writeUInt16BE(exif.length + 2);
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([255, 225]), length, exif, jpeg.subarray(2)]);
}

test('bare session and project roundtrip are fresh, preserve journal and validate real anchors', () => {
  const s = session(); assert.deepEqual(readProject(s), { session: s, items: [], cover: null });
  const project = { session: s, items: [item({ key: 'pin:1', note: 'Caption' }), item({ key: 'climb:1' })], cover: 0 };
  const restored = readProject(JSON.parse(JSON.stringify(project))); assert.deepEqual(restored, project);
  restored.session.journal.notes = 'Changed'; restored.items[0].note = 'Changed';
  assert.equal(s.journal.notes, 'Journal note'); assert.equal(project.items[0].note, 'Caption');
  assert.notEqual(restored.session, s);
});

test('corrupt projects, foreign/absent anchor slots, invalid fields and non-photo covers fail', () => {
  for (const key of ['pin:2', 'climb:2', 'track:999', '__proto__', 'foreign:session']) {
    assert.throws(() => readProject({ session: session(), items: [item({ key })], cover: null }), /anchor/);
  }
  for (const change of [{ at: NaN }, { at: -1 }, { source: 'GPS' }, { note: 'x'.repeat(501) }, { name: 'bad\nname' }, { name: 'x'.repeat(161) }, { extra: 1 }]) {
    assert.throws(() => readProject({ session: session(), items: [item(change)] }));
  }
  assert.throws(() => readProject({ session: session(), items: Array(41).fill(item()) }), /40/);
  assert.equal(readProject({ session: session(), items: Array(40).fill(item()) }).items.length, 40);
  assert.throws(() => readProject({ session: session(), items: [], cover: 0 }));
  assert.throws(() => readProject({ session: session(), items: [item({ data: data(ogg, 'audio/ogg') })], cover: 0 }));
  assert.throws(() => readProject({ session: { ...session(), phase: 'rest' } }));
});

test('remote URLs, HTML/SVG, mismatched bytes and malformed/noncanonical base64 are rejected without network', async () => {
  await browser(async calls => {
    for (const value of ['https://example.com/photo.jpg', '//example.com/photo.jpg', 'file:///image.png', 'data:image/svg+xml;base64,PHN2Zy8+', 'data:text/html;base64,PGgxPg==', 'data:image/png;base64,PGh0bWw+', 'data:image/png;base64,AB==', 'data:image/png;base64,AAAA A===']) {
      assert.throws(() => readProject({ session: session(), items: [item({ data: value })] }));
      await assert.rejects(coverPayload(session(), item({ data: value })));
    }
    assert.equal(calls.network, 0); assert.equal(calls.images.length, 0); assert.equal(calls.reads, 0);
  });
});

test('file size/type bounds are checked before FileReader or EXIF, and partial reads fail', async () => {
  await browser(async calls => {
    for (const candidate of [{ size: 0 }, { size: 32 * 1024 * 1024 + 1 }, { size: 10, type: 'image/svg+xml', name: 'image.svg' }, { size: 10, type: '', name: 'image.jpg' }]) await assert.rejects(readMedia(candidate));
    assert.equal(calls.reads, 0);
  });
  await browser(async () => { await assert.rejects(readMedia(file(png, 'image/png', 'Photo.png')), /incomplete/); }, { result: data(png.subarray(0, 30)) });
  await browser(async () => { await assert.rejects(readMedia(file(png, 'image/png')), /read failed/); }, { readError: true });
});

test('JPEG photo time uses real exifr DateTimeOriginal and preserves trailing motion-photo bytes', async () => {
  await browser(async calls => {
    const bytes = Buffer.concat([exifJpeg(), Buffer.from('motion-photo-trailing-data')]);
    const result = await readMedia(file(bytes, 'image/jpeg', 'Camera.jpg', 5000));
    assert.equal(result.source, 'photo time'); assert.equal(result.at, new Date(2024, 4, 6, 7, 8, 9).getTime());
    assert.deepEqual(Buffer.from(result.data.split(',')[1], 'base64'), bytes);
    assert.equal(calls.network, 0);
  });
});

test('missing photo EXIF falls back to file time, invalid file time stays manual, image decode failures reject', async () => {
  await browser(async () => {
    const result = await readMedia(file(jpeg, 'image/jpeg', 'Photo.jpg', 12345));
    assert.equal(result.at, 12345); assert.equal(result.source, 'file time');
    const noTime = { size: png.length, type: 'image/png', name: 'Photo.png', lastModified: NaN, arrayBuffer: async () => Uint8Array.from(png).buffer };
    const manual = await readMedia(noTime); assert.equal(manual.at, null); assert.equal(manual.source, 'manual');
  });
  await browser(async () => { await assert.rejects(readMedia(file(png, 'image/png')), /damaged/); }, { imageError: true });
});

test('recognized AV containers attach without browser codec support; MIME-less opus normalizes', async () => {
  const fixtures = [
    ['audio/ogg', ogg], ['audio/opus', ogg], ['audio/mpeg', Buffer.from('ID3\0\0\0\0\0\0\0')],
    ['audio/wav', Buffer.from('RIFF0000WAVE')], ['audio/x-wav', Buffer.from('RIFF0000WAVE')],
    ['audio/mp4', Buffer.from('0000ftypM4A ')], ['video/mp4', Buffer.from('0000ftypisom')],
    ['video/quicktime', Buffer.from('0000ftypqt  ')], ['video/webm', Buffer.from([26, 69, 223, 163])], ['audio/webm', Buffer.from([26, 69, 223, 163])]
  ];
  await browser(async calls => {
    for (const [type, bytes] of fixtures) {
      const result = await readMedia(file(bytes, type, 'Clip'));
      assert.match(result.data, /^data:(audio|video)\//);
    }
    const opus = await readMedia(file(ogg, '', 'Watch.opus')); assert.ok(opus.data.startsWith('data:audio/opus;base64,'));
    assert.equal(calls.images.length, 0); assert.equal(calls.network, 0);
  });
});

test('raw proprietary watch memo from real memoItem is preserved without a container or decoder', () => {
  const s = session(); const raw = Buffer.from([4, 0, 117, 212, 55, 31, 2, 99]);
  const memo = memoItem(s, anchorsFor(s), { startedAt: s.startedAt, pin: 1, opus: raw.toString('base64') });
  const project = readProject({ session: s, items: [memo], cover: null });
  assert.equal(project.items[0].data, 'data:audio/opus;base64,' + raw.toString('base64'));
  assert.deepEqual(Buffer.from(project.items[0].data.split(',')[1], 'base64'), raw);
  assert.throws(() => readProject({ session: s, items: [item({ data: data(raw, 'audio/opus') })] }), /mismatched/);
  const max = item({ data: data(Buffer.alloc(128 * 1024), 'audio/opus'), source: 'watch memo' });
  assert.equal(readProject({ session: s, items: [max] }).items.length, 1);
  assert.throws(() => readProject({ session: s, items: [{ ...max, data: data(Buffer.alloc(128 * 1024 + 1), 'audio/opus') }] }), /128 KiB/);
});

test('cover payload scales to 480px, re-encodes JPEG independently and shrinks oversized encoder output', async () => {
  await browser(async calls => {
    const result = await coverPayload(session(), item());
    assert.deepEqual(Object.keys(result), ['startedAt', 'cover']); assert.equal(result.startedAt, 1000);
    assert.equal(result.cover, data(jpeg, 'image/jpeg')); assert.ok(result.cover.length <= 60000);
    assert.deepEqual(calls.canvas, [[480, 240], [360, 180]]);
    assert.equal(calls.images[0], data()); assert.equal(calls.network, 0);
    assert.equal(result.cover.includes('Exif'), false);
    assert.deepEqual(await coverPayload(session(), null), { startedAt: 1000, cover: null });
  }, { largeCover: true });
  await browser(async () => { await assert.rejects(coverPayload(session(), item()), /canvas/); }, { noContext: true });
});

test('32 MiB aggregate limit uses original bytes, and large signatures do not re-encode whole files', () => {
  const size = 12 * 1024 * 1024;
  const bytes = Buffer.alloc(size); bytes.write('0000ftypisom', 0);
  const clip = item({ data: data(bytes, 'video/mp4') });
  const originalAtob = globalThis.atob, originalBtoa = globalThis.btoa;
  const decodedLengths = [], encodedLengths = [];
  globalThis.atob = value => { decodedLengths.push(value.length); return originalAtob(value); };
  globalThis.btoa = value => { encodedLengths.push(value.length); return originalBtoa(value); };
  try {
    const project = readProject({ session: session(), items: [clip, clip] }); assert.equal(project.items.length, 2);
    assert.throws(() => readProject({ session: session(), items: [clip, clip, clip] }), /32 MiB/);
    assert.ok(Math.max(...decodedLengths) <= 128); assert.ok(Math.max(...encodedLengths) <= 3);
  } finally { globalThis.atob = originalAtob; globalThis.btoa = originalBtoa; }
});


test('PNG and WebP use file-time fallback and normalize printable basenames', async () => {
  const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v89WAAAAA==', 'base64');
  await browser(async () => {
    for (const [type, bytes, extension] of [['image/png', png, 'png'], ['image/webp', webp, 'webp']]) {
      const result = await readMedia(file(bytes, type, 'folder/Photo.' + extension, 9000));
      assert.equal(result.name, 'Photo.' + extension); assert.equal(result.source, 'file time'); assert.equal(result.at, 9000);
      assert.deepEqual(Buffer.from(result.data.split(',')[1], 'base64'), bytes);
    }
  });
});

test('JPEG requires an EOI even with trailing data and finds a marker across decode chunk boundaries', () => {
  const s = session();
  assert.throws(() => readProject({ session: s, items: [item({ data: data(jpeg.subarray(0, -2), 'image/jpeg') })] }), /mismatched/);
  const crossing = Buffer.alloc(49160);
  jpeg.subarray(0, 3).copy(crossing, 0); crossing[49151] = 255; crossing[49152] = 217;
  const raw = data(crossing, 'image/jpeg');
  assert.equal(readProject({ session: s, items: [item({ data: raw })] }).items[0].data, raw);
});
