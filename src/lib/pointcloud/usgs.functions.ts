// Search USGS 3DEP lidar point cloud (LPC) tiles via The National Map Access API.
// Public, no key. Results are returned exactly as the API reports them.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export interface LidarTile {
  id: string; title: string; format: string; sizeBytes: number | null;
  publicationDate: string | null; downloadUrl: string; metaUrl: string | null; vendorMetaUrl: string | null;
  bbox: { minX: number; minY: number; maxX: number; maxY: number } | null;
  source: string;
}

export const searchUsgsLidar = createServerFn({ method: "POST" })
  .inputValidator((v: unknown) => z.object({
    west: z.number().min(-180).max(180), south: z.number().min(-90).max(90),
    east: z.number().min(-180).max(180), north: z.number().min(-90).max(90),
  }).parse(v))
  .handler(async ({ data }): Promise<{ tiles: LidarTile[]; total: number; error?: string }> => {
    const bbox = [data.west, data.south, data.east, data.north].join(",");
    const url = `https://tnmaccess.nationalmap.gov/api/v1/products?datasets=${encodeURIComponent("Lidar Point Cloud (LPC)")}&bbox=${bbox}&max=100&outputFormat=JSON`;
    try {
      const r = await fetch(url, { headers: { Accept: "application/json" } });
      if (!r.ok) return { tiles: [], total: 0, error: `USGS search failed (HTTP ${r.status}).` };
      const j = (await r.json()) as { total?: number; items?: Array<Record<string, unknown>>; errorMessage?: string };
      if (j.errorMessage) return { tiles: [], total: 0, error: String(j.errorMessage) };
      const tiles: LidarTile[] = (j.items ?? []).map((it) => {
        const bb = it.boundingBox as LidarTile["bbox"] | undefined;
        return {
          id: String(it.sourceId ?? it.downloadURL),
          title: String(it.title ?? "Untitled tile"),
          format: String(it.format ?? ""),
          sizeBytes: typeof it.sizeInBytes === "number" ? it.sizeInBytes : null,
          publicationDate: (it.publicationDate as string) ?? null,
          downloadUrl: String(it.downloadLazURL ?? it.downloadURL ?? ""),
          metaUrl: (it.metaUrl as string) ?? null,
          vendorMetaUrl: (it.vendorMetaUrl as string) ?? null,
          bbox: bb ?? null,
          source: "USGS 3DEP / The National Map",
        };
      }).filter((t) => /\.(laz|las)$/i.test(t.downloadUrl));
      return { tiles, total: j.total ?? tiles.length };
    } catch (e) {
      return { tiles: [], total: 0, error: `USGS search could not be reached: ${(e as Error).message}` };
    }
  });

const META_HOSTS = new Set(["thor-f5.er.usgs.gov", "www.sciencebase.gov", "rockyweb.usgs.gov"]);

/** Fetch a tile's USGS metadata server-side (ScienceBase refuses to open inside the app frame). */
export const getLidarMetadata = createServerFn({ method: "POST" })
  .inputValidator((v: unknown) => z.object({ url: z.string().url().max(500) }).parse(v))
  .handler(async ({ data }): Promise<{ fields: [string, string][]; error?: string }> => {
    const u = new URL(data.url);
    if (u.protocol !== "https:" || !META_HOSTS.has(u.hostname)) return { fields: [], error: "Only USGS metadata can be read." };
    try {
      const target = u.hostname === "www.sciencebase.gov" ? `${u.origin}${u.pathname}?format=json` : u.toString();
      const r = await fetch(target, { headers: { Accept: "application/json, application/xml, text/xml" } });
      if (!r.ok) return { fields: [], error: `USGS metadata returned HTTP ${r.status}.` };
      const t = (await r.text()).slice(0, 400_000);
      const fields: [string, string][] = [];
      if (t.trimStart().startsWith("{")) {
        const j = JSON.parse(t) as { title?: string; summary?: string; dates?: { type: string; dateString: string }[]; spatial?: unknown };
        if (j.title) fields.push(["Title", j.title]);
        for (const d of j.dates ?? []) fields.push([d.type, d.dateString]);
        if (j.summary) fields.push(["Summary", j.summary.slice(0, 600)]);
      } else {
        const tags: [string, string][] = [["title", "Title"], ["begdate", "Collected from"], ["enddate", "Collected to"], ["horizdn", "Horizontal datum"], ["ellips", "Ellipsoid"], ["gridsysn", "Grid system"], ["utmzone", "UTM zone"], ["spcszone", "State plane zone"], ["plandu", "Horizontal units"], ["altdatum", "Vertical datum"], ["altunits", "Vertical units"], ["vertaccr", "Vertical accuracy"], ["horizpar", "Horizontal accuracy"]];
        for (const [tag, label] of tags) {
          const m = t.match(new RegExp(`<${tag}>([^<]+)</${tag}>`));
          if (m && m[1].trim() && m[1].trim() !== "N/A") fields.push([label, m[1].trim().slice(0, 400)]);
        }
      }
      return { fields, error: fields.length ? undefined : "The metadata has no readable fields." };
    } catch (e) {
      return { fields: [], error: `USGS metadata could not be reached: ${(e as Error).message}` };
    }
  });
