// Garmin's FIT SDK needs TextEncoder; QuickJS does not provide it.
if (typeof TextEncoder === 'undefined') {
  globalThis.TextEncoder = class {
    encode(text = '') {
      const value = String(text);
      const input = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
      const bytes = encodeURIComponent(input).replace(/%([0-9A-F]{2})/g,
        (_, hex) => String.fromCharCode(parseInt(hex, 16)));
      return Uint8Array.from(bytes, character => character.charCodeAt(0));
    }
  };
}
