// Route detection, automatic pole placement, CSV↔route matching and
// pre-import validation. Everything works on WGS84 GeoJSON produced by the
// importer pipeline; original coordinates are carried through untouched.

import type { FeatureCollection, Geometry, Position } from "geojson";
import type { EngineeringFeatureProperties } from "@/lib/importers/types";
import type { CsvPoleRecord } from "./csv";
import type { NetworkTypePreset } from "./network-types";
import { isRouteLayer } from "./network-types";

export interface NetworkRoute {
  id: string;
  name: string;
  layer: string;
  entityType: string;
  /** WGS84 [lng, lat, z?] vertices, exactly as imported. */
  coords: Position[];
  length_ft: number;
  reversed?: boolean;
}

export interface NetworkPole {
  id: string;
  poleNumber: string;
  lng: number;
  lat: number;
  z?: number;
  /** Routes whose endpoints produced this pole. */
  routeIds: string[];
  sequence: number;
  source: "dxf" | "csv" | "dxf+csv" | "manual";
  attributes: Record<string, string | number>;
  csvRowIndex?: number;
}

export interface NetworkModel {
  routes: NetworkRoute[];
  poles: NetworkPole[];
}

const FT_PER_M = 3.280839895;

export function haversine_ft(a: Position, b: Position): number {
  const R = 6371008.8;
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLng = (b[0] - a[0]) * toRad;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s))) * FT_PER_M;
}

function lineLength_ft(coords: Position[]): number {
  let t = 0;
  for (let i = 1; i < coords.length; i++) t += haversine_ft(coords[i - 1], coords[i]);
  return t;
}

// -------------------------------------------------------------- route detect

export interface RouteDetectOptions {
  preset?: NetworkTypePreset;
  /** Only keep lines on layers matching the preset hints. */
  restrictToPresetLayers?: boolean;
  /** Layers explicitly selected by the user (overrides preset hints). */
  layers?: string[];
}

export function detectRoutes(
  fc: FeatureCollection<Geometry, EngineeringFeatureProperties>,
  opts: RouteDetectOptions = {},
): NetworkRoute[] {
  const routes: NetworkRoute[] = [];
  let n = 0;
  const layerFilter = opts.layers?.length ? new Set(opts.layers) : null;

  for (const f of fc.features) {
    const g = f.geometry;
    if (!g) continue;
    const layer = String(f.properties?.layer ?? "0");
    if (layerFilter && !layerFilter.has(layer)) continue;
    if (!layerFilter && opts.restrictToPresetLayers && opts.preset && !isRouteLayer(opts.preset, layer)) continue;

    const push = (coords: Position[]) => {
      if (coords.length < 2) return;
      n++;
      routes.push({
        id: `route-${n}`,
        name: `Line ${n}`,
        layer,
        entityType: String(f.properties?.entityType ?? g.type),
        coords: coords.map((c) => [...c] as Position),
        length_ft: lineLength_ft(coords),
      });
    };

    if (g.type === "LineString") push(g.coordinates as Position[]);
    else if (g.type === "MultiLineString") (g.coordinates as Position[][]).forEach(push);
  }
  return routes;
}

/** Distinct layer names carrying line work, with counts. */
export function routeLayerSummary(routes: NetworkRoute[]): { layer: string; count: number }[] {
  const m = new Map<string, number>();
  for (const r of routes) m.set(r.layer, (m.get(r.layer) ?? 0) + 1);
  return [...m.entries()].map(([layer, count]) => ({ layer, count })).sort((a, b) => b.count - a.count);
}

// --------------------------------------------------- automatic pole placement

export interface PlacementOptions {
  /** Endpoint snapping tolerance in feet. */
  tolerance_ft?: number;
  /** Also drop a structure at every interior vertex (PI point). */
  includeVertices?: boolean;
  labelPrefix?: string;
  startIndex?: number;
}

/**
 * Cluster route endpoints (and optionally interior vertices) into poles.
 * Endpoints shared by consecutive routes collapse into a single pole:
 *   Line1 start → Pole 1, Line1 end + Line2 start → Pole 2, …
 * Disconnected routes simply start a new sequence; no duplicates are made.
 */
