/**
 * Explicit Pole-to-Pole Span creation, conductor-to-attachment matching,
 * connection validation warnings, and span split / merge topology operations.
 */
import { aboveGroundHeight, automaticEmbeddedLength } from "@/components/pole-designer/types";
import {
  CONDUCTORS, toDesign,
  conductorById,
  requiredGroundClearance,
  templateById,
  wireCase,
  type CorridorPole,
  type CorridorSettings,
  type CorridorUnitConductor,
  type SimCase,
  type Status,
} from "./engine";
import { effectiveAttachments, resolveEndpointLocal } from "@/lib/exporters/scene-geometry";
import { rotatePoleOffset } from "@/lib/pole-assembly/pole-frame";
import { corridorGround } from "./terrain";
import { catenaryPoints } from "./curves";
import { getPointCloudState } from "@/lib/pointcloud/store";
import { getConductorSpec } from "@/lib/conductors";
import { distance3DFt, type CorridorProjection } from "./coords";
import { buildUnitFromPalette, templateIdFromPalette, type CorridorAttributePalette, type PolePropertySet } from "./palette";

export interface SpanConductorLink {
  id: string;
  fromPoint?: [number, number, number];
  toPoint?: [number, number, number];
  role: CorridorUnitConductor["role"];
  phase: string;
  fromAttachmentId: string;
  toAttachmentId: string;
  fromOffset_ft: number;
  toOffset_ft: number;
  fromTop_ft: number;
  toTop_ft: number;
  conductorSize: string;
  sag_ft: number;
  tension_lb: number;
  swing_deg: number;
  clearance_ft: number | null;
  required_ft: number;
  status: Status;
  warnings: string[];
}

export interface CorridorSpanRecord {
  id: string;
  fromPoleId: string;
  toPoleId: string;
  horizontal_ft: number;
  length3D_ft: number;
  links: SpanConductorLink[];
  minClearance_ft: number | null;
  status: Status;
  warnings: string[];
  note?: string;
}

const worst = (a: Status, b: Status): Status => {
  const r: Record<Status, number> = { pass: 0, warn: 1, review: 2, fail: 3 };
  return r[a] >= r[b] ? a : b;
};

function matchConductorSpec(sizeName: string, fallbackId: string) {
  const lower = sizeName.toLowerCase();
  const found = CONDUCTORS.find(c => c.name.toLowerCase() === lower);
  return found ?? (sizeName ? null : conductorById(fallbackId));
}

function parseVoltageKv(v?: string): number {
  if (!v) return 12.47;
  const m = v.match(/([\d.]+)\s*kV/i);
  if (m && m[1]) return Number(m[1]) || 12.47;
  return 0.24;
}

function poleConductors(p: CorridorPole, s: CorridorSettings): CorridorUnitConductor[] {
  if (p.unit) return p.unit.conductors;
  const t = templateById(p.templateId);
  return t.positions.map((pos) => {
    const spec = pos.role === "phase" ? conductorById(s.conductorId) : conductorById(s.neutralId);
    return {
      id: `${p.id}-legacy-${pos.phase}`,
      role: pos.role === "shield" ? "static" : pos.role,
      phase: pos.phase,
      size: spec.name,
      stranding: "",
      ratedTension_lb: spec.rts_lb * s.tensionPctRTS,
      offset_ft: pos.offset_ft,
      positionFromTop_ft: pos.belowTop_ft,
    };
  });
}

function poleHasDeadend(p: CorridorPole): boolean {
  if (p.unit) {
    return p.unit.insulators.some((ins) => ins.style === "deadend") ||
      p.unit.crossarms.some((arm) => arm.type.toLowerCase().includes("deadend"));
  }
  return templateById(p.templateId).guyed;
}

function attachAgl(p: CorridorPole, belowTop_ft: number): number {
  const embed = p.embedment_ft ?? automaticEmbeddedLength(p.height_ft);
  return aboveGroundHeight({ height_ft: p.height_ft, groundEmbed_ft: embed }) - belowTop_ft;
}

