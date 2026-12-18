// "Snap Poles to Ground": vertical-only alignment of pole bases to the
// point-cloud ground surface. X/Y never change; pole length, embedment,
// attachments and span references are untouched. The stored value is the
// absolute ground elevation (cloud vertical datum), so re-running is idempotent.

import type { PoleState } from "@/components/pole-designer/types";
import { groundAt, nearestTerrainGround, type Terrain } from "./terrain";
import { designToCloud, effectiveOrigin, getPointCloudState, unitToFt, unitToM, type Dataset, type Frame, type Settings } from "./store";
import { CAT } from "./types";
import { crsUnits } from "./georef";

export type SnapStatus = "READY" | "WARNING" | "SKIPPED";
export type SnapSurfaceMethod = "tin" | "grid" | "nearest-ground" | "nearest-surface";
export interface SnapRow {
  poleId: string; label: string;
  X: number | null; Y: number | null;
  original_ft: number | null; originalDatum: string | null;
  ground_ft: number | null; delta_ft: number | null;
  spread_ft: number | null; interpolated: boolean;
  nearestDist_ft?: number | null;
  surfaceMethod?: SnapSurfaceMethod | null;
  status: SnapStatus; notes: string[];
}

/** Max ground spread (ft) in the cell before a pole is flagged for review. */
export const SPREAD_WARN_FT = 1.0;
/** Max horizontal search radius (m) for nearest valid LiDAR ground/surface when a pole sits in a micro-gap. */
export const SNAP_SEARCH_RADIUS_M = 5.0;
/** Footprint radius (m) where nearest valid LiDAR ground is accepted directly (typical pole-trunk shadow). */
export const SNAP_DIRECT_RADIUS_M = 1.5;

export interface ResolvedGround {
  z: number;
  dist_m: number;
  uncertainty: number | null;
  interpolated: boolean;
  method: SnapSurfaceMethod;
}

function horizUnitToM(settings: Pick<Settings, "units" | "geo">): number {
  const hu = settings.geo ? crsUnits(settings.geo.code) : null;
  return unitToM({ units: hu ?? settings.units });
}

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q)));
  return sorted[idx]!;
}

/**
 * Nearest valid LiDAR ground (preferring LAS class 2 / ground) or surface point cluster
 * within `maxRadius` (in cloud horizontal units) around (X, Y).
 */
export function nearestDatasetGround(
  datasets: readonly Dataset[], X: number, Y: number, maxRadius: number,
): { z: number; dist: number; spread: number | null; method: "nearest-ground" | "nearest-surface" } | null {
  if (!datasets.length || !Number.isFinite(X) || !Number.isFinite(Y) || !(maxRadius > 0)) return null;
  const maxR2 = maxRadius * maxRadius;
  const groundHits: { d2: number; z: number }[] = [];
  const surfaceHits: { d2: number; z: number }[] = [];
  for (const d of datasets) {
    if (!d.visible || d.count === 0) continue;
    const b = d.bounds;
    if (X < b.minX - maxRadius || X > b.maxX + maxRadius || Y < b.minY - maxRadius || Y > b.maxY + maxRadius) continue;
    const [ox, oy, oz] = d.origin;
    const pos = d.pos;
    const cat = d.cat;
    const lx = X - ox, ly = Y - oy;
    for (let i = 0; i < d.count; i++) {
      const c = cat[i];
      if (c === CAT.noise) continue;
      const dx = pos[i * 3]! - lx;
      if (Math.abs(dx) > maxRadius) continue;
      const dy = pos[i * 3 + 1]! - ly;
      const d2 = dx * dx + dy * dy;
      if (d2 > maxR2) continue;
      const z = oz + pos[i * 3 + 2]!;
      if (!Number.isFinite(z)) continue;
      if (c === CAT.ground) groundHits.push({ d2, z });
      else if (!groundHits.length) surfaceHits.push({ d2, z });
    }
  }
  const useGround = groundHits.length > 0;
  const hits = useGround ? groundHits : surfaceHits;
  if (!hits.length) return null;
  hits.sort((a, b) => a.d2 - b.d2);
  const minDist = Math.sqrt(hits[0]!.d2);
  const ringLimit = Math.min(maxRadius, minDist + Math.max(0.5, minDist * 0.5));
  const ring2 = ringLimit * ringLimit;
  const zs: number[] = [];
  for (let i = 0; i < hits.length && zs.length < 32; i++) {
    if (hits[i]!.d2 > ring2 && zs.length >= 3) break;
    zs.push(hits[i]!.z);
  }
  zs.sort((a, b) => a - b);
  // Ground-classified points use median to reject outliers; unclassified points use low percentile (base/ground).
  const z = useGround ? quantile(zs, 0.5) : quantile(zs, 0.1);
  const spread = zs.length >= 2 ? (zs[zs.length - 1]! - zs[0]!) / 2 : null;
  return { z, dist: minDist, spread, method: useGround ? "nearest-ground" : "nearest-surface" };
}

