// DWG is a proprietary binary CAD format. Browser environments cannot write
// true DWG without a native Autodesk/ODA library. As a lossless-fallback we
// emit a DXF that AutoCAD imports and re-saves as DWG (File → Save As →
// AutoCAD 2018 DWG). This is the same pipeline PLS-CADD and Overhead uses.
// Returns { blob, filename, note } so the caller can surface the workflow.

import type { PoleState, Span } from "@/components/pole-designer/types";
import { buildDxf, type DxfExportOptions } from "./dxf";

export function buildDwgFallback(
  poles: PoleState[], spans: Span[], opts: DxfExportOptions = {},
): { blob: Blob; filename: string; note: string } {
  const dxf = buildDxf(poles, spans, opts);
  return {
    blob: new Blob([dxf], { type: "application/dxf" }),
    filename: `pole-design-${Date.now()}.dxf`,
    note: "DWG is Autodesk-proprietary — exported an AutoCAD-compatible DXF instead. Open it in AutoCAD and use \"Save As → DWG 2018\" for a native .dwg.",
  };
}
