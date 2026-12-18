import { describe, it, expect } from "vitest";
import { analyzeStructure, toDms } from "../analysis-report";
import { buildStructureAnalysisPdf } from "@/lib/pdf/structure-analysis-pdf";
import type { PoleState } from "@/components/pole-designer/types";

const pole = (atts: PoleState["attachments"] = []): PoleState => ({
  id: "p", label: "P", type: "wood", height_ft: 55, poleClass: "H4", species: "SP", groundEmbed_ft: 7.5,
  topCircumference_in: 31, circumference6ftFromButt_in: 59, attributes: { mor_ksi: 8 },
  attachments: atts, layoutX_ft: 0, gpsLat: 30.349208, gpsLng: -97.527599,
} as unknown as PoleState);

describe("structure analysis report", () => {
  it("formats DMS like the reference", () => {
    expect(toDms(30.349208, "N", "S")).toBe(`30°20'57.149"N`);
  });
  it("fails input validation for components without rated capacity", () => {
    const r = analyzeStructure(pole([{ id: "g1", kind: "guy", name: "G1", heightFromTop: 6, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: {} }]), [], { district: "light", grade: "C" });
    expect(r.components.find(c => c.label === "G1")?.status).toBe("fail");
    expect(r.overall).toBe("fail");
  });
  it("computes guy usage from lead and rated strength", () => {
    const r = analyzeStructure(pole([{ id: "g1", kind: "guy", name: "G1", heightFromTop: 6, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { leadLength_ft: 20, direction_deg: 90, rbs_lb: 6950 } }]), [], { district: "light", grade: "C" });
    expect(r.components.find(c => c.label === "G1")?.usage_pct).not.toBeNull();
  });
  it("builds a PDF", () => {
    const doc = buildStructureAnalysisPdf(pole(), [], { district: "light", grade: "C" });
    expect(doc.getNumberOfPages()).toBeGreaterThan(0);
  });
});
