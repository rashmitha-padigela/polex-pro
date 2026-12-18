// Real LiDAR download manager: byte-accurate progress from the response stream,
// stall detection with bounded automatic retry, pause/resume via HTTP Range,
// cancel, then a verified save to persistent browser storage (lidar-storage)
// and hand-off to the Point Cloud Manager. Lives outside React so downloads
// keep running when the dialog closes; partial bytes survive a page refresh.

import { useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import { addPointCloudFile, getPointCloudState, removeDataset, type DatasetMeta } from "./store";
import { parseCrsText } from "./geo";
import {
  commitPartial, createEntry, getRegistry, deleteStored, displayPath, findPartial, findStored, getEntry, loadRegistry, openPartialSink,
  opfsSupported, partialSize, storedFile, updateEntry, verifyStored, type StoredLidar,
} from "./lidar-storage";

export type DlStatus = "waiting" | "preparing" | "connecting" | "downloading" | "stalled" | "retrying" | "paused" | "validating" | "saving" | "processing" | "completed" | "cancelled" | "failed";
export type StageState = "pending" | "active" | "done" | "failed" | "skipped";
export interface Stage { id: "download" | "validate" | "save" | "read" | "classify" | "ground" | "coords"; label: string; state: StageState; progress: number | null; note?: string }

export interface DlJob {
  id: string; name: string; source: string; url: string; meta: DatasetMeta;
  status: DlStatus; got: number; total: number | null;
  speedBps: number | null; etaS: number | null;
  rangeOk: boolean | null; error: string | null; startedAt: number; finishedAt: number | null;
  lastProgressAt: number | null; dest: string; via: string | null; attempt: number; note: string | null;
  storedId: string | null;
  stages: Stage[];
}

/** No new bytes for this long → "stalled"; twice as long → safe automatic retry. */
export const STALL_MS = 15_000;
const MAX_AUTO_RETRY = 6;
// USGS rockyweb can take well over 30 s to send the first byte (the proxy also
// retries upstream), so allow a generous connect window before retrying.
const CONNECT_TIMEOUT_MS = 120_000;
/** No bytes at all for this long → abort and resume from the last saved byte. */
const STALL_ABORT_MS = 60_000;
const MIN_PIECE = 1024 * 1024;
const MAX_PIECE = 16 * 1024 * 1024;

const proxied = (u: string) => `/api/public/lidar-proxy?url=${encodeURIComponent(u)}`;
/** USGS mirrors many rockyweb tiles on S3, which allows direct browser downloads (CORS) and is usually much faster. */
const mirrorOf = (u: string) => {
  const m = u.match(/^https:\/\/rockyweb\.usgs\.gov\/vdelivery\/Datasets\/Staged\/(.+)$/);
  return m ? `https://prd-tnm.s3.amazonaws.com/StagedProducts/${m[1]}` : null;
};
const freshStages = (): Stage[] => [
  { id: "download", label: "File download", state: "pending", progress: null },
  { id: "validate", label: "Integrity verification", state: "pending", progress: null },
  { id: "save", label: "Saving to storage", state: "pending", progress: null },
  { id: "read", label: "LAS/LAZ parsing", state: "pending", progress: null },
  { id: "classify", label: "Point indexing & classes", state: "pending", progress: null },
  { id: "ground", label: "Ground elevation", state: "pending", progress: null },
  { id: "coords", label: "Coordinate validation", state: "pending", progress: null },
];

let projectKey = "unsaved";
export const setLidarProject = (k: string | null) => { projectKey = k ?? "unsaved"; };
export const getLidarProject = () => projectKey;

let jobs: DlJob[] = [];
const subs = new Set<() => void>();
const emit = () => { jobs = [...jobs]; subs.forEach((f) => f()); };
interface Rt { ac: AbortController | null; parts: Uint8Array[]; samples: { t: number; b: number }[]; pauseReq: boolean; stallReq: boolean; timeoutReq: boolean; entry: StoredLidar | null; mirror: string | null; mirrorFailed: boolean; target: string }
const runtime = new Map<string, Rt>();

export const getDownloads = () => jobs;
export function useDownloads() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => jobs, () => jobs);
}
function patch(id: string, p: Partial<DlJob>) { jobs = jobs.map((j) => (j.id === id ? { ...j, ...p } : j)); emit(); }
function stage(id: string, sid: Stage["id"], p: Partial<Stage>) {
  jobs = jobs.map((j) => (j.id === id ? { ...j, stages: j.stages.map((s) => (s.id === sid ? { ...s, ...p } : s)) } : j)); emit();
}
const isDone = (j: DlJob) => ["completed", "cancelled", "failed"].includes(j.status);