/** Build explicit validated Span records for consecutive poles in a route. */
export function buildCorridorSpans(
  poles: CorridorPole[],
  settings: CorridorSettings,
  sim: SimCase,
  proj: CorridorProjection,
): CorridorSpanRecord[] {
  const out: CorridorSpanRecord[] = [];
  const design = toDesign(poles, settings, proj);
  for (let i = 0; i < poles.length - 1; i++) {
    const a = poles[i]!;
    const b = poles[i + 1]!;
    const { horizontal_ft, length3D_ft } = distance3DFt(a, b, proj);
    const condsA = poleConductors(a, settings);
    const condsB = poleConductors(b, settings);
    const kV = Math.max(
      parseVoltageKv(a.propertySet?.voltageClass) || templateById(a.templateId).voltage_kV,
      parseVoltageKv(b.propertySet?.voltageClass) || templateById(b.templateId).voltage_kV,
    );
    const spanWarnings: string[] = [];

    if (a.propertySet?.phaseConfig && b.propertySet?.phaseConfig && a.propertySet.phaseConfig !== b.propertySet.phaseConfig) {
      spanWarnings.push(`Phase mismatch: ${a.label} (${a.propertySet.phaseConfig}) → ${b.label} (${b.propertySet.phaseConfig})`);
    }

    const matchedB = new Set<string>();
    const links: SpanConductorLink[] = [];

    for (const ca of condsA) {
      const cb = condsB.find((c) => c.role === ca.role && c.phase === ca.phase && !matchedB.has(c.id));
      if (!cb) {
        spanWarnings.push(`Conductor ${ca.role} (${ca.phase}) on ${a.label} has no matching attachment on ${b.label}`);
        continue;
      }
      matchedB.add(cb.id);
      const linkWarnings: string[] = [];
      if (ca.size !== cb.size && !poleHasDeadend(a) && !poleHasDeadend(b)) {
        const msg = `Conductor size changes (${ca.size} → ${cb.size}) without a deadend/splice`;
        linkWarnings.push(msg);
        spanWarnings.push(`${ca.phase}: ${msg}`);
      }

      const spec = matchConductorSpec(ca.size, ca.role === "phase" ? settings.conductorId : settings.neutralId);
      if (!spec) { spanWarnings.push(`Conductor ${ca.size}: Not in catalog; sag cannot be verified.`); continue; }
      const H0 = ca.ratedTension_lb > 0 ? ca.ratedTension_lb : spec.rts_lb * settings.tensionPctRTS;
      const endpoint = (cp: CorridorPole, c: CorridorUnitConductor): [number, number, number] | null => {
        const dp = design.poles.find(p => p.id === cp.id); if (!dp || !c.insulatorId) return null;
        const atts = effectiveAttachments(dp, design.poles, design.spans);
        const v = resolveEndpointLocal(`ins:${c.insulatorId}`, atts, aboveGroundHeight(dp), dp.type, dp);
        if (!v) return null; const rotated = rotatePoleOffset(v, dp);
        return [dp.layoutX_ft + rotated.x, (cp.groundElev_ft ?? 0) + rotated.y, (dp.layoutZ_ft ?? 0) + rotated.z];
      };
      const fromPoint = endpoint(a, ca), toPoint = endpoint(b, cb);
      if (a.unit?.designAttachments && (!fromPoint || !toPoint)) linkWarnings.push("Missing or unresolved catalog attachment; endpoint requires review.");
      const r = wireCase(spec, Math.max(horizontal_ft, 1), H0, sim);
      const reqRole = ca.role === "phase" ? "phase" : ca.role === "static" ? "shield" : "neutral";
      const req = requiredGroundClearance(reqRole, kV);
      let clr: number | null = null;
      let st: Status = "review";
      if (a.groundElev_ft != null && b.groundElev_ft != null && horizontal_ft > 0) {
        const za = a.groundElev_ft + attachAgl(a, ca.positionFromTop_ft);
        const zb = b.groundElev_ft + attachAgl(b, cb.positionFromTop_ft);
        let min = Infinity;
        for (let j = 0; j <= 40; j++) {
          const t = j / 40;
          const start: [number, number, number] = fromPoint ?? [0, za, 0];
          const finish: [number, number, number] = toPoint ?? [horizontal_ft, zb, 0];
          const point = catenaryPoints(start, finish, r.sag_ft, 40)[j];
          if (!point) { min = NaN; break; }
          const ll = proj.sceneFtToLatLng(point[0], point[2]); const surveyed = corridorGround(ll.lat, ll.lng);
          const pc = getPointCloudState();
          if ((pc.datasets.length || pc.terrain) && !surveyed) { min = NaN; break; }
          const ground = surveyed?.elevation_ft ?? a.groundElev_ft + (b.groundElev_ft - a.groundElev_ft) * t;
          min = Math.min(min, point[1] - ground);
        }
        clr = Number.isFinite(min) ? min : null;
        st = clr == null ? "review" : clr < req ? "fail" : clr < req + 1 ? "warn" : a.catalogPoleId || b.catalogPoleId ? "review" : "pass";
      }
      if (r.tension_lb > spec.rts_lb * 0.6) st = worst(st, "fail");
      if (linkWarnings.length) st = worst(st, "warn");

      links.push({
        id: `${a.id}->${b.id}:${ca.role}:${ca.phase}`,
        ...(fromPoint && toPoint ? { fromPoint, toPoint } : {}),
        role: ca.role,
        phase: ca.phase,
        fromAttachmentId: ca.insulatorId ?? ca.id,
        toAttachmentId: cb.insulatorId ?? cb.id,
        fromOffset_ft: ca.offset_ft,
        toOffset_ft: cb.offset_ft,
        fromTop_ft: ca.positionFromTop_ft,
        toTop_ft: cb.positionFromTop_ft,
        conductorSize: ca.size,
        sag_ft: r.sag_ft,
        tension_lb: r.tension_lb,
        swing_deg: r.swing_deg,
        clearance_ft: clr,
        required_ft: req,
        status: st,
        warnings: linkWarnings,
      });
    }

    for (const cb of condsB) {
      if (!matchedB.has(cb.id)) {
        spanWarnings.push(`Conductor ${cb.role} (${cb.phase}) on ${b.label} has no matching attachment on ${a.label}`);
      }
    }

    const minC = links.reduce<number | null>(
      (m, w) => (w.clearance_ft == null ? m : m == null ? w.clearance_ft : Math.min(m, w.clearance_ft)),
      null,
    );
    let status = links.reduce<Status>((acc, w) => worst(acc, w.status), links.length ? "pass" : "review");
    if (spanWarnings.length) status = worst(status, "warn");
    out.push({
      id: `${a.id}->${b.id}`,
      fromPoleId: a.id,
      toPoleId: b.id,
      horizontal_ft,
      length3D_ft,
      links,
      minClearance_ft: minC,
      status,
      warnings: spanWarnings,
      ...(a.groundElev_ft == null || b.groundElev_ft == null ? { note: "Ground elevation missing at an end pole" } : {}),
    });
  }
  return out;
}

