// Data model + derived geometry for the Plan & Profile engineering sheet.
// Everything drawn on the sheet is computed from `SheetData` — nothing in the
// renderer is hard-coded, so editing a station/elevation/height re-derives the
// plan geometry, the profile geometry, the grid, the axes and the annotations.
import { enuFromLatLng } from "@/lib/coordinates";
import { latLngFromEnu } from "@/lib/pointcloud/geo";

export interface Structure {
  id: string;
  profileRouteId?: string;
  /** Optional engineering description shown in the structure callout. */
  description?: string;
  /** Station along the alignment, ft. */
  station: number;
  /** Structure height above ground (ground-to-top), ft. */
  ht: number;
  /** Total pole length, ft (ht + embed), when known. */
  totalLength?: number;
  /** Embedded depth below ground level, ft, when known. */
  embed?: number;
  /** Ground elevation at the structure, ft AMSL. */
  elevation: number;
  /** Normalised plan position (0..1 of the plan frame). */
  px: number;
  py: number;
}

export interface Alignment {
  id: string;
  fromRef?: string;
  toRef?: string;
  fromId: string;
  toId: string;
  color: string;
  /** Actual endpoint conductor heights above each pole ground, when available. */
  fromHeight_ft?: number;
  toHeight_ft?: number;
  /** Actual modeled sag for this span, when available. */
  sag_ft?: number;
  label?: string;
  /** Conductor class (primary, neutral, transmission…) and voltage, when recorded. */
  conductorType?: string;
  voltage_kV?: number;
  /** Conductor size/designation (e.g. "477 ACSR", "#2 ACSR"), when recorded. */
  size?: string;
  /** Electrical phase identifier (e.g. "A", "B", "C", "N"), when recorded. */
  phase?: string;
  /** Human-readable basis for modeled sag (e.g. active NESC load case), when available. */
  sagBasis?: string;
  /** Optional horizontal attachment offsets (ft, world X/Z) from each pole centerline. */
  fromOffsetX_ft?: number;
  fromOffsetZ_ft?: number;
  toOffsetX_ft?: number;
  toOffsetZ_ft?: number;
  /** Legacy annotation fields retained for saved sheet compatibility. */
  upperOffset_ft?: number;
  lowerOffset_ft?: number;
  midDim_ft?: number;
}

export interface Road {
  id: string;
  name: string;
  /** Normalised polyline through the plan frame. */
  pts: Array<[number, number]>;
  width: number; // normalised pavement half-width (of plan height)
}

export interface Building {
  id: string;
  name: string;
  pts: Array<[number, number]>;
}

export interface TitleBlockData {
  project: string;
  road: string;
  drawing: string;
  date: string;
  sheet: string;
  status?: string;
  jobDescription?: string;
  generalNotes?: string[];
}

/** Real local-feet frame behind the normalised plan drawing. */
export interface PlanFrame {
  minX: number;
  minZ: number;
  width: number;
  height: number;
  /** Normalised inset used when mapping world feet into 0..1 plan space. */
  pad: number;
}

/** Geo-referencing of the normalised plan frame, when the project has GPS. */
export interface PlanGeo extends PlanFrame {
  originLat: number;
  originLng: number;
  anchorX?: number;
  anchorZ?: number;
}

export interface SheetData {
  terrainProfiles?: Array<{ spanId: string; routeId?: string; required_ft: number | null; status: "pass" | "warn" | "fail" | "needs_review"; issues: string[]; points: Array<{ st: number; ground: number | null; cable: number }> }>;
  profileStationing?: "recorded" | "independent";
  profileRoutes?: Array<{ id: string; label: string }>;
  /** Plan remains visible; incomplete profile geometry must not be fabricated. */
  profileIssue?: string;
  structures: Structure[];
  alignments: Alignment[];
  roads: Road[];
  buildings?: Building[];
  hScale_ft: number;
  vScale_ft: number;
  /** Derived local-feet frame used by the opt-in crossing layer. */
  planFrame?: PlanFrame;
  geo?: PlanGeo;
  title: TitleBlockData;
}

export type LayerId =
  | "planBackground" | "roads" | "planFeatures" | "structures" | "alignment" | "stationing"
  | "profileGrid" | "existingGround" | "proposedProfile" | "labels" | "dimensions";

