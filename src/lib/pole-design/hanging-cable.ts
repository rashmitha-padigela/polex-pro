// Hanging (single-support) cable loads on one pole. The far end is either a
// remote fixed support at a known horizontal distance (building, wall, anchor)
// or a free vertical drop. No second pole is required or created.
import { getConductorSpec } from "@/lib/conductors";

export type HangingMode = "span" | "drop";
export interface HangingCable {
  id: string; label: string; mode: HangingMode;
  /** Library conductor id, or "custom" to use the entered properties. */
  size: string;
  weight_lb_per_ft?: number; diameter_in?: number; ratedStrength_lb?: number;
  /** Horizontal distance to the remote support (span) or hanging length (drop), ft. */
  distance_ft: number;
  /** Attachment height measured down from the pole top, ft. */
  heightFromTop_ft: number;
  /** Plan direction toward the remote support, degrees from +X toward +Z. */
  direction_deg: number;
  /** Mid-span sag (span mode); used for parabolic tension when tension is blank. */
  sag_ft?: number;
  tension_lb?: number;
  notes?: string;
  /** Optional hardware mount: "arm:<crossarmId>:<slot>" or "ins:<insulatorId>". Blank = pole face. */
  mountRef?: string;
  /** Extra drop below the mount's height, ft (mounted cables only). */
  belowMount_ft?: number;
}
export interface HangingProps { weight: number; diameter_in: number; rated: number | null; source: string }
export interface HangingPoint { x: number; y: number; z: number }

const pos = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;

export function hangingProps(c: HangingCable): HangingProps | null {
  if (c.size !== "custom") {
    const s = getConductorSpec(c.size);
    return s ? { weight: s.weight_lb_per_ft, diameter_in: s.diameter_in, rated: s.ratedStrength_lb, source: s.id } : null;
  }
  const w = pos(c.weight_lb_per_ft), d = pos(c.diameter_in);
  return w && d ? { weight: w, diameter_in: d, rated: pos(c.ratedStrength_lb), source: "Entered properties" } : null;
}

/** Bare-cable horizontal tension: entered value, else parabolic H = w·L²/(8·sag). Drops carry none. */
export function hangingTension(c: HangingCable, weight_lb_ft: number): number | null {
  if (c.mode === "drop") return 0;
  if (typeof c.tension_lb === "number" && Number.isFinite(c.tension_lb) && c.tension_lb >= 0) return c.tension_lb;
  const sag = pos(c.sag_ft), L = pos(c.distance_ft);
  return sag && L ? weight_lb_ft * L * L / (8 * sag) : null;
}

/** Mid-span sag: entered value, else the parabolic equivalent of entered tension. */
export function hangingSag(c: HangingCable, weight_lb_ft: number): number | null {
  if (c.mode === "drop") return 0;
  if (typeof c.sag_ft === "number" && Number.isFinite(c.sag_ft) && c.sag_ft >= 0) return c.sag_ft;
  const L = pos(c.distance_ft), T = pos(c.tension_lb);
  return L && T ? weight_lb_ft * L * L / (8 * T) : null;
}

/** Shared local-frame cable curve (ft); +Y is above the pole base and direction is +X toward +Z. */
export function hangingCablePoints(c: HangingCable, above_ft: number, startRadius_ft = 0, segments = 30): HangingPoint[] | null {
  const p = hangingProps(c), L = pos(c.distance_ft), h = above_ft - c.heightFromTop_ft;
  const sag = p ? hangingSag(c, p.weight) : null;
  if (!p || !L || !Number.isFinite(h) || h <= 0 || sag === null || (c.mode === "span" && !Number.isFinite(c.direction_deg)) || (c.mode === "drop" && L > h)) return null;
  const a = (Number.isFinite(c.direction_deg) ? c.direction_deg : 0) * Math.PI / 180;
  const ux = Math.cos(a), uz = Math.sin(a), r = Number.isFinite(startRadius_ft) ? Math.max(0, startRadius_ft) : 0;
  const start = { x: ux * r, y: h, z: uz * r };
  const end = c.mode === "drop" ? { x: start.x, y: h - L, z: start.z } : { x: ux * L, y: h, z: uz * L };
  const count = Math.max(2, Math.floor(segments));
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count;
    return { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t - 4 * sag * t * (1 - t), z: start.z + (end.z - start.z) * t };
  });
}

