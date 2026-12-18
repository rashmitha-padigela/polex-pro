import { describe, expect, it } from "vitest";
import { detectPoles, DEFAULT_POLE } from "../pole-detect";

function scene() {
  const p: number[] = []; let s = 7;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let x = 0; x < 60; x += 0.3) for (let y = 0; y < 60; y += 0.3) p.push(x, y, r() * 0.05);
  // pole: 0.3 m diameter, 10 m tall at (15,15)
  for (let z = 0; z < 10; z += 0.1) for (let a = 0; a < 6; a++) p.push(15 + 0.15 * Math.cos(a), 15 + 0.15 * Math.sin(a), z);
  // tree: trunk at (40,40) + canopy 2.5 m radius from 2 to 9 m
  for (let z = 0; z < 9; z += 0.1) p.push(40, 40, z);
  for (let k = 0; k < 4000; k++) { const a = r() * 6.28, d = 2.5 * Math.sqrt(r()); p.push(40 + d * Math.cos(a), 40 + d * Math.sin(a), 2 + 7 * r()); }
  // wall 8 m long, 4 m high
  for (let x = 30; x < 38; x += 0.2) for (let z = 0; z < 4; z += 0.2) p.push(x, 10, z);
  return new Float32Array(p);
}

describe("detectPoles", () => {
  it("finds the pole and rejects tree and wall", () => {
    const pos = scene();
    const r = detectPoles(pos, pos.length / 3, { ...DEFAULT_POLE, upm: 1 }, null);
    expect(r.poles.length).toBe(1);
    const p = r.poles[0];
    expect(Math.hypot(p.cx - 15, p.cy - 15)).toBeLessThan(0.3);
    expect(p.height_m).toBeGreaterThan(9.5);
    expect(p.width_m).not.toBeNull();
    expect(p.width_m!).toBeLessThan(0.5);
    // ground points are not pole points
    expect(r.poleOf[0]).toBe(0);
  });
});
