// Converts a picked LiDAR point (original file coordinates) into a design pole
// placement. Lat/lng are produced only by an exact CRS reprojection; otherwise
// they stay absent and the native X/Y/Z are reported with their CRS label.
import { cloudToDesign, effectiveOrigin, getPointCloudState, unitToFt, unitToM } from "./store";
import { CAT } from "./types";
import { enuFromLatLng } from "@/lib/coordinates";
import { cloudToLatLng, geoCloudToDesign, geoDesignToCloud, registerCloudCrs } from "./geo";
import { resolveCloudCrs } from "./alignment";
import { isUsNad83, nad83ToWgs84, decimalYear } from "./datum";
import { resolveCloudGround, SNAP_DIRECT_RADIUS_M } from "./snap";

export interface LidarPlacement {
  X: number; Y: number; Z: number; dataset: string;
  unit: string; crsLabel: string;
  lat: number | null; lng: number | null;
  layoutX_ft: number; layoutZ_ft: number;
  groundElevation_ft: number; verticalDatum: string;
}

export function lidarPlacement(p: { X: number; Y: number; Z: number; dataset: string }): LidarPlacement | null {
  const st = getPointCloudState(); const o = effectiveOrigin(st); if (!o) return null;
  const u = unitToFt(st.settings);
  const unit = st.settings.units === "m" ? "m" : st.settings.units === "usft" ? "US ft" : "ft";
  const crs = resolveCloudCrs(st.datasets, st.settings.crs);
  let lat: number | null = null, lng: number | null = null;
  let x: number, z: number;
  if (o.geo) {
    const g = geoCloudToDesign(o.geo, p.X, p.Y); x = g.x; z = g.z; lat = g.lat; lng = g.lng;
  } else {
    const d = cloudToDesign(o, u, p.X, p.Y, p.Z); x = d.x; z = d.z;
    if (crs.parsed.horizontal) {
      try {
        const code = registerCloudCrs(crs.parsed.horizontal);
        let ll = cloudToLatLng(code, p.X, p.Y);
        if (isUsNad83(crs.text)) ll = nad83ToWgs84(ll.lat, ll.lng, 0, decimalYear());
        if (Number.isFinite(ll.lat) && Number.isFinite(ll.lng) && Math.abs(ll.lat) <= 90 && Math.abs(ll.lng) <= 180) { lat = ll.lat; lng = ll.lng; }
      } catch { /* geographic or unsupported CRS: leave lat/lng absent */ }
    }
  }
  // Snap placed pole base to the ground surface at (X, Y) when available so
  // clicking partway up a LiDAR pole or cable still seats the pole base on ground.
  const ground = resolveCloudGround(st.terrain, st.datasets, p.X, p.Y, st.settings, SNAP_DIRECT_RADIUS_M);
  const baseZ = ground && Number.isFinite(ground.z) ? ground.z : p.Z;
  return {
    X: p.X, Y: p.Y, Z: baseZ, dataset: p.dataset, unit,
    crsLabel: crs.text ? crs.text : "Local / undeclared coordinate system",
    lat, lng, layoutX_ft: x, layoutZ_ft: z,
    groundElevation_ft: baseZ * u,
    verticalDatum: st.settings.verticalDatum || "point cloud vertical datum (not declared)",
  };
}

/** Design point (ft) of a picked LiDAR point, for finding nearby design poles. */
export function lidarToDesign(p: { X: number; Y: number; Z: number }) {
  const st = getPointCloudState(); const o = effectiveOrigin(st); if (!o) return null;
  return cloudToDesign(o, unitToFt(st.settings), p.X, p.Y, p.Z);
}

export type LidarMatch =
  | { ok: true; placement: LidarPlacement; dist_m: number; inCoverage: true }
  | { ok: false; reason: string; inCoverage: boolean | null };

/**
 * Finds the nearest real LiDAR point (preferring ground) to a geographic
 * location. Only works when the cloud has an exact CRS reprojection (GeoFrame);
 * otherwise geographic and native coordinates are never mixed.
 */
export function matchLatLngToLidar(lat: number, lng: number, tol_m: number): LidarMatch {
  const st = getPointCloudState();
  const o = effectiveOrigin(st);
  if (!st.datasets.length || !o) return { ok: false, reason: "No point cloud is loaded.", inCoverage: null };
  const g = o.geo;
  if (!g) return { ok: false, reason: "The point cloud's coordinate system is missing or not exactly convertible, so a map location can't be matched to LiDAR points.", inCoverage: null };
  let X: number, Y: number;
  try {
    const e = enuFromLatLng(lat, lng, g.ref);
    ({ X, Y } = geoDesignToCloud(g, g.anchorLayout.x + e.east_ft, g.anchorLayout.z - e.north_ft));
  } catch { return { ok: false, reason: "Coordinate conversion to the point cloud system failed.", inCoverage: null }; }
  const upm = 1 / unitToM(st.settings);
  const tol = tol_m * upm;
  const covered = st.datasets.some((d) => d.visible && X >= d.bounds.minX && X <= d.bounds.maxX && Y >= d.bounds.minY && Y <= d.bounds.maxY);
  if (!covered) return { ok: false, reason: "The marked location is outside the loaded point cloud coverage.", inCoverage: false };
  let best: { d2: number; ground: boolean; X: number; Y: number; Z: number; ds: string } | null = null;
  for (const d of st.datasets) {
    if (!d.visible) continue;
    const [ox, oy, oz] = d.origin; const p = d.pos;
    for (let i = 0; i < d.count; i++) {
      const dx = ox + p[i * 3] - X, dy = oy + p[i * 3 + 1] - Y;
      const d2 = dx * dx + dy * dy; if (d2 > tol * tol) continue;
      const ground = d.cat[i] === CAT.ground;
      if (!best || (ground && !best.ground) || (ground === best.ground && d2 < best.d2))
        best = { d2, ground, X: ox + p[i * 3], Y: oy + p[i * 3 + 1], Z: oz + p[i * 3 + 2], ds: d.name };
    }
  }
  if (!best) return { ok: false, reason: `No LiDAR point within ${tol_m} m of the marked location.`, inCoverage: true };
  const placement = lidarPlacement({ X: best.X, Y: best.Y, Z: best.Z, dataset: best.ds });
  if (!placement) return { ok: false, reason: "The point cloud is not positioned in the design.", inCoverage: true };
  return { ok: true, placement, dist_m: Math.sqrt(best.d2) / upm, inCoverage: true };
}
