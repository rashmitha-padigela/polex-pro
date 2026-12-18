import { kml as kmlToGeoJson } from "@tmcw/togeojson";
import JSZip from "jszip";
import type { FeatureCollection, Feature, Geometry } from "geojson";
import type { EngineeringFeatureProperties, ImportResult, ImportWarning, ProgressCallback } from "./types";
import { projectFeatureCollection } from "./crs";
import { computeBbox } from "./bbox";
import { summarizeLayers } from "./summary";

export async function parseKml(
  file: File,
  text: string,
  onProgress?: ProgressCallback,
): Promise<ImportResult> {
  onProgress?.({ stage: "parse", message: "Parsing KML" });
  const dom = new DOMParser().parseFromString(text, "application/xml");
  const err = dom.querySelector("parsererror");
  if (err) throw new Error(`Invalid KML: ${err.textContent?.slice(0, 200)}`);

  const raw = kmlToGeoJson(dom) as FeatureCollection<Geometry, Record<string, unknown>>;
  const extras = collectKmlExtras(dom);
  const overlayFeatures = extractGroundOverlays(dom);
  const modelFeatures = extractModels(dom);
  const fc: FeatureCollection<Geometry, EngineeringFeatureProperties> = {
    type: "FeatureCollection",
    features: [
      ...raw.features.map((f) => mapFeature(f, extras)),
      ...overlayFeatures,
      ...modelFeatures,
    ],
  };
  const projected = projectFeatureCollection(fc, "EPSG:4326");
  const warnings = collectWarnings(dom);
  return {
    format: "kml",
    filename: file.name,
    sizeBytes: file.size,
    sourceCrs: "EPSG:4326",
    bbox: computeBbox(projected),
    layers: summarizeLayers(projected),
    warnings,
    metadata: {
      ...extractDocMetadata(dom),
      groundOverlays: overlayFeatures.length,
      models: modelFeatures.length,
    },
    featureCollection: projected,
  };
}

export async function parseKmz(
  file: File,
  buffer: ArrayBuffer,
  onProgress?: ProgressCallback,
): Promise<ImportResult> {
  onProgress?.({ stage: "extract", message: "Extracting KMZ" });
  const zip = await JSZip.loadAsync(buffer);
  // KMZ spec: primary doc is doc.kml at the root, fallback to first .kml.
  let entry = zip.file("doc.kml");
  if (!entry) {
    const first = Object.values(zip.files).find((f) => !f.dir && /\.kml$/i.test(f.name));
    if (!first) throw new Error("KMZ contains no .kml document");
    entry = first;
  }
  const text = await entry.async("string");
  onProgress?.({ stage: "parse", message: "Parsing KMZ contents" });
  const inner = await parseKml(new File([text], file.name.replace(/\.kmz$/i, ".kml")), text, onProgress);
  return {
    ...inner,
    format: "kmz",
    filename: file.name,
    sizeBytes: file.size,
    metadata: { ...inner.metadata, kmzEntries: Object.keys(zip.files) },
  };
}

interface KmlExtras {
  byName: Map<string, { altitudeMode?: string; extrude?: boolean; tessellate?: boolean }>;
}

function mapFeature(
  f: Feature<Geometry, Record<string, unknown>>,
  extras?: KmlExtras,
): Feature<Geometry, EngineeringFeatureProperties> {
  const p = { ...(f.properties ?? {}) };
  const style: EngineeringFeatureProperties["style"] = {};
  if (typeof p.stroke === "string") style.stroke = p.stroke;
  if (typeof p["stroke-opacity"] === "number") style.strokeOpacity = p["stroke-opacity"] as number;
  if (typeof p["stroke-width"] === "number") style.strokeWeight = p["stroke-width"] as number;
  if (typeof p.fill === "string") style.fill = p.fill;
  if (typeof p["fill-opacity"] === "number") style.fillOpacity = p["fill-opacity"] as number;
  if (typeof p.icon === "string") style.icon = p.icon;
  const folder = typeof p.folder === "string" ? p.folder : undefined;
  const name = typeof p.name === "string" ? p.name : undefined;
  const extra = name && extras ? extras.byName.get(name) : undefined;
  if (extra) {
    if (extra.altitudeMode) p.altitudeMode = extra.altitudeMode;
    if (extra.extrude != null) p.extrude = extra.extrude;
    if (extra.tessellate != null) p.tessellate = extra.tessellate;
  }
  // Pull z from first coordinate for point-like geometries.
  let z: number | undefined;
  const g = f.geometry as { type?: string; coordinates?: unknown } | null;
  if (g?.type === "Point" && Array.isArray(g.coordinates) && typeof g.coordinates[2] === "number") {
    z = g.coordinates[2] as number;
  }
  return {
    type: "Feature",
    id: f.id,
    geometry: f.geometry,
    properties: {
      layer: folder ?? "Placemarks",
      sourceId: f.id,
      style: Object.keys(style).length ? style : undefined,
      entityType: "Placemark",
      labels: name ? { name } : undefined,
      z,
      attributes: p,
    },
  };
}

