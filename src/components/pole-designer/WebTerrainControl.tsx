import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import proj4 from "proj4";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PoleState, Span } from "./types";
import { fetchTerrainTile } from "@/lib/terrain.functions";
import { bestTerrainTiles, decodeTerrarium, tilePixelLatLng } from "@/lib/pointcloud/dem";
import { addGroundPoints, usePointCloud, updateSettings } from "@/lib/pointcloud/store";
import { registerCloudCrs } from "@/lib/pointcloud/geo";

export function WebTerrainControl({ poles, spans }: { poles: PoleState[]; spans: Span[] }) {
  const state = usePointCloud(); const fetchTile = useServerFn(fetchTerrainTile);
  const [buffer, setBuffer] = useState(100), [progress, setProgress] = useState<number | null>(null), [error, setError] = useState<string | null>(null);
  const download = async () => {
    setError(null); setProgress(0);
    try {
      if (state.datasets.length) throw new Error("Remove loaded clouds from the viewer before downloading Web DEM; original files remain unchanged.");
      const request = bestTerrainTiles(poles, buffer);
      const anchor = request.points[0];
      if (!anchor) return;
      const zone = Math.min(60, Math.max(1, Math.floor((anchor.lng + 180) / 6) + 1));
      const code = registerCloudCrs(`EPSG:${anchor.lat >= 0 ? 32600 + zone : 32700 + zone}`);
      const convert = (lat: number, lng: number) => proj4("EPSG:4326", code, [lng, lat]);
      const route = poles.flatMap(p => p.gpsLat != null && p.gpsLng != null ? [convert(p.gpsLat, p.gpsLng)] : []);
      const byId = new Map(poles.flatMap(p => p.gpsLat != null && p.gpsLng != null ? [[p.id, convert(p.gpsLat, p.gpsLng)] as const] : []));
      const points: [number, number, number][] = [];
      for (const [i, tile] of request.tiles.entries()) {
        const result = await fetchTile({ data: tile });
        const bytes = Uint8Array.from(atob(result.png), c => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const canvas = document.createElement("canvas"); canvas.width = 256; canvas.height = 256;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("Terrain image decoder is unavailable.");
        ctx.drawImage(bitmap, 0, 0); bitmap.close();
        const rgba = ctx.getImageData(0, 0, 256, 256).data;
        for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
          const ll = tilePixelLatLng(tile.z, tile.x, tile.y, x, y);
          if (ll.lat < request.bounds.south || ll.lat > request.bounds.north || ll.lng < request.bounds.west || ll.lng > request.bounds.east) continue;
          const p = convert(ll.lat, ll.lng);
          let distance = Infinity;
          for (const pole of route) distance = Math.min(distance, Math.hypot(p[0] - pole[0], p[1] - pole[1]));
          // Saved span connectivity, not coordinate sorting, defines each corridor segment.
          for (const span of spans) {
            const a = byId.get(span.fromPoleId), b = byId.get(span.toPoleId);
            if (!a || !b) continue;
            const dx = b[0] - a[0], dy = b[1] - a[1], length2 = dx * dx + dy * dy;
            const t = length2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2)) : 0;
            distance = Math.min(distance, Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t));
          }
          const k = (y * 256 + x) * 4;
          const z = decodeTerrarium(rgba[k], rgba[k + 1], rgba[k + 2]);
          if (rgba[k + 3] === 0 || z === -32768 || z === -9999) continue;
          if (distance <= buffer) points.push([p[0], p[1], z]);
        }
        setProgress((i + 1) / request.tiles.length);
      }
      if (points.length < 3) throw new Error("Not enough DEM pixels in this corridor. Increase the buffer or use LiDAR / survey points.");
      const tinMaxEdge = request.zoom >= 14 ? 30 : request.zoom === 13 ? 55 : 100;
      updateSettings({ units: "m", crs: code, verticalDatum: "Provider DEM — vertical datum not verified", tinMaxEdge, geo: null, origin: null, manualAlign: false });
      await addGroundPoints(points, code, { source: "AWS Terrain Tiles DEM", title: "Web DEM — Preliminary", license: "Source-dependent; see provider attribution", url: "https://registry.opendata.aws/terrain-tiles/", fetchedOn: new Date().toISOString() });
    } catch (err) { setError(err instanceof Error ? err.message : "Terrain download failed."); }
    finally { setProgress(null); }
  };
  return <div className="space-y-2">
    <div className="flex items-center gap-2"><label className="flex min-w-0 flex-1 items-center gap-1">Corridor buffer (m)<input aria-label="Terrain corridor buffer" type="number" min={5} max={5000} value={buffer} onChange={e => setBuffer(Number(e.target.value))} className="h-7 w-20 rounded border border-border bg-background px-2" /></label><Button size="sm" variant="outline" disabled={progress != null || !!state.busy} onClick={() => void download()}><Download className="size-3" />Get Web Terrain</Button></div>
    {progress != null && <p role="status" className="text-muted-foreground">Downloading DEM tiles… {Math.round(progress * 100)}%</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </div>;
}