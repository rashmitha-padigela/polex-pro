// Automatic Plan & Profile clearances, computed only from sheet geometry and
// codified NESC tables. Missing data or uncodified pairs yield "needs_review",
// never an invented requirement.
import { requiredGroundClearance, requiredWireWireSeparation } from "@/components/pole-designer/nesc";
import { elevationAt, type Alignment, type ConductorSeries, type SeriesPoint, type SheetData } from "./model";

export type AutoClearanceKind = "ground" | "conductor_vertical" | "structure_vertical" | "structure_horizontal";
export type AutoClearanceStatus = "pass" | "warn" | "fail" | "needs_review";
export type LineClass = "distribution" | "transmission" | "unknown";

export interface AutoClearance {
  id: string;
  kind: AutoClearanceKind;
  view: "profile" | "plan";
  lineClass: LineClass;
  label: string;
  measured_ft: number;
  required_ft: number | null;
  status: AutoClearanceStatus;
  rule: string;
  reason?: string;
  /** Profile anchors (station / elevations); plan anchors are normalised plan coords. */
  st: number;
  elTop?: number;
  elBottom?: number;
  planA?: [number, number];
  planB?: [number, number];
  spanIds: string[];
}

export const AUTO_KIND_LABEL: Record<AutoClearanceKind, string> = {
  ground: "Ground (vertical)",
  conductor_vertical: "Conductor to conductor (vertical)",
  structure_vertical: "Structure (vertical)",
  structure_horizontal: "Structure (horizontal)",
};

/** Within this margin above the requirement a clearance is flagged as a warning. */
export const WARN_MARGIN_FT = 0.5;

export function clearanceStatus(measured: number, required: number | null): AutoClearanceStatus {
  if (required == null || !Number.isFinite(measured)) return "needs_review";
  if (measured < required) return "fail";
  if (measured < required + WARN_MARGIN_FT) return "warn";
  return "pass";
}

export function lineClassOf(type?: string, kv?: number | null): LineClass {
  if (type === "transmission" || (kv != null && kv >= 69)) return "transmission";
  if (type && ["primary", "secondary", "neutral", "communication"].includes(type)) return "distribution";
  if (kv != null) return "distribution";
  return "unknown";
}

