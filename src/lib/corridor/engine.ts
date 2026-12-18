/**
 * Smart Corridor engine — pure TypeScript, no React / map imports.
 * Turns clicked pole locations into framed structures, spans and live
 * engineering checks (sag, tension, blowout, ground clearance, loading).
 * Missing inputs (e.g. ground elevation) produce REVIEW, never invented values.
 */
import { applyGuyPatch } from "@/lib/pole-assembly/guy-anchor";
import { CONDUCTOR_LIBRARY, getConductorSpec } from "@/lib/conductors";
import { conductorMechanicals } from "@/lib/nesc/load-cases";
import { catalogEntry, equipmentChoices } from "./catalog";
import { libraryPatch } from "@/lib/plscadd/attributes";
import { createCorridorProjection, suggestUtmCrs, type CorridorProjection } from "./coords";
import type { PoleState, Span, Attachment } from "@/components/pole-designer/types";
import { aboveGroundHeight, automaticEmbeddedLength } from "@/components/pole-designer/types";
import type { CorridorPoleMaterial, CorridorPoleType, EquipmentItemKey, EquipmentPropertySet, PolePropertySet } from "./palette";

export type Status = "pass" | "warn" | "fail" | "review";

export interface ConductorSpec {
  id: string; name: string;
  diameter_in: number; weight_lbft: number; rts_lb: number;
  /** Linear thermal expansion per °F. */
  alpha_perF: number;
}

export const CONDUCTORS: ConductorSpec[] = CONDUCTOR_LIBRARY.map(c => ({ id: c.id, name: c.id, diameter_in: c.diameter_in, weight_lbft: c.weight_lb_per_ft, rts_lb: c.ratedStrength_lb, alpha_perF: conductorMechanicals(c).alpha_perF }));

export interface PhasePosition { phase: string; offset_ft: number; belowTop_ft: number; role: "phase" | "neutral" | "shield" }

export interface FramingTemplate {
  id: string; name: string; voltage_kV: number;
  poleType: "wood" | "steel"; height_ft: number; poleClass: string;
  armLength_ft: number | null; armBelowTop_ft: number;
  positions: PhasePosition[];
  guyed: boolean;
}

export const TEMPLATES: FramingTemplate[] = [
  {
    id: "dist-tangent", name: "Distribution tangent (12.47 kV)", voltage_kV: 12.47,
    poleType: "wood", height_ft: 40, poleClass: "3", armLength_ft: 8, armBelowTop_ft: 1.5, guyed: false,
    positions: [
      { phase: "A", offset_ft: -3.5, belowTop_ft: 1.5, role: "phase" },
      { phase: "B", offset_ft: 0, belowTop_ft: 0.5, role: "phase" },
      { phase: "C", offset_ft: 3.5, belowTop_ft: 1.5, role: "phase" },
      { phase: "N", offset_ft: 0, belowTop_ft: 7, role: "neutral" },
    ],
  },
  {
    id: "dist-deadend", name: "Distribution dead-end / angle, guyed", voltage_kV: 12.47,
    poleType: "wood", height_ft: 45, poleClass: "2", armLength_ft: 8, armBelowTop_ft: 1.5, guyed: true,
    positions: [
      { phase: "A", offset_ft: -3.5, belowTop_ft: 1.5, role: "phase" },
      { phase: "B", offset_ft: 0, belowTop_ft: 1.5, role: "phase" },
      { phase: "C", offset_ft: 3.5, belowTop_ft: 1.5, role: "phase" },
      { phase: "N", offset_ft: 0, belowTop_ft: 7, role: "neutral" },
    ],
  },
  {
    id: "trans-monopole", name: "Transmission steel monopole (69 kV)", voltage_kV: 69,
    poleType: "steel", height_ft: 80, poleClass: "Steel", armLength_ft: 6, armBelowTop_ft: 8, guyed: false,
    positions: [
      { phase: "SH", offset_ft: 0, belowTop_ft: 0, role: "shield" },
      { phase: "A", offset_ft: 6, belowTop_ft: 8, role: "phase" },
      { phase: "B", offset_ft: -6, belowTop_ft: 15, role: "phase" },
      { phase: "C", offset_ft: 6, belowTop_ft: 22, role: "phase" },
    ],
  },
];

