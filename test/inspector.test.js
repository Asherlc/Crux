import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validFix, rangeTo } from '../common/outdoor.js';
import { locatedPauses } from '../common/navigation.js';

const source = readFileSync(new URL('../setting/inspector.js', import.meta.url), 'utf8');
const native = type => (props, children = []) => ({ type, props, children });
const { inspectorView, inspectorModel, positionDetails } = new Function(
  'View', 'Text', 'Button', 'TextInput', 'validFix', 'rangeTo', 'locatedPauses',
  source.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn {inspectorView,inspectorModel,positionDetails};'
)(native('View'), native('Text'), native('Button'), native('TextInput'), validFix, rangeTo, locatedPauses);
const walk = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children || []).flatMap(walk)];
const texts = tree => walk(tree).filter(node => node.type === 'Text').map(node => node.children.join(''));
const dots = tree => walk(tree).filter(node => node.props.style?.borderRadius === '50%');
const plots = tree => walk(tree).filter(node => node.props.style?.position === 'relative');
function fixture(mode = 'Outdoor') {
  return {
    mode, phase: 'finished', startedAt: 1000000, finishedAt: 1030000, pausedMs: 0,
    attempts: [{ startedAt: 1005000, finishedAt: 1015000, grade: '5.9', style: 'Flash' }],
    traceInterval: 5,
    trace: [[0, 100, -10, 40, 10], [5, 110, 0, 40, 10.0001], [10, null, null, 40, 10.0001],
      [15, 0, -5, null, null], [20, 130, 5, 40, 10.0002], [25, 140, 10, 40, 10.0003], [30, 150, 15, 40, 10.0004]],
    tracePhases: ['approach', 'climb', 'climb', 'rest', 'descent', 'rest', 'rest'],
  };
}
function harness(session = fixture()) {
  const entry = { session };
  const view = { tab: 'Logbook', selected: session.startedAt };
  const reads = [];
  const storage = {
    getItem(key) { reads.push(key); assert.equal(key, 'crux.view'); return JSON.stringify(view); },
    setItem() { throw Error('Inspector must not persist data'); },
  };
  let tree;
  const h = {
    entry, view, storage, reads, refreshes: 0,
    get tree() { return tree; },
    render() {
      tree = inspectorView(storage, entry, (...args) => {
        assert.equal(args.length, 0);
        h.refreshes++;
        h.render();
      });
      return tree;
    },
    click(label) {
      const button = walk(tree).find(node => node.type === 'Button' && node.props.label === label);
      assert.ok(button, label);
      button.props.onClick();
    },
    seek(value) {
      const input = walk(tree).find(node => node.type === 'TextInput');
      assert.ok(input);
      input.props.onChange(value);
    },
    reset() { inspectorView(storage, null); },
  };
  h.render();
  return h;
}

test('finished trace opens only on user selection and legacy or invalid traces stay absent', () => {
  const h = harness();
  assert.ok(walk(h.tree).some(node => node.props.label === 'Inspect timeline'));
  assert.equal(plots(h.tree).length, 0);
  assert.equal(h.reads.length, 0);
  h.click('Inspect timeline');
  assert.equal(plots(h.tree).length, 1);
  h.click('Close inspector');
  assert.equal(plots(h.tree).length, 0);
  for (const session of [null, {}, { ...fixture(), trace: [] }, { ...fixture(), trace: undefined },
    { ...fixture(), phase: 'rest' }, { ...fixture(), finishedAt: null }, { ...fixture(), startedAt: NaN },
    { ...fixture(), trace: [[-1, 100], [31, 100], null] }]) {
    assert.equal(inspectorView(h.storage, session ? { session } : null), null);
  }
});

