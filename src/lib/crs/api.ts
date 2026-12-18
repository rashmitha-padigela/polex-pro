// Client for POLE X PRO World Coordinate System registry and transformations.
// Uses the built-in EPSG/State Plane/UTM/World catalog + PostGIS spatial_ref_sys
// out of the box, and optionally routes to an external PROJ service if VITE_CRS_API_URL is set.

import {
  BUILT_IN_NAD27,
  BUILT_IN_NAD83,
  BUILT_IN_UTM,
  BUILT_IN_WORLD,
  buildCrsDetails,
  getBuiltInRecord,
  localTransformPoints,
  parseLocalPrjOrCustom,
  recordToSummary,
  rowToRecord,
} from "./built-in-catalog";
import { getSpatialRefSysDetail, searchSpatialRefSys } from "./crs.functions";

export type CrsType =
  | "PROJECTED_CRS"
  | "GEOGRAPHIC_2D_CRS"
  | "GEOGRAPHIC_3D_CRS"
  | "VERTICAL_CRS"
  | "COMPOUND_CRS"
  | "GEOCENTRIC_CRS";

export type Bbox = [number, number, number, number]; // [west, south, east, north]

export interface CrsHealth {
  status: string;
  proj_version: string;
  epsg_version: string;
  epsg_date: string;
  grids_installed: string[];
}

export interface CrsSummary {
  id: string;
  name: string;
  type: CrsType | string;
  deprecated: boolean;
  area_of_use: string;
  bbox: Bbox | null;
  projection?: string | null;
}

export interface CrsAxis {
  name: string;
  unit: string;
  unit_to_metre: number | null;
}

export interface CrsDetails {
  id?: string;
  name: string;
  type: CrsType | string;
  datum: string;
  ellipsoid: {
    name?: string;
    semi_major_m: number;
    inverse_flattening: number;
  };
  axes: CrsAxis[];
  area_of_use: {
    name: string;
    bbox: Bbox | null;
  };
  projection_method: string | null;
  parameters: Record<string, { value: number | string; unit: string }>;
  wkt2: string;
  wkt1_esri: string;
  projjson: Record<string, unknown> | string;
  proj_string: string;
}

export interface TransformWarning {
  level: "red" | "yellow" | "amber" | "info" | string;
  message: string;
}

export interface TransformResponse {
  operation: {
    description: string;
    accuracy_m: number | null;
    grids_needed: string[];
    grids_available: boolean;
  };
  warnings: TransformWarning[];
  points: [number, number][];
}

export interface ScaleFactorResponse {
  meridional_scale: number;
  parallel_scale: number;
  meridian_convergence_deg: number;
}

export interface PrjIdentifyResponse {
  parsed_name: string | null;
  datum: string | null;
  units: string[];
  matches: { id: string; confidence: number; name?: string }[];
  best_epsg: string | null;
}

export interface UnitsResponse {
  [key: string]: unknown;
}

const OVERRIDE_KEY = "polex.crsApiUrl";

export function getCrsApiBaseUrl(): string {
  const envUrl = (import.meta.env["VITE_CRS_API_URL"] as string | undefined)?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, "");
  if (typeof window !== "undefined") {
    const saved = window.localStorage.getItem(OVERRIDE_KEY)?.trim();
    if (saved) return saved.replace(/\/+$/, "");
  }
  return "";
}

export function setCrsApiUrlOverride(url: string) {
  if (typeof window === "undefined") return;
  const clean = url.trim().replace(/\/+$/, "");
  if (clean) window.localStorage.setItem(OVERRIDE_KEY, clean);
  else window.localStorage.removeItem(OVERRIDE_KEY);
}

export class CrsApiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "CrsApiError";
    this.status = status;
  }
}

