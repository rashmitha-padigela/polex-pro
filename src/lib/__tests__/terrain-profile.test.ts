import { describe, expect, it } from "vitest";
import { groundSegments, groundSeries, elevationAt, conductorSeries, computeExtents, type SheetData } from "../plan-profile/model";
import { withTerrainProfiles } from "../plan-profile/terrain-profile";
import { computeAutoClearances } from "../plan-profile/clearances";
import { getPointCloudState } from "../pointcloud/store";
import type { SpanClearance } from "../pointcloud/clearance";

const data: SheetData = {
  structures: [{ id: "A", station: 100, elevation: 0, ht: 30, px: 0, py: 0, profileRouteId: "one" }, { id: "B", station: 200, elevation: 0, ht: 30, px: 1, py: 0, profileRouteId: "one" }],
  alignments: [{ id: "s", fromId: "A", toId: "B", color: "var(--primary)", fromHeight_ft: 30, toHeight_ft: 30, sag_ft: 0, conductorType: "neutral" }],
  roads: [], hScale_ft: 50, vScale_ft: 10, title: { project: "test", road: "", drawing: "", date: "", sheet: "" },
};
const result: SpanClearance = { spanId: "s", fromLabel: "A", toLabel: "B", conductor: "neutral", span_ft: 100, groundA_m: 0, groundB_m: 0, minClearance_ft: 5, maxClearance_ft: 30,
  minAt: { X: 30, Y: 0, station_ft: 30, cable_m: 9.144, ground_m: 7.62 }, required_ft: 15, status: "fail", gapSamples: 0, samples: 3, uncertainty_ft: null, cloudCablePoints: 0, cloudMinClearance_ft: null, cloudMinAt: null, issues: [],
  profile: [{ X: 0, Y: 0, cable: 30, ground: 0 }, { X: 30, Y: 0, cable: 30, ground: 25 }, { X: 100, Y: 0, cable: 30, ground: 0 }] };
const settings = { ...getPointCloudState().settings, units: "ft" as const };

describe("shared terrain profile", () => {
  it("uses the exact sampled hill and clearance without changing design geometry", () => {
    const before = JSON.stringify(data);
    const sheet = withTerrainProfiles(data, [result], settings);
    const ground = groundSeries(sheet), conductors = conductorSeries(sheet);
    expect(elevationAt(ground, 130)).toBe(25);
    const clearance = computeAutoClearances(sheet, conductors, ground).find(c => c.kind === "ground");
    expect(clearance?.measured_ft).toBe(5);
    expect(clearance?.required_ft).toBe(15);
    expect(clearance?.st).toBe(130);
    expect(clearance?.status).toBe("fail");
    expect(JSON.stringify(data)).toBe(before);
  });
  it("never draws or interpolates ground across missing terrain", () => {
    const sheet = withTerrainProfiles(data, [{ ...result, profile: [{ X: 0, Y: 0, cable: 30, ground: 0 }, { X: 20, Y: 0, cable: 30, ground: 0 }, { X: 50, Y: 0, cable: 30, ground: null }, { X: 80, Y: 0, cable: 30, ground: 0 }, { X: 100, Y: 0, cable: 30, ground: 0 }] }], settings);
    expect(groundSegments(sheet).length).toBe(2);
    expect(elevationAt(groundSeries(sheet), 150)).toBeNull();
  });
  it("keeps other alignments unstated and never creates ground while calculations are pending", () => {
    const sheet = withTerrainProfiles({ ...data, structures: data.structures.map(s => ({ ...s, station: NaN })) }, [result], settings);
    expect(groundSeries(sheet)).toEqual([]);
    expect(groundSeries(withTerrainProfiles(data, [], settings))).toEqual([]);
  });
  it("keeps terrain hills inside profile elevation axes even above pole tops", () => {
    const sheet = withTerrainProfiles(data, [{ ...result, profile: result.profile.map(p => ({ ...p, ground: p.X === 30 ? 100 : 0 })) }], settings);
    expect(computeExtents(sheet).elMax).toBeGreaterThan(100);
  });
});