export function placePoles(routes: NetworkRoute[], opts: PlacementOptions = {}): NetworkPole[] {
  const tol = opts.tolerance_ft ?? 3;
  const prefix = opts.labelPrefix ?? "P";
  const poles: NetworkPole[] = [];
  // Spatial hash so 100k+ nodes stay O(n).
  const cell = Math.max(1e-7, tol / 364000); // ~ft → degrees
  const grid = new Map<string, number[]>();
  const key = (lng: number, lat: number) => `${Math.floor(lng / cell)}:${Math.floor(lat / cell)}`;

  const findNear = (p: Position): NetworkPole | null => {
    const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell);
    let best: NetworkPole | null = null;
    let bestD = Infinity;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const idx of grid.get(`${cx + dx}:${cy + dy}`) ?? []) {
        const cand = poles[idx];
        const d = haversine_ft([cand.lng, cand.lat], p);
        if (d <= tol && d < bestD) { best = cand; bestD = d; }
      }
    }
    return best;
  };

  const add = (p: Position, routeId: string) => {
    const existing = findNear(p);
    if (existing) {
      if (!existing.routeIds.includes(routeId)) existing.routeIds.push(routeId);
      return existing;
    }
    const seq = (opts.startIndex ?? 0) + poles.length + 1;
    const pole: NetworkPole = {
      id: `np-${seq}`,
      poleNumber: `${prefix}${seq}`,
      lng: p[0], lat: p[1],
      z: p[2] != null ? Number(p[2]) : undefined,
      routeIds: [routeId],
      sequence: seq,
      source: "dxf",
      attributes: {},
    };
    poles.push(pole);
    const k = key(pole.lng, pole.lat);
    const bucket = grid.get(k);
    if (bucket) bucket.push(poles.length - 1); else grid.set(k, [poles.length - 1]);
    return pole;
  };

  for (const r of routes) {
    const pts = opts.includeVertices ? r.coords : [r.coords[0], r.coords[r.coords.length - 1]];
    for (const p of pts) add(p, r.id);
  }
  return poles;
}

// ------------------------------------------------------------ CSV → poles

export interface MergeOptions {
  tolerance_ft?: number;
  /** Convert CSV X/Y into WGS84. Supplied by the caller (project CRS aware). */
  projectXY?: (x: number, y: number) => { lng: number; lat: number } | null;
  labelPrefix?: string;
}

export interface MergeReport {
  matchedByNumber: number;
  matchedByCoords: number;
  snappedToRoute: number;
  created: number;
  unplaced: number[];
}

/**
 * Merge CSV records into the pole set. Matching priority:
 *   1. Pole Number   2. X/Y (or lat/lng) coordinates   3. Nearest route position
 * Existing poles are updated in place — never duplicated.
 */
export function mergeCsv(
  poles: NetworkPole[],
  routes: NetworkRoute[],
  records: CsvPoleRecord[],
  opts: MergeOptions = {},
): { poles: NetworkPole[]; report: MergeReport } {
  const tol = opts.tolerance_ft ?? 25;
  const out = poles.map((p) => ({ ...p, routeIds: [...p.routeIds], attributes: { ...p.attributes } }));
  const byNumber = new Map<string, NetworkPole>();
  for (const p of out) byNumber.set(p.poleNumber.trim().toUpperCase(), p);
  const report: MergeReport = { matchedByNumber: 0, matchedByCoords: 0, snappedToRoute: 0, created: 0, unplaced: [] };

  for (const rec of records) {
    const coord = csvCoord(rec, opts.projectXY);
    let target: NetworkPole | undefined;

    if (rec.poleNumber) target = byNumber.get(rec.poleNumber.trim().toUpperCase());
    if (target) report.matchedByNumber++;

    if (!target && coord) {
      let bestD = Infinity;
      for (const p of out) {
        const d = haversine_ft([p.lng, p.lat], [coord.lng, coord.lat]);
        if (d < bestD) { bestD = d; target = d <= tol ? p : target; }
      }
      if (target) report.matchedByCoords++;
    }

    if (!target && coord && routes.length) {
      const near = nearestOnRoutes(routes, coord);
      if (near && near.distance_ft <= tol) {
        target = out.find((p) => haversine_ft([p.lng, p.lat], near.point) <= tol);
        if (target) report.snappedToRoute++;
      }
    }

    if (!target) {
      if (!coord) { report.unplaced.push(rec.rowIndex); continue; }
      const seq = out.length + 1;
      target = {
        id: `np-csv-${seq}`,
        poleNumber: rec.poleNumber?.trim() || `${opts.labelPrefix ?? "P"}${seq}`,
        lng: coord.lng, lat: coord.lat,
        routeIds: [], sequence: seq, source: "csv", attributes: {},
      };
      // Snap onto the nearest route when close enough.
      const near = routes.length ? nearestOnRoutes(routes, coord) : null;
      if (near && near.distance_ft <= tol) {
        target.lng = near.point[0]; target.lat = near.point[1];
        target.routeIds = [near.routeId];
        report.snappedToRoute++;
      }
      out.push(target);
      byNumber.set(target.poleNumber.toUpperCase(), target);
      report.created++;
    } else if (target.source === "dxf") {
      target.source = "dxf+csv";
    }

    applyRecord(target, rec);
  }
  return { poles: out, report };
}