/** ANSI O5.1 horizontal load at 2 ft below top for wood classes (lb). */
const WOOD_CLASS_LOAD: Record<string, number> = {
  H3: 7500, H2: 6400, H1: 5400, "1": 4500, "2": 3700, "3": 3000, "4": 2400, "5": 1900, "6": 1500, "7": 1200, "9": 740, "10": 370,
};

export interface CorridorUnitCrossarm {
  id: string;
  type: string;
  length_ft: number;
  material: string;
  positionFromTop_ft: number;
  hasBrace?: boolean;
  braceType?: string;
  propertySet?: EquipmentPropertySet;
}

export interface CorridorUnitInsulator {
  id: string;
  style: "pin" | "post" | "suspension" | "deadend";
  type: string;
  voltageClass: string;
  phase: string;
  offset_ft: number;
  positionFromTop_ft: number;
  crossarmId?: string;
  propertySet?: EquipmentPropertySet;
}

export interface CorridorUnitConductor {
  id: string;
  role: "phase" | "neutral" | "static" | "secondary" | "service";
  phase: string;
  size: string;
  stranding: string;
  ratedTension_lb: number;
  offset_ft: number;
  positionFromTop_ft: number;
  insulatorId?: string;
  propertySet?: EquipmentPropertySet;
}

export interface CorridorUnitDevice {
  id: string;
  kind: EquipmentItemKey;
  label: string;
  positionFromTop_ft: number;
  attributes: Record<string, string | number>;
  propertySet?: EquipmentPropertySet;
}

export interface CorridorUnitGuy {
  attributes?: Attachment["props"];
  id: string;
  size: string;
  lead_ft: number;
  positionFromTop_ft: number;
  direction_deg: number;
  hasAnchor?: boolean;
  anchorType?: string;
  anchorCapacity_lb?: number;
  propertySet?: EquipmentPropertySet;
}

export interface CorridorPoleUnit {
  designAttachments?: Attachment[];
  crossarms: CorridorUnitCrossarm[];
  insulators: CorridorUnitInsulator[];
  conductors: CorridorUnitConductor[];
  equipment: CorridorUnitDevice[];
  guys: CorridorUnitGuy[];
}

export interface CorridorPole {
  id: string; label: string; lat: number; lng: number;
  catalogPoleId?: string;
  assemblyUnitCode?: string;
  elevationSource?: string;
  elevationDatum?: string;
  easting?: number;
  northing?: number;
  crsId?: string;
  groundElev_ft: number | null;
  templateId: string;
  height_ft: number; poleClass: string;
  /** Manual rotation added to the automatic line-bisector heading. */
  rotationOffset_deg: number;
  poleType?: CorridorPoleType;
  material?: CorridorPoleMaterial;
  speciesOrGrade?: string;
  embedment_ft?: number;
  propertySet?: PolePropertySet;
  unit?: CorridorPoleUnit;
}

export interface CorridorSettings {
  conductorId: string; neutralId: string;
  /** Everyday tension as a fraction of RTS. */
  tensionPctRTS: number;
}

export type SimCase = "everyday" | "maxTemp" | "blowout" | "ice";
export const SIM_CASES: { id: SimCase; label: string; detail: string }[] = [
  { id: "everyday", label: "Everyday 60°F", detail: "No wind, no ice" },
  { id: "maxTemp", label: "Max temp 212°F", detail: "Thermal sag, no wind" },
  { id: "blowout", label: "Wind blowout", detail: "6 psf on bare wire, 60°F" },
  { id: "ice", label: "Heavy ice + wind", detail: "0.5 in ice, 4 psf, 0°F" },
];

export function templateById(id: string): FramingTemplate {
  const t = TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0]; if (!t) throw new Error("No framing template"); return t;
}
export function conductorById(id: string): ConductorSpec {
  const aliases: Record<string, string> = { "336-acsr-linnet": "336 ACSR", "1/0-acsr-raven": "1/0 ACSR", "795-acsr-drake": "795 ACSR", "4-acsr-swan": "#4 ACSR" };
  const c = CONDUCTORS.find(c => c.id === (aliases[id] ?? id));
  if (!c) throw new Error(`Conductor not in existing catalog: ${id}`);
  return c;
}

