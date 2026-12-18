// Engineering-grade clearance calculation engine.
//
// Computes minimum clearances between conductors and other objects using true
// 3D geometry: pole GPS + layoutX/Z coordinates, ground elevation, attachment
// heights, and parabolic conductor sag. Values are compared against NESC 2017
// Table 232-1 (ground) / 235 (wire-to-wire vertical separation) minimums.
//
// The engine is pure — same inputs always yield the same measurements — so the
// UI can re-run it on every state change for real-time updates.

import type { PoleState, Span, Attachment, ConductorClass } from "@/components/pole-designer/types";
import { aboveGroundHeight } from "@/components/pole-designer/types";
import { effectiveAttachments, localAnchor, resolveEndpointLocal } from "@/lib/exporters/scene-geometry";
import { rotatePoleOffset } from "@/lib/pole-assembly/pole-frame";
import {
  requiredGroundClearance,
  requiredWireWireSeparation,
  type ClearanceSurface,
} from "@/components/pole-designer/nesc";

export type ClearanceKind =
  | "wire_to_ground"
  | "wire_to_wire"
  | "wire_to_pole"
  | "wire_to_crossarm"
  | "wire_to_transformer"
  | "wire_to_building"
  | "wire_to_tree"
  | "wire_to_road"
  | "wire_to_communication"
  | "wire_to_neutral"
  | "wire_to_secondary"
  | "custom";

export const CLEARANCE_KIND_LABEL: Record<ClearanceKind, string> = {
  wire_to_ground: "Wire to Ground",
  wire_to_wire: "Wire to Wire",
  wire_to_pole: "Wire to Pole",
  wire_to_crossarm: "Wire to Crossarm",
  wire_to_transformer: "Wire to Transformer",
  wire_to_building: "Wire to Building",
  wire_to_tree: "Wire to Tree",
  wire_to_road: "Wire to Road",
  wire_to_communication: "Wire to Communication Cable",
  wire_to_neutral: "Wire to Neutral",
  wire_to_secondary: "Wire to Secondary",
  custom: "Custom Measurement",
};

export type ClearanceStatus = "pass" | "warn" | "fail" | "needs_review";

export interface ClearancePoint3D {
  x: number; y: number; z: number; // ft (y is vertical elevation AMSL)
  label?: string;
}

export interface Measurement {
  id: string;
  kind: ClearanceKind;
  label: string;             // human readable, e.g. "Primary A → Ground @ Span 1 midspan"
  primaryId: string;         // conductor/span id
  primaryLabel: string;
  targetLabel: string;
  measured_ft: number;       // shortest 3D distance
  required_ft: number | null; // NESC minimum, null when not codified
  status: ClearanceStatus;
  nescRule: string;
  a: ClearancePoint3D;       // dimension endpoint A (on conductor)
  b: ClearancePoint3D;       // dimension endpoint B (on target)
  station_ft?: number;       // longitudinal station of measurement
  spanId?: string;
  notes?: string;
}

// ---------------------------------------------------------------------------
// Coordinate helpers
// ---------------------------------------------------------------------------
export function poleBase(p: PoleState): ClearancePoint3D {
  return {
    x: p.layoutX_ft,
    y: p.groundElevation_ft ?? 0,
    z: p.layoutZ_ft ?? 0,
    label: p.label,
  };
}

/** Attachment world position. `heightFromTop` is feet down from pole top. */
export function attachmentPoint(p: PoleState, a: Attachment): ClearancePoint3D {
  const base = poleBase(p);
  const off = rotatePoleOffset(localAnchor(a, aboveGroundHeight(p), p.type, p.attachments, undefined, undefined, false, p), p);
  return {
    x: base.x + off.x,
    y: base.y + off.y,
    z: base.z + off.z,
    label: `${p.label}·${a.name}`,
  };
}

function firstEndpointHeight(p: PoleState): number {
  const ep = p.attachments.find((a) => ["insulator", "conductor", "ringbolt", "crossarm"].includes(a.kind));
  return ep ? ep.heightFromTop : 3;
}

/** Attachment world coord for either end of a span. Uses stored endpoint refs
 * when possible, otherwise falls back to a representative insulator. */
