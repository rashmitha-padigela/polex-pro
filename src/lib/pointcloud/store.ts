// In-memory point cloud manager shared by the 3D layer and the panel.
// Removing a dataset only removes it from the viewer and analysis — the
// user's original file on disk is never touched.

import { useSyncExternalStore } from "react";
import { CAT, categoryForLasClass, type DatasetKind, type PointFormat, type RawCloud } from "./types";
import { autoGroundMask, groundAt, type Terrain } from "./terrain";
import { parseLas } from "./las";
import type { MappableCategory } from "./classes";
import type { AutoParams, AutoResult } from "./auto-classify";
import { manualPole, type DetectedPole, type PoleParams, type PoleResult } from "./pole-detect";
import { parseXyz, type ColumnMap } from "./xyz";
import { geoCloudToDesign, geoDesignToCloud, type GeoFrame } from "./geo";
import { buildGroundSurface } from "./terrain-build";

export interface Dataset extends RawCloud {
  id: string; name: string; format: PointFormat; kind: DatasetKind;
  cat: Uint8Array; visible: boolean;
  /** Original file, kept unchanged so it can be saved again. */
  file?: File;
  meta?: DatasetMeta;
  classificationSource: "file" | "dataset-type" | "auto-filter" | "auto-classified";
  /** Codes as read from the file, kept when automatic classification replaces `cls`. */
  clsOriginal?: Uint8Array | null; sourceBeforeAuto?: Dataset["classificationSource"];
  /** Per-point confidence 0–255 from automatic classification. */
  conf?: Uint8Array;
  autoSummary?: { counts: Record<number, number>; review: number; noTerrain: number; linear: number; meanConf: number; reviewBelow: number; at: string };
  /** Pole detection — separate from classification codes; poleOf[i] = pole id (0 = none). */
  poles?: DetectedPole[]; poleOf?: Uint16Array;
  poleSummary?: { candidates: number; rejected: PoleResult["rejected"]; at: string };
  status: "ready";
}

export interface DatasetMeta {
  source: string; title: string; license: string; url: string;
  fetchedOn?: string;
  acquired?: string | null; metaUrl?: string | null; sizeBytes?: number | null;
}

export type Ramp = "terrain" | "grey" | "viridis";
export interface Settings {
  tinEdgesVisible: boolean; contoursVisible: boolean;
  tinMaxEdge: number | null; contourInterval: number;
  projectCrs: string;
  groundOn: boolean; groundMeshVisible: boolean; groundOpacity: number; ramp: Ramp;
  cellSize: number | null;
  units: "m" | "ft" | "usft"; crs: string; verticalDatum: string;
  /** Rotation (deg, counter-clockwise) from design east to cloud grid east. Includes grid convergence when georeferenced. */
  rotation_deg: number;
  /** How the alignment was set, shown to the user. */
  alignNote: string | null;
  /** Exact reprojection frame (cloud CRS ↔ design GPS frame). When set, origin x/y and rotation are not used. */
  geo: GeoFrame | null;
  /** True when the user explicitly cleared exact matching to place the cloud manually. */
  manualAlign?: boolean;
  /** Cloud coordinate placed at the design origin (0,0, ground y=0). Null = auto. */
  origin: { x: number; y: number; z: number } | null;
  show: { ground: boolean; pole: boolean; cable: boolean; other: boolean };
  colorBy: "class" | "elevation";
  /** Hidden class keys (LAS codes 0–255, derived groups ≥256). Display only — points are never removed. */
  classHidden: number[];
  classStyle: Record<number, { color?: string; label?: string }>;
  /** User mapping of a LAS code to an analysis category (e.g. provider code 64 → pole). */
  classMap: Record<number, MappableCategory>;
  corridor: number;          // cloud units, cable/pole search radius
  warnMargin_ft: number;
  minClearance_ft: number | null; // used when NESC has no codified value
  /** Screen point size in pixels and the class highlighted in the view (display only). */
  pointSize: number; classSelected: number | null;
  /** Highlight points whose automatic-classification confidence is below the review threshold. */
  reviewHighlight: boolean;
}

