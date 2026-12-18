// NESC 2023 load-case module: district (area) driven loading, automatic
// conductor temperature selection, and automatic sag / tension calculation.
//
// Rules and tables encoded here
// -----------------------------------------------------------------------
// * Rule 250B + Table 250-1 — Combined ice and wind district loading:
//     District | Radial ice (in) | Wind (psf) | Temperature (F) | K (lb/ft)
//     Heavy    | 0.50            | 4          |   0             | 0.30
//     Medium   | 0.25            | 4          | +15             | 0.20
//     Light    | 0.00            | 9          | +30             | 0.05
//   (Warm Islands is a Light-class variant at +50 F, retained for reference.)
// * Rule 250B loading map — Figure 250-1 district boundaries (CONUS bands,
//   Alaska = Heavy, Hawaii / Caribbean = Warm Islands / Light).
// * Rule 250C / 250D — extreme wind and extreme ice-with-concurrent-wind,
//   reported alongside the district case for reference.
// * Rule 232 / Table 232-1 — clearances are checked at the *final sag*
//   condition: the greater of 120 F (49 C) conductor temperature or the
//   maximum operating temperature, with no wind or ice. That is the
//   temperature the auto-sag engine uses for the clearance sag.
// * Rule 261H — conductor tension limits used as the design ceiling:
//     60% RTS under the Rule 250B district load,
//     33.3% initial and 25% final at the district temperature, no load.
//
// Mechanical relations
// -----------------------------------------------------------------------
//   Ice weight        w_i = 1.244 * t * (d + t)            lb/ft  (57 lb/ft^3)
//   Wind load         F_w = p * (d + 2t) / 12              lb/ft
//   Resultant         w_r = sqrt((w_c + w_i)^2 + F_w^2) + K
//   Parabolic sag     D   = w * S^2 / (8 * H)
//   Change of state   H2^2 [ H2 - H1 + E*A*alpha*dT + E*A*w1^2*S^2/(24*H1^2) ]
//                       = E*A*w2^2*S^2 / 24

import { getConductorSpec, type ConductorSpec } from "@/lib/conductors";

export type LoadCaseId = "light" | "medium" | "heavy";

export interface LoadCaseSpec {
  id: LoadCaseId;
  label: string;
  /** NESC Rule 250B radial ice thickness (in). */
  radialIce_in: number;
  /** NESC Rule 250B transverse wind pressure (psf). */
  wind_psf: number;
  /** Approximate wind speed equivalent (mph) for reporting. */
  wind_mph: number;
  /** NESC Rule 250B conductor temperature for the loaded case (F). */
  temperature_F: number;
  /** NESC Table 250-1 constant K added to the resultant (lb/ft). */
  kConstant_lbft: number;
  rule: string;
}

export const NESC_2023_LOAD_CASES: Record<LoadCaseId, LoadCaseSpec> = {
  light: {
    id: "light", label: "Light", radialIce_in: 0.0, wind_psf: 9, wind_mph: 60,
    temperature_F: 30, kConstant_lbft: 0.05, rule: "NESC 2023 Rule 250B · Table 250-1",
  },
  medium: {
    id: "medium", label: "Medium", radialIce_in: 0.25, wind_psf: 4, wind_mph: 40,
    temperature_F: 15, kConstant_lbft: 0.20, rule: "NESC 2023 Rule 250B · Table 250-1",
  },
  heavy: {
    id: "heavy", label: "Heavy / High", radialIce_in: 0.50, wind_psf: 4, wind_mph: 40,
    temperature_F: 0, kConstant_lbft: 0.30, rule: "NESC 2023 Rule 250B · Table 250-1",
  },
};

export const LOAD_CASE_IDS: LoadCaseId[] = ["light", "medium", "heavy"];

/** NESC Rule 232A / 232-1: clearance sag is taken at the greater of 120 F or
 *  the maximum conductor operating temperature. */
export const NESC_CLEARANCE_TEMPERATURE_F = 120;
/** NESC Rule 250B "no load" reference for initial stringing sags. */
export const NESC_STRINGING_TEMPERATURE_F = 60;

/** Rule 261H tension ceilings, expressed as a fraction of rated strength. */
export const TENSION_LIMITS = {
  loaded: 0.60,        // under the Rule 250B district load
  initialUnloaded: 0.3333,
  finalUnloaded: 0.25,
} as const;

// ---------------------------------------------------------------------------
// Area → district (NESC Figure 250-1 approximation)
// ---------------------------------------------------------------------------
export interface AreaResolution {
  caseId: LoadCaseId;
  /** True when derived from coordinates rather than defaulted. */
  resolved: boolean;
  basis: string;
}

