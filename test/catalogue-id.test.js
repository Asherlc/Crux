import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogueIdentity } from '../common/catalogue-id.js';
import { postTick } from '../.tools/phone-catalogue.js';
import { routeRows, start, selectRoute, startAttempt, finishAttempt, review } from '../Apple/core.js';

const openbeta = '6cc9b5d5-02d5-555a-948b-e2fffc9bd82c';
const userId = 'f93f615d-286d-4763-abe0-bde3ec6f9aaf';
const mountainProject = '105736399';

test('preserves provider-declared cross references without guessing from a name or URL', () => {
  assert.deepEqual(catalogueIdentity({ providerId: 'openbeta', externalId: openbeta,
    references: [{ providerId: 'mountain-project', externalId: mountainProject }] }), { openbeta, mountainProject });
  assert.equal(catalogueIdentity({ name: 'Corner', url: 'https://openbeta.io/climb/' + openbeta }), undefined);
  assert.equal(catalogueIdentity({ openbeta: 'wrong', mountainProject: '../5' }), undefined);
});

test('same-name problems retain the chosen ID through recording and review', () => {
  const route = { name: 'Edge', point: { lat: 37, lon: -120 }, pitches: [{ discipline: 'boulder', system: 'V', grade: 'V3' }] };
  const routes = [{ ...route, catalogue: { openbeta } }, { ...route, catalogue: { mountainProject } }];
  const rows = JSON.parse(routeRows(JSON.stringify([{ routes }]), '', '', 'Boulder'));
  assert.equal(rows.length, 2);
  let record = selectRoute(start('Boulder', 1000, false, false), rows[0].json);
  record = finishAttempt(startAttempt(record, 2000, 'V3'), 3000, 'Flash');
  const saved = JSON.parse(record);
  assert.deepEqual(saved.attempts[0].catalogue, { openbeta });
  saved.attempts[0].unreviewed = true;
  const changed = JSON.parse(review(JSON.stringify(saved), 0, 'Attempt', '', rows[1].json));
  assert.deepEqual(changed.attempts[0].catalogue, { mountainProject });
  const cleared = JSON.parse(review(JSON.stringify(saved), 0, 'Attempt', '', JSON.stringify(route)));
  assert.equal(cleared.attempts[0].catalogue, undefined);
});

test('phone posts only the reviewed fields and requires an OpenBeta receipt', async () => {
  const tick = { name: 'Corner', climbId: openbeta, discipline: 'top-rope', outcome: 'Redpoint',
    date: '2026-12-20', grade: '5.9', gps: 'private', sessionNotes: 'private' };
  const submit = body => new Promise(resolve => postTick(userId, tick, (url, raw, reply) => {
    assert.equal(url, 'https://api.openbeta.io');
    assert.deepEqual(JSON.parse(raw).variables.input, { name: tick.name, climbId: openbeta, userId,
      style: 'TR', attemptType: 'Send', grade: '5.9', source: 'OB', dateClimbed: '2026-12-20T12:00:00.000Z' });
    reply(JSON.stringify(body));
  }, resolve));
  const data = { addTick: { _id: 'receipt' } };
  assert.equal(await submit({ data }), 'receipt');
  assert.equal(await submit({ data, errors: [{ message: 'not confirmed' }] }), '');
});
