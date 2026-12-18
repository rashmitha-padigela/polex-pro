// OCalc Pro compatibility layer.
//
// This module is an ADDITIVE layer around the existing PoleSight AI model:
// nothing here changes the core pole/span/attachment types, the designer UI
// or any existing workflow. Projects created without OCalc keep working
// exactly as before.

export * from "./xml";
export * from "./pplx-dom";
export * from "./pplx-import";
export * from "./pplx-export";
export * from "./catalog";
export { chunkCatalogXml, type CatalogChunk } from "./catalog-chunk";
export { parseCatalogChunk } from "./catalog-parse";

import { importPplxProject } from "./pplx-import";
import { exportPplxProject, type OcalcExportInput } from "./pplx-export";

/** True when the text looks like an OCalc Pro PPLX (XML) file. */
export function isOcalcPplx(text: string): boolean {
  const head = text.slice(0, 4000).replace(/^\ufeff/, "").trimStart();
  return head.startsWith("<") && /<PPL[\s>]|<PPLScene[\s>]/.test(head);
}

/** Convenience: import then immediately re-export, used by round-trip tests. */
export function roundTripPplx(text: string): { xml: string; warnings: unknown[] } {
  const project = importPplxProject(text);
  const out = exportPplxProject({
    source: { sourceXml: project.sourceXml, links: project.links },
    poles: project.poles,
    spans: project.spans,
  } satisfies OcalcExportInput);
  return { xml: out.xml, warnings: [...project.warnings, ...out.warnings] };
}
