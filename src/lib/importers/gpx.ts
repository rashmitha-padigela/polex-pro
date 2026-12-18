import { gpx as gpxToGeoJson } from "@tmcw/togeojson";
import type { FeatureCollection, Feature, Geometry } from "geojson";
import type { EngineeringFeatureProperties, ImportResult, ProgressCallback } from "./types";
import { projectFeatureCollection } from "./crs";
import { computeBbox } from "./bbox";
import { summarizeLayers } from "./summary";

export async function parseGpx(
  file: File,
  text: string,
  onProgress?: ProgressCallback,
): Promise<ImportResult> {
  onProgress?.({ stage: "parse", message: "Parsing GPX" });
  const dom = new DOMParser().parseFromString(text, "application/xml");
  const err = dom.querySelector("parsererror");
  if (err) throw new Error(`Invalid GPX: ${err.textContent?.slice(0, 200)}`);
  const raw = gpxToGeoJson(dom) as FeatureCollection<Geometry, Record<string, unknown>>;
  const fc: FeatureCollection<Geometry, EngineeringFeatureProperties> = {
    type: "FeatureCollection",
    features: raw.features.map((f: Feature<Geometry, Record<string, unknown>>) => ({
      type: "Feature",
      id: f.id,
      geometry: f.geometry,
      properties: {
        layer: typeof f.properties?.type === "string" ? (f.properties.type as string) : "GPX",
        sourceId: f.id,
        entityType: f.geometry?.type,
        labels: typeof f.properties?.name === "string" ? { name: f.properties.name as string } : undefined,
        attributes: f.properties ?? {},
      },
    })),
  };
  const projected = projectFeatureCollection(fc, "EPSG:4326");
  return {
    format: "gpx",
    filename: file.name,
    sizeBytes: file.size,
    sourceCrs: "EPSG:4326",
    bbox: computeBbox(projected),
    layers: summarizeLayers(projected),
    warnings: [],
    metadata: {
      creator: dom.documentElement.getAttribute("creator") ?? undefined,
      tracks: dom.querySelectorAll("trk").length,
      routes: dom.querySelectorAll("rte").length,
      waypoints: dom.querySelectorAll("wpt").length,
    },
    featureCollection: projected,
  };
}
