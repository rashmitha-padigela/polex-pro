import type { SupportedFormat } from "./types";

export function detectFormat(filename: string, magic?: Uint8Array): SupportedFormat {
  const ext = filename.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "geojson": return "geojson";
    case "json":    return "json";
    case "kml":     return "kml";
    case "kmz":     return "kmz";
    case "gpx":     return "gpx";
    case "dxf":     return "dxf";
    case "dwg":     return "dwg";
    case "shp":
    case "zip":     return "shp"; // shpjs accepts either
    case "pfng":    return "pfng";
    case "pplx":    return "pplx";
    case "pdf":     return "pdf";
  }
  if (magic) {
    if (magic[0] === 0x25 && magic[1] === 0x50 && magic[2] === 0x44 && magic[3] === 0x46) return "pdf"; // %PDF
    if (magic[0] === 0x50 && magic[1] === 0x4b) return "kmz"; // zip-ish
  }
  return "unknown";
}

export const NEEDS_ARRAYBUFFER: SupportedFormat[] = ["kmz", "shp", "dwg", "pfng", "pdf"];
export const TEXT_FORMATS: SupportedFormat[] = ["json", "geojson", "kml", "gpx", "dxf", "pplx"];
