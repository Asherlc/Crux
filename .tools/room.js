import { historyMode } from '../common/load.js';
import * as L from 'leaflet';
import { mountMedia } from './live-media.js';

const $ = id => document.getElementById(id);
const secret = location.hash.slice(1);
history.replaceState(null, '', '/');
let current, map, layer, satellite, watch, latest, timer, expiry, disposeMedia;
const report = message => { $('status').textContent = message; };
async function api(action, data = {}) {
  const response = await fetch('/api/' + action, {
    method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
    body: JSON.stringify(data), signal: AbortSignal.timeout(10000),
  });
  if (response.status === 403) {
    closeRoom();
    throw Error('Link expired, closed or invalid.');
  }
  if (!response.ok) throw Error('Check the input, member name and link limit.');
  return response.json();
}
function action(id, run) {
  $(id).onclick = async () => {
    $(id).disabled = true;
    try { await run(); } catch (error) { report(error.message || 'Unavailable'); }
    finally { $(id).disabled = false; }
  };
}
function stopPosition() {
  if (watch === undefined) return;
  navigator.geolocation.clearWatch(watch);
  watch = latest = undefined;
  $('locate').textContent = 'Start sharing GPS';
  $('gps').textContent = 'Stopped';
  api('position', { clear: true }).catch(() => {});
}
function closeRoom() {
  clearInterval(timer);
  clearTimeout(expiry);
  stopPosition();
  $('content').hidden = true;
  $('people').textContent = $('access').value = '';
  layer?.clearLayers();
  satellite?.remove();
  disposeMedia?.();
  current = null;
  report('Room closed.');
}
window.addEventListener('pagehide', closeRoom);
document.addEventListener('visibilitychange', () => { if (document.hidden) stopPosition(); });

function fit() {
  const bounds = layer.getBounds();
  if (bounds.isValid()) map.fitBounds(bounds, { maxZoom: 16, padding: [32, 32] });
}
function draw(state) {
  const empty = !layer.getBounds().isValid();
  layer.clearLayers();
  if (state.summary) {
    const { mode, elapsed, climbs, track } = state.summary;
    $('title').textContent = historyMode(mode) + ' activity';
    $('people').textContent = Math.round(elapsed / 60000) + ' min elapsed · ' + climbs + ' climbs';
    $('warning').hidden = true;
    let line = [];
    for (const point of [...(track || []), null]) {
      if (point) line.push(point);
      else if (line.length) {
        if (line.length > 1) L.polyline(line, { color: '#95e1da' }).addTo(layer);
        L.circleMarker(line[0], { color: '#c3f294', radius: 5 }).addTo(layer);
        line = [];
      }
    }
  } else {
    $('people').textContent = state.members.map(({ name, point }) => {
      if (!point || Date.now() - point.at >= 30000) return name + ' · no fresh position';
      const label = document.createElement('span');
      label.textContent = name;
      L.circleMarker(point, { color: '#c3f294', radius: 8 }).bindTooltip(label, { permanent: true }).addTo(layer);
      return name + ' · ' + point.lat.toFixed(5) + ', ' + point.lon.toFixed(5) + ' · ' + new Date(point.at).toLocaleTimeString();
    }).join('\n') || 'No group members yet.';
  }
  if (empty) fit();
}
action('fit', fit);
action('hide', () => {
  satellite?.remove();
  satellite = null;
  $('token').value = $('image-status').textContent = '';
});
action('satellite', () => {
  const token = $('token').value.trim();
  if (!/^pk\.[\w.-]+$/.test(token)) throw Error('Enter a public Mapbox token.');
  const { lat, lng } = map.getCenter().wrap(), { x, y } = map.getSize();
  const url = 'https://api.mapbox.com/styles/v1/mapbox/satellite-v9/static/' +
    [lng, lat, map.getZoom() - 1].join(',') + '/' + x + 'x' + y + '?access_token=' + token;
  satellite?.remove();
  $('image-status').textContent = 'Loading…';
  satellite = L.imageOverlay(url, map.getBounds(), { alt: 'Mapbox satellite imagery' })
    .on('error', () => { $('image-status').textContent = 'Image unavailable. Check token and coverage.'; })
    .on('load', () => { $('image-status').textContent = 'Loaded for this viewport.'; }).addTo(map);
});
action('locate', () => {
  if (watch !== undefined) return stopPosition();
  let last = 0;
  watch = navigator.geolocation.watchPosition(position => {
    if (watch === undefined || document.hidden || position.timestamp - last < 5000) return;
    last = position.timestamp;
    latest = { lat: position.coords.latitude, lon: position.coords.longitude, at: Math.floor(last) };
    api('position', latest).then(() => { if (watch !== undefined) $('gps').textContent = 'Position shared'; })
      .catch(() => { $('gps').textContent = 'Update failed'; });
  }, () => { stopPosition(); report('Phone position unavailable.'); }, { enableHighAccuracy: true, maximumAge: 5000 });
  $('locate').textContent = 'Stop sharing';
});