export type StartResult = { kind: "started"; id: string } | { kind: "existing"; entry: StoredLidar };

/** Starts (or resumes) a download. Returns the stored file instead when the same dataset is already saved for this project, unless force is set. */
export async function startDownload(url: string, name: string, source: string, meta: DatasetMeta, sizeHint: number | null, opts: { force?: boolean } = {}): Promise<StartResult> {
  const running = jobs.find((j) => j.url === url && !isDone(j));
  if (running) return { kind: "started", id: running.id };
  await loadRegistry();
  const stored = findStored(url, projectKey);
  if (stored && !opts.force) return { kind: "existing", entry: stored };
  const id = `dl-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`;
  let entry: StoredLidar | null = null;
  if (opfsSupported()) {
    try {
      entry = findPartial(url, projectKey) ?? await createEntry({ projectKey, url, downloadedFrom: null, name, source, meta, expectedBytes: sizeHint });
    } catch (e) { console.error("lidar storage unavailable, keeping download in memory", e); entry = null; }
  }
  jobs = [...jobs, {
    id, name, source, url, meta, status: "waiting", got: 0, total: sizeHint, speedBps: null, etaS: null, rangeOk: null,
    error: null, startedAt: Date.now(), finishedAt: null, lastProgressAt: null,
    dest: entry ? displayPath(entry) : "Browser memory only (persistent storage unavailable in this browser)", via: null, attempt: 0, note: null,
    storedId: entry?.id ?? null, stages: freshStages(),
  }];
  runtime.set(id, { ac: null, parts: [], samples: [], pauseReq: false, stallReq: false, timeoutReq: false, entry, mirror: mirrorOf(url), mirrorFailed: false, target: url });
  emit();
  void transfer(id);
  return { kind: "started", id };
}

function friendly(e: unknown, status?: number, body?: string) {
  if (status === 403) return body || "The download link was refused (permission or expired link).";
  if (status === 404 || status === 410) return "The dataset is no longer available at this address (link expired or removed).";
  if (status === 413) return body || "The file is larger than the allowed download limit.";
  if (status === 502 || status === 503 || status === 504) return body || "USGS server is unavailable right now. Retry later.";
  if (status) return body || `Download failed (HTTP ${status}).`;
  const m = (e as Error)?.message ?? String(e);
  if ((e as Error)?.name === "QuotaExceededError" || /quota|memory|allocation/i.test(m)) return "Not enough storage space on this device for this file. Free up space or delete stored LiDAR files.";
  if (/network|fetch|Failed to fetch|terminated/i.test(m)) return "Network connection was interrupted.";
  return m;
}
const transient = (status?: number) => !status || status === 408 || status === 429 || status >= 500;

async function currentOffset(rt: Rt) {
  return rt.entry ? await partialSize(rt.entry) : rt.parts.reduce((a, p) => a + p.length, 0);
}

