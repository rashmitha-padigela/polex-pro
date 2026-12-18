import { describe, it, expect } from "vitest";
import { analyzeCorridor, parabolicSag, requiredGroundClearance, thermalSag, toDesign, iceWeight, type CorridorPole } from "@/lib/corridor/engine";

const mk = (id: string, lat: number, lng: number, elev: number | null = 100, templateId = "dist-tangent"): CorridorPole =>
  ({ id, label: id, lat, lng, groundElev_ft: elev, templateId, height_ft: 40, poleClass: "3", rotationOffset_deg: 0 });
const settings = { conductorId: "336-acsr-linnet", neutralId: "1/0-acsr-raven", tensionPctRTS: 0.2 };

describe("corridor engine", () => {
  it("parabolic sag wL²/8H", () => { expect(parabolicSag(1, 200, 1000)).toBeCloseTo(5); });
  it("hot conductor sags more than everyday", () => { expect(thermalSag(3, 250, 1e-5, 152)).toBeGreaterThan(3); });
  it("ice weight 0.5 in on 0.721 in wire", () => { expect(iceWeight(0.721, 0.5)).toBeCloseTo(0.7594, 3); });
  it("NESC road clearance 18.5 ft for 12.47 kV phases, 15.5 ft neutral", () => {
    expect(requiredGroundClearance("phase", 12.47)).toBe(18.5);
    expect(requiredGroundClearance("neutral", 12.47)).toBe(15.5);
  });
  it("missing ground elevation is REVIEW, not a value", () => {
    const r = analyzeCorridor([mk("a", 40, -86, 100, "dist-deadend"), mk("b", 40, -85.999, null, "dist-deadend")], settings, "everyday");
    expect(r.spans[0]!.status).toBe("review");
    expect(r.spans[0]!.minClearance_ft).toBeNull();
  });
  it("unguyed dead-end fails", () => {
    const r = analyzeCorridor([mk("a", 40, -86), mk("b", 40, -85.999)], settings, "everyday");
    expect(r.poles[0]!.status).toBe("fail");
  });
  it("handoff connects every phase to real insulators", () => {
    const d = toDesign([mk("a", 40, -86), mk("b", 40, -85.999)], settings);
    expect(d.spans).toHaveLength(4);
    for (const s of d.spans) {
      const from = d.poles.find((p) => p.id === s.fromPoleId)!;
      expect(from.attachments.some((x) => `ins:${x.id}` === s.fromRef)).toBe(true);
    }
  });
});
