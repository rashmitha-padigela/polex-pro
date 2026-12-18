import { describe, it, expect, beforeEach } from "vitest";
import { buildTerrain, groundAt } from "../terrain";
import { parseLas } from "../las";
import { parseXyz } from "../xyz";
import { __addRaw, __resetPointCloud, getPointCloudState, removeDataset, designToCloud, cloudToDesign } from "../store";
import { analyzeSpans } from "../clearance";
import { spanAttach } from "@/lib/clearance";
import type { PoleState, Span } from "@/components/pole-designer/types";

function slopeGround(n = 60) {
  const xs: number[] = [], ys: number[] = [], zs: number[] = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= 20; j++) { xs.push(i); ys.push(j - 10); zs.push(100 + 0.1 * i); }
  return { xs: Float64Array.from(xs), ys: Float64Array.from(ys), zs: Float64Array.from(zs) };
}

describe("terrain", () => {
  it("interpolates a sloped plane exactly", () => {
    const g = slopeGround();
    const t = buildTerrain(g.xs, g.ys, g.zs, 1)!;
    expect(groundAt(t, 30.5, 0)!.z).toBeCloseTo(100 + 0.1 * 30, 0);
    expect(Math.abs(groundAt(t, 20, 0)!.z - 102)).toBeLessThan(0.1);
  });
  it("returns null outside data instead of extrapolating", () => {
    const g = slopeGround();
    const t = buildTerrain(g.xs, g.ys, g.zs, 1)!;
    expect(groundAt(t, 500, 500)).toBeNull();
  });
});

describe("readers", () => {
  it("reads a LAS 1.2 format-0 file with scale/offset and classes", async () => {
    const pts = [[1, 2, 3, 2], [4, 5, 6, 14]];
    const buf = new ArrayBuffer(227 + pts.length * 20);
    const dv = new DataView(buf);
    "LASF".split("").forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)));
    dv.setUint8(24, 1); dv.setUint8(25, 2); dv.setUint16(94, 227, true); dv.setUint32(96, 227, true);
    dv.setUint8(104, 0); dv.setUint16(105, 20, true); dv.setUint32(107, pts.length, true);
    [131, 139, 147].forEach((o) => dv.setFloat64(o, 0.01, true));
    dv.setFloat64(155, 1000, true); dv.setFloat64(163, 2000, true); dv.setFloat64(171, 0, true);
    dv.setFloat64(187, 1001, true); dv.setFloat64(203, 2002, true); dv.setFloat64(219, 3, true);
    pts.forEach((p, i) => { const o = 227 + i * 20; dv.setInt32(o, p[0] * 100, true); dv.setInt32(o + 4, p[1] * 100, true); dv.setInt32(o + 8, p[2] * 100, true); dv.setUint8(o + 15, p[3]); });
    const r = await parseLas(buf);
    expect(r.count).toBe(2);
    expect(r.origin[0] + r.pos[3]).toBeCloseTo(1004, 4);
    expect(r.cls![1]).toBe(14);
  });
  it("reads CSV with header columns", async () => {
    const r = await parseXyz("x,y,z,class\n1,2,3,2\n4,5,6,2\nbad,row,,\n");
    expect(r.count).toBe(2);
    expect(r.warnings[0]).toMatch(/skipped/);
  });
});