async function transfer(id: string) {
  const rt = runtime.get(id); const job = jobs.find((j) => j.id === id);
  if (!rt || !job) return;
  const ac = new AbortController(); rt.ac = ac; rt.pauseReq = false; rt.stallReq = false; rt.timeoutReq = false;
  let sink: { write(c: Uint8Array): Promise<void>; close(): Promise<void> } | null = null;
  let watchdog: ReturnType<typeof setInterval> | null = null;
  patch(id, { status: "preparing", error: null, speedBps: null, etaS: null });
  stage(id, "download", { state: "active", note: undefined });
  try {
    let offset = await currentOffset(rt);
    patch(id, { status: "connecting", got: offset, note: offset > 0 ? `Resuming from ${(offset / 1e6).toFixed(1)} MB` : null });
    // Each request gets its own connect timer; cleared once response headers arrive.
    const timed = async (u: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      // Never forward the company session to external USGS hosts.
      if (u.startsWith("/api/public/lidar-proxy?")) {
        const { data } = await supabase.auth.getSession();
        if (!data.session) throw new Error("Sign in with your company email to download LiDAR.");
        headers.set("Authorization", `Bearer ${data.session.access_token}`);
      }
      const t = setTimeout(() => { rt.timeoutReq = true; ac.abort(); }, CONNECT_TIMEOUT_MS);
      try { return await fetch(u, { ...init, headers, signal: ac.signal }); } finally { clearTimeout(t); }
    };
    let resp: Response | null = null;
    // Fresh downloads try the fast S3 mirror directly first (one stream, CORS-enabled).
    if (offset === 0 && rt.mirror && !rt.mirrorFailed) {
      try {
        const r = await timed(rt.mirror, {});
        if (r.ok && r.body) { resp = r; rt.target = rt.mirror; patch(id, { via: "USGS S3 mirror (direct)" }); }
        else { rt.mirrorFailed = true; void r.body?.cancel(); }
      } catch (e) { if ((e as Error).name === "AbortError" && (rt.pauseReq || !rt.timeoutReq)) throw e; rt.timeoutReq = false; rt.mirrorFailed = true; }
    }
    if (!resp && rt.target === rt.mirror) rt.target = job.url;

    let total: number | null = job.total;
    let got = offset;
    let lastByte = Date.now();
    let rangeOk: boolean = !resp ? true : resp.headers.get("accept-ranges") === "bytes";
    const openSink = async (at: number) => {
      if (rt.entry) return openPartialSink(rt.entry, at);
      if (at === 0) rt.parts = [];
      return { write: async (c: Uint8Array) => { rt.parts.push(c); }, close: async () => {} };
    };
    sink = await openSink(offset);
    watchdog = setInterval(() => {
      const idle = Date.now() - lastByte;
      const j = jobs.find((x) => x.id === id);
      if (!j) return;
      if (idle > STALL_MS && j.status === "downloading") patch(id, { status: "stalled", speedBps: 0, etaS: null, note: "Waiting for data from the server…" });
      if (idle > STALL_ABORT_MS) { rt.stallReq = true; ac.abort(); }
    }, 1000);
    rt.samples = [{ t: performance.now(), b: got }];
    let lastEmit = 0;
    const pump = async (r: Response) => {
      const reader = r.body!.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        await sink!.write(value); got += value.length; lastByte = Date.now();
        const now = performance.now();
        rt.samples.push({ t: now, b: got });
        while (rt.samples.length > 2 && now - rt.samples[0].t > 8000) rt.samples.shift();
        if (now - lastEmit > 150) {
          lastEmit = now;
          const s0 = rt.samples[0], dt = (now - s0.t) / 1000;
          const speed = dt >= 1 ? (got - s0.b) / dt : null;
          const eta = speed && total && speed > 0 && dt >= 2 ? (total - got) / speed : null;
          const j = jobs.find((x) => x.id === id);
          patch(id, { got, speedBps: speed, etaS: eta, lastProgressAt: lastByte, ...(j?.status !== "downloading" ? { status: "downloading", note: null } : {}) });
          stage(id, "download", { progress: total ? Math.min(1, got / total) : null });
        }
      }
    };

    if (resp) {
      // Mirror: one continuous stream.
      const len = Number(resp.headers.get("content-length") ?? NaN);
      total = Number.isFinite(len) && len > 0 ? len : total;
      if (rt.entry) await updateEntry(rt.entry.id, { expectedBytes: total, downloadedFrom: rt.target, rangeOk });
      patch(id, { status: "downloading", total, rangeOk, got, lastProgressAt: lastByte, note: null });
      await pump(resp);
    } else {
      // Slow servers (USGS rockyweb) are fetched in byte-range pieces through the app
      // server. Each piece finishes quickly, so no connection is held open for minutes
      // (long single connections were being cut off), and a dropped piece resumes from
      // the last saved byte. Piece size adapts so each takes ~15 s.
      patch(id, { via: "USGS rockyweb (via app server, in pieces)" });
      let piece = MIN_PIECE;
      for (;;) {
        if (total != null && got >= total) break;
        const end = total != null ? Math.min(total - 1, got + piece - 1) : got + piece - 1;
        const t0 = performance.now(), b0 = got;
        const r = await timed(proxied(rt.target), { headers: { Range: `bytes=${got}-${end}` } });
        if (!r.ok || !r.body) throw Object.assign(new Error("http"), { status: r.status, body: await r.text().catch(() => "") });
        if (r.status === 200) {
          // Server ignored Range — the whole file follows; restart from zero honestly.
          rangeOk = false;
          if (got > 0) { await sink.close(); got = 0; sink = await openSink(0); rt.samples = [{ t: performance.now(), b: 0 }]; }
          const len = Number(r.headers.get("content-length") ?? NaN);
          total = Number.isFinite(len) && len > 0 ? len : total;
          if (rt.entry) await updateEntry(rt.entry.id, { expectedBytes: total, downloadedFrom: rt.target, rangeOk });
          patch(id, { status: "downloading", total, rangeOk, got });
          await pump(r);
          break;
        }
        const cr = r.headers.get("content-range") ?? "";
        const m = cr.match(/bytes (\d+)-(\d+)\/(\d+|\*)/);
        if (!m || Number(m[1]) !== got) throw Object.assign(new Error("The server returned the wrong part of the file."), { incomplete: true });
        if (m[3] !== "*" && total !== Number(m[3])) {
          total = Number(m[3]);
          if (rt.entry) await updateEntry(rt.entry.id, { expectedBytes: total, downloadedFrom: rt.target, rangeOk: true });
        }
        if (jobs.find((x) => x.id === id)?.status !== "downloading") patch(id, { status: "downloading", total, rangeOk: true, got, note: null });
        await pump(r);
        const want = Number(m[2]) - Number(m[1]) + 1;
        if (got - b0 !== want) throw Object.assign(new Error(`Piece incomplete (${(got - b0).toLocaleString()} of ${want.toLocaleString()} bytes).`), { incomplete: true });
        if (total == null && want < piece) break; // unknown size: short piece = end of file
        const secs = (performance.now() - t0) / 1000;
        const bps = want / Math.max(0.5, secs);
        piece = Math.max(MIN_PIECE, Math.min(MAX_PIECE, Math.round(bps * 15)));
        patch(id, { got, total, attempt: 0 }); // a finished piece resets the retry budget
      }
    }
    clearInterval(watchdog); watchdog = null;
    await sink.close(); sink = null;
    patch(id, { got, total, rangeOk, etaS: 0, lastProgressAt: Date.now() });
    if (total && got !== total) throw Object.assign(new Error(`Download incomplete (${got.toLocaleString()} of ${total.toLocaleString()} bytes).`), { incomplete: true });
    stage(id, "download", { state: "done", progress: total ? 1 : null, note: "Download complete" });
    await finalize(id, total);
  } catch (e) {
    if (watchdog) clearInterval(watchdog);
    if (sink) await sink.close().catch(() => {});
    const err = e as Error & { status?: number; body?: string; incomplete?: boolean };
    const j = jobs.find((x) => x.id === id);
    if (err.name === "AbortError" && rt.pauseReq) {
      patch(id, { status: "paused", speedBps: null, etaS: null, note: null }); stage(id, "download", { note: "Paused — downloaded bytes kept" }); return;
    }
    if (err.name === "AbortError" && !rt.stallReq && !rt.timeoutReq) {
      rt.parts = [];
      if (rt.entry) await deleteStored(rt.entry.id);
      patch(id, { status: "cancelled", got: 0, speedBps: null, etaS: null, finishedAt: Date.now() });
      stage(id, "download", { state: "failed", note: "Cancelled — partial data discarded" });
      return;
    }
    const reason = rt.stallReq ? "No data received for 60 s." : rt.timeoutReq ? "Connection to the source timed out." : friendly(err, err.status, err.body);
    if (j && j.attempt < MAX_AUTO_RETRY && (rt.stallReq || rt.timeoutReq || err.incomplete || transient(err.status))) {
      const wait = Math.min(30_000, 2000 * 2 ** j.attempt);
      patch(id, { status: "retrying", attempt: j.attempt + 1, speedBps: null, etaS: null, note: `${reason} Retry ${j.attempt + 1} of ${MAX_AUTO_RETRY} in ${wait / 1000} s${j.rangeOk ? " (resuming from last byte)" : ""}` });
      console.warn("lidar download retry", { url: job.url, attempt: j.attempt + 1, reason });
      await new Promise((r) => setTimeout(r, wait));
      if (jobs.find((x) => x.id === id)?.status === "retrying") void transfer(id);
      return;
    }
    console.error("lidar download failed", { url: job.url, reason });
    patch(id, { status: "failed", error: reason, speedBps: null, etaS: null, finishedAt: Date.now(), note: null });
    stage(id, "download", { state: "failed", note: reason });
  }
}

