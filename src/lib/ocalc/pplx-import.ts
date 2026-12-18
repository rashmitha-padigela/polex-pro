// OCalc Pro PPLX → PoleSight AI import.
//
// Rules of this layer:
//  * the parsed XML document is retained verbatim as the source of truth, so
//    nothing OCalc wrote is ever lost, even when PoleSight has no UI for it;
//  * imported objects are mapped onto the EXISTING PoleSight model
//    (PoleState / Span / Attachment) — no second model is introduced;
//  * every mapped object keeps a link back to its PPLX node (path + GUID) so
//    export can write edits into exactly the right place;
//  * anything that cannot be mapped is reported as a warning and left in the
//    document untouched — never guessed at, never deleted.

import type { Attachment, AttachmentKind, ConductorClass, PoleState, PoleType, Span } from "@/components/pole-designer/types";
import {
  childElementsOf,
  getAttr,
  getNumberAttr,
  isPoleTag,
  parsePplxDocument,
  readAttributeMap,
  sceneOf,
  serializePplxDocument,
  walkNodes,
  type XmlDocument,
  type XmlElement,
} from "./pplx-dom";
import { CATALOG_NAME_ATTRIBUTES, CATALOG_SPEC_ATTRIBUTES, catalogKindForTag, type CatalogRef } from "./catalog";

export interface OcalcLink {
  /** PoleSight object id (pole id, span id or attachment id). */
  id: string;
  objectType: "pole" | "span" | "attachment";
  /** Owning pole id for attachments. */
  parentId?: string;
  /** Structural address inside the PPLX document. */
  path: string;
  tag: string;
  guid?: string;
}

export interface OcalcWarning {
  code: string;
  message: string;
  path?: string;
}

export interface OcalcProject {
  /** Verbatim source XML — the lossless backing store for export. */
  sourceXml: string;
  /** Scene-level attributes (project metadata, soil, coordinates, …). */
  scene: Record<string, string>;
  poles: PoleState[];
  spans: Span[];
  links: OcalcLink[];
  catalogRefs: CatalogRef[];
  warnings: OcalcWarning[];
  /** PPL header attributes (DATE / USER / WORKSTATION). */
  header: Record<string, string>;
  pplVersion?: string;
}

const ATTACHMENT_TAGS: Record<string, AttachmentKind> = {
  Crossarm: "crossarm",
  Insulator: "insulator",
  Transformer: "transformer",
  Anchor: "guy",
  Guy: "guy",
  GuyWire: "guy",
  Arrester: "arrester",
  Fuse: "fuse",
  Regulator: "regulator",
  Streetlight: "streetlight",
  StreetLight: "streetlight",
  Riser: "riser",
  GroundWire: "groundwire",
  PoleTag: "poletag",
};

/** Structural/analysis nodes that are intentionally not attachments. */
const NON_ATTACHMENT_TAGS = new Set([
  "Span",
  "SpanBundle",
  "LoadCase",
  "Capacity",
  "PoleStrengthData",
  "PoleImages",
  "PoleCondition",
  "Stored",
  "ATTRIBUTES",
  "PPLChildElements",
]);

