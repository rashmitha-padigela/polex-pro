import * as THREE from "three";
import type { Attachment, MountSide, PoleType, PoleState, Span } from "@/components/pole-designer/types";
import { attachmentHeight, poleSurfaceRadius } from "./pole-frame";
import { isDistributionDeadEnd, resolveGeometry } from "@/components/pole-designer/insulators";

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const SLOT_PHASES = ["A", "B", "C", "N", "A", "B"];

export function poleRadiusAtHeight(y: number, height: number, type: PoleType): number {
  const top = type === "steel" ? 0.32 : 0.35;
  const bottom = type === "concrete" ? 0.72 : type === "steel" ? 0.45 : 0.6;
  const t = Math.max(0, Math.min(1, y / height));
  return bottom + (top - bottom) * t;
}

export function mountSideVector(side: MountSide): THREE.Vector3 {
  if (side === "front") return new THREE.Vector3(0, 0, 1);
  if (side === "back") return new THREE.Vector3(0, 0, -1);
  if (side === "left") return new THREE.Vector3(-1, 0, 0);
  return new THREE.Vector3(1, 0, 0);
}

/** Signed shift (ft) of a one-sided arm's centre along its axis; 0 for centred arms. */
export function armCenterOffsetFt(arm: Attachment): number {
  const v = Number(arm.props.armCenterOffset_ft);
  return Number.isFinite(v) ? v : 0;
}

export function crossarmSlotCount(arm: Attachment): number {
  if (arm.props.armSlots !== undefined) return Math.max(1, Number(arm.props.armSlots) || 1);
  return Math.max(1, Number(arm.props.insulatorQty) || 3);
}

export function crossarmSlotOffsetFt(arm: Attachment, slot: number): number {
  const length = Number(arm.props.size_ft) || 8;
  const qty = crossarmSlotCount(arm);
  const spacing = Number(arm.props.phaseSpacing_in) > 0 ? Number(arm.props.phaseSpacing_in) / 12 : 0;
  const raw = spacing > 0
    ? (slot - (qty - 1) / 2) * spacing
    : (length / 2) * 0.85 * (qty === 1 ? 0 : (slot / (qty - 1)) * 2 - 1);
  return Math.max(-length / 2, Math.min(length / 2, raw));
}

export function followsCrossarmRotation(insulator: Attachment, arm?: Attachment): boolean {
  const raw = insulator.props.followArmRotation ?? arm?.props.followRotation;
  return !(raw === 0 || raw === "0" || raw === "off");
}

export function isInsulatorDimensionTextVisible(insulator: Attachment): boolean {
  const raw = insulator.props.showDimensionText;
  return !(raw === 0 || raw === "0" || raw === "off");
}

/**
 * Defaults to locked (ON) so normal clicks and camera orbiting never
 * accidentally slide an insulator along its crossarm.
 */
export function isInsulatorPositionLocked(insulator: Attachment): boolean {
  const raw = insulator.props.lockPosition;
  return !(raw === 0 || raw === "0" || raw === "off");
}

export function canDragInsulator(insulator: Attachment, parentArm?: Attachment | null): boolean {
  return insulator.kind === "insulator" && Boolean(parentArm) && !isInsulatorPositionLocked(insulator);
}

export interface EquipmentFrame {
  /** Point on the tapered pole surface where the mounting bracket/bolt seats. */
  mountPoint: THREE.Vector3;
  /** Outward radial unit vector in the pole's local XZ plane. */
  radial: THREE.Vector3;
  /** Pole surface radius at mount height y. */
  poleRadius: number;
  /** Azimuth yaw around pole Y axis (radians). */
  yawRad: number;
  /** Local pitch around X (tilt_deg, radians). */
  tiltRad: number;
  /** Local roll around Z (mountingAngle_deg, radians). */
  rollRad: number;
  /** Full orientation quaternion (YXZ: yaw around pole Y, tilt around local X, roll around local Z). */
  quaternion: THREE.Quaternion;
}

export function resolveEquipmentFrame(
  a: Attachment,
  above: number,
  type: PoleType,
  pole?: PoleState,
): EquipmentFrame {
  const verticalOffset = ["transformer", "arrester", "fuse", "regulator", "riser"].includes(a.kind)
    ? Number(a.props.verticalOffset_ft) || 0
    : 0;
  const y = attachmentHeight(above, a.heightFromTop) + verticalOffset;
  const defaultSide: MountSide = a.kind === "groundwire" || a.kind === "riser" ? "back" : "front";
  const side = (a.props.mountSide as MountSide) ?? defaultSide;
  const radial = mountSideVector(side).applyAxisAngle(WORLD_UP, THREE.MathUtils.degToRad(a.rotation_deg || 0));
  const poleRadius = pole ? poleSurfaceRadius(pole, y) : poleRadiusAtHeight(y, above, type);
  const mountPoint = radial.clone().multiplyScalar(poleRadius).setY(y);
  const yawRad = Math.atan2(radial.x, radial.z);
  const tiltRad = THREE.MathUtils.degToRad(a.tilt_deg || 0);
  const rollRad = THREE.MathUtils.degToRad(a.mountingAngle_deg || 0);
  const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltRad, yawRad, rollRad, "YXZ"));
  return { mountPoint, radial, poleRadius, yawRad, tiltRad, rollRad, quaternion };
}

