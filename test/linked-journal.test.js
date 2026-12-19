import test from 'node:test';
import assert from 'node:assert/strict';
import { logbookView } from '../setting/logbook.js';
import { journalView } from '../setting/journal.js';
import { anchorsFor } from '../.tools/journal-data.js';
import { createSession } from '../common/session.js';
import { saveClimb, readHistory, editAttempt, attemptKey, historyKey } from '../common/companion.js';
import { pitchResult, pitchLabels } from '../common/pitch-grades.js';

const start = Date.UTC(2026, 11, 18, 12);
function attempt(labels, changes = {}) {
  const value = { routeIndex: 1, discipline: 'rock', system: 'YDS', pitchCount: labels.length,
    startedAt: start + 1000, finishedAt: start + 30000, style: 'Attempt', falls: 1, ...changes };
  return { ...value, ...pitchResult(value, labels) };
}
function entry(attempts, changes = {}) {
  return { title: 'Linked ridge', notes: '', routes: {}, session: {
    ...createSession('Outdoor', start), phase: 'finished', startedAt: start, finishedAt: start + 120000,
    pausedMs: 0, pausedAt: null, current: null, attempts, ...changes,
  } };
}
function storage(view) {
  const data = new Map([['crux.view', JSON.stringify(view)]]);
  return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}
function flatten(tree) {
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...(tree.children || []).flatMap(flatten)];
}
const texts = tree => flatten(tree).filter(node => node.type === 'Text').map(node => node.children.join(''));
function native(run) {
  const keys = ['View', 'Text', 'Button', 'TextInput'];
  const previous = keys.map(key => globalThis[key]);
  keys.forEach(type => { globalThis[type] = (props, children = []) => ({ type, props, children }); });
  try { run(); }
  finally { keys.forEach((key, i) => { if (previous[i] === undefined) delete globalThis[key]; else globalThis[key] = previous[i]; }); }
}
function openJournal(store, value) {
  journalView(store, null);
  let tree = journalView(store, value);
  flatten(tree).find(node => node.props.label === 'Open Journal').props.onClick();
  return journalView(store, value);
}

test('Outdoor Logbook searches individual valid linked grades alongside harder overall grades', () => native(() => {
  const linked = entry([attempt(['5.9+', '5.11a'])]);
  const other = entry([{ ...attempt(['5.7', '5.8']), pitchCount: 1, grade: '5.8', guidePitches: undefined }], { startedAt: start + 86400000, finishedAt: start + 86520000 });
  other.title = 'Other crag';
  const history = [linked, other];
  const before = JSON.stringify(history);
  const store = storage({ tab: 'Logbook' });
  let tree = logbookView(store, history);
  flatten(tree).find(node => node.props.label === 'Filters').props.onClick();
  const search = value => {
    tree = logbookView(store, history);
    flatten(tree).find(node => node.props.label === 'Search activities').props.onChange(value);
    return logbookView(store, history);
  };
  for (const query of ['YDS 5.9+', '5.9+', 'YDS 5.11a']) {
    tree = search(query);
    assert.ok(texts(tree).includes('1 of 2 activities'), query);
    assert.ok(flatten(tree).some(node => node.type === 'Button' && node.props.label.includes('Linked ridge')));
    assert.ok(!flatten(tree).some(node => node.type === 'Button' && node.props.label.includes('Other crag')));
  }
  assert.ok(texts(search('5.8')).includes('1 of 2 activities'));
  assert.equal(JSON.stringify(history), before);
  logbookView(store, null);
}));

test('phone and desktop Journals retain one entry per linked group with cumulative per-route numbering', () => native(() => {
  const value = entry([
    attempt(['5.9+', '5.11a']),
    attempt(['5.7', '5.10a', '5.8'], { startedAt: start + 40000, finishedAt: start + 60000 }),
    attempt(['5.6', '5.8'], { routeIndex: 2, startedAt: start + 70000, finishedAt: start + 90000 }),
  ]);
  value.routes = { 1: { name: '<Ridge & rock>' } };
  value.session.journal = { routes: value.routes };
  const before = JSON.stringify(value);
  const tree = openJournal(storage({ tab: 'Logbook', selected: start }), value);
  const lines = texts(tree);
  const sequences = [
    'P1 YDS 5.9+ · P2 YDS 5.11a',
    'P3 YDS 5.7 · P4 YDS 5.10a · P5 YDS 5.8',
    'P1 YDS 5.6 · P2 YDS 5.8',
  ];
  sequences.forEach(sequence => assert.ok(lines.includes(sequence), sequence));
  assert.equal(lines.filter(line => /^Climb \d+ ·/.test(line)).length, 3);
  assert.match(lines.find(line => line.startsWith('Climb 2 ·')), /P3–5$/);
  const anchors = anchorsFor(value.session);
  const climbs = anchors.filter(anchor => anchor.key.startsWith('climb:'));
  assert.equal(anchors.length, 4, 'one session anchor and one anchor per actual attempt');
  assert.equal(climbs.length, 3);
  assert.match(climbs[0].label, /<Ridge & rock> · P1–2$/);
  assert.match(climbs[1].label, /P3–5$/);
  assert.match(climbs[2].label, /P1–2$/);
  climbs.forEach((anchor, i) => {
    assert.ok(anchor.detail.includes(sequences[i]));
    assert.equal(anchor.at, value.session.attempts[i].startedAt);
    assert.ok(anchor.detail.includes('Attempt'));
    assert.ok(!anchor.detail.includes('Onsight'));
  });
  assert.equal(JSON.stringify(value), before);
}));