interface State {
  datasets: Dataset[];
  settings: Settings;
  terrain: Terrain | null;
  terrainNote: string | null;
  busy: { label: string; progress: number } | null;
  error: string | null;
  hover: { x: number; y: number; z: number | null } | null;
  picked: { x: number; y: number; z: number; dataset: string; category: string } | null;
  version: number;
}

const defaults: Settings = {
  tinEdgesVisible: false, contoursVisible: false, tinMaxEdge: null, contourInterval: 2, projectCrs: "",
  groundOn: true, groundMeshVisible: true, groundOpacity: 0.75, ramp: "terrain", cellSize: null,
  units: "m", crs: "", verticalDatum: "",
  origin: null, rotation_deg: 0, alignNote: null, geo: null, manualAlign: false, show: { ground: true, pole: true, cable: true, other: true },
  colorBy: "class", classHidden: [], classStyle: {}, classMap: {}, corridor: 1, warnMargin_ft: 0.5, minClearance_ft: null,
  pointSize: 2, classSelected: null, reviewHighlight: false,
};

let state: State = { datasets: [], settings: defaults, terrain: null, terrainNote: null, busy: null, error: null, hover: null, picked: null, version: 0 };
const subs = new Set<() => void>();
function set(p: Partial<State>) { state = { ...state, ...p, version: state.version + 1 }; subs.forEach((f) => f()); }
export function getPointCloudState() { return state; }
export function usePointCloud(): State {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state, () => state);
}

export const US_FT_M = 1200 / 3937;
export function unitToM(s: Pick<Settings, "units">) { return s.units === "m" ? 1 : s.units === "usft" ? US_FT_M : 0.3048; }
export function unitToFt(s: Pick<Settings, "units">) { return unitToM(s) / 0.3048; }

/** Classify every point of a dataset into internal categories. */
export function classify(raw: RawCloud, kind: DatasetKind, unitsPerMeter: number): { cat: Uint8Array; source: Dataset["classificationSource"]; warnings: string[] } {
  const n = raw.count; const cat = new Uint8Array(n); const warnings: string[] = [];
  if (raw.cls) {
    const map = state.settings.classMap;
    for (let i = 0; i < n; i++) { const m = map[raw.cls[i]]; cat[i] = m ? CAT[m] : categoryForLasClass(raw.cls[i], raw.pointFormat ?? 6); }
    if (kind === "pole" || kind === "cable") {
      const want = kind === "pole" ? CAT.pole : CAT.cable;
      for (let i = 0; i < n; i++) if (cat[i] === CAT.other) cat[i] = want;
    }
    return { cat, source: "file", warnings };
  }
  if (kind === "pole") { cat.fill(CAT.pole); return { cat, source: "dataset-type", warnings }; }
  if (kind === "cable") { cat.fill(CAT.cable); return { cat, source: "dataset-type", warnings }; }
  const xs = new Float64Array(n), ys = new Float64Array(n), zs = new Float64Array(n);
  for (let i = 0; i < n; i++) { xs[i] = raw.pos[i * 3]; ys[i] = raw.pos[i * 3 + 1]; zs[i] = raw.pos[i * 3 + 2]; }
  if (kind === "ground") {
    // Declared ground-only, but still drop points clearly above the surface.
    const m = autoGroundMask(xs, ys, zs, 1 * unitsPerMeter, 0.5 * unitsPerMeter, 1.0);
    let off = 0; for (let i = 0; i < n; i++) { cat[i] = m[i] ? CAT.ground : CAT.other; if (!m[i]) off++; }
    if (off) warnings.push(`${off.toLocaleString()} points sit above the local ground and were excluded from the surface.`);
    return { cat, source: "dataset-type", warnings };
  }
  const m = autoGroundMask(xs, ys, zs, 1 * unitsPerMeter, 0.25 * unitsPerMeter);
  for (let i = 0; i < n; i++) cat[i] = m[i] ? CAT.ground : CAT.other;
  warnings.push("No classification in file — ground was detected automatically. Review the surface before relying on it.");
  return { cat, source: "auto-filter", warnings };
}

