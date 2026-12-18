import { describe, it, expect, vi, afterEach } from "vitest";
import {
  INTL_FOOT_IN_US_SURVEY_FEET,
  INTL_FOOT_TO_METERS,
  US_SURVEY_FOOT_TO_METERS,
  feetToMetersExact,
  isUsSurveyFootUnit,
  metersToFeetExact,
  rationalToDecimalString,
} from "../units";
import {
  TRANSFORM_BATCH_SIZE,
  countPointsOutsideBbox,
  transformPointsBatched,
  type TransformResponse,
} from "../api";
import {
  BUILT_IN_NAD27,
  BUILT_IN_NAD83,
  BUILT_IN_UTM,
  BUILT_IN_WORLD,
  applyFootUnitToProj4,
  buildCrsDetails,
  ensureCrsRegistered,
  localTransformPoints,
  parseLocalPrjOrCustom,
} from "../built-in-catalog";
import { formatCrsCoord, projectFromWgs84 } from "@/lib/coordinate-systems";
import { prjFor } from "@/lib/exporters/prj";
import { buildGeoFrame } from "@/lib/pointcloud/alignment";
import { geoDesignToCloud } from "@/lib/pointcloud/geo";
import type { PoleState } from "@/components/pole-designer/types";

describe("Exact rational foot definitions", () => {
  it("uses exact International foot (0.3048 m = 381/1250) and US Survey foot (1200/3937 m)", () => {
    expect(INTL_FOOT_TO_METERS).toEqual({ num: 381n, den: 1250n });
    expect(US_SURVEY_FOOT_TO_METERS).toEqual({ num: 1200n, den: 3937n });
    expect(rationalToDecimalString(INTL_FOOT_IN_US_SURVEY_FEET, 6)).toBe("0.999998");
  });

  it("converts between meters and US Survey / International feet without drift", () => {
    expect(feetToMetersExact(1000000, false)).toBe(304800);
    expect(metersToFeetExact(304800, false)).toBe(1000000);
    expect(feetToMetersExact(3937, true)).toBe(1200);
    expect(metersToFeetExact(1200, true)).toBe(3937);
    // Difference over 1,000,000 ft is exactly 2 ftUS ≈ 0.6096 m
    const diffM = feetToMetersExact(1000000, true) - feetToMetersExact(1000000, false);
    expect(diffM).toBeCloseTo(0.6096012192, 8);
  });

  it("detects US Survey foot axis units automatically", () => {
    expect(isUsSurveyFootUnit("ftUS")).toBe(true);
    expect(isUsSurveyFootUnit("US survey foot")).toBe(true);
    expect(isUsSurveyFootUnit("metre")).toBe(false);
    expect(isUsSurveyFootUnit("foot")).toBe(false);
  });
});

describe("CRS API batching and area-of-use validation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("batches >5,000 points into chunks of 5,000 and merges warnings", async () => {
    vi.stubEnv("VITE_CRS_API_URL", "https://crs.example.test");
    const calls: number[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { points: [number, number][] };
      calls.push(body.points.length);
      const resp: TransformResponse = {
        operation: {
          description: "NAD27 to NAD83",
          accuracy_m: 0.15,
          grids_needed: ["us_noaa_conus.tif"],
          grids_available: false,
        },
        warnings: [{ level: "red", message: "Grid file us_noaa_conus.tif is not installed" }],
        points: body.points.map(([x, y]) => [x + 1, y + 1]),
      };
      return new Response(JSON.stringify(resp), { status: 200 });
    }));

    const pts: [number, number][] = Array.from({ length: TRANSFORM_BATCH_SIZE + 120 }, (_, i) => [i, i]);
    const progress: [number, number][] = [];
    const res = await transformPointsBatched(
      { source_crs: "EPSG:4267", target_crs: "EPSG:4269", points: pts },
      (done, total) => progress.push([done, total]),
    );
    expect(calls).toEqual([5000, 120]);
    expect(res.points).toHaveLength(5120);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]?.level).toBe("red");
    expect(progress).toEqual([[5000, 5120], [5120, 5120]]);
  });

  it("counts points outside the CRS area-of-use bbox", () => {
    const texasBbox: [number, number, number, number] = [-100, 28, -93, 31];
    const pts: [number, number][] = [
      [-95.36, 29.76], // inside
      [-97.74, 30.26], // inside
      [-122.41, 37.77], // outside
    ];
    expect(countPointsOutsideBbox(pts, texasBbox)).toBe(1);
  });
});

