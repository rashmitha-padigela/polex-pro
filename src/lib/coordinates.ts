// ============================================================================
// Automatic Pole Coordinate & Ground-Elevation System
// ----------------------------------------------------------------------------
// Pure, deterministic derivation of pole ground, top, attachment, and equipment
// coordinates from `PoleState`. All values are expressed in feet using a
// project-local Cartesian frame where:
//   +X = layoutX_ft (east, along the plan-view baseline)
//   +Y = layoutZ_ft (north, perpendicular to the baseline)
//   +Z = vertical elevation above mean sea level (ft AMSL), computed from
//        `groundElevation_ft` (fetched from Google Earth or manually entered).
// The ground reference for a pole is its base contact point; every vertical
// dimension (cable height, equipment elevation, clearance) is measured from
// this reference so the profile sheet and 3D view agree exactly.
// ============================================================================

import * as THREE from "three";
import { localAnchor } from "@/lib/exporters/scene-geometry";
import { rotatePoleOffset } from "@/lib/pole-assembly/pole-frame";
import type { Attachment, MountSide, PoleState, PoleType } from "@/components/pole-designer/types";
import { aboveGroundHeight } from "@/components/pole-designer/types";

// ---- geometry helpers (kept in sync with _app.pole-designer.tsx) -----------

export function poleTopRadius(type: PoleType): number {
  return type === "steel" ? 0.28 : type === "concrete" ? 0.35 : 0.32;
}
export function poleBottomRadius(type: PoleType): number {
  return type === "steel" ? 0.34 : type === "concrete" ? 0.55 : 0.5;
}
export function poleRadiusAt(y: number, above: number, type: PoleType): number {
  const t = above <= 0 ? 0 : Math.max(0, Math.min(1, y / above));
  return poleBottomRadius(type) + (poleTopRadius(type) - poleBottomRadius(type)) * t;
}
function sideVector(side: MountSide): THREE.Vector3 {
  return side === "front" ? new THREE.Vector3(0, 0, 1)
    : side === "back" ? new THREE.Vector3(0, 0, -1)
    : side === "left" ? new THREE.Vector3(-1, 0, 0)
    : new THREE.Vector3(1, 0, 0);
}

/**
 * Local anchor position (ft) of an attachment relative to the pole base,
 * where X = along baseline offset, Y = height above ground, Z = perpendicular.
 * Mirrors `anchorPosition` in the 3D scene so coordinates and rendering agree.
 */
export function localAnchorOffset(
  a: Attachment, pole: PoleState, all: Attachment[], slot?: number,
): THREE.Vector3 {
  return localAnchor(a, aboveGroundHeight(pole), pole.type, all, slot, undefined, false, pole);
}

// ---- ENU (local-tangent-plane) projection ---------------------------------
// WGS84 geodetic -> ECEF -> local ENU. Unlike a degrees-per-metre shortcut,
// this remains survey-grade across long projects and at high latitudes.

const WGS84_A = 6_378_137;
const WGS84_E2 = 6.6943799901413165e-3;
const FT_PER_M = 1 / 0.3048;

export interface EnuOffset { east_ft: number; north_ft: number }

export function enuFromLatLng(
  lat: number, lng: number, ref: { lat: number; lng: number },
): EnuOffset {
  const toEcef = (phiDeg: number, lambdaDeg: number) => {
    const phi = phiDeg * Math.PI / 180;
    const lambda = lambdaDeg * Math.PI / 180;
    const sinPhi = Math.sin(phi), cosPhi = Math.cos(phi);
    const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);
    return {
      x: n * cosPhi * Math.cos(lambda),
      y: n * cosPhi * Math.sin(lambda),
      z: n * (1 - WGS84_E2) * sinPhi,
    };
  };
  const origin = toEcef(ref.lat, ref.lng);
  const point = toEcef(lat, lng);
  const dx = point.x - origin.x, dy = point.y - origin.y, dz = point.z - origin.z;
  const phi = ref.lat * Math.PI / 180, lambda = ref.lng * Math.PI / 180;
  const eastM = -Math.sin(lambda) * dx + Math.cos(lambda) * dy;
  const northM = -Math.sin(phi) * Math.cos(lambda) * dx
    - Math.sin(phi) * Math.sin(lambda) * dy + Math.cos(phi) * dz;
  return { east_ft: eastM * FT_PER_M, north_ft: northM * FT_PER_M };
}

export function coordinateErrorCm(
  actual: { lat: number; lng: number }, source: { lat: number; lng: number },
): number {
  const e = enuFromLatLng(actual.lat, actual.lng, source);
  return Math.hypot(e.east_ft, e.north_ft) * 30.48;
}

/**
 * Re-derive every pole's `layoutX_ft` (east, ft) and `layoutZ_ft` (north, ft)
 * from its GPS coordinates, anchored to the first georeferenced pole so the
 * designer's local frame matches real-world spacing to centimeter precision.
 * Poles without GPS are left untouched. Returns the same array reference when
 * nothing changes so React state updates stay stable.
 */