test('speed uses actual adjacent fixes with rangeTo and preserves zero and signed altitude independently', () => {
  const s = fixture();
  const before = JSON.stringify(s);
  const model = inspectorModel(s);
  const metres = rangeTo({ lat: 40, lon: 10 }, { lat: 40, lon: 10.0001 }).metres;
  assert.equal(model.samples[0].speed, null);
  assert.equal(model.samples[1].speed, metres / 5 * 3.6);
  assert.equal(model.samples[2].speed, 0);
  assert.equal(model.samples[2].hr, null);
  assert.equal(model.samples[2].altitude, null);
  assert.equal(model.samples[3].hr, null);
  assert.equal(model.samples[3].altitude, -5);
  assert.equal(model.samples[4].speed, null);
  assert.ok(model.samples[5].speed > 0);
  assert.equal(model.samples[1].altitude, 0);
  assert.equal(JSON.stringify(s), before);
  assert.ok(model.samples.every(sample => !('geo' in sample) && !('fix' in sample)));
});

test('missing rows, invalid GPS, nonmonotonic timestamps and jumps never bridge speed', () => {
  const s = fixture();
  s.trace = [[0, 100, 0, 40, 10], null, [5, 110, 1, 40, 10.0001], [4, 120, 2, 40, 10.0002],
    [10, 130, 3, 40, 10.0003], [10, 140, 4, 40, 10.0004], [15, 150, 5, 40, 10.0005],
    [20, 160, 6, 90, 180], [25, 170, 7, 40, 10.0006], [30, 180, 8, 40, 10.0007]];
  const samples = inspectorModel(s).samples;
  assert.deepEqual(samples.map(sample => sample.index), [0, 2, 4, 6, 7, 8, 9]);
  assert.ok(samples.slice(0, -1).every(sample => sample.speed === null));
  assert.ok(samples[samples.length - 1].speed > 0);
  s.trace = [[0, 100, 0, 0, 0], [5, 110, 1, 40, 10], [10, 120, 2, NaN, 10], [15, 130, 3, 40, 10.0001]];
  assert.ok(inspectorModel(s).samples.every(sample => sample.speed === null));
});

test('located pauses reject paused samples and crossings while unlocated pauses disable GPS speed', () => {
  const s = fixture();
  s.pausedMs = 2000;
  s.pauses = [[1006000, 1008000]];
  let model = inspectorModel(s);
  assert.equal(model.samples.find(sample => sample.ms === 10000).speed, null);
  s.pauses = [[1008000, 1012000]];
  s.pausedMs = 4000;
  model = inspectorModel(s);
  assert.equal(model.samples.some(sample => sample.ms === 10000), false);
  assert.equal(positionDetails(s, model, 10000).phase, 'Paused');
  delete s.pauses;
  model = inspectorModel(s);
  assert.equal(model.pausesKnown, false);
  assert.ok(model.samples.every(sample => sample.speed === null));
  const h = harness(s);
  h.click('Inspect timeline');
  assert.ok(texts(h.tree).includes('Pause locations are unavailable. GPS speed is unavailable for this session.'));
});

test('recorded thinning interval permits real retained segments while larger gaps stay empty', () => {
  const s = fixture();
  s.finishedAt = s.startedAt + 400000;
  s.traceInterval = 80;
  s.trace = [[0, 100, -10, 40, 10], [80, 110, null, 40, 10.0001], [160, null, 0, 40, 10.0002], [400, 120, 10, 40, 10.0003]];
  const model = inspectorModel(s);
  assert.ok(model.samples[1].speed > 0);
  assert.ok(model.samples[2].speed > 0);
  assert.equal(model.samples[3].speed, null);
  const h = harness(s);
  h.click('Inspect timeline');
  const plot = plots(h.tree)[0];
  assert.equal(plot.props.style.height, '130px');
  const altitude = dots(h.tree).filter(node => node.props.style.backgroundColor === '#72dce8');
  assert.equal(altitude.length, 3);
  assert.equal(altitude[0].props.style.left, '6%');
  assert.equal(altitude[2].props.style.left, '94%');
});

