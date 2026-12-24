import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSession, startAttempt, finishAttempt, pauseSession, resumeSession, recordSample, setPhase, finishSession } from '../common/session.js';
import { saveClimb, readHistory, deleteActivity } from '../common/companion.js';
import { savePaused, clearPaused, inProgressView } from '../setting/in-progress.js';
const start = Date.UTC(2026, 11, 18, 12);
const key = 'crux.paused';
function storage() {
  const values = new Map(),
    writes = [];
  return {
    values,
    writes,
    getItem: k => values.get(k),
    setItem(k, v) {
      values.set(k, v);
      writes.push(k);
    },
    removeItem(k) {
      values.delete(k);
      writes.push(k);
    }
  };
}
function paused(at = start) {
  const s = createSession('Outdoor', at, {
    discipline: 'rock',
    system: 'YDS',
    grade: '5.9'
  });
  startAttempt(s, at + 1000, {
    grade: '5.9'
  });
  recordSample(s, {
    heartRate: 120,
    altitude: 100
  });
  recordSample(s, {
    heartRate: 140,
    altitude: 112
  });
  const a = finishAttempt(s, at + 21000, {
    style: 'Flash'
  });
  a.routeName = 'Ridge';
  startAttempt(s, at + 30000, {
    grade: '5.9'
  });
  recordSample(s, {
    heartRate: 150,
    altitude: 112
  });
  recordSample(s, {
    heartRate: 160,
    altitude: 118
  });
  pauseSession(s, at + 60000);
  s.gps = {
    start: {
      lat: 38,
      lon: -120
    },
    pins: [{
      lat: 38.0001,
      lon: -120,
      at: at + 20000,
      name: 'Water',
      kind: 'Water',
      note: 'private'
    }]
  };
  s.trace = [[0, null, null, 38, -120], [10, 120, 100, 38, -120], [20, 140, 112, 38.0001, -120], [40, 150, 113, 38.0001, -120]];
  s.tracePhases = ['rest', 'climb', 'climb', 'climb'];
  s.traceInterval = 5;
  s.hrZones = {
    range: [80, 100, 120, 140, 160, 180],
    ms: [10000, 10000, 10000, 10000, 10000]
  };
  s.hrCoverageMs = 50000;
  s.calorieDelta = 12;
  return s;
}
function service(store, overrides = {}) {
  let instance;
  const source = readFileSync(new URL('../app-side/index.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '');
  const deps = {
    AppSideService: value => {
      instance = value;
    },
    BaseSideService: value => value,
    savePaused,
    clearPaused,
    saveClimb,
    readHistory,
    receiveLive: () => ({
      active: true
    }),
    clearLive: () => {},
    catalogueFetch: fetchFn => fetchFn,
    ...overrides
  };
  new Function(...Object.keys(deps), source)(...Object.values(deps));
  instance.settings = store;
  return instance;
}
function request(side, req) {
  const calls = [];
  side.onRequest(req, (error, data) => calls.push({
    error,
    data
  }));
  assert.equal(calls.length, 1);
  return calls[0];
}
function final(s) {
  const copy = JSON.parse(JSON.stringify(s));
  resumeSession(copy, copy.pausedAt + 1000);
  if (copy.current) finishAttempt(copy, s.pausedAt + 2000);
  if (copy.phase !== 'rest') setPhase(copy, 'rest', s.pausedAt + 2000);
  finishSession(copy, s.pausedAt + 3000);
  return copy;
}
function native(run) {
  const old = {
    Text: globalThis.Text,
    View: globalThis.View,
    Button: globalThis.Button
  };
  globalThis.Text = (props, children) => ({
    type: 'Text',
    props,
    children
  });
  globalThis.View = (props, children) => ({
    type: 'View',
    props,
    children
  });
  globalThis.Button = props => ({
    type: 'Button',
    props,
    children: []
  });
  try {
    return run();
  } finally {
    Object.assign(globalThis, old);
  }
}
function all(tree) {
  return tree ? [tree, ...(tree.children || []).flatMap(value => typeof value === 'object' ? all(value) : [])] : [];
}
const words = tree => all(tree).filter(n => n.type === 'Text').flatMap(n => n.children).join('\n');
function click(tree, label) {
  const button = all(tree).find(n => n.type === 'Button' && n.props.label === label);
  assert.ok(button, 'Missing ' + label);
  button.props.onClick();
}

// This dispatch uses the actual app-side registration rather than a second handler.
test('paused Outdoor request persists before acknowledging and leaves history and Live unchanged', () => {
  const store = storage();
  store.setItem('crux.live', 'live');
  store.setItem('crux.history', '[]');
  const s = paused();
  s.pauseSync = true;
  s.notes = 'private';
  s.audio = 'private';
  s.pressure = {
    private: true
  };
  s.recovery = {
    private: true
  };
  s.descentCuts = ['private'];
  s.attempts[0].beta = 'private';
  const before = JSON.stringify(s);
  const result = request(service(store), {
    method: 'climbPaused',
    session: s
  });
  assert.deepEqual(result, {
    error: null,
    data: {
      saved: true
    }
  });
  assert.ok(store.getItem(key));
  assert.equal(store.getItem('crux.live'), 'live');
  assert.equal(store.getItem('crux.history'), '[]');
  const saved = JSON.parse(store.getItem(key)).session;
  assert.equal(saved.phase, 'paused');
  assert.equal(saved.current.startedAt, start + 30000);
  assert.equal(saved.attempts.length, 1);
  assert.equal(saved.traceInterval, 5);
  assert.equal(saved.attempts[0].routeName, 'Ridge');
  assert.ok(!JSON.stringify(saved).includes('private'));
  assert.equal(saved.pauseSync, undefined);
  assert.equal(JSON.stringify(s), before);
  const failure = request(service({
    getItem: () => undefined,
    setItem() {
      throw new Error('Storage full');
    }
  }), {
    method: 'climbPaused',
    session: paused()
  });
  assert.match(failure.error.message, /Storage full/);
});
test('latest pause wins and replay cannot resurrect a cleared or finished snapshot', () => {
  const store = storage(),
    s = paused();
  savePaused(store, s);
  const before = store.getItem(key);
  assert.deepEqual(savePaused(store, s), {
    saved: true
  });
  assert.equal(store.getItem(key), before);
  assert.throws(() => savePaused(store, {
    ...s,
    pausedAt: s.pausedAt - 1
  }), /Older/);
  clearPaused(store);
  assert.equal(JSON.parse(store.getItem(key)).session, null);
  assert.throws(() => savePaused(store, s), /cleared/);
  const later = JSON.parse(JSON.stringify(s));
  resumeSession(later, start + 70000);
  pauseSession(later, start + 80000);
  savePaused(store, later);
  assert.equal(JSON.parse(store.getItem(key)).session.pausedAt, start + 80000);
  const newer = paused(start + 100000);
  savePaused(store, newer);
  assert.throws(() => savePaused(store, later), /Older/);
  clearPaused(store, newer.startedAt);
  assert.throws(() => savePaused(store, {
    ...newer,
    pausedAt: newer.pausedAt + 1000
  }), /finished/);
});
test('successful final sync clears only matching pause, and cleanup failure never changes saveClimb semantics', () => {
  const empty = storage();
  const s = paused();
  const side = service(empty);
  assert.deepEqual(request(side, {
    method: 'saveClimb',
    session: final(s)
  }), {
    error: null,
    data: {
      ok: true
    }
  });
  assert.equal(empty.getItem(key), undefined, 'nonusers must not get a pause record');
  assert.throws(() => savePaused(empty, s), /finished/);
  const store = storage();
  savePaused(store, s);
  const raw = store.getItem(key),
    writes = store.writes.length;
  clearPaused(store, start + 1);
  assert.equal(store.getItem(key), raw);
  assert.equal(store.writes.length, writes);
  const newer = paused(start + 100000);
  request(service(store), {
    method: 'saveClimb',
    session: final(newer)
  });
  assert.equal(store.getItem(key), raw, 'unrelated final preserves GPS bytes');
  assert.ok(request(service(store), {
    method: 'saveClimb',
    session: {}
  }).error);
  assert.equal(store.getItem(key), raw);
  const cleanupFailure = service(store, {
    clearPaused() {
      throw new Error('Cannot clear');
    }
  });
  assert.deepEqual(request(cleanupFailure, {
    method: 'saveClimb',
    session: final(s)
  }), {
    error: null,
    data: {
      ok: true
    }
  });
  assert.equal(store.getItem(key), raw);
  clearPaused(store, s.startedAt);
  assert.equal(JSON.parse(store.getItem(key)).session, null);
  assert.equal(readHistory(store).length, 2);
});
test('native card is compact, retained after resume, expands measured current/completed details without a map', () => native(() => {
  const store = storage(),
    s = paused();
  savePaused(store, s);
  let refreshes = 0;
  const refresh = (...args) => {
    assert.equal(args.length, 0);
    refreshes += 1;
  };
  let tree = inProgressView(store, refresh),
    summary = words(tree);
  assert.match(summary, /Climbing in progress/);
  assert.match(summary, /As of pause/);
  assert.match(summary, /1 completed climbs.*1 completed pitches/);
  assert.match(summary, /Current pitch/);
  assert.ok(!summary.includes('Speed'));
  assert.ok(!summary.includes('Zone load'));
  assert.ok(!summary.includes('Not Live'));
  resumeSession(s, start + 70000);
  tree = inProgressView(store, refresh);
  assert.equal(words(tree), summary, 'watch resume does not mutate phone copy');
  click(tree, 'Show paused details');
  tree = inProgressView(store, refresh);
  const detail = words(tree);
  for (const word of ['Speed', 'Pace', 'Zone load', 'Ridge', '5.9', 'Current pitch', 'Completed climb 1 of 1', 'stops future sends']) assert.ok(detail.includes(word), word);
  assert.match(detail, /Climb 2 · 5.9/);
  assert.match(detail, /Recorded HR avg 155 bpm · max 160 bpm/);
  assert.match(detail, /Recorded gain 6 m/);
  const retained = JSON.parse(store.getItem(key)).session;
  assert.equal(retained.attempts.length, 1);
  assert.equal(retained.current.finishedAt, null);
  assert.equal(retained.current.ascentM, null);
  assert.equal(retained.current.avgHeartRate, undefined);
  assert.equal(retained.attempts[0].send, true);
  assert.equal(refreshes, 1);
  click(tree, 'Clear paused snapshot');
  assert.ok(JSON.parse(store.getItem(key)).session);
  tree = inProgressView(store, refresh);
  click(tree, 'Cancel');
  assert.ok(JSON.parse(store.getItem(key)).session);
  tree = inProgressView(store, refresh);
  click(tree, 'Clear paused snapshot');
  tree = inProgressView(store, refresh);
  click(tree, 'Confirm clear paused snapshot');
  assert.equal(inProgressView(store, refresh), null);
  assert.throws(() => savePaused(store, paused()), /cleared/);
}));
test('stale native actions and malformed-cache confirmation cannot delete a newer update', () => native(() => {
  const store = storage();
  savePaused(store, paused());
  const refresh = () => {};
  let old = inProgressView(store, refresh);
  click(old, 'Clear paused snapshot');
  old = inProgressView(store, refresh);
  const newer = paused(start + 100000);
  savePaused(store, newer);
  const raw = store.getItem(key);
  click(old, 'Confirm clear paused snapshot');
  assert.equal(store.getItem(key), raw);
  store.setItem(key, '{bad');
  let broken = inProgressView(store, refresh);
  click(broken, 'Clear paused snapshot');
  broken = inProgressView(store, refresh);
  store.removeItem(key);
  savePaused(store, newer);
  const fresh = store.getItem(key);
  click(broken, 'Confirm clear paused snapshot');
  assert.equal(store.getItem(key), fresh);
  store.setItem(key, '{bad');
  broken = inProgressView(store, refresh);
  click(broken, 'Clear paused snapshot');
  broken = inProgressView(store, refresh);
  click(broken, 'Cancel');
  assert.equal(store.getItem(key), '{bad');
}));
test('native completed climb pagination, rounding and no-map view use actual stored data', () => native(() => {
  const store = storage(),
    s = paused();
  resumeSession(s, start + 61000);
  finishAttempt(s, start + 62000, {
    style: 'Redpoint'
  });
  pauseSession(s, start + 70000);
  delete s.gps;
  delete s.trace;
  delete s.tracePhases;
  savePaused(store, s);
  const refresh = () => {};
  click(inProgressView(store, refresh), 'Show paused details');
  let tree = inProgressView(store, refresh);
  assert.match(words(tree), /Completed climb 1 of 2/);
  assert.doesNotMatch(words(tree), /recorded map|Session terrain/);
  click(tree, 'Next completed climb');
  tree = inProgressView(store, refresh);
  assert.match(words(tree), /Completed climb 2 of 2/);
  click(tree, 'Previous completed climb');
  assert.match(words(inProgressView(store, refresh)), /Completed climb 1 of 2/);
  const rounding = createSession('Outdoor', start, {
    discipline: 'rock'
  });
  pauseSession(rounding, start + 59800);
  savePaused(storage(), rounding);
  const other = storage();
  savePaused(other, rounding);
  assert.match(words(inProgressView(other, refresh)), /1m 0s active/);
}));
test('snapshot guard rejects unsafe structures and numeric values, accepts fractional trace precision and long sessions', () => {
  const s = paused();
  for (const patch of [{
    mode: 'Indoor'
  }, {
    phase: 'rest'
  }, {
    finishedAt: start + 1
  }, {
    pausedAt: start - 1
  }, {
    pausedMs: -1
  }, {
    attempts: null
  }, {
    durations: {}
  }, {
    trace: [[61, 100, null, null, null]]
  }, {
    trace: [[0, 255, null, null, null]]
  }, {
    tracePhases: []
  }, {
    gps: {
      pins: [{
        lat: 0,
        lon: 0
      }]
    }
  }, {
    hrZones: {
      range: [],
      ms: []
    }
  }, {
    pauses: [[start + 10000, start + 20000]],
    pausedMs: 0
  }, {
    hrSum: NaN
  }, {
    notes: 'x'.repeat(256 * 1024)
  }]) assert.throws(() => savePaused(storage(), {
    ...s,
    ...patch
  }));
  for (const value of [null, [], {}, 'bad']) assert.throws(() => savePaused(storage(), value));
  const fractional = {
    ...s,
    trace: [[60.00000000000001, null, null, 38, -120]],
    tracePhases: ['rest']
  };
  assert.deepEqual(savePaused(storage(), fractional), {
    saved: true
  });
  const long = createSession('Outdoor', start, {
    discipline: 'rock'
  });
  pauseSession(long, start + 100 * 86400000);
  assert.deepEqual(savePaused(storage(), long), {
    saved: true
  });
  const many = createSession('Outdoor', start, {
    discipline: 'rock'
  });
  many.attempts = Array.from({
    length: 1001
  }, (_, index) => ({
    routeIndex: index + 1,
    pitchCount: 1,
    startedAt: start,
    finishedAt: start,
    duration: 0,
    pausedMs: 0
  }));
  pauseSession(many, start + 1);
  assert.deepEqual(savePaused(storage(), many), {
    saved: true
  });
});

test('native callbacks require the unchanged raw snapshot and top-level Logbook', () => native(() => {
  const refresh = () => {};
  const away = ['{bad', 'null', '[]', '"Logbook"', '{"tab":"Live"}',
    '{"tab":""}', '{"selected":0}', '{"savedPins":true}'];
  for (const corrupt of [false, true]) {
    for (const view of away) {
      const store = storage();
      if (corrupt) store.setItem(key, '{bad');
      else savePaused(store, paused());
      let tree = inProgressView(store, refresh);
      store.setItem('crux.view', view);
      const raw = store.getItem(key);
      const writes = store.writes.length;
      click(tree, 'Clear paused snapshot');
      if (!corrupt) click(tree, 'Show paused details');
      assert.equal(store.getItem(key), raw);
      assert.equal(store.writes.length, writes);
      store.setItem('crux.view', '{}');
      tree = inProgressView(store, refresh);
      click(tree, 'Clear paused snapshot');
      tree = inProgressView(store, refresh);
      store.setItem('crux.view', view);
      const confirmed = store.getItem(key);
      click(tree, 'Confirm clear paused snapshot');
      click(tree, 'Cancel');
      assert.equal(store.getItem(key), confirmed);
    }
  }
  const store = storage();
  savePaused(store, paused());
  let tree = inProgressView(store, refresh);
  const changed = JSON.parse(store.getItem(key));
  changed.session.calorieDelta = 99;
  store.setItem(key, JSON.stringify(changed));
  const raw = store.getItem(key);
  click(tree, 'Show paused details');
  click(tree, 'Clear paused snapshot');
  assert.equal(store.getItem(key), raw, 'same timestamps do not authorize stale callbacks');
  for (const view of [undefined, '{}', '{"tab":"Logbook","selected":null,"savedPins":false}']) {
    if (view === undefined) store.removeItem('crux.view');
    else store.setItem('crux.view', view);
    tree = inProgressView(store, refresh);
    click(tree, JSON.parse(store.getItem(key)).expanded ? 'Hide paused details' : 'Show paused details');
    tree = inProgressView(store, refresh);
    click(tree, 'Clear paused snapshot');
    tree = inProgressView(store, refresh);
    click(tree, 'Cancel');
    assert.equal(JSON.parse(store.getItem(key)).confirm, false);
  }
}));

test('Cancel invalidates old Confirm for valid and corrupt snapshots even after reopening', () => native(() => {
  for (const corrupt of [false, true]) {
    const store = storage();
    if (corrupt) store.setItem(key, '{cancel-bad');
    else savePaused(store, paused());
    const refresh = () => {};
    click(inProgressView(store, refresh), 'Clear paused snapshot');
    const old = inProgressView(store, refresh);
    click(old, 'Cancel');
    const raw = store.getItem(key);
    click(old, 'Confirm clear paused snapshot');
    assert.equal(store.getItem(key), raw);
    click(inProgressView(store, refresh), 'Clear paused snapshot');
    const current = inProgressView(store, refresh);
    const pending = store.getItem(key);
    click(old, 'Confirm clear paused snapshot');
    assert.equal(store.getItem(key), pending);
    click(current, 'Confirm clear paused snapshot');
    if (corrupt) assert.equal(store.getItem(key), undefined);
    else assert.equal(JSON.parse(store.getItem(key)).session, null);
  }
}));

test('corrupt confirmation expires with changed bytes without clearing a newer render confirmation', () => native(() => {
  const store = storage();
  const refresh = () => {};
  store.setItem(key, '{original-bad');
  click(inProgressView(store, refresh), 'Clear paused snapshot');
  const old = inProgressView(store, refresh);
  store.setItem(key, '{new-bad');
  click(old, 'Confirm clear paused snapshot');
  store.setItem(key, '{original-bad');
  click(inProgressView(store, refresh), 'Clear paused snapshot');
  const newer = inProgressView(store, refresh);
  click(old, 'Confirm clear paused snapshot');
  assert.equal(store.getItem(key), '{original-bad');
  click(newer, 'Confirm clear paused snapshot');
  assert.equal(store.getItem(key), undefined);
}));

test('late paused copies cannot resurrect a deleted finished activity with or without prior pause storage', () => native(() => {
  for (const hadPause of [false, true]) {
    const store = storage(), s = paused();
    if (hadPause) savePaused(store, s);
    const ended = final(s); saveClimb(store, ended);
    deleteActivity(store, ended.startedAt, ended.finishedAt);
    assert.deepEqual(readHistory(store), []);
    const before = store.getItem(key), history = store.getItem('crux.history');
    assert.throws(() => savePaused(store, s), /finished/);
    assert.equal(store.getItem(key), before); assert.equal(store.getItem('crux.history'), history);
    assert.equal(inProgressView(store, () => {}), null);
  }
}));

test('paused receiver accepts only optional aligned null, watch and strap labels alongside measured HR', () => {
  const s = paused();
  const store = storage();
  s.traceHrSources = [null, 'strap', 'watch', null];
  assert.deepEqual(savePaused(store, s), { saved: true });
  assert.deepEqual(JSON.parse(store.getItem(key)).session.traceHrSources, s.traceHrSources);
  const legacy = paused();
  const old = storage();
  savePaused(old, legacy);
  assert.equal(JSON.parse(old.getItem(key)).session.traceHrSources, undefined);
  for (const sources of [null, {}, 'strap', [], ['watch', 'strap', 'watch', null],
    [null, 'Strap', 'watch', null], [null, { address: 'PRIVATE' }, 'watch', null],
    [null, 'strap', 'watch', undefined], [null, 'strap', 'watch', null, 'strap'], Array(4)]) {
    const target = storage();
    assert.throws(() => savePaused(target, { ...s, traceHrSources: sources }), /trace HR sources/);
    assert.equal(target.getItem(key), undefined);
    assert.equal(target.writes.length, 0);
  }
  const trace = s.trace.map(row => row.slice());
  trace[1][1] = null;
  assert.throws(() => savePaused(storage(), { ...s, trace }), /trace HR sources/);
});