/**
 * Multi-tier ground resolution at cloud coordinate (X, Y):
 * 1. Exact TIN / measured DTM surface via groundAt
 * 2. Nearest valid DTM ground cell within maxRadius_m
 * 3. Nearest valid LiDAR ground/surface points from loaded datasets within maxRadius_m
 */
export function resolveCloudGround(
  terrain: Terrain | null, datasets: readonly Dataset[], X: number, Y: number,
  settings: Pick<Settings, "units" | "geo">, maxRadius_m = SNAP_SEARCH_RADIUS_M,
): ResolvedGround | null {
  if (!Number.isFinite(X) || !Number.isFinite(Y)) return null;
  if (terrain) {
    const exact = groundAt(terrain, X, Y);
    if (exact && Number.isFinite(exact.z)) {
      return {
        z: exact.z, dist_m: 0, uncertainty: exact.uncertainty, interpolated: exact.interpolated,
        method: terrain.tin && !exact.interpolated ? "tin" : "grid",
      };
    }
  }
  if (!(maxRadius_m > 0)) return null;
  const hToM = horizUnitToM(settings);
  const maxRadius = maxRadius_m / hToM;
  if (terrain) {
    const nearT = nearestTerrainGround(terrain, X, Y, maxRadius);
    if (nearT && Number.isFinite(nearT.z)) {
      return {
        z: nearT.z, dist_m: nearT.dist * hToM, uncertainty: nearT.uncertainty,
        interpolated: true, method: "nearest-ground",
      };
    }
  }
  if (datasets.length) {
    const nearD = nearestDatasetGround(datasets, X, Y, maxRadius);
    if (nearD && Number.isFinite(nearD.z)) {
      return {
        z: nearD.z, dist_m: nearD.dist * hToM, uncertainty: nearD.spread,
        interpolated: true, method: nearD.method,
      };
    }
  }
  return null;
}

/**
 * Best reference Z (in cloud units) for aligning the scene ground plane under the anchor pole.
 * Never collapses to 0 when real LiDAR / terrain elevations exist.
 */
export function anchorSurfaceZ(
  terrain: Terrain | null, datasets: readonly Dataset[], X: number, Y: number,
  settings: Pick<Settings, "units" | "geo">,
): { z: number; fromAnchor: boolean } | null {
  const hit = resolveCloudGround(terrain, datasets, X, Y, settings, 25);
  if (hit && Number.isFinite(hit.z)) return { z: hit.z, fromAnchor: true };
  if (terrain && Number.isFinite(terrain.zMin)) return { z: terrain.zMin, fromAnchor: false };
  let minZ = Infinity;
  for (const d of datasets) {
    if (Number.isFinite(d.bounds.minZ) && d.bounds.minZ < minZ) minZ = d.bounds.minZ;
  }
  return Number.isFinite(minZ) ? { z: minZ, fromAnchor: false } : null;
}

