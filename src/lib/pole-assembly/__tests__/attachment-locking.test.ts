import { describe, it, expect } from "vitest";
import { aboveGroundHeight, applyPolePropertyPatch, type PoleState, type Attachment } from "@/components/pole-designer/types";
import { poleBodyRadii, poleSurfaceRadius, rotatePoleOffset } from "../pole-frame";
import { resolveCrossarmFrame, resolveInsulatorMount } from "../mount-geometry";
import { buildExportPoleGeometry, localAnchor, resolveEndpointLocal } from "@/lib/exporters/scene-geometry";
import { computePoleGeometry } from "@/lib/coordinates";
import { spanAttach } from "@/lib/clearance";
import { equipmentEnvelope, equipmentMountContacts, equipmentSupport } from "@/components/pole-designer/equipment-geometry";

const hardware: Attachment = { id: "arm", kind: "crossarm", name: "Arm", heightFromTop: 3, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { size_ft: 8, mountSide: "front", _manualRotation: 1 } };
const unit: Attachment = { ...hardware, id: "ins", kind: "insulator", props: { mount: "crossarm", crossarmId: "arm", slot: 1, type: "Pin Insulator" } };
const pole: PoleState = { id: "p", label: "P", type: "wood", height_ft: 45, groundEmbed_ft: 6.5, poleClass: "Class 4", species: "Pine", layoutX_ft: 20, layoutZ_ft: 40, groundElevation_ft: 100, attachments: [hardware, unit] };

describe("automatic attachment locking", () => {
  it.each(["fuse", "arrester", "regulator", "riser", "poletag"] as const)("connects the actual %s body to the pole instead of an empty envelope", kind => {
    const a = { ...hardware, kind, props: { width_in: 24, height_in: 48, depth_in: 18 } };
    const size = equipmentEnvelope(a), y = 10, offset = poleSurfaceRadius(pole, y) + size[2] / 2 + 0.05;
    for (const contact of equipmentMountContacts(a, size)) {
      const radius = poleSurfaceRadius(pole, y + contact.y);
      const support = equipmentSupport(radius, offset, contact.rearZ, contact.x);
      expect(support.endZ).toBeGreaterThan(contact.rearZ);
      expect(support.startZ + offset).toBeLessThanOrEqual(Math.sqrt(Math.max(0, radius * radius - contact.x ** 2)));
      expect(support.length).toBeGreaterThan(0);
    }
  });
  it("bridges the photographed regulator gap to its 0.32-depth tank, not the 0.5-depth envelope", () => {
    const support = equipmentSupport(0.4, 0.9, -0.30);
    expect(support.startZ).toBeCloseTo(-0.515);
    expect(support.endZ).toBeCloseTo(-0.285);
    expect(support.length).toBeCloseTo(0.23);
  });
  it("keeps the existing cylinder taper, including the buried section", () => {
    expect(poleBodyRadii(pole)).toEqual({ top: 0.35, bottom: 0.6 });
    expect(poleSurfaceRadius(pole, 0)).toBeCloseTo(0.6 - 0.25 * 6.5 / 45);
    expect(poleSurfaceRadius(pole, 38.5)).toBeCloseTo(0.35);
  });
  it("uses measured circumferences without changing pole dimensions", () => {
    const measured = { ...pole, topCircumference_in: 12, circumference6ftFromButt_in: 30 };
    expect(poleBodyRadii(measured).top).toBeCloseTo(12 / (24 * Math.PI));
    expect(poleSurfaceRadius(measured, 38.5)).toBeCloseTo(12 / (24 * Math.PI));
  });
  it.each([0, 90, 180, 270])("seats the arm flush after local rotation %s", rotation_deg => {
    const a = { ...hardware, rotation_deg }, above = aboveGroundHeight(pole);
    const frame = resolveCrossarmFrame(a, above, pole.type, pole);
    const inner = frame.center.clone().addScaledVector(frame.normal, -frame.thickness / 2);
    expect(Math.hypot(inner.x, inner.z)).toBeCloseTo(poleSurfaceRadius(pole, inner.y), 8);
  });
  it.each([0, 90, 180, 270])("keeps scene, export, coordinates and clearance endpoints aligned at heading %s", headingDeg => {
    const p = { ...pole, headingDeg }, above = aboveGroundHeight(p);
    const mount = resolveInsulatorMount(unit, above, p.type, p.attachments, p);
    const expected = rotatePoleOffset(mount.terminalPoint, p);
    const exported = buildExportPoleGeometry(p, [p], []).insulators[0].mount.terminalPoint;
    expect(exported.x).toBeCloseTo(expected.x); expect(exported.z).toBeCloseTo(expected.z);
    const endpoint = resolveEndpointLocal("ins:ins", p.attachments, above, p.type, p);
    expect(endpoint?.distanceTo(mount.terminalPoint)).toBeCloseTo(0);
    expect(computePoleGeometry(p).attachments[1].x).toBeCloseTo(p.layoutX_ft + expected.x, 3);
    expect(spanAttach(p, "ins:ins").z).toBeCloseTo(40 + expected.z);
  });
  it("rotates front offsets to the expected compass quadrants", () => {
    expect(rotatePoleOffset({ x: 0, y: 5, z: 1 }, { headingDeg: 90 }).x).toBeCloseTo(-1);
    expect(rotatePoleOffset({ x: 0, y: 5, z: 1 }, { headingDeg: 180 }).z).toBeCloseTo(-1);
  });
  it("height reduction from 45 to 30 ft sets 5 ft embed and a 0.5 ft framing margin", () => {
    const next = applyPolePropertyPatch({ ...pole, attachments: [{ ...hardware, heightFromTop: 35 }] }, { height_ft: 30 });
    expect(next.groundEmbed_ft).toBe(5);
    expect(next.attachments[0].heightFromTop).toBe(24.5);
    expect(localAnchor(next.attachments[0], 25, next.type, next.attachments, undefined, undefined, false, next).y).toBe(0.5);
  });
  it("preserves valid top framing distance when the pole grows", () => {
    const next = applyPolePropertyPatch(pole, { height_ft: 55 });
    expect(next.groundEmbed_ft).toBe(7.5); expect(next.attachments[0].heightFromTop).toBe(3);
  });
  it("captures the fixed guy ground anchor before moving or rotating the pole", () => {
    const guy = { ...hardware, kind: "guy" as const, props: { leadLength_ft: 20, direction_deg: 0 } };
    const next = applyPolePropertyPatch({ ...pole, attachments: [guy] }, { layoutX_ft: 70, headingDeg: 90 });
    expect(next.attachments[0].props.anchorX_ft).toBe(40); expect(next.attachments[0].props.anchorZ_ft).toBe(40);
    const again = applyPolePropertyPatch(next, { layoutX_ft: 90 });
    expect(again.attachments[0].props.anchorX_ft).toBe(40);
  });
  it.each(["fuse", "arrester", "regulator", "riser", "poletag", "transformer", "streetlight", "groundwire", "ringbolt", "bolt"] as const)("keeps %s local framing invariant through pole translation", kind => {
    const a = { ...hardware, kind, rotation_deg: 37 };
    const before = { ...pole, attachments: [a] }, moved = applyPolePropertyPatch(before, { layoutX_ft: 120, layoutZ_ft: -60 });
    const p0 = computePoleGeometry(before).attachments[0], p1 = computePoleGeometry(moved).attachments[0];
    expect(p1.x - p0.x).toBeCloseTo(100, 3); expect(p1.y - p0.y).toBeCloseTo(-100, 3);
    expect(p1.heightFromGround_ft).toBe(p0.heightFromGround_ft);
  });
});