async function finalize(id: string, total: number | null) {
  const rt = runtime.get(id)!; const job = jobs.find((j) => j.id === id)!;
  patch(id, { status: "validating" }); stage(id, "validate", { state: "active" });
  let file: File | null;
  if (rt.entry) {
    const e = getEntry(rt.entry.id)!;
    stage(id, "validate", { state: "done", note: total ? `${total.toLocaleString()} bytes received` : "Byte count recorded" });
    patch(id, { status: "saving" }); stage(id, "save", { state: "active" });
    try { await commitPartial(e); } catch (er) {
      stage(id, "save", { state: "failed", note: friendly(er) });
      patch(id, { status: "failed", error: `Could not save the file: ${friendly(er)}`, finishedAt: Date.now() }); return;
    }
    await updateEntry(e.id, { status: "stored", completedAt: Date.now() });
    const ok = await verifyStored(getEntry(e.id)!);
    const after = getEntry(e.id)!;
    if (!ok) {
      stage(id, "save", { state: "failed", note: after.integrityNote });
      patch(id, { status: "failed", error: `Stored file failed verification: ${after.integrityNote}`, finishedAt: Date.now() }); return;
    }
    stage(id, "validate", { state: "done", note: after.integrityNote });
    stage(id, "save", { state: "done", note: displayPath(after) });
    file = await storedFile(after);
  } else {
    const head = rt.parts[0];
    if (!head || head.length < 4 || String.fromCharCode(head[0], head[1], head[2], head[3]) !== "LASF") {
      rt.parts = [];
      stage(id, "validate", { state: "failed", note: "Not a LAS/LAZ file (missing LASF signature)." });
      patch(id, { status: "failed", error: "Downloaded file is not a LAS/LAZ point cloud.", finishedAt: Date.now() });
      return;
    }
    stage(id, "validate", { state: "done", note: "LASF signature and byte count verified" });
    stage(id, "save", { state: "skipped", note: "Persistent storage unavailable — kept in memory" });
    file = new File(rt.parts as BlobPart[], job.url.split("/").pop() ?? `${job.name}.laz`, { type: "application/octet-stream" });
    rt.parts = [];
  }
  if (!file) { patch(id, { status: "failed", error: "Stored file could not be opened.", finishedAt: Date.now() }); return; }
  patch(id, { status: "processing", note: "Download complete — Processing point cloud" });
  const unsub = watchProcessing(id);
  const ok = await loadFileIntoViewer(file, job.meta, rt.entry?.id ?? null);
  unsub();
  const st = getPointCloudState();
  if (!ok) {
    const msg = st.error ?? "The point cloud could not be read.";
    for (const s of ["read", "classify", "ground"] as const) if (jobs.find((j) => j.id === id)!.stages.find((x) => x.id === s)!.state !== "done") stage(id, s, { state: "failed", note: msg });
    patch(id, { status: "failed", error: `${msg} The downloaded file is kept in storage.`, finishedAt: Date.now() });
    return;
  }
  stage(id, "read", { state: "done", progress: 1 }); stage(id, "classify", { state: "done" });
  stage(id, "ground", st.terrain ? { state: "done", note: `${st.terrain.groundPoints.toLocaleString()} ground points` } : { state: "skipped", note: st.terrainNote ?? "No ground surface" });
  stage(id, "coords", { state: "active", note: "Checking coordinate system…" });
  setTimeout(() => {
    const s2 = getPointCloudState();
    stage(id, "coords", s2.settings.geo
      ? { state: "done", note: "Reprojected with the file's coordinate system" }
      : { state: "skipped", note: "Not matched yet — open Coordinate matching in the Point Clouds panel" });
    patch(id, { status: "completed", finishedAt: Date.now(), note: null });
  }, 800);
}