export function planGroundSnap(
  poles: PoleState[], terrain: Terrain | null, frame: Frame | null,
  settings: Pick<Settings, "units" | "geo">, cloudDatum: string, datasets: readonly Dataset[] = [],
): SnapRow[] {
  const u = unitToFt(settings);
  return poles.map((p) => {
    const row: SnapRow = {
      poleId: p.id, label: p.label, X: null, Y: null,
      original_ft: p.groundElevation_ft ?? null, originalDatum: p.elevationDatum ?? (p.elevationSource === "google" ? "EGM96 (Google)" : p.groundElevation_ft != null ? "not stated" : null),
      ground_ft: null, delta_ft: null, spread_ft: null, interpolated: false, status: "SKIPPED", notes: [],
      nearestDist_ft: null, surfaceMethod: null,
    };
    if (!terrain && !datasets.length) { row.notes.push("No ground surface loaded."); return row; }
    if (!frame) { row.notes.push("Point cloud is not placed relative to the design."); return row; }
    if (!Number.isFinite(p.layoutX_ft) || !Number.isFinite(p.layoutZ_ft ?? 0)) { row.notes.push("Invalid pole position."); return row; }
    const c = designToCloud(frame, u, p.layoutX_ft, p.layoutZ_ft ?? 0);
    if (!Number.isFinite(c.X) || !Number.isFinite(c.Y)) { row.notes.push("Position could not be converted to the cloud's coordinates."); return row; }
    row.X = c.X; row.Y = c.Y;
    const g = resolveCloudGround(terrain, datasets, c.X, c.Y, settings, SNAP_SEARCH_RADIUS_M);
    if (!g) { row.notes.push("Outside ground coverage or over a gap — NEEDS REVIEW."); return row; }
    row.ground_ft = +(g.z * u).toFixed(3);
    row.spread_ft = g.uncertainty != null ? g.uncertainty * u : null;
    row.interpolated = g.interpolated;
    row.nearestDist_ft = g.dist_m > 0 ? +(g.dist_m / 0.3048).toFixed(2) : 0;
    row.surfaceMethod = g.method;
    const sameDatum = row.original_ft != null && p.elevationSource === "pointcloud" && (p.elevationDatum ?? "") === cloudDatum;
    if (row.original_ft != null && sameDatum) row.delta_ft = +(row.ground_ft - row.original_ft).toFixed(3);
    row.status = "READY";
    if (!settings.geo) { row.status = "WARNING"; row.notes.push("Cloud placed manually (no coordinate system) — horizontal position is not verified."); }
    if (g.method === "nearest-surface") {
      row.status = "WARNING";
      row.notes.push(`Snapped to nearest unclassified LiDAR surface (${row.nearestDist_ft?.toFixed(1)} ft away) — review.`);
    } else if (g.method === "nearest-ground") {
      if (g.dist_m > SNAP_DIRECT_RADIUS_M) {
        row.status = "WARNING";
        row.notes.push(`Nearest LiDAR ground is ${row.nearestDist_ft?.toFixed(1)} ft away — review.`);
      } else {
        row.notes.push(`Snapped to nearest LiDAR ground (${row.nearestDist_ft?.toFixed(1)} ft away).`);
      }
    } else if (g.interpolated) {
      row.status = "WARNING";
      row.notes.push("Ground interpolated from neighbouring cells.");
    }
    if (row.spread_ft != null && row.spread_ft > SPREAD_WARN_FT) { row.status = "WARNING"; row.notes.push(`Ground spread ±${row.spread_ft.toFixed(2)} ft in this cell.`); }
    if (row.original_ft != null && !sameDatum) row.notes.push(`Existing elevation (${row.originalDatum}) is a different source/datum — it will be replaced, not corrected.`);
    if (sameDatum && row.delta_ft === 0) row.notes.push("Already on the ground.");
    return row;
  });
}

export type ElevationSnapshot = Record<string, Pick<PoleState, "groundElevation_ft" | "elevationSource" | "elevationDatum" | "elevationUpdatedAt">>;

