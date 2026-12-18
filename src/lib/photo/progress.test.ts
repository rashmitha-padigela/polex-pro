import { describe, it, expect } from "vitest";
import { batchProgress } from "./progress";
describe("batchProgress", () => {
  it("is 100% with zero ETA when all images processed", () => {
    expect(batchProgress({ total: 3, done: 3, durationsMs: [1, 2, 3], activeElapsedMs: 0 })).toEqual({ percent: 100, remaining: 0, etaMs: 0 });
  });
  it("ETA is average duration times remaining images", () => {
    const p = batchProgress({ total: 4, done: 2, durationsMs: [10000, 20000], activeElapsedMs: 0 });
    expect(p.remaining).toBe(2);
    expect(p.etaMs).toBe(30000);
    expect(p.percent).toBe(50);
  });
  it("never reports 100% while an image is still pending", () => {
    expect(batchProgress({ total: 1, done: 0, durationsMs: [], activeElapsedMs: 999999 }).percent).toBeLessThan(100);
  });
});
