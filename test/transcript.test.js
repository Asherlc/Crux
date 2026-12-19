import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../.tools/transcript.js';
const { transcribeMemo } = api;
const bytes = Uint8Array.from([79, 103, 103, 83, 0, 1, 128, 255]);
const memo = (type = 'opus', data = bytes) => ({ source: 'watch memo', data: `data:audio/${type};base64,${Buffer.from(data).toString('base64')}`,
  name: 'Private memo', note: 'Private note', transcript: 'Previous private transcript' });
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

function browser(t, options = {}) {
  const env = { contexts: [], recognizers: [], starts: [], availability: [], timers: new Map(), events: [],
    sourceStarts: 0, sourceStops: 0, sourceDisconnects: 0, destinationDisconnects: 0, trackStops: 0, closes: 0, aborts: 0, stops: 0, decoded: [] };
  let nextTimer = 0;
  const original = new Map();
  const install = (name, value) => {
    original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  t.after(() => {
    for (const [name, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  const track = { kind: options.trackKind || 'audio', readyState: options.trackState || 'live', stop() { env.trackStops++; } };
  env.track = track;
  const stream = { getAudioTracks() { return options.noTrack ? [] : [track]; }, getTracks() { return [track]; } };
  const destination = { stream, disconnect() { env.destinationDisconnects++; } };
  env.destination = destination;
  const source = { onended: null, buffer: null,
    connect(target) { assert.equal(target, destination, 'never connect to speakers'); },
    start() { env.sourceStarts++; if (options.sourceError) throw Error('Private audio details'); },
    stop() { env.sourceStops++; if (options.cleanupThrows) throw Error('Private cleanup'); },
    disconnect() { env.sourceDisconnects++; } };
  env.source = source;
  class Speech {
    constructor() {
      env.recognizers.push(this);
      if (!options.missingLocal) {
        let local = false;
        Object.defineProperty(this, 'processLocally', { get: () => local,
          set(value) { if (options.localThrows) throw Error('Private property'); if (!options.ignoreLocal) local = value; } });
      }
    }
    start(...args) {
      env.events.push('recognition start'); env.starts.push(args);
      assert.deepEqual(args, [track], 'exactly one supplied audio track');
      assert.equal(this.processLocally, true);
      assert.equal(this.continuous, true);
      assert.equal(this.interimResults, false);
      if (options.startError) throw Error('Private start details');
      if (!options.delayStart) this.onstart?.();
    }
    stop() {
      env.stops++;
      if (options.stopError) throw Error('Private stop details');
      if (options.stopFinal) env.results(options.stopFinal);
      if (!options.noEnd) this.onend?.();
    }
    abort() { env.aborts++; if (options.cleanupThrows) throw Error('Private abort details'); }
  }
  if (!options.missingAvailable) Speech.available = args => {
    env.events.push('available'); env.availability.push(args);
    if (options.availableError) throw Error('Private availability');
    return options.available || Promise.resolve(options.status || 'available');
  };
  Speech.install = () => assert.fail('never download or install a language pack');
  class Audio {
    constructor() { env.contexts.push(this); this.destination = { speakers: true }; }
    resume() { env.events.push('resume'); if (options.resumeError) throw Error('Private resume'); return options.resume || Promise.resolve(); }
    decodeAudioData(buffer) {
      env.events.push('decode'); env.decoded.push(new Uint8Array(buffer).slice());
      if (options.decodeError) return Promise.reject(Error('Private codec bytes'));
      return options.decode || Promise.resolve({ duration: options.duration === undefined ? 20.25 : options.duration });
    }
    createMediaStreamDestination() { return destination; }
    createBufferSource() { return source; }
    close() { env.closes++; return options.cleanupThrows ? Promise.reject(Error('Private close')) : Promise.resolve(); }
  }
  install('SpeechRecognition', options.missingSpeech ? undefined : Speech);
  install('AudioContext', options.missingAudio ? undefined : Audio);
  const forbid = () => assert.fail('never request microphone or network');
  install('navigator', { language: options.language === undefined ? 'fr-CA' : options.language,
    mediaDevices: { getUserMedia: forbid }, getUserMedia: forbid });
  install('fetch', forbid);
  install('setTimeout', (fn, ms) => { const id = ++nextTimer; env.timers.set(id, { fn, ms }); return id; });
  install('clearTimeout', id => env.timers.delete(id));
  env.results = (parts, final = true) => {
    const results = parts.map(value => ({ isFinal: typeof value === 'string' ? final : value.final,
      0: { transcript: typeof value === 'string' ? value : value.text } }));
    env.recognizers[0].onresult?.({ results, resultIndex: 0 });
  };
  env.end = () => source.onended?.();
  env.timeout = () => { for (const { fn } of Array.from(env.timers.values())) fn(); };
  return env;
}

function cleaned(env, { source = true, track = true, recognition = true } = {}) {
  assert.equal(env.timers.size, 0);
  assert.equal(env.closes, env.contexts.length);
  if (source) {
    assert.equal(env.source.onended, null);
    assert.equal(env.sourceStops, 1);
    assert.equal(env.sourceDisconnects, 1);
  }
  if (track) {
    assert.equal(env.trackStops, 1);
    assert.equal(env.destinationDisconnects, 1);
  }
  if (recognition) {
    assert.equal(env.aborts, 1);
    for (const key of ['onstart', 'onresult', 'onend', 'onerror']) assert.equal(env.recognizers[0][key], null);
  }
}

test('only named API decodes exact Opus bytes and feeds local recognition once without playback or item mutation', async t => {
  assert.deepEqual(Object.keys(api), ['transcribeMemo']);
  const env = browser(t), item = memo(), original = JSON.stringify(item);
  const run = transcribeMemo(item, new AbortController().signal);
  assert.deepEqual(env.events, ['resume'], 'resume occurs in the initiating gesture before any await');
  await flush();
  assert.deepEqual(env.availability, [{ langs: ['fr-CA'], processLocally: true }]);
  assert.equal(env.recognizers[0].lang, 'fr-CA');
  assert.deepEqual(env.decoded, [bytes]);
  assert.equal(env.source.buffer.duration, 20.25);
  assert.equal(env.sourceStarts, 1);
  assert.equal(env.starts.length, 1);
  assert.equal(env.timers.size, 1);
  assert.equal(Array.from(env.timers.values())[0].ms, 45000);
  env.results(['  Move left  ']);
  env.results(['Move left', { text: 'ignored interim', final: false }]);
  env.results(['Move left', 'then up']);
  env.results(['Move left', 'then up']);
  env.end();
  assert.equal(await run, 'Move left then up');
  assert.equal(env.stops, 1);
  assert.equal(JSON.stringify(item), original);
  cleaned(env);
});

test('Ogg, fallback browser language and final results arriving during graceful stop are supported', async t => {
  const env = browser(t, { language: '', stopFinal: ['go', 'go'] });
  const run = transcribeMemo(memo('ogg'));
  await flush();
  assert.deepEqual(env.availability, [{ langs: ['en-US'], processLocally: true }]);
  assert.equal(env.recognizers[0].lang, 'en-US');
  env.end();
  assert.equal(await run, 'go go', 'distinct repeated speech is not removed');
  cleaned(env);
});

test('missing APIs, local-only property and readback fail closed before any recognition start', async t => {
  for (const option of ['missingSpeech', 'missingAudio', 'missingAvailable', 'missingLocal', 'ignoreLocal', 'localThrows']) {
    await t.test(option, async sub => {
      const env = browser(sub, { [option]: true });
      await assert.rejects(transcribeMemo(memo()), /does not support on-device/);
      assert.equal(env.starts.length, 0);
      assert.equal(env.contexts.length, 0);
      assert.equal(env.timers.size, 0);
    });
  }
});

test('only an already installed local language is accepted without language pack downloads', async t => {
  for (const status of ['downloadable', 'downloading', 'unavailable', true, 'AVAILABLE']) {
    await t.test(String(status), async sub => {
      const env = browser(sub, { status });
      await assert.rejects(transcribeMemo(memo()), /language is not available/);
      assert.deepEqual(env.availability, [{ langs: ['fr-CA'], processLocally: true }]);
      assert.equal(env.starts.length, 0);
      cleaned(env, { source: false, track: false, recognition: false });
    });
  }
});

test('malformed, noncanonical, wrong-source and oversized memo data reject before audio access', async t => {
  const env = browser(t);
  for (const item of [null, {}, { ...memo(), source: 'manual' }, { ...memo(), data: 'https://private.example/memo.opus' },
    { ...memo(), data: 'data:audio/wav;base64,TQ==' }, { ...memo(), data: 'data:audio/opus;base64,TR==' },
    { ...memo(), data: 'data:audio/opus;base64,TQ' }, { ...memo(), data: 'data:audio/opus;base64,-_8=' },
    { ...memo(), data: 'data:audio/opus;base64,T Q==' }, { ...memo(), data: 'data:audio/opus;base64,' },
    memo('opus', Buffer.alloc(131073))]) await assert.rejects(transcribeMemo(item), /valid watch memo/);
  assert.equal(env.contexts.length, 0);
  assert.equal(env.availability.length, 0);
  const run = transcribeMemo(memo('opus', Buffer.alloc(131072)));
  await flush(); env.results(['Boundary']); env.end();
  assert.equal(await run, 'Boundary');
  assert.equal(env.decoded[0].length, 131072);
  cleaned(env);
});

test('decoder failures and invalid or overlong decoded durations expose only fixed safe messages', async t => {
  for (const options of [{ name: 'decode error', decodeError: true },
    ...[0, -1, NaN, Infinity, 21.001, undefined].map(duration => ({ name: String(duration), decode: Promise.resolve({ duration }) }))]) {
    await t.test(options.name, async sub => {
      const env = browser(sub, options);
      await assert.rejects(transcribeMemo(memo()), error => error instanceof Error && /codec|21 seconds/.test(error.message) && !/Private/.test(error.message));
      assert.equal(env.starts.length, 0);
      cleaned(env, { source: false, track: false, recognition: false });
    });
  }
});

test('abort before setup or during resume, availability, decode and recognition releases owned resources', async t => {
  for (const stage of ['before', 'resume', 'available', 'decode', 'recognition']) {
    await t.test(stage, async sub => {
      const pending = deferred(), controller = new AbortController();
      const env = browser(sub, stage === 'recognition' || stage === 'before' ? {} : { [stage]: pending.promise });
      if (stage === 'before') controller.abort('Private abort reason');
      const run = transcribeMemo(memo(), controller.signal);
      const rejected = assert.rejects(run, error => error instanceof Error && error.message === 'Local transcription was cancelled.');
      await flush();
      controller.abort('Private abort reason');
      await rejected;
      assert.equal(env.timers.size, 0);
      assert.equal(env.closes, env.contexts.length);
      assert.equal(env.starts.length, stage === 'recognition' ? 1 : 0);
      if (stage === 'recognition') cleaned(env);
      pending.resolve(stage === 'available' ? 'available' : { duration: 1 });
      await flush();
      assert.equal(env.starts.length, stage === 'recognition' ? 1 : 0, 'late operations cannot restart a cancelled owner');
    });
  }
});

test('one total timeout bounds every async stage and recognition even after source ended', async t => {
  for (const stage of ['resume', 'available', 'decode', 'recognition', 'stopping']) {
    await t.test(stage, async sub => {
      const pending = deferred();
      const env = browser(sub, ['resume', 'available', 'decode'].includes(stage) ? { [stage]: pending.promise } : { noEnd: true });
      const run = transcribeMemo(memo());
      const rejected = assert.rejects(run, /timed out/);
      await flush();
      if (stage === 'stopping') env.end();
      env.timeout(); await rejected;
      assert.equal(env.closes, 1);
      assert.equal(env.timers.size, 0);
      if (stage === 'recognition' || stage === 'stopping') cleaned(env);
      pending.resolve(stage === 'available' ? 'available' : { duration: 1 });
      await flush();
    });
  }
});

test('source waits for recognition start and repeated start events do not replay audio', async t => {
  const env = browser(t, { delayStart: true });
  const run = transcribeMemo(memo()); await flush();
  assert.equal(env.sourceStarts, 0);
  env.recognizers[0].onstart(); env.recognizers[0].onstart();
  assert.equal(env.sourceStarts, 1);
  env.results(['Ready']); env.end(); assert.equal(await run, 'Ready'); cleaned(env);
});

test('empty, excessive, early-ended and recognition errors reject safely and always clean up', async t => {
  for (const failure of ['empty', 'long', 'joined', 'utf16', 'error', 'early']) {
    await t.test(failure, async sub => {
      const env = browser(sub), run = transcribeMemo(memo());
      const rejected = assert.rejects(run, error => error instanceof Error && !/Private|SECRET/.test(error.message));
      await flush();
      if (failure === 'long') env.results(['SECRET' + 'x'.repeat(2000)]);
      if (failure === 'joined') env.results(['x'.repeat(1000), 'y'.repeat(1000)]);
      if (failure === 'utf16') env.results(['🧗'.repeat(1001)]);
      if (failure === 'error') env.recognizers[0].onerror({ message: 'Private audio', error: 'SECRET' });
      if (failure === 'early') { env.results(['Partial private speech']); env.recognizers[0].onend(); }
      if (failure === 'empty') { env.results([{ text: 'Only interim', final: false }]); env.end(); }
      await rejected; cleaned(env);
    });
  }
});

test('exact transcript limit accepts 2,000 UTF-16 units and cleanup failures never expose details', async t => {
  const env = browser(t, { cleanupThrows: true, duration: 21 }), run = transcribeMemo(memo());
  await flush(); const text = '🧗'.repeat(1000); env.results([text]); env.end();
  assert.equal(await run, text); cleaned(env);
});

test('synchronous browser failures stay safe and cannot fall back to microphone recognition', async t => {
  for (const option of ['resumeError', 'availableError', 'startError', 'sourceError', 'stopError', 'noTrack']) {
    await t.test(option, async sub => {
      const env = browser(sub, { [option]: true }), run = transcribeMemo(memo());
      const rejected = assert.rejects(run, error => error instanceof Error && !/Private/.test(error.message));
      await flush();
      if (option === 'stopError') { env.results(['Safe']); env.end(); }
      await rejected;
      assert.equal(env.timers.size, 0);
      assert.equal(env.closes, 1);
      assert.ok(env.starts.every(args => args.length === 1 && args[0] === env.track));
      if (['startError', 'sourceError', 'stopError'].includes(option)) cleaned(env);
      if (option === 'noTrack') assert.equal(env.trackStops, 1);
    });
  }
});


test('non-audio or ended tracks fail before start and still release destination resources', async t => {
  for (const options of [{ trackKind: 'video' }, { trackState: 'ended' }]) {
    await t.test(JSON.stringify(options), async sub => {
      const env = browser(sub, options);
      await assert.rejects(transcribeMemo(memo()), /Audio could not be prepared/);
      assert.equal(env.starts.length, 0);
      cleaned(env, { source: false, recognition: false });
    });
  }
});

test('settled owners detach abort and native handlers so late callbacks cannot restart or alter results', async t => {
  const env = browser(t), controller = new AbortController();
  const run = transcribeMemo(memo(), controller.signal);
  await flush();
  const recognition = env.recognizers[0];
  const late = [recognition.onstart, recognition.onerror, recognition.onend, env.source.onended];
  const result = recognition.onresult;
  env.results(['Original']); env.end();
  assert.equal(await run, 'Original');
  const before = [env.starts.length, env.sourceStarts, env.stops, env.aborts, env.closes];
  controller.abort('Private late reason');
  for (const callback of late) callback();
  result({ results: [{ isFinal: true, 0: { transcript: 'Private late transcript' } }] });
  await flush();
  assert.deepEqual([env.starts.length, env.sourceStarts, env.stops, env.aborts, env.closes], before);
  cleaned(env);
});
