// Structured NESC rule-evaluation model.
//
// Every NESC check in the application produces a `RuleEvaluation`: the exact
// requirement, the raw project inputs (with their units), the normalized
// values, the formula, the calculated result, the comparison operator and the
// resulting compliance status.
//
// Hard invariants — these exist because a false PASS is a compliance defect:
//   * PASS is only returned when a finite calculated value satisfies a finite
//     requirement through an explicit comparison.
//   * Any missing / null / empty / non-finite input yields NEEDS_REVIEW.
//   * A requirement that is not codified yields NEEDS_REVIEW, never PASS.
//   * No value is rounded before comparison.
//   * No default/substitute engineering value is ever invented to fill a gap.

export const NESC_ENGINE_VERSION = "2.0.0";

export type ComplianceStatus = "pass" | "fail" | "warn" | "needs_review";

export type ComparisonOperator = ">=" | ">" | "<=" | "<" | "==";

export type LengthUnit = "ft" | "in" | "m" | "cm" | "mm";

const TO_FEET: Record<LengthUnit, number> = {
  ft: 1,
  in: 1 / 12,
  m: 1 / 0.3048,
  cm: 0.01 / 0.3048,
  mm: 0.001 / 0.3048,
};

/** Explicit length conversion to feet. Returns null for unusable input. */
export function toFeet(value: unknown, unit: LengthUnit = "ft"): number | null {
  const n = toFiniteNumber(value);
  if (n === null) return null;
  const factor = TO_FEET[unit];
  if (factor === undefined) return null;
  return n * factor;
}

/**
 * Strict numeric coercion. Unlike `Number(x) || fallback` this never converts
 * a missing, empty, boolean or NaN value into a usable number.
 */
export function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export interface RuleInputValue {
  name: string;
  /** Raw value exactly as it came from the project data. */
  raw: unknown;
  unit?: string;
  /** Value after unit conversion, or null when it could not be normalized. */
  normalized: number | null;
  normalizedUnit?: string;
}

/** Build a normalized length input (feet) from raw project data. */
export function lengthInput(name: string, raw: unknown, unit: LengthUnit = "ft"): RuleInputValue {
  return { name, raw, unit, normalized: toFeet(raw, unit), normalizedUnit: "ft" };
}

/** Build a normalized scalar input (no conversion). */
export function scalarInput(name: string, raw: unknown, unit?: string): RuleInputValue {
  return { name, raw, unit, normalized: toFiniteNumber(raw), normalizedUnit: unit };
}

export interface RuleEvaluation {
  ruleId: string;
  nescReference: string;
  title: string;
  component: string;
  inputs: RuleInputValue[];
  missingInputs: string[];
  formula?: string;
  calculatedValue?: number;
  calculatedUnit?: string;
  requiredValue?: number;
  requiredUnit?: string;
  operator?: ComparisonOperator;
  /** calculated - required, in the calculated unit. Undefined when unknown. */
  margin?: number;
  status: ComplianceStatus;
  reason: string;
  recommendation?: string;
  autoFixable: boolean;
  evaluatedAt: string;
  engineVersion: string;
}

/** Exact comparison, no rounding, no tolerance. */
export function compare(left: number, operator: ComparisonOperator, right: number): boolean {
  switch (operator) {
    case ">=": return left >= right;
    case ">": return left > right;
    case "<=": return left <= right;
    case "<": return left < right;
    case "==": return left === right;
  }
}

export function operatorText(operator: ComparisonOperator): string {
  return operator === ">=" ? "at least"
    : operator === ">" ? "greater than"
    : operator === "<=" ? "at most"
    : operator === "<" ? "less than"
    : "exactly";
}

export interface NumericRuleSpec {
  ruleId: string;
  nescReference: string;
  title: string;
  component: string;
  inputs: RuleInputValue[];
  formula: string;
  /** Runs only when every input normalized successfully. May return null. */
  calculate: (values: Record<string, number>) => number | null;
  /** Codified NESC requirement. `null` means "not codified" → NEEDS REVIEW. */
  required: number | null;
  operator: ComparisonOperator;
  unit: string;
  /**
   * Optional caution band expressed in the calculated unit. A compliant result
   * within this distance of the limit is reported as WARN, never as FAIL.
   */
  warnBand?: number;
  recommendation?: (ctx: { calculated: number; required: number; margin: number }) => string;
  autoFixable?: boolean;
  /** Human label used in messages, e.g. "Ground clearance". */
  quantityLabel?: string;
}

/**
 * Central evaluator. Every numeric NESC rule goes through this function so
 * that missing-data, NaN and not-codified handling can never diverge per rule.
 */
