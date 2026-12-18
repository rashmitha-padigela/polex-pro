import { describe, expect, it } from "vitest";
import { sheetFromDesign, type SavedDesign } from "../plan-profile/from-design";
import { conductorSeries, elevationAt, groundSegments, groundSeries } from "../plan-profile/model";
import { computeAutoClearances } from "../plan-profile/clearances";

const design: SavedDesign = {
  poles: [
    { id: "P1", layoutX_ft: 0, layoutZ_ft: 50, groundElevation_ft: 100 },
    { id: "P2", layoutX_ft: 100, layoutZ_ft: 50, groundElevation_ft: 100 },
    { id: "P3", layoutX_ft: 50, layoutZ_ft: 0, groundElevation_ft: 200 },
    { id: "P4", layoutX_ft: 50, layoutZ_ft: 200, groundElevation_ft: 200 },
  ].map(p => ({ ...p, label: p.id, height_ft: 40, groundEmbed_ft: 6,
    attachments: [{ id: `ins-${p.id}`, heightFromTop: 4 }] })),
  spans: [
    { id: "s1", fromPoleId: "P1", toPoleId: "P2", fromRef: "ins-P1", toRef: "ins-P2", sag_ft: 2, conductorType: "primary" },
    { id: "s2", fromPoleId: "P3", toPoleId: "P4", fromRef: "ins-P3", toRef: "ins-P4", sag_ft: 4, conductorType: "primary" },
  ],
};
const primarySpan = () => {
  const span = design.spans?.[0];
  if (!span) throw new Error("Missing source span");
  return span;
};
const combined = (input = design) => {
  const data = sheetFromDesign(input, "Crossing", 4, "all-alignments");
  if (!data) throw new Error("Missing combined sheet");
  return data;
};
describe("combined profiles without invented stationing", () => {
  it("shows both circuits with their independent 0–100 and 0–200 stations and unchanged source", () => {
    const before = JSON.stringify(design);
    const data = combined();
    expect(data.profileIssue).toBeUndefined();
    expect(data.profileStationing).toBe("independent");
    expect(data.structures.map(p => [p.id, p.station])).toEqual([["P1", 0], ["P2", 100], ["P3", 0], ["P4", 200]]);
    expect(conductorSeries(data).map(c => c.id)).toEqual(["s1", "s2"]);
    expect(JSON.stringify(design)).toBe(before);
  });
  it("uses the reference's recorded stations exactly, never appending invented offsets", () => {
    const recorded = { ...design, poles: (design.poles ?? []).map((p, i) => ({ ...p, attributes: { station_ft: [0, 206.74, 506.7405, 1214.2][i] } })) };
    expect(combined(recorded).profileStationing).toBe("recorded");
    expect(combined(recorded).structures.map(p => p.station)).toEqual([0, 206.74, 506.7405, 1214.2]);
    expect(elevationAt(groundSeries(combined(recorded)), 300)).toBeNull();
  });
  it("keeps separate ground and clearance calculations even at equal station numbers", () => {
    const data = combined();
    expect(groundSegments(data).map(g => g.map(p => p.el))).toEqual([[100, 100], [200, 200]]);
    const all = computeAutoClearances(data, conductorSeries(data), groundSeries(data));
    expect(all.filter(c => c.kind === "ground").map(c => c.measured_ft)).toEqual([28, 26]);
    expect(all.filter(c => c.kind === "conductor_vertical")).toEqual([]);
  });
  it("continues to reject a branched alignment rather than assigning arbitrary chainage", () => {
    const branched: SavedDesign = { ...design, spans: [...(design.spans ?? []),
      { id: "branch1", fromPoleId: "P1", toPoleId: "P3" }, { id: "branch2", fromPoleId: "P1", toPoleId: "P4" }] };
    expect(combined(branched).profileIssue).toBeTruthy();
    expect(conductorSeries(combined(branched))).toEqual([]);
  });
  it("does not judge identical connection records as separate wire spacing failures", () => {
    const data = combined({ ...design, spans: [primarySpan(), { ...primarySpan(), id: "duplicate" }] });
    expect(computeAutoClearances(data, conductorSeries(data), groundSeries(data)).filter(c => c.kind === "conductor_vertical")).toEqual([]);
  });
  it("retains real failures for distinct attachments and flags unresolved pole-top fallbacks", () => {
    const input: SavedDesign = { ...design, poles: (design.poles ?? []).map(p => ({ ...p, attachments: [...(p.attachments ?? []), { id: `other-${p.id}`, heightFromTop: 4.5 }] })),
      spans: [primarySpan(), { ...primarySpan(), id: "other", fromRef: "other-P1", toRef: "other-P2" }] };
    const data = combined(input);
    const spacing = computeAutoClearances(data, conductorSeries(data), groundSeries(data)).find(c => c.kind === "conductor_vertical");
    expect(spacing?.measured_ft).toBeCloseTo(0.5, 8);
    expect(spacing?.status).toBe("fail");
    const unresolved = combined({ ...input, spans: (input.spans ?? []).map(s => ({ ...s, fromRef: `missing-${s.id}`, toRef: `missing-${s.id}` })) });
    expect(computeAutoClearances(unresolved, conductorSeries(unresolved), groundSeries(unresolved)).find(c => c.kind === "conductor_vertical")?.status).toBe("needs_review");
  });
});