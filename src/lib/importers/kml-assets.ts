// Generic Google Earth (KML/KMZ) asset classification.
//
// Root cause this module fixes: the pole designer used to treat EVERY Point
// feature of a plain KML/KMZ as a pole (filtered only by a hard-coded folder
// blacklist). Cable label points, equipment placemarks and any unknown marker
// therefore became poles, and line geometry was dropped from the 3D view.
//
// Here every feature is classified from its geometry first (a line is never a
// pole) and then from its attributes, folder/layer name and placemark name.
// The result is expressed with the same asset model the PLS-CADD importer uses,
// so the existing layer controls, inspector and 3D renderer draw each asset
// according to its real type.

import type { FeatureCollection, Geometry } from "geojson";
import type { EngineeringFeature, EngineeringFeatureProperties, ImportResult } from "./types";
import type {
  PlsAsset, PlsAssetType, PlsCaddModel, PlsGeometry, PlsGeometryKind, PlsImportReport, PlsNode,
} from "./plscadd/types";
import { PLS_ASSET_TYPES } from "./plscadd/types";

export interface KmlAssetClassification {
  model: PlsCaddModel;
  /** Features that are genuinely poles/structures and may become PoleState. */
  poleFeatures: EngineeringFeature[];
  counts: Record<PlsAssetType, number>;
}

const RE = {
  ground: /ground\s*wire|groundwire|shield|static\s*wire|opgw|neutral/i,
  guy: /\bguy\b|down\s*guy|anchor/i,
  cable: /conductor|cable|wire|span|circuit|feeder|phase|primary|secondary|service\s*drop|overhead\s*line|underground|duct|route|centerline|alignment/i,
  centerline: /centerline|center\s*line|alignment|survey\s*line/i,
  transformer: /transformer|xfmr|\btx\b|kva/i,
  equipment: /switch|fuse|cutout|arrester|recloser|regulator|riser|capacitor|meter|street\s*light|luminaire|lamp|sectionali[sz]er|breaker|kiosk|substation|pillar|pole\s*tag|equipment|hardware|fitting|clamp|bolt/i,
  insulator: /insulator|bell|pin\s*type|post\s*type|dead[\s-]?end\s*string|suspension\s*string/i,
  crossarm: /cross\s*-?\s*arm|crossarm|bracket/i,
  tower: /tower|lattice|monopole/i,
  pole: /\bpole\b|\bpoles\b|\bstructure\b|\bstructures\b|\bmast\b|\bstub\b|str\.?\s*#?\s*\d|\bp-?\d+\b/i,
};

/** Attribute values written by this app's own exporters / common GIS schemas. */
const OBJECT_TYPE_MAP: Record<string, PlsAssetType> = {
  pole: "pole", structure: "structure", tower: "tower",
  crossarm: "crossarm", "cross-arm": "crossarm",
  insulator: "insulator",
  conductor: "conductor", cable: "conductor", wire: "conductor", span: "conductor",
  groundwire: "groundwire", shieldwire: "groundwire", neutral: "groundwire",
  guy: "guy", guywire: "guy", anchor: "guy",
  transformer: "transformer",
  equipment: "hardware", hardware: "hardware", attachment: "attachment",
};

function lower(v: unknown): string {
  return typeof v === "string" ? v.toLowerCase().trim() : "";
}

function textOf(f: EngineeringFeature): string {
  const p = (f.properties ?? {}) as EngineeringFeatureProperties;
  const a = (p.attributes ?? {}) as Record<string, unknown>;
  return [
    p.layer, p.labels?.name, a.name, a.label, a.type, a.assetType, a.category, a.description,
  ].filter((v) => typeof v === "string").join(" · ");
}

function isLineGeometry(t?: string): boolean {
  return t === "LineString" || t === "MultiLineString";
}

function isAreaGeometry(t?: string): boolean {
  return t === "Polygon" || t === "MultiPolygon";
}