export function evaluateNumericRule(spec: NumericRuleSpec): RuleEvaluation {
  const base = {
    ruleId: spec.ruleId,
    nescReference: spec.nescReference,
    title: spec.title,
    component: spec.component,
    inputs: spec.inputs,
    formula: spec.formula,
    operator: spec.operator,
    calculatedUnit: spec.unit,
    requiredUnit: spec.unit,
    autoFixable: spec.autoFixable ?? false,
    evaluatedAt: new Date().toISOString(),
    engineVersion: NESC_ENGINE_VERSION,
  };

  const missingInputs = spec.inputs.filter((i) => i.normalized === null).map((i) => i.name);
  if (missingInputs.length > 0) {
    return {
      ...base,
      missingInputs,
      status: "needs_review",
      reason: `Cannot evaluate ${spec.nescReference}: missing or invalid input(s) — ${missingInputs.join(", ")}. Compliance is undetermined.`,
      recommendation: `Provide ${missingInputs.join(", ")} on the project data, then re-run the analysis.`,
    };
  }

  const values: Record<string, number> = {};
  for (const i of spec.inputs) values[i.name] = i.normalized as number;

  let calculated: number | null;
  try {
    calculated = spec.calculate(values);
  } catch (err) {
    return {
      ...base,
      missingInputs: [],
      status: "needs_review",
      reason: `Calculation error while evaluating ${spec.nescReference}: ${(err as Error).message}. Compliance is undetermined.`,
    };
  }

  if (calculated === null || !Number.isFinite(calculated)) {
    return {
      ...base,
      missingInputs: [],
      status: "needs_review",
      reason: `Calculation for ${spec.nescReference} produced a non-finite result (${String(calculated)}). Compliance is undetermined.`,
    };
  }

  if (spec.required === null || !Number.isFinite(spec.required)) {
    return {
      ...base,
      missingInputs: [],
      calculatedValue: calculated,
      status: "needs_review",
      reason: `${spec.nescReference} requirement is not codified for this configuration. Calculated ${spec.quantityLabel ?? "value"} = ${calculated.toFixed(4)} ${spec.unit}; manual engineering review required.`,
    };
  }

  const required = spec.required;
  const margin = calculated - required;
  const satisfied = compare(calculated, spec.operator, required);
  const label = spec.quantityLabel ?? "Value";

  if (!satisfied) {
    return {
      ...base,
      missingInputs: [],
      calculatedValue: calculated,
      requiredValue: required,
      margin,
      status: "fail",
      reason: `${label} ${calculated.toFixed(4)} ${spec.unit} does not satisfy ${spec.nescReference} requirement of ${operatorText(spec.operator)} ${required.toFixed(4)} ${spec.unit} (deficit ${Math.abs(margin).toFixed(4)} ${spec.unit}).`,
      recommendation: spec.recommendation?.({ calculated, required, margin }),
    };
  }

  // Compliant. Optionally downgrade to a caution (never to FAIL).
  const withinCaution =
    spec.warnBand !== undefined &&
    Math.abs(margin) < spec.warnBand;

  return {
    ...base,
    missingInputs: [],
    calculatedValue: calculated,
    requiredValue: required,
    margin,
    status: withinCaution ? "warn" : "pass",
    reason: withinCaution
      ? `${label} ${calculated.toFixed(4)} ${spec.unit} satisfies ${spec.nescReference} (${operatorText(spec.operator)} ${required.toFixed(4)} ${spec.unit}) but only by ${Math.abs(margin).toFixed(4)} ${spec.unit} — within the caution band of ${spec.warnBand!.toFixed(4)} ${spec.unit}.`
      : `${label} ${calculated.toFixed(4)} ${spec.unit} satisfies ${spec.nescReference} requirement of ${operatorText(spec.operator)} ${required.toFixed(4)} ${spec.unit} (margin ${margin.toFixed(4)} ${spec.unit}).`,
    recommendation: withinCaution ? spec.recommendation?.({ calculated, required, margin }) : undefined,
  };
}

/** Build a NEEDS REVIEW evaluation for non-numeric / structural gaps. */
export function needsReview(
  args: Pick<RuleEvaluation, "ruleId" | "nescReference" | "title" | "component" | "reason"> &
    Partial<Pick<RuleEvaluation, "inputs" | "missingInputs" | "recommendation">>,
): RuleEvaluation {
  return {
    inputs: [],
    missingInputs: [],
    autoFixable: false,
    ...args,
    status: "needs_review",
    evaluatedAt: new Date().toISOString(),
    engineVersion: NESC_ENGINE_VERSION,
  };
}

/** Build a qualitative (non-numeric) evaluation with an explicit status. */
export function qualitative(
  args: Pick<RuleEvaluation, "ruleId" | "nescReference" | "title" | "component" | "reason" | "status"> &
    Partial<Pick<RuleEvaluation, "inputs" | "missingInputs" | "recommendation" | "autoFixable">>,
): RuleEvaluation {
  return {
    inputs: [],
    missingInputs: [],
    autoFixable: false,
    ...args,
    evaluatedAt: new Date().toISOString(),
    engineVersion: NESC_ENGINE_VERSION,
  };
}

export interface ComplianceSummary {
  /** True only when at least one rule was evaluated and none failed or is undetermined. */
  pass: boolean;
  total: number;
  passes: number;
  fails: number;
  warns: number;
  needsReview: number;
}

export function summarizeEvaluations(evals: RuleEvaluation[]): ComplianceSummary {
  const passes = evals.filter((e) => e.status === "pass").length;
  const fails = evals.filter((e) => e.status === "fail").length;
  const warns = evals.filter((e) => e.status === "warn").length;
  const review = evals.filter((e) => e.status === "needs_review").length;
  return {
    pass: evals.length > 0 && fails === 0 && review === 0,
    total: evals.length,
    passes,
    fails,
    warns,
    needsReview: review,
  };
}
