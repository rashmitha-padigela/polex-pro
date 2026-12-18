// Esri Shapefile writer — produces a zipped bundle with THREE independent
// shapefiles so each layer has its own clean DBF schema. Mixing pole points
// with equipment points in a single FeatureCollection (shp-write's default)
// causes DBF schema drift: unrelated attributes leak between rows as NULLs
// and long IDs get truncated, so a SHP → import → export → SHP cycle drops
// data. We call shp-write per layer and merge the results into one archive.
//
//   poles.shp     (POINT)     — id, label, type, pclass, height_ft, elev_ft,
//                                embed_ft, spec, heading, elev_src
//   equipment.shp (POINT)     — pole, pole_id, att_id, name, kind, elev_ft,
//                                h_agl_ft, x_ft, y_ft, rot_deg, tilt_deg,
//                                mount_deg
//   cables.shp    (POLYLINE)  — id, from_pole, to_pole, from_ref, to_ref,
//                                cond, size, phase, sag_ft, span_ft,
//                                tension, color
//
// CRS is WGS84 (EPSG:4326). Attribute tables (.dbf) are written by shp-write.
// DBF field names are capped at 10 chars (shapefile spec); values can be up
// to 254 chars, so no IDs are truncated.

import type { PoleState, Span } from "@/components/pole-designer/types";
import { computePoleGeometry } from "@/lib/coordinates";
import { projectFromWgs84 } from "@/lib/coordinate-systems";
import { prjFor } from "./prj";
import JSZip from "jszip";


const FT_TO_M = 0.3048;

interface OffsetXY { east_ft: number; north_ft: number }
function offsetLatLng(lat: number, lng: number, off: OffsetXY): [number, number] {
  const dLat = (off.north_ft * FT_TO_M) / 111_320;
  const dLng = (off.east_ft * FT_TO_M) / (111_320 * Math.cos((lat * Math.PI) / 180));
  return [lat + dLat, lng + dLng];
}

type ShpModule = {
  zip: (data: unknown, opts?: unknown) => Promise<string | Blob | ArrayBuffer> | (string | Blob | ArrayBuffer);
  default?: unknown;
};

type FeatureLike = { type: "Feature"; geometry: { type: string; coordinates: unknown }; properties: Record<string, unknown> };
type FCLike = { type: "FeatureCollection"; features: FeatureLike[] };

async function shpZipOne(shpwrite: ShpModule, fc: FCLike, layerName: string): Promise<Uint8Array | null> {
  if (!fc.features.length) return null;
  const raw = await Promise.resolve(
    shpwrite.zip(fc, {
      folder: "gis",
      types: { point: layerName, polyline: layerName, polygon: layerName },
    }),
  );
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (raw instanceof Blob) return new Uint8Array(await raw.arrayBuffer());
  if (typeof raw === "string") {
    // shp-write@0.3 returns base64 in the browser.
    const bin = atob(raw);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return buf;
  }
  return null;
}

// Copy every .shp/.shx/.dbf/.prj entry from a per-layer archive into the
// combined output under `gis/`. We keep the original file names so QGIS/ArcGIS
// see them as three distinct feature classes.
async function mergeInto(out: JSZip, layerZip: Uint8Array): Promise<void> {
  const z = await JSZip.loadAsync(layerZip);
  const gis = out.folder("gis")!;
  for (const [path, entry] of Object.entries(z.files)) {
    if (entry.dir) continue;
    const name = path.split("/").pop()!;
    const bytes = await entry.async("uint8array");
    gis.file(name, bytes);
  }
}

export interface ShpExportOptions {
  /** Output CRS EPSG code (e.g. "EPSG:26910"). Defaults to WGS84 lat/lng. */
  crs?: string;
}