describe("store + clearance", () => {
  beforeEach(() => __resetPointCloud());
  it("adds and removes datasets, rebuilding the surface", async () => {
    const g = slopeGround();
    const n = g.xs.length; const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = g.xs[i]; pos[i * 3 + 1] = g.ys[i]; pos[i * 3 + 2] = g.zs[i] - 100; }
    await __addRaw("g", { count: n, sourceCount: n, stride: 1, origin: [0, 0, 100], pos, cls: new Uint8Array(n).fill(2), bounds: { minX: 0, maxX: 60, minY: -10, maxY: 10, minZ: 100, maxZ: 106 }, crs: null, warnings: [] }, "mixed");
    expect(getPointCloudState().terrain).not.toBeNull();

    // Two poles 50 ft apart in a ft-unit cloud; wire 30 ft above ground with 5 ft sag.
    const st = getPointCloudState();
    const settings = { ...st.settings, units: "ft" as const };
    const origin = { x: 5, y: 0, z: 100, rot: 0 };
    const pole = (id: string, x: number): PoleState => ({ id, label: id, type: "wood", height_ft: 40, poleClass: "4", species: "SP", groundEmbed_ft: 6, layoutX_ft: x, attachments: [{ id: id + "i", kind: "insulator", name: "i", heightFromTop: 4, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: {} }] });
    const span: Span = { id: "s", fromPoleId: "A", toPoleId: "B", fromRef: "Ai", toRef: "Bi", conductorType: "neutral", size: "x", sag_ft: 5, tension_lb: 0, span_ft: 50, color: "#000" };
    const r = analyzeSpans([pole("A", 0), pole("B", 50)], [span], st.terrain, st.datasets, settings, origin, "road_truck");
    // The actual shared insulator terminal includes its mount height. Ground and chord
    // have the same slope, so the minimum must equal that terminal height minus sag.
    const expectedMinimum = spanAttach(pole("A", 0), "Ai").y - span.sag_ft;
    expect(r.spans[0]?.minClearance_ft).toBeCloseTo(expectedMinimum, 1);
    expect(r.spans[0].minAt!.station_ft).toBeGreaterThan(20);
    expect(r.spans[0].cloudCablePoints).toBe(0);

    await removeDataset("g");
    expect(getPointCloudState().terrain).toBeNull();
  });
  it("design ↔ cloud coordinates round-trip", () => {
    const o = { x: 500000, y: 4000000, z: 12 };
    const c = designToCloud(o, 3.28084, 100, -50);
    const d = cloudToDesign(o, 3.28084, c.X, c.Y, 12);
    expect(d.x).toBeCloseTo(100, 6); expect(d.z).toBeCloseTo(-50, 6);
  });
});

import { georeferenceFromPoles } from "../georef";
import { designToCloud as d2c } from "../store";
import proj4 from "proj4";
describe("georeference", () => {
  it("places GPS poles on their projected UTM coordinates with convergence rotation", () => {
    const mk = (id: string, lat: number, lng: number, x: number, z: number) => ({ id, label: id, type: "wood", height_ft: 40, poleClass: "4", species: "SP", groundEmbed_ft: 6, gpsLat: lat, gpsLng: lng, layoutX_ft: x, layoutZ_ft: z, attachments: [] }) as PoleState;
    // Pole B is ~100 m east-north-east; layout from the app's ENU convention (north = −z).
    const a = mk("A", 34.05, -118.0, 0, 0);
    const bLat = 34.0503, bLng = -117.999;
    const eastFt = (bLng - -118.0) * Math.cos((34.05 * Math.PI) / 180) * 111_319.49 * 3.28084;
    const northFt = (bLat - 34.05) * 110_922 * 3.28084;
    const b = mk("B", bLat, bLng, eastFt, -northFt);
    const g = georeferenceFromPoles([a, b], "EPSG:26911", 0);
    const [ax, ay] = proj4("EPSG:4326", "EPSG:26911", [-118.0, 34.05]);
    expect(g.origin.x).toBeCloseTo(ax, 3); expect(g.origin.y).toBeCloseTo(ay, 3);
    expect(Math.abs(g.rotation_deg)).toBeGreaterThan(0.1); // west of zone 11 central meridian
    expect(g.units).toBe("m");
    const m = d2c({ ...g.origin, rot: (g.rotation_deg * Math.PI) / 180 }, 3.28084, b.layoutX_ft, b.layoutZ_ft!);
    const [bx, by] = proj4("EPSG:4326", "EPSG:26911", [bLng, bLat]);
    expect(Math.hypot(m.X - bx, m.Y - by)).toBeLessThan(0.5);
  });
  it("rotation round-trips design ↔ cloud", () => {
    const o = { x: 10, y: 20, z: 0, rot: 0.3 };
    const c = d2c(o, 1, 50, -30);
    const back = cloudToDesign(o, 1, c.X, c.Y, 0);
    expect(back.x).toBeCloseTo(50, 9); expect(back.z).toBeCloseTo(-30, 9);
  });
});