export const LAYER_LIST: Array<{ id: LayerId; label: string }> = [
  { id: "planBackground", label: "Plan Background" },
  { id: "roads", label: "Roads" },
  { id: "planFeatures", label: "Buildings / Features" },
  { id: "structures", label: "Structures" },
  { id: "alignment", label: "Alignment" },
  { id: "stationing", label: "Stationing" },
  { id: "profileGrid", label: "Profile Grid" },
  { id: "existingGround", label: "Existing Ground" },
  { id: "proposedProfile", label: "Proposed Profile" },
  { id: "labels", label: "Labels" },
  { id: "dimensions", label: "Dimensions" },
];

export const DEFAULT_SHEET: SheetData = {
  structures: [
    { id: "D1", description: "VC1-3F", station: 0, ht: 34.59, elevation: 628.72, px: 0.14, py: 0.30 },
    { id: "D2", description: "VC7-5F", station: 256.28, ht: 38.5, elevation: 627.69, px: 0.34, py: 0.08 },
    { id: "T1", description: "TRANS STICK 1", station: 556.28, ht: 108, elevation: 633.91, px: 0.14, py: 0.28 },
    { id: "T2", description: "TRANS STICK 2", station: 1263.74, ht: 85.5, elevation: 622.28, px: 0.52, py: 0.30 },
  ],
  alignments: [
    { id: "distribution", fromId: "D1", toId: "D2", color: "#22c55e", upperOffset_ft: 3.4, lowerOffset_ft: 2.6, midDim_ft: 32 },
    { id: "transmission", fromId: "T1", toId: "T2", color: "#dc2626", upperOffset_ft: 13, lowerOffset_ft: 18, midDim_ft: 56 },
  ],
  roads: [
    { id: "R1", name: "Wassar Blvd", pts: [[-0.02, 0.20], [0.58, 0.20]], width: 0.035 },
    { id: "R2", name: "E McCarty Ln", pts: [[0.36, -0.02], [0.36, 1.02]], width: 0.032 },
  ],
  hScale_ft: 50,
  vScale_ft: 20,
  title: {
    project: "MCCARTY CROSSING",
    road: "WASSAR BLVD / E MCCARTY LN",
    drawing: "PLAN AND PROFILE",
    date: new Date().toISOString().slice(0, 10),
    sheet: "1 OF 1",
    status: "PRELIMINARY — FOR REVIEW AND COORDINATION",
    jobDescription: "UTILITY CROSSING CLEARANCE EXHIBIT",
    generalNotes: ["SHOW CLEARANCES BETWEEN PROPOSED LINE AND EXISTING TRANSMISSION LINE AT CROSSING LOCATION."],
  },
};

export function niceStep(range: number, target: number): number {
  const raw = range / Math.max(1, target);
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-6))));
  const candidates = [1, 2, 2.5, 5, 10].map((m) => m * pow);
  return candidates.find((c) => c >= raw) ?? 10 * pow;
}

export interface ProfileExtents {
  stMin: number; stMax: number; stStep: number;
  elMin: number; elMax: number; elStep: number;
}

/** Station + elevation window derived from the structures.
 *  `aspect` = plot height / plot width, so the engineering grid plots square. */
export function computeExtents(data: SheetData, aspect = 0.35): ProfileExtents {
  const st = data.structures.map((s) => s.station).filter(Number.isFinite);
  const scoped = data.structures.filter(s => Number.isFinite(s.station));
  const terrainPoints = data.terrainProfiles?.flatMap(p => p.points) ?? [];
  const grounds = [...scoped.map((s) => s.elevation), ...terrainPoints.flatMap(p => p.ground == null ? [] : [p.ground])].filter(Number.isFinite);
  const tops = [...scoped.map((s) => s.elevation + s.ht), ...terrainPoints.flatMap(p => p.ground == null ? [p.cable] : [p.ground, p.cable])].filter(Number.isFinite);
  const stMin0 = Math.min(...st, 0), stMax0 = Math.max(...st, 100);
  const pad = Math.max(50, (stMax0 - stMin0) * 0.06);
  const stStep = niceStep(stMax0 - stMin0 + 2 * pad, 24);
  const stMin = Math.floor((stMin0 - pad) / stStep) * stStep;
  const stMax = Math.ceil((stMax0 + pad) / stStep) * stStep;

  // Profile sheets commonly use vertical exaggeration; derive a legible
  // elevation interval independently from stationing.
  const gMin = grounds.length ? Math.min(...grounds) : 0;
  const tMax = tops.length ? Math.max(...tops) : gMin + 40;
  const contentSpan = Math.max(40, (tMax - gMin) * 1.45);
  const elStep = niceStep(contentSpan, 6);
  const span = Math.max(contentSpan, elStep * 5);
  const elMin = Math.floor((gMin - Math.max(8, span * 0.05)) / elStep) * elStep;
  const elMax = Math.ceil((elMin + span) / elStep) * elStep;
  return { stMin, stMax, stStep, elMin, elMax, elStep };
}

