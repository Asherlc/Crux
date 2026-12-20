import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { validateProgram } from '../common/program.js';
import { validFix } from '../common/outdoor.js';
import { validatePlan } from '../common/workouts.js';
import { encodeSession } from '../common/fit.js';

const key = () => randomBytes(32).toString('base64url');
const hour = 3600000;
function requireInput(valid, status = 400) {
  if (!valid) throw Object.assign(Error('Request rejected'), { status });
}

// One private workspace per process. The owner never sends an administrator key to Zepp.
export function relay({ assets, upload, now = Date.now, owner = key() }) {
  const grants = new Map(), sent = new Map();
  let plan = null, busy = false;
  function expire() {
    for (const [id, item] of grants) {
      if (item.until <= now()) grants.delete(id);
      else if (item.point && now() - item.point.at >= 30000) delete item.point;
    }
  }
  const timer = setInterval(expire, 5000).unref();

  async function dispatch(token, action, data) {
    expire();
    const admin = token === owner;
    const grant = grants.get(token);
    requireInput(admin || grant, 403);
    const role = admin ? 'owner' : grant.role;
    if (action === 'check') return { role, until: grant?.until };
    if (admin && action === 'create') {
      const { type, hours, name } = data;
      requireInput(['viewer', 'member', 'activity', 'coach', 'feed', 'strava', 'webhook', 'archive'].includes(type));
      requireInput([1, 4, 12, 24].includes(hours) && grants.size < 32);
      const item = { role: type, until: now() + hours * hour };
      if (type === 'member') {
        requireInput(typeof name === 'string' && /^[^\x00-\x1f]{1,24}$/.test(name.trim()));
        item.name = name.trim();
        requireInput(!Array.from(grants.values()).some(other => other.name === item.name), 409);
      }
      if (type === 'activity') {
        const s = data.session;
        requireInput(s?.phase === 'finished' && ['Outdoor', 'Indoor', 'Boulder', 'Hangboard'].includes(s.mode)
          && Number.isSafeInteger(s.startedAt) && Number.isSafeInteger(s.finishedAt) && s.finishedAt > s.startedAt
          && Array.isArray(s.attempts));
        item.summary = { mode: s.mode, elapsed: s.finishedAt - s.startedAt, climbs: s.attempts.length };
        // Share only a bounded trace on explicit request. Keep gaps.
        if (data.track === true && Array.isArray(s.trace)) {
          item.summary.track = s.trace.slice(0, 240).map(row => {
            const point = { lat: row?.[3], lon: row?.[4] };
            return validFix(point) ? point : null;
          });
        }
      }
      const id = key();
      grants.set(id, item);
      return { id, until: item.until };
    }
    if (admin && action === 'revoke') {
      grants.clear();
      plan = null;
      return { closed: true };
    }
    if (['owner', 'coach'].includes(role) && action === 'plan') {
      requireInput(typeof data.comment === 'string' && data.comment.length <= 500);
      plan = { program: validateProgram(data.program), comment: data.comment };
      return plan;
    }
    if (role === 'member' && action === 'position') {
      if (data.clear === true) delete grant.point;
      else {
        const { lat, lon, at } = data;
        requireInput(validFix({ lat, lon }) && Number.isSafeInteger(at) && at <= now() + 5000
          && now() - at < 20000 && (!grant.point || grant.point.at < at));
        grant.point = { lat, lon, at };
      }
      return { accepted: true };
    }
    if (['strava', 'webhook', 'archive'].includes(role) && action === 'upload') {
      const session = data.session;
      requireInput(data.partner === role && Number.isSafeInteger(session?.startedAt) && !session.imported && Array.isArray(session.attempts)
        && session.attempts.length <= 1000 && (!session.trace || session.trace.length <= 240));
      const id = role + ':' + session.startedAt;
      if (sent.has(id)) return { status: sent.get(id) };
      requireInput(!busy, 409);
      if (session.mode === 'Hangboard') session.plan = validatePlan(session.plan);
      const bytes = encodeSession(session);
      busy = true;
      try {
        const status = await upload(bytes, session.startedAt, role);
        sent.set(id, status);
        if (sent.size > 500) sent.delete(sent.keys().next().value);
        return { status };
      } catch { requireInput(false, 502); }
      finally { busy = false; }
    }
    requireInput(action === 'state', 403);
    const result = { role, until: grant?.until };
    if (role === 'activity') result.summary = grant.summary;
    if (['owner', 'coach', 'feed'].includes(role)) result.plan = plan;
    if (['owner', 'member', 'viewer'].includes(role)) {
      result.members = Array.from(grants.values()).filter(item => item.role === 'member')
        .map(item => ({ name: item.name, point: item.point || null }));
      if (grant) result.name = grant.name;
    }
    return result;
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; img-src blob: data: https://api.mapbox.com; media-src blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    try {
      if (req.method === 'GET' && Object.hasOwn(assets, req.url)) {
        const [mime, body] = assets[req.url];
        res.writeHead(200, { 'Content-Type': mime });
        return res.end(body);
      }
      requireInput(req.method === 'POST' && req.url.startsWith('/api/') && req.headers['content-type'] === 'application/json');
      const token = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
      requireInput(token && (token === owner || grants.has(token)), 403);
      const chunks = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        requireInput(length <= 524288, 413);
        chunks.push(chunk);
      }
      const result = await dispatch(token, req.url.slice(5), JSON.parse(Buffer.concat(chunks)));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    } catch (error) {
      res.writeHead([403, 409, 413, 502].includes(error.status) ? error.status : 400);
      res.end('Request unavailable');
    }
  });
  server.once('close', () => clearInterval(timer));
  return { server, owner };
}
