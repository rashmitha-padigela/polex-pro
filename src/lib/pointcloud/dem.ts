export function decodeTerrarium(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

export function terrainTiles(poles: Array<{ gpsLat?: number; gpsLng?: number }>, buffer_m: number, zoom = 12) {
  const points = poles.flatMap(p => p.gpsLat != null && p.gpsLng != null && Math.abs(p.gpsLat) <= 85 && Math.abs(p.gpsLng) <= 180 ? [{ lat: p.gpsLat, lng: p.gpsLng }] : []);
  if (!points.length) throw new Error("Place a pole with valid Latitude and Longitude first.");
  if (!(buffer_m >= 5 && buffer_m <= 5000)) throw new Error("Corridor buffer must be between 5 and 5,000 metres.");
  const n = 2 ** zoom;
  const x = (lng: number) => Math.floor((lng + 180) / 360 * n);
  const y = (lat: number) => Math.floor((1 - Math.asinh(Math.tan(Math.max(-85, Math.min(85, lat)) * Math.PI / 180)) / Math.PI) / 2 * n);
  const mid = points.reduce((s, p) => s + p.lat, 0) / points.length;
  const dLat = buffer_m / 110574, dLng = buffer_m / (111320 * Math.cos(mid * Math.PI / 180));
  const bounds = { south: Math.min(...points.map(p => p.lat)) - dLat, north: Math.max(...points.map(p => p.lat)) + dLat,
    west: Math.min(...points.map(p => p.lng)) - dLng, east: Math.max(...points.map(p => p.lng)) + dLng };
  const tiles: { z: number; x: number; y: number }[] = [];
  const minX = Math.max(0, x(bounds.west)), maxX = Math.min(n - 1, x(bounds.east));
  const minY = Math.max(0, y(bounds.north)), maxY = Math.min(n - 1, y(bounds.south));
  if ((maxX - minX + 1) * (maxY - minY + 1) > 16) throw new Error("Terrain area exceeds 16 tiles. Reduce the corridor or download a smaller section.");
  for (let j = minY; j <= maxY; j++) for (let i = minX; i <= maxX; i++) tiles.push({ z: zoom, x: i, y: j });
  return { tiles, bounds, points, zoom };
}

/** Chooses the finest Terrarium zoom (14 → 12) whose corridor fits within the 16-tile cap. */
export function bestTerrainTiles(poles: Array<{ gpsLat?: number; gpsLng?: number }>, buffer_m: number) {
  for (const zoom of [14, 13, 12] as const) {
    try { return terrainTiles(poles, buffer_m, zoom); } catch (err) {
      if (zoom === 12 || !(err instanceof Error && err.message.includes("16 tiles"))) throw err;
    }
  }
  return terrainTiles(poles, buffer_m, 12);
}

export function tilePixelLatLng(z: number, x: number, y: number, px: number, py: number) {
  const n = 2 ** z;
  return { lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + (py + 0.5) / 256) / n))) * 180 / Math.PI,
    lng: (x + (px + 0.5) / 256) / n * 360 - 180 };
}