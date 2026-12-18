// Persistent storage for downloaded LAS/LAZ files.
// Files live in the browser's Origin Private File System (OPFS) on this
// device, under lidar/<project folder>/<file>. The registry (lidar/registry.json)
// records every file, its project, size, integrity and whether it was loaded,
// so datasets are restored after a refresh or when the project is reopened.
// A web page cannot write to arbitrary disk paths; "Save copy to computer"
// uses the browser's save dialog for that.

import { useSyncExternalStore } from "react";
import type { DatasetMeta } from "./store";

export interface StoredLidar {
  id: string;
  projectKey: string; folder: string;
  url: string; downloadedFrom: string | null;
  name: string; storedName: string; ext: string;
  expectedBytes: number | null; sizeBytes: number;
  source: string; meta: DatasetMeta;
  status: "partial" | "stored" | "missing";
  integrity: "verified" | "unverified" | "failed";
  integrityNote?: string;
  verifiedAt: number | null; completedAt: number | null; createdAt: number;
  crs?: string | null; verticalDatum?: string | null; classCodes?: number[];
  processing: "not loaded" | "loaded" | "failed";
  autoLoad: boolean;
  rangeOk?: boolean | null;
}

const ROOT = "lidar";
let reg: StoredLidar[] = [];
let ready: Promise<void> | null = null;
let persisted: boolean | null = null;
const subs = new Set<() => void>();
const emit = () => { reg = [...reg]; subs.forEach((f) => f()); };

export const opfsSupported = () => typeof navigator !== "undefined" && !!navigator.storage?.getDirectory;
export const safeName = (s: string) => s.replace(/[\\/]+/g, "_").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "").slice(0, 180) || "dataset.laz";
export const projectFolder = (key: string | null) => (key ? `project_${safeName(key)}` : "unsaved_design");
export const displayPath = (e: Pick<StoredLidar, "folder" | "storedName">) => `Browser storage (this device) › lidar/${e.folder}/${e.storedName}`;
export const storageRootLabel = "Browser storage on this device › lidar/";

async function dir(path: string[], create = true) {
  let d = await navigator.storage.getDirectory();
  for (const p of path) d = await d.getDirectoryHandle(p, { create });
  return d;
}
async function writeRegistry() {
  const d = await dir([ROOT]);
  const h = await d.getFileHandle("registry.json", { create: true });
  const w = await h.createWritable();
  await w.write(JSON.stringify(reg)); await w.close();
}
let saving = Promise.resolve();
const persist = () => { saving = saving.then(writeRegistry).catch((e) => console.error("lidar registry save failed", e)); return saving; };

export function loadRegistry() {
  if (!opfsSupported()) return Promise.resolve();
  ready ??= (async () => {
    try {
      const d = await dir([ROOT]);
      const h = await d.getFileHandle("registry.json", { create: true });
      const t = await (await h.getFile()).text();
      reg = t ? (JSON.parse(t) as StoredLidar[]) : [];
    } catch (e) { console.error("lidar registry read failed", e); reg = []; }
    try { persisted = (await navigator.storage.persist?.()) ?? null; } catch { persisted = null; }
    emit();
  })();
  return ready;
}

export function useStoredLidar() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => reg, () => reg);
}
export const getRegistry = () => reg;
export const isPersisted = () => persisted;
export const getEntry = (id: string) => reg.find((e) => e.id === id);
export const findStored = (url: string, projectKey: string) => reg.find((e) => e.url === url && e.projectKey === projectKey && e.status === "stored");
export const findPartial = (url: string, projectKey: string) => reg.find((e) => e.url === url && e.projectKey === projectKey && e.status === "partial");

export async function updateEntry(id: string, p: Partial<StoredLidar>) {
  reg = reg.map((e) => (e.id === id ? { ...e, ...p } : e)); emit(); await persist();
}

/** New registry entry for a download; never overwrites another dataset's file. */
export async function createEntry(init: Omit<StoredLidar, "id" | "folder" | "storedName" | "ext" | "status" | "integrity" | "verifiedAt" | "completedAt" | "createdAt" | "processing" | "autoLoad" | "sizeBytes">) {
  await loadRegistry();
  const folder = projectFolder(init.projectKey === "unsaved" ? null : init.projectKey);
  const base = safeName(init.url.split("/").pop() || init.name);
  const ext = (base.split(".").pop() ?? "laz").toLowerCase();
  let storedName = base, n = 2;
  while (reg.some((e) => e.folder === folder && e.storedName === storedName)) storedName = base.replace(/(\.[^.]+)?$/, `-${n++}$1`);
  const e: StoredLidar = { ...init, id: `ld-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`, folder, storedName, ext, sizeBytes: 0,
    status: "partial", integrity: "unverified", verifiedAt: null, completedAt: null, createdAt: Date.now(), processing: "not loaded", autoLoad: false };
  reg = [...reg, e]; emit(); await persist();
  return e;
}