/** Classify a single feature. Returns null when the type stays undecided. */
function classifyFeature(f: EngineeringFeature): PlsAssetType | null {
  const p = (f.properties ?? {}) as EngineeringFeatureProperties;
  const attrs = (p.attributes ?? {}) as Record<string, unknown>;
  const gt = f.geometry?.type;
  const text = textOf(f);

  // 1. Explicit asset type from the source file wins — geometry still guards
  //    against a line being called a pole.
  const explicit =
    OBJECT_TYPE_MAP[lower(attrs.objectType)] ??
    OBJECT_TYPE_MAP[lower(attrs.assetType)] ??
    OBJECT_TYPE_MAP[lower(attrs.featureType)] ??
    null;
  if (explicit) {
    if (isLineGeometry(gt) && (explicit === "pole" || explicit === "structure" || explicit === "tower")) {
      // A structure drawn as a line is its 3D outline, not a placeable pole.
      return "structure";
    }
    return explicit;
  }

  // 2. Geometry: lines and areas are never poles.
  if (isLineGeometry(gt)) {
    if (RE.ground.test(text)) return "groundwire";
    if (RE.guy.test(text)) return "guy";
    if (RE.centerline.test(text)) return "centerline";
    if (RE.crossarm.test(text)) return "crossarm";
    if (RE.insulator.test(text)) return "insulator";
    // Any other line in a Google Earth power file is a cable route.
    return "conductor";
  }
  if (isAreaGeometry(gt)) {
    if (RE.crossarm.test(text)) return "crossarm";
    if (RE.ground.test(text)) return "groundwire";
    if (RE.tower.test(text)) return "tower";
    return "other";
  }
  if (p.entityType === "GroundOverlay") return "overlay";
  if (p.entityType === "NetworkLink") return "networklink";

  // 3. Points: decide by name/layer/attributes; unknown stays undecided.
  if (gt === "Point") {
    if (attrs.attachmentId != null) return "attachment";
    // Wire-section callouts (PLS-CADD sectionInfo styles, invisible icons) are
    // cable annotations, never structures.
    if (/sectioninfo/i.test(lower(attrs.styleUrl)) || attrs["icon-opacity"] === 0) return "span";
    if (RE.transformer.test(text)) return "transformer";
    if (RE.insulator.test(text)) return "insulator";
    if (RE.crossarm.test(text)) return "crossarm";
    if (RE.guy.test(text)) return "guy";
    if (RE.equipment.test(text)) return "hardware";
    if (RE.tower.test(text)) return "tower";
    if (RE.pole.test(text)) return "pole";
    // Label markers that live in a cable folder belong to the cable, never a pole.
    if (RE.cable.test(text) || RE.ground.test(text)) return "span";
    return null;
  }
  return null;
}

function geometryToPls(
  geom: Geometry | null,
  altitudeMode?: string,
): PlsGeometry[] {
  if (!geom) return [];
  const out: PlsGeometry[] = [];
  const push = (kind: PlsGeometryKind, coordinates: number[][], holes?: number[][][]) => {
    if (coordinates.length) out.push({ kind, coordinates, holes, altitudeMode });
  };
  switch (geom.type) {
    case "Point":
      push("Point", [geom.coordinates as number[]]);
      break;
    case "MultiPoint":
      for (const c of geom.coordinates) push("Point", [c as number[]]);
      break;
    case "LineString":
      push("LineString", geom.coordinates as number[][]);
      break;
    case "MultiLineString":
      for (const l of geom.coordinates) push("LineString", l as number[][]);
      break;
    case "Polygon":
      push("Polygon", geom.coordinates[0] as number[][], geom.coordinates.slice(1) as number[][][]);
      break;
    case "MultiPolygon":
      for (const poly of geom.coordinates) {
        push("Polygon", poly[0] as number[][], poly.slice(1) as number[][][]);
      }
      break;
    case "GeometryCollection":
      for (const g of geom.geometries) out.push(...geometryToPls(g, altitudeMode));
      break;
    default:
      break;
  }
  return out;
}

function statsFor(geoms: PlsGeometry[]) {
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  let minAlt = Infinity, maxAlt = -Infinity, n = 0, sumLng = 0, sumLat = 0, sumAlt = 0;
  for (const g of geoms) {
    for (const c of g.coordinates) {
      const [lng, lat, alt] = c;
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      minLng = Math.min(minLng, lng); maxLng = Math.max(maxLng, lng);
      minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
      if (typeof alt === "number" && Number.isFinite(alt)) {
        minAlt = Math.min(minAlt, alt); maxAlt = Math.max(maxAlt, alt); sumAlt += alt;
      }
      sumLng += lng; sumLat += lat; n += 1;
    }
  }
  if (!n) return {};
  return {
    bbox: [minLng, minLat, maxLng, maxLat] as [number, number, number, number],
    centroid: [sumLng / n, sumLat / n, sumAlt / n] as [number, number, number],
    minAltitude: Number.isFinite(minAlt) ? minAlt : undefined,
    maxAltitude: Number.isFinite(maxAlt) ? maxAlt : undefined,
    verticalExtent_m: Number.isFinite(minAlt) ? maxAlt - minAlt : undefined,
  };
}

/**
 * Classify a generic KML/KMZ import into typed utility assets.
 * Pure function — safe to re-run on the same dataset (idempotent).
 */