async function crsFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getCrsApiBaseUrl();
  if (!base) {
    throw new CrsApiError(
      "CRS API URL is not configured. Set VITE_CRS_API_URL or enter your CRS service URL in the dialog.",
    );
  }
  const url = `${base}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { detail?: string; message?: string; error?: string };
      detail = body.detail || body.message || body.error || detail;
    } catch { /* ignore */ }
    throw new CrsApiError(`CRS API ${res.status}: ${detail}`, res.status);
  }
  return (await res.json()) as T;
}

export async function fetchCrsHealth(): Promise<CrsHealth> {
  if (getCrsApiBaseUrl()) return crsFetch<CrsHealth>("/health");
  return {
    status: "built-in",
    proj_version: "proj4js + PostGIS spatial_ref_sys",
    epsg_version: "8,500+ EPSG/ESRI",
    epsg_date: "Built-in",
    grids_installed: ["NAD27/NAD83 built-in"],
  };
}

export interface SearchCrsParams {
  q?: string;
  auth?: string;
  type?: CrsType;
  west?: number;
  south?: number;
  east?: number;
  north?: number;
  deprecated?: boolean;
  limit?: number;
}

function bboxIntersects(a: Bbox | null, b: Bbox): boolean {
  if (!a) return false;
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export async function searchCrs(params: SearchCrsParams): Promise<CrsSummary[]> {
  if (getCrsApiBaseUrl()) {
    const sp = new URLSearchParams();
    if (params.q) sp.set("q", params.q);
    if (params.auth) sp.set("auth", params.auth);
    if (params.type) sp.set("type", params.type);
    if (params.west != null) sp.set("west", String(params.west));
    if (params.south != null) sp.set("south", String(params.south));
    if (params.east != null) sp.set("east", String(params.east));
    if (params.north != null) sp.set("north", String(params.north));
    if (params.deprecated != null) sp.set("deprecated", String(params.deprecated));
    if (params.limit != null) sp.set("limit", String(params.limit));
    return crsFetch<CrsSummary[]>(`/crs/search?${sp.toString()}`);
  }

  // If searching by map bbox, filter built-in zones (tightest area first)
  if (params.west != null && params.south != null && params.east != null && params.north != null) {
    const queryBox: Bbox = [params.west, params.south, params.east, params.north];
    const q = (params.q ?? "").trim().toLowerCase();
    const pool = [...BUILT_IN_NAD83, ...BUILT_IN_NAD27, ...BUILT_IN_UTM, ...BUILT_IN_WORLD];
    const filtered = pool
      .filter((r) => bboxIntersects(r.bbox, queryBox))
      .filter((r) => !q || `${r.id} ${r.displayLabel} ${r.area_of_use}`.toLowerCase().includes(q));
    filtered.sort((a, b) => {
      const area = (bb: Bbox | null) => (bb ? Math.abs((bb[2] - bb[0]) * (bb[3] - bb[1])) : 1e9);
      return area(a.bbox) - area(b.bbox);
    });
    return filtered.slice(0, params.limit ?? 200).map(recordToSummary);
  }

  // Live query against PostGIS spatial_ref_sys for EPSG / ESRI
  if (params.auth === "EPSG" || params.auth === "ESRI") {
    try {
      const rows = await searchSpatialRefSys({
        data: {
          auth: params.auth,
          ...(params.q ? { q: params.q } : {}),
          limit: Math.min(params.limit ?? 200, 300),
        },
      });
      return rows.map((r) => recordToSummary(rowToRecord(r)));
    } catch {
      // Offline/unauthenticated fallback to built-in EPSG records
      const q = (params.q ?? "").trim().toLowerCase();
      const pool = [...BUILT_IN_WORLD, ...BUILT_IN_NAD83, ...BUILT_IN_NAD27, ...BUILT_IN_UTM];
      return pool
        .filter((r) => !q || `${r.id} ${r.displayLabel} ${r.area_of_use}`.toLowerCase().includes(q))
        .slice(0, params.limit ?? 200)
        .map(recordToSummary);
    }
  }

  // World / generic search
  const q = (params.q ?? "").trim().toLowerCase();
  const worldBase = BUILT_IN_WORLD.filter(
    (r) => !q || `${r.id} ${r.displayLabel} ${r.area_of_use}`.toLowerCase().includes(q),
  );
  if (q && q !== "world") {
    try {
      const rows = await searchSpatialRefSys({ data: { auth: "ALL", q, limit: 150 } });
      const seen = new Set(worldBase.map((r) => r.id));
      const merged = [...worldBase.map(recordToSummary)];
      for (const row of rows) {
        const rec = rowToRecord(row);
        if (!seen.has(rec.id)) {
          seen.add(rec.id);
          merged.push(recordToSummary(rec));
        }
      }
      return merged.slice(0, params.limit ?? 200);
    } catch {
      return worldBase.map(recordToSummary);
    }
  }
  return worldBase.map(recordToSummary);
}

export async function fetchStatePlaneCrs(
  datum: "NAD83" | "NAD27",
  units?: "ftUS" | "m" | "ft",
): Promise<CrsSummary[]> {
  if (getCrsApiBaseUrl()) {
    const sp = new URLSearchParams({ datum });
    if (units) sp.set("units", units);
    return crsFetch<CrsSummary[]>(`/crs/state-plane?${sp.toString()}`);
  }
  const list = datum === "NAD83" ? BUILT_IN_NAD83 : BUILT_IN_NAD27;
  return list.map(recordToSummary);
}

export async function fetchUtmCrs(datum?: string): Promise<CrsSummary[]> {
  if (getCrsApiBaseUrl()) {
    const sp = new URLSearchParams();
    if (datum) sp.set("datum", datum);
    const qs = sp.toString();
    return crsFetch<CrsSummary[]>(`/crs/utm${qs ? `?${qs}` : ""}`);
  }
  const d = datum?.trim().toUpperCase();
  const list = d ? BUILT_IN_UTM.filter((r) => r.name.toUpperCase().includes(d)) : BUILT_IN_UTM;
  return list.map(recordToSummary);
}

export async function fetchCrsDetails(id: string): Promise<CrsDetails> {
  if (getCrsApiBaseUrl()) {
    const sp = new URLSearchParams({ id });
    return crsFetch<CrsDetails>(`/crs/details?${sp.toString()}`);
  }
  const local = getBuiltInRecord(id);
  if (local) return buildCrsDetails(local);
  try {
    const row = await getSpatialRefSysDetail({ data: { id } });
    if (row) return buildCrsDetails(rowToRecord(row));
  } catch {
    // Fall through to clear not-found error when spatial_ref_sys is unavailable.
  }
  throw new CrsApiError(`Coordinate system "${id}" was not found in the built-in registry.`);
}

export async function transformPoints(payload: {
  source_crs: string;
  target_crs: string;
  points: [number, number][];
  bbox?: Bbox;
}): Promise<TransformResponse> {
  if (getCrsApiBaseUrl()) {
    return crsFetch<TransformResponse>("/transform", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }
  return localTransformPoints(payload);
}

export const TRANSFORM_BATCH_SIZE = 5000;

/** Reproject arbitrary point arrays in batches of up to 5,000 points with progress reporting. */
export async function transformPointsBatched(
  payload: {
    source_crs: string;
    target_crs: string;
    points: [number, number][];
    bbox?: Bbox;
  },
  onProgress?: (completed: number, total: number) => void,
): Promise<TransformResponse> {
  const total = payload.points.length;
  if (total === 0) {
    return {
      operation: { description: "No points", accuracy_m: 0, grids_needed: [], grids_available: true },
      warnings: [],
      points: [],
    };
  }
  const allPoints: [number, number][] = [];
  const warningMap = new Map<string, TransformWarning>();
  let lastOp: TransformResponse["operation"] = {
    description: "",
    accuracy_m: null,
    grids_needed: [],
    grids_available: true,
  };

  for (let i = 0; i < total; i += TRANSFORM_BATCH_SIZE) {
    const slice = payload.points.slice(i, i + TRANSFORM_BATCH_SIZE);
    const res = await transformPoints({
      source_crs: payload.source_crs,
      target_crs: payload.target_crs,
      points: slice,
      ...(payload.bbox ? { bbox: payload.bbox } : {}),
    });
    lastOp = res.operation;
    for (const w of res.warnings ?? []) {
      warningMap.set(`${w.level}:${w.message}`, w);
    }
    allPoints.push(...res.points);
    onProgress?.(Math.min(i + slice.length, total), total);
  }

  return {
    operation: lastOp,
    warnings: Array.from(warningMap.values()),
    points: allPoints,
  };
}

export function fetchScaleFactor(payload: {
  crs: string;
  lon: number;
  lat: number;
}): Promise<ScaleFactorResponse> {
  return crsFetch<ScaleFactorResponse>("/scale-factor", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function identifyPrj(text: string): Promise<PrjIdentifyResponse> {
  if (getCrsApiBaseUrl()) {
    return crsFetch<PrjIdentifyResponse>("/prj/identify", {
      method: "POST",
      body: JSON.stringify({ text }),
    });
  }
  const parsed = parseLocalPrjOrCustom(text);
  if (!parsed.identify.best_epsg && parsed.identify.parsed_name) {
    try {
      const rows = await searchSpatialRefSys({
        data: { auth: "ALL", q: parsed.identify.parsed_name.slice(0, 60), limit: 5 },
      });
      for (const row of rows) {
        const rec = rowToRecord(row);
        if (!parsed.identify.matches.some((m) => m.id === rec.id)) {
          parsed.identify.matches.push({ id: rec.id, confidence: 0.85, name: rec.displayLabel });
        }
      }
      if (!parsed.identify.best_epsg && parsed.identify.matches[0]) {
        parsed.identify.best_epsg = parsed.identify.matches[0].id;
      }
    } catch { /* keep local parsed ID */ }
  }
  if (!parsed.identify.best_epsg) {
    parsed.identify.best_epsg = parsed.id;
  }
  return parsed.identify;
}

export async function suggestCrsFromData(payload: {
  x: number[];
  y: number[];
  limit?: number;
}): Promise<CrsSummary[]> {
  if (getCrsApiBaseUrl()) {
    return crsFetch<CrsSummary[]>("/crs/suggest", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }
  const xs = payload.x.filter(Number.isFinite);
  const ys = payload.y.filter(Number.isFinite);
  if (!xs.length || !ys.length) return [];
  const maxX = Math.max(...xs.map(Math.abs));
  const maxY = Math.max(...ys.map(Math.abs));
  if (maxX <= 180 && maxY <= 90) {
    return BUILT_IN_WORLD.filter((r) => r.proj4.includes("+proj=longlat")).map(recordToSummary);
  }
  return [...BUILT_IN_NAD83.slice(0, 15), ...BUILT_IN_UTM.slice(0, 10)].map(recordToSummary);
}

export function fetchCrsUnits(): Promise<UnitsResponse> {
  return crsFetch<UnitsResponse>("/units");
}

/** Check how many lon/lat points fall outside a CRS area-of-use bbox [w, s, e, n]. */
export function countPointsOutsideBbox(
  lonLatPoints: [number, number][],
  bbox: Bbox | null | undefined,
): number {
  if (!bbox) return 0;
  const [west, south, east, north] = bbox;
  let outside = 0;
  for (const [lon, lat] of lonLatPoints) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) { outside++; continue; }
    const inLat = lat >= south && lat <= north;
    const inLon = west <= east ? lon >= west && lon <= east : lon >= west || lon <= east;
    if (!inLat || !inLon) outside++;
  }
  return outside;
}