export interface CrossarmFrame {
  center: THREE.Vector3;
  quaternion: THREE.Quaternion;
  axis: THREE.Vector3;
  up: THREE.Vector3;
  normal: THREE.Vector3;
  length: number;
  width: number;
  thickness: number;
}

export function resolveCrossarmFrame(arm: Attachment, above: number, type: PoleType, pole?: PoleState): CrossarmFrame {
  const y = attachmentHeight(above, arm.heightFromTop);
  const side = (arm.props.mountSide as MountSide) ?? "front";
  const normal = mountSideVector(side);
  const thickness = (Number(arm.props.thickness_in) || 4.75) / 12;
  const width = 0.32;
  normal.applyAxisAngle(WORLD_UP, THREE.MathUtils.degToRad(arm.rotation_deg || 0));
  const center = normal.clone().multiplyScalar((pole ? poleSurfaceRadius(pole, y) : poleRadiusAtHeight(y, above, type)) + thickness / 2).setY(y);
  const baseYaw = Math.atan2(mountSideVector(side).x, mountSideVector(side).z);
  const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(
    THREE.MathUtils.degToRad(arm.mountingAngle_deg || 0),
    baseYaw + THREE.MathUtils.degToRad(arm.rotation_deg || 0),
    THREE.MathUtils.degToRad(arm.tilt_deg || 0),
    "YXZ",
  ));
  // One-sided arms (e.g. davit / phase arms) shift along their own axis so the
  // arm runs from the pole face to the recorded attachment point.
  const shift = armCenterOffsetFt(arm);
  if (shift !== 0) center.add(new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion).multiplyScalar(shift));
  return {
    center,
    quaternion,
    axis: new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion).normalize(),
    up: WORLD_UP.clone().applyQuaternion(quaternion).normalize(),
    normal: new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion).normalize(),
    length: Number(arm.props.size_ft) || 8,
    width,
    thickness,
  };
}

