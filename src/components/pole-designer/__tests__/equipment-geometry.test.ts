import { expect, test } from "vitest";
import { equipmentEnvelope, equipmentTag } from "../equipment-geometry";
import type { Attachment } from "../types";
const a: Attachment = { id: "f1", kind: "fuse", name: "Fuse", heightFromTop: 3, rotation_deg: 75, tilt_deg: 0, mountingAngle_deg: 0, props: { voltage_kV: 15, rating_A: 100 } };
test("measured dimensions override all approximate display sizes without mutating engineering data", () => {
  const measured = { ...a, props: { ...a.props, width_in: 12, height_in: 24, depth_in: 6 } };
  const before = JSON.stringify(measured);
  expect(equipmentEnvelope(measured)).toEqual([1, 2, 0.5]);
  expect(JSON.stringify(measured)).toBe(before);
  expect(measured.heightFromTop).toBe(3); expect(measured.rotation_deg).toBe(75);
});
test("fuse 15, 27 and 35 kV classes retain their inputs and vary display height only", () => {
  expect(equipmentEnvelope(a)).toEqual([0.2, 0.7, 0.2]);
  expect(equipmentEnvelope({ ...a, props: { voltage_kV: 27 } })[1]).toBeCloseTo(0.7 * Math.sqrt(27 / 15));
  expect(equipmentEnvelope({ ...a, props: { voltage_kV: 35 } })[1]).toBeCloseTo(0.7 * Math.sqrt(35 / 15));
});
test("arrester 10, 18 and 24 kV classes use safe display-only envelopes", () => {
  expect(equipmentEnvelope({ ...a, kind: "arrester", props: { voltage_kV: 10 } })[1]).toBeCloseTo(0.55);
  for (const v of [18, 24]) expect(equipmentEnvelope({ ...a, kind: "arrester", props: { voltage_kV: v } })[1]).toBeCloseTo(0.55 * Math.sqrt(v / 10));
});
test("invalid imported dimensions cannot create NaN or negative meshes", () => {
  expect(equipmentEnvelope({ ...a, props: { width_in: -12, height_in: Infinity, depth_in: NaN } })).toEqual([0.2, 0.7, 0.2]);
});
test("asset text reflects only the entered identification fields", () => {
  expect(equipmentTag({ ...a, kind: "poletag", props: { text: "P-42", circuitId: "C-7", ownerCode: "SA", fiberText: "FO" } })).toBe("SA\nC-7\nP-42\nFO");
});