// Insulator detection + per-item selection for the network import wizard.
//
// Insulators are never a grouped selection: every insulator found in an
// imported network (schedule automation or CAD drawing) is listed as its own
// item with its own id, and the user's per-item choice is carried unchanged
// into the committed design. Nothing here changes the insulator data model —
// insulators remain ordinary `Attachment` objects of kind "insulator".

import type { FeatureCollection, Geometry } from "geojson";
import type { EngineeringFeatureProperties } from "@/lib/importers/types";
import type { Attachment, PoleState, Span } from "@/components/pole-designer/types";
import type { NetworkPole } from "./routes";

export interface DetectedInsulator {
  /** Attachment id (schedule) or synthetic feature id (drawing). */
  id: string;
  source: "schedule" | "drawing";
  name: string;
  poleId?: string;
  poleLabel: string;
  crossarmId?: string;
  crossarmName?: string;
  slot?: number;
  phase?: string;
  type?: string;
  heightFromTop_ft?: number;
  layer?: string;
  lat?: number;
  lng?: number;
}

const INSULATOR_RE = /insul|pin ?ins|dead ?end ?ins|post ?ins|bell|spool/i;

function str(v: unknown): string | undefined {
  if (v == null) return undefined;
  const s = String(v).trim();
  return s === "" ? undefined : s;
}

/** Every insulator attachment already built by the schedule automation. */
export function collectScheduleInsulators(poles: PoleState[]): DetectedInsulator[] {
  const out: DetectedInsulator[] = [];
  for (const p of poles) {
    const armName = new Map(p.attachments.filter((a) => a.kind === "crossarm").map((a) => [a.id, a.name]));
    for (const a of p.attachments) {
      if (a.kind !== "insulator") continue;
      const armId = str(a.props.crossarmId);
      out.push({
        id: a.id,
        source: "schedule",
        name: a.name,
        poleId: p.id,
        poleLabel: p.label,
        ...(armId ? { crossarmId: armId, crossarmName: armName.get(armId) } : {}),
        ...(a.props.slot != null ? { slot: Number(a.props.slot) } : {}),
        ...(str(a.props.phase) ? { phase: str(a.props.phase) } : {}),
        ...(str(a.props.type) ? { type: str(a.props.type) } : {}),
        heightFromTop_ft: a.heightFromTop,
      });
    }
  }
  return out;
}

/**
 * Representative coordinate of any geometry, so an insulator drawn as a block,
 * circle or short polyline is detected just like a plain point.
 */
function representativePoint(g: Geometry): [number, number] | null {
  const first = (c: unknown): [number, number] | null => {
    if (!Array.isArray(c)) return null;
    if (typeof c[0] === "number" && typeof c[1] === "number") return [c[0], c[1]];
    for (const sub of c) {
      const r = first(sub);
      if (r) return r;
    }
    return null;
  };
  if (g.type === "GeometryCollection") {
    for (const sub of g.geometries) {
      const r = representativePoint(sub);
      if (r) return r;
    }
    return null;
  }
  return first((g as { coordinates?: unknown }).coordinates);
}

/** Features in a CAD/GIS drawing that represent insulators (any geometry type). */
export function detectDrawingInsulators(
  fc: FeatureCollection<Geometry, EngineeringFeatureProperties> | undefined,
  poles: NetworkPole[],
): DetectedInsulator[] {
  if (!fc) return [];
  const out: DetectedInsulator[] = [];
  const seen = new Set<string>();
  fc.features.forEach((f, i) => {
    if (!f.geometry) return;
    const props = f.properties ?? ({ attributes: {} } as EngineeringFeatureProperties);
    const attrs = props.attributes ?? {};
    const hay = [props.layer, props.entityType, props.blockName, props.name, f.id,
      ...Object.keys(attrs), ...Object.values(attrs).map((v) => String(v ?? ""))]
      .filter((v) => v != null).join(" ");
    if (!INSULATOR_RE.test(hay)) return;
    const pt = representativePoint(f.geometry);
    if (!pt) return;
    const [lng, lat] = pt;
    const near = nearestPole(poles, lat, lng);
    // Stable, unique id: a drawing may repeat sourceIds across layers, and two
    // insulators must never collapse into one selection row.
    let id = `dwg-ins-${props.sourceId ?? f.id ?? i}`;
    if (seen.has(id)) id = `${id}-${i}`;
    seen.add(id);
    out.push({
      id,
      source: "drawing",
      name: str(attrs["name"]) ?? str(attrs["Description"]) ?? props.layer ?? "Insulator",
      ...(near ? { poleId: near.id, poleLabel: near.poleNumber } : { poleLabel: "unassigned" }),
      ...(str(attrs["phase"]) ? { phase: str(attrs["phase"]) } : {}),
      ...(props.layer ? { layer: props.layer } : {}),
      lat, lng,
    });
  });
  return out;
}

function nearestPole(poles: NetworkPole[], lat: number, lng: number): NetworkPole | null {
  let best: NetworkPole | null = null;
  let bestD = Infinity;
  for (const p of poles) {
    const d = (p.lat - lat) ** 2 + (p.lng - lng) ** 2;
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

/**
 * Drop the insulators the user de-selected from a built design, along with
 * any conductor that terminated on them. Selected insulators are untouched,
 * so no duplicate is ever produced.
 */
export function applyInsulatorSelection(
  poles: PoleState[],
  spans: Span[],
  deselectedIds: Iterable<string>,
): { poles: PoleState[]; spans: Span[]; removed: number } {
  const drop = new Set(deselectedIds);
  if (!drop.size) return { poles, spans, removed: 0 };
  let removed = 0;
  const nextPoles = poles.map((p) => {
    const keep = p.attachments.filter((a) => {
      const gone = a.kind === "insulator" && drop.has(a.id);
      if (gone) removed++;
      return !gone;
    });
    return keep.length === p.attachments.length ? p : { ...p, attachments: keep };
  });
  const refs = new Set([...drop].map((id) => `ins:${id}`));
  const nextSpans = spans.filter((s) => !refs.has(s.fromRef) && !refs.has(s.toRef));
  return { poles: nextPoles, spans: nextSpans, removed };
}

const MOUNT_SIDES = ["front", "right", "back", "left"] as const;

/**
 * Insulator attachments for drawing-detected insulators the user kept.
 * Every kept insulator produces exactly one attachment (never zero, never two),
 * and insulators sharing a pole are staggered in height/side so each stays
 * visible and individually clickable instead of collapsing onto one point.
 */
export function attachmentsForDrawingInsulators(
  detected: DetectedInsulator[],
  uid: () => string,
): Map<string, Attachment[]> {
  const byPole = new Map<string, Attachment[]>();
  for (const d of detected) {
    if (d.source !== "drawing" || !d.poleId) continue;
    const list = byPole.get(d.poleId) ?? [];
    const i = list.length;
    list.push({
      id: uid(),
      kind: "insulator",
      name: d.name,
      heightFromTop: d.heightFromTop_ft ?? 1.5 + i * 1.5,
      rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
      props: {
        mount: "pole-side",
        mountSide: MOUNT_SIDES[i % MOUNT_SIDES.length]!,
        type: "Pin",
        condition: "In service",
        phase: d.phase ?? ["A", "B", "C"][i % 3]!,
        ...(d.layer ? { layer: d.layer } : {}),
        sourceInsulatorId: d.id,
        importedFrom: "drawing",
      },
    });
    byPole.set(d.poleId, list);
  }
  return byPole;
}
