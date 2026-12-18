// Server-side static basemap fetcher.
//
// Returns the map image as a data URL (no CORS / tainted-canvas problems in the
// SVG sheet or the PDF export) together with the geographic bbox the image
// actually covers, so the caller can place it in exact register with project
// geometry. Provider selection is explicit: Google is never silently swapped
// for another provider — configuration/authorisation failures are reported.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const Input = z.object({
  lat: z.number().optional(),
  lng: z.number().optional(),
  zoom: z.number().min(1).max(21).optional(),
  /** Optional explicit geographic window (WGS84 degrees). Wins over lat/lng/zoom. */
  bbox: z.object({ west: z.number(), south: z.number(), east: z.number(), north: z.number() }).optional(),
  width: z.number().min(64).max(640),
  height: z.number().min(64).max(640),
  mapType: z.enum(["roadmap", "satellite", "hybrid", "terrain"]).default("hybrid"),
  scale: z.number().min(1).max(2).default(2),
  provider: z.enum(["google", "esri"]).default("google"),
});

export interface StaticMapBBox { west: number; south: number; east: number; north: number }

export type StaticMapResult = {
  dataUrl: string | null;
  attribution: string;
  provider: "google" | "esri" | null;
  /** Geographic window actually covered by the returned image. */
  covered: StaticMapBBox | null;
  error?: string;
};

const R = 6378137;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;
const mercY = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + toRad(lat) / 2));
const invMercY = (y: number) => toDeg(2 * Math.atan(Math.exp(y / R)) - Math.PI / 2);
const mercX = (lng: number) => (toRad(lng) * R);
const invMercX = (x: number) => toDeg(x / R);

function toDataUrl(buf: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) bin += String.fromCharCode(...buf.subarray(i, i + chunk));
  return `data:image/png;base64,${btoa(bin)}`;
}

/** Resolve the request to a center + integer zoom + the bbox that implies. */
function resolveWindow(data: z.infer<typeof Input>) {
  if (data.bbox) {
    const { west, south, east, north } = data.bbox;
    const cx = (mercX(west) + mercX(east)) / 2;
    const cy = (mercY(south) + mercY(north)) / 2;
    const spanX = Math.abs(mercX(east) - mercX(west));
    const spanY = Math.abs(mercY(north) - mercY(south));
    const lat = invMercY(cy), lng = invMercX(cx);
    // Largest integer zoom whose image still contains the requested window.
    const need = Math.max(spanX / Math.max(1, data.width), spanY / Math.max(1, data.height));
    const zoom = Math.max(1, Math.min(21, Math.floor(Math.log2(156543.03392 / Math.max(1e-6, need)))));
    return { lat, lng, zoom, requested: data.bbox };
  }
  const lat = data.lat ?? 0, lng = data.lng ?? 0, zoom = data.zoom ?? 16;
  return { lat, lng, zoom, requested: null as StaticMapBBox | null };
}

/** bbox covered by a center/zoom/size Web-Mercator static image. */
function coveredBBox(lat: number, lng: number, zoom: number, width: number, height: number): StaticMapBBox {
  const mPerPx = 156543.03392 / Math.pow(2, zoom);
  const cx = mercX(lng), cy = mercY(lat);
  const halfW = (width / 2) * mPerPx, halfH = (height / 2) * mPerPx;
  return {
    west: invMercX(cx - halfW),
    east: invMercX(cx + halfW),
    south: invMercY(cy - halfH),
    north: invMercY(cy + halfH),
  };
}

