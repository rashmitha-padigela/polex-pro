// Universal 3D cable-to-cable crossing & proximity clearance engine.
// This module only derives presentation results from the current sheet; it
// never mutates project geometry, saved sheets, conductor endpoints or stations.
import { clearanceStatus, lineClassOf, type AutoClearanceStatus, type LineClass } from "./clearances";
import { elevationAt, type Alignment, type ConductorSeries, type PlanFrame, type SheetData, type Structure } from "./model";

export type CrossingGeometryKind = "intersection" | "proximity" | "vertical_crossover";
export type CrossingStatusLabel = "PASS" | "WARN" | "FAIL" | "NOT VERIFIED";

export interface CrossingRequirement {
  required_ft: number | null;
  requiredHorizontal_ft: number | null;
  rule: string;
  reason?: string;
}

export interface CrossingOptions {
  /** Include non-intersecting spans within close 3D proximity (default true). */
  includeProximity?: boolean;
  /** Override maximum horizontal screening distance (ft) for proximity detection. */
  proximityThreshold_ft?: number;
}

export interface CrossingClearance {
  id: string;
  crossingType: CrossingGeometryKind;
  pairCategory: string;
  upperSpanId: string;
  lowerSpanId: string;
  upperFromPoleId: string;
  upperToPoleId: string;
  upperFromLabel: string;
  upperToLabel: string;
  lowerFromPoleId: string;
  lowerToPoleId: string;
  lowerFromLabel: string;
  lowerToLabel: string;
  upperLabel: string;
  lowerLabel: string;
  upperClass: LineClass;
  lowerClass: LineClass;
  upperConductorType?: string;
  lowerConductorType?: string;
  upperVoltage_kV: number | null;
  lowerVoltage_kV: number | null;
  upperSize?: string;
  lowerSize?: string;
  upperSag_ft: number | null;
  lowerSag_ft: number | null;
  upperSagBasis?: string;
  lowerSagBasis?: string;
  /** Normalised plan location shared by both crossing spans. */
  plan: [number, number];
  /** Exact normalised plan location on each span at crossing / closest approach. */
  upperPlanPoint: [number, number];
  lowerPlanPoint: [number, number];
  /** Normalised plan endpoints of the upper and lower spans (display only). */
  upperSegment: [[number, number], [number, number]];
  lowerSegment: [[number, number], [number, number]];
  worldX_ft: number;
  worldZ_ft: number;
  upperWorldX_ft: number;
  upperWorldZ_ft: number;
  lowerWorldX_ft: number;
  lowerWorldZ_ft: number;
  upperStation_ft: number | null;
  lowerStation_ft: number | null;
  upperElevation_ft: number | null;
  lowerElevation_ft: number | null;
  vertical_ft: number | null;
  /** Centreline horizontal separation at the crossing (0 at plan intersection, >0 at proximity). */
  horizontal_ft: number;
  /** Shortest 3D Euclidean distance between the two conductor curves (ft), when elevations exist. */
  distance3d_ft: number | null;
  requiredVertical_ft: number | null;
  /** NESC Rule 233B horizontal clearance minimum when codified, else null. */
  requiredHorizontal_ft: number | null;
  angle_deg: number;
  status: AutoClearanceStatus;
  statusLabel: CrossingStatusLabel;
  rule: string;
  reason?: string;
}

interface SpanGeometry {
  alignment: Alignment;
  from: Structure;
  to: Structure;
  series?: ConductorSeries;
  lineClass: LineClass;
  p0: XY;
  p1: XY;
  elFrom: number | null;
  elTo: number | null;
  sag: number;
  hasSag: boolean;
  approxAttachment: boolean;
}

interface XY { x: number; z: number }
interface XYZ { x: number; y: number; z: number }

const cross = (a: XY, b: XY) => a.x * b.z - a.z * b.x;
const sub = (a: XY, b: XY): XY => ({ x: a.x - b.x, z: a.z - b.z });
const SQRT3 = Math.sqrt(3);
const ADDER_FT_PER_KV = 0.4 / 12; // NESC Rule 233B2 / 233C2a: 0.4 in per kV above 22 kV