// ---------------- geometry ----------------
const R_FT = 20902231; // mean earth radius in ft
const rad = (d: number) => (d * Math.PI) / 180;

/** Local east/north feet from an origin (equirectangular, fine for corridors). */
export function toLocal(origin: { lat: number; lng: number }, p: { lat: number; lng: number }) {
  return {
    x: rad(p.lng - origin.lng) * Math.cos(rad(origin.lat)) * R_FT,
    y: rad(p.lat - origin.lat) * R_FT,
  };
}
export function distanceFt(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_FT * Math.asin(Math.sqrt(h));
}
/** Plan bearing in degrees from +east, counter-clockwise. */
function bearing(a: { lat: number; lng: number }, b: { lat: number; lng: number }, projection: CorridorProjection) {
  const pa = projection.latLngToSceneFt(a.lat, a.lng), pb = projection.latLngToSceneFt(b.lat, b.lng);
  return Math.atan2(-(pb.z_ft - pa.z_ft), pb.x_ft - pa.x_ft) * 180 / Math.PI;
}
/** Line deflection angle at pole i (0 for ends). */
export function deflectionDeg(poles: CorridorPole[], i: number, projection?: CorridorProjection): number {
  const a = poles[i - 1], p = poles[i], b = poles[i + 1];
  if (!a || !p || !b) return 0;
  const origin = poles[0] ?? p;
  const proj = projection ?? createCorridorProjection(suggestUtmCrs(origin.lat, origin.lng), origin);
  let d = bearing(p, b, proj) - bearing(a, p, proj);
  while (d > 180) d -= 360; while (d < -180) d += 360;
  return Math.abs(d);
}
/** Crossarm heading: perpendicular to the bisector of incoming/outgoing lines. */
export function autoHeadingDeg(poles: CorridorPole[], i: number, projection?: CorridorProjection): number {
  const p = poles[i]; if (!p) return 0;
  const origin = poles[0] ?? p;
  const proj = projection ?? createCorridorProjection(suggestUtmCrs(origin.lat, origin.lng), origin);
  const a = poles[i - 1]; const b = poles[i + 1];
  let line: number;
  if (a && b) {
    const u = bearing(a, p, proj), v = bearing(p, b, proj);
    const ux = Math.cos(rad(u)) + Math.cos(rad(v)), uy = Math.sin(rad(u)) + Math.sin(rad(v));
    line = (Math.atan2(uy, ux) * 180) / Math.PI;
  } else if (b) line = bearing(p, b, proj);
  else if (a) line = bearing(a, p, proj);
  else line = 0;
  return line + 90 + p.rotationOffset_deg;
}

// ---------------- mechanics ----------------
/** Parabolic sag (ft) for weight w (lb/ft), span L (ft), horizontal tension H (lb). */
export function parabolicSag(w: number, L: number, H: number): number {
  return H > 0 ? (w * L * L) / (8 * H) : NaN;
}
/** Radial ice weight per ft (ice 57 lb/ft³). */
export function iceWeight(d_in: number, t_in: number): number {
  return 1.244 * t_in * (d_in + t_in);
}
/**
 * Thermal sag: wire length grows by α·ΔT; sag solved from the parabolic
 * arc-length relation S = √(3L(Lc−L)/8). Elastic relief is ignored, which
 * over-predicts hot sag (conservative for ground clearance).
 */
export function thermalSag(S0: number, L: number, alpha: number, dT: number): number {
  const Lc0 = L + (8 * S0 * S0) / (3 * L);
  const Lc = Lc0 * (1 + alpha * dT);
  return Lc > L ? Math.sqrt((3 * L * (Lc - L)) / 8) : S0;
}

