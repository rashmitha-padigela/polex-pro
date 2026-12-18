// NESC 2023 + IKE PoleForeman engineering rules for the Pole Designer.
//
// This engine encodes the rules and tables from:
//   * NESC 2017 Table 232-1 (ground clearances)
//   * NESC 2017 Table 234-1 / 234E1 (building & pool clearances)
//   * NESC Rule 250B / 250C / 250D loading districts (ice, wind, temperature)
//   * NESC Section 26 construction grades B, C, N (load & strength factors)
//   * IKE PoleForeman User Guide: soil classification (Good / Average / Poor),
//     analysis loading thresholds (0-89% green, 90-99% yellow, ≥100% red),
//     default pole setting depth (10% of pole length + 2 ft),
//     and concurrent wind analysis (250B / 250C / 250D in one pass).
//
// It is not a substitute for professional engineering software.

import {
  evaluateNumericRule, needsReview, qualitative, scalarInput, toFiniteNumber,
  type RuleEvaluation,
} from "@/lib/nesc/evaluation";

export type Severity = "pass" | "warn" | "fail" | "needs_review";

export interface Finding {
  id: string;
  component: string;
  severity: Severity;
  rule: string; // NESC rule reference
  message: string;
  recommendation?: string;
  autoFixable: boolean;
  /** Full structured evaluation this finding was derived from. */
  evaluation?: RuleEvaluation;
}


// ---------------------------------------------------------------------------
// NESC 250 Loading Districts (Rule 250B — combined ice + wind)
// Source: NESC Table 250-1 + IKE PoleForeman User Guide §02 Step 4.
// ---------------------------------------------------------------------------
export type NescDistrictId = "heavy" | "medium" | "light" | "warm_islands";
export interface NescDistrict {
  id: NescDistrictId;
  label: string;
  radialIce_in: number;
  wind_psf: number;
  temperature_F: number;
  kConstant_lbft: number; // NESC constant K added to resultant per unit length
}
export const NESC_LOADING_DISTRICTS: Record<NescDistrictId, NescDistrict> = {
  heavy:        { id: "heavy",        label: "Heavy",        radialIce_in: 0.50, wind_psf: 4, temperature_F:  0,  kConstant_lbft: 0.30 },
  medium:       { id: "medium",       label: "Medium",       radialIce_in: 0.25, wind_psf: 4, temperature_F: 15,  kConstant_lbft: 0.20 },
  light:        { id: "light",        label: "Light",        radialIce_in: 0.00, wind_psf: 9, temperature_F: 30,  kConstant_lbft: 0.05 },
  warm_islands: { id: "warm_islands", label: "Warm Islands", radialIce_in: 0.00, wind_psf: 9, temperature_F: 50,  kConstant_lbft: 0.05 },
};

// Rule 250C (extreme wind) and 250D (extreme ice + concurrent wind)
// summary values used for the Concurrent Wind Analysis feature.
export interface NescExtremeRule {
  rule: "250B" | "250C" | "250D";
  temperature_F: number;
  wind_psf: number;
  wind_mph: number;
  radialIce_in: number;
}
export const NESC_CONCURRENT_RULES: NescExtremeRule[] = [
  { rule: "250B", temperature_F: 30, wind_psf: 9.0, wind_mph: 59, radialIce_in: 0.00 },
  { rule: "250C", temperature_F: 60, wind_psf: 4.0, wind_mph: 40, radialIce_in: 0.00 },
  { rule: "250D", temperature_F: 15, wind_psf: 2.3, wind_mph: 30, radialIce_in: 0.75 },
];

// ---------------------------------------------------------------------------
// NESC Section 26 Construction Grades — load & strength factors
// Source: NESC 2017 Tables 253-1 and 261-1A (wood, Grade B/C/N).
// ---------------------------------------------------------------------------
export type ConstructionGrade = "B" | "C" | "N";
export interface ConstructionGradeSpec {
  id: ConstructionGrade;
  label: string;
  // NESC Rule 253 load factor applied to transverse wind on wire.
  windLoadFactor: number;
  // NESC Rule 253 load factor applied to vertical (weight, ice).
  verticalLoadFactor: number;
  // NESC Rule 261 strength factor for wood poles / crossarms.
  woodStrengthFactor: number;
}
export const NESC_CONSTRUCTION_GRADES: Record<ConstructionGrade, ConstructionGradeSpec> = {
  B: { id: "B", label: "Grade B — Crossing",  windLoadFactor: 2.50, verticalLoadFactor: 1.50, woodStrengthFactor: 0.65 },
  C: { id: "C", label: "Grade C — Standard",  windLoadFactor: 2.20, verticalLoadFactor: 1.50, woodStrengthFactor: 0.85 },
  N: { id: "N", label: "Grade N — Minimum",   windLoadFactor: 1.00, verticalLoadFactor: 1.00, woodStrengthFactor: 1.00 },
};

// ---------------------------------------------------------------------------
// Pole soil classification — IKE PoleForeman §02 Step 3.
// Multiplier is applied to the pole/anchor foundation lateral capacity.
// ---------------------------------------------------------------------------
export type SoilClass = "good" | "average" | "poor" | "unknown";
export const SOIL_CLASSIFICATIONS: Record<SoilClass, { label: string; capacityMultiplier: number; note: string }> = {
  good:    { label: "Good",    capacityMultiplier: 1.20, note: "Dense sand, gravel, or hard clay." },
  average: { label: "Average", capacityMultiplier: 1.00, note: "Firm clay, compact silt (default)." },
  poor:    { label: "Poor",    capacityMultiplier: 0.65, note: "Soft clay, loose sand, organic silt." },
  unknown: { label: "Unknown", capacityMultiplier: 0.00, note: "Foundation stability analysis skipped." },
};