async function handle(e: StoredLidar, name: string, create: boolean) {
  return (await dir([ROOT, e.folder], create)).getFileHandle(name, { create });
}
const partName = (e: StoredLidar) => `${e.storedName}.part`;

export async function partialSize(e: StoredLidar) {
  try { return (await (await handle(e, partName(e), false)).getFile()).size; } catch { return 0; }
}

/** Writes download chunks to the partial file, committing every few MB so a refresh keeps the bytes. */
export async function openPartialSink(e: StoredLidar, offset: number) {
  const h = await handle(e, partName(e), true);
  const open = async (at: number, keep: boolean) => {
    const w = await h.createWritable({ keepExistingData: keep });
    if (!keep) await w.truncate(0); else { await w.truncate(at); await w.seek(at); }
    return w;
  };
  let pos = offset; let w = await open(offset, offset > 0); let since = 0;
  return {
    async write(chunk: Uint8Array) {
      await w.write(chunk as unknown as BufferSource); pos += chunk.length; since += chunk.length;
      if (since >= 8 * 1024 * 1024) { await w.close(); w = await open(pos, true); since = 0; await updateEntry(e.id, { sizeBytes: pos }); }
    },
    async close() { try { await w.close(); } catch { /* already closed */ } await updateEntry(e.id, { sizeBytes: pos }); },
  };
}

/** Atomically turns the verified .part file into the final file. */
export async function commitPartial(e: StoredLidar) {
  const d = await dir([ROOT, e.folder]);
  const part = await d.getFileHandle(partName(e));
  const mv = (part as unknown as { move?: (n: string) => Promise<void> }).move;
  if (mv) { await mv.call(part, e.storedName); return; }
  const fin = await d.getFileHandle(e.storedName, { create: true });
  const w = await fin.createWritable();
  await (await part.getFile()).stream().pipeTo(w);
  await d.removeEntry(partName(e));
}

export async function storedFile(e: StoredLidar): Promise<File | null> {
  try { const f = await (await handle(e, e.storedName, false)).getFile(); return new File([f], e.storedName, { type: "application/octet-stream" }); } catch { return null; }
}

/** Checks the stored file exists, has the recorded size and a LAS header. */
export async function verifyStored(e: StoredLidar) {
  const f = await storedFile(e);
  if (!f) { await updateEntry(e.id, { status: "missing", integrity: "failed", integrityNote: "Stored file not found on this device.", verifiedAt: Date.now() }); return false; }
  const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
  const sig = String.fromCharCode(...head) === "LASF";
  const sizeOk = e.expectedBytes == null || f.size === e.expectedBytes;
  const ok = sig && sizeOk;
  const note = !sig ? "Missing LASF signature." : !sizeOk ? `Size ${f.size.toLocaleString()} bytes, expected ${e.expectedBytes!.toLocaleString()}.` : `LASF signature and ${f.size.toLocaleString()} bytes verified.`;
  await updateEntry(e.id, { status: "stored", sizeBytes: f.size, integrity: ok ? "verified" : "failed", integrityNote: note, verifiedAt: Date.now() });
  return ok;
}

/** Permanently deletes the stored file (and any partial file) and its registry entry. */
export async function deleteStored(id: string) {
  const e = getEntry(id); if (!e) return;
  try { const d = await dir([ROOT, e.folder], false); for (const n of [e.storedName, partName(e)]) await d.removeEntry(n).catch(() => {}); } catch { /* folder gone */ }
  reg = reg.filter((x) => x.id !== id); emit(); await persist();
}

/** Lets the user save a copy anywhere on their computer via the browser's save dialog. */
export async function saveCopyToComputer(e: StoredLidar) {
  const f = await storedFile(e); if (!f) throw new Error("Stored file not found.");
  const picker = (window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
  if (picker) {
    const h = await picker({ suggestedName: e.storedName });
    const w = await (h as unknown as { createWritable: () => Promise<FileSystemWritableFileStream> }).createWritable();
    await f.stream().pipeTo(w); return;
  }
  const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = e.storedName; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export async function storageEstimate() {
  try { const est = await navigator.storage.estimate(); return { used: est.usage ?? null, quota: est.quota ?? null }; } catch { return { used: null, quota: null }; }
}