function csvCoord(
  rec: CsvPoleRecord,
  projectXY?: (x: number, y: number) => { lng: number; lat: number } | null,
): { lng: number; lat: number } | null {
  if (rec.lat != null && rec.lng != null && Math.abs(rec.lat) <= 90 && Math.abs(rec.lng) <= 180) {
    return { lng: rec.lng, lat: rec.lat };
  }
  if (rec.x != null && rec.y != null && projectXY) return projectXY(rec.x, rec.y);
  if (rec.x != null && rec.y != null && Math.abs(rec.y) <= 90 && Math.abs(rec.x) <= 180) {
    return { lng: rec.x, lat: rec.y };
  }
  return null;
}

function applyRecord(p: NetworkPole, rec: CsvPoleRecord) {
  if (rec.poleNumber) p.poleNumber = rec.poleNumber.trim();
  if (rec.elevation_ft != null) p.z = rec.elevation_ft;
  p.csvRowIndex = rec.rowIndex;
  const copy: (keyof CsvPoleRecord)[] = [
    "height_ft", "poleClass", "material", "crossArmHeight_ft", "poleType", "foundation",
    "stay", "guy", "transformer", "equipment", "conductor", "attachments", "remarks",
    "x", "y", "elevation_ft",
  ];
  for (const k of copy) {
    const v = rec[k];
    if (v != null && v !== "") p.attributes[k] = v as string | number;
  }
  for (const [k, v] of Object.entries(rec.custom)) p.attributes[k] = v;
}

export function nearestOnRoutes(
  routes: NetworkRoute[],
  target: { lng: number; lat: number },
): { routeId: string; point: Position; distance_ft: number } | null {
  let best: { routeId: string; point: Position; distance_ft: number } | null = null;
  for (const r of routes) {
    for (let i = 1; i < r.coords.length; i++) {
      const p = closestOnSegment(r.coords[i - 1], r.coords[i], [target.lng, target.lat]);
      const d = haversine_ft(p, [target.lng, target.lat]);
      if (!best || d < best.distance_ft) best = { routeId: r.id, point: p, distance_ft: d };
    }
  }
  return best;
}