test('cursor seek never carries readings forward and reports recorded phase and unique attempt where known', () => {
  const h = harness();
  h.click('Inspect timeline');
  h.seek('7.5');
  let labels = texts(h.tree);
  assert.ok(labels.includes('No sample at this time'));
  assert.ok(labels.includes('HR · —'));
  assert.ok(labels.includes('Altitude · —'));
  assert.ok(labels.includes('GPS speed · —'));
  assert.ok(labels.includes('Climb 1 · 5.9 · Flash'));
  assert.ok(labels.includes('Phase · Climb'));
  h.click('Earlier sample');
  assert.ok(texts(h.tree).includes('Sample 2 of 7 · trace row 2'));
  h.click('Later sample');
  labels = texts(h.tree);
  assert.ok(labels.includes('GPS speed · 0 km/h'));
  assert.ok(labels.includes('HR · —'));
  h.click('Last sample');
  assert.ok(texts(h.tree).includes('Selected · 0m 30s'));
  h.click('First sample');
  assert.ok(texts(h.tree).includes('Altitude · -10 m'));
  h.click('+1 s');
  assert.ok(texts(h.tree).includes('No sample at this time'));
  h.click('−1 s');
  assert.ok(texts(h.tree).includes('HR · 100 bpm'));
  assert.ok(h.reads.every(key => key === 'crux.view'));
});

test('the wall marker and all channel overlays toggle independently without losing selection or numeric values', () => {
  const h = harness();
  h.click('Inspect timeline');
  h.seek('5');
  const all = dots(h.tree).length;
  h.click('Hide HR');
  assert.equal(dots(h.tree).some(node => node.props.style.backgroundColor === '#b9f36b'), false);
  assert.ok(texts(h.tree).includes('HR · 110 bpm'));
  h.click('Hide altitude');
  h.click('Hide GPS speed');
  assert.equal(dots(h.tree).length, 0);
  assert.ok(texts(h.tree).includes('Choose a chart channel to show recorded dots.'));
  const marker = plots(h.tree)[0].children[0];
  assert.equal(marker.props.style.left, `${6 + 5000 / 30000 * 88}%`);
  assert.equal(marker.props.style.width, '1px');
  h.click('Show HR');
  h.click('Show altitude');
  h.click('Show GPS speed');
  assert.equal(dots(h.tree).length, all);
  assert.ok(texts(h.tree).includes('Selected · 0m 5s'));
});

test('invalid seek strings never invent a position and decimal milliseconds remain exact', () => {
  const h = harness();
  h.click('Inspect timeline');
  for (const value of ['', '-1', '0x10', '1e1', '30.001', 'NaN', '1.0001', ' 1 ', '1'.repeat(200)]) {
    h.seek(value);
    assert.ok(texts(h.tree).includes('Enter decimal seconds within the session, up to 3 decimals.'));
    assert.equal(texts(h.tree).some(label => label.startsWith('Selected ·')), false);
    assert.equal(plots(h.tree)[0].children.some(node => node.props.style.width === '1px'), false);
  }
  h.seek('1.001');
  assert.ok(texts(h.tree).includes('Selected · 0m 1.001s'));
  assert.ok(texts(h.tree).includes('No sample at this time'));
  const marker = plots(h.tree)[0].children.find(node => node.props.style.width === '1px');
  assert.equal(marker.props.style.left, `${6 + 1001 / 30000 * 88}%`);
});

test('null reset, storage identity, selection, tab, endpoint and any redraw reject stale callbacks', () => {
  for (const cause of ['reset', 'storage', 'selection', 'tab', 'endpoint', 'render']) {
    const h = harness();
    h.click('Inspect timeline');
    const stale = walk(h.tree).find(node => node.props.label === 'Later sample').props.onClick;
    const refreshes = h.refreshes;
    if (cause === 'reset') inspectorView(h.storage, null);
    if (cause === 'storage') harness();
    if (cause === 'selection') h.view.selected++;
    if (cause === 'tab') h.view.tab = 'Live';
    if (cause === 'endpoint') { h.entry.session = { ...h.entry.session, finishedAt: h.entry.session.finishedAt - 1 }; h.render(); }
    if (cause === 'render') h.render();
    stale();
    assert.equal(h.refreshes, refreshes, cause);
  }
});

