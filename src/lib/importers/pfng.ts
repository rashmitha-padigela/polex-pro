// IKE PoleForeman (.pfng) importer.
//
// IKE does not publish an SDK.  In practice .pfng files show up as one of:
//   (a) a ZIP archive containing a manifest/JSON/XML + attached photos,
//   (b) a plain JSON document,
//   (c) a plain XML document.
// We sniff the magic bytes, extract every recognizable pole/attachment/photo
// record, and emit a FeatureCollection.  Attachments/photos are attached
// as feature properties so the map renderer can surface them.

import JSZip from "jszip";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import type { EngineeringFeatureProperties, ImportResult, ImportWarning, ProgressCallback } from "./types";
import { projectFeatureCollection } from "./crs";
import { computeBbox } from "./bbox";
import { summarizeLayers } from "./summary";

export async function parsePfng(
  file: File,
  buffer: ArrayBuffer,
  onProgress?: ProgressCallback,
): Promise<ImportResult> {
  onProgress?.({ stage: "detect", message: "Inspecting .pfng" });
  const view = new Uint8Array(buffer);
  const warnings: ImportWarning[] = [];
  const isZip = view[0] === 0x50 && view[1] === 0x4b;
  let payload: unknown;
  const attachments: Record<string, string> = {}; // name -> data URL
  let containerKind: "zip" | "json" | "xml" = "json";

  if (isZip) {
    containerKind = "zip";
    onProgress?.({ stage: "extract", message: "Extracting PFNG archive" });
    const zip = await JSZip.loadAsync(buffer);
    // Find the primary data doc.
    const candidates = Object.values(zip.files).filter((e) => !e.dir);
    const dataEntry = candidates.find((e) => /(project|manifest|data|design)\.(json|xml)$/i.test(e.name))
      ?? candidates.find((e) => /\.json$/i.test(e.name))
      ?? candidates.find((e) => /\.xml$/i.test(e.name));
    if (!dataEntry) throw new Error("PFNG archive has no JSON/XML manifest");
    const dataText = await dataEntry.async("string");
    payload = /\.xml$/i.test(dataEntry.name) ? parseXml(dataText, warnings) : safeJson(dataText, warnings);

    // Photos & other binaries → data URLs keyed by base name.
    const bins = candidates.filter((e) => /\.(jpe?g|png|gif|webp|pdf)$/i.test(e.name));
    for (const b of bins) {
      const blob = await b.async("blob");
      attachments[b.name] = await blobToDataUrl(blob);
    }
    if (bins.length === 0) warnings.push({ code: "pfng_no_photos", message: "No embedded photos found in archive." });
  } else {
    const text = new TextDecoder("utf-8").decode(buffer);
    const trimmed = text.trim();
    if (trimmed.startsWith("<")) {
      containerKind = "xml";
      payload = parseXml(text, warnings);
    } else {
      payload = safeJson(text, warnings);
    }
  }

  const poles = extractPoles(payload, warnings);
  if (poles.length === 0) {
    warnings.push({
      code: "pfng_no_records",
      message: "Could not identify any pole records in the file. This pole network schema is unsupported; supply a sample for explicit field mapping.",
    });
  }

  const features: Feature<Geometry, EngineeringFeatureProperties>[] = poles.map((p, i) => {
    const attached: string[] = (p.photos ?? [])
      .map((name) => attachments[name] ?? attachments[nameOf(name)])
      .filter(Boolean) as string[];
    const props: EngineeringFeatureProperties = {
      layer: "Poles",
      entityType: "pole",
      sourceId: p.id ?? i,
      labels: { name: p.label ?? p.id ?? `Pole ${i + 1}` },
      z: p.elevation,
      attributes: {
        ...p.raw,
        height_ft: p.height_ft,
        class: p.poleClass,
        species: p.species,
        inspections: p.inspections,
        defects: p.defects,
        photos: p.photos,
        attachedPhotos: attached,
      },
    };
    return {
      type: "Feature",
      id: p.id ?? i,
      geometry: { type: "Point", coordinates: [p.lng, p.lat, p.elevation ?? 0] },
      properties: props,
    };
  });

  const fc: FeatureCollection<Geometry, EngineeringFeatureProperties> = { type: "FeatureCollection", features };
  const projected = projectFeatureCollection(fc, "EPSG:4326");
  return {
    format: "pfng",
    filename: file.name,
    sizeBytes: file.size,
    sourceCrs: "EPSG:4326",
    bbox: computeBbox(projected),
    layers: summarizeLayers(projected),
    warnings,
    metadata: { container: containerKind, attachmentCount: Object.keys(attachments).length },
    featureCollection: projected,
  };
}

