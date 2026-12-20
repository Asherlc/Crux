import { saveProgram } from '../common/programs.js';
import { validateProgram } from '../common/program.js';

const key = 'crux.connection.';
const roles = ['member', 'feed', 'strava', 'webhook', 'archive'];
const labels = ['Group position', 'Coach program', 'Strava', 'FIT partner', 'FIT archive'];
const link = /^https:\/\/([a-z0-9.-]+(?::\d{1,5})?)\/#([a-zA-Z0-9_-]{43})$/i;
let draft = null;

export function connectionsView(storage) {
  const text = value => Text({ style: { color: '#b7cbd3', fontSize: '14px' } }, [value]);
  const button = (label, onClick) => Button({ label, color: 'primary', onClick });
  const children = [text('Field room · optional HTTPS links')];
  for (const [index, role] of roles.entries()) {
    const slot = key + role;
    const original = storage.getItem(slot);
    let saved = original;
    let host;
    if (saved) {
      try {
        const config = JSON.parse(saved);
        if (link.test(config.url)) host = config.url.split('/')[2];
      } catch {}
      if (!host) saved = null;
    }
    const status = message => storage.setItem(slot + '.status', message);
    const message = storage.getItem(slot + '.status');
    if (message) children.push(text(message));
    if (saved) {
      children.push(text(labels[index] + ' · ' + host));
      if (role === 'feed') {
        children.push(button('Refresh coach program', () => {
          if (storage.getItem(slot) === saved) storage.setItem(key + 'request', JSON.stringify({ role, at: Date.now() }));
        }));
        const raw = storage.getItem(key + 'preview');
        if (raw) {
          let program, comment;
          try {
            const preview = JSON.parse(raw);
            program = validateProgram(preview.program);
            comment = String(preview.comment);
          } catch { storage.removeItem(key + 'preview'); }
          if (program) children.push(text(program.name + ' · ' + program.weeks.length + ' weeks · ' + comment),
            button('Save as new program', () => {
              if (storage.getItem(slot) !== saved || storage.getItem(key + 'preview') !== raw) return;
              try { saveProgram(storage, program); status('Saved in Workout → Programs.'); }
              catch (error) { status(error.message); }
            }));
        }
      }
      children.push(button('Disconnect ' + labels[index], () => {
        if (storage.getItem(slot) !== saved) return;
        storage.removeItem(slot);
        if (role === 'feed') storage.removeItem(key + 'preview');
        storage.removeItem(slot + '.status');
      }));
    } else {
      children.push(TextInput({ label: labels[index] + ' · private link', value: '', onChange: value => {
        draft = { storage, role, url: String(value).trim() };
      } }));
      children.push(text(role === 'member' ? 'Sends GPS to all room viewers during your next Live map session.'
        : role === 'feed' ? 'Fetches a program and note for review. Your schedule stays unchanged.'
          : role === 'archive' ? 'Automatically keeps FIT files including GPS and heart rate in the host’s private archive, even after expiry.'
          : 'Automatically sends new recordings including GPS and heart rate to this host for FIT upload. Use only a host you trust.'),
        button('Enable ' + labels[index], () => {
          if (storage.getItem(slot) !== original) return;
          if (draft?.storage !== storage || draft.role !== role || !link.test(draft.url)) return status('Paste an HTTPS Field room link.');
          storage.setItem(slot, JSON.stringify({ url: draft.url, since: Date.now() }));
          draft = null;
          status('Checking link…');
          storage.setItem(key + 'request', JSON.stringify({ role, at: Date.now() }));
        }));
    }
  }
  return View({ style: { marginTop: '18px' } }, children);
}

