import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { computeCrossingClearances, crossingLocationCount, crossingVerticalRequirement } from "../plan-profile/crossings";
import { conductorSeries, type Alignment, type SheetData, type Structure } from "../plan-profile/model";
import { sheetFromDesign } from "../plan-profile/from-design";
import { CrossingLayer, CrossingProfileFallback, CrossingSchedule } from "@/components/plan-profile/CrossingLayer";

const point = (x: number) => 0.08 + (x / 100) * 0.84;
const structure = (id: string, x: number, z: number, station: number, elevation = 100, ht = 40): Structure => ({
  id, description: id, station, ht, elevation, px: point(x), py: point(z),
});
const alignment = (id: string, fromId: string, toId: string, conductorType: string, height: number, voltage_kV?: number, sag_ft = 0): Alignment => ({
  id, fromId, toId, color: "#000", conductorType, voltage_kV, fromHeight_ft: height, toHeight_ft: height, sag_ft, label: id,
});
const sheet = (alignments: Alignment[]): SheetData => ({
  structures: [structure("D1", 0, 0, 0), structure("D2", 100, 100, 100), structure("T1", 0, 100, 200), structure("T2", 100, 0, 300)],
  alignments, roads: [], hScale_ft: 100, vScale_ft: 20,
  planFrame: { minX: 0, minZ: 0, width: 100, height: 100, pad: 0.08 },
  title: { project: "Crossing", road: "", drawing: "", date: "", sheet: "" },
});

