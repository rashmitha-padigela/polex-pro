import { describe, expect, it } from "vitest";
import { profileRoutes, profileCrossingStations } from "../plan-profile/routes";
import { sheetFromDesign, type SavedDesign } from "../plan-profile/from-design";
import { conductorSeries, groundSeries } from "../plan-profile/model";
import { computeCrossingClearances } from "../plan-profile/crossings";

export const crossingDesign: SavedDesign = {
  poles: [
    { id: "P1", layoutX_ft: 0, layoutZ_ft: 50 },
    { id: "P2", layoutX_ft: 100, layoutZ_ft: 50 },
    { id: "P3", layoutX_ft: 50, layoutZ_ft: 0 },
    { id: "P4", layoutX_ft: 50, layoutZ_ft: 200 },
  ].map(p => ({ ...p, label: p.id, height_ft: 40, groundEmbed_ft: 6, groundElevation_ft: 100,
    attachments: [{ id: `ins-${p.id}`, heightFromTop: 4, props: { voltage_kV: 12.47 } }] })),
  spans: [
    { id: "s1", fromPoleId: "P1", toPoleId: "P2", fromRef: "ins-P1", toRef: "ins-P2", sag_ft: 2, conductorType: "primary" },
    { id: "s2", fromPoleId: "P3", toPoleId: "P4", fromRef: "ins-P3", toRef: "ins-P4", sag_ft: 4, conductorType: "primary" },
  ],
};

describe("independent Plan & Profile alignments", () => {
  it("compares alignments repeatedly without sharing stations or modifying saved geometry", () => {
    const before = JSON.stringify(crossingDesign);
    for (const id of ["P1", "P3", "P1", "P3", "P1"]) {
      const data = sheetFromDesign(crossingDesign, "Crossing", 4, id);
      if (!data) throw new Error("Missing sheet");
      const active = data.structures.filter(p => Number.isFinite(p.station));
      expect(active.map(p => [p.id, p.station])).toEqual(id === "P1" ? [["P1", 0], ["P2", 100]] : [["P3", 0], ["P4", 200]]);
      expect(data.structures.filter(p => !active.includes(p)).every(p => !Number.isFinite(p.station))).toBe(true);
      expect(groundSeries(data).map(p => p.st)).toEqual(id === "P1" ? [0, 100] : [0, 200]);
    }
    expect(JSON.stringify(crossingDesign)).toBe(before);
  });
  it("keeps crossing lines as two routes, not an invented four-pole connection", () => {
    const before = JSON.stringify(crossingDesign);
    const routes = profileRoutes(crossingDesign.poles ?? [], crossingDesign.spans ?? []);
    expect(routes.map(r => r.poleIds)).toEqual([["P1", "P2"], ["P3", "P4"]]);
    expect(routes.every(r => r.issue === null)).toBe(true);
    expect(JSON.stringify(crossingDesign)).toBe(before);
  });
  it("renders P1–P2 with 0–100 ft stationing while retaining all four plan poles and both links", () => {
    const data = sheetFromDesign(crossingDesign, "Crossing", 4, "P1");
    if (!data) throw new Error("Missing sheet");
    expect(data.profileIssue).toBeUndefined();
    expect(data.structures.filter(s => Number.isFinite(s.station)).map(s => [s.id, s.station])).toEqual([["P1", 0], ["P2", 100]]);
    expect(data.structures).toHaveLength(4);
    expect(data.alignments.map(a => a.id)).toEqual(["s1", "s2"]);
    expect(groundSeries(data)).toEqual([{ st: 0, el: 100 }, { st: 100, el: 100 }]);
    const series = conductorSeries(data);
    expect(series.map(s => s.id)).toEqual(["s1"]);
    expect(series[0]?.points[20]?.el).toBe(128);
    const crossing = computeCrossingClearances(data, series)[0];
    expect(crossing?.upperStation_ft).toBe(50);
    expect(crossing?.lowerStation_ft).toBeNull();
    expect(crossing?.vertical_ft).toBeCloseTo(1, 5);
  });
  it("switches to P3–P4 using its own 0–200 ft route without joining ground across circuits", () => {
    const data = sheetFromDesign(crossingDesign, "Crossing", 4, "P3");
    if (!data) throw new Error("Missing sheet");
    expect(data.structures.filter(s => Number.isFinite(s.station)).map(s => [s.id, s.station])).toEqual([["P3", 0], ["P4", 200]]);
    const series = conductorSeries(data);
    expect(series.map(s => s.id)).toEqual(["s2"]);
    expect(series[0]?.points[20]?.el).toBe(126);
    expect(groundSeries(data)).toHaveLength(2);
    expect(computeCrossingClearances(data, series)).toHaveLength(1);
  });
  it("isolates missing elevation validation to the selected alignment", () => {
    const design = { ...crossingDesign, poles: (crossingDesign.poles ?? []).map(p => p.id === "P4" ? { ...p, groundElevation_ft: NaN } : p) };
    expect(sheetFromDesign(design, "", 4, "P1")?.profileIssue).toBeUndefined();
    const invalid = sheetFromDesign(design, "", 4, "P3");
    expect(invalid?.profileIssue).toContain("Ground elevation missing: P4");
    if (!invalid) throw new Error("Missing sheet");
    expect(conductorSeries(invalid)).toEqual([]);
  });
  it("still refuses ambiguous branches and loops within a component", () => {
    const poles = [{ id: "A" }, { id: "B" }, { id: "C" }, { id: "D" }];
    const branch = [{ fromPoleId: "A", toPoleId: "B" }, { fromPoleId: "A", toPoleId: "C" }, { fromPoleId: "A", toPoleId: "D" }];
    expect(profileRoutes(poles, branch)[0]?.issue).toBeTruthy();
    expect(profileRoutes(poles.slice(0, 3), [...branch.slice(0, 2), { fromPoleId: "B", toPoleId: "C" }])[0]?.issue).toBeTruthy();
  });
  it("projects the other cable section at the active station without changing its missing chainage", () => {
    const crossing = { upperStation_ft: null, lowerStation_ft: 50 };
    expect(profileCrossingStations(crossing)).toEqual({ upper: 50, lower: 50, projected: true });
    expect(crossing.upperStation_ft).toBeNull();
    expect(profileCrossingStations({ upperStation_ft: null, lowerStation_ft: null })).toBeNull();
    expect(profileCrossingStations({ upperStation_ft: 50, lowerStation_ft: 200 })).toEqual({ upper: 50, lower: 200, projected: false });
  });
  it("preserves authoritative recorded stations and does not treat null station values as zero", () => {
    const recorded = { ...crossingDesign, poles: (crossingDesign.poles ?? []).map((p, i) => ({ ...p, attributes: { station_ft: 500 + i * 100 } })) };
    expect(sheetFromDesign(recorded)?.structures.map(p => p.station)).toEqual([500, 600, 700, 800]);
    const empty = { ...crossingDesign, poles: (crossingDesign.poles ?? []).map(p => ({ ...p, attributes: { station_ft: null } })) };
    expect(sheetFromDesign(empty)?.profileIssue).toBeTruthy();
    expect(sheetFromDesign(empty, "", 4, "P1")?.structures.filter(p => Number.isFinite(p.station)).map(p => p.station)).toEqual([0, 100]);
  });
});