function watchProcessing(id: string) {
  let last = "";
  const tick = () => {
    const b = getPointCloudState().busy;
    const key = b ? `${b.label}|${b.progress.toFixed(3)}` : "";
    if (key === last) return; last = key;
    if (!b) return;
    if (b.label.startsWith("Reading")) stage(id, "read", { state: "active", progress: b.progress });
    else if (b.label.startsWith("Classifying")) { stage(id, "read", { state: "done", progress: 1 }); stage(id, "classify", { state: "active", progress: null }); }
    else if (b.label.startsWith("Building ground")) { stage(id, "classify", { state: "done" }); stage(id, "ground", { state: "active", progress: null }); }
  };
  const h = setInterval(tick, 100);
  return () => clearInterval(h);
}

// ---- Stored file ↔ viewer -------------------------------------------------
/** registry entry id → dataset id in the viewer */
const loaded = new Map<string, string>();
const loadSubs = new Set<() => void>();
let loadedVer = 0;
const emitLoaded = () => { loadedVer++; loadSubs.forEach((f) => f()); };
export function useLoadedStored() {
  useSyncExternalStore((f) => { loadSubs.add(f); return () => loadSubs.delete(f); }, () => loadedVer, () => loadedVer);
  return loaded;
}

async function loadFileIntoViewer(file: File, meta: DatasetMeta, entryId: string | null) {
  const ok = await addPointCloudFile(file, "mixed", undefined, undefined, meta);
  if (!entryId) return ok;
  if (ok) {
    const st = getPointCloudState();
    const ds = st.datasets.find((d) => d.file === file);
    if (ds) loaded.set(entryId, ds.id);
    const codes = ds?.cls;
    const parsedCrs = parseCrsText(ds?.crs);
    await updateEntry(entryId, {
      processing: "loaded", autoLoad: true,
      crs: parsedCrs.epsg || parsedCrs.name || st.settings.crs || null,
      verticalDatum: parsedCrs.verticalDatum || st.settings.verticalDatum || null,
      ...(codes ? { classCodes: [...new Set(codes)].sort((a, b) => a - b) } : {}) });
  } else await updateEntry(entryId, { processing: "failed" });
  emitLoaded();
  return ok;
}

