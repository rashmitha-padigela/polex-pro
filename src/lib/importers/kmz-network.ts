// ============================================================================
// KML / KMZ → application network reconstruction.
// ----------------------------------------------------------------------------
// The KMZ exporter (src/lib/exporters/kmz.ts) writes a full ExtendedData record
// on every placemark: poles carry `poleId` + attributes, components carry
// `objectType` + `objectId` + parent ids, and conductors carry their endpoint
// refs. This module reads those records back and rebuilds editable
// PoleState / Span objects so a design authored (or edited) in Google Earth can
// be opened in the pole designer.
//
// Only the import path is added here — nothing about the network model or the
// exporter changes. Placemarks without our ExtendedData are left alone so the
// generic point→pole heuristic and map overlay behaviour still apply.
// ============================================================================

import type { FeatureCollection, Geometry } from "geojson";
import type {
  Attachment, AttachmentKind, ConductorClass, MountSide, PoleState, PoleType, Span,
} from "@/components/pole-designer/types";
import { propsForType } from "@/components/pole-designer/insulators";
import type { EngineeringFeatureProperties } from "./types";

type Attrs = Record<string, unknown>;

const POLE_TYPES: PoleType[] = ["wood", "concrete", "steel", "iron"];
const MOUNT_SIDES: MountSide[] = ["front", "back", "left", "right"];
const CONDUCTOR_CLASSES: ConductorClass[] =
  ["primary", "secondary", "neutral", "communication", "transmission"];

const EQUIPMENT_KINDS: AttachmentKind[] = [
  "transformer", "guy", "arrester", "fuse", "regulator", "streetlight",
  "groundwire", "riser", "poletag", "bolt", "ringbolt", "conductor",
];

export interface KmzImportReport {
  poles: number;
  crossarms: number;
  insulators: number;
  equipment: number;
  conductors: number;
  skippedConductors: number;
  unresolvedInsulatorParents: number;
  issues: string[];
}

export interface KmzNetworkImport {
  poles: PoleState[];
  spans: Span[];
  report: KmzImportReport;
}

