import type { FeatureCollection, Feature, Geometry } from "geojson";
import type { EngineeringFeatureProperties, ImportResult, ProgressCallback } from "./types";
import { normalizeCrs, projectFeatureCollection } from "./crs";
import { computeBbox } from "./bbox";
import { summarizeLayers } from "./summary";

export async function parseGeoJson(
  file: File,
  text: string,
  onProgress?: ProgressCallback,
): Promise<ImportResult> {
  onProgress?.({ stage: "parse", message: "Parsing GeoJSON" });
  const raw = JSON.parse(text) as unknown;
  let fc = coerceCollection(raw);
  const crs = extractCrs(raw) ?? "EPSG:4326";
  const normalized = normalizeCrs(crs);
  if (!extractCrs(raw) && coordinatesExceedWgs84(fc)) {
    throw new Error("GeoJSON coordinates are outside longitude/latitude ranges and no CRS is declared. Select or add the source CRS before import.");
  }
  onProgress?.({ stage: "project", message: `Reprojecting from ${normalized}` });
  fc = projectFeatureCollection(fc, normalized);
  return {
    format: "geojson",
    filename: file.name,
    sizeBytes: file.size,
    sourceCrs: normalized,
    bbox: computeBbox(fc),
    layers: summarizeLayers(fc),
    warnings: [],
    metadata: {},
    featureCollection: fc,
  };
}

function coordinatesExceedWgs84(fc: FeatureCollection<Geometry, EngineeringFeatureProperties>): boolean {
  const check = (value: unknown): boolean => {
    if (!Array.isArray(value)) return false;
    if (typeof value[0] === "number") return Math.abs(value[0]) > 180 || Math.abs(Number(value[1])) > 90;
    return value.some(check);
  };
  return fc.features.some((feature) => check((feature.geometry as { coordinates?: unknown } | null)?.coordinates));
}

function extractCrs(raw: unknown): string | undefined {
  const obj = raw as { crs?: { properties?: { name?: string; href?: string } }; name?: string } | null;
  const name = obj?.crs?.properties?.name ?? obj?.crs?.properties?.href;
  return typeof name === "string" ? name : undefined;
}

function coerceCollection(
  raw: unknown,
): FeatureCollection<Geometry, EngineeringFeatureProperties> {
  const r = raw as { type?: string; features?: unknown[]; geometry?: unknown };
  if (r?.type === "FeatureCollection" && Array.isArray(r.features)) {
    return {
      type: "FeatureCollection",
      features: r.features.map(coerceFeature),
    };
  }
  if (r?.type === "Feature") {
    return { type: "FeatureCollection", features: [coerceFeature(r)] };
  }
  if (r && typeof r === "object" && "type" in r && "coordinates" in r) {
    return {
      type: "FeatureCollection",
      features: [{
        type: "Feature",
        geometry: r as unknown as Geometry,
        properties: { attributes: {} },
      }],
    };
  }
  throw new Error("Not a valid GeoJSON document");
}

function coerceFeature(raw: unknown): Feature<Geometry, EngineeringFeatureProperties> {
  const r = raw as {
    type?: string; id?: string | number; geometry?: Geometry;
    properties?: Record<string, unknown> | null;
  };
  const props = { ...(r.properties ?? {}) } as Record<string, unknown>;
  const layer =
    typeof props.layer === "string" ? props.layer
    : typeof props.LAYER === "string" ? props.LAYER
    : typeof props.Layer === "string" ? props.Layer
    : undefined;
  return {
    type: "Feature",
    id: r.id,
    geometry: r.geometry as Geometry,
    properties: {
      layer,
      sourceId: r.id,
      attributes: props,
    },
  };
}