export function spanAttach(p: PoleState, refId: string): ClearancePoint3D {
  const local = resolveEndpointLocal(refId, p.attachments, aboveGroundHeight(p), p.type, p);
  if (local) {
    const off = rotatePoleOffset(local, p), base = poleBase(p);
    return { x: base.x + off.x, y: base.y + off.y, z: base.z + off.z, label: p.label };
  }
  const a = p.attachments.find((x) => x.id === refId);
  if (a) return attachmentPoint(p, a);
  const base = poleBase(p);
  const top = base.y + aboveGroundHeight(p);
  return { x: base.x, y: top - firstEndpointHeight(p), z: base.z, label: p.label };
}

// Parabolic sag — same convention used by ProfileSheet.
export function sagAt(t: number, sag_ft: number): number {
  return 4 * sag_ft * t * (1 - t);
}

/** 3D position of a conductor at parameter t in [0,1]. */
export function conductorPointAt(from: ClearancePoint3D, to: ClearancePoint3D, sag_ft: number, t: number): ClearancePoint3D {
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t - sagAt(t, sag_ft),
    z: from.z + (to.z - from.z) * t,
  };
}

function dist3(a: ClearancePoint3D, b: ClearancePoint3D): number {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return Math.hypot(dx, dy, dz);
}

// ---------------------------------------------------------------------------
// NESC required-clearance lookup helpers
// ---------------------------------------------------------------------------
/** NESC Table 232-1 minimum, or null when the pair is not codified. */
function requiredGround(
  cls: ConductorClass, voltage_kV: number | null, surface: ClearanceSurface,
): number | null {
  return requiredGroundClearance(cls, voltage_kV, surface);
}

// NESC Rule 235 same-structure separations come from the single codified
// table in nesc.ts (digitized from NESC 2017 Table 235-5 / Rule 235C).
/** Required separation, or null when the class pair is not codified. */
export function requiredWireWire(a: ConductorClass, b: ConductorClass): number | null {
  return requiredWireWireSeparation(a, b);
}


function statusFor(measured: number, required: number | null): ClearanceStatus {
  // No codified requirement, or an unmeasurable geometry, is NOT a pass.
  if (required == null || !Number.isFinite(measured)) return "needs_review";
  if (measured < required) return "fail";
  if (measured < required + 0.5) return "warn";
  return "pass";
}


// ---------------------------------------------------------------------------
// Public API — measurement builders
// ---------------------------------------------------------------------------

interface Ctx {
  poles: PoleState[];
  spans: Span[];
  surface: ClearanceSurface;
}

function poleById(ctx: Ctx, id: string) {
  const pole = ctx.poles.find((p) => p.id === id);
  return pole ? { ...pole, attachments: effectiveAttachments(pole, ctx.poles, ctx.spans) } : undefined;
}

/** Sample a conductor and return the point with minimum clearance to `target`
 *  (constant elevation surface or another 3D point). */
function scanLowestClearance(from: ClearancePoint3D, to: ClearancePoint3D, sag: number, target: (p: ClearancePoint3D) => number): { at: ClearancePoint3D; t: number; d: number } {
  let best = { at: from, t: 0, d: Infinity };
  const N = 60;
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    const p = conductorPointAt(from, to, sag, t);
    const d = target(p);
    if (d < best.d) best = { at: p, t, d };
  }
  return best;
}

export function measureWireToGround(ctx: Ctx, span: Span): Measurement | null {
  const pA = poleById(ctx, span.fromPoleId);
  const pB = poleById(ctx, span.toPoleId);
  if (!pA || !pB) return null;
  const a = spanAttach(pA, span.fromRef);
  const b = spanAttach(pB, span.toRef);

  // Linear interpolation of ground between pole bases.
  const groundAt = (t: number) => (pA.groundElevation_ft ?? 0) + ((pB.groundElevation_ft ?? 0) - (pA.groundElevation_ft ?? 0)) * t;

  const best = scanLowestClearance(a, b, span.sag_ft, (p) => {
    // Approximate t from x-coordinate along the span.
    const dx = b.x - a.x, dz = b.z - a.z;
    const denom = Math.hypot(dx, dz) || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (denom * denom)));
    return p.y - groundAt(t);
  });
  const dx = b.x - a.x, dz = b.z - a.z;
  const t = best.t;
  const stationFrom = 0;
  const station = stationFrom + Math.hypot(dx, dz) * t;
  const groundY = groundAt(t);
  // Voltage is read as-is: a missing value yields NEEDS REVIEW, never a default.
  const rawKv = pA.attachments.find((x) => x.id === span.fromRef)?.props.voltage_kV;
  const kv = rawKv === "" || rawKv == null || !Number.isFinite(Number(rawKv)) ? null : Number(rawKv);
  const req = requiredGround(span.conductorType, kv, ctx.surface);

  const measured = best.at.y - groundY;
  return {
    id: `gnd-${span.id}`,
    kind: "wire_to_ground",
    label: `${span.conductorType.toUpperCase()} ${span.size} — ${pA.label}→${pB.label}`,
    primaryId: span.id,
    primaryLabel: `${pA.label}→${pB.label}`,
    targetLabel: `Ground (${CLEARANCE_KIND_LABEL_SURFACE[ctx.surface] ?? ctx.surface})`,
    measured_ft: measured,
    required_ft: req,
    status: statusFor(measured, req),
    nescRule: "NESC 232, Table 232-1",
    a: { ...best.at, label: "Lowest sag" },
    b: { x: best.at.x, y: groundY, z: best.at.z, label: "Ground" },
    station_ft: station,
    spanId: span.id,
  };
}

