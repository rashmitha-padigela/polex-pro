import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { displayBases } from "../snap";
import { expandPoleBox } from "../pole-bounds";
import { aboveGroundHeight, type PoleState } from "@/components/pole-designer/types";
import type { Terrain } from "../terrain";

// 20 x 20 m tile, 1 m cells, ground sloping 2 m per metre east (0 → 38 m) — varied terrain.
const n = 20;
const z = new Float64Array(n * n);
for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) z[j * n + i] = (i + 0.5) * 2;
z[5 * n + 15] = NaN; // a gap cell
const terrain: Terrain = {
  minX: 0, minY: 0, cell: 1, nx: n, ny: n, z, std: new Float64Array(n * n).fill(0.01),
  filled: new Uint8Array(n * n), groundPoints: 400, coverage: 1, gapCells: 1, meanStd: 0.01, zMin: 1, zMax: 39, warnings: [],
};
const FT = 1 / 0.3048;
const frame = { x: 0, y: 0, z: 1, rot: 0, geo: null }; // design origin at cloud (0,0), ref = lowest ground
const settings = { units: "m" as const, geo: null };
const ref = frame.z * FT;
const pole = (id: string, xm: number, ym: number, extra: Partial<PoleState> = {}) =>
  ({ id, label: id, type: "wood", height_ft: 45, groundEmbed_ft: 6.5, layoutX_ft: xm * FT, layoutZ_ft: -ym * FT, attachments: [], ...extra }) as unknown as PoleState;
const groundFt = (xm: number) => xm * 2 * FT; // bilinear value of the slope at x metres

describe("design poles on varied LiDAR terrain", () => {
  const poles = [pole("low", 3, 10), pole("mid", 10, 10), pole("high", 17, 4)];
  const bases = displayBases(poles, terrain, frame, settings, ref);

  it("draws each unsnapped pole on the ground at its own X/Y, flagged provisional", () => {
    for (const [id, x] of [["low", 3], ["mid", 10], ["high", 17]] as const) {
      const b = bases.get(id)!;
      expect(b.provisional).toBe(true);
      expect(b.y).toBeCloseTo(groundFt(x) - ref, 3);
    }
    expect(bases.get("high")!.y - bases.get("low")!.y).toBeCloseTo(28 * FT, 3);
  });

  it("never buries a pole at the tile's lowest ground", () => {
    for (const p of poles) expect(bases.get(p.id)!.y).toBeGreaterThan(0);
  });

  it("does not write elevation to the pole", () => {
    expect(poles.every((p) => p.groundElevation_ft === undefined && p.elevationSource === undefined)).toBe(true);
  });

  it("keeps snapped point-cloud elevations authoritative", () => {
    const s = pole("snapped", 10, 10, { groundElevation_ft: 70, elevationSource: "pointcloud" });
    const b = displayBases([s], terrain, frame, settings, ref).get("snapped")!;
    expect(b).toEqual({ y: 70 - ref, provisional: false });
  });

  it("falls back to the reference level over gaps or outside coverage, unflagged", () => {
    const out = displayBases([pole("gap", 15.5, 5.5), pole("out", 50, 50)], terrain, frame, settings, ref);
    expect(out.get("gap")).toEqual({ y: 0, provisional: false });
    expect(out.get("out")).toEqual({ y: 0, provisional: false });
  });

  it("frames each full pole from its local ground to its top", () => {
    for (const p of poles) {
      const y0 = bases.get(p.id)!.y;
      const box = expandPoleBox(p, y0, new THREE.Box3());
      expect(box.min.y).toBeCloseTo(y0, 6);
      expect(box.max.y).toBeCloseTo(y0 + aboveGroundHeight(p), 6);
      expect(box.max.y - box.min.y).toBeCloseTo(45 - 6.5, 6);
      expect(box.containsPoint(new THREE.Vector3(p.layoutX_ft, y0 + 1, p.layoutZ_ft!))).toBe(true);
    }
    const all = new THREE.Box3();
    for (const p of poles) expandPoleBox(p, bases.get(p.id)!.y, all);
    expect(all.min.y).toBeCloseTo(bases.get("low")!.y, 6);
    expect(all.max.y).toBeCloseTo(bases.get("high")!.y + 38.5, 6);
  });
});