export function resolveLoadCaseForArea(lat?: number | null, lng?: number | null): AreaResolution {
  if (lat == null || lng == null || Number.isNaN(lat) || Number.isNaN(lng)) {
    return { caseId: "medium", resolved: false, basis: "No coordinates — NESC Medium assumed until an area is selected." };
  }
  if (lat >= 51 && lng <= -130) return { caseId: "heavy", resolved: true, basis: "Alaska — Heavy loading district (Fig 250-1)." };
  if (lat >= 18 && lat <= 23 && lng >= -161 && lng <= -154) return { caseId: "light", resolved: true, basis: "Hawaii — Warm Islands, Light loading values (Fig 250-1)." };
  if (lat >= 17 && lat <= 19 && lng >= -68 && lng <= -65) return { caseId: "light", resolved: true, basis: "Caribbean — Warm Islands, Light loading values (Fig 250-1)." };
  if (lat >= 37 && lng >= -104) return { caseId: "heavy", resolved: true, basis: "Northern / north-central US — Heavy district (Fig 250-1)." };
  if (lat >= 37) return { caseId: "medium", resolved: true, basis: "Northern Pacific / Mountain US — Medium district (Fig 250-1)." };
  if (lat >= 30 && lng >= -95) return { caseId: "medium", resolved: true, basis: "Mid-South / Southeast band — Medium district (Fig 250-1)." };
  return { caseId: "light", resolved: true, basis: "Gulf / Southwest band — Light district (Fig 250-1)." };
}

// ---------------------------------------------------------------------------
// Auto temperature
// ---------------------------------------------------------------------------
export interface AutoTemperature {
  /** Rule 250B conductor temperature for the loaded (ice/wind) case. */
  loading_F: number;
  /** Rule 232 final-sag / clearance temperature. */
  clearance_F: number;
  /** Rule 250B no-load stringing reference. */
  stringing_F: number;
  basis: string;
}

export function autoTemperature(caseId: LoadCaseId | LoadCaseSpec, maxOperating_F?: number): AutoTemperature {
  const spec = typeof caseId === "string" ? NESC_2023_LOAD_CASES[caseId] : caseId;
  const clearance = Math.max(NESC_CLEARANCE_TEMPERATURE_F, maxOperating_F ?? 0);
  return {
    loading_F: spec.temperature_F,
    clearance_F: clearance,
    stringing_F: NESC_STRINGING_TEMPERATURE_F,
    basis: `${spec.label}${typeof caseId === "string" ? " district" : ""}: ${spec.temperature_F} °F loaded (Rule 250B), ${clearance} °F final sag (Rule 232A${maxOperating_F && maxOperating_F > NESC_CLEARANCE_TEMPERATURE_F ? ", max operating governs" : ""}).`,
  };
}

// ---------------------------------------------------------------------------
// Conductor mechanical properties
// ---------------------------------------------------------------------------
interface MechanicalProps {
  /** Final modulus of elasticity (psi). */
  modulus_psi: number;
  /** Coefficient of linear thermal expansion (1/F). */
  alpha_perF: number;
  /** Metallic cross-sectional area (in^2). */
  area_in2: number;
}

export function conductorMechanicals(spec: ConductorSpec): MechanicalProps {
  const gross = (Math.PI / 4) * spec.diameter_in ** 2;
  // Stranded conductors have ~75-78% metallic fill of the circumscribed circle.
  const area_in2 = gross * 0.78;
  switch (spec.material) {
    case "ACSR":   return { modulus_psi: 11.5e6, alpha_perF: 10.6e-6, area_in2 };
    case "AAC":    return { modulus_psi: 8.6e6,  alpha_perF: 12.8e-6, area_in2 };
    case "AAAC":   return { modulus_psi: 8.6e6,  alpha_perF: 12.8e-6, area_in2 };
    case "Copper": return { modulus_psi: 17.0e6, alpha_perF: 9.4e-6,  area_in2 };
    default:       return { modulus_psi: 10.0e6, alpha_perF: 12.8e-6, area_in2 };
  }
}

// ---------------------------------------------------------------------------
// Unit loads
// ---------------------------------------------------------------------------
export interface UnitLoads {
  bare_lbft: number;
  ice_lbft: number;
  wind_lbft: number;
  k_lbft: number;
  resultant_lbft: number;
  icedDiameter_in: number;
}