export function classifyKmlAssets(result: ImportResult): KmlAssetClassification {
  const fc: FeatureCollection<Geometry, EngineeringFeatureProperties> = result.featureCollection;
  const assets: PlsAsset[] = [];
  const undecided: { asset: PlsAsset; feature: EngineeringFeature }[] = [];
  const poleFeatures: EngineeringFeature[] = [];
  const featureByAsset = new Map<string, EngineeringFeature>();
  let seq = 0;

  for (const feat of fc.features as EngineeringFeature[]) {
    const p = (feat.properties ?? {}) as EngineeringFeatureProperties;
    const attrs = (p.attributes ?? {}) as Record<string, unknown>;
    const altitudeMode = typeof attrs.altitudeMode === "string" ? attrs.altitudeMode : undefined;
    const geometries = geometryToPls(feat.geometry, altitudeMode);
    if (!geometries.length) continue;
    const decided = classifyFeature(feat);
    const name =
      (typeof p.labels?.name === "string" && p.labels.name) ||
      (typeof attrs.name === "string" && attrs.name) ||
      (typeof attrs.label === "string" && attrs.label) ||
      `${p.layer ?? "Placemark"} ${seq + 1}`;
    const asset: PlsAsset = {
      id: `kml-${seq++}`,
      type: decided ?? "other",
      name,
      sourceId: p.sourceId != null ? String(p.sourceId) : undefined,
      description: typeof attrs.description === "string" ? attrs.description : undefined,
      folderPath: p.layer ? [p.layer] : ["Placemarks"],
      geometries,
      altitudeMode,
      style: p.style
        ? { stroke: p.style.stroke, strokeWidth: p.style.strokeWeight, fill: p.style.fill, icon: p.style.icon }
        : undefined,
      attributes: attrs,
      raw: {},
      resources: [],
      ...statsFor(geometries),
    };
    assets.push(asset);
    featureByAsset.set(asset.id, feat);
    if (decided == null) undecided.push({ asset, feature: feat });
  }

  // Backward compatibility: a plain Google Earth pole list (points with no
  // recognisable naming) still imports as poles — but only when the file
  // contains no explicitly typed poles/structures to contradict it.
  const hasTypedStructures = assets.some(
    (a) => a.type === "pole" || a.type === "structure" || a.type === "tower",
  );
  if (!hasTypedStructures) {
    for (const u of undecided) {
      // Only named points may fall back to poles; anonymous markers stay "other".
      const nm = u.feature.properties?.labels?.name;
      if (u.feature.geometry?.type === "Point" && typeof nm === "string" && nm.trim()) u.asset.type = "pole";
    }
  }

  for (const a of assets) {
    if (a.type === "pole" || a.type === "structure" || a.type === "tower") {
      const feat = featureByAsset.get(a.id);
      // Only point geometry can seed an editable pole; 3D outlines stay assets.
      if (feat && feat.geometry?.type === "Point") poleFeatures.push(feat);
    }
  }

  const counts = Object.fromEntries(PLS_ASSET_TYPES.map((t) => [t, 0])) as Record<PlsAssetType, number>;
  for (const a of assets) counts[a.type] += 1;

  // Folder tree keyed on the KML folder/layer name.
  const folders = new Map<string, PlsNode>();
  for (const a of assets) {
    const key = a.folderPath[0] ?? "Placemarks";
    let node = folders.get(key);
    if (!node) {
      node = { id: `folder-${key}`, name: key, kind: "folder", children: [], assetCount: 0 };
      folders.set(key, node);
    }
    node.children.push({
      id: `node-${a.id}`, name: a.name, kind: "asset",
      assetId: a.id, assetType: a.type, children: [], assetCount: 1,
    });
    node.assetCount += 1;
  }

  const report: PlsImportReport = {
    kmlFiles: Array.isArray(result.metadata?.kmzEntries)
      ? (result.metadata.kmzEntries as string[]).filter((n) => /\.kml$/i.test(n))
      : [result.filename],
    zipEntries: Array.isArray(result.metadata?.kmzEntries) ? (result.metadata.kmzEntries as string[]) : [],
    totalAssets: assets.length,
    placemarks: fc.features.length,
    geometries: assets.reduce((n, a) => n + a.geometries.length, 0),
    counts,
    modelsLoaded: 0,
    missingResources: [],
    issues: [],
  };

  const model: PlsCaddModel = {
    project: {
      name: typeof result.metadata?.name === "string" ? (result.metadata.name as string) : result.filename,
      description: typeof result.metadata?.description === "string" ? (result.metadata.description as string) : undefined,
      coordinateSystem: result.sourceCrs ?? "EPSG:4326",
      generator: "Google Earth KML/KMZ",
    },
    assets,
    tree: [...folders.values()],
    report,
  };

  return { model, poleFeatures, counts };
}
