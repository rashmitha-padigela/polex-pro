// ============================================================================
// Authoritative scene geometry for exporters.
// ----------------------------------------------------------------------------
// This module mirrors — and reuses — the exact transforms the 3D designer uses
// (`src/lib/pole-assembly/mount-geometry.ts` plus the designer's anchor and
// endpoint resolution), so any exporter can ask for the *same* points that are
// rendered on screen instead of re-deriving approximations.
//
// Local frame (identical to the Three.js scene, feet):
//   +X = east, +Y = up (height above the pole's ground contact), +Z = south
//   world position of a pole = (layoutX_ft, 0, layoutZ_ft)
// ============================================================================

import * as THREE from "three";
import { alignedAttachments, crossarmAlignment } from "@/lib/pole-assembly/span-alignment";
import { attachmentHeight, poleSurfaceRadius, rotatePoleOffset } from "@/lib/pole-assembly/pole-frame";
import { equipmentEnvelope } from "@/components/pole-designer/equipment-geometry";
import type { Attachment, MountSide, PoleState, PoleType, Span } from "@/components/pole-designer/types";
import { aboveGroundHeight } from "@/components/pole-designer/types";
import {
  crossarmHasExplicitInsulators,
  crossarmSlotCount,
  crossarmSlotOffsetFt,
  poleRadiusAtHeight,
  resolveCrossarmFrame,
  resolveEquipmentFrame,
  resolveInsulatorMount,
  type CrossarmFrame,
  type InsulatorMountFrame,
} from "@/lib/pole-assembly/mount-geometry";

/** Vertical distance from a legacy crossarm slot to the conductor tie point. */
export const LEGACY_TIE_H = 0.45;

export function sideVector(side: MountSide): THREE.Vector3 {
  return side === "front" ? new THREE.Vector3(0, 0, 1)
    : side === "back" ? new THREE.Vector3(0, 0, -1)
    : side === "left" ? new THREE.Vector3(-1, 0, 0)
    : new THREE.Vector3(1, 0, 0);
}

export function aboveGroundFt(pole: PoleState): number {
  return aboveGroundHeight(pole);
}

/** True when the arm draws implicit slot insulators (legacy manual arms). */
export function armDrawsOwnInsulators(a: Attachment): boolean {
  return a.props.armSlots === undefined && Number(a.props.insulatorQty ?? 0) > 0;
}

/**
 * Automatic crossarm yaw applied in the 3D scene when the user has not set a
 * manual rotation — crossarms sit perpendicular to the mean conductor bearing.
 */
export function spanYawDegForPole(pole: PoleState, poles: PoleState[], spans: Span[]): number | null {
  return crossarmAlignment(pole, poles, spans).yaw;
}

/** Attachment list with the scene's automatic crossarm rotation applied. */
export function effectiveAttachments(pole: PoleState, poles: PoleState[], spans: Span[]): Attachment[] {
  return alignedAttachments(pole, poles, spans);
}

/**
 * Local anchor (ft) of an attachment — byte-for-byte the same math as
 * `anchorPosition` in the designer scene.
 */
export function localAnchor(
  a: Attachment, above: number, type: PoleType, all: Attachment[],
  slot?: number, offsetOverrideFt?: number, mountOnly = false, pole?: PoleState,
): THREE.Vector3 {
  const y = attachmentHeight(above, a.heightFromTop) + (["transformer", "arrester", "fuse", "regulator", "riser"].includes(a.kind) ? Number(a.props.verticalOffset_ft) || 0 : 0);
  const rPole = pole ? poleSurfaceRadius(pole, y) : poleRadiusAtHeight(y, above, type);

  if (a.kind === "crossarm") {
    const frame = resolveCrossarmFrame(a, above, type, pole);
    if (slot === undefined && offsetOverrideFt === undefined) return frame.center;
    const raw = offsetOverrideFt !== undefined ? offsetOverrideFt : crossarmSlotOffsetFt(a, slot ?? 0);
    const offset = Math.max(-frame.length / 2, Math.min(frame.length / 2, raw));
    return frame.center.clone().add(
      new THREE.Vector3(offset, frame.width / 2 + (mountOnly ? 0 : LEGACY_TIE_H), 0)
        .applyQuaternion(frame.quaternion),
    );
  }
  if (a.kind === "insulator") return resolveInsulatorMount(a, above, type, all, pole).terminalPoint;
  const eqFrame = resolveEquipmentFrame(a, above, type, pole);
  const dir = eqFrame.radial.clone();
  if (a.kind === "transformer") {
    const [dia, h] = equipmentEnvelope(a);
    return eqFrame.mountPoint.clone().add(
      new THREE.Vector3(0, h / 2 + 0.25, dia / 2 + 0.13).applyQuaternion(eqFrame.quaternion),
    );
  }
  if (a.kind === "ringbolt") {
    return eqFrame.mountPoint.clone().add(new THREE.Vector3(0, 0, 0.05).applyQuaternion(eqFrame.quaternion));
  }
  if (a.kind === "bolt") {
    return eqFrame.mountPoint.clone().add(new THREE.Vector3(0, 0, 0.08).applyQuaternion(eqFrame.quaternion));
  }
  if (a.kind === "poletag") {
    const size = equipmentEnvelope(a);
    return eqFrame.mountPoint.clone().add(new THREE.Vector3(0, 0, 0.006 * size[2] + 0.002).applyQuaternion(eqFrame.quaternion));
  }
  if (["arrester", "fuse", "regulator", "riser"].includes(a.kind)) {
    return eqFrame.mountPoint.clone().add(new THREE.Vector3(0, 0, equipmentEnvelope(a)[2] / 2 + 0.05).applyQuaternion(eqFrame.quaternion));
  }
  if (a.kind === "streetlight" || a.kind === "groundwire") return dir.multiplyScalar(rPole + (a.kind === "groundwire" ? 0.03 : 0)).setY(y);
  return dir.multiplyScalar(rPole + 0.3).setY(y + 0.3);
}

