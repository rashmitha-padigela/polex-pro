// NESC load case criteria in the structure-report format: weather case +
// load factors (Table 253-1) + per-component strength factors (Table 261-1A).
// Grade C values match the reference structure report (RULE 250B GRADE C NA±,
// 250B Uplift NA±, RULE 277 Insulators NA±, Cold Uplift, RULE 261A extreme wind).
import { NESC_LOADING_DISTRICTS, type ConstructionGrade, type NescDistrictId } from "@/components/pole-designer/nesc";

export interface WeatherCase { id: string; label: string; wind_mph: number | null; wind_psf: number; ice_in: number; temp_F: number; kConstant_lbft: number }
export interface StrengthFactors { woodPole: number; guy: number; arm: number; insulator: number; hardware: number; foundation: number }
export interface LoadCriterion {
  id: string; label: string; rule: string; weather: WeatherCase;
  /** +1 wind normal-to-line positive (NA+), −1 negative (NA−), 0 no wind / max. */
  windDir: 1 | -1 | 0;
  vertical: number; wind: number; tension: number;
  strength: StrengthFactors;
  /** Load case only checks insulators/hardware (Rule 277). */
  insulatorsOnly?: boolean;
}

export const AIR_DENSITY_FACTOR = 0.00256; // psf / mph²
export const windPressure_psf = (mph: number) => AIR_DENSITY_FACTOR * mph * mph;

interface GradeFactors { vertical: number; wind: number; windCrossing: number; tension: number; s250B: StrengthFactors; sExtreme: StrengthFactors }
const ONE: StrengthFactors = { woodPole: 1, guy: 1, arm: 1, insulator: 1, hardware: 1, foundation: 1 };
export const GRADE_FACTORS: Record<ConstructionGrade, GradeFactors> = {
  B: { vertical: 1.50, wind: 2.50, windCrossing: 2.50, tension: 1.65,
       s250B: { woodPole: 0.65, guy: 0.90, arm: 0.65, insulator: 1, hardware: 1, foundation: 1 },
       sExtreme: { woodPole: 0.75, guy: 0.90, arm: 0.75, insulator: 1, hardware: 1, foundation: 1 } },
  C: { vertical: 1.90, wind: 1.75, windCrossing: 2.20, tension: 1.30,
       s250B: { woodPole: 0.85, guy: 0.90, arm: 0.85, insulator: 1, hardware: 1, foundation: 1 },
       sExtreme: { woodPole: 0.75, guy: 0.90, arm: 0.75, insulator: 1, hardware: 1, foundation: 1 } },
  N: { vertical: 1, wind: 1, windCrossing: 1, tension: 1, s250B: ONE, sExtreme: ONE },
};

export interface CriteriaOptions { district: NescDistrictId; grade: ConstructionGrade; extremeWind_mph?: number; crossing?: boolean; aboveGround_ft?: number }

export function loadCriteria(o: CriteriaOptions): LoadCriterion[] {
  const d = NESC_LOADING_DISTRICTS[o.district], g = GRADE_FACTORS[o.grade], G = `GRADE ${o.grade}`;
  const wc1: WeatherCase = { id: "WC1", label: `NESC ${d.label} District Loading (250B)`, wind_mph: Math.round(Math.sqrt(d.wind_psf / AIR_DENSITY_FACTOR)), wind_psf: d.wind_psf, ice_in: d.radialIce_in, temp_F: d.temperature_F, kConstant_lbft: d.kConstant_lbft };
  const mph = o.extremeWind_mph ?? 90;
  const wc2: WeatherCase = { id: "WC2", label: "RULE 261A Wind", wind_mph: mph, wind_psf: windPressure_psf(mph), ice_in: 0, temp_F: 60, kConstant_lbft: 0 };
  const wc3: WeatherCase = { id: "WC3", label: "Cold Uplift", wind_mph: 0, wind_psf: 0, ice_in: 0, temp_F: 15, kConstant_lbft: 0 };
  const wind = o.crossing ? g.windCrossing : g.wind;
  const out: LoadCriterion[] = [];
  for (const dir of [1, -1] as const) {
    const s = dir > 0 ? "NA+" : "NA-";
    out.push({ id: `250B${s}`, label: `RULE 250B ${G} ${s}`, rule: "250B", weather: wc1, windDir: dir, vertical: g.vertical, wind, tension: g.tension, strength: g.s250B });
  }
  for (const dir of [1, -1] as const) {
    const s = dir > 0 ? "NA+" : "NA-";
    out.push({ id: `250BU${s}`, label: `RULE 250B ${G} Uplift ${s}`, rule: "250B", weather: wc1, windDir: dir, vertical: 1, wind, tension: g.tension, strength: g.s250B });
  }
  for (const dir of [1, -1] as const) {
    const s = dir > 0 ? "NA+" : "NA-";
    out.push({ id: `277${s}`, label: `RULE 277 Insulators ${s}`, rule: "277", weather: wc1, windDir: dir, vertical: 1, wind: 1, tension: 1, strength: ONE, insulatorsOnly: true });
  }
  out.push({ id: "UPLIFT", label: "Uplift", rule: "Uplift", weather: wc3, windDir: 1, vertical: 1, wind: 1, tension: 1, strength: ONE });
  out.push({ id: "261A", label: `RULE 261A ${G} & ${G} XING`, rule: "261A", weather: wc2, windDir: 0, vertical: 1, wind: 1, tension: 1, strength: g.sExtreme });
  if ((o.aboveGround_ft ?? 0) > 60) {
    out.push({ id: "250D", label: "RULE 250D Extreme ice + wind", rule: "250D", weather: { id: "WC4", label: "Extreme ice + concurrent wind", wind_mph: 30, wind_psf: windPressure_psf(30), ice_in: 0.75, temp_F: 15, kConstant_lbft: 0 }, windDir: 0, vertical: 1, wind: 1, tension: 1, strength: g.sExtreme });
  }
  return out;
}