function closestOnSegment(a: Position, b: Position, p: Position): Position {
  const k = Math.cos((a[1] * Math.PI) / 180) || 1;
  const ax = a[0] * k, ay = a[1], bx = b[0] * k, by = b[1], px = p[0] * k, py = p[1];
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return [a[0], a[1]];
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// ---------------------------------------------------------------- validation

export type IssueSeverity = "error" | "warning" | "info";

export interface ValidationIssue {
  code: string;
  severity: IssueSeverity;
  message: string;
  count?: number;
  fixable?: boolean;
}

export interface ValidationReport {
  issues: ValidationIssue[];
  errors: number;
  warnings: number;
  ok: boolean;
}

export interface ValidateInput {
  routes: NetworkRoute[];
  poles: NetworkPole[];
  records?: CsvPoleRecord[];
  preset?: NetworkTypePreset;
  crs?: string;
  unsupportedEntities?: string[];
  tolerance_ft?: number;
}

export function validateNetwork(input: ValidateInput): ValidationReport {
  const issues: ValidationIssue[] = [];
  const { routes, poles, records = [], preset, crs } = input;
  const tol = input.tolerance_ft ?? 3;

  if (!crs) issues.push({ code: "missing_crs", severity: "error", message: "No coordinate reference system assigned — select one before importing.", fixable: true });

  // Geometry
  let zeroLen = 0, invalid = 0, selfInt = 0;
  const seen = new Map<string, number>();
  let dupRoutes = 0;
  for (const r of routes) {
    if (r.coords.some((c) => !Number.isFinite(c[0]) || !Number.isFinite(c[1]) || Math.abs(c[1]) > 90)) invalid++;
    if (r.length_ft < 0.01) zeroLen++;
    if (selfIntersects(r.coords)) selfInt++;
    const sig = r.coords.map((c) => `${c[0].toFixed(8)},${c[1].toFixed(8)}`).join("|");
    seen.set(sig, (seen.get(sig) ?? 0) + 1);
  }
  for (const c of seen.values()) if (c > 1) dupRoutes += c - 1;
  if (invalid) issues.push({ code: "invalid_geometry", severity: "error", message: `${invalid} route(s) contain invalid coordinates.`, count: invalid });
  if (zeroLen) issues.push({ code: "zero_length", severity: "warning", message: `${zeroLen} zero-length line(s) will be skipped.`, count: zeroLen, fixable: true });
  if (selfInt) issues.push({ code: "self_intersect", severity: "warning", message: `${selfInt} route(s) self-intersect.`, count: selfInt });
  if (dupRoutes) issues.push({ code: "duplicate_routes", severity: "warning", message: `${dupRoutes} duplicate route(s) detected.`, count: dupRoutes, fixable: true });

  // Connectivity
  const connected = new Set<string>();
  for (const p of poles) if (p.routeIds.length > 1) p.routeIds.forEach((id) => connected.add(id));
  const orphan = routes.filter((r) => !connected.has(r.id)).length;
  if (orphan) issues.push({ code: "missing_connections", severity: "info", message: `${orphan} route(s) are not connected to any other route (new pole sequence started).`, count: orphan });

  // Poles
  const numbers = new Map<string, number>();
  for (const p of poles) numbers.set(p.poleNumber.toUpperCase(), (numbers.get(p.poleNumber.toUpperCase()) ?? 0) + 1);
  const dupNum = [...numbers.values()].filter((n) => n > 1).length;
  if (dupNum) issues.push({ code: "duplicate_pole_numbers", severity: "error", message: `${dupNum} duplicate pole number(s).`, count: dupNum, fixable: true });

  let dupCoord = 0;
  const coordKeys = new Set<string>();
  for (const p of poles) {
    const k = `${p.lng.toFixed(8)},${p.lat.toFixed(8)}`;
    if (coordKeys.has(k)) dupCoord++; else coordKeys.add(k);
  }
  if (dupCoord) issues.push({ code: "duplicate_coordinates", severity: "warning", message: `${dupCoord} pole(s) share identical coordinates (tolerance ${tol} ft).`, count: dupCoord, fixable: true });

  const badCoord = poles.filter((p) => !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180).length;
  if (badCoord) issues.push({ code: "invalid_coordinates", severity: "error", message: `${badCoord} pole(s) have invalid coordinates.`, count: badCoord });

  // CSV / preset rules
  if (preset?.rules.requirePoleNumber) {
    const missing = poles.filter((p) => !p.poleNumber.trim()).length;
    if (missing) issues.push({ code: "empty_required", severity: "error", message: `${missing} pole(s) missing a pole number.`, count: missing, fixable: true });
  }
  if (preset?.rules.requireElevation) {
    const missing = poles.filter((p) => p.z == null).length;
    if (missing) issues.push({ code: "missing_elevation", severity: "warning", message: `${missing} pole(s) missing elevation.`, count: missing });
  }
  if (records.length) {
    for (const r of records) {
      if (r.coordError) {
        issues.push({
          code: "invalid_row_coordinates",
          severity: "error",
          message: `Row ${r.rowIndex + 1}${r.poleNumber ? ` (${r.poleNumber})` : ""}: ${r.coordError}`,
        });
      }
    }
    const noCoord = records.filter((r) => !r.coordError && r.lat == null && r.x == null && !r.poleNumber).length;
    if (noCoord) issues.push({ code: "csv_unplaceable", severity: "warning", message: `${noCoord} CSV row(s) have neither a pole number nor coordinates.`, count: noCoord });
  }

  if (input.unsupportedEntities?.length) {
    issues.push({
      code: "unsupported_entities", severity: "info",
      message: `Ignored unsupported DXF object(s): ${[...new Set(input.unsupportedEntities)].slice(0, 8).join(", ")}`,
      count: input.unsupportedEntities.length,
    });
  }

  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.filter((i) => i.severity === "warning").length;
  return { issues, errors, warnings, ok: errors === 0 };
}

/** Apply the automatic fixes offered by the validation report. */
export function autoFix(model: NetworkModel): { model: NetworkModel; fixed: number } {
  let fixed = 0;
  const sigs = new Set<string>();
  const routes = model.routes.filter((r) => {
    if (r.length_ft < 0.01) { fixed++; return false; }
    const sig = r.coords.map((c) => `${c[0].toFixed(8)},${c[1].toFixed(8)}`).join("|");
    if (sigs.has(sig)) { fixed++; return false; }
    sigs.add(sig);
    return true;
  });

  const used = new Set<string>();
  const poles = model.poles.map((p) => {
    let num = p.poleNumber.trim() || `P${p.sequence}`;
    if (used.has(num.toUpperCase())) {
      let i = 2;
      while (used.has(`${num}-${i}`.toUpperCase())) i++;
      num = `${num}-${i}`;
      fixed++;
    }
    used.add(num.toUpperCase());
    return { ...p, poleNumber: num };
  });
  return { model: { routes, poles }, fixed };
}

function selfIntersects(coords: Position[]): boolean {
  if (coords.length > 400) return false; // keep large polylines cheap
  for (let i = 1; i < coords.length; i++) {
    for (let j = i + 2; j < coords.length; j++) {
      if (i === 1 && j === coords.length - 1) continue;
      if (segIntersect(coords[i - 1], coords[i], coords[j - 1], coords[j])) return true;
    }
  }
  return false;
}
function segIntersect(a: Position, b: Position, c: Position, d: Position): boolean {
  const o = (p: Position, q: Position, r: Position) =>
    Math.sign((q[1] - p[1]) * (r[0] - q[0]) - (q[0] - p[0]) * (r[1] - q[1]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}
