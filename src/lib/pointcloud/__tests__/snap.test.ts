import { describe, it, expect, beforeEach } from "vitest";
import { anchorSurfaceZ, displayBases, planGroundSnap, applyGroundSnap, undoGroundSnap, sceneBaseY, resolveCloudGround } from "../snap";
import type { Terrain } from "../terrain";
import { buildGroundSurface } from "../terrain-build";
import { parseCrsText, registerCloudCrs } from "../geo";
import { __resetPointCloud, __addRaw, cloudToDesign, getPointCloudState, updateSettings, type Dataset } from "../store";
import { CAT } from "../types";
import { lidarPlacement } from "../lidar-place";
import type { PoleState } from "@/components/pole-designer/types";

const n = 10;
const terrain: Terrain = {
  minX: 0, minY: 0, cell: 1, nx: n, ny: n, z: new Float64Array(n * n).fill(30), std: new Float64Array(n * n).fill(0.01),
  filled: new Uint8Array(n * n), groundPoints: 100, coverage: 1, gapCells: 0, meanStd: 0.01, zMin: 30, zMax: 30, warnings: [],
};
const frame = { x: 0, y: 0, z: 30, rot: 0, geo: null };
const settings = { units: "m" as const, geo: { code: "EPSG:32614", ref: { lat: 0, lng: 0 }, anchorLayout: { x: 0, z: 0 } } };
const pole = (id: string, x: number, z: number, extra: Partial<PoleState> = {}) =>
  ({ id, label: id, layoutX_ft: x, layoutZ_ft: z, height_ft: 40, attachments: [{ id: "a" }], ...extra }) as unknown as PoleState;
const D = "Point cloud ground (NAVD88)";

