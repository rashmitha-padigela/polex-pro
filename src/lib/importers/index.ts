// Orchestrator: detect → read → dispatch → normalize → emit ImportResult.

import type { ImportResult, ProgressCallback, SupportedFormat } from "./types";
import { detectFormat, NEEDS_ARRAYBUFFER } from "./detect";
import { parseAppJson } from "./json";
import { parseGeoJson } from "./geojson";
import { parseKml, parseKmz } from "./kml";
import { parseGpx } from "./gpx";
import { parseDxf, type DxfOptions } from "./dxf";
import { parseShp } from "./shp";
import { parsePfng } from "./pfng";
import { parseDwg } from "./dwg";
import { parsePplx } from "./pplx";
import { parsePdf } from "./pdf";
import { isPlsCaddKml, isPlsCaddKmz, parsePlsCaddKml, parsePlsCaddKmz } from "./plscadd";

export { buildPplxEnvelope, PPLX_VERSION, type PplxEnvelope, type PplxPayload } from "./pplx";

export * from "./types";
export { detectFormat } from "./detect";

export interface ImportOptions {
  forceFormat?: SupportedFormat;
  dxf?: DxfOptions;
  onProgress?: ProgressCallback;
}

export async function importFile(file: File, opts: ImportOptions = {}): Promise<ImportResult> {
  const { onProgress } = opts;
  onProgress?.({ stage: "detect", message: `Inspecting ${file.name}` });

  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const format = opts.forceFormat ?? detectFormat(file.name, head);
  if (format === "unknown") throw new Error(`Unsupported file type: ${file.name}`);

  onProgress?.({ stage: "read", message: `Reading ${file.name} (${humanSize(file.size)})` });

  if (NEEDS_ARRAYBUFFER.includes(format)) {
    const buf = await file.arrayBuffer();
    switch (format) {
      case "kmz":
        // PLS-CADD exports get the full utility-asset parser; other KMZ files
        // keep the generic placemark reader.
        return (await isPlsCaddKmz(buf))
          ? parsePlsCaddKmz(file, buf, onProgress)
          : parseKmz(file, buf, onProgress);
      case "shp":  return parseShp(file, buf, onProgress);
      case "pfng": return parsePfng(file, buf, onProgress);
      case "dwg":  return parseDwg(file, buf, onProgress);
      case "pdf":  return parsePdf(file, buf, onProgress);
    }
  }
  const text = await file.text();
  switch (format) {
    case "json":    return parseAppJson(file, text, onProgress);
    case "geojson": return parseGeoJson(file, text, onProgress);
    case "kml":     return isPlsCaddKml(text)
      ? parsePlsCaddKml(file, text, onProgress)
      : parseKml(file, text, onProgress);
    case "gpx":     return parseGpx(file, text, onProgress);
    case "dxf":     return parseDxf(file, text, onProgress, opts.dxf);
    case "pplx":    return parsePplx(file, text, onProgress);
  }
  throw new Error(`No parser wired for format ${format}`);
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