export function syncPoleLayoutFromGps(poles: PoleState[]): PoleState[] {
  const anchor = poles.find((p) =>
    p.gpsLat != null && p.gpsLng != null
    && Number.isFinite(p.gpsLat) && Number.isFinite(p.gpsLng)
    && Math.abs(p.gpsLat) <= 90 && Math.abs(p.gpsLng) <= 180,
  );
  if (!anchor) return poles;
  const ref = { lat: anchor.gpsLat!, lng: anchor.gpsLng! };
  let changed = false;
  const next = poles.map((p) => {
    if (p.gpsLat == null || p.gpsLng == null) return p;
    if (!Number.isFinite(p.gpsLat) || !Number.isFinite(p.gpsLng)) return p;
    const { east_ft, north_ft } = enuFromLatLng(p.gpsLat, p.gpsLng, ref);
    const x = east_ft;
    // The plan canvas and Three.js use +Z toward screen/south, hence north is -Z.
    const z = -north_ft;
    if ((p.layoutX_ft ?? 0) === x && (p.layoutZ_ft ?? 0) === z) return p;
    changed = true;
    return { ...p, layoutX_ft: x, layoutZ_ft: z };
  });
  return changed ? next : poles;
}

// ---- public API ------------------------------------------------------------

export interface Point3 { x: number; y: number; z: number; }
export interface AttachmentCoord {
  id: string;
  kind: Attachment["kind"];
  name: string;
  /** World X (ft, +east) */
  x: number;
  /** World Y (ft, +north) */
  y: number;
  /** Height above pole ground (ft, ≥ 0) */
  heightFromGround_ft: number;
  /** Absolute elevation (ft AMSL) when ground elevation is known */
  elevation_ft: number | null;
  category: "cable" | "equipment" | "hardware";
}
export interface PoleGeometry {
  poleId: string;
  label: string;
  /** Base contact point (ground). X,Y in ft; z = ground elevation ft AMSL or null. */
  ground: { x: number; y: number; elevation_ft: number | null; source: PoleState["elevationSource"] };
  /** Pole top point. z = top elevation ft AMSL or null. */
  top: { x: number; y: number; elevation_ft: number | null; height_ft: number };
  /** All attachment anchor points, resolved through the same geometry as 3D. */
  attachments: AttachmentCoord[];
  /** Split accessors */
  cables: AttachmentCoord[];
  equipment: AttachmentCoord[];
}

const CABLE_KINDS = new Set<Attachment["kind"]>(["conductor", "groundwire"]);
const EQUIPMENT_KINDS = new Set<Attachment["kind"]>([
  "transformer", "arrester", "fuse", "regulator", "streetlight", "riser",
]);

export function computePoleGeometry(pole: PoleState): PoleGeometry {
  const baseX = pole.layoutX_ft;
  const baseY = pole.layoutZ_ft ?? 0;
  const groundZ = pole.groundElevation_ft ?? null;
  const above_ft = aboveGroundHeight(pole);
  const topZ = groundZ != null ? +(groundZ + above_ft).toFixed(3) : null;

  const attachments: AttachmentCoord[] = pole.attachments.map((a) => {
    const off = rotatePoleOffset(localAnchorOffset(a, pole, pole.attachments), pole);
    const h = Math.max(0, off.y);
    const cat: AttachmentCoord["category"] = CABLE_KINDS.has(a.kind)
      ? "cable"
      : EQUIPMENT_KINDS.has(a.kind) ? "equipment" : "hardware";
    return {
      id: a.id,
      kind: a.kind,
      name: a.name,
      x: +(baseX + off.x).toFixed(3),
      y: +(baseY + off.z).toFixed(3),
      heightFromGround_ft: +h.toFixed(3),
      elevation_ft: groundZ != null ? +(groundZ + h).toFixed(3) : null,
      category: cat,
    };
  });

  return {
    poleId: pole.id,
    label: pole.label,
    ground: { x: +baseX.toFixed(3), y: +baseY.toFixed(3), elevation_ft: groundZ, source: pole.elevationSource },
    top: { x: +baseX.toFixed(3), y: +baseY.toFixed(3), elevation_ft: topZ, height_ft: +above_ft.toFixed(3) },
    attachments,
    cables: attachments.filter((a) => a.category === "cable"),
    equipment: attachments.filter((a) => a.category === "equipment"),
  };
}

// ---- validation ------------------------------------------------------------

export interface CoordIssue {
  poleId: string;
  label: string;
  severity: "error" | "warn";
  message: string;
}
export interface CoordValidation { ok: boolean; issues: CoordIssue[]; }

/**
 * Verify every pole exposes computable ground XY, ground elevation, and that
 * derived attachment coordinates are finite. Used to gate profile-sheet/PDF
 * export so no drawing ships with missing coordinate values.
 */
export function validatePoleCoordinates(poles: PoleState[]): CoordValidation {
  const issues: CoordIssue[] = [];
  for (const p of poles) {
    const g = computePoleGeometry(p);
    if (!Number.isFinite(g.ground.x) || !Number.isFinite(g.ground.y)) {
      issues.push({ poleId: p.id, label: p.label, severity: "error", message: "Ground X,Y is not calculable" });
    }
    if (g.ground.elevation_ft == null) {
      issues.push({
        poleId: p.id, label: p.label, severity: "warn",
        message: "Ground elevation missing — set GPS to auto-fetch, or enter manually",
      });
    }
    if (g.top.height_ft <= 0) {
      issues.push({ poleId: p.id, label: p.label, severity: "error", message: "Above-ground pole height ≤ 0" });
    }
    for (const a of g.attachments) {
      if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(a.heightFromGround_ft)) {
        issues.push({
          poleId: p.id, label: p.label, severity: "error",
          message: `Attachment ${a.name} produced non-finite coordinates`,
        });
      }
    }
  }
  return { ok: !issues.some((i) => i.severity === "error"), issues };
}
