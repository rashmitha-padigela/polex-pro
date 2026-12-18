import { describe, expect, it } from "vitest";
import proj4 from "proj4";
import { barycentricElevation, buildTin, tinContours, tinElevation, tinSpanFractions } from "../tin";
import { buildGroundSurface } from "../terrain-build";
import { bestTerrainTiles, decodeTerrarium, terrainTiles } from "../dem";
import { groundAt } from "../terrain";
import { addGroundPoints, getPointCloudState, removeDataset, unitToM, __resetPointCloud, __addRaw, updateSettings } from "../store";
import { buildGeoFrame } from "../alignment";
import { geoCloudToDesign, geoDesignToCloud, registerCloudCrs } from "../geo";
import { analyzeSpans } from "../clearance";
import type { PoleState } from "@/components/pole-designer/types";

const surface = (points: number[][], maxEdge = 1000) => buildTin(Float64Array.from(points.map(p => p[0] ?? 0)), Float64Array.from(points.map(p => p[1] ?? 0)), Float64Array.from(points.map(p => p[2] ?? 0)), maxEdge);

describe("integrated terrain TIN", () => {
  it("interpolates a known triangle exactly and never extrapolates", () => {
    expect(barycentricElevation([0, 0, 10], [10, 0, 20], [0, 10, 30], 2, 3)).toBe(18);
    expect(barycentricElevation([0, 0, 10], [10, 0, 20], [0, 10, 30], 10, 10)).toBeNull();
  });
  it("uses Float64 absolute coordinates at survey scale", () => {
    const tin = surface([[500000, 4000000, 10], [500010, 4000000, 20], [500000, 4000010, 30]]);
    expect(tinElevation(tin, 500002, 4000003)).toBeCloseTo(18, 9);
    expect(tinElevation(tin, 500100, 4000100)).toBeNull();
  });
  it("rejects long triangles and keeps gaps empty", () => {
    const tin = surface([[0, 0, 10], [100, 0, 20], [0, 100, 30]], 3);
    expect(tin.triangles.length).toBe(0);
    expect(tin.rejected).toBe(1);
    expect(tinElevation(tin, 1, 1)).toBeNull();
  });
  it("defaults the maximum edge to three times the grid spacing", () => {
    const t = buildGroundSurface(Float64Array.of(0, 1, 0), Float64Array.of(0, 0, 1), Float64Array.of(10, 10, 10), 1, null, 2);
    expect(t?.tin.cell).toBe(3);
    expect(t && groundAt(t, 0.2, 0.2)?.z).toBeCloseTo(10, 9);
  });
  it("removes duplicate points and NoData", () => {
    const tin = surface([[0, 0, 10], [0, 0, 10], [1, 0, 11], [0, 1, 12], [2, 2, -9999], [3, 3, -32768]]);
    expect(tin.xyz.length).toBe(9);
  });
  it("keeps flat-ground clearance constant when the conductor is a level chord", () => {
    const tin = surface([[0, -5, 10], [100, -5, 10], [0, 5, 10], [100, 5, 10]]);
    for (const t of tinSpanFractions(tin, { X: 0, Y: 0 }, { X: 100, Y: 0 }, 1)) expect(40 - (tinElevation(tin, 100 * t, 0) ?? NaN)).toBeCloseTo(30);
  });
  it("follows a sloped plane analytically", () => {
    const tin = surface([[0, -5, 0], [100, -5, 10], [0, 5, 0], [100, 5, 10]]);
    for (const t of [0, 0.25, 0.5, 0.75, 1]) expect(40 - (tinElevation(tin, 100 * t, 0) ?? NaN)).toBeCloseTo(40 - 10 * t);
  });
  it("finds an off-midspan hill missed by endpoint checks", () => {
    const tin = surface([[0, -5, 0], [0, 5, 0], [30.25, -5, 25], [30.25, 5, 25], [100, -5, 0], [100, 5, 0]]);
    const fractions = tinSpanFractions(tin, { X: 0, Y: 0 }, { X: 100, Y: 0 }, 1);
    const values = fractions.map(t => ({ x: 100 * t, clearance: 30 - (tinElevation(tin, t * 100, 0) ?? NaN) }));
    const minimum = values.reduce((a, b) => a.clearance < b.clearance ? a : b);
    expect(values[0]?.clearance).toBeGreaterThan(15);
    expect(values.at(-1)?.clearance).toBeGreaterThan(15);
    expect(minimum.x).toBeCloseTo(30.25, 8);
    expect(minimum.clearance).toBeCloseTo(5, 8);
    expect(fractions.length).toBeGreaterThan(101);
  });
  it("contours intersect the known sloped surface at their exact elevation", () => {
    const tin = surface([[0, 0, 0], [10, 0, 10], [0, 10, 0]]);
    const contours = tinContours(tin, 2);
    expect(contours.length).toBeGreaterThan(0);
    for (let k = 0; k < contours.length; k += 3) expect(contours[k]).toBeCloseTo(contours[k + 2] ?? NaN, 8);
  });
  it("decodes Terrarium RGB exactly", () => {
    expect(decodeTerrarium(128, 1, 128)).toBe(1.5);
    expect(decodeTerrarium(0, 0, 0)).toBe(-32768);
  });
  it("uses the exact US survey foot definition", () => {
    expect(unitToM({ units: "usft" })).toBe(1200 / 3937);
    expect(unitToM({ units: "ft" })).toBe(0.3048);
  });
  it("limits tile downloads and validates geographic input", () => {
    expect(terrainTiles([{ gpsLat: 34.05, gpsLng: -118 }], 100).tiles.length).toBeGreaterThan(0);
    expect(() => terrainTiles([{ gpsLat: 91, gpsLng: -118 }], 100)).toThrow();
    expect(() => terrainTiles([{ gpsLat: 0, gpsLng: 0 }, { gpsLat: 60, gpsLng: 100 }], 100)).toThrow(/16 tiles/);
  });
  it("project CRS changes do not relabel or reinterpret source coordinates", () => {
    __resetPointCloud(); updateSettings({ crs: "EPSG:32611", units: "m" });
    updateSettings({ projectCrs: "EPSG:2229" });
    expect(getPointCloudState().settings.crs).toBe("EPSG:32611");
    expect(getPointCloudState().settings.units).toBe("m");
  });
  it("supports NAD83(2011) USGS WKT and State Plane EPSG:32140/EPSG:6343 across worker boundaries", async () => {
    const usgsWkt = `COMPD_CS["NAD83(2011) / UTM zone 14N + NAVD88 height",PROJCS["NAD83(2011) / UTM zone 14N",GEOGCS["NAD83(2011)",DATUM["NAD83_National_Spatial_Reference_System_2011",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",-99],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1],AUTHORITY["EPSG","6343"]],VERT_CS["NAVD88 height",VERT_DATUM["North American Vertical Datum 1988",2005],UNIT["metre",1],AUTHORITY["EPSG","5703"]]]`;
    expect(registerCloudCrs("EPSG:32140")).toBe("EPSG:32140");
    expect(registerCloudCrs("EPSG:6343")).toBe("EPSG:6343");

    __resetPointCloud();
    const makePole = (id: string, label: string, lat: number, lng: number, x: number, z: number, elev: number): PoleState => ({
      id, label, type: "wood", poleClass: "H4", height_ft: 40, groundEmbed_ft: 6, layoutX_ft: x, layoutZ_ft: z,
      gpsLat: lat, gpsLng: lng, groundElevation_ft: elev, elevationSource: "pointcloud",
      attachments: [{ id: `i-${id}`, kind: "insulator", name: "Pin Insulator", heightFromTop: 2, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: {} }],
    });
    const p1 = makePole("p1", "2", 30.58418464, -97.83554264, 0, 0, 928.874);
    const p2 = makePole("p2", "3", 30.58427026, -97.83536595, 55.6017, -31.1419, 929.39);
    const { frame } = buildGeoFrame([p1, p2], [{ id: "d1", name: "usgs.laz", format: "laz", kind: "ground", count: 4, sourceCount: 4, stride: 1, origin: [0, 0, 0], pos: new Float32Array(12), bounds: { minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 1, maxZ: 1 }, cls: null, crs: usgsWkt, warnings: [], cat: new Uint8Array(4), visible: true, classificationSource: "file", status: "ready" }], "");
    expect(frame.code.startsWith("LOCAL:")).toBe(true);
    expect(frame.def).toContain("PROJCS");

    // Simulate a fresh worker thread where LOCAL:<hash> is not registered yet.
    const a = geoDesignToCloud(frame, p1.layoutX_ft, p1.layoutZ_ft ?? 0);
    const b = geoDesignToCloud(frame, p2.layoutX_ft, p2.layoutZ_ft ?? 0);
    const fakeWorkerFrame = { ...frame, code: `LOCAL:worker_${Date.now()}` };
    expect(proj4.defs(fakeWorkerFrame.code)).toBeUndefined();
    const wa = geoDesignToCloud(fakeWorkerFrame, p1.layoutX_ft, p1.layoutZ_ft ?? 0);
    expect(wa.X).toBeCloseTo(a.X, 4);
    expect(wa.Y).toBeCloseTo(a.Y, 4);
    const roundTrip = geoCloudToDesign(fakeWorkerFrame, wa.X, wa.Y);
    expect(roundTrip.x).toBeCloseTo(p1.layoutX_ft, 2);

    // Build a real TIN around the two poles and verify span clearance computes cleanly.
    const pts: [number, number, number][] = [
      [a.X - 20, a.Y - 20, 283.12], [b.X + 20, a.Y - 20, 283.28],
      [a.X - 20, b.Y + 20, 283.15], [b.X + 20, b.Y + 20, 283.30],
    ];
    const pos = new Float32Array(pts.flatMap(([x, y, z]) => [x - pts[0]![0], y - pts[0]![1], z - pts[0]![2]]));
    updateSettings({ tinMaxEdge: 200, units: "m", geo: fakeWorkerFrame, origin: { x: a.X, y: a.Y, z: 283.12 } });
    await __addRaw("usgs", { count: 4, sourceCount: 4, stride: 1, origin: pts[0]!, pos, bounds: { minX: a.X - 20, maxX: b.X + 20, minY: a.Y - 20, maxY: b.Y + 20, minZ: 283.12, maxZ: 283.30 }, cls: new Uint8Array([2, 2, 2, 2]), crs: usgsWkt, warnings: [] }, "ground");
    const st = getPointCloudState();
    const analysis = analyzeSpans([p1, p2], [{ id: "sp1", fromPoleId: p1.id, toPoleId: p2.id, fromRef: "ins:i-p1", toRef: "ins:i-p2", conductorType: "primary", size: "336 ACSR", span_ft: 63.7, sag_ft: 1.5, tension_lb: 3000, color: "#16a34a" }], st.terrain, st.datasets, st.settings, { x: a.X, y: a.Y, z: 283.12, rot: 0, geo: fakeWorkerFrame }, "road_truck");
    expect(analysis.spans[0]?.profile.length).toBeGreaterThan(2);
    expect(analysis.spans[0]?.minClearance_ft).toBeGreaterThan(20);
  });
  it("clears stale Web DEM settings when the last dataset is removed and picks finer zoom for small corridors", async () => {
    __resetPointCloud();
    const req = bestTerrainTiles([{ gpsLat: 30.3494, gpsLng: -97.5222 }, { gpsLat: 30.3497, gpsLng: -97.5215 }], 100);
    expect(req.zoom).toBe(14);
    expect(req.tiles.length).toBeLessThanOrEqual(4);

    updateSettings({ units: "m", crs: "EPSG:32614", verticalDatum: "Provider DEM — vertical datum not verified", tinMaxEdge: 30 });
    await addGroundPoints([[642000, 3358000, 163.5], [642010, 3358000, 163.6], [642000, 3358010, 163.7]], "EPSG:32614", { source: "AWS Terrain Tiles DEM", title: "Web DEM — Preliminary", license: "Open", url: "https://registry.opendata.aws/terrain-tiles/" });
    const id = getPointCloudState().datasets[0]!.id;
    await removeDataset(id);
    const after = getPointCloudState();
    expect(after.datasets.length).toBe(0);
    expect(after.settings.crs).toBe("");
    expect(after.settings.verticalDatum).toBe("");
    expect(after.settings.tinMaxEdge).toBeNull();
    expect(after.settings.geo).toBeNull();
  });
});