test('all finished modes including Hangboard retain native geometry, independent missing channels and zero wall time', () => {
  for (const mode of ['Indoor', 'Outdoor', 'Boulder', 'Hangboard']) {
    const s = fixture(mode);
    if (mode === 'Hangboard') s.attempts = [];
    const h = harness(s);
    h.click('Inspect timeline');
    for (const node of walk(h.tree)) {
      assert.ok(['View', 'Text', 'Button', 'TextInput'].includes(node.type));
      assert.equal(node.children.some(child => child === null || child === undefined), false);
    }
    for (const point of dots(h.tree)) {
      assert.match(point.props.style.left, /%$/);
      assert.match(point.props.style.top, /%$/);
      assert.ok(parseFloat(point.props.style.left) >= 6 && parseFloat(point.props.style.left) <= 94);
      assert.ok(parseFloat(point.props.style.top) >= 12 && parseFloat(point.props.style.top) <= 88);
    }
    assert.equal(texts(h.tree).some(label => label.includes(';') || label.includes(':')), false);
  }
  const s = fixture();
  s.finishedAt = s.startedAt;
  s.trace = [[0, 100, 0, 40, 10]];
  const h = harness(s);
  h.click('Inspect timeline');
  assert.equal(dots(h.tree).length, 2);
  assert.ok(dots(h.tree).every(node => node.props.style.left === '50%' && node.props.style.top === '50%'));
  assert.ok(texts(h.tree).includes('Altitude · 0 m'));
});

