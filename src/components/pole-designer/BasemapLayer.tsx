// XYZ raster basemap renderer for the 2D plan editor.
// Renders map tiles georeferenced to an anchor lat/lng, projected into the
// editor's local ft coordinate frame so poles/spans stay pixel-aligned with
// the map regardless of provider or tile zoom.
//
// The basemap sits *behind* the SVG engineering layer — the editor renders
// this component first, then draws poles, conductors, crossarms, etc. on top.
// Switching provider only changes imagery; project coordinates never move.

import { useMemo } from "react";

export type BasemapProvider =
  | "google-road"
  | "google-satellite"
  | "google-hybrid"
  | "google-terrain"
  | "osm"
  | "esri-imagery"
  | "esri-streets"
  | "esri-topo"
  | "blank";

export const BASEMAP_LABELS: Record<BasemapProvider, string> = {
  "google-road": "Google Maps",
  "google-satellite": "Google Satellite",
  "google-hybrid": "Google Hybrid",
  "google-terrain": "Google Terrain",
  osm: "OpenStreetMap",
  "esri-imagery": "ESRI World Imagery",
  "esri-streets": "ESRI Streets",
  "esri-topo": "ESRI Topographic",
  blank: "Blank",
};

export interface LayerVisibility {
  labels: boolean;
  roads: boolean;
  buildings: boolean;
  parcels: boolean;
  boundaries: boolean;
  railways: boolean;
  water: boolean;
  trees: boolean;
  utilities: boolean;
  contours: boolean;
}

export const DEFAULT_LAYER_VISIBILITY: LayerVisibility = {
  labels: true, roads: true, buildings: true, parcels: true,
  boundaries: true, railways: true, water: true, trees: true,
  utilities: true, contours: true,
};

interface Props {
  provider: BasemapProvider;
  opacity: number;          // 0..1
  darkMode: boolean;
  layers: LayerVisibility;
  anchorLat: number;
  anchorLng: number;
  // Screen viewport in CSS pixels
  width: number;
  height: number;
  // world→screen mapping (from PlanEditor2D)
  pxPerFt: number;
  panX: number;             // screen px offset for world x=0
  panY: number;             // screen px offset for world z=0
}

const FT_PER_METER = 1 / 0.3048;