export function crossingStatusLabel(status: AutoClearanceStatus): CrossingStatusLabel {
  if (status === "pass") return "PASS";
  if (status === "warn") return "WARN";
  if (status === "fail") return "FAIL";
  return "NOT VERIFIED";
}

export function planToWorld(frame: PlanFrame, px: number, py: number): XY {
  const size = Math.max(1e-9, 1 - 2 * frame.pad);
  return {
    x: frame.minX + ((px - frame.pad) / size) * frame.width,
    z: frame.minZ + ((py - frame.pad) / size) * frame.height,
  };
}

export function worldToPlan(frame: PlanFrame, point: XY): [number, number] {
  const size = Math.max(1e-9, 1 - 2 * frame.pad);
  return [
    frame.pad + ((point.x - frame.minX) / frame.width) * size,
    frame.pad + ((point.z - frame.minZ) / frame.height) * size,
  ];
}

const RECOGNIZED_TYPES = new Set([
  "primary", "transmission", "secondary", "service", "neutral", "communication", "comm", "guy", "shield",
]);
const COMM_TYPES = new Set(["communication", "comm"]);
const GROUNDED_TYPES = new Set(["neutral", "guy", "shield"]);

function isUnenergizedType(t: string): boolean {
  return COMM_TYPES.has(t) || GROUNDED_TYPES.has(t);
}

