import { catalogueAccessKey, catalogueAccessStatusKey, readStoredCatalogueCredentials, writeStoredCatalogueCredentials } from '../common/catalogue-access.js';

let catalogueDraft = null;
export function resetCatalogueAccessDraft() {
  catalogueDraft = null;
}
export function catalogueAccessView(storage) {
  const text = value => Text({ style: { color: '#b7cbd3', fontSize: '14px' } }, [value]);
  const button = (label, onClick) => Button({ label, color: 'primary', onClick });
  const raw = storage.getItem(catalogueAccessKey);
  const saved = readStoredCatalogueCredentials(storage);
  const current = () => storage.getItem(catalogueAccessKey) === raw;
  const status = message => storage.setItem(catalogueAccessStatusKey, message);
  if (catalogueDraft?.storage !== storage || catalogueDraft.raw !== raw) {
    catalogueDraft = { storage, raw, kayaToken: '', theCragKey: '', theCragCookie: '', theCragMode: saved.theCragMode };
  }
  const draft = catalogueDraft;
  const modeLabel = mode => ({ web: 'Website', api: 'Application API', both: 'Both' })[mode];
  const children = [
    text('Optional catalogue access for phone searches. Secrets stay in local phone settings storage, not Keychain.'),
    text('Zepp fetch may follow redirects. Crux still refuses to attach these secrets to any other host.'),
    text('KAYA works anonymously. A raw token is optional.')
  ];
  const secretField = (field, label) => {
    const savedValue = saved[field];
    children.push(
      text(savedValue ? `${label} saved.` : `No ${label} saved.`),
      TextInput({ label: savedValue ? `Replacement ${label}` : label, value: '', onChange: value => {
        if (current() && catalogueDraft === draft) draft[field] = String(value).trim();
      } }),
      button(savedValue ? `Replace ${label}` : `Save ${label}`, () => {
        if (!current() || catalogueDraft !== draft) return;
        if (!draft[field]) return status(`Enter a ${label}.`);
        try {
          writeStoredCatalogueCredentials(storage, { ...saved, [field]: draft[field], theCragMode: saved.theCragMode });
          catalogueDraft = null;
          status(`${label} saved.`);
        } catch (error) { status(error.message || `Enter a valid ${label}.`); }
      })
    );
    if (savedValue) children.push(button(`Clear ${label}`, () => {
      if (!current()) return;
      const next = { ...saved, theCragMode: saved.theCragMode };
      delete next[field];
      if (field === 'theCragKey' && ['api', 'both'].includes(saved.theCragMode)) next.theCragMode = 'web';
      writeStoredCatalogueCredentials(storage, next);
      catalogueDraft = null;
      status(field === 'theCragKey' && ['api', 'both'].includes(saved.theCragMode) ? `${label} cleared. Website mode is selected.` : `${label} cleared.`);
    }));
  };
  secretField('kayaToken', 'KAYA token');
  children.push(
    text('theCrag Website uses an optional authorized session cookie. Application API needs an approved application key, not a personal logbook key.'),
    text('Current theCrag mode · ' + modeLabel(saved.theCragMode)),
    button(draft.theCragMode === 'web' ? 'Use theCrag Website' : 'Select theCrag Website', () => {
      if (current() && catalogueDraft === draft) draft.theCragMode = 'web';
    }),
    button(draft.theCragMode === 'api' ? 'Use theCrag Application API' : 'Select theCrag Application API', () => {
      if (current() && catalogueDraft === draft) draft.theCragMode = 'api';
    }),
    button(draft.theCragMode === 'both' ? 'Use Both' : 'Select Both', () => {
      if (current() && catalogueDraft === draft) draft.theCragMode = 'both';
    }),
    button('Save theCrag mode', () => {
      if (!current() || catalogueDraft !== draft) return;
      if (['api', 'both'].includes(draft.theCragMode) && !saved.theCragKey) return status(`${modeLabel(draft.theCragMode)} needs an approved theCrag application key. Website mode stays available without a key.`);
      writeStoredCatalogueCredentials(storage, { ...saved, theCragMode: draft.theCragMode });
      catalogueDraft = null;
      status('theCrag mode saved.');
    })
  );
  secretField('theCragCookie', 'theCrag session cookie');
  secretField('theCragKey', 'theCrag application key');
  const message = storage.getItem(catalogueAccessStatusKey);
  if (message) children.push(text(message));
  if (raw) children.push(button('Clear catalogue access', () => {
    if (!current()) return;
    catalogueDraft = null;
    if (typeof storage.removeItem === 'function') storage.removeItem(catalogueAccessKey);
    else storage.setItem(catalogueAccessKey, '');
    status('Catalogue access cleared.');
  }));
  return View({ style: { marginTop: '18px' } }, children);
}
