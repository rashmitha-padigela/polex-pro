import { describe, it, expect } from "vitest";
import { buildKmlWithReport } from "../kmz";
import type { PoleState, Span, Attachment } from "@/components/pole-designer/types";

function att(p: Partial<Attachment> & Pick<Attachment, "id" | "kind" | "name">): Attachment {
  return {
    heightFromTop: 1, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: {},
    ...p,
  } as Attachment;
}

function pole(id: string, x: number, lat: number, lng: number): PoleState {
  const arm = att({
    id: `${id}-arm`, kind: "crossarm", name: "8ft Crossarm", heightFromTop: 1,
    props: { length_ft: 8, armSlots: 3, phaseSpacing_in: 30, mountSide: "front" },
  });
  const ins = [0, 1, 2].map((i) => att({
    id: `${id}-ins${i}`, kind: "insulator", name: `Pin Insulator ${i + 1}`, heightFromTop: 1,
    props: { mount: "crossarm", crossarmId: arm.id, slot: i, phase: ["A", "B", "C"][i], type: "pin" },
  }));
  const xfmr = att({ id: `${id}-xfmr`, kind: "transformer", name: "25 kVA", heightFromTop: 8, props: { kva: 25, mountSide: "back" } });
  return {
    id, label: `Pole ${id}`, type: "wood", height_ft: 40, poleClass: "4", species: "SYP",
    groundEmbed_ft: 6, gpsLat: lat, gpsLng: lng, groundElevation_ft: 100,
    elevationSource: "manual", layoutX_ft: x, layoutZ_ft: 0,
    attachments: [arm, ...ins, xfmr],
  };
}

const A = pole("A", 0, 37.5, -122.3);
const B = pole("B", 200, 37.5005, -122.2995);
const spans: Span[] = ["A", "B", "C"].map((ph, i) => ({
  id: `s${i}`, fromPoleId: "A", toPoleId: "B",
  fromRef: `ins:A-ins${i}`, toRef: `ins:B-ins${i}`,
  conductorType: "primary", size: "1/0 ACSR", sag_ft: 4, tension_lb: 1200,
  span_ft: 200, color: "#f00", phase: ph,
}));

describe("KMZ network export", () => {
  const { kml, report } = buildKmlWithReport([A, B], spans, "Test");

  it("exports every application object", () => {
    expect(report.poles).toEqual({ app: 2, kmz: 2 });
    expect(report.crossarms).toEqual({ app: 2, kmz: 2 });
    expect(report.insulators).toEqual({ app: 6, kmz: 6 });
    expect(report.conductors).toEqual({ app: 3, kmz: 3 });
    expect(report.equipment).toEqual({ app: 2, kmz: 2 });
    expect(report.appObjects).toBe(report.kmzObjects);
    expect(report.coordinateErrors).toBe(0);
    expect(report.missingObjects).toBe(0);
    expect(report.geometryErrors).toBe(0);
  });

  it("keeps the pole → cross-arm → insulator → conductor hierarchy", () => {
    expect(kml).toContain("<name>Electrical Network</name>");
    expect(kml).toContain("<name>Cross Arms</name>");
    expect(kml).toContain("<name>Insulators</name>");
    expect(kml).toContain("<name>Conductors</name>");
    expect(kml).toContain("<name>Transformers</name>");
    expect(kml).toContain('<Data name="parentCrossarmId"><value>A-arm</value></Data>');
    expect(kml).toContain('<Data name="parentPoleId"><value>A</value></Data>');
  });

  it("writes sagged 3D conductor geometry, not straight lines", () => {
    const coords = [...kml.matchAll(/<coordinates>([^<]+)<\/coordinates>/g)].map((m) => m[1].trim());
    const wire = coords.find((c) => c.split(" ").length === 25);
    expect(wire).toBeTruthy();
    const alts = wire!.split(" ").map((t) => Number(t.split(",")[2]));
    const mid = alts[12];
    expect(mid).toBeLessThan((alts[0] + alts[alts.length - 1]) / 2 - 1);
  });

  it("uses WGS84 lon,lat,alt with absolute altitudes and full precision", () => {
    expect(kml).toContain("<altitudeMode>absolute</altitudeMode>");
    const first = kml.match(/<coordinates>([^<]+)<\/coordinates>/)![1].trim().split(" ")[0];
    const [lng, lat] = first.split(",").map(Number);
    expect(lng).toBeCloseTo(-122.3, 4);
    expect(lat).toBeCloseTo(37.5, 4);
    expect(first.split(",")[0].split(".")[1].length).toBeGreaterThanOrEqual(9);
  });

  it("separates insulators by their real distance from the pole centreline", () => {
    const offsets = [...kml.matchAll(/<Data name="horizontalDistanceFromPole_ft"><value>([^<]*)<\/value>/g)]
      .map((m) => Number(m[1]));
    expect(new Set(offsets.map((o) => o.toFixed(3))).size).toBeGreaterThan(1);
  });

  it("reports poles without GPS as missing rather than mispositioning them", () => {
    const noGps: PoleState = { ...pole("C", 400, 0, 0), gpsLat: undefined, gpsLng: undefined };
    const r = buildKmlWithReport([A, noGps], []).report;
    expect(r.poles.kmz).toBe(1);
    expect(r.missingObjects).toBeGreaterThan(0);
  });
});

describe("Street View overlay uses the KMZ geometry", () => {
  it("matches every KMZ conductor and pole vertex", async () => {
    const { buildNetworkGeo } = await import("../network-geo");
    const feats = buildNetworkGeo([A, B], spans);
    const { kml } = buildKmlWithReport([A, B], spans, "Test");
    const fmt = (g: { lat: number; lng: number; alt_m: number }) => `${g.lng.toFixed(9)},${g.lat.toFixed(9)},${g.alt_m.toFixed(4)}`;
    const cond = feats.filter((f) => f.kind === "conductor");
    expect(cond).toHaveLength(3);
    for (const c of cond) if (c.kind === "conductor") {
      expect(c.points).toHaveLength(25);
      expect(kml).toContain(c.points.map(fmt).join(" "));
    }
    for (const p of feats) if (p.kind === "pole") expect(kml).toContain(`${fmt(p.base)} ${fmt(p.top)}`);
    expect(feats.filter((f) => f.kind === "crossarm")).toHaveLength(2);
    expect(feats.filter((f) => f.kind === "insulator")).toHaveLength(6);
  });
});
