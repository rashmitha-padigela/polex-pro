import { describe, expect, it } from "vitest";
import type { PoleState, Span } from "@/components/pole-designer/types";
import {
  applySpanSagFromLoadCase,
  buildEnableAutoSagPatch,
  buildManualSagOverridePatch,
  computeSpanAutoSag,
  recalculateAutoSpans,
} from "../span-sag";

const makePole = (id: string, x: number): PoleState => ({
  id,
  label: id,
  height_ft: 45,
  groundEmbed_ft: 6.5,
  poleClass: "Class 4",
  type: "wood",
  species: "Southern Pine",
  layoutX_ft: x,
  layoutZ_ft: 0,
  attachments: [],
});

const makeSpan = (overrides: Partial<Span> = {}): Span => ({
  id: "s1",
  fromPoleId: "P1",
  toPoleId: "P2",
  fromRef: "ins:a",
  toRef: "ins:b",
  conductorType: "primary",
  size: "336 ACSR",
  sag_ft: 2,
  tension_lb: 2500,
  span_ft: 200,
  color: "#111827",
  sagAuto: true,
  ...overrides,
});

const noCustomCable = () => null;

describe("automatic sag calculation & manual override", () => {
  it("recalculates automatic sag and tension when pole spacing or NESC district changes", () => {
    const p1 = makePole("P1", 0);
    const p2Close = makePole("P2", 150);
    const p2Far = makePole("P2", 300);
    const span = makeSpan({ sagAuto: true });

    const shortMedium = recalculateAutoSpans([span], [p1, p2Close], { caseId: "medium", resolveCable: noCustomCable });
    const longMedium = recalculateAutoSpans([span], [p1, p2Far], { caseId: "medium", resolveCable: noCustomCable });
    const longHeavy = recalculateAutoSpans([span], [p1, p2Far], { caseId: "heavy", resolveCable: noCustomCable });

    expect(shortMedium.changed).toBe(true);
    expect(shortMedium.spans[0]!.span_ft).toBe(150);
    expect(longMedium.spans[0]!.span_ft).toBe(300);
    expect(longMedium.spans[0]!.sag_ft).toBeGreaterThan(shortMedium.spans[0]!.sag_ft);
    expect(longHeavy.spans[0]!.sag_ft).toBeGreaterThan(longMedium.spans[0]!.sag_ft);
    expect(longHeavy.spans[0]!.sagBasis).toContain("Auto · NESC heavy district");
  });

  it("preserves manual override values and never overwrites them during auto-recalculation", () => {
    const p1 = makePole("P1", 0);
    const p2 = makePole("P2", 250);
    const span = makeSpan({ sagAuto: true });

    const override = buildManualSagOverridePatch(span, { sag_ft: 4.75, tension_lb: 1850 });
    expect(override.ok).toBe(true);
    if (!override.ok) return;

    const overriddenSpan: Span = { ...span, ...override.patch };
    expect(overriddenSpan.sagAuto).toBe(false);
    expect(overriddenSpan.sag_ft).toBe(4.75);
    expect(overriddenSpan.tension_lb).toBe(1850);
    expect(overriddenSpan.sagBasis).toContain("Manual override");

    // Moving the pole or changing the NESC district must leave the manual override intact
    const p2Moved = makePole("P2", 400);
    const afterRecalc = recalculateAutoSpans([overriddenSpan], [p1, p2Moved], { caseId: "heavy", resolveCable: noCustomCable });
    expect(afterRecalc.changed).toBe(false);
    expect(afterRecalc.spans[0]!.sag_ft).toBe(4.75);
    expect(afterRecalc.spans[0]!.tension_lb).toBe(1850);
    expect(afterRecalc.spans[0]!.sagAuto).toBe(false);
  });

  it("rejects negative or non-finite manual sag and tension inputs", () => {
    const span = makeSpan();
    expect(buildManualSagOverridePatch(span, { sag_ft: -1 }).ok).toBe(false);
    expect(buildManualSagOverridePatch(span, { sag_ft: Number.NaN }).ok).toBe(false);
    expect(buildManualSagOverridePatch(span, { tension_lb: -50 }).ok).toBe(false);
    expect(buildManualSagOverridePatch(span, { tension_lb: Number.POSITIVE_INFINITY }).ok).toBe(false);
    expect(buildManualSagOverridePatch(span, { sag_ft: 0, tension_lb: 0 }).ok).toBe(true);
  });

  it("restores automatic catenary sag immediately when switching from Manual back to Auto", () => {
    const poles = [makePole("P1", 0), makePole("P2", 220)];
    const manualSpan = makeSpan({ sagAuto: false, sag_ft: 9.5, tension_lb: 900, sagBasis: "Manual override" });

    const { patch, computed } = buildEnableAutoSagPatch(manualSpan, poles, { caseId: "medium", resolveCable: noCustomCable });
    expect(computed.ok).toBe(true);
    expect(patch.sagAuto).toBe(true);
    expect(patch.sag_ft).toBe(computed.sag_ft);
    expect(patch.sag_ft).not.toBe(9.5);
    expect(patch.tension_lb).toBe(computed.tension_lb);
    expect(patch.span_ft).toBe(220);
  });

  it("persists manual override when applied from LoadCasePanel so auto-recalc does not clobber it", () => {
    const poles = [makePole("P1", 0), makePole("P2", 200)];
    const autoSpan = makeSpan({ sagAuto: true });

    const applied = applySpanSagFromLoadCase(autoSpan, {
      sag_ft: 5.25,
      tension_lb: 1700,
      sagAuto: false,
      sagBasis: "NESC heavy manual sag",
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const nextSpan: Span = { ...autoSpan, ...applied.patch };
    expect(nextSpan.sagAuto).toBe(false);
    expect(nextSpan.sag_ft).toBe(5.25);

    const afterRecalc = recalculateAutoSpans([nextSpan], poles, { caseId: "heavy", resolveCable: noCustomCable });
    expect(afterRecalc.changed).toBe(false);
    expect(afterRecalc.spans[0]!.sag_ft).toBe(5.25);
  });

  it("reports missing/unknown conductor cleanly instead of fabricating sag values", () => {
    const poles = [makePole("P1", 0), makePole("P2", 200)];
    const unknownSpan = makeSpan({ size: "UNKNOWN-WIRE-999", sagAuto: true });
    const calc = computeSpanAutoSag(unknownSpan, poles, { caseId: "medium", resolveCable: noCustomCable });
    expect(calc.ok).toBe(false);
    expect(calc.sag_ft).toBeUndefined();
    expect(calc.issues.some((i) => i.level === "error")).toBe(true);
  });
});