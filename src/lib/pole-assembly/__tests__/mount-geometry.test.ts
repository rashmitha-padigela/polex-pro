import { describe, expect, it } from "vitest";
import type { Attachment } from "@/components/pole-designer/types";
import {
  canDragInsulator,
  crossarmSlotOffsetFt,
  isInsulatorDimensionTextVisible,
  isInsulatorPositionLocked,
  resolveCrossarmFrame,
  resolveEquipmentFrame,
  resolveInsulatorMount,
  validatePoleConnections,
} from "../mount-geometry";
import { armDrawsOwnInsulators } from "@/lib/exporters/scene-geometry";
import { findInsulatorSpec } from "@/components/pole-designer/insulators";

const arm = (over: Partial<Attachment> = {}): Attachment => ({
  id: "arm-1",
  kind: "crossarm",
  name: "8 ft Tangent Crossarm",
  heightFromTop: 1.5,
  rotation_deg: 0,
  tilt_deg: 0,
  mountingAngle_deg: 0,
  props: {
    size_ft: 8,
    thickness_in: 4.75,
    phaseSpacing_in: 30,
    armSlots: 3,
    insulatorQty: 0,
    mountSide: "front",
    followRotation: 1,
  },
  ...over,
});

const insulator = (id: string, slot: number, over: Partial<Attachment> = {}): Attachment => ({
  id,
  kind: "insulator",
  name: "Pin Insulator",
  heightFromTop: 1.5,
  rotation_deg: 0,
  tilt_deg: 0,
  mountingAngle_deg: 0,
  props: {
    type: "Pin Insulator",
    mount: "crossarm",
    crossarmId: "arm-1",
    slot,
    phase: ["A", "B", "C"][slot] ?? "A",
  },
  ...over,
});