function tileUrl(p: BasemapProvider, dark: boolean, x: number, y: number, z: number): string | null {
  const sub = "abc"[Math.abs(x + y) % 3];
  switch (p) {
    case "google-road":       return `https://mt${x % 4}.google.com/vt/lyrs=${dark ? "m,traffic" : "m"}&x=${x}&y=${y}&z=${z}`;
    case "google-satellite":  return `https://mt${x % 4}.google.com/vt/lyrs=s&x=${x}&y=${y}&z=${z}`;
    case "google-hybrid":     return `https://mt${x % 4}.google.com/vt/lyrs=y&x=${x}&y=${y}&z=${z}`;
    case "google-terrain":    return `https://mt${x % 4}.google.com/vt/lyrs=p&x=${x}&y=${y}&z=${z}`;
    case "osm":               return dark
      ? `https://${sub}.basemaps.cartocdn.com/dark_all/${z}/${x}/${y}.png`
      : `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
    case "esri-imagery":      return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
    case "esri-streets":      return `https://server.arcgisonline.com/ArcGIS/rest/services/${dark ? "Canvas/World_Dark_Gray_Base" : "World_Street_Map"}/MapServer/tile/${z}/${y}/${x}`;
    case "esri-topo":         return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`;
    case "blank":             return null;
  }
}

// Optional overlay providers (transparent PNG tiles rendered on top of base)
function overlayUrls(p: BasemapProvider, layers: LayerVisibility, x: number, y: number, z: number): string[] {
  const urls: string[] = [];
  // Labels only make sense for imagery-heavy bases
  if (layers.labels && (p === "google-satellite" || p === "esri-imagery")) {
    urls.push(`https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`);
  }
  if (layers.boundaries && p !== "blank") {
    // Skip if base already includes boundaries strongly (google-road, esri-streets)
    if (p === "google-satellite" || p === "esri-imagery" || p === "google-terrain") {
      urls.push(`https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`);
    }
  }
  if (layers.contours && (p === "esri-topo" || p === "google-terrain")) {
    // Contours are already baked into topo/terrain bases; no-op.
  }
  return urls;
}

function latLngToWorldPx(lat: number, lng: number, z: number) {
  const scale = 256 * Math.pow(2, z);
  const x = ((lng + 180) / 360) * scale;
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function tileNwToLatLng(xt: number, yt: number, z: number) {
  const n = Math.pow(2, z);
  const lng = (xt / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * yt) / n)));
  return { lat: (latRad * 180) / Math.PI, lng };
}

export function BasemapLayer({
  provider, opacity, darkMode, layers,
  anchorLat, anchorLng, width, height,
  pxPerFt, panX, panY,
}: Props) {
  const tiles = useMemo(() => {
    if (provider === "blank" || opacity <= 0 || width <= 0 || height <= 0) return null;

    // Choose tile zoom so 1 tile ≈ matches current screen resolution.
    // meters/px at zoom z at anchor lat = 156543.03392 * cos(lat) / 2^z
    // desired m/px = 1 / (pxPerFt * FT_PER_METER)
    const cosLat = Math.cos((anchorLat * Math.PI) / 180);
    const desiredMPerPx = 1 / (pxPerFt * FT_PER_METER);
    const zFloat = Math.log2((156543.03392 * cosLat) / desiredMPerPx);
    const z = Math.max(1, Math.min(21, Math.round(zFloat)));

    // Anchor: (world 0,0 ft) corresponds to (anchorLat, anchorLng).
    // For any screen pixel we can convert to world ft, then to lat/lng.
    // Instead, iterate over tiles whose screen bounds intersect viewport.
    const anchorWorldPx = latLngToWorldPx(anchorLat, anchorLng, z);
    const R = 6378137;

    // Find visible bounds in world-ft
    const wxMin = (0 - panX) / pxPerFt;
    const wxMax = (width - panX) / pxPerFt;
    const wzMin = (0 - panY) / pxPerFt;
    const wzMax = (height - panY) / pxPerFt;

    // Convert ft offsets to lat/lng
    const ftToLatLng = (fx: number, fz: number) => {
      const dEastM = fx / FT_PER_METER;
      const dNorthM = -fz / FT_PER_METER;
      const dLat = (dNorthM / R) * (180 / Math.PI);
      const dLng = (dEastM / (R * cosLat)) * (180 / Math.PI);
      return { lat: anchorLat + dLat, lng: anchorLng + dLng };
    };
    const nw = ftToLatLng(wxMin, wzMin);
    const se = ftToLatLng(wxMax, wzMax);

    const nwPx = latLngToWorldPx(nw.lat, nw.lng, z);
    const sePx = latLngToWorldPx(se.lat, se.lng, z);
    const xt0 = Math.floor(nwPx.x / 256);
    const yt0 = Math.floor(nwPx.y / 256);
    const xt1 = Math.floor(sePx.x / 256);
    const yt1 = Math.floor(sePx.y / 256);

    const list: Array<{ key: string; url: string; overlays: string[]; left: number; top: number; w: number; h: number }> = [];
    const maxTile = Math.pow(2, z);

    for (let yt = yt0; yt <= yt1; yt++) {
      for (let xt = xt0; xt <= xt1; xt++) {
        const wx = ((xt % maxTile) + maxTile) % maxTile;
        const wy = yt;
        if (wy < 0 || wy >= maxTile) continue;
        const url = tileUrl(provider, darkMode, wx, wy, z);
        if (!url) continue;
        // Tile NW corner in ft
        const nwLL = tileNwToLatLng(xt, yt, z);
        const seLL = tileNwToLatLng(xt + 1, yt + 1, z);
        const dEastM_nw = ((nwLL.lng - anchorLng) * Math.PI) / 180 * R * cosLat;
        const dNorthM_nw = ((nwLL.lat - anchorLat) * Math.PI) / 180 * R;
        const dEastM_se = ((seLL.lng - anchorLng) * Math.PI) / 180 * R * cosLat;
        const dNorthM_se = ((seLL.lat - anchorLat) * Math.PI) / 180 * R;
        const fxNw = dEastM_nw * FT_PER_METER;
        const fzNw = -dNorthM_nw * FT_PER_METER;
        const fxSe = dEastM_se * FT_PER_METER;
        const fzSe = -dNorthM_se * FT_PER_METER;
        const left = panX + fxNw * pxPerFt;
        const top = panY + fzNw * pxPerFt;
        const w = (fxSe - fxNw) * pxPerFt;
        const h = (fzSe - fzNw) * pxPerFt;
        list.push({
          key: `${z}/${wx}/${wy}`,
          url,
          overlays: overlayUrls(provider, layers, wx, wy, z),
          left, top, w: w + 1, h: h + 1,   // +1 avoids seams from sub-pixel gaps
        });
      }
    }
    void anchorWorldPx;
    return list;
  }, [provider, opacity, darkMode, layers, anchorLat, anchorLng, width, height, pxPerFt, panX, panY]);

  if (!tiles) return null;

  return (
    <div
      aria-hidden
      className="absolute inset-0 pointer-events-none overflow-hidden"
      style={{ opacity }}
    >
      {tiles.map((t) => (
        <div key={t.key} style={{ position: "absolute", left: t.left, top: t.top, width: t.w, height: t.h }}>
          <img
            src={t.url}
            alt=""
            crossOrigin="anonymous"
            referrerPolicy="no-referrer"
            style={{ width: "100%", height: "100%", display: "block", userSelect: "none" }}
            draggable={false}
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }}
          />
          {t.overlays.map((o, i) => (
            <img
              key={i}
              src={o}
              alt=""
              crossOrigin="anonymous"
              referrerPolicy="no-referrer"
              style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
              draggable={false}
              onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