export async function addPointCloudFile(file: File, kind: DatasetKind, columns?: ColumnMap, replaceId?: string, meta?: DatasetMeta) {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const format: PointFormat | null = ext === "las" ? "las" : ext === "laz" ? "laz" : ["xyz", "txt", "csv", "pts"].includes(ext) ? "xyz" : null;
  if (!format) { set({ error: `${file.name}: unsupported file type. Use LAS, LAZ, XYZ, TXT or CSV.` }); return false; }
  set({ busy: { label: `Reading ${file.name}`, progress: 0 }, error: null });
  try {
    const onP = (p: number) => set({ busy: { label: `Reading ${file.name}`, progress: p } });
    const raw = format === "xyz" ? await parseXyz(await file.text(), columns, onP) : await parseLas(await file.arrayBuffer(), onP);
    const upm = 1 / unitToM(state.settings);
    set({ busy: { label: "Classifying points", progress: 1 } });
    await new Promise((r) => setTimeout(r, 0));
    const c = classify(raw, kind, upm);
    const ds: Dataset = {
      ...raw, warnings: [...raw.warnings, ...c.warnings],
      id: replaceId ?? `pc-${Date.now().toString(36)}-${Math.floor(performance.now())}`,
      name: file.name, format: format === "las" && new Uint8Array(await file.slice(104, 105).arrayBuffer())[0] & 0xc0 ? "laz" : format,
      kind, cat: c.cat, visible: true, classificationSource: c.source, status: "ready", file, meta,
    };
    const list = replaceId ? state.datasets.map((d) => (d.id === replaceId ? ds : d)) : [...state.datasets, ds];
    set({ datasets: list, busy: null, settings: { ...state.settings, manualAlign: false } });
    await recalculateTerrain();
    return true;
  } catch (e) {
    set({ busy: null, error: `${file.name}: ${(e as Error).message}` });
    return false;
  }
}

export async function removeDataset(id: string) {
  const removed = state.datasets.find((d) => d.id === id);
  const next = state.datasets.filter((d) => d.id !== id);
  const wasDem = Boolean(removed?.meta?.source.includes("DEM"));
  const reset = next.length === 0
    ? {
        geo: null, origin: null, alignNote: null, manualAlign: false,
        ...(wasDem ? { crs: "", verticalDatum: "", tinMaxEdge: null } : {}),
      }
    : {};
  set({ datasets: next, picked: null, settings: { ...state.settings, ...reset } });
  await recalculateTerrain();
}
export function toggleDataset(id: string) { set({ datasets: state.datasets.map((d) => (d.id === id ? { ...d, visible: !d.visible } : d)) }); }

