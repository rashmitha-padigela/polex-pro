// Pure parser turning a MasterCatalog.pplc fragment into catalog items.
// Runs server-side (server function) — never on a full file in the browser.

import { parseXml, type XmlElement } from "./xml";
import { childElementsOf, readAttributeMap } from "./pplx-dom";
import { childElements, isElement } from "./xml";
import type { CatalogItem } from "./catalog";

const NAME_KEYS = ["Description", "Type", "Name", "Part Number", "PartNumber", "Catalog Name"];

/**
 * Parse a fragment of one or more catalog elements. `rootTag` is the wrapper
 * element the chunker stripped away; pass it so the fragment stays parseable.
 */
export function parseCatalogChunk(xmlFragment: string, rootTag = "PPLCatalog"): CatalogItem[] {
  const doc = parseXml(`<?xml version="1.0" encoding="utf-8"?><${rootTag}>${xmlFragment}</${rootTag}>`);
  const items: CatalogItem[] = [];
  for (const child of childElements(doc.root)) collect(child, items);
  return items;
}

function collect(el: XmlElement, out: CatalogItem[]): void {
  const attrs = readAttributeMap(el);
  const hasAttrs = Object.keys(attrs).length > 0;
  if (hasAttrs) {
    const guid = attrs["Guid"] || attrs["GUID"] || attrs["Id"] || undefined;
    out.push({
      guid: guid && guid.trim() !== "" ? guid.trim() : undefined,
      kind: el.name,
      name: firstOf(attrs, NAME_KEYS),
      description: attrs["Description"] || undefined,
      attributes: attrs,
    });
  }
  // Catalogs nest categories; descend through both PPL child containers and
  // plain element nesting so nothing is missed.
  const nested = childElementsOf(el);
  const plain = childElements(el).filter(
    (c) => c.name !== "ATTRIBUTES" && c.name !== "PPLChildElements" && isElement(c),
  );
  for (const c of nested.length ? nested : plain) collect(c, out);
}

function firstOf(attrs: Record<string, string>, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = attrs[k];
    if (v && v.trim() !== "") return v.trim();
  }
  return undefined;
}
