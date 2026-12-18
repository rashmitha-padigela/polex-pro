import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { parseFeaFile } from "../feature-codes";
import { writeLas } from "../export-las";
import { parseLas } from "../las";

describe("fea + las export", () => {
  it("parses feature codes", () => {
    const p = "/mnt/user-uploads/plssurvey_1.fea";
    if (!existsSync(p)) return;
    const c = parseFeaFile(readFileSync(p, "utf8"));
    expect(c.find((x) => x.code === 10)?.name).toBe("GROUND");
    expect(c.find((x) => x.code === 31)?.name).toBe("ROAD - PAVED");
  });
  it("round-trips LAS", async () => {
    const d: any = { count: 2, origin: [500000, 4000000, 100], pos: new Float32Array([0, 0, 0, 1.5, 2.25, 3]), cls: new Uint8Array([2, 64]), bounds: { minX: 500000, maxX: 500001.5, minY: 4000000, maxY: 4000002.25, minZ: 100, maxZ: 103 }, crs: null };
    const r = await parseLas(await writeLas(d).arrayBuffer());
    expect(r.count).toBe(2); expect(Array.from(r.cls!)).toEqual([2, 64]);
    expect(r.origin[0] + r.pos[3]).toBeCloseTo(500001.5, 3);
    expect(r.pointFormat).toBe(6);
  });
});