export interface WireCaseResult { sag_ft: number; tension_lb: number; swing_deg: number; resultantW: number; transverse_lbft: number }
export function wireCase(c: ConductorSpec, L: number, H0: number, sim: SimCase): WireCaseResult {
  const w = c.weight_lbft; const S0 = parabolicSag(w, L, H0);
  if (sim === "maxTemp") {
    const S = thermalSag(S0, L, c.alpha_perF, 212 - 60);
    return { sag_ft: S, tension_lb: (w * L * L) / (8 * S), swing_deg: 0, resultantW: w, transverse_lbft: 0 };
  }
  if (sim === "blowout") {
    const wt = (6 * c.diameter_in) / 12; const wr = Math.hypot(w, wt);
    // Constant-length approximation: resultant sag grows with resultant weight at same tension ratio.
    const S = parabolicSag(wr, L, H0 * Math.sqrt(wr / w));
    return { sag_ft: S, tension_lb: H0 * Math.sqrt(wr / w), swing_deg: (Math.atan2(wt, w) * 180) / Math.PI, resultantW: wr, transverse_lbft: wt };
  }
  if (sim === "ice") {
    const t = 0.5; const wv = w + iceWeight(c.diameter_in, t); const wt = (4 * (c.diameter_in + 2 * t)) / 12;
    const wr = Math.hypot(wv, wt) + 0.3; // NESC 250B heavy constant k
    const H = H0 * Math.sqrt(wr / w);
    return { sag_ft: parabolicSag(wr, L, H), tension_lb: H, swing_deg: (Math.atan2(wt, wv) * 180) / Math.PI, resultantW: wr, transverse_lbft: wt };
  }
  return { sag_ft: S0, tension_lb: H0, swing_deg: 0, resultantW: w, transverse_lbft: 0 };
}

/** NESC Table 232-1 roads (ft) plus 0.4 in/kV above 22 kV line-to-ground. */
export function requiredGroundClearance(role: PhasePosition["role"], kV: number): number {
  if (role !== "phase") return 15.5;
  if (kV <= 0.75) return 16;
  const vlg = kV / Math.sqrt(3);
  return 18.5 + (Math.max(0, vlg - 22) * 0.4) / 12;
}

// ---------------- analysis ----------------
export interface SpanWire { phase: string; role: PhasePosition["role"]; sag_ft: number; tension_lb: number; swing_deg: number; clearance_ft: number | null; required_ft: number; status: Status }
export interface SpanResult { id: string; fromId: string; toId: string; length_ft: number; wires: SpanWire[]; minClearance_ft: number | null; status: Status; note?: string }
export interface PoleResult { id: string; deflection_deg: number; heading_deg: number; moment_ftlb: number; capacity_ftlb: number | null; usage_pct: number | null; guyRequired: boolean; status: Status; notes: string[] }
export interface CorridorResult { spans: SpanResult[]; poles: PoleResult[]; length_ft: number; status: Status; counts: Record<Status, number> }

const worst = (a: Status, b: Status): Status => {
  const r: Record<Status, number> = { pass: 0, warn: 1, review: 2, fail: 3 };
  return r[a] >= r[b] ? a : b;
};

function attachHeight(p: CorridorPole, pos: PhasePosition) {
  const embed = p.embedment_ft ?? automaticEmbeddedLength(p.height_ft);
  return aboveGroundHeight({ height_ft: p.height_ft, groundEmbed_ft: embed }) - pos.belowTop_ft;
}

