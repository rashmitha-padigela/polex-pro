// Detect the coordinate reference system embedded in a DXF file.
// AutoCAD stores geo data in several places depending on the producer:
//   * ACAD "GEODATA" object (coordinate system WKT / EPSG in an XRECORD)
//   * $GEOLATITUDE / $GEOLONGITUDE header vars (design point)
//   * ESRI / Civil3D custom properties holding "EPSG:xxxxx" or a PROJCS WKT
// We scan the raw text because dxf-parser drops most of these objects.

import { normalizeCrs, canProject } from "@/lib/importers/crs";

export interface DxfCrsDetection {
  crs: string;               // "" when nothing usable was found
  confidence: "high" | "medium" | "low" | "none";
  evidence: string;
  wkt?: string;
  designPoint?: { lat: number; lng: number };
}

export function detectDxfCrs(text: string): DxfCrsDetection {
  const head = text.length > 4_000_000 ? text.slice(0, 4_000_000) : text;

  // 1. Explicit EPSG references (GEODATA CoordinateSystemDefinition, ESRI props)
  const epsg = head.match(/EPSG[\s:_"']{0,3}(\d{4,6})/i);
  if (epsg) {
    const code = `EPSG:${epsg[1]}`;
    if (canProject(normalizeCrs(code))) {
      return { crs: normalizeCrs(code), confidence: "high", evidence: `EPSG code ${epsg[1]} found in DXF metadata` };
    }
  }

  // 2. Embedded WKT (PROJCS/PROJCRS). proj4 can consume it directly.
  const wktMatch = head.match(/(PROJCS|PROJCRS)\s*\[[\s\S]{20,4000}?\]\s*\]/i);
  if (wktMatch) {
    const wkt = wktMatch[0];
    const code = normalizeCrs(wkt);
    if (code && canProject(code)) {
      const named = wkt.match(/^(?:PROJCS|PROJCRS)\s*\[\s*"([^"]+)"/i);
      return { crs: code, confidence: "high", evidence: `Embedded WKT: ${named?.[1] ?? "projected CRS"}`, wkt };
    }
  }

  // 3. Header design point → at least tells us where on earth we are.
  const lat = numVar(head, "$GEOLATITUDE");
  const lng = numVar(head, "$GEOLONGITUDE");
  if (lat != null && lng != null && (lat !== 0 || lng !== 0)) {
    const utm = utmForLatLng(lat, lng);
    return {
      crs: utm,
      confidence: "medium",
      evidence: `GEODATA design point ${lat.toFixed(6)}, ${lng.toFixed(6)} → suggested ${utm}`,
      designPoint: { lat, lng },
    };
  }

  return { crs: "", confidence: "none", evidence: "No CRS metadata found in the DXF." };
}

function numVar(text: string, name: string): number | null {
  const i = text.indexOf(name);
  if (i < 0) return null;
  const m = text.slice(i, i + 200).match(/\n\s*(?:40|9\d)\s*\r?\n\s*(-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)/);
  return m ? parseFloat(m[1]) : null;
}

export function utmForLatLng(lat: number, lng: number): string {
  const zone = Math.min(60, Math.max(1, Math.floor((lng + 180) / 6) + 1));
  return lat >= 0 ? `EPSG:${32600 + zone}` : `EPSG:${32700 + zone}`;
}