function effectivePhaseToGroundKv(t: string, nominalKv: number | undefined): number {
  if (isUnenergizedType(t)) return 0;
  const kv = Number.isFinite(nominalKv) && (nominalKv as number) > 0 ? (nominalKv as number) : 0;
  // NESC Rule 233C2a: voltages above 50 kV use maximum operating voltage (1.05 × nominal).
  const opKv = kv > 50 ? kv * 1.05 : kv;
  // Effectively grounded 3-phase phase-to-ground voltage.
  return opKv / SQRT3;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Codified NESC Rule 233 (Table 233-1 vertical, Rule 233B horizontal,
 * Rule 233C2a/233B2 voltage adder 0.4 in/kV > 22 kV, and Rule 233C2b altitude
 * correction +3% per 1000 ft above 3300 ft AMSL).
 * Missing conductor types or missing voltages on energized lines yield null → NOT VERIFIED.
 */
export function crossingVerticalRequirement(
  upper: Alignment,
  lower: Alignment,
  siteElevation_ft?: number | null,
): CrossingRequirement {
  const rule = "NESC 233, Table 233-1";
  const upType = String(upper.conductorType ?? "").trim().toLowerCase();
  const lowType = String(lower.conductorType ?? "").trim().toLowerCase();
  if (!upType || !lowType) {
    return { required_ft: null, requiredHorizontal_ft: null, rule, reason: "Conductor type missing; crossing requirement NOT VERIFIED." };
  }
  if (!RECOGNIZED_TYPES.has(upType) || !RECOGNIZED_TYPES.has(lowType)) {
    return { required_ft: null, requiredHorizontal_ft: null, rule, reason: "Conductor class pair is not codified in NESC Table 233-1." };
  }
  const upMissingKv = !isUnenergizedType(upType) && (!Number.isFinite(upper.voltage_kV) || (upper.voltage_kV as number) <= 0);
  const lowMissingKv = !isUnenergizedType(lowType) && (!Number.isFinite(lower.voltage_kV) || (lower.voltage_kV as number) <= 0);
  if (upMissingKv || lowMissingKv) {
    return { required_ft: null, requiredHorizontal_ft: null, rule, reason: "Voltage missing on one or both energized lines; crossing requirement NOT VERIFIED." };
  }

  const upKv = isUnenergizedType(upType) ? 0 : (upper.voltage_kV as number);
  const lowKv = isUnenergizedType(lowType) ? 0 : (lower.voltage_kV as number);
  const hasComm = COMM_TYPES.has(upType) || COMM_TYPES.has(lowType);
  const bothUnenergized = isUnenergizedType(upType) && isUnenergizedType(lowType);
  const maxNominalKv = Math.max(upKv, lowKv);

  // Base vertical clearance per NESC Table 233-1 (≤ 22 kV phase-to-ground):
  // - Comm/grounded × comm/grounded: 2.0 ft
  // - Supply ≤ 750 V (secondary/service) × comm: 2.0 ft
  // - Open supply > 750 V × comm: 4.0 ft
  // - Supply × supply (or supply × neutral/guy): 2.0 ft
  const baseVertical_ft = bothUnenergized
    ? 2
    : hasComm
      ? (maxNominalKv > 0.75 ? 4 : 2)
      : 2;

  // Base horizontal clearance per NESC Rule 233B1:
  // 5.0 ft for energized supply conductors; 2.0 ft when neither line is energized.
  const baseHorizontal_ft = bothUnenergized ? 2 : 5;

  // Voltage adder per NESC Rule 233C2a / 233B2: 0.4 in/kV in excess of 22 kV.
  // For two AC circuits on different structures, use conservative phasor sum of
  // phase-to-ground operating voltages (1.05× above 50 kV).
  const vBetweenLg_kV = effectivePhaseToGroundKv(upType, upper.voltage_kV) + effectivePhaseToGroundKv(lowType, lower.voltage_kV);
  const excessKv = Math.max(0, vBetweenLg_kV - 22);
  let adder_ft = excessKv * ADDER_FT_PER_KV;
  const hasAltitudeAdder = adder_ft > 0 && Number.isFinite(siteElevation_ft) && (siteElevation_ft as number) > 3300;
  if (hasAltitudeAdder) {
    // NESC Rule 233C2b: increase voltage adder by 3% per 1000 ft above 3300 ft AMSL.
    adder_ft *= 1 + 0.03 * (((siteElevation_ft as number) - 3300) / 1000);
  }

  const required_ft = round4(baseVertical_ft + adder_ft);
  const requiredHorizontal_ft = round4(baseHorizontal_ft + adder_ft);

  const ruleParts = [rule];
  if (adder_ft > 0) {
    ruleParts.push(`Rule 233C2a (+${adder_ft.toFixed(2)} ft for ${vBetweenLg_kV.toFixed(1)} kV L-G)`);
    if (hasAltitudeAdder) ruleParts.push("Rule 233C2b altitude");
  } else {
    ruleParts.push("base ≤22 kV");
  }

  return {
    required_ft,
    requiredHorizontal_ft,
    rule: ruleParts.join(" · "),
  };
}

function isMissingGeometryIssue(issue: string | undefined): boolean {
  if (!issue) return false;
  const lower = issue.toLowerCase();
  return lower.includes("elevation") || lower.includes("height") || lower.includes("coordinate");
}

function resolveSpanGeometry(
  alignment: Alignment,
  from: Structure,
  to: Structure,
  frame: PlanFrame,
  series: ConductorSeries | undefined,
  blockElevations: boolean,
): SpanGeometry {
  const fromBase = planToWorld(frame, from.px, from.py);
  const toBase = planToWorld(frame, to.px, to.py);
  const p0: XY = {
    x: fromBase.x + (Number.isFinite(alignment.fromOffsetX_ft) ? (alignment.fromOffsetX_ft as number) : 0),
    z: fromBase.z + (Number.isFinite(alignment.fromOffsetZ_ft) ? (alignment.fromOffsetZ_ft as number) : 0),
  };
  const p1: XY = {
    x: toBase.x + (Number.isFinite(alignment.toOffsetX_ft) ? (alignment.toOffsetX_ft as number) : 0),
    z: toBase.z + (Number.isFinite(alignment.toOffsetZ_ft) ? (alignment.toOffsetZ_ft as number) : 0),
  };
  const hasExactFrom = Number.isFinite(alignment.fromHeight_ft);
  const hasExactTo = Number.isFinite(alignment.toHeight_ft);
  const elFrom = !blockElevations && Number.isFinite(from.elevation)
    ? (hasExactFrom ? from.elevation + (alignment.fromHeight_ft as number) : Number.isFinite(from.ht) ? from.elevation + from.ht : null)
    : null;
  const elTo = !blockElevations && Number.isFinite(to.elevation)
    ? (hasExactTo ? to.elevation + (alignment.toHeight_ft as number) : Number.isFinite(to.ht) ? to.elevation + to.ht : null)
    : null;
  const hasSag = series ? series.hasSag : Number.isFinite(alignment.sag_ft);
  const sag = Number.isFinite(alignment.sag_ft) ? (alignment.sag_ft as number) : 0;
  const approxAttachment = series ? series.approxAttachment : !(hasExactFrom && hasExactTo);
  return {
    alignment, from, to, series,
    lineClass: lineClassOf(alignment.conductorType, alignment.voltage_kV ?? null),
    p0, p1, elFrom, elTo, sag, hasSag, approxAttachment,
  };
}

function stationAt(g: SpanGeometry, t: number): number | null {
  if (!Number.isFinite(g.from.station) || !Number.isFinite(g.to.station)) return null;
  return g.from.station + (g.to.station - g.from.station) * t;
}

function elevationAtParam(g: SpanGeometry, t: number, station: number | null): number | null {
  if (station != null && g.series) {
    const fromSeries = elevationAt(g.series.points, station);
    if (fromSeries != null) return fromSeries;
  }
  if (g.elFrom == null || g.elTo == null) return null;
  return g.elFrom + (g.elTo - g.elFrom) * t - 4 * g.sag * t * (1 - t);
}

function point3DAt(g: SpanGeometry, t: number): XYZ | null {
  const y = elevationAtParam(g, t, stationAt(g, t));
  if (y == null) return null;
  return {
    x: g.p0.x + (g.p1.x - g.p0.x) * t,
    y,
    z: g.p0.z + (g.p1.z - g.p0.z) * t,
  };
}

/** Closed-form closest parameters (ta, tb) ∈ [0,1]² between two 2D line segments. */
function closest2DSegments(a0: XY, a1: XY, b0: XY, b1: XY): { ta: number; tb: number; dist: number } {
  const d1 = sub(a1, a0);
  const d2 = sub(b1, b0);
  const r = sub(a0, b0);
  const a = d1.x * d1.x + d1.z * d1.z;
  const e = d2.x * d2.x + d2.z * d2.z;
  const f = d2.x * r.x + d2.z * r.z;
  const EPS = 1e-12;
  let s = 0, t = 0;
  if (a <= EPS && e <= EPS) {
    s = 0; t = 0;
  } else if (a <= EPS) {
    s = 0; t = Math.max(0, Math.min(1, f / e));
  } else {
    const c = d1.x * r.x + d1.z * r.z;
    if (e <= EPS) {
      t = 0; s = Math.max(0, Math.min(1, -c / a));
    } else {
      const b = d1.x * d2.x + d1.z * d2.z;
      const denom = a * e - b * b;
      s = denom !== 0 ? Math.max(0, Math.min(1, (b * f - c * e) / denom)) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.max(0, Math.min(1, -c / a));
      } else if (t > 1) {
        t = 1;
        s = Math.max(0, Math.min(1, (b - c) / a));
      }
    }
  }
  const pa = { x: a0.x + s * d1.x, z: a0.z + s * d1.z };
  const pb = { x: b0.x + t * d2.x, z: b0.z + t * d2.z };
  return { ta: s, tb: t, dist: Math.hypot(pa.x - pb.x, pa.z - pb.z) };
}

