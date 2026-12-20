// Shared phone operations expect a key/value store. Each bridge call edits one document.
export function memory(raw) {
  let value = raw || '[]';
  return {
    getItem: () => value,
    setItem: (_, next) => { value = next; },
    removeItem: () => { value = null; },
    get value() { return value; }
  };
}
