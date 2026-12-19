import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as companion from '../common/companion.js';
import * as pitchGrades from '../common/pitch-grades.js';
import { maxRoutePitches } from '../common/outdoor.js';
import { createSession, startAttempt, finishAttempt, finishSession } from '../common/session.js';

function storage() {
  const values = new Map(), reads = [];
  return { reads, getItem(key) { reads.push(key); return values.get(key); },
    setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}

function activity(count = 3, guide = false, previous = 0) {
  const session = createSession('Outdoor', 1000, { discipline: 'rock', system: 'YDS' });
  if (previous) {
    startAttempt(session, 2000, { discipline: 'rock', system: 'YDS', grade: '5.8', pitchCount: previous });
    finishAttempt(session, 3000);
  }
  const attempt = startAttempt(session, 4000, { discipline: 'rock', system: 'YDS', grade: '5.10a', pitchCount: count, style: 'Redpoint', nextPitch: !!previous });
  if (guide) attempt.guidePitches = Array.from({ length: count }, (_, i) => ({ discipline: 'rock', system: 'YDS', grade: i % 2 ? '5.10a' : '5.8' }));
  finishAttempt(session, 9000);
  finishSession(session, 10000);
  return session;
}

function editor(store, session, index = 0, overrides = {}) {
  companion.saveClimb(store, session);
  const key = companion.attemptKey(session, index);
  store.setItem('crux.view', JSON.stringify({ selected: session.startedAt, editAttemptKey: key }));
  const node = type => (props, children = []) => ({ type, props, children });
  const deps = { ...companion, ...pitchGrades, maxRoutePitches, ...overrides,
    View: node('View'), Text: node('Text'), TextInput: node('TextInput'), Button: node('Button') };
  const source = readFileSync(new URL('../setting/pitch-grades.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  const view = new Function(...Object.keys(deps), source + '\nreturn pitchGradesView;')(...Object.values(deps));
  let refreshes = 0;
  const refresh = () => refreshes++;
  const entry = () => companion.readHistory(store).find(value => value.session.startedAt === session.startedAt);
  const flatten = root => {
    const nodes = [];
    const walk = item => { if (item && typeof item === 'object') { nodes.push(item); item.children.forEach(walk); } };
    walk(root); return nodes;
  };
  const render = () => flatten(view(store, entry(), index, refresh));
  const button = label => {
    const found = render().find(node => node.type === 'Button' && node.props.label === label);
    assert.ok(found, `Missing ${label}`); return found.props.onClick;
  };
  const field = () => {
    const found = render().find(node => node.type === 'TextInput');
    assert.ok(found, 'Missing pitch grades field'); return found.props;
  };
  return { render, button, field, entry, key, view, refresh, get refreshes() { return refreshes; },
    click: label => button(label)(), type: value => field().onChange(value),
    texts: () => render().filter(node => node.type === 'Text').flatMap(node => node.children) };
}

test('manual groups start blank, recorded lists prefill and cancel never writes', () => {
  for (const guide of [false, true]) {
    const store = storage(), ui = editor(store, activity(3, guide));
    const raw = store.getItem(companion.historyKey);
    ui.click('Edit pitch grades');
    assert.equal(ui.field().value, guide ? '5.8\n5.10a\n5.8' : '');
    ui.type('5.9+\n5.8\n5.11a'); ui.click('Cancel pitch grades');
    assert.equal(store.getItem(companion.historyKey), raw);
    ui.click('Edit pitch grades');
    assert.equal(ui.field().value, guide ? '5.8\n5.10a\n5.8' : '');
  }
});

test('typing preserves focus and drafts without refresh, history reads or writes', () => {
  const store = storage(), ui = editor(store, activity());
  ui.click('Edit pitch grades');
  const field = ui.field(), refreshes = ui.refreshes, raw = store.getItem(companion.historyKey);
  store.reads.length = 0;
  field.onChange('5'); field.onChange('5.9+\n5.8\n5.11a');
  assert.equal(ui.refreshes, refreshes);
  assert.deepEqual(store.reads, ['crux.view', 'crux.view']);
  assert.equal(store.getItem(companion.historyKey), raw);
  assert.equal(ui.field().value, '5.9+\n5.8\n5.11a');
});

test('review shows actual cumulative pitches and hardest, save is explicit and preserves raw original', () => {
  const store = storage(), session = activity(3, false, 4), ui = editor(store, session, 1);
  const original = JSON.parse(store.getItem(companion.historyKey))[0].session;
  ui.click('Edit pitch grades'); ui.type('5.9+\n5.8\n5.11a');
  ui.click('Review pitch grades');
  assert.ok(ui.texts().includes('P5 · YDS 5.9+'));
  assert.ok(ui.texts().includes('P7 · YDS 5.11a'));
  assert.ok(ui.texts().includes('Hardest grade · YDS 5.11a'));
  assert.equal(ui.entry().session.attempts[1].grade, '5.10a');
  ui.click('Confirm pitch grades');
  const effective = ui.entry();
  assert.equal(effective.session.attempts[1].grade, '5.11a');
  assert.deepEqual(pitchGrades.pitchLabels(effective.session.attempts[1]), ['5.9+', '5.8', '5.11a']);
  assert.equal(effective.session.attempts[1].duration, session.attempts[1].duration);
  assert.equal(effective.session.attempts[1].style, 'Redpoint');
  assert.deepEqual(JSON.parse(store.getItem(companion.historyKey))[0].session, original);
  assert.ok(!ui.texts().some(value => value.includes('Pitch group changed')));
  assert.ok(ui.render().some(node => node.props.label === 'Edit pitch grades'));
});

test('clear requires confirmation and restores earlier grade and count edits only', () => {
  const store = storage(), ui = editor(store, activity(3, true));
  companion.editAttempt(store, 1000, ui.key, { grade: '5.11b', pitchCount: 2, beta: 'Heel hook' });
  ui.click('Edit pitch grades');
  assert.equal(ui.field().value, '');
  ui.type('5.9+\n5.12a'); ui.click('Review pitch grades'); ui.click('Confirm pitch grades');
  assert.equal(ui.entry().session.attempts[0].grade, '5.12a');
  ui.click('Edit pitch grades'); ui.click('Clear pitch grades');
  assert.equal(ui.entry().session.attempts[0].grade, '5.12a');
  ui.click('Confirm clear pitch grades');
  const attempt = ui.entry().session.attempts[0];
  assert.equal(attempt.grade, '5.11b'); assert.equal(attempt.pitchCount, 2);
  assert.equal(attempt.beta, 'Heel hook');
  assert.equal(ui.entry().edits[ui.key].pitchGrades, undefined);
  assert.ok(!ui.texts().some(value => value.includes('Pitch group changed')));
});

test('invalid exact labels and line counts show recoverable errors without changing history', () => {
  const store = storage(), ui = editor(store, activity());
  const raw = store.getItem(companion.historyKey);
  ui.click('Edit pitch grades');
  for (const value of ['', '5.8\n5.9', '5.8\n 5.9\n5.10a', '5.8\nV1\n5.10a', '5.8\n5.9\n5.10a\n']) {
    ui.type(value); ui.click('Review pitch grades');
    assert.ok(ui.texts().includes('Enter 3 exact YDS grades, one per line.'));
    assert.ok(!ui.render().some(node => node.props.label === 'Confirm pitch grades'));
    assert.equal(ui.field().value, value);
  }
  assert.equal(store.getItem(companion.historyKey), raw);
  ui.type('5.8\n5.9\n5.10a'); ui.click('Review pitch grades');
  assert.ok(ui.render().some(node => node.props.label === 'Confirm pitch grades'));
});

test('editing the reviewed draft immediately invalidates the old confirm in the same native tree', () => {
  const store = storage(), ui = editor(store, activity());
  const raw = store.getItem(companion.historyKey);
  ui.click('Edit pitch grades'); ui.type('5.8\n5.9\n5.10a'); ui.click('Review pitch grades');
  const nodes = ui.render(), confirm = nodes.find(node => node.props.label === 'Confirm pitch grades').props.onClick;
  nodes.find(node => node.type === 'TextInput').props.onChange('5.11a\n5.9\n5.10a');
  confirm(); assert.equal(store.getItem(companion.historyKey), raw);
  assert.ok(ui.render().some(node => node.props.label === 'Review pitch grades'));
});

test('stale callbacks after re-render, tab switch, attempt switch and reset are inert', () => {
  for (const leave of ['render', 'tab', 'attempt', 'reset']) {
    const store = storage(), ui = editor(store, activity());
    ui.click('Edit pitch grades'); ui.type('5.8\n5.9\n5.10a'); ui.click('Review pitch grades');
    const confirm = ui.button('Confirm pitch grades'), raw = store.getItem(companion.historyKey);
    if (leave === 'render') ui.render();
    if (leave === 'tab') store.setItem('crux.view', JSON.stringify({ tab: 'Live', selected: 1000, editAttemptKey: ui.key }));
    if (leave === 'attempt') store.setItem('crux.view', JSON.stringify({ selected: 1000, editAttemptKey: 'other' }));
    if (leave === 'reset') assert.equal(ui.view(store, null), null);
    confirm(); assert.equal(store.getItem(companion.historyKey), raw);
  }
});

test('fresh effective source is checked before save when group count, grade, route, bounds or labels change', () => {
  const changes = [s => { s.attempts[0].pitchCount = 4; }, s => { s.attempts[0].grade = '5.11c'; },
    s => { s.attempts[0].routeIndex = 2; }, s => { s.attempts[0].startedAt++; },
    s => { s.attempts[0].guidePitches[0].grade = '5.9+'; }, s => { s.finishedAt++; }];
  for (const change of changes) {
    const store = storage(), session = activity(3, true), ui = editor(store, session);
    ui.click('Edit pitch grades'); ui.type('5.8\n5.9\n5.10a'); ui.click('Review pitch grades');
    const confirm = ui.button('Confirm pitch grades');
    change(session); companion.saveClimb(store, session);
    const raw = store.getItem(companion.historyKey);
    confirm(); assert.equal(store.getItem(companion.historyKey), raw);
    if (companion.attemptKey(session, 0) === ui.key) {
      assert.ok(ui.texts().some(value => value.includes('Pitch group changed')));
    } else assert.ok(!ui.render().some(node => node.props.label === 'Confirm pitch grades'));
  }
});

test('confirmed clear rejects a changed override and a changed cumulative range', () => {
  for (const change of ['override', 'range']) {
    const store = storage(), session = activity(3, false, 2), ui = editor(store, session, 1);
    companion.editAttempt(store, 1000, ui.key, { pitchGrades: ['5.8', '5.9', '5.10a'] });
    ui.click('Edit pitch grades'); ui.click('Clear pitch grades');
    const confirm = ui.button('Confirm clear pitch grades');
    if (change === 'override') companion.editAttempt(store, 1000, ui.key, { pitchGrades: ['5.9+', '5.8', '5.11a'] });
    else companion.editAttempt(store, 1000, companion.attemptKey(session, 0), { pitchCount: 3 });
    const raw = store.getItem(companion.historyKey);
    confirm(); assert.equal(store.getItem(companion.historyKey), raw);
    assert.ok(ui.texts().some(value => value.includes('Pitch group changed')));
  }
});

test('throwing and silent failed history writes report errors and allow retry', () => {
  for (const silent of [false, true]) {
    const store = storage(), ui = editor(store, activity());
    ui.click('Edit pitch grades'); ui.type('5.8\n5.9\n5.10a'); ui.click('Review pitch grades');
    const raw = store.getItem(companion.historyKey), write = store.setItem;
    store.setItem = () => { if (!silent) throw Error('Storage full'); };
    ui.click('Confirm pitch grades');
    assert.equal(store.getItem(companion.historyKey), raw);
    assert.ok(ui.texts().some(value => /Storage full|not saved|could not|verify/i.test(value)), ui.texts().join('\n'));
    store.setItem = write;
    ui.click('Review pitch grades'); ui.click('Confirm pitch grades');
    assert.equal(ui.entry().session.attempts[0].grade, '5.10a');
    assert.deepEqual(ui.entry().edits[ui.key].pitchGrades, ['5.8', '5.9', '5.10a']);
  }
});

test('maximum groups page eight numbered pitches at a time without mutating the draft', () => {
  const store = storage(), ui = editor(store, activity(maxRoutePitches));
  ui.click('Edit pitch grades');
  ui.type(Array(maxRoutePitches).fill('5.9+').join('\n')); ui.click('Review pitch grades');
  for (let page = 0; page < maxRoutePitches / 8; page++) {
    const values = ui.texts();
    assert.equal(values.filter(value => /^P\d+ ·/.test(value)).length, 8);
    assert.ok(values.includes(`P${page * 8 + 1} · YDS 5.9+`));
    assert.ok(ui.render().length < 30);
    if (page < maxRoutePitches / 8 - 1) ui.click('Later pitches');
  }
  ui.click('Earlier pitches');
  assert.ok(ui.texts().includes('P49 · YDS 5.9+'));
  ui.click('Confirm pitch grades');
  assert.equal(pitchGrades.pitchLabels(ui.entry().session.attempts[0]).length, maxRoutePitches);
});

test('single pitches, invalid groups and other modes do not expose the editor', () => {
  const store = storage(), ui = editor(store, activity());
  for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    const entry = ui.entry(); entry.session.mode = mode;
    assert.equal(ui.view(store, entry, 0), null);
  }
  for (const count of [1, 0, 65, 2.5]) {
    const entry = ui.entry(); entry.session.attempts[0].pitchCount = count;
    assert.equal(ui.view(store, entry, 0), null);
  }
  assert.equal(ui.view(store, null), null);
});