describe("snap poles to ground", () => {
  const plain = { units: "m" as const, geo: null };
  it("snaps base to the terrain, keeps XY/attachments, and is idempotent", () => {
    const poles = [pole("A", 10, -10, { groundElevation_ft: 50, elevationSource: "google" })];
    const rows = planGroundSnap(poles, terrain, frame, plain, D);
    expect(rows[0].ground_ft).toBeCloseTo(30 / 0.3048, 2);
    const r1 = applyGroundSnap(poles, rows, D, true);
    expect(r1.poles[0].groundElevation_ft).toBeCloseTo(98.425, 2);
    expect(r1.poles[0].layoutX_ft).toBe(10);
    expect(r1.poles[0].attachments).toBe(poles[0].attachments);
    const rows2 = planGroundSnap(r1.poles, terrain, frame, plain, D);
    expect(rows2[0].delta_ft).toBe(0);
    const r2 = applyGroundSnap(r1.poles, rows2, D, true);
    expect(r2.poles[0].groundElevation_ft).toBe(r1.poles[0].groundElevation_ft);
  });
  it("skips poles outside terrain and leaves them unchanged", () => {
    const poles = [pole("B", 500, -500, { groundElevation_ft: 12 })];
    const rows = planGroundSnap(poles, terrain, frame, settings.geo ? plain : plain, D);
    expect(rows[0].status).toBe("SKIPPED");
    expect(applyGroundSnap(poles, rows, D, true).poles[0].groundElevation_ft).toBe(12);
  });
  it("skips everything without terrain or placement", () => {
    expect(planGroundSnap([pole("C", 1, -1)], null, frame, plain, D)[0].status).toBe("SKIPPED");
    expect(planGroundSnap([pole("C", 1, -1)], terrain, null, plain, D)[0].status).toBe("SKIPPED");
  });
  it("warns on manual placement and does not apply warnings unless asked", () => {
    const poles = [pole("D", 10, -10)];
    const rows = planGroundSnap(poles, terrain, frame, plain, D);
    expect(rows[0].status).toBe("WARNING");
    expect(applyGroundSnap(poles, rows, D, false).summary.aligned).toBe(0);
  });
  it("undo restores original elevation and source", () => {
    const poles = [pole("E", 10, -10, { groundElevation_ft: 7, elevationSource: "manual" })];
    const r = applyGroundSnap(poles, planGroundSnap(poles, terrain, frame, plain, D), D, true);
    const u = undoGroundSnap(r.poles, r.snapshot);
    expect(u[0].groundElevation_ft).toBe(7); expect(u[0].elevationSource).toBe("manual");
  });
  it("scene base is relative to the cloud design ground", () => {
    expect(sceneBaseY(pole("F", 0, 0, { groundElevation_ft: 105, elevationSource: "pointcloud" }), 100)).toBe(5);
    expect(sceneBaseY(pole("G", 0, 0, { groundElevation_ft: 105, elevationSource: "google" }), 100)).toBe(0);
  });

  it("snaps to nearest valid LiDAR ground across a pole-trunk micro-gap (within 1.5 m READY, 1.5–5 m WARNING)", () => {
    const zGap = new Float64Array(n * n).fill(163.55);
    // Carve a 1-cell hole right at (5, 5) — typical pole-trunk LiDAR shadow
    zGap[5 * n + 5] = NaN;
    const gapTerrain: Terrain = { ...terrain, z: zGap, zMin: 163.55, zMax: 163.55 };
    const geo = { code: "EPSG:32614", ref: { lat: 30.3494, lng: -97.5222 }, anchorLayout: { x: 0, z: 0 } };
    // Pole placed in cloud coords at (5.5, 5.5) using manual frame (0,0) with geo-style check
    const ftPerM = 1 / 0.3048;
    const pShadow = pole("P1", 5.5 * ftPerM, -5.5 * ftPerM, { groundElevation_ft: 536.58, elevationSource: "google" });
    // Nearest ground cell centers are 1.0 m away (within SNAP_DIRECT_RADIUS_M = 1.5 m)
    const rows = planGroundSnap([pShadow], gapTerrain, { x: 0, y: 0, z: 163.55, rot: 0, geo: null }, { units: "m", geo: null }, D);
    expect(rows[0]!.ground_ft).toBeCloseTo(163.55 * ftPerM, 2);
    expect(rows[0]!.surfaceMethod).toBe("nearest-ground");
    expect(rows[0]!.nearestDist_ft).toBeGreaterThan(0);
    // Test 3 m gap (between 1.5 m and 5 m): resolves with WARNING rather than SKIPPED
    const zWide = new Float64Array(n * n).fill(NaN);
    zWide[5 * n + 8] = 164.0; // (8.5, 5.5) is 3.0 m from (5.5, 5.5)
    const wideTerrain: Terrain = { ...terrain, z: zWide, zMin: 164.0, zMax: 164.0 };
    const res = resolveCloudGround(wideTerrain, [], 5.5, 5.5, { units: "m", geo });
    expect(res).not.toBeNull();
    expect(res!.z).toBeCloseTo(164.0, 4);
    expect(res!.dist_m).toBeCloseTo(3.0, 2);
  });

  it("resolves anchor elevation and snaps poles from raw LiDAR datasets even when terrain is null (never collapses origin.z to 0)", () => {
    const ftPerM = 1 / 0.3048;
    const origin: [number, number, number] = [642000, 3358000, 163.5];
    // Mix of ground points (~163.55 m), pole shaft points (+5..10 m), and one low noise outlier (-50 m)
    const pts: [number, number, number, number][] = [
      [0.2, 0.1, 0.05, CAT.ground],
      [-0.3, 0.2, 0.06, CAT.ground],
      [0.1, -0.2, 0.04, CAT.ground],
      [0.0, 0.0, 8.0, CAT.pole],
      [0.0, 0.0, -50.0, CAT.noise],
    ];
    const pos = new Float32Array(pts.flatMap(([x, y, z]) => [x, y, z]));
    const cat = Uint8Array.from(pts.map((p) => p[3]));
    const ds: Dataset = {
      id: "ds-1", name: "texas.copc.laz", format: "laz", kind: "mixed", count: pts.length, sourceCount: pts.length, stride: 1,
      origin, pos, cls: null, cat, visible: true, classificationSource: "file", status: "ready", warnings: [],
      bounds: { minX: origin[0] - 1, maxX: origin[0] + 1, minY: origin[1] - 1, maxY: origin[1] + 1, minZ: origin[2] - 50, maxZ: origin[2] + 8 },
      crs: null,
    };
    const refZ = anchorSurfaceZ(null, [ds], origin[0], origin[1], { units: "m", geo: null });
    expect(refZ).not.toBeNull();
    expect(refZ!.fromAnchor).toBe(true);
    expect(refZ!.z).toBeCloseTo(163.55, 2);

    const frameAtAnchor = { x: origin[0], y: origin[1], z: refZ!.z, rot: 0, geo: null };
    const p1 = pole("P1", 0, 0, { groundElevation_ft: 536.58, elevationSource: "google" });
    const rows = planGroundSnap([p1], null, frameAtAnchor, { units: "m", geo: null }, D, [ds]);
    expect(rows[0]!.ground_ft).toBeCloseTo(163.55 * ftPerM, 2);
    const applied = applyGroundSnap([p1], rows, D, true);
    expect(applied.summary.aligned).toBe(1);
    const snappedP1 = applied.poles[0]!;
    expect(snappedP1.elevationSource).toBe("pointcloud");
    // In 3D scene coordinates, the snapped pole base and the LiDAR ground point must align to the same Y (≈ 0 ft)
    const poleSceneY = sceneBaseY(snappedP1, refZ!.z * ftPerM);
    const cloudGroundSceneY = cloudToDesign(frameAtAnchor, ftPerM, origin[0] + 0.2, origin[1] + 0.1, 163.55).y;
    expect(Math.abs(poleSceneY - cloudGroundSceneY)).toBeLessThan(0.01);
    // Unsnapped pole displayBases with dataset also lands on LiDAR ground instead of 536 ft below
    const disp = displayBases([p1], null, frameAtAnchor, { units: "m", geo: null }, refZ!.z * ftPerM, [ds]).get("P1")!;
    expect(disp.provisional).toBe(true);
    expect(Math.abs(disp.y - cloudGroundSceneY)).toBeLessThan(0.01);
  });

  it("keeps terrain and TIN intact when contour generation exceeds the segment budget", () => {
    // Create a sloped grid and request an impossibly tiny contour interval
    const xs: number[] = [], ys: number[] = [], zs: number[] = [];
    for (let i = 0; i <= 15; i++) for (let j = 0; j <= 15; j++) { xs.push(i); ys.push(j); zs.push(100 + i * 10); }
    const surface = buildGroundSurface(Float64Array.from(xs), Float64Array.from(ys), Float64Array.from(zs), 1, 5, 0.0001);
    expect(surface).not.toBeNull();
    expect(surface!.tin.triangles.length).toBeGreaterThan(0);
    expect(surface!.warnings.some((w) => /Contours omitted/i.test(w))).toBe(true);
  });

  it("parses WKT2 PROJCRS with ID[EPSG,...] and rounded US survey foot vertical units", () => {
    const wkt2 = `COMPOUNDCRS["NAD83(2011) / UTM zone 14N + NAVD88",PROJCRS["NAD83(2011) / UTM zone 14N",BASEGEOGCRS["NAD83(2011)"],ID["EPSG",6343]],VERTCRS["NAVD88 height (ftUS)",CS[vertical,1],AXIS["gravity-related height (H)",up,LENGTHUNIT["US survey foot",0.30480061]]]]`;
    const parsed = parseCrsText(wkt2);
    expect(parsed.epsg).toBe("EPSG:6343");
    expect(parsed.verticalUnits).toBe("usft");
    expect(registerCloudCrs(wkt2)).toBe("EPSG:6343");
  });
});

