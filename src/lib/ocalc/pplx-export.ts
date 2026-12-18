// PoleSight AI → OCalc Pro PPLX export.
//
// When the project came from a .pplx file, we clone the ORIGINAL document and
// write the user's edits into the exact nodes they came from. Everything
// OCalc wrote that PoleSight never displayed survives untouched, GUIDs are
// preserved, and no ids are regenerated. Objects created inside PoleSight are
// appended as new nodes modelled on the file's own conventions.
//
// Projects that never touched OCalc can still be exported: a minimal but
// structurally valid PPL document is synthesized from the PoleSight model.

import type { PoleState, Span } from "@/components/pole-designer/types";
import {
  attributesElement,
  childrenContainer,
  cloneDocument,
  findByPath,
  getAttr,
  parsePplxDocument,
  sceneOf,
  serializePplxDocument,
  setAttr,
  setNumberAttr,
  walkNodes,
  type XmlDocument,
  type XmlElement,
} from "./pplx-dom";
import { isSyntheticEndpoint, type OcalcLink, type OcalcProject, type OcalcWarning } from "./pplx-import";

export interface OcalcExportInput {
  /** Import provenance; omit for projects authored entirely in PoleSight. */
  source?: Pick<OcalcProject, "sourceXml" | "links"> | null;
  poles: PoleState[];
  spans: Span[];
  projectName?: string;
}

export interface OcalcExportResult {
  xml: string;
  warnings: OcalcWarning[];
  /** Counts for the UI summary. */
  stats: { poles: number; spans: number; attachments: number; created: number; preserved: number };
}

const POLE_TAG_FOR_TYPE: Record<string, string> = {
  wood: "WoodPole",
  concrete: "ConcretePole",
  steel: "SteelPole",
  iron: "SteelPole",
};