function collectKmlExtras(dom: Document): KmlExtras {
  const byName = new Map<string, { altitudeMode?: string; extrude?: boolean; tessellate?: boolean }>();
  dom.querySelectorAll("Placemark").forEach((pm) => {
    const name = pm.querySelector(":scope > name")?.textContent?.trim();
    if (!name) return;
    const geomEl = pm.querySelector("Point, LineString, Polygon, Model, MultiGeometry");
    const alt = geomEl?.querySelector("altitudeMode, gx\\:altitudeMode")?.textContent?.trim();
    const ex = geomEl?.querySelector("extrude")?.textContent?.trim();
    const te = geomEl?.querySelector("tessellate")?.textContent?.trim();
    byName.set(name, {
      altitudeMode: alt || undefined,
      extrude: ex === "1" ? true : ex === "0" ? false : undefined,
      tessellate: te === "1" ? true : te === "0" ? false : undefined,
    });
  });
  return { byName };
}

function extractGroundOverlays(dom: Document): Feature<Geometry, EngineeringFeatureProperties>[] {
  const out: Feature<Geometry, EngineeringFeatureProperties>[] = [];
  dom.querySelectorAll("GroundOverlay").forEach((go, i) => {
    const box = go.querySelector("LatLonBox");
    if (!box) return;
    const num = (t: string) => Number(box.querySelector(t)?.textContent ?? "NaN");
    const n = num("north"), s = num("south"), e = num("east"), w = num("west");
    if (![n, s, e, w].every(Number.isFinite)) return;
    const name = go.querySelector(":scope > name")?.textContent?.trim() ?? `GroundOverlay ${i + 1}`;
    const href = go.querySelector("Icon > href")?.textContent?.trim();
    const rot = Number(box.querySelector("rotation")?.textContent ?? "0");
    out.push({
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]],
      },
      properties: {
        layer: "Ground Overlays",
        entityType: "GroundOverlay",
        labels: { name },
        attributes: { href, rotation: rot, north: n, south: s, east: e, west: w },
      },
    });
  });
  return out;
}

function extractModels(dom: Document): Feature<Geometry, EngineeringFeatureProperties>[] {
  const out: Feature<Geometry, EngineeringFeatureProperties>[] = [];
  dom.querySelectorAll("Placemark > Model, Placemark Model").forEach((m, i) => {
    const loc = m.querySelector("Location");
    if (!loc) return;
    const lat = Number(loc.querySelector("latitude")?.textContent ?? "NaN");
    const lng = Number(loc.querySelector("longitude")?.textContent ?? "NaN");
    const alt = Number(loc.querySelector("altitude")?.textContent ?? "0");
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const pm = m.closest("Placemark");
    const name = pm?.querySelector(":scope > name")?.textContent?.trim() ?? `Model ${i + 1}`;
    const href = m.querySelector("Link > href")?.textContent?.trim();
    const orient = m.querySelector("Orientation");
    const scale = m.querySelector("Scale");
    out.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [lng, lat, alt] },
      properties: {
        layer: "3D Models",
        entityType: "Model",
        labels: { name },
        z: alt,
        attributes: {
          href,
          heading: Number(orient?.querySelector("heading")?.textContent ?? "0"),
          tilt: Number(orient?.querySelector("tilt")?.textContent ?? "0"),
          roll: Number(orient?.querySelector("roll")?.textContent ?? "0"),
          scaleX: Number(scale?.querySelector("x")?.textContent ?? "1"),
          scaleY: Number(scale?.querySelector("y")?.textContent ?? "1"),
          scaleZ: Number(scale?.querySelector("z")?.textContent ?? "1"),
        },
      },
    });
  });
  return out;
}


function extractDocMetadata(dom: Document): Record<string, unknown> {
  const doc = dom.querySelector("Document, kml > *") ?? dom.documentElement;
  const get = (tag: string) => doc?.querySelector(`:scope > ${tag}`)?.textContent?.trim();
  return {
    name: get("name"),
    description: get("description"),
    author: doc?.querySelector("atom\\:author, author")?.textContent?.trim(),
    networkLinks: dom.querySelectorAll("NetworkLink").length,
    groundOverlays: dom.querySelectorAll("GroundOverlay").length,
  };
}

function collectWarnings(dom: Document): ImportWarning[] {
  const w: ImportWarning[] = [];
  const links = dom.querySelectorAll("NetworkLink");
  if (links.length) {
    w.push({
      code: "kml_network_link",
      message: `${links.length} NetworkLink(s) present — remote content is not auto-fetched.`,
    });
  }
  const overlays = dom.querySelectorAll("GroundOverlay");
  if (overlays.length) {
    w.push({
      code: "kml_ground_overlay",
      message: `${overlays.length} GroundOverlay(s) present — rendered as image overlays where the href is reachable.`,
    });
  }
  return w;
}
