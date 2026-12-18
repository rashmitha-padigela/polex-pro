// Server function that fetches terrain elevation for GPS coordinates using
// the Google Maps Elevation API. Uses the managed connector browser key
// (Elevation API accepts the same key). Returns elevation in feet.

import { createServerFn } from "@tanstack/react-start";

export interface ElevationPoint {
  lat: number;
  lng: number;
  elevation_ft: number;
  resolution_m: number;
  source: "google";
}

export const fetchElevation = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => {
    const v = input as { points?: Array<{ lat: number; lng: number }> };
    if (!v || !Array.isArray(v.points) || v.points.length === 0) {
      throw new Error("points[] required");
    }
    for (const p of v.points) {
      if (typeof p.lat !== "number" || typeof p.lng !== "number") {
        throw new Error("Each point needs numeric lat/lng");
      }
    }
    return { points: v.points.slice(0, 100) };
  })
  .handler(async ({ data }): Promise<{ results: ElevationPoint[]; error?: string }> => {
    const connKey = process.env.GOOGLE_MAPS_API_KEY;
    const lovableKey = process.env.LOVABLE_API_KEY;

    if (!connKey || !lovableKey) return { results: [], error: "Google Maps connection not configured" };

    const locations = data.points.map((p) => `${p.lat},${p.lng}`).join("|");
    // Route through the Lovable connector gateway (browser key is referrer-restricted).
    const url = `https://connector-gateway.lovable.dev/google_maps/maps/api/elevation/json?locations=${encodeURIComponent(locations)}`;

    try {
      const resp = await fetch(url, {
        headers: {
          Authorization: `Bearer ${lovableKey}`,
          "X-Connection-Api-Key": connKey,
        },
      });
      if (!resp.ok) {
        const body = await resp.text();
        console.error(`Elevation gateway failed [${resp.status}]: ${body}`);
        return { results: [], error: `HTTP ${resp.status}` };
      }

      const json = (await resp.json()) as {
        status: string;
        error_message?: string;
        results?: Array<{
          elevation: number;
          resolution: number;
          location: { lat: number; lng: number };
        }>;
      };
      if (json.status !== "OK" || !json.results) {
        return { results: [], error: json.error_message || json.status };
      }
      const results: ElevationPoint[] = json.results.map((r) => ({
        lat: r.location.lat,
        lng: r.location.lng,
        elevation_ft: r.elevation * 3.28084,
        resolution_m: r.resolution,
        source: "google",
      }));
      return { results };
    } catch (e) {
      return { results: [], error: (e as Error).message };
    }
  });
