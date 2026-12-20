import { anchorsFor, matchAnchor, memoItem } from './journal-data.js';
import { readProject, readMedia, coverPayload } from './journal-files.js';
import { drawTrack } from './journal-map.js';
import { timelineHTML } from './journal-share.js';
import { mountPoster } from './poster-view.js';
import { mountFlight } from './flight-view.js';
import { mountEffort } from './effort.js';
import { transcribeMemo } from './transcript.js';
import { hangProgress } from '../common/hangboard.js';

const JSON_LIMIT = 48 * 1024 * 1024;
const MEDIA_LIMIT = 32 * 1024 * 1024;
const finite = Number.isFinite;
const photo = item => item.data.startsWith('data:image/');
const kind = item => photo(item) ? 'Photo' : item.data.startsWith('data:video/') ? 'Video' : 'Audio';
const duration = ms => {
  if (!finite(ms) || ms < 0) return 'Time not recorded';
  const s = Math.round(ms / 1000), m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m ${s % 60}s`;
};
const localTime = at => finite(at) ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Time not recorded';
function originalName(item) {
  const type = item.data.slice(5, item.data.indexOf(';'));
  const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4',
    'video/webm': 'webm', 'video/quicktime': 'mov', 'audio/opus': 'opus', 'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'audio/webm': 'webm' }[type];
  if (!extension) throw Error('Unsupported original media type');
  const stem = item.name.replace(/\.[^.]*$/, '').replace(/[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/^\.+|[. ]+$/g, '').slice(0, 110) || 'Crux-media';
  return `${stem}.${item.source === 'watch memo' && type === 'audio/ogg' ? 'opus' : extension}`;
}

export function mount(root = document) {
  const win = root.defaultView || window;
  const $ = id => root.getElementById(id);
  const node = (tag, className = '', text = '') => {
    const element = root.createElement(tag);
    if (className) element.className = className;
    if (text !== '') element.textContent = String(text);
    return element;
  };
  const action = (label, callback, className = '') => {
    const element = node('button', className, label);
    element.type = 'button'; element.addEventListener('click', callback); return element;
  };
  let project = null, anchors = [], selected = -1, selectedKey = 'session', dirty = false, operation = 0, shown = 20;
  let transcription = null;
  function cancelTranscription(message = 'Local transcription cancelled.') {
    const pending = transcription; transcription = null;
    if (!pending) return;
    pending.controller.abort();
    $('transcribe-local').disabled = false; $('transcribe-cancel').hidden = true;
    $('transcript-status').textContent = message;
  }
  const forSharing = () => {
    const { effort, ...journal } = project.session.journal || {};
    const { rpe, effort: privateEffort, ...session } = project.session;
    return { ...project, session: { ...session, journal },
      items: project.items.map(({ transcript, ...item }) => item) };
  };
  let effortVersion = 0, effortSlot = null, syncEffort = null;
  function highlightEffort() {
    const map = $('journal-map');
    const previous = map.querySelector('[data-effort-current="true"]');
    if (previous) previous.removeAttribute('data-effort-current');
    if (effortSlot === null) return;
    const marker = map.querySelector(`[data-kind="trace-point"][data-key="track:${effortSlot}"]`);
    if (marker) marker.setAttribute('data-effort-current', 'true');
  }
  function clearEffort() {
    effortVersion++; effortSlot = null; syncEffort = null;
    $('journal-effort').replaceChildren(); $('journal-effort').hidden = true;
    highlightEffort();
  }
  function openEffort() {
    const version = effortVersion;
    syncEffort = mountEffort($('journal-effort'), project.session, sample => {
      if (!project || version !== effortVersion) return;
      effortSlot = sample && sample.geo && Number.isInteger(sample.index) ? sample.index : null;
      highlightEffort();
    });
  }
  const urls = new Set();
  let shareCleanup = null, shareOpener = null;
  const shareActions = { photo: 'custom-photo', summary: 'data-summary', flight: 'flight-open' };
  function closeShare(focus = false) {
    const cleanup = shareCleanup, opener = shareOpener;
    shareCleanup = null; shareOpener = null;
    try { if (typeof cleanup === 'function') cleanup(); }
    catch (_) { status('The editor was closed. Reopen it to prepare a fresh export.', true); }
    $('share-content').replaceChildren(); delete $('share-content').dataset.mode;
    $('share-editor').hidden = true;
    Object.values(shareActions).forEach(id => $(id).setAttribute('aria-expanded', 'false'));
    if (focus && opener) opener.focus();
  }
  function openShare(mode) {
    if (!project) return;
    cancelTranscription(); closeShare();
    const opener = $(shareActions[mode]);
    shareOpener = opener;
    const container = $('share-content');
    container.dataset.mode = mode;
    $('share-editor-title').textContent = { photo: 'Custom photo', summary: 'Data summary', flight: '3D flyover' }[mode];
    $('share-editor').hidden = false; shareOpener.setAttribute('aria-expanded', 'true');
    try { shareCleanup = (mode === 'flight' ? mountFlight : mountPoster)(container, forSharing(), anchors); }
    catch (_) {
      closeShare(); shareOpener = opener; container.dataset.mode = mode;
      $('share-editor').hidden = false; opener.setAttribute('aria-expanded', 'true');
      container.appendChild(node('p', '', 'This editor is unavailable in this browser. Try another editor or save your project.'));
    }
    $('share-editor').scrollIntoView({ block: 'start', behavior: 'auto' });
    $('share-editor-title').focus();
  }
  const asyncIds = ['import-json', 'project-file', 'media-files', 'capture-photo', 'capture-video', 'capture-audio', 'add-memo', 'save-project', 'export-cover', 'share-timeline'];
  const status = (message, error = false) => { $('status').textContent = message; $('status').dataset.error = String(error); };
  const savedState = () => { $('save-state').textContent = dirty ? 'Unsaved changes · save a project' : 'Unchanged since open / export · no autosave'; };
  const changed = () => { cancelTranscription('Local transcription cancelled because the journal changed.'); closeShare(); dirty = true; savedState(); hideCoverPayload(); };
  const hideCoverPayload = () => { $('cover-output').hidden = true; $('cover-json').value = ''; };
  const pausePreview = () => {
    $('media-preview').querySelectorAll('audio,video').forEach(media => { media.pause(); media.removeAttribute('src'); media.load(); });
  };
  const downloadable = (data, name, type) => {
    const url = URL.createObjectURL(new Blob([data], { type })); urls.add(url);
    const link = node('a'); link.href = url; link.download = name; root.body.appendChild(link); link.click(); link.remove();
    win.setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url); }, 30000);
  };
  async function work(label, run) {
    cancelTranscription();
    const token = ++operation;
    asyncIds.forEach(id => { $(id).disabled = true; }); status(label);
    try { await run(() => token === operation); }
    catch (error) { if (token === operation) status(error.message || 'Could not read this file. Your current journal is unchanged.', true); }
    finally { if (token === operation) {
      asyncIds.forEach(id => { $(id).disabled = false; });
      $('export-cover').disabled = !project || project.cover === null;
    } }
  }
  const validate = value => readProject(value);
  function commit(next, unsaved) {
    clearEffort();
    closeShare(); pausePreview(); project = next; anchors = anchorsFor(project.session);
    selected = project.items.length ? 0 : -1; selectedKey = selected >= 0 ? project.items[selected].key : 'session';
    dirty = unsaved; shown = 20; hideCoverPayload();
    $('share-track').checked = false;
    $('journal-notes').value = typeof project.session.journal?.notes === 'string' ? project.session.journal.notes : '';
    $('journal-json').value = ''; $('memo-json').value = '';
    $('start').hidden = true; $('editor').hidden = false; $('new-journal').hidden = false;
    $('climb-review').open = false;
    $('climb-review').hidden = !project.session.attempts.length;
    $('climb-rows').replaceChildren();
    appendClimbs();
    render(); openEffort(); $('session-title').focus();
  }
  async function openJSON(read) {
    await work('Reading your journal locally…', async current => {
      const text = await read(); if (!current()) return;
      if (typeof text !== 'string' || text.length > JSON_LIMIT) throw Error('JSON exceeds the 48 MiB import limit.');
      const object = JSON.parse(text), next = validate(object);
      if (!current()) return;
      if (project && !win.confirm('Replace the current journal? Save a portable project first to keep your media and changes.')) { status('Current journal kept.'); return; }
      commit(next, !Object.prototype.hasOwnProperty.call(object, 'session'));
      status(`${next.items.length ? 'Project opened' : 'Session opened'}. Add local media or explore the recorded anchors.`);
    });
  }
  function appendClimbs() {
    if (!project) return;
    const body = $('climb-rows'), attempts = project.session.attempts;
    const first = body.children.length;
    const label = value => typeof value === 'string' ? value.slice(0, 40) : '';
    attempts.slice(first, first + 20).forEach((attempt, i) => {
      const a = attempt || {};
      const grade = [a.system === 'V' ? '' : label(a.system), label(a.grade)].filter(Boolean).join(' ');
      const mean = finite(a.hrSum) && finite(a.hrCount) && a.hrCount > 0 ? a.hrSum / a.hrCount : null;
      const tr = node('tr');
      const cells = [String(first + i + 1), label(a.grade) ? grade : '—', label(a.style) || '—',
        finite(a.duration) && a.duration >= 0 ? duration(a.duration) : '—',
        finite(a.ascentM) && a.ascentM >= 0 ? `${Math.round(a.ascentM)} m` : '—',
        Number.isInteger(a.falls) && a.falls >= 0 ? String(a.falls) : '—',
        finite(mean) && mean > 0 ? `${Math.round(mean)} bpm` : '—'];
      tr.append(...cells.map(value => node('td', '', value)));
      body.appendChild(tr);
    });
    $('more-climbs').hidden = body.children.length >= attempts.length;
  }
  $('more-climbs').addEventListener('click', appendClimbs);
  function renderHeader() {
    const s = project.session;
    $('session-mode').textContent = `${s.mode} / field journal`;
    $('session-title').textContent = new Date(s.startedAt).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' });
    $('session-date').textContent = `${localTime(s.startedAt)}–${localTime(s.finishedAt)} · ${duration(s.finishedAt - s.startedAt)} recorded span, including pauses`;
    const cover = project.cover === null ? null : project.items[project.cover];
    $('cover-banner').hidden = !cover;
    if (cover) $('cover-image').src = cover.data; else $('cover-image').removeAttribute('src');
    $('clear-cover').disabled = !cover; $('export-cover').disabled = !cover;
    const attempts = s.attempts;
    const gain = attempts.filter(a => a && finite(a.ascentM) && a.ascentM >= 0);
    const hr = finite(s.hrCount) && s.hrCount > 0 && finite(s.hrSum) ? s.hrSum / s.hrCount : null;
    const progress = s.mode === 'Hangboard' ? hangProgress(s, s.finishedAt) : null;
    const metrics = [[String(attempts.length), 'Recorded climbs', 'Attempts in this session'],
      [gain.length ? `${Math.round(gain.reduce((sum, a) => sum + a.ascentM, 0))} m` : '—', 'Recorded gain', gain.length ? `${gain.length} of ${attempts.length} climbs measured` : 'No recorded climb heights'],
      [finite(hr) && hr > 0 ? `${Math.round(hr)} bpm` : '—', 'Average heart rate', finite(hr) && hr > 0 ? 'From recorded session readings' : 'No recorded session HR']];
    if (progress) metrics.splice(0, 2, [String(progress.done), 'Completed holds', `${progress.goal} planned holds`],
      [duration(progress.hangMs), 'Hang time', 'Timed holds including partial holds']);
    const effort = s.journal?.effort;
    $('session-perceived-effort').hidden = !Number.isFinite(effort) || effort < 0 || effort > 10;
    $('session-perceived-effort').textContent = $('session-perceived-effort').hidden ? '' : `Perceived effort ${effort}/10 · private session rating`;
    $('highlights').replaceChildren(...metrics.map(([value, label, detail]) => {
      const block = node('div', 'stat'); block.append(node('strong', '', value), node('span', '', label), node('span', '', detail)); return block;
    })); savedState();
  }
  function renderMap() {
    const version = effortVersion;
    const hasMap = drawTrack($('journal-map'), project.session, anchors, project.items, selectedKey, key => {
      if (!project || version !== effortVersion) return;
      if (/^track:\d+$/.test(key) && typeof syncEffort === 'function') syncEffort(Number(key.slice(6)));
      place(key);
    });
    highlightEffort();
    $('journal-map').hidden = !hasMap; $('map-empty').hidden = hasMap;
    const anchor = anchors.find(a => a.key === selectedKey);
    $('map-selection').textContent = anchor ? anchor.label : '';
    $('map-hint').textContent = selected >= 0 ? 'Tap a recorded anchor to move the selected media. You can also use the anchor chooser.' : 'Choose an anchor to explore. Select media to place it here.';
  }
  function choose(index, scroll = false) {
    closeShare(); selected = index; selectedKey = project.items[index].key;
    renderGallery(); renderInspector(); renderMap(); renderTimeline();
    if (scroll) $('media-inspector').scrollIntoView({ block: 'start', behavior: 'auto' });
  }
  function place(key) {
    if (!anchors.some(a => a.key === key)) return;
    closeShare(); selectedKey = key;
    if (selected >= 0) {
      project.items[selected].key = key; changed();
      status(`Media placed at ${anchors.find(a => a.key === key).label}. Save the project to keep this change.`);
      renderInspector(); renderGallery();
    }
    renderMap(); renderTimeline();
  }
  function thumbnail(item, className = '') {
    if (photo(item)) { const img = node('img', className); img.src = item.data; img.alt = ''; img.loading = 'lazy'; return img; }
    return node('span', className || 'media-kind', kind(item));
  }
  function renderGallery() {
    $('media-count').textContent = `${project.items.length} / 40`;
    $('media-empty').hidden = project.items.length > 0;
    $('media-strip').replaceChildren(...project.items.map((item, index) => {
      const button = action('', () => choose(index), 'media-thumb');
      button.setAttribute('aria-label', `${kind(item)} ${index + 1}: ${item.name}${project.cover === index ? ', cover' : ''}`);
      button.setAttribute('aria-pressed', String(index === selected)); button.title = item.name;
      button.append(thumbnail(item), node('b', '', String(index + 1)));
      if (project.cover === index) button.append(node('b', 'cover-mark', 'Cover')); return button;
    }));
  }
  function renderInspector() {
    cancelTranscription();
    $('memo-transcript').hidden = true; $('memo-transcript-text').value = ''; $('transcript-status').textContent = '';
    pausePreview(); $('media-preview').replaceChildren(); $('playback-note').hidden = true;
    const item = project.items[selected]; $('media-inspector').hidden = !item;
    if (!item) return;
    $('media-index').textContent = `${kind(item)} ${selected + 1} of ${project.items.length}${project.cover === selected ? ' / cover' : ''}`;
    $('media-name').textContent = item.name;
    const element = node(photo(item) ? 'img' : kind(item) === 'Video' ? 'video' : 'audio');
    if (photo(item)) element.alt = item.note || 'Selected journal photo';
    else { element.controls = true; element.preload = 'none'; element.setAttribute('playsinline', ''); }
    element.addEventListener('error', () => { if (project?.items[selected] !== item) return; $('playback-note').textContent = 'This browser cannot display or play this original. Firmware Opus support varies. You can still download the original file.'; $('playback-note').hidden = false; });
    element.src = item.data; $('media-preview').appendChild(element);
    $('media-source').textContent = `Source · ${item.source}${item.at === null ? ' · no timestamp' : ` · ${new Date(item.at).toLocaleString()}`}. Check the placement below.`;
    $('anchor-select').replaceChildren(...anchors.map(anchor => {
      const option = node('option', '', `${anchor.label} · ${localTime(anchor.at)}`); option.value = anchor.key; return option;
    })); $('anchor-select').value = item.key;
    const anchor = anchors.find(a => a.key === item.key);
    $('placement-detail').textContent = `${anchor?.point ? 'Recorded location' : 'No GPS location at this anchor'} · ${anchor?.label || 'Session'}`;
    $('media-caption').value = item.note;
    $('memo-transcript').hidden = item.source !== 'watch memo';
    $('memo-transcript-text').value = item.source === 'watch memo' ? item.transcript || '' : '';
    $('rematch-media').disabled = item.at === null || item.source === 'watch memo';
    $('choose-cover').hidden = !photo(item); $('choose-cover').textContent = project.cover === selected ? 'Selected cover' : 'Use as cover';
    $('choose-cover').disabled = project.cover === selected;
    $('download-original').href = item.data; $('download-original').download = originalName(item);
  }
  function renderTimeline() {
    const rows = anchors.filter(a => !a.key.startsWith('track:') || project.items.some(item => item.key === a.key))
      .sort((a, b) => a.key === 'session' ? -1 : b.key === 'session' ? 1 : (a.at ?? Infinity) - (b.at ?? Infinity));
    $('timeline-count').textContent = project.session.mode === 'Hangboard' ? `${project.items.length} media · session journal` : `${project.session.attempts.length} climbs · ${project.items.length} media`;
    const entries = rows.slice(0, shown).map(anchor => {
      const entry = node('article', `entry${anchor.key === selectedKey ? ' selected' : ''}`); entry.dataset.key = anchor.key;
      entry.append(node('p', 'entry-time', localTime(anchor.at)));
      const title = node('h3'); title.appendChild(action(anchor.label, () => {
        closeShare(); selected = -1; selectedKey = anchor.key; renderGallery(); renderInspector(); renderMap(); renderTimeline();
      }, 'entry-pick')); entry.appendChild(title);
      if (anchor.key !== 'session' && anchor.detail) entry.appendChild(node('p', '', anchor.detail));
      if (anchor.key.startsWith('climb:')) {
        const a = project.session.attempts[Number(anchor.key.slice(6)) - 1];
        const details = [duration(a.duration), finite(a.ascentM) ? `${Math.round(a.ascentM)} m gain` : null,
          finite(a.lossM) ? `${Math.round(a.lossM)} m loss` : null, finite(a.falls) ? `${a.falls} falls` : null,
          finite(a.avgHeartRate) && a.avgHeartRate > 0 ? `${Math.round(a.avgHeartRate)} bpm average` : null].filter(Boolean);
        entry.appendChild(node('p', 'measures', details.join(' · ')));
      }
      const attached = node('div', 'attachments');
      project.items.map((item, index) => ({ item, index })).filter(({ item }) => item.key === anchor.key)
        .sort((a, b) => (a.item.at ?? Infinity) - (b.item.at ?? Infinity)).forEach(({ item, index }) => {
          const button = action('', () => choose(index, true), `attachment${index === selected ? ' selected' : ''}`);
          button.appendChild(thumbnail(item)); const text = node('div');
          text.append(node('strong', '', item.note || `${kind(item)} ${index + 1}`), node('small', '', `${item.source}${project.cover === index ? ' · Cover' : ''}`));
          button.appendChild(text); attached.appendChild(button);
        });
      if (attached.childNodes.length) entry.appendChild(attached); return entry;
    });
    if (rows.length > shown) entries.push(action(`Show more anchors (${rows.length - shown} remaining)`, () => { shown += 20; renderTimeline(); }, 'quiet'));
    $('timeline').replaceChildren(...entries);
  }
  function render() { renderHeader(); renderGallery(); renderInspector(); renderMap(); renderTimeline(); }
  function addItems(items) {
    const oldLength = project.items.length;
    const candidate = { ...project, items: project.items.concat(items) };
    if (candidate.cover === null && !project.items.some(photo)) { const first = candidate.items.findIndex(photo); if (first >= 0) candidate.cover = first; }
    const next = validate(candidate); project = next; anchors = anchorsFor(next.session);
    selected = oldLength; selectedKey = next.items[selected].key; changed(); render();
    status(`${items.length} ${items.length === 1 ? 'item attached' : 'items attached'}. Check source times, placement and captions.`);
  }
  Object.entries(shareActions).forEach(([mode, id]) => $(id).addEventListener('click', () => openShare(mode)));
  $('share-close').addEventListener('click', () => closeShare(true));
  $('import-json').addEventListener('click', () => openJSON(() => $('journal-json').value));
  $('project-file').addEventListener('change', event => {
    const file = event.target.files[0]; event.target.value = ''; if (!file) return;
    openJSON(() => { if (file.size > JSON_LIMIT) throw Error('JSON exceeds the 48 MiB import limit.'); return file.text(); });
  });
  for (const id of ['media-files', 'capture-photo', 'capture-video', 'capture-audio']) $(id).addEventListener('change', event => {
    const files = Array.from(event.target.files); event.target.value = ''; if (!project || !files.length) return;
    work('Reading original media locally…', async current => {
      if (files.length + project.items.length > 40) throw Error('A journal can hold up to 40 media items.');
      if (files.reduce((sum, file) => sum + file.size, 0) > MEDIA_LIMIT) throw Error('These originals exceed the 32 MiB media limit. Choose fewer or smaller files.');
      const added = [];
      for (const file of files) {
        const media = await readMedia(file); if (!current()) return;
        added.push({ ...media, key: matchAnchor(project.session, anchors, media.at), note: '' });
      }
      if (current()) addItems(added);
    });
  });
  $('add-memo').addEventListener('click', () => {
    if (!project) return;
    work('Reading watch memo locally…', async current => {
      const raw = $('memo-json').value;
      if (raw.length > 1024 * 1024) throw Error('Watch memo JSON is too large.');
      const item = memoItem(project.session, anchors, JSON.parse(raw));
      if (!current()) return; addItems([item]); $('memo-json').value = '';
    });
  });
  $('journal-notes').addEventListener('input', event => {
    if (!project) return;
    project.session.journal = { ...project.session.journal, notes: event.target.value }; changed();
  });
  $('journal-notes').addEventListener('change', () => { if (project) { closeShare(); anchors = anchorsFor(project.session); renderTimeline(); } });
  $('memo-transcript-text').addEventListener('input', event => {
    const item = project?.items[selected]; if (item?.source !== 'watch memo') return;
    cancelTranscription('Local transcription cancelled. Your edited text is kept.');
    const value = event.target.value;
    if (value.length > 2000) { $('transcript-status').textContent = 'Use up to 2,000 characters. Your previous text is kept.'; return; }
    const text = value.trim();
    if ((item.transcript || '') === text) return;
    if (text) item.transcript = text; else delete item.transcript;
    changed();
  });
  $('transcribe-cancel').addEventListener('click', () => cancelTranscription());
  $('transcribe-local').addEventListener('click', async () => {
    const item = project?.items[selected];
    if (item?.source !== 'watch memo' || transcription) return;
    if ($('memo-transcript-text').value.trim() && !win.confirm('Replace this private transcript with a new local transcription? Your caption stays unchanged.')) return;
    const controller = new (win.AbortController || globalThis.AbortController)();
    const pending = { item, project, controller }; transcription = pending;
    const current = () => transcription === pending && project === pending.project && project?.items[selected] === item && !controller.signal.aborted;
    $('transcribe-local').disabled = true; $('transcribe-cancel').hidden = false;
    $('transcript-status').textContent = 'Transcribing on this device…';
    try {
      const result = await transcribeMemo(item, controller.signal);
      if (!current()) return;
      if (typeof result !== 'string' || result.length > 2000) throw Error('Local transcription must be text up to 2,000 characters. Your previous text is kept.');
      const text = result.trim();
      if (!text) { $('transcript-status').textContent = 'No words were transcribed. Your previous text is kept.'; return; }
      transcription = null; item.transcript = text; $('memo-transcript-text').value = text; changed();
      $('transcript-status').textContent = 'Transcript added privately. Review it and save a project to keep it.';
    } catch (error) { if (current()) $('transcript-status').textContent = error?.message || 'Local transcription is unavailable in this browser.'; }
    finally { if (transcription === pending || transcription === null) {
      if (transcription === pending) transcription = null;
      $('transcribe-local').disabled = false; $('transcribe-cancel').hidden = true;
    } }
  });
  $('media-caption').addEventListener('input', event => {
    if (!project || selected < 0) return;
    project.items[selected].note = event.target.value.slice(0, 500); changed(); renderTimeline();
  });
  $('anchor-select').addEventListener('change', event => { if (project && selected >= 0) place(event.target.value); });
  $('rematch-media').addEventListener('click', () => { if (project && selected >= 0) place(matchAnchor(project.session, anchors, project.items[selected].at)); });
  $('choose-cover').addEventListener('click', () => {
    if (!project || selected < 0 || !photo(project.items[selected])) return;
    project.cover = selected; changed(); renderHeader(); renderGallery(); renderInspector(); renderTimeline(); status('Cover selected. Save the project or prepare cover JSON for Zepp.');
  });
  $('clear-cover').addEventListener('click', () => {
    if (!project) return; project.cover = null; changed(); renderHeader(); renderGallery(); renderInspector(); renderTimeline(); status('Cover removed from this project. Existing phone cover is unchanged.');
  });
  $('remove-media').addEventListener('click', () => {
    if (!project || selected < 0 || !win.confirm('Remove this attached media from the project? Your original file stays on your device.')) return;
    project.items.splice(selected, 1);
    if (project.cover === selected) project.cover = null; else if (project.cover !== null && project.cover > selected) project.cover--;
    selected = Math.min(selected, project.items.length - 1); selectedKey = selected < 0 ? 'session' : project.items[selected].key;
    changed(); render(); status('Media removed from the project.');
  });
  $('save-project').addEventListener('click', () => {
    if (!project) return;
    work('Preparing your portable project…', async current => {
      const safe = validate(project); if (!current()) return;
      downloadable(JSON.stringify(safe), `Crux-Journal-${safe.session.startedAt}.json`, 'application/json');
      dirty = false; savedState(); status('Project download requested. Keep the JSON file to reopen this journal, including original media.');
    });
  });
  $('export-cover').addEventListener('click', () => {
    if (!project || project.cover === null) return;
    const source = project, item = project.items[project.cover];
    work('Preparing a small JPEG cover…', async current => {
      const payload = await coverPayload(source.session, item);
      if (!current() || project !== source || project.items[project.cover] !== item) return;
      $('cover-json').value = JSON.stringify(payload); $('cover-output').hidden = false;
      status('Cover JSON ready to copy into Zepp. This does not save your journal project.');
    });
  });
  $('copy-cover').addEventListener('click', async () => {
    const text = $('cover-json').value; if (!text) return;
    try { if (!win.navigator.clipboard?.writeText) throw Error('Clipboard unavailable'); await win.navigator.clipboard.writeText(text); status('Cover JSON copied.'); }
    catch (_) { $('cover-json').focus(); $('cover-json').select(); status('Cover JSON selected. Use your browser’s Copy command.'); }
  });
  $('download-cover').addEventListener('click', () => {
    if (project && $('cover-json').value) downloadable($('cover-json').value, `Crux-Cover-${project.session.startedAt}.json`, 'application/json');
  });
  $('share-timeline').addEventListener('click', () => {
    if (!project) return;
    if (!win.confirm('Share attached originals? Pictures, video and audio may retain embedded GPS locations, dates, names and other metadata. The timeline includes media captions and anchor / climb labels. Private session notes and measurements are excluded. Including a route drawing reveals recognizable route shapes and pins, without raw GPS records. Only continue after checking every original you intend to share.')) return;
    work('Preparing a read-only share timeline…', async current => {
      const safe = validate(forSharing()), html = timelineHTML(safe, anchorsFor(safe.session), $('share-track').checked); if (!current()) return;
      downloadable(html, `Crux-Timeline-${safe.session.startedAt}.html`, 'text/html');
      status('Share timeline download requested. Original media may retain private embedded metadata. Your editable project is unchanged.');
    });
  });
  $('new-journal').addEventListener('click', () => {
    if (project && !win.confirm('Close this journal? Save a portable project first. This page has no autosave.')) return;
    cancelTranscription(); ++operation; clearEffort(); closeShare(); pausePreview(); project = null; anchors = []; selected = -1; dirty = false;
    $('share-track').checked = false;
    asyncIds.forEach(id => { $(id).disabled = false; });
    $('journal-json').value = ''; $('memo-json').value = ''; $('journal-notes').value = ''; $('media-caption').value = '';
    $('memo-transcript').hidden = true; $('memo-transcript-text').value = ''; $('transcript-status').textContent = '';
    $('cover-image').removeAttribute('src'); $('download-original').removeAttribute('href');
    for (const id of ['media-preview', 'media-strip', 'timeline', 'journal-map', 'anchor-select', 'climb-rows']) $(id).replaceChildren();
    hideCoverPayload(); $('editor').hidden = true; $('start').hidden = false; $('new-journal').hidden = true;
    $('journal-json').focus(); status('Journal closed. Open a saved project or import another session.');
  });
  win.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
  win.addEventListener('pagehide', event => { cancelTranscription(); if (!event.persisted) clearEffort(); closeShare(); pausePreview(); urls.forEach(url => URL.revokeObjectURL(url)); urls.clear(); });
  return { openJSON };
}
