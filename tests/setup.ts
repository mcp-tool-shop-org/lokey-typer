// Node 25+ exposes an experimental global `localStorage` getter that resolves to `undefined`
// unless `--localstorage-file` is passed, preventing jsdom from populating it automatically.
// Install an in-memory Storage shim only when `window` exists and `localStorage` is undefined.
if (typeof window !== 'undefined' && typeof globalThis.localStorage === 'undefined') {
  const store = new Map<string, string>()
  const memoryStorage: Storage = {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null
    },
    key(index: number) {
      return [...store.keys()][index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, String(value))
    },
  }
  Object.defineProperty(globalThis, 'localStorage', {
    value: memoryStorage,
    configurable: true,
    writable: true,
  })
}
