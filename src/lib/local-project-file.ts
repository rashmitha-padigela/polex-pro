/**
 * Local project file support for the Pole Designer.
 *
 * A project is saved to the user's own computer as a single `.psi` file
 * (JSON inside). We use the File System Access API when the browser exposes it
 * so the user picks a real folder and later saves write back to that same file
 * without prompting again. Browsers without the API fall back to a download
 * and a file input.
 */

export const LOCAL_FILE_EXT = ".psi";
/** Legacy extension still accepted when opening older saved files. */
export const LEGACY_FILE_EXT = ".poleproj";
export const LOCAL_FILE_FORMAT = "poleshight-pole-project";
export const LOCAL_FILE_VERSION = 1;
/** sessionStorage key used to hand a project from an extension to the Pole Designer. */
export const PENDING_PROJECT_KEY = "poleshight:pending-project";

export type LocalProjectPayload = {
  mode?: "pole" | "tower";
  poles: unknown[];
  spans: unknown[];
  planFeatures?: unknown[];
  crs?: string;
  nescDistrict?: string;
  findings?: unknown[];
  exportAudit?: import('./plscadd/export-audit').AuditSession | null;
};

export type LocalProjectFile = {
  format: typeof LOCAL_FILE_FORMAT;
  formatVersion: number;
  app: string;
  projectName?: string;
  savedAt: string;
  design: LocalProjectPayload;
};

type PickerWindow = Window & {
  showSaveFilePicker?: (opts: unknown) => Promise<FileSystemFileHandleLike>;
  showOpenFilePicker?: (opts: unknown) => Promise<FileSystemFileHandleLike[]>;
};

export type FileSystemFileHandleLike = {
  name: string;
  createWritable: () => Promise<{ write: (data: string | Blob) => Promise<void>; close: () => Promise<void> }>;
  getFile: () => Promise<File>;
};

function inIframe(): boolean {
  try { return window.self !== window.top; } catch { return true; }
}

export function supportsLocalFilePicker(): boolean {
  return typeof window !== "undefined" && !inIframe() && typeof (window as PickerWindow).showSaveFilePicker === "function";
}

function sanitizeName(name: string): string {
  const base = (name || "pole-project").trim().replace(/[^\w\-. ]+/g, "-").replace(/\s+/g, "-");
  return base.length ? base : "pole-project";
}

export function buildLocalProjectFile(design: LocalProjectPayload, projectName?: string): LocalProjectFile {
  return {
    format: LOCAL_FILE_FORMAT,
    formatVersion: LOCAL_FILE_VERSION,
    app: "Poleshight AI",
    projectName,
    savedAt: new Date().toISOString(),
    design,
  };
}

const PICKER_OPTS = {
  suggestedName: "pole-project" + LOCAL_FILE_EXT,
  types: [
    {
      description: "Poleshight Pole Project",
      accept: { "application/json": [LOCAL_FILE_EXT, LEGACY_FILE_EXT, ".json"] },
    },
  ],
};

/** True when the user dismissed the OS dialog — callers stay silent. */
export function isAbortError(e: unknown): boolean {
  return e instanceof DOMException ? e.name === "AbortError" : (e as { name?: string })?.name === "AbortError";
}

const LAST_DB = "poleshight-local-file";
const LAST_STORE = "handles";
const LAST_KEY = "last-save-location";
const PICKER_ID = "poleshight-save-as";

function openLastDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(LAST_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(LAST_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadLastHandle(): Promise<FileSystemFileHandleLike | null> {
  try {
    const db = await openLastDb();
    return await new Promise((resolve) => {
      const r = db.transaction(LAST_STORE).objectStore(LAST_STORE).get(LAST_KEY);
      r.onsuccess = () => resolve((r.result as FileSystemFileHandleLike) ?? null);
      r.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/** Remember the folder of the most recent save so Save As reopens there. */
export async function rememberSaveHandle(handle: FileSystemFileHandleLike): Promise<void> {
  try {
    const db = await openLastDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(LAST_STORE, "readwrite");
      tx.objectStore(LAST_STORE).put(handle, LAST_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* persistence is best-effort */
  }
}

/** Ask the OS where to save, opening in the last-used folder. Returns the handle for later saves. */
export async function pickSaveHandle(projectName?: string): Promise<FileSystemFileHandleLike | null> {
  const w = window as PickerWindow;
  if (!supportsLocalFilePicker() || !w.showSaveFilePicker) return null;
  const last = await loadLastHandle();
  const opts: Record<string, unknown> = {
    ...PICKER_OPTS,
    id: PICKER_ID,
    suggestedName: sanitizeName(projectName ?? "pole-project") + LOCAL_FILE_EXT,
  };
  if (last) opts.startIn = last;
  let handle: FileSystemFileHandleLike;
  try {
    handle = await w.showSaveFilePicker(opts);
  } catch (e) {
    if (isAbortError(e) || !last) throw e;
    // Stored location no longer usable — retry with the browser's own remembered folder.
    delete opts.startIn;
    handle = await w.showSaveFilePicker(opts);
  }
  void rememberSaveHandle(handle);
  return handle;
}

export async function writeToHandle(handle: FileSystemFileHandleLike, file: LocalProjectFile): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(JSON.stringify(file, null, 2));
  await writable.close();
}

/** Fallback for browsers without the picker: a plain download. */
export function downloadProjectFile(file: LocalProjectFile, projectName?: string): string {
  const name = sanitizeName(projectName ?? "pole-project") + LOCAL_FILE_EXT;
  const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
  return name;
}

/** Let the user pick a saved project file from their computer. */
export async function pickOpenFile(): Promise<{ file: File; handle: FileSystemFileHandleLike | null } | null> {
  const w = window as PickerWindow;
  if (!inIframe() && w.showOpenFilePicker) {
    const last = await loadLastHandle();
    const openOpts: Record<string, unknown> = { multiple: false, types: PICKER_OPTS.types, id: PICKER_ID };
    if (last) openOpts.startIn = last;
    let handles: FileSystemFileHandleLike[];
    try {
      handles = await w.showOpenFilePicker(openOpts);
    } catch (e) {
      if (isAbortError(e) || !last) throw e;
      delete openOpts.startIn;
      handles = await w.showOpenFilePicker(openOpts);
    }
    const [handle] = handles;
    void (handle && rememberSaveHandle(handle));
    if (!handle) return null;
    return { file: await handle.getFile(), handle };
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = `${LOCAL_FILE_EXT},${LEGACY_FILE_EXT},.json,application/json`;
    input.onchange = () => {
      const f = input.files?.[0];
      resolve(f ? { file: f, handle: null } : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export class LocalProjectFileError extends Error {}

/** Parse and validate a saved project file. Never invents missing values. */
export function parseLocalProjectFile(text: string): LocalProjectFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new LocalProjectFileError("That file isn't a saved pole project — it couldn't be read.");
  }
  const obj = raw as Partial<LocalProjectFile> & { poles?: unknown[]; spans?: unknown[] };
  // Accept both the wrapped project file and a bare design payload (older JSON exports).
  const design = (obj.design ?? (Array.isArray(obj.poles) ? { poles: obj.poles, spans: obj.spans ?? [] } : null)) as
    | LocalProjectPayload
    | null;
  if (!design || !Array.isArray(design.poles)) {
    throw new LocalProjectFileError("No poles were found in that file.");
  }
  if (obj.format && obj.format !== LOCAL_FILE_FORMAT) {
    throw new LocalProjectFileError("That file was made by a different app.");
  }
  if (typeof obj.formatVersion === "number" && obj.formatVersion > LOCAL_FILE_VERSION) {
    throw new LocalProjectFileError("That file was saved by a newer version of Poleshight AI.");
  }
  return {
    format: LOCAL_FILE_FORMAT,
    formatVersion: typeof obj.formatVersion === "number" ? obj.formatVersion : LOCAL_FILE_VERSION,
    app: obj.app ?? "Poleshight AI",
    projectName: obj.projectName,
    savedAt: obj.savedAt ?? new Date().toISOString(),
    design: {
      ...design,
      spans: Array.isArray(design.spans) ? design.spans : [],
      planFeatures: Array.isArray(design.planFeatures) ? design.planFeatures : [],
    },
  };
}
