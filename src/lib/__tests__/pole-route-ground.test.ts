import { describe, expect, it } from "vitest";
import { poleRoute } from "../pole-route";
import { designGroundGeometry } from "../design-ground";
import { sheetFromDesign } from "../plan-profile/from-design";
import { computeExtents, conductorSeries, groundSeries, latLngToWorld, worldToLatLng } from "../plan-profile/model";
import { sceneBaseY } from "../pointcloud/snap";
import type { PoleState } from "@/components/pole-designer/types";

const poles = Array.from({ length: 10 }, (_, i) => ({
  id: `p${i}`, label: `P${i+1}`, layoutX_ft: i * 300,
  layoutZ_ft: i % 2 ? 0.2 : 0, groundElevation_ft: 724+i,
  height_ft: 40, groundEmbed_ft: 6,
}));
const spans = poles.slice(1).map((p,i) => ({ id: `s${i}`, fromPoleId: poles[i].id, toPoleId: p.id, sag_ft: 2 }));

describe("ten-pole ground and alignment regressions", () => {
  it("covers all ten bases, including the eight outside the old 800-ft slab", () => {
    const ground = designGroundGeometry(poles, spans, p => poles.find(q => q.id === p.id)?.groundElevation_ft ?? 0);
    expect(ground.width).toBe(2760);
    expect(ground.vertices.length).toBe((10+9)*18);
    poles.forEach((p,i) => {
      const patch = ground.vertices.slice(i*18,(i+1)*18);
      expect(Math.min(...patch.filter((_,j) => j%3 === 0))).toBeLessThan(p.layoutX_ft);
      expect(Math.max(...patch.filter((_,j) => j%3 === 0))).toBeGreaterThan(p.layoutX_ft);
      expect(patch.filter((_,j) => j%3 === 1)).toEqual(Array(6).fill(p.groundElevation_ft));
    });
  });
  it("places non-LiDAR pole bases at their actual elevation instead of zero", () => {
    expect(sceneBaseY({ ...poles[9], elevationSource: "manual" } as PoleState, null)).toBe(733);
  });
  it("follows connected route chainage even when X doubles back and insertion is shuffled", () => {
    const bent = poles.map((p,i) => ({ ...p, layoutX_ft: i<5 ? i*100 : (9-i)*100, layoutZ_ft: i*20 }));
    const before = JSON.stringify({ bent, spans });
    const route = poleRoute([...bent].reverse(), spans);
    expect(route.issue).toBeNull();
    expect(route.poles.map(p => p.id)).toEqual(poles.map(p => p.id));
    expect(route.stations[9]).toBeCloseTo(8*Math.hypot(100,20)+20,10);
    route.stations.slice(1).forEach((s,i) => expect(s).toBeGreaterThan(route.stations[i]));
    expect(JSON.stringify({ bent, spans })).toBe(before);
  });
  it("does not exaggerate 0.2-ft Y changes across a 2700-ft alignment", () => {
    const sheet = sheetFromDesign({ poles, spans }, "Survey", 4);
    expect(sheet?.structures).toHaveLength(10);
    const a = sheet?.structures.find(s => s.id === "p0"), b = sheet?.structures.find(s => s.id === "p1");
    if (!a || !b) throw new Error("Missing structures");
    const pixelX = (b.px-a.px)*1600, pixelY = (b.py-a.py)*400;
    expect(pixelY/pixelX).toBeCloseTo(0.2/300,10);
    expect(sheet?.alignments.map(s => [s.fromId,s.toId])).toEqual(spans.map(s => [s.fromPoleId,s.toPoleId]));
    expect(sheet?.structures[9].station).toBeCloseTo(9*Math.hypot(300,0.2),10);
  });
  it("uses saved local XY even when GPS is present, with exact map-frame round trips", () => {
    const gps = poles.map((p,i) => ({ ...p, gpsLat: 40+i*0.00001, gpsLng: -75+i*0.00001 }));
    const sheet = sheetFromDesign({ poles: gps, spans }, "GPS", 4);
    const local = sheetFromDesign({ poles, spans }, "Local", 4);
    expect(sheet?.structures).toEqual(local?.structures);
    const geo = sheet?.geo;
    if (!geo) throw new Error("Missing geo frame");
    const ll = worldToLatLng(geo, 2700, 0.2);
    const xy = latLngToWorld(geo,ll.lat,ll.lng);
    expect(xy.x).toBeCloseTo(2700,4);
    expect(xy.z).toBeCloseTo(0.2,4);
  });
  it("flags branches and loops rather than guessing a linear route", () => {
    expect(poleRoute(poles,[...spans,{ fromPoleId: "p0",toPoleId: "p5" }]).issue).toBeTruthy();
    expect(poleRoute(poles,[...spans,{ fromPoleId: "p9",toPoleId: "p0" }]).issue).toBeTruthy();
  });
  it("keeps all ten plan poles visible when ground elevations are missing", () => {
    const incomplete = poles.map(p => ({ ...p, groundElevation_ft: undefined }));
    const sheet = sheetFromDesign({ poles: incomplete, spans });
    if (!sheet) throw new Error("Plan must remain available");
    expect(sheet.structures.map(p => p.id)).toEqual(poles.map(p => p.id));
    expect(sheet.profileIssue).toContain("P10");
    expect(sheet.structures.every(p => Number.isNaN(p.elevation))).toBe(true);
    expect(conductorSeries(sheet)).toEqual([]);
    expect(groundSeries(sheet)).toEqual([]);
    expect(Object.values(computeExtents(sheet)).every(Number.isFinite)).toBe(true);
  });
  it("does not invent chainage for ten poles without saved spans", () => {
    const sheet = sheetFromDesign({ poles, spans: [] });
    expect(sheet?.structures).toHaveLength(10);
    expect(sheet?.alignments).toEqual([]);
    expect(sheet?.profileIssue).toContain("No connected spans");
    expect(sheet?.structures.every(p => Number.isNaN(p.station))).toBe(true);
  });
  it("keeps all ten plan poles and existing links for partially connected routes", () => {
    const sheet = sheetFromDesign({ poles, spans: spans.slice(0, 1) });
    if (!sheet) throw new Error("Plan must remain available");
    expect(sheet.structures).toHaveLength(10);
    expect(sheet.alignments.map(s => [s.fromId, s.toId])).toEqual([["p0", "p1"]]);
    expect(sheet.profileIssue).toContain("connected");
    expect(groundSeries(sheet)).toEqual([]);
  });
  it("reports invalid height and coordinates without hiding other plan poles", () => {
    const incomplete = poles.map((p,i) => ({ ...p, height_ft: i === 0 ? undefined : p.height_ft, layoutX_ft: i === 9 ? Number.NaN : p.layoutX_ft }));
    const sheet = sheetFromDesign({ poles: incomplete, spans });
    expect(sheet?.structures).toHaveLength(9);
    expect(sheet?.profileIssue).toContain("Pole height missing: P1");
    expect(sheet?.profileIssue).toContain("Coordinates missing: P10");
  });
  it("restores the complete profile when missing elevations are supplied", () => {
    const sheet = sheetFromDesign({ poles, spans });
    if (!sheet) throw new Error("Sheet unavailable");
    expect(sheet.profileIssue).toBeUndefined();
    expect(groundSeries(sheet)).toHaveLength(10);
    expect(conductorSeries(sheet)).toHaveLength(9);
  });
});