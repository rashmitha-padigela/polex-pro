import type { FeatureCollection, Feature, Geometry } from "geojson";
import type { EngineeringFeatureProperties, ImportResult, ProgressCallback } from "./types";
import { parseGeoJson } from "./geojson";
import { projectFeatureCollection } from "./crs";
import { computeBbox } from "./bbox";
import { summarizeLayers } from "./summary";

// Native "engineering" JSON that the app produces on export.  We keep support
// for arbitrary shapes: a `poles`/`spans` payload, a raw GeoJSON, or a list
// of `{lat,lng,attributes}` records.
export async function parseAppJson(
  file: File,
  text: string,
  onProgress?: ProgressCallback,
): Promise<ImportResult> {
  onProgress?.({ stage: "parse", message: "Parsing JSON" });
  const raw = JSON.parse(text) as unknown;

  // GeoJSON?
  if (isGeoJsonLike(raw)) return parseGeoJson(file, text, onProgress);

  const rec = raw as { poles?: Array<Record<string, unknown>>; spans?: Array<Record<string, unknown>>; points?: Array<Record<string, unknown>> };
  const features: Feature<Geometry, EngineeringFeatureProperties>[] = [];

  if (Array.isArray(rec.poles)) {
    for (const p of rec.poles) {
      const lng = numField(p, ["gpsLng", "lng", "longitude", "x"]);
      const lat = numField(p, ["gpsLat", "lat", "latitude", "y"]);
      if (lng == null || lat == null) continue;
      features.push({
        type: "Feature",
        id: (p.id as string) ?? undefined,
        geometry: { type: "Point", coordinates: [lng, lat] },
        properties: {
          layer: "Poles",
          entityType: "pole",
          sourceId: (p.id as string) ?? undefined,
          labels: { name: String(p.label ?? p.name ?? "Pole") },
          attributes: p,
        },
      });
    }
  }
  if (Array.isArray(rec.spans)) {
    const poleById = new Map<string, [number, number]>();
    for (const f of features) {
      if (f.geometry.type === "Point" && typeof f.id === "string") {
        poleById.set(f.id, f.geometry.coordinates as [number, number]);
      }
    }
    for (const s of rec.spans) {
      const a = poleById.get(String(s.from));
      const b = poleById.get(String(s.to));
      if (!a || !b) continue;
      features.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: [a, b] },
        properties: { layer: "Spans", entityType: "span", attributes: s },
      });
    }
  }
  if (!features.length && Array.isArray(rec.points)) {
    for (const p of rec.points) {
      const lng = numField(p, ["lng", "longitude", "x"]);
      const lat = numField(p, ["lat", "latitude", "y"]);
      if (lng == null || lat == null) continue;
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [lng, lat] },
        properties: { layer: "Points", attributes: p },
      });
    }
  }

  if (!features.length) throw new Error("JSON does not contain any recognizable geometry (expected GeoJSON, poles, or points)");
  const fc: FeatureCollection<Geometry, EngineeringFeatureProperties> = { type: "FeatureCollection", features };
  const projected = projectFeatureCollection(fc, "EPSG:4326");
  return {
    format: "json",
    filename: file.name,
    sizeBytes: file.size,
    sourceCrs: "EPSG:4326",
    bbox: computeBbox(projected),
    layers: summarizeLayers(projected),
    warnings: [],
    metadata: { keys: Object.keys(rec) },
    featureCollection: projected,
  };
}

function isGeoJsonLike(raw: unknown): boolean {
  const r = raw as { type?: string; features?: unknown; coordinates?: unknown; geometry?: unknown };
  return r?.type === "FeatureCollection" || r?.type === "Feature" ||
    (typeof r?.type === "string" && "coordinates" in (r as object));
}

function numField(o: Record<string, unknown>, keys: string[]): number | undefined {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "number" && isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v))) return Number(v);
  }
  return undefined;
}
