// Full pole structural design built from the pole's engineering attributes:
// embedment, top/bottom cut, tip/groundline taper, tilt (P-Delta), wind, ice
// and attachment loads, checked against NESC Rules 250/253/261.
// Missing inputs never get invented values — the affected check is NEEDS REVIEW.
import { aboveGroundHeight, type PoleState, type Span } from "@/components/pole-designer/types";
import { getConductorSpec } from "@/lib/conductors";
import { loadCriteria, type LoadCriterion, type StrengthFactors } from "./load-criteria";
import { usageVerdict } from "./verdict";
import { hangingIssues, hangingLoad, hangingProps, hangingSag, resolveHangingMount } from "./hanging-cable";
import { calibratedClearance, calibrationStickLoad, validateCalibrationStick } from "./calibration-stick";
import {
  defaultSettingDepth_ft,
  type ConstructionGrade, type NescDistrictId, type Severity,
} from "@/components/pole-designer/nesc";

export interface StructuralOptions {
  district: NescDistrictId; grade: ConstructionGrade;
  /** All design poles — used for line direction so wire tension and wind act in 3D (NA+/NA−). */
  poles?: PoleState[];
  /** RULE 261A / 250C extreme wind speed (mph). Defaults to 90. */
  extremeWind_mph?: number;
  /** Grade C at crossings uses the higher wind load factor. */
  crossing?: boolean;
}
export interface DesignCheck { id: string; title: string; rule: string; status: Severity; value?: number; limit?: number; unit?: string; message: string }
export interface LoadCaseResult {
  id: string; label: string; wind_psf: number; ice_in: number;
  windPole_lb: number; windWires_lb: number; windEquip_lb: number; vertical_lb: number;
  moment_lbft: number; pDelta_lbft: number; factoredMoment_lbft: number; utilization_pct: number | null;
  rule: string; factors: { vertical: number; wind: number; tension: number }; strength: StrengthFactors;
  /** Net factored horizontal wire tension at the pole (line angle / dead-end), lb. */
  tension_lb: number; insulatorsOnly: boolean;
  momentX_lbft: number; momentZ_lbft: number;
}
export interface StructuralDesign {
  geometry: {
    total_ft: number; topCut_ft: number; bottomCut_ft: number; effective_ft: number;
    embed_ft: number; embedSource: string; above_ft: number;
    tipDia_in: number | null; groundDia_in: number | null; tilt_deg: number; topOffset_ft: number;
  };
  capacity_lbft: number | null; capacitySource: string;
  cases: LoadCaseResult[]; checks: DesignCheck[]; missing: string[];
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};
const ICE_LB_FT3 = 57;

function refAttachment(pole: PoleState, ref: string) {
  const parts = ref.split(":");
  const id = parts.length > 1 ? parts[1] : parts[0];
  return pole.attachments.find(a => a.id === id);
}

/** Effective embedment: explicit embed, else % + constant overrides when both are given. */
export function resolveEmbedment(pole: PoleState, effective_ft: number): { embed_ft: number; source: string } {
  const pct = num(pole.attributes?.embedPercent), c = num(pole.attributes?.embedConstant_ft);
  if (pct !== null && c !== null) return { embed_ft: effective_ft * pct / 100 + c, source: `${pct}% × length + ${c} ft override` };
  return { embed_ft: pole.groundEmbed_ft, source: "Pole embed value" };
}