/** Find true 3D shortest distance between two parabolic conductor spans via coarse grid + local refinement. */
function closest3DConductors(A: SpanGeometry, B: SpanGeometry, seedTa?: number, seedTb?: number): { ta: number; tb: number; dist3d: number } | null {
  if (A.elFrom == null || A.elTo == null || B.elFrom == null || B.elTo == null) return null;
  const distSq = (ta: number, tb: number): number => {
    const pa = point3DAt(A, ta), pb = point3DAt(B, tb);
    if (!pa || !pb) return Number.POSITIVE_INFINITY;
    const dx = pa.x - pb.x, dy = pa.y - pb.y, dz = pa.z - pb.z;
    return dx * dx + dy * dy + dz * dz;
  };
  let bestTa = seedTa ?? 0.5, bestTb = seedTb ?? 0.5;
  let bestSq = distSq(bestTa, bestTb);
  const N = 24;
  for (let i = 0; i <= N; i += 1) {
    const ta = i / N;
    for (let j = 0; j <= N; j += 1) {
      const tb = j / N;
      const d2 = distSq(ta, tb);
      if (d2 < bestSq) { bestSq = d2; bestTa = ta; bestTb = tb; }
    }
  }
  let step = 1 / N;
  for (let iter = 0; iter < 18; iter += 1) {
    let improved = false;
    for (const dtA of [-step, 0, step]) {
      const ta = Math.max(0, Math.min(1, bestTa + dtA));
      for (const dtB of [-step, 0, step]) {
        if (dtA === 0 && dtB === 0) continue;
        const tb = Math.max(0, Math.min(1, bestTb + dtB));
        const d2 = distSq(ta, tb);
        if (d2 < bestSq) { bestSq = d2; bestTa = ta; bestTb = tb; improved = true; }
      }
    }
    if (!improved) step *= 0.5;
  }
  return Number.isFinite(bestSq) ? { ta: bestTa, tb: bestTb, dist3d: Math.sqrt(bestSq) } : null;
}

