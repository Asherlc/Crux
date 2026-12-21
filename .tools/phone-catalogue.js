export { downloadAreas, findProblems } from './area-download.js';
import { ClimbingTicks, MountainProjectTicks } from '@dofek/climbing-catalogue/ticks';
import { OpenBetaTicks } from '@dofek/climbing-catalogue/openbeta';

const links = new ClimbingTicks([new MountainProjectTicks(), new OpenBetaTicks()]);
export function routeUrl(provider, id) {
  return links.routeUrl(provider, id);
}

export function submitTick(userId, tick, request) {
  return new ClimbingTicks([new OpenBetaTicks({ userId, request })]).post('openbeta', tick);
}

// Authentication stays in the native transport. The library never receives a token.
export function postTick(userId, tick, send, finish) {
  const request = (url, options) => new Promise((resolve, reject) => {
    send(url, options.body, body => {
      if (!body) reject(new Error('No receipt'));
      else resolve({ ok: true, json: async () => JSON.parse(body) });
    });
  });
  submitTick(userId, tick, request).then(id => finish(id), () => finish(''));
}
