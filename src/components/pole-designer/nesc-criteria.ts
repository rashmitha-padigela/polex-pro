// PLS-CADD criteria (.CRI) rule set — NESC 2023 Light District, Grade C
// distribution ("2023_nesc_light_grade_c_distribution.CRI", US units).
//
// This module digitises the criteria file so the Pole Designer runs the same
// weather cases, load cases (load + strength factors), cable tension limits
// and clearance weather cases that PLS-CADD would apply.
//
// Source header of the criteria file:
//   TYPE='CRI FILE' VERSION='100' UNITS='US' SOURCE='PLS-CADD Version 17.31'
//   Assumed NESC Light Combined Ice and Wind District Loading (Rule 250B)
//   Assumed Maximum Operating Temperature of 212 F
//   Assumed Grade C construction by default (Grade B / Grade C Crossing may be
//   assigned per structure).  Rules 250C and 250D are NOT applied by this file,
//   so it must not be used for structures taller than 60 ft.

import type { Severity } from "./nesc";
import { loadingStatus } from "./nesc";

export const CRI_METADATA = {
  type: "CRI FILE",
  version: "100",
  units: "US" as const,
  source: "PLS-CADD Version 17.31",
  user: "Power Line Systems, Inc.",
  filename: "2023_nesc_light_grade_c_distribution.CRI",
  title: "Typical 2023 NESC Criteria — Light District, Grade C Distribution",
  maxStructureHeight_ft: 60,
  appliesRule250C: false,
  appliesRule250D: false,
  stringingCondition: "I" as const, // initial
  stringingTemperature_F: 60,
  finalAfterCreepWeatherCase: "60 Deg F",
  finalAfterLoadWeatherCase: "NESC Light District Loading (250B)",
  disclaimer:
    "Illustration only. Criteria must be checked and modified by the Engineer of Record familiar with the NESC and local requirements.",
} as const;

// ---------------------------------------------------------------------------
// Weather cases (21) — name, wind pressure (psf), radial ice (in), NESC K
// constant (lb/ft), ice density (lb/ft³) and temperatures (°F).
// ---------------------------------------------------------------------------
export interface CriWeatherCase {
  name: string;
  k_lbft: number;
  airDensityConst: number;
  wind_psf: number;
  ice_in: number;
  iceDensity_pcf: number;
  temp_F: number;
  creepTemp_F: number;
  loadTemp_F: number;
  nescConstantSet: string;
}
const wc = (
  name: string, k: number, wind: number, ice: number, iceDen: number,
  temp: number, creep: number, load: number, set = "None",
): CriWeatherCase => ({
  name, k_lbft: k, airDensityConst: 0.00256, wind_psf: wind, ice_in: ice,
  iceDensity_pcf: iceDen, temp_F: temp, creepTemp_F: creep, loadTemp_F: load,
  nescConstantSet: set,
});

export const CRI_WEATHER_CASES: CriWeatherCase[] = [
  wc("NESC Light District Loading (250B)", 0.05, 9, 0, 56, 30, 30, 30),
  wc("RULE 261A Wind", 0, 20.736, 0, 0, 60, 60, 60, "NESC 2023"),
  wc("Cold Uplift", 0, 0, 0, 0, 15, 15, 15),
  wc("Maximum Operating", 0, 0, 0, 0, 212, 90, 212),
  wc("NESC Tension Limit (261H1c)", 0, 0, 0, 0, 30, 30, 30),
  wc("NESC Blowout 6PSF", 0, 6, 0, 0, 60, 60, 60),
  wc("No Wind (SWING 1)", 0, 0, 0, 0, 60, 60, 60),
  wc("Moderate Wind (SWING 2)", 0, 6, 0, 0, 32, 32, 32),
  wc("Moderate Wind (SWING 3)", 0, 6, 0, 0, 60, 60, 60),
  wc("High Wind (SWING 4)", 0, 20.736, 0, 0, 60, 60, 60),
  wc("GALLOPING (SWING)", 0, 2, 0.5, 56, 32, 32, 32),
  wc("GALLOPING (SAG)", 0, 0, 0.5, 56, 32, 32, 32),
  wc("-20 Deg F", 0, 0, 0, 0, -20, -20, -20),
  wc("0 Deg F", 0, 0, 0, 0, 0, 0, 0),
  wc("30 Deg F", 0, 0, 0, 0, 30, 30, 30),
  wc("32 Deg F 1/2 Inch Ice", 0, 0, 0.5, 56, 32, 32, 32),
  wc("60 Deg F", 0, 0, 0, 0, 60, 60, 60),
  wc("90 Deg F", 0, 0, 0, 0, 90, 90, 90),
  wc("120 Deg F", 0, 0, 0, 0, 120, 90, 120),
  wc("167 Deg F", 0, 0, 0, 0, 167, 90, 167),
  wc("212 Deg F", 0, 0, 0, 0, 212, 90, 212),
];
export function criWeatherCase(name: string): CriWeatherCase | undefined {
  return CRI_WEATHER_CASES.find((w) => w.name === name);
}

