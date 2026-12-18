// GEOID18 geoid heights from the NOAA National Geodetic Survey public API.
// N relates NAD83 ellipsoid heights (h) to NAVD88 orthometric heights (H = h − N).
// Coverage: CONUS, Puerto Rico and US Virgin Islands only.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export interface GeoidResult { lat: number; lng: number; N_m: number | null; error_m: number | null; message?: string }

export const getGeoidHeights = createServerFn({ method: "POST" })
  .inputValidator((v: unknown) => z.object({
    points: z.array(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })).min(1).max(50),
  }).parse(v))
  .handler(async ({ data }): Promise<{ model: "GEOID18"; results: GeoidResult[] }> => {
    const results = await Promise.all(data.points.map(async ({ lat, lng }): Promise<GeoidResult> => {
      try {
        const r = await fetch(`https://geodesy.noaa.gov/api/geoid/ght?lat=${lat}&lon=${lng}&model=14`, { headers: { Accept: "application/json" } });
        if (!r.ok) return { lat, lng, N_m: null, error_m: null, message: `NGS returned HTTP ${r.status}` };
        const j = (await r.json()) as { geoidHeight?: number; error?: number; geoidModel?: string };
        if (typeof j.geoidHeight !== "number" || !Number.isFinite(j.geoidHeight) || Math.abs(j.geoidHeight) > 200)
          return { lat, lng, N_m: null, error_m: null, message: "Outside GEOID18 coverage" };
        return { lat, lng, N_m: j.geoidHeight, error_m: typeof j.error === "number" ? j.error : null };
      } catch (e) {
        return { lat, lng, N_m: null, error_m: null, message: `NGS could not be reached: ${(e as Error).message}` };
      }
    }));
    return { model: "GEOID18", results };
  });
