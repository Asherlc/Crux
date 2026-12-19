import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cropBounds, cropSession } from '../common/crop.js';
import { cropEntry, readHistory, saveClimb } from '../common/companion.js';
import { createSession, setPhase, finishSession, recordSample, recordTrace, getTotals } from '../common/session.js';
import { phaseSections, localDay } from '../common/analytics.js';
import { zoneLoad } from '../common/load.js';
import { formatDistance, locatedPauses } from '../common/navigation.js';
import { validFix, rangeTo } from '../common/outdoor.js';

const source = readFileSync(new URL('../setting/crop-view.js', import.meta.url), 'utf8');
const trackSource = readFileSync(new URL('../setting/track.js', import.meta.url), 'utf8');
const native = type => (props, children = []) => ({ type, props, children });
const View = native('View');
const Text = native('Text');
const Button = native('Button');
const TextInput = native('TextInput');
const { trackModel, trackView } = new Function('View', 'Text', 'validFix', 'rangeTo', 'locatedPauses',
  trackSource.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn {trackModel,trackView};'
)(View, Text, validFix, rangeTo, locatedPauses);
const walk = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children || []).flatMap(walk)];
const texts = tree => walk(tree).filter(n => n.type === 'Text').map(n => n.children.join(''));
const base = new Date(2026, 5, 10, 12).getTime();

function fixture(start = base, early = false, count = 5) {
  const s = createSession('Outdoor', start);
  s.hrZones = { range: [90, 110, 130, 150, 170, 190], ms: [1000, 0, 0, 0, 0] };
  s.hrCoverageMs = 1000;
  s.calorieDelta = 2;
  s.gps = { start: { lat: 40, lon: 10 }, pins: [] };
  if (!early) {
    recordSample(s, { heartRate: 100, altitude: 100 });
    recordTrace(s, start, { heartRate: 100, altitude: 100, point: { lat: 40, lon: 10 } });
  }
  const descent = start + (early ? 0 : 10000);
  setPhase(s, 'descent', descent);
  for (let i = 1; i <= count; i++) {
    const at = descent + i * 5000;
    const sample = {
      heartRate: 100 + (i % 6) * 10,
      altitude: 100 - i * 2,
      point: { lat: 40, lon: 10 + i * .0001 },
    };
    if (i === 3) s.gps.pins.push({ ...sample.point, at });
    s.hrZones.ms[0] = 1000 + i * 5000;
    s.hrCoverageMs = 1000 + i * 5000;
    s.calorieDelta = 2 + i;
    recordSample(s, sample);
    recordTrace(s, at, sample);
  }
  finishSession(s, descent + (count + 1) * 5000);
  return s;
}

function harness(s = fixture()) {
  const values = new Map([
    ['crux.view', JSON.stringify({ tab: 'Logbook', selected: s.startedAt })],
  ]);
  const storage = {
    getItem: key => values.get(key),
    setItem: (key, value) => values.set(key, value),
  };
  saveClimb(storage, s);
  const calls = { reads: 0, commits: [], refresh: 0 };
  const cropView = new Function(
    'View', 'Text', 'TextInput', 'Button', 'cropBounds', 'cropSession', 'cropEntry',
    'readHistory', 'getTotals', 'phaseSections', 'localDay', 'zoneLoad',
    'formatDistance', 'trackModel', 'trackView',
    source.replace(/^import .*;\n/gm, '').replace('export function cropView', 'function cropView') +
      '\nreturn cropView;'
  )(
    View, Text, TextInput, Button, cropBounds, cropSession,
    (...args) => {
      calls.commits.push(args);
      return cropEntry(...args);
    },
    store => {
      calls.reads++;
      return readHistory(store);
    },
    getTotals, phaseSections, localDay, zoneLoad, formatDistance, trackModel, trackView
  );
  let tree;
  const h = {
    storage,
    values,
    calls,
    cropView,
    get tree() {
      return tree;
    },
    get entry() {
      return readHistory(storage).find(entry => entry.session.startedAt === s.startedAt);
    },
    render() {
      tree = cropView(storage, h.entry, (...args) => {
        assert.equal(args.length, 0);
        calls.refresh++;
        h.render();
      });
      return tree;
    },
    click(label) {
      const button = walk(tree).find(n => n.type === 'Button' && n.props.label === label);
      assert.ok(button, label);
      button.props.onClick();
    },
    input(value) {
      const field = walk(tree).find(n => n.type === 'TextInput');
      assert.ok(field);
      field.props.onChange(value);
    },
    field() {
      return walk(tree).find(n => n.type === 'TextInput');
    },
  };
  h.render();
  return h;
}

test('only verified Outdoor final Descent has a compact launcher and no preview until requested', () => {
  const h = harness();
  assert.ok(texts(h.tree).includes('Trim final Descent'));
  assert.ok(walk(h.tree).some(n => n.props.label === 'Review trim'));
  assert.equal(h.field(), undefined);
  assert.equal(walk(h.tree).some(n => n.props.style?.position === 'relative'), false);
  for (const mode of ['Indoor', 'Boulder', 'Hangboard']) {
    const entry = { session: { ...fixture(), mode } };
    assert.equal(h.cropView(h.storage, entry, () => {}), null);
  }
  const legacy = fixture();
  delete legacy.descentCuts;
  assert.equal(h.cropView(h.storage, { session: legacy }, () => {}), null);
});