// ---------------------------------------------------------------------------
// Cable tension / automatic sagging limits — NESC Rule 261H1.
// condition: I = initial, C = final after creep.
// ---------------------------------------------------------------------------
export interface CriTensionLimit {
  condition: "I" | "C";
  percentRTS: number;
  weatherCase: string;
  label: string;
}
export const CRI_TENSION_LIMITS: CriTensionLimit[] = [
  { condition: "I", percentRTS: 60, weatherCase: "NESC Light District Loading (250B)", label: "Initial @ 250B loading" },
  { condition: "I", percentRTS: 35, weatherCase: "NESC Tension Limit (261H1c)", label: "Initial @ 30 °F no load" },
  { condition: "C", percentRTS: 25, weatherCase: "NESC Tension Limit (261H1c)", label: "Final (creep) @ 30 °F no load" },
];
export const CRI_AUTO_SAG_LIMITS = CRI_TENSION_LIMITS;

// ---------------------------------------------------------------------------
// Structure groups used to select load cases.
// ---------------------------------------------------------------------------
export type CriGroup =
  | "Grade B Less Than 60"
  | "Grade C Less Than 60"
  | "Grade C Xing Less 60"
  | "Height 60 or less"
  | "Grade B"
  | "Grade C"
  | "Grade C Crossing";

// ---------------------------------------------------------------------------
// Structure load cases (17) — NESC Rule 253 load factors and Rule 261
// strength factors exactly as encoded in the criteria file.
// ---------------------------------------------------------------------------
export interface CriLoadCase {
  label: string;
  weatherCase: string;
  windDirection: 0 | 1 | 9; // 0/1 = normal ahead/behind, 9 = all directions
  /** Rule 253 vertical (weight + ice) load factor. */
  verticalLF: number;
  /** Rule 253 transverse wind load factor. */
  transverseWindLF: number;
  /** Rule 253 transverse (line-angle) tension load factor. */
  transverseTensionLF: number;
  /** Rule 253 longitudinal load factor. */
  longitudinalLF: number;
  /** Rule 261 strength factor for wood poles / crossarms. */
  woodStrengthFactor: number;
  /** Rule 261 strength factor for guys and hardware. */
  guyStrengthFactor: number;
  uplift: boolean;
  groups: CriGroup[];
}
const lc = (
  label: string, weatherCase: string, windDirection: 0 | 1 | 9,
  v: number, tw: number, tt: number, lo: number,
  wsf: number, gsf: number, uplift: boolean, groups: CriGroup[],
): CriLoadCase => ({
  label, weatherCase, windDirection,
  verticalLF: v, transverseWindLF: tw, transverseTensionLF: tt, longitudinalLF: lo,
  woodStrengthFactor: wsf, guyStrengthFactor: gsf, uplift, groups,
});