export function computeAutoClearances(data: SheetData, conductors: ConductorSeries[], ground: SeriesPoint[]): AutoClearance[] {
  if (data.profileIssue) return [];
  const out: AutoClearance[] = [];
  const alignById = new Map(data.alignments.map((a) => [a.id, a]));
  const structById = new Map(data.structures.map((s) => [s.id, s]));
  const meta = (id: string) => {
    const a = alignById.get(id);
    const type = a?.conductorType;
    const kv = a?.voltage_kV ?? null;
    return { a, type, kv, cls: lineClassOf(type, kv) };
  };

  // Ground: lowest point of each conductor above interpolated ground.
  for (const c of conductors) {
    const m = meta(c.id);
    const routeId = m.a ? structById.get(m.a.fromId)?.profileRouteId : undefined;
    const routeGround = routeId ? ground.filter(p => p.routeId === routeId) : ground;
    const sharedTerrain = data.terrainProfiles?.find(p => p.spanId === c.id);
    let best: { st: number; el: number; g: number; d: number } | null = null;
    for (const p of c.points) {
      const g = elevationAt(routeGround, p.st);
      if (g == null) continue;
      const d = p.el - g;
      if (!best || d < best.d) best = { st: p.st, el: p.el, g, d };
    }
    if (!best) continue;
    const req = sharedTerrain ? sharedTerrain.required_ft : m.type ? requiredGroundClearance(m.type, m.kv) : null;
    out.push({
      id: `auto-gnd-${c.id}`, kind: "ground", view: "profile", lineClass: m.cls, label: c.label,
      measured_ft: best.d, required_ft: req, status: sharedTerrain?.status ?? clearanceStatus(best.d, req), rule: "NESC 232, Table 232-1",
      reason: sharedTerrain?.issues.length ? sharedTerrain.issues.join(" ") : req == null ? (m.type ? "Voltage missing or not codified for this conductor." : "Conductor type missing.") : !c.hasSag ? "No sag data — chord used." : undefined,
      st: best.st, elTop: best.el, elBottom: best.g, spanIds: [c.id],
    });
  }

  // Conductor to conductor: minimum vertical separation where station ranges overlap.
  for (let i = 0; i < conductors.length; i++) for (let j = i + 1; j < conductors.length; j++) {
    const A = conductors[i], Bc = conductors[j];
    if (!A || !Bc || !A.points.length || !Bc.points.length) continue;
    const aa = alignById.get(A.id), bb = alignById.get(Bc.id);
    // A shared station number is not a physical crossing between independent circuits.
    if (aa && bb && structById.get(aa.fromId)?.profileRouteId !== structById.get(bb.fromId)?.profileRouteId) continue;
    const endpointKeys = (a: Alignment) => a.fromRef && a.toRef
      ? [`${a.fromId}:${a.fromRef}`, `${a.toId}:${a.toRef}`].sort().join("|") : null;
    if (aa && bb && endpointKeys(aa) && endpointKeys(aa) === endpointKeys(bb)
      && aa.phase === bb.phase && aa.conductorType === bb.conductorType && aa.sag_ft === bb.sag_ft) continue;
    const aLo = Math.min(A.points[0].st, A.points[A.points.length - 1].st), aHi = Math.max(A.points[0].st, A.points[A.points.length - 1].st);
    const bLo = Math.min(Bc.points[0].st, Bc.points[Bc.points.length - 1].st), bHi = Math.max(Bc.points[0].st, Bc.points[Bc.points.length - 1].st);
    const lo = Math.max(aLo, bLo), hi = Math.min(aHi, bHi);
    if (hi - lo < 1) continue;
    let best: { st: number; top: number; bot: number; d: number } | null = null;
    for (let k = 0; k <= 40; k++) {
      const st = lo + ((hi - lo) * k) / 40;
      const ea = elevationAt(A.points, st), eb = elevationAt(Bc.points, st);
      if (ea == null || eb == null) continue;
      const d = Math.abs(ea - eb);
      if (!best || d < best.d) best = { st, top: Math.max(ea, eb), bot: Math.min(ea, eb), d };
    }
    if (!best) continue;
    const ma = meta(A.id), mb = meta(Bc.id);
    const req = ma.type && mb.type ? requiredWireWireSeparation(ma.type, mb.type) : null;
    const approximate = A.approxAttachment || Bc.approxAttachment;
    out.push({
      id: `auto-ww-${A.id}-${Bc.id}`, kind: "conductor_vertical", view: "profile",
      lineClass: ma.cls === "transmission" || mb.cls === "transmission" ? "transmission" : ma.cls === "unknown" || mb.cls === "unknown" ? "unknown" : "distribution",
      label: `${A.label} ↔ ${Bc.label}`, measured_ft: best.d, required_ft: req, status: approximate ? "needs_review" : clearanceStatus(best.d, req),
      rule: "NESC 235, Table 235-5", reason: approximate ? "Attachment references missing — pole-top fallback cannot establish wire spacing." : req == null ? "Conductor class pair not codified or missing." : undefined,
      st: best.st, elTop: best.top, elBottom: best.bot, spanIds: [A.id, Bc.id],
    });
  }

  // Structures passed by a span (not its endpoints): vertical in profile, horizontal in plan.
  for (const c of conductors) {
    const a = alignById.get(c.id);
    if (!a) continue;
    const from = structById.get(a.fromId), to = structById.get(a.toId);
    if (!from || !to) continue;
    const m = meta(c.id);
    const lo = Math.min(from.station, to.station), hi = Math.max(from.station, to.station);
    const normLen = Math.hypot(to.px - from.px, to.py - from.py);
    const ftPerNorm = normLen > 1e-9 ? (hi - lo) / normLen : null;
    for (const s of data.structures) {
      if (s.profileRouteId !== from.profileRouteId) continue;
      if (s.id === from.id || s.id === to.id || !(s.station > lo && s.station < hi)) continue;
      const el = elevationAt(c.points, s.station);
      const top = s.elevation + s.ht;
      if (el != null && Number.isFinite(top)) {
        const d = el - top;
        out.push({
          id: `auto-sv-${c.id}-${s.id}`, kind: "structure_vertical", view: "profile", lineClass: m.cls,
          label: `${c.label} over ${s.description ?? s.id}`, measured_ft: d, required_ft: null, status: d < 0 ? "fail" : "needs_review",
          rule: "NESC 234", reason: d < 0 ? "Conductor passes below the structure top." : "Requirement depends on structure type — review.",
          st: s.station, elTop: Math.max(el, top), elBottom: Math.min(el, top), spanIds: [c.id],
        });
      }
      if (ftPerNorm != null) {
        const dx = to.px - from.px, dy = to.py - from.py;
        const t = Math.max(0, Math.min(1, ((s.px - from.px) * dx + (s.py - from.py) * dy) / (normLen * normLen)));
        const foot: [number, number] = [from.px + dx * t, from.py + dy * t];
        const d = Math.hypot(s.px - foot[0], s.py - foot[1]) * ftPerNorm;
        out.push({
          id: `auto-sh-${c.id}-${s.id}`, kind: "structure_horizontal", view: "plan", lineClass: m.cls,
          label: `${c.label} beside ${s.description ?? s.id}`, measured_ft: d, required_ft: null, status: "needs_review",
          rule: "NESC 234", reason: "Horizontal requirement depends on structure type — review.",
          st: s.station, planA: foot, planB: [s.px, s.py], spanIds: [c.id],
        });
      }
    }
  }
  return out;
}