export function exportPplxProject(input: OcalcExportInput): OcalcExportResult {
  const warnings: OcalcWarning[] = [];
  const doc = input.source?.sourceXml
    ? cloneDocument(parsePplxDocument(input.source.sourceXml))
    : synthesizeDocument(input.projectName);
  const links = input.source?.links ?? [];
  const byId = new Map<string, OcalcLink>(links.map((l) => [l.id, l]));

  const scene = sceneOf(doc);
  const preservedNodes = walkNodes(doc).length;
  let created = 0;
  let attachments = 0;

  const exportedPoles = input.poles.filter((p) => !isSyntheticEndpoint(p.id));

  for (const pole of exportedPoles) {
    const link = byId.get(pole.id);
    let el = link ? findByPath(doc, link.path) : undefined;
    if (!el) {
      el = createPoleNode(doc, scene, pole);
      created++;
    }
    writePole(el, pole);

    for (const att of pole.attachments) {
      const aLink = byId.get(att.id);
      const aEl = aLink ? findByPath(doc, aLink.path) : undefined;
      if (!aEl) {
        warnings.push({
          code: "ATTACHMENT_NOT_IN_SOURCE",
          message: `Attachment "${att.name}" was created in PoleSight; exported with PoleSight geometry only`,
        });
        const node = createAttachmentNode(el, att.kind);
        writeAttachment(node, att, pole);
        created++;
      } else {
        writeAttachment(aEl, att, pole);
      }
      attachments++;
    }
  }

  for (const span of input.spans) {
    const link = byId.get(span.id);
    const el = link ? findByPath(doc, link.path) : undefined;
    if (!el) {
      const fromLink = byId.get(span.fromPoleId);
      const fromEl = fromLink ? findByPath(doc, fromLink.path) : undefined;
      const host = fromEl ?? scene;
      const node = appendChild(host, "Span");
      writeSpan(node, span, input.poles);
      created++;
      continue;
    }
    writeSpan(el, span, input.poles);
  }

  // Remove nodes whose PoleSight object was deleted by the user.
  const liveIds = new Set<string>([
    ...exportedPoles.map((p) => p.id),
    ...exportedPoles.flatMap((p) => p.attachments.map((a) => a.id)),
    ...input.spans.map((s) => s.id),
  ]);
  for (const link of links) {
    if (liveIds.has(link.id)) continue;
    if (isSyntheticEndpoint(link.id)) continue;
    const el = findByPath(doc, link.path);
    if (el) removeElement(doc, el);
  }

  return {
    xml: serializePplxDocument(doc),
    warnings,
    stats: {
      poles: exportedPoles.length,
      spans: input.spans.length,
      attachments,
      created,
      preserved: preservedNodes,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Writers                                                             */
/* ------------------------------------------------------------------ */

function writePole(el: XmlElement, pole: PoleState): void {
  setAttr(el, "Guid", pole.id);
  setAttr(el, "Pole Number", pole.label);
  if (pole.poleClass) setAttr(el, "Class", pole.poleClass);
  if (pole.species) setAttr(el, "Species", pole.species);
  if (pole.height_ft > 0) setNumberAttr(el, "LengthInInches", pole.height_ft * 12);
  if (pole.groundEmbed_ft > 0) setNumberAttr(el, "BuryDepthInInches", pole.groundEmbed_ft * 12);
  if (pole.gpsLat != null) setNumberAttr(el, "Latitude", pole.gpsLat);
  if (pole.gpsLng != null) setNumberAttr(el, "Longitude", pole.gpsLng);
  setNumberAttr(el, "CoordinateX", pole.layoutX_ft * 12);
  setNumberAttr(el, "CoordinateZ", (pole.layoutZ_ft ?? 0) * 12);
  if (pole.groundElevation_ft != null) setNumberAttr(el, "ElevationMetersAboveMSL", pole.groundElevation_ft / 3.280839895);
}

function writeAttachment(el: XmlElement, att: PoleState["attachments"][number], pole: PoleState): void {
  setAttr(el, "Guid", att.id);
  if (getAttr(el, "Description") !== undefined || att.name) setAttr(el, "Description", att.name);
  if (pole.height_ft > 0) setNumberAttr(el, "VerticalOffset", (pole.height_ft - att.heightFromTop) * 12);
  setNumberAttr(el, "Face", att.rotation_deg);
  setNumberAttr(el, "Tilt", att.tilt_deg);
  setNumberAttr(el, "Pitch", att.mountingAngle_deg);
  // Round-trip any catalog/engineering props PoleSight is holding for this
  // object but does not model explicitly.
  for (const [k, v] of Object.entries(att.props)) {
    if (k === "Guid") continue;
    setAttr(el, k, String(v), typeof v === "number" ? "Double" : "String");
  }
}

function writeSpan(el: XmlElement, span: Span, poles: PoleState[]): void {
  setAttr(el, "Guid", span.id);
  const target = poles.find((p) => p.id === span.toPoleId);
  if (target && !isSyntheticEndpoint(target.id)) setAttr(el, "TargetID", target.id);
  setNumberAttr(el, "SpanDistanceInInches", span.span_ft * 12);
  setNumberAttr(el, "Tension", span.tension_lb);
  setNumberAttr(el, "Deflection", span.sag_ft);
  if (span.size) setAttr(el, "Type", span.size);
  setAttr(el, "SpanType", span.conductorType);
}

/* ------------------------------------------------------------------ */
/* Node creation                                                       */
/* ------------------------------------------------------------------ */

function createPoleNode(doc: XmlDocument, scene: XmlElement, pole: PoleState): XmlElement {
  const tag = POLE_TAG_FOR_TYPE[pole.type] ?? "WoodPole";
  // Prefer cloning the shape of an existing pole so OCalc-required defaults
  // (analysis blocks, load cases) come along; fall back to a bare node.
  const template = walkNodes(doc).find((n) => n.tag === tag && n.element.children.length > 0);
  if (template) {
    const clone = structuredCloneElement(template.element);
    stripChildObjects(clone);
    childrenContainer(scene, true)!.children.push(clone);
    return clone;
  }
  return appendChild(scene, tag);
}

function createAttachmentNode(poleEl: XmlElement, kind: string): XmlElement {
  const tag =
    kind === "crossarm" ? "Crossarm" :
    kind === "insulator" ? "Insulator" :
    kind === "guy" ? "Anchor" :
    kind === "transformer" ? "Transformer" :
    kind === "streetlight" ? "Streetlight" :
    kind === "riser" ? "Riser" :
    kind === "arrester" ? "Arrester" :
    kind === "fuse" ? "Fuse" :
    kind === "regulator" ? "Regulator" :
    kind === "groundwire" ? "GroundWire" :
    kind === "poletag" ? "PoleTag" : "Equipment";
  return appendChild(poleEl, tag);
}

function appendChild(parent: XmlElement, tag: string): XmlElement {
  const container = childrenContainer(parent, true)!;
  const el: XmlElement = { type: "element", name: tag, attrs: [], children: [], selfClosing: false };
  attributesElement(el, true);
  container.children.push(el);
  return el;
}

function structuredCloneElement(el: XmlElement): XmlElement {
  return {
    type: "element",
    name: el.name,
    attrs: el.attrs.map((a) => ({ ...a })),
    selfClosing: el.selfClosing,
    children: el.children.map((c) => (c.type === "element" ? structuredCloneElement(c) : { ...c })),
  };
}

function stripChildObjects(el: XmlElement): void {
  const container = el.children.find((c) => c.type === "element" && c.name === "PPLChildElements");
  if (container && container.type === "element") container.children = [];
}

function removeElement(doc: XmlDocument, target: XmlElement): void {
  const visit = (el: XmlElement): boolean => {
    const idx = el.children.indexOf(target);
    if (idx >= 0) {
      el.children.splice(idx, 1);
      return true;
    }
    for (const c of el.children) if (c.type === "element" && visit(c)) return true;
    return false;
  };
  visit(doc.root);
}

/* ------------------------------------------------------------------ */
/* Synthesis for PoleSight-native projects                             */
/* ------------------------------------------------------------------ */

function synthesizeDocument(projectName?: string): XmlDocument {
  const scene: XmlElement = { type: "element", name: "PPLScene", attrs: [], children: [], selfClosing: false };
  attributesElement(scene, true);
  setAttr(scene, "Guid", cryptoId());
  setAttr(scene, "Description", projectName ?? "PoleSight AI project");
  setAttr(scene, "PPLVersion", "1");
  childrenContainer(scene, true);
  const root: XmlElement = {
    type: "element",
    name: "PPL",
    attrs: [
      { name: "DATE", value: new Date().toISOString() },
      { name: "USER", value: "PoleSight AI" },
      { name: "WORKSTATION", value: "PoleSight AI" },
    ],
    children: [scene],
    selfClosing: false,
  };
  return { declaration: 'xml version="1.0" encoding="utf-8"', bom: false, root };
}

function cryptoId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `pplx-${Math.random().toString(36).slice(2)}`;
}
