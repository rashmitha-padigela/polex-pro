// PLS-CADD KMZ/KML entry point: reads every KML in the package, classifies
// utility assets, builds the hierarchy tree and the diagnostics report, and
// wraps the result in the app's standard ImportResult (so the existing map
// renderer and dataset persistence keep working) with the full PLS-CADD model
// attached under metadata.plscadd.

import type { Feature, FeatureCollection, Geometry } from "geojson";
import type {
  EngineeringFeatureProperties, ImportResult, ImportWarning, ProgressCallback,
} from "../types";
import { computeBbox } from "../bbox";
import { readKmzPackage, parsePlsKmlDocument } from "./parse";
import { classifyAssets } from "./classify";
import {
  PLS_ASSET_TYPES, PLS_TYPE_COLORS, PLS_TYPE_LABELS,
  type PlsAsset, type PlsAssetType, type PlsCaddModel, type PlsImportReport,
  type PlsIssue, type PlsNode, type PlsStructureSummary,
} from "./types";

export * from "./types";
export { parseSectionFolder } from "./classify";
export { parseBalloonAttributes } from "./parse";

/** True when the KML text was produced by PLS-CADD. */
export function isPlsCaddKml(text: string): boolean {
  const head = text.slice(0, 4000);
  return /PLS-CADD/i.test(head) || /powerlinesystems\.com|powline\.com/i.test(head);
}

export async function isPlsCaddKmz(buffer: ArrayBuffer): Promise<boolean> {
  try {
    const pkg = await readKmzPackage(buffer);
    return pkg.kmlFiles.some((f) => isPlsCaddKml(f.text));
  } catch {
    return false;
  }
}

function idFactory() {
  let n = 0;
  return (prefix: string) => `${prefix}_${(n += 1).toString(36)}`;
}

export async function parsePlsCaddKmz(
  file: File,
  buffer: ArrayBuffer,
  onProgress?: ProgressCallback,
): Promise<ImportResult> {
  onProgress?.({ stage: "extract", message: "Unpacking KMZ package" });
  const pkg = await readKmzPackage(buffer);
  if (!pkg.kmlFiles.length) throw new Error("KMZ contains no .kml document");
  return buildResult(file.name, file.size, pkg.entries, pkg.kmlFiles, pkg.resources, onProgress);
}

export async function parsePlsCaddKml(
  file: File,
  text: string,
  onProgress?: ProgressCallback,
): Promise<ImportResult> {
  return buildResult(file.name, file.size, [file.name], [{ name: file.name, text }], new Map(), onProgress);
}

async function buildResult(
  filename: string,
  sizeBytes: number,
  entries: string[],
  kmlFiles: { name: string; text: string }[],
  resources: Map<string, { name: string; size: number }>,
  onProgress?: ProgressCallback,
): Promise<ImportResult> {
  const makeId = idFactory();
  const assets: PlsAsset[] = [];
  const tree: PlsNode[] = [];
  const issues: PlsIssue[] = [];
  let project = {};
  let placemarks = 0;

  for (const kml of kmlFiles) {
    onProgress?.({ stage: "parse", message: `Parsing ${kml.name}` });
    try {
      const parsed = parsePlsKmlDocument(kml.text, { fileName: kml.name, resources, makeId });
      assets.push(...parsed.assets);
      issues.push(...parsed.issues);
      placemarks += parsed.placemarks;
      project = { ...parsed.project, ...project };
      tree.push({
        id: makeId("folder"),
        name: kml.name.replace(/\.kml$/i, ""),
        kind: "folder",
        children: parsed.tree,
        assetCount: parsed.tree.reduce((n, c) => n + c.assetCount, 0),
      });
    } catch (e) {
      issues.push({ level: "error", message: `${kml.name}: ${(e as Error).message}`, where: kml.name });
    }
  }

  onProgress?.({ stage: "parse", message: `Classifying ${assets.length} object(s)` });
  const { extraAssets } = classifyAssets(assets, issues, makeId);
  const allAssets = [...assets, ...extraAssets];
  if (extraAssets.length) {
    tree.push({
      id: makeId("folder"),
      name: "Attachment points",
      kind: "folder",
      assetCount: extraAssets.length,
      children: extraAssets.map((a) => ({
        id: makeId("node"), name: a.name, kind: "asset" as const,
        assetId: a.id, assetType: a.type, children: [], assetCount: 1,
      })),
    });
  }

  // Unresolved local resources -> import report warnings.
  const missing = new Set<string>();
  let modelsLoaded = 0;
  for (const a of allAssets) {
    for (const r of a.resources) {
      if (r.kind === "model" && r.resolved) modelsLoaded += 1;
      if (!r.resolved && !/^(https?:)/i.test(r.href)) missing.add(r.href);
    }
  }

  const counts = Object.fromEntries(PLS_ASSET_TYPES.map((t) => [t, 0])) as Record<PlsAssetType, number>;
  for (const a of allAssets) counts[a.type] += 1;

  const structures = summarizeStructures(allAssets);
  const meshOnly = structures.filter((s) => s.meshOnly).length;
  if (meshOnly) issues.push({ level: "warn", message: `${meshOnly} structure(s) exist only as 3D meshes without a location marker — review before use as poles.` });

  const report: PlsImportReport = {
    structures,
    kmlFiles: kmlFiles.map((k) => k.name),
    zipEntries: entries,
    totalAssets: allAssets.length,
    placemarks,
    geometries: allAssets.reduce((n, a) => n + a.geometries.length, 0),
    counts,
    modelsLoaded,
    missingResources: [...missing],
    issues,
  };
  for (const href of missing) {
    issues.push({ level: "warn", message: `Referenced resource "${href}" is not inside the KMZ — the asset is still imported.` });
  }

  const model: PlsCaddModel = { project, assets: allAssets, tree, report };

  onProgress?.({ stage: "project", message: "Building map geometry" });
  const featureCollection = toFeatureCollection(allAssets);
  const warnings: ImportWarning[] = issues.slice(0, 200).map((i) => ({
    code: i.level === "error" ? "plscadd_error" : "plscadd_warning",
    message: i.where ? `${i.message} (${i.where})` : i.message,
  }));

  return {
    format: "kmz",
    filename,
    sizeBytes,
    sourceCrs: "EPSG:4326",
    bbox: computeBbox(featureCollection),
    layers: PLS_ASSET_TYPES.filter((t) => counts[t] > 0).map((t) => ({
      name: PLS_TYPE_LABELS[t],
      count: counts[t],
      geometryTypes: [...new Set(
        allAssets.filter((a) => a.type === t).flatMap((a) => a.geometries.map((g) => g.kind)),
      )],
      color: PLS_TYPE_COLORS[t],
    })),
    warnings,
    metadata: {
      source: "PLS-CADD",
      project: model.project,
      zipEntries: entries,
      kmlFiles: report.kmlFiles,
      plscadd: model,
    },
    featureCollection,
  };
}