interface PoleRecord {
  id?: string;
  label?: string;
  lat: number;
  lng: number;
  elevation?: number;
  height_ft?: number;
  poleClass?: string;
  species?: string;
  inspections?: unknown[];
  defects?: unknown[];
  photos?: string[];
  raw: Record<string, unknown>;
}

function extractPoles(payload: unknown, warnings: ImportWarning[]): PoleRecord[] {
  const out: PoleRecord[] = [];
  visit(payload, (obj) => {
    // Heuristic: any object with lat/lng-ish keys becomes a pole.
    const lat = numKey(obj, ["lat", "latitude", "gpsLat", "GpsLat", "y", "Y"]);
    const lng = numKey(obj, ["lng", "longitude", "long", "gpsLng", "GpsLng", "x", "X"]);
    if (lat == null || lng == null) return;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
    out.push({
      id: strKey(obj, ["id", "poleId", "PoleId", "PoleNumber", "poleNumber", "tag"]),
      label: strKey(obj, ["label", "name", "displayName", "PoleName", "PoleNumber"]),
      lat, lng,
      elevation: numKey(obj, ["z", "Z", "elevation", "Elevation", "alt"]),
      height_ft: numKey(obj, ["height_ft", "height", "PoleHeight", "poleHeight"]),
      poleClass: strKey(obj, ["poleClass", "PoleClass", "class"]),
      species: strKey(obj, ["species", "Species", "material"]),
      inspections: arrKey(obj, ["inspections", "Inspections", "history"]),
      defects: arrKey(obj, ["defects", "Defects", "findings"]),
      photos: (arrKey(obj, ["photos", "Photos", "attachments", "images"]) ?? [])
        .map((p: unknown): string | null =>
          typeof p === "string" ? p
          : (p && typeof p === "object" && typeof (p as { name?: string }).name === "string" ? (p as { name: string }).name
          : (p && typeof p === "object" && typeof (p as { file?: string }).file === "string" ? (p as { file: string }).file : null)))
        .filter((v): v is string => typeof v === "string"),
      raw: obj as Record<string, unknown>,
    });
  });
  if (out.length === 0 && payload && typeof payload === "object") {
    warnings.push({ code: "pfng_no_geometry", message: "Records did not include lat/lng fields." });
  }
  return out;
}

function visit(node: unknown, fn: (o: Record<string, unknown>) => void): void {
  if (!node) return;
  if (Array.isArray(node)) { for (const c of node) visit(c, fn); return; }
  if (typeof node === "object") {
    fn(node as Record<string, unknown>);
    for (const v of Object.values(node)) visit(v, fn);
  }
}

function numKey(o: Record<string, unknown>, keys: string[]): number | undefined {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "number" && isFinite(v)) return v;
    if (typeof v === "string" && v.trim() && !isNaN(Number(v))) return Number(v);
  }
  return undefined;
}
function strKey(o: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "string" && v) return v;
    if (typeof v === "number") return String(v);
  }
  return undefined;
}
function arrKey(o: Record<string, unknown>, keys: string[]): unknown[] | undefined {
  for (const k of keys) {
    const v = o[k];
    if (Array.isArray(v)) return v;
  }
  return undefined;
}

function safeJson(text: string, warnings: ImportWarning[]): unknown {
  try { return JSON.parse(text); }
  catch (e) {
    warnings.push({ code: "pfng_bad_json", message: `JSON parse failed: ${(e as Error).message}` });
    return null;
  }
}

function parseXml(text: string, warnings: ImportWarning[]): unknown {
  try {
    const dom = new DOMParser().parseFromString(text, "application/xml");
    if (dom.querySelector("parsererror")) throw new Error("invalid XML");
    return xmlToPlain(dom.documentElement);
  } catch (e) {
    warnings.push({ code: "pfng_bad_xml", message: (e as Error).message });
    return null;
  }
}

function xmlToPlain(el: Element): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const attr of Array.from(el.attributes)) out[attr.name] = attr.value;
  for (const child of Array.from(el.children)) {
    const nested = xmlToPlain(child);
    const val = Object.keys(nested).length === 1 && "_text" in nested ? nested._text : nested;
    const existing = out[child.tagName];
    if (Array.isArray(existing)) (existing as unknown[]).push(val);
    else if (existing !== undefined) out[child.tagName] = [existing, val];
    else out[child.tagName] = val;
  }
  const text = el.textContent?.trim();
  if (text && el.children.length === 0) out._text = text;
  return out;
}

function nameOf(p: string): string { return p.split(/[\\/]/).pop() ?? p; }

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