const CLEARANCE_KIND_LABEL_SURFACE: Partial<Record<ClearanceSurface, string>> = {
  railroad: "Railroad", road_truck: "Road / Truck", residential_drive: "Residential Drive",
  water_no_sail: "Water (no sail)", fields: "Fields", pedestrian: "Pedestrian", oversize_vehicle: "Oversize Vehicle",
};

export function measureWireToWire(ctx: Ctx, spanA: Span, spanB: Span): Measurement | null {
  if (spanA.id === spanB.id) return null;
  const paFrom = poleById(ctx, spanA.fromPoleId), paTo = poleById(ctx, spanA.toPoleId);
  const pbFrom = poleById(ctx, spanB.fromPoleId), pbTo = poleById(ctx, spanB.toPoleId);
  if (!paFrom || !paTo || !pbFrom || !pbTo) return null;
  const a0 = spanAttach(paFrom, spanA.fromRef), a1 = spanAttach(paTo, spanA.toRef);
  const b0 = spanAttach(pbFrom, spanB.fromRef), b1 = spanAttach(pbTo, spanB.toRef);

  let best = { d: Infinity, pa: a0, pb: b0, t: 0 };
  const N = 40;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const pa = conductorPointAt(a0, a1, spanA.sag_ft, t);
    // scan the other span to find its nearest point to pa
    let inner = { d: Infinity, pb: b0 };
    for (let j = 0; j <= N; j++) {
      const u = j / N;
      const pb = conductorPointAt(b0, b1, spanB.sag_ft, u);
      const d = dist3(pa, pb);
      if (d < inner.d) inner = { d, pb };
    }
    if (inner.d < best.d) best = { d: inner.d, pa, pb: inner.pb, t };
  }
  const req = requiredWireWire(spanA.conductorType, spanB.conductorType);
  return {
    id: `ww-${spanA.id}-${spanB.id}`,
    kind: "wire_to_wire",
    label: `${spanA.conductorType.toUpperCase()} ↔ ${spanB.conductorType.toUpperCase()}`,
    primaryId: spanA.id,
    primaryLabel: `${paFrom.label}→${paTo.label} (${spanA.conductorType})`,
    targetLabel: `${pbFrom.label}→${pbTo.label} (${spanB.conductorType})`,
    measured_ft: best.d,
    required_ft: req,
    status: statusFor(best.d, req),
    nescRule: "NESC 235, Table 235-5",
    a: { ...best.pa, label: "Nearest on A" },
    b: { ...best.pb, label: "Nearest on B" },
    spanId: spanA.id,
  };
}