export interface ProfileGroup {
  alignment: Alignment;
  from: Structure;
  to: Structure;
  length_ft: number;
}

export function profileGroups(data: SheetData): ProfileGroup[] {
  if (data.profileIssue) return [];
  const byId = new Map(data.structures.map((s) => [s.id, s]));
  return data.alignments.flatMap((a) => {
    const from = byId.get(a.fromId), to = byId.get(a.toId);
    if (!from || !to || !Number.isFinite(from.station) || !Number.isFinite(to.station)) return [];
    return [{
      alignment: a, from, to,
      length_ft: Math.abs(to.station - from.station),
    }];
  });
}

// ---------------------------------------------------------------------------
// Conductor / ground longitudinal series (real project geometry only).
// ---------------------------------------------------------------------------

export const FT_PER_DEG_LAT = 364000;

/** Normalised plan position used by `from-design` (pad = 0.08). */
export function planNorm(v: number, min: number, size: number, pad = 0.08): number {
  return pad + ((v - min) / size) * (1 - 2 * pad);
}

export function worldToLatLng(geo: PlanGeo, x: number, z: number): { lat: number; lng: number } {
  return latLngFromEnu(x - (geo.anchorX ?? 0), -(z - (geo.anchorZ ?? 0)), { lat: geo.originLat, lng: geo.originLng });
}

export function latLngToWorld(geo: PlanGeo, lat: number, lng: number): { x: number; z: number } {
  const enu = enuFromLatLng(lat, lng, { lat: geo.originLat, lng: geo.originLng });
  return { x: enu.east_ft + (geo.anchorX ?? 0), z: -enu.north_ft + (geo.anchorZ ?? 0) };
}

export interface SeriesPoint { st: number; el: number; routeId?: string; segmentId?: string }

export interface ConductorSeries {
  id: string;
  label: string;
  color: string;
  points: SeriesPoint[];
  hasSag: boolean;
  /** True when endpoint elevations fell back to the pole top (no attachment ref). */
  approxAttachment: boolean;
}

/** Attachment elevation for one span end, using real pole/attachment data. */
function endElevation(structure: Structure, height?: number): { el: number; exact: boolean } | null {
  if (Number.isFinite(height)) return { el: structure.elevation + (height as number), exact: true };
  if (Number.isFinite(structure.ht)) return { el: structure.elevation + structure.ht, exact: false };
  return null;
}

/** One sampled catenary/chord per span, in station + elevation (ft). */
export function conductorSeries(data: SheetData, samples = 41): ConductorSeries[] {
  return profileGroups(data).flatMap((g) => {
    const a = endElevation(g.from, g.alignment.fromHeight_ft);
    const b = endElevation(g.to, g.alignment.toHeight_ft);
    if (!a || !b) return [];
    const sag = Number.isFinite(g.alignment.sag_ft) ? (g.alignment.sag_ft as number) : 0;
    const shared = data.terrainProfiles?.find(p => p.spanId === g.alignment.id);
    const points: SeriesPoint[] = shared?.points.map(p => ({ st: p.st, el: p.cable })) ?? Array.from({ length: samples }, (_, k) => {
      const t = k / (samples - 1);
      return {
        st: g.from.station + (g.to.station - g.from.station) * t,
        el: a.el + (b.el - a.el) * t - 4 * sag * t * (1 - t),
      };
    });
    return [{
      id: g.alignment.id,
      label: g.alignment.label || g.alignment.id,
      color: g.alignment.color,
      points,
      hasSag: Number.isFinite(g.alignment.sag_ft),
      approxAttachment: !(a.exact && b.exact),
    }];
  });
}