export async function loadStored(entryId: string) {
  const e = getEntry(entryId); if (!e || loaded.has(entryId)) return false;
  const f = await storedFile(e);
  if (!f) { await updateEntry(entryId, { status: "missing", integrityNote: "Stored file not found on this device." }); return false; }
  return loadFileIntoViewer(f, e.meta, entryId);
}
/** Removes the dataset from the 3D view; the stored file stays. */
export async function unloadStored(entryId: string) {
  const ds = loaded.get(entryId);
  loaded.delete(entryId); emitLoaded();
  await updateEntry(entryId, { autoLoad: false, processing: "not loaded" });
  if (ds) await removeDataset(ds);
}
/** Detaches a file from its project (kept on the device, listed under "Not in a project"). */
export async function detachStored(entryId: string) {
  if (loaded.has(entryId)) await unloadStored(entryId);
  await updateEntry(entryId, { projectKey: "", autoLoad: false });
}
export async function attachStored(entryId: string) { await updateEntry(entryId, { projectKey }); }
export async function deleteStoredFile(entryId: string) {
  if (loaded.has(entryId)) await unloadStored(entryId);
  await deleteStored(entryId);
}

/** Restores the project's previously loaded datasets on startup. Missing files are flagged, never removed. */
let restoredFor: string | null = null;
export async function restoreProjectLidar() {
  if (!opfsSupported() || restoredFor === projectKey) return;
  restoredFor = projectKey;
  await loadRegistry();
  for (const e of getRegistry().filter((x) => x.projectKey === projectKey && x.autoLoad && x.status !== "partial")) {
    if (loaded.has(e.id)) continue;
    const ok = await verifyStored(e);
    if (ok) await loadStored(e.id);
  }
}
/** Keeps autoLoad in sync when a dataset is removed from the Point Clouds panel directly. */
export function syncLoadedWithViewer() {
  const ids = new Set(getPointCloudState().datasets.map((d) => d.id));
  for (const [eid, did] of [...loaded]) if (!ids.has(did)) { loaded.delete(eid); void updateEntry(eid, { autoLoad: false, processing: "not loaded" }); emitLoaded(); }
}

