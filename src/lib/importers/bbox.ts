import type { FeatureCollection, Geometry, Position, BBox } from "geojson";

function walk(coords: unknown, fn: (p: Position) => void): void {
  if (!Array.isArray(coords)) return;
  if (typeof coords[0] === "number") { fn(coords as Position); return; }
  for (const c of coords as unknown[]) walk(c, fn);
}

export function computeBbox(fc: FeatureCollection<Geometry>): BBox | undefined {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let any = false;
  for (const f of fc.features) {
    const g = f.geometry;
    if (!g) continue;
    if (g.type === "GeometryCollection") {
      for (const sub of g.geometries) walk((sub as { coordinates?: unknown }).coordinates, hit);
    } else {
      walk((g as { coordinates?: unknown }).coordinates, hit);
    }
  }
  function hit(p: Position) {
    any = true;
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
  }
  return any ? [minX, minY, maxX, maxY] : undefined;
}