const STRUCTURE_TYPES: PlsAssetType[] = ["structure", "pole", "tower"];

/**
 * One physical structure per location: a "Structure locations" marker and the
 * pole/tower shaft meshes drawn at the same spot (within 3 m) are merged, so a
 * structure's members never count as extra poles.
 */
export function summarizeStructures(assets: PlsAsset[]): PlsStructureSummary[] {
  const out: PlsStructureSummary[] = [];
  const cands = assets
    .filter((a) => STRUCTURE_TYPES.includes(a.type) && a.centroid)
    .sort((a, b) => Number(b.type === "structure") - Number(a.type === "structure"));
  for (const a of cands) {
    const [lng, lat] = a.centroid!;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const hit = out.find((s) => horizontalMeters(s.lng, s.lat, lng, lat) < 3);
    if (hit) { hit.assetIds.push(a.id); continue; }
    out.push({ name: a.type === "structure" ? a.name : (a.parentStructure ?? a.name), lng, lat, assetIds: [a.id], meshOnly: a.type !== "structure" });
  }
  return out;
}

function horizontalMeters(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const k = 111320;
  const dx = (lng2 - lng1) * k * Math.cos(((lat1 + lat2) / 2) * Math.PI / 180);
  const dy = (lat2 - lat1) * k;
  return Math.hypot(dx, dy);
}

/** One feature per asset, keeping altitude in every coordinate. */
function toFeatureCollection(assets: PlsAsset[]): FeatureCollection<Geometry, EngineeringFeatureProperties> {
  const features: Feature<Geometry, EngineeringFeatureProperties>[] = [];
  for (const a of assets) {
    const geometry = assetGeometry(a);
    if (!geometry) continue;
    features.push({
      type: "Feature",
      id: a.id,
      geometry,
      properties: {
        layer: PLS_TYPE_LABELS[a.type],
        plsAssetId: a.id,
        plsAssetType: a.type,
        parentStructure: a.parentStructure,
        entityType: a.type,
        sourceId: a.sourceId,
        z: a.centroid?.[2],
        originalCrs: "EPSG:4326",
        style: {
          stroke: a.style?.stroke ?? PLS_TYPE_COLORS[a.type],
          strokeWeight: a.style?.strokeWidth ?? 2,
          fill: a.style?.fill ?? PLS_TYPE_COLORS[a.type],
          fillOpacity: 0.35,
          icon: a.style?.icon,
        },
        labels: { name: a.name },
        attributes: {
          ...a.attributes,
          folderPath: a.folderPath.join(" / "),
          altitudeMode: a.altitudeMode,
          minAltitude_m: a.minAltitude,
          maxAltitude_m: a.maxAltitude,
        },
      },
    });
  }
  return { type: "FeatureCollection", features };
}

function assetGeometry(a: PlsAsset): Geometry | null {
  const points: number[][] = [];
  const lines: number[][][] = [];
  const polys: number[][][][] = [];
  for (const g of a.geometries) {
    if (g.kind === "Point" || g.kind === "Model") points.push(g.coordinates[0]);
    else if (g.kind === "Polygon") polys.push([g.coordinates, ...(g.holes ?? [])]);
    else if (g.kind === "LinearRing") polys.push([g.coordinates]);
    else lines.push(g.coordinates);
  }
  if (polys.length === 1) return { type: "Polygon", coordinates: polys[0] };
  if (polys.length > 1) return { type: "MultiPolygon", coordinates: polys };
  if (lines.length === 1) return { type: "LineString", coordinates: lines[0] };
  if (lines.length > 1) return { type: "MultiLineString", coordinates: lines };
  if (points.length === 1) return { type: "Point", coordinates: points[0] };
  if (points.length > 1) return { type: "MultiPoint", coordinates: points };
  return null;
}