describe("Built-in State Plane, UTM, World, and PRJ coordinate systems", () => {
  it("includes complete State Plane NAD83 and NAD27 FIPS zones including 4204: Texas South Central and Puerto Rico", () => {
    expect(BUILT_IN_NAD83.length).toBeGreaterThanOrEqual(120);
    expect(BUILT_IN_NAD27.length).toBeGreaterThanOrEqual(120);
    expect(BUILT_IN_UTM.length).toBe(165);
    expect(BUILT_IN_WORLD.length).toBeGreaterThanOrEqual(15);

    const tx83 = BUILT_IN_NAD83.find((z) => z.fips === "4204");
    expect(tx83?.displayLabel).toBe("4204: Texas South Central");
    expect(tx83?.id).toBe("EPSG:32140");

    const pr83 = BUILT_IN_NAD83.find((z) => z.fips === "5200");
    expect(pr83?.displayLabel).toBe("5200: Puerto Rico And Virgin Islands");

    const ak9 = BUILT_IN_NAD83.find((z) => z.fips === "5009");
    expect(ak9?.displayLabel).toBe("5009: Alaska Zone No. 9");
  });

  it("accurately reprojects Houston, TX from WGS84 to 4204: Texas South Central (EPSG:32140)", () => {
    const res = localTransformPoints({
      source_crs: "EPSG:4326",
      target_crs: "EPSG:32140",
      points: [[-95.3698, 29.7604]],
    });
    const pt = res.points[0];
    expect(pt).toBeDefined();
    // Houston TX in NAD83 / Texas South Central (meters): E ≈ 949,975 m, N ≈ 4,218,370 m
    expect(pt![0]).toBeGreaterThan(945000);
    expect(pt![0]).toBeLessThan(955000);
    expect(pt![1]).toBeGreaterThan(4215000);
    expect(pt![1]).toBeLessThan(4225000);
  });

  it("switches proj4 foot definition cleanly between International foot and US Survey foot", () => {
    const base = "+proj=lcc +lat_1=30.28333333 +lat_2=28.38333333 +lat_0=27.83333333 +lon_0=-99 +x_0=600000 +y_0=4000000 +datum=NAD83 +units=m +no_defs";
    expect(applyFootUnitToProj4(base, true)).toContain("+units=us-ft");
    const baseUs = base.replace("+units=m", "+units=us-ft");
    expect(applyFootUnitToProj4(baseUs, false)).toContain("+units=ft");
  });

  it("parses a WKT .prj definition locally and builds full export details", () => {
    const tx = BUILT_IN_NAD83.find((z) => z.fips === "4204")!;
    const det = buildCrsDetails(tx);
    expect(det.wkt1_esri).toContain("Lambert_Conformal_Conic");
    expect(det.proj_string).toContain("+proj=lcc");
    expect(det.parameters["State Plane FIPS"]?.value).toBe("4204");

    const parsed = parseLocalPrjOrCustom(det.wkt1_esri);
    expect(parsed.identify.parsed_name).toContain("4204");
    expect(parsed.identify.datum).toBeTruthy();
  });

  it("validates CRS registration, rejects broken definitions, and supports PRJ export for catalog CRS", () => {
    expect(ensureCrsRegistered("EPSG:32140")).toBe(true);
    expect(ensureCrsRegistered("UNKNOWN")).toBe(false);
    expect(ensureCrsRegistered("CUSTOM:INVALID", "+proj=not_a_real_projection")).toBe(false);

    const p = projectFromWgs84(29.7604, -95.3698, "EPSG:32140");
    expect(p).not.toBeNull();
    expect(Number.isFinite(p!.x)).toBe(true);
    expect(Number.isFinite(p!.y)).toBe(true);

    const formatted = formatCrsCoord(29.7604, -95.3698, "EPSG:32140");
    expect(formatted.x).not.toBe("—");
    expect(formatted.y).not.toBe("—");

    const prj = prjFor("EPSG:32140");
    expect(prj).toContain("Lambert_Conformal_Conic");
  });

  it("propagates catalog CRS definition into GeoFrame and updates converter when foot unit changes", () => {
    const pole: PoleState = {
      id: "p1", label: "P1", type: "wood", poleClass: "4", height_ft: 40, groundEmbed_ft: 6,
      layoutX_ft: 0, layoutZ_ft: 0, gpsLat: 29.7604, gpsLng: -95.3698, attachments: [],
    };
    ensureCrsRegistered("EPSG:32140", null, false);
    const { frame } = buildGeoFrame([pole], [], "EPSG:32140");
    expect(frame.code).toBe("EPSG:32140");
    expect(frame.def).toContain("+proj=lcc");
    const inMeters = geoDesignToCloud(frame, 0, 0);

    ensureCrsRegistered("EPSG:32140", null, true);
    const inUsFt = geoDesignToCloud({ ...frame, def: undefined }, 0, 0);
    // X in US survey feet is ~3.280833× meters
    expect(inUsFt.X / inMeters.X).toBeCloseTo(3937 / 1200, 4);
    // Restore metric definition for subsequent tests
    ensureCrsRegistered("EPSG:32140", null, false);
  });
});