export function unitLoads(spec: ConductorSpec, lc: LoadCaseSpec): UnitLoads {
  const d = spec.diameter_in;
  const t = lc.radialIce_in;
  const ice = 1.244 * t * (d + t);                 // lb/ft, 57 lb/ft^3 ice
  const wind = (lc.wind_psf * (d + 2 * t)) / 12;   // lb/ft
  const vertical = spec.weight_lb_per_ft + ice;
  const resultant = Math.sqrt(vertical ** 2 + wind ** 2) + lc.kConstant_lbft;
  return {
    bare_lbft: spec.weight_lb_per_ft,
    ice_lbft: ice,
    wind_lbft: wind,
    k_lbft: lc.kConstant_lbft,
    resultant_lbft: resultant,
    icedDiameter_in: d + 2 * t,
  };
}

// ---------------------------------------------------------------------------
// Change-of-state solver
// ---------------------------------------------------------------------------
/**
 * Solve the parabolic change-of-state equation for the horizontal tension H2
 * at load w2 / temperature t2, given a known state (H1, w1, t1).
 */
function solveTension(
  H1: number, w1: number, t1_F: number,
  w2: number, t2_F: number,
  span_ft: number, mech: MechanicalProps,
): number {
  const EA = mech.modulus_psi * mech.area_in2;
  const dT = t2_F - t1_F;
  const C = H1 - EA * mech.alpha_perF * dT - (EA * w1 ** 2 * span_ft ** 2) / (24 * H1 ** 2);
  const R = (EA * w2 ** 2 * span_ft ** 2) / 24;
  // f(H) = H^3 - C*H^2 - R  =  0
  let H = Math.max(H1, 50);
  for (let i = 0; i < 80; i++) {
    const f = H ** 3 - C * H ** 2 - R;
    const df = 3 * H ** 2 - 2 * C * H;
    if (!Number.isFinite(f) || !Number.isFinite(df) || Math.abs(df) < 1e-9) break;
    const next = H - f / df;
    if (!Number.isFinite(next) || next <= 0) break;
    if (Math.abs(next - H) < 1e-6) { H = next; break; }
    H = next;
  }
  return Math.max(H, 1);
}

const sagFor = (w: number, S: number, H: number) => (w * S * S) / (8 * H);

// ---------------------------------------------------------------------------
// Public calculation
// ---------------------------------------------------------------------------
export interface SagInput {
  conductorId: string;
  /** Spec from a user-loaded cable; overrides the built-in library lookup. */
  spec?: ConductorSpec;
  /** Required cable values absent from the user's file. */
  specMissing?: string[];
  span_ft: number;
  caseId: LoadCaseId;
  /** Loading case from a user-loaded criteria file; overrides the built-in NESC case. */
  loadCase?: LoadCaseSpec;
  /** Override the Rule 250B loaded temperature (manual mode). */
  manualTemperature_F?: number;
  /** Maximum conductor operating temperature, if known (Rule 232A). */
  maxOperating_F?: number;
  /** Design tension ceiling as a fraction of RTS under the district load. */
  tensionLimitPct?: number;
}

export interface SagIssue { level: "error" | "warn"; message: string }

export interface SagResult {
  ok: boolean;
  issues: SagIssue[];
  conductor?: ConductorSpec;
  loadCase: LoadCaseSpec;
  temperature: AutoTemperature;
  /** Temperature actually used for the loaded condition. */
  designTemperature_F: number;
  temperatureIsManual: boolean;
  loads?: UnitLoads;
  /** Horizontal tension at the Rule 250B loaded condition (lb). */
  loadedTension_lb?: number;
  loadedSag_ft?: number;
  /** Final sag at the Rule 232 clearance temperature, bare, no wind (lb/ft). */
  clearanceTension_lb?: number;
  clearanceSag_ft?: number;
  /** Initial stringing condition at 60 F, bare. */
  stringingTension_lb?: number;
  stringingSag_ft?: number;
  /** Governing sag used for design/clearance checks (ft). */
  designSag_ft?: number;
  designTension_lb?: number;
  percentRTS_loaded?: number;
  percentRTS_final?: number;
}

