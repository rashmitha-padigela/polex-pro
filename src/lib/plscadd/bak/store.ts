// Keeps imported backup archives (verbatim bytes) in browser IndexedDB so the
// export can repack the untouched originals; too large for design saves.
const DB = "polex-bak", STORE = "archives";
function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => { const r = fn(db.transaction(STORE, mode).objectStore(STORE)); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
export const saveBakSource = (id: string, bytes: Uint8Array, name: string) => tx("readwrite", (s) => s.put({ bytes, name }, id));
export const loadBakSource = (id: string) => tx<{ bytes: Uint8Array; name: string } | undefined>("readonly", (s) => s.get(id));