export function analyzeCorridor(poles: CorridorPole[], s: CorridorSettings, sim: SimCase, proj?: CorridorProjection): CorridorResult {
  const cond = conductorById(s.conductorId); const neut = conductorById(s.neutralId);
  const spans: SpanResult[] = [];
  let length = 0;
  for (let i = 0; i < poles.length - 1; i++) {
    const a = poles[i]!, b = poles[i + 1]!;
    const ca = proj?.latLngToSceneFt(a.lat, a.lng), cb = proj?.latLngToSceneFt(b.lat, b.lng);
    const L = ca && cb ? Math.hypot(cb.x_ft - ca.x_ft, cb.z_ft - ca.z_ft) : distanceFt(a, b); length += L;
    const ta = templateById(a.templateId), tb = templateById(b.templateId);
    const kV = Math.max(ta.voltage_kV, tb.voltage_kV);
    const wires: SpanWire[] = [];
    const n = Math.min(ta.positions.length, tb.positions.length);
    for (let k = 0; k < n; k++) {
      const pa = ta.positions[k]!, pb = tb.positions[k]!;
      const spec = pa.role === "phase" ? cond : neut;
      const H0 = spec.rts_lb * s.tensionPctRTS;
      const r = wireCase(spec, L, H0, sim);
      const req = requiredGroundClearance(pa.role, kV);
      let clr: number | null = null; let st: Status = "review";
      if (a.groundElev_ft != null && b.groundElev_ft != null && L > 0) {
        const za = a.groundElev_ft + attachHeight(a, pa), zb = b.groundElev_ft + attachHeight(b, pb);
        // Sample the inclined parabola against straight ground between pole bases.
        let min = Infinity;
        for (let j = 0; j <= 40; j++) {
          const x = (j / 40) * L; const t = x / L;
          const chord = za + (zb - za) * t; const sagAt = 4 * r.sag_ft * t * (1 - t);
          const vert = sagAt * Math.cos(rad(r.swing_deg));
          const ground = a.groundElev_ft + (b.groundElev_ft - a.groundElev_ft) * t;
          min = Math.min(min, chord - vert - ground);
        }
        clr = min;
        st = min < req ? "fail" : min < req + 1 ? "warn" : "pass";
      }
      if (r.tension_lb > spec.rts_lb * 0.6) st = worst(st, "fail");
      wires.push({ phase: pa.phase, role: pa.role, sag_ft: r.sag_ft, tension_lb: r.tension_lb, swing_deg: r.swing_deg, clearance_ft: clr, required_ft: req, status: st });
    }
    const minC = wires.reduce<number | null>((m, w) => (w.clearance_ft == null ? m : m == null ? w.clearance_ft : Math.min(m, w.clearance_ft)), null);
    const status = wires.reduce<Status>((acc, w) => worst(acc, w.status), "pass");
    spans.push({ id: `${a.id}->${b.id}`, fromId: a.id, toId: b.id, length_ft: L, wires, minClearance_ft: minC, status,
      ...(a.groundElev_ft == null || b.groundElev_ft == null ? { note: "Ground elevation missing at an end pole" } : {}) });
  }

  const poleResults: PoleResult[] = poles.map((p, i) => {
    const t = templateById(p.templateId); const defl = deflectionDeg(poles, i, proj);
    const notes: string[] = [];
    const isEnd = i === 0 || i === poles.length - 1;
    const guyRequired = isEnd || defl > 15;
    const sl = spans[i - 1]?.length_ft ?? 0, sr = spans[i]?.length_ft ?? 0;
    const windSpan = (sl + sr) / 2;
    const agh = aboveGroundHeight({ height_ft: p.height_ft, groundEmbed_ft: p.embedment_ft ?? automaticEmbeddedLength(p.height_ft) });
    let moment = 0;
    for (const pos of t.positions) {
      const spec = pos.role === "phase" ? conductorById(s.conductorId) : conductorById(s.neutralId);
      const H0 = spec.rts_lb * s.tensionPctRTS;
      const L = Math.max(sl, sr) || 1;
      const r = wireCase(spec, L, H0, sim);
      const arm = Math.max(0, agh - pos.belowTop_ft);
      const transverse = r.transverse_lbft * windSpan + (isEnd ? 0 : 2 * r.tension_lb * Math.sin(rad(defl / 2)));
      const deadEndPull = isEnd ? r.tension_lb : 0;
      moment += (transverse + deadEndPull) * arm;
    }
    let capacity: number | null = null; let usage: number | null = null; let status: Status = "review";
    const isGuyed = p.unit ? p.unit.guys.length > 0 : t.guyed;
    const unguyedOverload = guyRequired && !isGuyed;
    const mat = p.material ?? t.poleType;
    if (mat === "wood") {
      const load = WOOD_CLASS_LOAD[p.poleClass];
      if (load) {
        capacity = load * Math.max(0, agh - 2) * 0.65; // NESC Grade B wood strength factor
        usage = capacity > 0 ? (moment / capacity) * 100 : null;
        status = usage == null ? "review" : usage > 100 ? "fail" : usage > 85 ? "warn" : "pass";
      } else notes.push(`No class load for wood class ${p.poleClass}`);
    } else notes.push(`${mat[0]!.toUpperCase()}${mat.slice(1)} capacity needs a manufacturer moment rating`);
    if (unguyedOverload) { notes.push(isEnd ? "Dead-end needs guying — use guyed template" : `Deflection ${defl.toFixed(1)}° needs guying`); status = worst(status, "fail"); }
    if (p.catalogPoleId) { status = worst(status, "review"); notes.push("Preliminary corridor check; validate actual assembly and ratings in Design analysis."); }
    return { id: p.id, deflection_deg: defl, heading_deg: autoHeadingDeg(poles, i), moment_ftlb: moment, capacity_ftlb: capacity, usage_pct: usage, guyRequired, status, notes };
  });

  const counts: Record<Status, number> = { pass: 0, warn: 0, fail: 0, review: 0 };
  for (const x of [...spans, ...poleResults]) counts[x.status]++;
  const status = [...spans, ...poleResults].reduce<Status>((a, x) => worst(a, x.status), "pass");
  return { spans, poles: poleResults, length_ft: length, status, counts };
}

