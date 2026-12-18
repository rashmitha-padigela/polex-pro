// OCalc Pro PPLX document model.
//
// A .pplx file is an XML tree of the shape:
//
//   <PPL DATE="..." USER="..." WORKSTATION="...">
//     <PPLScene>
//       <ATTRIBUTES><VALUE NAME="Guid" TYPE="String">…</VALUE>…</ATTRIBUTES>
//       <PPLChildElements>
//         <WoodPole>
//           <ATTRIBUTES>…</ATTRIBUTES>
//           <PPLChildElements><Crossarm>…<Insulator>…<Span>…</PPLChildElements>
//         </WoodPole>
//       </PPLChildElements>
//     </PPLScene>
//   </PPL>
//
// This module keeps the parsed XML tree as the single lossless source of
// truth and layers typed accessors on top. Nothing is ever dropped: writing
// an attribute mutates the existing <VALUE> node in place (preserving its
// TYPE and sibling order) or appends a new one.

import {
  childElements,
  cloneDocument,
  firstChild,
  isElement,
  parseXml,
  serializeXml,
  setText,
  textOf,
  type XmlDocument,
  type XmlElement,
} from "./xml";

export const ATTRIBUTES_TAG = "ATTRIBUTES";
export const CHILDREN_TAG = "PPLChildElements";
export const VALUE_TAG = "VALUE";

export type PplValueType = "String" | "Double" | "Int32" | "Boolean" | string;

export interface PplNodeRef {
  element: XmlElement;
  /** Stable structural address, e.g. `PPL/PPLScene/PPLChildElements/WoodPole[0]`. */
  path: string;
  tag: string;
  parentPath?: string;
  depth: number;
}

export function parsePplxDocument(text: string): XmlDocument {
  const doc = parseXml(text);
  const rootName = doc.root.name;
  if (rootName !== "PPL" && rootName !== "PPLScene") {
    throw new Error(`Not an engineering PPLX document: root element is <${rootName}>`);
  }
  return doc;
}

export function serializePplxDocument(doc: XmlDocument): string {
  return serializeXml(doc, { indent: true });
}

export { cloneDocument };

/** The <PPLScene> element (root itself when the file starts at the scene). */
export function sceneOf(doc: XmlDocument): XmlElement {
  if (doc.root.name === "PPLScene") return doc.root;
  const scene = firstChild(doc.root, "PPLScene");
  if (!scene) throw new Error("Engineering PPLX: missing <PPLScene>");
  return scene;
}

/* ------------------------------------------------------------------ */
/* ATTRIBUTES access                                                   */
/* ------------------------------------------------------------------ */

export interface PplAttribute {
  name: string;
  type: PplValueType;
  value: string;
}

export function attributesElement(el: XmlElement, create = false): XmlElement | undefined {
  const existing = firstChild(el, ATTRIBUTES_TAG);
  if (existing || !create) return existing;
  const created: XmlElement = { type: "element", name: ATTRIBUTES_TAG, attrs: [], children: [], selfClosing: false };
  el.children.unshift(created);
  el.selfClosing = false;
  return created;
}

export function readAttributes(el: XmlElement): PplAttribute[] {
  const attrsEl = attributesElement(el);
  if (!attrsEl) return [];
  return childElements(attrsEl, VALUE_TAG).map((v) => ({
    name: v.attrs.find((a) => a.name === "NAME")?.value ?? "",
    type: v.attrs.find((a) => a.name === "TYPE")?.value ?? "String",
    value: textOf(v),
  }));
}

export function readAttributeMap(el: XmlElement): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of readAttributes(el)) if (a.name) out[a.name] = a.value;
  return out;
}

export function readAttributeTypes(el: XmlElement): Record<string, PplValueType> {
  const out: Record<string, PplValueType> = {};
  for (const a of readAttributes(el)) if (a.name) out[a.name] = a.type;
  return out;
}

