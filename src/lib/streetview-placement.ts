// Street View / map placement → pole metadata. Shared by the designer and tests
// so the same rules decide position source, status and elevation.
import type { PoleState } from "@/components/pole-designer/types";
import type { LidarPlacement } from "@/lib/pointcloud/lidar-place";
import { syncPoleLayoutFromGps } from "@/lib/coordinates";

export interface StreetViewMark {
  lat: number; lng: number;
  capture?: PoleState["streetViewCapture"];
}

/**
 * Metadata applied to a pole created from a marked location. A LiDAR point
 * supplies position and measured base elevation; a map-only mark supplies
 * lat/lng and no elevation (never fabricated).
 */
export function buildPlacementExtra(sv: StreetViewMark | null | undefined, lp: LidarPlacement | null | undefined, now = new Date().toISOString()): Partial<PoleState> {
  return {
    ...(lp ? {
      layoutX_ft: lp.layoutX_ft, layoutZ_ft: lp.layoutZ_ft,
      groundElevation_ft: lp.groundElevation_ft, elevationSource: "pointcloud" as const, elevationDatum: lp.verticalDatum,
      elevationUpdatedAt: now, sourceCrs: lp.crsLabel,
    } : {}),
    ...(sv ? {
      locationSource: lp ? "Manual Street View / Map Placement + LiDAR point" : "Manual Street View / Map Placement",
      locationStatus: lp ? "lidar" as const : "map-selected" as const,
      streetViewCapture: sv.capture,
    } : {}),
  };
}

/** Apply placement metadata to newly created poles, after any GPS layout sync. */
export function withPlacementExtra(list: PoleState[], ids: string[], extra?: Partial<PoleState>): PoleState[] {
  if (!extra) return list;
  const set = new Set(ids);
  return list.map((p) => (set.has(p.id) ? { ...p, ...extra } : p));
}

/** Add one new pole at a marked location to an existing design. */
export function addPoleAtMark(prev: PoleState[], pole: PoleState, sv: StreetViewMark, lp: LidarPlacement | null): PoleState[] {
  const p = { ...pole, gpsLat: sv.lat, gpsLng: sv.lng };
  return withPlacementExtra(syncPoleLayoutFromGps([...prev, p]), [p.id], buildPlacementExtra(sv, lp));
}
