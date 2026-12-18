import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

export interface SpatialRefRow {
  srid: number;
  auth_name: string;
  auth_srid: number;
  srtext: string;
  proj4text: string;
}

const searchSchema = z.object({
  auth: z.enum(["EPSG", "ESRI", "ALL"]).default("EPSG"),
  q: z.string().max(120).optional(),
  limit: z.number().int().min(1).max(300).default(150),
});

export const searchSpatialRefSys = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => searchSchema.parse(input))
  .handler(async ({ data, context }): Promise<SpatialRefRow[]> => {
    const q = (data.q ?? "").trim();
    let query = context.supabase
      .from("spatial_ref_sys")
      .select("srid, auth_name, auth_srid, srtext, proj4text")
      .not("srtext", "is", null)
      .order("srid", { ascending: true })
      .limit(data.limit);

    if (data.auth !== "ALL") {
      query = query.eq("auth_name", data.auth);
    }

    if (q) {
      const safe = q.replace(/[%_,()]/g, " ").trim();
      if (/^\d+$/.test(safe)) {
        const code = Number.parseInt(safe, 10);
        query = query.or(`srid.eq.${code},auth_srid.eq.${code},srtext.ilike.%${safe}%`);
      } else if (safe) {
        query = query.ilike("srtext", `%${safe}%`);
      }
    }

    const { data: rows, error } = await query;
    if (error) throw new Error(`CRS catalog query failed: ${error.message}`);
    return (rows ?? []).map((r) => ({
      srid: r.srid,
      auth_name: r.auth_name ?? "EPSG",
      auth_srid: r.auth_srid ?? r.srid,
      srtext: r.srtext ?? "",
      proj4text: r.proj4text ?? "",
    }));
  });

const detailSchema = z.object({
  id: z.string().min(1).max(64),
});

export const getSpatialRefSysDetail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => detailSchema.parse(input))
  .handler(async ({ data, context }): Promise<SpatialRefRow | null> => {
    const m = data.id.trim().match(/^(?:(EPSG|ESRI):)?(\d+)$/i);
    if (!m) return null;
    const auth = m[1]?.toUpperCase();
    const num = Number.parseInt(m[2] ?? "0", 10);
    if (!Number.isFinite(num) || num <= 0) return null;

    let query = context.supabase
      .from("spatial_ref_sys")
      .select("srid, auth_name, auth_srid, srtext, proj4text")
      .limit(1);

    if (auth) {
      query = query.eq("auth_name", auth).eq("auth_srid", num);
    } else {
      query = query.eq("srid", num);
    }

    const { data: rows, error } = await query;
    if (error || !rows || rows.length === 0) return null;
    const r = rows[0];
    if (!r) return null;
    return {
      srid: r.srid,
      auth_name: r.auth_name ?? auth ?? "EPSG",
      auth_srid: r.auth_srid ?? r.srid,
      srtext: r.srtext ?? "",
      proj4text: r.proj4text ?? "",
    };
  });