export const CRI_LOAD_CASES: CriLoadCase[] = [
  lc("RULE 250B GRADE B NA+", "NESC Light District Loading (250B)", 0, 1.5, 2.5, 1.65, 1.5, 0.65, 0.9, false, ["Grade B Less Than 60"]),
  lc("RULE 250B GRADE B NA-", "NESC Light District Loading (250B)", 1, 1.5, 2.5, 1.65, 1.5, 0.65, 0.9, false, ["Grade B Less Than 60"]),
  lc("RULE 250B GRADE B Uplift NA+", "NESC Light District Loading (250B)", 0, 1.0, 2.5, 1.65, 1.0, 0.65, 0.9, true, ["Grade B Less Than 60"]),
  lc("RULE 250B GRADE B Uplift NA-", "NESC Light District Loading (250B)", 1, 1.0, 2.5, 1.65, 1.0, 0.65, 0.9, true, ["Grade B Less Than 60"]),
  lc("RULE 250B GRADE C NA+", "NESC Light District Loading (250B)", 0, 1.9, 1.75, 1.3, 1.9, 0.85, 0.9, false, ["Grade C Less Than 60"]),
  lc("RULE 250B GRADE C NA-", "NESC Light District Loading (250B)", 1, 1.9, 1.75, 1.3, 1.9, 0.85, 0.9, false, ["Grade C Less Than 60"]),
  lc("RULE 250B GRADE C Uplift NA+", "NESC Light District Loading (250B)", 0, 1.0, 1.75, 1.3, 1.0, 0.85, 0.9, true, ["Grade C Less Than 60"]),
  lc("RULE 250B GRADE C Uplift NA-", "NESC Light District Loading (250B)", 1, 1.0, 1.75, 1.3, 1.0, 0.85, 0.9, true, ["Grade C Less Than 60"]),
  lc("RULE 250B GRADE C XING NA+", "NESC Light District Loading (250B)", 0, 1.9, 2.2, 1.3, 1.9, 0.85, 0.9, false, ["Grade C Xing Less 60"]),
  lc("RULE 250B GRADE C XING NA-", "NESC Light District Loading (250B)", 1, 1.9, 2.2, 1.3, 1.9, 0.85, 0.9, false, ["Grade C Xing Less 60"]),
  lc("RULE 250B GRADE C XING Uplift NA+", "NESC Light District Loading (250B)", 0, 1.0, 2.2, 1.3, 1.0, 0.85, 0.9, true, ["Grade C Xing Less 60"]),
  lc("RULE 250B GRADE C XING Uplift NA-", "NESC Light District Loading (250B)", 1, 1.0, 2.2, 1.3, 1.0, 0.85, 0.9, true, ["Grade C Xing Less 60"]),
  lc("RULE 277 Insulators NA+", "NESC Light District Loading (250B)", 0, 1, 1, 1, 1, 1, 1, false, ["Height 60 or less"]),
  lc("RULE 277 Insulators NA-", "NESC Light District Loading (250B)", 1, 1, 1, 1, 1, 1, 1, false, ["Height 60 or less"]),
  lc("Uplift", "Cold Uplift", 0, 1, 1, 1, 1, 1, 1, true, ["Height 60 or less"]),
  lc("RULE 261A", "RULE 261A Wind", 9, 1, 1, 1, 1, 0.75, 0.9, false, ["Grade B"]),
  lc("RULE 261A GRADE C & GRADE C XING", "RULE 261A Wind", 9, 1, 1, 1, 1, 0.75, 0.9, false, ["Grade C", "Grade C Crossing"]),
];

// Clearance / swing / uplift weather-case assignments from the criteria file.
export const CRI_CHECK_WEATHER_CASES = {
  verticalClearance: ["NESC Light District Loading (250B)", "Maximum Operating", "Cold Uplift", "NESC Blowout 6PSF"],
  phaseClearance: ["Maximum Operating", "Maximum Operating"],
  insulatorSwing: ["No Wind (SWING 1)", "Moderate Wind (SWING 2)", "Moderate Wind (SWING 3)", "High Wind (SWING 4)"],
  uplift: ["No Wind (SWING 1)", "Moderate Wind (SWING 2)", "Moderate Wind (SWING 3)", "High Wind (SWING 4)"],
  treeClearance: ["NESC Blowout 6PSF", "Maximum Operating"],
  structureInteraction: ["NESC Light District Loading (250B)", "Cold Uplift"],
  departureAngle: ["NESC Blowout 6PSF", "Maximum Operating", "Cold Uplift", "60 Deg F", "NESC Light District Loading (250B)"],
  galloping: { swing: "GALLOPING (SWING)", sag: "GALLOPING (SAG)", lissajousType: 3 },
} as const;

// ---------------------------------------------------------------------------
// Group selection + load-case evaluation
// ---------------------------------------------------------------------------
export type CriConstructionGrade = "B" | "C" | "C_XING";

export function criGroupsFor(grade: CriConstructionGrade, height_ft: number): CriGroup[] {
  const tall = height_ft > CRI_METADATA.maxStructureHeight_ft;
  const groups: CriGroup[] = [];
  if (!tall) groups.push("Height 60 or less");
  if (grade === "B") { groups.push("Grade B"); if (!tall) groups.push("Grade B Less Than 60"); }
  if (grade === "C") { groups.push("Grade C"); if (!tall) groups.push("Grade C Less Than 60"); }
  if (grade === "C_XING") { groups.push("Grade C Crossing"); if (!tall) groups.push("Grade C Xing Less 60"); }
  return groups;
}

