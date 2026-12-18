import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  clearanceStatus, computeAutoClearances, governingGroundClearances, layoutProfileClearanceBadges, lineClassOf,
} from "../plan-profile/clearances";
import type { SheetData } from "../plan-profile/model";
import { conductorSeries, groundSeries, LAYER_LIST } from "../plan-profile/model";
import { applySheetPreset, DEFAULT_CONFIG, detectSheetPreset, SHEET_PRESETS } from "../plan-profile/config";
import { Sheet } from "@/components/plan-profile/Sheet";

const sheet = (fromH: number, sag: number, type?: string, kv?: number): SheetData => ({
  structures: [
    { id: "A", station: 0, ht: 40, elevation: 100, px: 0.1, py: 0.5 },
    { id: "B", station: 300, ht: 40, elevation: 100, px: 0.9, py: 0.5 },
  ],
  alignments: [{ id: "s1", fromId: "A", toId: "B", color: "#000", fromHeight_ft: fromH, toHeight_ft: fromH, sag_ft: sag, conductorType: type, voltage_kV: kv, label: "s1" }],
  roads: [], hScale_ft: 100, vScale_ft: 10, title: { project: "", road: "", drawing: "", date: "", sheet: "" },
});
const run = (d: SheetData) => { const c = conductorSeries(d); return computeAutoClearances(d, c, groundSeries(d)); };

