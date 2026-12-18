// ============================================================================
// PLS-CADD import -> designer 3D scene geometry
// ----------------------------------------------------------------------------
// Converts imported PLS-CADD assets (WGS84 lng/lat/alt, metres) into the pole
// designer's local Cartesian frame (feet; +X east, -Z north, +Y up from the
// lowest imported altitude). Geometry is authored exactly as parsed: no
// re-projection shortcuts, no flattening, no simplification of vertices other
// than an explicit safety budget for pathological structures.
// ============================================================================

import { enuFromLatLng } from "@/lib/coordinates";
import { PLS_TYPE_COLORS, type PlsAssetType, type PlsCaddModel } from "./types";

const FT_PER_M = 1 / 0.3048;
/** Hard vertex budget so a 25k-polygon structure cannot stall the renderer. */
const MAX_SEGMENT_VERTICES = 600_000;

export interface PlsSceneLineBatch {
  type: PlsAssetType;
  color: string;
  /** Flat xyz triples, consumed as THREE.LineSegments. */
  positions: Float32Array;
}

export interface PlsScenePointBatch {
  type: PlsAssetType;
  color: string;
  positions: Float32Array;
}

export interface PlsScene3D {
  origin: { lat: number; lng: number; baseAltitude_m: number };
  /** Bounding box in designer feet. */
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
  radius_ft: number;
  lines: PlsSceneLineBatch[];
  points: PlsScenePointBatch[];
  /** Highlight geometry, keyed by asset id (built lazily for selection). */
  assetLines: Map<string, Float32Array>;
  assetPoints: Map<string, Float32Array>;
  vertexCount: number;
  truncated: boolean;
}

function modelBounds(model: PlsCaddModel) {
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  let minAlt = Infinity;
  for (const a of model.assets) {
    for (const g of a.geometries) {
      for (const c of g.coordinates) {
        const [lng, lat, alt] = c;
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (Number.isFinite(alt) && (alt as number) < minAlt) minAlt = alt as number;
      }
    }
  }
  return { minLng, minLat, maxLng, maxLat, minAlt: Number.isFinite(minAlt) ? minAlt : 0 };
}

/**
 * Build renderable 3D geometry for an imported PLS-CADD model.
 * `anchor` pins the local frame to an existing georeferenced pole so imported
 * assets land in the same local coordinates as the designed network; without
 * one the imported extent is centred on its own midpoint.
 */
export function buildPlsScene3D(
  model: PlsCaddModel,
  anchor?: { lat: number; lng: number } | null,
): PlsScene3D {
  const b = modelBounds(model);
  const hasExtent = Number.isFinite(b.minLng) && Number.isFinite(b.minLat);
  const origin = anchor && Number.isFinite(anchor.lat) && Number.isFinite(anchor.lng)
    ? { lat: anchor.lat, lng: anchor.lng }
    : hasExtent
      ? { lat: (b.minLat + b.maxLat) / 2, lng: (b.minLng + b.maxLng) / 2 }
      : { lat: 0, lng: 0 };

  const toLocal = (c: number[]): [number, number, number] | null => {
    const [lng, lat, alt] = c;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    const { east_ft, north_ft } = enuFromLatLng(lat, lng, origin);
    const y = ((Number.isFinite(alt) ? (alt as number) : b.minAlt) - b.minAlt) * FT_PER_M;
    return [east_ft, y, -north_ft];
  };

  const lineByType = new Map<PlsAssetType, number[]>();
  const pointByType = new Map<PlsAssetType, number[]>();
  const assetLines = new Map<string, Float32Array>();
  const assetPoints = new Map<string, Float32Array>();
  let min: [number, number, number] = [Infinity, Infinity, Infinity];
  let max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let vertexCount = 0;
  let truncated = false;

  const track = (p: [number, number, number]) => {
    for (let i = 0; i < 3; i++) {
      if (p[i] < min[i]) min[i] = p[i];
      if (p[i] > max[i]) max[i] = p[i];
    }
  };

  for (const asset of model.assets) {
    const seg: number[] = [];
    const pts: number[] = [];
    for (const g of asset.geometries) {
      const local = g.coordinates.map(toLocal).filter((p): p is [number, number, number] => !!p);
      if (!local.length) continue;
      local.forEach(track);
      if (g.kind === "Point" || g.kind === "Model") {
        for (const p of local) pts.push(p[0], p[1], p[2]);
        continue;
      }
      const closed = g.kind === "Polygon" || g.kind === "LinearRing";
      for (let i = 0; i + 1 < local.length; i++) {
        seg.push(...local[i], ...local[i + 1]);
      }
      if (closed && local.length > 2) seg.push(...local[local.length - 1], ...local[0]);
      if (g.holes) {
        for (const ring of g.holes) {
          const h = ring.map(toLocal).filter((p): p is [number, number, number] => !!p);
          h.forEach(track);
          for (let i = 0; i + 1 < h.length; i++) seg.push(...h[i], ...h[i + 1]);
          if (h.length > 2) seg.push(...h[h.length - 1], ...h[0]);
        }
      }
    }
    if (!seg.length && !pts.length) continue;
    vertexCount += seg.length / 3 + pts.length / 3;
    if (seg.length) {
      assetLines.set(asset.id, new Float32Array(seg));
      const bucket = lineByType.get(asset.type) ?? [];
      if (bucket.length / 3 + seg.length / 3 > MAX_SEGMENT_VERTICES) {
        truncated = true;
      } else {
        for (let i = 0; i < seg.length; i++) bucket.push(seg[i]);
        lineByType.set(asset.type, bucket);
      }
    }
    if (pts.length) {
      assetPoints.set(asset.id, new Float32Array(pts));
      const bucket = pointByType.get(asset.type) ?? [];
      for (let i = 0; i < pts.length; i++) bucket.push(pts[i]);
      pointByType.set(asset.type, bucket);
    }
  }

  if (!Number.isFinite(min[0])) { min = [0, 0, 0]; max = [0, 0, 0]; }
  const center: [number, number, number] = [
    (min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2,
  ];
  const radius_ft = Math.max(
    20,
    0.5 * Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]),
  );

  return {
    origin: { ...origin, baseAltitude_m: b.minAlt },
    min, max, center, radius_ft,
    lines: [...lineByType.entries()].map(([type, arr]) => ({
      type, color: PLS_TYPE_COLORS[type], positions: new Float32Array(arr),
    })),
    points: [...pointByType.entries()].map(([type, arr]) => ({
      type, color: PLS_TYPE_COLORS[type], positions: new Float32Array(arr),
    })),
    assetLines, assetPoints, vertexCount, truncated,
  };
}
