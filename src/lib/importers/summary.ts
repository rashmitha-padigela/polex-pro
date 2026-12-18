import type { FeatureCollection, Geometry } from "geojson";
import type { EngineeringFeatureProperties, ImportLayerSummary } from "./types";

export function summarizeLayers(
  fc: FeatureCollection<Geometry, EngineeringFeatureProperties>,
): ImportLayerSummary[] {
  const byLayer = new Map<string, { count: number; types: Set<string>; color?: string }>();
  for (const f of fc.features) {
    const name = f.properties?.layer ?? "default";
    const entry = byLayer.get(name) ?? { count: 0, types: new Set<string>(), color: undefined };
    entry.count += 1;
    if (f.geometry?.type) entry.types.add(f.geometry.type);
    if (!entry.color && f.properties?.style?.stroke) entry.color = f.properties.style.stroke;
    byLayer.set(name, entry);
  }
  return [...byLayer.entries()].map(([name, v]) => ({
    name,
    count: v.count,
    geometryTypes: [...v.types],
    color: v.color,
  }));
}