async function post(send, url, action, data) {
  const [, host, token] = link.exec(url);
  const response = await send({ url: 'https://' + host + '/api/' + action, method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  if ((response.status ?? response.statusCode) !== 200) throw Error();
  return typeof response.body === 'string' ? JSON.parse(response.body) : response.body;
}

// Restrict uploads to FIT inputs. Never forward route names, pins, personal notes or audio.
export function fitInput(s) {
  const { startedAt, finishedAt, mode, phase, discipline, mountain, pausedMs, pauses, hrCount, hrSum,
    hrMax, hrCoverageMs, hrZones, calorieDelta, trace, phaseStats, travelLaps, recovery } = s;
  const attempts = s.attempts.map(({ startedAt, finishedAt, ascentM, hrCount, hrSum, hrMax, system, grade, falls, send }) =>
    ({ startedAt, finishedAt, ascentM, hrCount, hrSum, hrMax, system, grade, falls, send }));
  return { startedAt, finishedAt, mode, phase, discipline, mountain, pausedMs, pauses, hrCount, hrSum,
    hrMax, hrCoverageMs, hrZones, calorieDelta, trace, phaseStats, travelLaps, recovery, attempts,
    plan: mode === 'Hangboard' && s.plan ? { exercises: s.plan.exercises, rounds: s.plan.rounds, sets: s.plan.sets } : undefined };
}

export async function forward(service, event, session, send, now = Date.now()) {
  const storage = service.settings;
  for (const role of event === 'save' ? ['strava', 'webhook', 'archive'] : [event]) {
    const slot = key + role;
    let raw;
    try {
      raw = storage.getItem(slot);
      if (!raw) continue;
      const config = JSON.parse(raw);
      if (!link.test(config.url) || !Number.isFinite(config.since)) continue;
      const current = () => storage.getItem(slot) === raw;
      if (role !== 'feed' && !config.until) {
        if (event !== role || session) continue;
        const result = await post(send, config.url, 'check', {});
        if (!current()) continue;
        if (result.role !== role || !Number.isFinite(result.until) || result.until <= now) throw Error();
        storage.setItem(slot, JSON.stringify({ ...config, until: result.until }));
        storage.setItem(slot + '.status', 'Connected · ' + role);
        continue;
      }
      if (config.until && config.until <= now) {
        storage.removeItem(slot);
        storage.setItem(slot + '.status', 'Link expired');
        continue;
      }
      if (role === 'member') {
        const frame = service.liveSnapshot?.frame;
        if (!frame?.map?.fix || frame.at - frame.map.fixAt > 5000 || Math.abs(now - frame.map.fixAt) > 15000) continue;
        if (config.start !== undefined && config.start !== frame.startedAt) {
          storage.removeItem(slot);
          storage.setItem(slot + '.status', 'Group session ended');
          continue;
        }
        if (config.start === undefined) {
          config.start = frame.startedAt;
          raw = JSON.stringify(config);
          storage.setItem(slot, raw);
        }
        if (service.lastShared && frame.map.fixAt - service.lastShared < 5000) continue;
        service.lastShared = frame.map.fixAt;
        const { lat, lon } = frame.map.fix;
        await post(send, config.url, 'position', { lat, lon, at: frame.map.fixAt });
        if (current() && storage.getItem(slot + '.status') !== 'Sent a live position') storage.setItem(slot + '.status', 'Sent a live position');
      } else if (role === 'feed') {
        const result = await post(send, config.url, 'state', {});
        if (result.role !== 'feed' || typeof result.plan?.comment !== 'string' || result.plan.comment.length > 500) throw Error();
        const program = validateProgram(result.plan.program);
        if (current()) {
          storage.setItem(key + 'preview', JSON.stringify({ program, comment: result.plan.comment }));
          storage.setItem(slot + '.status', 'Coach preview available');
        }
      } else if (session.phase === 'finished' && !session.imported && session.startedAt >= config.since) {
        const result = await post(send, config.url, 'upload', { session: fitInput(session), partner: role });
        if (!['uploaded', 'processing', 'archived'].includes(result.status)) throw Error();
        if (current()) storage.setItem(slot + '.status', role + ' · ' + result.status);
      }
    } catch {
      try {
        if (raw && storage.getItem(slot) === raw) storage.setItem(slot + '.status', 'Check link or host · ' + role + ' failed');
      } catch { /* A connection must never affect watch acknowledgements. */ }
    }
  }
}