/** Declared DEM ground is not run through a LiDAR classifier or assigned a surveyed accuracy. */
export async function addGroundPoints(points: [number, number, number][], crs: string, meta: DatasetMeta) {
  if (state.datasets.length) throw new Error("Load Web DEM into an empty point-cloud viewer to avoid mixed datums.");
  if (points.length < 3 || points.some(p => !p.every(Number.isFinite))) throw new Error("Terrain requires at least three valid ground points.");
  const origin: [number, number, number] = [...(points[0] ?? [0, 0, 0])];
  const pos = new Float32Array(points.length * 3);
  const bounds = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
  for (const [i, p] of points.entries()) {
    pos.set(p.map((v, axis) => v - origin[axis]), i * 3);
    bounds.minX = Math.min(bounds.minX, p[0]); bounds.maxX = Math.max(bounds.maxX, p[0]);
    bounds.minY = Math.min(bounds.minY, p[1]); bounds.maxY = Math.max(bounds.maxY, p[1]);
    bounds.minZ = Math.min(bounds.minZ, p[2]); bounds.maxZ = Math.max(bounds.maxZ, p[2]);
  }
  const file = new File(["E,N,Z,class\n" + points.map(p => `${p.join(",")},2`).join("\n")], "web-terrain-ground.csv", { type: "text/csv" });
  set({ datasets: [{ id: crypto.randomUUID(), name: "Web DEM — Preliminary", count: points.length, sourceCount: points.length, stride: 1,
    origin, pos, bounds, cls: new Uint8Array(points.length).fill(2), cat: new Uint8Array(points.length).fill(CAT.ground),
    crs, kind: "ground", format: "xyz", visible: true, file, meta, classificationSource: "dataset-type", status: "ready",
    warnings: ["Native-resolution web DEM is preliminary; vertical datum and accuracy require verification with survey."] }] });
  await recalculateTerrain();
}
export function setClassHidden(keys: number[]) { updateSettings({ classHidden: [...new Set(keys)] }); }
export function setClassStyle(key: number, p: { color?: string; label?: string }) {
  const cur = { ...state.settings.classStyle[key], ...p };
  if (!cur.color) delete cur.color; if (!cur.label) delete cur.label;
  updateSettings({ classStyle: { ...state.settings.classStyle, [key]: cur } });
}
/** Re-derive analysis categories after a custom code mapping changes, then rebuild the ground surface. */
export async function setClassMapping(code: number, to: MappableCategory | null) {
  const m = { ...state.settings.classMap }; if (to) m[code] = to; else delete m[code];
  updateSettings({ classMap: m });
  const upm = 1 / unitToM(state.settings);
  set({ datasets: state.datasets.map((d) => (d.cls ? { ...d, cat: classify(d, d.kind, upm).cat } : d)) });
  await recalculateTerrain();
}
/** Run geometric classification for one dataset in a Web Worker. Original codes are kept for revert. */
export function runAutoClassification(id: string, params: Omit<AutoParams, "upm">): Promise<void> {
  const d = state.datasets.find((x) => x.id === id);
  if (!d) return Promise.resolve();
  const upm = 1 / unitToM(state.settings);
  set({ busy: { label: "Auto-classifying: starting", progress: 0 }, error: null });
  return new Promise((resolve) => {
    const w = new Worker(new URL("./auto-classify.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = async (e) => {
      const m = e.data;
      if (m.type === "progress") { set({ busy: { label: `Auto-classifying: ${m.stage}`, progress: m.p } }); return; }
      w.terminate();
      if (m.type === "error") { set({ busy: null, error: `${d.name}: ${m.message}` }); resolve(); return; }
      const r = m.result as AutoResult;
      const cur = state.datasets.find((x) => x.id === id); if (!cur) { set({ busy: null }); resolve(); return; }
      const wasAuto = cur.classificationSource === "auto-classified";
      const next: Dataset = { ...cur, cls: r.cls, conf: r.conf, clsOriginal: wasAuto ? cur.clsOriginal ?? null : cur.cls,
        sourceBeforeAuto: wasAuto ? cur.sourceBeforeAuto : cur.classificationSource, classificationSource: "auto-classified",
        autoSummary: { counts: r.counts, review: r.review, noTerrain: r.noTerrain, linear: r.linear, meanConf: r.meanConf, reviewBelow: params.reviewBelow, at: new Date().toISOString() } };
      next.cat = classify(next, next.kind, upm).cat;
      set({ datasets: state.datasets.map((x) => (x.id === id ? next : x)), busy: null });
      await recalculateTerrain(); resolve();
    };
    w.onerror = (e) => { w.terminate(); set({ busy: null, error: `${d.name}: classifier failed (${e.message})` }); resolve(); };
    const pos = d.pos.slice();
    w.postMessage({ pos, count: d.count, params: { ...params, upm } }, [pos.buffer]);
  });
}
/** Detect poles in one dataset in a Web Worker. Classification codes and coordinates are untouched. */
export function runPoleDetection(id: string, params: Omit<PoleParams, "upm">): Promise<void> {
  const d = state.datasets.find((x) => x.id === id);
  if (!d) return Promise.resolve();
  const upm = 1 / unitToM(state.settings);
  set({ busy: { label: "Detecting poles: starting", progress: 0 }, error: null });
  return new Promise((resolve) => {
    const w = new Worker(new URL("./auto-classify.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "progress") { set({ busy: { label: `Detecting poles: ${m.stage}`, progress: m.p } }); return; }
      w.terminate();
      if (m.type === "error") { set({ busy: null, error: `${d.name}: ${m.message}` }); resolve(); return; }
      const r = m.result as PoleResult;
      set({ datasets: state.datasets.map((x) => (x.id === id ? { ...x, poles: r.poles, poleOf: r.poleOf, poleSummary: { candidates: r.candidates, rejected: r.rejected, at: new Date().toISOString() } } : x)), busy: null });
      resolve();
    };
    w.onerror = (e) => { w.terminate(); set({ busy: null, error: `${d.name}: pole detection failed (${e.message})` }); resolve(); };
    const pos = d.pos.slice();
    let ground: Uint8Array | null = null; let gc = 0;
    for (let i = 0; i < d.count; i++) if (d.cat[i] === CAT.ground) gc++;
    if (gc > 50) { ground = new Uint8Array(d.count); for (let i = 0; i < d.count; i++) ground[i] = d.cat[i] === CAT.ground ? 1 : 0; }
    w.postMessage({ kind: "poles", pos, count: d.count, params: { ...params, upm }, ground }, ground ? [pos.buffer, ground.buffer] : [pos.buffer]);
  });
}
// Undo/redo for manual pole edits: snapshots of one dataset's pole list + pole ids.
// Only pole records change; LiDAR points and classification codes are never touched.
type PoleSnap = { datasetId: string; poles: Dataset["poles"]; poleOf: Dataset["poleOf"]; label: string };
const undoStack: PoleSnap[] = []; const redoStack: PoleSnap[] = [];
let poleHistSubs = 0;
function snap(datasetId: string, label: string): PoleSnap | null {
  const d = state.datasets.find((x) => x.id === datasetId); return d ? { datasetId, poles: d.poles, poleOf: d.poleOf, label } : null;
}
function pushHist(s: PoleSnap | null) { if (!s) return; undoStack.push(s); if (undoStack.length > 100) undoStack.shift(); redoStack.length = 0; poleHistSubs++; }
function restore(s: PoleSnap) { set({ datasets: state.datasets.map((d) => (d.id === s.datasetId ? { ...d, poles: s.poles, poleOf: s.poleOf } : d)) }); }
export function poleHistory() { return { canUndo: undoStack.length > 0, canRedo: redoStack.length > 0, undo: undoStack.at(-1)?.label, redo: redoStack.at(-1)?.label, v: poleHistSubs }; }
export function undoPoleEdit() { const s = undoStack.pop(); if (!s) return; const cur = snap(s.datasetId, s.label); if (cur) redoStack.push(cur); restore(s); }
export function redoPoleEdit() { const s = redoStack.pop(); if (!s) return; const cur = snap(s.datasetId, s.label); if (cur) undoStack.push(cur); restore(s); }

/** Remove one detected pole (false positive); its points go back to normal display. */
export function rejectDetectedPole(datasetId: string, poleId: number) {
  pushHist(snap(datasetId, `remove P${poleId}`));
  set({ datasets: state.datasets.map((d) => {
    if (d.id !== datasetId || !d.poleOf || !d.poles) return d;
    const poleOf = d.poleOf.slice(); for (let i = 0; i < poleOf.length; i++) if (poleOf[i] === poleId) poleOf[i] = 0;
    return { ...d, poleOf, poles: d.poles.filter((p) => p.id !== poleId) };
  }) });
}
/** Add a missed pole at a cloud X/Y (absolute), gathering unassigned points within the radius. */
export function addManualPole(datasetId: string, X: number, Y: number, radius_m: number, baseZ?: number): DetectedPole | null {
  const d = state.datasets.find((x) => x.id === datasetId); if (!d) return null;
  const upm = 1 / unitToM(state.settings);
  const poleOf = d.poleOf ? d.poleOf.slice() : new Uint16Array(d.count);
  // Never reuse an id that is still in the undo history.
  const id = Math.max(0, ...(d.poles ?? []).map((p) => p.id), ...undoStack.concat(redoStack).filter((s) => s.datasetId === datasetId).flatMap((s) => (s.poles ?? []).map((p) => p.id))) + 1;
  if (id > 65535) return null;
  const x = X - d.origin[0], y = Y - d.origin[1];
  let gz: number | null;
  if (baseZ != null) gz = baseZ - d.origin[2];
  else { const gs = state.terrain ? groundAt(state.terrain, X, Y) : null; gz = gs && Number.isFinite(gs.z) ? gs.z - d.origin[2] : null; }
  const p = manualPole(d.pos, d.count, poleOf, id, x, y, radius_m * upm, gz, upm);
  if (!p) return null;
  pushHist(snap(datasetId, `add P${id}`));
  set({ datasets: state.datasets.map((q) => (q.id === datasetId ? { ...q, poleOf, poles: [...(q.poles ?? []), p] } : q)) });
  return p;
}
/** Poles of visible datasets whose footprint is within tol_m (horizontal) of an absolute cloud X/Y. */
export function polesNear(X: number, Y: number, tol_m: number) {
  const tol = tol_m / unitToM(state.settings); const out: { datasetId: string; pole: DetectedPole; dist: number }[] = [];
  for (const d of state.datasets) {
    if (!d.visible) continue;
    for (const p of d.poles ?? []) {
      const x = X - d.origin[0], y = Y - d.origin[1];
      const dx = Math.max(p.minX - x, 0, x - p.maxX), dy = Math.max(p.minY - y, 0, y - p.maxY);
      const dist = Math.hypot(dx, dy); if (dist <= tol) out.push({ datasetId: d.id, pole: p, dist });
    }
  }
  return out.sort((a, b) => a.dist - b.dist);
}
export function clearDetectedPoles(datasetId: string) {
  set({ datasets: state.datasets.map((d) => (d.id === datasetId ? { ...d, poles: undefined, poleOf: undefined, poleSummary: undefined } : d)) });
}
/** Restore the file's own classification codes. */
export async function revertAutoClassification(id: string) {
  const upm = 1 / unitToM(state.settings);
  set({ datasets: state.datasets.map((d) => {
    if (d.id !== id || d.classificationSource !== "auto-classified") return d;
    const back: Dataset = { ...d, cls: d.clsOriginal ?? null, conf: undefined, clsOriginal: undefined, autoSummary: undefined };
    const c = classify(back, back.kind, upm); back.cat = c.cat; back.classificationSource = c.source;
    return back;
  }) });
  await recalculateTerrain();
}
export function updateSettings(p: Partial<Settings>) {
  const rebuild = p.cellSize !== undefined || p.tinMaxEdge !== undefined || p.contourInterval !== undefined;
  // A changed source definition invalidates its previous transform; the panel rematches it.
  const invalidate = p.crs !== undefined && p.crs !== state.settings.crs;
  set({ settings: { ...state.settings, ...p, ...(invalidate ? { geo: null, manualAlign: false } : {}) } });
  if (rebuild && state.datasets.length) void recalculateTerrain();
}
export function setHover(h: State["hover"]) { set({ hover: h }); }
export function setPicked(p: State["picked"]) { set({ picked: p }); }

/** Rebuild the ground surface from every loaded dataset's ground points. */
let terrainGeneration = 0;
export async function recalculateTerrain() {
  const generation = ++terrainGeneration;
  const declared = new Set(state.datasets.map(d => d.crs?.trim()).filter(Boolean));
  if (declared.size > 1) {
    set({ terrain: null, busy: null, error: "Loaded point clouds declare different source coordinate systems. Load compatible datasets before rebuilding terrain." });
    return;
  }
  let count = 0;
  for (const d of state.datasets) for (let i = 0; i < d.count; i++) if (d.cat[i] === CAT.ground) count++;
  if (count < 3) { set({ terrain: null, busy: null, terrainNote: state.datasets.length ? "Not enough ground points to build a surface." : null }); return; }
  set({ busy: { label: "Updating TIN surface", progress: 0.5 }, error: null });
  await new Promise((r) => setTimeout(r, 0));
  const xs = new Float64Array(count), ys = new Float64Array(count), zs = new Float64Array(count);
  let k = 0;
  for (const d of state.datasets) for (let i = 0; i < d.count; i++) if (d.cat[i] === CAT.ground) {
    xs[k] = d.origin[0] + d.pos[i * 3]; ys[k] = d.origin[1] + d.pos[i * 3 + 1]; zs[k] = d.origin[2] + d.pos[i * 3 + 2]; k++;
  }
  const note = state.datasets.some((d) => d.classificationSource === "auto-filter") ? "Ground was auto-detected in at least one dataset — classification is uncertain." : null;
  const { cellSize, tinMaxEdge, contourInterval } = state.settings;
  try {
    const t = typeof Worker === "undefined"
      ? buildGroundSurface(xs, ys, zs, cellSize, tinMaxEdge, contourInterval)
      : await new Promise<Terrain | null>((resolve, reject) => {
          const worker = new Worker(new URL("./terrain.worker.ts", import.meta.url), { type: "module" });
          worker.onmessage = (e: MessageEvent<{ terrain?: Terrain | null; error?: string }>) => {
            worker.terminate();
            if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data.terrain ?? null);
          };
          worker.onerror = () => { worker.terminate(); reject(new Error("Terrain worker failed. Rebuild the surface to retry.")); };
          worker.postMessage({ xs, ys, zs, cell: cellSize, maxEdge: tinMaxEdge, contourInterval }, [xs.buffer, ys.buffer, zs.buffer]);
        });
    if (generation === terrainGeneration) set({ terrain: t, terrainNote: note, busy: null });
  } catch (error) {
    if (generation === terrainGeneration) set({ terrain: null, busy: null, error: error instanceof Error ? error.message : "Terrain update failed." });
  }
}

/** Cloud coordinate that maps to the design origin. */
export interface Frame { x: number; y: number; z: number; rot: number; geo?: GeoFrame | null }
export function effectiveOrigin(s: State = state): Frame | null {
  const rot = (s.settings.rotation_deg * Math.PI) / 180;
  const o = baseOrigin(s);
  return o ? { ...o, rot, geo: s.settings.geo } : null;
}
function baseOrigin(s: State): { x: number; y: number; z: number } | null {
  if (s.settings.origin) return s.settings.origin;
  const t = s.terrain;
  if (t) {
    const x = t.minX + (t.nx * t.cell) / 2, y = t.minY + (t.ny * t.cell) / 2;
    return { x, y, z: t.zMin };
  }
  const d = s.datasets[0];
  if (!d) return null;
  return { x: (d.bounds.minX + d.bounds.maxX) / 2, y: (d.bounds.minY + d.bounds.maxY) / 2, z: d.bounds.minZ };
}

/** Design frame (ft; x = layoutX, z = layoutZ, +Y north = −z) ↔ cloud frame. */
export function designToCloud(o: { x: number; y: number; rot?: number; geo?: GeoFrame | null }, u: number, x_ft: number, z_ft: number) {
  if (o.geo) return geoDesignToCloud(o.geo, x_ft, z_ft);
  const e = x_ft / u, n = -z_ft / u, r = o.rot ?? 0, c = Math.cos(r), si = Math.sin(r);
  return { X: o.x + e * c - n * si, Y: o.y + e * si + n * c };
}
export function cloudToDesign(o: { x: number; y: number; z: number; rot?: number; geo?: GeoFrame | null }, u: number, X: number, Y: number, Z: number) {
  if (o.geo) { const d = geoCloudToDesign(o.geo, X, Y); return { x: d.x, y: (Z - o.z) * u, z: d.z }; }
  const dx = X - o.x, dy = Y - o.y, r = o.rot ?? 0, c = Math.cos(r), si = Math.sin(r);
  const e = dx * c + dy * si, n = -dx * si + dy * c;
  return { x: e * u, y: (Z - o.z) * u, z: -n * u };
}

/** Test helper — clears all state. */
export function __resetPointCloud() { state = { datasets: [], settings: defaults, terrain: null, terrainNote: null, busy: null, error: null, hover: null, picked: null, version: 0 }; }
/** Test helper — add an already-parsed cloud. */
export async function __addRaw(name: string, raw: RawCloud, kind: DatasetKind) {
  const c = classify(raw, kind, 1);
  set({ datasets: [...state.datasets, { ...raw, id: name, name, format: "xyz", kind, cat: c.cat, visible: true, classificationSource: c.source, status: "ready", warnings: c.warnings }] });
  await recalculateTerrain();
}
