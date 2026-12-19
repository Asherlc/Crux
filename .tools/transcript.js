const M = {
  memo: 'Choose a valid watch memo up to 128 KiB for local transcription.',
  local: 'This browser does not support on-device transcription from an audio track.',
  language: 'The browser language is not available for on-device transcription. No language pack was downloaded.',
  audio: 'Audio could not be prepared. Click Transcribe locally again in a supported browser.',
  decode: 'This browser could not decode the watch memo codec. The original memo is still downloadable.',
  duration: 'Local transcription requires a memo lasting more than zero and at most 21 seconds.',
  speech: 'Local transcription could not finish. Browser audio-track recognition may be unsupported.',
  early: 'Local transcription ended before the memo finished. Try again in a supported browser.',
  empty: 'No speech was recognized in this memo.',
  long: 'The local transcript exceeds the 2,000-character limit.',
  abort: 'Local transcription was cancelled.',
  timeout: 'Local transcription timed out. Try again in a supported browser.'
};

function memoBytes(item) {
  try {
    if (!item || item.source !== 'watch memo' || typeof item.data !== 'string' || item.data.length > 174800) throw Error();
    const match = /^data:audio\/(?:opus|ogg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(item.data);
    if (!match || match[1].length % 4) throw Error();
    const binary = atob(match[1]);
    if (!binary.length || binary.length > 131072 || btoa(binary) !== match[1]) throw Error();
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  } catch (_) { throw new Error(M.memo); }
}

export async function transcribeMemo(item, signal) {
  if (signal?.aborted) throw new Error(M.abort);
  const bytes = memoBytes(item);
  const Speech = globalThis.SpeechRecognition, Audio = globalThis.AudioContext;
  if (typeof Speech !== 'function' || typeof Speech.available !== 'function' || typeof Audio !== 'function') throw new Error(M.local);
  let recognition, context, source, destination, timer;
  let finished = false, started = false, sourceStarted = false, sourceEnded = false;
  let failure = null, stage = M.local, transcript = '';
  let resolve, reject;
  const outcome = new Promise((yes, no) => { resolve = yes; reject = no; });
  const fail = message => {
    if (finished) return;
    failure = message;
    finished = true;
    reject(new Error(message));
  };
  const cancel = () => fail(M.abort);
  const wait = promise => Promise.race([promise, outcome]);
  try {
    recognition = new Speech();
    if (!('processLocally' in recognition)) throw Error();
    recognition.processLocally = true;
    if (recognition.processLocally !== true) throw Error();
    const language = typeof globalThis.navigator?.language === 'string' && navigator.language ? navigator.language : 'en-US';
    recognition.lang = language;
    recognition.continuous = true;
    recognition.interimResults = false;
    signal?.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => fail(M.timeout), 45000);
    context = new Audio();
    stage = M.audio;
    // Resume before the first await while the caller's click is still active.
    await wait(context.resume());
    stage = M.language;
    if (await wait(Speech.available({ langs: [language], processLocally: true })) !== 'available') throw Error();
    stage = M.decode;
    const audio = await wait(context.decodeAudioData(bytes.buffer));
    stage = M.duration;
    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0 || audio.duration > 21) throw Error();
    stage = M.audio;
    destination = context.createMediaStreamDestination();
    const track = destination.stream.getAudioTracks()[0];
    if (!track || track.kind !== 'audio' || track.readyState !== 'live') throw Error();
    source = context.createBufferSource();
    source.buffer = audio;
    source.connect(destination);
    recognition.onresult = event => {
      if (finished) return;
      try {
        const results = event.results;
        if (!results || !Number.isInteger(results.length) || results.length > 2000) { fail(M.long); return; }
        let text = '';
        for (let index = 0; index < results.length; index++) {
          if (!results[index].isFinal) continue;
          const part = results[index][0]?.transcript;
          if (typeof part !== 'string') { fail(M.speech); return; }
          if (part.length > 2000) { fail(M.long); return; }
          const clean = part.trim();
          if (text.length + clean.length + (text && clean ? 1 : 0) > 2000) { fail(M.long); return; }
          if (clean) text += (text ? ' ' : '') + clean;
        }
        transcript = text;
      } catch (_) { fail(M.speech); }
    };
    recognition.onerror = () => fail(M.speech);
    recognition.onstart = () => {
      if (finished || sourceStarted) return;
      sourceStarted = true;
      try { source.start(); } catch (_) { fail(M.audio); }
    };
    source.onended = () => {
      if (finished) return;
      sourceEnded = true;
      try { recognition.stop(); } catch (_) { fail(M.speech); }
    };
    recognition.onend = () => {
      if (finished) return;
      if (!sourceEnded) { fail(M.early); return; }
      if (!transcript) { fail(M.empty); return; }
      finished = true;
      resolve(transcript);
    };
    stage = M.speech;
    started = true;
    recognition.start(track);
    return await outcome;
  } catch (_) {
    throw new Error(failure || stage);
  } finally {
    finished = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    if (recognition) {
      recognition.onstart = recognition.onresult = recognition.onerror = recognition.onend = null;
      if (started) { try { recognition.abort(); } catch (_) {} }
    }
    if (source) {
      source.onended = null;
      try { source.stop(); } catch (_) {}
      try { source.disconnect(); } catch (_) {}
    }
    try { destination?.stream.getTracks().forEach(track => track.stop()); } catch (_) {}
    try { destination?.disconnect(); } catch (_) {}
    try { context?.close()?.catch(() => {}); } catch (_) {}
  }
}
