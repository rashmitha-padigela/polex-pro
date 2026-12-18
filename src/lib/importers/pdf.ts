// PDF importer: sends the PDF through the AI extraction server function and
// packages the returned poles/spans into an ImportResult. The GeoJSON layer
// carries any georeferenced poles so the map layer can render them; the
// full extracted payload lives on metadata.pdfExtraction so the designer
// can hydrate authoring state directly (same path as the PPLX importer).

import type { FeatureCollection } from "geojson";
import type {
  EngineeringFeature,
  EngineeringFeatureProperties,
  ImportResult,
  ImportWarning,
  ProgressCallback,
} from "./types";
import { extractFromPdf, type PdfExtractionResult } from "@/lib/pdf-extract.functions";

export async function parsePdf(
  file: File,
  buf: ArrayBuffer,
  onProgress?: ProgressCallback,
): Promise<ImportResult> {
  onProgress?.({ stage: "extract", message: "Uploading PDF to AI extractor…" });
  const base64 = arrayBufferToBase64(buf);

  onProgress?.({ stage: "parse", message: "Extracting poles & spans with AI vision…" });
  let extraction: PdfExtractionResult;
  try {
    extraction = await extractFromPdf({ data: { filename: file.name, base64 } });
  } catch (e) {
    throw new Error(`PDF extraction failed: ${(e as Error).message}`);
  }

  const warnings: ImportWarning[] = extraction.warnings.map((w) => ({ code: "ai", message: w }));

  const features: EngineeringFeature[] = extraction.poles
    .filter((p) => typeof p.gpsLat === "number" && typeof p.gpsLng === "number")
    .map((p, i) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [p.gpsLng!, p.gpsLat!] },
      properties: {
        layer: "Poles",
        attributes: {
          label: p.label,
          height_ft: p.height_ft,
          poleClass: p.poleClass,
          material: p.material,
          attachmentCount: p.attachments.length,
        },
        labels: { name: p.label },
        sourceId: i,
        entityType: "Pole",
      } as EngineeringFeatureProperties,
    }));

  const fc: FeatureCollection = { type: "FeatureCollection", features };

  onProgress?.({ stage: "done", message: `Extracted ${extraction.poles.length} pole(s), ${extraction.spans.length} span(s)` });

  return {
    format: "pdf",
    filename: file.name,
    sizeBytes: file.size,
    sourceCrs: features.length > 0 ? "EPSG:4326" : undefined,
    layers: [
      { name: "Poles", count: features.length, geometryTypes: ["Point"], color: "#0ea5e9" },
    ],
    warnings,
    metadata: {
      pdfExtraction: extraction,
      aiConfidence: extraction.confidence,
    },
    featureCollection: fc as ImportResult["featureCollection"],
  };
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  let s = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(s);
}