describe("cable-to-cable crossing clearances", () => {
  it("measures exact vertical and horizontal geometry at the plan intersection", () => {
    const data = sheet([alignment("D", "D1", "D2", "primary", 30, 12.47), alignment("T", "T1", "T2", "transmission", 40, 12.47)]);
    const before = JSON.stringify(data);
    const result = computeCrossingClearances(data, conductorSeries(data));
    expect(result).toHaveLength(1);
    const c = result[0]!;
    expect(c.crossingType).toBe("intersection");
    expect(c.pairCategory).toBe("T × D");
    expect(c.upperFromPoleId).toBe("T1");
    expect(c.upperToPoleId).toBe("T2");
    expect(c.lowerFromPoleId).toBe("D1");
    expect(c.lowerToPoleId).toBe("D2");
    expect(c.vertical_ft).toBeCloseTo(10, 8);
    expect(c.distance3d_ft).toBeCloseTo(10, 6);
    expect(c.horizontal_ft).toBe(0);
    expect(c.angle_deg).toBeCloseTo(90, 8);
    expect(c.worldX_ft).toBeCloseTo(50, 8);
    expect(c.worldZ_ft).toBeCloseTo(50, 8);
    expect(c.upperStation_ft).toBeCloseTo(250, 8);
    expect(c.lowerStation_ft).toBeCloseTo(50, 8);
    expect(c.requiredVertical_ft).toBe(2);
    expect(c.status).toBe("pass");
    expect(c.statusLabel).toBe("PASS");
    expect(JSON.stringify(data)).toBe(before);
  });

  it("detects Distribution × Distribution, Transmission × Transmission, and Primary × Communication crossings", () => {
    const dd = sheet([
      alignment("D-east", "D1", "D2", "primary", 28, 12.47, 1.5),
      alignment("D-north", "T1", "T2", "primary", 35, 12.47, 2.0),
    ]);
    const ddRes = computeCrossingClearances(dd, conductorSeries(dd));
    expect(ddRes).toHaveLength(1);
    expect(ddRes[0]!.pairCategory).toBe("D × D");
    expect(ddRes[0]!.vertical_ft).toBeCloseTo(6.5, 6);
    expect(ddRes[0]!.requiredVertical_ft).toBe(2);
    expect(ddRes[0]!.status).toBe("pass");

    const tt = sheet([
      alignment("T-low", "D1", "D2", "transmission", 45, 69, 3),
      alignment("T-high", "T1", "T2", "transmission", 65, 230, 5),
    ]);
    const ttRes = computeCrossingClearances(tt, conductorSeries(tt));
    expect(ttRes).toHaveLength(1);
    expect(ttRes[0]!.pairCategory).toBe("T × T");
    expect(ttRes[0]!.vertical_ft).toBeCloseTo(18, 6);
    // 230 kV (139.43 kV L-G @ 1.05x) + 69 kV (41.83 kV L-G @ 1.05x) = 181.26 kV -> excess 159.26 kV * 0.4/12 = 5.3087 ft + 2 = 7.3087 ft
    expect(ttRes[0]!.requiredVertical_ft).toBeCloseTo(7.3087, 3);
    expect(ttRes[0]!.status).toBe("pass");

    const dComm = sheet([
      alignment("Comm", "D1", "D2", "communication", 22, undefined, 1),
      alignment("Pri", "T1", "T2", "primary", 30, 12.47, 1.5),
    ]);
    const dCommRes = computeCrossingClearances(dComm, conductorSeries(dComm));
    expect(dCommRes).toHaveLength(1);
    expect(dCommRes[0]!.pairCategory).toBe("D × Comm");
    expect(dCommRes[0]!.vertical_ft).toBeCloseTo(7.5, 6);
    expect(dCommRes[0]!.requiredVertical_ft).toBe(4);
    expect(dCommRes[0]!.status).toBe("pass");
  });

  it("applies NESC Rule 233C2a voltage adders (>22 kV) and Rule 233C2b altitude correction (>3300 ft)", () => {
    const low = alignment("D", "D1", "D2", "primary", 30, 12.47, 1);
    const kv69 = alignment("T69", "T1", "T2", "transmission", 45, 69, 2);
    const kv115 = alignment("T115", "T1", "T2", "transmission", 50, 115, 2);

    const req69 = crossingVerticalRequirement(kv69, low, 1000);
    const req115 = crossingVerticalRequirement(kv115, low, 1000);
    const req69HighAlt = crossingVerticalRequirement(kv69, low, 6300); // 3000 ft above 3300 ft => +9% on adder

    // 69*1.05/sqrt(3) + 12.47/sqrt(3) = 49.029 kV -> excess 27.029 -> adder 0.9010 ft -> 2.9010 ft
    expect(req69.required_ft).toBeCloseTo(2.901, 3);
    expect(req115.required_ft!).toBeGreaterThan(req69.required_ft!);
    expect(req69HighAlt.required_ft!).toBeCloseTo(2 + (req69.required_ft! - 2) * 1.09, 3);
    expect(req69HighAlt.rule).toContain("233C2b");
  });

  it("fails an available requirement and warns inside the 0.5 ft margin", () => {
    const failed = sheet([alignment("D", "D1", "D2", "primary", 39, 12.47), alignment("T", "T1", "T2", "transmission", 40, 12.47)]);
    const warning = sheet([alignment("D", "D1", "D2", "primary", 37.8, 12.47), alignment("T", "T1", "T2", "transmission", 40, 12.47)]);
    expect(computeCrossingClearances(failed, conductorSeries(failed))[0]!.status).toBe("fail");
    expect(computeCrossingClearances(warning, conductorSeries(warning))[0]!.status).toBe("warn");
  });

  it("tags missing voltage on energized lines, missing sag, or pole-top fallback as NOT VERIFIED", () => {
    const noVoltage = sheet([alignment("D", "D1", "D2", "primary", 30), alignment("T", "T1", "T2", "transmission", 40)]);
    const noSag = sheet([{ ...alignment("D", "D1", "D2", "primary", 30, 12.47), sag_ft: undefined }, alignment("T", "T1", "T2", "transmission", 40, 12.47)]);
    const fallback = sheet([alignment("D", "D1", "D2", "primary", 30, 12.47), { ...alignment("T", "T1", "T2", "transmission", 40, 12.47), fromHeight_ft: undefined }]);
    for (const data of [noVoltage, noSag, fallback]) {
      const res = computeCrossingClearances(data, conductorSeries(data))[0]!;
      expect(res.status).toBe("needs_review");
      expect(res.statusLabel).toBe("NOT VERIFIED");
    }
    expect(crossingVerticalRequirement(noVoltage.alignments[1]!, noVoltage.alignments[0]!).required_ft).toBeNull();
  });

  it("returns every wire pair but counts one physical crossing location", () => {
    const data = sheet([
      alignment("D1-wire", "D1", "D2", "primary", 30, 12.47), alignment("D2-wire", "D1", "D2", "primary", 28, 12.47),
      alignment("T1-wire", "T1", "T2", "transmission", 40, 12.47), alignment("T2-wire", "T1", "T2", "transmission", 42, 12.47),
    ]);
    const result = computeCrossingClearances(data, conductorSeries(data));
    expect(result).toHaveLength(4);
    expect(crossingLocationCount(result)).toBe(1);
  });

  it("handles asymmetric pole heights, elevations, and non-midpoint sag correctly", () => {
    // D1=(0,0,el=100) -> D2=(100,100,el=120), T1=(0,60,el=105) -> T2=(100,0,el=115)
    // Intersection: (x,z) on y=x and z = 60 - 0.6x => 1.6x = 60 => x=37.5, z=37.5 (ta=0.375, tb=0.375)
    const data: SheetData = {
      structures: [
        structure("D1", 0, 0, 0, 100, 45),
        structure("D2", 100, 100, 141.42, 120, 45),
        structure("T1", 0, 60, 200, 105, 70),
        structure("T2", 100, 0, 316.62, 115, 70),
      ],
      alignments: [
        { id: "D", fromId: "D1", toId: "D2", color: "#000", conductorType: "primary", voltage_kV: 12.47, fromHeight_ft: 30, toHeight_ft: 34, sag_ft: 2, label: "Dist 12.47" },
        { id: "T", fromId: "T1", toId: "T2", color: "#000", conductorType: "transmission", voltage_kV: 69, fromHeight_ft: 55, toHeight_ft: 60, sag_ft: 4, label: "Trans 69" },
      ],
      roads: [], hScale_ft: 100, vScale_ft: 20,
      planFrame: { minX: 0, minZ: 0, width: 100, height: 100, pad: 0.08 },
      title: { project: "Asymmetric", road: "", drawing: "", date: "", sheet: "" },
    };
    const c = computeCrossingClearances(data, conductorSeries(data))[0]!;
    const t = 0.375;
    const expectedD = (100 + 30) + ((120 + 34) - (100 + 30)) * t - 4 * 2 * t * (1 - t);
    const expectedT = (105 + 55) + ((115 + 60) - (105 + 55)) * t - 4 * 4 * t * (1 - t);
    expect(c.worldX_ft).toBeCloseTo(37.5, 6);
    expect(c.worldZ_ft).toBeCloseTo(37.5, 6);
    expect(c.upperElevation_ft).toBeCloseTo(expectedT, 5);
    expect(c.lowerElevation_ft).toBeCloseTo(expectedD, 5);
    expect(c.vertical_ft).toBeCloseTo(expectedT - expectedD, 5);
    expect(c.status).toBe("pass");
  });

  it("detects close non-intersecting 3D proximity spans and evaluates horizontal/vertical compliance", () => {
    // Two non-intersecting spans 4 ft apart horizontally and 1.2 ft apart vertically -> FAIL
    const closeFail: SheetData = {
      structures: [
        structure("P1", 0, 0, 0),
        structure("P2", 100, 0, 100),
        structure("P3", 40, 4, 200),
        structure("P4", 80, 30, 250),
      ],
      alignments: [
        alignment("D1", "P1", "P2", "primary", 30, 12.47, 0),
        alignment("D2", "P3", "P4", "primary", 31.2, 12.47, 0),
      ],
      roads: [], hScale_ft: 100, vScale_ft: 20,
      planFrame: { minX: 0, minZ: 0, width: 100, height: 100, pad: 0.08 },
      title: { project: "Proximity", road: "", drawing: "", date: "", sheet: "" },
    };
    const failRes = computeCrossingClearances(closeFail, conductorSeries(closeFail));
    expect(failRes).toHaveLength(1);
    expect(failRes[0]!.crossingType).toBe("proximity");
    expect(failRes[0]!.horizontal_ft).toBeCloseTo(4, 3);
    expect(failRes[0]!.vertical_ft).toBeCloseTo(1.2, 3);
    expect(failRes[0]!.distance3d_ft).toBeCloseTo(Math.hypot(4, 1.2), 3);
    expect(failRes[0]!.requiredHorizontal_ft).toBe(5);
    expect(failRes[0]!.status).toBe("fail");

    // Same horizontal gap (4 ft) but 6 ft vertical clearance -> PASS per NESC 233A2 envelope
    const closePass: SheetData = {
      ...closeFail,
      alignments: [
        alignment("D1", "P1", "P2", "primary", 30, 12.47, 0),
        alignment("D2", "P3", "P4", "primary", 36, 12.47, 0),
      ],
    };
    const passRes = computeCrossingClearances(closePass, conductorSeries(closePass));
    expect(passRes).toHaveLength(1);
    expect(passRes[0]!.crossingType).toBe("proximity");
    expect(passRes[0]!.status).toBe("pass");
  });

  it("detects mid-span vertical crossover on the same pole pair while ignoring normal stacked phases", () => {
    const crossover: SheetData = {
      structures: [structure("P1", 0, 0, 0), structure("P2", 100, 0, 100)],
      alignments: [
        { id: "A", fromId: "P1", toId: "P2", color: "#000", conductorType: "primary", voltage_kV: 12.47, fromHeight_ft: 34, toHeight_ft: 28, sag_ft: 1, label: "Wire A" },
        { id: "B", fromId: "P1", toId: "P2", color: "#000", conductorType: "primary", voltage_kV: 12.47, fromHeight_ft: 28, toHeight_ft: 34, sag_ft: 1, label: "Wire B" },
      ],
      roads: [], hScale_ft: 100, vScale_ft: 20,
      planFrame: { minX: 0, minZ: 0, width: 100, height: 100, pad: 0.08 },
      title: { project: "Crossover", road: "", drawing: "", date: "", sheet: "" },
    };
    const crossRes = computeCrossingClearances(crossover, conductorSeries(crossover));
    expect(crossRes).toHaveLength(1);
    expect(crossRes[0]!.crossingType).toBe("vertical_crossover");
    expect(crossRes[0]!.vertical_ft).toBeCloseTo(0, 6);
    expect(crossRes[0]!.status).toBe("fail");

    const stacked: SheetData = {
      ...crossover,
      alignments: [
        alignment("A", "P1", "P2", "primary", 34, 12.47, 1),
        alignment("B", "P1", "P2", "neutral", 28, undefined, 1),
      ],
    };
    expect(computeCrossingClearances(stacked, conductorSeries(stacked))).toEqual([]);
  });

  it("ignores distant parallel lines and shared-support connections", () => {
    const parallel = sheet([alignment("D", "D1", "D2", "primary", 30, 12.47), alignment("T", "T1", "T2", "transmission", 40, 12.47)]);
    parallel.structures[2] = structure("T1", 0, 20, 200);
    parallel.structures[3] = structure("T2", 100, 120, 300);
    expect(computeCrossingClearances(parallel, conductorSeries(parallel))).toEqual([]);
    const shared = sheet([alignment("D", "D1", "D2", "primary", 30, 12.47), alignment("T", "D2", "T2", "transmission", 40, 12.47)]);
    expect(computeCrossingClearances(shared, conductorSeries(shared))).toEqual([]);
  });

  it("retains plan intersections with unavailable profile data without fabricating dimensions", () => {
    const data = sheet([alignment("D", "D1", "D2", "primary", 30), alignment("T", "T1", "T2", "transmission", 40)]);
    data.profileIssue = "Ground elevation missing.";
    const result = computeCrossingClearances(data, conductorSeries(data));
    expect(result).toHaveLength(1);
    expect(result[0]!.vertical_ft).toBeNull();
    expect(result[0]!.status).toBe("needs_review");
    expect(result[0]!.statusLabel).toBe("NOT VERIFIED");
    expect(result[0]!.reason).toContain("Ground elevation missing");
  });

  it("uses actual sag and each line's independent crossing station", () => {
    const data = sheet([alignment("D", "D1", "D2", "primary", 30, 12.47, 1), alignment("T", "T1", "T2", "transmission", 40, 12.47, 4)]);
    const c = computeCrossingClearances(data, conductorSeries(data))[0]!;
    expect(c.vertical_ft).toBeCloseTo(7, 8);
    expect(c.upperElevation_ft).toBeCloseTo(136, 8);
    expect(c.lowerElevation_ft).toBeCloseTo(129, 8);
  });

  it("resolves crossarm slot refs and computes 3D clearances for multi-route designs without station_ft", () => {
    const poles = [
      {
        id: "D1", label: "Pole D1", layoutX_ft: 0, layoutZ_ft: 0, height_ft: 45, groundEmbed_ft: 6.5, groundElevation_ft: 500,
        attachments: [{ id: "armD1", heightFromTop: 2, props: { voltage_kV: 12.47 } }],
      },
      {
        id: "D2", label: "Pole D2", layoutX_ft: 100, layoutZ_ft: 100, height_ft: 45, groundEmbed_ft: 6.5, groundElevation_ft: 500,
        attachments: [{ id: "armD2", heightFromTop: 2, props: { voltage_kV: 12.47 } }],
      },
      {
        id: "T1", label: "Pole T1", layoutX_ft: 0, layoutZ_ft: 100, height_ft: 75, groundEmbed_ft: 9.5, groundElevation_ft: 500,
        attachments: [{ id: "insT1", heightFromTop: 4, props: { voltage_kV: 69 } }],
      },
      {
        id: "T2", label: "Pole T2", layoutX_ft: 100, layoutZ_ft: 0, height_ft: 75, groundEmbed_ft: 9.5, groundElevation_ft: 500,
        attachments: [{ id: "insT2", heightFromTop: 4, props: { voltage_kV: 69 } }],
      },
    ];
    const design = {
      poles,
      spans: [
        { id: "D", fromPoleId: "D1", toPoleId: "D2", fromRef: "arm:armD1:0", toRef: "arm:armD2:0", conductorType: "primary", size: "#2 ACSR", sag_ft: 2 },
        { id: "T", fromPoleId: "T1", toPoleId: "T2", fromRef: "ins:insT1", toRef: "ins:insT2", conductorType: "transmission", size: "477 ACSR", sag_ft: 4 },
      ],
    };
    const before = JSON.stringify(design);
    const data = sheetFromDesign(design);
    expect(data).not.toBeNull();
    expect(data!.planFrame?.width).toBeGreaterThan(0);
    // Two disconnected crossing routes flag linear chainage issue, but 3D crossing clearance still computes!
    expect(data!.profileIssue).toContain("connected");
    const crossings = computeCrossingClearances(data!, conductorSeries(data!));
    expect(crossings).toHaveLength(1);
    const c = crossings[0]!;
    expect(c.upperFromLabel).toBe("Pole T1");
    expect(c.lowerFromLabel).toBe("Pole D1");
    // T elevation: 500 + (75 - 9.5 - 4) - 4 = 557.5 ft; D elevation: 500 + (45 - 6.5 - 2) - 2 = 534.5 ft -> V = 23.0 ft
    expect(c.upperElevation_ft).toBeCloseTo(557.5, 5);
    expect(c.lowerElevation_ft).toBeCloseTo(534.5, 5);
    expect(c.vertical_ft).toBeCloseTo(23.0, 5);
    expect(c.upperVoltage_kV).toBe(69);
    expect(c.lowerVoltage_kV).toBe(12.47);
    expect(c.status).toBe("pass");
    expect(JSON.stringify(design)).toBe(before);
  });

  it("renders pole IDs, cable details, elevations, clearances, status, and schedule on the Profile Sheet", () => {
    const data = sheet([
      alignment("Dist-12kV", "D1", "D2", "primary", 30, 12.47, 1.5),
      alignment("Trans-69kV", "T1", "T2", "transmission", 45, 69, 3),
    ]);
    const crossings = computeCrossingClearances(data, conductorSeries(data));
    const dimText = (v: number) => `${v.toFixed(2)}'`;
    const stationText = (v: number) => `${v.toFixed(0)}`;

    const profileSvg = renderToStaticMarkup(
      createElement("svg", null,
        createElement(CrossingLayer, {
          view: "profile", crossings, dimText, stationText,
          xOfSt: (v: number) => v, yOfEl: (v: number) => 400 - v,
          plotBounds: { x: 0, y: 0, w: 1200, h: 400 },
        }),
        createElement(CrossingSchedule, {
          crossings, x: 400, y: 10, maxWidth: 760, dimText, stationText,
        }),
      ),
    );
    expect(profileSvg).toContain("T1→T2");
    expect(profileSvg).toContain("D1→D2");
    expect(profileSvg).toContain("69 kV");
    expect(profileSvg).toContain("12.47 kV");
    expect(profileSvg).toContain("142.00");
    expect(profileSvg).toContain("128.50");
    expect(profileSvg).toContain("13.50");
    expect(profileSvg).toContain("PASS");
    expect(profileSvg).toContain("CABLE-TO-CABLE CROSSING CLEARANCE SCHEDULE");

    const fallbackSvg = renderToStaticMarkup(
      createElement("svg", null,
        createElement(CrossingProfileFallback, {
          crossings,
          profileIssue: "Profile requires one connected, unbranched pole route.",
          bounds: { x: 0, y: 0, w: 1200, h: 400 },
          dimText,
          stationText,
        }),
      ),
    );
    expect(fallbackSvg).toContain("PROFILE VIEW — CROSSING CLEARANCE SECTION");
    expect(fallbackSvg).toContain("T1→T2");
    expect(fallbackSvg).toContain("D1→D2");
    expect(fallbackSvg).toContain("13.50");
  });
});
