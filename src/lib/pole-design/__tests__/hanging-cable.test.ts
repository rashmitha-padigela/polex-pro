import { describe, it, expect } from "vitest";
import { designPole } from "../structural";
import { analyzeStructure } from "../analysis-report";
import { buildStructureAnalysisPdf } from "@/lib/pdf/structure-analysis-pdf";
import { hangingCablePoints, hangingIssues, hangingSag, hangingTension, type HangingCable } from "../hanging-cable";
import type { PoleState } from "@/components/pole-designer/types";

const pole = (hangingCables?: HangingCable[]): PoleState => ({ id: "b", label: "Pole B", type: "wood", height_ft: 40, poleClass: "4", groundEmbed_ft: 6, attachments: [], layoutX_ft: 0, topCircumference_in: 23, circumference6ftFromButt_in: 37, attributes: { mor_ksi: 8 }, hangingCables } as unknown as PoleState);
const cable: HangingCable = { id: "h", label: "Service", mode: "span", size: "1/0 ACSR", distance_ft: 100, heightFromTop_ft: 2, direction_deg: 0, sag_ft: 2 };
const opts = { district: "medium" as const, grade: "C" as const };

describe("single pole and hanging cable", () => {
  it("analyses a lone pole with no spans", () => {
    const d = designPole(pole(), [], opts);
    expect(d.missing).toEqual([]);
    expect(d.cases.find(c => !c.insulatorsOnly)?.utilization_pct).toBeGreaterThan(0);
  });
  it("parabolic tension from sag: H = wL²/8s", () => {
    expect(hangingTension(cable, 0.1452)).toBeCloseTo(0.1452 * 10000 / 16, 3);
  });
  it("hanging cable adds load to the pole", () => {
    const u0 = designPole(pole(), [], opts).cases[0].factoredMoment_lbft;
    const u1 = designPole(pole([cable]), [], opts).cases[0].factoredMoment_lbft;
    expect(u1).toBeGreaterThan(u0);
    expect(analyzeStructure(pole([cable]), [], opts).cables.length).toBeGreaterThan(0);
  });
  it("draws the entered parabolic sag with level remote-support endpoints", () => {
    const points = hangingCablePoints(cable, 34)!;
    expect(points[0]).toMatchObject({ x: 0, y: 32, z: 0 });
    expect(points[points.length - 1]).toMatchObject({ x: 100, y: 32, z: 0 });
    expect(points[15].y).toBeCloseTo(30);
  });
  it("derives sag from entered tension and draws a free drop without a phantom pole", () => {
    const fromTension = { ...cable, sag_ft: undefined, tension_lb: 90.75 };
    expect(hangingSag(fromTension, 0.1452)).toBeCloseTo(2);
    const drop = hangingCablePoints({ ...cable, mode: "drop", distance_ft: 12 }, 34)!;
    expect(drop[drop.length - 1]).toMatchObject({ x: 0, y: 20, z: 0 });
  });
  it("prints sag and tension with the elevation drawing", () => {
    const doc = buildStructureAnalysisPdf(pole([cable]), [], opts);
    const pages = (doc as unknown as { internal: { pages: unknown[] } }).internal.pages;
    expect(JSON.stringify(pages)).toContain("sag 2.00 ft");
    expect(JSON.stringify(pages)).toContain("tension 91 lb");
  });
  it("missing distance fails validation", () => {
    const bad = { ...cable, distance_ft: NaN };
    expect(hangingIssues(bad, 34).length).toBeGreaterThan(0);
    expect(analyzeStructure(pole([bad]), [], opts).overall).toBe("fail");
  });
});

import { resolveHangingMount as rhm } from "../hanging-cable";
describe("hardware-mounted hanging conductor", () => {
  const base = { id: "h", label: "H", mode: "span" as const, size: "x", distance_ft: 50, heightFromTop_ft: 2, direction_deg: 0, sag_ft: 1 };
  it("takes height from the crossarm plus extra drop", () => {
    expect(rhm({ ...base, mountRef: "arm:a1:0", belowMount_ft: 1.5 }, [{ id: "a1", kind: "crossarm", heightFromTop: 3 }]).heightFromTop_ft).toBe(4.5);
  });
  it("takes height from an insulator", () => {
    expect(rhm({ ...base, mountRef: "ins:i1" }, [{ id: "i1", kind: "insulator", heightFromTop: 6 }]).heightFromTop_ft).toBe(6);
  });
  it("flags a missing mount instead of guessing", () => {
    expect(Number.isNaN(rhm({ ...base, mountRef: "arm:gone:0" }, []).heightFromTop_ft)).toBe(true);
  });
});
