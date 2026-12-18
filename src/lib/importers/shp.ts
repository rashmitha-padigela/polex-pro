import type { FeatureCollection, Feature, Geometry } from "geojson";
import type { EngineeringFeatureProperties, ImportResult, ProgressCallback } from "./types";
import { normalizeCrs, projectFeatureCollection, registerCrs } from "./crs";
import { computeBbox } from "./bbox";
import { summarizeLayers } from "./summary";

// shpjs accepts either a raw .shp+.dbf+.prj bundle (zipped) or a single
// unzipped .shp buffer.  Feed it whatever ArrayBuffer we get.
//
// Loaded via dynamic import: shpjs pulls in `but-unzip`, whose package
// exports declare only `node`/`browser` conditions — resolving it under
// the workerd/SSR bundle fails the production build. Since SHP parsing
// only ever runs in the browser (user upload), a lazy import keeps it
// out of the SSR graph entirely.
export async function parseShp(
  file: File,
  buffer: ArrayBuffer,
  onProgress?: ProgressCallback,
): Promise<ImportResult> {
  onProgress?.({ stage: "parse", message: "Parsing SHP" });
  // Hide the module id behind a variable so Rolldown/Vite can't statically
  // resolve `shpjs` (and its `but-unzip` dep, which lacks a `workerd` export
  // condition) into the SSR bundle. Only runs in the browser on user upload.
  const shpMod = "shpjs";
  const mod = (await import(/* @vite-ignore */ shpMod)) as { default?: typeof import("shpjs") } & typeof import("shpjs");
  const shp = (mod.default ?? mod) as unknown as (b: ArrayBuffer) => Promise<unknown>;
  const raw = await shp(buffer);
  const collections: Array<FeatureCollection<Geometry, Record<string, unknown>>> =
    Array.isArray(raw)
      ? (raw as FeatureCollection<Geometry, Record<string, unknown>>[])
      : [raw as FeatureCollection<Geometry, Record<string, unknown>>];

  let archivePrj: string | undefined;
  const zipMagicForPrj = new Uint8Array(buffer.slice(0, 2));
  if (zipMagicForPrj[0] === 0x50 && zipMagicForPrj[1] === 0x4b) {
    try {
      const JSZip = (await import("jszip")).default;
      const archive = await JSZip.loadAsync(buffer);
      const prjEntry = archive.file(/\.prj$/i)[0];
      if (prjEntry) archivePrj = await prjEntry.async("string");
    } catch { /* malformed archive is reported by shpjs */ }
  }

  // If the archive is a bundle we produced, its manifest tells us exactly
  // which layer holds poles / cables / equipment so reconstruction is
  // deterministic. shpjs discards non-SHP files, so pull the manifest with
  // JSZip when the caller passed a zipped archive.
  let manifest: { producer?: string; version?: number; layers?: Record<string, string> } | null = null;
  const zipMagic = new Uint8Array(buffer.slice(0, 2));
  if (zipMagic[0] === 0x50 && zipMagic[1] === 0x4b) {
    try {
      const JSZip = (await import("jszip")).default;
      const z = await JSZip.loadAsync(buffer);
      const mEntry = z.file(/manifest\.json$/i)[0];
      if (mEntry) manifest = JSON.parse(await mEntry.async("string"));
    } catch {
      /* not a manifest we care about */
    }
  }

  const features: Feature<Geometry, EngineeringFeatureProperties>[] = [];
  let sourceCrs = "EPSG:4326";

  for (const fc of collections) {
    // shpjs sets `fileName` (older builds) or `name` (newer) to the shapefile
    // base name — poles / cables / equipment for our own bundles, and the
    // original layer name for third-party archives.
    const rawName = (fc as unknown as { fileName?: string; name?: string }).fileName
      ?? (fc as unknown as { name?: string }).name
      ?? "shp";
    const layerName = rawName.replace(/\.shp$/i, "");
    // shpjs already reprojects to WGS84 when .prj is present; expose the source CRS if we can.
    const prj = (fc as unknown as { prj?: string }).prj ?? archivePrj;
    if (typeof prj === "string" && prj) {
      const cached = normalizeCrs(prj);
      registerCrs(cached, prj);
      sourceCrs = cached;
    }
    for (const f of fc.features) {
      features.push({
        type: "Feature",
        id: f.id,
        geometry: f.geometry,
        properties: {
          layer: layerName,
          sourceId: f.id,
          entityType: f.geometry?.type,
          attributes: f.properties ?? {},
        },
      });
    }
  }

  const merged: FeatureCollection<Geometry, EngineeringFeatureProperties> = {
    type: "FeatureCollection",
    features,
  };
  // shpjs has already reprojected to WGS84; keep as EPSG:4326.
  const projected = projectFeatureCollection(merged, "EPSG:4326");
  return {
    format: "shp",
    filename: file.name,
    sizeBytes: file.size,
    sourceCrs,
    bbox: computeBbox(projected),
    layers: summarizeLayers(projected),
    warnings: [],
    metadata: {
      layerFiles: collections.length,
      poleDesignerManifest: manifest,
      isPoleDesignerBundle: manifest?.producer === "pole-designer",
    },
    featureCollection: projected,
  };
}

