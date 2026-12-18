import { describe, it, expect } from "vitest";
import { exportSpidaProject } from "./spida-export";
import { parseSpidaProject } from "./spida-import";
import type { PoleState, Span } from "@/components/pole-designer/types";

const pole = (id: string, lat: number): PoleState => ({ id, label: id, type: "wood", height_ft: 40, poleClass: "1", species: "Southern Pine", groundEmbed_ft: 6, gpsLat: lat, gpsLng: -97, layoutX_ft: 0,
  attachments: [{ id: id + "-x", kind: "crossarm", name: "8 ft arm", heightFromTop: 1, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: {} }] } as PoleState);

describe("spida import", () => {
  it("round-trips poles, crossarms, coordinates and spans", () => {
    const spans: Span[] = [{ id: "s1", fromPoleId: "A", toPoleId: "B", fromRef: "top", toRef: "top", conductorType: "primary", size: "tulip_aac", sag_ft: 2, tension_lb: 1500, span_ft: 200, color: "#000" }];
    const r = parseSpidaProject(exportSpidaProject([pole("A", 30), pole("B", 30.0005)], spans).json);
    expect(r.poles).toHaveLength(2);
    expect(r.poles[0].height_ft).toBeCloseTo(40, 3);
    expect(r.poles[0].groundEmbed_ft).toBeCloseTo(6, 3);
    expect(r.poles[0].gpsLat).toBe(30);
    expect(r.poles[0].attachments[0].kind).toBe("crossarm");
    expect(r.poles[0].attachments[0].heightFromTop).toBeCloseTo(1, 3);
    expect(r.spans).toHaveLength(1);
    expect(r.spans[0].size).toBe("tulip_aac");
    expect(r.spans[0].tension_lb).toBe(1500);
  });
  it("rejects non-project JSON", () => { expect(() => parseSpidaProject('{"foo":1}')).toThrow(); });
  it("rejects non-JSON content", () => { expect(() => parseSpidaProject("<xml/>")).toThrow(); });
});