/** Detect mid-span vertical crossover between two cables on the exact same pole pair. */
function samePairVerticalCrossover(A: SpanGeometry, B: SpanGeometry): number | null {
  if (A.elFrom == null || A.elTo == null || B.elFrom == null || B.elTo == null) return null;
  const sameDir = A.from.id === B.from.id && A.to.id === B.to.id;
  const a0 = A.elFrom, a1 = A.elTo;
  const b0 = sameDir ? B.elFrom : B.elTo;
  const b1 = sameDir ? B.elTo : B.elFrom;
  // Δy(t) = (a0 - b0) + ((a1 - a0) - (b1 - b0))t - 4(sagA - sagB)t(1 - t)
  //       = c2*t^2 + c1*t + c0
  const ds = A.sag - B.sag;
  const c2 = 4 * ds;
  const c1 = (a1 - a0) - (b1 - b0) - 4 * ds;
  const c0 = a0 - b0;
  const EPS = 1e-4;
  const roots: number[] = [];
  if (Math.abs(c2) < 1e-9) {
    if (Math.abs(c1) > 1e-9) roots.push(-c0 / c1);
  } else {
    const disc = c1 * c1 - 4 * c2 * c0;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      roots.push((-c1 - sq) / (2 * c2), (-c1 + sq) / (2 * c2));
    }
  }
  const valid = roots.filter((t) => t > EPS && t < 1 - EPS).sort((x, y) => x - y);
  return valid[0] ?? null;
}

function classBadge(c: LineClass, conductorType?: string): string {
  const t = String(conductorType ?? "").trim().toLowerCase();
  if (COMM_TYPES.has(t)) return "Comm";
  if (c === "transmission") return "T";
  if (c === "distribution") return "D";
  return "Unk";
}

function poleLabel(s: Structure): string {
  return s.description?.trim() || s.id;
}

function formatCableLabel(g: SpanGeometry): string {
  if (g.series?.label) return g.series.label;
  if (g.alignment.label) return g.alignment.label;
  const parts = [g.alignment.conductorType, g.alignment.size].filter(Boolean);
  return parts.length ? parts.join(" ") : g.alignment.id;
}

