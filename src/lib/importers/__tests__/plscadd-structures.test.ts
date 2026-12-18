import { describe, it, expect } from "vitest";
import { summarizeStructures } from "../plscadd";
import type { PlsAsset } from "../plscadd";

const a = (id: string, type: PlsAsset["type"], lng: number, name = id): PlsAsset =>
  ({ id, type, name, folderPath: [], geometries: [], attributes: {}, raw: {}, resources: [], centroid: [lng, 30, 0] } as unknown as PlsAsset);

describe("PLS-CADD structure dedupe", () => {
  it("merges a location marker with its pole mesh into one structure", () => {
    const s = summarizeStructures([a("m1", "structure", -98), a("p1", "pole", -98.00001), a("m2", "structure", -98.001)]);
    expect(s).toHaveLength(2);
    expect(s[0].assetIds).toEqual(["m1", "p1"]);
    expect(s.every((x) => !x.meshOnly)).toBe(true);
  });
  it("flags meshes without a location marker for review", () => {
    const s = summarizeStructures([a("p9", "pole", -97)]);
    expect(s[0].meshOnly).toBe(true);
  });
  it("ignores crossarms, insulators and cables", () => {
    expect(summarizeStructures([a("c", "crossarm", -98), a("w", "conductor", -98), a("i", "insulator", -98)])).toHaveLength(0);
  });
});
