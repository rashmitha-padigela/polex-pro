// Local persistence for installed extensions (IndexedDB, per browser).
import type { Extension } from "./format";

const DB = "poleshight-extensions", STORE = "extensions";

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "manifest.extensionId" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
export const listExtensions = () => tx<Extension[]>("readonly", (s) => s.getAll() as IDBRequest<Extension[]>)
  .then((l) => l.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name)));
export const getExtension = (id: string) => tx<Extension | undefined>("readonly", (s) => s.get(id) as IDBRequest<Extension | undefined>);
export const saveExtension = (e: Extension) => tx("readwrite", (s) => s.put(structuredClone(e)));
export const deleteExtension = (id: string) => tx("readwrite", (s) => s.delete(id));
