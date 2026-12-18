import { describe, expect, it } from "vitest";
import { buildFraming, reframe, defaultArmLength_ft } from "../framing";
import { assemblyFromExtraction } from "../from-extraction";
import { assemblyToAttachments, assemblyToPoleState } from "../to-pole-state";
import { emptyAssembly, phaseCount } from "../model";
import type { ExtractedAssembly } from "../extract.functions";

const base = (o: Partial<ExtractedAssembly> = {}): ExtractedAssembly => ({
  crossarms: [], insulators: [], equipment: [], notes: [], ...o,
});

describe("framing rules", () => {
  it("frames three phase plus neutral on one tangent arm", () => {
    const f = buildFraming({ phases: "three", neutral: true, deadEnd: "none" });
    expect(f.crossarms).toHaveLength(1);
    expect(f.crossarms[0].armType).toBe("Tangent");
    expect(f.insulators).toHaveLength(4);
    expect(f.insulators.map((i) => i.phase)).toEqual(["A", "B", "C", "N"]);
    expect(f.insulators.every((i) => i.orientation === "vertical")).toBe(true);
  });

  it("drops the neutral position when there is no neutral", () => {
    const f = buildFraming({ phases: "two", neutral: false, deadEnd: "none" });
    expect(f.insulators).toHaveLength(phaseCount("two"));
  });

  it("builds double dead-end with two arms and opposing strings", () => {
    const f = buildFraming({ phases: "three", neutral: true, deadEnd: "double" });
    expect(f.crossarms).toHaveLength(2);
    expect(f.crossarms.every((c) => c.armType === "Dead-End")).toBe(true);
    expect(f.insulators).toHaveLength(8);
    expect(f.insulators.every((i) => i.orientation === "horizontal")).toBe(true);
    expect(new Set(f.insulators.map((i) => i.flipped)).size).toBe(2);
  });

  it("left dead-end flips every string, right dead-end does not", () => {
    expect(buildFraming({ phases: "three", neutral: true, deadEnd: "left" })
      .insulators.every((i) => i.flipped)).toBe(true);
    expect(buildFraming({ phases: "three", neutral: true, deadEnd: "right" })
      .insulators.some((i) => i.flipped)).toBe(false);
  });

  it("corner dead-end rotates the second arm 90 degrees", () => {
    const f = buildFraming({ phases: "three", neutral: true, deadEnd: "corner" });
    expect(f.crossarms.map((c) => c.rotation_deg)).toEqual([0, 90]);
  });

  it("vertical dead-end is armless and stacks strings by phase spacing", () => {
    const f = buildFraming({ phases: "three", neutral: false, deadEnd: "vertical", phaseSpacing_in: 24 });
    expect(f.crossarms).toHaveLength(0);
    expect(f.insulators).toHaveLength(3);
    expect(f.insulators[1].heightFromTop_ft - f.insulators[0].heightFromTop_ft).toBeCloseTo(2, 5);
  });

  it("uses longer arms for dead-end construction", () => {
    expect(defaultArmLength_ft("three", "double")).toBeGreaterThan(defaultArmLength_ft("three", "none"));
  });

  it("re-framing keeps ids so attached spans re-bind", () => {
    const cfg = { ...emptyAssembly(), ...buildFraming({ phases: "single", neutral: true, deadEnd: "none" }) };
    const armId = cfg.crossarms[0].id;
    const insId = cfg.insulators[0].id;
    const next = reframe(cfg, { phases: "three" });
    expect(next.crossarms[0].id).toBe(armId);
    expect(next.insulators[0].id).toBe(insId);
    expect(next.insulators).toHaveLength(4);
  });
});