export function importPplxProject(text: string): OcalcProject {
  const doc = parsePplxDocument(text);
  const scene = sceneOf(doc);
  const sceneAttrs = readAttributeMap(scene);
  const header: Record<string, string> = {};
  for (const a of doc.root.attrs) header[a.name] = a.value;

  const poles: PoleState[] = [];
  const spans: Span[] = [];
  const links: OcalcLink[] = [];
  const warnings: OcalcWarning[] = [];
  const catalogRefs: CatalogRef[] = collectCatalogRefs(doc);

  const nodes = walkNodes(doc);
  const poleNodes = nodes.filter((n) => isPoleTag(n.tag));
  const sceneLat = numOf(sceneAttrs["Latitude"]);
  const sceneLng = numOf(sceneAttrs["Longitude"]);

  const guidToPoleId = new Map<string, string>();

  poleNodes.forEach((node, idx) => {
    const a = readAttributeMap(node.element);
    const guid = a["Guid"];
    const id = guid && guid.trim() !== "" ? guid : `ocalc-pole-${idx}`;
    const lengthIn = numOf(a["LengthInInches"]);
    const buryIn = numOf(a["BuryDepthInInches"]);
    const lat = numOf(a["Latitude"]) ?? sceneLat;
    const lng = numOf(a["Longitude"]) ?? sceneLng;
    const coordX = numOf(a["CoordinateX"]);
    const coordZ = numOf(a["CoordinateZ"]);

    if (lengthIn == null) {
      warnings.push({ code: "POLE_LENGTH_MISSING", path: node.path, message: `${node.tag}: no LengthInInches — height left blank` });
    }

    const pole: PoleState = {
      id,
      label: a["Pole Number"] || a["DescriptionOverride"] || a["Owner"] || `Pole ${idx + 1}`,
      type: poleTypeForTag(node.tag, a["Material"]),
      height_ft: lengthIn != null ? lengthIn / 12 : 0,
      poleClass: a["Class"] ?? "",
      species: a["Species"] ?? "",
      groundEmbed_ft: buryIn != null ? buryIn / 12 : 0,
      attachments: [],
      layoutX_ft: coordX != null ? coordX / 12 : idx * 200,
      layoutZ_ft: coordZ != null ? coordZ / 12 : 0,
      ...(lat != null ? { gpsLat: lat } : {}),
      ...(lng != null ? { gpsLng: lng } : {}),
      ...(numOf(a["ElevationMetersAboveMSL"]) != null
        ? { groundElevation_ft: numOf(a["ElevationMetersAboveMSL"])! * 3.280839895, elevationSource: "manual" as const }
        : {}),
    };
    guidToPoleId.set(id, id);
    links.push({ id, objectType: "pole", path: node.path, tag: node.tag, guid });

    // Attachments (crossarms, insulators, equipment, guys …)
    walkDescendants(node.element, node.path, (child, childPath) => {
      const kind = ATTACHMENT_TAGS[child.name];
      if (!kind) {
        if (!NON_ATTACHMENT_TAGS.has(child.name)) {
          warnings.push({
            code: "UNMAPPED_OBJECT",
            path: childPath,
            message: `<${child.name}> has no PoleSight equivalent — preserved unchanged for export`,
          });
        }
        return;
      }
      const ca = readAttributeMap(child);
      const attachId = ca["Guid"] || `${id}-${child.name}-${pole.attachments.length}`;
      const offsetIn = firstNum(ca, ["VerticalOffset", "AttachmentHeight", "HeightInInches", "DepthInInches"]);
      const heightFromTop =
        offsetIn != null && lengthIn != null ? Math.max(0, (lengthIn - offsetIn) / 12) : offsetIn != null ? offsetIn / 12 : 2;
      const attachment: Attachment = {
        id: attachId,
        kind,
        name: ca["Description"] || ca["Type"] || child.name,
        heightFromTop,
        rotation_deg: numOf(ca["Face"]) ?? numOf(ca["ReportingAngle"]) ?? 0,
        tilt_deg: numOf(ca["Tilt"]) ?? 0,
        mountingAngle_deg: numOf(ca["Pitch"]) ?? 0,
        props: toProps(ca),
      };
      pole.attachments.push(attachment);
      links.push({ id: attachId, objectType: "attachment", parentId: id, path: childPath, tag: child.name, guid: ca["Guid"] });
    });

    poles.push(pole);
  });

  // Spans: they live under their originating pole and point at a target.
  const synthesized: PoleState[] = [];
  for (const node of poleNodes) {
    const fromId = links.find((l) => l.path === node.path)?.id;
    if (!fromId) continue;
    const fromPole = poles.find((p) => p.id === fromId)!;
    walkDescendants(node.element, node.path, (child, childPath) => {
      if (child.name !== "Span") return;
      const sa = readAttributeMap(child);
      const spanId = sa["Guid"] || `${fromId}-span-${spans.length}`;
      const distIn = numOf(sa["SpanDistanceInInches"]) ?? 0;
      const span_ft = distIn / 12;
      const target = sa["TargetID"];
      let toId = target && guidToPoleId.has(target) ? target : "";
      if (!toId) {
        // OCalc single-pole files terminate spans at a virtual point. Create
        // an endpoint node so PoleSight can draw the span; it is flagged so
        // export never writes it back as a real pole.
        const bearing = numOf(sa["CoordinateA"]) ?? 0;
        const endpoint = makeEndpointPole(fromPole, spanId, span_ft, bearing, synthesized.length);
        synthesized.push(endpoint);
        toId = endpoint.id;
        warnings.push({
          code: "SPAN_TARGET_SYNTHESIZED",
          path: childPath,
          message: `Span ${sa["Description"] || spanId}: target pole is outside this file — a reference endpoint was created for display only`,
        });
      }
      spans.push({
        id: spanId,
        fromPoleId: fromId,
        toPoleId: toId,
        fromRef: "top",
        toRef: "top",
        conductorType: conductorClassFor(sa["SpanType"] ?? sa["Type"] ?? ""),
        size: sa["Type"] ?? sa["Description"] ?? "",
        sag_ft: numOf(sa["Deflection"]) ?? 0,
        tension_lb: numOf(sa["Tension"]) ?? 0,
        span_ft,
        color: "#111827",
      });
      links.push({ id: spanId, objectType: "span", parentId: fromId, path: childPath, tag: child.name, guid: sa["Guid"] });
    });
  }

  return {
    sourceXml: serializePplxDocument(doc),
    scene: sceneAttrs,
    poles: [...poles, ...synthesized],
    spans,
    links,
    catalogRefs,
    warnings,
    header,
    pplVersion: sceneAttrs["PPLVersion"],
  };
}