/** Insert a new pole into the middle of an existing span (splitting A->B into A->newPole->B). */
export function insertPoleIntoSpan(poles: CorridorPole[], spanId: string, newPole: CorridorPole): CorridorPole[] {
  const [fromId, toId] = spanId.split("->");
  const fromIdx = poles.findIndex((p) => p.id === fromId);
  const toIdx = poles.findIndex((p) => p.id === toId);
  if (fromIdx >= 0 && toIdx === fromIdx + 1) {
    return [...poles.slice(0, toIdx), newPole, ...poles.slice(toIdx)];
  }
  return [...poles, newPole];
}

/** Delete poles by ID so neighbors automatically merge into a connected span. */
export function removePolesAndMerge(poles: CorridorPole[], removeIds: Set<string>): CorridorPole[] {
  return poles.filter((p) => !removeIds.has(p.id));
}

/** Apply mid-route palette edits to selected poles or all poles, keeping each pole's coordinates and ID intact. */
export function applyPaletteToExistingPoles(
  poles: CorridorPole[],
  palette: CorridorAttributePalette,
  scope: "selected" | "all",
  selectedIds: Set<string>,
): CorridorPole[] {
  return poles.map((p) => {
    if (scope === "selected" && !selectedIds.has(p.id)) return p;
    return {
      ...p,
      catalogPoleId: palette.poleCatalogId, assemblyUnitCode: palette.unitCode,
      templateId: templateIdFromPalette(palette),
      poleType: palette.poleType,
      material: palette.material,
      speciesOrGrade: palette.speciesOrGrade,
      height_ft: palette.height_ft,
      poleClass: palette.poleClass,
      embedment_ft: palette.embedment_ft,
      propertySet: JSON.parse(JSON.stringify(palette.propertySet)) as PolePropertySet,
      unit: buildUnitFromPalette(p.id, palette),
    };
  });
}

