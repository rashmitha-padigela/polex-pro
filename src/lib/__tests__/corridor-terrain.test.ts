import { afterEach, describe, expect, it } from 'vitest';
import { addGroundPoints, getPointCloudState, updateSettings, __resetPointCloud } from '@/lib/pointcloud/store';
import { corridorGround, corridorTerrainY } from '@/lib/corridor/terrain';
import { createCorridorProjection, suggestUtmCrs } from '@/lib/corridor/coords';
import { latLngFromEnu } from '@/lib/pointcloud/geo';
const ll = { lat: 39.7684, lng: -86.1581 };
const projection = createCorridorProjection(suggestUtmCrs(ll.lat, ll.lng), ll);
afterEach(() => __resetPointCloud());
async function load() {
  __resetPointCloud(); updateSettings({ units: 'm', crs: projection.crs.id, verticalDatum: 'NAVD88', cellSize: 10, tinMaxEdge: 100, contourInterval: 2 });
  const origin = projection.latLngToProjected(ll.lat, ll.lng); const points: [number, number, number][] = [];
  for (let x = -40; x <= 40; x += 10) for (let y = -40; y <= 40; y += 10) points.push([origin.easting + x, origin.northing + y, 200 + x * 0.01]);
  await addGroundPoints(points, projection.crs.id, { source: 'Survey test fixture', title: 'Test terrain', license: 'test', url: '' });
}
describe('Corridor WGS84 ground and CRS synchronization', () => {
  it('uses exact TIN elevation at a known WGS84 location, never zero', async () => { await load(); expect(corridorGround(ll.lat, ll.lng)?.elevation_ft).toBeCloseTo(200 / 0.3048, 5); });
  it('matches pole base and draped imagery elevation through the same transform', async () => { await load(); const p = projection.latLngToSceneFt(ll.lat, ll.lng); expect(corridorTerrainY(p.x_ft, p.z_ft, projection, 200 / 0.3048)).toBeCloseTo(0, 6); });
  it('project CRS changes do not shift or relabel survey ground', async () => { await load(); const before = corridorGround(ll.lat, ll.lng); const mercator = createCorridorProjection({ ...projection.crs, id: 'EPSG:3857', proj4: '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs' }, ll); const pos = mercator.latLngToSceneFt(ll.lat, ll.lng); expect(corridorTerrainY(pos.x_ft, pos.z_ft, mercator, 0)).toBeCloseTo(before?.elevation_ft ?? NaN, 5); expect(getPointCloudState().settings.crs).toBe(projection.crs.id); });
  it('leaves terrain gaps unavailable rather than extrapolating', async () => { await load(); expect(corridorGround(ll.lat + 0.1, ll.lng)).toBeNull(); });
  it('preserves manual alignment instead of inventing geographic registration', async () => { await load(); updateSettings({ manualAlign: true }); expect(corridorGround(ll.lat, ll.lng)).toBeNull(); });
  it('missing terrain yields no invented elevation', () => { __resetPointCloud(); expect(corridorGround(ll.lat, ll.lng)).toBeNull(); });
  it('local projection point scale matches a real 100 m ECEF-ENU baseline', () => { const destination = latLngFromEnu(100 / 0.3048, 0, ll); const p = projection.latLngToSceneFt(destination.lat, destination.lng); expect(Math.hypot(p.x_ft, p.z_ft) * 0.3048).toBeCloseTo(100, 3); });
});
