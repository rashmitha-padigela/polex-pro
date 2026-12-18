import { describe, it, expect } from "vitest";
import { designPole } from "../structural";
import type { PoleState, Span } from "@/components/pole-designer/types";
import { CONDUCTOR_IDS } from "@/lib/conductors";

const base: PoleState = { id: "p", label: "P", type: "wood", height_ft: 40, poleClass: "Class 4", groundEmbed_ft: 6, attachments: [{ id: "a", kind: "crossarm", name: "Arm", heightFromTop: 1, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: {} }], layoutX_ft: 0,
  topCircumference_in: 21, circumference6ftFromButt_in: 33.5, attributes: { mor_ksi: 8, density_lb_ft3: 50 } };
const span: Span = { id: "s", fromPoleId: "p", toPoleId: "q", fromRef: "arm:a:0", toRef: "x", conductorType: "primary", size: CONDUCTOR_IDS[0], sag_ft: 2, tension_lb: 1000, span_ft: 200, color: "" };
const opts = { district: "heavy" as const, grade: "C" as const };

describe("pole structural design", () => {
  it("cuts reduce height above ground", () => {
    const d = designPole({ ...base, attributes: { ...base.attributes, topCut_ft: 1, bottomCut_ft: 1 } }, [span], opts);
    expect(d.geometry.effective_ft).toBe(38); expect(d.geometry.above_ft).toBe(32);
  });
  it("embed percent + constant override sets embedment", () => {
    expect(designPole({ ...base, attributes: { ...base.attributes, embedPercent: 10, embedConstant_ft: 2 } }, [], opts).geometry.embed_ft).toBe(6);
  });
  it("tilt adds P-Delta moment", () => {
    const plumb = designPole(base, [span], opts).cases[0], lean = designPole({ ...base, attributes: { ...base.attributes, inclinX_deg: 3 } }, [span], opts).cases[0];
    expect(plumb.pDelta_lbft).toBe(0); expect(lean.pDelta_lbft).toBeGreaterThan(0);
  });
  it("ice increases wind load", () => {
    const d = designPole(base, [span], { district: "light", grade: "C" }).cases[0], h = designPole(base, [span], opts).cases[0];
    expect(h.ice_in).toBe(0.5); expect(d.ice_in).toBe(0); expect(h.windWires_lb / 4).toBeGreaterThan(d.windWires_lb / 9);
  });
  it("missing MOR and ultimate load fails validation, not pass", () => {
    const d = designPole({ ...base, attributes: {} }, [span], opts);
    expect(d.checks.filter(c => c.id.startsWith("util")).every(c => c.status === "fail")).toBe(true);
  });
  it("shallow embedment is flagged", () => {
    expect(designPole({ ...base, groundEmbed_ft: 4 }, [], opts).checks.find(c => c.id === "embed")?.status).toBe("fail");
  });
});
