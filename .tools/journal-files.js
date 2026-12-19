import exifr from 'exifr/dist/lite.esm.js';
import { anchorsFor } from './journal-data.js';

const MAX_BYTES = 32 * 1024 * 1024;
// Exact supported MIME types: JPEG, PNG, WebP; MP4, WebM, QuickTime/MOV;
// audio Opus/Ogg, MPEG/MP3, WAV, MP4 and WebM. Aliases normalize below.
const types = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime',
  'audio/opus', 'audio/ogg', 'audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/webm'];
// Empty-MIME .opus files normalize to audio/opus. Raw proprietary watch
// memo bytes are preserved only with source 'watch memo', capped at 128 KiB.
const aliases = { 'audio/mp3': 'audio/mpeg', 'audio/x-wav': 'audio/wav' };
function mime(value) {
  const type = typeof value === 'string' ? value.toLowerCase() : '';
  const normalized = Object.prototype.hasOwnProperty.call(aliases, type) ? aliases[type] : type;
  if (!types.includes(normalized)) throw new Error('Unsupported media type');
  return normalized;
}
function timestamp(value) { return Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000; }
function name(value) {
  if (typeof value !== 'string') throw new Error('Invalid media name');
  const clean = value.split(/[\\/]/).pop().trim();
  if (!clean || clean.length > 160 || /[\x00-\x1f\x7f]/.test(clean)) throw new Error('Invalid media name');
  return clean;
}
function signature(binary, type) {
  const b = index => binary.charCodeAt(index);
  if (type === 'image/jpeg') return binary.length >= 4 && b(0) === 255 && b(1) === 216 && b(2) === 255;
  if (type === 'image/png') return binary.length >= 24 && binary.startsWith('\x89PNG\r\n\x1a\n') && binary.slice(12, 16) === 'IHDR';
  if (type === 'image/webp') return binary.length >= 12 && binary.startsWith('RIFF') && binary.slice(8, 12) === 'WEBP';
  if (type === 'audio/wav') return binary.length >= 12 && binary.startsWith('RIFF') && binary.slice(8, 12) === 'WAVE';
  if (type === 'audio/ogg' || type === 'audio/opus') return binary.length >= 27 && binary.startsWith('OggS') && b(4) === 0;
  if (type === 'audio/mpeg') return binary.length >= 10 && (binary.startsWith('ID3') || (b(0) === 255 && (b(1) & 224) === 224));
  if (type.endsWith('/webm')) return binary.length >= 4 && binary.startsWith('\x1a\x45\xdf\xa3');
  if (type === 'video/quicktime') return binary.length >= 12 && ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(binary.slice(4, 8));
  return binary.length >= 12 && binary.slice(4, 8) === 'ftyp';
}
function jpegEnd(payload) {
  let previous = '';
  for (let offset = 0; offset < payload.length; offset += 65536) {
    const part = atob(payload.slice(offset, offset + 65536));
    if ((previous + part).includes('\xff\xd9')) return true;
    previous = part.slice(-1);
  }
  return false;
}
function media(data, limit = MAX_BYTES, watchMemo = false) {
  if (typeof data !== 'string') throw new Error('Expected a local base64 media data URL');
  const comma = data.indexOf(',');
  if (comma < 0 || comma > 80) throw new Error('Expected a local base64 media data URL');
  const header = /^data:([^;,]+);base64$/i.exec(data.slice(0, comma));
  if (!header) throw new Error('Expected a local base64 media data URL');
  let type = mime(header[1]);
  const payload = data.slice(comma + 1);
  const bytes = payload.length / 4 * 3 - (payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0);
  if (!payload.length || payload.length % 4 || bytes > limit || bytes <= 0) throw new Error('Media exceeds remaining 32 MiB limit or is empty');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(payload)) throw new Error('Invalid media base64');
  // Check canonical padding bits using only the final quartet; do not decode
  // and re-encode large original files just to inspect their signatures.
  const last = payload.slice(-4);
  if (btoa(atob(last)) !== last) throw new Error('Invalid media base64');
  const rawMemo = watchMemo && type === 'audio/opus';
  if (watchMemo && (!['audio/opus', 'audio/ogg'].includes(type) || bytes > 128 * 1024)) throw new Error('Watch memo must be Opus or Ogg audio up to 128 KiB');
  const prefix = atob(payload.slice(0, Math.min(128, payload.length)));
  if (watchMemo && type === 'audio/opus' && signature(prefix, 'audio/ogg')) type = 'audio/ogg';
  if (!rawMemo && (!signature(prefix, type) || (type === 'image/jpeg' && !jpegEnd(payload)))) throw new Error('Damaged or mismatched media');
  return { data: `data:${type};base64,${payload}`, type, bytes };
}
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }

export function readProject(value) {
  if (!object(value)) throw new Error('Expected session or journal project');
  const wrapped = Object.prototype.hasOwnProperty.call(value, 'session');
  if (wrapped && Object.keys(value).some(key => !['session', 'items', 'cover'].includes(key))) throw new Error('Invalid project fields');
  // Clone the session once, never serialize the growing media project.
  const session = JSON.parse(JSON.stringify(wrapped ? value.session : value));
  if (!object(session) || !timestamp(session.startedAt)) throw new Error('Invalid session');
  const anchors = anchorsFor(session);
  const keys = new Set(anchors.map(anchor => anchor.key));
  const values = wrapped && value.items !== undefined ? value.items : [];
  if (!Array.isArray(values) || values.length > 40) throw new Error('Journal allows up to 40 media items');
  let remaining = MAX_BYTES;
  const items = values.map(item => {
    const hasTranscript = object(item) && Object.prototype.hasOwnProperty.call(item, 'transcript');
    if (!object(item) || Object.keys(item).length !== (hasTranscript ? 7 : 6) ||
        Object.keys(item).some(key => !['data', 'name', 'at', 'source', 'key', 'note', 'transcript'].includes(key)) ||
        !keys.has(item.key) || (item.at !== null && !timestamp(item.at)) ||
        !['photo time', 'file time', 'manual', 'watch memo'].includes(item.source) ||
        typeof item.note !== 'string' || item.note.length > 500) throw new Error('Invalid journal item or anchor');
    if (hasTranscript && (item.source !== 'watch memo' || typeof item.transcript !== 'string' || item.transcript.length > 2000)) throw new Error('Private transcript must be watch memo text up to 2,000 characters');
    const decoded = media(item.data, remaining, item.source === 'watch memo');
    remaining -= decoded.bytes;
    return { data: decoded.data, name: name(item.name), at: item.at, source: item.source, key: item.key, note: item.note,
      ...(hasTranscript && item.transcript.trim() ? { transcript: item.transcript.trim() } : {}) };
  });
  const cover = wrapped && value.cover !== undefined ? value.cover : null;
  if (cover !== null && (!Number.isInteger(cover) || cover < 0 || cover >= items.length || !items[cover].data.startsWith('data:image/'))) throw new Error('Cover must reference a photo');
  return { session, items, cover };
}
function image(data) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      img.onload = img.onerror = null;
      if (!Number.isFinite(img.naturalWidth) || !Number.isFinite(img.naturalHeight) || img.naturalWidth <= 0 || img.naturalHeight <= 0) reject(new Error('Invalid photo dimensions'));
      else resolve(img);
    };
    img.onerror = () => { img.onload = img.onerror = null; reject(new Error('Photo is unavailable or damaged')); };
    img.src = data;
  });
}

export async function readMedia(file) {
  if (!file || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_BYTES) throw new Error('Choose nonempty media up to 32 MiB');
  const filename = name(file.name);
  const opus = !file.type && /\.opus$/i.test(filename);
  const type = opus ? 'audio/opus' : mime(file.type);
  let data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reader.onabort = () => reject(new Error('Media read failed'));
    reader.readAsDataURL(file);
  });
  if (opus && typeof data === 'string') data = data.replace(/^data:(?:application\/octet-stream)?;base64,/i, 'data:audio/opus;base64,');
  const decoded = media(data);
  if (decoded.type !== type || decoded.bytes !== file.size) throw new Error('Media read incomplete or MIME mismatch');
  // Retain recognized AV containers even if this browser lacks their codec.
  if (type.startsWith('image/')) await image(decoded.data);
  let at = timestamp(file.lastModified) ? file.lastModified : null;
  let source = at === null ? 'manual' : 'file time';
  if (type === 'image/jpeg') {
    try {
      const metadata = await exifr.parse(file, { exif: ['DateTimeOriginal'], ifd0: false, ifd1: false, gps: false, interop: false, xmp: false });
      const date = metadata && metadata.DateTimeOriginal;
      const photoAt = date instanceof Date ? date.getTime() : null;
      if (timestamp(photoAt)) { at = photoAt; source = 'photo time'; }
    } catch (_) {} // A missing/invalid EXIF date uses the file time, never GPS.
  }
  return { data: decoded.data, name: filename, at, source };
}

export async function coverPayload(session, item) {
  if (!session || !timestamp(session.startedAt)) throw new Error('Invalid cover session');
  if (item === null) return { startedAt: session.startedAt, cover: null };
  const decoded = media(item && item.data);
  if (!decoded.type.startsWith('image/')) throw new Error('Choose a photo for the cover');
  const img = await image(decoded.data);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Cover canvas unavailable');
  // Redrawing pixels removes source EXIF; reduce dimensions if JPEG exceeds
  // the phone's 60,000-character cover limit. Never upscale or exceed 480 px.
  let edge = Math.min(480, Math.max(img.naturalWidth, img.naturalHeight));
  while (edge >= 1) {
    const scale = edge / Math.max(img.naturalWidth, img.naturalHeight);
    canvas.width = Math.max(1, Math.floor(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.floor(img.naturalHeight * scale));
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    const cover = canvas.toDataURL('image/jpeg', 0.75);
    if (typeof cover === 'string' && cover.length <= 60000 && cover.startsWith('data:image/jpeg;base64,')) {
      return { startedAt: session.startedAt, cover: media(cover).data };
    }
    if (edge === 1) break;
    edge = Math.max(1, Math.floor(edge * 0.75));
  }
  throw new Error('Could not create a bounded JPEG cover');
}