/** Find nearest point on a 2D segment in scene feet; returns null if outside tolerance. */
export function findSnapTarget(
  cursor: { lat: number; lng: number },
  poles: CorridorPole[],
  proj: CorridorProjection,
  toleranceFt = 25,
):
  | { kind: "pole"; poleId: string; label: string; lat: number; lng: number; dist_ft: number }
  | { kind: "span"; spanId: string; label: string; lat: number; lng: number; dist_ft: number }
  | null {
  const c = proj.latLngToSceneFt(cursor.lat, cursor.lng);

  // Priority 1: Snap to existing pole
  let bestPole: { kind: "pole"; poleId: string; label: string; lat: number; lng: number; dist_ft: number } | null = null;
  for (const p of poles) {
    const sp = proj.latLngToSceneFt(p.lat, p.lng);
    const d = Math.hypot(c.x_ft - sp.x_ft, c.z_ft - sp.z_ft);
    if (d <= toleranceFt && (!bestPole || d < bestPole.dist_ft)) {
      bestPole = { kind: "pole", poleId: p.id, label: p.label, lat: p.lat, lng: p.lng, dist_ft: d };
    }
  }
  if (bestPole) return bestPole;

  // Priority 2: Snap to existing span segment (enables mid-span pole insertion / split)
  let bestSpan: { kind: "span"; spanId: string; label: string; lat: number; lng: number; dist_ft: number } | null = null;
  for (let i = 0; i < poles.length - 1; i++) {
    const a = poles[i]!;
    const b = poles[i + 1]!;
    const pa = proj.latLngToSceneFt(a.lat, a.lng);
    const pb = proj.latLngToSceneFt(b.lat, b.lng);
    const dx = pb.x_ft - pa.x_ft;
    const dz = pb.z_ft - pa.z_ft;
    const len2 = dx * dx + dz * dz;
    if (len2 < 1e-6) continue;
    const t = Math.max(0.05, Math.min(0.95, ((c.x_ft - pa.x_ft) * dx + (c.z_ft - pa.z_ft) * dz) / len2));
    const sx = pa.x_ft + dx * t;
    const sz = pa.z_ft + dz * t;
    const d = Math.hypot(c.x_ft - sx, c.z_ft - sz);
    if (d <= toleranceFt && (!bestSpan || d < bestSpan.dist_ft)) {
      const ll = proj.sceneFtToLatLng(sx, sz);
      bestSpan = { kind: "span", spanId: `${a.id}->${b.id}`, label: `${a.label} → ${b.label}`, lat: ll.lat, lng: ll.lng, dist_ft: d };
    }
  }
  return bestSpan;
}