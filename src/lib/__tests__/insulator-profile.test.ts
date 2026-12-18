import { expect, test } from "vitest";
import { buildInsulatorProfile } from "../insulator-profile";

test("original profiles keep the documented envelope without inflated sheds", () => {
  for (const kind of ["porcelain-pin", "polymer-post", "porcelain-disc"] as const) {
    const profile = buildInsulatorProfile(kind, 12, 6, 8);
    expect(profile.lengthFt).toBe(1);
    expect(Math.max(...profile.points.map(p => p.x))).toBe(0.25);
    expect(profile.points.every(p => p.y >= 0 && p.y <= profile.lengthFt)).toBe(true);
    expect(profile.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  }
});

test("invalid dimensions rejected and visual detail safely bounded", () => {
  expect(() => buildInsulatorProfile("polymer-post", NaN, 6)).toThrow();
  expect(() => buildInsulatorProfile("porcelain-pin", 10, 0)).toThrow();
  expect(buildInsulatorProfile("polymer-post", 12, 6, 1000).shedCount).toBe(64);
});

test("documented rod diameter determines the core radius", () => {
  const profile = buildInsulatorProfile("polymer-post", 13, 4.8, 3, 1.5);
  expect(profile.points[0].x).toBeCloseTo(1.5 / 24, 10);
  expect(Math.max(...profile.points.map(p => p.x))).toBeCloseTo(4.8 / 24, 10);
});