export function getAttr(el: XmlElement, name: string): string | undefined {
  const attrsEl = attributesElement(el);
  if (!attrsEl) return undefined;
  const v = childElements(attrsEl, VALUE_TAG).find((n) => n.attrs.find((a) => a.name === "NAME")?.value === name);
  return v ? textOf(v) : undefined;
}

export function getNumberAttr(el: XmlElement, name: string): number | undefined {
  const raw = getAttr(el, name);
  if (raw == null || raw.trim() === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Write an attribute value in place. Existing <VALUE> nodes keep their TYPE
 * and position; new attributes are appended with the supplied type so OCalc
 * still parses the file.
 */
export function setAttr(el: XmlElement, name: string, value: string, type: PplValueType = "String"): void {
  const attrsEl = attributesElement(el, true)!;
  const existing = childElements(attrsEl, VALUE_TAG).find(
    (n) => n.attrs.find((a) => a.name === "NAME")?.value === name,
  );
  if (existing) {
    setText(existing, value);
    return;
  }
  attrsEl.children.push({
    type: "element",
    name: VALUE_TAG,
    attrs: [
      { name: "NAME", value: name },
      { name: "TYPE", value: type },
    ],
    children: value === "" ? [] : [{ type: "text", text: value }],
    selfClosing: value === "",
  });
  attrsEl.selfClosing = false;
}

export function setNumberAttr(el: XmlElement, name: string, value: number, type: PplValueType = "Double"): void {
  if (!Number.isFinite(value)) return;
  setAttr(el, name, formatOcalcNumber(value), type);
}

/**
 * OCalc writes .NET round-trip doubles. We mirror that: integral values keep
 * no decimal point, everything else keeps full JS precision (which is the
 * same 17 significant digits .NET "R" produces).
 */
export function formatOcalcNumber(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return String(n);
}

/* ------------------------------------------------------------------ */
/* Tree walking                                                        */
/* ------------------------------------------------------------------ */

export function childElementsOf(el: XmlElement): XmlElement[] {
  const container = firstChild(el, CHILDREN_TAG);
  if (!container) return [];
  return childElements(container).filter((c) => c.name !== ATTRIBUTES_TAG);
}

export function childrenContainer(el: XmlElement, create = false): XmlElement | undefined {
  const existing = firstChild(el, CHILDREN_TAG);
  if (existing || !create) return existing;
  const created: XmlElement = { type: "element", name: CHILDREN_TAG, attrs: [], children: [], selfClosing: false };
  el.children.push(created);
  el.selfClosing = false;
  return created;
}

/** Depth-first walk over every PPL object node (skips ATTRIBUTES/VALUE plumbing). */
export function walkNodes(doc: XmlDocument): PplNodeRef[] {
  const out: PplNodeRef[] = [];
  const visit = (el: XmlElement, path: string, parentPath: string | undefined, depth: number) => {
    out.push({ element: el, path, tag: el.name, parentPath, depth });
    const kids = childElementsOf(el);
    const counters = new Map<string, number>();
    for (const kid of kids) {
      const n = counters.get(kid.name) ?? 0;
      counters.set(kid.name, n + 1);
      visit(kid, `${path}/${kid.name}[${n}]`, path, depth + 1);
    }
  };
  const scene = sceneOf(doc);
  visit(scene, "PPLScene", undefined, 0);
  return out;
}

export function findByPath(doc: XmlDocument, path: string): XmlElement | undefined {
  return walkNodes(doc).find((n) => n.path === path)?.element;
}

export function findByGuid(doc: XmlDocument, guid: string): PplNodeRef | undefined {
  return walkNodes(doc).find((n) => getAttr(n.element, "Guid") === guid);
}

export function isPoleTag(tag: string): boolean {
  return /Pole$/.test(tag) && tag !== "PPLScene";
}

export { isElement, textOf, firstChild, childElements };
export type { XmlDocument, XmlElement };