export function designPole(pole: PoleState, spans: Span[], opts: StructuralOptions): StructuralDesign {
  const a = pole.attributes ?? {};
  const missing: string[] = [];
  const topCut = Math.max(0, num(a.topCut_ft) ?? 0), bottomCut = Math.max(0, num(a.bottomCut_ft) ?? 0);
  const effective = Math.max(0, pole.height_ft - topCut - bottomCut);
  const { embed_ft, source: embedSource } = resolveEmbedment(pole, effective);
  // aboveGroundHeight is the single source of truth for height above ground.
  const above = aboveGroundHeight({ height_ft: effective, groundEmbed_ft: embed_ft });
  const tilt = Math.hypot(num(a.inclinX_deg) ?? 0, num(a.inclinY_deg) ?? 0);
  const topOffset = above * Math.tan(tilt * Math.PI / 180);

  // Taper: tip circumference at the (cut) top, butt reference at 6 ft from the original butt.
  const tipC = num(pole.topCircumference_in), buttC = num(pole.circumference6ftFromButt_in);
  let tipDia: number | null = null, groundDia: number | null = null;
  if (tipC !== null && buttC !== null && pole.height_ft > 6) {
    const dTip = tipC / Math.PI, d6 = buttC / Math.PI;
    const dAt = (fromButt: number) => d6 + (dTip - d6) * (fromButt - 6) / (pole.height_ft - 6);
    tipDia = dAt(pole.height_ft - topCut);
    groundDia = dAt(bottomCut + embed_ft);
  } else missing.push("Tip and 6 ft-from-butt circumference");

  // Groundline capacity: M = MOR × S, S = π d³ / 32 (in³) → lb·ft; or ultimate load × above.
  const mor = num(a.mor_ksi), ult = num(a.ultimateLoad_kips);
  let capacity: number | null = null, capacitySource = "";
  if (mor !== null && mor > 0 && groundDia !== null && groundDia > 0) { capacity = mor * 1000 * Math.PI * groundDia ** 3 / 32 / 12; capacitySource = "MOR × groundline section modulus"; }
  else if (ult !== null && ult > 0) { capacity = ult * 1000 * Math.max(0, above - 2); capacitySource = "Ultimate load × (height above ground − 2 ft)"; }
  else missing.push("MOR (with circumferences) or Ultimate Load");
  const drag = num(a.dragCoefficient) ?? 1.0;
  const density = num(a.density_lb_ft3);

  const wires = spans.filter(s => s.fromPoleId === pole.id || s.toPoleId === pole.id);
  const wireMissing = wires.filter(s => !getConductorSpec(s.size));
  if (wireMissing.length) missing.push(`Conductor diameter for ${wireMissing.length} span(s)`);
  const equip = pole.attachments.filter(x => num(x.props.windArea_ft2) !== null || num(x.props.weight_lb) !== null);

  // Line geometry: unit vector from this pole toward each span's far pole (plan X/Z).
  const byId = new Map((opts.poles ?? []).map(p => [p.id, p]));
  const dirOf = (s: Span): [number, number] | null => {
    const o = byId.get(s.fromPoleId === pole.id ? s.toPoleId : s.fromPoleId); if (!o) return null;
    const dx = o.layoutX_ft - pole.layoutX_ft, dz = (o.layoutZ_ft ?? 0) - (pole.layoutZ_ft ?? 0), L = Math.hypot(dx, dz);
    return L > 1e-6 ? [dx / L, dz / L] : null;
  };
  const dirs = wires.map(dirOf);
  const hanging = (pole.hangingCables ?? []).map(c => resolveHangingMount(c, pole.attachments ?? []));
  for (const hc of hanging) { const why = hangingIssues(hc, above); if (why.length) missing.push(`Hanging cable ${hc.label || hc.id}: ${why.join(", ")}`); }
  const calib = validateCalibrationStick(pole.calibrationStick, above);
  const stickLoad = calibrationStickLoad(pole.calibrationStick);
  const geometryKnown = wires.length > 0 && dirs.every(Boolean);
  if (wires.some(s => !Number.isFinite(s.span_ft) || s.span_ft <= 0 || !Number.isFinite(s.tension_lb) || s.tension_lb < 0)) missing.push("Positive span length and non-negative finite wire tension");
  if (wires.some(s => !refAttachment(pole, s.fromPoleId === pole.id ? s.fromRef : s.toRef))) missing.push("Resolved conductor attachment references");
  if (tipDia !== null && tipDia <= 0 || groundDia !== null && groundDia <= 0) missing.push("Positive pole diameters");
  if (!Number.isFinite(pole.height_ft) || !Number.isFinite(embed_ft) || embed_ft < 0 || effective <= embed_ft || tilt >= 90) missing.push("Valid pole length, embedment and tilt geometry");
  // Transverse (wind) axis: normal to the line bisector.
  let line: [number, number] = [1, 0];
  if (geometryKnown) {
    const u = dirs as [number, number][];
    const a0 = u[0], far = u.find(v => v[0] * a0[0] + v[1] * a0[1] < 0);
    const lx = far ? a0[0] - far[0] : a0[0], lz = far ? a0[1] - far[1] : a0[1], L = Math.hypot(lx, lz) || 1;
    line = [lx / L, lz / L];
  } else if (!wires.length && hanging.length && Number.isFinite(hanging[0].direction_deg)) {
    const a = hanging[0].direction_deg * Math.PI / 180; line = [Math.cos(a), Math.sin(a)];
  }
  const trans: [number, number] = [-line[1], line[0]];

  const criteria: LoadCriterion[] = loadCriteria({ district: opts.district, grade: opts.grade, extremeWind_mph: opts.extremeWind_mph, crossing: opts.crossing, aboveGround_ft: above });
  const cases: LoadCaseResult[] = criteria.map(c => {
    const { wind_psf, ice_in, kConstant_lbft } = c.weather;
    const ice_ft = ice_in / 12, sign = c.windDir === 0 ? 1 : c.windDir;
    let windPole = 0, mPole = 0, poleWeight = 0;
    if (tipDia !== null && groundDia !== null) {
      const dt = tipDia / 12 + 2 * ice_ft, dg = groundDia / 12 + 2 * ice_ft;
      windPole = wind_psf * drag * above * (dt + dg) / 2;
      const centroid = above * (dg + 2 * dt) / (3 * (dg + dt));
      mPole = windPole * centroid;
      if (density !== null) poleWeight = density * Math.PI / 4 * above * ((tipDia / 12) ** 2 + (groundDia / 12) ** 2) / 2;
    }
    // Factored moment vector at groundline (plan components).
    let mx = c.wind * mPole * trans[0] * sign, mz = c.wind * mPole * trans[1] * sign;
    let windWires = 0, mWires = 0, vertical = poleWeight, tx = 0, tz = 0;
    wires.forEach((s, i) => {
      const spec = getConductorSpec(s.size); if (!spec) return;
      const ref = s.fromPoleId === pole.id ? s.fromRef : s.toRef;
      const att = refAttachment(pole, ref);
      const h = Math.max(0, above - (att?.heightFromTop ?? 0));
      const half = (s.span_ft || 0) / 2;
      const d = spec.diameter_in / 12 + 2 * ice_ft;
      const f = (wind_psf * d + (wind_psf > 0 ? kConstant_lbft : 0)) * half;
      windWires += f; mWires += f * h;
      mx += c.wind * f * h * trans[0] * sign; mz += c.wind * f * h * trans[1] * sign;
      const u = dirs[i];
      if (geometryKnown && u && s.tension_lb > 0) {
        const T = c.tension * s.tension_lb;
        tx += T * u[0]; tz += T * u[1]; mx += T * u[0] * h; mz += T * u[1] * h;
      }
      const iceW = ICE_LB_FT3 * Math.PI * ((spec.diameter_in / 24 + ice_ft) ** 2 - (spec.diameter_in / 24) ** 2);
      vertical += (spec.weight_lb_per_ft + iceW) * half;
    });
    for (const hc of hanging) {
      const l = hangingLoad(hc, above, c.weather, { vertical: 1, wind: 1, tension: c.tension }); if (!l) continue;
      // Wind acts normal to the cable direction; NA± supplies its sign.
      windWires += l.wind_lb; mWires += l.wind_lb * l.windArm_ft; vertical += l.vertical_lb;
      mx += c.wind * l.wind_lb * l.windArm_ft * -l.uz * sign; mz += c.wind * l.wind_lb * l.windArm_ft * l.ux * sign;
      tx += l.tension_lb * l.ux; tz += l.tension_lb * l.uz; mx += l.tension_lb * l.ux * l.h_ft; mz += l.tension_lb * l.uz * l.h_ft;
    }
    vertical += stickLoad.weight_lb;
    let windEquip = 0, mEquip = 0;
    for (const e of equip) {
      const h = Math.max(0, above - e.heightFromTop);
      const f = wind_psf * (num(e.props.dragCoefficient) ?? 1) * (num(e.props.windArea_ft2) ?? 0);
      windEquip += f; mEquip += f * h;
      vertical += num(e.props.weight_lb) ?? 0;
    }
    mx += c.wind * mEquip * trans[0] * sign; mz += c.wind * mEquip * trans[1] * sign;
    const moment = mPole + mWires + mEquip; // unfactored wind moment
    const pDelta = c.vertical * vertical * topOffset; // tilted pole carries vertical load eccentrically
    const factored = Math.hypot(mx, mz) + pDelta;
    const strength = capacity === null ? null : capacity * c.strength.woodPole;
    return {
      id: c.id, label: c.label, rule: c.rule, wind_psf, ice_in,
      windPole_lb: windPole, windWires_lb: windWires, windEquip_lb: windEquip, vertical_lb: vertical,
      moment_lbft: moment, pDelta_lbft: pDelta, factoredMoment_lbft: factored,
      factors: { vertical: c.vertical, wind: c.wind, tension: c.tension }, strength: c.strength,
      tension_lb: Math.hypot(tx, tz), insulatorsOnly: !!c.insulatorsOnly,
      momentX_lbft: mx, momentZ_lbft: mz,
      utilization_pct: !c.insulatorsOnly && strength && strength > 0 && tipDia !== null && missing.length === 0 && (!wires.length || geometryKnown) ? 100 * factored / strength : null,
    };
  });
  if (wires.length && !geometryKnown) missing.push("Span neighbour positions (wire tension treated as balanced)");

  const status = usageVerdict;
  const checks: DesignCheck[] = [];
  const recEmbed = defaultSettingDepth_ft(effective);
  checks.push({ id: "embed", title: "Setting depth", rule: "NESC 261 · Foundation", value: embed_ft, limit: recEmbed, unit: "ft",
    status: embed_ft >= recEmbed ? "pass" : "fail", message: `Embedment ${embed_ft.toFixed(2)} ft vs recommended ${recEmbed.toFixed(2)} ft (10% + 2 ft). Foundation soil capacity is not checked by this depth comparison.` });
  checks.push({ id: "above", title: "Height above ground", rule: "Geometry", value: above, limit: 5, unit: "ft",
    status: above >= 5 ? "pass" : "fail", message: `${above.toFixed(2)} ft above ground after ${topCut} ft top cut and ${bottomCut} ft bottom cut.` });
  checks.push({ id: "tilt", title: "Pole tilt", rule: "NESC 261 · P-Delta", value: tilt, limit: 5, unit: "deg",
    status: tilt > 5 ? "fail" : "pass", message: `Lean ${tilt.toFixed(2)}° puts the top ${topOffset.toFixed(2)} ft off plumb. 5° is the application geometry limit, not a universal NESC allowance.` });
  if (pole.calibrationStick?.enabled) {
    checks.push({ id: "calibration", title: "Calibration stick", rule: "Field datum", value: calib.offset_ft, unit: "ft",
      status: calib.status === "error" ? "fail" : "pass",
      message: calib.status === "error" ? `Calibration failed: ${calib.errors.join("; ")}. No PASS verdict until resolved.` : `Offset ${calib.offset_ft.toFixed(2)} ft (${calib.status}); ${stickLoad.weight_lb} lb stick dead load included.${calib.warnings.length ? " " + calib.warnings.join("; ") : ""}` });
    for (const hc of hanging) {
      const pr = hangingProps(hc); const sag = pr ? hangingSag(hc, pr.weight) : null;
      if (sag === null || hc.mode === "drop" || !Number.isFinite(hc.heightFromTop_ft)) continue;
      const cl = calibratedClearance(above - hc.heightFromTop_ft, sag, pole.calibrationStick, above);
      if (cl.warnings.length) checks.push({ id: `clear-${hc.id}`, title: `Clearance · ${hc.label || hc.id}`, rule: "NESC 232 (calibrated)", value: cl.clearance_ft, unit: "ft", status: "pass", message: `Warning: ${cl.warnings.join("; ")}.` });
    }
  }
  for (const r of cases) {
    if (r.insulatorsOnly) continue; // Rule 277 checks insulators/hardware only
    checks.push(r.utilization_pct === null
      ? { id: `util-${r.id}`, title: `Strength · ${r.label}`, rule: "NESC 250 / 253 / 261", status: "fail", message: `Input validation failed: missing ${missing.join(", ") || "inputs"}. No overload conclusion is available.` }
      : { id: `util-${r.id}`, title: `Strength · ${r.label}`, rule: `NESC ${r.rule} · LF ${r.factors.wind.toFixed(2)} wind / ${r.factors.vertical.toFixed(2)} vert · SF ${r.strength.woodPole.toFixed(2)}`, value: r.utilization_pct, limit: 100, unit: "%",
          status: calib.status === "error" ? "fail" : status(r.utilization_pct), message: `Factored groundline moment ${Math.round(r.factoredMoment_lbft).toLocaleString()} lb·ft (incl. ${Math.round(r.pDelta_lbft).toLocaleString()} lb·ft P-Delta, ${Math.round(r.tension_lb).toLocaleString()} lb net wire tension) vs ${r.strength.woodPole.toFixed(2)} × capacity.` });
  }
  return {
    geometry: { total_ft: pole.height_ft, topCut_ft: topCut, bottomCut_ft: bottomCut, effective_ft: effective, embed_ft, embedSource, above_ft: above, tipDia_in: tipDia, groundDia_in: groundDia, tilt_deg: tilt, topOffset_ft: topOffset },
    capacity_lbft: capacity, capacitySource, cases, checks, missing,
  };
}
