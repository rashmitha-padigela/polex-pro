import { describe, expect, it } from "vitest";
import {
  evaluateNumericRule, needsReview, scalarInput, summarizeEvaluations, toFeet, toFiniteNumber,
} from "@/lib/nesc/evaluation";

const spec = (calculated: number | null, required: number | null, extra?: Partial<Parameters<typeof evaluateNumericRule>[0]>) =>
  evaluateNumericRule({
    ruleId: "t", nescReference: "NESC 232", title: "t", component: "c",
    inputs: [scalarInput("v", calculated, "ft")],
    formula: "v", calculate: (x) => x.v, required, operator: ">=", unit: "ft",
    ...extra,
  });

describe("toFiniteNumber", () => {
  it("rejects the values that used to become engineering defaults", () => {
    for (const v of [null, undefined, "", "  ", "abc", NaN, Infinity, true, false, {}, []]) {
      expect(toFiniteNumber(v as unknown)).toBeNull();
    }
  });
  it("accepts real numbers including zero and negatives", () => {
    expect(toFiniteNumber(0)).toBe(0);
    expect(toFiniteNumber("-3.5")).toBe(-3.5);
    expect(toFiniteNumber(" 12.25 ")).toBe(12.25);
  });
});

describe("unit conversion", () => {
  it("converts to feet exactly", () => {
    expect(toFeet(12, "in")).toBeCloseTo(1, 12);
    expect(toFeet(1, "m")).toBeCloseTo(3.280839895, 8);
    expect(toFeet(100, "cm")).toBeCloseTo(3.280839895, 8);
    expect(toFeet(304.8, "mm")).toBeCloseTo(1, 8);
  });
  it("returns null rather than 0 for unusable input", () => {
    expect(toFeet("", "in")).toBeNull();
    expect(toFeet(undefined)).toBeNull();
  });
});

describe("evaluateNumericRule", () => {
  it("PASS when the requirement is satisfied with margin", () => {
    const e = spec(20, 15);
    expect(e.status).toBe("pass");
    expect(e.calculatedValue).toBe(20);
    expect(e.margin).toBe(5);
  });

  it("FAIL when the requirement is not satisfied", () => {
    const e = spec(14.9, 15);
    expect(e.status).toBe("fail");
    expect(e.margin).toBeCloseTo(-0.1, 10);
  });

  it("boundary: exactly equal satisfies >=", () => {
    expect(spec(15, 15).status).not.toBe("fail");
  });

  it("boundary: sub-inch deficits are NOT rounded away into a PASS", () => {
    // 14.999 ft vs 15 ft used to round to 15.0 and report PASS.
    const e = spec(14.999, 15);
    expect(e.status).toBe("fail");
  });

  it("warn band downgrades a thin PASS but never manufactures a FAIL", () => {
    const e = spec(15.2, 15, { warnBand: 0.5 });
    expect(e.status).toBe("warn");
  });

  it("NEEDS REVIEW when an input is missing", () => {
    const e = spec(null, 15);
    expect(e.status).toBe("needs_review");
    expect(e.missingInputs).toContain("v");
  });

  it("NEEDS REVIEW when the requirement is not codified", () => {
    const e = spec(20, null);
    expect(e.status).toBe("needs_review");
    expect(e.calculatedValue).toBe(20);
  });

  it("NEEDS REVIEW when the calculation is non-finite", () => {
    const e = evaluateNumericRule({
      ruleId: "t", nescReference: "NESC 232", title: "t", component: "c",
      inputs: [scalarInput("v", 1, "ft")],
      formula: "v/0-v/0", calculate: () => NaN, required: 1, operator: ">=", unit: "ft",
    });
    expect(e.status).toBe("needs_review");
  });

  it("NEEDS REVIEW when the calculation throws", () => {
    const e = evaluateNumericRule({
      ruleId: "t", nescReference: "NESC 232", title: "t", component: "c",
      inputs: [scalarInput("v", 1, "ft")],
      formula: "boom", calculate: () => { throw new Error("boom"); },
      required: 1, operator: ">=", unit: "ft",
    });
    expect(e.status).toBe("needs_review");
  });
});

describe("summarizeEvaluations", () => {
  const ok = spec(20, 15);
  const bad = spec(1, 15);
  const review = needsReview({
    ruleId: "r", nescReference: "NESC 235", title: "t", component: "c", reason: "missing",
  });

  it("an empty analysis is never a PASS", () => {
    expect(summarizeEvaluations([]).pass).toBe(false);
  });
  it("a NEEDS REVIEW rule blocks an overall PASS", () => {
    expect(summarizeEvaluations([ok, review]).pass).toBe(false);
  });
  it("a FAIL blocks an overall PASS", () => {
    expect(summarizeEvaluations([ok, bad]).pass).toBe(false);
  });
  it("all-pass passes and counts correctly", () => {
    const s = summarizeEvaluations([ok, ok]);
    expect(s).toMatchObject({ pass: true, total: 2, passes: 2, fails: 0, needsReview: 0 });
  });
});