/** Existing ground line through the surveyed structure elevations. */
export function groundSeries(data: SheetData): SeriesPoint[] {
  if (data.profileIssue) return [];
  return groundSegments(data).flat();
}

/** Separate surveyed routes must never acquire interpolated ground between them. */
export function groundSegments(data: SheetData): SeriesPoint[][] {
  if (data.profileIssue) return [];
  if (data.terrainProfiles) {
    const segments: SeriesPoint[][] = [];
    const seen = new Set<string>();
    for (const profile of data.terrainProfiles) {
      const alignment = data.alignments.find(a => a.id === profile.spanId);
      const key = alignment ? [alignment.fromId, alignment.toId].sort().join("|") : profile.spanId;
      if (seen.has(key)) continue;
      seen.add(key);
      let segment: SeriesPoint[] = [];
      for (const p of profile.points) {
        if (p.ground == null || !Number.isFinite(p.ground)) { if (segment.length) segments.push(segment); segment = []; continue; }
        segment.push({ st: p.st, el: p.ground, segmentId: `${profile.spanId}:${segments.length}`, ...(profile.routeId ? { routeId: profile.routeId } : {}) });
      }
      if (segment.length) segments.push(segment);
    }
    return segments;
  }
  const groups = new Map<string, Structure[]>();
  for (const s of data.structures) {
    if (!Number.isFinite(s.station) || !Number.isFinite(s.elevation)) continue;
    const key = s.profileRouteId ?? "";
    const group = groups.get(key) ?? [];
    group.push(s); groups.set(key, group);
  }
  return [...groups].map(([key, group]) => group.sort((a, b) => a.station - b.station)
    .map(s => ({ st: s.station, el: s.elevation, ...(data.profileRoutes && key ? { routeId: key } : {}) })));
}

/** Linear interpolation along a series; null outside its station range. */
export function elevationAt(points: SeriesPoint[], st: number): number | null {
  if (points.length === 0) return null;
  if (points.length === 1) return Math.abs(points[0].st - st) < 1e-6 ? points[0].el : null;
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i - 1], q = points[i];
    if (!p || !q) continue;
    if (p.routeId !== q.routeId) continue;
    if (p.segmentId !== q.segmentId) continue;
    const lo = Math.min(p.st, q.st), hi = Math.max(p.st, q.st);
    if (st >= lo - 1e-6 && st <= hi + 1e-6) {
      const span = q.st - p.st;
      if (Math.abs(span) < 1e-9) return p.el;
      return p.el + ((st - p.st) / span) * (q.el - p.el);
    }
  }
  return null;
}

export type PickTarget = { kind: "conductor"; seriesId: string } | { kind: "ground"; routeId?: string };

export interface ClearancePick {
  target: PickTarget;
  st: number;
  el: number;
}

export interface Measurement {
  id: string;
  a: ClearancePick;
  b: ClearancePick;
  /** Optional user text; when absent the computed value is shown. */
  label?: string;
  color: string;
  textSize: number;
  arrowSize: number;
  /** Label offset from the dimension line, sheet points. */
  dx: number;
  dy: number;
}

export interface MeasurementGeometry {
  st: number;
  elTop: number;
  elBottom: number;
  value_ft: number;
  /** True when the two picks were made at different stations. */
  projected: boolean;
}

/** Recompute a measurement from the *current* geometry (vertical at pick A). */
export function measurementGeometry(
  m: Measurement,
  series: ConductorSeries[],
  ground: SeriesPoint[],
): MeasurementGeometry | null {
  const at = (pick: ClearancePick, st: number): number | null => {
    const target = pick.target;
    if (target.kind === "ground") return elevationAt(target.routeId ? ground.filter(p => p.routeId === target.routeId) : ground, st);
    const id = target.seriesId;
    const s = series.find((c) => c.id === id);
    return s ? elevationAt(s.points, st) : null;
  };
  const st = m.a.st;
  const ea = at(m.a, st);
  const eb = at(m.b, st) ?? at(m.b, m.b.st);
  if (!Number.isFinite(ea) || !Number.isFinite(eb)) return null;
  const top = Math.max(ea as number, eb as number), bottom = Math.min(ea as number, eb as number);
  return { st, elTop: top, elBottom: bottom, value_ft: top - bottom, projected: Math.abs(m.a.st - m.b.st) > 0.01 };
}