export interface MountableAttachment { id: string; kind: string; heightFromTop: number }

/** Resolve a hardware-mounted cable to its effective attachment height (ft below top).
 *  The mount's own height is authoritative; a missing mount yields NaN so validation flags it. */
export function resolveHangingMount(c: HangingCable, attachments: MountableAttachment[]): HangingCable {
  if (!c.mountRef) return c;
  const [kind, id] = c.mountRef.split(":");
  const m = attachments.find(a => a.id === id && a.kind === (kind === "arm" ? "crossarm" : "insulator"));
  const below = Number.isFinite(c.belowMount_ft) ? Math.max(0, c.belowMount_ft as number) : 0;
  return { ...c, heightFromTop_ft: m ? m.heightFromTop + below : NaN };
}

/** Explicit validation reasons; empty when the cable can be analysed. */
export function hangingIssues(c: HangingCable, above_ft: number): string[] {
  const out: string[] = [];
  const p = hangingProps(c);
  if (c.mountRef && !Number.isFinite(c.heightFromTop_ft)) out.push("mounting crossarm/insulator no longer exists");
  if (!p) out.push(c.size === "custom" ? "custom weight (lb/ft) and diameter (in)" : `conductor "${c.size}" not in library`);
  if (!pos(c.distance_ft)) out.push(c.mode === "drop" ? "hanging length" : "distance to remote support");
  if (!Number.isFinite(c.heightFromTop_ft) || c.heightFromTop_ft < 0 || c.heightFromTop_ft >= above_ft) out.push("attachment height within the above-ground pole");
  if (c.mode === "span" && !Number.isFinite(c.direction_deg)) out.push("direction to remote support");
  if (c.mode === "span" && p && hangingTension(c, p.weight) === null) out.push("tension or sag");
  if (c.mode === "drop" && pos(c.distance_ft) && c.distance_ft > above_ft - c.heightFromTop_ft) out.push("drop length shorter than attachment height (cable would lie on the ground)");
  return out;
}

export interface HangingLoad { h_ft: number; vertical_lb: number; wind_lb: number; tension_lb: number; ux: number; uz: number; windArm_ft: number }

/** Factored cable loads at the pole for one load case. Pole carries half the span (span) or all of it (drop). */
export function hangingLoad(c: HangingCable, above_ft: number, w: { wind_psf: number; ice_in: number; kConstant_lbft: number }, f: { vertical: number; wind: number; tension: number }): HangingLoad | null {
  const p = hangingProps(c); if (!p || hangingIssues(c, above_ft).length) return null;
  const ice = w.ice_in / 12, r = p.diameter_in / 24;
  const perFt = p.weight + 57 * Math.PI * ((r + ice) ** 2 - r ** 2);
  const L = c.mode === "span" ? c.distance_ft / 2 : c.distance_ft;
  const h = above_ft - c.heightFromTop_ft;
  const windPerFt = w.wind_psf * (p.diameter_in / 12 + 2 * ice) + (w.wind_psf > 0 && c.mode === "span" ? w.kConstant_lbft : 0);
  const a = c.direction_deg * Math.PI / 180;
  const T = hangingTension(c, p.weight) ?? 0;
  return {
    h_ft: h, vertical_lb: f.vertical * perFt * L, wind_lb: f.wind * windPerFt * L, tension_lb: f.tension * T,
    ux: Math.cos(a), uz: Math.sin(a),
    // A drop's wind acts at its mid-height, not at the attachment.
    windArm_ft: c.mode === "drop" ? h - c.distance_ft / 2 : h,
  };
}
