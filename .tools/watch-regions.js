// QuickJS lacks Intl. The catalogue builds English region aliases at import time.
import english from 'i18n-iso-countries/langs/en.json' with { type: 'json' };

if (!globalThis.Intl?.DisplayNames) {
  globalThis.Intl ??= {};
  globalThis.Intl.DisplayNames = class {
    of(code) {
      const name = english.countries[code];
      return Array.isArray(name) ? name[0] : name;
    }
  };
}