// Default pole setting depth — IKE PoleForeman recommendation:
// 10% of pole length + 2 ft, rounded to 0.5 ft.
export function defaultSettingDepth_ft(poleLength_ft: number): number {
  return Math.round(((poleLength_ft * 0.10) + 2) * 2) / 2;
}

// Loading percentage thresholds from PoleForeman results panel.
export const LOADING_THRESHOLDS = { pass: 89, caution: 99 } as const;
export function loadingStatus(pct: number): Severity {
  // A non-finite utilization means the inputs were incomplete — never PASS it.
  if (!Number.isFinite(pct)) return "needs_review";
  if (pct >= 100) return "fail";
  if (pct >= 90) return "warn";
  return "pass";
}


// ---------------------------------------------------------------------------
// NESC 2017 Table 232-1 — vertical clearance at largest vertical sag (ft).
//
// Source: PLS-CADD clearance analysis chart, NESC (2017) values with rule
// references. Columns are voltage classes; the same column also governs the
// neutral / communication / grounded span guy / TPX conductors of that system.
// A row whose code value is "Table 242-1" (water, fields/orchards) or that
// depends on an unknown quantity (oversized vehicles = X + adder) is NOT
// codified here and yields null → NEEDS REVIEW.
// ---------------------------------------------------------------------------
export type ClearanceSurface =
  | "railroad"
  | "road_truck"
  | "residential_drive"
  | "water_no_sail"
  | "fields"
  | "pedestrian"
  | "oversize_vehicle";

export type ConductorGrade =
  | "communication"
  | "neutral"
  | "grounded_guy"
  | "triplex"
  | "primary_12_5"
  | "primary_25"
  | "primary_35";

/** Voltage-class column of Table 232-1. */
export type VoltageClass = "v12_5" | "v25" | "v35";

/** Non-energized classes travel with the 7.2/12.5 kV column per Table 232-1. */
const GRADE_COLUMN: Record<ConductorGrade, VoltageClass> = {
  communication: "v12_5",
  neutral: "v12_5",
  grounded_guy: "v12_5",
  triplex: "v12_5",
  primary_12_5: "v12_5",
  primary_25: "v25",
  primary_35: "v35",
};

/** Table 232-1 by surface × voltage class. null = not codified in the table. */
export const NESC_2017_TABLE_232_1_BY_CLASS: Record<
  ClearanceSurface,
  Record<VoltageClass, number | null>
> = {
  // Railroads (railroad company may require greater clearance).
  railroad:          { v12_5: 23.5, v25: 24.0, v35: 26.5 },
  // Roads used by vehicles over 8 ft high or riders on horseback.
  road_truck:        { v12_5: 18.5, v25: 18.5, v35: 18.5 },
  // Over other areas subject to truck traffic (not roads).
  residential_drive: { v12_5: 14.0, v25: 14.5, v35: 17.0 },
  // Water — no sailboats: governed by Table 242-1, not codified here.
  water_no_sail:     { v12_5: null, v25: null, v35: null },
  // Over fields, orchards, forest: governed by Table 242-1.
  fields:            { v12_5: null, v25: null, v35: null },
  // Pedestrians only (not normally used by trucks or riders on horseback).
  pedestrian:        { v12_5: 15.5, v25: 16.0, v35: 18.5 },
  // Oversized vehicles > 14 ft: X + adder where X is the known vehicle height.
  oversize_vehicle:  { v12_5: null, v25: null, v35: null },
};

/** Oversized-vehicle adders (ft) applied to the known vehicle height X. */
export const NESC_2017_OVERSIZE_VEHICLE_ADDER_FT: Record<VoltageClass, number> = {
  v12_5: 1.5, v25: 2.0, v35: 4.5,
};

/** Legacy shape: Table 232-1 expanded per conductor grade. */
export const NESC_2017_TABLE_232_1: Record<
  ClearanceSurface,
  Partial<Record<ConductorGrade, number>>
> = Object.fromEntries(
  (Object.keys(NESC_2017_TABLE_232_1_BY_CLASS) as ClearanceSurface[]).map((surface) => {
    const row: Partial<Record<ConductorGrade, number>> = {};
    for (const g of Object.keys(GRADE_COLUMN) as ConductorGrade[]) {
      const v = NESC_2017_TABLE_232_1_BY_CLASS[surface][GRADE_COLUMN[g]];
      if (v !== null) row[g] = v;
    }
    return [surface, row];
  }),
) as Record<ClearanceSurface, Partial<Record<ConductorGrade, number>>>;

// Rule 234C — clearance over or near buildings (ft), by voltage class.
export const NESC_2017_RULE_234C_BUILDINGS: Record<
  "roof_accessible" | "roof_non_accessible" | "walls" | "accessible_areas",
  Record<VoltageClass, number>
> = {
  roof_accessible:     { v12_5: 11.0, v25: 13.5, v35: 13.5 },
  roof_non_accessible: { v12_5: 3.0,  v25: 4.5,  v35: 5.0  },
  walls:               { v12_5: 3.0,  v25: 4.5,  v35: 5.0  },
  accessible_areas:    { v12_5: 7.5,  v25: 7.5,  v35: 12.5 },
};

