import { expect, test } from "vitest";
import { aboveGroundHeight, automaticEmbeddedLength, applyPolePropertyPatch, normalizePoleHeading, renamePole, type PoleState } from "../types";
import { buildInsulatorProfile } from "@/lib/insulator-profile";
const pole: PoleState = { id: "p1", label: "Pole A", type: "wood", height_ft: 40, groundEmbed_ft: 6, poleClass: "Class 4", species: "SP", layoutX_ft: 120, layoutZ_ft: 45, attachments: [] };
test("height edits apply the exact 10% plus 2 ft embedded-length rule", () => {
  expect(automaticEmbeddedLength(40)).toBe(6);
  expect(automaticEmbeddedLength(55)).toBe(7.5);
  const next = applyPolePropertyPatch(pole, { height_ft: 55 });
  expect(next.groundEmbed_ft).toBe(7.5);
  expect(aboveGroundHeight(next)).toBe(47.5);
  expect(applyPolePropertyPatch(next, { height_ft: 60, groundEmbed_ft: 12 }).groundEmbed_ft).toBe(8);
});
test("non-height edits preserve saved engineering embedment and location", () => {
  const surveyed = { ...pole, groundEmbed_ft: 9 };
  expect(applyPolePropertyPatch(surveyed, { label: "P-010" }).groundEmbed_ft).toBe(9);
  expect(applyPolePropertyPatch(surveyed, { height_ft: 40 }).groundEmbed_ft).toBe(9);
  expect(applyPolePropertyPatch(surveyed, { groundEmbed_ft: 8 }).groundEmbed_ft).toBe(8);
});
test("each pole retains its own normalized compass orientation", () => {
  expect(normalizePoleHeading(360)).toBe(0);
  expect(normalizePoleHeading(-30)).toBe(330);
  expect(normalizePoleHeading(725)).toBe(5);
  const next = applyPolePropertyPatch(pole, { headingDeg: 135, compassVisible: false });
  expect(next.headingDeg).toBe(135);
  expect(next.compassVisible).toBe(false);
  expect(next.layoutX_ft).toBe(120);
  expect(next.layoutZ_ft).toBe(45);
});
test("sheet renaming changes the shared pole label without changing identifiers or connections", () => {
  const other = { ...pole, id: "p2", label: "Pole B" };
  const next = renamePole([pole, other], "p1", "  P-101  ");
  expect(next[0].label).toBe("P-101");
  expect(next[0].id).toBe("p1");
  expect(next[1]).toBe(other);
  expect(renamePole(next, "p1", "  ")).toBe(next);
});
test("spool profile uses existing envelope dimensions with a recessed groove and bore", () => {
  const spool = buildInsulatorProfile("porcelain-spool", 3.25, 3.25);
  expect(spool.lengthFt).toBeCloseTo(3.25 / 12);
  expect(Math.max(...spool.points.map(p => p.x))).toBeCloseTo(3.25 / 24);
  expect(spool.points.find(p => p.y === spool.lengthFt * 0.5)?.x).toBeCloseTo(spool.radiusFt * 0.58);
  expect(spool.points[0].x).toBeGreaterThan(0);
});