describe("extraction -> assembly config", () => {
  it("adopts detected values and flags missing ones", () => {
    const cfg = assemblyFromExtraction(base({ height_ft: 45, poleClass: "Class 2" }), "pdf", "Pole A");
    expect(cfg.height_ft).toBe(45);
    expect(cfg.provenance.height_ft).toBe("pdf");
    expect(cfg.provenance.species).toBe("default");
    expect(cfg.undetected).toContain("species");
    expect(cfg.undetected).not.toContain("height_ft");
  });

  it("never invents dimensions — defaults are reported as undetected", () => {
    const cfg = assemblyFromExtraction(base(), "pdf", "Pole A");
    expect(cfg.undetected).toEqual(expect.arrayContaining(["height_ft", "poleClass", "phases", "framing"]));
  });

  it("uses drawing dimensions for crossarms and insulators", () => {
    const cfg = assemblyFromExtraction(base({
      height_ft: 40,
      deadEnd: "right",
      crossarms: [{ armType: "Dead-End", length_ft: 10, thickness_in: 3.75, heightFromTop_ft: 2, phaseSpacing_in: 37 }],
      insulators: [
        { type: "Dead-End Insulator", crossarmIndex: 0, slot: 0, phase: "A", orientation: "horizontal", height_in: 21 },
        { type: "Dead-End Insulator", crossarmIndex: 0, slot: 1, phase: "B", orientation: "horizontal", height_in: 21 },
      ],
    }), "pdf", "Pole A");
    expect(cfg.crossarms[0].length_ft).toBe(10);
    expect(cfg.crossarms[0].thickness_in).toBe(3.75);
    expect(cfg.insulators).toHaveLength(2);
    expect(cfg.insulators[0].crossarmId).toBe(cfg.crossarms[0].id);
    expect(cfg.insulators[0].height_in).toBe(21);
    expect(cfg.deadEnd).toBe("right");
  });

  it("infers the phase configuration from detected insulators", () => {
    const cfg = assemblyFromExtraction(base({
      insulators: [{ phase: "A" }, { phase: "B" }, { phase: "C" }, { phase: "N" }],
    }), "photo", "Pole A");
    expect(cfg.phases).toBe("three");
    expect(cfg.neutral).toBe(true);
  });

  it("carries equipment dimensions through", () => {
    const cfg = assemblyFromExtraction(base({
      equipment: [{ kind: "transformer", kva: 50, height_in: 36, width_in: 22, heightFromTop_ft: 9 }],
    }), "pdf", "Pole A");
    expect(cfg.equipment[0].props.kva).toBe(50);
    expect(cfg.equipment[0].heightFromTop_ft).toBe(9);
  });
});

describe("config -> pole state", () => {
  it("creates one attachment per configured component", () => {
    const cfg = emptyAssembly();
    const f = buildFraming({ phases: "three", neutral: true, deadEnd: "double" });
    cfg.crossarms = f.crossarms;
    cfg.insulators = f.insulators;
    cfg.equipment = [{
      id: "eq1", kind: "transformer", name: "50 kVA", heightFromTop_ft: 8,
      mountSide: "front", rotation_deg: 0, props: { kva: 50 },
    }];
    const atts = assemblyToAttachments(cfg);
    expect(atts.filter((a) => a.kind === "crossarm")).toHaveLength(2);
    expect(atts.filter((a) => a.kind === "insulator")).toHaveLength(8);
    expect(atts.filter((a) => a.kind === "transformer")).toHaveLength(1);
    // Arms carry explicit slot counts and draw no implicit insulators.
    expect(atts.find((a) => a.kind === "crossarm")!.props.insulatorQty).toBe(0);
    expect(atts.find((a) => a.kind === "crossarm")!.props.armSlots).toBe(4);
  });

  it("maps pole dimensions and placement onto the pole state", () => {
    const cfg = emptyAssembly("Pole Q");
    cfg.height_ft = 55; cfg.groundEmbed_ft = 7.5; cfg.gpsLat = 1; cfg.gpsLng = 2;
    const pole = assemblyToPoleState(cfg, { layoutX_ft: 400 });
    expect(pole.label).toBe("Pole Q");
    expect(pole.height_ft).toBe(55);
    expect(pole.groundEmbed_ft).toBe(7.5);
    expect(pole.layoutX_ft).toBe(400);
    expect(pole.gpsLat).toBe(1);
  });
});