/** Find every cable-to-cable crossing and close 3D proximity pair across all line classes. */
export function computeCrossingClearances(
  data: SheetData,
  conductors: ConductorSeries[],
  options?: CrossingOptions,
): CrossingClearance[] {
  const frame = data.planFrame ?? data.geo;
  if (!frame || frame.width <= 0 || frame.height <= 0) return [];
  const structures = new Map(data.structures.map((s) => [s.id, s]));
  const seriesMap = new Map(conductors.map((c) => [c.id, c]));
  const blockElevations = isMissingGeometryIssue(data.profileIssue) && conductors.length === 0;
  const includeProximity = options?.includeProximity ?? true;

  const spans: SpanGeometry[] = data.alignments.flatMap((alignment) => {
    const from = structures.get(alignment.fromId), to = structures.get(alignment.toId);
    if (!from || !to || from.id === to.id) return [];
    return [resolveSpanGeometry(alignment, from, to, frame, seriesMap.get(alignment.id), blockElevations)];
  });
  const out: CrossingClearance[] = [];

  for (let i = 0; i < spans.length; i += 1) for (let j = i + 1; j < spans.length; j += 1) {
    const A = spans[i], B = spans[j];
    if (!A || !B) continue;
    const samePolePair =
      (A.from.id === B.from.id && A.to.id === B.to.id)
      || (A.from.id === B.to.id && A.to.id === B.from.id);
    const sharesOneSupport = !samePolePair && (
      A.from.id === B.from.id || A.from.id === B.to.id || A.to.id === B.from.id || A.to.id === B.to.id
    );
    // Spans meeting at a single shared support pole are adjacent legs, not mid-span crossings.
    if (sharesOneSupport) continue;

    const p = A.p0, p2 = A.p1, q = B.p0, q2 = B.p1;
    const r = sub(p2, p), s = sub(q2, q), qp = sub(q, p);
    const denominator = cross(r, s);
    const scale = Math.max(1, Math.hypot(r.x, r.z) * Math.hypot(s.x, s.z));
    const epsilon = 1e-8;

    let crossingType: CrossingGeometryKind | null = null;
    let ta = 0, tb = 0;
    let pointA: XY = p, pointB: XY = q;
    let horizontal_ft = 0;
    let distance3d_ft: number | null = null;

    if (samePolePair) {
      // Same pole pair: only report if the two conductor curves physically cross mid-span.
      const tCross = samePairVerticalCrossover(A, B);
      if (tCross == null) continue;
      crossingType = "vertical_crossover";
      ta = tCross;
      tb = A.from.id === B.from.id ? tCross : 1 - tCross;
      pointA = { x: p.x + ta * r.x, z: p.z + ta * r.z };
      pointB = { x: q.x + tb * s.x, z: q.z + tb * s.z };
      horizontal_ft = Math.hypot(pointA.x - pointB.x, pointA.z - pointB.z);
      distance3d_ft = horizontal_ft;
    } else if (Math.abs(denominator) > 1e-10 * scale) {
      const candA = cross(qp, s) / denominator;
      const candB = cross(qp, r) / denominator;
      if (candA > epsilon && candA < 1 - epsilon && candB > epsilon && candB < 1 - epsilon) {
        crossingType = "intersection";
        ta = candA;
        tb = candB;
        pointA = { x: p.x + ta * r.x, z: p.z + ta * r.z };
        pointB = pointA;
        horizontal_ft = 0;
      }
    }

    // Non-intersecting spans on different poles: check 3D skew / close proximity.
    if (!crossingType && includeProximity && !samePolePair) {
      const seg2d = closest2DSegments(p, p2, q, q2);
      const preReq = crossingVerticalRequirement(A.alignment, B.alignment);
      const threshold = options?.proximityThreshold_ft ?? Math.max(8, (preReq.requiredHorizontal_ft ?? 5) * 1.6);
      if (seg2d.dist <= threshold) {
        const closest3d = closest3DConductors(A, B, seg2d.ta, seg2d.tb);
        ta = closest3d ? closest3d.ta : seg2d.ta;
        tb = closest3d ? closest3d.tb : seg2d.tb;
        pointA = { x: p.x + ta * r.x, z: p.z + ta * r.z };
        pointB = { x: q.x + tb * s.x, z: q.z + tb * s.z };
        horizontal_ft = Math.hypot(pointA.x - pointB.x, pointA.z - pointB.z);
        if (horizontal_ft <= threshold) {
          crossingType = "proximity";
          distance3d_ft = closest3d ? closest3d.dist3d : null;
        }
      }
    }

    if (!crossingType) continue;

    const stationA = stationAt(A, ta), stationB = stationAt(B, tb);
    const elevationA = elevationAtParam(A, ta, stationA);
    const elevationB = elevationAtParam(B, tb, stationB);

    let upper = A, lower = B;
    let upperStation = stationA, lowerStation = stationB;
    let upperElevation = elevationA, lowerElevation = elevationB;
    let upperPt = pointA, lowerPt = pointB;

    if (elevationA != null && elevationB != null) {
      if (elevationB > elevationA) {
        upper = B; lower = A;
        upperStation = stationB; lowerStation = stationA;
        upperElevation = elevationB; lowerElevation = elevationA;
        upperPt = pointB; lowerPt = pointA;
      }
    } else {
      // When vertical geometry is unavailable, place higher-voltage / transmission line first
      // for display only; status remains NOT VERIFIED and no elevation is fabricated.
      const kvA = A.alignment.voltage_kV ?? -1, kvB = B.alignment.voltage_kV ?? -1;
      const bHigher = (B.lineClass === "transmission" && A.lineClass !== "transmission") || kvB > kvA;
      if (bHigher) {
        upper = B; lower = A;
        upperStation = stationB; lowerStation = stationA;
        upperElevation = elevationB; lowerElevation = elevationA;
        upperPt = pointB; lowerPt = pointA;
      }
    }

    const vertical = upperElevation != null && lowerElevation != null
      ? Math.max(0, upperElevation - lowerElevation)
      : null;

    if (crossingType === "intersection" && vertical != null) {
      const c3d = closest3DConductors(A, B, ta, tb);
      distance3d_ft = c3d ? Math.min(vertical, c3d.dist3d) : vertical;
    } else if (distance3d_ft == null && vertical != null) {
      distance3d_ft = Math.hypot(horizontal_ft, vertical);
    }

    const refElevation = upperElevation ?? lowerElevation;
    const requirement = crossingVerticalRequirement(upper.alignment, lower.alignment, refElevation);
    const reasons: string[] = [];
    if (vertical == null) {
      reasons.push(data.profileIssue || "Crossing elevations are unavailable.");
    }
    if (upper.approxAttachment || lower.approxAttachment) {
      reasons.push("One or both spans use pole-top fallback elevations; exact attachment references are required for a pass.");
    }
    if (vertical != null && (!upper.hasSag || !lower.hasSag)) {
      reasons.push("Sag missing on one or both spans; chord geometry cannot establish a passing maximum-sag clearance.");
    }
    if (requirement.reason) reasons.push(requirement.reason);
    if (
      upper.alignment.voltage_kV != null
      && lower.alignment.voltage_kV != null
      && upper.alignment.voltage_kV < lower.alignment.voltage_kV
      && vertical != null
    ) {
      reasons.push("Lower-voltage conductor crosses above higher-voltage conductor; verify NESC crossing hierarchy.");
    }

    let status: AutoClearanceStatus = "needs_review";
    if (crossingType === "vertical_crossover") {
      status = "fail";
      reasons.unshift("Conductors physically cross mid-span between the same poles (0 ft vertical clearance).");
    } else if (vertical != null) {
      const vStatus = clearanceStatus(vertical, requirement.required_ft);
      if (crossingType === "proximity") {
        const hStatus = clearanceStatus(horizontal_ft, requirement.requiredHorizontal_ft);
        // Per NESC Rule 233A2 / 233B / 233C: non-intersecting spans comply when EITHER
        // horizontal clearance OR vertical clearance meets its required minimum.
        if (vStatus === "fail" && hStatus === "fail") {
          status = "fail";
        } else if (reasons.length === 0) {
          if (vStatus === "pass" || hStatus === "pass") status = "pass";
          else if (vStatus === "warn" || hStatus === "warn") status = "warn";
        }
      } else {
        if (vertical <= 0 || vStatus === "fail") status = "fail";
        else if (reasons.length === 0) status = vStatus;
      }
    }

    const dot = r.x * s.x + r.z * s.z;
    const rawAngle = Math.atan2(Math.abs(denominator), dot) * 180 / Math.PI;
    const midWorld: XY = { x: (upperPt.x + lowerPt.x) / 2, z: (upperPt.z + lowerPt.z) / 2 };
    const badgeA = classBadge(upper.lineClass, upper.alignment.conductorType);
    const badgeB = classBadge(lower.lineClass, lower.alignment.conductorType);

    out.push({
      id: `cross-${A.alignment.id}-${B.alignment.id}`,
      crossingType,
      pairCategory: `${badgeA} × ${badgeB}`,
      upperSpanId: upper.alignment.id,
      lowerSpanId: lower.alignment.id,
      upperFromPoleId: upper.from.id,
      upperToPoleId: upper.to.id,
      upperFromLabel: poleLabel(upper.from),
      upperToLabel: poleLabel(upper.to),
      lowerFromPoleId: lower.from.id,
      lowerToPoleId: lower.to.id,
      lowerFromLabel: poleLabel(lower.from),
      lowerToLabel: poleLabel(lower.to),
      upperLabel: formatCableLabel(upper),
      lowerLabel: formatCableLabel(lower),
      upperClass: upper.lineClass,
      lowerClass: lower.lineClass,
      ...(upper.alignment.conductorType ? { upperConductorType: upper.alignment.conductorType } : {}),
      ...(lower.alignment.conductorType ? { lowerConductorType: lower.alignment.conductorType } : {}),
      upperVoltage_kV: upper.alignment.voltage_kV ?? null,
      lowerVoltage_kV: lower.alignment.voltage_kV ?? null,
      ...(upper.alignment.size ? { upperSize: upper.alignment.size } : {}),
      ...(lower.alignment.size ? { lowerSize: lower.alignment.size } : {}),
      upperSag_ft: upper.hasSag ? upper.sag : null,
      lowerSag_ft: lower.hasSag ? lower.sag : null,
      ...(upper.alignment.sagBasis ? { upperSagBasis: upper.alignment.sagBasis } : {}),
      ...(lower.alignment.sagBasis ? { lowerSagBasis: lower.alignment.sagBasis } : {}),
      plan: worldToPlan(frame, midWorld),
      upperPlanPoint: worldToPlan(frame, upperPt),
      lowerPlanPoint: worldToPlan(frame, lowerPt),
      upperSegment: [worldToPlan(frame, upper.p0), worldToPlan(frame, upper.p1)],
      lowerSegment: [worldToPlan(frame, lower.p0), worldToPlan(frame, lower.p1)],
      worldX_ft: midWorld.x,
      worldZ_ft: midWorld.z,
      upperWorldX_ft: upperPt.x,
      upperWorldZ_ft: upperPt.z,
      lowerWorldX_ft: lowerPt.x,
      lowerWorldZ_ft: lowerPt.z,
      upperStation_ft: upperStation,
      lowerStation_ft: lowerStation,
      upperElevation_ft: upperElevation,
      lowerElevation_ft: lowerElevation,
      vertical_ft: vertical,
      horizontal_ft,
      distance3d_ft,
      requiredVertical_ft: requirement.required_ft,
      requiredHorizontal_ft: crossingType === "proximity" ? requirement.requiredHorizontal_ft : null,
      angle_deg: Math.min(rawAngle, 180 - rawAngle),
      status,
      statusLabel: crossingStatusLabel(status),
      rule: crossingType === "proximity" && requirement.requiredHorizontal_ft != null
        ? `${requirement.rule} · NESC 233B (H ≥ ${requirement.requiredHorizontal_ft.toFixed(2)} ft)`
        : requirement.rule,
      reason: reasons.length
        ? [...new Set(reasons)].join(" ")
        : "Modeled conductor sag geometry; verify worst-case thermal/ice sag and wind movement envelopes before construction.",
    });
  }
  return out;
}

export function crossingLocationCount(crossings: CrossingClearance[]): number {
  return new Set(crossings.map((c) => `${c.worldX_ft.toFixed(4)}:${c.worldZ_ft.toFixed(4)}`)).size;
}

export function summarizeCrossings(crossings: CrossingClearance[]) {
  const count = (status: AutoClearanceStatus) => crossings.filter((c) => c.status === status).length;
  return {
    locations: crossingLocationCount(crossings), total: crossings.length,
    pass: count("pass"), warn: count("warn"), fail: count("fail"), review: count("needs_review"),
  };
}
