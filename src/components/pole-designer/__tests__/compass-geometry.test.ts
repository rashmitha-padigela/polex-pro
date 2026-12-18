import { expect, test } from "vitest";
import { azimuthPoint, azimuthToHeading, headingToAzimuth, pointerHeading } from "../compass-geometry";

test.each([[0, 0, -4], [90, 4, 0], [180, 0, 4], [270, -4, 0]])("reference azimuth %s has the specified ground-plane axes", (a, x, z) => {
  const p = azimuthPoint(a, 4);
  expect(p[0]).toBeCloseTo(x); expect(p[1]).toBe(0); expect(p[2]).toBeCloseTo(z);
});
test("reference compass preserves existing +X zero plan/export headings", () => {
  expect(azimuthToHeading(90)).toBe(0);
  expect(headingToAzimuth(0)).toBe(90);
  expect(azimuthToHeading(0)).toBe(270);
  for (const heading of [0, 45, 90, 180, 270, 355]) expect(azimuthToHeading(headingToAzimuth(heading))).toBe(heading);
});
test("drag snaps to 5 degree ticks, including wraparound", () => {
  const point = azimuthPoint(12, 4);
  expect(pointerHeading(point[0], point[2])).toBe(280);
  const wrapped = azimuthPoint(359, 4);
  expect(pointerHeading(wrapped[0], wrapped[2])).toBe(270);
  expect(pointerHeading(0, 0)).toBeNull();
});