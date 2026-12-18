import { buildTerrain } from "./terrain";
import { buildTin, tinContours } from "./tin";

/** Cap raw vertices passed to Delaunator so multi-million-point LiDAR tiles never OOM the worker. */
const TIN_POINT_CAP = 120_000;

export function buildGroundSurface(xs: Float64Array, ys: Float64Array, zs: Float64Array, cell: number | null, maxEdge: number | null, contourInterval: number) {
  const terrain = buildTerrain(xs, ys, zs, cell);
  if (!terrain) return null;
  let tinXs = xs, tinYs = ys, tinZs = zs;
  let effectiveMaxEdge = maxEdge ?? terrain.cell * 3;
  const warnings = [...terrain.warnings];
  if (xs.length > TIN_POINT_CAP) {
    // Build TIN from measured DTM cells (strided if needed) so worker memory stays bounded.
    let measured = 0;
    for (let k = 0; k < terrain.z.length; k++) if (!Number.isNaN(terrain.z[k])) measured++;
    const step = Math.max(1, Math.ceil(Math.sqrt(measured / TIN_POINT_CAP)));
    const gx: number[] = [], gy: number[] = [], gz: number[] = [];
    for (let j = 0; j < terrain.ny; j += step) for (let i = 0; i < terrain.nx; i += step) {
      const z = terrain.z[j * terrain.nx + i];
      if (z == null || Number.isNaN(z)) continue;
      gx.push(terrain.minX + (i + 0.5) * terrain.cell);
      gy.push(terrain.minY + (j + 0.5) * terrain.cell);
      gz.push(z);
    }
    if (gx.length >= 3) {
      tinXs = Float64Array.from(gx); tinYs = Float64Array.from(gy); tinZs = Float64Array.from(gz);
      if (maxEdge == null) effectiveMaxEdge = Math.max(terrain.cell * 3, step * terrain.cell * 3);
      warnings.push(`TIN surface built from ${gx.length.toLocaleString()} terrain cells (full ${xs.length.toLocaleString()} ground points kept in DTM).`);
    }
  }
  const tin = buildTin(tinXs, tinYs, tinZs, effectiveMaxEdge);
  let contours: Float64Array = new Float64Array();
  try {
    contours = tinContours(tin, contourInterval);
  } catch {
    warnings.push(`Contours omitted at interval ${contourInterval} — increase contour interval to display contours.`);
  }
  return { ...terrain, warnings, tin, contours };
}