// Rule 234E1 — vertical clearance over swimming pools (ft).
export const NESC_2017_RULE_234E1_POOL: Record<VoltageClass, number> = {
  v12_5: 22.0, v25: 22.5, v35: 25.0,
};

// Rule 234F2 — grain bins loaded by portable auger. If the probe/filling
// height B > 12 ft: required = B + 18 ft, or 2.5 × B, 30 ft minimum.
export const NESC_2017_RULE_234F2_GRAIN_BIN = {
  minimum_ft: 30,
  offset_ft: 18,
  multiplier: 2.5,
  appliesAboveB_ft: 12,
} as const;

// Rule 233 — crossing clearances (power/communication line crossings) are
// taken from Table 232-1 (vertical clearance) per the code.

// Section 9 — 120/240 V triplex service drops, worst-case final sag
// (32 °F with ice, or 120 °F). Reference: NESC Table 232-1 & footnotes.
export const NESC_2017_SERVICE_DROP_GROUND_FT: Record<string, number> = {
  crossing_driveways_parking_alleys: 16,
  crossing_roads_truck_accessible: 16,
  vehicles_over_8ft_or_horseback: 16,
  residential_driveway_no_trucks: 12,
  service_to_non_residential_building: 16,
  service_to_residential_pedestrian_only: 10,
  service_or_meter_pole_pedestrian_only: 12,
  readily_accessible_deck: 10,
};

// Legacy aliases kept for existing callers.
export const NESC_2017_TABLE_234_1_ROOF_ACCESSIBLE: Partial<Record<ConductorGrade, number>> = {
  neutral: 11.0, triplex: 11.0, primary_12_5: 11.0, primary_25: 13.5, primary_35: 13.5,
};
export const NESC_2017_TABLE_234E1_POOL: Partial<Record<ConductorGrade, number>> = {
  neutral: 22.0, triplex: 22.0, primary_12_5: 22.0, primary_25: 22.5, primary_35: 25.0,
};

// ---------------------------------------------------------------------------
// Grade + requirement lookups.
//
// These return `null` when the NESC tables do not codify a value for the
// given configuration. Callers MUST translate `null` into NEEDS REVIEW — the
// previous `?? 15` / `?? 2.5` fallbacks silently invented a requirement and
// were a source of false PASS results.
// ---------------------------------------------------------------------------
export function gradeFromConductor(
  type: string,
  voltage_kV: number | null | undefined,
): ConductorGrade | null {
  const t = String(type ?? "").trim().toLowerCase();
  if (t === "communication" || t === "comm") return "communication";
  if (t === "neutral") return "neutral";
  if (t === "guy" || t === "grounded_guy") return "grounded_guy";

  const v = toFiniteNumber(voltage_kV);
  if (t === "secondary" || t === "triplex") {
    // Secondary/triplex is by definition ≤ 750 V. A higher stated voltage is a
    // contradictory input and must not be graded silently.
    if (v !== null && v > 0.75) return null;
    return "triplex";
  }
  // Only the modelled energized classes are graded by voltage. An unrecognized
  // class label is NOT assumed to be a primary conductor.
  if (t !== "primary" && t !== "transmission") return null;
  // Primary / transmission require a voltage to select the Table 232-1 row.
  if (v === null) return null;

  if (v <= 0.75) return "triplex";
  if (v <= 15) return "primary_12_5";
  if (v <= 26) return "primary_25";
  if (v <= 50) return "primary_35";
  return null; // above the codified table range
}