describe("authoritative insulator mounting geometry", () => {
  it("manufacturer endpoint matches exact effective length throughout bolt rotation", () => {
    const crossarm = arm({ rotation_deg: 37 });
    for (const orientation of ["vertical", "horizontal"]) {
      for (const tilt_deg of [0, 90, 180, 270, 360]) {
        const unit = insulator("manufacturer", 1, { tilt_deg, props: {
          ...insulator("x", 1).props, type: "Line Post Insulator", profileKind: "polymer-post",
          height_in: 13, diameter_in: 4.8, orientation, hanging: "false",
        } });
        const m = resolveInsulatorMount(unit, 34, "wood", [crossarm, unit]);
        expect(m.terminalPoint.distanceTo(m.mountPoint)).toBeCloseTo(13 / 12, 8);
      }
    }
  });
  it("seats three phase units on unique crossarm top-face points", () => {
    const crossarm = arm();
    const units = [insulator("i-a", 0), insulator("i-b", 1), insulator("i-c", 2)];
    const frame = resolveCrossarmFrame(crossarm, 34, "wood");
    const mounts = units.map((unit) => resolveInsulatorMount(unit, 34, "wood", [crossarm, ...units]));

    expect(new Set(mounts.map((m) => m.mountPoint.x.toFixed(5))).size).toBe(3);
    expect(mounts.map((m) => m.horizontalOffsetFt)).toEqual([-2.5, 0, 2.5]);
    for (const mount of mounts) {
      const local = mount.mountPoint.clone().sub(frame.center).applyQuaternion(frame.quaternion.clone().invert());
      expect(local.y).toBeCloseTo(frame.width / 2, 6);
      expect(local.z).toBeCloseTo(0, 6);
    }
  });

  it("applies crossarm yaw and tilt to both mounting point and terminal", () => {
    const crossarm = arm({ rotation_deg: 43, tilt_deg: 12 });
    const unit = insulator("i-a", 0, { tilt_deg: 90 });
    const frame = resolveCrossarmFrame(crossarm, 34, "wood");
    const mount = resolveInsulatorMount(unit, 34, "wood", [crossarm, unit]);
    const localMount = mount.mountPoint.clone().sub(frame.center).applyQuaternion(frame.quaternion.clone().invert());

    expect(localMount.x).toBeCloseTo(crossarmSlotOffsetFt(crossarm, 0), 6);
    expect(localMount.y).toBeCloseTo(frame.width / 2, 6);
    expect(mount.terminalPoint.distanceTo(mount.mountPoint)).toBeCloseTo(6.5 / 12, 6);
    expect(mount.terminalPoint.distanceTo(mount.tiePoint)).toBeCloseTo(0, 6);
  });

  it("keeps the bolt seated but preserves independent orientation when follow is off", () => {
    const crossarm = arm({ rotation_deg: 90, tilt_deg: 8 });
    const unit = insulator("i-a", 2, { props: { ...insulator("x", 2).props, followArmRotation: 0 } });
    const frame = resolveCrossarmFrame(crossarm, 34, "wood");
    const mount = resolveInsulatorMount(unit, 34, "wood", [crossarm, unit]);
    const localMount = mount.mountPoint.clone().sub(frame.center).applyQuaternion(frame.quaternion.clone().invert());

    expect(localMount.x).toBeCloseTo(crossarmSlotOffsetFt(crossarm, 2), 6);
    expect(mount.bodyQuaternion.x).toBeCloseTo(0, 6);
    expect(mount.bodyQuaternion.y).toBeCloseTo(0, 6);
    expect(mount.bodyQuaternion.z).toBeCloseTo(0, 6);
    expect(mount.bodyQuaternion.w).toBeCloseTo(1, 6);
    expect(mount.tiePoint.x).toBeCloseTo(mount.mountPoint.x, 6);
    expect(mount.tiePoint.z).toBeCloseTo(mount.mountPoint.z, 6);
  });

  it("resolves pole-top and pole-side mounts without floating", () => {
    const top = insulator("top", 0, { heightFromTop: 4, props: { type: "Pole Top Insulator", mount: "pole-top" } });
    const side = insulator("side", 0, { heightFromTop: 4, props: { type: "Line Post Insulator", mount: "pole-side", mountSide: "back" } });
    const topMount = resolveInsulatorMount(top, 34, "wood", [top, side]);
    const sideMount = resolveInsulatorMount(side, 34, "wood", [top, side]);

    expect(topMount.mountPoint.toArray()).toEqual([0, 34, 0]);
    expect(sideMount.mountPoint.y).toBe(30);
    expect(sideMount.mountPoint.z).toBeLessThan(0);
    expect(sideMount.valid).toBe(true);
  });

  it("moves a dead-end conductor terminal to the real shoe and respects flipping", () => {
    const crossarm = arm();
    const left = insulator("left", 1, {
      props: { ...insulator("x", 1).props, type: "Distribution Dead-End Insulator", orientation: "horizontal", deadEnd: 1, flipped: 1 },
    });
    const right = insulator("right", 1, {
      props: { ...left.props, flipped: 0 },
    });
    const l = resolveInsulatorMount(left, 34, "wood", [crossarm, left, right]);
    const r = resolveInsulatorMount(right, 34, "wood", [crossarm, left, right]);

    expect(l.terminalPoint.distanceTo(l.tiePoint)).toBeGreaterThan(1);
    expect(r.terminalPoint.distanceTo(r.tiePoint)).toBeGreaterThan(1);
    expect(Math.sign(l.terminalPoint.x - l.tiePoint.x)).toBe(-Math.sign(r.terminalPoint.x - r.tiePoint.x));
  });

  it("reports duplicate IDs, missing parents, and dangling conductor refs", () => {
    const crossarm = arm();
    const good = insulator("same", 0);
    const duplicate = insulator("same", 1, { props: { ...insulator("x", 1).props, crossarmId: "missing" } });
    const issues = validatePoleConnections([crossarm, good, duplicate], [{
      id: "span-1", fromPoleId: "p1", toPoleId: "p1", fromRef: "ins:same", toRef: "ins:gone",
      conductorType: "primary", size: "336 ACSR", sag_ft: 2, tension_lb: 2500, span_ft: 100, color: "green",
    }]);

    expect(issues.some((issue) => issue.includes("Duplicate attachment ID"))).toBe(true);
    expect(issues.some((issue) => issue.includes("no valid parent crossarm"))).toBe(true);
    expect(issues.some((issue) => issue.includes("dangling endpoint ins:gone"))).toBe(true);
  });

  it("standalone manual crossarm draws zero dummy insulators", () => {
    const manualArm = arm({ props: { size_ft: 8, thickness_in: 4.75, material: "Wood", mountSide: "front", insulatorQty: 0, armSlots: 3, followRotation: 1, phaseSpacing_in: 30, armType: "Tangent" } });
    expect(armDrawsOwnInsulators(manualArm)).toBe(false);
    const emptyLegacyArm = arm({ props: { size_ft: 8, mountSide: "front" } });
    expect(armDrawsOwnInsulators(emptyLegacyArm)).toBe(false);
  });

  it("keeps pin and pole-top stud lengths realistic and seats crossarm mounting bolt flush to the arm hole", () => {
    expect(findInsulatorSpec("Pin Insulator")?.geometry.stud_in).toBeLessThanOrEqual(6);
    expect(findInsulatorSpec("Pole Top Insulator")?.geometry.stud_in).toBeLessThanOrEqual(6);

    const crossarm = arm({ rotation_deg: 45, tilt_deg: 10, mountingAngle_deg: 15 });
    const unit = insulator("i-a", 0);
    const frame = resolveCrossarmFrame(crossarm, 34, "wood");
    const mount = resolveInsulatorMount(unit, 34, "wood", [crossarm, unit]);

    expect(mount.mountMode).toBe("crossarm");
    expect(mount.armDepthFt).toBeCloseTo(frame.width, 6);
    expect(mount.mountQuaternion.angleTo(frame.quaternion)).toBeCloseTo(0, 6);

    const poleTop = insulator("top", 0, { props: { type: "Pole Top Insulator", mount: "pole-top" } });
    const topMount = resolveInsulatorMount(poleTop, 34, "wood", [poleTop]);
    expect(topMount.mountMode).toBe("pole-top");
    expect(topMount.armDepthFt).toBe(0);
  });

  it("rotates crossarm in X, Y, Z while keeping child insulators rigidly attached", () => {
    const crossarm = arm({ rotation_deg: 60, tilt_deg: 15, mountingAngle_deg: 20 });
    const unit = insulator("i-c", 2);
    const frame = resolveCrossarmFrame(crossarm, 34, "wood");
    const mount = resolveInsulatorMount(unit, 34, "wood", [crossarm, unit]);
    const local = mount.mountPoint.clone().sub(frame.center).applyQuaternion(frame.quaternion.clone().invert());

    expect(local.x).toBeCloseTo(crossarmSlotOffsetFt(crossarm, 2), 6);
    expect(local.y).toBeCloseTo(frame.width / 2, 6);
    expect(local.z).toBeCloseTo(0, 6);
    expect(mount.bodyQuaternion.angleTo(frame.quaternion)).toBeCloseTo(0, 6);
  });

  it("rotates crossarm insulators around all three axes without shifting the mounting hole", () => {
    const crossarm = arm({ rotation_deg: 30 });
    const base = resolveInsulatorMount(insulator("i-1", 1), 34, "wood", [crossarm, insulator("i-1", 1)]);
    const rotated = resolveInsulatorMount(
      insulator("i-1", 1, { rotation_deg: 45, tilt_deg: 90, mountingAngle_deg: 25 }),
      34,
      "wood",
      [crossarm, insulator("i-1", 1, { rotation_deg: 45, tilt_deg: 90, mountingAngle_deg: 25 })],
    );
    expect(rotated.mountPoint.distanceTo(base.mountPoint)).toBeCloseTo(0, 6);
    expect(rotated.bodyQuaternion.angleTo(base.bodyQuaternion)).toBeGreaterThan(0.5);
  });

  it("pivots all pole-mounted equipment cleanly around the pole face in X, Y, Z", () => {
    for (const kind of ["transformer", "fuse", "arrester", "regulator", "streetlight", "bolt", "ringbolt"] as const) {
      const eq: Attachment = {
        id: `eq-${kind}`, kind, name: kind, heightFromTop: 8,
        rotation_deg: 90, tilt_deg: 15, mountingAngle_deg: -20,
        props: { mountSide: "front" },
      };
      const f = resolveEquipmentFrame(eq, 34, "wood");
      expect(f.mountPoint.y).toBeCloseTo(26, 6);
      expect(Math.hypot(f.mountPoint.x, f.mountPoint.z)).toBeCloseTo(f.poleRadius, 6);
      expect(f.radial.x).toBeCloseTo(1, 5);
      expect(f.tiltRad).toBeCloseTo((15 * Math.PI) / 180, 6);
      expect(f.rollRad).toBeCloseTo((-20 * Math.PI) / 180, 6);
    }
  });

  it("controls insulator dimension text visibility per insulator, defaulting to ON", () => {
    const defaultIns = insulator("i-def", 0);
    const hiddenIns = insulator("i-off", 1, { props: { ...insulator("x", 1).props, showDimensionText: 0 } });
    const visibleIns = insulator("i-on", 2, { props: { ...insulator("x", 2).props, showDimensionText: 1 } });

    expect(isInsulatorDimensionTextVisible(defaultIns)).toBe(true);
    expect(isInsulatorDimensionTextVisible(hiddenIns)).toBe(false);
    expect(isInsulatorDimensionTextVisible(visibleIns)).toBe(true);
  });

  it("locks insulator mouse dragging by default (ON) and allows drag only when turned OFF", () => {
    const crossarm = arm();
    const defaultPin = insulator("i-default", 0);
    const lockedPin = insulator("i-locked", 1, { props: { ...insulator("x", 1).props, lockPosition: 1 } });
    const unlockedPin = insulator("i-unlocked", 2, { props: { ...insulator("x", 2).props, lockPosition: 0 } });

    expect(isInsulatorPositionLocked(defaultPin)).toBe(true);
    expect(canDragInsulator(defaultPin, crossarm)).toBe(false);

    expect(isInsulatorPositionLocked(lockedPin)).toBe(true);
    expect(canDragInsulator(lockedPin, crossarm)).toBe(false);

    expect(isInsulatorPositionLocked(unlockedPin)).toBe(false);
    expect(canDragInsulator(unlockedPin, crossarm)).toBe(true);
    expect(canDragInsulator(unlockedPin, null)).toBe(false);
  });
});