/** Every catalog-resolvable reference in the document, GUID first. */
export function collectCatalogRefs(doc: XmlDocument): CatalogRef[] {
  const refs: CatalogRef[] = [];
  for (const node of walkNodes(doc)) {
    const kind = catalogKindForTag(node.tag);
    if (kind === "unknown") continue;
    const attrs = readAttributeMap(node.element);
    const name = CATALOG_NAME_ATTRIBUTES.map((k) => attrs[k]).find((v) => v && v.trim() !== "");
    const guid = attrs["Guid"];
    const spec: Record<string, string> = {};
    for (const k of CATALOG_SPEC_ATTRIBUTES[kind] ?? []) {
      const v = attrs[k];
      if (v != null && v.trim() !== "") spec[k] = v.trim();
    }
    if (!guid && !name && Object.keys(spec).length === 0) continue;
    refs.push({
      path: node.path,
      tag: node.tag,
      kind,
      attribute: guid ? "Guid" : CATALOG_NAME_ATTRIBUTES.find((k) => attrs[k] === name) ?? "Type",
      ...(guid ? { guid } : {}),
      ...(name ? { name } : {}),
      ...(Object.keys(spec).length ? { spec } : {}),
    });
  }
  return refs;
}

/* ------------------------------------------------------------------ */

function walkDescendants(el: XmlElement, path: string, fn: (child: XmlElement, childPath: string) => void): void {
  const counters = new Map<string, number>();
  for (const child of childElementsOf(el)) {
    const n = counters.get(child.name) ?? 0;
    counters.set(child.name, n + 1);
    const childPath = `${path}/${child.name}[${n}]`;
    fn(child, childPath);
    walkDescendants(child, childPath, fn);
  }
}

function poleTypeForTag(tag: string, material?: string): PoleType {
  const m = (material ?? "").toLowerCase();
  if (tag === "ConcretePole" || m.includes("concrete")) return "concrete";
  if (tag === "SteelPole" || m.includes("steel")) return "steel";
  if (m.includes("iron")) return "iron";
  return "wood";
}

function conductorClassFor(raw: string): ConductorClass {
  const s = raw.toLowerCase();
  if (s.includes("secondary")) return "secondary";
  if (s.includes("neutral")) return "neutral";
  if (s.includes("comm") || s.includes("catv") || s.includes("telco")) return "communication";
  if (s.includes("trans")) return "transmission";
  return "primary";
}

function toProps(attrs: Record<string, string>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(attrs)) {
    const n = Number(v);
    out[k] = v.trim() !== "" && Number.isFinite(n) ? n : v;
  }
  return out;
}

function numOf(v: string | undefined): number | undefined {
  if (v == null || v.trim() === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function firstNum(attrs: Record<string, string>, keys: string[]): number | undefined {
  for (const k of keys) {
    const n = numOf(attrs[k]);
    if (n != null) return n;
  }
  return undefined;
}

const FT_PER_DEG_LAT = 364_000;

function makeEndpointPole(from: PoleState, spanId: string, span_ft: number, bearingRad: number, idx: number): PoleState {
  const dx = Math.sin(bearingRad) * span_ft;
  const dz = Math.cos(bearingRad) * span_ft;
  const pole: PoleState = {
    id: `${spanId}__endpoint`,
    label: `${from.label} · span end ${idx + 1}`,
    type: from.type,
    height_ft: from.height_ft,
    poleClass: from.poleClass,
    species: from.species,
    groundEmbed_ft: from.groundEmbed_ft,
    attachments: [],
    layoutX_ft: from.layoutX_ft + dx,
    layoutZ_ft: (from.layoutZ_ft ?? 0) + dz,
  };
  if (from.gpsLat != null && from.gpsLng != null) {
    pole.gpsLat = from.gpsLat + dz / FT_PER_DEG_LAT;
    pole.gpsLng =
      from.gpsLng + dx / (FT_PER_DEG_LAT * Math.max(0.01, Math.cos((from.gpsLat * Math.PI) / 180)));
  }
  return pole;
}

/** Endpoints created for display only — export skips them. */
export function isSyntheticEndpoint(poleId: string): boolean {
  return poleId.endsWith("__endpoint");
}