describe("plan & profile clearances", () => {
  it("fails below, warns within 0.5 ft, passes above the requirement", () => {
    expect(clearanceStatus(17, 18)).toBe("fail");
    expect(clearanceStatus(18.2, 18)).toBe("warn");
    expect(clearanceStatus(19, 18)).toBe("pass");
    expect(clearanceStatus(30, null)).toBe("needs_review");
  });
  it("measures ground clearance at lowest sag", () => {
    const g = run(sheet(30, 5, "primary", 12.47)).find((c) => c.kind === "ground")!;
    expect(g.measured_ft).toBeCloseTo(25, 5);
    expect(g.required_ft).not.toBeNull();
  });
  it("never invents a requirement when voltage/type is missing", () => {
    const g = run(sheet(30, 5)).find((c) => c.kind === "ground")!;
    expect(g.required_ft).toBeNull();
    expect(g.status).toBe("needs_review");
  });
  it("classifies 69 kV and above as transmission", () => {
    expect(lineClassOf("primary", 69)).toBe("transmission");
    expect(lineClassOf("primary", 12.47)).toBe("distribution");
  });

  it("defaults Plan & Profile template to satellite basemap, dual elevation axes, and grid", () => {
    expect(DEFAULT_CONFIG.plan.mapOn).toBe(true);
    expect(DEFAULT_CONFIG.plan.mapType).toBe("satellite");
    expect(DEFAULT_CONFIG.profile.labelSide).toBe("both");
    expect(DEFAULT_CONFIG.draw.grid).toBe(true);
  });

  it("applies ANSI B (11x17) and ARCH D (24x36) sheet presets with proportional plan height", () => {
    const ansiB = applySheetPreset(DEFAULT_CONFIG, "ansi-b");
    expect(ansiB.page.w).toBe(1224);
    expect(ansiB.page.h).toBe(792);
    expect(ansiB.plan.h).toBe(SHEET_PRESETS["ansi-b"].planH);
    expect(detectSheetPreset(ansiB.page)).toBe("ansi-b");

    const archD = applySheetPreset(DEFAULT_CONFIG, "arch-d");
    expect(archD.page.w).toBe(2592);
    expect(archD.page.h).toBe(1728);
    expect(archD.plan.h).toBe(SHEET_PRESETS["arch-d"].planH);
    expect(detectSheetPreset(archD.page)).toBe("arch-d");
  });

  it("picks one governing lowest ground clearance per multi-phase span pair", () => {
    const multi: SheetData = {
      structures: [
        { id: "T1", description: "TRANS 1", station: 507, ht: 96, totalLength: 108, embed: 12, elevation: 633, px: 0.35, py: 0.8 },
        { id: "T2", description: "TRANS 2", station: 1214, ht: 76, totalLength: 85.5, embed: 9.5, elevation: 625, px: 0.65, py: 0.1 },
      ],
      alignments: [
        { id: "ph-a", fromId: "T1", toId: "T2", color: "#ea580c", fromHeight_ft: 86, toHeight_ft: 72, sag_ft: 8, conductorType: "transmission", voltage_kV: 138, label: "primary 795 ACSR" },
        { id: "ph-b", fromId: "T1", toId: "T2", color: "#ea580c", fromHeight_ft: 74, toHeight_ft: 64, sag_ft: 8, conductorType: "transmission", voltage_kV: 138, label: "primary 795 ACSR" },
        { id: "ph-c", fromId: "T1", toId: "T2", color: "#ea580c", fromHeight_ft: 62, toHeight_ft: 58, sag_ft: 8, conductorType: "transmission", voltage_kV: 138, label: "primary 795 ACSR" },
      ],
      roads: [], hScale_ft: 100, vScale_ft: 20,
      title: { project: "Crossing", road: "", drawing: "PLAN AND PROFILE", date: "2026-12-04", sheet: "1 OF 1" },
    };
    const all = run(multi);
    const gov = governingGroundClearances(all, multi.alignments);
    expect(gov).toHaveLength(1);
    expect(gov[0]!.id).toBe("auto-gnd-ph-c");
    const highlighted = governingGroundClearances(all, multi.alignments, "auto-gnd-ph-a");
    expect(highlighted[0]!.id).toBe("auto-gnd-ph-a");
  });

  it("de-overlaps stacked vertical clearance badges at the same station", () => {
    const pos = layoutProfileClearanceBadges(
      [
        { id: "a", x: 900, y: 200, h: 13 },
        { id: "b", x: 900, y: 202, h: 13 },
      ],
      { minY: 100, maxY: 500 },
    );
    expect(Math.abs(pos["a"]! - pos["b"]!)).toBeGreaterThanOrEqual(16);
  });

  it("renders governing @ STA ground arrows, PASS/FAIL badges, and non-overlapping ANSI B / ARCH D sheets", () => {
    const data: SheetData = {
      structures: [
        { id: "d1", description: "d1", station: 0, ht: 38.5, totalLength: 45, embed: 6.5, elevation: 628, px: 0.5, py: 0.6 },
        { id: "d2", description: "DISTR 2", station: 207, ht: 38.5, totalLength: 45, embed: 6.5, elevation: 629, px: 0.4, py: 0.2 },
      ],
      alignments: [
        { id: "w1", fromId: "d1", toId: "d2", color: "#16a34a", fromHeight_ft: 36, toHeight_ft: 36, sag_ft: 2, conductorType: "primary", voltage_kV: 12.47, label: "primary 336 ACSR" },
        { id: "w2", fromId: "d1", toId: "d2", color: "#16a34a", fromHeight_ft: 35.5, toHeight_ft: 35.5, sag_ft: 2, conductorType: "primary", voltage_kV: 12.47, label: "primary 336 ACSR" },
      ],
      roads: [], hScale_ft: 100, vScale_ft: 20,
      title: { project: "MCCARTY", road: "", drawing: "PLAN AND PROFILE", date: "2026-12-04", sheet: "1 OF 1" },
    };
    const auto = run(data);
    const layers = Object.fromEntries(LAYER_LIST.map((l) => [l.id, true])) as Record<(typeof LAYER_LIST)[number]["id"], boolean>;
    const ansiHtml = renderToStaticMarkup(createElement(Sheet, {
      data, config: applySheetPreset(DEFAULT_CONFIG, "ansi-b"), layers, selectedId: null, onSelect: () => {}, autoClearances: auto,
    }));
    expect(ansiHtml).toContain("ANSI B 11×17");
    expect(ansiHtml).toContain("@ STA ");
    expect(ansiHtml).toContain("data-clearance-kind=\"ground\"");
    expect(ansiHtml).toContain("data-clearance-kind=\"conductor_vertical\"");
    expect(ansiHtml).toContain("viewBox=\"0 0 1224 792\"");

    const archHtml = renderToStaticMarkup(createElement(Sheet, {
      data, config: applySheetPreset(DEFAULT_CONFIG, "arch-d"), layers, selectedId: null, onSelect: () => {}, autoClearances: auto,
    }));
    expect(archHtml).toContain("ARCH D 24×36");
    expect(archHtml).toContain("viewBox=\"0 0 2592 1728\"");
  });
});