export function measureWireToPole(ctx: Ctx, span: Span, otherPoleId: string): Measurement | null {
  const pA = poleById(ctx, span.fromPoleId), pB = poleById(ctx, span.toPoleId);
  const pole = poleById(ctx, otherPoleId);
  if (!pA || !pB || !pole) return null;
  const a = spanAttach(pA, span.fromRef);
  const b = spanAttach(pB, span.toRef);
  // Pole is a vertical line from base to top.
  const base = poleBase(pole);
  const topY = base.y + aboveGroundHeight(pole);
  const best = scanLowestClearance(a, b, span.sag_ft, (p) => {
    const dh = Math.hypot(p.x - base.x, p.z - base.z);
    const yClamped = Math.max(base.y, Math.min(topY, p.y));
    const dv = Math.abs(p.y - yClamped);
    return Math.hypot(dh, dv);
  });
  const req = 5.0; // NESC 235 Rule 235B (approx safe working clearance)
  return {
    id: `wp-${span.id}-${pole.id}`,
    kind: "wire_to_pole",
    label: `${span.conductorType.toUpperCase()} → Pole ${pole.label}`,
    primaryId: span.id,
    primaryLabel: `${pA.label}→${pB.label}`,
    targetLabel: `Pole ${pole.label}`,
    measured_ft: best.d,
    required_ft: req,
    status: statusFor(best.d, req),
    nescRule: "NESC 235B (working clearance)",
    a: best.at,
    b: { x: base.x, y: Math.max(base.y, Math.min(topY, best.at.y)), z: base.z, label: `Pole ${pole.label}` },
    spanId: span.id,
  };
}

export function measureWireToAttachment(
  ctx: Ctx, span: Span, poleId: string, attachmentId: string, kind: ClearanceKind, required_ft: number, rule: string,
): Measurement | null {
  const pA = poleById(ctx, span.fromPoleId), pB = poleById(ctx, span.toPoleId);
  const pole = poleById(ctx, poleId);
  if (!pA || !pB || !pole) return null;
  const att = pole.attachments.find((a) => a.id === attachmentId);
  if (!att) return null;
  const target = attachmentPoint(pole, att);
  const a = spanAttach(pA, span.fromRef);
  const b = spanAttach(pB, span.toRef);
  const best = scanLowestClearance(a, b, span.sag_ft, (p) => dist3(p, target));
  return {
    id: `wa-${kind}-${span.id}-${attachmentId}`,
    kind,
    label: `${span.conductorType.toUpperCase()} → ${att.name} @ ${pole.label}`,
    primaryId: span.id,
    primaryLabel: `${pA.label}→${pB.label}`,
    targetLabel: `${att.name} (${pole.label})`,
    measured_ft: best.d,
    required_ft,
    status: statusFor(best.d, required_ft),
    nescRule: rule,
    a: best.at,
    b: target,
    spanId: span.id,
  };
}

export function measureWireToPoint(ctx: Ctx, span: Span, point: ClearancePoint3D, kind: ClearanceKind, required_ft: number | null, rule: string, targetLabel: string): Measurement | null {
  const pA = poleById(ctx, span.fromPoleId), pB = poleById(ctx, span.toPoleId);
  if (!pA || !pB) return null;
  const a = spanAttach(pA, span.fromRef);
  const b = spanAttach(pB, span.toRef);
  const best = scanLowestClearance(a, b, span.sag_ft, (p) => dist3(p, point));
  return {
    id: `wpt-${kind}-${span.id}-${Math.round(point.x)}-${Math.round(point.z)}`,
    kind,
    label: `${span.conductorType.toUpperCase()} → ${targetLabel}`,
    primaryId: span.id,
    primaryLabel: `${pA.label}→${pB.label}`,
    targetLabel,
    measured_ft: best.d,
    required_ft,
    status: statusFor(best.d, required_ft),
    nescRule: rule,
    a: best.at,
    b: point,
    spanId: span.id,
  };
}

/** Auto-compute every wire-to-ground clearance plus every wire-to-wire pair
 *  where the two conductors share a pole or overlap spatially. */
export function computeAllClearances(ctx: Ctx): Measurement[] {
  const out: Measurement[] = [];
  for (const s of ctx.spans) {
    const m = measureWireToGround(ctx, s);
    if (m) out.push(m);
  }
  // wire-to-wire between any two spans sharing at least one pole
  for (let i = 0; i < ctx.spans.length; i++) {
    for (let j = i + 1; j < ctx.spans.length; j++) {
      const A = ctx.spans[i], B = ctx.spans[j];
      const shares =
        A.fromPoleId === B.fromPoleId || A.fromPoleId === B.toPoleId ||
        A.toPoleId === B.fromPoleId || A.toPoleId === B.toPoleId;
      if (!shares) continue;
      const m = measureWireToWire(ctx, A, B);
      if (m) out.push(m);
    }
  }
  return out;
}

export function formatFt(n: number): string {
  return `${n.toFixed(2)} ft`;
}
