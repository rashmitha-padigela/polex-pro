import { describe, expect, it } from "vitest";
import {
  analyze, analyzeConcurrent, loadingStatus, poleClassStrength,
  requiredGroundClearance, requiredWireWireSeparation, summarize,
  type NescInput,
} from "@/components/pole-designer/nesc";

const conductor = (o: Partial<NescInput["conductors"][number]> = {}) => ({
  id: "c1", type: "primary", voltage_kV: 12.5, heightFromTop: 2, sag_ft: 2, span_ft: 150, ...o,
});

const base = (o: Partial<NescInput> = {}): NescInput => ({
  height_ft: 40,
  aboveGround_ft: 34,
  poleClass: "Class 4",
  poleType: "wood",
  attachments: [],
  conductors: [conductor()],
  guys: [],
  loadCase: "normal",
  surface: "road_truck",
  district: "medium",
  constructionGrade: "C",
  soilClass: "average",
  settingDepth_ft: 6,
  ...o,
});

const rule232 = (f: ReturnType<typeof analyze>) => f.filter((x) => x.rule.includes("232"));

describe("codified lookups never invent a requirement", () => {
  it("returns the exact Table 232-1 value", () => {
    expect(requiredGroundClearance("primary", 12.5, "road_truck")).toBe(18.5);
    // Communication conductors use the 7.2/12.5 kV column; pedestrian = 15.5 ft per NESC 2017 Table 232-1.
    expect(requiredGroundClearance("communication", 0, "pedestrian")).toBe(15.5);
  });
  it("returns null for an unmodelled conductor class instead of 15 ft", () => {
    expect(requiredGroundClearance("mystery-class", 12.5, "road_truck")).toBeNull();
  });
  it("returns null when the voltage is missing on a primary", () => {
    expect(requiredGroundClearance("primary", null, "road_truck")).toBeNull();
    expect(requiredGroundClearance("primary", undefined, "road_truck")).toBeNull();
  });
  it("separation lookup is order-independent and codified", () => {
    // Rule 235 phase-to-neutral vertical separation = 12 in = 1.0 ft.
    expect(requiredWireWireSeparation("primary", "neutral")).toBe(1.0);
    expect(requiredWireWireSeparation("neutral", "primary")).toBe(1.0);
    expect(requiredWireWireSeparation("primary", "unknown")).toBeNull();
  });
  it("pole class strength is null for an unknown class instead of 2000 lb", () => {
    expect(poleClassStrength("Class 4")).toBe(2400);
    expect(poleClassStrength("Class Z")).toBeNull();
    expect(poleClassStrength("")).toBeNull();
  });
});

describe("Rule 232 ground clearance", () => {
  it("PASS with a compliant geometry", () => {
    // 34 − 2 − 2 = 30 ft over a 18.5 ft requirement.
    const f = rule232(analyze(base()));
    expect(f.every((x) => x.severity === "pass")).toBe(true);
  });

  it("FAIL when the conductor is too low", () => {
    // 34 − 12 − 6 = 16 ft < 18.5 ft.
    const f = rule232(analyze(base({ conductors: [conductor({ heightFromTop: 12, sag_ft: 6 })] })));
    expect(f.some((x) => x.severity === "fail")).toBe(true);
  });

  it("boundary: a 0.01 ft deficit still FAILs (no rounding to PASS)", () => {
    // 34 − 2 − 13.51 = 18.49 ft < 18.50 ft.
    const f = rule232(analyze(base({ conductors: [conductor({ sag_ft: 13.51 })] })));
    expect(f.some((x) => x.severity === "fail")).toBe(true);
  });

  it("boundary: exactly at the limit is not a FAIL", () => {
    // 34 − 2 − 13.5 = 18.5 ft == requirement.
    const f = rule232(analyze(base({ conductors: [conductor({ sag_ft: 13.5 })] })));
    expect(f.some((x) => x.severity === "fail")).toBe(false);
  });

  it("NEEDS REVIEW when sag is missing rather than assuming 1 ft", () => {
    const f = rule232(analyze(base({ conductors: [conductor({ sag_ft: null })] })));
    expect(f.some((x) => x.severity === "needs_review")).toBe(true);
    expect(f.some((x) => x.severity === "pass")).toBe(false);
  });

  it("NEEDS REVIEW when the voltage is missing rather than defaulting", () => {
    const f = rule232(analyze(base({ conductors: [conductor({ voltage_kV: null })] })));
    expect(f.every((x) => x.severity === "needs_review")).toBe(true);
  });

  it("NEEDS REVIEW when the structure has no conductors at all", () => {
    const f = analyze(base({ conductors: [] }));
    expect(f.some((x) => x.severity === "needs_review")).toBe(true);
    expect(summarize(f).pass).toBe(false);
  });
});

describe("summarize", () => {
  it("an analysis with no findings is never reported as PASS", () => {
    expect(summarize([]).pass).toBe(false);
  });
  it("a single NEEDS REVIEW rule blocks the overall PASS", () => {
    const f = analyze(base({ conductors: [conductor(), conductor({ id: "c2", sag_ft: null })] }));
    const s = summarize(f);
    expect(s.needsReview).toBeGreaterThan(0);
    expect(s.pass).toBe(false);
  });
});

describe("loadingStatus thresholds", () => {
  it("maps utilization to the PoleForeman bands", () => {
    expect(loadingStatus(0)).toBe("pass");
    expect(loadingStatus(89.9)).toBe("pass");
    expect(loadingStatus(90)).toBe("warn");
    expect(loadingStatus(99.9)).toBe("warn");
    expect(loadingStatus(100)).toBe("fail");
  });
  it("never passes a non-finite utilization", () => {
    expect(loadingStatus(NaN)).toBe("needs_review");
    expect(loadingStatus(Infinity)).toBe("needs_review");
  });
});

describe("concurrent wind analysis", () => {
  it("reports NEEDS REVIEW instead of a fabricated percentage for an unknown pole class", () => {
    const rows = analyzeConcurrent(base({ poleClass: "Class Z" }));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.status === "needs_review" && r.poleH_pct === null)).toBe(true);
  });
  it("reports NEEDS REVIEW when a span length is missing", () => {
    const rows = analyzeConcurrent(base({ conductors: [conductor({ span_ft: null })] }));
    expect(rows.every((r) => r.status === "needs_review")).toBe(true);
  });
  it("computes determinate utilization with complete data", () => {
    const rows = analyzeConcurrent(base());
    expect(rows.every((r) => typeof r.poleH_pct === "number")).toBe(true);
  });
  it("a very long span on a weak pole is not silently passed", () => {
    const rows = analyzeConcurrent(base({
      poleClass: "Class 10",
      aboveGround_ft: 60,
      conductors: [conductor({ span_ft: 4000 }), conductor({ id: "c2", span_ft: 4000 })],
    }));
    expect(rows.some((r) => r.status === "fail")).toBe(true);
  });
});