/** NESC Table 232-1 minimum, or null when not codified. */
export function requiredGroundClearance(
  conductorType: string,
  voltage_kV: number | null | undefined,
  surface: ClearanceSurface = "road_truck",
): number | null {
  const grade = gradeFromConductor(conductorType, voltage_kV);
  if (!grade) return null;
  const row = NESC_2017_TABLE_232_1_BY_CLASS[surface];
  if (!row) return null;
  const v = row[GRADE_COLUMN[grade]];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

// NESC Rule 235 — clearances on the same structure (Table 235-5 / Rule 235C).
// Digitized from the reference chart in INCHES, converted to feet below.
export const NESC_2017_RULE_235_SAME_STRUCTURE_IN: Record<string, { in: number; ref: string }> = {
  "primary|primary":              { in: 12, ref: "Rule 235C1 (phase to phase, 7.2–35 kV)" },
  "neutral|primary":              { in: 12, ref: "Rule 235C2B (phase to multi-grounded neutral)" },
  "grounded_guy|primary":         { in: 6,  ref: "Table 235-6 (phase to grounded guy)" },
  "communication|primary":        { in: 40, ref: "Rule 235C4 & 238E (phase to communication cable)" },
  "communication|neutral":        { in: 12, ref: "Rule 235C2B (neutral to communication, mid-span)" },
  "communication|secondary":      { in: 30, ref: "Rule 235C2B (secondary to communication, mid-span)" },
  "neutral|neutral":              { in: 12, ref: "Rule 235C2B (neutral to neutral)" },
  "communication|grounded_guy":   { in: 6,  ref: "Rule 92C/97G (bonded grounded guy)" },
  "communication|communication":  { in: 12, ref: "Rule 235C2B" },
  "neutral|secondary":            { in: 12, ref: "Rule 235C2B" },
  "primary|secondary":            { in: 12, ref: "Rule 235C1" },
  "secondary|secondary":          { in: 12, ref: "Rule 235C2B" },
  "grounded_guy|neutral":         { in: 6,  ref: "Table 235-6" },
  "grounded_guy|secondary":       { in: 6,  ref: "Table 235-6" },
  "grounded_guy|grounded_guy":    { in: 6,  ref: "Table 235-6" },
  // Transmission (> 35 kV) is outside the digitized table rows.
  "primary|transmission":         { in: 60, ref: "Rule 235C1 (extrapolated for > 35 kV)" },
  "neutral|transmission":         { in: 60, ref: "Rule 235C2B (extrapolated for > 35 kV)" },
  "communication|transmission":   { in: 72, ref: "Rule 235C4 & 238E (extrapolated for > 35 kV)" },
  "secondary|transmission":       { in: 60, ref: "Rule 235C1 (extrapolated for > 35 kV)" },
  "grounded_guy|transmission":    { in: 60, ref: "Table 235-6 (extrapolated for > 35 kV)" },
  "transmission|transmission":    { in: 60, ref: "Rule 235C1 (extrapolated for > 35 kV)" },
};

/** Communication worker safety zone (supply vs communication space), Rule 238E. */
export const NESC_2017_WORKER_SAFETY_ZONE_IN = 40;

const WIRE_WIRE_SEPARATION_FT: Record<string, number> = Object.fromEntries(
  Object.entries(NESC_2017_RULE_235_SAME_STRUCTURE_IN).map(([k, v]) => [k, v.in / 12]),
);

/** NESC 235 separation minimum between two conductor classes (ft), or null. */
export function requiredWireWireSeparation(a: string, b: string): number | null {
  const norm = (s: string) => {
    const t = String(s ?? "").trim().toLowerCase();
    if (t === "comm") return "communication";
    if (t === "triplex") return "secondary";
    if (t === "guy") return "grounded_guy";
    return t;
  };
  const key = [norm(a), norm(b)].sort().join("|");
  const v = WIRE_WIRE_SEPARATION_FT[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}


// ---------------------------------------------------------------------------
// Analyzer input. Every project-sourced numeric is nullable: the analyzer must
// be able to tell "not provided" apart from a real value.
// ---------------------------------------------------------------------------
export interface NescConductorInput {
  id: string;
  type: string;
  voltage_kV?: number | null;
  heightFromTop?: number | null;
  sag_ft?: number | null;
  span_ft?: number | null;
}

export interface NescGuyInput {
  id: string;
  angle_deg?: number | null;
  leadLength_ft?: number | null;
  tension_lb?: number | null;
}

export interface NescInput {
  height_ft?: number | null;
  aboveGround_ft?: number | null;
  poleClass: string;
  poleType: "wood" | "concrete" | "steel" | "iron";
  attachments: Array<{
    id: string;
    kind: string;
    name: string;
    heightFromTop: number;
    props: Record<string, string | number>;
  }>;
  conductors: NescConductorInput[];
  guys: NescGuyInput[];
  loadCase: "normal" | "wind" | "ice" | "combined" | "extreme";
  /** Surface beneath the line — drives the Table 232-1 row. */
  surface?: ClearanceSurface;
  district?: NescDistrictId;
  constructionGrade?: ConstructionGrade;
  soilClass?: SoilClass;
  settingDepth_ft?: number | null;
}

export const POLE_CLASS_STRENGTH: Record<string, number> = {
  "Class 1": 4500, "Class 2": 3700, "Class 3": 3000, "Class 4": 2400,
  "Class 5": 1900, "Class 6": 1500, "Class 7": 1200, "Class 8": 900,
  "Class 9": 700, "Class 10": 500,
};

/** Class fibre-stress capacity, or null for an unknown class (no 2000 default). */
export function poleClassStrength(poleClass: string): number | null {
  const v = POLE_CLASS_STRENGTH[String(poleClass ?? "").trim()];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

// Base wind pressure by legacy load-case selector.
function baseWindPsf(loadCase: NescInput["loadCase"]): number {
  return loadCase === "extreme" ? 21
       : loadCase === "wind"    ? 12
       : loadCase === "ice"     ? 4
       : loadCase === "combined" ? 12
       : 4;
}

// Model coefficients (not project data): drag shape factor and ice density.
const DRAG_SHAPE_TRANSMISSION = 1.1;
const DRAG_SHAPE_DISTRIBUTION = 0.72;
const ICE_DENSITY_LB_FT3 = 57;
const NOMINAL_CONDUCTOR_RADIUS_FT = 0.5 / 12;

function iceLoad_lbft(radialIce_in: number): number {
  const r = radialIce_in / 12;
  if (r <= 0) return 0;
  return ICE_DENSITY_LB_FT3 * Math.PI
    * ((NOMINAL_CONDUCTOR_RADIUS_FT + r) ** 2 - NOMINAL_CONDUCTOR_RADIUS_FT ** 2);
}

/**
 * Evaluate every NESC rule for a structure.
 *
 * A rule ALWAYS produces an evaluation — there is no "no finding therefore
 * compliant" path. Rules whose inputs are missing return NEEDS REVIEW.
 */
export function evaluateStructure(input: NescInput): RuleEvaluation[] {
  const out: RuleEvaluation[] = [];
  const surface: ClearanceSurface = input.surface ?? "road_truck";
  const district = input.district ? NESC_LOADING_DISTRICTS[input.district] : null;
  const grade = input.constructionGrade ? NESC_CONSTRUCTION_GRADES[input.constructionGrade] : null;
  const soil = input.soilClass ? SOIL_CLASSIFICATIONS[input.soilClass] : null;
  const above = toFiniteNumber(input.aboveGround_ft);

  // -- Rule 232: ground clearance at the point of maximum sag ---------------
  if (input.conductors.length === 0) {
    out.push(needsReview({
      ruleId: "232-none",
      nescReference: "NESC 232, Table 232-1",
      title: "Ground clearance",
      component: "Conductors",
      reason: "No conductors are modelled on this structure, so ground clearance cannot be verified.",
      recommendation: "Add the conductor attachments before relying on this analysis.",
    }));
  }
  for (const c of input.conductors) {
    const req = requiredGroundClearance(c.type, c.voltage_kV, surface);
    const inputs = [
      scalarInput("aboveGround_ft", input.aboveGround_ft, "ft"),
      scalarInput("heightFromTop_ft", c.heightFromTop, "ft"),
      scalarInput("sag_ft", c.sag_ft, "ft"),
    ];
    if (req === null) {
      out.push(needsReview({
        ruleId: `gc-${c.id}`,
        nescReference: "NESC 232, Table 232-1",
        title: "Ground clearance",
        component: `Conductor ${c.type}`,
        inputs: [...inputs, scalarInput("voltage_kV", c.voltage_kV, "kV")],
        missingInputs: toFiniteNumber(c.voltage_kV) === null ? ["voltage_kV"] : [],
        reason: `No Table 232-1 clearance is codified for conductor class "${c.type}" at ${toFiniteNumber(c.voltage_kV) ?? "unspecified"} kV over ${surface}. Compliance is undetermined.`,
        recommendation: "Set a valid conductor class and voltage, or apply the requirement manually.",
      }));
      continue;
    }
    out.push(evaluateNumericRule({
      ruleId: `gc-${c.id}`,
      nescReference: "NESC 232, Table 232-1",
      title: "Ground clearance",
      component: `Conductor ${c.type}`,
      inputs,
      formula: "clearance = aboveGround_ft − heightFromTop_ft − sag_ft",
      calculate: (v) => v.aboveGround_ft - v.heightFromTop_ft - v.sag_ft,
      required: req,
      operator: ">=",
      unit: "ft",
      warnBand: 0.5,
      quantityLabel: "Ground clearance",
      autoFixable: true,
      recommendation: ({ required, calculated }) =>
        `Raise the attachment or reduce sag by ${(required - calculated).toFixed(2)} ft to reach the ${required.toFixed(2)} ft minimum.`,
    }));
  }

  // -- Rule 235: vertical separation between adjacent conductor levels ------
  const withHeights = input.conductors.filter((c) => toFiniteNumber(c.heightFromTop) !== null);
  const missingHeights = input.conductors.filter((c) => toFiniteNumber(c.heightFromTop) === null);
  for (const c of missingHeights) {
    out.push(needsReview({
      ruleId: `sep-${c.id}`,
      nescReference: "NESC 235",
      title: "Vertical separation",
      component: `Conductor ${c.type}`,
      inputs: [scalarInput("heightFromTop_ft", c.heightFromTop, "ft")],
      missingInputs: ["heightFromTop_ft"],
      reason: "Attachment height is missing, so vertical separation from adjacent conductors cannot be verified.",
      recommendation: "Set the attachment height (distance below pole top) on this conductor.",
    }));
  }
  const sorted = [...withHeights].sort(
    (a, b) => (toFiniteNumber(a.heightFromTop) as number) - (toFiniteNumber(b.heightFromTop) as number),
  );
  for (let i = 1; i < sorted.length; i++) {
    const upper = sorted[i - 1];
    const lower = sorted[i];
    const req = requiredWireWireSeparation(upper.type, lower.type);
    const inputs = [
      scalarInput("upperHeightFromTop_ft", upper.heightFromTop, "ft"),
      scalarInput("lowerHeightFromTop_ft", lower.heightFromTop, "ft"),
    ];
    if (req === null) {
      out.push(needsReview({
        ruleId: `sep-${upper.id}-${lower.id}`,
        nescReference: "NESC 235",
        title: "Vertical separation",
        component: `Conductors ${upper.type}/${lower.type}`,
        inputs,
        reason: `NESC 235 separation between classes "${upper.type}" and "${lower.type}" is not codified in this engine. Compliance is undetermined.`,
        recommendation: "Verify the separation manually against NESC Table 235-5.",
      }));
      continue;
    }
    out.push(evaluateNumericRule({
      ruleId: `sep-${upper.id}-${lower.id}`,
      nescReference: "NESC 235",
      title: "Vertical separation",
      component: `Conductors ${upper.type}/${lower.type}`,
      inputs,
      formula: "separation = lowerHeightFromTop_ft − upperHeightFromTop_ft",
      calculate: (v) => v.lowerHeightFromTop_ft - v.upperHeightFromTop_ft,
      required: req,
      operator: ">=",
      unit: "ft",
      quantityLabel: "Vertical separation",
      autoFixable: true,
      recommendation: ({ required }) => `Increase spacing between conductor levels to at least ${required.toFixed(2)} ft.`,
    }));
  }

  // -- Rule 250 + 253 + 261: pole moment utilization ------------------------
  const strengthRaw = poleClassStrength(input.poleClass);
  const spansMissing = input.conductors.filter((c) => toFiniteNumber(c.span_ft) === null).map((c) => c.id);
  const strengthInputs = [
    scalarInput("aboveGround_ft", input.aboveGround_ft, "ft"),
    scalarInput("poleStrength_lb", strengthRaw, "lb"),
  ];
  if (spansMissing.length > 0) {
    out.push(needsReview({
      ruleId: "pole-strength",
      nescReference: "NESC 261",
      title: "Pole strength utilization",
      component: `Pole (${input.poleClass})`,
      inputs: strengthInputs,
      missingInputs: spansMissing.map((id) => `span_ft[${id}]`),
      reason: `Span length is missing on ${spansMissing.length} conductor(s), so the transverse load and pole utilization cannot be calculated.`,
      recommendation: "Enter the span length for every conductor.",
    }));
  } else if (strengthRaw === null) {
    out.push(needsReview({
      ruleId: "pole-strength",
      nescReference: "NESC 261",
      title: "Pole strength utilization",
      component: `Pole (${input.poleClass || "unspecified class"})`,
      inputs: strengthInputs,
      missingInputs: ["poleStrength_lb"],
      reason: `Pole class "${input.poleClass || "(unspecified)"}" has no codified capacity in the class table, so utilization cannot be calculated.`,
      recommendation: "Select a standard ANSI pole class (Class 1–10).",
    }));
  } else {
    const windPsf = district ? district.wind_psf : baseWindPsf(input.loadCase);
    const radialIce_in = district
      ? district.radialIce_in
      : (input.loadCase === "ice" || input.loadCase === "combined" ? 0.25 : 0);
    const conductorLoad = input.conductors.reduce((sum, c) => {
      const span = toFiniteNumber(c.span_ft) as number;
      const shape = c.type === "transmission" ? DRAG_SHAPE_TRANSMISSION : DRAG_SHAPE_DISTRIBUTION;
      const dragPerFt = (windPsf * shape) / 12;
      const ice = iceLoad_lbft(radialIce_in);
      const factored = grade
        ? grade.windLoadFactor * dragPerFt + grade.verticalLoadFactor * ice * 0.1
        : dragPerFt + ice * 0.1;
      return sum + factored * span;
    }, 0);
    const strength = strengthRaw * (grade ? grade.woodStrengthFactor : 1);
    out.push(evaluateNumericRule({
      ruleId: "pole-strength",
      nescReference: "NESC 261",
      title: "Pole strength utilization",
      component: `Pole (${input.poleClass}${grade ? ` · Grade ${grade.id}` : ""})`,
      inputs: [
        ...strengthInputs,
        scalarInput("factoredLoad_lb", conductorLoad, "lb"),
        scalarInput("strengthFactor", grade ? grade.woodStrengthFactor : 1),
      ],
      formula: "utilization% = 100 × (factoredLoad_lb × aboveGround_ft) / (poleStrength_lb × strengthFactor × 3)",
      calculate: (v) => {
        const capacity = v.poleStrength_lb * v.strengthFactor * 3;
        if (capacity <= 0) return null;
        return (100 * v.factoredLoad_lb * v.aboveGround_ft) / capacity;
      },
      required: 100,
      operator: "<",
      unit: "%",
      warnBand: 10,
      quantityLabel: "Moment utilization",
      autoFixable: true,
      recommendation: () =>
        "Upgrade to a stronger pole class, add guying, or reduce span/attachment height.",
    }));
  }

  // -- Rule 264: guy lead angle --------------------------------------------
  for (const g of input.guys) {
    const e = evaluateNumericRule({
      ruleId: `guy-${g.id}`,
      nescReference: "NESC 264",
      title: "Guy lead angle",
      component: "Guy Assembly",
      inputs: [scalarInput("angle_deg", g.angle_deg, "deg")],
      formula: "angle = angle_deg",
      calculate: (v) => v.angle_deg,
      required: 30,
      operator: ">=",
      unit: "deg",
      quantityLabel: "Guy angle",
      autoFixable: true,
      recommendation: () => "Increase lead length or lower the guy attachment (45° is ideal).",
    });
    // Below 30° is a recommended-practice violation, not a code minimum.
    out.push(e.status === "fail" ? { ...e, status: "warn" as const } : e);
  }

  // -- Rule 235: attachment mounting collisions -----------------------------
  const bySide = new Map<string, typeof input.attachments>();
  for (const a of input.attachments) {
    if (a.kind === "conductor" || a.kind === "guy") continue;
    if (toFiniteNumber(a.heightFromTop) === null) continue;
    const side = String(a.props?.mountSide ?? "-");
    const key = `${side}:${Math.round(a.heightFromTop * 2) / 2}`;
    const arr = bySide.get(key) ?? [];
    arr.push(a);
    bySide.set(key, arr);
  }
  const collisions = [...bySide.entries()].filter(([, list]) => list.length > 1);
  for (const [key, list] of collisions) {
    out.push(qualitative({
      ruleId: `collide-${key}`,
      nescReference: "NESC 235",
      title: "Attachment interference",
      component: list.map((l) => l.name).join(" + "),
      status: "warn",
      reason: `Multiple attachments occupy the same mounting position (${key}).`,
      recommendation: "Shift one attachment vertically by at least 1 ft.",
      autoFixable: true,
    }));
  }
  if (collisions.length === 0) {
    out.push(qualitative({
      ruleId: "collide-none",
      nescReference: "NESC 235",
      title: "Attachment interference",
      component: "Attachments",
      status: "pass",
      reason: `No two non-conductor attachments share a mounting side and height (${bySide.size} position(s) checked).`,
    }));
  }

  // -- Foundation: setting depth -------------------------------------------
  const poleLen = toFiniteNumber(input.height_ft);
  const depth = toFiniteNumber(input.settingDepth_ft);
  if (poleLen === null || depth === null) {
    out.push(needsReview({
      ruleId: "setting-depth",
      nescReference: "NESC 261 · Foundation",
      title: "Pole setting depth",
      component: "Pole Foundation",
      inputs: [scalarInput("poleLength_ft", input.height_ft, "ft"), scalarInput("settingDepth_ft", input.settingDepth_ft, "ft")],
      missingInputs: [
        ...(poleLen === null ? ["poleLength_ft"] : []),
        ...(depth === null ? ["settingDepth_ft"] : []),
      ],
      reason: "Pole length and/or setting depth is missing, so embedment cannot be verified.",
      recommendation: "Enter the pole length and the embedded depth.",
    }));
  } else {
    const rec = defaultSettingDepth_ft(poleLen);
    const e = evaluateNumericRule({
      ruleId: "setting-depth",
      nescReference: "NESC 261 · Foundation",
      title: "Pole setting depth",
      component: "Pole Foundation",
      inputs: [scalarInput("settingDepth_ft", depth, "ft"), scalarInput("poleLength_ft", poleLen, "ft")],
      formula: "recommended = round((0.10 × poleLength_ft + 2) × 2) / 2; check settingDepth_ft ≥ recommended",
      calculate: (v) => v.settingDepth_ft,
      required: rec,
      operator: ">=",
      unit: "ft",
      quantityLabel: "Setting depth",
      autoFixable: true,
      recommendation: () => `Increase embedment to at least ${rec.toFixed(2)} ft (10% of length + 2 ft).`,
    });
    out.push(e.status === "fail" ? { ...e, status: "warn" as const } : e);
  }

  // -- Foundation: soil overturning ----------------------------------------
  if (!soil || input.soilClass === "unknown" || soil.capacityMultiplier <= 0) {
    out.push(needsReview({
      ruleId: "soil-stability",
      nescReference: "NESC 261 · Soil",
      title: "Foundation stability",
      component: "Pole Foundation",
      missingInputs: ["soilClass"],
      reason: "Soil classification is not selected, so foundation overturning cannot be evaluated.",
      recommendation: "Select Good / Average / Poor soil to enable the stability check.",
    }));
  } else if (poleLen === null || depth === null || strengthRaw === null || above === null || spansMissing.length > 0) {
    out.push(needsReview({
      ruleId: "soil-stability",
      nescReference: "NESC 261 · Soil",
      title: "Foundation stability",
      component: `Foundation (${soil.label} soil)`,
      missingInputs: [
        ...(poleLen === null ? ["poleLength_ft"] : []),
        ...(depth === null ? ["settingDepth_ft"] : []),
        ...(strengthRaw === null ? ["poleClass"] : []),
        ...(above === null ? ["aboveGround_ft"] : []),
        ...spansMissing.map((id) => `span_ft[${id}]`),
      ],
      reason: "Foundation overturning needs pole length, setting depth, pole class, height above ground and all span lengths; at least one is missing.",
      recommendation: "Complete the pole and span data, then re-run the analysis.",
    }));
  } else {
    const windPsf = district ? district.wind_psf : baseWindPsf(input.loadCase);
    const radialIce_in = district
      ? district.radialIce_in
      : (input.loadCase === "ice" || input.loadCase === "combined" ? 0.25 : 0);
    const conductorLoad = input.conductors.reduce((sum, c) => {
      const span = toFiniteNumber(c.span_ft) as number;
      const shape = c.type === "transmission" ? DRAG_SHAPE_TRANSMISSION : DRAG_SHAPE_DISTRIBUTION;
      const dragPerFt = (windPsf * shape) / 12;
      const ice = iceLoad_lbft(radialIce_in);
      const factored = grade
        ? grade.windLoadFactor * dragPerFt + grade.verticalLoadFactor * ice * 0.1
        : dragPerFt + ice * 0.1;
      return sum + factored * span;
    }, 0);
    const strength = strengthRaw * (grade ? grade.woodStrengthFactor : 1);
    const recDepth = defaultSettingDepth_ft(poleLen);
    out.push(evaluateNumericRule({
      ruleId: "soil-stability",
      nescReference: "NESC 261 · Soil",
      title: "Foundation stability",
      component: `Foundation (${soil.label} soil)`,
      inputs: [
        scalarInput("factoredMoment_lbft", conductorLoad * above, "lb·ft"),
        scalarInput("poleCapacity_lb", strength, "lb"),
        scalarInput("soilMultiplier", soil.capacityMultiplier),
        scalarInput("depthRatio", recDepth > 0 ? depth / recDepth : null),
      ],
      formula: "overturning% = 100 × factoredMoment_lbft / (poleCapacity_lb × 3 × soilMultiplier × depthRatio)",
      calculate: (v) => {
        const capacity = v.poleCapacity_lb * 3 * v.soilMultiplier * v.depthRatio;
        if (capacity <= 0) return null;
        return (100 * v.factoredMoment_lbft) / capacity;
      },
      required: 100,
      operator: "<",
      unit: "%",
      warnBand: 10,
      quantityLabel: "Foundation overturning",
      recommendation: () => "Increase setting depth, add a foundation, or confirm a better soil class by test.",
    }));
  }

  return out;
}

/** Map structured evaluations onto the legacy `Finding` shape used by the UI. */
export function findingFromEvaluation(e: RuleEvaluation): Finding {
  return {
    id: e.ruleId,
    component: e.component,
    severity: e.status,
    rule: e.nescReference,
    message: e.reason,
    recommendation: e.recommendation,
    autoFixable: e.autoFixable && (e.status === "fail" || e.status === "warn"),
    evaluation: e,
  };
}

export function analyze(input: NescInput): Finding[] {
  return evaluateStructure(input).map(findingFromEvaluation);
}

export function summarize(findings: Finding[]): {
  pass: boolean; fails: number; warns: number; needsReview: number; passes: number; total: number;
} {
  const fails = findings.filter((f) => f.severity === "fail").length;
  const warns = findings.filter((f) => f.severity === "warn").length;
  const needsReview = findings.filter((f) => f.severity === "needs_review").length;
  const passes = findings.filter((f) => f.severity === "pass").length;
  // A structure is only compliant when every rule was evaluated and none
  // failed. Undetermined rules can never be reported as an overall PASS.
  return { pass: findings.length > 0 && fails === 0 && needsReview === 0, fails, warns, needsReview, passes, total: findings.length };
}

// ---------------------------------------------------------------------------
// Concurrent Wind Analysis — runs 250B / 250C / 250D in one pass, matching
// the IKE PoleForeman "Analyze Structure" concatenated report.
// ---------------------------------------------------------------------------
export interface ConcurrentRow {
  rule: NescExtremeRule["rule"];
  temp_F: number;
  wind: string;
  ice_in: number;
  /** null = undeterminable from the available project data. */
  poleH_pct: number | null;
  poleV_pct: number | null;
  framings_pct: number | null;
  guying_pct: number | null;
  status: Severity;
  note?: string;
}


export function analyzeConcurrent(input: NescInput): ConcurrentRow[] {
  const strengthRaw = poleClassStrength(input.poleClass);
  const above = toFiniteNumber(input.aboveGround_ft);
  const spansOk = input.conductors.length > 0
    && input.conductors.every((c) => toFiniteNumber(c.span_ft) !== null);
  // Without a codified pole class, a height and every span, the utilization is
  // unknown — report NEEDS REVIEW rather than a fabricated percentage.
  const determinate = strengthRaw !== null && above !== null && spansOk;
  const strength = (strengthRaw ?? 0)
    * (input.constructionGrade ? NESC_CONSTRUCTION_GRADES[input.constructionGrade].woodStrengthFactor : 1);

  return NESC_CONCURRENT_RULES.map((rule) => {
    if (!determinate) {
      return {
        rule: rule.rule,
        temp_F: rule.temperature_F,
        wind: `${rule.wind_psf.toFixed(1)} psf / ${rule.wind_mph} mph`,
        ice_in: rule.radialIce_in,
        poleH_pct: null, poleV_pct: null, framings_pct: null, guying_pct: null,
        status: "needs_review" as Severity,
        note: strengthRaw === null
          ? `Pole class "${input.poleClass || "(unspecified)"}" is not in the class-strength table.`
          : above === null ? "Height above ground is missing."
          : "Span length is missing on one or more conductors.",
      };
    }
    const ice = iceLoad_lbft(rule.radialIce_in);
    const horiz = input.conductors.reduce((sum, c) => {
      const shape = c.type === "transmission" ? DRAG_SHAPE_TRANSMISSION : DRAG_SHAPE_DISTRIBUTION;
      return sum + ((rule.wind_psf * shape) / 12) * (toFiniteNumber(c.span_ft) as number);
    }, 0);
    const vert = input.conductors.reduce(
      (sum, c) => sum + (ice + 0.4) * (toFiniteNumber(c.span_ft) as number), 0);

    // Percentages are computed unrounded, compared unrounded, and rounded only
    // for display — rounding before the comparison could flip a FAIL to a PASS.
    const poleH = (horiz * (above as number)) / (strength * 3) * 100;
    const poleV = (vert * (above as number)) / (strength * 6) * 100;
    const framings = Math.max(poleH, poleV) * 0.85;
    const guyTensions = input.guys.map((g) => toFiniteNumber(g.tension_lb));
    const guyingTension = guyTensions.reduce<number>((s, t) => s + (t ?? 0), 0);
    const guyingUnknown = input.guys.length > 0 && guyTensions.some((t) => t === null);
    const guying = input.guys.length === 0 || guyingTension <= 0
      ? 0
      : (horiz * 2 + vert * 0.5) / guyingTension * 100;
    const overall = Math.max(poleH, poleV, framings, guying);
    return {
      rule: rule.rule,
      temp_F: rule.temperature_F,
      wind: `${rule.wind_psf.toFixed(1)} psf / ${rule.wind_mph} mph`,
      ice_in: rule.radialIce_in,
      poleH_pct: Math.round(poleH),
      poleV_pct: Math.round(poleV),
      framings_pct: Math.round(framings),
      guying_pct: guyingUnknown ? null : Math.round(guying),
      status: guyingUnknown ? ("needs_review" as Severity) : loadingStatus(overall),
      ...(guyingUnknown ? { note: "Guy tension is missing on one or more guys." } : {}),
    };
  });
}