function num(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function str(v: unknown): string | undefined {
  if (typeof v === "string" && v.trim() !== "") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return undefined;
}

function side(v: unknown): MountSide | undefined {
  const s = str(v);
  return s && (MOUNT_SIDES as string[]).includes(s) ? (s as MountSide) : undefined;
}

/** True when this feature collection carries a PoleWise KMZ network payload. */
export function hasKmzNetwork(
  fc: FeatureCollection<Geometry, EngineeringFeatureProperties>,
): boolean {
  return fc.features.some((f) => {
    const a = (f.properties?.attributes ?? {}) as Attrs;
    return (a.objectType != null && a.objectId != null) || (a.poleId != null && a.height_ft != null);
  });
}

export function reconstructNetworkFromKml(
  fc: FeatureCollection<Geometry, EngineeringFeatureProperties>,
  makeId: () => string,
): KmzNetworkImport {
  const issues: string[] = [];
  const report: KmzImportReport = {
    poles: 0, crossarms: 0, insulators: 0, equipment: 0, conductors: 0,
    skippedConductors: 0, unresolvedInsulatorParents: 0, issues,
  };

  // ---- 1. poles -----------------------------------------------------------
  // The pole Point placemark is the only one carrying `poleId` with no
  // `objectType`; the 3D LineString repeats poleId, so key on geometry type.
  const poleById = new Map<string, PoleState>();
  const poleIdRemap = new Map<string, string>();
  let layoutX = 0;

  for (const f of fc.features) {
    const a = (f.properties?.attributes ?? {}) as Attrs;
    const sourceId = str(a.poleId);
    if (!sourceId || a.objectType != null) continue;
    if (f.geometry?.type !== "Point") continue;
    if (poleIdRemap.has(sourceId)) continue;

    const coords = (f.geometry as { coordinates: number[] }).coordinates ?? [];
    const lng = num(coords[0]);
    const lat = num(coords[1]);
    const id = makeId();
    poleIdRemap.set(sourceId, id);

    const type = str(a.type);
    const pole: PoleState = {
      id,
      label: str(a.label) ?? str(f.properties?.labels?.name) ?? `Pole ${poleById.size + 1}`,
      type: type && (POLE_TYPES as string[]).includes(type) ? (type as PoleType) : "wood",
      height_ft: num(a.height_ft) ?? 40,
      poleClass: str(a.class) ?? "4",
      species: str(a.species) ?? "Southern Pine",
      groundEmbed_ft: num(a.groundEmbed_ft) ?? 6,
      gpsLat: lat,
      gpsLng: lng,
      sourceGpsLat: lat,
      sourceGpsLng: lng,
      sourceCrs: "EPSG:4326",
      attachments: [],
      layoutX_ft: layoutX,
      layoutZ_ft: 0,
      headingDeg: num(a.headingDeg),
      groundElevation_ft: num(a.groundElevation_ft),
      elevationSource: str(a.elevationSource) === "google" ? "google"
        : str(a.elevationSource) === "manual" ? "manual" : str(a.elevationSource) === "pointcloud" ? "pointcloud" : "unknown",
    };
    layoutX += 200;
    poleById.set(id, pole);
    report.poles++;
  }

  if (!poleById.size) {
    issues.push("No pole records found in the KMZ — nothing to rebuild.");
    return { poles: [], spans: [], report };
  }

  // ---- 2. components ------------------------------------------------------
  // Each component is written as several placemarks (polygon / centre-line /
  // body) sharing one objectId — dedupe on it.
  const seenObjects = new Set<string>();
  const armIdRemap = new Map<string, string>();
  // Every component id we rewrite, so conductor endpoint refs ("ins:<id>")
  // keep pointing at the same physical attachment after import.
  const attachmentIdRemap = new Map<string, string>();
  const remapRef = (ref: string | undefined): string => {
    if (!ref) return "";
    const parts = ref.split(":");
    if (parts.length < 2) return "";
    const mapped = attachmentIdRemap.get(parts[1]);
    if (!mapped) return "";
    parts[1] = mapped;
    return parts.join(":");
  };
  const insulatorSources: Array<{ pole: PoleState; attrs: Attrs; attachment: Attachment }> = [];

  const attachmentSkeleton = (a: Attrs, kind: AttachmentKind, name: string): Attachment => ({
    id: makeId(),
    kind,
    name,
    heightFromTop: num(a.heightFromTop_ft) ?? 0,
    rotation_deg: num(a.rotation_deg) ?? 0,
    tilt_deg: num(a.tilt_deg) ?? num(a.pivot_deg) ?? 0,
    mountingAngle_deg: 0,
    props: {},
  });

  for (const f of fc.features) {
    const a = (f.properties?.attributes ?? {}) as Attrs;
    const objectType = str(a.objectType);
    const objectId = str(a.objectId);
    if (!objectType || !objectId) continue;
    if (objectType === "conductor") continue;
    if (seenObjects.has(objectId)) continue;

    const parentSource = str(a.parentPoleId);
    const poleId = parentSource ? poleIdRemap.get(parentSource) : undefined;
    const pole = poleId ? poleById.get(poleId) : undefined;
    if (!pole) {
      issues.push(`${objectType} ${objectId}: parent pole not present in the file — skipped.`);
      continue;
    }
    seenObjects.add(objectId);

    if (objectType === "crossarm") {
      const arm = attachmentSkeleton(a, "crossarm", str(a.name) ?? "Crossarm");
      arm.props = {
        size_ft: num(a.length_ft) ?? 8,
        thickness_in: num(a.thickness_in) ?? 4.75,
        material: str(a.material) ?? "Wood",
        mountSide: side(a.mountSide) ?? "front",
        insulatorQty: num(a.slots) ?? 3,
        // Explicit slot count keeps imported insulators as independent objects
        // instead of the legacy implicit slot rendering.
        armSlots: num(a.slots) ?? 3,
        phaseSpacing_in: num(a.phaseSpacing_in) ?? 30,
      };
      armIdRemap.set(objectId, arm.id);
      attachmentIdRemap.set(objectId, arm.id);
      pole.attachments.push(arm);
      report.crossarms++;
      continue;
    }

    if (objectType === "insulator") {
      const type = str(a.type) ?? "Pin Insulator";
      const ins = attachmentSkeleton(a, "insulator", str(a.name) ?? type);
      ins.props = {
        ...propsForType(type),
        type,
        mount: str(a.mount) ?? "crossarm",
        crossarmId: "",
        slot: num(a.slot) ?? 0,
        phase: str(a.phase) ?? "A",
        mountSide: side(a.mountSide) ?? "front",
      };
      const offset = num(a.horizontalDistanceFromPole_ft);
      if (offset != null) ins.props.offsetX_ft = offset;
      const condition = str(a.condition);
      if (condition) ins.props.condition = condition;
      attachmentIdRemap.set(objectId, ins.id);
      insulatorSources.push({ pole, attrs: a, attachment: ins });
      continue;
    }

    if ((EQUIPMENT_KINDS as string[]).includes(objectType)) {
      const eq = attachmentSkeleton(a, objectType as AttachmentKind, str(a.name) ?? objectType);
      eq.props = { mountSide: side(a.mountSide) ?? "front" };
      const kva = num(a.kva);
      if (kva != null) eq.props.kva = kva;
      attachmentIdRemap.set(objectId, eq.id);
      pole.attachments.push(eq);
      report.equipment++;
      continue;
    }

    issues.push(`Unknown object type "${objectType}" (${objectId}) — skipped.`);
  }

  // ---- 3. insulators, after every crossarm id is known --------------------
  for (const { pole, attrs, attachment } of insulatorSources) {
    const parentArmSource = str(attrs.parentCrossarmId);
    const armId = parentArmSource ? armIdRemap.get(parentArmSource) : undefined;
    if (armId) {
      attachment.props.mount = "crossarm";
      attachment.props.crossarmId = armId;
    } else if (String(attachment.props.mount) === "crossarm") {
      // Parent arm missing: keep the insulator as an editable pole mount rather
      // than dropping it or leaving a dangling parent reference.
      attachment.props.mount = "pole-side";
      attachment.props.crossarmId = "";
      report.unresolvedInsulatorParents++;
      issues.push(`Insulator ${attachment.name} on ${pole.label}: parent cross-arm missing — mounted on the pole instead.`);
    }
    pole.attachments.push(attachment);
    report.insulators++;
  }

  // ---- 4. conductors ------------------------------------------------------
  const spans: Span[] = [];
  const seenSpans = new Set<string>();
  for (const f of fc.features) {
    const a = (f.properties?.attributes ?? {}) as Attrs;
    if (str(a.objectType) !== "conductor") continue;
    const objectId = str(a.objectId);
    if (objectId) {
      if (seenSpans.has(objectId)) continue;
      seenSpans.add(objectId);
    }
    const fromId = poleIdRemap.get(str(a.fromPoleId) ?? "");
    const toId = poleIdRemap.get(str(a.toPoleId) ?? "");
    if (!fromId || !toId) {
      report.skippedConductors++;
      issues.push(`Conductor ${objectId ?? "(unnamed)"}: endpoint pole missing — skipped.`);
      continue;
    }
    const cls = str(a.conductorType);
    spans.push({
      id: makeId(),
      fromPoleId: fromId,
      toPoleId: toId,
      fromRef: remapRef(str(a.fromAttachment)),
      toRef: remapRef(str(a.toAttachment)),
      conductorType: cls && (CONDUCTOR_CLASSES as string[]).includes(cls)
        ? (cls as ConductorClass) : "primary",
      size: str(a.size) ?? "336 ACSR",
      sag_ft: num(a.sag_ft) ?? 2,
      tension_lb: num(a.tension_lb) ?? 2500,
      span_ft: num(a.span_ft) ?? 180,
      color: "#111827",
      phase: str(a.phase),
    });
    report.conductors++;
  }

  return { poles: [...poleById.values()], spans, report };
}
