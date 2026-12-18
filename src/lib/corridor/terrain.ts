/** WGS84 surface queries respect the Design workspace's exact cloud frame and datum. */
import { enuFromLatLng } from '@/lib/coordinates';
import { buildGeoFrame } from '@/lib/pointcloud/alignment';
import type { GeoFrame } from '@/lib/pointcloud/geo';
import { geoDesignToCloud } from '@/lib/pointcloud/geo';
import { getPointCloudState, unitToFt } from '@/lib/pointcloud/store';
import { groundAt } from '@/lib/pointcloud/terrain';
import type { CorridorProjection } from './coords';

let cachedFrame: { version: number; frame: GeoFrame } | null = null;
export function corridorGround(lat: number, lng: number): { elevation_ft: number; source: string; datum: string } | null {
  const pc = getPointCloudState();
  if (!pc.terrain || pc.settings.manualAlign) return null;
  try {
    let geo = pc.settings.geo;
    if (!geo) {
      if (cachedFrame?.version === pc.version) geo = cachedFrame.frame;
      else {
        // Geographic query frame only; no cloud settings or persisted pole is created/changed.
        const resolved = buildGeoFrame([{ id: "surface-query", label: "", type: "wood", height_ft: 1, poleClass: "", groundEmbed_ft: 0, attachments: [], layoutX_ft: 0, layoutZ_ft: 0, gpsLat: lat, gpsLng: lng }], pc.datasets, pc.settings.crs);
        geo = resolved.frame; cachedFrame = { version: pc.version, frame: geo };
      }
    }
    const enu = enuFromLatLng(lat, lng, geo.ref);
    const cloud = geoDesignToCloud(geo, geo.anchorLayout.x + enu.east_ft, geo.anchorLayout.z - enu.north_ft);
    if (!Number.isFinite(cloud.X) || !Number.isFinite(cloud.Y)) return null;
    const ground = groundAt(pc.terrain, cloud.X, cloud.Y);
    if (!ground || !Number.isFinite(ground.z)) return null;
    const dem = pc.datasets.some(d => /DEM|Terrain Tiles/i.test(d.meta?.source ?? ''));
    return { elevation_ft: ground.z * unitToFt(pc.settings), source: dem ? 'Web DEM — preliminary' : pc.terrain.tin ? 'LiDAR TIN' : 'LiDAR terrain', datum: pc.settings.verticalDatum || 'Unknown' };
  } catch { return null; }
}
export function corridorTerrainY(x_ft: number, z_ft: number, proj: CorridorProjection, baseElevFt: number | null): number | null {
  if (baseElevFt == null) return null;
  const ll = proj.sceneFtToLatLng(x_ft, z_ft); const g = corridorGround(ll.lat, ll.lng);
  return g ? g.elevation_ft - baseElevFt : null;
}
export function measureCorridorPoints(a: { x: number; y: number | null; z: number }, b: { x: number; y: number | null; z: number }) {
  const horizontal_ft = Math.hypot(b.x - a.x, b.z - a.z);
  return { horizontal_ft, slope_ft: a.y == null || b.y == null ? null : Math.hypot(horizontal_ft, b.y - a.y) };
}