describe("lidarPlacement ground snapping", () => {
  beforeEach(() => __resetPointCloud());

  it("snaps a picked mid-pole LiDAR point down to the ground elevation at its XY", async () => {
    const xs = [0, 2, 0, 2], ys = [0, 0, 2, 2], zs = [163.5, 163.5, 163.5, 163.5];
    const pos = new Float32Array(xs.flatMap((x, i) => [x, ys[i]!, zs[i]! - 163.5]));
    await __addRaw("tile", {
      count: 4, sourceCount: 4, stride: 1, origin: [642000, 3358000, 163.5], pos,
      cls: new Uint8Array([2, 2, 2, 2]),
      bounds: { minX: 642000, maxX: 642002, minY: 3358000, maxY: 3358002, minZ: 163.5, maxZ: 163.5 },
      crs: null, warnings: [],
    }, "ground");
    updateSettings({ units: "m", origin: { x: 642000, y: 3358000, z: 163.5 } });
    expect(getPointCloudState().terrain).not.toBeNull();
    // Pick a point 6 m up a pole shaft above (642001, 3358001)
    const lp = lidarPlacement({ X: 642001, Y: 3358001, Z: 169.5, dataset: "tile" });
    expect(lp).not.toBeNull();
    expect(lp!.Z).toBeCloseTo(163.5, 3);
    expect(lp!.groundElevation_ft).toBeCloseTo(163.5 / 0.3048, 2);
  });
});