test('worst-case overlay and raw trace indices remain bounded at 240 with full original wall axis', () => {
  const s = fixture();
  s.finishedAt = s.startedAt + 2000000;
  s.trace = Array.from({ length: 300 }, (_, index) => [index * 5, 100 + index % 100, -40 + index % 80, 40, 10 + index * .00001]);
  const before = JSON.stringify(s);
  const h = harness(s);
  h.click('Inspect timeline');
  const model = inspectorModel(s);
  assert.equal(model.samples.length, 240);
  assert.equal(model.samples[239].index, 239);
  assert.equal(dots(h.tree).length, 719);
  assert.ok(walk(h.tree).length < 800, walk(h.tree).length);
  h.click('Last sample');
  assert.ok(texts(h.tree).includes('Sample 240 of 240 · trace row 240'));
  assert.ok(texts(h.tree).includes('First 240 trace rows shown.'));
  assert.equal(JSON.stringify(s), before);
  assert.doesNotMatch(source, /setItem|readHistory|request\(|@zos|\.at\(/);
});


test('invalid HR and altitude stay independent and malformed view state cannot trigger an action', () => {
  const s = fixture();
  s.trace = [[0, -1, 0, 40, 10], [5, 255, -12.5, 40, 10], [10, Infinity, null, 40, 10], [15, 120.5, Infinity, 40, 10]];
  const samples = inspectorModel(s).samples;
  assert.deepEqual(samples.map(sample => sample.hr), [null, null, null, 120.5]);
  assert.deepEqual(samples.map(sample => sample.altitude), [0, -12.5, null, null]);
  const h = harness(s);
  h.click('Inspect timeline');
  h.click('Last sample');
  assert.ok(texts(h.tree).includes('HR · 120.5 bpm'));
  assert.ok(texts(h.tree).includes('Altitude · —'));
  assert.ok(texts(h.tree).includes('GPS speed · 0 km/h'));
  const stale = walk(h.tree).find(node => node.props.label === 'Earlier sample').props.onClick;
  const refreshes = h.refreshes;
  h.storage.getItem = () => '{bad';
  stale();
  assert.equal(h.refreshes, refreshes);
});

test('inspector shows only exact measured HR sources and counts labeled trace samples in every mode', () => {
  for(const mode of ['Indoor','Outdoor','Boulder','Hangboard']) {
    const s=fixture(mode);
    s.traceHrSources=['strap','watch','strap','watch',{name:'Private device',address:'AA:BB:CC:DD'},'strap','watch'];
    const before=JSON.stringify(s),h=harness(s);
    assert.ok(!texts(h.tree).some(value=>value.startsWith('Labeled HR samples')));
    h.click('Inspect timeline');
    assert.ok(texts(h.tree).includes('Labeled HR samples · Watch 2 · Strap 2'));
    assert.ok(texts(h.tree).includes('Source counts cover measured trace points with recorded labels.'));
    assert.ok(texts(h.tree).includes('HR source · Strap'));
    h.seek('5'); assert.ok(texts(h.tree).includes('HR source · Watch'));
    for(const time of ['7.5','10','15','20']) {
      h.seek(time); assert.ok(!texts(h.tree).some(value=>value.startsWith('HR source')));
      assert.ok(texts(h.tree).includes('Labeled HR samples · Watch 2 · Strap 2'));
    }
    h.seek('25'); assert.ok(texts(h.tree).includes('HR source · Strap'));
    assert.ok(!texts(h.tree).some(value=>value.includes('Private device')||value.includes('AA:BB:CC:DD')));
    assert.equal(JSON.stringify(s),before);
  }
});

test('legacy, sparse and invalid source arrays remain unassigned instead of inheriting adjacent HR labels', () => {
  for(const sources of [undefined,null,'watch',{},[],['WATCH'],['Private device'],[{source:'strap'}]]) {
    const s=fixture(); if(sources!==undefined)s.traceHrSources=sources;
    const h=harness(s);h.click('Inspect timeline');
    assert.ok(texts(h.tree).includes('No recorded HR source labels.'));
    for(const time of ['0','5','7.5','25']) {h.seek(time);assert.ok(!texts(h.tree).some(value=>value.startsWith('HR source')));}
  }
  const s=fixture();s.traceHrSources=Array(7);s.traceHrSources[5]='watch';
  const h=harness(s);h.click('Inspect timeline');assert.ok(texts(h.tree).includes('Labeled HR samples · Watch 1 · Strap 0'));
  assert.ok(!texts(h.tree).some(value=>value.startsWith('HR source')));
  h.seek('25');assert.ok(texts(h.tree).includes('HR source · Watch'));
  h.seek('30');assert.ok(!texts(h.tree).some(value=>value.startsWith('HR source')));
});

test('source counts follow original indices after invalid rows and pauses and stay bounded with the trace', () => {
  const s=fixture();
  s.trace=[[0,100,0,null,null],[5,110,0,null,null],[5,120,0,null,null],[10,130,0,null,null]];
  s.traceHrSources=['watch','strap','watch','strap'];
  assert.deepEqual(inspectorModel(s).samples.map(sample=>[sample.index,sample.hrSource]),[[0,'watch'],[1,'strap'],[3,'strap']]);
  s.pausedMs=2000;s.pauses=[[s.startedAt+4000,s.startedAt+6000]];
  const h=harness(s);h.click('Inspect timeline');assert.ok(texts(h.tree).includes('Labeled HR samples · Watch 1 · Strap 1'));
  h.seek('5');assert.ok(!texts(h.tree).some(value=>value.startsWith('HR source')));
  const many=fixture();many.finishedAt=many.startedAt+2000000;
  many.trace=Array.from({length:300},(_,index)=>[index*5,120,null,null,null]);
  many.traceHrSources=Array.from({length:300},(_,index)=>index%2?'strap':'watch');
  const bounded=harness(many);bounded.click('Inspect timeline');
  assert.ok(texts(bounded.tree).includes('Labeled HR samples · Watch 120 · Strap 120'));
  bounded.click('Last sample');assert.ok(texts(bounded.tree).includes('HR source · Strap'));
});

test('known source labels still require HR within the accepted live range', () => {
  const s=fixture();
  const values=[null,0,0.5,-1,255,Infinity,120.5];
  s.trace=values.map((value,index)=>[index*5,value,null,null,null]);
  s.traceHrSources=values.map(()=>'watch');
  const model=inspectorModel(s);
  assert.deepEqual(model.samples.map(sample=>sample.hrSource),[null,null,null,null,null,null,'watch']);
  const h=harness(s);h.click('Inspect timeline');
  assert.ok(texts(h.tree).includes('Labeled HR samples · Watch 1 · Strap 0'));
  assert.ok(!texts(h.tree).some(value=>value.startsWith('HR source')));
  h.click('Last sample');assert.ok(texts(h.tree).includes('HR source · Watch'));
});