export function criLoadCasesFor(grade: CriConstructionGrade, height_ft: number): CriLoadCase[] {
  const groups = new Set(criGroupsFor(grade, height_ft));
  return CRI_LOAD_CASES.filter((c) => c.groups.some((g) => groups.has(g)));
}

export interface CriLoadCaseInput {
  aboveGround_ft: number;
  poleStrength_lb: number; // ultimate ground-line horizontal capacity
  conductors: Array<{ type: string; span_ft: number; diameter_in?: number; weight_lbft?: number; tension_lb?: number }>;
  grade: CriConstructionGrade;
  height_ft: number;
  lineAngle_deg?: number;
}

export interface CriLoadCaseResult {
  label: string;
  weatherCase: string;
  wind_psf: number;
  ice_in: number;
  temp_F: number;
  verticalLF: number;
  transverseWindLF: number;
  strengthFactor: number;
  moment_ftlb: number;
  capacity_ftlb: number;
  utilization_pct: number;
  status: Severity;
}

const ICE_DENSITY_PCF = 57;

/** Factored ground-line moment for every criteria load case that applies. */
export function evaluateCriLoadCases(input: CriLoadCaseInput): CriLoadCaseResult[] {
  const cases = criLoadCasesFor(input.grade, input.height_ft);
  const angle = ((input.lineAngle_deg ?? 0) * Math.PI) / 180;
  return cases.map((c) => {
    const w = criWeatherCase(c.weatherCase);
    const wind = w?.wind_psf ?? 0;
    const ice = w?.ice_in ?? 0;
    let transverse = 0;
    for (const cond of input.conductors) {
      const dia_ft = ((cond.diameter_in ?? 0.72) + 2 * ice) / 12;
      const drag_lbft = wind * dia_ft;
      const tensionTransverse = 2 * (cond.tension_lb ?? 0) * Math.sin(angle / 2);
      transverse += (c.transverseWindLF * drag_lbft * cond.span_ft)
                  + (c.transverseTensionLF * tensionTransverse);
    }
    // Ice weight is carried vertically; it adds P-delta only, approximated at 10%.
    let vertical = 0;
    for (const cond of input.conductors) {
      const r0 = (cond.diameter_in ?? 0.72) / 24 / 12;
      const iceArea = ice > 0 ? Math.PI * ((r0 + ice / 12) ** 2 - r0 ** 2) : 0;
      const iceLoad = iceArea * ICE_DENSITY_PCF;
      vertical += c.verticalLF * ((cond.weight_lbft ?? 0.4) + iceLoad) * cond.span_ft;
    }
    const moment = transverse * (input.aboveGround_ft * 0.6) + vertical * 0.1 * input.aboveGround_ft * 0.1;
    const capacity = input.poleStrength_lb * c.woodStrengthFactor * input.aboveGround_ft * 0.5;
    const util = capacity === 0 ? 0 : (moment / capacity) * 100;
    return {
      label: c.label,
      weatherCase: c.weatherCase,
      wind_psf: wind,
      ice_in: ice,
      temp_F: w?.temp_F ?? 60,
      verticalLF: c.verticalLF,
      transverseWindLF: c.transverseWindLF,
      strengthFactor: c.woodStrengthFactor,
      moment_ftlb: Math.round(moment),
      capacity_ftlb: Math.round(capacity),
      utilization_pct: Math.round(util),
      status: loadingStatus(util),
    };
  });
}

/** NESC Rule 261H1 tension check (percent of rated breaking strength). */
export function checkTensionLimits(
  tensions: Array<{ id: string; condition: "I" | "C"; weatherCase: string; tension_lb: number; rts_lb: number }>,
) {
  return tensions.map((t) => {
    const limit = CRI_TENSION_LIMITS.find(
      (l) => l.condition === t.condition && l.weatherCase === t.weatherCase,
    );
    const pct = t.rts_lb > 0 ? (t.tension_lb / t.rts_lb) * 100 : 0;
    const allowed = limit?.percentRTS ?? 60;
    return {
      id: t.id,
      label: limit?.label ?? `${t.condition === "I" ? "Initial" : "Final"} @ ${t.weatherCase}`,
      percentRTS: Math.round(pct * 10) / 10,
      allowed,
      status: (pct > allowed ? "fail" : pct > allowed * 0.95 ? "warn" : "pass") as Severity,
    };
  });
}
