import { localDate } from '../common/workouts.js';

// Public native client registration supplied by OpenBeta for the Zepp build.
export const openBetaClient = { domain: '', clientId: '' };
export const tokenKey = 'crux.openbeta.token';
export const autoKey = 'crux.openbeta.since';
export const postKey = 'crux.openbeta.request';

export function tickFor(session, attempt) {
  const climbId = attempt?.catalogue?.openbeta;
  if (session.phase !== 'finished' || session.imported || attempt?.unreviewed || !climbId ||
      !Number.isSafeInteger(attempt.startedAt) || !attempt.routeName) return;
  const group = session.attempts.filter(row => row.routeIndex === attempt.routeIndex);
  return {
    key: 'crux.openbeta.tick.' + [session.startedAt, group[0].startedAt, climbId].join('.'),
    single: group.length === 1 && (attempt.pitchCount || 1) === 1,
    input: { climbId, name: attempt.routeName, grade: attempt.grade || undefined, date: localDate(attempt.startedAt),
      discipline: attempt.discipline, outcome: attempt.style }
  };
}

export function tickControls(storage, session, attempt, text) {
  const tick = tickFor(session, attempt);
  if (!tick || !openBetaClient.clientId || !openBetaClient.domain) return [];
  const status = storage.getItem(tick.key);
  if (status === 'posted') return [text('Posted to OpenBeta')];
  const token = storage.getItem(tokenKey);
  const button = (label, onClick) => Button({ label, onClick });

  if (!token) return [Auth({
    title: 'OpenBeta', label: 'Connect OpenBeta', description: 'Store an access token on this phone to post reviewed ticks.',
    authorizeUrl: 'https://' + openBetaClient.domain + '/authorize?audience=https%3A%2F%2Fapi.openbeta.io',
    requestTokenUrl: 'https://' + openBetaClient.domain + '/oauth/token',
    clientId: openBetaClient.clientId, scope: 'openid profile', pkce: true,
    onAccessToken: result => {
      const value = result?.access_token || result?.accessToken || result;
      if (typeof value === 'string' && value) {
        storage.removeItem(autoKey);
        storage.setItem(tokenKey, value);
      }
    }
  })];
  return [
    ...(status ? [text('Unconfirmed. Check your OpenBeta logbook before retrying.')] : []),
    button(status ? 'Tick missing · retry' : 'Post tick to OpenBeta', () => {
      if (storage.getItem(tick.key) === status && storage.getItem(tokenKey) === token) {
        storage.setItem(postKey, JSON.stringify({ session: session.startedAt, attempt: attempt.startedAt,
          input: tick.input, retry: Boolean(status), nonce: Date.now() }));
      }
    })
  ];
}

export function tickSettings(storage, button, text) {
  const token = storage.getItem(tokenKey);
  if (!token) return [];
  const automatic = storage.getItem(autoKey);
  return [
    text('Auto-post shares the route, grade, date, discipline and result of future confirmed single climbs.'),
    button(automatic ? 'Turn off auto-post' : 'Enable auto-post', () => {
      if (storage.getItem(tokenKey) !== token) return;
      if (automatic) storage.removeItem(autoKey);
      else storage.setItem(autoKey, String(Date.now()));
    }),
    button('Disconnect OpenBeta', () => {
      if (storage.getItem(tokenKey) !== token) return;
      storage.removeItem(autoKey); storage.removeItem(postKey); storage.removeItem(tokenKey);
    })
  ];
}