export function calculateSag(input: SagInput): SagResult {
  const lc = input.loadCase ?? NESC_2023_LOAD_CASES[input.caseId] ?? NESC_2023_LOAD_CASES.medium;
  const temperature = autoTemperature(lc, input.maxOperating_F);
  const issues: SagIssue[] = [];
  const spec = input.spec ?? getConductorSpec(input.conductorId);

  const manualT = input.manualTemperature_F;
  const temperatureIsManual = manualT != null && Number.isFinite(manualT);
  const designTemperature_F = temperatureIsManual ? (manualT as number) : temperature.loading_F;

  if (!spec && input.specMissing?.length) issues.push({ level: "error", message: `Loaded cable "${input.conductorId}" is missing ${input.specMissing.join(", ")} — add it to your cable file.` });
  else if (!spec) issues.push({ level: "error", message: `Unknown conductor "${input.conductorId}". Select a conductor from the library.` });
  if (!Number.isFinite(input.span_ft) || input.span_ft <= 0) issues.push({ level: "error", message: "Span length must be greater than 0 ft." });
  if (input.span_ft > 2000) issues.push({ level: "warn", message: "Span exceeds 2000 ft — verify the parabolic approximation is acceptable." });
  if (temperatureIsManual && ((manualT as number) < -50 || (manualT as number) > 400)) {
    issues.push({ level: "error", message: "Manual temperature must be between -50 °F and 400 °F." });
  }

  const base: SagResult = {
    ok: false, issues, conductor: spec, loadCase: lc, temperature,
    designTemperature_F, temperatureIsManual,
  };
  if (!spec || issues.some((i) => i.level === "error")) return base;

  const mech = conductorMechanicals(spec);
  const loads = unitLoads(spec, lc);
  const limitPct = input.tensionLimitPct ?? TENSION_LIMITS.loaded;
  if (limitPct <= 0 || limitPct > 0.7) {
    issues.push({ level: "warn", message: "Tension limit outside NESC Rule 261H practice (max 60% RTS loaded)." });
  }

  // Loaded state: tension set by the Rule 261H design limit at the district load.
  const H_loaded = spec.ratedStrength_lb * Math.min(Math.max(limitPct, 0.05), 0.7);
  const loadedSag = sagFor(loads.resultant_lbft, input.span_ft, H_loaded);

  // Final sag at the Rule 232 clearance temperature (bare conductor, no wind).
  const H_clear = solveTension(
    H_loaded, loads.resultant_lbft, designTemperature_F,
    loads.bare_lbft, temperature.clearance_F, input.span_ft, mech,
  );
  const clearanceSag = sagFor(loads.bare_lbft, input.span_ft, H_clear);

  // Initial stringing at 60 F, bare.
  const H_string = solveTension(
    H_loaded, loads.resultant_lbft, designTemperature_F,
    loads.bare_lbft, temperature.stringing_F, input.span_ft, mech,
  );
  const stringingSag = sagFor(loads.bare_lbft, input.span_ft, H_string);

  const pctLoaded = (H_loaded / spec.ratedStrength_lb) * 100;
  const pctFinal = (H_clear / spec.ratedStrength_lb) * 100;
  if (pctFinal > TENSION_LIMITS.finalUnloaded * 100) {
    issues.push({ level: "warn", message: `Final unloaded tension ${pctFinal.toFixed(1)}% RTS exceeds the 25% Rule 261H practice limit — reduce the design tension.` });
  }

  return {
    ...base,
    ok: true,
    loads,
    loadedTension_lb: H_loaded,
    loadedSag_ft: loadedSag,
    clearanceTension_lb: H_clear,
    clearanceSag_ft: clearanceSag,
    stringingTension_lb: H_string,
    stringingSag_ft: stringingSag,
    designSag_ft: Math.max(loadedSag, clearanceSag),
    designTension_lb: H_clear,
    percentRTS_loaded: pctLoaded,
    percentRTS_final: pctFinal,
  };
}

// ---------------------------------------------------------------------------
// Report payload — the exact values (and auto/manual choices) shown in the
// Load Case panel, serialized for the engineering PDF report.
// ---------------------------------------------------------------------------
export interface LoadCaseReport {
  areaBasis: string;
  lat?: number;
  lng?: number;
  caseId: LoadCaseId;
  caseLabel: string;
  caseAuto: boolean;
  rule: string;
  radialIce_in: number;
  wind_psf: number;
  wind_mph: number;
  kConstant_lbft: number;
  conductorId: string;
  span_ft: number;
  spanLabel: string;
  temperatureAuto: boolean;
  designTemperature_F: number;
  clearanceTemperature_F: number;
  stringingTemperature_F: number;
  temperatureBasis: string;
  sagAuto: boolean;
  governingSag_ft?: number;
  loadedSag_ft?: number;
  clearanceSag_ft?: number;
  stringingSag_ft?: number;
  loadedTension_lb?: number;
  clearanceTension_lb?: number;
  percentRTS_loaded?: number;
  percentRTS_final?: number;
  tensionLimitPct: number;
  issues: SagIssue[];
}