export function pauseDownload(id: string) {
  const rt = runtime.get(id); const j = jobs.find((x) => x.id === id);
  if (!rt || !j || !["downloading", "stalled"].includes(j.status) || !j.rangeOk) return;
  rt.pauseReq = true; rt.ac?.abort();
}
export function resumeDownload(id: string) {
  const j = jobs.find((x) => x.id === id);
  if (j?.status === "paused") void transfer(id);
}
export function cancelDownload(id: string) {
  const rt = runtime.get(id); const j = jobs.find((x) => x.id === id); if (!rt || !j) return;
  if (j.status === "paused" || j.status === "retrying") {
    rt.parts = []; if (rt.entry) void deleteStored(rt.entry.id);
    patch(id, { status: "cancelled", got: 0, finishedAt: Date.now() }); stage(id, "download", { state: "failed", note: "Cancelled — partial data discarded" }); return;
  }
  rt.pauseReq = false; rt.stallReq = false; rt.timeoutReq = false; rt.ac?.abort();
}
export async function retryDownload(id: string) {
  const rt = runtime.get(id); const j = jobs.find((x) => x.id === id); if (!rt || !j) return;
  if (rt.entry && !getEntry(rt.entry.id)) {
    rt.entry = await createEntry({ projectKey, url: j.url, downloadedFrom: null, name: j.name, source: j.source, meta: j.meta, expectedBytes: j.total });
    patch(id, { storedId: rt.entry.id, dest: displayPath(rt.entry) });
  }
  const keep = j.rangeOk && j.stages[0].state === "failed" && (rt.entry ? true : rt.parts.length > 0);
  if (!keep) rt.parts = [];
  patch(id, { stages: freshStages(), got: keep ? j.got : 0, error: null, finishedAt: null, attempt: 0 });
  void transfer(id);
}
export function dismissDownload(id: string) {
  const j = jobs.find((x) => x.id === id);
  if (j && !isDone(j)) return;
  runtime.delete(id); jobs = jobs.filter((x) => x.id !== id); emit();
}