export async function buildShpZip(
  poles: PoleState[], spans: Span[], opts: ShpExportOptions = {},
): Promise<Blob> {
  const outCrs = opts.crs ?? "EPSG:4326";
  // Reproject a WGS84 lng/lat pair into the requested output CRS. For
  // geographic systems we return [lng, lat] unchanged so shp-write keeps its
  // native orientation; for projected systems we return [x, y] in the CRS's
  // native units, which is exactly what a shapefile stores.
  const project = (lng: number, lat: number): [number, number] => {
    if (outCrs === "EPSG:4326") return [lng, lat];
    const p = projectFromWgs84(lat, lng, outCrs);
    if (!p) throw new Error(`Cannot transform WGS84 coordinates to ${outCrs}`);
    return [p.x, p.y];
  };
  const geoms = new Map(poles.map((p) => [p.id, computePoleGeometry(p)] as const));


  const polesFC: FCLike = {
    type: "FeatureCollection",
    features: poles
      .filter((p) => p.gpsLat != null && p.gpsLng != null)
      .map((p) => {
        const g = geoms.get(p.id)!;
        return {
          type: "Feature",
          geometry: { type: "Point", coordinates: project(p.gpsLng!, p.gpsLat!) },
          properties: {
            id: p.id,
            label: p.label,
            type: p.type,
            pclass: p.poleClass,
            species: p.species ?? "",
            height_ft: p.height_ft,
            embed_ft: p.groundEmbed_ft ?? 0,
            elev_ft: g.ground.elevation_ft ?? p.groundElevation_ft ?? 0,
            elev_src: p.elevationSource ?? g.ground.source ?? "unknown",
            heading: p.headingDeg ?? 0,
            layout_x: p.layoutX_ft,
            layout_z: p.layoutZ_ft ?? 0,
          },
        };
      }),
  };

  const cablesFC: FCLike = {
    type: "FeatureCollection",
    features: spans.flatMap((s) => {
      const A = poles.find((p) => p.id === s.fromPoleId);
      const B = poles.find((p) => p.id === s.toPoleId);
      if (!A || !B || A.gpsLat == null || A.gpsLng == null || B.gpsLat == null || B.gpsLng == null) return [];
      return [{
        type: "Feature" as const,
        geometry: {
          type: "LineString",
          coordinates: [project(A.gpsLng, A.gpsLat), project(B.gpsLng, B.gpsLat)],
        },
        properties: {
          id: s.id,
          from_pole: A.id,
          to_pole: B.id,
          from_ref: s.fromRef,
          to_ref: s.toRef,
          cond: s.conductorType,
          size: s.size,
          phase: s.phase ?? "",
          sag_ft: s.sag_ft,
          tension: s.tension_lb,
          span_ft: s.span_ft,
          color: s.color,
        },
      }];
    }),
  };

  const equipFC: FCLike = {
    type: "FeatureCollection",
    features: poles.flatMap((p) => {
      if (p.gpsLat == null || p.gpsLng == null) return [];
      const g = geoms.get(p.id)!;
      const byId = new Map(p.attachments.map((a) => [a.id, a] as const));
      return g.attachments.filter((a) => a.category !== "cable").map((a) => {
        const src = byId.get(a.id);
        const [lat, lng] = offsetLatLng(p.gpsLat!, p.gpsLng!, {
          east_ft: a.x - g.ground.x, north_ft: a.y - g.ground.y,
        });
        return {
          type: "Feature" as const,
          geometry: { type: "Point", coordinates: project(lng, lat) },
          properties: {
            pole: p.label,
            pole_id: p.id,
            att_id: a.id,
            name: a.name,
            kind: a.kind,
            elev_ft: a.elevation_ft ?? 0,
            h_agl_ft: a.heightFromGround_ft,
            x_ft: a.x,
            y_ft: a.y,
            rot_deg: src?.rotation_deg ?? 0,
            tilt_deg: src?.tilt_deg ?? 0,
            mount_deg: src?.mountingAngle_deg ?? 0,
          },
        };
      });
    }),

  };

  // Dynamic import so shp-write only lands in the browser chunk (it's a
  // browser-only zip pipeline). Using a static string literal here lets Vite
  // pre-bundle it into a proper async chunk — a runtime variable + @vite-ignore
  // leaves the bare specifier unresolved and the browser throws
  // "Failed to resolve module specifier 'shp-write'".
  const mod = (await import("shp-write")) as ShpModule & { default?: ShpModule };
  const shpwrite = (mod.default ?? mod) as ShpModule;


  const out = new JSZip();
  const [pz, cz, ez] = await Promise.all([
    shpZipOne(shpwrite, polesFC, "poles"),
    shpZipOne(shpwrite, cablesFC, "cables"),
    shpZipOne(shpwrite, equipFC, "equipment"),
  ]);
  if (pz) await mergeInto(out, pz);
  if (cz) await mergeInto(out, cz);
  if (ez) await mergeInto(out, ez);

  // shp-write@0.3 emits .shp/.shx/.dbf but omits .prj. Write a projection
  // sidecar next to each layer that matches the CRS the caller selected in the
  // Export dialog, so QGIS/ArcGIS/AutoCAD Map read back the correct CRS
  // instead of prompting "Unknown CRS".
  const PRJ_WKT_STR = prjFor(outCrs);
  const gis = out.folder("gis")!;
  const written = new Set<string>();
  for (const path of Object.keys(out.files)) {
    const m = path.match(/gis\/(.+)\.shp$/);
    if (m) written.add(m[1]);
  }
  // Fallback: also derive from what we just merged in case JSZip normalised paths.
  if (pz) written.add("poles");
  if (cz) written.add("cables");
  if (ez) written.add("equipment");
  for (const layer of written) {
    // Always overwrite so re-exports pick up a changed CRS selection.
    gis.file(`${layer}.prj`, PRJ_WKT_STR);
  }


  // Sanity: every emitted layer must have the full .shp/.shx/.dbf/.prj quartet.
  // If a component is missing (e.g. an empty FC slipped through), drop the
  // partial layer so importers don't choke on an incomplete shapefile.
  for (const layer of Array.from(written)) {
    const exts = ["shp", "shx", "dbf", "prj"] as const;
    const missing = exts.filter((ext) => !out.file(`gis/${layer}.${ext}`));
    if (missing.length) {
      for (const ext of exts) {
        const f = out.file(`gis/${layer}.${ext}`);
        if (f) out.remove(`gis/${layer}.${ext}`);
      }
      written.delete(layer);
    }
  }

  // Manifest so re-import can recognise our own layer roles and reconstruct
  // pole/span objects deterministically.
  out.file(
    "gis/manifest.json",
    JSON.stringify({
      producer: "pole-designer",
      version: 2,
      layers: {
        poles: "point",
        cables: "polyline",
        equipment: "point",
      },
      emitted: Array.from(written),
      crs: outCrs,
      prj: PRJ_WKT_STR,

      generatedAt: new Date().toISOString(),
      counts: {
        poles: polesFC.features.length,
        cables: cablesFC.features.length,
        equipment: equipFC.features.length,
      },
    }, null, 2),
  );

  return out.generateAsync({ type: "blob", compression: "DEFLATE" });
}