/** Auto-template: ends and sharp angles get the guyed template within the same voltage family. */
export function suggestTemplate(poles: CorridorPole[], i: number, base: string): string {
  if (base.startsWith("trans")) return base;
  const isEnd = i === 0 || i === poles.length - 1;
  return isEnd || deflectionDeg(poles, i) > 15 ? "dist-deadend" : "dist-tangent";
}

// ---------------- 3D digital twin handoff ----------------
export function toDesign(poles: CorridorPole[], s: CorridorSettings, projection?: CorridorProjection): { poles: PoleState[]; spans: Span[] } {
  const origin = poles[0] ?? { lat: 0, lng: 0 };
  const proj = projection ?? createCorridorProjection(suggestUtmCrs(origin.lat, origin.lng), origin);
  const cond = conductorById(s.conductorId); const neut = conductorById(s.neutralId);
  const out: PoleState[] = poles.map((p, i) => {
    const t = templateById(p.templateId);
    const loc = proj.latLngToSceneFt(p.lat, p.lng);
    const embed = p.embedment_ft ?? automaticEmbeddedLength(p.height_ft);
    const atts: Attachment[] = [];
    if (p.unit?.designAttachments) {
      const choices = [...equipmentChoices("crossarms"), ...equipmentChoices("insulatorPin"), ...equipmentChoices("insulatorPost"), ...equipmentChoices("insulatorSuspension"), ...equipmentChoices("insulatorDeadend")];
      atts.push(...p.unit.designAttachments.map(a => {
        const choice = choices.find(c => c.id === a.props["catalogItemId"]);
        return { ...structuredClone(a), props: { ...a.props, ...(choice?.attributes ?? {}) } };
      }));
      for (const dev of p.unit.equipment) {
        const map: Partial<Record<EquipmentItemKey, Attachment["kind"]>> = { transformer: "transformer", fuseCutout: "fuse", arrester: "arrester", streetLight: "streetlight", riser: "riser", grounding: "groundwire", recloser: "regulator", switchDevice: "regulator", capacitor: "regulator", telecom: "poletag" };
        const kind = map[dev.kind];
        if (kind) atts.push({ id: dev.id, kind, name: dev.label, heightFromTop: dev.positionFromTop_ft, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { ...dev.attributes, catalogItemId: dev.propertySet?.catalogCode ?? "" } });
      }
      for (const g of p.unit.guys) atts.push({ id: g.id, kind: "guy", name: g.size, heightFromTop: g.positionFromTop_ft, rotation_deg: g.direction_deg, tilt_deg: 0, mountingAngle_deg: 0, props: { ...g.attributes, guyWireSize: g.size, leadLength_ft: g.lead_ft, ...(g.anchorType ? { anchorType: g.anchorType } : {}), ...(g.anchorCapacity_lb != null ? { anchorHoldingCapacity_lb: g.anchorCapacity_lb } : {}), catalogItemId: g.propertySet?.catalogCode ?? "", hasAnchor: g.hasAnchor === false ? 0 : 1 } });
    } else if (p.unit) {
      for (const arm of p.unit.crossarms) {
        atts.push({
          id: arm.id, kind: "crossarm", name: `${arm.length_ft} ft ${arm.type}`, heightFromTop: arm.positionFromTop_ft,
          rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
          props: { length_ft: arm.length_ft, material: arm.material, armSlots: 0, orientationMode: "auto" },
        });
      }
      for (const ins of p.unit.insulators) {
        atts.push({
          id: ins.id, kind: "insulator", name: `${ins.type} (${ins.phase})`, heightFromTop: ins.positionFromTop_ft,
          rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
          props: {
            phase: ins.phase, offset_ft: ins.offset_ft, style: ins.style, voltageClass: ins.voltageClass,
            ...(ins.crossarmId ? { crossarmId: ins.crossarmId } : {}),
            network: p.poleType === "transmission" ? "transmission" : "primary",
          },
        });
      }
      for (const dev of p.unit.equipment) {
        const kindMap: Partial<Record<EquipmentItemKey, Attachment["kind"]>> = {
          transformer: "transformer", fuseCutout: "fuse", arrester: "arrester", streetLight: "streetlight", riser: "riser", grounding: "groundwire",
        };
        atts.push({
          id: dev.id, kind: kindMap[dev.kind] ?? "transformer", name: dev.label, heightFromTop: dev.positionFromTop_ft,
          rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { ...dev.attributes },
        });
      }
      for (const g of p.unit.guys) {
        atts.push({
          id: g.id, kind: "guy", name: `Down guy (${g.size})`, heightFromTop: g.positionFromTop_ft,
          rotation_deg: g.direction_deg, tilt_deg: 45, mountingAngle_deg: g.direction_deg,
          props: { ...g.attributes, leadLength_ft: g.lead_ft, guyWireSize: g.size, ...(g.anchorType ? { anchorType: g.anchorType } : {}), ...(g.anchorCapacity_lb != null ? { anchorHoldingCapacity_lb: g.anchorCapacity_lb } : {}), hasAnchor: g.hasAnchor === false ? 0 : 1 },
        });
      }
    } else {
      const armId = `${p.id}-arm`;
      if (t.armLength_ft != null) {
        atts.push({ id: armId, kind: "crossarm", name: `${t.armLength_ft} ft crossarm`, heightFromTop: t.armBelowTop_ft, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
          props: { length_ft: t.armLength_ft, armSlots: 0, orientationMode: "auto" } });
      }
      for (const pos of t.positions) {
        atts.push({ id: `${p.id}-ins-${pos.phase}`, kind: "insulator", name: `${pos.role} ${pos.phase}`, heightFromTop: pos.belowTop_ft, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
          props: { phase: pos.phase === "SH" ? "N" : pos.phase, offset_ft: pos.offset_ft, ...(pos.belowTop_ft === t.armBelowTop_ft && pos.role === "phase" ? { crossarmId: armId } : {}), network: pos.role === "phase" ? (t.voltage_kV > 35 ? "transmission" : "primary") : "neutral" } });
      }
      if (t.guyed) {
        atts.push({ id: `${p.id}-guy`, kind: "guy", name: "Down guy", heightFromTop: t.armBelowTop_ft + 0.5, rotation_deg: 0, tilt_deg: 45, mountingAngle_deg: 0, props: { lead_ft: 20, size: "3/8 EHS" } });
      }
    }
    const designerType: PoleState["type"] = p.material === "concrete" ? "concrete" : p.material === "steel" ? "steel" : p.material === "fiberglass" ? "steel" : t.poleType;
    const entry = p.catalogPoleId ? catalogEntry(p.catalogPoleId) : null;
    const attributes = entry ? libraryPatch(entry) : null;
    return {
      id: p.id, label: p.label, type: designerType, height_ft: p.height_ft, poleClass: p.poleClass,
      ...(attributes ? { attributes, ...(Number(attributes["topCircumference_in"]) > 0 ? { topCircumference_in: Number(attributes["topCircumference_in"]) } : {}), ...(Number(attributes["circumference6ftFromButt_in"]) > 0 ? { circumference6ftFromButt_in: Number(attributes["circumference6ftFromButt_in"]) } : {}) } : {}),
      ...(designerType === "wood" ? { species: p.speciesOrGrade ?? "Southern Yellow Pine" } : {}),
      groundEmbed_ft: embed, gpsLat: p.lat, gpsLng: p.lng,
      locationStatus: "map-selected", locationSource: "Smart Corridor Designer",
      attachments: atts, layoutX_ft: loc.x_ft, layoutZ_ft: loc.z_ft,
      headingDeg: autoHeadingDeg(poles, i, proj), compassVisible: true,
      ...(p.groundElev_ft != null ? { groundElevation_ft: p.groundElev_ft, elevationSource: p.elevationSource?.startsWith("LiDAR") ? "pointcloud" as const : p.elevationSource === "Entered elevation" ? "manual" as const : p.elevationSource?.startsWith("Google") ? "google" as const : "unknown" as const, ...(p.elevationDatum ? { elevationDatum: p.elevationDatum } : {}) } : {}),
    };
  });
  const spans: Span[] = [];
  for (let i = 0; i < poles.length - 1; i++) {
    const a = poles[i]!, b = poles[i + 1]!;
    const ta = templateById(a.templateId), tb = templateById(b.templateId);
    const caPosition = proj.latLngToSceneFt(a.lat, a.lng), cbPosition = proj.latLngToSceneFt(b.lat, b.lng);
    const L = Math.hypot(cbPosition.x_ft - caPosition.x_ft, cbPosition.z_ft - caPosition.z_ft);
    if (a.unit && b.unit) {
      for (const ca of a.unit.conductors) {
        const cb = b.unit.conductors.find((x) => x.role === ca.role && x.phase === ca.phase);
        if (!cb) continue;
        const spec = CONDUCTORS.find((c) => ca.size.toLowerCase().includes(c.name.toLowerCase())) ?? (ca.role === "phase" ? cond : neut);
        const H = ca.ratedTension_lb > 0 ? ca.ratedTension_lb : spec.rts_lb * s.tensionPctRTS;
        spans.push({
          id: `${a.id}-${b.id}-${ca.role}-${ca.phase}`, fromPoleId: a.id, toPoleId: b.id,
          fromRef: ca.insulatorId ? `ins:${ca.insulatorId}` : `pole:${a.id}`,
          toRef: cb.insulatorId ? `ins:${cb.insulatorId}` : `pole:${b.id}`,
          conductorType: ca.role === "phase" ? (a.poleType === "transmission" ? "transmission" : "primary") : ca.role === "secondary" || ca.role === "service" ? "secondary" : "neutral",
          size: ca.size, sag_ft: parabolicSag(spec.weight_lbft, L, H), tension_lb: H, span_ft: L,
          color: ca.role === "phase" ? "#c2410c" : "#64748b", phase: ca.phase === "SH" ? "N" : ca.phase, _autoGenerated: true,
          sagAuto: true,
        });
      }
    } else {
      const n = Math.min(ta.positions.length, tb.positions.length);
      for (let k = 0; k < n; k++) {
        const pa = ta.positions[k]!, pb = tb.positions[k]!;
        const spec = pa.role === "phase" ? cond : neut; const H = spec.rts_lb * s.tensionPctRTS;
        spans.push({
          id: `${a.id}-${b.id}-${pa.phase}`, fromPoleId: a.id, toPoleId: b.id,
          fromRef: `ins:${a.id}-ins-${pa.phase}`, toRef: `ins:${b.id}-ins-${pb.phase}`,
          conductorType: pa.role === "phase" ? (ta.voltage_kV > 35 ? "transmission" : "primary") : "neutral",
          size: spec.name, sag_ft: parabolicSag(spec.weight_lbft, L, H), tension_lb: H, span_ft: L,
          color: pa.role === "phase" ? "#c2410c" : "#64748b", phase: pa.phase === "SH" ? "N" : pa.phase, _autoGenerated: true,
          sagAuto: true,
        });
      }
    }
  }
  return { poles: out, spans };
}
