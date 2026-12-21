// Only explicit IDs and provider-declared references can identify a tick.
export function catalogueIdentity(value) {
  if (!value || typeof value !== 'object') return;
  const ids = {};
  const add = (provider, id) => {
    if (typeof id !== 'string') return;
    if (provider === 'openbeta' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) ids.openbeta = id;
    if (provider === 'mountain-project' && /^[0-9]{1,16}$/.test(id)) ids.mountainProject = id;
  };
  if (Array.isArray(value.references)) {
    for (const ref of value.references) if (ref) add(ref.providerId, ref.externalId);
  }
  add('openbeta', value.openbeta);
  add('mountain-project', value.mountainProject);
  add(value.providerId, value.externalId);
  return ids.openbeta || ids.mountainProject ? ids : undefined;
}
