// Garmin creates a TextEncoder as soon as the SDK loads. Zepp's side service
// already provides the UTF-8 Buffer implementation used by ZML messaging.
if (typeof TextEncoder === 'undefined') {
  globalThis.TextEncoder = class {
    encode(text = '') { return Buffer.from(text, 'utf-8'); }
  };
}