test('malformed incomplete and mismatched linked lists are omitted without altering single or unsupported entries', () => native(() => {
  const valid = attempt(['5.9+', '5.11a']);
  const malformed = [
    { guidePitches: undefined },
    { guidePitches: valid.guidePitches.slice(0, 1) },
    { pitchCount: 1 },
    { pitchCount: 65 },
    { guidePitches: [valid.guidePitches[0], null] },
    { guidePitches: [valid.guidePitches[0], { ...valid.guidePitches[1], grade: '<script>' }] },
    { guidePitches: [valid.guidePitches[0], { ...valid.guidePitches[1], system: 'French' }] },
    { guidePitches: [valid.guidePitches[0], { ...valid.guidePitches[1], discipline: 'lead' }] },
  ];
  for (const patch of malformed) {
    const item = { ...valid, ...patch };
    assert.equal(pitchLabels(item), null);
    const value = entry([item]);
    const before = JSON.stringify(value);
    const tree = openJournal(storage({ tab: 'Logbook', selected: start }), value);
    assert.ok(!texts(tree).some(line => /P1 YDS/.test(line)));
    const anchors = anchorsFor(value.session);
    assert.equal(anchors.length, 2);
    assert.equal(anchors[1].label, 'Climb 1');
    assert.equal(anchors[1].detail, '5.11a\nAttempt');
    assert.equal(JSON.stringify(value), before);
    const store = storage({ tab: 'Logbook' });
    let book = logbookView(store, [value]);
    flatten(book).find(node => node.props.label === 'Filters').props.onClick();
    book = logbookView(store, [value]);
    flatten(book).find(node => node.props.label === 'Search activities').props.onChange('5.9+');
    assert.ok(texts(logbookView(store, [value])).includes('0 of 1 activities'));
    logbookView(store, null);
  }
  for (const mode of ['Indoor', 'Boulder']) {
    const value = entry([valid], { mode });
    assert.ok(!texts(openJournal(storage({ tab: 'Logbook', selected: start }), value)).some(line => /P1 YDS/.test(line)));
    assert.equal(anchorsFor(value.session)[1].label, 'Climb 1');
    assert.equal(anchorsFor(value.session)[1].detail, '5.11a\nAttempt');
  }
}));


test('real phone pitch overrides drive both Journals and Logbook search while watch grades stay original', () => native(() => {
  const store = storage({ tab: 'Logbook', selected: start });
  const watch = entry([
    attempt(['5.9+', '5.11a']),
    attempt(['5.7', '5.10a'], { startedAt: start + 40000, finishedAt: start + 60000 }),
  ]).session;
  saveClimb(store, watch);
  const original = JSON.stringify(watch);
  const key = attemptKey(watch, 0);
  editAttempt(store, start, key, { pitchGrades: ['5.9+', '5.10b'] });
  const effective = readHistory(store)[0];
  assert.equal(effective.session.attempts[0].grade, '5.10b');
  const tree = openJournal(store, effective);
  assert.ok(texts(tree).includes('P1 YDS 5.9+ · P2 YDS 5.10b'));
  assert.ok(texts(tree).includes('P3 YDS 5.7 · P4 YDS 5.10a'));
  flatten(tree).find(node => node.props.label === 'Copy Journal JSON').props.onClick();
  const output = flatten(journalView(store, effective)).find(node => node.props.label === 'Journal JSON');
  const exported = JSON.parse(output.props.value);
  const anchors = anchorsFor(exported).filter(anchor => anchor.key.startsWith('climb:'));
  assert.equal(anchors.length, 2);
  assert.match(anchors[0].detail, /P1 YDS 5.9\+ · P2 YDS 5.10b/);
  assert.match(anchors[1].detail, /P3 YDS 5.7 · P4 YDS 5.10a/);
  let book = logbookView(store, [effective]);
  flatten(book).find(node => node.props.label === 'Filters').props.onClick();
  for (const query of ['YDS 5.9+', 'YDS 5.10b']) {
    book = logbookView(store, [effective]);
    flatten(book).find(node => node.props.label === 'Search activities').props.onChange(query);
    assert.ok(texts(logbookView(store, [effective])).includes('1 of 1 activities'));
  }
  assert.equal(JSON.stringify(JSON.parse(store.getItem(historyKey))[0].session), original);
  editAttempt(store, start, key, { pitchGrades: null });
  const restored = readHistory(store)[0];
  assert.ok(texts(openJournal(store, restored)).includes('P1 YDS 5.9+ · P2 YDS 5.11a'));
  assert.equal(JSON.stringify(watch), original);
  logbookView(store, null);
}));