$('type').onchange = () => {
  $('activity-row').hidden = $('type').value !== 'activity';
  $('name-row').hidden = $('type').value !== 'member';
  $('share').hidden = true;
};
action('create', async () => {
  const type = $('type').value;
  const input = { type, hours: Number($('hours').value), name: $('name').value };
  if (type === 'activity') {
    let source;
    try { source = JSON.parse($('session').value); } catch { throw Error('Check session JSON.'); }
    const { mode, startedAt, finishedAt, phase, attempts, trace } = source.session || source;
    input.track = $('track').checked;
    input.session = { mode, startedAt, finishedAt, phase, attempts: attempts.map(() => null) };
    if (input.track) input.session.trace = trace?.slice(0, 240).map(row => [null, null, null, row?.[3], row?.[4]]);
  }
  const { id, until } = await api('create', input);
  $('session').value = '';
  $('track').checked = false;
  $('access').value = location.origin + '/#' + id;
  $('expiry').textContent = type + ' · expires ' + new Date(until).toLocaleString();
  $('share').hidden = false;
  $('send').hidden = !navigator.share || !['viewer', 'activity', 'member'].includes(type);
  report('Link ready. Share only with your intended recipient.');
});
action('copy', async () => { await navigator.clipboard.writeText($('access').value); report('Link copied.'); });
action('send', () => navigator.share({ title: 'Crux', url: $('access').value }));
action('revoke', async () => {
  if (!confirm('End every invitation?')) return;
  await api('revoke');
  $('access').value = '';
  $('share').hidden = true;
  report('All links revoked.');
});
async function showDofek() {
  const state = await api('dofek-status');
  if (state.unavailable) return;
  $('dofek').hidden = false;
  const link = $('dofek-link');
  $('dofek-status').textContent = state.pending
    ? (state.durable === false
      ? 'The relay could not save the revocation token. Retry disconnect before restarting the relay or revoke access in Dofek’s Connected apps. Restarting loses this retry.'
      : 'Disconnect pending. Retry to finish revoking Dofek access before connecting again.')
    : state.connected ? 'Connected. Paste the upload link into Settings → Dofek in Zepp.'
    : state.authorizing ? 'Waiting for Dofek consent. Finish sign-in or cancel it before trying again.'
    : 'Disconnected';
  $('dofek-connect').hidden = state.connected || state.pending || state.authorizing;
  $('dofek-paired').hidden = !state.connected && !state.pending && !state.authorizing;
  link.closest('label').hidden = !state.connected;
  $('dofek-copy').hidden = !state.connected;
  $('dofek-disconnect').textContent = state.pending ? 'Retry disconnect' : state.authorizing ? 'Cancel sign-in' : 'Disconnect Dofek';
  link.value = state.link || '';
}
action('dofek-connect', async () => {
  const tab = window.open('about:blank', '_blank');
  if (!tab) throw Error('Allow a new tab to connect to Dofek.');
  tab.opener = null;
  try { tab.location.replace((await api('dofek-connect')).url); }
  catch (error) { tab.close(); throw error; }
});
action('dofek-copy', async () => {
  await navigator.clipboard.writeText($('dofek-link').value);
  report('Private upload link copied.');
});
action('dofek-disconnect', async () => {
  try { await api('dofek-disconnect'); }
  catch { report('Check Connected apps in Dofek and retry disconnecting if necessary.'); }
  await showDofek();
});
window.addEventListener('focus', () => {
  if (current?.role === 'owner') showDofek().catch(() => report('Check the Dofek connection.'));
});
async function openRoom() {
  current = await api('state');
  const { role, until, members, summary } = current;
  if (until) expiry = setTimeout(closeRoom, Math.max(0, until - Date.now()));
  $('role').textContent = role;
  $('content').hidden = false;
  $('owner').hidden = role !== 'owner';
  if (role === 'owner') showDofek().catch(() => report('Check the Dofek connection.'));
  $('member').hidden = role !== 'member';
  if (role === 'member' || role === 'owner') {
    $('media').hidden = false;
    disposeMedia = mountMedia($('capture'));
  }
  if (members || summary) {
    $('group').hidden = false;
    map = L.map('map', { minZoom: 1, maxZoom: 20, attributionControl: false }).setView([0, 0], 1);
    layer = L.featureGroup().addTo(map);
    draw(current);
  }
  report(['strava', 'webhook', 'archive'].includes(role) ? 'Use this private link in the Crux Watch tab.' :
    until ? 'Expires ' + new Date(until).toLocaleString() : 'Keep your owner link private.');
  if (members || until) timer = setInterval(async () => {
    try {
      const snapshot = await api(members ? 'state' : 'check');
      if (current && members) draw(snapshot);
    } catch {
      layer?.clearLayers();
      $('people').textContent = 'Disconnected · positions unavailable';
    }
  }, 5000);
}
openRoom().catch(error => report(error.message));