export function summarize(list: AutoClearance[]) {
  const count = (s: AutoClearanceStatus) => list.filter((c) => c.status === s).length;
  return { total: list.length, pass: count("pass"), warn: count("warn"), fail: count("fail"), review: count("needs_review") };
}

/**
 * Pick one governing (minimum clearance) ground-clearance callout per span pole-pair
 * so multi-phase parallel spans display one clean mid-span ground dimension arrow
 * instead of stacked overlapping arrows. If a clearance in a pole-pair is highlighted,
 * that clearance takes precedence.
 */
export function governingGroundClearances(
  clearances: AutoClearance[],
  alignments: Alignment[],
  highlightId?: string | null,
): AutoClearance[] {
  const pairBySpan = new Map<string, string>();
  for (const a of alignments) {
    const key = a.fromId < a.toId ? `${a.fromId}|${a.toId}` : `${a.toId}|${a.fromId}`;
    pairBySpan.set(a.id, key);
  }
  const bestByPair = new Map<string, AutoClearance>();
  for (const c of clearances) {
    if (c.kind !== "ground" || c.view !== "profile" || c.elTop == null || c.elBottom == null) continue;
    const spanId = c.spanIds[0] ?? c.id;
    const pairKey = pairBySpan.get(spanId) ?? spanId;
    const prev = bestByPair.get(pairKey);
    if (!prev) {
      bestByPair.set(pairKey, c);
      continue;
    }
    if (highlightId && c.id === highlightId) {
      bestByPair.set(pairKey, c);
    } else if ((!highlightId || prev.id !== highlightId) && c.measured_ft < prev.measured_ft) {
      bestByPair.set(pairKey, c);
    }
  }
  return [...bestByPair.values()];
}

/**
 * Resolve vertical Y positions for profile clearance badges so stacked PASS/FAIL
 * callouts at the same pole/station never overlap each other.
 */
export function layoutProfileClearanceBadges(
  items: Array<{ id: string; x: number; y: number; h: number }>,
  bounds: { minY: number; maxY: number },
  xOverlapPx = 115,
  gapPx = 3,
): Record<string, number> {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const placed: Array<{ x: number; y: number; h: number }> = [];
  const out: Record<string, number> = {};
  for (const item of sorted) {
    let y = Math.max(bounds.minY, Math.min(bounds.maxY - item.h, item.y));
    for (let pass = 0; pass < 8; pass += 1) {
      const blocker = placed.find(
        (p) => Math.abs(p.x - item.x) < xOverlapPx && y < p.y + p.h + gapPx && y + item.h + gapPx > p.y,
      );
      if (!blocker) break;
      const below = blocker.y + blocker.h + gapPx;
      const above = blocker.y - item.h - gapPx;
      if (below + item.h <= bounds.maxY) y = below;
      else if (above >= bounds.minY) y = above;
      else { y = below; break; }
    }
    placed.push({ x: item.x, y, h: item.h });
    out[item.id] = y;
  }
  return out;
}
