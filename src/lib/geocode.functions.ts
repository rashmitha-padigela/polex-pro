// Address → coordinates via Google Geocoding (connector gateway). Signed-in users only.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const geocodeAddress = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ address: z.string().trim().min(2).max(300) }).parse(d))
  .handler(async ({ data }): Promise<{ lat?: number; lng?: number; label?: string; error?: string }> => {
    const connKey = process.env["GOOGLE_MAPS_API_KEY"];
    const lovableKey = process.env["LOVABLE_API_KEY"];
    if (!connKey || !lovableKey) return { error: "Google Maps connection not configured" };
    const resp = await fetch(
      `https://connector-gateway.lovable.dev/google_maps/maps/api/geocode/json?address=${encodeURIComponent(data.address)}`,
      { headers: { Authorization: `Bearer ${lovableKey}`, "X-Connection-Api-Key": connKey } },
    );
    if (!resp.ok) {
      const body = await resp.text();
      console.error(`Geocode failed [${resp.status}]: ${body}`);
      return { error: `Geocoding failed (HTTP ${resp.status})` };
    }
    const j = (await resp.json()) as { status: string; error_message?: string; results?: Array<{ formatted_address: string; geometry: { location: { lat: number; lng: number } } }> };
    const r = j.results?.[0];
    if (j.status !== "OK" || !r) return { error: j.status === "ZERO_RESULTS" ? "No place found for that search." : (j.error_message ?? j.status) };
    return { lat: r.geometry.location.lat, lng: r.geometry.location.lng, label: r.formatted_address };
  });