test('preview shows independent retained and removed elapsed, active, distance, HR and load without mutation', () => {
  const s = fixture();
  const before = JSON.stringify(s);
  const h = harness(s);
  h.click('Review trim');
  h.input('10');
  const labels = texts(h.tree);
  const until = cropBounds(s).start + 10000;
  const preview = cropSession(s, until);
  assert.ok(labels.includes('Kept'));
  assert.ok(labels.includes('Removed'));
  assert.ok(labels.includes('110 bpm'));
  assert.ok(labels.includes('140 bpm'));
  assert.ok(labels.includes('20 s'));
  assert.ok(labels.includes('Recorded distance'));
  assert.ok(labels.includes('Zone load estimate'));
  assert.ok(labels.includes(formatDistance(phaseSections(preview)[0].distanceM)));
  assert.ok(labels.some(s => s.startsWith('Latest retained measurements')));
  assert.ok(labels.some(s => s.includes('Unknowns stay unavailable')));
  assert.equal(JSON.stringify(s), before);
  assert.equal(h.calls.commits.length, 0);
});

test('strict decimal seconds preserve invalid input and round fractional milliseconds before adding epoch', () => {
  const h = harness();
  h.click('Review trim');
  for (const raw of ['', '-1', '+1', '0x10', '1e1', '1.0001', '1.', ' .5', ' 1 ', 'Infinity', 'NaN', '1'.repeat(200)]) {
    h.input(raw);
    assert.equal(h.field().props.value, raw);
    assert.equal(walk(h.tree).some(n => n.props.label === 'Apply trim'), false, raw);
  }
  h.input('1.001');
  assert.ok(walk(h.tree).some(n => n.props.label === 'Apply trim'));
  h.click('Apply trim');
  h.click('Confirm trim');
  assert.equal(h.calls.commits[0][3], cropBounds(fixture()).start + 1001);
  assert.equal(Number.isInteger(h.calls.commits[0][3]), true);
});

test('field edits and position controls do not reload history and invalidate old confirmations', () => {
  const h = harness();
  h.click('Review trim');
  const count = h.calls.reads;
  h.input('10');
  h.input('10.1');
  h.click('+1 s');
  h.click('−1 s');
  h.click('Elevation');
  h.click('Distance / time');
  const segment = walk(h.tree).find(n => n.type === 'Button' && n.props.label === '4');
  assert.ok(segment);
  segment.props.onClick();
  assert.equal(h.calls.reads, count);
  h.click('Apply trim');
  assert.equal(h.calls.reads, count + 1);
  const stale = walk(h.tree).find(n => n.props.label === 'Confirm trim').props.onClick;
  h.input('12');
  stale();
  assert.equal(h.calls.commits.length, 0);
  assert.equal(walk(h.tree).some(n => n.props.label === 'Confirm trim'), false);
});

test('GPS stepping uses actual recorded fixes, elevation leaves gaps and retained map uses cropped endpoint', () => {
  const h = harness();
  h.click('Review trim');
  h.input('12');
  h.click('Earlier GPS fix');
  assert.equal(h.field().props.value, '10');
  h.click('Later GPS fix');
  assert.equal(h.field().props.value, '15');
  h.click('Elevation');
  const dots = walk(h.tree).filter(n => n.props.style?.borderRadius === '50%');
  assert.equal(dots.length, 5);
  h.click('Preview retained map');
  assert.ok(texts(h.tree).some(s => s.includes('Full-session elevation')));
  assert.ok(walk(h.tree).filter(n => n.props.style?.position === 'relative').length >= 2);
  h.click('Hide retained map');
  assert.equal(walk(h.tree).filter(n => n.props.style?.position === 'relative').length, 1);
});

test('apply requires confirmation, preserves original storage once and undo passes effective endpoint', () => {
  const h = harness();
  const original = h.entry.session;
  h.click('Review trim');
  h.input('10');
  h.click('Apply trim');
  assert.equal(h.calls.commits.length, 0);
  h.click('Confirm trim');
  assert.equal(h.calls.commits[0][2], original.finishedAt);
  const effective = h.entry.session.finishedAt;
  assert.equal(h.entry.crop.until, effective);
  assert.equal(h.entry.crop.end, original.finishedAt);
  assert.ok(texts(h.tree).includes('Descent trimmed on phone'));
  assert.equal(walk(h.tree).some(n => n.props.label === 'Review trim'), false);
  h.click('Restore original end');
  assert.equal(h.calls.commits.length, 1);
  h.click('Cancel restore');
  assert.equal(h.calls.commits.length, 1);
  h.click('Restore original end');
  h.click('Confirm restore');
  assert.equal(h.calls.commits[1][2], effective);
  assert.equal(h.calls.commits[1][3], null);
  assert.equal(h.entry.session.finishedAt, original.finishedAt);
  assert.equal(h.entry.crop, undefined);
  const raw = JSON.parse(h.values.get('crux.history'));
  assert.equal(raw.length, 1);
  assert.equal(raw[0].session.startedAt, original.startedAt);
});