/** Apply READY (and optionally WARNING) rows. Returns new poles plus an undo snapshot. */
export function applyGroundSnap(poles: PoleState[], rows: SnapRow[], cloudDatum: string, includeWarnings: boolean, onlyIds?: Set<string>) {
  const snap: ElevationSnapshot = {};
  const now = new Date().toISOString();
  let aligned = 0;
  const byId = new Map(rows.map((r) => [r.poleId, r]));
  const next = poles.map((p) => {
    const r = byId.get(p.id);
    if (!r || r.ground_ft == null || (onlyIds && !onlyIds.has(p.id))) return p;
    if (r.status === "SKIPPED" || (r.status === "WARNING" && !includeWarnings)) return p;
    snap[p.id] = { groundElevation_ft: p.groundElevation_ft, elevationSource: p.elevationSource, elevationDatum: p.elevationDatum, elevationUpdatedAt: p.elevationUpdatedAt };
    aligned++;
    return { ...p, groundElevation_ft: r.ground_ft, elevationSource: "pointcloud" as const, elevationDatum: cloudDatum, elevationUpdatedAt: now };
  });
  const considered = rows.filter((r) => !onlyIds || onlyIds.has(r.poleId));
  return {
    poles: next, snapshot: snap,
    summary: { aligned, skipped: considered.filter((r) => r.status === "SKIPPED").length, review: considered.filter((r) => r.status === "WARNING" && !includeWarnings).length },
  };
}

export function undoGroundSnap(poles: PoleState[], snap: ElevationSnapshot) {
  return poles.map((p) => (snap[p.id] ? { ...p, ...snap[p.id] } : p));
}

/** Scene Y (ft) of a pole base: point-cloud elevations are drawn relative to the cloud's design ground level. */
export function sceneBaseY(p: PoleState, cloudRef_ft: number | null) {
  if (cloudRef_ft != null && p.elevationSource !== "pointcloud") return 0;
  return Number.isFinite(p.groundElevation_ft) && p.groundElevation_ft != null
    ? p.groundElevation_ft - (cloudRef_ft ?? 0) : 0;
}

/**
 * Display-only base Y for every pole. Poles with a point-cloud elevation use
 * sceneBaseY. Poles without one would otherwise sit at the cloud reference
 * (the LOWEST ground in the tile) and be buried under the ground points, so
 * they are drawn on the LiDAR ground at their X/Y instead and flagged
 * `provisional`. Nothing is written to the pole — snapping stays explicit.
 */
export function displayBases(
  poles: PoleState[], terrain: Terrain | null, frame: Frame | null,
  settings: Pick<Settings, "units" | "geo">, cloudRef_ft: number | null,
  datasets: readonly Dataset[] = [],
): Map<string, { y: number; provisional: boolean }> {
  const out = new Map<string, { y: number; provisional: boolean }>();
  const u = unitToFt(settings);
  for (const p of poles) {
    if ((p.elevationSource === "pointcloud" && p.groundElevation_ft != null) || (!terrain && !datasets.length) || !frame || cloudRef_ft == null) {
      out.set(p.id, { y: sceneBaseY(p, cloudRef_ft), provisional: false });
      continue;
    }
    const c = designToCloud(frame, u, p.layoutX_ft, p.layoutZ_ft ?? 0);
    let g: { z: number } | null = Number.isFinite(c.X) && Number.isFinite(c.Y) && terrain ? groundAt(terrain, c.X, c.Y) : null;
    if (!g && datasets.length && Number.isFinite(c.X) && Number.isFinite(c.Y)) {
      const near = resolveCloudGround(terrain, datasets, c.X, c.Y, settings, SNAP_DIRECT_RADIUS_M);
      if (near) g = { z: near.z };
    }
    out.set(p.id, g && Number.isFinite(g.z) ? { y: g.z * u - cloudRef_ft, provisional: true } : { y: 0, provisional: false });
  }
  return out;
}

/** Display base for one pole from the live point-cloud state (see displayBases). */
export function liveBase(p: PoleState): { y: number; provisional: boolean } {
  const st = getPointCloudState();
  const o = effectiveOrigin(st);
  const ref = o ? o.z * unitToFt(st.settings) : null;
  return displayBases([p], st.terrain, o, st.settings, ref, st.datasets).get(p.id) ?? { y: 0, provisional: false };
}
export function liveBaseY(p: PoleState): number { return liveBase(p).y; }
