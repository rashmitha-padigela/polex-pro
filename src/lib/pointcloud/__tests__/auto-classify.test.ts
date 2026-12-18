import { describe, it, expect } from "vitest";
import { autoClassify, DEFAULT_AUTO } from "../auto-classify";

describe("autoClassify", () => {
  it("separates ground, a flat roof and a scattered tree", () => {
    const pts: number[] = []; let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let x = 0; x < 60; x += 0.5) for (let y = 0; y < 60; y += 0.5) pts.push(x, y, 0.02 * x + rnd() * 0.05); // sloped ground
    for (let x = 10; x < 20; x += 0.4) for (let y = 10; y < 20; y += 0.4) pts.push(x, y, 0.02 * x + 6); // roof 6 m
    for (let i = 0; i < 3000; i++) pts.push(40 + rnd() * 5, 40 + rnd() * 5, 0.8 + 3 + rnd() * 6); // tree crown
    const pos = new Float32Array(pts); const n = pos.length / 3;
    const r = autoClassify(pos, n, { ...DEFAULT_AUTO, upm: 1 });
    const groundN = 120 * 120, roofN = 25 * 25;
    let g = 0, b = 0, v = 0;
    for (let i = 0; i < groundN; i++) if (r.cls[i] === 2) g++;
    for (let i = groundN; i < groundN + roofN; i++) if (r.cls[i] === 6) b++;
    for (let i = groundN + roofN; i < n; i++) if (r.cls[i] >= 3 && r.cls[i] <= 5) v++;
    expect(g / groundN).toBeGreaterThan(0.95);
    expect(b / roofN).toBeGreaterThan(0.8);
    expect(v / 3000).toBeGreaterThan(0.8);
  });
});
