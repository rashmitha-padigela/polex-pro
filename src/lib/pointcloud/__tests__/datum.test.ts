import { test, expect } from "vitest";
import { wgs84ToNad83, nad83ToWgs84 } from "@/lib/pointcloud/datum";
test("matches PROJ", () => {
  const a = wgs84ToNad83(34.05, -118.25, 0, 2026.78);
  expect(a.lat).toBeCloseTo(34.049998249, 8); expect(a.lng).toBeCloseTo(-118.249983547, 8); expect(a.h).toBeCloseTo(0.682209908, 3);
  const b = wgs84ToNad83(40, -75, 0, 2026.78);
  expect(b.lat).toBeCloseTo(39.999990388, 8); expect(b.lng).toBeCloseTo(-74.999992485, 8);
  const r = nad83ToWgs84(a.lat, a.lng, a.h, 2026.78);
  expect(r.lat).toBeCloseTo(34.05, 10); expect(r.lng).toBeCloseTo(-118.25, 10);
});
