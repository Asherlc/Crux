import { drawTrack } from './journal-map.js';

const MEDIA_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime',
  'audio/ogg', 'audio/opus', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/webm',
]);
const escapeHTML = value => String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function localMedia(item) {
  if (!item || typeof item.data !== 'string') return null;
  const match = item.data.match(/^data:([^;,]*);base64,([A-Za-z0-9+/]*={0,2})$/);
  if (!match) return null;
  const type = match[1].toLowerCase();
  if (!MEDIA_TYPES.has(type)) return null;
  return { type, data: item.data };
}

export function timelineHTML(project, anchors, includeTrack = false) {
  const items = project && Array.isArray(project.items) ? project.items : [];
  const anchorList = Array.isArray(anchors) ? anchors : [];
  const anchorByKey = new Map(anchorList.filter(anchor => anchor && typeof anchor.key === 'string').map(anchor => [anchor.key, anchor]));
  const validItems = [];
  items.forEach((item, index) => {
    const media = localMedia(item);
    if (media) validItems.push({ item, media, index });
  });
  const coverIndex = project && Number.isInteger(project.cover) ? project.cover : -1;
  const cover = validItems.find(entry => entry.index === coverIndex && entry.media.type.startsWith('image/'));
  const ordered = validItems.filter(entry => entry !== cover).sort((a, b) => {
    const anchorA = anchorByKey.get(a.item.key), anchorB = anchorByKey.get(b.item.key);
    const aAt = anchorA && Number.isSafeInteger(anchorA.at) ? anchorA.at : Number.isSafeInteger(a.item.at) ? a.item.at : Number.MAX_SAFE_INTEGER;
    const bAt = anchorB && Number.isSafeInteger(anchorB.at) ? anchorB.at : Number.isSafeInteger(b.item.at) ? b.item.at : Number.MAX_SAFE_INTEGER;
    return aAt - bAt || a.index - b.index;
  });
  const cards = (cover ? [cover] : []).concat(ordered).map(entry => {
    const { item, media } = entry;
    const anchor = anchorByKey.get(item.key);
    const place = escapeHTML(anchor && anchor.label ? anchor.label : 'Session');
    const caption = typeof item.note === 'string' && item.note ? `<p class="caption">${escapeHTML(item.note)}</p>` : '';
    const source = escapeHTML(media.data);
    let content;
    if (media.type.startsWith('image/')) content = `<img src="${source}" alt="${place}" loading="lazy">`;
    else if (media.type.startsWith('video/')) content = `<video controls preload="none" playsinline><source src="${source}" type="${escapeHTML(media.type)}"></video>`;
    else content = `<audio controls preload="none"><source src="${source}" type="${escapeHTML(media.type)}"></audio>`;
    return `<article class="card${entry === cover ? ' cover' : ''}">${entry === cover ? '<span class="badge">Cover</span>' : ''}<div class="media">${content}</div><p class="place">${place}</p>${caption}</article>`;
  }).join('\n');
  const body = cards || '<p class="empty">No media is attached to this journal yet.</p>';
  let track = '';
  const browserDocument = typeof globalThis !== 'undefined' ? globalThis.document : null;
  const Serializer = typeof globalThis !== 'undefined' ? globalThis.XMLSerializer : null;
  if (includeTrack === true && project && project.session && browserDocument && typeof browserDocument.createElementNS === 'function' && typeof Serializer === 'function') {
    const svg = browserDocument.createElementNS('http://www.w3.org/2000/svg', 'svg');
    if (drawTrack(svg, project.session, anchorList, items, null, null)) {
      const markup = new Serializer().serializeToString(svg);
      track = `<section class="track"><h2>Activity track</h2>${markup}<p class="track-legend">Gold ring marks attached media · T trailhead · numbered pins · C climbs · track points</p></section>`;
    }
  }
  const trackStyles = track ? '.track{margin:0 0 28px;padding:18px;background:#fffdf8;border:1px solid #ded9cd;border-radius:18px}.track h2{margin:0 0 12px}.track svg{display:block;width:100%;height:auto;max-width:560px;aspect-ratio:1;margin:auto}.track-legend{margin:10px 0 0;color:var(--muted);font-size:14px}' : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'">
  <title>Climbing timeline</title>
  <style>
    :root { color-scheme: light; --paper: #f5f0e5; --ink: #18252d; --lime: #b9f36b; --muted: #64727a; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--paper); color: var(--ink); font: 16px/1.5 system-ui, sans-serif; }
    main { max-width: 980px; margin: auto; padding: clamp(20px, 5vw, 56px); }
    header { border-bottom: 1px solid #c8c5b9; padding-bottom: 20px; margin-bottom: 28px; }
    h1 { font-size: clamp(32px, 6vw, 52px); line-height: 1.05; margin: 0; color: var(--ink); }
    header p { color: var(--muted); margin: 10px 0 0; }
    .gallery { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 20px; }
    .card { position: relative; background: #fffdf8; border: 1px solid #ded9cd; border-radius: 18px; padding: 14px; box-shadow: 0 5px 18px #18252d0d; }
    .card.cover { grid-column: 1 / -1; border-color: #9dbd72; }
    .media { overflow: hidden; border-radius: 12px; background: #e8e5dc; display: grid; place-items: center; min-height: 120px; }
    .media img, .media video { display: block; width: 100%; height: auto; max-height: 70vh; object-fit: contain; }
    .media audio { width: 100%; padding: 20px; }
    .place { font-weight: 700; margin: 12px 0 0; }
    .caption { white-space: pre-wrap; margin: 5px 0 0; color: #42515a; }
    .badge { display: inline-block; background: var(--lime); padding: 4px 10px; border-radius: 20px; font-size: 12px; font-weight: 800; margin: 0 0 10px; }
    .empty { padding: 30px; border: 1px dashed #aaa795; border-radius: 14px; color: var(--muted); }
    footer { margin-top: 28px; color: var(--muted); font-size: 13px; }
    ${trackStyles}
  </style>
</head>
<body>
  <main>
    <header><h1>Climbing timeline</h1><p>Crux Journal</p></header>
    ${track}
    <section class="gallery">${body}</section>
    <footer>Original media may retain embedded metadata.</footer>
  </main>
</body>
</html>`;
}