test('leaving details, changed tab, selected record or endpoint make stale callbacks harmless', () => {
  for (const change of ['leave', 'tab', 'selected', 'endpoint']) {
    const h = harness();
    h.click('Review trim');
    h.input('10');
    h.click('Apply trim');
    const stale = walk(h.tree).find(n => n.props.label === 'Confirm trim').props.onClick;
    if (change === 'leave') h.cropView(h.storage, null);
    if (change === 'tab') {
      h.values.set('crux.view', JSON.stringify({ tab: 'Live', selected: h.entry.session.startedAt }));
    }
    if (change === 'selected') {
      h.values.set('crux.view', JSON.stringify({ tab: 'Logbook', selected: h.entry.session.startedAt + 1 }));
    }
    if (change === 'endpoint') {
      const raw = JSON.parse(h.values.get('crux.history'));
      raw[0].session.finishedAt += 1000;
      h.values.set('crux.history', JSON.stringify(raw));
    }
    stale();
    assert.equal(h.calls.commits.length, 0, change);
  }
});

test('failed crop persistence shows an error and keeps original effective session available', () => {
  const h = harness();
  h.click('Review trim');
  h.input('10');
  h.click('Apply trim');
  const previous = h.entry.session.finishedAt;
  h.storage.setItem = () => { throw Error('Phone storage full'); };
  h.click('Confirm trim');
  assert.ok(texts(h.tree).includes('Phone storage full'));
  assert.equal(h.entry.session.finishedAt, previous);
});

test('cross-day original and cut labels include local dates and entry at session start retains positive active time', () => {
  const start = new Date(2026, 5, 10, 23, 59, 40).getTime();
  const h = harness(fixture(start, true));
  h.click('Review trim');
  h.input('5');
  const labels = texts(h.tree);
  assert.ok(labels.some(s => s.startsWith('Original end · 2026-06-11')));
  assert.ok(labels.some(s => s.startsWith('Cut end · 2026-06-10')));
  h.input('0');
  assert.equal(walk(h.tree).some(n => n.props.label === 'Apply trim'), false);
  h.input('0.001');
  assert.ok(walk(h.tree).some(n => n.props.label === 'Apply trim'));
  h.click('Apply trim');
  h.click('Confirm trim');
  assert.equal(h.entry.session.finishedAt, start + 1);
});

test('known zero load stays zero, missing channels stay unavailable and the native tree is bounded', () => {
  const s = fixture();
  s.hrZones.ms = [0, 0, 0, 0, 0];
  s.descentCuts.forEach(c => { c[12] = [0, 0, 0, 0, 0]; });
  const h = harness(s);
  h.click('Review trim');
  h.input('10');
  assert.ok(texts(h.tree).includes('0 AU'));
  for (const n of walk(h.tree)) {
    assert.ok(['View', 'Text', 'TextInput', 'Button'].includes(n.type));
    assert.equal(n.children.some(c => c === null || c === undefined), false);
  }
  assert.ok(walk(h.tree).length < 180);
  assert.doesNotMatch(source, /\.at\(/);
  const empty = fixture();
  delete empty.hrZones;
  delete empty.hrCoverageMs;
  delete empty.gps;
  empty.hrSum = 0;
  empty.hrCount = 0;
  empty.hrMax = null;
  empty.phaseStats = {};
  empty.trace = empty.trace.map(row => [row[0], null, null, null, null]);
  empty.descentCuts.forEach(c => {
    c[1] = c[2] = c[7] = c[8] = c[10] = c[11] = 0;
    c[3] = c[9] = c[12] = c[13] = null;
    c[4] = c[5] = c[6] = c[15] = 0;
  });
  const missing = harness(empty);
  missing.click('Review trim');
  assert.ok(texts(missing.tree).includes('Unavailable'));
});

test('maximum eligible checkpoints render bounded dots and mid-checkpoint selection labels the last retained observation', () => {
  const s = fixture(base, true, 240);
  assert.equal(s.descentCuts.length, 241);
  const h = harness(s);
  h.click('Review trim');
  h.input('602');
  const count = walk(h.tree).length;
  assert.ok(count < 420, count);
  assert.equal(h.calls.reads, 0);
  const last = new Date(base + 600000).toLocaleTimeString();
  assert.ok(texts(h.tree).includes(`Latest retained measurements · ${last}`));
  const dots = walk(h.tree).filter(n => n.props.style?.borderRadius === '50%');
  assert.ok(dots.length <= 241);
  assert.ok(dots.some(n => n.props.style.backgroundColor === '#b9f36b'));
  assert.ok(dots.some(n => n.props.style.backgroundColor === '#ff887a'));
  for (const n of dots) {
    assert.match(n.props.style.left, /%$/);
    assert.match(n.props.style.top, /%$/);
    assert.ok(parseFloat(n.props.style.left) >= 6 && parseFloat(n.props.style.left) <= 94);
  }
  assert.deepEqual([...h.values.keys()].sort(), ['crux.history', 'crux.view']);
});
