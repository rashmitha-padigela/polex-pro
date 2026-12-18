// Server functions for MasterCatalog.pplc ingestion and lookup.
//
// The catalog file is parsed and indexed SERVER-SIDE only: the browser
// streams raw text chunks up, and asks for resolutions back — it never holds
// the catalog itself.

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { CatalogItem, CatalogKind, CatalogLookup } from "./catalog";
import { catalogKindForTag, resolveCatalogRefs, type CatalogRef, type CatalogResolution } from "./catalog";

export const createCatalogVersion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ name: z.string().min(1), filename: z.string().min(1), notes: z.string().optional() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("ocalc_catalog_versions")
      .insert({ name: data.name, filename: data.filename, notes: data.notes ?? null, uploaded_by: context.userId })
      .select("id")
      .single();
    if (error) throw new Error(`Catalog version create failed: ${error.message}`);
    return { versionId: row.id as string };
  });

export const ingestCatalogChunk = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ versionId: z.string().uuid(), rootTag: z.string().default("PPLCatalog"), xml: z.string() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { parseCatalogChunk } = await import("./catalog-parse");
    const items = parseCatalogChunk(data.xml, data.rootTag);
    if (items.length === 0) return { inserted: 0 };

    const rows = items.map((it) => ({
      version_id: data.versionId,
      guid: it.guid ?? null,
      kind: it.kind,
      name: it.name ?? null,
      description: it.description ?? null,
      attributes: it.attributes,
    }));

    let inserted = 0;
    for (let i = 0; i < rows.length; i += 500) {
      const batch = rows.slice(i, i + 500);
      const { error } = await context.supabase
        .from("ocalc_catalog_items")
        .upsert(batch, { onConflict: "version_id,guid", ignoreDuplicates: false });
      if (error) throw new Error(`Catalog ingest failed: ${error.message}`);
      inserted += batch.length;
    }

    return { inserted };
  });

export const finalizeCatalogVersion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ versionId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { count, error } = await context.supabase
      .from("ocalc_catalog_items")
      .select("id", { count: "exact", head: true })
      .eq("version_id", data.versionId);
    if (error) throw new Error(error.message);
    await context.supabase
      .from("ocalc_catalog_versions")
      .update({ item_count: count ?? 0 })
      .eq("id", data.versionId);
    return { itemCount: count ?? 0 };
  });

export const listCatalogVersions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("ocalc_catalog_versions")
      .select("id, name, filename, item_count, created_at")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

/** Resolve the catalog references found in an imported PPLX project. */
export const resolveProjectCatalogRefs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        versionId: z.string().uuid().optional(),
        refs: z
          .array(
            z.object({
              path: z.string(),
              tag: z.string(),
              kind: z.string(),
              attribute: z.string(),
              guid: z.string().optional(),
              name: z.string().optional(),
              spec: z.record(z.string(), z.string()).optional(),
            }),
          )
          .max(5000),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<CatalogResolution[]> => {
    let versionId = data.versionId;
    if (!versionId) {
      const { data: latest } = await context.supabase
        .from("ocalc_catalog_versions")
        .select("id")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      versionId = (latest?.id as string | undefined) ?? undefined;
    }
    const refs = data.refs as CatalogRef[];
    if (!versionId) {
      return refs.map((ref) => ({
        ref,
        status: "unresolved" as const,
        message: "No MasterCatalog has been indexed yet — original PPLX data kept unchanged",
      }));
    }

    const guids = Array.from(new Set(refs.map((r) => r.guid).filter((g): g is string => !!g)));
    const names = Array.from(new Set(refs.map((r) => r.name).filter((n): n is string => !!n)));

    const byGuid = new Map<string, CatalogItem>();
    const byName = new Map<string, CatalogItem[]>();

    for (let i = 0; i < guids.length; i += 200) {
      const { data: rows } = await context.supabase
        .from("ocalc_catalog_items")
        .select("guid, kind, name, description, attributes")
        .eq("version_id", versionId)
        .in("guid", guids.slice(i, i + 200));
      for (const r of rows ?? []) if (r.guid) byGuid.set(r.guid.toLowerCase(), toItem(r));
    }
    for (let i = 0; i < names.length; i += 200) {
      const { data: rows } = await context.supabase
        .from("ocalc_catalog_items")
        .select("guid, kind, name, description, attributes")
        .eq("version_id", versionId)
        .in("name", names.slice(i, i + 200));
      for (const r of rows ?? []) {
        if (!r.name) continue;
        const key = `${catalogKindForTag(r.kind)}::${r.name.toLowerCase()}`;
        byName.set(key, [...(byName.get(key) ?? []), toItem(r)]);
      }
    }

    // Spec matching (catalog entries with no name, e.g. wood poles).
    const specCache = new Map<string, CatalogItem[]>();
    const bySpec = async (kind: CatalogKind, spec: Record<string, string>): Promise<CatalogItem[]> => {
      const key = `${kind}::${JSON.stringify(spec)}`;
      const cached = specCache.get(key);
      if (cached) return cached;
      const { data: rows } = await context.supabase
        .from("ocalc_catalog_items")
        .select("guid, kind, name, description, attributes")
        .eq("version_id", versionId)
        .contains("attributes", spec)
        .limit(25);
      const hits = (rows ?? []).filter((r) => catalogKindForTag(r.kind) === kind).map(toItem);
      specCache.set(key, hits);
      return hits;
    };

    const lookup: CatalogLookup = {
      byGuid: (g) => byGuid.get(g.toLowerCase()),
      byName: (kind: CatalogKind, name: string) => byName.get(`${kind}::${name.toLowerCase()}`) ?? [],
      bySpec,
    };
    return resolveCatalogRefs(refs, lookup);
  });

function toItem(row: {
  guid: string | null;
  kind: string;
  name: string | null;
  description: string | null;
  attributes: unknown;
}): CatalogItem {
  return {
    guid: row.guid ?? undefined,
    kind: row.kind,
    name: row.name ?? undefined,
    description: row.description ?? undefined,
    attributes: (row.attributes as Record<string, string>) ?? {},
  };
}