async function fetchEsri(win: ReturnType<typeof resolveWindow>, data: z.infer<typeof Input>): Promise<StaticMapResult> {
  const service =
    data.mapType === "satellite" || data.mapType === "hybrid" ? "World_Imagery"
      : data.mapType === "terrain" ? "World_Topo_Map" : "World_Street_Map";

  // ESRI export honours an exact bbox, so the image registers perfectly.
  const box = win.requested ?? coveredBBox(win.lat, win.lng, win.zoom, data.width, data.height);
  const westM = mercX(box.west), southM = mercY(box.south);
  const eastM = mercX(box.east), northM = mercY(box.north);
  const bbox = `${westM},${southM},${eastM},${northM}`;
  // ArcGIS cached world basemaps stop at roughly level 19. Asking the export
  // endpoint to resample a tiny engineering extent at a finer resolution
  // returns an HTML 500 page (`Error: bytes`) instead of an image. Keep the
  // exact geographic bbox, but cap the output pixels to the source imagery's
  // reliable ground resolution. SVG placement still scales the image into the
  // plan frame, so registration and the project's engineering scale are intact.
  const minMetersPerPixel = 0.36;
  const requestedWidth = Math.round(data.width * data.scale);
  const requestedHeight = Math.round(data.height * data.scale);
  const exportWidth = Math.max(64, Math.min(requestedWidth, Math.floor(Math.abs(eastM - westM) / minMetersPerPixel)));
  const exportHeight = Math.max(64, Math.min(requestedHeight, Math.floor(Math.abs(northM - southM) / minMetersPerPixel)));
  const url =
    `https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/export` +
    `?bbox=${bbox}&bboxSR=3857&imageSR=3857&size=${exportWidth},${exportHeight}` +
    `&format=png32&transparent=false&f=image`;

  const MAX_RETRIES = 3, BASE_DELAY_MS = 500;
  let lastError = "";
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const res = await fetch(url);
      const type = res.headers.get("content-type") ?? "";
      if (res.ok && type.startsWith("image/")) {
        return {
          dataUrl: toDataUrl(new Uint8Array(await res.arrayBuffer())),
          attribution: "Imagery \u00a9Esri",
          provider: "esri",
          covered: box,
        };
      }
      lastError = `ESRI basemap failed [${res.status}] ${type} :: ${(await res.text()).slice(0, 200)}`;
      if (res.status < 500 && res.status !== 429) break;
    } catch (err) {
      lastError = `ESRI basemap network error: ${err instanceof Error ? err.message : String(err)}`;
    }
    if (attempt < MAX_RETRIES) {
      await new Promise((resolve) => setTimeout(resolve, BASE_DELAY_MS * Math.pow(2, attempt) + Math.random() * 250));
    }
  }
  console.error(lastError, url);
  return { dataUrl: null, attribution: "", provider: null, covered: null, error: lastError };
}

export const fetchStaticMap = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Input.parse(d))
  .handler(async ({ data }): Promise<StaticMapResult> => {
    const win = resolveWindow(data);

    if (data.provider === "esri") return fetchEsri(win, data);

    const connKey = process.env["GOOGLE_MAPS_API_KEY"];
    const lovableKey = process.env["LOVABLE_API_KEY"];
    if (!connKey || !lovableKey) {
      return {
        dataUrl: null, attribution: "", provider: null, covered: null,
        error: "Google Maps is not configured for this project. Connect Google Maps Platform (Static Maps API enabled) to load the background map.",
      };
    }

    // The browser key is referrer-restricted, so server calls go through the
    // Lovable connector gateway.
    const url =
      `https://connector-gateway.lovable.dev/google_maps/maps/api/staticmap?center=${win.lat},${win.lng}` +
      `&zoom=${win.zoom}&size=${data.width}x${data.height}&scale=${data.scale}` +
      `&maptype=${data.mapType}&format=png`;

    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${lovableKey}`, "X-Connection-Api-Key": connKey },
      });
      if (res.ok && (res.headers.get("content-type") ?? "").startsWith("image/")) {
        return {
          dataUrl: toDataUrl(new Uint8Array(await res.arrayBuffer())),
          attribution: "Map data \u00a9Google",
          provider: "google",
          covered: coveredBBox(win.lat, win.lng, win.zoom, data.width, data.height),
        };
      }
      const body = (await res.text()).slice(0, 300);
      const hint = res.status === 403
        ? "The Google Maps key is not authorised for the Static Maps API (enable Maps Static API and check key restrictions)."
        : "Google Static Maps request failed.";
      console.error(`Google static map failed [${res.status}]: ${body}`);
      return { dataUrl: null, attribution: "", provider: null, covered: null, error: `${hint} [${res.status}]` };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("Google static map fetch threw", message);
      return { dataUrl: null, attribution: "", provider: null, covered: null, error: `Google Static Maps request error: ${message}` };
    }
  });