/** Resolve a span endpoint ref ("ins:id", "arm:id:slot", "xfmr:id", …). */
export function resolveEndpointLocal(
  ref: string, all: Attachment[], above: number, type: PoleType, pole?: PoleState,
): THREE.Vector3 | null {
  if (!ref) return null;
  const [kind, id, slotStr] = ref.split(":");
  const att = all.find((x) => x.id === id);
  if (!att) return null;
  if (kind === "ins" || kind === "xfmr" || kind === "ring" || kind === "bolt") {
    return localAnchor(att, above, type, all, undefined, undefined, false, pole);
  }
  if (kind === "arm") return localAnchor(att, above, type, all, Number(slotStr) || 0, undefined, false, pole);
  return null;
}

// ---- structured, export-ready view of one pole ------------------------------

export interface ExportCrossarm {
  attachment: Attachment;
  frame: CrossarmFrame;
  /** Both ends of the arm centre-line, local ft. */
  endA: THREE.Vector3;
  endB: THREE.Vector3;
  /** Top-face rectangle corners (local ft), for a true 3D plate in KML. */
  topFace: THREE.Vector3[];
  slotCount: number;
  hasExplicitInsulators: boolean;
}

export interface ExportInsulator {
  attachment: Attachment;
  mount: InsulatorMountFrame;
  parentArmId: string | null;
  slot: number | null;
  offsetFt: number | null;
  phase: string;
}

export interface ExportEquipment {
  attachment: Attachment;
  position: THREE.Vector3;
}

export interface ExportPoleGeometry {
  pole: PoleState;
  above_ft: number;
  attachments: Attachment[];
  crossarms: ExportCrossarm[];
  insulators: ExportInsulator[];
  equipment: ExportEquipment[];
}

const EQUIP_KINDS = new Set<Attachment["kind"]>([
  "transformer", "arrester", "fuse", "regulator", "streetlight", "riser",
  "guy", "groundwire", "poletag", "bolt", "ringbolt", "conductor",
]);

export function buildExportPoleGeometry(
  pole: PoleState, poles: PoleState[], spans: Span[],
): ExportPoleGeometry {
  const above = aboveGroundFt(pole);
  const atts = effectiveAttachments(pole, poles, spans);

  const crossarms: ExportCrossarm[] = atts
    .filter((a) => a.kind === "crossarm")
    .map((a) => {
      const frame = resolveCrossarmFrame(a, above, pole.type, pole);
      const half = frame.length / 2;
      const local = (x: number, y: number, z: number) =>
        frame.center.clone().add(new THREE.Vector3(x, y, z).applyQuaternion(frame.quaternion));
      return {
        attachment: a,
        frame,
        endA: local(-half, 0, 0),
        endB: local(half, 0, 0),
        topFace: [
          local(-half, frame.width / 2, -frame.thickness / 2),
          local(half, frame.width / 2, -frame.thickness / 2),
          local(half, frame.width / 2, frame.thickness / 2),
          local(-half, frame.width / 2, frame.thickness / 2),
        ],
        slotCount: crossarmSlotCount(a),
        hasExplicitInsulators: crossarmHasExplicitInsulators(a, atts),
      };
    });

  const insulators: ExportInsulator[] = atts
    .filter((a) => a.kind === "insulator")
    .map((a) => {
      const mount = resolveInsulatorMount(a, above, pole.type, atts, pole);
      const rawSlot = a.props.slot;
      return {
        attachment: a,
        mount,
        parentArmId: mount.parentArm?.id ?? (a.props.crossarmId ? String(a.props.crossarmId) : null),
        slot: rawSlot === undefined || rawSlot === "" ? null : Number(rawSlot),
        offsetFt: mount.horizontalOffsetFt,
        phase: String(a.props.phase ?? ""),
      };
    });

  const equipment: ExportEquipment[] = atts
    .filter((a) => EQUIP_KINDS.has(a.kind))
    .map((a) => ({ attachment: a, position: localAnchor(a, above, pole.type, atts, undefined, undefined, false, pole) }));

  const rotate = (v: THREE.Vector3) => { const p = rotatePoleOffset(v, pole); v.set(p.x, p.y, p.z); };
  const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -(pole.headingDeg ?? 0) * Math.PI / 180);
  for (const arm of crossarms) {
    [arm.frame.center, arm.frame.axis, arm.frame.up, arm.frame.normal, arm.endA, arm.endB, ...arm.topFace].forEach(rotate);
    arm.frame.quaternion.premultiply(rotation);
  }
  for (const ins of insulators) {
    [ins.mount.mountPoint, ins.mount.tiePoint, ins.mount.terminalPoint, ins.mount.boltAxis].forEach(rotate);
    ins.mount.bodyQuaternion.premultiply(rotation);
    ins.mount.mountQuaternion.premultiply(rotation);
  }
  equipment.forEach(eq => rotate(eq.position));
  return { pole, above_ft: above, attachments: atts, crossarms, insulators, equipment };
}