function numericOffset(insulator: Attachment): number | null {
  const raw = insulator.props.offsetX_ft;
  if (raw === undefined || raw === "" || raw === null) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function insulatorTieOffsetFt(props: Attachment["props"]): number {
  const geometry = resolveGeometry(props);
  const height = Math.max(0.08, geometry.height_in / 12);
  const horizontal = String(props.orientation ?? "") === "horizontal" || isDistributionDeadEnd(props);
  if (props.profileKind && String(props.type) !== "Dead-End Insulator" && horizontal) return 0;
  if (horizontal) return 0.15;
  return geometry.hanging ? -height : height;
}

export interface InsulatorMountFrame {
  valid: boolean;
  mountMode: "crossarm" | "pole-side" | "pole-top";
  armDepthFt: number;
  mountQuaternion: THREE.Quaternion;
  parentArm?: Attachment;
  mountPoint: THREE.Vector3;
  tiePoint: THREE.Vector3;
  terminalPoint: THREE.Vector3;
  boltAxis: THREE.Vector3;
  bodyQuaternion: THREE.Quaternion;
  horizontalOffsetFt: number | null;
}

export function resolveInsulatorMount(
  insulator: Attachment,
  above: number,
  type: PoleType,
  all: Attachment[],
  pole?: PoleState,
): InsulatorMountFrame {
  const y = attachmentHeight(above, insulator.heightFromTop);
  const mount = String(insulator.props.mount || "pole-top");
  const tieOffset = insulatorTieOffsetFt(insulator.props);
  let parentArm: Attachment | undefined;
  let mountPoint: THREE.Vector3;
  let boltAxis = new THREE.Vector3(1, 0, 0);
  let rollAxis = new THREE.Vector3(0, 0, 1);
  let baseQuaternion = new THREE.Quaternion();
  let mountQuaternion = new THREE.Quaternion();
  let armDepthFt = 0;
  let mountMode: "crossarm" | "pole-side" | "pole-top" = "pole-top";
  let horizontalOffsetFt: number | null = null;
  let valid = true;

  if (mount === "crossarm") {
    mountMode = "crossarm";
    parentArm = all.find((a) => a.kind === "crossarm" && a.id === String(insulator.props.crossarmId));
    if (parentArm) {
      const frame = resolveCrossarmFrame(parentArm, above, type, pole);
      const slot = Math.max(0, Math.min(crossarmSlotCount(parentArm) - 1, Number(insulator.props.slot) || 0));
      horizontalOffsetFt = numericOffset(insulator) ?? crossarmSlotOffsetFt(parentArm, slot);
      mountPoint = frame.center.clone().add(
        new THREE.Vector3(horizontalOffsetFt, frame.width / 2, 0).applyQuaternion(frame.quaternion),
      );
      boltAxis = frame.axis;
      rollAxis = frame.normal;
      armDepthFt = frame.width;
      mountQuaternion = frame.quaternion.clone();
      if (followsCrossarmRotation(insulator, parentArm)) baseQuaternion = frame.quaternion.clone();
    } else {
      valid = false;
      mountPoint = new THREE.Vector3(0, y, 0);
    }
  } else if (mount === "pole-side") {
    mountMode = "pole-side";
    const radial = mountSideVector((insulator.props.mountSide as MountSide) || "front");
    radial.applyAxisAngle(WORLD_UP, THREE.MathUtils.degToRad(insulator.mountingAngle_deg || 0));
    mountPoint = radial.clone().multiplyScalar(pole ? poleSurfaceRadius(pole, y) : poleRadiusAtHeight(y, above, type)).setY(y);
    boltAxis = new THREE.Vector3().crossVectors(radial, WORLD_UP).normalize();
    if (boltAxis.lengthSq() < 1e-6) boltAxis.set(1, 0, 0);
    baseQuaternion.setFromUnitVectors(WORLD_UP, radial);
    mountQuaternion = baseQuaternion.clone();
  } else {
    mountMode = "pole-top";
    mountPoint = new THREE.Vector3(0, above, 0);
  }

  const pivotQuaternion = new THREE.Quaternion().setFromAxisAngle(
    boltAxis,
    THREE.MathUtils.degToRad(insulator.tilt_deg || 0),
  );
  const rollQuaternion = mountMode === "pole-side"
    ? new THREE.Quaternion()
    : new THREE.Quaternion().setFromAxisAngle(
        rollAxis,
        THREE.MathUtils.degToRad(insulator.mountingAngle_deg || 0),
      );
  const bodyQuaternion = pivotQuaternion.multiply(rollQuaternion).multiply(baseQuaternion);
  const tiePoint = mountPoint.clone().add(
    new THREE.Vector3(0, tieOffset, 0).applyQuaternion(bodyQuaternion),
  );

  let terminalPoint = tiePoint.clone();
  const horizontal = String(insulator.props.orientation ?? "") === "horizontal" || isDistributionDeadEnd(insulator.props);
  if (horizontal) {
    const geometry = resolveGeometry(insulator.props);
    const bodyHeight = Math.max(0.08, geometry.height_in / 12);
    const flipped = [1, "1", true, "true"].includes(insulator.props.flipped as never);
    const sign = flipped ? -1 : 1;
    const reach = insulator.props.profileKind && String(insulator.props.type) !== "Dead-End Insulator"
      ? bodyHeight
      : isDistributionDeadEnd(insulator.props)
      ? bodyHeight * (0.22 + 0.55 + 0.45) + 0.06
      : bodyHeight + 0.24;
    const localDirection = new THREE.Vector3(sign, 0, 0)
      .applyAxisAngle(WORLD_UP, THREE.MathUtils.degToRad(insulator.rotation_deg || 0))
      .applyQuaternion(bodyQuaternion);
    terminalPoint.add(localDirection.multiplyScalar(reach));
  }

  return { valid, mountMode, armDepthFt, mountQuaternion, parentArm, mountPoint, tiePoint, terminalPoint, boltAxis, bodyQuaternion, horizontalOffsetFt };
}

export function crossarmHasExplicitInsulators(arm: Attachment, all: Attachment[]): boolean {
  return all.some((a) => a.kind === "insulator" && String(a.props.crossarmId) === arm.id);
}

export function validatePoleConnections(attachments: Attachment[], spans: Span[] = []): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  for (const attachment of attachments) {
    if (ids.has(attachment.id)) issues.push(`Duplicate attachment ID ${attachment.id}`);
    ids.add(attachment.id);
    if (attachment.kind !== "insulator" || String(attachment.props.mount) !== "crossarm") continue;
    const arm = attachments.find((a) => a.kind === "crossarm" && a.id === String(attachment.props.crossarmId));
    if (!arm) issues.push(`Insulator ${attachment.id} has no valid parent crossarm`);
  }
  const refs = new Set<string>();
  for (const a of attachments) {
    if (a.kind === "insulator") refs.add(`ins:${a.id}`);
    if (a.kind === "ringbolt") refs.add(`ring:${a.id}`);
    if (a.kind === "bolt") refs.add(`bolt:${a.id}`);
    if (a.kind === "transformer") refs.add(`xfmr:${a.id}`);
    if (a.kind === "crossarm" && !crossarmHasExplicitInsulators(a, attachments) && a.props.armSlots === undefined && Number(a.props.insulatorQty ?? 0) > 0) {
      for (let i = 0; i < crossarmSlotCount(a); i++) refs.add(`arm:${a.id}:${i}`);
    }
  }
  for (const span of spans) {
    if (!refs.has(span.fromRef)) issues.push(`Span ${span.id} has dangling endpoint ${span.fromRef}`);
    if (!refs.has(span.toRef)) issues.push(`Span ${span.id} has dangling endpoint ${span.toRef}`);
  }
  return issues;
}

export function phaseForSlot(slot: number): string {
  return SLOT_PHASES[slot] || "A";
}